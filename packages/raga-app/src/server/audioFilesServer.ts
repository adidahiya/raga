import { once } from "node:events";
import { createReadStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { env } from "node:process";

import { AudioFileConverter } from "@adahiya/raga-lib";
import {
  AudioFilesServerRoutes as ServerRoutes,
  type AudioFilesServerStartedEventPayload,
} from "@adahiya/raga-types";
import { App, type Request, type Response } from "@tinyhttp/app";
import { Client as Discogs } from "disconnect";
import { call, type Operation, run } from "effection";
import sirv from "sirv";

import { withTimeout } from "../common/asyncUtils";
import { DEFAULT_AUDIO_FILES_SERVER_PORT } from "../common/constants";
import { ServerErrors } from "../common/errorMessages";
import { type ResolvedTrackArtwork, resolveOrExtractTrackArtwork } from "./artwork/artworkPipeline";
import type { CloudAudioCache } from "./cloud/cloudAudioCache";
import type { CloudSyncClient } from "./cloud/cloudSyncClient";
import ffmpeg from "./common/ffmpeg";
import { log } from "./common/serverLogger";
import type { NativeLibraryStore } from "./db/libraryStore";
import { getConvertToMP3RequestHandler } from "./handlers/convertToMP3Handler";
import { getDiscogsGenresRequestHandler } from "./handlers/discogsGenresHandler";
import type { VolumeStatusMonitor } from "./volumeStatus";

const DISCOGS_USER_AGENT = "Raga/0.5.1 +https://github.com/adidahiya/raga";
const ARTWORK_HASH_REGEX = /^[a-f0-9]{32}$/;
const CONVERTED_TRACK_ID_REGEX = /^\d+$/;
const ALLOWED_CORS_ORIGINS = new Set([
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "file://",
  "null",
]);

let audioFilesServer: AudioFilesServer | undefined;

export interface AudioFilesServerOptions {
  /** Legacy optional static root folder; no longer required for startup or /ping. */
  audioFilesRootFolder?: string;
  /** Native SQLite store for GET /audio/:trackId */
  store?: NativeLibraryStore;
  /** Runtime volume status monitor for 409 Conflict responses when external volumes are offline */
  volumeStatus?: VolumeStatusMonitor;
  /** Directory containing `thumb/` and `full/` WebP artwork caches */
  artworkDir?: string;
  /** Optional port override (pass 0 in tests for an ephemeral port) */
  port?: number;
  /** Optional converter override for deterministic tests */
  converter?: AudioFileConverter;
  /** Override temporary output folder for converted MP3s (useful for test isolation). */
  temporaryOutputDir?: string;
  /** Optional MP3 transcode callback keyed by `${trackId}-${fileMtimeMs}` */
  transcodeToMp3?: (options: { inputFilepath: string; cacheKey: string }) => Promise<string>;
  /** Optional versioned LRU cache for SSD-less cloud audio fallback playback */
  cloudAudioCache?: CloudAudioCache;
  /** Optional factory returning the active CloudSyncClient when Cloud Sync is configured */
  getCloudSyncClient?: () => CloudSyncClient | null;
  onReady?: (startedInfo: AudioFilesServerStartedEventPayload) => void;
  onError?: (error: Error) => void;
}

export interface AudioFilesServer {
  /** @internal */
  _app: App;
  converter: AudioFileConverter;
  port: number;
  stop: () => Promise<void>;
}

function getAudioContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".mp3":
      return "audio/mpeg";
    case ".wav":
      return "audio/wav";
    case ".flac":
      return "audio/flac";
    case ".aif":
    case ".aiff":
      return "audio/aiff";
    case ".m4a":
      return "audio/mp4";
    case ".aac":
      return "audio/aac";
    case ".ogg":
      return "audio/ogg";
    default:
      return "application/octet-stream";
  }
}

function streamFileWithRange(req: Request, res: Response, filePath: string, contentType: string) {
  const stats = statSync(filePath);
  const fileSize = stats.size;
  const rangeHeader = req.headers.range;

  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Type", contentType);

  if (typeof rangeHeader === "string" && rangeHeader.startsWith("bytes=")) {
    const [rawStart, rawEnd] = rangeHeader.replace(/^bytes=/, "").split("-");
    let start: number;
    let end: number;

    if (rawStart.length === 0) {
      // RFC 9110 suffix range: bytes=-N (last N bytes)
      const suffixLength = Number.parseInt(rawEnd, 10);
      if (Number.isNaN(suffixLength) || suffixLength <= 0 || fileSize === 0) {
        res.setHeader("Content-Range", `bytes */${String(fileSize)}`);
        res.status(416).end();
        return;
      }
      start = Math.max(0, fileSize - suffixLength);
      end = fileSize - 1;
    } else {
      start = Number.parseInt(rawStart, 10);
      const parsedEnd = rawEnd.length > 0 ? Number.parseInt(rawEnd, 10) : fileSize - 1;
      // RFC 9110: clamp end to fileSize - 1 if it exceeds EOF
      end = Math.min(parsedEnd, fileSize - 1);
    }

    if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= fileSize || start > end) {
      res.setHeader("Content-Range", `bytes */${String(fileSize)}`);
      res.status(416).end();
      return;
    }

    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader("Content-Range", `bytes ${String(start)}-${String(end)}/${String(fileSize)}`);
    res.setHeader("Content-Length", String(chunkSize));
    const stream = createReadStream(filePath, { start, end });
    res.on("close", () => {
      stream.destroy();
    });
    stream.pipe(res);
    return;
  }

  res.status(200);
  res.setHeader("Content-Length", String(fileSize));
  const stream = createReadStream(filePath);
  res.on("close", () => {
    stream.destroy();
  });
  stream.pipe(res);
}

/**
 * Gracefully starts the audio files server unconditionally (no root folder required).
 */
export function* startAudioFilesServer(
  options: AudioFilesServerOptions = {},
): Operation<AudioFilesServer | undefined> {
  if (audioFilesServer !== undefined && options.port === undefined) {
    log.info(`Audio files server is already running`);
    options.onReady?.({
      audioConverterTemporaryFolder: audioFilesServer.converter.temporaryOutputDir,
    });
    return audioFilesServer;
  }

  try {
    const newAudioFilesServer = yield* createAudioFileConverterAndInitServer(options);
    if (options.port === undefined) {
      audioFilesServer = newAudioFilesServer;
    }
    return newAudioFilesServer;
  } catch (e) {
    options.onError?.(e as Error);
    log.error((e as Error).message);
    return undefined;
  }
}

/** @throws */
function* createAudioFileConverterAndInitServer(
  options: AudioFilesServerOptions,
): Operation<AudioFilesServer> {
  log.debug(`Initializing always-on audio files server...`);
  const converter =
    options.converter ??
    new AudioFileConverter({
      ffmpeg,
      temporaryOutputDir: options.temporaryOutputDir,
    });
  const discogs =
    process.env.DISCOGS_CONSUMER_KEY && process.env.DISCOGS_CONSUMER_SECRET
      ? new Discogs(DISCOGS_USER_AGENT, {
          consumerKey: process.env.DISCOGS_CONSUMER_KEY,
          consumerSecret: process.env.DISCOGS_CONSUMER_SECRET,
        })
      : null;
  const app = initServerApp(converter, discogs, options);

  const requestedPort = options.port ?? DEFAULT_AUDIO_FILES_SERVER_PORT;
  const httpServer = yield* waitForHTTPServerToStart(app, requestedPort);
  const address = httpServer.address() as AddressInfo | null;
  const boundPort = address?.port ?? requestedPort;

  const newAudioFilesServer: AudioFilesServer = {
    _app: app,
    converter,
    port: boundPort,
    stop: () =>
      new Promise<void>((resolve, reject) => {
        httpServer.closeAllConnections();
        httpServer.close((err) => {
          if (audioFilesServer === newAudioFilesServer) {
            audioFilesServer = undefined;
          }
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      }),
  };

  options.onReady?.({
    audioConverterTemporaryFolder: newAudioFilesServer.converter.temporaryOutputDir,
  });

  return newAudioFilesServer;
}

function initServerApp(
  converter: AudioFileConverter,
  discogs: Discogs | null,
  options: AudioFilesServerOptions,
): App {
  const app = new App();
  const inFlightTranscodes = new Map<string, Promise<string>>();
  const inFlightCloudDownloads = new Map<string, Promise<string>>();

  function tryServeFromCloudFallback(
    req: Request,
    res: Response,
    persistentId: string,
    fallbackStatus: number,
    fallbackMessage: string,
  ): boolean {
    if (options.store === undefined || options.cloudAudioCache === undefined) {
      return false;
    }
    const audioState = options.store.cloudSync.getAudioState(persistentId);
    if (audioState?.status !== "synced" || audioState.audio_version === null) {
      return false;
    }

    const audioVersion = audioState.audio_version;
    const cachedPath = options.cloudAudioCache.get(persistentId, audioVersion);
    if (cachedPath !== null) {
      res.setHeader("X-Raga-Audio-Source", "cloud-cache");
      streamFileWithRange(req, res, cachedPath, "audio/mp4");
      return true;
    }

    const client = options.getCloudSyncClient?.() ?? null;
    if (client === null) {
      return false;
    }

    const cacheKey = `${persistentId}-${audioVersion}`;
    const cache = options.cloudAudioCache;
    let pending = inFlightCloudDownloads.get(cacheKey);
    if (pending === undefined) {
      pending = client
        .fetchAudio(persistentId, audioVersion)
        .then(async (upstream) => {
          if (!upstream.ok) {
            throw new Error(`Cloud R2 fetch failed with status ${String(upstream.status)}`);
          }
          const bytes = new Uint8Array(await upstream.arrayBuffer());
          return cache.put(persistentId, audioVersion, bytes);
        })
        .finally(() => {
          inFlightCloudDownloads.delete(cacheKey);
        });
      inFlightCloudDownloads.set(cacheKey, pending);
    }

    void pending
      .then((downloadedPath) => {
        res.setHeader("X-Raga-Audio-Source", "cloud-r2");
        streamFileWithRange(req, res, downloadedPath, "audio/mp4");
      })
      .catch((err: unknown) => {
        log.warn(
          `Cloud audio fallback failed for ${persistentId}: ${err instanceof Error ? err.message : String(err)}`,
        );
        res.status(fallbackStatus).send(fallbackMessage);
      });

    return true;
  }
  const inFlightArtwork = new Map<string, Promise<ResolvedTrackArtwork | null>>();
  const noArtworkKeys = new Set<string>();

  // Restrict CORS to Raga's local renderer origins (Vite dev server & Electron file:// app origin)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (
      typeof origin === "string" &&
      (ALLOWED_CORS_ORIGINS.has(origin) || origin.startsWith("file://"))
    ) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Range, Content-Type");
      res.setHeader(
        "Access-Control-Expose-Headers",
        "Content-Range, Accept-Ranges, Content-Length",
      );
    }
    next();
  });

  function handlePingRequest(_req: Request, res: Response) {
    res.status(200).send("pong");
  }

  function handleGetAudioByTrackId(req: Request, res: Response) {
    if (options.store === undefined) {
      res.status(503).send("Library store not initialized");
      return;
    }

    const trackId = Number.parseInt(req.params.trackId, 10);
    if (Number.isNaN(trackId)) {
      res.status(400).send("Invalid track ID");
      return;
    }

    const track = options.store.getTrackRowById(trackId);
    if (track === undefined || track.excluded === 1 || track.file_status === "missing") {
      res.status(404).send("Track not found or missing");
      return;
    }

    if (
      options.volumeStatus !== undefined &&
      !options.volumeStatus.isVolumeOnline(track.volume_path)
    ) {
      if (
        tryServeFromCloudFallback(
          req,
          res,
          track.persistent_id,
          409,
          `Volume offline: ${track.volume_path}`,
        )
      ) {
        return;
      }
      res.status(409).send(`Volume offline: ${track.volume_path}`);
      return;
    }

    if (!existsSync(track.location)) {
      if (
        tryServeFromCloudFallback(
          req,
          res,
          track.persistent_id,
          404,
          "Audio file not found on disk",
        )
      ) {
        return;
      }
      res.status(404).send("Audio file not found on disk");
      return;
    }

    const asFormat = typeof req.query.as === "string" ? req.query.as.toLowerCase() : undefined;
    if (asFormat === "mp3" && track.format !== "mp3") {
      const mtimeKey = track.file_mtime_ms ?? 0;
      const cacheKey = `${String(track.id)}-${String(mtimeKey)}`;
      const onDemandDir = path.join(converter.temporaryOutputDir, "on-demand");
      const cachedOutputPath = path.join(onDemandDir, `${cacheKey}.mp3`);
      if (existsSync(cachedOutputPath)) {
        streamFileWithRange(req, res, cachedOutputPath, "audio/mpeg");
        return;
      }

      const transcode =
        options.transcodeToMp3 ??
        (async ({ inputFilepath, cacheKey: key }: { inputFilepath: string; cacheKey: string }) => {
          mkdirSync(onDemandDir, { recursive: true });
          const outputPath = path.join(onDemandDir, `${key}.mp3`);
          if (existsSync(outputPath)) {
            return outputPath;
          }
          const tempPath = path.join(
            onDemandDir,
            `${key}.${String(process.pid)}.${String(Date.now())}.tmp.mp3`,
          );
          return new Promise<string>((resolve, reject) => {
            ffmpeg(inputFilepath)
              .audioCodec("libmp3lame")
              .format("mp3")
              .output(tempPath)
              .on("end", () => {
                try {
                  renameSync(tempPath, outputPath);
                  resolve(outputPath);
                } catch (renameErr) {
                  reject(renameErr instanceof Error ? renameErr : new Error(String(renameErr)));
                }
              })
              .on("error", (err: Error) => {
                try {
                  if (existsSync(tempPath)) {
                    unlinkSync(tempPath);
                  }
                } catch {
                  // Ignore cleanup errors
                }
                reject(err);
              })
              .run();
          });
        });

      let pending = inFlightTranscodes.get(cacheKey);
      if (pending === undefined) {
        pending = transcode({ inputFilepath: track.location, cacheKey }).finally(() => {
          inFlightTranscodes.delete(cacheKey);
        });
        inFlightTranscodes.set(cacheKey, pending);
      }

      void pending
        .then((convertedPath) => {
          streamFileWithRange(req, res, convertedPath, "audio/mpeg");
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          res.status(500).send(`Failed to convert track to MP3: ${message}`);
        });
      return;
    }

    streamFileWithRange(req, res, track.location, getAudioContentType(track.location));
  }

  function handleGetArtworkByHash(req: Request, res: Response) {
    const hash = req.params.hash;
    if (!ARTWORK_HASH_REGEX.test(hash)) {
      res.status(400).send("Invalid artwork hash");
      return;
    }

    if (options.artworkDir === undefined) {
      res.status(404).send("Artwork cache not configured");
      return;
    }

    const size = req.query.size === "full" ? "full" : "thumb";
    const artworkPath = path.join(options.artworkDir, size, `${hash}.webp`);
    if (!existsSync(artworkPath)) {
      res.status(404).send("Artwork not found");
      return;
    }

    res.setHeader("Content-Type", "image/webp");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.status(200);
    createReadStream(artworkPath).pipe(res);
  }

  function handleGetArtworkByTrackId(req: Request, res: Response) {
    if (options.store === undefined || options.artworkDir === undefined) {
      res.status(404).send("Artwork cache not configured");
      return;
    }

    const trackId = Number.parseInt(req.params.trackId, 10);
    if (Number.isNaN(trackId)) {
      res.status(400).send("Invalid track ID");
      return;
    }

    const track = options.store.getTrackRowById(trackId);
    if (track === undefined || track.excluded === 1) {
      res.status(404).send("Track not found");
      return;
    }

    const size = req.query.size === "full" ? "full" : "thumb";
    const negativeKey = `${String(trackId)}:${String(track.file_mtime_ms ?? 0)}`;
    if (track.artwork_hash === null && noArtworkKeys.has(negativeKey)) {
      res.status(404).send("Artwork not found");
      return;
    }

    // Deduplicate concurrent thumb/full requests for the same trackId so
    // cacheArtworkVariants (which writes both variants) never races itself.
    const store = options.store;
    const artworkDir = options.artworkDir;
    const inflightKey = String(trackId);
    let pending = inFlightArtwork.get(inflightKey);
    const joinedExisting = pending !== undefined;
    if (pending === undefined) {
      pending = resolveOrExtractTrackArtwork(store, options.volumeStatus, {
        trackId,
        artworkDir,
        size,
      }).finally(() => {
        inFlightArtwork.delete(inflightKey);
      });
      inFlightArtwork.set(inflightKey, pending);
    }

    const resolvedPromise = joinedExisting
      ? pending.then(() =>
          resolveOrExtractTrackArtwork(store, options.volumeStatus, {
            trackId,
            artworkDir,
            size,
          }),
        )
      : pending;

    void resolvedPromise
      .then((resolved) => {
        if (resolved === null) {
          if (
            options.volumeStatus === undefined ||
            options.volumeStatus.isVolumeOnline(track.volume_path)
          ) {
            noArtworkKeys.add(negativeKey);
          }
          res.status(404).send("Artwork not found");
          return;
        }
        if (resolved.kind === "cached") {
          const stream = createReadStream(resolved.filePath);
          stream.on("error", () => {
            if (!res.headersSent) {
              res.status(404).send("Artwork not found");
            } else {
              res.destroy();
            }
          });
          res.setHeader("Content-Type", resolved.contentType);
          res.setHeader("Cache-Control", "public, max-age=3600");
          res.status(200);
          stream.pipe(res);
        } else {
          res.setHeader("Content-Type", resolved.contentType);
          res.setHeader("Cache-Control", "public, max-age=3600");
          res.status(200).send(resolved.bytes);
        }
      })
      .catch(() => {
        if (!res.headersSent) {
          res.status(404).send("Artwork not found");
        }
      });
  }

  function handleGetConvertedMP3ByTrackId(req: Request, res: Response) {
    const trackId = req.params.trackId;
    if (!CONVERTED_TRACK_ID_REGEX.test(trackId)) {
      res.status(400).send("Invalid track ID");
      return;
    }
    const convertedPath = converter.getAllConvertedMP3s()[trackId] as string | undefined;
    if (convertedPath === undefined) {
      res.status(404).send(ServerErrors.CONVERTED_AUDIO_FILE_NOT_FOUND);
      return;
    }
    const allowedDir = path.resolve(converter.temporaryOutputDir);
    const resolved = path.resolve(convertedPath);
    if (!resolved.startsWith(`${allowedDir}${path.sep}`) || !existsSync(resolved)) {
      res.status(404).send(ServerErrors.CONVERTED_AUDIO_FILE_NOT_FOUND);
      return;
    }
    streamFileWithRange(req, res, resolved, "audio/mpeg");
  }

  function handleGetAllConvertedMP3s(_req: Request, res: Response) {
    res.status(200).json(converter.getAllConvertedMP3s());
  }

  app
    .get(ServerRoutes.GET_PING, handlePingRequest)
    .get("/audio/:trackId", handleGetAudioByTrackId)
    .get("/artwork/:hash", handleGetArtworkByHash)
    .get("/track-artwork/:trackId", handleGetArtworkByTrackId)
    .get("/converted/:trackId", handleGetConvertedMP3ByTrackId)
    .get(ServerRoutes.GET_ALL_CONVERTED_MP3S, handleGetAllConvertedMP3s)
    .post(ServerRoutes.POST_CONVERT_TO_MP3, getConvertToMP3RequestHandler(converter))
    .get(ServerRoutes.GET_DISCOGS_GENRES, getDiscogsGenresRequestHandler(discogs));

  if (options.audioFilesRootFolder !== undefined && existsSync(options.audioFilesRootFolder)) {
    app.use(
      sirv(options.audioFilesRootFolder, {
        dev: env.NODE_ENV === "development",
      }),
    );
  }

  return app;
}

/** @throws */
function* waitForHTTPServerToStart(app: App, port: number, timeoutMs = 2_000): Operation<Server> {
  return yield* withTimeout(
    run(function* () {
      const newServer = app.listen(port);
      yield* call(() => once(newServer, "listening"));
      return newServer;
    }),
    timeoutMs,
    `Audio files server failed to start after ${timeoutMs.toString()}ms`,
  );
}
