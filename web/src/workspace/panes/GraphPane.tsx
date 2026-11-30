import { GraphView } from "#/components/shell/GraphView";
import type { EditorPaneProps } from "../registry";

export default function GraphPane({ projectId }: EditorPaneProps) {
    return <GraphView projectId={projectId} />;
}
