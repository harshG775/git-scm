import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import type { FileContent } from "./api";
import { checkFile, resync } from "./live";
import { fileKey } from "./queries";
import { diffInput, fileInput } from "#/workspace/model";
import { getWorkspaceStore } from "#/workspace/store";

const P = "proj";
const path = "a.txt";
const store = getWorkspaceStore(P, { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const ws = () => store.getState();
let qc: QueryClient;

/** Pretend the server currently has this file content (or a failure status). */
function serverHas(text: string, etag: string): void;
function serverHas(status: number): void;
function serverHas(a: string | number, etag?: string) {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
            typeof a === "number"
                ? new Response(JSON.stringify({ error: "nope" }), { status: a })
                : new Response(a, { headers: { ETag: etag! } }),
        ),
    );
}

const cache = () => qc.getQueryData<FileContent>(fileKey(P, path));
const draft = () => ws().drafts[path];

beforeEach(() => {
    qc = new QueryClient();
    qc.setQueryData<FileContent>(fileKey(P, path), { text: "v1", etag: '"e1"' });
    store.setState({ tabs: [], activeId: null, mru: [], drafts: {} });
    ws().openEditor(fileInput(path));
});
afterEach(() => vi.unstubAllGlobals());

test("unchanged ETag (our own save) does nothing", async () => {
    serverHas("v1", '"e1"');
    await checkFile(qc, P, path);
    expect(cache()).toEqual({ text: "v1", etag: '"e1"' });
    expect(draft()?.changedOnDisk).toBeFalsy();
});

test("clean tab silently picks up an outside edit", async () => {
    serverHas("v2", '"e2"');
    await checkFile(qc, P, path);
    expect(cache()).toEqual({ text: "v2", etag: '"e2"' });
});

test("dirty tab is flagged and its cached ETag is NOT replaced", async () => {
    ws().setBuffer(path, "my edits");
    serverHas("v2", '"e2"');
    await checkFile(qc, P, path);
    expect(draft()?.changedOnDisk).toBe(true);
    expect(draft()?.buffer).toBe("my edits");
    expect(cache()?.etag).toBe('"e1"'); // a save must still hit 412, not overwrite the outside edit
});

test("dirty tab whose file was deleted stays editable and is flagged", async () => {
    ws().setBuffer(path, "my edits");
    serverHas(404);
    await checkFile(qc, P, path);
    expect(draft()?.changedOnDisk).toBe(true);
    expect(draft()?.buffer).toBe("my edits");
});

test("clean tab whose file was deleted is invalidated so the error shows", async () => {
    serverHas(404);
    await checkFile(qc, P, path);
    expect(qc.getQueryState(fileKey(P, path))?.isInvalidated).toBe(true);
});

test("an unreachable server does not flag a dirty tab", async () => {
    ws().setBuffer(path, "my edits");
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => Promise.reject(new TypeError("offline"))),
    );
    await checkFile(qc, P, path);
    expect(draft()?.changedOnDisk).toBeFalsy();
});

test("typing while the check is in flight is not overwritten", async () => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
            ws().setBuffer(path, "typed meanwhile", '"e1"');
            return new Response("v2", { headers: { ETag: '"e2"' } });
        }),
    );
    await checkFile(qc, P, path);
    expect(draft()?.changedOnDisk).toBe(true);
    expect(cache()?.etag).toBe('"e1"');
});

test("an answer that is older than a save made meanwhile is ignored", async () => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
            qc.setQueryData<FileContent>(fileKey(P, path), { text: "saved", etag: '"e3"' });
            return new Response("v1", { headers: { ETag: '"e1"' } });
        }),
    );
    await checkFile(qc, P, path);
    expect(cache()).toEqual({ text: "saved", etag: '"e3"' });
});

test("a file that was never loaded is skipped without a request", async () => {
    qc.clear();
    serverHas("v2", '"e2"');
    await checkFile(qc, P, path);
    expect(fetch).not.toHaveBeenCalled();
});

test("only files are re-read after a reconnect, not diffs or other tabs", async () => {
    serverHas("v2", '"e2"');
    ws().openEditor(diffInput("other.txt", false), { preview: false });
    await resync(qc, P);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(cache()?.etag).toBe('"e2"');
});

test("cleaning a tab clears its changed-on-disk flag", () => {
    ws().setBuffer(path, "x");
    ws().markChanged(path, true);
    ws().setBuffer(path, undefined);
    expect(draft()).toBeUndefined();
});
