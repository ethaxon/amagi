[working-directory: 'apps/dashboard-web']
build-dashboard:
    pnpm build

[working-directory: 'apps/extension-web']
build-extension:
    pnpm build

[working-directory: 'apps/extension-web']
build-extension-chrome:
    pnpm build:chrome

[working-directory: 'apps/extension-web']
build-extension-firefox:
    pnpm build:firefox

[working-directory: 'apps/extension-web']
build-extension-safari:
    pnpm build:safari

build-api:
    cargo build --manifest-path apps/api-server/Cargo.toml

build: build-api build-dashboard build-extension
