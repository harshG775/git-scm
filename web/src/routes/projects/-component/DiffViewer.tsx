import { MergeView, unifiedMergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useQuery } from "@tanstack/react-query";
import { FilePen } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "#/components/ui/button";
import { baseExtensions, useLanguage } from "#/lib/codemirror";
import { gitVersionsOptions } from "#/lib/queries";
import { useMediaQuery } from "#/lib/use-media-query";
import { useViewState } from "#/workspace/use-view-state";
import { rememberScroll, scrollPosition } from "#/workspace/view-state";
import { EditorMessage, EditorSkeleton, EditorToolbar } from "./editor-parts";

const COLLAPSE = { margin: 3, minSize: 4 };

/** Line breaks are all alike to the editor, so texts that differ only in them look identical. */
const normalize = (text: string) => text.replace(/\r\n?/g, "\n");

/** Read-only diff of one file: unified on narrow screens, side by side on wide ones. */
export default function DiffViewer({
    tabId,
    projectId,
    path,
    staged,
    origPath,
    onOpenFile,
}: {
    tabId: string;
    projectId: string;
    path: string;
    staged: boolean;
    /** A staged rename's old path. */
    origPath?: string;
    onOpenFile: () => void;
}) {
    const { data, error, isPending, refetch } = useQuery(gitVersionsOptions(projectId, path, staged, origPath));
    const language = useLanguage(path);
    const wide = useMediaQuery("(min-width: 1024px)");
    const host = useRef<HTMLDivElement>(null);
    const viewState = useViewState(tabId);
    // where the reader is, and in which layout: a position means nothing in the other one
    const reading = useRef({ layout: viewState.initial.layout, position: scrollPosition(viewState.initial) });

    const original = data?.original;
    const modified = data?.modified;
    const same = original !== undefined && modified !== undefined && normalize(original) === normalize(modified);

    // whether the diff itself is on screen, rather than a skeleton or a message in its place
    const shown = !isPending && !error && !same;

    useEffect(() => {
        const parent = host.current;
        if (!shown || !parent || language === null || original === undefined || modified === undefined) return;
        const extensions = [
            baseExtensions,
            language,
            EditorView.lineWrapping,
            EditorState.readOnly.of(true),
            EditorView.editable.of(false),
        ];
        let scroller: HTMLElement;
        let destroy: () => void;
        if (wide) {
            const merge = new MergeView({
                a: { doc: original, extensions: [extensions, label(`Old contents of ${path}`)] },
                b: { doc: modified, extensions: [extensions, label(`New contents of ${path}`)] },
                parent,
                collapseUnchanged: COLLAPSE,
            });
            scroller = merge.dom;
            destroy = () => merge.destroy();
        } else {
            const unified = new EditorView({
                doc: modified,
                extensions: [
                    extensions,
                    label(`Changes to ${path}`),
                    unifiedMergeView({ original, mergeControls: false, collapseUnchanged: COLLAPSE }),
                ],
                parent,
            });
            scroller = unified.scrollDOM;
            destroy = () => unified.destroy();
        }
        // a refreshed or reopened diff stays where the reader was
        const layout = wide ? "split" : "unified";
        const start = reading.current.layout === layout ? reading.current.position : undefined;
        const forget = rememberScroll(scroller, start, (position) => {
            reading.current = { layout, position };
            viewState.save({ ...position, layout });
        });
        return () => {
            forget();
            destroy();
        };
    }, [original, modified, shown, language, wide, path]);

    return (
        <>
            <EditorToolbar path={path} detail={staged ? "HEAD ↔ Index" : "Index ↔ Working tree"}>
                {data && !data.deleted && (
                    <Button type="button" variant="outline" size="sm" onClick={onOpenFile}>
                        <FilePen aria-hidden="true" />
                        Open file
                    </Button>
                )}
            </EditorToolbar>
            {isPending ? (
                <EditorSkeleton label={`Loading changes to ${path}`} />
            ) : error ? (
                <EditorMessage error={error.message} onRetry={() => refetch()} />
            ) : same ? (
                <EditorMessage
                    text={original === modified ? "No content changes to show." : "Only the line endings differ."}
                />
            ) : (
                <div ref={host} className="min-h-0 flex-1 [&_.cm-mergeView]:h-full" />
            )}
        </>
    );
}

const label = (text: string) => EditorView.contentAttributes.of({ "aria-label": text, tabindex: "0" });
