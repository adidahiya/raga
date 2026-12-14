// @vitest-environment happy-dom
import {
  type SwinsianImportPreflight,
  type SwinsianImportSummary,
  UtilityRpcChannel,
} from "@adahiya/raga-types";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAppStore } from "../../store/appStore";
import { ImportSwinsianXmlModal } from "./importSwinsianXmlModal";

const mockStorage = vi.hoisted(() => {
  const map = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
      removeItem: (key: string) => {
        map.delete(key);
      },
    },
    configurable: true,
    writable: true,
  });
  return map;
});

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

describe("ImportSwinsianXmlModal", () => {
  const mockRequest = vi.fn();
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mockStorage.clear();
    mockRequest.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    (window as unknown as { api: Record<string, unknown> }).api = {
      request: mockRequest,
      getFilePath: (file: File) => `/Users/dj/Music/${file.name}`,
    };
    useAppStore.setState({
      loadNativeSnapshot: vi.fn().mockResolvedValue(undefined),
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("shows replace preflight warning, invokes importSwinsianXml, and lets user add suggested watched folders", async () => {
    const preflight: SwinsianImportPreflight = {
      hasExistingLibrary: true,
      existingTrackCount: 40,
      ragaCreatedPlaylistCount: 2,
      smartPlaylistCount: 1,
      editedTracksSinceImportCount: 3,
      dirtyTagCount: 1,
      lastSwinsianImportAt: "2026-12-12T10:00:00.000Z",
    };

    const summary: SwinsianImportSummary = {
      importedTracksCount: 120,
      importedPlaylistsCount: 8,
      importedFoldersCount: 2,
      dedupedPlaylistEntriesCount: 1,
      duplicateLocationCount: 0,
      danglingTrackRefsCount: 0,
      backupPath: "/tmp/backups/raga-pre-import.db",
      suggestedWatchedFolders: [
        {
          path: "/Volumes/DJ_SSD/Music",
          volumePath: "/Volumes/DJ_SSD",
          label: "Music",
          trackCount: 120,
        },
      ],
    };

    mockRequest.mockImplementation((channel: UtilityRpcChannel) => {
      if (channel === UtilityRpcChannel.LIBRARY_GET_SWINSIAN_IMPORT_PREFLIGHT) {
        return Promise.resolve(preflight);
      }
      if (channel === UtilityRpcChannel.LIBRARY_IMPORT_SWINSIAN_XML) {
        return Promise.resolve(summary);
      }
      if (channel === UtilityRpcChannel.WATCHED_FOLDERS_ADD) {
        return Promise.resolve({ folder: { id: 1 } });
      }
      return Promise.resolve({});
    });

    const onClose = vi.fn();
    act(() => {
      root.render(<ImportSwinsianXmlModal open={true} onClose={onClose} />);
    });
    await flushMicrotasks();

    expect(container.textContent).toContain("Replace existing native library");
    expect(container.textContent).toContain("replace 40 existing tracks");

    const pathInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Swinsian XML path"]',
    );
    expect(pathInput).not.toBeNull();
    act(() => {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      descriptor?.set?.call(pathInput, "/Users/dj/Music/SwinsianLibrary.XML");
      pathInput?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flushMicrotasks();

    const importBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Backup & Replace Library"),
    );
    expect(importBtn).toBeDefined();
    act(() => {
      importBtn?.click();
    });
    await flushMicrotasks();

    expect(mockRequest).toHaveBeenCalledWith(UtilityRpcChannel.LIBRARY_IMPORT_SWINSIAN_XML, {
      filepath: "/Users/dj/Music/SwinsianLibrary.XML",
      mode: "replace",
    });
    expect(container.textContent).toContain("Imported 120 tracks, 8 playlists, and 2 folders");
    expect(container.textContent).toContain("Backup saved: /tmp/backups/raga-pre-import.db");

    const addFolderBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent.trim() === "Add Folder",
    );
    expect(addFolderBtn).toBeDefined();
    act(() => {
      addFolderBtn?.click();
    });
    await flushMicrotasks();

    expect(mockRequest).toHaveBeenCalledWith(UtilityRpcChannel.WATCHED_FOLDERS_ADD, {
      folderPath: "/Volumes/DJ_SSD/Music",
      label: "Music",
    });
    expect(container.textContent).toContain("Added");
  });
});
