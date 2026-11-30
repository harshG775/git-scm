# Web plan

React, Vite+ (`vp`), TanStack Router (router-only) + Query, Zustand, shadcn (base-nova) + Tailwind v4.
API shape: see [../PLAN.md](../PLAN.md).

## Decisions

- State: server data in Query; Zustand for tabs and unsaved text (`src/workspace/store.ts`, per project), layout
  (`src/stores/layout.ts`) and the sidebar's contents (`src/stores/workspace.ts`). Active file in the URL.
- Mobile-first: drawer sidebar + bottom nav on phones; VS Code layout at `md+`.
  Snap-scroll tab strip, `100dvh`, safe-area insets, 44px touch targets, long-press menus.
- Editor: CodeMirror 6 (lazy-loaded, as are its language packs). Not Monaco. Diffs use `@codemirror/merge`:
  unified below 1024px, side by side above.
- Live updates: SSE event triggers `invalidateQueries`; refetch on `visibilitychange` to visible.
- Changed on disk: a clean tab reloads silently; a dirty tab prompts reload / keep mine. 412 on save shows the same prompt.

## Open

- [ ] Active file in the URL (see Phase 3 in [../temp.md](../temp.md))
- [ ] Remember which Branches sections are open
- [ ] Remotes, just-in-time identity/remote prompts, credentials
- [ ] command palette button, search, offline shell
