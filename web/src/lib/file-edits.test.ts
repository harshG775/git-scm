import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import type { FileContent } from "./api";
import { editFile, keepMine, reloadFile, saveFile } from "./file-edits";
import { fileKey } from "./queries";
import { fileInput } from "#/workspace/model";
import { getWorkspaceStore } from "#/workspace/store";

const P = "proj";
const path = "a.txt";
const store = getWorkspaceStore(P, { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const draft = () => store.getState().drafts[path];
let qc: QueryClient;
/** The fake server's file; null once deleted. */
let disk: { text: string; etag: string } | null;
let puts: { body: string; ifMatch: string }[];
/** Runs while a save is on the wire. */
let duringPut: () => void;

const failure = (status: number) => new Response(JSON.stringify({ error: "nope" }), { status });

beforeEach(() => {
    disk = { text: "v1", etag: '"e1"' };
    puts = [];
    duringPut = () => {};
    vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init?: RequestInit) => {
            if (init?.method !== "PUT") {
                return disk ? new Response(disk.text, { headers: { ETag: disk.etag } }) : failure(404);
            }
            const body = init.body as string;
            const ifMatch = (init.headers as Record<string, string>)["If-Match"];
            puts.push({ body, ifMatch });
            duringPut();
            if (disk && disk.etag !== ifMatch) return failure(412);
            disk = { text: body, etag: `"${body}"` };
            return new Response(null, { status: 204, headers: { ETag: disk.etag } });
        }),
    );
    qc = new QueryClient();
    qc.setQueryData<FileContent>(fileKey(P, path), { text: "v1", etag: '"e1"' });
    store.setState({ tabs: [], activeId: null, mru: [], drafts: {} });
    store.getState().openEditor(fileInput(path));
});
afterEach(() => vi.unstubAllGlobals());

const cache = () => qc.getQueryData<FileContent>(fileKey(P, path));
const type = (text: string) => editFile(qc, P, path, text);

test("typing makes the tab dirty, and undoing back to the saved text cleans it", () => {
    type("v1!");
    expect(draft()).toMatchObject({ buffer: "v1!", baseEtag: '"e1"' });
    type("v1");
    expect(draft()?.buffer).toBeUndefined();
});

test("save writes against the edited version and leaves the tab clean", async () => {
    type("mine");
    await saveFile(qc, P, path);
    expect(puts).toEqual([{ body: "mine", ifMatch: '"e1"' }]);
    expect(draft()?.buffer).toBeUndefined();
    expect(cache()).toEqual({ text: "mine", etag: '"mine"' });
});

test("text typed during a save stays unsaved and the next save is accepted", async () => {
    type("first");
    duringPut = () => type("second");
    await saveFile(qc, P, path);
    expect(draft()).toMatchObject({ buffer: "second", baseEtag: '"first"' });
    duringPut = () => {};
    await saveFile(qc, P, path);
    expect(disk?.text).toBe("second");
});

test("a second save while one is running is ignored", async () => {
    type("mine");
    await Promise.all([saveFile(qc, P, path), saveFile(qc, P, path)]);
    expect(puts).toHaveLength(1);
});

test("an outside edit turns the save into a conflict without overwriting", async () => {
    type("mine");
    disk = { text: "theirs", etag: '"e2"' };
    await saveFile(qc, P, path);
    expect(disk.text).toBe("theirs");
    expect(draft()).toMatchObject({ buffer: "mine", changedOnDisk: true });
    await saveFile(qc, P, path); // nothing happens until the user picks a side
    expect(puts).toHaveLength(1);
});

test("even if the cache was refreshed, edits are saved against the version they started from", async () => {
    type("mine");
    disk = { text: "theirs", etag: '"e2"' };
    qc.setQueryData<FileContent>(fileKey(P, path), disk); // e.g. dropped from the cache and refetched
    await saveFile(qc, P, path);
    expect(disk.text).toBe("theirs");
    expect(draft()?.changedOnDisk).toBe(true);
});

test("a failed save keeps the edits and reports why", async () => {
    type("mine");
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => failure(403)),
    );
    await expect(saveFile(qc, P, path)).rejects.toThrow("nope");
    expect(draft()).toMatchObject({ buffer: "mine" });
});

test("reload takes the disk version", async () => {
    type("mine");
    disk = { text: "theirs", etag: '"e2"' };
    await reloadFile(qc, P, path);
    expect(draft()?.buffer).toBeUndefined();
    expect(cache()).toEqual(disk);
});

test("reload keeps the edits if the server cannot be reached", async () => {
    type("mine");
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => Promise.reject(new TypeError("offline"))),
    );
    await expect(reloadFile(qc, P, path)).rejects.toThrow("offline");
    expect(draft()?.buffer).toBe("mine");
});

test("keep mine lets the next save overwrite the outside edit", async () => {
    type("mine");
    disk = { text: "theirs", etag: '"e2"' };
    await saveFile(qc, P, path);
    await keepMine(qc, P, path);
    expect(draft()).toMatchObject({ buffer: "mine", baseEtag: '"e2"', changedOnDisk: false });
    await saveFile(qc, P, path);
    expect(disk.text).toBe("mine");
});

test("keep mine after a deletion recreates the file on save", async () => {
    type("mine");
    disk = null;
    await keepMine(qc, P, path);
    expect(draft()).toMatchObject({ buffer: "mine", baseEtag: "", changedOnDisk: false });
    await saveFile(qc, P, path);
    expect(disk).toEqual({ text: "mine", etag: '"mine"' });
});
