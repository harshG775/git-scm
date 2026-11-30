import { Suspense, useDeferredValue, useState } from "react";
import { ErrorBoundary } from "#/components/error-boundary";
import { cn } from "#/lib/utils";
import { useWs } from "#/workspace/context";
import type { TabType } from "#/workspace/model";
import { editorRegistry } from "#/workspace/registry";
import { EditorSkeleton } from "./editor-parts";

const PANE_CLASS: Record<TabType, string> = {
    // these fill the panel and scroll themselves, so that they can remember where they were
    file: "flex flex-col overflow-hidden",
    diff: "flex flex-col overflow-hidden",
    settings: "flex flex-col overflow-hidden",
    "git-graph": "overflow-auto p-3",
};

/**
 * The active tab's pane. Panes marked `keepAlive` in the registry stay mounted, hidden, once shown;
 * the others are unmounted when another tab takes over.
 */
export function EditorPanes({ projectId }: { projectId: string }) {
    const tabs = useWs((s) => s.tabs);
    const activeId = useWs((s) => s.activeId);
    // Switching renders in the background, so a heavy first render does not stall a phone's slide
    // to this panel. A tab that was closed or replaced cannot stay on screen meanwhile.
    const deferred = useDeferredValue(activeId);
    const shownId = tabs.some((t) => t.id === deferred) ? deferred : activeId;

    const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
    if (shownId !== null && !seen.has(shownId)) setSeen(new Set(seen).add(shownId));

    const mounted = tabs
        .filter((t) => t.id === shownId || (editorRegistry[t.type].keepAlive && seen.has(t.id)))
        // a fixed order: pinning a tab must not move panes around in the DOM, which loses their scroll
        .sort((a, b) => a.id.localeCompare(b.id));

    if (shownId === null) return <div className="p-3 text-sm">No file open</div>;

    return mounted.map((tab) => {
        const Pane = editorRegistry[tab.type].component;
        return (
            <div
                key={tab.id}
                hidden={tab.id !== shownId}
                className={cn("min-h-0 flex-1 text-sm", PANE_CLASS[tab.type])}
            >
                <ErrorBoundary resetKeys={[projectId, tab.id]} title="This tab failed to load">
                    <Suspense fallback={<EditorSkeleton label={`Loading ${tab.title}`} />}>
                        <Pane projectId={projectId} tab={tab} />
                    </Suspense>
                </ErrorBoundary>
            </div>
        );
    });
}
