mod oidc;
use super::paths;
use amagi_auth::{
    NativeResourceGrant, NativeResourceGrantRequest, TotpDisableResponse,
    TotpRecoveryCodesResponse, TotpSetupFinishRequest, TotpSetupFinishResponse,
    TotpSetupStartRequest, TotpSetupStartResponse, TotpStatusView, TotpStepUpResponse,
    TotpVerifyRequest, VaultClientConfigView, VaultLibraryLockResponse, VaultUnlockFinishRequest,
    VaultUnlockSessionView, VaultUnlockStartRequest, VaultUnlockStartResponse,
    WebAuthnCredentialDeleteResponse, WebAuthnCredentialView, WebAuthnRegisterFinishRequest,
    WebAuthnRegisterStartRequest, WebAuthnRegisterStartResponse, WebAuthnStepUpFinishRequest,
    WebAuthnStepUpFinishResponse, WebAuthnStepUpStartRequest, WebAuthnStepUpStartResponse,
};
use amagi_bookmarks::{
    BatchCreateNodesRequest, BatchCreateNodesResponse, BatchNodesRequest, BatchNodesResponse,
    BookmarkNodeDetailView, BookmarkNodeView, BookmarkSearchQuery, BookmarkSearchResponse,
    CreateLibraryRequest, CreateNodeWithMetaRequest, CreateVaultLibraryRequest,
    DeleteLibraryResponse, DeleteNodeRequest, EnrichNodeRequest, EnrichNodeResponse,
    LibraryDuplicatesResponse, LibraryTreeView, LibraryView, LookupNodesByUrlQuery,
    LookupNodesByUrlResponse, MergeDuplicatesRequest, MergeDuplicatesResponse, MoveNodeRequest,
    RestoreNodeRequest, UpdateLibraryRequest, UpdateNodeMetaRequest, UpdateNodeRequest,
    VaultLibrarySummaryView, enrichment::FAVICON_CONTENT_TYPES,
};
use amagi_sync::{
    AuditEventQuery, AuditEventView, CreateSyncProfileRequest, DeleteSyncBindingResponse,
    DeleteSyncProfileResponse, PutSyncBindingRequest, RebuildMappingsRequest,
    RebuildMappingsResponse, RegisterPeerResponse, ResolveSyncConflictRequest,
    SimulateSyncProfileRequest, SimulateSyncProfileResponse, SpokeDetailView, SyncAckPlanRequest,
    SyncAckPlanResponse, SyncApplyRequest, SyncApplyResponse, SyncBindingsQuery,
    SyncBindingsResponse, SyncConflictQuery, SyncConflictView, SyncMergePlanResponse,
    SyncPeerBindingView, SyncPeerWithSpokeView, SyncPreviewHistoryItemView,
    SyncPreviewHistoryQuery, SyncPreviewRequest, SyncProfileDetailView, SyncResolvePlanRequest,
    SyncSessionStartRequest, SyncSessionStartResponse, UpdateSyncProfileRequest,
};
use std::sync::OnceLock;

use axum::{
    Json, Router,
    body::Bytes,
    http::{HeaderValue, header},
    response::Html,
    routing::get,
};
use rovo::{
    Router as RovoRouter,
    extract::{Path, Query},
    response::{IntoResponse, Response},
    routing::{delete as rovo_delete, get as rovo_get, patch as rovo_patch, post as rovo_post},
    rovo,
};
use serde_json::{Value, json};

use crate::{
    app::AppState,
    http::routes::{client::ClientMetaResponse, resources::ApiErrorResponse},
};

const SOURCE_HEADER: &str = "X-Amagi-Oidc-Source";
const STEP_UP_HEADER: &str = "X-Amagi-Step-Up-Token";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/openapi.json", get(openapi_json))
        .route("/openapi", get(openapi_html))
}

pub fn generate_openapi_json() -> Value {
    let mut api = rovo::aide::openapi::OpenApi::default();
    api.info.title = "Amagi API".to_owned();
    api.info.version = env!("CARGO_PKG_VERSION").to_owned();

    let _router = RovoRouter::new()
        .nest(super::paths::V1, documented_routes())
        .finish_api(&mut api);
    let mut value = serde_json::to_value(api).expect("Rovo OpenAPI document serializes");
    value["servers"] = json!([{ "url": "../" }]);
    apply_resource_contract(&mut value);
    oidc::document(&mut value);
    value
}

fn cached_openapi_json_bytes() -> Bytes {
    static OPENAPI_JSON_BYTES: OnceLock<Bytes> = OnceLock::new();
    OPENAPI_JSON_BYTES
        .get_or_init(|| {
            let bytes = serde_json::to_vec(&generate_openapi_json())
                .expect("OpenAPI document serializes to JSON bytes");
            Bytes::from(bytes)
        })
        .clone()
}

async fn openapi_json() -> impl IntoResponse {
    (
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/json"),
            ),
            (
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=300"),
            ),
        ],
        cached_openapi_json_bytes(),
    )
}

async fn openapi_html() -> Html<&'static str> {
    Html(
        r#"<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Amagi API</title>
</head>
<body>
  <redoc spec-url="./openapi.json"></redoc>
  <script src="https://cdn.redoc.ly/redoc/latest/bundles/redoc.standalone.js"></script>
</body>
</html>"#,
    )
}

fn documented_routes() -> RovoRouter {
    RovoRouter::new()
        .route(paths::CLIENT_META, rovo_get(public_client_meta))
        .route(paths::BOOKMARK_DECODE, rovo_post(decode_bookmarks))
        .route(paths::AUTH_RESOURCE_GRANTS, rovo_post(issue_resource_grant))
        .route(paths::AUTH_WEBAUTHN_CREDENTIALS, rovo_get(list_passkeys))
        .route(
            paths::AUTH_WEBAUTHN_REGISTER_START,
            rovo_post(start_passkey_registration),
        )
        .route(
            paths::AUTH_WEBAUTHN_REGISTER_FINISH,
            rovo_post(finish_passkey_registration),
        )
        .route(
            paths::AUTH_WEBAUTHN_STEP_UP_START,
            rovo_post(start_passkey_step_up),
        )
        .route(
            paths::AUTH_WEBAUTHN_STEP_UP_FINISH,
            rovo_post(finish_passkey_step_up),
        )
        .route(
            paths::AUTH_WEBAUTHN_CREDENTIALS_CREDENTIAL_ID,
            rovo_delete(delete_passkey),
        )
        .route(paths::AUTH_TOTP_STATUS, rovo_get(get_totp_status))
        .route(paths::AUTH_TOTP_SETUP_START, rovo_post(start_totp_setup))
        .route(paths::AUTH_TOTP_SETUP_FINISH, rovo_post(finish_totp_setup))
        .route(paths::AUTH_TOTP_STEP_UP, rovo_post(totp_step_up))
        .route(
            paths::AUTH_TOTP_RECOVERY_CODES_REGENERATE,
            rovo_post(regenerate_totp_recovery_codes),
        )
        .route(paths::AUTH_TOTP, rovo_delete(disable_totp))
        .route(paths::VAULT_CONFIG, rovo_get(get_vault_config))
        .route(
            paths::VAULT_LIBRARIES,
            rovo_get(list_vault_libraries).post(create_vault_library),
        )
        .route(
            paths::VAULT_LIBRARIES_LIBRARY_ID_UNLOCK_START,
            rovo_post(start_vault_unlock),
        )
        .route(
            paths::VAULT_LIBRARIES_LIBRARY_ID_UNLOCK_FINISH,
            rovo_post(finish_vault_unlock),
        )
        .route(
            paths::VAULT_LIBRARIES_LIBRARY_ID_UNLOCK_TOTP,
            rovo_post(unlock_vault_with_totp),
        )
        .route(
            paths::VAULT_LIBRARIES_LIBRARY_ID_LOCK,
            rovo_post(lock_vault_library),
        )
        .route(
            paths::LIBRARIES,
            rovo_get(list_libraries).post(create_library),
        )
        .route(
            paths::LIBRARIES_LIBRARY_ID,
            rovo_patch(update_library).delete(delete_library),
        )
        .route(
            paths::LIBRARIES_LIBRARY_ID_DUPLICATES,
            rovo_get(list_duplicates),
        )
        .route(
            paths::LIBRARIES_LIBRARY_ID_DUPLICATES_MERGE,
            rovo_post(merge_duplicates),
        )
        .route(paths::NODES_BATCH, rovo_post(batch_nodes))
        .route(
            paths::SYNC_PROFILES,
            rovo_get(list_sync_profiles).post(create_sync_profile),
        )
        .route(
            paths::SYNC_PROFILES_PROFILE_ID,
            rovo_patch(update_sync_profile).delete(delete_sync_profile),
        )
        .route(
            paths::SYNC_PROFILES_PROFILE_ID_SIMULATE,
            rovo_post(simulate_sync_profile),
        )
        .route(paths::LIBRARIES_LIBRARY_ID_TREE, rovo_get(library_tree))
        .route(
            paths::LIBRARIES_LIBRARY_ID_REVISIONS,
            rovo_get(revision_feed),
        )
        .route(paths::LIBRARIES_LIBRARY_ID_NODES, rovo_post(create_node))
        .route(
            paths::LIBRARIES_LIBRARY_ID_NODES_BATCH_CREATE,
            rovo_post(batch_create_nodes),
        )
        .route(paths::NODES_LOOKUP, rovo_get(lookup_nodes_by_url))
        .route(paths::NODES_NODE_ID, rovo_get(get_node).patch(update_node))
        .route(paths::NODES_NODE_ID_META, rovo_patch(update_node_meta))
        .route(paths::NODES_NODE_ID_ENRICH, rovo_post(enrich_node))
        .route(paths::ASSETS_ASSET_ID, rovo_get(get_favicon_asset))
        .route(paths::SEARCH, rovo_get(search_bookmarks))
        .route(paths::AUDIT_EVENTS, rovo_get(list_audit_events))
        .route(paths::NODES_NODE_ID_MOVE, rovo_post(move_node))
        .route(paths::NODES_NODE_ID_DELETE, rovo_post(delete_node))
        .route(paths::NODES_NODE_ID_RESTORE, rovo_post(restore_node))
        .route(paths::SPOKES, rovo_get(list_spokes))
        .route(paths::SYNC_PEER, rovo_patch(update_peer))
        .route(
            paths::SYNC_PEERS,
            rovo_get(list_sync_peers).post(create_peer),
        )
        .route(paths::CONFLICTS, rovo_get(list_conflicts))
        .route(paths::SYNC_PREVIEWS, rovo_get(list_sync_previews))
        .route(
            paths::CONFLICTS_CONFLICT_ID_RESOLVE,
            rovo_post(resolve_conflict),
        )
        .route(paths::SYNC_PEERS_REGISTER, rovo_post(sync_register_peer))
        .route(paths::SYNC_SESSION_START, rovo_post(sync_start_session))
        .route(paths::SYNC_MAPPINGS_REBUILD, rovo_post(rebuild_mappings))
        .route(
            paths::SYNC_BINDINGS,
            rovo_get(list_bindings).put(put_binding),
        )
        .route(paths::SYNC_BINDINGS_BINDING_ID, rovo_delete(delete_binding))
        .route(paths::SYNC_PREVIEW, rovo_post(sync_preview))
        .route(paths::SYNC_PREVIEW_SUMMARY, rovo_post(sync_preview_summary))
        .route(paths::SYNC_PLANS_PLAN_ID, rovo_get(get_plan))
        .route(paths::SYNC_PLANS_PLAN_ID_RESOLVE, rovo_post(resolve_plan))
        .route(paths::SYNC_PLANS_PLAN_ID_APPLY, rovo_post(apply_plan))
        .route(paths::SYNC_PLAN_PEER_TREE, rovo_get(peer_tree_output))
        .route(paths::SYNC_PLANS_PLAN_ID_ACK, rovo_post(ack_plan))
}

fn apply_resource_contract(value: &mut Value) {
    let components = value
        .as_object_mut()
        .expect("OpenAPI document is an object")
        .entry("components")
        .or_insert_with(|| json!({}));
    let components = components
        .as_object_mut()
        .expect("OpenAPI components is an object");
    components
        .entry("securitySchemes")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .expect("securitySchemes is an object")
        .insert(
            "bearerAuth".to_owned(),
            json!({
                "type": "http",
                "scheme": "bearer",
                "bearerFormat": "JWT"
            }),
        );
    components
        .entry("schemas")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .expect("schemas is an object")
        .entry("ApiErrorResponse")
        .or_insert_with(|| {
            json!({
                "type": "object",
                "required": ["code", "message"],
                "properties": {
                    "code": { "type": "string" },
                    "message": { "type": "string" },
                    "source": { "type": ["string", "null"] }
                }
            })
        });

    let Some(paths) = value.get_mut("paths").and_then(Value::as_object_mut) else {
        return;
    };
    let vault_operations = paths
        .iter()
        .filter_map(|(path, item)| {
            let relative = path.strip_prefix(super::paths::V1)?;
            if !(relative.starts_with(paths::LIBRARIES_LIBRARY_ID)
                || relative.starts_with("/nodes/")
                    && !matches!(relative, paths::NODES_LOOKUP | paths::NODES_NODE_ID_ENRICH))
            {
                return None;
            }
            let mut item = item.clone();
            for op in item.as_object_mut()?.values_mut() {
                if let Some(id) = op.get_mut("operationId")
                    && let Some(name) = id.as_str()
                {
                    *id = json!(format!("vault_{name}"));
                }
            }
            Some((format!("{}/vault{relative}", super::paths::V1), item))
        })
        .collect::<Vec<_>>();
    paths.extend(vault_operations);
    for (path, path_item) in paths.iter_mut() {
        let path = path
            .strip_prefix(super::paths::V1)
            .expect("documented versioned API path");
        let is_public = path == paths::CLIENT_META;
        let source_required = path.starts_with("/auth/webauthn/")
            || path.starts_with(paths::AUTH_TOTP)
            || path.starts_with("/vault/");
        let Some(path_item) = path_item.as_object_mut() else {
            continue;
        };
        for method in ["get", "post", "put", "patch", "delete"] {
            let Some(operation) = path_item.get_mut(method).and_then(Value::as_object_mut) else {
                continue;
            };
            if is_public {
                operation.insert("security".to_owned(), json!([]));
                continue;
            }
            operation.insert("security".to_owned(), json!([{ "bearerAuth": [] }]));
            let parameters = operation
                .entry("parameters")
                .or_insert_with(|| json!([]))
                .as_array_mut()
                .expect("operation parameters is an array");
            let cross_domain = matches!(path, paths::SEARCH | paths::NODES_LOOKUP);
            if cross_domain
                || (path.starts_with("/vault/")
                    && !matches!(
                        path,
                        paths::VAULT_CONFIG
                            | paths::VAULT_LIBRARIES_LIBRARY_ID_LOCK
                            | paths::VAULT_LIBRARIES_LIBRARY_ID_UNLOCK_START
                    )
                    && !(path == paths::VAULT_LIBRARIES && method == "post"))
            {
                parameters.push(json!({"name":"X-Amagi-Vault-Context","in":"header","required":!cross_domain,"schema":{"type":"string","format":"uuid"},"description":"Private random UUID for the current authenticated client. Required for searches and URL lookups only with includeVault=true."}));
            }
            if !parameters
                .iter()
                .any(|parameter| parameter.get("name") == Some(&json!(SOURCE_HEADER)))
            {
                parameters.push(json!({
                    "name": SOURCE_HEADER,
                    "in": "header",
                    "required": source_required,
                    "schema": { "type": "string" },
                    "description": if source_required {
                        "OIDC source key for the Bearer token."
                    } else {
                        "OIDC source key when the server has no default OIDC source."
                    }
                }));
            }
            if (path == paths::AUTH_WEBAUTHN_CREDENTIALS_CREDENTIAL_ID && method == "delete")
                || (path == paths::AUTH_TOTP_RECOVERY_CODES_REGENERATE && method == "post")
                || (path == paths::AUTH_TOTP && method == "delete")
            {
                parameters.push(json!({
                    "name": STEP_UP_HEADER,
                    "in": "header",
                    "required": true,
                    "schema": { "type": "string", "format": "uuid" },
                    "description": "Five-minute, owner-bound, single-use token from passkey or TOTP step-up verification."
                }));
            }
            if path == paths::ASSETS_ASSET_ID && method == "get" {
                parameters.push(json!({
                    "name": "If-None-Match", "in": "header", "required": false,
                    "schema": { "type": "string" }
                }));
                parameters.push(json!({
                    "name": "resource_token",
                    "in": "query",
                    "required": false,
                    "schema": { "type": "string" },
                    "description": "Locally attenuated Macaroon V2JSON capability derived from POST /api/v1/auth/resource-grants. Mutually exclusive with Authorization header."
                }));
            }
            if matches!(
                path,
                paths::NODES_NODE_ID_RESTORE
                    | "/vault/nodes/{nodeId}/restore"
                    | paths::NODES_NODE_ID_ENRICH
            ) && method == "post"
                && let Some(body) = operation
                    .get_mut("requestBody")
                    .and_then(Value::as_object_mut)
            {
                body.insert("required".to_owned(), json!(false));
            }
            let responses = operation
                .entry("responses")
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .expect("operation responses is an object");
            if path == paths::ASSETS_ASSET_ID && method == "get" {
                let response_headers = json!({
                    "ETag": { "schema": { "type": "string" }, "description": "Quoted SHA-256 digest." },
                    "Cache-Control": { "schema": { "type": "string", "const": "private, max-age=86400, immutable" } },
                    "Referrer-Policy": { "schema": { "type": "string", "const": "no-referrer" } },
                    "Cross-Origin-Resource-Policy": { "schema": { "type": "string", "const": "cross-origin" } },
                    "X-Content-Type-Options": { "schema": { "type": "string", "const": "nosniff" } },
                    "Content-Security-Policy": { "schema": { "type": "string", "const": "default-src 'none'; sandbox" } },
                    "Vary": { "schema": { "type": "string" }, "description": "Varies by authorization and OIDC source." }
                });
                let content: serde_json::Map<String, Value> = FAVICON_CONTENT_TYPES
                    .into_iter()
                    .map(|mime| {
                        (
                            mime.to_owned(),
                            json!({ "schema": { "type": "string", "format": "binary" } }),
                        )
                    })
                    .collect();
                responses.insert(
                    "200".to_owned(),
                    json!({
                        "description": "Cached favicon bytes.",
                        "headers": response_headers,
                        "content": content
                    }),
                );
                responses.insert(
                    "304".to_owned(),
                    json!({
                        "description": "Cached favicon matches If-None-Match.",
                        "headers": response_headers
                    }),
                );
            }
            responses.entry("default").or_insert_with(|| {
                json!({
                    "description": "API error",
                    "content": {
                        "application/json": {
                            "schema": { "$ref": "#/components/schemas/ApiErrorResponse" }
                        }
                    }
                })
            });
        }
    }
}

/// Public client capability metadata for unauthenticated frontends.
///
/// # Responses
///
/// 200: Json<ClientMetaResponse> - Server identity and enabled auth sources.
///
/// # Metadata
///
/// @tag client
#[rovo]
async fn public_client_meta() -> Json<ClientMetaResponse> {
    Json(ClientMetaResponse::placeholder())
}

/// Issue a short-lived primary Macaroon V2JSON resource grant for local client attenuation.
///
/// # Responses
///
/// 200: Json<NativeResourceGrant> - Primary Macaroon grant, validity window, and child TTL.
/// 400: Json<ApiErrorResponse> - invalid_request when body is not `{}`.
/// 401: Json<ApiErrorResponse> - Authentication required.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag auth
/// @security bearerAuth
#[rovo]
async fn issue_resource_grant(
    Json(_payload): Json<NativeResourceGrantRequest>,
) -> Json<NativeResourceGrant> {
    unreachable!("OpenAPI documentation handler")
}

/// Read authenticated Vault client configuration (primary Dashboard origin, RP ID/name, caller origin eligibility, unlock TTL).
///
/// # Responses
///
/// 200: Json<VaultClientConfigView> - Structured Vault client configuration.
/// 401: Json<ApiErrorResponse> - Authentication required.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag vault
/// @security bearerAuth
#[rovo]
async fn get_vault_config(
    Query(_query): Query<super::vault::CredentialsQuery>,
) -> Json<VaultClientConfigView> {
    unreachable!("OpenAPI documentation handler")
}

/// List the current user’s passkeys, newest first.
///
/// # Responses
///
/// 200: Json<Vec<WebAuthnCredentialView>> - Registered passkeys.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag webauthn
/// @security bearerAuth
#[rovo]
async fn list_passkeys() -> Json<Vec<WebAuthnCredentialView>> {
    unreachable!("OpenAPI documentation handler")
}

/// Start registration with a single-use WebAuthn challenge.
///
/// # Responses
///
/// 200: Json<WebAuthnRegisterStartResponse> - Challenge ID and WebAuthn creation options.
/// 400: Json<ApiErrorResponse> - invalid_request for an invalid nickname or body.
/// 403: Json<ApiErrorResponse> - passkey_step_up_required for additional passkey registration.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag webauthn
/// @security bearerAuth
#[rovo]
async fn start_passkey_registration(
    Json(_payload): Json<WebAuthnRegisterStartRequest>,
) -> Json<WebAuthnRegisterStartResponse> {
    unreachable!("OpenAPI documentation handler")
}

/// Verify the registration response and register a passkey.
///
/// # Responses
///
/// 201: Json<WebAuthnCredentialView> - Registered passkey.
/// 400: Json<ApiErrorResponse> - webauthn_challenge_expired or invalid_request.
/// 401: Json<ApiErrorResponse> - webauthn_verification_failed if the credential could not be registered.
/// 403: Json<ApiErrorResponse> - passkey_step_up_required if another registration has already used the first-passkey exemption.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag webauthn
/// @security bearerAuth
#[rovo]
async fn finish_passkey_registration(
    Json(_payload): Json<WebAuthnRegisterFinishRequest>,
) -> Response {
    unreachable!("OpenAPI documentation handler")
}

/// Start verification of an existing passkey for step-up authorization.
///
/// # Responses
///
/// 200: Json<WebAuthnStepUpStartResponse> - Challenge ID and WebAuthn assertion options.
/// 403: Json<ApiErrorResponse> - webauthn_origin_not_allowed when the origin is not permitted.
/// 409: Json<ApiErrorResponse> - passkey_required or passkey_origin_incompatible.
///
/// # Metadata
///
/// @tag webauthn
#[rovo]
async fn start_passkey_step_up(
    Json(_payload): Json<WebAuthnStepUpStartRequest>,
) -> Json<WebAuthnStepUpStartResponse> {
    unreachable!("OpenAPI documentation handler")
}

/// Verify a passkey assertion and issue a single-use registration token valid for five minutes.
///
/// # Responses
///
/// 200: Json<WebAuthnStepUpFinishResponse> - Opaque step-up token and expiry.
/// 400: Json<ApiErrorResponse> - invalid_request if the body is invalid.
/// 401: Json<ApiErrorResponse> - webauthn_verification_failed for a rejected assertion or challenge.
///
/// # Metadata
///
/// @tag webauthn
#[rovo]
async fn finish_passkey_step_up(
    Json(_payload): Json<WebAuthnStepUpFinishRequest>,
) -> Json<WebAuthnStepUpFinishResponse> {
    unreachable!("OpenAPI documentation handler")
}

/// Delete a passkey owned by the current user.
///
/// # Path Parameters
///
/// credentialId: Passkey credential UUID.
///
/// # Responses
///
/// 200: Json<WebAuthnCredentialDeleteResponse> - Credential deletion confirmation.
/// 403: Json<ApiErrorResponse> - passkey_step_up_required for a missing, invalid, expired, replayed, or foreign token.
/// 404: Json<ApiErrorResponse> - credential_not_found after step-up is authorized.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag webauthn
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn delete_passkey(
    Path(credentialId): Path<String>,
) -> Json<WebAuthnCredentialDeleteResponse> {
    let _ = credentialId;
    unreachable!("OpenAPI documentation handler")
}

/// Read the current user's TOTP authenticator status and remaining recovery code count.
///
/// # Responses
///
/// 200: Json<TotpStatusView> - Current TOTP enrollment status.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag totp
/// @security bearerAuth
#[rovo]
async fn get_totp_status() -> Json<TotpStatusView> {
    unreachable!("OpenAPI documentation handler")
}

/// Start TOTP enrollment and receive a temporary secret and otpauth URI.
///
/// # Responses
///
/// 200: Json<TotpSetupStartResponse> - Pending setup ID, secret, and otpauth URI.
/// 403: Json<ApiErrorResponse> - vault_step_up_required when a passkey already exists.
/// 409: Json<ApiErrorResponse> - totp_already_enabled.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag totp
/// @security bearerAuth
#[rovo]
async fn start_totp_setup(
    Json(_payload): Json<TotpSetupStartRequest>,
) -> Json<TotpSetupStartResponse> {
    unreachable!("OpenAPI documentation handler")
}

/// Confirm TOTP enrollment with a 6-digit code and receive single-use recovery codes.
///
/// # Responses
///
/// 201: Json<TotpSetupFinishResponse> - Enrolled TOTP status, recovery codes, and a single-use step-up token.
/// 400: Json<ApiErrorResponse> - totp_setup_expired or invalid_request.
/// 401: Json<ApiErrorResponse> - totp_verification_failed.
/// 403: Json<ApiErrorResponse> - vault_step_up_required.
/// 409: Json<ApiErrorResponse> - totp_already_enabled.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag totp
/// @security bearerAuth
#[rovo]
async fn finish_totp_setup(Json(_payload): Json<TotpSetupFinishRequest>) -> Response {
    unreachable!("OpenAPI documentation handler")
}

/// Verify a TOTP code or single-use recovery code and issue a five-minute step-up token.
///
/// # Responses
///
/// 200: Json<TotpStepUpResponse> - Opaque step-up token and expiry.
/// 400: Json<ApiErrorResponse> - invalid_request.
/// 401: Json<ApiErrorResponse> - totp_verification_failed.
/// 409: Json<ApiErrorResponse> - totp_required.
/// 429: Json<ApiErrorResponse> - totp_rate_limited.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag totp
/// @security bearerAuth
#[rovo]
async fn totp_step_up(Json(_payload): Json<TotpVerifyRequest>) -> Json<TotpStepUpResponse> {
    unreachable!("OpenAPI documentation handler")
}

/// Replace all TOTP recovery codes after step-up verification.
///
/// # Responses
///
/// 200: Json<TotpRecoveryCodesResponse> - Fresh single-use recovery codes.
/// 403: Json<ApiErrorResponse> - vault_step_up_required.
/// 409: Json<ApiErrorResponse> - totp_required.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag totp
/// @security bearerAuth
#[rovo]
async fn regenerate_totp_recovery_codes() -> Json<TotpRecoveryCodesResponse> {
    unreachable!("OpenAPI documentation handler")
}

/// Disable TOTP and delete all recovery codes after step-up verification.
///
/// # Responses
///
/// 200: Json<TotpDisableResponse> - Confirmation that TOTP was disabled.
/// 403: Json<ApiErrorResponse> - vault_step_up_required.
/// 409: Json<ApiErrorResponse> - totp_required.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag totp
/// @security bearerAuth
#[rovo]
async fn disable_totp() -> Json<TotpDisableResponse> {
    unreachable!("OpenAPI documentation handler")
}

/// List the current user’s vault libraries and active unlock status.
///
/// # Responses
///
/// 200: Json<Vec<VaultLibrarySummaryView>> - Vault library summaries.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag vault
/// @security bearerAuth
#[rovo]
async fn list_vault_libraries() -> Json<Vec<VaultLibrarySummaryView>> {
    unreachable!("OpenAPI documentation handler")
}

/// Create a vault library with a root folder and initial revision.
///
/// # Responses
///
/// 201: Json<VaultLibrarySummaryView> - Created vault library, initially locked.
/// 400: Json<ApiErrorResponse> - invalid_request for a blank name or invalid body.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag vault
/// @security bearerAuth
#[rovo]
async fn create_vault_library(Json(_payload): Json<CreateVaultLibraryRequest>) -> Response {
    unreachable!("OpenAPI documentation handler")
}

/// Start a passkey assertion for a vault library.
///
/// # Path Parameters
///
/// libraryId: Vault library UUID.
///
/// # Responses
///
/// 200: Json<VaultUnlockStartResponse> - Challenge ID and WebAuthn request options.
/// 403: Json<ApiErrorResponse> - webauthn_origin_not_allowed.
/// 404: Json<ApiErrorResponse> - library_not_found.
/// 409: Json<ApiErrorResponse> - passkey_required or passkey_origin_incompatible.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag vault
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn start_vault_unlock(
    Path(libraryId): Path<String>,
    Json(_payload): Json<VaultUnlockStartRequest>,
) -> Json<VaultUnlockStartResponse> {
    let _ = libraryId;
    unreachable!("OpenAPI documentation handler")
}

/// Verify a passkey assertion and create a time-limited unlock.
///
/// # Path Parameters
///
/// libraryId: Vault library UUID.
///
/// # Responses
///
/// 200: Json<VaultUnlockSessionView> - Active unlock session.
/// 400: Json<ApiErrorResponse> - webauthn_challenge_expired or invalid_request.
/// 401: Json<ApiErrorResponse> - webauthn_verification_failed if the assertion is invalid.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag vault
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn finish_vault_unlock(
    Path(libraryId): Path<String>,
    Json(_payload): Json<VaultUnlockFinishRequest>,
) -> Json<VaultUnlockSessionView> {
    let _ = libraryId;
    unreachable!("OpenAPI documentation handler")
}

/// Verify a TOTP code or recovery code and create a time-limited vault unlock.
///
/// # Path Parameters
///
/// libraryId: Vault library UUID.
///
/// # Responses
///
/// 200: Json<VaultUnlockSessionView> - Active unlock session.
/// 400: Json<ApiErrorResponse> - invalid_request.
/// 401: Json<ApiErrorResponse> - totp_verification_failed.
/// 404: Json<ApiErrorResponse> - library_not_found.
/// 409: Json<ApiErrorResponse> - totp_required.
/// 429: Json<ApiErrorResponse> - totp_rate_limited.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag vault
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn unlock_vault_with_totp(
    Path(libraryId): Path<String>,
    Json(_payload): Json<TotpVerifyRequest>,
) -> Json<VaultUnlockSessionView> {
    let _ = libraryId;
    unreachable!("OpenAPI documentation handler")
}

/// Revoke all active unlock sessions for a vault library.
///
/// # Path Parameters
///
/// libraryId: Vault library UUID.
///
/// # Responses
///
/// 200: Json<VaultLibraryLockResponse> - Vault lock confirmation.
/// 404: Json<ApiErrorResponse> - library_not_found.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag vault
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn lock_vault_library(Path(libraryId): Path<String>) -> Json<VaultLibraryLockResponse> {
    let _ = libraryId;
    unreachable!("OpenAPI documentation handler")
}

/// List bookmark libraries.
///
/// # Responses
///
/// 200: Json<Vec<LibraryView>> - Libraries visible to the authenticated
/// principal. default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
async fn list_libraries() -> Json<Vec<LibraryView>> {
    Json(Vec::new())
}

/// Create a normal bookmark library.
///
/// # Responses
///
/// 201: Json<LibraryTreeView> - Created library and root node.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
async fn create_library(Json(_payload): Json<CreateLibraryRequest>) -> Response {
    (axum::http::StatusCode::CREATED, Json(empty_tree())).into_response()
}

/// Read a full bookmark library tree.
///
/// # Path Parameters
///
/// libraryId: Bookmark library id.
///
/// # Responses
///
/// 200: Json<LibraryTreeView> - Library and all current node rows.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn revision_feed(Path(libraryId): Path<String>) -> Json<amagi_bookmarks::RevisionFeedView> {
    Json(amagi_bookmarks::RevisionFeedView {
        library_id: libraryId,
        from_clock: 0,
        to_clock: 0,
        revisions: vec![],
        next_cursor: None,
    })
}

#[rovo]
#[allow(non_snake_case)]
async fn library_tree(Path(libraryId): Path<String>) -> Json<LibraryTreeView> {
    let _ = libraryId;
    Json(empty_tree())
}

/// Create a folder, bookmark, or separator node in a normal or unlocked vault library.
/// Bookmarks and folders may include inline metadata using the metadata patch rules.
///
/// # Path Parameters
///
/// libraryId: Bookmark library id.
///
/// # Responses
///
/// 201: Json<BookmarkNodeView> - Created node.
/// 400: Json<ApiErrorResponse> - Invalid node or metadata, including invalid_node_type for separator metadata.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn create_node(
    Path(libraryId): Path<String>,
    Json(_payload): Json<CreateNodeWithMetaRequest>,
) -> Response {
    let _ = libraryId;
    (axum::http::StatusCode::CREATED, Json(empty_node())).into_response()
}

/// Atomically create up to 200 bookmarks, optionally inside a new folder.
///
/// # Path Parameters
///
/// libraryId: Bookmark library ID.
///
/// # Responses
///
/// 201: Json<BatchCreateNodesResponse> - Optional new folder, created bookmarks, and skipped duplicate count.
/// 400: Json<ApiErrorResponse> - Invalid batch, parent, or item.
/// 403: Json<ApiErrorResponse> - vault_unlock_required for a locked vault.
///
/// # Metadata
///
/// @tag bookmarks
#[rovo]
#[allow(non_snake_case)]
async fn batch_create_nodes(
    Path(libraryId): Path<String>,
    Json(_payload): Json<BatchCreateNodesRequest>,
) -> Response {
    let _ = libraryId;
    unreachable!("OpenAPI documentation handler")
}

/// Find live bookmarks with an exact normalized URL match.
///
/// # Responses
///
/// 200: Json<LookupNodesByUrlResponse> - Normalized URL and matching bookmarks.
/// 400: Json<ApiErrorResponse> - invalid_url or library_id_invalid for an invalid URL or library ID.
/// 403: Json<ApiErrorResponse> - vault_unlock_required when the requested vault scope is locked.
///
/// # Metadata
///
/// @tag bookmarks
#[rovo]
async fn lookup_nodes_by_url(
    Query(_query): Query<LookupNodesByUrlQuery>,
) -> Json<LookupNodesByUrlResponse> {
    unreachable!("OpenAPI documentation handler")
}

/// Read one live bookmark node and its library head.
///
/// # Path Parameters
///
/// nodeId: Bookmark node id.
///
/// # Responses
///
/// 200: Json<BookmarkNodeDetailView> - Live node detail.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn get_node(Path(nodeId): Path<String>) -> Json<BookmarkNodeDetailView> {
    let _ = nodeId;
    Json(empty_detail())
}

/// Update node title, URL, or sibling sort key.
///
/// # Path Parameters
///
/// nodeId: Bookmark node id.
///
/// # Responses
///
/// 200: Json<BookmarkNodeView> - Updated node.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn update_node(
    Path(nodeId): Path<String>,
    Json(_payload): Json<UpdateNodeRequest>,
) -> Json<BookmarkNodeView> {
    let _ = nodeId;
    Json(empty_node())
}

/// Patch a live bookmark or folder's metadata. Omitted fields retain their values.
///
/// # Path Parameters
///
/// nodeId: Bookmark node id.
///
/// # Responses
///
/// 200: Json<BookmarkNodeView> - Node with updated metadata.
/// 400: Json<ApiErrorResponse> - Invalid patch, reading state, or node type, or an immutable root.
/// 404: Json<ApiErrorResponse> - Node not found.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn update_node_meta(
    Path(nodeId): Path<String>,
    Json(_payload): Json<UpdateNodeMetaRequest>,
) -> Json<BookmarkNodeView> {
    let _ = nodeId;
    Json(empty_node())
}

/// Fetch on-demand page metadata and an optional raster favicon for a live normal-library bookmark.
///
/// # Path Parameters
///
/// nodeId: Bookmark node id.
///
/// # Responses
///
/// 200: Json<EnrichNodeResponse> - Updated node and the fetch results.
/// 400: Json<ApiErrorResponse> - Invalid request, invalid_node_type, or enrichment_url_blocked.
/// 401: Json<ApiErrorResponse> - Authentication required.
/// 403: Json<ApiErrorResponse> - vault_enrichment_disabled, including unlocked vaults.
/// 404: Json<ApiErrorResponse> - node_not_found.
/// 409: Json<ApiErrorResponse> - enrichment_stale if the bookmark URL changed during the fetch.
/// 502: Json<ApiErrorResponse> - enrichment_fetch_failed.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn enrich_node(
    Path(nodeId): Path<String>,
    Json(_payload): Json<EnrichNodeRequest>,
) -> Json<EnrichNodeResponse> {
    let _ = nodeId;
    Json(EnrichNodeResponse {
        node: empty_node(),
        fetched: amagi_bookmarks::EnrichmentFetchedView {
            page_title: None,
            description: None,
            canonical_url: None,
            favicon_asset_id: None,
            favicon_error: None,
        },
    })
}

/// Read a cached raster favicon owned by the authenticated user.
///
/// # Path Parameters
///
/// assetId: Favicon asset id.
///
/// # Responses
///
/// 401: Json<ApiErrorResponse> - Authentication required.
/// 404: Json<ApiErrorResponse> - asset_not_found.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn get_favicon_asset(Path(assetId): Path<String>) -> Response {
    let _ = assetId;
    ().into_response()
}

/// Search live folders and bookmarks in the owner's normal libraries.
/// Limit defaults to 50 and is clamped to 1–200. The cursor is a non-negative integer offset.
///
/// # Responses
///
/// 200: Json<BookmarkSearchResponse> - Ranked page, total count, and next cursor.
/// 400: Json<ApiErrorResponse> - Invalid query, libraryId, or cursor.
/// 403: Json<ApiErrorResponse> - The requested vault search scope has no active unlock.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
async fn search_bookmarks(
    Query(_query): Query<BookmarkSearchQuery>,
) -> Json<BookmarkSearchResponse> {
    Json(BookmarkSearchResponse::default())
}

/// List the owner's audit events, newest first. Limit defaults to 30 and is clamped to 1–100.
///
/// # Responses
///
/// 200: Json<Vec<AuditEventView>> - Audit events with related display names where present.
/// 400: Json<ApiErrorResponse> - Invalid query, libraryId, or peerId.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn list_audit_events(Query(_query): Query<AuditEventQuery>) -> Json<Vec<AuditEventView>> {
    Json(Vec::new())
}

/// Move a node to another folder and sort position.
///
/// # Path Parameters
///
/// nodeId: Bookmark node id.
///
/// # Responses
///
/// 200: Json<BookmarkNodeView> - Moved node.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn move_node(
    Path(nodeId): Path<String>,
    Json(_payload): Json<MoveNodeRequest>,
) -> Json<BookmarkNodeView> {
    let _ = nodeId;
    Json(empty_node())
}

/// Logically delete a node; non-empty folders require recursive=true.
///
/// # Path Parameters
///
/// nodeId: Bookmark node id.
///
/// # Responses
///
/// 200: Json<BookmarkNodeView> - Deleted node tombstone.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn delete_node(
    Path(nodeId): Path<String>,
    Json(_payload): Json<DeleteNodeRequest>,
) -> Json<BookmarkNodeView> {
    let _ = nodeId;
    Json(empty_node())
}

/// Rename an owned library. Trim name before enforcing the 1–120 character limit.
///
/// # Path Parameters
/// libraryId: Library UUID.
///
/// # Responses
/// 200: Json<LibraryView> - Updated library.
/// 400: Json<ApiErrorResponse> - invalid_request.
/// 403: Json<ApiErrorResponse> - vault_unlock_required.
/// 404: Json<ApiErrorResponse> - library_not_found.
///
/// # Metadata
/// @tag libraries
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn update_library(
    Path(libraryId): Path<String>,
    Json(_payload): Json<UpdateLibraryRequest>,
) -> Json<LibraryView> {
    let _ = libraryId;
    unreachable!("OpenAPI documentation handler")
}

/// Permanently delete an owned library and its content while retaining audit history.
///
/// # Path Parameters
/// libraryId: Library UUID.
///
/// # Responses
/// 200: Json<DeleteLibraryResponse> - Library deletion confirmation.
/// 403: Json<ApiErrorResponse> - vault_unlock_required.
/// 404: Json<ApiErrorResponse> - library_not_found.
/// 409: Json<ApiErrorResponse> - last_normal_library.
///
/// # Metadata
/// @tag libraries
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn delete_library(Path(libraryId): Path<String>) -> Json<DeleteLibraryResponse> {
    let _ = libraryId;
    unreachable!("OpenAPI documentation handler")
}

/// Apply an atomic operation to 1–200 distinct nodes within an owned library.
///
/// # Responses
/// 200: Json<BatchNodesResponse> - Changed nodes from the selection, in request order.
/// 400: Json<ApiErrorResponse> - invalid_request, invalid_parent, root_node_immutable, non_empty_folder_requires_recursive, or invalid_node_type.
/// 403: Json<ApiErrorResponse> - vault_unlock_required.
/// 404: Json<ApiErrorResponse> - library_not_found or node_not_found.
///
/// # Metadata
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
async fn batch_nodes(Json(_payload): Json<BatchNodesRequest>) -> Json<BatchNodesResponse> {
    unreachable!("OpenAPI documentation handler")
}

/// Group live bookmarks by normalized URL and suggest which item to keep.
///
/// # Path Parameters
/// libraryId: Library UUID.
///
/// # Responses
/// 200: Json<LibraryDuplicatesResponse> - Duplicate groups ordered by descending size then ascending normalized URL.
/// 403: Json<ApiErrorResponse> - vault_unlock_required.
/// 404: Json<ApiErrorResponse> - library_not_found.
///
/// # Metadata
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn list_duplicates(Path(libraryId): Path<String>) -> Json<LibraryDuplicatesResponse> {
    let _ = libraryId;
    unreachable!("OpenAPI documentation handler")
}

/// Keep one live bookmark and soft-delete selected copies with the same normalized URL.
///
/// # Path Parameters
/// libraryId: Library UUID.
///
/// # Responses
/// 200: Json<MergeDuplicatesResponse> - Kept bookmark and removed node IDs.
/// 400: Json<ApiErrorResponse> - invalid_request.
/// 403: Json<ApiErrorResponse> - vault_unlock_required.
/// 404: Json<ApiErrorResponse> - library_not_found or node_not_found.
///
/// # Metadata
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn merge_duplicates(
    Path(libraryId): Path<String>,
    Json(_payload): Json<MergeDuplicatesRequest>,
) -> Json<MergeDuplicatesResponse> {
    let _ = libraryId;
    unreachable!("OpenAPI documentation handler")
}

/// List owned sync profiles, including their targets, rules and schedule intervals.
///
/// # Responses
/// 200: Json<Vec<SyncProfileDetailView>> - Owned sync profiles.
///
/// # Metadata
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn list_sync_profiles() -> Json<Vec<SyncProfileDetailView>> {
    unreachable!("OpenAPI documentation handler")
}

/// Create a manual or scheduled sync profile. Scheduled profiles default to 30 minutes.
///
/// # Responses
/// 201: Json<SyncProfileDetailView> - Created sync profile.
/// 400: Json<ApiErrorResponse> - invalid_profile_mode, invalid_schedule_interval, profile_name_required, invalid_default_direction, or invalid_conflict_policy.
///
/// # Metadata
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn create_sync_profile(Json(_payload): Json<CreateSyncProfileRequest>) -> Response {
    unreachable!("OpenAPI documentation handler")
}

/// Update profile settings including mode and schedule interval.
///
/// # Path Parameters
/// profileId: Sync profile UUID.
///
/// # Responses
/// 200: Json<SyncProfileDetailView> - Updated sync profile.
/// 400: Json<ApiErrorResponse> - invalid_profile_mode, invalid_schedule_interval, profile_name_required, invalid_default_direction, or invalid_conflict_policy.
/// 404: Json<ApiErrorResponse> - profile_not_found.
/// 409: Json<ApiErrorResponse> - last_enabled_manual_profile.
///
/// # Metadata
/// @tag sync
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn update_sync_profile(
    Path(profileId): Path<String>,
    Json(_payload): Json<UpdateSyncProfileRequest>,
) -> Json<SyncProfileDetailView> {
    let _ = profileId;
    unreachable!("OpenAPI documentation handler")
}

/// Evaluate a profile against a library tree and optionally a sync peer. Vault results contain zero nodes and zero counts.
///
/// # Path Parameters
/// profileId: Sync profile UUID.
///
/// # Responses
/// 200: Json<SimulateSyncProfileResponse> - Library and node projection decisions, including winning rules.
/// 400: Json<ApiErrorResponse> - library_id_invalid or peer_id_invalid.
/// 404: Json<ApiErrorResponse> - profile_not_found, library_not_found, or peer_not_found.
///
/// # Metadata
/// @tag sync
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn simulate_sync_profile(
    Path(profileId): Path<String>,
    Json(_payload): Json<SimulateSyncProfileRequest>,
) -> Json<SimulateSyncProfileResponse> {
    let _ = profileId;
    unreachable!("OpenAPI documentation handler")
}

/// Delete an owned sync profile and its targets and rules.
///
/// # Path Parameters
/// profileId: Sync profile UUID.
///
/// # Responses
/// 200: Json<DeleteSyncProfileResponse> - Profile deletion confirmation.
/// 404: Json<ApiErrorResponse> - profile_not_found.
/// 409: Json<ApiErrorResponse> - last_enabled_manual_profile.
///
/// # Metadata
/// @tag sync
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn delete_sync_profile(Path(profileId): Path<String>) -> Json<DeleteSyncProfileResponse> {
    let _ = profileId;
    unreachable!("OpenAPI documentation handler")
}

/// Restore a logically deleted node. Set recursive to true to restore deleted descendants
/// in breadth-first order. The request body is optional and recursive defaults to false.
///
/// # Path Parameters
///
/// nodeId: Bookmark node id.
///
/// # Responses
///
/// 200: Json<BookmarkNodeView> - Restored target node.
/// 400: Json<ApiErrorResponse> - invalid_parent, root_node_immutable, or invalid_request.
/// 403: Json<ApiErrorResponse> - vault_unlock_required.
/// 404: Json<ApiErrorResponse> - node_not_found.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn restore_node(
    Path(nodeId): Path<String>,
    Json(_payload): Json<RestoreNodeRequest>,
) -> Json<BookmarkNodeView> {
    let _ = nodeId;
    Json(empty_node())
}

/// List the current owner's spokes with their sync peers.
///
/// # Responses
///
/// 200: Json<Vec<SpokeDetailView>> - Spokes ordered by recent activity.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn list_spokes() -> Json<Vec<SpokeDetailView>> {
    Json(Vec::new())
}

/// List the current owner's sync peers with spoke context.
///
/// # Responses
///
/// 200: Json<Vec<SyncPeerWithSpokeView>> - Sync peers ordered by recent activity.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn list_sync_peers() -> Json<Vec<SyncPeerWithSpokeView>> {
    Json(Vec::new())
}

/// Create a persistent peer from user-declared metadata.
///
/// # Responses
/// 201: Json<amagi_sync::SyncPeerView> - Created peer.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn create_peer(Json(_request): Json<amagi_sync::CreatePeerRequest>) -> Response {
    unreachable!("OpenAPI documentation handler")
}

/// Update peer metadata or its local store binding.
///
/// # Path Parameters
/// peerId: Sync peer UUID.
///
/// # Responses
///
/// 204: () - Peer updated.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn update_peer(
    Path(peerId): Path<String>,
    Json(_command): Json<amagi_sync::UpdatePeerRequest>,
) -> axum::http::StatusCode {
    let _ = peerId;
    axum::http::StatusCode::NO_CONTENT
}

/// List the current owner's sync conflicts. State defaults to open.
///
/// # Responses
///
/// 200: Json<Vec<SyncConflictView>> - Conflicts ordered by creation time.
/// 400: Json<ApiErrorResponse> - invalid_conflict_state, library_id_invalid, or peer_id_invalid.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn list_conflicts(Query(_query): Query<SyncConflictQuery>) -> Json<Vec<SyncConflictView>> {
    Json(Vec::new())
}

/// List the current owner's merge plan history. Expired draft and ready plans are shown as expired.
/// Limit defaults to 20 and is clamped to 1–100.
///
/// # Responses
///
/// 200: Json<Vec<SyncPreviewHistoryItemView>> - Previews ordered by creation time, newest first.
/// 400: Json<ApiErrorResponse> - Invalid query parameters, including library_id_invalid or peer_id_invalid.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn list_sync_previews(
    Query(_query): Query<SyncPreviewHistoryQuery>,
) -> Json<Vec<SyncPreviewHistoryItemView>> {
    Json(Vec::new())
}

/// Resolve an open sync conflict. Set execute to true to perform the corresponding server action.
///
/// # Path Parameters
///
/// conflictId: Sync conflict UUID.
///
/// # Responses
///
/// 200: Json<SyncConflictView> - Resolved conflict with the optional executed action.
/// 400: Json<ApiErrorResponse> - invalid_conflict_resolution or vault_sync_not_supported.
/// 404: Json<ApiErrorResponse> - conflict_not_found.
/// 409: Json<ApiErrorResponse> - conflict_already_resolved.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn resolve_conflict(
    Path(conflictId): Path<String>,
    Json(_request): Json<ResolveSyncConflictRequest>,
) -> Result<Json<SyncConflictView>, axum::http::StatusCode> {
    let _ = conflictId;
    Err(axum::http::StatusCode::NOT_IMPLEMENTED)
}

/// List the sync peer's owned subtree bindings.
///
/// # Responses
///
/// 200: Json<SyncBindingsResponse> - Current bindings, including acknowledged clocks.
/// 400: Json<ApiErrorResponse> - Invalid filter or unsupported_vault_sync.
/// 404: Json<ApiErrorResponse> - peer_not_found or library_not_found.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn list_bindings(Query(_request): Query<SyncBindingsQuery>) -> Json<SyncBindingsResponse> {
    unreachable!("OpenAPI documentation only")
}

/// Create or update the binding for this sync peer and local anchor.
///
/// # Responses
///
/// 200: Json<SyncPeerBindingView> - Saved binding.
/// 400: Json<ApiErrorResponse> - Invalid anchor, profile or remote root, or unsupported_vault_sync.
/// 404: Json<ApiErrorResponse> - peer_not_found or library_not_found.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn put_binding(Json(_request): Json<PutSyncBindingRequest>) -> Json<SyncPeerBindingView> {
    unreachable!("OpenAPI documentation only")
}

/// Delete an owned subtree binding and its plans and snapshot.
///
/// # Responses
///
/// 200: Json<DeleteSyncBindingResponse> - Deleted binding ID.
/// 400: Json<ApiErrorResponse> - Invalid ID or unsupported_vault_sync.
/// 404: Json<ApiErrorResponse> - binding_not_found.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn delete_binding(Path(bindingId): Path<String>) -> Json<DeleteSyncBindingResponse> {
    let _ = bindingId;
    unreachable!("OpenAPI documentation only")
}

/// Reconcile the browser snapshot with the projected cloud subtree.
///
/// # Responses
///
/// 200: Json<SyncMergePlanResponse> - Persisted merge plan.
/// 400: Json<ApiErrorResponse> - Invalid snapshot or unsupported_vault_sync.
/// 404: Json<ApiErrorResponse> - binding_not_found, peer_not_found, or library_not_found.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn sync_preview(Json(_request): Json<SyncPreviewRequest>) -> Json<SyncMergePlanResponse> {
    unreachable!("OpenAPI documentation only")
}

/// Compare the submitted tree. Set prepareIfReady to retain an actionable plan for application.
///
/// # Responses
///
/// 200: Json<amagi_sync::PreviewCounts> - Merge operation and conflict counts.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn sync_preview_summary(
    Query(_query): Query<amagi_sync::PreviewSummaryQuery>,
    Json(_request): Json<SyncPreviewRequest>,
) -> Json<amagi_sync::PreviewCounts> {
    unreachable!("OpenAPI documentation only")
}

/// Read an owned persisted merge plan.
///
/// # Responses
///
/// 200: Json<SyncMergePlanResponse> - Current plan and all reconciliation tiers.
/// 400: Json<ApiErrorResponse> - Invalid ID or unsupported_vault_sync.
/// 404: Json<ApiErrorResponse> - plan_not_found.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn get_plan(Path(planId): Path<String>) -> Json<SyncMergePlanResponse> {
    let _ = planId;
    unreachable!("OpenAPI documentation only")
}

/// Reset stored decisions, then recompute a plan after item, bulk or wrapper decisions.
///
/// # Responses
///
/// 200: Json<SyncMergePlanResponse> - Recomputed plan.
/// 400: Json<ApiErrorResponse> - item_resolution_invalid, wrapper_decision_invalid, or unsupported_vault_sync.
/// 404: Json<ApiErrorResponse> - plan_not_found.
/// 409: Json<ApiErrorResponse> - plan_expired or plan_stale.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn resolve_plan(
    Path(planId): Path<String>,
    Json(_request): Json<SyncResolvePlanRequest>,
) -> Json<SyncMergePlanResponse> {
    let _ = planId;
    unreachable!("OpenAPI documentation only")
}

/// Commit the confirmed cloud changes and return the browser operations.
///
/// # Responses
///
/// 200: Json<SyncApplyResponse> - Applied plan or cached apply response.
/// 400: Json<ApiErrorResponse> - confirmation_required or unsupported_vault_sync.
/// 404: Json<ApiErrorResponse> - plan_not_found.
/// 409: Json<ApiErrorResponse> - plan_has_unresolved_conflicts, plan_stale, or plan_expired.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn apply_plan(
    Path(planId): Path<String>,
    Json(_request): Json<SyncApplyRequest>,
) -> Json<SyncApplyResponse> {
    let _ = planId;
    unreachable!("OpenAPI documentation only")
}

/// Read the immutable peer tree produced by a committed plan.
///
/// # Responses
///
/// 200: Json<amagi_sync::PeerTreeOutput> - Ordered peer snapshot and IDs for acknowledgement.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn peer_tree_output(Path(planId): Path<String>) -> Json<amagi_sync::PeerTreeOutput> {
    let _ = planId;
    unreachable!("OpenAPI documentation only")
}

/// Acknowledge browser operations and save the next merge base. A browser may omit unsupported separator creates.
///
/// # Responses
///
/// 200: Json<SyncAckPlanResponse> - Acknowledged base clock and cursor.
/// 400: Json<ApiErrorResponse> - Invalid final snapshot, invalid applied clock, or unsupported_vault_sync.
/// 404: Json<ApiErrorResponse> - plan_not_found.
/// 409: Json<ApiErrorResponse> - plan_stale or plan_expired.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn ack_plan(
    Path(planId): Path<String>,
    Json(_request): Json<SyncAckPlanRequest>,
) -> Json<SyncAckPlanResponse> {
    let _ = planId;
    unreachable!("OpenAPI documentation only")
}

/// Register a browser sync client and its spoke.
///
/// # Responses
///
/// 201: Json<RegisterPeerResponse> - Registered client metadata.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn sync_register_peer(
    Json(_payload): Json<super::sync::RegisterSyncPeerRequest>,
) -> Response {
    (axum::http::StatusCode::CREATED, Json(empty_register_peer())).into_response()
}

/// Start a browser sync session.
///
/// # Responses
///
/// 200: Json<SyncSessionStartResponse> - Selected sync profile and available libraries.
/// default: Json<ApiErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn sync_start_session(
    Json(_payload): Json<SyncSessionStartRequest>,
) -> Json<SyncSessionStartResponse> {
    Json(empty_sync_session())
}

/// Rebuild client mappings for a normal library from a browser bookmark snapshot.
/// Dry run returns the proposed mapping changes without persisting them.
///
/// # Responses
///
/// 200: Json<RebuildMappingsResponse> - Final mappings and rebuild counts.
/// 400: Json<ApiErrorResponse> - Invalid IDs or snapshot, profile_disabled, or vault_sync_not_supported.
/// 404: Json<ApiErrorResponse> - peer_not_found, library_not_found, or profile_not_found.
/// default: Json<ApiErrorResponse> - Sync API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn rebuild_mappings(
    Json(_payload): Json<RebuildMappingsRequest>,
) -> Result<Json<RebuildMappingsResponse>, axum::http::StatusCode> {
    Err(axum::http::StatusCode::NOT_IMPLEMENTED)
}

fn empty_library() -> LibraryView {
    LibraryView {
        id: String::new(),
        kind: amagi_bookmarks::LibraryKind::Normal,
        name: String::new(),
        current_revision_clock: 0,
        created_at: String::new(),
        updated_at: String::new(),
    }
}

fn empty_node() -> BookmarkNodeView {
    BookmarkNodeView {
        id: String::new(),
        library_id: String::new(),
        parent_id: None,
        node_type: "folder".to_owned(),
        title: String::new(),
        sort_key: String::new(),
        url: None,
        url_normalized: None,
        is_deleted: false,
        created_at: String::new(),
        updated_at: String::new(),
        meta: Default::default(),
    }
}

fn empty_tree() -> LibraryTreeView {
    LibraryTreeView {
        library: empty_library(),
        nodes: vec![empty_node()],
    }
}

fn empty_detail() -> BookmarkNodeDetailView {
    BookmarkNodeDetailView {
        library: empty_library(),
        node: empty_node(),
    }
}

fn empty_register_peer() -> RegisterPeerResponse {
    RegisterPeerResponse {
        spoke: amagi_sync::SpokeView {
            client_app: "amagi-extension".into(),
            id: String::new(),
            spoke_name: String::new(),
            spoke_type: String::new(),
            platform: String::new(),
            trust_level: String::new(),
            last_seen_at: None,
        },
        peer: amagi_sync::SyncPeerView {
            id: String::new(),
            spoke_id: None,
            browser_family: String::new(),
            host_profile_name: None,
            local_store_key: None,
            metadata: Default::default(),
            capabilities: json!({}),
            last_seen_at: None,
        },
        default_profile: empty_sync_profile(),
    }
}

fn empty_sync_session() -> SyncSessionStartResponse {
    SyncSessionStartResponse {
        peer: empty_register_peer().peer,
        selected_profile: empty_sync_profile(),
        libraries: Vec::new(),
        server_time: String::new(),
    }
}

fn empty_sync_profile() -> amagi_sync::SyncProfileView {
    amagi_sync::SyncProfileView {
        id: String::new(),
        name: String::new(),
        mode: "manual".to_owned(),
        schedule_interval_minutes: None,
        default_direction: "bidirectional".to_owned(),
        conflict_policy: "manual".to_owned(),
        enabled: true,
        rules: Vec::new(),
    }
}

#[cfg(test)]
mod tests;

/// Decode a bookmark document into an ordered peer tree.
///
/// # Metadata
///
/// @tag bookmark-transfer
/// @security bearerAuth
#[rovo]
async fn decode_bookmarks(
    Json(_request): Json<amagi_bookmarks::DecodeBookmarksRequest>,
) -> Json<amagi_bookmarks::DecodedBookmarkTree> {
    unreachable!("OpenAPI only")
}
