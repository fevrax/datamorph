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
	"github.com/fevrax/datamorph/apps/server/internal/meta"
)

func TestServerShareAlwaysEnabled(t *testing.T) {
	for _, tt := range []struct {
		name      string
		legacyEnv string
	}{
		{name: "default"},
		{name: "legacy-share-enabled-false", legacyEnv: "false"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if tt.legacyEnv != "" {
				t.Setenv("SHARE_ENABLED", tt.legacyEnv)
			}
			t.Setenv("DATABASE_URL", "sqlite::memory:")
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
			if info.Msg.Version != "test-version" ||
				!info.Msg.ShareEnabled ||
				info.Msg.ShareMaxBytes != meta.MaxShareBytes ||
				len(info.Msg.ShareTtls) != 4 ||
				info.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("unexpected server metadata: %+v", info.Msg)
			}
		})
	}
}

func TestServerRequiresDatabaseEvenWithLegacyShareDisabledEnv(t *testing.T) {
	t.Setenv("SHARE_ENABLED", "false")
	t.Setenv("DATABASE_URL", "postgres://127.0.0.1:1/unavailable")
	cfg, err := config.Load("")
	if err != nil {
		t.Fatal(err)
	}
	if _, cleanup, err := New(t.Context(), cfg, slog.New(slog.NewTextHandler(io.Discard, nil)), "test-version"); err == nil {
		cleanup()
		t.Fatal("expected database initialization error")
	}
}
