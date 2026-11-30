package ui

import (
	"mime"
	"net/http"
	"net/http/httptest"
	"testing"
)

func get(t *testing.T, path string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	Handler().ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
	return rec
}

// dist may be empty (fresh checkout) or hold a real build, so tests use paths no build produces.
func TestMissingAssetIs404(t *testing.T) {
	for _, p := range []string{"/assets/gone-abc123.js", "/never-built.png", "/nope/missing.css"} {
		if rec := get(t, p); rec.Code != http.StatusNotFound {
			t.Errorf("%s = %d, want 404", p, rec.Code)
		}
	}
}

// A tab's URL ends in a file name, so it looks like a request for a file. It must get the app: whatever
// "/" answers, which depends on whether dist holds a build.
func TestTabDeepLinkGetsTheApp(t *testing.T) {
	app := get(t, "/")
	for _, p := range []string{
		"/projects/92f72e35",
		"/projects/92f72e35/git-graph",
		"/projects/92f72e35/file/PLAN.md",
		"/projects/92f72e35/file/web/src/main.tsx",
		"/projects/92f72e35/file/index.html",
		"/projects/92f72e35/file/assets/gone.js",
		"/projects/92f72e35/diff/staged/a%20b/%23c.css",
	} {
		rec := get(t, p)
		if rec.Code != app.Code || rec.Body.String() != app.Body.String() {
			t.Errorf("%s = %d, want the app shell (%d)", p, rec.Code, app.Code)
		}
	}
}

func TestManifestMime(t *testing.T) {
	if got := mime.TypeByExtension(".webmanifest"); got != "application/manifest+json" {
		t.Errorf("webmanifest mime = %q", got)
	}
}
