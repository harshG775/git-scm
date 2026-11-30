// What a pane leaves in its tab: the mechanics, without React. See use-view-state.ts.
import type { ViewState } from "./store";

export const SAVE_DELAY = 300;
/** A position counts as restored once it has held for this many frames. */
const SETTLED_FRAMES = 10;
/** How long to wait for content that is tall enough, e.g. still loading. */
const GIVE_UP = 3000;

/** Collects patches and writes them once none has come for a while, or on `flush`. */
export function debouncedPatch(write: (patch: ViewState) => void) {
    let pending: ViewState | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
        clearTimeout(timer);
        const patch = pending;
        pending = undefined;
        if (patch) write(patch);
    };
    return {
        save: (patch: ViewState) => {
            pending = { ...pending, ...patch };
            clearTimeout(timer);
            timer = setTimeout(flush, SAVE_DELAY);
        },
        flush,
    };
}

export interface ScrollPosition {
    scrollTop: number;
    scrollLeft: number;
}

/** The scroll position in stored view state; `undefined` if there is none. */
export function scrollPosition({ scrollTop, scrollLeft }: ViewState): ScrollPosition | undefined {
    if (typeof scrollTop !== "number") return undefined;
    return { scrollTop, scrollLeft: typeof scrollLeft === "number" ? scrollLeft : 0 };
}

/**
 * Puts `element` back at `start`, then reports where it is scrolled to. Content that is still
 * loading or being measured can push the position around, so it is reapplied until it holds; until
 * then nothing is reported, unless the user takes over. Returns how to stop.
 */
export function rememberScroll(
    element: HTMLElement,
    start: ScrollPosition | undefined,
    report: (position: ScrollPosition) => void,
) {
    let restoring = start !== undefined && (start.scrollTop > 0 || start.scrollLeft > 0);
    let frame = 0;
    let held = 0;
    const began = Date.now();

    const restore = () => {
        if (!restoring || !start) return;
        const there =
            Math.abs(element.scrollTop - start.scrollTop) < 1 && Math.abs(element.scrollLeft - start.scrollLeft) < 1;
        held = there ? held + 1 : 0;
        if (held >= SETTLED_FRAMES || Date.now() - began > GIVE_UP) {
            restoring = false;
            return;
        }
        if (!there) {
            element.scrollTop = start.scrollTop;
            element.scrollLeft = start.scrollLeft;
        }
        frame = requestAnimationFrame(restore);
    };

    const onScroll = () => {
        // a hidden element reads as scrolled to the top
        if (restoring || element.clientHeight === 0) return;
        report({ scrollTop: element.scrollTop, scrollLeft: element.scrollLeft });
    };
    const takeOver = () => {
        restoring = false;
    };
    const INPUT = ["pointerdown", "touchstart", "wheel", "keydown"] as const;

    element.addEventListener("scroll", onScroll, { passive: true });
    INPUT.forEach((type) => element.addEventListener(type, takeOver, { passive: true }));
    restore();

    return () => {
        restoring = false;
        cancelAnimationFrame(frame);
        element.removeEventListener("scroll", onScroll);
        INPUT.forEach((type) => element.removeEventListener(type, takeOver));
    };
}
