import assert from "node:assert";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  canonicalizeGenre,
  convertSwinsianPersistentIdToHex,
  formatFromExtension,
  kindFromFormat,
  normalizeSearchText,
  resolveVolumePath,
  toLocationKey,
  toMusicAppFileUrl,
} from "./pathUtils.js";

void describe("native-library pathUtils", () => {
  void test("toLocationKey normalizes NFD/NFC and case for HFS+ uniqueness", () => {
    const nfd = "/Volumes/DJ_SSD/Cafe\u0301/Track.AIFF";
    const nfc = "/Volumes/DJ_SSD/Caf\u00e9/track.aiff";
    assert.strictEqual(toLocationKey(nfd), toLocationKey(nfc));
  });

  void test("resolveVolumePath extracts external volume mount root or /", () => {
    assert.strictEqual(resolveVolumePath("/Volumes/DJ_SSD/House/track.aiff"), "/Volumes/DJ_SSD");
    assert.strictEqual(resolveVolumePath("/Volumes/My Drive/sub/a.mp3"), "/Volumes/My Drive");
    assert.strictEqual(resolveVolumePath("/Users/adi/Music/track.mp3"), "/");
  });

  void test("toMusicAppFileUrl round-trips NFD accents, &, #, and spaces", () => {
    const urls = [
      "file:///Volumes/DJ_SSD/Cafe%CC%81%20&%20Club%20%231.aiff",
      "file:///Volumes/DJ_SSD/Deep%20House/01%20-%20Track%20(Original%20Mix).mp3",
      "file:///Users/adi/Music/E%CC%81dit%20%232%20&%20Dub.flac",
    ];
    for (const url of urls) {
      assert.strictEqual(toMusicAppFileUrl(fileURLToPath(url)), url);
    }
  });

  void test("normalizeSearchText strips diacritics and collapses whitespace", () => {
    assert.strictEqual(normalizeSearchText("  Édit   du  Café  "), "edit du cafe");
    assert.strictEqual(normalizeSearchText("Cafe\u0301"), "cafe");
  });

  void test("canonicalizeGenre trims and wraps normalized tokens", () => {
    assert.deepStrictEqual(canonicalizeGenre(" House ,  Deep House , "), {
      display: "House, Deep House",
      normalized: ",house,deep house,",
    });
    assert.deepStrictEqual(canonicalizeGenre("   "), {
      display: "",
      normalized: "",
    });
  });

  void test("formatFromExtension and kindFromFormat map supported audio formats", () => {
    assert.strictEqual(formatFromExtension("/a/b.AIF"), "aiff");
    assert.strictEqual(formatFromExtension("/a/b.aiff"), "aiff");
    assert.strictEqual(formatFromExtension("/a/b.FLAC"), "flac");
    assert.strictEqual(formatFromExtension("/a/b.wav"), "wav");
    assert.strictEqual(kindFromFormat("aiff"), "AIFF audio file");
    assert.strictEqual(kindFromFormat("mp3"), "MPEG audio file");
    assert.strictEqual(kindFromFormat("flac"), "FLAC audio file");
    assert.strictEqual(kindFromFormat("wav"), "WAV audio file");
  });

  void test("convertSwinsianPersistentIdToHex matches legacy parseInt(id, 10).toString(16) parity", () => {
    // 11259375 === 0xabcdef
    assert.strictEqual(convertSwinsianPersistentIdToHex("11259375"), "0000000000abcdef");
    // 2^53 + 1 rounds to 2^53 in JS Number, matching legacy Raga exports for Rekordbox continuity
    assert.strictEqual(convertSwinsianPersistentIdToHex("9007199254740993"), "0020000000000000");
    assert.strictEqual(
      convertSwinsianPersistentIdToHex("12345678901234567890"),
      "ab54a98ceb1f0800",
    );
  });
});
