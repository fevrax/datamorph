<div align="center">
  <img src="public/logo.png" alt="Datamorph" width="96" />
  <h1>Datamorph</h1>
  <p>面向开发者的数据处理工作台，支持多格式编辑、结构浏览、并排对比和数据转换。</p>
  <p><a href="https://data.ssooai.com/">在线使用</a> · <a href="https://github.com/fevrax/datamorph/releases">下载桌面版</a> · <a href="#docker-部署">Docker 部署</a></p>
</div>

## 开始使用

打开工作台后，直接粘贴数据，或从文档工具栏打开文件、载入示例。可以同时打开多个标签页，通过文档历史查看差异和恢复内容。界面支持简体中文、英文及浅色和深色主题。

桌面版从 [GitHub Releases](https://github.com/fevrax/datamorph/releases) 下载：macOS 提供 Apple 芯片和 Intel 版 DMG，Windows 提供 ARM64 和 x64 安装程序，Linux 提供 x64 的 AppImage、DEB 和 RPM。可以用同一发行页的 `SHA256SUMS` 校验文件。macOS 用户打开 DMG 后，将 Datamorph 拖到「应用程序」。当前 macOS 安装包未经 Apple 公证，Windows 安装包未经 Authenticode 签名。

从 v2.19.0 或更早版本升级时，请手动安装首个包含桌面更新器的版本。此后的 macOS、Windows NSIS 和 Linux AppImage 可从「设置 → 关于」或原生菜单检查并安装正式更新。应用默认自动检查更新，下载由用户发起，也可在关于页开启自动下载。安装会先请求确认，再保存工作区和设置。Linux DEB 和 RPM 会提示新版本，并提供发行页下载入口。

## 工作台功能

| 功能 | 用法 |
| --- | --- |
| 多格式编辑 | Monaco 编辑器提供语法高亮、自动格式识别和缩进检测。文件扩展名优先，也可以手动选择格式。 |
| 差异对比 | 并排查看两份文本的变化，两侧可独立识别缩进。 |
| JSON 结构视图 | 用树形展开节点，或在只读栏列视图中逐层浏览并复制节点的 JSONPath。表格视图支持导出 CSV 和 Excel（`.xlsx`）。 |
| JSON 编辑操作 | 校验 JSON / JSON5，按字段名排序，或在编辑器底部输入 JSONPath 提取数据。 |
| 解码与智能提示 | 识别时间戳、Base64、Unicode 转义和 URL 编码。JSON / JSON5 编辑与对比时还可预览内嵌 JSON、查看颜色和折叠容器的成员数量。提示保留原始文本。 |

**识别与编辑**支持 JSON、JSONC、JSON5、YAML、TOML、XML、CSV、TSV、INI、NDJSON、HTML、CSS、SCSS、LESS、SQL、JavaScript、TypeScript、Markdown、Protobuf 和普通文本。

**首次粘贴自动格式化**默认开启：在编辑视图中，将完整 JSON 粘贴到空文档会按当前缩进设置排版。已有内容中的粘贴和无效 JSON 均保留原样；可在「设置 → 通用设置 → 编辑器」中关闭。

**一键格式化**支持 JSON、JSONC、JSON5、YAML、HTML、CSS、SCSS、LESS、标准 SQL、JavaScript、TypeScript、Markdown 和 Protobuf，可在编辑及对比视图中使用。

## 工具箱

| 工具 | 用法 |
| --- | --- |
| JSONPath 查询 | 按 RFC 9535 语法提取字段、筛选数组和递归查找。例如 `$.users[*].name` 返回所有匹配的姓名。结果始终为数组，工具内有交互示例和语法指南。 |
| JSON AI 修复 | 用本地规则修复常见 JSON 语法错误，或调用 AI 修复复杂输入。 |
| 对象类型转换器 | 从 JSON 示例生成 TypeScript、Go、Java、Rust 等语言的类型定义。 |
| 数据格式转换 | 在 JSON、JSON5、YAML、TOML、XML 之间转换，也可以使用 AI 按提示转换。 |
| JWT 解析与验证 | 查看令牌的 Header 和 Payload，并验证签名。 |
| JSON 字段命名转换 | 在小驼峰、大驼峰、下划线、短横线和常量命名之间转换。 |
| 编码转换 | 转换 Base64、Base64URL、URL、Unicode、Hex 和 Binary 编码。 |
| Protobuf 排序工具 | 按声明顺序为字段和枚举值重新编号，预览差异后可复制、导出 `.proto` 或替换来源。重新编号可能影响二进制协议兼容性。 |

## Docker 部署

在仓库根目录执行以下命令，使用 Docker Hub 上发布的镜像。服务启动后打开 [http://localhost:13300](http://localhost:13300)。

```bash
docker compose -f deploy/docker-compose.yml up -d
```

如需自定义配置（例如 `APP_PORT`），将 `deploy/.env.example` 复制为 `deploy/.env`，取消所需配置项的注释，然后运行 `docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d`。

如需从当前源码构建，使用 `docker compose -f deploy/docker-compose.dev.yml up -d --build`。已发布的镜像标签见 [Docker Hub](https://hub.docker.com/r/fevrax/datamorph/tags)。

### 链接分享

右键单击普通文档标签并选择「分享文档」。创建端在本地加密标题、正文和语言快照，查看者用浏览器打开链接；也可以加设密码。链接片段包含解密所需的信息，请通过可信渠道分享。原文的后续修改不改变快照。

在「导入与新建 → 我的分享」复制或撤销由当前安装创建的链接。清除本地数据会丢失撤销凭证；撤销后，接收者已经保存的副本仍可保留。桌面端和 uTools 默认使用 `https://data.ssooai.com`，可在通用设置中切换站点。

### 部署与升级

新镜像由 Go 在容器内监听 `13200`。自定义端口映射请将容器端口从 `80` 改为 `13200`；默认 Compose 映射为 `13300:13200`。更新 Compose 文件并保留 `/data` 数据卷，默认 SQLite 数据库为 `/data/datamorph.db`。旧的 Nginx 配置与代理脚本可从部署中移除。

- 默认部署仅运行 Datamorph。已使用旧版 Compose 内置 PostgreSQL 的部署，升级时请保留原数据库卷和连接配置，并通过独立的 PostgreSQL 服务继续提供数据库连接。
- 外部 PostgreSQL 或 MySQL 8：通过 `DATABASE_URL` 指定容器可访问的数据库。URI 中的保留字符需要百分号编码。启动会自动运行版本化迁移。
- YAML 配置：参考 `apps/server/config.example.yaml`，挂载到容器内并设置 `CONFIG_FILE`。同名环境变量优先。

管理员可以运行 `docker compose -f deploy/docker-compose.yml exec datamorph /datamorph share delete <id>` 删除分享，参数取链接 `#` 后第一个 `.` 之前的 ID。

### 配置 AI

本地编辑、转换等常规工具可直接使用。使用 AI 功能时，在「设置 → AI 设置」中选择站点 API 或填写私有 OpenAI 兼容 API，uTools 环境还可使用 uTools AI。

自部署站点可在 [`deploy/.env.example`](deploy/.env.example) 基础上配置 `deploy/.env`，由 Datamorph Go 服务代理请求：

| 变量 | 用途 |
| --- | --- |
| `OPENAI_BASE_URL` | OpenAI 兼容 API 的 HTTPS 基础地址，包含 `/v1` 等供应商要求的路径前缀。 |
| `OPENAI_API_KEY` | 站点使用的服务端密钥。留空时关闭站点 AI。 |
| `OPENAI_MODELS` | 可选。用英文逗号分隔模型 ID。留空时从供应商获取模型列表。 |

修改后重新执行 `docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d`，本地开发则重启 `pnpm dev:server`。密钥只放在服务端 `.env`，公开部署可在供应商后台为站点密钥设置额度限制。

## 本地开发

使用 Node.js 22、项目指定的 pnpm 9 和 Go 1.27.5。在仓库根目录执行：

```bash
pnpm install --frozen-lockfile
pnpm dev:server # 终端 1，127.0.0.1:13200
pnpm dev        # 终端 2，127.0.0.1:13300
```

打开 Vite 输出的本地地址。`pnpm build` 生成 Web / PWA 产物 `apps/client/dist/`，`pnpm preview` 可预览构建结果，`pnpm test:regressions` 运行回归测试。桌面端开发、uTools 构建和提交规范见[贡献指南](CONTRIBUTING.md)。

## 项目链接

[报告问题或提出建议](https://github.com/fevrax/datamorph/issues) · [更新日志](CHANGELOG.md) · [MIT 许可证](LICENSE)
