import type { GetDiscogsGenresErrorBody, GetDiscogsGenresResponseBody } from "@adahiya/raga-types";
import type { Handler, Request, Response } from "@tinyhttp/app";
import type { Client as Discogs, SearchResult } from "disconnect";

import { log } from "../common/serverLogger";

/**
 * Discogs allows 60 authenticated requests/min (1 req/1000ms).
 * Space requests to ~52 req/min so batches stay safely below the limit.
 */
const DEFAULT_MIN_REQUEST_INTERVAL_MS = 1_150;
const BASE_RATE_LIMIT_COOLDOWN_MS = 15_000;
const MAX_RATE_LIMIT_COOLDOWN_MS = 60_000;

export interface DiscogsGenresHandlerOptions {
  minIntervalMs?: number;
}

/**
 * Serializes outgoing Discogs calls with a minimum spacing and honors 429 cooldowns
 * so rapid or concurrent requests never burst past Discogs's rate limit.
 */
class DiscogsRateLimiter {
  private chain: Promise<void> = Promise.resolve();
  private lastCallAt = 0;
  private cooldownUntil = 0;
  private consecutiveRateLimits = 0;

  constructor(private readonly minIntervalMs: number) {}

  schedule<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const run = async (): Promise<T> => {
      if (signal?.aborted) {
        throw new Error("Request aborted");
      }

      const now = Date.now();
      const nextAllowedAt = Math.max(this.lastCallAt + this.minIntervalMs, this.cooldownUntil);
      const waitMs = nextAllowedAt - now;
      if (waitMs > 0) {
        await delay(waitMs, signal);
      }

      if (signal?.aborted) {
        throw new Error("Request aborted");
      }

      this.lastCallAt = Date.now();
      const result = await fn();
      this.consecutiveRateLimits = 0;
      return result;
    };

    const resultPromise = this.chain.then(run, run);
    this.chain = resultPromise.then(
      () => undefined,
      () => undefined,
    );
    return resultPromise;
  }

  recordRateLimit(): number {
    this.consecutiveRateLimits += 1;
    const backoffMs = Math.min(
      MAX_RATE_LIMIT_COOLDOWN_MS,
      BASE_RATE_LIMIT_COOLDOWN_MS * 2 ** (this.consecutiveRateLimits - 1),
    );
    this.cooldownUntil = Math.max(this.cooldownUntil, Date.now() + backoffMs);
    return backoffMs;
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Request aborted"));
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Request aborted"));
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function extractFirstGenres(results: readonly SearchResult[]): string[] {
  for (const item of results) {
    if (!Array.isArray(item.genre)) {
      continue;
    }

    const genres: string[] = [];
    for (const rawGenre of item.genre) {
      const trimmed = rawGenre.trim();
      if (trimmed.length > 0 && !genres.includes(trimmed)) {
        genres.push(trimmed);
      }
    }

    if (genres.length > 0) {
      return genres;
    }
  }

  return [];
}

function getUpstreamStatusCode(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "statusCode" in err) {
    const code = (err as { statusCode?: unknown }).statusCode;
    if (typeof code === "number") {
      return code;
    }
  }
  return undefined;
}

export function getDiscogsGenresRequestHandler(
  discogs: Discogs | null,
  options: DiscogsGenresHandlerOptions = {},
): Handler {
  const rateLimiter = new DiscogsRateLimiter(
    options.minIntervalMs ?? DEFAULT_MIN_REQUEST_INTERVAL_MS,
  );

  return async (req: Request, res: Response) => {
    let { artist, track } = req.query;

    if (Array.isArray(artist)) {
      log.warn(`Received artist array: [${artist.join(", ")}], picking the first one`);
      artist = artist[0];
    }

    if (Array.isArray(track)) {
      log.warn(`Received track array: [${track.join(", ")}], picking the first one`);
      track = track[0];
    }

    const trimmedArtist = artist?.trim() ?? "";
    const trimmedTrack = track?.trim() ?? "";

    if (trimmedArtist.length === 0 || trimmedTrack.length === 0) {
      res.status(400).json({
        error: "Artist and track are required",
        code: "MISSING_PARAMS",
      } satisfies GetDiscogsGenresErrorBody);
      return;
    }

    if (!discogs) {
      res.status(503).json({
        error:
          "Discogs client not initialized (set DISCOGS_CONSUMER_KEY and DISCOGS_CONSUMER_SECRET)",
        code: "NOT_CONFIGURED",
      } satisfies GetDiscogsGenresErrorBody);
      return;
    }

    const abortController = new AbortController();
    const handleClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    req.on("close", handleClose);

    try {
      const searchResults = await rateLimiter.schedule(
        () =>
          discogs.database().search({
            artist: trimmedArtist,
            track: trimmedTrack,
            type: "release",
          }),
        abortController.signal,
      );

      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }

      const genres = extractFirstGenres(searchResults.results);
      if (genres.length > 0) {
        res.status(200).json({ genres } satisfies GetDiscogsGenresResponseBody);
      } else {
        res.status(404).json({
          error: "No Discogs genres found",
          code: "NOT_FOUND",
        } satisfies GetDiscogsGenresErrorBody);
      }
    } catch (err: unknown) {
      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }

      const message = err instanceof Error ? err.message : "Failed to fetch Discogs genres";
      const statusCode = getUpstreamStatusCode(err);

      if (statusCode === 429) {
        const retryAfterMs = rateLimiter.recordRateLimit();
        log.warn(
          `Discogs API rate limit hit for ${trimmedArtist} - ${trimmedTrack}, backing off for ${retryAfterMs.toString()}ms`,
        );
        res.setHeader("Retry-After", Math.ceil(retryAfterMs / 1000).toString());
        res.status(429).json({
          error: message,
          code: "RATE_LIMITED",
          retryAfterMs,
        } satisfies GetDiscogsGenresErrorBody);
        return;
      }

      if (statusCode === 401 || statusCode === 403) {
        log.error(`Discogs API authentication failed (${statusCode.toString()}): ${message}`);
        res.status(401).json({
          error: message,
          code: "AUTH_FAILED",
        } satisfies GetDiscogsGenresErrorBody);
        return;
      }

      if (statusCode === 404) {
        res.status(404).json({
          error: "No Discogs genres found",
          code: "NOT_FOUND",
        } satisfies GetDiscogsGenresErrorBody);
        return;
      }

      log.error(`Discogs API error for ${trimmedArtist} - ${trimmedTrack}: ${message}`);
      res.status(502).json({
        error: message,
        code: "UPSTREAM_ERROR",
      } satisfies GetDiscogsGenresErrorBody);
    } finally {
      req.off("close", handleClose);
    }
  };
}
