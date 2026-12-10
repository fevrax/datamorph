package migrations

import (
	"testing"

	"github.com/fevrax/datamorph/apps/server/internal/platform/migrate"
	"github.com/fevrax/datamorph/apps/server/internal/testdb"
)

func TestInitialSchema(t *testing.T) {
	for _, dialect := range []string{"sqlite", "postgres", "mysql"} {
		t.Run(dialect, func(t *testing.T) {
			db := testdb.Open(t, dialect)
			ctx := t.Context()
			engine, err := migrate.New(ctx, db, All()...)
			if err != nil {
				t.Fatal(err)
			}
			for _, want := range []int{1, 0} {
				result, err := engine.Up(ctx)
				if err != nil || len(result) != want {
					t.Fatalf("up: got %d migrations, want %d (%v)", len(result), want, err)
				}
			}
			if !db.Migrator().HasTable(&shareV1{}) || !db.Migrator().HasTable(&jobLeaseV1{}) || !db.Migrator().HasIndex(&shareV1{}, "idx_shares_expires_at") {
				t.Fatal("initial schema is incomplete")
			}
			if _, err := engine.Down(ctx); err != nil {
				t.Fatal(err)
			}
			if db.Migrator().HasTable(&shareV1{}) || db.Migrator().HasTable(&jobLeaseV1{}) {
				t.Fatal("tables survived down migration")
			}
			if result, err := engine.Up(ctx); err != nil || len(result) != 1 {
				t.Fatalf("reapply: %v (%v)", result, err)
			}
		})
	}
}
