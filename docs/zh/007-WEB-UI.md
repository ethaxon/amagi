# 007-WEB-UI

## 1. 本文档目的

本文档定义 amagi Dashboard Web 与 Extension Web 的信息架构、关键页面、前端数据流、UI 组件标准与推荐目录结构。

`just dev` 初步体验已经暴露出当前前端仍停留在工程草稿状态：组件大量裸写浏览器原生样式，功能堆在单屏，缺乏菜单/路由/层级组织，extension popup 只是轻量入口而不是完整扩展应用，React 代码也用大量局部 hook 手动模拟数据同步。后续前端主线必须先偿还这部分架构与 UX 债务，再继续扩张功能。

当前前端基线调整为：

- Vite
- React 19+，优先使用 Suspense / concurrent-friendly 数据边界
- shadcn/ui + Tailwind CSS 作为默认组件与样式系统；项目默认通过 `pnpm dlx shadcn@latest apply --preset bJMSkfGi` 应用 shadcn preset
- TanStack Router 用于 Dashboard Web 与 Extension Web SPA 路由
- TanStack Query 用于服务端数据获取、缓存、失效与同步
- TanStack DB 用于在 Query 基础上增强响应式、客户端优先 API 数据存储
- TanStack Form 用于表单填写、校验与提交状态
- TanStack Table 用于表格/列表展示
- Jotai 用于跨组件局部共享 UI 状态或复杂客户端状态
- RxJS 用于复杂异步事件流，例如 extension runtime messages、browser capability state 与 sync progress stream
- `injection-js` 用于构造不可变领域服务；React 只消费服务暴露的 atoms、queries、forms 与命令

不再接受把正式用户路径实现成裸 `<button>` / `<select>` / inline style / demo form 的草稿 UI。少量原生元素只能存在于 shadcn 封装内部或不可替代的文件输入等边界。

若已有 shadcn preset，可不再把 AI 设计稿作为视觉权威。Google Stitch / Figma 草图只用于探索信息架构、页面层级和状态覆盖；最终视觉 tokens、组件形态和交互基线以项目 preset、Tailwind theme 与实际代码为准。

当前开发期调用约定：

- Dashboard Web 与 Extension Web 都通过 `Client Settings` 管理本客户端持久配置，例如 API base URL、启用的登录源、当前登录源与日志级别
- API server 提供 public `GET /api/client/meta`，供前端发现当前服务端允许暴露给客户端的 OIDC 登录源与固定登录/config projection path
- 默认本地开发组合是 `http://localhost:4174` 或 `http://127.0.0.1:4174` -> API server `http://127.0.0.1:7800`
- API server 提供受限 CORS baseline 允许这两个 Dashboard dev origin 发起带 `Authorization` / `X-Amagi-Oidc-Source` 的请求

架构见 `001-ARCHITECTURE.md`。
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
- 受保护 route 的 loader / beforeLoad / route wrapper 必须统一消费 `AmagiAuthService`。如果 SecurityDept 已提供对应 TanStack Router guard，优先使用 SecurityDept guard；覆盖不到的非 React 上下文直接从 injector 取服务，未通过时回到 Welcome。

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

当前 Iter11 baseline 只实现 sync profile 管理第一屏，包含：

- auth panel：API base URL、OIDC source、SecurityDept backend-oidc 登录 / 清理本地 token-set state、认证状态展示
- normal library action：显式 `Create Demo Library` 按钮，调用 `/api/v1/dashboard/libraries` 创建 `kind=normal`，用于解除 extension manual sync 的空 library 前置条件；该动作不得由 sync preview/background 静默触发
- 早期 advanced dev bearer fallback 已判定为过渡债务；后续正式 UI 不保留 `devBearerToken` 或同类手填 bearer 配置
- profile list：name、enabled、mode、default direction、conflict policy
- selected profile detail：编辑 profile、列出 targets、add/delete target、列出 rules、add/edit/delete rule
- error panel：显示 API error code / message

当前 Dashboard / Extension 已共享同一个 `packages/amagi-app-core` 组合根，并继续沿这个基线扩展正式 bookmark 管理 UI：

- 新增或重构 `packages/amagi-app-core` / 前端共享 app 层，基于 shadcn + Tailwind CSS 与 `injection-js` 非 reflect-metadata 模式，不再用 Dashboard / Extension 内 demo form 或裸原生控件拼装书签管理体验。
- 当前共享包基础必须演进为可复用的 bookmark tree、node editor、create actions、move target picker、delete/restore 操作入口、HTML import/export panel、native transfer panel、command/search entry、responsive layout primitive，以及 loading / empty / error / populated / stale 状态。
- HTML import/export panel 由容器传入 typed callbacks；共享 UI 负责文件读取、模式选择、target/root selector、exclude paths/titles、preview summary、apply confirmation 与 export download，不直接拥有 auth、API base URL 或业务 client。
- Extension popup 是完整 amagi extension SPA 的紧凑形态，应承载云端 bookmark CRUD、搜索、sync preview/apply、HTML import/export、native browser tree transfer 的主要入口；由于宽度受限，popup 可以用 navigation menu、tabs、drill-down、command palette 与 bottom actions 重排层级，但不能把核心功能长期转移到 options 才能操作。
- Extension options / side panel 复用同一套 routes、feature components 与数据层。Options 主要承载连接设置、权限、调试、长表单和高级配置；side panel 提供更适合持续管理的宽布局。只有浏览器能力或文件选择限制明确要求时，某个动作才可以在 options 中作为唯一入口。
- `apps/dashboard-web` 与 `apps/extension-web` 现在都挂载同一个 `packages/amagi-app-core` `AppCore` 组合根。Dashboard 使用 browser history；extension popup / options / sidepanel 复用同一套路由树，通过 host config 与 memory history 决定默认入口。宿主只负责创建 host providers、history 与 capability adapter，并在 composition root 绑定 host-specific `StorageService`；`provideSettings()` 从 `storageService.local` 读取默认 seed，auth client handle 则从同一套 service 派生 persistent/session record store，而不是把领域内部初始化细节平铺在 host 里。
- Extension host 的异步存储边界应封装在 `StorageService` 内，并暴露底层 browser local/session storage area；各个领域自己在这些 raw area 之上定义 key、codec 与 prefix 规则。host 自身只负责创建 injector、显示 shell，并可异步调用 `runAppInitializers()` 分发 provider initializer。不要把 shell render 挂在 `runAppInitializers()` 完成上，也不要把 per-domain seed orchestration 回退到 host 层，更不要回退到每个 entrypoint 各自复制 router/providers 壳或重新引入 runtime 形状的共享 UI 主路径依赖。
- UI 必须响应式适配：
  - PC Dashboard 宽屏
  - mobile Web / PWA 窄屏
  - browser extension popup
  - browser extension side panel / options page
- 共享 app 包不直接拥有 auth 或 API base URL；Dashboard Web / Extension Web 只在 composition root 通过 injector 绑定 API client、authorization header、feature flags、navigation/history 与宿主 capability adapter。
- shadcn component 生成物、Tailwind tokens 与设计约束应放在共享包或可复用 theme 层，避免 Dashboard 与 Extension 各自 fork 一套按钮、表格、树节点样式。
- shadcn preset 的应用命令为 `pnpm dlx shadcn@latest apply --preset bJMSkfGi`。worker 应优先应用该 preset，再围绕产品信息架构补组件和布局，不应根据外部 AI mockup 另起一套视觉风格。
- feature components 不应长期持有 API fetch、auth header 拼装、URL 拼接、browser API mock 或多层 `useEffect` 数据编排；这些逻辑应下沉到 route loaders、Query hooks、client packages、Jotai atoms 或 RxJS stream 边界。
- shell 级不应再人为引入一个“全局 bootstrap ready”来挂住整个应用；是否使用 suspense-capable bridge 还是带初值的 bridge，必须由具体输出的资源语义决定。当前 `settings$` 通过 suspense-capable bridge 表达“首个真实 settings 值”这一 ready，而 endpoints/auth 某些 bridge 则保留有意义的 initial value；路由等待必须绑定具体输出，而不是绑定一个假的全局初始化阶段。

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

### 5.0 客户端 runtime 与 auth 状态

服务端 API 源、server meta、启用登录源、当前登录源、登录态、主题/日志级别等跨组件状态不得绑定在 React 页面局部变量里。它们应由领域服务自己持有，并以 RxJS trigger/resource/effect streams 作为核心运行时模型。host composition root 只负责组合不可变领域服务与环境 adapter；React 通过附着在服务对象上的 Jotai atoms、`atomWithObservable` 或等价读桥接消费这些服务输出，不承载业务状态机、resource-local ready 判定或 host capability 编排。

`AmagiAuthService` 是前端 auth 的标准领域服务：

- 服务对象不可变；依赖通过 `injection-js` 的 token 注入，服务内部使用 `x = inject(TOKEN)` 获取 dependency。
- 服务内部持有 SecurityDept token-set registry、相关 SecurityDept service、host environment、persistence adapter、callback/location/history/fetch/storage 等必要能力，并通过 RxJS streams 统一建模 settings seeds、session decisions、authorization header 和 side effects。
- SecurityDept registry 是 multi-client/source/session truth；amagi 不再维护平行 `handles`、`sessions`、`currentAuthSelection` 或自有 auth runtime。
- 服务附着细粒度 Jotai atoms，例如 `settingsAtom`、`serverMetaAtom`、`enabledSourcesAtom`、`selectedSourceAtom`、`selectedSessionAtom`、`authorizationHeaderAtom`、`isAuthenticatedAtom`、`connectionStatusAtom` 等；这些 atoms 是从服务内部的 RxJS resource/decision streams 派生出来的 React 读桥接，而不是领域核心状态源。bridge 是否带初值、是否进入 Suspense，都必须服从对应输出流的资源语义，而不是套用统一模板。
- `ready` 必须绑定具体输出流定义，而不是当成所有领域共用的一段生命周期。对于 settings，下游若等待首个 `settings$` 值即可视为 ready；对于 auth，下游如果真正依赖的是 `isAuthenticated$`，就应按该输出定义 ready。
- 常用读取可以提供薄 hooks；其余 UI 直接从 `AmagiAuthService` 取得 atom 并使用标准 `useAtom` / `useAtomValue`，不要再另造同义 context hook。
- 复杂 auth event、SecurityDept auth event stream、background/session restore、callback resume、browser runtime message 等直接属于服务内部的 RxJS runtime；provider bundle 只负责把外部 options 转成初始 seed 输入，普通局部 UI 交互再保持在组件或 route-local atom controller 中。
- 领域服务内部订阅统一通过 `DestroyRef` / `destroyRef$` 清理；Jotai bridge 只负责 React 读侧，不额外承担服务生命周期管理。
- TanStack Router guard、TanStack Query query client、API client factory 等非 React 上下文直接从 injector 获取 `AmagiAuthService`；不要为它们再建立 React provider / context 传递路径。

要求：

- Dashboard localStorage 与 Extension chrome storage 只是 persistence adapter，不是组件直接读写的状态源。
- 登录状态由 `AmagiAuthService` 从 SecurityDept registry/service 派生的 atom 或 service 方法表达。
- 应用组件不得自行读取 `access_token`、`tokens.accessToken` 或 localStorage token 字段判断是否登录。
- `devBearerToken`、`manualBearerToken`、`fallbackBearerToken` 等手填 bearer 字段不得进入正式 UI 或持久配置。调试需要时只能提供与正式 auth service 同形状的 development/mock service。

### 5.1 服务端状态

服务端状态默认交给 TanStack Query，必要时由 TanStack DB 提供响应式、客户端优先的 collection / local mutation layer。Query-owned state 包括：

- current user
- libraries
- tree data
- search results
- devices/clients
- profiles/rules
- conflicts
- unlock state

禁止用组件内 `useEffect` + `useState` 作为主要数据获取与缓存策略。组件可以消费 Query / DB 结果，或触发 mutation；数据失效、乐观更新、重试、后台刷新和错误状态应由 Query / DB 边界表达。

### 5.2 路由状态

Dashboard Web 与 Extension Web 的 SPA 路由默认使用 TanStack Router + URL。Router-owned state 包括：

- selected library
- selected folder
- search keyword
- filters
- pagination
- active tab

route loaders 可以与 Query preload / Suspense 协作，避免页面初次进入时出现手写 loading waterfall。

### 5.3 表单状态

新增、编辑、移动、import/export、sync profile/rule、连接设置等表单默认使用 TanStack Form。表单层负责：

- field-level validation
- submit lifecycle
- dirty / touched state
- disabled / pending state
- server error mapping

不要把复杂表单拆成分散的 `useState` 与 ad-hoc `onChange` 组合。

### 5.4 本地 UI 状态

只保留短期交互状态，例如：

- modal open/close
- drag state
- selected rows
- right panel collapse
- inline form draft

跨组件共享的局部 UI 状态使用 Jotai，例如 selected rows、command palette、panel layout、active transfer draft。服务端数据、API response cache 与 bookmark tree source of truth 不放入 Jotai。

### 5.5 异步事件流

复杂流式或多源事件使用 RxJS，例如：

- extension background / popup / options runtime messages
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

## 10. 推荐前端目录结构

Dashboard Web、Extension Web 与共享 UI 包应进入多页面 SPA 结构，不再继续扩张单文件 `App.tsx`、本地 `api.ts`、局部 CSS 的草稿模式。

```
src/
  app/
    router.tsx
    providers.tsx
  routes/
    __root.tsx
    libraries.tsx
    search.tsx
    devices.tsx
    sync.tsx
    vault.tsx
    conflicts.tsx
    settings.tsx
  features/
    libraries/
    search/
    devices/
    sync/
    vault/
    conflicts/
    auth/
  components/
    tree/
    table/
    diff/
    forms/
    layout/
  lib/
    api/
    query/
    utils/
    auth/
  styles/
```

Extension Web 应在 WXT entrypoints 下只保留宿主装配：

```
entrypoints/
  popup/
  options/
  sidepanel/
src/
  app/
  routes/
  features/
  extension/
  lib/
```

`popup`、`options`、`sidepanel` 应复用同一个 router、providers、feature modules 和共享 UI。差异通过 layout mode、route defaults、capability flags 与容器尺寸处理，而不是 fork 三套功能实现。

---

## 11. API 客户端建议

当前 Iter11 baseline 已至少要求把请求从组件 JSX 中抽离。后续多资源阶段建议建立 `lib/api/`，按资源分文件：

- `me.ts`
- `libraries.ts`
- `nodes.ts`
- `search.ts`
- `devices.ts`
- `syncProfiles.ts`
- `sync.ts`
- `vault.ts`
- `conflicts.ts`

不要把所有请求写在组件里。

---

## 12. UI 风格建议

### 12.0 正式组件标准

正式 UI 必须使用 shadcn/ui + Tailwind CSS 作为基础。按钮、输入框、选择器、菜单、tabs、dialog、popover、toast、table、badge、alert、tooltip、command palette 等不能长期停留在浏览器原生默认样式。

要求：

- 先应用项目 shadcn preset：`pnpm dlx shadcn@latest apply --preset bJMSkfGi`。
- Tailwind tokens / theme 是主要样式入口，避免 feature component 内大段 inline style。
- 不以 Stitch / Figma 生成稿作为最终配色或组件 authority；生成稿只能作为 IA / flow reference。
- layout 使用明确的 app shell、navigation、content area、inspector、toolbar、responsive breakpoint。
- 功能分组使用 routes、tabs、menus、dialogs 和 progressive disclosure，不把所有操作堆到一个页面。
- destructive actions 必须有可读的 confirmation 与影响摘要。
- loading、empty、error、unauthenticated、permission denied、capability missing 都必须有明确状态。
- 宽屏、mobile、extension popup、side panel / options 必须有视觉验证路径。

### 12.0.1 shadcn preset / preview 使用原则

参考官方 preset 创建页与 preview 页：

- `https://ui.shadcn.com/create?preset=bJMSkfGi`
- `https://ui.shadcn.com/create?preset=bJMSkfGi&item=preview`

该 preset 的视觉原则不是紫色 marketing 风格，而是 Nova + Stone + Inter + Lucide 的低饱和、工具型界面。官方示例把主题 token、图标、表单、图表、列表、tabs、button group、badge、dialog、empty state 组合在同一套中性色系统里，靠层级、留白和组件结构表达状态，而不是靠大面积渐变或强装饰。

实现要求：

- 页面使用单一 app shell 和清晰 content grid；不要在一个 route main 里再嵌套旧 sidebar/main shell，避免三列挤压。
- 卡片用于独立信息块或工具面板；不要 card-in-card。卡片内部应使用类似 `CardHeader` / `CardContent` / `CardFooter` 的结构化节奏，而不是散落的 `.panel` 和任意 margin。
- 主题 token 只定义基线；真实页面质量来自组件组合。表单、列表、表格、图表、状态提示、操作按钮应按任务聚合成可扫描的模块。
- 默认留白应接近 Tailwind/shadcn 的 `gap-4`、`gap-6`、`p-4`、`p-6` 节奏；紧凑模式可以降低密度，但不能牺牲 label、行高、触控目标和 section 间距。
- 多列表单和表格必须有响应式断点、横向 overflow 或分组折叠；不能固定四列/六列挤压。
- shadcn `Button` 默认高度适合单行 action；多行列表项、导航项和 profile row 应使用专门的 item/card/list primitive，或显式取消固定高度并设置稳定 padding。
- 表单必须使用真实 label / aria 关系；视觉 label 不能只是相邻 `span`。
- preview 页可以作为组件组合参考，但不能把示例业务卡片逐字复制到产品。Amagi 应复用其主题、spacing、component rhythm 和层级方法，再映射到书签、同步、导入导出、设置等真实任务。

### 12.1 normal vs vault

必须有清晰视觉区分：

- vault 用 lock/shield 风格标识
- normal 用普通 folder/bookmark 图标

### 12.2 风险提示

同步与冲突相关操作必须有明确提示，不应弱化。

### 12.3 高密度但不拥挤

面向 power user：

- 列表密度可稍高
- 但分区与状态色必须清晰

---

## 13. 可访问性与键盘操作

至少应支持：

- tree 键盘导航
- table 行选择
- dialog focus trap
- 快捷键打开搜索
- 快捷键新建书签

---

## 14. 首阶段交付重点

1. Libraries 主界面
2. Search
3. Devices
4. Sync Profiles：Iter11 已有第一屏管理 baseline
5. Preview/Apply Viewer
6. Vault Unlock
7. Conflicts

不要求首阶段做到完整的历史时间线或复杂多用户共享界面。

---

## 15. 与其他文档关系

- 架构：`001-ARCHITECTURE.md`
- API：`004-API.md`
- 同步：`005-SYNC.md`
- 安全与解锁：`008-SECURITY.md`

---

[English](../en/007-WEB-UI.md) | [中文](007-WEB-UI.md)
