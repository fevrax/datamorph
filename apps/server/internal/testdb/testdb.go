// Package testdb opens isolated databases for integration tests.
package testdb

import (
	"net"
	"net/url"
	"os"
	"testing"

	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/mysql"
	"github.com/testcontainers/testcontainers-go/modules/postgres"
	"gorm.io/gorm"

	"github.com/fevrax/datamorph/apps/server/internal/platform/db"
)

func Open(t *testing.T, dialect string) *gorm.DB {
	t.Helper()
	ctx := t.Context()
	dsn := "sqlite::memory:"
	if dialect != "sqlite" && os.Getenv("DATAMORPH_TEST_CONTAINERS") != "1" {
		t.Skip("set DATAMORPH_TEST_CONTAINERS=1 to run database containers")
	}
	switch dialect {
	case "postgres":
		c, err := postgres.Run(ctx, "postgres:17-alpine", postgres.WithDatabase("datamorph"), postgres.WithUsername("datamorph"), postgres.WithPassword("datamorph-test"), postgres.BasicWaitStrategies())
		testcontainers.CleanupContainer(t, c)
		if err != nil {
			t.Fatal(err)
		}
		dsn, err = c.ConnectionString(ctx, "sslmode=disable")
		if err != nil {
			t.Fatal(err)
		}
	case "mysql":
		c, err := mysql.Run(ctx, "mysql:8.0", mysql.WithDatabase("datamorph"), mysql.WithUsername("datamorph"), mysql.WithPassword("datamorph-test"))
		testcontainers.CleanupContainer(t, c)
		if err != nil {
			t.Fatal(err)
		}
		host, err := c.Host(ctx)
		if err != nil {
			t.Fatal(err)
		}
		port, err := c.MappedPort(ctx, "3306/tcp")
		if err != nil {
			t.Fatal(err)
		}
		dsn = (&url.URL{Scheme: "mysql", Host: net.JoinHostPort(host, port.Port()), Path: "/datamorph", User: url.UserPassword("datamorph", "datamorph-test")}).String()
	case "sqlite":
	default:
		t.Fatalf("unsupported test dialect %s", dialect)
	}
	connection, err := db.Open(ctx, dsn, 4, nil)
	if err != nil {
		t.Fatal(err)
	}
	pool, err := connection.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = pool.Close() })
	return connection
}
