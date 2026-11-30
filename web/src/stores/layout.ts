// How the screen is arranged on this device. Not per project, and not part of the tabs.
import { create } from "zustand";
import { persist } from "zustand/middleware";

export const SIDEBAR_VIEWS = ["files", "changes", "branches"] as const;
export type SidebarView = (typeof SIDEBAR_VIEWS)[number];
/** On a phone the sidebar and the workspace are two panes, one of them on screen. */
export type MobilePane = "sidebar" | "workspace";

export const SIDEBAR_WIDTH = { min: 240, max: 560, default: 320 };

export interface Layout {
    sidebarView: SidebarView;
    /** The desktop sidebar column. */
    sidebarOpen: boolean;
    sidebarWidth: number;
    mobilePane: MobilePane;
}

const defaults: Layout = {
    sidebarView: "files",
    sidebarOpen: true,
    sidebarWidth: SIDEBAR_WIDTH.default,
    mobilePane: "workspace",
};

/** `stored` laid over `base`, ignoring anything that is not a valid value. */
export function restoreLayout(stored: unknown, base: Layout = defaults): Layout {
    const data = (typeof stored === "object" && stored !== null ? stored : {}) as Record<string, unknown>;
    const { sidebarView, sidebarOpen, sidebarWidth, mobilePane } = data;
    return {
        sidebarView: SIDEBAR_VIEWS.find((view) => view === sidebarView) ?? base.sidebarView,
        sidebarOpen: typeof sidebarOpen === "boolean" ? sidebarOpen : base.sidebarOpen,
        sidebarWidth:
            typeof sidebarWidth === "number" && sidebarWidth >= SIDEBAR_WIDTH.min && sidebarWidth <= SIDEBAR_WIDTH.max
                ? sidebarWidth
                : base.sidebarWidth,
        mobilePane: mobilePane === "sidebar" || mobilePane === "workspace" ? mobilePane : base.mobilePane,
    };
}

/** The sidebar settings as they were saved before this store existed. */
export function legacyLayout(read: (key: string) => string | null): Layout {
    const open = read("workspace.sidebarOpen");
    return restoreLayout({
        sidebarWidth: Number(read("workspace.sidebarWidth")),
        sidebarOpen: open === null ? undefined : open !== "0",
    });
}

function readStorage(key: string) {
    try {
        return localStorage.getItem(key);
    } catch {
        return null; // storage unavailable
    }
}

export const useLayout = create<Layout & { update: (patch: Partial<Layout>) => void }>()(
    persist(
        (set) => ({
            ...legacyLayout(readStorage),
            update: (patch) => set(patch),
        }),
        {
            name: "git-scm:layout",
            version: 1,
            partialize: ({ sidebarView, sidebarOpen, sidebarWidth, mobilePane }) => ({
                sidebarView,
                sidebarOpen,
                sidebarWidth,
                mobilePane,
            }),
            merge: (stored, current) => ({ ...current, ...restoreLayout(stored, current) }),
        },
    ),
);
