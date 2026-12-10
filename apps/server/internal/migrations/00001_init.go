package migrations

import (
	"time"

	"gorm.io/gorm"

	"github.com/fevrax/datamorph/apps/server/internal/platform/migrate"
)

// These snapshots define version 1 independently of the current application models.
type shareV1 struct {
	ID         string    `gorm:"primaryKey;size:32"`
	Ciphertext []byte    `gorm:"not null"`
	ContentSHA []byte    `gorm:"not null"`
	AccessHash []byte    `gorm:"not null"`
	RevokeHash []byte    `gorm:"not null"`
	SizeBytes  int32     `gorm:"not null"`
	CreatedAt  time.Time `gorm:"not null"`
	ExpiresAt  time.Time `gorm:"not null;index:idx_shares_expires_at"`
}

func (shareV1) TableName() string { return "shares" }

type jobLeaseV1 struct {
	Name        string    `gorm:"primaryKey;size:64"`
	Owner       string    `gorm:"size:64;not null"`
	LeasedUntil time.Time `gorm:"not null"`
}

func (jobLeaseV1) TableName() string { return "job_leases" }

func initSchema() migrate.Migration {
	return migrate.Migration{
		Version: 1,
		Up: func(db *gorm.DB) error {
			// MySQL commits DDL independently of Goose's version record. A retry can resume after either table.
			migrator := db.Migrator()
			for _, table := range []any{&shareV1{}, &jobLeaseV1{}} {
				if !migrator.HasTable(table) {
					if err := migrator.CreateTable(table); err != nil {
						return err
					}
				}
			}
			if !migrator.HasIndex(&shareV1{}, "idx_shares_expires_at") {
				return migrator.CreateIndex(&shareV1{}, "idx_shares_expires_at")
			}
			return nil
		},
		Down: func(db *gorm.DB) error { return db.Migrator().DropTable(&jobLeaseV1{}, &shareV1{}) },
	}
}
