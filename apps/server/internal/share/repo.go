package share

import (
	"context"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const cleanupBatch = 500

type Record struct {
	ID         string `gorm:"primaryKey;size:32"`
	Ciphertext []byte
	ContentSHA []byte
	AccessHash []byte
	RevokeHash []byte
	SizeBytes  int32
	CreatedAt  time.Time
	ExpiresAt  time.Time
}

func (Record) TableName() string { return "shares" }

type repository struct{ db *gorm.DB }

func (r repository) insert(ctx context.Context, record *Record) (bool, error) {
	result := r.db.WithContext(ctx).Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "id"}}, DoNothing: true}).Create(record)
	return result.RowsAffected == 1, result.Error
}

func (r repository) get(ctx context.Context, id string) (Record, error) {
	var record Record
	err := r.db.WithContext(ctx).Where("id = ?", id).Take(&record).Error
	return record, err
}

func (r repository) remove(ctx context.Context, id string) (bool, error) {
	result := r.db.WithContext(ctx).Where("id = ?", id).Delete(&Record{})
	return result.RowsAffected == 1, result.Error
}

func (r repository) revoke(ctx context.Context, record Record) (bool, error) {
	// Bind deletion to the credentials of the row already verified by the caller.
	result := r.db.WithContext(ctx).Where("id = ? AND revoke_hash = ? AND expires_at = ?", record.ID, record.RevokeHash, record.ExpiresAt).Delete(&Record{})
	return result.RowsAffected == 1, result.Error
}

type capacity struct {
	Records int64
	Bytes   int64
}

func (r repository) capacity(ctx context.Context, now time.Time) (capacity, error) {
	var counts capacity
	err := r.db.WithContext(ctx).Model(&Record{}).Where("expires_at > ?", now).
		Select("COUNT(*) AS records, COALESCE(SUM(size_bytes), 0) AS bytes").Scan(&counts).Error
	return counts, err
}

func (r repository) cleanup(ctx context.Context, now time.Time) error {
	for {
		var ids []string
		if err := r.db.WithContext(ctx).Model(&Record{}).Where("expires_at <= ?", now).
			Order("expires_at, id").Limit(cleanupBatch).Pluck("id", &ids).Error; err != nil {
			return err
		}
		if len(ids) == 0 {
			return nil
		}
		if err := r.db.WithContext(ctx).Where("id IN ? AND expires_at <= ?", ids, now).Delete(&Record{}).Error; err != nil {
			return err
		}
		if len(ids) < cleanupBatch {
			return nil
		}
	}
}
