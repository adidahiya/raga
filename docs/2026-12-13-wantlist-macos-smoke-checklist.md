# Wantlist & macOS Apple Music Interop — Live macOS Smoke Checklist

Run this checklist on macOS (`yarn workspace @adahiya/raga-app start` or a packaged `.app` from `yarn workspace @adahiya/raga-app make`) after merging PRs #500, #501, and #502.

## 1. Zero-Launch & Opt-In Automation Safety

- [ ] Quit **Music.app** completely (`Cmd+Q`).
- [ ] Launch Raga and wait 15 seconds on the **Tracks** tab.
  - **Expected:** `Music.app` does **not** launch, and macOS shows **no** Automation permission prompt.
- [ ] Switch to the **Wantlist** tab and click **Sync Now** while `Music.app` is still quit.
  - **Expected:** Inline notice _"Music.app isn't running"_ appears with an **Open Music & Sync** button (`Music.app` still not launched automatically).

## 2. Automation Permission & First-Time Sync

- [ ] Open **Music.app** and click **Sync Now** (or click **Open Music & Sync**).
  - **Expected:** macOS displays the Automation prompt containing the `NSAppleEventsUsageDescription` rationale from `forge.config.mjs`.
- [ ] Test declining Automation once (or toggling Raga off in **System Settings → Privacy & Security → Automation**), then click **Sync Now**:
  - **Expected:** Inline warning banner appears with **Open Privacy Settings** (opens Automation pane) and **Retry Sync**.
- [ ] Re-enable Automation for Raga and click **Retry Sync**:
  - **Expected:** Raga automatically seeds **Favorite Songs** with a 30-day cutoff, imports recent favorites into **To Acquire**, skips pre-cutoff historical tracks (`N archived` badge), and completes in < 1 second.

## 3. Sources & Cutoff Window

- [ ] Click **Sources: Favorite Songs** to open the **Wantlist Sources & Sync Settings** modal.
  - **Expected:** Live Apple Music playlists load (including `"Favorites - to download"`) with accurate track counts.
- [ ] Enable `"Favorites - to download"`, save, and click **Sync Now**:
  - **Expected:** New playlist tracks appear without duplicating tracks already in **Favorite Songs**.
- [ ] Widen cutoff from `Last 30 days` to `Last 90 days` and click **Pull older favorites**:
  - **Expected:** Archived favorites in the 31–90 day window promote into **To Acquire** without resurrecting explicitly dismissed items.

## 4. Hunting Workflow & `playTrack` Latency

- [ ] Click **▶ Music** on a recent Apple Music item in **To Acquire**:
  - **Expected:** `Music.app` immediately begins playing the exact track (playlist-first lookup should feel near-instant even on a 44k-track library).
- [ ] Click **Bandcamp ↗** on a bracketed title (e.g. `Maurizio — M04A (Full 12" Length)`):
  - **Expected:** Default browser opens `https://bandcamp.com/search?q=Maurizio%20M04A`.
- [ ] Click **Copy Nicotine+** on a remix or co-artist title:
  - **Expected:** Clipboard contains the cleaned Soulseek query (stripped `feat.` / `Full 12" Length`, kept remix clause, comma replaced with space) and confirmation toast appears.

## 5. SSD Ingestion, Matching & Format Swap Survival

- [ ] Drop a newly acquired AIFF/FLAC file matching a **To Acquire** item into a watched SSD folder.
  - **Expected:** Green match badge updates on the **Wantlist** tab and **Ready to Confirm** strip surfaces the match.
- [ ] Click **Confirm** (or **Confirm All Exact**):
  - **Expected:** Item moves to **Acquired**; clicking **Open in Tracks** switches to **Tracks** and highlights the matched library track.
- [ ] Click **Not a Match** on a false positive, reload Raga:
  - **Expected:** That `(wantlistItem, track)` pair stays suppressed.
- [ ] Un-favorite a track in **Music.app** and click **Sync Now**:
  - **Expected:** The item remains in **To Acquire** with your notes intact and displays the **Unfavorited in Music** badge.
