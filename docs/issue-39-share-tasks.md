# Issue #39 链接分享 · 任务开发文档

> **关联 Issue**：[#39 支持链接分享功能](https://github.com/fevrax/datamorph/issues/39)
> **技术设计终稿**：[Issue #39 设计定稿评论](https://github.com/fevrax/datamorph/issues/39#issuecomment-7549917592)
> **工作分支**：`fevrax/issue-39` → `main`
> **状态**：P0、P1、P2 开发任务已完成，验收已完成

---

## 0. 核心约束与协作约定

### 架构定稿红线（所有任务必须遵守）

- **功能范围**：本期仅实现**链接分享**。账号体系与多端同步归属后续迭代，仅在目录、契约、模块边界与迁移机制上预留扩展位，不编写任何认证/同步业务代码。
- **架构与协议**：Protobuf + Connect 模块化单体（无服务发现、不引入 Redis / MQ / Atlas / Turborepo / 微服务框架）。
- **端口约定**：服务端统一监听 `:13200`，Web 监听 `:13300`（本地 Vite 开发与 Compose 默认宿主机对外端口均为 `13300`）；Tauri 桌面端开发继续沿用 `:1420`。
- **数据层与迁移**：GORM + Goose v3（Go 代码迁移 + 冻结快照结构体 + GORM `Migrator`），支持 **SQLite（默认）**、PostgreSQL、MySQL 8；**严禁运行期 `db.AutoMigrate()`**；业务代码不写特定数据库方言 SQL。
- **配置方式**：可选 YAML 配置文件（`--config` / `CONFIG_FILE`，`KnownFields(true)` 拒绝未知字段）+ 环境变量覆盖（优先级：`默认值 < 配置文件 < 环境变量`），两者均支持指定 `DATABASE_URL`。
- **安全模型**：端到端加密（密钥位于 `#fragment`，服务端仅存密文与凭证哈希）；前端使用 `@noble/ciphers` + `@noble/hashes` 以兼容 HTTP 非安全上下文自托管场景；访问日志与 GORM 参数化日志严禁泄露数据库凭证、密文、分享 ID 与访问/撤销凭证。
- **版本与发布**：按常规版本迭代发布，**不升级 `3.0.0`**，允许破坏性不兼容改动（端口切换、退役 Nginx、目录调整）；提交信息**禁止使用 `BREAKING CHANGE:` 页脚**，避免 `semantic-release` 触发主版本跃升。

### 进度更新约定

1. 本任务文档经确认后再启动 P0 实施。
2. 每完成一个子任务，在同一提交（或紧邻提交）中将对应项标记为 `- [x]`，并同步更新草稿 PR 描述中的进度。
3. 每个阶段（P0 / P1 / P2）完成后运行该阶段全部验证命令并确认通过，再进入下一阶段。

---

## 阶段进度总览

| 阶段 | 目标 | 任务数 | 状态 |
| --- | --- | --- | --- |
| **P0** | 工程目录重构与 pnpm workspace 建立（零产品行为变更） | 7 | 已完成 |
| **P1** | Protobuf/Connect 契约与 Go 单镜像服务端骨架（退役 Nginx） | 10 | 已完成 |
| **P2** | 链接分享端到端实现（后端 `share`、加解密、查看页 `/s/`、三端 UI、CI 与验收） | 10 | 已完成 |
| **验收** | 设计文档第 10.2 节全部 8 类验收用例核对 | 8 | 已完成 |

---

## P0 · 工程目录重构与 Workspace 建立

> **里程碑目标**：仅完成目录与构建体系迁移，**不改变任何产品行为**；Web / Desktop / uTools 三个目标产物与迁移前一致，所有现有测试通过。

- [x] **P0-1 · 建立 pnpm workspace 与共享 TypeScript 配置**
  - 新增根目录 `pnpm-workspace.yaml`（包含 `apps/*`、`packages/*`，排除 `apps/server`）。
  - 创建 `packages/tsconfig/` 抽取公共 TypeScript 配置。
  - 重构根目录 `package.json` 为 workspace 聚合脚本（`dev`、`build`、`lint`、`typecheck`、`test:regressions`、`test:e2e`、`dev:desktop`、`build:desktop`、`package:mac`、`tauri` 等）。

- [x] **P0-2 · 迁移主前端至 `apps/client/`**
  - 使用 `git mv` 将 `src/`、`public/`（除 `plugin*.json`）、`index.html`、`vite.config.ts`、`tsconfig.json`、`tsconfig.node.json`、`components.json`、`postcss.config.js`、`config/appBuildInfo.ts`、`config/appBuildInfo.test.ts` 迁入 `apps/client/`。
  - 创建 `apps/client/package.json`，维护前端依赖与 `web` / `desktop` / `utools` 三目标构建脚本。
  - 修正迁移后的相对路径引用（`postcss`、`tsconfig`、`eslint`、`prettier` 等）。

- [x] **P0-3 · 迁移原生壳、发布脚本与部署目录**
  - `git mv src-tauri/ apps/desktop/src-tauri/`，更新 `tauri.conf.json` 中 `frontendDist` 指向 `../../client/dist-desktop`（核对相对路径与 `beforeDevCommand`/`beforeBuildCommand`）。
  - `git mv public/plugin.json public/plugin-dev.json apps/utools/`，并确保 `BUILD_TARGET=utools` 构建输出包含清单文件。
  - `git mv` 将 `config/desktop*.mjs`、`config/packageMac.mjs`、`config/releaseDesktop.mjs`、`config/verifyDesktopRelease.mjs`、`config/macos/` 迁入 `scripts/desktop/`，更新脚本内对 `src-tauri` 与根目录的路径引用。
  - `git mv Dockerfile docker-compose.yml docker-compose-dev.yml .env.example deploy/`（P0 阶段仅更新路径以保持现有构建可用，P1 再替换为 Go 单镜像）。
  - 同步更新 `.gitignore`（适配 `apps/desktop/src-tauri/{target,gen}/`、`apps/client/dist-{desktop,utools}/` 及本地 SQLite `/data/`）。

- [x] **P0-4 · 拆分平台适配层与 Vite alias**
  - 新增 `apps/client/src/platform/targets/{web,desktop,utools}.ts`，在 `apps/client/vite.config.ts` 按 `BUILD_TARGET` 通过 alias 注入对应目标实现，重构 `apps/client/src/platform/index.ts`。
  - 确保 `web` 构建产物完全不包含 `@tauri-apps` 相关代码或动态引入残留。

- [x] **P0-5 · 调整 Web 开发端口至 `13300`**
  - 在 `apps/client/vite.config.ts` 将 Web 开发服务器默认端口设为 `13300`；保持 `BUILD_TARGET=desktop` 开发端口 `1420` 不变。
  - 更新 `playwright.config.ts` 默认 `baseURL` 为 `http://127.0.0.1:13300`（仍支持 `TEST_BASE_URL` 覆盖）。

- [x] **P0-6 · 统一发布配置并更新 CI 与工作流测试**
  - 移除根目录 `.releaserc` 与 `package.json#release`，将配置合并到唯一的根目录 `.releaserc.json`（保留常规迭代规则，确保非 `BREAKING CHANGE:` 提交不会升 `3.0.0`）。
  - 更新 `.github/workflows/{desktop,docker,release}.yaml` 中的工作区路径、Dockerfile 路径、Cargo/Tauri 路径与脚本路径。
  - 更新 `.github/tests/release-workflows.test.mjs`（适配 `.releaserc.json`、workspace `pnpm-lock.yaml` 与 `scripts/desktop/` 路径）。

- [x] **P0-7 · P0 阶段验证**
  - 运行 `pnpm install && pnpm -r build`、`pnpm typecheck`、`pnpm lint`、`pnpm test:regressions`。
  - 核对 `web`（含 PWA manifest）、`desktop`、`utools` 三端构建产物与迁移前一致，且 Web 产物不含 `@tauri-apps`。

---

## P1 · Protobuf/Connect 契约与 Go 单镜像服务端骨架

> **里程碑目标**：建立 `proto/` 契约与代码生成链路，交付可运行的 Go 服务端骨架（`meta`、`webui`、`aiproxy`、`config`、`platform/*`）并切为 `:13200` 非 root 单镜像、退役 Nginx；`SHARE_ENABLED=false` 时与原 Nginx 镜像行为完全一致，默认 SQLite 可正常启动就绪。

- [x] **P1-1 · 初始化 Buf 工具链与 Protobuf 契约**
  - 安装根目录开发依赖 `@bufbuild/buf`、`@bufbuild/protoc-gen-es`，新增 `buf.yaml`、`buf.gen.yaml` 并生成 `buf.lock`（拉取 `buf.build/bufbuild/protovalidate`）。
  - 编写三份契约文件：
    - `proto/datamorph/common/v1/errors.proto`（`ErrorReason`、`ErrorDetail`）
    - `proto/datamorph/meta/v1/meta.proto`（`MetaService.GetServerInfo`，标注 `NO_SIDE_EFFECTS`）
    - `proto/datamorph/share/v1/share.proto`（`ShareService`、`ShareTTL` 及 `protovalidate` 长度/枚举校验规则）

- [x] **P1-2 · 创建前端契约包 `packages/api/`**
  - 配置 `packages/api/package.json`（依赖 `@connectrpc/connect`、`@connectrpc/connect-web`、`@bufbuild/protobuf` v2）。
  - 实现 `packages/api/src/transport.ts`（生产二进制 Protobuf / 开发 JSON 编码、支持注入自定义 `fetch` 与 `baseUrl`）与 `packages/api/src/errors.ts`（将 Connect 错误解析为强类型 `AppError{reason, metadata}`）。
  - 在根目录添加 `pnpm gen` 脚本串联 `buf generate`（输出到 `apps/server/internal/gen/` 与 `packages/api/src/gen/`）。

- [x] **P1-3 · 初始化 Go Module、代码生成工具与静态检查**
  - 创建 `apps/server/go.mod`（`module github.com/fevrax/datamorph/apps/server`，Go 1.27.5），通过 `tool` 指令锁定 `protoc-gen-go` 与 `protoc-gen-connect-go`。
  - 执行 `pnpm gen` 生成首批 Go 与 TS 契约代码并核对编译通过。
  - 新增根目录 `.golangci.yml`，配置 `depguard` 规则强制模块边界（业务模块 `meta`、`share` 仅可依赖 `platform` 与 `gen`，严禁互相 import）。

- [x] **P1-4 · 实现配置加载与启动期校验（`internal/config/`）**
  - 实现 `defaults < YAML config (--config / CONFIG_FILE, KnownFields(true)) < 环境变量` 加载链路。
  - 覆盖全部配置项：`server.{listen_addr,trusted_proxies}`、`database.{url,max_conns,migrate_on_start}`、`share.{enabled,max_records,max_total_bytes}`、`ai.{base_url,api_key,models}`、`log.{level,format}`、`dev.reflection`。
  - 实现启动期严格校验（非法 `DATABASE_URL` scheme、未知 YAML 字段、非法 `TRUSTED_PROXIES` CIDR、非法 AI 上游配置立即报错退出并指出字段名）与 `DATABASE_URL`/密钥脱敏输出。
  - 编写 `apps/server/config.example.yaml` 及完整配置优先级/校验单元测试。

- [x] **P1-5 · 实现多数据库基础层（`internal/platform/db/`）**
  - 按 `DATABASE_URL` scheme 自动路由驱动：
    - `sqlite://` / `sqlite::memory:`（默认）：`github.com/glebarez/sqlite`（纯 Go 无 CGO），自动创建父目录、启用 `WAL`、`busy_timeout=5000`、`foreign_keys=ON`，固定 `MaxOpenConns(1)`。
    - `postgres://` / `postgresql://`：`gorm.io/driver/postgres`（pgx v5），按 `DB_MAX_CONNS` 配置连接池。
    - `mysql://`：`gorm.io/driver/mysql`，将标准 URI 转为 driver DSN 并强制开启 `parseTime=true&loc=UTC`。
  - 统一配置 GORM：`TranslateError: true`、UTC `NowFunc`、`slog` 日志适配器并开启 `ParameterizedQueries: true`（防密文/哈希入日志）。
  - 编写 SQLite 内存库连接与方言路由单测。

- [x] **P1-6 · 实现 Goose v3 迁移引擎与跨库任务租约调度器**
  - 实现 `internal/platform/migrate/`：基于 `goose.NewProvider` + `goose.WithGoMigrations` 封装 `Migration{Version, Up, Down}`；PG/SQLite 使用 `RunTx` 绑定 `*sql.Tx` 到 `gormTx.ConnPool`，MySQL 使用 `RunNoTx`；实现方言级启动迁移锁（PG `pg_advisory_lock`、MySQL `GET_LOCK`、SQLite 文件锁）；支持 `Up`、`Down`、`Status`。
  - 实现 `internal/platform/jobs/`：定义 `Lease` 模型（`job_leases` 表），实现跨三库租约抢占（`OnConflict{DoNothing: true}` + 条件 `UPDATE` 检查 `leased_until < ? OR owner = ?`）与定时调度器（启动立即执行 + 周期触发 + 优雅退出）。

- [x] **P1-7 · 实现 HTTP 中间件、限流与 Connect 拦截器**
  - `internal/platform/httpx/`：实现 `recover`、`request-id`、`real-ip`（尊重 `TRUSTED_PROXIES`）、脱敏 `access-log`（不记录 body、分享 ID 与凭证）、分路由 `body-limit`（`ShareService` 2 MiB、其余 64 KiB）以及 `/healthz`、`/readyz`（启用 DB 时检查连通性）。
  - `internal/platform/ratelimit/`：基于 `golang.org/x/time/rate` + `hashicorp/golang-lru/v2` 实现有界内存限流器，支持返回 `retry_after_seconds`。
  - `internal/platform/connectx/`：实现错误映射拦截器（带 `ErrorDetail`）、`protovalidate` 校验拦截器、按方法 + IP 限流拦截器，以及统一响应头 `Cache-Control: no-store`。

- [x] **P1-8 · 实现 `meta`、`webui`、`aiproxy` 模块并退役 Nginx**
  - `internal/meta/`：实现 `MetaService.GetServerInfo`（返回版本、`share_enabled`、`share_max_bytes`、`share_ttls`、`min_client_version`）。
  - `internal/webui/`：通过 `embed` 提供 `apps/client/dist`（`/assets/*` `immutable`；`index.html`/`sw.js`/`manifest.webmanifest` `no-store`；SPA 回退 `index.html`）以及 `/s/` 路由挂载点（不走主应用 SPA 回退、不注册 SW）。
  - `internal/aiproxy/`：完整迁移 `docker/40-ai-proxy.sh` 与 `config/aiProxy.ts` 行为（未配置返回 503 JSON、仅暴露 `/api/ai/v1/{responses,chat/completions,models}`、拒绝非法方法 405 与 `Sec-Fetch-Site: cross-site` 403、`OPENAI_MODELS` 静态列表、1 MiB 请求限制、并发与频率 429 限流、剔除 Cookie 并注入 Bearer Key、TLS 校验、15s 连接/120s 读取超时、SSE 无缓冲实时转发），迁移 `docker/ai-proxy.test.mjs` 与 `config/aiProxy.test.ts` 全部测试场景为 Go 测试。
  - 删除 `nginx.conf`、`docker/40-ai-proxy.sh`、`docker/ai-proxy.test.mjs`、`config/aiProxy.ts`、`config/aiProxy.test.ts`；配置 `apps/client/vite.config.ts` 在本地开发时将 `/api` 和 `/s` 代理至 `http://127.0.0.1:13200`。

- [x] **P1-9 · 实现 `internal/app` 组合根与 `cmd/datamorph` CLI**
  - 实现 `internal/app/`：按配置装配 DB（`SHARE_ENABLED=false` 时跳过 DB 初始化）、启动自动迁移（`MIGRATE_ON_START=true`）、路由挂载（`/`、`/s/`、`/api/ai/v1/*`、`/api/` Connect、`grpchealth`、可选 `grpcreflect`、`/healthz`、`/readyz`）、启用 h2c HTTP Server 及优雅停机。
  - 实现 `apps/server/cmd/datamorph/main.go` 子命令：`serve`、`migrate up`、`migrate status`、`share delete <id>`（P2 接通删除逻辑）、`version`。
  - 在根目录 `package.json` 补充 `dev:server`、`db:up` 等本地开发脚本。

- [x] **P1-10 · 构建单镜像与 Compose 部署配置并完成 P1 验证**
  - 重写 `deploy/Dockerfile`：三阶段构建（`node:22-slim` → `golang:1.27.5` `CGO_ENABLED=0` 静态编译 + 准备 `65532:65532` 属主 `/data` 目录 → `distroless/static:nonroot`，`EXPOSE 13200`，`ENTRYPOINT ["/datamorph", "serve"]`）。
  - 重写 `deploy/docker-compose.yml`（`${APP_PORT:-13300}:13200`、默认 `/data` 持久化卷启用 SQLite、可选 `profiles: [postgres]` 启动 `postgres:17-alpine`）、`deploy/docker-compose.dev.yml` 与 `deploy/.env.example`（包含 `APP_PORT=13300`、`DATABASE_URL` 示例与 AI/Share 变量说明）。
  - P1 验证：`buf lint`、`pnpm gen` 零 diff、`go test -race ./...`、`golangci-lint run`；构建并运行单镜像验证 `SHARE_ENABLED=false`（静态资源、缓存头、SPA 回退、AI 代理 SSE 与 503/403/429 规则）及默认 SQLite 启动就绪（`/healthz`、`/readyz`、`GetServerInfo`）。

---

## P2 · 链接分享端到端实现

> **里程碑目标**：完成后端 `share` 模块、跨端加密包、独立查看页 `/s/`、三端客户端分享与管理体验、完整 CI 矩阵与全量验收测试。

- [x] **P2-1 · 编写版本化数据库迁移 `00001_init.go` 与三库迁移测试**
  - 创建 `apps/server/internal/migrations/registry.go` 与 `00001_init.go`：使用独立冻结快照结构体 `shareV1`（`shares` 表 + `idx_shares_expires_at` 索引）与 `jobLeaseV1`（`job_leases` 表），通过 GORM `Migrator` 实现 `Up` / `Down`。
  - 编写跨三库迁移集成测试（SQLite 内存库 + `testcontainers-go` PostgreSQL 17 + `testcontainers-go` MySQL 8）：覆盖空库升级、重复执行幂等、`Down` 回滚与再次 `Up`。

- [x] **P2-2 · 实现 `internal/share` 模块（模型、跨库仓储、服务、处理器与清理任务）**
  - `model.go`：定义 `Record`（32 位小写 hex 主键 `size:32`、无长度 `[]byte` 适配 `bytea`/`longblob`/`blob`、`size_bytes`、UTC `CreatedAt`/`ExpiresAt`）。
  - `repo.go`：实现跨三库可移植操作——`OnConflict{DoNothing: true}` 幂等写入与回查冲突比对、未过期读取、物理删除、容量统计查询、`SELECT id ... LIMIT 500` + `DELETE WHERE id IN (?)` 两步分批过期删除。
  - `service.go`：实现 `CreateShare`（重放判定 `replayed=true` / 冲突 `SHARE_CONFLICT`、容量软上限 `SHARE_CAPACITY`、`SHARE_DISABLED`、TTL 计算）、`ReadShare`（常量时间校验 `SHA-256(accessToken)`，错误返回 `SHARE_ACCESS_DENIED`，不存在/过期/已撤销统一返回 `SHARE_NOT_FOUND`）、`RevokeShare`（常量时间校验 `SHA-256(revokeToken)`，不存在/已过期幂等成功）。
  - `handler.go`：挂载 `ShareService` Connect 处理器，接入精细化限流规则（创建每 IP 10/min；读取失败按 `ID+IP` 5/min、按 `ID` 30/min，返回 `RATE_LIMITED` + `retry_after_seconds`）。
  - `jobs.go`：接入后台每分钟容量计数刷新与启动一次 + 每小时基于 `job_leases` 的过期清理任务。
  - 编写完整单元测试与 SQLite / PG 17 / MySQL 8 三库仓储集成测试。

- [x] **P2-3 · 完善管理员 CLI `datamorph share delete <id>`**
  - 支持解析 22 字符 Base64URL 链接 ID 与 32 位小写 hex 库内 ID，执行物理删除并输出明确状态。
  - 补充 ID 解析与删除命令单测。

- [x] **P2-4 · 实现端到端加解密包 `packages/share-crypto/`**
  - 基于 `@noble/ciphers` 与 `@noble/hashes` 实现（不依赖 `crypto.subtle`，确保局域网 HTTP 非安全上下文可用）：
    - 随机生成 16 字节 `id`、32 字节 `linkKey`、32 字节 `revokeToken`。
    - URL `#<id>.<linkKey>` 与 `#<id>.<linkKey>.p` 编解码与合法性校验。
    - `PBKDF2-SHA256(password, salt=id, 600000)`、`HKDF-SHA256` 派生 `contentKey`（`"dm-share/v1/content"`）与 `accessToken`（`"dm-share/v1/access"`）、`SHA-256` 哈希计算。
    - `{title, content, language}` JSON 编码 → gzip 压缩 → AES-256-GCM 加密，输出 `version(1) ‖ nonce(12) ‖ ct ‖ tag(16)` 及逆向解密验证。
  - 提供确定性跨端测试向量与完整单元测试（空正文、中文、多行、大文档、错误密码、篡改密文、HTTP 环境模拟）。

- [x] **P2-5 · 实现独立轻量查看页 `apps/viewer/`**
  - 创建独立 Vite 应用 `apps/viewer/`（零 React / Monaco 依赖，不注册 Service Worker，构建产物约 50 KB），输出并内嵌至 Go `webui` 的 `/s/` 路径。
  - 解析 `#fragment`：无密码模式直接派生 `accessToken` 调用 `ReadShare` 并解密展示；带 `.p` 标记时先弹出密码输入框，通过校验前不暴露密文与过期时间。
  - 以纯文本只读安全渲染标题、正文、语言标识与绝对过期时间（防范 XSS，提供一键复制全文）。
  - 准确区分并展示：密码错误、链接失效（不存在/已过期/已撤销统一提示）、限流倒计时（读取 `retry_after_seconds`）、网络错误（支持手动重试）。

- [x] **P2-6 · 实现客户端分享存储、幂等创建与站点配置（`apps/client/src/features/share/`）**
  - 实现 `serverUrl.ts`：Web/PWA 默认当前站点；桌面版与 uTools 默认 `https://data.ssooai.com`，支持在设置中配置自定义自部署站点地址。
  - 实现 `shareStore.ts`：基于 IndexedDB 持久化本地分享记录（含标题、站点、完整链接、创建时间、过期时间、撤销凭证、`pending`/`active` 状态），提交前先落盘 `pending`（落盘失败则中止上传），网络超时使用同一参数自动重试，成功后更新为 `active`。
  - 接入 `MetaService.GetServerInfo` 探测目标站点能力（开关、最大密文字节、支持 TTL 列表）。

- [x] **P2-7 · 实现 `ShareDialog`、`MyShares` UI 与穷举 i18n**
  - 在普通文档操作菜单新增「分享」入口（非普通文档如工具页/对比稿不显示；目标站点未启用分享时隐藏入口）。
  - 实现 `ShareDialog`：展示标题、目标站点、有效期（1h / 1d / 7d / 30d，默认 7d）、密码模式开关与「本地加密后上传」提示；提交瞬间读取最新编辑器内容；前端预校验标题 ≤ 200 Unicode 码点、正文 ≤ 1 MiB UTF-8 字节；提交期间禁用按钮；成功后展示分享链接与绝对过期时间（复制失败保留可选中文本框）。
  - 实现「我的分享」列表（`MyShares`）：按创建时间倒序展示本地记录，支持复制链接、清除过期记录、向原创建站点发起幂等撤销（切换默认站点后旧记录仍向原站点撤销；网络错误或 5xx 保留记录供重试）。
  - 在设置面板中为桌面版与 uTools 增加分享服务地址配置项。
  - 实现基于 `ErrorReason` 的穷举类型检查 i18n 错误文案（中/英）。

- [x] **P2-8 · 完成 Web PWA、Tauri 桌面端与 uTools 通道适配**
  - Web/PWA：在 `apps/client/vite.config.ts` 的 Workbox 配置中增加 `navigateFallbackDenylist: [/^\/s\//, /^\/api\//]`，确保 SW 离线缓存不拦截查看页与 API。
  - Desktop：在 `apps/desktop/src-tauri/` 引入 `tauri-plugin-http` 与对应权限配置，前端 `targets/desktop.ts` 使用 `@tauri-apps/plugin-http` 的 `fetch` 发起请求，无 CORS 限制。
  - uTools：新增 `apps/utools/preload.js` 暴露 Node/Electron 侧 `fetch` 能力，更新 `plugin.json`/`plugin-dev.json` 配置 `preload`，在 `targets/utools.ts` 接入该通道。

- [x] **P2-9 · 完善 CI 工作流与 Playwright E2E 测试**
  - 新增 `.github/workflows/contract.yaml`（`buf format --exit-code`、`buf lint`、`buf breaking`、`pnpm gen` 零 diff）。
  - 新增 `.github/workflows/server.yaml`（`go vet`、`golangci-lint` 含 `depguard`、SQLite + testcontainers PostgreSQL 17 + MySQL 8 三库 `go test -race`、`govulncheck`）。
  - 新增 `.github/workflows/client.yaml`（typecheck、lint、regressions、三端构建 + Web 产物不含 `@tauri-apps` 检查 + `apps/viewer` 产物体积与构建检查）。
  - 新增 `.github/workflows/e2e.yaml` 与 `tests/e2e/` 链接分享用例（Compose 启动单镜像 → Playwright 覆盖创建、只读查看、密码保护与错误密码、原文修改隔离、撤销与失效提示、限流/异常、离线不拦截 `/s/` 与 `/api/`）。
  - 更新 `.github/workflows/docker.yaml` 指向 `deploy/Dockerfile`，确认多架构镜像构建与发布工作流完整打通。

- [x] **P2-10 · 更新项目文档与发布说明**
  - 更新 `README.md` 与 `CONTRIBUTING.md`（补充新的目录结构、`:13300`/`:13200` 端口说明、SQLite 默认部署、PostgreSQL/MySQL 8 与 YAML 配置示例、纯静态模式、破坏性变更迁移说明以及 Go/Buf 本地开发指引）。

---

## 验收核对清单（对应技术设计第 10.2 节）

> 全部子任务完成后逐项实测并打钩，作为草稿 PR 转为 Ready for Review 的准出条件。

- [x] **工程迁移**：根目录 `pnpm install && pnpm -r build && pnpm test:regressions` 全通过；三端产物（PWA manifest、桌面包/macOS DMG、uTools 清单）与迁移前一致；Web 产物不含 `@tauri-apps`；合并后的 `.releaserc.json` 通过工作流测试；双架构单镜像构建成功。
- [x] **契约与代码生成**：`buf lint` / `buf breaking` 通过，重新执行 `pnpm gen` 无 `git diff`；前端 `ErrorReason` i18n 映射通过穷举类型检查。
- [x] **配置与安全日志**：验证零配置默认 SQLite 启动、YAML 配置文件加载与环境变量覆盖优先级（含 `database.url` 与 `DATABASE_URL`）、拒绝未知 YAML 字段、非法 CIDR 拒绝启动；访问日志与 GORM 参数化日志不泄露数据库凭证、密文、分享 ID 与访问/撤销凭证。
- [x] **Goose 与三库兼容**：SQLite / PostgreSQL 17 / MySQL 8 三库均通过空库升级、重复启动幂等、Up/Down 回滚、幂等创建重放与冲突检测、撤销幂等重试、两步分批清理及 `job_leases` 租约互斥。
- [x] **端到端加密**：`packages/share-crypto` 跨端测试向量通过；数据库内仅存密文与摘要；缺少密码或密码错误时服务端不返回密文与过期时间；HTTP 非安全上下文（局域网自托管）下可正常加解密。
- [x] **三端联调**：Web/PWA（`:13300`）、Tauri 桌面版和 uTools 创建分享，独立浏览器打开 `/s/` 查看；验证密码保护、原文后续编辑不影响快照、切换默认站点后撤销旧分享、撤销后不可读及网络超时自动重试不重复创建。
  - Tauri 和 uTools 均已在实际宿主创建分享，由独立 Chromium 验证可读。uTools 密码分享还验证了错密拒绝。站点切换、原站点撤销及撤销后不可读由接入真实 preload 和 Go 单镜像的 Playwright 用例验证。
- [x] **响应与异常**：验证限流（`RATE_LIMITED` + `retry_after_seconds`）、容量软上限（`SHARE_CAPACITY`）、大小边界、不存在/过期/已撤销统一返回 `SHARE_NOT_FOUND`、`Cache-Control: no-store`，以及 PWA 离线不拦截 `/s/` 与 `/api/`。
- [x] **部署兼容性**：验证默认 SQLite 挂载卷单容器（`13300:13200`）、Compose 内置 PG（`--profile postgres`）、外部 PG/MySQL 与 `SHARE_ENABLED=false` 纯静态模式四种部署；确认关闭分享时编辑器与 AI 代理（含 SSE）完全正常运行。
