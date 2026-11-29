# Workspace tabs, routing and persistence: implementation plan

**Audience:** Claude Code, working in the git-scm repo (Go server in `server/`, React SPA in `web/`, runs inside Termux on Android).
**Suggested location:** `docs/workspace-tabs-plan.md` (a `PLAN.md` already exists at the repo root, so this file is named differently).
**Status:** plan only. Nothing in this document has been implemented yet.

---

## 1. Goal

Make the editor workspace behave like VS Code's editor area, on mobile and desktop:

- **Tabs are the source of truth.** Git Graph, Settings, files, and future views (commit detail, diff) are all "editors" opened as tabs.
- **The URL mirrors the active tab.** Deep links, refresh, and browser navigation restore the right tab.
- **Open tabs survive closing and reopening the app.** State is stored by the Go server on the Termux device (not in browser storage), so browser clients using that server on the same device see the same workspace. Cross-device access is out of scope while the server is loopback-only.

The layout UX is already built: primary sidebar (Files / Changes / Branches), tab strip with preview and locked tabs and an overflow menu, and a mobile two-pane slide. **This plan changes the state and routing layer underneath it. It must not change how the UI looks.**

## 2. What already exists

Taken from screenshots and commit history. **Verify all of it in code during Phase 0.**

- The URL stays `/projects/<id>` (for example `/projects/92f72e35`) no matter which tab is active. Tab state is not reflected in the URL.
- Tab strip shows `Git Graph`, `PLAN.md` (lock icon), `Makefile` (italic, lock icon), and an overflow `...` menu. Italic is assumed to mean "preview tab". The lock's exact meaning is unknown (assumed read-only).
- Sidebar views: Files, Changes (with a count badge), Branches (local, remotes, tags).
- Mobile: sidebar and workspace are two panes that slide. Desktop: side by side.
- Commit history mentions a `Workspace` component with tab management, a `Graph` component, `ChangesTab`, and a project settings page with its own route. These are the likely starting points.
- Android quirk fixed earlier (commit `b9a4e0a`, "avoid faccessat2 (SIGSYS on Android) when locating git"). Go code that runs in Termux must not reintroduce calls that trigger that syscall. Reuse whatever helper that commit introduced and do not call `exec.LookPath` for new binaries.

## 3. Ground rules for the implementing agent

1. **Phase 0 first.** Read the code, write findings, change nothing.
2. **One phase per commit** (or small PR), using the conventional style already in the history: `feat:`, `fix:`, `test:`, `docs:`.
3. **Adapt the state layer to existing components, not the reverse.** Keep current styling and structure. If something in a phase already exists and works, keep it and note that in the commit message.
4. **Prefer existing dependencies.** This plan assumes React Router and Zustand. If the repo uses something else, adapt. Do not add a second library for the same job.
5. **Every phase ends with** typecheck, lint, and tests passing, plus the phase's manual checks at a narrow (about 380px) and a wide viewport.
6. **Termux constraints:** arm64 Android, build via the repo's `Makefile`, no CGO unless already used, no new runtime services, nothing that needs root.
7. **Never write app state into the repo working tree.** It would show up in the user's own Uncommitted Changes list.

## 4. Target architecture

```
Sidebar (Files / Changes / Branches) ──► openEditor({ resource, type, title }) ─┐
URL (deep link, refresh, back)       ──► fromPath(pathname) ────────────────────┤
                                                                                ▼
                                           Workspace store (one per project)
                                   tabs[] · activeId · mru[] · viewState{}
                                          │                         │
                          toPath ► URL (replace)        persist ► Go API ► JSON file
                                          ▼
                       Editor registry: type ► { component, icon, keepAlive }
                                          ▼
                       Editor pane renders the active tab (and keep-alive tabs, hidden)
```

Concept mapping to VS Code:

| VS Code | Here |
|---|---|
| EditorInput | `Tab` object in the store (no UI inside) |
| EditorPane | React component |
| Editor resolver | `editorRegistry` |
| EditorGroup | `{ tabs, activeId, mru }` (single group only) |
| EditorService | store actions (`openEditor`, `closeEditor`, ...) |

## 5. Data model

```ts
type TabType = 'git-graph' | 'settings' | 'file';   // extended only through the registry

interface Tab {
  id: string;          // always equal to `resource`; canonical identity
  resource: string;    // 'git-graph://main' | 'settings://project' | 'file:///<repo-relative path>'
  type: TabType;
  title: string;
  preview: boolean;    // italic; replaced by the next preview open
  pinned: boolean;     // stays leftmost; skipped by "close all / others"
  readOnly: boolean;   // drives the lock icon (confirm existing meaning in Phase 0)
  dirty: boolean;
}

interface PersistedWorkspace {          // server-side, per project
  v: 1;
  tabs: Tab[];
  activeId: string | null;
  mru: string[];                        // most recent first
  viewState: Record<string, { scrollTop?: number; selectedSha?: string; [k: string]: unknown }>;
}

interface LayoutState {                 // per device, localStorage
  sidebarView: 'files' | 'changes' | 'branches';
  sidebarOpen: boolean;
  mobilePane: 'sidebar' | 'workspace';
}
```

`file` resources use the repo-relative path with forward slashes and no leading slash after `file:///`.

### Store behavior (spec)

- `openEditor(input, { preview = true, pinned = false })`
  - If the id already exists: activate it, move it to the front of `mru`, and if `preview === false` clear its `preview` flag. Never create a duplicate.
  - Otherwise, if `preview`: replace the existing preview tab **in place** (same position). If not preview: append after the pinned tabs.
- `closeEditor(id)`: remove it, delete its `viewState`, activate the head of `mru` (not the neighbor), or `null` if none remain.
- `activate(id)`, `pin(id)`, `unpin(id)`, `setDirty(id, bool)`, `closeOthers(id)`, `closeAll()` (both skip pinned tabs), `setViewState(id, patch)`.
- **Invariants** (assert in tests): ids are unique; `activeId` is in `tabs` or `null`; `mru` has no duplicates and only contains existing ids; at most one preview tab exists.

## 6. URL scheme and sync rules

One splat route: `/projects/:projectId/*`. The layout never remounts when switching tabs.

| Tab type | Resource | Path |
|---|---|---|
| git-graph | `git-graph://main` | `/projects/:pid/git-graph` |
| settings | `settings://project` | `/projects/:pid/settings` |
| file | `file:///<path>` | `/projects/:pid/file/<path>` |
| (bare) | n/a | `/projects/:pid` leads to the last active tab, or an empty state |

- Encode each path segment with `encodeURIComponent` and decode on the way back. Round-trip test with spaces, `#`, `%`, and non-ASCII names.
- Query strings are not part of tab identity.
- Reserve room for later types such as `commit/<sha>`.

**Sync rules (the order matters):**

1. On first load, **after the store has hydrated**, the URL wins. If it names a tab, open it with `preview: false`. Other saved tabs stay open.
2. A bare project URL is redirected with `replace` to the active tab's path.
3. After that, a tab change updates the URL with `navigate(path, { replace: true })`. Switching tabs must not add history entries.
4. A URL change (link, back, forward) activates or opens the matching tab. Compare the resource with `activeId` first, to avoid loops.
5. An unknown path shows a "not found" pane inside the workspace. No crash, no redirect loop.

## 7. API contract (Go)

```
GET    /api/projects/{id}/workspace   200 application/json (PersistedWorkspace) | 204 if none yet
PUT    /api/projects/{id}/workspace   204; body must be valid JSON, max 1 MiB
DELETE /api/projects/{id}/workspace   204 (reset)
```

- **Storage path:** under `config.DefaultDir()` (default `~/.git-scm`, or the configured `GIT_SCM_HOME`), in `workspaces/<id>.json`. This keeps workspace data with the app's existing device-local config.
- **Validation:** `id` must match `^[A-Za-z0-9_-]{1,64}$` and must exist in the server's project registry (find how projects are registered in Phase 0). This prevents arbitrary file writes.
- **Atomic writes:** temp file in the same directory, `Sync()`, `Close()`, `os.Rename`. Android can kill Termux at any moment, so a half-written file must be impossible.
- **Go version:** `r.PathValue` and method patterns need Go 1.22+. Check `go.mod`. If older, use whatever routing the repo already uses.
- **Existing file endpoints** must resolve paths through a `safeJoin(root, rel)` helper: reject `..` and absolute paths, and run `filepath.EvalSymlinks` before the containment check. A missing file returns a clear 404.
- **SPA fallback:** any non-`/api`, non-asset path serves `index.html`. Unknown `/api/*` paths return a 404 JSON error, not `index.html`.
- **Binding:** keep the listener on `127.0.0.1`. See out-of-scope notes before ever changing that.

## 8. Phases

### Phase 0: Audit (no code changes)

Find and document:

- The `Workspace` component, tab bar, pane rendering, and anything registry-like.
- Route definitions and router version; state library and version; whether `zod` or another schema lib is already present.
- `go.mod` Go version; how projects and project IDs are registered; how static assets are served (embedded or from disk); existing file, git, and graph endpoints.
- The helper from commit `b9a4e0a`.
- What the lock icon and italic style actually mean in the code.

**Deliverable:** `docs/workspace-audit.md` (one page): current tab data shape, where state lives, gaps against this plan, a file-by-file change list per phase, and any conflicts with this plan with a recommendation for each.
**Done when:** the audit is committed and the conflicts are listed. **Stop and report before starting Phase 1.**

### Phase 1: Pure store and registry (no visible UI change)

- Store factory `createWorkspaceStore(projectId, storage)` implementing section 5. Instances cached per project in a `Map`; React context provider plus `useWs(selector)` hook.
- For now inject a `localStorage` storage adapter. Phase 4 swaps it for the server adapter.
- `editorRegistry: Record<TabType, { component, icon, keepAlive?, label }>`; heavy panes (Git Graph) loaded with `React.lazy`.
- `toPath(projectId, tab)` and `fromPath(projectId, pathname)` as a pure module.
- `persist` options: `version: 1`, `partialize` to the persisted fields only, and a `merge` that drops tabs whose type is not in the registry, filters `mru` to existing ids, and repairs `activeId`.

**Tests (Vitest):** every store behavior and invariant from section 5; `toPath`/`fromPath` round trips including awkward filenames; `merge` with corrupt, empty, and unknown-type input.
**Done when:** tests pass and the store module imports no UI code.

### Phase 2: Wire the existing UI to the store

- Replace current tab state in `Workspace` and the tab bar with the store. Sidebar actions (file tap, Git Graph entry, Settings entry) call `openEditor`.
- Keep preview italics, lock icon, close button, and overflow menu exactly as they look today. Add a **pin** action in the overflow menu (desktop: double-click a tab also pins).
- Panes render through the registry. Inactive `keepAlive` panes stay mounted with the `hidden` attribute; other inactive panes unmount.
- Mobile: after `openEditor` from the sidebar, set `mobilePane = 'workspace'`.
- Move layout state (`sidebarView`, `sidebarOpen`, `mobilePane`) into a separate small store persisted in `localStorage`.

**Done when:** all existing flows behave as before, opening the same resource twice yields one tab, closing a tab activates the most recently used one, and there are no visual regressions at either viewport.

### Phase 3: URL sync and Go SPA fallback

- Go: implement the SPA fallback from section 7.
- `useRouteSync(projectId)` implementing the section 6 rules. It lives in an inner component that mounts only after hydration (in this phase hydration is synchronous, in Phase 4 it becomes async).

**Done when:** all of these work with no render loop: deep link into a file, refresh on each tab type, bare project URL, unknown path, browser back and forward, and rapid tab switching leaves `history.length` unchanged.

### Phase 4: Server persistence

- Go handlers from section 7, with `httptest` plus `t.TempDir()` tests: first-run 204, round trip, invalid id, oversize body, invalid JSON, and an atomic-write check.
- Client `serverStorage(projectId)` adapter for the store:
  - `getItem`: GET; 200 returns the text, anything else returns `null`.
  - `setItem`: debounce 500 ms, then PUT.
  - Flush pending writes on `visibilitychange` (hidden) and `pagehide` using `fetch(..., { keepalive: true })`. Mobile browsers do not reliably fire `beforeunload`.
  - **Never PUT before a successful GET has completed.** If the initial GET fails (server down), start empty in memory and do not overwrite the stored file until a GET succeeds.
- Hydration gate: show a skeleton until `store.persist.hasHydrated()`; mount the route sync after that.
- One-time migration: if a Phase 1 to 3 `localStorage` workspace key exists and the server has no file, import it, then delete the local key.

**Done when:** restarting the Go server and reopening the browser restores the same tabs; opening the project from a second browser shows the same tabs; no partial JSON file is ever left behind.

### Phase 5: Per-tab view state

- `viewState[tabId]` holds scroll position, selected commit sha, and similar. Panes read initial values on mount and write debounced (300 ms) on scroll or selection. Entries are removed when the tab closes.

**Done when:** after switching tabs and after a full reload, scroll position and selected commit are restored.

### Phase 6: Mobile polish

- Scroll the active tab into view when `activeId` changes: `scrollIntoView({ inline: 'center', block: 'nearest' })`.
- Close buttons get a hit area of at least 40x40px without changing their visual size. Optional: swipe a tab to close it.
- Tab switcher: on mobile, the overflow control opens a bottom sheet listing all tabs (tap to activate, x or swipe to close). A grid view is a later enhancement.
- **Back button:** overlays (drawer, tab switcher, bottom sheet) push a history entry so Back closes them. Tab changes keep using `replace`. See decision 4 in section 10.
- Cap `keepAlive` to the Git Graph plus at most one other pane on narrow viewports.
- Optional: in the graph on mobile, allow commit messages to wrap to two lines or expand on tap.

**Done when:** the manual checklist in section 9 passes on a real phone running the server in Termux.

### Phase 7: Hardening and docs

- Panes for deleted or unknown resources (file removed, commit gone) show an inline message with a close button. Never silently drop the tab.
- `safeJoin` tests: `../`, absolute path, and a symlink that points outside the repo.
- Cap persisted tabs (for example 100); drop the oldest non-pinned tabs beyond that.
- Optional: add `rev` to the persisted file and return `409` on a stale PUT, for the two-device case.
- Write `docs/workspace.md`: the architecture in one page, plus "how to add a new editor type" (add the type, add the registry entry, add `toPath`/`fromPath` cases, add a test).

## 9. Test plan

**Automated**

- Vitest: store behaviors and invariants, path mapping round trips, `merge`/migration.
- Go: handler tests (`httptest`), atomic write, `safeJoin` table tests, SPA fallback returns `index.html` for deep links and a JSON 404 for unknown `/api/*`.

**Manual checklist (phone in Termux, plus a desktop browser)**

1. Open three tabs, close the browser completely, reopen: same tabs, same active tab.
2. Open `/projects/<id>/file/PLAN.md` fresh: that file becomes active and the other saved tabs remain.
3. Refresh on every tab type: same tab afterwards.
4. Stop and restart the Go server: workspace intact.
5. Swipe Termux away from Android recents mid-use, restart the server: the workspace file is valid JSON.
6. Delete a file on disk while its tab is open: the pane shows a message and the close button works.
7. Open the same project in two browser clients on the Termux device: both load the same tabs; changes in one appear in the other after reload (last write wins).
8. Check at about 380px and at desktop width: no layout regressions against current screenshots.
9. Switch tabs rapidly 50 times: no URL flicker, no history growth, no console errors.

## 10. Decisions (defaults the agent should follow; the owner may change them)

1. **Tabs live in files managed by the Go server on the Termux device; layout preferences live in each browser's localStorage.**
2. **Preview tabs stay** (already built). On touch, tapping an already-open resource just focuses it; pin through the overflow menu; a first edit pins.
3. **Tab changes use `replace`**, so there are no history entries per tab.
4. **Back button:** a web SPA cannot safely turn hardware Back into "previous tab" without pushing sentinel history entries that fight the router. Default: overlays get history entries, otherwise Back behaves as the browser normally does. "Back means previous MRU tab" is a separate spike if wanted.
5. **Multi-device conflicts:** last write wins.
6. **Single editor group** on every screen size. No split panes.
7. **Libraries:** use what the repo already has; otherwise Zustand plus React Router.

## 11. Out of scope

- Split editor groups.
- Dirty-buffer drafts (IndexedDB). Only needed once an editable file pane exists.
- Real-time sync between devices.
- Authentication. **Required before** the server is ever bound to anything other than `127.0.0.1`, because this API reads files and runs git.

## 12. Kickoff prompt to paste into Claude Code

> Read `docs/workspace-tabs-plan.md` fully. Start with **Phase 0 only**: audit the repo, write `docs/workspace-audit.md`, and change no code. Then stop and summarise any conflicts between the plan and the existing code, and wait for my go-ahead. For each later phase: implement it, run typecheck, lint, and tests, list what I should check manually on my phone, and commit with a conventional message.