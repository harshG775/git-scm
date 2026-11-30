package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/harshG775/git-scm/server/internal/workspace"
)

const maxWorkspaceSize = 1 << 20 // 1 MiB

func (a *API) registerWorkspace(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/p/{id}/workspace", a.readWorkspace)
	mux.HandleFunc("PUT /api/p/{id}/workspace", a.writeWorkspace)
	mux.HandleFunc("DELETE /api/p/{id}/workspace", a.deleteWorkspace)
}

// workspaceID accepts the id of a registered project that is also safe as a file name, writing the
// error response itself.
func (a *API) workspaceID(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := r.PathValue("id")
	if !workspace.ValidID(id) {
		fail(w, http.StatusBadRequest, workspace.ErrID.Error())
		return "", false
	}
	if _, ok := a.store.Get(id); !ok {
		fail(w, http.StatusNotFound, "unknown project")
		return "", false
	}
	return id, true
}

// readWorkspace returns what was last written, or 204 if nothing has been.
func (a *API) readWorkspace(w http.ResponseWriter, r *http.Request) {
	id, ok := a.workspaceID(w, r)
	if !ok {
		return
	}
	data, found, err := a.workspaces.Read(id)
	if err != nil {
		failFS(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if !found {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(data)
}

func (a *API) writeWorkspace(w http.ResponseWriter, r *http.Request) {
	id, ok := a.workspaceID(w, r)
	if !ok {
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxWorkspaceSize))
	var tooLarge *http.MaxBytesError
	switch {
	case errors.As(err, &tooLarge):
		fail(w, http.StatusRequestEntityTooLarge, "workspace too large")
		return
	case err != nil:
		fail(w, http.StatusBadRequest, "could not read the body")
		return
	case !json.Valid(body):
		fail(w, http.StatusBadRequest, "body must be valid JSON")
		return
	}
	if err := a.workspaces.Write(id, body); err != nil {
		failFS(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *API) deleteWorkspace(w http.ResponseWriter, r *http.Request) {
	id, ok := a.workspaceID(w, r)
	if !ok {
		return
	}
	if err := a.workspaces.Delete(id); err != nil {
		failFS(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
