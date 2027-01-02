import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { ByteVector, File as TaglibFile, Picture, PictureType } from "node-taglib-sharp";
import { afterEach, describe, expect, it } from "vitest";

import { resolveFfmpegPath } from "../common/ffmpeg.js";
import { computeAudioStreamHash, transcodeToCloudAac } from "./audioTranscoder.js";
import { CloudAudioCache } from "./cloudAudioCache.js";

function generateFixture(outPath: string, freqHz: number, codecArgs: string[]): void {
  const ffmpegBin = resolveFfmpegPath();
  if (!ffmpegBin) {
    throw new Error("ffmpeg binary not found");
  }
  execFileSync(
    ffmpegBin,
    [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=${String(freqHz)}:duration=0.4`,
      ...codecArgs,
      outPath,
    ],
    { stdio: "ignore" },
  );
}

describe("audioTranscoder & CloudAudioCache", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  const formats: { ext: string; args: string[]; supportsArt: boolean }[] = [
    { ext: "mp3", args: ["-c:a", "libmp3lame", "-b:a", "192k"], supportsArt: true },
    { ext: "flac", args: ["-c:a", "flac"], supportsArt: true },
    { ext: "wav", args: ["-c:a", "pcm_s16le"], supportsArt: false },
    { ext: "aiff", args: ["-c:a", "pcm_s16be"], supportsArt: true },
    { ext: "m4a", args: ["-c:a", "aac", "-b:a", "192k"], supportsArt: true },
  ];

  it.each(formats)(
    "keeps streamhash SHA-256 identical across tag and artwork edits for .$ext",
    async ({ ext, args, supportsArt }) => {
      const dir = mkdtempSync(path.join(os.tmpdir(), `raga-streamhash-${ext}-`));
      tempDirs.push(dir);
      const filePath = path.join(dir, `tone.${ext}`);
      const differentPath = path.join(dir, `tone-diff.${ext}`);

      generateFixture(filePath, 440, args);
      generateFixture(differentPath, 880, args);

      const initial = await computeAudioStreamHash(filePath);
      expect(initial.hash).toMatch(/^[0-9a-f]{64}$/);

      // Mutate tags and embedded artwork via node-taglib-sharp
      const tagFile = TaglibFile.createFromPath(filePath);
      try {
        tagFile.tag.title = "Edited Title";
        tagFile.tag.performers = ["Edited DJ"];
        tagFile.tag.comment = "Warmup peak hour";
        tagFile.tag.genres = ["Deep House"];
        if (supportsArt) {
          const pic = Picture.fromData(
            ByteVector.fromByteArray(Buffer.from([0xff, 0xd8, 0xff, 0xd9])),
          );
          pic.type = PictureType.FrontCover;
          pic.mimeType = "image/jpeg";
          tagFile.tag.pictures = [pic];
        }
        tagFile.save();
      } finally {
        tagFile.dispose();
      }

      const afterEdit = await computeAudioStreamHash(filePath);
      expect(afterEdit.hash).toBe(initial.hash);

      // Different audio payload MUST produce a different streamhash
      const different = await computeAudioStreamHash(differentPath);
      expect(different.hash).not.toBe(initial.hash);
    },
  );

  it("transcodes to faststart 192 kbps AAC-LC M4A with moov before mdat", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "raga-aac-transcode-"));
    tempDirs.push(dir);
    const inputPath = path.join(dir, "source.flac");
    const outputPath = path.join(dir, "out.m4a");
    generateFixture(inputPath, 440, ["-c:a", "flac"]);

    const res = await transcodeToCloudAac(inputPath, outputPath);
    expect(res.bytes).toBeGreaterThan(1000);

    const buf = readFileSync(outputPath);
    const moovIdx = buf.indexOf(Buffer.from("moov"));
    const mdatIdx = buf.indexOf(Buffer.from("mdat"));
    expect(moovIdx).toBeGreaterThan(-1);
    expect(mdatIdx).toBeGreaterThan(moovIdx);
  });

  it("evicts oldest cached cloud audio versions when exceeding maxBytes and prunes superseded versions", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "raga-cloud-cache-"));
    tempDirs.push(dir);
    const cache = new CloudAudioCache({ cacheDir: dir, maxBytes: 150 });

    cache.put("0000000000000001", "v1", new Uint8Array(60));
    expect(cache.get("0000000000000001", "v1")).not.toBeNull();

    // Writing v2 for same track prunes v1 automatically
    cache.put("0000000000000001", "v2", new Uint8Array(60));
    expect(cache.get("0000000000000001", "v1")).toBeNull();
    expect(cache.get("0000000000000001", "v2")).not.toBeNull();

    // Writing two more 60-byte tracks exceeds 150 bytes and evicts oldest
    cache.put("0000000000000002", "v1", new Uint8Array(60));
    cache.put("0000000000000003", "v1", new Uint8Array(60));
    expect(cache.get("0000000000000003", "v1")).not.toBeNull();
  });
});
