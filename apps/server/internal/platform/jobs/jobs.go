package jobs

import (
	"context"
	"log/slog"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type Lease struct {
	Name        string    `gorm:"primaryKey;size:64"`
	Owner       string    `gorm:"size:64;not null"`
	LeasedUntil time.Time `gorm:"not null"`
}

func (Lease) TableName() string { return "job_leases" }

func Acquire(ctx context.Context, db *gorm.DB, name, owner string, now time.Time, duration time.Duration) (bool, error) {
	// Start newly inserted rows expired, so ownership is always determined by the update.
	row := Lease{Name: name, Owner: owner, LeasedUntil: now.Add(-time.Second)}
	if err := db.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
		return false, err
	}
	result := db.WithContext(ctx).Model(&Lease{}).
		Where("name = ? AND (leased_until < ? OR owner = ?)", name, now, owner).
		Updates(map[string]any{"owner": owner, "leased_until": now.Add(duration)})
	return result.RowsAffected == 1, result.Error
}

// Run starts immediately and runs each invocation to completion before scheduling another.
func Run(ctx context.Context, log *slog.Logger, name string, interval time.Duration, fn func(context.Context) error) {
	timer := time.NewTicker(interval)
	defer timer.Stop()
	for ctx.Err() == nil {
		if err := fn(ctx); err != nil && ctx.Err() == nil {
			log.ErrorContext(ctx, "Scheduled job failed", "job", name)
		}
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
	}
}
