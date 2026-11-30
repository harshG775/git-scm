// What a tab is. Pure data: no React, no storage, so the store, the URL mapping and tests can share it.

export const TAB_TYPES = ["git-graph", "settings", "file", "diff"] as const;
/** Extended only together with the editor registry. */
export type TabType = (typeof TAB_TYPES)[number];

export interface Tab {
    /** Always equal to `resource`: the tab's one identity. */
    id: string;
    resource: string;
    type: TabType;
    title: string;
    /** Italic; replaced by the next preview opened. */
    preview: boolean;
    /** Stays leftmost and survives "close all" and "close others". */
    pinned: boolean;
    /** Shows the lock icon. */
    readOnly: boolean;
    /** Unsaved edits. Never persisted, because the edited text is not. */
    dirty: boolean;
    /** A staged rename's diff: the path it came from. */
    origPath?: string;
}

/** What a caller knows when it asks for a tab; the store adds the rest. */
export type EditorInput = Pick<Tab, "resource" | "type" | "title"> & Partial<Pick<Tab, "readOnly" | "origPath">>;

/** A resource string taken apart. */
export type Resource =
    | { type: "git-graph" }
    | { type: "settings" }
    | { type: "file"; path: string }
    /** Staged: HEAD against the index. Otherwise the index against the working file. */
    | { type: "diff"; path: string; staged: boolean };

const GRAPH = "git-graph://main";
const SETTINGS = "settings://project";
// paths are repository-relative with forward slashes, and are not URL-encoded inside a resource
const FILE = "file:///";
const STAGED = "diff://staged/";
const CHANGES = "diff://changes/";

/** A project-relative path with no leading or trailing slash and no "." or ".." parts. */
export const isRepoPath = (path: string) =>
    path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

export function formatResource(resource: Resource): string {
    switch (resource.type) {
        case "git-graph":
            return GRAPH;
        case "settings":
            return SETTINGS;
        case "file":
            return FILE + resource.path;
        case "diff":
            return (resource.staged ? STAGED : CHANGES) + resource.path;
    }
}

/** `null` for anything that is not a resource this app can show. */
export function parseResource(resource: string): Resource | null {
    if (resource === GRAPH) return { type: "git-graph" };
    if (resource === SETTINGS) return { type: "settings" };
    for (const prefix of [FILE, STAGED, CHANGES]) {
        if (!resource.startsWith(prefix)) continue;
        const path = resource.slice(prefix.length);
        if (!isRepoPath(path)) return null;
        return prefix === FILE ? { type: "file", path } : { type: "diff", path, staged: prefix === STAGED };
    }
    return null;
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The file a tab shows, as a file or as a diff; `undefined` for other tabs. */
export function pathOf(resource: string): string | undefined {
    const parsed = parseResource(resource);
    return parsed && "path" in parsed ? parsed.path : undefined;
}

/** Every file on screen in some tab, each once. */
export const openPaths = (tabs: Pick<Tab, "resource">[]): string[] => [
    ...new Set(tabs.flatMap((t) => pathOf(t.resource) ?? [])),
];

/** The editor input for a resource, with its default title. */
export function editorInput(resource: Resource): EditorInput {
    const base = { resource: formatResource(resource), type: resource.type };
    switch (resource.type) {
        case "git-graph":
            return { ...base, title: "Git Graph" };
        case "settings":
            return { ...base, title: "Settings" };
        case "file":
            return { ...base, title: baseName(resource.path) };
        case "diff":
            return { ...base, title: baseName(resource.path), readOnly: true };
    }
}

export const graphInput = () => editorInput({ type: "git-graph" });
export const settingsInput = () => editorInput({ type: "settings" });
export const fileInput = (path: string) => editorInput({ type: "file", path });
/**
 * `origPath` is a staged rename's old path. It is always part of this input, even when undefined, so
 * reopening a tab from the changes list drops a rename that no longer applies.
 */
export const diffInput = (path: string, staged: boolean, origPath?: string): EditorInput => ({
    ...editorInput({ type: "diff", path, staged }),
    origPath,
});
