package git

import (
	"bytes"
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

var (
	ErrBinary   = errors.New("binary file")
	ErrTooLarge = errors.New("file too large to compare")
)

// Versions are the two sides of one file's diff.
type Versions struct {
	Original string `json:"original"`
	Modified string `json:"modified"`
	// Deleted reports that the file does not exist on the modified side.
	Deleted bool `json:"deleted"`
}

// Versions returns the full content a diff view compares: HEAD against the index when staged, else
// the index against the working file. A side where the file does not exist is empty. from is the old
// path of a staged rename. path must already be validated and project-relative.
func (r Repo) Versions(ctx context.Context, path, from string, staged bool) (Versions, error) {
	var v Versions
	index, err := r.entries(ctx, "ls-files", "-s", "-z", "--", path)
	if err != nil {
		return v, err
	}
	for _, e := range index {
		if e.stage != "0" {
			return v, &Error{Msg: "the file has merge conflicts; open it to resolve them"}
		}
	}

	if !staged {
		if v.Original, _, err = r.content(ctx, index, path); err != nil {
			return v, err
		}
		var found bool
		v.Modified, found, err = r.workingFile(path)
		v.Deleted = !found
		return v, err
	}

	if from == "" {
		from = path
	}
	// before the first commit there is no HEAD, so everything staged is new
	if _, err := r.git(ctx, "rev-parse", "--verify", "-q", "HEAD"); err == nil {
		head, err := r.entries(ctx, "ls-tree", "-z", "HEAD", "--", from)
		if err != nil {
			return v, err
		}
		if v.Original, _, err = r.content(ctx, head, from); err != nil {
			return v, err
		}
	}
	var found bool
	v.Modified, found, err = r.content(ctx, index, path)
	v.Deleted = !found
	return v, err
}

type entry struct {
	mode, oid, stage, path string
}

// entries parses `ls-files -s -z` ("mode oid stage\tpath") and `ls-tree -z` ("mode type oid\tpath").
func (r Repo) entries(ctx context.Context, args ...string) ([]entry, error) {
	res, err := r.run(ctx, opts{}, args...)
	if err != nil {
		return nil, err
	}
	var list []entry
	for _, record := range strings.Split(string(res.out), "\x00") {
		meta, path, ok := strings.Cut(record, "\t")
		f := strings.Fields(meta)
		if !ok || len(f) != 3 {
			continue
		}
		e := entry{mode: f[0], oid: f[1], stage: f[2], path: path}
		if args[0] == "ls-tree" {
			e.oid, e.stage = f[2], "0"
		}
		list = append(list, e)
	}
	return list, nil
}

// content reads the blob that entries lists for path; found is false if it lists none.
func (r Repo) content(ctx context.Context, entries []entry, path string) (text string, found bool, err error) {
	for _, e := range entries {
		if e.path != path {
			continue // a directory lists what is inside it
		}
		switch e.mode {
		case "160000":
			return "", false, &Error{Msg: "a submodule has no file content to compare"}
		case "040000":
			return "", false, &Error{Msg: "path is a directory"}
		}
		res, err := r.run(ctx, opts{max: maxDiff}, "cat-file", "blob", e.oid)
		if err != nil {
			return "", false, err
		}
		if res.truncated {
			return "", false, ErrTooLarge
		}
		text, err := asText(res.out)
		return text, true, err
	}
	return "", false, nil
}

// workingFile reads path as git sees it on disk: a symlink's content is its target.
func (r Repo) workingFile(path string) (text string, found bool, err error) {
	abs := filepath.Join(r.Root, filepath.FromSlash(path))
	info, err := os.Lstat(abs)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "", false, nil
	case err != nil:
		return "", false, err
	case info.Mode()&fs.ModeSymlink != 0:
		target, err := os.Readlink(abs)
		return target, true, err
	case !info.Mode().IsRegular():
		return "", false, &Error{Msg: "not a regular file"}
	}
	f, err := os.Open(abs)
	if err != nil {
		return "", false, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, maxDiff+1))
	if err != nil {
		return "", false, err
	}
	if len(b) > maxDiff {
		return "", false, ErrTooLarge
	}
	text, err = asText(b)
	return text, true, err
}

func asText(b []byte) (string, error) {
	if bytes.IndexByte(b[:min(len(b), 8000)], 0) >= 0 {
		return "", ErrBinary
	}
	return string(b), nil
}
