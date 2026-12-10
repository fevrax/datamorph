package migrate_test

import (
	"errors"
	"path/filepath"
	"testing"
	"time"

	"gorm.io/gorm"

	"github.com/fevrax/datamorph/apps/server/internal/platform/db"
	"github.com/fevrax/datamorph/apps/server/internal/platform/jobs"
	"github.com/fevrax/datamorph/apps/server/internal/platform/migrate"
)

func TestSQLiteMigrationsAndLease(t *testing.T) {
	ctx := t.Context()
	conn, err := db.Open(ctx, "sqlite://"+filepath.Join(t.TempDir(), "test.db"), 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	pool, err := conn.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = pool.Close() })
	migration := migrate.Migration{
		Version: 1,
		Up:      func(tx *gorm.DB) error { return tx.Migrator().CreateTable(&jobs.Lease{}) },
		Down:    func(tx *gorm.DB) error { return tx.Migrator().DropTable(&jobs.Lease{}) },
	}
	failing := migration
	failing.Up = func(tx *gorm.DB) error {
		if err := migration.Up(tx); err != nil {
			return err
		}
		return errors.New("abort migration")
	}
	engine, err := migrate.New(ctx, conn, failing)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := engine.Up(ctx); err == nil || conn.Migrator().HasTable(&jobs.Lease{}) {
		t.Fatal("failed migration must roll back its DDL")
	}
	engine, err = migrate.New(ctx, conn, migration)
	if err != nil {
		t.Fatal(err)
	}
	for _, count := range []int{1, 0} {
		results, err := engine.Up(ctx)
		if err != nil || len(results) != count {
			t.Fatalf("up: want %d results, got %d (%v)", count, len(results), err)
		}
	}
	now := time.Now().UTC()
	if ok, err := jobs.Acquire(ctx, conn, "test", "a", now, time.Minute); !ok || err != nil {
		t.Fatalf("first lease: got %v (%v)", ok, err)
	}
	if ok, err := jobs.Acquire(ctx, conn, "test", "b", now, time.Minute); ok || err != nil {
		t.Fatalf("competing lease: got %v (%v)", ok, err)
	}
	if ok, err := jobs.Acquire(ctx, conn, "test", "b", now.Add(2*time.Minute), time.Minute); !ok || err != nil {
		t.Fatalf("expired lease: got %v (%v)", ok, err)
	}
	if _, err := engine.Down(ctx); err != nil || conn.Migrator().HasTable(&jobs.Lease{}) {
		t.Fatalf("down failed: %v", err)
	}
}
