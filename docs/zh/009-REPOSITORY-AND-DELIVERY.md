# 009-REPOSITORY-AND-DELIVERY

## 1. 本文档目的

本文档定义 amagi 的推荐仓库结构、模块切分、实现顺序与里程碑。它面向具体落地与后续 AI agents 开工。

相关文档：

- 总览：`000-OVERVIEW.md`
- 架构：`001-ARCHITECTURE.md`
- API：`004-API.md`
- 同步：`005-SYNC.md`

---

## 2. 推荐仓库结构

建议采用 monorepo：

```
amagi/
  README.md
  AGENTS.md
  docs/
  apps/
    dashboard-web/
    extension-web/
    api-server/
  packages/
    amagi-auth/
    amagi-config/
    amagi-securitydept/
    amagi-db/
    amagi-db-migration/
    sync-core/
    browser-adapter-webext/
    dashboard-sdk/
```

---

## 3. 后端结构建议

后端代码不要长期集中在 `apps/api-server` 单 crate 内。Rust 以 crate 为主要编译单元；把 config、SecurityDept auth glue、domain、sync、migration helpers 等可复用逻辑全部塞进 API server 会拖慢增量编译，也会阻碍后续 CLI / job / migration runner 复用。

原则：

- `apps/api-server` 应是 thin app crate，主要负责 process bootstrap、HTTP route wiring、state assembly 与 app-local glue。
- 可被 API server、CLI、job worker、migration runner 共享的逻辑应下沉到 `packages/*` Rust crates。
- 单个 Rust source file 不应承载多个边界。配置、schema、nested env overlay、SecurityDept mapping、runtime resolution、tests 应拆成清晰模块。
- 对上游库已有的稳定类型，优先复用或 newtype 包装，不要复制一套语义相近的本地 struct。

### 3.1 `apps/api-server`

当前 `apps/api-server` 保持 thin app crate：

```
src/
  main.rs
  app.rs
  error.rs
  http/
    routes/
    extractors/
    errors.rs
```

配置加载、schema、nested env overlay 与 SecurityDept auth runtime/resolver 不放在 app crate 内，分别下沉到 `packages/amagi-config` 与 `packages/amagi-securitydept`。后续 domain、policy、sync、vault、audit、db、jobs 等共享逻辑也应继续拆入 `packages/*` crates，`apps/api-server` 只负责 process bootstrap、HTTP route wiring、state assembly 与 app-local glue。

当前数据库迁移 crate 位于：

```text
packages/amagi-db-migration/
  Cargo.toml
  src/
    defs.rs
    lib.rs
    main.rs
    m20260504_000001_create_core_tables.rs
    rls.rs
    schema.rs
```

`packages/amagi-db-migration` 纳入 Rust workspace，package / binary 名为 `amagi-db-migration`，用于通过 SeaORM migration CLI 风格执行 `up` / `down`。migration crate 必须同时保留 library `Migrator` 导出，供 `packages/amagi-db` 在 `database.auto_migrate=true` 时接入受控 `auto_migrate`；共享 `DeriveIden` 定义收敛在 `src/defs.rs`。迁移逻辑不放入 `apps/api-server/src/main.rs`，`apps/api-server` 也不直接依赖 migration crate。

迁移实现要求：

- 使用 SeaORM / `sea-orm-migration` 2.0.0-rc.x 系列。
- 优先使用 `sea-orm-migration` 高阶 API；SeaQuery 作为其表达层、predicate builder 或必要 helper。
- raw SQL 只允许用于 SeaQuery / sea-orm-migration 无法直接表达的 PostgreSQL 专属 DDL，并且必须收敛到小 helper；不要把 owner predicate、join、`EXISTS` 等可结构化表达的逻辑写成大段字符串拼接。
- 表名、列名、索引、foreign key 和测试复用共享 `#[derive(DeriveIden)]` 定义。
- 通用 schema helper、RLS helper、UUIDv7 / JSONB / array default / index helper 必须进入共享模块，例如 `schema.rs`、`helpers.rs`、`rls.rs`，不要留在第一条 migration 私有函数里等待复制。
- PostgreSQL 18 的 `uuidv7()` 是服务端生成 UUID 主键默认策略。
- owner-scoped 核心表从首条迁移启用 RLS，并约定 `amagi.current_user_id` 这类 session variable contract。

当前实现中，`schema.rs` 已承接 UUIDv7 / JSONB / array default / index helper，`rls.rs` 已承接 SeaQuery predicate builder 与 PostgreSQL policy DDL 外壳；`m20260504_000001_create_core_tables.rs` 只组合核心表与 policy。

当前数据库运行时边界位于 `packages/amagi-db`：

- 持有 SeaORM `DatabaseConnection` 的 `DbRuntime`。
- `DatabaseService` 负责 no-db mode、连接尝试、受控 auto-migrate、数据库 health/readiness 状态。
- `migrate.rs` 通过 migration crate library `Migrator` 执行受控 `up`，不 shell out 到外部 bin。
- `entities/` 提供 `users`、`auth_users`、`oidc_account_bindings`、`audit_events`、`libraries`、`bookmark_nodes`、`bookmark_meta`、`library_heads`、`node_revisions` 的 SeaORM entity / ActiveModel，auth binding 和 bookmark domain repository 的普通 CRUD 在这里建立静态 schema 边界。
- `rls.rs` 提供 transaction-local `amagi.current_user_id` helper，以及 `oidc_account_bindings` 预解析阶段使用的 `amagi.auth_oidc_source` / `amagi.auth_oidc_subject` / `amagi.auth_oidc_identity_key` lookup helper，避免业务层自行拼 `SET` SQL。
- raw SQL 仅保留在 `set_config/current_setting` helper、`SELECT 1` ping、`to_regclass(...)` readiness check 和 migration / policy DDL 这些 SeaORM 不直接覆盖的边界。

API server 当前在启动阶段组装 `AppState` 时调用 `DatabaseService::initialize()`：

- `database.url` 未配置时，服务继续启动，但 `/readyz` 返回 `503` 且 `database.state=not_configured`。
- `database.url` 已配置时，启动阶段尝试建立连接。
- `database.auto_migrate=true` 时，启动阶段执行 migration crate library `Migrator::up()`。
- 连接失败或 auto-migrate 失败时，服务保留脱敏状态并通过 `/healthz`、`/readyz` 暴露；不得输出 database URL。

### 3.2 crate 组织建议

后端 workspace 应逐步拆成多个 crates，至少预留：

- `amagi-domain`
- `amagi-policy`
- `amagi-sync`
- `amagi-auth`
- `amagi-config`
- `amagi-securitydept`
- `amagi-db`
- `amagi-api`

其中：

- `amagi-auth`：amagi auth facade、frontend config projection、verified-claims principal resolution、bearer subject lookup baseline、principal/account binding repository。
- `amagi-config`：typed config model、Figment loading、nested env overlay、schema generation、example validation。
- `amagi-securitydept`：SecurityDept config surface adapter、OIDC source resolution、per-source lazy token-set/resource-server runtime/service wrapper。
- `amagi-db`：SeaORM runtime、auto-migrate 接线、readiness/health check、RLS session helper。
- `amagi-bookmarks`：bookmark library / node / meta / revision 的领域模型、repository、service、RLS transaction orchestration 与 API-facing DTO。`apps/api-server` 的 dashboard route handler 不直接写 SeaORM，不直接推进 revision clock。
- `amagi-api` / `apps/api-server`：HTTP server assembly。

早期可以短暂保留单 crate，但一旦某个文件超过清晰单一边界，或逻辑显然会被 CLI / job / tests 复用，就应拆出 package crate，而不是继续加模块内私有结构。

当前 auth 集成边界拆为两层：

- `packages/amagi-securitydept`：amagi 使用 `securitydept-core` 作为 Rust 入口，组合 `token-set-context` 的 `backend-oidc`、`frontend-oidc` 与 `access_token_substrate` typed config surface，并按 source key 惰性构建 runtime/service wrapper；不要在 `main.rs` 或 route handler 内手写 OIDC authorization-code / PKCE / callback / refresh / userinfo flow。
- `packages/amagi-auth`：承接 amagi 应用侧 auth facade、source resolution、frontend config projection、`ExternalOidcIdentity` / `AmagiPrincipal`、verified-claims principal resolution、OIDC account binding repository 与 bearer lookup baseline。`apps/api-server` 只挂 route，不直接拼 binding SQL 或 audit JSON。
- `packages/amagi-bookmarks`：承接 Iter6 起的 cloud bookmark source-of-truth 纵切片。所有 normal library / node mutation 都必须经 service 在 owner-scoped transaction 内设置 `amagi.current_user_id`、校验 ownership、写 `node_revisions` 并推进 `library_heads.current_revision_clock`。

集成测试约定继续使用 crate-local `tests/integration/main.rs` 作为入口。当前 Postgres/Dex/container 相关测试辅助集中在 `packages/amagi-test-utils`，业务 crate 复用该层，不在各自 integration binary 中复制 testcontainers 组合逻辑。

---

## 4. 前端结构建议

### 4.0 前端领域服务规范

Dashboard Web、Extension Web 与共享 `packages/amagi-app-core` 的非渲染逻辑应收敛为不可变领域服务。React 只负责 UI 渲染、局部交互和组件组合；不要把业务状态机、output-local ready 判定、host capability 编排、API client 派生、auth/session 判定写进组件树或多层 provider/context 中。

React 组件内的 hooks、局部表单控制、状态提升与 `useEffect` 使用规范，见 `010-FRONTEND-CODING.md`。前端领域服务规范解决“哪些逻辑不应进 React”，`010-FRONTEND-CODING.md` 解决“留在 React 内的逻辑应如何避免过度设计”。

领域服务实现约束：

- 依赖通过 `injection-js` token 注入，服务内部使用 `x = inject(TOKEN)` 取得依赖。
- host composition root 负责创建 injector、绑定 environment、storage、history、browser capability、API client factory 与 feature flag。HTTP 能力统一通过 `HttpService` token 绑定；默认推荐宿主组合 `provideFetchHttpService(...)` 与 multi interceptor，并把鉴权 header 注入收敛到 interceptor，而不是散落在各个 API client 或组件里直接 `fetch`。
- service 对象本身不可变；领域拥有的可变状态优先通过 service-owned RxJS output/trigger/effect streams 表达。附着在服务对象上的 Jotai atoms 只作为 React 读桥接或局部投影边界，不应重新成为领域 source of truth。
- 公开 API 必须是安全包装器；任何基于 `_internal` 的同步当前值逃生口都只能留在 private helper 中，不得直接暴露给外部调用方。若某个 private helper 本身就是这种同步 escape hatch 或其薄封装，使用 `_` 前缀标记；安全包装器不需要因为内部依赖它而继承 `_` 前缀。
- 若公开写操作可能与异步 restore/seed 竞态，它必须等待自己依赖的具体 ready 输出，而不是把未 ready 的写入口直接暴露到外层。
- 私有 helper 可以在封装边界内使用同步 peek 作为快路径，但对外仍必须提供明确 contract：要么返回已 ready 的值，要么等待对应 ready 输出，要么在生命周期结束时以受控错误终止。
- `ready` 是 output-local / resource-local 语义，不是跨领域共享的固定生命周期标签。每个领域都必须写清楚“谁的 ready 由哪条输出流定义”；例如 SettingsService 的 ready 是首个 `settings$` 值已发出，而依赖 `isAuthenticated$` 的下游应按该判定流定义自己的 ready。
- 具有 restore/start 语义的领域必须由领域自己暴露 provider bundle，并先从宿主注入的 generic `StorageService` 取得默认 seed 来源；各个领域自己拥有 storage key、codec 与 restore 规则。initializer 只覆盖 seed 来源，不承担领域流程本身。
- 领域服务内部订阅统一收敛到 `DestroyRef` / `destroyRef$` 生命周期模式；host / injector 只负责触发 destroy，不继续扩散手工 unsubscribe / dispose 编排。
- 应用销毁后的调用属于未定义行为。只要相关异步链路和订阅已经被 `takeUntil(destroyed$)` 等生命周期边界正确约束，就不要再叠加 `isDestroyed()`、`disposed` 一类冗余防御检查；确需保留的销毁后错误语义，应由流完成/取消边界统一表达。
- 共享服务只暴露少量高频 hooks；其它 React UI 直接从服务对象取得 atom 并使用标准 `useAtom` / `useAtomValue`。
- TanStack Router guard、TanStack Query query client、API client factory、extension background runtime 等非 React 上下文直接从 injector 获取领域服务，不再建立 React-only 上下文传递路径。

### 4.0.1 TypeScript 对象建模：优先使用 `class` 表达富对象边界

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

### 4.0.2 前端相等性比较：优先按 id 或完整 value 比较

前端代码里的相等性比较默认分三类处理：

- Entity 相等：只比较稳定 id，或承载 entity 身份的稳定 key。
- 普通 Value 相等：如果语义是“两个值对象内容是否一致”，默认直接用 `isEqual`（`es-toolkit`）。
- 特殊定制逻辑：只有比较语义既不是 entity id、也不是完整 value 时，才值得保留命名 comparator。

工程约束：

- 不要为普通 value comparison 手写 `areXxxEqual()` 再逐字段比对；直接 `isEqual(left, right)`。
- 如果一个 comparator 只是 `isEqual` 的薄封装，通常就不该存在；只有当该相等语义本身是稳定领域概念，且被多个位置复用时，才保留命名包装。
- `distinctUntilChanged(...)`、memoization、selector cache、Jotai / RxJS bridge 里的比较也遵循同一规则：先判断这是 entity、完整 value，还是特殊语义，再决定是否自定义 comparator。
- 任何“只比较部分字段”的逻辑都必须把原因写清楚，并收敛在拥有该语义的局部模块里，而不是扩散成通用工具。

`AmagiAuthService` 是前端 auth 的标准服务，不是旧 `ClientRuntime` 的厚封装。它必须内部持有 SecurityDept token-set registry、SecurityDept service 与 host environment；SecurityDept registry 负责 multi-client registration、callback resume、session truth、authorization header 与 authenticated predicate 等 auth 决策输出。AmagiAuthService 只负责 Amagi 的 API base URL、server meta、启用 sources、当前选中 source、日志级别、host persistence 与 UI 投影。

### 4.1 `apps/dashboard-web`

见 `007-WEB-UI.md`。

建议：

```
src/
  app/
    router.tsx
    providers.tsx
  routes/
  features/
  lib/
  styles/
```

Dashboard Web 必须演进为正式 SPA，而不是继续扩张单屏 demo。默认技术栈为 React 19+、TanStack Router、TanStack Query、TanStack DB、TanStack Form、TanStack Table、Jotai、RxJS、shadcn/ui 与 Tailwind CSS。shadcn 视觉基线通过 `pnpm dlx shadcn@latest apply --preset bJMSkfGi` 应用。服务端数据通过 Query / DB 管理，表单通过 Form 管理，复杂异步事件流通过 RxJS 管理；不要用大量组件内 `useEffect` + `useState` 手写数据同步。

Auth 相关实现不得为了兼容旧手写形状而在 SecurityDept 上再包一层厚 runtime。Dashboard 只从 injector 取得 `AmagiAuthService` 或其 atoms / commands；route guard 优先使用 SecurityDept 提供的 TanStack guard，缺口处直接调用服务方法。

### 4.2 `apps/extension-web`

建议：

```
entrypoints/
  background.ts
  popup/
  options/
  sidepanel/
src/
  app/
  routes/
  features/
  extension/
  lib/
wxt.config.ts
```

建议以 WXT 作为该应用的扩展壳层：

- 负责开发脚手架
- 负责 manifest 与多入口组织
- 负责 Chrome/Edge/Firefox/Safari 等目标浏览器构建输出
- 负责 popup/options/side panel 等 UI 容器装配
- 负责通过 WXT target / manifest version 机制处理构建期差异

共享逻辑不要直接堆在扩展入口中，应下沉到 `packages/`。
`apps/extension-web` 不应变成同步核心实现所在层。

popup、options、side panel 必须复用同一套 SPA router、providers、feature modules 与共享 UI。popup 是紧凑主操作面，应具备绝大多数 amagi extension 功能；options 主要承载连接设置、权限、调试、长表单和高级配置，不应成为普通书签 CRUD / 搜索 / sync / import/export 的唯一入口。

---

## 5. 共享包建议

### 5.1 `packages/amagi-sync`

职责：

- BrowserClient register / session / feed / preview / apply / cursor ack 服务编排
- sync preview / conflict / cursor / mapping 的 repository 与 DTO
- 事务内复用 `packages/amagi-bookmarks` 的 transaction-scoped mutation boundary
- 保持 `apps/api-server` 为 thin app crate，不在 route handler 内写同步业务逻辑

### 5.2 `packages/amagi-app-core/src/infra/webext`

职责：

- WXT / WebExtension bookmarks API 封装
- 本地 node id / tree 提取
- apply ops
- `browser.storage.local` 上的扩展 sync state 持久化
- platform capability detection
- 必要的 Chrome/Firefox/Safari compatibility override

当前 Iter9 baseline 已完成从过渡实现到 `packages/amagi-app-core` 内部共享 slice 的迁移：

- `src/browser-bookmarks.ts`
- `src/browser-storage.ts`
- `src/capabilities.ts`
- fake `browser` 驱动的 Node 测试

不要再扩张成 Chromium / Firefox / Safari 三套长期维护的 adapter package；后续浏览器差异应继续收敛在 `packages/amagi-app-core/src/infra/webext` 与 WXT target 配置中。

### 5.3 Safari 降级 adapter

Safari 首阶段职责有限：

- 保存当前页
- 搜索入口
- 轻量桥接能力
- 通过 capability detection 显式声明不支持完整原生书签树同步

WXT 支持 Safari 构建不等于 amagi 承诺 Safari 原生书签树完整双向同步；如后续需要更强能力，再评估 native wrapper。

### 5.4 `packages/dashboard-sdk`

职责：

- API client
- shared DTO types
- auth/session helpers

---

## 6. 实现顺序建议

### Phase 0: 文档与基线

目标：

- 确认 docs 完整
- 确认仓库骨架
- 确认命名与边界

产物：

- 当前 docs
- README
- AGENTS

### Phase 1: 后端最小骨架

目标：

- API server 跑起来
- health/config/logging
- SecurityDept backend-oidc / token-set auth boundary
- users/auth_users/oidc_account_bindings/devices/browser_clients/libraries/bookmark_nodes 表

产物：

- 可启动服务
- 初始 migrations
- `/healthz` 与基础配置 / 日志 / 错误壳层
- amagi auth facade 与 SecurityDept 产品面的运行时边界 baseline
- SeaORM migration crate 与首条核心表迁移

当前首条迁移的目标覆盖核心表：`users`、`auth_users`、`oidc_account_bindings`、`devices`、`browser_clients`、`libraries`、`bookmark_nodes`、`bookmark_meta`、`library_heads`、`node_revisions`、`sync_cursors`、`node_client_mappings`、`sync_previews`、`html_import_previews`、`sync_conflicts`、`sync_profiles`、`sync_profile_targets`、`sync_profile_rules`、`vault_unlock_sessions`、`audit_events`。

以下表和能力仍属于后续迁移或后续阶段：`webauthn_credentials`、`vault_keys`、archive assets、FTS generated columns / indexes、closure table、team sharing / ACL。

### Phase 2: 内容域与 Dashboard 读写

目标：

- libraries/tree CRUD
- bookmark_meta
- basic search
- audit 基础

产物：

- Dashboard 可浏览与编辑 normal library

### Phase 3: Sync 核心

目标：

- revisions
- library_heads
- cursors
- preview/apply
- mapping
- basic conflicts

产物：

- 服务端 sync API 可工作

### Phase 4: WXT 桌面扩展 MVP

目标：

- 基于 WXT 建立扩展壳层与跨浏览器构建输出
- browser client register
- local scan
- preview/apply
- ack

产物：

- 实际桌面浏览器手动同步闭环

当前 Iter10 已把该阶段推进到以下 baseline：

- `packages/amagi-app-core/src/infra/manual-sync` 已提供 typed Sync API client、local tree normalization、diff baseline、apply plan baseline、manual sync orchestrator 和 Node tests。
- `packages/amagi-app-core/src/infra/webext` 已提供 WebExtension bookmarks/storage adapter baseline、capability detection 和 fake-browser tests。
- `apps/extension-web` 已提供基于 WXT 的 background/popup/options 构建产物 baseline，并已验证 Chrome MV3 build + real extension load smoke、Firefox build + manifest smoke、Safari build + manifest smoke。
- server-created local node 的 mapping reconcile 已由 `app-core` 内的 manual-sync + webext slices 回填完成。
- `packages/amagi-app-core/src/infra/auth` 现在承载 platform-neutral auth core，以及共享的 client-meta / session domain types；Dashboard/page 使用 `/infra/auth/web` 子路径，WebExtension storage/auth helper 使用 `/infra/auth/webext` 子路径。
- 旧 `ClientRuntime` / runtime-atoms 层已经移除。`packages/amagi-app-core` 现在直接拥有 settings/endpoints/auth peer services；宿主只通过 `createAppCoreHostProviders(...)` 提供 auth client adapter，再组合 `provideSettings(...)`、`provideEndpoints(...)`、`provideAuth(...)` 这类 domain provider bundle。`runAppInitializers()` 在过渡期只作为初始 seed dispatcher 使用，不应再被建模为阻塞 shell render 的 bootstrap barrier；服务内部以 RxJS 资源流和 `DestroyRef` 生命周期作为唯一 teardown 模型，宿主销毁只应触发 app-core 的 `DestroyRef`，不要在前端主路径重新引入 runtime 形状的 bridge providers、新的 privileged bootstrap state machine，或额外的 service dispose 链。
- `apps/dashboard-web` 与 `apps/extension-web` 现在都在挂载时立即渲染共享 `AppCore` shell，再异步触发 `runAppInitializers()` 分发初始 seeds；initializer 失败只显示非阻塞 host notice，不再回退成全屏 loading / bootstrap gate。
- `SettingsService` 已经把 restore/save 收敛到内部 request streams，并移除了旧的 Idle/Ready resource-state 层；React 读侧通过 suspense-capable 的 `atomWithObservable` bridge 读取 `settings$`，而 settings 领域自己的 ready 语义就是首个 `settings$` 值已发出。`EndpointsService` 现在不再接受额外的 endpoint initializer / refresh-on-initialize 语义；当前 `snapshot$` 完全由 `settings.apiBaseUrl` 的变化以及显式 refresh/check/commit 事件驱动，`lastAvailableSnapshot$` 只是从 `snapshot$` 通过 `scan(...)` 派生出的稳定可用视图。它的 bridge atom 带初值，是因为保存态 snapshot 在 shell render 时存在有意义的 fallback。宿主或 provider initializer 只触发 domain seed，不再负责编排 settings -> endpoints 的手工订阅、手动 snapshot 注入或生命周期收尾。共享 `HttpService` 现在负责一次性解析相对 URL 与 `apiBaseUrl`，并把完整解析结果交给 interceptor；dashboard/extension host 的 API client 只传相对 path、`apiBaseUrl` 与业务 header，不再自行判断何时追加 authorization header。
- `AuthService` 现在改为流原生结构：从 `settings$` 派生 `enabledAuthSources` / `selectedAuthSource` / `apiBaseUrl` selector，再与 `endpoints.lastAvailableSnapshot$` 组合出 source-handle 资源流、selected-handle 决策流，以及 `selectedSession$` / `usableAuthorizationHeader$` / `isAuthenticated$` 等只读输出。SecurityDept client 的 `snapshot$` / authorization-header 输出是 session truth；amagi 只叠加 per-source `idle` / `synchronizing` / `ready` / `authenticating` / `error` overlay 与 UI 投影。`ensureReady()` / `waitForSelectedSessionSynchronization()` / `login()` / `logout()` 只是内部 command stream 的薄包装；由 `DestroyRef` 驱动的 teardown 仍必须拒绝 pending synchronization / session command，而 auth ready 也必须绑定具体输出，而不是套用 SettingsService 的 ready 含义。
- 路由层只在真正需要 auth 判定的受保护 subtree 上等待 selected-source synchronization；`/welcome` 已去掉 `beforeLoad` 式 bootstrap barrier，改为组件内的响应式跳转。对未配置客户端，protected guard 必须立即回 `/client-settings`，而不是先等待 auth sync。

当前缺口：

- 尚未实现自动后台 sync、conflict resolution UI、完整 options/popup 状态管理。
- 已实现基于 `packages/amagi-app-core/src/infra/auth` 的 extension token-set 登录闭环与 background manual sync bearer 注入；production self-hosted host 的 optional permission 授权仍留作后续项。

### Phase 5: Sync Profiles 与规则

目标：

- target selectors
- include/exclude/readonly
- projection 裁剪

产物：

- 同一用户不同设备看到不同书签集

### Phase 6: Vault 与二次解锁

目标：

- vault libraries
- WebAuthn
- unlock session
- vault 搜索与访问控制

产物：

- 私密收藏库闭环

### Phase 7: 冲突中心与增强 UI

目标：

- conflict list
- manual resolution
- better preview viewer

### Phase 8: Safari 降级支持 / 移动 Web

目标：

- Safari 保存当前页
- 搜索入口
- PWA 基础访问

---

## 7. 首阶段 MVP 定义

首阶段 MVP 先以"桌面浏览器 + Dashboard + 真实本地认证同步闭环"为核心。Iter15 起主线继续优先补齐普通书签管理与手动同步能力；vault / WebAuthn 基础能力仍是重要目标，但在 normal bookmark CRUD、正式 UI、指定子树同步与 HTML import/export 闭环可用前不进入当前主线。

必须完成：

- OIDC 登录
- normal library CRUD
- bookmark node CRUD API / UI，不再停留在 demo library action
- Rovo 生成的 OpenAPI 文档
- 共享 bookmark UI 包，基于 shadcn + Tailwind CSS，先应用 `pnpm dlx shadcn@latest apply --preset bJMSkfGi` 项目 preset，支持 Dashboard、extension popup/options/side panel、PC 与 mobile 响应式布局，不再裸写浏览器原生样式或 inline 草稿 UI
- Dashboard Web 与 Extension Web 采用 React 19+ + TanStack Router / Query / DB / Form / Table + Jotai + RxJS 的正式 SPA 架构
- extension popup 作为完整 amagi extension SPA 的紧凑形态，具备云端书签 CRUD、搜索、sync preview/apply、HTML import/export 与 native transfer 入口
- revisions + cursors
- manual preview/apply sync
- 指定子树的覆盖导入、覆盖导出、合并导入、合并导出
- Firefox / Chrome 原生书签树与 amagi 指定位置之间的手动同步
- bookmark HTML 手动 import/export，用于外部备份/恢复与 Safari 降级双向同步
- WXT Chromium extension MVP
- WXT Firefox build baseline
- sync profile + rules 基础
- SecurityDept token-set 前端 SDK 接入
- 本地 Dex 登录、account binding、Dashboard/extension 手动同步闭环
- conflicts basic view

可以延后：

- vault library + unlock session
- WebAuthn 基础
- archive worker
- advanced search relevance
- Safari 原生树同步
- native mobile shell
- team sharing

---

## 8. 测试策略

测试体系应分层覆盖后端、共享前端包、Dashboard Web、WXT extension 以及本地 happy-path demo。agent 驱动开发不能只依赖手动 smoke；关键用户路径需要有可重复命令、稳定 fixture、明确浏览器能力探测与失败原因。

### 8.1 后端必须覆盖

- node CRUD
- move/reorder
- revision generation
- preview/apply
- cursor advance
- vault visibility
- unlock expiry

### 8.2 前端至少覆盖

- 共享 TS package 的 host-neutral API、host-specific subpath 与 transport 注入
- Dashboard API client、auth panel、profile/rule UI、normal library 显式创建动作
- Dashboard Playwright E2E：至少覆盖 unauthenticated 状态、SecurityDept token-set / Dex 登录回跳、创建 normal demo library、业务 API bearer header 主路径
- Playwright browser harness 应支持 Linux 非 Debian host：优先探测可用 system browser / Playwright-managed browser，明确 available / blocked / unavailable 状态，不允许 silent skip 冒充覆盖
- Dashboard 基础测试集合需要覆盖 auth state、API error/empty/loading 状态、profile/rule/target CRUD UI、normal library 创建错误处理，以及 browser harness detection 的 available / blocked / unavailable / unknown request 分支
- Dashboard / Extension 前端改造必须有组件测试和 Playwright / Chrome MV3 E2E 覆盖 app shell navigation、responsive layout、loading/empty/error 状态、CRUD 主路径和 destructive confirmation；不能只断言文本存在。
- vault unlock flow 在 vault 迭代开始后纳入 E2E

### 8.3 扩展至少覆盖

- 底层 adapter 与中层 runtime 使用 Vitest + WXT testing 支持；需要 WebExtension API 的测试应使用 `wxt/testing/vitest-plugin` 与 `wxt/testing/fake-browser`，不要长期手写不完整 browser mock
- register、load tree、diff/scan、apply ops、mapping reconcile、ack
- popup/options/background messaging、auth state restore、advanced dev fallback、typed error CTA
- 扩展基础测试集合需要覆盖 options 保存/校验、popup 按钮状态、background message lifecycle、capability detection、bookmark adapter apply op、storage persistence、manual sync preview/apply success path、typed error path 与 extension E2E 的 popup/options/status 主路径
- popup 作为完整 extension SPA 后，E2E 必须至少覆盖 popup 内云端书签 CRUD 入口、搜索或 tree navigation、sync/import/export 入口、以及需要跳转到 options/side panel 的流程是否保留上下文。
- Chrome MV3 E2E 使用 Playwright bundled Chromium 的 persistent context 加载 WXT `chrome-mv3` 构建产物；从 service worker URL 解析 extension id 后打开 `chrome-extension://<id>/popup.html` / `options.html` 验证 UI
- 扩展 E2E 首选 `channel: "chromium"`，并用 `--disable-extensions-except` / `--load-extension` 加载 `.output/chrome-mv3`；不要把 Chrome / Edge side-load 能力当作 baseline
- Firefox / Safari 保持 build / manifest / adapter 层验证；除非有明确稳定 harness，不作为首阶段扩展 E2E 的通过条件

### 8.4 E2E 命令与报告

- `just test-e2e-dashboard`：Dashboard Web Playwright E2E，负责纯 Web UI 与 token-set login happy path
- `just test-extension-wxt`：WXT/Vitest extension 单元与轻量集成测试
- `just test-e2e-extension-chrome`：构建 `chrome-mv3` 后用 Playwright persistent Chromium 加载扩展并验证 popup/options/background 主路径
- `just test-e2e`：组合上述 E2E smoke，不替代 `just test`
- Playwright artifacts、trace、screenshots、browser user data、temporary auth state 应写入 `temp/` 或 Playwright 默认 ignored output，不进入 git

---

## 9. 数据与配置管理

### 9.1 配置项建议

- database url：当前为配置 skeleton，不代表 API server 已建立连接池或启动时连接数据库
- database auto migrate：默认关闭；后续启用时应通过 migration crate 的 library `Migrator` 执行，而不是 shell out 到外部 bin
- oidc sources：map-like，多来源配置，key 对应 `oidc_source`
- oidc client union / backend-oidc override / frontend-oidc override
- oauth resource server / access-token substrate
- external base url
- session secret
- webauthn rp id/name
- object storage settings（可选）

OIDC / token-set 配置应映射到 SecurityDept `backend-oidc` mode 的配置面。amagi 配置层可以保留 facade path、external base URL、token-set storage policy、browser client binding 与 vault unlock 策略，但不应复制 SecurityDept 的 OIDC client 配置解析与协议状态机。

配置模型必须区分 OIDC client 与 OAuth resource server：

- OIDC client / token-set：authorization-code、PKCE、callback、token exchange、refresh、userinfo、pending state、backend/frontend OIDC mode override。
- OAuth resource server / access-token substrate：API bearer 验证、issuer、audience、JWKS / introspection、token propagation。

SecurityDept 配置复用的实现裁决：

- OIDC / token-set 主配置不得退化为 `serde_json::Value` / `json::Value` 动态验证；必须保持 typed config，并优先使用 SecurityDept 导出的 config source / override / resolved config / access-token substrate 类型，必要时用薄 newtype / adapter 适配 Figment、schema 或 amagi policy。
- amagi wrapper 负责 source key、应用 facade、browser client binding、vault unlock、audit 等应用层策略；SecurityDept 类型负责 provider、OIDC client union、backend/frontend mode override 与 OAuth resource-server 语义。
- backend-oidc `redirect_path` 固定为 `/api/auth/token-set/oidc/source/{source}/callback`，frontend-oidc `redirect_path` 固定为 `/auth/token-set/oidc/source/{source}/callback`，frontend-oidc `config_projection_path` 固定为 `/api/auth/token-set/oidc/source/{source}/config`。这些值由 amagi compose / validate 阶段按 `source_key` 计算，不作为用户配置项暴露。
- 若用户显式配置上述固定 path，默认必须报配置错误；只有短期兼容迁移才允许 warning + override，并必须在 review / release 记录中注明移除计划。
- `token_propagation` 在 amagi 中禁用；任何显式启用都必须是配置错误，不能 warning 后覆盖。amagi 当前不是 mesh / outpost token propagation 场景。
- `serde_json::Value` 只允许用于 extension metadata、OIDC claim snapshot 这类非主协议配置，不得用于绕过 typed validation 或承载被禁用的安全能力。

多 OIDC 来源必须使用 map-like 结构，例如 `oidc_sources.<source_key>`，而不是数组。这样 Figment env / file overlay 可以按 provider key 合并单个来源。`source_key` 也应作为 `oidc_account_bindings.oidc_source`、facade route / callback state 与 audit 的稳定值。

`database.url` / `AMAGI_DATABASE__URL` 与 `oidc.client_secret` / `AMAGI_OIDC_SOURCES__<source>__OIDC__CLIENT_SECRET` 都必须按 secret 处理。配置结构的 `Debug`、诊断输出和错误路径不得输出明文 database URL 或 OIDC secret；需要排障时只能输出是否配置、host/port 等非敏感派生信息，或使用脱敏形式。

### 9.2 配置加载规范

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

`packages/amagi-config` 仍保留 amagi host 侧 typed config 入口，用来表达 `oidc_sources` map、固定 route/policy、schema 与 env overlay；其中 secret 字段已经复用 SecurityDept 上游 `SecretString`。`packages/amagi-securitydept` 已经收缩为薄 adapter，resolver/runtime 直接消费 SecurityDept `0.3.x` 的 typed config、resolved config 与 runtime/service 类型，并只在外层补上 amagi 自己拥有的 source metadata 与固定 path。不要再在 amagi 内维护一套与 SecurityDept resolved config 基本同构的 mirror projection。

### 9.3 配置 Schema 与示例文件

配置模型必须有机器可验证的 schema 与示例文件，避免 TOML / JSON / env 的结构漂移。

要求：

- 提供与 Rust typed config 对齐的 JSON Schema，推荐由 `schemars` 或等价工具从 config struct 生成。
- 如果后续选择 OpenAPI 3.1 schema，也必须能验证配置文档结构；不要只维护自然语言字段说明。
- 提供 `amagi.config.example.toml`，覆盖完整结构，包括 server、database、multi OIDC map、OIDC client union / backend override、OAuth resource server 等非敏感示例。
- 提供 `.env.example`，只放适合 env 的少量基础与敏感项，例如 config file path、port、`AMAGI_DATABASE__URL`、`AMAGI_OIDC_SOURCES__<source>__OIDC__CLIENT_SECRET`；复杂结构应推荐放到 TOML / JSON / YAML 配置文件。
- CI 或测试至少验证 example config 能被当前 config loader 解析，并验证 schema 与示例结构保持同步。

当前仓库已提交 `amagi.config.schema.json`、`amagi.config.example.toml` 与 `.env.example`。`packages/amagi-config` 中的测试会校验 example config 可被 loader 解析，并校验 committed schema 与 `schemars` 生成结果一致。

### 9.4 环境分层

建议至少：

- local
- dev
- prod

### 9.5 seed 数据

可提供开发用 seed：

- demo normal library
- sample sync profile
- demo vault library 在 vault 迭代开始时再提供；当前 happy-path demo 不应依赖 vault seed

---

## 10. 工程协作与编码规范

AGENTS / README 只保留入口和简短执行规则。长期有效的工程规范放在本文档；产品与架构细节放在对应专题文档。

### 10.1 通用规范

- 注释解释 why，不解释显而易见的 what。
- 如果社区已有成熟、现代、维护良好的库能覆盖某个通用能力，应优先使用库，不要手写基础设施。典型例子包括 WXT、SecurityDept token-set / OIDC、SeaORM migration、testcontainers、Figment 等。
- app crate / app package 是组合层，不应长期承载可复用业务逻辑。可复用的 domain、sync、auth、db、config、adapter、SDK 逻辑应下沉到 `packages/*`。
- 不要为了短期演示引入会制造长期迁移债的数据模型、API 形状或配置入口；早期开发阶段允许直接调整模型和清理开发数据库。
- 历史过程记录放在 `CHANGELOG.md` 或 `temp/IMPL_*` 迭代文档，不放在 `docs/` 正文中长期保留。

### 10.2 TypeScript 规范

- 使用 workspace TypeScript project references 管理包间依赖。
- Node / browser TypeScript 包默认面向现代 ESM host，避免不必要的 CommonJS 兼容层。
- enum-like string domain 使用 `export const Foo = { ... } as const` + `export type Foo = (typeof Foo)[keyof typeof Foo]`，不要散落 raw string union 和魔法字符串。
- public contract、message type、audit / telemetry vocabulary、API path segment 等重复字符串应抽为命名常量。
- public function 的可选参数使用 options object。只有参数语义唯一、位置天然清晰、且未来几乎不会扩展时，才允许第二个位置参数。
- 一旦 public API 需要新增第二个以上可选项，应把第二个参数整体改为 options object，即使这在早期阶段是 breaking change。
- options object 的命名应稳定、可读，避免 `flag1`、`mode2` 这类无法长期维护的字段名。
- 测试 fake / fixture 应实现最小接口，不要把浏览器全局对象或服务端 API response 随意塞成 `any`。

### 10.3 Rust 规范

- 复用成熟 crate 与上游类型，避免复制一套语义接近的本地结构。SecurityDept 已导出的 OIDC / token-set / resource-server 类型应优先使用或薄包装。
- 错误类型使用 Snafu，错误消息不得泄露 secret、database URL、OIDC client secret、access token、refresh token。
- SeaORM entity / ActiveModel 是普通 CRUD 的默认边界；raw SQL 只保留在 migration / RLS DDL、`set_config/current_setting`、readiness probe 等 ORM 难以表达的小边界。
- 需要真实数据库或 OIDC provider 的覆盖应进入 `tests/integration/`，并优先通过 testcontainers 管理 Postgres / Dex。

### 10.4 Shell / YAML / 配置

- Bash 脚本使用 `set -e`，条件判断使用 `[[ ]]`，变量展开加引号。
- YAML 使用 2 空格缩进，只在必要时加引号。
- 项目命令通过 `just` 暴露，避免在文档中鼓励直接绕过 dotenv / workspace toolchain 的散乱命令。
- 不要因为某个 agent shell 没加载用户 `.zshrc` / profile，就把 `mise exec` 硬编码进用户面向的 just recipe。agent 自己需要时用 `mise exec --command "..."` 包裹执行。

### 10.5 迭代收尾

完整实现轮次收尾时，应先格式化，再验证健康状态。至少覆盖：

- 相关格式化 / lint fix。
- 相关 lint。
- 相关 TypeScript typecheck / Rust check。
- 相关 build。
- 相关 unit / integration tests。

如果某项验证因为外部依赖或环境限制无法运行，summary / review response 必须明确记录未运行项和原因。

---

## 11. 文档维护规则

任何以下变更，都必须同步 docs：

- 领域模型变化：`002-DOMAIN-MODEL.md`
- 新表或表语义变化
- 数据库变化：`003-DATABASE.md`
- 新 API 或 API 语义变化：`004-API.md`
- 同步行为变化：`005-SYNC.md`
- 浏览器能力边界变化：`006-BROWSER-ADAPTERS.md`
- Web UI 结构或交互语义变化：`007-WEB-UI.md`
- vault / auth / WebAuthn / token-set 语义变化：`008-SECURITY.md`
- 仓库结构、工程规范、迭代计划变化：`009-REPOSITORY-AND-DELIVERY.md`

README 与 AGENTS 只保留入口信息。细节统一下沉到 `docs/`，避免重复。

### 11.1 多语言文档规则

当前 amagi 的权威用户文档以中文为主，位于 `docs/zh/`。后续引入英文或更多语言时，继续采用与 SecurityDept 类似的多语言源文档模式，而不是随意增加平行文件：

- 用户面向文档才需要多语言；`AGENTS.md`、工具配置、机器读取 schema 不翻译。
- 目标结构为 `docs/zh/00x-TITLE.md` 与 `docs/en/00x-TITLE.md`，未来语言继续使用 `docs/{lang}/`。
- 同一篇文档的不同语言版本语义应等价，底部提供双向语言链接。
- 非英文文档链接到其它 docs 时，应优先链接同语言版本。
- 不要创建只复制或粗略摘要另一种语言的伪翻译文档；只有能长期维护语义等价时，才新增对应语言的 `00x-TITLE.md`。
- README 可以保留多语言入口；长期详细内容仍放在 `docs/`。

implementation iteration 文档统一命名：Guide 使用 `temp/IMPL_ITERn_GUIDE_zh.md`，Summary 使用 `temp/IMPL_ITERn_SUMMARY_zh.md`，Review 使用 `temp/IMPL_ITERn_REVIEWx.md`。同一 iteration 内 review 编号从 1 开始；review fix summary 直接追加到对应 review 文件，不单独新建 fix 文件。

---

## 12. 建议的首批任务单

### T1 初始化 monorepo 与目录结构

### T2 建立 Rust API server、配置、日志、健康检查

### T3 建立 PostgreSQL migrations：users/auth_users/oidc_account_bindings/devices/browser_clients/libraries/bookmark_nodes/bookmark_meta

### T4 实现 OIDC 登录与基础 session

### T5 实现 normal library CRUD API

### T6 实现 Dashboard Libraries 页面

### T7 实现 revisions/library_heads/cursors

### T8 实现 sync preview/apply API

### T9 迁移 WXT extension MVP

### T10 收敛 WebExtension adapter、补齐 mapping reconcile，并建立 Chrome/Firefox/Safari smoke baseline

补充约束：

- WXT 负责扩展宿主、manifest、entrypoint 与构建输出
- Chromium / Firefox / Safari 差异优先通过 WXT target、manifest version、entrypoint include-exclude 和运行期 feature detection 处理
- 长期不维护三套浏览器 adapter package；只保留 WXT/WebExtension adapter 与必要平台 override
- `sync-core` 不直接依赖 WXT
- Chrome MV3 要有真实 extension load smoke；Firefox / Safari 保持 build + manifest smoke baseline
- `<all_urls>` 不进入当前 manifest；localhost host permission 与 dev-only bearer token 只作为开发入口

### T11 实现 sync profiles / rules UI 与 API

补充约束：

- `apps/dashboard-web` 的单屏 sync management baseline 只是历史过渡，不应继续扩张为长期实现
- 手填 bearer token 不再是开发期 UI 入口；调试或测试必须通过与正式 auth service 同形状的 development/mock service 注入
- 当前 `just dev` 体验已经证明真实出现多页面路由、共享异步状态、表单和响应式布局需求；后续前端迭代应引入 TanStack Router / Query / DB / Form / Table、Jotai、RxJS、shadcn/ui 与 Tailwind CSS，并使用 `pnpm dlx shadcn@latest apply --preset bJMSkfGi` 作为视觉起点，而不是继续堆本地 React state 与裸控件

### T12 打通本地 SecurityDept token-set 登录与手动同步 happy path

补充约束：

- `just dev` 应能启动 Postgres、Dex、API server、Dashboard Web 与 WXT extension，并提供一个可手动体验的本地闭环。
- Dashboard Web 与 extension 不再保留手填 `devBearerToken` UI 或持久配置；业务 API 主路径必须来自 SecurityDept token-set 前端 SDK 的 auth snapshot / authorization header。
- 本地 Dex 使用 `amagi/amagi`，OIDC source 使用 `default`，client id / secret 与提交的 local demo config 对齐。
- demo 闭环至少覆盖：登录、account binding、创建或读取 normal library、extension register/start session、preview、apply、ack 或等价的 cursor 推进验证。
- 空 normal library 状态必须走 typed `manual_sync_no_included_library` error + extension CTA + Dashboard 显式创建 normal/demo library；不得由 start session、preview 或 background sync 静默创建。
- dev-only bearer token 不再进入正式 UI 或持久配置；如需测试 fallback，必须通过与正式 auth service 同形状的 development/mock service 注入。

### T13 建立 Dashboard / Extension 自动化测试体系

补充约束：

- Dashboard Web 接入 Playwright E2E，并复用 SecurityDept 风格的浏览器探测与 Linux 非 Debian 适配思路。
- WXT extension 底层与中层测试接入 `wxt/testing`，避免继续扩张手写 browser mock。
- Chrome MV3 extension 上层 E2E 使用 Playwright bundled Chromium persistent context 加载 `.output/chrome-mv3`，并通过 service worker URL 解析 extension id 测 popup/options。
- 本轮目标是为 agent 后续迭代提供可重复测试 harness；vault/WebAuthn 继续后移，不混入本轮。

当前 Iter13 baseline：

- `apps/dashboard-web/playwright.config.ts` 拥有 Dashboard E2E harness。默认只运行 Chromium happy path；可通过 `AMAGI_DASHBOARD_E2E_BROWSERS=chromium,firefox,webkit` 扩展到其它已探测可用浏览器。
- Dashboard E2E 通过 `apps/dashboard-web/e2e/support/browser-harness.ts` 显式区分 browser `available` / `blocked` / `unavailable`，并记录 `system_executable` / `playwright_managed` / `environment_override` detection source。Linux 非 Debian setup 安装的 system Chromium / Firefox 会被 harness 识别；缺浏览器时失败并提示 `just setup-playwright` 或 `AMAGI_PLAYWRIGHT_*_EXECUTABLE_PATH` override，不 silent skip。
- Dashboard E2E 的 local happy path 由 Playwright webServer 启动 dev deps、API server 与 Vite Dashboard，覆盖 Dex `amagi/amagi` 登录、未登录不调用 Dashboard 业务 API、登录后加载 sync profiles、显式创建 demo normal library。
- `apps/extension-web/vitest.config.ts` 使用 `WxtVitest()`；WXT 环境测试放在 `apps/extension-web/test/wxt/`，通过 `wxt/testing/fake-browser` 覆盖 config storage、auth restore、manual sync message dispatch、`manual_sync_no_included_library` CTA 与 background status message。
- `apps/extension-web/playwright.config.ts` 与 `apps/extension-web/e2e/` 使用 Playwright bundled Chromium persistent context 加载真实 `.output/chrome-mv3`，解析 MV3 service worker URL 得到 extension id，并覆盖 popup unauthenticated state、options save 与 background `amagi.sync.status` 响应。
- `just test` 仍只代表常规 Rust/TS unit/integration 主入口；E2E 通过 `just test-e2e-dashboard`、`just test-e2e-extension-chrome` 或聚合的 `just test-e2e` 显式运行。

### T14 补齐 Dashboard / Extension 基础测试集合

补充约束：

- 在 T13 harness 基础上补测试矩阵，而不是推进新产品功能。
- Dashboard 需要补单元/组件级基础测试与 Playwright E2E 分支测试，覆盖 auth panel、API error states、profile/rule/target 操作、Create Demo Library 成功与失败、browser harness detection 分支。
- Extension 需要补 WXT fake-browser 测试、amagi-webext adapter 测试与 Chrome MV3 E2E 分支，覆盖 popup/options/background lifecycle、manual sync preview/apply success path、typed errors、capability fallback、storage 和 bookmarks apply 行为。
- 本轮可以为了测试可用性做小规模 testability seam，但不得引入 mock-only 产品行为。

### T15 补齐 bookmark CRUD API、Rovo OpenAPI 与共享 UI 包基础

补充约束：

- 暂不接入加密 vault / WebAuthn；本轮先让普通书签管理不再依赖 demo action。
- Rust 侧补齐 normal library bookmark node 的增删改查、move、restore、recursive delete 安全语义、revision / library head 推进与 RLS ownership 校验。
- OpenAPI 文档通过 Rovo 生成；handler doc comment、response schema、security metadata 与实际 route 保持同步，并在测试中验证文档可生成。
- 新增 `packages/amagi-app-core` 或等价共享 app 包，基于 shadcn + Tailwind CSS 与 `injection-js` 非 reflect-metadata 模式提供正式 bookmark tree/editor、route/runtime 与宿主抽象；Dashboard Web 与 extension Web 都从该包接入，不再复制 demo UI。
- UI 必须响应式适配 PC、mobile 与浏览器面板宽度；extension 侧不得假设固定 popup 宽度。

### T16 接入 Dashboard / Extension 正式书签管理体验

补充约束：

- Dashboard Web 提供 normal library / folder / bookmark / separator 的浏览、创建、编辑、移动、删除、恢复入口。
- Extension Web 在 popup/options/side panel 容器中复用共享 UI；popup 是紧凑 SPA，应能完成云端书签 CRUD、搜索、sync/import/export 入口与主要状态管理；options 不再作为普通功能唯一入口。
- API client / DTO 不应继续散落在 app 内；可复用请求、错误与 view model 应下沉到共享 package。

### T17 实现指定子树手动同步模式

补充约束：

- 支持从 Firefox / Chrome 原生书签树选择源子树与目标位置，执行覆盖导入、覆盖导出、合并导入、合并导出。
- Iter17 MVP 已落地：`packages/amagi-app-core/src/infra/manual-sync` 提供 neutral transfer tree、Netscape HTML parse/serialize、selector/exclusion/dedupe helper；`packages/amagi-app-core/src/infra/webext` 提供 Chrome / Firefox root/folder discovery、selected subtree load、browser target preview/apply；`apps/extension-web` options 接入两方向 native transfer UI。
- 常见用例必须覆盖：
  - Firefox “书签工具栏” -> amagi 指定位置 -> Chrome “书签工具栏”
  - Firefox “书签工具栏” -> amagi 指定位置 -> Firefox “移动设备上的书签”
  - Chrome “书签工具栏” -> amagi 指定位置，并排除 `work` folder 及其子树
- 同层级书签去重仅作为 extension 原生树同步能力承诺；Dashboard 不伪造浏览器原生树能力。
- 操作必须显式 preview，再由用户确认 apply；不默认静默后台同步。

### T18 收敛前端 UX、SPA 架构与扩展 popup 主操作面

补充约束：

- 本轮优先修复 `just dev` 暴露的 UI/UX 与前端架构债务，不继续扩张 vault 或后台自动同步。
- Dashboard Web、Extension popup、Extension options/side panel 统一进入 React 19+ SPA 架构：TanStack Router / Query / DB / Form / Table、Jotai、RxJS、shadcn/ui、Tailwind CSS。
- UI 视觉基线来自项目 shadcn preset：`pnpm dlx shadcn@latest apply --preset bJMSkfGi`。AI 设计稿只作为信息架构与流程参考，不作为颜色、组件或 theme authority。
- `packages/amagi-app-core` 或新的共享 frontend layer 必须提供正式 app shell、navigation、layout primitives、CRUD surface、tree/list/table、forms、dialogs、alerts、toasts、menus、command/search、TanStack Router route/runtime 适配层，以及基于 injector 的宿主绑定点。
- extension popup 不再是 lite 入口；它是完整 amagi extension 的紧凑主操作面。受布局影响的次级流程可 hand off 到 options/side panel，但必须保留 route/context。
- 移除或隔离裸浏览器原生样式、inline style 草稿和 feature component 内手写 API/effect 数据编排。
- 验收必须包含视觉/交互验证：Dashboard 宽屏、mobile 窄屏、extension popup、extension options/side panel。

### T19 收敛未登录 UX、Client Settings 与前端 auth service

补充约束：

- 未配置、server meta 不可达、或没有当前已认证 source 时，Dashboard 与 Extension 只能展示 `Welcome` 与 `Client Settings`；受保护业务入口不得出现在导航里。
- `Welcome` 负责状态引导：缺配置或 server meta 失败时引导到 Client Settings；meta 成功但未登录时展示已启用登录源；已登录后进入核心工作区。
- `Client Settings` 负责当前客户端持久配置：API endpoint、连接检查、启用登录源、当前登录态、登录/退出与日志级别。
- `Client Settings` 必须实现基本配置与高级设置折叠面板；窄屏与 extension popup 必须压缩说明文字和长列表，而不是只做 grid 重排。
- 当前登录态切换器和登录源多选仅在 server meta 连接成功后可用；无当前选中登录态时必须显示明确空状态。
- API server 提供 public `GET /api/client/meta`，列出前端安全的 OIDC source、login path 与 config projection path，不需要 bearer，也不得泄漏 secret。
- API base URL、server meta、登录源、登录态与日志级别必须通过 service/controller + Jotai store/atoms 或等价 adapter 管理，不得散落在 React 页面局部 state。
- 登录状态判断必须走 SecurityDept registry-backed `AmagiAuthService` 语义；前端组件不得自行检查 `access_token` / `tokens.accessToken`。
- Auth service 不允许继续在 amagi 中重造 multi-client registry；SecurityDept registry 是 session/header/authenticated truth，AmagiAuthService 只投影 amagi client settings 与 UI 状态。
- `devBearerToken` 及同类手填 bearer fallback 从产品 UI 与持久配置中移除；调试用 mock 只能以正式 auth service 同形状注入。

### T19.5 精修 AppCore Welcome / Client Settings UX

补充约束：

- 本任务是 T19 的 UX completion，不扩展 bookmark/sync/vault 新业务。
- `packages/amagi-app-core` 的 app shell 过滤受保护导航时必须同时满足“有当前选中 source”和“该 source 已认证并能提供 authorization header”；不能只看 selected source 或 enabled source。
- `Welcome` 必须实现三段条件矩阵：已登录进入核心工作区；未配置或 meta 不可达时主引导到 Client Settings；meta 成功但未登录时主引导到登录源，Client Settings 降级为 “Need more settings?”。
- `Client Settings` 必须按服务端 API 设置、登录态管理、登录源管理、开发者设置四个区块组织；基本配置和高级设置是折叠面板，窄屏默认压缩。
- 验收必须覆盖 Dashboard 宽屏、Dashboard 窄屏、extension popup、extension options/side panel 的导航隐藏、折叠状态、登录源/登录态禁用状态和空状态。

### T20 实现 bookmark HTML import/export 与 Safari 降级桥接

补充约束：

- Dashboard 与 extension 都支持从 Netscape bookmark HTML 手动导入到 amagi 指定位置，也支持从 amagi 指定位置导出 HTML。
- HTML import 使用 `preview -> apply` 两阶段，preview 持久化到 `html_import_previews`，apply 必须校验 owner/library/head clock/expiry/confirm；HTML import/export 支持排除指定子树，用于外部备份/恢复。
- Safari 首阶段通过 HTML import/export 形成变通的双向同步；不承诺 Safari 原生书签树完整读写。

### T21 实现 vault library + unlock session + WebAuthn

---

## 13. 交付判断标准

一项功能可以视为"完成"，至少满足：

- 与对应 docs 一致
- 有最小测试或验证路径
- 错误路径可解释
- 不破坏云端真源模型
- 不破坏 vault 分层模型
- 不引入 undocumented behavior

---

## 13. 最终提醒

amagi 的真正难点不是普通 CRUD，而是：

- versioned tree
- policy-driven projection
- preview/apply sync
- mapping repair
- vault visibility boundary
- platform capability variance

因此实现时应优先保证这些基线成立，而不是优先堆叠表面功能。

---

## 14. 与其他文档关系

- 总览：`000-OVERVIEW.md`
- 架构：`001-ARCHITECTURE.md`
- 同步：`005-SYNC.md`
- 浏览器适配：`006-BROWSER-ADAPTERS.md`
- 安全：`008-SECURITY.md`

---

[English](../en/009-REPOSITORY-AND-DELIVERY.md) | [中文](009-REPOSITORY-AND-DELIVERY.md)
