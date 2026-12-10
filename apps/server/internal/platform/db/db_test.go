package db

import (
	"bytes"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"

	mysqlDriver "github.com/go-sql-driver/mysql"
	"gorm.io/driver/mysql"
)

func TestSQLite(t *testing.T) {
	for _, tt := range []struct{ name, url, journal string }{
		{"memory", "sqlite::memory:", "memory"},
		{"file", "sqlite://" + filepath.Join(t.TempDir(), "nested path", "data#test.db"), "wal"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			conn, err := Open(t.Context(), tt.url, 10, nil)
			if err != nil {
				t.Fatal(err)
			}
			pool, err := conn.DB()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = pool.Close() })
			if pool.Stats().MaxOpenConnections != 1 {
				t.Fatal("SQLite connection pool must be limited to one connection")
			}
			for key, want := range map[string]string{"journal_mode": tt.journal, "busy_timeout": "5000", "foreign_keys": "1"} {
				var got string
				if err := pool.QueryRowContext(t.Context(), "PRAGMA "+key).Scan(&got); err != nil || got != want {
					t.Fatalf("PRAGMA %s = %q, want %q (error %v)", key, got, want, err)
				}
			}
		})
	}
}

func TestDialectRouting(t *testing.T) {
	for link, want := range map[string]string{
		"postgres://localhost/data":                              "postgres",
		"postgresql://localhost/data":                            "postgres",
		"mysql://user:p%40ss@[::1]/db?parseTime=false&loc=Local": "mysql",
	} {
		dialect, err := dialector(link)
		if err != nil || dialect.Name() != want {
			t.Fatalf("dialect routing: want %s, got %v with %v", want, dialect, err)
		}
		if d, ok := dialect.(*mysql.Dialector); ok {
			cfg, err := mysqlDriver.ParseDSN(d.DSN)
			if err != nil || cfg.Addr != "[::1]:3306" || cfg.Passwd != "p@ss" || !cfg.ParseTime || cfg.Loc.String() != "UTC" {
				t.Fatalf("unexpected translated MySQL configuration: %v", err)
			}
		}
	}
	if _, err := dialector("unsupported://localhost/data"); err == nil {
		t.Fatal("unsupported schemes must be rejected")
	}
}

func TestDatabaseLogsOmitCredentialsAndQueryArguments(t *testing.T) {
	var output bytes.Buffer
	log := slog.New(slog.NewJSONHandler(&output, nil))
	const credential = "test-database-secret"
	_, err := Open(t.Context(), "postgres://redact:"+credential+"@127.0.0.1:1/redact", 1, log)
	if err == nil {
		t.Fatal("expected the database connection to fail")
	}
	conn, err := Open(t.Context(), "sqlite::memory:", 1, log)
	if err != nil {
		t.Fatal(err)
	}
	pool, err := conn.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = pool.Close() })
	secrets := []string{"test-share-id", "test-ciphertext", "test-access-token", "test-revoke-token"}
	args := []any{secrets[0], secrets[1], secrets[2], secrets[3]}
	err = conn.Exec("INSERT INTO unavailable_share_table VALUES (?, ?, ?, ?)", args...).Error
	if err == nil || !strings.Contains(output.String(), "Database operation failed") {
		t.Fatal("expected a logged database statement failure")
	}
	for _, secret := range append(secrets, credential, "unavailable_share_table") {
		if strings.Contains(output.String(), secret) {
			t.Fatal("database logs contain a statement or sensitive value")
		}
	}
}
