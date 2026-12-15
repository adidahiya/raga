import { describe, expect, it, vi } from "vitest";

import {
  APPLE_MUSIC_PERMISSION_DENIED,
  AppleMusicBridge,
  AppleMusicBridgeError,
  type ExecFileLike,
} from "./appleMusicBridge.js";
import { isAllowedExternalUrl } from "./shellAllowlist.js";

describe("AppleMusicBridge & shellAllowlist", () => {
  it("uses pgrep -x Music for zero-launch running check without calling osascript", async () => {
    const mockExec = vi.fn<ExecFileLike>((file) => {
      if (file === "/usr/bin/pgrep") {
        return Promise.resolve({ stdout: "1234\n", stderr: "" });
      }
      return Promise.reject(new Error("Unexpected call"));
    });

    const bridge = new AppleMusicBridge({ execFile: mockExec, platform: "darwin" });
    expect(await bridge.isMusicAppRunning()).toBe(true);
    expect(mockExec).toHaveBeenCalledWith("/usr/bin/pgrep", ["-x", "Music"], { timeout: 3_000 });

    const stoppedExec = vi.fn<ExecFileLike>(() =>
      Promise.reject(new Error("Command failed: pgrep -x Music")),
    );
    const stoppedBridge = new AppleMusicBridge({ execFile: stoppedExec, platform: "darwin" });
    expect(await stoppedBridge.isMusicAppRunning()).toBe(false);
  });

  it("maps AppleEvent -1743 error to APPLE_MUSIC_PERMISSION_DENIED", async () => {
    const mockExec = vi.fn<ExecFileLike>(() => {
      const err = new Error("osascript failed") as Error & { stderr?: string };
      err.stderr = "execution error: Not authorized to send Apple events to Music. (-1743)";
      return Promise.reject(err);
    });

    const bridge = new AppleMusicBridge({ execFile: mockExec, platform: "darwin" });
    await expect(bridge.listPlaylists()).rejects.toMatchObject({
      name: "AppleMusicBridgeError",
      code: APPLE_MUSIC_PERMISSION_DENIED,
    });
    await expect(bridge.listPlaylists()).rejects.toBeInstanceOf(AppleMusicBridgeError);
  });

  it("passes fetchPlaylistTracks & playTrack parameters safely via JSON argv (never string interpolation)", async () => {
    const calls: { file: string; args: readonly string[] }[] = [];
    const mockExec = vi.fn<ExecFileLike>((file, args) => {
      calls.push({ file, args });
      const payloadArg = args[args.length - 1];
      if (payloadArg.includes('"action"')) {
        return Promise.resolve({ stdout: JSON.stringify({ found: true }), stderr: "" });
      }
      return Promise.resolve({
        stdout: JSON.stringify({
          resolvedBy: "persistent_id",
          resolvedExternalId: "FAV123",
          resolvedName: 'Favorite "Songs"',
          expectedCount: 1,
          rawCount: 1,
          completeRead: true,
          tracks: [
            {
              persistentId: "ABC123",
              title: "M04A",
              artist: "Maurizio",
              album: "",
              albumArtist: "",
              genre: "Techno",
              year: 1995,
              durationMs: 354_000,
              cloudStatus: "subscription",
              dateAdded: "2026-12-10T00:00:00.000Z",
              mediaKind: "song",
            },
          ],
        }),
        stderr: "",
      });
    });

    const bridge = new AppleMusicBridge({ execFile: mockExec, platform: "darwin" });
    const res = await bridge.fetchPlaylistTracks({
      externalId: "FAV123",
      name: 'Favorite "Songs"; rm -rf /',
    });
    expect(res.completeRead).toBe(true);
    expect(res.tracks).toHaveLength(1);

    expect(calls[0].file).toBe("/usr/bin/osascript");
    expect(calls[0].args[0]).toBe("-l");
    expect(calls[0].args[1]).toBe("JavaScript");
    expect(calls[0].args[3]).not.toContain("rm -rf");
    expect(calls[0].args[4]).toBe("--");
    expect(JSON.parse(calls[0].args[5])).toEqual({
      externalId: "FAV123",
      name: 'Favorite "Songs"; rm -rf /',
    });

    const played = await bridge.playTrack("ABC123", "Favorite Songs");
    expect(played).toBe(true);
    expect(JSON.parse(calls[1].args[5])).toEqual({
      persistentId: "ABC123",
      playlistHint: "Favorite Songs",
      action: "play",
    });
  });

  it("enforces strict https:// and x-apple.systempreferences: allowlist in shellAllowlist", () => {
    expect(isAllowedExternalUrl("https://bandcamp.com/search?q=Maurizio%20M04A")).toBe(true);
    expect(
      isAllowedExternalUrl(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
      ),
    ).toBe(true);

    expect(isAllowedExternalUrl("http://bandcamp.com/search?q=test")).toBe(false);
    expect(isAllowedExternalUrl("file:///etc/passwd")).toBe(false);
    expect(isAllowedExternalUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedExternalUrl("data:text/html,hello")).toBe(false);
    expect(isAllowedExternalUrl("")).toBe(false);
  });
});
