# 006-BROWSER-ADAPTERS

## 1. 本文档目的

本文档定义 amagi 在不同浏览器/平台上的适配策略。它不试图伪造统一能力，而是以平台真实能力为边界进行设计。

同步协议见 `005-SYNC.md`。
Web UI 见 `007-WEB-UI.md`。

---

扩展首次登记前，可在普通库「导入 / 导出」选择已有未绑定对端并点击「将本浏览器书签绑定到此对端」。后台按当前账号、安装和本地存储键登记。用户直接启动同步时自动解析本机对端。后台单独打包，使延迟加载服务可在没有 DOM 的 MV3 worker 中运行。

## 2. 核心原则

### 2.1 平台能力优先于抽象统一

不要为追求统一而假设所有平台都能直接读写原生书签树。

### 2.2 共享核心逻辑，最小适配器

Dashboard 与扩展共用 app-core 的书签编解码器与纯目标表示规则。扩展适配器负责原生 API、权限、节点标识和写入记录。服务端根据通用范围与有序树计算合并。

### 2.3 WXT 作为扩展壳层，不作为核心层

项目后续默认采用 WXT 作为浏览器扩展工程壳层，而不是继续手写 manifest、entrypoint 与每个浏览器的构建包装。

WXT 的定位应限制为：

- 扩展开发脚手架
- manifest/background/popup/options/side panel 的构建与跨浏览器输出层
- 扩展页面入口与后台事件监听
- 通过 `wxt/browser` / WebExtension API 访问浏览器扩展能力

不应把以下能力固化在 WXT app 壳层：

- sync protocol 语义
- diff / normalization / projection 逻辑
- policy 判定
- 平台 capability 判定之外的领域逻辑

这些能力应继续位于共享包或薄 adapter 包中。WXT 可以抹平大量扩展工程差异，但不能替代 amagi 自己的同步语义、projection 规则、vault 边界和审计要求。

### 2.4 Safari 单独处理

Safari 是特例。首阶段不应承诺完整原生书签树双向同步。

---

## 3. 书签树访问契约

共享同步流程通过 `bookmark-tree-access.ts` 中的 `BookmarkTreeAccess` 按需读取和写入书签树。`bookmark-anchor.ts` 中的 `BookmarkAnchor` 描述可选目录及其读写能力，供绑定选择器使用。

扩展在 `tree-access.ts` 组装访问契约。`tree-reader.ts` 读取目录和快照，`tree-writer.ts` 使用 `tree-index.ts` 预检并执行操作。`node-metadata.ts` 从原生节点读取受管理状态、内置目录及根目录信息。快照和写入前校验共用 app-core 的 `bookmarks/write-policy/constraints.ts`。

```typescript
type BookmarkTreeScope = Pick<SyncBindingRef, "id" | "localAnchorExternalId" | "remoteSubtreeRootId">;

interface ApplyBookmarkOperationsOptions {
  ops: readonly LocalApplyOp[];
  binding: BookmarkTreeScope;
  knownMappings?: readonly LocalCreatedMapping[];
  completedMappings?: readonly LocalCreatedMapping[];
}

interface ApplyBookmarkOperationsResult {
  localCreatedMappings: LocalCreatedMapping[];
}

interface BookmarkSubtreeSnapshot {
  nodes: LocalNodeSnapshot[];
  writeConstraints?: { fixedNodeIds: string[]; lockedParentIds: string[] };
}

interface BookmarkTreeAccess {
  constrainSelection(selection?: SyncSelection): SyncSelection | undefined;
  readTree(options: {
    bindings: readonly BookmarkTreeScope[];
  }): Promise<BookmarkTreeSnapshot>;
  readSubtree(binding: BookmarkTreeScope): Promise<BookmarkSubtreeSnapshot>;
  applyOperations(options: ApplyBookmarkOperationsOptions): Promise<ApplyBookmarkOperationsResult>;
}
```

- 同步（`005-SYNC.md`）把一个浏览器文件夹（锚点）与一个库文件夹关联。两侧的对齐与合并由服务端完成；客户端读取该文件夹、展示计划，并执行计划的本地部分。
- 在 `amagi-app-core/src/sync` 中，`protocol.ts` 定义通信协议类型，`api-client.ts` 发送请求。`session.ts` 注册同步对端、打开或刷新会话，`binding.ts` 管理文件夹绑定。
- `preset.ts` 定义预设的绑定、方向和筛选条件。`preview.ts` 为手动预览和定时扫描读取绑定的子树。`scheduled-sync.ts` 决定仅报告计数，还是自动应用无冲突的计划。`storage.ts` 按绑定保存待处理计划和中断恢复进度。
- `plan-execution.ts` 在提交前核对 `snapshot.ts` 计算的子树摘要，执行本地操作并发送回执。`local-operation-order.ts` 决定本地操作顺序。`mapping-rebuild.ts` 从快照提取文件夹路径以重建映射。
- WXT / WebExtension 适配器负责浏览器 API 调用、能力探测、原生书签与领域快照之间的转换和本地状态持久化。
- `readTree` 读取整棵浏览器树，只有重建映射需要它。同步只读写已关联的文件夹。
- 预览由用户操作或定时任务触发。浏览器书签变更事件不会直接触发同步。

### 3.1 已关联的文件夹

子树快照：

- `readSubtree` 按浏览器 id 找到锚点，列出其下的全部节点，父节点在前，每个节点带父节点 id 与同级索引。锚点自身不包含在内，锚点之外的内容既不进入快照也不发送。id 已不存在或不是文件夹时以 `local_anchor_not_found` 拒绝。
- 浏览器根目录不能直接新增子项，但可同步可写后代。根的直属节点不可移动、重命名或删除，其可写内容仍参与合并。受管理分支的节点和子项均受保护。写入限制与快照一起参与提交前的摘要核对，执行前再检查全部操作。
- 有子项的节点是文件夹。浏览器标为 separator 或没有 URL 的节点是分隔符，`url` 为 `null`，因为 Firefox 会给分隔符一个占位 URL。
- Amagi 客户端按关联保存待执行预览的 SHA-256 摘要。计划不是此浏览器预览的，或文件夹在预览后已变化时，`applyAndAckSyncPlan` 在请求云端应用之前就以 `local_tree_changed` 拒绝。

按拓扑顺序的本地应用：

- `applyOperations` 依次执行服务端 `localApplyOps` 中的 create、update、move、delete。同类操作中父节点先于放入其中的内容，其余保持服务端顺序，因为每个目标索引都以此前的操作为前提。会让文件夹互相包含的操作以 `invalid_local_plan` 拒绝。
- 整个计划先与浏览器当前的树核对。缺少父文件夹或书签时不写入任何内容。
- 父节点依次取自本计划刚创建的文件夹、操作给出的浏览器 id、计划返回的映射；没有指定父节点的内容放入锚点。索引不超过文件夹大小，并修正 Chrome 在同一文件夹内向下移动时的索引规则。
- 文件夹连同内容只删除一次，随之消失的内容直接跳过。move 先于 delete，因此展平包裹目录时先移出其内容。
- 中途失败以 `local_apply_incomplete` 拒绝，并携带已创建的映射。这些映射会保存下来，服务端会重放已应用的计划，再次应用即可完成且不会重复创建。回执同样可以重试。

分隔符：

- 扩展通过 `BookmarkTreeNodeType.SEPARATOR` 判断原生分隔符支持。没有该能力时，`constrainSelection` 在预览和后台扫描前将 `separator` 加入本次排除列表。计划按实际写入的节点计算索引，保留云端分隔符。
- 如果执行时发现计划要求创建无法表示的节点，适配器在首次写入之前以 `invalid_local_plan` 拒绝。重新预览时按当前能力确定范围。

回执：本地部分完成后重新读取锚点子树，作为 `finalLocalNodes` 发送；`reanchor_to_inner_root` 时使用计划移到的新锚点。只有回执被接受，才推进服务端的 cursor、清除待处理计划，并把这次同步记为完成。

---

## 4. Chromium 系

覆盖范围：

- Chrome
- Edge
- Brave
- Vivaldi
- Opera（若 API 兼容）

### 4.1 首阶段能力

可视为主战场平台，目标支持：

- 读取原生书签树
- 写入原生书签树
- 本地扫描
- 手动同步
- background message shell
- popup/options 占位 UI

WXT 扩展使用以下 WebExtension 能力：

- `apps/extension-web/src/bookmarks`
  - `createBookmarkTreeAccessForWebExtension({ browser, storage })`
  - `bookmarkCapabilities(browser)`
  - `listBookmarkAnchors(browser)`
  - `browser.bookmarks.getTree()` → `BookmarkTreeSnapshot`，包含根 ID 和父节点在前的 `LocalNodeSnapshot[]`
  - `LocalApplyOp[]` -> `browser.bookmarks.create/update/move/remove/removeTree`
  - server-created local node create -> local created mapping delta
- `apps/extension-web`
  - WXT `entrypoints/background.ts`
  - WXT `entrypoints/popup/index.html`
  - WXT `entrypoints/options/index.html`
  - 类型化的 `amagi.sync.*` 消息（见 4.7 节），以及后台扫描的 `amagi.scan.status` / `amagi.scan.run` / `amagi.scan.schedule`
  - Chrome MV3 real extension load smoke（Playwright Chromium persistent context + popup page check）
  - Firefox / Safari build + manifest smoke baseline
  - host permissions 仅保留 `http://localhost/*` 与 `http://127.0.0.1/*`；自托管 HTTPS host 使用 optional permissions（见 4.4 节）
  - options 保存与 background sync 前的扩展配置校验基线

适配器与子树传输约定：

- 支持按浏览器原生 folder id / path 选择同步源与目标子树，不默认整棵树同步。
- 扩展用原生 ID 和父子关系标识书签文件夹（`BookmarkAnchor`）。仅在根的直接子目录上识别特殊角色，优先读取 `folderType`，缺失时精确匹配已知的 Chromium 或 Firefox 内置 ID。未知目录按普通文件夹处理，不用标题或界面语言推断角色。受管理目录及其子目录标记为只读。
- 两端按选定的目标表示生成预览和冲突解决后的地址提示。浏览器可能把 `https://example.test` 序列化为 `https://example.test/`。Chrome 还会把 `about:example` 保存为 `chrome://example/`，保留 `about:blank` 和 `about:srcdoc`。提示只属于本地视图，不参与合并。
- 原生创建或更新返回预期的转换结果后，扩展在本地写入完成或中断时，按绑定、云端子树根和原生节点 ID 批量保存原始地址、原生地址和可用的创建时间。回执、重试和后续预览只在原生地址与创建时间仍匹配时还原原始地址。改名保留记录，读到改址、删除或 ID 复用时清除失效记录。没有写入记录的原生地址原样保留。删除绑定时清除该绑定的记录。
- 重建映射时仅在当前同步对端和书签库的绑定文件夹内使用相应记录。文件校验按本次计划选择的目标表示预测地址，不访问原生写入记录。只有 Chromium 表示使用 Chrome 地址转换规则。
- 扩展提供本地存储标识、读写能力和首选文件夹。原生目录角色只用于本地选择器。绑定保留浏览器原始标题，包括空字符串。界面根据父子关系生成路径，根目录名称及空标题的兜底文案随界面语言变化。缺少 `browser.bookmarks` API 或目标不可写时返回类型化错误。
- 扩展将选中的原生文件夹读成节点快照，通过书签 API 执行已确认的计划。单向传输与双向同步共用绑定、预览、冲突解决与应用流程。排除规则同时作用于两侧树。

后续扩展规划（不在当前基础闭环中承诺）：Firefox / Safari 真实浏览器侧载自动化。

### 4.2 扩展形态建议

默认使用 WXT 建立扩展应用，按目标浏览器输出 Chrome/Edge/Firefox/Safari 等构建产物。Chromium 系首阶段按 MV3 交付，包含：

- background service worker
- options page
- popup
- side panel（可选但推荐）

WXT 只用于：

- 组织上述扩展入口
- 产出 Chromium / Firefox 所需构建结果
- 承载 SolidJS / Vite 等 UI 页面容器

扩展入口组合存储、认证与原生书签适配器，通过 `sync` 调用共享同步流程。

### 4.3 最小 UI

至少包含：

- 登录/连接状态
- 当前 profile
- preview summary
- apply 按钮
- last sync status
- conflict count

本地状态模型见第 9 节。

### 4.4 Host permission 与扩展配置基线

- manifest 不引入 `<all_urls>`
- 默认本地开发 host permission 只允许 `http://localhost/*` 与 `http://127.0.0.1/*`
- 选项页和后台同步从 `amagi.client.settings` 读取同一份 `ClientSettings`，统一校验 API 地址与认证来源。未配置时扩展不会自行连接开发服务器。
- 扩展页面和后台通过 `ExtensionStorageLive` 注入同一个类型的 `StorageService`。宿主将 `storage.local` 用于设置、登录记录和同步状态，将原生 `storage.session` 声明为可共享的内存区域。此时 `sharedSession` 和 `session` 指向同一存储区。没有原生会话区时，`sharedSession` 为 `null`，`session` 只使用当前 JavaScript realm 的内存，禁止回退到 `local`。
- 弹窗、选项页、侧栏和后台 Worker 各有独立的 realm。重建同一 realm 内的 Effect 容器会保留内存数据。页面重载或 Worker 重启会丢弃该 realm 的数据。
- 认证适配器在页面和后台复用 `createExtensionAuthRecordStores`。SecurityDept 后端 OIDC 模式通过 `persistentStorage` 恢复登录，由路由接收回调。认证的临时记录使用 `sessionStorage`，与持久登录记录分区。
- 扩展只用原生 `storage.session` 保存视图会话。不可用时关闭恢复。仅 Popup 在挂载前通过 `AuthService.openLoginStorage({ namespace: "view" })` 打开当前登录的视图存储区。认证服务根据规范化的 API 地址、OIDC 来源和 SecurityDept 的 `metadata.principal.subject` 确定归属。主体缺失时不开放存储区。
- 认证领域的 `LoginSessionStorage` 管理扩展页面共享的登录代次。令牌续期保留存储区。登出、发起新登录、切换主体或连接时，认证服务更新代次并清理失效存储区。已分配的存储区始终绑定原登录，旧页面晚到的写入无法覆盖新登录的数据。选项页和侧边栏即使不恢复视图，也会触发相同的失效处理。
- `ViewSessionService` 校验快照版本、地址、条目和时限。读取完成后仅在原登录仍有效时发布恢复结果。五分钟从最后一次导航、编辑或 15 秒心跳计时。过期快照在下次读取时拒绝并尝试清空当前视图存储区。
- popup 是 extension 的主操作面，提供登录/清理认证、云端书签 CRUD、搜索、sync preview/apply、HTML import/export 与 native browser tree transfer 的主要入口；options 主要承载连接设置、权限、调试、长表单和高级配置，并与 popup/side panel 复用同一套 routes 与 feature components
- 后台同步通过共享 SecurityDept 客户端与扩展存储恢复当前来源的会话；后台不挂载 SolidJS 页面服务容器，也不接受手填 bearer。
- 自托管 HTTPS 使用 `optional_host_permissions: ["https://*/*"]`。安装时不授予任何项：检查或保存非 localhost 的 HTTPS 地址时，通过宿主能力 `requestOriginPermission` 只申请 `https://<host>/*`。Firefox 要求在点击内、任何 await 之前发起申请；不允许弹出提示时由 `permissions.contains` 给出结果。manifest 检查验证这两个列表
- API 权限恰好是 `bookmarks`、`storage`、`tabs`、`contextMenus`、`alarms`，Chrome 另有 `sidePanel`；manifest 检查拒绝任何其他权限。`tabs` 只用于读取用户将要保存的内容，`alarms` 只用于唤醒后台扫描
- 宿主能力 `AppCoreTabCaptureClient` 读取当前标签页和本窗口的标签页，只保留 `http(s)` 页面
- 右键菜单项（英文 `Save page to Amagi` / `Save link to Amagi`，中文对应本地化标题）在安装时按已存语言偏好（`system` 时按浏览器语言）创建，并在 `storage.onChanged` 时动态更新，同时避免向后台 worker 打包全量 UI 词典。点击时立即请求打开 popup，以满足 Firefox 对用户手势的要求。无法打开 popup 时，扩展在新标签页打开 `options.html?capture`，在设置页上显示同一对话框。
- 后台 Effect 层将 `StorageService.session` 注入 `CaptureRequestStore`。右键菜单通过 `PendingCaptureRequests` 写入请求，后台消息处理器从同一实例领取。缺少原生会话区时，后台停止即丢失尚未交付的请求。popup 和捕获用的设置页通过宿主提供的 `CaptureRequest` 领取请求。后台依次处理写入和 `amagi.capture.take` 消息，读取时删除记录并丢弃已满十分钟的请求。只有尚未交付的输入使用这一时限。
- 完成认证并读取视图快照后即领取请求，不等待页面导航或列表加载，交给 `CaptureService.begin` 创建带独立 ID 的捕获任务。任务由当前登录的视图会话持有，跨普通路由保留。任务 ID、编辑版本和草稿均不写入后台请求存储或路由地址。表单不监听浏览器存储或后台消息。
- 当服务端在 `[clients.<key>]` 中声明扩展客户端并将其加入 `vault.webauthn.allow_clients`（或 `vault.webauthn.additional_origins`）时，扩展页面（`chrome-extension://<id>`，以及 Firefox 150+ 结合 `internal_uuid` 与 `webauthn_origin_hash` 的 `moz-extension://`）可直接原生注册和验证 Passkey：默认采用绑定当前扩展 origin 的方案 A，也支持在具备对应 host permission 时与 Dashboard 共享 `vault.webauthn.rp_id` 的方案 B（认证自动优先方案 A、回退方案 B）。当 `GET /api/v1/vault/config` 返回 `callerOriginAllowed = false` 时，Vault 页面会隐藏当前扩展页的 Passkey 注册与解锁入口，并引导使用 TOTP 或前往 Dashboard；Passkey 列表会逐条展示在当前扩展页的可用性与不可用原因。扩展同时支持跨域名 TOTP 验证码与一次性恢复码解锁 Vault 及完成 step-up。共享 Passkey 的页面仍需各自解锁。
- `just dev` 和 `just dev-extension-chrome` 通过 `pnpm dev:chrome` 启动 WXT。Chrome for Testing 使用独立的持久化目录 `apps/extension-web/.wxt/chrome-for-testing-data`，重开浏览器时仍使用相同的可执行文件和目录。每次启动使用独立的开发后台脚本地址和就绪回调地址，扩展目录及 ID 保持稳定。只有本次构建的后台服务初始化完成后才回报就绪，避免持久化目录唤醒旧后台时误判。浏览器打开后 15 秒内未收到回报，或构建完成后启动浏览器失败，命令会关闭本次实例并重试一次。再次失败时报告错误。构建失败直接报告。

### 4.5 不建议做的事情

- 不要默认后台静默双向 auto sync
- 不要把 vault 内容直接混入本地书签树

### 4.6 定时同步

手动预览和定时同步共用 `SyncPreset`。可将本次预览的设置保存为定时预设。预设记录绑定、profile、方向、跳过规则和单向替换选项。每次巡检重新读取本地子树，使用与手动预览相同的合并算法比较云端子树。角标和同步页显示两端计划操作总数及待处理冲突，待确认的包裹根也需要人工处理。临时预览不占用计划历史或正在审阅的草稿。只有启用自动应用的定时任务才会提交就绪计划、写回浏览器并确认结果。“立即扫描”始终只生成摘要。 自动应用会等待该绑定上尚可确认的手动草稿结束。 自动应用直接使用本次比较返回的计划 ID。提交前重新读取本地树并核对 SHA-256 摘要。中断的自动写回按原计划恢复。

调度：

- alarm 名为 `amagi-scheduled-scan`。设置（`preset`、`autoApply`、`enabled`、`intervalMinutes` 5–1440）与最近摘要（`lastScanAt`、`plannedChanges`、`openConflicts`、`status`、`lastError`）是 `browser.storage.local` 中互相独立的键。 缺少登录或同步预设时，摘要使用 `sign_in_required` 或 `preset_required` 状态，由界面翻译。`lastError` 只保存实际失败的诊断信息。
- 默认关闭。同步或扫描得到 `scheduled` profile 时采用其间隔，profile 变回 manual 后停止。用户在 Sync 页面设置过之后，profile 不再改变它。
- 后台每次启动时补上缺失的 alarm 和角标，已匹配的 alarm 保持不动。扫描开启或角标有内容时，应用计划后刷新数量。关闭扫描会清空摘要与角标。 切换预设时清空旧预设的摘要和角标。
- 扫描期间的 alarm、点击和状态读取共用同一次扫描。

| 状态 | 角标 | 颜色 |
| --- | --- | --- |
| 有未解决冲突 | `!`，有计划变更时附上数量 | `#B45309` |
| 预览中的计划变更 | 数量，超过 9 为 `9+` | `#4E6E6A` |
| 无计划变更及未解决冲突，或未登录 | 无 | |

扫描失败时保留原有数量与角标。宿主能力 `ScheduledSyncClient` 读取状态、立即扫描并设置调度；没有后台的宿主不提供它。

### 4.7 同步消息

- 页面调用 `LocalBookmarkSyncClient`；无法访问浏览器书签的宿主传 `null`。`listBookmarkAnchors` 在页面内读取文件夹列表，其余调用各为一条发往 background worker 的消息，会话与同步状态都由 worker 持有。
- 关联与计划消息形如 `{ type, options }`，回答为 `{ ok: true, result }`：`amagi.sync.bindings.list`、`.bindings.upsert`、`.bindings.delete`、`amagi.sync.preview`、`amagi.sync.resolve` 与 `amagi.sync.apply`。`isLocalSyncMessage` 在执行前拒绝不完整的消息，包括 `clearResolutions` 不是布尔值、`resetItemIds` 不是字符串列表的 `resolve`。
- `resolve` 把整个请求交给 `POST /sync/plans/{planId}/resolve`：逐项裁决及其自定义标题与网址、包裹目录的裁决、批量操作、`clearResolutions` 与 `resetItemIds`。
- 失败时返回 `{ status: "error", code?, message }`。页面按已知错误码翻译，其余情况显示诊断消息。`apply` 在一条消息内完成云端应用、本地应用与回执，随后刷新后台扫描。
- `amagi.sync.rebuild` 必须写明 `dryRun`，避免因默认模式而写入。
- `amagi.sync.status` 不需要会话，回答 `{ status, message }`：`idle`、`synced`、`error`，或在计划已由云端应用但此浏览器尚未完成时为 `recovery-required`。再次应用或重新预览即可完成。

---

## 5. Firefox

### 5.1 总体策略

Firefox 与 Chromium 共用 WXT 应用和 WebExtension 适配器。Firefox 构建通过 `browser_specific_settings.gecko.data_collection_permissions.required` 声明数据传输范围。登录和同步需要认证信息与书签信息。用户保存标签页或链接时，扩展还会把所选地址、页面标题或链接文字发送到用户配置的服务。后台扫描不会读取浏览历史。

安装时使用 [Firefox 内置数据同意提示](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/)，对应的最低版本为桌面 140、Android 142。该声明不授予站点访问权限。连接自托管服务时仍按来源申请权限。

### 5.2 差异处理

差异只在必要位置封装：

- bookmarks API 细节
- 权限差异
- 存储差异
- 事件兼容差异

如果差异只是 manifest、entrypoint 或构建目标差异，应优先放在 WXT config / entrypoint include-exclude / target 分支里，而不是新建一套 Firefox 专用同步实现。

### 5.3 首阶段目标

与 Chromium 版本尽量同等功能：

- load tree
- apply ops
- preview、resolve、apply 与 ack
- conflict reporting

---

## 6. Safari

### 6.1 基本立场

Safari 不作为首阶段"原生书签树完整双向同步"平台。

Safari 文件预设保留原始 URL 拼写，包括主机名大小写和显式端口。重新导出后，地址必须逐字匹配。Safari 的 HTML 导入可能丢弃分隔符，将同一目录中标题完全相同的书签合并到最后一个地址，或合并同名的同级文件夹。名为 `Bookmarks Bar` 的文件夹内容可能移到个人收藏。预检按父节点、节点类型和区分大小写的标题判断风险。相同名称本身不改变节点身份或合并规则。

### 6.2 首阶段支持目标

应优先支持以下能力：

- 当前页保存到 amagi
- 搜索 amagi 收藏
- 打开 Dashboard
- 导入/导出桥接
- vault 访问入口（若运行在受控 UI 内）

### 6.3 不承诺能力

首阶段不承诺：

- 完整读取 Safari 原生书签树
- 完整写入 Safari 原生书签树
- 与 Chromium/Firefox 一致的实时双向树同步

### 6.4 工程策略建议

首阶段仍使用 WXT/Safari Web Extension 能覆盖的能力做轻量入口。若后续需要更强原生能力，再增加 native wrapper；不要因为 WXT 支持 Safari 构建就承诺完整 Safari 原生书签树同步。

### 6.5 后续扩展路线

若未来投入更高，可研究：

- macOS app + Safari Web Extension 协作
- 导入/导出桥接
- 受控应用内管理，而不是强行控制原生书签树

---

## 7. iOS / Android 移动端

### 7.1 不以原生浏览器书签树同步为目标

移动端浏览器 API 能力不统一，也通常不适合做与桌面一致的原生树控制。

### 7.2 首阶段推荐产品形态

- 响应式 Web UI
- PWA
- 系统分享入口，经由 PWA 的 share target（见 `007-WEB-UI.md` 4.9 节）

### 7.3 可支持能力

- 浏览收藏
- 搜索
- 保存当前页（通过分享）
- 打开链接
- vault 解锁
- 查看 sync 状态（只读）

### 7.4 后续增强

若需要更强生物识别能力，可增加原生壳：

- iOS: Face ID / Touch ID
- Android: BiometricPrompt

但这不改变云端同步模型。

---

## 8. 扩展各模块的职责

### 8.1 共享同步流程

`packages/amagi-app-core/src/sync` 负责绑定、合并预览、裁决、重建映射、应用顺序和中断恢复，提供类型化的同步 API 客户端。服务端决定节点配对、合并结果和规则投影。

### 8.2 宿主能力

扩展在 `apps/extension-web/src` 下按能力组织代码。

| 目录 | 职责 |
| --- | --- |
| `bookmarks/` | 判断书签读写与分隔符支持情况、读取快照、解析原生 ID、执行本地操作 |
| `storage/` | 适配本地与会话存储，提供当前 JavaScript realm 独享的内存存储 |
| `sync/` | 定义同步消息，处理页面请求，调度扫描与自动应用。由 `createSyncStorage(storage.local)` 持久化同步状态 |
| `auth/` | 读取连接配置，按服务器和认证来源维护后台登录会话 |
| `capture/` | 读取标签页、处理右键菜单、暂存待保存的页面或链接 |
| `permissions/` | 申请具体来源的访问权限 |
| `view-session.ts` | 为刚关闭的 popup 提供保留页面与未提交内容的存储区 |

### 8.3 WXT 入口与装配

WXT 负责 manifest、入口声明和多浏览器构建。关闭 WXT 的自动导入，扩展代码显式导入所需 API，避免构建器向共享模块注入同名扩展依赖。`pages/` 为弹窗、选项页和侧栏装配共享的 `AppCore`、路由及 Effect 服务。页面按可用空间和浏览器能力调整导航与布局，弹窗可直接完成常用操作。`background/` 同步注册唤醒监听器并装配后台事件处理函数。浏览器之间的能力差异留在各自的适配器中。

---

## 9. 本地同步状态

扩展保存接入端 ID、对端 ID、最近同步结果与定时预设。按绑定保存待执行计划 ID、本地锚点、预览时的 SHA-256 摘要、是否自动触发、云端提交状态和已创建的映射。会话短期缓存在内存中。云端保存映射、已确认配对与库进度。

---

## 10. 本地操作建议

### 10.1 scan

优先用树扫描，而不是完全依赖事件流。

### 10.2 apply

使用服务端返回的明确 op 列表，不要自行"猜测最终状态"。

### 10.3 rollback

不要求完整事务式回滚，但要保证：

- apply 失败不推进 cursor
- 用户可再次 apply、重新 preview 或 rebuild

---

## 11. 浏览器端最小交付范围

### 桌面 WebExtension MVP

- 登录
- 首次使用时注册本地书签对端，引用当前安装登记的接入端。修改接入端别名不会注册对端或改变绑定。
- 读取书签树
- 关联浏览器文件夹与库文件夹
- preview
- resolve
- apply
- ack

默认先以 WXT 产出的 Chromium MV3 构建验证完整闭环，再用同一 app 输出 Firefox 构建并补足必要 compatibility override。

### Safari MVP

- 保存当前页
- 打开 dashboard
- 搜索收藏
- 只读访问基础列表
- 不做完整树同步承诺

---

## 12. 风险清单

### 12.1 用户手动改动本地树

会导致 mapping 失配，需要 rebuild。rebuild 只改写服务端的映射：`rebuildPeerMappings` 发送整棵本地树，并丢弃基于旧映射预览的待处理计划；云端已应用的计划仍须在此完成，因此保留。dry run 不丢弃任何内容。

### 12.2 平台 API 差异

不要让共享逻辑依赖某一平台特性。

### 12.3 本地存储不可靠

所有关键状态最终都必须可由服务端恢复。

### 12.4 vault 泄露风险

不要把 vault 内容缓存进普通扩展本地状态，除非有非常明确的安全设计。

---

[English](../en/006-BROWSER-ADAPTERS.md) | [中文](006-BROWSER-ADAPTERS.md)
