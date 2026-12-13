import assert from "node:assert";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { BasicTrackDefinition } from "@adahiya/raga-types";
import ffmpeg from "fluent-ffmpeg";

import AudioFileConverter from "./audioFileConverter.js";

interface SyntheticFixturesModule {
  resolveTestFfmpegBinary: () => string;
  generateClickTrack: (options: {
    outputPath: string;
    bpm: number;
    durationSec?: number;
    format?: "mp3" | "wav" | "aiff" | "flac";
    tags?: Record<string, string | number | undefined>;
  }) => string;
}

const currentDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(currentDir, "../../../..");

async function loadSyntheticFixtures(): Promise<SyntheticFixturesModule> {
  const modPath = pathToFileURL(join(repoRoot, "test-fixtures", "synthetic.mjs")).href;
  return (await import(modPath)) as SyntheticFixturesModule;
}

void describe("AudioFileConverter (integration)", () => {
  let workDir: string | undefined;
  let converterTempDir: string;
  let aiffPath: string;
  let converter: AudioFileConverter | undefined;

  before(async () => {
    const synthetic = await loadSyntheticFixtures();
    const ffmpegBin = synthetic.resolveTestFfmpegBinary();
    if (ffmpegBin !== "ffmpeg") {
      ffmpeg.setFfmpegPath(ffmpegBin);
    }

    workDir = mkdtempSync(join(tmpdir(), "raga-lib-converter-test-"));
    converterTempDir = join(workDir, "converted");
    aiffPath = synthetic.generateClickTrack({
      outputPath: join(workDir, "click-120.aiff"),
      bpm: 120,
      durationSec: 2,
      format: "aiff",
    });
    converter = new AudioFileConverter({ ffmpeg, temporaryOutputDir: converterTempDir });
  });

  after(() => {
    converter?.cleanup();
    if (workDir !== undefined && existsSync(workDir)) {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  void test("converts AIFF to MP3 in per-instance temporary dir, caches, supports force, lists, and cleans up", async () => {
    assert.ok(converter !== undefined);
    const activeConverter = converter;
    const trackDef: BasicTrackDefinition = {
      "Track ID": 42,
      "Persistent ID": "TRACK00000000042",
      Location: pathToFileURL(aiffPath).href,
    };

    const outputPath = await activeConverter.convertAudioFileToMP3(trackDef, {
      codec: "libmp3lame",
      outputDirKind: "temporary",
    });

    assert.strictEqual(existsSync(outputPath), true);
    assert.strictEqual(outputPath.startsWith(converterTempDir), true);
    assert.strictEqual(outputPath.endsWith("click-120.mp3"), true);

    const bytes = readFileSync(outputPath);
    assert.ok(bytes.length > 1000, "Converted MP3 should be non-empty");
    // Valid MP3 starts with ID3 header ("ID3") or MPEG frame sync (0xFF 0xFB/0xF3/0xF2)
    const hasId3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
    const hasMpegSync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
    assert.ok(hasId3 || hasMpegSync, "Output file should have valid MP3/ID3 header");

    const firstMtime = statSync(outputPath).mtimeMs;

    // Cache hit when force is false
    const cachedPath = await activeConverter.convertAudioFileToMP3(trackDef, {
      codec: "libmp3lame",
      outputDirKind: "temporary",
      force: false,
    });
    assert.strictEqual(cachedPath, outputPath);
    assert.strictEqual(statSync(outputPath).mtimeMs, firstMtime);

    // getAllConvertedMP3s lists the converted track
    const allConverted = activeConverter.getAllConvertedMP3s();
    assert.strictEqual(allConverted["42"], outputPath);

    // Force re-conversion replaces existing file contents with a fresh MP3
    writeFileSync(outputPath, "corrupted-placeholder");
    assert.strictEqual(readFileSync(outputPath, "utf8"), "corrupted-placeholder");

    const forcedPath = await activeConverter.convertAudioFileToMP3(trackDef, {
      codec: "libmp3lame",
      outputDirKind: "temporary",
      force: true,
    });
    assert.strictEqual(forcedPath, outputPath);
    const forcedBytes = readFileSync(forcedPath);
    assert.ok(forcedBytes.length > 1000, "Forced re-conversion should overwrite placeholder");
    const forcedHasId3 =
      forcedBytes[0] === 0x49 && forcedBytes[1] === 0x44 && forcedBytes[2] === 0x33;
    const forcedHasMpegSync = forcedBytes[0] === 0xff && (forcedBytes[1] & 0xe0) === 0xe0;
    assert.ok(
      forcedHasId3 || forcedHasMpegSync,
      "Forced re-conversion should produce valid MP3/ID3 header",
    );

    // cleanup() removes temporaryOutputDir
    activeConverter.cleanup();
    assert.strictEqual(existsSync(converterTempDir), false);
  });
});
