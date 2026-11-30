import { GitConfigForm } from "./GitConfigForm";

/** This repository's git settings: shown on the settings page and in the settings tab. */
export function RepoGitSettings({ projectId }: { projectId: string }) {
    return (
        <section aria-labelledby="repo-git-heading" className="space-y-4">
            <div>
                <h2 id="repo-git-heading" className="text-lg font-semibold">
                    Git
                </h2>
                <p className="text-sm text-muted-foreground">
                    Overrides for this repository. Empty values fall back to the global git config.
                </p>
            </div>
            <GitConfigForm scope="local" projectId={projectId} />
        </section>
    );
}
