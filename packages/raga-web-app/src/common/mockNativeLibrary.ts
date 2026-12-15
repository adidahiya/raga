import type {
  AudioFormat,
  LibrarySnapshot,
  NativePlaylist,
  NativeTrack,
  WatchedFolderRuntimeStatus,
} from "@adahiya/raga-types";

const MOCK_FORMATS: AudioFormat[] = ["mp3", "aiff", "flac", "wav"];
const MOCK_GENRES = [
  "Deep House",
  "Tech House",
  "Melodic Techno",
  "Afro House",
  "Minimal",
  "Organic House",
  "Breakbeat",
  "Downtempo",
];

const MOCK_ARTISTS = [
  "Four Tet",
  "Floating Points",
  "Bicep",
  "Dixon",
  "Ame",
  "Kerri Chandler",
  "Peggy Gou",
  "Caribou",
  "Ben UFO",
  "Palms Trax",
];

const MOCK_TITLES = [
  "Parallel 4",
  "Vocoder",
  "Glue",
  "Rej",
  "Atmosphere",
  "Starry Night",
  "Sun",
  "Midnight Groove",
  "Warehouse Dub",
  "Sunset Terrace",
  "Acid Arp",
  "Warmup Tool",
  "Velvet Bassline",
  "Desert Echo",
  "Afterhours Drift",
  "Peak Hour Weapon",
  "Hypnotic Pulse",
  "Deep Horizon",
  "Analog Dreams",
  "Closing Anthem",
];

const ARTWORK_PALETTES = [
  ["#1d4ed8", "#9333ea"],
  ["#0f766e", "#22c55e"],
  ["#b91c1c", "#f97316"],
  ["#4338ca", "#ec4899"],
  ["#0369a1", "#14b8a6"],
  ["#7c2d12", "#eab308"],
];

export function getMockArtworkDataUrl(hash: string): string {
  let acc = 0;
  for (let i = 0; i < hash.length; i++) {
    acc = (acc * 31 + hash.charCodeAt(i)) >>> 0;
  }
  const idx = acc % ARTWORK_PALETTES.length;
  const [c1, c2] = ARTWORK_PALETTES[idx];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><rect width="160" height="160" fill="url(#g)"/><circle cx="80" cy="80" r="44" fill="rgba(255,255,255,0.16)"/><circle cx="80" cy="80" r="14" fill="rgba(0,0,0,0.45)"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const FIXTURE_TRACK_OVERRIDES: Partial<
  Record<
    number,
    {
      title: string;
      artist: string;
      format: AudioFormat;
      bpm: number | null;
      location: string;
      durationMs: number;
    }
  >
> = {
  1: {
    title: "Click Track 120 BPM",
    artist: "Raga Synth",
    format: "mp3",
    bpm: 120,
    location: "/__fixtures__/click-120.mp3",
    durationMs: 8_000,
  },
  2: {
    title: "Click Track 128 BPM (Untagged)",
    artist: "Raga Synth",
    format: "mp3",
    bpm: null,
    location: "/__fixtures__/click-128-untagged.mp3",
    durationMs: 16_000,
  },
  3: {
    title: "Synth Pop With 4 on the Floor",
    artist: "Mesostic",
    format: "mp3",
    bpm: 120,
    location: "/__fixtures__/synth-pop-4otf.mp3",
    durationMs: 10_000,
  },
  4: {
    title: "Ambient Music Test",
    artist: "Wilfredo Rodriguez",
    format: "flac",
    bpm: 110,
    location: "/__fixtures__/ambient-ck61.flac",
    durationMs: 8_000,
  },
  5: {
    title: "Synth Pop With 4 on the Floor (WAV)",
    artist: "Mesostic",
    format: "wav",
    bpm: 120,
    location: "/__fixtures__/synth-pop-4otf.wav",
    durationMs: 10_000,
  },
};

interface MockAlbumRun {
  name: string;
  albumArtist: string;
  artworkHash: string | null;
  trackCount: number;
}

const MOCK_ALBUM_RUNS: MockAlbumRun[] = [
  {
    name: "Parallel Worlds LP",
    albumArtist: "Four Tet",
    artworkHash: "a1000000000000000000000000000001",
    trackCount: 6,
  },
  {
    name: "Midnight Single",
    albumArtist: "Bicep",
    artworkHash: "b2000000000000000000000000000002",
    trackCount: 1,
  },
  {
    name: "Warehouse Dubs EP",
    albumArtist: "Dixon",
    artworkHash: "c3000000000000000000000000000003",
    trackCount: 2,
  },
  {
    name: "Terrace Cuts EP",
    albumArtist: "Floating Points",
    artworkHash: "d4000000000000000000000000000004",
    trackCount: 3,
  },
  {
    name: "Afterhours Sessions",
    albumArtist: "Kerri Chandler",
    artworkHash: "e5000000000000000000000000000005",
    trackCount: 5,
  },
  { name: "White Label Promo", albumArtist: "Ben UFO", artworkHash: null, trackCount: 2 },
  {
    name: "Peak Hour Anthology",
    albumArtist: "Peggy Gou",
    artworkHash: "f6000000000000000000000000000006",
    trackCount: 7,
  },
  {
    name: 'Sunset 12" Single',
    albumArtist: "Caribou",
    artworkHash: "a7000000000000000000000000000007",
    trackCount: 1,
  },
  {
    name: "Analog Dreams LP",
    albumArtist: "Palms Trax",
    artworkHash: "b8000000000000000000000000000008",
    trackCount: 5,
  },
  {
    name: "Closing Tools",
    albumArtist: "Ame",
    artworkHash: "c9000000000000000000000000000009",
    trackCount: 8,
  },
];

function getMockAlbumForIndex(zeroBasedIndex: number): MockAlbumRun {
  let cursor = 0;
  for (const run of MOCK_ALBUM_RUNS) {
    if (zeroBasedIndex < cursor + run.trackCount) {
      return run;
    }
    cursor += run.trackCount;
  }
  return MOCK_ALBUM_RUNS[MOCK_ALBUM_RUNS.length - 1];
}

export function generateMockNativeLibrary(): Omit<LibrarySnapshot, "epoch" | "revision"> {
  const now = new Date("2026-12-12T12:00:00.000Z");
  const tracks: NativeTrack[] = [];

  for (let i = 1; i <= 40; i++) {
    const fixture = import.meta.env.DEV ? FIXTURE_TRACK_OVERRIDES[i] : undefined;
    const format = fixture?.format ?? MOCK_FORMATS[(i - 1) % MOCK_FORMATS.length];
    const artist = fixture?.artist ?? MOCK_ARTISTS[(i - 1) % MOCK_ARTISTS.length];
    const title =
      fixture?.title ?? `${MOCK_TITLES[(i - 1) % MOCK_TITLES.length]}${i > 20 ? " (Dub Mix)" : ""}`;
    const genre = MOCK_GENRES[(i - 1) % MOCK_GENRES.length];
    const onExternalSsd = fixture === undefined && i % 3 === 0;
    const volumePath = onExternalSsd ? "/Volumes/DJ_SSD" : "/";
    const baseDir = onExternalSsd ? "/Volumes/DJ_SSD/Music" : "/Users/dj/Music";
    const ext = format;
    const added = new Date(now.getTime() - i * 86_400_000).toISOString();
    const albumRun = getMockAlbumForIndex(i - 1);
    const artworkHash = albumRun.artworkHash;

    tracks.push({
      id: i,
      persistentId: i.toString(16).padStart(16, "0"),
      location:
        fixture?.location ??
        `${baseDir}/${artist.replace(/\s+/g, "_")}/${title.replace(/\s+/g, "_")}.${ext}`,
      volumePath,
      watchedFolderId: onExternalSsd ? 2 : 1,
      fileStatus: i === 39 ? "missing" : "ok",
      tagsDirty: false,
      fileSize: format === "mp3" ? 8_500_000 : 42_000_000,
      fileMtimeMs: 1_765_000_000_000 + i * 1_000,
      format,
      codec: format === "mp3" ? "MPEG 1 Layer 3" : format.toUpperCase(),
      bitrate: format === "mp3" ? 320 : 1411,
      sampleRate: 44100,
      bitDepth: format === "mp3" ? null : 16,
      durationMs: fixture?.durationMs ?? 240_000 + (i % 7) * 30_000,
      title,
      artist,
      album: albumRun.name,
      albumArtist: albumRun.albumArtist,
      genre,
      grouping: i % 2 === 0 ? "Peak" : "Warmup",
      comments: i % 4 === 0 ? "Vinyl rip / check bass" : "",
      year: 2018 + (i % 9),
      trackNumber: (i % 12) + 1,
      bpm: fixture !== undefined ? fixture.bpm : 118 + (i % 18),
      rating: ((i % 5) + 1) * 20,
      playCount: i * 3,
      volumeAdjustment: 0,
      artworkHash,
      artworkSource: artworkHash !== null ? "embedded" : null,
      dateAdded: added,
      dateModified: added,
    });
  }

  const playlists: NativePlaylist[] = [
    {
      id: 1,
      persistentId: "a000000000000001",
      name: "Sets 2026",
      kind: "folder",
      origin: "raga",
      parentId: null,
      sortOrder: 0,
      description: "",
      trackIds: [],
    },
    {
      id: 2,
      persistentId: "a000000000000002",
      name: "Warmup Grooves",
      kind: "manual",
      origin: "raga",
      parentId: 1,
      sortOrder: 0,
      description: "Opening 118–124 BPM cuts",
      trackIds: [1, 2, 3, 4, 5, 6, 7, 8],
    },
    {
      id: 3,
      persistentId: "a000000000000003",
      name: "Peak Hour Weapons",
      kind: "manual",
      origin: "raga",
      parentId: 1,
      sortOrder: 1,
      description: "High energy club tracks",
      trackIds: [9, 10, 11, 12, 13, 14, 15, 16],
    },
    {
      id: 4,
      persistentId: "a000000000000004",
      name: "4+ Star House",
      kind: "smart",
      origin: "raga",
      parentId: null,
      sortOrder: 1,
      description: "Top-rated House selections",
      trackIds: [],
      smartRules: {
        kind: "group",
        id: "root",
        match: "all",
        children: [
          { kind: "rule", id: "r1", field: "genre", operator: "contains", value: "House" },
          { kind: "rule", id: "r2", field: "rating", operator: "gte", value: 80 },
        ],
      },
      smartSortBy: "bpm",
      smartSortDir: "asc",
      smartLimit: null,
    },
  ];

  const watchedFolders: WatchedFolderRuntimeStatus[] = [
    {
      id: 1,
      path: "/Users/dj/Music",
      locationKey: "/users/dj/music",
      volumePath: "/",
      label: "Local Music",
      enabled: true,
      lastScanAt: now.toISOString(),
      createdAt: now.toISOString(),
      status: "online",
    },
    {
      id: 2,
      path: "/Volumes/DJ_SSD/Music",
      locationKey: "/volumes/dj_ssd/music",
      volumePath: "/Volumes/DJ_SSD",
      label: "DJ SSD",
      enabled: true,
      lastScanAt: now.toISOString(),
      createdAt: now.toISOString(),
      status: "online",
    },
  ];

  return {
    tracks,
    excludedTracksCount: 0,
    playlists,
    watchedFolders,
    volumeStatusByPath: {
      "/": "online",
      "/Volumes/DJ_SSD": "online",
    },
    flaggedFormats: ["flac", "wav"],
    dirtyTagCount: 0,
  };
}
