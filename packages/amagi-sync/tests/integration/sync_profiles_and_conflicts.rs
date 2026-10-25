use amagi_bookmarks::{
    BookmarkService, CreateNodeRequest, DeleteNodeRequest, NodeType, UpdateNodeMetaRequest,
};
use amagi_db::{
    DatabaseService,
    entities::{audit_events, bookmark_nodes, peer_node_mappings, sync_conflicts, sync_cursors},
};
use amagi_sync::{
    ConflictResolution, CreateSyncProfileRequest, CreateSyncProfileRuleRequest,
    CreateSyncProfileTargetRequest, ResolveSyncConflictRequest, SimulateSyncProfileRequest,
    SyncConflictQuery, SyncError, SyncService, SyncSessionStartRequest, UpdateSyncProfileRequest,
};
use sea_orm::{ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, Set};
use serde_json::{Value, json};
use uuid::Uuid;

use super::sync_postgres::{
    create_normal_library, insert_user, owner_txn, register_peer, rls_services,
};

#[tokio::test]
async fn profile_updates_persist_the_schedule_and_protect_the_owner_and_last_manual_profile() {
    let (_postgres, _admin, database, sync, _) = rls_services().await;
    let owner = Uuid::now_v7();
    let foreign_owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    insert_user(&database, foreign_owner).await;

    let create = CreateSyncProfileRequest {
        name: "Scheduled profile".to_owned(),
        mode: "scheduled".to_owned(),
        schedule_interval_minutes: None,
        default_direction: "bidirectional".to_owned(),
        conflict_policy: "manual".to_owned(),
    };
    let scheduled = sync.create_profile(owner, &create).await.unwrap();
    assert_eq!(scheduled.mode, "scheduled");
    assert_eq!(scheduled.schedule_interval_minutes, Some(30));
    let id = scheduled.id.parse().unwrap();
    let client = register_peer(&sync, owner, "scheduled-profiles").await;
    assert_eq!(client.default_profile.mode, "manual");
    assert_eq!(client.default_profile.schedule_interval_minutes, None);
    let default = client.default_profile.id.parse().unwrap();
    let interval = 45;
    patch_profile(
        &sync,
        owner,
        id,
        json!({ "scheduleIntervalMinutes": interval }),
    )
    .await
    .unwrap();
    assert_eq!(
        patch_profile(&sync, owner, id, json!({ "name": "Renamed" }))
            .await
            .unwrap()
            .schedule_interval_minutes,
        Some(interval)
    );
    assert_eq!(
        patch_profile(&sync, owner, id, json!({ "scheduleIntervalMinutes": null }))
            .await
            .unwrap()
            .schedule_interval_minutes,
        Some(interval)
    );
    for patch in [json!({ "mode": "scheduled" }), json!({ "enabled": false })] {
        assert!(matches!(
            patch_profile(&sync, owner, default, patch).await,
            Err(SyncError::LastEnabledManualProfile)
        ));
    }
    assert!(matches!(
        patch_profile(
            &sync,
            foreign_owner,
            id,
            json!({ "scheduleIntervalMinutes": 120 })
        )
        .await,
        Err(SyncError::ProfileNotFound)
    ));

    for profile in sync.list_profile_details(owner).await.unwrap() {
        let family = if profile.id == scheduled.id {
            "chrome"
        } else {
            "firefox"
        };
        sync.create_profile_target(owner, profile.id.parse().unwrap(), &browser_target(family))
            .await
            .unwrap();
    }
    let mut session = SyncSessionStartRequest {
        peer_id: client.peer.id,
        preferred_profile_id: None,
    };
    let selected = sync.start_session(owner, &session).await.unwrap();
    assert_eq!(selected.selected_profile.id, scheduled.id);
    assert_eq!(
        selected.selected_profile.schedule_interval_minutes,
        Some(interval)
    );
    patch_profile(&sync, owner, id, json!({ "enabled": false }))
        .await
        .unwrap();
    assert_eq!(
        sync.start_session(owner, &session)
            .await
            .unwrap()
            .selected_profile
            .id,
        client.default_profile.id
    );
    session.preferred_profile_id = Some(scheduled.id.clone());
    assert!(matches!(
        sync.start_session(owner, &session).await,
        Err(SyncError::ProfileDisabled)
    ));
    assert_eq!(
        patch_profile(
            &sync,
            owner,
            id,
            json!({ "mode": "manual", "enabled": true })
        )
        .await
        .unwrap()
        .schedule_interval_minutes,
        None
    );
    assert_eq!(
        patch_profile(&sync, owner, default, json!({ "mode": "scheduled" }))
            .await
            .unwrap()
            .schedule_interval_minutes,
        Some(30)
    );
}

#[tokio::test]
async fn simulation_explains_live_tree_and_never_queries_vault_bookmarks_under_rls() {
    let (_postgres, admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    let other = Uuid::now_v7();
    insert_user(&database, owner).await;
    insert_user(&database, other).await;
    let client = register_peer(&sync, owner, "simulate").await;
    let foreign = register_peer(&sync, other, "simulate-foreign").await;
    let profile = client.default_profile.id.parse().unwrap();
    let tree = create_normal_library(&bookmarks, owner, "Simulated library").await;
    let library = tree.library.id.parse().unwrap();
    let root = tree.nodes[0].id.parse().unwrap();
    let work = create_node(&bookmarks, owner, library, root, "Work", None, "b").await;
    let first = create_node(
        &bookmarks,
        owner,
        library,
        root,
        "First",
        Some("https://first.test"),
        "a",
    )
    .await;
    let nested = create_node(&bookmarks, owner, library, work, "Private", None, "a").await;
    let hidden = create_node(
        &bookmarks,
        owner,
        library,
        nested,
        "Hidden",
        Some("https://hidden.test"),
        "a",
    )
    .await;
    let tagged = create_node(
        &bookmarks,
        owner,
        library,
        nested,
        "Pinned",
        Some("https://pinned.test"),
        "b",
    )
    .await;
    let deleted = create_node(
        &bookmarks,
        owner,
        library,
        nested,
        "Deleted",
        Some("https://deleted.test"),
        "c",
    )
    .await;
    bookmarks
        .update_node_meta(
            owner,
            tagged,
            &UpdateNodeMetaRequest {
                tags: Some(vec!["Pinned".to_owned()]),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    bookmarks
        .delete_node(owner, deleted, &DeleteNodeRequest { recursive: false })
        .await
        .unwrap();

    let mut profile_view = sync.list_profile_details(owner).await.unwrap().remove(0);
    let library_rule = profile_view.rules[0].id.clone();
    let mut rule_ids = Vec::new();
    for (rule_order, action, matcher_type, matcher_value) in [
        (3, "readonly", "folder_path", "/work/".to_owned()),
        (4, "exclude", "folder_id", nested.to_string()),
        (5, "include", "tag", "PINNED".to_owned()),
        (6, "include", "library_kind", "vault".to_owned()),
    ] {
        profile_view = sync
            .create_profile_rule(
                owner,
                profile,
                &CreateSyncProfileRuleRequest {
                    rule_order,
                    action: action.to_owned(),
                    matcher_type: matcher_type.to_owned(),
                    matcher_value,
                    options: json!({}),
                },
            )
            .await
            .unwrap();
        rule_ids.push(profile_view.rules.last().unwrap().id.clone());
    }
    sync.create_profile_target(owner, profile, &browser_target("chrome"))
        .await
        .unwrap();
    let request = SimulateSyncProfileRequest {
        library_id: library.to_string(),
        peer_id: Some(client.peer.id.clone()),
    };
    let response = serde_json::to_value(
        sync.simulate_profile(owner, profile, &request)
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(response["profileId"], json!(profile));
    assert_eq!(response["libraryProjection"], "include");
    assert_eq!(response["vaultExcluded"], false);
    assert_eq!(
        response["targetMatch"],
        json!({
            "peerId": client.peer.id, "matched": true, "score": 20, "isSelectedProfile": true,
        })
    );
    assert_eq!(
        response["summary"],
        json!({
            "totalNodes": 6, "includedCount": 3, "readonlyCount": 1, "excludedCount": 2,
        })
    );
    let nodes = response["nodes"].as_array().unwrap();
    for (node, (id, projection, rule_id, matcher, path)) in nodes.iter().zip([
        (root, "include", &library_rule, "library_kind", &[][..]),
        (first, "include", &library_rule, "library_kind", &[]),
        (work, "readonly", &rule_ids[0], "folder_path", &["Work"]),
        (
            nested,
            "exclude",
            &rule_ids[1],
            "folder_id",
            &["Work", "Private"],
        ),
        (
            hidden,
            "exclude",
            &rule_ids[1],
            "folder_id",
            &["Work", "Private"],
        ),
        (tagged, "include", &rule_ids[2], "tag", &["Work", "Private"]),
    ]) {
        assert_eq!(node["nodeId"], json!(id));
        assert_eq!(node["projection"], projection);
        assert_eq!(node["matchedRuleId"], json!(rule_id));
        assert_eq!(node["matchedBy"], matcher);
        assert_eq!(node["path"], json!(path));
    }
    assert_eq!(nodes[5]["tags"], json!(["pinned"]));
    assert_eq!(nodes[5]["url"], "https://pinned.test");
    assert!(matches!(
        sync.simulate_profile(other, profile, &request).await,
        Err(SyncError::ProfileNotFound)
    ));
    let foreign_library = create_normal_library(&bookmarks, other, "Foreign tree").await;
    assert!(matches!(
        sync.simulate_profile(
            owner,
            profile,
            &SimulateSyncProfileRequest {
                library_id: foreign_library.library.id,
                ..request.clone()
            }
        )
        .await,
        Err(SyncError::LibraryNotFound)
    ));

    let vault = bookmarks
        .create_vault_library(owner, "Vault")
        .await
        .unwrap();
    let vault_request = SimulateSyncProfileRequest {
        library_id: vault.library.id,
        ..request
    };
    let admin_connection = admin.connection().unwrap();
    admin_connection
        .execute_unprepared(
            "REVOKE SELECT ON bookmark_nodes, bookmark_meta FROM amagi_scoped_access",
        )
        .await
        .unwrap();
    let vault_result = serde_json::to_value(
        sync.simulate_profile(owner, profile, &vault_request)
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(vault_result["libraryProjection"], "excluded");
    assert_eq!(vault_result["vaultExcluded"], true);
    assert_eq!(vault_result["nodes"], json!([]));
    assert_eq!(
        vault_result["summary"],
        json!({
            "totalNodes": 0, "includedCount": 0, "readonlyCount": 0, "excludedCount": 0,
        })
    );
    assert!(matches!(
        sync.simulate_profile(
            owner,
            profile,
            &SimulateSyncProfileRequest {
                peer_id: Some(foreign.peer.id),
                ..vault_request.clone()
            }
        )
        .await,
        Err(SyncError::SyncPeerNotFound)
    ));
    let without_client = sync
        .simulate_profile(
            owner,
            profile,
            &SimulateSyncProfileRequest {
                peer_id: None,
                ..vault_request
            },
        )
        .await
        .unwrap();
    assert!(without_client.target_match.is_none());
}

#[tokio::test]
async fn executable_conflict_resolution_persists_safe_actions_and_audits_atomically_under_rls() {
    let (_postgres, admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    let other = Uuid::now_v7();
    insert_user(&database, owner).await;
    insert_user(&database, other).await;
    let register = register_peer(&sync, owner, "resolve-conflicts").await;
    let client: Uuid = register.peer.id.parse().unwrap();
    let another_client = register_peer(&sync, owner, "other-client")
        .await
        .peer
        .id
        .parse()
        .unwrap();
    let profile: Uuid = register.default_profile.id.parse().unwrap();
    let tree = create_normal_library(&bookmarks, owner, "Conflict library").await;
    let library: Uuid = tree.library.id.parse().unwrap();
    let root = tree.nodes[0].id.parse().unwrap();
    let folder = create_node(&bookmarks, owner, library, root, "Work", None, "a").await;
    let node = create_node(
        &bookmarks,
        owner,
        library,
        folder,
        "Private title",
        Some("https://private.test"),
        "a",
    )
    .await;
    let initial = bookmarks
        .tree(owner, library)
        .await
        .unwrap()
        .library
        .current_revision_clock;
    let txn = owner_txn(&database, owner).await;
    sync_cursors::ActiveModel {
        library_id: Set(library),
        peer_id: Set(client),
        last_applied_clock: Set(initial),
        ..Default::default()
    }
    .insert(&txn)
    .await
    .unwrap();
    for id in [client, another_client] {
        peer_node_mappings::ActiveModel {
            peer_id: Set(id),
            server_node_id: Set(node),
            client_external_id: Set("native-bookmark".to_owned()),
            ..Default::default()
        }
        .insert(&txn)
        .await
        .unwrap();
    }
    txn.commit().await.unwrap();

    let keep_server = insert_conflict(&database, owner, client, library, json!({})).await;
    let record_only = insert_conflict(&database, owner, client, library, json!({})).await;
    let duplicate = insert_conflict(
        &database,
        owner,
        client,
        library,
        json!({ "serverNodeId": node }),
    )
    .await;
    let keep_local = insert_conflict(
        &database,
        owner,
        client,
        library,
        json!({ "serverNodeId": node }),
    )
    .await;
    let exclude = insert_conflict(
        &database,
        owner,
        client,
        library,
        json!({ "folderId": folder, "profileId": profile }),
    )
    .await;
    let exclude_again = insert_conflict(
        &database,
        owner,
        client,
        library,
        json!({ "serverNodeId": folder }),
    )
    .await;
    let request = |resolution, execute| ResolveSyncConflictRequest {
        resolution,
        execute,
        note: Some("Private title https://private.test".to_owned()),
    };
    let vault = bookmarks
        .create_vault_library(owner, "Vault")
        .await
        .unwrap();
    let vault_conflict = insert_conflict(
        &admin,
        owner,
        client,
        vault.library.id.parse().unwrap(),
        json!({}),
    )
    .await;
    for execute in [false, true] {
        assert!(matches!(
            sync.resolve_conflict(
                owner,
                vault_conflict,
                &request(ConflictResolution::KeepServer, execute)
            )
            .await,
            Err(SyncError::ConflictNotFound)
        ));
    }
    let preserve = sync
        .resolve_conflict(
            owner,
            record_only,
            &request(ConflictResolution::KeepServer, false),
        )
        .await
        .unwrap();
    assert!(preserve.executed_action.is_none());
    assert!(preserve.details.get("executedAction").is_none());
    let txn = owner_txn(&database, owner).await;
    let cursor_before = sync_cursors::Entity::find_by_id((client, library))
        .one(&txn)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(cursor_before.last_applied_clock, initial);
    txn.rollback().await.unwrap();

    let duplicates_request = request(ConflictResolution::DuplicateBoth, true);
    assert!(matches!(
        sync.resolve_conflict(other, duplicate, &duplicates_request)
            .await,
        Err(SyncError::ConflictNotFound)
    ));
    let admin_connection = admin.connection().unwrap();
    admin_connection
        .execute_unprepared("REVOKE INSERT ON audit_events FROM amagi_scoped_access")
        .await
        .unwrap();
    assert!(matches!(
        sync.resolve_conflict(owner, duplicate, &duplicates_request)
            .await,
        Err(SyncError::DatabaseQuery {
            action: "audit sync conflict resolution"
        })
    ));
    let unchanged_tree = bookmarks.tree(owner, library).await.unwrap();
    assert_eq!(unchanged_tree.library.current_revision_clock, initial);
    assert_eq!(unchanged_tree.nodes.len(), 3);
    let txn = owner_txn(&database, owner).await;
    assert_eq!(
        sync_conflicts::Entity::find_by_id(duplicate)
            .one(&txn)
            .await
            .unwrap()
            .unwrap()
            .state,
        "open"
    );
    txn.rollback().await.unwrap();
    admin_connection
        .execute_unprepared("GRANT INSERT ON audit_events TO amagi_scoped_access")
        .await
        .unwrap();

    let resolved = sync
        .resolve_conflict(
            owner,
            keep_server,
            &request(ConflictResolution::KeepServer, true),
        )
        .await
        .unwrap();
    assert_eq!(
        resolved.executed_action,
        Some(json!({ "kind": "realign_cursor", "previousClock": initial, "targetClock": 0 }))
    );
    assert_eq!(
        resolved.details["executedAction"],
        resolved.executed_action.unwrap()
    );
    let txn = owner_txn(&database, owner).await;
    let cursor = sync_cursors::Entity::find_by_id((client, library))
        .one(&txn)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(cursor.last_applied_clock, 0);
    assert_eq!(cursor.last_sync_at, cursor_before.last_sync_at);
    txn.rollback().await.unwrap();

    let resolved = sync
        .resolve_conflict(owner, duplicate, &duplicates_request)
        .await
        .unwrap();
    let action = resolved.executed_action.unwrap();
    assert_eq!(action["kind"], "quarantine_folder_ready");
    let quarantine: Uuid = action["folderId"].as_str().unwrap().parse().unwrap();
    let copy: Uuid = action["copiedNodeId"].as_str().unwrap().parse().unwrap();
    let txn = owner_txn(&database, owner).await;
    let quarantine_node = bookmark_nodes::Entity::find_by_id(quarantine)
        .one(&txn)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(quarantine_node.parent_id, Some(root));
    assert_eq!(quarantine_node.title, "Amagi Conflicts");
    assert!(!quarantine_node.sort_key.is_empty());
    let copy_node = bookmark_nodes::Entity::find_by_id(copy)
        .one(&txn)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(copy_node.parent_id, Some(quarantine));
    assert_eq!(copy_node.title, "Private title (Conflict copy)");
    assert_eq!(copy_node.url.as_deref(), Some("https://private.test"));
    txn.rollback().await.unwrap();
    let revisions = bookmarks
        .revisions(owner, library, initial, 10)
        .await
        .unwrap()
        .revisions;
    assert_eq!(
        revisions
            .iter()
            .map(|rev| (&*rev.op_type, rev.logical_clock))
            .collect::<Vec<_>>(),
        [("node.create", initial + 1), ("node.create", initial + 2)]
    );

    let no_bookmark = insert_conflict(
        &database,
        owner,
        client,
        library,
        json!({ "serverNodeId": folder }),
    )
    .await;
    let resolved = sync
        .resolve_conflict(owner, no_bookmark, &duplicates_request)
        .await
        .unwrap();
    assert_eq!(
        resolved.executed_action,
        Some(
            json!({ "kind": "quarantine_folder_ready", "folderId": quarantine, "copiedNodeId": null })
        )
    );
    assert_eq!(
        bookmarks
            .tree(owner, library)
            .await
            .unwrap()
            .library
            .current_revision_clock,
        initial + 2
    );
    assert!(matches!(
        sync.resolve_conflict(owner, duplicate, &duplicates_request)
            .await,
        Err(SyncError::ConflictAlreadyResolved)
    ));

    let exclusion = request(ConflictResolution::SkipOrExclude, true);
    let (first, second) = tokio::join!(
        sync.resolve_conflict(owner, exclude, &exclusion),
        sync.resolve_conflict(owner, exclude_again, &exclusion)
    );
    let action = first.unwrap().executed_action.unwrap();
    assert_eq!(second.unwrap().executed_action, Some(action.clone()));
    assert_eq!(action["kind"], "exclude_rule_added");
    assert_eq!(action["profileId"], json!(profile));
    assert_eq!(action["folderId"], json!(folder));
    let profiles = sync.list_profile_details(owner).await.unwrap();
    let rules = &profiles[0].rules;
    assert_eq!(rules.len(), 3);
    assert_eq!(action["ruleId"], rules[2].id);
    assert_eq!(rules[2].action, "exclude");
    assert_eq!(rules[2].matcher_type, "folder_id");
    assert_eq!(rules[2].matcher_value, folder.to_string());

    let resolved = sync
        .resolve_conflict(
            owner,
            keep_local,
            &request(ConflictResolution::KeepLocal, true),
        )
        .await
        .unwrap();
    assert_eq!(
        resolved.executed_action,
        Some(json!({ "kind": "cleared_mapping", "clearedCount": 1 }))
    );
    let txn = owner_txn(&database, owner).await;
    for (id, present) in [(client, false), (another_client, true)] {
        assert_eq!(
            peer_node_mappings::Entity::find_by_id((id, node))
                .one(&txn)
                .await
                .unwrap()
                .is_some(),
            present
        );
    }
    txn.rollback().await.unwrap();

    for (resolution, reason) in [
        (ConflictResolution::KeepServer, "no_cursor_to_realign"),
        (ConflictResolution::SkipOrExclude, "no_excludable_folder"),
        (ConflictResolution::KeepLocal, "no_mapping_target"),
    ] {
        let id = insert_conflict(&database, owner, another_client, library, json!({})).await;
        let resolved = sync
            .resolve_conflict(owner, id, &request(resolution, true))
            .await
            .unwrap();
        assert_eq!(
            resolved.executed_action,
            Some(json!({ "kind": "noop_recorded", "reason": reason }))
        );
    }

    let listed = sync
        .list_conflicts(
            owner,
            &SyncConflictQuery {
                state: Some("resolved".to_owned()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(listed.len(), 10);
    let txn = owner_txn(&database, owner).await;
    let audits = audit_events::Entity::find()
        .filter(audit_events::Column::EventType.eq("sync.conflict.resolved"))
        .all(&txn)
        .await
        .unwrap();
    assert_eq!(audits.len(), listed.len());
    for conflict in &listed {
        let audit = audits
            .iter()
            .find(|event| event.payload_json["conflictId"] == conflict.id)
            .unwrap();
        let kind = conflict
            .executed_action
            .as_ref()
            .and_then(|action| action["kind"].as_str());
        assert_eq!(
            audit.payload_json,
            json!({
                "conflictId": conflict.id,
                "resolution": conflict.resolution,
                "executed": conflict.executed_action.is_some(),
                "executedActionKind": kind,
            })
        );
    }
    txn.rollback().await.unwrap();
}

async fn insert_conflict(
    database: &DatabaseService,
    owner: Uuid,
    client: Uuid,
    library: Uuid,
    details: Value,
) -> Uuid {
    let txn = owner_txn(database, owner).await;
    let conflict = sync_conflicts::ActiveModel {
        peer_id: Set(client),
        library_id: Set(library),
        conflict_type: Set("projection_violation".to_owned()),
        state: Set("open".to_owned()),
        summary: Set("Conflicting changes".to_owned()),
        details_json: Set(details),
        ..Default::default()
    }
    .insert(&txn)
    .await
    .unwrap();
    txn.commit().await.unwrap();
    conflict.id
}

async fn patch_profile(
    sync: &SyncService,
    owner: Uuid,
    profile: Uuid,
    patch: Value,
) -> Result<amagi_sync::SyncProfileDetailView, SyncError> {
    let request: UpdateSyncProfileRequest = serde_json::from_value(patch).unwrap();
    sync.update_profile(owner, profile, &request).await
}

fn browser_target(family: &str) -> CreateSyncProfileTargetRequest {
    CreateSyncProfileTargetRequest {
        platform: None,
        spoke_type: None,
        spoke_id: None,
        browser_family: Some(family.to_owned()),
        peer_id: None,
    }
}

async fn create_node(
    bookmarks: &BookmarkService,
    owner: Uuid,
    library: Uuid,
    parent: Uuid,
    title: &str,
    url: Option<&str>,
    sort_key: &str,
) -> Uuid {
    bookmarks
        .create_node(
            owner,
            library,
            &CreateNodeRequest {
                node_type: if url.is_some() {
                    NodeType::Bookmark
                } else {
                    NodeType::Folder
                },
                parent_id: Some(parent),
                title: title.to_owned(),
                url: url.map(str::to_owned),
                sort_key: Some(sort_key.to_owned()),
            },
        )
        .await
        .unwrap()
        .id
        .parse()
        .unwrap()
}
