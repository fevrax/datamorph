FROM --platform=$BUILDPLATFORM node:22-slim AS frontend
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable
WORKDIR /app
COPY . .
RUN --mount=type=cache,target=/pnpm/store pnpm install --frozen-lockfile
ARG APP_VERSION
ARG APP_COMMIT_SHA
ARG APP_BUILD_TIME
RUN APP_VERSION="$APP_VERSION" APP_COMMIT_SHA="$APP_COMMIT_SHA" APP_BUILD_TIME="$APP_BUILD_TIME" pnpm build && pnpm --filter @datamorph/viewer build

FROM --platform=$BUILDPLATFORM golang:1.27.5 AS server
WORKDIR /app
COPY apps/server/go.mod apps/server/go.sum ./
RUN go mod download
COPY apps/server/ ./
COPY --from=frontend /app/apps/client/dist/ ./internal/webui/dist/client/
COPY --from=frontend /app/apps/viewer/dist/ ./internal/webui/dist/viewer/
ARG TARGETOS
ARG TARGETARCH
ARG APP_VERSION
RUN CGO_ENABLED=0 GOOS="$TARGETOS" GOARCH="$TARGETARCH" go build -trimpath -ldflags="-s -w -X main.version=${APP_VERSION:-dev}" -o /out/datamorph ./cmd/datamorph && mkdir /data

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=server /out/datamorph /datamorph
COPY --from=server --chown=65532:65532 /data /data
EXPOSE 13200
ENTRYPOINT ["/datamorph", "serve"]
