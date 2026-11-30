import { useCallback, useEffect, useRef, useState } from "react";
import { useWorkspaceStore } from "./context";
import { debouncedPatch, rememberScroll, scrollPosition } from "./view-state";

/**
 * A tab's view state: `initial` is what was there when the pane mounted, and `save` adds to it. Writes
 * are debounced, and flushed when the pane goes away or the page is hidden or left.
 */
export function useViewState(tabId: string) {
    const store = useWorkspaceStore();
    const [initial] = useState(() => store.getState().viewState[tabId] ?? {});
    const [writer] = useState(() => debouncedPatch((patch) => store.getState().setViewState(tabId, patch)));

    useEffect(() => {
        // capturing, so this runs before the server storage sends what is waiting
        document.addEventListener("visibilitychange", writer.flush, true);
        window.addEventListener("pagehide", writer.flush, true);
        return () => {
            document.removeEventListener("visibilitychange", writer.flush, true);
            window.removeEventListener("pagehide", writer.flush, true);
            writer.flush();
        };
    }, [writer]);

    return { initial, save: writer.save };
}

/** A ref for a pane's scrolling element, whose position is kept in the tab. */
export function useScrollRef({ initial, save }: ReturnType<typeof useViewState>) {
    const position = useRef(scrollPosition(initial));
    return useCallback(
        (element: HTMLElement | null) => {
            if (!element) return;
            return rememberScroll(element, position.current, (next) => {
                position.current = next;
                save({ ...next });
            });
        },
        [save],
    );
}
