use std::{sync::Arc, time::Duration};

use amagi_auth::{NativeResourceGrants, OidcAuthService, VaultAuthService};
use amagi_bookmarks::BookmarkService;
use amagi_config::{ApiServerConfig, ConfigResult};
use amagi_db::DatabaseService;
use amagi_securitydept::SecurityDeptOidcGateway;
use amagi_sync::SyncService;
use axum::Router;
use tower_http::{compression::CompressionLayer, cors::CorsLayer};
#[cfg(test)]
use uuid::Uuid;

use crate::http::routes;

#[derive(Debug, Clone)]
pub struct AppState {
    pub cors_policy: amagi_config::CompiledCorsPolicy,
    pub config: Arc<ApiServerConfig>,
    pub oidc_auth: OidcAuthService,
    pub bookmarks: BookmarkService,
    pub database: DatabaseService,
    pub sync: SyncService,
    pub vault_auth: VaultAuthService,
    pub resource_grants: NativeResourceGrants,
    #[cfg(test)]
    pub bearer_principal_override: Option<BearerPrincipalOverride>,
}

#[cfg(test)]
#[derive(Debug, Clone, Copy)]
pub enum BearerPrincipalOverride {
    Bound { user_id: Uuid },
    Unbound,
}

pub async fn build_state(config: ApiServerConfig) -> ConfigResult<AppState> {
    let cors_policy = config.compile_cors_policy()?;
    let oidc_gateway = SecurityDeptOidcGateway::from_api_config(&config);
    let database = DatabaseService::initialize(&config.database).await;
    if let Some(issue) = database.startup_issue() {
        tracing::warn!(database_state = issue.code(), "{}", issue.message());
    }
    let vault_auth = VaultAuthService::new(database.clone(), &config)?;
    let resource_grants = NativeResourceGrants::new(&config.resource_grants)?;
    let config = Arc::new(config);
    let oidc_auth = OidcAuthService::new(Arc::clone(&config), oidc_gateway, database.clone());
    let bookmarks = BookmarkService::new(database.clone());
    let sync = SyncService::new(database.clone(), bookmarks.clone());

    Ok(AppState {
        cors_policy,
        oidc_auth,
        bookmarks,
        config,
        database,
        sync,
        vault_auth,
        resource_grants,
        #[cfg(test)]
        bearer_principal_override: None,
    })
}

pub fn build_app(state: AppState) -> Router {
    let cors = api_cors_layer(state.cors_policy.clone());
    routes::router()
        .layer(CompressionLayer::new())
        .layer(cors)
        .with_state(state)
}

fn api_cors_layer(policy: amagi_config::CompiledCorsPolicy) -> CorsLayer {
    use axum::http::{HeaderValue, Method, header};

    CorsLayer::new()
        .allow_origin(tower_http::cors::AllowOrigin::predicate(
            move |origin: &HeaderValue, _| {
                let Ok(origin_str) = origin.to_str() else {
                    return false;
                };
                policy.allows(origin_str)
            },
        ))
        .allow_methods([
            Method::GET,
            Method::HEAD,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::ACCEPT,
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            header::HeaderName::from_static("x-amagi-oidc-source"),
            header::HeaderName::from_static("x-amagi-vault-context"),
            header::HeaderName::from_static("x-amagi-step-up-token"),
        ])
        .max_age(Duration::from_secs(600))
}

#[cfg(test)]
mod tests {
    use axum::{
        body::{Body, to_bytes},
        http::{Request, StatusCode, header},
    };
    use serde_json::Value;
    use tower::ServiceExt;

    use super::*;

    #[tokio::test]
    async fn health_endpoint_reports_service_status() {
        let app = build_app(build_state(ApiServerConfig::default()).await.unwrap());

        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/healthz")
                    .body(Body::empty())
                    .expect("request builds"),
            )
            .await
            .expect("router responds");

        assert_eq!(response.status(), StatusCode::OK);

        let body = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body is readable");
        let payload: Value = serde_json::from_slice(&body).expect("health response is JSON");

        assert_eq!(payload["status"], "ok");
        assert_eq!(payload["service"], "amagi-api-server");
        assert_eq!(payload["database"]["state"], "not_configured");
    }

    #[tokio::test]
    async fn readiness_endpoint_reports_not_ready_without_database() {
        let app = build_app(build_state(ApiServerConfig::default()).await.unwrap());

        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/readyz")
                    .body(Body::empty())
                    .expect("request builds"),
            )
            .await
            .expect("router responds");

        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);

        let body = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body is readable");
        let payload: Value = serde_json::from_slice(&body).expect("readiness response is JSON");

        assert_eq!(payload["status"], "not_ready");
        assert_eq!(payload["database"]["state"], "not_configured");
    }

    #[tokio::test]
    async fn dashboard_dev_origin_preflight_is_allowed() {
        let app = build_app(
            build_state(ApiServerConfig {
                cors: serde_json::from_value(
                    serde_json::json!({"additional_origins":[{"type":"local"}]}),
                )
                .unwrap(),
                ..Default::default()
            })
            .await
            .unwrap(),
        );

        let response = app
            .oneshot(
                Request::builder()
                    .method("OPTIONS")
                    .uri("/api/v1/sync-profiles")
                    .header(header::ORIGIN, "http://localhost:4174")
                    .header(header::ACCESS_CONTROL_REQUEST_METHOD, "GET")
                    .header(
                        header::ACCESS_CONTROL_REQUEST_HEADERS,
                        "authorization,x-amagi-oidc-source,content-type",
                    )
                    .body(Body::empty())
                    .expect("request builds"),
            )
            .await
            .expect("router responds");

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .and_then(|value| value.to_str().ok()),
            Some("http://localhost:4174")
        );
        let allowed_headers = response
            .headers()
            .get(header::ACCESS_CONTROL_ALLOW_HEADERS)
            .and_then(|value| value.to_str().ok())
            .expect("allow headers present")
            .to_ascii_lowercase();
        assert!(allowed_headers.contains("authorization"));
        assert!(allowed_headers.contains("content-type"));
        assert!(allowed_headers.contains("x-amagi-oidc-source"));
        assert_eq!(
            response
                .headers()
                .get(header::ACCESS_CONTROL_MAX_AGE)
                .and_then(|value| value.to_str().ok()),
            Some("600")
        );
    }

    #[tokio::test]
    async fn openapi_endpoint_sets_cache_control_and_supports_gzip_compression() {
        let app = build_app(build_state(ApiServerConfig::default()).await.unwrap());

        let uncompressed = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/openapi.json")
                    .body(Body::empty())
                    .expect("request builds"),
            )
            .await
            .expect("router responds");
        assert_eq!(uncompressed.status(), StatusCode::OK);
        assert_eq!(
            uncompressed
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|value| value.to_str().ok()),
            Some("application/json")
        );
        assert_eq!(
            uncompressed
                .headers()
                .get(header::CACHE_CONTROL)
                .and_then(|value| value.to_str().ok()),
            Some("public, max-age=300")
        );
        let raw_bytes = to_bytes(uncompressed.into_body(), usize::MAX)
            .await
            .expect("uncompressed body reads");
        let parsed: Value = serde_json::from_slice(&raw_bytes).expect("openapi body is valid JSON");
        assert_eq!(parsed["info"]["title"], "Amagi API");

        let compressed = app
            .oneshot(
                Request::builder()
                    .uri("/api/openapi.json")
                    .header(header::ACCEPT_ENCODING, "gzip")
                    .body(Body::empty())
                    .expect("request builds"),
            )
            .await
            .expect("router responds");
        assert_eq!(compressed.status(), StatusCode::OK);
        assert_eq!(
            compressed
                .headers()
                .get(header::CONTENT_ENCODING)
                .and_then(|value| value.to_str().ok()),
            Some("gzip")
        );
        let gzip_bytes = to_bytes(compressed.into_body(), usize::MAX)
            .await
            .expect("compressed body reads");
        assert!(gzip_bytes.len() < raw_bytes.len());
    }
    #[tokio::test]
    async fn passkey_deletion_preflight_allows_step_up_header() {
        let app = build_app(
            build_state(ApiServerConfig {
                cors: serde_json::from_value(
                    serde_json::json!({"additional_origins":[{"type":"local"}]}),
                )
                .unwrap(),
                ..Default::default()
            })
            .await
            .unwrap(),
        );
        let response = app
            .oneshot(
                Request::builder()
                    .method("OPTIONS")
                    .uri("/api/v1/auth/webauthn/credentials/00000000-0000-0000-0000-000000000001")
                    .header(header::ORIGIN, "http://localhost:4174")
                    .header(header::ACCESS_CONTROL_REQUEST_METHOD, "DELETE")
                    .header(
                        header::ACCESS_CONTROL_REQUEST_HEADERS,
                        "authorization,x-amagi-oidc-source,x-amagi-step-up-token",
                    )
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            "http://localhost:4174"
        );
        assert!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_HEADERS]
                .to_str()
                .unwrap()
                .split(',')
                .any(|value| value.trim().eq_ignore_ascii_case("x-amagi-step-up-token"))
        );
        assert!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_METHODS]
                .to_str()
                .unwrap()
                .split(',')
                .any(|value| value.trim() == "DELETE")
        );
    }

    #[tokio::test]
    async fn custom_origin_replaces_development_cors_allowlist() {
        let config = ApiServerConfig {
            cors: amagi_config::CorsConfig {
                additional_origins: serde_json::from_value(
                    serde_json::json!([{"type":"exact","value":"https://dashboard.example.net"}]),
                )
                .unwrap(),
                ..Default::default()
            },
            ..ApiServerConfig::default()
        };
        let app = build_app(build_state(config).await.unwrap());
        for (origin, expected) in [
            (
                "https://dashboard.example.net",
                Some("https://dashboard.example.net"),
            ),
            ("https://dashboard.example.net.evil.test", None),
            ("http://localhost:4174", None),
        ] {
            let response = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method("OPTIONS")
                        .uri("/api/v1/auth/webauthn/register/start")
                        .header(header::ORIGIN, origin)
                        .header(header::ACCESS_CONTROL_REQUEST_METHOD, "POST")
                        .header(
                            header::ACCESS_CONTROL_REQUEST_HEADERS,
                            "authorization,x-amagi-oidc-source,content-type",
                        )
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(
                response
                    .headers()
                    .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                    .map(|header| header.to_str().unwrap()),
                expected
            );
        }
    }
}
