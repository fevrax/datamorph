package httpx

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
)

func TestTrustedProxyAndRedactedLogs(t *testing.T) {
	var logs bytes.Buffer
	handler := Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(ClientIP(r.Context())))
	}), slog.New(slog.NewJSONHandler(&logs, nil)), []netip.Prefix{netip.MustParsePrefix("10.0.0.0/8")})
	for peer, want := range map[string]string{"10.0.1.2:42": "192.0.2.4", "192.0.2.5:42": "192.0.2.5"} {
		request := httptest.NewRequest("POST", "/api/example/share-id?secret=token", strings.NewReader("ciphertext"))
		request.RemoteAddr = peer
		request.Header.Set("X-Forwarded-For", "192.0.2.2, 192.0.2.4, 10.0.1.1")
		request.Header.Set("X-Request-ID", "unsafe-id")
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Body.String() != want || response.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("unexpected HTTP response: %s", response.Body.String())
		}
	}
	for _, secret := range []string{"share-id", "token", "ciphertext", "unsafe-id"} {
		if strings.Contains(logs.String(), secret) {
			t.Fatalf("request log leaked %q", secret)
		}
	}
}
