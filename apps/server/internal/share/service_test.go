package share

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	sharev1 "github.com/fevrax/datamorph/apps/server/internal/gen/datamorph/share/v1"
	"github.com/fevrax/datamorph/apps/server/internal/migrations"
	"github.com/fevrax/datamorph/apps/server/internal/platform/jobs"
	"github.com/fevrax/datamorph/apps/server/internal/platform/migrate"
	"github.com/fevrax/datamorph/apps/server/internal/testdb"
)

func TestShareLifecycle(t *testing.T) {
	for _, dialect := range []string{"sqlite", "postgres", "mysql"} {
		t.Run(dialect, func(t *testing.T) {
			ctx := t.Context()
			db := testdb.Open(t, dialect)
			engine, err := migrate.New(ctx, db, migrations.All()...)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := engine.Up(ctx); err != nil {
				t.Fatal(err)
			}
			s := New(db, 1, 1200000)
			now := time.Now().UTC().Truncate(time.Microsecond)
			s.now = func() time.Time { return now }
			access, revoke := bytes.Repeat([]byte{1}, 32), bytes.Repeat([]byte{2}, 32)
			accessHash, revokeHash := sha256.Sum256(access), sha256.Sum256(revoke)
			request := &sharev1.CreateShareRequest{Id: make([]byte, 16), Ciphertext: bytes.Repeat([]byte{3}, 1200000), AccessHash: accessHash[:], RevokeHash: revokeHash[:], Ttl: sharev1.ShareTTL_SHARE_TTL_1H}
			original, err := s.CreateShare(ctx, connect.NewRequest(request))
			if err != nil {
				t.Fatal(err)
			}
			again, err := s.CreateShare(ctx, connect.NewRequest(request))
			if err != nil || !again.Msg.Replayed || !again.Msg.ExpiresAt.AsTime().Equal(original.Msg.ExpiresAt.AsTime()) {
				t.Fatalf("idempotent create: %v", err)
			}
			request.Ttl = sharev1.ShareTTL_SHARE_TTL_1D
			if _, err := s.CreateShare(ctx, connect.NewRequest(request)); !errors.Is(err, conflict) {
				t.Fatalf("changed TTL: %v", err)
			}
			request.Id[0] = 1
			if _, err := s.CreateShare(ctx, connect.NewRequest(request)); !errors.Is(err, full) {
				t.Fatalf("capacity: %v", err)
			}
			request.Id[0] = 0
			response, err := s.ReadShare(ctx, connect.NewRequest(&sharev1.ReadShareRequest{Id: request.Id, AccessToken: access}))
			if err != nil || !bytes.Equal(response.Msg.Ciphertext, request.Ciphertext) {
				t.Fatalf("read: %v", err)
			}
			for i := range 6 {
				response, err := s.ReadShare(ctx, connect.NewRequest(&sharev1.ReadShareRequest{Id: request.Id, AccessToken: revoke}))
				if response != nil || i < 5 && !errors.Is(err, denied) || i == 5 && (err == nil || errors.Is(err, denied)) {
					t.Fatalf("invalid read %d: %v", i, err)
				}
			}
			if _, err := s.RevokeShare(ctx, connect.NewRequest(&sharev1.RevokeShareRequest{Id: request.Id, RevokeToken: access})); !errors.Is(err, denied) {
				t.Fatalf("wrong revoke token: %v", err)
			}
			for range 2 {
				if _, err := s.RevokeShare(ctx, connect.NewRequest(&sharev1.RevokeShareRequest{Id: request.Id, RevokeToken: revoke})); err != nil {
					t.Fatal(err)
				}
			}
			now = now.Add(time.Minute)
			if _, err := s.ReadShare(ctx, connect.NewRequest(&sharev1.ReadShareRequest{Id: request.Id, AccessToken: access})); !errors.Is(err, notFound) {
				t.Fatalf("revoked: %v", err)
			}
			request.Ciphertext = []byte("test ciphertext")
			if _, err := s.CreateShare(ctx, connect.NewRequest(request)); err != nil {
				t.Fatal(err)
			}
			now = now.Add(48 * time.Hour)
			if _, err := s.ReadShare(ctx, connect.NewRequest(&sharev1.ReadShareRequest{Id: request.Id, AccessToken: access})); !errors.Is(err, notFound) {
				t.Fatalf("expired: %v", err)
			}
			for i := 1; i <= cleanupBatch+1; i++ {
				record := Record{ID: fmt.Sprintf("%032x", i), Ciphertext: request.Ciphertext, ContentSHA: accessHash[:], AccessHash: accessHash[:], RevokeHash: revokeHash[:], SizeBytes: 10, CreatedAt: now.Add(-48 * time.Hour), ExpiresAt: now.Add(-time.Hour)}
				if _, err := s.repo.insert(ctx, &record); err != nil {
					t.Fatal(err)
				}
			}
			if err := s.repo.cleanup(ctx, now); err != nil {
				t.Fatal(err)
			}
			if _, err := s.repo.get(ctx, hex.EncodeToString(request.Id)); !errors.Is(err, gorm.ErrRecordNotFound) {
				t.Fatalf("cleanup: %v", err)
			}
			var count int64
			if err := db.Model(&Record{}).Count(&count).Error; err != nil || count != 0 {
				t.Fatalf("remaining records %d: %v", count, err)
			}
			if ok, err := jobs.Acquire(ctx, db, "cleanup", "one", now, time.Minute); err != nil || !ok {
				t.Fatalf("acquire: %v", err)
			}
			if ok, err := jobs.Acquire(ctx, db, "cleanup", "two", now, time.Minute); err != nil || ok {
				t.Fatalf("overlapping lease: %v", err)
			}
		})
	}
}
