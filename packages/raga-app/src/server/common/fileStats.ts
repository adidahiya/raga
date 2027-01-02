/**
 * Truncates filesystem `mtimeMs` consistently across `reconcileScope`, `tagService`,
 * `artworkPipeline`, and `importSwinsianXml` so sub-millisecond fractional timestamps
 * never trigger false staleness checks or redundant streamhash re-checks.
 */
export function truncateMtimeMs(mtimeMs: number): number {
  return Math.trunc(mtimeMs);
}
