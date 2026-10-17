# 007-WEB-UI

## 1. 本文档目的

本文档定义 amagi Dashboard Web 与 Extension Web 的信息架构、关键页面、前端数据流、UI 组件标准与推荐目录结构。

`just dev` 初步体验已经暴露出当前前端仍停留在工程草稿状态：组件大量裸写浏览器原生样式，功能堆在单屏，缺乏菜单/路由/层级组织，extension popup 只是轻量入口而不是完整扩展应用，前端代码也用大量局部状态手动模拟数据同步。后续前端主线必须先偿还这部分架构与 UX 债务，再继续扩张功能。

当前前端基线调整为：

- Vite + `@solidjs/vite-plugin`
- SolidJS 2.0（`solid-js` + `@solidjs/web`），利用原生 async reactive graph 与 `<Loading>` / `<Errored>` 数据边界
- DaisyUI v5 + Tailwind CSS v4 作为默认组件与样式系统（配 `@lucide/solid` 图标与 `solid-sonner` 通知）
- TanStack Router（`@tanstack/solid-router`）用于 Dashboard Web 与 Extension Web SPA 路由
- TanStack Query（`@tanstack/solid-query`）用于服务端数据获取、缓存、失效与同步
- TanStack Form（基于 `@tanstack/form-core` + `@tanstack/solid-store` 的 Solid 2.0 薄绑定，待 `@tanstack/solid-form` 发布 v2 后平滑对齐）用于表单填写、校验与提交状态
- TanStack Store（`@tanstack/solid-store`）与 Solid 信号用于跨组件局部共享 UI 状态或复杂客户端状态
- 表格/列表在需要复杂列模型时采用 TanStack Table（`@tanstack/table-core` / Solid 2 适配），不手写重复表格状态机
- RxJS 用于复杂异步事件流，例如扩展消息通道事件、browser capability state 与 sync progress stream
- Effect Layer 用于构造不可变领域服务；Solid 只通过细粒度响应式读桥接消费服务暴露的 streams、queries、forms 与命令

不再接受把正式用户路径实现成裸无样式 `<button>` / `<select>` / inline style / demo form 的草稿 UI。交互控件应统一使用 DaisyUI 语义类与 Tailwind layout/spacing 节奏。

视觉 tokens、组件形态和交互基线以 DaisyUI 主题系统、Tailwind theme 与实际代码为准。Google Stitch / Figma 草图只用于探索信息架构、页面层级和状态覆盖，不作为最终视觉权威。

当前开发期调用约定：

- Dashboard Web 与 Extension Web 都通过 `Client Settings` 管理本客户端持久配置，例如 API base URL、启用的登录源、当前登录源与日志级别
- API server 提供 public `GET /api/client/meta`，供前端发现当前服务端允许暴露给客户端的 OIDC 登录源与固定登录/config projection path
- 默认本地开发组合是 `http://localhost:4174` 或 `http://127.0.0.1:4174` -> API server `http://127.0.0.1:7800`
- API server 提供受限 CORS baseline 允许这两个 Dashboard dev origin 发起带 `Authorization` / `X-Amagi-Oidc-Source` 的请求

架构见 `000-OVERVIEW.md`。
API 见 `004-API.md`。

---

## 2. 设计目标

Dashboard 不是简单列表页，而是：

- 收藏控制面板
- 同步规则管理中心
- 设备与客户端观察点
- vault 解锁入口
- 冲突处理入口

因此 UI 设计应服务于以下目标：

- 快速浏览与编辑 library/tree
- 清晰理解 sync projection
- 显示同步风险与冲突
- 清晰区分 normal 与 vault
- 支持大树与大列表

---

## 3. 信息架构建议

顶层导航包含：

- Welcome
- Libraries
- Search
- Devices
- Sync
- Vault
- Conflicts
- Client Settings

Dashboard Web 与 Extension Web 应共享同一套功能信息架构，只按容器宽度和浏览器能力调整主次层级。Dashboard 是宽屏控制台；extension popup 是紧凑 SPA；side panel / options 是同一应用 shell 的更宽或更偏配置的呈现方式。不要把核心书签 CRUD、搜索、sync preview/apply、HTML import/export 只放在 options 页面，popup 不能长期只是 lite 入口。

路由和导航必须受客户端配置与登录状态约束：

- 未配置 API base URL，或无法从服务端取得 `GET /api/client/meta` 时，只显示 `Welcome` 与 `Client Settings`。
- 已取得 server meta 但没有当前已认证 source 时，只显示 `Welcome` 与 `Client Settings`；不得展示 Libraries / Search / Sync / Transfers / Native 等受保护功能入口。
- “已登录”不是 `selectedAuthSource` 非空，也不是某个 token 字段存在；它必须由 `AmagiAuthService` 基于 SecurityDept registry/service 派生的当前选中 source authenticated predicate 与有效 authorization header 表达。
- 已登录后，Dashboard 默认进入 Libraries，Extension popup 默认进入 Sync / Export 主操作面。
- 受保护 route 的 loader / beforeLoad / route wrapper 必须统一消费 `AmagiAuthService`。如果 SecurityDept 已提供对应 TanStack Router guard，优先使用 SecurityDept guard；覆盖不到的非组件上下文直接从宿主的 `AppServices` 取服务，未通过时回到 Welcome。

应用 shell 至少需要：

- 顶层 navigation 或 compact menu
- route-aware page title / breadcrumbs
- 当前 library / folder 上下文
- primary action 区
- loading / empty / error / stale data 状态
- destructive operation confirmation
- keyboard-friendly command / search 入口

---

## 4. 关键页面

### 4.0 Welcome 页面

Welcome 是状态引导页，不是 marketing landing page。

行为：

- 已登录时自动重定向或清晰引导到核心功能。Dashboard 进入 Libraries；Extension 进入 Sync / Export 主操作面。
- 未配置客户端基本配置，或无法从 API server 获取 `GET /api/client/meta` 时，显示 `Client Settings` 主按钮和简短说明。
- 已配置且 meta 成功、但没有当前已认证 source 时，展示当前已启用登录源的登录按钮；登录源列表来自 server meta 与客户端启用设置。
- 如果 source 已启用但未登录，按钮应是外部登录引导；如果 source 已登录但不是当前 source，按钮应明确表达切换当前登录态。
- `Client Settings` 在未登录但 meta 成功时仍可达，但作为低突出度 “Need more settings?” 入口；不能与主登录 CTA 同突出度竞争。

### 4.1 Libraries 页面

主工作区。

推荐布局：

- 左侧：library tree
- 中间：当前 folder 内容列表 / 卡片
- 右侧：详情 inspector
- 顶部：全局搜索、quick actions

支持操作：

- 新建 folder/bookmark
- 拖拽移动
- 批量标签
- 删除/恢复
- 标星
- 打开详情

### 4.2 Search 页面

支持：

- 关键字搜索
- tag 过滤
- starred 过滤
- library 范围过滤
- 是否包含 vault（需 unlock）

### 4.3 Devices 页面

显示：

- devices
- browser clients
- platform/browser family
- last seen
- trust level
- bound profiles

### 4.4 Sync 页面

显示：

- sync profiles
- target selectors
- include/exclude/readonly rules
- preview history
- last sync status

配置页管理 profile、target 和规则，API 错误应显示 code 和 message。创建普通库必须由用户发起，不能由同步预览隐式触发。

共享 UI 约束：

- `packages/amagi-app-core` 前端共享 app 层基于 SolidJS 2.0 + DaisyUI + Tailwind CSS 与 Effect Layer，不再用 Dashboard / Extension 内 demo form 或无样式原生控件拼装书签管理体验。
- 当前共享包基础必须演进为可复用的 bookmark tree、node editor、create actions、move target picker、delete/restore 操作入口、HTML import/export panel、native transfer panel、command/search entry、responsive layout primitive，以及 loading / empty / error / populated / stale 状态。
- HTML import/export panel 由容器传入 typed callbacks；共享 UI 负责文件读取、模式选择、target/root selector、exclude paths/titles、preview summary、apply confirmation 与 export download，不直接拥有 auth、API base URL 或业务 client。
- Extension popup 是完整 amagi extension SPA 的紧凑形态，应承载云端 bookmark CRUD、搜索、sync preview/apply、HTML import/export、native browser tree transfer 的主要入口；由于宽度受限，popup 可以用 navigation menu、tabs、drill-down、command palette 与 bottom actions 重排层级，但不能把核心功能长期转移到 options 才能操作。
- Extension options / side panel 复用同一套 routes、feature components 与数据层。Options 主要承载连接设置、权限、调试、长表单和高级配置；side panel 提供更适合持续管理的宽布局。只有浏览器能力或文件选择限制明确要求时，某个动作才可以在 options 中作为唯一入口。
- Dashboard 使用浏览器 history；popup、options 和 side panel 使用同一路由树、各自的 memory history 和服务容器。宿主传入存储、认证入口、业务 client factory 及手动同步能力；不支持手动同步时显式传 `null`。
- 宿主获得类型化的 `AppServices` 后挂载共享路由与 Solid shell；这不等待存储恢复、网络探测或登录判定。需要这些结果的页面只等待对应的领域输出。
- UI 必须响应式适配：
  - PC Dashboard 宽屏
  - mobile Web / PWA 窄屏
  - browser extension popup
  - browser extension side panel / options page
- 共享 app 包不直接拥有 auth 或 API base URL；Dashboard Web / Extension Web 只在 composition root 通过 Effect Layer 绑定 API client、authorization header、feature flags、navigation/history 与宿主 capability adapter。
- DaisyUI 主题配置、Tailwind tokens 与共享布局/原语应放在 `packages/amagi-app-core`，避免 Dashboard 与 Extension 各自 fork 一套按钮、表格、树节点样式。
- feature components 不应长期持有 API fetch、auth header 拼装、URL 拼接、browser API mock 或多层 effect 数据编排；这些逻辑应下沉到 route loaders、TanStack Query、client packages、TanStack Store 或 RxJS stream 边界。
- shell 级不应再人为引入一个“全局 bootstrap ready”来挂住整个应用；是否通过 `<Loading>` 挂起还是保留初值，必须由具体输出的资源语义决定。当前 `settings$` 通过 `useObservable` 表达“首个真实 settings 值”这一 ready，而 session 行状态等读桥接则保留有意义的 initial value；路由等待必须绑定具体输出，而不是绑定一个假的全局初始化阶段。

### 4.5 Vault 页面

显示：

- vault libraries
- 当前 unlock 状态
- unlock TTL
- lock / unlock 动作
- 可选最近审计

### 4.6 Conflicts 页面

显示：

- open conflicts
- conflict type
- affected nodes
- server/local summary
- resolve actions

### 4.7 Client Settings 页面

显示：

- 客户端本地系统配置；这些配置只存储在当前客户端持久存储中
- 基本配置折叠面板：API endpoint draft input、Save、Reset、Check connection、连接状态与说明
- 登录态管理区块：当前登录源类型、登录状态、用户信息、source/session 切换、login、logout
- 登录源管理区块：从 server meta 获取 OIDC source 列表，用户选择启用一个或多个；至少保留一个启用 source；取消某 source 时清除该 source 本地登录态
- 高级设置折叠面板：日志级别选择器

Client Settings 不承载业务 CRUD。它解决“这个客户端连接哪个服务端、启用哪些登录源、当前用哪个登录态、调试日志级别是什么”。

Client Settings 的结构必须与以下语义一致：

- 基本配置是可折叠面板，默认在窄屏 / extension popup 中收起非关键说明，只保留当前状态摘要与主要动作。
- 服务端 API 设置区块包含 endpoint 输入框、保存按钮、重置按钮、解释文案、连接状态指示和连接检查按钮。输入只修改本地 draft；只有 Save 会提交到客户端持久配置并触发一次连接性检查；Reset 回到上一次保存值。
- 登录态管理区块必须先显示当前登录态。无当前选中登录态时显示 “No current selected session.” 或等价英文文案；有当前登录态时展示 source 类型、session status、用户/subject 信息和错误消息。
- 当前登录态切换器仅在 server meta 连接成功后可用，否则 disabled。它应列出当前所有已启用登录源及其登录/未登录状态；已登录项提供切换为当前 source 与退出按钮，未登录项提供前往登录按钮。
- 登录源管理区块仅在 server meta 连接成功后可用，否则 disabled。多选列表来自 server meta；至少启用一个 source；取消某 source 时清除该 source 的本地登录态。
- 高级设置是可折叠面板，初期只包含开发者设置中的日志级别选择器，并说明 debug/trace 会增加控制台诊断输出。
- Dashboard、extension popup、extension side panel、extension options 必须共享同一 Client Settings 语义，只按容器宽度调整密度和面板默认展开状态。

---

## 5. 状态管理策略

### 5.0 客户端服务容器与 auth 状态

服务端 API 源、server meta、启用登录源、当前登录源、登录态、主题/日志级别等跨组件状态不得绑定在页面局部变量里。它们应由领域服务自己持有，并以 RxJS trigger/resource/effect streams 作为核心响应式状态管线。host composition root 只负责组合不可变领域服务与环境 adapter；Solid 组件通过 `useObservable` 等细粒度响应式读桥接消费这些服务输出（返回 Solid `Accessor<T>`），不承载业务状态机、resource-local ready 判定或 host capability 编排。

`AmagiAuthService` 是前端 auth 的标准领域服务：

- 使用 Effect `Context.Service` 标识依赖，在 `Layer.effect` 中通过 `yield*` 取得依赖，再显式传给领域服务的构造函数；不要在服务方法中查找容器，也不要为每个服务单独创建 UI Provider。
- 服务内部持有 SecurityDept token-set registry、相关 SecurityDept service、host environment、persistence adapter、callback/location/history/fetch/storage 等必要能力，并通过 RxJS streams 统一建模 settings seeds、session decisions、authorization header 和 side effects。
- SecurityDept registry 是 multi-client/source/session truth；amagi 不再维护平行 `handles`、`sessions`、`currentAuthSelection` 或自建认证会话管理器。
- 领域服务暴露纯粹的 RxJS streams（例如 `enabledClients$`、`selectedClient$`、`usableAuthorizationHeader$`、`isAuthenticated$`），由薄的 Solid 读桥接（如 `useAppCoreEnabledAuthClients`、`useAppCoreSelectedAuthClient`、`useAppCoreIsAuthenticated`）转成响应式 `Accessor<T>`。bridge 是否带初值、是否触发 `<Loading>`，都必须服从对应输出流的资源语义，而不是套用统一模板。
- `ready` 必须绑定具体输出流定义，而不是当成所有领域共用的一段生命周期。对于 settings，下游若等待首个 `settings$` 值即可视为 ready；对于 auth，下游如果真正依赖的是 `isAuthenticated$`，就应按该输出定义 ready。
- 复杂 auth event、SecurityDept auth event stream、background/session restore、callback resume、浏览器扩展消息等直接属于服务内部的 RxJS 事件管线；领域 Layer 只负责把外部 options 转成初始 seed 输入，普通局部 UI 交互保持在组件信号或 `@tanstack/solid-store` 中。
- 领域服务内部订阅统一通过 `DestroyRef` / `destroyRef$` 清理；Solid 读桥接通过 `onCleanup` 自动退订，不额外承担服务生命周期管理。
- TanStack Router guard、TanStack Query query client、API client factory 等非组件上下文直接从宿主的 `AppServices` 获取 `AmagiAuthService`；不要为它们再建立额外 UI context 传递路径。

要求：

- Dashboard localStorage 与 Extension chrome storage 只是 persistence adapter，不是组件直接读写的状态源。
- 登录状态由 `AmagiAuthService` 从 SecurityDept registry/service 派生的 stream 或 service 方法表达。
- 应用组件不得自行读取 `access_token`、`tokens.accessToken` 或 localStorage token 字段判断是否登录。
- `devBearerToken`、`manualBearerToken`、`fallbackBearerToken` 等手填 bearer 字段不得进入正式 UI 或持久配置。调试需要时只能提供与正式 auth service 同形状的 development/mock service。

### 5.1 服务端状态

服务端状态默认交给 TanStack Query（`@tanstack/solid-query`）。Query-owned state 包括：

- current user
- libraries
- tree data
- search results
- devices/clients
- profiles/rules
- conflicts
- unlock state

禁止用组件内 `createEffect` + `createSignal` 作为主要数据获取与缓存策略。在 Solid Query v6（Solid 2.0 原生 async 模型）中，读取 `query.data` 会在 pending 时挂起 `<Loading>`、在 error 时冒泡到 `<Errored>`；需要页内降级展示错误或局部骨架时，应先检查 `query.isSuccess` 再读取 `query.data`。数据失效、乐观更新、重试、后台刷新和错误状态应由 Query 边界表达。

### 5.2 路由状态

Dashboard Web 与 Extension Web 的 SPA 路由默认使用 TanStack Router（`@tanstack/solid-router`）+ URL。Router-owned state 包括：

- selected library
- selected folder
- search keyword
- filters
- pagination
- active tab

route loaders 可以与 Query preload / `<Loading>` 协作，避免页面初次进入时出现手写 loading waterfall。

### 5.3 表单状态

新增、编辑、移动、import/export、sync profile/rule、连接设置等表单默认使用 TanStack Form（当前基于 `@tanstack/form-core` + `@tanstack/solid-store` 的 Solid 2.0 适配层 `createForm`）。表单层负责：

- field-level validation
- submit lifecycle
- dirty / touched state
- disabled / pending state
- server error mapping

不要把复杂表单拆成分散的 `createSignal` 与 ad-hoc `onInput` 组合。

### 5.4 本地 UI 状态

只保留短期交互状态，例如：

- modal open/close
- drag state
- selected rows
- right panel collapse
- inline form draft

跨组件共享的局部 UI 状态使用 Solid signals / `@tanstack/solid-store`，例如 selected rows、command palette、panel layout、active transfer draft。服务端数据、API response cache 与 bookmark tree source of truth 不放入本地 UI store。

### 5.5 异步事件流

复杂流式或多源事件使用 RxJS，例如：

- extension background / popup / options 扩展消息
- browser capability detection state
- sync progress / pending preview recovery
- debounced command/search input 与取消

普通 CRUD 请求、单次 preview/apply 请求不需要 RxJS，仍走 Query mutation。

---

## 6. 组件分层建议

### 6.1 route layer

负责：

- route params
- loader
- page assembly

### 6.2 feature layer

负责：

- libraries
- search
- sync
- vault
- conflicts

### 6.3 shared ui

负责：

- tree view
- data table
- badges
- forms
- dialogs
- diff viewer

---

## 7. 页面细节建议

### 7.1 Tree View

要求：

- 支持大树虚拟化
- 支持展开/折叠
- 支持图标与状态标记
- 支持 normal/vault 差异样式
- 支持拖拽移动

### 7.2 List/Table View

推荐使用 TanStack Table。

字段可包括：

- title
- url
- tags
- starred
- updated_at
- source library
- visibility/sync markers

### 7.3 Details Inspector

显示：

- title
- url
- normalized url
- description
- tags
- starred
- created/updated time
- revision summary
- sync visibility summary

### 7.4 Diff / Preview Viewer

这是关键组件。至少显示：

- server -> local changes
- local -> server changes
- conflicts
- readonly violations
- affected counts

---

## 8. vault 交互设计

### 8.1 默认隔离

vault 不应像普通 folder 一样混在 normal tree 中。建议在导航层明确区分。

### 8.2 unlock 流程

用户点击 vault library 时：

1. 检查 unlock state
2. 若无效，弹出 unlock dialog
3. 完成 step-up / WebAuthn
4. 获取 unlock session
5. 刷新 vault 内容

### 8.3 unlock 状态显示

应显式显示：

- remaining TTL
- 当前认证方式
- lock action

### 8.4 搜索中的 vault

默认不包含。若用户开启"include vault"，应先检查 unlock。

---

## 9. Sync 管理交互设计

### 9.1 Profile 编辑器

应支持：

- 基本信息
- mode
- direction
- enabled
- target selectors
- ordered rules

### 9.2 Rule 编辑器

至少支持：

- action
- matcher type
- matcher value
- reorder

### 9.3 Preview 页面

必须可读，不只是原始 JSON。应有：

- summary cards
- grouped diff list
- conflict list
- apply button

### 9.4 Conflict Resolution

至少支持：

- keep server
- keep local
- move to conflict folder
- mark resolved manually

---

## 10. UI 风格建议

### 10.0 正式组件标准

正式 UI 必须使用 DaisyUI v5 + Tailwind CSS v4 作为基础。按钮、输入框、选择器、菜单、tabs、dialog、collapse、toast、table、badge、alert、stats 等不能长期停留在浏览器原生无样式默认外观。

要求：

- 在 `packages/amagi-app-core/src/styles/globals.css` 统一启用 Tailwind CSS v4 与 `@plugin "daisyui"`（默认支持 `light` / `dark` 跟随系统主题），配合 Inter 字体与 `@lucide/solid` 图标。
- DaisyUI 语义类与 Tailwind tokens 是主要样式入口，避免 feature component 内大段 inline style。
- 不以 Stitch / Figma 生成稿作为最终配色或组件 authority；生成稿只能作为 IA / flow reference。
- layout 使用明确的 app shell、navigation、content area、inspector、toolbar、responsive breakpoint。
- 功能分组使用 routes、tabs、menus、collapse、dialogs 和 progressive disclosure，不把所有操作堆到一个页面。
- destructive actions 必须有可读的 confirmation 与影响摘要。
- loading、empty、error、unauthenticated、permission denied、capability missing 都必须有明确状态。
- 宽屏、mobile、extension popup、side panel / options 必须有视觉验证路径。

### 10.0.1 DaisyUI 组件与布局原则

Amagi 采用低噪音、工具型控制台视觉基线，靠语义层级、留白和 DaisyUI 组件结构表达状态，而不是靠大面积渐变或强装饰。

实现要求：

- 页面使用单一 app shell 和清晰 content grid；不要在一个 route main 里再嵌套旧 sidebar/main shell，避免三列挤压。
- 卡片使用 DaisyUI `card` + `card-body` / `card-title` / `card-actions` 表达独立信息块或工具面板；不要 card-in-card，不再保留散落的自定义 `.panel` 类。
- 默认留白保持 `gap-4`、`gap-6`、`p-4`、`p-5`、`p-6` 节奏；紧凑模式可以降低密度，但不能牺牲 label、行高、触控目标和 section 间距。
- 多列表单和表格必须有响应式断点、横向 overflow 或分组折叠（例如原生 `<details class="collapse collapse-arrow ...">`）；不能固定四列/六列挤压。
- DaisyUI `btn` 默认高度适合单行 action；多行列表项、导航项和 profile row 应使用 `menu` 或显式 `h-auto` + 稳定 padding。
- 表单必须使用真实 `<label for="...">` / `aria-label` / `<fieldset>` 关系；视觉 label 不能只是相邻 `span`。

### 10.1 normal vs vault

必须有清晰视觉区分：

- vault 用 lock/shield 风格标识
- normal 用普通 folder/bookmark 图标

### 10.2 风险提示

同步与冲突相关操作必须有明确提示，不应弱化。

### 10.3 高密度但不拥挤

面向 power user：

- 列表密度可稍高
- 但分区与状态色必须清晰

---

## 11. 可访问性与键盘操作

至少应支持：

- tree 键盘导航
- table 行选择
- dialog focus trap
- 快捷键打开搜索
- 快捷键新建书签

---

## SolidJS 2.0 与领域服务

- Solid 负责渲染与细粒度响应式交互。类型化依赖在 `infra/app/layers.ts` 的 Layer 中用 `yield*` 取得并显式传给领域构造函数。运行 `just typecheck`；`appDomainLayer` 唯一剩余的输入应为 `AppHost`。守卫与 Solid 共享 `AppServices`，不另建服务容器。
- 遵循 Solid 2.0 响应式契约：不解构组件 `props`，不在组件顶层 untracked 地读取 signal / accessor；通过 `createMemo` 派生状态，表单草稿留在拥有该表单的组件；只有跨区块约束才提升协调逻辑。
- 单处使用的响应式 helper、简单工具函数或类型守卫保留在调用点；有真实复用、复杂性或独立测试需求时再提取。渲染保持纯净，不依赖可变模块状态。
- 外部副作用使用 Solid 2.0 双参数 `createEffect(compute, apply)` 或 `onSettled(() => cleanup)`，不用 effect 串联领域状态。

### 服务的启动、读取和释放

每个页面宿主在 UI 树外创建一个 Effect `ManagedRuntime`。宿主提供 storage、认证入口、业务 client factory 和原生同步能力（不支持时为 `null`）。Layer 创建领域实例并投递一次初始 seed；领域自己拥有持久化 key、codec 和恢复逻辑。切换路由不重建服务。宿主关闭或构造失败时释放 scope，finalizer 触发 `destroyed$`，终止订阅和等待中的命令。

构造完成不等于业务数据已就绪。读取客户端配置只等首个 `settings$`；进入受保护路由只等当前来源的认证判定，不能被另一个来源的慢恢复阻塞。公开写命令若与恢复竞态，应先等它依赖的输出，避免默认值覆盖已保存设置。同步 peek 只能作为私有快路径；公开方法应返回可用值、等待它，或在服务释放时明确终止。只在实际需要该数据的子树设置 `<Loading>`。

探测端点和认证客户端使用基础 HTTP；访问受保护资源的业务客户端才经过依赖 settings/auth 的 interceptor。不要让认证请求再次经过依赖认证的拦截器，也不要用动态服务查找来隐藏环。资源请求、错误映射和 DTO 放在共享客户端，不放在组件或各宿主的点击处理器中。

### 表单与副作用的评审例子

以 API endpoint 编辑为例：已保存值属于 SettingsService，正在输入的值属于此区块的 TanStack Form（`createForm`）。Reset 读回已保存值，Save 才提交并检查连接。按钮的 disabled 条件由 `form.Subscribe` / `createMemo` 从 draft、校验和提交状态派生，不再维护一个靠 effect 更新的布尔量。只有两个区块确实共享约束时才把协调逻辑提升到页面。

评审自定义响应式 helper 时，先找第二个使用同一 Solid 绑定的组件。若阅读一个表单需要在 route、controller 与 view 间往返，而 helper 只重新打包回调和字段，应将其放回本区块。独立可测试的规范化逻辑可以是纯函数。必须订阅外部系统时，使用 `onSettled` 返回显式 cleanup，例如：

```tsx
onSettled(() => {
  const subscription = updates$.subscribe(onUpdate);
  return () => {
    subscription.unsubscribe();
  };
});
```

[English](../en/007-WEB-UI.md) | [中文](007-WEB-UI.md)
