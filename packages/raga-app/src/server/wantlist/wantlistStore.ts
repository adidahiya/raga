import { normalizeSearchText, parseTitleClauses } from "@adahiya/raga-lib";
import type {
  WantlistItem,
  WantlistItemSourceKind,
  WantlistItemStatus,
  WantlistSettings,
  WantlistSource,
  WantlistSourceKind,
} from "@adahiya/raga-types";

import type { DatabaseAdapter } from "../db/adapter.js";
import { APP_META_KEYS, type NativeLibraryStore } from "../db/libraryStore.js";

export const DEFAULT_AUTO_SYNC_INTERVAL_MS = 21_600_000; // 6 hours
export const DEFAULT_INITIAL_CUTOFF_DAYS = 30;

export interface WantlistSourceRow extends Record<string, unknown> {
  id: number;
  kind: string;
  name: string;
  external_id: string | null;
  enabled: number;
  initial_cutoff_days: number | null;
  baseline_initialized_at: string | null;
  last_sync_at: string | null;
  last_sync_track_count: number | null;
  last_sync_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface WantlistItemRow extends Record<string, unknown> {
  id: number;
  source_kind: string;
  source_id: number | null;
  source_playlist_name: string | null;
  external_id: string | null;
  status: string;
  title: string;
  artist: string;
  album: string;
  album_artist: string;
  genre: string;
  year: number | null;
  duration_ms: number | null;
  cloud_status: string | null;
  source_date_added: string | null;
  notes: string;
  matched_track_id: number | null;
  matched_track_persistent_id: string | null;
  acquired_at: string | null;
  dismissed_at: string | null;
  removed_from_source_at: string | null;
  norm_title: string;
  norm_artist: string;
  core_title: string;
  remix_signature: string;
  created_at: string;
  updated_at: string;
}

export function mapWantlistSourceRow(row: WantlistSourceRow): WantlistSource {
  return {
    id: row.id,
    kind: row.kind as WantlistSourceKind,
    name: row.name,
    externalId: row.external_id,
    enabled: row.enabled === 1,
    initialCutoffDays: row.initial_cutoff_days,
    baselineInitializedAt: row.baseline_initialized_at,
    lastSyncAt: row.last_sync_at,
    lastSyncTrackCount: row.last_sync_track_count,
    lastSyncError: row.last_sync_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapWantlistItemRow(row: WantlistItemRow): WantlistItem {
  return {
    id: row.id,
    sourceKind: row.source_kind as WantlistItemSourceKind,
    sourceId: row.source_id,
    sourcePlaylistName: row.source_playlist_name,
    externalId: row.external_id,
    status: row.status as WantlistItemStatus,
    title: row.title,
    artist: row.artist,
    album: row.album,
    albumArtist: row.album_artist,
    genre: row.genre,
    year: row.year,
    durationMs: row.duration_ms,
    cloudStatus: row.cloud_status,
    sourceDateAdded: row.source_date_added,
    notes: row.notes,
    matchedTrackId: row.matched_track_id,
    matchedTrackPersistentId: row.matched_track_persistent_id,
    acquiredAt: row.acquired_at,
    dismissedAt: row.dismissed_at,
    removedFromSourceAt: row.removed_from_source_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function computeWantlistNormalizedFields(
  artist: string,
  title: string,
): {
  normArtist: string;
  normTitle: string;
  coreTitle: string;
  remixSignature: string;
} {
  const parsed = parseTitleClauses(title);
  return {
    normArtist: normalizeSearchText(artist),
    normTitle: normalizeSearchText(title),
    coreTitle: parsed.coreTitle,
    remixSignature: parsed.remixSignature,
  };
}

/**
 * Re-points Wantlist links and persistent-ID rejections from a deleted Format Swap
 * `newRow` onto the surviving `oldRow` inside the swap transaction (BEFORE deleting `newRow`).
 */
export function repointWantlistTrackReferences(
  db: DatabaseAdapter,
  fromTrackId: number,
  fromPersistentId: string,
  toTrackId: number,
  toPersistentId: string,
): void {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE wantlist_items
     SET matched_track_id = $toTrackId, matched_track_persistent_id = $toPersistentId, updated_at = $updatedAt
     WHERE matched_track_id = $fromTrackId OR matched_track_persistent_id = $fromPersistentId`,
  ).run({
    $toTrackId: toTrackId,
    $toPersistentId: toPersistentId,
    $updatedAt: now,
    $fromTrackId: fromTrackId,
    $fromPersistentId: fromPersistentId,
  });

  const rejectedRows = db
    .prepare<{
      wantlist_item_id: number;
      rejected_at: string;
    }>(
      "SELECT wantlist_item_id, rejected_at FROM wantlist_rejected_matches WHERE track_persistent_id = ?",
    )
    .all(fromPersistentId);
  if (rejectedRows.length > 0) {
    const insertStmt = db.prepare(
      "INSERT OR IGNORE INTO wantlist_rejected_matches (wantlist_item_id, track_persistent_id, rejected_at) VALUES (?, ?, ?)",
    );
    for (const row of rejectedRows) {
      insertStmt.run(row.wantlist_item_id, toPersistentId, row.rejected_at);
    }
    db.prepare("DELETE FROM wantlist_rejected_matches WHERE track_persistent_id = ?").run(
      fromPersistentId,
    );
  }
}

/**
 * Re-links `wantlist_items.matched_track_id` after a Swinsian Replace-mode re-import
 * by matching stored `matched_track_persistent_id` against freshly imported `tracks.persistent_id`.
 */
export function relinkAcquiredTracksByPersistentId(db: DatabaseAdapter): number {
  const res = db
    .prepare(
      `UPDATE wantlist_items
       SET matched_track_id = (
         SELECT t.id FROM tracks t
         WHERE t.persistent_id = wantlist_items.matched_track_persistent_id
           AND t.excluded = 0
         LIMIT 1
       )
       WHERE matched_track_persistent_id IS NOT NULL
         AND matched_track_id IS NULL`,
    )
    .run();
  return Number(res.changes);
}

export interface UpsertWantlistSourceInput {
  kind: WantlistSourceKind;
  name: string;
  externalId?: string | null;
  enabled?: boolean;
  initialCutoffDays?: number | null;
}

export interface AddManualWantlistItemInput {
  artist: string;
  title: string;
  album?: string;
  notes?: string;
  now?: Date;
}

export interface UpdateWantlistItemPatch {
  title?: string;
  artist?: string;
  album?: string;
  notes?: string;
}

export class WantlistStore {
  readonly store: NativeLibraryStore;

  constructor(store: NativeLibraryStore) {
    this.store = store;
  }

  get db(): DatabaseAdapter {
    return this.store.db;
  }

  // ── Settings ─────────────────────────────────────────────────────────────

  getSettings(): WantlistSettings {
    const autoSyncRaw = this.store.getMeta(APP_META_KEYS.WANTLIST_AUTO_SYNC_ENABLED);
    const intervalRaw = this.store.getMeta(APP_META_KEYS.WANTLIST_AUTO_SYNC_INTERVAL_MS);
    const cutoffRaw = this.store.getMeta(APP_META_KEYS.WANTLIST_DEFAULT_CUTOFF_DAYS);
    const lastAutoRaw = this.store.getMeta(APP_META_KEYS.WANTLIST_LAST_AUTO_SYNC_AT);

    const parsedInterval = intervalRaw !== null ? Number(intervalRaw) : NaN;
    const autoSyncIntervalMs =
      Number.isFinite(parsedInterval) && parsedInterval > 0
        ? parsedInterval
        : DEFAULT_AUTO_SYNC_INTERVAL_MS;

    let defaultCutoffDays: number | null = DEFAULT_INITIAL_CUTOFF_DAYS;
    if (cutoffRaw === "null") {
      defaultCutoffDays = null;
    } else if (cutoffRaw !== null && cutoffRaw.length > 0) {
      const parsedCutoff = Number(cutoffRaw);
      if (Number.isFinite(parsedCutoff) && parsedCutoff >= 0) {
        defaultCutoffDays = Math.floor(parsedCutoff);
      }
    }

    return {
      autoSyncEnabled: autoSyncRaw === null ? true : autoSyncRaw === "true",
      autoSyncIntervalMs,
      defaultCutoffDays,
      lastAutoSyncAt: lastAutoRaw !== null && lastAutoRaw.length > 0 ? lastAutoRaw : null,
    };
  }

  updateSettings(patch: {
    autoSyncEnabled?: boolean;
    autoSyncIntervalMs?: number;
    defaultCutoffDays?: number | null;
  }): WantlistSettings {
    if (patch.autoSyncEnabled !== undefined) {
      this.store.setMeta(
        APP_META_KEYS.WANTLIST_AUTO_SYNC_ENABLED,
        patch.autoSyncEnabled ? "true" : "false",
      );
    }
    if (
      patch.autoSyncIntervalMs !== undefined &&
      Number.isFinite(patch.autoSyncIntervalMs) &&
      patch.autoSyncIntervalMs > 0
    ) {
      this.store.setMeta(
        APP_META_KEYS.WANTLIST_AUTO_SYNC_INTERVAL_MS,
        String(Math.floor(patch.autoSyncIntervalMs)),
      );
    }
    if (patch.defaultCutoffDays !== undefined) {
      this.store.setMeta(
        APP_META_KEYS.WANTLIST_DEFAULT_CUTOFF_DAYS,
        patch.defaultCutoffDays === null
          ? "null"
          : String(Math.max(0, Math.floor(patch.defaultCutoffDays))),
      );
    }
    return this.getSettings();
  }

  setLastAutoSyncAt(iso: string): void {
    this.store.setMeta(APP_META_KEYS.WANTLIST_LAST_AUTO_SYNC_AT, iso);
  }

  // ── Sources ──────────────────────────────────────────────────────────────

  listSources(): WantlistSource[] {
    const rows = this.db
      .prepare<WantlistSourceRow>("SELECT * FROM wantlist_sources ORDER BY id ASC")
      .all();
    return rows.map(mapWantlistSourceRow);
  }

  getSourceById(id: number): WantlistSource | undefined {
    const row = this.db
      .prepare<WantlistSourceRow>("SELECT * FROM wantlist_sources WHERE id = ?")
      .get(id);
    return row !== undefined ? mapWantlistSourceRow(row) : undefined;
  }

  hasInitializedEnabledSource(): boolean {
    const row = this.db
      .prepare<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM wantlist_sources
         WHERE enabled = 1 AND baseline_initialized_at IS NOT NULL`,
      )
      .get();
    return (row?.cnt ?? 0) > 0;
  }

  upsertSource(input: UpsertWantlistSourceInput): WantlistSource {
    const now = new Date().toISOString();
    const externalId = input.externalId ?? null;
    const existing =
      externalId !== null
        ? this.db
            .prepare<WantlistSourceRow>(
              "SELECT * FROM wantlist_sources WHERE kind = ? AND external_id = ?",
            )
            .get(input.kind, externalId)
        : this.db
            .prepare<WantlistSourceRow>(
              "SELECT * FROM wantlist_sources WHERE kind = ? AND name = ? AND external_id IS NULL",
            )
            .get(input.kind, input.name);

    if (existing !== undefined) {
      const enabled = input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled;
      const cutoff =
        input.initialCutoffDays !== undefined
          ? input.initialCutoffDays
          : existing.initial_cutoff_days;
      this.db
        .prepare(
          `UPDATE wantlist_sources
           SET name = $name, external_id = COALESCE($externalId, external_id),
               enabled = $enabled, initial_cutoff_days = $initialCutoffDays, updated_at = $updatedAt
           WHERE id = $id`,
        )
        .run({
          $id: existing.id,
          $name: input.name,
          $externalId: externalId,
          $enabled: enabled,
          $initialCutoffDays: cutoff,
          $updatedAt: now,
        });
      return this.getSourceById(existing.id)!;
    }

    const defaultCutoff =
      input.initialCutoffDays !== undefined
        ? input.initialCutoffDays
        : this.getSettings().defaultCutoffDays;
    const res = this.db
      .prepare(
        `INSERT INTO wantlist_sources (
           kind, name, external_id, enabled, initial_cutoff_days, created_at, updated_at
         ) VALUES ($kind, $name, $externalId, $enabled, $initialCutoffDays, $createdAt, $updatedAt)`,
      )
      .run({
        $kind: input.kind,
        $name: input.name,
        $externalId: externalId,
        $enabled: input.enabled === false ? 0 : 1,
        $initialCutoffDays: defaultCutoff,
        $createdAt: now,
        $updatedAt: now,
      });
    return this.getSourceById(Number(res.lastInsertRowid))!;
  }

  updateSourceCutoff(sourceId: number, initialCutoffDays: number | null): WantlistSource {
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE wantlist_sources SET initial_cutoff_days = ?, updated_at = ? WHERE id = ?")
      .run(initialCutoffDays, now, sourceId);
    const updated = this.getSourceById(sourceId);
    if (updated === undefined) {
      throw new Error(`Wantlist source ${String(sourceId)} not found`);
    }
    return updated;
  }

  setSourceEnabled(sourceId: number, enabled: boolean): WantlistSource {
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE wantlist_sources SET enabled = ?, updated_at = ? WHERE id = ?")
      .run(enabled ? 1 : 0, now, sourceId);
    const updated = this.getSourceById(sourceId);
    if (updated === undefined) {
      throw new Error(`Wantlist source ${String(sourceId)} not found`);
    }
    return updated;
  }

  // ── Items ────────────────────────────────────────────────────────────────

  /**
   * Returns all UI-visible Wantlist items (`to_acquire`, `acquired`, `dismissed`),
   * excluding `baseline_skipped` rows so ~900 historical tracks are never sent over IPC.
   */
  listVisibleItems(): WantlistItem[] {
    const rows = this.db
      .prepare<WantlistItemRow>(
        `SELECT * FROM wantlist_items
         WHERE status != 'baseline_skipped'
         ORDER BY COALESCE(source_date_added, created_at) DESC, id DESC`,
      )
      .all();
    return rows.map(mapWantlistItemRow);
  }

  getBaselineSkippedCount(): number {
    const row = this.db
      .prepare<{
        cnt: number;
      }>("SELECT COUNT(*) AS cnt FROM wantlist_items WHERE status = 'baseline_skipped'")
      .get();
    return row?.cnt ?? 0;
  }

  getItemById(id: number): WantlistItem | undefined {
    const row = this.db
      .prepare<WantlistItemRow>("SELECT * FROM wantlist_items WHERE id = ?")
      .get(id);
    return row !== undefined ? mapWantlistItemRow(row) : undefined;
  }

  addManualItem(input: AddManualWantlistItemInput): WantlistItem {
    const artist = input.artist.trim();
    const title = input.title.trim();
    if (title.length === 0) {
      throw new Error("Track title is required");
    }
    const album = (input.album ?? "").trim();
    const notes = (input.notes ?? "").trim();
    const now = (input.now ?? new Date()).toISOString();
    const norm = computeWantlistNormalizedFields(artist, title);

    const res = this.db
      .prepare(
        `INSERT INTO wantlist_items (
           source_kind, source_id, source_playlist_name, external_id, status,
           title, artist, album, album_artist, genre, year, duration_ms, cloud_status, source_date_added,
           notes, norm_title, norm_artist, core_title, remix_signature, created_at, updated_at
         ) VALUES (
           'manual', NULL, NULL, NULL, 'to_acquire',
           $title, $artist, $album, '', '', NULL, NULL, NULL, $sourceDateAdded,
           $notes, $normTitle, $normArtist, $coreTitle, $remixSignature, $createdAt, $updatedAt
         )`,
      )
      .run({
        $title: title,
        $artist: artist,
        $album: album,
        $sourceDateAdded: now,
        $notes: notes,
        $normTitle: norm.normTitle,
        $normArtist: norm.normArtist,
        $coreTitle: norm.coreTitle,
        $remixSignature: norm.remixSignature,
        $createdAt: now,
        $updatedAt: now,
      });
    return this.getItemById(Number(res.lastInsertRowid))!;
  }

  updateItem(itemId: number, patch: UpdateWantlistItemPatch): WantlistItem {
    const existing = this.db
      .prepare<WantlistItemRow>("SELECT * FROM wantlist_items WHERE id = ?")
      .get(itemId);
    if (existing === undefined) {
      throw new Error(`Wantlist item ${String(itemId)} not found`);
    }

    const title = patch.title !== undefined ? patch.title.trim() : existing.title;
    const artist = patch.artist !== undefined ? patch.artist.trim() : existing.artist;
    const album = patch.album !== undefined ? patch.album.trim() : existing.album;
    const notes = patch.notes ?? existing.notes;
    const norm = computeWantlistNormalizedFields(artist, title);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE wantlist_items
         SET title = $title, artist = $artist, album = $album, notes = $notes,
             norm_title = $normTitle, norm_artist = $normArtist,
             core_title = $coreTitle, remix_signature = $remixSignature,
             updated_at = $updatedAt
         WHERE id = $id`,
      )
      .run({
        $id: itemId,
        $title: title,
        $artist: artist,
        $album: album,
        $notes: notes,
        $normTitle: norm.normTitle,
        $normArtist: norm.normArtist,
        $coreTitle: norm.coreTitle,
        $remixSignature: norm.remixSignature,
        $updatedAt: now,
      });
    return this.getItemById(itemId)!;
  }

  dismissItems(itemIds: readonly number[]): number {
    if (itemIds.length === 0) {
      return 0;
    }
    const now = new Date().toISOString();
    let count = 0;
    this.db.transaction(() => {
      const stmt = this.db.prepare(
        `UPDATE wantlist_items
         SET status = 'dismissed', dismissed_at = ?, updated_at = ?
         WHERE id = ? AND status != 'dismissed'`,
      );
      for (const id of itemIds) {
        const res = stmt.run(now, now, id);
        count += Number(res.changes);
      }
    });
    return count;
  }

  restoreItems(itemIds: readonly number[]): number {
    if (itemIds.length === 0) {
      return 0;
    }
    const now = new Date().toISOString();
    let count = 0;
    this.db.transaction(() => {
      const stmt = this.db.prepare(
        `UPDATE wantlist_items
         SET status = 'to_acquire',
             matched_track_id = NULL,
             matched_track_persistent_id = NULL,
             acquired_at = NULL,
             dismissed_at = NULL,
             updated_at = ?
         WHERE id = ? AND status != 'to_acquire'`,
      );
      for (const id of itemIds) {
        const res = stmt.run(now, id);
        count += Number(res.changes);
      }
    });
    return count;
  }

  confirmMatches(pairs: readonly { itemId: number; trackId: number }[]): number {
    if (pairs.length === 0) {
      return 0;
    }
    const now = new Date().toISOString();
    let confirmed = 0;
    this.db.transaction(() => {
      const stmt = this.db.prepare(
        `UPDATE wantlist_items
         SET status = 'acquired',
             matched_track_id = $matchedTrackId,
             matched_track_persistent_id = $matchedTrackPersistentId,
             acquired_at = $acquiredAt,
             updated_at = $updatedAt
         WHERE id = $id AND status = 'to_acquire'`,
      );
      for (const pair of pairs) {
        const track = this.store.getTrackRowById(pair.trackId);
        if (track === undefined || track.excluded === 1) {
          continue;
        }
        const res = stmt.run({
          $id: pair.itemId,
          $matchedTrackId: track.id,
          $matchedTrackPersistentId: track.persistent_id,
          $acquiredAt: now,
          $updatedAt: now,
        });
        confirmed += Number(res.changes);
      }
    });
    return confirmed;
  }

  rejectMatch(itemId: number, trackId: number): boolean {
    const track = this.store.getTrackRowById(trackId);
    if (track === undefined) {
      return false;
    }
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO wantlist_rejected_matches (
           wantlist_item_id, track_persistent_id, rejected_at
         ) VALUES (?, ?, ?)`,
      )
      .run(itemId, track.persistent_id, new Date().toISOString());
    return Number(res.changes) > 0;
  }

  /**
   * Promotes `baseline_skipped` items within a widened cutoff window to `to_acquire`.
   * Explicitly `dismissed` items are never resurrected.
   */
  promoteBaseline(options: { sourceId?: number; cutoffDays: number | null; now?: Date }): number {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const cutoffIso =
      options.cutoffDays === null
        ? null
        : new Date(now.getTime() - options.cutoffDays * 86_400_000).toISOString();

    if (options.sourceId !== undefined && cutoffIso !== null) {
      const res = this.db
        .prepare(
          `UPDATE wantlist_items
           SET status = 'to_acquire', updated_at = ?
           WHERE status = 'baseline_skipped'
             AND source_id = ?
             AND source_date_added >= ?`,
        )
        .run(nowIso, options.sourceId, cutoffIso);
      return Number(res.changes);
    }

    if (options.sourceId !== undefined) {
      const res = this.db
        .prepare(
          `UPDATE wantlist_items
           SET status = 'to_acquire', updated_at = ?
           WHERE status = 'baseline_skipped' AND source_id = ?`,
        )
        .run(nowIso, options.sourceId);
      return Number(res.changes);
    }

    if (cutoffIso !== null) {
      const res = this.db
        .prepare(
          `UPDATE wantlist_items
           SET status = 'to_acquire', updated_at = ?
           WHERE status = 'baseline_skipped' AND source_date_added >= ?`,
        )
        .run(nowIso, cutoffIso);
      return Number(res.changes);
    }

    const res = this.db
      .prepare(
        `UPDATE wantlist_items
         SET status = 'to_acquire', updated_at = ?
         WHERE status = 'baseline_skipped'`,
      )
      .run(nowIso);
    return Number(res.changes);
  }
}
