import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { NativeLibraryStore } from "./db/libraryStore.js";
import { isVolumeMounted, VolumeStatusMonitor } from "./volumeStatus.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "raga-volume-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("volumeStatus", () => {
  it("treats '/' as mounted and detects ghost directories sharing parent st_dev as unmounted", () => {
    expect(isVolumeMounted("/")).toBe(true);

    const root = makeTempDir();
    const ghostVolume = path.join(root, "DJ_SSD");
    mkdirSync(ghostVolume);

    // Ghost mount directory created on the same filesystem as its parent has identical st_dev
    expect(isVolumeMounted(ghostVolume)).toBe(false);
    expect(isVolumeMounted(path.join(root, "MissingVolume"))).toBe(false);
  });

  it("tracks volumes from active tracks even with zero watched folders and emits transitions", () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format,
          title, date_added, date_modified
        ) VALUES (1, '0000000000000001', '/Volumes/DJ_SSD/Track.aiff', '/volumes/dj_ssd/track.aiff', '/Volumes/DJ_SSD', 'aiff', 'Track', ?, ?)`,
      )
      .run(now, now);

    let ssdMounted = false;
    const onStatusChanged = vi.fn();
    const monitor = new VolumeStatusMonitor({
      store,
      checkMounted: (vol) => (vol === "/" ? true : ssdMounted),
      onStatusChanged,
      pollIntervalMs: 0,
    });

    expect(monitor.getVolumeStatusByPath()).toEqual({
      "/": "online",
      "/Volumes/DJ_SSD": "offline",
    });
    expect(monitor.isVolumeOnline("/Volumes/DJ_SSD")).toBe(false);

    // Mount the external SSD
    ssdMounted = true;
    monitor.refreshNow(true);
    expect(monitor.isVolumeOnline("/Volumes/DJ_SSD")).toBe(true);
    expect(onStatusChanged).toHaveBeenCalledWith(
      { "/": "online", "/Volumes/DJ_SSD": "online" },
      ["/Volumes/DJ_SSD"],
      [],
    );

    // Unmount the external SSD
    ssdMounted = false;
    monitor.refreshNow(true);
    expect(monitor.isVolumeOnline("/Volumes/DJ_SSD")).toBe(false);
    expect(onStatusChanged).toHaveBeenLastCalledWith(
      { "/": "online", "/Volumes/DJ_SSD": "offline" },
      [],
      ["/Volumes/DJ_SSD"],
    );

    store.close();
  });
});
