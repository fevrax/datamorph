package share

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"strings"

	"gorm.io/gorm"
)

func Delete(ctx context.Context, db *gorm.DB, input string) (bool, error) {
	id, err := parseID(input)
	if err != nil {
		return false, err
	}
	return (repository{db: db}).remove(ctx, id)
}

func parseID(input string) (string, error) {
	switch len(input) {
	case 22:
		decoded, err := base64.RawURLEncoding.Strict().DecodeString(input)
		if err == nil && len(decoded) == 16 {
			return hex.EncodeToString(decoded), nil
		}
	case 32:
		if _, err := hex.DecodeString(input); err == nil && input == strings.ToLower(input) {
			return input, nil
		}
	}
	return "", errors.New("invalid share ID: expected 22 base64url or 32 lowercase hexadecimal characters")
}
