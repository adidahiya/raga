import type {
  PlaylistDefinition,
  SwinsianLibraryPlist,
  SwinsianTrackDefinition,
} from "@adahiya/raga-types";
import { faker } from "@faker-js/faker";

const uuid = () => faker.string.uuid();

// Generate a random date within the last year
const generateRandomDate = () => {
  const now = new Date();
  const oneYearAgo = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
  const randomDate = new Date(
    oneYearAgo.getTime() + Math.random() * (now.getTime() - oneYearAgo.getTime()),
  );
  // HACKHACK: weird type assertion
  return randomDate as Date & number;
};

// Generate a mock track
const generateMockTrack = (id: number): SwinsianTrackDefinition => {
  const genres = [
    "House",
    "Techno",
    "Deep House",
    "Progressive House",
    "Tech House",
    "Minimal",
    "Melodic Techno",
    "Afro House",
    "Organic House",
    "Downtempo",
  ];

  const artist = faker.person.fullName();
  const album = faker.music.songName();
  const genre = faker.helpers.arrayElement(genres);
  const year = faker.number.int({ min: 1990, max: 2024 });
  const bpm = faker.number.int({ min: 120, max: 160 });
  const rating = faker.number.int({ min: 0, max: 4 });
  const playCount = faker.number.int({ min: 0, max: 1000 });
  const trackNumber = faker.number.int({ min: 1, max: 20 });
  const totalTime = faker.number.int({ min: 180000, max: 480000 }); // 3-8 minutes
  const size = faker.number.int({ min: 1000000, max: 11000000 }); // 1-11MB

  return {
    "Track ID": id,
    "Persistent ID": uuid(),
    Name: faker.music.songName(),
    Artist: artist,
    Album: album,
    Genre: genre,
    BPM: bpm,
    Rating: rating,
    "Date Added": generateRandomDate(),
    Location: `/Users/music/${artist.replace(/\s+/g, "_")}/${album.replace(/\s+/g, "_")}/${faker.system.fileName({ extensionCount: 0 })}.mp3`,
    "Track Type": "File",
    Size: size,
    "Total Time": totalTime,
    "Bit Rate": 320,
    "Sample Rate": 44100,
    "Play Count": playCount,
    "Date Modified": generateRandomDate(),
    "Track Number": trackNumber,
    Year: year,
    "Volume Adjustment": 0,
    "Album Artist": artist,
  };
};

interface MockFolderSpec {
  name: string;
  children?: (string | MockFolderSpec)[];
}

const MOCK_PLAYLIST_FOLDERS: MockFolderSpec[] = [
  {
    name: "House",
    children: [
      {
        name: "Deep House",
        children: [
          "Warmup Grooves",
          "Late Night Deep",
          "Vocal Deep",
          "Sunset Terrace",
          "Afterhours",
        ],
      },
      {
        name: "Tech House",
        children: ["Peak Tech", "Rolling Basslines", "Minimal Tech", "Club Weapons"],
      },
      {
        name: "Afro & Organic",
        children: ["Afro Percussive", "Organic Desert", "Tribal Rhythms", "Melodic Afro"],
      },
      "Classic House",
      "Chicago & Detroit",
    ],
  },
  {
    name: "Techno",
    children: [
      {
        name: "Melodic Techno",
        children: ["Festival Anthems", "Hypnotic Arps", "Emotional Closers", "Driving Melodic"],
      },
      {
        name: "Peak Time",
        children: ["Warehouse Tools", "Acid Cuts", "Industrial Drive", "135+ BPM"],
      },
      {
        name: "Minimal & Dub",
        children: ["Dub Chords", "Microhouse", "Stripped Back", "Deep Minimal"],
      },
    ],
  },
  {
    name: "Sets by Year",
    children: [
      {
        name: "2026",
        children: ["Spring Rooftop", "Summer Solstice", "Warehouse Session", "NYE Warmup"],
      },
      {
        name: "2025",
        children: ["Desert Campout", "Club Residency Pt. 1", "Club Residency Pt. 2", "Autumn Mix"],
      },
      {
        name: "2024",
        children: ["Opening Set", "Sunset Boat Party", "Winter Radio Show"],
      },
    ],
  },
  {
    name: "Moods & Energy",
    children: [
      {
        name: "Energy Levels",
        children: ["1 - Opener", "2 - Building", "3 - Groove", "4 - Peak", "5 - Closer"],
      },
      "Downtempo & Chill",
      "Vocal Hooks",
      "Breakbeat & UKG",
    ],
  },
  {
    name: "Crates",
    children: [
      "Unplayed Promos",
      "Needs BPM Check",
      "Rekordbox Export Candidates",
      "Vinyl Rips",
      "Edits & Bootlegs",
    ],
  },
];

// Generate mock playlists with nested folders and a realistic DJ library size
const generateMockPlaylists = (numTracks: number): PlaylistDefinition[] => {
  const playlists: PlaylistDefinition[] = [
    {
      Name: "Library",
      "Playlist ID": "1",
      "Playlist Persistent ID": uuid(),
      "All Items": true,
      Master: true,
      "Playlist Items": Array.from({ length: numTracks }, (_, i) => ({ "Track ID": i + 1 })),
    },
    {
      Name: "Recently Added",
      "Playlist ID": "2",
      "Playlist Persistent ID": uuid(),
      "Playlist Items": Array.from({ length: Math.min(25, numTracks) }, (_, i) => ({
        "Track ID": i + 1,
      })),
    },
  ];

  const makeRandomItems = (): { "Track ID": number }[] => {
    const trackCount = faker.number.int({ min: 8, max: Math.min(30, numTracks) });
    const startTrackId = faker.number.int({ min: 1, max: Math.max(1, numTracks - trackCount + 1) });
    return Array.from({ length: trackCount }, (_, i) => ({
      "Track ID": startTrackId + i,
    }));
  };

  const addPlaylist = (name: string, parentPersistentId?: string, isFolder = false): string => {
    const persistentId = uuid();
    playlists.push({
      Name: name,
      "Playlist ID": (playlists.length + 1).toString(),
      "Playlist Persistent ID": persistentId,
      ...(parentPersistentId !== undefined ? { "Parent Persistent ID": parentPersistentId } : {}),
      "Playlist Items": isFolder ? [] : makeRandomItems(),
    });
    return persistentId;
  };

  const addFolderTree = (spec: MockFolderSpec, parentPersistentId?: string) => {
    const folderId = addPlaylist(spec.name, parentPersistentId, true);
    for (const child of spec.children ?? []) {
      if (typeof child === "string") {
        addPlaylist(child, folderId);
      } else {
        addFolderTree(child, folderId);
      }
    }
  };

  for (const folder of MOCK_PLAYLIST_FOLDERS) {
    addFolderTree(folder);
  }

  // Add additional top-level genre playlists to stress-test tree size
  const extraPlaylistCount = 15;
  for (let i = 0; i < extraPlaylistCount; i++) {
    addPlaylist(`${faker.music.genre()} Mix ${(i + 1).toString()}`);
  }

  return playlists;
};

// Deterministic playable fixture tracks served by Vite's `/__fixtures__/*` middleware
const generateFixtureTracks = (): SwinsianTrackDefinition[] => {
  const fixedDate = new Date("2026-01-01T00:00:00Z") as Date & number;
  return [
    {
      "Track ID": 1,
      "Persistent ID": "FIXTURE000000001",
      Name: "Click Track 120 BPM",
      Artist: "Raga Synth",
      Album: "Synthetic Fixtures",
      Genre: "House",
      BPM: 120,
      Rating: 80,
      "Date Added": fixedDate,
      Location: "/__fixtures__/click-120.mp3",
      "Track Type": "File",
      Size: 65536,
      "Total Time": 8000,
      "Bit Rate": 64,
      "Sample Rate": 44100,
      "Play Count": 1,
      "Date Modified": fixedDate,
      "Track Number": 1,
      Year: 2026,
      "Volume Adjustment": 0,
      "Album Artist": "Raga Synth",
    },
    {
      "Track ID": 2,
      "Persistent ID": "FIXTURE000000002",
      Name: "Click Track 128 BPM (Untagged)",
      Artist: "Raga Synth",
      Album: "Synthetic Fixtures",
      Genre: "Techno",
      Rating: 60,
      "Date Added": fixedDate,
      Location: "/__fixtures__/click-128-untagged.mp3",
      "Track Type": "File",
      Size: 65536,
      "Total Time": 8000,
      "Bit Rate": 64,
      "Sample Rate": 44100,
      "Play Count": 0,
      "Date Modified": fixedDate,
      "Track Number": 2,
      Year: 2026,
      "Volume Adjustment": 0,
      "Album Artist": "Raga Synth",
    },
    {
      "Track ID": 3,
      "Persistent ID": "FIXTURE000000003",
      Name: "Synth Pop With 4 on the Floor",
      Artist: "Mesostic",
      Album: "Raga CC0 Fixtures",
      Genre: "Synth Pop",
      BPM: 120,
      Rating: 100,
      "Date Added": fixedDate,
      Location: "/__fixtures__/synth-pop-4otf.mp3",
      "Track Type": "File",
      Size: 161000,
      "Total Time": 10000,
      "Bit Rate": 128,
      "Sample Rate": 44100,
      "Play Count": 5,
      "Date Modified": fixedDate,
      "Track Number": 3,
      Year: 2024,
      "Volume Adjustment": 0,
      "Album Artist": "Mesostic",
    },
    {
      "Track ID": 4,
      "Persistent ID": "FIXTURE000000004",
      Name: "Ambient Music Test (Yamaha CK61)",
      Artist: "Wilfredo Rodriguez",
      Album: "Raga CC0 Fixtures",
      Genre: "Ambient",
      Rating: 80,
      "Date Added": fixedDate,
      Location: "/__fixtures__/ambient-ck61.flac",
      "Track Type": "File",
      Size: 263000,
      "Total Time": 8000,
      "Bit Rate": 256,
      "Sample Rate": 44100,
      "Play Count": 2,
      "Date Modified": fixedDate,
      "Track Number": 4,
      Year: 2024,
      "Volume Adjustment": 0,
      "Album Artist": "Wilfredo Rodriguez",
    },
    {
      "Track ID": 5,
      "Persistent ID": "FIXTURE000000005",
      Name: "Synth Pop WAV Excerpt",
      Artist: "Mesostic",
      Album: "Raga CC0 Fixtures",
      Genre: "Synth Pop",
      BPM: 120,
      Rating: 80,
      "Date Added": fixedDate,
      Location: "/__fixtures__/synth-pop-4otf.wav",
      "Track Type": "File",
      Size: 441200,
      "Total Time": 5000,
      "Bit Rate": 705,
      "Sample Rate": 44100,
      "Play Count": 1,
      "Date Modified": fixedDate,
      "Track Number": 5,
      Year: 2024,
      "Volume Adjustment": 0,
      "Album Artist": "Mesostic",
    },
  ];
};

// Generate a complete mock library
export const generateMockLibrary = (): SwinsianLibraryPlist => {
  const numTracks = faker.number.int({ min: 120, max: 180 });
  const tracks: Record<number, SwinsianTrackDefinition> = {};

  const fixtureTracks = import.meta.env.DEV ? generateFixtureTracks() : [];
  for (const fixtureTrack of fixtureTracks) {
    tracks[fixtureTrack["Track ID"]] = fixtureTrack;
  }

  // Generate remaining mock tracks
  for (let i = fixtureTracks.length + 1; i <= numTracks; i++) {
    tracks[i] = generateMockTrack(i);
  }

  return {
    "Application Version": "1.0.0",
    Date: new Date(),
    Features: 5,
    "Library Persistent ID": uuid(),
    "Major Version": 1,
    "Minor Version": 0,
    "Music Folder": "/Users/music",
    Playlists: generateMockPlaylists(numTracks),
    "Show Content Ratings": true,
    Tracks: tracks,
  };
};
