use super::*;
use amagi_db::entities::{
    bookmark_meta, bookmark_nodes, libraries, library_heads, node_revisions, peer_node_mappings,
    spokes, sync_binding_observations, sync_conflicts, sync_cursors, sync_merge_plans,
    sync_peer_bindings, sync_peers, sync_profiles,
};
use sea_orm::{
    ColumnTrait,
    sea_query::{IntoIden, Query},
};

#[tokio::test]
async fn library_lifecycle_clears_foreign_keys_and_preserves_audit_under_postgres_rls() {
    let (_postgres, admin, state, owner, other) = rls_state().await;
    let app = app_for(&state, owner);
    let foreign_app = app_for(&state, other);
    let (library, root) = normal_library(&app, "Original").await;
    let path = format!("{LIBRARIES}/{library}");
    let folder = create_test_node(&app, &library, &root, "Folder", None, Value::Null).await;
    let node = create_test_node(
        &app,
        &library,
        &folder,
        "Bookmark",
        Some("https://example.test"),
        json!({"tags":["sample"]}),
    )
    .await;

    for (method, body) in [
        ("PATCH", json!({"name":"Foreign"})),
        ("DELETE", Value::Null),
    ] {
        assert_error(&foreign_app, method, &path, body, 404, "library_not_found").await;
    }
    for name in [" ".to_owned(), "界".repeat(121), "\0".to_owned()] {
        assert_error(
            &app,
            "PATCH",
            &path,
            json!({"name":name}),
            400,
            "invalid_request",
        )
        .await;
    }
    let view = call(&app, "PATCH", &path, json!({"name":"  Renamed  "}), 200).await;
    assert_eq!(view["name"], "Renamed");
    assert_eq!(view["currentRevisionClock"], 3);
    assert_eq!(view.as_object().unwrap().len(), 6);
    let history = events_of_type(&app, "library.updated").await;
    assert_eq!(history.len(), 1);
    assert_eq!(history[0]["libraryId"], library);
    assert_eq!(
        history[0]["payload"],
        json!({"libraryId":library,"kind":"normal"})
    );
    let protected = call(&app, "DELETE", &path, Value::Null, 409).await;
    assert_eq!(protected["code"], "last_normal_library");
    assert_eq!(
        protected["message"],
        "each user must retain at least one normal library"
    );

    let (retained, _) = normal_library(&app, "Retain").await;
    let [library_id, root_id, folder_id, node_id] =
        [&library, &root, &folder, &node].map(|id| Uuid::parse_str(id).unwrap());
    let binding =
        seed_library_dependents(&state, owner, library_id, root_id, folder_id, node_id).await;
    assert_eq!(
        call(&app, "DELETE", &path, Value::Null, 200).await,
        json!({"deleted":true,"id":library})
    );
    assert_error(&app, "DELETE", &path, Value::Null, 404, "library_not_found").await;
    let history_after = events_of_type(&app, "library.updated").await;
    assert_eq!(history_after[0]["id"], history[0]["id"]);
    assert!(history_after[0]["libraryId"].is_null());
    assert_eq!(history_after[0]["payload"], history[0]["payload"]);
    let deleted = events_of_type(&app, "library.deleted").await;
    assert_eq!(deleted.len(), 1);
    assert!(deleted[0]["libraryId"].is_null());
    assert_eq!(
        deleted[0]["payload"],
        json!({"libraryId":library,"kind":"normal"})
    );
    assert_library_dependents_deleted(&admin, library_id, root_id, folder_id, node_id, binding)
        .await;
    assert_eq!(
        call(&app, "GET", LIBRARIES, Value::Null, 200).await[0]["id"],
        retained
    );

    let (another, _) = normal_library(&app, "Concurrent").await;
    let left_path = format!("{LIBRARIES}/{retained}");
    let right_path = format!("{LIBRARIES}/{another}");
    let (left, right) = tokio::join!(
        deletion_status(&app, &left_path),
        deletion_status(&app, &right_path),
    );
    assert!(matches!(
        (left.as_u16(), right.as_u16()),
        (200, 409) | (409, 200)
    ));
}

async fn seed_library_dependents(
    state: &AppState,
    owner: Uuid,
    library_id: Uuid,
    root_id: Uuid,
    _folder_id: Uuid,
    node_id: Uuid,
) -> Uuid {
    let spoke = Uuid::now_v7();
    let client = Uuid::now_v7();
    let profile = Uuid::now_v7();
    let binding = Uuid::now_v7();
    let owner_txn = state.database.connection().unwrap().begin().await.unwrap();
    set_current_user_id(&owner_txn, CurrentUserId::new(owner))
        .await
        .unwrap();
    let expires_at = (Utc::now() + chrono::Duration::minutes(1)).fixed_offset();
    spokes::ActiveModel {
        id: Set(spoke),
        user_id: Set(owner),
        client_app: Set("amagi-extension".into()),
        installation_id: Set(spoke),
        spoke_name: Set("Desktop".into()),
        spoke_type: Set("desktop".into()),
        platform: Set("linux".into()),
        trust_level: Set("trusted".into()),
        ..Default::default()
    }
    .insert(&owner_txn)
    .await
    .unwrap();
    sync_peers::ActiveModel {
        id: Set(client),
        spoke_id: Set(Some(spoke)),
        owner_user_id: Set(owner),
        last_known_name: Set("Desktop".into()),
        last_observed_browser_family: Set("chrome".into()),
        local_store_key: Set(Some("bookmarks".into())),
        ..Default::default()
    }
    .insert(&owner_txn)
    .await
    .unwrap();
    use node_revisions::Column as Revision;
    use sync_cursors::Column as Cursor;
    owner_txn
        .execute(
            Query::insert()
                .into_table(sync_cursors::Entity)
                .columns([Cursor::PeerId, Cursor::LibraryId, Cursor::LastAppliedClock])
                .select_from(
                    Query::select()
                        .expr(client)
                        .expr(library_id)
                        .column(Revision::LogicalClock)
                        .from(node_revisions::Entity)
                        .and_where(Revision::NodeId.eq(node_id))
                        .take(),
                )
                .unwrap(),
        )
        .await
        .unwrap();
    peer_node_mappings::ActiveModel {
        peer_id: Set(client),
        server_node_id: Set(node_id),
        client_external_id: Set("browser-node".into()),
        ..Default::default()
    }
    .insert(&owner_txn)
    .await
    .unwrap();
    sync_conflicts::ActiveModel {
        peer_id: Set(client),
        library_id: Set(library_id),
        conflict_type: Set("mapping_missing".into()),
        state: Set("open".into()),
        summary: Set("Example".into()),
        details_json: Set(json!({})),
        ..Default::default()
    }
    .insert(&owner_txn)
    .await
    .unwrap();
    sync_profiles::ActiveModel {
        id: Set(profile),
        user_id: Set(owner),
        name: Set("Manual".into()),
        mode: Set("manual".into()),
        default_direction: Set("bidirectional".into()),
        conflict_policy: Set("manual".into()),
        ..Default::default()
    }
    .insert(&owner_txn)
    .await
    .unwrap();
    sync_peer_bindings::ActiveModel {
        id: Set(binding),
        owner_user_id: Set(owner),
        peer_id: Set(client),
        library_id: Set(library_id),
        profile_id: Set(Some(profile)),
        remote_subtree_root_id: Set(root_id),
        local_anchor_external_id: Set("bar".into()),
        ..Default::default()
    }
    .insert(&owner_txn)
    .await
    .unwrap();
    sync_binding_observations::ActiveModel {
        binding_id: Set(binding),
        owner_user_id: Set(owner),
        ..Default::default()
    }
    .insert(&owner_txn)
    .await
    .unwrap();
    sync_merge_plans::ActiveModel {
        browser_family_snapshot: Set("chrome".into()),
        resolved_name_snapshot: Set("Desktop".into()),
        owner_user_id: Set(owner),
        binding_id: Set(binding),
        peer_id: Set(client),
        library_id: Set(library_id),
        profile_id: Set(profile),
        direction: Set("bidirectional".into()),
        base_clock: Set(0),
        remote_clock: Set(3),
        status: Set("ready".into()),
        inputs_json: Set(json!({})),
        plan_json: Set(json!({})),
        expires_at: Set(expires_at),
        ..Default::default()
    }
    .insert(&owner_txn)
    .await
    .unwrap();
    owner_txn.commit().await.unwrap();
    binding
}

async fn assert_library_dependents_deleted(
    admin: &AppState,
    library_id: Uuid,
    root_id: Uuid,
    folder_id: Uuid,
    node_id: Uuid,
    binding: Uuid,
) {
    let db = admin.database.connection().unwrap();
    for (table, predicate) in [
        (
            libraries::Entity.into_iden(),
            libraries::Column::Id.eq(library_id),
        ),
        (
            library_heads::Entity.into_iden(),
            library_heads::Column::LibraryId.eq(library_id),
        ),
        (
            bookmark_nodes::Entity.into_iden(),
            bookmark_nodes::Column::LibraryId.eq(library_id),
        ),
        (
            bookmark_meta::Entity.into_iden(),
            bookmark_meta::Column::NodeId.is_in([root_id, folder_id, node_id]),
        ),
        (
            node_revisions::Entity.into_iden(),
            node_revisions::Column::LibraryId.eq(library_id),
        ),
        (
            peer_node_mappings::Entity.into_iden(),
            peer_node_mappings::Column::ServerNodeId.eq(node_id),
        ),
        (
            sync_cursors::Entity.into_iden(),
            sync_cursors::Column::LibraryId.eq(library_id),
        ),
        (
            sync_conflicts::Entity.into_iden(),
            sync_conflicts::Column::LibraryId.eq(library_id),
        ),
        (
            sync_merge_plans::Entity.into_iden(),
            sync_merge_plans::Column::LibraryId.eq(library_id),
        ),
        (
            sync_peer_bindings::Entity.into_iden(),
            sync_peer_bindings::Column::LibraryId.eq(library_id),
        ),
        (
            sync_binding_observations::Entity.into_iden(),
            sync_binding_observations::Column::BindingId.eq(binding),
        ),
    ] {
        let row = db
            .query_one(
                Query::select()
                    .expr(1)
                    .from(table.clone())
                    .and_where(predicate)
                    .limit(1),
            )
            .await
            .unwrap();
        assert!(row.is_none(), "found a remaining row in {table}");
    }
}

#[tokio::test]
async fn recursive_restore_and_all_batch_actions_are_atomic_under_postgres_rls() {
    let (_postgres, _admin, state, owner, other) = rls_state().await;
    let app = app_for(&state, owner);
    let (library, root) = normal_library(&app, "Batch").await;
    let (other_library, foreign_root) = normal_library(&app_for(&state, other), "Foreign").await;
    let (_, same_owner_root) = normal_library(&app, "Other library").await;
    let folder = create_test_node(&app, &library, &root, "Folder", None, Value::Null).await;
    let nested = create_test_node(&app, &library, &folder, "Nested", None, Value::Null).await;
    let first = create_test_node(
        &app,
        &library,
        &nested,
        "First",
        Some("https://example.test/first"),
        json!({"tags":["old"]}),
    )
    .await;
    let second = create_test_node(
        &app,
        &library,
        &nested,
        "Second",
        Some("https://example.test/second"),
        json!({"tags":(0..32).map(|i| format!("tag{i}")).collect::<Vec<_>>()}),
    )
    .await;
    let tree_path = format!("{LIBRARIES}/{library}/tree");
    let revision_path = format!("{LIBRARIES}/{library}/revisions");
    let folder_restore = format!("{NODES}/{folder}/restore");
    let nested_restore = format!("{NODES}/{nested}/restore");
    let batch =
        |ids: Value, action: Value| json!({"libraryId":library,"nodeIds":ids,"action":action});

    assert_error(
        &app,
        "POST",
        BATCH,
        json!({"libraryId":other_library,"nodeIds":[foreign_root],"action":{"type":"delete"}}),
        404,
        "library_not_found",
    )
    .await;
    let invalid = [
        (json!([]), json!({"type":"delete"}), 400, "invalid_request"),
        (
            json!((0..201).map(|_| Uuid::now_v7()).collect::<Vec<_>>()),
            json!({"type":"delete"}),
            400,
            "invalid_request",
        ),
        (
            json!([first, same_owner_root]),
            json!({"type":"delete"}),
            404,
            "node_not_found",
        ),
        (
            json!([first, Uuid::now_v7()]),
            json!({"type":"delete"}),
            404,
            "node_not_found",
        ),
        (
            json!([root]),
            json!({"type":"delete"}),
            400,
            "root_node_immutable",
        ),
        (
            json!([root]),
            json!({"type":"move","parentId":folder}),
            400,
            "root_node_immutable",
        ),
        (
            json!([folder]),
            json!({"type":"move","parentId":nested}),
            400,
            "invalid_parent",
        ),
        (
            json!([first]),
            json!({"type":"move","parentId":same_owner_root}),
            400,
            "invalid_parent",
        ),
        (
            json!([first]),
            json!({"type":"move","parentId":second}),
            400,
            "invalid_parent",
        ),
        (
            json!([folder]),
            json!({"type":"delete"}),
            400,
            "non_empty_folder_requires_recursive",
        ),
        (
            json!([first, nested]),
            json!({"type":"add_tags","tags":["new"]}),
            400,
            "invalid_node_type",
        ),
        (
            json!([first]),
            json!({"type":"add_tags","tags":[" "]}),
            400,
            "invalid_request",
        ),
        (
            json!([first]),
            json!({"type":"remove_tags","tags":["界".repeat(49)]}),
            400,
            "invalid_request",
        ),
        (
            json!([first, second]),
            json!({"type":"add_tags","tags":["overflow"]}),
            400,
            "invalid_request",
        ),
    ];
    for (ids, action, status, code) in invalid {
        assert_error(&app, "POST", BATCH, batch(ids, action), status, code).await;
    }
    assert_eq!(
        call(&app, "GET", &tree_path, Value::Null, 200).await["library"]["currentRevisionClock"],
        5
    );
    assert_eq!(
        call(&app, "GET", &format!("{NODES}/{first}"), Value::Null, 200).await["node"]["meta"]["tags"],
        json!(["old"])
    );
    assert!(
        events_of_type(&app, "bookmark.batch.update")
            .await
            .is_empty()
    );

    let deleted = call(
        &app,
        "POST",
        BATCH,
        batch(
            json!([first, folder, folder]),
            json!({"type":"delete","recursive":true}),
        ),
        200,
    )
    .await;
    assert_eq!(deleted["affectedCount"], 4);
    assert_eq!(deleted["nodes"][0]["id"], first);
    assert_eq!(deleted["nodes"][1]["id"], folder);
    assert_eq!(deleted["nodes"].as_array().unwrap().len(), 2);
    assert_error(
        &app,
        "POST",
        &nested_restore,
        json!({}),
        400,
        "invalid_parent",
    )
    .await;
    assert_error(
        &app,
        "POST",
        BATCH,
        batch(json!([nested]), json!({"type":"restore"})),
        400,
        "invalid_parent",
    )
    .await;
    assert_error(
        &app,
        "POST",
        BATCH,
        batch(json!([first]), json!({"type":"move","parentId":root})),
        400,
        "invalid_request",
    )
    .await;

    let only_folder = call(&app, "POST", &folder_restore, Value::Null, 200).await;
    assert_eq!(only_folder["isDeleted"], false);
    assert_error(
        &app,
        "GET",
        &format!("{NODES}/{nested}"),
        Value::Null,
        404,
        "node_not_found",
    )
    .await;
    let empty_json = Request::builder()
        .method("POST")
        .uri(&folder_restore)
        .header(header::AUTHORIZATION, "Bearer test")
        .header("x-amagi-oidc-source", "test")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::empty())
        .unwrap();
    assert_eq!(response(&app, empty_json, 200).await["id"], folder);
    let response = call(
        &app,
        "POST",
        &folder_restore,
        json!({"recursive":true}),
        200,
    )
    .await;
    assert_eq!(response["id"], folder);
    let feed = call(
        &app,
        "GET",
        &format!("{revision_path}?afterClock=9"),
        Value::Null,
        200,
    )
    .await;
    let restored: Vec<_> = feed["revisions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["nodeId"].clone())
        .collect();
    assert_eq!(
        restored,
        vec![json!(folder), json!(nested), json!(first), json!(second)]
    );
    assert_eq!(feed["toClock"], 13);

    call(
        &app,
        "POST",
        &format!("{NODES}/{folder}/delete"),
        json!({"recursive":true}),
        200,
    )
    .await;
    let restored = call(
        &app,
        "POST",
        BATCH,
        batch(json!([first, nested, folder]), json!({"type":"restore"})),
        200,
    )
    .await;
    assert_eq!(restored["affectedCount"], 3);
    assert_eq!(restored["nodes"][0]["id"], first);
    assert_eq!(restored["nodes"][2]["id"], folder);
    let restored = call(
        &app,
        "POST",
        BATCH,
        batch(json!([folder]), json!({"type":"restore","recursive":true})),
        200,
    )
    .await;
    assert_eq!(restored["affectedCount"], 1);

    for (action, field, expected) in [
        (
            json!({"type":"move","parentId":root}),
            "parentId",
            json!(root),
        ),
        (
            json!({"type":"remove_tags","tags":[" OLD "," TAG0 "]}),
            "tags",
            json!([]),
        ),
        (
            json!({"type":"add_tags","tags":[" RUST ","rust",""]}),
            "tags",
            json!(["rust"]),
        ),
        (
            json!({"type":"set_starred","starred":true}),
            "starred",
            json!(true),
        ),
    ] {
        let response = call(
            &app,
            "POST",
            BATCH,
            batch(json!([first, second, first]), action.clone()),
            200,
        )
        .await;
        assert_eq!(response["libraryId"], library);
        assert_eq!(response["action"], action["type"]);
        assert_eq!(response["affectedCount"], 2);
        assert_eq!(response["nodes"][0]["id"], first);
        assert_eq!(response["nodes"][1]["id"], second);
        let node = &response["nodes"][0];
        let value = if field == "parentId" {
            &node[field]
        } else {
            &node["meta"][field]
        };
        assert_eq!(value, &expected);
    }
    let events = events_of_type(&app, "bookmark.batch.update").await;
    assert_eq!(events.len(), 7);
    for event in &events {
        assert_eq!(event["libraryId"], library);
        assert_eq!(event["payload"].as_object().unwrap().len(), 3);
    }
    assert!(events.iter().any(|event| event["payload"]
        == json!({
            "action":"delete", "requestedCount":2, "affectedCount":4
        })));
}

#[tokio::test]
async fn duplicates_and_merge_obey_ordering_metadata_and_vault_gates_under_rls() {
    let (_postgres, admin, state, owner, other) = rls_state().await;
    let app = app_for(&state, owner);
    let (library, root) = normal_library(&app, "Reading").await;
    let folder = create_test_node(&app, &library, &root, "Nested", None, Value::Null).await;
    let url = "https://example.test/article";
    let keep = create_test_node(
        &app,
        &library,
        &root,
        "Keep",
        Some(url),
        json!({"tags":["first"]}),
    )
    .await;
    let rich = create_test_node(
        &app,
        &library,
        &folder,
        "Rich",
        Some("HTTPS://EXAMPLE.TEST:443/article"),
        json!({
            "tags": (0..35).map(|i| format!("tag{i}")).collect::<Vec<_>>(),
            "description":"Earliest note","readingState":"reading"
        }),
    )
    .await;
    let starred = create_test_node(
        &app,
        &library,
        &root,
        "Starred",
        Some(url),
        json!({
            "tags":["other"], "starred":true, "description":"Later note","readingState":"archived"
        }),
    )
    .await;
    let unrelated = create_test_node(
        &app,
        &library,
        &folder,
        "Other URL",
        Some("https://example.test/a"),
        Value::Null,
    )
    .await;
    let unrelated_copy = create_test_node(
        &app,
        &library,
        &root,
        "Other copy",
        Some("https://example.test/a"),
        json!({"starred":true}),
    )
    .await;
    let tombstone =
        create_test_node(&app, &library, &root, "Deleted", Some(url), Value::Null).await;
    call(
        &app,
        "POST",
        &format!("{NODES}/{tombstone}/delete"),
        json!({"recursive":false}),
        200,
    )
    .await;
    let path = format!("{LIBRARIES}/{library}/duplicates");
    let merge_path = format!("{path}/merge");
    let result = call(&app, "GET", &path, Value::Null, 200).await;
    assert_eq!(result["libraryId"], library);
    assert_eq!(result["totalGroups"], 2);
    assert_eq!(result["totalDuplicateNodes"], 5);
    let group = &result["groups"][0];
    assert_eq!(group["normalizedUrl"], url);
    assert_eq!(group["suggestedKeepNodeId"], starred);
    assert_eq!(group["items"][0]["node"]["id"], keep);
    assert_eq!(group["items"][1]["node"]["id"], rich);
    assert_eq!(group["items"][1]["path"], json!(["Reading", "Nested"]));
    assert_eq!(group["items"][2]["node"]["id"], starred);

    for ids in [
        json!([]),
        json!([keep]),
        json!([rich, unrelated]),
        json!([tombstone]),
        json!([folder]),
    ] {
        assert_error(
            &app,
            "POST",
            &merge_path,
            json!({"keepNodeId":keep,"removeNodeIds":ids,"mergeMeta":true}),
            400,
            "invalid_request",
        )
        .await;
    }
    assert_error(
        &app,
        "POST",
        &merge_path,
        json!({"keepNodeId":keep,"removeNodeIds":[Uuid::now_v7()],"mergeMeta":true}),
        404,
        "node_not_found",
    )
    .await;
    assert_error(
        &app_for(&state, other),
        "GET",
        &path,
        Value::Null,
        404,
        "library_not_found",
    )
    .await;
    assert_eq!(call(&app, "GET", &path, Value::Null, 200).await, result);

    let result = call(
        &app,
        "POST",
        &merge_path,
        json!({
            "keepNodeId":keep,"removeNodeIds":[starred,rich,rich],"mergeMeta":true
        }),
        200,
    )
    .await;
    assert_eq!(result["removedNodeIds"], json!([starred, rich]));
    assert_eq!(result["keepNode"]["id"], keep);
    let meta = &result["keepNode"]["meta"];
    assert_eq!(meta["tags"].as_array().unwrap().len(), 32);
    assert_eq!(meta["tags"][0], "first");
    assert_eq!(meta["tags"][1], "other");
    assert_eq!(meta["tags"][2], "tag0");
    assert_eq!(meta["description"], "Earliest note");
    assert_eq!(meta["readingState"], "reading");
    assert_eq!(meta["starred"], true);
    for id in [&starred, &rich] {
        assert_error(
            &app,
            "GET",
            &format!("{NODES}/{id}"),
            Value::Null,
            404,
            "node_not_found",
        )
        .await;
    }
    let untouched = call(
        &app,
        "POST",
        &merge_path,
        json!({
            "keepNodeId":unrelated,"removeNodeIds":[unrelated_copy],"mergeMeta":false
        }),
        200,
    )
    .await;
    assert_eq!(untouched["keepNode"]["meta"]["starred"], false);
    assert_eq!(
        call(&app, "GET", &path, Value::Null, 200).await["totalGroups"],
        0
    );
    let events = events_of_type(&app, "bookmark.duplicates.merge").await;
    assert_eq!(events.len(), 2);
    assert!(events.iter().any(|event| event["payload"]
        == json!({
            "keepNodeId":keep,"removedCount":2,"mergeMeta":true
        })));

    let vault = call(&app, "POST", VAULTS, json!({"name":"Private"}), 201).await;
    let vault = vault["id"].as_str().unwrap();
    let vault_path = format!("{VAULTS}/{vault}");
    const VAULT_BATCH: &str = "/api/v1/vault/nodes/batch";
    let vault_duplicates = format!("{vault_path}/duplicates");
    let vault_merge = format!("{vault_duplicates}/merge");
    let merge = json!({"keepNodeId":keep,"removeNodeIds":[rich],"mergeMeta":true});
    let batch = json!({"libraryId":vault,"nodeIds":[keep],"action":{"type":"delete"}});
    for (method, path, body) in [
        (
            "PATCH",
            vault_path.as_str(),
            json!({"name":"Renamed Private"}),
        ),
        ("DELETE", vault_path.as_str(), Value::Null),
        ("GET", vault_duplicates.as_str(), Value::Null),
        ("POST", vault_merge.as_str(), merge),
        ("POST", VAULT_BATCH, batch),
    ] {
        assert_error(&app, method, path, body, 403, "vault_unlock_required").await;
    }
    let db = admin.database.connection().unwrap();
    let session = vault_unlock_sessions::ActiveModel {
        user_id: Set(owner),
        library_id: Set(Uuid::parse_str(vault).unwrap()),
        auth_context_json: Set(json!({"authMethod":"webauthn","vaultContext":VAULT_CONTEXT})),
        expires_at: Set((Utc::now() + chrono::TimeDelta::minutes(1)).fixed_offset()),
        ..Default::default()
    }
    .insert(db)
    .await
    .unwrap();
    let renamed = call(
        &app,
        "PATCH",
        &vault_path,
        json!({"name":" Renamed Private "}),
        200,
    )
    .await;
    assert_eq!(renamed["name"], "Renamed Private");
    let rename_audit = events_of_type(&app, "library.updated").await;
    assert_eq!(rename_audit[0]["libraryId"], vault);
    assert!(rename_audit[0]["libraryName"].is_null());
    let tree = call(&app, "GET", &format!("{vault_path}/tree"), Value::Null, 200).await;
    let vault_root = tree["nodes"][0]["id"].as_str().unwrap();
    let create_private = async |title: &str| {
        call(
            &app,
            "POST",
            &format!("{vault_path}/nodes"),
            json!({"parentId":vault_root,"title":title,"nodeType":"bookmark","url":url}),
            201,
        )
        .await["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let private_keep = create_private("Private keep").await;
    let private_remove = create_private("Private remove").await;
    call(
        &app,
        "POST",
        VAULT_BATCH,
        json!({"libraryId":vault,"nodeIds":[private_keep,keep],"action":{"type":"delete"}}),
        404,
    )
    .await;
    assert_eq!(
        call(&app, "GET", &vault_duplicates, Value::Null, 200).await["totalDuplicateNodes"],
        2
    );
    assert_eq!(call(&app, "POST", VAULT_BATCH, json!({
        "libraryId":vault,"nodeIds":[private_keep],"action":{"type":"set_starred","starred":true}
    }), 200).await["affectedCount"], 1);
    assert_eq!(
        call(
            &app,
            "POST",
            &vault_merge,
            json!({
                "keepNodeId":private_keep,"removeNodeIds":[private_remove],"mergeMeta":true
            }),
            200
        )
        .await["removedNodeIds"],
        json!([private_remove])
    );
    assert_eq!(
        call(&app, "DELETE", &vault_path, Value::Null, 200).await,
        json!({"deleted":true,"id":vault})
    );
    assert!(
        vault_unlock_sessions::Entity::find_by_id(session.id)
            .one(db)
            .await
            .unwrap()
            .is_none()
    );
    let rename_audit = events_of_type(&app, "library.updated").await;
    assert_eq!(
        rename_audit[0]["payload"],
        json!({"libraryId":vault,"kind":"vault"})
    );
    assert!(rename_audit[0]["libraryId"].is_null());
    let delete_audit = events_of_type(&app, "library.deleted").await;
    assert_eq!(
        delete_audit[0]["payload"],
        json!({"libraryId":vault,"kind":"vault"})
    );
    assert!(delete_audit[0]["libraryId"].is_null());
}
