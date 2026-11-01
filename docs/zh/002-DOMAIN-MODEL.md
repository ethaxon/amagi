# 002-DOMAIN-MODEL

## 1. 本文档目的

本文档定义 amagi 的核心领域模型，包括：

- 用户、接入端、同步对端
- library、node、metadata
- policy 与 sync profile
- revision、cursor、conflict
- vault 与 unlock session

数据库落地见 `003-DATABASE.md`。
API 表达见 `004-API.md`。

---

## 2. 领域视图

amagi 领域可以分为六个子域：

1. identity
2. content
3. sync
4. policy
5. vault
6. audit

---

## 3. Identity 子域

### 3.1 User

表示 amagi 书签管理领域中的一个 owner。

`User` 是收藏、设备、sync profile、vault unlock 等领域对象的归属主体。它不等同于 OIDC provider 的账号，也不直接保存 OIDC claim key。

关键属性：

- `user_id`
- `email`
- `display_name`
- `created_at`
- `status`

职责：

- 拥有 library
- 拥有接入端
- 拥有 sync profile
- 发起 vault 解锁
- 对自己的数据做 CRUD 与同步

### 3.2 AuthUser

表示认证层面的 amagi 账号主体。

说明：

- 初期可以与 `User` 一对一
- 仍应拥有独立稳定 ID
- 不应假定一个认证主体只能绑定一个 OIDC 来源
- 不应把 OIDC claim 直接塞进领域 `User`

### 3.3 OidcAccountBinding

表示外部 OIDC 账号与 amagi 认证主体 / 领域 owner 的绑定关系。

关键属性：

- `binding_id`
- `auth_user_id`
- `user_id`
- `oidc_source`
- `oidc_subject`
- `oidc_identity_key`
- `claims_snapshot_json`
- `last_seen_at`

约束：

- `(oidc_source, oidc_identity_key)` 必须唯一
- `oidc_subject` 必须始终结构化保存，供后续 bearer token principal resolution 使用
- `oidc_identity_key` 由 `oidc_identity_claim` 决定，因此不固定等于 OIDC `sub`
- 后续可支持一个用户绑定多个 OIDC 来源或多个外部账号
- `claims_snapshot_json` 只用于审计、排障和显示辅助，不作为授权唯一依据

应用认证主体 `AmagiPrincipal` 由 `ExternalOidcIdentity` + `AuthUser` + `User` 解析得到。它表示 amagi 应用层的已绑定 principal，而不是 SecurityDept 的基础 authenticated principal 别名；vault access 仍需独立 unlock / authorization 决策。

### 3.4 接入端 Spoke

一个 Dashboard 站点配置或一次扩展安装对应一个接入端。服务端以用户、应用标识和本地持久化的安装 UUID 识别接入端，并分配独立的 Spoke UUID。平台和浏览器家族用于展示与规则匹配。Dashboard 登录即可登记，无需创建本地书签树。

### 3.5 同步对端 SyncPeer 与一次性传输

对端模板提供可编辑的默认值。从 Safari 模板创建两次会得到两个对端 UUID。本机引用按所有者、接入端和本地存储键解析到一个对端，也可关联已有未绑定对端。文件传输可选择同一个对端，操作文件的应用单独登记。显示名、声明的浏览器、Profile 标签、设备标签和备注由用户维护，最近一次登记观察到的环境另行保存。


同步对端是长期参与同步的来源或目标。接入端和本地存储键用于选定对端。复制、恢复或导入书签都可能更换或复用原生 ID。浏览器与 Profile 信息描述最近一次观察；库游标只跟踪已确认的云端进度。只有属于同一绑定、且本次观察仍能对应的已确认节点配对，才为逐字段合并提供历史依据。

对端名称依次取独立昵称、所绑定接入端的展示名、解绑时冻结的名称。重新绑定保留对端 UUID 和云端进度。预览和审计保存事件发生时的名称快照。一次性传输记录操作接入端、来源和目标；文件、原生书签与库内目录各自描述数据位置。

---

## 4. Content 子域

### 4.1 Library

`NormalLibrary` 与 `VaultLibrary` 的 `kind` 分别为 `normal` 和 `vault`。它们共享表、树算法与修订机制。只有普通库能参与同步和文件传输。解锁只改变私密库的访问权限，不改变资源种类。搜索和 URL 查重用 `libraryKind` 指明结果归属。

表示一个逻辑收藏空间。

核心属性：

- `library_id`
- `owner_user_id`
- `kind`
- `name`
- `visibility_policy_id`

其中 `kind` 至少包括：

- `normal`
- `vault`

约束：

- `normal` library 可参与普通同步
- `vault` library 默认不参与普通同步，访问需 unlock

### 4.2 Node

表示收藏树中的一个节点。

节点类型：

- `folder`
- `bookmark`
- `separator`

核心属性：

- `node_id`
- `library_id`
- `parent_id`
- `node_type`
- `title`
- `sort_key`
- `is_deleted`
- `created_at`
- `updated_at`

补充：

- `bookmark` 节点具有 `url`
- `folder` 节点可包含子节点
- `separator` 节点无 URL

### 4.3 BookmarkMeta

表示附着于书签或文件夹的富元数据。

可包含：

- `description`
- `tags`
- `canonical_url`
- `page_title`
- `favicon_asset_id`
- `reading_state`
- `starred`
- `extra_json`

说明：

- 元数据不应与核心节点表过度耦合
- 首阶段不要求完整爬取与归档

书签节点视图的 `meta` 始终包含 `description`、`tags`、`starred` 和 `readingState`。缺少元数据行时，备注和阅读状态默认为 null，标签为空列表，星标默认为 false。用户可以修改普通库中未删除的书签和非根文件夹。标签去除首尾空白并转为小写，再按首次出现顺序去重。阅读状态可为 `unread`、`reading`、`archived` 或 null。

更新元数据会推进库的 revision clock。同步 profile 根据当前元数据评估 `tag` 规则。元数据本身不会生成原生浏览器书签操作。

### 4.4 持久化契约

bookmark 领域实现位于 `packages/amagi-bookmarks`，遵循以下契约：

- 普通库（`kind=normal`）通过 `POST /api/v1/libraries` 创建（传入 `kind=vault` 会返回 `vault_not_supported`）；私密库（`kind=vault`）通过 `POST /api/v1/vault/libraries` 创建。库支持重命名与删除，并保证每位用户至少保留一个普通库（`409 last_normal_library`）。
- 创建 library 时会创建 root folder node，`parent_id=null`、`node_type=folder`、`sort_key=root`，并写入初始 revision。
- 库树响应 使用 flat adjacency list；UI / sync adapter 后续自行组树。
- `bookmark` 必须提供非空 URL，文件夹和分隔符没有 URL。服务端将去除首尾空白后的输入存入 `url`，将匹配键存入 `url_normalized`。匹配键将 scheme 和 host 转为小写，去掉 HTTP 的 80 端口或 HTTPS 的 443 端口，保留非默认端口、路径大小写、查询串和片段。对不透明或无法解析的地址，保留去除首尾空白后的值，并将合法的 scheme 前缀转为小写。HTML 导入与重复书签治理均使用同一匹配键。
- delete 是 logical delete，设置 `is_deleted=true`；restore 默认仅恢复目标 node 自身（`recursive=false`），传入 `recursive=true` 时会在单事务内自顶向下递归恢复其所有已删除后代节点。
- root node 不允许通过业务 API 更新、移动或删除。
- 普通 create node 必须指定同 library 内未删除的 folder parent；移动时禁止移动到自身或 descendant 下。

---

## 5. Tree 模型约束

### 5.1 单 parent 树结构

每个 node 仅有一个 `parent_id`。
不支持多父引用。

### 5.2 稳定排序

同级节点按 `sort_key` 字典序排列。同步使用分数索引（Fractional Indexing），以可变长度的 Base-62 键在相邻节点之间分配新位置，通常可保留未移动节点的排序键。旧排序键无法容纳目标顺序时，可为该组同级节点重新分配键。浏览器以从零开始的同级索引表达相同顺序。

### 5.3 逻辑删除

节点删除采用逻辑删除，并保留 tombstone。
理由：

- 支持增量同步
- 支持冲突恢复
- 支持多客户端校正

### 5.4 路径不是主键

folder path 只是一种显示/匹配语义，不应作为实体主标识。

---

## 6. Policy 子域

### 6.1 SyncProfile

定义某类同步行为的配置集合。

关键属性：

- `profile_id`
- `user_id`
- `name`
- `mode`
- `default_direction`
- `conflict_policy`
- `enabled`

其中 `mode` 至少包括：

- `manual`
- `scheduled`
- `auto`

首阶段默认推荐 `manual`。

### 6.2 SyncTargetSelector

定义 profile 面向哪些目标。

可按以下维度匹配：

- platform
- spoke_type
- spoke_id
- browser_family
- peer_id

### 6.3 SyncRule

定义对内容的 include / exclude / readonly 裁剪规则。

关键属性：

- `rule_order`
- `action`
- `matcher_type`
- `matcher_value`
- `options`

`action` 至少包括：

- `include`
- `exclude`
- `readonly`

`matcher_type` 可包括：

- `folder_id`
- `folder_path`
- `library_kind`
- `tag`

说明：

- profile 对 target 生效
- rule 对 content 生效
- 二者组合形成 projection

---

## 7. Sync 子域

### 7.1 Revision

表示服务端有序变更事件。

关键属性：

- `rev_id`
- `library_id`
- `node_id`
- `actor_type`
- `actor_id`
- `op_type`
- `payload`
- `logical_clock`
- `created_at`

说明：

- revision 是同步增量的基础
- 不是所有 UI 事件都要一一暴露给用户，但必须可用于调试与同步
- 每个 bookmark tree mutation 都写入 `node_revisions`，`actor_type=user`，`actor_id` 为已绑定 amagi `user_id`。

### 7.2 LibraryHead

表示某个 library 当前的全局逻辑时钟。

关键属性：

- `library_id`
- `current_revision_clock`

当前实现通过同一 transaction 内的 `library_heads.current_revision_clock = current_revision_clock + 1 ... RETURNING` 推进 clock，随后用推进后的 clock 写入 `node_revisions.logical_clock`。`library.create` 初始推进到 `1`。

### 7.3 SyncCursor

表示某 SyncPeer 对某 Library 已同步到的位置。

关键属性：

- `peer_id`
- `library_id`
- `last_applied_clock`
- `last_sync_at`

### 7.4 Client Mapping

表示服务端节点与客户端本地节点之间的映射关系。

关键属性：

- `peer_id`
- `server_node_id`
- `client_external_id`
- `last_seen_hash`

说明：

- 浏览器本地 node id 只在本客户端上下文中有效
- 必须通过单独映射表桥接

### 7.5 Conflict

两侧发生分歧时，合并计划项展示相关值、冲突类型和可用裁决。未解决的硬冲突阻止应用。按 owner 隔离的同步冲突记录有自己的解决状态，可记录已执行的动作。见[冲突处理](005-SYNC.md#10-冲突处理)。

### 7.6 SyncPeerBinding

绑定归属当前用户，连接一个同步对端的原生文件夹或根节点与普通库内的一个文件夹子树。绑定保存本地锚点 ID 与标题、云端根、可选 profile、同步方向及启用状态。同一同步对端的同一本地锚点最多对应一条绑定。两端根节点为其后代提供结构上下文。重新绑定可将本地锚点移到现有的内层目录，并保留云端节点身份。

### 7.7 SyncBindingObservation

每条绑定最多有一份已确认的基线快照。基线时钟和配对节点记录描述最近一次成功 ack 时的两端状态。记录连接云端 UUID 与原生 ID，并保存两端各自的内容、父节点和顺序，以及云端指纹。单向绑定因此可在同一时钟保留本地和云端的不同版本。已确认的基线也可以为空。

### 7.8 SyncMergePlan

持久化的计划记录单条绑定的输入快照、投影、基线与云端时钟、对齐证据、合并结果与操作，以及用户裁决。计划项优先以云端身份标识，纯本地节点使用原生身份。草稿含未解决的硬冲突，待应用计划可由用户确认，已应用或已确认计划保留结果供重试。未应用的计划可以过期。首次成功应用时记录提交时间。见[子树对齐与应用](005-SYNC.md#9-子树对齐与应用)。

---

## 8. Vault 子域

### 8.1 VaultLibrary

一个私密库有自己的库 ID。Vault 管理凭证与授权，没有单独的容器 ID。

特点：

- 读取需要 unlock
- 默认不参与普通同步
- 普通搜索默认不可见
- 解锁状态有 TTL

### 8.2 VaultUnlockSession

授权绑定用户、私密库和本次登录的客户端上下文。每个私密库独立解锁。

关键属性：

- `unlock_session_id`
- `user_id`
- `library_id`
- `auth_context`
- `acr`
- `amr`
- `expires_at`

### 8.3 VaultAccessPolicy

定义访问 vault 所需条件。

可包含：

- 最低 `acr`
- 允许的 `amr`
- unlock TTL
- 是否要求 WebAuthn assertion
- 是否允许记住本设备一段时间

---

## 9. Audit 子域

至少记录以下行为：

- 用户登录
- step-up auth
- vault unlock
- node create/update/move/delete/restore
- profile/rule 变更
- sync apply
- conflict resolution

审计与工程日志分开。
审计应能按 user / spoke / sync peer / library 检索。

审计活动流按 owner 隔离，包含元数据更新、HTML 导入应用、同步计划应用和确认、冲突处理及映射重建。审计与对应操作一起提交。重复的 apply 或 ack 返回原结果，每项操作只写入一条审计事件。

---

## 10. 核心不变量

### 10.1 云端节点必须稳定标识

`server_node_id` 一旦分配，不因客户端变化而重建。

### 10.2 Vault 默认不可落入普通同步流

除非专门设计并明确授权，否则 vault 内容不得出现在 normal projection 中。

### 10.3 Projection 不是完整视图

某客户端看到的内容可能只是 library 的一部分。
因此本地树缺失不等于云端删除。

### 10.4 Revision 必须有序

每个 library 内的 revision clock 必须单调增长。

### 10.5 Cursor 只能前进或重建

正常情况下 cursor 不应回退。
若需重建，应显式触发 reindex/resync 流程。

---

## 11. 领域操作列表

### 11.1 内容操作

- create folder
- create bookmark
- update title/url/meta
- move node
- reorder siblings
- delete node
- restore node

### 11.2 同步操作

- 选择或注册同步对端
- 读取对端子树并预览合并
- 解决冲突并确认计划
- 写回并提交计划回执
- 重建映射

### 11.3 策略操作

- create profile
- attach target selector
- add rule
- reorder rule
- enable / disable profile

### 11.4 安全操作

- login
- register passkey
- step-up auth
- unlock vault
- revoke unlock session

---

[English](../en/002-DOMAIN-MODEL.md) | [中文](002-DOMAIN-MODEL.md)
