package migrations

import "github.com/fevrax/datamorph/apps/server/internal/platform/migrate"

func All() []migrate.Migration {
	return []migrate.Migration{initSchema()}
}
