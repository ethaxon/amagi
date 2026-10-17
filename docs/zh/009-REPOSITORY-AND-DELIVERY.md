# 工程与交付

应用只负责组合，跨宿主业务逻辑放在共享包。开发环境和命令入口见[贡献指南](CONTRIBUTING.md)。

| 位置 | 职责 |
| --- | --- |
| `apps/api-server` | Axum 路由、配置装配、进程生命周期 |
| `apps/dashboard-web`, `apps/extension-web` | Web 和 WXT 宿主、浏览器入口、平台能力 |
| `packages/amagi-app-core` | 共享路由、UI、Effect 服务图、手动同步与 WebExtension 适配 |
| `packages/amagi-bookmarks`, `amagi-sync` | 普通库事务、版本、同步协议 |
| `packages/amagi-auth`, `amagi-securitydept`, `amagi-config` | 应用身份、SDK 适配和类型化配置 |
| `packages/amagi-db`, `amagi-db-migration`, `amagi-test-utils` | 持久化、迁移及集成测试支持 |
| `scripts/dev-cli.ts`, `scripts/commands/`, `scripts/lib/` | 开发 CLI 注册、参数处理和操作实现 |

### 从请求找到负责的 crate

- `apps/api-server` 负责进程启动、AppState、路由、extractor 和响应映射。普通库的所有写入口都调用 `amagi-bookmarks`；handler 不直接写 SeaORM、推进时钟或拼审计 JSON。树的不变量见[领域模型](002-DOMAIN-MODEL.md)。
- `amagi-securitydept` 按来源解析配置、惰性初始化 SDK 客户端；`amagi-auth` 把已验证 claims 映射为应用 principal，处理账号绑定、bearer lookup 和前端配置投影。认证协议与业务授权不能因共享一个 handler 而混为一层，固定回调路径及配置禁项见[安全模型](008-SECURITY.md)。
- `amagi-db` 提供连接、entity、事务内 RLS 上下文与 readiness；`amagi-db-migration` 同时提供 CLI 和库级 Migrator。受控自动迁移由数据库层调用库 API，不从服务进程 shell out。数据库未配置、连接失败、迁移失败的外部行为见[数据库生命周期](003-DATABASE.md)。
- 跨 crate 的 Postgres/Dex 容器初始化由 `amagi-test-utils` 复用；业务场景放在各 crate 的 `tests/integration/main.rs` 测试入口。测试不能用全局管理员连接绕过要验证的 owner 边界。

### 共享包与宿主的依赖方向

`amagi-sync` 拥有服务端 register/session/feed/preview/apply/ack、预览、冲突、cursor、mapping 的 repository 与 DTO。同步写入复用 `amagi-bookmarks` 的事务内 mutation，不在 HTTP handler 再实现一套写入和时钟推进逻辑。迁移与 RLS 遵循[数据库的迁移、ID 与隔离规则](003-DATABASE.md)：共享标识符和 predicate，PostgreSQL 专用 DDL 集中封装。

客户端传输算法及 Netscape HTML 读写属于 app-core 的 `infra/manual-sync`，不能依赖 WXT。`infra/webext` 承接浏览器本地 ID、树、能力、apply ops 与 browser storage；扩展 entrypoints 只装配消息和环境。共享 API client、DTO、错误映射与 auth/session 读接口供两宿主复用，不要求为每项职责再建独立 SDK 包。

领域服务由 Effect Layer 显式组装，SolidJS 和 Router 消费同一组服务。公开命令与读取必须等待所需资源就绪，或在释放时终止；只有私有同步快路径使用 `_` 前缀，不把内部 peek 暴露为公共 API。scope finalizer 负责释放，不能靠每个调用点重复检查 disposed。公共探测/认证 HTTP 和受保护业务 HTTP 分开，业务 client 传相对路径、API base URL 和业务 header；解析请求地址后由 interceptor 决定是否附加认证。SecurityDept 以正式 SDK 的 registry、认证结果及 header 为准；优先使用其可用的路由适配，其余调用领域服务。状态、表单、宿主生命周期和响应式原语的详细规则见 [Web UI](007-WEB-UI.md)。

## 开发 CLI

首次检出先运行 `just setup`。安装依赖后用 `just dev-cli --help` 或 `pnpm dev-cli --help` 查看入口，用 `just dev-cli <分组> --help` 查看子命令。根 `justfile` 从 `justfiles/` 引入各类 recipe 并加载本地 `.env`。也可以直接运行 `just dev`、`just test` 和 `just typecheck` 等已有入口。

| 分组 | 用法 |
| --- | --- |
| `setup`、`dev`、`build` | 初始化工作区或 Playwright，启动完整 Zellij 会话或单个宿主，构建 API、Dashboard 或扩展。`dev extension` 默认使用 Chrome，`build extension` 默认构建 Chrome 和 Firefox。两者都可用 `--browser` 选择 `chrome`、`firefox` 或 `safari`。 |
| `deps` | 用 `up` 在前台启动 PostgreSQL 和 Dex，用 `start` 在后台启动。用 `status` 和 `logs` 查看状态和日志。用 `stop` 停止服务并保留数据。`reset` 会删除 Compose volumes，默认以无人值守模式运行，要求 `--yes`。在终端中可用 `--interactive` 交互确认，自动化中可用 `--no-interactive --yes` 确认。 |
| `check`、`format`、`fix`、`test` | 运行格式、lint、类型和文档检查，应用格式化或 lint 修复，选择常规 Rust/TS、开发 CLI、WXT 或 Playwright 测试。编辑中用 `check docs --worktree-only` 检查文件及链接，`check docs` 同时验证 Git 索引。 |
| `api` | `probe` 检查 `/healthz` 和 `/readyz`，任一检查失败即返回失败状态。`openapi` 将运行中服务的 OpenAPI JSON 输出到 stdout。默认地址为 `http://localhost:7800`，可用 `--url` 覆盖。 |
| `config` | `check` 运行 Rust 配置测试，覆盖示例 TOML 和已提交的 JSON Schema。`schema` 把同一组 Rust 类型生成的 JSON Schema 输出到 stdout。 |

`just test-dev-cli` 可以独立运行 CLI 测试，常规 TypeScript 测试也包含这组用例。`just typecheck` 覆盖 `tsconfig.scripts.json`，将 CLI 入口、命令、操作和测试纳入工作区类型检查。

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

### Rust 规范

- 复用成熟 crate 与上游类型，避免复制一套语义接近的本地结构。SecurityDept 已导出的 OIDC / token-set / resource-server 类型应优先使用或薄包装。
- 错误类型使用 Snafu，错误消息不得泄露 secret、database URL、OIDC client secret、access token、refresh token。
- SeaORM entity / ActiveModel 是普通 CRUD 的默认边界；raw SQL 只保留在 migration / RLS DDL、`set_config/current_setting`、readiness probe 等 ORM 难以表达的小边界。
- 需要真实数据库或 OIDC provider 的覆盖应进入 `tests/integration/`，并优先通过 testcontainers 管理 Postgres / Dex。

## 配置契约

### 配置加载规范

项目配置应定义为一个可复用的顶层 config model，并用 Figment 加载，而不是在 `main.rs` 或 `config.rs` 中逐项手写 `std::env::var` 解析。

要求：

- 配置加载优先采用 `Figment`，支持 config file + environment overlay。
- config file 至少应支持 TOML；如果引入 JSON / YAML，只能通过 Figment provider 接入同一套 typed model。
- env overlay 使用 SecurityDept server 类似的 `__` nesting 分隔策略，例如 `AMAGI_SERVER__HOST`、`AMAGI_DATABASE__URL`、`AMAGI_DATABASE__AUTO_MIGRATE`。
- 初始开发阶段不引入 legacy config alias。只有出现真实已发布配置面、明确迁移窗口和移除计划时，才允许以有时限的 deprecation policy 引入兼容 alias。
- OIDC / token-set 配置优先复用 SecurityDept 暴露的 config source / resolver 类型；若当前上游版本尚未暴露可直接复用的 Figment provider，则应在 amagi typed config 中保持一份边界映射，避免回退到逐项手写 env parser。
- 实现 OIDC / token-set / OAuth resource server 配置前，必须阅读 `~/workspace/securitydept/docs/zh/020-AUTH_CONTEXT_AND_MODES.md`、`~/workspace/securitydept/docs/zh/007-CLIENT_SDK_GUIDE.md` 与 `~/workspace/securitydept/apps/server/src/config.rs`。
- bool-like 配置不得用临时 `matches!` 手写解析。应使用 serde 可复用表示，例如本项目 `BooleanLike` newtype，或经确认合适的 `serde_with` / 社区 helper。
- 非法 bool-like 值必须报配置错误，不得静默降级为 `false`。
- secret 字段统一使用 redacted wrapper，`Debug`、错误路径、诊断输出不得泄露明文。

当前实现入口为 `amagi-config::ApiServerConfig::load()`：它使用 Figment 合并 `amagi.config.toml`（回退 `amagi.toml`）与 `AMAGI_` 前缀、按 `__` 分层的正式 env overlay。支持的 env 入口只有正式 typed config key，例如 `AMAGI_SERVER__HOST`、`AMAGI_DATABASE__AUTO_MIGRATE`、`AMAGI_OIDC_SOURCES__default__OIDC__CLIENT_ID`；不会再接受 `AMAGI_API_HOST`、`AMAGI_OIDC_CLIENT_ID`、`AMAGI_DATABASE_URL` 这类早期 legacy alias。

`packages/amagi-config` 仍保留 amagi host 侧 typed config 入口，用来表达 `oidc_sources` map、固定 route/policy、schema 与 env overlay；其中 secret 字段已经复用 SecurityDept 上游 `SecretString`。`packages/amagi-securitydept` 已经收缩为薄 adapter，resolver/gateway 直接消费 SecurityDept `0.3.x` 的 typed config、resolved config 与 SDK 客户端/服务类型，并只在外层补上 amagi 自己拥有的 source metadata 与固定 path。不要再在 amagi 内维护一套与 SecurityDept resolved config 基本同构的 mirror projection。

### 配置 Schema 与示例文件

配置模型必须有机器可验证的 schema 与示例文件，避免 TOML / JSON / env 的结构漂移。

要求：

- 提供与 Rust typed config 对齐的 JSON Schema，推荐由 `schemars` 或等价工具从 config struct 生成。
- 如果后续选择 OpenAPI 3.1 schema，也必须能验证配置文档结构；不要只维护自然语言字段说明。
- 提供 `amagi.config.example.toml`，覆盖完整结构，包括 server、database、multi OIDC map、OIDC client union / backend override、OAuth resource server 等非敏感示例。
- 提供 `.env.example`，只放适合 env 的少量基础与敏感项，例如 config file path、port、`AMAGI_DATABASE__URL`、`AMAGI_OIDC_SOURCES__<source>__OIDC__CLIENT_SECRET`；复杂结构应推荐放到 TOML / JSON / YAML 配置文件。
- CI 或测试至少验证 example config 能被当前 config loader 解析，并验证 schema 与示例结构保持同步。

当前仓库已提交 `amagi.config.schema.json`、`amagi.config.example.toml` 与 `.env.example`。`packages/amagi-config` 中的测试会校验 example config 可被 loader 解析，并校验 committed schema 与 `schemars` 生成结果一致。

### 环境、凭据与 seed

local、dev、prod 共享同一类型化配置模型，以配置文件和 env overlay 区分环境。开发可显式提供普通库和示例 profile；真实登录同步测试也要覆盖没有 seed 的客户端，不能依赖 vault seed。OIDC 来源按 source key 合并，协议路径由模型推导；OIDC client 与 OAuth resource-server 配置分开，显式启用 token propagation 应报错。具体固定路径和 SDK 类型归[认证配置](008-SECURITY.md)维护。开发数据库可按迁移重建，不能为 demo 引入长期兼容别名或生产默认凭据。

## 交付路线与验收

Phase 标识能力，T 编号用于定位交付项，不表示完成状态，也不是机械的执行顺序。当前交付单元是 **Dashboard + 桌面扩展 + 普通库**：先让真实登录、书签管理、指定子树和 HTML 交换独立可用。基础规则和冲突展示在该范围内；完整冲突中心、vault、归档 worker、高级搜索排序、原生移动壳和团队 ACL 不阻塞它。

| 能力 | 前置条件 | 交付项与可观察结果 |
| --- | --- | --- |
| Phase 0：仓库基线 | 统一产品术语和所有权边界 | **T1**：从 README 可到达开发入口与双语主题；apps 是可运行宿主，packages 可独立复用。工作区结构和工具链能运行下文的验证命令。 |
| Phase 1：后端、数据库和身份 | 配置可在没有真实 secret 的情况下校验；数据库就绪与进程存活分开 | **T2**：启动 Rust API，检查配置、脱敏日志、错误、`/healthz` 和 `/readyz`。**T3**：从空 PostgreSQL 迁移，覆盖应用用户、外部身份绑定、设备、浏览器客户端、库、节点、元数据及修订/同步所需表；验证 owner RLS，而非只验证建表成功。**T4**：用 SecurityDept backend OIDC 完成真实登录、回调及账号绑定，不以基础登录授予 vault 访问。见[数据库](003-DATABASE.md)和[安全](008-SECURITY.md)。 |
| Phase 2：云端内容读写 | 已绑定 principal，所有写入处于 owner 事务 | **T5**：通过普通库 API 创建、读取、更新、删除。**T6**：Dashboard Libraries 可浏览树并编辑，不靠 demo 按钮代表 CRUD。**T15**：Rust 提供文件夹、书签、分隔符的 CRUD、move、restore 和安全的递归删除；非法 parent 或跨 owner 写入不产生 revision。Rovo 生成的 OpenAPI 可读取，路径、schema、错误与鉴权符合实际 handler。**T16**：Dashboard 与扩展复用同一套树、编辑器和业务客户端；从另一端重新读取能看到结果。元数据、基础搜索与审计遵循[领域模型](002-DOMAIN-MODEL.md)和 [API 契约](004-API.md)，不以高级搜索为前提。 |
| Phase 3：版本化同步 | 云端节点有稳定身份；普通写入与 revision、library head 同事务提交 | **T7**：通过 revision feed、库版本与各客户端 cursor 区分“服务端已提交”和“终端已应用”。**T8**：服务端提供 register/session/feed/preview/apply/ack；检查确认、冲突、过期预览、重复 apply 及 mapping 修复。本地失败保留恢复信息，不 ack。见[同步协议](005-SYNC.md)。 |
| Phase 4：桌面适配 | 同步核心可不依赖 WXT 执行；宿主声明而非猜测能力 | **T9**：WXT 负责 manifest、入口和多目标构建，后台能注册、扫描、预览、应用和 ack。**T10**：通过共享 WebExtension adapter 读树、写入、持久化映射并协调新建节点 ID；按 target、manifest version、入口筛选和宿主能力检测处理差异。Chrome MV3 真实加载，Firefox/Safari 校验构建与 manifest。不默认申请 `<all_urls>`；本地开发权限不是生产自托管站点授权。 |
| Phase 5：按目标投影 | 已注册终端，有普通库和版本化树 | **T11**：通过 API 和 UI 管理 profile、target 与 include/exclude/readonly 规则；同一用户的两个目标得到不同投影，预览能说明差异。**T17**：显式选择两端位置，验证覆盖导入、覆盖导出、合并导入、合并导出。用 Firefox 工具栏经 Amagi 到 Chrome 工具栏、Firefox 工具栏到移动书签、Chrome 工具栏排除 `work` 子树验收；检查同层去重、目标位置和未选兄弟节点。原生树只在扩展承诺，规则与排除语义以[指定子树同步](005-SYNC.md)为准。 |
| Phase 6：私密库（后续） | 普通库闭环已可独立使用；独立 library kind 和可见性策略已定义 | **T21**：以 WebAuthn/step-up 发放限时 unlock session。验收拒绝、过期、搜索隔离、普通同步不下发私密内容；测试不以表存在或基础登录成功代替解锁。见[安全模型](008-SECURITY.md)。 |
| Phase 7：冲突处理 | preview 能区分可应用变更和冲突，并关联节点与目标 | 普通库先提供基本冲突视图，不静默覆盖；增强阶段提供冲突列表、双方差异、手动解决及更新后的预览。交付证明是用户能解释并解决冲突，不是仅能打开页面。 |
| Phase 8：Safari 与移动 Web | 按真实平台能力选择交换方式 | **T20** 的 HTML 备份恢复随普通库交付：Dashboard 与扩展都能向指定位置导入 Netscape HTML、从指定子树导出并排除子树。导入计划持久化到 `html_import_previews`；确认前不写入，apply 校验 owner、library、head clock、过期时间和确认。更广的 Safari 目标是保存当前页、搜索入口、轻量桥接和移动 Web/PWA 访问；构建成功不代表支持原生树双向同步。见[浏览器适配](006-BROWSER-ADAPTERS.md)。 |

### 跨阶段的宿主交付条件

- **T12，真实本地闭环**：`just dev` 联动 Postgres、Dex、API、Dashboard 和 WXT。使用本地 demo 的 `default` source 与配置匹配的客户端凭据，验证登录、绑定、显式创建/读取普通库、扩展 session、preview、apply、本地写入及 ack。空库返回 `manual_sync_no_included_library` 并引导用户显式创建，不允许后台代建。测试替身可替换正式 service，不能为产品增加手填 bearer 或 mock 专用行为。
- **T13，测试基础设施；T14，行为覆盖**：先用可重复 fixture 和下文的 Dashboard、WXT、真实 MV3 入口证明环境可用，再覆盖 guard、API 错误/空态、profile/rule/target CRUD、创建库失败、消息生命周期、存储和适配器错误。一个入口能启动不等于这些分支通过。
- **T18，完整 SPA**：使用 SolidJS 2.0、TanStack Router/Query/Form Core/Store、RxJS 及共享 DaisyUI + Tailwind CSS。popup 是完整功能的紧凑布局，不是跳转 options 的菜单。验证 CRUD、搜索、sync、HTML 与原生传输入口，切换 surface 保留操作上下文。按[Web UI](007-WEB-UI.md)检查桌面、移动、popup、options 和 side panel，不能假定固定宽度或仅以文本存在作为通过。
- **T19，公开入口；T19.5，状态矩阵**：未配置、meta 不可达或无当前已认证 source 时，菜单和直接访问的 guard 都只放行 Welcome/Client Settings。`GET /api/client/meta` 无需 bearer，只投影安全的 source、登录与配置路径。meta 失败主推设置；成功但未登录时主推已启用来源登录、降低设置入口突出度；登录后进入宿主核心页。受保护入口要求当前 source、SDK 认证判定和可用 header。按[设置页契约](007-WEB-UI.md)验证 endpoint 草稿保存/重置/检查、会话单选、来源多选、日志级别、禁用与无会话状态；在窄屏实测基本/高级折叠面板，不只检查 grid 重排。

### 测试入口与环境

`just test` 运行常规 Rust/TS 测试，不包含 WXT 与浏览器 E2E。Dashboard 探测应区分系统浏览器、Playwright 管理的浏览器和显式可执行路径；缺浏览器时报告具体原因并提示 `just setup-playwright` 或对应的 `AMAGI_PLAYWRIGHT_*_EXECUTABLE_PATH`。扩展 Chrome MV3 需要真实加载构建产物，不应把 Dashboard 的系统浏览器回退用于扩展侧载。

Dashboard 默认请求 Chromium。要覆盖其它引擎，将 `AMAGI_DASHBOARD_E2E_BROWSERS` 配置为 `chromium,firefox,webkit`；它选择测试矩阵，不是可执行文件路径。报告中区分 `system_executable`、`playwright_managed`、`environment_override`。Dashboard Playwright webServer 装配本地依赖、API 与 Vite，使用默认 Dex 登录；WXT 用 fake-browser 验证存储和消息，MV3 E2E 则需从真实 service worker 打开 popup/options 并取得后台状态。

## 验证与交付

### 后端必须覆盖

- node CRUD
- move/reorder
- revision generation
- preview/apply
- cursor advance
- 普通库阶段验证私密内容不能经普通接口或 sync 泄漏。仅在开放 Phase 6 时，增加 vault 授权、可见性和 unlock expiry 测试。

### 前端至少覆盖

- 共享 TS package 的 host-neutral API、host-specific subpath 与 transport 注入
- Dashboard API client、auth panel、profile/rule UI、normal library 显式创建动作
- Dashboard Playwright E2E：至少覆盖 unauthenticated 状态、SecurityDept token-set / Dex 登录回跳、创建 normal demo library、业务 API bearer header 主路径
- Playwright browser harness 应支持 Linux 非 Debian host：优先探测可用 system browser / Playwright-managed browser，明确 available / blocked / unavailable 状态，不允许 silent skip 冒充覆盖
- Dashboard 基础测试集合需要覆盖 auth state、API error/empty/loading 状态、profile/rule/target CRUD UI、normal library 创建错误处理，以及 browser harness detection 的 available / blocked / unavailable / unknown request 分支
- Dashboard / Extension 前端改造必须有组件测试和 Playwright / Chrome MV3 E2E 覆盖 app shell navigation、responsive layout、loading/empty/error 状态、CRUD 主路径和 destructive confirmation；不能只断言文本存在。
- vault unlock flow 在 vault 迭代开始后纳入 E2E

### 扩展至少覆盖

- 底层 adapter 与中层后台控制器使用 Vitest + WXT testing 支持；需要 WebExtension API 的测试应使用 `wxt/testing/vitest-plugin` 与 `wxt/testing/fake-browser`，不要长期手写不完整 browser mock
- register、load tree、diff/scan、apply ops、mapping reconcile、ack
- popup/options/background messaging、auth state restore、typed error CTA
- 扩展基础测试集合需要覆盖 options 保存/校验、popup 按钮状态、background message lifecycle、capability detection、bookmark adapter apply op、storage persistence、manual sync preview/apply success path、typed error path 与 extension E2E 的 popup/options/status 主路径
- popup 作为完整 extension SPA 后，E2E 必须至少覆盖 popup 内云端书签 CRUD 入口、搜索或 tree navigation、sync/import/export 入口、以及需要跳转到 options/side panel 的流程是否保留上下文。
- Chrome MV3 E2E 使用 Playwright bundled Chromium 的 persistent context 加载 WXT `chrome-mv3` 构建产物；从 service worker URL 解析 extension id 后打开 `chrome-extension://<id>/popup.html` / `options.html` 验证 UI
- 扩展 E2E 首选 `channel: "chromium"`，并用 `--disable-extensions-except` / `--load-extension` 加载 `.output/chrome-mv3`；不要把 Chrome / Edge side-load 能力当作 baseline
- Firefox / Safari 保持 build / manifest / adapter 层验证；除非有明确稳定 harness，不作为首阶段扩展 E2E 的通过条件

### E2E 命令与报告

- `just test-e2e-dashboard`：Dashboard Web Playwright E2E，负责纯 Web UI 与 token-set login happy path
- `just test-extension-wxt`：WXT/Vitest extension 单元与轻量集成测试
- `just test-e2e-extension-chrome`：构建 `chrome-mv3` 后用 Playwright persistent Chromium 加载扩展并验证 popup/options/background 主路径
- `just test-e2e`：组合上述 E2E smoke，不替代 `just test`
- Playwright artifacts、trace、screenshots、browser user data、temporary auth state 应写入 `temp/` 或 Playwright 默认 ignored output，不进入 git


### 完成与交接

先格式化，再运行相关 lint、Rust check / TS typecheck、构建、单元与集成测试；用户路径变化还要运行对应宿主验证。无法运行的检查必须在 Summary 或 Review 中逐项列出命令、阻塞原因及未验证的行为，不能以手动 smoke 冒充自动化覆盖。功能应与契约一致，失败路径可解释，不破坏云端真源或 vault 隔离，不引入未记录行为。Shell、YAML 和跨平台 just recipe 规则见[仓库指令](../../AGENTS.md)。

行为变化在同一变更中更新所属主题：[领域](002-DOMAIN-MODEL.md)、[数据库](003-DATABASE.md)、[API](004-API.md)、[同步](005-SYNC.md)、[浏览器能力](006-BROWSER-ADAPTERS.md)、[Web UI](007-WEB-UI.md)、[安全](008-SECURITY.md)；工程边界和交付标准更新本文。README 和 AGENTS 只作入口。双语主题保持路径、内容和页脚互链对等，英文约定文档以根文件为源，检出和检查见[贡献指南](CONTRIBUTING.md)。

发布变化写入 CHANGELOG。实施计划用 `temp/IMPL_ITERn_GUIDE_zh.md`，结果用 `temp/IMPL_ITERn_SUMMARY_zh.md`，审阅用 `temp/IMPL_ITERn_REVIEWx.md`；每轮 x 从 1 开始，修复摘要追加到对应 Review，不另建 fix 文件。

[English](../en/009-REPOSITORY-AND-DELIVERY.md) | [中文](009-REPOSITORY-AND-DELIVERY.md)
