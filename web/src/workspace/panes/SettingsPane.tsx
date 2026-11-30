import { RepoGitSettings } from "#/routes/-settings/RepoGitSettings";
import type { EditorPaneProps } from "../registry";

export default function SettingsPane({ projectId }: EditorPaneProps) {
    return (
        <div className="mx-auto max-w-xl space-y-4 px-4 py-6">
            <RepoGitSettings projectId={projectId} />
        </div>
    );
}
