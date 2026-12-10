package main

import (
	"bytes"
	"encoding/base64"
	"path/filepath"
	"strings"
	"testing"

	"gorm.io/gorm"

	"github.com/fevrax/datamorph/apps/server/internal/platform/db"
)

func TestDeleteShareCommand(t *testing.T) {
	ctx := t.Context()
	dsn := "sqlite://" + filepath.Join(t.TempDir(), "command.db")
	t.Setenv("DATABASE_URL", dsn)
	if err := run(ctx, []string{"migrate", "up"}); err != nil {
		t.Fatal(err)
	}
	conn, err := db.Open(ctx, dsn, 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	pool, err := conn.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = pool.Close() }()
	for _, id := range []string{strings.Repeat("0", 32), base64.RawURLEncoding.EncodeToString(make([]byte, 16))} {
		row := map[string]any{"id": strings.Repeat("0", 32), "ciphertext": []byte{1}, "content_sha": bytes.Repeat([]byte{1}, 32), "access_hash": bytes.Repeat([]byte{2}, 32), "revoke_hash": bytes.Repeat([]byte{3}, 32), "size_bytes": 1, "created_at": conn.NowFunc(), "expires_at": conn.NowFunc()}
		if err := conn.Table("shares").Create(row).Error; err != nil {
			t.Fatal(err)
		}
		for range 2 {
			if err := run(ctx, []string{"share", "delete", id}); err != nil {
				t.Fatal(err)
			}
		}
		var found map[string]any
		if err := conn.Table("shares").Take(&found).Error; err != gorm.ErrRecordNotFound {
			t.Fatalf("expected physical deletion, got %v", err)
		}
	}
}
