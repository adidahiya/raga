import { normalizeSearchText, parseTitleClauses } from "@adahiya/raga-lib";
import type {
  AudioFormat,
  DiscoveryMatchCandidate,
  DiscoveryMatchConfidence,
  DiscoveryMatchReason,
} from "@adahiya/raga-types";

import type { NativeLibraryStore } from "../db/libraryStore.js";
import {
  DUPLICATE_DURATION_TOLERANCE_MS,
  FORMAT_QUALITY_RANK,
} from "../duplicates/duplicateFinder.js";
import type { DiscoveryItemRow } from "./discoveryStore.js";

const ARTIST_SPLIT_RE = /\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\bx\b)\s*/i;
const TOKEN_SPLIT_RE = /[^\p{L}\p{N}]+/u;

interface MatcherTrackRow extends Record<string, unknown> {
  id: number;
  persistent_id: string;
  title: string;
  artist: string;
  norm_title: string;
  norm_artist: string;
  duration_ms: number | null;
  format: string;
  bitrate: number | null;
  location: string;
  date_added: string;
  date_modified: string;
}

interface ParsedTitleCacheEntry {
  dateModified: string;
  title: string;
  coreTitle: string;
  remixSignature: string;
}

const parsedTitleCacheByStore = new WeakMap<
  NativeLibraryStore,
  Map<number, ParsedTitleCacheEntry>
>();

function getCachedParsedTitle(
  store: NativeLibraryStore,
  row: MatcherTrackRow,
): { coreTitle: string; remixSignature: string } {
  let storeCache = parsedTitleCacheByStore.get(store);
  if (storeCache === undefined) {
    storeCache = new Map();
    parsedTitleCacheByStore.set(store, storeCache);
  }
  const cached = storeCache.get(row.id);
  if (
    cached !== undefined &&
    cached.dateModified === row.date_modified &&
    cached.title === row.title
  ) {
    return cached;
  }
  const parsed = parseTitleClauses(row.title);
  const entry: ParsedTitleCacheEntry = {
    dateModified: row.date_modified,
    title: row.title,
    coreTitle: parsed.coreTitle,
    remixSignature: parsed.remixSignature,
  };
  storeCache.set(row.id, entry);
  return entry;
}

function toArtistTokens(normalizedArtist: string): string[] {
  return normalizedArtist.split(TOKEN_SPLIT_RE).filter((t) => t.length > 0);
}

function extractPrimaryArtistTokens(rawArtist: string): string[] {
  const firstSegment = rawArtist.split(ARTIST_SPLIT_RE)[0] ?? rawArtist;
  return toArtistTokens(normalizeSearchText(firstSegment));
}

function areAllTokensPresent(needle: readonly string[], haystack: ReadonlySet<string>): boolean {
  if (needle.length === 0) {
    return false;
  }
  for (const token of needle) {
    if (!haystack.has(token)) {
      return false;
    }
  }
  return true;
}

/**
 * Token-based (whole-word) artist matching — never raw substring `.includes()`,
 * preventing false positives on short names like "DJ" or "Ki".
 */
export function artistsMatchByTokens(
  artistA: string,
  normArtistA: string,
  artistB: string,
  normArtistB: string,
): boolean {
  if (normArtistA.length === 0 || normArtistB.length === 0) {
    return false;
  }
  if (normArtistA === normArtistB) {
    return true;
  }

  const tokensA = new Set(toArtistTokens(normArtistA));
  const tokensB = new Set(toArtistTokens(normArtistB));
  const primaryA = extractPrimaryArtistTokens(artistA);
  const primaryB = extractPrimaryArtistTokens(artistB);

  return areAllTokensPresent(primaryA, tokensB) || areAllTokensPresent(primaryB, tokensA);
}

function remixSignaturesCompatible(sigA: string, sigB: string): boolean {
  if (sigA === sigB) {
    return true;
  }
  if (sigA.length === 0 || sigB.length === 0) {
    return false;
  }
  const tokensA = new Set(toArtistTokens(sigA));
  const tokensB = new Set(toArtistTokens(sigB));
  return (
    areAllTokensPresent(Array.from(tokensA), tokensB) ||
    areAllTokensPresent(Array.from(tokensB), tokensA)
  );
}

interface IndexedTrack {
  row: MatcherTrackRow;
  normArtist: string;
  normTitle: string;
  coreTitle: string;
  remixSignature: string;
}

function compareCandidateTrackPriority(
  a: { confidence: DiscoveryMatchConfidence; track: MatcherTrackRow },
  b: { confidence: DiscoveryMatchConfidence; track: MatcherTrackRow },
): number {
  if (a.confidence !== b.confidence) {
    return a.confidence === "high" ? -1 : 1;
  }
  const rankDiff =
    (FORMAT_QUALITY_RANK[b.track.format] ?? -1) - (FORMAT_QUALITY_RANK[a.track.format] ?? -1);
  if (rankDiff !== 0) {
    return rankDiff;
  }
  const bitrateDiff = (b.track.bitrate ?? 0) - (a.track.bitrate ?? 0);
  if (bitrateDiff !== 0) {
    return bitrateDiff;
  }
  return a.track.id - b.track.id;
}

/**
 * Pure, re-derivable Discovery match engine (mirroring `getFormatSwapCandidates`).
 *
 * Indexes active local `tracks` into O(1) lookup Maps by `coreTitle` and `normTitle` once
 * per run so total complexity is O(items + tracks), never O(items × tracks).
 */
export function getDiscoveryMatchCandidates(store: NativeLibraryStore): DiscoveryMatchCandidate[] {
  const openItems = store.db
    .prepare<DiscoveryItemRow>(
      `SELECT * FROM discovery_items
       WHERE status = 'to_acquire'
       ORDER BY COALESCE(source_date_added, created_at) DESC, id DESC`,
    )
    .all();
  if (openItems.length === 0) {
    return [];
  }

  const activeTracks = store.db
    .prepare<MatcherTrackRow>(
      `SELECT id, persistent_id, title, artist, norm_title, norm_artist,
              duration_ms, format, bitrate, location, date_added, date_modified
       FROM tracks
       WHERE excluded = 0
       ORDER BY id ASC`,
    )
    .all();
  if (activeTracks.length === 0) {
    return [];
  }

  const rejectedRows = store.db
    .prepare<{
      discovery_item_id: number;
      track_persistent_id: string;
    }>("SELECT discovery_item_id, track_persistent_id FROM discovery_rejected_matches")
    .all();
  const rejectedKeys = new Set<string>(
    rejectedRows.map((r) => `${String(r.discovery_item_id)}::${r.track_persistent_id}`),
  );

  // Build O(tracks) lookup maps once per run
  const tracksByCoreTitle = new Map<string, IndexedTrack[]>();
  const tracksByNormTitle = new Map<string, IndexedTrack[]>();

  for (const row of activeTracks) {
    const normArtist = row.norm_artist || normalizeSearchText(row.artist);
    const normTitle = row.norm_title || normalizeSearchText(row.title);
    const parsed = getCachedParsedTitle(store, row);
    const indexed: IndexedTrack = {
      row,
      normArtist,
      normTitle,
      coreTitle: parsed.coreTitle,
      remixSignature: parsed.remixSignature,
    };

    if (indexed.coreTitle.length > 0) {
      const list = tracksByCoreTitle.get(indexed.coreTitle) ?? [];
      list.push(indexed);
      tracksByCoreTitle.set(indexed.coreTitle, list);
    }
    if (indexed.normTitle.length > 0) {
      const list = tracksByNormTitle.get(indexed.normTitle) ?? [];
      list.push(indexed);
      tracksByNormTitle.set(indexed.normTitle, list);
    }
  }

  const candidates: DiscoveryMatchCandidate[] = [];

  for (const item of openItems) {
    const itemNormArtist = item.norm_artist || normalizeSearchText(item.artist);
    const itemNormTitle = item.norm_title || normalizeSearchText(item.title);
    const itemCoreTitle = item.core_title || parseTitleClauses(item.title).coreTitle;
    const itemRemixSig = item.remix_signature || parseTitleClauses(item.title).remixSignature;

    if (itemNormArtist.length === 0 || (itemCoreTitle.length === 0 && itemNormTitle.length === 0)) {
      continue;
    }

    // Gather candidate local tracks via O(1) Map lookup (deduplicated by track.id)
    const poolById = new Map<number, IndexedTrack>();
    for (const t of tracksByCoreTitle.get(itemCoreTitle) ?? []) {
      poolById.set(t.row.id, t);
    }
    for (const t of tracksByNormTitle.get(itemNormTitle) ?? []) {
      poolById.set(t.row.id, t);
    }

    const scored: {
      confidence: DiscoveryMatchConfidence;
      reason: DiscoveryMatchReason;
      track: MatcherTrackRow;
    }[] = [];

    for (const candidate of poolById.values()) {
      if (rejectedKeys.has(`${String(item.id)}::${candidate.row.persistent_id}`)) {
        continue;
      }

      if (
        !artistsMatchByTokens(
          item.artist,
          itemNormArtist,
          candidate.row.artist,
          candidate.normArtist,
        )
      ) {
        continue;
      }

      const exactNormTitle = itemNormTitle.length > 0 && itemNormTitle === candidate.normTitle;
      const coreTitleMatches = itemCoreTitle.length > 0 && itemCoreTitle === candidate.coreTitle;
      if (!exactNormTitle && !coreTitleMatches) {
        continue;
      }

      const versionCompatible =
        exactNormTitle || remixSignaturesCompatible(itemRemixSig, candidate.remixSignature);
      const durationClose =
        item.duration_ms === null ||
        candidate.row.duration_ms === null ||
        Math.abs(item.duration_ms - candidate.row.duration_ms) <= DUPLICATE_DURATION_TOLERANCE_MS;

      if (versionCompatible && durationClose) {
        scored.push({ confidence: "high", reason: "exact", track: candidate.row });
      } else if (!versionCompatible) {
        scored.push({ confidence: "possible", reason: "version_diff", track: candidate.row });
      } else {
        scored.push({ confidence: "possible", reason: "duration_diff", track: candidate.row });
      }
    }

    if (scored.length === 0) {
      continue;
    }

    scored.sort(compareCandidateTrackPriority);
    const best = scored[0];
    candidates.push({
      discoveryItemId: item.id,
      trackId: best.track.id,
      trackPersistentId: best.track.persistent_id,
      trackTitle: best.track.title,
      trackArtist: best.track.artist,
      trackDurationMs: best.track.duration_ms,
      trackFormat: best.track.format as AudioFormat,
      trackLocation: best.track.location,
      confidence: best.confidence,
      reason: best.reason,
      alreadyInLibrary: best.track.date_added < item.created_at,
    });
  }

  return candidates;
}

export function summarizeDiscoveryMatchCandidates(candidates: readonly DiscoveryMatchCandidate[]): {
  highCount: number;
  possibleCount: number;
  totalCount: number;
} {
  let highCount = 0;
  let possibleCount = 0;
  for (const c of candidates) {
    if (c.confidence === "high") {
      highCount += 1;
    } else {
      possibleCount += 1;
    }
  }
  return {
    highCount,
    possibleCount,
    totalCount: candidates.length,
  };
}
