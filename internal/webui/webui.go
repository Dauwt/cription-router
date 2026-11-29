// Package webui serves the Cription Router management UI that is compiled into the binary.
//
// The frontend lives in web/ and builds into assets/dist. When the build output is
// missing (for example a plain `go build` without running the frontend build first),
// a placeholder page explains how to build it instead of returning 404.
package webui

import (
	"embed"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

// BasePath is the URL prefix the UI is served under.
const BasePath = "/ui/"

//go:embed all:assets
var embedded embed.FS

const securityPolicy = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
	"connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"

// Site is an http.Handler that serves a single-page app from an fs.FS.
type Site struct {
	files fs.FS
	index []byte
	built bool
}

// New returns the embedded UI, falling back to the placeholder page when no build is present.
func New() *Site {
	if dist, err := fs.Sub(embedded, "assets/dist"); err == nil {
		if site, ok := newSite(dist, true); ok {
			return site
		}
	}
	placeholder, _ := fs.Sub(embedded, "assets/placeholder")
	site, _ := newSite(placeholder, false)
	return site
}

func newSite(files fs.FS, built bool) (*Site, bool) {
	index, err := fs.ReadFile(files, "index.html")
	if err != nil {
		return &Site{files: files, built: built}, false
	}
	return &Site{files: files, index: index, built: built}, true
}

// Built reports whether the real frontend build is embedded (false means placeholder).
func (s *Site) Built() bool { return s != nil && s.built }

// ServeHTTP serves static files under BasePath and falls back to index.html for client routes.
func (s *Site) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
		return
	}
	header := w.Header()
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("X-Frame-Options", "DENY")
	header.Set("Referrer-Policy", "no-referrer")
	header.Set("Content-Security-Policy", securityPolicy)

	name := strings.TrimPrefix(path.Clean("/"+strings.TrimPrefix(r.URL.Path, BasePath)), "/")
	if name != "" && name != "index.html" {
		if info, err := fs.Stat(s.files, name); err == nil && !info.IsDir() {
			if strings.HasPrefix(name, "assets/") {
				// Vite fingerprints everything under assets/, so it can be cached forever.
				header.Set("Cache-Control", "public, max-age=31536000, immutable")
			} else {
				header.Set("Cache-Control", "no-cache")
			}
			http.ServeFileFS(w, r, s.files, name)
			return
		}
		// A missing file with an extension is a real 404, not a client-side route.
		if path.Ext(name) != "" {
			http.NotFound(w, r)
			return
		}
	}

	header.Set("Cache-Control", "no-cache")
	header.Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(s.index)
	}
}
