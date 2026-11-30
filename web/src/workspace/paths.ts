// The URL of a tab, and back. Pure.
import { editorInput, isRepoPath, parseResource, type EditorInput, type Resource, type Tab } from "./model";

export type Location =
    /** The project itself, naming no tab. */
    { kind: "bare" } | { kind: "editor"; input: EditorInput } | { kind: "unknown" };

const projectPath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;

/** Whether a pathname is the project's page or one of its tabs. */
export function isInProject(projectId: string, pathname: string) {
    const base = projectPath(projectId);
    return pathname === base || pathname.startsWith(`${base}/`);
}

/** Each segment is encoded on its own, so the slashes stay slashes. */
const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export function toPath(projectId: string, tab: Pick<Tab, "resource">): string {
    const base = projectPath(projectId);
    const resource = parseResource(tab.resource);
    switch (resource?.type) {
        case undefined:
            return base;
        case "git-graph":
        case "settings":
            return `${base}/${resource.type}`;
        case "file":
            return `${base}/file/${encodePath(resource.path)}`;
        case "diff":
            return `${base}/diff/${resource.staged ? "staged" : "changes"}/${encodePath(resource.path)}`;
    }
}

/** `null` if a segment is badly encoded, or decodes to something that is not one part of a path. */
function decodePath(segments: string[]): string | null {
    try {
        const parts = segments.map(decodeURIComponent);
        if (parts.some((part) => part.includes("/"))) return null;
        const path = parts.join("/");
        return isRepoPath(path) ? path : null;
    } catch {
        return null;
    }
}

function resourceOf([head, ...rest]: string[]): Resource | null {
    if (head === "git-graph" || head === "settings") return rest.length === 0 ? { type: head } : null;
    if (head === "file") {
        const path = decodePath(rest);
        return path === null ? null : { type: "file", path };
    }
    if (head === "diff" && (rest[0] === "staged" || rest[0] === "changes")) {
        const path = decodePath(rest.slice(1));
        return path === null ? null : { type: "diff", path, staged: rest[0] === "staged" };
    }
    return null;
}

/** `pathname` must still be percent-encoded, and carry no query string. */
export function fromPath(projectId: string, pathname: string): Location {
    const base = projectPath(projectId);
    const trimmed = pathname.replace(/\/$/, "");
    if (trimmed === base) return { kind: "bare" };
    if (!isInProject(projectId, trimmed)) return { kind: "unknown" };
    const resource = resourceOf(trimmed.slice(base.length + 1).split("/"));
    return resource ? { kind: "editor", input: editorInput(resource) } : { kind: "unknown" };
}
