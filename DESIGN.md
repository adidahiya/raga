---
name: Raga
description: Operate-mode visual design system for DJ music library management (Swinsian to Rekordbox)
colors:
  obsidian-canvas: "#101114"
  studio-panel: "#16171a"
  deck-surface: "#1c1d22"
  raised-surface: "#23252b"
  chrome-surface: "#2c2e35"
  paper-canvas: "#ffffff"
  alabaster-panel: "#f7f7f9"
  mist-surface: "#eef0f3"
  slate-surface: "#e3e6ec"
  pewter-surface: "#d6dae2"
  ink-primary-dark: "#f5f5f7"
  ink-secondary-dark: "#c9cad0"
  ink-muted-dark: "#8b8d96"
  ink-disabled-dark: "#5a5c64"
  ink-primary-light: "#0e1014"
  ink-secondary-light: "#2c2f37"
  ink-muted-light: "#5d6170"
  ink-disabled-light: "#9ea1ab"
  indigo-accent: "#5b6cff"
  indigo-action: "#4a59e6"
  indigo-deep: "#3b48bf"
  indigo-text-dark: "#8e9aff"
  coral-warm: "#ff8a66"
  coral-hover: "#ffae93"
  coral-deep: "#9c4426"
  fg-on-accent: "#ffffff"
  fg-on-warm: "#2a0e05"
  fg-on-danger-dark: "#1a0606"
  signal-success-dark: "#4ade80"
  signal-warning-dark: "#fbbf24"
  signal-danger-dark: "#f87171"
  signal-info-dark: "#60a5fa"
  signal-success-light: "#15803d"
  signal-warning-light: "#b45309"
  signal-danger-light: "#dc2626"
  signal-info-light: "#2563eb"
typography:
  display:
    fontFamily: "Archivo, Inter, sans-serif"
    fontSize: "32px"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  h1:
    fontFamily: "Archivo, Inter, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "Archivo, Inter, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  h2:
    fontFamily: "Archivo, Inter, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0"
  title:
    fontFamily: "Archivo, Inter, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "0"
  body:
    fontFamily: "Archivo, Inter, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0"
  body-sm:
    fontFamily: "Archivo, Inter, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0"
  caption:
    fontFamily: "Archivo, Inter, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0.01em"
  micro:
    fontFamily: "Archivo, Inter, sans-serif"
    fontSize: "10px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.06em"
  nano:
    fontFamily: "Archivo, Inter, sans-serif"
    fontSize: "9px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.04em"
  mono-lg:
    fontFamily: '"JetBrains Mono", "IBM Plex Mono", "SF Mono", Menlo, monospace'
    fontSize: "16px"
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: "0"
  mono-md:
    fontFamily: '"JetBrains Mono", "IBM Plex Mono", "SF Mono", Menlo, monospace'
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0"
  mono-sm:
    fontFamily: '"JetBrains Mono", "IBM Plex Mono", "SF Mono", Menlo, monospace'
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0"
  mono-xs:
    fontFamily: '"JetBrains Mono", "IBM Plex Mono", "SF Mono", Menlo, monospace'
    fontSize: "10px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.12em"
rounded:
  xs: "3px"
  sm: "5px"
  md: "8px"
  lg: "12px"
  xl: "16px"
  pill: "999px"
spacing:
  1: "4px"
  2: "8px"
  3: "12px"
  4: "16px"
  5: "20px"
  6: "24px"
  7: "28px"
  8: "32px"
  9: "36px"
  10: "40px"
components:
  button-primary:
    backgroundColor: "{colors.indigo-action}"
    textColor: "{colors.fg-on-accent}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    height: "34px"
    padding: "0 14px"
  button-primary-hover:
    backgroundColor: "{colors.indigo-accent}"
  button-warm:
    backgroundColor: "{colors.coral-warm}"
    textColor: "{colors.fg-on-warm}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    height: "34px"
    padding: "0 14px"
  button-warm-hover:
    backgroundColor: "{colors.coral-hover}"
  button-danger:
    backgroundColor: "{colors.signal-danger-dark}"
    textColor: "{colors.fg-on-danger-dark}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    height: "34px"
    padding: "0 14px"
  input-default:
    backgroundColor: "{colors.deck-surface}"
    textColor: "{colors.ink-primary-dark}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    height: "34px"
    padding: "0 12px"
  card-default:
    backgroundColor: "{colors.deck-surface}"
    textColor: "{colors.ink-primary-dark}"
    rounded: "{rounded.md}"
    padding: "16px"
  dialog-content:
    backgroundColor: "{colors.studio-panel}"
    textColor: "{colors.ink-primary-dark}"
    rounded: "{rounded.md}"
    padding: "24px"
  kbd:
    textColor: "{colors.ink-muted-dark}"
    typography: "{typography.micro}"
    rounded: "{rounded.xs}"
    height: "20px"
    padding: "0 6px"
---

# Design System: Raga

## Overview

**Creative North Star: "The Precision DJ Console"**

Raga is an **Operate-mode** desktop and web tool for DJs managing large music libraries—importing Swinsian plists, analyzing BPM and waveforms, tagging genres, and exporting Rekordbox XML. Its visual language is built for sustained, keyboard-first library curation in dim booths and studio desks: high information density, crisp tonal surface separation, unmistakable focus and selection states, and zero decorative clutter.

Every visual value originates in a single TypeScript token manifest (`packages/raga-design-system/src/tokens/tokens.ts`), compiled into CSS custom properties (`packages/raga-design-system/src/styles/tokens.css`) and registered with Tailwind CSS v4 via `@theme inline` (`packages/raga-design-system/src/styles/global.css`). Dark mode is the default root theme (`:root`, `:root[data-theme="dark"]`); light mode (`:root[data-theme="light"]`) swaps surface, text, border, semantic, and overlay tokens while keeping brand accent ramps invariant.

**Key Characteristics:**

- **Operate-mode density:** Compact control heights (28px / 34px / 40px) and a 13px default body scale let DJs scan dense playlist trees, track tables, and audio meters without wasted chrome.
- **Dual-accent hierarchy:** Cool studio indigo (`#5b6cff`) drives primary actions, focus rings, and active selection; warm coral (`#ff8a66`) marks high-signal ratings, audio highlights, and secondary focal controls.
- **Tonal surface stepping:** Five calibrated neutral surfaces (`surface-0` through `surface-4`) paired with hairline alpha borders establish panel hierarchy without heavy drop shadows.
- **Hardware-inspired telemetry:** Monospace readouts (`JetBrains Mono`) and glowing status LEDs (`StatusPill`) distinguish machine data (BPM, durations, shortcuts, sync status) from editorial labels (`Archivo`).
- **Accessible by default:** Every core text/surface and button foreground/background pair is automated against WCAG AA (4.5:1) in `tokens.test.ts`, and `global.css` respects `@media (prefers-reduced-motion: reduce)`.

## Colors

Raga uses a dark-first, dual-theme architecture where neutral surfaces and semantic status inks invert cleanly between `:root[data-theme="dark"]` and `:root[data-theme="light"]`, while the indigo and warm-coral accent ramps stay constant across themes.

### Primary (Studio Indigo — `accent`)

Full 10-step ramp (`50` `#eef0ff` through `900` `#212973`), shared identically across dark and light themes:

- **Indigo Action** (`--accent-600`, `#4a59e6`): Primary button fill, active toggle-group items, and primary icon buttons; paired with `#ffffff` (`--fg-on-accent`) to exceed WCAG AA 4.5:1.
- **Indigo Accent** (`--accent-500`, `#5b6cff`): Primary button hover, progress bars, slider tracks, and the translucent 3px focus ring (`color-mix(in srgb, var(--accent-500) 25%, transparent)`).
- **Indigo Text** (`--text-accent`): `#8e9aff` (`accent-300`) in dark mode and `#3b48bf` (`accent-700`) in light mode for links, accent badges, and highlighted metadata on `surface-1`.
- **Indigo Deep** (`--accent-700`, `#3b48bf`): Active press state and the 1px lower bezel highlight on primary buttons.

### Secondary (Warm Coral — `accent2`)

Full 10-step ramp (`50` `#fff1ec` through `900` `#6e2f17`), shared across dark and light themes:

- **Coral Warm** (`--accent2-500`, `#ff8a66`): Warm CTA buttons (`Button variant="warm"`), warm progress indicators, and expressive highlights; paired with dark espresso ink (`--fg-on-warm`, `#2a0e05`) for high contrast.
- **Coral Hover / Star Fill** (`--accent2-300` `#ffae93`, `--accent2-400` `#ff9a7d`): Warm button hover and default filled star color in `Rating`.
- **Coral Text** (`--text-warm`): `#ffae93` in dark mode and `#9c4426` (`accent2-800`) in light mode for warm badges and callouts.

### Semantic (Signal Palette)

Calibrated separately per theme so every status ink passes 4.5:1 on `surface-1`:

- **Success** (`--semantic-success`): `#4ade80` (dark) / `#15803d` (light) — completed conversions, synced libraries, healthy audio server.
- **Warning** (`--semantic-warning`): `#fbbf24` (dark) / `#b45309` (light) — missing metadata, partial matches, caution prompts.
- **Danger** (`--semantic-danger`, `--semantic-danger-hover`): `#f87171` / `#fa8585` (dark, with `--fg-on-danger` `#1a0606`) and `#dc2626` / `#ef4444` (light, with `--fg-on-danger` `#ffffff`) — destructive actions and conversion errors.
- **Info** (`--semantic-info`): `#60a5fa` (dark) / `#2563eb` (light) — in-flight analysis and informational pills.
- **Idle** (`--semantic-idle`): `#5a5c64` (dark) / `#9ea1ab` (light) — inactive or disconnected states.

### Neutral (Surfaces, Ink, Borders & Overlays)

- **Five-step surface ladder** (`--surface-0` → `--surface-4`):
  - Dark: `#101114` (recessed canvas) → `#16171a` (app shell / dialogs) → `#1c1d22` (cards / inputs) → `#23252b` (raised panels) → `#2c2e35` (highest chrome).
  - Light: `#ffffff` → `#f7f7f9` → `#eef0f3` → `#e3e6ec` → `#d6dae2`.
- **Ink hierarchy** (`--text-primary`, `--text-secondary`, `--text-muted`, `--text-disabled`):
  - Dark: `#f5f5f7`, `#c9cad0`, `#8b8d96`, `#5a5c64`.
  - Light: `#0e1014`, `#2c2f37`, `#5d6170`, `#9ea1ab`.
- **Hairline alpha borders** (`--border-subtle`, `--border-default`, `--border-strong`):
  - Dark: white at `5%`, `9%`, `16%` alpha.
  - Light: black at `5%`, `10%`, `18%` alpha.
- **Interactive overlays** (`--overlay-white-subtle`, `--overlay-white-soft`, `--overlay-white-fill`): Hover and resting fills on raised surfaces (`4% / 6% / 8%` white in dark mode, automatically flipped to `4% / 6% / 8%` black in light mode).
- **Scrims** (`--overlay-black-scrim-25` through `50`): Always black, softened in light mode (`10% / 12% / 16% / 22%` vs `25% / 30% / 40% / 50%` in dark mode) for modal backdrops and elevation shadows.

### Named Rules

**The Dual-Accent Discipline Rule.** Reserve Studio Indigo (`accent`) for interactive intent (primary actions, focus rings, selected rows) and Warm Coral (`accent2`) for music-curation signals (star ratings, warm highlights, secondary focal actions). Never use both accents at full saturation side by side in the same toolbar group.

**The AA Contrast Gate Rule.** Every foreground/background pair used for readable copy or controls must meet at least 4.5:1 in both dark and light themes and be covered by `packages/raga-design-system/src/tokens/tokens.test.ts`.

## Typography

**Display & Body Font:** `Archivo, Inter, sans-serif` (`--font-sans`) — a tight, geometric grotesque that holds crisp legibility at 11px–13px Operate-mode sizes without feeling cramped.

**Label & Telemetry Font:** `"JetBrains Mono", "IBM Plex Mono", "SF Mono", Menlo, monospace` (`--font-mono`) — reserved for BPM values, timestamps, track counts, keyboard shortcuts (`Kbd`), command-palette group headings, and uppercase section labels.

### Hierarchy

- **Display** (`--text-display`, 600, 32px, 1.15 line-height, -0.02em tracking): Top-level view hero or empty-state anchors.
- **H1** (`--text-h1`, 600, 24px, 1.2 line-height, -0.01em tracking): Primary page titles.
- **Headline** (`--text-headline`, 600, 20px, 1.25 line-height, -0.01em tracking): Section headers and major drawer titles.
- **H2** (`--text-h2`, 600, 16px, 1.3 line-height, 0 tracking): Dialog titles (`DialogTitle`) and card section headers.
- **Title** (`--text-title`, 600, 15px, 1.35 line-height, 0 tracking): Compact panel headers and sub-section titles.
- **Body** (`--text-body`, 400, 13px, 1.55 line-height, 0 tracking): Default document body, buttons (`md`/`lg`), inputs, tree rows, and command items.
- **Body Sm** (`--text-body-sm`, 400, 12px, 1.5 line-height, 0 tracking): Compact controls (`Button size="sm"`), dense metadata, and secondary descriptions.
- **Caption** (`--text-caption`, 500, 11px, 1.4 line-height, 0.01em tracking): Badges, status pills, command-palette descriptions, and helper hints.
- **Micro** (`--text-micro`, 600, 10px, 1.3 line-height, 0.06em tracking): `Kbd` keycaps and ultra-compact metadata tags.
- **Nano** (`--text-nano`, 600, 9px, 1.3 line-height, 0.04em tracking): Meter ticks and tight inline badges.
- **Mono Lg / Md / Sm / Xs** (`--text-mono-*`, 500–600, 16px / 13px / 11px / 10px): Numeric telemetry, BPM readouts, durations, and uppercase tracked headers (`--tracking-header: 0.16em`, `--tracking-label: 0.18em`, `monoXs` `0.12em`).

## Layout

Raga uses a strict **4px base spacing unit** (`--spacing: var(--spacing-1)` = `4px`), exposed from `--spacing-1` (4px) through `--spacing-10` (40px) so every Tailwind numeric utility (`p-3`, `gap-2`, `h-4`) stays token-driven.

- **Control height cadence:** `sm` = `28px` (`--size-control-sm`), `md` = `34px` (`--size-control-md`, default), `lg` = `40px` (`--size-control-lg`). Icon buttons are square at the same three steps.
- **Icon sizing scale:** `xs` = `10px`, `sm` = `12px`, `md` = `14px` (default inside controls and dialog close buttons), `lg` = `18px`.
- **Chrome & container padding:**
  - Sections: `40px` horizontal (`--size-section-px`), `32px` vertical (`--size-section-py`).
  - Cards: `16px` (`--size-card-p`); Dialogs: `24px` (`p-6`).
  - Controls: `12px` horizontal (`--size-control-px`), `8px` vertical (`--size-control-py`), `6px` internal gap (`--size-control-gap`).
  - Buttons: `10px` (`sm`), `14px` (`md`), `16px` (`lg`) horizontal padding.
  - Popovers & menus: `4px` inner padding (`--size-popover-p`), `4px` popover offset, `6px` tooltip offset.
  - Pills & badges: `8px` horizontal, `2px` vertical, `6px` dot-to-label gap.
- **Tree indentation:** `16px` per nesting level by default (`--tree-level-offset`), with a `6px` base inset so root icons align cleanly.

## Elevation & Depth

Raga relies on **tonal surface layering** (`surface-0` through `surface-4`) and **1px alpha borders** (`border-subtle` / `border-default` / `border-strong`) for resting hierarchy, reserving `box-shadow` for floating overlays, interactive tactile bevels, and LED-style status glows.

### Shadow Vocabulary

- **Primary Button Bevel & Glow** (`--shadow-button-primary`): `0 1px 0 var(--accent-700), 0 4px 12px color-mix(in srgb, var(--accent-500) 20%, transparent)` — subtle bottom hardware lip plus soft indigo cast.
- **Warm & Danger Button Glows** (`--shadow-button-warm`, `--shadow-button-danger`): `0 4px 12px color-mix(in srgb, <token> 20%, transparent)` — colored cast matching warm coral or danger fill.
- **Elevated Card** (`--shadow-card-elevated`): `0 4px 16px var(--overlay-black-scrim-30)` — raised panels when lifted above `surface-1`.
- **Tooltip** (`--shadow-tooltip`): `0 8px 24px var(--overlay-black-scrim-40)` — floating helper callouts.
- **Popover / Dialog / Command Palette** (`--shadow-popover`): `0 24px 48px var(--overlay-black-scrim-50)` — modal surfaces and floating menus over `bg-overlay-black-50` scrims.
- **Status Pill LED Glows** (`--shadow-pill-success`, `--shadow-pill-warning`, `--shadow-pill-danger`, `--shadow-pill-info`): `0 0 6px color-mix(in srgb, var(--semantic-*) 60%, transparent)` — 6px halo around the 6px status indicator dot.
- **Control Micro-Shadows** (`--shadow-switch-thumb`, `--shadow-knob-glow`, `--shadow-icon-pill-glow`, `--shadow-avatar-glow`): Tactile affordances for switch thumbs, slider knobs, and primary icon pills.

**The Layered Chrome Rule.** Step resting panels up one surface level (`surface-1` → `surface-2` → `surface-3`) with a 1px `--border-default` outline before reaching for a drop shadow. Reserve `--shadow-popover` and `--shadow-tooltip` strictly for portaled overlays.

## Shapes

Raga pairs crisp, compact corners with 1px hairline borders so dense toolbars and tables stay sharp and scannable:

- **Extra-small (`--radius-xs`, 3px):** Keyboard keycaps (`Kbd`), rating focus outlines, and tight micro-controls.
- **Small (`--radius-sm`, 5px):** Default interactive controls — `Button` (`sm`/`md`), `IconButton`, `Input`, `Badge`, `ToggleGroupItem`, `CommandItem`, and `Tree` rows.
- **Medium (`--radius-md`, 8px):** Containers and large controls — `Card`, `DialogContent`, `Command`, `Button` (`lg`), and segmented `ToggleGroup` rails.
- **Large / Extra-large (`--radius-lg` 12px, `--radius-xl` 16px):** Feature panels and showcase surfaces.
- **Pill (`--radius-pill`, 999px):** `StatusPill`, `Progress` tracks, `Switch` rails, `Spinner`, and indicator dots.
- **Shared focus ring (`@utility focus-ring`):** Applied via `focus-visible:focus-ring` or `focus-within:focus-ring` on every focusable primitive: a 3px (`--size-focus-ring`) translucent `--accent-500` (25%) outline with `outline-offset: 0` and an 80% `--accent-500` border tint.

## Components

All primitives live in `packages/raga-design-system/src/primitives/`, wrap Radix UI / `cmdk` / `sonner`, and merge classes through `cn` (`packages/raga-design-system/src/lib/cn.ts`, which teaches `tailwind-merge` about every custom `--text-*` and `--shadow-*` token).

### Buttons & IconButton

Tactile, compact controls with `cva` variants (`primary`, `secondary`, `ghost`, `danger`, `warm`) and three heights (`sm` 28px, `md` 34px, `lg` 40px).

- **Defaults:** `Button` defaults to `variant="primary"`, `size="md"`, and `type="button"` (preventing accidental form submission) and supports `asChild` via Radix `Slot`. `IconButton` defaults to `variant="secondary"`, `size="md"`, and requires `aria-label` at the TypeScript level.
- **States:** Hover brightens fill or lifts to `overlay-white-fill`; active deepens fill; `focus-visible` renders `focus-ring`; `disabled` drops to 40% fill opacity, disables pointer events, and clears button shadows.

### Inputs, Textarea, Select & FileInput

Grounded form fields resting on `surface-2` with 1px `border-default` and `radius-sm` (5px).

- **Anatomy:** `Input` is a 34px flex wrapper (`focus-within:focus-ring`) supporting `leadingIcon` and `trailing` slots. `Textarea` starts at `56px` (`--size-textarea-min-h`). `Select` uses Radix Select with `128px` minimum width and portaled `shadow-popover` menu items.
- **Disabled state:** Shifts to `surface-1` at 50% opacity with `pointer-events-none`.

### ToggleGroup & SegmentedControl

Binary and single/multi-choice mode switchers built on Radix `ToggleGroup`.

- **Variants:** `default` renders discrete bordered pills (`data-[state=on]` fills with `accent-600` and `fg-on-accent`); `segmented` nests items inside an `overlay-white-soft` bordered rail (`radius-md`, `p-0.5`), lifting the active segment to `surface-0` with `border-default`.
- **SegmentedControl:** Typed single-select wrapper over `variant="segmented"` that prevents deselecting the active value and supports `fullWidth` and per-item `disabled`.

### Badges & StatusPill

Compact inline metadata and live telemetry indicators (`11px` caption weight 500, `8px × 2px` padding).

- **Badge:** Rectangular (`radius-sm`, 5px) in `neutral`, `accent`, or `warm` tinted borders.
- **StatusPill:** Fully rounded (`radius-pill`, 999px) with a 6px glowing status dot across five tones (`success`, `warning`, `danger`, `info`, `idle`).

### Cards

Minimal tonal containers (`surface-2`, 1px `border-default`, `radius-md` 8px, `text-primary`) with zero default shadow so nested content controls its own spacing.

### Dialog & CommandPalette

Keyboard-accessible modal workflows built on Radix `Dialog` and `cmdk`.

- **Dialog:** Centered `surface-1` panel (`max-w-lg`, `p-6`, `radius-md`, `border-strong`, `shadow-popover`) over a 50% black scrim (`bg-overlay-black-50`), with an optional top-right `Close` button (`aria-label="Close"`) and `DialogHeader` / `DialogTitle` / `DialogDescription` / `DialogFooter`.
- **CommandPalette:** Embeds `Command` inside a `Dialog` (`max-w-xl`, `p-0`), automatically wiring visually hidden `DialogTitle`/`DialogDescription` for screen readers, fuzzy filtering via `cmdk` (or custom `filter` / `renderResults`), and uppercase mono group headings (`CommandGroup`).

### Tree

High-density, memoized playlist and folder hierarchy (`role="tree"`, `role="treeitem"`, `role="group"`) with `useTree` state management.

- **Keyboard & ARIA:** Implements WAI-ARIA roving `tabIndex` (`0` on active row, `-1` on others), `aria-level`, `aria-expanded`, `aria-selected`, and full keyboard navigation (`ArrowDown`/`ArrowUp` traverse visible rows, `ArrowRight` expands or moves to first child, `ArrowLeft` collapses or moves to parent, `Home`/`End` jump to bounds, `Enter`/`Space` select or toggle, `*` expands all).
- **Check state:** Computes bottom-up `checked` and `indeterminate` folder states across leaf nodes.

### Rating

Five-star (configurable `count` and `fractions`) track rating control defaulting to warm coral (`accent2-400`).

- **Keyboard & ARIA:** Exposes `role="radiogroup"` with per-segment `role="radio"` buttons (`aria-checked`, `aria-label="X of N"`), `aria-readonly`, `aria-disabled`, and keyboard control via `ArrowRight`/`ArrowUp`, `ArrowLeft`/`ArrowDown`, `Home` (0), and `End` (`count`).

### Progress, Spinner & Kbd

- **Progress:** Pill-shaped track (`sm` 4px, `md` 6px, `lg` 8px) with determinate transform fill, optional `striped`/`animated` stripes (`progress-stripes`), and `value={null}` indeterminate sweep (`progress-indeterminate`), both gated by `motion-safe:` and global `@media (prefers-reduced-motion: reduce)`.
- **Spinner:** Accessible `role="status"` (`aria-live="polite"`, default `aria-label="Loading"`) border ring in five sizes (`xs`–`xl`) that spins only under `motion-safe:` and softens to 60% opacity under `motion-reduce:`.
- **Kbd:** `20px` tall (`min-w: 18px`) monospace micro keycap (`radius-xs`, `overlay-white-subtle`, `border-default`) for surfacing shortcuts in menus and command palettes.

### Motion & Reduced Motion

Transitions stay crisp and utilitarian (`transition-colors`, `transition-opacity duration-150`, `transition-transform duration-200`). `packages/raga-design-system/src/styles/global.css` enforces `@media (prefers-reduced-motion: reduce)` globally—clamping `animation-duration` and `transition-duration` to `0.01ms` and `animation-iteration-count` to `1`—so keyframe animations (`progress-stripes`, `progress-indeterminate`) and transitions stop for motion-sensitive users while still firing `animationend`/`transitionend` events required by Radix portals.

## Do's and Don'ts

### Do:

- **Do** edit `packages/raga-design-system/src/tokens/tokens.ts` and run `yarn workspace @adahiya/raga-design-system run gen:tokens` whenever adding or changing a visual token, so `tokens.css` stays in sync (enforced by `check:tokens` in `check-lint`).
- **Do** compose conditional Tailwind classes inside `raga-design-system` with `cn` (`src/lib/cn.ts`) so custom `--text-*` font-size utilities never clobber foreground color utilities like `text-fg-on-accent`.
- **Do** pair every interactive primitive with `focus-visible:focus-ring` (or `focus-within:focus-ring` for composite inputs) and test keyboard navigation + ARIA attributes alongside pointer clicks.
- **Do** use `--font-mono` (`font-mono`) for BPM, track durations, counts, and shortcut keycaps, and `--font-sans` (`font-sans`) for prose, labels, and titles.
- **Do** verify new color combinations in both `:root[data-theme="dark"]` and `:root[data-theme="light"]` against the 4.5:1 WCAG AA floor.

### Don't:

- **Don't** edit `packages/raga-design-system/src/styles/tokens.css` by hand; it is auto-generated and `check-lint` will fail on drift.
- **Don't** hardcode hex colors, pixel radii, or raw `box-shadow` strings in primitives or app components when a token exists in `TOKENS`.
- **Don't** render icon-only buttons without an explicit `aria-label` (use `IconButton`, which enforces it in TypeScript).
- **Don't** ship unguarded CSS animations or infinite loops that bypass `@media (prefers-reduced-motion: reduce)` or `motion-safe:`.
- **Don't** stack heavy drop shadows on resting cards or panels; use the `surface-0` → `surface-4` tonal ladder and 1px hairline borders instead.
