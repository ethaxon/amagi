use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

use amagi_bookmarks::{
    BookmarkService, CreateNodeRequest, DeleteNodeRequest, MoveNodeRequest, NodeType,
    UpdateNodeRequest,
};
use amagi_db::entities::{
    bookmark_nodes, sync_binding_observations, sync_merge_plans, sync_peer_bindings,
};
use amagi_sync::{
    LocalApplyKind, LocalCreatedMapping, LocalNodeSnapshot, LocalNodeSnapshotInput,
    MergeBulkAction, MergeBulkActionKind, MergeConflictKind, MergeItemDecision,
    MergeItemResolution, MergeItemTier, MergePlanStatus, PutSyncBindingRequest,
    RebuildMappingsRequest, SyncAckPlanRequest, SyncApplyRequest, SyncApplyResponse,
    SyncBindingsQuery, SyncDirection, SyncMergePlanResponse, SyncPeerBindingView,
    SyncPreviewRequest, SyncResolvePlanRequest, SyncService, WrapperRootDecision,
    WrapperRootResolution,
};
use sea_orm::{ActiveModelTrait, ConnectionTrait, EntityTrait, PaginatorTrait, Set};
use uuid::Uuid;

use super::sync_postgres::{
    create_normal_library, insert_user, owner_txn, register_peer, rls_services,
};

const APPLY: SyncApplyRequest = SyncApplyRequest { confirm: true };

struct Peer<'a> {
    sync: &'a SyncService,
    bookmarks: &'a BookmarkService,
    owner: Uuid,
    library: Uuid,
    root: Uuid,
    request: PutSyncBindingRequest,
}

impl<'a> Peer<'a> {
    async fn new(
        sync: &'a SyncService,
        bookmarks: &'a BookmarkService,
        owner: Uuid,
        name: &str,
    ) -> Self {
        let library = create_normal_library(bookmarks, owner, name).await;
        let client = register_peer(sync, owner, name).await;
        Self {
            sync,
            bookmarks,
            owner,
            library: library.library.id.parse().unwrap(),
            root: library.nodes[0].id.parse().unwrap(),
            request: PutSyncBindingRequest {
                peer_id: client.peer.id,
                library_id: library.library.id,
                profile_id: Some(client.default_profile.id),
                remote_subtree_root_id: None,
                local_anchor_external_id: "bar".to_owned(),
                local_anchor_title: "Toolbar".to_owned(),
                direction: None,
                enabled: None,
            },
        }
    }

    async fn bind(&self) -> SyncPeerBindingView {
        self.sync
            .put_binding(self.owner, &self.request)
            .await
            .unwrap()
    }

    async fn cloud(&self, parent: Uuid, title: &str, url: Option<&str>, sort_key: &str) -> Uuid {
        self.bookmarks
            .create_node(
                self.owner,
                self.library,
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

    async fn preview(
        &self,
        binding: &SyncPeerBindingView,
        nodes: &[LocalNodeSnapshot],
    ) -> SyncMergePlanResponse {
        self.sync
            .preview(
                self.owner,
                &SyncPreviewRequest {
                    selection: Default::default(),
                    actor: None,
                    create_metadata: Default::default(),
                    expected_scope: None,
                    write_policy: None,
                    observation_scoped_ids: false,
                    local_snapshot_complete: true,
                    binding_id: binding.id.clone(),
                    profile_id: None,
                    direction_override: None,
                    local_anchor_external_id: binding.local_anchor_external_id.clone(),
                    local_nodes: nodes.to_vec(),
                },
            )
            .await
            .unwrap()
    }

    async fn apply(&self, plan: &SyncMergePlanResponse) -> SyncApplyResponse {
        self.sync
            .apply_plan(self.owner, &plan.plan_id, &APPLY)
            .await
            .unwrap()
    }

    async fn ack(
        &self,
        applied: &SyncApplyResponse,
        nodes: Vec<LocalNodeSnapshot>,
        maps: Vec<LocalCreatedMapping>,
    ) {
        let request = SyncAckPlanRequest {
            applied_clock: applied.new_clock,
            local_created_mappings: maps,
            final_local_nodes: nodes,
        };
        let ack = self
            .sync
            .ack_plan(self.owner, &applied.plan_id, &request)
            .await
            .unwrap();
        assert!(ack.acked);
        assert_eq!(ack.base_clock, applied.new_clock);
        assert_eq!(ack.cursor.last_applied_clock, applied.new_clock);
        let replay = self
            .sync
            .ack_plan(self.owner, &applied.plan_id, &request)
            .await
            .unwrap();
        assert_eq!(ack.cursor, replay.cursor);
        assert_eq!(
            self.sync
                .get_plan(self.owner, &applied.plan_id)
                .await
                .unwrap()
                .status,
            MergePlanStatus::Acked
        );
    }
}

fn snapshot(
    id: &str,
    parent: &str,
    title: &str,
    url: Option<&str>,
    index: u32,
) -> LocalNodeSnapshot {
    LocalNodeSnapshot {
        client_external_id: id.to_owned(),
        parent_client_external_id: parent.to_owned(),
        node_type: if url.is_some() {
            NodeType::Bookmark
        } else {
            NodeType::Folder
        },
        title: title.to_owned(),
        url: url.map(str::to_owned),
        index,
    }
}

fn browser_apply(
    nodes: &mut Vec<LocalNodeSnapshot>,
    response: &SyncApplyResponse,
) -> Vec<LocalCreatedMapping> {
    let mut created = Vec::new();
    let mut external_ids = response
        .reconciled_mappings
        .iter()
        .chain(&response.server_created_mappings)
        .map(|mapping| {
            (
                mapping.server_node_id.clone(),
                mapping.client_external_id.clone(),
            )
        })
        .collect::<HashMap<_, _>>();
    let mut groups = HashMap::<String, Vec<String>>::new();
    nodes.sort_by_key(|node| node.index);
    for node in &*nodes {
        groups
            .entry(node.parent_client_external_id.clone())
            .or_default()
            .push(node.client_external_id.clone());
    }
    assert!(
        response
            .local_apply_ops
            .iter()
            .map(|op| op.phase)
            .is_sorted()
    );
    for op in &response.local_apply_ops {
        let parent = || {
            op.parent_client_external_id
                .clone()
                .or_else(|| {
                    op.parent_server_node_id
                        .as_ref()
                        .and_then(|id| external_ids.get(id).cloned())
                })
                .unwrap()
        };
        match op.kind {
            LocalApplyKind::Create => {
                let parent = parent();
                let id = format!("created:{}", created.len());
                let siblings = groups.entry(parent.clone()).or_default();
                siblings.insert((op.target_index as usize).min(siblings.len()), id.clone());
                nodes.push(LocalNodeSnapshot {
                    client_external_id: id.clone(),
                    parent_client_external_id: parent,
                    node_type: op.node_type,
                    title: op.title.clone(),
                    url: op.url.clone(),
                    index: 0,
                });
                external_ids.insert(op.server_node_id.clone(), id.clone());
                created.push(LocalCreatedMapping {
                    server_node_id: op.server_node_id.clone(),
                    client_external_id: id,
                });
            }
            LocalApplyKind::Update | LocalApplyKind::Move => {
                let id = op.client_external_id.as_ref().unwrap();
                let node = nodes
                    .iter_mut()
                    .find(|node| &node.client_external_id == id)
                    .unwrap();
                if op.kind == LocalApplyKind::Update {
                    node.title.clone_from(&op.title);
                    node.url.clone_from(&op.url);
                } else {
                    let parent = parent();
                    groups
                        .get_mut(&node.parent_client_external_id)
                        .unwrap()
                        .retain(|existing| existing != id);
                    let siblings = groups.entry(parent.clone()).or_default();
                    siblings.insert((op.target_index as usize).min(siblings.len()), id.clone());
                    let mut ancestor = parent.as_str();
                    while let Some(p) = nodes_parent_before_move(ancestor, &groups) {
                        assert_ne!(ancestor, id);
                        ancestor = p;
                    }
                    node.parent_client_external_id = parent;
                }
            }
            LocalApplyKind::Delete => {
                let id = op.client_external_id.as_ref().unwrap();
                assert!(
                    groups.get(id).is_none_or(Vec::is_empty),
                    "parents delete after children"
                );
                let position = nodes
                    .iter()
                    .position(|node| &node.client_external_id == id)
                    .unwrap();
                let node = nodes.remove(position);
                groups
                    .get_mut(&node.parent_client_external_id)
                    .unwrap()
                    .retain(|existing| existing != id);
            }
        }
    }
    for node in nodes {
        node.index = groups[&node.parent_client_external_id]
            .iter()
            .position(|id| id == &node.client_external_id)
            .unwrap() as u32;
    }
    created
}

fn nodes_parent_before_move<'a>(
    child: &str,
    groups: &'a HashMap<String, Vec<String>>,
) -> Option<&'a str> {
    groups
        .iter()
        .find(|(_, siblings)| siblings.iter().any(|id| id == child))
        .map(|(parent, _)| parent.as_str())
}

#[tokio::test]
async fn whole_tree_sync_protects_containers_and_routes_cloud_additions_before_ack() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let mut peer = Peer::new(&sync, &bookmarks, owner, "All bookmarks").await;
    peer.request.local_anchor_external_id = "0".into();
    peer.request.local_anchor_title.clear();
    let binding = peer.bind().await;
    assert_eq!(binding.remote_subtree_root_id, peer.root.to_string());
    let mut request = SyncPreviewRequest {
        binding_id: binding.id,
        local_anchor_external_id: "0".into(),
        local_nodes: vec![
            snapshot("1", "0", "Toolbar", None, 0),
            snapshot("10", "1", "First", Some("https://first.example/"), 0),
            snapshot("2", "0", "Other", None, 1),
        ],
        selection: Default::default(),
        actor: None,
        create_metadata: Default::default(),
        expected_scope: None,
        write_policy: None,
        observation_scoped_ids: false,
        local_snapshot_complete: true,
        direction_override: None,
        profile_id: None,
    };
    request
        .selection
        .fixed_node_ids
        .extend(["1".into(), "2".into()]);
    request.selection.locked_parent_ids.insert("0".into());
    let initial = sync.preview(owner, &request).await.unwrap();
    let applied = peer.apply(&initial).await;
    assert!(applied.local_apply_ops.is_empty());
    peer.ack(&applied, request.local_nodes.clone(), vec![])
        .await;
    peer.cloud(peer.root, "New", Some("https://new.example/"), "z")
        .await;
    let scan = sync
        .preview_summary(
            owner,
            &request,
            &amagi_sync::PreviewSummaryQuery {
                prepare_if_ready: true,
            },
        )
        .await
        .unwrap();
    assert_eq!(scan.open_conflicts, 1);
    assert!(scan.plan_id.is_none());
    let draft = sync.preview(owner, &request).await.unwrap();
    let new = draft
        .items
        .iter()
        .find(|i| i.merged_title == "New")
        .unwrap();
    assert_eq!(
        new.conflict_kind,
        Some(MergeConflictKind::PeerWriteRestricted)
    );
    let target = draft
        .items
        .iter()
        .find(|i| i.client_external_id.as_deref() == Some("2"))
        .unwrap();
    let resolved = sync
        .resolve_plan(
            owner,
            &draft.plan_id,
            &SyncResolvePlanRequest {
                item_resolutions: vec![MergeItemResolution {
                    item_id: new.item_id.clone(),
                    decision: MergeItemDecision::CustomEdit,
                    custom_title: None,
                    custom_url: None,
                    custom_parent_item_id: Some(target.item_id.clone()),
                }],
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let applied = peer.apply(&resolved).await;
    assert_eq!(applied.local_apply_ops.len(), 1);
    assert_eq!(
        applied.local_apply_ops[0]
            .parent_client_external_id
            .as_deref(),
        Some("2")
    );
    let mappings = browser_apply(&mut request.local_nodes, &applied);
    peer.ack(&applied, request.local_nodes.clone(), mappings)
        .await;
    let next = sync
        .preview_summary(
            owner,
            &request,
            &amagi_sync::PreviewSummaryQuery {
                prepare_if_ready: true,
            },
        )
        .await
        .unwrap();
    assert_eq!((next.open_conflicts, next.planned_changes), (0, 0));
}

#[tokio::test]
async fn missing_items_require_evidence_and_rebinding_starts_a_fresh_alignment() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let peer = Peer::new(&sync, &bookmarks, owner, "Restored bookmarks").await;
    let binding = peer.bind().await;
    let local = vec![snapshot(
        "old-id",
        "bar",
        "Reading",
        Some("https://reading.test"),
        0,
    )];
    let initial = peer.preview(&binding, &local).await;
    let applied = peer.apply(&initial).await;
    peer.ack(&applied, local.clone(), vec![]).await;
    let incomplete = SyncPreviewRequest {
        binding_id: binding.id.clone(),
        local_anchor_external_id: "bar".into(),
        selection: Default::default(),
        actor: None,
        create_metadata: Default::default(),
        expected_scope: None,
        write_policy: None,
        observation_scoped_ids: false,
        local_snapshot_complete: false,
        local_nodes: vec![],
        direction_override: None,
        profile_id: None,
    };
    assert_eq!(
        sync.preview(owner, &incomplete).await.unwrap_err().code(),
        "local_snapshot_incomplete"
    );
    let summary = sync
        .preview_summary(
            owner,
            &SyncPreviewRequest {
                local_snapshot_complete: true,
                ..incomplete
            },
            &amagi_sync::PreviewSummaryQuery {
                prepare_if_ready: true,
            },
        )
        .await
        .unwrap();
    assert!(summary.plan_id.is_none());
    let txn = owner_txn(&database, owner).await;
    assert_eq!(
        sync_merge_plans::Entity::find().count(&txn).await.unwrap(),
        1
    );
    txn.rollback().await.unwrap();
    let absent = peer.preview(&binding, &[]).await;
    assert_eq!(summary.open_conflicts, absent.summary.hard_conflict_count);
    assert_eq!(absent.status, MergePlanStatus::Draft);
    assert!(
        absent
            .items
            .iter()
            .any(|item| item.conflict_kind == Some(MergeConflictKind::ObservedAbsence))
    );
    let mut copied = local;
    copied[0].client_external_id = "imported-id".into();
    let imported = peer.preview(&binding, &copied).await;
    assert_eq!(imported.summary.server_deletes, 0);
    assert_eq!(imported.summary.server_creates, 0);
    let id = binding.peer_id.parse().unwrap();
    let spoke_id = sync.list_sync_peers(owner).await.unwrap()[0]
        .detail
        .peer
        .spoke_id
        .as_ref()
        .unwrap()
        .parse()
        .unwrap();
    sync.update_peer(owner, id, amagi_sync::UpdatePeerRequest::Detach)
        .await
        .unwrap();
    sync.update_peer(
        owner,
        id,
        amagi_sync::UpdatePeerRequest::Rebind {
            spoke_id,
            local_store_key: "browser-bookmarks".into(),
        },
    )
    .await
    .unwrap();
    let fresh = peer.preview(&binding, &[]).await;
    assert!(fresh.is_initial_reconcile);
    assert_eq!(fresh.summary.server_deletes, 0);
    assert_eq!(fresh.summary.local_creates, 1);
}

#[tokio::test]
async fn binding_crud_and_three_rls_tables_are_owner_scoped() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    let other = Uuid::now_v7();
    insert_user(&database, owner).await;
    insert_user(&database, other).await;
    let mut peer = Peer::new(&sync, &bookmarks, owner, "Binding CRUD").await;
    let bound = peer.bind().await;
    assert_eq!(bound.remote_subtree_root_id, peer.root.to_string());
    assert_eq!((bound.base_clock, bound.last_synced_at), (0, None));
    peer.request.local_anchor_title = "Renamed toolbar".to_owned();
    peer.request.direction = Some(SyncDirection::Push);
    let bound_again = peer.bind().await;
    assert_eq!(bound.id, bound_again.id);
    assert_eq!(bound_again.direction, SyncDirection::Push);
    assert_eq!(bound_again.local_anchor_title, "Renamed toolbar");

    let query = SyncBindingsQuery {
        peer_id: peer.request.peer_id.clone(),
        library_id: Some(peer.library.to_string()),
    };
    let list = sync.list_bindings(owner, &query).await.unwrap();
    assert_eq!(list.bindings.len(), 1);
    assert_eq!(list.bindings[0].id, bound.id);
    assert_eq!(
        sync.list_bindings(other, &query).await.unwrap_err().code(),
        "peer_not_found"
    );
    assert_eq!(
        sync.delete_binding(other, &bound.id)
            .await
            .unwrap_err()
            .code(),
        "binding_not_found"
    );

    let plan = peer.preview(&bound_again, &[]).await;
    let applied = peer.apply(&plan).await;
    peer.ack(&applied, vec![], vec![]).await;
    assert_eq!(
        sync.get_plan(other, &plan.plan_id)
            .await
            .unwrap_err()
            .code(),
        "plan_not_found"
    );
    assert!(
        sync.list_bindings(owner, &query).await.unwrap().bindings[0]
            .last_synced_at
            .is_some()
    );
    let foreign = owner_txn(&database, other).await;
    assert_eq!(
        sync_peer_bindings::Entity::find()
            .count(&foreign)
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        sync_binding_observations::Entity::find()
            .count(&foreign)
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        sync_merge_plans::Entity::find()
            .count(&foreign)
            .await
            .unwrap(),
        0
    );
    let unauthorized = sync_binding_observations::ActiveModel {
        binding_id: Set(bound.id.parse().unwrap()),
        owner_user_id: Set(other),
        ..Default::default()
    }
    .insert(&foreign)
    .await
    .unwrap_err();
    assert!(unauthorized.to_string().contains("row-level security"));
    foreign.rollback().await.unwrap();

    let vault = bookmarks
        .create_vault_library(owner, "Vault")
        .await
        .unwrap();
    peer.request.library_id = vault.library.id;
    assert_eq!(
        sync.put_binding(owner, &peer.request)
            .await
            .unwrap_err()
            .code(),
        "unsupported_vault_sync"
    );

    assert!(sync.delete_binding(owner, &bound.id).await.unwrap().deleted);
    assert!(
        sync.list_bindings(owner, &query)
            .await
            .unwrap()
            .bindings
            .is_empty()
    );
    assert_eq!(
        sync.get_plan(owner, &plan.plan_id)
            .await
            .unwrap_err()
            .code(),
        "plan_not_found"
    );
    let txn = owner_txn(&database, owner).await;
    assert_eq!(
        sync_binding_observations::Entity::find()
            .count(&txn)
            .await
            .unwrap(),
        0
    );
    txn.rollback().await.unwrap();
}

#[tokio::test]
async fn wrapper_decisions_preserve_existing_node_identities() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    for (i, decision) in [
        WrapperRootDecision::ReanchorToInnerRoot,
        WrapperRootDecision::SyncWrapperToCloud,
        WrapperRootDecision::FlattenWrapperLocally,
    ]
    .into_iter()
    .enumerate()
    {
        let peer = Peer::new(&sync, &bookmarks, owner, &format!("Wrapper {i}")).await;
        let binding = peer.bind().await;
        let mut nodes = vec![
            snapshot("wrapper", "bar", "Chrome imported", None, 0),
            snapshot("inner", "wrapper", "Reading", None, 0),
        ];
        let mut original = Vec::new();
        for index in 0..25 {
            let title = format!("Bookmark {index}");
            let url = format!("https://example.test/page/{index}");
            original.push(
                peer.cloud(peer.root, &title, Some(&url), &format!("V{index:02}"))
                    .await,
            );
            nodes.push(snapshot(
                &format!("native-{index}"),
                "inner",
                &title,
                Some(&url),
                index,
            ));
        }
        let initial = peer.preview(&binding, &nodes).await;
        assert!(initial.is_initial_reconcile);
        assert_eq!(initial.summary.auto_resolved_count, 25);
        assert_eq!(
            initial.summary.hard_conflict_count + initial.summary.suggested_count,
            0
        );
        let wrapper = initial.wrapper_root_suggestion.unwrap();
        assert_eq!(wrapper.suggestion_id, "wrapper:wrapper");
        assert_eq!(wrapper.resolution, WrapperRootResolution::Pending);
        assert_eq!(wrapper.inner_external_id, "inner");
        assert_eq!(
            (wrapper.covered_node_count, wrapper.coverage_ratio),
            (25, 1.0)
        );
        let resolved = sync
            .resolve_plan(
                owner,
                &initial.plan_id,
                &SyncResolvePlanRequest {
                    wrapper_decision: Some(decision),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(resolved.status, MergePlanStatus::Ready);
        let applied = peer.apply(&resolved).await;
        assert_eq!(applied, peer.apply(&resolved).await);
        assert_eq!(applied.reconciled_mappings.len(), 25);
        assert!(
            applied
                .reconciled_mappings
                .iter()
                .all(|mapping| original.contains(&mapping.server_node_id.parse().unwrap()))
        );
        let created = browser_apply(&mut nodes, &applied);
        match decision {
            WrapperRootDecision::ReanchorToInnerRoot => {
                assert_eq!(
                    applied.updated_local_anchor_external_id.as_deref(),
                    Some("inner")
                );
                assert!(applied.local_apply_ops.is_empty());
                nodes.retain(|node| node.parent_client_external_id == "inner");
            }
            WrapperRootDecision::SyncWrapperToCloud => {
                assert_eq!(applied.server_created_mappings.len(), 2);
                assert_eq!(resolved.summary.server_moves, 25);
                assert!(applied.local_apply_ops.is_empty());
            }
            WrapperRootDecision::FlattenWrapperLocally => {
                assert_eq!(
                    applied
                        .local_apply_ops
                        .iter()
                        .filter(|op| op.kind == LocalApplyKind::Delete)
                        .count(),
                    2
                );
                assert!(
                    nodes
                        .iter()
                        .all(|node| node.parent_client_external_id == "bar")
                );
            }
        }
        peer.ack(&applied, nodes.clone(), created).await;
        let current = sync
            .list_bindings(
                owner,
                &SyncBindingsQuery {
                    peer_id: peer.request.peer_id.clone(),
                    library_id: None,
                },
            )
            .await
            .unwrap()
            .bindings
            .remove(0);
        assert_eq!(current.base_clock, applied.new_clock);
        let followup = peer.preview(&current, &nodes).await;
        assert!(!followup.is_initial_reconcile);
        assert_eq!(
            followup.summary.hard_conflict_count
                + followup.summary.server_moves
                + followup.summary.local_moves,
            0
        );
    }
}

#[tokio::test]
async fn split_suggested_folder_cascades_and_imports_both_subtrees() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let peer = Peer::new(&sync, &bookmarks, owner, "Split match").await;
    let binding = peer.bind().await;
    let remote_folder = peer.cloud(peer.root, "Reading Articles", None, "V").await;
    let mut nodes = vec![snapshot("folder", "bar", "Reading Article", None, 0)];
    for index in 0..6 {
        let url = format!("https://example.test/shared/{index}");
        let title = format!("Article {index}");
        peer.cloud(remote_folder, &title, Some(&url), &format!("V{index}"))
            .await;
        nodes.push(snapshot(
            &format!("item-{index}"),
            "folder",
            &title,
            Some(&url),
            index,
        ));
    }
    peer.cloud(
        remote_folder,
        "Remote only",
        Some("https://remote.test/"),
        "W",
    )
    .await;
    nodes.push(snapshot(
        "only-local",
        "folder",
        "Local only",
        Some("https://local.test/"),
        6,
    ));
    let draft = peer.preview(&binding, &nodes).await;
    let suggested = draft
        .items
        .iter()
        .find(|item| item.tier == MergeItemTier::Suggested)
        .unwrap();
    assert_eq!(
        suggested.server_node_id.as_deref(),
        Some(remote_folder.to_string().as_str())
    );
    assert!((0.65..0.90).contains(&suggested.confidence));
    assert!(
        suggested
            .evidence
            .iter()
            .any(|label| label.starts_with("weighted_jaccard:"))
    );
    let accepted = sync
        .resolve_plan(
            owner,
            &draft.plan_id,
            &SyncResolvePlanRequest {
                bulk_action: Some(MergeBulkAction {
                    kind: MergeBulkActionKind::AcceptAllSuggested,
                    conflict_kind_filter: None,
                }),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(accepted.summary.suggested_count, 0);
    let resolved = sync
        .resolve_plan(
            owner,
            &draft.plan_id,
            &SyncResolvePlanRequest {
                reset_item_ids: vec![suggested.item_id.clone()],
                item_resolutions: vec![MergeItemResolution {
                    item_id: suggested.item_id.clone(),
                    decision: MergeItemDecision::SplitMatch,
                    custom_title: None,
                    custom_url: None,
                    custom_parent_item_id: None,
                }],
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(resolved.status, MergePlanStatus::Ready);
    assert_eq!(resolved.summary.server_creates, 8);
    assert_eq!(resolved.summary.local_creates, 8);
    assert_eq!(
        resolved.summary.server_deletes + resolved.summary.local_deletes,
        0
    );
    let applied = peer.apply(&resolved).await;
    let mappings = browser_apply(&mut nodes, &applied);
    assert_eq!(mappings.len(), 8);
    peer.ack(&applied, nodes, mappings).await;
}

#[tokio::test]
async fn resolves_four_conflict_kinds_and_uses_the_acknowledged_base() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let peer = Peer::new(&sync, &bookmarks, owner, "Concurrent edits").await;
    let binding = peer.bind().await;
    let mut nodes = Vec::new();
    let mut ids = HashMap::new();
    for (index, folder) in ["A", "B", "F", "G", "P"].into_iter().enumerate() {
        ids.insert(
            folder,
            peer.cloud(peer.root, folder, None, &format!("V{index}"))
                .await,
        );
        nodes.push(snapshot(folder, "bar", folder, None, index as u32));
    }
    let moved = peer
        .cloud(peer.root, "Moved", Some("https://example.test/moved"), "W")
        .await;
    nodes.push(snapshot(
        "moved",
        "bar",
        "Moved",
        Some("https://example.test/moved"),
        5,
    ));
    let edited = peer
        .cloud(peer.root, "Edit", Some("https://example.test/edit"), "X")
        .await;
    nodes.push(snapshot(
        "edit",
        "bar",
        "Edit",
        Some("https://example.test/edit"),
        6,
    ));
    let base = peer.preview(&binding, &nodes).await;
    let applied = peer.apply(&base).await;
    peer.ack(&applied, nodes.clone(), vec![]).await;

    let move_cloud = async |id, parent_id| {
        bookmarks
            .move_node(
                owner,
                id,
                &MoveNodeRequest {
                    parent_id,
                    sort_key: Some("V".to_owned()),
                },
            )
            .await
    };
    move_cloud(ids["B"], ids["A"]).await.unwrap();
    move_cloud(moved, ids["G"]).await.unwrap();
    peer.cloud(
        ids["P"],
        "New cloud child",
        Some("https://child.test/"),
        "V",
    )
    .await;
    bookmarks
        .update_node(
            owner,
            edited,
            &UpdateNodeRequest {
                title: None,
                url: Some("https://example.test/remote".to_owned()),
                sort_key: None,
            },
        )
        .await
        .unwrap();
    nodes
        .iter_mut()
        .find(|node| node.client_external_id == "A")
        .unwrap()
        .parent_client_external_id = "B".to_owned();
    nodes
        .iter_mut()
        .find(|node| node.client_external_id == "moved")
        .unwrap()
        .parent_client_external_id = "F".to_owned();
    nodes
        .iter_mut()
        .find(|node| node.client_external_id == "edit")
        .unwrap()
        .url = Some("https://example.test/local".to_owned());
    nodes.retain(|node| node.client_external_id != "P");

    let draft = peer.preview(&binding, &nodes).await;
    assert!(!draft.is_initial_reconcile);
    assert_eq!(draft.base_clock, applied.new_clock);
    assert_eq!(draft.status, MergePlanStatus::Draft);
    for conflict in [
        MergeConflictKind::ConcurrentUpdate,
        MergeConflictKind::MoveMoveConflict,
        MergeConflictKind::DeleteParentVsAddChild,
        MergeConflictKind::MoveCycle,
    ] {
        assert!(
            draft
                .items
                .iter()
                .any(|item| item.conflict_kind == Some(conflict)),
            "missing {conflict:?}"
        );
    }
    assert_eq!(
        sync.apply_plan(owner, &draft.plan_id, &APPLY)
            .await
            .unwrap_err()
            .code(),
        "plan_has_unresolved_conflicts"
    );
    let ready = sync
        .resolve_plan(
            owner,
            &draft.plan_id,
            &SyncResolvePlanRequest {
                bulk_action: Some(MergeBulkAction {
                    kind: MergeBulkActionKind::ResolveConflictsKeepRemote,
                    conflict_kind_filter: None,
                }),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(ready.status, MergePlanStatus::Ready);
    assert_eq!(ready.summary.resolved_conflict_count, 5);
    let applied = peer.apply(&ready).await;
    let created = browser_apply(&mut nodes, &applied);
    peer.ack(&applied, nodes.clone(), created).await;

    nodes
        .iter_mut()
        .find(|node| node.client_external_id == "edit")
        .unwrap()
        .title = "New local title".to_owned();
    bookmarks
        .update_node(
            owner,
            edited,
            &UpdateNodeRequest {
                title: None,
                url: Some("https://example.test/latest".to_owned()),
                sort_key: None,
            },
        )
        .await
        .unwrap();
    let incremental = peer.preview(&binding, &nodes).await;
    assert_eq!(incremental.status, MergePlanStatus::Ready);
    assert_eq!(incremental.base_clock, applied.new_clock);
    assert_eq!(
        (
            incremental.summary.server_updates,
            incremental.summary.local_updates
        ),
        (1, 1)
    );
    let applied = peer.apply(&incremental).await;
    let created = browser_apply(&mut nodes, &applied);
    peer.ack(&applied, nodes, created).await;
    let cloud = bookmarks.node(owner, edited).await.unwrap().node;
    assert_eq!(cloud.title, "New local title");
    assert_eq!(cloud.url.as_deref(), Some("https://example.test/latest"));
}

#[tokio::test]
async fn apply_reports_stale_expired_and_unconfirmed_plans_and_rolls_back_failed_writes() {
    let (_postgres, admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let peer = Peer::new(&sync, &bookmarks, owner, "Transactional apply").await;
    let binding = peer.bind().await;
    let local = vec![snapshot(
        "local",
        "bar",
        "Local",
        Some("https://local.test/"),
        0,
    )];
    let plan = peer.preview(&binding, &local).await;
    assert_eq!(
        sync.apply_plan(owner, &plan.plan_id, &SyncApplyRequest { confirm: false })
            .await
            .unwrap_err()
            .code(),
        "confirmation_required"
    );
    peer.cloud(
        peer.root,
        "Concurrent bookmark",
        Some("https://cloud.test/"),
        "V",
    )
    .await;
    assert_eq!(
        sync.apply_plan(owner, &plan.plan_id, &APPLY)
            .await
            .unwrap_err()
            .code(),
        "plan_stale"
    );

    let expired = peer.preview(&binding, &local).await;
    let admin = admin.connection().unwrap();
    sync_merge_plans::ActiveModel {
        id: Set(expired.plan_id.parse().unwrap()),
        expires_at: Set(chrono::DateTime::UNIX_EPOCH.fixed_offset()),
        ..Default::default()
    }
    .update(admin)
    .await
    .unwrap();
    assert_eq!(
        sync.apply_plan(owner, &expired.plan_id, &APPLY)
            .await
            .unwrap_err()
            .code(),
        "plan_expired"
    );
    assert_eq!(
        sync.get_plan(owner, &expired.plan_id).await.unwrap().status,
        MergePlanStatus::Expired
    );

    let ready = peer.preview(&binding, &local).await;
    let before = bookmarks.tree(owner, peer.library).await.unwrap();
    admin.execute_unprepared(
        "CREATE FUNCTION fail_sync_audit() RETURNS trigger LANGUAGE plpgsql AS $$
         BEGIN IF NEW.event_type = 'sync.apply' THEN RAISE EXCEPTION 'forced write failure'; END IF; RETURN NEW; END $$;
         CREATE TRIGGER fail_sync_audit BEFORE INSERT ON audit_events
         FOR EACH ROW EXECUTE FUNCTION fail_sync_audit();",
    ).await.unwrap();
    assert_eq!(
        sync.apply_plan(owner, &ready.plan_id, &APPLY)
            .await
            .unwrap_err()
            .code(),
        "database_query_failed"
    );
    let after = bookmarks.tree(owner, peer.library).await.unwrap();
    assert_eq!(before.nodes, after.nodes);
    assert_eq!(
        before.library.current_revision_clock,
        after.library.current_revision_clock
    );
    assert_eq!(
        sync.get_plan(owner, &ready.plan_id).await.unwrap().status,
        MergePlanStatus::Ready
    );
    admin
        .execute_unprepared(
            "DROP TRIGGER fail_sync_audit ON audit_events; DROP FUNCTION fail_sync_audit();",
        )
        .await
        .unwrap();
    let applied = peer.apply(&ready).await;
    assert_eq!(applied.new_clock, ready.remote_clock + 1);
    assert_eq!(applied, peer.apply(&ready).await);
    let mut local = local;
    let mappings = browser_apply(&mut local, &applied);
    let bad_ack = SyncAckPlanRequest {
        applied_clock: applied.new_clock,
        local_created_mappings: vec![],
        final_local_nodes: local.clone(),
    };
    assert_eq!(
        sync.ack_plan(owner, &ready.plan_id, &bad_ack)
            .await
            .unwrap_err()
            .code(),
        "final_local_snapshot_invalid"
    );
    assert_eq!(
        sync.get_plan(owner, &ready.plan_id).await.unwrap().status,
        MergePlanStatus::Applied
    );
    peer.ack(&applied, local, mappings).await;
}

#[tokio::test]
async fn resolving_delete_vs_move_restores_the_uuid_under_a_live_parent() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let peer = Peer::new(&sync, &bookmarks, owner, "Tombstone move").await;
    let binding = peer.bind().await;
    let old = peer.cloud(peer.root, "Old parent", None, "U").await;
    let moved = peer
        .cloud(old, "Moved", Some("https://example.test/moved"), "V")
        .await;
    let new = peer.cloud(peer.root, "New parent", None, "W").await;
    let mut nodes = vec![
        snapshot("old", "bar", "Old parent", None, 0),
        snapshot(
            "moved",
            "old",
            "Moved",
            Some("https://example.test/moved"),
            0,
        ),
        snapshot("new", "bar", "New parent", None, 1),
    ];
    let initial = peer.apply(&peer.preview(&binding, &nodes).await).await;
    peer.ack(&initial, nodes.clone(), vec![]).await;
    bookmarks
        .delete_node(
            owner,
            old,
            &amagi_bookmarks::DeleteNodeRequest { recursive: true },
        )
        .await
        .unwrap();
    nodes[1].parent_client_external_id = "new".to_owned();
    let draft = peer.preview(&binding, &nodes).await;
    let conflict = draft
        .items
        .iter()
        .find(|item| item.conflict_kind == Some(MergeConflictKind::DeleteVsMove))
        .unwrap();
    assert_eq!(
        conflict.server_node_id.as_deref(),
        Some(moved.to_string().as_str())
    );
    let ready = sync
        .resolve_plan(
            owner,
            &draft.plan_id,
            &SyncResolvePlanRequest {
                item_resolutions: vec![
                    MergeItemResolution {
                        item_id: format!("entity:server:{old}"),
                        decision: MergeItemDecision::KeepRemote,
                        custom_title: None,
                        custom_url: None,
                        custom_parent_item_id: None,
                    },
                    MergeItemResolution {
                        item_id: conflict.item_id.clone(),
                        decision: MergeItemDecision::KeepLocal,
                        custom_title: None,
                        custom_url: None,
                        custom_parent_item_id: None,
                    },
                ],
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(ready.status, MergePlanStatus::Ready);
    let applied = peer.apply(&ready).await;
    let created = browser_apply(&mut nodes, &applied);
    peer.ack(&applied, nodes, created).await;
    let restored = bookmarks.node(owner, moved).await.unwrap().node;
    assert_eq!(
        restored.parent_id.as_deref(),
        Some(new.to_string().as_str())
    );
    assert!(!restored.is_deleted);
}

#[tokio::test]
async fn a_new_preview_can_recover_an_unacknowledged_apply_at_the_same_clock() {
    let (_postgres, admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let peer = Peer::new(&sync, &bookmarks, owner, "Same-clock plans").await;
    let binding = peer.bind().await;

    let first = peer.preview(&binding, &[]).await;
    let concurrent = peer.preview(&binding, &[]).await;
    let applied = peer.apply(&first).await;
    assert_eq!(applied.new_clock, concurrent.remote_clock);
    // The API clock that stamped the preview can be ahead of the database clock.
    sync_merge_plans::ActiveModel {
        id: Set(concurrent.plan_id.parse().unwrap()),
        created_at: Set((chrono::Utc::now() + chrono::Duration::minutes(1)).fixed_offset()),
        ..Default::default()
    }
    .update(admin.connection().unwrap())
    .await
    .unwrap();
    assert_eq!(
        sync.apply_plan(owner, &concurrent.plan_id, &APPLY)
            .await
            .unwrap_err()
            .code(),
        "plan_stale"
    );

    let next_plan = peer.preview(&binding, &[]).await;
    let recovered = peer.apply(&next_plan).await;
    assert_eq!(applied.new_clock, recovered.new_clock);
    assert_eq!(applied, peer.apply(&first).await);
    let ack = SyncAckPlanRequest {
        applied_clock: applied.new_clock,
        final_local_nodes: vec![],
        local_created_mappings: vec![],
    };
    assert_eq!(
        sync.ack_plan(owner, &first.plan_id, &ack)
            .await
            .unwrap_err()
            .code(),
        "plan_stale"
    );
    peer.ack(&recovered, vec![], vec![]).await;
}

#[tokio::test]
async fn projection_and_direction_guard_cloud_writes_and_preserve_hidden_nodes() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let peer = Peer::new(&sync, &bookmarks, owner, "Projection").await;
    let binding = peer.bind().await;
    let hidden = peer.cloud(peer.root, "Hidden folder", None, "U").await;
    peer.cloud(hidden, "Hidden bookmark", Some("https://hidden.test/"), "V")
        .await;
    let readonly = peer.cloud(peer.root, "Read-only folder", None, "V").await;
    let bookmark = peer
        .cloud(
            readonly,
            "Read-only bookmark",
            Some("https://readonly.test/"),
            "V",
        )
        .await;
    for (matcher, action) in [(hidden, "exclude"), (readonly, "readonly")] {
        sync.create_profile_rule(
            owner,
            binding.profile_id.as_ref().unwrap().parse().unwrap(),
            &amagi_sync::CreateSyncProfileRuleRequest {
                rule_order: 10,
                action: action.to_owned(),
                matcher_type: "folder_id".to_owned(),
                matcher_value: matcher.to_string(),
                options: serde_json::json!({}),
            },
        )
        .await
        .unwrap();
    }
    let mut local = vec![
        snapshot("readonly", "bar", "Read-only folder", None, 0),
        snapshot(
            "bookmark",
            "readonly",
            "Read-only bookmark",
            Some("https://readonly.test/"),
            0,
        ),
    ];
    let initial = peer.preview(&binding, &local).await;
    assert!(
        initial
            .items
            .iter()
            .all(|item| !item.merged_title.starts_with("Hidden"))
    );
    let applied = peer.apply(&initial).await;
    assert!(applied.local_apply_ops.is_empty());
    peer.ack(&applied, local.clone(), vec![]).await;

    local[1].title = "Changed locally".to_owned();
    local.push(snapshot(
        "new",
        "bar",
        "Local only",
        Some("https://local.test/"),
        1,
    ));
    let pull_plan = sync
        .preview(
            owner,
            &SyncPreviewRequest {
                selection: Default::default(),
                actor: None,
                create_metadata: Default::default(),
                expected_scope: None,
                write_policy: None,
                observation_scoped_ids: false,
                local_snapshot_complete: true,
                binding_id: binding.id.clone(),
                profile_id: None,
                direction_override: Some(SyncDirection::Pull),
                local_anchor_external_id: "bar".to_owned(),
                local_nodes: local.clone(),
            },
        )
        .await
        .unwrap();
    let draft = pull_plan
        .items
        .iter()
        .find(|item| item.conflict_kind == Some(MergeConflictKind::ProjectionViolation))
        .unwrap();
    assert_eq!(
        draft.server_node_id.as_deref(),
        Some(bookmark.to_string().as_str())
    );
    let ready = sync
        .resolve_plan(
            owner,
            &pull_plan.plan_id,
            &SyncResolvePlanRequest {
                item_resolutions: vec![MergeItemResolution {
                    item_id: draft.item_id.clone(),
                    decision: MergeItemDecision::KeepRemote,
                    custom_title: None,
                    custom_url: None,
                    custom_parent_item_id: None,
                }],
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(
        ready.summary.server_updates
            + ready.summary.server_moves
            + ready.summary.server_creates
            + ready.summary.server_deletes,
        0
    );
    let applied = peer.apply(&ready).await;
    let created = browser_apply(&mut local, &applied);
    assert_eq!(local[1].title, "Read-only bookmark");
    peer.ack(&applied, local.clone(), created).await;

    peer.cloud(peer.root, "Remote only", Some("https://remote.test/"), "X")
        .await;
    let push_plan = sync
        .preview(
            owner,
            &SyncPreviewRequest {
                selection: Default::default(),
                actor: None,
                create_metadata: Default::default(),
                expected_scope: None,
                write_policy: None,
                observation_scoped_ids: false,
                local_snapshot_complete: true,
                binding_id: binding.id,
                profile_id: None,
                direction_override: Some(SyncDirection::Push),
                local_anchor_external_id: "bar".to_owned(),
                local_nodes: local.clone(),
            },
        )
        .await
        .unwrap();
    assert_eq!(push_plan.summary.server_creates, 1);
    let applied = peer.apply(&push_plan).await;
    assert!(applied.local_apply_ops.is_empty());
    peer.ack(&applied, local, vec![]).await;
}

#[tokio::test]
async fn ack_requires_all_planned_nodes_in_order_with_exact_urls() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let peer = Peer::new(&sync, &bookmarks, owner, "Ordered tree").await;
    let binding = peer.bind().await;
    let separator = bookmarks
        .create_node(
            owner,
            peer.library,
            &CreateNodeRequest {
                node_type: NodeType::Separator,
                parent_id: Some(peer.root),
                title: String::new(),
                url: None,
                sort_key: Some("A".to_owned()),
            },
        )
        .await
        .unwrap();
    let folder = peer.cloud(peer.root, "Reading", None, "B").await;
    peer.cloud(folder, "Article", Some("https://article.test"), "A")
        .await;

    let plan = peer.preview(&binding, &[]).await;
    assert_eq!(plan.summary.local_creates, 3);
    let applied = peer.apply(&plan).await;
    assert!(
        applied
            .local_apply_ops
            .iter()
            .any(|op| { op.kind == LocalApplyKind::Create && op.server_node_id == separator.id })
    );
    let mut nodes = Vec::new();
    let mappings = browser_apply(&mut nodes, &applied);
    let mut missing = nodes.clone();
    missing.retain(|n| n.node_type != NodeType::Separator);
    let mut partial = mappings.clone();
    partial.retain(|m| m.server_node_id != separator.id);
    let mut changed = nodes.clone();
    changed
        .iter_mut()
        .find(|n| n.node_type == NodeType::Bookmark)
        .unwrap()
        .url = Some("https://article.test/".to_owned());
    let mut reordered = nodes.clone();
    for node in &mut reordered {
        if node.parent_client_external_id == binding.local_anchor_external_id {
            node.index = 1 - node.index;
        }
    }
    for (local_created_mappings, final_local_nodes) in [
        (partial, missing),
        (mappings.clone(), changed),
        (mappings.clone(), reordered),
    ] {
        let request = SyncAckPlanRequest {
            applied_clock: applied.new_clock,
            local_created_mappings,
            final_local_nodes,
        };
        assert_eq!(
            sync.ack_plan(owner, &applied.plan_id, &request)
                .await
                .unwrap_err()
                .code(),
            "final_local_snapshot_invalid"
        );
    }
    peer.ack(&applied, nodes.clone(), mappings).await;
    let next = peer.preview(&binding, &nodes).await;
    assert_eq!(next.summary.local_updates + next.summary.server_updates, 0);
    assert_eq!(next.summary.local_creates + next.summary.server_deletes, 0);
    assert!(
        bookmarks
            .tree(owner, peer.library)
            .await
            .unwrap()
            .nodes
            .iter()
            .any(|n| n.id == separator.id)
    );
}

#[tokio::test]
async fn alternating_peers_advance_independent_bases_on_one_library() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let a = Peer::new(&sync, &bookmarks, owner, "Client A").await;
    let second_client = register_peer(&sync, owner, "Client B").await;
    let b = Peer {
        sync: &sync,
        bookmarks: &bookmarks,
        owner,
        library: a.library,
        root: a.root,
        request: PutSyncBindingRequest {
            peer_id: second_client.peer.id,
            profile_id: Some(second_client.default_profile.id),
            local_anchor_external_id: "b-bar".to_owned(),
            ..a.request.clone()
        },
    };
    let bindings = [a.bind().await, b.bind().await];
    let server = a
        .cloud(a.root, "Shared", Some("https://shared.test/"), "A")
        .await;
    let mut nodes = [
        vec![snapshot(
            "a-item",
            "bar",
            "Shared",
            Some("https://shared.test/"),
            0,
        )],
        vec![snapshot(
            "b-item",
            "b-bar",
            "Shared",
            Some("https://shared.test/"),
            0,
        )],
    ];
    let mut clocks = [0, 0];
    for (index, peer) in [&a, &b].into_iter().enumerate() {
        let plan = peer.preview(&bindings[index], &nodes[index]).await;
        assert!(plan.is_initial_reconcile);
        let applied = peer.apply(&plan).await;
        assert_eq!(
            applied.reconciled_mappings[0].server_node_id,
            server.to_string()
        );
        clocks[index] = applied.new_clock;
        peer.ack(&applied, nodes[index].clone(), vec![]).await;
    }
    nodes[0][0].title = "Edited by A".to_owned();
    for index in [0, 1, 1, 0, 0, 1] {
        let peer = [&a, &b][index];
        let plan = peer.preview(&bindings[index], &nodes[index]).await;
        assert_eq!(plan.base_clock, clocks[index]);
        assert_eq!(plan.status, MergePlanStatus::Ready);
        let applied = peer.apply(&plan).await;
        let created = browser_apply(&mut nodes[index], &applied);
        clocks[index] = applied.new_clock;
        peer.ack(&applied, nodes[index].clone(), created).await;
        if index == 1 && nodes[1][0].url.as_deref() == Some("https://shared.test/") {
            assert_eq!(nodes[1][0].title, "Edited by A");
            nodes[1][0].url = Some("https://shared.test/edited-by-b".to_owned());
        }
        if index == 0
            && nodes[0].len() == 1
            && nodes[0][0].url.as_deref() == Some("https://shared.test/edited-by-b")
        {
            nodes[0].push(snapshot(
                "a-new",
                "bar",
                "Added by A",
                Some("https://new.test/"),
                1,
            ));
        }
    }
    assert_eq!(clocks[0], clocks[1]);
    assert_eq!(nodes[0][0].url, nodes[1][0].url);
    assert_eq!(nodes[1][1].title, "Added by A");
    assert_ne!(
        nodes[0][1].client_external_id,
        nodes[1][1].client_external_id
    );
    let cloud = bookmarks.tree(owner, a.library).await.unwrap();
    assert_eq!(cloud.nodes.len(), 3);
    assert!(cloud.nodes.iter().any(|node| node.id == server.to_string()
        && node.title == "Edited by A"
        && node.url.as_deref() == Some("https://shared.test/edited-by-b")));
}

#[tokio::test]
async fn rebuild_recovers_renamed_folders_and_wrapped_roots() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    for wrapped in [false, true] {
        let peer = Peer::new(
            &sync,
            &bookmarks,
            owner,
            &format!("Rebuild wrapped={wrapped}"),
        )
        .await;
        let folder = peer.cloud(peer.root, "Cloud folder", None, "A").await;
        let nested = peer.cloud(folder, "Nested", None, "A").await;
        let one = peer
            .cloud(nested, "One", Some("https://one.test/"), "A")
            .await;
        let two = peer
            .cloud(nested, "Two", Some("https://two.test/"), "B")
            .await;
        let node = |id: &str, parent: Option<&str>, title: &str, url: Option<&str>| {
            LocalNodeSnapshotInput {
                client_external_id: id.to_owned(),
                parent_client_external_id: parent.map(str::to_owned),
                node_type: if url.is_some() { "bookmark" } else { "folder" }.to_owned(),
                title: title.to_owned(),
                url: url.map(str::to_owned),
                folder_path: None,
            }
        };
        let mut nodes = Vec::new();
        if wrapped {
            nodes.extend([
                node("L_root_new", None, "New root", None),
                node("L_root_old", Some("L_root_new"), "Old root", None),
            ]);
        }
        nodes.extend([
            node(
                "folder",
                wrapped.then_some("L_root_old"),
                "Renamed locally",
                None,
            ),
            node("nested", Some("folder"), "Nested", None),
            node("one", Some("nested"), "One", Some("https://one.test/")),
            node("two", Some("nested"), "Two", Some("https://two.test/")),
        ]);
        let request = RebuildMappingsRequest {
            peer_id: peer.request.peer_id,
            library_id: peer.request.library_id,
            profile_id: peer.request.profile_id,
            dry_run: true,
            local_nodes: nodes,
        };
        let preview = sync.rebuild_mappings(owner, &request).await.unwrap();
        assert_eq!(preview.summary.created_mappings, 4);
        assert_eq!(
            preview.summary.unmatched_local_nodes,
            if wrapped { 2 } else { 0 }
        );
        for (id, external_id) in [
            (folder, "folder"),
            (nested, "nested"),
            (one, "one"),
            (two, "two"),
        ] {
            assert!(preview.mappings.iter().any(|mapping| {
                mapping.server_node_id == id.to_string()
                    && mapping.client_external_id == external_id
            }));
        }
        let saved = sync
            .rebuild_mappings(
                owner,
                &RebuildMappingsRequest {
                    dry_run: false,
                    ..request.clone()
                },
            )
            .await
            .unwrap();
        assert_eq!(saved.mappings, preview.mappings);
        let next = sync.rebuild_mappings(owner, &request).await.unwrap();
        assert_eq!(next.summary.preserved_mappings, 4);
        assert_eq!(next.summary.created_mappings, 0);
    }
}

#[tokio::test]
async fn wrapped_tree_reconciliation_and_incremental_merge_scale_past_a_thousand_nodes() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let peer = Peer::new(&sync, &bookmarks, owner, "Large wrapped tree").await;
    let binding = peer.bind().await;
    let mut nodes = vec![
        snapshot("new-root", "bar", "Imported", None, 0),
        snapshot("old-root", "new-root", "Old toolbar", None, 0),
    ];
    let mut rows = Vec::new();
    let mut first_marks = Vec::new();
    for group in 0..32 {
        let folder = Uuid::now_v7();
        let folder_title = format!("Folder {group}");
        let folder_external_id = format!("folder-{group}");
        rows.push(bookmark_nodes::ActiveModel {
            id: Set(folder),
            library_id: Set(peer.library),
            node_type: Set("folder".to_owned()),
            parent_id: Set(Some(peer.root)),
            sort_key: Set(format!("V{group:02}")),
            title: Set(folder_title.clone()),
            ..Default::default()
        });
        nodes.push(snapshot(
            &folder_external_id,
            "old-root",
            &folder_title,
            None,
            group,
        ));
        for index in 0..40 {
            let id = Uuid::now_v7();
            let title = format!("Bookmark {group}/{index}");
            let url = format!("https://scale.test/{group}/{index}");
            rows.push(bookmark_nodes::ActiveModel {
                id: Set(id),
                library_id: Set(peer.library),
                node_type: Set("bookmark".to_owned()),
                parent_id: Set(Some(folder)),
                sort_key: Set(format!("V{index:02}")),
                title: Set(title.clone()),
                url: Set(Some(url.clone())),
                url_normalized: Set(Some(url.clone())),
                ..Default::default()
            });
            if index == 0 {
                first_marks.push(id);
            }
            nodes.push(snapshot(
                &format!("mark-{group}-{index}"),
                &folder_external_id,
                &title,
                Some(&url),
                index,
            ));
        }
    }
    let txn = owner_txn(&database, owner).await;
    bookmark_nodes::Entity::insert_many(rows)
        .exec(&txn)
        .await
        .unwrap();
    txn.commit().await.unwrap();

    let started = Instant::now();
    let plan = peer.preview(&binding, &nodes).await;
    let elapsed = started.elapsed();
    assert!(
        elapsed < Duration::from_secs(3),
        "initial preview took {elapsed:?}"
    );
    assert_eq!(plan.summary.auto_resolved_count, 1_312);
    let wrapper = plan.wrapper_root_suggestion.as_ref().unwrap();
    assert_eq!(wrapper.inner_external_id, "old-root");
    assert_eq!(wrapper.covered_node_count, 1_312);

    let resolve = async |request| {
        sync.resolve_plan(owner, &plan.plan_id, &request)
            .await
            .unwrap()
    };
    let reanchor = || SyncResolvePlanRequest {
        wrapper_decision: Some(WrapperRootDecision::ReanchorToInnerRoot),
        ..Default::default()
    };
    for id in ["wrapper", wrapper.suggestion_id.as_str()] {
        assert_eq!(
            resolve(reanchor())
                .await
                .wrapper_root_suggestion
                .unwrap()
                .resolution,
            WrapperRootResolution::ReanchorToInnerRoot
        );
        assert_eq!(
            resolve(SyncResolvePlanRequest {
                reset_item_ids: vec![id.to_owned()],
                ..Default::default()
            })
            .await
            .wrapper_root_suggestion
            .unwrap()
            .resolution,
            WrapperRootResolution::Pending
        );
    }
    resolve(reanchor()).await;
    let cleared = resolve(SyncResolvePlanRequest {
        clear_resolutions: true,
        ..Default::default()
    })
    .await;
    assert_eq!(
        cleared.wrapper_root_suggestion.unwrap().resolution,
        WrapperRootResolution::Pending
    );

    let applied = peer.apply(&resolve(reanchor()).await).await;
    assert_eq!(
        applied.updated_local_anchor_external_id.as_deref(),
        Some("old-root")
    );
    assert!(applied.local_apply_ops.is_empty());
    nodes.drain(..2);
    peer.ack(&applied, nodes.clone(), vec![]).await;
    let current = sync
        .list_bindings(
            owner,
            &SyncBindingsQuery {
                peer_id: peer.request.peer_id.clone(),
                library_id: None,
            },
        )
        .await
        .unwrap()
        .bindings
        .remove(0);
    assert_eq!(current.local_anchor_external_id, "old-root");

    nodes
        .iter_mut()
        .find(|node| node.client_external_id == "mark-0-0")
        .unwrap()
        .title = "Local edit".to_owned();
    bookmarks
        .update_node(
            owner,
            first_marks[1],
            &UpdateNodeRequest {
                title: Some("Cloud edit".to_owned()),
                url: None,
                sort_key: None,
            },
        )
        .await
        .unwrap();
    let started = Instant::now();
    let followup = peer.preview(&current, &nodes).await;
    let elapsed = started.elapsed();
    assert!(
        elapsed < Duration::from_secs(3),
        "incremental preview took {elapsed:?}"
    );
    assert!(!followup.is_initial_reconcile);
    assert_eq!(followup.base_clock, applied.new_clock);
    assert_eq!(followup.status, MergePlanStatus::Ready);
    assert_eq!(followup.items.len(), 1_312);
    assert_eq!(
        (
            followup.summary.server_updates,
            followup.summary.local_updates
        ),
        (1, 1)
    );
    assert_eq!(
        followup.summary.server_creates + followup.summary.local_creates,
        0
    );
    let applied = peer.apply(&followup).await;
    let mappings = browser_apply(&mut nodes, &applied);
    assert!(mappings.is_empty());
    assert_eq!(
        nodes
            .iter()
            .find(|node| node.client_external_id == "mark-1-0")
            .unwrap()
            .title,
        "Cloud edit"
    );
    peer.ack(&applied, nodes, mappings).await;
    assert!(
        bookmarks
            .tree(owner, peer.library)
            .await
            .unwrap()
            .nodes
            .iter()
            .any(|node| { node.id == first_marks[0].to_string() && node.title == "Local edit" })
    );
}

#[tokio::test]
async fn resolution_resets_and_bulk_scope_preserve_valid_custom_edits() {
    let (_postgres, _admin, database, sync, bookmarks) = rls_services().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let peer = Peer::new(&sync, &bookmarks, owner, "Resolve decisions").await;
    let binding = peer.bind().await;
    let folder = peer.cloud(peer.root, "Folder", None, "A").await;
    let child = peer.cloud(folder, "Descendant", None, "A").await;
    let removed = peer.cloud(peer.root, "To delete", None, "B").await;
    let title = peer
        .cloud(peer.root, "Title", Some("https://title.test/"), "C")
        .await;
    let url = peer
        .cloud(peer.root, "URL", Some("https://url.test/original"), "D")
        .await;
    let mut nodes = vec![
        snapshot("folder", "bar", "Folder", None, 0),
        snapshot("descendant", "folder", "Descendant", None, 0),
        snapshot("removed", "bar", "To delete", None, 1),
        snapshot("title", "bar", "Title", Some("https://title.test/"), 2),
        snapshot("url", "bar", "URL", Some("https://url.test/original"), 3),
    ];
    let initial = peer.preview(&binding, &nodes).await;
    peer.ack(&peer.apply(&initial).await, nodes.clone(), vec![])
        .await;
    nodes[0].title = "Local folder".to_owned();
    nodes[3].title = "Local title".to_owned();
    nodes[4].url = Some("https://url.test/local".to_owned());
    for (id, title, url) in [
        (folder, Some("Cloud folder"), None),
        (title, Some("Cloud title"), None),
        (url, None, Some("https://url.test/cloud")),
    ] {
        bookmarks
            .update_node(
                owner,
                id,
                &UpdateNodeRequest {
                    title: title.map(str::to_owned),
                    url: url.map(str::to_owned),
                    sort_key: None,
                },
            )
            .await
            .unwrap();
    }
    bookmarks
        .delete_node(owner, removed, &DeleteNodeRequest { recursive: false })
        .await
        .unwrap();
    let draft = peer.preview(&binding, &nodes).await;
    assert_eq!(draft.status, MergePlanStatus::Draft);
    assert_eq!(draft.summary.hard_conflict_count, 4);

    let id = |server| format!("entity:server:{server}");
    let confirm_removed = || MergeItemResolution {
        item_id: id(removed),
        decision: MergeItemDecision::KeepRemote,
        custom_title: None,
        custom_url: None,
        custom_parent_item_id: None,
    };
    let resolve = async |request| sync.resolve_plan(owner, &draft.plan_id, &request).await;
    for (kind, expected) in [
        (
            MergeBulkActionKind::ResolveTitleConflictsKeepRemote,
            "Cloud title",
        ),
        (
            MergeBulkActionKind::ResolveTitleConflictsKeepLocal,
            "Local title",
        ),
    ] {
        let filtered = resolve(SyncResolvePlanRequest {
            clear_resolutions: true,
            bulk_action: Some(MergeBulkAction {
                kind,
                conflict_kind_filter: Some(MergeConflictKind::MoveMoveConflict),
            }),
            ..Default::default()
        })
        .await
        .unwrap();
        assert_eq!(filtered.summary.resolved_conflict_count, 0);
        let titled = resolve(SyncResolvePlanRequest {
            bulk_action: Some(MergeBulkAction {
                kind,
                conflict_kind_filter: Some(MergeConflictKind::ConcurrentUpdate),
            }),
            ..Default::default()
        })
        .await
        .unwrap();
        assert_eq!(titled.status, MergePlanStatus::Draft);
        assert_eq!(titled.summary.resolved_conflict_count, 2);
        assert_eq!(
            titled
                .items
                .iter()
                .find(|item| item.item_id == id(title))
                .unwrap()
                .merged_title,
            expected
        );
        assert!(
            titled
                .items
                .iter()
                .find(|item| item.item_id == id(url))
                .unwrap()
                .resolution
                .is_none()
        );
    }
    for (kind, decision) in [
        (
            MergeBulkActionKind::ResolveConflictsKeepLocal,
            MergeItemDecision::KeepLocal,
        ),
        (
            MergeBulkActionKind::ResolveConflictsKeepRemote,
            MergeItemDecision::KeepRemote,
        ),
        (
            MergeBulkActionKind::ResolveConflictsKeepBoth,
            MergeItemDecision::KeepBoth,
        ),
    ] {
        let ready = resolve(SyncResolvePlanRequest {
            clear_resolutions: true,
            item_resolutions: vec![confirm_removed()],
            bulk_action: Some(MergeBulkAction {
                kind,
                conflict_kind_filter: Some(MergeConflictKind::ConcurrentUpdate),
            }),
            ..Default::default()
        })
        .await
        .unwrap();
        assert_eq!(ready.status, MergePlanStatus::Ready);
        assert_eq!(ready.summary.resolved_conflict_count, 4);
        assert_eq!(
            ready
                .items
                .iter()
                .find(|item| item.item_id == id(url))
                .unwrap()
                .resolution,
            Some(decision)
        );
    }
    let partial = resolve(SyncResolvePlanRequest {
        reset_item_ids: vec![id(url)],
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(partial.status, MergePlanStatus::Draft);
    assert_eq!(partial.summary.resolved_conflict_count, 3);

    let custom = |key, url: Option<&str>, parent: Option<Uuid>| MergeItemResolution {
        item_id: id(key),
        decision: MergeItemDecision::CustomEdit,
        custom_title: Some(" Custom title ".to_owned()),
        custom_url: url.map(str::to_owned),
        custom_parent_item_id: parent.map(id),
    };
    for invalid in [
        custom(url, Some("   "), None),
        custom(url, Some("missing scheme"), None),
        custom(folder, Some(""), None),
        custom(folder, Some("https://folder.test/"), None),
        custom(folder, None, Some(folder)),
        custom(folder, None, Some(child)),
        custom(url, None, Some(removed)),
    ] {
        assert_eq!(
            resolve(SyncResolvePlanRequest {
                clear_resolutions: true,
                item_resolutions: vec![invalid],
                ..Default::default()
            })
            .await
            .unwrap_err()
            .code(),
            "item_resolution_invalid"
        );
    }
    assert_eq!(
        sync.get_plan(owner, &draft.plan_id)
            .await
            .unwrap()
            .summary
            .resolved_conflict_count,
        3,
        "an invalid request must preserve the previously stored decisions"
    );

    let ready = resolve(SyncResolvePlanRequest {
        clear_resolutions: true,
        bulk_action: Some(MergeBulkAction {
            kind: MergeBulkActionKind::ResolveTitleConflictsKeepRemote,
            conflict_kind_filter: None,
        }),
        item_resolutions: vec![
            confirm_removed(),
            custom(url, Some(" https://url.test/custom "), Some(folder)),
        ],
        ..Default::default()
    })
    .await
    .unwrap();
    let merged = ready
        .items
        .iter()
        .find(|item| item.item_id == id(url))
        .unwrap();
    assert_eq!(ready.status, MergePlanStatus::Ready);
    assert_eq!(merged.merged_title, "Custom title");
    assert_eq!(
        merged.merged_url.as_deref(),
        Some("https://url.test/custom")
    );
    assert_eq!(merged.merged_parent_item_id, Some(id(folder)));
    let applied = peer.apply(&ready).await;
    let mappings = browser_apply(&mut nodes, &applied);
    peer.ack(&applied, nodes.clone(), mappings).await;
    let local = nodes
        .iter()
        .find(|node| node.client_external_id == "url")
        .unwrap();
    assert_eq!(local.parent_client_external_id, "folder");
    assert_eq!(local.title, "Custom title");
    assert_eq!(local.url.as_deref(), Some("https://url.test/custom"));
    let cloud = bookmarks.tree(owner, peer.library).await.unwrap();
    let cloud = cloud
        .nodes
        .iter()
        .find(|node| node.id == url.to_string())
        .unwrap();
    assert_eq!(cloud.parent_id, Some(folder.to_string()));
    assert_eq!(cloud.title, local.title);
    assert_eq!(cloud.url, local.url);
}
