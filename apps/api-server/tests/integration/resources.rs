use amagi_bookmarks::CreateNodeRequest;
use amagi_config::ApiServerConfig;
use amagi_db::{CurrentUserId, entities::users, set_current_user_id};
use amagi_test_utils::postgres::{start_amagi_postgres, start_amagi_rls_postgres};
use axum::{
    body::{Body, to_bytes},
    http::Request,
};
use sea_orm::{ActiveModelTrait, Set, TransactionTrait};
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

use crate::app::AppState;
use crate::app::{BearerPrincipalOverride, build_app, build_state};
use amagi_bookmarks::{
    BookmarkError, CreateLibraryRequest, DeleteNodeRequest, RestoreNodeRequest,
    UpdateNodeMetaRequest, UpdateNodeRequest,
};
use amagi_sync::{
    CreateSyncProfileRequest, CreateSyncProfileRuleRequest, CreateSyncProfileTargetRequest,
};
use axum::{Router, http::StatusCode};
use axum::{
    http::header::{self, AUTHORIZATION},
    response::Response,
};

#[tokio::test]
async fn libraries_require_bearer_token() {
    let app = build_app(build_state(sample_config(None)).await.unwrap());

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/v1/libraries")
                .body(Body::empty())
                .expect("request builds"),
        )
        .await
        .expect("router responds");

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let payload = response_json(response).await;
    assert_eq!(payload["code"], "unauthenticated");
}

#[tokio::test]
async fn returns_unauthorized_when_bearer_has_no_binding() {
    let mut state = build_state(sample_config(None)).await.unwrap();
    state.bearer_principal_override = Some(BearerPrincipalOverride::Unbound);
    let app = build_app(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/v1/libraries")
                .header("authorization", "Bearer test-token")
                .body(Body::empty())
                .expect("request builds"),
        )
        .await
        .expect("router responds");

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let payload = response_json(response).await;
    assert_eq!(payload["code"], "unauthenticated");
}

#[tokio::test]
async fn bound_principal_can_create_library_and_read_tree() {
    let postgres = start_amagi_postgres().await;
    let user_id = Uuid::now_v7();
    let mut state = build_state(sample_config(Some(postgres.database_url())))
        .await
        .unwrap();
    insert_user(&state, user_id).await;
    state.bearer_principal_override = Some(BearerPrincipalOverride::Bound { user_id });
    let app = build_app(state);

    let create_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/libraries")
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"name":"Default","kind":"normal"}"#))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(create_response.status(), StatusCode::CREATED);
    let create_payload = response_json(create_response).await;
    assert_eq!(create_payload["library"]["name"], "Default");
    assert_eq!(create_payload["nodes"][0]["nodeType"], "folder");
    assert!(create_payload.to_string().find("test-token").is_none());
    assert!(create_payload.to_string().find("Authorization").is_none());

    let library_id = create_payload["library"]["id"]
        .as_str()
        .expect("library id");
    let tree_response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/libraries/{library_id}/tree"))
                .header("authorization", "Bearer test-token")
                .body(Body::empty())
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(tree_response.status(), StatusCode::OK);
    let tree_payload = response_json(tree_response).await;
    assert_eq!(tree_payload["library"]["currentRevisionClock"], 1);
    assert_eq!(
        tree_payload["nodes"].as_array().expect("nodes array").len(),
        1
    );
    let root_id = tree_payload["nodes"][0]["id"].as_str().expect("root id");

    let folder_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/libraries/{library_id}/nodes"))
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(format!(
                    r#"{{"nodeType":"folder","parentId":"{root_id}","title":"Work","sortKey":"a"}}"#
                )))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(folder_response.status(), StatusCode::CREATED);
    let folder_payload = response_json(folder_response).await;
    let folder_id = folder_payload["id"].as_str().expect("folder id");

    let bookmark_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/libraries/{library_id}/nodes"))
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(format!(
                    r#"{{"nodeType":"bookmark","parentId":"{folder_id}","title":"Example","url":"https://example.com","sortKey":"b"}}"#
                )))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(bookmark_response.status(), StatusCode::CREATED);
    let bookmark_payload = response_json(bookmark_response).await;
    let bookmark_id = bookmark_payload["id"].as_str().expect("bookmark id");

    let detail_response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1/nodes/{bookmark_id}"))
                .header("authorization", "Bearer test-token")
                .body(Body::empty())
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(detail_response.status(), StatusCode::OK);
    let detail_payload = response_json(detail_response).await;
    assert_eq!(
        detail_payload["node"]["urlNormalized"],
        "https://example.com"
    );

    let update_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PATCH")
                .uri(format!("/api/v1/nodes/{bookmark_id}"))
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"title":"Example Updated","url":"https://example.com/updated","sortKey":"c"}"#,
                ))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(update_response.status(), StatusCode::OK);
    let update_payload = response_json(update_response).await;
    assert_eq!(update_payload["sortKey"], "c");

    let move_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/nodes/{bookmark_id}/move"))
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(format!(
                    r#"{{"parentId":"{root_id}","sortKey":"d"}}"#
                )))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(move_response.status(), StatusCode::OK);
    let move_payload = response_json(move_response).await;
    assert_eq!(move_payload["parentId"], root_id);

    let non_recursive_delete_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/nodes/{folder_id}/delete"))
                .header("authorization", "Bearer test-token")
                .body(Body::empty())
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(non_recursive_delete_response.status(), StatusCode::OK);

    let restore_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/nodes/{folder_id}/restore"))
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(r#"{}"#))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(restore_response.status(), StatusCode::OK);
}

#[tokio::test]
async fn bound_principal_can_list_sync_profiles_and_get_default_profile() {
    let postgres = start_amagi_postgres().await;
    let user_id = Uuid::now_v7();
    let mut state = build_state(sample_config(Some(postgres.database_url())))
        .await
        .unwrap();
    insert_user(&state, user_id).await;
    state.bearer_principal_override = Some(BearerPrincipalOverride::Bound { user_id });
    let app = build_app(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/v1/sync-profiles")
                .header("authorization", "Bearer test-token")
                .body(Body::empty())
                .expect("request builds"),
        )
        .await
        .expect("router responds");

    assert_eq!(response.status(), StatusCode::OK);
    let payload = response_json(response).await;
    assert_eq!(payload.as_array().expect("profiles array").len(), 1);
    assert_eq!(payload[0]["mode"], "manual");
    assert_eq!(
        payload[0]["rules"].as_array().expect("rules array").len(),
        2
    );
    assert_eq!(
        payload[0]["targets"]
            .as_array()
            .expect("targets array")
            .len(),
        0
    );
}

#[tokio::test]
async fn creating_a_sync_profile_returns_created_or_a_typed_invalid_mode_error() {
    let postgres = start_amagi_postgres().await;
    let user_id = Uuid::now_v7();
    let mut state = build_state(sample_config(Some(postgres.database_url())))
        .await
        .unwrap();
    insert_user(&state, user_id).await;
    state.bearer_principal_override = Some(BearerPrincipalOverride::Bound { user_id });
    let app = build_app(state);

    let create_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/sync-profiles")
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"name":"Desktop Browsers","mode":"manual","defaultDirection":"bidirectional","conflictPolicy":"manual"}"#,
                ))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(create_response.status(), StatusCode::CREATED);
    let create_payload = response_json(create_response).await;
    assert_eq!(create_payload["name"], "Desktop Browsers");
    assert_eq!(
        create_payload["rules"]
            .as_array()
            .expect("rules array")
            .len(),
        0
    );

    let invalid_mode_response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/sync-profiles")
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"name":"Auto","mode":"auto","defaultDirection":"bidirectional","conflictPolicy":"manual"}"#,
                ))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(invalid_mode_response.status(), StatusCode::BAD_REQUEST);
    let invalid_mode_payload = response_json(invalid_mode_response).await;
    assert_eq!(invalid_mode_payload["code"], "invalid_profile_mode");
}

#[tokio::test]
async fn cannot_disable_last_enabled_manual_profile() {
    let postgres = start_amagi_postgres().await;
    let user_id = Uuid::now_v7();
    let mut state = build_state(sample_config(Some(postgres.database_url())))
        .await
        .unwrap();
    insert_user(&state, user_id).await;
    state.bearer_principal_override = Some(BearerPrincipalOverride::Bound { user_id });
    let app = build_app(state.clone());

    let list_response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/sync-profiles")
                .header("authorization", "Bearer test-token")
                .body(Body::empty())
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    let list_payload = response_json(list_response).await;
    let profile_id = list_payload[0]["id"].as_str().expect("profile id");

    let response = app
        .oneshot(
            Request::builder()
                .method("PATCH")
                .uri(format!("/api/v1/sync-profiles/{profile_id}"))
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"enabled":false}"#))
                .expect("request builds"),
        )
        .await
        .expect("router responds");

    assert_eq!(response.status(), StatusCode::CONFLICT);
    let payload = response_json(response).await;
    assert_eq!(payload["code"], "last_enabled_manual_profile");
}

#[tokio::test]
async fn profile_rules_and_targets_can_be_created_updated_and_removed() {
    let postgres = start_amagi_postgres().await;
    let user_id = Uuid::now_v7();
    let mut state = build_state(sample_config(Some(postgres.database_url())))
        .await
        .unwrap();
    insert_user(&state, user_id).await;
    state.bearer_principal_override = Some(BearerPrincipalOverride::Bound { user_id });
    let app = build_app(state);

    let create_profile_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/sync-profiles")
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"name":"Work","mode":"manual","defaultDirection":"pull","conflictPolicy":"manual"}"#,
                ))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    let profile_payload = response_json(create_profile_response).await;
    let profile_id = profile_payload["id"].as_str().expect("profile id");

    let create_rule_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/sync-profiles/{profile_id}/rules"))
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"ruleOrder":10,"action":"include","matcherType":"tag","matcherValue":"work","options":{}}"#,
                ))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(create_rule_response.status(), StatusCode::CREATED);
    let create_rule_payload = response_json(create_rule_response).await;
    let rule_id = create_rule_payload["rules"][0]["id"]
        .as_str()
        .expect("rule id");
    assert_eq!(create_rule_payload["rules"][0]["matcherType"], "tag");

    let update_rule_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PATCH")
                .uri(format!(
                    "/api/v1/sync-profiles/{profile_id}/rules/{rule_id}"
                ))
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"ruleOrder":11,"action":"readonly","matcherType":"folder_path","matcherValue":"/work"}"#,
                ))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(update_rule_response.status(), StatusCode::OK);
    let update_rule_payload = response_json(update_rule_response).await;
    assert_eq!(update_rule_payload["rules"][0]["action"], "readonly");
    assert_eq!(
        update_rule_payload["rules"][0]["matcherType"],
        "folder_path"
    );

    let delete_rule_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri(format!(
                    "/api/v1/sync-profiles/{profile_id}/rules/{rule_id}"
                ))
                .header("authorization", "Bearer test-token")
                .body(Body::empty())
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    let delete_rule_payload = response_json(delete_rule_response).await;
    assert_eq!(
        delete_rule_payload["rules"]
            .as_array()
            .expect("rules array")
            .len(),
        0
    );

    let create_target_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/sync-profiles/{profile_id}/targets"))
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"platform":"macos","browserFamily":"firefox"}"#,
                ))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(create_target_response.status(), StatusCode::CREATED);
    let create_target_payload = response_json(create_target_response).await;
    let target_id = create_target_payload["targets"][0]["id"]
        .as_str()
        .expect("target id");
    assert_eq!(create_target_payload["targets"][0]["platform"], "macos");

    let delete_target_response = app
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri(format!(
                    "/api/v1/sync-profiles/{profile_id}/targets/{target_id}"
                ))
                .header("authorization", "Bearer test-token")
                .body(Body::empty())
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    let delete_target_payload = response_json(delete_target_response).await;
    assert_eq!(
        delete_target_payload["targets"]
            .as_array()
            .expect("targets array")
            .len(),
        0
    );
}

#[tokio::test]
async fn foreign_sync_profile_rule_and_target_are_not_visible() {
    let postgres = start_amagi_postgres().await;
    let user_a = Uuid::now_v7();
    let user_b = Uuid::now_v7();
    let mut state = build_state(sample_config(Some(postgres.database_url())))
        .await
        .unwrap();
    insert_user(&state, user_a).await;
    insert_user(&state, user_b).await;
    let profile = state
        .sync
        .create_profile(
            user_a,
            &CreateSyncProfileRequest {
                schedule_interval_minutes: None,
                name: "Private".to_owned(),
                mode: "manual".to_owned(),
                default_direction: "pull".to_owned(),
                conflict_policy: "manual".to_owned(),
            },
        )
        .await
        .expect("profile creates");
    let profile = state
        .sync
        .create_profile_rule(
            user_a,
            Uuid::parse_str(&profile.id).expect("profile id parses"),
            &CreateSyncProfileRuleRequest {
                rule_order: 1,
                action: "include".to_owned(),
                matcher_type: "tag".to_owned(),
                matcher_value: "private".to_owned(),
                options: json!({}),
            },
        )
        .await
        .expect("rule creates");
    let profile = state
        .sync
        .create_profile_target(
            user_a,
            Uuid::parse_str(&profile.id).expect("profile id parses"),
            &CreateSyncProfileTargetRequest {
                platform: Some("macos".to_owned()),
                spoke_type: None,
                spoke_id: None,
                browser_family: None,
                peer_id: None,
            },
        )
        .await
        .expect("target creates");
    let profile_id = profile.id.clone();
    let rule_id = profile.rules[0].id.clone();
    let target_id = profile.targets[0].id.clone();

    state.bearer_principal_override = Some(BearerPrincipalOverride::Bound { user_id: user_b });
    let app = build_app(state);

    let profile_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PATCH")
                .uri(format!("/api/v1/sync-profiles/{profile_id}"))
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"name":"Nope"}"#))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(profile_response.status(), StatusCode::NOT_FOUND);

    let rule_response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PATCH")
                .uri(format!(
                    "/api/v1/sync-profiles/{profile_id}/rules/{rule_id}"
                ))
                .header("authorization", "Bearer test-token")
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"ruleOrder":2,"action":"exclude","matcherType":"tag","matcherValue":"nope"}"#,
                ))
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(rule_response.status(), StatusCode::NOT_FOUND);

    let target_response = app
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri(format!(
                    "/api/v1/sync-profiles/{profile_id}/targets/{target_id}"
                ))
                .header("authorization", "Bearer test-token")
                .body(Body::empty())
                .expect("request builds"),
        )
        .await
        .expect("router responds");
    assert_eq!(target_response.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn metadata_search_and_audit_events_match_http_contract() {
    let postgres = start_amagi_postgres().await;
    let mut state = build_state(sample_config(Some(postgres.database_url())))
        .await
        .unwrap();
    let owner = Uuid::now_v7();
    insert_user(&state, owner).await;
    state.bearer_principal_override = Some(BearerPrincipalOverride::Bound { user_id: owner });
    let tree = state
        .bookmarks
        .create_library(
            owner,
            &CreateLibraryRequest {
                name: "Daily library".to_owned(),
                kind: amagi_bookmarks::LibraryKind::Normal,
            },
        )
        .await
        .unwrap();
    let library_id = tree.library.id;
    let node = state
        .bookmarks
        .create_node(
            owner,
            library_id.parse().unwrap(),
            &CreateNodeRequest {
                node_type: amagi_bookmarks::NodeType::Bookmark,
                parent_id: Some(tree.nodes[0].id.parse().unwrap()),
                title: "Rust".to_owned(),
                url: Some("https://example.com".to_owned()),
                sort_key: None,
            },
        )
        .await
        .unwrap();
    let app = build_app(state);
    let route = format!("/api/v1/nodes/{}/meta", node.id);
    let call = |method: &str, uri: &str, body| {
        app.clone().oneshot(
            Request::builder()
                .method(method)
                .uri(uri)
                .header("authorization", "Bearer test-token")
                .header("x-amagi-oidc-source", "primary")
                .header("content-type", "application/json")
                .body(Body::from(body))
                .unwrap(),
        )
    };

    let patched = call(
        "PATCH",
        &route,
        r#"{"tags":[" Rust "],"starred":true,"readingState":"unread"}"#,
    )
    .await
    .unwrap();
    assert_eq!(patched.status(), StatusCode::OK);
    assert_eq!(
        response_json(patched).await["meta"],
        json!({
            "description": null, "tags": ["rust"], "starred": true, "readingState": "unread",
            "pageTitle": null, "canonicalUrl": null, "faviconAssetId": null
        })
    );

    let results = call("GET", "/api/v1/search?q=rust&starred=true&tags=RUST", "")
        .await
        .unwrap();
    assert_eq!(results.status(), StatusCode::OK);
    let results = response_json(results).await;
    assert_eq!(results["totalCount"], 1);
    assert_eq!(results["nextCursor"], Value::Null);
    assert_eq!(results["items"][0]["node"]["id"], node.id);
    assert_eq!(results["items"][0]["path"], json!(["Daily library"]));

    let audit_uri =
        format!("/api/v1/audit-events?eventType=bookmark.meta.update&libraryId={library_id}");
    let audit = call("GET", &audit_uri, "").await.unwrap();
    assert_eq!(audit.status(), StatusCode::OK);
    let audit = response_json(audit).await;
    assert_eq!(audit.as_array().unwrap().len(), 1);
    assert_eq!(audit[0]["eventType"], "bookmark.meta.update");
    assert_eq!(audit[0]["libraryName"], "Daily library");
    assert_eq!(audit[0]["resolvedNameSnapshot"], Value::Null);
    assert_eq!(audit[0]["payload"], json!({"nodeId": node.id}));

    for (method, uri, body, status, code) in [
        (
            "PATCH",
            route.as_str(),
            "{}",
            StatusCode::BAD_REQUEST,
            "invalid_request",
        ),
        (
            "PATCH",
            route.as_str(),
            r#"{"readingState":"read"}"#,
            StatusCode::BAD_REQUEST,
            "invalid_reading_state",
        ),
        (
            "GET",
            "/api/v1/search?cursor=-1",
            "",
            StatusCode::BAD_REQUEST,
            "invalid_search_cursor",
        ),
        (
            "GET",
            "/api/v1/search?libraryId=invalid",
            "",
            StatusCode::BAD_REQUEST,
            "library_id_invalid",
        ),
        (
            "GET",
            "/api/v1/audit-events?peerId=invalid",
            "",
            StatusCode::BAD_REQUEST,
            "peer_id_invalid",
        ),
    ] {
        let failed = call(method, uri, body).await.unwrap();
        assert_eq!(failed.status(), status);
        assert_eq!(response_json(failed).await["code"], code);
    }
}

#[derive(Debug, Default, Clone)]
struct TestEnrichmentFetcher {
    calls: std::sync::Arc<std::sync::Mutex<Vec<String>>>,
}

const TEST_PNG: &[u8] = &[
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 4, 0,
    0, 0, 181, 28, 12, 2, 0, 0, 0, 11, 73, 68, 65, 84, 120, 218, 99, 252, 255, 31, 0, 3, 3, 2, 0,
    238, 254, 35, 217, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
];

impl amagi_bookmarks::enrichment::EnrichmentFetcher for TestEnrichmentFetcher {
    fn fetch(
        &self,
        url: amagi_bookmarks::enrichment::Url,
        kind: amagi_bookmarks::enrichment::FetchKind,
    ) -> amagi_bookmarks::enrichment::EnrichmentFetchFuture<'_> {
        use amagi_bookmarks::enrichment::{EnrichmentFetchError, EnrichmentResource, FetchKind};

        self.calls.lock().unwrap().push(url.path().to_owned());
        Box::pin(async move {
            let (content_type, bytes) = match (kind, url.path()) {
                (FetchKind::Html, "/upstream-failure") => return Err(EnrichmentFetchError::FetchFailed),
                (FetchKind::Html, "/partial") => (
                    "text/html",
                    &br#"<title>Partial result</title><link rel="icon" href="/vector">"#[..],
                ),
                (FetchKind::Html, _) => (
                    "text/html",
                    &br#"<title>Fetched title</title><meta name="description" content="Fetched description">
                      <link rel="canonical" href="/canonical"><link rel="icon" href="/icon.png">"#[..],
                ),
                (FetchKind::Favicon, "/icon.png") => ("image/png", TEST_PNG),
                (FetchKind::Favicon, "/vector") => ("image/svg+xml", &b"<svg />"[..]),
                _ => return Err(EnrichmentFetchError::FetchFailed),
            };
            Ok(EnrichmentResource {
                final_url: url,
                content_type: content_type.into(),
                bytes: bytes.to_vec(),
            })
        })
    }
}

#[tokio::test]
async fn enrichment_and_assets_use_owner_rls_and_the_http_contract() {
    use amagi_bookmarks::NodeType;
    use amagi_db::entities::{favicon_assets, vault_unlock_sessions};
    use sea_orm::{EntityTrait, PaginatorTrait};

    let (_postgres, role_url) = start_amagi_rls_postgres().await;
    let mut config = sample_config(None);
    config.database =
        serde_json::from_value(json!({"url": role_url, "auto_migrate": false})).unwrap();
    let mut state = build_state(config).await.unwrap();
    let fetcher = TestEnrichmentFetcher::default();
    state.bookmarks = state.bookmarks.with_enrichment_fetcher(fetcher.clone());
    let owner = Uuid::now_v7();
    let other = Uuid::now_v7();
    for user in [owner, other] {
        insert_user(&state, user).await;
    }
    let app_for = |user_id| {
        let mut state = state.clone();
        state.bearer_principal_override = Some(BearerPrincipalOverride::Bound { user_id });
        build_app(state)
    };
    let app = app_for(owner);
    let other_app = app_for(other);
    let library_request = CreateLibraryRequest {
        kind: amagi_bookmarks::LibraryKind::Normal,
        name: "Enrichment tests".into(),
    };
    let library = state
        .bookmarks
        .create_library(owner, &library_request)
        .await
        .unwrap();
    let library_id = library.library.id.parse().unwrap();
    let root_id = library.nodes[0].id.parse().unwrap();
    let context = Uuid::now_v7();
    let create_with = |service: amagi_bookmarks::BookmarkService,
                       user,
                       library_id,
                       root_id,
                       url: &'static str| {
        async move {
            service
                .create_node(
                    user,
                    library_id,
                    &CreateNodeRequest {
                        node_type: NodeType::Bookmark,
                        parent_id: Some(root_id),
                        title: "Bookmark".into(),
                        url: Some(url.into()),
                        sort_key: None,
                    },
                )
                .await
                .unwrap()
                .id
        }
    };
    let create = |user, library_id, root_id, url| {
        create_with(state.bookmarks.clone(), user, library_id, root_id, url)
    };
    let node = create(owner, library_id, root_id, "https://example.test/page").await;
    let second = create(owner, library_id, root_id, "https://example.test/page").await;
    state
        .bookmarks
        .update_node_meta(
            owner,
            node.parse().unwrap(),
            &UpdateNodeMetaRequest {
                description: Some("Handwritten".into()),
                tags: Some(vec!["test".into()]),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let clock = state
        .bookmarks
        .tree(owner, library_id)
        .await
        .unwrap()
        .library
        .current_revision_clock;
    let first = enrich_test_request(&app, &node, "").await;
    assert_eq!(first.status(), StatusCode::OK);
    let first = response_json(first).await;
    let asset_id = first["fetched"]["faviconAssetId"].as_str().unwrap();
    assert_eq!(
        first["fetched"],
        json!({
            "pageTitle": "Fetched title", "description": "Fetched description",
            "canonicalUrl": "https://example.test/canonical", "faviconAssetId": asset_id, "faviconError": null,
        })
    );
    assert_eq!(
        first["node"]["meta"],
        json!({
            "pageTitle": "Fetched title", "description": "Handwritten", "tags": ["test"],
            "canonicalUrl": "https://example.test/canonical", "faviconAssetId": asset_id,
            "starred": false, "readingState": null,
        })
    );
    let feed = state
        .bookmarks
        .revisions(owner, library_id, clock, 10)
        .await
        .unwrap();
    assert_eq!(feed.to_clock, clock + 1);
    assert_eq!(feed.revisions[0].op_type, "node.meta.update");
    let audit = app
        .clone()
        .oneshot(
            enrichment_test_request(
                "GET",
                "/api/v1/audit-events?eventType=bookmark.meta.enriched",
            )
            .body(Body::empty())
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(
        response_json(audit).await[0]["payload"],
        json!({
            "nodeId": node, "updatedPageTitle": true, "updatedDescription": false,
            "updatedCanonicalUrl": true, "updatedFavicon": true,
        })
    );

    let updated = enrich_test_request(
        &app,
        &node,
        r#"{"overwriteDescription":true,"fetchFavicon":false}"#,
    )
    .await;
    assert_eq!(updated.status(), StatusCode::OK);
    let updated = response_json(updated).await;
    assert_eq!(
        updated["node"]["meta"]["description"],
        "Fetched description"
    );
    assert_eq!(updated["node"]["meta"]["faviconAssetId"], asset_id);
    assert_eq!(updated["fetched"]["faviconAssetId"], Value::Null);
    let duplicate = enrich_test_request(&app, &second, "{}").await;
    assert_eq!(duplicate.status(), StatusCode::OK);
    assert_eq!(
        response_json(duplicate).await["fetched"]["faviconAssetId"],
        asset_id
    );
    for (path, nodes_pointer, nested) in [
        (
            format!("/api/v1/libraries/{library_id}/tree"),
            "/nodes",
            false,
        ),
        ("/api/v1/search?q=Fetched".into(), "/items", true),
        (
            "/api/v1/nodes/lookup?url=https%3A%2F%2Fexample.test%2Fpage".into(),
            "/matches",
            true,
        ),
        (
            format!("/api/v1/libraries/{library_id}/duplicates"),
            "/groups/0/items",
            true,
        ),
    ] {
        let response = app
            .clone()
            .oneshot(
                enrichment_test_request("GET", &path)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        let payload = response_json(response).await;
        let matched = payload
            .pointer(nodes_pointer)
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .map(|item| if nested { &item["node"] } else { item })
            .find(|item| item["id"] == node)
            .unwrap();
        assert_eq!(matched["meta"], updated["node"]["meta"], "{path}");
    }
    let detail = state
        .bookmarks
        .node(owner, node.parse().unwrap())
        .await
        .unwrap();
    let renamed = state
        .bookmarks
        .update_node(
            owner,
            node.parse().unwrap(),
            &UpdateNodeRequest {
                title: Some("Renamed bookmark".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(
        serde_json::to_value(detail.node.meta).unwrap(),
        updated["node"]["meta"]
    );
    assert_eq!(
        serde_json::to_value(renamed.meta).unwrap(),
        updated["node"]["meta"]
    );
    let owner_txn = state.bookmarks.begin_owner_txn(owner).await.unwrap();
    assert_eq!(
        favicon_assets::Entity::find()
            .count(&owner_txn)
            .await
            .unwrap(),
        1
    );
    owner_txn.rollback().await.unwrap();

    let foreign_library = state
        .bookmarks
        .create_library(other, &library_request)
        .await
        .unwrap();
    let foreign_node = create(
        other,
        foreign_library.library.id.parse().unwrap(),
        foreign_library.nodes[0].id.parse().unwrap(),
        "https://example.test/page",
    )
    .await;
    let other_fetch = enrich_test_request(&other_app, &foreign_node, "").await;
    assert_eq!(other_fetch.status(), StatusCode::OK);
    assert_ne!(
        response_json(other_fetch).await["fetched"]["faviconAssetId"],
        asset_id
    );
    let other_txn = state.bookmarks.begin_owner_txn(other).await.unwrap();
    let asset_uuid: Uuid = asset_id.parse().unwrap();
    assert!(
        favicon_assets::Entity::find_by_id(asset_uuid)
            .one(&other_txn)
            .await
            .unwrap()
            .is_none()
    );
    other_txn.rollback().await.unwrap();

    let asset_path = format!("/api/v1/assets/{asset_id}");
    let asset = app
        .clone()
        .oneshot(
            enrichment_test_request("GET", &asset_path)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(asset.status(), StatusCode::OK);
    let etag = asset.headers()[header::ETAG].to_str().unwrap().to_owned();
    assert_eq!(
        etag,
        format!(
            "\"{}\"",
            state
                .bookmarks
                .favicon_asset(owner, asset_uuid)
                .await
                .unwrap()
                .sha256
        )
    );
    let assert_headers = |response: &Response| {
        let headers = response.headers();
        assert_eq!(headers[header::CONTENT_TYPE], "image/png");
        assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert_eq!(
            headers[header::CONTENT_SECURITY_POLICY],
            "default-src 'none'; sandbox"
        );
        assert_eq!(headers[header::REFERRER_POLICY], "no-referrer");
        assert_eq!(headers["cross-origin-resource-policy"], "cross-origin");
        assert_eq!(
            headers[header::CACHE_CONTROL],
            "private, max-age=86400, immutable"
        );
        assert_eq!(headers[header::ETAG], etag);
        assert!(
            headers
                .get_all(header::VARY)
                .iter()
                .any(|value| value == "Authorization, X-Amagi-Oidc-Source")
        );
    };
    assert_headers(&asset);
    assert_eq!(to_bytes(asset.into_body(), 1024).await.unwrap(), TEST_PNG);
    let conditional = app
        .clone()
        .oneshot(
            enrichment_test_request("GET", &asset_path)
                .header(header::IF_NONE_MATCH, format!("\"different, *\", W/{etag}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(conditional.status(), StatusCode::NOT_MODIFIED);
    assert_headers(&conditional);
    assert!(
        to_bytes(conditional.into_body(), 1024)
            .await
            .unwrap()
            .is_empty()
    );
    let unmatched = app
        .clone()
        .oneshot(
            enrichment_test_request("GET", &asset_path)
                .header(header::IF_NONE_MATCH, "\"different, *, tag\"")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(unmatched.status(), StatusCode::OK);
    let foreign = other_app
        .clone()
        .oneshot(
            enrichment_test_request("GET", &asset_path)
                .header(header::IF_NONE_MATCH, "*")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(foreign.status(), StatusCode::NOT_FOUND);
    assert_eq!(response_json(foreign).await["code"], "asset_not_found");
    let no_token = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(&asset_path)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(no_token.status(), StatusCode::UNAUTHORIZED);

    // Derived Macaroon resource grant flow: issue primary grant via Bearer,
    // attenuate locally, and load via native GET/HEAD query capability without Bearer.
    let grant_response = app
        .clone()
        .oneshot(
            enrichment_test_request("POST", "/api/v1/auth/resource-grants")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from("{}"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(grant_response.status(), StatusCode::OK);
    assert_eq!(grant_response.headers()[header::CACHE_CONTROL], "no-store");
    let grant_payload = response_json(grant_response).await;
    assert_eq!(grant_payload["childTtlSeconds"], 300);

    let attenuate_for = |grant: &str, user_id: Uuid, target_asset_id: Uuid| {
        use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
        use libmacaroon::{Format, Macaroon};

        let mut macaroon = Macaroon::deserialize(grant).unwrap();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        macaroon
            .add_first_party_caveat(format!(
                "resource = {}",
                json!({ "userId": user_id, "path": format!("assets/{target_asset_id}") })
            ))
            .unwrap();
        macaroon
            .add_first_party_caveat(format!(
                "window = {}",
                json!({ "issuedAt": now, "expiresAt": now + 300 })
            ))
            .unwrap();
        URL_SAFE_NO_PAD.encode(macaroon.serialize(Format::V2JSON).unwrap())
    };

    let child_token = attenuate_for(grant_payload["grant"].as_str().unwrap(), owner, asset_uuid);
    let signed_path = format!("{asset_path}?resource_token={child_token}");

    let native_get = app
        .clone()
        .oneshot(
            Request::builder()
                .method("GET")
                .uri(&signed_path)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(native_get.status(), StatusCode::OK);
    assert_headers(&native_get);
    assert_eq!(
        to_bytes(native_get.into_body(), 1024).await.unwrap(),
        TEST_PNG
    );

    let native_head = app
        .clone()
        .oneshot(
            Request::builder()
                .method("HEAD")
                .uri(&signed_path)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(native_head.status(), StatusCode::OK);
    assert_headers(&native_head);
    assert!(
        to_bytes(native_head.into_body(), 1024)
            .await
            .unwrap()
            .is_empty()
    );

    let native_304 = app
        .clone()
        .oneshot(
            Request::builder()
                .method("GET")
                .uri(&signed_path)
                .header(header::IF_NONE_MATCH, &etag)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(native_304.status(), StatusCode::NOT_MODIFIED);

    // Mixing Authorization header and resource_token is rejected.
    let mixed = app
        .clone()
        .oneshot(
            enrichment_test_request("GET", &signed_path)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(mixed.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        response_json(mixed).await["code"],
        "native_resource_token_invalid"
    );

    // Duplicate resource_token, wrong asset, and invalid token with If-None-Match are all 401.
    for bad_uri in [
        format!("{signed_path}&resource_token={child_token}"),
        format!(
            "{asset_path}?resource_token={}",
            attenuate_for(
                grant_payload["grant"].as_str().unwrap(),
                owner,
                Uuid::now_v7()
            )
        ),
        format!("{asset_path}?resource_token=invalid-token"),
    ] {
        let denied = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(&bad_uri)
                    .header(header::IF_NONE_MATCH, &etag)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(denied.status(), StatusCode::UNAUTHORIZED, "{bad_uri}");
    }

    // Another user's valid resource grant cannot read owner's asset (RLS enforces 404).
    let other_grant = other_app
        .clone()
        .oneshot(
            enrichment_test_request("POST", "/api/v1/auth/resource-grants")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from("{}"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(other_grant.status(), StatusCode::OK);
    let other_grant_payload = response_json(other_grant).await;
    let other_child_token = attenuate_for(
        other_grant_payload["grant"].as_str().unwrap(),
        other,
        asset_uuid,
    );
    let cross_owner = other_app
        .clone()
        .oneshot(
            Request::builder()
                .method("GET")
                .uri(format!("{asset_path}?resource_token={other_child_token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(cross_owner.status(), StatusCode::NOT_FOUND);

    let partial = create(owner, library_id, root_id, "https://example.test/partial").await;
    let partial = enrich_test_request(&app, &partial, "").await;
    assert_eq!(partial.status(), StatusCode::OK);
    let partial = response_json(partial).await;
    assert_eq!(partial["node"]["meta"]["pageTitle"], "Partial result");
    assert_eq!(
        partial["fetched"]["faviconError"],
        "unsupported_content_type"
    );
    let failed = create(
        owner,
        library_id,
        root_id,
        "https://example.test/upstream-failure",
    )
    .await;
    let blocked = create(owner, library_id, root_id, "http://127.0.0.1").await;
    state
        .bookmarks
        .delete_node(
            owner,
            failed.parse().unwrap(),
            &DeleteNodeRequest::default(),
        )
        .await
        .unwrap();
    let missing = Uuid::now_v7().to_string();
    for (router, id, status, code) in [
        (
            &app,
            blocked.as_str(),
            StatusCode::BAD_REQUEST,
            "enrichment_url_blocked",
        ),
        (
            &app,
            failed.as_str(),
            StatusCode::NOT_FOUND,
            "node_not_found",
        ),
        (
            &app,
            missing.as_str(),
            StatusCode::NOT_FOUND,
            "node_not_found",
        ),
        (
            &app,
            library.nodes[0].id.as_str(),
            StatusCode::BAD_REQUEST,
            "invalid_node_type",
        ),
        (
            &other_app,
            node.as_str(),
            StatusCode::NOT_FOUND,
            "node_not_found",
        ),
    ] {
        let response = enrich_test_request(router, id, "").await;
        assert_eq!(response.status(), status);
        assert_eq!(response_json(response).await["code"], code);
    }
    state
        .bookmarks
        .restore_node(
            owner,
            failed.parse().unwrap(),
            &RestoreNodeRequest::default(),
        )
        .await
        .unwrap();
    let upstream = enrich_test_request(&app, &failed, "").await;
    assert_eq!(upstream.status(), StatusCode::BAD_GATEWAY);
    assert_eq!(
        response_json(upstream).await["code"],
        "enrichment_fetch_failed"
    );

    let vault = state
        .bookmarks
        .create_vault_library(owner, "Private")
        .await
        .unwrap();
    let vault_id = vault.library.id.parse().unwrap();
    let txn = state.bookmarks.begin_owner_txn(owner).await.unwrap();
    vault_unlock_sessions::ActiveModel {
        id: Set(Uuid::now_v7()),
        user_id: Set(owner),
        library_id: Set(vault_id),
        auth_context_json: Set(json!({"authMethod":"webauthn","vaultContext":context})),
        expires_at: Set((chrono::Utc::now() + chrono::Duration::minutes(5)).fixed_offset()),
        ..Default::default()
    }
    .insert(&txn)
    .await
    .unwrap();
    txn.commit().await.unwrap();
    let vault_tree = state
        .bookmarks
        .for_vault(context)
        .tree(owner, vault_id)
        .await
        .unwrap();
    let private = create_with(
        state.bookmarks.for_vault(context),
        owner,
        vault_id,
        vault_tree.nodes[0].id.parse().unwrap(),
        "https://example.test/private",
    )
    .await;
    let calls = fetcher.calls.lock().unwrap().len();
    for unlocked in [true, false] {
        if !unlocked {
            state.vault_auth.lock(owner, vault_id).await.unwrap();
            assert!(matches!(
                state
                    .bookmarks
                    .for_vault(context)
                    .tree(owner, vault_id)
                    .await,
                Err(BookmarkError::VaultUnlockRequired)
            ));
        }
        let denied = enrich_test_request(&app, &private, "").await;
        assert_eq!(denied.status(), StatusCode::FORBIDDEN);
        assert_eq!(
            response_json(denied).await["code"],
            "vault_enrichment_disabled"
        );
    }
    assert_eq!(fetcher.calls.lock().unwrap().len(), calls);
    state
        .bookmarks
        .create_library(owner, &library_request)
        .await
        .unwrap();
    state
        .bookmarks
        .delete_library(owner, library_id)
        .await
        .unwrap();
    assert_eq!(
        state
            .bookmarks
            .favicon_asset(owner, asset_uuid)
            .await
            .unwrap()
            .bytes,
        TEST_PNG
    );
}

fn enrichment_test_request(method: &str, uri: &str) -> axum::http::request::Builder {
    Request::builder()
        .method(method)
        .uri(uri)
        .header(AUTHORIZATION, "Bearer test-token")
        .header("x-amagi-oidc-source", "primary")
}

async fn enrich_test_request(app: &Router, node_id: &str, body: &'static str) -> Response {
    app.clone()
        .oneshot(
            enrichment_test_request("POST", &format!("/api/v1/nodes/{node_id}/enrich"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn sync_observability_routes_use_exact_json_and_error_contracts() {
    let (_postgres, role_url) = start_amagi_rls_postgres().await;
    let mut config = sample_config(None);
    config.database =
        serde_json::from_value(json!({ "url": role_url, "auto_migrate": false })).unwrap();
    let mut state = build_state(config).await.unwrap();
    let owner = Uuid::now_v7();
    let other_owner = Uuid::now_v7();
    insert_user(&state, owner).await;
    insert_user(&state, other_owner).await;
    state.bearer_principal_override = Some(BearerPrincipalOverride::Bound { user_id: owner });

    let register = state
        .sync
        .register_peer(
            owner,
            &amagi_sync::RegisterPeerRequest {
                spoke: amagi_sync::SpokeRegistrationRequest {
                    installation_id: uuid::Uuid::from_u128(1),
                    spoke_id: None,
                    spoke_name: "Workstation".to_owned(),
                    spoke_type: "desktop".to_owned(),
                    platform: "linux".to_owned(),
                },
                peer: amagi_sync::SyncPeerRegistrationRequest {
                    existing_peer_id: None,
                    local_store_key: "browser-bookmarks".into(),
                    browser_family: "firefox".to_owned(),
                    host_profile_name: None,
                    capabilities: json!({ "canReadBookmarks": true }),
                },
            },
        )
        .await
        .unwrap();
    let library = state
        .bookmarks
        .create_library(
            owner,
            &CreateLibraryRequest {
                kind: amagi_bookmarks::LibraryKind::Normal,
                name: "Daily library".to_owned(),
            },
        )
        .await
        .unwrap();
    let txn = state.bookmarks.begin_owner_txn(owner).await.unwrap();
    amagi_db::entities::sync_cursors::ActiveModel {
        peer_id: Set(register.peer.id.parse().unwrap()),
        library_id: Set(library.library.id.parse().unwrap()),
        last_applied_clock: Set(1),
        last_sync_at: Set(Some(chrono::Utc::now().fixed_offset())),
        ..Default::default()
    }
    .insert(&txn)
    .await
    .unwrap();
    amagi_db::entities::sync_conflicts::ActiveModel {
        peer_id: Set(register.peer.id.parse().unwrap()),
        library_id: Set(library.library.id.parse().unwrap()),
        conflict_type: Set("mapping_missing".to_owned()),
        state: Set("open".to_owned()),
        summary: Set("A browser mapping is missing".to_owned()),
        details_json: Set(json!({ "clientExternalId": "unmapped" })),
        ..Default::default()
    }
    .insert(&txn)
    .await
    .unwrap();
    txn.commit().await.unwrap();

    let mut other_state = state.clone();
    other_state.bearer_principal_override = Some(BearerPrincipalOverride::Bound {
        user_id: other_owner,
    });
    let app = build_app(state);
    let other_app = build_app(other_state);

    let (status, spokes) = resource_json_request(&app, "/api/v1/spokes", None).await;
    assert_eq!(status, StatusCode::OK);
    let spoke = &spokes[0];
    let client = &spoke["syncPeers"][0];
    assert_eq!(
        spoke,
        &json!({
            "id": register.spoke.id,
            "clientApp": "amagi-extension",
            "spokeName": register.spoke.spoke_name,
            "spokeType": register.spoke.spoke_type,
            "platform": register.spoke.platform,
            "trustLevel": register.spoke.trust_level,
            "lastSeenAt": register.spoke.last_seen_at,
            "createdAt": spoke["createdAt"].as_str().unwrap(),
            "syncPeers": [client],
        })
    );
    assert_eq!(
        client,
        &json!({
            "id": register.peer.id,
            "spokeId": register.spoke.id,
            "browserFamily": "firefox",
            "hostProfileName": null,
            "localStoreKey": "browser-bookmarks",
            "metadata": {"declaredBrowser":null,"profileLabel":null,"deviceLabel":null,"notes":null},
            "capabilities": { "canReadBookmarks": true },
            "lastSeenAt": register.peer.last_seen_at,
            "matchedProfiles": [{
                "id": register.default_profile.id,
                "name": register.default_profile.name,
                "enabled": true,
                "isSelectedDefault": true,
            }],
            "cursors": [{
                "peerId": register.peer.id,
                "libraryId": library.library.id,
                "libraryName": library.library.name,
                "lastAppliedClock": 1,
                "libraryHeadClock": 1,
                "lastSyncAt": client["cursors"][0]["lastSyncAt"].as_str().unwrap(),
            }],
            "displayAlias": null,
            "displayName": register.spoke.spoke_name,
            "openConflictCount": 1,
        })
    );

    let (status, sync_peers) = resource_json_request(&app, "/api/v1/sync-peers", None).await;
    assert_eq!(status, StatusCode::OK);
    let mut flat_client = client.clone();
    flat_client["spokeName"] = spoke["spokeName"].clone();
    flat_client["spokeType"] = spoke["spokeType"].clone();
    flat_client["platform"] = spoke["platform"].clone();
    flat_client["trustLevel"] = spoke["trustLevel"].clone();
    assert_eq!(sync_peers, json!([flat_client]));

    for path in ["/api/v1/spokes", "/api/v1/sync-peers", "/api/v1/conflicts"] {
        assert_eq!(
            resource_json_request(&other_app, path, None).await,
            (StatusCode::OK, json!([]))
        );
        let response = app
            .clone()
            .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }
    for (query, code) in [
        ("state=unknown", "invalid_conflict_state"),
        ("libraryId=unknown", "library_id_invalid"),
        ("peerId=unknown", "peer_id_invalid"),
    ] {
        let (status, response) =
            resource_json_request(&app, &format!("/api/v1/conflicts?{query}"), None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(response["code"], code);
    }

    let filter = format!(
        "libraryId={}&peerId={}",
        library.library.id, register.peer.id
    );
    let (status, conflicts) =
        resource_json_request(&app, &format!("/api/v1/conflicts?{filter}"), None).await;
    assert_eq!(status, StatusCode::OK);
    let conflict = &conflicts[0];
    let conflict_id = conflict["id"].as_str().unwrap();
    assert_eq!(
        conflicts,
        json!([{
            "id": conflict_id,
            "peerId": register.peer.id,
            "browserFamily": "firefox",
            "peerName": "Workstation",
            "libraryId": library.library.id,
            "libraryName": "Daily library",
            "conflictType": "mapping_missing",
            "state": "open",
            "summary": conflict["summary"].as_str().unwrap(),
            "details": { "clientExternalId": "unmapped" },
            "createdAt": conflict["createdAt"].as_str().unwrap(),
            "resolvedAt": null,
            "resolvedBy": null,
            "resolution": null,
            "resolutionNote": null,
            "executedAction": null,
        }])
    );

    let resolve_path = format!("/api/v1/conflicts/{conflict_id}/resolve");
    let (status, body) = resource_json_request(
        &app,
        &resolve_path,
        Some(json!({ "resolution": "unknown" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "invalid_conflict_resolution");
    let request = json!({ "resolution": "keep_server", "note": "   ", "execute": true });
    let (status, body) =
        resource_json_request(&other_app, &resolve_path, Some(request.clone())).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["code"], "conflict_not_found");
    let (status, resolved) =
        resource_json_request(&app, &resolve_path, Some(request.clone())).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(resolved["state"], "resolved");
    assert!(resolved["resolvedAt"].is_string());
    assert_eq!(resolved["resolvedBy"], owner.to_string());
    assert_eq!(resolved["resolution"], "keep_server");
    assert_eq!(resolved["resolutionNote"], Value::Null);
    assert_eq!(
        resolved["executedAction"],
        json!({ "kind": "realign_cursor", "previousClock": 1, "targetClock": 0 })
    );
    assert_eq!(
        resolved["details"]["executedAction"],
        resolved["executedAction"]
    );
    assert!(
        !resolved["details"]
            .as_object()
            .unwrap()
            .contains_key("resolutionNote")
    );
    let (status, body) = resource_json_request(&app, &resolve_path, Some(request)).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "conflict_already_resolved");
    assert_eq!(
        resource_json_request(
            &app,
            &format!("/api/v1/conflicts?state=resolved&{filter}"),
            None
        )
        .await,
        (StatusCode::OK, json!([resolved])),
    );
    assert_eq!(
        resource_json_request(&app, "/api/v1/conflicts", None).await,
        (StatusCode::OK, json!([])),
    );

    let profiles = "/api/v1/sync-profiles";
    let mut scheduled_request = json!({
        "name": "Scheduled profile", "mode": "scheduled",
        "defaultDirection": "bidirectional", "conflictPolicy": "manual",
    });
    let (status, created) =
        resource_json_request(&app, profiles, Some(scheduled_request.clone())).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(created["scheduleIntervalMinutes"], 30);
    scheduled_request["scheduleIntervalMinutes"] = json!(i64::MAX);
    let (status, error) = resource_json_request(&app, profiles, Some(scheduled_request)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error["code"], "invalid_schedule_interval");
    let scheduled_id = created["id"].as_str().unwrap();
    let patch = |profile_id: &str, payload: Value| {
        let app = app.clone();
        let uri = format!("{profiles}/{profile_id}");
        async move {
            let response = app
                .oneshot(
                    Request::patch(uri)
                        .header(AUTHORIZATION, "Bearer test-token")
                        .header("content-type", "application/json")
                        .body(Body::from(payload.to_string()))
                        .unwrap(),
                )
                .await
                .unwrap();
            (response.status(), response_json(response).await)
        }
    };
    let (status, updated) = patch(scheduled_id, json!({"scheduleIntervalMinutes": 5})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["scheduleIntervalMinutes"], 5);
    let (status, error) = patch(&register.default_profile.id, json!({"mode": "scheduled"})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["code"], "last_enabled_manual_profile");

    let path = format!("{profiles}/{scheduled_id}/simulate");
    let simulation = json!({ "libraryId": library.library.id, "peerId": register.peer.id });
    let (status, output) = resource_json_request(&app, &path, Some(simulation.clone())).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(output["profileId"], scheduled_id);
    assert_eq!(output["nodes"][0]["matchedBy"], "default");
    assert_eq!(output["targetMatch"]["matched"], true);
    assert_eq!(output["targetMatch"]["score"], 0);
    assert_eq!(output["targetMatch"]["isSelectedProfile"], false);
    let (status, error) = resource_json_request(&other_app, &path, Some(simulation)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(error["code"], "profile_not_found");
    for (field, code) in [
        ("libraryId", "library_not_found"),
        ("peerId", "peer_not_found"),
    ] {
        let mut simulation = json!({ "libraryId": library.library.id });
        simulation[field] = json!(Uuid::now_v7());
        let (status, error) = resource_json_request(&app, &path, Some(simulation)).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(error["code"], code);
    }
}

async fn resource_json_request(
    app: &Router,
    path: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = Request::builder()
        .header("authorization", "Bearer test-token")
        .header("x-amagi-oidc-source", "primary")
        .uri(path);
    let body = match body {
        Some(value) => {
            request = request
                .method("POST")
                .header("content-type", "application/json");
            Body::from(value.to_string())
        }
        None => Body::empty(),
    };
    let response = app
        .clone()
        .oneshot(request.body(body).unwrap())
        .await
        .unwrap();
    (response.status(), response_json(response).await)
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
