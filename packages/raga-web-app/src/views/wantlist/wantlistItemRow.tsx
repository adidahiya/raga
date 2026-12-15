import { Badge, Button, Checkbox, Input } from "@adahiya/raga-design-system";
import type { WantlistItem } from "@adahiya/raga-types";
import classNames from "classnames";
import { memo, useState } from "react";
import {
  IoArrowForward,
  IoClose,
  IoCopyOutline,
  IoOpenOutline,
  IoPlay,
  IoRefresh,
} from "react-icons/io5";

import styles from "./wantlistView.module.scss";

export interface WantlistItemRowProps {
  item: WantlistItem;
  selected: boolean;
  onToggleSelect: (itemId: number) => void;
  onPlayInMusic: (item: WantlistItem) => void;
  onOpenBandcamp: (item: WantlistItem) => void;
  onCopyNicotine: (item: WantlistItem) => void;
  onDismiss: (itemId: number) => void;
  onRestore: (itemId: number) => void;
  onUpdateNotes: (itemId: number, notes: string) => void;
  onJumpToLibraryTrack: (trackId: number) => void;
}

function formatDurationMs(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs <= 0) {
    return "";
  }
  const totalSec = Math.round(durationMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins)}:${String(secs).padStart(2, "0")}`;
}

function formatShortDate(iso: string | null): string {
  if (iso === null) {
    return "";
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return "";
  }
  const date = new Date(ms);
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export const WantlistItemRow = memo(function WantlistItemRow({
  item,
  selected,
  onToggleSelect,
  onPlayInMusic,
  onOpenBandcamp,
  onCopyNicotine,
  onDismiss,
  onRestore,
  onUpdateNotes,
  onJumpToLibraryTrack,
}: WantlistItemRowProps) {
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [draftNotes, setDraftNotes] = useState(item.notes);

  const handleSaveNotes = () => {
    setIsEditingNotes(false);
    if (draftNotes.trim() !== item.notes) {
      onUpdateNotes(item.id, draftNotes.trim());
    }
  };

  const durationLabel = formatDurationMs(item.durationMs);
  const dateLabel = formatShortDate(item.sourceDateAdded ?? item.createdAt);
  const metaParts = [
    item.album,
    durationLabel,
    dateLabel ? `Added ${dateLabel}` : "",
    item.sourceKind === "apple_music" ? (item.sourcePlaylistName ?? "Apple Music") : "Manual",
  ].filter((part) => part.length > 0);

  return (
    <div
      className={classNames(styles.itemRow, selected && "rounded-md bg-surface-elevated/70")}
      data-testid={`wantlist-row-${String(item.id)}`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {item.status === "to_acquire" && (
          <div className="pt-0.5">
            <Checkbox
              checked={selected}
              aria-label={`Select ${item.title}`}
              onCheckedChange={() => {
                onToggleSelect(item.id);
              }}
            />
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-body-sm font-medium text-text-primary">
              {item.artist ? `${item.artist} — ${item.title}` : item.title}
            </span>
            {item.removedFromSourceAt !== null && item.status === "to_acquire" && (
              <Badge variant="warm">Unfavorited in Music</Badge>
            )}
            {item.cloudStatus === "error" && <Badge variant="neutral">Cloud error</Badge>}
          </div>

          <div className="mt-0.5 text-body-xs text-text-muted">{metaParts.join(" · ")}</div>

          {isEditingNotes ? (
            <div className="mt-1.5 flex max-w-md items-center gap-1.5">
              <Input
                value={draftNotes}
                placeholder="Add hunting notes (label, vinyl shop, mix)..."
                aria-label={`Notes for ${item.title}`}
                onChange={(e) => {
                  setDraftNotes(e.target.value);
                }}
                onBlur={handleSaveNotes}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    handleSaveNotes();
                  } else if (e.key === "Escape") {
                    setDraftNotes(item.notes);
                    setIsEditingNotes(false);
                  }
                }}
                autoFocus
              />
            </div>
          ) : (
            <button
              type="button"
              className="mt-1 text-left text-body-xs text-text-muted hover:text-text-primary"
              onClick={() => {
                setDraftNotes(item.notes);
                setIsEditingNotes(true);
              }}
            >
              {item.notes.length > 0 ? `Note: ${item.notes}` : "+ Add note"}
            </button>
          )}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        {item.status === "to_acquire" && (
          <>
            {item.sourceKind === "apple_music" && item.externalId !== null && (
              <Button
                size="sm"
                variant="secondary"
                aria-label={`Play ${item.title} in Apple Music`}
                onClick={() => {
                  onPlayInMusic(item);
                }}
              >
                <IoPlay size={13} aria-hidden="true" />
                <span>Music</span>
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              aria-label={`Search ${item.title} on Bandcamp`}
              onClick={() => {
                onOpenBandcamp(item);
              }}
            >
              <span>Bandcamp</span>
              <IoOpenOutline size={13} aria-hidden="true" />
            </Button>
            <Button
              size="sm"
              variant="secondary"
              aria-label={`Copy ${item.title} query for Nicotine+`}
              onClick={() => {
                onCopyNicotine(item);
              }}
            >
              <IoCopyOutline size={13} aria-hidden="true" />
              <span>Copy Nicotine+</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Dismiss ${item.title}`}
              onClick={() => {
                onDismiss(item.id);
              }}
            >
              <IoClose size={15} aria-hidden="true" />
            </Button>
          </>
        )}

        {item.status === "acquired" && (
          <>
            {item.matchedTrackId !== null && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  if (item.matchedTrackId !== null) {
                    onJumpToLibraryTrack(item.matchedTrackId);
                  }
                }}
              >
                <span>Open in Tracks</span>
                <IoArrowForward size={13} aria-hidden="true" />
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                onRestore(item.id);
              }}
            >
              <IoRefresh size={13} aria-hidden="true" />
              <span>Move to Queue</span>
            </Button>
          </>
        )}

        {item.status === "dismissed" && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              onRestore(item.id);
            }}
          >
            <IoRefresh size={13} aria-hidden="true" />
            <span>Restore</span>
          </Button>
        )}
      </div>
    </div>
  );
});
WantlistItemRow.displayName = "WantlistItemRow";
