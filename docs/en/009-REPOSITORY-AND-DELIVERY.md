# Engineering and delivery

Applications own composition; reusable business logic lives in packages. See [Contributing](CONTRIBUTING.md) for setup and local commands.

| Location | Responsibility |
| --- | --- |
| `apps/api-server` | Axum routes, configuration wiring and process lifecycle |
| `apps/dashboard-web`, `apps/extension-web` | Web and WXT hosts, entry points and platform capabilities |
| `packages/amagi-app-core` | Shared routes, UI, Effect service graph, manual sync and WebExtension adapters |
| `packages/amagi-bookmarks`, `amagi-sync` | Library transactions, revisions and sync protocol |
| `packages/amagi-auth`, `amagi-securitydept`, `amagi-config` | Application identity, SDK integration and typed configuration |
| `packages/amagi-db`, `amagi-db-migration`, `amagi-test-utils` | Persistence, migrations and integration-test support |
| `scripts/dev-cli.ts`, `scripts/commands/`, `scripts/lib/` | Developer CLI registry, argument handling, and operations |

### Following a request through the crates

- `apps/api-server` owns process startup, AppState, routes, extractors and response mapping. Every normal-library write goes through `amagi-bookmarks`; handlers do not write SeaORM entities, advance clocks or assemble audit JSON. See the [domain model](002-DOMAIN-MODEL.md) for tree invariants.
- `amagi-securitydept` resolves per-source config and initializes SDK clients lazily. `amagi-auth` maps verified claims to application principals and owns account binding, bearer lookup and frontend configuration projection. Protocol handling and business authorization remain separate. See [security](008-SECURITY.md) for fixed callback paths and prohibited settings.
- `amagi-db` owns connections, entities, transaction-local RLS context and readiness. `amagi-db-migration` exposes both a CLI and a library Migrator. Controlled auto-migration calls the library, not a subprocess. See the [database lifecycle](003-DATABASE.md) for unconfigured, connection-failure and migration-failure behavior.
- Share Postgres/Dex container setup through `amagi-test-utils`; keep business scenarios in each crate's `tests/integration/main.rs` test entry point. A test of an owner boundary must not bypass it with an unrestricted administrator connection.

### Shared packages and dependency direction

Server-side `amagi-sync` owns register/session/feed/preview/apply/ack and the repositories and DTOs for previews, conflicts, cursors and mappings. Sync writes reuse the transaction-scoped mutation API of `amagi-bookmarks`; HTTP handlers do not reimplement mutations or clock advancement. For migrations and RLS, follow the [database migration, identity and isolation rules](003-DATABASE.md): reuse identifiers and predicates and isolate PostgreSQL-specific DDL.

Client transfer algorithms and Netscape HTML handling belong in app-core's WXT-independent `infra/manual-sync`. `infra/webext` owns native IDs, trees, capabilities, apply operations and browser storage; extension entrypoints wire messaging and the environment. Share API clients, DTOs, error mapping and auth/session access across hosts without requiring a separate SDK package for each responsibility.

Effect layers construct domain services explicitly; SolidJS and Router consume the same services. Public reads and commands wait for the resource they need or terminate on disposal. Reserve the `_` prefix for private synchronous escape hatches; never expose an internal peek as a public API. Scope finalizers own cleanup rather than repeated disposed checks at every call site. Separate public discovery/auth HTTP from protected business HTTP: business clients supply relative paths, API base URL and business headers; the interceptor decides whether to attach credentials after URL resolution. Use the released SecurityDept SDK's registry, auth decision and header; prefer an available SDK route adapter and otherwise call the domain service. See [Web UI](007-WEB-UI.md) for state, forms, host lifetimes and reactivity rules.

## Developer CLI

Run `just setup` on a fresh checkout. Once dependencies are installed, use `just dev-cli --help` or `pnpm dev-cli --help`. Use `just dev-cli <group> --help` for subcommands. The root `justfile` imports domain recipes from `justfiles/` and loads the local `.env`; existing recipes such as `just dev`, `just test`, and `just typecheck` remain direct entry points.

| Group | Workflows |
| --- | --- |
| `setup`, `dev`, `build` | Set up the workspace or Playwright, start the full Zellij session or one host, and build the API, Dashboard, or extension. `dev extension` defaults to Chrome. `build extension` defaults to Chrome and Firefox. Both accept `--browser` with `chrome`, `firefox`, or `safari`. |
| `deps` | Run PostgreSQL and Dex in the foreground with `up` or in the background with `start`. Use `status` and `logs` to inspect them. `stop` keeps the data. `reset` removes Compose volumes and requires `--yes` in the default unattended mode. Use `--interactive` to confirm in a terminal or `--no-interactive --yes` to confirm in automation. |
| `check`, `format`, `fix`, `test` | Run format, lint, type and documentation checks, apply formatter or linter fixes, and select regular Rust/TS, developer CLI, WXT or Playwright tests. `check docs --worktree-only` checks files and links during editing. `check docs` also verifies the Git index. |
| `api` | `probe` checks both `/healthz` and `/readyz` and exits with a failure if either check fails. `openapi` prints the running server's OpenAPI JSON to stdout. Both default to `http://localhost:7800` and accept `--url`. |
| `config` | `check` verifies the Rust config tests, including the example TOML and checked-in JSON Schema. `schema` prints JSON Schema generated from the same Rust types to stdout. |

`just test-dev-cli` runs the CLI tests independently. The regular TypeScript suite also runs them. `just typecheck` includes `tsconfig.scripts.json` so the CLI entry point, commands, libraries, and tests are checked with the workspace.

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

### Rust Standards

- Reuse mature crates and upstream types; avoid duplicating semantically similar local structures. SecurityDept-exported OIDC / token-set / resource-server types should be used directly or thinly wrapped.
- Use Snafu for error types; error messages must not leak secrets, database URLs, OIDC client secrets, access tokens, or refresh tokens.
- SeaORM entity / ActiveModel is the default boundary for normal CRUD; raw SQL is only retained in small boundaries such as migration / RLS DDL, `set_config/current_setting`, and readiness probes that ORM cannot easily express.
- Tests requiring a real database or OIDC provider should go in `tests/integration/` and preferentially manage Postgres / Dex via testcontainers.

## Configuration contract

### Configuration Loading Standards

Project configuration should be defined as a reusable top-level config model and loaded with Figment, rather than manually writing `std::env::var` parsing item by item in `main.rs` or `config.rs`.

Requirements:

- Configuration loading should prioritize `Figment`, supporting config file + environment overlay.
- Config file should support TOML at minimum; if JSON / YAML is introduced, they should access the same typed model through Figment providers.
- Env overlay uses SecurityDept server-like `__` nesting delimiter strategy, e.g., `AMAGI_SERVER__HOST`, `AMAGI_DATABASE__URL`, `AMAGI_DATABASE__AUTO_MIGRATE`.
- The initial development phase should not introduce legacy config aliases. Only when there is a real published configuration surface, a clear migration window, and a removal plan, may compatibility aliases be introduced with a time-limited deprecation policy.
- OIDC / token-set configuration should prioritize reusing SecurityDept exposed config source / resolver types; if the current upstream version has not yet exposed a directly reusable Figment provider, maintain a boundary mapping in the amagi typed config to avoid falling back to item-by-item manual env parsing.
- Before implementing OIDC / token-set / OAuth resource server configuration, you must read `~/workspace/securitydept/docs/en/020-AUTH_CONTEXT_AND_MODES.md`, `~/workspace/securitydept/docs/en/007-CLIENT_SDK_GUIDE.md`, and `~/workspace/securitydept/apps/server/src/config.rs`.
- Bool-like configuration must not use ad-hoc `matches!` manual parsing. Use a reusable serde representation such as this project's `BooleanLike` newtype or a confirmed `serde_with` / community helper.
- Invalid bool-like values must produce a configuration error, not silently degrade to `false`.
- Secret fields should uniformly use a redacted wrapper; `Debug`, error paths, and diagnostic output must not leak plaintext.

The current implementation entry is `amagi-config::ApiServerConfig::load()`: it uses Figment to merge `amagi.config.toml` (falling back to `amagi.toml`) with the `AMAGI_` prefix, `__`-delimited formal env overlay. Only formal typed config keys are accepted as env entries, e.g., `AMAGI_SERVER__HOST`, `AMAGI_DATABASE__AUTO_MIGRATE`, `AMAGI_OIDC_SOURCES__default__OIDC__CLIENT_ID`; legacy aliases like `AMAGI_API_HOST`, `AMAGI_OIDC_CLIENT_ID`, `AMAGI_DATABASE_URL` are no longer accepted.

`packages/amagi-config` still retains the amagi host-side typed config entry, used to express the `oidc_sources` map, fixed routes/policies, schema, and env overlay; secret fields have already been migrated to SecurityDept upstream `SecretString`. `packages/amagi-securitydept` has been shrunk to a thin adapter; resolver/gateway directly consumes SecurityDept `0.3.x`'s typed config, resolved config, and SDK client/service types, only adding amagi-owned source metadata and fixed paths on top. Do not maintain a mirror projection in amagi that is essentially isomorphic to SecurityDept's resolved config.

### Configuration Schema and Example Files

The configuration model must have machine-verifiable schema and example files to avoid structural drift in TOML / JSON / env.

Requirements:

- Provide a JSON Schema aligned with the Rust typed config, preferably generated by `schemars` or equivalent tools from the config struct.
- If OpenAPI 3.1 schema is chosen later, it must also be able to validate the config document structure; do not only maintain natural language field descriptions.
- Provide `amagi.config.example.toml`, covering the full structure, including server, database, multi-OIDC map, OIDC client union / backend override, OAuth resource server, and other non-sensitive examples.
- Provide `.env.example`, containing only a few basic and sensitive items suitable for env, such as config file path, port, `AMAGI_DATABASE__URL`, `AMAGI_OIDC_SOURCES__<source>__OIDC__CLIENT_SECRET`; complex structures should be recommended for TOML / JSON / YAML config files.
- CI or tests must verify that the example config can be parsed by the current config loader, and that the schema and example structure remain in sync.

The current repository has committed `amagi.config.schema.json`, `amagi.config.example.toml`, and `.env.example`. Tests in `packages/amagi-config` verify that the example config can be parsed by the loader, and that the committed schema matches `schemars` generation output.

### Environments, credentials and seeds

Local, dev and prod use the same typed model with file and environment overlays. Development may explicitly seed a normal library and sample profile; real login/sync tests must also cover an unseeded client and must not require a vault seed. Merge OIDC sources by source key and derive protocol paths from the model. Separate OIDC client and OAuth resource-server settings; reject explicitly enabled token propagation. [Auth configuration](008-SECURITY.md) owns fixed paths and SDK types. A development database may be rebuilt from migrations; a demo must not introduce permanent aliases or default production credentials.

## Delivery roadmap and acceptance

Phase identifiers describe capabilities; T identifiers locate deliverables, not completion status or a rigid schedule. The current delivery unit is **Dashboard + desktop extension + normal libraries**. Real login, bookmark management, selected subtrees and HTML exchange must work independently. Basic rules and conflict display are in scope; the full conflict center, vaults, archive workers, advanced search ranking, native mobile shells and team ACLs are not prerequisites.

| Capability | Prerequisite | Deliverable and observable result |
| --- | --- | --- |
| Phase 0: repository foundation | Agreed product terminology and ownership | **T1**: the README leads to developer setup and paired topic guides; apps are runnable hosts and packages are reusable. The workspace and toolchain support the checks below. |
| Phase 1: backend, database and identity | Configuration can be validated without real secrets; distinguish process liveness from DB readiness | **T2**: start the Rust API and check config, redacted logs, errors, `/healthz` and `/readyz`. **T3**: migrate an empty PostgreSQL database, covering users, external identity bindings, devices, browser clients, libraries, nodes, metadata and revision/sync records. Verify owner RLS, not just table creation. **T4**: exercise real SecurityDept backend OIDC login, callback and account binding; base login does not grant vault access. See [database](003-DATABASE.md) and [security](008-SECURITY.md). |
| Phase 2: cloud content | Bound principal; all writes run in an owner transaction | **T5**: create, read, update and delete via normal-library APIs. **T6**: browse and edit in Dashboard Libraries; a demo action is not CRUD. **T15**: Rust supports CRUD for folders, bookmarks and separators, move, restore and safe recursive deletion. Invalid parents and cross-owner writes produce no revision. Generated Rovo OpenAPI is readable and matches handler paths, schemas, errors and auth. **T16**: Dashboard and extension share tree, editor and business client; reading back from the other host shows the result. Metadata, basic search and audit follow the [domain](002-DOMAIN-MODEL.md) and [API contracts](004-API.md); advanced ranking is not required. |
| Phase 3: versioned sync | Stable cloud node identity; content, revision and library head commit together | **T7**: use the revision feed, library head and per-client cursor to distinguish server commitment from local application. **T8**: provide register/session/feed/preview/apply/ack; verify confirmation, conflicts, expired previews, repeated apply and mapping repair. Local failure preserves recovery state without ack. See the [sync protocol](005-SYNC.md). |
| Phase 4: desktop adapter | Sync core runs without WXT; host capabilities are declared, not assumed | **T9**: WXT owns manifests, entrypoints and target builds; the worker can register, scan, preview, apply and ack. **T10**: use one WebExtension adapter for tree reads, writes, persisted mappings and reconciliation of new IDs. Handle differences through target, manifest version, entrypoint filtering and capability detection. Load Chrome MV3 for real; verify Firefox/Safari builds and manifests. Do not request `<all_urls>` by default or treat local dev permissions as production self-hosted authorization. |
| Phase 5: target projections | Registered clients, normal library and versioned tree | **T11**: manage profiles, targets and include/exclude/readonly rules through API and UI; two targets for one user receive different projections and preview explains why. **T17**: select both endpoints explicitly; exercise overwrite import/export and merge import/export. Test Firefox toolbar via Amagi to Chrome toolbar, Firefox toolbar to mobile bookmarks, and Chrome toolbar excluding the `work` subtree. Check sibling deduplication, destination and untouched siblings. Only the extension promises native tree access; see [subtree sync](005-SYNC.md) for rule and exclusion semantics. |
| Phase 6: private libraries (later) | Normal libraries work independently; distinct library kind and visibility policy | **T21**: issue a time-limited unlock session through WebAuthn/step-up. Verify denial, expiry, search isolation and exclusion from normal sync. Neither table existence nor successful base login proves unlock. See [security](008-SECURITY.md). |
| Phase 7: conflicts | Preview distinguishes applicable changes from conflicts and identifies affected nodes and targets | Normal libraries need a basic conflict view without silent overwrite. The enhanced workflow adds a conflict list, both sides of the change, manual resolution and an updated preview. Show that a user can explain and resolve the conflict, not merely open the page. |
| Phase 8: Safari and mobile web | Choose the exchange mechanism by actual platform capability | **T20** HTML backup/restore ships with normal libraries: on both hosts, import Netscape HTML to a selected location, export a selected subtree and exclude subtrees. Persist import plans in `html_import_previews`; do not mutate before confirmation. Apply validates owner, library, head clock, expiry and confirmation. Broader Safari goals are save-current-page, search, lightweight bridging and mobile web/PWA access. A successful build does not imply native two-way sync. See [browser adapters](006-BROWSER-ADAPTERS.md). |

### Cross-phase host requirements

- **T12, real local workflow**: `just dev` brings together Postgres, Dex, API, Dashboard and WXT. Use the demo's `default` source and matching client credentials; verify login, binding, explicit normal-library creation/read, extension session, preview, apply, local write and ack. With no included library, return `manual_sync_no_included_library` and offer explicit creation; never create it in the worker. Tests may substitute the production service contract, not introduce a pasted bearer or mock-only product behavior.
- **T13, harnesses; T14, behavioral coverage**: establish repeatable fixtures and runnable Dashboard, WXT and real MV3 entrypoints below, then cover guards, API errors and empty states, profile/rule/target CRUD, failed library creation, message lifecycle, storage and adapter failures. Starting a harness is not evidence those branches passed.
- **T18, full SPA**: use SolidJS 2.0, TanStack Router/Query/Form Core/Store, RxJS and shared DaisyUI + Tailwind CSS. The popup is a compact full surface, not a menu linking to options. Exercise CRUD, search, sync, HTML and native transfer entrypoints; preserve task context across surfaces. Inspect desktop, mobile, popup, options and side panel using the [Web UI contract](007-WEB-UI.md); neither fixed width nor text-only assertions are acceptable.
- **T19, public entrypoints; T19.5, state matrix**: when unconfigured, meta is unreachable or no selected source is authenticated, navigation and direct route guards expose only Welcome/Client Settings. Public `GET /api/client/meta` requires no bearer and projects only safe source, login and configuration paths. Failed meta prioritizes settings; reachable meta without a session prioritizes enabled-source login over settings; authenticated users enter the host's core workspace. Protected entrypoints require the selected source, an SDK authentication decision and a usable header. Use the [settings contract](007-WEB-UI.md) to exercise endpoint drafts/save/reset/check, session selection, enabled sources, log level, disabled and empty states. Test the basic/advanced collapsible panels at narrow widths, not just grid reflow.

### Test entry points and environments

`just test` runs ordinary Rust/TS tests, not WXT or browser E2E. Dashboard detection distinguishes system browsers, Playwright-managed browsers and executable overrides. If no browser is usable, report the reason and suggest `just setup-playwright` or the matching `AMAGI_PLAYWRIGHT_*_EXECUTABLE_PATH`. Chrome MV3 tests must load the built extension; do not use the Dashboard system-browser fallback for extension sideloading.

Dashboard requests Chromium by default. To cover other engines, configure `AMAGI_DASHBOARD_E2E_BROWSERS` as `chromium,firefox,webkit`; this selects a test matrix, not an executable path. Distinguish `system_executable`, `playwright_managed` and `environment_override` in reports. Dashboard Playwright webServer starts local dependencies, API and Vite for the default Dex login. WXT tests use fake-browser for storage and messaging; MV3 E2E must discover the real service worker, open popup/options and obtain background status.

## Verification and delivery

### Backend Must Cover

- Node CRUD
- Move/reorder
- Revision generation
- Preview/apply
- Cursor advance
- For normal libraries, verify private content cannot leak through ordinary APIs or sync. Add vault authorization, visibility and unlock-expiry tests when Phase 6 is exposed.

### Frontend Must Cover at Minimum

- Shared TS package host-neutral APIs, host-specific subpaths, and injectable transport
- Dashboard API client, auth panel, profile/rule UI, and explicit normal-library creation action
- Dashboard Playwright E2E: at least unauthenticated state, SecurityDept token-set / Dex login callback, normal demo library creation, and the business API bearer-header main path
- The Playwright browser harness should support non-Debian Linux hosts: prefer detected system browsers / Playwright-managed browsers, expose available / blocked / unavailable state, and never treat silent skips as coverage
- The Dashboard baseline test set needs to cover auth state, API error/empty/loading states, profile/rule/target CRUD UI, normal-library creation error handling, and browser harness detection branches for available / blocked / unavailable / unknown requested browsers
- Dashboard / Extension frontend refactors must include component tests and Playwright / Chrome MV3 E2E coverage for app shell navigation, responsive layout, loading/empty/error states, CRUD main paths, and destructive confirmation; tests must not only assert that text exists.
- Vault unlock flow enters E2E once the vault iteration starts

### Extension Must Cover at Minimum

- Low-level adapter and mid-level background controller tests use Vitest + WXT testing support; tests that need WebExtension APIs should use `wxt/testing/vitest-plugin` and `wxt/testing/fake-browser`, not long-lived incomplete hand-written browser mocks
- Register, load tree, diff/scan, apply ops, mapping reconcile, and ack
- Popup/options/background messaging, auth state restore, and typed error CTA
- The extension baseline test set needs to cover options save/validation, popup button states, background message lifecycle, capability detection, bookmark adapter apply ops, storage persistence, manual sync preview/apply success path, typed error paths, and extension E2E popup/options/status main paths
- Once popup becomes the full extension SPA, E2E must cover at least popup cloud bookmark CRUD entrypoints, search or tree navigation, sync/import/export entrypoints, and context-preserving handoff to options/side panel when needed.
- Chrome MV3 E2E uses Playwright bundled Chromium with a persistent context to load the WXT `chrome-mv3` build output; parse the extension id from the service worker URL, then open `chrome-extension://<id>/popup.html` / `options.html` to validate UI
- Extension E2E prefers `channel: "chromium"` and loads `.output/chrome-mv3` with `--disable-extensions-except` / `--load-extension`; do not treat Chrome / Edge side-loading as the baseline
- Firefox / Safari remain covered by build / manifest / adapter-layer checks unless a stable harness is explicitly adopted; they are not first-stage extension E2E pass criteria

### E2E Commands and Reports

- `just test-e2e-dashboard`: Dashboard Web Playwright E2E for the pure Web UI and token-set login happy path
- `just test-extension-wxt`: WXT/Vitest extension unit and light integration tests
- `just test-e2e-extension-chrome`: build `chrome-mv3`, load it in Playwright persistent Chromium, and validate popup/options/background main paths
- `just test-e2e`: compose the E2E smoke commands; this does not replace `just test`
- Playwright artifacts, traces, screenshots, browser user data, and temporary auth state should be written under `temp/` or Playwright's ignored default output, not committed to git


### Completion and handoff

Format first; then run relevant lint, Rust checks / TS type checks, builds, unit and integration tests, and host verification for changed user paths. For each check that cannot run, the Summary or Review must name the command, blocker and behavior left unverified. A manual smoke is not automated coverage. The feature must match its contract, explain failures, preserve cloud authority and vault isolation, and introduce no undocumented behavior. See [repository instructions](../../AGENTS.md) for shell, YAML and cross-platform just recipes.

Update the owning topic in the same change: [domain](002-DOMAIN-MODEL.md), [database](003-DATABASE.md), [API](004-API.md), [sync](005-SYNC.md), [browser capabilities](006-BROWSER-ADAPTERS.md), [Web UI](007-WEB-UI.md) or [security](008-SECURITY.md). Update this guide for engineering boundaries and delivery criteria. README and AGENTS are entry points. Keep topic paths, meaning and footer links equivalent in both languages; root files own English convention documents. See [Contributing](CONTRIBUTING.md) for checkout and checks.

Record release changes in CHANGELOG. Use `temp/IMPL_ITERn_GUIDE_zh.md` for the implementation plan, `temp/IMPL_ITERn_SUMMARY_zh.md` for results and `temp/IMPL_ITERn_REVIEWx.md` for reviews; restart x at 1 per iteration and append fix summaries to the corresponding review rather than creating separate fix files.

[English](009-REPOSITORY-AND-DELIVERY.md) | [中文](../zh/009-REPOSITORY-AND-DELIVERY.md)
