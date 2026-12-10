package app

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"net/http"
	"net/netip"
	"time"

	"buf.build/go/protovalidate"
	"connectrpc.com/grpchealth"
	"connectrpc.com/grpcreflect"
	"gorm.io/gorm"

	"github.com/fevrax/datamorph/apps/server/internal/aiproxy"
	"github.com/fevrax/datamorph/apps/server/internal/config"
	"github.com/fevrax/datamorph/apps/server/internal/gen/datamorph/meta/v1/metav1connect"
	"github.com/fevrax/datamorph/apps/server/internal/gen/datamorph/share/v1/sharev1connect"
	"github.com/fevrax/datamorph/apps/server/internal/meta"
	"github.com/fevrax/datamorph/apps/server/internal/migrations"
	"github.com/fevrax/datamorph/apps/server/internal/platform/connectx"
	"github.com/fevrax/datamorph/apps/server/internal/platform/db"
	"github.com/fevrax/datamorph/apps/server/internal/platform/httpx"
	"github.com/fevrax/datamorph/apps/server/internal/platform/migrate"
	"github.com/fevrax/datamorph/apps/server/internal/platform/ratelimit"
	"github.com/fevrax/datamorph/apps/server/internal/share"
	"github.com/fevrax/datamorph/apps/server/internal/webui"
)

func Migrations(ctx context.Context, conn *gorm.DB) (*migrate.Engine, error) {
	return migrate.New(ctx, conn, migrations.All()...)
}

func New(ctx context.Context, cfg config.Config, log *slog.Logger, version string) (http.Handler, func(), error) {
	var pool *sql.DB
	var conn *gorm.DB
	var stopJobs func()
	closeDB := func() {
		if stopJobs != nil {
			stopJobs()
		}
		if pool != nil {
			_ = pool.Close()
		}
	}
	if cfg.Share.Enabled {
		var err error
		conn, err = db.Open(ctx, cfg.Database.URL, cfg.Database.MaxConns, log)
		if err != nil {
			return nil, closeDB, err
		}
		pool, _ = conn.DB()
		if cfg.Database.MigrateOnStart {
			engine, err := Migrations(ctx, conn)
			if err != nil {
				closeDB()
				return nil, closeDB, errors.New("database migration failed")
			}
			if _, err := engine.Up(ctx); err != nil {
				closeDB()
				return nil, closeDB, errors.New("database migration failed")
			}
		}
	}
	validator, err := protovalidate.New()
	if err != nil {
		closeDB()
		return nil, closeDB, err
	}
	rpc := http.NewServeMux()
	rpc.Handle(metav1connect.NewMetaServiceHandler(meta.Service{Version: version, ShareEnabled: cfg.Share.Enabled}, connectx.Interceptors(validator, nil)))
	sharing := share.New(conn, cfg.Share.MaxRecords, cfg.Share.MaxTotalBytes)
	if conn != nil {
		if err := sharing.RefreshCapacity(ctx); err != nil {
			closeDB()
			return nil, closeDB, errors.New("share schema unavailable: run datamorph migrate up")
		}
		stopJobs = sharing.StartJobs(ctx, log)
	}
	limits := map[string]*ratelimit.Limiter{
		sharev1connect.ShareServiceCreateShareProcedure: ratelimit.New(8192, 10, time.Minute),
	}
	rpc.Handle(sharev1connect.NewShareServiceHandler(sharing, connectx.Interceptors(validator, limits)))
	mux := http.NewServeMux()
	mux.Handle("/api/ai/", aiproxy.New(cfg.AI.BaseURL, cfg.AI.APIKey, cfg.AI.Models))
	mux.Handle("/api/", http.StripPrefix("/api", rpc))
	mux.Handle("GET /healthz", httpx.Health(nil))
	mux.Handle("GET /readyz", httpx.Health(pool))
	services := []string{metav1connect.MetaServiceName, sharev1connect.ShareServiceName}
	mux.Handle(grpchealth.NewHandler(grpchealth.NewStaticChecker(services...)))
	if cfg.Dev.Reflection {
		reflector := grpcreflect.NewStaticReflector(services...)
		mux.Handle(grpcreflect.NewHandlerV1(reflector))
		mux.Handle(grpcreflect.NewHandlerV1Alpha(reflector))
	}
	mux.Handle("/", webui.Embedded())
	trusted := make([]netip.Prefix, 0, len(cfg.Server.TrustedProxies))
	for _, text := range cfg.Server.TrustedProxies {
		prefix, err := netip.ParsePrefix(text)
		if err != nil {
			closeDB()
			return nil, closeDB, err
		}
		trusted = append(trusted, prefix)
	}
	return httpx.Middleware(mux, log, trusted), closeDB, nil
}
