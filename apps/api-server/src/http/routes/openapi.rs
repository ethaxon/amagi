use amagi_bookmarks::{
    BookmarkNodeDetailView, BookmarkNodeView, CreateLibraryRequest, CreateNodeRequest,
    DeleteNodeRequest, LibraryTreeView, LibraryView, MoveNodeRequest, RestoreNodeRequest,
    UpdateNodeRequest,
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

use crate::app::AppState;

const SOURCE_HEADER: &str = "X-Amagi-Oidc-Source";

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
    for path_item in paths.values_mut().filter_map(Value::as_object_mut) {
        for method in ["get", "post", "patch", "delete"] {
            let Some(operation) = path_item.get_mut(method).and_then(Value::as_object_mut) else {
                continue;
            };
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
        ] {
            assert!(paths.contains_key(path), "{path} is documented");
        }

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
        assert_required_path_parameter(library_tree_get, "libraryId");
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
