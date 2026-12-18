// @vitest-environment happy-dom
import { TooltipProvider } from "@adahiya/raga-design-system";
import type { SwinsianLibraryPlist, SwinsianTrackDefinition } from "@adahiya/raga-types";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { appStore } from "../store/appStore";
import { LibraryAudioPlayerHeader } from "./libraryView";

const mockStorage = vi.hoisted(() => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    get length() {
      return map.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });
  return map;
});

vi.mock("@number-flow/react", () => ({
  default: ({ value }: { value: number }) => <span>{value}</span>,
}));

vi.mock("../components/trackTable/trackTable", () => ({
  default: () => null,
}));

function makeTrack(id: number, artist: string, name: string): SwinsianTrackDefinition {
  return {
    "Track ID": id,
    "Persistent ID": `PID-${id.toString()}`,
    Name: name,
    Artist: artist,
    Album: "Test Album",
    Genre: "House",
    Size: 10_000_000,
    "Total Time": 240_000,
    "Bit Rate": 320,
    "Sample Rate": 44_100,
    Rating: 80,
    "Track Type": "File",
    Location: `file:///music/${id.toString()}.mp3`,
  };
}

function makeLibrary(tracks: SwinsianTrackDefinition[]): SwinsianLibraryPlist {
  const trackMap: Record<number, SwinsianTrackDefinition> = {};
  for (const track of tracks) {
    trackMap[track["Track ID"]] = track;
  }
  return {
    "Major Version": 1,
    "Minor Version": 1,
    Date: new Date("2026-01-01T00:00:00.000Z"),
    "Application Version": "2.3.0",
    Features: 5,
    "Show Content Ratings": true,
    "Music Folder": "file:///music/",
    "Library Persistent ID": "LIB-1",
    Tracks: trackMap,
    Playlists: [],
  };
}

describe("LibraryAudioPlayerHeader", () => {
  const trackA = makeTrack(101, "Boards of Canada", "Roygbiv");
  const trackB = makeTrack(202, "Aphex Twin", "Windowlicker");

  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mockStorage.clear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    appStore.setState({
      library: makeLibrary([trackA, trackB]),
      selectedTrackId: undefined,
      activeTrackId: undefined,
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    appStore.setState({
      library: undefined,
      selectedTrackId: undefined,
      activeTrackId: undefined,
    });
  });

  it("updates the rendered Now Playing title and artist when selecting track A, switching to track B, and deselecting", () => {
    act(() => {
      root.render(
        <TooltipProvider>
          <LibraryAudioPlayerHeader />
        </TooltipProvider>,
      );
    });

    // Initially no track selected
    expect(container.querySelector("[title]")).toBeNull();
    expect(container.querySelector('[data-testid="bpm-analyze-pill"]')).toBeNull();
    expect(container.querySelector('[data-testid="bpm-pill-trigger"]')).toBeNull();

    // Select track A while mounted
    act(() => {
      appStore.getState().setSelectedTrackId(trackA["Track ID"]);
    });

    const titleAfterA = container.querySelector('[title="Boards of Canada \u2013 Roygbiv"]');
    expect(titleAfterA).not.toBeNull();
    expect(titleAfterA?.textContent).toContain("Boards of Canada");
    expect(titleAfterA?.textContent).toContain("Roygbiv");

    // Switch to track B while mounted (regression test for #472 stale selector)
    act(() => {
      appStore.getState().setSelectedTrackId(trackB["Track ID"]);
    });

    const titleAfterB = container.querySelector('[title="Aphex Twin \u2013 Windowlicker"]');
    expect(titleAfterB).not.toBeNull();
    expect(titleAfterB?.textContent).toContain("Aphex Twin");
    expect(titleAfterB?.textContent).toContain("Windowlicker");
    expect(container.textContent).not.toContain("Boards of Canada");
    expect(container.textContent).not.toContain("Roygbiv");

    // Deselect track while mounted
    act(() => {
      appStore.getState().setSelectedTrackId(undefined);
    });

    expect(container.querySelector('[title="Aphex Twin \u2013 Windowlicker"]')).toBeNull();
    expect(container.textContent).not.toContain("Aphex Twin");
    expect(container.textContent).not.toContain("Windowlicker");
  });
});
