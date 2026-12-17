import { type AlbumGroupTrackInput, getAlbumGroupKey } from "./trackTableAlbumGroups";

export interface DateSortTrackInput extends AlbumGroupTrackInput {
  "Date Added"?: Date;
  "Disc Number"?: number;
  "Track Number"?: number;
  Name?: string;
}

function getValidTimestamp(date: Date | undefined): number | null {
  if (date === undefined) {
    return null;
  }
  const time = date.getTime();
  return Number.isNaN(time) ? null : time;
}

/**
 * Formats a Date into a local calendar day bucket key (`YYYY-MM-DD`).
 * Returns `""` when the date is missing or invalid.
 */
export function getLocalCalendarDayKey(date: Date | undefined): string {
  const ts = getValidTimestamp(date);
  if (ts === null || date === undefined) {
    return "";
  }
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Computes the album grouping key used when clustering same-day tracks during Date Added sort.
 * Tracks with a blank album name are kept ungrouped so unrelated tracks with `Album: ""`
 * are never lumped together.
 */
export function getDateSortAlbumGroupKey(track: DateSortTrackInput): string {
  const album = (track.Album ?? "").trim();
  if (album.length === 0) {
    return `single:${String(track.id)}`;
  }
  return getAlbumGroupKey(track).key;
}

function compareTracksWithinAlbum(a: DateSortTrackInput, b: DateSortTrackInput): number {
  const aDisc = a["Disc Number"] ?? Number.MAX_SAFE_INTEGER;
  const bDisc = b["Disc Number"] ?? Number.MAX_SAFE_INTEGER;
  if (aDisc !== bDisc) {
    return aDisc - bDisc;
  }

  const aTrack = a["Track Number"] ?? Number.MAX_SAFE_INTEGER;
  const bTrack = b["Track Number"] ?? Number.MAX_SAFE_INTEGER;
  if (aTrack !== bTrack) {
    return aTrack - bTrack;
  }

  const nameCompare = (a.Name ?? "").localeCompare(b.Name ?? "");
  if (nameCompare !== 0) {
    return nameCompare;
  }

  const aTs = getValidTimestamp(a["Date Added"]) ?? 0;
  const bTs = getValidTimestamp(b["Date Added"]) ?? 0;
  if (aTs !== bTs) {
    return aTs - bTs;
  }

  return a.id - b.id;
}

interface DayAlbumBucket<T extends DateSortTrackInput> {
  dayKey: string;
  albumKey: string;
  albumSortLabel: string;
  minTs: number;
  maxTs: number;
  tracks: T[];
}

/**
 * Swinsian-style Date Added sort:
 * 1. Primary key: local calendar day (`YYYY-MM-DD`) in the requested sort direction.
 * 2. Within the same calendar day: groups tracks from the same non-empty album together,
 *    ordering album groups by the album's representative timestamp (max dateAdded when
 *    descending, min dateAdded when ascending).
 * 3. Within each grouped album: orders tracks consistently by disc number, track number,
 *    title, dateAdded, and id.
 */
export function sortTracksByDateAddedGroupedByDay<T extends DateSortTrackInput>(
  tracks: readonly T[],
  reverse: boolean,
): T[] {
  if (tracks.length <= 1) {
    return tracks.slice();
  }

  const bucketsByKey = new Map<string, DayAlbumBucket<T>>();

  for (const track of tracks) {
    const ts = getValidTimestamp(track["Date Added"]);
    const dayKey = ts !== null ? getLocalCalendarDayKey(track["Date Added"]) : "";
    const albumKey = getDateSortAlbumGroupKey(track);
    const bucketKey = `${dayKey}\0${albumKey}`;
    const effectiveTs = ts ?? 0;

    let bucket = bucketsByKey.get(bucketKey);
    if (bucket === undefined) {
      bucket = {
        dayKey,
        albumKey,
        albumSortLabel: (track.Album ?? "").trim().toLowerCase(),
        minTs: effectiveTs,
        maxTs: effectiveTs,
        tracks: [track],
      };
      bucketsByKey.set(bucketKey, bucket);
    } else {
      bucket.tracks.push(track);
      if (effectiveTs < bucket.minTs) {
        bucket.minTs = effectiveTs;
      }
      if (effectiveTs > bucket.maxTs) {
        bucket.maxTs = effectiveTs;
      }
    }
  }

  const buckets = Array.from(bucketsByKey.values());
  for (const bucket of buckets) {
    if (bucket.tracks.length > 1) {
      bucket.tracks.sort(compareTracksWithinAlbum);
    }
  }

  const dir = reverse ? -1 : 1;
  buckets.sort((a, b) => {
    if (a.dayKey !== b.dayKey) {
      return (a.dayKey < b.dayKey ? -1 : 1) * dir;
    }

    const repA = reverse ? a.maxTs : a.minTs;
    const repB = reverse ? b.maxTs : b.minTs;
    if (repA !== repB) {
      return (repA - repB) * dir;
    }

    const labelCompare = a.albumSortLabel.localeCompare(b.albumSortLabel);
    if (labelCompare !== 0) {
      return labelCompare;
    }

    if (a.albumKey !== b.albumKey) {
      return a.albumKey < b.albumKey ? -1 : 1;
    }

    return 0;
  });

  const result: T[] = [];
  for (const bucket of buckets) {
    for (const track of bucket.tracks) {
      result.push(track);
    }
  }
  return result;
}
