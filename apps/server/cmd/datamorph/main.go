package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/fevrax/datamorph/apps/server/internal/app"
	"github.com/fevrax/datamorph/apps/server/internal/config"
	"github.com/fevrax/datamorph/apps/server/internal/platform/db"
	"github.com/fevrax/datamorph/apps/server/internal/share"
)

var version = "dev"

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := run(ctx, os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string) error {
	var path string
	var commands []string
	for i := 0; i < len(args); i++ {
		if args[i] != "--config" {
			commands = append(commands, args[i])
			continue
		}
		i++
		if i == len(args) || args[i] == "" {
			return errors.New("--config requires a path")
		}
		path = args[i]
	}
	switch {
	case len(commands) == 1 && commands[0] == "version":
		fmt.Println(version)
		return nil
	case len(commands) == 3 && commands[0] == "share" && commands[1] == "delete":
	case len(commands) == 1 && commands[0] == "serve", len(commands) == 2 && commands[0] == "migrate" && (commands[1] == "up" || commands[1] == "status"):
	default:
		return errors.New("usage: datamorph [--config path] serve | migrate up | migrate status | share delete <id> | version")
	}
	cfg, err := config.Load(path)
	if err != nil {
		return err
	}
	var level slog.Level
	if err := level.UnmarshalText([]byte(cfg.Log.Level)); err != nil {
		return err
	}
	options := &slog.HandlerOptions{Level: level}
	var handler slog.Handler = slog.NewJSONHandler(os.Stderr, options)
	if cfg.Log.Format == "text" {
		handler = slog.NewTextHandler(os.Stderr, options)
	}
	log := slog.New(handler)
	if commands[0] == "serve" {
		return serve(ctx, cfg, log)
	}
	conn, err := db.Open(ctx, cfg.Database.URL, cfg.Database.MaxConns, log)
	if err != nil {
		return err
	}
	pool, err := conn.DB()
	if err != nil {
		return err
	}
	defer func() { _ = pool.Close() }()
	if commands[0] == "share" {
		removed, err := share.Delete(ctx, conn, commands[2])
		if err != nil {
			return err
		}
		if removed {
			fmt.Println("Share deleted")
		} else {
			fmt.Println("Share already absent")
		}
		return nil
	}
	engine, err := app.Migrations(ctx, conn)
	if err != nil {
		return errors.New("migration initialization failed")
	}
	if commands[1] == "up" {
		result, err := engine.Up(ctx)
		if err != nil {
			return errors.New("migration failed")
		}
		fmt.Printf("Applied migrations: %d\n", len(result))
		return nil
	}
	status, err := engine.Status(ctx)
	if err != nil {
		return errors.New("migration status unavailable")
	}
	for _, migration := range status {
		fmt.Printf("%d %s\n", migration.Source.Version, migration.State)
	}
	return nil
}

func serve(ctx context.Context, cfg config.Config, log *slog.Logger) error {
	handler, cleanup, err := app.New(ctx, cfg, log, version)
	if err != nil {
		return errors.New("server initialization failed: " + err.Error())
	}
	defer cleanup()
	protocols := new(http.Protocols)
	protocols.SetHTTP1(true)
	protocols.SetUnencryptedHTTP2(true)
	server := &http.Server{Addr: cfg.Server.ListenAddr, Handler: handler, Protocols: protocols, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second}
	done := make(chan error, 1)
	go func() { done <- server.ListenAndServe() }()
	log.Info("Datamorph listener started", "address", cfg.Server.ListenAddr)
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdown); err != nil {
			_ = server.Close()
			return err
		}
		return nil
	}
}
