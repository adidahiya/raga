# Raga Web App

Vite SPA built with the Raga design system and a docked command-bar aesthetic.

## Stack
- React 19, Raga design-system primitives, CSS Modules + SCSS
- Design-system command palette (⌘K)
- @glideapps/glide-data-grid for the track table (themed for the dark monochrome look)
- react-resizable-panels for the resizable layout
- wavesurfer.js for the waveform
- zustand + immer (`appStore`)

## Layout (top → bottom)
1. **AppChrome** (`components/chrome/appChrome.tsx`)
   - Logo mark, segmented Tracks/Export toggle, docked command-bar trigger,
     LibraryControls + UserSettingsDropdown.
2. **LibraryView** (`views/libraryView.tsx`)
   - Left: collapsible icon rail (~56 px) with optional playlist tree panel.
   - Right: now-playing bar + audio player + waveform + dark-themed TrackTable.
3. **StatusBar** (`components/library/statusBar.tsx`)
   - Bottom 28 px monospace status bar with library count, analyzer/audio-server state and hotkey hints.

## Theme tokens
Defined by the Raga design system for both color schemes. The app applies the
resolved light/dark theme through the `data-theme` attribute on the document root.

## Command palette
`components/chrome/commandPalette.tsx` registers actions, playlists, and tracks for ⌘K-driven
navigation; switches workspace mode, selects playlists/tracks, triggers analyzer, opens the
hotkeys dialog, and opens settings.

## Hotkeys (preserved)
- ⌘K — open command palette
- ⌘I — global hotkeys dialog
- ⌘F — track filter
- ⌘L — scroll to selected
- Space / arrows — audio player controls
