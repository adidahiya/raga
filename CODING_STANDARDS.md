# Raga — Coding Standards

This document captures review-level coding standards that require engineering judgment. Automated formatting, import sorting, type-only imports, and `no-console` are enforced by ESLint and Prettier (see `eslint.config.mjs`).

## TypeScript & Shared Types

- Strict mode is enabled across all packages. Avoid `any`; prefer narrow types, discriminated unions, and `satisfies`.
- Define new IPC event channels and payload types in `packages/raga-types/src/api/` (`ClientEventChannel` / `ServerEventChannel`) before implementing handlers in `raga-app` or callers in `raga-web-app`.

## React & UI

- Use **early returns** to reduce nesting and keep render logic flat.
- Use primitives and hooks from `@adahiya/raga-design-system` (built on Radix UI + Tailwind CSS v4). When editing design tokens in `packages/raga-design-system/src/tokens/tokens.ts`, regenerate CSS variables with `yarn workspace @adahiya/raga-design-system run gen:tokens`.
- Style with **Tailwind CSS v4 utilities** (mapped to design tokens via `@theme inline`) and **Sass CSS modules** (`.module.scss`) for component-specific layout rules; avoid raw inline styles.
- Use `cn` inside `raga-design-system` and `classNames` in `raga-web-app` for conditional class names.
- Name event handlers with the `handle` prefix: `handleClick`, `handleKeyDown`.
- Add accessibility attributes on interactive elements: `tabIndex`, `aria-label`, and `onKeyDown` alongside `onClick`.

## State Management (`raga-web-app`)

- Split Zustand state into domain slices under `packages/raga-web-app/src/store/slices/` and compose them in `packages/raga-web-app/src/store/appStore.ts`.
- Use the `createSelectors` utility for memoized per-key subscriptions — do not subscribe to the entire store object.
- Do not call other state-mutating store actions inside an Immer `set((state) => ...)` producer, as it can persist stale state to `localStorage`.

## Async Patterns

- Use **Effection** generator functions (`Operation<T>`) for multi-step async flows that require cancellation, timeouts, or structured concurrency (especially in the Electron utility process and long-running store actions).
- Use plain `async/await` for simple one-shot operations.

## SQLite & Data Access (`raga-app`)

- Use the built-in `node:sqlite` wrapper (`DatabaseAdapter` in `packages/raga-app/src/server/db/adapter.ts`) — do not introduce an ORM or third-party SQLite driver.
- Use `$`-prefixed named parameters (`SqlNamedParams`, e.g. `$location`, `$fileMtimeMs`) for any `INSERT` or `UPDATE` with more than 3–4 parameters or any wide query where positional `?` bindings are easy to misalign. Short 1–3 parameter lookups/deletes may keep positional `?`. Do not mix named and positional parameters in the same statement.
- Route `tracks` table mutations through `TrackRepository` (`store.tracks` in `packages/raga-app/src/server/db/trackRepository.ts`) rather than writing ad-hoc `INSERT`/`UPDATE`/`DELETE` SQL against `tracks` in service modules. Add a new typed method on `TrackRepository` when a new `tracks` write pattern is needed.
- Keep derived `tracks` columns centralized in `TrackRepository`:
  - Derive `norm_*` search columns via `computeTrackNormalizedColumns`.
  - Import and disk-reconcile paths (`insertImportedTrack`, `insertDiscoveredTrack`, `updateFromDiskMetadata`) store `canonicalGenre`; user tag edits (`updateTags`) preserve the user's display `genre` while computing `norm_genre`.
  - Maintain `tags_dirty` and `tags_dirty_fields` together (`NULL` means full-flush for legacy rows or format swaps; a JSON array of field names means per-field flush; online writes and `markTagsClean` reset both to `0` and `NULL`).
- Lazily cache hot-path prepared statements on repository instances (`this.stmt ??= this.db.prepare(...)`) and wrap multi-statement writes in `store.db.transaction(() => ...)`.

## Logging

- Do not use `console.*` in application code (enforced by ESLint `no-console`; overrides exist only for `raga-cli`, build scripts, and the logger wrapper utilities themselves).
- **`raga-web-app`**: use `roarr` (`import { Roarr as log } from "roarr"`, or `Roarr.child({ module: "..." })` for module-scoped context).
- **`raga-app`**: use `createScopedLogger` from `packages/raga-app/src/common/logUtils.ts`.
- **`raga-lib`**: use `log` from `packages/raga-lib/src/utils/log.ts`.

## Error Handling Across IPC

- Serialize errors before sending them over IPC using `serializeError` from `serialize-error`:

```ts
import { serializeError } from "serialize-error";
// in server event payload:
{
  error: serializeError(err);
}
```

## Testing

- Colocate Vitest test files next to source files as `*.test.ts` or `*.test.tsx`.
