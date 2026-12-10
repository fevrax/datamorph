package aiproxy

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/fevrax/datamorph/apps/server/internal/platform/httpx"
	"github.com/fevrax/datamorph/apps/server/internal/platform/ratelimit"
)

const bodyLimit = 1 << 20
const upstreamTimeout = 120 * time.Second
const routePrefix = "/api/ai/v1/"

func New(baseURL, key string, models []string) http.Handler {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.DialContext = (&net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}).DialContext
	transport.ResponseHeaderTimeout = upstreamTimeout
	transport.TLSHandshakeTimeout = 15 * time.Second
	target, err := url.Parse(baseURL)
	if err != nil || baseURL == "" || key == "" {
		target = nil
	}
	return newProxy(target, key, models, transport)
}

func newProxy(target *url.URL, key string, models []string, transport http.RoundTripper) http.Handler {
	proxy := &httputil.ReverseProxy{
		Transport: transport, FlushInterval: -1,
		Rewrite: func(request *httputil.ProxyRequest) {
			request.Out.URL.Path = strings.TrimPrefix(request.In.URL.Path, "/api/ai/v1")
			request.Out.URL.RawPath = ""
			request.SetURL(target)
			request.Out.Header.Del("Cookie")
			request.Out.Header.Set("Authorization", "Bearer "+key)
		},
		ModifyResponse: func(response *http.Response) error {
			response.Header.Del("Set-Cookie")
			response.Header.Set("Cache-Control", "no-store")
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			fail(w, http.StatusBadGateway, "AI upstream request failed")
		},
	}
	var mu sync.Mutex
	active := make(map[string]int)
	limit := ratelimit.New(4096, 4, 40*time.Second)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if target == nil {
			fail(w, http.StatusServiceUnavailable, "站点 AI 线路未配置，请使用私有API或联系管理员")
			return
		}
		var method string
		switch r.URL.Path {
		case routePrefix + "models":
			method = http.MethodGet
		case routePrefix + "responses", routePrefix + "chat/completions":
			method = http.MethodPost
		default:
			fail(w, http.StatusNotFound, "AI endpoint not found")
			return
		}
		if r.Method != method {
			w.Header().Set("Allow", method)
			fail(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		origin := r.Header.Get("Origin")
		if r.Header.Get("Sec-Fetch-Site") == "cross-site" ||
			(origin != "" && origin != "https://"+r.Host && origin != "http://"+r.Host) {
			fail(w, http.StatusForbidden, "cross-site access forbidden")
			return
		}
		if method == http.MethodGet && len(models) > 0 {
			writeModels(w, models)
			return
		}
		ip := httpx.ClientIP(r.Context())
		mu.Lock()
		if active[ip] >= 2 || limit.Wait(ip, time.Now()) > 0 {
			mu.Unlock()
			fail(w, http.StatusTooManyRequests, "too many AI requests")
			return
		}
		active[ip]++
		mu.Unlock()
		defer func() {
			mu.Lock()
			active[ip]--
			if active[ip] == 0 {
				delete(active, ip)
			}
			mu.Unlock()
		}()
		if r.ContentLength > bodyLimit {
			fail(w, http.StatusRequestEntityTooLarge, "AI request too large")
			return
		}
		if r.Body != nil && r.Body != http.NoBody {
			body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, bodyLimit))
			if err != nil {
				fail(w, http.StatusRequestEntityTooLarge, "AI request too large")
				return
			}
			r.Body = io.NopCloser(bytes.NewReader(body))
			r.ContentLength = int64(len(body))
		}
		ctx, cancel := context.WithCancel(r.Context())
		defer cancel()
		watchdog := time.AfterFunc(upstreamTimeout, cancel)
		defer watchdog.Stop()
		proxy.ServeHTTP(&streamResponse{ResponseWriter: w, watchdog: watchdog}, r.WithContext(ctx))
	})
}

type streamResponse struct {
	http.ResponseWriter
	watchdog *time.Timer
}

func (w *streamResponse) Unwrap() http.ResponseWriter { return w.ResponseWriter }
func (w *streamResponse) WriteHeader(status int) {
	w.watchdog.Reset(upstreamTimeout)
	w.ResponseWriter.WriteHeader(status)
}
func (w *streamResponse) Write(data []byte) (int, error) {
	w.watchdog.Reset(upstreamTimeout)
	return w.ResponseWriter.Write(data)
}

func fail(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]string{"message": message}})
}

func writeModels(w http.ResponseWriter, models []string) {
	data := make([]map[string]any, 0, len(models))
	for _, model := range models {
		data = append(data, map[string]any{"id": model, "object": "model", "created": 0, "owned_by": "site"})
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"object": "list", "data": data})
}
