import { beforeEach, expect, test } from "vite-plus/test";
import { useWorkspace } from "./workspace";

const s = () => useWorkspace.getState();

beforeEach(() => {
    useWorkspace.setState({ projectId: null, expanded: [], commitMessage: "" });
});

test("enterProject resets the folders and commit draft only when the project changes", () => {
    s().enterProject("p1");
    s().toggleDir("src");
    s().setCommitMessage("wip");
    s().enterProject("p1");
    expect(s().expanded).toEqual(["src"]);
    expect(s().commitMessage).toBe("wip");
    s().enterProject("p2");
    expect(s().expanded).toEqual([]);
    expect(s().commitMessage).toBe("");
});

test("Branches sections: Local starts open, the others closed, and each toggles on its own", () => {
    useWorkspace.setState({ branchSections: { local: true, remote: false, stash: false } });
    s().toggleBranchSection("remote");
    expect(s().branchSections).toEqual({ local: true, remote: true, stash: false });
    s().toggleBranchSection("local");
    expect(s().branchSections).toEqual({ local: false, remote: true, stash: false });
    s().toggleBranchSection("remote");
    expect(s().branchSections.remote).toBe(false);
});

test("collapseAll closes every expanded directory", () => {
    s().enterProject("p1");
    s().toggleDir("src");
    s().toggleDir("src/lib");
    expect(s().expanded).toEqual(["src", "src/lib"]);
    s().collapseAll();
    expect(s().expanded).toEqual([]);
});
