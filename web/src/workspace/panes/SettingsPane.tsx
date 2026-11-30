import { RepoGitSettings } from "#/routes/-settings/RepoGitSettings";
import type { EditorPaneProps } from "../registry";
import { useScrollRef, useViewState } from "../use-view-state";

export default function SettingsPane({ projectId, tab }: EditorPaneProps) {
    const scrollRef = useScrollRef(useViewState(tab.id));
    return (
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
            <div className="mx-auto max-w-xl space-y-4 px-4 py-6">
                <RepoGitSettings projectId={projectId} />
            </div>
        </div>
    );
}
