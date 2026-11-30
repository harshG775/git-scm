import { createContext, useContext, type ReactNode } from "react";
import { useStore } from "zustand";
import { getWorkspaceStore, type WorkspaceState, type WorkspaceStore } from "./store";

const WorkspaceContext = createContext<WorkspaceStore | null>(null);

export function WorkspaceProvider({ projectId, children }: { projectId: string; children: ReactNode }) {
    return <WorkspaceContext value={getWorkspaceStore(projectId)}>{children}</WorkspaceContext>;
}

/** Reads the surrounding project's tabs; re-renders when what `selector` returns changes. */
export function useWs<T>(selector: (state: WorkspaceState) => T): T {
    const store = useContext(WorkspaceContext);
    if (!store) throw new Error("useWs needs a WorkspaceProvider above it");
    return useStore(store, selector);
}
