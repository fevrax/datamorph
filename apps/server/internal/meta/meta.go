package meta

import (
	"context"

	"connectrpc.com/connect"

	metav1 "github.com/fevrax/datamorph/apps/server/internal/gen/datamorph/meta/v1"
	sharev1 "github.com/fevrax/datamorph/apps/server/internal/gen/datamorph/share/v1"
)

const MaxShareBytes = 1_200_000

type Service struct {
	Version          string
	MinClientVersion string
	ShareEnabled     bool
}

func (s Service) GetServerInfo(_ context.Context, _ *connect.Request[metav1.GetServerInfoRequest]) (*connect.Response[metav1.GetServerInfoResponse], error) {
	info := &metav1.GetServerInfoResponse{
		Version: s.Version, MinClientVersion: s.MinClientVersion, ShareEnabled: s.ShareEnabled,
	}
	if s.ShareEnabled {
		info.ShareMaxBytes = MaxShareBytes
		info.ShareTtls = []sharev1.ShareTTL{
			sharev1.ShareTTL_SHARE_TTL_1H, sharev1.ShareTTL_SHARE_TTL_1D,
			sharev1.ShareTTL_SHARE_TTL_7D, sharev1.ShareTTL_SHARE_TTL_30D,
		}
	}
	return connect.NewResponse(info), nil
}
