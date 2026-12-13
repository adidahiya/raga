export type SyntheticAudioFormat = "mp3" | "wav" | "aiff" | "flac";

export interface ClickTrackOptions {
  outputPath: string;
  bpm: number;
  durationSec?: number;
  format?: SyntheticAudioFormat;
  sampleRate?: number;
  frequencyHz?: number;
  tags?: Record<string, string | number | undefined>;
}

export interface ToneOptions {
  outputPath: string;
  frequencyHz?: number;
  durationSec?: number;
  format?: SyntheticAudioFormat;
  sampleRate?: number;
  tags?: Record<string, string | number | undefined>;
}

export interface SwinsianFixtureTrack {
  id: number;
  persistentId: string;
  name: string;
  artist: string;
  album?: string;
  genre?: string;
  bpm?: number;
  totalTimeMs?: number;
  location: string;
}

export interface SwinsianLibraryXmlOptions {
  outputPath: string;
  musicFolder: string;
  tracks: SwinsianFixtureTrack[];
}

export function resolveTestFfmpegBinary(): string;
export function generateClickTrack(options: ClickTrackOptions): string;
export function generateTone(options: ToneOptions): string;
export function generateSwinsianLibraryXml(options: SwinsianLibraryXmlOptions): string;
