import { Ellipsis, FileCode, FileText, Lock, Pin, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "#/lib/utils";
import { Button, buttonVariants } from "#/components/ui/button";
import { NativeDialog } from "#/components/ui/native-dialog";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { useWs } from "#/workspace/context";
import { parseResource, type Tab } from "#/workspace/model";
import { editorRegistry } from "#/workspace/registry";

const tabIcon = (tab: Tab) => {
    if (tab.type !== "file") return editorRegistry[tab.type].icon;
    return /\.(tsx?|jsx?|css|json|go)$/.test(tab.title) ? FileCode : FileText;
};

/** Shown after a diff's name, to tell its two kinds apart. */
function tabSuffix(tab: Tab) {
    const resource = parseResource(tab.resource);
    if (resource?.type !== "diff") return undefined;
    return resource.staged ? "(Staged)" : "(Changes)";
}

export function TabStrip() {
    const tabs = useWs((s) => s.tabs);
    const activeId = useWs((s) => s.activeId);
    const openEditor = useWs((s) => s.openEditor);
    const activate = useWs((s) => s.activate);
    const closeEditor = useWs((s) => s.closeEditor);
    const closeOthers = useWs((s) => s.closeOthers);
    const closeAll = useWs((s) => s.closeAll);
    const pin = useWs((s) => s.pin);
    const unpin = useWs((s) => s.unpin);
    const strip = useRef<HTMLDivElement>(null);
    const active = tabs.find((t) => t.id === activeId);

    // Keep the active tab visible when it changes or the list grows. Only the strip is scrolled:
    // scrollIntoView also scrolls every ancestor, and on a phone that includes the panel slider,
    // which then fights the slide to the editor and stops half-way between the two panels.
    useEffect(() => {
        const bar = strip.current;
        const tab = bar?.querySelector('[aria-selected="true"]');
        if (!bar || !tab) return;
        const barBox = bar.getBoundingClientRect();
        const tabBox = tab.getBoundingClientRect();
        if (tabBox.left < barBox.left) bar.scrollLeft += tabBox.left - barBox.left;
        else if (tabBox.right > barBox.right) bar.scrollLeft += tabBox.right - barBox.right;
    }, [activeId, tabs.length]);

    // a close waiting for the user to confirm that unsaved edits can be thrown away
    const [pending, setPending] = useState<{ names: string; close: () => void } | null>(null);

    /** Runs `close`, which closes `closing`; asks first if that would lose unsaved edits. */
    const confirmClose = (closing: Tab[], close: () => void) => {
        const names = closing.filter((t) => t.dirty).map((t) => t.title);
        if (names.length === 0) close();
        else setPending({ names: names.join(", "), close });
    };
    const closeEach = (closing: Tab[]) => confirmClose(closing, () => closing.forEach((t) => closeEditor(t.id)));
    // the bulk commands leave pinned tabs alone
    const unpinned = tabs.filter((t) => !t.pinned);
    const idx = active ? tabs.indexOf(active) : -1;

    return (
        <>
            <div ref={strip} role="tablist" className="flex min-w-0 flex-1 overflow-x-auto scrollbar-none">
                {tabs.map((tab) => {
                    const isActive = tab.id === activeId;
                    const Icon = tabIcon(tab);
                    const suffix = tabSuffix(tab);
                    return (
                        <div
                            key={tab.id}
                            role="tab"
                            aria-selected={isActive}
                            onAuxClick={(e) => e.button === 1 && !tab.pinned && closeEach([tab])}
                            className={cn(
                                "flex h-full shrink-0 items-center gap-1.5 border-b-2 border-r border-r-border pl-3",
                                isActive
                                    ? "border-b-sidebar-primary bg-background text-foreground"
                                    : "border-b-transparent text-muted-foreground",
                            )}
                        >
                            <button
                                type="button"
                                className={cn("flex h-full items-center gap-1.5", tab.preview && "italic")}
                                onClick={() => activate(tab.id)}
                                // keeps a preview tab
                                onDoubleClick={() => openEditor(tab, { preview: false })}
                            >
                                <Icon className="size-3.5 shrink-0" />
                                <span>{tab.title}</span>
                                {suffix && <span className="text-muted-foreground">{suffix}</span>}
                                {tab.readOnly && <Lock aria-label="Read-only" className="size-3 shrink-0" />}
                                {tab.dirty && tab.pinned && (
                                    <span aria-label="Unsaved" className="size-2 shrink-0 rounded-full bg-current" />
                                )}
                            </button>
                            {tab.pinned ? (
                                <button
                                    type="button"
                                    aria-label={`Unpin ${tab.title}`}
                                    onClick={() => unpin(tab.id)}
                                    className="flex size-8 items-center justify-center rounded-md active:bg-sidebar-accent [&_svg]:size-3.5"
                                >
                                    <Pin className="fill-current" />
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    aria-label={`Close ${tab.title}${tab.dirty ? " (unsaved)" : ""}`}
                                    onClick={() => closeEach([tab])}
                                    className="flex size-8 items-center justify-center rounded-md active:bg-sidebar-accent [&_svg]:size-3.5"
                                >
                                    {tab.dirty ? <span className="size-2 rounded-full bg-current" /> : <X />}
                                </button>
                            )}
                        </div>
                    );
                })}
            </div>

            <NativeDialog
                open={pending !== null}
                onOpenChange={(open) => !open && setPending(null)}
                title="Discard unsaved changes?"
                description={`Your edits to ${pending?.names ?? ""} will be lost.`}
            >
                <div className="flex justify-end gap-2 px-5 py-4 font-sans">
                    <Button type="button" variant="outline" onClick={() => setPending(null)}>
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        onClick={() => {
                            pending?.close();
                            setPending(null);
                        }}
                    >
                        Discard
                    </Button>
                </div>
            </NativeDialog>

            <DropdownMenu>
                <DropdownMenuTrigger
                    type="button"
                    aria-label="Tab actions"
                    className={cn(
                        buttonVariants({ variant: "ghost", size: "icon" }),
                        "h-full w-10 shrink-0 rounded-none border-l border-border text-muted-foreground data-popup-open:bg-sidebar-accent",
                    )}
                >
                    <Ellipsis />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-56">
                    <DropdownMenuItem disabled={!active} onClick={() => active && closeEach([active])}>
                        Close
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        disabled={!active}
                        onClick={() =>
                            active &&
                            confirmClose(
                                unpinned.filter((t) => t.id !== active.id),
                                () => closeOthers(active.id),
                            )
                        }
                    >
                        Close Others
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        disabled={idx < 0 || idx === tabs.length - 1}
                        onClick={() => closeEach(tabs.slice(idx + 1).filter((t) => !t.pinned))}
                    >
                        Close to the Right
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        disabled={tabs.length === 0}
                        onClick={() => closeEach(unpinned.filter((t) => !t.dirty))}
                    >
                        Close Saved
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={tabs.length === 0} onClick={() => confirmClose(unpinned, closeAll)}>
                        Close All
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                        disabled={!active}
                        onClick={() => active && (active.pinned ? unpin(active.id) : pin(active.id))}
                    >
                        {active?.pinned ? "Unpin Tab" : "Pin Tab"}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        disabled={!active}
                        onClick={() => active && navigator.clipboard?.writeText(active.title)}
                    >
                        Copy Name
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
        </>
    );
}
