package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeConfig(t *testing.T, yaml string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "config.yaml")
	if err := os.WriteFile(path, []byte(yaml), 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestConfigPrecedence(t *testing.T) {
	fallback := writeConfig(t, "database:\n  url: sqlite://fallback.db\n")
	explicit := writeConfig(t, "database:\n  url: sqlite://explicit.db\n  max_conns: 6\nshare:\n  enabled: false\n")
	t.Setenv("CONFIG_FILE", fallback)
	cfg, err := Load("")
	if err != nil || cfg.Database.URL != "sqlite://fallback.db" {
		t.Fatalf("CONFIG_FILE failed: %v", err)
	}
	cfg, err = Load(explicit)
	if err != nil || cfg.Database.URL != "sqlite://explicit.db" || cfg.Database.MaxConns != 6 || cfg.Share.Enabled {
		t.Fatalf("explicit config failed: %v", err)
	}
	t.Setenv("DATABASE_URL", "sqlite::memory:")
	t.Setenv("SHARE_ENABLED", "true")
	t.Setenv("TRUSTED_PROXIES", "127.0.0.1/32, ::1/128")
	cfg, err = Load(explicit)
	if err != nil || cfg.Database.URL != "sqlite::memory:" || !cfg.Share.Enabled || len(cfg.Server.TrustedProxies) != 2 {
		t.Fatalf("environment override failed: %v", err)
	}
	if cfg.Server.ListenAddr != ":13200" || cfg.Share.MaxTotalBytes != 1<<30 || !cfg.Database.MigrateOnStart {
		t.Fatal("missing defaults")
	}
}

func TestInvalidConfig(t *testing.T) {
	for _, tt := range []struct{ name, input, field string }{
		{"unknown", "database:\n  credential: secret-value\n", "credential"},
		{"scheme", "database:\n  url: unsupported://root:secret-value@host/db\n", "DATABASE_URL"},
		{"proxy", "server:\n  trusted_proxies: [secret-value]\n", "TRUSTED_PROXIES"},
		{"AI key", "ai:\n  base_url: https://api.example.com/v1\n  api_key: 'secret-value value'\n", "OPENAI_API_KEY"},
		{"AI URL", "ai:\n  base_url: http://secret-value\n", "OPENAI_BASE_URL"},
		{"type error", "database:\n  max_conns: secret-value\n", "CONFIG_FILE"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			_, err := Load(writeConfig(t, tt.input))
			if err == nil || !strings.Contains(err.Error(), tt.field) || strings.Contains(err.Error(), "secret-value") {
				t.Fatalf("expected redacted field error, got %v", err)
			}
		})
	}
}
