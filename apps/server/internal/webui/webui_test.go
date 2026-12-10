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
		"dist/viewer/index.html":       {Data: []byte("viewer")},
	})
	for _, tt := range []struct {
		path, body, cache string
		status            int
	}{
		{"/", "main app", "no-store", 200}, {"/editor", "main app", "no-store", 200},
		{"/assets/client.js", "client asset", "immutable", 200}, {"/assets/missing.js", "404", "", 404},
		{"/sw.js", "service worker", "no-store", 200}, {"/s/", "viewer", "no-store", 200},
		{"/s/sw.js", "404", "no-store", 404},
	} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", tt.path, nil))
		if w.Code != tt.status || !strings.Contains(w.Body.String(), tt.body) || !strings.Contains(w.Header().Get("Cache-Control"), tt.cache) {
			t.Fatalf("%s: %d %s %q", tt.path, w.Code, w.Header().Get("Cache-Control"), w.Body.String())
		}
	}
}
