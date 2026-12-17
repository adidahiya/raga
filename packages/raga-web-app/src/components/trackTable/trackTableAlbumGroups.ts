import { TRACK_TABLE_ROW_HEIGHT } from "../../common/constants";

export const ALBUM_ART_COLUMN_WIDTH = 96;
export const ALBUM_ART_CELL_PADDING = 6;
export const ALBUM_ART_SQUARE_SIZE = ALBUM_ART_COLUMN_WIDTH - ALBUM_ART_CELL_PADDING * 2;
export const ALBUM_ART_MIN_GROUP_HEIGHT = ALBUM_ART_SQUARE_SIZE + ALBUM_ART_CELL_PADDING * 2;

export interface AlbumGroupTrackInput {
  id: number;
  artworkHash?: string | null;
  Album?: string;
  "Album Artist"?: string;
  Artist?: string;
}

export interface AlbumGroup {
  groupIndex: number;
  key: string;
  artworkHash: string | null;
  representativeTrackId: number;
  hasArtworkOrAlbum: boolean;
  startTrackIndex: number;
  trackCount: number;
  totalHeight: number;
  extraHeight: number;
}

export interface TrackTableDisplayRow<T extends AlbumGroupTrackInput> {
  track: T;
  trackIndex: number;
  groupIndex: number;
  rowOffsetY: number;
  rowHeight: number;
}

export interface TrackTableLayout<T extends AlbumGroupTrackInput> {
  groups: AlbumGroup[];
  displayRows: TrackTableDisplayRow<T>[];
  trackScrollOffsetY: number[];
}

function normalizeMetadata(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeArtworkHash(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : null;
}

/**
 * Computes a grouping key for consecutive rows in TrackTable:
 * - Tracks with artworkHash group by artworkHash + normalized album (so compilations
 *   sharing cover art and album title merge, while distinct albums stay separate).
 * - Tracks without artworkHash but with an Album name group by normalized album +
 *   album artist (falling back to artist), avoiding accidental merges of generic titles
 *   like "Greatest Hits" across unrelated artists.
 * - Tracks with neither artworkHash nor Album receive a unique per-track key so
 *   unrelated untagged tracks never merge into one giant blank block.
 */
export function getAlbumGroupKey(track: AlbumGroupTrackInput): {
  key: string;
  artworkHash: string | null;
  hasArtworkOrAlbum: boolean;
} {
  const artworkHash = normalizeArtworkHash(track.artworkHash);
  const album = normalizeMetadata(track.Album);

  if (artworkHash !== null) {
    const key = album.length > 0 ? `art:${artworkHash}::${album}` : `art:${artworkHash}`;
    return { key, artworkHash, hasArtworkOrAlbum: true };
  }

  if (album.length > 0) {
    const albumArtist = normalizeMetadata(track["Album Artist"]) || normalizeMetadata(track.Artist);
    return {
      key: `album:${album}::${albumArtist}`,
      artworkHash: null,
      hasArtworkOrAlbum: true,
    };
  }

  return {
    key: `single:${String(track.id)}`,
    artworkHash: null,
    hasArtworkOrAlbum: false,
  };
}

/**
 * Builds consecutive album runs and 1:1 track display rows. For short albums when
 * spanning album art is enabled, the last track row in the group expands vertically
 * to cover the remaining album-art height so there are no unselectable spacer rows.
 */
export function buildTrackTableLayout<T extends AlbumGroupTrackInput>(
  tracks: readonly T[],
  options: {
    showAlbumArt: boolean;
    rowHeight?: number;
    minGroupHeight?: number;
  },
): TrackTableLayout<T> {
  const rowHeight = options.rowHeight ?? TRACK_TABLE_ROW_HEIGHT;
  const minGroupHeight = options.minGroupHeight ?? ALBUM_ART_MIN_GROUP_HEIGHT;

  if (!options.showAlbumArt) {
    const displayRows: TrackTableDisplayRow<T>[] = [];
    const trackScrollOffsetY: number[] = [];

    for (let i = 0; i < tracks.length; i++) {
      displayRows.push({
        track: tracks[i],
        trackIndex: i,
        groupIndex: i,
        rowOffsetY: 0,
        rowHeight,
      });
      trackScrollOffsetY.push(i * rowHeight);
    }

    return {
      groups: [],
      displayRows,
      trackScrollOffsetY,
    };
  }

  const groups: AlbumGroup[] = [];
  const displayRows: TrackTableDisplayRow<T>[] = [];
  const trackScrollOffsetY: number[] = [];

  let cumulativeY = 0;
  let i = 0;

  while (i < tracks.length) {
    const first = tracks[i];
    const firstIdentity = getAlbumGroupKey(first);
    const startTrackIndex = i;
    i += 1;

    while (i < tracks.length && getAlbumGroupKey(tracks[i]).key === firstIdentity.key) {
      i += 1;
    }

    const trackCount = i - startTrackIndex;
    const tracksHeight = trackCount * rowHeight;
    const extraHeight =
      firstIdentity.hasArtworkOrAlbum && tracksHeight < minGroupHeight
        ? minGroupHeight - tracksHeight
        : 0;
    const totalHeight = tracksHeight + extraHeight;
    const groupIndex = groups.length;

    groups.push({
      groupIndex,
      key: firstIdentity.key,
      artworkHash: firstIdentity.artworkHash,
      representativeTrackId: first.id,
      hasArtworkOrAlbum: firstIdentity.hasArtworkOrAlbum,
      startTrackIndex,
      trackCount,
      totalHeight,
      extraHeight,
    });

    for (let offset = 0; offset < trackCount; offset++) {
      const trackIndex = startTrackIndex + offset;
      const rowOffsetY = offset * rowHeight;
      const isLastInGroup = offset === trackCount - 1;
      const effectiveRowHeight = isLastInGroup ? rowHeight + extraHeight : rowHeight;
      trackScrollOffsetY.push(cumulativeY);
      displayRows.push({
        track: tracks[trackIndex],
        trackIndex,
        groupIndex,
        rowOffsetY,
        rowHeight: effectiveRowHeight,
      });
      cumulativeY += effectiveRowHeight;
    }
  }

  return {
    groups,
    displayRows,
    trackScrollOffsetY,
  };
}
