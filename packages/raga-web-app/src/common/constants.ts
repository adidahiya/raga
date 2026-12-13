export const DEBUG = process.env.NODE_ENV === "development";

export const LOCAL_STORAGE_KEY = "raga-app";
export const DEFAULT_AUDIO_FILES_SERVER_PORT = 8457;

// communication intervals & timeouts
export const AUDIO_FILES_SERVER_PING_INTERVAL = 10_000;
export const AUDIO_FILES_SERVER_PING_TIMEOUT = 1_000;
export const LOAD_SWINSIAN_LIBRARY_TIMEOUT = 10_000;
export const WRITE_AUDIO_FILE_TAG_TIMEOUT = 2_000;
export const WRITE_MODIFIED_LIBRARY_TIMEOUT = 20_000;
export const ANALYZE_AUDIO_FILE_TIMEOUT = 4_000;
export const DISCOGS_GENRES_REQUEST_TIMEOUT = 15_000;
/** Minimum spacing between outgoing Discogs requests (~52 req/min < 60 req/min limit). */
export const DISCOGS_MIN_REQUEST_INTERVAL_MS = 1_150;
/** Adaptive spacing applied for the rest of a batch after encountering a 429 rate-limit response. */
export const DISCOGS_RATE_LIMITED_INTERVAL_MS = 2_000;
export const DISCOGS_MAX_RETRIES = 2;
export const DISCOGS_RETRY_BASE_DELAY_MS = 1_000;
export const DISCOGS_RATE_LIMIT_BASE_DELAY_MS = 15_000;
export const DISCOGS_RATE_LIMIT_MAX_DELAY_MS = 60_000;
export const DISCOGS_MAX_CONSECUTIVE_ERRORS = 3;

// UI settings
// TODO: make track table row height configurable
export const TRACK_TABLE_ROW_HEIGHT = 24;
export const TRACK_TABLE_HEADER_HEIGHT = 30;
export const TRACK_TABLE_FILTER_BAR_HEIGHT = 30 + 1; // add a pixel for border
