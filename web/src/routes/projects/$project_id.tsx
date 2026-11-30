import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useBlocker, useRouter } from "@tanstack/react-router";
import {
    ChevronsUpDown,
    FileDiff,
    Folder,
    GitBranch,
    PanelLeftOpen,
    PanelLeftClose,
    type LucideIcon,
} from "lucide-react";
import { Activity, useCallback, useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ErrorBoundary } from "#/components/error-boundary";
import { NotificationCenter } from "#/components/NotificationCenter";
import { Button } from "#/components/ui/button";
import { NativeDialog } from "#/components/ui/native-dialog";
import { Skeleton } from "#/components/ui/skeleton";
import { PanelResizer } from "#/components/shell/PanelResizer";
import { usePanelSnap } from "#/contexts/PanelSnapContext";
import { useLiveUpdates } from "#/lib/live";
import { gitBranchesOptions, gitStatusOptions, projectsOptions } from "#/lib/queries";
import { SIDEBAR_WIDTH, useLayout, type SidebarView } from "#/stores/layout";
import { useWorkspace } from "#/stores/workspace";
import { cn } from "#/lib/utils";
import { useHydrated, useWs, WorkspaceProvider } from "#/workspace/context";
import { diffInput, fileInput, graphInput, pathOf, settingsInput, type EditorInput } from "#/workspace/model";
import { fromPath, isInProject } from "#/workspace/paths";
import { getWorkspaceStore } from "#/workspace/store";
import { BranchesTab } from "./-component/tabs/BranchesTab";
import { ChangesTab } from "./-component/tabs/ChangesTab";
import { FilesTab } from "./-component/tabs/FilesTab";
import { RoutedEditor } from "./-component/RoutedEditor";
import { RepoMenu } from "./-component/RepoMenu";
import { SyncStatusButton, useSyncStatus } from "./-component/sync";
import { TabStrip } from "./-component/TabStrip";
import { WorkspaceSkeleton } from "./-component/WorkspaceSkeleton";

export const Route = createFileRoute("/projects/$project_id")({
    component: RouteComponent,
});

const NAV_ITEMS: { id: SidebarView; label: string; icon: LucideIcon }[] = [
    { id: "files", label: "Files", icon: Folder },
    { id: "changes", label: "Changes", icon: FileDiff },
    { id: "branches", label: "Branches", icon: GitBranch },
];

/** project name / current branch, both from the API; tapping either opens the repository sheet */
function RepoCrumb({
    projectId,
    onOpenBranches,
    onOpenSettings,
}: {
    projectId: string;
    onOpenBranches: () => void;
    onOpenSettings: () => void;
}) {
    const { data: projects } = useQuery(projectsOptions);
    const { data: branches } = useQuery(gitBranchesOptions(projectId));
    const [menuOpen, setMenuOpen] = useState(false);
    const project = projects?.find((item) => item.id === projectId);
    const name = project?.name;

    return (
        <div className="flex h-10 min-w-0 items-center gap-1 text-xs">
            <button
                type="button"
                aria-label="Repository menu"
                className="flex min-w-0 items-center gap-1.5 font-mono font-semibold text-sidebar-foreground"
                onClick={() => setMenuOpen(true)}
            >
                <ChevronsUpDown className="size-4 shrink-0" />
                {name ? <span className="truncate">{name}</span> : <Skeleton className="h-4 w-24" />}
            </button>
            {branches?.isRepo && (
                <>
                    <span className="shrink-0 text-muted-foreground">/</span>
                    <button
                        type="button"
                        aria-label={branches.detached ? "Detached HEAD" : "Switch branch"}
                        className="flex min-w-0 items-center gap-1.5 font-mono text-sidebar-foreground"
                        onClick={() => setMenuOpen(true)}
                    >
                        <GitBranch className="size-4 shrink-0 text-muted-foreground" />
                        <span className={cn("truncate", branches.detached && "italic")}>{branches.head}</span>
                    </button>
                </>
            )}
            <RepoMenu
                projectId={projectId}
                projectName={project?.name}
                projectPath={project?.path}
                head={branches?.isRepo ? branches.head : undefined}
                detached={branches?.detached}
                isRepo={branches?.isRepo}
                open={menuOpen}
                onOpenChange={setMenuOpen}
                onSwitchBranch={onOpenBranches}
                onOpenSettings={onOpenSettings}
            />
        </div>
    );
}

/** Green while the server's event stream is connected, i.e. outside edits show up on their own. */
function LiveDot({ live }: { live: boolean }) {
    return (
        <span
            role="status"
            aria-label={live ? "Live updates on" : "Live updates off, reconnecting"}
            title={live ? "Live updates on" : "Reconnecting…"}
            className={cn(
                "mx-2 size-2 shrink-0 rounded-full transition-colors",
                live ? "bg-success" : "animate-pulse bg-muted-foreground/50",
            )}
        />
    );
}

function RouteComponent() {
    const { project_id } = Route.useParams();
    // keyed: switching project remounts the workspace, so no searches or folders leak across
    return (
        <WorkspaceProvider key={project_id} projectId={project_id}>
            <HydratedWorkspace project_id={project_id} />
        </WorkspaceProvider>
    );
}

/** The workspace, once its tabs are here: everything in it, the URL sync included, starts from them. */
function HydratedWorkspace({ project_id }: { project_id: string }) {
    return useHydrated() ? <Workspace project_id={project_id} /> : <WorkspaceSkeleton />;
}

/** Asks before leaving the project, or the page, while any of its files has unsaved edits. */
function useLeaveGuard(projectId: string) {
    const hasUnsaved = useCallback(
        () => Object.keys(getWorkspaceStore(projectId).getState().drafts).length > 0,
        [projectId],
    );
    const leavesUnsaved = useCallback(
        // moving between tabs changes the URL but keeps the project, and its unsaved edits
        ({ next }: { next: { pathname: string } }) => hasUnsaved() && !isInProject(projectId, next.pathname),
        [hasUnsaved, projectId],
    );
    return useBlocker({ shouldBlockFn: leavesUnsaved, enableBeforeUnload: hasUnsaved, withResolver: true });
}

/**
 * Remembers which of a phone's two panes is on screen, and goes back to it on the next visit, unless
 * the URL asks for a different tab than the one left active: then the workspace is shown.
 */
function useRememberedPane(projectId: string) {
    const { activePanel, snapTo } = usePanelSnap();
    const { history } = useRouter();
    const [remembered] = useState(() => {
        const asked = fromPath(projectId, history.location.pathname);
        const isLink =
            asked.kind === "unknown" ||
            (asked.kind === "editor" && asked.input.resource !== getWorkspaceStore(projectId).getState().activeId);
        return isLink ? "workspace" : useLayout.getState().mobilePane;
    });
    useEffect(() => snapTo(remembered === "sidebar" ? "sidebar" : "editor"), [snapTo, remembered]);
    useEffect(
        () => useLayout.getState().update({ mobilePane: activePanel === "sidebar" ? "sidebar" : "workspace" }),
        [activePanel],
    );
}

function Workspace({ project_id }: { project_id: string }) {
    const { containerRef, onScroll, snapTo } = usePanelSnap();
    useRememberedPane(project_id);
    // expanded dirs belong to one project; switching resets them. Live updates refresh the tree on outside edits.
    const enterProject = useWorkspace((s) => s.enterProject);
    useEffect(() => enterProject(project_id), [enterProject, project_id]);
    const live = useLiveUpdates(project_id);
    const syncStatus = useSyncStatus(project_id);
    // files with changes, for the badge on the Changes tab; a file both staged and edited counts once
    const { data: gitStatus } = useQuery(gitStatusOptions(project_id));
    const changedFiles = new Set(
        [...(gitStatus?.staged ?? []), ...(gitStatus?.changes ?? []), ...(gitStatus?.conflicts ?? [])].map(
            (c) => c.path,
        ),
    ).size;
    const counts: Partial<Record<SidebarView, number>> = { changes: changedFiles || undefined };
    const sidebarView = useLayout((s) => s.sidebarView);
    const sidebarOpen = useLayout((s) => s.sidebarOpen);
    const sidebarWidth = useLayout((s) => s.sidebarWidth);
    const updateLayout = useLayout((s) => s.update);
    const setSidebarView = (view: SidebarView) => updateLayout({ sidebarView: view });
    const setSidebarOpen = (open: boolean) => updateLayout({ sidebarOpen: open });
    // Ctrl/Cmd+B toggles the sidebar on wide screens, like VS Code
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "b") return;
            if (!window.matchMedia("(min-width: 768px)").matches) return;
            e.preventDefault();
            const { sidebarOpen, update } = useLayout.getState();
            update({ sidebarOpen: !sidebarOpen });
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);
    // sidebar panels stay mounted so their state survives switching; the inactive ones are hidden
    const mode = (view: SidebarView) => (view === sidebarView ? "visible" : "hidden");

    const activeId = useWs((s) => s.activeId);
    const activePath = activeId === null ? undefined : pathOf(activeId);
    const openEditor = useWs((s) => s.openEditor);
    // open (or switch to) a tab. On a phone the editor is a separate panel, so slide to it first
    const show = (input: EditorInput, options: { preview: boolean; pinned?: boolean }) => {
        snapTo("editor");
        requestAnimationFrame(() => openEditor(input, options));
    };
    // VS Code preview tabs: a tap opens an italic preview that the next tap replaces; a double-tap
    // (or opening an already-open preview again with `pin`) keeps it.
    const openFile = (path: string, pin = false) => show(fileInput(path), { preview: !pin });
    const openDiff = ({ path, origPath, staged }: { path: string; origPath?: string; staged: boolean }, pin = false) =>
        show(diffInput(path, staged, origPath), { preview: !pin });
    const openGraph = () => show(graphInput(), { preview: false, pinned: true });
    const openSettings = () => show(settingsInput(), { preview: false });

    const leaving = useLeaveGuard(project_id);
    const unsavedPaths = useWs(useShallow((s) => Object.keys(s.drafts)));
    const discardDrafts = useWs((s) => s.discardDrafts);

    return (
        <div
            aria-label="Workspace"
            ref={containerRef}
            onScroll={onScroll}
            style={{ "--sidebar-w": `${sidebarWidth}px` } as React.CSSProperties}
            className="flex h-dvh overflow-x-auto overscroll-x-contain bg-background text-foreground scrollbar-none snap-x snap-mandatory md:snap-none md:overflow-x-hidden"
        >
            <div
                aria-label="Primary sidebar"
                data-snap-panel="sidebar"
                className={cn(
                    "flex flex-col w-full min-w-sm shrink-0 snap-center snap-always bg-sidebar text-sidebar-foreground md:w-(--sidebar-w) md:min-w-0",
                    !sidebarOpen && "md:hidden",
                )}
            >
                <header className="flex h-10 items-center justify-between gap-2 border-b border-sidebar-border px-2 text-xs">
                    <RepoCrumb
                        projectId={project_id}
                        onOpenBranches={() => setSidebarView("branches")}
                        onOpenSettings={openSettings}
                    />
                    <div className="ml-auto flex items-center">
                        <LiveDot live={live} />
                        <SyncStatusButton status={syncStatus} onClick={() => setSidebarView("changes")} />
                        <NotificationCenter />
                        <Button
                            type="button"
                            aria-label="Collapse sidebar"
                            title="Collapse sidebar (Ctrl+B)"
                            variant="ghost"
                            size="icon"
                            onClick={() => {
                                // wide: hide the panel; phone: slide over to the editor
                                if (window.matchMedia("(min-width: 768px)").matches) setSidebarOpen(false);
                                else snapTo("editor");
                            }}
                        >
                            <PanelLeftClose className="size-4" />
                        </Button>
                    </div>
                </header>
                {/* loading */}
                <section
                    aria-label={sidebarView}
                    data-project={project_id}
                    className="flex-1 min-h-0 overflow-y-auto flex flex-col"
                >
                    <ErrorBoundary resetKeys={[project_id]} title="The sidebar failed to load">
                        <Activity mode={mode("files")}>
                            <FilesTab projectId={project_id} activePath={activePath} onOpenFile={openFile} />
                        </Activity>
                        <Activity mode={mode("changes")}>
                            <ChangesTab
                                projectId={project_id}
                                activePath={activePath}
                                onOpenFile={openFile}
                                onOpenDiff={openDiff}
                                onOpenGraph={openGraph}
                            />
                        </Activity>
                        <Activity mode={mode("branches")}>
                            <BranchesTab projectId={project_id} onOpenGraph={openGraph} />
                        </Activity>
                    </ErrorBoundary>
                </section>
                <nav className="sticky bottom-0 grid grid-cols-3 border-t border-sidebar-border bg-card pb-[env(safe-area-inset-bottom)]">
                    {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                        const count = counts[id];
                        const isActive = id === sidebarView;
                        return (
                            <button
                                key={id}
                                type="button"
                                aria-current={isActive ? "page" : undefined}
                                onClick={() => setSidebarView(id)}
                                className={cn(
                                    "flex min-h-14 flex-col items-center justify-center gap-1 px-2 text-[11px] font-medium transition-colors",
                                    isActive ? "text-primary" : "text-muted-foreground",
                                )}
                            >
                                <span className="relative">
                                    <Icon className="size-6" strokeWidth={1.75} />
                                    {count !== undefined && (
                                        <span
                                            className={cn(
                                                "absolute -top-2 -right-3 flex min-w-4.5 items-center justify-center rounded-full bg-sidebar-primary px-1 text-[10px] leading-4.5 font-semibold text-sidebar-primary-foreground",
                                                !isActive && "opacity-80",
                                            )}
                                        >
                                            {count}
                                        </span>
                                    )}
                                </span>
                                {label}
                            </button>
                        );
                    })}
                </nav>
            </div>
            {sidebarOpen && (
                <PanelResizer
                    width={sidebarWidth}
                    min={SIDEBAR_WIDTH.min}
                    max={SIDEBAR_WIDTH.max}
                    onChange={(width) => updateLayout({ sidebarWidth: width })}
                    onReset={() => updateLayout({ sidebarWidth: SIDEBAR_WIDTH.default })}
                    onCollapse={() => setSidebarOpen(false)}
                />
            )}
            <section
                aria-label="Editor"
                data-snap-panel="editor"
                className="flex min-h-0 w-full shrink-0 snap-center snap-always flex-col md:w-auto md:min-w-0 md:flex-1 md:shrink"
            >
                <div className="flex items-center h-10 shrink-0 border-b border-border bg-sidebar font-mono text-xs">
                    <Button
                        type="button"
                        aria-label="Show sidebar"
                        title="Show sidebar (Ctrl+B)"
                        variant="ghost"
                        size="icon"
                        className={cn(sidebarOpen && "md:hidden")}
                        onClick={() => {
                            setSidebarOpen(true);
                            snapTo("sidebar");
                        }}
                    >
                        <PanelLeftOpen className="size-4" />
                    </Button>
                    <TabStrip />
                </div>
                <RoutedEditor projectId={project_id} />
            </section>
            <NativeDialog
                open={leaving.status === "blocked"}
                // closing the dialog any way but "Discard" stays; after "Discard" this is already settled
                onOpenChange={(open) => !open && leaving.reset?.()}
                title="Leave with unsaved changes?"
                description={`Your edits to ${unsavedPaths.join(", ")} will be lost.`}
            >
                <div className="flex justify-end gap-2 px-5 py-4">
                    <Button type="button" variant="outline" onClick={() => leaving.reset?.()}>
                        Stay
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        onClick={() => {
                            discardDrafts();
                            leaving.proceed?.();
                        }}
                    >
                        Discard and leave
                    </Button>
                </div>
            </NativeDialog>
        </div>
    );
}
