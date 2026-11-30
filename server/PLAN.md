# Server plan

Go stdlib, `net/http`. Shells out to the `git` binary. Embeds the web build from `internal/ui/dist`.
API shape: see [../PLAN.md](../PLAN.md).

## Decisions
- Config + recent projects in `~/.git-scm/config.json`, migrated from the former `~/.git-csm` path when needed.
- Open tabs in `~/.git-scm/workspaces/<id>.json`, never in the project. The server only checks that they are JSON.
  Writes go to a temporary file, are synced and renamed over the old one, so a killed server leaves no partial file.
- Path guard: one function resolves every client path (incl. symlinks) and rejects anything outside the project root.
- Git status: `git status --porcelain=v2 -z --branch`. VS Code's `extensions/git` (MIT) is a behavior reference.
- ETag = content hash (not mtime). `PUT` needs `If-Match`: 428 if missing, 412 if stale. Saves are serialized and the
  check is repeated just before the atomic rename.
- Live updates: while a client is connected, poll every ~2-3s: `git status` hash, mtimes of watched files,
  listings of watched dirs. Push changes over SSE. `fsnotify` only if polling is too slow.
- Git runs with literal pathspecs (no globbing), no prompts, and detached from the terminal (`Setsid`), so a
  password prompt can never hang the server. Mutations are serialized per project. Failures return git's own
  message as 422. Pull is `--ff-only`; the first push sets `origin` as upstream. Diffs are capped at 1 MiB.
- No login, so the browser's origin rules are the protection (`internal/guard`): every request must name a
  localhost or IP-literal Host (blocks DNS rebinding; others via `--allow-hosts`), and any Origin must be the
  server itself (blocks cross-site POSTs). The Vite dev proxy forwards only same-origin requests (see
  `vite.config.ts`). Anything new that is dangerous (terminal, credentials) depends on this.
- The Welcome folder browser is limited to the server user's home and, when present, `~/storage/shared`.
  Symlinks are browsable only when their targets remain inside those roots.
- Flags: `--addr`, `--cert`, `--key`. Graceful shutdown.
- Static serving for the PWA: manifest MIME type, no-cache shell, immutable `assets/`, 404 for missing assets. Tab
  URLs under `/projects/` end in file names, so they always get the app.
- Commit log for the graph: `git log --date-order` (a commit never precedes a child, which the lane layout needs),
  decorations from `for-each-ref` (not `%D`, which cannot tell a local `origin/x` from a remote), stash commits kept
  out of the log and returned separately with their base commit.
- Stash actions carry the stash's commit id and are refused if the list shifted, so a stale screen can never act on
  the wrong stash. `stash --include-untracked` needs git's own pathspec magic, so it runs without
  `GIT_LITERAL_PATHSPECS`. The poller also hashes the stash count and all branch tips, so outside `git stash`,
  `git fetch` and `git branch` reach the panels.

## Open
- [ ] move Vite `outDir` to `internal/ui/dist` to drop the copy step
- [ ] remotes API (list, add, change URL, remove)
