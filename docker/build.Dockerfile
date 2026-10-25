# syntax=docker/dockerfile:1

# Keep this patch-level image tag aligned with rust-toolchain.toml.
ARG RUST_VERSION=1.100.0

FROM rust:${RUST_VERSION}-trixie AS rust-builder
WORKDIR /src
COPY . .
# Keep the cached dependencies while rebuilding workspace sources from this context.
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target,sharing=locked \
    find apps/api-server packages -name '*.rs' -exec touch {} + && \
    cargo build --release --locked --bin amagi-api-server --bin amagi-db-migration && \
    install -D target/release/amagi-api-server /out/amagi-api-server && \
    install -D target/release/amagi-db-migration /out/amagi-db-migration

FROM node:26-trixie-slim AS web-builder
WORKDIR /src
RUN npm install --global pnpm@12
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/dashboard-web/package.json apps/dashboard-web/
COPY apps/extension-web/package.json apps/extension-web/
COPY packages/amagi-app-core/package.json packages/amagi-app-core/
# The workspace prepare script installs Git hooks, which the image build does not need.
RUN --mount=type=cache,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir=/pnpm/store
COPY . .
RUN pnpm --filter @ethaxon/amagi-dashboard-web build

FROM nginx:1.30-alpine AS dashboard-web
COPY examples/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web-builder /src/apps/dashboard-web/dist /usr/share/nginx/html
EXPOSE 80

FROM debian:trixie-slim AS api-server
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates curl libssl3t64 && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd --gid 10001 amagi && \
    useradd --uid 10001 --gid amagi --no-create-home --shell /usr/sbin/nologin amagi
COPY --from=rust-builder /out/ /usr/local/bin/
USER amagi
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
    CMD ["curl", "--fail", "--silent", "--show-error", "http://127.0.0.1:8080/api/healthz"]
ENTRYPOINT ["amagi-api-server"]
CMD ["--config", "/etc/amagi/amagi.config.toml"]
