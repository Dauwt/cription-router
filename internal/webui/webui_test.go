package webui

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestSiteServesFilesAndFallsBackToIndex(t *testing.T) {
	site, ok := newSite(fstest.MapFS{
		"index.html":      {Data: []byte("<html>app</html>")},
		"assets/app-1.js": {Data: []byte("console.log(1)")},
		"favicon.svg":     {Data: []byte("<svg/>")},
		"assets/nested/x": {Data: []byte("x")},
	}, true)
	if !ok {
		t.Fatal("expected index.html to load")
	}

	for _, tc := range []struct {
		method, path string
		status       int
		body, cache  string
	}{
		{http.MethodGet, "/ui/", 200, "app", "no-cache"},
		{http.MethodGet, "/ui/accounts/42", 200, "app", "no-cache"},
		{http.MethodGet, "/ui/assets/app-1.js", 200, "console.log", "immutable"},
		{http.MethodGet, "/ui/favicon.svg", 200, "svg", "no-cache"},
		{http.MethodGet, "/ui/assets/gone.js", 404, "", ""},
		{http.MethodGet, "/ui/../../etc/passwd", 200, "app", "no-cache"}, // cleaned to a client route, never escapes the FS
		{http.MethodGet, "/ui/assets", 200, "app", "no-cache"},
		{http.MethodHead, "/ui/", 200, "", "no-cache"},
		{http.MethodPost, "/ui/", 405, "", ""},
	} {
		req := httptest.NewRequest(tc.method, tc.path, nil)
		resp := httptest.NewRecorder()
		site.ServeHTTP(resp, req)
		if resp.Code != tc.status {
			t.Fatalf("%s %s: status %d, want %d", tc.method, tc.path, resp.Code, tc.status)
		}
		if tc.body != "" && !strings.Contains(resp.Body.String(), tc.body) {
			t.Fatalf("%s: body %q", tc.path, resp.Body)
		}
		if tc.cache != "" && !strings.Contains(resp.Header().Get("Cache-Control"), tc.cache) {
			t.Fatalf("%s: cache-control %q", tc.path, resp.Header().Get("Cache-Control"))
		}
		if resp.Header().Get("X-Frame-Options") != "DENY" && tc.status != 405 {
			t.Fatalf("%s: missing security headers", tc.path)
		}
	}
}

func TestNewAlwaysHasAnIndex(t *testing.T) {
	site := New()
	resp := httptest.NewRecorder()
	site.ServeHTTP(resp, httptest.NewRequest(http.MethodGet, "/ui/", nil))
	if resp.Code != http.StatusOK || resp.Body.Len() == 0 {
		t.Fatalf("embedded UI: %d", resp.Code)
	}
}
