# Contributing

## Local development

Local setup:

```bash
just setup
```

Start local development dependencies, including PostgreSQL and the local Dex OIDC provider:

```bash
just dev-deps
```

The local API uses `dev/amagi.config.local.toml` by default and applies the initial migration when it starts against an empty database. Sign in to the dashboard using the local Dex demo account (`amagi/amagi`) and create a normal library before the first sync.

The Chrome extension dev command uses Playwright’s Chrome for Testing and downloads it on first use. WXT loads the unpacked extension into its dedicated persistent profile under `apps/extension-web/.wxt/chrome-for-testing-data`.

Common loops:

```bash
just dev-api
just dev-dashboard
just dev-extension-chrome
just lint
just typecheck
just test
just build
```

After setup, use the developer CLI to discover and run workspace commands.

```sh
just dev-cli --help
just dev-cli dev --help
just dev-cli deps start
just dev-cli api probe
just dev-cli test cli
```

See the [engineering guide](docs/en/009-REPOSITORY-AND-DELIVERY.md#developer-cli) for command groups, local dependency cleanup, and configuration tooling.

If your non-interactive shell cannot find tools managed by `mise`, wrap commands for that shell only:

```bash
mise exec --command "just lint"
```

Do not add `mise exec` noise to project recipes solely for agent shells.

## Building deployment images

GitHub Actions compiles the API and migration binaries on native Linux amd64 and arm64 runners. One runner builds the Dashboard assets for both architectures. Cargo, the pnpm store, and BuildKit layers have separate caches. `docker/runtime.Dockerfile` packages the compiled artifacts. Pushes to main build and warm caches. A `v<version>` tag publishes both multi-platform images to GHCR with the corresponding version.

For machines without the toolchains or to troubleshoot container builds, use `docker/build.Dockerfile` with the repository root as the build context.

```sh
docker build -f docker/build.Dockerfile --target api-server -t ghcr.io/ethaxon/amagi-api-server:0.1.0 .
docker build -f docker/build.Dockerfile --target dashboard-web -t ghcr.io/ethaxon/amagi-dashboard-web:0.1.0 .
```

For custom image tags, set `AMAGI_API_IMAGE` and `AMAGI_DASHBOARD_IMAGE` in the deployment directory’s `.env`.

## Commit messages

Write commit messages in English. The subject states the purpose of the whole commit. The body, when present, says what problem the change solves and why its parts belong together. List each concrete change when the commit contains more than one.

```text
<type>(<scope>): <purpose of the whole commit>

<what problem this solves, and how>
<why these changes belong in one commit>

Changes:
- <type>(<scope>): what changed and why
- <type>(<scope>): what changed and why

Close #123
```

- `type` is `feat`, `fix`, `refactor`, `perf`, `docs`, `test`, `build`, or `chore`.
- `scope` names the primary area, such as `api-server`, `dashboard-web`, `extension-web`, `app-core`, `bookmarks`, `sync`, `auth`, `db`, or `docs`. Omit `(scope)` when no single area dominates. Each `Changes:` line uses its own scope.
- The subject is one imperative line, names the outcome, and has no trailing period.
- Separate the subject, body, `Changes:`, and footer with blank lines.
- Omit the body when the subject is enough. Omit `Changes:` for a single change. Omit the footer when the commit references no issue or pull request.
- The footer is a Git trailer such as `Close #123` or `Fixes #123`.

```text
feat(sync): register the signed-in client as a spoke

Sign-in still described the client as an installation after the domain
rename. The request field, the local id, and the docs move together so
both hosts record the same spoke.

Changes:
- feat(api-server): accept spoke on user-info and record the authenticated spoke
- refactor(app-core): persist the local spoke id under amagi.spoke.<clientApp>
- docs: describe the user-info spoke payload

Close #123
```

## Editing documentation

Edit the English README, contribution guide and changelog at the repository root. Their names under `docs/en/` are real relative symbolic links. Edit translations and numbered topic guides in their locale directories. When adding a page, update its counterpart, language links and overview index. Resolve links relative to the canonical source file.

On Windows, use a filesystem that supports symlinks and enable Developer Mode or use an account with symlink privileges:

```sh
git clone -c core.symlinks=true https://github.com/ethaxon/amagi.git
```

Changing the configuration on an existing checkout will not convert text placeholders into links. Preserve local changes before recreating the checkout. Run `just check-docs-worktree` while editing and `just check-docs` to also verify link modes and targets in the Git index before delivery. Neither command writes files or stages changes.

[English](CONTRIBUTING.md) | [中文](docs/zh/CONTRIBUTING.md)
