// Package workspace stores each project's open tabs as one JSON file under the config directory,
// never in the project, where it would show up among the user's own changes. The server does not
// look inside: the web app owns the format.
package workspace

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
)

var idPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// ErrID is an id that cannot be part of a file name.
var ErrID = errors.New("invalid project id")

// ValidID reports whether id is safe to use as a file name.
func ValidID(id string) bool { return idPattern.MatchString(id) }

// temporary names the files a write goes to before it replaces the real one.
const temporary = ".tmp-*"

type Store struct{ dir string }

// Open uses configDir/workspaces, which is created by the first write. It removes what writes that
// were interrupted left behind (Android can kill the server at any moment).
func Open(configDir string) *Store {
	s := &Store{dir: filepath.Join(configDir, "workspaces")}
	leftovers, _ := filepath.Glob(filepath.Join(s.dir, "*"+temporary))
	for _, f := range leftovers {
		_ = os.Remove(f)
	}
	return s
}

func (s *Store) file(id string) (string, error) {
	if !ValidID(id) {
		return "", ErrID
	}
	return filepath.Join(s.dir, id+".json"), nil
}

// Read returns the project's stored workspace; found is false if there is none.
func (s *Store) Read(id string) (data []byte, found bool, err error) {
	path, err := s.file(id)
	if err != nil {
		return nil, false, err
	}
	data, err = os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}
	return data, err == nil, err
}

// Write replaces the stored workspace in one step: readers, and a restart after a crash, see either
// the old content or the new, never a part of it.
func (s *Store) Write(id string, data []byte) error {
	path, err := s.file(id)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return err
	}
	// in the same directory, so that the rename cannot cross file systems
	tmp, err := os.CreateTemp(s.dir, id+".json"+temporary)
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name()) // fails harmlessly once renamed
	_, err = tmp.Write(data)
	if err == nil {
		// on disk before it takes the old file's place
		err = tmp.Sync()
	}
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}

// Delete forgets the stored workspace. Deleting one that does not exist is not an error.
func (s *Store) Delete(id string) error {
	path, err := s.file(id)
	if err != nil {
		return err
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}
