use super::paths;
use amagi_auth::{AuthError, NativeResourceGrantRequest, ResourceGrantError, VaultAuthError};
use amagi_bookmarks::{
    BatchCreateNodesRequest, BatchCreateNodesResponse, BatchNodesRequest, BatchNodesResponse,
    BookmarkError, BookmarkNodeDetailView, BookmarkNodeView, BookmarkSearchQuery,
    BookmarkSearchResponse, CreateLibraryRequest, CreateNodeWithMetaRequest, DeleteLibraryResponse,
    DeleteNodeRequest, EnrichNodeRequest, EnrichNodeResponse, EnrichmentError, ExternalImportError,
    LibraryDuplicatesResponse, LibraryKind, LibraryTreeView, LibraryView, LookupNodesByUrlQuery,
    LookupNodesByUrlResponse, MergeDuplicatesRequest, MergeDuplicatesResponse, MoveNodeRequest,
    RestoreNodeRequest, RevisionFeedView, UpdateLibraryRequest, UpdateNodeMetaRequest,
    UpdateNodeRequest,
};
use amagi_sync::{
    AuditEventQuery, AuditEventView, CreateSyncProfileRequest, CreateSyncProfileRuleRequest,
    CreateSyncProfileTargetRequest, DeleteSyncProfileResponse, ResolveSyncConflictRequest,
    SimulateSyncProfileRequest, SimulateSyncProfileResponse, SpokeDetailView, SyncConflictQuery,
    SyncConflictView, SyncError, SyncPeerWithSpokeView, SyncPreviewHistoryItemView,
    SyncPreviewHistoryQuery, SyncProfileDetailView, UpdateSyncProfileRequest,
    UpdateSyncProfileRuleRequest,
};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{
        DefaultBodyLimit, Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::{
        HeaderMap, HeaderValue, Method, StatusCode, Uri,
        header::{self, AUTHORIZATION},
    },
    response::{IntoResponse, Response},
    routing::{delete, get, patch, post},
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use uuid::Uuid;

use crate::app::AppState;

const SOURCE_HEADER: &str = "x-amagi-oidc-source";

fn library_routes(kind: LibraryKind) -> Router<AppState> {
    Router::new()
        .route(
            paths::LIBRARIES_LIBRARY_ID,
            patch(update_library).delete(delete_library),
        )
        .route(paths::LIBRARIES_LIBRARY_ID_DUPLICATES, get(list_duplicates))
        .route(
            paths::LIBRARIES_LIBRARY_ID_DUPLICATES_MERGE,
            post(merge_duplicates),
        )
        .route(paths::NODES_BATCH, post(batch_nodes))
        .route(paths::LIBRARIES_LIBRARY_ID_TREE, get(library_tree))
        .route(paths::LIBRARIES_LIBRARY_ID_NODES, post(create_node))
        .route(
            paths::LIBRARIES_LIBRARY_ID_NODES_BATCH_CREATE,
            post(batch_create_nodes),
        )
        .route(paths::NODES_NODE_ID, get(get_node).patch(update_node))
        .route(paths::NODES_NODE_ID_META, patch(update_node_meta))
        .route(paths::NODES_NODE_ID_MOVE, post(move_node))
        .route(paths::NODES_NODE_ID_DELETE, post(delete_node))
        .route(paths::NODES_NODE_ID_RESTORE, post(restore_node))
        .route(paths::LIBRARIES_LIBRARY_ID_REVISIONS, get(revision_feed))
        .layer(axum::Extension(kind))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .merge(library_routes(LibraryKind::Normal))
        .nest("/vault", library_routes(LibraryKind::Vault))
        .route(
            paths::BOOKMARK_DECODE,
            post(decode_bookmarks).layer(DefaultBodyLimit::max(16 * 1024 * 1024)),
        )
        .route(paths::AUTH_RESOURCE_GRANTS, post(issue_resource_grant))
        .route(paths::ME, get(me))
        .route(paths::LIBRARIES, get(list_libraries).post(create_library))
        .route(paths::NODES_LOOKUP, get(lookup_nodes_by_url))
        .route(paths::NODES_NODE_ID_ENRICH, post(enrich_node))
        .route(paths::ASSETS_ASSET_ID, get(get_favicon_asset))
        .route(paths::SEARCH, get(search))
        .route(paths::AUDIT_EVENTS, get(list_audit_events))
        .route(paths::SPOKES, get(list_spokes))
        .route(paths::SYNC_PEER, patch(update_peer))
        .route(paths::SYNC_PEERS, get(list_sync_peers).post(create_peer))
        .route(paths::CONFLICTS, get(list_conflicts))
        .route(paths::SYNC_PREVIEWS, get(list_sync_previews))
        .route(paths::CONFLICTS_CONFLICT_ID_RESOLVE, post(resolve_conflict))
        .route(
            paths::SYNC_PROFILES,
            get(list_sync_profiles).post(create_sync_profile),
        )
        .route(
            paths::SYNC_PROFILES_PROFILE_ID,
            patch(update_sync_profile).delete(delete_sync_profile),
        )
        .route(
            paths::SYNC_PROFILES_PROFILE_ID_SIMULATE,
            post(simulate_sync_profile),
        )
        .route(
            paths::SYNC_PROFILES_PROFILE_ID_TARGETS,
            post(create_sync_profile_target),
        )
        .route(
            paths::SYNC_PROFILES_PROFILE_ID_TARGETS_TARGET_ID,
            delete(delete_sync_profile_target),
        )
        .route(
            paths::SYNC_PROFILES_PROFILE_ID_RULES,
            post(create_sync_profile_rule),
        )
        .route(
            paths::SYNC_PROFILES_PROFILE_ID_RULES_RULE_ID,
            patch(update_sync_profile_rule).delete(delete_sync_profile_rule),
        )
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CurrentUserView {
    user_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RevisionFeedQuery {
    after_clock: Option<i64>,
    limit: Option<u64>,
}

async fn me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<CurrentUserView>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    Ok(Json(CurrentUserView {
        user_id: user_id.to_string(),
    }))
}

async fn list_libraries(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<LibraryView>>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    state
        .bookmarks
        .list_libraries(user_id)
        .await
        .map(Json)
        .map_err(ResourceApiError::from)
}

async fn create_library(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<CreateLibraryRequest>,
) -> Result<(StatusCode, Json<LibraryTreeView>), ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    state
        .bookmarks
        .create_library(user_id, &payload)
        .await
        .map(|view| (StatusCode::CREATED, Json(view)))
        .map_err(ResourceApiError::from)
}

async fn update_library(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(library_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<UpdateLibraryRequest>, JsonRejection>,
) -> Result<Json<LibraryView>, ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    let request = parse_json_body(body)?;
    Ok(Json(
        bookmarks
            .update_library(
                user_id,
                parse_uuid(&library_id, "library_not_found")?,
                &request,
            )
            .await?,
    ))
}

async fn delete_library(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(library_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<DeleteLibraryResponse>, ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    Ok(Json(
        bookmarks
            .delete_library(user_id, parse_uuid(&library_id, "library_not_found")?)
            .await?,
    ))
}

async fn list_duplicates(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(library_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<LibraryDuplicatesResponse>, ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    Ok(Json(
        bookmarks
            .list_duplicates(user_id, parse_uuid(&library_id, "library_not_found")?)
            .await?,
    ))
}

async fn merge_duplicates(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(library_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<MergeDuplicatesRequest>, JsonRejection>,
) -> Result<Json<MergeDuplicatesResponse>, ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    let request = parse_json_body(body)?;
    Ok(Json(
        bookmarks
            .merge_duplicates(
                user_id,
                parse_uuid(&library_id, "library_not_found")?,
                &request,
            )
            .await?,
    ))
}

async fn batch_nodes(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<BatchNodesRequest>, JsonRejection>,
) -> Result<Json<BatchNodesResponse>, ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    Ok(Json(
        bookmarks
            .batch_nodes(user_id, &parse_json_body(body)?)
            .await?,
    ))
}

async fn library_tree(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(library_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<LibraryTreeView>, ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    bookmarks
        .tree(user_id, parse_uuid(&library_id, "library_not_found")?)
        .await
        .map(Json)
        .map_err(ResourceApiError::from)
}

async fn create_node(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(library_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Result<Json<CreateNodeWithMetaRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<BookmarkNodeView>), ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    let Json(payload) = payload.map_err(|_| ResourceApiError::BadRequest {
        code: "invalid_request",
        message: "expected a bookmark node".to_owned(),
    })?;
    bookmarks
        .create_node_with_meta(
            user_id,
            parse_uuid(&library_id, "library_not_found")?,
            &payload,
        )
        .await
        .map(|view| (StatusCode::CREATED, Json(view)))
        .map_err(ResourceApiError::from)
}

async fn batch_create_nodes(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(library_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Result<Json<BatchCreateNodesRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<BatchCreateNodesResponse>), ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    let Json(payload) = payload.map_err(|_| ResourceApiError::BadRequest {
        code: "invalid_request",
        message: "expected a bookmark batch".to_owned(),
    })?;
    let library_id = parse_uuid(&library_id, "library_id_invalid")?;
    let result = bookmarks
        .batch_create_nodes(user_id, library_id, &payload)
        .await?;
    Ok((StatusCode::CREATED, Json(result)))
}

async fn lookup_nodes_by_url(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<LookupNodesByUrlQuery>, QueryRejection>,
) -> Result<Json<LookupNodesByUrlResponse>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    let Query(query) = query.map_err(|_| ResourceApiError::BadRequest {
        code: "invalid_request",
        message: "invalid bookmark URL lookup query parameters".to_owned(),
    })?;
    let service = if query.include_vault.unwrap_or_default() {
        state.bookmarks.for_vault(vault_context(&headers)?)
    } else {
        state.bookmarks
    };
    Ok(Json(service.lookup_by_url(user_id, &query).await?))
}

async fn get_node(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(node_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<BookmarkNodeDetailView>, ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    bookmarks
        .node(user_id, parse_uuid(&node_id, "node_not_found")?)
        .await
        .map(Json)
        .map_err(ResourceApiError::from)
}

async fn update_node(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(node_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<UpdateNodeRequest>,
) -> Result<Json<BookmarkNodeView>, ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    bookmarks
        .update_node(user_id, parse_uuid(&node_id, "node_not_found")?, &payload)
        .await
        .map(Json)
        .map_err(ResourceApiError::from)
}

async fn update_node_meta(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(node_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Result<Json<UpdateNodeMetaRequest>, JsonRejection>,
) -> Result<Json<BookmarkNodeView>, ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    let node_id = Uuid::parse_str(&node_id).map_err(|_| BookmarkError::NodeNotFound)?;
    let Json(payload) = payload.map_err(|_| ResourceApiError::BadRequest {
        code: "invalid_request",
        message: "expected a bookmark metadata patch".to_owned(),
    })?;
    Ok(Json(
        bookmarks
            .update_node_meta(user_id, node_id, &payload)
            .await?,
    ))
}

async fn enrich_node(
    Path(node_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<EnrichNodeResponse>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    let node_id = Uuid::parse_str(&node_id).map_err(|_| BookmarkError::NodeNotFound)?;
    let request = if body.is_empty() {
        EnrichNodeRequest::default()
    } else {
        parse_json_body(Json::from_bytes(&body))?
    };
    Ok(Json(
        state
            .bookmarks
            .enrich_node(user_id, node_id, &request)
            .await?,
    ))
}

async fn issue_resource_grant(
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Result<Json<NativeResourceGrantRequest>, JsonRejection>,
) -> Result<Response, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    let Json(_request) = payload.map_err(invalid_json)?;
    let grant = state.resource_grants.issue(user_id)?;
    let mut response = Json(grant).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

async fn get_favicon_asset(
    Path(asset_id): Path<String>,
    State(state): State<AppState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Result<Response, ResourceApiError> {
    let mut tokens = url::form_urlencoded::parse(uri.query().unwrap_or_default().as_bytes())
        .filter(|(key, _)| key == "resource_token")
        .map(|(_, value)| value.into_owned());
    let resource_token = tokens.next();
    if tokens.next().is_some() {
        return Err(ResourceGrantError::TokenInvalid.into());
    }
    drop(tokens);

    let (user_id, asset_id) = match resource_token {
        Some(token) => {
            if headers.contains_key(AUTHORIZATION) {
                return Err(ResourceGrantError::TokenInvalid.into());
            }
            let asset_id =
                Uuid::parse_str(&asset_id).map_err(|_| ResourceGrantError::TokenInvalid)?;
            let user_id = state
                .resource_grants
                .verify_asset(&token, asset_id, method.as_str())?;
            (user_id, asset_id)
        }
        None => {
            let user_id = resolve_resource_user_id(&state, &headers).await?;
            let asset_id =
                Uuid::parse_str(&asset_id).map_err(|_| EnrichmentError::AssetNotFound)?;
            (user_id, asset_id)
        }
    };

    let asset = state.bookmarks.favicon_asset(user_id, asset_id).await?;
    let etag = format!("\"{}\"", asset.sha256);
    let not_modified = headers
        .get_all(header::IF_NONE_MATCH)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .any(|value| {
            if value.trim() == "*" {
                return true;
            }
            let mut quoted = false;
            value
                .split(|character| {
                    if character == '"' {
                        quoted = !quoted;
                    }
                    character == ',' && !quoted
                })
                .map(str::trim)
                .any(|tag| tag.strip_prefix("W/").unwrap_or(tag) == etag)
        });

    let mut response = if not_modified {
        StatusCode::NOT_MODIFIED.into_response()
    } else {
        asset.bytes.into_response()
    };
    let response_headers = response.headers_mut();
    response_headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::try_from(asset.content_type).map_err(|_| BookmarkError::DatabaseQuery {
            action: "read favicon content type",
        })?,
    );
    response_headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response_headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; sandbox"),
    );
    response_headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response_headers.insert(
        header::HeaderName::from_static("cross-origin-resource-policy"),
        HeaderValue::from_static("cross-origin"),
    );
    response_headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=86400, immutable"),
    );
    response_headers.append(
        header::VARY,
        HeaderValue::from_static("Authorization, X-Amagi-Oidc-Source"),
    );
    response_headers.insert(
        header::ETAG,
        HeaderValue::try_from(etag).map_err(|_| BookmarkError::DatabaseQuery {
            action: "read favicon digest",
        })?,
    );
    Ok(response)
}

async fn search(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<BookmarkSearchQuery>, QueryRejection>,
) -> Result<Json<BookmarkSearchResponse>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    let Query(query) = query.map_err(|_| ResourceApiError::BadRequest {
        code: "invalid_request",
        message: "invalid bookmark search query parameters".to_owned(),
    })?;
    let service = if query.include_vault.unwrap_or_default() {
        state.bookmarks.for_vault(vault_context(&headers)?)
    } else {
        state.bookmarks
    };
    Ok(Json(service.search(user_id, &query).await?))
}

async fn list_audit_events(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<AuditEventQuery>, QueryRejection>,
) -> Result<Json<Vec<AuditEventView>>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    let Query(query) = query.map_err(|_| ResourceApiError::BadRequest {
        code: "invalid_request",
        message: "invalid audit event query parameters".to_owned(),
    })?;
    Ok(Json(state.sync.list_audit_events(user_id, &query).await?))
}

async fn move_node(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(node_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<MoveNodeRequest>,
) -> Result<Json<BookmarkNodeView>, ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    bookmarks
        .move_node(user_id, parse_uuid(&node_id, "node_not_found")?, &payload)
        .await
        .map(Json)
        .map_err(ResourceApiError::from)
}

async fn delete_node(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(node_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Option<Json<DeleteNodeRequest>>,
) -> Result<Json<BookmarkNodeView>, ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    let request = payload.map(|Json(payload)| payload).unwrap_or_default();
    bookmarks
        .delete_node(user_id, parse_uuid(&node_id, "node_not_found")?, &request)
        .await
        .map(Json)
        .map_err(ResourceApiError::from)
}

async fn restore_node(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(node_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<BookmarkNodeView>, ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    let request = if body.is_empty() {
        RestoreNodeRequest::default()
    } else {
        parse_json_body(Json::from_bytes(&body))?
    };
    Ok(Json(
        bookmarks
            .restore_node(user_id, parse_uuid(&node_id, "node_not_found")?, &request)
            .await?,
    ))
}

async fn revision_feed(
    axum::Extension(kind): axum::Extension<LibraryKind>,
    Path(library_id): Path<String>,
    Query(query): Query<RevisionFeedQuery>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<RevisionFeedView>, ResourceApiError> {
    let (user_id, bookmarks) = library_operations(&state, &headers, kind).await?;
    bookmarks
        .revisions(
            user_id,
            parse_uuid(&library_id, "library_not_found")?,
            query.after_clock.unwrap_or_default(),
            query.limit.unwrap_or(100),
        )
        .await
        .map(Json)
        .map_err(ResourceApiError::from)
}

async fn list_spokes(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<SpokeDetailView>>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    Ok(Json(state.sync.list_spokes(user_id).await?))
}

async fn create_peer(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<amagi_sync::CreatePeerRequest>,
) -> Result<(StatusCode, Json<amagi_sync::SyncPeerView>), ResourceApiError> {
    let owner = resolve_resource_user_id(&state, &headers).await?;
    Ok((
        StatusCode::CREATED,
        Json(state.sync.create_peer(owner, request).await?),
    ))
}

async fn update_peer(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(command): Json<amagi_sync::UpdatePeerRequest>,
) -> Result<StatusCode, ResourceApiError> {
    let owner = resolve_resource_user_id(&state, &headers).await?;
    state.sync.update_peer(owner, id, command).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn list_sync_peers(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<SyncPeerWithSpokeView>>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    Ok(Json(state.sync.list_sync_peers(user_id).await?))
}

async fn list_conflicts(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<SyncConflictQuery>,
) -> Result<Json<Vec<SyncConflictView>>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    Ok(Json(state.sync.list_conflicts(user_id, &query).await?))
}

async fn list_sync_previews(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<SyncPreviewHistoryQuery>,
) -> Result<Json<Vec<SyncPreviewHistoryItemView>>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    Ok(Json(state.sync.list_sync_previews(user_id, &query).await?))
}

async fn resolve_conflict(
    Path(conflict_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Result<Json<ResolveSyncConflictRequest>, JsonRejection>,
) -> Result<Json<SyncConflictView>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    let Json(payload) = payload.map_err(|_| ResourceApiError::BadRequest {
        code: "invalid_conflict_resolution",
        message: "resolution must be keep_server, keep_local, duplicate_both, skip_or_exclude, or mark_resolved".to_owned(),
    })?;
    let conflict_id = Uuid::parse_str(&conflict_id).map_err(|_| SyncError::ConflictNotFound)?;
    Ok(Json(
        state
            .sync
            .resolve_conflict(user_id, conflict_id, &payload)
            .await?,
    ))
}

async fn list_sync_profiles(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<SyncProfileDetailView>>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    state
        .sync
        .list_profile_details(user_id)
        .await
        .map(Json)
        .map_err(ResourceApiError::from)
}

async fn create_sync_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Result<Json<serde_json::Value>, JsonRejection>,
) -> Result<(StatusCode, Json<SyncProfileDetailView>), ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    let payload: CreateSyncProfileRequest = sync_profile_json(payload)?;
    state
        .sync
        .create_profile(user_id, &payload)
        .await
        .map(|view| (StatusCode::CREATED, Json(view)))
        .map_err(ResourceApiError::from)
}

async fn update_sync_profile(
    Path(profile_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Result<Json<serde_json::Value>, JsonRejection>,
) -> Result<Json<SyncProfileDetailView>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    let payload: UpdateSyncProfileRequest = sync_profile_json(payload)?;
    state
        .sync
        .update_profile(
            user_id,
            parse_uuid(&profile_id, "profile_not_found")?,
            &payload,
        )
        .await
        .map(Json)
        .map_err(ResourceApiError::from)
}

async fn delete_sync_profile(
    Path(profile_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<DeleteSyncProfileResponse>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    Ok(Json(
        state
            .sync
            .delete_profile(user_id, parse_uuid(&profile_id, "profile_not_found")?)
            .await?,
    ))
}

async fn simulate_sync_profile(
    Path(profile_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Result<Json<SimulateSyncProfileRequest>, JsonRejection>,
) -> Result<Json<SimulateSyncProfileResponse>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    let profile_id = Uuid::parse_str(&profile_id).map_err(|_| SyncError::ProfileNotFound)?;
    let payload = parse_json_body(payload)?;
    state
        .sync
        .simulate_profile(user_id, profile_id, &payload)
        .await
        .map(Json)
        .map_err(ResourceApiError::from)
}

async fn create_sync_profile_target(
    Path(profile_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<CreateSyncProfileTargetRequest>,
) -> Result<(StatusCode, Json<SyncProfileDetailView>), ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    state
        .sync
        .create_profile_target(
            user_id,
            parse_uuid(&profile_id, "profile_not_found")?,
            &payload,
        )
        .await
        .map(|view| (StatusCode::CREATED, Json(view)))
        .map_err(ResourceApiError::from)
}

async fn delete_sync_profile_target(
    Path((profile_id, target_id)): Path<(String, String)>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<SyncProfileDetailView>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    state
        .sync
        .delete_profile_target(
            user_id,
            parse_uuid(&profile_id, "profile_not_found")?,
            parse_uuid(&target_id, "target_not_found")?,
        )
        .await
        .map(Json)
        .map_err(ResourceApiError::from)
}

async fn create_sync_profile_rule(
    Path(profile_id): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<CreateSyncProfileRuleRequest>,
) -> Result<(StatusCode, Json<SyncProfileDetailView>), ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    state
        .sync
        .create_profile_rule(
            user_id,
            parse_uuid(&profile_id, "profile_not_found")?,
            &payload,
        )
        .await
        .map(|view| (StatusCode::CREATED, Json(view)))
        .map_err(ResourceApiError::from)
}

async fn update_sync_profile_rule(
    Path((profile_id, rule_id)): Path<(String, String)>,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<UpdateSyncProfileRuleRequest>,
) -> Result<Json<SyncProfileDetailView>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    state
        .sync
        .update_profile_rule(
            user_id,
            parse_uuid(&profile_id, "profile_not_found")?,
            parse_uuid(&rule_id, "rule_not_found")?,
            &payload,
        )
        .await
        .map(Json)
        .map_err(ResourceApiError::from)
}

async fn delete_sync_profile_rule(
    Path((profile_id, rule_id)): Path<(String, String)>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<SyncProfileDetailView>, ResourceApiError> {
    let user_id = resolve_resource_user_id(&state, &headers).await?;
    state
        .sync
        .delete_profile_rule(
            user_id,
            parse_uuid(&profile_id, "profile_not_found")?,
            parse_uuid(&rule_id, "rule_not_found")?,
        )
        .await
        .map(Json)
        .map_err(ResourceApiError::from)
}

pub(super) fn vault_context(headers: &HeaderMap) -> Result<Uuid, ResourceApiError> {
    headers
        .get("x-amagi-vault-context")
        .and_then(|header| header.to_str().ok())
        .and_then(|value| Uuid::parse_str(value).ok())
        .filter(|id| !id.is_nil())
        .ok_or(ResourceApiError::BadRequest {
            code: "vault_context_required",
            message: "An X-Amagi-Vault-Context UUID is required".to_owned(),
        })
}
async fn library_operations(
    state: &AppState,
    headers: &HeaderMap,
    kind: LibraryKind,
) -> Result<(Uuid, amagi_bookmarks::BookmarkService), ResourceApiError> {
    let user_id =
        resolve_resource_user_id_with_source(state, headers, kind == LibraryKind::Vault).await?;
    let service = match kind {
        LibraryKind::Normal => state.bookmarks.clone(),
        LibraryKind::Vault => state.bookmarks.for_vault(vault_context(headers)?),
    };
    Ok((user_id, service))
}

async fn resolve_resource_user_id(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<Uuid, ResourceApiError> {
    resolve_resource_user_id_with_source(state, headers, false).await
}

pub(super) async fn resolve_vault_user_id(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<Uuid, ResourceApiError> {
    resolve_resource_user_id_with_source(state, headers, true).await
}

async fn resolve_resource_user_id_with_source(
    state: &AppState,
    headers: &HeaderMap,
    require_source: bool,
) -> Result<Uuid, ResourceApiError> {
    let authorization_header = headers
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .filter(|value| value.starts_with("Bearer "))
        .ok_or(ResourceApiError::Unauthenticated {
            message: "resource API requires Authorization: Bearer credentials".to_owned(),
        })?;

    let source = request_oidc_source(state, headers, require_source)?;

    #[cfg(test)]
    if let Some(override_result) = state.bearer_principal_override {
        return match override_result {
            crate::app::BearerPrincipalOverride::Bound { user_id } => Ok(user_id),
            crate::app::BearerPrincipalOverride::Unbound => {
                Err(ResourceApiError::Unauthenticated {
                    message: "bearer token is valid but no amagi account binding exists".to_owned(),
                })
            }
        };
    }

    let resolution = state
        .oidc_auth
        .authenticate_bearer_principal(&source, Some(authorization_header))
        .await
        .map_err(ResourceApiError::from)?;
    let principal = resolution
        .and_then(|resolution| resolution.principal)
        .ok_or(ResourceApiError::Unauthenticated {
            message: "bearer token is valid but no amagi account binding exists".to_owned(),
        })?;

    Uuid::parse_str(&principal.user_id).map_err(|_| ResourceApiError::Forbidden {
        message: "resolved principal has an invalid user id".to_owned(),
    })
}

fn request_oidc_source(
    state: &AppState,
    headers: &HeaderMap,
    require_source: bool,
) -> Result<String, ResourceApiError> {
    if let Some(source) = headers
        .get(SOURCE_HEADER)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return Ok(source.to_owned());
    }

    if !require_source && let Some(source) = &state.config.default_oidc_source {
        return Ok(source.clone());
    }
    let message = if require_source {
        "this API requires X-Amagi-Oidc-Source"
    } else {
        "resource API requires X-Amagi-Oidc-Source or default_oidc_source"
    };
    Err(ResourceApiError::BadRequest {
        code: "oidc_source_required",
        message: message.to_owned(),
    })
}

fn parse_json_body<T>(body: Result<Json<T>, JsonRejection>) -> Result<T, ResourceApiError> {
    body.map(|Json(value)| value).map_err(invalid_json)
}

fn sync_profile_json<T: DeserializeOwned>(
    body: Result<Json<serde_json::Value>, JsonRejection>,
) -> Result<T, ResourceApiError> {
    let value = parse_json_body(body)?;
    if value
        .get("scheduleIntervalMinutes")
        .is_some_and(|interval| {
            !interval.is_null()
                && interval
                    .as_i64()
                    .and_then(|minutes| i32::try_from(minutes).ok())
                    .is_none()
        })
    {
        return Err(ResourceApiError::BadRequest {
            code: "invalid_schedule_interval",
            message: "scheduleIntervalMinutes must be an integer between 5 and 1440".to_owned(),
        });
    }
    if value.get("mode").is_some_and(|mode| !mode.is_string()) {
        return Err(ResourceApiError::BadRequest {
            code: "invalid_profile_mode",
            message: "mode must be manual or scheduled".to_owned(),
        });
    }
    serde_json::from_value(value).map_err(|_| ResourceApiError::BadRequest {
        code: "invalid_request",
        message: "invalid sync profile request".to_owned(),
    })
}

fn invalid_json(rejection: JsonRejection) -> ResourceApiError {
    ResourceApiError::BadRequest {
        code: "invalid_request",
        message: rejection.body_text(),
    }
}

pub(super) fn parse_uuid(
    value: &str,
    not_found_code: &'static str,
) -> Result<Uuid, ResourceApiError> {
    Uuid::parse_str(value).map_err(|_| ResourceApiError::BadRequest {
        code: not_found_code,
        message: "path id must be a UUID".to_owned(),
    })
}

#[derive(Debug)]
pub(super) enum ResourceApiError {
    Bookmark(BookmarkError),
    Enrichment(EnrichmentError),
    Sync(SyncError),
    Auth(AuthError),
    VaultAuth(VaultAuthError),
    ResourceGrant(ResourceGrantError),
    Unauthenticated { message: String },
    Forbidden { message: String },
    ForbiddenWithCode { code: &'static str, message: String },
    NotFound { code: &'static str, message: String },
    BadRequest { code: &'static str, message: String },
}

#[derive(Debug, Serialize, rovo::schemars::JsonSchema)]
pub(super) struct ApiErrorResponse {
    code: &'static str,
    message: String,
    source: Option<String>,
}

impl From<BookmarkError> for ResourceApiError {
    fn from(value: BookmarkError) -> Self {
        Self::Bookmark(value)
    }
}

impl From<ExternalImportError> for ResourceApiError {
    fn from(value: ExternalImportError) -> Self {
        match value {
            ExternalImportError::Bookmark { source } => Self::from(source),
            ExternalImportError::ParseFailed => Self::BadRequest {
                code: "external_import_parse_failed",
                message: value.to_string(),
            },
        }
    }
}

impl From<EnrichmentError> for ResourceApiError {
    fn from(value: EnrichmentError) -> Self {
        Self::Enrichment(value)
    }
}

impl From<SyncError> for ResourceApiError {
    fn from(value: SyncError) -> Self {
        Self::Sync(value)
    }
}

impl From<AuthError> for ResourceApiError {
    fn from(value: AuthError) -> Self {
        Self::Auth(value)
    }
}

impl From<VaultAuthError> for ResourceApiError {
    fn from(value: VaultAuthError) -> Self {
        Self::VaultAuth(value)
    }
}

impl From<ResourceGrantError> for ResourceApiError {
    fn from(value: ResourceGrantError) -> Self {
        Self::ResourceGrant(value)
    }
}

impl IntoResponse for ResourceApiError {
    fn into_response(self) -> Response {
        let (status, code, message, source) = match self {
            Self::Bookmark(error) => (
                StatusCode::from_u16(error.http_status_code()).expect("status code is valid"),
                error.code(),
                error.to_string(),
                None,
            ),
            Self::Enrichment(error) => (
                StatusCode::from_u16(error.http_status_code()).expect("status code is valid"),
                error.code(),
                error.to_string(),
                None,
            ),
            Self::VaultAuth(error) => (
                StatusCode::from_u16(error.http_status_code()).expect("status code is valid"),
                error.code(),
                error.to_string(),
                None,
            ),
            Self::ResourceGrant(error) => (
                StatusCode::from_u16(error.http_status_code()).expect("status code is valid"),
                error.code(),
                error.to_string(),
                None,
            ),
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
            Self::ForbiddenWithCode { code, message } => {
                (StatusCode::FORBIDDEN, code, message, None)
            }
            Self::NotFound { code, message } => (StatusCode::NOT_FOUND, code, message, None),
            Self::BadRequest { code, message } => (StatusCode::BAD_REQUEST, code, message, None),
        };

        (
            status,
            Json(ApiErrorResponse {
                code,
                message,
                source,
            }),
        )
            .into_response()
    }
}

async fn decode_bookmarks(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<amagi_bookmarks::DecodeBookmarksRequest>,
) -> Result<Json<amagi_bookmarks::DecodedBookmarkTree>, ResourceApiError> {
    resolve_resource_user_id(&state, &headers).await?;
    tokio::task::spawn_blocking(move || request.decode())
        .await
        .map_err(|_| ResourceApiError::BadRequest {
            code: "bookmark_decode_failed",
            message: "Failed to decode bookmarks".into(),
        })?
        .map(Json)
        .map_err(Into::into)
}
