import crypto from "node:crypto";

import {
  MUTATING_UTILITY_RPC_CHANNELS,
  type RpcRequestEnvelope,
  type RpcResponseEnvelope,
  type UtilityRpcChannel,
  type UtilityRpcRequestMap,
  type UtilityRpcResponseMap,
} from "@adahiya/raga-types";

export const DEFAULT_READ_RPC_TIMEOUT_MS = 10_000;

export interface RpcClientTransport {
  isReady: () => boolean;
  sendRpcRequest: (envelope: RpcRequestEnvelope) => void;
  pingServer: () => void;
}

interface PendingRpcEntry {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

export interface CorrelatedRpcClient {
  request: <C extends UtilityRpcChannel>(
    channel: C,
    payload?: UtilityRpcRequestMap[C],
    options?: { timeoutMs?: number },
  ) => Promise<UtilityRpcResponseMap[C]>;
  handleResponse: (envelope: RpcResponseEnvelope) => void;
  flushQueuedRequests: () => void;
  getPendingCount: () => number;
}

/**
 * Correlated request/response client for Renderer ↔ Utility Process RPCs.
 * - Tracks in-flight requests by `requestId` so concurrent calls never cross-talk.
 * - Queues requests sent before `APP_SERVER_READY` and flushes them once ready.
 * - Mutating RPCs have NO timeout; read RPCs default to 10s.
 */
export function createCorrelatedRpcClient(transport: RpcClientTransport): CorrelatedRpcClient {
  const pending = new Map<string, PendingRpcEntry>();
  const queuedEnvelopes: RpcRequestEnvelope[] = [];

  const request = <C extends UtilityRpcChannel>(
    channel: C,
    payload?: UtilityRpcRequestMap[C],
    options?: { timeoutMs?: number },
  ): Promise<UtilityRpcResponseMap[C]> => {
    const requestId = crypto.randomUUID();
    const isMutating = MUTATING_UTILITY_RPC_CHANNELS.has(channel);
    const timeoutMs = isMutating ? undefined : (options?.timeoutMs ?? DEFAULT_READ_RPC_TIMEOUT_MS);

    const envelope: RpcRequestEnvelope<C> = {
      requestId,
      channel,
      payload,
    };

    return new Promise<UtilityRpcResponseMap[C]>((resolve, reject) => {
      const entry: PendingRpcEntry = {
        resolve: (value) => {
          resolve(value as UtilityRpcResponseMap[C]);
        },
        reject,
      };

      if (timeoutMs !== undefined && timeoutMs > 0) {
        entry.timer = setTimeout(() => {
          pending.delete(requestId);
          reject(new Error(`RPC '${channel}' timed out after ${String(timeoutMs)}ms`));
        }, timeoutMs);
      }

      pending.set(requestId, entry);

      if (transport.isReady()) {
        transport.sendRpcRequest(envelope);
      } else {
        queuedEnvelopes.push(envelope);
        transport.pingServer();
      }
    });
  };

  const handleResponse = (envelope: RpcResponseEnvelope): void => {
    const entry = pending.get(envelope.requestId);
    if (entry === undefined) {
      return;
    }
    pending.delete(envelope.requestId);
    if (entry.timer !== undefined) {
      clearTimeout(entry.timer);
    }

    if (envelope.ok) {
      entry.resolve(envelope.data);
    } else {
      const err = new Error(envelope.error.message || "Unknown RPC error") as Error & {
        code?: string;
      };
      if (envelope.error.name !== undefined) {
        err.name = envelope.error.name;
      }
      if (envelope.error.code !== undefined) {
        err.code = envelope.error.code;
      }
      entry.reject(err);
    }
  };

  const flushQueuedRequests = (): void => {
    while (queuedEnvelopes.length > 0) {
      const next = queuedEnvelopes.shift();
      if (next !== undefined) {
        transport.sendRpcRequest(next);
      }
    }
  };

  return {
    request,
    handleResponse,
    flushQueuedRequests,
    getPendingCount: () => pending.size,
  };
}
