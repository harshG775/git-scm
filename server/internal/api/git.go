package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/harshG775/git-scm/server/internal/config"
	"github.com/harshG775/git-scm/server/internal/git"
	"github.com/harshG775/git-scm/server/internal/pathguard"
)

const (
	maxGitPaths   = 2000
	gitTimeout    = 30 * time.Second
	gitNetTimeout = 2 * time.Minute
)

func (a *API) registerGit(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/p/{id}/git/status", a.gitStatus)
	mux.HandleFunc("GET /api/p/{id}/git/diff", a.gitDiff)
	mux.HandleFunc("GET /api/p/{id}/git/versions", a.gitVersions)
	mux.HandleFunc("POST /api/p/{id}/git/stage", a.gitPaths((git.Repo).Stage))
	mux.HandleFunc("POST /api/p/{id}/git/unstage", a.gitPaths((git.Repo).Unstage))
	mux.HandleFunc("POST /api/p/{id}/git/discard", a.gitPaths((git.Repo).Discard))
	mux.HandleFunc("GET /api/p/{id}/git/log", a.gitLog)
	mux.HandleFunc("GET /api/p/{id}/git/branches", a.gitBranches)
	mux.HandleFunc("GET /api/p/{id}/git/tags", a.gitTags)
	mux.HandleFunc("POST /api/p/{id}/git/branches", a.gitCreateBranch)
	mux.HandleFunc("POST /api/p/{id}/git/branches/rename", a.gitRenameBranch)
	mux.HandleFunc("POST /api/p/{id}/git/branches/delete", a.gitDeleteBranch)
	mux.HandleFunc("POST /api/p/{id}/git/remote-branches/delete", a.gitNetNamed((git.Repo).DeleteRemoteBranch))
	mux.HandleFunc("POST /api/p/{id}/git/tags/delete", a.gitNamed((git.Repo).DeleteTag))
	mux.HandleFunc("POST /api/p/{id}/git/tags/push", a.gitNetNamed((git.Repo).PushTag))
	mux.HandleFunc("POST /api/p/{id}/git/merge", a.gitNetNamed((git.Repo).Merge))
	mux.HandleFunc("POST /api/p/{id}/git/checkout", a.gitNamed((git.Repo).SwitchBranch))
	mux.HandleFunc("GET /api/p/{id}/git/remotes", a.gitRemotes)
	mux.HandleFunc("POST /api/p/{id}/git/fetch", a.gitNet((git.Repo).Fetch))
	mux.HandleFunc("POST /api/p/{id}/git/checkout-remote", a.gitNamed((git.Repo).SwitchRemote))
	mux.HandleFunc("GET /api/p/{id}/git/stashes", a.gitStashes)
	mux.HandleFunc("POST /api/p/{id}/git/stash", a.gitStashPush)
	mux.HandleFunc("POST /api/p/{id}/git/stash/apply", a.gitStashAct((git.Repo).StashApply))
	mux.HandleFunc("POST /api/p/{id}/git/stash/pop", a.gitStashAct((git.Repo).StashPop))
	mux.HandleFunc("POST /api/p/{id}/git/stash/drop", a.gitStashAct((git.Repo).StashDrop))
	mux.HandleFunc("POST /api/p/{id}/git/commit", a.gitCommit)
	mux.HandleFunc("POST /api/p/{id}/git/undo-commit", a.gitUndoCommit)
	mux.HandleFunc("GET /api/p/{id}/git/numstat", a.gitNumstat)
	mux.HandleFunc("POST /api/p/{id}/git/pull", a.gitPull)
	mux.HandleFunc("POST /api/p/{id}/git/push", a.gitNet((git.Repo).Push))
}

// lock serializes mutating git commands per project, so two quick taps cannot collide on
// git's index.lock. Reads (status, diff) do not take it.
func (a *API) lock(projectID string) func() {
	m, _ := a.gitLocks.LoadOrStore(projectID, &sync.Mutex{})
	mu := m.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

type gitLocks = sync.Map

func (a *API) repo(w http.ResponseWriter, r *http.Request) (config.Project, git.Repo, bool) {
	proj, ok := a.store.Get(r.PathValue("id"))
	if !ok {
		fail(w, http.StatusNotFound, "unknown project")
		return proj, git.Repo{}, false
	}
	return proj, git.Repo{Root: proj.Path}, true
}

func (a *API) gitStatus(w http.ResponseWriter, r *http.Request) {
	_, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	st, err := repo.Status(ctx)
	if err != nil {
		failGit(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, st)
}

func (a *API) gitDiff(w http.ResponseWriter, r *http.Request) {
	proj, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	abs, err := pathguard.Resolve(proj.Path, r.URL.Query().Get("path"))
	if err != nil {
		failPath(w, err)
		return
	}
	rel := pathguard.Rel(proj.Path, abs)
	if rel == "" {
		fail(w, http.StatusBadRequest, "path required")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	diff, truncated, err := repo.Diff(ctx, rel, r.URL.Query().Get("staged") == "1")
	if err != nil {
		failGit(w, err)
		return
	}
	if truncated {
		diff += "\n… diff truncated at 1 MiB\n"
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	io.WriteString(w, diff)
}

// gitVersions returns both sides of one file's diff: ?path= &staged=1 &from= (a rename's old path).
func (a *API) gitVersions(w http.ResponseWriter, r *http.Request) {
	proj, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	query := r.URL.Query()
	rel, err := entryPath(proj.Path, query.Get("path"))
	if err != nil {
		failPath(w, err)
		return
	}
	var from string
	if raw := query.Get("from"); raw != "" {
		if from, err = entryPath(proj.Path, raw); err != nil {
			failPath(w, err)
			return
		}
	}
	if rel == "" {
		fail(w, http.StatusBadRequest, "path required")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	versions, err := repo.Versions(ctx, rel, from, query.Get("staged") == "1")
	switch {
	case errors.Is(err, git.ErrBinary):
		fail(w, http.StatusUnsupportedMediaType, err.Error())
	case errors.Is(err, git.ErrTooLarge):
		fail(w, http.StatusRequestEntityTooLarge, err.Error())
	case err != nil:
		failGit(w, err)
	default:
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, versions)
	}
}

// entryPath validates a path inside the project like pathguard.Resolve, but does not follow a symlink
// in the last element: git tracks the link itself. It returns "" for the project root.
func entryPath(root, raw string) (string, error) {
	if raw == "" {
		return "", nil
	}
	clean := path.Clean(raw)
	base := path.Base(clean)
	if base == "." || base == ".." {
		return "", pathguard.ErrOutside
	}
	dir, err := pathguard.Resolve(root, path.Dir(clean))
	if err != nil {
		return "", err
	}
	return pathguard.Rel(root, filepath.Join(dir, base)), nil
}

// gitLog returns commit history with topology for the graph: ?scope=current|local|all &limit=100.
func (a *API) gitLog(w http.ResponseWriter, r *http.Request) {
	_, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	scope := r.URL.Query().Get("scope")
	if scope != git.ScopeAll && scope != git.ScopeCurrent {
		scope = git.ScopeLocal
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	log, err := repo.Log(ctx, scope, limit)
	if err != nil {
		failGit(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, log)
}

func (a *API) gitPull(w http.ResponseWriter, r *http.Request) {
	proj, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	var body struct {
		Operation git.PullMode `json:"operation"`
	}
	err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body)
	if err != nil && err != io.EOF {
		fail(w, http.StatusBadRequest, "body must contain a supported pull/fetch operation")
		return
	}
	if body.Operation == "" {
		body.Operation = git.PullFastForwardOnly
	}
	if !body.Operation.Valid() {
		fail(w, http.StatusBadRequest, "unsupported pull/fetch operation")
		return
	}
	defer a.lock(proj.ID)()
	ctx, cancel := context.WithTimeout(r.Context(), gitNetTimeout)
	defer cancel()
	out, err := repo.PullWithMode(ctx, body.Operation)
	if err != nil {
		failGit(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"output": out})
}

func (a *API) gitBranches(w http.ResponseWriter, r *http.Request) {
	_, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	list, err := repo.Branches(ctx)
	if err != nil {
		failGit(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, list)
}

func (a *API) gitTags(w http.ResponseWriter, r *http.Request) {
	_, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	list, err := repo.Tags(ctx)
	if err != nil {
		failGit(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, list)
}

func (a *API) gitRemotes(w http.ResponseWriter, r *http.Request) {
	_, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	list, err := repo.Remotes(ctx)
	if err != nil {
		failGit(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, list)
}

func (a *API) gitStashes(w http.ResponseWriter, r *http.Request) {
	_, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	list, err := repo.Stashes(ctx)
	if err != nil {
		failGit(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, list)
}

func (a *API) gitStashPush(w http.ResponseWriter, r *http.Request) {
	proj, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	var body struct {
		Message          string `json:"message"`
		IncludeUntracked bool   `json:"includeUntracked"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil {
		fail(w, http.StatusBadRequest, "body must be {\"message\": \"...\", \"includeUntracked\": false}")
		return
	}
	defer a.lock(proj.ID)()
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	if err := repo.StashPush(ctx, body.Message, body.IncludeUntracked); err != nil {
		failGit(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// gitStashAct builds a handler for apply/pop/drop. The client sends the stash's position and its
// commit id; the id guards against acting on the wrong stash when the list has shifted.
func (a *API) gitStashAct(op func(git.Repo, context.Context, int, string) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		proj, repo, ok := a.repo(w, r)
		if !ok {
			return
		}
		var body struct {
			Index *int   `json:"index"`
			Oid   string `json:"oid"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil || body.Index == nil || *body.Index < 0 || body.Oid == "" {
			fail(w, http.StatusBadRequest, "body must be {\"index\": 0, \"oid\": \"...\"}")
			return
		}
		defer a.lock(proj.ID)()
		ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
		defer cancel()
		if err := op(repo, ctx, *body.Index, body.Oid); err != nil {
			failGit(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// gitNamed builds a handler for operations that take one branch name.
func (a *API) gitNamed(op func(git.Repo, context.Context, string) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		proj, repo, ok := a.repo(w, r)
		if !ok {
			return
		}
		var body struct {
			Name string `json:"name"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
			fail(w, http.StatusBadRequest, "body must be {\"name\": \"...\"}")
			return
		}
		defer a.lock(proj.ID)()
		ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
		defer cancel()
		if err := op(repo, ctx, strings.TrimSpace(body.Name)); err != nil {
			failGit(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// gitNetNamed builds a handler for operations that take one ref name and report git's output
// (merge, deleting a remote branch, pushing a tag). Pushes can be slow, so it gets the long timeout.
func (a *API) gitNetNamed(op func(git.Repo, context.Context, string) (string, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		proj, repo, ok := a.repo(w, r)
		if !ok {
			return
		}
		var body struct {
			Name string `json:"name"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
			fail(w, http.StatusBadRequest, "body must be {\"name\": \"...\"}")
			return
		}
		defer a.lock(proj.ID)()
		ctx, cancel := context.WithTimeout(r.Context(), gitNetTimeout)
		defer cancel()
		out, err := op(repo, ctx, strings.TrimSpace(body.Name))
		if err != nil {
			failGit(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"output": out})
	}
}

// gitCreateBranch creates a branch at HEAD, or at `from` (a branch, remote branch, tag or commit),
// and switches to it.
func (a *API) gitCreateBranch(w http.ResponseWriter, r *http.Request) {
	proj, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	var body struct {
		Name string `json:"name"`
		From string `json:"from"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
		fail(w, http.StatusBadRequest, "body must be {\"name\": \"...\", \"from\": \"...\"}")
		return
	}
	defer a.lock(proj.ID)()
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	if err := repo.CreateBranchFrom(ctx, strings.TrimSpace(body.Name), strings.TrimSpace(body.From)); err != nil {
		failGit(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *API) gitRenameBranch(w http.ResponseWriter, r *http.Request) {
	proj, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	var body struct {
		Name string `json:"name"`
		To   string `json:"to"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" || strings.TrimSpace(body.To) == "" {
		fail(w, http.StatusBadRequest, "body must be {\"name\": \"...\", \"to\": \"...\"}")
		return
	}
	defer a.lock(proj.ID)()
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	if err := repo.RenameBranch(ctx, strings.TrimSpace(body.Name), strings.TrimSpace(body.To)); err != nil {
		failGit(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// gitDeleteBranch deletes a local branch; `force` also deletes one that is not merged.
func (a *API) gitDeleteBranch(w http.ResponseWriter, r *http.Request) {
	proj, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	var body struct {
		Name  string `json:"name"`
		Force bool   `json:"force"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
		fail(w, http.StatusBadRequest, "body must be {\"name\": \"...\", \"force\": false}")
		return
	}
	defer a.lock(proj.ID)()
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	if err := repo.DeleteBranch(ctx, strings.TrimSpace(body.Name), body.Force); err != nil {
		failGit(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// gitPaths builds a handler for operations on a list of project-relative paths.
func (a *API) gitPaths(op func(git.Repo, context.Context, []string) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		proj, repo, ok := a.repo(w, r)
		if !ok {
			return
		}
		var body struct {
			Paths []string `json:"paths"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&body); err != nil || len(body.Paths) == 0 {
			fail(w, http.StatusBadRequest, "body must be {\"paths\": [...]} with at least one path")
			return
		}
		if len(body.Paths) > maxGitPaths {
			fail(w, http.StatusRequestEntityTooLarge, "too many paths")
			return
		}
		rels := make([]string, len(body.Paths))
		for i, p := range body.Paths {
			abs, err := pathguard.Resolve(proj.Path, p)
			if err != nil {
				failPath(w, err)
				return
			}
			if rels[i] = pathguard.Rel(proj.Path, abs); rels[i] == "" {
				rels[i] = "."
			}
		}

		defer a.lock(proj.ID)()
		ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
		defer cancel()
		if err := op(repo, ctx, rels); err != nil {
			failGit(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func (a *API) gitCommit(w http.ResponseWriter, r *http.Request) {
	proj, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	var body struct {
		Message string `json:"message"`
		Amend   bool   `json:"amend"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil || (!body.Amend && strings.TrimSpace(body.Message) == "") {
		fail(w, http.StatusBadRequest, "commit message required")
		return
	}
	defer a.lock(proj.ID)()
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	oid, err := repo.Commit(ctx, body.Message, body.Amend)
	if err != nil {
		failGit(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"oid": oid})
}

// gitUndoCommit moves the branch back one commit, keeping the changes staged, and returns the
// old message so the page can put it back in the message box.
func (a *API) gitUndoCommit(w http.ResponseWriter, r *http.Request) {
	proj, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	defer a.lock(proj.ID)()
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	message, err := repo.UndoCommit(ctx)
	if err != nil {
		failGit(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": message})
}

func (a *API) gitNumstat(w http.ResponseWriter, r *http.Request) {
	_, repo, ok := a.repo(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), gitTimeout)
	defer cancel()
	n, err := repo.Numstat(ctx)
	if err != nil {
		failGit(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, n)
}

// gitNet builds a handler for pull/push, which can take a while and report progress text.
func (a *API) gitNet(op func(git.Repo, context.Context) (string, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		proj, repo, ok := a.repo(w, r)
		if !ok {
			return
		}
		defer a.lock(proj.ID)()
		ctx, cancel := context.WithTimeout(r.Context(), gitNetTimeout)
		defer cancel()
		out, err := op(repo, ctx)
		if err != nil {
			failGit(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"output": out})
	}
}

func failPath(w http.ResponseWriter, err error) {
	if errors.Is(err, pathguard.ErrOutside) {
		fail(w, http.StatusForbidden, err.Error())
		return
	}
	failFS(w, err)
}

// failGit reports git's own message: it is what the user needs ("nothing to commit", "Not
// possible to fast-forward", authentication errors, ...). 422 marks "git said no".
func failGit(w http.ResponseWriter, err error) {
	var ge *git.Error
	if errors.As(err, &ge) {
		fail(w, http.StatusUnprocessableEntity, ge.Msg)
		return
	}
	fail(w, http.StatusInternalServerError, err.Error())
}
