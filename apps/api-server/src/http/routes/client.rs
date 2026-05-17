use axum::{Json, Router, extract::State, routing::get};
use rovo::schemars::JsonSchema;
use serde::Serialize;

use crate::app::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/api/client/meta", get(client_meta))
}

async fn client_meta(State(state): State<AppState>) -> Json<ClientMetaResponse> {
    Json(ClientMetaResponse::from_state(&state))
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ClientMetaResponse {
    pub service: String,
    pub default_oidc_source: Option<String>,
    pub oidc_sources: Vec<ClientOidcSourceView>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ClientOidcSourceView {
    pub source: String,
    pub display_name: String,
    #[serde(rename = "type")]
    pub source_type: ClientOidcSourceType,
    pub login_path: String,
    pub config_projection_path: String,
}

#[derive(Debug, Clone, Copy, Serialize, JsonSchema)]
#[serde(rename_all = "kebab-case")]
pub enum ClientOidcSourceType {
    OidcTokenSet,
}

impl ClientMetaResponse {
    pub fn placeholder() -> Self {
        Self {
            service: "amagi-api-server".to_owned(),
            default_oidc_source: None,
            oidc_sources: Vec::new(),
        }
    }

    fn from_state(state: &AppState) -> Self {
        let token_set = &state.auth.securitydept.token_set;
        let mut oidc_sources = token_set
            .oidc_sources
            .values()
            .map(|source| ClientOidcSourceView {
                source: source.host.source_key.clone(),
                display_name: source.host.source_key.clone(),
                source_type: ClientOidcSourceType::OidcTokenSet,
                login_path: token_set
                    .facade_paths
                    .start
                    .replace("{source}", &source.host.source_key),
                config_projection_path: source.host.frontend_config_projection_path.clone(),
            })
            .collect::<Vec<_>>();
        oidc_sources.sort_by(|left, right| left.source.cmp(&right.source));

        Self {
            service: "amagi-api-server".to_owned(),
            default_oidc_source: token_set.default_oidc_source.clone(),
            oidc_sources,
        }
    }
}

#[cfg(test)]
mod tests {
    use amagi_config::ApiServerConfig;
    use axum::{body::to_bytes, http::Request};
    use serde_json::Value;
    use tower::ServiceExt;

    use crate::app::{build_app, build_state};

    fn sample_config() -> ApiServerConfig {
        let mut config = ApiServerConfig {
            default_oidc_source: Some("primary".to_owned()),
            ..ApiServerConfig::default()
        };

        config.oidc_sources.insert(
            "primary".to_owned(),
            serde_json::from_value(serde_json::json!({
                "oidc": {
                    "issuer_url": "https://issuer.primary",
                    "well_known_url": "https://issuer.primary/.well-known/openid-configuration",
                    "client_id": "interactive-client",
                    "client_secret": "backend-secret"
                }
            }))
            .expect("oidc source config parses"),
        );

        config.oidc_sources.insert(
            "workforce".to_owned(),
            serde_json::from_value(serde_json::json!({
                "oidc": {
                    "issuer_url": "https://issuer.workforce",
                    "well_known_url": "https://issuer.workforce/.well-known/openid-configuration",
                    "client_id": "workforce-client"
                }
            }))
            .expect("oidc source config parses"),
        );

        config
    }

    #[tokio::test]
    async fn client_meta_lists_public_oidc_sources_without_secrets() {
        let app = build_app(build_state(sample_config()).await);

        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/client/meta")
                    .body(axum::body::Body::empty())
                    .expect("request builds"),
            )
            .await
            .expect("router responds");

        assert_eq!(response.status(), axum::http::StatusCode::OK);

        let body = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body is readable");
        let payload: Value = serde_json::from_slice(&body).expect("response is JSON");

        assert_eq!(payload["service"], "amagi-api-server");
        assert_eq!(payload["defaultOidcSource"], "primary");
        let sources = payload["oidcSources"].as_array().expect("sources");
        assert_eq!(sources.len(), 2);
        // sorted by source key
        assert_eq!(sources[0]["source"], "primary");
        assert_eq!(sources[1]["source"], "workforce");
        assert_eq!(sources[0]["type"], "oidc-token-set");
        assert_eq!(sources[0]["displayName"], "primary");
        assert!(
            sources[0]["loginPath"]
                .as_str()
                .expect("login path string")
                .ends_with("/source/primary/start")
        );
        assert!(
            sources[0]["configProjectionPath"]
                .as_str()
                .expect("config path string")
                .ends_with("/source/primary/config")
        );
        let body_text = payload.to_string();
        assert!(!body_text.contains("backend-secret"));
        assert!(!body_text.contains("client_secret"));
        assert!(payload.get("clientSecret").is_none());
        assert!(payload.get("database").is_none());
    }

    #[tokio::test]
    async fn client_meta_does_not_require_bearer_token() {
        let app = build_app(build_state(sample_config()).await);

        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/client/meta")
                    .body(axum::body::Body::empty())
                    .expect("request builds"),
            )
            .await
            .expect("router responds");

        assert_eq!(response.status(), axum::http::StatusCode::OK);
        assert_eq!(
            response
                .headers()
                .get("www-authenticate")
                .and_then(|value| value.to_str().ok()),
            None
        );
    }

    #[tokio::test]
    async fn client_meta_returns_empty_sources_when_unconfigured() {
        let app = build_app(build_state(ApiServerConfig::default()).await);

        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/client/meta")
                    .body(axum::body::Body::empty())
                    .expect("request builds"),
            )
            .await
            .expect("router responds");

        assert_eq!(response.status(), axum::http::StatusCode::OK);

        let body = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body is readable");
        let payload: Value = serde_json::from_slice(&body).expect("response is JSON");

        assert_eq!(payload["service"], "amagi-api-server");
        assert!(
            payload["defaultOidcSource"].is_null()
                || payload["defaultOidcSource"].as_str().is_some()
        );
        assert_eq!(payload["oidcSources"].as_array().expect("sources").len(), 0);
    }
}
