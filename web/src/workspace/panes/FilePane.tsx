import FileEditor from "#/routes/projects/-component/FileEditor";
import { parseResource } from "../model";
import type { EditorPaneProps } from "../registry";

export default function FilePane({ projectId, tab }: EditorPaneProps) {
    const resource = parseResource(tab.resource);
    if (resource?.type !== "file") return null;
    return <FileEditor key={tab.id} tabId={tab.id} projectId={projectId} path={resource.path} />;
}
