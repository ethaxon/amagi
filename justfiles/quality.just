fmt:
    cargo fmt --all
    pnpm exec biome format --write

fmt-check:
    cargo fmt --all --check
    pnpm exec biome format

lint-rs:
    cargo clippy --workspace --all-features --all-targets

lint-ts:
    pnpm lint

check-docs:
    node scripts/dev-cli.ts check docs

check-docs-worktree:
    node scripts/dev-cli.ts check docs --worktree-only

lint: lint-rs lint-ts check-docs-worktree

fix-rs:
    cargo clippy --workspace --all-features --all-targets --fix --allow-dirty

fix-ts:
    pnpm lint-fix

fix: fix-rs fix-ts

typecheck:
    pnpm typecheck

check-config:
    cargo test -p amagi-config --locked

config-schema:
    @cargo run --quiet --locked -p amagi-config --example config-schema

test-ts:
    pnpm test

test-dev-cli:
    pnpm test:dev-cli

[working-directory: 'apps/extension-web']
test-extension-wxt:
    pnpm test:wxt

[working-directory: 'apps/dashboard-web']
test-e2e-dashboard:
    pnpm test:e2e

[working-directory: 'apps/extension-web']
test-e2e-extension-chrome:
    pnpm test:e2e:chrome

[working-directory: 'apps/extension-web']
smoke-extension-chrome:
    pnpm smoke:chrome

[working-directory: 'apps/extension-web']
smoke-extension-manifest-chrome:
    pnpm manifest:smoke:chrome

[working-directory: 'apps/extension-web']
smoke-extension-manifest-firefox:
    pnpm manifest:smoke:firefox

[working-directory: 'apps/extension-web']
smoke-extension-manifest-safari:
    pnpm manifest:smoke:safari

test-e2e: test-e2e-dashboard test-e2e-extension-chrome

test-rs:
    cargo test --workspace --all-features

test: test-rs test-ts
