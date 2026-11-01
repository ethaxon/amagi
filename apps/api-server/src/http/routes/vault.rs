use super::paths;
use amagi_auth::{
    TotpDisableResponse, TotpRecoveryCodesResponse, TotpSetupFinishRequest,
    TotpSetupFinishResponse, TotpSetupStartRequest, TotpSetupStartResponse, TotpStatusView,
    TotpStepUpResponse, TotpVerifyRequest, VaultAuthError, VaultClientConfigView,
    VaultLibraryLockResponse, VaultUnlockFinishRequest, VaultUnlockSessionView,
    VaultUnlockStartRequest, VaultUnlockStartResponse, WebAuthnCredentialDeleteResponse,
    WebAuthnCredentialView, WebAuthnRegisterFinishRequest, WebAuthnRegisterStartRequest,
    WebAuthnRegisterStartResponse, WebAuthnStepUpFinishRequest, WebAuthnStepUpFinishResponse,
    WebAuthnStepUpStartRequest, WebAuthnStepUpStartResponse,
};
use amagi_bookmarks::{CreateVaultLibraryRequest, VaultLibrarySummaryView};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path, Query, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode, header},
    routing::{delete, get, post},
};
use serde::{Deserialize, de::DeserializeOwned};

use crate::app::AppState;

use super::resources::{ResourceApiError, parse_uuid, resolve_vault_user_id};

#[derive(Default, Deserialize, rovo::schemars::JsonSchema)]
#[schemars(crate = "rovo::schemars")]
#[serde(rename_all = "camelCase")]
pub(super) struct CredentialsQuery {
    origin: Option<String>,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route(paths::AUTH_WEBAUTHN_CREDENTIALS, get(list_credentials))
        .route(
            paths::AUTH_WEBAUTHN_REGISTER_START,
            post(start_registration),
        )
        .route(
            paths::AUTH_WEBAUTHN_REGISTER_FINISH,
            post(finish_registration),
        )
        .route(paths::AUTH_WEBAUTHN_STEP_UP_START, post(start_step_up))
        .route(paths::AUTH_WEBAUTHN_STEP_UP_FINISH, post(finish_step_up))
        .route(
            paths::AUTH_WEBAUTHN_CREDENTIALS_CREDENTIAL_ID,
            delete(delete_credential),
        )
        .route(paths::AUTH_TOTP_STATUS, get(get_totp_status))
        .route(paths::AUTH_TOTP_SETUP_START, post(start_totp_setup))
        .route(paths::AUTH_TOTP_SETUP_FINISH, post(finish_totp_setup))
        .route(paths::AUTH_TOTP_STEP_UP, post(totp_step_up))
        .route(
            paths::AUTH_TOTP_RECOVERY_CODES_REGENERATE,
            post(regenerate_recovery_codes),
        )
        .route(paths::AUTH_TOTP, delete(disable_totp))
        .route(paths::VAULT_CONFIG, get(get_vault_config))
        .route(
            paths::VAULT_LIBRARIES,
            get(list_libraries).post(create_library),
        )
        .route(
            paths::VAULT_LIBRARIES_LIBRARY_ID_UNLOCK_START,
            post(start_unlock),
        )
        .route(
            paths::VAULT_LIBRARIES_LIBRARY_ID_UNLOCK_FINISH,
            post(finish_unlock),
        )
        .route(
            paths::VAULT_LIBRARIES_LIBRARY_ID_UNLOCK_TOTP,
            post(unlock_with_totp),
        )
        .route(paths::VAULT_LIBRARIES_LIBRARY_ID_LOCK, post(lock))
}

async fn list_credentials(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<CredentialsQuery>,
) -> Result<Json<Vec<WebAuthnCredentialView>>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    // On same-origin GET requests browsers omit Origin; allow an optional display-only
    // query fallback while keeping all WebAuthn ceremonies bound strictly to the Origin header.
    let origin = request_origin(&headers).or(query.origin.as_deref());
    Ok(Json(state.vault_auth.list_credentials(user, origin).await?))
}

async fn start_registration(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<WebAuthnRegisterStartRequest>, JsonRejection>,
) -> Result<Json<WebAuthnRegisterStartResponse>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    let origin = request_origin(&headers);
    Ok(Json(
        state
            .vault_auth
            .start_registration(user, origin, request(body)?)
            .await?,
    ))
}

async fn finish_registration(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<WebAuthnRegisterFinishRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<WebAuthnCredentialView>), ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    let origin = request_origin(&headers);
    let credential = state
        .vault_auth
        .finish_registration(user, origin, request(body)?)
        .await?;
    Ok((StatusCode::CREATED, Json(credential)))
}

async fn start_step_up(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<WebAuthnStepUpStartResponse>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    let origin = request_origin(&headers);
    let payload: WebAuthnStepUpStartRequest = optional_json(&body)?;
    Ok(Json(
        state
            .vault_auth
            .start_passkey_step_up(user, origin, payload)
            .await?,
    ))
}

async fn finish_step_up(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<WebAuthnStepUpFinishRequest>, JsonRejection>,
) -> Result<Json<WebAuthnStepUpFinishResponse>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    Ok(Json(
        state
            .vault_auth
            .finish_passkey_step_up(user, request(body)?)
            .await?,
    ))
}

async fn delete_credential(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(credential_id): Path<String>,
) -> Result<Json<WebAuthnCredentialDeleteResponse>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    let credential_id = parse_uuid(&credential_id, "credential_id_invalid")?;
    let token = step_up_token_header(&headers);
    let response = state
        .vault_auth
        .delete_credential(user, credential_id, token)
        .await
        .map_err(|error| match error {
            VaultAuthError::CredentialNotFound => ResourceApiError::NotFound {
                code: "credential_not_found",
                message: error.to_string(),
            },
            VaultAuthError::PasskeyStepUpRequired => ResourceApiError::ForbiddenWithCode {
                code: "passkey_step_up_required",
                message: "verify an existing vault factor before deleting a passkey".to_owned(),
            },
            error => error.into(),
        })?;
    Ok(Json(response))
}

async fn get_totp_status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<TotpStatusView>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    Ok(Json(state.vault_auth.get_totp_status(user).await?))
}

async fn start_totp_setup(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<TotpSetupStartResponse>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    let payload: TotpSetupStartRequest = optional_json(&body)?;
    Ok(Json(
        state.vault_auth.start_totp_setup(user, payload).await?,
    ))
}

async fn finish_totp_setup(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<TotpSetupFinishRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<TotpSetupFinishResponse>), ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    let result = state
        .vault_auth
        .finish_totp_setup(user, request(body)?)
        .await?;
    Ok((StatusCode::CREATED, Json(result)))
}

async fn totp_step_up(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<TotpVerifyRequest>, JsonRejection>,
) -> Result<Json<TotpStepUpResponse>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    Ok(Json(
        state.vault_auth.totp_step_up(user, request(body)?).await?,
    ))
}

async fn regenerate_recovery_codes(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<TotpRecoveryCodesResponse>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    let token = step_up_token_header(&headers);
    Ok(Json(
        state
            .vault_auth
            .regenerate_recovery_codes(user, token)
            .await?,
    ))
}

async fn disable_totp(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<TotpDisableResponse>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    let token = step_up_token_header(&headers);
    Ok(Json(state.vault_auth.disable_totp(user, token).await?))
}

async fn get_vault_config(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<CredentialsQuery>,
) -> Result<Json<VaultClientConfigView>, ResourceApiError> {
    let _user = resolve_vault_user_id(&state, &headers).await?;
    Ok(Json(VaultClientConfigView::from_config(
        &state.config.vault,
        state
            .vault_auth
            .caller_origin_allowed(request_origin(&headers).or(query.origin.as_deref())),
    )))
}

async fn list_libraries(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<VaultLibrarySummaryView>>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    Ok(Json(
        state
            .bookmarks
            .for_vault(super::resources::vault_context(&headers)?)
            .list_vault_libraries(user)
            .await?,
    ))
}

async fn create_library(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<CreateVaultLibraryRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<VaultLibrarySummaryView>), ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    let library = state
        .bookmarks
        .create_vault_library(user, &request(body)?.name)
        .await?;
    Ok((StatusCode::CREATED, Json(library)))
}

async fn start_unlock(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(library_id): Path<String>,
    body: Bytes,
) -> Result<Json<VaultUnlockStartResponse>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    let library_id = parse_uuid(&library_id, "library_id_invalid")?;
    let origin = request_origin(&headers);
    let payload: VaultUnlockStartRequest = optional_json(&body)?;
    Ok(Json(
        state
            .vault_auth
            .start_unlock(user, library_id, origin, payload)
            .await?,
    ))
}

async fn finish_unlock(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(library_id): Path<String>,
    body: Result<Json<VaultUnlockFinishRequest>, JsonRejection>,
) -> Result<Json<VaultUnlockSessionView>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    let library_id = parse_uuid(&library_id, "library_id_invalid")?;
    Ok(Json(
        state
            .vault_auth
            .finish_unlock(
                user,
                library_id,
                super::resources::vault_context(&headers)?,
                request(body)?,
            )
            .await?,
    ))
}

async fn unlock_with_totp(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(library_id): Path<String>,
    body: Result<Json<TotpVerifyRequest>, JsonRejection>,
) -> Result<Json<VaultUnlockSessionView>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    let library_id = parse_uuid(&library_id, "library_id_invalid")?;
    Ok(Json(
        state
            .vault_auth
            .unlock_with_totp(
                user,
                library_id,
                super::resources::vault_context(&headers)?,
                request(body)?,
            )
            .await?,
    ))
}

async fn lock(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(library_id): Path<String>,
) -> Result<Json<VaultLibraryLockResponse>, ResourceApiError> {
    let user = resolve_vault_user_id(&state, &headers).await?;
    let library_id = parse_uuid(&library_id, "library_id_invalid")?;
    Ok(Json(state.vault_auth.lock(user, library_id).await?))
}

fn request_origin(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
}

fn step_up_token_header(headers: &HeaderMap) -> Option<&str> {
    headers
        .get("x-amagi-step-up-token")
        .and_then(|value| value.to_str().ok())
}

fn optional_json<T: Default + DeserializeOwned>(body: &Bytes) -> Result<T, ResourceApiError> {
    if body.iter().all(u8::is_ascii_whitespace) {
        return Ok(T::default());
    }
    serde_json::from_slice(body).map_err(|_| ResourceApiError::BadRequest {
        code: "invalid_request",
        message: "request body must match the expected JSON object".to_owned(),
    })
}

fn request<T: DeserializeOwned>(
    body: Result<Json<T>, JsonRejection>,
) -> Result<T, ResourceApiError> {
    body.map(|Json(payload)| payload)
        .map_err(|_| ResourceApiError::BadRequest {
            code: "invalid_request",
            message: "request body must match the expected JSON object".to_owned(),
        })
}
