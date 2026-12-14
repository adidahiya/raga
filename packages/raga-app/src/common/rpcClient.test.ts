import { type RpcRequestEnvelope, UtilityRpcChannel } from "@adahiya/raga-types";
import { describe, expect, it, vi } from "vitest";

import { createCorrelatedRpcClient } from "./rpcClient.js";

describe("createCorrelatedRpcClient", () => {
  it("resolves concurrent requests independently with zero cross-talk", async () => {
    const sent: RpcRequestEnvelope[] = [];
    const client = createCorrelatedRpcClient({
      isReady: () => true,
      sendRpcRequest: (env) => sent.push(env),
      pingServer: vi.fn(),
    });

    const p1 = client.request(UtilityRpcChannel.LIBRARY_LOAD_SNAPSHOT);
    const p2 = client.request(UtilityRpcChannel.LIBRARY_GET_SWINSIAN_IMPORT_PREFLIGHT);

    expect(sent).toHaveLength(2);
    expect(sent[0].requestId).not.toBe(sent[1].requestId);

    // Respond out-of-order: second request resolves before first
    client.handleResponse({
      requestId: sent[1].requestId,
      ok: true,
      data: { existingTrackCount: 42 },
    });
    client.handleResponse({
      requestId: sent[0].requestId,
      ok: true,
      data: { epoch: "ep-1", revision: 3 },
    });

    await expect(p2).resolves.toEqual({ existingTrackCount: 42 });
    await expect(p1).resolves.toEqual({ epoch: "ep-1", revision: 3 });
    expect(client.getPendingCount()).toBe(0);
  });

  it("queues requests sent before APP_SERVER_READY and flushes on ready", async () => {
    let ready = false;
    const sent: RpcRequestEnvelope[] = [];
    const pingServer = vi.fn();

    const client = createCorrelatedRpcClient({
      isReady: () => ready,
      sendRpcRequest: (env) => sent.push(env),
      pingServer,
    });

    const p = client.request(UtilityRpcChannel.LIBRARY_LOAD_SNAPSHOT);
    expect(sent).toHaveLength(0);
    expect(pingServer).toHaveBeenCalledTimes(1);

    ready = true;
    client.flushQueuedRequests();
    expect(sent).toHaveLength(1);

    client.handleResponse({
      requestId: sent[0].requestId,
      ok: true,
      data: { epoch: "ep-ready", revision: 0 },
    });

    await expect(p).resolves.toEqual({ epoch: "ep-ready", revision: 0 });
  });

  it("applies NO timeout to mutating RPCs while timing out read RPCs", async () => {
    vi.useFakeTimers();
    try {
      const sent: RpcRequestEnvelope[] = [];
      const client = createCorrelatedRpcClient({
        isReady: () => true,
        sendRpcRequest: (env) => sent.push(env),
        pingServer: vi.fn(),
      });

      const readPromise = client.request(UtilityRpcChannel.LIBRARY_LOAD_SNAPSHOT, undefined, {
        timeoutMs: 1_000,
      });
      const mutatePromise = client.request(UtilityRpcChannel.TRACKS_UPDATE_TAGS, {
        trackIds: [1],
        patch: { title: "New Title" },
      });

      // Attach rejection assertion before advancing timers to avoid unhandled rejection
      const readExpectation = expect(readPromise).rejects.toThrow(/timed out/i);

      // Advance well past the read timeout: read rejects, mutating stays pending
      await vi.advanceTimersByTimeAsync(60_000);
      await readExpectation;

      // Mutating RPC can still resolve cleanly after 60s
      client.handleResponse({
        requestId: sent[1].requestId,
        ok: true,
        data: { errors: [] },
      });
      await expect(mutatePromise).resolves.toEqual({ errors: [] });
    } finally {
      vi.useRealTimers();
    }
  });
});
