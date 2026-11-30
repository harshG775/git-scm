import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import type { StateStorage } from "zustand/middleware";
import { diffInput, fileInput, graphInput, settingsInput } from "./model";
import { createWorkspaceStore, getWorkspaceStore, recover, restore, storageKey, type WorkspaceData } from "./store";

function memoryStorage(initial?: string) {
    const items = new Map<string, string>(initial === undefined ? [] : [[storageKey("p"), initial]]);
    return {
        items,
        getItem: (name: string) => items.get(name) ?? null,
        setItem: (name: string, value: string) => void items.set(name, value),
        removeItem: (name: string) => void items.delete(name),
    } satisfies StateStorage & { items: Map<string, string> };
}

/** What must be true after any sequence of actions, and after loading anything. */
function assertInvariants({ tabs, activeId, mru }: WorkspaceData) {
    const ids = tabs.map((t) => t.id);
    expect(new Set(ids).size, "ids are unique").toBe(ids.length);
    expect(
        tabs.every((t) => t.id === t.resource),
        "id is the resource",
    ).toBe(true);
    if (activeId !== null) expect(ids, "activeId is a tab").toContain(activeId);
    expect(activeId === null, "something is active unless there are no tabs").toBe(tabs.length === 0);
    expect(new Set(mru).size, "mru has no duplicates").toBe(mru.length);
    for (const id of mru) expect(ids, "mru only names tabs").toContain(id);
    if (activeId !== null) expect(mru[0], "the active tab is the most recent").toBe(activeId);
    expect(tabs.filter((t) => t.preview).length, "at most one preview").toBeLessThanOrEqual(1);
    expect(
        tabs.some((t) => t.pinned && t.preview),
        "pinned tabs are not previews",
    ).toBe(false);
    const pinned = tabs.map((t) => t.pinned);
    expect(pinned, "pinned tabs come first").toEqual([...pinned].sort((a, b) => Number(b) - Number(a)));
}

let storage: ReturnType<typeof memoryStorage>;
let store: ReturnType<typeof createWorkspaceStore>;
const s = () => store.getState();
const ids = () => s().tabs.map((t) => t.id);
const tab = (id: string) => s().tabs.find((t) => t.id === id);

const [a, b, c, d] = ["a", "b", "c", "d"].map((name) => fileInput(name));
const A = a.resource;
const B = b.resource;
const C = c.resource;
const D = d.resource;
const keep = { preview: false };

function make(initial?: string) {
    storage = memoryStorage(initial);
    store = createWorkspaceStore("p", storage);
    assertInvariants(s());
    store.subscribe(assertInvariants);
}
beforeEach(() => make());

test("a new store is empty and hydrated", () => {
    expect(s()).toMatchObject({ tabs: [], activeId: null, mru: [], viewState: {} });
    expect(store.persist.hasHydrated()).toBe(true);
});

test("opening makes an active, clean preview by default", () => {
    s().openEditor(a);
    expect(tab(A)).toMatchObject({ title: "a", preview: true, pinned: false, dirty: false, readOnly: false });
    expect(s().activeId).toBe(A);
});

test("the next preview takes the old one's place and forgets it", () => {
    s().openEditor(a, keep);
    s().openEditor(b);
    s().openEditor(c, keep);
    s().setViewState(B, { scrollTop: 5 });
    s().openEditor(d);
    expect(ids()).toEqual([A, D, C]);
    expect(s().mru).toEqual([D, C, A]);
    expect(s().viewState).toEqual({});
});

test("opening the same resource twice yields one tab and activates it", () => {
    s().openEditor(a, keep);
    s().openEditor(b, keep);
    s().openEditor(a);
    expect(ids()).toEqual([A, B]);
    expect(s().mru).toEqual([A, B]);
});

test("reopening keeps a preview as one unless asked to keep the tab", () => {
    s().openEditor(a);
    s().openEditor(a);
    expect(tab(A)?.preview).toBe(true);
    s().openEditor(a, keep);
    expect(tab(A)?.preview).toBe(false);
    s().openEditor(a);
    expect(tab(A)?.preview, "a kept tab never becomes a preview again").toBe(false);
});

test("pinned tabs go to the end of the pinned group", () => {
    s().openEditor(a, keep);
    s().openEditor(b, { pinned: true });
    s().openEditor(c, { pinned: true });
    expect(ids()).toEqual([B, C, A]);
    expect(tab(B)?.preview).toBe(false);
    s().openEditor(a, { pinned: true });
    expect(ids()).toEqual([B, C, A]);
    expect(tab(A)?.pinned).toBe(true);
});

test("a new preview never replaces a pinned tab", () => {
    s().openEditor(a);
    s().pin(A);
    s().openEditor(b);
    expect(ids()).toEqual([A, B]);
});

test("pin and unpin move a tab between the groups and keep it", () => {
    [a, b, c].forEach((input) => s().openEditor(input, keep));
    s().pin(C);
    expect(ids()).toEqual([C, A, B]);
    s().pin(B);
    expect(ids()).toEqual([C, B, A]);
    s().unpin(C);
    expect(ids()).toEqual([B, C, A]);
    expect(tab(C)).toMatchObject({ pinned: false, preview: false });
    expect(s().activeId, "pinning does not switch tabs").toBe(C);
});

test("closing the active tab activates the most recently used, not the neighbour", () => {
    [a, b, c, d].forEach((input) => s().openEditor(input, keep));
    s().activate(A);
    s().activate(C);
    s().closeEditor(C);
    expect(s().activeId).toBe(A);
    s().closeEditor(A);
    expect(s().activeId).toBe(D);
});

test("closing a background tab keeps the active one", () => {
    [a, b].forEach((input) => s().openEditor(input, keep));
    s().setViewState(A, { scrollTop: 1 });
    s().closeEditor(A);
    expect(s()).toMatchObject({ activeId: B, mru: [B], viewState: {} });
});

test("closing the last tab leaves nothing active; even a pinned tab can be closed", () => {
    s().openEditor(a, { pinned: true });
    s().closeEditor(A);
    expect(s()).toMatchObject({ tabs: [], activeId: null, mru: [] });
});

test("closeOthers keeps pinned tabs and moves to the tab it kept", () => {
    s().openEditor(a, { pinned: true });
    [b, c, d].forEach((input) => s().openEditor(input, keep));
    s().closeOthers(B);
    expect(ids()).toEqual([A, B]);
    expect(s().activeId).toBe(B);
});

test("closeOthers leaves a pinned active tab active", () => {
    s().openEditor(b, keep);
    s().openEditor(c, keep);
    s().openEditor(a, { pinned: true });
    s().closeOthers(B);
    expect(ids()).toEqual([A, B]);
    expect(s().activeId).toBe(A);
});

test("closeAll keeps only pinned tabs", () => {
    s().openEditor(a, { pinned: true });
    [b, c].forEach((input) => s().openEditor(input, keep));
    s().closeAll();
    expect(ids()).toEqual([A]);
    expect(s().activeId).toBe(A);
});

test("a first edit keeps a preview, and saving does not make it one again", () => {
    s().openEditor(a);
    s().setDirty(A, true);
    expect(tab(A)).toMatchObject({ dirty: true, preview: false });
    s().openEditor(b);
    expect(ids()).toEqual([A, B]);
    s().setDirty(A, false);
    expect(tab(A)).toMatchObject({ dirty: false, preview: false });
});

test("reporting the same dirty state again changes nothing", () => {
    s().openEditor(a);
    s().setDirty(A, true);
    const before = s().tabs;
    s().setDirty(A, true);
    expect(s().tabs).toBe(before);
});

test("unsaved text marks the tab and remembers the version it was edited from", () => {
    s().openEditor(a);
    s().setBuffer("a", "one", '"e1"');
    s().setBuffer("a", "two", '"e2"');
    expect(s().drafts.a).toEqual({ buffer: "two", baseEtag: '"e1"' });
    expect(tab(A)).toMatchObject({ dirty: true, preview: false });
    s().markChanged("a", true);
    s().rebase("a", '"e3"');
    expect(s().drafts.a).toEqual({ buffer: "two", baseEtag: '"e3"', changedOnDisk: false });
    s().setBuffer("a", undefined);
    expect(s().drafts).toEqual({});
    expect(tab(A)?.dirty).toBe(false);
});

test("typing more re-renders nothing that watches the tabs", () => {
    s().openEditor(a);
    s().setBuffer("a", "one");
    const before = s().tabs;
    s().setBuffer("a", "two");
    expect(s().tabs).toBe(before);
});

test("only an open file tab can hold unsaved text", () => {
    s().openEditor(diffInput("a", false));
    s().setBuffer("a", "edited");
    s().markChanged("a", true);
    s().rebase("a", '"e"');
    expect(s().drafts).toEqual({});
    expect(s().tabs[0].dirty).toBe(false);
});

test.each([
    ["closeEditor", () => s().closeEditor(A)],
    ["closeOthers", () => s().closeOthers(B)],
    ["closeAll", () => s().closeAll()],
])("%s drops the closed files' unsaved text", (_, close) => {
    s().openEditor(a, keep);
    s().openEditor(b, keep);
    s().setBuffer("a", "edited");
    close();
    expect(s().drafts).toEqual({});
});

test("closing another tab, or the file's diff, keeps unsaved text", () => {
    s().openEditor(a, keep);
    s().openEditor(diffInput("a", false));
    s().setBuffer("a", "edited");
    s().openEditor(b); // replaces the diff preview
    s().closeEditor(B);
    expect(s().drafts.a?.buffer).toBe("edited");
});

test("discarding leaves the tabs open and clean", () => {
    s().openEditor(a);
    s().setBuffer("a", "edited");
    s().discardDrafts();
    expect(s().drafts).toEqual({});
    expect(s().tabs).toMatchObject([{ id: A, dirty: false }]);
});

test("unsaved text is never stored", () => {
    s().openEditor(a);
    s().setBuffer("a", "secret-draft");
    expect(storage.items.get(storageKey("p"))).not.toContain("secret-draft");
});

test("view state merges, per tab", () => {
    s().openEditor(a);
    s().setViewState(A, { scrollTop: 10 });
    s().setViewState(A, { selectedSha: "abc" });
    expect(s().viewState).toEqual({ [A]: { scrollTop: 10, selectedSha: "abc" } });
});

test("actions on a tab that is not open do nothing", () => {
    s().openEditor(a);
    const before = { ...s() };
    s().activate(B);
    s().closeEditor(B);
    s().closeOthers(B);
    s().setViewState(B, { scrollTop: 1 });
    s().setDirty(B, true);
    expect(s()).toMatchObject({ tabs: before.tabs, activeId: A, mru: [A], viewState: {} });
});

test("a diff tab is read-only, and reopening it refreshes a rename's old path", () => {
    const resource = diffInput("new", true).resource;
    s().openEditor(diffInput("new", true, "old"));
    expect(tab(resource)).toMatchObject({ readOnly: true, origPath: "old" });
    // an input that says nothing about the old path (from a URL) leaves it
    const { origPath: _, ...fromUrl } = diffInput("new", true);
    s().openEditor(fromUrl);
    expect(tab(resource)?.origPath).toBe("old");
    s().openEditor(diffInput("new", true));
    expect(tab(resource)?.origPath).toBeUndefined();
});

test("a file and its two diffs are separate tabs", () => {
    [fileInput("a"), diffInput("a", true), diffInput("a", false)].forEach((input) => s().openEditor(input, keep));
    expect(ids()).toHaveLength(3);
});

test("tabs, order, mru and view state come back; unsaved marks do not", () => {
    s().openEditor(graphInput(), { pinned: true });
    s().openEditor(settingsInput(), keep);
    s().openEditor(diffInput("x/y", true, "x/z"), keep);
    s().openEditor(a);
    s().setViewState(A, { scrollTop: 3 });
    s().openEditor(b, keep);
    s().setDirty(B, true);
    s().activate(A);

    expect(storage.items.get(storageKey("p"))).not.toContain('"dirty":true');
    const saved = storage.items.get(storageKey("p"))!;
    const before = s();
    make(saved);
    expect(s().tabs).toEqual(before.tabs.map((t) => ({ ...t, dirty: false })));
    expect(s()).toMatchObject({ activeId: A, mru: before.mru, viewState: before.viewState });
});

test("each project is stored under its own key", () => {
    s().openEditor(a);
    expect([...storage.items.keys()]).toEqual([storageKey("p")]);
});

test.each([
    ["not JSON", "{oops"],
    ["empty text", ""],
    ["null", "null"],
    ["a number", "7"],
    ["no state", "{}"],
    ["state of the wrong shape", '{"state":{"tabs":"no","mru":5,"viewState":[]},"version":1}'],
    ["another version", '{"state":[1,2],"version":99}'],
])("corrupt or empty storage (%s) loads as an empty workspace", (_, stored) => {
    make(stored);
    expect(store.persist.hasHydrated()).toBe(true);
    expect(s()).toMatchObject({ tabs: [], activeId: null, mru: [], viewState: {} });
    s().openEditor(a);
    expect(ids()).toEqual([A]);
});

test("loading drops what cannot be shown and repairs the rest", () => {
    const entry = (resource: string, type: string, extra = {}) => ({ id: "wrong", resource, type, ...extra });
    const data = restore({
        tabs: [
            null,
            "text",
            entry("commit://abc", "commit"), // a type this version does not have
            entry(A, "settings"), // type and resource disagree
            entry("file:///../secret", "file"),
            entry(A, "file", { preview: true, dirty: true, title: 4 }),
            entry(A, "file"), // duplicate
            entry(B, "file", { preview: true }), // second preview
            entry(C, "file", { pinned: true, preview: true }),
            entry(diffInput("e", false).resource, "diff", { readOnly: false }),
        ],
        activeId: "file:///gone",
        mru: ["file:///gone", B, B, 3],
        viewState: { [B]: { scrollTop: 2 }, [A]: "no", "file:///gone": {} },
    });
    assertInvariants(data);
    expect(data.tabs.map((t) => t.id)).toEqual([C, A, B, "diff://changes/e"]);
    expect(data.tabs.map((t) => t.preview)).toEqual([false, true, false, false]);
    expect(data.tabs[1]).toMatchObject({ title: "a", dirty: false });
    expect(data.tabs[3].readOnly).toBe(true);
    expect(data).toMatchObject({ activeId: B, mru: [B], viewState: { [B]: { scrollTop: 2 } } });
});

test("without a usable activeId or mru the first tab becomes active", () => {
    const data = restore({ tabs: [{ resource: A, type: "file" }] });
    assertInvariants(data);
    expect(data.activeId).toBe(A);
});

test("a storage that loads later is repaired the same way", async () => {
    const saved = JSON.stringify({ state: { tabs: [{ resource: A, type: "file" }] }, version: 1 });
    const later = createWorkspaceStore("p", { ...memoryStorage(), getItem: async () => saved });
    await new Promise<void>((done) => later.persist.onFinishHydration(() => done()));
    expect(later.getState().activeId).toBe(A);
});

test("a project with nothing stored starts on a pinned Git Graph", () => {
    const fresh = getWorkspaceStore("fresh", memoryStorage()).getState();
    assertInvariants(fresh);
    expect(fresh.tabs).toMatchObject([{ id: graphInput().resource, pinned: true, preview: false }]);
});

test("a stored workspace with no tabs stays empty", () => {
    const emptied = '{"state":{"tabs":[],"activeId":null,"mru":[],"viewState":{}},"version":1}';
    const stored = { ...memoryStorage(), getItem: () => emptied };
    expect(getWorkspaceStore("emptied", stored).getState().tabs).toEqual([]);
});

test("there is one store per project", () => {
    const first = getWorkspaceStore("one", memoryStorage());
    expect(getWorkspaceStore("one")).toBe(first);
    expect(getWorkspaceStore("two", memoryStorage())).not.toBe(first);
});

/** What the server would hold for a workspace with these tabs open. */
function storedBy(actions: (state: ReturnType<typeof createWorkspaceStore>) => void) {
    const other = memoryStorage();
    actions(createWorkspaceStore("p", other));
    return other.items.get(storageKey("p"))!;
}

const firstRun = () => {
    store = createWorkspaceStore("p", memoryStorage(), { tabs: [{ ...graphInput(), pinned: true }] });
};

test("stored tabs that arrive late replace an untouched first-run workspace", () => {
    firstRun();
    const stored = storedBy((other) => {
        other.getState().openEditor(a, keep);
        other.getState().openEditor(b, keep);
        other.getState().activate(A);
    });
    const merged = recover(s(), stored);
    assertInvariants(merged);
    expect(
        merged.tabs.map((t) => t.id),
        "a graph the user had closed stays closed",
    ).toEqual([A, B]);
    expect(merged.activeId).toBe(A);
});

test("tabs opened while waiting stay, and the chosen one stays active", () => {
    firstRun();
    s().openEditor(c, keep);
    s().openEditor(a);
    s().setBuffer("a", "unsaved");
    const stored = storedBy((other) => {
        other.getState().openEditor(a, keep);
        other.getState().openEditor(b);
    });
    s().activate(C);
    const merged = recover(s(), stored);
    assertInvariants(merged);
    expect(merged.tabs.map((t) => t.id)).toEqual([A, B, C]);
    expect(merged.activeId).toBe(C);
    expect(merged.tabs.find((t) => t.id === A)).toMatchObject({ dirty: true, preview: false });
});

test("unreadable stored text changes nothing", () => {
    s().openEditor(a);
    expect(recover(s(), "{oops")).toBe(s());
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

test("by default a project's tabs come from the server, and survive it being down at first", async () => {
    vi.useFakeTimers();
    const stored = storedBy((other) => other.getState().openEditor(a, keep));
    let down = true;
    const puts: string[] = [];
    vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init?: RequestInit) => {
            if (down) throw new TypeError("offline");
            if (init?.method !== "PUT") return new Response(stored);
            puts.push(init.body as string);
            return new Response(null, { status: 204 });
        }),
    );
    const served = getWorkspaceStore("served");
    await vi.advanceTimersByTimeAsync(0);
    expect(served.persist.hasHydrated(), "the page does not wait for a server that is down").toBe(true);
    expect(served.getState().tabs.map((t) => t.id)).toEqual([graphInput().resource]);
    served.getState().openEditor(b, keep);
    await vi.advanceTimersByTimeAsync(5000);
    expect(puts).toEqual([]);
    down = false;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(served.getState().tabs.map((t) => t.id)).toEqual([A, B]);
    expect(served.getState().activeId).toBe(B);
    expect(puts).toHaveLength(1);
    expect(puts[0]).toContain(A);
    expect(puts[0]).toContain(B);
});
