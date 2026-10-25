# Self-hosted deployment

The intended workflow is to download the Compose and configuration templates, set the domain, OIDC details, and secrets, then run `docker compose up -d`. Published production images are pending. Prepare local images from a source checkout for now.

## Start the current stack

1. In a separate deployment directory, save [compose.yaml](../../examples/compose.yaml) and [amagi.config.toml](../../examples/amagi.config.toml). Copy the [Compose environment template](../../examples/.env.prod) to `.env` and set different values for `POSTGRES_PASSWORD` and `AMAGI_DATABASE_PASSWORD`. Configure the domain and OIDC provider as described below.
2. Prepare local images using the [contribution guide](CONTRIBUTING.md#building-deployment-images).
3. Start services, open the Dashboard, sign in, and verify that you can open a library.

   ```sh
   docker compose up -d --wait
   curl --fail http://127.0.0.1:8080/api/readyz
   ```

## Configure the domain and sign-in

By default the API and Dashboard publish host loopback ports 8080 and 8081, and PostgreSQL 19 stays on the Compose network. Set `AMAGI_API_PORT` and `AMAGI_DASHBOARD_PORT` to change the host ports. For a single HTTPS domain, route `/api/` to the API and other paths to the Dashboard, including the sign-in callback under `/auth/token-set/`.

Compose reads `./amagi.config.toml` by default. Set `AMAGI_CONFIG_PATH` in `.env` to use a different path. Restrict access to the file and give the container user (UID/GID 10001) read access. The example below uses `https://amagi.example.com`.

| Setting | Value |
| --- | --- |
| `external_base_url` | Public API origin, such as `https://amagi.example.com` |
| `server.host` and `server.port` | `0.0.0.0` and `8080` |
| `[clients.<key>]` | Declare trusted clients (`web_app`, `chrome_extension`, `moz_extension`, `android_app`, `ios_app`) with exact release origins, extension IDs / Firefox `webauthn_origin_hash`, or signing certificate hashes |
| `cors.allow_clients` and `cors.additional_origins` | Explicitly reference client keys (or third-party origins) permitted for cross-origin API requests. Defaults are empty (no cross-origin requests allowed implicitly) |
| `vault.webauthn.rp_id` and `vault.webauthn.rp_origin` | For passkeys, use the stable Dashboard domain and HTTPS origin. Put any non-default port in the origin only |
| `vault.webauthn.allow_clients` and `vault.webauthn.additional_origins` | Optional: select which `[clients.*]` entries (or extra third-party origins) can perform WebAuthn ceremonies (default `[]`). Strongly recommended: enable TOTP + recovery codes alongside passkeys to avoid domain-change lockout |

Create an OIDC application with authorization code flow and PKCE. Register the API callback `https://amagi.example.com/api/v1/auth/token-set/oidc/source/default/callback`. In `oidc_sources.default.oidc`, set the issuer, discovery URL (`well_known_url`), client ID, client secret if issued, and scopes. Match the audience and required scopes under `access_token_substrate` to the provider's access tokens. Remove unused example sources. For a different source key or a separate API domain, substitute the actual values in the callback.

Set the Dashboard callback as the default post-auth redirect and add it to the exact allowlist. Edit the corresponding section in the example config.

```toml
[oidc_sources.default.backend_oidc.post_auth_redirect]
kind = "resolved"
default_redirect_target = "https://amagi.example.com/auth/token-set/oidc/source/default/callback"
dynamic_redirect_target_enabled = true

[[oidc_sources.default.backend_oidc.post_auth_redirect.allowed_redirect_targets]]
type = "strict"
value = { value = "https://amagi.example.com/auth/token-set/oidc/source/default/callback" }
```

The packaged Dashboard uses its own origin by default and forwards `/api/` to the API container. Set the API base URL in connection settings when using separate origins. Browser extensions use the same HTTPS origin and prompt for the host permission. For extension login, add the installed Options page URL to the source's exact allowlist. See [authentication configuration](008-SECURITY.md) and [browser adapters](006-BROWSER-ADAPTERS.md).

<details>
<summary>Host Nginx example for one HTTPS origin</summary>

Add this configuration to the domain's TLS server block and configure a valid certificate and HTTP-to-HTTPS redirect.

```nginx
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Proto $scheme;

location /api/ {
    client_max_body_size 16m;
    proxy_pass http://127.0.0.1:8080;
}

location / {
    proxy_pass http://127.0.0.1:8081;
}
```

</details>

## Database initialization and upgrades

Compose enables `auto_migrate` by default. The API opens an administrator connection on startup and applies pending migrations. The initial migration creates the tables, RLS policies, and restricted application login and assigns it `AMAGI_DATABASE_PASSWORD`. After migrating, the API closes the administrator connection and connects as the application login.

For manual control, set `AMAGI_DATABASE__AUTO_MIGRATE=false` in `.env`. Apply migrations manually before starting the API against an empty database.

```sh
docker compose run --rm --entrypoint amagi-db-migration api-server up
```

To rotate the application login password, update the login in PostgreSQL and then update `.env` to match.

Back up the database before an upgrade. In a maintenance window, stop the API, prepare the new images, and run the startup command again. Keep the same Compose project name to reuse your data volume. The default project name is `amagi-prod`.

For a PostgreSQL major upgrade, take a backup with the old server and restore it into a separate volume on the new major as described below. Verify the restored database before switching.

## Back up and restore PostgreSQL

Create a custom-format dump as the database administrator to capture all owners' rows under RLS. Copy it out of the container and protect it alongside the API config and OIDC credentials.

```sh
docker compose exec -T postgres pg_dump -U postgres -d amagi -Fc --exclude-table-data=public.seaql_migrations -f /tmp/amagi.dump
docker compose cp postgres:/tmp/amagi.dump ./amagi.dump
docker compose exec -T postgres rm /tmp/amagi.dump
```

In a separate Compose project, start PostgreSQL and use the application version that matches the backup to create the tables and configure permissions for the application login. Restore the table data. Reserve distinct host ports for the restored instance. Start the API and verify sign-in, library access, and Vault unlock before routing public traffic to the restored instance.

```sh
docker compose -p amagi-restore up -d --wait postgres
docker compose -p amagi-restore run --rm --entrypoint amagi-db-migration api-server up
docker compose -p amagi-restore cp ./amagi.dump postgres:/tmp/amagi.dump
docker compose -p amagi-restore exec -T postgres pg_restore -U postgres --data-only --disable-triggers --single-transaction -d amagi /tmp/amagi.dump
docker compose -p amagi-restore exec -T postgres rm /tmp/amagi.dump
```

[English](010-DEPLOYMENT.md) | [中文](../zh/010-DEPLOYMENT.md)
