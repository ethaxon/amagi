# 008-SECURITY

## 1. Document Purpose

This document defines amagi's authentication, authorization, vault access control, step-up auth, and WebAuthn-related design.

It covers:

- OIDC login
- Base session
- Step-up auth
- Vault unlock
- WebAuthn / passkey
- Basic audit requirements

Related documents:

- Architecture: `000-OVERVIEW.md`
- Domain Model: `002-DOMAIN-MODEL.md`
- API: `004-API.md`

---

## 2. Security Goals

### 2.1 Goals

- Use custom OIDC as the primary login
- Support session-based Dashboard access
- Support controlled browser extension access
- Support step-up unlock for vault
- Support WebAuthn / passkey as a strong authentication method
- Audit key security events

### 2.2 Non-Goals (First Stage)

- Full end-to-end encrypted bookmark system
- Zero plaintext cache architecture on the browser side
- Enterprise-grade multi-tenant complex IAM

---

## 3. Authentication Model

### 3.1 Base Login

Users log in via OIDC to obtain a base authentication identity and amagi-side session state. OIDC / token-set infrastructure uses SecurityDept crates; amagi does not implement its own OIDC protocol client.

The base authentication identity, amagi auth principal, and bookmark management domain owner are different concepts. They can be one-to-one mapped initially, but the database and authorization model must retain independent IDs and binding tables.

The base session can access:

- normal libraries
- spokes
- profiles
- search (excluding vault)
- basic sync management pages

The base session does not automatically grant vault access.

For cross-host entrypoints such as Dashboard, extension popup, side panel, and background sync API, the primary authentication form should be based on SecurityDept `token-set-context` `backend-oidc` mode, not on cookie sessions that only suit same-origin Web apps.

### 3.2 Step-up Auth

When users access highly sensitive operations, a stronger authentication context is required.
Typical scenarios:

- Unlocking vault
- Viewing vault search results
- Performing sensitive security setting modifications

Vault unlock uses a WebAuthn assertion. OIDC authentication with a higher ACR is a possible future step-up method.

### 3.3 Unlock Session

After successful step-up, the system issues a short-term unlock session.
The unlock session scope at minimum includes:

- `user_id`
- `library_id`
- `expires_at`

The unlock session only affects vault visibility; it should not replace the normal login session.

---

## 4. OIDC Design

### 4.1 Roles

amagi acts as an OIDC Relying Party.

The Rust integration entry point uses `securitydept-core`, enabling the `token-set-context` and backend-oidc required features, and combining them through its re-exported SecurityDept product surface. amagi does not replicate SecurityDept's OIDC client, pending OAuth state, token exchange, refresh, or userinfo logic.

Before implementing, you must read and align with SecurityDept's auth context / mode documentation and `apps/server/src/config.rs` reference implementation, especially:

- OIDC provider shared defaults
- OIDC client union config
- backend-oidc override
- frontend-oidc override
- OAuth resource server / access-token substrate

The OIDC client and the OAuth resource server are different responsibilities. The former handles login, callback, token exchange, refresh, userinfo, and token-set state; the latter handles API bearer validation, audience / issuer / JWKS / introspection / propagation, and other resource-server semantics. amagi's configuration and auth gateway must not merge these two categories into a simplified `oidc` block.

SecurityDept's publicly exposed config source, resolved config, override config, token-set mode, and access-token substrate types should be reused directly where possible, or wrapped with thin newtypes / adapters. Do not redefine an entire set of local types with the same fields or similar semantics in amagi; only amagi-specific configurations such as browser session binding, vault unlock policy, and audit policy should be owned by amagi.

When amagi needs to fix or restrict certain SecurityDept configuration fields, the ruling is as follows:

- Do not use `serde_json::Value` / `json::Value` as the primary configuration channel for OIDC / token-set. OIDC, token-set, and resource-server configuration must remain as typed models, and should reuse the config source / override / resolved types exported by SecurityDept.
- `SecurityDeptOidcGateway` resolves the configured sources and gives amagi access to the SecurityDept protocol clients. amagi owns source selection, browser session binding, Vault unlock and audit policy.
- The following paths are computed by amagi based on `source_key` and should not be exposed as user-configurable items:
  - backend-oidc `redirect_path`: `/api/v1/auth/token-set/oidc/source/{source}/callback`
  - frontend-oidc `redirect_path`: `/auth/token-set/oidc/source/{source}/callback`
  - frontend-oidc `config_projection_path`: `/api/v1/auth/token-set/oidc/source/{source}/config`
- If a configuration file explicitly sets one of the above fixed paths, configuration validation must error, not silently override; only a short-term migration window for legacy configuration compatibility may allow warning + override, and the removal plan must be documented in release notes / review.
- `token_propagation` is disabled in amagi. amagi is not a SecurityDept mesh scenario; any configuration that explicitly enables token propagation must be rejected as a security boundary error, not warned and overridden.
- `serde_json::Value` may only be used for explicit extension metadata, raw claim snapshots, or low-frequency debug payloads; it must not carry primary auth protocol configuration, bypass fixed paths, or enable disabled security capabilities.

### 4.2 Login Flow

Recommended:

- Authorization Code Flow
- PKCE

SecurityDept handles the protocol. Amagi exposes these source-specific authentication routes:

- `GET /api/v1/auth/token-set/oidc/source/{source}/start` -> SecurityDept backend-oidc login / authorize
- `GET /api/v1/auth/token-set/oidc/source/{source}/callback` -> fragment redirect callback
- `POST /api/v1/auth/token-set/oidc/source/{source}/callback` -> JSON body callback
- `POST /api/v1/auth/token-set/oidc/source/{source}/refresh` -> refresh body return
- `POST /api/v1/auth/token-set/oidc/source/{source}/metadata/redeem` -> metadata redemption
- `POST /api/v1/auth/token-set/oidc/source/{source}/user-info` -> verified user-info + amagi principal resolution baseline

The client detects an expired session from HTTP 401, an unauthenticated or reauthentication signal from the auth SDK, or an explicit token or OIDC error code. Diagnostic text from a transient failure cannot trigger session cleanup.

The frontend callback path `/auth/token-set/oidc/source/{source}/callback` remains a typed path consumed by the frontend app shell and is not mixed with the backend callback.

Protocol endpoints use `/api/v1/auth/`. Register the full public backend callback URL with the identity provider.

amagi must support multiple OIDC sources. The configuration structure should use a map-like shape with stable provider keys as map keys, e.g., `oidc_sources.<source_key>`; do not use arrays for provider lists, as arrays are difficult to partially merge by key via Figment. `oidc_source` must be threaded through OIDC routes, pending state, callbacks, account binding, and audit.

`packages/amagi-config` defines `default_oidc_source` and `oidc_sources.<source_key>`. Each source uses SecurityDept types for `oidc`, `backend_oidc`, `frontend_oidc` and `access_token_substrate`. Secrets use `SecretString`. The `token_set` section controls storage and browser session binding. The API server defines fixed OIDC sign-in and callback routes and derives the paths in client metadata from its route definitions.

The SecurityDept adapter entry is located in `packages/amagi-securitydept`. As a thin adapter, it directly consumes SecurityDept's typed config, resolved config, and SDK client/service boundaries, retaining only amagi-host-owned source-key and fixed-path metadata without maintaining a mirror projection isomorphic to SecurityDept's resolved config. Protocol truth follows SecurityDept resolved config; amagi only adds route construction, account binding, principal, and audit semantics on top.

The server consumes `securitydept-core` and the dashboard, extension pages, and background worker consume `@securitydept/client` and `@securitydept/token-set-context-client`. Each source has a `TokenSetClientRegistry` entry. `BackendOidcModeClient.start()` consumes a callback with the matching `callback_routing_key` or restores the persisted session for that source. Route guards read the SDK's `isAuthenticated` resource and API requests read `authorizationHeaderValue`. Extension pages and the background worker share the same persistence key scoped by API URL, host, and source.

Fixed path fields are not exposed in the config schema or examples. Writing `redirect_url` or `config_projection_path` in configuration fails validation; the server always derives them using the rules in Section 4.1 together with `/api/v1/auth/token-set/oidc/source/{source}/start`.

If a Dashboard cookie/session OIDC flow is later added, it should use a separate namespace such as `/api/v1/auth/session/oidc/source/{source}/start`, and must not reuse the token-set path.

`token_propagation` remains disabled at `packages/amagi-config` validation stage: not configured or explicitly false both do not enable forwarding; any configuration with a forwarding flag set to true will be rejected as a configuration error.

### 4.3 Session Binding

The server maintains its own session; it does not directly treat third-party tokens as the sole source of internal authority.

amagi owns token-set state receipt, storage strategy, extension/sync peer session binding, OIDC account binding, auth user / domain user lookup, domain authorization, vault unlock session, and audit event writing. The SecurityDept token-set authenticated principal only represents a base authentication identity, not vault access.

`OidcAuthService` in `packages/amagi-auth` exposes frontend configuration, resolves verified claims to an `ExternalOidcIdentity` and binds accounts to an `AmagiPrincipal`. The package also resolves bearer tokens to principals. `packages/amagi-securitydept` adapts SecurityDept configuration and protocol calls. Account binding, principal resolution and auditing belong to amagi.

Cookie sessions can be an optional later addition for Dashboard same-origin UX, but must not become a fundamental assumption for extension sync API.

### 4.3.1 Frontend Auth-State Boundary

Each Dashboard and extension page container uses `AuthService` to manage the SecurityDept token-set registry and sessions. The worker restores sessions separately through `BackgroundAuthSession`. Both use `AmagiAuthClient` and SecurityDept’s authentication decisions. Service container wiring, RxJS pipelines, and SolidJS read bridges are documented in [Web UI](007-WEB-UI.md).

Security requirements:

- Frontend components must not decide login state by inspecting `access_token`, `tokens.accessToken`, localStorage token fields, or hand-written bearer strings.
- Route guards, business API clients, Query clients, and UI status prompts must consume authentication state and usable authorization headers from the same `AuthService`, rather than maintaining parallel session state or token caches in UI code.
- `devBearerToken`, `manualBearerToken`, `fallbackBearerToken`, and similar manually entered bearer fields must not be formal UI, persisted configuration, or the default happy path.
- When debugging or tests need a bearer substitute, inject a development/mock service with the same shape as `AuthService` instead of exposing a token input in product UI.

### 4.4 OIDC Binding Model

OIDC login results should be bound to `oidc_account_bindings`, not written directly to the domain `users` table.

Binding constraints:

- `oidc_source`
- `oidc_subject`
- `oidc_identity_key`
- unique `(oidc_source, oidc_identity_key)`
- `auth_user_id`
- `user_id`
- `claims_snapshot_json`

Notes:

- `oidc_subject` is the protocol principal identifier and must always be stored structurally
- `oidc_identity_key` is determined by `oidc_identity_claim`, so it is not fixed to `sub`
- `oidc_identity_claim` uses typed config, with a default of `sub`, and reserves extension structure for `email`, `name`, `preferred_username`, and custom claims
- A single amagi user should not be assumed to bind to only one OIDC source
- Do not store raw tokens, client secrets, or refresh tokens in claim snapshots
- Claim snapshots may include necessary `email`, `name`, `acr`, `amr` and other audit/display information, but are not the sole basis for authorization lookup

The resource-server / bearer principal baseline also follows this boundary: bearer token validation is handled by SecurityDept access-token substrate; amagi only consumes verified bearer principal facts and looks up existing account bindings by `(oidc_source, oidc_subject)`. Must not reverse-lookup principal via `claims_snapshot_json`, nor use `oidc_identity_key` as the bearer lookup key.

### 4.5 Session Upgrade

Vault unlock and sensitive factor changes use the multi-origin WebAuthn passkey and cross-domain authenticator (TOTP / single-use recovery code) flows in section 5.

---

## 5. WebAuthn / Passkey and Authenticator (TOTP)

Authenticated users can register and manage passkeys as well as an RFC 6238 TOTP authenticator app paired with 10 single-use recovery codes. Unlocking a vault, adding or deleting a passkey, enabling or disabling TOTP, and regenerating recovery codes all require verifying an existing factor (when an account has no vault factor yet, the first factor can be enrolled directly).

### 5.1 Multi-Origin WebAuthn (Scheme A Primary + Scheme B Coexist)

Passkey registration records the bound `rp_id` and `origin` in `webauthn_credentials`. The server uses `webauthn-rs-core` to construct per-request RP ceremonies from the HTTP `Origin` header (security ceremonies strictly trust only the `Origin` header, except native headerless ceremonies whose signed `clientDataJSON.origin` must match a configured native client; `GET /credentials?origin=...` and `GET /vault/config?origin=...` are display-only fallbacks for same-origin `GET` requests):

- **Scheme A (default / primary)**: Web origins bind to `vault.webauthn.rp_id` when on the same domain/subdomain, or to their own hostname otherwise; Chromium extensions (`chrome-extension://<32-char a-p id>`) bind natively to their extension origin as both `rp_id` and `origin`, omitting `rp.id` / `rpId` from browser `publicKey` payloads (`rpIdHash = SHA-256("chrome-extension://<id>")`). Firefox 150+ extensions send HTTP `Origin: moz-extension://<internal_uuid>` and sign `clientDataJSON.origin = moz-extension://<64-char a-p SHA-256 of extension_id>`, so `finish` verifies the signed `clientDataJSON.origin` against the same configured `moz_extension` client's `webauthn_origin_hash` and persists that deterministic hash origin.
- **Scheme B (extension shared coexist)**: Extension registration may also select `rpMode = "shared"` to bind to the Dashboard's `vault.webauthn.rp_id` when host permissions allow. Extension step-up and unlock automatically prefer Scheme A credentials and fall back to Scheme B when no Scheme A credential exists for that extension.
- **Native apps (Android / iOS)**: Android `android:apk-key-hash:<43-char base64url SHA-256>` origins and HTTPS `webcredentials` origins (Android Digital Asset Links / Apple AASA) bind to `vault.webauthn.rp_id` so native apps share Passkeys with the Web Dashboard. On `finish_*`, the server extracts `clientDataJSON.origin`, verifies it against the pending ceremony and compiled `vault.webauthn` policy, and constructs `WebauthnCore` with that single verified `Url`. iOS manifests never synthesize `ios:bundle-id:<bundle_id>` (legacy third-party SDKs can opt in explicitly via `vault.webauthn.additional_origins`).
- Successful assertions update stored passkey state and signature counters when they advance; deleting a passkey prevents pending authentication challenges from using it.

### 5.2 TOTP Authenticator and Single-Use Recovery Codes (Domain-Change Deadlock Protection)

Because WebAuthn passkeys are cryptographically scoped to an RP ID / domain, migrating a self-hosted instance to a new domain or switching extension IDs would lock out a passkey-only user from both Vault access and step-up enrollment. Domain-independent TOTP eliminates that deadlock:

- RFC 6238 TOTP (SHA-1, 6 digits, 30-second step, ±1 step clock-skew tolerance) backed by a 20-byte random secret; `last_used_step` prevents same-window code replay.
- Enabling TOTP or regenerating recovery codes produces 10 single-use `XXXX-XXXX-XXXX` codes stored as salted SHA-256 hashes (independent 16-byte random salt per code, verified in constant time) and displayed once.
- TOTP and recovery-code verification share consecutive-failure rate limiting (5 failures lock for 5 minutes with `429 totp_rate_limited`), resetting on success.
- Dual-factor setup (Passkey + TOTP) is strongly recommended: initiating passkey registration without TOTP triggers a sidecar prompt, and finishing TOTP setup issues a single-use `stepUpToken` to seamlessly continue into passkey registration.

### 5.3 Challenges, Unified Step-Up Tokens, and Self-Hosted Configuration

WebAuthn challenges, TOTP setup sessions, and unified `stepUpToken` values live in the issuing API process for five minutes. Challenges bind to the user (unlock challenges also bind to the vault library), and matching finish requests consume them. WebAuthn step-up, TOTP/recovery step-up, and sidecar TOTP setup finish all issue the same five-minute, single-use, owner-bound `stepUpToken` accepted by additional passkey registration, passkey deletion, recovery-code regeneration, and TOTP disable. Deletion, regeneration, and TOTP disable send the token in `X-Amagi-Step-Up-Token`, validating and consuming it before applying changes. Vault access still requires a library-specific unlock ceremony. Multi-replica deployments must route all steps of a ceremony (including token redemption) to the issuing process.

Self-hosted client, CORS, and Vault WebAuthn settings:

- `[clients.<key>]`: root-level client manifest map using a single-type discriminated enum (`type = "web_app" | "chrome_extension" | "moz_extension" | "android_app" | "ios_app"`). Origin arrays (`web_app.origins`, `webview.origins`, `webcredentials.origins`, `additional_origins`) accept `exact`, `exact_array`, `regex` (anchored `\A(?:...)\z`), `local`, `cidr`, and `any` (emits a startup `WARN`); bounded identifier matchers (`chrome_extension.id`, `moz_extension.extension_id` / `webauthn_origin_hash` / `internal_uuid`, `android_app.package_name` / `apk_key_hash`, `ios_app.bundle_id`) accept `exact`, `exact_array`, `regex`, and `any` while still enforcing strict platform format checks on incoming values.
- **Projection matrix**:
  - `web_app`: projects `origins` to both CORS and WebAuthn.
  - `chrome_extension`: projects `chrome-extension://<id>` to both CORS and WebAuthn.
  - `moz_extension`: projects `moz-extension://<internal_uuid>` to CORS; WebAuthn matches HTTP `Origin` against `internal_uuid` (or `webauthn_origin_hash`) and binds `clientDataJSON.origin` to `moz-extension://<webauthn_origin_hash>` on the same client.
  - `android_app`: projects only `webview.origins` (HTTP(S) and safe WebView schemes such as `app://`, `capacitor://`, `ionic://`, `tauri://`) to CORS; projects `android:apk-key-hash:<apk_key_hash>` and HTTPS-only `webcredentials.origins` to WebAuthn.
  - `ios_app`: projects only `webview.origins` to CORS; projects only HTTPS-only `webcredentials.origins` to WebAuthn (`bundle_id` and `team_id` are metadata only).
- `[cors]`: `allow_clients` (references keys in `[clients.*]`) and `additional_origins` (named origin rules). Defaults are empty (`[]`), permitting **zero** cross-origin requests unless explicitly configured (no implicit `localhost` backdoor; local/E2E configs declare `{ type = "local" }` or explicit origins).
- `[vault]` & `[vault.webauthn]`:
  - `vault.unlock_ttl_seconds`: default `900` (60–3600).
  - `vault.webauthn.rp_origin`: primary browser-facing Dashboard origin (`http://localhost:4174` in development; Dashboard HTTPS origin in production); always allowed for WebAuthn.
  - `vault.webauthn.rp_id`: primary origin's domain or effective parent domain (default `localhost`); `vault.webauthn.rp_name`: browser prompt and TOTP issuer label (default `Amagi`).
  - `vault.webauthn.allow_clients`: client keys from `[clients.*]` allowed for WebAuthn ceremonies (default `[]`). Startup validation fails if any referenced client key does not exist in `[clients.*]`.
  - `vault.webauthn.additional_origins`: optional named origin rules for extra HTTP(S), extension, `android:apk-key-hash:`, or legacy `ios:bundle-id:` origins (default `[]`).

## 6. Vault access control

Tree, node, metadata, batch create, library revision feed, vault search, and vault URL lookup operations require base authentication and an active unlock session for the library. Sessions are scoped to the user, library and `X-Amagi-Vault-Context`. Clients hold this random UUID in page memory only and keep it out of URLs, view snapshots and audit events. Reloading the page or signing in again requires another unlock. Token renewal preserves the context. The normal library list, default search and URL lookup, sync, and HTML import and export exclude vault content. The extension must keep vault content out of regular persistent local state.

An OIDC subject identifies a draft owner who may sign in on multiple pages or devices. SecurityDept token-set snapshots have no required login session ID that survives token renewal. The client login generation only isolates local state. The server independently checks the vault unlock context.

`vault.unlock_ttl_seconds` defaults to 900 seconds and accepts 60–3600 seconds. First-time access and access after expiration or revocation require unlocking again via passkey, TOTP, or a single-use recovery code. Locking revokes every active unlock session for the current user and library.

---

## 7. Authorization Model

### 7.1 First Stage

The first stage can use an owner-only model:

- Users only access their own libraries / spokes / profiles
- PostgreSQL RLS is enabled simultaneously, using session variables like `amagi.current_user_id` as the database-side owner isolation contract
- API repository/query must still explicitly filter by owner; RLS is a safety net, not a replacement for clear business conditions

### 7.2 Future Extension

If sharing support is added, roles can include:

- viewer
- editor
- admin

But this should not affect the vault base model.

---

## 8. Extension-Side Security

### 8.1 Browser Extension Session

Extensions need their own controlled session, related to but not identical to the Dashboard session.

The extension authentication baseline should preferentially use the SecurityDept `token-set-context` `backend-oidc` mode product, bound by amagi to the specific sync peer / extension instance. Do not treat the Dashboard cookie session as an implicit credential for extension background sync API.

Dashboard and extension pages use SecurityDept's native web environment for callbacks. The background worker restores sessions in a foundation environment without a router. Pages compose web adapters from `@ethaxon/amagi-app-core/auth`. The worker imports the client and storage adapter from the package’s `auth/client` and `auth/record-store` subpaths. The extension supplies browser storage so its popup, options page, and worker can read the same source's session without parsing URL fragments themselves.

An authenticated SDK session does not by itself establish an Amagi account binding. Before the first protected business request, the client calls the source's `user-info` endpoint with the current bearer and ID token. The request proceeds only after the server resolves the principal. Concurrent requests on the same client and bearer share that check; a failed check can be retried.

### 8.2 Minimal Local Storage

Do not persist vault content in regular extension local state.
Do not persist highly sensitive unlock state long-term.

### 8.3 Capability Reporting

Extensions should report capabilities during registration, but the server cannot solely trust self-reported capabilities.
High-risk actions still require server-side policy restrictions.

---

## 9. Search and Visibility

### 9.1 Normal Search

By default, only search normal libraries.

### 9.2 Vault Search

Can only include vault content when unlock is valid.

### 9.3 Audit

Should record:

- When the user unlocked which vault
- How long the unlock lasted
- Whether the user actively locked it
- Whether unlock failed

---

## 10. Passkey, TOTP, and vault audit events

- `webauthn.registered`, `webauthn.credential.deleted`
- `webauthn.step_up.started`, `webauthn.step_up.succeeded`, `webauthn.step_up.failed`
- `totp.registered`, `totp.step_up.succeeded`, `totp.step_up.failed`, `totp.recovery_codes.regenerated`, `totp.disabled`
- `vault.library.created`, `vault.step_up.started`
- `vault.unlock.succeeded`, `vault.unlock.failed`, `vault.locked`

A successful unlock records `libraryId`, `unlockSessionId`, `authMethod`, `expiresAt`, and `ttlSeconds` in the event payload. Audit events retain the IDs, RP ID, auth method, outcomes, and times needed to trace operations and omit private bookmark content, TOTP secrets, recovery codes, tokens, and verification material.

Vault rename, deletion, batch node operations, recursive restore, and duplicate listing and merge require an active unlock for the affected library. Library deletion retains historical audit events and clears their library association. Library lifecycle audit payloads contain only the library ID and kind. The audit list omits Vault names. Batch and duplicate merge audits record action or selection identifiers and counts without titles, URLs, tags, or descriptions.

---

## 11. Future Encryption Extension

### 11.1 First Stage Recommendation

First implement server-controlled vault visibility and step-up unlock; do not implement end-to-end encryption.

### 11.2 Future Evolution Paths

If stronger privacy is needed later, consider:

- Encrypted storage for vault content
- User-side key wrapping
- Local decryption rendering
- Limited search capability

But this will significantly increase complexity and should not affect first-stage progress.

---

## 12. Security Boundary Summary

Must adhere to:

1. base session != vault access
2. unlock session is short-term and revocable
3. vault does not enter normal sync feed
4. vault does not enter normal extension cache
5. all critical security actions are audited
6. OIDC / token-set protocol infrastructure uses SecurityDept; amagi does not implement OAuth/OIDC flows in business handlers
7. SecurityDept token-set authenticated principal does not automatically grant vault library access
8. Frontend code must not inspect token fields or use manually entered bearer fallbacks as login-state / authorization checks

---

## 13. On-demand bookmark enrichment and favicon delivery

Only a user's explicit request for a live bookmark in a normal library can trigger an external fetch. The service rejects Vault bookmarks before DNS resolution, including when the Vault is unlocked. Enrichment auditing stores the node ID and change flags. The saved page fields are the title, description, and canonical URL extracted from the HTML head, plus a reference to an independently validated raster favicon.

Every initial URL, redirect and icon request must use HTTP or HTTPS, omit userinfo and use port 80 or 443. Any non-global DNS answer blocks the hop, including private, loopback, link-local, shared, reserved and documentation ranges. The policy applies the IPv4 checks to mapped IPv6 addresses. Each hop pins a validated socket address while retaining normal TLS hostname verification. The fetcher follows up to three redirects and sends a fixed user agent without proxies, cookies, authorization or referer headers. Upstream requests use identity encoding.

Connection timeout is five seconds. Page fetching, including DNS, redirects and reads, has an eight-second deadline. Icon candidates share a separate eight-second deadline. The HTML parser takes at most the first 256 KiB of HTML or XHTML. Favicon bodies also have a 256 KiB limit and must match an allowlisted raster MIME and its signature. The asset endpoint enforces owner RLS; because `favicon_assets` are immutable and content-addressed by `(owner_user_id, sha256)`, responses send `Cache-Control: private, max-age=86400, immutable`, strong `ETag`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: cross-origin`, `nosniff`, and a sandboxing CSP.

Browser hosts load private assets with stateless derived resource signatures (Macaroon V2JSON): the client exchanges its Bearer token at `POST /api/v1/auth/resource-grants` (`Cache-Control: no-store`) for a 3600-second in-memory primary grant, then locally attenuates it with HMAC-SHA256 (native Web Crypto when available, `@noble/hashes` fallback on non-secure origins) into a per-asset `resource_token` bound to the logical `assets/{assetId}` path and a window of at most 300 seconds for native browser `<img>` `GET`/`HEAD` requests. The URL carries only the attenuated child signature, never the primary grant or OIDC access token; the server rejects combining `Authorization` with `resource_token` and validates every caveat before database access or `304` revalidation. `resource_grants.signing_key` accepts a 32-byte unpadded base64url secret (redacted in debug output); omitting it generates an ephemeral per-process key, while multi-replica or restart-continuous deployments should configure a shared key. Full details are in [the API contract](004-API.md).

---

[English](008-SECURITY.md) | [中文](../zh/008-SECURITY.md)
