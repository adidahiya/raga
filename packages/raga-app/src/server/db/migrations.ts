import type { DatabaseAdapter } from "./adapter.js";

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

const SCHEMA_V1_SQL = `
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS watched_folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  location_key TEXT NOT NULL UNIQUE,
  volume_path TEXT NOT NULL,
  label TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_scan_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tracks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persistent_id TEXT NOT NULL UNIQUE,

  location TEXT NOT NULL,
  location_key TEXT NOT NULL UNIQUE,
  volume_path TEXT NOT NULL,
  swinsian_location_url TEXT,
  watched_folder_id INTEGER REFERENCES watched_folders(id) ON DELETE SET NULL,

  file_status TEXT NOT NULL DEFAULT 'ok' CHECK (file_status IN ('ok', 'missing')),
  excluded INTEGER NOT NULL DEFAULT 0,
  tags_dirty INTEGER NOT NULL DEFAULT 0,
  file_size INTEGER,
  file_mtime_ms INTEGER,
  file_ino TEXT,

  format TEXT NOT NULL,
  codec TEXT,
  bitrate INTEGER,
  sample_rate INTEGER,
  bit_depth INTEGER,
  duration_ms INTEGER,

  title TEXT NOT NULL DEFAULT '',
  artist TEXT NOT NULL DEFAULT '',
  album TEXT NOT NULL DEFAULT '',
  album_artist TEXT NOT NULL DEFAULT '',
  genre TEXT NOT NULL DEFAULT '',
  grouping TEXT NOT NULL DEFAULT '',
  comments TEXT NOT NULL DEFAULT '',
  year INTEGER,
  track_number INTEGER,
  bpm REAL,
  rating INTEGER NOT NULL DEFAULT 0,
  play_count INTEGER NOT NULL DEFAULT 0,
  volume_adjustment INTEGER,

  artwork_hash TEXT,
  artwork_source TEXT CHECK (artwork_source IN ('embedded', 'sidecar')),

  date_added TEXT NOT NULL,
  date_modified TEXT NOT NULL,
  swinsian_track_id INTEGER,

  norm_title TEXT NOT NULL DEFAULT '',
  norm_artist TEXT NOT NULL DEFAULT '',
  norm_album TEXT NOT NULL DEFAULT '',
  norm_album_artist TEXT NOT NULL DEFAULT '',
  norm_genre TEXT NOT NULL DEFAULT '',
  norm_grouping TEXT NOT NULL DEFAULT '',
  norm_comments TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_tracks_active ON tracks(excluded) WHERE excluded = 0;
CREATE INDEX IF NOT EXISTS idx_tracks_watched_folder ON tracks(watched_folder_id) WHERE excluded = 0;
CREATE INDEX IF NOT EXISTS idx_tracks_file_status ON tracks(file_status) WHERE excluded = 0;
CREATE INDEX IF NOT EXISTS idx_tracks_tags_dirty ON tracks(tags_dirty) WHERE tags_dirty = 1 AND excluded = 0;
CREATE INDEX IF NOT EXISTS idx_tracks_format ON tracks(format) WHERE excluded = 0;
CREATE INDEX IF NOT EXISTS idx_tracks_date_added ON tracks(date_added DESC) WHERE excluded = 0;
CREATE INDEX IF NOT EXISTS idx_tracks_volume_ino ON tracks(volume_path, file_ino) WHERE file_ino IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tracks_dedupe ON tracks(norm_artist, norm_title) WHERE excluded = 0;
CREATE INDEX IF NOT EXISTS idx_tracks_artwork_hash ON tracks(artwork_hash) WHERE artwork_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persistent_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('manual', 'folder', 'smart')),
  origin TEXT NOT NULL DEFAULT 'raga' CHECK (origin IN ('swinsian', 'raga')),
  parent_id INTEGER REFERENCES playlists(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',

  smart_rules_json TEXT,
  smart_sort_by TEXT,
  smart_sort_dir TEXT CHECK (smart_sort_dir IN ('asc', 'desc')),
  smart_limit INTEGER,

  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_playlists_parent ON playlists(parent_id, sort_order);

CREATE TABLE IF NOT EXISTS playlist_tracks (
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  added_at TEXT NOT NULL,
  PRIMARY KEY (playlist_id, track_id)
);

CREATE INDEX IF NOT EXISTS idx_playlist_tracks_playlist_pos ON playlist_tracks(playlist_id, position);
CREATE INDEX IF NOT EXISTS idx_playlist_tracks_track ON playlist_tracks(track_id);
`;

const SCHEMA_V2_WANTLIST_SQL = `
CREATE TABLE IF NOT EXISTS wantlist_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('apple_music_playlist')),
  name TEXT NOT NULL,
  external_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  initial_cutoff_days INTEGER DEFAULT 30,
  baseline_initialized_at TEXT,
  last_sync_at TEXT,
  last_sync_track_count INTEGER,
  last_sync_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_wantlist_sources_external_id
  ON wantlist_sources(kind, external_id)
  WHERE external_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_wantlist_sources_name_fallback
  ON wantlist_sources(kind, name)
  WHERE external_id IS NULL;

CREATE TABLE IF NOT EXISTS wantlist_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,

  source_kind TEXT NOT NULL CHECK (source_kind IN ('apple_music', 'manual')),
  source_id INTEGER REFERENCES wantlist_sources(id) ON DELETE SET NULL,
  source_playlist_name TEXT,
  external_id TEXT,

  status TEXT NOT NULL DEFAULT 'to_acquire'
    CHECK (status IN ('to_acquire', 'acquired', 'dismissed', 'baseline_skipped')),

  title TEXT NOT NULL DEFAULT '',
  artist TEXT NOT NULL DEFAULT '',
  album TEXT NOT NULL DEFAULT '',
  album_artist TEXT NOT NULL DEFAULT '',
  genre TEXT NOT NULL DEFAULT '',
  year INTEGER,
  duration_ms INTEGER,
  cloud_status TEXT,
  source_date_added TEXT,

  notes TEXT NOT NULL DEFAULT '',
  matched_track_id INTEGER REFERENCES tracks(id) ON DELETE SET NULL,
  matched_track_persistent_id TEXT,
  acquired_at TEXT,
  dismissed_at TEXT,
  removed_from_source_at TEXT,

  norm_title TEXT NOT NULL DEFAULT '',
  norm_artist TEXT NOT NULL DEFAULT '',
  core_title TEXT NOT NULL DEFAULT '',
  remix_signature TEXT NOT NULL DEFAULT '',

  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_wantlist_items_external
  ON wantlist_items(source_kind, external_id)
  WHERE external_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_wantlist_items_status
  ON wantlist_items(status, source_date_added DESC);

CREATE INDEX IF NOT EXISTS idx_wantlist_items_matching
  ON wantlist_items(norm_artist, core_title)
  WHERE status = 'to_acquire';

CREATE TABLE IF NOT EXISTS wantlist_rejected_matches (
  wantlist_item_id INTEGER NOT NULL REFERENCES wantlist_items(id) ON DELETE CASCADE,
  track_persistent_id TEXT NOT NULL,
  rejected_at TEXT NOT NULL,
  PRIMARY KEY (wantlist_item_id, track_persistent_id)
);
`;

const SCHEMA_V3_TAGS_DIRTY_FIELDS_SQL = `
ALTER TABLE tracks ADD COLUMN tags_dirty_fields TEXT;
`;

const SCHEMA_V4_CLOUD_AUDIO_SYNC_SQL = `
CREATE TABLE IF NOT EXISTS cloud_sync_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cloud_audio_state (
  track_persistent_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'uploading', 'synced', 'error')),
  source_audio_hash TEXT,
  audio_version TEXT,
  checked_mtime_ms INTEGER,
  checked_size INTEGER,
  cloud_bytes INTEGER,
  last_synced_at TEXT,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS cloud_artwork_state (
  artwork_hash TEXT PRIMARY KEY,
  thumb_synced INTEGER NOT NULL DEFAULT 0,
  full_synced INTEGER NOT NULL DEFAULT 0,
  last_synced_at TEXT
);

CREATE TABLE IF NOT EXISTS cloud_outbox (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  mutation_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN (
    'track_ingest',
    'track_technical_update',
    'track_patch',
    'track_play_delta',
    'track_exclude',
    'track_restore',
    'track_delete',
    'playlist_upsert_meta',
    'playlist_add_tracks',
    'playlist_remove_tracks',
    'playlist_reorder_tracks',
    'playlist_smart_materialize',
    'playlist_delete'
  )),
  entity_persistent_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "initial_native_library_schema",
    sql: SCHEMA_V1_SQL,
  },
  {
    version: 2,
    name: "wantlist_inbox_schema",
    sql: SCHEMA_V2_WANTLIST_SQL,
  },
  {
    version: 3,
    name: "track_tags_dirty_fields",
    sql: SCHEMA_V3_TAGS_DIRTY_FIELDS_SQL,
  },
  {
    version: 4,
    name: "cloud_audio_sync_schema",
    sql: SCHEMA_V4_CLOUD_AUDIO_SYNC_SQL,
  },
];

export function runMigrations(db: DatabaseAdapter): number {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare<{ version: number }>("SELECT version FROM schema_migrations")
    .all();
  const appliedVersions = new Set(appliedRows.map((row) => row.version));

  let latestVersion = 0;
  for (const row of appliedRows) {
    if (row.version > latestVersion) {
      latestVersion = row.version;
    }
  }

  for (const migration of MIGRATIONS) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }
    db.transaction(() => {
      db.exec(migration.sql);
      db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(
        migration.version,
        migration.name,
        new Date().toISOString(),
      );
    });
    latestVersion = migration.version;
  }

  return latestVersion;
}
