package share

import (
	"context"
	"crypto/rand"
	"log/slog"
	"sync"
	"time"

	"github.com/fevrax/datamorph/apps/server/internal/platform/jobs"
)

func (s *Service) StartJobs(parent context.Context, log *slog.Logger) func() {
	ctx, cancel := context.WithCancel(parent)
	owner := rand.Text()
	var group sync.WaitGroup
	group.Go(func() { jobs.Run(ctx, log, "share-capacity", time.Minute, s.RefreshCapacity) })
	group.Go(func() {
		jobs.Run(ctx, log, "share-cleanup", time.Hour, func(ctx context.Context) error {
			now := s.now().UTC()
			const lease = time.Hour
			acquired, err := jobs.Acquire(ctx, s.repo.db, "share-cleanup", owner, now, lease)
			if err != nil || !acquired {
				return err
			}
			deadline, cancel := context.WithTimeout(ctx, lease-time.Minute)
			defer cancel()
			return s.repo.cleanup(deadline, now)
		})
	})
	return func() { cancel(); group.Wait() }
}
