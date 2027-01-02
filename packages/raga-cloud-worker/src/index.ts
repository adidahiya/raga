import type { CloudHealthResponse } from "@adahiya/raga-types";

import { verifyBearerToken } from "./auth.js";
import type { ExecutionContext, ScheduledEvent, WorkerEnv } from "./cloudflareTypes.js";
import { getCurrentServerRev } from "./dbHelpers.js";
import { runR2GcPage } from "./gc.js";
import { handleGetArtwork, handleGetAudio, handlePutArtwork, handlePutAudio } from "./media.js";
import { handlePostMutations } from "./mutations.js";
import {
  handleReconcileBatch,
  handleReconcileFinalize,
  handleReconcileStart,
} from "./reconcile.js";
import { handleGetSync } from "./sync.js";

export type {
  D1Database,
  D1PreparedStatement,
  D1Result,
  D1ResultMeta,
  ExecutionContext,
  R2Bucket,
  R2GetOptions,
  R2HTTPMetadata,
  R2ListOptions,
  R2Object,
  R2ObjectBody,
  R2Objects,
  R2PutOptions,
  R2Range,
  ScheduledEvent,
  WorkerEnv,
} from "./cloudflareTypes.js";
export { type R2GcStepResult, runR2GcPage } from "./gc.js";
export { mergePlaylistOrder } from "./mutations.js";

export interface WorkerHandlerOptions {
  now?: () => Date;
}

const AUDIO_ROUTE_REGEX = /^\/v1\/media\/audio\/([^/]+)\/([^/]+)$/;
const ARTWORK_ROUTE_REGEX = /^\/v1\/media\/artwork\/([^/]+)\/([^/]+)$/;

async function parseJsonBody(
  request: Request,
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  try {
    const value: unknown = await request.json();
    return { ok: true, value };
  } catch {
    return {
      ok: false,
      response: Response.json({ error: "Invalid JSON body" }, { status: 400 }),
    };
  }
}

export function createWorkerHandler(options: WorkerHandlerOptions = {}) {
  const getNow = options.now ?? (() => new Date());

  return {
    async fetch(request: Request, env: WorkerEnv): Promise<Response> {
      const authorized = await verifyBearerToken(request, env.RAGA_API_TOKEN);
      if (!authorized) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }

      const url = new URL(request.url);
      const { pathname } = url;
      const method = request.method.toUpperCase();
      const serverNow = getNow().toISOString();

      if (method === "GET" && pathname === "/v1/health") {
        const serverRev = await getCurrentServerRev(env.DB);
        const body: CloudHealthResponse = { ok: true, serverRev, serverNow };
        return Response.json(body, { status: 200 });
      }

      if (method === "GET" && (pathname === "/v1/sync" || pathname === "/v1/sync/changes")) {
        const res = await handleGetSync(env.DB, url);
        return Response.json(res.body, { status: res.status });
      }

      if (method === "POST" && pathname === "/v1/sync/mutations") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) {
          return parsed.response;
        }
        const res = await handlePostMutations(env.DB, parsed.value, serverNow);
        return Response.json(res.body, { status: res.status });
      }

      if (method === "POST" && pathname === "/v1/sync/reconcile/start") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) {
          return parsed.response;
        }
        const res = await handleReconcileStart(env.DB, parsed.value, serverNow);
        return Response.json(res.body, { status: res.status });
      }

      if (method === "POST" && pathname === "/v1/sync/reconcile/batch") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) {
          return parsed.response;
        }
        const res = await handleReconcileBatch(env.DB, parsed.value, serverNow);
        return Response.json(res.body, { status: res.status });
      }

      if (method === "POST" && pathname === "/v1/sync/reconcile/finalize") {
        const parsed = await parseJsonBody(request);
        if (!parsed.ok) {
          return parsed.response;
        }
        const res = await handleReconcileFinalize(env.DB, parsed.value, serverNow);
        return Response.json(res.body, { status: res.status });
      }

      const audioMatch = AUDIO_ROUTE_REGEX.exec(pathname);
      if (audioMatch?.[1] && audioMatch[2]) {
        if (method === "PUT") {
          const res = await handlePutAudio(
            env.DB,
            env.R2_BUCKET,
            audioMatch[1],
            audioMatch[2],
            request,
            serverNow,
          );
          return Response.json(res.body, { status: res.status });
        }
        if (method === "GET") {
          return handleGetAudio(env.R2_BUCKET, audioMatch[1], audioMatch[2], request);
        }
      }

      const artworkMatch = ARTWORK_ROUTE_REGEX.exec(pathname);
      if (artworkMatch?.[1] && artworkMatch[2]) {
        if (method === "PUT") {
          const res = await handlePutArtwork(
            env.R2_BUCKET,
            artworkMatch[1],
            artworkMatch[2],
            request,
          );
          return Response.json(res.body, { status: res.status });
        }
        if (method === "GET") {
          return handleGetArtwork(env.R2_BUCKET, artworkMatch[1], artworkMatch[2]);
        }
      }

      return Response.json({ error: "Not found" }, { status: 404 });
    },

    async scheduled(_event: ScheduledEvent, env: WorkerEnv, ctx?: ExecutionContext): Promise<void> {
      const task = runR2GcPage(env.DB, env.R2_BUCKET, getNow().getTime());
      if (ctx) {
        ctx.waitUntil(task);
      }
      await task;
    },
  };
}

export default createWorkerHandler();
