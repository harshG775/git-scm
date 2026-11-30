import { Skeleton } from "#/components/ui/skeleton";
import { EditorSkeleton } from "./editor-parts";

const ROWS = ["w-2/3", "w-1/2", "w-3/4", "w-2/5", "w-3/5"];

/** Stands in for the workspace while the open tabs are fetched. */
export function WorkspaceSkeleton() {
    return (
        <div role="status" aria-label="Loading workspace" className="flex h-dvh bg-background">
            <div className="w-full space-y-4 bg-sidebar p-3 md:w-80 md:border-r md:border-sidebar-border">
                <Skeleton className="h-5 w-1/2" />
                <Skeleton className="h-9 w-full" />
                {ROWS.map((width, i) => (
                    <Skeleton key={i} className={`h-4 ${width}`} />
                ))}
            </div>
            <div className="hidden flex-1 md:block">
                <EditorSkeleton label="Loading tabs" />
            </div>
        </div>
    );
}
