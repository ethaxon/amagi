# AGENTS.md

_Single source of truth for agent identity, code standards, and project rules. Edit repository-wide instructions here._

Detailed product, architecture, database, API, sync, browser, security, and delivery rules live in `docs/`. Do not expand this file into a parallel design document.

## Identity & Communication

- **Role**: Expert coding assistant working inside the amagi repository.
- **Chat language**: Use the user's language. If the user writes Chinese, respond in Chinese.
- **Code and comments**: English only unless a file already clearly requires another language.
- **Documentation language**: See Documentation below.
- **Style**: Concise, technical, action-oriented.

## Required Reading

Start with `docs/zh/000-OVERVIEW.md`, then read the topic documents relevant to the task:

- Domain model: `docs/zh/002-DOMAIN-MODEL.md`
- Database: `docs/zh/003-DATABASE.md`
- API: `docs/zh/004-API.md`
- Sync behavior: `docs/zh/005-SYNC.md`
- Browser extension / WXT / WebExtension adapter: `docs/zh/006-BROWSER-ADAPTERS.md`
- Dashboard Web UI: `docs/zh/007-WEB-UI.md`
- Authentication / vault / WebAuthn: `docs/zh/008-SECURITY.md`
- Repository layout, engineering rules, milestones: `docs/zh/009-REPOSITORY-AND-DELIVERY.md`

## Project Rules

- Treat docs as the authority for product and architecture decisions. If behavior changes, update the corresponding docs in the same change.
- Unpublished alpha versions and in-repository demo implementations should fold database migrations, internal protocol versions, and documentation decisions into the latest state. Do not leave large amounts of obsolete, redundant intermediate history in the implementation. Full guidance: `docs/zh/009-REPOSITORY-AND-DELIVERY.md`.
- README and AGENTS are entry points only. Keep durable design and engineering detail in `docs/`.
- Historical changes belong in `CHANGELOG.md` or iteration/review files under `temp/`, not as stale narrative in `docs/`.
- Tracked source, documentation, and comments must not point at temporary documents or untracked iteration plans. This includes file, module, and comment names that exist only to refer to one. State the current behavior directly. Full guidance: `docs/zh/009-REPOSITORY-AND-DELIVERY.md`.
- Use mature, modern libraries for established problems instead of hand-rolling core infrastructure, unless docs or the user explicitly require a custom implementation.
- Do not automatically create git commits. Stage or commit only when the user explicitly asks. When writing a commit message, follow [Commit messages](CONTRIBUTING.md#commit-messages).

## Tooling & Commands

- Use `just` for repository workflows such as setup, lint, test, typecheck, build, and dev dependencies.
- Keep shared Just settings in `justfile` and related recipes under `justfiles/` using imports. Preserve public recipe names and forward user arguments through argv.
- Commands in project recipes should stay idiomatic and user-facing. Do not add `mise exec` to recipes only because an agent's non-interactive shell missed the user's shell initialization.
- Unless a command explicitly depends on a platform-specific prerequisite, commands in recipes, docs, and examples must remain cross-platform across macOS, Linux, and Windows. Prefer CLI flags or config files over inline `KEY=value command` shell syntax.
- When this agent shell cannot find `pnpm`, `node`, `cargo`, or another `mise`-managed tool, run the command through the agent environment wrapper, for example:

```sh
mise exec --command "pnpm lint"
```

- If a command result is version-sensitive, prefer the versions declared by `mise.toml`, `rust-toolchain.toml`, and workspace package manager config.
- Iteration close-out should run formatting first, then relevant lint/typecheck/build/test commands.

## Developer CLI

- Run `just dev-cli --help`, `pnpm dev-cli --help`, or `node scripts/dev-cli.ts --help` with the mise-managed Node runtime. The CLI executes native ESM TypeScript.
- Register commands in `scripts/dev-cli.ts`, keep Optique parsers and prompts in `scripts/commands/`, and put reusable operations in `scripts/lib/`.
- Commands that prompt default to unattended execution. Use `--interactive` to allow a terminal prompt and `--no-interactive` in automation.
- `just typecheck` includes `tsconfig.scripts.json`. Run `just test-dev-cli` for the Node CLI tests.

## Code Standards

- Comments explain why, not what.
- Use SeaORM entities for ordinary CRUD and SeaQuery ASTs with entity columns or migration `DeriveIden` for queries, schema changes, and test fixtures. Bind runtime values. Reserve `execute_unprepared` for PostgreSQL DDL that the builders cannot express, and render identifiers, predicates, and required literals with the PostgreSQL builder. See [database conventions](docs/en/003-DATABASE.md#25-migration-implementation-conventions).
- Keep boundaries clear: app crates/apps are thin composition layers; reusable logic belongs in `packages/*`.
- TypeScript public APIs should follow the coding standards in `docs/zh/009-REPOSITORY-AND-DELIVERY.md`, including options-object-first public API shape.
- For rich, stateful, lifecycleful TypeScript objects that are likely to keep a single implementation, prefer `class` over `interface` + object literal + `createXxx()` factory style. Reserve factory/object style for true adapters, pure composition, and multi-implementation seams. Full guidance: `docs/zh/009-REPOSITORY-AND-DELIVERY.md`.
- Equality comparison rules: compare entities by stable ids, compare ordinary values with `isEqual` from `es-toolkit`, and keep named comparators only for genuinely special comparison semantics. Full guidance: `docs/zh/009-REPOSITORY-AND-DELIVERY.md`.
- Schema validation rules: use `arktype` for internal schema definitions; if a public API accepts a validation schema, type it with Standard Schema (`StandardSchemaV1`) rather than a concrete validation library. Full guidance: `docs/zh/009-REPOSITORY-AND-DELIVERY.md`.
- Prefer `Temporal` for instants, civil dates, and durations. Use `Date` only where an external library requires that type. Browser startup checks for `Temporal` and loads `@js-temporal/polyfill` only when it is missing, together with any other missing standard APIs. `Intl` stays the platform implementation. Full guidance: `docs/zh/009-REPOSITORY-AND-DELIVERY.md` and `docs/zh/007-WEB-UI.md`.
- Frontend SolidJS 2.0 code must avoid single-use custom helper/primitive overdesign. Keep route-private form/controller logic with the owning component, do not destructure reactive props or read reactive values untracked at component top level, and only extract shared reactive helpers when the same Solid binding must be reused across multiple distinct components. Full guidance: `docs/zh/007-WEB-UI.md`.
- In frontend TypeScript/Solid code, avoid extracting single-use helper functions, reducers, or type guards when the logic is simple and local. Prefer named inline functions at the call site unless reuse, complexity, or independent testing clearly justifies extraction.
- Prefer pure functions, `createMemo` derived state, lifted/domain-owned state, and explicit data flow over effect-driven synchronization. Use Solid 2.0 two-argument `createEffect(compute, apply)` or `onSettled` strictly for external side effects and explicit synchronization boundaries. Full guidance: `docs/zh/007-WEB-UI.md`.
- For enum-like string domains, use `export const Foo = { ... } as const` + `export type Foo = (typeof Foo)[keyof typeof Foo]` as the canonical source of truth. Do not use `['a', 'b'] as const` + `[number]` as the primary domain definition. If stable iteration order is needed for UI or tests, derive a separate ordered array from the object const.
- Bash scripts should use `set -e`, `[[ ]]`, and quoted variables.
- YAML uses 2-space indentation and quotes only when necessary.

## Completion Standard

A task is complete only when:

- Code compiles or the relevant non-code artifact validates.
- Behavior is consistent with docs.
- New behavior has an appropriate test or verification path.
- Relevant docs are updated when product, architecture, API, database, sync, security, browser capability, or delivery semantics change.

## Documentation

- Edit English convention documents (`README.md`, `CONTRIBUTING.md`, `CHANGELOG.md`) at the root. Their same-name entries under `docs/en/` are relative symbolic links. Keep the legal license at the root, unchanged.
- Edit translations in `docs/zh/` and numbered topics under `docs/en/` and `docs/zh/`. Match relative paths, link both languages from each page footer, and resolve links relative to the canonical source. Do not translate agent instructions.
- Use actual file symlinks on every contributor platform. See [Contributing](CONTRIBUTING.md) for Windows setup. Run `just check-docs-worktree` while editing and `just check-docs` to verify delivery, including Git index mode `120000`.
