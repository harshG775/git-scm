import { expect, test } from "vite-plus/test";
import { diffInput, fileInput, graphInput, parseResource, settingsInput, type EditorInput } from "./model";
import { fromPath, toPath } from "./paths";

const P = "92f72e35";

/** An input as read back from a URL: a diff's old path is not in it. */
const roundTrip = (input: EditorInput) => fromPath(P, toPath(P, input));

test("the URL scheme", () => {
    expect(toPath(P, graphInput())).toBe(`/projects/${P}/git-graph`);
    expect(toPath(P, settingsInput())).toBe(`/projects/${P}/settings`);
    expect(toPath(P, fileInput("web/src/a.ts"))).toBe(`/projects/${P}/file/web/src/a.ts`);
    expect(toPath(P, diffInput("a b", true))).toBe(`/projects/${P}/diff/staged/a%20b`);
    expect(toPath(P, diffInput("a", false))).toBe(`/projects/${P}/diff/changes/a`);
});

test.each([
    "PLAN.md",
    "dir with spaces/my file.txt",
    "C#/notes#1.md",
    "100%/50%25.txt",
    "what?/a&b=c.txt",
    "ünïcode/日本語/🎉.md",
    "web/src/routes/projects/$project_id.tsx",
    ".github/workflows/release.yml",
    "...",
    "a..b/..c",
    "file",
    "diff/staged/x",
    "back\\slash",
])("%s survives the trip through a URL", (path) => {
    for (const input of [fileInput(path), diffInput(path, true), diffInput(path, false)]) {
        const url = toPath(P, input);
        expect(url, "nothing a browser would read as a query or fragment").not.toMatch(/[?# ]/);
        const location = roundTrip(input);
        expect(location.kind).toBe("editor");
        if (location.kind !== "editor") continue;
        expect(location.input.resource).toBe(input.resource);
        expect(location.input).not.toHaveProperty("origPath");
    }
});

test("the singleton tabs round-trip", () => {
    for (const input of [graphInput(), settingsInput()]) expect(roundTrip(input)).toEqual({ kind: "editor", input });
});

test("the project URL itself names no tab", () => {
    expect(fromPath(P, `/projects/${P}`)).toEqual({ kind: "bare" });
    expect(fromPath(P, `/projects/${P}/`)).toEqual({ kind: "bare" });
    expect(toPath(P, { resource: "nonsense" })).toBe(`/projects/${P}`);
});

test.each([
    "/",
    "/settings",
    "/projects/other/git-graph",
    `/projects/${P}x`,
    `/projects/${P}/nope`,
    `/projects/${P}/git-graph/extra`,
    `/projects/${P}/commit/abc123`,
    `/projects/${P}/file`,
    `/projects/${P}/file/`,
    `/projects/${P}/file//a`,
    `/projects/${P}/file/a//b`,
    `/projects/${P}/file/../secret`,
    `/projects/${P}/file/%2E%2E/secret`,
    `/projects/${P}/file/a%2Fb`,
    `/projects/${P}/file/bad%`,
    `/projects/${P}/file/%E9`,
    `/projects/${P}/diff/a`,
    `/projects/${P}/diff/staged`,
])("%s is unknown", (url) => {
    expect(fromPath(P, url)).toEqual({ kind: "unknown" });
});

test.each(["", "file:///", "file:////etc/passwd", "file:///a/../b", "file:///a/", "diff://other/a", "git-graph://x"])(
    "%j is not a resource",
    (resource) => {
        expect(parseResource(resource)).toBeNull();
    },
);
