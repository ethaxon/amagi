use amagi_bookmarks::{
    BookmarkNodeDetailView, BookmarkNodeView, BookmarkTransferMode, CreateLibraryRequest,
    CreateNodeRequest, DeleteNodeRequest, HtmlExportRequest, HtmlExportSummaryView, HtmlExportView,
    HtmlImportApplyRequest, HtmlImportApplyView, HtmlImportPreviewRequest, HtmlImportPreviewView,
    HtmlImportSummaryView, LibraryTreeView, LibraryView, MoveNodeRequest, RestoreNodeRequest,
    UpdateNodeRequest,
};
use amagi_sync::{
    CursorAckRequest, CursorAckResponse, FeedResponse, RegisterClientRequest,
    RegisterClientResponse, SyncApplyRequest, SyncApplyResponse, SyncPreviewRequest,
    SyncPreviewResponse, SyncSessionStartRequest, SyncSessionStartResponse,
};
use axum::{Json, Router, response::Html, routing::get};
use rovo::{
    Router as RovoRouter,
    extract::Path,
    response::{IntoResponse, Response},
    routing::{get as rovo_get, post as rovo_post},
    rovo,
};
use serde_json::{Value, json};

use crate::{app::AppState, http::routes::client::ClientMetaResponse};

const SOURCE_HEADER: &str = "X-Amagi-Oidc-Source";
const PUBLIC_CLIENT_META_PATH: &str = "/api/client/meta";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/docs/api.json", get(openapi_json))
        .route("/docs/api", get(openapi_html))
}

pub fn generate_openapi_json() -> Value {
    let mut api = rovo::aide::openapi::OpenApi::default();
    api.info.title = "Amagi Dashboard API".to_owned();
    api.info.version = env!("CARGO_PKG_VERSION").to_owned();

    let _router = documented_routes().finish_api(&mut api);
    let mut value = serde_json::to_value(api).expect("Rovo OpenAPI document serializes");
    apply_dashboard_contract(&mut value);
    value
}

async fn openapi_json() -> Json<Value> {
    Json(generate_openapi_json())
}

async fn openapi_html() -> Html<&'static str> {
    Html(
        r#"<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Amagi Dashboard API</title>
</head>
<body>
  <redoc spec-url="/docs/api.json"></redoc>
  <script src="https://cdn.redoc.ly/redoc/latest/bundles/redoc.standalone.js"></script>
</body>
</html>"#,
    )
}

fn documented_routes() -> RovoRouter {
    RovoRouter::new()
        .route(PUBLIC_CLIENT_META_PATH, rovo_get(public_client_meta))
        .route(
            "/api/v1/dashboard/libraries",
            rovo_get(list_libraries).post(create_library),
        )
        .route(
            "/api/v1/dashboard/libraries/{libraryId}/tree",
            rovo_get(library_tree),
        )
        .route(
            "/api/v1/dashboard/libraries/{libraryId}/nodes",
            rovo_post(create_node),
        )
        .route(
            "/api/v1/dashboard/nodes/{nodeId}",
            rovo_get(get_node).patch(update_node),
        )
        .route(
            "/api/v1/dashboard/nodes/{nodeId}/move",
            rovo_post(move_node),
        )
        .route(
            "/api/v1/dashboard/nodes/{nodeId}/delete",
            rovo_post(delete_node),
        )
        .route(
            "/api/v1/dashboard/nodes/{nodeId}/restore",
            rovo_post(restore_node),
        )
        .route(
            "/api/v1/dashboard/libraries/{libraryId}/imports/html/preview",
            rovo_post(html_import_preview),
        )
        .route(
            "/api/v1/dashboard/libraries/{libraryId}/imports/html/apply",
            rovo_post(html_import_apply),
        )
        .route(
            "/api/v1/dashboard/libraries/{libraryId}/exports/html",
            rovo_post(html_export),
        )
        .route(
            "/api/v1/sync/clients/register",
            rovo_post(sync_register_client),
        )
        .route("/api/v1/sync/session/start", rovo_post(sync_start_session))
        .route("/api/v1/sync/feed", rovo_get(sync_feed))
        .route("/api/v1/sync/preview", rovo_post(sync_preview))
        .route("/api/v1/sync/apply", rovo_post(sync_apply))
        .route("/api/v1/sync/cursors/ack", rovo_post(sync_ack_cursor))
}

fn apply_dashboard_contract(value: &mut Value) {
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
        .entry("DashboardErrorResponse")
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
    for (path, path_item) in paths.iter_mut() {
        let is_public = path == PUBLIC_CLIENT_META_PATH;
        let Some(path_item) = path_item.as_object_mut() else {
            continue;
        };
        for method in ["get", "post", "patch", "delete"] {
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
            if !parameters
                .iter()
                .any(|parameter| parameter.get("name") == Some(&json!(SOURCE_HEADER)))
            {
                parameters.push(json!({
                    "name": SOURCE_HEADER,
                    "in": "header",
                    "required": false,
                    "schema": { "type": "string" },
                    "description": "OIDC source key when the server has no default OIDC source."
                }));
            }
            operation
                .entry("responses")
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .expect("operation responses is an object")
                .entry("default")
                .or_insert_with(|| {
                    json!({
                        "description": "Dashboard API error",
                        "content": {
                            "application/json": {
                                "schema": { "$ref": "#/components/schemas/DashboardErrorResponse" }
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

/// List dashboard bookmark libraries.
///
/// # Responses
///
/// 200: Json<Vec<LibraryView>> - Libraries visible to the dashboard
/// principal. default: Json<DashboardErrorResponse> - Dashboard API error.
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
/// default: Json<DashboardErrorResponse> - Dashboard API error.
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
/// libraryId: Dashboard bookmark library id.
///
/// # Responses
///
/// 200: Json<LibraryTreeView> - Library and all current node rows.
/// default: Json<DashboardErrorResponse> - Dashboard API error.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn library_tree(Path(libraryId): Path<String>) -> Json<LibraryTreeView> {
    let _ = libraryId;
    Json(empty_tree())
}

/// Create a folder, bookmark, or separator node in a normal library.
///
/// # Path Parameters
///
/// libraryId: Dashboard bookmark library id.
///
/// # Responses
///
/// 201: Json<BookmarkNodeView> - Created node.
/// default: Json<DashboardErrorResponse> - Dashboard API error.
///
/// # Metadata
///
/// @tag bookmarks
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn create_node(
    Path(libraryId): Path<String>,
    Json(_payload): Json<CreateNodeRequest>,
) -> Response {
    let _ = libraryId;
    (axum::http::StatusCode::CREATED, Json(empty_node())).into_response()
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
/// default: Json<DashboardErrorResponse> - Dashboard API error.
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
/// default: Json<DashboardErrorResponse> - Dashboard API error.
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

/// Move a node to another folder and sort position.
///
/// # Path Parameters
///
/// nodeId: Bookmark node id.
///
/// # Responses
///
/// 200: Json<BookmarkNodeView> - Moved node.
/// default: Json<DashboardErrorResponse> - Dashboard API error.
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
/// default: Json<DashboardErrorResponse> - Dashboard API error.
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

/// Restore a logically deleted node.
///
/// # Path Parameters
///
/// nodeId: Bookmark node id.
///
/// # Responses
///
/// 200: Json<BookmarkNodeView> - Restored node.
/// default: Json<DashboardErrorResponse> - Dashboard API error.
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

/// Preview a Netscape bookmark HTML import without mutating bookmarks.
///
/// # Path Parameters
///
/// libraryId: Dashboard bookmark library id.
///
/// # Responses
///
/// 200: Json<HtmlImportPreviewView> - Import preview summary and token.
/// default: Json<DashboardErrorResponse> - Dashboard API error.
///
/// # Metadata
///
/// @tag bookmark-transfer
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn html_import_preview(
    Path(libraryId): Path<String>,
    Json(_payload): Json<HtmlImportPreviewRequest>,
) -> Json<HtmlImportPreviewView> {
    let _ = libraryId;
    Json(empty_html_import_preview())
}

/// Apply a previously generated HTML import preview.
///
/// # Path Parameters
///
/// libraryId: Dashboard bookmark library id.
///
/// # Responses
///
/// 200: Json<HtmlImportApplyView> - Updated tree and apply summary.
/// default: Json<DashboardErrorResponse> - Dashboard API error.
///
/// # Metadata
///
/// @tag bookmark-transfer
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn html_import_apply(
    Path(libraryId): Path<String>,
    Json(_payload): Json<HtmlImportApplyRequest>,
) -> Json<HtmlImportApplyView> {
    let _ = libraryId;
    Json(HtmlImportApplyView {
        library: empty_library(),
        nodes: vec![empty_node()],
        summary: HtmlImportSummaryView::default(),
    })
}

/// Export a bookmark subtree as Netscape bookmark HTML.
///
/// # Path Parameters
///
/// libraryId: Dashboard bookmark library id.
///
/// # Responses
///
/// 200: Json<HtmlExportView> - Downloadable HTML content and summary.
/// default: Json<DashboardErrorResponse> - Dashboard API error.
///
/// # Metadata
///
/// @tag bookmark-transfer
/// @security bearerAuth
#[rovo]
#[allow(non_snake_case)]
async fn html_export(
    Path(libraryId): Path<String>,
    Json(_payload): Json<HtmlExportRequest>,
) -> Json<HtmlExportView> {
    let _ = libraryId;
    Json(HtmlExportView {
        filename: "amagi-bookmarks.html".to_owned(),
        content_type: "text/html; charset=utf-8".to_owned(),
        html: String::new(),
        summary: HtmlExportSummaryView::default(),
    })
}

/// Register a browser sync client and its device.
///
/// # Responses
///
/// 201: Json<RegisterClientResponse> - Registered client metadata.
/// default: Json<DashboardErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn sync_register_client(Json(_payload): Json<RegisterClientRequest>) -> Response {
    (
        axum::http::StatusCode::CREATED,
        Json(empty_register_client()),
    )
        .into_response()
}

/// Start a browser sync session.
///
/// # Responses
///
/// 200: Json<SyncSessionStartResponse> - Selected sync profile and cursors.
/// default: Json<DashboardErrorResponse> - API error.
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

/// Read server operations after a browser cursor.
///
/// # Responses
///
/// 200: Json<FeedResponse> - Server operations to apply locally.
/// default: Json<DashboardErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn sync_feed() -> Json<FeedResponse> {
    Json(FeedResponse {
        browser_client_id: String::new(),
        library_id: String::new(),
        from_clock: 0,
        to_clock: 0,
        current_clock: 0,
        server_ops: Vec::new(),
        next_cursor: None,
    })
}

/// Preview browser-local sync mutations.
///
/// # Responses
///
/// 200: Json<SyncPreviewResponse> - Previewed server/local operations.
/// default: Json<DashboardErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn sync_preview(Json(_payload): Json<SyncPreviewRequest>) -> Json<SyncPreviewResponse> {
    Json(SyncPreviewResponse {
        preview_id: String::new(),
        expires_at: String::new(),
        summary: amagi_sync::PreviewSummaryView {
            server_to_local: 0,
            local_to_server_accepted: 0,
            conflicts: 0,
        },
        server_ops: Vec::new(),
        accepted_local_mutations: Vec::new(),
        conflicts: Vec::new(),
    })
}

/// Apply a confirmed sync preview.
///
/// # Responses
///
/// 200: Json<SyncApplyResponse> - Apply result and local follow-up ops.
/// default: Json<DashboardErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn sync_apply(Json(_payload): Json<SyncApplyRequest>) -> Json<SyncApplyResponse> {
    Json(SyncApplyResponse {
        applied: false,
        new_clock: 0,
        server_ops_to_apply_locally: Vec::new(),
        created_mappings: Vec::new(),
        conflicts: Vec::new(),
    })
}

/// Acknowledge applied browser sync cursor progress.
///
/// # Responses
///
/// 200: Json<CursorAckResponse> - Stored cursor summary.
/// default: Json<DashboardErrorResponse> - API error.
///
/// # Metadata
///
/// @tag sync
/// @security bearerAuth
#[rovo]
async fn sync_ack_cursor(Json(_payload): Json<CursorAckRequest>) -> Json<CursorAckResponse> {
    Json(CursorAckResponse {
        cursor: amagi_sync::CursorSummaryView {
            browser_client_id: String::new(),
            library_id: String::new(),
            last_applied_clock: 0,
            last_ack_rev_id: None,
            last_sync_at: None,
        },
    })
}

fn empty_library() -> LibraryView {
    LibraryView {
        id: String::new(),
        kind: "normal".to_owned(),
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

fn empty_html_import_preview() -> HtmlImportPreviewView {
    HtmlImportPreviewView {
        preview_id: String::new(),
        library_id: String::new(),
        target_parent_id: String::new(),
        mode: BookmarkTransferMode::MergeImport,
        expires_at: String::new(),
        summary: HtmlImportSummaryView::default(),
    }
}

fn empty_register_client() -> RegisterClientResponse {
    RegisterClientResponse {
        device: amagi_sync::DeviceView {
            id: String::new(),
            device_name: String::new(),
            device_type: String::new(),
            platform: String::new(),
            trust_level: String::new(),
            last_seen_at: None,
        },
        browser_client: amagi_sync::BrowserClientView {
            id: String::new(),
            device_id: String::new(),
            browser_family: String::new(),
            browser_profile_name: None,
            extension_instance_id: String::new(),
            capabilities: json!({}),
            last_seen_at: None,
        },
        default_profile: empty_sync_profile(),
        cursor_summaries: Vec::new(),
    }
}

fn empty_sync_session() -> SyncSessionStartResponse {
    SyncSessionStartResponse {
        browser_client: empty_register_client().browser_client,
        selected_profile: empty_sync_profile(),
        available_profiles: vec![empty_sync_profile()],
        libraries: Vec::new(),
        cursors: Vec::new(),
        server_time: String::new(),
    }
}

fn empty_sync_profile() -> amagi_sync::SyncProfileView {
    amagi_sync::SyncProfileView {
        id: String::new(),
        name: String::new(),
        mode: "manual".to_owned(),
        default_direction: "bidirectional".to_owned(),
        conflict_policy: "preview".to_owned(),
        enabled: true,
        rules: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn openapi_includes_dashboard_bookmark_paths_and_auth_contract() {
        let spec = generate_openapi_json();
        let paths = spec["paths"].as_object().expect("paths object");
        for path in [
            "/api/v1/dashboard/libraries",
            "/api/v1/dashboard/libraries/{libraryId}/tree",
            "/api/v1/dashboard/libraries/{libraryId}/nodes",
            "/api/v1/dashboard/nodes/{nodeId}",
            "/api/v1/dashboard/libraries/{libraryId}/imports/html/preview",
            "/api/v1/dashboard/libraries/{libraryId}/imports/html/apply",
            "/api/v1/dashboard/libraries/{libraryId}/exports/html",
            "/api/v1/sync/clients/register",
            "/api/v1/sync/session/start",
            "/api/v1/sync/feed",
            "/api/v1/sync/preview",
            "/api/v1/sync/apply",
            "/api/v1/sync/cursors/ack",
        ] {
            assert!(paths.contains_key(path), "{path} is documented");
        }

        assert!(
            paths.contains_key(PUBLIC_CLIENT_META_PATH),
            "{PUBLIC_CLIENT_META_PATH} is documented"
        );
        let client_meta_get = &spec["paths"][PUBLIC_CLIENT_META_PATH]["get"];
        assert_eq!(
            client_meta_get["security"],
            json!([]),
            "/api/client/meta must not require bearer authentication"
        );
        assert!(
            client_meta_get["parameters"]
                .as_array()
                .map(|parameters| {
                    parameters
                        .iter()
                        .all(|parameter| parameter["name"] != SOURCE_HEADER)
                })
                .unwrap_or(true),
            "/api/client/meta must not carry the X-Amagi-Oidc-Source header"
        );

        assert_eq!(
            spec["components"]["securitySchemes"]["bearerAuth"]["scheme"],
            "bearer"
        );
        let node_get = &spec["paths"]["/api/v1/dashboard/nodes/{nodeId}"]["get"];
        assert_eq!(node_get["security"][0]["bearerAuth"], json!([]));
        assert!(
            node_get["parameters"]
                .as_array()
                .expect("parameters array")
                .iter()
                .any(|parameter| parameter["name"] == SOURCE_HEADER)
        );
        let library_tree_get =
            &spec["paths"]["/api/v1/dashboard/libraries/{libraryId}/tree"]["get"];
        let html_preview_post =
            &spec["paths"]["/api/v1/dashboard/libraries/{libraryId}/imports/html/preview"]["post"];
        assert_required_path_parameter(library_tree_get, "libraryId");
        assert_required_path_parameter(html_preview_post, "libraryId");
        assert_required_path_parameter(node_get, "nodeId");
        for operation in bookmark_crud_operations(&spec) {
            assert_default_error_response(operation);
        }
        assert!(spec["components"]["schemas"]["DashboardErrorResponse"].is_object());
        let schemas = spec["components"]["schemas"]
            .as_object()
            .expect("schemas object");
        assert!(
            schemas.keys().all(|name| !name.starts_with("OpenApi")),
            "OpenAPI must not expose shadow OpenApi* schemas"
        );
        let create_node_schema = schemas
            .values()
            .find(|schema| {
                schema["properties"]["nodeType"].is_object()
                    && schema["properties"]["parentId"].is_object()
                    && schema["properties"]["sortKey"].is_object()
                    && schema["properties"]["id"].is_null()
            })
            .expect("CreateNodeRequest schema is generated from real DTO");
        let required = create_node_schema["required"]
            .as_array()
            .expect("required fields array");
        assert!(required.contains(&json!("nodeType")));
        assert!(required.contains(&json!("title")));
        assert!(
            !required.contains(&json!("parentId")),
            "CreateNodeRequest.parent_id remains optional in the generated schema"
        );
        let node_type_schema =
            resolve_property_schema(&spec, &create_node_schema["properties"]["nodeType"]);
        assert_eq!(
            node_type_schema["enum"],
            json!(["folder", "bookmark", "separator"])
        );
        let html_preview_schema = schemas
            .values()
            .find(|schema| {
                schema["properties"]["targetParentId"].is_object()
                    && schema["properties"]["html"].is_object()
                    && schema["properties"]["mode"].is_object()
            })
            .expect("HtmlImportPreviewRequest schema is generated from real DTO");
        assert!(
            html_preview_schema["required"]
                .as_array()
                .expect("required fields")
                .contains(&json!("html"))
        );
        let sync_apply_schema = schemas
            .values()
            .find(|schema| {
                schema["properties"]["previewId"].is_object()
                    && schema["properties"]["confirm"].is_object()
                    && schema["properties"]["newClock"].is_null()
            })
            .expect("SyncApplyRequest schema is generated from real DTO");
        assert!(
            sync_apply_schema["required"]
                .as_array()
                .expect("required fields")
                .contains(&json!("confirm"))
        );
    }

    fn bookmark_crud_operations(spec: &Value) -> Vec<&Value> {
        vec![
            &spec["paths"]["/api/v1/dashboard/libraries"]["get"],
            &spec["paths"]["/api/v1/dashboard/libraries"]["post"],
            &spec["paths"]["/api/v1/dashboard/libraries/{libraryId}/tree"]["get"],
            &spec["paths"]["/api/v1/dashboard/libraries/{libraryId}/nodes"]["post"],
            &spec["paths"]["/api/v1/dashboard/nodes/{nodeId}"]["get"],
            &spec["paths"]["/api/v1/dashboard/nodes/{nodeId}"]["patch"],
            &spec["paths"]["/api/v1/dashboard/nodes/{nodeId}/move"]["post"],
            &spec["paths"]["/api/v1/dashboard/nodes/{nodeId}/delete"]["post"],
            &spec["paths"]["/api/v1/dashboard/nodes/{nodeId}/restore"]["post"],
            &spec["paths"]["/api/v1/dashboard/libraries/{libraryId}/imports/html/preview"]["post"],
            &spec["paths"]["/api/v1/dashboard/libraries/{libraryId}/imports/html/apply"]["post"],
            &spec["paths"]["/api/v1/dashboard/libraries/{libraryId}/exports/html"]["post"],
            &spec["paths"]["/api/v1/sync/clients/register"]["post"],
            &spec["paths"]["/api/v1/sync/session/start"]["post"],
            &spec["paths"]["/api/v1/sync/feed"]["get"],
            &spec["paths"]["/api/v1/sync/preview"]["post"],
            &spec["paths"]["/api/v1/sync/apply"]["post"],
            &spec["paths"]["/api/v1/sync/cursors/ack"]["post"],
        ]
    }

    fn assert_required_path_parameter(operation: &Value, name: &str) {
        let parameter = operation["parameters"]
            .as_array()
            .expect("parameters array")
            .iter()
            .find(|parameter| parameter["name"] == name && parameter["in"] == "path")
            .unwrap_or_else(|| panic!("{name} path parameter exists"));
        assert_eq!(parameter["required"], true);
    }

    fn assert_default_error_response(operation: &Value) {
        assert_eq!(
            operation["responses"]["default"]["content"]["application/json"]["schema"]["$ref"],
            "#/components/schemas/DashboardErrorResponse"
        );
    }

    fn resolve_property_schema<'a>(spec: &'a Value, schema: &'a Value) -> &'a Value {
        let Some(reference) = schema.get("$ref").and_then(Value::as_str) else {
            return schema;
        };
        let name = reference
            .strip_prefix("#/components/schemas/")
            .expect("local schema ref");
        &spec["components"]["schemas"][name]
    }
}
