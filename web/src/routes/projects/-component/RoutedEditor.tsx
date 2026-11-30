import { Button } from "#/components/ui/button";
import { useRouteSync } from "#/workspace/use-route-sync";
import { EditorPanes } from "./EditorPanes";

/** The editor panel's body: the tab the URL names. */
export function RoutedEditor({ projectId }: { projectId: string }) {
    const { ready, notFound, showActiveTab } = useRouteSync(projectId);
    if (!ready) return null;
    if (notFound) {
        return (
            <div role="alert" className="flex flex-col items-center gap-3 px-3 py-10 text-center">
                <p className="text-sm text-muted-foreground">Nothing is found at this address.</p>
                <Button type="button" variant="outline" size="sm" onClick={showActiveTab}>
                    Back to open tabs
                </Button>
            </div>
        );
    }
    return <EditorPanes projectId={projectId} />;
}
