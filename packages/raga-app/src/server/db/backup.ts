import { mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";

import type { DatabaseAdapter } from "./adapter.js";

const DEFAULT_MAX_BACKUPS = 5;

function formatBackupTimestamp(date: Date): string {
  const pad2 = (n: number): string => String(n).padStart(2, "0");
  const pad3 = (n: number): string => String(n).padStart(3, "0");
  return (
    `${String(date.getUTCFullYear())}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}-` +
    `${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}-` +
    pad3(date.getUTCMilliseconds())
  );
}

/**
 * Creates an atomic, WAL-safe SQLite snapshot via `VACUUM INTO ?` and retains
 * only the newest `maxBackups` backup files (default 5).
 */
export function createWalSafeBackup(
  db: DatabaseAdapter,
  backupsDir: string,
  options?: { maxBackups?: number; now?: Date },
): string {
  const maxBackups = options?.maxBackups ?? DEFAULT_MAX_BACKUPS;
  mkdirSync(backupsDir, { recursive: true });

  const baseTimestamp = formatBackupTimestamp(options?.now ?? new Date());
  let suffix = 0;
  let backupPath = path.join(backupsDir, `raga-${baseTimestamp}.db`);
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    try {
      statSync(backupPath);
      suffix += 1;
      backupPath = path.join(backupsDir, `raga-${baseTimestamp}-${String(suffix)}.db`);
    } catch {
      break;
    }
  }

  db.prepare("VACUUM INTO ?").run(backupPath);

  pruneOldBackups(backupsDir, maxBackups);
  return backupPath;
}

export function pruneOldBackups(backupsDir: string, maxBackups = DEFAULT_MAX_BACKUPS): string[] {
  const entries = readdirSync(backupsDir)
    .filter((name) => /^raga-.*\.db$/.test(name))
    .map((name) => {
      const fullPath = path.join(backupsDir, name);
      const stats = statSync(fullPath);
      return { name, fullPath, mtimeMs: stats.mtimeMs };
    })
    .sort((a, b) => {
      // Sort newest first; break ties by filename descending (timestamp lexicographic order)
      if (b.mtimeMs !== a.mtimeMs) {
        return b.mtimeMs - a.mtimeMs;
      }
      return b.name.localeCompare(a.name);
    });

  const removed: string[] = [];
  for (const stale of entries.slice(maxBackups)) {
    unlinkSync(stale.fullPath);
    removed.push(stale.fullPath);
  }
  return removed;
}
