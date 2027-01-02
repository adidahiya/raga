import crypto from "node:crypto";

import type {
  NativePlaylist,
  SmartPlaylistRuleGroup,
  SmartPlaylistSortField,
} from "@adahiya/raga-types";

import type { NativeLibraryStore } from "../db/libraryStore.js";

export interface CreatePlaylistInput {
  name: string;
  kind: "manual" | "folder" | "smart";
  parentId?: number | null;
  description?: string;
  smartRules?: SmartPlaylistRuleGroup;
  smartSortBy?: SmartPlaylistSortField | null;
  smartSortDir?: "asc" | "desc" | null;
  smartLimit?: number | null;
}

export interface UpdatePlaylistInput {
  playlistId: number;
  name?: string;
  parentId?: number | null;
  sortOrder?: number;
  description?: string;
  smartRules?: SmartPlaylistRuleGroup;
  smartSortBy?: SmartPlaylistSortField | null;
  smartSortDir?: "asc" | "desc" | null;
  smartLimit?: number | null;
}

function generatePersistentIdHex(): string {
  return crypto.randomBytes(8).toString("hex");
}

function getPlaylistByIdOrThrow(store: NativeLibraryStore, playlistId: number): NativePlaylist {
  const all = store.getAllPlaylists();
  const found = all.find((p) => p.id === playlistId);
  if (found === undefined) {
    throw new Error(`Playlist ${String(playlistId)} not found`);
  }
  return found;
}

function assertNoParentCycle(
  store: NativeLibraryStore,
  playlistId: number,
  newParentId: number | null,
): void {
  if (newParentId === null) {
    return;
  }
  if (newParentId === playlistId) {
    throw new Error("Playlist cannot be its own parent");
  }
  const byId = new Map<number, NativePlaylist>();
  for (const p of store.getAllPlaylists()) {
    byId.set(p.id, p);
  }
  let cursor: number | null = newParentId;
  const visited = new Set<number>([playlistId]);
  while (cursor !== null) {
    if (visited.has(cursor)) {
      throw new Error("Moving playlist would create a folder cycle");
    }
    visited.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }
}

function assertParentIsFolder(store: NativeLibraryStore, parentId: number | null): void {
  if (parentId === null) {
    return;
  }
  const parent = store.getAllPlaylists().find((p) => p.id === parentId);
  if (parent === undefined) {
    throw new Error(`Parent folder ${String(parentId)} not found`);
  }
  if (parent.kind !== "folder") {
    throw new Error(`Parent playlist ${String(parentId)} must be a folder (got "${parent.kind}")`);
  }
}

function resolveParentPersistentId(
  store: NativeLibraryStore,
  parentId: number | null,
): string | null {
  if (parentId === null) {
    return null;
  }
  const row = store.db
    .prepare<{ persistent_id: string }>("SELECT persistent_id FROM playlists WHERE id = ?")
    .get(parentId);
  return row?.persistent_id ?? null;
}

function resolveTrackPersistentIds(store: NativeLibraryStore, trackIds: number[]): string[] {
  if (trackIds.length === 0) {
    return [];
  }
  const stmt = store.db.prepare<{ persistent_id: string }>(
    "SELECT persistent_id FROM tracks WHERE id = ?",
  );
  const persistentIds: string[] = [];
  for (const id of trackIds) {
    const row = stmt.get(id);
    if (row !== undefined) {
      persistentIds.push(row.persistent_id);
    }
  }
  return persistentIds;
}

export function createPlaylist(
  store: NativeLibraryStore,
  input: CreatePlaylistInput,
): { playlistId: number; playlist: NativePlaylist } {
  const now = new Date().toISOString();
  const parentId = input.parentId ?? null;
  assertParentIsFolder(store, parentId);
  const persistentId = generatePersistentIdHex();
  const trimmedName = input.name.trim();
  const description = input.description ?? "";

  const playlistId = store.db.transaction(() => {
    const maxOrderRow = store.db
      .prepare<{
        max_order: number | null;
      }>(`SELECT MAX(sort_order) AS max_order FROM playlists WHERE parent_id IS ?`)
      .get(parentId);
    const sortOrder = (maxOrderRow?.max_order ?? -1) + 1;

    const result = store.db
      .prepare(
        `INSERT INTO playlists (
          persistent_id, name, kind, origin, parent_id, sort_order, description,
          smart_rules_json, smart_sort_by, smart_sort_dir, smart_limit,
          created_at, updated_at
        ) VALUES (
          $persistentId, $name, $kind, 'raga', $parentId, $sortOrder, $description,
          $smartRulesJson, $smartSortBy, $smartSortDir, $smartLimit,
          $createdAt, $updatedAt
        )`,
      )
      .run({
        $persistentId: persistentId,
        $name: trimmedName,
        $kind: input.kind,
        $parentId: parentId,
        $sortOrder: sortOrder,
        $description: description,
        $smartRulesJson: input.smartRules !== undefined ? JSON.stringify(input.smartRules) : null,
        $smartSortBy: input.smartSortBy ?? null,
        $smartSortDir: input.smartSortDir ?? null,
        $smartLimit: input.smartLimit ?? null,
        $createdAt: now,
        $updatedAt: now,
      });

    store.cloudSync.enqueueMutation(
      "playlist_upsert_meta",
      persistentId,
      {
        name: trimmedName,
        kind: input.kind,
        parentPersistentId: resolveParentPersistentId(store, parentId),
        sortOrder,
        description,
      },
      now,
    );

    return Number(result.lastInsertRowid);
  });

  return { playlistId, playlist: getPlaylistByIdOrThrow(store, playlistId) };
}

export function updatePlaylist(
  store: NativeLibraryStore,
  input: UpdatePlaylistInput,
): NativePlaylist {
  const existing = getPlaylistByIdOrThrow(store, input.playlistId);
  const nextParentId = input.parentId === undefined ? existing.parentId : input.parentId;
  assertParentIsFolder(store, nextParentId);
  assertNoParentCycle(store, input.playlistId, nextParentId);

  const now = new Date().toISOString();
  const nextName = input.name !== undefined ? input.name.trim() : existing.name;
  const nextSortOrder = input.sortOrder ?? existing.sortOrder;
  const nextDescription = input.description ?? existing.description;

  store.db.transaction(() => {
    store.db
      .prepare(
        `UPDATE playlists
         SET name = $name, parent_id = $parentId, sort_order = $sortOrder,
             description = $description, smart_rules_json = $smartRulesJson,
             smart_sort_by = $smartSortBy, smart_sort_dir = $smartSortDir,
             smart_limit = $smartLimit, updated_at = $updatedAt
         WHERE id = $id`,
      )
      .run({
        $id: input.playlistId,
        $name: nextName,
        $parentId: nextParentId,
        $sortOrder: nextSortOrder,
        $description: nextDescription,
        $smartRulesJson:
          input.smartRules !== undefined
            ? JSON.stringify(input.smartRules)
            : existing.smartRules !== undefined
              ? JSON.stringify(existing.smartRules)
              : null,
        $smartSortBy:
          input.smartSortBy === undefined ? (existing.smartSortBy ?? null) : input.smartSortBy,
        $smartSortDir:
          input.smartSortDir === undefined ? (existing.smartSortDir ?? null) : input.smartSortDir,
        $smartLimit:
          input.smartLimit === undefined ? (existing.smartLimit ?? null) : input.smartLimit,
        $updatedAt: now,
      });

    store.cloudSync.enqueueMutation(
      "playlist_upsert_meta",
      existing.persistentId,
      {
        name: nextName,
        kind: existing.kind,
        parentPersistentId: resolveParentPersistentId(store, nextParentId),
        sortOrder: nextSortOrder,
        description: nextDescription,
      },
      now,
    );
  });

  return getPlaylistByIdOrThrow(store, input.playlistId);
}

export function deletePlaylist(
  store: NativeLibraryStore,
  playlistId: number,
): { deletedPlaylistIds: number[] } {
  const all = store.getAllPlaylists();
  const byId = new Map<number, NativePlaylist>();
  const childrenByParent = new Map<number, number[]>();
  for (const p of all) {
    byId.set(p.id, p);
    if (p.parentId !== null) {
      const list = childrenByParent.get(p.parentId) ?? [];
      list.push(p.id);
      childrenByParent.set(p.parentId, list);
    }
  }

  const deletedPlaylistIds: number[] = [];
  const stack = [playlistId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    deletedPlaylistIds.push(id);
    const children = childrenByParent.get(id);
    if (children !== undefined) {
      stack.push(...children);
    }
  }

  const now = new Date().toISOString();
  store.db.transaction(() => {
    for (const id of deletedPlaylistIds) {
      const pl = byId.get(id);
      if (pl !== undefined) {
        store.cloudSync.enqueueMutation("playlist_delete", pl.persistentId, {}, now);
      }
    }
    store.db.prepare("DELETE FROM playlists WHERE id = ?").run(playlistId);
  });

  return { deletedPlaylistIds };
}

export function addTracksToPlaylist(
  store: NativeLibraryStore,
  playlistId: number,
  trackIds: number[],
): { addedCount: number; playlist: NativePlaylist } {
  const existing = getPlaylistByIdOrThrow(store, playlistId);
  if (existing.kind !== "manual") {
    throw new Error(`Cannot add tracks to non-manual playlist ${String(playlistId)}`);
  }

  let addedCount = 0;
  const now = new Date().toISOString();

  store.db.transaction(() => {
    const maxPosRow = store.db
      .prepare<{
        max_pos: number | null;
      }>("SELECT MAX(position) AS max_pos FROM playlist_tracks WHERE playlist_id = ?")
      .get(playlistId);
    let nextPosition = (maxPosRow?.max_pos ?? -1) + 1;

    const insertStmt = store.db.prepare(
      "INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?, ?, ?, ?)",
    );
    const addedTrackIds: number[] = [];

    for (const trackId of trackIds) {
      const res = insertStmt.run(playlistId, trackId, nextPosition, now);
      if (res.changes > 0) {
        addedCount += 1;
        nextPosition += 1;
        addedTrackIds.push(trackId);
      }
    }

    if (addedCount > 0) {
      store.db.prepare("UPDATE playlists SET updated_at = ? WHERE id = ?").run(now, playlistId);
      const trackPersistentIds = resolveTrackPersistentIds(store, addedTrackIds);
      if (trackPersistentIds.length > 0) {
        store.cloudSync.enqueueMutation(
          "playlist_add_tracks",
          existing.persistentId,
          { trackPersistentIds },
          now,
        );
      }
    }
  });

  return { addedCount, playlist: getPlaylistByIdOrThrow(store, playlistId) };
}

export function removeTracksFromPlaylist(
  store: NativeLibraryStore,
  playlistId: number,
  trackIds: number[],
): { removedCount: number; playlist: NativePlaylist } {
  const existing = getPlaylistByIdOrThrow(store, playlistId);
  if (existing.kind !== "manual") {
    throw new Error(`Cannot remove tracks from non-manual playlist ${String(playlistId)}`);
  }

  let removedCount = 0;
  const now = new Date().toISOString();

  store.db.transaction(() => {
    const deleteStmt = store.db.prepare(
      "DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?",
    );
    const removedTrackIds: number[] = [];
    for (const trackId of trackIds) {
      const res = deleteStmt.run(playlistId, trackId);
      if (res.changes > 0) {
        removedCount += Number(res.changes);
        removedTrackIds.push(trackId);
      }
    }

    // Re-compact dense 0..N-1 positions
    const remaining = store.db
      .prepare<{
        track_id: number;
      }>("SELECT track_id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC")
      .all(playlistId);
    const updatePosStmt = store.db.prepare(
      "UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_id = ?",
    );
    remaining.forEach((row, idx) => {
      updatePosStmt.run(idx, playlistId, row.track_id);
    });

    if (removedCount > 0) {
      store.db.prepare("UPDATE playlists SET updated_at = ? WHERE id = ?").run(now, playlistId);
      const trackPersistentIds = resolveTrackPersistentIds(store, removedTrackIds);
      if (trackPersistentIds.length > 0) {
        store.cloudSync.enqueueMutation(
          "playlist_remove_tracks",
          existing.persistentId,
          { trackPersistentIds },
          now,
        );
      }
    }
  });

  return { removedCount, playlist: getPlaylistByIdOrThrow(store, playlistId) };
}

/**
 * Persists a new manual track order (`position = 0..N-1`).
 * Validates that `trackIds` is an EXACT permutation of current playlist membership;
 * throws an Error with `code = "PLAYLIST_MEMBERSHIP_CHANGED"` on any mismatch.
 */
export function reorderPlaylistTracks(
  store: NativeLibraryStore,
  playlistId: number,
  trackIds: number[],
): NativePlaylist {
  const existing = getPlaylistByIdOrThrow(store, playlistId);
  if (existing.kind !== "manual") {
    throw new Error(`Cannot reorder non-manual playlist ${String(playlistId)}`);
  }

  const currentSet = new Set(existing.trackIds);
  const incomingSet = new Set(trackIds);

  const isExactPermutation =
    trackIds.length === existing.trackIds.length &&
    incomingSet.size === currentSet.size &&
    trackIds.every((id) => currentSet.has(id));

  if (!isExactPermutation) {
    const err = new Error(
      `Cannot reorder playlist ${String(playlistId)}: membership changed`,
    ) as Error & { code: string };
    err.code = "PLAYLIST_MEMBERSHIP_CHANGED";
    throw err;
  }

  const now = new Date().toISOString();
  store.db.transaction(() => {
    const updateStmt = store.db.prepare(
      "UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_id = ?",
    );
    trackIds.forEach((trackId, index) => {
      updateStmt.run(index, playlistId, trackId);
    });
    store.db.prepare("UPDATE playlists SET updated_at = ? WHERE id = ?").run(now, playlistId);
    const trackPersistentIds = resolveTrackPersistentIds(store, trackIds);
    store.cloudSync.enqueueMutation(
      "playlist_reorder_tracks",
      existing.persistentId,
      { trackPersistentIds },
      now,
    );
  });

  return getPlaylistByIdOrThrow(store, playlistId);
}
