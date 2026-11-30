// Keeps the URL and the active tab saying the same thing. No React: see use-route-sync.ts.
import type { RouterHistory } from "@tanstack/react-router";
import { fromPath, isInProject, toPath } from "./paths";
import type { WorkspaceStore } from "./store";

/**
 * Connects a project's tabs to the address bar:
 * - at first the URL wins: the tab it names is opened and kept, next to the stored ones;
 * - from then on a change of tab rewrites the URL in place, adding no history entry;
 * - a change of URL (a link, back, forward) opens or activates the tab it names;
 * - a URL that names nothing is reported through `onNotFound`, and left as it is.
 */
export function connectRoute(
    projectId: string,
    history: RouterHistory,
    store: WorkspaceStore,
    onNotFound: (notFound: boolean) => void,
) {
    const inProject = () => isInProject(projectId, history.location.pathname);
    // the raw pathname: the router's own parsed location is already decoded
    const here = () => fromPath(projectId, history.location.pathname);
    let writing = false;

    /** Makes the URL name the active tab. */
    const showActiveTab = () => {
        // once the user has left the project, its tabs no longer own the address bar
        if (!inProject()) return;
        const { activeId } = store.getState();
        const location = here();
        const named =
            location.kind === "editor" ? location.input.resource : location.kind === "bare" ? null : undefined;
        // compared by tab, not by text: another spelling of the same URL is left alone
        if (named !== activeId) {
            writing = true;
            // replacing within the project leaves nothing behind, so navigation blockers are not asked
            history.replace(toPath(projectId, { resource: activeId ?? "" }), undefined, { ignoreBlocker: true });
            writing = false;
        }
        onNotFound(false);
    };

    const followUrl = (first: boolean) => {
        if (!inProject()) return;
        const location = here();
        if (location.kind === "bare") return showActiveTab();
        onNotFound(location.kind === "unknown");
        if (location.kind === "unknown") return;
        const { tabs, activeId, activate, openEditor } = store.getState();
        const { resource } = location.input;
        if (!first && resource === activeId) return;
        if (!first && tabs.some((t) => t.id === resource)) activate(resource);
        else openEditor(location.input, { preview: false });
    };

    const stopStore = store.subscribe((state, previous) => {
        // `mru` is new on every activation, even of the tab that is already active
        if (state.activeId !== previous.activeId || state.mru !== previous.mru) showActiveTab();
    });
    const stopHistory = history.subscribe(() => {
        if (!writing) followUrl(false);
    });
    followUrl(true);

    return {
        showActiveTab,
        disconnect: () => {
            stopStore();
            stopHistory();
        },
    };
}
