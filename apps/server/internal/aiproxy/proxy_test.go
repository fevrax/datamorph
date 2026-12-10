package aiproxy

import (
	"bufio"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestProxyGuards(t *testing.T) {
	target, _ := url.Parse("https://example.invalid/v1")
	configured := newProxy(target, "site-key", []string{"one", "two"}, nil)
	for _, tt := range []struct {
		method, path, origin, body string
		status                     int
	}{
		{"GET", "unknown", "", "", 404}, {"POST", "models", "", "", 405},
		{"GET", "models", "https://other.invalid", "", 403}, {"GET", "models", "", "", 200},
		{"POST", "responses", "", strings.Repeat("x", bodyLimit+1), 413},
	} {
		r := httptest.NewRequest(tt.method, routePrefix+tt.path, strings.NewReader(tt.body))
		r.Header.Set("Origin", tt.origin)
		w := httptest.NewRecorder()
		configured.ServeHTTP(w, r)
		if w.Code != tt.status || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s %s: got %d, want %d", tt.method, tt.path, w.Code, tt.status)
		}
		if tt.status == 200 && !strings.Contains(w.Body.String(), `"id":"two"`) {
			t.Fatal("missing configured model")
		}
	}
	w := httptest.NewRecorder()
	New("", "", nil).ServeHTTP(w, httptest.NewRequest("GET", routePrefix+"models", nil))
	if w.Code != 503 {
		t.Fatalf("disabled proxy: %d", w.Code)
	}
}

func TestProxyStreamsAndLimitsConcurrency(t *testing.T) {
	release := make(chan struct{})
	defer close(release)
	upstream := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer site-key" || r.Header.Get("Cookie") != "" || r.URL.Path != "/v1/responses" {
			t.Error("incorrect upstream request")
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = fmt.Fprint(w, "data: first\n\n")
		w.(http.Flusher).Flush()
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	defer upstream.Close()
	target, _ := url.Parse(upstream.URL + "/v1")
	front := httptest.NewServer(newProxy(target, "site-key", nil, upstream.Client().Transport))
	defer front.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	for i := range 3 {
		r, _ := http.NewRequestWithContext(ctx, "POST", front.URL+routePrefix+"responses", strings.NewReader(`{}`))
		r.Header.Set("Cookie", "private=true")
		resp, err := front.Client().Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = resp.Body.Close() }()
		if i == 2 {
			if resp.StatusCode != 429 {
				t.Fatalf("third concurrent response: %d", resp.StatusCode)
			}
			continue
		}
		line, err := bufio.NewReader(resp.Body).ReadString('\n')
		if err != nil || line != "data: first\n" {
			t.Fatalf("incorrect streamed data: %q (%v)", line, err)
		}
	}
}
