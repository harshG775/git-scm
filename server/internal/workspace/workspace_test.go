package workspace

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func names(t *testing.T, dir string) string {
	t.Helper()
	entries, err := os.ReadDir(filepath.Join(dir, "workspaces"))
	if err != nil {
		t.Fatal(err)
	}
	var list []string
	for _, e := range entries {
		list = append(list, e.Name())
	}
	return strings.Join(list, ",")
}

func TestRoundTrip(t *testing.T) {
	dir := t.TempDir()
	s := Open(dir)
	if _, found, err := s.Read("a1"); found || err != nil {
		t.Fatalf("first read: found=%v err=%v", found, err)
	}
	for _, content := range []string{`{"n":1}`, `{"n":2}`} {
		if err := s.Write("a1", []byte(content)); err != nil {
			t.Fatal(err)
		}
		got, found, err := Open(dir).Read("a1") // as after a restart
		if !found || err != nil || string(got) != content {
			t.Fatalf("read = %q found=%v err=%v", got, found, err)
		}
	}
	if got := names(t, dir); got != "a1.json" {
		t.Errorf("files = %s", got)
	}
	info, err := os.Stat(filepath.Join(dir, "workspaces", "a1.json"))
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Errorf("mode = %v err=%v", info.Mode().Perm(), err)
	}
	if err := s.Delete("a1"); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete("a1"); err != nil {
		t.Errorf("deleting twice: %v", err)
	}
	if _, found, _ := s.Read("a1"); found {
		t.Error("still there after delete")
	}
}

func TestIDsCannotReachOtherFiles(t *testing.T) {
	s := Open(t.TempDir())
	for _, id := range []string{"", "..", "../config", "a/b", `a\b`, "a.json", "a b", "é", strings.Repeat("a", 65)} {
		if _, _, err := s.Read(id); !errors.Is(err, ErrID) {
			t.Errorf("Read(%q) = %v", id, err)
		}
		if err := s.Write(id, []byte("{}")); !errors.Is(err, ErrID) {
			t.Errorf("Write(%q) = %v", id, err)
		}
		if err := s.Delete(id); !errors.Is(err, ErrID) {
			t.Errorf("Delete(%q) = %v", id, err)
		}
	}
	for _, id := range []string{"92f72e35", "A_b-9", strings.Repeat("a", 64)} {
		if !ValidID(id) {
			t.Errorf("ValidID(%q) = false", id)
		}
	}
}

// Readers racing with writers must only ever see one whole version.
func TestWritesAreAtomic(t *testing.T) {
	s := Open(t.TempDir())
	versions := [][]byte{bytes.Repeat([]byte("a"), 256<<10), bytes.Repeat([]byte("b"), 512<<10)}
	if err := s.Write("p", versions[0]); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	done := make(chan struct{})
	for _, v := range versions {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 30 {
				if err := s.Write("p", v); err != nil {
					t.Error(err)
					return
				}
			}
		}()
	}
	go func() { wg.Wait(); close(done) }()
	for reads := 0; ; reads++ {
		got, found, err := s.Read("p")
		if err != nil || !found || (!bytes.Equal(got, versions[0]) && !bytes.Equal(got, versions[1])) {
			t.Fatalf("read %d saw a partial file: %d bytes, found=%v err=%v", reads, len(got), found, err)
		}
		select {
		case <-done:
			return
		default:
		}
	}
}

func TestAFailedWriteKeepsTheOldContent(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root ignores directory permissions")
	}
	dir := t.TempDir()
	s := Open(dir)
	if err := s.Write("p", []byte("old")); err != nil {
		t.Fatal(err)
	}
	files := filepath.Join(dir, "workspaces")
	os.Chmod(files, 0o500)
	defer os.Chmod(files, 0o700)
	if err := s.Write("p", []byte("new")); err == nil {
		t.Fatal("expected the write to fail")
	}
	if got, _, _ := s.Read("p"); string(got) != "old" {
		t.Errorf("content = %q", got)
	}
}

func TestOpenRemovesInterruptedWrites(t *testing.T) {
	dir := t.TempDir()
	if err := Open(dir).Write("p", []byte("{}")); err != nil {
		t.Fatal(err)
	}
	os.WriteFile(filepath.Join(dir, "workspaces", "p.json.tmp-123"), []byte(`{"half`), 0o600)
	Open(dir)
	if got := names(t, dir); got != "p.json" {
		t.Errorf("files = %s", got)
	}
}
