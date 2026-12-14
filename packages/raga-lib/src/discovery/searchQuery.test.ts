import assert from "node:assert";
import { describe, test } from "node:test";

import { buildBandcampSearchUrl, buildDiscoverySearchQuery } from "./searchQuery.js";
import { parseTitleClauses } from "./titleClauses.js";

void describe("parseTitleClauses & buildDiscoverySearchQuery", () => {
  void test("matches every verified spec example and precedence test case", () => {
    assert.strictEqual(
      buildDiscoverySearchQuery("Maurizio", 'M04A (Full 12" Length)'),
      "Maurizio M04A",
    );
    assert.strictEqual(
      buildDiscoverySearchQuery(
        "Francis Harris",
        "You Can Always Leave (Curtains) [feat. Gry Bagøien] [DJ Sprinkles Remix]",
      ),
      "Francis Harris You Can Always Leave Curtains DJ Sprinkles Remix",
    );
    assert.strictEqual(
      buildDiscoverySearchQuery("Dizzy Gillespie", "Tin Tin Deo"),
      "Dizzy Gillespie Tin Tin Deo",
    );
    assert.strictEqual(
      buildDiscoverySearchQuery("Wilfy D,Pariah", "Victory"),
      "Wilfy D Pariah Victory",
    );
    assert.strictEqual(buildDiscoverySearchQuery("Artist", "Track (Radio Edit)"), "Artist Track");
    assert.strictEqual(buildDiscoverySearchQuery("Artist", 'Track (12" Version)'), "Artist Track");
    assert.strictEqual(
      buildDiscoverySearchQuery("Artist", "Track (Dub Version)"),
      "Artist Track Dub Version",
    );
    assert.strictEqual(
      buildDiscoverySearchQuery("Artist", "Track (Deep Clean Dub)"),
      "Artist Track Deep Clean Dub",
    );
    assert.strictEqual(buildDiscoverySearchQuery("Artist", "Track - Single"), "Artist Track");
    assert.strictEqual(buildDiscoverySearchQuery("Artist", "Track - EP"), "Artist Track");
  });

  void test("does not mangle whole words like 'with' inside non-leading clauses or 'clean' inside version clauses", () => {
    assert.strictEqual(
      buildDiscoverySearchQuery("Artist", "Track (Interlude with Strings)"),
      "Artist Track Interlude with Strings",
    );
    assert.strictEqual(
      buildDiscoverySearchQuery("Artist", "Track (with Guest Vocalist)"),
      "Artist Track",
    );
    assert.strictEqual(
      buildDiscoverySearchQuery("Artist", "Track (2023 Remastered)"),
      "Artist Track",
    );
    assert.strictEqual(buildDiscoverySearchQuery("Artist", "Track (Original Mix)"), "Artist Track");
    assert.strictEqual(
      buildDiscoverySearchQuery("Artist", "Track (Extended Club Mix)"),
      "Artist Track Extended Club Mix",
    );
  });

  void test("separates coreTitle and remixSignature consistently for matching", () => {
    const parsed = parseTitleClauses(
      "You Can Always Leave (Curtains) [feat. Gry Bagøien] [DJ Sprinkles Remix]",
    );
    assert.strictEqual(parsed.baseTitle, "You Can Always Leave");
    assert.deepStrictEqual(parsed.preservedClauses, ["Curtains"]);
    assert.deepStrictEqual(parsed.versionClauses, ["DJ Sprinkles Remix"]);
    assert.deepStrictEqual(parsed.strippedNoiseClauses, ["feat. Gry Bagøien"]);
    assert.strictEqual(parsed.coreTitle, "you can always leave curtains");
    assert.strictEqual(parsed.remixSignature, "dj sprinkles remix");
  });

  void test("preserves remix/version credits in mixed remaster clauses while stripping remaster noise", () => {
    const parsedRemix = parseTitleClauses("Track (DJ Sprinkles Remix - 2024 Remaster)");
    assert.strictEqual(parsedRemix.coreTitle, "track");
    assert.deepStrictEqual(parsedRemix.versionClauses, ["DJ Sprinkles Remix"]);
    assert.deepStrictEqual(parsedRemix.strippedNoiseClauses, ["2024 Remaster"]);
    assert.strictEqual(parsedRemix.remixSignature, "dj sprinkles remix");
    assert.strictEqual(
      buildDiscoverySearchQuery("Artist", "Track (DJ Sprinkles Remix - 2024 Remaster)"),
      "Artist Track DJ Sprinkles Remix",
    );

    const parsedExtended = parseTitleClauses("Track [Extended Mix - Remastered]");
    assert.strictEqual(parsedExtended.coreTitle, "track");
    assert.deepStrictEqual(parsedExtended.versionClauses, ["Extended Mix"]);
    assert.deepStrictEqual(parsedExtended.strippedNoiseClauses, ["Remastered"]);
    assert.strictEqual(parsedExtended.remixSignature, "extended mix");
  });

  void test("builds a properly URL-encoded Bandcamp search URL", () => {
    const url = buildBandcampSearchUrl("Maurizio", 'M04A (Full 12" Length)');
    assert.strictEqual(url, "https://bandcamp.com/search?q=Maurizio%20M04A");
  });
});
