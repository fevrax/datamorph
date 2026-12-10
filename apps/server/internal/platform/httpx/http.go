package httpx

import (
	"context"
	"crypto/rand"
	"database/sql"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"time"
)

type clientIPKey struct{}

func ClientIP(ctx context.Context) string {
	ip, _ := ctx.Value(clientIPKey{}).(string)
	return ip
}

func clientIP(r *http.Request, trusted []netip.Prefix) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return "unknown"
	}
	isTrusted := func(address netip.Addr) bool {
		for _, prefix := range trusted {
			if prefix.Contains(address.Unmap()) {
				return true
			}
		}
		return false
	}
	forwarded := strings.Join(r.Header.Values("X-Forwarded-For"), ",")
	for forwarded != "" && isTrusted(ip) {
		previous, value := "", forwarded
		if index := strings.LastIndex(forwarded, ","); index >= 0 {
			previous, value = forwarded[:index], forwarded[index+1:]
		}
		next, err := netip.ParseAddr(strings.TrimSpace(value))
		if err != nil {
			break
		}
		ip, forwarded = next, previous
	}
	return ip.Unmap().String()
}

func Middleware(next http.Handler, log *slog.Logger, trusted []netip.Prefix) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := rand.Text()
		w.Header().Set("X-Request-ID", id)
		if strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/s/") {
			w.Header().Set("Cache-Control", "no-store")
		}
		start := time.Now()
		response := &statusResponse{ResponseWriter: w}
		defer func() {
			if recovered := recover(); recovered != nil {
				log.Error("HTTP handler panicked", "request_id", id)
				if response.status == 0 {
					http.Error(response, "internal server error", http.StatusInternalServerError)
				}
			}
			status := response.status
			if status == 0 {
				status = http.StatusOK
			}
			log.Info("HTTP request", "request_id", id, "status", status, "duration", time.Since(start))
		}()
		ctx := context.WithValue(r.Context(), clientIPKey{}, clientIP(r, trusted))
		limit := int64(64 << 10)
		switch {
		case strings.HasPrefix(r.URL.Path, "/api/datamorph.share.v1.ShareService/"):
			limit = 2 << 20
		case strings.HasPrefix(r.URL.Path, "/api/ai/"):
			// The AI proxy performs its own size checks and returns JSON errors.
			next.ServeHTTP(response, r.WithContext(ctx))
			return
		}
		if r.ContentLength > limit {
			http.Error(response, "request too large", http.StatusRequestEntityTooLarge)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, limit)
		next.ServeHTTP(response, r.WithContext(ctx))
	})
}

type statusResponse struct {
	http.ResponseWriter
	status int
}

func (w *statusResponse) Unwrap() http.ResponseWriter { return w.ResponseWriter }
func (w *statusResponse) WriteHeader(status int) {
	if status >= 200 && w.status == 0 {
		w.status = status
	}
	w.ResponseWriter.WriteHeader(status)
}
func (w *statusResponse) Write(p []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	return w.ResponseWriter.Write(p)
}

func Health(pool *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if pool != nil {
			ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
			defer cancel()
			if err := pool.PingContext(ctx); err != nil {
				http.Error(w, "database unavailable", http.StatusServiceUnavailable)
				return
			}
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok\n"))
	}
}
