use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use amagi_bookmarks::{NodeType, normalize_bookmark_url};
use serde::{Deserialize, Serialize};

use crate::{
    LocalApplyKind, LocalNodeSnapshot, MergeBulkActionKind, MergeConflictKind, MergeItemAction,
    MergeItemDecision, MergeItemResolution, MergeItemState, MergeItemTier, MergePlanItem,
    MergePlanSummary, Projection, SyncDirection, SyncError, SyncResolvePlanRequest, SyncResult,
    WrapperRootDecision, WrapperRootSuggestion,
    fractional_index::generate_keys_between,
    reconcile::{Match, Matches, Tree, TreeNode, children},
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AcknowledgedNodePair {
    pub server_node_id: String,
    pub client_external_id: String,
    pub parent_server_node_id: Option<String>,
    pub node_type: NodeType,
    pub title: String,
    pub url: Option<String>,
    pub url_normalized: Option<String>,
    pub sort_key: String,
    pub content_hash: String,
    pub subtree_hash: Option<String>,
    pub index: u32,
    // One-way bindings can acknowledge two different versions of the same entity.
    pub local: TreeNode,
}

impl AcknowledgedNodePair {
    pub fn remote(&self) -> TreeNode {
        TreeNode {
            parent: self.parent_server_node_id.clone(),
            node_type: self.node_type,
            title: self.title.clone(),
            url: self.url.clone(),
            url_normalized: self.url_normalized.clone(),
            index: self.index,
            sort_key: self.sort_key.clone(),
            projection: Projection::Include,
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct MergeInputs {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub write_policy: Option<crate::PeerWritePolicy>,
    pub actor_spoke_id: Option<uuid::Uuid>,
    #[serde(default)]
    pub selection: crate::plan_model::TreeSelection,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub create_metadata: std::collections::BTreeMap<String, amagi_bookmarks::UpdateNodeMetaRequest>,
    pub local_anchor: String,
    pub remote_root: String,
    pub local: Tree,
    pub remote: Tree,
    pub base: Vec<AcknowledgedNodePair>,
    pub base_at: Option<chrono::DateTime<chrono::FixedOffset>>,
    // A local-only apply can supersede a preview without advancing the library clock.
    pub previous_applied_plan: Option<crate::plan_repository::AppliedPlanRef>,
    pub matches: Matches,
    pub wrapper: Option<WrapperRootSuggestion>,
    pub root_projection: Projection,
    pub hidden_children: BTreeSet<String>,
    pub outside_remote: BTreeSet<String>,
    pub projection: Option<crate::plan_repository::ProjectionContext>,
    pub rules_hash: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct MergeResolutions {
    items: BTreeMap<String, ItemDecision>,
    pub wrapper: Option<WrapperRootDecision>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ItemDecision {
    input: MergeItemResolution,
    conflict: Option<MergeConflictKind>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct MergePlan {
    /// Only used to decide whether a new preview needs an acknowledgement.
    #[serde(skip)]
    pub alignment_changed: bool,
    pub items: Vec<MergePlanItem>,
    pub summary: MergePlanSummary,
    pub wrapper: Option<WrapperRootSuggestion>,
    pub updated_anchor: Option<String>,
    pub effective_local_root: String,
    pub local_ids: BTreeMap<String, String>,
    pub server_nodes: Tree,
    pub local_nodes: Tree,
    pub server_ops: Vec<TreeOperation>,
    pub local_ops: Vec<TreeOperation>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct TreeOperation {
    pub key: String,
    pub kind: LocalApplyKind,
    pub node: TreeNode,
}

type Trees = [Tree; 2];
const LOCAL: usize = 0;
const REMOTE: usize = 1;

pub(crate) fn invalid(code: &'static str, message: impl Into<String>) -> SyncError {
    SyncError::InvalidRequest {
        code,
        message: message.into(),
    }
}

pub(crate) fn local_snapshot(anchor: &str, snapshots: &[LocalNodeSnapshot]) -> SyncResult<Tree> {
    if anchor.trim().is_empty() {
        return Err(invalid(
            "local_snapshot_invalid",
            "localAnchorExternalId must be nonempty",
        ));
    }
    let mut tree = Tree::new();
    for node in snapshots {
        let url = node
            .url
            .as_deref()
            .map(str::trim)
            .filter(|url| !url.is_empty());
        let url_normalized = node
            .node_type
            .normalized_url(url)
            .map_err(|error| invalid("local_snapshot_invalid", error.to_string()))?;
        if node.client_external_id.trim().is_empty()
            || node.client_external_id == anchor
            || tree
                .insert(
                    node.client_external_id.clone(),
                    TreeNode {
                        parent: (node.parent_client_external_id != anchor)
                            .then(|| node.parent_client_external_id.clone()),
                        node_type: node.node_type,
                        title: node.title.trim().to_owned(),
                        url: url.map(str::to_owned),
                        url_normalized,
                        index: node.index,
                        sort_key: String::new(),
                        projection: Projection::Include,
                    },
                )
                .is_some()
        {
            return Err(invalid(
                "local_snapshot_invalid",
                "snapshot IDs must be unique, nonempty and different from the anchor",
            ));
        }
    }
    if tree.values().any(|node| {
        node.parent
            .as_ref()
            .is_some_and(|id| tree.get(id).is_none_or(|n| n.node_type != NodeType::Folder))
    }) {
        return Err(invalid(
            "local_snapshot_invalid",
            "every snapshot parent must be a folder in the snapshot or the anchor",
        ));
    }
    if !cycle_members(&tree).is_empty() {
        return Err(invalid(
            "local_snapshot_invalid",
            "snapshot contains a parent cycle",
        ));
    }
    Ok(tree)
}

pub(crate) fn server_key(id: &str) -> String {
    format!("server:{id}")
}

fn local_key(id: &str) -> String {
    format!("local:{id}")
}

fn item_id(key: &str) -> String {
    format!("entity:{key}")
}

fn descendants<'a>(
    adjacency: &BTreeMap<Option<&'a str>, Vec<&'a str>>,
    root: &str,
) -> BTreeSet<String> {
    let mut pending = vec![root];
    let mut ids = BTreeSet::new();
    while let Some(id) = pending.pop() {
        if ids.insert(id.to_owned()) {
            pending.extend(adjacency.get(&Some(id)).into_iter().flatten().copied());
        }
    }
    ids
}

fn rewrite_tree(
    tree: &Tree,
    keys: &BTreeMap<String, String>,
    parent_overrides: &BTreeMap<String, Option<String>>,
) -> Tree {
    tree.iter()
        .filter_map(|(id, node)| {
            let key = keys.get(id)?;
            let mut node = node.clone();
            node.parent = parent_overrides
                .get(id)
                .unwrap_or(&node.parent)
                .as_ref()
                .and_then(|parent| keys.get(parent).cloned());
            Some((key.clone(), node))
        })
        .collect()
}

fn diff_kind(base: &TreeNode, current: &TreeNode) -> Option<MergeConflictKind> {
    if base.parent != current.parent {
        Some(MergeConflictKind::DeleteVsMove)
    } else if base.title != current.title || base.url != current.url {
        Some(MergeConflictKind::DeleteVsUpdate)
    } else {
        None
    }
}

fn merge_field<T: Clone + Eq>(
    base_local: &T,
    base_remote: &T,
    local: &T,
    remote: &T,
    conflict: MergeConflictKind,
    conflicts: &mut Option<MergeConflictKind>,
) -> T {
    if local == remote || remote == base_remote {
        local.clone()
    } else if local == base_local {
        remote.clone()
    } else {
        conflicts.get_or_insert(conflict);
        remote.clone()
    }
}

fn automatic(
    base: [Option<&TreeNode>; 2],
    local: Option<&TreeNode>,
    remote: Option<&TreeNode>,
    matched: Option<&Match>,
) -> (Option<TreeNode>, Option<MergeConflictKind>) {
    use MergeConflictKind::{ConcurrentUpdate, MoveMoveConflict};
    match (base, local, remote) {
        ([Some(_), Some(base_remote)], None, Some(remote)) => {
            let conflict = diff_kind(base_remote, remote);
            (
                conflict.map(|_| remote.clone()),
                conflict.or(Some(MergeConflictKind::ObservedAbsence)),
            )
        }
        ([Some(base_local), Some(_)], Some(local), None) => {
            let conflict = diff_kind(base_local, local);
            (
                conflict.map(|_| local.clone()),
                conflict.or(Some(MergeConflictKind::ObservedAbsence)),
            )
        }
        ([Some(base_local), Some(base_remote)], Some(local), Some(remote)) => {
            let mut merged = remote.clone();
            let mut conflict = None;
            merged.title = merge_field(
                &base_local.title,
                &base_remote.title,
                &local.title,
                &remote.title,
                ConcurrentUpdate,
                &mut conflict,
            );
            merged.url = merge_field(
                &base_local.url,
                &base_remote.url,
                &local.url,
                &remote.url,
                ConcurrentUpdate,
                &mut conflict,
            );
            merged.url_normalized = merged.url.as_deref().map(normalize_bookmark_url);
            merged.parent = merge_field(
                &base_local.parent,
                &base_remote.parent,
                &local.parent,
                &remote.parent,
                MoveMoveConflict,
                &mut conflict,
            );
            (Some(merged), conflict)
        }
        (_, Some(local), Some(remote)) => {
            let hard = local.url != remote.url
                || (local.title != remote.title && matched.is_none_or(|m| m.confidence >= 0.90));
            (Some(remote.clone()), hard.then_some(ConcurrentUpdate))
        }
        (_, local, remote) => (local.or(remote).cloned(), None),
    }
}

fn choose_peer(
    base: [Option<&TreeNode>; 2],
    local: Option<&TreeNode>,
    remote: Option<&TreeNode>,
    merged: Option<TreeNode>,
    side: usize,
    conflict: Option<MergeConflictKind>,
) -> Option<TreeNode> {
    let selected = [local, remote][side];
    if let ([Some(base_local), Some(base_remote)], Some(local), Some(remote), Some(mut merged)) =
        (base, local, remote, merged)
        && matches!(
            conflict,
            Some(
                MergeConflictKind::ConcurrentUpdate
                    | MergeConflictKind::MoveMoveConflict
                    | MergeConflictKind::MoveCycle
            )
        )
    {
        if side == LOCAL {
            if conflicting(
                &base_local.title,
                &base_remote.title,
                &local.title,
                &remote.title,
            ) {
                merged.title.clone_from(&local.title);
            }
            if conflicting(&base_local.url, &base_remote.url, &local.url, &remote.url) {
                merged.url.clone_from(&local.url);
                merged.url_normalized.clone_from(&local.url_normalized);
            }
        }
        if conflict == Some(MergeConflictKind::MoveCycle)
            || (side == LOCAL
                && conflicting(
                    &base_local.parent,
                    &base_remote.parent,
                    &local.parent,
                    &remote.parent,
                ))
        {
            merged
                .parent
                .clone_from(&selected.expect("both peers exist").parent);
        }
        Some(merged)
    } else {
        selected.cloned()
    }
}

fn conflicting<T: Eq>(base_local: &T, base_remote: &T, local: &T, remote: &T) -> bool {
    local != remote && local != base_local && remote != base_remote
}

fn place_projections(
    direction: SyncDirection,
    base: [Option<&TreeNode>; 2],
    local: Option<&TreeNode>,
    remote: Option<&TreeNode>,
    merged: Option<&TreeNode>,
) -> [Option<TreeNode>; 2] {
    match direction {
        SyncDirection::Bidirectional => [merged.cloned(), merged.cloned()],
        SyncDirection::Pull => [
            remote
                .or_else(|| base[1].is_none().then_some(local).flatten())
                .cloned(),
            remote.cloned(),
        ],
        SyncDirection::Push => [
            local.cloned(),
            local
                .or_else(|| base[0].is_none().then_some(remote).flatten())
                .cloned(),
        ],
    }
}

#[derive(Default)]
struct ItemOutcome {
    conflict: Option<MergeConflictKind>,
}

pub(crate) fn resolve_merge_conflicts(
    inputs: &MergeInputs,
    direction: SyncDirection,
    current: &MergePlan,
    resolutions: &mut MergeResolutions,
    request: &SyncResolvePlanRequest,
) -> SyncResult<MergePlan> {
    let mut changed = request.clear_resolutions || !request.reset_item_ids.is_empty();
    if request.clear_resolutions {
        *resolutions = MergeResolutions::default();
    }
    for id in &request.reset_item_ids {
        resolutions.items.remove(id);
        if id == "wrapper"
            || inputs
                .wrapper
                .as_ref()
                .is_some_and(|wrapper| wrapper.suggestion_id == *id)
        {
            resolutions.wrapper = None;
        }
    }
    if let Some(decision) = request.wrapper_decision {
        if inputs.wrapper.is_none()
            || (decision == WrapperRootDecision::SyncWrapperToCloud && !direction.pushes())
            || (decision == WrapperRootDecision::FlattenWrapperLocally && !direction.pulls())
        {
            return Err(invalid(
                "wrapper_decision_invalid",
                "wrapper decision is unavailable for this plan",
            ));
        }
        changed |= resolutions.wrapper != Some(decision);
        resolutions.wrapper = Some(decision);
    }
    if request.item_resolutions.is_empty() && request.bulk_action.is_none() {
        return Ok(build_merge_plan(inputs, direction, resolutions));
    }
    let refreshed = changed.then(|| build_merge_plan(inputs, direction, resolutions));
    let current = refreshed.as_ref().unwrap_or(current);
    let items = current
        .items
        .iter()
        .map(|item| (item.item_id.as_str(), item))
        .collect::<HashMap<_, _>>();
    if let Some(bulk) = &request.bulk_action {
        use MergeBulkActionKind::*;
        use MergeItemDecision::*;
        for item in &current.items {
            if bulk
                .conflict_kind_filter
                .is_some_and(|kind| item.conflict_kind != Some(kind))
                || item.resolution.is_some()
            {
                continue;
            }
            let title_only = item.conflict_kind == Some(MergeConflictKind::ConcurrentUpdate)
                && item
                    .local_state
                    .as_ref()
                    .zip(item.remote_state.as_ref())
                    .is_some_and(|(left, right)| {
                        left.title != right.title
                            && left.url == right.url
                            && left.parent_path == right.parent_path
                    });
            let decision = match bulk.kind {
                AcceptAllSuggested if item.tier == MergeItemTier::Suggested => AcceptMatch,
                ResolveConflictsKeepLocal if item.tier == MergeItemTier::HardConflict => KeepLocal,
                ResolveConflictsKeepRemote if item.tier == MergeItemTier::HardConflict => {
                    KeepRemote
                }
                ResolveConflictsKeepBoth if item.tier == MergeItemTier::HardConflict => KeepBoth,
                ResolveTitleConflictsKeepRemote if title_only => KeepRemote,
                ResolveTitleConflictsKeepLocal if title_only => KeepLocal,
                _ => continue,
            };
            if item.allowed_resolutions.contains(&decision) {
                resolutions.items.insert(
                    item.item_id.clone(),
                    ItemDecision {
                        input: MergeItemResolution {
                            item_id: item.item_id.clone(),
                            decision,
                            custom_title: None,
                            custom_url: None,
                            custom_parent_item_id: None,
                        },
                        conflict: item.conflict_kind,
                    },
                );
            }
        }
    }
    let mut seen = HashSet::new();
    for decision in &request.item_resolutions {
        let item = items
            .get(decision.item_id.as_str())
            .ok_or_else(|| invalid("item_resolution_invalid", "unknown itemId"))?;
        if !seen.insert(&decision.item_id) || !item.allowed_resolutions.contains(&decision.decision)
        {
            return Err(invalid(
                "item_resolution_invalid",
                "decision is unavailable or duplicated for this item",
            ));
        }
        if decision.decision == MergeItemDecision::CustomEdit {
            if item.conflict_kind == Some(MergeConflictKind::PeerWriteRestricted)
                && decision.custom_parent_item_id.is_none()
            {
                return Err(invalid(
                    "item_resolution_invalid",
                    "select a writable peer folder",
                ));
            }
            if decision.custom_url.as_deref().is_some_and(|url| {
                item.node_type != NodeType::Bookmark || url::Url::parse(url.trim()).is_err()
            }) {
                return Err(invalid(
                    "item_resolution_invalid",
                    "customUrl must be a nonempty URL and is only allowed on bookmarks",
                ));
            }
            if decision.custom_parent_item_id.as_deref().is_some_and(|id| {
                id == item.item_id
                    || items.get(id).is_none_or(|parent| {
                        parent.node_type != NodeType::Folder || parent.peer_children_locked
                    })
            }) {
                return Err(invalid(
                    "item_resolution_invalid",
                    "customParentItemId must identify a different folder",
                ));
            }
        }
        resolutions.items.insert(
            decision.item_id.clone(),
            ItemDecision {
                input: decision.clone(),
                conflict: item.conflict_kind,
            },
        );
    }
    let computed = build_merge_plan(inputs, direction, resolutions);
    let resolved_custom_edits = computed
        .items
        .iter()
        .filter(|item| item.resolution == Some(MergeItemDecision::CustomEdit))
        .map(|item| item.item_id.as_str())
        .collect::<HashSet<_>>();
    if request.item_resolutions.iter().any(|edit| {
        edit.decision == MergeItemDecision::CustomEdit
            && !resolved_custom_edits.contains(edit.item_id.as_str())
    }) {
        return Err(invalid(
            "item_resolution_invalid",
            "custom edit must leave a live node with a permitted, cycle-free parent",
        ));
    }
    Ok(computed)
}

/// Protect matching subtrees on either side, including the ancestors needed to retain them.
fn skipped_nodes(
    selection: &crate::plan_model::TreeSelection,
    trees: [&Tree; 2],
) -> (BTreeSet<String>, BTreeSet<String>) {
    let mut skipped = BTreeSet::new();
    let mut protected = BTreeSet::new();
    if selection.exclude_paths.is_empty()
        && selection.exclude_titles.is_empty()
        && selection.exclude_node_types.is_empty()
    {
        return (skipped, protected);
    }
    let titles = selection
        .exclude_titles
        .iter()
        .map(|s| s.trim().to_lowercase())
        .collect::<HashSet<_>>();
    let paths = selection
        .exclude_paths
        .iter()
        .map(|s| {
            s.split('/')
                .map(|part| part.trim().to_lowercase())
                .filter(|part| !part.is_empty())
                .collect::<Vec<_>>()
                .join("/")
        })
        .collect::<HashSet<_>>();
    for tree in trees {
        let children = children(tree);
        let mut pending = children
            .get(&None)
            .into_iter()
            .flatten()
            .map(|id| (*id, String::new(), false))
            .collect::<Vec<_>>();
        while let Some((id, parent_path, inherited)) = pending.pop() {
            let node = &tree[id];
            let title = node.title.trim().to_lowercase();
            let path = if parent_path.is_empty() {
                title.clone()
            } else {
                format!("{parent_path}/{title}")
            };
            let exclude = inherited
                || selection.exclude_node_types.contains(&node.node_type)
                || titles.contains(&title)
                || paths.contains(&path);
            if exclude {
                skipped.insert(id.to_owned());
                if !inherited {
                    let mut ancestor = node.parent.as_ref();
                    while let Some(parent) = ancestor {
                        protected.insert(parent.clone());
                        ancestor = tree.get(parent).and_then(|n| n.parent.as_ref());
                    }
                }
            }
            pending.extend(
                children
                    .get(&Some(id))
                    .into_iter()
                    .flatten()
                    .map(|child| (*child, path.clone(), exclude)),
            );
        }
    }
    (skipped, protected)
}

pub(crate) fn build_merge_plan(
    inputs: &MergeInputs,
    direction: SyncDirection,
    resolutions: &MergeResolutions,
) -> MergePlan {
    let input_local_children = children(&inputs.local);
    let input_remote_children = children(&inputs.remote);
    let mut detached_local = BTreeSet::new();
    let mut detached_remote = BTreeSet::new();
    let mut duplicated = BTreeSet::new();
    for (local, found) in &inputs.matches {
        let Some(decision) = resolutions.items.get(&item_id(&server_key(&found.remote))) else {
            continue;
        };
        match decision.input.decision {
            MergeItemDecision::SplitMatch => {
                detached_local.extend(descendants(&input_local_children, local));
                detached_remote.extend(descendants(&input_remote_children, &found.remote));
            }
            MergeItemDecision::KeepBoth
                if direction == SyncDirection::Bidirectional
                    && inputs.remote.contains_key(&found.remote) =>
            {
                duplicated.extend(descendants(&input_local_children, local));
            }
            _ => {}
        }
    }
    let mut matched = BTreeMap::new();
    let mut local_keys = BTreeMap::new();
    let mut local_ids = BTreeMap::new();
    let remote_keys = inputs
        .remote
        .keys()
        .map(|id| (id.clone(), server_key(id)))
        .collect();
    for id in inputs.local.keys() {
        let key = if let Some(found) = inputs.matches.get(id)
            && !detached_local.contains(id)
            && !detached_remote.contains(&found.remote)
        {
            let key = server_key(&found.remote);
            matched.insert(key.clone(), found);
            key
        } else {
            local_key(id)
        };
        local_ids.insert(key.clone(), id.clone());
        local_keys.insert(id.clone(), key);
    }
    let mut wrapper = inputs.wrapper.clone();
    let mut local_scope = inputs.local.clone();
    let mut effective_local_root = inputs.local_anchor.clone();
    let mut updated_anchor = None;
    let mut local_parent_overrides = BTreeMap::new();
    let mut physical_parent_overrides = BTreeMap::new();
    if let Some(wrapper) = &mut wrapper {
        let inner = &wrapper.inner_external_id;
        let outer = &wrapper.wrapper_external_id;
        if let Some(decision) = resolutions.wrapper {
            wrapper.resolution = decision.into();
        }
        match resolutions.wrapper {
            Some(WrapperRootDecision::SyncWrapperToCloud) => {}
            Some(WrapperRootDecision::FlattenWrapperLocally) => {
                local_scope.retain(|id, _| id != inner && id != outer);
                for (id, node) in &local_scope {
                    if node
                        .parent
                        .as_ref()
                        .is_some_and(|id| id == inner || id == outer)
                    {
                        local_parent_overrides.insert(id.clone(), None);
                    }
                }
            }
            decision => {
                let subtree = descendants(&input_local_children, inner);
                local_scope.retain(|id, _| id != inner && subtree.contains(id));
                for (id, node) in &local_scope {
                    if node.parent.as_ref() == Some(inner) {
                        local_parent_overrides.insert(id.clone(), None);
                    }
                }
                effective_local_root.clone_from(inner);
                if decision == Some(WrapperRootDecision::ReanchorToInnerRoot) {
                    updated_anchor = Some(inner.clone());
                    physical_parent_overrides = local_parent_overrides.clone();
                }
            }
        }
    }
    let mut local = rewrite_tree(&local_scope, &local_keys, &local_parent_overrides);
    if let Some(projection) = &inputs.projection {
        for (key, action) in projection.actions(&local) {
            local
                .get_mut(&key)
                .expect("projected local node exists")
                .projection = action;
        }
    }
    let remote = rewrite_tree(&inputs.remote, &remote_keys, &BTreeMap::new());
    let mut physical_local = if updated_anchor.is_some() {
        rewrite_tree(&local_scope, &local_keys, &physical_parent_overrides)
    } else {
        rewrite_tree(&inputs.local, &local_keys, &physical_parent_overrides)
    };

    let mut bases: Trees = Default::default();
    for node in &inputs.base {
        if detached_remote.contains(&node.server_node_id)
            || detached_local.contains(&node.client_external_id)
        {
            continue;
        }
        // A historical pair is evidence only for the same observed correspondence.
        if inputs.local.contains_key(&node.client_external_id)
            && !inputs
                .matches
                .get(&node.client_external_id)
                .is_some_and(|m| m.remote == node.server_node_id && m.reason == "existing_mapping")
            || local_ids
                .get(&server_key(&node.server_node_id))
                .is_some_and(|id| id != &node.client_external_id)
        {
            continue;
        }
        let key = server_key(&node.server_node_id);
        let canonicalize_parent = |mut node: TreeNode| {
            node.parent = node
                .parent
                .as_deref()
                .filter(|parent| *parent != inputs.remote_root)
                .map(server_key);
            node
        };
        bases[LOCAL].insert(key.clone(), canonicalize_parent(node.local.clone()));
        bases[REMOTE].insert(key, canonicalize_parent(node.remote()));
    }

    let all_keys = local
        .keys()
        .chain(remote.keys())
        .chain(bases[REMOTE].keys())
        .cloned()
        .collect::<BTreeSet<_>>();
    let (skipped, protected_ancestors) = skipped_nodes(&inputs.selection, [&local, &remote]);
    let mut desired: Trees = Default::default();
    let mut outcomes = BTreeMap::<String, ItemOutcome>::new();
    let mut alignment_changed = inputs.base_at.is_none() || bases[LOCAL].len() != inputs.base.len();
    for key in &all_keys {
        let left = local.get(key);
        let right = remote.get(key);
        let base = [bases[LOCAL].get(key), bases[REMOTE].get(key)];
        // Both sides can converge independently, or a new native ID can match an
        // existing server node. Neither case requires a bookmark write.
        if !alignment_changed {
            alignment_changed = match (
                left,
                right.filter(|node| node.projection != Projection::Exclude),
            ) {
                (Some(local), Some(remote)) => {
                    [local, remote]
                        .into_iter()
                        .zip(base)
                        .any(|(node, previous)| {
                            previous.is_none_or(|old| {
                                old.node_type != node.node_type
                                    || old.index != node.index
                                    || diff_kind(old, node).is_some()
                            })
                        })
                }
                _ => base[LOCAL].is_some(),
            };
        }
        let decision = resolutions.items.get(&item_id(key));
        let matched = matched.get(key).copied();
        let (mut merged, mut conflict) = automatic(base, left, right, matched);
        let missing_source = (direction == SyncDirection::Push
            && left.is_none()
            && right.is_some()
            && base[LOCAL].is_some())
            || (direction == SyncDirection::Pull
                && right.is_none()
                && left.is_some()
                && base[REMOTE].is_some());
        if direction != SyncDirection::Bidirectional {
            conflict = missing_source.then_some(MergeConflictKind::ObservedAbsence);
        }
        if resolutions.wrapper == Some(WrapperRootDecision::SyncWrapperToCloud)
            && let Some(wrapper) = &wrapper
            && let Some(left) = left
            && left.parent.as_deref() == Some(local_key(&wrapper.inner_external_id).as_str())
            && right.is_some_and(|right| right.parent.is_none())
            && let Some(merged) = &mut merged
        {
            merged.parent.clone_from(&left.parent);
        }
        let projection = governing_projection(inputs, key, left, right);
        let local_changed = match (base[LOCAL], left) {
            (Some(base), Some(left)) => diff_kind(base, left).is_some(),
            (Some(_), None) => true,
            (None, Some(left)) => right.is_none_or(|right| diff_kind(right, left).is_some()),
            (None, None) => false,
        };
        let hidden = inputs
            .hidden_children
            .contains(key.strip_prefix("server:").unwrap_or_default());
        let protected_delete = hidden
            && right.is_some()
            && direction.pushes()
            && (merged.is_none() || (inputs.selection.replace_destination && left.is_none()));
        let projection_conflict =
            (projection != Projection::Include && local_changed) || protected_delete;
        if projection_conflict {
            conflict = Some(MergeConflictKind::ProjectionViolation);
        }
        if let Some(decision) = decision.map(|d| &d.input) {
            match decision.decision {
                MergeItemDecision::AcceptMatch => {
                    if conflict.is_none() && right.is_none() {
                        merged = left.cloned();
                    }
                }
                MergeItemDecision::KeepLocal if !projection_conflict => {
                    merged = choose_peer(
                        base,
                        left,
                        right,
                        merged,
                        LOCAL,
                        resolutions
                            .items
                            .get(&item_id(key))
                            .and_then(|decision| decision.conflict),
                    );
                    conflict = None;
                }
                MergeItemDecision::KeepRemote => {
                    merged = choose_peer(
                        base,
                        left,
                        right,
                        merged,
                        REMOTE,
                        resolutions
                            .items
                            .get(&item_id(key))
                            .and_then(|decision| decision.conflict),
                    );
                    conflict = None;
                }
                MergeItemDecision::KeepBoth if !projection_conflict => {
                    merged = right.or(left).cloned();
                    conflict = None;
                }
                MergeItemDecision::CustomEdit if !projection_conflict => {
                    merged = merged.or_else(|| right.or(left).cloned()).map(|mut node| {
                        if let Some(title) = &decision.custom_title {
                            node.title = title.trim().to_owned();
                        }
                        if let Some(url) = &decision.custom_url {
                            node.url = Some(url.trim().to_owned());
                            node.url_normalized = Some(normalize_bookmark_url(url.trim()));
                        }
                        if let Some(parent) = &decision.custom_parent_item_id {
                            node.parent = parent.strip_prefix("entity:").map(str::to_owned);
                        }
                        node
                    });
                    conflict = None;
                }
                _ => {}
            }
        }
        let mut sides = place_projections(direction, base, left, right, merged.as_ref());
        if inputs.selection.replace_destination && !missing_source {
            match direction {
                SyncDirection::Push if left.is_none() => sides[REMOTE] = None,
                SyncDirection::Pull if right.is_none() => sides[LOCAL] = None,
                _ => {}
            }
        }
        if missing_source
            && decision.is_some_and(|d| match direction {
                SyncDirection::Push => d.input.decision == MergeItemDecision::KeepRemote,
                SyncDirection::Pull => d.input.decision == MergeItemDecision::KeepLocal,
                SyncDirection::Bidirectional => false,
            })
        {
            sides = [left.cloned(), right.cloned()];
        }
        if projection == Projection::Exclude {
            sides = [left.cloned(), right.cloned()];
            if let Some(local) = &mut sides[LOCAL] {
                local.projection = Projection::Exclude;
            }
        } else if projection == Projection::Readonly || protected_delete {
            sides[REMOTE] = right.cloned();
            if direction.pulls() && (decision.is_some() || !projection_conflict) {
                sides[LOCAL] = right.cloned();
            }
        }
        if decision.is_some_and(|decision| {
            decision.conflict == Some(MergeConflictKind::ProjectionViolation)
                && decision.input.decision == MergeItemDecision::KeepRemote
        }) {
            sides[REMOTE] = right.cloned();
            if right.is_none() || !direction.pulls() {
                sides[LOCAL] = left.cloned();
            }
        }
        // A pull can have an acknowledged placement different from the source.
        // Reuse it only while both observed parents still agree with their own baseline.
        if direction == SyncDirection::Pull
            && decision.is_none()
            && inputs
                .selection
                .locked_parent_ids
                .contains(&effective_local_root)
            && let (Some(old_local), Some(old_remote), Some(here), Some(there), Some(target)) =
                (base[LOCAL], base[REMOTE], left, right, &mut sides[LOCAL])
            && there.parent.is_none()
            && old_remote.parent.is_none()
            && here.parent.is_some()
            && here.parent == old_local.parent
        {
            target.parent.clone_from(&here.parent);
        }
        if let Some(choice) =
            decision.filter(|d| d.conflict == Some(MergeConflictKind::PeerWriteRestricted))
        {
            match choice.input.decision {
                MergeItemDecision::KeepLocal => {
                    sides[LOCAL] = left.cloned();
                    if direction.pushes() && projection == Projection::Include && !protected_delete
                    {
                        sides[REMOTE] = left.cloned();
                    }
                }
                MergeItemDecision::CustomEdit if direction.pulls() => {
                    if let Some(node) = &mut sides[LOCAL] {
                        node.parent = choice
                            .input
                            .custom_parent_item_id
                            .as_deref()
                            .and_then(|id| id.strip_prefix("entity:"))
                            .map(str::to_owned);
                    }
                }
                _ => {}
            }
        }
        // Keep containers of excluded nodes on their original side, but allow
        // the folder itself and its included children to reach the other side.
        if protected_ancestors.contains(key) {
            for (target, original) in sides.iter_mut().zip([left, right]) {
                if target.is_none() {
                    *target = original.cloned();
                }
            }
        }
        if skipped.contains(key) {
            sides = [left.cloned(), right.cloned()];
            conflict = None;
        }
        for (target, node) in desired.iter_mut().zip(sides) {
            if let Some(node) = node {
                target.insert(key.clone(), node);
            }
        }
        outcomes.insert(key.clone(), ItemOutcome { conflict });
    }

    let local_children = children(&local);
    let remote_children = children(&remote);
    for (id, decision) in &resolutions.items {
        if decision.conflict != Some(MergeConflictKind::DeleteParentVsAddChild) {
            continue;
        }
        let Some(key) = id.strip_prefix("entity:") else {
            continue;
        };
        // The folder decision covers unchanged descendants missing on the same side.
        // Independently edited or moved children retain their own conflicts.
        let surviving_children = if local.contains_key(key) {
            &local_children
        } else {
            &remote_children
        };
        for child in descendants(surviving_children, key) {
            if let Some(outcome) = outcomes.get_mut(&child)
                && outcome.conflict == Some(MergeConflictKind::ObservedAbsence)
                && !resolutions.items.contains_key(&item_id(&child))
                && matches!(
                    decision.input.decision,
                    MergeItemDecision::KeepLocal
                        | MergeItemDecision::KeepRemote
                        | MergeItemDecision::KeepBoth
                )
            {
                outcome.conflict = None;
            }
        }
        let (source, source_children) = match decision.input.decision {
            MergeItemDecision::KeepLocal
                if local.contains_key(key) && !remote.contains_key(key) =>
            {
                (&local, &local_children)
            }
            MergeItemDecision::KeepRemote
                if remote.contains_key(key) && !local.contains_key(key) =>
            {
                (&remote, &remote_children)
            }
            MergeItemDecision::KeepBoth if remote.contains_key(key) && !local.contains_key(key) => {
                (&remote, &remote_children)
            }
            MergeItemDecision::KeepBoth if local.contains_key(key) && !remote.contains_key(key) => {
                (&local, &local_children)
            }
            _ => continue,
        };
        for child in descendants(source_children, key) {
            if skipped.contains(&child) {
                continue;
            }
            if let Some(node) = source
                .get(&child)
                .filter(|node| node.projection != Projection::Exclude)
            {
                for (side, tree) in desired.iter_mut().enumerate() {
                    if ((side == LOCAL && direction.pulls())
                        || (side == REMOTE && direction.pushes()))
                        && outcomes
                            .get(&child)
                            .is_none_or(|outcome| outcome.conflict.is_none())
                    {
                        tree.entry(child.clone()).or_insert_with(|| node.clone());
                    }
                }
            }
        }
    }

    if !duplicated.is_empty() {
        let duplicates = local_keys
            .iter()
            .filter(|(id, key)| {
                duplicated.contains(*id) && key.starts_with("server:") && remote.contains_key(*key)
            })
            .map(|(id, key)| (key.clone(), local_key(id)))
            .collect::<BTreeMap<_, _>>();
        for (key, copy) in &duplicates {
            if let Some(mut node) = local.get(key).cloned()
                && governing_projection(inputs, key, Some(&node), remote.get(key))
                    == Projection::Include
            {
                node.parent = node
                    .parent
                    .as_ref()
                    .map(|parent| duplicates.get(parent).unwrap_or(parent).clone());
                for tree in &mut desired {
                    tree.insert(copy.clone(), node.clone());
                    if let Some(original) = remote.get(key) {
                        tree.insert(key.clone(), original.clone());
                    }
                }
                if let Some(id) = local_ids.remove(key) {
                    local_ids.insert(copy.clone(), id);
                }
                if let Some(node) = physical_local.remove(key) {
                    physical_local.insert(copy.clone(), node);
                }
            }
        }
        for node in physical_local.values_mut() {
            if let Some(parent) = node.parent.as_mut()
                && let Some(copy) = duplicates.get(parent)
            {
                parent.clone_from(copy);
            }
        }
        for tree in &mut desired {
            for (key, node) in tree {
                if key.starts_with("local:")
                    && let Some(parent) = node.parent.as_mut()
                    && let Some(copy) = duplicates.get(parent)
                {
                    parent.clone_from(copy);
                }
            }
        }
    }

    for tree in &mut desired {
        guard_orphans(tree, &local, &remote, resolutions, &mut outcomes);
        for key in cycle_members(tree) {
            outcomes.entry(key).or_default().conflict = Some(MergeConflictKind::MoveCycle);
        }
    }

    if let Some(projection) = &inputs.projection
        && !outcomes.values().any(|outcome| {
            matches!(
                outcome.conflict,
                Some(MergeConflictKind::MoveCycle | MergeConflictKind::DeleteParentVsAddChild)
            )
        })
    {
        for (key, action) in projection.actions(&desired[REMOTE]) {
            let old = remote.get(&key);
            if action != Projection::Include
                && desired[REMOTE]
                    .get(&key)
                    .is_some_and(|next| old.is_none_or(|old| diff_kind(old, next).is_some()))
            {
                outcomes.entry(key.clone()).or_default().conflict =
                    Some(MergeConflictKind::ProjectionViolation);
                if let Some(old) = old {
                    desired[REMOTE].insert(key, old.clone());
                } else {
                    desired[REMOTE].remove(&key);
                }
            }
        }
    }

    for (id, decision) in &resolutions.items {
        if decision.input.decision != MergeItemDecision::CustomEdit {
            continue;
        }
        let Some(key) = id.strip_prefix("entity:") else {
            continue;
        };
        let Some(parent) = decision
            .input
            .custom_parent_item_id
            .as_deref()
            .and_then(|id| id.strip_prefix("entity:"))
        else {
            continue;
        };
        let targets = if decision.conflict == Some(MergeConflictKind::PeerWriteRestricted)
            && !direction.pushes()
        {
            &desired[..1]
        } else {
            &desired[..]
        };
        if targets.iter().any(|tree| {
            tree.get(key).and_then(|node| node.parent.as_deref()) != Some(parent)
                || tree.get(parent).is_none_or(|node| {
                    node.node_type != NodeType::Folder || node.projection == Projection::Exclude
                })
        }) {
            outcomes
                .entry(key.to_owned())
                .or_default()
                .conflict
                .get_or_insert(MergeConflictKind::DeleteParentVsAddChild);
        }
    }

    if let Some(wrapper) = &wrapper
        && resolutions.wrapper.is_none()
    {
        let inner = local_key(&wrapper.inner_external_id);
        for node in desired[LOCAL]
            .values_mut()
            .filter(|node| node.parent.is_none())
        {
            node.parent = Some(inner.clone());
        }
        for (key, node) in &physical_local {
            if !local.contains_key(key) {
                desired[LOCAL].insert(key.clone(), node.clone());
            }
        }
    }

    order_children(
        &mut desired,
        [&local_children, &remote_children],
        &bases,
        direction,
    );
    let [mut local_target, mut server_target] = desired;
    if !direction.pulls() {
        local_target.clone_from(&physical_local);
    }
    if !direction.pushes() {
        server_target.clone_from(&remote);
    }
    // A locked sibling list keeps its native ordering even if the other side sorts it differently.
    let locked_parent = |node: &TreeNode| match node.parent.as_ref() {
        None => inputs
            .selection
            .locked_parent_ids
            .contains(&effective_local_root),
        Some(parent) => local_ids
            .get(parent)
            .is_some_and(|id| inputs.selection.locked_parent_ids.contains(id)),
    };
    if !inputs.selection.locked_parent_ids.is_empty() {
        for (key, node) in &mut local_target {
            if locked_parent(node)
                && let Some(old) = physical_local.get(key)
                && old.parent == node.parent
            {
                node.index = old.index;
            }
        }
    }
    let has_topology_conflict = outcomes.values().any(|v| {
        matches!(
            v.conflict,
            Some(
                MergeConflictKind::MoveCycle
                    | MergeConflictKind::DeleteParentVsAddChild
                    | MergeConflictKind::ProjectionViolation
            )
        )
    });
    let (server_ops, local_ops) = if has_topology_conflict {
        (Vec::new(), Vec::new())
    } else {
        assign_server_keys(&remote, &mut server_target);
        let server_ops = server_operations(&remote, &server_target);
        let protected = server_ops
            .iter()
            .filter(|op| {
                remote
                    .get(&op.key)
                    .is_some_and(|node| node.projection != Projection::Include)
            })
            .collect::<Vec<_>>();
        if protected.is_empty() {
            (server_ops, local_operations(&physical_local, &local_target))
        } else {
            let affected = protected
                .iter()
                .map(|op| op.node.parent.as_deref())
                .collect::<HashSet<_>>();
            for op in server_ops.iter().filter(|op| {
                matches!(op.kind, LocalApplyKind::Create | LocalApplyKind::Move)
                    && affected.contains(&op.node.parent.as_deref())
                    && remote
                        .get(&op.key)
                        .is_none_or(|node| node.projection == Projection::Include)
            }) {
                outcomes.entry(op.key.clone()).or_default().conflict =
                    Some(MergeConflictKind::ProjectionViolation);
            }
            // Conservatively block any drift that cannot be attributed to a writable sibling.
            if !outcomes
                .values()
                .any(|outcome| outcome.conflict == Some(MergeConflictKind::ProjectionViolation))
            {
                for op in protected {
                    outcomes.entry(op.key.clone()).or_default().conflict =
                        Some(MergeConflictKind::ProjectionViolation);
                }
            }
            (Vec::new(), Vec::new())
        }
    };
    for op in &local_ops {
        let fixed = local_ids
            .get(&op.key)
            .is_some_and(|id| inputs.selection.fixed_node_ids.contains(id));
        let blocked_destination = matches!(op.kind, LocalApplyKind::Create | LocalApplyKind::Move)
            && locked_parent(&op.node);
        if fixed || blocked_destination {
            outcomes
                .entry(op.key.clone())
                .or_default()
                .conflict
                .get_or_insert(MergeConflictKind::PeerWriteRestricted);
        }
    }
    let mut item_keys = all_keys;
    item_keys.extend(outcomes.keys().cloned());
    item_keys.extend(server_target.keys().cloned());
    let server_actions = operation_actions(&server_ops, true);
    let local_actions = operation_actions(&local_ops, false);
    let wrapped_members = inputs
        .wrapper
        .as_ref()
        .map_or_else(BTreeSet::new, |wrapper| {
            descendants(&input_local_children, &wrapper.inner_external_id)
                .iter()
                .filter_map(|id| {
                    inputs
                        .matches
                        .get(id)
                        .map(|matched| server_key(&matched.remote))
                })
                .collect()
        });
    let mut summary = summarize_ops(&server_ops, &local_ops);
    summary.excluded_node_count = skipped.len();
    let mut items = Vec::new();
    for key in item_keys {
        let current_conflict = outcomes.get(&key).and_then(|outcome| outcome.conflict);
        let id = item_id(&key);
        let decision = resolutions.items.get(&id);
        let conflict = current_conflict.or_else(|| decision.and_then(|decision| decision.conflict));
        let remote_visible = remote
            .get(&key)
            .is_none_or(|node| node.projection != Projection::Exclude)
            && !key
                .strip_prefix("server:")
                .is_some_and(|id| inputs.outside_remote.contains(id));
        if !remote_visible && conflict.is_none() {
            continue;
        }
        let Some(node) = server_target
            .get(&key)
            .filter(|_| remote_visible)
            .or_else(|| local_target.get(&key))
            .or_else(|| remote.get(&key).filter(|_| remote_visible))
            .or_else(|| local.get(&key))
            .or_else(|| bases[REMOTE].get(&key))
        else {
            continue;
        };
        // A node deleted on both peers has no user-facing operation.
        if !server_target.contains_key(&key)
            && !local_target.contains_key(&key)
            && !local.contains_key(&key)
            && !remote.contains_key(&key)
        {
            continue;
        }
        let matched = matched.get(&key);
        let wrapped = wrapped_members.contains(&key);
        let split = detached_remote.contains(key.strip_prefix("server:").unwrap_or_default())
            || local_ids
                .get(&key)
                .is_some_and(|id| detached_local.contains(id));
        let tier = if conflict.is_some() {
            summary.hard_conflict_count += 1;
            if current_conflict.is_none() {
                summary.resolved_conflict_count += 1;
            }
            MergeItemTier::HardConflict
        } else if matched.is_some_and(|m| m.confidence < 0.90) && decision.is_none() && !wrapped {
            summary.suggested_count += 1;
            MergeItemTier::Suggested
        } else {
            summary.auto_resolved_count += 1;
            MergeItemTier::AutoResolved
        };
        let action = if current_conflict.is_some() {
            MergeItemAction::Conflict
        } else if split || decision.is_some_and(|d| d.input.decision == MergeItemDecision::KeepBoth)
        {
            MergeItemAction::SplitKeepBoth
        } else {
            server_actions
                .get(key.as_str())
                .or_else(|| local_actions.get(key.as_str()))
                .copied()
                .unwrap_or(if matched.is_some_and(|m| m.reason != "existing_mapping") {
                    MergeItemAction::MatchOnly
                } else {
                    MergeItemAction::Unchanged
                })
        };
        let allowed_resolutions = match tier {
            MergeItemTier::HardConflict
                if conflict == Some(MergeConflictKind::PeerWriteRestricted) =>
            {
                let mut choices = Vec::new();
                if physical_local.contains_key(&key) {
                    choices.push(MergeItemDecision::KeepLocal);
                }
                if !local_ids
                    .get(&key)
                    .is_some_and(|id| inputs.selection.fixed_node_ids.contains(id))
                {
                    choices.push(MergeItemDecision::CustomEdit);
                }
                choices
            }
            MergeItemTier::Suggested => vec![
                MergeItemDecision::AcceptMatch,
                MergeItemDecision::SplitMatch,
            ],
            MergeItemTier::HardConflict
                if conflict == Some(MergeConflictKind::ProjectionViolation) =>
            {
                vec![MergeItemDecision::KeepRemote]
            }
            MergeItemTier::HardConflict if conflict == Some(MergeConflictKind::ObservedAbsence) => {
                vec![MergeItemDecision::KeepLocal, MergeItemDecision::KeepRemote]
            }
            MergeItemTier::HardConflict => vec![
                MergeItemDecision::KeepLocal,
                MergeItemDecision::KeepRemote,
                MergeItemDecision::KeepBoth,
                MergeItemDecision::CustomEdit,
            ],
            MergeItemTier::AutoResolved => Vec::new(),
        };
        items.push(MergePlanItem {
            peer_children_locked: local_ids
                .get(&key)
                .is_some_and(|id| inputs.selection.locked_parent_ids.contains(id)),
            item_id: id,
            tier,
            action,
            conflict_kind: conflict,
            node_type: node.node_type,
            server_node_id: key.strip_prefix("server:").map(str::to_owned),
            client_external_id: local_ids.get(&key).cloned(),
            merged_parent_item_id: node.parent.as_deref().map(item_id),
            merged_title: node.title.clone(),
            merged_url: node.url.clone(),
            confidence: matched.map_or(1.0, |m| m.confidence),
            match_reason: matched.map(|m| m.reason.clone()),
            evidence: matched
                .into_iter()
                .flat_map(|m| m.evidence.iter().cloned())
                .chain(wrapped.then(|| "wrapper_root_detected".to_owned()))
                .collect(),
            base_state: state(&bases[REMOTE], &key),
            local_state: state(&local, &key).or_else(|| state(&physical_local, &key)),
            remote_state: remote_visible.then(|| state(&remote, &key)).flatten(),
            resolution: decision
                .filter(|_| current_conflict.is_none())
                .map(|d| d.input.decision),
            allowed_resolutions,
        });
    }
    MergePlan {
        alignment_changed,
        items,
        summary,
        wrapper,
        updated_anchor,
        effective_local_root,
        local_ids,
        server_nodes: server_target,
        local_nodes: local_target,
        server_ops,
        local_ops,
    }
}

fn governing_projection(
    inputs: &MergeInputs,
    key: &str,
    local: Option<&TreeNode>,
    remote: Option<&TreeNode>,
) -> Projection {
    if key
        .strip_prefix("server:")
        .is_some_and(|id| inputs.outside_remote.contains(id))
    {
        return Projection::Exclude;
    }
    let local = local.map(|node| node.projection);
    let remote = remote.map(|node| node.projection);
    match (local, remote) {
        (Some(Projection::Exclude), _) | (_, Some(Projection::Exclude)) => Projection::Exclude,
        (Some(Projection::Readonly), _) | (_, Some(Projection::Readonly)) => Projection::Readonly,
        (None, None) => inputs.root_projection,
        _ => Projection::Include,
    }
}

fn state(tree: &Tree, key: &str) -> Option<MergeItemState> {
    let node = tree.get(key)?;
    let mut titles = Vec::new();
    let mut parent = node.parent.as_ref();
    while let Some(folder) = parent.and_then(|p| tree.get(p)) {
        titles.push(folder.title.as_str());
        parent = folder.parent.as_ref();
    }
    titles.reverse();
    Some(MergeItemState {
        title: node.title.clone(),
        url: node.url.clone(),
        parent_path: titles.join("/"),
    })
}

fn guard_orphans(
    tree: &mut Tree,
    local: &Tree,
    remote: &Tree,
    resolutions: &MergeResolutions,
    outcomes: &mut BTreeMap<String, ItemOutcome>,
) {
    let mut handled = BTreeSet::new();
    loop {
        let orphans = tree
            .iter()
            .filter_map(|(key, node)| {
                let parent = node.parent.as_ref()?;
                tree.get(parent)
                    .is_none_or(|node| node.node_type != NodeType::Folder)
                    .then(|| (key.clone(), parent.clone()))
            })
            .collect::<Vec<_>>();
        let mut changed = false;
        for (child, parent) in orphans {
            if !handled.insert((child.clone(), parent.clone())) {
                continue;
            }
            let parent_is_folder = local
                .get(&parent)
                .or_else(|| remote.get(&parent))
                .is_some_and(|node| node.node_type == NodeType::Folder);
            let key = if parent_is_folder {
                parent.as_str()
            } else {
                child.as_str()
            };
            let selection =
                resolutions.items.get(&item_id(key)).and_then(|decision| {
                    match decision.input.decision {
                        MergeItemDecision::KeepLocal => Some(local),
                        MergeItemDecision::KeepRemote => Some(remote),
                        MergeItemDecision::KeepBoth if local.contains_key(&parent) => Some(local),
                        MergeItemDecision::KeepBoth => Some(remote),
                        _ => None,
                    }
                });
            if let Some(source) = selection {
                if let Some(node) = source
                    .get(&parent)
                    .filter(|node| node.node_type == NodeType::Folder)
                {
                    tree.insert(parent, node.clone());
                    changed = true;
                    continue;
                }
                match source.get(&child) {
                    Some(node) if node.parent.as_deref() != Some(&parent) => {
                        tree.insert(child, node.clone());
                        changed = true;
                        continue;
                    }
                    None => {
                        tree.remove(&child);
                        changed = true;
                        continue;
                    }
                    Some(_) => {}
                }
            }
            outcomes.entry(key.to_owned()).or_default().conflict =
                Some(MergeConflictKind::DeleteParentVsAddChild);
        }
        if !changed {
            break;
        }
    }
}

pub(crate) fn cycle_members(tree: &Tree) -> BTreeSet<String> {
    let mut completed = HashSet::new();
    let mut cycles = BTreeSet::new();
    for id in tree.keys() {
        let mut chain = Vec::new();
        let mut visited = HashMap::new();
        let mut next = Some(id.as_str());
        while let Some(id) = next {
            if completed.contains(id) {
                break;
            }
            if let Some(&index) = visited.get(id) {
                cycles.extend(chain[index..].iter().map(|id: &&str| (*id).to_owned()));
                break;
            }
            visited.insert(id, chain.len());
            chain.push(id);
            next = tree.get(id).and_then(|node| node.parent.as_deref());
        }
        completed.extend(chain);
    }
    cycles
}

fn order_children<'a>(
    targets: &mut Trees,
    input_children: [&BTreeMap<Option<&'a str>, Vec<&'a str>>; 2],
    bases: &Trees,
    direction: SyncDirection,
) {
    let base_children = bases.each_ref().map(children);
    for (side, target) in targets.iter_mut().enumerate() {
        let groups = children(target)
            .into_iter()
            .map(|(parent, ids)| {
                (
                    parent.map(str::to_owned),
                    ids.into_iter().map(str::to_owned).collect::<Vec<_>>(),
                )
            })
            .collect::<Vec<_>>();
        for (parent, ids) in groups {
            let target_ids = ids.iter().map(String::as_str).collect::<HashSet<_>>();
            let order = input_children
                .each_ref()
                .map(|map| map.get(&parent.as_deref()).map_or(&[][..], Vec::as_slice));
            let base = base_children
                .each_ref()
                .map(|map| map.get(&parent.as_deref()).map_or(&[][..], Vec::as_slice));
            let changed = |side: usize| {
                let ranks = base[side]
                    .iter()
                    .enumerate()
                    .map(|(i, id)| (*id, i))
                    .collect::<HashMap<_, _>>();
                !order[side]
                    .iter()
                    .filter_map(|id| ranks.get(id))
                    .is_sorted()
            };
            let preferred = if order[side].iter().any(|id| {
                target
                    .get(*id)
                    .is_some_and(|node| node.projection != Projection::Include)
            }) {
                side
            } else {
                match direction {
                    SyncDirection::Pull if side == REMOTE => REMOTE,
                    SyncDirection::Pull => REMOTE,
                    SyncDirection::Push => LOCAL,
                    SyncDirection::Bidirectional if changed(LOCAL) && !changed(REMOTE) => LOCAL,
                    SyncDirection::Bidirectional => REMOTE,
                }
            };
            let mut combined = order[preferred]
                .iter()
                .copied()
                .filter(|id| target_ids.contains(id))
                .collect::<Vec<_>>();
            let mut placed = combined.iter().copied().collect::<HashSet<_>>();
            let secondary = order[1 - preferred];
            let mut before = Vec::new();
            let mut after = BTreeMap::<&str, Vec<&str>>::new();
            let mut last = None;
            for &id in secondary.iter().filter(|id| target_ids.contains(**id)) {
                if placed.contains(id) {
                    last = Some(id);
                } else {
                    if let Some(last) = last {
                        after.entry(last).or_default().push(id);
                    } else {
                        before.push(id);
                    }
                    placed.insert(id);
                }
            }
            before.extend(
                combined.drain(..).flat_map(|id| {
                    std::iter::once(id).chain(after.remove(id).into_iter().flatten())
                }),
            );
            before.extend(
                ids.iter()
                    .map(String::as_str)
                    .filter(|id| !placed.contains(id)),
            );
            for (index, id) in before.into_iter().enumerate() {
                target.get_mut(id).expect("ordered node exists").index = index as u32;
            }
        }
    }
}

fn stable_siblings<'a>(old: &[&str], target: &[&'a str]) -> HashSet<&'a str> {
    let ranks = old
        .iter()
        .enumerate()
        .map(|(i, id)| (*id, i))
        .collect::<HashMap<_, _>>();
    let mut tails = Vec::<(usize, usize)>::new();
    let mut predecessors = vec![None; target.len()];
    for (index, &id) in target.iter().enumerate() {
        let Some(&rank) = ranks.get(id) else { continue };
        let position = tails.partition_point(|&(current, _)| current < rank);
        predecessors[index] = position.checked_sub(1).map(|p| tails[p].1);
        if let Some(tail) = tails.get_mut(position) {
            *tail = (rank, index);
        } else {
            tails.push((rank, index));
        }
    }
    std::iter::successors(tails.last().map(|&(_, i)| i), |&i| predecessors[i])
        .map(|i| target[i])
        .collect()
}

fn assign_server_keys(old: &Tree, target: &mut Tree) {
    let old_children = children(old);
    let groups = children(target)
        .into_iter()
        .map(|(parent, ids)| {
            (
                parent.map(str::to_owned),
                ids.into_iter().map(str::to_owned).collect::<Vec<_>>(),
            )
        })
        .collect::<Vec<_>>();
    for (parent, ids) in groups {
        let order = ids.iter().map(String::as_str).collect::<Vec<_>>();
        let stable = stable_siblings(
            old_children
                .get(&parent.as_deref())
                .map_or(&[], Vec::as_slice),
            &order,
        );
        let mut assigned = Vec::new();
        let mut left = None;
        let mut start = 0;
        for position in (0..=order.len())
            .filter(|&position| position == order.len() || stable.contains(order[position]))
        {
            let right = order.get(position).map(|id| old[*id].sort_key.as_str());
            let Some(keys) = generate_keys_between(left, right, position - start) else {
                // A legacy bound such as "0" may require replacing just that
                // bound and fitting the affected siblings before the next one.
                continue;
            };
            assigned.extend(keys);
            if let Some(right) = right {
                assigned.push(right.to_owned());
            }
            start = position + 1;
            left = right;
        }
        if assigned.len() != order.len() {
            assigned =
                generate_keys_between(None, None, order.len()).expect("unbounded keys exist");
        }
        for (id, key) in ids.iter().zip(assigned) {
            target
                .get_mut(id)
                .expect("ordered server node exists")
                .sort_key = key;
        }
    }
}

fn preorder(tree: &Tree) -> Vec<&str> {
    let groups = children(tree);
    let mut ordered = Vec::with_capacity(tree.len());
    let mut stack = groups
        .get(&None)
        .into_iter()
        .flatten()
        .rev()
        .copied()
        .collect::<Vec<_>>();
    while let Some(id) = stack.pop() {
        ordered.push(id);
        stack.extend(groups.get(&Some(id)).into_iter().flatten().rev().copied());
    }
    ordered
}

fn server_operations(old: &Tree, target: &Tree) -> Vec<TreeOperation> {
    let mut phases: [Vec<_>; 4] = Default::default();
    for id in preorder(target) {
        let node = &target[id];
        match old.get(id) {
            Some(previous) => {
                if node.title != previous.title || node.url != previous.url {
                    phases[1].push(operation(id, node, LocalApplyKind::Update));
                }
                if node.parent != previous.parent || node.sort_key != previous.sort_key {
                    phases[2].push(operation(id, node, LocalApplyKind::Move));
                }
            }
            None => phases[0].push(operation(id, node, LocalApplyKind::Create)),
        }
    }
    for id in preorder(old)
        .into_iter()
        .rev()
        .filter(|id| !target.contains_key(*id))
    {
        phases[3].push(operation(id, &old[id], LocalApplyKind::Delete));
    }
    phases.into_iter().flatten().collect()
}

struct TreapNode {
    parent: Option<usize>,
    left: Option<usize>,
    right: Option<usize>,
    size: usize,
    priority: u64,
}

/// Deterministic arena-backed order-statistic treap supporting O(log S) rank, remove, and insert.
struct OrderStatisticTreap {
    nodes: Vec<TreapNode>,
    seed: u64,
}

impl OrderStatisticTreap {
    fn new(capacity: usize) -> Self {
        Self {
            nodes: Vec::with_capacity(capacity),
            seed: 0x9e37_79b9_7f4a_7c15,
        }
    }

    fn next_priority(&mut self) -> u64 {
        self.seed = self.seed.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.seed;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    fn alloc(&mut self) -> usize {
        let priority = self.next_priority();
        let handle = self.nodes.len();
        self.nodes.push(TreapNode {
            parent: None,
            left: None,
            right: None,
            size: 1,
            priority,
        });
        handle
    }

    fn size(&self, node: Option<usize>) -> usize {
        node.map_or(0, |index| self.nodes[index].size)
    }

    fn refresh(&mut self, node: usize) {
        let left = self.nodes[node].left;
        let right = self.nodes[node].right;
        if let Some(child) = left {
            self.nodes[child].parent = Some(node);
        }
        if let Some(child) = right {
            self.nodes[child].parent = Some(node);
        }
        self.nodes[node].size = 1 + self.size(left) + self.size(right);
    }

    fn split(&mut self, root: Option<usize>, left_count: usize) -> (Option<usize>, Option<usize>) {
        let Some(node) = root else {
            return (None, None);
        };
        let left_size = self.size(self.nodes[node].left);
        if left_count <= left_size {
            let (ll, lr) = self.split(self.nodes[node].left, left_count);
            self.nodes[node].left = lr;
            self.refresh(node);
            if let Some(l) = ll {
                self.nodes[l].parent = None;
            }
            self.nodes[node].parent = None;
            (ll, Some(node))
        } else {
            let (rl, rr) = self.split(self.nodes[node].right, left_count - left_size - 1);
            self.nodes[node].right = rl;
            self.refresh(node);
            self.nodes[node].parent = None;
            if let Some(r) = rr {
                self.nodes[r].parent = None;
            }
            (Some(node), rr)
        }
    }

    fn merge(&mut self, left: Option<usize>, right: Option<usize>) -> Option<usize> {
        match (left, right) {
            (None, other) | (other, None) => {
                if let Some(node) = other {
                    self.nodes[node].parent = None;
                }
                other
            }
            (Some(l), Some(r)) => {
                if self.nodes[l].priority > self.nodes[r].priority {
                    let merged = self.merge(self.nodes[l].right, Some(r));
                    self.nodes[l].right = merged;
                    self.refresh(l);
                    self.nodes[l].parent = None;
                    Some(l)
                } else {
                    let merged = self.merge(Some(l), self.nodes[r].left);
                    self.nodes[r].left = merged;
                    self.refresh(r);
                    self.nodes[r].parent = None;
                    Some(r)
                }
            }
        }
    }

    fn rank(&self, handle: usize) -> usize {
        let mut position = self.size(self.nodes[handle].left);
        let mut current = handle;
        while let Some(parent) = self.nodes[current].parent {
            if self.nodes[parent].right == Some(current) {
                position += 1 + self.size(self.nodes[parent].left);
            }
            current = parent;
        }
        position
    }

    fn remove(&mut self, root: &mut Option<usize>, handle: usize) {
        let position = self.rank(handle);
        let (left, rest) = self.split(*root, position);
        let (_removed, right) = self.split(rest, 1);
        *root = self.merge(left, right);
        self.nodes[handle].parent = None;
        self.nodes[handle].left = None;
        self.nodes[handle].right = None;
        self.nodes[handle].size = 1;
    }

    fn insert_at(&mut self, root: &mut Option<usize>, index: usize, handle: usize) {
        self.nodes[handle].parent = None;
        self.nodes[handle].left = None;
        self.nodes[handle].right = None;
        self.nodes[handle].size = 1;
        let (left, right) = self.split(*root, index);
        let combined = self.merge(left, Some(handle));
        *root = self.merge(combined, right);
    }
}

fn local_operations(old: &Tree, target: &Tree) -> Vec<TreeOperation> {
    let target_children = children(target);
    let old_children = children(old);
    let mut target_index_by_id = HashMap::with_capacity(target.len());
    for siblings in target_children.values() {
        for (index, &id) in siblings.iter().enumerate() {
            target_index_by_id.insert(id, index);
        }
    }
    let stable = target_children
        .iter()
        .flat_map(|(parent, ids)| {
            stable_siblings(old_children.get(parent).map_or(&[], Vec::as_slice), ids)
        })
        .collect::<HashSet<_>>();
    let mut positioned_indices = HashMap::<Option<&str>, BTreeSet<usize>>::new();
    for &id in &stable {
        let parent = target[id].parent.as_deref();
        positioned_indices
            .entry(parent)
            .or_default()
            .insert(target_index_by_id[id]);
    }

    let mut arena = OrderStatisticTreap::new(old.len() + target.len());
    let mut handles = HashMap::with_capacity(old.len() + target.len());
    let mut roots = HashMap::<Option<&str>, Option<usize>>::with_capacity(old_children.len());
    for (parent, ids) in old_children {
        let mut root = None;
        for id in ids {
            let handle = arena.alloc();
            handles.insert(id, handle);
            root = arena.merge(root, Some(handle));
        }
        roots.insert(parent, root);
    }

    let mut phases: [Vec<_>; 4] = Default::default();
    let order = preorder(target);
    for kind in [
        LocalApplyKind::Create,
        LocalApplyKind::Update,
        LocalApplyKind::Move,
    ] {
        for &id in &order {
            let node = &target[id];
            let old_node = old.get(id);
            let needed = match kind {
                LocalApplyKind::Create => old_node.is_none(),
                LocalApplyKind::Update => {
                    old_node.is_some_and(|old| old.title != node.title || old.url != node.url)
                }
                LocalApplyKind::Move => old_node.is_some() && !stable.contains(id),
                LocalApplyKind::Delete => unreachable!(),
            };
            if !needed {
                continue;
            }
            let mut operation = operation(id, node, kind);
            if kind != LocalApplyKind::Update {
                if let Some(old_node) = old_node {
                    let old_parent = old_node.parent.as_deref();
                    let handle = handles[id];
                    let old_root = roots.entry(old_parent).or_insert(None);
                    arena.remove(old_root, handle);
                }
                let parent = node.parent.as_deref();
                let siblings = &target_children[&parent];
                let target_index = target_index_by_id[id];
                let pos_set = positioned_indices.entry(parent).or_default();
                let index = pos_set
                    .range(..target_index)
                    .next_back()
                    .map(|&anchor_idx| arena.rank(handles[siblings[anchor_idx]]) + 1)
                    .or_else(|| {
                        pos_set
                            .range((target_index + 1)..)
                            .next()
                            .map(|&anchor_idx| arena.rank(handles[siblings[anchor_idx]]))
                    })
                    .unwrap_or(0);
                let handle = *handles.entry(id).or_insert_with(|| arena.alloc());
                let root = roots.entry(parent).or_insert(None);
                arena.insert_at(root, index, handle);
                pos_set.insert(target_index);
                operation.node.index = index as u32;
            }
            phases[usize::from(kind.phase() - 1)].push(operation);
        }
    }
    for id in preorder(old)
        .into_iter()
        .rev()
        .filter(|id| !target.contains_key(*id))
    {
        phases[3].push(operation(id, &old[id], LocalApplyKind::Delete));
    }
    phases.into_iter().flatten().collect()
}

fn operation(key: &str, node: &TreeNode, kind: LocalApplyKind) -> TreeOperation {
    TreeOperation {
        key: key.to_owned(),
        node: node.clone(),
        kind,
    }
}

fn operation_actions(ops: &[TreeOperation], server: bool) -> HashMap<&str, MergeItemAction> {
    use MergeItemAction::*;
    ops.iter()
        .map(|op| {
            let action = match (server, op.kind) {
                (true, LocalApplyKind::Create) => PushCreate,
                (true, LocalApplyKind::Update) => PushUpdate,
                (true, LocalApplyKind::Move) => PushMove,
                (true, LocalApplyKind::Delete) => PushDelete,
                (false, LocalApplyKind::Create) => PullCreate,
                (false, LocalApplyKind::Update) => PullUpdate,
                (false, LocalApplyKind::Move) => PullMove,
                (false, LocalApplyKind::Delete) => PullDelete,
            };
            (op.key.as_str(), action)
        })
        .collect()
}

fn summarize_ops(server: &[TreeOperation], local: &[TreeOperation]) -> MergePlanSummary {
    let counts = |ops: &[TreeOperation]| {
        let mut counts = [0; 4];
        for op in ops {
            counts[usize::from(op.kind.phase() - 1)] += 1;
        }
        counts
    };
    let [server_creates, server_updates, server_moves, server_deletes] = counts(server);
    let [local_creates, local_updates, local_moves, local_deletes] = counts(local);
    MergePlanSummary {
        server_creates,
        server_updates,
        server_moves,
        server_deletes,
        local_creates,
        local_updates,
        local_moves,
        local_deletes,
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::MergePlanStatus;

    fn folder(title: &str, parent: Option<&str>) -> TreeNode {
        TreeNode {
            parent: parent.map(str::to_owned),
            node_type: NodeType::Folder,
            title: title.to_owned(),
            url: None,
            url_normalized: None,
            index: 0,
            sort_key: "V".to_owned(),
            projection: Projection::Include,
        }
    }

    #[test]
    fn replacing_a_subtree_preserves_excluded_descendants_on_each_side() {
        let remote = Tree::from([
            ("work".into(), folder("Work", None)),
            ("private".into(), folder("Private", Some("work"))),
            ("child".into(), folder("Child", Some("private"))),
            ("other".into(), folder("Other", None)),
        ]);
        for direction in [SyncDirection::Push, SyncDirection::Pull] {
            let (local, cloud) = if direction == SyncDirection::Push {
                (Tree::new(), remote.clone())
            } else {
                (remote.clone(), Tree::new())
            };
            let mut inputs = inputs(local, cloud, vec![]);
            inputs.selection.replace_destination = true;
            inputs.selection.exclude_paths = vec!["work/private".into()];
            let plan = build_merge_plan(&inputs, direction, &MergeResolutions::default());
            let ops = if direction == SyncDirection::Push {
                plan.server_ops
            } else {
                plan.local_ops
            };
            let deletes = ops
                .iter()
                .filter(|op| op.kind == LocalApplyKind::Delete)
                .map(|op| op.node.title.as_str())
                .collect::<Vec<_>>();
            assert_eq!(deletes, vec!["Other"]);
        }
    }

    #[test]
    fn excluded_node_types_preserve_siblings_and_protect_their_parent_on_replace() {
        let mut remote = tree(&[
            ("group", None),
            ("divider", Some("group")),
            ("child", Some("group")),
        ]);
        let divider = remote.get_mut("divider").unwrap();
        divider.node_type = NodeType::Separator;
        divider.title.clear();
        remote.get_mut("child").unwrap().index = 1;
        let mut input = inputs(Tree::new(), remote, vec![]);
        input.selection.exclude_node_types = vec![NodeType::Separator];
        let plan = build_merge_plan(
            &input,
            SyncDirection::Bidirectional,
            &MergeResolutions::default(),
        );
        assert_eq!(plan.summary.local_creates, 2);
        assert_eq!(plan.summary.excluded_node_count, 1);
        assert_eq!(plan.local_nodes["server:child"].index, 0);
        assert!(!plan.local_nodes.contains_key("server:divider"));
        assert!(plan.server_nodes.contains_key("server:divider"));
        input.selection.replace_destination = true;
        let replace = build_merge_plan(&input, SyncDirection::Push, &MergeResolutions::default());
        assert_eq!(replace.summary.server_deletes, 1);
        assert!(!replace.server_nodes.contains_key("server:child"));
        assert!(replace.server_nodes.contains_key("server:group"));
        assert!(replace.server_nodes.contains_key("server:divider"));
    }

    fn base(id: &str, node: &TreeNode) -> AcknowledgedNodePair {
        AcknowledgedNodePair {
            server_node_id: id.to_owned(),
            client_external_id: id.to_owned(),
            parent_server_node_id: node.parent.clone(),
            node_type: node.node_type,
            title: node.title.clone(),
            url: node.url.clone(),
            url_normalized: node.url_normalized.clone(),
            sort_key: node.sort_key.clone(),
            content_hash: String::new(),
            subtree_hash: None,
            index: node.index,
            local: node.clone(),
        }
    }

    fn inputs(local: Tree, remote: Tree, base: Vec<AcknowledgedNodePair>) -> MergeInputs {
        let matches = local
            .keys()
            .filter(|id| {
                remote.contains_key(*id) || base.iter().any(|node| &node.server_node_id == *id)
            })
            .map(|id| {
                (
                    id.clone(),
                    Match {
                        remote: id.clone(),
                        confidence: 1.0,
                        reason: "existing_mapping".to_owned(),
                        evidence: Vec::new(),
                    },
                )
            })
            .collect();
        MergeInputs {
            local_anchor: "bar".to_owned(),
            remote_root: "cloud".to_owned(),
            local,
            remote,
            base,
            matches,
            wrapper: None,
            root_projection: Projection::Include,
            hidden_children: BTreeSet::new(),
            outside_remote: BTreeSet::new(),
            projection: None,
            rules_hash: String::new(),
            write_policy: None,
            actor_spoke_id: None,
            selection: Default::default(),
            create_metadata: Default::default(),
            base_at: None,
            previous_applied_plan: None,
        }
    }

    fn tree(nodes: &[(&str, Option<&str>)]) -> Tree {
        nodes
            .iter()
            .map(|&(id, parent)| (id.to_owned(), folder(id, parent)))
            .collect()
    }

    fn status(result: &MergePlan) -> MergePlanStatus {
        if result.summary.hard_conflict_count == result.summary.resolved_conflict_count {
            MergePlanStatus::Ready
        } else {
            MergePlanStatus::Draft
        }
    }

    fn decision(id: &str, decision: MergeItemDecision) -> SyncResolvePlanRequest {
        SyncResolvePlanRequest {
            item_resolutions: vec![MergeItemResolution {
                item_id: item_id(&server_key(id)),
                decision,
                custom_title: None,
                custom_url: None,
                custom_parent_item_id: None,
            }],
            ..Default::default()
        }
    }

    #[test]
    fn protected_folder_renames_need_a_decision_and_pull_keeps_the_acknowledged_destination() {
        let local = tree(&[("fixed", None), ("link", Some("fixed"))]);
        let mut remote = tree(&[("fixed", None), ("link", None)]);
        let mut link = base("link", &remote["link"]);
        link.local = local["link"].clone();
        let previous = vec![base("fixed", &local["fixed"]), link];
        remote.get_mut("fixed").unwrap().title = "Changed".into();
        let mut input = inputs(local, remote, previous);
        input.selection.fixed_node_ids.insert("fixed".into());
        input.selection.locked_parent_ids.insert("bar".into());
        let direction = SyncDirection::Pull;
        let mut decisions = MergeResolutions::default();
        let draft = build_merge_plan(&input, direction, &decisions);
        assert_eq!(draft.summary.hard_conflict_count, 1);
        let item = draft
            .items
            .iter()
            .find(|item| item.client_external_id.as_deref() == Some("fixed"))
            .unwrap();
        assert_eq!(item.allowed_resolutions, vec![MergeItemDecision::KeepLocal]);
        let ready = resolve_merge_conflicts(
            &input,
            direction,
            &draft,
            &mut decisions,
            &decision("fixed", MergeItemDecision::KeepLocal),
        )
        .unwrap();
        assert_eq!(status(&ready), MergePlanStatus::Ready);
        assert!(ready.local_ops.is_empty() && ready.server_ops.is_empty());
    }

    #[test]
    fn locked_anchor_allows_initial_push_and_requires_a_destination_for_new_children() {
        let mut input = inputs(
            tree(&[("fixed", None), ("nested", Some("fixed"))]),
            Tree::new(),
            vec![],
        );
        input.selection.locked_parent_ids.insert("bar".into());
        input.selection.fixed_node_ids.insert("fixed".into());
        let plan = build_merge_plan(
            &input,
            SyncDirection::Bidirectional,
            &MergeResolutions::default(),
        );
        assert_eq!(status(&plan), MergePlanStatus::Ready);
        assert_eq!(plan.summary.server_creates, 2);
        assert!(plan.local_ops.is_empty());
        for direction in [SyncDirection::Bidirectional, SyncDirection::Pull] {
            let mut next = inputs(
                tree(&[("fixed", None)]),
                tree(&[("fixed", None), ("new", None), ("child", Some("fixed"))]),
                vec![],
            );
            next.selection = input.selection.clone();
            let mut decisions = MergeResolutions::default();
            let draft = build_merge_plan(&next, direction, &decisions);
            assert_eq!(status(&draft), MergePlanStatus::Draft);
            assert_eq!(draft.summary.hard_conflict_count, 1);
            let mut edit = decision("new", MergeItemDecision::CustomEdit);
            edit.item_resolutions[0].custom_parent_item_id = Some(item_id("server:fixed"));
            let ready =
                resolve_merge_conflicts(&next, direction, &draft, &mut decisions, &edit).unwrap();
            assert_eq!(status(&ready), MergePlanStatus::Ready);
            assert_eq!(
                ready.local_nodes["server:new"].parent.as_deref(),
                Some("server:fixed")
            );
            assert_eq!(
                ready.server_nodes["server:new"].parent.is_some(),
                direction.pushes()
            );
            assert_eq!(ready.summary.local_creates, 2);
        }
    }

    #[test]
    fn custom_edits_reject_separator_urls_and_excluded_folders() {
        let mut local = tree(&[("parent", None), ("separator", None)]);
        local.get_mut("parent").unwrap().projection = Projection::Exclude;
        local.get_mut("parent").unwrap().title = "Excluded locally".to_owned();
        let mut remote = tree(&[("parent", None), ("separator", None)]);
        for tree in [&mut local, &mut remote] {
            tree.get_mut("separator").unwrap().node_type = NodeType::Separator;
        }
        local.get_mut("separator").unwrap().title = "Local title".to_owned();
        let inputs = inputs(local, remote, vec![]);
        let mut resolutions = MergeResolutions::default();
        let direction = SyncDirection::Bidirectional;
        let draft = build_merge_plan(&inputs, direction, &resolutions);
        assert!(
            draft
                .items
                .iter()
                .any(|item| item.item_id == item_id("server:parent"))
        );

        let mut with_url = decision("separator", MergeItemDecision::CustomEdit);
        with_url.item_resolutions[0].custom_url = Some("https://example.test/".to_owned());
        let mut with_parent = decision("separator", MergeItemDecision::CustomEdit);
        with_parent.item_resolutions[0].custom_parent_item_id = Some(item_id("server:parent"));
        for request in [with_url, with_parent] {
            let err =
                resolve_merge_conflicts(&inputs, direction, &draft, &mut resolutions, &request)
                    .expect_err("custom edit should be rejected");
            assert_eq!(err.code(), "item_resolution_invalid");
        }
    }

    #[test]
    fn merge_marks_all_cycle_members_and_refuses_a_cyclic_snapshot() {
        let local = tree(&[("A", Some("B")), ("B", None)]);
        let remote = tree(&[("A", None), ("B", Some("A"))]);
        let inputs = inputs(
            local,
            remote,
            vec![base("A", &folder("A", None)), base("B", &folder("B", None))],
        );
        let mut decisions = MergeResolutions::default();
        let draft = build_merge_plan(&inputs, SyncDirection::Bidirectional, &decisions);
        assert_eq!(status(&draft), MergePlanStatus::Draft);
        assert_eq!(
            draft
                .items
                .iter()
                .filter(|item| item.conflict_kind == Some(MergeConflictKind::MoveCycle))
                .count(),
            2
        );
        let ready = resolve_merge_conflicts(
            &inputs,
            SyncDirection::Bidirectional,
            &draft,
            &mut decisions,
            &decision("A", MergeItemDecision::KeepRemote),
        )
        .unwrap();
        assert_eq!(status(&ready), MergePlanStatus::Ready);
        assert_eq!(
            ready
                .local_ops
                .iter()
                .filter(|op| op.kind == LocalApplyKind::Move)
                .map(|op| op.key.as_str())
                .collect::<Vec<_>>(),
            ["server:A", "server:B"]
        );
        let snapshot = [
            LocalNodeSnapshot {
                client_external_id: "A".to_owned(),
                parent_client_external_id: "B".to_owned(),
                node_type: NodeType::Folder,
                title: "A".to_owned(),
                url: None,
                index: 0,
            },
            LocalNodeSnapshot {
                client_external_id: "B".to_owned(),
                parent_client_external_id: "A".to_owned(),
                node_type: NodeType::Folder,
                title: "B".to_owned(),
                url: None,
                index: 0,
            },
        ];
        assert!(local_snapshot("bar", &snapshot).is_err());
    }

    #[test]
    fn deleting_a_parent_with_new_remote_child_can_keep_either_side() {
        let remote = tree(&[
            ("parent", None),
            ("new", Some("parent")),
            ("old", Some("parent")),
        ]);
        let input = inputs(
            Tree::new(),
            remote,
            vec![
                base("parent", &folder("parent", None)),
                base("old", &folder("old", Some("parent"))),
            ],
        );
        let draft = build_merge_plan(
            &input,
            SyncDirection::Bidirectional,
            &MergeResolutions::default(),
        );
        assert_eq!(status(&draft), MergePlanStatus::Draft);
        assert_eq!(
            draft
                .items
                .iter()
                .find(|item| item.server_node_id.as_deref() == Some("parent"))
                .unwrap()
                .conflict_kind,
            Some(MergeConflictKind::DeleteParentVsAddChild)
        );
        for selected in [MergeItemDecision::KeepLocal, MergeItemDecision::KeepRemote] {
            let ready = resolve_merge_conflicts(
                &input,
                SyncDirection::Bidirectional,
                &draft,
                &mut MergeResolutions::default(),
                &decision("parent", selected),
            )
            .unwrap();
            assert_eq!(status(&ready), MergePlanStatus::Ready);
            if selected == MergeItemDecision::KeepLocal {
                assert!(ready.server_nodes.is_empty());
                assert_eq!(ready.server_ops.last().unwrap().key, "server:parent");
            } else {
                assert_eq!(ready.local_nodes.len(), 3);
                assert_eq!(ready.local_ops.first().unwrap().key, "server:parent");
                assert!(ready.server_ops.is_empty());
            }
        }
    }

    #[test]
    fn splitting_a_folder_detaches_its_matched_descendants() {
        let local = tree(&[("folder", None), ("child", Some("folder"))]);
        let mut remote = local.clone();
        remote.get_mut("folder").unwrap().title = "Different folder".to_owned();
        let mut input = inputs(local, remote, Vec::new());
        input.matches.get_mut("folder").unwrap().confidence = 0.75;
        let mut decisions = MergeResolutions::default();
        let draft = build_merge_plan(&input, SyncDirection::Bidirectional, &decisions);
        assert_eq!(draft.summary.suggested_count, 1);
        let ready = resolve_merge_conflicts(
            &input,
            SyncDirection::Bidirectional,
            &draft,
            &mut decisions,
            &decision("folder", MergeItemDecision::SplitMatch),
        )
        .unwrap();
        assert_eq!(ready.summary.server_creates, 2);
        assert_eq!(ready.summary.local_creates, 2);
        assert_eq!(
            ready.summary.server_deletes + ready.summary.local_deletes,
            0
        );
        assert_eq!(ready.server_ops[0].key, "local:folder");
        assert_eq!(
            ready.server_ops[1].node.parent.as_deref(),
            Some("local:folder")
        );
        assert_eq!(ready.local_ops[0].key, "server:folder");
        assert_eq!(
            ready.local_ops[1].node.parent.as_deref(),
            Some("server:folder")
        );
    }

    #[test]
    fn inserting_a_sibling_preserves_existing_keys_and_creates_no_movements() {
        let mut remote = tree(&[("first", None), ("last", None)]);
        remote.get_mut("first").unwrap().sort_key = "2".to_owned();
        remote.get_mut("last").unwrap().sort_key = "4".to_owned();
        remote.get_mut("last").unwrap().index = 1;
        let before = remote.iter().map(|(id, node)| base(id, node)).collect();
        let mut local = remote.clone();
        local.get_mut("last").unwrap().index = 2;
        local.insert(
            "second".to_owned(),
            TreeNode {
                index: 1,
                ..folder("second", None)
            },
        );
        let input = inputs(local, remote, before);
        let plan = build_merge_plan(
            &input,
            SyncDirection::Bidirectional,
            &MergeResolutions::default(),
        );
        assert_eq!(plan.summary.local_moves + plan.summary.server_moves, 0);
        assert_eq!(plan.server_ops.len(), 1);
        let key = plan.server_ops[0].node.sort_key.as_str();
        assert!("2" < key && key < "4");
    }

    #[test]
    fn protected_legacy_sort_key_can_block_an_insertion_without_deleting_the_local_node() {
        let mut remote = tree(&[("readonly", None), ("last", None)]);
        let readonly = remote.get_mut("readonly").unwrap();
        readonly.sort_key = "0".to_owned();
        readonly.projection = Projection::Readonly;
        let last = remote.get_mut("last").unwrap();
        last.sort_key = "9".to_owned();
        last.index = 1;
        let mut local = remote.clone();
        local.get_mut("readonly").unwrap().index = 1;
        local.get_mut("last").unwrap().index = 2;
        local.insert("first".to_owned(), folder("first", None));
        let input = inputs(local, remote, Vec::new());
        let mut resolutions = MergeResolutions::default();
        let draft = build_merge_plan(&input, SyncDirection::Bidirectional, &resolutions);
        let conflict = draft
            .items
            .iter()
            .find(|item| item.client_external_id.as_deref() == Some("first"))
            .unwrap();
        assert_eq!(
            conflict.conflict_kind,
            Some(MergeConflictKind::ProjectionViolation)
        );
        let ready = resolve_merge_conflicts(
            &input,
            SyncDirection::Bidirectional,
            &draft,
            &mut resolutions,
            &SyncResolvePlanRequest {
                item_resolutions: vec![MergeItemResolution {
                    item_id: conflict.item_id.clone(),
                    decision: MergeItemDecision::KeepRemote,
                    custom_title: None,
                    custom_url: None,
                    custom_parent_item_id: None,
                }],
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(status(&ready), MergePlanStatus::Ready);
        assert!(ready.local_nodes.contains_key("local:first"));
        assert_eq!(ready.server_nodes["server:readonly"].sort_key, "0");
        assert!(ready.server_ops.is_empty());
        assert!(ready.local_ops.is_empty());
    }

    #[test]
    fn readonly_and_excluded_nodes_cannot_be_written() {
        for projection in [Projection::Readonly, Projection::Exclude] {
            let mut remote = tree(&[("folder", None)]);
            remote.get_mut("folder").unwrap().projection = projection;
            let mut local = remote.clone();
            local.get_mut("folder").unwrap().title = "Edited".to_owned();
            let input = inputs(local, remote, vec![base("folder", &folder("folder", None))]);
            let draft = build_merge_plan(
                &input,
                SyncDirection::Bidirectional,
                &MergeResolutions::default(),
            );
            assert_eq!(
                draft.items[0].conflict_kind,
                Some(MergeConflictKind::ProjectionViolation)
            );
            let ready = resolve_merge_conflicts(
                &input,
                SyncDirection::Bidirectional,
                &draft,
                &mut MergeResolutions::default(),
                &decision("folder", MergeItemDecision::KeepRemote),
            )
            .unwrap();
            assert_eq!(status(&ready), MergePlanStatus::Ready);
            assert!(ready.server_ops.is_empty());
            assert_eq!(
                ready.local_ops.len(),
                usize::from(projection == Projection::Readonly)
            );
        }
    }

    #[test]
    fn local_operations_match_naive_simulation_on_reorders_creates_moves_and_deletes() {
        let mut old = Tree::new();
        let mut target = Tree::new();
        for f in ["f1", "f2"] {
            old.insert(f.to_owned(), folder(f, None));
            target.insert(f.to_owned(), folder(f, None));
        }
        for i in 0..60_u32 {
            let id = format!("n{i:03}");
            let parent = if i % 2 == 0 { Some("f1") } else { Some("f2") };
            old.insert(
                id.clone(),
                TreeNode {
                    index: i / 2,
                    ..folder(&id, parent)
                },
            );
            // Delete every 5th node, move every 3rd node across folders, reverse order within f1.
            if i % 5 != 0 {
                let target_parent = if i % 3 == 0 {
                    Some(if i % 2 == 0 { "f2" } else { "f1" })
                } else {
                    parent
                };
                let target_index = if target_parent == Some("f1") {
                    100 - i
                } else {
                    i * 2
                };
                target.insert(
                    id.clone(),
                    TreeNode {
                        index: target_index,
                        ..folder(&id, target_parent)
                    },
                );
            }
        }
        // Add new nodes interleaved into both folders.
        for i in 0..20_u32 {
            let id = format!("new{i:03}");
            let parent = if i % 2 == 0 { Some("f1") } else { Some("f2") };
            target.insert(
                id.clone(),
                TreeNode {
                    index: i * 3,
                    ..folder(&id, parent)
                },
            );
        }

        let ops = local_operations(&old, &target);

        // Simulate executing the emitted local ops on a plain Vec-backed browser tree.
        let mut sim_children: BTreeMap<Option<String>, Vec<String>> = children(&old)
            .into_iter()
            .map(|(p, ids)| {
                (
                    p.map(str::to_owned),
                    ids.into_iter().map(str::to_owned).collect(),
                )
            })
            .collect();
        let mut sim_parent: HashMap<String, Option<String>> = old
            .iter()
            .map(|(id, node)| (id.clone(), node.parent.clone()))
            .collect();
        for op in &ops {
            match op.kind {
                LocalApplyKind::Create => {
                    let parent = op.node.parent.clone();
                    sim_children
                        .entry(parent.clone())
                        .or_default()
                        .insert(op.node.index as usize, op.key.clone());
                    sim_parent.insert(op.key.clone(), parent);
                }
                LocalApplyKind::Update => {}
                LocalApplyKind::Move => {
                    let old_parent = sim_parent[&op.key].clone();
                    sim_children
                        .entry(old_parent)
                        .or_default()
                        .retain(|id| id != &op.key);
                    let new_parent = op.node.parent.clone();
                    sim_children
                        .entry(new_parent.clone())
                        .or_default()
                        .insert(op.node.index as usize, op.key.clone());
                    sim_parent.insert(op.key.clone(), new_parent);
                }
                LocalApplyKind::Delete => {
                    let old_parent = sim_parent.remove(&op.key).unwrap();
                    sim_children
                        .entry(old_parent)
                        .or_default()
                        .retain(|id| id != &op.key);
                }
            }
        }
        for (parent, expected_ids) in children(&target) {
            let actual = sim_children
                .get(&parent.map(str::to_owned))
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            assert_eq!(
                actual.iter().map(String::as_str).collect::<Vec<_>>(),
                expected_ids,
                "folder {parent:?} order mismatch"
            );
        }
    }
}
