# 008-SECURITY

## 1. 本文档目的

本文档定义 amagi 的认证、授权、vault 访问控制、step-up auth 与 WebAuthn 相关设计。

它覆盖：

- OIDC 登录
- base session
- step-up auth
- vault unlock
- WebAuthn / passkey
- 基本审计要求

相关文档：

- 架构：`000-OVERVIEW.md`
- 领域模型：`002-DOMAIN-MODEL.md`
- API：`004-API.md`

---

## 2. 安全目标

### 2.1 目标

- 使用自定义 OIDC 作为主登录
- 支持基于 session 的 Dashboard 访问
- 支持浏览器扩展受控访问
- 支持 vault 的二次解锁
- 支持 WebAuthn / passkey 作为强认证手段
- 审计关键安全事件

### 2.2 非目标（首阶段）

- 完整端到端加密收藏系统
- 隐身浏览器端零明文缓存架构
- 企业级多租户复杂 IAM

---

## 3. 认证模型

### 3.1 Base Login

用户通过 OIDC 登录，获得基础认证身份与 amagi 侧会话状态。OIDC / token-set 基础设施采用 SecurityDept crates；amagi 不自研 OIDC protocol client。

基础认证身份、amagi 认证主体和书签管理领域 owner 是不同概念。初期可以一对一映射，但数据库和授权模型必须保留独立 ID 与绑定表。

基础会话可访问：

- normal libraries
- spokes
- profiles
- search（不含 vault）
- 基础同步管理页

基础会话不自动授予 vault 访问权。

对 Dashboard、extension popup、side panel、background sync API 这类跨宿主入口，主认证形态应以 SecurityDept `token-set-context` 的 `backend-oidc` mode 为基线，而不是依赖只适合同域 Web app 的 cookie session。

### 3.2 Step-up Auth

当用户访问高敏感操作时，需要更强认证上下文。
典型场景：

- 解锁 vault
- 查看 vault 搜索结果
- 执行敏感安全设置修改

Vault 解锁使用 WebAuthn assertion。更高 ACR 的 OIDC 认证可作为未来的 step-up 方式。

### 3.3 Unlock Session

step-up 成功后，系统发放短期 unlock session。
unlock session 作用域至少包括：

- `user_id`
- `library_id`
- `expires_at`

unlock session 仅影响 vault 可见性，不应替代普通登录 session。

---

## 4. OIDC 设计

### 4.1 角色

amagi 作为 OIDC Relying Party。

Rust 集成入口使用 `securitydept-core`，打开 `token-set-context` 与 backend-oidc 所需 feature，并通过其 re-export 的 SecurityDept 产品面组合实现。amagi 不复制 SecurityDept 的 OIDC client、pending OAuth state、token exchange、refresh 或 userinfo 逻辑。

实现前必须阅读并对齐 SecurityDept 的 auth context / mode 文档与 `apps/server/src/config.rs` 参考实现，尤其是：

- OIDC provider shared defaults
- OIDC client union config
- backend-oidc override
- frontend-oidc override
- OAuth resource server / access-token substrate

OIDC client 与 OAuth resource server 是不同职责。前者负责登录、callback、token exchange、refresh、userinfo 与 token-set state；后者负责 API bearer 验证、audience / issuer / JWKS / introspection / propagation 等 resource-server 语义。amagi 配置和认证网关不得把这两类配置合并成一个简化 `oidc` block。

SecurityDept 已经公开的 config source、resolved config、override config、token-set mode 与 access-token substrate 类型应优先直接复用，或通过薄 newtype / adapter 包装。不要在 amagi 中重新定义一整套字段相同或语义相近的本地类型；只有 amagi 独有的配置，如 browser session binding、vault unlock policy、audit policy，才应由 amagi 自己拥有。

当 amagi 需要固定或禁止部分 SecurityDept 配置字段时，裁决如下：

- 不使用 `serde_json::Value` / `json::Value` 作为 OIDC / token-set 主配置通道。OIDC、token-set、resource-server 配置必须保持 typed model，并优先复用 SecurityDept 导出的 config source / override / resolved 类型。
- `SecurityDeptOidcGateway` 解析配置的登录来源并提供 SecurityDept 协议客户端。amagi 负责来源选择、浏览器会话绑定、Vault 解锁和审计策略。
- 以下路径由 amagi 根据 `source_key` 计算，不应作为用户可配置项暴露：
  - backend-oidc `redirect_path`: `/api/v1/auth/token-set/oidc/source/{source}/callback`
  - frontend-oidc `redirect_path`: `/auth/token-set/oidc/source/{source}/callback`
  - frontend-oidc `config_projection_path`: `/api/v1/auth/token-set/oidc/source/{source}/config`
- 如果配置文件显式设置上述固定路径，配置校验必须报错，而不是静默覆盖；只有为了兼容旧配置的短期迁移窗口，才允许 warning + override，并且必须在 release note / review 文档中标明移除计划。
- `token_propagation` 在 amagi 中禁用。amagi 不是 SecurityDept mesh 场景，任何显式启用 token propagation 的配置都必须作为安全边界错误拒绝，不能 warning 后覆盖。
- `serde_json::Value` 仅可用于明确的扩展 metadata、原始 claim snapshot 或低频调试载荷，不能承载认证协议主配置、固定路径绕过或被禁用的安全能力。

### 4.2 登录流程

推荐：

- Authorization Code Flow
- PKCE

协议处理委托给 SecurityDept。Amagi 暴露按来源区分的认证入口：

- `GET /api/v1/auth/token-set/oidc/source/{source}/start` -> SecurityDept backend-oidc login / authorize
- `GET /api/v1/auth/token-set/oidc/source/{source}/callback` -> fragment redirect callback
- `POST /api/v1/auth/token-set/oidc/source/{source}/callback` -> JSON body callback
- `POST /api/v1/auth/token-set/oidc/source/{source}/refresh` -> refresh body return
- `POST /api/v1/auth/token-set/oidc/source/{source}/metadata/redeem` -> metadata redemption
- `POST /api/v1/auth/token-set/oidc/source/{source}/user-info` -> verified user-info + amagi principal resolution baseline

前端依据 HTTP 401、认证 SDK 的未认证状态或重新认证指示、明确的令牌或 OIDC 错误码判断会话失效。临时故障的消息文本不触发会话清理。

frontend callback path `/auth/token-set/oidc/source/{source}/callback` 仍保留为 frontend app shell 消费的 typed path，不与 backend callback 混用。

协议入口位于 `/api/v1/auth/`。将后端 callback 的完整公开 URL 登记到 IdP 的 redirect URI 列表。

amagi 必须支持多个 OIDC 来源。配置结构应使用 map-like shape，以稳定 provider key 为 map key，例如 `oidc_sources.<source_key>`；不要用数组表达 provider 列表，因为数组难以通过 Figment 按 key 局部合并。`oidc_source` 必须贯穿 OIDC 路由、pending state、callback、account binding 与 audit。

`packages/amagi-config` 定义 `default_oidc_source` 和 `oidc_sources.<source_key>`。每个来源的 `oidc`、`backend_oidc`、`frontend_oidc` 和 `access_token_substrate` 使用 SecurityDept 类型，密钥使用 `SecretString`。`token_set` 配置存储和浏览器会话绑定。API 服务定义固定的 OIDC 登录和回调路由，客户端元数据中的路径由路由定义生成。

SecurityDept 适配入口位于 `packages/amagi-securitydept`。该包作为薄适配层直接消费 SecurityDept 的 typed config、resolved config 与 SDK 客户端/服务边界，只保留 amagi host 自己拥有的 source-key 与固定路径元数据，不维护与 SecurityDept resolved config 同构的 mirror projection。协议 truth 以 SecurityDept resolved config 为准；amagi 只在其外层附加 route construction、account binding、principal 与 audit 语义。

服务端使用 `securitydept-core`，Dashboard、扩展页面和后台使用 `@securitydept/client` 与 `@securitydept/token-set-context-client`。前端以 source key 注册 `TokenSetClientRegistry` 条目，`BackendOidcModeClient.start()` 按 `callback_routing_key` 消费属于该源的回调，否则从该源的持久存储恢复。路由和 API 请求分别读取 SDK 的 `isAuthenticated` 与 `authorizationHeaderValue` 资源。扩展页面和后台共享同一按 API 地址、宿主和 source 隔离的存储键。

固定路径字段不在 config schema 或 example 中暴露；若配置文件显式写入 `redirect_url` 或 `config_projection_path`，会在配置校验阶段失败，由服务端按 4.1 节规则与 `/api/v1/auth/token-set/oidc/source/{source}/start` 自动派生。

后续如果增加 Dashboard cookie/session OIDC flow，应使用单独命名空间，例如 `/api/v1/auth/session/oidc/source/{source}/start`，不得复用 token-set 路径。

`token_propagation` 在 `packages/amagi-config` 校验阶段保持禁用：未配置或显式 false 均不会开启 forwarding，任何 forwarding flag 为 true 的配置都会作为配置错误拒绝。

### 4.3 会话绑定

服务端维护自身 session，不直接把第三方 token 当内部权限载体的唯一来源。

amagi 拥有 token-set state 接收、存储策略、extension/sync peer session binding、OIDC account binding、auth user / domain user lookup、domain authorization、vault unlock session 与 audit event writing。SecurityDept 的 token-set authenticated principal 只表示基础认证身份，不等于 vault access。

`packages/amagi-auth` 中的 `OidcAuthService` 提供前端配置投影，根据已验证的声明解析 `ExternalOidcIdentity` 并处理账号绑定。该包也负责通过 Bearer 令牌查找 `AmagiPrincipal`。`packages/amagi-securitydept` 适配 SecurityDept 的配置和协议调用。账号绑定、主体解析和审计归 amagi 负责。

cookie session 可以作为 Dashboard 同域 UX 的后续可选补充，但不得成为 extension sync API 的基础假设。

### 4.3.1 前端认证状态边界

Dashboard 与扩展页面由各自容器内的 `AuthService` 管理 SecurityDept token-set registry 和会话。后台的 `BackgroundAuthSession` 独立恢复会话。两者共用 `AmagiAuthClient` 和 SecurityDept 的认证判断。服务容器组装、RxJS 响应式流与 SolidJS 读桥接细节见 [Web UI](007-WEB-UI.md)。

安全边界要求：

- 前端组件不得通过直接检查 `access_token`、`tokens.accessToken`、localStorage token 字段或手写 bearer 字符串判断是否登录。
- route guard、业务 API client、Query client 与 UI 状态提示都消费同一个 `AuthService` 派生的认证状态与可用 authorization header，不得在 UI 层维护平行的会话状态或 token 缓存。
- `devBearerToken`、`manualBearerToken`、`fallbackBearerToken` 等手填 bearer 字段不得作为正式 UI、持久配置或默认 happy path。
- 调试或测试需要 bearer 替身时，应注入与正式 `AuthService` 同形状的 development/mock service，而不是在产品 UI 中暴露 token 输入框。

### 4.4 OIDC 绑定模型

OIDC 登录结果应绑定到 `oidc_account_bindings`，而不是直接写入领域 `users` 表。

绑定约束：

- `oidc_source`
- `oidc_subject`
- `oidc_identity_key`
- unique `(oidc_source, oidc_identity_key)`
- `auth_user_id`
- `user_id`
- `claims_snapshot_json`

说明：

- `oidc_subject` 是协议主体标识，必须始终结构化保存
- `oidc_identity_key` 由 `oidc_identity_claim` 决定，因此不固定等于 `sub`
- `oidc_identity_claim` 采用 typed config，默认值为 `sub`，并为 `email`、`name`、`preferred_username` 与自定义 claim 预留扩展结构
- 不假定一个 amagi 用户只能绑定一个 OIDC 来源
- 不保存 raw token、client secret 或 refresh token 到 claim snapshot
- claim snapshot 可包含必要的 `email`、`name`、`acr`、`amr` 等审计/显示信息，但不是授权 lookup 的唯一依据

resource-server / bearer principal baseline 也遵循这一边界：bearer token 验证由 SecurityDept access-token substrate 承担；amagi 只消费 verified bearer principal facts，并按 `(oidc_source, oidc_subject)` 查找已有 account binding。不得通过 `claims_snapshot_json` 反查 principal，也不得把 `oidc_identity_key` 当作 bearer lookup key。

### 4.5 会话升级

当前 Vault 解锁与敏感凭据变更支持第 5 节的多 origin WebAuthn Passkey 与跨域名身份验证器（TOTP / 一次性恢复码）。

---

## 5. WebAuthn / Passkey 与身份验证器（TOTP）

已登录用户可注册和管理自己的 Passkey 以及 RFC 6238 TOTP 身份验证器（附带 10 个一次性恢复码）。解锁 Vault、追加或删除 Passkey、启用或停用 TOTP 及重新生成恢复码，都要求已登录用户完成相应的二次验证（当账号尚未配置任何 Vault 因子时，首个因子可直接初始化）。

### 5.1 多 Origin WebAuthn（方案 A 主用 + 方案 B 并存）

Passkey 注册会在 `webauthn_credentials` 中记录绑定的 `rp_id` 与 `origin`。服务端使用 `webauthn-rs-core` 按请求 `Origin` 头构造动态 RP 仪式（所有安全仪式严格以 HTTP `Origin` 头为准；无 `Origin` 头的原生 App 仪式在完成阶段严格校验已签名的 `clientDataJSON.origin` 是否匹配已配置的原生客户端；`GET /credentials?origin=...` 与 `GET /vault/config?origin=...` 仅用于浏览器同源 `GET` 省略 `Origin` 时的展示性评估）：

- **方案 A（默认 / 主用）**：Web 域名在同域/子域下绑定 `vault.webauthn.rp_id`，否则绑定自身 hostname；Chromium 扩展（`chrome-extension://<32 位 a-p id>`）绑定自身扩展 origin 作为 `rp_id` 与 `origin`，下发给浏览器的 `publicKey` 省略 `rp.id` / `rpId`（`rpIdHash = SHA-256("chrome-extension://<id>")`）。Firefox 150+ 扩展请求 HTTP `Origin` 为每 profile 随机的 `moz-extension://<internal_uuid>`，而签名的 `clientDataJSON.origin` 为扩展 ID 派生出的确定性 `moz-extension://<64 位 a-p SHA-256>`，服务端在 `finish` 阶段将二者按同一 `moz_extension` 客户端配对校验，并持久化确定性哈希 origin。
- **方案 B（扩展共享并存）**：扩展注册时也可显式选择 `rpMode = "shared"`，以 Dashboard 的 `vault.webauthn.rp_id` 注册（在具备对应 host permission 时与 Dashboard 共享 Passkey）。扩展发起 step-up 或解锁时，服务端自动优先匹配方案 A 凭据，若当前扩展无方案 A 凭据则自动回退到方案 B。
- **原生客户端（Android / iOS）**：Android 的 `android:apk-key-hash:<43 位无填充 base64url SHA-256>` 与 HTTPS `webcredentials` origin（Android Digital Asset Links / Apple AASA）均绑定 `vault.webauthn.rp_id`，与 Web Dashboard 共享 Passkey。`finish_*` 阶段服务端会解析已签名的 `clientDataJSON.origin`，对照待完成仪式与编译后的 `vault.webauthn` 策略校验通过后，再以该单一已验证 `Url` 构造 `WebauthnCore` 完成密码学验证。`ios_app` 不会自动合成 `ios:bundle-id:<bundle_id>`（仅当第三方旧 SDK 需要时才通过 `vault.webauthn.additional_origins` 显式追加）。
- 断言验证成功后更新有变化的凭据状态与签名计数；凭据删除后，待完成的认证挑战也无法再使用该凭据。

### 5.2 TOTP 身份验证器与一次性恢复码（解决换域名死锁）

由于 WebAuthn Passkey 在协议层强绑定域名（RP ID），若自托管实例更换域名或切换至新扩展 ID，仅依赖 Passkey 会导致无法解锁 Vault 也无法完成 step-up 添加新域名 Passkey。Amagi 通过与域名无关的 TOTP 彻底解决该死锁：

- 遵循 RFC 6238（SHA-1、6 位数字、30 秒周期、±1 时间步长容差），使用 20 字节随机密钥；通过 `last_used_step` 阻止同一时间步长内重放。
- 启用或重新生成恢复码时生成 10 个一次性恢复码（`XXXX-XXXX-XXXX` 格式），每条使用独立 16 字节随机盐计算 SHA-256 哈希并以常量时间比对校验，明文仅在生成当次展示一次。
- TOTP 验证码与恢复码共享 5 次连续失败锁定 5 分钟的限流保护（返回 `429 totp_rate_limited`），验证成功后清零失败计数。
- 推荐用户同时启用 Passkey 与 TOTP；在客户端未启用 TOTP 时发起 Passkey 注册会触发伴生引导，TOTP 配置完成会同步签发单次 `stepUpToken` 以无缝续接 Passkey 注册。

### 5.3 挑战、统一 Step-Up 令牌与自托管配置

WebAuthn 挑战、TOTP 配置会话与统一 `stepUpToken` 保存在发起请求的 API 进程内，有效期 5 分钟。挑战绑定用户（解锁挑战同时绑定 Vault 库），匹配的 finish 请求消费挑战。WebAuthn step-up、TOTP/恢复码 step-up 与 TOTP 伴生配置完成均签发同一格式的 5 分钟单次、绑定用户的 `stepUpToken`，可用于追加注册或删除 Passkey、重新生成恢复码及停用 TOTP。删除 Passkey、重新生成恢复码和停用 TOTP 均要求通过 `X-Amagi-Step-Up-Token` 提交令牌，服务端先验证并消费令牌再执行变更。Vault 访问仍要求完成针对该库的解锁仪式。多副本部署需要将同一仪式的全部步骤（包括令牌消费）路由到发起进程。

自托管客户端清单、CORS 与 Vault WebAuthn 配置：

- `[clients.<key>]`：根级客户端清单映射，采用单类型判别枚举（`type = "web_app" | "chrome_extension" | "moz_extension" | "android_app" | "ios_app"`）。Origin 规则数组（`web_app.origins`、`webview.origins`、`webcredentials.origins`、`additional_origins`）支持 `exact`、`exact_array`、`regex`（全串锚定 `\A(?:...)\z`）、`local`、`cidr` 与 `any`（启动打印 `WARN`）；有界标识匹配器（`chrome_extension.id`、`moz_extension.extension_id` / `webauthn_origin_hash` / `internal_uuid`、`android_app.package_name` / `apk_key_hash`、`ios_app.bundle_id`）支持 `exact`、`exact_array`、`regex` 与 `any`，即使为 `any` 也会对来访值强制执行平台格式校验。
- **投影矩阵**：
  - `web_app`：将 `origins` 分别投影到 CORS 与 WebAuthn。
  - `chrome_extension`：将 `chrome-extension://<id>` 投影到 CORS 与 WebAuthn。
  - `moz_extension`：CORS 仅投影 `moz-extension://<internal_uuid>`；WebAuthn 在 HTTP `Origin` 校验 `internal_uuid`（或 `webauthn_origin_hash`），并在 `finish` 校验 `clientDataJSON.origin` 匹配同一客户端的 `webauthn_origin_hash`。
  - `android_app`：CORS 仅投影 `webview.origins`（支持 HTTP(S) 与 `app://`、`capacitor://`、`ionic://`、`tauri://` 等安全 WebView 协议）；WebAuthn 投影 `android:apk-key-hash:<apk_key_hash>` 与仅限 HTTPS 的 `webcredentials.origins`。
  - `ios_app`：CORS 仅投影 `webview.origins`；WebAuthn 仅投影仅限 HTTPS 的 `webcredentials.origins`（`bundle_id` 与 `team_id` 仅作为身份元数据，不生成 `ios:bundle-id:`）。
- `[cors]`：`allow_clients`（引用 `[clients.*]` 中的 key）与 `additional_origins`（带可选 `name` 的规则列表）。默认均为空（`[]`），**零隐式后门**，未显式配置时不放行任何跨域 Origin（本地与 E2E 配置通过 `{ type = "local" }` 或精确规则显式声明）。
- `[vault]` 与 `[vault.webauthn]`：
  - `vault.unlock_ttl_seconds`：默认 `900`（60–3600 秒）。
  - `vault.webauthn.rp_origin`：主 Dashboard 的浏览器 origin，开发默认 `http://localhost:4174`，生产使用 Dashboard 的 HTTPS origin；始终允许参与 WebAuthn。
  - `vault.webauthn.rp_id`：主 origin 的域名或其有效父域，默认 `localhost`；`vault.webauthn.rp_name` 为浏览器提示与 TOTP issuer 显示名，默认 `Amagi`。
  - `vault.webauthn.allow_clients`：允许参与 WebAuthn 仪式的 `[clients.*]` key 列表，默认 `[]`；引用不存在的 key 时启动校验直接报错。
  - `vault.webauthn.additional_origins`：可选命名规则列表，用于额外放行第三方 HTTP(S)、扩展、`android:apk-key-hash:` 或遗留 `ios:bundle-id:` origin，默认 `[]`。

## 6. Vault 访问控制

树、节点、元数据、批量创建、库 revision feed，以及启用 Vault 的搜索和 URL 查重，都要求基础认证及目标库的有效 unlock session。会话绑定用户、库和 `X-Amagi-Vault-Context`。该随机 UUID 只保存在客户端页面内存中，不写入 URL、视图快照或审计事件。重载页面或重新登录需要再次解锁。令牌续期保留上下文。普通库列表、默认搜索和 URL 查重、Sync 和 HTML 导入导出排除 Vault 内容，扩展不得在普通本地状态中持久化 Vault 内容。

OIDC 主体可用于区分草稿归属。同一主体可同时登录多个页面或设备。SecurityDept 的 token-set 快照没有必备且跨令牌续期稳定的登录会话 ID。客户端的登录代次只隔离本地缓存，服务端独立校验私密库解锁上下文。

`vault.unlock_ttl_seconds` 默认 900 秒，可配置为 60–3600 秒。过期、撤销或首次访问时需要重新通过 Passkey、TOTP 或一次性恢复码解锁。主动锁定撤销当前用户在该库的全部有效解锁会话。

---

## 7. 授权模型

### 7.1 首阶段

首阶段可采用 owner-only 模型：

- 用户仅访问自己的 libraries / spokes / profiles
- PostgreSQL RLS 同步启用，使用 `amagi.current_user_id` 这类 session variable 作为数据库侧 owner 隔离契约
- API repository/query 仍需显式过滤 owner，RLS 是兜底安全边界，不是替代清晰业务条件

### 7.2 后续扩展

若支持共享，可增加：

- viewer
- editor
- admin

但不应影响 vault 基础模型。

---

## 8. 扩展侧安全

### 8.1 浏览器扩展会话

扩展需要自己的受控会话，与 Dashboard session 关联但不完全等同。

扩展认证基线应优先使用 SecurityDept `token-set-context` 的 `backend-oidc` mode 产物，并由 amagi 绑定到具体 sync peer / extension instance。不要把 Dashboard cookie session 当作扩展后台同步 API 的隐含凭据。

Dashboard 与扩展页面使用 SecurityDept 的原生 Web 环境处理回调，后台 worker 使用无路由的 foundation 环境恢复会话。页面从 `@ethaxon/amagi-app-core/auth` 组合 Web 适配器。后台仅从同一包的 `auth/client` 和 `auth/record-store` 加载客户端和存储适配器。扩展宿主提供浏览器存储，让 popup、options 和后台读取同一来源的会话，无需自行解析 URL 片段。

SDK 的已登录状态不等于已有 Amagi 账号绑定。客户端首次发送受保护的业务请求前，先以当前 bearer 和 ID token 调用该来源的 `user-info`。只有服务端返回已解析的 principal 才放行业务请求；同一客户端同一 bearer 的并发请求共享绑定检查，失败后下次可重试。

### 8.2 本地存储最小化

不要在普通扩展本地状态中持久化 vault 内容。
不要长期保存高敏感 unlock 状态。

### 8.3 capability 报告

扩展注册时应报告能力，但服务端不能仅信任自报。
对于高风险动作仍需服务端 policy 限制。

---

## 9. 搜索与可见性

### 9.1 普通搜索

默认只搜索 normal libraries。

### 9.2 vault 搜索

只有在 unlock 有效时才能包含 vault 内容。

### 9.3 审计

应记录：

- 用户何时解锁了哪个 vault
- 解锁持续多久
- 是否主动锁定
- 是否解锁失败

---

## 10. Passkey、TOTP 与 Vault 审计事件

- `webauthn.registered`、`webauthn.credential.deleted`
- `webauthn.step_up.started`、`webauthn.step_up.succeeded`、`webauthn.step_up.failed`
- `totp.registered`、`totp.step_up.succeeded`、`totp.step_up.failed`、`totp.recovery_codes.regenerated`、`totp.disabled`
- `vault.library.created`、`vault.step_up.started`
- `vault.unlock.succeeded`、`vault.unlock.failed`、`vault.locked`

成功解锁的 payload 记录 `libraryId`、`unlockSessionId`、`authMethod`、`expiresAt`、`ttlSeconds`。审计事件仅保存操作追踪所需的 ID、RP ID、认证方式、结果和时间，不保存私密书签内容、TOTP 密钥、恢复码、令牌或验证材料。

Vault 重命名、删除、批量节点操作、递归恢复、重复书签查询和合并均要求目标库有效解锁。删库时保留历史审计并清空库关联。库生命周期审计载荷仅记录库 ID 和类型，审计列表隐藏 Vault 库名。批量操作和重复书签合并审计只记录操作、标识或计数等结果字段，不记录标题、URL、标签或备注。

---

## 11. 未来加密扩展

### 11.1 首阶段建议

先做服务端控制的 vault 可见性与二次解锁，不做端到端加密。

### 11.2 后续可演进方向

若未来需要更强隐私，可引入：

- vault 内容加密存储
- 用户侧密钥包装
- 本地解密渲染
- 有限制的搜索能力

但这将显著增加复杂度，不应影响首阶段推进。

---

## 12. 安全边界总结

必须坚持：

1. base session != vault access
2. unlock session 是短期且可撤销的
3. vault 不进入普通 sync feed
4. vault 不进入普通扩展缓存
5. 所有关键安全行为都有审计
6. OIDC / token-set protocol infrastructure 采用 SecurityDept，amagi 不在业务 handler 内自研 OAuth/OIDC flow
7. SecurityDept token-set authenticated principal 不自动授予 vault library 访问权
8. 前端不得自行检查 token 字段或使用手填 bearer fallback 作为登录状态/权限判断

---

## 13. 按需补全书签和交付 Favicon

只有用户主动补全普通库中的存活书签才会触发外部抓取。服务在 DNS 解析前拒绝 Vault 书签，包括已解锁的 Vault。补全审计记录节点 ID 和变更标记。持久化的内容包括 HTML head 中提取的页面标题、备注和规范 URL，以及通过独立校验的光栅图标引用。

初始 URL、每次重定向及图标请求均须使用 HTTP 或 HTTPS，地址不得包含用户信息，端口仅允许 80 或 443。任一 DNS 结果为非公网地址即拦截该跳，包括私网、环回、链路本地、共享、保留和文档网段。IPv4 映射的 IPv6 地址按 IPv4 规则检查。每跳固定连接到一个通过校验的地址，并保留正常的 TLS 主机名校验。抓取最多跟随三次重定向，使用固定 User-Agent，禁止代理且不传递 Cookie、Authorization 或 Referer。向上游请求时使用 identity 编码。

连接超时为 5 秒。页面抓取有 8 秒总时限，包含 DNS、重定向与读取。图标候选共用另外 8 秒时限。HTML 解析仅处理 HTML 或 XHTML 响应的前 256 KiB。Favicon 同样限制为 256 KiB，内容须匹配允许的光栅 MIME 和文件签名。资产接口执行所有者 RLS；鉴于 `favicon_assets` 按 `(owner_user_id, sha256)` 不可变内容寻址，响应发送 `Cache-Control: private, max-age=86400, immutable`、`ETag`、`Referrer-Policy: no-referrer`、`Cross-Origin-Resource-Policy: cross-origin`、`nosniff` 与沙箱 CSP。

浏览器端加载私有资产采用无状态派生资源签名（Macaroon V2JSON）：客户端通过 Bearer 调用 `POST /api/v1/auth/resource-grants`（`Cache-Control: no-store`）换取 3600 秒的一级内存凭证，随后在本地使用 HMAC-SHA256（优先原生 Web Crypto，非安全上下文下回退 `@noble/hashes`）衰减为绑定精确 `assets/{assetId}` 逻辑路径与不超过 300 秒窗口的二级 `resource_token` 查询凭证，直接供原生 `<img>` 发起 `GET`/`HEAD` 请求。URL 仅含二级签名，不含父签名或 OIDC access token；服务端禁止同时混用 `Authorization` 与 `resource_token`，且在数据库查询与 `304` 重验前校验全部 caveat。`resource_grants.signing_key` 接受 32 字节无填充 base64url 秘密（调试输出脱敏）；省略时生成进程级临时密钥，多副本或需跨重启连续验证时应配置同一显式密钥。详情见 [API 契约](004-API.md)。

---

[English](../en/008-SECURITY.md) | [中文](008-SECURITY.md)
