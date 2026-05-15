set dotenv-load := true
set windows-shell := ["pwsh.exe", "-NoLogo", "-ExecutionPolicy", "RemoteSigned", "-Command"]

setup:
    mise install
    pnpm install
    cargo check --workspace --all-features

build-dashboard:
    cd apps/dashboard-web && pnpm build

build-extension:
    cd apps/extension-web && pnpm build

build-extension-chrome:
    cd apps/extension-web && pnpm build:chrome

build-extension-firefox:
    cd apps/extension-web && pnpm build:firefox

build-extension-safari:
    cd apps/extension-web && pnpm build:safari

smoke-extension-chrome:
    cd apps/extension-web && pnpm smoke:chrome

build-api:
    cargo build --manifest-path apps/api-server/Cargo.toml

build: build-api build-dashboard build-extension

dev-api:
    watchexec --watch apps/api-server --watch packages --watch dev --exts rs,toml -- cargo run --manifest-path apps/api-server/Cargo.toml -- --config dev/amagi.config.local.toml

dev-dashboard:
    cd apps/dashboard-web && pnpm dev

dev-extension-chrome:
    cd apps/extension-web && pnpm dev:chrome

dev-extension-firefox:
    cd apps/extension-web && pnpm dev:firefox

dev-extension-safari:
    cd apps/extension-web && pnpm dev:safari

dev-deps:
    docker compose -f devdeps.compose.yaml up

dev-deps-clean:
    docker compose -f devdeps.compose.yaml down -v

dev:
    zellij --layout zellij-dev.kdl

lint-rs:
    cargo clippy --workspace --all-features --all-targets

lint-ts:
    pnpm lint

lint: lint-rs lint-ts

fix-rs:
    cargo clippy --workspace --all-features --all-targets --fix --allow-dirty

fix-ts:
    pnpm lint-fix

fix: fix-rs fix-ts

test-ts:
    pnpm test

test-extension-wxt:
    cd apps/extension-web && pnpm test:wxt

test-e2e-dashboard:
    cd apps/dashboard-web && pnpm test:e2e

test-e2e-extension-chrome:
    cd apps/extension-web && pnpm test:e2e:chrome

test-e2e: test-e2e-dashboard test-e2e-extension-chrome

test-rs:
    cargo test --workspace --all-features

test: test-rs test-ts

typecheck:
    pnpm typecheck

# for playwright for linux except debian/ubuntu
setup-distrobox:
    distrobox create --name playwright-env --image ubuntu:24.04
    distrobox enter playwright-env -- bash -c "mise trust 2> /dev/null && pnpm exec playwright install --with-deps webkit"

[windows]
setup-playwright:
    pnpm exec playwright install --with-deps webkit chromium firefox

[macos]
setup-playwright:
    pnpm exec playwright install --with-deps webkit chromium firefox

[linux]
setup-playwright:
    #!/usr/bin/env bash
    set -euo pipefail
    # if is debian/ubuntu, we can install playwright dependencies via playwright install
    # if is arch/manjaro/cachyos, we need to install playwright dependencies via pacman
    # for other distros, please refer to https://playwright.dev/docs/installation#linux-dependencies and install dependencies via system package manager
    if [[ -f /etc/os-release ]] && grep -Eq "debian|ubuntu" /etc/os-release; then
        pnpm exec playwright install --with-deps webkit chromium firefox
    elif [[ -f /etc/os-release ]] && grep -Eq "arch|manjaro|cachyos" /etc/os-release; then
        sudo pacman -S --needed --noconfirm chromium firefox
        just setup-distrobox
    else
        echo "Please install chromium and firefox via your system package manager, or set AMAGI_PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH / AMAGI_PLAYWRIGHT_FIREFOX_EXECUTABLE_PATH before running Dashboard E2E."
    fi
