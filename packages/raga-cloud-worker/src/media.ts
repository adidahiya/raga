import {
  CLOUD_ARTWORK_HASH_PATTERN,
  CLOUD_AUDIO_VERSION_PATTERN,
  CLOUD_PERSISTENT_ID_PATTERN,
  type CloudArtworkSize,
  type CloudMediaArtworkUploadResponse,
  type CloudMediaAudioUploadResponse,
} from "@adahiya/raga-types";

import type { D1Database, R2Bucket, R2Range } from "./cloudflareTypes.js";
import { CURRENT_SERVER_REV_EXPR, getCurrentServerRev, prepareBumpServerRev } from "./dbHelpers.js";

const IMMUTABLE_CACHE_CONTROL = "private, max-age=31536000, immutable";

function resolveByteRange(
  range: R2Range | undefined,
  totalSize: number,
): { start: number; end: number } | null {
  if (!range || totalSize <= 0) {
    return null;
  }

  if ("suffix" in range) {
    const suffix = Math.min(range.suffix, totalSize);
    return { start: totalSize - suffix, end: totalSize - 1 };
  }

  const start = range.offset ?? 0;
  const end =
    range.length !== undefined ? Math.min(start + range.length - 1, totalSize - 1) : totalSize - 1;

  if (start < 0 || start >= totalSize || end < start) {
    return null;
  }

  return { start, end };
}

const MAX_SINGLE_PUT_BYTES = 100 * 1024 * 1024; // 100 MiB Cloudflare Free/Pro request limit

export async function handlePutAudio(
  db: D1Database,
  bucket: R2Bucket,
  persistentId: string,
  audioVersion: string,
  request: Request,
  serverNow: string,
): Promise<{ status: number; body: CloudMediaAudioUploadResponse | { error: string } }> {
  if (!CLOUD_PERSISTENT_ID_PATTERN.test(persistentId)) {
    return { status: 400, body: { error: "Invalid persistentId" } };
  }
  if (!CLOUD_AUDIO_VERSION_PATTERN.test(audioVersion)) {
    return { status: 400, body: { error: "Invalid audioVersion" } };
  }

  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_SINGLE_PUT_BYTES) {
      return {
        status: 413,
        body: {
          error: `Audio payload exceeds maximum single-PUT limit (${String(MAX_SINGLE_PUT_BYTES)} bytes)`,
        },
      };
    }
    if (declaredLength === 0) {
      return { status: 400, body: { error: "Empty audio payload" } };
    }
  }

  if (request.body === null) {
    return { status: 400, body: { error: "Empty audio payload" } };
  }

  // Stream request.body directly to R2 to avoid buffering large files in Worker memory
  const key = `audio/${persistentId}/${audioVersion}.m4a`;
  const putObject = await bucket.put(key, request.body, {
    httpMetadata: {
      contentType: "audio/mp4",
      cacheControl: IMMUTABLE_CACHE_CONTROL,
    },
  });

  const uploadedBytes = putObject.size;
  if (uploadedBytes === 0) {
    await bucket.delete(key);
    return { status: 400, body: { error: "Empty audio payload" } };
  }

  const batchResults = await db.batch([
    prepareBumpServerRev(db),
    db
      .prepare(
        `UPDATE cloud_tracks
         SET audio_version = ?,
             cloud_audio_bytes = ?,
             server_rev = ${CURRENT_SERVER_REV_EXPR},
             updated_at = ?
         WHERE persistent_id = ?`,
      )
      .bind(audioVersion, uploadedBytes, serverNow, persistentId),
  ]);

  const updateChanges = batchResults[1]?.meta.changes ?? 0;
  if (updateChanges === 0) {
    await bucket.delete(key);
    return {
      status: 404,
      body: { error: `Track ${persistentId} not found in D1; retry after metadata sync` },
    };
  }

  const serverRev = await getCurrentServerRev(db);
  return {
    status: 200,
    body: {
      ok: true,
      persistentId,
      audioVersion,
      cloudAudioBytes: uploadedBytes,
      serverRev,
    },
  };
}

export async function handleGetAudio(
  bucket: R2Bucket,
  persistentId: string,
  audioVersion: string,
  request: Request,
): Promise<Response> {
  if (!CLOUD_PERSISTENT_ID_PATTERN.test(persistentId)) {
    return Response.json({ error: "Invalid persistentId" }, { status: 400 });
  }
  if (!CLOUD_AUDIO_VERSION_PATTERN.test(audioVersion)) {
    return Response.json({ error: "Invalid audioVersion" }, { status: 400 });
  }

  const key = `audio/${persistentId}/${audioVersion}.m4a`;
  const hasRangeHeader = request.headers.has("Range");
  const object = await bucket.get(key, hasRangeHeader ? { range: request.headers } : undefined);

  if (!object) {
    return Response.json({ error: "Audio object not found" }, { status: 404 });
  }

  const headers = new Headers();
  headers.set("Content-Type", object.httpMetadata?.contentType ?? "audio/mp4");
  headers.set("Cache-Control", object.httpMetadata?.cacheControl ?? IMMUTABLE_CACHE_CONTROL);
  headers.set("Accept-Ranges", "bytes");
  headers.set("ETag", object.etag);

  if (hasRangeHeader) {
    const resolved = resolveByteRange(object.range, object.size);
    if (!resolved) {
      headers.set("Content-Range", `bytes */${String(object.size)}`);
      return new Response(null, { status: 416, headers });
    }
    const contentLength = resolved.end - resolved.start + 1;
    headers.set(
      "Content-Range",
      `bytes ${String(resolved.start)}-${String(resolved.end)}/${String(object.size)}`,
    );
    headers.set("Content-Length", String(contentLength));
    return new Response(object.body, { status: 206, headers });
  }

  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { status: 200, headers });
}

export async function handlePutArtwork(
  bucket: R2Bucket,
  size: string,
  hash: string,
  request: Request,
): Promise<{ status: number; body: CloudMediaArtworkUploadResponse | { error: string } }> {
  if (size !== "thumb" && size !== "full") {
    return { status: 400, body: { error: "Artwork size must be thumb or full" } };
  }
  if (!CLOUD_ARTWORK_HASH_PATTERN.test(hash)) {
    return { status: 400, body: { error: "Invalid artwork hash" } };
  }

  const payload = await request.arrayBuffer();
  if (payload.byteLength === 0) {
    return { status: 400, body: { error: "Empty artwork payload" } };
  }

  const key = `artwork/${size}/${hash}.webp`;
  await bucket.put(key, payload, {
    httpMetadata: {
      contentType: "image/webp",
      cacheControl: IMMUTABLE_CACHE_CONTROL,
    },
  });

  const validSize: CloudArtworkSize = size;
  return {
    status: 200,
    body: {
      ok: true,
      size: validSize,
      hash,
      bytes: payload.byteLength,
    },
  };
}

export async function handleGetArtwork(
  bucket: R2Bucket,
  size: string,
  hash: string,
): Promise<Response> {
  if (size !== "thumb" && size !== "full") {
    return Response.json({ error: "Artwork size must be thumb or full" }, { status: 400 });
  }
  if (!CLOUD_ARTWORK_HASH_PATTERN.test(hash)) {
    return Response.json({ error: "Invalid artwork hash" }, { status: 400 });
  }

  const key = `artwork/${size}/${hash}.webp`;
  const object = await bucket.get(key);
  if (!object) {
    return Response.json({ error: "Artwork object not found" }, { status: 404 });
  }

  const headers = new Headers();
  headers.set("Content-Type", object.httpMetadata?.contentType ?? "image/webp");
  headers.set("Cache-Control", object.httpMetadata?.cacheControl ?? IMMUTABLE_CACHE_CONTROL);
  headers.set("Content-Length", String(object.size));
  headers.set("ETag", object.etag);
  return new Response(object.body, { status: 200, headers });
}
