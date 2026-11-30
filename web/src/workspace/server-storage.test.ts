import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { SAVE_DELAY, serverStorage, type ServerStorage } from "./server-storage";

const KEY = "git-scm:tabs:p";
const doc = (n: number | string) => JSON.stringify({ n });

/** The fake server: what it stores, whether it answers, and what it was sent. */
let server: { stored: string | null; down: boolean; refuse: number; puts: { body: string; keepalive: boolean }[] };
/** Set to hold PUT responses back until called. */
let held: (() => void)[] | null;
let reads: number;
let local: Map<string, string>;
let page: EventTarget & { visibilityState: string };
let frame: EventTarget;
let storage: ServerStorage;

beforeEach(() => {
    vi.useFakeTimers();
    server = { stored: null, down: false, refuse: 0, puts: [] };
    held = null;
    reads = 0;
    local = new Map();
    page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    frame = new EventTarget();
    vi.stubGlobal("document", page);
    vi.stubGlobal("window", frame);
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init?: RequestInit) => {
            expect(url).toBe("/api/p/p/workspace");
            if (init?.method !== "PUT") reads++;
            if (server.down) throw new TypeError("offline");
            if (init?.method === "PUT") {
                const body = init.body as string;
                server.puts.push({ body, keepalive: init.keepalive === true });
                if (held) await new Promise<void>((release) => held!.push(release));
                if (server.refuse) return new Response("{}", { status: server.refuse });
                server.stored = body;
                return new Response(null, { status: 204 });
            }
            return server.stored === null ? new Response(null, { status: 204 }) : new Response(server.stored);
        }),
    );
    storage = serverStorage("p", {
        getItem: (name) => local.get(name) ?? null,
        removeItem: (name) => void local.delete(name),
    });
});
afterEach(() => {
    storage.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const read = () => storage.getItem(KEY) as Promise<string | null>;
const write = (value: string) => void storage.setItem(KEY, value);
const wait = (ms = SAVE_DELAY) => vi.advanceTimersByTimeAsync(ms);
const bodies = () => server.puts.map((p) => p.body);
const hide = () => {
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
};
const show = () => {
    page.visibilityState = "visible";
    page.dispatchEvent(new Event("visibilitychange"));
};

test("reads what the server has", async () => {
    server.stored = doc(1);
    expect(await read()).toBe(doc(1));
});

test("nothing stored reads as null", async () => {
    expect(await read()).toBeNull();
    await wait();
    expect(server.puts).toEqual([]);
});

test("an unreachable server reads as null instead of failing", async () => {
    server.down = true;
    expect(await read()).toBeNull();
});

test("writes are debounced into one request with the last value", async () => {
    await read();
    for (let n = 1; n <= 5; n++) {
        write(doc(n));
        await wait(SAVE_DELAY - 1);
    }
    expect(server.puts).toEqual([]);
    await wait(1);
    expect(bodies()).toEqual([doc(5)]);
});

test("writing what is already waiting does not postpone it", async () => {
    await read();
    write(doc(1));
    await wait(SAVE_DELAY - 1);
    write(doc(1)); // e.g. a keystroke, which changes nothing that is stored
    await wait(1);
    expect(bodies()).toEqual([doc(1)]);
});

test("what the server already has is not sent", async () => {
    server.stored = doc(1);
    await read();
    write(doc(1));
    await wait();
    write(doc(2));
    write(doc(1)); // changed back before it was sent
    await wait();
    expect(server.puts).toEqual([]);
});

test("one request at a time, so an older one cannot land after a newer one", async () => {
    await read();
    held = [];
    write(doc(1));
    await wait();
    write(doc(2));
    await wait(SAVE_DELAY * 3);
    expect(bodies()).toEqual([doc(1)]);
    held.shift()!();
    held = null;
    await wait();
    expect(bodies()).toEqual([doc(1), doc(2)]);
    expect(server.stored).toBe(doc(2));
});

test("changing back while a newer value is on its way still sends the older one again", async () => {
    server.stored = doc(1);
    await read();
    held = [];
    write(doc(2));
    await wait();
    write(doc(1));
    held.shift()!();
    held = null;
    await wait();
    expect(server.stored).toBe(doc(1));
});

test.each([
    ["the page is hidden", hide],
    ["the page is left", () => frame.dispatchEvent(new Event("pagehide"))],
])("what is waiting is sent at once when %s, in a request that outlives the page", async (_, leave) => {
    await read();
    write(doc(1));
    leave();
    await wait(0);
    expect(server.puts).toEqual([{ body: doc(1), keepalive: true }]);
    await wait();
    expect(server.puts).toHaveLength(1);
});

test("a body too large for keepalive is sent without it", async () => {
    await read();
    write(doc("é".repeat(40_000)));
    hide();
    await wait(0);
    expect(server.puts[0].keepalive).toBe(false);
});

test("nothing is ever written before a read has succeeded", async () => {
    server.down = true;
    await read();
    server.down = false;
    server.stored = doc("precious");
    write(doc("new"));
    hide();
    frame.dispatchEvent(new Event("pagehide"));
    await wait(SAVE_DELAY);
    expect(server.puts).toEqual([]);
});

test("once the server answers again, the stored value is handed over instead of being overwritten", async () => {
    server.down = true;
    const recovered: string[] = [];
    storage.onRecover((stored) => {
        recovered.push(stored);
        write(doc("merged"));
    });
    await read();
    write(doc("offline"));
    server.stored = doc("precious");
    await wait(60_000); // still down
    expect(recovered).toEqual([]);
    server.down = false;
    await wait(10_000);
    expect(recovered).toEqual([doc("precious")]);
    expect(bodies()).toEqual([doc("merged")]);
});

test("if it turns out nothing was stored, what is on screen is saved", async () => {
    server.down = true;
    await read();
    write(doc("offline"));
    server.down = false;
    await wait(2000);
    expect(bodies()).toEqual([doc("offline")]);
});

test("coming back to the page or the network retries at once, and only while needed", async () => {
    server.down = true;
    await read();
    await wait(30_000);
    server.down = false;
    const before = reads;
    show();
    await wait(0);
    expect(reads).toBe(before + 1);
    show();
    frame.dispatchEvent(new Event("online"));
    await wait(60_000);
    expect(reads).toBe(before + 1);
});

test("a failed save is tried again", async () => {
    await read();
    server.down = true;
    write(doc(1));
    await wait(15_000);
    server.down = false;
    await wait(15_000);
    expect(server.stored).toBe(doc(1));
});

test("a refused save is not repeated", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await read();
    server.refuse = 413;
    write(doc(1));
    await wait(60_000);
    expect(server.puts).toHaveLength(1);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
});

test("the browser's old copy is imported when the server has nothing, then removed", async () => {
    local.set(KEY, doc("old"));
    expect(await read()).toBe(doc("old"));
    expect(local.has(KEY), "kept until the server has it").toBe(true);
    await wait(0);
    expect(server.stored).toBe(doc("old"));
    expect(local.has(KEY)).toBe(false);
});

test("the old copy survives if the server cannot take it", async () => {
    local.set(KEY, doc("old"));
    await read();
    server.down = true;
    await wait(30_000);
    expect(local.has(KEY)).toBe(true);
    server.down = false;
    await wait(15_000);
    expect(server.stored).toBe(doc("old"));
    expect(local.has(KEY)).toBe(false);
});

test("the old copy is neither used nor removed when the server has tabs", async () => {
    local.set(KEY, doc("old"));
    server.stored = doc("current");
    expect(await read()).toBe(doc("current"));
    write(doc("changed"));
    await wait();
    expect(local.get(KEY)).toBe(doc("old"));
});

test("an unreadable old copy is not imported", async () => {
    local.set(KEY, "{oops");
    expect(await read()).toBeNull();
    await wait();
    expect(server.puts).toEqual([]);
});
