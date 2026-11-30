// Pieces shared by the file editor and the diff view. Kept free of CodeMirror imports, so the
// workspace can show the skeleton while the editor's chunk is still loading.
import type { ReactNode } from "react";
import { Button } from "#/components/ui/button";
import { Skeleton } from "#/components/ui/skeleton";

const SKELETON_WIDTHS = ["w-2/3", "w-1/2", "w-3/4", "w-1/3", "w-3/5", "w-2/3", "w-1/2", "w-1/4"];

export function EditorSkeleton({ label }: { label: string }) {
    return (
        <div role="status" aria-label={label} className="space-y-2.5 p-3">
            {SKELETON_WIDTHS.map((width, i) => (
                <Skeleton key={i} className={`h-3.5 ${width}`} />
            ))}
        </div>
    );
}

export function EditorToolbar({ path, detail, children }: { path: string; detail?: string; children?: ReactNode }) {
    return (
        <div className="flex min-h-11 shrink-0 items-center gap-1 border-b px-2">
            <p className="min-w-0 flex-1 truncate pl-1 font-mono text-xs text-muted-foreground" title={path}>
                {detail && <span className="mr-2 font-sans font-medium text-foreground">{detail}</span>}
                {path}
            </p>
            {children}
        </div>
    );
}

/** Takes the editor's place when there is nothing to show, with a retry for errors. */
export function EditorMessage({ text, error, onRetry }: { text?: string; error?: string; onRetry?: () => void }) {
    return (
        <div role={error ? "alert" : "status"} className="flex flex-col items-center gap-3 px-3 py-10 text-center">
            <p className="max-w-full text-sm break-words text-muted-foreground">{error ?? text}</p>
            {onRetry && (
                <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                    Retry
                </Button>
            )}
        </div>
    );
}
