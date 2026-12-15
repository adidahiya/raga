import { defineConfig } from "vite";

// https://vitejs.dev/config
export default defineConfig({
  build: {
    rollupOptions: {
      // ffmpeg-static resolves its binary relative to __dirname, so keep it external rather than bundling into .vite/build
      external: ["ffmpeg-static"],
    },
  },
  resolve: {
    alias: {
      // buggy conditional import in node-fluent-ffmpeg, see https://github.com/fluent-ffmpeg/node-fluent-ffmpeg/issues/573#issuecomment-1082586875
      "./lib-cov/fluent-ffmpeg": "./lib/fluent-ffmpeg",
    },
  },
});
