# 007-WEB-UI

## 1. 本文档目的

本文档定义 amagi Dashboard Web 与 Extension Web 的信息架构、关键页面、前端数据流、UI 组件标准与推荐目录结构。

当前前端技术基线：

- Vite + `@solidjs/vite-plugin`
- SolidJS 2.0（`solid-js` + `@solidjs/web`），利用原生 async reactive graph 与 `<Loading>` / `<Errored>` 数据边界
- DaisyUI + Tailwind CSS 作为默认组件与样式系统（配 `@lucide/solid` 图标与 `solid-sonner` 通知）
- TanStack Router（`@tanstack/solid-router`）用于 Dashboard Web 与 Extension Web SPA 路由
- TanStack Query（`@tanstack/solid-query`）用于服务端数据获取、缓存、失效与同步
- TanStack Form（基于 `@tanstack/form-core` + `@tanstack/solid-store` 的 Solid 2.0 薄绑定）用于表单填写、校验与提交状态
- Schema 校验内部实现统一使用 `arktype`；如公共 API 需要对外接收校验 schema，则使用 Standard Schema（`@standard-schema/spec` / `StandardSchemaV1`），不向公共边界暴露具体校验库类型
- TanStack Store（`@tanstack/solid-store`）与 Solid 信号用于跨组件局部共享 UI 状态或复杂客户端状态
- 表格/列表在需要复杂列模型时采用 TanStack Table（`@tanstack/table-core`），不手写重复表格状态机
- RxJS 用于复杂异步事件流，例如扩展消息通道事件、browser capability state 与 sync progress stream
- Effect Layer 用于构造不可变领域服务；Solid 只通过细粒度响应式读桥接消费服务暴露的 streams、queries、forms 与命令

交互控件应统一使用 DaisyUI 语义类与 Tailwind layout/spacing 节奏，不把正式用户路径实现成裸无样式表单或内联样式草稿。

视觉 tokens、组件形态和交互基线以 DaisyUI 主题系统、Tailwind theme 与实际代码为准。Google Stitch / Figma 草图只用于探索信息架构、页面层级和状态覆盖，不作为最终视觉权威。

当前开发期调用约定：

- Dashboard Web 与 Extension Web 都通过 `Client Settings` 管理本客户端持久配置，例如 API base URL、启用的登录源、当前登录源、日志级别与偏好设置
- API server 提供 public `GET /api/v1/client/meta`，供前端发现当前服务端允许暴露给客户端的 OIDC 登录源与固定登录/config projection path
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
- Capture
- Spokes
- Sync
- Vault
- Conflicts
- Client Settings

Dashboard Web 与 Extension Web 应共享同一套功能信息架构，只按容器宽度和浏览器能力调整主次层级。Dashboard 是宽屏控制台；extension popup 是紧凑 SPA；side panel / options 是同一应用 shell 的更宽或更偏配置的呈现方式。不要把核心书签 CRUD、搜索、sync preview/apply、HTML import/export 只放在 options 页面，popup 不能长期只是 lite 入口。

路由和导航必须受客户端配置与登录状态约束：

- 未配置 API base URL，或无法从服务端取得 `GET /api/v1/client/meta` 时，只显示 `Welcome` 与 `Client Settings`。
- 已取得 server meta 但没有当前已认证 source 时，只显示 `Welcome` 与 `Client Settings`；不得展示 Libraries / Search / Sync / Transfers / Native 等受保护功能入口。
- “已登录”不是 `selectedAuthSource` 非空，也不是某个 token 字段存在；它必须由 `AuthService` 基于 SecurityDept registry/service 派生的当前选中 source authenticated predicate 与有效 authorization header 表达。
- 已登录后，Dashboard 默认进入 Libraries，Extension popup 默认进入 Sync / Export 主操作面。
- 登录后导航不再显示 Welcome。Libraries、Search、Capture、Sync、Conflicts、Spokes、Vault 属于主导航。窄屏底栏放 Libraries、Search、Sync、Settings；Capture 是顶条上的图标，其余收进 More。侧栏与 More 用留白把主导航分成三段：收集（Libraries、Search、Capture）、同步（Sync、Conflicts、Spokes）、Vault，不加分段标题。
- 受保护 route 的 loader / beforeLoad / route wrapper 必须统一消费 `AuthService`。如果 SecurityDept 已提供对应 TanStack Router guard，优先使用 SecurityDept guard；覆盖不到的非组件上下文直接从宿主的 `AppServices` 取服务，未通过时回到 Welcome。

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
- 未配置客户端基本配置，或无法从 API server 获取 `GET /api/v1/client/meta` 时，显示 `Client Settings` 主按钮和简短说明。
- 已配置且 meta 成功、但没有当前已认证 source 时，展示当前已启用登录源的登录按钮；登录源列表来自 server meta 与客户端启用设置。
- 如果 source 已启用但未登录，按钮应是外部登录引导；如果 source 已登录但不是当前 source，按钮应明确表达切换当前登录态。
- `Client Settings` 在未登录但 meta 成功时仍可达，但作为低突出度 “Need more settings?” 入口；不能与主登录 CTA 同突出度竞争。

### 4.1 Libraries 页面

主工作区，由树、列表、inspector 组成。页面工具栏左侧紧邻库切换放库设置和新建库，因为它们都针对“哪个库”；右侧是作用于内容的 Duplicates 与 Import / Export，再隔开一段放重新加载。列表工具栏同理：文件夹名旁放文件夹详情，另一端依次是过滤和 Add。

- `/libraries/{libraryId}/{folderId}` 省略文件夹时表示根。仅 `/libraries` 可默认选择第一个库。显式库或文件夹失效时显示错误。`nodeId`、`deleted`、`starred`、`dialog` 控制当前视图。`/libraries/{libraryId}/transfer` 用 `folderId` 选择范围，文件夹、对端或方向改变会重新建立任务，目标失效时不能执行。
- 列表一次显示一个文件夹。打开文件夹改变路径；选中条目设置 `nodeId` 并打开 inspector。切换文件夹时保留正在录入的新条目，列表回到顶部。
- 新建库是独立页面 `/libraries/new`，取消时回到来处。库设置与 Duplicates 是覆盖在当前页面上的对话框，由查询参数 `dialog` 打开。
- 新条目在列表上方就地录入。没有 scheme 的地址补 `https://`；不能成为 URL 的文本在请求前拒绝。
- 可以拖到文件夹上移动，也可以在 inspector 的文件夹字段移动。文件夹自身及其后代不会成为移动目标。
- 创建和移动不发送 sort key，由服务端决定位置。只有在 inspector 中明确编辑时才发送。
- 删除前确认并给出影响的条目数。删除不含内容的条目提供 Undo；递归删除不提供，因为整棵恢复也会带回此前已删除的内容。
- 已删除的文件夹若含有已删除内容，恢复时可选 `Restore folder & contents`（`recursive: true`）或 `Restore folder only`，并说明前者会带回更早删除的内容。其余条目只有 Restore。
- 库根节点只读，因为服务端拒绝修改它。

页面工具栏的 Import / Export 打开独立页面 `/libraries/{libraryId}/transfer`，所有宿主共用。`folderId`、`peerId`、`direction`、`inputFormat`、`outputFormat` 是查询参数，从文件夹打开时带上该文件夹，页首可返回它：

- 选择已有对端或一次性文件，指定范围和方向后，通过共享计划预览、裁决、确认。可以粘贴文档或选择文件。Netscape HTML 和有序书签树 JSON 支持读写，外部格式导入保留新建书签的元数据。导出下载已确认计划的对端树。
- 文件输入格式、输出格式与目标兼容性独立选择。拉取和双向同步展示通用书签树、Chrome、Edge、Firefox、Safari 和自定义选项。可选择保护已标记的目录、禁止根下新增条目、跳过分隔符，以及在支持时识别网址转换。原生写入限制只读。
- 文件未标记书签栏时，可按位置指定一个顶层文件夹。更换文件、输入格式或范围后重新选择。
- 预览区分跳过数量、受保护目录、写入冲突和导入风险。改变方向或兼容性设置后需重新预览。已应用的计划锁定写入策略。文件可下载和目标树已验证是两个状态，用户须重新导出并核对目标树才能确认。额外的外层文件夹须显式选取其内容。
- 拉取和双向同步的预览会提示 HTML 写回风险。下载前再次检查实际输出，若目标端可能合并、移动或丢弃条目，用户可以取消并改用书签树 JSON，或确认下载保留原始条目的 HTML。此确认仅用于下载。
- 失败留在页面上显示。应用成功后刷新库树与搜索数据，页面保留下载和核对入口。

元数据：

- 除库根节点外，inspector 可编辑书签和文件夹的星标、标签与备注，书签另有阅读状态（`None`、`Unread`、`Reading`、`Archived`）。已删除条目只读显示。
- 标签去除首尾空白、转小写、去重并保留添加顺序。按 Enter、输入逗号或离开输入框即添加，点击按钮移除。
- 保存只发送字段有变化的请求（更新、移动、元数据），随后使库树、搜索和审计事件失效。部分请求失败时，没有写入的字段留在草稿中。
- 列表行用黄铜色星形标出星标条目，并以低调纯文本显示至多三个标签。文件夹工具栏的 `Starred only` 过滤当前文件夹。

页面信息（`POST /nodes/{id}/enrich`，只按需触发）：

- 对普通库中未删除的书签，inspector 提供 `Fetch page info`。由服务端读取页面的标题、描述和图标，本客户端从不访问该页面。不会自动查询，也不保存或显示页面内容。
- 显示 `pageTitle`，与标题不同时提供 `Use as title`；`canonicalUrl` 以等宽只读显示。`Use as title` 只填入标题输入框，保存是独立的一步。
- 已写的备注默认保留，除非勾选 `Replace notes with the page description`（仅在已有备注时出现）；保留时结果会说明。地址或备注有未保存的修改时，须先保存或放弃才能查询；查询期间备注锁定，因此不会丢失输入。
- 失败留在该区块内：`enrichment_url_blocked` 与 `enrichment_fetch_failed` 给出说明，其他错误显示其消息。只有图标失败（`faviconError`）时，其余内容仍算成功，并说明图标缺失的原因。
- Vault 中没有该按钮，只说明为避免私密地址外泄而停用页面查询。
- 之后无论成功与否，库树、搜索和审计事件都失效。

多选与批量操作（`POST /nodes/batch`，单事务）：

- 每行左侧有复选框，Shift 点击连选，文件夹工具栏的复选框全选或清空并显示部分选中。选择只属于当前文件夹：切换库或文件夹、操作成功、Clear、Escape 都会清空；被过滤隐藏的条目不参与操作。
- 有选中项时，批量操作条取代文件夹工具栏的其余内容：Move、Tags、Star、Unstar、Delete、Clear。只选中已删除条目时为 Restore。
- 选中项含非书签时，Tags、Star、Unstar 停用并说明原因。已删除与未删除条目混选、超过 200 项时同样停用并说明。
- Move 不提供当前文件夹、被移动的文件夹及其后代。Tags 可添加输入的标签，或从选中书签已有的标签中移除。Delete 经 `ConfirmDialog` 确认并计入文件夹内容；不含文件夹内容的删除提供 Undo。
- 失败留在操作条或对话框内并保留选择。

库设置（工具栏图标，Vault 解锁后同样提供）：

- 重命名，名称最长 120 个字符。失败留在对话框内。
- 删除经 `ConfirmDialog` 确认，说明书签与同步映射永久移除。唯一的普通库不可删除并说明原因；服务端返回 `last_normal_library` 时显示同样的说明。删除后切换到下一个库。

Duplicates 对话框（`GET /libraries/{id}/duplicates`，仅在打开时读取，不缓存）：

- 按规范化地址分组，列出标题、路径、添加时间、星标与标签。默认保留 `suggestedKeepNodeId`，可用单选切换。
- 每组有默认勾选的 `Merge tags & notes`（也带上星标与阅读状态）和 `Merge group`。合并后重新读取列表、库树、搜索与审计事件。失败留在该组内。

### 4.2 Search 页面

由服务端搜索（`GET /api/v1/search`）；页面不做匹配与排序。

- URL 承载 `q`、`libraryId`、`tags`（逗号分隔）和 `starred`（`true`）。输入短暂停顿后才写入 URL，在途结果不会覆盖正在输入的文字。
- 没有搜索词、标签或星标过滤时不发请求；只选择库不会开始搜索。
- 过滤栏包含搜索词、普通库、标签、`Starred` 和 `Include unlocked vault`。搜索词独占一行，其余页面宽度达到 60rem 时排成一行，较窄时换行。控件立即响应，新结果到达前保留之前的结果。
- 结果显示类型、标题、星标、至多三个标签、一行备注、地址和路径，并链接到 Libraries 中的条目。页面宽度达到 44rem 时路径与标签移到右侧一栏，否则在地址下方。页面显示总数，`Load more` 按 `nextCursor` 追加下一页。后续页失败时保留已加载的页，Retry 放在其下方。
- `Include unlocked vault` 默认关闭，在 URL 中为 `includeVault`。来自 vault 的结果带锁形标记并链接到 Vault。遇到 `vault_unlock_required` 时移除全部结果，原位提示给出 `/vault` 链接，也可改为不含 vault 搜索。这些结果离开屏幕后不再缓存。

### 4.3 Spokes 页面

页面列出接入端、绑定的同步对端和近期活动。页面宽度达到 64rem 时近期活动在接入端右侧。

- 接入端显示名称、平台、接入端类型、信任等级和最近活跃时间。
- 同步对端显示服务端解析的名称、可用的浏览器与配置文件信息、书签读写能力和最近活跃时间。列表、策略模拟器和文件传输选择器均用短 ID 区分同名对端。
- 匹配到的 sync profile 链接到 `/sync/{profileId}`，并标出默认匹配项和已停用项。
- 每个库显示游标 `已应用 / 库当前 clock`、落后数和最近同步时间。
- 有待处理冲突时链接到 Conflicts。
- 没有接入端时说明如何通过登录登记接入端。
- Recent activity 列出最近 30 条审计事件：可读的事件名、部分事件的一行摘要（如批量操作与合并的数量，或外部导入的来源格式）、库、对端名称与可用的浏览器信息、时间，以及可展开的等宽 `payload`。未知事件类型从类型名生成可读文本。URL 的 `eventType` 按单一类型过滤，未知值回退为全部活动。加载、空和错误状态只影响该区块。本客户端中的手动同步、冲突解决、传输和库编辑使该列表失效。

### 4.4 Sync 页面

显示：

- sync profiles
- target selectors
- include/exclude/readonly rules
- preview history
- last sync status

配置页管理 profile、target 和规则，API 错误应显示 code 和 message。创建普通库必须由用户发起，不能由同步预览隐式触发。

- 规则是可扫读的有序行。只有被编辑的行才出现 Save 和 Discard；保存一行会保留其他行未保存的编辑。
- 页面说明规则语义：按 `Order` 从小到大评估，最后命中的规则生效，没有命中时包含普通库，Vault 永远排除。没有 target 的 profile 是任意同步对端的后备。
- Profile 设置可删除 profile，经 `ConfirmDialog` 确认。唯一启用的 manual profile 不可删除并说明原因；服务端返回 `last_enabled_manual_profile` 时在对话框内显示同样的说明。
- Profile 分为 Manual 与 Scheduled。Scheduled 另有 `Schedule interval (minutes)`（整数，5–1440，默认 30），列表与 profile 标题显示间隔。配置决定默认扫描间隔。自动应用由本地定时同步设置单独控制。唯一启用的 manual profile 不能改为 scheduled 并说明原因；服务端拒绝时显示同样的说明。
- Simulate projection 询问服务端：按已保存的规则，库中每个条目会落在哪里（`POST /sync-profiles/{id}/simulate`）。可选择库（包括 vault），也可指定同步对端。结果显示 Included、Readonly、Excluded 数量，所选对端是否匹配并使用此 profile，以及按层级缩进的条目；每个条目给出投影和起决定作用的规则，或说明没有规则命中。对 vault 只说明为何排除，不列出任何内容。之后 profile 有变化时，结果标为过期。失败留在该区块内。
- 宿主提供本地书签同步时（即仅扩展），profile 上方的“文件夹同步”区块承载整个同步：关联、预览、裁决、应用与重建映射（见 4.4.1 节）。Dashboard Web 只显示 profile 与历史。
- `/sync` 可选择首个配置。`/sync/new` 用于新建。`/sync/{profileId}` 只编辑指定配置，找不到时显示错误。文件夹同步和预览由共同的同步布局持有。
- 页面分为三段：本浏览器的同步（文件夹同步与定时同步紧邻）、profile、Recent previews。新建 profile 与窄屏的 profile 切换在 profile 段自己的标题行上。宽屏时 profile 的设置与 target 并排，规则和模拟占满整行。
- Recent previews 列出所有对端最近 15 个合并计划：时间、对端名称快照与可用的浏览器信息、库、状态，以及到对端、到云端和未解决冲突的数量。预览、裁决、应用或重建之后重新读取。加载、空和错误状态只影响该区块，profile 仍可使用。
- 扩展的同步页共用一次状态查询来展示预设、调度间隔（5–1440 分钟）、自动应用开关和最近结果。“立即扫描”始终只读。只有启用自动应用的定时任务可以提交无冲突计划。
- 文件夹同步支持推送、拉取或双向绑定，并允许按路径和标题跳过子树。

共享 UI 约束：

- `packages/amagi-app-core` 前端共享 app 层基于 SolidJS 2.0 + DaisyUI + Tailwind CSS 与 Effect Layer，不再用 Dashboard / Extension 内 demo form 或无样式原生控件拼装书签管理体验。
- 共享层提供书签树、节点编辑、移动、删除与恢复、对端传输、命令搜索、响应式布局以及加载、空、错误和过期状态。
- 文件与浏览器使用同一套方向、范围、排除规则和预览裁决。文件适配器负责把文档转换成有序节点、序列化输出并重新读取目标以确认结果。扩展适配器通过原生书签 API 读写。
- Extension popup 是完整 amagi extension SPA 的紧凑形态，应承载云端 bookmark CRUD、搜索、sync preview/apply、HTML import/export、native browser tree transfer 的主要入口；由于宽度受限，popup 可以用 navigation menu、tabs、drill-down、command palette 与 bottom actions 重排层级，但不能把核心功能长期转移到 options 才能操作。
- Extension options / side panel 复用同一套 routes、feature components 与数据层。Options 主要承载连接设置、权限、调试、长表单和高级配置；side panel 提供更适合持续管理的宽布局。只有浏览器能力或文件选择限制明确要求时，某个动作才可以在 options 中作为唯一入口。
- Dashboard 使用浏览器 history；popup、options 和 side panel 使用同一路由树、各自的 memory history 和服务容器。宿主通过 `hostConfig` 指定界面名称、应用标识、应用名称翻译键和登录后的首页，在自己的样式入口导入共享样式并声明 Tailwind 扫描路径。宿主传入存储、认证入口、HTTP 传输，以及本地书签同步与标签页捕获能力；不支持的能力显式传 `null`。没有后台的宿主可省略 `scheduledSync`，无需申请访问 origin 的宿主可省略 `requestOriginPermission`。
- 宿主获得类型化的 `AppServices` 后挂载共享路由与 Solid shell。扩展 popup 在挂载前读取视图会话，用恢复的地址初始化内存历史。路由确定前只显示居中的 spinner，不用骨架屏：popup 可能回到任意页面，无法预知其布局。popup 的 HTML 内联同样的 spinner，脚本加载前即可显示。应用外壳出现后，内容区在页面就绪前由 `BootScreen` 显示同样的 spinner。
- UI 必须响应式适配：
  - PC Dashboard 宽屏
  - mobile Web / PWA 窄屏
  - browser extension popup
  - browser extension side panel / options page
- 共享 app 包不直接拥有 auth 或 API base URL；Dashboard Web / Extension Web 只在 composition root 通过 Effect Layer 绑定 API client、authorization header、feature flags、navigation/history 与宿主 capability adapter。
- DaisyUI 主题配置、Tailwind tokens 与共享布局/原语应放在 `packages/amagi-app-core`，避免 Dashboard 与 Extension 各自 fork 一套按钮、表格、树节点样式。
- feature components 不应长期持有 API fetch、auth header 拼装、URL 拼接、browser API mock 或用多层 effect 传递数据；这些逻辑应下沉到 route loaders、TanStack Query、client packages、TanStack Store 或 RxJS stream 边界。
- shell 级不应再人为引入一个“全局 bootstrap ready”来挂住整个应用；是否通过 `<Loading>` 挂起还是保留初值，必须由具体输出的资源语义决定。当前 `settings$` 通过 `useObservable` 表达“首个真实 settings 值”这一 ready，而 session 行状态等读桥接则保留有意义的 initial value；路由等待必须绑定具体输出，而不是绑定一个假的全局初始化阶段。

**地址与视图会话**

- 一个页面是关于什么的，放进路径：库、文件夹、vault、sync profile，以及新建和导入导出这类独立任务。怎样看它，用 TanStack Router 的 `validateSearch` 声明为查询参数：搜索词、筛选、选中的条目、库对话框、传输的对象与格式。复制 Dashboard 链接不携带未提交的编辑内容。
- `/libraries`、`/sync`、`/vault` 与 `/vault/libraries` 不指明对象，供导航、默认首页和删除后的返回使用。路由在 `beforeLoad` 中读取列表并重定向到第一个，因此中途的地址不会成为已进入的页面：不留在历史里，不进视图会话，也不清除任何条目。读取与页面共用 TanStack Query 缓存。不要在组件挂载后再用 `<Navigate>` 选择默认对象。
- 没有可选对象时，`/libraries` 转到新建页，`/sync` 和 `/vault` 停留并显示空状态。列表读取失败时停留在原地址，由布局显示错误与重试，读到后重新进入该地址。
- 布局路由持有跨子地址不变的部分。子路由可以只是一个地址：书签面板在布局中，文件夹路由只说明列出哪一个，因此切换文件夹不会重建面板。
- `useDraft` 用 `draftSchema` 校验原值和修改过的字段。恢复和部分保存后逐字段合并，只保留原值未变且仍有差异的编辑。`useViewState` 按声明的 Schema 恢复勾选、滚动位置和预览引用。组件卸载只解除订阅，取消、保存成功或切换编辑对象时清除对应草稿。
- 传输页的新建对端和编辑已有对端使用独立草稿。已有对端的编辑在取得该对端的最新元数据后按字段恢复。提交成功、切换对端、目标文件夹或传输方向都会清除旧草稿。
- `useDraft` 和 `useViewState` 的 `key` 只在所在的路由内有意义，例如 `"create"` 或 `["edit", nodeId]`。路由由组件的挂载位置决定，包含该路由自身路径中的参数，所以同一表单在不同的库中互不相干，组件也不必知道自己被放在哪里。
- `ViewSessionService` 管理当前登录的页面历史和资源。路由和领域服务都通过 `viewSession.resource({ owner, key, schema })` 获取 `ViewResource<T>`，以 `owner` 和 `key` 共同标识资源。同一资源复用同一份 Schema 和可观察值。可在读取快照后按需声明资源，恢复的值通过 Standard Schema 校验后才发布。校验失败仅移除该条目，迟到的校验结果不能覆盖新编辑。
- `useRouteResource` 以最近的路由匹配作为所有者（`kind: "route"`）。确认导航后释放已退出匹配的资源，仍生效的父布局保留自己的资源。跨页面任务由领域服务声明为会话资源（`kind: "session"`），`open()` 确认登录仍有效后立即恢复，不等待首次导航。`opened$` 在恢复结束或失败后发出，此后写入的值不会被快照覆盖。完成或放弃时调用 `clear()` 清空值，`release()` 结束资源生命周期并拒绝迟到的写入。关闭界面保留快照，登录失效或会话过期后不可恢复。
- 扩展提供仅驻留内存的 `StorageService.sharedSession`。仅 Popup 开启 `resumesViewSession`，认证服务提供独立的视图存储区，视图快照只保存地址、条目引用、版本与活动时间。Popup 失焦没有退出路由，活跃匹配的草稿可供恢复。普通导航以确认后的匹配链为准，预加载和取消导航不清理条目。
- `staticData.resume` 显式允许恢复路径和校验过的查询参数，最多 30 条地址。只有用户会停留的页面才声明：`/sync` 在没有配置时仍可同步文件夹，因此可恢复；`/libraries` 只在列表读取失败时停留，不声明。历史地址不持有草稿。进入 Vault、包含私密库的搜索、认证回调或捕获页时清除已退出匹配的条目，这些页面本身不写入。
- `staticData.privateView` 标记 Vault 和包含私密库的搜索。进入私密区域时清除已保存的任务，区域内的新任务只驻留内存，离开时丢弃。仅改变查询参数也会触发检查。普通页面即使不保留地址，也不会结束独立任务。
- 文件夹展开、合并预览的筛选和查询结果不保留。查询结果重新获取。地址中已有库 ID 时，书签树与库列表同时请求，列表确认该库存在后才显示。
- 本机同步只保留预览引用和同步范围，不保留计划内容。重开时重新检查绑定、计划状态和有效期、云端修订及本地树摘要。失效时需重新预览，恢复过程不会执行应用操作。文件传输需重新选择文件。

#### 4.4.1 文件夹同步

- 宿主能重建映射时，区块标题旁提供重建映射。对话框打开即执行 dry run，显示保留、新增、移除的链接数量和两侧未匹配的数量。只有显式确认才会执行，同时丢弃屏幕上的计划，因为它基于旧映射。
- 上次同步已到达云端但此浏览器尚未完成时（例如中途关闭页面），显示警示；重新预览该关联即可完成。仍在屏幕上的计划会自行说明还剩什么，并可再次应用。
- 应用前需要确认，保存为定时预设与它相邻。旁边显示两个方向的新增、更新、移动与删除数量，被阻塞时显示原因。

连接对选择条（Peer Binding Bar）：

- 首次关联默认选择“此浏览器中的全部书签”和普通库根目录，已有绑定优先。浏览器根下有可写文件夹时支持双向同步和拉取。云端顶层条目需要写入浏览器时，在冲突项中选择可写文件夹。只读目录只允许推送。
- 字段按句子顺序排列：浏览器文件夹、方向、Amagi 库与文件夹。页面宽度达到 64rem 时同处一行；较窄时方向换到下一行，再窄则依次堆叠，库与文件夹始终并排。其后是本次运行的排除项与替换选项，末行左侧为关联状态，右侧为操作。
- 关联显示“尚未关联”“首次对齐”，或最近一次同步的 clock 与时间。改动后的关联须先保存才能预览，改动会丢弃随之过时的预览。解除关联只移除关联本身。
- 首次对齐会说明不会删除任何内容。

新根包裹建议卡片（Wrapper Root Suggestion Card）：新文件夹包裹了已关联的书签时，树上方的卡片说明是哪个文件夹、覆盖多少条目及其占比，并提供改为关联内层目录、将新目录同步到云端、保持云端扁平结构三个选择，各自注明效果。裁决可以重置。合并使关联移到内层目录后，选择条随之切换。

三级合并预览树（Merge Preview Tree）：

- 硬冲突排在最前并阻塞 Apply。每项说明冲突内容，且只提供服务端允许的裁决。
- 推测项显示可能性与依据，可接受或撤销，不阻塞 Apply。
- 自动消解项以数量折叠，只在需要时展开布局。
- 每次裁决都发给服务端并由其重算计划；页面只显示该结果，从不自行预测。裁决被拒绝时计划保持原样，并在上方给出原因。
- 已有裁决的行都提供重置裁决（`resetItemIds`），三级皆然，因为被接受的匹配会移入自动消解项。
- 已应用的计划只待完成，其裁决控件停用。

魔棒工具栏（Magic Wand Toolbar），位于树上方，宽布局下保持可见：

- 菜单可接受全部推测的匹配；对全部未裁决的冲突保留本地、保留云端或保留两者；或对仅标题不同的冲突保留云端或此浏览器的标题。每项显示将裁决的数量，为零时停用。已裁决的条目不受影响。“重置全部裁决”发送 `clearResolutions`。
- 菜单是锚定在按钮上的原生 popover，Escape 与点击外部均可关闭。不支持 CSS anchor positioning 的浏览器将其居中显示。
- 冲突导航显示已解决的硬冲突数量。上一条与下一条跳到最近的未裁决冲突，首尾循环：展开、聚焦、滚动到可见处并加轮廓，同时清除会隐藏它的筛选或搜索。没有剩余时两者停用。
- 筛选芯片可显示全部、硬冲突、推测项或自动消解项，并带数量。搜索要求每个词都出现在标题、网址或文件夹中，三个版本的内容都计入。匹配项之上的文件夹保留为普通行，使树的上下文可读。没有匹配时给出说明与“显示全部”。
- 筛选、搜索、展开的行与当前冲突随计划存续；新的预览重新开始。

三方对比与自定义编辑：

- 点击行标题展开对比：上次同步（`Base`）、此浏览器（`Local`）与云端（`Remote`），宽度达到 40rem 时并排，更窄时（如 popup）堆叠。各自显示标题、网址与文件夹，或说明不存在。未裁决的冲突默认展开。
- 本地地址会被转换时，预览在折叠区域外同时显示原始地址与目标地址，两个地址均可搜索。
- 与 base 不同的值会被标出；没有 base 时，与另一侧不同的值会被标出。屏幕阅读器同样会读出标记。
- 允许 `custom_edit` 时出现自定义编辑，分隔符除外。表单以合并后的标题开始，书签另有网址。标题必填，网址须为书签库可接受的形式。提交 `custom_edit` 及 `customTitle` 与 `customUrl`（文件夹为 `null`）；被拒绝时保留草稿并保持打开，保存后关闭。

### 4.5 Vault 页面

需要通过 Passkey 或身份验证器（TOTP / 一次性恢复码）二次解锁的私密库。行为见第 8 节。

- `/vault` 与 `/vault/libraries` 为私密区入口。`/vault/libraries/new` 创建私密库。`/vault/libraries/{vaultLibraryId}/{folderId}` 打开指定库，省略文件夹表示根，锁定时保留目标地址。`/vault/security` 管理用户凭证。
- Passkeys 区块列出、注册（昵称可选；扩展页默认绑定当前扩展 origin，也可选择与 Dashboard 共享）和删除 passkey。每条 passkey 明确显示在当前页面的可用状态（`Available` / `Available (shared with Dashboard)` / `Unavailable`）以及不可用原因（绑定到其他域名、绑定到其他扩展、origin 未放行或当前窗口不支持 WebAuthn）。
- 身份验证器（TOTP）区块展示启用状态、剩余恢复码数量、纯向量 SVG 二维码配置向导、一次性恢复码复制/下载、恢复码重新生成与停用入口。
- 伴生引导与强推荐提醒：未启用 TOTP 时点击注册 Passkey，会先弹出伴生引导确认（提示仅用 Passkey 存在更换域名死锁风险，推荐先配置 TOTP 并在保存恢复码后用 `stepUpToken` 无缝续接 Passkey 注册，也允许跳过仅注册 Passkey）。只要账号已启用 Passkey 但尚未启用 TOTP，页面常驻强推荐警告横幅，且每个浏览器会话（基于 `storageService.session`）首次进入 Vault 页自动弹出可关闭的提醒弹窗。
- 锁定的 vault 显示名称与当前可用解锁方式：当前 origin 有可用 Passkey 时提供 `Unlock with passkey`；已启用 TOTP 时同时提供 6 位验证码与一次性恢复码解锁表单；两者都未配置时同时提供配置 TOTP 与注册 Passkey 入口。
- 解锁的 vault 显示状态条（显示 Passkey / TOTP / Recovery code 解锁方式与剩余时间）和 Libraries 工作区，不含 HTML 导入导出与 Duplicates。工具栏的 vault 切换旁仍可打开 Vault 安全管理（Passkeys 与 TOTP），并可重命名或删除该 vault。
- 创建、注册、TOTP 配置与解锁失败留在发生处显示。列表的加载、空和失败各有状态，失败提供 Retry。

### 4.6 Conflicts 页面

列出已记录的同步冲突。合并计划的冲突在其预览中裁决（见 4.4.1 节）。

- URL 承载 `state`（`open`、`resolved`、`all`，默认 `open`）和可选的 `libraryId`。无效值通过派生回退。
- 每行显示类型的可读名称、库、对端名称与可用的浏览器信息、时间、摘要，以及可展开的等宽 `details`。未知类型从类型名生成可读文本。
- 待处理的冲突提供 Keep server、Keep local、Duplicate both、Skip or exclude、Mark resolved。前三个选择版本，为一组；后两个绕开冲突，用更轻的按钮另成一组。每个动作都经 `ConfirmDialog` 确认并可附备注；请求失败时保留备注。
- `Execute resolution action` 默认勾选，并用一行说明该选择会做什么：重置当前浏览器在服务端的同步位置、清除其陈旧链接、在 `Amagi Conflicts` 文件夹放一份副本，或为该文件夹追加排除规则。取消勾选时，对话框说明只记录选择。Mark resolved 没有可执行的动作，不显示复选框。
- 已解决的冲突只读，显示解决时间、方式和备注，并以一句话显示 `executedAction`，其原始记录可展开。
- 解决之后，无论成功与否，冲突与设备查询都失效，因为冲突可能已在别处解决。执行动作时，库与 sync profile 查询也失效。

### 4.7 Client Settings 页面

显示：

- 客户端本地系统配置；这些配置只存储在当前客户端持久存储中
- 基本配置折叠面板：API endpoint draft input、Save、Reset、Check connection、连接状态与说明
- 登录态管理区块：当前登录源类型、登录状态、用户信息、source/session 切换、login、logout
- 登录源管理区块：从 server meta 获取 OIDC source 列表，用户选择启用一个或多个；至少保留一个启用 source；取消某 source 时清除该 source 本地登录态
- 偏好设置折叠面板：语言、主题、列表密度与接入端别名
- 快速捕获折叠面板，仅当宿主有网页地址时（`hostConfig.captureUrl`）：书签脚本与复制按钮
- 高级设置折叠面板：日志级别选择器

Client Settings 不承载业务 CRUD。它解决“这个客户端连接哪个服务端、启用哪些登录源、当前用哪个登录态、调试日志级别是什么、界面如何呈现”。

Client Settings 的结构必须与以下语义一致：

- 基本配置是可折叠面板，默认在窄屏 / extension popup 中收起非关键说明，只保留当前状态摘要与主要动作。
- 服务端 API 设置区块包含 endpoint 输入框、保存按钮、重置按钮、解释文案、连接状态指示和连接检查按钮。输入只修改本地 draft；只有 Save 会提交到客户端持久配置并触发一次连接性检查；Reset 回到上一次保存值。检查或保存非 localhost 的 HTTPS 地址时，先向宿主请求 `requestOriginPermission`；被拒绝则显示错误并停止。
- 登录态管理区块必须先显示当前登录态。无当前选中登录态时显示 “No current selected session.” 或等价英文文案；有当前登录态时展示 source 类型、session status、用户/subject 信息和错误消息。
- 当前登录态切换器仅在 server meta 连接成功后可用，否则 disabled。它应列出当前所有已启用登录源及其登录/未登录状态；已登录项提供切换为当前 source 与退出按钮，未登录项提供前往登录按钮。
- 登录源管理区块仅在 server meta 连接成功后可用，否则 disabled。多选列表来自 server meta；至少启用一个 source；取消某 source 时清除该 source 的本地登录态。
- 当前会话显示应用、服务端识别的环境和可选的接入端别名。列表在重名的接入端后展示 ID 的短后缀。
- 偏好设置是 `ClientSettings` 中的 `locale`（`system`、`en`、`zh-CN`）、`theme`（`system`、`light`、`dark`）、`density`（`comfortable`、`compact`）与 `spokeAlias`（去除首尾空白，最多 80 个字符）。语言、主题和密度立即生效，无需 Save。显式语言以其自身名称列出，`system` 按浏览器语言列表自动匹配并回落到 `en`。缺少这些字段的已存设置取 `system`、`system`、`comfortable` 和空名称。
- shell 使文档保持一致：`lang` 为解析后的有效 BCP-47 语言标签（`en` 或 `zh-CN`，绝不写入 `system`），`data-density` 为密度，`data-theme` 为 `amagi` 或 `amagi-dark`；`system` 时移除该属性，由样式表跟随系统。
- Dashboard 和扩展都可显式保存接入端别名。认证客户端通过用户信息请求的 `spoke.displayAlias` 向当前已登录的来源登记，未登录时在下次登录时登记。留空恢复推断名称。同步对端可独立命名。
- 高级设置是可折叠面板，初期只包含开发者设置中的日志级别选择器，并说明 debug/trace 会增加控制台诊断输出。
- Dashboard、extension popup、extension side panel、extension options 必须共享同一 Client Settings 语义，只按容器宽度调整密度和面板默认展开状态。

### 4.8 Capture 页面

`/capture` 在一张纸页上保存一个页面。字段分三组：是什么（地址、标题、星标）、放在哪里（库、文件夹、标签）、备注。页面宽度达到 52rem 时去向与其余两组并排。

- URL 承载 `url`、`title`、`text`，即 Web Share Target 参数。没有 `url` 时取 `text` 中第一个 `http(s)://` 地址，其余文字成为备注。再次分享到已打开的窗口会重新开始。
- 只接受 `http(s)` 地址，因为任何页面都能链接到这里。没有提交就不会保存。
- 库与文件夹默认为本客户端上次保存的位置（`amagi.capture.target`），否则为首个普通库的根。不提供 vault。
- 输入停顿且地址有效时执行 `lookupNodesByUrl`。匹配结果原位显示路径和到 Libraries 的链接，从不阻止保存。结果不缓存，查询失败只作低调说明。
- 保存是一次带内联 `meta` 的 `createNode` 请求，`meta` 只含填写过的字段。成功后清空表单，捕获页同时清除分享参数，并使库树、搜索和审计事件失效。失败时保留表单。
- 提供 `tabCapture` 的宿主可在捕获页用当前标签页预填尚未输入地址的表单。`Save open tabs` 列出本窗口的网页，提供复选框、目标、可选的新文件夹和 `Skip duplicates`，经 `batchCreateNodes` 发送至多 200 个。其他宿主不显示这些。
- 右键捕获在会话资源 `capture.activeTask` 中保留一个 `CaptureTask`。每次 `CaptureService.begin` 都生成新的 UUID 并替换当前任务，即使两次输入完全相同。`CaptureDraft` 是内容值对象，内容变化才递增任务的本地编辑版本 `revision`。普通导航和 Popup 重开保留任务 ID、版本和草稿。恢复时重新获取库和目录并查重，不自动提交。
- `CaptureDialog` 订阅 `activeTask$`，按任务 ID 绑定 `update`、`save` 和 `discard`。旧任务的回调不能操作新任务。保存成功且当前任务 ID 与版本都和提交时一致才清空任务。失败时保留输入。保存期间表单禁用，避免继续编辑后再次提交而重复创建书签。独立的 `/capture` 页面复用表单和保存逻辑，分享参数只初始化该页面的表单。

### 4.9 可安装的 Dashboard

- `manifest.webmanifest` 使 Dashboard 可安装，并成为 `/capture` 的分享目标。未登录时收到的分享会进入登录，之后需要重新分享。
- `sw.js` 只在生产构建中注册，不阻塞任何流程。它只走网络：不存储任何内容，`/api/*` 与一切非页面请求原样放行，页面加载失败时给出简短的离线说明。

---

## 5. 状态管理策略

### 5.0 客户端服务容器与 auth 状态

服务端 API 源、server meta、启用登录源、当前登录源、登录态、主题/日志级别等跨组件状态不得绑定在页面局部变量里。它们应由领域服务自己持有，并以 RxJS trigger/resource/effect streams 作为核心响应式状态管线。host composition root 只负责组合不可变领域服务与环境 adapter；Solid 组件通过 `useObservable` 等细粒度响应式读桥接消费这些服务输出（返回 Solid `Accessor<T>`），不承载业务状态机、resource-local ready 判定或 宿主适配器选择。

`AuthService` 是前端 auth 的标准领域服务：

- 使用 Effect `Context.Service` 标识依赖，在 `Layer.effect` 中通过 `yield*` 取得依赖，再显式传给领域服务的构造函数；不要在服务方法中查找容器，也不要为每个服务单独创建 UI Provider。
- 服务内部持有 SecurityDept token-set registry、相关 SecurityDept service、host environment、persistence adapter、callback/location/history/fetch/storage 等必要能力，并通过 RxJS streams 统一建模 settings seeds、session decisions、authorization header 和 side effects。
- SecurityDept registry 是 multi-client/source/session truth；amagi 不另外维护客户端、会话或当前选择的副本。
- `AuthService` 通过 `sessions$` 和 `isAuthenticated$` 分别提供各来源会话和选中来源的登录状态。`AppServicesProvider` 用 `useObservable` 将登录状态、连接快照和当前设置各绑定一次。组件通过 `useAppServices()` 读取只读 accessor。仅设置页使用的会话列表由该页订阅，离开页面时自动释放。
- `ServerConnectionService` 负责探测 API 服务并读取公开元数据。设置页可先探测草稿地址，只有显式提交才取代已保存的连接。页面在操作完成后直接调用 `solid-sonner` 展示通知。
- `ready` 必须绑定具体输出流定义，而不是当成所有领域共用的一段生命周期。对于 settings，下游若等待首个 `settings$` 值即可视为 ready；对于 auth，下游如果真正依赖的是 `isAuthenticated$`，就应按该输出定义 ready。
- 复杂 auth event、SecurityDept auth event stream、background/session restore、callback resume、浏览器扩展消息等直接属于服务内部的 RxJS 事件管线；领域 Layer 只负责把外部 options 转成初始 seed 输入，普通局部 UI 交互保持在组件信号或 `@tanstack/solid-store` 中。
- 领域服务内部订阅统一通过 `DestroyRef` / `destroyRef$` 清理；Solid 读桥接通过 `onCleanup` 自动退订，不额外承担服务生命周期管理。
- TanStack Router guard、TanStack Query query client、API client factory 等非组件上下文直接从宿主的 `AppServices` 获取 `AuthService`；不要为它们再建立额外 UI context 传递路径。

要求：

- Dashboard localStorage 与 Extension chrome storage 只是 persistence adapter，不是组件直接读写的状态源。
- 登录状态由 `AuthService` 从 SecurityDept registry/service 派生的 stream 或 service 方法表达。
- 应用组件不得自行读取 `access_token`、`tokens.accessToken` 或 localStorage token 字段判断是否登录。
- `devBearerToken`、`manualBearerToken`、`fallbackBearerToken` 等手填 bearer 字段不得进入正式 UI 或持久配置。调试需要时只能提供与正式 auth service 同形状的 development/mock service。

### 5.1 服务端状态

服务端状态默认交给 TanStack Query（`@tanstack/solid-query`）。Query-owned state 包括：

- current user
- libraries
- tree data
- search results
- spokes/clients
- profiles/rules
- conflicts
- unlock state

禁止用组件内 `createEffect` + `createSignal` 作为主要数据获取与缓存策略。在 Solid Query v6（Solid 2.0 原生 async 模型）中，读取 `query.data` 会在 pending 时挂起 `<Loading>`、在 error 时冒泡到 `<Errored>`；需要页内降级展示错误或局部骨架时，应先检查 `query.isSuccess` 再读取 `query.data`。数据失效、乐观更新、重试、后台刷新和错误状态应由 Query 边界表达。

禁用的 query 永远不会 resolve，对它的 pending 读取会挂住同一批提交的更新。应在输入存在时才挂载拥有该 query 的组件，而不是切换 `enabled`。关闭对话框和导航要写在 `mutate` 返回的 promise 上，因为 mutation 回调里的写入会等待它触发的重新获取。

普通库单项删除和恢复成功后，用服务端返回的节点更新已有的空闲树缓存。标记树为过期，以便下次重新验证库时钟，同时刷新搜索和审计查询。递归操作、Vault、写入失败或整树读取尚未完成时，重新获取整树。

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

`BookmarkTree` 为扁平节点列表建立索引，负责排序、路径、后代计数和移动目标。它是纯逻辑并有独立测试。文件夹树使用 roving focus，只列出未删除的文件夹。长列表用 `content-visibility` 跳过屏幕外的行；真实库需要时再引入完整虚拟化。

### 7.2 List View

每行显示类型、标题、标签、星标、host 和最后修改时间。列表窄于 34rem 时标题独占一行，host 与标签在其下方，文件夹的条目数留在同一行右侧；达到 34rem 时 host 或条目数对齐成列，达到 42rem 时加上日期列。需要列模型或多选时使用 TanStack Table。

### 7.3 Details Inspector

显示标题、地址、文件夹、星标、标签、备注、阅读状态、sort key、时间和包含的条目数。字段按问题分组：是什么（标题、地址）、放在哪里（文件夹、sort key）、个人标注（阅读状态、星标、标签、备注）。有未保存的修改时，保存与放弃出现在固定页脚，删除收为图标。草稿以已保存的值为 key，后台重新获取不会丢弃正在输入的内容；服务端确实改变的字段采用服务端的值。书签另有 4.1 节的页面信息区块。

### 7.4 Diff / Preview Viewer

这是关键组件。至少显示：

- server -> local changes
- local -> server changes
- conflicts
- readonly violations
- affected counts

合并预览（4.4.1 节）另提供逐项三方对比、筛选、搜索与批量裁决。

---

## 8. vault 交互设计

### 8.1 默认隔离

vault 不应像普通 folder 一样混在 normal tree 中。建议在导航层明确区分。

### 8.2 unlock 与 step-up 流程

1. Passkey 解锁：向服务端请求 challenge（服务端按当前 `Origin` 自动匹配方案 A 或扩展共享方案 B），向浏览器请求 assertion（`auth/webauthn.ts`，可由宿主通过 `webAuthn` 注入），提交 assertion 取得解锁会话后再读取树。
2. TOTP / 恢复码解锁：在任意域名或扩展页直接提交 6 位 TOTP 验证码或一次性恢复码（`POST .../unlock/totp`），取得解锁会话后再读取树。

只要账号已配置任一 Vault 因子（Passkey 或 TOTP），追加注册 Passkey、删除 Passkey、配置 TOTP、重新生成恢复码或停用 TOTP，都需先通过统一的 step-up 验证（当前 origin 有可用 Passkey 时走 `/api/v1/auth/webauthn/step-up/{start,finish}`，已启用 TOTP 时也可跨域名走 `/api/v1/auth/totp/step-up`；通过伴生引导刚完成 TOTP 配置时直接复用其返回的 `stepUpToken`）。删除 Passkey、重新生成恢复码与停用 TOTP 通过 `X-Amagi-Step-Up-Token` 请求头提交令牌。验证期间取消对话框不执行变更，因子验证失败（`401 webauthn_verification_failed` / `401 totp_verification_failed`）停留在对话框内且不注销 OIDC 登录态。

扩展宿主默认原生支持 WebAuthn 与 TOTP；若宿主显式设置 `hostConfig.passkeyChecksElsewhere`，则仍引导到 Dashboard 完成 Passkey 验证。

解锁只在当前登录的页面上下文有效。普通树和私密树使用独立查询键，私密树按库和解锁会话隔离。私密搜索跟随有效授权集合。登录失效时清空查询缓存。

### 8.3 unlock 状态与锁定

- 状态条显示 `ShieldCheck`、认证方式、剩余时间和 `Lock now`。
- 到期、`Lock now` 或 `vault_unlock_required` 都使 vault 回到锁定纸页。到期不等待服务端：先取消在途读取，否则它们会拖住这次变化。
- vault 树没有缓存时间，工作区一离开屏幕，读到的内容即被丢弃。

### 8.4 搜索中的 vault

默认关闭，见 4.2 节。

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

- 两个方向的数量
- 三级条目，硬冲突在前
- 逐项三方对比
- apply 按钮，被阻塞时附原因

### 9.4 Conflict Resolution

合并计划在其预览中裁决（见 4.4.1 节）：

- 保留浏览器或云端的版本，或保留两者
- 自定义编辑结果
- 批量裁决，并可重置单项或全部裁决

Conflicts 页面（见 4.6 节）处理已记录的冲突：

- keep server
- keep local
- keep a copy in the conflict folder
- skip, or exclude the folder
- mark resolved manually

---

## 10. UI 风格建议

### 10.0 视觉系统

Amagi 像一本装帧精良的私人藏书目录：温润的纸、软棕的墨、安静的工具。温暖来自材质和柔和明暗，不给页面套黄色滤镜。视觉不依赖看板娘，`components/layout/brand.tsx` 是 shell 中唯一绘制产品标识的地方。

**颜色角色。** 一种色相只负责一件事。`styles/theme.css` 定义明暗两套主题，组件内不写具体颜色值。两套主题都不使用黑色或近黑色块，浅色主题不使用反转面板。

| 角色 | Token | 用途 |
| --- | --- | --- |
| 纸 | `canvas`、`rail`、`surface`、`surface-raised`、`surface-subtle` | 页面、导航、纸页、浮层、凹槽 |
| 墨 | `ink`、`ink-muted` | 软巧克力棕的文字与图标 |
| 鼠尾草 | `primary`、`primary-strong` | 实心主操作 |
| 海沫青 | `secondary`、`ring`、`wash-seafoam` | 链接、焦点、选中、正常状态 |
| 黄铜与琥珀 | `accent`、`warning`、`wash-brass` | 文件夹与星标；等待用户处理 |
| 砖红 | `error`、`wash-brick` | 删除、冲突、失败 |

`info` 与 `success` 是海沫青的别名。文字在它所处的每种表面上对比度至少 4.5:1，颜色总是伴随文字或形状。一个上下文最多一个实心操作；与它竞争的提交用 `btn-tint`，其余操作用描边或 ghost 按钮。

**字体。** 字标、页面标题和引导首句使用 Newsreader，正文使用 Figtree，地址、路径、标识符和快捷键使用关闭连字的 JetBrains Mono。这三种西文字体由 Fontsource 提供，随应用分发。正文 14px，页面标题 22–26px。

CJK 字形由系统字体提供。`theme.css` 根据文档的 `lang` 为简中、繁中、日文和韩文选择对应的黑体与衬线字体，其他语言交给系统选择。字体选择与翻译目录分开，界面目前提供英文和简中。书签标题、标签和备注可能包含任意字符，使用相同的系统回退机制，无需按字符请求远程字体。

**图标。** 只有一种语气：1.625 线宽的 lucide 线性图标，不填充、不做双色、不加深色描边。文件夹树使用无底托的线条图标，随文件夹展开而打开。图标引领列表行、标题区、空状态或确认对话框时，用 `IconTile` 放在柔和的方形底托上；工具栏按钮和导航不加底托。网页书签的底托显示 host 的首字符，或 Amagi 服务端为其缓存的 16×16 图标。下拉和展开标记都是线性 chevron。

**页面图标。** 从不向其他服务器或 favicon 服务请求图标，也不通过 JS `fetch` 下载 Blob 再转 `object URL`。前端在当前登录连接内由 `ResourceGrantService` 合并请求 `POST /api/v1/auth/resource-grants` 获取内存级一级 Macaroon 凭证（活跃且页面可见时提前 5 分钟自动续期，切换连接或登出时立即销毁）；书签行接近视口时，在本地以 HMAC-SHA256 派生绑定到单个 `assets/{assetId}` 且不超过 300 秒的 `?resource_token=...` 地址，直接交给浏览器原生 `<img crossorigin="anonymous" referrerpolicy="no-referrer" loading="lazy" decoding="async">` 下载、解码与 HTTP 缓存。常规一级续期不替换已加载的 `<img>` 地址；首次原生加载失败时允许一次强制续期重试并重挂元素，再次失败则回退首字符。Libraries、inspector 与 Search 共用该机制；Vault 书签始终显示首字符，因此图标不会在锁定后残留。

**表面。** 纸页（`surface`、`workspace-sheet`）带一条细线和极轻的暖色阴影，落在纸面上。纸页不嵌套，列表行不单独加框。先用对齐、间距和色调分组，再考虑加线。圆角为：纸页与浮层 12px，控件与行 8px，小部件 5px。不使用渐变、纹理、玻璃、大写 eyebrow 标签、卡片网格、指标块、成堆的 badge、虚线占位、悬浮胶囊导航，也不写解释实现的文案。

**间距与组合。** 先选功能块，再按操作的重要性选择控件。以 4px 为基本步长，实际用 rem。页面容器达到 40rem 时只放大外层与组间的留白，组内不变。父级负责同级间距，子级负责自身内边距，避免在相邻两侧重复留白。

| 关系 | 共享样式或组件 | 窄页 / 宽页 |
| --- | --- | --- |
| 标题、工具栏和正文对齐 | 容器用 `page-gutter`，直接放在页面上的单个纸页用 `page-inset`，同一边只选一种 | 16 / 24px |
| 独立任务或设置组 | `section-stack` 排列同级区块，`page-sections` 留出滚动末端 | 24 / 32px |
| 主任务与供其参照的内容 | `page-columns`，页面宽度达到 64rem 时参照内容成为 22rem 的侧栏 | 同上 |
| 一个表单里回答不同问题的字段组 | `field-groups` | 24px |
| 同一行里的不同控件簇 | `cluster-row`，以及 `Page` 的 `actions` | 12 / 20px |
| 有边界的内容 | `surface` 配 `panel-padding`，列表由每个条目承担内边距 | 16 / 20px |
| 同一任务的字段、紧密相关的控件 | `form-stack`、`control-stack`，需要分隔的子区用 `divided-section` | 分别为 16、12px |
| 同行操作、标题附带操作 | `action-group`、`section-heading`，空间不足时换行；作用于同一对象的图标按钮用 `cluster` | 8px，`cluster` 为 4px |
| 标签和补充信息 | `Field`、`caption`，错误保留错误色与提示语义 | 4px |

距离表达关系：控件离它作用的对象最近，同簇 4–8px，同一任务内 12–20px，不同任务 24–32px，相邻两级要能一眼区分。需要分组时先拉开距离，距离不足以说明时再加线或标题。宽页面用并排的栏位吸收多余宽度，而不是拉长单个控件；窄页面把次要信息移到主要信息下方，而不是一起截断。

表单和控件组由网格的 `gap` 控制纵向间距。独立勾选项使用 `CheckboxField`，整行标签可点击。检查间距时覆盖扩展的本机同步与文件同步，尤其注意条件选项展开后与下一字段的距离。

每个任务区以 `section-title` 标识，主操作使用 `btn-primary`，次要提交用 `btn-tint`，取消或辅助操作用普通或 ghost 按钮。确认对话框用 `dialog-actions`，内容宽度不足 22rem 时纵向排列。书签树缩进、触控热区、固定工具栏和全宽工作区按交互需要单独布局，普通表单不复制这些例外。

### 10.0.1 基础层与边界

- `styles/theme.css` 放 token，`base.css` 管文档级样式，`shell.css` 管外框，`components.css` 放共享类。DaisyUI 输出到 `utilities` 的子层，覆盖它的类要写在 `@layer utilities`。Sonner 和 Chrome 扩展页的默认样式不在 layer 内，对应的覆盖规则也不放在 layer 内。
- `components/ui` 放共享原语：`Page`、`Field`、`SettingRow`、`SegmentedControl`、`Notice`、`EmptyState`、`StatusText`、`IconTile`、`TagInput`、`StarToggle`、`RecordDetails`、`Dialog` / `ConfirmDialog`、`ReloadButton`。`components/layout` 放 shell 和导航模型。
- 按钮、输入框、选择器、复选框、开关和 modal 仍由 DaisyUI 提供。
- 布局响应容器而不是 viewport，所有宿主共用一套规则。app 宽度小于 56rem 时，侧栏变为顶条和贴底 tab 栏。页面宽度小于 40rem 时工作区纸页通栏，Libraries 逐级下钻；达到 40rem 时文件夹树在纸页旁直接落在纸面上，inspector 以浮层出现；达到 64rem 时 inspector 停靠在纸页内。
- 外框从不滚动，只有页面内的滚动区滚动。滚动区要成为定位容器，否则其中视觉隐藏的绝对定位控件会撑高外框，聚焦时整页会被滚出窗口。
- 设置页的说明落在纸面上，控件放在纸页上。
- popup 声明 `data-surface="popup"`，尺寸为 400×600。
- `--row-height` 和 `--size-field` 在 coarse pointer 下增大。紧凑密度降低 `--row-height`（1.875rem，coarse pointer 为 2.5rem）和双行条目的内边距（`row-roomy`），文字与控件尺寸不变。状态过渡为 120–160ms，页面没有入场动画。
- 成功反馈用 toast。加载失败在原位显示并提供 Retry。破坏性操作使用 `ConfirmDialog` 并说明影响。
- 控件必须有真实的 `<label>`、`aria-label` 或 `<fieldset>`；整块禁用的区域要说明原因。
- lucide 图标的 props 变化会重建 SVG，因此把变化的类放在外层元素上。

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

- `/` 打开搜索或聚焦其输入框；在 Libraries 中 `n` 新建书签。输入文字或对话框打开时两者都不生效。
- `⌘K` / `Ctrl+K` 打开命令面板，输入文字时也可以，再按一次关闭。其他对话框打开时不处理。侧栏的按钮和顶条的图标也能打开它。
- 面板中上下键移动并首尾循环，Enter 执行，Escape 关闭。焦点始终留在输入框（`combobox` 配 `aria-activedescendant`）。
- 文件夹树支持方向键、Home、End。列表支持上下键。Escape 先关闭录入区，再关闭 inspector。
- 对话框是原生 `<dialog>` modal，焦点限制和 Escape 由平台提供。点击遮罩默认关闭。Vault 页的对话框例外，因为用户常要切到验证器或密码管理器再点回来：点击遮罩不关闭；显示 TOTP 密钥或恢复码的对话框连 Escape 也不关闭，只能用其中的按钮。由 `Dialog` 的 `closedBy` 指定。
- shell 提供 skip link，动效遵循 `prefers-reduced-motion`。

### 11.1 命令面板

`components/layout/command-palette.tsx` 只在打开时挂载。输入的每个词都必须匹配条目，两种语言均可。

- 前往：导航模型中的页面，因此登录前只有 Welcome 与 Client Settings。
- 书签库：普通库，选中即打开。
- 操作：主题、语言与密度，并标出当前项；仅当有保险库已解锁时提供 `Lock unlocked vaults`。锁定会将保险库标为锁定、丢弃从中读取的内容，并报告未能锁定的保险库。
- 书签：输入两个字符起，短暂停顿后调用 `searchBookmarks({ q, limit: 8 })`，显示标题、标签以及 host 与路径。从不发送 `includeVault`，因此绝不搜索保险库。选中后在 Libraries 中打开；最后一项用该查询打开 Search。绝不显示先前查询的结果。

### 11.2 语言

- `i18n` 使用 `@solid-primitives/i18n`，以 `ClientLocale` 为语言选项的唯一来源。默认的 `system` 按宿主提供的语言偏好依次匹配完整语言标签和同语种词典，最终回退到 `en`。设置和命令面板从同一份列表生成语言选项，扩展右键菜单的小词典也必须覆盖全部可用语言。
- 英语词典 `locales/en/*` 提供 key 和同步兜底。其他语言按需加载，加载期间沿用上一份词典。各语言的 `palette-keywords.ts` 同时提供词典条目和跨语言搜索词，搜索无需载入整份词典。测试遍历全部语言，核对 key、占位符、导航与语言命令的搜索词，并检查未使用的 key。
- `useI18n()` 提供随解析语言响应的 `locale`、`resolvedLocale`、`t(key, params?)`、`formatDate`、`formatDateTime`、`formatNumber`、`formatList` 与 `formatRelativeTime`（复用缓存的 `Intl` 格式化器），由 `AppServicesProvider` 提供；没有 provider 时为英文。日期值是 ISO 字符串或 `Temporal.Instant`。格式化仍交给平台 `Intl`：当前运行时对 `Temporal` 对象的地区格式与既有时刻格式不一致，因此传入纪元毫秒。
- `{name}` 填入值，`{count:item|items}` 与显式 CLDR `{count:zero=…|one=…|other=…}` 通过 `Intl.PluralRules` 按数量选择措辞。key 与参数由编译器检查。
- 同步错误跨扩展消息边界分别传递 `code` 和 `message`。界面按错误码翻译，未知错误保留原始诊断。业务判断不得解析提示文案。用户名称、地址和书签标题是数据，按原样保留。分隔线存储的标题保持英文。
- 用户起的名称、地址以及来自服务端或浏览器同步服务的消息按原样显示。分隔线存储的标题是数据，保持英文。

---

## SolidJS 2.0 与领域服务

- Solid 负责渲染与细粒度响应式交互。多实现宿主端口在 `app/ports.ts` 以 `Context.Service`（必填）或 `Context.Reference`（带默认值）定义；应用生命周期与领域服务在 `app/layers.ts` 以 Effect v4 的 `Context.Service<Self>()(id, { make })` + `static readonly layer` 定义并通过 `yield*` 解析依赖。运行 `just typecheck`；`appDomainLayer` 剩余的输入应精确收敛为 `RequiredHostService | Lifetime`。守卫与 Solid 共享 `AppServices`，不另建服务容器。
- 遵循 Solid 2.0 响应式契约：不解构组件 `props`，不在组件顶层 untracked 地读取 signal / accessor；通过 `createMemo` 派生状态，表单草稿留在拥有该表单的组件；只有跨区块约束才提升协调逻辑。
- 单处使用的响应式 helper、简单工具函数或类型守卫保留在调用点；有真实复用、复杂性或独立测试需求时再提取。渲染保持纯净，不依赖可变模块状态。
- 外部副作用使用 Solid 2.0 双参数 `createEffect(compute, apply)` 或 `onSettled(() => cleanup)`，不用 effect 串联领域状态。
- `@lucide/solid` 的 `solid` 导出条件指向未编译的 JSX 桶源码，会被 `@solidjs/vite-plugin` 排除在 Vite 预打包之外；在开发模式（尤其是每次打开都重新加载文档的扩展 Popup）下从桶入口导入会级联请求 2,400+ 个未打包 `.jsx` 图标文件，因此图标必须按单图标子路径 `@lucide/solid/icons/<kebab-name>` 导入。同理，`effect`（如 `effect/Effect`、`effect/Layer`）与 `es-toolkit`（如 `es-toolkit/predicate`、`es-toolkit/object`）也必须使用子路径导入，避免 Vite 开发预打包拉入多 MB 根桶（均由 `biome.jsonc` 的 `noRestrictedImports` 强制约束）。
- 宿主通过 `StorageCapabilities` 向 `createStorageService` 提供当前 JavaScript realm 独享的内存、可用的本地存储和会话存储。会话能力由 `{ area, shared }` 描述。只有宿主保证该区域仅驻留内存且跨页面共享时，才设置 `shared: true`。工厂据此派生 `StorageService.sharedSession`，认证服务从该属性取得共享区域，缺失时关闭跨页面恢复。
- 同一 realm 内只有一份用于回退的内存存储。`realm` 始终使用其中的独立命名空间。`local` 和 `session` 缺少原生能力时各自回退到这份内存的不同命名空间。重建服务容器保留回退数据，列举和清空操作限定在各自的命名空间内。Dashboard 的 `sessionStorage` 属于当前标签页，`sharedSession` 始终为 `null`。
- 各功能分别提供 `ensureTemporal`、`ensureResourceManagement` 与 `ensureCrypto`。`ensurePolyfills()` 只并行加载缺失的标准能力。页面入口等待其完成，再动态导入挂载模块。Dashboard 通过 `createStorageAreaForWeb` 分别适配显式传入的 `localStorage` 与 `sessionStorage`。
- 扩展通过 `src/background/register-listeners.ts` 的 `registerBackgroundListeners()` 同步注册 MV3 唤醒监听器。标准能力就绪后动态加载 `src/background/event-handlers.ts` 并创建 `BackgroundEventHandlers`。右键菜单点击须在用户手势内调用打开弹窗的 API，再等待后台完成暂存。
- 页面通过 `ExtensionPageApi` 使用 `browser.runtime.sendMessage`、标签页查询和权限申请。后台通过 `BackgroundExtensionApi` 使用 `browser.runtime.onMessage`、闹钟和右键菜单。两者共享 `ExtensionStorageApi` 和 `ExtensionStorageLive`。后台拥有独立的 Effect `ManagedRuntime`，仅导入 app-core 的非 UI 子路径，禁止导入包根、Solid、路由或 UI 词典。

### 服务的启动、读取和释放

共享服务通过类型化接口接收宿主能力。页面宿主显式选择 Web 适配器，包括 `fetchForWeb`、`createWebAuthnClientForWeb` 和 `createPresentationForWeb`。展示层接口提供语言偏好、快捷键提示、剪贴板写入、文件下载、视口观察和私有资源访问。DOM 组件从已挂载元素取得所属文档。路由 history 和接入端加载器由宿主传入，Worker 单独装配认证环境。定时器和 `Temporal` 等 realm 能力可直接使用。

宿主通过 `createCryptoServiceForStd()` 装配 `CryptoService`。`sha256` 与 `randomUuid` 直接使用启动期 `ensureCrypto()` 已确保可用的 `crypto.subtle.digest` 与 `crypto.randomUUID`；资源签名的 `hmacSha256` 优先使用原生 `crypto.subtle.importKey` / `sign`，非安全上下文缺失时首次调用才动态加载 `@noble/hashes`。

页面与后台共用无框架依赖的 `AmagiAuthClient`。`auth/registry.ts` 为每个来源创建客户端。`auth/session.ts` 将 SDK 快照、认证状态和登录进度投影为 `AuthSessionState`，UI 直接读取该状态。

语言偏好 `IntlPreferences` 和语言匹配归 `i18n/locale`，主题与密度归 `appearance`。应用标识和安装实例的本地 UUID 归 `installation`，接入端显示别名归 `spoke/preferences`。浏览器与平台名称的展示归 `spoke/environment`。连接设置归 `server-connection/settings`。开发者面板和两个宿主共用 `dev-tools` 中的 `DevToolSettings` 模型及其日志级别校验和默认值。

`SettingsService` 组合各领域的规范化结果，发布一份一致的设置快照，串行写入 `amagi.client.settings`。

每个页面宿主在 UI 树外通过 `createAppContainer(hostLayer)` 创建一个 Effect `ManagedRuntime`。宿主以原生 `Layer` 组合提供 `HostConfig`、`Storage`、`InstallationLoader`、`AuthEntryFactory`、`WebAuthn`、`FetchImpl`、`PublicHttp`、`LocalBookmarkSync`（不支持的能力显式提供 `Layer.succeed(..., null)`），并可按需覆盖 `ScheduledSync`、`TabCapture`、`OriginPermission`、`SettingsInitializer`（均为 `Context.Reference`）或 `ApiClient`（默认由领域层基于 `AuthenticatedHttp` 装配，宿主无需再传工厂）。Layer 创建领域实例并投递一次初始 seed；领域自己拥有持久化 key、codec 和恢复逻辑。切换路由不重建服务。宿主关闭或构造失败时释放 scope，finalizer 触发 `destroyed$`，终止订阅和等待中的命令。

构造完成不等于业务数据已就绪。读取客户端配置只等首个 `settings$`；进入受保护路由只等当前来源的认证判定，不能被另一个来源的慢恢复阻塞。公开写命令若与恢复竞态，应先等它依赖的输出，避免默认值覆盖已保存设置。同步 peek 只能作为私有快路径；公开方法应返回可用值、等待它，或在服务释放时明确终止。只在实际需要该数据的子树设置 `<Loading>`。

探测端点和认证客户端使用基础 HTTP；访问受保护资源的 `AppCoreApiClient` 才经过依赖 settings/auth 的 interceptor。不要让认证请求再次经过依赖认证的拦截器，也不要用动态服务查找来隐藏环。Dashboard 和扩展共用 app-core 对库、书签、Vault、同步 profile、冲突、审计、接入端和同步对端的请求实现。选定 OIDC source 且认证就绪后工厂才创建客户端，否则返回 `null`。客户端设置 API base URL 和 OIDC source，将 HTTP 错误映射为 `AppCoreApiError`，`auth/http-interceptor.ts` 中的 `DefaultAuthHttpInterceptor` 负责注入 Bearer。同一个 `AppServicesProvider` 下的组件共享客户端，按需读取客户端、API base URL 或 OIDC source。令牌续期时复用客户端，拦截器在请求时读取最新令牌。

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
