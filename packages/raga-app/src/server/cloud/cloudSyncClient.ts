import type {
  CloudArtworkSize,
  CloudHealthResponse,
  CloudMediaArtworkUploadResponse,
  CloudMediaAudioUploadResponse,
  CloudMutationsRequest,
  CloudMutationsResponse,
  CloudReconcileBatchRequest,
  CloudReconcileBatchResponse,
  CloudReconcileFinalizeRequest,
  CloudReconcileFinalizeResponse,
  CloudReconcileStartRequest,
  CloudReconcileStartResponse,
  CloudSyncCursor,
  CloudSyncPageResponse,
} from "@adahiya/raga-types";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export class CloudSyncHttpError extends Error {
  readonly status: number;
  readonly responseText: string;

  constructor(status: number, message: string, responseText = "") {
    super(message);
    this.name = "CloudSyncHttpError";
    this.status = status;
    this.responseText = responseText;
  }
}

export interface CloudSyncClientOptions {
  baseUrl: string;
  apiToken: string;
  fetchImpl?: FetchLike;
}

export class CloudSyncClient {
  private readonly baseUrl: string;
  private readonly apiToken: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: CloudSyncClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiToken = options.apiToken;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private async requestJson<T>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const headers = new Headers({
      Authorization: `Bearer ${this.apiToken}`,
    });
    let payload: string | undefined;
    if (body !== undefined) {
      headers.set("Content-Type", "application/json");
      payload = JSON.stringify(body);
    }

    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: payload,
      signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new CloudSyncHttpError(
        res.status,
        `Cloud Sync ${method} ${path} failed (${String(res.status)}): ${text}`,
        text,
      );
    }

    return (await res.json()) as T;
  }

  getHealth(signal?: AbortSignal): Promise<CloudHealthResponse> {
    return this.requestJson<CloudHealthResponse>("GET", "/v1/health", undefined, signal);
  }

  postMutations(req: CloudMutationsRequest, signal?: AbortSignal): Promise<CloudMutationsResponse> {
    return this.requestJson<CloudMutationsResponse>("POST", "/v1/sync/mutations", req, signal);
  }

  reconcileStart(
    req: CloudReconcileStartRequest,
    signal?: AbortSignal,
  ): Promise<CloudReconcileStartResponse> {
    return this.requestJson<CloudReconcileStartResponse>(
      "POST",
      "/v1/sync/reconcile/start",
      req,
      signal,
    );
  }

  reconcileBatch(
    req: CloudReconcileBatchRequest,
    signal?: AbortSignal,
  ): Promise<CloudReconcileBatchResponse> {
    return this.requestJson<CloudReconcileBatchResponse>(
      "POST",
      "/v1/sync/reconcile/batch",
      req,
      signal,
    );
  }

  reconcileFinalize(
    req: CloudReconcileFinalizeRequest,
    signal?: AbortSignal,
  ): Promise<CloudReconcileFinalizeResponse> {
    return this.requestJson<CloudReconcileFinalizeResponse>(
      "POST",
      "/v1/sync/reconcile/finalize",
      req,
      signal,
    );
  }

  getSyncPage(
    cursor: CloudSyncCursor,
    limit = 200,
    signal?: AbortSignal,
  ): Promise<CloudSyncPageResponse> {
    const params = new URLSearchParams({
      since_rev: String(cursor.rev),
      after_type: cursor.type,
      after_id: cursor.id,
      limit: String(limit),
    });
    return this.requestJson<CloudSyncPageResponse>(
      "GET",
      `/v1/sync?${params.toString()}`,
      undefined,
      signal,
    );
  }

  async putAudio(
    persistentId: string,
    audioVersion: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<CloudMediaAudioUploadResponse> {
    const body = new Uint8Array(bytes.byteLength);
    body.set(bytes);
    const res = await this.fetchImpl(
      `${this.baseUrl}/v1/media/audio/${persistentId}/${audioVersion}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          "Content-Type": "audio/mp4",
        },
        body,
        signal,
      },
    );

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new CloudSyncHttpError(
        res.status,
        `Cloud Sync PUT audio failed (${String(res.status)}): ${text}`,
        text,
      );
    }

    return (await res.json()) as CloudMediaAudioUploadResponse;
  }

  async putArtwork(
    size: CloudArtworkSize,
    hash: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<CloudMediaArtworkUploadResponse> {
    const body = new Uint8Array(bytes.byteLength);
    body.set(bytes);
    const res = await this.fetchImpl(`${this.baseUrl}/v1/media/artwork/${size}/${hash}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
        "Content-Type": "image/webp",
      },
      body,
      signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new CloudSyncHttpError(
        res.status,
        `Cloud Sync PUT artwork failed (${String(res.status)}): ${text}`,
        text,
      );
    }

    return (await res.json()) as CloudMediaArtworkUploadResponse;
  }

  fetchAudio(
    persistentId: string,
    audioVersion: string,
    rangeHeader?: string | null,
    signal?: AbortSignal,
  ): Promise<Response> {
    const headers = new Headers({
      Authorization: `Bearer ${this.apiToken}`,
    });
    if (rangeHeader) {
      headers.set("Range", rangeHeader);
    }
    return this.fetchImpl(`${this.baseUrl}/v1/media/audio/${persistentId}/${audioVersion}`, {
      method: "GET",
      headers,
      signal,
    });
  }
}
