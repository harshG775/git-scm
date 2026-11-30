# To do

How the app works is in [ARCHITECTURE.md](ARCHITECTURE.md).

## Mobile polish

- [ ] Give tab close buttons a touch area of at least 40x40px without changing how they look (they are 32px).
      Optional: swipe a tab to close it.
- [ ] Center the active tab in the tab strip when it changes (today it is only brought into view).
- [ ] On a phone, have the tab menu open a bottom sheet listing all tabs: tap to activate, close from the list.
- [ ] Make Back close an open sheet or dialog, by giving it a history entry. Tab changes keep replacing the URL.
- [ ] If more panes are ever kept alive than the Git Graph, allow at most one other on narrow screens.
- [ ] Optional: let commit messages in the graph wrap to two lines on a phone, or expand on tap.

## Tabs

- [ ] A tab whose file or commit is gone shows a message with a close button. Never drop the tab silently.
- [ ] Keep at most about 100 tabs, dropping the oldest unpinned ones.
- [ ] Optional: store a revision with the tabs and answer 409 to a stale save, for two browsers at once.

## Settings and remotes

- [ ] Remotes: add, change URL and remove (the API only lists them), in the repository sheet, with an
      "Add remote" button where there are none.
- [ ] Prompts when something is missing: a notice above the commit box without a git identity, and "Set identity"
      or "Add remote" actions on the failure message.
- [ ] Identity and remote actions in the repository sheet.
- [ ] Credentials: a token for HTTPS push, or showing the SSH public key. Needs its own design.

## App

- [ ] Remember which Branches sections are open.
- [ ] Command palette button.
- [ ] Search.
- [ ] Offline app shell.
- [ ] General polish.

## Server

- [ ] Point Vite's `outDir` at `server/internal/ui/dist`, to drop the copy step.

## Undecided

- A terminal? It would need a WebSocket, and relies on the protections described under "Security and serving".
- Keep unsaved edits across reloads (for example in IndexedDB)?

## Check on a real phone

These have only been tried in a desktop headless browser.

- [ ] Open three tabs, close the browser completely, reopen: same tabs, same active tab.
- [ ] Open a file's URL (`/projects/<id>/file/README.md`) fresh: it becomes active and the other tabs remain.
- [ ] Refresh on each kind of tab: the same tab returns, where it was scrolled to.
- [ ] Stop and restart the server: the tabs are intact.
- [ ] Swipe Termux away mid-use and restart the server: the tabs are intact.
- [ ] Delete a file while its tab is open: the tab shows a message and can be closed.
- [ ] Open the project in a second browser: same tabs, and a change in one shows in the other after a reload.
- [ ] Switch tabs quickly many times, then press Back once: you leave the project.
- [ ] Compare the layout at phone and desktop widths.
