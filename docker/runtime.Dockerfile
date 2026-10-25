FROM nginx:1.30-alpine AS dashboard-web
COPY examples/nginx.conf /etc/nginx/conf.d/default.conf
COPY apps/dashboard-web/dist /usr/share/nginx/html
EXPOSE 80

FROM debian:trixie-slim AS api-server
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates curl libssl3t64 && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd --gid 10001 amagi && \
    useradd --uid 10001 --gid amagi --no-create-home --shell /usr/sbin/nologin amagi
COPY target/release/amagi-api-server target/release/amagi-db-migration /usr/local/bin/
USER amagi
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
    CMD ["curl", "--fail", "--silent", "--show-error", "http://127.0.0.1:8080/api/healthz"]
ENTRYPOINT ["amagi-api-server"]
CMD ["--config", "/etc/amagi/amagi.config.toml"]
