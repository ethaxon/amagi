# Engineering and delivery

Applications own composition; reusable business logic lives in packages. Name shared modules, queries and response types for the domain operation or resource. Use host names for application identifiers, UI surfaces and host-specific adapters. See [Contributing](CONTRIBUTING.md) for setup and local commands.

| Location | Responsibility |
| --- | --- |
| `apps/api-server` | Axum routes, configuration wiring and process lifecycle |
| `apps/dashboard-web`, `apps/extension-web` | Web and WXT hosts, entry points and platform capabilities |
| `packages/amagi-app-core` | Shared routes and UI, Effect service composition, business API client, sync pipeline and standard web adapters |
| `packages/amagi-bookmarks`, `amagi-sync` | Library transactions, revisions and sync protocol |
| `packages/amagi-auth`, `amagi-securitydept`, `amagi-config` | Application identity, SDK integration and typed configuration |
| `packages/amagi-db`, `amagi-db-migration`, `amagi-test-utils` | Persistence, migrations and integration-test support |
| `scripts/dev-cli.ts`, `scripts/commands/`, `scripts/lib/` | Developer CLI registry, argument handling, and operations |

### Following a request through the crates

- `apps/api-server` owns process startup, AppState, routes, extractors and response mapping. Every normal-library write goes through `amagi-bookmarks`; handlers do not write SeaORM entities, advance clocks or assemble audit JSON. See the [domain model](002-DOMAIN-MODEL.md) for tree invariants.
- `amagi-securitydept` resolves per-source config and initializes SDK clients lazily. `amagi-auth` maps verified claims to application principals and owns account binding, bearer lookup and frontend configuration projection. Protocol handling and business authorization remain separate. See [security](008-SECURITY.md) for fixed callback paths and prohibited settings.
- `amagi-db` owns connections, entities, transaction-local RLS context and readiness. `amagi-db-migration` provides a CLI and library API for database setup and migrations. With automatic migrations enabled, the API calls the migration library during startup. See the [database lifecycle](003-DATABASE.md) for unconfigured, connection-failure and migration-failure behavior.
- Share Postgres/Dex container setup through `amagi-test-utils`; keep business scenarios in each crate's `tests/integration/` directory. A test of an owner boundary must not bypass it with an unrestricted administrator connection.

### Shared packages and dependency direction

Shared code may use realm facilities such as timers and Temporal directly. Hosts supply other capabilities through explicit traits or domain services. Widely supported standard Web APIs may have adapters named `xxxForWeb` or `xxxForStd`, selected at the host composition root. Shared constructors and module initializers must not discover missing dependencies from the ambient environment.

Server-side `amagi-sync` owns register/session/preview/apply/ack and the repositories and DTOs for previews, conflicts, cursors and mappings. Sync writes reuse the transaction-scoped mutation API of `amagi-bookmarks`; HTTP handlers do not reimplement mutations or clock advancement. For migrations and RLS, follow the [database migration, identity and isolation rules](003-DATABASE.md): reuse identifiers and predicates and isolate PostgreSQL-specific DDL.

Group modules under `amagi-app-core/src` by responsibility. `bookmarks` owns bookmark metadata, `spoke` owns access points and `sync-peer` owns sync peers. `server-connection` manages the API address, reachability and public metadata. `api-client` owns authenticated API contracts, paths, errors and query keys. `app` defines host ports, composes Effect layers and provides the page service context. Keep standard implementations beside their capability, as in `storage/web-storage.ts`.

Use relative imports inside the package. Hosts consume only explicit `package.json` exports. The package root exports only the `AppCore` page component. Load the startup screen separately from `@ethaxon/amagi-app-core/boot-screen`. Worker imports such as `app/ports`, `auth/client`, `settings` and `sync` must stay free of transitive dependencies on Solid, routing and UI catalogs.

In app-core, `sync` handles transfers, `bookmarks/codec` reads and writes documents, `bookmarks/write-policy` evaluates write constraints and import risks, and `bookmarks/representation` handles target representations and readback verification. These modules are independent of WXT. Both hosts share API clients, DTOs, error mapping and auth session access. Extension pages and the background worker compose services separately and organize implementations by [host capability](006-BROWSER-ADAPTERS.md#82-host-capabilities).

Name directories, files, services and fields for the capability, object or operation they own, such as `bookmarks/tree-access.ts`, `sync/message-handler.ts` or `BackgroundEventHandlers`. Split modules that own independent decisions. For example, `sync/session.ts` opens sessions and `sync/plan-execution.ts` applies and acknowledges plans. Avoid catch-all names such as `runtime`, `orchestrator`, `manager` or `utils` that conceal those responsibilities. Preserve precise technical terms and third-party API names, including `browser.runtime` and Effect’s `ManagedRuntime`.

Effect layers construct domain services explicitly; SolidJS and Router consume the same services. Public reads and commands wait for the resource they need or terminate on disposal. Reserve the `_` prefix for private synchronous escape hatches; never expose an internal peek as a public API. Scope finalizers own cleanup rather than repeated disposed checks at every call site. Separate public discovery/auth HTTP from protected business HTTP: `AppCoreApiClient` supplies relative paths, API base URL and business headers; the interceptor decides whether to attach credentials after URL resolution. Use the released SecurityDept SDK's registry, auth decision and header; prefer an available SDK route adapter and otherwise call the domain service. See [Web UI](007-WEB-UI.md) for state, forms, host lifetimes and reactivity rules.

## Developer CLI

Run `just setup` on a fresh checkout. Once dependencies are installed, use `just dev-cli --help` or `pnpm dev-cli --help`. Use `just dev-cli <group> --help` for subcommands. The root `justfile` imports domain recipes from `justfiles/` and loads the local `.env`; existing recipes such as `just dev`, `just test`, and `just typecheck` remain direct entry points.

| Group | Workflows |
| --- | --- |
| `setup`, `dev`, `build` | Set up the workspace or Playwright, start the full Zellij session or one host, and build the API, Dashboard, or extension. `dev extension` defaults to Chrome. `build extension` defaults to Chrome and Firefox. Both accept `--browser` with `chrome`, `firefox`, or `safari`. |
| `deps` | Run PostgreSQL and Dex in the foreground with `up` or in the background with `start`. Use `status` and `logs` to inspect them. `stop` keeps the data. `reset` removes Compose volumes and requires `--yes` in the default unattended mode. Use `--interactive` to confirm in a terminal or `--no-interactive --yes` to confirm in automation. |
| `check`, `format`, `fix`, `test` | Run format, lint, type and documentation checks, apply formatter or linter fixes, and select regular Rust/TS, developer CLI, WXT or Playwright tests. `check docs --worktree-only` checks files and links during editing. `check docs` also verifies the Git index. |
| `api` | `probe` checks both `/api/healthz` and `/api/readyz` and exits with a failure if either check fails. `openapi` prints the running server's OpenAPI JSON to stdout. Both default to `http://localhost:7800` and accept `--url`. |
| `config` | `check` verifies the Rust config tests, including the example TOML and checked-in JSON Schema. `schema` prints JSON Schema generated from the same Rust types to stdout. |

`just test-dev-cli` runs the CLI tests independently. The regular TypeScript suite also runs them. `just typecheck` covers the CLI, Dashboard E2E support scripts, and extension smoke scripts through the Node TypeScript projects. It also checks the Dashboard's static `/sw.js` in a separate project with WebWorker types.

After building an extension target, run `just dev-cli test manifest --browser firefox` to check its manifest. The command also supports Chrome and Safari.

## Engineering conventions

### TypeScript object modeling: prefer `class` for rich object boundaries

For TypeScript objects that match most of the following traits, default to a `class`. Do not split out an `interface` first and then return an object literal, and do not hide what is effectively a long-lived object behind `createXxx()`:

- The object has explicit lifecycle semantics such as `ready`, `start`, `restore`, `dispose`, or `destroy`.
- It owns private mutable state, `Subject` / `Observable` instances, caches, in-flight promises, or invariants shared across methods.
- It exposes many methods, and those methods, fields, getters / setters, and static factories are strongly related.
- The repository is very likely to keep a single implementation, so the supposed `interface` seam does not correspond to a real multi-implementation boundary.

Recommended approach:

- Use constructors, private fields, private methods, getters / setters, and static methods to express dependencies, encapsulation, and related creation paths.
- Only extract a public `interface` when there is an actual second implementation, a cross-package boundary, a host adapter seam, or a stable test double contract that genuinely needs it.
- Reserve `createXxx()` for pure factories, environment adapters, provider composition, or real multi-implementation boundaries; do not wrap a rich lifecycle object in `createXxx()` and return a bag of methods.
- If an object has one common creation path, prefer direct `new Xxx(...)`. If it truly has multiple named creation paths, prefer static methods such as `Xxx.from...(...)` or `Xxx.create...(...)` instead of an extra top-level `createXxx()`.

Exception cases:

- Small immutable DTOs, pure utility modules, simple adapters with no private state, and genuine boundary protocols still fit function style or `interface` + object shapes.
- Do not pre-extract an interface for "future flexibility". Only abstract when the second implementation already exists or the boundary itself must remain independently stable.

### Frontend equality comparison: prefer ids or full-value equality

Frontend equality comparisons should default to three categories:

- Entity equality: compare only stable ids, or the stable key that carries entity identity.
- Ordinary value equality: when the semantics are "do these two value objects contain the same data", default to `isEqual` from `es-toolkit`.
- Special custom equality: keep a named comparator only when the semantics are neither entity identity nor full-value equality.

Engineering constraints:

- Do not write `areXxxEqual()` helpers for ordinary value comparison and then manually compare fields; use `isEqual(left, right)` directly.
- If a comparator is only a thin wrapper around `isEqual`, it usually should not exist; keep a named wrapper only when that equality semantics is itself a stable reusable domain concept.
- Comparators used in `distinctUntilChanged(...)`, memoization, selector caches, and Solid / RxJS bridges follow the same rule: decide whether the comparison is about entity identity, full value equality, or special semantics first.
- Any logic that intentionally compares only a subset of fields must make that reason explicit and should stay local to the module that owns that semantics instead of spreading into generic utilities.

### TypeScript Standards

- Use workspace TypeScript project references for inter-package dependency management.
- Node / browser TypeScript packages default to targeting modern ESM hosts; avoid unnecessary CommonJS compatibility layers.
- For enum-like string domains, use `export const Foo = { ... } as const` + `export type Foo = (typeof Foo)[keyof typeof Foo]`; do not scatter raw string unions and magic strings.
- Repeated strings such as public contracts, message types, audit / telemetry vocabulary, and API path segments should be extracted into named constants.
- Optional parameters for public functions use an options object. Only allow a second positional parameter when the parameter is semantically unique, naturally positional, and unlikely to ever need extension.
- Once a public API needs to add a second or further optional parameter, change the second parameter entirely to an options object, even if this is a breaking change in the early stages.
- Options object naming should be stable and readable, avoiding field names like `flag1`, `mode2` that cannot be maintained long-term.
- Test fakes / fixtures should implement minimal interfaces; do not stuff browser global objects or server API responses carelessly as `any`.
- Fixture modules that sit inside a Vitest `include` path but are not tests themselves use the `*.fixture.ts` or `*.fixture.tsx` suffix. The root `vitest.config.ts` excludes that suffix; do not list individual fixture files in `exclude`.
- Use `arktype` as the default internal schema validation library (instead of `zod`). Whenever a public API needs to accept a validation schema from callers, type it with Standard Schema (`StandardSchemaV1`) so public contracts stay decoupled from any specific validator library.
- Use `Temporal` for instants, civil dates, and durations, converting to `Date` only at boundaries whose external library requires that type; `Intl` always comes from the platform. Runtime polyfills live in feature modules as `ensure<Feature>` helpers (such as `ensureTemporal`, `ensureResourceManagement`, and `ensureCrypto`) and are orchestrated by `ensurePolyfills()` from `@ethaxon/amagi-app-core/polyfills`, dynamically loading packaged polyfills (`@js-temporal/polyfill`, `core-js` explicit resource management modules, and non-secure-context `crypto.subtle.digest` / `crypto.randomUUID`) only when missing while leaving native implementations untouched.

### Rust Standards

- Reuse mature crates and upstream types; avoid duplicating semantically similar local structures. SecurityDept-exported OIDC / token-set / resource-server types should be used directly or thinly wrapped.
- Use Snafu for error types; error messages must not leak secrets, database URLs, OIDC client secrets, access tokens, or refresh tokens.
- Follow the [database conventions](003-DATABASE.md#25-migration-implementation-conventions) for SeaORM CRUD, SeaQuery ASTs, typed identifiers and PostgreSQL-specific SQL in runtime code, migrations and tests.
- Tests requiring a real database or OIDC provider should go in `tests/integration/` and preferentially manage Postgres / Dex via testcontainers.

## Configuration contract

### Configuration Loading Standards

Project configuration should be defined as a reusable top-level config model and loaded with Figment, rather than manually writing `std::env::var` parsing item by item in `main.rs` or `config.rs`.

Requirements:

- Configuration loading should prioritize `Figment`, supporting config file + environment overlay.
- Config file should support TOML at minimum; if JSON / YAML is introduced, they should access the same typed model through Figment providers.
- Env overlay uses SecurityDept server-like `__` nesting delimiter strategy, e.g., `AMAGI_SERVER__HOST`, `AMAGI_DATABASE__URL`, `AMAGI_DATABASE__AUTO_MIGRATE`.
- The initial development phase should not introduce legacy config aliases. Only when there is a real published configuration surface, a clear migration window, and a removal plan, may compatibility aliases be introduced with a time-limited deprecation policy.
- OIDC / token-set configuration should reuse SecurityDept's exposed config source / resolver types through a thin boundary mapping instead of maintaining a mirror structure isomorphic to SecurityDept's resolved config (see [Security](008-SECURITY.md)).
- Bool-like configuration must not use ad-hoc `matches!` manual parsing. Use a reusable serde representation such as this project's `BooleanLike` newtype or a confirmed `serde_with` / community helper.
- Invalid bool-like values must produce a configuration error, not silently degrade to `false`.
- Secret fields should uniformly use a redacted wrapper (such as SecurityDept's `SecretString`); `Debug`, error paths, and diagnostic output must not leak plaintext.

The configuration entry point is `amagi-config::ApiServerConfig::load()`: it uses Figment to merge `amagi.config.toml` (falling back to `amagi.toml`) with the `AMAGI_` prefix, `__`-delimited formal env overlay, rejecting flat legacy env aliases.

### Configuration Schema and Example Files

The configuration model must have machine-verifiable schema and example files to avoid structural drift in TOML / JSON / env.

Requirements:

- Provide a JSON Schema aligned with the Rust typed config, preferably generated by `schemars` or equivalent tools from the config struct.
- If OpenAPI 3.1 schema is chosen later, it must also be able to validate the config document structure; do not only maintain natural language field descriptions.
- Provide `examples/amagi.config.toml`, covering the full structure, including server, database, multi-OIDC map, OIDC client union / backend override, OAuth resource server, and other non-sensitive examples.
- Provide `examples/.env.dev`, containing only a few basic and sensitive items suitable for env, such as config file path, port, `AMAGI_DATABASE__URL`, `AMAGI_OIDC_SOURCES__<source>__OIDC__CLIENT_SECRET`; complex structures should be recommended for TOML / JSON / YAML config files.
- CI or tests must verify that the example config can be parsed by the current config loader, and that the schema and example structure remain in sync.

The current repository has committed `amagi.config.schema.json`, `examples/amagi.config.toml`, and `examples/.env.dev`. Tests in `packages/amagi-config` verify that the example config can be parsed by the loader, and that the committed schema matches `schemars` generation output.

### Environments, credentials and seeds

Local, dev and prod use the same typed model with file and environment overlays. Development may explicitly seed a normal library and sample profile; real login/sync tests must also cover an unseeded client and must not require a vault seed. Merge OIDC sources by source key and derive protocol paths from the model. Separate OIDC client and OAuth resource-server settings; reject explicitly enabled token propagation. [Auth configuration](008-SECURITY.md) owns fixed paths and SDK types. A development database may be rebuilt from migrations; a demo must not introduce permanent aliases or default production credentials.

## Production deployment

See [Contributing](CONTRIBUTING.md#building-deployment-images) for building the API and Dashboard images. The [self-hosted deployment guide](010-DEPLOYMENT.md) covers configuring and starting the Compose stack with PostgreSQL 19, along with database maintenance.

## Milestones and Scope

The core control plane covers **Dashboard + desktop extension + normal & Vault libraries**: real OIDC login, cloud CRUD with rich metadata and server-side search, target/rule projection, manual `preview -> apply -> ack` sync with mapping rebuild and conflict resolution, Netscape HTML and native subtree transfers, and WebAuthn passkey step-up Vault access.

| Stage | Core Capabilities and Boundaries | Reference |
| --- | --- | --- |
| Foundation & Identity | Rust API, PostgreSQL migrations with owner RLS, SecurityDept OIDC login and account binding | [Database](003-DATABASE.md), [Security](008-SECURITY.md) |
| Cloud Content & Shared UI | Normal-library/node CRUD, rich metadata, server-side search, OpenAPI output, shared `AppCore` SPA across Dashboard and extension with public/protected route guards | [Domain Model](002-DOMAIN-MODEL.md), [API](004-API.md), [Web UI](007-WEB-UI.md) |
| Versioned Sync & Desktop Adapters | Revision/head/cursor protocol, target & rule projection, conflict resolution, mapping rebuild, WXT extension with shared WebExtension adapter, selected-subtree and HTML import/export | [Sync](005-SYNC.md), [Browser Adapters](006-BROWSER-ADAPTERS.md) |
| Vault & Self-Hosted Hardening | Private Vault libraries with WebAuthn passkey step-up unlock/TTL/lock, audited activity feed, configurable CORS, and extension optional HTTPS host permissions | [Security](008-SECURITY.md), [Browser Adapters](006-BROWSER-ADAPTERS.md) |
| Capture & Daily Ergonomics | One-click active-tab / context-menu / batch-tab capture, URL duplicate lookup, Dashboard PWA + Web Share Target for mobile capture, bulk node operations, library lifecycle (rename/delete), subtree restore, and duplicate/dead-link hygiene | [Browser Adapters](006-BROWSER-ADAPTERS.md), [Web UI](007-WEB-UI.md) |
| Enrichment, Automation & Polish | Optional lightweight `<head>` metadata/favicon enrichment worker (never touching Vaults; no full-page snapshots), scheduled scan + badge notifications, projection rule simulation, executable conflict resolution, i18n, theme/appearance preferences, and global command palette | [Sync](005-SYNC.md), [Web UI](007-WEB-UI.md) |
| Production Packaging & Migration | API and Dashboard container images, PostgreSQL 19 Compose deployment, and Raindrop, Pinboard, and Pocket imports | [Deployment](010-DEPLOYMENT.md), [API](004-API.md) |
| Long-Term Extensions | End-to-end encrypted Vault content (`vault_keys`), shared/read-only collections, webpage content snapshots/archival (deferred until higher product maturity), and broader Safari/mobile native capabilities | [Security](008-SECURITY.md), [Browser Adapters](006-BROWSER-ADAPTERS.md) |

## Verification Strategy

Test validation rules, matching algorithms, and component interactions at the unit level. Use integration tests for database constraints, transactions, and behavior shared across hosts or services. Browser E2E tests cover workflows that depend on a real browser, such as OIDC redirects, downloads, and passkey ceremonies.

- **Standard tests (`just test`)**: Covers Rust unit and integration tests, TypeScript shared package/component tests, and developer CLI tests; does not include WXT browser tests or Playwright E2E.
- **Backend integration**: Uses testcontainers for real PostgreSQL and Dex to verify node CRUD, tree invariants, revision and cursor advancement, preview/apply transactionality, owner RLS, and that ordinary endpoints never leak private content.
- **Frontend and extension**:
  - `just test-extension-wxt`: Uses `wxt/testing/vitest-plugin` and `wxt/testing/fake-browser` to verify the WebExtension adapter, storage, background controller, and manual sync state machine.
  - `just test-e2e-dashboard`: Playwright E2E for Dashboard Web main flows (restoring a bookmark after Dex login, file import and download, and Chromium passkey unlock for Vault). Supports `AMAGI_DASHBOARD_E2E_BROWSERS` for browser matrix selection and reports missing browsers explicitly instead of silently skipping.
  - `just test-e2e-extension-chrome`: Builds Chrome MV3 output and loads it in Playwright persistent Chromium to verify the service worker, popup, and options main paths.
  - `just test-e2e`: Composes the E2E entry points and does not replace `just test`. Playwright artifacts and browser profiles stay under `temp/` or ignored defaults.
  - Firefox and Safari remain covered by build, manifest, and adapter-layer checks by default.

## Documentation and Delivery Conventions

- Format first, then run relevant lint, Rust check / TS typecheck, build, and tests. If environment-dependent checks cannot run, list the blockers and unverified scope honestly in handoff notes.
- Update the owning topic guide in the same change when behavior or architecture changes, keeping English and Chinese paths, meaning, and footer links aligned. Root files own English convention documents; see [Contributing](CONTRIBUTING.md) for checkout and verification rules.
- Topic guides document durable design contracts and significant architectural shifts only. **Do not append iteration execution logs, dated decision journals, test-pass tallies, or pinned minor/patch dependency versions** (unless a breaking change or severe bug requires noting). Release history belongs in `CHANGELOG.md`; temporary working notes belong under `temp/`.
- Tracked source, documentation, and comments must not point at temporary documents or untracked iteration plans. This includes file, module, and comment names that exist only to refer to one. State the current behavior directly.
- Unpublished alpha versions, and implementations that are still demos, should fold database migrations, internal protocol versions, and documentation decisions into the latest state. Do not leave large amounts of obsolete, redundant intermediate history in the implementation. Compatibility for migrations and protocols needs to be kept only after an external release.

[English](009-REPOSITORY-AND-DELIVERY.md) | [中文](../zh/009-REPOSITORY-AND-DELIVERY.md)
