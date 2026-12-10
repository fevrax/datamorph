package ratelimit

import (
	"testing"
	"time"
)

func TestRateAndBoundedKeys(t *testing.T) {
	limit := New(2, 5, time.Minute)
	now := time.Now()
	for range 5 {
		if retry := limit.Wait("a", now); retry != 0 {
			t.Fatalf("initial burst should be accepted, retry=%d", retry)
		}
	}
	for range 3 {
		if retry := limit.Wait("a", now); retry != 12 {
			t.Fatalf("retry=%d, want 12", retry)
		}
	}
	if retry := limit.Wait("a", now.Add(12*time.Second)); retry != 0 {
		t.Fatalf("token should be replenished, retry=%d", retry)
	}
	limit.Wait("b", now)
	limit.Wait("c", now)
	if limit.keys.Len() != 2 || limit.keys.Contains("a") {
		t.Fatal("limiter cache should evict its least recently used key")
	}
}
