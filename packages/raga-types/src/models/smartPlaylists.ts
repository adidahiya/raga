export type SmartPlaylistMatchMode = "all" | "any";

export type SmartPlaylistField =
  | "title"
  | "artist"
  | "album"
  | "albumArtist"
  | "genre"
  | "grouping"
  | "comments"
  | "format"
  | "bitrate"
  | "sampleRate"
  | "bitDepth"
  | "bpm"
  | "rating"
  | "year"
  | "playCount"
  | "dateAdded"
  | "fileStatus"
  | "playlist";

export type SmartPlaylistOperator =
  | "contains"
  | "notContains"
  | "equals"
  | "notEquals"
  | "startsWith"
  | "isEmpty"
  | "isNotEmpty"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "between"
  | "inLastDays"
  | "notInLastDays"
  | "beforeDate"
  | "afterDate"
  | "in"
  | "notIn"
  | "inPlaylist"
  | "notInPlaylist"
  | "inAnyManualPlaylist"
  | "notInAnyManualPlaylist";

export type SmartPlaylistSortField =
  | "title"
  | "artist"
  | "album"
  | "genre"
  | "bpm"
  | "rating"
  | "year"
  | "playCount"
  | "dateAdded"
  | "dateModified"
  | "durationMs"
  | "bitrate"
  | "format";

export interface SmartPlaylistRule {
  kind: "rule";
  id: string;
  field: SmartPlaylistField;
  operator: SmartPlaylistOperator;
  value?: string | number | string[] | [number, number];
}

export interface SmartPlaylistRuleGroup {
  kind: "group";
  id: string;
  match: SmartPlaylistMatchMode;
  children: (SmartPlaylistRule | SmartPlaylistRuleGroup)[];
}
