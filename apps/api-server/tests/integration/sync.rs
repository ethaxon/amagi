use amagi_bookmarks::{CreateLibraryRequest, LibraryKind};
use amagi_config::ApiServerConfig;
use amagi_db::{CurrentUserId, entities::users, set_current_user_id};
use amagi_sync::{RegisterPeerRequest, SpokeRegistrationRequest, SyncPeerRegistrationRequest};
use amagi_test_utils::postgres::start_amagi_postgres;
use axum::{
    body::{Body, to_bytes},
    http::Request,
};
use sea_orm::{ActiveModelTrait, Set, TransactionTrait};
use serde_json::{Value, json};
use tower::ServiceExt;

use crate::app::AppState;
use crate::app::{BearerPrincipalOverride, build_app, build_state};
use axum::http::StatusCode;
use axum::response::Response;
use uuid::Uuid;

#[tokio::test]
async fn registration_and_reconciliation_routes_require_bearer_credentials() {
    let app = build_app(build_state(sample_config(None)).await.unwrap());
    for (method, path, body) in [
        (
            "POST",
            "peers/register",
            json!({"spoke":{"installationId":"00000000-0000-0000-0000-000000000001","spokeId":null,"spokeName":"My Mac"},"peer":{"hostProfileName":"Default","localStoreKey": "browser-bookmarks","capabilities":{}}}),
        ),
        ("GET", "bindings?peerId=b", json!(null)),
        (
            "PUT",
            "bindings",
            json!({"peerId":"b","libraryId":"l","localAnchorExternalId":"bar","localAnchorTitle":"Toolbar"}),
        ),
        ("DELETE", "bindings/b", json!(null)),
        (
            "POST",
            "preview",
            json!({"bindingId":"b","localSnapshotComplete":true,"localAnchorExternalId":"bar","localNodes":[]}),
        ),
        ("GET", "plans/p", json!(null)),
        (
            "POST",
            "plans/p/resolve",
            json!({"itemResolutions":[],"wrapperDecision":null,"bulkAction":null}),
        ),
        ("POST", "plans/p/apply", json!({"confirm":true})),
        (
            "POST",
            "plans/p/ack",
            json!({"appliedClock":42,"localCreatedMappings":[],"finalLocalNodes":[]}),
        ),
    ] {
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(format!("/api/v1/sync/{path}"))
                    .header("content-type", "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            response.status(),
            StatusCode::UNAUTHORIZED,
            "{method} {path}"
        );
        assert_eq!(response_json(response).await["code"], "unauthenticated");
    }
}

#[tokio::test]
async fn sync_routes_return_unauthorized_when_bearer_has_no_binding() {
    let mut state = build_state(sample_config(None)).await.unwrap();
    state.bearer_principal_override = Some(BearerPrincipalOverride::Unbound);
    let app = build_app(state);

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/sync/session/start")
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"peerId":"00000000-0000-0000-0000-000000000000","preferredProfileId":null}"#,
                ))
                .expect("request builds"),
        )
        .await
        .expect("router responds");

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let payload = response_json(response).await;
    assert_eq!(payload["code"], "unauthenticated");
}

#[tokio::test]
async fn sync_routes_hide_foreign_peer_ids() {
    let postgres = start_amagi_postgres().await;
    let user_a = Uuid::now_v7();
    let user_b = Uuid::now_v7();
    let mut state = build_state(sample_config(Some(postgres.database_url())))
        .await
        .unwrap();
    insert_user(&state, user_a).await;
    insert_user(&state, user_b).await;

    let registered = state
        .sync
        .register_peer(
            user_a,
            &RegisterPeerRequest {
                spoke: SpokeRegistrationRequest {
                    installation_id: uuid::Uuid::from_u128(1),
                    spoke_id: None,
                    spoke_name: "Mac".to_owned(),
                    spoke_type: "desktop".to_owned(),
                    platform: "macos".to_owned(),
                },
                peer: SyncPeerRegistrationRequest {
                    existing_peer_id: None,
                    local_store_key: "browser-bookmarks".into(),
                    browser_family: "chrome".to_owned(),
                    host_profile_name: Some("Default".to_owned()),
                    capabilities: json!({ "can_read_bookmarks": true }),
                },
            },
        )
        .await
        .expect("registration succeeds");

    state.bearer_principal_override = Some(BearerPrincipalOverride::Bound { user_id: user_b });
    let app = build_app(state);

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/sync/session/start")
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "peerId": registered.peer.id,
                        "preferredProfileId": null,
                    }))
                    .expect("request serializes"),
                ))
                .expect("request builds"),
        )
        .await
        .expect("router responds");

    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let payload = response_json(response).await;
    assert_eq!(payload["code"], "peer_not_found");
}

#[tokio::test]
async fn sync_routes_support_reconciliation_and_mapping_rebuild() {
    let postgres = start_amagi_postgres().await;
    let user_id = Uuid::now_v7();
    let mut state = build_state(sample_config(Some(postgres.database_url())))
        .await
        .unwrap();
    insert_user(&state, user_id).await;
    state.bearer_principal_override = Some(BearerPrincipalOverride::Bound { user_id });

    let library = state
        .bookmarks
        .create_library(
            user_id,
            &CreateLibraryRequest {
                name: "Default".to_owned(),
                kind: LibraryKind::Normal,
            },
        )
        .await
        .expect("library creates");
    let library_id = library.library.id.clone();
    let root_id = library.nodes[0].id.clone();

    let app = build_app(state);
    let call = async |method: &str, path: &str, body: Value, status| {
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .header("authorization", "Bearer test-token")
                    .header("user-agent", "Mozilla/5.0 (Android) Firefox/124")
                    .header("x-amagi-oidc-source", "primary")
                    .header("content-type", "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), status, "{method} {path}");
        response_json(response).await
    };

    let registered = call(
        "POST",
        "/api/v1/sync/peers/register",
        json!({
            "spoke": {"installationId": "00000000-0000-0000-0000-000000000001"},
            "peer": {
                "hostProfileName": "Default",
                "localStoreKey": "browser-bookmarks",
                "capabilities": {"canReadBookmarks": true, "canWriteBookmarks": true}
            }
        }),
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(
        registered["spoke"]["spokeName"],
        "Android · Firefox · Extension"
    );
    assert_eq!(registered["spoke"]["spokeType"], "mobile");
    assert_eq!(registered["peer"]["browserFamily"], "firefox");
    let browser_id = registered["peer"]["id"].as_str().unwrap();
    let session = call(
        "POST",
        "/api/v1/sync/session/start",
        json!({
            "peerId": browser_id,
        }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(session["libraries"][0]["id"], library_id);

    let binding = call(
        "PUT",
        "/api/v1/sync/bindings",
        json!({
            "peerId": browser_id,
            "libraryId": library_id,
            "remoteSubtreeRootId": root_id,
            "localAnchorExternalId": "bar",
            "localAnchorTitle": "Toolbar",
        }),
        StatusCode::OK,
    )
    .await;
    let bindings = call(
        "GET",
        &format!("/api/v1/sync/bindings?peerId={browser_id}"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(bindings["bindings"][0], binding);

    let nodes = json!([{
        "clientExternalId": "local-1",
        "parentClientExternalId": "bar",
        "nodeType": "bookmark",
        "title": "Example",
        "url": "https://example.com",
        "index": 0
    }]);
    let mut observation = json!({
        "writePolicy": {"target":"example.target","preferences":{"protect":true},"folderRoles":{}},
        "bindingId": binding["id"],
        "localAnchorExternalId": "bar",
        "localNodes": nodes,
        "localSnapshotComplete": true,
    });
    let mut invalid_role = observation.clone();
    invalid_role["writePolicy"]["folderRoles"] = json!({"local-1": "protected"});
    call(
        "POST",
        "/api/v1/sync/preview",
        invalid_role,
        StatusCode::BAD_REQUEST,
    )
    .await;
    let inspection = call(
        "POST",
        "/api/v1/sync/preview/summary",
        observation.clone(),
        StatusCode::OK,
    )
    .await;
    assert_eq!(
        inspection,
        json!({"plannedChanges": 1, "openConflicts": 0, "planId": null})
    );
    let prepared = call(
        "POST",
        "/api/v1/sync/preview/summary?prepareIfReady=true",
        observation.clone(),
        StatusCode::OK,
    )
    .await;
    assert_eq!(prepared["plannedChanges"], inspection["plannedChanges"]);
    let plan_id = prepared["planId"].as_str().unwrap();
    let plan_path = format!("/api/v1/sync/plans/{plan_id}");
    let plan = call("GET", &plan_path, Value::Null, StatusCode::OK).await;
    assert_eq!(plan["status"], "ready");
    assert_eq!(plan["writePolicy"]["target"], "example.target");
    assert_eq!(plan["summary"]["serverCreates"], 1);
    let resolved = call(
        "POST",
        &format!("{plan_path}/resolve"),
        json!({
            "clearResolutions": true,
            "resetItemIds": [],
        }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(resolved["status"], "ready");
    assert_eq!(resolved["writePolicy"], plan["writePolicy"]);

    let applied = call(
        "POST",
        &format!("{plan_path}/apply"),
        json!({"confirm": true}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(applied["applied"], true);
    assert_eq!(applied["newClock"], 2);
    assert_eq!(
        applied["serverCreatedMappings"].as_array().unwrap().len(),
        1
    );

    let ack = call(
        "POST",
        &format!("{plan_path}/ack"),
        json!({
            "appliedClock": applied["newClock"],
            "localCreatedMappings": [],
            "finalLocalNodes": nodes,
        }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(ack["acked"], true);
    let unchanged = call(
        "POST",
        "/api/v1/sync/preview/summary?prepareIfReady=true",
        observation.clone(),
        StatusCode::OK,
    )
    .await;
    assert_eq!(
        unchanged,
        json!({"plannedChanges": 0, "openConflicts": 0, "planId": null})
    );
    assert_eq!(ack["cursor"]["lastAppliedClock"], 2);

    let rebuild = call(
        "POST",
        "/api/v1/sync/mappings/rebuild",
        json!({
            "peerId": browser_id,
            "libraryId": library_id,
            "localNodes": [{
                "clientExternalId": "local-1",
                "nodeType": "bookmark",
                "title": "Example",
                "url": "https://example.com",
            }]
        }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(rebuild["dryRun"], false);
    assert_eq!(rebuild["profileId"], registered["defaultProfile"]["id"]);
    assert_eq!(rebuild["summary"]["preservedMappings"], 1);
    assert_eq!(rebuild["mappings"], applied["serverCreatedMappings"]);

    let history = call(
        "GET",
        &format!("/api/v1/sync-previews?libraryId={library_id}&limit=1"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(history.as_array().unwrap().len(), 1);
    assert_eq!(history[0]["id"], plan_id);
    assert_eq!(history[0]["status"], "applied");
    assert_eq!(history[0]["toClock"], plan["remoteClock"]);
    assert!(history[0]["appliedAt"].is_string());
    assert_eq!(
        history[0]["summary"],
        json!({
            "serverToLocal": 0,
            "localToServerAccepted": 1,
            "conflicts": 0,
        })
    );
    // A restored tree can have identical content but different native IDs.
    observation["localNodes"][0]["clientExternalId"] = json!("restored-id");
    let realigned = call(
        "POST",
        "/api/v1/sync/preview/summary?prepareIfReady=true",
        observation,
        StatusCode::OK,
    )
    .await;
    assert_eq!(realigned["plannedChanges"], 0);
    assert!(realigned["planId"].is_string(), "{realigned}");
}

fn sample_config(database_url: Option<&str>) -> ApiServerConfig {
    let mut config = ApiServerConfig {
        default_oidc_source: Some("primary".to_owned()),
        ..ApiServerConfig::default()
    };
    if let Some(database_url) = database_url {
        config.database = serde_json::from_value(json!({
            "url": database_url,
            "auto_migrate": true,
        }))
        .expect("database config parses");
    }
    config
}

async fn insert_user(state: &AppState, user_id: Uuid) {
    let txn = state
        .database
        .connection()
        .expect("database connection is available")
        .begin()
        .await
        .expect("transaction starts");
    set_current_user_id(&txn, CurrentUserId::new(user_id))
        .await
        .expect("current user sets");
    users::ActiveModel {
        id: Set(user_id),
        status: Set("active".to_owned()),
        ..Default::default()
    }
    .insert(&txn)
    .await
    .expect("user inserts");
    txn.commit().await.expect("transaction commits");
}

async fn response_json(response: Response) -> Value {
    let body = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body reads");
    serde_json::from_slice(&body).expect("response body is json")
}
