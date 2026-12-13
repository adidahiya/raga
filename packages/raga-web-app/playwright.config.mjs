import { existsSync } from "node:fs";

import { defineConfig } from "@playwright/test";

function resolveChromiumExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  // Allow running in environments with a preinstalled system Chromium (e.g. Replit sandboxes)
  // while letting CI use Playwright's managed Chromium binary when installed.
  if (!process.env.CI && existsSync("/repl/tools/bin/chromium")) {
    return "/repl/tools/bin/chromium";
  }
  return undefined;
}

const executablePath = resolveChromiumExecutable();

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: "http://127.0.0.1:3100",
    browserName: "chromium",
    headless: true,
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: [
        "--autoplay-policy=no-user-gesture-required",
        "--use-fake-ui-for-media-stream",
        "--no-sandbox",
      ],
    },
  },
  webServer: {
    command: "yarn vite --host 127.0.0.1 --port 3100 --strictPort",
    url: "http://127.0.0.1:3100",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
