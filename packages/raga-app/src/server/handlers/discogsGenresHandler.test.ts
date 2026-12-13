import { once } from "node:events";
import type { Server } from "node:http";

import { App } from "@tinyhttp/app";
import type { Client as Discogs, SearchResults } from "disconnect";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getDiscogsGenresRequestHandler } from "./discogsGenresHandler";

describe("Discogs genres endpoint", () => {
  let server: Server | undefined;
  const search = vi.fn<(...args: unknown[]) => Promise<SearchResults>>();

  async function start(configured = true, minIntervalMs = 0) {
    search.mockReset();
    const client = { database: () => ({ search }) } as unknown as Discogs;
    const app = new App().get(
      "/discogsGenres",
      getDiscogsGenresRequestHandler(configured ? client : null, { minIntervalMs }),
    );
    server = app.listen(0);
    await once(server, "listening");
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected listening TCP server");
    }
    return `http://localhost:${address.port.toString()}/discogsGenres?artist=Artist&track=Track`;
  }

  afterEach(async () => {
    if (server !== undefined) {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    }
  });

  it("returns genres after an asynchronous search and skips empty search hits", async () => {
    const url = await start();
    search.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => {
            resolve({ results: [{}, { genre: [] }, { genre: [" House ", "House", ""] }] });
          }, 10),
        ),
    );
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ genres: ["House"] });
  });

  it("distinguishes confirmed no results from missing credentials", async () => {
    const url = await start(false);
    const res = await fetch(url);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "NOT_CONFIGURED" });
    expect(search).not.toHaveBeenCalled();
  });

  it("returns structured NOT_FOUND only for an empty successful search", async () => {
    const url = await start();
    search.mockResolvedValue({ results: [] });
    const res = await fetch(url);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "NOT_FOUND" });
  });

  it.each([
    [401, 401, "AUTH_FAILED"],
    [503, 502, "UPSTREAM_ERROR"],
    [429, 429, "RATE_LIMITED"],
  ])("maps upstream %i to %i", async (upstream, expected, code) => {
    const url = await start();
    search.mockRejectedValue(
      Object.assign(new Error("Discogs rejected request"), { statusCode: upstream }),
    );
    const res = await fetch(url);
    expect(res.status).toBe(expected);
    expect(await res.json()).toMatchObject({ code });
    if (upstream === 429) {
      expect(res.headers.get("Retry-After")).toBe("15");
    }
  });

  it("spaces concurrent requests without bursts", async () => {
    const url = await start(true, 40);
    const times: number[] = [];
    search.mockImplementation(() => {
      times.push(Date.now());
      return Promise.resolve({ results: [{ genre: ["House"] }] });
    });
    await Promise.all([fetch(url), fetch(url), fetch(url)]);
    expect(times).toHaveLength(3);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(35);
    expect(times[2] - times[1]).toBeGreaterThanOrEqual(35);
  });
});
