# 001-ARCHITECTURE

## 1. 本文档目的

本文档定义 amagi 的总体架构、组件边界、运行时职责与数据流。
领域对象请看 `002-DOMAIN-MODEL.md`。
数据库落地请看 `003-DATABASE.md`。
同步协议细节请看 `005-SYNC.md`。

---

## 2. 架构总览

amagi 推荐从单体应用起步，但逻辑上应提前按模块边界组织：

- auth
- bookmark domain
- policy
- sync
- vault
- search/archive
- adapters-facing API
- dashboard-facing API

逻辑结构如下：

1. Dashboard Web UI
2. Browser Extensions / Adapters
3. API Server
4. PostgreSQL
5. Optional workers / object storage / redis

---

## 3. 逻辑组件

### 3.1 Dashboard Web UI

职责：

- 用户登录
- Welcome / Client Settings 公共入口
- library/tree/list 管理
- 搜索与标签操作
- 设备与浏览器客户端管理
- sync profile / rules 管理
- sync preview / conflict center
- vault 解锁入口与状态显示
- 审计与设置页面

详见 `007-WEB-UI.md`。

### 3.2 Browser Extensions / Adapters

职责：

- 读取本地书签树
- 扫描变更或订阅变更
- 执行本地 apply
- 维护服务端会话
- 发起 preview / apply 流程
- 呈现完整 extension 紧凑 SPA；未配置或未登录时只呈现 Welcome / Client Settings 公共入口

详见 `006-BROWSER-ADAPTERS.md` 与 `005-SYNC.md`。

### 3.3 API Server

职责：

- 用户认证
- library/tree CRUD
- revision 生成
- policy 评估
- sync feed / push / ack / preview / apply
- conflict 计算
- vault unlock session 发放
- 审计记录

### 3.4 PostgreSQL

职责：

- 主数据存储
- revision/outbox/sync cursor
- policy/rules
- devices/browser clients
- vault unlock session
- 审计数据
- 搜索索引基础字段

### 3.5 Workers

职责：

- 抓取页面标题与 favicon
- 页面归档
- 元数据补全
- 低优先级索引更新
- 过期 unlock session 清理
- 异步事件清理与压缩

---

## 4. 推荐运行形态

### 4.1 首阶段：单体应用

推荐单个 Rust 服务进程，按模块拆 crate 或 internal modules。
好处：

- 便于快速落地
- 避免过早分布式化
- 简化事务与一致性
- 降低 agent 实现复杂度

### 4.2 后续：逻辑拆分

当负载或协作规模变大时可拆分为：

- `amagi-api`
- `amagi-worker`
- `amagi-web`
- `amagi-extension-core`

但在模型层面不应改变本文档的边界定义。

---

## 5. 关键边界

### 5.1 Domain 与 Adapter 边界

核心领域模型不应依赖具体浏览器 API。
浏览器只通过 adapter 暴露能力，如：

- load local tree
- apply ops
- scan local changes
- describe capabilities

### 5.2 Domain 与 UI 边界

UI 只消费 API，不应拥有隐藏的核心同步逻辑。
同步规则判定和 projection 计算应在服务端和共享 sync core 中完成。

### 5.3 Vault 与 Normal Library 边界

vault 不是普通库上的附加 UI 状态，而是单独的访问层级与同步层级。
它必须在 API、policy、search、sync 上都被单独处理。

### 5.4 Sync 与 CRUD 边界

普通 CRUD 不是同步协议。
同步需要 revision、cursor、preview、apply、conflict、ack 等独立流程。

---

## 6. 高层数据流

### 6.1 Dashboard 修改收藏

1. 用户在 Dashboard 修改节点
2. API 写入 `bookmark_nodes` 等表
3. 生成 revision
4. 更新 library head
5. 相关 target 下次 pull 时收到 delta

### 6.2 Browser 扫描本地变更

1. adapter 读取本地树与本地状态
2. 计算本地 mutation set
3. 调用 preview
4. 服务端评估 rules、合并策略、冲突
5. 用户确认 apply
6. 服务端接收 push 并生成 revision
7. 返回要应用到本地的 delta
8. adapter 执行本地 apply
9. adapter ack cursor

### 6.3 Vault 解锁

1. 用户访问 vault
2. 当前 base session 不满足要求
3. 触发 step-up auth / WebAuthn
4. 成功后生成 unlock session
5. 仅在 unlock session 有效期间允许读取 vault 内容

---

## 7. 组件细分建议

### 7.1 auth 模块

负责：

- OIDC / token-set 集成边界
- base session
- step-up auth
- WebAuthn registration/assertion
- vault unlock session

amagi 不在本仓库内自研 OIDC protocol client。OIDC authorization-code / PKCE、callback exchange、refresh、userinfo、pending OAuth state 等基础设施采用 SecurityDept crates；Rust 侧推荐入口是 `securitydept-core`，打开 `token-set-context` 与 backend-oidc 所需 feature，并通过其 re-export 使用 `securitydept-token-set-context::backend_oidc_mode` 产品面。

Dashboard、extension popup、side panel、background sync API 共享的主认证基线应围绕 SecurityDept `token-set-context` 的 `backend-oidc` mode 组合。cookie session 后续可以作为 Dashboard 同域 UX 的可选补充，但不能成为浏览器插件认证或 sync API 的隐含前提。

auth 配置必须区分 OIDC client / token-set 与 OAuth resource server / access-token substrate，并支持 map-like 多 OIDC 来源。每个 source 应直接对齐 SecurityDept 的 `oidc`、`backend_oidc`、`frontend_oidc` 与 `access_token_substrate` typed config，而不是在 amagi 内再拆一层本地 `provider / oidc_client / *_override` 适配面。

前端 auth 边界同样不得自研 multi-client / source / session runtime。Dashboard、extension popup、options、side panel 与 background 共享的客户端认证事实源是不可变 `AmagiAuthService` 领域服务；它内部持有 SecurityDept token-set registry、相关 SecurityDept service 与宿主 environment，只在外层投影 amagi 的客户端设置、server meta、启用 source 与当前选中 source。SecurityDept registry 负责 client registration、readiness、callback resume、session truth、authorization header 与 authenticated 判断；amagi 不再维护与其平行的 `handles` / `sessions` / `currentAuthSelection` runtime。

amagi auth 模块仍然拥有应用侧职责：`/api/auth/token-set/oidc/source/{source}/start` facade route wiring、token-set state 接收与存储策略、extension/browser client session binding、OIDC account binding、auth user / domain user lookup、vault unlock session、domain authorization 与 audit event writing。SecurityDept token-set authenticated principal 不自动等于 vault access。

协议绑定的认证 endpoint 不使用 `/api/v1` 前缀。OIDC、token-set、WebAuthn / authenticator 等路径主要由 RFC / 安全流程约束；bookmark、library、sync profile、sync preview/apply 等业务资源接口继续使用 `/api/v1`。

详见 `008-SECURITY.md`。

### 7.2 bookmark domain 模块

负责：

- library / node / tree
- title/url/meta
- tag
- move/delete/restore
- node validation

详见 `002-DOMAIN-MODEL.md`。

### 7.3 policy 模块

负责：

- sync profile
- include/exclude/readonly 规则
- target 匹配
- vault 可见性
- search 可见性

详见 `002-DOMAIN-MODEL.md` 与 `005-SYNC.md`。

### 7.4 sync 模块

负责：

- revision
- delta feed
- cursor
- preview
- apply
- conflict
- ack

详见 `005-SYNC.md`。

### 7.5 archive/search 模块

负责：

- URL normalize
- metadata enrich
- search index prepare
- archive asset handling

首阶段只需最小实现。

---

## 8. 重要架构决策

### 8.1 云端为真源

原因：

- 支持手动同步
- 支持按目标裁剪
- 支持冲突可追踪
- 支持 vault 不下发
- 支持统一审计

### 8.2 事件化 revision + cursor

原因：

- 易于增量同步
- 易于调试
- 易于重放
- 适合扩展多客户端场景

### 8.3 platform capability first

原因：

- 平台差异真实存在
- 统一抽象只能建立在最低公共能力之上
- Safari 必须被特判，而不是硬凑一致

### 8.4 单体优先

原因：

- 当前问题复杂度在同步与模型，而不在服务拆分
- 过早微服务化会拖慢实现与测试

---

## 9. 外部依赖建议

### 后端

- Rust
- Axum
- SeaORM + SeaQuery
- PostgreSQL
- OpenID Connect
  - 使用 [securitydept-core](https://github.com/ethaxon/securitydept) 作为 Rust 入口
  - OIDC / token-set 基线采用 SecurityDept `token-set-context` 的 `backend-oidc` mode
  - 不在 amagi route handler 内复制 authorization-code / PKCE / callback / refresh / userinfo flow
- WebAuthn
- OpenDAL
- Snafu 不要使用 thiserror 和 anyhow
- 可选 Redis，初期尽量使用 in-memory 实现

### 前端

- Vite（rolldown）
- React 19+，优先使用 Suspense / concurrent-friendly 数据边界，不用大量 `useEffect` 模拟数据获取与应用状态同步
- TanStack Router / Query / Form / Table / DB / Virtual（有 TanStack 家族可以使用的尽量使用 TanStack 方案）
- Jotai，用于跨组件局部共享 UI 状态与复杂客户端状态；服务端数据缓存不放入 Jotai
- RxJS，作为前端领域服务的核心状态、事件与副作用 substrate；settings/endpoints/auth 等共享服务优先用 resource stream、trigger stream 和 effect stream 建模。简单的一次性服务端请求仍可停留在 Query/client 层，不必把所有请求都包装成独立 Rx runtime
- shadcn/ui，默认通过 `pnpm dlx shadcn@latest apply --preset bJMSkfGi` 应用项目 preset
- Tailwind CSS
- pnpm 不要使用 npm
- biomejs
- API base URL、server meta、启用登录源、当前登录源、登录态、主题/日志级别等客户端共享状态由领域服务自己持有；host composition root 只负责组合 provider bundle、环境 adapter 与可选 initializer dispatch 路径，不拥有这些状态的 bootstrap 状态机，也不应该把 render 挂在 “初始化完成” 这一前置条件上
- 具有 restore/start 语义的前端领域必须由领域自己暴露 provider bundle，例如 `provideSettings()` 这类组合：bundle 内注册 service provider，并从宿主注入的 `StorageService` 一类 capability service 读取默认初始 seed。宿主持久化差异应先收敛到 `StorageService`，再由 settings/auth 领域消费，而不是把 `localStorage`、`sessionStorage`、`browser.storage` 细节散落进每个 provider wiring。initializer 只负责显式覆盖默认 seed 来源，不承担领域流程本身；`runAppInitializers()` 在过渡期仍可保留，但不应继续被建模为必须等待完成的特权 bootstrap 阶段
- host / shell 不应再制造一个全局 bootstrap ready 边界；bridge 是否带初值、是否进入 Suspense，必须由具体输出流的资源语义决定。`ready` 是 output-local 语义，例如 settings 可以按首个 `settings$` 值定义 ready，而依赖 `isAuthenticated$` 的 auth 下游必须按该输出定义 ready；Suspense 只应放在真正需要等待那个具体首值的 route subtree，不能把整个 AppCore shell 包进一个统一等待边界
- 领域服务统一收敛到 `DestroyRef` / `destroyRef$` 生命周期模式：内部订阅通过 `takeUntil(destroyRef$)` 清理，host/injector 只负责触发 destroy，不继续扩散手工 unsubscribe/dispose 编排
- 领域服务通过 `injection-js` 注入依赖，服务内部使用 `x = inject(TOKEN)` 获取依赖；React 不是业务逻辑容器，不额外堆叠同义 `XxxProvider` / `useXxxContext` 传递路径
- `AmagiAuthService` 是前端 auth 的标准领域服务：不可变对象，内部持有 SecurityDept registry/service/environment，并以 RxJS resource/decision/effect streams 作为核心 runtime。Jotai atoms 与 `atomWithObservable` bridge 只负责把这些只读流桥接给 React；复杂 auth events、callback resume、background restore 与 selected-source decision 都属于这套 Rx runtime，而不是 host 或组件层的副作用拼装
- 路由权限控制默认使用 TanStack Router 的 loader / beforeLoad / route wrapper；未配置或未登录时，Dashboard 与 Extension 只显示 `Welcome` 与 `Client Settings`
- 认证状态必须来自 `AmagiAuthService` 暴露的 SecurityDept registry-backed atom / service 方法；应用组件不得自行检查 `access_token` / `tokens.accessToken`
- `devBearerToken` 和同类手填 bearer fallback 不属于正式产品路径；如需调试，只能通过与正式 auth service 同形状的 development/mock service 注入

### 扩展

- TypeScript
- shared sync core
- WXT extension shell
- shared WebExtension adapter
- platform capability detection

---

## 10. 可观测性与审计

系统至少应记录：

- 用户登录与 step-up
- vault 解锁与失效
- node 变更
- sync preview / apply
- conflict 产生与解决
- target 注册与 last seen

日志与审计不可混为一谈：

- 日志偏工程运维
- 审计偏用户行为与系统状态

---

## 11. 失败处理原则

### 11.1 本地 apply 失败

不得直接覆盖或放弃。
应保留：

- 本地错误信息
- 未应用操作
- 当前 cursor
- 可重试状态

### 11.2 push 合并失败

应返回 conflict 描述，而不是静默吞掉。

### 11.3 vault 解锁失败

不得退化成普通读取。
必须严格拒绝。

---

## 12. 下一步阅读

继续阅读：

- `002-DOMAIN-MODEL.md`
- `003-DATABASE.md`
- `005-SYNC.md`

---

[English](../en/001-ARCHITECTURE.md) | [中文](001-ARCHITECTURE.md)
