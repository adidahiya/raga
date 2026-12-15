import {
  Badge,
  Button,
  Card,
  Input,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Spinner,
  toast,
} from "@adahiya/raga-design-system";
import { buildBandcampSearchUrl, buildWantlistSearchQuery } from "@adahiya/raga-lib/wantlist";
import { MainInvokeChannel, type WantlistItem } from "@adahiya/raga-types";
import classNames from "classnames";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  IoAdd,
  IoAlertCircle,
  IoOptionsOutline,
  IoRefresh,
  IoSearch,
  IoSparkles,
} from "react-icons/io5";

import EmptyState from "../../components/common/emptyState";
import { appStore } from "../../store/appStore";
import type { WantlistCloudFilter, WantlistTab } from "../../store/slices/wantlistSlice";
import { AddManualWantlistModal } from "./addManualWantlistModal";
import { ReadyToConfirmStrip } from "./readyToConfirmStrip";
import { WantlistItemRow } from "./wantlistItemRow";
import { WantlistSourcesModal } from "./wantlistSourcesModal";
import styles from "./wantlistView.module.scss";

const PRIVACY_AUTOMATION_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation";

function formatRelativeSyncTime(iso: string | null): string {
  if (iso === null) {
    return "Never synced";
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return "Never synced";
  }
  const diffMin = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (diffMin < 1) {
    return "Synced just now";
  }
  if (diffMin < 60) {
    return `Last synced ${String(diffMin)}m ago`;
  }
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) {
    return `Last synced ${String(diffHr)}h ago`;
  }
  return `Last synced ${new Date(ms).toLocaleDateString()}`;
}

export default function WantlistView() {
  const wantlistStatus = appStore.use.wantlistStatus();
  const wantlistItemsById = appStore.use.wantlistItemsById();
  const baselineSkippedCount = appStore.use.baselineSkippedCount();
  const wantlistSources = appStore.use.wantlistSources();
  const wantlistMatchCandidates = appStore.use.wantlistMatchCandidates();
  const wantlistSettings = appStore.use.wantlistSettings();
  const wantlistSyncStatus = appStore.use.wantlistSyncStatus();
  const activeTab = appStore.use.wantlistActiveTab();
  const searchQuery = appStore.use.wantlistSearchQuery();
  const cloudFilter = appStore.use.wantlistCloudFilter();
  const selectedIds = appStore.use.selectedWantlistItemIds();
  const musicNotRunningNotice = appStore.use.wantlistMusicNotRunningNotice();
  const tracksById = appStore.use.tracksById();
  const playlistsById = appStore.use.playlistsById();
  const playlistIdsByTrackId = appStore.use.playlistIdsByTrackId();

  const loadWantlistSnapshot = appStore.use.loadWantlistSnapshot();
  const syncWantlistNow = appStore.use.syncWantlistNow();
  const promoteWantlistBaseline = appStore.use.promoteWantlistBaseline();
  const addManualWantlistItem = appStore.use.addManualWantlistItem();
  const updateWantlistItem = appStore.use.updateWantlistItem();
  const dismissWantlistItems = appStore.use.dismissWantlistItems();
  const restoreWantlistItems = appStore.use.restoreWantlistItems();
  const confirmWantlistMatches = appStore.use.confirmWantlistMatches();
  const rejectWantlistMatch = appStore.use.rejectWantlistMatch();
  const updateWantlistSources = appStore.use.updateWantlistSources();
  const updateWantlistSettings = appStore.use.updateWantlistSettings();
  const playWantlistItemInMusic = appStore.use.playWantlistItemInMusic();
  const setActiveTab = appStore.use.setWantlistActiveTab();
  const setSearchQuery = appStore.use.setWantlistSearchQuery();
  const setCloudFilter = appStore.use.setWantlistCloudFilter();
  const toggleSelection = appStore.use.toggleWantlistSelection();
  const clearSelection = appStore.use.clearWantlistSelection();
  const setWorkspaceMode = appStore.use.setWorkspaceMode();
  const setSelectedTrackId = appStore.use.setSelectedTrackId();
  const setSelectedCollectionId = appStore.use.setSelectedCollectionId();

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [sourcesModalOpen, setSourcesModalOpen] = useState(false);

  useEffect(() => {
    if (wantlistStatus === "idle") {
      void loadWantlistSnapshot();
    }
  }, [wantlistStatus, loadWantlistSnapshot]);

  const allItems = useMemo(() => Object.values(wantlistItemsById), [wantlistItemsById]);

  const tabCounts = useMemo(() => {
    let toAcquire = 0;
    let acquired = 0;
    let dismissed = 0;
    for (const item of allItems) {
      if (item.status === "to_acquire") toAcquire += 1;
      else if (item.status === "acquired") acquired += 1;
      else if (item.status === "dismissed") dismissed += 1;
    }
    return { toAcquire, acquired, dismissed };
  }, [allItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allItems
      .filter((item) => item.status === activeTab)
      .filter((item) => {
        if (cloudFilter === "subscription") {
          return item.cloudStatus === "subscription";
        }
        return true;
      })
      .filter((item) => {
        if (q.length === 0) return true;
        return (
          item.title.toLowerCase().includes(q) ||
          item.artist.toLowerCase().includes(q) ||
          item.album.toLowerCase().includes(q) ||
          item.notes.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const dateA = a.sourceDateAdded ?? a.createdAt;
        const dateB = b.sourceDateAdded ?? b.createdAt;
        return dateB.localeCompare(dateA) || b.id - a.id;
      });
  }, [allItems, activeTab, cloudFilter, searchQuery]);

  const activeSourceLabel = useMemo(() => {
    const enabled = wantlistSources.filter((s) => s.enabled);
    if (enabled.length === 0) {
      return "Favorite Songs (default)";
    }
    if (enabled.length === 1) {
      return enabled[0].name;
    }
    return `${enabled[0].name} +${String(enabled.length - 1)}`;
  }, [wantlistSources]);

  const handleSyncNow = useCallback(
    async (allowLaunch: boolean) => {
      try {
        const res = await syncWantlistNow({ allowLaunch });
        if (res?.outcome === "synced") {
          toast.success(
            res.addedToAcquireCount > 0
              ? `Synced Apple Music — ${String(res.addedToAcquireCount)} new ${res.addedToAcquireCount === 1 ? "track" : "tracks"} added`
              : "Apple Music playlists up to date",
          );
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to sync Apple Music";
        toast.error(message);
      }
    },
    [syncWantlistNow],
  );

  const handleOpenExternalUrl = useCallback((url: string) => {
    if (typeof window.api.invokeMain === "function") {
      void window.api
        .invokeMain(MainInvokeChannel.SHELL_OPEN_EXTERNAL, { url })
        .catch((err: unknown) => {
          toast.error(err instanceof Error ? err.message : "Failed to open external link");
        });
    } else if (url.startsWith("https://")) {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }, []);

  const handleOpenBandcamp = useCallback(
    (item: WantlistItem) => {
      handleOpenExternalUrl(buildBandcampSearchUrl(item.artist, item.title));
    },
    [handleOpenExternalUrl],
  );

  const handleCopyNicotine = useCallback((item: WantlistItem) => {
    const query = buildWantlistSearchQuery(item.artist, item.title, "nicotine");
    void navigator.clipboard
      .writeText(query)
      .then(() => {
        toast.success(`Copied for Nicotine+: "${query}"`);
      })
      .catch((err: unknown) => {
        toast.error(err instanceof Error ? err.message : "Failed to copy query to clipboard");
      });
  }, []);

  const handlePlayInMusic = useCallback(
    (item: WantlistItem) => {
      if (item.externalId === null) {
        return;
      }
      void playWantlistItemInMusic(item.externalId, item.sourcePlaylistName)
        .then((played) => {
          if (!played) {
            toast.error("Could not find track in Music.app");
          }
        })
        .catch((err: unknown) => {
          toast.error(err instanceof Error ? err.message : "Failed to play track in Music.app");
        });
    },
    [playWantlistItemInMusic],
  );

  const handleDismissIds = useCallback(
    (itemIds: number[]) => {
      void dismissWantlistItems(itemIds)
        .then((count) => {
          if (count > 0) {
            toast.success(`Dismissed ${String(count)} ${count === 1 ? "track" : "tracks"}`, {
              action: {
                label: "Undo",
                onClick: () => {
                  void restoreWantlistItems(itemIds).catch((err: unknown) => {
                    toast.error(err instanceof Error ? err.message : "Failed to undo dismiss");
                  });
                },
              },
            });
          }
        })
        .catch((err: unknown) => {
          toast.error(err instanceof Error ? err.message : "Failed to dismiss tracks");
        });
    },
    [dismissWantlistItems, restoreWantlistItems],
  );

  const handleDismissSingle = useCallback(
    (id: number) => {
      handleDismissIds([id]);
    },
    [handleDismissIds],
  );

  const handleUpdateNotes = useCallback(
    (id: number, notes: string) => {
      void updateWantlistItem(id, { notes }).catch((err: unknown) => {
        toast.error(err instanceof Error ? err.message : "Failed to save note");
      });
    },
    [updateWantlistItem],
  );

  const handleRestoreId = useCallback(
    (itemId: number) => {
      void restoreWantlistItems([itemId])
        .then(() => {
          toast.success("Moved to To Acquire");
        })
        .catch((err: unknown) => {
          toast.error(err instanceof Error ? err.message : "Failed to restore track");
        });
    },
    [restoreWantlistItems],
  );

  const handleConfirmPairs = useCallback(
    (pairs: { itemId: number; trackId: number }[]) => {
      void confirmWantlistMatches(pairs)
        .then((count) => {
          if (count > 0) {
            toast.success(
              `Marked ${String(count)} ${count === 1 ? "track" : "tracks"} as Acquired`,
            );
          }
        })
        .catch((err: unknown) => {
          toast.error(err instanceof Error ? err.message : "Failed to confirm match");
        });
    },
    [confirmWantlistMatches],
  );

  const handleRejectPair = useCallback(
    (itemId: number, trackId: number) => {
      void rejectWantlistMatch(itemId, trackId)
        .then((rejected) => {
          if (rejected) {
            toast.info("Match dismissed — won't suggest this pair again");
          }
        })
        .catch((err: unknown) => {
          toast.error(err instanceof Error ? err.message : "Failed to reject match");
        });
    },
    [rejectWantlistMatch],
  );

  const handleJumpToLibraryTrack = useCallback(
    (trackId: number) => {
      setSelectedCollectionId("virtual:all");
      setSelectedTrackId(trackId);
      setWorkspaceMode("tracks");
    },
    [setSelectedCollectionId, setSelectedTrackId, setWorkspaceMode],
  );

  const handleRevealTrackInFinder = useCallback(
    (trackId: number) => {
      const track = tracksById[trackId] as { location: string } | undefined;
      if (track === undefined || track.location.length === 0) {
        toast.info("Matched track file path is unavailable");
        return;
      }
      if (typeof window.api.invokeMain === "function") {
        void window.api
          .invokeMain(MainInvokeChannel.SHELL_REVEAL_FILES, { filepaths: [track.location] })
          .catch((err: unknown) => {
            toast.error(err instanceof Error ? err.message : "Failed to reveal file in Finder");
          });
      } else {
        toast.info(`File path: ${track.location}`);
      }
    },
    [tracksById],
  );

  const handlePromoteBaseline = useCallback(
    async (cutoffDays: number | null) => {
      try {
        const count = await promoteWantlistBaseline(cutoffDays);
        if (count > 0) {
          toast.success(`Pulled ${String(count)} older favorites into To Acquire`);
        } else {
          toast.info("No additional archived favorites matched that window");
        }
        return count;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to pull older favorites");
        return 0;
      }
    },
    [promoteWantlistBaseline],
  );

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const hasPermissionError = wantlistSyncStatus.errorCode === "APPLE_MUSIC_PERMISSION_DENIED";
  const floodGuardCount = wantlistSyncStatus.floodGuardSkippedCount ?? 0;

  return (
    <Card className={classNames("p-0", styles.wantlistRoot)}>
      {/* Header Bar */}
      <div className={styles.headerBar}>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <IoSparkles className="text-accent-primary" size={18} aria-hidden="true" />
            <h1 className="text-heading-sm font-semibold text-text-primary">Wantlist</h1>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setSourcesModalOpen(true);
            }}
          >
            <IoOptionsOutline size={14} aria-hidden="true" />
            <span>Sources: {activeSourceLabel}</span>
          </Button>
          <span className="text-body-xs text-text-muted">
            {formatRelativeSyncTime(wantlistSyncStatus.lastSyncAt)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={wantlistSyncStatus.isSyncing}
            onClick={() => void handleSyncNow(false)}
          >
            {wantlistSyncStatus.isSyncing ? (
              <Spinner size="sm" />
            ) : (
              <IoRefresh size={14} aria-hidden="true" />
            )}
            <span>Sync Now</span>
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              setAddModalOpen(true);
            }}
          >
            <IoAdd size={15} aria-hidden="true" />
            <span>Add Track</span>
          </Button>
        </div>
      </div>

      <Separator orientation="horizontal" />

      {/* Inline Recovery / Guard Banners */}
      {hasPermissionError && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-warning/10 px-4 py-2.5 text-body-xs">
          <div className="flex items-center gap-2 text-text-primary">
            <IoAlertCircle className="text-warning" size={16} aria-hidden="true" />
            <span>Raga needs Automation permission to read playlists from Music.app.</span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                handleOpenExternalUrl(PRIVACY_AUTOMATION_URL);
              }}
            >
              Open Privacy Settings
            </Button>
            <Button size="sm" variant="primary" onClick={() => void handleSyncNow(false)}>
              Retry Sync
            </Button>
          </div>
        </div>
      )}

      {musicNotRunningNotice && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-2 px-4 py-2 text-body-xs">
          <span className="text-text-primary">
            Music.app isn&apos;t running — Raga never auto-launches it in the background.
          </span>
          <Button size="sm" variant="primary" onClick={() => void handleSyncNow(true)}>
            Open Music &amp; Sync
          </Button>
        </div>
      )}

      {floodGuardCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-2 px-4 py-2 text-body-xs">
          <span className="text-text-primary">
            Found {floodGuardCount} older favorites skipped by the flood guard — pull them in?
          </span>
          <Button size="sm" variant="secondary" onClick={() => void handlePromoteBaseline(null)}>
            Pull them in
          </Button>
        </div>
      )}

      {/* Sub-Tabs & Filters */}
      <div className={styles.filterBar}>
        <SegmentedControl
          size="sm"
          value={activeTab}
          onChange={(val) => {
            setActiveTab(val as WantlistTab);
          }}
          data={[
            { value: "to_acquire", label: `To Acquire (${String(tabCounts.toAcquire)})` },
            { value: "acquired", label: `Acquired (${String(tabCounts.acquired)})` },
            { value: "dismissed", label: `Dismissed (${String(tabCounts.dismissed)})` },
          ]}
        />

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-56">
            <Input
              value={searchQuery}
              placeholder="Search artist, title, notes..."
              aria-label="Search Wantlist"
              onChange={(e) => {
                setSearchQuery(e.target.value);
              }}
            />
          </div>
          <Select
            value={cloudFilter}
            onValueChange={(val) => {
              setCloudFilter(val as WantlistCloudFilter);
            }}
          >
            <SelectTrigger className="w-36" aria-label="Filter by cloud status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All tracks</SelectItem>
              <SelectItem value="subscription">Streaming only</SelectItem>
            </SelectContent>
          </Select>
          {baselineSkippedCount > 0 && (
            <Badge variant="neutral">{baselineSkippedCount} archived</Badge>
          )}
        </div>
      </div>

      <Separator orientation="horizontal" />

      {/* Main Content Scroll Area */}
      <div className={styles.scrollArea}>
        {activeTab === "to_acquire" && (
          <ReadyToConfirmStrip
            candidates={wantlistMatchCandidates}
            itemsById={wantlistItemsById}
            tracksById={tracksById}
            playlistsById={playlistsById}
            playlistIdsByTrackId={playlistIdsByTrackId}
            onConfirmPair={(itemId, trackId) => {
              handleConfirmPairs([{ itemId, trackId }]);
            }}
            onConfirmAllExact={handleConfirmPairs}
            onRejectPair={handleRejectPair}
            onRevealTrackInFinder={handleRevealTrackInFinder}
          />
        )}

        {filteredItems.length === 0 ? (
          <EmptyState
            title={
              activeTab === "to_acquire"
                ? "Nothing to acquire"
                : activeTab === "acquired"
                  ? "No acquired tracks yet"
                  : "No dismissed tracks"
            }
            description={
              activeTab === "to_acquire"
                ? "Click Sync Now to pull recent Apple Music favorites, or Add Track manually."
                : activeTab === "acquired"
                  ? "Confirmed matches between Wantlist and your local SSD library appear here."
                  : "Dismissed tracks are kept as tombstones so they won't re-appear on sync."
            }
            icon={<IoSearch size={40} />}
          />
        ) : (
          <div className={styles.queueList}>
            {filteredItems.map((item) => (
              <WantlistItemRow
                key={item.id}
                item={item}
                selected={selectedIdSet.has(item.id)}
                onToggleSelect={toggleSelection}
                onPlayInMusic={handlePlayInMusic}
                onOpenBandcamp={handleOpenBandcamp}
                onCopyNicotine={handleCopyNicotine}
                onDismiss={handleDismissSingle}
                onRestore={handleRestoreId}
                onUpdateNotes={handleUpdateNotes}
                onJumpToLibraryTrack={handleJumpToLibraryTrack}
              />
            ))}
          </div>
        )}
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className={styles.bulkBar}>
          <span className="text-body-sm font-medium text-text-primary">
            {selectedIds.length} selected
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                handleDismissIds(selectedIds);
              }}
            >
              Dismiss Selected
            </Button>
            <Button size="sm" variant="ghost" onClick={clearSelection}>
              Clear Selection
            </Button>
          </div>
        </div>
      )}

      {/* Modals */}
      <AddManualWantlistModal
        open={addModalOpen}
        onOpenChange={setAddModalOpen}
        onAddBatch={async (items) => {
          for (const input of items) {
            await addManualWantlistItem(input);
          }
          if (items.length === 1) {
            toast.success(`Added "${items[0].title}" to Wantlist`);
          } else {
            toast.success(`Added ${String(items.length)} tracks to Wantlist`);
          }
        }}
      />

      <WantlistSourcesModal
        open={sourcesModalOpen}
        onOpenChange={setSourcesModalOpen}
        sources={wantlistSources}
        settings={wantlistSettings}
        baselineSkippedCount={baselineSkippedCount}
        onSaveSources={async (nextSources) => {
          await updateWantlistSources(nextSources);
          toast.success("Wantlist sources updated");
        }}
        onSaveSettings={async (patch) => {
          await updateWantlistSettings(patch);
        }}
        onPromoteBaseline={handlePromoteBaseline}
      />
    </Card>
  );
}
WantlistView.displayName = "WantlistView";
