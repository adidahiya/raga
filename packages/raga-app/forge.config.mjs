import { existsSync } from "node:fs";

import ffmpegStaticPath from "ffmpeg-static";

// ffmpeg-static downloads a GPL binary for the *build host* platform/arch at install time.
// Run `yarn dist` on the target platform/arch, or set FFMPEG_BIN to a target-arch ffmpeg binary.
const resolvedFfmpegPath = process.env.FFMPEG_BIN || ffmpegStaticPath;
if (!resolvedFfmpegPath || !existsSync(resolvedFfmpegPath)) {
  throw new Error(
    `Missing ffmpeg binary for Electron packaging (resolved: ${String(resolvedFfmpegPath)}). ` +
      `Reinstall ffmpeg-static or set FFMPEG_BIN.`,
  );
}

export default {
  packagerConfig: {
    executableName: "raga-app",
    // Ship the platform-specific ffmpeg binary outside any ASAR archive so the utility process can execute it
    extraResource: [resolvedFfmpegPath],
    extendInfo: {
      NSAppleEventsUsageDescription:
        "Raga reads your configured Apple Music playlists to populate your Wantlist acquisition queue and preview tracks in Music.",
    },
  },
  rebuildConfig: {},
  makers: [
    {
      name: "@electron-forge/maker-zip",
      platforms: ["darwin"],
    },
    {
      name: "@electron-forge/maker-deb",
      config: {
        options: {
          genericName: "Raga",
          bin: "raga-app",
        },
      },
    },
  ],
  plugins: [
    {
      name: "@electron-forge/plugin-vite",
      config: {
        // `build` can specify multiple entry builds, which can be Main process, Preload scripts, Worker process, etc.
        // If you are familiar with Vite configuration, it will look really familiar.
        build: [
          {
            // `entry` is just an alias for `build.lib.entry` in the corresponding file of `config`.
            entry: "src/main.ts",
            config: "vite.main.config.mjs",
            target: "main",
          },
          {
            entry: "src/preload.ts",
            config: "vite.preload.config.mjs",
            target: "preload",
          },
          {
            entry: "src/server.ts",
            config: "vite.main.config.mjs",
            target: "main",
          },
        ],
        renderer: [
          {
            name: "main_window",
            config: "vite.renderer.config.mjs",
            target: "renderer",
          },
        ],
      },
    },
  ],
};
