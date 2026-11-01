# 003-DATABASE

## 1. Document Purpose

This document provides amagi's recommended database model.
It is not the final SQL DDL, but should serve as the design baseline for table creation and migrations.

Domain definitions see `002-DOMAIN-MODEL.md`.
API see `004-API.md`.

---

## 2. General Principles

### 2.1 PostgreSQL as Primary Database

All core state resides in PostgreSQL in the first stage:

- Users and spokes
- Libraries and nodes
- Revisions
- Policies
- Cursors
- Vault unlock
- Audit

### 2.2 Avoid Over-JSON-ification

Core entity fields should be modeled structurally.
`jsonb` is only used for:

- Low-frequency extension fields
- Capability descriptions
- Change payloads
- Audit context

### 2.3 Logical Deletion and Revision Coexist

Entity records retain `is_deleted`
While using `node_revisions` to record event history.

### 2.4 Prefer Explicit Indexes

Sync, search, path matching, and target matching all depend on indexes.
Do not wait for performance issues before adding an index strategy.

### 2.5 Migration Implementation Conventions

1. Use SeaORM entities and ActiveModels for ordinary CRUD. Build joins, atomic updates with `RETURNING`, and test fixtures with entity columns or shared `DeriveIden` definitions. Pass runtime values as bind parameters.
2. Use `SchemaManager` with SeaQuery table, foreign key and index builders for migrations. Express defaults, check constraints, GIN index expressions and RLS predicates with the AST. PostgreSQL functions and operators can be nodes within those expressions.
3. Reserve `execute_unprepared` for PostgreSQL commands without a practical builder, such as role grants, RLS policy DDL and PL/pgSQL triggers. Render variable identifiers with `PostgresQueryBuilder::prepare_iden` and predicates with `prepare_expr`. If a utility command requires a literal, use the PostgreSQL value renderer. Keep complex recursive queries that require PostgreSQL-specific syntax localized, document the reason, and bind their input values.

`amagi-db-migration` provides a migration library API and the `up` and `down` commands. The API runs the same migrations at startup in Compose and development. With a password for the managed application login, the initial migration creates and grants the restricted login. RLS integration tests use the same migration.

`schema.rs` provides helpers for UUIDv7 primary keys, JSONB and array defaults, and indexes. `rls.rs` builds owner predicates with SeaQuery and renders PostgreSQL RLS policies.

The initial migration `m20261201_000001_initial_schema` creates the schema in sections 3–8, including favicon assets, Passkey credentials, and Vault TOTP and recovery codes.

The following subsequent objects are not established in this round:

- `vault_keys`
- closure table / materialized path acceleration structures
- archive assets / `node_assets`
- team sharing / ACL tables

Current database lifecycle behavior:

- When the API server starts, it calls `amagi_db::DatabaseService::initialize()` which reads the typed `DatabaseConfig`.
- When `database.url` is not configured, the service starts in no-db mode; `/api/healthz` returns `database.state=not_configured`, `/api/readyz` returns `503`.
- `database.url` specifies the application connection. `database.password` can supply the password separately. Pool parameters are configurable via `database.max_connections` (default `20`), `database.min_connections` (default `2`), `database.acquire_timeout_seconds` (default `10`), `database.idle_timeout_seconds` (default `300`), and `database.max_lifetime_seconds` (default `1800`); application connections disable `sqlx_logging` by default to avoid per-statement SQL logging at `INFO` level.
- With `database.auto_migrate=true`, `amagi-db` applies pending migrations through `amagi-db-migration`. When `database.migration_url` is set, startup applies migrations with that connection and its optional `database.migration_password` before opening the application connection. In this mode, Compose uses the `amagi` login and passes `database.password` to the initial migration. A development setup with only `database.url` uses that connection to migrate.
- Auto-migrate or connection failures do not include the database URL in error messages; the API server only exposes sanitized states like `connection_failed`, `migration_failed`.
- Readiness checks ping PostgreSQL and verify that `public.users` and `public.webauthn_credentials` exist.

Configuration loading, environment variable mapping, and bool-like parsing rules follow `009-REPOSITORY-AND-DELIVERY.md`. Database URLs and OIDC client secrets are secrets and must not be output in plaintext via `Debug`, diagnostic logs, or error messages.

### 2.6 ID Generation Strategy

PostgreSQL 19 provides native `uuidv7()`. Server-generated stable entity IDs should use `uuid primary key default uuidv7()` to avoid future large-scale primary key default migrations and improve btree index locality.

The following fields do not generate new IDs and therefore should not have `uuidv7()` defaults:

- Shared primary keys / foreign key mirrors, e.g., `bookmark_meta.node_id`, `library_heads.library_id`
- Composite primary key members, e.g., `sync_cursors.peer_id`, `sync_cursors.library_id`
- Pure reference fields, e.g., `spoke_id`, `library_id`, `user_id`

### 2.7 Row-Level Security Baseline

Owner-scoped tables must enable PostgreSQL RLS from the initial migration. The application query layer must still explicitly filter by owner, but the business layer filter cannot be the only security boundary.

Recommended conventions:

- Set `amagi.current_user_id` per request transaction
- Regular user policies match the owner field via `current_setting('amagi.current_user_id', true)::uuid`
- Default invisible / unwritable when no current user is set
- Service/admin maintenance paths must have clear roles or connection pool isolation, documented in code and docs
- `oidc_account_bindings`, before the principal resolves `user_id`, may additionally use `amagi.auth_oidc_source`, `amagi.auth_oidc_subject`, and `amagi.auth_oidc_identity_key` for select-only lookup; this capability serves only auth binding repository / subsequent bearer principal resolution, not as a replacement for owner-scoped RLS

Current transaction context helpers are located in `packages/amagi-db/src/rls.rs`:

- `CurrentUserId` uses typed `Uuid`, does not accept empty strings or non-UUID values.
- `set_current_user_id()` calls `set_config('amagi.current_user_id', ..., true)` within `DatabaseTransaction`, using transaction-local semantics.
- `AuthLookupIdentity` / `set_auth_lookup_identity()` sets `amagi.auth_oidc_source`, `amagi.auth_oidc_subject`, and optional `amagi.auth_oidc_identity_key` before principal resolution, for select-only lookup policies on `oidc_account_bindings`.
- Application queries and migration policies share the setting names and SeaQuery expressions in `amagi-db-migration/src/session.rs`.
- Helpers are only the database-side isolation contract; repository/query must still explicitly include owner filters.

RLS covers at minimum the owner-scoped core tables: `users`, `auth_users`, `oidc_account_bindings`, `spokes`, `sync_peers`, `libraries`, `bookmark_nodes`, `bookmark_meta`, `library_heads`, `node_revisions`, `sync_cursors`, `peer_node_mappings`, `sync_peer_bindings`, `sync_binding_observations`, `sync_merge_plans`, `sync_conflicts`, `sync_profiles`, `sync_profile_targets`, `sync_profile_rules`, `vault_unlock_sessions`, `webauthn_credentials`, `vault_totp_credentials`, `vault_recovery_codes`, `audit_events`, `favicon_assets`.

Build owner predicates and nested `EXISTS` expressions with SeaQuery; `rls.rs` owns the PostgreSQL policy DDL. On real PostgreSQL, verify that **each owner-scoped table** has its policy and both `relrowsecurity` and `relforcerowsecurity` enabled. New tables must meet that condition; a policy count alone is insufficient.

---

## 3. Identity and Terminals

### 3.1 `users`

Recommended fields:

- `id uuid primary key default uuidv7()`
- `email text null`
- `display_name text null`
- `status text not null`
- `created_at timestamptz not null`
- `updated_at timestamptz not null`

Notes:

- `users` represents the bookmark management domain owner
- Do not store OIDC `sub` or other external claim keys in the `users` table itself
- OIDC to user binding is expressed through the `oidc_account_bindings` table

Index recommendations:

- index on `email`

### 3.2 `auth_users`

Recommended fields:

- `id uuid primary key default uuidv7()`
- `user_id uuid not null unique references users(id)`
- `status text not null`
- `created_at timestamptz not null`
- `updated_at timestamptz not null`

Notes:

- `auth_users` is the authentication layer principal
- Can be one-to-one with `users` initially
- Should still retain an independent ID to avoid permanently binding the auth account to the bookmark domain owner

### 3.3 `oidc_account_bindings`

Recommended fields:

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

Constraint recommendations:

- unique `(oidc_source, oidc_identity_key)`

Index recommendations:

- index on `(auth_user_id)`
- index on `(user_id)`
- index on `(oidc_source, oidc_subject)`

Notes:

- `oidc_subject` must be stored structurally, not relying on `claims_snapshot_json` for protocol principal lookup
- `oidc_identity_key` is determined by `oidc_identity_claim`, so the OIDC associated key is not assumed to be `sub`
- A user can later bind to multiple OIDC sources or multiple external accounts
- `claims_snapshot_json` only stores necessary snapshots for audit, troubleshooting, and display assistance; does not store raw tokens or client secrets
- `claims_snapshot_json` is not the sole basis for authorization lookup
- The repository lookup path currently matches a unique binding by `(oidc_source, oidc_identity_key)`; structured lookup capability by `(oidc_source, oidc_subject)` is also retained for subsequent OAuth resource server principal resolution
- Initial lookup uses an independent auth lookup session contract; after binding is established, restore owner-scoped `amagi.current_user_id`

### 3.4 `spokes`

Each installation is unique by `(user_id, client_app, installation_id)`. The spoke records its environment, display name, optional alias and last activity.

### 3.5 `sync_peers`

Each peer has an independent primary key and `owner_user_id`. The nullable `spoke_id` and `local_store_key` uniquely identify a bound store. Last-observed browser family, host profile and capabilities describe registration-time environment. History and audit records freeze the browser family at write time. File-only peers have null spoke and store key. Declared browser, profile label, device label and notes are independent of registration observations. An optional `custom_name` overrides the derived name. Detachment freezes `last_known_name`. RLS checks the peer owner directly. Preview and audit writes store a `resolved_name_snapshot` in their transaction.

---

## 4. Bookmark Content

### 4.1 `libraries`

Recommended fields:

- `id uuid primary key default uuidv7()`
- `owner_user_id uuid not null references users(id)`
- `kind text not null`
- `name text not null`
- `visibility_policy_id uuid null`
- `created_at timestamptz not null`
- `updated_at timestamptz not null`

Constraint recommendations:

- `kind in ('normal', 'vault')`

Index recommendations:

- index on `(owner_user_id, kind)`

### 4.2 `bookmark_nodes`

Recommended fields:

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

Constraint recommendations:

- `node_type in ('folder', 'bookmark', 'separator')`
- `url is not null` only when `node_type='bookmark'`
- Root folder conventions should be controlled at the domain layer

Index recommendations:

- index on `(library_id, parent_id, is_deleted)`
- index on `(library_id, url_normalized)`
- index on `(library_id, node_type, is_deleted)`

Notes:

- If path acceleration is needed, a closure table or materialized path field can be added later
- The first stage does not require early introduction of a closure table unless rule path matching becomes a performance bottleneck

### 4.3 `bookmark_meta`

Recommended fields:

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

Index recommendations:

- gin index on `tags`
- index on `starred`

A metadata patch updates only provided fields and creates the row if it is missing. The same transaction updates the node timestamp, advances the library head, and records the `node.meta.update` revision and `bookmark.meta.update` audit event.

### 4.4 `favicon_assets`

The PostgreSQL cache stores validated raster icons. Its fields are `id uuid primary key default uuidv7()`, `owner_user_id uuid not null references users(id) on delete cascade`, `sha256 text` (64 lowercase hex characters), `content_type text`, `byte_size integer`, `bytes bytea`, and `created_at` / `updated_at` (both `timestamptz`, defaulting to the current time). The byte count must match the payload and fall within 1–262,144. The MIME allowlist is `image/png`, `image/x-icon`, `image/vnd.microsoft.icon`, `image/webp`, `image/gif`, and `image/jpeg`.

`uq_favicon_assets_owner_sha256` deduplicates identical bytes within one owner. `favicon_assets_owner_isolation` uses the transaction owner, with RLS enabled and forced. The nullable `bookmark_meta.favicon_asset_id` is an application-managed reference. Assets can be shared across an owner's libraries and survive a library deletion.

A successful enrichment commits the asset, metadata, `node.meta.update` revision, library head and `bookmark.meta.enriched` audit event together. External requests run before the write transaction, which rechecks the live node and URL before saving.

---

## 5. Versioning and Sync

### 5.1 `library_heads`

Recommended fields:

- `library_id uuid primary key references libraries(id)`
- `current_revision_clock bigint not null`
- `updated_at timestamptz not null`

### 5.2 `node_revisions`

Recommended fields:

- `rev_id uuid primary key default uuidv7()`
- `library_id uuid not null references libraries(id)`
- `node_id uuid not null references bookmark_nodes(id)`
- `actor_type text not null`
- `actor_id uuid null`
- `op_type text not null`
- `payload_json jsonb not null`
- `logical_clock bigint not null`
- `created_at timestamptz not null`

Constraint recommendations:

- unique `(library_id, logical_clock)`

Index recommendations:

- index on `(library_id, logical_clock)`
- index on `(node_id, logical_clock)`
- index on `(actor_type, actor_id)`

Notes:

- `payload_json` expresses incremental information such as update/move/delete
- Library revision queries read `node_revisions` directly. Sync previews consume the current subtrees.

Persistence contract:

`packages/amagi-db/src/entities/` provides SeaORM Entity / ActiveModel definitions for content and revision tables (`libraries`, `bookmark_nodes`, `bookmark_meta`, `favicon_assets`, `library_heads`, `node_revisions`). The bookmark repository advances the revision clock with a single SeaQuery `UPDATE … RETURNING`. Each owner-scoped bookmark service method calls `set_current_user_id(...)` inside the transaction, with PostgreSQL RLS serving as the database-level safety net.

### 5.3 `sync_cursors`

Recommended fields:

- `peer_id uuid not null references sync_peers(id)`
- `library_id uuid not null references libraries(id)`
- `last_applied_clock bigint not null`
- `last_sync_at timestamptz null`
- `updated_at timestamptz not null`

Primary key recommendation:

- primary key `(peer_id, library_id)`

### 5.4 `peer_node_mappings`

Recommended fields:

- `peer_id uuid not null references sync_peers(id)`
- `server_node_id uuid not null references bookmark_nodes(id)`
- `client_external_id text not null`
- `last_seen_hash text null`
- `updated_at timestamptz not null`

Primary key recommendation:

- primary key `(peer_id, server_node_id)`

Additional unique constraint recommendation:

- unique `(peer_id, client_external_id)`

Notes:

- This table is critical
- Local node ids must not be used as substitutes for server node ids

### 5.5 Peer tree outputs

One-time peers carry the `transient` flag and stay outside the reusable peer list. Every format uses `sync_merge_plans` for preview, decisions and committed outputs.

### 5.6 `sync_conflicts`

Recommended fields:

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

Index recommendations:

- index on `(peer_id, state)`
- index on `(library_id, state)`

When execution is requested, `details_json.executedAction` stores the result alongside the resolution in the same transaction as its side effects and the `sync.conflict.resolved` audit event.

### 5.7 `sync_peer_bindings`

Stores the owner, sync peer, library, optional profile, cloud subtree root, local anchor ID and title, direction, enabled flag, and timestamps. A unique index on `(peer_id, local_anchor_external_id)` supports binding upserts. An index on `(owner_user_id, peer_id, library_id)` supports owner-scoped listing. Removing the profile clears the optional reference.

### 5.8 `sync_binding_observations`

The primary key `binding_id` also references the binding. The row stores `owner_user_id`, `base_clock`, paired node state in `nodes_json`, and `updated_at`. Ack replaces this snapshot in the same transaction that reconciles mappings and advances the cursor.

### 5.9 `sync_merge_plans`

Stores the owner, binding, client, library, profile, direction, base and remote clocks, status, expiry, and timestamps. `inputs_json`, `resolutions_json`, and `plan_json` store the input trees, decisions, and computed result. `apply_result_json` caches apply and ack results. The first successful apply sets nullable `applied_at`. Deleting a binding cascades to its plans and snapshot.

Indexes cover `(owner_user_id, binding_id, created_at DESC)`, `(owner_user_id, status, expires_at)`, and `(owner_user_id, created_at DESC)` for plan lookup and sync preview history.

The initial migration creates bindings, snapshots, and plans with `updated_at` triggers and forced owner RLS. Policies check the transaction's current owner and related resource ownership. The binding policy also constrains the remote root to its library.

---

## 6. Policy

### 6.1 `sync_profiles`

Recommended fields:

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

Constraint recommendations:

- `mode in ('manual', 'scheduled', 'auto')`
- `ck_sync_profiles_schedule_interval` accepts `NULL` and intervals from 5 through 1440 minutes. The API stores `NULL` for manual profiles and defaults new scheduled profiles to 30 minutes. Existing rows start with `NULL` when the migration is applied.

### 6.2 `sync_profile_targets`

Recommended fields:

- `id uuid primary key default uuidv7()`
- `profile_id uuid not null references sync_profiles(id)`
- `platform text null`
- `spoke_type text null`
- `spoke_id uuid null references spokes(id)`
- `browser_family text null`
- `peer_id uuid null references sync_peers(id)`
- `created_at timestamptz not null`

Notes:

- A target selector can be broad or exact
- Matching priority and conflict handling should be defined in the policy layer

### 6.3 `sync_profile_rules`

Recommended fields:

- `id uuid primary key default uuidv7()`
- `profile_id uuid not null references sync_profiles(id)`
- `rule_order integer not null`
- `action text not null`
- `matcher_type text not null`
- `matcher_value text not null`
- `options_json jsonb not null default '{}'::jsonb`
- `created_at timestamptz not null`
- `updated_at timestamptz not null`

Constraint recommendations:

- `action in ('include', 'exclude', 'readonly')`

Index recommendations:

- index on `(profile_id, rule_order)`

---

## 7. Vault and Security

### 7.1 `vault_unlock_sessions`

`auth_context_json.vaultContext` holds the random UUID supplied at unlock. Protected reads and writes match this value, the user, the library and the validity period. Explicit locking revokes all contexts for that user and library.

Sessions bind `user_id` to `library_id`. The `vault_unlock_sessions_owner_isolation` policy checks both user and library ownership. Access requires `revoked_at IS NULL AND expires_at > statement_timestamp()`. The lookup index uses `(user_id, library_id, expires_at)`.

A WebAuthn unlock records `auth_context_json.authMethod = "webauthn"`, `acr = "phr"`, `amr = ["hwk", "user"]`; a TOTP unlock records `authMethod = "totp"`, `acr = "aal2"`, `amr = ["otp"]`; and a recovery-code unlock records `authMethod = "recovery_code"`, `acr = "aal2"`, `amr = ["recovery"]`, along with creation and expiration timestamps. Locking sets `revoked_at` on every active session for the user and library.

### 7.2 `webauthn_credentials`

- `id uuid primary key default uuidv7()` and `user_id uuid not null references users(id) on delete cascade`
- `credential_id bytea not null unique` across all users and `public_key bytea not null` for the DER public key
- `passkey_json jsonb not null` for the serialized Passkey used to verify assertions, and `sign_count bigint not null default 0`
- `transports text[] not null default '{}'`, `aaguid uuid null`, and `nickname text null`
- `rp_id text null` and `origin text null` store the RP ID and origin bound at registration. Reads use the configured `vault.webauthn.rp_id` and `vault.webauthn.rp_origin` for `NULL` values.
- `created_at timestamptz not null` and `updated_at timestamptz not null`. The update trigger refreshes `updated_at`.

`webauthn_credentials_owner_isolation` forces RLS by `user_id`. The `(user_id, created_at)` index supports listing a user's credentials, and `(user_id, rp_id)` supports filtering credentials usable for the active RP ID.

### 7.3 `vault_totp_credentials`

Stores at most one active RFC 6238 TOTP credential per user:

- `user_id uuid primary key references users(id) on delete cascade`
- `secret_bytes bytea not null` for the 20-byte random secret
- `algorithm text not null default 'SHA1'`, `digits smallint not null default 6`, and `period_seconds smallint not null default 30`
- `last_used_step bigint null` recording the latest accepted time step to block same-window replay
- `failed_attempts smallint not null default 0` and `locked_until timestamptz null` for consecutive-failure rate limiting
- `created_at timestamptz not null`, `updated_at timestamptz not null`, and `last_used_at timestamptz null`

`vault_totp_credentials_owner_isolation` forces RLS by `user_id`, and the update trigger refreshes `updated_at`.

### 7.4 `vault_recovery_codes`

Stores salted hashes of single-use recovery codes paired with a user's TOTP credential:

- `id uuid primary key default uuidv7()` and `user_id uuid not null references users(id) on delete cascade`
- `code_salt bytea not null` (independent 16-byte random salt per row) and `code_hash bytea not null` (`SHA-256(salt || normalized_code)`; plaintext codes are never persisted)
- `used_at timestamptz null` stamped on single-use consumption, and `created_at timestamptz not null`

`vault_recovery_codes_owner_isolation` forces RLS by `user_id`, and `(user_id, used_at)` indexes remaining unused codes.

### 7.5 Optional `vault_keys`

Only needed when entering the content encryption phase:

- `library_id uuid primary key references libraries(id)`
- `kek_wrapped_dek bytea not null`
- `kek_source text not null`
- `rotation_version integer not null`
- `updated_at timestamptz not null`

Not needed in the first stage.

---

## 8. Audit

### 8.1 `audit_events`

Recommended fields:

- `id uuid primary key default uuidv7()`
- `user_id uuid null references users(id)`
- `spoke_id uuid null references spokes(id)`
- `peer_id uuid null references sync_peers(id)`
- `library_id uuid null references libraries(id)`
- `event_type text not null`
- `payload_json jsonb not null`
- `created_at timestamptz not null`

Index recommendations:

- index on `(user_id, created_at desc)`
- index on `(library_id, created_at desc)`
- index on `(event_type, created_at desc)`

The audit query reads events by `user_id` under owner RLS, ordered by `created_at DESC, id DESC`. Event payloads contain operational IDs and counts where applicable. Tokens, secrets, database URLs, and vault bookmark content are excluded.

---

## 9. Search and Archiving (First Stage Minimal)

### 9.1 PostgreSQL FTS

The initial migration creates two PostgreSQL GIN expression indexes. Dropping the bookmark tables during rollback removes both indexes.

- `idx_bookmark_nodes_title_fts` on `to_tsvector('simple', coalesce(title, ''))`
- `idx_bookmark_meta_text_fts` on `to_tsvector('simple', coalesce(description, '') || ' ' || coalesce(page_title, ''))`

Bookmark search combines `simple` full-text predicates with case-insensitive substring matching. It derives paths by traversing live folders from the roots of the owner's normal libraries, which excludes descendants of deleted folders.

### 9.2 Archive Assets

If favicon/page snapshots are needed, additional tables can be created:

- `assets`
- `node_assets`

But this is not a first-stage requirement.

---

## 10. Migrations

### 10.1 Initial Schema

`m20261201_000001_initial_schema` creates the current schema, including constraints, indexes, timestamp triggers and RLS policies. Its `down` drops the tables in reverse dependency order.

With `DATABASE_URL` set to a disposable PostgreSQL 19 database, run the migration CLI to verify both directions.

```sh
cargo run -p amagi-db-migration -- up
cargo run -p amagi-db-migration -- down
```

### 10.2 Conservative Extension

The following capabilities are recommended for subsequent migration additions, rather than pre-embedding too deeply from the start:

- Encryption key tables
- Closure table
- Archive asset tables
- More complex sharing/permission tables

---

## 11. Data Integrity Constraint Recommendations

### 11.1 Application-Level Invariants

The following should ideally be guaranteed by the application layer:

- Each library has a logical root
- Move does not create cycles
- A folder cannot be placed under a bookmark
- Vault libraries do not participate in normal profile projection
- `logical_clock` increases monotonically

### 11.2 Database-Level Safety

The following should be directly constrained by the database:

- Foreign keys
- Unique constraints
- Enum-like checks
- Non-null primary fields
- Cursor primary key uniqueness
- Mapping uniqueness

---

[English](003-DATABASE.md) | [中文](../zh/003-DATABASE.md)
