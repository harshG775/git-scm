import { createMemoryHistory } from "@tanstack/react-router";
import { expect, test, vi } from "vite-plus/test";
import { diffInput, fileInput, graphInput, type EditorInput } from "./model";
import { toPath } from "./paths";
import { connectRoute } from "./route-sync";
import { createWorkspaceStore } from "./store";

const P = "p";
const base = `/projects/${P}`;
const memory = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const url = (input: EditorInput) => toPath(P, input);
const [a, b, c] = ["a", "b", "c"].map((name) => fileInput(name));

/** A workspace with `stored` tabs open (the last one active), then connected to a history at `at`. */
function connect(at: string, stored: EditorInput[] = [], before: string[] = []) {
    const store = createWorkspaceStore(P, memory);
    stored.forEach((input) => store.getState().openEditor(input, { preview: false }));
    const history = createMemoryHistory({ initialEntries: [...before, at] });
    const replace = vi.spyOn(history, "replace");
    const notFound = { now: false };
    const connection = connectRoute(P, history, store, (value) => (notFound.now = value));
    return {
        store,
        history,
        replace,
        notFound,
        connection,
        s: () => store.getState(),
        at: () => history.location.pathname,
        ids: () => store.getState().tabs.map((t) => t.id),
    };
}

test("a deep link opens its tab, keeps it, and leaves the stored tabs open", () => {
    const w = connect(url(c), [a, b]);
    expect(w.ids()).toEqual([a.resource, b.resource, c.resource]);
    expect(w.s().activeId).toBe(c.resource);
    expect(w.s().tabs[2].preview).toBe(false);
    expect(w.replace).not.toHaveBeenCalled();
});

test("on first load the URL wins over the stored active tab", () => {
    const w = connect(url(a), [a, b]);
    expect(w.s().activeId).toBe(a.resource);
    expect(w.ids()).toHaveLength(2);
});

test("the bare project URL is replaced by the active tab's", () => {
    const w = connect(base, [a, b]);
    expect(w.at()).toBe(url(b));
    expect(w.history.length).toBe(1);
});

test("the bare URL stays when there are no tabs", () => {
    const w = connect(base);
    expect(w.at()).toBe(base);
    expect(w.replace).not.toHaveBeenCalled();
});

test("switching tabs rewrites the URL without growing the history", () => {
    const w = connect(url(a), [a, b, c]);
    for (let i = 0; i < 50; i++) {
        const next = [a, b, c][i % 3];
        w.s().activate(next.resource);
        expect(w.at()).toBe(url(next));
    }
    expect(w.history.length).toBe(1);
    expect(w.replace.mock.calls.length, "one write per change, no echo").toBeLessThanOrEqual(50);
});

test("opening and closing tabs moves the URL with them", () => {
    const w = connect(url(a), [a]);
    w.s().openEditor(b);
    expect(w.at()).toBe(url(b));
    w.s().closeEditor(b.resource);
    expect(w.at()).toBe(url(a));
    w.s().closeEditor(a.resource);
    expect(w.at()).toBe(base);
    expect(w.history.length).toBe(1);
});

test("a link opens its tab", () => {
    const w = connect(url(a), [a]);
    w.history.push(url(b));
    expect(w.s().activeId).toBe(b.resource);
    expect(w.ids()).toEqual([a.resource, b.resource]);
    expect(w.replace).not.toHaveBeenCalled();
});

test("a link to a preview that is already open only activates it", () => {
    const w = connect(url(a), [a]);
    w.s().openEditor(b);
    w.s().activate(a.resource);
    w.history.push(url(b));
    expect(w.s().tabs.find((t) => t.id === b.resource)?.preview).toBe(true);
    expect(w.s().activeId).toBe(b.resource);
});

test("back and forward activate the tab of each entry", () => {
    const w = connect(url(a), [a]);
    w.history.push(url(b));
    w.history.back();
    expect(w.at()).toBe(url(a));
    expect(w.s().activeId).toBe(a.resource);
    w.history.forward();
    expect(w.s().activeId).toBe(b.resource);
    expect(w.history.length).toBe(2);
});

test("back to a closed tab opens it again", () => {
    const w = connect(url(a), [a]);
    w.history.push(url(b));
    w.history.back();
    w.s().closeEditor(b.resource);
    w.history.forward();
    expect(w.ids()).toContain(b.resource);
});

test("an unknown address is reported and left alone", () => {
    const w = connect(`${base}/commit/abc`, [a]);
    expect(w.notFound.now).toBe(true);
    expect(w.at()).toBe(`${base}/commit/abc`);
    expect(w.s().activeId).toBe(a.resource);
    expect(w.replace).not.toHaveBeenCalled();
});

test.each([
    ["choosing another tab", (w: ReturnType<typeof connect>) => w.s().activate(a.resource), a],
    ["choosing the tab already active", (w: ReturnType<typeof connect>) => w.s().activate(b.resource), b],
    ["asking for the tabs back", (w: ReturnType<typeof connect>) => w.connection.showActiveTab(), b],
])("%s leaves an unknown address", (_, act, shown) => {
    const w = connect(`${base}/nope`, [a, b]);
    act(w);
    expect(w.notFound.now).toBe(false);
    expect(w.at()).toBe(url(shown));
});

test("going back from an unknown address clears the report", () => {
    const w = connect(url(a), [a]);
    w.history.push(`${base}/nope`);
    expect(w.notFound.now).toBe(true);
    w.history.back();
    expect(w.notFound.now).toBe(false);
});

test("outside the project, the address is left alone", () => {
    const w = connect(url(a), [a, b]);
    w.history.push("/settings");
    w.s().activate(b.resource);
    w.connection.showActiveTab();
    expect(w.at()).toBe("/settings");
    expect(w.notFound.now).toBe(false);
    expect(w.s().activeId).toBe(b.resource);
});

test("rewriting the URL is not held up by a navigation blocker", () => {
    const w = connect(url(a), [a, b]);
    w.history.block({ blockerFn: () => true });
    w.s().activate(b.resource);
    expect(w.at()).toBe(url(b));
});

test("another spelling of the active tab's URL is not rewritten", () => {
    const w = connect(`${base}/file/%61/`, [a]);
    expect(w.s().activeId).toBe(a.resource);
    expect(w.replace).not.toHaveBeenCalled();
});

test.each(["dir with spaces/my file.txt", "C#/100%.md", "ünïcode/日本語.md", "a/$project_id.tsx", "what?.txt"])(
    "%s goes through the history unchanged",
    (path) => {
        for (const input of [fileInput(path), diffInput(path, true)]) {
            const first = connect(url(graphInput()), [graphInput()]);
            first.s().openEditor(input);
            const reloaded = connect(first.at());
            expect(reloaded.notFound.now).toBe(false);
            expect(reloaded.s().activeId).toBe(input.resource);
            expect(reloaded.replace).not.toHaveBeenCalled();
        }
    },
);

test("once disconnected, neither side follows the other", () => {
    const w = connect(url(a), [a, b]);
    w.s().activate(a.resource);
    w.connection.disconnect();
    w.s().activate(b.resource);
    expect(w.at()).toBe(url(a));
    w.history.push(url(c));
    expect(w.ids()).toHaveLength(2);
});
