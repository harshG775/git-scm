import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { queryClient } from "./lib/query-client";
import { ErrorFallback } from "./components/error-boundary";

export function getRouter() {
    const router = createTanStackRouter({
        routeTree,
        context: { queryClient },
        // Not inside a project: each tab switch rewrites the URL, and restoring scroll positions then
        // would stop a phone's slide to the editor half-way. The workspace never scrolls the window.
        scrollRestoration: ({ location }) => !location.pathname.startsWith("/projects/"),
        defaultPreload: "intent",
        defaultPreloadStaleTime: 0,
        defaultErrorComponent: ({ error, reset }) => (
            <ErrorFallback error={error instanceof Error ? error : new Error(String(error))} reset={reset} />
        ),
    });

    return router;
}

declare module "@tanstack/react-router" {
    interface Register {
        router: ReturnType<typeof getRouter>;
    }
}
