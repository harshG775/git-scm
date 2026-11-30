import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { debouncedPatch, rememberScroll, SAVE_DELAY, scrollPosition, type ScrollPosition } from "./view-state";

beforeEach(() => {
    vi.useFakeTimers();
    // one frame every 16ms
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => setTimeout(callback, 16));
    vi.stubGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

test("patches are collected and written once, after a pause", () => {
    const write = vi.fn();
    const { save } = debouncedPatch(write);
    save({ scrollTop: 1 });
    vi.advanceTimersByTime(SAVE_DELAY - 1);
    save({ scrollTop: 2, selectedSha: "abc" });
    vi.advanceTimersByTime(SAVE_DELAY - 1);
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(write.mock.calls).toEqual([[{ scrollTop: 2, selectedSha: "abc" }]]);
});

test("flush writes what is waiting, once", () => {
    const write = vi.fn();
    const { save, flush } = debouncedPatch(write);
    flush();
    save({ scrollTop: 3 });
    flush();
    flush();
    vi.advanceTimersByTime(SAVE_DELAY * 2);
    expect(write.mock.calls).toEqual([[{ scrollTop: 3 }]]);
});

test("a scroll position is read from view state only if there is one", () => {
    expect(scrollPosition({})).toBeUndefined();
    expect(scrollPosition({ scrollTop: "10" as never })).toBeUndefined();
    expect(scrollPosition({ scrollTop: 10 })).toEqual({ scrollTop: 10, scrollLeft: 0 });
    expect(scrollPosition({ scrollTop: 10, scrollLeft: 4 })).toEqual({ scrollTop: 10, scrollLeft: 4 });
});

/** A scrolling element that can only scroll as far as its content currently allows. */
class Scroller extends EventTarget {
    clientHeight = 100;
    max = 1000;
    private top = 0;
    scrollLeft = 0;
    get scrollTop() {
        return this.top;
    }
    set scrollTop(value: number) {
        this.top = Math.min(value, this.max);
        this.dispatchEvent(new Event("scroll"));
    }
}

function remember(element: Scroller, start?: ScrollPosition) {
    const reports: number[] = [];
    const stop = rememberScroll(element as unknown as HTMLElement, start, (p) => reports.push(p.scrollTop));
    return { reports, stop };
}
const at = (scrollTop: number) => ({ scrollTop, scrollLeft: 0 });

test("restores the position and then reports the user's scrolling", () => {
    const element = new Scroller();
    const { reports } = remember(element, at(500));
    expect(element.scrollTop).toBe(500);
    expect(reports).toEqual([]);
    vi.advanceTimersByTime(500);
    element.scrollTop = 200;
    expect(reports).toEqual([200]);
});

test("waits for content that is still loading, without reporting the shorter position", () => {
    const element = new Scroller();
    element.max = 0;
    const { reports } = remember(element, at(500));
    vi.advanceTimersByTime(1000);
    expect(element.scrollTop).toBe(0);
    element.max = 1000;
    vi.advanceTimersByTime(50);
    expect(element.scrollTop).toBe(500);
    expect(reports).toEqual([]);
});

test("a position pushed away while settling is put back", () => {
    const element = new Scroller();
    remember(element, at(500));
    vi.advanceTimersByTime(40);
    element.scrollTop = 480; // content above was measured
    vi.advanceTimersByTime(40);
    expect(element.scrollTop).toBe(500);
});

test("the user taking over ends the restoring", () => {
    const element = new Scroller();
    element.max = 100;
    const { reports } = remember(element, at(500));
    element.dispatchEvent(new Event("wheel"));
    element.scrollTop = 50;
    element.max = 1000;
    vi.advanceTimersByTime(500);
    expect(element.scrollTop).toBe(50);
    expect(reports).toEqual([50]);
});

test("gives up on a position the content never reaches", () => {
    const element = new Scroller();
    element.max = 100;
    const { reports } = remember(element, at(500));
    vi.advanceTimersByTime(4000);
    element.max = 1000;
    vi.advanceTimersByTime(500);
    expect(element.scrollTop).toBe(100);
    element.scrollTop = 80;
    expect(reports).toEqual([80]);
});

test("a hidden element's position is not reported", () => {
    const element = new Scroller();
    const { reports } = remember(element);
    element.clientHeight = 0;
    element.scrollTop = 0;
    expect(reports).toEqual([]);
});

test("without a stored position nothing is moved", () => {
    const element = new Scroller();
    element.scrollTop = 40;
    remember(element);
    vi.advanceTimersByTime(500);
    expect(element.scrollTop).toBe(40);
});

test("once stopped, it neither moves nor reports", () => {
    const element = new Scroller();
    element.max = 0;
    const { reports, stop } = remember(element, at(500));
    stop();
    element.max = 1000;
    vi.advanceTimersByTime(500);
    expect(element.scrollTop).toBe(0);
    element.scrollTop = 10;
    expect(reports).toEqual([]);
});
