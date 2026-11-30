package git

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestVersions(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	t.Setenv("HOME", t.TempDir())
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	t.Setenv("GIT_CONFIG_SYSTEM", os.DevNull)
	t.Setenv("GIT_AUTHOR_NAME", "Test")
	t.Setenv("GIT_AUTHOR_EMAIL", "test@example.com")
	t.Setenv("GIT_COMMITTER_NAME", "Test")
	t.Setenv("GIT_COMMITTER_EMAIL", "test@example.com")

	root := t.TempDir()
	// the project is a subdirectory of the repository: paths must be relative to it
	project := filepath.Join(root, "app")
	git := func(args ...string) {
		t.Helper()
		if out, err := exec.Command("git", append([]string{"-C", root}, args...)...).CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	write := func(name, text string) {
		t.Helper()
		abs := filepath.Join(project, name)
		if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(abs, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	repo := Repo{Root: project}
	ctx := context.Background()
	check := func(name, from string, staged bool, want Versions) {
		t.Helper()
		got, err := repo.Versions(ctx, name, from, staged)
		if err != nil {
			t.Fatalf("Versions(%q, staged=%v): %v", name, staged, err)
		}
		if got != want {
			t.Errorf("Versions(%q, staged=%v) = %+v, want %+v", name, staged, got, want)
		}
	}

	git("init", "-q")
	git("symbolic-ref", "HEAD", "refs/heads/main")
	write("a [1].txt", "one\n") // a name that would be a glob if paths were not literal
	git("add", "-A")
	check("a [1].txt", "", true, Versions{Modified: "one\n"}) // before the first commit
	write("old.txt", "moved\n")
	write("gone.txt", "bye\n")
	write("dir/x.txt", "x\n")
	git("add", "-A")
	git("commit", "-qm", "init")

	// HEAD, index and working file all differ
	write("a [1].txt", "two\n")
	git("add", "-A")
	write("a [1].txt", "three\n")
	check("a [1].txt", "", true, Versions{Original: "one\n", Modified: "two\n"})
	check("a [1].txt", "", false, Versions{Original: "two\n", Modified: "three\n"})

	// untracked, deleted and renamed files
	write("new.txt", "hi\n")
	check("new.txt", "", false, Versions{Modified: "hi\n"})
	os.Remove(filepath.Join(project, "gone.txt"))
	check("gone.txt", "", false, Versions{Original: "bye\n", Deleted: true})
	git("add", "-A", "app/gone.txt")
	check("gone.txt", "", true, Versions{Original: "bye\n", Deleted: true})
	git("mv", "app/old.txt", "app/renamed.txt")
	check("renamed.txt", "old.txt", true, Versions{Original: "moved\n", Modified: "moved\n"})

	// a symlink compares as its target, not as the file it points to
	if err := os.Symlink("new.txt", filepath.Join(project, "link")); err != nil {
		t.Fatal(err)
	}
	check("link", "", false, Versions{Modified: "new.txt"})

	write("bin", "a\x00b")
	if _, err := repo.Versions(ctx, "bin", "", false); !errors.Is(err, ErrBinary) {
		t.Errorf("binary: err = %v", err)
	}
	write("big", strings.Repeat("x", maxDiff+1))
	if _, err := repo.Versions(ctx, "big", "", false); !errors.Is(err, ErrTooLarge) {
		t.Errorf("big working file: err = %v", err)
	}
	git("add", "app/big")
	if _, err := repo.Versions(ctx, "big", "", true); !errors.Is(err, ErrTooLarge) {
		t.Errorf("big blob: err = %v", err)
	}
	if _, err := repo.Versions(ctx, "dir", "", false); err == nil {
		t.Error("a directory should be refused")
	}

	// conflicts have no single index version
	git("reset", "-q", "--hard")
	git("checkout", "-qb", "other")
	write("a [1].txt", "theirs\n")
	git("commit", "-qam", "theirs")
	git("checkout", "-q", "main")
	write("a [1].txt", "ours\n")
	git("commit", "-qam", "ours")
	if err := exec.Command("git", "-C", root, "merge", "-q", "other").Run(); err == nil {
		t.Fatal("expected a conflict")
	}
	if _, err := repo.Versions(ctx, "a [1].txt", "", false); err == nil || !strings.Contains(err.Error(), "conflicts") {
		t.Errorf("conflict: err = %v", err)
	}
}
