import { normalizeSearchText } from "../native-library/pathUtils.js";

export interface ParsedTitleClauses {
  /** Title text outside all (...) and [...] clauses, minus trailing "- Single" / "- EP". */
  baseTitle: string;
  /** Unrecognized non-noise, non-version clauses kept intact (e.g. "Curtains"). */
  preservedClauses: string[];
  /** DJ-critical version/remix clauses (e.g. "DJ Sprinkles Remix", "Dub Version"). */
  versionClauses: string[];
  /** Stripped noise clauses (e.g. "feat. Gry Bagøien", "Full 12\" Length", "Radio Edit"). */
  strippedNoiseClauses: string[];
  /** Normalized canonical core title: normalizeSearchText([baseTitle, ...preservedClauses]). */
  coreTitle: string;
  /** Normalized remix/version signature: normalizeSearchText(versionClauses). */
  remixSignature: string;
}

const BRACKET_CLAUSE_RE = /\(([^()]+)\)|\[([^[\]]+)\]/g;

/**
 * Linear-time strip of trailing "- Single" or "- EP" release suffixes
 * without regex backtracking on repeated whitespace.
 */
function stripTrailingReleaseSuffix(input: string): string {
  const trimmed = input.trim();
  const lower = trimmed.toLowerCase();
  let cut = -1;
  if (lower.endsWith("single")) {
    cut = trimmed.length - "single".length;
  } else if (lower.endsWith("ep")) {
    cut = trimmed.length - "ep".length;
  } else {
    return trimmed;
  }
  let idx = cut - 1;
  while (idx >= 0 && /\s/.test(trimmed[idx])) {
    idx -= 1;
  }
  if (idx < 0 || trimmed[idx] !== "-") {
    return trimmed;
  }
  return trimmed.slice(0, idx).trimEnd();
}

// Step 1: Whole-phrase / leading-keyword noise (evaluated strictly BEFORE Step 2 version keywords)
const LEADING_FEAT_RE = /^(?:feat\.?|ft\.?|featuring|with)\b/i;
const WHOLE_CLAUSE_NOISE_RE =
  /^(?:radio\s+edit|original\s+mix|album\s+version|12["″]?\s+version|full\s+12["″]?\s+length|bonus\s+track|single|ep|explicit|clean)$/i;
const WHOLE_REMASTER_NOISE_RE = /^(?:\d{4}\s+)?remaster(?:ed)?(?:\s+version)?$/i;

// Step 2: DJ-critical version/remix clauses (whole-word matching)
const VERSION_KEYWORD_RE =
  /\b(?:remix|rmx|edit|dub|rework|bootleg|vip|refix|re-edit|extended|club\s+mix|instrumental|acapella|version)\b/i;

function collapseWhitespace(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

/**
 * Splits a mixed bracket clause on dash separators (" - ", " – ", " — ")
 * so remaster sub-parts like "(DJ Sprinkles Remix - 2024 Remaster)" can be
 * stripped without losing the remix/version credit.
 */
function stripRemasterSubParts(inner: string): { kept: string; stripped: string[] } {
  const parts = inner.split(/\s+[-–—]\s+/);
  if (parts.length <= 1) {
    return { kept: inner, stripped: [] };
  }
  const keptParts: string[] = [];
  const stripped: string[] = [];
  for (const part of parts) {
    const trimmed = collapseWhitespace(part);
    if (trimmed.length === 0) {
      continue;
    }
    if (WHOLE_REMASTER_NOISE_RE.test(trimmed)) {
      stripped.push(trimmed);
    } else {
      keptParts.push(trimmed);
    }
  }
  return { kept: keptParts.join(" - "), stripped };
}

/**
 * Shared title clause parser used by both Bandcamp/Nicotine+ search query cleaning
 * and Discovery-to-Library track matching so core titles and version signatures never diverge.
 *
 * Strictly ordered precedence:
 *   1. Whole-phrase / leading-keyword noise (STRIP)
 *   2. DJ-critical version/remix keywords (KEEP as versionClauses, stripping any remaster sub-part)
 *   3. Unrecognized clauses (DEFAULT: KEEP as preservedClauses)
 */
export function parseTitleClauses(rawTitle: string): ParsedTitleClauses {
  const withoutReleaseSuffix = stripTrailingReleaseSuffix(rawTitle);

  const preservedClauses: string[] = [];
  const versionClauses: string[] = [];
  const strippedNoiseClauses: string[] = [];

  const baseRaw = withoutReleaseSuffix.replace(
    BRACKET_CLAUSE_RE,
    (_full, parenInner: string | undefined, squareInner: string | undefined) => {
      const inner = collapseWhitespace(parenInner ?? squareInner ?? "");
      if (inner.length === 0) {
        return " ";
      }

      if (
        LEADING_FEAT_RE.test(inner) ||
        WHOLE_CLAUSE_NOISE_RE.test(inner) ||
        WHOLE_REMASTER_NOISE_RE.test(inner)
      ) {
        strippedNoiseClauses.push(inner);
        return " ";
      }

      if (VERSION_KEYWORD_RE.test(inner)) {
        const { kept, stripped } = stripRemasterSubParts(inner);
        if (stripped.length > 0) {
          strippedNoiseClauses.push(...stripped);
        }
        if (kept.length > 0) {
          versionClauses.push(kept);
        }
        return " ";
      }

      preservedClauses.push(inner);
      return " ";
    },
  );

  const baseTitle = collapseWhitespace(baseRaw);
  const coreTitle = normalizeSearchText([baseTitle, ...preservedClauses].filter(Boolean).join(" "));
  const remixSignature = normalizeSearchText(versionClauses.join(" "));

  return {
    baseTitle,
    preservedClauses,
    versionClauses,
    strippedNoiseClauses,
    coreTitle,
    remixSignature,
  };
}
