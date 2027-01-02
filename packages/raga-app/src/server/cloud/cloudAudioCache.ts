import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB

export interface CloudAudioCacheOptions {
  cacheDir: string;
  maxBytes?: number;
}

/**
 * Versioned disk LRU cache for SSD-less cloud audio playback on desktop (Spec §5.4).
 * Files are keyed as `<persistentId>-<audioVersion>.m4a` so superseded audio versions
 * never collide and are pruned automatically on write.
 */
export class CloudAudioCache {
  readonly cacheDir: string;
  readonly maxBytes: number;

  constructor(options: CloudAudioCacheOptions) {
    this.cacheDir = options.cacheDir;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    mkdirSync(this.cacheDir, { recursive: true });
  }

  getFilePath(persistentId: string, audioVersion: string): string {
    return path.join(this.cacheDir, `${persistentId}-${audioVersion}.m4a`);
  }

  get(persistentId: string, audioVersion: string): string | null {
    const filePath = this.getFilePath(persistentId, audioVersion);
    if (!existsSync(filePath)) {
      return null;
    }
    // Touch mtime/atime so LRU tracks recent playback
    const now = new Date();
    try {
      utimesSync(filePath, now, now);
    } catch {
      // non-fatal
    }
    return filePath;
  }

  put(persistentId: string, audioVersion: string, bytes: Uint8Array): string {
    mkdirSync(this.cacheDir, { recursive: true });
    const targetPath = this.getFilePath(persistentId, audioVersion);
    const tmpPath = `${targetPath}.tmp-${String(process.pid)}-${String(Date.now())}`;
    writeFileSync(tmpPath, bytes);
    renameSync(tmpPath, targetPath);

    // Clean up any superseded versions for this track
    this.removeOtherVersions(persistentId, audioVersion);
    this.evictIfNeeded(targetPath);
    return targetPath;
  }

  private removeOtherVersions(persistentId: string, keepVersion: string): void {
    const prefix = `${persistentId}-`;
    const keepName = `${persistentId}-${keepVersion}.m4a`;
    for (const entry of readdirSync(this.cacheDir)) {
      if (entry.startsWith(prefix) && entry.endsWith(".m4a") && entry !== keepName) {
        try {
          unlinkSync(path.join(this.cacheDir, entry));
        } catch {
          // ignore
        }
      }
    }
  }

  private evictIfNeeded(protectedPath: string): void {
    const entries: { filePath: string; size: number; mtimeMs: number }[] = [];
    let totalBytes = 0;

    for (const name of readdirSync(this.cacheDir)) {
      if (!name.endsWith(".m4a")) {
        continue;
      }
      const filePath = path.join(this.cacheDir, name);
      try {
        const s = statSync(filePath);
        totalBytes += s.size;
        entries.push({ filePath, size: s.size, mtimeMs: s.mtimeMs });
      } catch {
        // ignore vanished file
      }
    }

    if (totalBytes <= this.maxBytes) {
      return;
    }

    // Evict oldest-accessed files first, never evicting the file just written
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const entry of entries) {
      if (totalBytes <= this.maxBytes) {
        break;
      }
      if (entry.filePath === protectedPath) {
        continue;
      }
      try {
        unlinkSync(entry.filePath);
        totalBytes -= entry.size;
      } catch {
        // ignore
      }
    }
  }
}
