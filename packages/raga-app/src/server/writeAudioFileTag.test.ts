import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {
  File as TaglibFile,
  Id3v2FrameClassType,
  type Id3v2PopularimeterFrame,
  Id3v2Tag,
  TagTypes,
} from "node-taglib-sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { writeAudioFileTag } from "./writeAudioFileTag";

interface SyntheticFixturesModule {
  generateClickTrack: (options: {
    outputPath: string;
    bpm: number;
    durationSec?: number;
    format?: "mp3" | "wav" | "aiff" | "flac";
    tags?: Record<string, string | number | undefined>;
  }) => string;
}

const repoRoot = resolve(import.meta.dirname, "../../../..");
const cc0Mp3Source = join(repoRoot, "test-fixtures", "audio", "synth-pop-4otf.mp3");

async function loadSyntheticFixtures(): Promise<SyntheticFixturesModule> {
  const modPath = pathToFileURL(join(repoRoot, "test-fixtures", "synthetic.mjs")).href;
  return (await import(modPath)) as SyntheticFixturesModule;
}

describe("writeAudioFileTag (integration)", () => {
  let workDir: string;
  let syntheticMp3: string;
  let cc0Mp3Copy: string;

  beforeAll(async () => {
    const synthetic = await loadSyntheticFixtures();
    workDir = mkdtempSync(join(tmpdir(), "raga-tag-test-"));
    syntheticMp3 = synthetic.generateClickTrack({
      outputPath: join(workDir, "click-128.mp3"),
      bpm: 128,
      durationSec: 2,
      format: "mp3",
      tags: { title: "Initial Title", artist: "Initial Artist" },
    });
    cc0Mp3Copy = join(workDir, "synth-pop-4otf.mp3");
    copyFileSync(cc0Mp3Source, cc0Mp3Copy);
  });

  afterAll(() => {
    if (existsSync(workDir)) {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it("writes and reads back BPM, Rating (POPM), Title, Artist, Album, and Genre on synthetic MP3", () => {
    const fileUrl = pathToFileURL(syntheticMp3).href;

    writeAudioFileTag({
      fileLocation: fileUrl,
      requestId: "req-1",
      tagName: "BPM",
      userEmail: undefined,
      value: 128,
    });
    writeAudioFileTag({
      fileLocation: fileUrl,
      requestId: "req-2",
      tagName: "Rating",
      value: 80,
      userEmail: "dj@raga.test",
    });
    writeAudioFileTag({
      fileLocation: fileUrl,
      requestId: "req-3",
      tagName: "Title",
      userEmail: undefined,
      value: "Updated Click 128",
    });
    writeAudioFileTag({
      fileLocation: fileUrl,
      requestId: "req-4",
      tagName: "Artist",
      userEmail: undefined,
      value: "Raga Synth",
    });
    writeAudioFileTag({
      fileLocation: fileUrl,
      requestId: "req-5",
      tagName: "Album",
      userEmail: undefined,
      value: "Test Suite",
    });
    writeAudioFileTag({
      fileLocation: fileUrl,
      requestId: "req-6",
      tagName: "Genre",
      userEmail: undefined,
      value: "Deep House, Tech House",
    });

    const file = TaglibFile.createFromPath(syntheticMp3);
    try {
      expect(file.tag.beatsPerMinute).toBe(128);
      expect(file.tag.title).toBe("Updated Click 128");
      expect(file.tag.performers).toEqual(["Raga Synth"]);
      expect(file.tag.album).toBe("Test Suite");
      expect(file.tag.genres).toEqual(["Deep House", "Tech House"]);

      const id3v2Tag = file.getTag(TagTypes.Id3v2, false);
      expect(id3v2Tag).toBeInstanceOf(Id3v2Tag);
      if (!(id3v2Tag instanceof Id3v2Tag)) {
        throw new Error("Expected Id3v2Tag");
      }
      const popmFrames = id3v2Tag.getFramesByClassType<Id3v2PopularimeterFrame>(
        Id3v2FrameClassType.PopularimeterFrame,
      );
      expect(popmFrames.length).toBe(1);
      expect(popmFrames[0].user).toBe("dj@raga.test");
      expect(popmFrames[0].rating).toBe(Math.ceil((80 / 100) * 255));
    } finally {
      file.dispose();
    }
  });

  it("updates BPM and Genre tags on real CC0 MP3 clip without corrupting existing tags", () => {
    writeAudioFileTag({
      fileLocation: cc0Mp3Copy,
      requestId: "req-7",
      tagName: "BPM",
      userEmail: undefined,
      value: 122,
    });
    writeAudioFileTag({
      fileLocation: cc0Mp3Copy,
      requestId: "req-8",
      tagName: "Genre",
      userEmail: undefined,
      value: "Synth Pop, House",
    });

    const file = TaglibFile.createFromPath(cc0Mp3Copy);
    try {
      expect(file.tag.beatsPerMinute).toBe(122);
      expect(file.tag.genres).toEqual(["Synth Pop", "House"]);
      expect(file.tag.performers).toEqual(["Mesostic"]);
    } finally {
      file.dispose();
    }
  });

  it("throws when target audio file does not exist", () => {
    expect(() => {
      writeAudioFileTag({
        fileLocation: join(workDir, "missing.mp3"),
        requestId: "req-9",
        tagName: "BPM",
        userEmail: undefined,
        value: 120,
      });
    }).toThrow();
  });

  it("throws when writing a non-string value to a string tag", () => {
    expect(() => {
      writeAudioFileTag({
        fileLocation: syntheticMp3,
        requestId: "req-10",
        tagName: "Title",
        userEmail: undefined,
        value: 12345,
      });
    }).toThrow(/Invalid value for 'Title' tag/);
  });
});
