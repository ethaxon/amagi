use super::paths;
use amagi_auth::AuthError;
use amagi_sync::{
    DeleteSyncBindingResponse, PutSyncBindingRequest, RebuildMappingsRequest,
    RebuildMappingsResponse, RegisterPeerRequest, RegisterPeerResponse, SyncAckPlanRequest,
    SyncAckPlanResponse, SyncApplyRequest, SyncApplyResponse, SyncBindingsQuery,
    SyncBindingsResponse, SyncError, SyncMergePlanResponse, SyncPeerBindingView,
    SyncPreviewRequest, SyncResolvePlanRequest, SyncSessionStartRequest, SyncSessionStartResponse,
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header::AUTHORIZATION},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use serde::Serialize;
use uuid::Uuid;

use crate::app::AppState;

const SOURCE_HEADER: &str = "x-amagi-oidc-source";

pub fn router() -> Router<AppState> {
    Router::new()
        .route(paths::SYNC_PEERS_REGISTER, post(register_peer))
        .route(paths::SYNC_SESSION_START, post(start_session))
        .route(paths::SYNC_MAPPINGS_REBUILD, post(rebuild_mappings))
        .route(paths::SYNC_BINDINGS, get(list_bindings).put(put_binding))
        .route(paths::SYNC_BINDINGS_BINDING_ID, delete(delete_binding))
        .route(paths::SYNC_PREVIEW, post(preview))
        .route(paths::SYNC_PREVIEW_SUMMARY, post(preview_summary))
        .route(paths::SYNC_PLANS_PLAN_ID, get(get_plan))
        .route(paths::SYNC_PLANS_PLAN_ID_RESOLVE, post(resolve_plan))
        .route(paths::SYNC_PLANS_PLAN_ID_APPLY, post(apply_plan))
        .route(paths::SYNC_PLAN_PEER_TREE, get(peer_tree_output))
        .route(paths::SYNC_PLANS_PLAN_ID_ACK, post(ack_plan))
}

#[derive(serde::Deserialize, rovo::schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub(super) struct RegisterSyncPeerRequest {
    spoke: SpokeRegistration,
    peer: PeerRegistration,
}

#[derive(serde::Deserialize, rovo::schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
struct SpokeRegistration {
    installation_id: Uuid,
    spoke_id: Option<String>,
    spoke_name: Option<String>,
}

#[derive(serde::Deserialize, rovo::schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
struct PeerRegistration {
    existing_peer_id: Option<Uuid>,
    local_store_key: String,
    host_profile_name: Option<String>,
    capabilities: serde_json::Value,
}

impl RegisterSyncPeerRequest {
    fn resolve(self, headers: &HeaderMap) -> RegisterPeerRequest {
        let (platform, browser) = super::spoke_environment::from_headers(headers);
        let spoke_name = self
            .spoke
            .spoke_name
            .as_deref()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(|| {
                format!(
                    "{} · Extension",
                    super::spoke_environment::suggested_spoke_name(
                        platform.as_deref(),
                        browser.as_deref()
                    )
                )
            });
        let spoke_type = match platform.as_deref() {
            Some("ios" | "android") => "mobile",
            Some("windows" | "linux" | "macos" | "chromeos") => "desktop",
            _ => "unknown",
        };
        RegisterPeerRequest {
            spoke: amagi_sync::SpokeRegistrationRequest {
                installation_id: self.spoke.installation_id,
                spoke_id: self.spoke.spoke_id,
                spoke_name,
                spoke_type: spoke_type.into(),
                platform: platform.unwrap_or_else(|| "unknown".into()),
            },
            peer: amagi_sync::SyncPeerRegistrationRequest {
                existing_peer_id: self.peer.existing_peer_id,
                local_store_key: self.peer.local_store_key,
                host_profile_name: self.peer.host_profile_name,
                capabilities: self.peer.capabilities,
                browser_family: browser.unwrap_or_else(|| "unknown".into()),
            },
        }
    }
}

async fn register_peer(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<RegisterSyncPeerRequest>,
) -> Result<(StatusCode, Json<RegisterPeerResponse>), SyncApiError> {
    let user_id = resolve_sync_user_id(&state, &headers).await?;
    state
        .sync
        .register_peer(user_id, &payload.resolve(&headers))
        .await
        .map(|view| (StatusCode::CREATED, Json(view)))
        .map_err(SyncApiError::from)
}

async fn start_session(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<SyncSessionStartRequest>,
) -> Result<Json<SyncSessionStartResponse>, SyncApiError> {
    let user_id = resolve_sync_user_id(&state, &headers).await?;
    state
        .sync
        .start_session(user_id, &payload)
        .await
        .map(Json)
        .map_err(SyncApiError::from)
}

async fn rebuild_mappings(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<RebuildMappingsRequest>,
) -> Result<Json<RebuildMappingsResponse>, SyncApiError> {
    let user_id = resolve_sync_user_id(&state, &headers).await?;
    Ok(Json(state.sync.rebuild_mappings(user_id, &payload).await?))
}

async fn list_bindings(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(request): Query<SyncBindingsQuery>,
) -> Result<Json<SyncBindingsResponse>, SyncApiError> {
    let user_id = resolve_sync_user_id(&state, &headers).await?;
    Ok(Json(state.sync.list_bindings(user_id, &request).await?))
}

async fn put_binding(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<PutSyncBindingRequest>,
) -> Result<Json<SyncPeerBindingView>, SyncApiError> {
    let user_id = resolve_sync_user_id(&state, &headers).await?;
    Ok(Json(state.sync.put_binding(user_id, &request).await?))
}

async fn delete_binding(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<DeleteSyncBindingResponse>, SyncApiError> {
    let user_id = resolve_sync_user_id(&state, &headers).await?;
    Ok(Json(state.sync.delete_binding(user_id, &id).await?))
}

async fn preview(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<SyncPreviewRequest>,
) -> Result<Json<SyncMergePlanResponse>, SyncApiError> {
    let user_id = resolve_sync_user_id(&state, &headers).await?;
    Ok(Json(state.sync.preview(user_id, &request).await?))
}

async fn preview_summary(
    Query(query): Query<amagi_sync::PreviewSummaryQuery>,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<SyncPreviewRequest>,
) -> Result<Json<amagi_sync::PreviewCounts>, SyncApiError> {
    let user_id = resolve_sync_user_id(&state, &headers).await?;
    Ok(Json(
        state
            .sync
            .preview_summary(user_id, &request, &query)
            .await?,
    ))
}

async fn get_plan(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<SyncMergePlanResponse>, SyncApiError> {
    let user_id = resolve_sync_user_id(&state, &headers).await?;
    Ok(Json(state.sync.get_plan(user_id, &id).await?))
}

async fn resolve_plan(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(request): Json<SyncResolvePlanRequest>,
) -> Result<Json<SyncMergePlanResponse>, SyncApiError> {
    let user_id = resolve_sync_user_id(&state, &headers).await?;
    Ok(Json(state.sync.resolve_plan(user_id, &id, &request).await?))
}

async fn apply_plan(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(request): Json<SyncApplyRequest>,
) -> Result<Json<SyncApplyResponse>, SyncApiError> {
    let user_id = resolve_sync_user_id(&state, &headers).await?;
    Ok(Json(state.sync.apply_plan(user_id, &id, &request).await?))
}

async fn peer_tree_output(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<amagi_sync::PeerTreeOutput>, SyncApiError> {
    let owner = resolve_sync_user_id(&state, &headers).await?;
    Ok(Json(state.sync.peer_tree_output(owner, &id).await?))
}
async fn ack_plan(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(request): Json<SyncAckPlanRequest>,
) -> Result<Json<SyncAckPlanResponse>, SyncApiError> {
    let user_id = resolve_sync_user_id(&state, &headers).await?;
    Ok(Json(state.sync.ack_plan(user_id, &id, &request).await?))
}

async fn resolve_sync_user_id(state: &AppState, headers: &HeaderMap) -> Result<Uuid, SyncApiError> {
    let authorization_header = headers
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .filter(|value| value.starts_with("Bearer "))
        .ok_or(SyncApiError::Unauthenticated {
            message: "sync API requires Authorization: Bearer credentials".to_owned(),
        })?;

    let source = sync_source(state, headers)?;

    #[cfg(test)]
    if let Some(override_result) = state.bearer_principal_override {
        return match override_result {
            crate::app::BearerPrincipalOverride::Bound { user_id } => Ok(user_id),
            crate::app::BearerPrincipalOverride::Unbound => Err(SyncApiError::Unauthenticated {
                message: "bearer token is valid but no amagi account binding exists".to_owned(),
            }),
        };
    }

    let resolution = state
        .oidc_auth
        .authenticate_bearer_principal(&source, Some(authorization_header))
        .await
        .map_err(SyncApiError::from)?;
    let principal = resolution
        .and_then(|resolution| resolution.principal)
        .ok_or(SyncApiError::Unauthenticated {
            message: "bearer token is valid but no amagi account binding exists".to_owned(),
        })?;

    Uuid::parse_str(&principal.user_id).map_err(|_| SyncApiError::Forbidden {
        message: "resolved principal has an invalid user id".to_owned(),
    })
}

fn sync_source(state: &AppState, headers: &HeaderMap) -> Result<String, SyncApiError> {
    if let Some(source) = headers
        .get(SOURCE_HEADER)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return Ok(source.to_owned());
    }

    state
        .config
        .default_oidc_source
        .clone()
        .ok_or(SyncApiError::BadRequest {
            code: "oidc_source_required",
            message: "sync API requires X-Amagi-Oidc-Source or default_oidc_source".to_owned(),
        })
}

#[derive(Debug)]
enum SyncApiError {
    Sync(SyncError),
    Auth(AuthError),
    Unauthenticated { message: String },
    Forbidden { message: String },
    BadRequest { code: &'static str, message: String },
}

#[derive(Debug, Serialize)]
struct SyncErrorResponse {
    code: &'static str,
    message: String,
    source: Option<String>,
}

impl From<SyncError> for SyncApiError {
    fn from(value: SyncError) -> Self {
        Self::Sync(value)
    }
}

impl From<AuthError> for SyncApiError {
    fn from(value: AuthError) -> Self {
        Self::Auth(value)
    }
}

impl IntoResponse for SyncApiError {
    fn into_response(self) -> Response {
        let (status, code, message, source) = match self {
            Self::Sync(error) => (
                StatusCode::from_u16(error.http_status_code()).expect("status code is valid"),
                error.code(),
                error.to_string(),
                None,
            ),
            Self::Auth(error) => (
                StatusCode::from_u16(error.http_status_code()).expect("status code is valid"),
                error.code(),
                error.to_string(),
                error.source_key().map(ToOwned::to_owned),
            ),
            Self::Unauthenticated { message } => {
                (StatusCode::UNAUTHORIZED, "unauthenticated", message, None)
            }
            Self::Forbidden { message } => (StatusCode::FORBIDDEN, "forbidden", message, None),
            Self::BadRequest { code, message } => (StatusCode::BAD_REQUEST, code, message, None),
        };

        (
            status,
            Json(SyncErrorResponse {
                code,
                message,
                source,
            }),
        )
            .into_response()
    }
}
