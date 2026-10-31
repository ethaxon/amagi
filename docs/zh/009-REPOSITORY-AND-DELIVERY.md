# 工程与交付

应用只负责组合，跨宿主业务逻辑放在共享包。共享模块、查询和响应类型按领域操作或资源命名。宿主名称用于应用标识、界面和宿主专属适配。开发环境和命令入口见[贡献指南](CONTRIBUTING.md)。

| 位置 | 职责 |
| --- | --- |
| `apps/api-server` | Axum 路由、配置装配、进程生命周期 |
| `apps/dashboard-web`, `apps/extension-web` | Web 和 WXT 宿主、浏览器入口、平台能力 |
| `packages/amagi-app-core` | 共享路由与 UI、Effect 服务装配、业务 API 客户端、同步流程和标准 Web 适配器 |
| `packages/amagi-bookmarks`, `amagi-sync` | 普通库事务、版本、同步协议 |
| `packages/amagi-auth`, `amagi-securitydept`, `amagi-config` | 应用身份、SDK 适配和类型化配置 |
| `packages/amagi-db`, `amagi-db-migration`, `amagi-test-utils` | 持久化、迁移及集成测试支持 |
| `scripts/dev-cli.ts`, `scripts/commands/`, `scripts/lib/` | 开发 CLI 注册、参数处理和操作实现 |

### 从请求找到负责的 crate

- `apps/api-server` 负责进程启动、AppState、路由、extractor 和响应映射。普通库的所有写入口都调用 `amagi-bookmarks`；handler 不直接写 SeaORM、推进时钟或拼审计 JSON。树的不变量见[领域模型](002-DOMAIN-MODEL.md)。
- `amagi-securitydept` 按来源解析配置、惰性初始化 SDK 客户端；`amagi-auth` 把已验证 claims 映射为应用 principal，处理账号绑定、bearer lookup 和前端配置投影。认证协议与业务授权不能因共享一个 handler 而混为一层，固定回调路径及配置禁项见[安全模型](008-SECURITY.md)。
- `amagi-db` 提供连接、entity、事务内 RLS 上下文与 readiness。`amagi-db-migration` 提供数据库初始化与迁移的 CLI 和库 API。启用自动迁移时，API 在启动阶段调用迁移库。数据库未配置、连接失败、迁移失败的外部行为见[数据库生命周期](003-DATABASE.md)。
- 跨 crate 的 Postgres/Dex 容器初始化由 `amagi-test-utils` 复用；业务场景放在各 crate 的 `tests/integration/` 目录。测试不能用全局管理员连接绕过要验证的 owner 边界。

### 共享包与宿主的依赖方向

共享代码可以直接使用定时器、Temporal 等通用 realm 能力。其他宿主能力由调用方通过 trait 或领域服务显式提供。广泛支持的标准 Web API 可提供命名为 `xxxForWeb` 或 `xxxForStd` 的适配器，由宿主在组合入口选择。共享构造器和模块初始化不得通过环境探测补齐缺失依赖。

`amagi-sync` 拥有服务端 register/session/preview/apply/ack、预览、冲突、cursor、mapping 的 repository 与 DTO。同步写入复用 `amagi-bookmarks` 的事务内 mutation，不在 HTTP handler 再实现一套写入和时钟推进逻辑。迁移与 RLS 遵循[数据库的迁移、ID 与隔离规则](003-DATABASE.md)：共享标识符和 predicate，PostgreSQL 专用 DDL 集中封装。

`amagi-app-core/src` 按职责组织模块。书签元数据归 `bookmarks`，接入端归 `spoke`，同步对端归 `sync-peer`。`server-connection` 管理 API 地址、连通性和公开元数据，`api-client` 管理已登录业务请求的契约、路径、错误和查询键。`app` 负责宿主端口、Effect 装配和页面服务上下文。标准实现与能力放在一起，例如 `storage/web-storage.ts`。

包内使用相对导入。宿主只使用 `package.json` 显式导出的入口。包根仅导出页面组件 `AppCore`，启动画面通过 `@ethaxon/amagi-app-core/boot-screen` 独立加载。后台从 `app/ports`、`auth/client`、`settings`、`sync` 等子路径加载能力，依赖链不得引入 Solid、路由或 UI 词典。

app-core 的 `sync` 负责传输流程，`bookmarks/codec` 负责文档读写，`bookmarks/write-policy` 负责写入限制和导入风险，`bookmarks/representation` 负责目标表示和回读校验，均不依赖 WXT。两宿主共用 API 客户端、DTO、错误映射和认证会话接口。扩展的页面和后台分别装配服务，按[宿主能力](006-BROWSER-ADAPTERS.md#82-宿主能力)组织实现。

目录、文件、服务和字段应直接说明负责的能力、对象或操作，例如 `bookmarks/tree-access.ts`、`sync/message-handler.ts`、`BackgroundEventHandlers`。将能独立决策的职责分开，例如 `sync/session.ts` 打开会话，`sync/plan-execution.ts` 应用计划并发送回执。禁止用 `runtime`、`orchestrator`、`manager`、`utils` 等含义宽泛的名称统称无关职责。第三方 API 和有确切技术含义的专名沿用原称，例如 `browser.runtime` 和 Effect 的 `ManagedRuntime`。

领域服务由 Effect Layer 显式组装，SolidJS 和 Router 消费同一组服务。公开命令与读取必须等待所需资源就绪，或在释放时终止；只有私有同步快路径使用 `_` 前缀，不把内部 peek 暴露为公共 API。scope finalizer 负责释放，不能靠每个调用点重复检查 disposed。公共探测/认证 HTTP 和受保护业务 HTTP 分开，`AppCoreApiClient` 传相对路径、API base URL 和业务 header；解析请求地址后由 interceptor 决定是否附加认证。SecurityDept 以正式 SDK 的 registry、认证结果及 header 为准；优先使用其可用的路由适配，其余调用领域服务。状态、表单、宿主生命周期和响应式原语的详细规则见 [Web UI](007-WEB-UI.md)。

## 开发 CLI

首次检出先运行 `just setup`。安装依赖后用 `just dev-cli --help` 或 `pnpm dev-cli --help` 查看入口，用 `just dev-cli <分组> --help` 查看子命令。根 `justfile` 从 `justfiles/` 引入各类 recipe 并加载本地 `.env`。也可以直接运行 `just dev`、`just test` 和 `just typecheck` 等已有入口。

| 分组 | 用法 |
| --- | --- |
| `setup`、`dev`、`build` | 初始化工作区或 Playwright，启动完整 Zellij 会话或单个宿主，构建 API、Dashboard 或扩展。`dev extension` 默认使用 Chrome，`build extension` 默认构建 Chrome 和 Firefox。两者都可用 `--browser` 选择 `chrome`、`firefox` 或 `safari`。 |
| `deps` | 用 `up` 在前台启动 PostgreSQL 和 Dex，用 `start` 在后台启动。用 `status` 和 `logs` 查看状态和日志。用 `stop` 停止服务并保留数据。`reset` 会删除 Compose volumes，默认以无人值守模式运行，要求 `--yes`。在终端中可用 `--interactive` 交互确认，自动化中可用 `--no-interactive --yes` 确认。 |
| `check`、`format`、`fix`、`test` | 运行格式、lint、类型和文档检查，应用格式化或 lint 修复，选择常规 Rust/TS、开发 CLI、WXT 或 Playwright 测试。编辑中用 `check docs --worktree-only` 检查文件及链接，`check docs` 同时验证 Git 索引。 |
| `api` | `probe` 检查 `/api/healthz` 和 `/api/readyz`，任一检查失败即返回失败状态。`openapi` 将运行中服务的 OpenAPI JSON 输出到 stdout。默认地址为 `http://localhost:7800`，可用 `--url` 覆盖。 |
| `config` | `check` 运行 Rust 配置测试，覆盖示例 TOML 和已提交的 JSON Schema。`schema` 把同一组 Rust 类型生成的 JSON Schema 输出到 stdout。 |

`just test-dev-cli` 可以独立运行 CLI 测试，常规 TypeScript 测试也包含这组用例。`just typecheck` 通过 Node TypeScript 项目检查 CLI、Dashboard E2E 支撑脚本和扩展 smoke 脚本，也通过独立的 WebWorker 类型项目检查 Dashboard 的静态 `/sw.js`。

构建扩展后，可以用 `just dev-cli test manifest --browser firefox` 检查 manifest。该命令也支持 Chrome 和 Safari。

## 工程约定

### TypeScript 对象建模：优先使用 `class` 表达富对象边界

对于 TypeScript 中同时满足以下多数特征的对象，默认直接使用 `class`，不要先抽一层 `interface` 再返回对象字面量，也不要用 `createXxx()` 掩盖它本质上是一个长期存活的对象：

- 有明确的生命周期，例如 `ready`、`start`、`restore`、`dispose`、`destroy`。
- 拥有私有可变状态、`Subject` / `Observable`、缓存、in-flight promise 或跨方法共享不变量。
- 对外暴露的方法较多，且方法、字段、getter / setter、静态工厂之间存在强关联。
- 在仓库内大概率只有一套实现，所谓“interface seam”并不对应真实的多实现边界。

推荐做法：

- 用 constructor、private 字段、private 方法、getter / setter 和静态方法表达依赖、封装和关联创建路径。
- 只有在真实存在第二实现、跨包边界、host adapter seam，或测试确实需要稳定替身协议时，才抽 public `interface`。
- `createXxx()` 只用于纯工厂、环境 adapter、provider 组装或真实的多实现边界；不要把 rich lifecycle object 包在 `createXxx()` 里再返回一组 methods。
- 如果一个对象只有一个常用创建入口，优先直接 `new Xxx(...)`。如果确实存在多种命名创建路径，优先用 `Xxx.from...(...)`、`Xxx.create...(...)` 这类静态方法，而不是额外平级的 `createXxx()`。

例外场景：

- 小型不可变 DTO、纯函数工具模块、无私有状态的简单 adapter、以及真正的 boundary protocol，仍然适合使用函数或 `interface` + object 形状。
- 不要为了“未来也许会有第二实现”而预先拆出 interface；只有当第二实现已经存在，或边界本身必须独立稳定时再抽象。

### 前端相等性比较：优先按 id 或完整 value 比较

前端代码里的相等性比较默认分三类处理：

- Entity 相等：只比较稳定 id，或承载 entity 身份的稳定 key。
- 普通 Value 相等：如果语义是“两个值对象内容是否一致”，默认直接用 `isEqual`（`es-toolkit`）。
- 特殊定制逻辑：只有比较语义既不是 entity id、也不是完整 value 时，才值得保留命名 comparator。

工程约束：

- 不要为普通 value comparison 手写 `areXxxEqual()` 再逐字段比对；直接 `isEqual(left, right)`。
- 如果一个 comparator 只是 `isEqual` 的薄封装，通常就不该存在；只有当该相等语义本身是稳定领域概念，且被多个位置复用时，才保留命名包装。
- `distinctUntilChanged(...)`、memoization、selector cache、Solid / RxJS bridge 里的比较也遵循同一规则：先判断这是 entity、完整 value，还是特殊语义，再决定是否自定义 comparator。
- 任何“只比较部分字段”的逻辑都必须把原因写清楚，并收敛在拥有该语义的局部模块里，而不是扩散成通用工具。

### TypeScript 规范

- 使用 workspace TypeScript project references 管理包间依赖。
- Node / browser TypeScript 包默认面向现代 ESM host，避免不必要的 CommonJS 兼容层。
- enum-like string domain 使用 `export const Foo = { ... } as const` + `export type Foo = (typeof Foo)[keyof typeof Foo]`，不要散落 raw string union 和魔法字符串。
- public contract、message type、audit / telemetry vocabulary、API path segment 等重复字符串应抽为命名常量。
- public function 的可选参数使用 options object。只有参数语义唯一、位置天然清晰、且未来几乎不会扩展时，才允许第二个位置参数。
- 一旦 public API 需要新增第二个以上可选项，应把第二个参数整体改为 options object，即使这在早期阶段是 breaking change。
- options object 的命名应稳定、可读，避免 `flag1`、`mode2` 这类无法长期维护的字段名。
- 测试 fake / fixture 应实现最小接口，不要把浏览器全局对象或服务端 API response 随意塞成 `any`。
- 会被 Vitest `include` 扫到、本身不是测试的 fixture 模块统一命名为 `*.fixture.ts` 或 `*.fixture.tsx`。根 `vitest.config.ts` 按该后缀排除，不要把单个 fixture 文件写进 `exclude`。
- Schema 校验内部实现默认使用 `arktype`（不再使用 `zod`）；若 public API 确实需要对外接收校验 schema，参数类型必须使用 Standard Schema（`StandardSchemaV1`），避免将公共契约耦合到具体校验库。
- 时间使用 `Temporal`（时刻、日历日期、时长），仅在外部库类型确实要求 `Date` 时于该边界转换；`Intl` 始终使用平台实现。标准能力 polyfill 按功能归属各自模块提供 `ensure<Feature>`（如 `ensureTemporal`、`ensureResourceManagement`、`ensureCrypto`），再由 `@ethaxon/amagi-app-core/polyfills` 的 `ensurePolyfills()` 在浏览器或扩展启动时并行检查并仅在缺失时动态加载（`@js-temporal/polyfill`、`core-js` 显式资源管理子模块、非安全上下文 `crypto.subtle.digest` / `crypto.randomUUID`），原生可用时不加载。

### Rust 规范

- 复用成熟 crate 与上游类型，避免复制一套语义接近的本地结构。SecurityDept 已导出的 OIDC / token-set / resource-server 类型应优先使用或薄包装。
- 错误类型使用 Snafu，错误消息不得泄露 secret、database URL、OIDC client secret、access token、refresh token。
- 运行时代码、迁移和测试按[数据库实现约定](003-DATABASE.md#25-迁移实现约定)选择 SeaORM CRUD、SeaQuery AST 和类型化标识符，仅在列明的场景使用 PostgreSQL 专用 SQL。
- 需要真实数据库或 OIDC provider 的覆盖应进入 `tests/integration/`，并优先通过 testcontainers 管理 Postgres / Dex。

## 配置契约

### 配置加载规范

项目配置应定义为一个可复用的顶层 config model，并用 Figment 加载，而不是在 `main.rs` 或 `config.rs` 中逐项手写 `std::env::var` 解析。

要求：

- 配置加载优先采用 `Figment`，支持 config file + environment overlay。
- config file 至少应支持 TOML；如果引入 JSON / YAML，只能通过 Figment provider 接入同一套 typed model。
- env overlay 使用 SecurityDept server 类似的 `__` nesting 分隔策略，例如 `AMAGI_SERVER__HOST`、`AMAGI_DATABASE__URL`、`AMAGI_DATABASE__AUTO_MIGRATE`。
- 初始开发阶段不引入 legacy config alias。只有出现真实已发布配置面、明确迁移窗口和移除计划时，才允许以有时限的 deprecation policy 引入兼容 alias。
- OIDC / token-set 配置优先复用 SecurityDept 暴露的 config source / resolver 类型，保持薄边界映射，避免在 amagi 内维护与 SecurityDept resolved config 同构的镜像结构（详见[安全模型](008-SECURITY.md)）。
- bool-like 配置不得用临时 `matches!` 手写解析。应使用 serde 可复用表示，例如本项目 `BooleanLike` newtype，或经确认合适的 `serde_with` / 社区 helper。
- 非法 bool-like 值必须报配置错误，不得静默降级为 `false`。
- secret 字段统一使用 redacted wrapper（如 SecurityDept 上游 `SecretString`），`Debug`、错误路径、诊断输出不得泄露明文。

配置入口为 `amagi-config::ApiServerConfig::load()`：使用 Figment 合并 `amagi.config.toml`（回退 `amagi.toml`）与 `AMAGI_` 前缀、`__` 分层的正式 env overlay，不接受无分层的旧 env 别名。

### 配置 Schema 与示例文件

配置模型必须有机器可验证的 schema 与示例文件，避免 TOML / JSON / env 的结构漂移。

要求：

- 提供与 Rust typed config 对齐的 JSON Schema，推荐由 `schemars` 或等价工具从 config struct 生成。
- 如果后续选择 OpenAPI 3.1 schema，也必须能验证配置文档结构；不要只维护自然语言字段说明。
- 提供 `examples/amagi.config.toml`，覆盖完整结构，包括 server、database、multi OIDC map、OIDC client union / backend override、OAuth resource server 等非敏感示例。
- 提供 `examples/.env.dev`，只放适合 env 的少量基础与敏感项，例如 config file path、port、`AMAGI_DATABASE__URL`、`AMAGI_OIDC_SOURCES__<source>__OIDC__CLIENT_SECRET`；复杂结构应推荐放到 TOML / JSON / YAML 配置文件。
- CI 或测试至少验证 example config 能被当前 config loader 解析，并验证 schema 与示例结构保持同步。

当前仓库已提交 `amagi.config.schema.json`、`examples/amagi.config.toml` 与 `examples/.env.dev`。`packages/amagi-config` 中的测试会校验 example config 可被 loader 解析，并校验 committed schema 与 `schemars` 生成结果一致。

### 环境、凭据与 seed

local、dev、prod 共享同一类型化配置模型，以配置文件和 env overlay 区分环境。开发可显式提供普通库和示例 profile；真实登录同步测试也要覆盖没有 seed 的客户端，不能依赖 vault seed。OIDC 来源按 source key 合并，协议路径由模型推导；OIDC client 与 OAuth resource-server 配置分开，显式启用 token propagation 应报错。具体固定路径和 SDK 类型归[认证配置](008-SECURITY.md)维护。开发数据库可按迁移重建，不能为 demo 引入长期兼容别名或生产默认凭据。

## 生产部署

API 与 Dashboard 镜像的构建方式见[贡献指南](CONTRIBUTING.md#构建部署镜像)。配置和启动包含 PostgreSQL 19 的 Compose 服务，以及数据库维护，见[自托管部署指南](010-DEPLOYMENT.md)。

## 里程碑与范围

当前核心控制平面已覆盖 **Dashboard + 桌面扩展 + 普通库与私密库（Vault）**：真实 OIDC 登录、云端 CRUD 与富元数据/服务端搜索、目标与规则投影、手动 `preview -> apply -> ack` 同步（含映射重建与冲突处理）、Netscape HTML 与原生指定子树传输，以及基于 WebAuthn Passkey 的二次解锁私密库。

| 阶段 | 核心能力与边界 | 参考文档 |
| --- | --- | --- |
| 基础架构与身份 | Rust API、PostgreSQL 迁移与 owner RLS、SecurityDept OIDC 登录与账号绑定 | [数据库](003-DATABASE.md)、[安全](008-SECURITY.md) |
| 云端内容与双端共享 UI | 普通库/节点 CRUD、富元数据、服务端搜索、OpenAPI 输出、Dashboard 与扩展共享 `AppCore` SPA 与公开/受保护路由守卫 | [领域模型](002-DOMAIN-MODEL.md)、[API](004-API.md)、[Web UI](007-WEB-UI.md) |
| 版本化同步与桌面适配 | revision/head/cursor 协议、目标与规则投影、冲突处理、映射重建、WXT 扩展与共享 WebExtension 适配器、指定子树与 HTML 导入导出 | [同步](005-SYNC.md)、[浏览器适配](006-BROWSER-ADAPTERS.md) |
| Vault 与自托管加固 | 私密库（Vault）与 WebAuthn passkey 二次解锁/TTL/主动锁定、审计活动流、可配置 CORS 与扩展可选 HTTPS host permissions | [安全](008-SECURITY.md)、[浏览器适配](006-BROWSER-ADAPTERS.md) |
| 捕获入口与日常效率 | 扩展一键收藏当前页/右键菜单/批量标签页保存、URL 查重提示、Dashboard PWA 与移动端 Web Share Target、批量节点操作、库生命周期（重命名/删除）、子树恢复与重复/失效链接治理 | [浏览器适配](006-BROWSER-ADAPTERS.md)、[Web UI](007-WEB-UI.md) |
| 后台增强、自动化与体验打磨 | 可选轻量 `<head>` 元数据与本服安全 Favicon 补全（严格不触碰 Vault，不承担网页内容快照）、定时预览与变更徽章提示、同步投影模拟器、可执行冲突解决、多语言国际化（i18n）、手动主题偏好与全局命令面板 | [同步](005-SYNC.md)、[Web UI](007-WEB-UI.md) |
| 生产打包与迁移 | API 与 Dashboard 容器镜像、PostgreSQL 19 Compose 部署、Raindrop、Pinboard 与 Pocket 导入 | [部署](010-DEPLOYMENT.md)、[API](004-API.md) |
| 长期演进 | Vault 客户端端到端加密（`vault_keys`）、只读/协作分享、网页内容快照/正文归档（待产品成熟度更高后再接入）与 Safari/移动端原生增强 | [安全](008-SECURITY.md)、[浏览器适配](006-BROWSER-ADAPTERS.md) |

## 验证策略

校验规则、匹配算法与组件交互优先使用单测。数据库约束、事务和跨宿主或服务的协作使用集成测试。浏览器 E2E 聚焦依赖真实浏览器的流程，例如 OIDC 回跳、文件下载和 Passkey 验证。

- **常规测试（`just test`）**：覆盖 Rust 单元测试与集成测试、TypeScript 共享包/组件测试与开发 CLI 测试；不包含 WXT 浏览器环境与 Playwright E2E。
- **后端集成覆盖**：使用 testcontainers 管理真实 PostgreSQL 与 Dex，重点验证节点 CRUD、树约束、revision 与 cursor 推进、preview/apply 事务一致性、owner RLS 以及普通接口不泄漏私密内容。
- **前端与扩展覆盖**：
  - `just test-extension-wxt`：使用 `wxt/testing/vitest-plugin` 与 `wxt/testing/fake-browser` 验证扩展适配器、存储、后台消息控制器与手动同步状态机。
  - `just test-e2e-dashboard`：Playwright 驱动 Dashboard Web 主路径（Dex 登录后恢复书签、文件导入与下载、Chromium Passkey 解锁 Vault）；支持通过 `AMAGI_DASHBOARD_E2E_BROWSERS` 指定浏览器矩阵，缺浏览器时显式报错而非静默跳过。
  - `just test-e2e-extension-chrome`：构建 Chrome MV3 产物并在 Playwright persistent Chromium 中真实加载扩展，验证 service worker、popup 与 options 主路径。
  - `just test-e2e`：组合上述 E2E 入口，不替代 `just test`。Playwright 临时产物与浏览器 profile 写入 `temp/` 或默认忽略目录，不提交至 git。
  - Firefox / Safari 以构建、manifest 与适配器层校验为默认基线。

## 文档与交付约定

- 变更完成前先格式化，再运行相关 lint、Rust check / TS typecheck、构建与测试；若某些环境依赖测试无法运行，需在交付说明中如实列明原因与未覆盖范围。
- 行为或架构变更需在同一变更中同步更新对应主题文档（中英文保持路径、内容与页脚互链对等），英文约定文档以根目录文件为源，校验方式见[贡献指南](CONTRIBUTING.md)。
- 主题文档只记录持久的设计契约与重要决策转向，**不向主题文档追加迭代轮次执行流水账、日期日志、测试通过记录或具体依赖小版本号**（除非存在重大 breaking change 或严重缺陷需要说明）。版本发布变化归入 `CHANGELOG.md`，临时执行笔记仅放在 `temp/`。
- 已追踪的源码、文档和注释不得指向临时文档或未追踪的迭代计划，包括仅为指代这类计划而使用的文件名、模块名和注释。需要保留的说明应直接描述当前行为。
- 尚未对外发布的 alpha 版本，以及仍处于 demo 的实现，应把数据库迁移、内部协议版本和文档决议合并到当前最新状态，避免在实现里留下大量已废弃、冗余的中间状态。对外发布之后，已发布的迁移和协议兼容才需要保留。

[English](../en/009-REPOSITORY-AND-DELIVERY.md) | [中文](009-REPOSITORY-AND-DELIVERY.md)
