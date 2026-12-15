import { Button, Input, Separator, toast } from "@adahiya/raga-design-system";
import { type NativeTrack, type TrackTagPatch, UtilityRpcChannel } from "@adahiya/raga-types";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  IoClose,
  IoCloudOffline,
  IoDisc,
  IoFolderOpenOutline,
  IoImageOutline,
  IoMusicalNote,
  IoSave,
} from "react-icons/io5";

import { DEFAULT_AUDIO_FILES_SERVER_PORT } from "../../common/constants";
import { formatAudioDuration } from "../../common/format";
import { getMockArtworkDataUrl } from "../../common/mockNativeLibrary";
import { appStore } from "../../store/appStore";

export function resolveArtworkUrl(
  artworkHash: string | null,
  size: "thumb" | "full",
  trackId?: number,
): string | null {
  const platform =
    typeof window !== "undefined"
      ? (window.api as { platform?: string } | undefined)?.platform
      : "web";
  if (platform === "web") {
    return artworkHash !== null ? getMockArtworkDataUrl(artworkHash) : null;
  }
  if (artworkHash !== null) {
    return `http://localhost:${DEFAULT_AUDIO_FILES_SERVER_PORT.toString()}/artwork/${artworkHash}?size=${size}`;
  }
  if (trackId !== undefined) {
    return `http://localhost:${DEFAULT_AUDIO_FILES_SERVER_PORT.toString()}/track-artwork/${String(trackId)}?size=${size}`;
  }
  return null;
}

interface DraftFields {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  grouping: string;
  comments: string;
  trackNumber: string;
  year: string;
  bpm: string;
  rating: string;
}

function trackToDraft(track: NativeTrack): DraftFields {
  return {
    title: track.title,
    artist: track.artist,
    album: track.album,
    albumArtist: track.albumArtist,
    genre: track.genre,
    grouping: track.grouping,
    comments: track.comments,
    trackNumber: track.trackNumber !== null ? String(track.trackNumber) : "",
    year: track.year !== null ? String(track.year) : "",
    bpm: track.bpm !== null ? String(track.bpm) : "",
    rating: String(track.rating),
  };
}

function tracksToDraftAndMixed(tracks: NativeTrack[]): {
  draft: DraftFields;
  mixed: Set<keyof DraftFields>;
} {
  if (tracks.length === 0) {
    return {
      draft: {
        title: "",
        artist: "",
        album: "",
        albumArtist: "",
        genre: "",
        grouping: "",
        comments: "",
        trackNumber: "",
        year: "",
        bpm: "",
        rating: "0",
      },
      mixed: new Set(),
    };
  }
  const first = trackToDraft(tracks[0]);
  if (tracks.length === 1) {
    return { draft: first, mixed: new Set() };
  }
  const mixed = new Set<keyof DraftFields>();
  const draft: DraftFields = { ...first };
  const keys = Object.keys(first) as (keyof DraftFields)[];
  for (const key of keys) {
    const allSame = tracks.every((t) => trackToDraft(t)[key] === first[key]);
    if (!allSame) {
      mixed.add(key);
      draft[key] = "";
    }
  }
  return { draft, mixed };
}

export interface TrackInspectorPanelProps {
  selectedTrackIds?: number[];
}

export const TrackInspectorPanel: React.FC<TrackInspectorPanelProps> = ({ selectedTrackIds }) => {
  const isInspectorOpen = appStore.use.isInspectorOpen();
  const setInspectorOpen = appStore.use.setInspectorOpen();
  const inspectedTrackIds = appStore.use.inspectedTrackIds();
  const tracksById = appStore.use.tracksById();
  const playlistsById = appStore.use.playlistsById();
  const playlistIdsByTrackId = appStore.use.playlistIdsByTrackId();
  const setSelectedCollectionId = appStore.use.setSelectedCollectionId();
  const volumeStatusByPath = appStore.use.volumeStatusByPath();

  const activeTracks = useMemo(() => {
    const ids = selectedTrackIds ?? inspectedTrackIds;
    return ids
      .map((id) => tracksById[id] as NativeTrack | undefined)
      .filter((t): t is NativeTrack => t !== undefined);
  }, [selectedTrackIds, inspectedTrackIds, tracksById]);

  const primaryTrack = activeTracks.at(0);
  const isMultiSelect = activeTracks.length > 1;
  const activeTrackKey = activeTracks.map((t) => t.id).join(",");

  const initialComputed = useMemo(() => tracksToDraftAndMixed(activeTracks), [activeTracks]);
  const [draft, setDraft] = useState<DraftFields>(() => initialComputed.draft);
  const [dirtyFields, setDirtyFields] = useState<Set<keyof DraftFields>>(() => new Set());
  const [isSaving, setIsSaving] = useState(false);
  const [saveErrors, setSaveErrors] = useState<{ trackId: number; message: string }[]>([]);
  const [isReplacingArtwork, setIsReplacingArtwork] = useState(false);
  const [artworkReplaceProgress, setArtworkReplaceProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [isDragOverArtwork, setIsDragOverArtwork] = useState(false);
  const [failedArtworkUrls, setFailedArtworkUrls] = useState<Set<string>>(() => new Set());
  const artworkFileInputRef = useRef<HTMLInputElement | null>(null);

  const primaryArtworkUrl =
    primaryTrack !== undefined
      ? resolveArtworkUrl(primaryTrack.artworkHash, "full", primaryTrack.id)
      : null;
  const artworkLoadFailed = primaryArtworkUrl !== null && failedArtworkUrls.has(primaryArtworkUrl);

  const markArtworkUrlFailed = (url: string) => {
    setFailedArtworkUrls((prev) => {
      if (prev.has(url)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const lastTrackKeyRef = useRef<string>(activeTrackKey);
  const dirtyFieldsRef = useRef<Set<keyof DraftFields>>(dirtyFields);
  dirtyFieldsRef.current = dirtyFields;

  useEffect(() => {
    if (lastTrackKeyRef.current !== activeTrackKey) {
      lastTrackKeyRef.current = activeTrackKey;
      setDraft(initialComputed.draft);
      setDirtyFields(new Set());
      return;
    }
    // Same track selection updated in the background (e.g. scan/delta): only refresh
    // untouched fields so unsaved user edits are preserved.
    const dirty = dirtyFieldsRef.current;
    if (dirty.size === 0) {
      setDraft(initialComputed.draft);
      return;
    }
    setDraft((prev) => {
      const next = { ...initialComputed.draft };
      for (const field of dirty) {
        next[field] = prev[field];
      }
      return next;
    });
  }, [activeTrackKey, initialComputed.draft]);

  const updateField = (field: keyof DraftFields, value: string) => {
    setDraft((d) => ({ ...d, [field]: value }));
    setDirtyFields((prev) => {
      if (prev.has(field)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(field);
      return next;
    });
  };

  if (!isInspectorOpen) {
    return null;
  }

  if (primaryTrack === undefined) {
    return (
      <aside aria-label="Track Inspector" className="flex h-full w-full flex-col bg-surface-1 p-3">
        <div className="flex items-center justify-between">
          <span className="text-body-sm font-semibold">Track Inspector</span>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Close Track Inspector"
            onClick={() => {
              setInspectorOpen(false);
            }}
          >
            <IoClose />
          </Button>
        </div>
        <p className="mt-4 text-body-sm text-text-muted">
          Select one or more tracks in the table to inspect or edit tags.
        </p>
      </aside>
    );
  }

  const artworkUrl = primaryArtworkUrl;
  const isOffline = activeTracks.some((t) => volumeStatusByPath[t.volumePath] === "offline");
  const memberPlaylistIds = playlistIdsByTrackId[primaryTrack.id] ?? [];

  const handleSave = async () => {
    if (dirtyFields.size === 0) {
      return;
    }

    const patch: TrackTagPatch = {};
    if (dirtyFields.has("title")) {
      patch.title = draft.title;
    }
    if (dirtyFields.has("artist")) {
      patch.artist = draft.artist;
    }
    if (dirtyFields.has("album")) {
      patch.album = draft.album;
    }
    if (dirtyFields.has("albumArtist")) {
      patch.albumArtist = draft.albumArtist;
    }
    if (dirtyFields.has("genre")) {
      patch.genre = draft.genre;
    }
    if (dirtyFields.has("grouping")) {
      patch.grouping = draft.grouping;
    }
    if (dirtyFields.has("comments")) {
      patch.comments = draft.comments;
    }
    if (dirtyFields.has("year")) {
      const trimmed = draft.year.trim();
      if (trimmed.length === 0) {
        patch.year = null;
      } else if (!/^\d{1,4}$/.test(trimmed)) {
        toast.error(`Invalid year: "${trimmed}"`);
        return;
      } else {
        patch.year = Number.parseInt(trimmed, 10);
      }
    }
    if (dirtyFields.has("bpm")) {
      const trimmed = draft.bpm.trim();
      if (trimmed.length === 0) {
        patch.bpm = null;
      } else if (!/^\d+(\.\d+)?$/.test(trimmed)) {
        toast.error(`Invalid BPM: "${trimmed}"`);
        return;
      } else {
        patch.bpm = Number.parseFloat(trimmed);
      }
    }
    if (dirtyFields.has("rating")) {
      const trimmed = draft.rating.trim();
      if (trimmed.length === 0) {
        patch.rating = 0;
      } else if (!/^\d+$/.test(trimmed)) {
        toast.error(`Invalid rating: "${trimmed}"`);
        return;
      } else {
        patch.rating = Number.parseInt(trimmed, 10);
      }
    }

    if (dirtyFields.has("trackNumber")) {
      const trimmed = draft.trackNumber.trim();
      if (trimmed.length === 0) {
        patch.trackNumber = null;
      } else if (!/^\d+$/.test(trimmed)) {
        toast.error(`Invalid track number: "${trimmed}"`);
        return;
      } else {
        patch.trackNumber = Number.parseInt(trimmed, 10);
      }
    }

    setIsSaving(true);
    setSaveErrors([]);
    try {
      const api = window.api as {
        request?: (
          channel: UtilityRpcChannel,
          payload: unknown,
        ) => Promise<{ errors: { trackId: number; message: string }[] }>;
      };
      if (typeof api.request === "function") {
        const res = await api.request(UtilityRpcChannel.TRACKS_UPDATE_TAGS, {
          trackIds: activeTracks.map((t) => t.id),
          patch,
        });
        setSaveErrors(res.errors);
        if (res.errors.length > 0) {
          toast.error(`Failed to write ${String(res.errors.length)} track(s)`);
        } else {
          setDirtyFields(new Set());
          toast.success(
            isOffline
              ? "Saved offline (queued for volume reconnect)"
              : `Updated ${String(activeTracks.length)} track(s)`,
          );
        }
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleRevealInFinder = () => {
    const api = window.api as {
      showItemInFolder?: (filepath: string) => void;
    };
    if (typeof api.showItemInFolder === "function") {
      api.showItemInFolder(primaryTrack.location);
    } else {
      toast.info(`File path: ${primaryTrack.location}`);
    }
  };

  const replaceArtworkWithFile = async (file: File) => {
    if (isOffline) {
      return;
    }
    const targetTracks = activeTracks;
    setIsReplacingArtwork(true);
    setArtworkReplaceProgress({ done: 0, total: targetTracks.length });
    setSaveErrors([]);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = "";
      for (const byte of bytes) {
        binary += String.fromCharCode(byte);
      }
      const imageBytesBase64 = btoa(binary);
      const mimeType =
        file.type === "image/png" || file.type === "image/webp" ? file.type : "image/jpeg";
      const api = window.api as {
        request?: (
          channel: UtilityRpcChannel,
          payload: unknown,
        ) => Promise<{ artworkHash: string }>;
      };
      if (typeof api.request === "function") {
        const errors: { trackId: number; message: string }[] = [];
        let succeeded = 0;
        for (const track of targetTracks) {
          try {
            await api.request(UtilityRpcChannel.TRACKS_REPLACE_ARTWORK, {
              trackId: track.id,
              imageBytesBase64,
              mimeType,
            });
            succeeded += 1;
          } catch (err) {
            errors.push({
              trackId: track.id,
              message: err instanceof Error ? err.message : String(err),
            });
          }
          setArtworkReplaceProgress({
            done: succeeded + errors.length,
            total: targetTracks.length,
          });
        }

        setFailedArtworkUrls(new Set());
        if (errors.length > 0) {
          setSaveErrors(errors);
          toast.error(
            `Updated artwork on ${String(succeeded)}/${String(targetTracks.length)} track(s); ${String(errors.length)} failed`,
          );
        } else if (targetTracks.length === 1) {
          toast.success("Updated album artwork");
        } else {
          toast.success(`Updated album artwork on ${String(succeeded)} tracks`);
        }
      }
    } catch {
      toast.error("Failed to replace artwork");
    } finally {
      setIsReplacingArtwork(false);
      setArtworkReplaceProgress(null);
    }
  };

  const handleArtworkFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file !== undefined) {
      await replaceArtworkWithFile(file);
    }
  };

  const handleRemoveFromPlaylist = async (playlistId: number) => {
    const api = window.api as {
      request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
    };
    if (typeof api.request === "function") {
      await api.request(UtilityRpcChannel.PLAYLISTS_REMOVE_TRACKS, {
        playlistId,
        trackIds: [primaryTrack.id],
      });
      toast.success("Removed track from playlist");
    }
  };

  const handleAddToPlaylist = async (playlistId: number) => {
    const api = window.api as {
      request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
    };
    if (typeof api.request === "function") {
      await api.request(UtilityRpcChannel.PLAYLISTS_ADD_TRACKS, {
        playlistId,
        trackIds: activeTracks.map((t) => t.id),
      });
      toast.success("Added track to playlist");
    }
  };

  const manualPlaylists = Object.values(playlistsById).filter((p) => p.kind === "manual");
  const availablePlaylistsToAdd = manualPlaylists.filter((p) => !memberPlaylistIds.includes(p.id));

  return (
    <aside
      aria-label="Track Inspector"
      className="flex h-full w-full flex-col gap-3 overflow-y-auto bg-surface-1 p-3"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <IoDisc className="text-text-muted" />
          <span className="text-body-sm font-semibold">
            {isMultiSelect ? `Editing ${String(activeTracks.length)} Tracks` : "Track Inspector"}
          </span>
        </div>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Close Track Inspector"
          onClick={() => {
            setInspectorOpen(false);
          }}
        >
          <IoClose />
        </Button>
      </div>

      <div className="flex flex-col items-center gap-2">
        {isMultiSelect ? (
          <div
            aria-label="Album artwork dropzone"
            data-testid="batch-artwork-stack"
            className={`flex flex-col items-center gap-2 rounded-md border p-2 transition-colors ${
              isDragOverArtwork
                ? "border-accent-500 ring-2 ring-accent-500/40"
                : "border-transparent"
            }`}
            onDragOver={(e) => {
              if (!isOffline) {
                e.preventDefault();
                setIsDragOverArtwork(true);
              }
            }}
            onDragLeave={() => {
              setIsDragOverArtwork(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOverArtwork(false);
              if (!isOffline) {
                const file = e.dataTransfer.files.item(0);
                if (file?.type.startsWith("image/") === true) {
                  void replaceArtworkWithFile(file);
                }
              }
            }}
          >
            <div className="relative flex h-32 w-44 items-center justify-center">
              {activeTracks.slice(0, 3).map((t, idx, arr) => {
                const url = resolveArtworkUrl(t.artworkHash, "thumb", t.id);
                const cardFailed = url !== null && failedArtworkUrls.has(url);
                const centerOffset = idx - (arr.length - 1) / 2;
                const rotateDeg = centerOffset * 8;
                const translateX = centerOffset * 20;
                const translateY = Math.abs(centerOffset) * 4;
                return (
                  <div
                    key={t.id}
                    className="absolute flex h-24 w-24 items-center justify-center overflow-hidden rounded-md border border-border-default bg-surface-2 shadow-md transition-transform"
                    style={{
                      transform: `translate(${String(translateX)}px, ${String(translateY)}px) rotate(${String(rotateDeg)}deg)`,
                      zIndex: arr.length - idx,
                    }}
                  >
                    {url !== null && !cardFailed ? (
                      <img
                        src={url}
                        alt={t.title}
                        className="h-full w-full object-cover"
                        onError={() => {
                          markArtworkUrlFailed(url);
                        }}
                      />
                    ) : (
                      <IoMusicalNote size={28} className="text-text-muted" />
                    )}
                  </div>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <span
                data-testid="batch-selection-badge"
                className="rounded-full bg-accent-600/20 px-2.5 py-0.5 text-xs font-medium text-accent-300"
              >
                {String(activeTracks.length)} tracks selected
              </span>
              {activeTracks.length > 3 && (
                <span
                  data-testid="batch-artwork-more-badge"
                  className="rounded-full border border-border-default bg-surface-2 px-2 py-0.5 text-xs text-text-muted"
                >
                  &amp; {String(activeTracks.length - 3)} more
                </span>
              )}
            </div>
            <p className="text-center text-body-xs text-text-muted">
              Only fields you edit will be updated across selected tracks.
            </p>
          </div>
        ) : (
          <div
            aria-label="Album artwork dropzone"
            data-testid="artwork-dropzone"
            className={`flex h-40 w-40 items-center justify-center overflow-hidden rounded-md border bg-surface-2 transition-colors ${
              isDragOverArtwork
                ? "border-accent-500 ring-2 ring-accent-500/40"
                : "border-border-default"
            }`}
            onDragOver={(e) => {
              if (!isOffline) {
                e.preventDefault();
                setIsDragOverArtwork(true);
              }
            }}
            onDragLeave={() => {
              setIsDragOverArtwork(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOverArtwork(false);
              if (!isOffline) {
                const file = e.dataTransfer.files.item(0);
                if (file?.type.startsWith("image/") === true) {
                  void replaceArtworkWithFile(file);
                }
              }
            }}
          >
            {artworkUrl !== null && !artworkLoadFailed ? (
              <img
                src={artworkUrl}
                alt={`${primaryTrack.album || primaryTrack.title} artwork`}
                className="h-full w-full object-cover"
                onError={() => {
                  markArtworkUrlFailed(artworkUrl);
                }}
              />
            ) : (
              <IoMusicalNote size={48} className="text-text-muted" />
            )}
          </div>
        )}
        <input
          ref={artworkFileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            void handleArtworkFileSelected(e);
          }}
        />
        <Button
          size="sm"
          variant="secondary"
          disabled={isOffline || isReplacingArtwork}
          aria-label="Replace Artwork"
          title={
            isOffline
              ? "Volume is offline; artwork replacement requires online files"
              : isMultiSelect
                ? `Replace album artwork on ${String(activeTracks.length)} selected tracks`
                : "Replace album artwork"
          }
          onClick={() => {
            artworkFileInputRef.current?.click();
          }}
        >
          <IoImageOutline size={14} />
          <span>
            {isReplacingArtwork
              ? artworkReplaceProgress !== null && artworkReplaceProgress.total > 1
                ? `Replacing ${String(artworkReplaceProgress.done)}/${String(artworkReplaceProgress.total)}...`
                : "Replacing..."
              : isMultiSelect
                ? `Replace Art (${String(activeTracks.length)} tracks)`
                : "Replace Art"}
          </span>
        </Button>
        {!isMultiSelect && (
          <div className="flex w-full flex-col gap-1.5 rounded border border-border-default bg-surface-2/60 p-2 text-xs text-text-muted">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded bg-surface-2 px-1.5 py-0.5 uppercase">
                {primaryTrack.format}
              </span>
              {primaryTrack.bitrate !== null && (
                <span className="rounded bg-surface-2 px-1.5 py-0.5">
                  {String(primaryTrack.bitrate)} kbps
                </span>
              )}
              {primaryTrack.sampleRate !== null && (
                <span className="rounded bg-surface-2 px-1.5 py-0.5">
                  {(primaryTrack.sampleRate / 1000).toFixed(1)} kHz
                </span>
              )}
              {primaryTrack.bitDepth !== null && (
                <span className="rounded bg-surface-2 px-1.5 py-0.5">
                  {String(primaryTrack.bitDepth)}-bit
                </span>
              )}
              {primaryTrack.durationMs !== null && (
                <span className="rounded bg-surface-2 px-1.5 py-0.5">
                  {formatAudioDuration(primaryTrack.durationMs / 1000)}
                </span>
              )}
              {primaryTrack.fileSize !== null && (
                <span className="rounded bg-surface-2 px-1.5 py-0.5">
                  {(primaryTrack.fileSize / (1024 * 1024)).toFixed(1)} MB
                </span>
              )}
              {isOffline && (
                <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">
                  <IoCloudOffline /> Offline
                </span>
              )}
              {primaryTrack.tagsDirty && (
                <span className="rounded bg-blue-500/20 px-1.5 py-0.5 text-blue-300">
                  Pending Sync
                </span>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span
                className="truncate font-mono text-[11px] text-text-secondary"
                title={primaryTrack.location}
              >
                {primaryTrack.location}
              </span>
              <Button
                size="sm"
                variant="ghost"
                aria-label="Reveal in Finder"
                title="Reveal in Finder"
                onClick={handleRevealInFinder}
              >
                <IoFolderOpenOutline size={14} />
              </Button>
            </div>
          </div>
        )}
      </div>

      <Separator orientation="horizontal" />

      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSave();
        }}
      >
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-text-muted">Title</span>
          <Input
            aria-label="Title"
            value={draft.title}
            placeholder={initialComputed.mixed.has("title") ? "Multiple values" : "Title"}
            onChange={(e) => {
              updateField("title", e.target.value);
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-text-muted">Artist</span>
          <Input
            aria-label="Artist"
            value={draft.artist}
            placeholder={initialComputed.mixed.has("artist") ? "Multiple values" : "Artist"}
            onChange={(e) => {
              updateField("artist", e.target.value);
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-text-muted">Album</span>
          <Input
            aria-label="Album"
            value={draft.album}
            placeholder={initialComputed.mixed.has("album") ? "Multiple values" : "Album"}
            onChange={(e) => {
              updateField("album", e.target.value);
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-text-muted">Album Artist</span>
          <Input
            aria-label="Album Artist"
            value={draft.albumArtist}
            placeholder={
              initialComputed.mixed.has("albumArtist") ? "Multiple values" : "Album Artist"
            }
            onChange={(e) => {
              updateField("albumArtist", e.target.value);
            }}
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-text-muted">Genre</span>
            <Input
              aria-label="Genre"
              value={draft.genre}
              placeholder={
                initialComputed.mixed.has("genre") ? "Multiple values" : "Deep House, Minimal"
              }
              onChange={(e) => {
                updateField("genre", e.target.value);
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-text-muted">Grouping</span>
            <Input
              aria-label="Grouping"
              value={draft.grouping}
              placeholder={
                initialComputed.mixed.has("grouping") ? "Multiple values" : "Energy / Crate"
              }
              onChange={(e) => {
                updateField("grouping", e.target.value);
              }}
            />
          </label>
        </div>
        <div className="grid grid-cols-4 gap-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-text-muted">Track #</span>
            <Input
              aria-label="Track #"
              value={draft.trackNumber}
              placeholder={initialComputed.mixed.has("trackNumber") ? "Mixed" : ""}
              onChange={(e) => {
                updateField("trackNumber", e.target.value);
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-text-muted">BPM</span>
            <Input
              aria-label="BPM"
              value={draft.bpm}
              placeholder={initialComputed.mixed.has("bpm") ? "Mixed" : ""}
              onChange={(e) => {
                updateField("bpm", e.target.value);
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-text-muted">Year</span>
            <Input
              aria-label="Year"
              value={draft.year}
              placeholder={initialComputed.mixed.has("year") ? "Mixed" : ""}
              onChange={(e) => {
                updateField("year", e.target.value);
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-text-muted">Rating</span>
            <Input
              aria-label="Rating"
              value={draft.rating}
              placeholder={initialComputed.mixed.has("rating") ? "Mixed" : ""}
              onChange={(e) => {
                updateField("rating", e.target.value);
              }}
            />
          </label>
        </div>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-text-muted">Comments</span>
          <Input
            aria-label="Comments"
            value={draft.comments}
            placeholder={initialComputed.mixed.has("comments") ? "Multiple values" : "DJ notes..."}
            onChange={(e) => {
              updateField("comments", e.target.value);
            }}
          />
        </label>

        <Button type="submit" size="sm" disabled={isSaving} className="mt-1 w-full">
          <IoSave className="mr-1" />
          {isSaving
            ? `Saving ${String(activeTracks.length)} track(s)...`
            : isOffline
              ? "Queue Offline Save"
              : isMultiSelect
                ? `Save Tags (${String(activeTracks.length)} tracks)`
                : "Save Tags"}
        </Button>

        {saveErrors.length > 0 && (
          <div
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 p-2 text-xs text-red-300"
          >
            <div className="font-medium">
              Failed to save {String(saveErrors.length)} of {String(activeTracks.length)} track(s):
            </div>
            <ul className="mt-1 list-disc pl-4">
              {saveErrors.slice(0, 5).map((err) => (
                <li key={err.trackId}>
                  Track #{String(err.trackId)}: {err.message}
                </li>
              ))}
            </ul>
          </div>
        )}
      </form>

      <Separator orientation="horizontal" />
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-text-muted">In Playlists</span>
        <div className="flex flex-wrap gap-1">
          {memberPlaylistIds.length === 0 ? (
            <span className="text-xs text-text-muted">Not in any playlist</span>
          ) : (
            memberPlaylistIds.map((pid) => {
              const pl = playlistsById[pid] as (typeof playlistsById)[number] | undefined;
              return pl !== undefined ? (
                <span
                  key={pid}
                  className="inline-flex items-center gap-1 rounded bg-surface-2 px-2 py-0.5 text-xs"
                >
                  <button
                    type="button"
                    className="hover:underline"
                    onClick={() => {
                      setSelectedCollectionId(`playlist:${pid.toString()}` as `playlist:${number}`);
                    }}
                  >
                    {pl.name}
                  </button>
                  {pl.kind === "manual" && !isMultiSelect && (
                    <button
                      type="button"
                      aria-label={`Remove from ${pl.name}`}
                      className="text-text-muted hover:text-text-primary"
                      onClick={() => {
                        void handleRemoveFromPlaylist(pid);
                      }}
                    >
                      ×
                    </button>
                  )}
                </span>
              ) : null;
            })
          )}
        </div>
        {availablePlaylistsToAdd.length > 0 && (
          <select
            aria-label="Add track to playlist"
            className="mt-1 rounded border border-border-default bg-surface-2 px-2 py-1 text-xs"
            value=""
            onChange={(e) => {
              const pid = Number(e.target.value);
              if (Number.isFinite(pid) && pid > 0) {
                void handleAddToPlaylist(pid);
              }
            }}
          >
            <option value="">+ Add to playlist...</option>
            {availablePlaylistsToAdd.map((pl) => (
              <option key={pl.id} value={pl.id}>
                {pl.name}
              </option>
            ))}
          </select>
        )}
      </div>
    </aside>
  );
};
TrackInspectorPanel.displayName = "TrackInspectorPanel";
