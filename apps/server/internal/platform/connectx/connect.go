package connectx

import (
	"context"
	"errors"
	"strconv"
	"time"

	"buf.build/go/protovalidate"
	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	commonv1 "github.com/fevrax/datamorph/apps/server/internal/gen/datamorph/common/v1"
	"github.com/fevrax/datamorph/apps/server/internal/platform/httpx"
	"github.com/fevrax/datamorph/apps/server/internal/platform/ratelimit"
)

type Error struct {
	Code     connect.Code
	Reason   commonv1.ErrorReason
	Message  string
	Metadata map[string]string
}

func (e *Error) Error() string { return e.Message }

func Limited(seconds int64) *Error {
	return &Error{
		Code: connect.CodeResourceExhausted, Reason: commonv1.ErrorReason_RATE_LIMITED,
		Message: "too many requests", Metadata: map[string]string{"retry_after_seconds": strconv.FormatInt(seconds, 10)},
	}
}

func Interceptors(validator protovalidate.Validator, limits map[string]*ratelimit.Limiter) connect.Option {
	return connect.WithInterceptors(errorMapper, connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, request connect.AnyRequest) (connect.AnyResponse, error) {
			if limiter := limits[request.Spec().Procedure]; limiter != nil {
				if seconds := limiter.Wait(httpx.ClientIP(ctx), time.Now()); seconds > 0 {
					return nil, Limited(seconds)
				}
			}
			if message, ok := request.Any().(proto.Message); ok {
				if err := validator.Validate(message); err != nil {
					var validationError *protovalidate.ValidationError
					if errors.As(err, &validationError) {
						return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("request validation failed"))
					}
					return nil, err
				}
			}
			return next(ctx, request)
		}
	}))
}

var errorMapper = connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, request connect.AnyRequest) (connect.AnyResponse, error) {
		response, err := next(ctx, request)
		if err == nil {
			response.Header().Set("Cache-Control", "no-store")
			return response, nil
		}
		var domain *Error
		var wire *connect.Error
		switch {
		case errors.As(err, &domain):
			wire = connect.NewError(domain.Code, errors.New(domain.Message))
			detail, detailErr := connect.NewErrorDetail(&commonv1.ErrorDetail{Reason: domain.Reason, Metadata: domain.Metadata})
			if detailErr == nil {
				wire.AddDetail(detail)
			}
			if retry := domain.Metadata["retry_after_seconds"]; retry != "" {
				wire.Meta().Set("Retry-After", retry)
			}
		case errors.As(err, &wire):
		case errors.Is(err, context.Canceled):
			wire = connect.NewError(connect.CodeCanceled, context.Canceled)
		case errors.Is(err, context.DeadlineExceeded):
			wire = connect.NewError(connect.CodeDeadlineExceeded, context.DeadlineExceeded)
		default:
			wire = connect.NewError(connect.CodeInternal, errors.New("internal server error"))
		}
		wire.Meta().Set("Cache-Control", "no-store")
		return nil, wire
	}
})
