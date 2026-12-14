import { useAppStore } from "../store/appStore";

/**
 * Returns true when the native SQLite library is ready and has at least one track or playlist.
 * Uses a boolean selector so consumers only re-render when the boolean flips rather than on
 * every track or playlist update.
 */
export function useHasNativeLibrary(): boolean {
  return useAppStore(
    (s) =>
      !s.useMockData &&
      s.nativeLibraryStatus === "ready" &&
      (Object.keys(s.tracksById).length > 0 || Object.keys(s.playlistsById).length > 0),
  );
}
