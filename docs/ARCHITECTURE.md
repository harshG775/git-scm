# Architecture

How git scm is built, and the rules a change should keep. Open work is in [TODO.md](TODO.md).

## Overview

A mobile-first PWA for source control and code browsing, modeled on VS Code. A single Go binary serves the
app on localhost and shells out to `git`; it is built to run in Termux.

- Two folders, no JS monorepo: `server/` (Go, standard library `net/http`) and `web/` (React, Vite+ (`vp`),
  TanStack Router and Query, Zustand, shadcn (base-nova), Tailwind v4).
- REST and JSON with hand-written types: [web/src/lib/api.ts](../web/src/lib/api.ts) mirrors the table below.
- No fixed root: a project is opened by path from the Welcome page and gets an `id`. All paths are relative to
  the project.
- Development: `vp dev` (:3000) proxies `/api` to Go (:8080), started with `make dev-server`. Production:
  `make build` makes one binary with the web app embedded from `server/internal/ui/dist`.

## Constraints

- **No authentication.** Keep the listener on `127.0.0.1`. Authentication is required before the server is ever
  exposed further: this API reads and writes files and runs git.
- Runs on arm64 Android in Termux: no CGO, no extra runtime services, nothing that needs root.
- Find executables with `internal/execpath`, never `exec.LookPath`: the system call it makes (`faccessat2`)
  kills the process on Android.
- Never write app state into a project's working tree; it would show up among the user's own changes.

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/health` | |
| GET, POST | `/api/projects` | list recents; open/add `{path}` returns `{id, name, path}` |
| GET | `/api/directories?path=` | list browsable directories under the server user's home and shared storage roots |
| DELETE | `/api/projects/{id}` | forget a project; the directory is untouched |
| GET | `/api/p/{id}/tree?path=` | one directory level |
| GET | `/api/p/{id}/file?path=` | returns `ETag`; 415 binary, 413 over 5 MiB |
| PUT | `/api/p/{id}/file?path=` | needs `If-Match` (428 without); 412 if changed on disk |
| GET | `/api/p/{id}/git/status` | `{isRepo, branch, detached, oid, upstream, ahead, behind, conflicts[], staged[], changes[]}`; untracked files are in `changes` |
| GET | `/api/p/{id}/git/diff?path=&staged=` | unified diff as text, cut at 1 MiB |
| GET | `/api/p/{id}/git/versions?path=&staged=&from=` | `{original, modified, deleted}` full text: HEAD vs index with `staged=1` (`from` is a rename's old path), else index vs working file; 415 binary, 413 over 1 MiB, 422 for conflicts |
| POST | `/api/p/{id}/git/{stage,unstage,discard}` | `{paths}`; 204 |
| GET | `/api/p/{id}/git/log?scope=current\|local\|all&limit=` | commits newest first, each before its parents, with `parents[]`, `refs[]`; `current` follows HEAD, `local` includes all local branches, `all` also includes remote branches and tags; plus `uncommitted`, `stashes[]` (with `base`), `hasMore` |
| GET | `/api/p/{id}/git/branches` | `{isRepo, head, detached, branches[]}`; current first, then most recent |
| POST | `/api/p/{id}/git/branches` | `{name, from?}`; creates at HEAD (or at `from`: branch, remote branch, tag, commit) and switches; 204 |
| POST | `/api/p/{id}/git/checkout` | `{name}`; existing local branch only; 422 with git's message if refused |
| GET | `/api/p/{id}/git/remotes` | `{isRepo, remotes[], branches[]}` as of the last fetch; `hasLocal` per branch |
| POST | `/api/p/{id}/git/fetch` | `--all --prune`; returns `{output}` |
| POST | `/api/p/{id}/git/checkout-remote` | `{name: "origin/x"}`; creates a tracking branch and switches |
| GET | `/api/p/{id}/git/stashes` | `{isRepo, stashes[{index, oid, branch, title, auto, time}]}` |
| POST | `/api/p/{id}/git/stash` | `{message, includeUntracked}`; 422 if there is nothing to stash |
| POST | `/api/p/{id}/git/stash/{apply,pop,drop}` | `{index, oid}`; refused if `oid` is no longer at `index` |
| POST | `/api/p/{id}/git/commit` | `{message, amend?}`; returns `{oid}`; with `amend` an empty message keeps the old one; 422 with git's message on failure |
| POST | `/api/p/{id}/git/undo-commit` | moves the branch back one commit, changes stay staged; returns `{message}`; refused for a root, merge or pushed commit |
| GET | `/api/p/{id}/git/numstat` | `{staged, changes}`: `{path: {added, removed}}`; no entry for untracked or binary files |
| GET | `/api/p/{id}/git/tags` | `{isRepo, tags[{name, oid, time, subject}]}` newest first |
| POST | `/api/p/{id}/git/branches/rename` | `{name, to}`; 204 |
| POST | `/api/p/{id}/git/branches/delete` | `{name, force?}`; git refuses an unmerged branch without `force`; 204 |
| POST | `/api/p/{id}/git/remote-branches/delete` | `{name: "origin/x"}`; returns `{output}` |
| POST | `/api/p/{id}/git/tags/delete`, `/git/tags/push` | `{name}`; push returns `{output}` |
| POST | `/api/p/{id}/git/merge` | `{name}`; a merge that conflicts is aborted and returns 422 listing the files |
| POST | `/api/p/{id}/git/pull` | optional `{operation}`: `fetch-all`, `pull-ff`, `pull-ff-only` (default), or `pull-rebase`; returns `{output}` |
| POST | `/api/p/{id}/git/push` | returns `{output}` |
| GET, PUT, DELETE | `/api/p/{id}/workspace` | the project's open tabs, stored as `workspaces/{id}.json` in the config directory; GET returns 204 if there is none; PUT takes any JSON up to 1 MiB (400 invalid, 413 too large) |
| PUT | `/api/p/{id}/watch?client=` | `{dirs, files}` the client has expanded or open; 404 until its stream is open |
| GET | `/api/p/{id}/events?client=` | SSE: `ready`, `git`, `file {path}`, `dir {path}`; `client` is a random id the page picks |
| GET, PUT | `/api/git/config` | global git config: GET returns `{path, values}`, PUT `{key, value}`; an empty value unsets the key |
| GET, PUT | `/api/p/{id}/git/config` | repository git config overrides: GET returns `{path, values}`, PUT `{key, value}`; an empty value removes the override |

Errors: `{error}` JSON with a matching status code.

## Server

### Files and paths

- Config and recent projects are in `~/.git-scm/config.json` (`GIT_SCM_HOME` overrides the directory), migrated
  from the former `~/.git-csm` when needed.
- One function (`internal/pathguard`) resolves client paths, symlinks included, and rejects anything outside the
  project root. Use it for every new project-relative path.
- The Welcome folder browser is limited to the server user's home and, when present, `~/storage/shared`.
  Symlinks are browsable only when their targets stay inside those roots.
- A file's ETag is a hash of its content, not its modification time. Saves are serialized, and the check is
  repeated just before the atomic rename.
- Open tabs are in `workspaces/<id>.json` in the config directory. The server only checks that they are JSON.
  Writes go to a temporary file, are synced and renamed over the old one, so a killed server leaves no partial
  file.

### Git

- Status comes from `git status --porcelain=v2 -z --branch`. VS Code's `extensions/git` (MIT) is a behavior
  reference.
- Git runs with literal pathspecs (no globbing), no prompts, and detached from the terminal (`Setsid`), so a
  password prompt can never hang the server. Changes are serialized per project. A failure returns git's own
  message as 422.
- Pull defaults to `--ff-only`; the first push sets `origin` as upstream. Diffs are capped at 1 MiB.
- The commit graph uses `git log --date-order` (a commit never precedes a child, which the lane layout needs) and
  takes decorations from `for-each-ref`, not `%D`, which cannot tell a local `origin/x` from a remote. Stash
  commits are kept out of the log and returned separately with their base commit.
- Stash actions carry the stash's commit id and are refused if the list shifted, so a stale screen can never act
  on the wrong stash. `stash --include-untracked` needs git's own pathspec magic, so it runs without
  `GIT_LITERAL_PATHSPECS`.

### Git config

Git's own config is the source of truth: the server reads and writes it with `git config`, and git decides which
value wins (repository over global over system). The app never keeps a copy. App-only preferences, such as the
theme, are not git config and live in the browser's `localStorage`.

**Only an allowlist of keys is editable**, and values are validated (no newlines, enums checked). Some keys run
programs (`alias.*` with `!`, `core.sshCommand`, `core.hooksPath`, `core.fsmonitor`, `credential.helper`), so
letting the API set arbitrary keys would be remote code execution. Allowed: `user.name`, `user.email`,
`init.defaultBranch`, `pull.rebase`, `push.autoSetupRemote`, `core.autocrlf`.

### Live updates

While a client is connected, the server polls about every 2 seconds: a hash of git status (with the stash count)
and all branch tips, the modification times of watched files, and the listings of watched folders. Changes are
pushed over SSE, so edits made outside the app (an editor, a file manager, git in Termux) reach the screen. Add
`fsnotify` only if polling proves too slow.

### Security and serving

- With no login, the browser's origin rules are the protection (`internal/guard`): every request must name a
  localhost or IP-literal Host, which blocks DNS rebinding (`-allow-hosts` adds names), and any Origin must be
  the server itself, which blocks cross-site requests. The Vite dev proxy forwards only same-origin requests
  (see [web/vite.config.ts](../web/vite.config.ts)). Anything new and dangerous, such as a terminal or
  credentials, depends on this.
- Static files: manifest MIME type, no-cache shell, immutable `assets/`, 404 for missing assets. Tab URLs under
  `/projects/` end in file names, so they always get the app.

## Web app

### Layout

A sidebar (Files, Changes, Branches) and an editor area with tabs. At 768px and wider they sit side by side; on a
phone they are two panes that slide. Use `100dvh` and safe-area insets, and size controls for touch.

### State

- Server data is in TanStack Query. A server event invalidates the affected queries, and the app re-checks what
  is on screen after reconnecting.
- Tabs and unsaved text: [workspace/store.ts](../web/src/workspace/store.ts), one store per project.
- On this device only: layout (`stores/layout.ts`), sidebar contents (`stores/workspace.ts`), app settings and
  notifications.

### Editor

CodeMirror 6, loaded only when a file or diff is opened, as are its language packs. Not Monaco. Diffs use
`@codemirror/merge`: unified below 1024px, side by side above. A file without unsaved edits reloads when it
changes on disk; one with edits asks to reload or keep them, and a 412 on save asks the same.

## Tabs

All of this is in [web/src/workspace/](../web/src/workspace/).

| Tab | Resource (also its id) | URL under `/projects/<id>` |
| --- | --- | --- |
| Git Graph | `git-graph://main` | `/git-graph` |
| Repository settings | `settings://project` | `/settings` |
| File | `file:///<path>` | `/file/<path>` |
| Diff | `diff://staged/<path>`, `diff://changes/<path>` | `/diff/staged/<path>`, `/diff/changes/<path>` |

Paths are repository-relative. Each URL segment is encoded on its own; query strings are not part of a tab's
identity.

**Tabs** (`store.ts`)

- One tab per resource. A single tap opens a preview, which the next preview replaces; a double tap or a first
  edit keeps it.
- Pinned tabs come first and survive "close all" and "close others". Closing the active tab activates the most
  recently used one.
- Stored data is repaired on load: unknown or corrupt tabs are dropped. Unsaved text and unsaved marks are never
  stored.
- One editor group on every screen size, with no split panes.

**URL** (`route-sync.ts`)

- On first load the URL wins: its tab is opened and kept next to the stored ones. The bare project URL is
  replaced with the active tab's.
- Switching tabs replaces the URL, so it adds no history entries and Back leaves the project. A link, Back or
  Forward activates or opens the tab named. An unknown address shows a message in the editor area.

**Saving** (`server-storage.ts`)

- Tabs are loaded before the workspace renders. Writes are debounced and flushed when the page is hidden.
- Nothing is written until a read has succeeded, so an unreachable server cannot cause stored tabs to be
  overwritten.
- The last write wins. There is no live sync between browsers.

**View state** (`use-view-state.ts`): a pane keeps its scroll position and similar in its tab, which is dropped
when the tab closes. Use `useViewState` and `useScrollRef`.

**Adding a tab type**

1. Add it to `TAB_TYPES` and `Resource` in `model.ts`, with its resource string and title.
2. Add its URL both ways in `paths.ts`, and a round-trip test.
3. Add a pane in `panes/` and an entry in `registry.ts`.
4. Give it a pane layout in `routes/projects/-component/EditorPanes.tsx`.
