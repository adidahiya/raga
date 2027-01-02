import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
  R2Bucket,
  R2GetOptions,
  R2HTTPMetadata,
  R2ListOptions,
  R2Object,
  R2ObjectBody,
  R2Objects,
  R2PutOptions,
  R2Range,
} from "../cloudflareTypes.js";

function toSqlInput(value: unknown): SQLInputValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "bigint" ||
    value instanceof Uint8Array
  ) {
    return value;
  }
  if (value === undefined) {
    return null;
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  return JSON.stringify(value);
}

interface ExecutableD1Statement extends D1PreparedStatement {
  executeSync<T = Record<string, unknown>>(): D1Result<T>;
}

const D1_MAX_BOUND_PARAMETERS = 100;

class InMemoryD1Statement implements ExecutableD1Statement {
  private readonly db: DatabaseSync;
  private readonly sql: string;
  private readonly bindings: SQLInputValue[];

  constructor(db: DatabaseSync, sql: string, bindings: SQLInputValue[] = []) {
    this.db = db;
    this.sql = sql;
    this.bindings = bindings;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    if (values.length > D1_MAX_BOUND_PARAMETERS) {
      throw new Error(
        `D1_ERROR: too many SQL variables (${String(values.length)} > max ${String(D1_MAX_BOUND_PARAMETERS)})`,
      );
    }
    return new InMemoryD1Statement(this.db, this.sql, values.map(toSqlInput));
  }

  first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...this.bindings) as Record<string, unknown> | undefined;
    if (!row) {
      return Promise.resolve(null);
    }
    if (colName !== undefined) {
      return Promise.resolve((row[colName] as T | undefined) ?? null);
    }
    return Promise.resolve(row as T);
  }

  run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this.bindings);
    return Promise.resolve({
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid),
      },
    });
  }

  all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...this.bindings) as T[];
    return Promise.resolve({
      results: rows,
      success: true,
      meta: {},
    });
  }

  executeSync<T = Record<string, unknown>>(): D1Result<T> {
    const trimmed = this.sql.trimStart().toUpperCase();
    const stmt = this.db.prepare(this.sql);
    if (trimmed.startsWith("SELECT")) {
      const rows = stmt.all(...this.bindings) as T[];
      return { results: rows, success: true, meta: {} };
    }
    const info = stmt.run(...this.bindings);
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid),
      },
    };
  }
}

export function createInMemoryD1Database(migrationPath?: string): {
  db: D1Database;
  sqlite: DatabaseSync;
} {
  const sqlite = new DatabaseSync(":memory:");
  if (migrationPath) {
    const sql = readFileSync(migrationPath, "utf8");
    sqlite.exec(sql);
  }

  const db: D1Database = {
    prepare(query: string): D1PreparedStatement {
      return new InMemoryD1Statement(sqlite, query);
    },
    batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      sqlite.exec("BEGIN");
      try {
        const results: D1Result<T>[] = [];
        for (const stmt of statements) {
          results.push((stmt as ExecutableD1Statement).executeSync<T>());
        }
        sqlite.exec("COMMIT");
        return Promise.resolve(results);
      } catch (err) {
        sqlite.exec("ROLLBACK");
        return Promise.reject(err instanceof Error ? err : new Error(String(err)));
      }
    },
    exec(query: string): Promise<{ count: number; duration: number }> {
      sqlite.exec(query);
      return Promise.resolve({ count: 1, duration: 0 });
    },
  };

  return { db, sqlite };
}

interface StoredR2Entry {
  bytes: Uint8Array;
  etag: string;
  httpMetadata?: R2HTTPMetadata;
}

function parseHttpRangeHeader(headerValue: string, totalSize: number): R2Range | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(headerValue.trim());
  if (!match) {
    return null;
  }
  const startStr = match[1];
  const endStr = match[2];

  if (startStr === "" && endStr === "") {
    return null;
  }

  if (startStr === "") {
    const suffix = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) {
      return null;
    }
    return { suffix };
  }

  const start = Number.parseInt(startStr, 10);
  if (!Number.isFinite(start) || start < 0 || start >= totalSize) {
    return null;
  }

  if (endStr === "") {
    return { offset: start, length: totalSize - start };
  }

  const end = Number.parseInt(endStr, 10);
  if (!Number.isFinite(end) || end < start) {
    return null;
  }

  const clampedEnd = Math.min(end, totalSize - 1);
  return { offset: start, length: clampedEnd - start + 1 };
}

function sliceByRange(bytes: Uint8Array, range: R2Range | undefined): Uint8Array {
  if (!range) {
    return bytes;
  }
  if ("suffix" in range) {
    const start = Math.max(0, bytes.byteLength - range.suffix);
    return bytes.subarray(start);
  }
  const offset = range.offset ?? 0;
  const end = range.length !== undefined ? offset + range.length : bytes.byteLength;
  return bytes.subarray(offset, Math.min(end, bytes.byteLength));
}

function bytesToStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

async function normalizePutValue(
  value: ArrayBuffer | ArrayBufferView | ReadableStream<Uint8Array> | string | Blob,
): Promise<Uint8Array> {
  if (typeof value === "string") {
    return new TextEncoder().encode(value);
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value.slice(0));
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(
      value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength),
    );
  }
  if (value instanceof Blob) {
    return new Uint8Array(await value.arrayBuffer());
  }
  const reader = value.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value: chunk } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(chunk);
    total += chunk.byteLength;
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export function createInMemoryR2Bucket(): {
  bucket: R2Bucket;
  store: Map<string, StoredR2Entry>;
} {
  const store = new Map<string, StoredR2Entry>();

  const bucket: R2Bucket = {
    get(key: string, options?: R2GetOptions): Promise<R2ObjectBody | null> {
      const entry = store.get(key);
      if (!entry) {
        return Promise.resolve(null);
      }

      let range: R2Range | undefined;
      if (options?.range) {
        if (options.range instanceof Headers) {
          const rangeHeader = options.range.get("Range");
          if (rangeHeader) {
            range = parseHttpRangeHeader(rangeHeader, entry.bytes.byteLength) ?? undefined;
          }
        } else {
          range = options.range;
        }
      }

      const slice = sliceByRange(entry.bytes, range);
      const copy = new Uint8Array(slice.byteLength);
      copy.set(slice);

      return Promise.resolve({
        key,
        size: entry.bytes.byteLength,
        etag: entry.etag,
        httpMetadata: entry.httpMetadata,
        range,
        body: bytesToStream(copy),
        arrayBuffer: () => Promise.resolve(copy.buffer),
      });
    },

    head(key: string): Promise<R2Object | null> {
      const entry = store.get(key);
      if (!entry) {
        return Promise.resolve(null);
      }
      return Promise.resolve({
        key,
        size: entry.bytes.byteLength,
        etag: entry.etag,
        httpMetadata: entry.httpMetadata,
      });
    },

    async put(
      key: string,
      value: ArrayBuffer | ArrayBufferView | ReadableStream<Uint8Array> | string | Blob,
      options?: R2PutOptions,
    ): Promise<R2Object> {
      const bytes = await normalizePutValue(value);
      const etag = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
      store.set(key, { bytes, etag, httpMetadata: options?.httpMetadata });
      return {
        key,
        size: bytes.byteLength,
        etag,
        httpMetadata: options?.httpMetadata,
      };
    },

    delete(keys: string | string[]): Promise<void> {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        store.delete(k);
      }
      return Promise.resolve();
    },

    list(options?: R2ListOptions): Promise<R2Objects> {
      const prefix = options?.prefix ?? "";
      const limit = options?.limit ?? 1000;
      const startIndex = options?.cursor ? Number.parseInt(options.cursor, 10) : 0;

      const sortedKeys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();

      const pageKeys = sortedKeys.slice(startIndex, startIndex + limit);
      const nextIndex = startIndex + pageKeys.length;
      const truncated = nextIndex < sortedKeys.length;

      const objects: R2Object[] = pageKeys.map((key) => {
        const entry = store.get(key)!;
        return {
          key,
          size: entry.bytes.byteLength,
          etag: entry.etag,
          httpMetadata: entry.httpMetadata,
        };
      });

      return Promise.resolve({
        objects,
        truncated,
        cursor: truncated ? String(nextIndex) : undefined,
      });
    },
  };

  return { bucket, store };
}
