// Unsaved edits: recording them, saving them, and settling conflicts with changes made on disk.
import type { QueryClient } from "@tanstack/react-query";
import { ApiError, api, type FileContent } from "#/lib/api";
import { checkFile } from "#/lib/live";
import { fileKey } from "#/lib/queries";
import { getWorkspaceStore } from "#/workspace/store";

const saving = new Set<string>();

const workspace = (projectId: string) => getWorkspaceStore(projectId).getState();

/** Records what the editor now holds. Text equal to the saved version makes the file clean again. */
export function editFile(queryClient: QueryClient, projectId: string, path: string, text: string) {
    const saved = queryClient.getQueryData<FileContent>(fileKey(projectId, path));
    const { setBuffer, drafts } = workspace(projectId);
    if (text !== saved?.text) {
        setBuffer(path, text, saved?.etag);
        return;
    }
    const wasChanged = drafts[path]?.changedOnDisk;
    setBuffer(path, undefined);
    // the cached text may be older than the disk: now that nothing is unsaved, it can be refreshed
    if (wasChanged) void checkFile(queryClient, projectId, path);
}

/**
 * Writes the unsaved text. The server refuses (412) if the file no longer matches the version the
 * edits started from; the tab is then flagged and the user picks a side. Does nothing for a clean or
 * flagged file, or while a save of it is already running. Throws on any other failure.
 */
export async function saveFile(queryClient: QueryClient, projectId: string, path: string): Promise<void> {
    const draft = workspace(projectId).drafts[path];
    if (!draft || draft.changedOnDisk) return;
    const id = `${projectId}/${path}`;
    if (saving.has(id)) return;
    saving.add(id);

    const key = fileKey(projectId, path);
    const text = draft.buffer;
    try {
        const base = draft.baseEtag ?? queryClient.getQueryData<FileContent>(key)?.etag ?? "";
        const etag = await api.putFile(projectId, path, text, base);
        await queryClient.cancelQueries({ queryKey: key, exact: true });
        queryClient.setQueryData<FileContent>(key, { text, etag });
        const { setBuffer, rebase, drafts } = workspace(projectId);
        // typing may have continued while the request was in flight
        if (drafts[path]?.buffer === text) setBuffer(path, undefined);
        else rebase(path, etag);
        void queryClient.invalidateQueries({ queryKey: ["git", projectId] });
    } catch (error) {
        if (!(error instanceof ApiError && error.status === 412)) throw error;
        workspace(projectId).markChanged(path, true);
    } finally {
        saving.delete(id);
    }
}

/** Conflict, "reload": throws the unsaved edits away and shows what is on disk. */
export async function reloadFile(queryClient: QueryClient, projectId: string, path: string): Promise<void> {
    const key = fileKey(projectId, path);
    await queryClient.cancelQueries({ queryKey: key, exact: true });
    try {
        queryClient.setQueryData<FileContent>(key, await api.getFile(projectId, path));
        workspace(projectId).setBuffer(path, undefined);
    } catch (error) {
        // unreachable server: keep the edits. Gone or unreadable file: show that instead.
        if (!(error instanceof ApiError && error.status < 500)) throw error;
        workspace(projectId).setBuffer(path, undefined);
        await queryClient.resetQueries({ queryKey: key, exact: true });
    }
}

/** Conflict, "keep mine": keeps the unsaved edits; the next save overwrites what is on disk now. */
export async function keepMine(queryClient: QueryClient, projectId: string, path: string): Promise<void> {
    const key = fileKey(projectId, path);
    await queryClient.cancelQueries({ queryKey: key, exact: true });
    try {
        const disk = await api.getFile(projectId, path);
        queryClient.setQueryData<FileContent>(key, disk);
        const { setBuffer, rebase, drafts } = workspace(projectId);
        if (drafts[path]?.buffer === disk.text) setBuffer(path, undefined);
        else rebase(path, disk.etag);
    } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error;
        workspace(projectId).rebase(path, ""); // deleted on disk: saving creates it again
    }
}
