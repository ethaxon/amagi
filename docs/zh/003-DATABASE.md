# 003-DATABASE

## 1. 本文档目的

本文档给出 amagi 的推荐数据库模型。
它不是最终 SQL DDL，但应作为建表与迁移的设计基线。

领域定义见 `002-DOMAIN-MODEL.md`。
API 见 `004-API.md`。

---

## 2. 总体原则

### 2.1 PostgreSQL 为主库

首阶段所有核心状态都放在 PostgreSQL：

- 用户与设备
- library 与 nodes
- revisions
- policies
- cursors
- vault unlock
- audit

### 2.2 避免过度 JSON 化

核心实体字段应结构化建模。
`jsonb` 仅用于：

- 低频扩展字段
- capability 描述
- 变化 payload
- 审计上下文

### 2.3 逻辑删除与 revision 并存

节点实体保留 `is_deleted`
同时使用 `node_revisions` 记录事件化历史。

### 2.4 优先显式索引

同步、搜索、路径匹配、目标匹配都会依赖索引。
不要等性能出问题再补索引策略。

### 2.5 迁移实现约定

1. 常规 CRUD 使用 SeaORM Entity 和 ActiveModel。联表查询、带 `RETURNING` 的原子更新和测试数据准备使用实体列或共享的 `DeriveIden` 定义，运行时值通过参数绑定。
2. 迁移通过 `SchemaManager` 执行 SeaQuery 的表、外键和索引定义。默认值、检查约束、GIN 索引表达式和 RLS 谓词也用 AST 构造。PostgreSQL 函数和运算符可以作为表达式节点。
3. 仅在构造器难以表达的 PostgreSQL 命令中使用 `execute_unprepared`，例如角色授权、RLS 策略 DDL 和 PL/pgSQL 触发器。动态标识符由 `PostgresQueryBuilder::prepare_iden` 转义，谓词由 `prepare_expr` 渲染。命令语法要求字面量时使用 PostgreSQL 的值渲染器。依赖 PostgreSQL 专有语法的复杂递归查询可局部保留 SQL，注明原因并绑定输入参数。

`amagi-db-migration` 提供迁移库 API 和 `up` / `down` 命令。Compose 和开发环境由 API 启动时调用同一套迁移。首条迁移在配置了受管应用账号密码时创建受限登录并授权，RLS 集成测试走同一路径。

`schema.rs` 提供 UUIDv7 主键、JSONB 与数组默认值、索引的辅助函数。`rls.rs` 使用 SeaQuery 构造所有者谓词并生成 PostgreSQL RLS 策略。

初始迁移 `m20261201_000001_initial_schema` 创建第 3–8 节描述的数据库结构，包括 favicon 资源、Passkey 凭据、Vault TOTP 凭据和恢复码。

独立的扩展设计，不是核心迁移的前置条件：

- `vault_keys`
- closure table / materialized path 加速结构
- archive assets / `node_assets`
- team sharing / ACL 表

当前数据库连接与生命周期行为：

- API server 启动时通过 `amagi_db::DatabaseService::initialize()` 读取 typed `DatabaseConfig`。
- `database.url` 未配置时，服务以 no-db mode 启动；`/api/healthz` 返回 `database.state=not_configured`，`/api/readyz` 返回 `503`。
- `database.url` 指定应用连接，可以通过 `database.password` 单独提供密码。连接池参数可通过 `database.max_connections`（默认 `20`）、`database.min_connections`（默认 `2`）、`database.acquire_timeout_seconds`（默认 `10`）、`database.idle_timeout_seconds`（默认 `300`）与 `database.max_lifetime_seconds`（默认 `1800`）配置；应用连接默认关闭 `sqlx_logging`，避免在 `INFO` 级别逐条输出 SQL 日志。
- `database.auto_migrate=true` 时，`amagi-db` 调用 `amagi-db-migration` 应用待迁移项。若配置了 `database.migration_url`，启动时先用该地址和可选的 `database.migration_password` 迁移，再建立应用连接。Compose 在此模式下使用 `amagi` 登录，并将 `database.password` 交给首条迁移。只配置 `database.url` 的开发环境，直接使用该连接迁移。
- auto-migrate 或连接失败不会把 database URL 放进错误消息；API server 只暴露脱敏状态，例如 `connection_failed`、`migration_failed`。
- Readiness 检查会 ping PostgreSQL，并确认 `public.users` 和 `public.webauthn_credentials` 存在。

配置加载、环境变量映射和 bool-like 解析规则以 `009-REPOSITORY-AND-DELIVERY.md` 为准。database URL 与 OIDC client secret 一样属于 secret，不能通过 `Debug`、诊断日志或错误消息明文输出。

### 2.6 ID 生成策略

PostgreSQL 19 提供原生 `uuidv7()`。服务端生成的稳定实体 ID 应使用 `uuid primary key default uuidv7()`，避免后续大规模主键默认值迁移，并改善 btree index locality。

以下字段不生成新 ID，因此不应加 `uuidv7()` 默认值：

- 共享主键 / 外键镜像，例如 `bookmark_meta.node_id`、`library_heads.library_id`
- composite primary key 成员，例如 `sync_cursors.peer_id`、`sync_cursors.library_id`
- 纯引用字段，例如 `spoke_id`、`library_id`、`user_id`

### 2.7 Row-level Security 基线

owner-scoped 表必须从初始迁移开始启用 PostgreSQL RLS。应用查询层仍要显式过滤 owner，但不能把业务层过滤作为唯一安全边界。

推荐约定：

- 每个请求事务设置 `amagi.current_user_id`
- 普通用户策略通过 `current_setting('amagi.current_user_id', true)::uuid` 匹配 owner 字段
- 未设置当前用户时默认不可见 / 不可写
- service/admin 维护路径必须有明确角色或连接池隔离，并在代码和文档中说明
- `oidc_account_bindings` 在 principal 尚未解析出 `user_id` 前，可额外使用 `amagi.auth_oidc_source`、`amagi.auth_oidc_subject` 与 `amagi.auth_oidc_identity_key` 进行 select-only lookup；该能力只服务于 auth binding repository / 后续 bearer principal resolution，不替代 owner-scoped RLS

当前事务上下文 helper 位于 `packages/amagi-db/src/rls.rs`：

- `CurrentUserId` 使用 typed `Uuid`，不接受空字符串或非 UUID。
- `set_current_user_id()` 在 `DatabaseTransaction` 内调用 `set_config('amagi.current_user_id', ..., true)`，使用 transaction-local 语义。
- `AuthLookupIdentity` / `set_auth_lookup_identity()` 在 principal 解析前设置 `amagi.auth_oidc_source`、`amagi.auth_oidc_subject` 与可选的 `amagi.auth_oidc_identity_key`，供 `oidc_account_bindings` 的 select-only lookup policy 使用。
- 应用查询和迁移中的策略复用 `amagi-db-migration/src/session.rs` 定义的配置键和 SeaQuery 表达式。
- helper 只是数据库侧隔离契约；repository/query 仍必须显式附带 owner filter。

RLS 至少覆盖 owner-scoped 核心表：`users`、`auth_users`、`oidc_account_bindings`、`spokes`、`sync_peers`、`libraries`、`bookmark_nodes`、`bookmark_meta`、`library_heads`、`node_revisions`、`sync_cursors`、`peer_node_mappings`、`sync_peer_bindings`、`sync_binding_observations`、`sync_merge_plans`、`sync_conflicts`、`sync_profiles`、`sync_profile_targets`、`sync_profile_rules`、`vault_unlock_sessions`、`webauthn_credentials`、`vault_totp_credentials`、`vault_recovery_codes`、`audit_events`、`favicon_assets`。

owner 比较和嵌套 `EXISTS` 由 SeaQuery 表达，`rls.rs` 负责 PostgreSQL policy DDL。对每一张 owner-scoped 表，在真实 PostgreSQL 上检查策略存在，且 `relrowsecurity` 和 `relforcerowsecurity` 均已启用。新增表也必须满足此条件，不能只检查 policy 总数。

---

## 3. 身份与终端

### 3.1 `users`

建议字段：

- `id uuid primary key default uuidv7()`
- `email text null`
- `display_name text null`
- `status text not null`
- `created_at timestamptz not null`
- `updated_at timestamptz not null`

说明：

- `users` 表示书签管理领域 owner
- 不在 `users` 本表保存 OIDC `sub` 或其他外部 claim key
- OIDC 与用户的绑定通过 `oidc_account_bindings` 表表达

索引建议：

- index on `email`

### 3.2 `auth_users`

建议字段：

- `id uuid primary key default uuidv7()`
- `user_id uuid not null unique references users(id)`
- `status text not null`
- `created_at timestamptz not null`
- `updated_at timestamptz not null`

说明：

- `auth_users` 是认证层主体
- 初期可以与 `users` 一对一
- 仍应保留独立 ID，避免把认证账号与书签领域 owner 永久绑死

### 3.3 `oidc_account_bindings`

建议字段：

- `id uuid primary key default uuidv7()`
- `auth_user_id uuid not null references auth_users(id)`
- `user_id uuid not null references users(id)`
- `oidc_source text not null`
- `oidc_subject text not null`
- `oidc_identity_key text not null`
- `claims_snapshot_json jsonb not null default '{}'::jsonb`
- `last_seen_at timestamptz null`
- `created_at timestamptz not null`
- `updated_at timestamptz not null`

约束建议：

- unique `(oidc_source, oidc_identity_key)`

索引建议：

- index on `(auth_user_id)`
- index on `(user_id)`
- index on `(oidc_source, oidc_subject)`

说明：

- `oidc_subject` 必须结构化保存，不依赖 `claims_snapshot_json` 反查协议主体
- `oidc_identity_key` 由 `oidc_identity_claim` 决定，因此不假定 OIDC 关联 key 一定是 `sub`
- 一个用户后续可以绑定多个 OIDC 来源或多个外部账号
- `claims_snapshot_json` 只保存必要快照用于审计、排障和显示辅助，不保存 raw token 或 client secret
- `claims_snapshot_json` 不是授权 lookup 的唯一依据
- repository lookup 路径当前按 `(oidc_source, oidc_identity_key)` 命中唯一 binding；同时保留按 `(oidc_source, oidc_subject)` 的结构化 lookup 能力，供后续 OAuth resource server principal resolution 使用
- 初次 lookup 使用独立 auth lookup session contract，binding 落地后恢复 owner-scoped `amagi.current_user_id`

### 3.4 `spokes`

每个安装在 `(user_id, client_app, installation_id)` 下唯一。接入端保存环境、展示名、可选昵称和最近活动时间。

### 3.5 `sync_peers`

每个对端有独立主键和 `owner_user_id`。可空的 `spoke_id` 与 `local_store_key` 在绑定期间唯一确定本地树。浏览器家族、宿主 Profile 和能力保存登记时最近一次观察值；历史计划和审计在写入时冻结浏览器家族。仅使用文件的对端，其接入端和存储键均为空。声明的浏览器、Profile 标签、设备标签和备注独立于登记观察值。`custom_name` 保存可选覆写，`last_known_name` 在解绑时冻结。RLS 直接检查对端所有者。预览与审计在写事务中保存 `resolved_name_snapshot`。

---

## 4. 收藏内容

### 4.1 `libraries`

建议字段：

- `id uuid primary key default uuidv7()`
- `owner_user_id uuid not null references users(id)`
- `kind text not null`
- `name text not null`
- `visibility_policy_id uuid null`
- `created_at timestamptz not null`
- `updated_at timestamptz not null`

约束建议：

- `kind in ('normal', 'vault')`

索引建议：

- index on `(owner_user_id, kind)`

### 4.2 `bookmark_nodes`

建议字段：

- `id uuid primary key default uuidv7()`
- `library_id uuid not null references libraries(id)`
- `node_type text not null`
- `parent_id uuid null references bookmark_nodes(id)`
- `sort_key text not null`
- `title text not null`
- `url text null`
- `url_normalized text null`
- `content_hash text null`
- `is_deleted boolean not null default false`
- `created_at timestamptz not null`
- `updated_at timestamptz not null`

约束建议：

- `node_type in ('folder', 'bookmark', 'separator')`
- `url is not null` only when `node_type='bookmark'`
- root folder 约定应在 domain 层控制

索引建议：

- index on `(library_id, parent_id, is_deleted)`
- index on `(library_id, url_normalized)`
- index on `(library_id, node_type, is_deleted)`

说明：

- 若需要路径加速，可另建 closure table 或 materialized path 字段
- 首阶段不必提前引入 closure table，除非规则匹配路径成为性能瓶颈

### 4.3 `bookmark_meta`

建议字段：

- `node_id uuid primary key references bookmark_nodes(id)`
- `description text null`
- `tags text[] not null default '{}'`
- `canonical_url text null`
- `page_title text null`
- `favicon_asset_id uuid null`
- `reading_state text null`
- `starred boolean not null default false`
- `extra_json jsonb not null default '{}'::jsonb`
- `updated_at timestamptz not null`

索引建议：

- gin index on `tags`
- index on `starred`

元数据 patch 只更新提供的字段，缺少元数据行时创建一行。同一事务刷新节点时间戳、推进 library head，并写入 `node.meta.update` revision 和 `bookmark.meta.update` 审计事件。

### 4.4 `favicon_assets`

PostgreSQL 缓存通过校验的光栅图标。字段包括 `id uuid primary key default uuidv7()`、`owner_user_id uuid not null references users(id) on delete cascade`、`sha256 text`（64 位小写十六进制）、`content_type text`、`byte_size integer`、`bytes bytea`，以及默认取当前时间的 `created_at` 和 `updated_at`（均为 `timestamptz`）。字节数必须和实际载荷一致，范围为 1–262,144。允许的 MIME 为 `image/png`、`image/x-icon`、`image/vnd.microsoft.icon`、`image/webp`、`image/gif` 和 `image/jpeg`。

唯一索引 `uq_favicon_assets_owner_sha256` 对同一所有者的相同字节去重。`favicon_assets_owner_isolation` 按事务中的所有者隔离，同时启用并强制执行 RLS。可空的 `bookmark_meta.favicon_asset_id` 由应用维护引用关系。同一所有者的多个库可以共用资产，删除库后资产仍可复用。

补全成功时，资产、元数据、`node.meta.update` revision、library head 和 `bookmark.meta.enriched` 审计事件在同一事务提交。服务先完成外部请求，再开启写事务重新校验存活节点和 URL。

---

## 5. 版本与同步

### 5.1 `library_heads`

建议字段：

- `library_id uuid primary key references libraries(id)`
- `current_revision_clock bigint not null`
- `updated_at timestamptz not null`

### 5.2 `node_revisions`

建议字段：

- `rev_id uuid primary key default uuidv7()`
- `library_id uuid not null references libraries(id)`
- `node_id uuid not null references bookmark_nodes(id)`
- `actor_type text not null`
- `actor_id uuid null`
- `op_type text not null`
- `payload_json jsonb not null`
- `logical_clock bigint not null`
- `created_at timestamptz not null`

约束建议：

- unique `(library_id, logical_clock)`

索引建议：

- index on `(library_id, logical_clock)`
- index on `(node_id, logical_clock)`
- index on `(actor_type, actor_id)`

说明：

- `payload_json` 用来表达 update/move/delete 等增量信息
- 库修订查询直接读取 `node_revisions`。同步预览以当前子树为输入。

持久化契约：

`packages/amagi-db/src/entities/` 为内容与 revision 表（`libraries`、`bookmark_nodes`、`bookmark_meta`、`favicon_assets`、`library_heads`、`node_revisions`）提供 SeaORM Entity / ActiveModel。书签仓储用一条 SeaQuery `UPDATE … RETURNING` 原子推进 revision clock。每个 owner-scoped bookmark service 方法均在事务内调用 `set_current_user_id(...)`，并以 PostgreSQL RLS 作为数据库兜底边界。

### 5.3 `sync_cursors`

建议字段：

- `peer_id uuid not null references sync_peers(id)`
- `library_id uuid not null references libraries(id)`
- `last_applied_clock bigint not null`
- `last_sync_at timestamptz null`
- `updated_at timestamptz not null`

主键建议：

- primary key `(peer_id, library_id)`

### 5.4 `peer_node_mappings`

建议字段：

- `peer_id uuid not null references sync_peers(id)`
- `server_node_id uuid not null references bookmark_nodes(id)`
- `client_external_id text not null`
- `last_seen_hash text null`
- `updated_at timestamptz not null`

主键建议：

- primary key `(peer_id, server_node_id)`

额外唯一约束建议：

- unique `(peer_id, client_external_id)`

说明：

- 本表非常关键
- 不允许直接拿本地 node id 代替服务端 node id

### 5.5 对端树输出

一次性对端具有 `transient` 标记，仅持久对端出现在可复用列表。所有格式通过 `sync_merge_plans` 保存预览、裁决及应用后的输出。

### 5.6 `sync_conflicts`

建议字段：

- `id uuid primary key default uuidv7()`
- `peer_id uuid not null references sync_peers(id)`
- `library_id uuid not null references libraries(id)`
- `conflict_type text not null`
- `state text not null`
- `summary text not null`
- `details_json jsonb not null`
- `created_at timestamptz not null`
- `resolved_at timestamptz null`
- `resolved_by uuid null references users(id)`

索引建议：

- index on `(peer_id, state)`
- index on `(library_id, state)`

请求执行冲突动作时，同一事务保存动作的副作用、解决结果、`details_json.executedAction` 及 `sync.conflict.resolved` 审计事件。

### 5.7 `sync_peer_bindings`

保存 owner、同步对端、库、可选 profile、云端子树根、本地锚点 ID 与标题、方向、启用状态及时间戳。`(peer_id, local_anchor_external_id)` 唯一索引支持绑定 upsert。`(owner_user_id, peer_id, library_id)` 索引用于按 owner 查找绑定。删除 profile 后清空该可选引用。

### 5.8 `sync_binding_observations`

主键 `binding_id` 同时是绑定外键。该行保存 `owner_user_id`、`base_clock`、`nodes_json` 中的配对节点状态和 `updated_at`。Ack 在协调映射和推进 cursor 的同一事务中替换此快照。

### 5.9 `sync_merge_plans`

记录 owner、绑定、客户端、库、profile、方向、基线与云端时钟、状态、过期时间及时间戳。`inputs_json`、`resolutions_json` 和 `plan_json` 分别保存输入树、裁决和计算结果。`apply_result_json` 缓存 apply 与 ack 的结果。首次成功应用时设置可空的 `applied_at`。删除绑定会级联删除其计划和基线快照。

计划查询与同步预览历史使用 `(owner_user_id, binding_id, created_at DESC)`、`(owner_user_id, status, expires_at)` 和 `(owner_user_id, created_at DESC)` 索引。

初始迁移为绑定、快照和计划创建 `updated_at` 触发器并强制执行 owner RLS。策略核验事务内当前 owner 和关联资源的归属，绑定策略额外限制云端根节点必须属于选定的库。

---

## 6. 策略

### 6.1 `sync_profiles`

建议字段：

- `id uuid primary key default uuidv7()`
- `user_id uuid not null references users(id)`
- `name text not null`
- `mode text not null`
- `schedule_interval_minutes integer null`
- `default_direction text not null`
- `conflict_policy text not null`
- `enabled boolean not null default true`
- `created_at timestamptz not null`
- `updated_at timestamptz not null`

约束建议：

- `mode in ('manual', 'scheduled', 'auto')`
- `ck_sync_profiles_schedule_interval` 允许 `NULL` 或 5 到 1440 分钟。API 为 manual profile 保存 `NULL`，新 scheduled profile 默认 30 分钟。应用迁移后，已有记录的间隔初始为 `NULL`。

### 6.2 `sync_profile_targets`

建议字段：

- `id uuid primary key default uuidv7()`
- `profile_id uuid not null references sync_profiles(id)`
- `platform text null`
- `spoke_type text null`
- `spoke_id uuid null references spokes(id)`
- `browser_family text null`
- `peer_id uuid null references sync_peers(id)`
- `created_at timestamptz not null`

说明：

- 一条 target selector 可是宽匹配，也可是精确匹配
- 匹配优先级与冲突处理应在 policy 层定义

### 6.3 `sync_profile_rules`

建议字段：

- `id uuid primary key default uuidv7()`
- `profile_id uuid not null references sync_profiles(id)`
- `rule_order integer not null`
- `action text not null`
- `matcher_type text not null`
- `matcher_value text not null`
- `options_json jsonb not null default '{}'::jsonb`
- `created_at timestamptz not null`
- `updated_at timestamptz not null`

约束建议：

- `action in ('include', 'exclude', 'readonly')`

索引建议：

- index on `(profile_id, rule_order)`

---

## 7. Vault 与安全

### 7.1 `vault_unlock_sessions`

`auth_context_json.vaultContext` 记录解锁时的随机 UUID。受保护的读取与写入同时匹配该值、用户、库与授权有效期。主动锁定按用户和库撤销所有上下文的授权。

会话关联 `user_id` 和 `library_id`，由 `vault_unlock_sessions_owner_isolation` 同时约束用户和库的归属。仅 `revoked_at IS NULL AND expires_at > statement_timestamp()` 的会话允许访问。索引使用 `(user_id, library_id, expires_at)`。

WebAuthn 解锁记录 `auth_context_json.authMethod = "webauthn"`、`acr = "phr"`、`amr = ["hwk", "user"]`；TOTP 解锁记录 `authMethod = "totp"`、`acr = "aal2"`、`amr = ["otp"]`；恢复码解锁记录 `authMethod = "recovery_code"`、`acr = "aal2"`、`amr = ["recovery"]`，均记录创建与过期时间。主动锁定为当前用户在该库的全部有效会话写入 `revoked_at`。

### 7.2 `webauthn_credentials`

- `id uuid primary key default uuidv7()`，`user_id uuid not null references users(id) on delete cascade`
- `credential_id bytea not null unique`，全局唯一；`public_key bytea not null`，保存 DER 公钥
- `passkey_json jsonb not null`，保存验证断言所需的序列化 Passkey；`sign_count bigint not null default 0`
- `transports text[] not null default '{}'`，`aaguid uuid null`，`nickname text null`
- `rp_id text null` 和 `origin text null` 记录凭据注册时绑定的 RP ID 与 origin。读取到 `NULL` 时使用配置中的 `vault.webauthn.rp_id` 与 `vault.webauthn.rp_origin`。
- `created_at timestamptz not null`，`updated_at timestamptz not null`，更新触发器自动刷新 `updated_at`

`webauthn_credentials_owner_isolation` 强制按 `user_id` 执行 RLS，`(user_id, created_at)` 索引支持按用户列出凭据，`(user_id, rp_id)` 索引支持按当前 RP ID 筛选可用凭据。

### 7.3 `vault_totp_credentials`

每个用户最多一条激活的 RFC 6238 TOTP 凭据：

- `user_id uuid primary key references users(id) on delete cascade`
- `secret_bytes bytea not null`，保存 20 字节随机密钥
- `algorithm text not null default 'SHA1'`，`digits smallint not null default 6`，`period_seconds smallint not null default 30`
- `last_used_step bigint null`，记录最近一次成功验证的时间步长，用于同窗口防重放
- `failed_attempts smallint not null default 0`，`locked_until timestamptz null`，用于连续失败后的限流锁定
- `created_at timestamptz not null`，`updated_at timestamptz not null`，`last_used_at timestamptz null`

`vault_totp_credentials_owner_isolation` 强制按 `user_id` 执行 RLS，更新触发器自动刷新 `updated_at`。

### 7.4 `vault_recovery_codes`

保存与用户 TOTP 配套的一次性恢复码哈希：

- `id uuid primary key default uuidv7()`，`user_id uuid not null references users(id) on delete cascade`
- `code_salt bytea not null`（每条独立的 16 字节随机盐），`code_hash bytea not null`（`SHA-256(salt || normalized_code)`，绝不明文存储恢复码）
- `used_at timestamptz null`，单次使用后标记时间；`created_at timestamptz not null`

`vault_recovery_codes_owner_isolation` 强制按 `user_id` 执行 RLS，`(user_id, used_at)` 索引支持查询剩余未使用恢复码。

### 7.5 可选 `vault_keys`

只有当进入内容加密阶段才需要：

- `library_id uuid primary key references libraries(id)`
- `kek_wrapped_dek bytea not null`
- `kek_source text not null`
- `rotation_version integer not null`
- `updated_at timestamptz not null`

首阶段可以不建。

---

## 8. 审计

### 8.1 `audit_events`

建议字段：

- `id uuid primary key default uuidv7()`
- `user_id uuid null references users(id)`
- `spoke_id uuid null references spokes(id)`
- `peer_id uuid null references sync_peers(id)`
- `library_id uuid null references libraries(id)`
- `event_type text not null`
- `payload_json jsonb not null`
- `created_at timestamptz not null`

索引建议：

- index on `(user_id, created_at desc)`
- index on `(library_id, created_at desc)`
- index on `(event_type, created_at desc)`

审计查询在 owner RLS 下按 `user_id` 读取审计事件，并按 `created_at DESC, id DESC` 排序。事件 payload 按需保存操作 ID 和计数。令牌、密钥、数据库 URL 和私密书签内容一律省略。

---

## 9. 搜索与归档（首阶段最小化）

### 9.1 PostgreSQL FTS

初始迁移创建两个 PostgreSQL GIN 表达式索引；回滚删除书签表时，索引一并删除。

- `idx_bookmark_nodes_title_fts` 对应 `to_tsvector('simple', coalesce(title, ''))`
- `idx_bookmark_meta_text_fts` 对应 `to_tsvector('simple', coalesce(description, '') || ' ' || coalesce(page_title, ''))`

书签搜索结合 `simple` 全文匹配与不区分大小写的子串匹配。路径从当前用户普通库的根节点出发，只沿存活文件夹遍历，从而排除已删除文件夹的后代。

### 9.2 archive assets

若做 favicon/page snapshot，可额外建：

- `assets`
- `node_assets`

但不是首阶段必须。

---

## 10. 数据库迁移

### 10.1 初始结构

`m20261201_000001_initial_schema` 创建当前数据库结构，包括约束、索引、时间戳触发器和 RLS 策略。`down` 按依赖反序删除表。

将 `DATABASE_URL` 指向可丢弃的 PostgreSQL 19 数据库后，可用迁移 CLI 验证正向迁移与回滚。

```sh
cargo run -p amagi-db-migration -- up
cargo run -p amagi-db-migration -- down
```

### 10.2 保守扩展

以下能力建议后续迁移追加，而不是一开始预埋过深：

- 加密 key 表
- closure table
- archive 资产表
- 更复杂共享权限表

---

## 11. 数据完整性约束建议

### 11.1 application-level invariants

以下最好由应用层同时保证：

- 一个 library 存在逻辑 root
- move 不形成循环
- folder 不能挂在 bookmark 下
- vault library 不参与普通 profile projection
- logical_clock 单调递增

### 11.2 database-level safety

以下建议由数据库直接约束：

- foreign keys
- unique constraints
- enum-like check
- non-null 主字段
- cursor 主键唯一
- mapping 唯一

---

[English](../en/003-DATABASE.md) | [中文](003-DATABASE.md)
