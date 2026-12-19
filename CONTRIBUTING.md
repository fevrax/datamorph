# 贡献指南

感谢您考虑为 Datamorph 做出贡献！这个项目的发展离不开社区的支持和参与。

## 开发环境设置

1. Fork 本仓库
2. Clone 您的 fork 到本地机器
3. 安装依赖：
   ```bash
   pnpm install
   ```
4. 创建新分支：
   ```bash
   git checkout -b feature/your-feature-name
   ```

### 工作区与服务端

主前端在 `apps/client`，Go 服务在 `apps/server`。`packages` 保存共享 TypeScript 代码，`proto` 保存 Connect 契约，`deploy` 保存容器部署文件。

安装 Go 1.27.5 和 Node.js 22 后，从根目录运行：

```bash
pnpm gen                              # Buf 生成 Go 与 TypeScript 契约
pnpm dev:server                       # Go :13200，默认使用仓库 data/ 目录
pnpm dev                              # Web :13300，将 /api/ 转发至 Go
pnpm db:up                            # 可选，本地 PostgreSQL 17
DATAMORPH_TEST_CONTAINERS=1 go -C apps/server test -race ./...
```

修改契约后提交生成文件。Go 迁移在 `apps/server/internal/migrations` 中按版本注册，使用该版独立的数据库结构快照。Compose 分享端到端测试使用 `pnpm test:e2e share.spec.ts`。

### 桌面端开发

安装 Rust stable 和对应系统的 [Tauri v2 开发依赖](https://v2.tauri.app/start/prerequisites/)，再运行：

```bash
pnpm tauri dev                  # 启动桌面窗口和 Vite 开发服务
pnpm build:desktop              # 生成 dist-desktop/ 前端产物
pnpm tauri build                # 打包当前系统的应用（macOS 生成 .app）
pnpm package:mac                # 在 macOS 上生成当前架构的 DMG
```

`pnpm build` 生成 Web 产物 `apps/client/dist/`（含 PWA）。运行 `pnpm build:utools` 后使用 `apps/client/dist-utools/`。

首次正式发布桌面更新前，维护者需离线生成并备份 Tauri Ed25519 密钥。将 `.pub` 文件内容填入 Actions 仓库变量 `DESKTOP_UPDATER_PUBLIC_KEY`，将私钥文件内容和密码分别写入 Actions Secrets `TAURI_SIGNING_PRIVATE_KEY` 和 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。工作流在构建时将公钥嵌入客户端，并在签名后用同一公钥验签。请保留同一发布密钥，以便已安装的版本继续验证后续更新。

相关 PR 的桌面工作流仅打包 **macOS ARM64** 与 **Windows x64**，使用临时密钥签名并验签，不接触正式发布密钥。需要完整覆盖时，在 Actions 中手动运行 **Desktop packages**：构建全部五个目标，并在 macOS Intel、Windows x64、Linux x64 上用两个隔离版本验证升级和恢复。正式发布仍构建全部五个目标。正式发布缺少密钥、签名或产物不匹配时会停止。正式发行页包含安装包、自动更新载荷、`latest.json` 和 `SHA256SUMS`。

## 提交规范

我们使用 [Conventional Commits](https://www.conventionalcommits.org/) 规范进行提交消息格式化，并结合 [semantic-release](https://github.com/semantic-release/semantic-release) 进行自动版本管理和发布。

### 提交消息格式

```
<type>(<scope>): <subject>

<body>

<footer>
```

### 类型（type）

- `feat:` 新功能（触发 minor 版本更新）
- `fix:` 修复bug（触发 patch 版本更新）
- `docs:` 文档更新（不触发版本更新）
- `style:` 代码风格变更（不影响代码功能，不触发版本更新）
- `refactor:` 代码重构（不触发版本更新）
- `perf:` 性能优化（触发 patch 版本更新）
- `test:` 测试相关（不触发版本更新）
- `build:` 构建系统或外部依赖变更（不触发版本更新）
- `ci:` CI配置变更（不触发版本更新）
- `chore:` 其他变更（不触发版本更新）
- `revert:` 撤销之前的提交（触发 patch 版本更新）

### 范围（scope）

范围是可选的，用于指明更改影响的部分，例如：`feat(editor): 添加新功能`

### 主题（subject）

- 简短描述变更内容
- 使用现在时态（"添加功能"而非"添加了功能"）
- 首字母不要大写
- 末尾不要加句号

### 正文（body）

正文是可选的，用于提供更详细的变更说明。

### 页脚（footer） 

页脚是可选的，用于引用相关的Issue或破坏性变更说明。

- 引用Issue：`Fixes #123`
- 破坏性变更：以`BREAKING CHANGE:`开头，描述变更内容、理由和迁移说明

### 示例

```
feat(editor): 添加JSON格式化快捷键

添加Ctrl+Shift+F快捷键用于格式化JSON

Fixes #42
```

破坏性变更示例：

```
feat(api): 修改数据导出接口

BREAKING CHANGE: 数据导出API现在需要认证令牌。
迁移方法：在请求头中添加Authorization字段。
```

### 版本管理规则

使用上述提交规范时，semantic-release 会自动：

1. 分析提交消息确定版本变更类型：
   - `BREAKING CHANGE:` 开头的提交触发主版本更新 (1.0.0 -> 2.0.0)
   - `feat:` 类型提交触发次版本更新 (1.0.0 -> 1.1.0)
   - `fix:` 或 `perf:` 类型提交触发补丁版本更新 (1.0.0 -> 1.0.1)
2. 生成/更新CHANGELOG.md
3. 创建新的git标签
4. 发布GitHub Release

## Pull Request 流程

1. 确保您的代码与项目编码风格一致
2. 更新文档以反映任何更改
3. 提交前运行测试确保通过
4. 提交 Pull Request 到 `main` 分支
5. PR 描述中清晰说明您的更改内容和目的

## 功能请求

如果您有功能建议，请创建一个 Issue 并使用 "feature request" 标签。请尽可能详细地描述您的想法，如有可能附上样例或设计草图。

## Bug 报告

报告 bug 时，请包括：

- 问题简短描述
- 复现步骤
- 预期行为与实际行为
- 屏幕截图（如适用）
- 环境信息（浏览器、操作系统等）

## 代码审查

所有提交都需要经过代码审查。请耐心等待并对审查意见保持开放态度。

## 许可证

通过贡献代码，您同意您的贡献将在 [MIT 许可证](LICENSE) 下授权。

感谢您对 Datamorph 的贡献！
