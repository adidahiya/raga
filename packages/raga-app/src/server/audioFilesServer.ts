import { once } from "node:events";
import { createReadStream, existsSync, statSync } from "node:fs";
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
import ffmpeg from "./common/ffmpeg";
import { log } from "./common/serverLogger";
import type { NativeLibraryStore } from "./db/libraryStore";
import { getConvertToMP3RequestHandler } from "./handlers/convertToMP3Handler";
import { getDiscogsGenresRequestHandler } from "./handlers/discogsGenresHandler";
import type { VolumeStatusMonitor } from "./volumeStatus";

const DISCOGS_USER_AGENT = "Raga/0.5.1 +https://github.com/adidahiya/raga";
const ARTWORK_HASH_REGEX = /^[a-f0-9]{32}$/;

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
  /** Optional MP3 transcode callback keyed by `${trackId}-${fileMtimeMs}` */
  transcodeToMp3?: (options: { inputFilepath: string; cacheKey: string }) => Promise<string>;
  onReady?: (startedInfo: AudioFilesServerStartedEventPayload) => void;
  onError?: (error: Error) => void;
}

export interface AudioFilesServer {
  /** @internal */
  _app: App;
  converter: AudioFileConverter;
  port: number;
  stop: () => void;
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
    const start = rawStart.length > 0 ? Number.parseInt(rawStart, 10) : 0;
    const end = rawEnd.length > 0 ? Number.parseInt(rawEnd, 10) : fileSize - 1;

    if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || end >= fileSize || start > end) {
      res.setHeader("Content-Range", `bytes */${String(fileSize)}`);
      res.status(416).end();
      return;
    }

    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader("Content-Range", `bytes ${String(start)}-${String(end)}/${String(fileSize)}`);
    res.setHeader("Content-Length", String(chunkSize));
    createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.status(200);
  res.setHeader("Content-Length", String(fileSize));
  createReadStream(filePath).pipe(res);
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
  const converter = options.converter ?? new AudioFileConverter({ ffmpeg });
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
    stop: () => {
      httpServer.close();
      if (audioFilesServer === newAudioFilesServer) {
        audioFilesServer = undefined;
      }
    },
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

  // CORS for local web-app / renderer audio & artwork fetches
  app.use((_req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Range, Content-Type");
    res.setHeader("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length");
    next?.();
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
      res.status(409).send(`Volume offline: ${track.volume_path}`);
      return;
    }

    if (!existsSync(track.location)) {
      res.status(404).send("Audio file not found on disk");
      return;
    }

    const asFormat = typeof req.query.as === "string" ? req.query.as.toLowerCase() : undefined;
    if (asFormat === "mp3" && track.format !== "mp3") {
      const mtimeKey = track.file_mtime_ms ?? 0;
      const cacheKey = `${String(track.id)}-${String(mtimeKey)}`;
      const existingConverted = converter.getAllConvertedMP3s()[cacheKey] as string | undefined;
      if (existingConverted !== undefined && existsSync(existingConverted)) {
        streamFileWithRange(req, res, existingConverted, "audio/mpeg");
        return;
      }

      const transcode =
        options.transcodeToMp3 ??
        (async ({ inputFilepath, cacheKey: key }: { inputFilepath: string; cacheKey: string }) => {
          const outputPath = path.join(converter.temporaryOutputDir, `${key}.mp3`);
          if (existsSync(outputPath)) {
            return outputPath;
          }
          return new Promise<string>((resolve, reject) => {
            ffmpeg(inputFilepath)
              .audioCodec("libmp3lame")
              .format("mp3")
              .output(outputPath)
              .on("end", () => {
                resolve(outputPath);
              })
              .on("error", (err: Error) => {
                reject(err);
              })
              .run();
          });
        });

      void transcode({ inputFilepath: track.location, cacheKey })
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

  function handleGetConvertedMP3FileRequest(req: Request, res: Response) {
    const filepath = decodeURIComponent(req.params.filepath);
    if (!existsSync(filepath)) {
      res.status(404).send(ServerErrors.CONVERTED_AUDIO_FILE_NOT_FOUND);
      return;
    }
    res.status(200).sendFile(filepath);
  }

  function handleGetAllConvertedMP3s(_req: Request, res: Response) {
    res.status(200).json(converter.getAllConvertedMP3s());
  }

  app
    .get(ServerRoutes.GET_PING, handlePingRequest)
    .get("/audio/:trackId", handleGetAudioByTrackId)
    .get("/artwork/:hash", handleGetArtworkByHash)
    .get(`${ServerRoutes.GET_CONVERTED_MP3}/:filepath`, handleGetConvertedMP3FileRequest)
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
