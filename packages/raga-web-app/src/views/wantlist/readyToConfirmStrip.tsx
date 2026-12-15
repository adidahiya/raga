import { Badge, Button, Card } from "@adahiya/raga-design-system";
import type {
  NativePlaylist,
  NativeTrack,
  WantlistItem,
  WantlistMatchCandidate,
} from "@adahiya/raga-types";
import { memo } from "react";
import { IoCheckmarkCircle, IoClose, IoFolderOpenOutline, IoSwapHorizontal } from "react-icons/io5";

export interface ReadyToConfirmStripProps {
  candidates: readonly WantlistMatchCandidate[];
  itemsById: Record<number, WantlistItem>;
  tracksById: Record<number, NativeTrack>;
  playlistsById: Record<number, NativePlaylist>;
  playlistIdsByTrackId: Record<number, number[]>;
  onConfirmPair: (itemId: number, trackId: number) => void;
  onConfirmAllExact: (pairs: { itemId: number; trackId: number }[]) => void;
  onRejectPair: (itemId: number, trackId: number) => void;
  onRevealTrackInFinder: (trackId: number) => void;
}

function formatDurationMs(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs <= 0) {
    return "–:––";
  }
  const totalSec = Math.round(durationMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins)}:${String(secs).padStart(2, "0")}`;
}

export const ReadyToConfirmStrip = memo(function ReadyToConfirmStrip({
  candidates,
  itemsById,
  tracksById,
  playlistsById,
  playlistIdsByTrackId,
  onConfirmPair,
  onConfirmAllExact,
  onRejectPair,
  onRevealTrackInFinder,
}: ReadyToConfirmStripProps) {
  if (candidates.length === 0) {
    return null;
  }

  const exactPairs = candidates
    .filter((c) => c.confidence === "high")
    .map((c) => ({ itemId: c.wantlistItemId, trackId: c.trackId }));

  return (
    <Card className="mb-4 border-success/40 bg-surface-2 p-3">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <IoCheckmarkCircle className="text-success" size={18} aria-hidden="true" />
          <h2 className="text-body-sm font-semibold text-text-primary">
            Ready to Confirm ({candidates.length} {candidates.length === 1 ? "match" : "matches"}{" "}
            found in library)
          </h2>
        </div>
        {exactPairs.length > 0 && (
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              onConfirmAllExact(exactPairs);
            }}
          >
            Confirm All Exact ({exactPairs.length})
          </Button>
        )}
      </div>

      <div className="flex flex-col divide-y divide-border-subtle rounded-md border border-border-subtle bg-surface-1">
        {candidates.map((candidate) => {
          const item = itemsById[candidate.wantlistItemId] as WantlistItem | undefined;
          if (item === undefined) {
            return null;
          }

          const matchedTrack = tracksById[candidate.trackId] as NativeTrack | undefined;
          const trackLocation = matchedTrack?.location ?? null;
          const playlistIds =
            (playlistIdsByTrackId[candidate.trackId] as number[] | undefined) ?? [];
          const playlistNames = playlistIds
            .map((pid) => (playlistsById[pid] as NativePlaylist | undefined)?.name)
            .filter((name): name is string => typeof name === "string" && name.length > 0);

          return (
            <div
              key={`${String(candidate.wantlistItemId)}-${String(candidate.trackId)}`}
              className="flex flex-wrap items-center justify-between gap-3 px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-body-sm font-medium text-text-primary">
                  <span className="truncate">
                    {item.artist ? `${item.artist} — ${item.title}` : item.title}
                  </span>
                  <span className="text-text-muted">[{formatDurationMs(item.durationMs)}]</span>
                  {candidate.confidence === "possible" && (
                    <Badge variant="warm">
                      {candidate.reason === "version_diff"
                        ? "Possible · Version differs"
                        : "Possible · Duration differs"}
                    </Badge>
                  )}
                  {candidate.alreadyInLibrary && (
                    <Badge variant="neutral">Already in library</Badge>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-body-xs text-text-muted">
                  <IoSwapHorizontal size={13} aria-hidden="true" />
                  <span className="truncate">
                    {candidate.trackArtist
                      ? `${candidate.trackArtist} — ${candidate.trackTitle}`
                      : candidate.trackTitle}
                  </span>
                  <span>·</span>
                  <span>{formatDurationMs(candidate.trackDurationMs)}</span>
                  <span>·</span>
                  <span className="uppercase">{candidate.trackFormat}</span>
                  {playlistNames.length > 0 && (
                    <Badge variant="neutral" title={playlistNames.join(", ")}>
                      in {playlistNames.length}{" "}
                      {playlistNames.length === 1 ? "playlist" : "playlists"}
                    </Badge>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={trackLocation === null}
                  title={trackLocation ?? "Reveal matched file in Finder"}
                  aria-label={`Reveal ${candidate.trackTitle} in Finder`}
                  onClick={() => {
                    onRevealTrackInFinder(candidate.trackId);
                  }}
                >
                  <IoFolderOpenOutline size={14} aria-hidden="true" />
                  <span>Reveal</span>
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    onConfirmPair(candidate.wantlistItemId, candidate.trackId);
                  }}
                >
                  Confirm
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Not a match for ${item.title}`}
                  onClick={() => {
                    onRejectPair(candidate.wantlistItemId, candidate.trackId);
                  }}
                >
                  <IoClose size={14} aria-hidden="true" />
                  <span>Not a Match</span>
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
});
ReadyToConfirmStrip.displayName = "ReadyToConfirmStrip";
