// @vitest-environment happy-dom
import type { TrackDefinition } from "@adahiya/raga-types";
import { run } from "effection";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import getDiscogsGenreTagsRequest from "./getDiscogsGenreTagsRequest";

function makeTrack(overrides: Partial<TrackDefinition> = {}): TrackDefinition {
  return {
    "Track ID": 1,
    "Persistent ID": "PID-1",
    Name: "Windowlicker",
    Artist: "Aphex Twin",
    Album: "Windowlicker",
    Size: 10_000_000,
    "Total Time": 240_000,
    "Bit Rate": 320,
    "Sample Rate": 44_100,
    Rating: 80,
    "Track Type": "File",
    Location: "file:///music/1.mp3",
    ...overrides,
  };
}

describe("getDiscogsGenreTagsRequest", () => {
  const originalFetch = globalThis.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("returns found genres trimmed on 200 OK", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ genres: [" Electronic ", "", "IDM"] }), { status: 200 }),
    );

    const result = await run(() =>
      getDiscogsGenreTagsRequest("http://localhost:8457", makeTrack()),
    );
    expect(result).toEqual({ status: "found", genres: ["Electronic", "IDM"] });
  });

  it("returns not_found on 404 or empty genres array", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "No Discogs genres found", code: "NOT_FOUND" }), {
        status: 404,
      }),
    );
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ genres: [] }), { status: 200 }));

    const r1 = await run(() => getDiscogsGenreTagsRequest("http://localhost:8457", makeTrack()));
    const r2 = await run(() => getDiscogsGenreTagsRequest("http://localhost:8457", makeTrack()));
    expect(r1).toEqual({ status: "not_found" });
    expect(r2).toEqual({ status: "not_found" });
  });

  it("distinguishes missing credentials from temporary server unavailability", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: "Discogs client not initialized", code: "NOT_CONFIGURED" }),
        { status: 503 },
      ),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Temporarily unavailable" }), { status: 503 }),
    );

    const r1 = await run(() => getDiscogsGenreTagsRequest("http://localhost:8457", makeTrack()));
    const r2 = await run(() => getDiscogsGenreTagsRequest("http://localhost:8457", makeTrack()));
    expect(r1.status).toBe("not_configured");
    expect(r2).toEqual({ status: "error", message: "Temporarily unavailable", retryable: true });
  });

  it("returns auth_failed on 401/403", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "Invalid credentials", code: "AUTH_FAILED" }), {
        status: 401,
      }),
    );

    const result = await run(() =>
      getDiscogsGenreTagsRequest("http://localhost:8457", makeTrack()),
    );
    expect(result).toEqual({ status: "auth_failed", message: "Invalid credentials" });
  });

  it("returns rate_limited with retryAfterMs from body or Retry-After header", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: "Too many requests", code: "RATE_LIMITED", retryAfterMs: 18_000 }),
        { status: 429 },
      ),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Too many requests" }), {
        status: 429,
        headers: { "Retry-After": "12" },
      }),
    );

    const r1 = await run(() => getDiscogsGenreTagsRequest("http://localhost:8457", makeTrack()));
    const r2 = await run(() => getDiscogsGenreTagsRequest("http://localhost:8457", makeTrack()));
    expect(r1).toEqual({
      status: "rate_limited",
      message: "Too many requests",
      retryAfterMs: 18_000,
    });
    expect(r2).toEqual({
      status: "rate_limited",
      message: "Too many requests",
      retryAfterMs: 12_000,
    });
  });

  it("distinguishes retryable 5xx/network errors from non-retryable 400 errors", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Bad gateway", code: "UPSTREAM_ERROR" }), {
        status: 502,
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Missing params", code: "MISSING_PARAMS" }), {
        status: 400,
      }),
    );
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    const r502 = await run(() => getDiscogsGenreTagsRequest("http://localhost:8457", makeTrack()));
    const r400 = await run(() => getDiscogsGenreTagsRequest("http://localhost:8457", makeTrack()));
    const rNet = await run(() => getDiscogsGenreTagsRequest("http://localhost:8457", makeTrack()));

    expect(r502).toEqual({ status: "error", message: "Bad gateway", retryable: true });
    expect(r400).toEqual({ status: "error", message: "Missing params", retryable: false });
    expect(rNet).toEqual({ status: "error", message: "Failed to fetch", retryable: true });
  });

  it("returns retryable timeout error when request exceeds timeoutMs", async () => {
    fetchMock.mockImplementation(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    const result = await run(() =>
      getDiscogsGenreTagsRequest("http://localhost:8457", makeTrack(), { timeoutMs: 15 }),
    );
    expect(result).toEqual({
      status: "error",
      message: "Timed out after 15ms",
      retryable: true,
    });
  });

  it("rethrows abort error when cancelled via external AbortSignal", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      run(() =>
        getDiscogsGenreTagsRequest("http://localhost:8457", makeTrack(), {
          signal: controller.signal,
        }),
      ),
    ).rejects.toThrow("Aborted");
  });
});
