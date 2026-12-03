# Datamorph 跨端桌面 App — PRD 与技术设计方案

> **关联 Issue**：[fevrax/datamorph#41 — 打包为跨端App](https://github.com/fevrax/datamorph/issues/41)  
> **参考关联**：[fevrax/datamorph#36 — 修复 uTools 发布时的问题](https://github.com/fevrax/datamorph/issues/36)（构建目标隔离协同收益）  
> **文档状态**：定稿评审（覆盖 Phase 1 + Phase 2 全量方案）

---

## 0. 已确认核心决策（Decision Lock）

| 决策项 | 已确认结论 | 对方案的关键影响 |
|---|---|---|
| **技术框架** | **Tauri v2** | 先执行 1–2 天三端 PoC 冒烟验证（Monaco / WASM Worker / WebKitGTK / macOS Edit 菜单），通过即全量实施 |
| **目标平台矩阵** | **macOS（`arm64` + `x64`）**<br>**Windows（`arm64` + `x64`）**<br>**Linux（`x64`：AppImage + deb + rpm）** | Windows 统一采用 **NSIS**（WiX/MSI 不支持 ARM64）；Rust 依赖坚持纯 Rust / `rustls`，避免 OpenSSL 交叉编译障碍 |
| **代码签名状态** | **无 Apple Developer / Windows 代码签名账号** | 强制启用免费 **Ed25519** 自动更新签名；macOS 采用 ad-hoc 签名并补齐首次打开引导；AI 凭据存储避开无签名 macOS Keychain 反复弹窗陷阱 |
| **前端包体瘦身** | **暂不做 Monaco Worker 裁剪** | 保持 [vite.config.ts](../vite.config.ts#L70-L78) 现有 `languageWorkers` 不动，零编辑器回归风险；仅做构建目标隔离（关闭非 Web 的 PWA）与运行期 Worker 闲置回收 |
| **交付范围** | **完整交付至 Phase 2** | 覆盖基础桌面化 + 自动发版/更新（Phase 1）+ 本地文件工作流、CLI 管道、托盘快呼、免 CORS 原生 HTTP、凭据安全存储（Phase 2） |

---

## 1. 产品定位与范围边界

### 1.1 多端形态定位

坚持 **「单代码库 + 多目标构建（`BUILD_TARGET=web | desktop | utools`）」**：

| 分发形态 | 核心场景 | 更新机制 | AI 线路能力 |
|---|---|---|---|
| **Web / Docker** | 零安装、自托管团队共享 | 镜像重建 + PWA Service Worker | 站点代理 + SSOOAI + 自定义 |
| **uTools 插件** | 随手呼出、借力 uTools 生态 | uTools 商店发布 | uTools AI + SSOOAI + 自定义 |
| **桌面 App（本次建设）** | 独立工作台、本地文件直读写、终端管道接入、托盘快呼、纯离线与免 CORS 本地模型 | **Tauri 原生自动更新**（Ed25519 校验） | SSOOAI + 自定义 + 本地模型（Ollama / 内网网关免 CORS） |

### 1.2 范围边界（In Scope vs Out of Scope）

- **In Scope（Phase 1 + Phase 2）**：
  - 多目标构建解耦（禁用非 Web 端 PWA/SW）与统一平台抽象层 `src/platform/`
  - Tauri v2 跨端壳工程、原生菜单栏、桌面快捷键、单实例、窗口状态记忆、关闭前安全刷盘
  - macOS（`arm64`/`x64`）、Windows（`arm64`/`x64`）、Linux（`x64`）GitHub Actions 自动化打包与原子 `latest.json` 自动更新
  - 本地文件关联（Open With）、拖拽路径绑定、`Cmd/Ctrl+S` 原地保存、外部变更检测与冲突对比
  - CLI 命令行工具（`datamorph <file>` 与 `curl ... | datamorph` Stdin 管道输入）
  - 系统托盘常驻、全局快捷键呼出与“一键剪贴板新建标签”、开机自启开关
  - 原生 HTTP 传输层（免 CORS 调本地 Ollama / 内网 AI，支持代理配置）
  - 适配无签名环境的 AI 凭据安全存储
- **Out of Scope（留待 Phase 3 或独立 Issue）**：
  - Monaco Worker 体积裁剪（由 [Issue #36](https://github.com/fevrax/datamorph/issues/36) 独立评估推进）
  - 拖拽标签拆分为多窗口协同
  - 50MB+ 超大文件解析引擎下沉 Rust
  - Homebrew Cask / Winget / AUR 包管理器自动同步与 `datamorph://` 深度链接（可配合 [Issue #39](https://github.com/fevrax/datamorph/issues/39) 另行推进）

---

## 2. 总体技术架构

### 2.1 分层架构图

```mermaid
flowchart TD
    subgraph UI["React 前端层（100% 跨端复用）"]
        Pages["编辑器 / 工具箱 / 设置（新增桌面端设置页）/ 关于页"]
        Stores["Zustand Stores（TabStore 扩展 localFile / Settings / OpenAI）"]
        Workers["Web Workers（JSON / Format / Conversion / SmartDisplay，新增闲置回收）"]
    end

    subgraph Adapter["Platform Bridge 抽象层（src/platform/）"]
        Runtime["运行态与能力矩阵（web / desktop / utools + os）"]
        FileIO["文件打开 / 原地保存 / 另存为 / 拖拽路径 / 外部变更校验"]
        ClipExt["剪贴板 / 外链打开"]
        Updater["更新适配（Desktop Updater / PWA / GitHub Release Check）"]
        NetSec["原生 HTTP Fetch（AI 免 CORS）/ 凭据存储（SecretStorage）"]
        SysInt["托盘 / 全局快捷键 / CLI 安装 / 开机自启"]
    end

    subgraph Hosts["运行时宿主"]
        WebHost["Browser / PWA / Docker Nginx"]
        UtoolsHost["uTools Plugin Runtime"]
        TauriHost["Tauri v2 Rust Core（FS / Dialog / Updater / HTTP / Tray / CLI / Single-Instance）"]
    end

    Pages --> Adapter
    Stores --> Adapter
    Pages --> Workers
    Adapter --> WebHost
    Adapter --> UtoolsHost
    Adapter --> TauriHost
```

### 2.2 仓库目录规划

```text
datamorph/
├── src/
│   ├── platform/
│   │   ├── index.ts              # 统一导出 platform 单例与 isDesktopApp / isUtools / isWeb
│   │   ├── types.ts              # PlatformBridge、LocalFileHandle、UpdateStatus 等契约
│   │   ├── web.ts                # 浏览器 / PWA 实现
│   │   ├── utools.ts             # uTools 宿主实现（收口原 env.ts / clipboard.ts）
│   │   └── desktop.ts            # Tauri v2 实现（按 BUILD_TARGET=desktop 动态加载，Web 零增量）
│   └── components/
│       ├── desktop/
│       │   └── DesktopUpdateManager.tsx   # 桌面端非侵入更新提示卡片 + 下载进度
│       └── setting/sections/
│           └── DesktopSettings.tsx        # 仅桌面端显示的「桌面端」设置页
├── src-tauri/
│   ├── Cargo.toml                # Tauri v2 + 官方插件（纯 Rust / rustls，无 OpenSSL）
│   ├── tauri.conf.json           # identifier: com.fevrax.datamorph、文件关联、Updater 公钥、CSP
│   ├── capabilities/
│   │   └── default.json          # 最小权限声明
│   ├── icons/                    # 由 public/datamorph-logo-source.png (1254x1254) 生成
│   └── src/
│       ├── main.rs               # 入口（含 CLI stdin 管道检测与单实例转发前处理）
│       ├── lib.rs                # 插件初始化、待打开队列、事件桥接、关闭前拦截
│       ├── menu.rs               # 三端原生菜单栏（保障 macOS Cmd+C/V/X/Z/A）
│       ├── tray.rs               # 系统托盘与右键菜单
│       ├── cli.rs                # CLI 参数解析、Stdin 临时文件落盘、PATH/shim 安装卸载
│       ├── file_ops.rs           # 本地文件读取（含大小护栏）、原子写回、mtime/hash 校验
│       └── secrets.rs            # 无签名友好的凭据安全存储（Win DPAPI / macOS&Linux 0600 加密）
└── .github/workflows/
    ├── release.yaml              # 现有主发布流：新增 desktop 并行 job
    ├── desktop.yaml              # 5 目标构建矩阵 + 原子聚合 latest.json 上传 GitHub Release
    └── desktop-ci.yaml           # PR 涉及桌面改动时的干跑编译检查（不发布）
```

---

## 3. 代码库现状改造清单（Phase 1 必改项）

基于当前仓库源码排查，桌面化前必须收口以下 7 处现有实现：

| # | 现状位置 | 问题描述 | 改造方案 |
|---|---|---|---|
| 1 | [openAIService.ts](../src/services/openAIService.ts#L137-L154) & [AIModelPicker.tsx](../src/components/ai/AIModelPicker.tsx#L43-L55) | 用 `/^https?:$/` 判断站点代理；Windows WebView2 使用 `http://tauri.localhost` 会误判可用导致 `/api/ai/v1` 请求报错 | 改为基于 `platform.capabilities.siteAIProxy`（仅 `web` 为 `true`）；桌面端自动隐藏「站点代理」线路，首次默认切至「自定义线路」并引导配置 |
| 2 | [vite.config.ts](../vite.config.ts#L80-L159) & [main.tsx](../src/main.tsx#L73-L74) | 无条件启用 `VitePWA` 与 `<PWAUpdateManager />`，在桌面端导致 33MB 重复预缓存、30 分钟轮询与冲突 reload | 通过 `BUILD_TARGET=desktop` 禁用 `VitePWA`；`main.tsx` 按 `runtime` 条件挂载 `<PWAUpdateManager />` 或 `<DesktopUpdateManager />` |
| 3 | [indexPage.tsx](../src/pages/indexPage.tsx#L103-L112)、[tableExport.ts](../src/utils/tableExport.ts#L304)、[MonacoDataEditor.tsx](../src/components/monacoEditor/MonacoDataEditor.tsx#L396) | 导出/下载均依赖 `URL.createObjectURL` + `<a download>`，在 WKWebView/WebKitGTK 下常无响应 | 统一走 `platform.saveFile(...)`（支持文本与 `Uint8Array` 如 XLSX），桌面端唤起原生 Save Dialog 落盘 |
| 4 | [decoderEngine.ts](../src/components/monacoEditor/decorations/decoderEngine.ts#L251)、[ImagePreview.tsx](../src/components/workspace/ImagePreview.tsx#L55) | 直接调用 `window.open`，绕过了 [env.ts](../src/utils/env.ts#L21-L33) 的 `openExternal` | 全局收口至 `platform.openExternal(url)`，桌面端调用 `tauri-plugin-opener`，同时在 Rust 侧拦截新窗口导航 |
| 5 | [clipboard.ts](../src/utils/clipboard.ts#L13-L30) | 仅适配 `window.utools`，非 HTTPS 自定义协议下 `navigator.clipboard.readText()` 易受限 | 扩展至 `platform.clipboard`，桌面端走 `tauri-plugin-clipboard-manager` |
| 6 | [decorationInit.ts](../src/components/monacoEditor/decorations/decorationInit.ts#L31-L34) | `@monaco-editor/loader` 默认含 `cdn.jsdelivr.net` 回退配置（另见 Issue #36） | 确保所有编辑器入口强制经 `initMonacoGlobally()` 注入本地 `monaco`，并在 `tauri.conf.json` 配置严格 CSP 禁止外部脚本 |
| 7 | [PWAUpdateManager.tsx](../src/components/pwa/PWAUpdateManager.tsx#L15-L16) | `flushTabStore()` + `flushSettingsStore()` 仅在 PWA 更新前触发，窗口关闭时存在防抖未落盘风险 | 抽离公共 `flushAllStores()`；桌面端在 `onCloseRequested` 和更新重启前强制调用（1500ms 超时兜底） |

---

## 4. Phase 1 详细设计：核心桌面化与原生壳基础

### 4.1 Tauri v2 依赖插件清单（覆盖 Phase 1 + Phase 2）

| 插件 / Crate | 用途 | 所属阶段 |
|---|---|---|
| `tauri-plugin-dialog` | 原生文件打开 / 保存 / 确认弹窗 | Phase 1 |
| `tauri-plugin-fs` | 安全作用域内的文件读写辅助 | Phase 1 |
| `tauri-plugin-opener` | 系统默认浏览器打开外链 / 在 Finder·资源管理器中显示文件 | Phase 1 |
| `tauri-plugin-clipboard-manager` | 绕开 WebView 限制的系统剪贴板读写 | Phase 1 |
| `tauri-plugin-single-instance` | 单实例保护 + 二次启动/文件关联/CLI 参数转发主窗口 | Phase 1 |
| `tauri-plugin-window-state` | 记住窗口宽高、位置与最大化状态 | Phase 1 |
| `tauri-plugin-updater` | 基于 `latest.json` 与 Ed25519 签名的应用内自动更新 | Phase 1 |
| `tauri-plugin-process` | 更新安装后 `relaunch()` / 托盘彻底退出 `exit(0)` | Phase 1 |
| `tauri-plugin-http` | Rust 侧原生 HTTP 请求（AI 免 CORS + 代理支持） | Phase 2 |
| `tauri-plugin-global-shortcut` | 可选全局快捷键（呼出窗口 / 读取剪贴板新建标签） | Phase 2 |
| `tauri-plugin-autostart` | 系统开机自启（macOS LaunchAgent / Win 注册表 / Linux `.desktop`） | Phase 2 |

> [!IMPORTANT]
> **交叉编译纯洁性约束**：`src-tauri/Cargo.toml` 中所有网络与加密依赖必须使用 **`rustls` / 系统原生 TLS**，严禁引入依赖系统 C 库 `openssl-sys` 的 crate，以保证 `windows-latest` 交叉编译 `aarch64-pc-windows-msvc` 与 `macos-latest` 交叉编译 `x86_64-apple-darwin` 零环境故障。

### 4.2 原生菜单栏、窗口 Chrome 与桌面快捷键

- **macOS 原生菜单栏（`src-tauri/src/menu.rs`）**：
  - 必须显式注册标准 **Edit** 菜单项（`Undo / Redo / Cut / Copy / Paste / Select All`），否则 WKWebView 中 `Cmd+C/V/X/Z/A` 会失效。
  - **File** 菜单：新建标签（`Cmd/Ctrl+T`）、打开文件（`Cmd/Ctrl+O`）、保存（`Cmd/Ctrl+S`）、另存为（`Cmd/Ctrl+Shift+S`）、关闭标签（`Cmd/Ctrl+W`）。
  - **App / Help** 菜单：偏好设置（`Cmd/Ctrl+,`）、检查更新、查看 GitHub 仓库、打开数据目录。
- **窗口外观**：
  - **macOS**：`titleBarStyle: "Overlay"` + `hiddenTitle: true`，[default.tsx](../src/layouts/default.tsx#L79-L89) 左侧栏顶部在 macOS 桌面端增加交通灯安全区（`padding-top: 32px`）与 `data-tauri-drag-region`。
  - **Windows / Linux**：使用系统原生标题栏（避免自绘窗口边框、Snap 贴靠与 Wayland/X11 装饰兼容性问题），窗口背景色同步浅色/深色主题防止启动白屏闪烁。
- **单实例与窗口关闭语义**：
  - `Cmd/Ctrl+W` 关闭当前标签；当只剩最后一个空白标签时，不强制杀死进程（macOS 隐藏窗口，Windows/Linux 按“关闭按钮行为”设置决定隐藏到托盘或退出）。
  - 拦截窗口 `onCloseRequested`：若当前存在 **绑定本地文件且未保存修改** 的标签，弹出原生三态确认框（保存并关闭 / 放弃更改 / 取消）；确认关闭前执行 `flushAllStores()` 刷盘。

### 4.3 性能与内存预算（不裁剪 Monaco 下的务实基线）

由于本阶段 **暂不做 Monaco Worker 瘦身**，前端 `dist/` 约 32.6MB（打包压缩进 DMG/NSIS/AppImage 后壳+前端合计约 18–32MB），设定如下量化验收基线：

| 指标 | 目标基线（不瘦身前提） | 优化抓手 |
|---|---|---|
| **安装包体积**（各平台独立架构） | **≤ 35 MB** | 禁用 PWA 重复缓存、排除 `public/pwa-*.png` 与 `datamorph-logo-source.png`、`opt-level = "z"` + `lto = true` + `strip = true` 压缩 Rust 二进制 |
| **冷启动至编辑器可交互（TTI）** | **≤ 1.5s** | 保持 [useMonacoInit.ts](../src/components/monacoEditor/useMonacoInit.ts) 懒初始化单例，窗口延迟到前端首帧就绪再 `show()` 避免白屏 |
| **空闲单标签常驻内存** | **≤ 180 MB** | 依托系统 WebView（无独立 Chromium 基线） |
| **空闲 Worker 内存回收** | **操作停止 60s 后释放 Worker 堆** | 优化 [client.ts](../src/workers/client.ts#L32-L36) 空闲池，给 `idle` Worker 增加 60s TTL 自动 `terminate()`（尤其是加载了 `@wasm-fmt/clang-format` 的 `format.worker`） |

---

## 5. 自动化打包与自动更新流水线设计

### 5.1 发布流水线拓扑（无缝接入现有 `semantic-release`）

与现有 [.github/workflows/release.yaml](../.github/workflows/release.yaml) 集成，`desktop` Job 与 `docker` Job 并行触发，消费同一组 `version` 与 `sha`：

```mermaid
flowchart LR
    Push["Push to main"] --> SR["release job（semantic-release）"]
    SR -- "published == true\n(version, sha)" --> Docker["docker.yaml\n（Docker Hub 镜像）"]
    SR -- "published == true\n(version, sha)" --> Build["desktop.yaml · build matrix"]

    subgraph Matrix["5 目标并行构建矩阵"]
        M1["macos-latest\naarch64-apple-darwin\n(.dmg + .app.tar.gz + .sig)"]
        M2["macos-latest\nx86_64-apple-darwin\n(.dmg + .app.tar.gz + .sig)"]
        M3["windows-latest\nx86_64-pc-windows-msvc\n(NSIS .exe + .sig)"]
        M4["windows-latest\naarch64-pc-windows-msvc\n(NSIS .exe + .sig)"]
        M5["ubuntu-22.04\nx86_64-unknown-linux-gnu\n(.AppImage + .sig + .deb + .rpm)"]
    end

    Build --> Matrix
    Matrix --> Publish["publish-desktop job\n1. 下载全部 5 组产物（缺一不发）\n2. 上传安装包与签名至 Release vX.Y.Z\n3. 聚合 5 平台签名生成 latest.json 并最后原子上传"]
```

### 5.2 5 目标构建矩阵明细

| 矩阵项 | Runner | Rust Target | `--bundles` | 发布产物（GitHub Release） | `latest.json` Platform Key |
|---|---|---|---|---|---|
| macOS Apple Silicon | `macos-latest` | `aarch64-apple-darwin` | `dmg,app` | `Datamorph_{ver}_aarch64.dmg`<br>`Datamorph_aarch64.app.tar.gz` (+ `.sig`) | `darwin-aarch64` |
| macOS Intel | `macos-latest` | `x86_64-apple-darwin` | `dmg,app` | `Datamorph_{ver}_x64.dmg`<br>`Datamorph_x64.app.tar.gz` (+ `.sig`) | `darwin-x86_64` |
| Windows x64 | `windows-latest` | `x86_64-pc-windows-msvc` | **`nsis`** | `Datamorph_{ver}_x64-setup.exe` (+ `.sig`) | `windows-x86_64` |
| Windows ARM64 | `windows-latest` | `aarch64-pc-windows-msvc` | **`nsis`** | `Datamorph_{ver}_arm64-setup.exe` (+ `.sig`) | `windows-aarch64` |
| Linux x64 | **`ubuntu-22.04`** | `x86_64-unknown-linux-gnu` | `appimage,deb,rpm` | `Datamorph_{ver}_amd64.AppImage` (+ `.sig`)<br>`Datamorph_{ver}_amd64.deb` / `.rpm` | `linux-x86_64` |

> [!WARNING]
> **三个关键 CI 防坑约束**：
> 1. **Windows 必须显式指定 `--bundles nsis`**：Tauri v2 中 WiX/MSI 不支持 `aarch64-pc-windows-msvc`；统一用 NSIS 后，x64 与 arm64 共用同一套安装与自动更新逻辑（Tauri v2 `createUpdaterArtifacts: true` 下 NSIS `.exe` 本身即更新载荷，直接配 `.exe.sig`）。
> 2. **Linux 必须固定 `ubuntu-22.04`**：禁止使用 `ubuntu-latest`（24.04），避免高版本 glibc 导致 AppImage 在 Ubuntu 22.04 / Debian 12 等主流发行版无法启动。
> 3. **原子发布 `latest.json`**：绝不在矩阵各 Job 内各自覆写 `latest.json`，而是所有 5 个矩阵 Job 全部成功后，由下游 `publish-desktop` Job 汇总生成单一 `latest.json` 并最后上传，防止某平台构建失败时客户端拉到残缺清单。

### 5.3 版本注入、缓存与离线测试护栏

- **版本同步**：CI 透传 `APP_VERSION=${{ inputs.version }}`、`APP_COMMIT_SHA=${{ inputs.sha }}`、`APP_BUILD_TIME` 与 `BUILD_TARGET=desktop` 给 Vite（完全复用 [appBuildInfo.ts](../config/appBuildInfo.ts)）；通过 `tauri build --config '{"version":"${{ inputs.version }}"}'` 动态注入壳版本号，无需改写仓库中的静态版本号文件。
- **CI 加速**：配置 `Swatinem/rust-cache@v2`（`workspaces: './src-tauri -> target'`）+ pnpm store 缓存；PR 阶段仅在修改 `src-tauri/`、`src/platform/`、`package.json`、`vite.config.ts` 时触发 `desktop-ci.yaml` 干跑验证。
- **工作流回归测试**：扩展 [.github/tests/release-workflows.test.mjs](../.github/tests/release-workflows.test.mjs)，增加对 `desktop.yaml` 接线、5 个 target 矩阵、`ubuntu-22.04` 锁定、NSIS 约束及 `inputs.sha` 传递的离线断言。

### 5.4 无代码签名账号下的完整策略与自动更新闭环

| 机制 | 策略说明 | 用户体验与注意事项 |
|---|---|---|
| **Ed25519 自动更新签名（强制）** | 本地 `pnpm tauri signer generate` 生成免费密钥对；私钥写入 GitHub Secret `TAURI_SIGNING_PRIVATE_KEY`（及密码），公钥写死在 `tauri.conf.json` | 零费用保障所有更新包防篡改；任何未经私钥签名的更新载荷都会被客户端直接拒绝 |
| **macOS（无 Developer ID）** | 保持默认 **ad-hoc 签名**（Apple Silicon 必须有 ad-hoc 签名才能运行）；CI 预留 `APPLE_CERTIFICATE` / `APPLE_ID` 可选条件分支，未来有账号即插即用 | 首次下载 `.dmg` 安装后，Gatekeeper 会提示未验证开发者。在 Release Notes 与 README 显著位置提供标准解锁方式：`xattr -cr /Applications/Datamorph.app`（或在系统设置→隐私与安全性点击“仍要打开”）。**一旦完成首次解锁，后续应用内 Tauri 自动更新可正常替换 `.app` 并重启**（需在 PoC 实测验证 `/Applications` 覆盖与重启行为） |
| **Windows（无 Authenticode）** | CI 预留签名钩子；未来可零成本申请 **SignPath.io** 开源免费证书 | 首次运行 NSIS 安装包时 SmartScreen 弹蓝色警告（点“更多信息 → 仍要运行”）。**应用内自动更新完全不受影响**（依赖 Ed25519 校验） |
| **Linux（无需 OS 签名）** | AppImage 直接支持应用内自动更新；`.deb` / `.rpm` 运行期通过检测 `APPIMAGE` 环境变量自动降级 | AppImage 一键下载安装重启；`.deb`/`.rpm` 检测到新版本时展示新版本号与一键打开 Release 页下载，避免写只读系统目录报错 |

### 5.5 自动更新客户端流程

```mermaid
sequenceDiagram
    participant App as Datamorph Desktop
    participant GH as GitHub Releases (latest.json)
    participant Store as Tab/Settings Store
    participant Updater as tauri-plugin-updater

    App->>GH: 启动延迟 5s / 每 6 小时 / 关于页手动触发
    GH-->>App: 返回匹配当前 OS+Arch 的版本、更新日志、URL 与 Ed25519 签名
    alt 存在更高稳定版本
        App->>App: 右下角非侵入卡片提示（可「忽略此版本」「稍后提醒」「查看更新日志」）
        Note over App: 用户主动点击「立即更新」
        App->>Updater: 流式下载更新包（实时回调展示进度百分比与已下载大小）
        Updater->>Updater: 内置公钥校验 Ed25519 签名
        App->>Store: flushAllStores()（确保未落盘编辑与设置 100% 保存）
        Store-->>App: 落盘完成
        App->>Updater: install() + relaunch()
    end
```

- **关于页融合**：升级 [AboutContent.tsx](../src/components/setting/sections/AboutContent.tsx)，桌面端「检查更新」直接调用 `platform.updater.check()`，就地展示“发现新版本 → 下载进度条 → 安装并重启”，并在网络超时/下载失败时提供“重试”与“在浏览器中手动下载”兜底（照顾国内访问 GitHub Releases 较慢的场景）。
- **端点扩展预留**：`tauri.conf.json` 支持多 `endpoints` 数组顺序回退，后续如需挂接 Cloudflare R2 / CDN 镜像站无需改动客户端更新状态机。

---

## 6. Phase 2 详细设计：桌面端核心生产力跃迁

### 6.1 本地文件原生工作流（文件关联 + 路径绑定 + 原地保存 + 外部变更）

#### 1) 数据模型扩展（完全向后兼容）

在 `src/store/useTabStore.ts` 的文档型 `TabItem` 上增加可选字段（Web/uTools 与旧数据无此字段，零迁移风险）：

```ts
export interface LocalFileBinding {
  /** 规范化后的本地文件绝对路径 */
  path: string;
  /** 上次从磁盘读取或成功保存时的内容轻量指纹（FNV-1a / SHA-256 截断），用于 O(1) 判断脏状态 */
  savedHash: string;
  /** 上次读取/保存时的文件修改时间戳（毫秒），用于外部变更快速检测 */
  savedMtimeMs: number;
  /** 文件是否只读（只读时 Cmd+S 自动转为另存为） */
  readOnly?: boolean;
}
```

- **脏状态定义**：`isDirty = Boolean(tab.localFile && hashContent(tab.content) !== tab.localFile.savedHash)`。
  - 标签栏在 `isDirty` 时于标题旁显示轻量圆点，悬停标签 Tooltip 展示完整本地文件路径，标签右键菜单新增「在访达/资源管理器中显示」「复制文件路径」。
  - 未绑定本地文件的临时草稿标签不显示未保存弹窗，继续沿用现有 IndexedDB 自动持久化机制。

#### 2) 文件打开入口统一收敛（解决冷启动竞态）

支持 4 种本地文件入口，全部走同一条 Rust 命令与事件通路：
1. **系统文件关联（双击 / 右键「打开方式」）**：在 `tauri.conf.json` 的 `bundle.fileAssociations` 注册 `.json`, `.json5`, `.jsonc`, `.yaml`, `.yml`, `.toml`, `.xml`, `.proto`, `.csv`, `.tsv`, `.ndjson`, `.jsonl`。
2. **文件拖拽进窗口**：监听 Tauri 原生 `onDragDropEvent`（拿到真实绝对路径，而非 HTML5 仅给 `File` 对象无路径）。
3. **原生打开对话框**：`Cmd/Ctrl+O` 或工具栏「打开文件」唤起 `tauri-plugin-dialog`。
4. **CLI 命令行传入**：`datamorph path/to/file.json`（见 6.2 节）。

**关键防竞态机制（冷启动队列）**：
- macOS（`RunEvent::Opened { urls }`）或 Windows/Linux（冷启动 `argv`）往往早于 React/Zustand Hydrate 完成。
- Rust 侧维护线程安全的 `PendingOpenQueue: Mutex<Vec<OpenPayload>>`：
  - 若前端尚未调用 `desktop_mark_ready`，将路径/stdin 载荷推入队列；
  - 前端在 `useTabStore` hydrate 完毕后调用 `desktop_take_pending_opens()` 一次性拉取并消费全部队列，此后进入实时事件监听（`desktop://open-payload`）。
- **标签去重**：若同一绝对路径已在某个标签打开，则直接激活该标签并触发一次外部变更检查，不重复创建副本。
- **文件体积安全阀**：Rust `read_local_file` 先查 `metadata.len()`：
  - `≤ 20 MB`：直接 UTF-8 读取并自动按扩展名识别语言；
  - `> 20 MB`：返回体积超限信息，前端弹窗确认（提示可能卡顿或建议用专用大文件工具），用户确认后再读；非 UTF-8 二进制文件直接给出清晰错误提示。

#### 3) 原地保存与外部变更检测

- **原子原地保存（`write_local_file_atomic`）**：
  - 按 `Cmd/Ctrl+S` 时：有 `localFile.path` 且非只读 -> 先校验当前磁盘 `mtime` 是否与 `savedMtimeMs` 一致（防止静默覆盖外部编辑）；若一致，写入同目录临时文件后 rename 原子替换（若跨设备或权限受限则回退直写），返回最新 `mtimeMs`，更新 `savedHash` 与 `savedMtimeMs`。
  - 无 `localFile.path` -> 自动弹出原生 Save Dialog，保存成功后将路径绑定回当前标签。
- **外部变更轻量检测（避免为几十个标签开大量文件句柄）**：
  - 触发时机：主窗口重新获得焦点（`window focus`）、切换到该标签页、或按下 `Cmd/Ctrl+S` 保存前。
  - 调用 Rust `stat_local_file(path)` 检查 `mtimeMs` 与 `exists`：
    - 若磁盘文件被外部删除 -> 顶部轻提示“原文件已移动或删除”，保留当前编辑内容，允许用户 `Cmd/Ctrl+S` 重新保存；
    - 若磁盘文件已变化且当前标签 **无未保存修改** -> 自动重载最新内容并轻量 Toast 提示；
    - 若磁盘文件已变化且当前标签 **有未保存修改（双向冲突）** -> 编辑器顶部展示操作条：**「查看对比（直接切入内置 Diff 视图对比本地修改与磁盘新版）/ 加载磁盘版本 / 仍用当前内容覆盖」**。

---

### 6.2 CLI 命令行集成（文件打开 + Stdin 管道）

让开发者在终端中无缝把任何文本/接口响应送入 Datamorph：

```bash
# 打开单个或多个本地文件（自动绑定路径，支持原地保存）
datamorph config.yaml schema.proto

# 将命令输出通过管道直接送入 Datamorph 新标签（自动识别格式）
curl -s https://api.github.com/repos/fevrax/datamorph | datamorph
kubectl get pods -o yaml | datamorph --title "k8s-pods" --lang yaml
```

#### 核心技术设计

1. **支持的参数约定（极简实用）**：
   - `datamorph [FILES...]`：打开一个或多个文件（自动转为绝对路径，解决不同终端工作目录差异）
   - `--title <name>`：为管道输入指定标签标题（默认留空交由现有格式识别或 AI 自动命名）
   - `--lang <languageId>`：强制指定语法语言（默认自动检测）
   - `--new-tab`：无参数时强制新建空白标签并聚焦窗口
   - `-v / --version`、`-h / --help`：直接输出版本/帮助后退出，不拉起 GUI
2. **Stdin 管道防 `ARG_MAX` 溢出机制**：
   - 进程启动极早期（`main.rs` 创建 Tauri 窗口前）检测 `!std::io::stdin().is_terminal()`；
   - 流式读取 stdin（硬上限 20MB，超限时截断并附带标记提示），落盘至应用私有缓存目录 `cache_dir/cli-pipes/<uuid>.tmp`（权限 `0600`）；
   - 通过 `tauri-plugin-single-instance` 将极短的载荷描述符 `{ kind: "stdin_pipe", tempPath, title, lang }` 传递给已运行主实例（或直接入冷启动队列）；
   - 前端读取完毕建立标签后，立即调用 Rust 删除该临时文件（同时每次启动清理超过 24 小时的残留临时文件）。
3. **三端安装与 PATH 集成（无需手动折腾）**：
   - **macOS**：在「设置 → 桌面端 → 命令行工具」提供一键「安装 `datamorph` 命令」/「卸载」：
     - 优先检测 `~/.local/bin` 是否在用户 `PATH`，否则通过系统提权（`osascript`）在 `/usr/local/bin/datamorph` 创建指向 `/Applications/Datamorph.app/Contents/MacOS/datamorph` 的符号链接，并检测当前状态（已安装 / 路径失效 / 未安装）。
   - **Linux**：`.deb`/`.rpm` 安装包自带 `/usr/bin/datamorph`；AppImage 用户可在「设置 → 桌面端」一键生成 `~/.local/bin/datamorph` wrapper 脚本指向当前 `$APPIMAGE` 路径。
   - **Windows（关键子系统坑点规避）**：
     - Windows 下 GUI 子系统主程序（`#![windows_subsystem = "windows"]`）直接从 PowerShell/CMD 调用时，终端不会等待退出且无法把 `--help`/`--version` 打印到控制台，部分终端对管道句柄传递也存在兼容问题。
     - **方案**：在 `src-tauri` 内额外编译一个极小（< 400KB，零 GUI/WebView 依赖）的控制台辅助二进制 `datamorph-cli.exe`（发布打包时重命名为 `datamorph.exe` 放在安装目录 `bin/` 下，NSIS 安装时写入用户级 `HKCU\Environment\Path`，无需管理员权限），负责处理 `--help`/`--version`、读取 stdin 写临时文件并唤起主进程 `Datamorph.exe`，体验对齐 VS Code 的 `code` 命令。

---

### 6.3 系统托盘、全局快捷键与桌面端设置页

1. **系统托盘（`src-tauri/src/tray.rs`）**：
   - **图标规范**：macOS 使用单色 Template Icon（自动适配亮暗菜单栏）；Windows/Linux 使用多分辨率彩色托盘图标。
   - **右键/点击菜单**：
     - 显示 / 隐藏 Datamorph
     - 新建空白标签
     - **从剪贴板新建标签**（读取剪贴板文本 → 自动新建标签 + 格式识别 + 聚焦主窗口）
     - 分隔线
     - 检查更新
     - 退出 Datamorph（真正退出，不受“关闭到托盘”影响）
   - **关闭按钮行为（可配置）**：
     - macOS：点击红色关闭按钮默认隐藏窗口保留应用（符合 macOS 习惯），`Cmd+Q` 彻底退出；
     - Windows / Linux：默认点击 `X` 直接退出，提供「关闭主窗口时最小化到托盘」开关（避免用户找不到退出入口）。
2. **全局快捷键（`tauri-plugin-global-shortcut`）**：
   - 默认**全部留空关闭**（绝不静默劫持用户的全局快捷键），在「设置 → 快捷键」（或「桌面端」设置）新增「系统全局快捷键」区块：
     - **呼出 / 隐藏主窗口**（支持一键录制组合键，自动检测快捷键注册冲突并给出明确错误提示）；
     - **从剪贴板快速打开并识别**（全局一键把刚复制的 JSON / JWT / Base64 / YAML 拉进 Datamorph，直接复刻 uTools 最高频效率闭环）。
3. **开机自启动（`tauri-plugin-autostart`）**：
   - 在「设置 → 桌面端」提供开关，默认关闭；可选配合“自启动时静默隐藏至托盘”。
4. **独立「桌面端」设置分组（`DesktopSettings.tsx`）**：
   - 仅 `runtime === "desktop"` 时在设置侧边栏显示，避免污染 Web/uTools 界面。集中收纳：
     - 自动更新偏好（启动自动检查开关、立即检查）
     - 窗口与托盘行为（关闭到托盘开关、开机自启）
     - CLI 命令行工具安装状态与一键安装/卸载
     - 网络代理设置（跟随系统 / 自定义 HTTP·SOCKS5 代理地址，作用于原生 HTTP AI 与自动更新）
     - 应用数据与日志目录一键打开（方便用户手动备份或反馈排查）

---

### 6.4 原生 HTTP 传输层（免 CORS 调本地与私有 AI）

- **解决痛点**：桌面端接入本地 Ollama（`http://localhost:11434/v1`）、LM Studio、OneAPI 或企业内网 OpenAI 兼容网关时，WebView 的 CORS 预检经常直接拦截请求。
- **架构接入（极低侵入）**：
  - OpenAI JS SDK v4 原生支持 `new OpenAI({ apiKey, baseURL, fetch: customFetch })`。
  - 在 `src/platform/desktop.ts` 提供 `getAIFetch()`，底层桥接 `@tauri-apps/plugin-http`（Rust `reqwest` + `rustls`，支持读取系统代理或用户在桌面端设置页填写的自定义代理）。
  - 同时将 [useOpenAIConfigStore.ts](../src/store/useOpenAIConfigStore.ts#L341) 拉取 `/models` 的 `fetch(...)` 也统一切换为 `platform.fetch(...)`。
- **流式 SSE 与取消兜底方案**：
  - PoC/开发阶段重点验证 `@tauri-apps/plugin-http` 返回的 `Response.body` 在流式逐 token 吐出与 `AbortSignal` 立即中断（对应现有 `AIRequestLifecycle`）下是否存在缓冲延迟；
  - 若存在缓冲延迟或取消滞后，采用 **Rust 专用流式 Command（`ai_http_stream` + Tauri v2 `Channel<Vec<u8>>` + `CancellationToken`）** 包装成标准 `ReadableStream` 返回给 `customFetch`，对外仍保持标准 `fetch` 签名，不改动上层任何 AI 业务代码。
- **快捷本地预设（体验加分项）**：在桌面端「设置 → AI 设置 → 自定义线路」地址输入框下提供一键填入快捷芯片（如 `Ollama (http://localhost:11434/v1)`、`LM Studio (http://localhost:1234/v1)`），并允许本地无鉴权模型（如 Ollama）免填真实 API Key（自动以占位值跳过空 Key 校验）。

---

### 6.5 AI API 凭据安全存储（针对无签名账号的专项避坑设计）

> [!CAUTION]
> **无签名 macOS 的 Keychain 陷阱**：macOS Keychain 的 ACL 强绑定二进制代码签名（Designated Requirement）。在**无 Apple Developer ID 签名**的前提下，每次应用自动更新后签名都会变化，若将 API Key 存入 macOS Keychain，用户**每次升级都会被系统弹窗反复索要登录密码**，体验极差。

因此采用 **`SecretStorage` 平台分层策略**（Rust `src-tauri/src/secrets.rs` 实现，不把明文 Key 放进 IndexedDB）：

| 平台 | 默认存储机制（无签名友好） | 安全等级与更新表现 |
|---|---|---|
| **Windows**（x64 / arm64） | 调用 Windows 原生 **DPAPI**（`CryptProtectData`）加密后落盘至 `%APPDATA%/com.fevrax.datamorph/secrets.bin` | 绑定当前 OS 用户账户、**不绑定代码签名**；系统级强加密且自动更新 **0 弹窗** |
| **macOS**（arm64 / x64） | 落盘至 `~/Library/Application Support/com.fevrax.datamorph/secrets.bin`（目录 `0700`、文件 `0600`），采用应用本地独立主密钥（`0600` 分离存放）+ **AES-256-GCM** 加密 | 避免明文落入 IndexedDB/日志与普通扫描，且无签名自动更新 **0 弹窗**；预留 Keychain 后端，未来购置 Apple Developer 证书后可无缝升级 |
| **Linux**（x64） | 优先检测桌面环境 Secret Service（`org.freedesktop.secrets` / libsecret）是否可用；无头或不可用时平滑回退至 `$XDG_CONFIG_HOME/com.fevrax.datamorph/secrets.bin`（`0600` + AES-256-GCM） | 兼容 GNOME/KDE 桌面与精简 WM 环境，不因缺少 keyring daemon 导致保存失败 |

- **透明迁移**：桌面端首次启动时，若检测到 IndexedDB `openai-config` 中存在非空 `ssooaiRoute.apiKey` / `customRoute.apiKey`，自动迁移写入 `SecretStorage` 并将 IndexedDB 中字段置空为 `""`，启动阶段 `syncConfig()` 自动从 `SecretStorage` 注入内存态。

---

## 7. 风险清单与验收方案

### 7.1 核心风险矩阵

| 风险项 | 严重度 | 应对与兜底措施 |
|---|---|---|
| **WebKitGTK（Linux）对 Monaco 或 `@wasm-fmt/clang-format` Module Worker 兼容性异常** | 高 | M0 阶段先跑三端 PoC 实测；明确把 Linux AppImage 渲染、中文 IME、Protobuf WASM 格式化作为 M0 Go/No-Go 卡点 |
| **macOS 无签名包在自动更新覆盖 `/Applications/Datamorph.app` 后触发异常或权限不足** | 中-高 | M0/M3 阶段实机验证完整 `vA → vB` 升级链路（模拟下载、校验、覆盖、重启）；若权限不足（如用户直接从挂载的 DMG 只读卷里运行 App），在更新前检测运行路径并明确提示「请先拖入应用程序文件夹后再更新」 |
| **Windows ARM64 交叉编译或运行期缺失 WebView2/C++ Runtime** | 中 | 坚持纯 Rust / `rustls` 零 OpenSSL；NSIS 配置 `webviewInstallMode: "downloadBootstrapper"`；利用 GitHub Actions `windows-latest` 验证编译并在可用环境实测启动 |
| **Windows GUI 子系统调用 `curl ... \| datamorph` 管道句柄异常** | 中 | 采用独立轻量控制台 shim `datamorph-cli.exe` 处理 CLI 参数与 Stdin，彻底隔离 GUI 子系统限制 |
| **国内网络自动更新下载 GitHub Releases 缓慢或中断** | 中 | 下载进度可视化 + 超时重试 + 失败后一键用系统浏览器打开对应安装包下载链接；配置层面预留多 `endpoints` 镜像回退 |

### 7.2 分阶段实施计划（PR 拆分路线）

为保证每个 PR 职责清晰、评审成本低且持续可回归验证，建议按以下 **6 个里程碑** 推进：

| 里程碑 | 交付内容 | 核心验收标准 |
|---|---|---|
| **M0：三端技术 PoC（1–2 天）** | 最小 `src-tauri/` 壳加载现有构建产物，在 macOS / Windows / Linux（Ubuntu 22.04）实机或 VM 冒烟 | Monaco + 悬浮装饰器 + 中文输入 + Protobuf WASM 格式化 + IndexedDB 重启持久 + macOS `Cmd+C/V` 全部通过 |
| **M1：多目标构建解耦与平台抽象层** | `BUILD_TARGET=web\|desktop\|utools` 隔离 PWA；新增 `src/platform/` 收口外链、剪贴板、文件保存、AI 站点代理显式开关、`flushAllStores()`；空闲 Worker 60s 回收 | `pnpm test:regressions`、`pnpm build`（web/desktop/utools 三模式）与现有 Playwright E2E 全部通过；Web/Docker 行为零变化 |
| **M2：Tauri v2 壳工程（Phase 1 核心）** | 原生菜单、macOS Overlay 标题栏、桌面快捷键、单实例、窗口状态记忆、文件拖拽打开、关闭前刷盘、关于页更新 UI 与 `<DesktopUpdateManager />` | 三端本地构建可运行；编辑后直接 `Cmd+Q` 重开零数据丢失；拖拽 `.json`/`.proto` 直接打开并识别格式 |
| **M3：自动化发布与自动更新流水线** | `.github/workflows/desktop.yaml`（5 矩阵目标）、接入 `release.yaml`、原子生成 `latest.json`、Ed25519 签名、补充 `release-workflows.test.mjs`、更新 README 安装解锁指引 | CI 5 平台全绿并产出对应安装包与 `.sig`；验证一次完整版本 `vX → vY` 应用内自动更新闭环 |
| **M4：Phase 2A — 本地文件工作流与 CLI** | `LocalFileBinding` 脏状态与路径绑定、`bundle.fileAssociations`、冷启动队列、原子原地保存、外部变更检测与 Diff 冲突对比、三端 CLI 与 `stdin` 管道（含 Win 控制台 shim） | 双击 `.json`/`.yaml` 冷热启动均正确打开且去重；`Cmd/Ctrl+S` 原地落盘；外部修改触发提醒/对比；`curl ... \| datamorph` 三端可用 |
| **M5：Phase 2B — 托盘快呼、免 CORS AI 与凭据存储** | 系统托盘菜单、可选全局快捷键、开机自启、「桌面端」设置页、原生 HTTP Fetch（免 CORS + 代理 + Ollama 快捷预设）、`SecretStorage`（Win DPAPI / macOS&Linux `0600` 加密） | 本地 Ollama 无 CORS 配置直连流式对话与取消正常；全局快呼剪贴板秒开；API Key 脱离明文 IndexedDB 且升级更新无 Keychain 弹窗 |

---

## 8. 实施前前置准备（进入 M3 前完成）

在进入 M3（CI 自动发布）之前，需在本地执行一次免费密钥生成并写入仓库 GitHub Secrets：
1. 生成 Ed25519 更新密钥对：`pnpm tauri signer generate -w ~/.tauri/datamorph.key`
2. 在 GitHub 仓库 `Settings → Secrets and variables → Actions` 配置：
   - `TAURI_SIGNING_PRIVATE_KEY`（私钥内容）
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`（密钥密码，若有）
3. 公钥内容直接提交到 `src-tauri/tauri.conf.json`（公开安全）。
