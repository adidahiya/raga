/* global window */
import { expect, test } from "@playwright/test";

async function loadMockLibraryAndSelectTrack(page, trackId) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  const loadMockBtn = page.getByRole("button", { name: "Load Mock Library" });
  await expect(loadMockBtn).toBeVisible();
  await loadMockBtn.click();

  await page.waitForFunction(
    () => {
      const state = window.__ragaAppStore?.getState();
      return (
        state !== undefined &&
        state.libraryLoadingState === "loaded" &&
        state.nativeLibraryStatus === "ready"
      );
    },
    undefined,
    { timeout: 15_000 },
  );

  await page.evaluate((id) => {
    window.__ragaAppStore.getState().setSelectedTrackId(id);
  }, trackId);

  const serverStatus = await page.evaluate(
    () => window.__ragaAppStore.getState().audioFilesServerStatus,
  );
  if (serverStatus !== "started") {
    const startServerBtn = page.getByRole("button", { name: "Start audio server" });
    await expect(startServerBtn).toBeVisible();
    await startServerBtn.click();
  }

  await page.waitForFunction(
    () => window.__ragaAppStore?.getState().audioFilesServerStatus === "started",
    undefined,
    { timeout: 10_000 },
  );
}

async function waitForWaveformReady(page, expectedTrackId) {
  await page.waitForFunction(
    (trackId) => {
      const state = window.__ragaAppStore?.getState();
      if (!state || state.selectedTrackId !== trackId) {
        return false;
      }
      const ws = state.waveSurfer;
      return ws !== undefined && ws.getDuration() > 0;
    },
    expectedTrackId,
    { timeout: 15_000 },
  );
  // Also confirm the loading overlay is gone once WaveSurfer fires "ready"
  await expect(page.getByText("Loading track audio...")).toBeHidden({ timeout: 10_000 });
}

test.describe("Web Audio playback, waveform, tempo, and BPM analysis", () => {
  test("loads waveform and plays/pauses real synthetic MP3 and CC0 MP3/FLAC clips", async ({
    page,
  }) => {
    await loadMockLibraryAndSelectTrack(page, 1);
    await waitForWaveformReady(page, 1);

    // Start real Web Audio playback
    const playButton = page.getByRole("button", { name: "Play", exact: true });
    await expect(playButton).toBeVisible();
    await playButton.click();

    const pauseButton = page.getByRole("button", { name: "Pause", exact: true });
    await expect(pauseButton).toBeVisible();

    // Verify playback time actually advances
    await page.waitForFunction(
      () => (window.__ragaAppStore?.getState().audioCurrentTimeMs ?? 0) > 150,
      undefined,
      { timeout: 10_000 },
    );

    await pauseButton.click();
    await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();

    // Switch to real CC0 MP3 clip (Track 3: Mesostic - Synth Pop With 4 on the Floor)
    await page.evaluate(() => {
      window.__ragaAppStore.getState().setSelectedTrackId(3);
    });
    await waitForWaveformReady(page, 3);
    const mp3Duration = await page.evaluate(() =>
      window.__ragaAppStore.getState().waveSurfer.getDuration(),
    );
    expect(mp3Duration).toBeGreaterThan(9);

    // Switch to real CC0 FLAC clip (Track 4: Wilfredo Rodriguez - Ambient Music Test)
    await page.evaluate(() => {
      window.__ragaAppStore.getState().setSelectedTrackId(4);
    });
    await waitForWaveformReady(page, 4);
    const flacDuration = await page.evaluate(() =>
      window.__ragaAppStore.getState().waveSurfer.getDuration(),
    );
    expect(flacDuration).toBeGreaterThan(7);
  });

  test("adjusts tempo via +/-10% BPM slider in popover and resets to 0%", async ({ page }) => {
    await loadMockLibraryAndSelectTrack(page, 1);
    await waitForWaveformReady(page, 1);

    const bpmPill = page.getByTestId("bpm-pill-trigger");
    await expect(bpmPill).toBeVisible();
    await expect(bpmPill).toContainText("120.0");

    await bpmPill.click();
    const sliderThumb = page.locator('[aria-label="Tempo adjustment"] [role="slider"]');
    await expect(sliderThumb).toBeVisible();

    // Increase tempo with PageUp (Radix Slider 10-step jump: +1.0% -> 121.2 BPM)
    await sliderThumb.focus();
    await page.keyboard.press("PageUp");

    await page.waitForFunction(
      () => (window.__ragaAppStore?.getState().audioPlaybackRate ?? 1) > 1,
      undefined,
      { timeout: 5_000 },
    );

    const adjustedRate = await page.evaluate(
      () => window.__ragaAppStore.getState().audioPlaybackRate,
    );
    expect(adjustedRate).toBeCloseTo(1.01, 2);
    await expect(bpmPill).toContainText("121.2");
    await expect(page.getByTestId("bpm-pill-delta")).toContainText("+1.0%");

    // Reset playback rate to 1.0 via Reset 0% button
    await page.getByRole("button", { name: "Reset 0%" }).click();
    await page.waitForFunction(
      () => window.__ragaAppStore?.getState().audioPlaybackRate === 1,
      undefined,
      { timeout: 5_000 },
    );
    await expect(bpmPill).toContainText("120.0");
  });

  test("analyzes exact BPM on untagged 128 BPM synthetic click track via web-audio-beat-detector", async ({
    page,
  }) => {
    await loadMockLibraryAndSelectTrack(page, 2);
    await waitForWaveformReady(page, 2);

    // Track 2 has no BPM tag, so the header BPM pill renders the Analyze action
    const analyzeButton = page.getByRole("button", { name: /Analyze/ });
    await expect(analyzeButton).toBeVisible();
    await analyzeButton.click();

    // Wait for real Web Audio decodeAudioData + web-audio-beat-detector analyzeBPM + mock tag write
    await page.waitForFunction(
      () => {
        const state = window.__ragaAppStore?.getState();
        const bpm = state?.tracksById?.[2]?.bpm ?? state?.library?.Tracks[2]?.BPM;
        return typeof bpm === "number" && bpm > 0;
      },
      undefined,
      { timeout: 15_000 },
    );

    const detectedBpm = await page.evaluate(() => {
      const state = window.__ragaAppStore.getState();
      return state.tracksById?.[2]?.bpm ?? state.library?.Tracks[2]?.BPM;
    });
    expect(detectedBpm).toBeGreaterThanOrEqual(127);
    expect(detectedBpm).toBeLessThanOrEqual(129);
    await expect(page.getByText(`${String(detectedBpm)}.0`)).toBeVisible();
  });
});
