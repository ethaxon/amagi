use std::collections::{BTreeMap, BTreeSet, HashMap};

use amagi_bookmarks::NodeType;
use amagi_db::entities::{
    bookmark_nodes, libraries, sync_binding_observations as snapshots, sync_merge_plans as plans,
    sync_peer_bindings as bindings,
};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, DatabaseTransaction, EntityTrait, FromQueryResult,
    IntoActiveModel, QueryFilter, QueryOrder, QuerySelect, QueryTrait, Set, sea_query::OnConflict,
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use uuid::Uuid;

use crate::{
    LocalAnchorKind, Projection, SyncDirection, SyncError, SyncPeerBindingView, SyncResult,
    merge::AcknowledgedNodePair,
    policy::ProjectionRules,
    reconcile::{Tree, TreeNode},
    repository::{SyncRepository, hash_json, now},
};

pub(crate) fn database_error(action: &'static str) -> impl FnOnce(sea_orm::DbErr) -> SyncError {
    move |_| SyncError::DatabaseQuery { action }
}

pub(crate) fn encode<T: Serialize>(value: &T) -> SyncResult<serde_json::Value> {
    serde_json::to_value(value).map_err(|_| SyncError::DatabaseQuery {
        action: "serialize sync plan state",
    })
}

pub(crate) fn decode<T: DeserializeOwned>(value: serde_json::Value) -> SyncResult<T> {
    serde_json::from_value(value).map_err(|_| SyncError::DatabaseQuery {
        action: "deserialize sync plan state",
    })
}

pub(crate) fn enum_value(value: impl Serialize) -> String {
    encode(&value)
        .expect("wire enum serializes")
        .as_str()
        .expect("wire enum is a string")
        .to_owned()
}

pub(crate) fn read_enum<T: DeserializeOwned>(value: String) -> SyncResult<T> {
    decode(serde_json::Value::String(value))
}

pub(crate) async fn binding(
    txn: &DatabaseTransaction,
    owner: Uuid,
    binding_id: Uuid,
    lock: bool,
) -> SyncResult<bindings::Model> {
    let select =
        bindings::Entity::find_by_id(binding_id).filter(bindings::Column::OwnerUserId.eq(owner));
    let select = if lock {
        select.lock_exclusive()
    } else {
        select
    };
    select
        .one(txn)
        .await
        .map_err(database_error("load sync binding"))?
        .ok_or(SyncError::BindingNotFound)
}

pub(crate) async fn binding_for_anchor(
    txn: &DatabaseTransaction,
    owner: Uuid,
    peer: Uuid,
    anchor: &str,
) -> SyncResult<Option<bindings::Model>> {
    bindings::Entity::find()
        .filter(bindings::Column::OwnerUserId.eq(owner))
        .filter(bindings::Column::PeerId.eq(peer))
        .filter(bindings::Column::LocalAnchorExternalId.eq(anchor))
        .lock_exclusive()
        .one(txn)
        .await
        .map_err(database_error("load sync binding by anchor"))
}

pub(crate) async fn list_bindings(
    txn: &DatabaseTransaction,
    owner: Uuid,
    peer: Uuid,
    library: Option<Uuid>,
) -> SyncResult<Vec<SyncPeerBindingView>> {
    let mut select = bindings::Entity::find()
        .filter(bindings::Column::OwnerUserId.eq(owner))
        .filter(bindings::Column::PeerId.eq(peer))
        .order_by_asc(bindings::Column::CreatedAt)
        .order_by_asc(bindings::Column::Id);
    if let Some(library) = library {
        select = select.filter(bindings::Column::LibraryId.eq(library));
    }
    let bindings = select
        .all(txn)
        .await
        .map_err(database_error("list sync bindings"))?;
    let mut snapshots = snapshots::Entity::find()
        .filter(snapshots::Column::OwnerUserId.eq(owner))
        .filter(snapshots::Column::BindingId.is_in(bindings.iter().map(|b| b.id)))
        .select_only()
        .columns([
            snapshots::Column::BindingId,
            snapshots::Column::BaseClock,
            snapshots::Column::UpdatedAt,
        ])
        .into_tuple::<(Uuid, i64, chrono::DateTime<chrono::FixedOffset>)>()
        .all(txn)
        .await
        .map_err(database_error("load sync base summaries"))?
        .into_iter()
        .map(|(id, clock, date)| (id, (clock, date.to_rfc3339())))
        .collect::<HashMap<_, _>>();
    bindings
        .into_iter()
        .map(|binding| {
            let base = snapshots.remove(&binding.id);
            binding_view(binding, base)
        })
        .collect()
}

pub(crate) fn binding_view(
    binding: bindings::Model,
    base: Option<(i64, String)>,
) -> SyncResult<SyncPeerBindingView> {
    let (base_clock, last_synced_at) = base.map_or((0, None), |(clock, date)| (clock, Some(date)));
    Ok(SyncPeerBindingView {
        id: binding.id.to_string(),
        peer_id: binding.peer_id.to_string(),
        library_id: binding.library_id.to_string(),
        profile_id: binding.profile_id.map(|id| id.to_string()),
        remote_subtree_root_id: binding.remote_subtree_root_id.to_string(),
        local_anchor_external_id: binding.local_anchor_external_id,
        local_anchor_kind: read_enum::<LocalAnchorKind>(binding.local_anchor_kind)?,
        local_anchor_title: binding.local_anchor_title,
        direction: read_enum::<SyncDirection>(binding.direction)?,
        enabled: binding.enabled,
        base_clock,
        last_synced_at,
    })
}

pub(crate) async fn snapshot(
    txn: &DatabaseTransaction,
    binding: &bindings::Model,
) -> SyncResult<Option<snapshots::Model>> {
    snapshots::Entity::find_by_id(binding.id)
        .filter(snapshots::Column::OwnerUserId.eq(binding.owner_user_id))
        .one(txn)
        .await
        .map_err(database_error("load sync base snapshot"))
}

pub(crate) async fn save_snapshot(
    txn: &DatabaseTransaction,
    binding: &bindings::Model,
    clock: i64,
    nodes: &[AcknowledgedNodePair],
) -> SyncResult<()> {
    snapshots::Entity::insert(snapshots::ActiveModel {
        binding_id: Set(binding.id),
        owner_user_id: Set(binding.owner_user_id),
        base_clock: Set(clock),
        nodes_json: Set(encode(&nodes)?),
        updated_at: Set(now()),
    })
    .on_conflict(
        OnConflict::column(snapshots::Column::BindingId)
            .update_columns([
                snapshots::Column::BaseClock,
                snapshots::Column::NodesJson,
                snapshots::Column::UpdatedAt,
            ])
            .to_owned(),
    )
    .exec_without_returning(txn)
    .await
    .map_err(database_error("save sync base snapshot"))?;
    Ok(())
}

pub(crate) async fn clear_binding_state(
    txn: &DatabaseTransaction,
    binding: &bindings::Model,
    reset_base: bool,
) -> SyncResult<()> {
    let remove = plans::Entity::delete_many()
        .filter(plans::Column::BindingId.eq(binding.id))
        .filter(plans::Column::OwnerUserId.eq(binding.owner_user_id));
    let remove = if reset_base {
        remove
    } else {
        remove.filter(plans::Column::Status.is_in(["draft", "ready", "expired"]))
    };
    remove
        .exec(txn)
        .await
        .map_err(database_error("invalidate sync binding plans"))?;
    if reset_base {
        snapshots::Entity::delete_by_id(binding.id)
            .filter(snapshots::Column::OwnerUserId.eq(binding.owner_user_id))
            .exec(txn)
            .await
            .map_err(database_error("reset sync binding snapshot"))?;
    }
    Ok(())
}

#[derive(FromQueryResult)]
pub(crate) struct PlanLockKeys {
    pub library_id: Uuid,
    pub peer_id: Uuid,
    pub binding_id: Uuid,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize, FromQueryResult)]
pub(crate) struct AppliedPlanRef {
    pub id: Uuid,
    pub status: String,
}

pub(crate) async fn plan_lock_keys(
    txn: &DatabaseTransaction,
    owner: Uuid,
    plan_id: Uuid,
) -> SyncResult<PlanLockKeys> {
    plans::Entity::find_by_id(plan_id)
        .filter(plans::Column::OwnerUserId.eq(owner))
        .select_only()
        .columns([
            plans::Column::LibraryId,
            plans::Column::PeerId,
            plans::Column::BindingId,
        ])
        .into_model::<PlanLockKeys>()
        .one(txn)
        .await
        .map_err(database_error("locate sync merge plan"))?
        .ok_or(SyncError::PlanNotFound)
}

pub(crate) async fn plan(
    txn: &DatabaseTransaction,
    owner: Uuid,
    plan_id: Uuid,
    lock: bool,
) -> SyncResult<plans::Model> {
    let select = plans::Entity::find_by_id(plan_id).filter(plans::Column::OwnerUserId.eq(owner));
    let select = if lock {
        select.lock_exclusive()
    } else {
        select
    };
    select
        .one(txn)
        .await
        .map_err(database_error("load sync merge plan"))?
        .ok_or(SyncError::PlanNotFound)
}

pub(crate) async fn latest_applied_plan(
    txn: &DatabaseTransaction,
    binding: &bindings::Model,
) -> SyncResult<Option<AppliedPlanRef>> {
    plans::Entity::find()
        .filter(plans::Column::OwnerUserId.eq(binding.owner_user_id))
        .filter(plans::Column::BindingId.eq(binding.id))
        .filter(plans::Column::Status.is_in(["applied", "acked"]))
        .filter(
            plans::Column::BindingGeneration.in_subquery(
                amagi_db::entities::sync_peers::Entity::find_by_id(binding.peer_id)
                    .select_only()
                    .column(amagi_db::entities::sync_peers::Column::BindingGeneration)
                    .into_query(),
            ),
        )
        .order_by_desc(plans::Column::UpdatedAt)
        .order_by_desc(plans::Column::Id)
        .select_only()
        .columns([plans::Column::Id, plans::Column::Status])
        .into_model::<AppliedPlanRef>()
        .one(txn)
        .await
        .map_err(database_error("load latest applied merge plan summary"))
}

pub(crate) async fn plan_apply_result(
    txn: &DatabaseTransaction,
    owner: Uuid,
    plan_id: Uuid,
) -> SyncResult<Option<serde_json::Value>> {
    plans::Entity::find_by_id(plan_id)
        .filter(plans::Column::OwnerUserId.eq(owner))
        .select_only()
        .column(plans::Column::ApplyResultJson)
        .into_tuple::<Option<serde_json::Value>>()
        .one(txn)
        .await
        .map_err(database_error("load sync merge apply result"))?
        .ok_or(SyncError::PlanNotFound)
}

const EXPIRED_PLAN_CLEANUP_LIMIT: u64 = 100;

pub(crate) async fn cleanup_expired_plans(
    txn: &DatabaseTransaction,
    owner: Uuid,
    cutoff: chrono::DateTime<chrono::FixedOffset>,
) -> SyncResult<()> {
    let stale_ids = plans::Entity::find()
        .select_only()
        .column(plans::Column::Id)
        .filter(plans::Column::OwnerUserId.eq(owner))
        .filter(plans::Column::Status.is_in(["draft", "ready", "expired"]))
        .filter(plans::Column::ExpiresAt.lt(cutoff))
        .order_by_asc(plans::Column::ExpiresAt)
        .limit(EXPIRED_PLAN_CLEANUP_LIMIT)
        .into_query();
    plans::Entity::delete_many()
        .filter(plans::Column::OwnerUserId.eq(owner))
        .filter(plans::Column::Id.in_subquery(stale_ids))
        .exec(txn)
        .await
        .map_err(database_error("clean up expired sync merge plans"))?;
    Ok(())
}

pub(crate) async fn ensure_root(
    txn: &DatabaseTransaction,
    library: Uuid,
    root: Uuid,
) -> SyncResult<bookmark_nodes::Model> {
    bookmark_nodes::Entity::find_by_id(root)
        .filter(bookmark_nodes::Column::LibraryId.eq(library))
        .filter(bookmark_nodes::Column::NodeType.eq("folder"))
        .filter(bookmark_nodes::Column::IsDeleted.eq(false))
        .one(txn)
        .await
        .map_err(database_error("load remote sync subtree root"))?
        .ok_or_else(|| {
            crate::merge::invalid(
                "remote_subtree_root_invalid",
                "remoteSubtreeRootId must identify a live folder in the library",
            )
        })
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub(crate) struct ProjectionContext {
    pub kind: String,
    pub prefix: Vec<ProjectionAncestor>,
    pub tags: HashMap<Uuid, Vec<String>>,
    pub rules: ProjectionRules,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub(crate) struct ProjectionAncestor {
    id: Uuid,
    title: String,
}

impl ProjectionContext {
    pub(crate) fn actions(&self, tree: &Tree) -> HashMap<String, Projection> {
        let Some(root) = self.prefix.last() else {
            return HashMap::new();
        };
        let mut generated = u128::MAX;
        let mut ids = BTreeMap::new();
        for key in tree.keys() {
            let id = key
                .strip_prefix("server:")
                .unwrap_or(key)
                .parse::<Uuid>()
                .unwrap_or_else(|_| {
                    let id = Uuid::from_u128(generated);
                    generated -= 1;
                    id
                });
            ids.insert(key, id);
        }
        let timestamp = now();
        let mut nodes = Vec::with_capacity(self.prefix.len() + tree.len());
        let mut parent_id = None;
        for node in &self.prefix {
            nodes.push(bookmark_nodes::Model {
                id: node.id,
                title: node.title.clone(),
                parent_id,
                library_id: Uuid::nil(),
                node_type: "folder".to_owned(),
                sort_key: String::new(),
                url: None,
                url_normalized: None,
                content_hash: None,
                is_deleted: false,
                created_at: timestamp,
                updated_at: timestamp,
            });
            parent_id = Some(node.id);
        }
        for (key, node) in tree {
            nodes.push(bookmark_nodes::Model {
                id: ids[key],
                parent_id: node
                    .parent
                    .as_ref()
                    .and_then(|key| ids.get(key).copied())
                    .or(Some(root.id)),
                library_id: Uuid::nil(),
                node_type: node.node_type.as_str().to_owned(),
                title: node.title.clone(),
                sort_key: String::new(),
                url: None,
                url_normalized: None,
                content_hash: None,
                is_deleted: false,
                created_at: timestamp,
                updated_at: timestamp,
            });
        }
        let projection = self.rules.nodes(&self.kind, &nodes, &self.tags);
        ids.into_iter()
            .map(|(key, id)| (key.clone(), projection.action(id)))
            .collect()
    }
}

pub(crate) struct RemoteSnapshot {
    pub tree: Tree,
    pub root_projection: Projection,
    pub hidden_children: BTreeSet<String>,
    pub outside: BTreeSet<String>,
    pub projection: ProjectionContext,
    pub rules_hash: String,
}

pub(crate) async fn remote_snapshot(
    txn: &DatabaseTransaction,
    library: &libraries::Model,
    root: Uuid,
    profile: Uuid,
) -> SyncResult<RemoteSnapshot> {
    let rules = SyncRepository::list_profile_rules(txn, profile).await?;
    let rules = ProjectionRules::new(&rules);
    let rules_hash = hash_json(&rules);
    let (nodes, tags) = SyncRepository::load_projection_tree(txn, library, true).await?;
    let projection = rules.nodes(&library.kind, &nodes, &tags);
    let mut child_ids = BTreeMap::<_, Vec<_>>::new();
    let by_id = nodes
        .iter()
        .map(|node| (node.id, node))
        .collect::<HashMap<_, _>>();
    for node in &nodes {
        child_ids.entry(node.parent_id).or_default().push(node);
    }
    for siblings in child_ids.values_mut() {
        siblings.sort_by(|left, right| (&left.sort_key, left.id).cmp(&(&right.sort_key, right.id)));
    }
    if by_id
        .get(&root)
        .is_none_or(|node| node.node_type != "folder")
    {
        return Err(crate::merge::invalid(
            "remote_subtree_root_invalid",
            "the bound remote folder no longer exists",
        ));
    }
    let mut prefix = Vec::new();
    let mut ancestor = Some(root);
    while let Some(id) = ancestor {
        let node = by_id.get(&id).ok_or(SyncError::PlanStale)?;
        prefix.push(ProjectionAncestor {
            id,
            title: node.title.clone(),
        });
        ancestor = node.parent_id;
    }
    prefix.reverse();

    let mut tree = Tree::new();
    let mut hidden_children = BTreeSet::new();
    let mut pending = vec![(root, false)];
    let mut included = BTreeSet::new();
    while let Some((id, excluded)) = pending.pop() {
        for (index, node) in child_ids.get(&Some(id)).into_iter().flatten().enumerate() {
            if !included.insert(node.id) {
                return Err(SyncError::PlanStale);
            }
            let action = if excluded {
                Projection::Exclude
            } else {
                projection.action(node.id)
            };
            if action != Projection::Include {
                let mut parent = node.parent_id;
                while let Some(id) = parent.filter(|id| *id != root) {
                    if !hidden_children.insert(id.to_string()) {
                        break;
                    }
                    parent = by_id[&id].parent_id;
                }
            }
            let node_type =
                NodeType::from_db(&node.node_type).map_err(|_| SyncError::DatabaseQuery {
                    action: "read sync bookmark node type",
                })?;
            tree.insert(
                node.id.to_string(),
                TreeNode {
                    parent: (id != root).then(|| id.to_string()),
                    node_type,
                    title: node.title.clone(),
                    url: node.url.clone(),
                    url_normalized: node.url_normalized.clone(),
                    index: index as u32,
                    sort_key: node.sort_key.clone(),
                    projection: action,
                },
            );
            if node_type == NodeType::Folder {
                pending.push((node.id, action == Projection::Exclude));
            }
        }
    }
    let outside = by_id
        .keys()
        .filter(|id| !included.contains(id) && **id != root)
        .map(Uuid::to_string)
        .collect();
    Ok(RemoteSnapshot {
        tree,
        root_projection: projection.action(root),
        hidden_children,
        outside,
        projection: ProjectionContext {
            kind: library.kind.clone(),
            prefix,
            tags,
            rules,
        },
        rules_hash,
    })
}

pub(crate) async fn reanchor(
    txn: &DatabaseTransaction,
    binding: bindings::Model,
    id: String,
    title: String,
) -> SyncResult<bindings::Model> {
    let mut active = binding.into_active_model();
    active.local_anchor_external_id = Set(id);
    active.local_anchor_kind = Set(enum_value(LocalAnchorKind::Folder));
    active.local_anchor_title = Set(title);
    active.updated_at = Set(now());
    active
        .update(txn)
        .await
        .map_err(database_error("reanchor sync binding"))
}
