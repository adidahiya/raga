import { type ServerEventChannel, UtilityRpcChannel } from "@adahiya/raga-types";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NativeLibraryStore } from "../db/libraryStore.js";
import { UtilityRpcRouter } from "../rpcRouter.js";
import { VolumeStatusMonitor } from "../volumeStatus.js";
import type {
  AppleMusicBridge,
  AppleMusicTrackRecord,
  FetchPlaylistTracksResult,
} from "./appleMusicBridge.js";
import { WantlistSyncScheduler } from "./wantlistSyncScheduler.js";
import { WantlistSyncService } from "./wantlistSyncService.js";

function makeTrack(
  id: string,
  dateAdded: string,
  overrides: Partial<AppleMusicTrackRecord> = {},
): AppleMusicTrackRecord {
  return {
    persistentId: id,
    title: `Track ${id}`,
    artist: `Artist ${id}`,
    album: "Album",
    albumArtist: "",
    genre: "House",
    year: 2026,
    durationMs: 300_000,
    cloudStatus: "subscription",
    dateAdded,
    mediaKind: "song",
    ...overrides,
  };
}

describe("WantlistSyncService, WantlistSyncScheduler & Wantlist RPCs", () => {
  const stores: NativeLibraryStore[] = [];

  function openStore(): NativeLibraryStore {
    const store = new NativeLibraryStore({ dbPath: ":memory:", backupsDir: null });
    stores.push(store);
    return store;
  }

  afterEach(() => {
    while (stores.length > 0) {
      stores.pop()?.close();
    }
  });

  it("blocks auto-sync before any initialized source exists, seeds Favorite Songs on manual Sync Now, and applies Day-1 cutoff", async () => {
    const store = openStore();
    const pushes: { channel: ServerEventChannel; data: unknown }[] = [];

    const listPlaylistsMock = vi.fn(() =>
      Promise.resolve([
        {
          persistentId: "PL_FAV",
          name: "Favorite Songs",
          trackCount: 2,
          specialKind: "none",
          visible: true,
        },
      ]),
    );
    const mockBridge = {
      isMusicAppRunning: vi.fn(() => Promise.resolve(true)),
      listPlaylists: listPlaylistsMock,
      fetchPlaylistTracks: vi.fn(
        (): Promise<FetchPlaylistTracksResult> =>
          Promise.resolve({
            resolvedBy: "persistent_id",
            resolvedExternalId: "PL_FAV",
            resolvedName: "Favorite Songs",
            expectedCount: 2,
            rawCount: 2,
            completeRead: true,
            tracks: [
              makeTrack("OLD_1", "2026-01-01T00:00:00.000Z"),
              makeTrack("NEW_1", "2026-12-10T00:00:00.000Z"),
            ],
          }),
      ),
      playTrack: vi.fn(() => Promise.resolve(true)),
      revealTrack: vi.fn(() => Promise.resolve(true)),
    } as unknown as AppleMusicBridge;

    const service = new WantlistSyncService({
      store,
      bridge: mockBridge,
      emitPush: (channel, data) => {
        pushes.push({ channel, data });
      },
    });
    const scheduler = new WantlistSyncScheduler(service);

    const autoRes = await scheduler.maybeAutoSync(new Date("2026-12-13T12:00:00.000Z"));
    expect(autoRes.outcome).toBe("skipped_no_initialized_source");
    expect(listPlaylistsMock).not.toHaveBeenCalled();

    const manualRes = await service.syncSources({
      isManual: true,
      now: new Date("2026-12-13T12:00:00.000Z"),
    });
    expect(manualRes.outcome).toBe("synced");
    expect(manualRes.addedToAcquireCount).toBe(1);
    expect(manualRes.baselineSkippedCount).toBe(1);
    expect(service.wantlistStore.getBaselineSkippedCount()).toBe(1);
    expect(service.wantlistStore.listVisibleItems().map((i) => i.externalId)).toEqual(["NEW_1"]);

    const secondAuto = await scheduler.maybeAutoSync(new Date("2026-12-13T12:05:00.000Z"));
    expect(secondAuto.outcome).toBe("synced");
    const cooledDownAuto = await scheduler.maybeAutoSync(new Date("2026-12-13T13:00:00.000Z"));
    expect(cooledDownAuto.outcome).toBe("skipped_cooldown");
    const afterCooldownAuto = await scheduler.maybeAutoSync(new Date("2026-12-13T19:00:00.000Z"));
    expect(afterCooldownAuto.outcome).toBe("synced");
  });

  it("refuses to initialize baseline on empty/partial read, triggers flood guard on >=50 old tracks, and tracks unfavorited items without deleting", async () => {
    const store = openStore();
    const fetchMock = vi.fn<() => Promise<FetchPlaylistTracksResult>>();

    const mockBridge = {
      isMusicAppRunning: vi.fn(() => Promise.resolve(true)),
      listPlaylists: vi.fn(() => Promise.resolve([])),
      fetchPlaylistTracks: fetchMock,
      playTrack: vi.fn(() => Promise.resolve(true)),
      revealTrack: vi.fn(() => Promise.resolve(true)),
    } as unknown as AppleMusicBridge;

    const service = new WantlistSyncService({
      store,
      bridge: mockBridge,
      emitPush: () => undefined,
    });

    const src = service.wantlistStore.upsertSource({
      kind: "apple_music_playlist",
      name: "Favorite Songs",
      externalId: "PL_FAV",
      initialCutoffDays: 30,
    });

    fetchMock.mockResolvedValueOnce({
      resolvedBy: "persistent_id",
      resolvedExternalId: "PL_FAV",
      resolvedName: "Favorite Songs",
      expectedCount: 0,
      rawCount: 0,
      completeRead: true,
      tracks: [],
    });
    await service.syncSources({ isManual: true, now: new Date("2026-12-13T00:00:00.000Z") });
    expect(service.wantlistStore.getSourceById(src.id)?.baselineInitializedAt).toBeNull();
    expect(service.wantlistStore.getSourceById(src.id)?.lastSyncError).toContain(
      "Incomplete or empty",
    );

    fetchMock.mockResolvedValueOnce({
      resolvedBy: "persistent_id",
      resolvedExternalId: "PL_FAV",
      resolvedName: "Favorite Songs",
      expectedCount: 2,
      rawCount: 2,
      completeRead: true,
      tracks: [
        makeTrack("T_KEEP", "2026-12-12T00:00:00.000Z"),
        makeTrack("T_DROP", "2026-12-12T00:00:00.000Z"),
      ],
    });
    await service.syncSources({ isManual: true, now: new Date("2026-12-13T01:00:00.000Z") });
    expect(service.wantlistStore.getSourceById(src.id)?.baselineInitializedAt).not.toBeNull();

    const floodTracks: AppleMusicTrackRecord[] = [
      makeTrack("T_KEEP", "2026-12-12T00:00:00.000Z"),
      makeTrack("T_FRESH", "2026-12-13T00:00:00.000Z"),
    ];
    for (let i = 0; i < 55; i += 1) {
      floodTracks.push(makeTrack(`OLD_FLOOD_${String(i)}`, "2025-05-01T00:00:00.000Z"));
    }
    fetchMock.mockResolvedValueOnce({
      resolvedBy: "persistent_id",
      resolvedExternalId: "PL_FAV",
      resolvedName: "Favorite Songs",
      expectedCount: floodTracks.length,
      rawCount: floodTracks.length,
      completeRead: true,
      tracks: floodTracks,
    });
    const floodRes = await service.syncSources({
      isManual: true,
      now: new Date("2026-12-13T02:00:00.000Z"),
    });
    expect(floodRes.floodGuardTriggered).toBe(true);
    expect(floodRes.floodGuardSkippedCount).toBe(55);
    expect(floodRes.addedToAcquireCount).toBe(1);
    expect(floodRes.markedUnfavoritedCount).toBe(1);

    const droppedItem = service.wantlistStore
      .listVisibleItems()
      .find((i) => i.externalId === "T_DROP");
    expect(droppedItem?.status).toBe("to_acquire");
    expect(droppedItem?.removedFromSourceAt).toBe("2026-12-13T02:00:00.000Z");

    fetchMock.mockResolvedValueOnce({
      resolvedBy: "persistent_id",
      resolvedExternalId: "PL_FAV",
      resolvedName: "Favorite Songs",
      expectedCount: 2,
      rawCount: 2,
      completeRead: true,
      tracks: [
        makeTrack("T_KEEP", "2026-12-12T00:00:00.000Z"),
        makeTrack("T_DROP", "2026-12-12T00:00:00.000Z"),
      ],
    });
    await service.syncSources({ isManual: true, now: new Date("2026-12-13T03:00:00.000Z") });
    const restoredItem = service.wantlistStore
      .listVisibleItems()
      .find((i) => i.externalId === "T_DROP");
    expect(restoredItem?.removedFromSourceAt).toBeNull();
  });

  it("wires Wantlist RPCs end-to-end through UtilityRpcRouter", async () => {
    const store = openStore();
    const volumeStatus = new VolumeStatusMonitor({ store });
    const playTrackMock = vi.fn(() => Promise.resolve(true));
    const mockBridge = {
      isMusicAppRunning: vi.fn(() => Promise.resolve(false)),
      listPlaylists: vi.fn(() => Promise.resolve([])),
      fetchPlaylistTracks: vi.fn(),
      playTrack: playTrackMock,
      revealTrack: vi.fn(() => Promise.resolve(true)),
    } as unknown as AppleMusicBridge;

    const pushes: ServerEventChannel[] = [];
    const syncService = new WantlistSyncService({
      store,
      bridge: mockBridge,
      emitPush: (channel) => {
        pushes.push(channel);
      },
    });
    const router = new UtilityRpcRouter({
      store,
      volumeStatus,
      wantlistSyncService: syncService,
      emitPush: (channel) => {
        pushes.push(channel);
      },
    });

    const addRes = await router.handleEnvelope({
      requestId: "1",
      channel: UtilityRpcChannel.WANTLIST_ADD_MANUAL_ITEM,
      payload: { artist: "Maurizio", title: "M04A", notes: "Check vinyl rip" },
    });
    expect(addRes.ok).toBe(true);

    const snapRes = await router.handleEnvelope({
      requestId: "2",
      channel: UtilityRpcChannel.WANTLIST_LOAD_SNAPSHOT,
    });
    expect(snapRes.ok).toBe(true);
    if (snapRes.ok) {
      const snap = snapRes.data as { items: { title: string }[] };
      expect(snap.items.map((i) => i.title)).toEqual(["M04A"]);
    }

    const syncRes = await router.handleEnvelope({
      requestId: "3",
      channel: UtilityRpcChannel.WANTLIST_SYNC_NOW,
      payload: { allowLaunch: false },
    });
    expect(syncRes.ok).toBe(true);
    if (syncRes.ok) {
      expect((syncRes.data as { outcome: string }).outcome).toBe("music_not_running");
    }

    const playRes = await router.handleEnvelope({
      requestId: "4",
      channel: UtilityRpcChannel.WANTLIST_PLAY_IN_APPLE_MUSIC,
      payload: { externalId: "ABC123", playlistHint: "Favorite Songs" },
    });
    expect(playRes.ok).toBe(true);
    expect(playTrackMock).toHaveBeenCalledWith("ABC123", "Favorite Songs");
  });

  it("deduplicates duplicate persistentIds in a single playlist and records errors on not_found or partial reads for initialized sources", async () => {
    const store = openStore();
    const fetchMock = vi.fn<() => Promise<FetchPlaylistTracksResult>>();
    const mockBridge = {
      isMusicAppRunning: vi.fn(() => Promise.resolve(true)),
      listPlaylists: vi.fn(() => Promise.resolve([])),
      fetchPlaylistTracks: fetchMock,
      playTrack: vi.fn(() => Promise.resolve(true)),
      revealTrack: vi.fn(() => Promise.resolve(true)),
    } as unknown as AppleMusicBridge;

    const service = new WantlistSyncService({
      store,
      bridge: mockBridge,
      emitPush: () => undefined,
    });
    const src = service.wantlistStore.upsertSource({
      kind: "apple_music_playlist",
      name: "Favorites - to download",
      externalId: "PL_DUP",
      initialCutoffDays: 30,
    });

    // Playlist contains the same persistentId twice
    fetchMock.mockResolvedValueOnce({
      resolvedBy: "persistent_id",
      resolvedExternalId: "PL_DUP",
      resolvedName: "Favorites - to download",
      expectedCount: 2,
      rawCount: 2,
      completeRead: true,
      tracks: [
        makeTrack("DUP_1", "2026-12-12T00:00:00.000Z"),
        makeTrack("DUP_1", "2026-12-12T00:00:00.000Z"),
      ],
    });
    const dupRes = await service.syncSources({
      isManual: true,
      now: new Date("2026-12-13T00:00:00.000Z"),
    });
    expect(dupRes.addedToAcquireCount).toBe(1);
    expect(service.wantlistStore.listVisibleItems().map((i) => i.externalId)).toEqual(["DUP_1"]);

    // Subsequent not_found on initialized source records lastSyncError and preserves track count
    fetchMock.mockResolvedValueOnce({
      resolvedBy: "not_found",
      resolvedExternalId: null,
      resolvedName: null,
      expectedCount: 0,
      rawCount: 0,
      completeRead: false,
      tracks: [],
    });
    await service.syncSources({ isManual: true, now: new Date("2026-12-13T01:00:00.000Z") });
    const afterNotFound = service.wantlistStore.getSourceById(src.id);
    expect(afterNotFound?.lastSyncError).toContain("was not found");
    expect(afterNotFound?.lastSyncTrackCount).toBe(1);

    // Partial read on initialized source records lastSyncError instead of clearing it
    fetchMock.mockResolvedValueOnce({
      resolvedBy: "persistent_id",
      resolvedExternalId: "PL_DUP",
      resolvedName: "Favorites - to download",
      expectedCount: 5,
      rawCount: 1,
      completeRead: false,
      tracks: [makeTrack("DUP_1", "2026-12-12T00:00:00.000Z")],
    });
    await service.syncSources({ isManual: true, now: new Date("2026-12-13T02:00:00.000Z") });
    expect(service.wantlistStore.getSourceById(src.id)?.lastSyncError).toContain(
      "Incomplete playlist read",
    );
  });

  it("does not coalesce an allowLaunch: true request into an in-flight allowLaunch: false sync", async () => {
    const store = openStore();
    let resolveFirstCheck: (v: boolean) => void = () => undefined;
    const isRunningMock = vi
      .fn<() => Promise<boolean>>()
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveFirstCheck = resolve;
          }),
      )
      .mockResolvedValueOnce(false);
    const mockBridge = {
      isMusicAppRunning: isRunningMock,
      listPlaylists: vi.fn(() => Promise.resolve([])),
      fetchPlaylistTracks: vi.fn(),
      playTrack: vi.fn(() => Promise.resolve(true)),
      revealTrack: vi.fn(() => Promise.resolve(true)),
    } as unknown as AppleMusicBridge;

    const service = new WantlistSyncService({
      store,
      bridge: mockBridge,
      emitPush: () => undefined,
    });

    const firstPromise = service.syncSources({ isManual: true, allowLaunch: false });
    const launchPromise = service.syncSources({ isManual: true, allowLaunch: true });
    resolveFirstCheck(false);

    const [firstRes, launchRes] = await Promise.all([firstPromise, launchPromise]);
    expect(firstRes.outcome).toBe("music_not_running");
    expect(launchRes.outcome).toBe("synced");
  });

  it("preserves original source attribution when the same track appears in two enabled playlists, and re-attributes if the original source is disabled", async () => {
    const store = openStore();
    const sharedTrack = makeTrack("SHARED_1", "2026-12-12T00:00:00.000Z");
    const renamedSharedTrack = { ...sharedTrack, title: "Track SHARED_1 (Updated)" };

    const fetchMock = vi.fn(({ externalId }: { externalId: string | null }) =>
      Promise.resolve({
        resolvedBy: "persistent_id" as const,
        resolvedExternalId: externalId,
        resolvedName: externalId === "PL_FAV" ? "Favorite Songs" : "Crate Digs",
        expectedCount: 1,
        rawCount: 1,
        completeRead: true,
        tracks: [externalId === "PL_FAV" ? sharedTrack : renamedSharedTrack],
      }),
    );

    const mockBridge = {
      isMusicAppRunning: vi.fn(() => Promise.resolve(true)),
      listPlaylists: vi.fn(() => Promise.resolve([])),
      fetchPlaylistTracks: fetchMock,
      playTrack: vi.fn(() => Promise.resolve(true)),
      revealTrack: vi.fn(() => Promise.resolve(true)),
    } as unknown as AppleMusicBridge;

    const service = new WantlistSyncService({
      store,
      bridge: mockBridge,
      emitPush: () => undefined,
    });

    const favSource = service.wantlistStore.upsertSource({
      kind: "apple_music_playlist",
      name: "Favorite Songs",
      externalId: "PL_FAV",
      enabled: true,
      initialCutoffDays: 14,
    });
    const crateSource = service.wantlistStore.upsertSource({
      kind: "apple_music_playlist",
      name: "Crate Digs",
      externalId: "PL_CRATE",
      enabled: true,
      initialCutoffDays: 14,
    });

    await service.syncSources({ isManual: true, now: new Date("2026-12-13T00:00:00.000Z") });
    const afterBothEnabled = service.wantlistStore.listVisibleItems();
    expect(afterBothEnabled).toHaveLength(1);
    expect(afterBothEnabled[0].sourceId).toBe(favSource.id);
    expect(afterBothEnabled[0].sourcePlaylistName).toBe("Favorite Songs");
    expect(afterBothEnabled[0].title).toBe("Track SHARED_1 (Updated)");

    // Disabling Favorite Songs allows Crate Digs to adopt attribution cleanly on the next sync
    service.wantlistStore.setSourceEnabled(favSource.id, false);
    await service.syncSources({ isManual: true, now: new Date("2026-12-13T01:00:00.000Z") });
    const afterFavDisabled = service.wantlistStore.listVisibleItems();
    expect(afterFavDisabled).toHaveLength(1);
    expect(afterFavDisabled[0].sourceId).toBe(crateSource.id);
    expect(afterFavDisabled[0].sourcePlaylistName).toBe("Crate Digs");
  });
});
