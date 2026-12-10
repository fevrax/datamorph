package webui

import (
	"embed"
	"io"
	"io/fs"
	"net/http"
	"strings"
)

//go:embed all:dist
var bundles embed.FS

func Embedded() http.Handler {
	return handler(bundles)
}

func handler(bundles fs.FS) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if r.URL.Path == "/s" || r.URL.Path == "/s/" {
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			if serveFile(w, r, bundles, "dist/client/", "index.html") {
				return
			}
			http.NotFound(w, r)
			return
		}
		root, name := "dist/client/", strings.TrimPrefix(r.URL.Path, "/")
		if name == "" {
			name = "index.html"
		}
		if serveFile(w, r, bundles, root, name) {
			return
		}
		if !strings.HasPrefix(name, "assets/") && serveFile(w, r, bundles, root, "index.html") {
			return
		}
		http.NotFound(w, r)
	})
}

func serveFile(w http.ResponseWriter, r *http.Request, bundles fs.FS, root, name string) bool {
	if !fs.ValidPath(name) || name == "." {
		return false
	}
	file, err := bundles.Open(root + name)
	if err != nil {
		return false
	}
	defer func() { _ = file.Close() }()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return false
	}
	if root == "dist/client/" {
		switch {
		case strings.HasPrefix(name, "assets/"):
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		case name == "index.html" || name == "sw.js" || name == "manifest.webmanifest":
			w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		}
	}
	http.ServeContent(w, r, name, info.ModTime(), file.(io.ReadSeeker))
	return true
}
