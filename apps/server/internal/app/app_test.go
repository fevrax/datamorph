package app

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"connectrpc.com/connect"
	"github.com/fevrax/datamorph/apps/server/internal/config"
	metav1 "github.com/fevrax/datamorph/apps/server/internal/gen/datamorph/meta/v1"
	"github.com/fevrax/datamorph/apps/server/internal/gen/datamorph/meta/v1/metav1connect"
)

func TestServerModes(t *testing.T) {
	for _, mode := range []string{"true", "false"} {
		t.Run(mode, func(t *testing.T) {
			t.Setenv("SHARE_ENABLED", mode)
			t.Setenv("DATABASE_URL", "sqlite::memory:")
			if mode == "false" {
				t.Setenv("DATABASE_URL", "postgres://127.0.0.1:1/unavailable")
			}
			cfg, err := config.Load("")
			if err != nil {
				t.Fatal(err)
			}
			handler, cleanup, err := New(t.Context(), cfg, slog.New(slog.NewTextHandler(io.Discard, nil)), "test-version")
			if err != nil {
				t.Fatal(err)
			}
			defer cleanup()
			server := httptest.NewServer(handler)
			defer server.Close()
			for _, path := range []string{"/healthz", "/readyz"} {
				response, err := server.Client().Get(server.URL + path)
				if err != nil {
					t.Fatal(err)
				}
				_ = response.Body.Close()
				if response.StatusCode != http.StatusOK {
					t.Fatalf("%s: %d", path, response.StatusCode)
				}
			}
			client := metav1connect.NewMetaServiceClient(server.Client(), server.URL+"/api", connect.WithHTTPGet())
			info, err := client.GetServerInfo(context.Background(), connect.NewRequest(&metav1.GetServerInfoRequest{}))
			if err != nil {
				t.Fatal(err)
			}
			if info.Msg.Version != "test-version" || info.Msg.ShareEnabled != (mode == "true") || info.Header().Get("Cache-Control") != "no-store" {
				t.Fatal("unexpected server metadata")
			}
		})
	}
}
