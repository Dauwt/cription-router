package api

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestOAuthCallbackPage(t *testing.T) {
	s := newTestServer(t)
	get := func(path string) *httptest.ResponseRecorder {
		t.Helper()
		resp := httptest.NewRecorder()
		s.engine.ServeHTTP(resp, httptest.NewRequest(http.MethodGet, path, nil))
		return resp
	}

	for _, tc := range []struct {
		name, path   string
		status       int
		want, reject []string
	}{
		{
			name: "signed in", path: "/anthropic/callback?code=abc&state=st-1", status: 200,
			want:   []string{"You&#39;re <i>signed in</i>", "Claude Code", "window.close()", "Closing in 5 s"},
			reject: []string{"didn&#39;t"},
		},
		{
			name: "cancelled", path: "/codex/callback?error=access_denied&state=st-2", status: 200,
			want:   []string{"didn&#39;t <i>finish</i>", "was cancelled"},
			reject: []string{"signed in", "Closing in"},
		},
		{
			name: "provider error is escaped", path: "/antigravity/callback?state=st-3&error=" + url.QueryEscape(`<script>alert(1)</script>`), status: 200,
			want:   []string{"&lt;script&gt;alert(1)&lt;/script&gt;"},
			reject: []string{"<script>alert(1)"},
		},
		{
			name: "no state", path: "/anthropic/callback?code=abc", status: 200,
			want: []string{"<i>incomplete</i>"},
		},
		{
			name: "devin without code", path: "/devin/callback?state=x", status: 400,
			want: []string{"<i>incomplete</i>", "Devin"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resp := get(tc.path)
			body := resp.Body.String()
			if resp.Code != tc.status || !strings.HasPrefix(resp.Header().Get("Content-Type"), "text/html") {
				t.Fatalf("status=%d type=%q", resp.Code, resp.Header().Get("Content-Type"))
			}
			if resp.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("callback page must not be cached")
			}
			for _, w := range tc.want {
				if !strings.Contains(body, w) {
					t.Errorf("missing %q in:\n%s", w, body)
				}
			}
			for _, r := range tc.reject {
				if strings.Contains(body, r) {
					t.Errorf("unexpected %q", r)
				}
			}
		})
	}
}
