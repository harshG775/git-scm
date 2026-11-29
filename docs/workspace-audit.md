# Workspace tabs, routing, and persistence audit

## Summary

The visual workspace and several VS Code-like tab behaviors already exist. The proposed
architecture underneath them does not: the visible editor tabs are local React state, while a
separate persisted Zustand store holds another tab model. There is no editor registry, editor
URL synchronization, or server-side workspace persistence.

The plan is feasible, but should be updated to build on the current code rather than assume a
single existing tab model. Keep the existing UI and use TanStack Router (already installed), not
React Router. The Go SPA fallback and path guard are already implemented.

## Current implementation

- [`web/src/routes/projects/$project_id.tsx`](../web/src/routes/projects/$project_id.tsx) owns the
  visible `tabs` and `activeId` in component-local `useState`. It starts with a pinned Git Graph
  tab, opens read-only file previews, replaces the prior preview, and pins a preview when opened
  again. The active editor pane is rendered; inactive editor tabs are not kept mounted.
- [`web/src/routes/projects/-component/TabStrip.tsx`](../web/src/routes/projects/-component/TabStrip.tsx)
  already implements preview italics, pinning, a read-only lock icon, close actions, and scrolling
  the active tab into view. Closing the active tab selects a neighbor, not the MRU tab. The
  terminal tab renderer is a mock and has no current opening flow. The file viewer is read-only.
- [`web/src/stores/workspace.ts`](../web/src/stores/workspace.ts) is a separate Zustand store
  persisted to browser `localStorage`. Its model supports file, diff, and graph tabs plus sidebar
  and Explorer state. It is not the source of truth for the visible editor tabs; the project route
  mirrors open files into it for live file watching. Its single persisted store is not one
  independent store per project. The comment that the active tab is in `?file=` / `?diff=` is
  stale: there is no corresponding route search parsing or URL synchronization in `web/src`.
- The basic layout, sidebar views, mobile panel slide, preview/pin behavior, and some tab tests
  already exist. Project settings and global settings are separate routes, not editor tabs.
- Routing is TanStack Router (`@tanstack/react-router` 1.170.46), with generated routes for `/`,
  `/settings`, `/projects/$project_id`, and `/projects/$project_id/settings`. There are no
  file/graph deep-link routes. Route types are generated; do not hand-edit `routeTree.gen.ts`.
- Zustand is already installed. React Router and Zod are not listed in `web/package.json`; no new
  routing or state library is needed.
- The Go server is at Go 1.27.4. Projects are registered in
  [`server/internal/config/config.go`](../server/internal/config/config.go), with IDs derived
  from the first eight hex characters of SHA-1 over the absolute project path. Project-scoped
  APIs use `/api/p/{id}/...`.
- [`server/internal/ui/ui.go`](../server/internal/ui/ui.go) already embeds the SPA, serves
  extensionless client routes via `index.html`, and returns 404 for missing assets. API registration
  returns JSON 404s for unknown `/api/` paths. Phase 3 does not need a new Go SPA fallback.
- [`server/internal/pathguard/pathguard.go`](../server/internal/pathguard/pathguard.go) already
  provides `Resolve`, rejecting absolute paths, traversal, and symlinks escaping the project root.
  Reuse it instead of adding the plan's proposed `safeJoin`.
- The Android compatibility helper is present:
  [`server/internal/execpath/execpath.go`](../server/internal/execpath/execpath.go). Git, watch,
  and update paths use it instead of `exec.LookPath`, matching the plan's Termux constraint.
- The server listens on `127.0.0.1:8080` by default. The plan's “any device” persistence goal
  would not work across devices under that default; it would require a separately designed,
  authenticated remote-access mode. Same-server browser contexts can share server-side state.

## Phase-by-phase fit

| Phase | Existing coverage | What remains / adjustment |
|---|---|---|
| 0 — Audit | Completed here. | Treat the current visible tabs and Zustand tabs as separate systems; several plan assumptions were stale. |
| 1 — Store and registry | Zustand, tab behavior, and store tests already exist. | Consolidate the two tab models into one project-scoped store; add the registry and resource/path helpers. Extend current tests rather than introducing another state library. |
| 2 — Wire UI | Layout, file/graph panes, preview/pin/close UX exist. | Make the unified store authoritative and preserve the current UI. Decide whether project settings becomes an editor tab; keep global app settings separate unless there is a specific UX reason to move it. |
| 3 — URL sync | No tab URL sync or deep-link routes exist. | Implement with TanStack Router and generated file routes. Go's SPA fallback is already done. Preserve the project layout across child editor routes. |
| 4 — Server persistence | Only browser `localStorage` persistence exists; visible editor tabs themselves are not restored. | Add the workspace API and async hydration. Store data under the existing `config.DefaultDir()` (default `~/.git-scm`, overridable by `GIT_SCM_HOME`) rather than `os.UserConfigDir()`, so it honors the app's configured data location. Prefer the existing `/api/p/{id}/...` convention. |
| 5 — View state | No per-tab view-state persistence. | Implement after store/route identity is stable. |
| 6 — Mobile polish | Mobile sliding layout and active-tab scrolling exist. | Add remaining behaviors only as needed. The tab close controls are `size-8` (32px), below the plan's 40px target; no mobile tab-switcher sheet or overlay Back handling was found. |
| 7 — Hardening/docs | Path containment and SPA/API 404 handling exist. | Reuse existing protections; add workspace payload validation, resource/error handling, tab caps, and docs as required. |

## Recommended plan changes before Phase 1

1. Replace the assumed React Router setup with TanStack Router nested/file routes. Add a project
   layout route with editor children so changing tabs does not remount the workspace; let the
   generator update `routeTree.gen.ts`.
2. Make the new store the only source of visible editor tabs. Decide whether to extend the existing
   Zustand store or replace its tab portion; do not keep the route's `useState` tabs alongside a
   second persisted tab list. Keep per-device layout preferences separate from per-project editor
   state.
3. Use `pathguard.Resolve` for any new project-relative file resolution. Use the existing config
   directory helper for workspace JSON files; this preserves `GIT_SCM_HOME`.
4. Persistence scope is now confirmed as same-device/same-server: the Go server saves workspace
   files on the Termux device and browser clients using that server share them. Cross-device access
   remains out of scope while the listener is loopback-only.
5. Do not persist `dirty: true` without the corresponding recoverable buffer. Dirty-buffer drafts
   are explicitly out of scope, so make dirty state transient or omit it from persisted tabs.
6. Preserve current behavior already implemented: preview replacement, pinning, file/graph tabs,
   existing visual layout, and server-side SPA fallback. The lock icon is explicitly driven by
   `readOnly`; italic styling is driven by `preview`.

No code changes were made as part of this audit.
