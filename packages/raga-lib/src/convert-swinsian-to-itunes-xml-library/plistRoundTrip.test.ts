import assert from "node:assert";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import convertSwinsianToItunesXmlLibrary from "./index.js";
import loadSwinsianLibrary from "./loadSwinsianLibrary.js";
import serializeLibraryPlist from "./serializeLibraryPlist.js";

interface SyntheticFixturesModule {
  generateSwinsianLibraryXml: (options: {
    outputPath: string;
    musicFolder: string;
    tracks: {
      id: number;
      persistentId: string;
      name: string;
      artist: string;
      bpm?: number;
      location: string;
    }[];
  }) => string;
}

const currentDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(currentDir, "../../../..");
const cc0AudioDir = join(repoRoot, "test-fixtures", "audio");

async function loadSyntheticFixtures(): Promise<SyntheticFixturesModule> {
  const modPath = pathToFileURL(join(repoRoot, "test-fixtures", "synthetic.mjs")).href;
  return (await import(modPath)) as SyntheticFixturesModule;
}

void describe("Swinsian XML plist round-trip (integration)", () => {
  let workDir: string;
  let plistPath: string;

  before(async () => {
    const synthetic = await loadSyntheticFixtures();
    workDir = mkdtempSync(join(tmpdir(), "raga-lib-plist-test-"));
    plistPath = synthetic.generateSwinsianLibraryXml({
      outputPath: join(workDir, "swinsian.xml"),
      musicFolder: cc0AudioDir,
      tracks: [
        {
          id: 1,
          persistentId: "track-cc0-mp3-001",
          name: "Synth Pop With 4 on the Floor",
          artist: "Mesostic",
          bpm: 120,
          location: join(cc0AudioDir, "synth-pop-4otf.mp3"),
        },
        {
          id: 2,
          persistentId: "track-cc0-flac-002",
          name: "Ambient Music Test",
          artist: "Wilfredo Rodriguez",
          location: join(cc0AudioDir, "ambient-ck61.flac"),
        },
      ],
    });
  });

  after(() => {
    if (existsSync(workDir)) {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  void test("loads Swinsian XML, converts to iTunes/Rekordbox XML, and serializes cleanly", () => {
    const loaded = loadSwinsianLibrary(plistPath);
    assert.strictEqual(Object.keys(loaded.Tracks).length, 2);
    assert.strictEqual(loaded.Tracks[1].Name, "Synth Pop With 4 on the Floor");
    assert.strictEqual(loaded.Tracks[1].BPM, 120);
    assert.strictEqual(loaded.Tracks[2].BPM, undefined);

    const converted = convertSwinsianToItunesXmlLibrary(loaded);
    assert.strictEqual(converted.Tracks[1]["Persistent ID"].length, 16);
    assert.strictEqual(converted.Playlists.length, 1);

    const serialized = serializeLibraryPlist(converted);
    assert.ok(serialized.includes('<plist version="1.0">'));
    assert.ok(serialized.includes("Synth Pop With 4 on the Floor"));

    const roundTripPath = join(workDir, "roundtrip.xml");
    writeFileSync(roundTripPath, serialized, "utf8");
    const reloaded = loadSwinsianLibrary(roundTripPath);
    assert.strictEqual(reloaded.Tracks[1].Name, "Synth Pop With 4 on the Floor");
    assert.strictEqual(reloaded.Tracks[1].BPM, 120);
  });
});
