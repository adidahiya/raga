// See the Electron documentation for details on how to use preload scripts:
// https://www.electronjs.org/docs/latest/tutorial/process-model#preload-scripts

import {
  ClientEventChannel,
  type MainInvokeChannel,
  type RpcResponseEnvelope,
  ServerEventChannel,
} from "@adahiya/raga-types";
import { blueBright } from "ansis";
import { contextBridge, ipcRenderer, type IpcRendererEvent, webUtils } from "electron";
import { platform } from "os";

import { createScopedLogger } from "./common/logUtils";
import { createCorrelatedRpcClient } from "./common/rpcClient";
import { type ContextBridgeApi } from "./contextBridgeApi";

const log = createScopedLogger("contextBridge", blueBright);

const rpcClient = createCorrelatedRpcClient({
  isReady: () => contextBridgeApi.isReady,
  sendRpcRequest: (envelope) => {
    ipcRenderer.send(ClientEventChannel.RPC_REQUEST, envelope);
  },
  pingServer: () => {
    ipcRenderer.send(ClientEventChannel.APP_SERVER_PING);
  },
});

const contextBridgeApi: ContextBridgeApi = {
  platform: platform(),

  versions: process.versions,

  isReady: false,

  queue: [],

  request: (channel, payload, options) => rpcClient.request(channel, payload, options),

  invokeMain: <TRes = unknown>(channel: MainInvokeChannel, payload?: unknown) =>
    ipcRenderer.invoke(channel, payload) as Promise<TRes>,

  send: <T extends object>(channel: ClientEventChannel, data?: T) => {
    if (contextBridgeApi.isReady) {
      log.debug(`sending '${channel}' event`);
      ipcRenderer.send(channel, data);
    } else {
      log.debug(`queueing '${channel}' event`);
      contextBridgeApi.queue.push([channel, data]);
      // in case we have reloaded the page, send a ping to the server to make sure it's still listening
      ipcRenderer.send(ClientEventChannel.APP_SERVER_PING);
    }
  },

  handle: <T extends object>(
    channel: ServerEventChannel,
    callback: (event: IpcRendererEvent, data?: T) => void,
  ) => {
    log.debug(`attaching '${channel}' event handler`);
    return ipcRenderer.on(channel, callback);
  },

  handleOnce: <T extends object>(channel: ServerEventChannel, callback: (data: T) => void) => {
    log.debug(`attaching one-time '${channel}' event handler`);
    return ipcRenderer.once(channel, (_event: IpcRendererEvent, data: T) => {
      callback(data);
    });
  },

  waitForResponse:
    <T extends object>(channel: ServerEventChannel, timeoutMs = 0, requestId?: string) =>
    () => {
      log.debug(`waiting for '${channel}' event with timeout ${timeoutMs.toString()}ms`);
      return new Promise<T | undefined>((resolve, reject) => {
        const timeout = setTimeout(() => {
          contextBridgeApi.removeHandler(channel, handleResponse);
          reject(new Error(`timed out waiting for ${channel} response`));
        }, timeoutMs);
        const handleResponse = (_event: IpcRendererEvent, data?: T) => {
          if (
            requestId !== undefined &&
            (data === undefined || !("requestId" in data) || data.requestId !== requestId)
          ) {
            return;
          }
          clearTimeout(timeout);
          contextBridgeApi.removeHandler(channel, handleResponse);
          resolve(data);
        };
        contextBridgeApi.handle<T>(channel, handleResponse);
      });
    },

  removeHandler: <T extends object>(
    channel: ServerEventChannel,
    callback: (event: IpcRendererEvent, data?: T) => void,
  ) => {
    log.debug(`removing '${channel}' event handler`);
    return ipcRenderer.removeListener(channel, callback);
  },

  getFilePath: (file: File) => {
    // Electron previously used to add a `path` property automatically to File objects in the client
    // but it no longer does so, so we need to expose a function to do it.
    // See https://www.electronjs.org/docs/latest/api/web-utils
    return webUtils.getPathForFile(file);
  },
};

ipcRenderer.on(ServerEventChannel.RPC_RESPONSE, (_event, envelope: RpcResponseEnvelope) => {
  rpcClient.handleResponse(envelope);
});

contextBridgeApi.handleOnce(ServerEventChannel.APP_SERVER_READY, () => {
  log.debug("app server ready");
  contextBridgeApi.isReady = true;
  rpcClient.flushQueuedRequests();
  contextBridgeApi.queue.forEach(([channel, data]) => {
    log.debug(`sending queued '${channel}' event`);
    ipcRenderer.send(channel, data);
  });
  contextBridgeApi.queue = [];
});

contextBridge.exposeInMainWorld("api", contextBridgeApi);
