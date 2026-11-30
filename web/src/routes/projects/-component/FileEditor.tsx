import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from "@codemirror/commands";
import { bracketMatching, indentOnInput, indentUnit } from "@codemirror/language";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap } from "@codemirror/view";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Redo2, Save, Search, Undo2, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import type { FileContent } from "#/lib/api";
import { baseExtensions, fromDisk, indentUnitOf, lineSeparatorOf, replaceDoc, useLanguage } from "#/lib/codemirror";
import { editFile, keepMine, reloadFile, saveFile } from "#/lib/file-edits";
import { checkFile } from "#/lib/live";
import { notify } from "#/lib/notify";
import { fileOptions } from "#/lib/queries";
import { useWs } from "#/workspace/context";
import { getWorkspaceStore } from "#/workspace/store";
import { useViewState } from "#/workspace/use-view-state";
import { rememberScroll, scrollPosition } from "#/workspace/view-state";
import { EditorMessage, EditorSkeleton, EditorToolbar } from "./editor-parts";

/** Editor for one project file. Unsaved text lives in the tab store, so it survives tab switches. */
export default function FileEditor({ tabId, projectId, path }: { tabId: string; projectId: string; path: string }) {
    const { data, error, isPending, refetch } = useQuery(fileOptions(projectId, path));
    const dirty = useWs((s) => s.drafts[path] !== undefined);

    // unsaved text is shown even if the file can no longer be read
    if (!dirty) {
        if (isPending) return <EditorSkeleton label={`Loading ${path}`} />;
        // binary, too large, deleted... git's and the server's own message
        if (error) return <EditorMessage error={error.message} onRetry={() => refetch()} />;
    }
    return <CodeEditor tabId={tabId} projectId={projectId} path={path} saved={data} dirty={dirty} />;
}

function CodeEditor({
    tabId,
    projectId,
    path,
    saved,
    dirty,
}: {
    tabId: string;
    projectId: string;
    path: string;
    /** What is on disk, as last read; missing only while dirty and unreadable. */
    saved: FileContent | undefined;
    dirty: boolean;
}) {
    const queryClient = useQueryClient();
    const changedOnDisk = useWs((s) => s.drafts[path]?.changedOnDisk === true);
    const [busy, setBusy] = useState(false);
    const viewState = useViewState(tabId);
    const host = useRef<HTMLDivElement>(null);
    const view = useRef<EditorView | null>(null);
    const language = useLanguage(path);
    const [languageSlot] = useState(() => new Compartment());
    const [readOnlySlot] = useState(() => new Compartment());
    const readOnly = saved?.lossy === true;

    // kept in a ref so that creating a state never uses values from an earlier render
    const latest = useRef({ language, readOnly });
    latest.current = { language, readOnly };

    const readOnlyExtension = (value: boolean) => [EditorState.readOnly.of(value), EditorView.editable.of(!value)];

    const createState = (text: string) =>
        EditorState.create({
            doc: text,
            extensions: [
                EditorState.lineSeparator.of(lineSeparatorOf(text)),
                indentUnit.of(indentUnitOf(text)),
                baseExtensions,
                highlightActiveLine(),
                highlightActiveLineGutter(),
                history(),
                indentOnInput(),
                bracketMatching(),
                search({ top: true }),
                keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
                EditorView.contentAttributes.of({ "aria-label": `Contents of ${path}` }),
                languageSlot.of(latest.current.language ?? []),
                readOnlySlot.of(readOnlyExtension(latest.current.readOnly)),
                EditorView.updateListener.of((update) => {
                    if (!update.docChanged || update.transactions.every((tr) => tr.annotation(fromDisk))) return;
                    editFile(queryClient, projectId, path, update.state.sliceDoc());
                }),
            ],
        });

    // The view lives as long as this component, which is keyed by file.
    useEffect(() => {
        const created = new EditorView({
            state: createState(getWorkspaceStore(projectId).getState().drafts[path]?.buffer ?? saved?.text ?? ""),
            parent: host.current!,
        });
        view.current = created;
        const start = scrollPosition(viewState.initial);
        const forget = rememberScroll(created.scrollDOM, start, (position) => viewState.save({ ...position }));
        // the cached text may be from before the tab was last closed or hidden
        void checkFile(queryClient, projectId, path);
        return () => {
            forget();
            view.current = null;
            created.destroy();
        };
    }, []);

    // show the disk version whenever there is nothing unsaved to protect
    useEffect(() => {
        const current = view.current;
        if (!current || dirty || !saved || current.state.sliceDoc() === saved.text) return;
        if (current.state.lineBreak === lineSeparatorOf(saved.text)) replaceDoc(current, saved.text);
        else current.setState(createState(saved.text)); // line endings changed
    }, [saved, dirty]);

    useEffect(() => {
        view.current?.dispatch({ effects: languageSlot.reconfigure(language ?? []) });
    }, [language]);

    useEffect(() => {
        view.current?.dispatch({ effects: readOnlySlot.reconfigure(readOnlyExtension(readOnly)) });
    }, [readOnly]);

    const act = async (action: typeof saveFile, failure: string) => {
        setBusy(true);
        try {
            await action(queryClient, projectId, path);
        } catch (error) {
            notify({ type: "error", title: failure, description: (error as Error).message, timeout: 8000 });
        } finally {
            setBusy(false);
        }
    };
    const save = () => act(saveFile, `Couldn't save ${path}`);

    // Ctrl/Cmd+S anywhere, so the browser's "save page" dialog never opens over an editor
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "s") return;
            e.preventDefault();
            void save();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [projectId, path]);

    const command = (run: (target: EditorView) => boolean) => () => {
        if (view.current) run(view.current);
    };

    return (
        <>
            <EditorToolbar path={path}>
                {!readOnly && (
                    <>
                        <ToolButton label="Undo" icon={Undo2} onClick={command(undo)} />
                        <ToolButton label="Redo" icon={Redo2} onClick={command(redo)} />
                    </>
                )}
                <ToolButton label="Find" icon={Search} onClick={command(openSearchPanel)} />
                {!readOnly && (
                    <Button
                        type="button"
                        size="sm"
                        title="Save (Ctrl+S)"
                        disabled={!dirty || changedOnDisk || busy}
                        onClick={save}
                    >
                        <Save aria-hidden="true" />
                        Save
                    </Button>
                )}
            </EditorToolbar>
            {changedOnDisk && (
                <div
                    role="alert"
                    className="flex flex-wrap items-center gap-2 border-b bg-warning/15 px-3 py-2 text-xs"
                >
                    <p className="min-w-40 flex-1">This file changed on disk while you had unsaved edits.</p>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        title="Discard your edits and show the file on disk"
                        onClick={() => act(reloadFile, `Couldn't reload ${path}`)}
                    >
                        Reload
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        title="Keep your edits; saving will overwrite the file on disk"
                        onClick={() => act(keepMine, `Couldn't keep your edits to ${path}`)}
                    >
                        Keep mine
                    </Button>
                </div>
            )}
            {readOnly && (
                <p role="status" className="border-b bg-muted px-3 py-2 text-xs text-muted-foreground">
                    Read-only: this file is not valid UTF-8, so saving it here would damage it.
                </p>
            )}
            <div ref={host} className="min-h-0 flex-1" />
        </>
    );
}

function ToolButton({ label, icon: Icon, onClick }: { label: string; icon: LucideIcon; onClick: () => void }) {
    return (
        <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={label}
            title={label}
            // keep focus in the editor, so a phone's keyboard stays open
            onPointerDown={(e) => e.preventDefault()}
            onClick={onClick}
        >
            <Icon aria-hidden="true" />
        </Button>
    );
}
