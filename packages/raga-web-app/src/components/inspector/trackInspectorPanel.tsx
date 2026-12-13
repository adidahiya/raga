import { Button, Input, Separator, toast } from "@adahiya/raga-design-system";
import { type NativeTrack, type TrackTagPatch, UtilityRpcChannel } from "@adahiya/raga-types";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  IoClose,
  IoCloudOffline,
  IoDisc,
  IoImageOutline,
  IoMusicalNote,
  IoSave,
} from "react-icons/io5";

import { DEFAULT_AUDIO_FILES_SERVER_PORT } from "../../common/constants";
import { getMockArtworkDataUrl } from "../../common/mockNativeLibrary";
import { appStore } from "../../store/appStore";

export function resolveArtworkUrl(
  artworkHash: string | null,
  size: "thumb" | "full",
): string | null {
  if (artworkHash === null) {
    return null;
  }
  const platform =
    typeof window !== "undefined"
      ? (window.api as { platform?: string } | undefined)?.platform
      : "web";
  if (platform === "web") {
    return getMockArtworkDataUrl(artworkHash);
  }
  return `http://localhost:${DEFAULT_AUDIO_FILES_SERVER_PORT.toString()}/artwork/${artworkHash}?size=${size}`;
}

interface DraftFields {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  grouping: string;
  comments: string;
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
  const selectedTrackId = appStore.use.selectedTrackId();
  const tracksById = appStore.use.tracksById();
  const playlistsById = appStore.use.playlistsById();
  const playlistIdsByTrackId = appStore.use.playlistIdsByTrackId();
  const volumeStatusByPath = appStore.use.volumeStatusByPath();

  const activeTracks = useMemo(() => {
    const ids =
      selectedTrackIds !== undefined && selectedTrackIds.length > 0
        ? selectedTrackIds
        : selectedTrackId !== undefined
          ? [selectedTrackId]
          : Object.keys(tracksById).length > 0
            ? [Number(Object.keys(tracksById)[0])]
            : [];
    return ids
      .map((id) => tracksById[id] as NativeTrack | undefined)
      .filter((t): t is NativeTrack => t !== undefined);
  }, [selectedTrackIds, selectedTrackId, tracksById]);

  const primaryTrack = activeTracks.at(0);
  const isMultiSelect = activeTracks.length > 1;
  const activeTrackKey = activeTracks.map((t) => t.id).join(",");

  const initialComputed = useMemo(() => tracksToDraftAndMixed(activeTracks), [activeTracks]);
  const [draft, setDraft] = useState<DraftFields>(() => initialComputed.draft);
  const [dirtyFields, setDirtyFields] = useState<Set<keyof DraftFields>>(() => new Set());
  const [isSaving, setIsSaving] = useState(false);
  const [isReplacingArtwork, setIsReplacingArtwork] = useState(false);
  const artworkFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraft(initialComputed.draft);
    setDirtyFields(new Set());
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
      <aside
        aria-label="Track Inspector"
        className="flex h-full w-72 shrink-0 flex-col border-l border-border bg-surface-1 p-3"
      >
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
        <p className="mt-4 text-body-sm text-text-muted">Select a track to inspect or edit tags.</p>
      </aside>
    );
  }

  const artworkUrl = resolveArtworkUrl(primaryTrack.artworkHash, "full");
  const isOffline = volumeStatusByPath[primaryTrack.volumePath] === "offline";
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

    setIsSaving(true);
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

  const handleArtworkFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined || isOffline) {
      return;
    }
    setIsReplacingArtwork(true);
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
        await api.request(UtilityRpcChannel.TRACKS_REPLACE_ARTWORK, {
          trackId: primaryTrack.id,
          imageBytesBase64,
          mimeType,
        });
        toast.success("Updated album artwork");
      }
    } catch {
      toast.error("Failed to replace artwork");
    } finally {
      setIsReplacingArtwork(false);
    }
  };

  return (
    <aside
      aria-label="Track Inspector"
      className="flex h-full w-80 shrink-0 flex-col gap-3 overflow-y-auto border-l border-border bg-surface-1 p-3"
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
        <div className="flex h-40 w-40 items-center justify-center overflow-hidden rounded-md border border-border bg-surface-2">
          {artworkUrl !== null ? (
            <img
              src={artworkUrl}
              alt={`${primaryTrack.album || primaryTrack.title} artwork`}
              className="h-full w-full object-cover"
            />
          ) : (
            <IoMusicalNote size={48} className="text-text-muted" />
          )}
        </div>
        {!isMultiSelect && (
          <>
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
                  ? "Volume is offline; artwork replacement requires online file"
                  : "Replace album artwork"
              }
              onClick={() => {
                artworkFileInputRef.current?.click();
              }}
            >
              <IoImageOutline size={14} />
              <span>{isReplacingArtwork ? "Replacing..." : "Replace Art"}</span>
            </Button>
          </>
        )}
        <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs text-text-muted">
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
          {isOffline && (
            <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">
              <IoCloudOffline /> Offline
            </span>
          )}
          {primaryTrack.tagsDirty && (
            <span className="rounded bg-blue-500/20 px-1.5 py-0.5 text-blue-300">Pending Sync</span>
          )}
        </div>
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
            placeholder={initialComputed.mixed.has("title") ? "— Mixed —" : "Title"}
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
            placeholder={initialComputed.mixed.has("artist") ? "— Mixed —" : "Artist"}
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
            placeholder={initialComputed.mixed.has("album") ? "— Mixed —" : "Album"}
            onChange={(e) => {
              updateField("album", e.target.value);
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-text-muted">Genre</span>
          <Input
            aria-label="Genre"
            value={draft.genre}
            placeholder={initialComputed.mixed.has("genre") ? "— Mixed —" : "Deep House, Minimal"}
            onChange={(e) => {
              updateField("genre", e.target.value);
            }}
          />
        </label>
        <div className="grid grid-cols-3 gap-2">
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
            placeholder={initialComputed.mixed.has("comments") ? "— Mixed —" : "DJ notes..."}
            onChange={(e) => {
              updateField("comments", e.target.value);
            }}
          />
        </label>

        <Button type="submit" size="sm" disabled={isSaving} className="mt-1 w-full">
          <IoSave className="mr-1" />
          {isSaving ? "Saving..." : isOffline ? "Queue Offline Save" : "Save Tags"}
        </Button>
      </form>

      {memberPlaylistIds.length > 0 && (
        <>
          <Separator orientation="horizontal" />
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-text-muted">In Playlists</span>
            <div className="flex flex-wrap gap-1">
              {memberPlaylistIds.map((pid) => {
                const pl = playlistsById[pid] as (typeof playlistsById)[number] | undefined;
                return pl !== undefined ? (
                  <span key={pid} className="rounded bg-surface-2 px-2 py-0.5 text-xs">
                    {pl.name}
                  </span>
                ) : null;
              })}
            </div>
          </div>
        </>
      )}
    </aside>
  );
};
TrackInspectorPanel.displayName = "TrackInspectorPanel";
