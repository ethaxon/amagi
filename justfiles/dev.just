dev-api:
    watchexec --watch apps/api-server --watch packages --watch dev --exts rs,toml -- cargo run --manifest-path apps/api-server/Cargo.toml -- --config dev/amagi.config.local.toml

[working-directory: 'apps/dashboard-web']
dev-dashboard:
    pnpm dev

[working-directory: 'apps/extension-web']
dev-extension-chrome:
    pnpm dev:chrome

[working-directory: 'apps/extension-web']
dev-extension-firefox:
    pnpm dev:firefox

[working-directory: 'apps/extension-web']
dev-extension-safari:
    pnpm dev:safari

dev-deps:
    docker compose --project-directory . -f dev/deps.compose.yaml up

dev-deps-start:
    docker compose --project-directory . -f dev/deps.compose.yaml up -d

dev-deps-stop:
    docker compose --project-directory . -f dev/deps.compose.yaml stop

dev-deps-status:
    docker compose --project-directory . -f dev/deps.compose.yaml ps -a

dev-deps-logs:
    docker compose --project-directory . -f dev/deps.compose.yaml logs --tail 100

# Remove the local Compose containers and volumes.
dev-deps-clean:
    docker compose --project-directory . -f dev/deps.compose.yaml down -v

dev:
    zellij --layout dev/zellij-dev.kdl

setup-playwright:
    node scripts/dev-cli.ts setup playwright

[private]
setup-playwright-managed:
    pnpm exec playwright install --with-deps webkit chromium firefox

[linux]
[private]
setup-playwright-arch:
    sudo pacman -S --needed --noconfirm chromium firefox
    just setup-distrobox

# Install WebKit in an Ubuntu container on hosts that use distrobox.
setup-distrobox:
    distrobox create --name playwright-env --image ubuntu:24.04
    distrobox enter playwright-env -- bash -c "mise trust 2> /dev/null && pnpm exec playwright install --with-deps webkit"
