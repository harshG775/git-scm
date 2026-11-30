import DiffViewer from "#/routes/projects/-component/DiffViewer";
import { useWs } from "../context";
import { fileInput, parseResource } from "../model";
import type { EditorPaneProps } from "../registry";

export default function DiffPane({ projectId, tab }: EditorPaneProps) {
    const openEditor = useWs((s) => s.openEditor);
    const resource = parseResource(tab.resource);
    if (resource?.type !== "diff") return null;
    return (
        <DiffViewer
            key={tab.id}
            tabId={tab.id}
            projectId={projectId}
            path={resource.path}
            staged={resource.staged}
            origPath={tab.origPath}
            onOpenFile={() => openEditor(fileInput(resource.path), { preview: false })}
        />
    );
}
