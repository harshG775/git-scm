import { GraphView } from "#/components/shell/GraphView";
import { usePanelSnap } from "#/contexts/PanelSnapContext";
import { useLayout } from "#/stores/layout";
import type { EditorPaneProps } from "../registry";

export default function GraphPane({ projectId }: EditorPaneProps) {
    const { snapTo } = usePanelSnap();
    const updateLayout = useLayout((s) => s.update);
    const openChanges = () => {
        updateLayout({ sidebarView: "changes", sidebarOpen: true });
        snapTo("sidebar");
    };
    return <GraphView projectId={projectId} onOpenChanges={openChanges} />;
}
