const COMBINING_DIACRITICS_RE = /[\u0300-\u036f]/g;
const WHITESPACE_RE = /\s+/g;

/**
 * Pure, browser-safe search/matching text normalizer:
 * NFKD-decomposes, strips combining diacritics, lowercases, and collapses whitespace.
 */
export function normalizeSearchText(input: string): string {
  return input
    .normalize("NFKD")
    .replace(COMBINING_DIACRITICS_RE, "")
    .toLowerCase()
    .replace(WHITESPACE_RE, " ")
    .trim();
}
