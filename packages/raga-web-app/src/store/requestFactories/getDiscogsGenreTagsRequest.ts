import type {
  GetDiscogsGenresErrorBody,
  GetDiscogsGenresRequestParams,
  GetDiscogsGenresResponseBody,
  TrackDefinition,
} from "@adahiya/raga-types";
import { AudioFilesServerRoutes as Routes } from "@adahiya/raga-types";
import { call, type Operation } from "effection";
import { Roarr as log } from "roarr";

import { DISCOGS_GENRES_REQUEST_TIMEOUT } from "../../common/constants";

export type GetDiscogsGenresResult =
  | { status: "found"; genres: string[] }
  | { status: "not_found" }
  | { status: "not_configured"; message: string }
  | { status: "auth_failed"; message: string }
  | { status: "rate_limited"; message: string; retryAfterMs?: number }
  | { status: "error"; message: string; retryable: boolean };

export interface GetDiscogsGenreTagsRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

function parseRetryAfterHeaderMs(headerValue: string | null): number | undefined {
  if (headerValue == null || headerValue.trim() === "") {
    return undefined;
  }

  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.round(seconds * 1000);
  }

  const dateMs = Date.parse(headerValue);
  if (!Number.isNaN(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) {
      return delta;
    }
  }

  return undefined;
}

async function parseJsonSafe<T>(res: Response): Promise<T | undefined> {
  try {
    return (await res.json()) as T;
  } catch {
    return undefined;
  }
}

export default function* getDiscogsGenreTagsRequest(
  serverBaseURL: string,
  { Artist = "", Name = "" }: TrackDefinition,
  options: GetDiscogsGenreTagsRequestOptions = {},
): Operation<GetDiscogsGenresResult> {
  const { signal: externalSignal, timeoutMs = DISCOGS_GENRES_REQUEST_TIMEOUT } = options;
  const params = new URLSearchParams({
    artist: Artist,
    track: Name,
  } satisfies GetDiscogsGenresRequestParams);

  return yield* call(async (): Promise<GetDiscogsGenresResult> => {
    const controller = new AbortController();
    const TIMEOUT_REASON = "timeout";

    const handleExternalAbort = () => {
      controller.abort();
    };

    if (externalSignal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    externalSignal?.addEventListener("abort", handleExternalAbort, { once: true });

    const timeoutHandle = setTimeout(() => {
      controller.abort(TIMEOUT_REASON);
    }, timeoutMs);

    try {
      const res = await fetch(`${serverBaseURL}${Routes.GET_DISCOGS_GENRES}?${params.toString()}`, {
        method: "GET",
        signal: controller.signal,
      });

      if (res.ok) {
        const json = await parseJsonSafe<Partial<GetDiscogsGenresResponseBody>>(res);
        if (!Array.isArray(json?.genres) || !json.genres.every((g) => typeof g === "string")) {
          return { status: "error", message: "Invalid Discogs genre response", retryable: true };
        }
        const genres = json.genres.map((g) => g.trim()).filter((g) => g.length > 0);

        if (genres.length === 0) {
          log.info(`[client] No Discogs genres found for ${Artist} - ${Name}`);
          return { status: "not_found" };
        }

        log.info(`[client] got Discogs genres for ${Artist} - ${Name}: ${genres.join(", ")}`);
        return { status: "found", genres };
      }

      const errorBody = await parseJsonSafe<Partial<GetDiscogsGenresErrorBody>>(res);
      const message = errorBody?.error ?? `HTTP ${res.status.toString()}`;
      const code = errorBody?.code;

      if (res.status === 404 || code === "NOT_FOUND") {
        log.info(`[client] No Discogs genres found for ${Artist} - ${Name}`);
        return { status: "not_found" };
      }

      if (code === "NOT_CONFIGURED") {
        log.error(`[client] Discogs API not configured: ${message}`);
        return { status: "not_configured", message };
      }

      if (res.status === 401 || res.status === 403 || code === "AUTH_FAILED") {
        log.error(`[client] Discogs API authentication failed: ${message}`);
        return { status: "auth_failed", message };
      }

      if (res.status === 429 || code === "RATE_LIMITED") {
        const retryAfterMs =
          typeof errorBody?.retryAfterMs === "number" && errorBody.retryAfterMs > 0
            ? errorBody.retryAfterMs
            : parseRetryAfterHeaderMs(res.headers.get("Retry-After"));
        log.warn(`[client] Discogs API rate limited for ${Artist} - ${Name}: ${message}`);
        return { status: "rate_limited", message, retryAfterMs };
      }

      if (res.status === 400 || code === "MISSING_PARAMS") {
        log.error(`[client] Invalid Discogs genre request for ${Artist} - ${Name}: ${message}`);
        return { status: "error", message, retryable: false };
      }

      log.error(
        `[client] Failed to get Discogs genres for ${Artist} - ${Name} (${res.status.toString()}): ${message}`,
      );
      return { status: "error", message, retryable: res.status >= 500 };
    } catch (e: unknown) {
      if (externalSignal?.aborted) {
        throw e;
      }

      if (controller.signal.aborted && controller.signal.reason === TIMEOUT_REASON) {
        const message = `Timed out after ${timeoutMs.toString()}ms`;
        log.error(`[client] Discogs genre request timed out for ${Artist} - ${Name}`);
        return { status: "error", message, retryable: true };
      }

      const message = e instanceof Error ? e.message : "Network error";
      log.error(`[client] Failed to get Discogs genres for ${Artist} - ${Name}: ${message}`);
      return { status: "error", message, retryable: true };
    } finally {
      clearTimeout(timeoutHandle);
      externalSignal?.removeEventListener("abort", handleExternalAbort);
    }
  });
}
