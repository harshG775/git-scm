import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import { useStore } from "zustand";
import { getWorkspaceStore, type WorkspaceState, type WorkspaceStore } from "./store";

const WorkspaceContext = createContext<WorkspaceStore | null>(null);

export function WorkspaceProvider({ projectId, children }: { projectId: string; children: ReactNode }) {
    return <WorkspaceContext value={getWorkspaceStore(projectId)}>{children}</WorkspaceContext>;
}

function useProvidedStore() {
    const store = useContext(WorkspaceContext);
    if (!store) throw new Error("useWs needs a WorkspaceProvider above it");
    return store;
}

/** Reads the surrounding project's tabs; re-renders when what `selector` returns changes. */
export function useWs<T>(selector: (state: WorkspaceState) => T): T {
    return useStore(useProvidedStore(), selector);
}

/** False until the stored tabs have arrived, or it is known that they cannot be had for now. */
export function useHydrated(): boolean {
    const store = useProvidedStore();
    return useSyncExternalStore(store.persist.onFinishHydration, store.persist.hasHydrated);
}
