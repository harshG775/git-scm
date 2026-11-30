// Keeps a project's tabs on the server, so they outlive the browser and every browser using this
// server shows the same ones. Whoever saves last wins.
import type { StateStorage } from "zustand/middleware";

export const SAVE_DELAY = 500;
const FIRST_RETRY = 1000;
const LAST_RETRY = 10_000;
const TIMEOUT = 8000;
/** A `keepalive` request may carry at most 64 KiB, shared by all that are in flight. */
const KEEPALIVE_LIMIT = 60_000;

/** Where earlier versions kept the tabs, in the browser. */
export interface LocalCopy {
    getItem: (name: string) => string | null;
    removeItem: (name: string) => void;
}

/** localStorage that never throws: it may be unavailable, and then there is nothing to import. */
export const browserCopy: LocalCopy = {
    getItem: (name) => {
        try {
            return localStorage.getItem(name);
        } catch {
            return null;
        }
    },
    removeItem: (name) => {
        try {
            localStorage.removeItem(name);
        } catch {
            // see above
        }
    },
};

export interface ServerStorage extends StateStorage {
    /**
     * For the case where the first read failed and a later one succeeds: `listener` gets what the
     * server has, to be combined with what is on screen.
     */
    onRecover: (listener: (stored: string) => void) => void;
    /** Stops all timers and stops listening to the page. */
    dispose: () => void;
}

const isJson = (text: string) => {
    try {
        JSON.parse(text);
        return true;
    } catch {
        return false;
    }
};

/**
 * Storage for the persisted tab store. Reading never fails: an unreachable server reads as nothing
 * stored, and is asked again until it answers. Nothing is written before a read has succeeded, so a
 * page that started without the stored tabs cannot overwrite them. Writes are debounced, sent one
 * at a time, and flushed when the page is hidden or left.
 */
export function serverStorage(projectId: string, local: LocalCopy = browserCopy): ServerStorage {
    const url = `/api/p/${encodeURIComponent(projectId)}/workspace`;
    /** The key of the browser's old copy. */
    let key = "";
    /** A read has succeeded, so writing is allowed. */
    let loaded = false;
    /** What the server has, as far as this page knows. */
    let saved: string | null = null;
    /** What it should have instead; null when there is nothing to send. */
    let pending: string | null = null;
    /** The old copy is on its way to the server, and is removed once it has arrived. */
    let importing = false;
    let sending = 0;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retryDelay = FIRST_RETRY;
    let recover: (stored: string) => void = () => {};

    const schedule = (delay: number) => {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => void save(false), delay);
    };

    /** What the server has stored, or the browser's old copy if it has nothing. Throws if it cannot say. */
    async function load(): Promise<string | null> {
        const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
        if (res.status !== 200 && res.status !== 204) throw new Error(`reading the tabs: ${res.status}`);
        const stored = res.status === 200 ? await res.text() : null;
        loaded = true;
        saved = stored;
        if (stored !== null) {
            pending = null; // anything not yet sent was made without knowing what is stored
            return stored;
        }
        const old = local.getItem(key);
        if (old === null || !isJson(old)) return null;
        importing = true;
        pending = old;
        schedule(0);
        return old;
    }

    function retryLater() {
        retryTimer = setTimeout(() => void retry(), retryDelay);
        retryDelay = Math.min(retryDelay * 2, LAST_RETRY);
    }

    async function retry() {
        if (retryTimer === undefined) return; // nothing to retry, or already retrying
        clearTimeout(retryTimer);
        retryTimer = undefined;
        try {
            const stored = await load();
            if (stored !== null) recover(stored);
            else if (pending !== null) schedule(SAVE_DELAY); // nothing stored: what is on screen will be
        } catch {
            retryLater();
        }
    }

    async function save(leaving: boolean) {
        if (!loaded || pending === null) return;
        // One request at a time, so an older one cannot arrive after a newer one. A leaving page
        // cannot wait for its turn.
        if (sending > 0 && !leaving) return;
        clearTimeout(saveTimer);
        const body = pending;
        sending++;
        let status = 0; // no answer
        try {
            const res = await fetch(url, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body,
                keepalive: leaving && new Blob([body]).size <= KEEPALIVE_LIMIT,
                signal: AbortSignal.timeout(TIMEOUT),
            });
            status = res.status;
        } catch {
            // unreachable: retried below
        }
        sending--;
        if (status === 0 || status >= 500) return schedule(LAST_RETRY);
        if (status < 300) {
            saved = body;
            if (importing) local.removeItem(key);
            importing = false;
        } else {
            console.warn(`The server refused to save the tabs (${status}).`); // asking again would not help
        }
        if (pending === body) pending = null;
        else schedule(SAVE_DELAY); // changed while this was on its way
    }

    const flush = () => void save(true);
    const onVisibility = () => {
        // a phone may never come back to a hidden page, so this is the moment to send
        if (document.visibilityState === "hidden") flush();
        else void retry();
    };
    const onOnline = () => void retry();
    const inBrowser = typeof window !== "undefined";
    if (inBrowser) {
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("pagehide", flush);
        window.addEventListener("online", onOnline);
    }

    return {
        getItem: async (name) => {
            key = name;
            try {
                return await load();
            } catch {
                retryLater();
                return null;
            }
        },
        setItem: (_name, value) => {
            if (value === pending) return; // e.g. typing: unsaved text is not part of what is stored
            if (value === saved && sending === 0) {
                pending = null;
                clearTimeout(saveTimer);
                return;
            }
            pending = value;
            if (loaded) schedule(SAVE_DELAY);
        },
        removeItem: async () => {
            if (!loaded) return;
            clearTimeout(saveTimer);
            pending = saved = null;
            await fetch(url, { method: "DELETE" });
        },
        onRecover: (listener) => {
            recover = listener;
        },
        dispose: () => {
            clearTimeout(saveTimer);
            clearTimeout(retryTimer);
            retryTimer = undefined;
            if (!inBrowser) return;
            document.removeEventListener("visibilitychange", onVisibility);
            window.removeEventListener("pagehide", flush);
            window.removeEventListener("online", onOnline);
        },
    };
}
