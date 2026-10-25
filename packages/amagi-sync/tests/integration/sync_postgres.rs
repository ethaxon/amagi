use amagi_bookmarks::{
    CreateLibraryRequest, CreateNodeRequest, DeleteNodeRequest, LibraryKind, NodeType,
    UpdateNodeRequest,
};
use amagi_config::DatabaseConfig;
use amagi_db::{
    CurrentUserId, DatabaseService,
    entities::{
        audit_events, libraries, peer_node_mappings, spokes, sync_conflicts, sync_merge_plans,
        sync_peers, users,
    },
    set_current_user_id,
};
use amagi_sync::{
    AuditEventQuery, ConflictResolution, CreateSyncProfileRequest, CreateSyncProfileRuleRequest,
    CreateSyncProfileTargetRequest, LocalAnchorKind, LocalNodeSnapshot, LocalNodeSnapshotInput,
    MergeBulkAction, MergeBulkActionKind, MergePlanStatus, PutSyncBindingRequest,
    RebuildMappingsRequest, RebuildMappingsSummaryView, RegisterPeerRequest, RegisterPeerResponse,
    ResolveSyncConflictRequest, SpokeRegistrationRequest, SyncAckPlanRequest, SyncApplyRequest,
    SyncBindingsQuery, SyncConflictQuery, SyncError, SyncPeerBindingView,
    SyncPeerRegistrationRequest, SyncPreviewHistoryQuery, SyncPreviewRequest,
    SyncResolvePlanRequest, SyncService, SyncSessionStartRequest, UpdateSyncProfileRequest,
};
use amagi_test_utils::postgres::{StartedPostgres, start_amagi_postgres, start_amagi_rls_postgres};
use chrono::{Duration, Utc};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseTransaction, EntityTrait, QueryFilter,
    QueryOrder, Set, TransactionTrait,
};
use serde_json::json;
use uuid::Uuid;

#[tokio::test]
async fn sync_service_register_session_preview_resolve_apply_and_ack_work() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let user_a = Uuid::now_v7();
    let user_b = Uuid::now_v7();
    insert_user(&database, user_a).await;
    insert_user(&database, user_b).await;

    let register = sync
        .register_peer(
            user_a,
            &RegisterPeerRequest {
                spoke: SpokeRegistrationRequest {
                    installation_id: uuid::Uuid::from_u128(1),
                    spoke_id: None,
                    spoke_name: "My Mac".to_owned(),
                    spoke_type: "desktop".to_owned(),
                    platform: "macos".to_owned(),
                },
                peer: SyncPeerRegistrationRequest {
                    existing_peer_id: None,
                    local_store_key: "browser-bookmarks".into(),
                    browser_family: "chrome".to_owned(),
                    host_profile_name: Some("Default".to_owned()),
                    capabilities: json!({
                        "can_read_bookmarks": true,
                        "can_write_bookmarks": true,
                    }),
                },
            },
        )
        .await
        .expect("client registration succeeds");
    assert_eq!(register.default_profile.mode, "manual");

    let register_again = sync
        .register_peer(
            user_a,
            &RegisterPeerRequest {
                spoke: SpokeRegistrationRequest {
                    installation_id: uuid::Uuid::from_u128(1),
                    spoke_id: None,
                    spoke_name: "My Mac Updated".to_owned(),
                    spoke_type: "desktop".to_owned(),
                    platform: "macos".to_owned(),
                },
                peer: SyncPeerRegistrationRequest {
                    existing_peer_id: None,
                    local_store_key: "browser-bookmarks".into(),
                    browser_family: "chrome".to_owned(),
                    host_profile_name: Some("Work".to_owned()),
                    capabilities: json!({
                        "can_read_bookmarks": true,
                        "can_write_bookmarks": true,
                        "supports_preview": true,
                    }),
                },
            },
        )
        .await
        .expect("repeat registration updates in place");
    assert_eq!(register.spoke.id, register_again.spoke.id);
    assert_eq!(register.peer.id, register_again.peer.id);
    assert_eq!(
        register_again.peer.host_profile_name.as_deref(),
        Some("Work")
    );

    let library = bookmarks
        .create_library(
            user_a,
            &CreateLibraryRequest {
                name: "Default".to_owned(),
                kind: LibraryKind::Normal,
            },
        )
        .await
        .expect("library creates");
    let library_id = library.library.id.clone();

    let session = sync
        .start_session(
            user_a,
            &SyncSessionStartRequest {
                peer_id: register.peer.id.clone(),
                preferred_profile_id: None,
            },
        )
        .await
        .expect("session start succeeds");
    assert_eq!(session.selected_profile.mode, "manual");
    assert_eq!(session.libraries.len(), 1);
    assert_eq!(session.libraries[0].projection, "include");

    let binding = bind_library(&sync, user_a, &register, &library_id).await;
    let bindings = SyncBindingsQuery {
        peer_id: register.peer.id.clone(),
        library_id: Some(library_id.clone()),
    };
    assert_eq!(
        sync.list_bindings(user_a, &bindings)
            .await
            .unwrap()
            .bindings[0]
            .id,
        binding.id
    );
    let mut request = preview_request(&binding);
    request.local_nodes.push(LocalNodeSnapshot {
        client_external_id: "local-1".to_owned(),
        parent_client_external_id: binding.local_anchor_external_id.clone(),
        node_type: NodeType::Bookmark,
        title: "Example".to_owned(),
        url: Some("https://example.com".to_owned()),
        index: 0,
    });

    let plan = sync.preview(user_a, &request).await.unwrap();
    assert_eq!(plan.status, MergePlanStatus::Ready);
    assert_eq!(plan.summary.server_creates, 1);
    let history = sync
        .list_sync_previews(user_a, &SyncPreviewHistoryQuery::default())
        .await
        .unwrap();
    assert_eq!(history[0].id, plan.plan_id);
    assert_eq!(history[0].status, "pending");
    assert_eq!(history[0].summary.local_to_server_accepted, 1);
    assert_eq!(history[0].applied_at, None);

    let confirm = SyncApplyRequest { confirm: true };
    let applied = sync
        .apply_plan(user_a, &plan.plan_id, &confirm)
        .await
        .unwrap();
    assert!(applied.applied);
    assert_eq!(applied.new_clock, 2);
    assert_eq!(applied.server_created_mappings.len(), 1);
    let mapping = &applied.server_created_mappings[0];
    assert_eq!(mapping.client_external_id, "local-1");
    assert_eq!(
        sync.apply_plan(user_a, &plan.plan_id, &confirm)
            .await
            .unwrap(),
        applied
    );
    let history = sync
        .list_sync_previews(user_a, &SyncPreviewHistoryQuery::default())
        .await
        .unwrap();
    assert_eq!(history[0].status, "applied");
    assert_eq!(history[0].to_clock, plan.remote_clock);
    let applied_at = history[0].applied_at.clone().unwrap();

    let ack = sync
        .ack_plan(
            user_a,
            &plan.plan_id,
            &SyncAckPlanRequest {
                applied_clock: applied.new_clock,
                local_created_mappings: Vec::new(),
                final_local_nodes: request.local_nodes.clone(),
            },
        )
        .await
        .unwrap();
    assert_eq!(ack.cursor.last_applied_clock, 2);
    let ack_audits = sync
        .list_audit_events(
            user_a,
            &AuditEventQuery {
                event_type: Some("sync.ack".to_owned()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(ack_audits.len(), 1);
    assert_eq!(
        ack_audits[0].payload,
        json!({
            "planId": plan.plan_id,
            "bindingId": binding.id,
            "clock": applied.new_clock,
        })
    );
    assert_eq!(
        sync.list_bindings(user_a, &bindings)
            .await
            .unwrap()
            .bindings[0]
            .base_clock,
        2
    );
    let history = sync
        .list_sync_previews(user_a, &SyncPreviewHistoryQuery::default())
        .await
        .unwrap();
    assert_eq!(history[0].status, "applied");
    assert_eq!(history[0].applied_at.as_deref(), Some(applied_at.as_str()));

    let other_user_attempt = sync
        .start_session(
            user_b,
            &SyncSessionStartRequest {
                peer_id: register.peer.id.clone(),
                preferred_profile_id: None,
            },
        )
        .await;
    assert!(matches!(
        other_user_attempt,
        Err(amagi_sync::SyncError::SyncPeerNotFound)
    ));

    assert!(matches!(
        sync.preview(user_b, &request).await,
        Err(SyncError::BindingNotFound)
    ));

    bookmarks
        .update_node(
            user_a,
            mapping.server_node_id.parse().unwrap(),
            &UpdateNodeRequest {
                title: Some("Cloud edit".to_owned()),
                url: None,
                sort_key: None,
            },
        )
        .await
        .unwrap();
    request.local_nodes[0].title = "Browser edit".to_owned();
    let draft = sync.preview(user_a, &request).await.unwrap();
    assert_eq!(draft.status, MergePlanStatus::Draft);
    assert_eq!(draft.base_clock, applied.new_clock);
    let history = sync
        .list_sync_previews(user_a, &SyncPreviewHistoryQuery::default())
        .await
        .unwrap();
    assert_eq!(history[0].id, draft.plan_id);
    assert_eq!(history[0].status, "conflicted");
    assert_eq!(history[0].summary.conflicts, 1);

    let ready = sync
        .resolve_plan(
            user_a,
            &draft.plan_id,
            &SyncResolvePlanRequest {
                bulk_action: Some(MergeBulkAction {
                    kind: MergeBulkActionKind::ResolveConflictsKeepLocal,
                    conflict_kind_filter: None,
                }),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(ready.status, MergePlanStatus::Ready);
    let history = sync
        .list_sync_previews(user_a, &SyncPreviewHistoryQuery::default())
        .await
        .unwrap();
    assert_eq!(history[0].summary.conflicts, 0);
    assert_eq!(history[0].summary.local_to_server_accepted, 1);

    let applied = sync
        .apply_plan(user_a, &ready.plan_id, &confirm)
        .await
        .unwrap();
    let ack = sync
        .ack_plan(
            user_a,
            &ready.plan_id,
            &SyncAckPlanRequest {
                applied_clock: applied.new_clock,
                local_created_mappings: Vec::new(),
                final_local_nodes: request.local_nodes,
            },
        )
        .await
        .unwrap();
    assert_eq!(ack.base_clock, applied.new_clock);
    let cloud = bookmarks
        .node(user_a, mapping.server_node_id.parse().unwrap())
        .await
        .unwrap();
    assert_eq!(cloud.node.title, "Browser edit");
}

#[tokio::test]
async fn sync_service_rejects_disabled_profiles_for_sync_selection() {
    let (_postgres, database, sync, bookmarks) = services().await;
    let user_id = Uuid::now_v7();
    insert_user(&database, user_id).await;

    let register = register_peer(&sync, user_id, "ext-disabled-profile").await;
    let library = create_normal_library(&bookmarks, user_id, "Default").await;
    let library_id = library.library.id.clone();

    let disabled_profile = sync
        .create_profile(
            user_id,
            &amagi_sync::CreateSyncProfileRequest {
                schedule_interval_minutes: None,
                name: "Disabled Manual".to_owned(),
                mode: "manual".to_owned(),
                default_direction: "pull".to_owned(),
                conflict_policy: "manual".to_owned(),
            },
        )
        .await
        .expect("second manual profile creates");

    let disabled_profile = sync
        .update_profile(
            user_id,
            Uuid::parse_str(&disabled_profile.id).expect("profile id is uuid"),
            &UpdateSyncProfileRequest {
                mode: None,
                schedule_interval_minutes: None,
                name: None,
                enabled: Some(false),
                default_direction: None,
                conflict_policy: None,
            },
        )
        .await
        .expect("second manual profile can be disabled");
    assert!(!disabled_profile.enabled);

    let session = sync
        .start_session(
            user_id,
            &SyncSessionStartRequest {
                peer_id: register.peer.id.clone(),
                preferred_profile_id: None,
            },
        )
        .await
        .expect("session start succeeds with enabled default profile");
    assert_eq!(session.selected_profile.id, register.default_profile.id);

    let preferred_disabled = sync
        .start_session(
            user_id,
            &SyncSessionStartRequest {
                peer_id: register.peer.id.clone(),
                preferred_profile_id: Some(disabled_profile.id.clone()),
            },
        )
        .await
        .expect_err("disabled preferred profile is rejected");
    assert!(matches!(
        preferred_disabled,
        amagi_sync::SyncError::ProfileDisabled
    ));

    let binding = bind_library(&sync, user_id, &register, &library_id).await;
    let mut request = preview_request(&binding);
    request.profile_id = Some(disabled_profile.id.clone());
    assert!(matches!(
        sync.preview(user_id, &request).await,
        Err(SyncError::ProfileDisabled)
    ));
}

async fn services() -> (
    StartedPostgres,
    DatabaseService,
    SyncService,
    amagi_bookmarks::BookmarkService,
) {
    let postgres = start_amagi_postgres().await;
    let config: DatabaseConfig = serde_json::from_value(json!({
        "url": postgres.database_url(),
        "auto_migrate": true,
    }))
    .expect("database config parses");
    let database = DatabaseService::initialize(&config).await;
    let bookmarks = amagi_bookmarks::BookmarkService::new(database.clone());
    let sync = SyncService::new(database.clone(), bookmarks.clone());
    (postgres, database, sync, bookmarks)
}

pub(super) async fn insert_user(database: &DatabaseService, user_id: Uuid) {
    let txn = database
        .connection()
        .expect("database connection is available")
        .begin()
        .await
        .expect("user transaction starts");
    set_current_user_id(&txn, CurrentUserId::new(user_id))
        .await
        .expect("current user id sets");
    users::ActiveModel {
        id: Set(user_id),
        status: Set("active".to_owned()),
        ..Default::default()
    }
    .insert(&txn)
    .await
    .expect("user inserts");
    txn.commit().await.expect("user transaction commits");
}

pub(super) async fn register_peer(
    sync: &SyncService,
    user_id: Uuid,
    spoke_name: &str,
) -> amagi_sync::RegisterPeerResponse {
    sync.register_peer(
        user_id,
        &RegisterPeerRequest {
            spoke: SpokeRegistrationRequest {
                installation_id: Uuid::now_v7(),
                spoke_id: None,
                spoke_name: spoke_name.to_owned(),
                spoke_type: "desktop".to_owned(),
                platform: "macos".to_owned(),
            },
            peer: SyncPeerRegistrationRequest {
                existing_peer_id: None,
                local_store_key: "browser-bookmarks".into(),
                browser_family: "chrome".to_owned(),
                host_profile_name: Some("Default".to_owned()),
                capabilities: json!({
                    "can_read_bookmarks": true,
                    "can_write_bookmarks": true,
                }),
            },
        },
    )
    .await
    .expect("client registration succeeds")
}

pub(super) async fn create_normal_library(
    bookmarks: &amagi_bookmarks::BookmarkService,
    user_id: Uuid,
    name: &str,
) -> amagi_bookmarks::LibraryTreeView {
    bookmarks
        .create_library(
            user_id,
            &CreateLibraryRequest {
                name: name.to_owned(),
                kind: LibraryKind::Normal,
            },
        )
        .await
        .expect("library creates")
}

async fn bind_library(
    sync: &SyncService,
    owner: Uuid,
    client: &RegisterPeerResponse,
    library_id: &str,
) -> SyncPeerBindingView {
    sync.put_binding(
        owner,
        &PutSyncBindingRequest {
            peer_id: client.peer.id.clone(),
            library_id: library_id.to_owned(),
            profile_id: None,
            remote_subtree_root_id: None,
            local_anchor_external_id: format!("anchor-{library_id}"),
            local_anchor_kind: LocalAnchorKind::Toolbar,
            local_anchor_title: "Toolbar".to_owned(),
            direction: None,
            enabled: None,
        },
    )
    .await
    .unwrap()
}

fn preview_request(binding: &SyncPeerBindingView) -> SyncPreviewRequest {
    SyncPreviewRequest {
        selection: Default::default(),
        actor: None,
        create_metadata: Default::default(),
        expected_scope: None,
        observation_scoped_ids: false,
        local_snapshot_complete: true,
        can_create_separators: false,
        binding_id: binding.id.clone(),
        profile_id: None,
        direction_override: None,
        local_anchor_external_id: binding.local_anchor_external_id.clone(),
        local_nodes: Vec::new(),
    }
}

async fn expire_plan(database: &DatabaseService, owner: Uuid, plan_id: &str) {
    let txn = owner_txn(database, owner).await;
    sync_merge_plans::ActiveModel {
        id: Set(plan_id.parse().unwrap()),
        expires_at: Set((Utc::now() - Duration::minutes(30)).fixed_offset()),
        ..Default::default()
    }
    .update(&txn)
    .await
    .unwrap();
    txn.commit().await.unwrap();
}

#[tokio::test]
async fn session_selects_matching_profile_and_projects_only_normal_libraries() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let register = register_peer(&sync, owner, "projection").await;
    let peer_id = &register.peer.id;
    let library = create_normal_library(&bookmarks, owner, "Daily library").await;
    let root = &library.nodes[0].id;

    let vault = create_normal_library(&bookmarks, owner, "Vault fixture").await;
    let vault_id = vault.library.id.parse::<Uuid>().unwrap();
    let txn = owner_txn(&database, owner).await;
    libraries::ActiveModel {
        id: Set(vault_id),
        kind: Set("vault".to_owned()),
        ..Default::default()
    }
    .update(&txn)
    .await
    .unwrap();
    txn.commit().await.unwrap();

    let profile = create_profile(&sync, owner, "bidirectional").await;
    let profile_id = profile.id.parse().unwrap();
    sync.create_profile_target(
        owner,
        profile_id,
        &CreateSyncProfileTargetRequest {
            platform: Some(" MACOS ".to_owned()),
            spoke_type: Some(" Desktop ".to_owned()),
            spoke_id: None,
            browser_family: Some("CHROME".to_owned()),
            peer_id: Some(peer_id.clone()),
        },
    )
    .await
    .unwrap();
    for (rule_order, action, matcher_type, matcher_value) in [
        (0, "readonly", "library_kind", "normal"),
        (1, "include", "folder_id", root.as_str()),
        (2, "exclude", "folder_path", "/Development/"),
        (3, "include", "folder_path", "Development/Rust"),
        (6, "include", "library_kind", "vault"),
    ] {
        sync.create_profile_rule(
            owner,
            profile_id,
            &CreateSyncProfileRuleRequest {
                rule_order,
                action: action.to_owned(),
                matcher_type: matcher_type.to_owned(),
                matcher_value: matcher_value.to_owned(),
                options: json!({}),
            },
        )
        .await
        .unwrap();
    }

    let mut start = SyncSessionStartRequest {
        peer_id: peer_id.clone(),
        preferred_profile_id: None,
    };
    let session = sync.start_session(owner, &start).await.unwrap();
    assert_eq!(session.selected_profile.id, profile.id);
    let normal = session
        .libraries
        .iter()
        .find(|view| view.id == library.library.id)
        .unwrap();
    assert_eq!(normal.projection, "readonly");
    assert!(
        session
            .libraries
            .iter()
            .all(|view| view.id != vault.library.id)
    );
    start.preferred_profile_id = Some(register.default_profile.id.clone());
    assert_eq!(
        sync.start_session(owner, &start)
            .await
            .unwrap()
            .selected_profile
            .id,
        register.default_profile.id
    );

    let excluded_profile = create_profile(&sync, owner, "bidirectional").await;
    sync.create_profile_rule(
        owner,
        excluded_profile.id.parse().unwrap(),
        &CreateSyncProfileRuleRequest {
            rule_order: 0,
            action: "exclude".to_owned(),
            matcher_type: "library_kind".to_owned(),
            matcher_value: "normal".to_owned(),
            options: json!({}),
        },
    )
    .await
    .unwrap();
    start.preferred_profile_id = Some(excluded_profile.id.clone());
    let excluded_session = sync.start_session(owner, &start).await.unwrap();
    assert_eq!(
        excluded_session
            .libraries
            .iter()
            .find(|view| view.id == library.library.id)
            .unwrap()
            .projection,
        "excluded"
    );
}

async fn create_profile(
    sync: &SyncService,
    owner: Uuid,
    direction: &str,
) -> amagi_sync::SyncProfileDetailView {
    sync.create_profile(
        owner,
        &CreateSyncProfileRequest {
            schedule_interval_minutes: None,
            name: format!("{direction} profile"),
            mode: "manual".to_owned(),
            default_direction: direction.to_owned(),
            conflict_policy: "manual".to_owned(),
        },
    )
    .await
    .unwrap()
}

pub(super) async fn owner_txn(database: &DatabaseService, owner: Uuid) -> DatabaseTransaction {
    let txn = database.connection().unwrap().begin().await.unwrap();
    set_current_user_id(&txn, CurrentUserId::new(owner))
        .await
        .unwrap();
    txn
}

pub(super) async fn rls_services() -> (
    StartedPostgres,
    DatabaseService,
    DatabaseService,
    SyncService,
    amagi_bookmarks::BookmarkService,
) {
    let (postgres, role_url) = start_amagi_rls_postgres().await;
    let admin = DatabaseService::initialize(
        &serde_json::from_value(json!({
            "url": postgres.database_url(),
        }))
        .unwrap(),
    )
    .await;
    let database = DatabaseService::initialize(
        &serde_json::from_value(json!({
            "url": role_url,
            "auto_migrate": false,
        }))
        .unwrap(),
    )
    .await;
    let role = database.connection().unwrap().query_one_raw(sea_orm::Statement::from_string(
        sea_orm::DbBackend::Postgres,
        "SELECT current_setting('server_version_num')::integer AS version, rolsuper, rolbypassrls
         FROM pg_roles WHERE rolname = current_user",
    )).await.unwrap().unwrap();
    assert_eq!(role.try_get::<i32>("", "version").unwrap() / 10_000, 19);
    assert!(!role.try_get::<bool>("", "rolsuper").unwrap());
    assert!(!role.try_get::<bool>("", "rolbypassrls").unwrap());
    let bookmarks = amagi_bookmarks::BookmarkService::new(database.clone());
    let sync = SyncService::new(database.clone(), bookmarks.clone());
    (postgres, admin, database, sync, bookmarks)
}

#[tokio::test]
async fn mapping_rebuild_preserves_valid_pairs_and_reconciles_only_its_library() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    let other_owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    insert_user(&database, other_owner).await;
    let client = register_peer(&sync, owner, "rebuild").await.peer;
    let profile = create_profile(&sync, owner, "bidirectional").await;
    let profile_id = profile.id.parse().unwrap();
    sync.create_profile_target(
        owner,
        profile_id,
        &CreateSyncProfileTargetRequest {
            platform: None,
            spoke_type: None,
            spoke_id: None,
            browser_family: None,
            peer_id: Some(client.id.clone()),
        },
    )
    .await
    .unwrap();

    let library = create_normal_library(&bookmarks, owner, "Rebuild library").await;
    let library_id = library.library.id.parse().unwrap();
    let root = library.nodes[0].id.parse().unwrap();
    let other_library = create_normal_library(&bookmarks, owner, "Other library").await;
    let create_node = |library_id, parent_id, node_type, title: &str, url: Option<&str>| {
        let request = CreateNodeRequest {
            node_type,
            parent_id: Some(parent_id),
            title: title.to_owned(),
            url: url.map(str::to_owned),
            sort_key: None,
        };
        let bookmarks = &bookmarks;
        async move {
            bookmarks
                .create_node(owner, library_id, &request)
                .await
                .unwrap()
                .id
                .parse::<Uuid>()
                .unwrap()
        }
    };
    let projects = create_node(library_id, root, NodeType::Folder, "Projects", None).await;
    let tools = create_node(library_id, projects, NodeType::Folder, "Tools", None).await;
    let hidden = create_node(library_id, root, NodeType::Folder, "Hidden", None).await;
    let preserved = create_node(
        library_id,
        root,
        NodeType::Bookmark,
        "Preserved",
        Some("https://old.example"),
    )
    .await;
    let first = create_node(
        library_id,
        projects,
        NodeType::Bookmark,
        "First",
        Some("HTTPS://DUAL.EXAMPLE:443/Case?Q=A"),
    )
    .await;
    let second = create_node(
        library_id,
        tools,
        NodeType::Bookmark,
        "Second",
        Some("https://dual.example/Case?Q=A"),
    )
    .await;
    let ambiguous = create_node(
        library_id,
        root,
        NodeType::Bookmark,
        "Ambiguous A",
        Some("https://ambiguous.example"),
    )
    .await;
    create_node(
        library_id,
        root,
        NodeType::Bookmark,
        "Ambiguous B",
        Some("https://ambiguous.example"),
    )
    .await;
    let deleted = create_node(
        library_id,
        root,
        NodeType::Bookmark,
        "Deleted",
        Some("https://stale.example"),
    )
    .await;
    bookmarks
        .delete_node(owner, deleted, &DeleteNodeRequest { recursive: false })
        .await
        .unwrap();
    let replacement = create_node(
        library_id,
        root,
        NodeType::Bookmark,
        "Replacement",
        Some("http://repair.example/Keep"),
    )
    .await;
    create_node(
        library_id,
        root,
        NodeType::Bookmark,
        "Occupied",
        Some("https://occupied.example"),
    )
    .await;
    create_node(library_id, root, NodeType::Separator, "", None).await;
    let other = create_node(
        other_library.library.id.parse().unwrap(),
        other_library.nodes[0].id.parse().unwrap(),
        NodeType::Bookmark,
        "Other library's bookmark",
        Some("https://occupied.example"),
    )
    .await;

    for (rule_order, action, node) in [(10, "exclude", hidden), (20, "readonly", tools)] {
        sync.create_profile_rule(
            owner,
            profile_id,
            &CreateSyncProfileRuleRequest {
                rule_order,
                action: action.to_owned(),
                matcher_type: "folder_id".to_owned(),
                matcher_value: node.to_string(),
                options: json!({}),
            },
        )
        .await
        .unwrap();
    }

    let peer_id = client.id.parse().unwrap();
    let txn = owner_txn(&database, owner).await;
    for (node_id, local_id) in [
        (preserved, "preserved"),
        (hidden, "hidden"),
        (root, "local-root"),
        (deleted, "repair"),
        (ambiguous, "tools"),
        (other, "occupied"),
    ] {
        peer_node_mappings::ActiveModel {
            peer_id: Set(peer_id),
            server_node_id: Set(node_id),
            client_external_id: Set(local_id.to_owned()),
            last_seen_hash: Set(Some("prior hash".to_owned())),
            ..Default::default()
        }
        .insert(&txn)
        .await
        .unwrap();
    }
    let vault_id = Uuid::now_v7();
    libraries::ActiveModel {
        id: Set(vault_id),
        owner_user_id: Set(owner),
        kind: Set("vault".to_owned()),
        name: Set("Vault".to_owned()),
        ..Default::default()
    }
    .insert(&txn)
    .await
    .unwrap();
    txn.commit().await.unwrap();

    let local_node = |id: &str,
                      node_type: &str,
                      title: &str,
                      url: Option<&str>,
                      folder_path: Option<&str>,
                      parent: Option<&str>| LocalNodeSnapshotInput {
        client_external_id: id.to_owned(),
        parent_client_external_id: parent.map(str::to_owned),
        node_type: node_type.to_owned(),
        title: title.to_owned(),
        url: url.map(str::to_owned),
        folder_path: folder_path.map(str::to_owned),
    };
    let mut request = RebuildMappingsRequest {
        peer_id: client.id,
        library_id: library_id.to_string(),
        profile_id: None,
        dry_run: true,
        local_nodes: vec![
            local_node("local-root", "folder", "Browser root", None, None, None),
            local_node(
                "projects",
                "folder",
                "Local projects",
                None,
                Some("/ PROJECTS /"),
                Some("local-root"),
            ),
            local_node("tools", "folder", " Tools ", None, None, Some("projects")),
            local_node("hidden", "folder", "Hidden", None, None, None),
            local_node(
                "preserved",
                "bookmark",
                "Preserved",
                Some("https://moved.example"),
                None,
                None,
            ),
            local_node(
                "first",
                "bookmark",
                "First",
                Some("https://dual.example/Case?Q=A"),
                None,
                Some("projects"),
            ),
            local_node(
                "second",
                "bookmark",
                "Second",
                Some("HTTPS://DUAL.EXAMPLE:443/Case?Q=A"),
                Some("Other path"),
                None,
            ),
            local_node(
                "ambiguous-a",
                "bookmark",
                "Ambiguous local A",
                Some("https://ambiguous.example"),
                None,
                None,
            ),
            local_node(
                "ambiguous-b",
                "bookmark",
                "Ambiguous local B",
                Some("HTTPS://AMBIGUOUS.EXAMPLE:443"),
                None,
                None,
            ),
            local_node(
                "repair",
                "bookmark",
                "Repair",
                Some("HTTP://REPAIR.EXAMPLE:80/Keep"),
                None,
                None,
            ),
            local_node(
                "occupied",
                "bookmark",
                "Occupied",
                Some("https://occupied.example"),
                None,
                None,
            ),
            local_node("separator", "separator", "", None, None, None),
        ],
    };

    let state = || {
        let database = &database;
        async move {
            let txn = owner_txn(database, owner).await;
            let mappings = peer_node_mappings::Entity::find()
                .filter(peer_node_mappings::Column::PeerId.eq(peer_id))
                .order_by_asc(peer_node_mappings::Column::ServerNodeId)
                .all(&txn)
                .await
                .unwrap();
            let events = audit_events::Entity::find()
                .filter(audit_events::Column::EventType.eq("sync.mapping.rebuild"))
                .all(&txn)
                .await
                .unwrap();
            txn.rollback().await.unwrap();
            (mappings, events)
        }
    };
    let (before, events) = state().await;
    assert!(events.is_empty());
    let dry_run = sync.rebuild_mappings(owner, &request).await.unwrap();
    assert!(dry_run.dry_run);
    assert_eq!(dry_run.profile_id, profile.id);
    assert_eq!(
        dry_run.summary,
        RebuildMappingsSummaryView {
            preserved_mappings: 1,
            created_mappings: 5,
            pruned_mappings: 4,
            unmatched_server_nodes: 4,
            unmatched_local_nodes: 6,
        }
    );
    let expected = [
        (projects, "projects"),
        (tools, "tools"),
        (preserved, "preserved"),
        (first, "first"),
        (second, "second"),
        (replacement, "repair"),
    ];
    for (node_id, external_id) in expected {
        assert!(dry_run.mappings.iter().any(|mapping| {
            mapping.server_node_id == node_id.to_string()
                && mapping.client_external_id == external_id
        }));
    }
    assert_eq!(state().await.0, before);
    assert!(state().await.1.is_empty());
    assert!(matches!(
        sync.rebuild_mappings(other_owner, &request).await,
        Err(SyncError::LibraryNotFound)
    ));

    request.dry_run = false;
    request.profile_id = Some(profile.id.clone());
    let applied = sync.rebuild_mappings(owner, &request).await.unwrap();
    assert_eq!(applied.mappings, dry_run.mappings);
    assert_eq!(applied.summary, dry_run.summary);
    let (after, events) = state().await;
    assert_eq!(after.len(), expected.len() + 1);
    for (node_id, external_id) in expected {
        assert!(
            after
                .iter()
                .any(|row| row.server_node_id == node_id && row.client_external_id == external_id)
        );
    }
    for id in [preserved, other] {
        assert_eq!(
            after.iter().find(|row| row.server_node_id == id),
            before.iter().find(|row| row.server_node_id == id)
        );
    }
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].user_id, Some(owner));
    assert_eq!(events[0].peer_id, Some(peer_id));
    assert_eq!(events[0].library_id, Some(library_id));
    assert_eq!(
        events[0].payload_json,
        json!({
            "profileId": applied.profile_id, "currentClock": applied.current_clock, "summary": applied.summary,
        })
    );
    assert_eq!(
        applied.current_clock,
        bookmarks
            .tree(owner, library_id)
            .await
            .unwrap()
            .library
            .current_revision_clock
    );

    let vault_request = RebuildMappingsRequest {
        library_id: vault_id.to_string(),
        ..request.clone()
    };
    assert!(matches!(
        sync.rebuild_mappings(owner, &vault_request).await,
        Err(SyncError::VaultSyncNotSupported)
    ));
    sync.update_profile(
        owner,
        profile_id,
        &UpdateSyncProfileRequest {
            mode: None,
            schedule_interval_minutes: None,
            name: None,
            enabled: Some(false),
            default_direction: None,
            conflict_policy: None,
        },
    )
    .await
    .unwrap();
    assert!(matches!(
        sync.rebuild_mappings(owner, &request).await,
        Err(SyncError::ProfileDisabled)
    ));
    assert_eq!(state().await.1.len(), 1);
}

#[tokio::test]
async fn sync_preview_history_filters_and_projects_expiry_under_rls() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    let foreign_owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    insert_user(&database, foreign_owner).await;
    let client = register_peer(&sync, owner, "history").await;
    let other_client = register_peer(&sync, owner, "history-other").await;
    let foreign_client = register_peer(&sync, foreign_owner, "history-foreign").await;
    let daily = create_normal_library(&bookmarks, owner, "Daily library").await;
    let work = create_normal_library(&bookmarks, owner, "Work library").await;
    let foreign = create_normal_library(&bookmarks, foreign_owner, "Foreign library").await;
    let preview = async |owner, client: &RegisterPeerResponse, library_id: &str| {
        let binding = bind_library(&sync, owner, client, library_id).await;
        sync.preview(owner, &preview_request(&binding))
            .await
            .unwrap()
    };

    let expired = preview(owner, &client, &daily.library.id).await;
    expire_plan(&database, owner, &expired.plan_id).await;
    let applied = preview(owner, &other_client, &daily.library.id).await;
    sync.apply_plan(owner, &applied.plan_id, &SyncApplyRequest { confirm: true })
        .await
        .unwrap();
    let pending = preview(owner, &client, &work.library.id).await;
    let foreign_preview = preview(foreign_owner, &foreign_client, &foreign.library.id).await;
    sync.update_peer(
        owner,
        client.peer.id.parse().unwrap(),
        amagi_sync::UpdatePeerRequest::Rename {
            name: Some("After preview".into()),
        },
    )
    .await
    .unwrap();

    let history = sync
        .list_sync_previews(owner, &SyncPreviewHistoryQuery::default())
        .await
        .unwrap();
    assert_eq!(
        history
            .iter()
            .map(|item| item.id.as_str())
            .collect::<Vec<_>>(),
        [
            pending.plan_id.as_str(),
            applied.plan_id.as_str(),
            expired.plan_id.as_str(),
        ]
    );
    assert!(
        history
            .windows(2)
            .all(|pair| pair[0].created_at >= pair[1].created_at)
    );
    assert_eq!(history[0].status, "pending");
    assert_eq!(history[1].status, "applied");
    assert!(history[1].applied_at.is_some());
    assert_eq!(history[2].status, "expired");
    assert_eq!(history[2].applied_at, None);
    assert_eq!(history[2].summary.server_to_local, 0);
    assert_eq!(history[2].summary.local_to_server_accepted, 0);
    assert_eq!(history[2].summary.conflicts, 0);
    assert_eq!((history[2].base_clock, history[2].to_clock), (0, 1));
    assert_eq!(history[2].library_name, "Daily library");
    assert_eq!(history[2].resolved_name_snapshot, "history");
    assert_eq!(history[2].browser_family, "chrome");
    for (query, expected) in [
        (
            SyncPreviewHistoryQuery {
                library_id: Some(daily.library.id.clone()),
                ..Default::default()
            },
            vec![&applied.plan_id, &expired.plan_id],
        ),
        (
            SyncPreviewHistoryQuery {
                peer_id: Some(client.peer.id.clone()),
                ..Default::default()
            },
            vec![&pending.plan_id, &expired.plan_id],
        ),
        (
            SyncPreviewHistoryQuery {
                library_id: Some(daily.library.id.clone()),
                peer_id: Some(client.peer.id.clone()),
                binding_id: None,
                limit: Some(20),
            },
            vec![&expired.plan_id],
        ),
        (
            SyncPreviewHistoryQuery {
                limit: Some(-5),
                ..Default::default()
            },
            vec![&pending.plan_id],
        ),
        (
            SyncPreviewHistoryQuery {
                library_id: Some(foreign.library.id),
                peer_id: Some(foreign_client.peer.id),
                ..Default::default()
            },
            vec![],
        ),
    ] {
        let filtered = sync.list_sync_previews(owner, &query).await.unwrap();
        assert_eq!(
            filtered.iter().map(|item| &item.id).collect::<Vec<_>>(),
            expected
        );
    }
    for (query, code) in [
        (
            SyncPreviewHistoryQuery {
                library_id: Some("bad".to_owned()),
                ..Default::default()
            },
            "library_id_invalid",
        ),
        (
            SyncPreviewHistoryQuery {
                peer_id: Some("bad".to_owned()),
                ..Default::default()
            },
            "peer_id_invalid",
        ),
    ] {
        assert_eq!(
            sync.list_sync_previews(owner, &query)
                .await
                .unwrap_err()
                .code(),
            code
        );
    }

    let txn = owner_txn(&database, owner).await;
    assert!(
        sync_merge_plans::Entity::find_by_id(foreign_preview.plan_id.parse::<Uuid>().unwrap())
            .one(&txn)
            .await
            .unwrap()
            .is_none()
    );
    let expired_row =
        sync_merge_plans::Entity::find_by_id(expired.plan_id.parse::<Uuid>().unwrap())
            .one(&txn)
            .await
            .unwrap()
            .unwrap();
    assert_eq!(expired_row.status, "ready");
    let now = Utc::now().fixed_offset();
    let summary = amagi_sync::MergePlanSummary {
        hard_conflict_count: 3,
        resolved_conflict_count: 2,
        local_creates: 1,
        local_updates: 2,
        local_moves: 3,
        local_deletes: 4,
        server_creates: 4,
        server_updates: 5,
        server_moves: 6,
        server_deletes: 7,
        ..Default::default()
    };
    let draft = |status: &str, expires_at| sync_merge_plans::ActiveModel {
        id: Set(Uuid::now_v7()),
        owner_user_id: Set(owner),
        browser_family_snapshot: Set(expired_row.browser_family_snapshot.clone()),
        resolved_name_snapshot: Set(expired_row.resolved_name_snapshot.clone()),
        binding_id: Set(expired_row.binding_id),
        peer_id: Set(expired_row.peer_id),
        library_id: Set(expired_row.library_id),
        profile_id: Set(expired_row.profile_id),
        direction: Set(expired_row.direction.clone()),
        base_clock: Set(0),
        remote_clock: Set(1),
        status: Set(status.to_owned()),
        inputs_json: Set(json!({})),
        plan_json: Set(json!({"summary": summary})),
        created_at: Set(now),
        expires_at: Set(expires_at),
        ..Default::default()
    };
    sync_merge_plans::Entity::insert_many(
        (0..105).map(|_| draft("draft", now + Duration::minutes(1))),
    )
    .exec_without_returning(&txn)
    .await
    .unwrap();
    let expired_draft = draft("draft", now - Duration::minutes(1))
        .insert(&txn)
        .await
        .unwrap();
    let expired_plan = draft("expired", now + Duration::minutes(1))
        .insert(&txn)
        .await
        .unwrap();
    txn.commit().await.unwrap();

    let recent = sync
        .list_sync_previews(owner, &SyncPreviewHistoryQuery::default())
        .await
        .unwrap();
    assert_eq!(recent.len(), 20);
    assert_eq!(recent[0].id, expired_plan.id.to_string());
    assert_eq!(recent[1].id, expired_draft.id.to_string());
    assert_eq!(recent[0].status, "expired");
    assert_eq!(recent[1].status, "expired");
    assert!(recent[2..].iter().all(|item| item.status == "conflicted"
        && item.summary.conflicts == 1
        && item.summary.server_to_local == 10
        && item.summary.local_to_server_accepted == 22));
    let max = sync
        .list_sync_previews(
            owner,
            &SyncPreviewHistoryQuery {
                limit: Some(101),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(max.len(), 100);
    let foreign_history = sync
        .list_sync_previews(foreign_owner, &SyncPreviewHistoryQuery::default())
        .await
        .unwrap();
    assert_eq!(foreign_history.len(), 1);
    assert_eq!(foreign_history[0].id, foreign_preview.plan_id);
}

#[tokio::test]
async fn spokes_and_conflicts_are_owner_scoped_and_resolution_is_audited_once() {
    let (_postgres, admin, database, sync, bookmarks) = rls_services().await;
    let admin_connection = admin.connection().unwrap();

    let found = sync_peers::Entity::find()
        .one(database.connection().unwrap())
        .await
        .expect("sync_peers RLS policy must not recurse for non-superuser role");
    assert!(found.is_none());

    let owner = Uuid::now_v7();
    let foreign_owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    insert_user(&database, foreign_owner).await;
    let dormant = register_peer(&sync, owner, "dormant").await;
    let active = register_peer(&sync, owner, "active").await;
    let foreign = register_peer(&sync, foreign_owner, "foreign").await;
    let library = create_normal_library(&bookmarks, owner, "Daily library").await;
    let other_library = create_normal_library(&bookmarks, owner, "Other library").await;
    let foreign_library = create_normal_library(&bookmarks, foreign_owner, "Foreign library").await;

    let txn = owner_txn(&database, owner).await;
    spokes::ActiveModel {
        id: Set(dormant.spoke.id.parse().unwrap()),
        last_seen_at: Set(None),
        ..Default::default()
    }
    .update(&txn)
    .await
    .unwrap();
    sync_peers::ActiveModel {
        id: Set(dormant.peer.id.parse().unwrap()),
        last_seen_at: Set(None),
        ..Default::default()
    }
    .update(&txn)
    .await
    .unwrap();
    assert!(
        spokes::Entity::find_by_id(foreign.spoke.id.parse::<Uuid>().unwrap())
            .one(&txn)
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        sync_peers::Entity::find_by_id(foreign.peer.id.parse::<Uuid>().unwrap())
            .one(&txn)
            .await
            .unwrap()
            .is_none()
    );
    txn.commit().await.unwrap();

    let pull = create_profile(&sync, owner, "pull").await;
    sync.create_profile_target(
        owner,
        pull.id.parse().unwrap(),
        &CreateSyncProfileTargetRequest {
            platform: None,
            spoke_type: None,
            spoke_id: None,
            browser_family: None,
            peer_id: Some(active.peer.id.clone()),
        },
    )
    .await
    .unwrap();
    for (user_id, client, library_id) in [
        (owner, &active.peer.id, &library.library.id),
        (owner, &dormant.peer.id, &other_library.library.id),
        (foreign_owner, &foreign.peer.id, &foreign_library.library.id),
    ] {
        let txn = owner_txn(&database, user_id).await;
        sync_conflicts::ActiveModel {
            peer_id: Set(client.parse().unwrap()),
            library_id: Set(library_id.parse().unwrap()),
            state: Set("open".to_owned()),
            conflict_type: Set("projection_violation".to_owned()),
            summary: Set("Sync direction disallows this write".to_owned()),
            details_json: Set(json!({"reason": "direction_pull_only"})),
            ..Default::default()
        }
        .insert(&txn)
        .await
        .unwrap();
        txn.commit().await.unwrap();
    }

    let spokes = sync.list_spokes(owner).await.unwrap();
    assert_eq!(spokes.len(), 2);
    assert_eq!(spokes[0].spoke.id, active.spoke.id);
    assert_eq!(spokes[1].spoke.id, dormant.spoke.id);
    assert!(spokes[1].spoke.last_seen_at.is_none());
    assert_eq!(spokes[0].sync_peers.len(), 1);
    let client = &spokes[0].sync_peers[0];
    assert_eq!(client.peer.id, active.peer.id);
    assert_eq!(client.open_conflict_count, 1);
    assert_eq!(client.matched_profiles[0].id, pull.id);
    assert!(client.matched_profiles[0].is_selected_default);
    assert_eq!(client.matched_profiles[1].id, active.default_profile.id);
    assert!(!client.matched_profiles[1].is_selected_default);
    assert!(client.cursors.is_empty());
    let clients = sync.list_sync_peers(owner).await.unwrap();
    assert_eq!(clients.len(), 2);
    assert_eq!(clients[0].detail, *client);
    assert_eq!(
        clients[0].spoke_name.as_deref(),
        Some(spokes[0].spoke.spoke_name.as_str())
    );
    assert_eq!(clients[1].detail.peer.id, dormant.peer.id);
    assert_eq!(sync.list_spokes(foreign_owner).await.unwrap().len(), 1);
    assert_eq!(sync.list_sync_peers(foreign_owner).await.unwrap().len(), 1);

    let open = sync
        .list_conflicts(owner, &SyncConflictQuery::default())
        .await
        .unwrap();
    assert_eq!(open.len(), 2);
    assert_eq!(open[0].peer_id, dormant.peer.id);
    assert_eq!(open[1].peer_id, active.peer.id);
    assert_eq!(open[1].library_name, library.library.name);
    assert!(open[1].resolved_at.is_none());
    assert!(open[1].resolution.is_none());
    let foreign_open = sync
        .list_conflicts(foreign_owner, &SyncConflictQuery::default())
        .await
        .unwrap();
    assert_eq!(foreign_open.len(), 1);
    assert_eq!(foreign_open[0].peer_id, foreign.peer.id);

    let mut filter = SyncConflictQuery {
        state: Some("all".to_owned()),
        library_id: Some(library.library.id.clone()),
        peer_id: Some(dormant.peer.id.clone()),
    };
    assert!(
        sync.list_conflicts(owner, &filter)
            .await
            .unwrap()
            .is_empty()
    );
    filter.peer_id = Some(active.peer.id.clone());
    assert_eq!(
        sync.list_conflicts(owner, &filter).await.unwrap(),
        [open[1].clone()]
    );

    let id = open[1].id.parse::<Uuid>().unwrap();
    let request = ResolveSyncConflictRequest {
        execute: false,
        resolution: ConflictResolution::KeepServer,
        note: Some("  same as cloud  ".to_owned()),
    };
    assert!(matches!(
        sync.resolve_conflict(foreign_owner, id, &request).await,
        Err(amagi_sync::SyncError::ConflictNotFound)
    ));
    admin_connection
        .execute_unprepared("REVOKE INSERT ON audit_events FROM amagi_scoped_access")
        .await
        .unwrap();
    assert!(matches!(
        sync.resolve_conflict(owner, id, &request).await,
        Err(amagi_sync::SyncError::DatabaseQuery {
            action: "audit sync conflict resolution"
        })
    ));
    assert_eq!(
        sync.list_conflicts(owner, &filter).await.unwrap(),
        [open[1].clone()]
    );
    admin_connection
        .execute_unprepared("GRANT INSERT ON audit_events TO amagi_scoped_access")
        .await
        .unwrap();

    let (first, second) = tokio::join!(
        sync.resolve_conflict(owner, id, &request),
        sync.resolve_conflict(owner, id, &request)
    );
    let resolved = match (first, second) {
        (Ok(resolved), Err(amagi_sync::SyncError::ConflictAlreadyResolved))
        | (Err(amagi_sync::SyncError::ConflictAlreadyResolved), Ok(resolved)) => resolved,
        results => panic!("expected one resolution and one conflict: {results:?}"),
    };
    assert_eq!(resolved.state, "resolved");
    assert!(resolved.resolved_at.is_some());
    assert_eq!(resolved.resolved_by, Some(owner.to_string()));
    assert_eq!(resolved.resolution, Some(ConflictResolution::KeepServer));
    assert_eq!(resolved.resolution_note.as_deref(), Some("same as cloud"));
    assert_eq!(resolved.details["resolution"], "keep_server");
    assert_eq!(resolved.details["resolutionNote"], "same as cloud");
    assert_eq!(resolved.details["reason"], "direction_pull_only");

    filter.state = Some("resolved".to_owned());
    assert_eq!(
        sync.list_conflicts(owner, &filter).await.unwrap(),
        [resolved]
    );
    assert_eq!(
        sync.list_conflicts(owner, &SyncConflictQuery::default())
            .await
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        sync.list_spokes(owner).await.unwrap()[0].sync_peers[0].open_conflict_count,
        0
    );

    let txn = owner_txn(&database, owner).await;
    let audit = audit_events::Entity::find()
        .filter(audit_events::Column::EventType.eq("sync.conflict.resolved"))
        .all(&txn)
        .await
        .unwrap();
    assert_eq!(audit.len(), 1);
    assert_eq!(audit[0].user_id, Some(owner));
    assert_eq!(audit[0].spoke_id, Some(active.spoke.id.parse().unwrap()));
    assert_eq!(audit[0].peer_id, Some(active.peer.id.parse().unwrap()));
    assert_eq!(
        audit[0].library_id,
        Some(library.library.id.parse().unwrap())
    );
    assert_eq!(
        audit[0].payload_json,
        json!({ "conflictId": id, "resolution": "keep_server", "executed": false, "executedActionKind": null })
    );
    let stored = sync_conflicts::Entity::find_by_id(id)
        .one(&txn)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(stored.resolved_by, Some(owner));
    assert_eq!(stored.details_json["resolutionNote"], "same as cloud");
    txn.rollback().await.unwrap();

    let txn = owner_txn(&database, foreign_owner).await;
    assert!(
        audit_events::Entity::find()
            .all(&txn)
            .await
            .unwrap()
            .is_empty()
    );
    assert!(
        sync_conflicts::Entity::find_by_id(id)
            .one(&txn)
            .await
            .unwrap()
            .is_none()
    );
    txn.rollback().await.unwrap();
}

#[tokio::test]
async fn audit_feed_filters_and_isolates_owners_and_apply_replays() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    let other = Uuid::now_v7();
    insert_user(&database, owner).await;
    insert_user(&database, other).await;
    let client = register_peer(&sync, owner, "audit").await;
    let other_client = register_peer(&sync, other, "audit").await;
    let library = create_normal_library(&bookmarks, owner, "Audit library")
        .await
        .library;
    let other_library = create_normal_library(&bookmarks, other, "Other library")
        .await
        .library;
    let binding = bind_library(&sync, owner, &client, &library.id).await;
    let plan = sync
        .preview(owner, &preview_request(&binding))
        .await
        .unwrap();
    let request = SyncApplyRequest { confirm: true };
    let (applied, replayed) = tokio::join!(
        sync.apply_plan(owner, &plan.plan_id, &request),
        sync.apply_plan(owner, &plan.plan_id, &request),
    );
    let applied = applied.unwrap();
    assert_eq!(replayed.unwrap(), applied);
    expire_plan(&database, owner, &plan.plan_id).await;
    assert_eq!(
        sync.apply_plan(owner, &plan.plan_id, &request)
            .await
            .unwrap(),
        applied
    );

    let timestamp = Utc::now().fixed_offset();
    let txn = owner_txn(&database, owner).await;
    let ids = [Uuid::now_v7(), Uuid::now_v7()];
    for id in ids {
        audit_events::ActiveModel {
            id: Set(id),
            user_id: Set(Some(owner)),
            library_id: Set(Some(library.id.parse().unwrap())),
            event_type: Set("bookmark.meta.update".to_owned()),
            payload_json: Set(json!({})),
            created_at: Set(timestamp),
            ..Default::default()
        }
        .insert(&txn)
        .await
        .unwrap();
    }
    txn.commit().await.unwrap();

    let other_txn = owner_txn(&database, other).await;
    let other_event = Uuid::now_v7();
    audit_events::ActiveModel {
        id: Set(other_event),
        user_id: Set(Some(other)),
        peer_id: Set(Some(other_client.peer.id.parse().unwrap())),
        library_id: Set(Some(other_library.id.parse().unwrap())),
        event_type: Set("sync.apply".to_owned()),
        payload_json: Set(json!({})),
        ..Default::default()
    }
    .insert(&other_txn)
    .await
    .unwrap();
    other_txn.commit().await.unwrap();

    let all = sync
        .list_audit_events(owner, &AuditEventQuery::default())
        .await
        .unwrap();
    assert_eq!(all.len(), 3);
    assert_eq!(all[0].id, ids[1].to_string());
    assert_eq!(all[1].id, ids[0].to_string());
    assert_eq!(all[0].spoke_id, None);
    assert_eq!(all[0].resolved_name_snapshot, None);
    assert_eq!(all[0].browser_family, None);

    let filtered = AuditEventQuery {
        event_type: Some("sync.apply".to_owned()),
        library_id: Some(library.id.clone()),
        peer_id: Some(client.peer.id.clone()),
        limit: Some(900),
    };
    sync.update_peer(
        owner,
        client.peer.id.parse().unwrap(),
        amagi_sync::UpdatePeerRequest::Rename {
            name: Some("After apply".into()),
        },
    )
    .await
    .unwrap();
    let [event]: [amagi_sync::AuditEventView; 1] = sync
        .list_audit_events(owner, &filtered)
        .await
        .unwrap()
        .try_into()
        .unwrap();
    assert_eq!(event.user_id, owner.to_string());
    assert_eq!(event.library_name.as_deref(), Some("Audit library"));
    assert_eq!(
        event.resolved_name_snapshot.as_deref(),
        Some(client.spoke.spoke_name.as_str())
    );
    assert_eq!(
        event.browser_family.as_deref(),
        Some(client.peer.browser_family.as_str())
    );
    assert_eq!(
        event.payload,
        json!({
            "planId": plan.plan_id,
            "bindingId": binding.id,
            "clock": applied.new_clock,
        })
    );
    assert!(
        sync.list_audit_events(other, &filtered)
            .await
            .unwrap()
            .is_empty()
    );
    let txn = owner_txn(&database, owner).await;
    assert!(
        audit_events::Entity::find_by_id(other_event)
            .one(&txn)
            .await
            .unwrap()
            .is_none()
    );
    txn.rollback().await.unwrap();

    for query in [
        AuditEventQuery {
            event_type: Some("sync".to_owned()),
            ..Default::default()
        },
        AuditEventQuery {
            library_id: Some(other_library.id),
            ..Default::default()
        },
        AuditEventQuery {
            peer_id: Some(other_client.peer.id),
            ..Default::default()
        },
    ] {
        assert!(
            sync.list_audit_events(owner, &query)
                .await
                .unwrap()
                .is_empty()
        );
    }
    assert_eq!(
        sync.list_audit_events(
            owner,
            &AuditEventQuery {
                limit: Some(0),
                ..Default::default()
            }
        )
        .await
        .unwrap()
        .len(),
        1
    );
}

#[tokio::test]
async fn installation_registration_is_atomic_and_scoped_to_owner_and_application() {
    use amagi_db::spoke_registry::{ClientApp, observe_authenticated};
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    let other_owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    insert_user(&database, other_owner).await;
    let instance = Uuid::new_v4();
    let request = RegisterPeerRequest {
        spoke: SpokeRegistrationRequest {
            installation_id: instance,
            spoke_id: None,
            spoke_name: "Windows".into(),
            spoke_type: "desktop".into(),
            platform: "windows".into(),
        },
        peer: SyncPeerRegistrationRequest {
            existing_peer_id: None,
            local_store_key: "browser-bookmarks".into(),
            browser_family: "firefox".into(),
            host_profile_name: None,
            capabilities: json!({}),
        },
    };
    observe_authenticated(
        &database,
        owner,
        ClientApp::AmagiDashboard,
        instance,
        Some("windows".into()),
        Some("firefox".into()),
        Some("Dashboard".into()),
    )
    .await
    .unwrap();
    assert_eq!(sync.list_spokes(owner).await.unwrap().len(), 1);
    let (first, retry) = tokio::join!(
        sync.register_peer(owner, &request),
        sync.register_peer(owner, &request)
    );
    let first = first.unwrap();
    let retry = retry.unwrap();
    assert_eq!(first.spoke.id, retry.spoke.id);
    assert_eq!(first.peer.id, retry.peer.id);
    let clients = sync.list_sync_peers(owner).await.unwrap();
    assert_eq!(clients.len(), 1);
    assert_eq!(clients[0].detail.display_alias, None);
    observe_authenticated(
        &database,
        owner,
        ClientApp::AmagiExtension,
        instance,
        Some("windows".into()),
        Some("firefox".into()),
        Some("Work".into()),
    )
    .await
    .unwrap();
    assert_eq!(
        sync.list_sync_peers(owner).await.unwrap()[0]
            .detail
            .display_alias
            .as_deref(),
        Some("Work")
    );
    let mut second_store = request.clone();
    second_store.peer.local_store_key = "reading-list".into();
    let second = sync.register_peer(owner, &second_store).await.unwrap();
    assert_eq!(second.spoke.id, first.spoke.id);
    assert_ne!(second.peer.id, first.peer.id);
    let id = first.peer.id.parse().unwrap();
    let library = create_normal_library(&bookmarks, owner, "Bound library").await;
    let binding = bind_library(&sync, owner, &first, &library.library.id).await;
    let plan = sync
        .preview(owner, &preview_request(&binding))
        .await
        .unwrap();
    use amagi_sync::UpdatePeerRequest;
    sync.update_peer(
        owner,
        id,
        UpdatePeerRequest::Rename {
            name: Some("Travel".into()),
        },
    )
    .await
    .unwrap();
    sync.update_peer(owner, id, UpdatePeerRequest::Detach)
        .await
        .unwrap();
    let list = sync.list_sync_peers(owner).await.unwrap();
    let detached = list
        .iter()
        .find(|r| r.detail.peer.id == first.peer.id)
        .unwrap();
    assert_eq!(detached.detail.peer.spoke_id, None);
    assert_eq!(detached.detail.display_name, "Travel");
    sync.update_peer(owner, id, UpdatePeerRequest::Rename { name: None })
        .await
        .unwrap();
    assert_eq!(
        sync.list_sync_peers(owner)
            .await
            .unwrap()
            .iter()
            .find(|r| r.detail.peer.id == first.peer.id)
            .unwrap()
            .detail
            .display_name,
        "Work"
    );
    assert!(
        sync.update_peer(other_owner, id, UpdatePeerRequest::Detach)
            .await
            .is_err()
    );
    sync.update_peer(
        owner,
        id,
        UpdatePeerRequest::Rebind {
            local_store_key: "browser-bookmarks".into(),
            spoke_id: first.spoke.id.parse().unwrap(),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        sync.register_peer(owner, &request).await.unwrap().peer.id,
        first.peer.id
    );
    assert!(matches!(
        sync.apply_plan(owner, &plan.plan_id, &SyncApplyRequest { confirm: true })
            .await,
        Err(SyncError::PlanStale)
    ));
    assert!(
        sync.preview(owner, &preview_request(&binding))
            .await
            .is_ok()
    );
    let safari = || amagi_sync::CreatePeerRequest {
        transient: false,
        name: "Work Safari".into(),
        metadata: amagi_sync::PeerMetadata {
            declared_browser: Some("Safari".into()),
            ..Default::default()
        },
    };
    let manual = sync.create_peer(owner, safari()).await.unwrap();
    assert_ne!(
        manual.id,
        sync.create_peer(owner, safari()).await.unwrap().id
    );
    assert!(manual.spoke_id.is_none() && manual.local_store_key.is_none());
    assert_eq!(manual.metadata.declared_browser.as_deref(), Some("Safari"));
    let mut selected = request.clone();
    selected.peer.existing_peer_id = Some(manual.id.parse().unwrap());
    assert!(sync.register_peer(owner, &selected).await.is_err());
    selected.peer.local_store_key = "second-profile".into();
    let bound = sync.register_peer(owner, &selected).await.unwrap();
    assert_eq!(bound.peer.id, manual.id);
    assert_eq!(bound.peer.browser_family, "firefox");
    assert_eq!(bound.peer.metadata, manual.metadata);
    assert_eq!(
        sync.register_peer(owner, &selected).await.unwrap().peer.id,
        manual.id
    );
    assert!(sync.register_peer(other_owner, &selected).await.is_err());
    let other = sync.register_peer(other_owner, &request).await.unwrap();
    assert_ne!(first.peer.id, other.peer.id);
    assert_ne!(first.spoke.id, other.spoke.id);
}

#[tokio::test]
async fn expired_abandoned_sync_plans_past_retention_are_cleaned_up_on_new_preview() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    let foreign_owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    insert_user(&database, foreign_owner).await;

    let client = register_peer(&sync, owner, "cleanup-owner").await;
    let foreign_client = register_peer(&sync, foreign_owner, "cleanup-foreign").await;
    let lib = create_normal_library(&bookmarks, owner, "Cleanup library").await;
    let foreign_lib = create_normal_library(&bookmarks, foreign_owner, "Foreign library").await;
    let binding = bind_library(&sync, owner, &client, &lib.library.id).await;
    let foreign_binding = bind_library(
        &sync,
        foreign_owner,
        &foreign_client,
        &foreign_lib.library.id,
    )
    .await;

    let old_expired = sync
        .preview(owner, &preview_request(&binding))
        .await
        .unwrap();
    let recent_expired = sync
        .preview(owner, &preview_request(&binding))
        .await
        .unwrap();
    let old_applied = sync
        .preview(owner, &preview_request(&binding))
        .await
        .unwrap();
    sync.apply_plan(
        owner,
        &old_applied.plan_id,
        &SyncApplyRequest { confirm: true },
    )
    .await
    .unwrap();
    let foreign_old_expired = sync
        .preview(foreign_owner, &preview_request(&foreign_binding))
        .await
        .unwrap();

    let set_expiry = async |user: Uuid, plan_id: &str, expires_at| {
        let txn = owner_txn(&database, user).await;
        sync_merge_plans::ActiveModel {
            id: Set(plan_id.parse().unwrap()),
            expires_at: Set(expires_at),
            ..Default::default()
        }
        .update(&txn)
        .await
        .unwrap();
        txn.commit().await.unwrap();
    };
    let now = Utc::now().fixed_offset();
    set_expiry(owner, &old_expired.plan_id, now - Duration::hours(48)).await;
    set_expiry(owner, &recent_expired.plan_id, now - Duration::minutes(30)).await;
    set_expiry(owner, &old_applied.plan_id, now - Duration::hours(48)).await;
    set_expiry(
        foreign_owner,
        &foreign_old_expired.plan_id,
        now - Duration::hours(48),
    )
    .await;

    let fresh = sync
        .preview(owner, &preview_request(&binding))
        .await
        .unwrap();

    let txn = owner_txn(&database, owner).await;
    let remaining: Vec<String> = sync_merge_plans::Entity::find()
        .all(&txn)
        .await
        .unwrap()
        .into_iter()
        .map(|row| row.id.to_string())
        .collect();
    txn.rollback().await.unwrap();
    assert!(!remaining.contains(&old_expired.plan_id));
    assert!(remaining.contains(&recent_expired.plan_id));
    assert!(remaining.contains(&old_applied.plan_id));
    assert!(remaining.contains(&fresh.plan_id));

    let foreign_txn = owner_txn(&database, foreign_owner).await;
    assert!(
        sync_merge_plans::Entity::find_by_id(foreign_old_expired.plan_id.parse::<Uuid>().unwrap())
            .one(&foreign_txn)
            .await
            .unwrap()
            .is_some()
    );
    foreign_txn.rollback().await.unwrap();
}
