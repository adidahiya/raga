import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

import { serializeNativeLibraryToRekordboxXml } from "@adahiya/raga-lib";
import type { NativePlaylist, RekordboxExportSummary } from "@adahiya/raga-types";

import type { NativeLibraryStore } from "../db/libraryStore.js";

export interface ExportRekordboxXmlOptions {
  outputFilepath: string;
  selectedPlaylistIds?: number[];
  exportDate?: Date;
  evaluateSmartPlaylist?: (playlist: NativePlaylist) => number[];
}

/**
 * Exports the native SQLite library (or selected playlists + ancestor folders)
 * to a Music.app / Rekordbox XML file using atomic write-then-rename.
 */
export function exportRekordboxXml(
  store: NativeLibraryStore,
  options: ExportRekordboxXmlOptions,
): RekordboxExportSummary {
  const libraryPersistentId = store.getOrCreateLibraryPersistentId();
  const scope = store.getExportScope(options.selectedPlaylistIds, options.evaluateSmartPlaylist);

  const xml = serializeNativeLibraryToRekordboxXml({
    libraryPersistentId,
    exportDate: options.exportDate,
    tracks: scope.tracks,
    playlists: scope.playlists,
  });

  mkdirSync(path.dirname(options.outputFilepath), { recursive: true });
  const tmpPath = `${options.outputFilepath}.tmp`;
  writeFileSync(tmpPath, xml, "utf8");
  renameSync(tmpPath, options.outputFilepath);

  return {
    outputFilepath: options.outputFilepath,
    trackCount: scope.tracks.length,
    playlistCount: scope.playlists.length,
    flaggedFormatCounts: scope.flaggedFormatCounts,
  };
}
