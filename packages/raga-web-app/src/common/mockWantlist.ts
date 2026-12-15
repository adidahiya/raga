import type {
  AppleMusicPlaylistInfo,
  NativeTrack,
  WantlistItem,
  WantlistMatchCandidate,
  WantlistSettings,
  WantlistSource,
  WantlistSyncStatus,
} from "@adahiya/raga-types";

export interface MockWantlistSeed {
  sources: WantlistSource[];
  availablePlaylists: AppleMusicPlaylistInfo[];
  items: WantlistItem[];
  baselineSkippedCount: number;
  settings: WantlistSettings;
  syncStatus: WantlistSyncStatus;
  initialCandidates: WantlistMatchCandidate[];
}

export function generateMockWantlistSeed(tracks: readonly NativeTrack[]): MockWantlistSeed {
  const nowIso = "2026-12-13T18:00:00.000Z";
  const twoDaysAgo = "2026-12-11T15:30:00.000Z";
  const fiveDaysAgo = "2026-12-08T09:15:00.000Z";
  const sevenDaysAgo = "2026-12-06T20:00:00.000Z";
  const twelveDaysAgo = "2026-12-01T11:00:00.000Z";

  const firstTrack = tracks.at(0);
  const secondTrack = tracks.at(1) ?? firstTrack;
  const thirdTrack = tracks.at(2) ?? firstTrack;
  const fourthTrack = tracks.at(3) ?? firstTrack;

  const sources: WantlistSource[] = [
    {
      id: 1,
      kind: "apple_music_playlist",
      name: "Favorite Songs",
      externalId: "MOCK_FAV_001",
      enabled: true,
      initialCutoffDays: 30,
      baselineInitializedAt: twelveDaysAgo,
      lastSyncAt: nowIso,
      lastSyncTrackCount: 904,
      lastSyncError: null,
      createdAt: twelveDaysAgo,
      updatedAt: nowIso,
    },
  ];

  const availablePlaylists: AppleMusicPlaylistInfo[] = [
    {
      persistentId: "MOCK_FAV_001",
      name: "Favorite Songs",
      trackCount: 904,
      specialKind: "none",
      visible: true,
    },
    {
      persistentId: "MOCK_DL_002",
      name: "Favorites - to download",
      trackCount: 42,
      specialKind: "none",
      visible: true,
    },
    {
      persistentId: "MOCK_DIG_003",
      name: "Late Night Digging",
      trackCount: 118,
      specialKind: "none",
      visible: true,
    },
  ];

  const items: WantlistItem[] = [
    {
      id: 101,
      sourceKind: "apple_music",
      sourceId: 1,
      sourcePlaylistName: "Favorite Songs",
      externalId: "AM_TRACK_101",
      status: "to_acquire",
      title: 'M04A (Full 12" Length)',
      artist: "Maurizio",
      album: "M-Series",
      albumArtist: "Maurizio",
      genre: "Dub Techno",
      year: 1995,
      durationMs: 354_000,
      cloudStatus: "subscription",
      sourceDateAdded: nowIso,
      notes: "Check Hard Wax / Bandcamp",
      matchedTrackId: null,
      matchedTrackPersistentId: null,
      acquiredAt: null,
      dismissedAt: null,
      removedFromSourceAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 102,
      sourceKind: "apple_music",
      sourceId: 1,
      sourcePlaylistName: "Favorite Songs",
      externalId: "AM_TRACK_102",
      status: "to_acquire",
      title: "You Can Always Leave (Curtains) [feat. Gry Bagøien] [DJ Sprinkles Remix]",
      artist: "Francis Harris",
      album: "Minutes of Sleep (Remixes)",
      albumArtist: "Francis Harris",
      genre: "Deep House",
      year: 2014,
      durationMs: 492_000,
      cloudStatus: "subscription",
      sourceDateAdded: twoDaysAgo,
      notes: "",
      matchedTrackId: null,
      matchedTrackPersistentId: null,
      acquiredAt: null,
      dismissedAt: null,
      removedFromSourceAt: null,
      createdAt: twoDaysAgo,
      updatedAt: twoDaysAgo,
    },
    {
      id: 103,
      sourceKind: "apple_music",
      sourceId: 1,
      sourcePlaylistName: "Favorite Songs",
      externalId: "AM_TRACK_103",
      status: "to_acquire",
      title: "Deep Horizon (Radio Edit)",
      artist: "Floating Points",
      album: "Cascade",
      albumArtist: "Floating Points",
      genre: "Electronic",
      year: 2024,
      durationMs: 224_000,
      cloudStatus: "subscription",
      sourceDateAdded: fiveDaysAgo,
      notes: 'Prefer extended 12" if available',
      matchedTrackId: null,
      matchedTrackPersistentId: null,
      acquiredAt: null,
      dismissedAt: null,
      removedFromSourceAt: null,
      createdAt: fiveDaysAgo,
      updatedAt: fiveDaysAgo,
    },
    {
      id: 104,
      sourceKind: "apple_music",
      sourceId: 1,
      sourcePlaylistName: "Favorite Songs",
      externalId: "AM_TRACK_104",
      status: "to_acquire",
      title: "Tin Tin Deo",
      artist: "Dizzy Gillespie",
      album: "Dizzy Gillespie at Newport",
      albumArtist: "Dizzy Gillespie",
      genre: "Jazz",
      year: 1957,
      durationMs: 312_000,
      cloudStatus: "subscription",
      sourceDateAdded: sevenDaysAgo,
      notes: "Warmup opener",
      matchedTrackId: null,
      matchedTrackPersistentId: null,
      acquiredAt: null,
      dismissedAt: null,
      removedFromSourceAt: null,
      createdAt: sevenDaysAgo,
      updatedAt: sevenDaysAgo,
    },
    {
      id: 105,
      sourceKind: "apple_music",
      sourceId: 1,
      sourcePlaylistName: "Favorite Songs",
      externalId: "AM_TRACK_105",
      status: "to_acquire",
      title: "Victory",
      artist: "Wilfy D,Pariah",
      album: "Victory - Single",
      albumArtist: "Wilfy D",
      genre: "UK Garage",
      year: 2025,
      durationMs: 268_000,
      cloudStatus: "error",
      sourceDateAdded: sevenDaysAgo,
      notes: "",
      matchedTrackId: null,
      matchedTrackPersistentId: null,
      acquiredAt: null,
      dismissedAt: null,
      removedFromSourceAt: nowIso,
      createdAt: sevenDaysAgo,
      updatedAt: nowIso,
    },
    {
      id: 106,
      sourceKind: "apple_music",
      sourceId: 1,
      sourcePlaylistName: "Favorite Songs",
      externalId: "AM_TRACK_106",
      status: "acquired",
      title: fourthTrack?.title ?? "Windowlicker",
      artist: fourthTrack?.artist ?? "Aphex Twin",
      album: fourthTrack?.album ?? "Windowlicker EP",
      albumArtist: fourthTrack?.artist ?? "Aphex Twin",
      genre: fourthTrack?.genre ?? "IDM",
      year: fourthTrack?.year ?? 1999,
      durationMs: fourthTrack?.durationMs ?? 367_000,
      cloudStatus: "subscription",
      sourceDateAdded: twelveDaysAgo,
      notes: "Grabbed AIFF on Bandcamp",
      matchedTrackId: fourthTrack?.id ?? null,
      matchedTrackPersistentId: fourthTrack?.persistentId ?? null,
      acquiredAt: twoDaysAgo,
      dismissedAt: null,
      removedFromSourceAt: null,
      createdAt: twelveDaysAgo,
      updatedAt: twoDaysAgo,
    },
    {
      id: 107,
      sourceKind: "manual",
      sourceId: null,
      sourcePlaylistName: null,
      externalId: null,
      status: "dismissed",
      title: "Midnight Groove (Dub)",
      artist: "Ron Trent",
      album: "Prescription Classics",
      albumArtist: "",
      genre: "Deep House",
      year: 1994,
      durationMs: 410_000,
      cloudStatus: null,
      sourceDateAdded: twelveDaysAgo,
      notes: "Already own on vinyl",
      matchedTrackId: null,
      matchedTrackPersistentId: null,
      acquiredAt: null,
      dismissedAt: fiveDaysAgo,
      removedFromSourceAt: null,
      createdAt: twelveDaysAgo,
      updatedAt: fiveDaysAgo,
    },
  ];

  const initialCandidates: WantlistMatchCandidate[] = [];
  if (firstTrack !== undefined) {
    initialCandidates.push({
      wantlistItemId: 101,
      trackId: firstTrack.id,
      trackPersistentId: firstTrack.persistentId,
      trackTitle: "M04A",
      trackArtist: "Maurizio",
      trackDurationMs: 354_000,
      trackFormat: "aiff",
      trackLocation: firstTrack.location,
      confidence: "high",
      reason: "exact",
      alreadyInLibrary: false,
    });
  }
  if (secondTrack !== undefined) {
    initialCandidates.push({
      wantlistItemId: 102,
      trackId: secondTrack.id,
      trackPersistentId: secondTrack.persistentId,
      trackTitle: "You Can Always Leave (Curtains) (DJ Sprinkles Remix)",
      trackArtist: "Francis Harris",
      trackDurationMs: 491_000,
      trackFormat: "flac",
      trackLocation: secondTrack.location,
      confidence: "high",
      reason: "exact",
      alreadyInLibrary: true,
    });
  }
  if (thirdTrack !== undefined) {
    initialCandidates.push({
      wantlistItemId: 103,
      trackId: thirdTrack.id,
      trackPersistentId: thirdTrack.persistentId,
      trackTitle: "Deep Horizon (Extended Mix)",
      trackArtist: "Floating Points",
      trackDurationMs: 396_000,
      trackFormat: "aiff",
      trackLocation: thirdTrack.location,
      confidence: "possible",
      reason: "version_diff",
      alreadyInLibrary: false,
    });
  }

  return {
    sources,
    availablePlaylists,
    items,
    baselineSkippedCount: 12,
    settings: {
      autoSyncEnabled: true,
      autoSyncIntervalMs: 21_600_000,
      defaultCutoffDays: 30,
      lastAutoSyncAt: nowIso,
    },
    syncStatus: {
      isSyncing: false,
      lastSyncAt: nowIso,
    },
    initialCandidates,
  };
}
