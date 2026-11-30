import { create } from "zustand";
import { persist } from "zustand/middleware";
import { migrateStorageKey } from "./storage-migration";

/** Collapsible sections of the Branches panel. */
export type BranchSection = "local" | "remote" | "stash";

migrateStorageKey("git-scm:workspace", "git-csm:workspace");

// Sidebar contents of the open project. Tabs live in workspace/store.ts, the layout in layout.ts.
interface WorkspaceState {
    projectId: string | null;
    /** Expanded Explorer directories (also reported to the server's watch API). */
    expanded: string[];
    /** Source Control commit message draft, kept while switching panels. */
    commitMessage: string;
    /** Which Branches sections are expanded (like VS Code's accordion: several can be open). */
    branchSections: Record<BranchSection, boolean>;

    /** Switch project; expanded dirs and the draft belong to one project, so they reset on change. */
    enterProject: (id: string) => void;
    toggleDir: (path: string) => void;
    collapseAll: () => void;
    setCommitMessage: (message: string) => void;
    toggleBranchSection: (section: BranchSection) => void;
}

export const useWorkspace = create<WorkspaceState>()(
    persist(
        (set, get) => ({
            projectId: null,
            expanded: [],
            commitMessage: "",
            branchSections: { local: true, remote: false, stash: false },

            enterProject: (id) => {
                if (get().projectId !== id) set({ projectId: id, expanded: [], commitMessage: "" });
            },

            toggleDir: (path) =>
                set((s) => ({
                    expanded: s.expanded.includes(path) ? s.expanded.filter((p) => p !== path) : [...s.expanded, path],
                })),

            collapseAll: () => set({ expanded: [] }),

            setCommitMessage: (commitMessage) => set({ commitMessage }),
            toggleBranchSection: (section) =>
                set((s) => ({ branchSections: { ...s.branchSections, [section]: !s.branchSections[section] } })),
        }),
        {
            name: "git-scm:workspace",
            version: 3,
            // up to v2 this store also held tabs and the sidebar's state
            migrate: (persisted) => {
                const kept = { ...(persisted as Record<string, unknown>) };
                for (const key of ["tabs", "sidebarPanel", "sidebarOpen"]) delete kept[key];
                return kept as never;
            },
            partialize: (s) => ({
                projectId: s.projectId,
                expanded: s.expanded,
                commitMessage: s.commitMessage,
                branchSections: s.branchSections,
            }),
        },
    ),
);
