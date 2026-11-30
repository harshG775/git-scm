// The open tabs of one project. No UI here: components read it through context.tsx.
import { createStore } from "zustand/vanilla";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { editorInput, fileInput, graphInput, parseResource, pathOf, type EditorInput, type Tab } from "./model";
import { serverStorage } from "./server-storage";

/** What a pane wants back when it is shown again, such as its scroll position. */
export type ViewState = { scrollTop?: number; selectedSha?: string; [key: string]: unknown };

/** The persisted part. */
export interface WorkspaceData {
    tabs: Tab[];
    activeId: string | null;
    /** Tab ids, most recently active first. */
    mru: string[];
    viewState: Record<string, ViewState>;
}

/** A file's unsaved text. Kept in memory only. */
export interface Draft {
    buffer: string;
    /** ETag of the disk version `buffer` was edited from; a save is only accepted against it. */
    baseEtag?: string;
    /** The file changed on disk under the edits: the user must pick a side. */
    changedOnDisk?: boolean;
}

export interface WorkspaceActions {
    /**
     * Activates the resource's tab, opening it first if needed. A preview (the default) takes the
     * place of the previous preview. Opening an open preview with `preview: false` keeps it.
     */
    openEditor: (input: EditorInput, options?: { preview?: boolean; pinned?: boolean }) => void;
    /** Closes even a pinned tab; the most recently used tab becomes active. */
    closeEditor: (id: string) => void;
    /** Closes every other tab except pinned ones. */
    closeOthers: (id: string) => void;
    /** Closes every tab except pinned ones. */
    closeAll: () => void;
    activate: (id: string) => void;
    pin: (id: string) => void;
    unpin: (id: string) => void;
    /** A first edit also keeps a preview tab, so the next preview cannot replace unsaved work. */
    setDirty: (id: string, dirty: boolean) => void;
    setViewState: (id: string, patch: ViewState) => void;
    /**
     * Records the unsaved text of an open file tab and marks it dirty; `undefined` makes it clean.
     * `etag` is the version being edited; it is recorded by the first edit and kept until clean.
     */
    setBuffer: (path: string, buffer: string | undefined, etag?: string) => void;
    /** Moves unsaved edits onto a newer disk version (after a save, or "keep mine") and unflags. */
    rebase: (path: string, etag: string) => void;
    markChanged: (path: string, changed: boolean) => void;
    discardDrafts: () => void;
}

export type WorkspaceState = WorkspaceData &
    WorkspaceActions & {
        /** By file path. Closing a file's tab drops its draft. */
        drafts: Record<string, Draft>;
    };

const empty: WorkspaceData = { tabs: [], activeId: null, mru: [], viewState: {} };

const pinnedFirst = (tabs: Tab[]) => [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)];
const toFront = (mru: string[], id: string) => [id, ...mru.filter((other) => other !== id)];
const has = (data: WorkspaceData, id: string) => data.tabs.some((t) => t.id === id);

/** `data` without the tabs in `gone`. If the active one goes, `next` or else the most recent takes over. */
function without(data: WorkspaceData, gone: Set<string>, next?: string): WorkspaceData {
    const tabs = data.tabs.filter((t) => !gone.has(t.id));
    const mru = data.mru.filter((id) => !gone.has(id));
    const viewState = Object.fromEntries(Object.entries(data.viewState).filter(([id]) => !gone.has(id)));
    if (data.activeId === null || !gone.has(data.activeId)) {
        return { tabs, mru, viewState, activeId: data.activeId };
    }
    // a restored tab that was never activated is not in `mru`
    const activeId = next ?? mru[0] ?? tabs.at(-1)?.id ?? null;
    return { tabs, viewState, activeId, mru: activeId === null ? mru : toFront(mru, activeId) };
}

/** `without`, plus the drafts of the files whose tabs go. */
function close(state: WorkspaceState, gone: Set<string>, next?: string) {
    const drafts = Object.entries(state.drafts).filter(([path]) => !gone.has(fileInput(path).resource));
    return { ...without(state, gone, next), drafts: Object.fromEntries(drafts) };
}

/** The same array if nothing changes, so that editors reporting each keystroke re-render nothing. */
function markDirty(tabs: Tab[], id: string, dirty: boolean) {
    if (!tabs.some((t) => t.id === id && t.dirty !== dirty)) return tabs;
    return tabs.map((t) => (t.id === id ? { ...t, dirty, preview: dirty ? false : t.preview } : t));
}

/** `state` with `change` applied to the draft of `path`, if it has one. */
function amend(state: WorkspaceState, path: string, change: Partial<Draft>) {
    const draft = state.drafts[path];
    return draft ? { drafts: { ...state.drafts, [path]: { ...draft, ...change } } } : state;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Turns whatever was stored into data that holds every invariant: tabs this version cannot show are
 * dropped, ids are unique, there is at most one preview, and `activeId` and `mru` name real tabs.
 */
export function restore(stored: unknown): WorkspaceData {
    const data = isRecord(stored) ? stored : {};
    const tabs = new Map<string, Tab>();
    let previewTaken = false;
    for (const raw of Array.isArray(data.tabs) ? (data.tabs as unknown[]) : []) {
        if (!isRecord(raw) || typeof raw.resource !== "string" || tabs.has(raw.resource)) continue;
        const resource = parseResource(raw.resource);
        if (!resource || resource.type !== raw.type) continue;
        const input = editorInput(resource);
        const pinned = raw.pinned === true;
        const preview: boolean = raw.preview === true && !pinned && !previewTaken;
        previewTaken ||= preview;
        tabs.set(input.resource, {
            ...input,
            id: input.resource,
            title: typeof raw.title === "string" && raw.title ? raw.title : input.title,
            preview,
            pinned,
            readOnly: input.readOnly ?? raw.readOnly === true,
            dirty: false,
            ...(typeof raw.origPath === "string" && { origPath: raw.origPath }),
        });
    }
    const known = (id: unknown): id is string => typeof id === "string" && tabs.has(id);
    const mru = [...new Set((Array.isArray(data.mru) ? (data.mru as unknown[]) : []).filter(known))];
    const activeId = known(data.activeId) ? data.activeId : (mru[0] ?? tabs.keys().next().value ?? null);
    const viewState: Record<string, ViewState> = {};
    for (const [id, state] of Object.entries(isRecord(data.viewState) ? data.viewState : {})) {
        if (known(id) && isRecord(state)) viewState[id] = state;
    }
    return {
        tabs: pinnedFirst([...tabs.values()]),
        activeId,
        mru: activeId === null ? mru : toFront(mru, activeId),
        viewState,
    };
}

/**
 * For a page that had to start without the stored tabs, once `text` arrives: they come back, next to
 * what was opened meanwhile, and a tab chosen meanwhile stays active. The Git Graph that an empty
 * workspace starts on does not count as opened.
 */
export function recover(current: WorkspaceState, text: string): WorkspaceData {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return current;
    }
    const stored = restore(isRecord(parsed) ? parsed.state : undefined);
    const opened = current.tabs.filter((t) => t.type !== "git-graph" && !has(stored, t.id));
    const chosen = current.tabs.find((t) => t.id === current.activeId && t.type !== "git-graph");
    const activeId = chosen?.id ?? stored.activeId;
    const merged = restore({
        tabs: [...stored.tabs, ...opened],
        activeId,
        mru: [activeId, ...current.mru, ...stored.mru],
        viewState: { ...stored.viewState, ...current.viewState },
    });
    // restoring forgets which tabs hold unsaved text
    const tabs = merged.tabs.map((t) => {
        const path = t.type === "file" ? pathOf(t.resource) : undefined;
        return path !== undefined && current.drafts[path] ? { ...t, dirty: true, preview: false } : t;
    });
    return { ...merged, tabs };
}

// Text that is not JSON counts as nothing stored. Left to throw, hydration would never finish.
const readable = (text: string | null) => {
    if (text === null) return null;
    try {
        JSON.parse(text);
        return text;
    } catch {
        return null;
    }
};

const jsonStorage = (storage: StateStorage) =>
    createJSONStorage<WorkspaceData>(() => ({
        getItem: (name) => {
            const text = storage.getItem(name);
            return typeof text === "string" || text === null ? readable(text) : text.then(readable);
        },
        setItem: (name, value) => storage.setItem(name, value),
        removeItem: (name) => storage.removeItem(name),
    }));

export const storageKey = (projectId: string) => `git-scm:tabs:${projectId}`;

/** `firstRun` is what the workspace shows while nothing has been stored for it. */
export function createWorkspaceStore(projectId: string, storage: StateStorage, firstRun?: unknown) {
    return createStore<WorkspaceState>()(
        persist(
            (set) => ({
                ...(firstRun === undefined ? empty : restore(firstRun)),
                drafts: {},

                openEditor: (input, { preview = true, pinned = false } = {}) =>
                    set((s) => {
                        const id = input.resource;
                        const mru = toFront(s.mru, id);
                        if (has(s, id)) {
                            const tabs = s.tabs.map((t) =>
                                t.id === id
                                    ? {
                                          ...t,
                                          ...input,
                                          pinned: t.pinned || pinned,
                                          preview: t.preview && preview && !pinned,
                                      }
                                    : t,
                            );
                            return { tabs: pinnedFirst(tabs), activeId: id, mru };
                        }
                        const tab: Tab = {
                            ...input,
                            id,
                            readOnly: input.readOnly ?? false,
                            preview: preview && !pinned,
                            pinned,
                            dirty: false,
                        };
                        const replaced = tab.preview ? s.tabs.find((t) => t.preview) : undefined;
                        if (!replaced) return { tabs: pinnedFirst([...s.tabs, tab]), activeId: id, mru };
                        // same position as the preview it replaces
                        const swapped = {
                            ...s,
                            tabs: s.tabs.map((t) => (t === replaced ? tab : t)),
                            activeId: id,
                            mru,
                        };
                        return close(swapped, new Set([replaced.id]));
                    }),

                closeEditor: (id) => set((s) => (has(s, id) ? close(s, new Set([id])) : s)),

                closeOthers: (id) =>
                    set((s) => {
                        if (!has(s, id)) return s;
                        const others = s.tabs.filter((t) => t.id !== id && !t.pinned);
                        return close(s, new Set(others.map((t) => t.id)), id);
                    }),

                closeAll: () => set((s) => close(s, new Set(s.tabs.filter((t) => !t.pinned).map((t) => t.id)))),

                activate: (id) => set((s) => (has(s, id) ? { activeId: id, mru: toFront(s.mru, id) } : s)),

                pin: (id) =>
                    set((s) => ({
                        tabs: pinnedFirst(
                            s.tabs.map((t) => (t.id === id ? { ...t, pinned: true, preview: false } : t)),
                        ),
                    })),

                unpin: (id) =>
                    set((s) => ({
                        tabs: pinnedFirst(s.tabs.map((t) => (t.id === id ? { ...t, pinned: false } : t))),
                    })),

                setDirty: (id, dirty) =>
                    set((s) => {
                        const tabs = markDirty(s.tabs, id, dirty);
                        return tabs === s.tabs ? s : { tabs };
                    }),

                setViewState: (id, patch) =>
                    set((s) =>
                        has(s, id) ? { viewState: { ...s.viewState, [id]: { ...s.viewState[id], ...patch } } } : s,
                    ),

                setBuffer: (path, buffer, etag) =>
                    set((s) => {
                        const id = fileInput(path).resource;
                        if (!has(s, id)) return s;
                        const { [path]: draft, ...others } = s.drafts;
                        if (buffer === undefined) {
                            return draft ? { drafts: others, tabs: markDirty(s.tabs, id, false) } : s;
                        }
                        const next = { ...draft, buffer, baseEtag: draft?.baseEtag ?? etag };
                        return { drafts: { ...others, [path]: next }, tabs: markDirty(s.tabs, id, true) };
                    }),

                rebase: (path, baseEtag) => set((s) => amend(s, path, { baseEtag, changedOnDisk: false })),

                markChanged: (path, changedOnDisk) => set((s) => amend(s, path, { changedOnDisk })),

                discardDrafts: () => set((s) => ({ drafts: {}, tabs: s.tabs.map((t) => ({ ...t, dirty: false })) })),
            }),
            {
                name: storageKey(projectId),
                version: 1,
                storage: jsonStorage(storage),
                partialize: ({ tabs, activeId, mru, viewState }) => ({
                    tabs: tabs.map((t) => ({ ...t, dirty: false })),
                    activeId,
                    mru,
                    viewState,
                }),
                // other versions go through the same repair as corrupt data
                migrate: (stored) => stored as WorkspaceData,
                merge: (stored, current) => (stored === undefined ? current : { ...current, ...restore(stored) }),
            },
        ),
    );
}

export type WorkspaceStore = ReturnType<typeof createWorkspaceStore>;

const stores = new Map<string, WorkspaceStore>();

const FIRST_RUN = { tabs: [{ ...graphInput(), pinned: true }] };

/**
 * One store per project for the life of the page, kept on the server unless the first call names
 * another `storage`. It starts hydrating at once; see `persist.hasHydrated()`.
 */
export function getWorkspaceStore(projectId: string, storage?: StateStorage): WorkspaceStore {
    const existing = stores.get(projectId);
    if (existing) return existing;
    let backing = storage;
    if (!backing) {
        const server = serverStorage(projectId);
        server.onRecover((text) => store.setState(recover(store.getState(), text)));
        backing = server;
    }
    const store: WorkspaceStore = createWorkspaceStore(projectId, backing, FIRST_RUN);
    stores.set(projectId, store);
    return store;
}
