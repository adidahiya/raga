import { canonicalizeGenre, normalizeSearchText } from "@adahiya/raga-lib";
import type {
  SmartPlaylistRule,
  SmartPlaylistRuleGroup,
  SmartPlaylistSortField,
} from "@adahiya/raga-types";

import type { NativeLibraryStore } from "../db/libraryStore.js";

function escapeLike(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

const SORT_COLUMN_MAP: Record<SmartPlaylistSortField, string> = {
  dateAdded: "date_added",
  dateModified: "date_modified",
  artist: "norm_artist",
  title: "norm_title",
  album: "norm_album",
  genre: "norm_genre",
  bpm: "bpm",
  rating: "rating",
  playCount: "play_count",
  year: "year",
  durationMs: "duration_ms",
  bitrate: "bitrate",
  format: "format",
};

const TEXT_NORM_COLUMN_MAP: Partial<Record<SmartPlaylistRule["field"], string>> = {
  title: "norm_title",
  artist: "norm_artist",
  album: "norm_album",
  albumArtist: "norm_album_artist",
  grouping: "norm_grouping",
  comments: "norm_comments",
};

const NUMERIC_COLUMN_MAP: Partial<Record<SmartPlaylistRule["field"], string>> = {
  bpm: "bpm",
  rating: "rating",
  year: "year",
  playCount: "play_count",
  bitrate: "bitrate",
  sampleRate: "sample_rate",
  bitDepth: "bit_depth",
};

export interface SmartPlaylistCompileOptions {
  sortBy?: SmartPlaylistSortField | null;
  sortDir?: "asc" | "desc" | null;
  limit?: number | null;
}

export interface CompiledSmartPlaylistQuery {
  sql: string;
  params: (string | number)[];
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function compileRule(rule: SmartPlaylistRule, params: (string | number)[]): string | null {
  const { field, operator, value } = rule;

  // Playlist membership rules
  if (field === "playlist") {
    if (operator === "inAnyManualPlaylist") {
      return "EXISTS (SELECT 1 FROM playlist_tracks pt JOIN playlists p ON p.id = pt.playlist_id WHERE p.kind = 'manual' AND pt.track_id = tracks.id)";
    }
    if (operator === "notInAnyManualPlaylist") {
      return "NOT EXISTS (SELECT 1 FROM playlist_tracks pt JOIN playlists p ON p.id = pt.playlist_id WHERE p.kind = 'manual' AND pt.track_id = tracks.id)";
    }
    const playlistId = parseFiniteNumber(value);
    if (playlistId === null) {
      return null;
    }
    params.push(playlistId);
    const expr =
      "EXISTS (SELECT 1 FROM playlist_tracks pt WHERE pt.playlist_id = ? AND pt.track_id = tracks.id)";
    if (operator === "inPlaylist" || operator === "equals") {
      return expr;
    }
    if (operator === "notInPlaylist" || operator === "notEquals") {
      return `NOT ${expr}`;
    }
    return null;
  }

  // Format / fileStatus enum fields
  if (field === "format" || field === "fileStatus") {
    const col = field === "format" ? "format" : "file_status";
    if ((operator === "in" || operator === "notIn") && Array.isArray(value) && value.length > 0) {
      const strs = value.map((v) => String(v).toLowerCase());
      params.push(...strs);
      const placeholders = strs.map(() => "?").join(", ");
      return operator === "in" ? `${col} IN (${placeholders})` : `${col} NOT IN (${placeholders})`;
    }
    const strVal = String(value ?? "").toLowerCase();
    if (operator === "equals") {
      params.push(strVal);
      return `${col} = ?`;
    }
    if (operator === "notEquals") {
      params.push(strVal);
      return `${col} != ?`;
    }
    return null;
  }

  // Genre uses canonicalized norm_genre tokens (", house, deep house,")
  if (field === "genre") {
    if (operator === "isEmpty") {
      return "(genre = '' OR genre IS NULL)";
    }
    if (operator === "isNotEmpty") {
      return "(genre != '' AND genre IS NOT NULL)";
    }
    const token = normalizeSearchText(canonicalizeGenre(String(value ?? "")).display);
    if (operator === "equals") {
      params.push(`%, ${escapeLike(token)},%`);
      return "norm_genre LIKE ? ESCAPE '\\'";
    }
    if (operator === "notEquals") {
      params.push(`%, ${escapeLike(token)},%`);
      return "norm_genre NOT LIKE ? ESCAPE '\\'";
    }
    if (operator === "contains") {
      params.push(`%${escapeLike(token)}%`);
      return "norm_genre LIKE ? ESCAPE '\\'";
    }
    if (operator === "notContains") {
      params.push(`%${escapeLike(token)}%`);
      return "norm_genre NOT LIKE ? ESCAPE '\\'";
    }
    return null;
  }

  // Normalized text fields
  const textCol = TEXT_NORM_COLUMN_MAP[field];
  if (textCol !== undefined) {
    if (operator === "isEmpty") {
      return `(${textCol} = '' OR ${textCol} IS NULL)`;
    }
    if (operator === "isNotEmpty") {
      return `(${textCol} != '' AND ${textCol} IS NOT NULL)`;
    }
    const normVal = normalizeSearchText(String(value ?? ""));
    switch (operator) {
      case "equals":
        params.push(normVal);
        return `${textCol} = ?`;
      case "notEquals":
        params.push(normVal);
        return `${textCol} != ?`;
      case "contains":
        params.push(`%${escapeLike(normVal)}%`);
        return `${textCol} LIKE ? ESCAPE '\\'`;
      case "notContains":
        params.push(`%${escapeLike(normVal)}%`);
        return `${textCol} NOT LIKE ? ESCAPE '\\'`;
      case "startsWith":
        params.push(`${escapeLike(normVal)}%`);
        return `${textCol} LIKE ? ESCAPE '\\'`;
      default:
        return null;
    }
  }

  // Numeric fields
  const numCol = NUMERIC_COLUMN_MAP[field];
  if (numCol !== undefined) {
    if (operator === "isEmpty") {
      return `${numCol} IS NULL`;
    }
    if (operator === "isNotEmpty") {
      return `${numCol} IS NOT NULL`;
    }
    if (operator === "between" && Array.isArray(value) && value.length === 2) {
      const n1 = parseFiniteNumber(value[0]);
      const n2 = parseFiniteNumber(value[1]);
      if (n1 === null || n2 === null) {
        return null;
      }
      params.push(n1, n2);
      return `${numCol} BETWEEN ? AND ?`;
    }
    const n1 = parseFiniteNumber(value);
    if (n1 === null) {
      return null;
    }
    switch (operator) {
      case "equals":
        params.push(n1);
        return `${numCol} = ?`;
      case "notEquals":
        params.push(n1);
        return `(${numCol} IS NULL OR ${numCol} != ?)`;
      case "gt":
        params.push(n1);
        return `${numCol} > ?`;
      case "gte":
        params.push(n1);
        return `${numCol} >= ?`;
      case "lt":
        params.push(n1);
        return `${numCol} < ?`;
      case "lte":
        params.push(n1);
        return `${numCol} <= ?`;
      default:
        return null;
    }
  }

  // Date field (dateAdded)
  if (field === "dateAdded") {
    if (operator === "inLastDays" || operator === "notInLastDays") {
      const days = parseFiniteNumber(value);
      if (days === null || days < 0) {
        return null;
      }
      const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
      params.push(cutoff);
      return operator === "inLastDays" ? "date_added >= ?" : "date_added < ?";
    }
    const strVal = String(value ?? "");
    if (operator === "afterDate" || operator === "gt") {
      params.push(strVal);
      return "date_added > ?";
    }
    if (operator === "beforeDate" || operator === "lt") {
      params.push(strVal);
      return "date_added < ?";
    }
    return null;
  }

  return null;
}

function compileGroup(group: SmartPlaylistRuleGroup, params: (string | number)[]): string | null {
  const parts: string[] = [];
  for (const child of group.children) {
    const compiled =
      child.kind === "group" ? compileGroup(child, params) : compileRule(child, params);
    if (compiled !== null) {
      parts.push(`(${compiled})`);
    }
  }
  if (parts.length === 0) {
    return null;
  }
  const joiner = group.match === "any" ? " OR " : " AND ";
  return parts.join(joiner);
}

export interface SmartRuleValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateSmartRules(group: SmartPlaylistRuleGroup): SmartRuleValidationResult {
  const errors: string[] = [];
  const walk = (node: SmartPlaylistRuleGroup) => {
    if (node.children.length === 0) {
      errors.push(`Rule group "${node.id}" must contain at least one rule`);
      return;
    }
    for (const child of node.children) {
      if (child.kind === "group") {
        walk(child);
      } else {
        const scratchParams: (string | number)[] = [];
        const compiled = compileRule(child, scratchParams);
        if (compiled === null) {
          errors.push(
            `Invalid smart playlist rule "${child.id}" (field="${child.field}", operator="${child.operator}")`,
          );
        }
      }
    }
  };
  walk(group);
  return { valid: errors.length === 0, errors };
}

/**
 * Compiles a recursive `SmartPlaylistRuleGroup` tree into a strictly parameterized SQL query
 * over active (`excluded = 0`) tracks. Empty or invalid rule groups safely match 0 tracks (`0 = 1`).
 */
export function compileSmartPlaylistRules(
  rules: SmartPlaylistRuleGroup,
  options: SmartPlaylistCompileOptions = {},
): CompiledSmartPlaylistQuery {
  const params: (string | number)[] = [];
  const validation = validateSmartRules(rules);
  const groupExpr = validation.valid ? compileGroup(rules, params) : null;
  const whereClause = groupExpr !== null ? `excluded = 0 AND (${groupExpr})` : "0 = 1";

  const orderField =
    options.sortBy !== undefined && options.sortBy !== null
      ? SORT_COLUMN_MAP[options.sortBy]
      : undefined;
  const orderDir = options.sortDir === "desc" ? "DESC" : "ASC";
  const orderClause =
    orderField !== undefined ? `ORDER BY ${orderField} ${orderDir}, id ASC` : "ORDER BY id ASC";

  let limitClause = "";
  if (
    options.limit !== undefined &&
    options.limit !== null &&
    Number.isInteger(options.limit) &&
    options.limit > 0
  ) {
    params.push(options.limit);
    limitClause = " LIMIT ?";
  }

  const sql = `SELECT id FROM tracks WHERE ${whereClause} ${orderClause}${limitClause}`;
  return { sql, params };
}

export function evaluateSmartRules(
  store: NativeLibraryStore,
  rules: SmartPlaylistRuleGroup,
  options: SmartPlaylistCompileOptions = {},
): number[] {
  const { sql, params } = compileSmartPlaylistRules(rules, options);
  const rows = store.db.prepare<{ id: number }>(sql).all(...params);
  return rows.map((r) => r.id);
}

export function evaluateSmartPlaylist(store: NativeLibraryStore, playlistId: number): number[] {
  const row = store.db
    .prepare<{
      kind: string;
      smart_rules_json: string | null;
      smart_sort_by: string | null;
      smart_sort_dir: string | null;
      smart_limit: number | null;
    }>(
      "SELECT kind, smart_rules_json, smart_sort_by, smart_sort_dir, smart_limit FROM playlists WHERE id = ?",
    )
    .get(playlistId);

  if (row?.kind !== "smart" || row.smart_rules_json === null) {
    return [];
  }

  try {
    const rules = JSON.parse(row.smart_rules_json) as SmartPlaylistRuleGroup;
    return evaluateSmartRules(store, rules, {
      sortBy: (row.smart_sort_by as SmartPlaylistSortField | null) ?? null,
      sortDir: row.smart_sort_dir === "desc" ? "desc" : "asc",
      limit: row.smart_limit,
    });
  } catch {
    return [];
  }
}

export function evaluateAllSmartPlaylistCounts(store: NativeLibraryStore): Record<number, number> {
  const rows = store.db
    .prepare<{
      id: number;
      smart_rules_json: string | null;
      smart_sort_by: string | null;
      smart_sort_dir: string | null;
      smart_limit: number | null;
    }>(
      "SELECT id, smart_rules_json, smart_sort_by, smart_sort_dir, smart_limit FROM playlists WHERE kind = 'smart'",
    )
    .all();

  const counts: Record<number, number> = {};
  for (const row of rows) {
    if (row.smart_rules_json === null) {
      counts[row.id] = 0;
      continue;
    }
    try {
      const rules = JSON.parse(row.smart_rules_json) as SmartPlaylistRuleGroup;
      counts[row.id] = evaluateSmartRules(store, rules, {
        sortBy: (row.smart_sort_by as SmartPlaylistSortField | null) ?? null,
        sortDir: row.smart_sort_dir === "desc" ? "desc" : "asc",
        limit: row.smart_limit,
      }).length;
    } catch {
      counts[row.id] = 0;
    }
  }
  return counts;
}
