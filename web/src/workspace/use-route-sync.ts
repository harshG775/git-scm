import { useRouter } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState } from "react";
import { connectRoute } from "./route-sync";
import { getWorkspaceStore } from "./store";

/**
 * Syncs the project's tabs with the URL while mounted. `ready` is false until the URL has been read,
 * so that panes are not rendered for a tab the URL is about to replace.
 */
export function useRouteSync(projectId: string) {
    const { history } = useRouter();
    const [ready, setReady] = useState(false);
    const [notFound, setNotFound] = useState(false);
    const back = useRef(() => {});

    // before paint, so the tab the URL names is what appears first
    useLayoutEffect(() => {
        const connection = connectRoute(projectId, history, getWorkspaceStore(projectId), setNotFound);
        back.current = connection.showActiveTab;
        setReady(true);
        return connection.disconnect;
    }, [projectId, history]);

    return { ready, notFound, showActiveTab: () => back.current() };
}
