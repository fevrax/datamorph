package webui

import (
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestRoutesAndCaching(t *testing.T) {
	h := handler(fstest.MapFS{
		"dist/client/index.html":       {Data: []byte("main app")},
		"dist/client/assets/client.js": {Data: []byte("client asset")},
		"dist/client/sw.js":            {Data: []byte("service worker")},
	})
	for _, tt := range []struct {
		path, body, cache, referrer, nosniff string
		status                               int
	}{
		{"/", "main app", "no-store", "", "", 200},
		{"/editor", "main app", "no-store", "", "", 200},
		{"/assets/client.js", "client asset", "immutable", "", "", 200},
		{"/assets/missing.js", "404", "", "", "nosniff", 404},
		{"/sw.js", "service worker", "no-store", "", "", 200},
		{"/s", "main app", "no-store", "no-referrer", "nosniff", 200},
		{"/s/", "main app", "no-store", "no-referrer", "nosniff", 200},
	} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", tt.path, nil))
		if w.Code != tt.status ||
			!strings.Contains(w.Body.String(), tt.body) ||
			!strings.Contains(w.Header().Get("Cache-Control"), tt.cache) ||
			w.Header().Get("Referrer-Policy") != tt.referrer ||
			w.Header().Get("X-Content-Type-Options") != tt.nosniff {
			t.Fatalf("%s: %d cache=%q referrer=%q nosniff=%q body=%q",
				tt.path, w.Code, w.Header().Get("Cache-Control"), w.Header().Get("Referrer-Policy"), w.Header().Get("X-Content-Type-Options"), w.Body.String())
		}
	}
}
