import "dotenv/config";

import { join, resolve } from "node:path";
import { platform } from "node:process";

import {
  ClientEventChannel,
  isServerEventChannel,
  MainInvokeChannel,
  type OpenFileLocationOptions,
} from "@adahiya/raga-types";
import { cyan } from "ansis";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  safeStorage,
  screen,
  shell,
  type UtilityProcess,
  utilityProcess,
} from "electron";

import { CloudTokenStore, INTERNAL_CLOUD_TOKEN_UPDATED } from "./common/cloudTokenStore";
import { DEBUG } from "./common/constants";
import { createScopedLogger } from "./common/logUtils";
import { isAllowedExternalUrl } from "./server/wantlist/shellAllowlist";

// see https://www.electronforge.io/config/plugins/vite#hot-module-replacement-hmr
declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string;
declare const MAIN_WINDOW_VITE_NAME: string;

export const log = createScopedLogger("main", cyan);

let mainWindow: BrowserWindow | null = null;
let serverProcess: UtilityProcess | null = null;
let ipcHandlersRegistered = false;
let cloudTokenStore: CloudTokenStore | null = null;

function getCloudTokenStore(): CloudTokenStore {
  cloudTokenStore ??= new CloudTokenStore({
    userDataDir: app.getPath("userData"),
    safeStorage,
  });
  return cloudTokenStore;
}

function pushCloudTokenToServer(proc: UtilityProcess): void {
  try {
    const token = getCloudTokenStore().loadToken();
    proc.postMessage({
      channel: INTERNAL_CLOUD_TOKEN_UPDATED,
      data: { token },
    });
  } catch (err) {
    log.error(
      `failed to decrypt cloud API token for utility process: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

const MAX_INITIAL_WINDOW_WIDTH = 2000;
const MAX_INITIAL_WINDOW_HEIGHT = 1200;

function ensureServerProcess(): UtilityProcess {
  if (serverProcess !== null) {
    return serverProcess;
  }

  log.debug(`initializing server process...`);
  // Note that server.ts must be configured as an electron-forge Vite entry point to get transpiled adjacent to this module
  serverProcess = utilityProcess.fork(resolve(__dirname, "./server.js"), [], {
    serviceName: "server",
    stdio: "inherit",
    env: {
      ...process.env,
      RAGA_USER_DATA_DIR: app.getPath("userData"),
    },
  });

  serverProcess.on("message", ({ channel, data }: { channel: string; data: object }) => {
    if (!isServerEventChannel(channel)) {
      return;
    }

    log.trace(`received "${channel}" message from server, forwarding to renderer process`);

    mainWindow?.webContents.send(channel, data);
  });

  serverProcess.on("exit", () => {
    serverProcess = null;
  });

  pushCloudTokenToServer(serverProcess);

  return serverProcess;
}

function registerIpcHandlersOnce(): void {
  if (ipcHandlersRegistered) {
    return;
  }
  ipcHandlersRegistered = true;

  ipcMain.handle(MainInvokeChannel.DIALOG_OPEN_FOLDER, async () => {
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory"],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle(MainInvokeChannel.DIALOG_OPEN_AUDIO_FILE, async () => {
    const result = await dialog.showOpenDialog({
      properties: ["openFile"],
      filters: [
        {
          name: "Audio Files",
          extensions: ["mp3", "aiff", "aif", "flac", "wav", "m4a", "aac", "ogg"],
        },
      ],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle(MainInvokeChannel.DIALOG_OPEN_SWINSIAN_XML, async () => {
    const result = await dialog.showOpenDialog({
      properties: ["openFile"],
      filters: [{ name: "Swinsian XML", extensions: ["xml"] }],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle(
    MainInvokeChannel.SHELL_REVEAL_FILES,
    (_event, payload: { filepaths?: string[] } | undefined) => {
      const filepaths = payload?.filepaths ?? [];
      if (filepaths.length === 0) {
        return { revealed: 0 };
      }
      if (filepaths.length === 1) {
        shell.showItemInFolder(filepaths[0]);
        return { revealed: 1 };
      }
      // Reveal the first file in Finder for multi-file batches
      shell.showItemInFolder(filepaths[0]);
      return { revealed: filepaths.length };
    },
  );

  ipcMain.handle(
    MainInvokeChannel.SHELL_OPEN_EXTERNAL,
    async (_event, payload: { url?: string } | undefined) => {
      const trimmedUrl = (payload?.url ?? "").trim();
      if (!isAllowedExternalUrl(trimmedUrl)) {
        throw new Error(`Blocked disallowed external URL protocol: ${trimmedUrl}`);
      }
      await shell.openExternal(trimmedUrl);
      return { opened: true };
    },
  );

  ipcMain.handle(
    MainInvokeChannel.CLOUD_SET_API_TOKEN,
    (_event, payload: { token?: string } | undefined) => {
      const token = payload?.token ?? "";
      getCloudTokenStore().setToken(token);
      if (serverProcess !== null) {
        pushCloudTokenToServer(serverProcess);
      }
      return { configured: true };
    },
  );

  ipcMain.handle(MainInvokeChannel.CLOUD_CLEAR_API_TOKEN, () => {
    getCloudTokenStore().clearToken();
    if (serverProcess !== null) {
      pushCloudTokenToServer(serverProcess);
    }
    return { configured: false };
  });

  ipcMain.handle(MainInvokeChannel.CLOUD_GET_TOKEN_STATUS, () => {
    return { configured: getCloudTokenStore().isConfigured() };
  });

  const clientEventsToHandleInMainProcess: ClientEventChannel[] = [
    ClientEventChannel.OPEN_FILE_LOCATION,
  ];

  for (const channel of Object.values(ClientEventChannel)) {
    ipcMain.on(channel, (_mainEvent, data: object) => {
      if (clientEventsToHandleInMainProcess.includes(channel)) {
        switch (channel) {
          case ClientEventChannel.OPEN_FILE_LOCATION:
            // N.B. this call happens _extremely slowly_ and hangs the Finder process on macOS if we
            // expose the method directly to the renderer process, so we need this level of
            // indirection to avoid that issue - see https://github.com/electron/electron/issues/17835
            shell.showItemInFolder((data as OpenFileLocationOptions).filepath);
            break;
        }
      } else {
        // forward to utility server process
        const messageToForward = {
          channel,
          data,
        };

        log.trace(`received "${channel}" event from renderer, forwarding to utility process`);

        ensureServerProcess().postMessage(messageToForward);
      }
    });
  }
}

const createWindow = async () => {
  const primaryDisplay = screen.getPrimaryDisplay();

  ensureServerProcess();

  // N.B. Vite still makes assumptions about Electron not supporting ESM (which was true until v28),
  // so we cannot yet fully migrate to make this package a "type": "module" package. For now, we
  // still rely on transpilation to CommonJS so that we can use globals like __dirname below to
  // load the preload & server scripts, as well as the index.html file.
  // See https://github.com/electron/forge/issues/3439
  mainWindow = new BrowserWindow({
    width: Math.min(MAX_INITIAL_WINDOW_WIDTH, primaryDisplay.workAreaSize.width),
    height: Math.min(MAX_INITIAL_WINDOW_HEIGHT, primaryDisplay.workAreaSize.height),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: true,
      preload: join(__dirname, "preload.js"),
      webSecurity: false,
    },
    titleBarStyle: "hiddenInset",
    titleBarOverlay: true,
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  // and load the index.html of the app.
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    await mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    await mainWindow.loadFile(join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
  }

  mainWindow.webContents.setWindowOpenHandler((details) => {
    const trimmedUrl = details.url.trim();
    if (isAllowedExternalUrl(trimmedUrl)) {
      void shell.openExternal(trimmedUrl); // Open allowlisted URL in user's browser.
    }
    return { action: "deny" }; // Prevent the app from opening the URL.
  });

  if (DEBUG) {
    mainWindow.webContents.openDevTools();
  }
};

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.on("ready", () => {
  registerIpcHandlersOnce();
  ensureServerProcess();
  void createWindow();
});

app.on("will-quit", () => {
  // TODO: fix this, currently getting an error about the utility process being destroyed already
  // serverProcess?.postMessage({ channel: ClientEventChannel.AUDIO_FILES_SERVER_STOP });
});

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on("window-all-closed", () => {
  if (platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  // On macOS, it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    void createWindow();
  }
});
