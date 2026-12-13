import type {
  MusicAppLibraryPlist,
  MusicAppTrackDefinition,
  NativeExportPlaylist,
  NativeExportTrack,
  NativeLibraryExportInput,
  PlaylistDefinition,
} from "@adahiya/raga-types";

import serializeLibraryPlist from "../convert-swinsian-to-itunes-xml-library/serializeLibraryPlist.js";
import { kindFromFormat, toMusicAppFileUrl } from "./pathUtils.js";

function toMusicAppTrack(track: NativeExportTrack): MusicAppTrackDefinition {
  const result: MusicAppTrackDefinition = {
    "Track ID": track.id,
    "Persistent ID": track.persistentId,
    Location: track.swinsianLocationUrl ?? toMusicAppFileUrl(track.location),
    Kind: kindFromFormat(track.format),
    "Track Type": "File",
    "Artwork Count": 1,
    "File Folder Count": -1,
    "Library Folder Count": -1,
    Normalization: 0,
    Loved: false,
    Name: track.title,
    Rating: track.rating,
    "Play Count": track.playCount,
    "Date Added": new Date(track.dateAdded),
    "Date Modified": new Date(track.dateModified),
  };

  if (track.artist !== "") {
    result.Artist = track.artist;
  }
  if (track.album !== "") {
    result.Album = track.album;
  }
  if (track.albumArtist !== "") {
    result["Album Artist"] = track.albumArtist;
  }
  if (track.genre !== "") {
    result.Genre = track.genre;
  }
  if (track.grouping !== "") {
    result.Grouping = track.grouping;
  }
  if (track.comments !== "") {
    result.Comments = track.comments;
  }
  if (track.year !== null) {
    result.Year = track.year;
  }
  if (track.trackNumber !== null) {
    result["Track Number"] = track.trackNumber;
  }
  if (track.bpm !== null) {
    result.BPM = Math.round(track.bpm);
  }
  if (track.durationMs !== null) {
    result["Total Time"] = track.durationMs;
  }
  if (track.bitrate !== null) {
    result["Bit Rate"] = track.bitrate;
  }
  if (track.sampleRate !== null) {
    result["Sample Rate"] = track.sampleRate;
  }
  if (track.fileSize !== null) {
    result.Size = track.fileSize;
  }
  if (track.volumeAdjustment !== null) {
    result["Volume Adjustment"] = track.volumeAdjustment;
  }

  return result;
}

function toPlaylistDefinition(playlist: NativeExportPlaylist): PlaylistDefinition {
  const def: PlaylistDefinition = {
    "All Items": true,
    Name: playlist.name,
    "Playlist ID": String(playlist.id),
    "Playlist Persistent ID": playlist.persistentId,
    "Playlist Items": playlist.trackIds.map((trackId) => ({ "Track ID": trackId })),
  };

  if (playlist.parentPersistentId !== null) {
    def["Parent Persistent ID"] = playlist.parentPersistentId;
  }
  if (playlist.kind === "folder") {
    def.Folder = true;
  }
  if (playlist.description !== "") {
    def.Description = playlist.description;
  }

  return def;
}

/**
 * Builds a Music.app / Rekordbox-compatible plist structure from normalized native library data.
 */
export function buildMusicAppLibraryPlist(input: NativeLibraryExportInput): MusicAppLibraryPlist {
  const tracksRecord: Record<number, MusicAppTrackDefinition> = {};
  for (const track of input.tracks) {
    tracksRecord[track.id] = toMusicAppTrack(track);
  }

  const masterPlaylist: PlaylistDefinition = {
    Master: true,
    Name: "Music",
    "Playlist ID": "0",
    "Playlist Persistent ID": "0000000000000000",
    Visible: false,
    "All Items": true,
    "Playlist Items": input.tracks.map((track) => ({ "Track ID": track.id })),
  };

  const userPlaylists = input.playlists.map(toPlaylistDefinition);

  return {
    "Major Version": 1,
    "Minor Version": 1,
    Date: input.exportDate ?? new Date(),
    "Application Version": "1.0.0",
    Features: 5,
    "Show Content Ratings": true,
    "Music Folder": input.musicFolder ?? "file:///Volumes/",
    "Library Persistent ID": input.libraryPersistentId,
    Tracks: tracksRecord,
    Playlists: [masterPlaylist, ...userPlaylists],
  };
}

/**
 * Serializes a normalized native library into Music.app / Rekordbox XML.
 */
export function serializeNativeLibraryToRekordboxXml(input: NativeLibraryExportInput): string {
  const plist = buildMusicAppLibraryPlist(input);
  return serializeLibraryPlist(plist);
}
