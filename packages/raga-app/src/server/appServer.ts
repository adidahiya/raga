import { writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  convertSwinsianToItunesXmlLibrary,
  loadSwinsianLibrary,
  serializeLibraryPlist,
} from "@adahiya/raga-lib";
import {
  type AudioFilesServerStartOptions,
  ClientEventChannel,
  type ClientEventPayloadMap,
  type ClientMessageEvent,
  type LoadedSwinsianLibraryEventPayload,
  type LoadSwinsianLibraryOptions,
  type RpcRequestEnvelope,
  ServerEventChannel,
  type ServerEventPayloadMap,
  type SwinsianLibraryPlist,
  type WriteAudioFileTagCompleteEventPayload,
  type WriteAudioFileTagOptions,
  type WriteModifiedLibraryOptions,
} from "@adahiya/raga-types";
import { type Operation, run } from "effection";
import { serializeError } from "serialize-error";

import { INTERNAL_CLOUD_TOKEN_UPDATED } from "../common/cloudTokenStore";
import { type AudioFilesServer, startAudioFilesServer } from "./audioFilesServer";
import { CloudAudioCache } from "./cloud/cloudAudioCache";
import { uploadPendingCloudMedia } from "./cloud/cloudAudioUploader";
import { CloudSyncController } from "./cloud/cloudSyncController";
import { log } from "./common/serverLogger";
import { verifyNodeSqliteBoot } from "./db/adapter";
import { NativeLibraryStore } from "./db/libraryStore";
import { computeLibraryMetadata } from "./libraryMeta/computeLibraryMetadata";
import { UtilityRpcRouter } from "./rpcRouter";
import { flushDirtyTagsForVolumes } from "./tags/tagService";
import { VolumeStatusMonitor } from "./volumeStatus";
import { AppleMusicBridge } from "./wantlist/appleMusicBridge";
import { emitPostLibraryChangeCandidates } from "./wantlist/postReconcileHook";
import { WantlistSyncScheduler } from "./wantlist/wantlistSyncScheduler";
import { WantlistSyncService } from "./wantlist/wantlistSyncService";
import { WatcherManager } from "./watcher/watcherManager";
import { writeAudioFileTag } from "./writeAudioFileTag";

let library: SwinsianLibraryPlist | undefined;
let libraryStore: NativeLibraryStore | undefined;
let volumeStatusMonitor: VolumeStatusMonitor | undefined;
let watcherManager: WatcherManager | undefined;
let wantlistSyncScheduler: WantlistSyncScheduler | undefined;
let cloudSyncController: CloudSyncController | undefined;
let rpcRouter: UtilityRpcRouter | undefined;

function resolveUserDataDir(): string {
  return process.env.RAGA_USER_DATA_DIR ?? path.join(os.homedir(), ".raga-app");
}

const CLOUD_SYNC_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes per Spec §6

let cloudSyncIntervalTimer: ReturnType<typeof setInterval> | undefined;

function triggerBackgroundCloudSyncIfConfigured(): void {
  if (cloudSyncController === undefined) {
    return;
  }
  const status = cloudSyncController.getStatus();
  if (!status.enabled || cloudSyncController.createClient() === null) {
    return;
  }
  void cloudSyncController.syncNow().catch((err: unknown) => {
    log.warn(`Background cloud sync failed: ${(err as Error).message}`);
  });
}

export function initAppServer() {
  const sqliteVersion = verifyNodeSqliteBoot();
  log.info(`node:sqlite boot smoke passed (SQLite ${sqliteVersion})`);

  const userDataDir = resolveUserDataDir();
  const dbPath = path.join(userDataDir, "raga.db");
  const artworkDir = path.join(userDataDir, "artwork");

  libraryStore = new NativeLibraryStore({ dbPath });
  volumeStatusMonitor = new VolumeStatusMonitor({
    store: libraryStore,
    onStatusChanged: (volumeStatusByPath, transitionedOnline) => {
      process.parentPort.postMessage({
        channel: ServerEventChannel.VOLUME_STATUS_CHANGED,
        data: { volumeStatusByPath },
      });
      watcherManager?.syncAllWatchers();
      rpcRouter?.emitWatchedFoldersStatus();
      if (
        transitionedOnline.length > 0 &&
        libraryStore !== undefined &&
        volumeStatusMonitor !== undefined
      ) {
        void flushDirtyTagsForVolumes(libraryStore, volumeStatusMonitor, transitionedOnline, {
          onTrackCommitted: (trackId) => {
            rpcRouter?.emitTracksUpserted([trackId]);
          },
        }).then(() => {
          void watcherManager?.enqueueReconcileForVolumes(transitionedOnline);
          triggerBackgroundCloudSyncIfConfigured();
        });
      }
    },
  });
  volumeStatusMonitor.start();

  watcherManager = new WatcherManager({
    store: libraryStore,
    volumeStatus: volumeStatusMonitor,
    artworkDir,
    onTrackCommitted: (trackId) => {
      rpcRouter?.emitTracksUpserted([trackId]);
    },
    onProgress: (progress) => {
      process.parentPort.postMessage({
        channel: ServerEventChannel.WATCHER_SCAN_PROGRESS,
        data: progress,
      });
    },
    onReconcileComplete: () => {
      if (libraryStore !== undefined) {
        emitPostLibraryChangeCandidates(libraryStore, (channel, data) => {
          process.parentPort.postMessage({ channel, data });
        });
      }
      triggerBackgroundCloudSyncIfConfigured();
    },
  });
  watcherManager.syncAllWatchers();

  const emitPush = <C extends ServerEventChannel>(channel: C, data: ServerEventPayloadMap[C]) => {
    process.parentPort.postMessage({ channel, data });
  };

  const wantlistSyncService = new WantlistSyncService({
    store: libraryStore,
    bridge: new AppleMusicBridge(),
    emitPush,
  });
  wantlistSyncScheduler = new WantlistSyncScheduler(wantlistSyncService);
  wantlistSyncScheduler.start();

  cloudSyncController = new CloudSyncController({
    store: libraryStore,
    emitPush,
    onAfterMetadataSync: async (client, signal) => {
      if (libraryStore === undefined || volumeStatusMonitor === undefined) {
        return;
      }
      await uploadPendingCloudMedia({
        store: libraryStore,
        volumeStatus: volumeStatusMonitor,
        client,
        artworkDir,
        onProgress: () => {
          cloudSyncController?.emitStatus();
        },
        signal,
      });
    },
  });

  // Periodic 5-minute background cloud sync timer (Spec §6)
  cloudSyncIntervalTimer = setInterval(() => {
    triggerBackgroundCloudSyncIfConfigured();
  }, CLOUD_SYNC_INTERVAL_MS);
  cloudSyncIntervalTimer.unref();

  const stopCloudSyncTimer = () => {
    if (cloudSyncIntervalTimer !== undefined) {
      clearInterval(cloudSyncIntervalTimer);
      cloudSyncIntervalTimer = undefined;
    }
  };
  process.once("beforeExit", stopCloudSyncTimer);
  process.once("SIGINT", stopCloudSyncTimer);
  process.once("SIGTERM", stopCloudSyncTimer);

  const cloudAudioCache = new CloudAudioCache({
    cacheDir: path.join(userDataDir, "cloud-audio-cache"),
  });

  rpcRouter = new UtilityRpcRouter({
    store: libraryStore,
    volumeStatus: volumeStatusMonitor,
    artworkDir,
    watcherManager,
    wantlistSyncService,
    wantlistSyncScheduler,
    cloudSyncController,
    emitPush,
  });

  // Start always-on audio & artwork HTTP server unconditionally at utility process boot
  void run(function* () {
    yield* handleAudioFilesServerStart({
      store: libraryStore,
      volumeStatus: volumeStatusMonitor,
      artworkDir,
      cloudAudioCache,
      getCloudSyncClient: () => cloudSyncController?.createClient() ?? null,
    });
  });

  // N.B. this event handler must be a regular function, not an Operation, to ensure that it is run
  // and not simply defined as a generator function
  process.parentPort.on("message", function ({ data: event }: ClientMessageEvent) {
    if ((event.channel as string) === INTERNAL_CLOUD_TOKEN_UPDATED) {
      const payload = event.data as { token?: string | null } | undefined;
      cloudSyncController?.setApiToken(payload?.token ?? null);
      if (typeof payload?.token === "string" && payload.token.trim().length > 0) {
        triggerBackgroundCloudSyncIfConfigured();
      }
      return;
    }

    log.debug(`received '${event.channel}' event`);

    // HACKHACK: need to figure out the right syntax to get conditional inferred types working for event payloads
    switch (event.channel) {
      case ClientEventChannel.APP_SERVER_PING:
        process.parentPort.postMessage({ channel: ServerEventChannel.APP_SERVER_READY });
        break;
      case ClientEventChannel.RPC_REQUEST: {
        const envelope = event.data as RpcRequestEnvelope;
        if (rpcRouter !== undefined) {
          void rpcRouter.handleEnvelope(envelope).then((response) => {
            process.parentPort.postMessage({
              channel: ServerEventChannel.RPC_RESPONSE,
              data: response,
            });
          });
        }
        break;
      }
      case ClientEventChannel.LOAD_SWINSIAN_LIBRARY:
        handleLoadSwinsianLibrary(event.data as ClientEventPayloadMap[typeof event.channel]);
        break;
      case ClientEventChannel.WRITE_AUDIO_FILE_TAG:
        handleWriteAudioFileTag(event.data as ClientEventPayloadMap[typeof event.channel]);
        break;
      case ClientEventChannel.AUDIO_FILES_SERVER_START:
        void run(function* () {
          yield* handleAudioFilesServerStart({
            ...(event.data as AudioFilesServerStartOptions),
            store: libraryStore,
            volumeStatus: volumeStatusMonitor,
            artworkDir,
          });
        });
        break;
      case ClientEventChannel.AUDIO_FILES_SERVER_STOP:
        handleAudioFilesServerStop();
        break;
      case ClientEventChannel.WRITE_MODIFIED_LIBRARY:
        handleWriteModifiedLibrary(event.data as ClientEventPayloadMap[typeof event.channel]);
        break;
      default:
        break;
    }
  });
}

function handleLoadSwinsianLibrary({ filepath, reloadFromDisk }: LoadSwinsianLibraryOptions) {
  if (library === undefined || reloadFromDisk) {
    try {
      log.debug(`Loading Swinsian library from ${filepath}...`);
      library = loadSwinsianLibrary(filepath);
    } catch {
      log.error(`Could not load Swinsian library from ${filepath}`);
      return;
    }
  }

  process.parentPort.postMessage({
    channel: ServerEventChannel.LOADED_SWINSIAN_LIBRARY,
    data: {
      library,
      libraryMeta: computeLibraryMetadata(library),
      filepath,
    } satisfies LoadedSwinsianLibraryEventPayload,
  });
}

function handleWriteAudioFileTag(options: WriteAudioFileTagOptions) {
  const data: WriteAudioFileTagCompleteEventPayload = { requestId: options.requestId };
  try {
    writeAudioFileTag(options);
    log.debug(
      `Wrote ${options.tagName}: ${options.value?.toString() ?? "undefined"} tag to ${options.fileLocation}`,
    );
  } catch (err) {
    data.error = serializeError(err instanceof Error ? err : new Error(String(err)));
  }
  process.parentPort.postMessage({
    channel: ServerEventChannel.WRITE_AUDIO_FILE_TAG_COMPLETE,
    data,
  });
}

let audioFilesServer: AudioFilesServer | undefined;

function* handleAudioFilesServerStart(
  options: Parameters<typeof startAudioFilesServer>[0],
): Operation<void> {
  audioFilesServer = yield* startAudioFilesServer({
    ...options,
    onReady: (startedInfo) => {
      process.parentPort.postMessage({
        channel: ServerEventChannel.AUDIO_FILES_SERVER_STARTED,
        data: startedInfo,
      });
    },
    onError: (error) => {
      process.parentPort.postMessage({
        channel: ServerEventChannel.AUDIO_FILES_SERVER_ERROR,
        data: serializeError(error),
      });
    },
  });
}

function handleAudioFilesServerStop() {
  if (audioFilesServer === undefined) {
    log.error("Received request to stop audio files server, but it is not running");
    return;
  }

  const serverToStop = audioFilesServer;
  audioFilesServer = undefined;
  void serverToStop
    .stop()
    .catch((err: unknown) => {
      log.error(`Error stopping audio files server: ${(err as Error).message}`);
    })
    .finally(() => {
      process.parentPort.postMessage({
        channel: ServerEventChannel.AUDIO_FILES_SERVER_READY_FOR_RESTART,
      });
    });
}

/**
 * Writes the modified library to disk, both the Swinsian XML and Music.app XML formats.
 * The former is used when running this app again, and the latter is used when continuing a music management
 * workflow in Rekordbox.
 */
function handleWriteModifiedLibrary(options: WriteModifiedLibraryOptions) {
  options.library.Date = new Date();
  const serializedSwinsianLibrary = serializeLibraryPlist(options.library);
  const convertedLibrary = convertSwinsianToItunesXmlLibrary(
    options.library,
    options.selectedPlaylistIds,
  );
  const serializedMusicAppLibrary = serializeLibraryPlist(convertedLibrary);

  const swinsianLibraryOutputPath = options.inputFilepath;
  const modifiedLibraryOutputPath = options.outputFilepath;

  log.debug(`Overwriting Swinsian library at ${swinsianLibraryOutputPath}...`);
  log.debug(`Writing modified library to ${modifiedLibraryOutputPath}...`);

  writeFileSync(swinsianLibraryOutputPath, serializedSwinsianLibrary);
  writeFileSync(modifiedLibraryOutputPath, serializedMusicAppLibrary);

  process.parentPort.postMessage({
    channel: ServerEventChannel.WRITE_MODIFIED_LIBRARY_COMPLETE,
  });

  log.debug(`...done!`);
}
