use super::paths;
use amagi_auth::AuthError;
use amagi_securitydept::{
    BackendOidcModeAuthorizeQuery, BackendOidcModeMetadataRedemptionRequest,
    BackendOidcModeMetadataRedemptionResponse, BackendOidcModeRefreshPayload,
    BackendOidcModeUserInfoRequest, OidcCodeCallbackSearchParams, SecurityDeptHttpResponse,
};
use axum::{
    Json, Router,
    body::Body,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Serialize;

use crate::app::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route(paths::OIDC_START, get(oidc_start))
        .route(paths::OIDC_CONFIG, get(frontend_config_projection))
        .route(
            paths::OIDC_CALLBACK,
            get(backend_callback_fragment).post(backend_callback_body),
        )
        .route(paths::OIDC_REFRESH, post(oidc_refresh))
        .route(paths::OIDC_METADATA_REDEEM, post(oidc_metadata_redeem))
        .route(paths::OIDC_USER_INFO, post(oidc_user_info))
}

async fn frontend_config_projection(
    Path(source): Path<String>,
    State(state): State<AppState>,
) -> Result<Json<amagi_auth::FrontendOidcConfigProjection>, AuthApiError> {
    state
        .oidc_auth
        .frontend_config_projection(&source)
        .await
        .map(Json)
        .map_err(AuthApiError)
}

async fn oidc_start(
    Path(source): Path<String>,
    Query(query): Query<BackendOidcModeAuthorizeQuery>,
    State(state): State<AppState>,
) -> Result<Response, AuthApiError> {
    let response = state
        .oidc_auth
        .oidc_start(&source, &query)
        .await
        .map_err(AuthApiError)?;
    Ok(into_securitydept_response(response))
}

async fn backend_callback_fragment(
    Path(source): Path<String>,
    Query(query): Query<OidcCodeCallbackSearchParams>,
    State(state): State<AppState>,
) -> Result<Response, AuthApiError> {
    let response = state
        .oidc_auth
        .oidc_callback_fragment_return(&source, &query)
        .await
        .map_err(AuthApiError)?;
    Ok(into_securitydept_response(response))
}

async fn backend_callback_body(
    Path(source): Path<String>,
    Query(query): Query<OidcCodeCallbackSearchParams>,
    State(state): State<AppState>,
) -> Result<Json<serde_json::Value>, AuthApiError> {
    state
        .oidc_auth
        .oidc_callback_body_return(&source, &query)
        .await
        .map(Json)
        .map_err(AuthApiError)
}

async fn oidc_refresh(
    Path(source): Path<String>,
    State(state): State<AppState>,
    Json(payload): Json<BackendOidcModeRefreshPayload>,
) -> Result<Json<serde_json::Value>, AuthApiError> {
    state
        .oidc_auth
        .oidc_refresh_body_return(&source, &payload)
        .await
        .map(Json)
        .map_err(AuthApiError)
}

async fn oidc_metadata_redeem(
    Path(source): Path<String>,
    State(state): State<AppState>,
    Json(payload): Json<BackendOidcModeMetadataRedemptionRequest>,
) -> Result<Json<BackendOidcModeMetadataRedemptionResponse>, AuthApiError> {
    state
        .oidc_auth
        .oidc_metadata_redeem(&source, &payload)
        .await
        .map(Json)
        .map_err(AuthApiError)
}

#[derive(serde::Deserialize)]
struct UserInfoRequest {
    #[serde(flatten)]
    oidc: BackendOidcModeUserInfoRequest,
    spoke: Option<SpokeClient>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpokeClient {
    client_app: amagi_db::spoke_registry::ClientApp,
    installation_id: uuid::Uuid,
    display_alias: Option<String>,
}

async fn oidc_user_info(
    Path(source): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<UserInfoRequest>,
) -> Result<Json<amagi_auth::AuthenticatedOidcUserInfoResponse>, AuthApiError> {
    let response = state
        .oidc_auth
        .oidc_user_info(&source, &payload.oidc, extract_bearer_token(&headers))
        .await
        .map_err(AuthApiError)?;
    if let (Some(spoke), amagi_auth::PrincipalResolutionResult::Resolved { principal }) =
        (payload.spoke, &response.principal_resolution)
    {
        let owner = principal.user_id.parse().map_err(|_| {
            AuthApiError(AuthError::DatabaseQuery {
                action: "read bound principal",
            })
        })?;
        let (platform, browser) = super::spoke_environment::from_headers(&headers);
        amagi_db::spoke_registry::observe_authenticated(
            &state.database,
            owner,
            spoke.client_app,
            spoke.installation_id,
            platform,
            browser,
            spoke
                .display_alias
                .map(|s| s.trim().chars().take(80).collect::<String>())
                .filter(|s| !s.is_empty()),
        )
        .await
        .map_err(|_| {
            AuthApiError(AuthError::DatabaseQuery {
                action: "record authenticated spoke",
            })
        })?;
    }
    Ok(Json(response))
}

fn extract_bearer_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .filter(|value| !value.trim().is_empty())
}

fn into_securitydept_response(response: SecurityDeptHttpResponse) -> Response {
    let mut axum_response = Response::new(Body::empty());
    *axum_response.status_mut() =
        StatusCode::from_u16(response.status).expect("securitydept status must be valid");

    for (name, value) in response.headers {
        let Ok(name) = HeaderName::try_from(name) else {
            continue;
        };
        let Ok(value) = HeaderValue::from_str(&value) else {
            continue;
        };
        axum_response.headers_mut().insert(name, value);
    }

    axum_response
}

#[derive(Debug)]
struct AuthApiError(AuthError);

#[derive(Debug, Serialize)]
struct AuthErrorResponse {
    code: &'static str,
    message: String,
    source: Option<String>,
}

impl IntoResponse for AuthApiError {
    fn into_response(self) -> Response {
        let status = StatusCode::from_u16(self.0.http_status_code())
            .expect("auth error status code is valid");
        let payload = AuthErrorResponse {
            code: self.0.code(),
            message: self.0.to_string(),
            source: self.0.source_key().map(ToOwned::to_owned),
        };

        (status, Json(payload)).into_response()
    }
}

#[cfg(test)]
mod tests {
    use amagi_config::ApiServerConfig;
    use axum::{body::to_bytes, http::Request};
    use serde_json::Value;
    use tower::ServiceExt;

    use super::*;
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

        config
    }

    #[tokio::test]
    async fn frontend_config_projection_hides_client_secret() {
        let app = build_app(build_state(sample_config()).await.unwrap());

        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/v1/auth/token-set/oidc/source/primary/config")
                    .body(Body::empty())
                    .expect("request builds"),
            )
            .await
            .expect("router responds");

        assert_eq!(response.status(), StatusCode::OK);

        let body = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body is readable");
        let payload: Value = serde_json::from_slice(&body).expect("response is JSON");

        assert_eq!(payload["source"], "primary");
        assert_eq!(
            payload["configProjectionPath"],
            "/api/v1/auth/token-set/oidc/source/primary/config"
        );
        assert_eq!(payload["clientId"], "interactive-client");
        assert_eq!(
            payload["redirectPath"],
            "/auth/token-set/oidc/source/primary/callback"
        );
        assert!(payload.get("client_secret").is_none());
        assert!(payload.get("clientSecret").is_none());
    }

    #[tokio::test]
    async fn unknown_oidc_source_returns_structured_not_found() {
        let app = build_app(build_state(sample_config()).await.unwrap());

        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/v1/auth/token-set/oidc/source/missing/start")
                    .body(Body::empty())
                    .expect("request builds"),
            )
            .await
            .expect("router responds");

        assert_eq!(response.status(), StatusCode::NOT_FOUND);

        let body = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body is readable");
        let payload: Value = serde_json::from_slice(&body).expect("response is JSON");

        assert_eq!(payload["code"], "auth.oidc.source_unknown");
        assert_eq!(payload["source"], "missing");
    }

    #[tokio::test]
    async fn user_info_requires_bearer_token_before_gateway_call() {
        let app = build_app(build_state(sample_config()).await.unwrap());

        let response = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/auth/token-set/oidc/source/primary/user-info")
                    .header("content-type", "application/json")
                    .body(Body::from(r#"{"id_token":"opaque-id-token"}"#))
                    .expect("request builds"),
            )
            .await
            .expect("router responds");

        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

        let body = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body is readable");
        let payload: Value = serde_json::from_slice(&body).expect("response is JSON");

        assert_eq!(payload["code"], "auth_access_token_missing");
    }
}
