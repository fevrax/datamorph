package db

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/glebarez/sqlite"
	mysqlDriver "github.com/go-sql-driver/mysql"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func Open(ctx context.Context, rawURL string, maxConns int, log *slog.Logger) (*gorm.DB, error) {
	dialect, err := dialector(rawURL)
	if err != nil {
		return nil, err
	}
	conn, err := gorm.Open(dialect, &gorm.Config{
		TranslateError:       true,
		DisableAutomaticPing: true,
		NowFunc:              func() time.Time { return time.Now().UTC() },
		Logger:               safeLogger{log: log, level: logger.Warn},
	})
	if err != nil {
		return nil, errors.New("database initialization failed")
	}
	pool, err := conn.DB()
	if err != nil {
		return nil, errors.New("database connection pool unavailable")
	}
	if dialect.Name() == "sqlite" {
		maxConns = 1
	}
	pool.SetMaxOpenConns(maxConns)
	pool.SetMaxIdleConns(maxConns)
	if err := pool.PingContext(ctx); err != nil {
		_ = pool.Close()
		return nil, errors.New("database connection failed")
	}
	return conn, nil
}

func dialector(rawURL string) (gorm.Dialector, error) {
	if rawURL == "sqlite::memory:" || strings.HasPrefix(rawURL, "sqlite://") {
		path := strings.TrimPrefix(rawURL, "sqlite://")
		if rawURL == "sqlite::memory:" || path == ":memory:" {
			path = ":memory:"
		} else {
			absolute, err := filepath.Abs(path)
			if err != nil || path == "" {
				return nil, errors.New("DATABASE_URL: invalid SQLite path")
			}
			if err := os.MkdirAll(filepath.Dir(absolute), 0700); err != nil {
				return nil, errors.New("database directory creation failed")
			}
			path = (&url.URL{Scheme: "file", Path: filepath.ToSlash(absolute)}).String()
		}
		return sqlite.Open(path + "?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)"), nil
	}
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Hostname() == "" {
		return nil, errors.New("DATABASE_URL: invalid database URL")
	}
	switch parsed.Scheme {
	case "postgres", "postgresql":
		return postgres.Open(rawURL), nil
	case "mysql":
		port := parsed.Port()
		if port == "" {
			port = "3306"
		}
		cfg := mysqlDriver.NewConfig()
		cfg.Net = "tcp"
		cfg.Addr = net.JoinHostPort(parsed.Hostname(), port)
		cfg.DBName = strings.TrimPrefix(parsed.Path, "/")
		if parsed.User != nil {
			cfg.User = parsed.User.Username()
			cfg.Passwd, _ = parsed.User.Password()
		}
		params := parsed.Query()
		params.Set("parseTime", "true")
		params.Set("loc", "UTC")
		dsn := cfg.FormatDSN() + "?" + params.Encode()
		return mysql.Open(dsn), nil
	default:
		return nil, errors.New("DATABASE_URL: unsupported database scheme")
	}
}

type safeLogger struct {
	log   *slog.Logger
	level logger.LogLevel
}

func (l safeLogger) LogMode(level logger.LogLevel) logger.Interface {
	l.level = level
	return l
}
func (safeLogger) Info(context.Context, string, ...any)  {}
func (safeLogger) Warn(context.Context, string, ...any)  {}
func (safeLogger) Error(context.Context, string, ...any) {}

func (safeLogger) ParamsFilter(_ context.Context, sql string, _ ...any) (string, []any) {
	return sql, nil
}

func (l safeLogger) Trace(ctx context.Context, start time.Time, _ func() (string, int64), err error) {
	if l.log == nil || l.level == logger.Silent {
		return
	}
	elapsed := time.Since(start)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		l.log.ErrorContext(ctx, "Database operation failed", "duration", elapsed)
	} else if elapsed >= 200*time.Millisecond && l.level >= logger.Warn {
		l.log.WarnContext(ctx, "Slow database operation", "duration", elapsed)
	}
}
