import {
  UtilityRpcChannel,
  type WantlistItem,
  type WantlistMatchCandidate,
  type WantlistMatchCandidatesUpdatedPayload,
  type WantlistSettings,
  type WantlistSnapshot,
  type WantlistSource,
  type WantlistSourceKind,
  type WantlistStateUpdatedPayload,
  type WantlistSyncStatus,
  type WantlistSyncSummary,
} from "@adahiya/raga-types";
import { Roarr as log } from "roarr";

import type { AppStoreSliceCreator } from "../zustandUtils";

export type WantlistTab = "to_acquire" | "acquired" | "dismissed";
export type WantlistCloudFilter = "all" | "subscription";

export interface WantlistState {
  wantlistStatus: "idle" | "loading" | "ready" | "error";
  wantlistItemsById: Record<number, WantlistItem>;
  baselineSkippedCount: number;
  wantlistSources: WantlistSource[];
  wantlistMatchCandidates: WantlistMatchCandidate[];
  wantlistMatchCandidateCounts: WantlistMatchCandidatesUpdatedPayload;
  wantlistSettings: WantlistSettings;
  wantlistSyncStatus: WantlistSyncStatus;
  wantlistActiveTab: WantlistTab;
  wantlistSearchQuery: string;
  wantlistCloudFilter: WantlistCloudFilter;
  selectedWantlistItemIds: number[];
  wantlistMusicNotRunningNotice: boolean;
}

export interface WantlistActions {
  applyWantlistSnapshot: (snapshot: WantlistSnapshot) => void;
  applyWantlistStateUpdate: (payload: WantlistStateUpdatedPayload) => void;
  setWantlistSyncStatus: (status: WantlistSyncStatus) => void;
  setWantlistMatchCandidateCounts: (counts: WantlistMatchCandidatesUpdatedPayload) => void;
  loadWantlistSnapshot: () => Promise<void>;
  syncWantlistNow: (options?: {
    sourceIds?: number[];
    allowLaunch?: boolean;
  }) => Promise<WantlistSyncSummary | undefined>;
  maybeAutoSyncWantlist: () => Promise<void>;
  promoteWantlistBaseline: (cutoffDays: number | null, sourceId?: number) => Promise<number>;
  addManualWantlistItem: (input: {
    artist: string;
    title: string;
    album?: string;
    notes?: string;
  }) => Promise<WantlistItem | undefined>;
  updateWantlistItem: (
    itemId: number,
    patch: { title?: string; artist?: string; album?: string; notes?: string },
  ) => Promise<void>;
  dismissWantlistItems: (itemIds: number[]) => Promise<number>;
  restoreWantlistItems: (itemIds: number[]) => Promise<number>;
  confirmWantlistMatches: (pairs: { itemId: number; trackId: number }[]) => Promise<number>;
  rejectWantlistMatch: (itemId: number, trackId: number) => Promise<boolean>;
  updateWantlistSources: (
    sources: {
      id?: number;
      kind: WantlistSourceKind;
      name: string;
      externalId?: string | null;
      enabled: boolean;
      initialCutoffDays: number | null;
    }[],
  ) => Promise<void>;
  updateWantlistSettings: (patch: {
    autoSyncEnabled?: boolean;
    autoSyncIntervalMs?: number;
    defaultCutoffDays?: number | null;
  }) => Promise<void>;
  playWantlistItemInMusic: (externalId: string, playlistHint?: string | null) => Promise<boolean>;
  setWantlistActiveTab: (tab: WantlistTab) => void;
  setWantlistSearchQuery: (query: string) => void;
  setWantlistCloudFilter: (filter: WantlistCloudFilter) => void;
  toggleWantlistSelection: (itemId: number) => void;
  setSelectedWantlistItemIds: (itemIds: number[]) => void;
  clearWantlistSelection: () => void;
  dismissMusicNotRunningNotice: () => void;
}

function summarizeCandidates(
  candidates: readonly WantlistMatchCandidate[],
): WantlistMatchCandidatesUpdatedPayload {
  let highCount = 0;
  let possibleCount = 0;
  for (const c of candidates) {
    if (c.confidence === "high") {
      highCount += 1;
    } else {
      possibleCount += 1;
    }
  }
  return { highCount, possibleCount, totalCount: candidates.length };
}

function indexItemsById(items: readonly WantlistItem[]): Record<number, WantlistItem> {
  const byId: Record<number, WantlistItem> = {};
  for (const item of items) {
    byId[item.id] = item;
  }
  return byId;
}

// Monotonic client-side sequence guard so an older in-flight snapshot RPC
// never overwrites a newer WANTLIST_STATE_UPDATED push.
let wantlistStateSeq = 0;

export const createWantlistSlice: AppStoreSliceCreator<WantlistState & WantlistActions> = (
  set,
  get,
) => ({
  wantlistStatus: "idle",
  wantlistItemsById: {},
  baselineSkippedCount: 0,
  wantlistSources: [],
  wantlistMatchCandidates: [],
  wantlistMatchCandidateCounts: { highCount: 0, possibleCount: 0, totalCount: 0 },
  wantlistSettings: {
    autoSyncEnabled: true,
    autoSyncIntervalMs: 21_600_000,
    defaultCutoffDays: 30,
    lastAutoSyncAt: null,
  },
  wantlistSyncStatus: {
    isSyncing: false,
    lastSyncAt: null,
  },
  wantlistActiveTab: "to_acquire",
  wantlistSearchQuery: "",
  wantlistCloudFilter: "all",
  selectedWantlistItemIds: [],
  wantlistMusicNotRunningNotice: false,

  applyWantlistSnapshot: (snapshot) => {
    wantlistStateSeq += 1;
    set((state) => {
      state.wantlistStatus = "ready";
      state.wantlistItemsById = indexItemsById(snapshot.items);
      state.baselineSkippedCount = snapshot.baselineSkippedCount;
      state.wantlistSources = snapshot.sources;
      state.wantlistMatchCandidates = snapshot.matchCandidates;
      state.wantlistMatchCandidateCounts = summarizeCandidates(snapshot.matchCandidates);
      state.wantlistSettings = snapshot.settings;
      state.wantlistSyncStatus = snapshot.syncStatus;
      state.selectedWantlistItemIds = state.selectedWantlistItemIds.filter((id) => {
        const item = state.wantlistItemsById[id] as WantlistItem | undefined;
        return item?.status === state.wantlistActiveTab;
      });
    });
  },

  applyWantlistStateUpdate: (payload) => {
    wantlistStateSeq += 1;
    set((state) => {
      state.wantlistStatus = "ready";
      state.wantlistItemsById = indexItemsById(payload.items);
      state.baselineSkippedCount = payload.baselineSkippedCount;
      state.wantlistSources = payload.sources;
      state.wantlistMatchCandidates = payload.matchCandidates;
      state.wantlistMatchCandidateCounts = summarizeCandidates(payload.matchCandidates);
      state.selectedWantlistItemIds = state.selectedWantlistItemIds.filter((id) => {
        const item = state.wantlistItemsById[id] as WantlistItem | undefined;
        return item?.status === state.wantlistActiveTab;
      });
    });
  },

  setWantlistSyncStatus: (status) => {
    set((state) => {
      state.wantlistSyncStatus = status;
    });
  },

  setWantlistMatchCandidateCounts: (counts) => {
    set((state) => {
      state.wantlistMatchCandidateCounts = counts;
    });
  },

  loadWantlistSnapshot: async () => {
    if (typeof window === "undefined" || typeof window.api.request !== "function") {
      return;
    }
    const startSeq = wantlistStateSeq;
    set((state) => {
      if (state.wantlistStatus === "idle") {
        state.wantlistStatus = "loading";
      }
    });
    try {
      const snapshot = await window.api.request(UtilityRpcChannel.WANTLIST_LOAD_SNAPSHOT);
      if (wantlistStateSeq !== startSeq) {
        return;
      }
      get().applyWantlistSnapshot(snapshot);
    } catch (err) {
      log.warn({ err: String(err) }, "[client] failed to load wantlist snapshot");
      set((state) => {
        state.wantlistStatus = "error";
      });
    }
  },

  syncWantlistNow: async (options) => {
    if (typeof window === "undefined" || typeof window.api.request !== "function") {
      return undefined;
    }
    set((state) => {
      state.wantlistMusicNotRunningNotice = false;
    });
    const summary = await window.api.request(UtilityRpcChannel.WANTLIST_SYNC_NOW, {
      sourceIds: options?.sourceIds,
      allowLaunch: options?.allowLaunch,
    });
    if (summary.outcome === "music_not_running") {
      set((state) => {
        state.wantlistMusicNotRunningNotice = true;
      });
    }
    return summary;
  },

  maybeAutoSyncWantlist: async () => {
    if (typeof window === "undefined" || typeof window.api.request !== "function") {
      return;
    }
    try {
      await window.api.request(UtilityRpcChannel.WANTLIST_MAYBE_AUTO_SYNC);
    } catch (err) {
      log.debug({ err: String(err) }, "[client] background wantlist auto-sync skipped");
    }
  },

  promoteWantlistBaseline: async (cutoffDays, sourceId) => {
    if (typeof window === "undefined" || typeof window.api.request !== "function") {
      return 0;
    }
    const res = await window.api.request(UtilityRpcChannel.WANTLIST_PROMOTE_BASELINE, {
      cutoffDays,
      sourceId,
    });
    return res.promotedCount;
  },

  addManualWantlistItem: async (input) => {
    if (typeof window === "undefined" || typeof window.api.request !== "function") {
      return undefined;
    }
    const res = await window.api.request(UtilityRpcChannel.WANTLIST_ADD_MANUAL_ITEM, input);
    return res.item;
  },

  updateWantlistItem: async (itemId, patch) => {
    if (typeof window === "undefined" || typeof window.api.request !== "function") {
      return;
    }
    await window.api.request(UtilityRpcChannel.WANTLIST_UPDATE_ITEM, { itemId, patch });
  },

  dismissWantlistItems: async (itemIds) => {
    if (typeof window === "undefined" || typeof window.api.request !== "function") {
      return 0;
    }
    const res = await window.api.request(UtilityRpcChannel.WANTLIST_DISMISS_ITEMS, { itemIds });
    set((state) => {
      const dismissedSet = new Set(itemIds);
      state.selectedWantlistItemIds = state.selectedWantlistItemIds.filter(
        (id) => !dismissedSet.has(id),
      );
    });
    return res.dismissedCount;
  },

  restoreWantlistItems: async (itemIds) => {
    if (typeof window === "undefined" || typeof window.api.request !== "function") {
      return 0;
    }
    const res = await window.api.request(UtilityRpcChannel.WANTLIST_RESTORE_ITEMS, { itemIds });
    return res.restoredCount;
  },

  confirmWantlistMatches: async (pairs) => {
    if (typeof window === "undefined" || typeof window.api.request !== "function") {
      return 0;
    }
    const res = await window.api.request(UtilityRpcChannel.WANTLIST_CONFIRM_MATCHES, { pairs });
    return res.confirmedCount;
  },

  rejectWantlistMatch: async (itemId, trackId) => {
    if (typeof window === "undefined" || typeof window.api.request !== "function") {
      return false;
    }
    const res = await window.api.request(UtilityRpcChannel.WANTLIST_REJECT_MATCH, {
      itemId,
      trackId,
    });
    return res.rejected;
  },

  updateWantlistSources: async (sources) => {
    if (typeof window === "undefined" || typeof window.api.request !== "function") {
      return;
    }
    const res = await window.api.request(UtilityRpcChannel.WANTLIST_UPDATE_SOURCES, { sources });
    set((state) => {
      state.wantlistSources = res.sources;
    });
  },

  updateWantlistSettings: async (patch) => {
    if (typeof window === "undefined" || typeof window.api.request !== "function") {
      return;
    }
    const res = await window.api.request(UtilityRpcChannel.WANTLIST_UPDATE_SETTINGS, patch);
    set((state) => {
      state.wantlistSettings = res.settings;
    });
  },

  playWantlistItemInMusic: async (externalId, playlistHint) => {
    if (typeof window === "undefined" || typeof window.api.request !== "function") {
      return false;
    }
    const res = await window.api.request(UtilityRpcChannel.WANTLIST_PLAY_IN_APPLE_MUSIC, {
      externalId,
      playlistHint,
    });
    return res.played;
  },

  setWantlistActiveTab: (tab) => {
    set((state) => {
      state.wantlistActiveTab = tab;
      state.selectedWantlistItemIds = [];
    });
  },

  setWantlistSearchQuery: (query) => {
    set((state) => {
      state.wantlistSearchQuery = query;
    });
  },

  setWantlistCloudFilter: (filter) => {
    set((state) => {
      state.wantlistCloudFilter = filter;
    });
  },

  toggleWantlistSelection: (itemId) => {
    set((state) => {
      const idx = state.selectedWantlistItemIds.indexOf(itemId);
      if (idx >= 0) {
        state.selectedWantlistItemIds.splice(idx, 1);
      } else {
        state.selectedWantlistItemIds.push(itemId);
      }
    });
  },

  setSelectedWantlistItemIds: (itemIds) => {
    set((state) => {
      state.selectedWantlistItemIds = itemIds;
    });
  },

  clearWantlistSelection: () => {
    set((state) => {
      state.selectedWantlistItemIds = [];
    });
  },

  dismissMusicNotRunningNotice: () => {
    set((state) => {
      state.wantlistMusicNotRunningNotice = false;
    });
  },
});
