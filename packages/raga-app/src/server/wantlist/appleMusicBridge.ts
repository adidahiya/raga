import { execFile as nodeExecFile } from "node:child_process";

import type { AppleMusicPlaylistInfo } from "@adahiya/raga-types";

export const APPLE_MUSIC_PERMISSION_DENIED = "APPLE_MUSIC_PERMISSION_DENIED" as const;

export class AppleMusicBridgeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "AppleMusicBridgeError";
    this.code = code;
  }
}

export interface AppleMusicTrackRecord {
  persistentId: string;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  year: number | null;
  durationMs: number | null;
  cloudStatus: string | null;
  dateAdded: string | null;
  mediaKind: string;
}

export interface FetchPlaylistTracksResult {
  resolvedBy: "persistent_id" | "name" | "not_found";
  resolvedExternalId: string | null;
  resolvedName: string | null;
  expectedCount: number;
  rawCount: number;
  completeRead: boolean;
  tracks: AppleMusicTrackRecord[];
}

export type ExecFileLike = (
  file: string,
  args: readonly string[],
  options: { timeout?: number; maxBuffer?: number },
) => Promise<{ stdout: string; stderr: string }>;

function defaultExecFile(
  file: string,
  args: readonly string[],
  options: { timeout?: number; maxBuffer?: number },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    nodeExecFile(file, args, options, (error, stdout, stderr) => {
      if (error !== null) {
        const enriched = error as Error & { stderr?: string; stdout?: string };
        enriched.stderr = typeof stderr === "string" ? stderr : String(stderr);
        enriched.stdout = typeof stdout === "string" ? stdout : String(stdout);
        reject(enriched);
        return;
      }
      resolve({
        stdout: typeof stdout === "string" ? stdout : String(stdout),
        stderr: typeof stderr === "string" ? stderr : String(stderr),
      });
    });
  });
}

const JXA_TIMEOUT_MS = 15_000;
const JXA_MAX_BUFFER_BYTES = 16 * 1024 * 1024;

const LIST_PLAYLISTS_SCRIPT = `
function run() {
  var app = Application("Music");
  var names = app.playlists.name();
  var ids = app.playlists.persistentID();
  var specialKinds = app.playlists.specialKind();
  var visibles = app.playlists.visible();
  var out = [];
  for (var i = 0; i < names.length; i++) {
    var sk = String(specialKinds[i] || "none");
    var nm = String(names[i] || "");
    if (sk === "Library" || sk === "Music" || sk === "folder" || nm === "Library" || nm === "Music") {
      continue;
    }
    var count = 0;
    try {
      count = app.playlists[i].tracks.length;
    } catch (e) {
      count = 0;
    }
    out.push({
      persistentId: String(ids[i] || ""),
      name: nm,
      trackCount: count,
      specialKind: sk,
      visible: Boolean(visibles[i]),
    });
  }
  return JSON.stringify(out);
}
`;

const FETCH_PLAYLIST_TRACKS_SCRIPT = `
function run(argv) {
  var params = JSON.parse(argv[0] || "{}");
  var app = Application("Music");
  var pl = null;
  var resolvedBy = "not_found";
  if (params.externalId) {
    var byId = app.playlists.whose({ persistentID: params.externalId });
    if (byId.length > 0) {
      pl = byId[0];
      resolvedBy = "persistent_id";
    }
  }
  if (!pl && params.name) {
    var byName = app.playlists.whose({ name: params.name });
    if (byName.length > 0) {
      pl = byName[0];
      resolvedBy = "name";
    }
  }
  if (!pl) {
    return JSON.stringify({
      resolvedBy: "not_found",
      resolvedExternalId: null,
      resolvedName: null,
      expectedCount: 0,
      rawCount: 0,
      completeRead: false,
      tracks: [],
    });
  }
  var resolvedExternalId = String(pl.persistentID());
  var resolvedName = String(pl.name());
  var expectedCount = pl.tracks.length;
  if (expectedCount === 0) {
    return JSON.stringify({
      resolvedBy: resolvedBy,
      resolvedExternalId: resolvedExternalId,
      resolvedName: resolvedName,
      expectedCount: 0,
      rawCount: 0,
      completeRead: true,
      tracks: [],
    });
  }
  var ids = pl.tracks.persistentID();
  var names = pl.tracks.name();
  var artists = pl.tracks.artist();
  var albums = pl.tracks.album();
  var albumArtists = pl.tracks.albumArtist();
  var genres = pl.tracks.genre();
  var years = pl.tracks.year();
  var durations = pl.tracks.duration();
  var cloudStatuses = pl.tracks.cloudStatus();
  var datesAdded = pl.tracks.dateAdded();
  var mediaKinds = pl.tracks.mediaKind();

  var lengths = [
    ids.length, names.length, artists.length, albums.length, albumArtists.length,
    genres.length, years.length, durations.length, cloudStatuses.length,
    datesAdded.length, mediaKinds.length
  ];
  var completeRead = true;
  for (var k = 0; k < lengths.length; k++) {
    if (lengths[k] !== expectedCount) {
      completeRead = false;
      break;
    }
  }
  var rawCount = ids.length;
  var limit = Math.min.apply(Math, lengths);
  var tracks = [];
  for (var i = 0; i < limit; i++) {
    var mk = String(mediaKinds[i] || "song").toLowerCase();
    if (mk !== "song") continue;
    var durSec = Number(durations[i]);
    var yr = Number(years[i]);
    var da = datesAdded[i];
    var daIso = da && typeof da.toISOString === "function" ? da.toISOString() : (da ? String(da) : null);
    tracks.push({
      persistentId: String(ids[i] || ""),
      title: String(names[i] || ""),
      artist: String(artists[i] || ""),
      album: String(albums[i] || ""),
      albumArtist: String(albumArtists[i] || ""),
      genre: String(genres[i] || ""),
      year: yr > 0 ? yr : null,
      durationMs: isFinite(durSec) && durSec > 0 ? Math.round(durSec * 1000) : null,
      cloudStatus: cloudStatuses[i] ? String(cloudStatuses[i]) : null,
      dateAdded: daIso,
      mediaKind: mk,
    });
  }
  return JSON.stringify({
    resolvedBy: resolvedBy,
    resolvedExternalId: resolvedExternalId,
    resolvedName: resolvedName,
    expectedCount: expectedCount,
    rawCount: rawCount,
    completeRead: completeRead,
    tracks: tracks,
  });
}
`;

const PLAY_OR_REVEAL_SCRIPT = `
function run(argv) {
  var params = JSON.parse(argv[0] || "{}");
  var app = Application("Music");
  var track = null;
  if (params.playlistHint) {
    var pls = app.playlists.whose({ name: params.playlistHint });
    if (pls.length > 0) {
      var found = pls[0].tracks.whose({ persistentID: params.persistentId });
      if (found.length > 0) {
        track = found[0];
      }
    }
  }
  if (!track) {
    var lib = app.libraryPlaylists[0];
    var libFound = lib.tracks.whose({ persistentID: params.persistentId });
    if (libFound.length > 0) {
      track = libFound[0];
    }
  }
  if (!track) {
    return JSON.stringify({ found: false });
  }
  if (params.action === "reveal") {
    app.reveal(track);
    app.activate();
  } else {
    app.play(track);
  }
  return JSON.stringify({ found: true });
}
`;

function mapJxaError(err: unknown): Error {
  const e = err as { stderr?: string; message?: string };
  const combined = `${e.message ?? ""} ${e.stderr ?? ""}`;
  if (
    combined.includes("-1743") ||
    combined.toLowerCase().includes("not authorized to send apple events")
  ) {
    return new AppleMusicBridgeError(
      APPLE_MUSIC_PERMISSION_DENIED,
      "Raga needs macOS Automation permission to read Apple Music playlists. Enable Music under System Settings > Privacy & Security > Automation.",
    );
  }
  return err instanceof Error ? err : new Error(String(err));
}

export interface AppleMusicBridgeOptions {
  execFile?: ExecFileLike;
  platform?: NodeJS.Platform;
}

export class AppleMusicBridge {
  private readonly execFile: ExecFileLike;
  private readonly platform: NodeJS.Platform;

  constructor(options: AppleMusicBridgeOptions = {}) {
    this.execFile = options.execFile ?? defaultExecFile;
    this.platform = options.platform ?? process.platform;
  }

  /**
   * Zero-launch check: verifies Music.app is already running via `/usr/bin/pgrep -x Music`
   * without ever invoking `osascript` or triggering a macOS Automation prompt.
   */
  async isMusicAppRunning(): Promise<boolean> {
    if (this.platform !== "darwin") {
      return false;
    }
    try {
      await this.execFile("/usr/bin/pgrep", ["-x", "Music"], { timeout: 3_000 });
      return true;
    } catch {
      return false;
    }
  }

  private async runJxaJson<T>(script: string, payload?: Record<string, unknown>): Promise<T> {
    if (this.platform !== "darwin") {
      throw new AppleMusicBridgeError(
        "APPLE_MUSIC_UNSUPPORTED_PLATFORM",
        "Apple Music integration is only available on macOS.",
      );
    }
    const args = ["-l", "JavaScript", "-e", script];
    if (payload !== undefined) {
      args.push("--", JSON.stringify(payload));
    }
    try {
      const { stdout } = await this.execFile("/usr/bin/osascript", args, {
        timeout: JXA_TIMEOUT_MS,
        maxBuffer: JXA_MAX_BUFFER_BYTES,
      });
      return JSON.parse(stdout.trim()) as T;
    } catch (err) {
      throw mapJxaError(err);
    }
  }

  async listPlaylists(): Promise<AppleMusicPlaylistInfo[]> {
    return this.runJxaJson<AppleMusicPlaylistInfo[]>(LIST_PLAYLISTS_SCRIPT);
  }

  async fetchPlaylistTracks(source: {
    externalId: string | null;
    name: string;
  }): Promise<FetchPlaylistTracksResult> {
    return this.runJxaJson<FetchPlaylistTracksResult>(FETCH_PLAYLIST_TRACKS_SCRIPT, {
      externalId: source.externalId,
      name: source.name,
    });
  }

  async playTrack(persistentId: string, playlistHint?: string | null): Promise<boolean> {
    const res = await this.runJxaJson<{ found: boolean }>(PLAY_OR_REVEAL_SCRIPT, {
      persistentId,
      playlistHint: playlistHint ?? null,
      action: "play",
    });
    return res.found;
  }

  async revealTrack(persistentId: string, playlistHint?: string | null): Promise<boolean> {
    const res = await this.runJxaJson<{ found: boolean }>(PLAY_OR_REVEAL_SCRIPT, {
      persistentId,
      playlistHint: playlistHint ?? null,
      action: "reveal",
    });
    return res.found;
  }
}
