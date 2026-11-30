import { expect, test } from "vite-plus/test";
import { legacyLayout, restoreLayout } from "./layout";

const defaults = { sidebarView: "files", sidebarOpen: true, sidebarWidth: 320, mobilePane: "workspace" };

test.each([undefined, null, "text", 7, [], {}])("nothing usable stored (%j) gives the defaults", (stored) => {
    expect(restoreLayout(stored)).toEqual(defaults);
});

test("valid values are restored", () => {
    const stored = { sidebarView: "branches", sidebarOpen: false, sidebarWidth: 400, mobilePane: "sidebar" };
    expect(restoreLayout(stored)).toEqual(stored);
});

test("each invalid value falls back on its own", () => {
    const stored = { sidebarView: "search", sidebarOpen: "no", sidebarWidth: 5000, mobilePane: "sidebar" };
    expect(restoreLayout(stored)).toEqual({ ...defaults, mobilePane: "sidebar" });
});

test("the sidebar settings saved by earlier versions are picked up", () => {
    const old: Record<string, string> = { "workspace.sidebarWidth": "410", "workspace.sidebarOpen": "0" };
    expect(legacyLayout((key) => old[key] ?? null)).toEqual({ ...defaults, sidebarWidth: 410, sidebarOpen: false });
    expect(legacyLayout(() => null)).toEqual(defaults);
});
