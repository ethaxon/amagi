# 自托管部署

目标用法是下载 Compose 和配置模板，填写域名、OIDC 和密钥，再运行 `docker compose up -d`。生产镜像待发布，当前先从源码准备镜像。

## 当前启动流程

1. 在独立部署目录保存 [compose.yaml](../../examples/compose.yaml) 和 [amagi.config.toml](../../examples/amagi.config.toml)。将 [Compose 环境模板](../../examples/.env.prod) 复制为 `.env`，设置不同的 `POSTGRES_PASSWORD` 和 `AMAGI_DATABASE_PASSWORD`。按下节配置域名和 OIDC。
2. 按[贡献指南](CONTRIBUTING.md#构建部署镜像)准备本地镜像。
3. 启动服务，打开 Dashboard，验证登录和书签库访问。

   ```sh
   docker compose up -d --wait
   curl --fail http://127.0.0.1:8080/api/readyz
   ```

## 配置域名与登录

默认将 API 和 Dashboard 映射到宿主机回环端口 8080 和 8081，PostgreSQL 19 留在 Compose 网络内。可以用 `AMAGI_API_PORT` 和 `AMAGI_DASHBOARD_PORT` 调整宿主机端口。建议使用一个 HTTPS 域名，把 `/api/` 转发至 API，其余路径转发至 Dashboard，包括 `/auth/token-set/` 下的登录回跳。

Compose 默认读取 `./amagi.config.toml`。使用其他路径时，在 `.env` 中设置 `AMAGI_CONFIG_PATH`。限制该文件的访问权限，并让容器用户（UID/GID 10001）能够读取。以下以 `https://amagi.example.com` 为例。

| 配置 | 值 |
| --- | --- |
| `external_base_url` | 公开 API origin，例如 `https://amagi.example.com` |
| `server.host` 和 `server.port` | `0.0.0.0` 和 `8080` |
| `[clients.<key>]` | 声明受信任客户端清单（`web_app`、`chrome_extension`、`moz_extension`、`android_app`、`ios_app`），按发布环境填写精确 origin、扩展 ID / Firefox `webauthn_origin_hash` 或签名证书哈希 |
| `cors.allow_clients` 和 `cors.additional_origins` | 显式引用允许跨域调用 API 的客户端 key（或第三方规则）。默认均为空，不隐式放行任何跨域请求 |
| `vault.webauthn.rp_id` 和 `vault.webauthn.rp_origin` | 使用 Passkey 时，填写稳定的 Dashboard 域名及 HTTPS origin。非默认端口只写在 origin 中 |
| `vault.webauthn.allow_clients` 和 `vault.webauthn.additional_origins` | 可选：指定允许参与 WebAuthn 仪式的 `[clients.*]` 客户端（或额外第三方 origin，默认 `[]`）。强烈建议在 Vault 中同时开启 TOTP + 一次性恢复码，避免更换域名后 Passkey 死锁 |

在身份提供方创建使用授权码和 PKCE 的 OIDC 应用。登记 API 回调 `https://amagi.example.com/api/v1/auth/token-set/oidc/source/default/callback`。在 `oidc_sources.default.oidc` 下填写 issuer、发现地址（`well_known_url`）、client ID、提供方签发的 client secret 和 scopes。在 `access_token_substrate` 下填写与提供方 access token 匹配的 audience 和所需 scopes。删除不用的示例来源。若使用自定义来源键或独立 API 域名，按实际值替换回调中的对应部分。

将 Dashboard 回调设为登录后的默认目标，并加入精确允许列表。以下字段应填到示例配置中对应的段落。

```toml
[oidc_sources.default.backend_oidc.post_auth_redirect]
kind = "resolved"
default_redirect_target = "https://amagi.example.com/auth/token-set/oidc/source/default/callback"
dynamic_redirect_target_enabled = true

[[oidc_sources.default.backend_oidc.post_auth_redirect.allowed_redirect_targets]]
type = "strict"
value = { value = "https://amagi.example.com/auth/token-set/oidc/source/default/callback" }
```

打包的 Dashboard 默认使用当前 origin，并将 `/api/` 转发至 API 容器。使用独立域名时可在连接设置中指定 API 基址。浏览器扩展也使用该 HTTPS origin，并按浏览器提示授权。扩展登录需要将实际安装的 Options 页 URL 加到同一来源的精确允许列表。详情见[认证配置](008-SECURITY.md)与[浏览器适配](006-BROWSER-ADAPTERS.md)。

<details>
<summary>同源 HTTPS 的宿主机 Nginx 示例</summary>

将以下配置放入该域名的 TLS server 块，并配置有效证书及 HTTP 到 HTTPS 跳转。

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

## 数据库初始化与升级

Compose 默认启用 `auto_migrate`。API 启动时使用管理员连接应用迁移。首条迁移创建表、RLS 策略和受限应用账号，并用 `AMAGI_DATABASE_PASSWORD` 设置该账号的密码。迁移完成后，API 关闭管理员连接并建立应用连接。

如需手动控制迁移，在 `.env` 中设定 `AMAGI_DATABASE__AUTO_MIGRATE=false`。空库需要先手动迁移，再启动 API。

```sh
docker compose run --rm --entrypoint amagi-db-migration api-server up
```

轮换应用账号密码时，在 PostgreSQL 中更新该账号的密码，再同步修改 `.env`。

升级前备份数据库。在维护窗口停止 API，准备新版本镜像，再执行启动命令。沿用已有数据卷时，保持原来的 Compose 项目名。默认项目名为 `amagi-prod`。

PostgreSQL 主版本升级需要迁移数据。先用旧版本备份，再按下节恢复到新版本的独立数据卷，验证后切换。

## 备份与恢复 PostgreSQL

通过数据库管理员生成自定义格式的 dump，以便在 RLS 下备份所有所有者的数据。将备份复制到容器外，与 API 配置及 OIDC 凭据一并妥善保存。

```sh
docker compose exec -T postgres pg_dump -U postgres -d amagi -Fc --exclude-table-data=public.seaql_migrations -f /tmp/amagi.dump
docker compose cp postgres:/tmp/amagi.dump ./amagi.dump
docker compose exec -T postgres rm /tmp/amagi.dump
```

在独立的 Compose 项目中启动 PostgreSQL，使用与备份匹配的应用版本建立表和应用账号权限，再恢复表数据。为恢复实例预留独立的宿主机端口。启动 API 后验证登录、书签库访问和 Vault 解锁，再切换公开流量。

```sh
docker compose -p amagi-restore up -d --wait postgres
docker compose -p amagi-restore run --rm --entrypoint amagi-db-migration api-server up
docker compose -p amagi-restore cp ./amagi.dump postgres:/tmp/amagi.dump
docker compose -p amagi-restore exec -T postgres pg_restore -U postgres --data-only --disable-triggers --single-transaction -d amagi /tmp/amagi.dump
docker compose -p amagi-restore exec -T postgres rm /tmp/amagi.dump
```

[English](../en/010-DEPLOYMENT.md) | [中文](010-DEPLOYMENT.md)
