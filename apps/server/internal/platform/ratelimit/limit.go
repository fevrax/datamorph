package ratelimit

import (
	"sync"
	"time"

	lru "github.com/hashicorp/golang-lru/v2"
	"golang.org/x/time/rate"
)

type Limiter struct {
	mu    sync.Mutex
	keys  *lru.Cache[string, *rate.Limiter]
	rate  rate.Limit
	burst int
}

func New(capacity, requests int, window time.Duration) *Limiter {
	keys, err := lru.New[string, *rate.Limiter](capacity)
	if err != nil {
		panic(err)
	}
	return &Limiter{keys: keys, rate: rate.Every(window / time.Duration(requests)), burst: requests}
}

// Wait returns zero for admitted requests or an integral retry delay in seconds.
func (l *Limiter) Wait(key string, now time.Time) int64 {
	return l.check(key, now, true)
}

// RetryAfter checks whether a token is available without consuming it.
func (l *Limiter) RetryAfter(key string, now time.Time) int64 {
	return l.check(key, now, false)
}

func (l *Limiter) check(key string, now time.Time, consume bool) int64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	bucket, found := l.keys.Get(key)
	if !found && !consume {
		return 0
	}
	if !found {
		bucket = rate.NewLimiter(l.rate, l.burst)
		l.keys.Add(key, bucket)
	}
	reservation := bucket.ReserveN(now, 1)
	delay := reservation.DelayFrom(now)
	if delay <= 0 {
		if !consume {
			reservation.CancelAt(now)
		}
		return 0
	}
	reservation.CancelAt(now)
	return int64((delay-1)/time.Second + 1)
}
