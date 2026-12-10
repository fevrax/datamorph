package share

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"sync"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"

	commonv1 "github.com/fevrax/datamorph/apps/server/internal/gen/datamorph/common/v1"
	sharev1 "github.com/fevrax/datamorph/apps/server/internal/gen/datamorph/share/v1"
	"github.com/fevrax/datamorph/apps/server/internal/platform/connectx"
	"github.com/fevrax/datamorph/apps/server/internal/platform/httpx"
	"github.com/fevrax/datamorph/apps/server/internal/platform/ratelimit"
)

type Service struct {
	repo                 repository
	enabled              bool
	now                  func() time.Time
	maxRecords, maxBytes int64
	mu                   sync.Mutex
	current              capacity
	byID, byPeer         *ratelimit.Limiter
}

func New(db *gorm.DB, maxRecords int, maxBytes int64) *Service {
	return &Service{repo: repository{db: db}, enabled: db != nil, now: time.Now, maxRecords: int64(maxRecords), maxBytes: maxBytes,
		byID: ratelimit.New(8192, 30, time.Minute), byPeer: ratelimit.New(8192, 5, time.Minute)}
}

var (
	disabled = domainError(connect.CodeUnavailable, commonv1.ErrorReason_SHARE_DISABLED, "sharing is disabled")
	notFound = domainError(connect.CodeNotFound, commonv1.ErrorReason_SHARE_NOT_FOUND, "share not found")
	denied   = domainError(connect.CodePermissionDenied, commonv1.ErrorReason_SHARE_ACCESS_DENIED, "access denied")
	conflict = domainError(connect.CodeAlreadyExists, commonv1.ErrorReason_SHARE_CONFLICT, "share ID already in use")
	full     = domainError(connect.CodeResourceExhausted, commonv1.ErrorReason_SHARE_CAPACITY, "share capacity reached")
)

func domainError(code connect.Code, reason commonv1.ErrorReason, message string) *connectx.Error {
	return &connectx.Error{Code: code, Reason: reason, Message: message}
}

var durations = map[sharev1.ShareTTL]time.Duration{
	sharev1.ShareTTL_SHARE_TTL_1H: time.Hour, sharev1.ShareTTL_SHARE_TTL_1D: 24 * time.Hour,
	sharev1.ShareTTL_SHARE_TTL_7D: 7 * 24 * time.Hour, sharev1.ShareTTL_SHARE_TTL_30D: 30 * 24 * time.Hour,
}

func (s *Service) CreateShare(ctx context.Context, request *connect.Request[sharev1.CreateShareRequest]) (*connect.Response[sharev1.CreateShareResponse], error) {
	if !s.enabled {
		return nil, disabled
	}
	msg := request.Msg
	ttl, ok := durations[msg.Ttl]
	if !ok {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("invalid share TTL"))
	}
	now := s.now().UTC().Truncate(time.Millisecond)
	id := hex.EncodeToString(msg.Id)
	hash := sha256.Sum256(msg.Ciphertext)
	record := Record{ID: id, Ciphertext: msg.Ciphertext, ContentSHA: hash[:], AccessHash: msg.AccessHash, RevokeHash: msg.RevokeHash, SizeBytes: int32(len(msg.Ciphertext)), CreatedAt: now, ExpiresAt: now.Add(ttl)}
	s.mu.Lock()
	defer s.mu.Unlock()
	existing, err := s.repo.get(ctx, id)
	if err == nil {
		return replay(existing, record, now, ttl)
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	if s.current.Records >= s.maxRecords || s.current.Bytes+int64(record.SizeBytes) > s.maxBytes {
		return nil, full
	}
	inserted, err := s.repo.insert(ctx, &record)
	if err != nil {
		return nil, err
	}
	if !inserted {
		existing, err := s.repo.get(ctx, id)
		if err != nil {
			return nil, err
		}
		return replay(existing, record, now, ttl)
	}
	s.current.Records++
	s.current.Bytes += int64(record.SizeBytes)
	return connect.NewResponse(&sharev1.CreateShareResponse{ExpiresAt: timestamppb.New(record.ExpiresAt)}), nil
}

func replay(existing, requested Record, now time.Time, ttl time.Duration) (*connect.Response[sharev1.CreateShareResponse], error) {
	match := subtle.ConstantTimeCompare(existing.ContentSHA, requested.ContentSHA) & subtle.ConstantTimeCompare(existing.AccessHash, requested.AccessHash) & subtle.ConstantTimeCompare(existing.RevokeHash, requested.RevokeHash)
	if match != 1 || !existing.ExpiresAt.After(now) || existing.ExpiresAt.Sub(existing.CreatedAt) != ttl {
		return nil, conflict
	}
	return connect.NewResponse(&sharev1.CreateShareResponse{ExpiresAt: timestamppb.New(existing.ExpiresAt), Replayed: true}), nil
}

func (s *Service) ReadShare(ctx context.Context, request *connect.Request[sharev1.ReadShareRequest]) (*connect.Response[sharev1.ReadShareResponse], error) {
	if !s.enabled {
		return nil, disabled
	}
	now := s.now().UTC()
	id := hex.EncodeToString(request.Msg.Id)
	peer := id + "/" + httpx.ClientIP(ctx)
	if wait := max(s.byID.RetryAfter(id, now), s.byPeer.RetryAfter(peer, now)); wait > 0 {
		return nil, connectx.Limited(wait)
	}
	record, err := s.repo.get(ctx, id)
	if errors.Is(err, gorm.ErrRecordNotFound) || err == nil && !record.ExpiresAt.After(now) {
		return nil, notFound
	}
	if err != nil {
		return nil, err
	}
	token := sha256.Sum256(request.Msg.AccessToken)
	if subtle.ConstantTimeCompare(record.AccessHash, token[:]) != 1 {
		if wait := max(s.byID.Wait(id, now), s.byPeer.Wait(peer, now)); wait > 0 {
			return nil, connectx.Limited(wait)
		}
		return nil, denied
	}
	return connect.NewResponse(&sharev1.ReadShareResponse{Ciphertext: record.Ciphertext, ExpiresAt: timestamppb.New(record.ExpiresAt)}), nil
}

func (s *Service) RevokeShare(ctx context.Context, request *connect.Request[sharev1.RevokeShareRequest]) (*connect.Response[sharev1.RevokeShareResponse], error) {
	if !s.enabled {
		return nil, disabled
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	record, err := s.repo.get(ctx, hex.EncodeToString(request.Msg.Id))
	success := connect.NewResponse(&sharev1.RevokeShareResponse{})
	if errors.Is(err, gorm.ErrRecordNotFound) || err == nil && !record.ExpiresAt.After(s.now().UTC()) {
		return success, nil
	}
	if err != nil {
		return nil, err
	}
	token := sha256.Sum256(request.Msg.RevokeToken)
	if subtle.ConstantTimeCompare(record.RevokeHash, token[:]) != 1 {
		return nil, denied
	}
	removed, err := s.repo.revoke(ctx, record)
	if err != nil {
		return nil, err
	}
	if removed {
		s.current.Records = max(0, s.current.Records-1)
		s.current.Bytes = max(0, s.current.Bytes-int64(record.SizeBytes))
	}
	return success, nil
}

func (s *Service) RefreshCapacity(ctx context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	counts, err := s.repo.capacity(ctx, s.now().UTC())
	if err == nil {
		s.current = counts
	}
	return err
}
