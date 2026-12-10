package migrate

import (
	"context"
	"database/sql"
	"errors"
	"sync"
	"time"

	"github.com/gofrs/flock"
	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/lock"
	"gorm.io/gorm"
)

type Migration struct {
	Version int64
	Up      func(*gorm.DB) error
	Down    func(*gorm.DB) error
}

type Engine struct {
	mu       sync.Mutex
	provider *goose.Provider
	pool     *sql.DB
	mysql    bool
}

func New(ctx context.Context, db *gorm.DB, migrations ...Migration) (*Engine, error) {
	pool, err := db.DB()
	if err != nil {
		return nil, err
	}
	engine := &Engine{pool: pool, mysql: db.Dialector.Name() == "mysql"}
	if len(migrations) == 0 {
		return engine, nil
	}
	registered := make([]*goose.Migration, 0, len(migrations))
	for _, migration := range migrations {
		registered = append(registered, goose.NewGoMigration(migration.Version,
			adapt(db, engine.mysql, migration.Up), adapt(db, engine.mysql, migration.Down)))
	}
	options := []goose.ProviderOption{goose.WithDisableGlobalRegistry(true), goose.WithGoMigrations(registered...)}
	var dialect goose.Dialect
	switch db.Dialector.Name() {
	case "sqlite":
		dialect = goose.DialectSQLite3
		var sequence int
		var name, path string
		if err := pool.QueryRowContext(ctx, "PRAGMA database_list").Scan(&sequence, &name, &path); err != nil {
			return nil, err
		}
		if path != "" {
			options = append(options, goose.WithLocker(sqliteLocker{file: flock.New(path + ".migrate.lock")}))
		}
	case "postgres":
		dialect = goose.DialectPostgres
		locker, err := lock.NewPostgresSessionLocker()
		if err != nil {
			return nil, err
		}
		options = append(options, goose.WithSessionLocker(locker))
	case "mysql":
		dialect = goose.DialectMySQL
		options = append(options, goose.WithSessionLocker(mysqlLocker{}))
	default:
		return nil, errors.New("unsupported migration dialect")
	}
	engine.provider, err = goose.NewProvider(dialect, pool, nil, options...)
	return engine, err
}

func adapt(db *gorm.DB, noTx bool, fn func(*gorm.DB) error) *goose.GoFunc {
	if fn == nil {
		return nil
	}
	if noTx {
		return &goose.GoFunc{RunDB: func(ctx context.Context, _ *sql.DB) error {
			return fn(db.WithContext(ctx))
		}}
	}
	return &goose.GoFunc{RunTx: func(ctx context.Context, tx *sql.Tx) error {
		bound := db.Session(&gorm.Session{Context: ctx, NewDB: true, SkipDefaultTransaction: true})
		bound.ConnPool = tx
		bound.Statement.ConnPool = tx
		return fn(bound)
	}}
}

// MySQL holds its named lock on a separate connection during nontransactional DDL.
// Migration commands run before the application makes its pool available to handlers.
func (e *Engine) allowMigrationConnection() func() {
	if e.mysql && e.pool.Stats().MaxOpenConnections == 1 {
		e.pool.SetMaxOpenConns(2)
		return func() { e.pool.SetMaxOpenConns(1) }
	}
	return func() {}
}

func (e *Engine) Up(ctx context.Context) ([]*goose.MigrationResult, error) {
	if e.provider == nil {
		return nil, nil
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	restore := e.allowMigrationConnection()
	defer restore()
	return e.provider.Up(ctx)
}

func (e *Engine) Down(ctx context.Context) (*goose.MigrationResult, error) {
	if e.provider == nil {
		return nil, nil
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	restore := e.allowMigrationConnection()
	defer restore()
	return e.provider.Down(ctx)
}

func (e *Engine) Status(ctx context.Context) ([]*goose.MigrationStatus, error) {
	if e.provider == nil {
		return nil, nil
	}
	return e.provider.Status(ctx)
}

type sqliteLocker struct{ file *flock.Flock }

func (l sqliteLocker) Lock(ctx context.Context, _ *sql.DB) error {
	ok, err := l.file.TryLockContext(ctx, 100*time.Millisecond)
	if err == nil && !ok {
		return errors.New("SQLite migration lock unavailable")
	}
	return err
}
func (l sqliteLocker) Unlock(context.Context, *sql.DB) error { return l.file.Unlock() }

type mysqlLocker struct{}

func (mysqlLocker) SessionLock(ctx context.Context, conn *sql.Conn) error {
	return mysqlLockQuery(ctx, conn, "SELECT GET_LOCK(SHA2(CONCAT('datamorph:migrate:', DATABASE()), 256), 60)")
}
func (mysqlLocker) SessionUnlock(ctx context.Context, conn *sql.Conn) error {
	return mysqlLockQuery(ctx, conn, "SELECT RELEASE_LOCK(SHA2(CONCAT('datamorph:migrate:', DATABASE()), 256))")
}
func mysqlLockQuery(ctx context.Context, conn *sql.Conn, query string) error {
	var result sql.NullInt64
	if err := conn.QueryRowContext(ctx, query).Scan(&result); err != nil {
		return err
	}
	if !result.Valid || result.Int64 != 1 {
		return errors.New("MySQL migration lock operation failed")
	}
	return nil
}
