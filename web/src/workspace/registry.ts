// What shows each type of tab. Panes are lazy: their code loads when a tab of that type is first shown.
import { FileDiff, FileText, GitGraph, Settings, type LucideIcon } from "lucide-react";
import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import type { Tab, TabType } from "./model";

export interface EditorPaneProps {
    projectId: string;
    tab: Tab;
}

export interface EditorType {
    label: string;
    icon: LucideIcon;
    component: LazyExoticComponent<ComponentType<EditorPaneProps>>;
    /** Stays mounted, hidden, while another tab is active. */
    keepAlive?: boolean;
}

export const editorRegistry: Record<TabType, EditorType> = {
    "git-graph": {
        label: "Git Graph",
        icon: GitGraph,
        component: lazy(() => import("./panes/GraphPane")),
        keepAlive: true,
    },
    settings: { label: "Settings", icon: Settings, component: lazy(() => import("./panes/SettingsPane")) },
    file: { label: "File", icon: FileText, component: lazy(() => import("./panes/FilePane")) },
    diff: { label: "Changes", icon: FileDiff, component: lazy(() => import("./panes/DiffPane")) },
};
