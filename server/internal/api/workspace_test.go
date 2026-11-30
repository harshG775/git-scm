package api

import (
	"io"
	"strings"
	"testing"
)

func TestWorkspaceOverHTTP(t *testing.T) {
	e := newEnv(t)
	do := func(method, path, body string) (int, string) {
		t.Helper()
		res := e.do(method, path, body, nil)
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b)
	}
	url := e.p("/workspace")

	if code, body := do("GET", url, ""); code != 204 || body != "" {
		t.Fatalf("first run = %d %q", code, body)
	}

	saved := `{"state":{"tabs":[]},"version":1}`
	if code, body := do("PUT", url, saved); code != 204 {
		t.Fatalf("put = %d %s", code, body)
	}
	res := e.do("GET", url, "", nil)
	b, _ := io.ReadAll(res.Body)
	if res.StatusCode != 200 || string(b) != saved {
		t.Fatalf("get = %d %s", res.StatusCode, b)
	}
	if got := res.Header.Get("Content-Type"); got != "application/json" {
		t.Errorf("content type = %q", got)
	}
	if got := res.Header.Get("Cache-Control"); got != "no-store" {
		t.Errorf("cache control = %q", got)
	}

	// refused bodies leave what is stored alone
	for name, c := range map[string]struct {
		body string
		want int
	}{
		"not JSON":   {"{oops", 400},
		"empty":      {"", 400},
		"two values": {"{}{}", 400},
		"too large":  {`"` + strings.Repeat("a", maxWorkspaceSize) + `"`, 413},
	} {
		if code, body := do("PUT", url, c.body); code != c.want {
			t.Errorf("%s = %d %s, want %d", name, code, body, c.want)
		}
	}
	if code, body := do("GET", url, ""); code != 200 || body != saved {
		t.Fatalf("after refusals = %d %s", code, body)
	}
	largest := `"` + strings.Repeat("a", maxWorkspaceSize-2) + `"`
	if code, _ := do("PUT", url, largest); code != 204 {
		t.Errorf("exactly 1 MiB = %d", code)
	}

	for path, want := range map[string]int{
		"/api/p/00000000/workspace":                        404, // not a registered project
		"/api/p/..%2F..%2Fconfig/workspace":                400,
		"/api/p/a.json/workspace":                          400,
		"/api/p/" + strings.Repeat("a", 65) + "/workspace": 400,
	} {
		for _, method := range []string{"GET", "PUT", "DELETE"} {
			if code, _ := do(method, path, "{}"); code != want {
				t.Errorf("%s %s = %d, want %d", method, path, code, want)
			}
		}
	}

	for range 2 {
		if code, _ := do("DELETE", url, ""); code != 204 {
			t.Errorf("delete = %d", code)
		}
	}
	if code, _ := do("GET", url, ""); code != 204 {
		t.Errorf("after delete = %d", code)
	}
}
