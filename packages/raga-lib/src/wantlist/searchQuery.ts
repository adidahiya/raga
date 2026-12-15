import { parseTitleClauses } from "./titleClauses.js";

export type WantlistSearchTarget = "bandcamp" | "nicotine";

function cleanSearchTokens(input: string, replaceCommas: boolean): string {
  let out = input.replace(/["″“”]/g, " ");
  if (replaceCommas) {
    out = out.replace(/,/g, " ");
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Builds a smart-cleaned search query for Bandcamp or Nicotine+ (Soulseek)
 * using the shared `parseTitleClauses` precedence rules.
 */
export function buildWantlistSearchQuery(
  artist: string,
  title: string,
  target: WantlistSearchTarget = "nicotine",
): string {
  const parsed = parseTitleClauses(title);
  const titleParts = [parsed.baseTitle, ...parsed.preservedClauses, ...parsed.versionClauses]
    .filter((part) => part.length > 0)
    .join(" ");

  const cleanArtist = cleanSearchTokens(artist, true);
  const cleanTitle = cleanSearchTokens(titleParts, target === "nicotine");
  return [cleanArtist, cleanTitle].filter((part) => part.length > 0).join(" ");
}

/**
 * Builds a Bandcamp search URL for a Wantlist item.
 */
export function buildBandcampSearchUrl(artist: string, title: string): string {
  const query = buildWantlistSearchQuery(artist, title, "bandcamp");
  return `https://bandcamp.com/search?q=${encodeURIComponent(query)}`;
}
