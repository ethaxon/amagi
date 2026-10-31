use amagi_bookmarks::NodeType;
use rovo::schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{CursorSummaryView, PeerNodeMappingView};

macro_rules! wire_enum {
    ($name:ident { $($variant:ident => $value:literal),+ $(,)? }) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
        pub enum $name {
            $(#[serde(rename = $value)] $variant),+
        }
    };
}

wire_enum!(SyncDirection {
    Bidirectional => "bidirectional", Pull => "pull", Push => "push",
});
wire_enum!(MergePlanStatus {
    Draft => "draft", Ready => "ready", Applied => "applied", Acked => "acked", Expired => "expired",
});
wire_enum!(MergeItemTier {
    AutoResolved => "auto_resolved", Suggested => "suggested", HardConflict => "hard_conflict",
});
wire_enum!(MergeItemAction {
    Unchanged => "unchanged", MatchOnly => "match_only", PushCreate => "push_create",
    PushUpdate => "push_update", PushMove => "push_move", PushDelete => "push_delete",
    PullCreate => "pull_create", PullUpdate => "pull_update", PullMove => "pull_move",
    PullDelete => "pull_delete", Conflict => "conflict", SplitKeepBoth => "split_keep_both",
});
wire_enum!(MergeConflictKind {
    ConcurrentUpdate => "concurrent_update", MoveMoveConflict => "move_move_conflict",
    ObservedAbsence => "observed_absence", DeleteVsUpdate => "delete_vs_update", DeleteVsMove => "delete_vs_move",
    DeleteParentVsAddChild => "delete_parent_vs_add_child", MoveCycle => "move_cycle",
    ProjectionViolation => "projection_violation",
    PeerWriteRestricted => "peer_write_restricted",
});
wire_enum!(MergeItemDecision {
    AcceptMatch => "accept_match", SplitMatch => "split_match", KeepLocal => "keep_local",
    KeepRemote => "keep_remote", KeepBoth => "keep_both", CustomEdit => "custom_edit",
});
wire_enum!(WrapperRootDecision {
    ReanchorToInnerRoot => "reanchor_to_inner_root", SyncWrapperToCloud => "sync_wrapper_to_cloud",
    FlattenWrapperLocally => "flatten_wrapper_locally",
});
wire_enum!(WrapperRootResolution {
    Pending => "pending", ReanchorToInnerRoot => "reanchor_to_inner_root",
    SyncWrapperToCloud => "sync_wrapper_to_cloud", FlattenWrapperLocally => "flatten_wrapper_locally",
});
wire_enum!(MergeBulkActionKind {
    AcceptAllSuggested => "accept_all_suggested",
    ResolveConflictsKeepLocal => "resolve_conflicts_keep_local",
    ResolveConflictsKeepRemote => "resolve_conflicts_keep_remote",
    ResolveConflictsKeepBoth => "resolve_conflicts_keep_both",
    ResolveTitleConflictsKeepRemote => "resolve_title_conflicts_keep_remote",
    ResolveTitleConflictsKeepLocal => "resolve_title_conflicts_keep_local",
});
wire_enum!(LocalApplyKind {
    Create => "create", Update => "update", Move => "move", Delete => "delete",
});

impl SyncDirection {
    pub(crate) fn pushes(self) -> bool {
        self != Self::Pull
    }

    pub(crate) fn pulls(self) -> bool {
        self != Self::Push
    }
}

impl From<WrapperRootDecision> for WrapperRootResolution {
    fn from(decision: WrapperRootDecision) -> Self {
        match decision {
            WrapperRootDecision::ReanchorToInnerRoot => Self::ReanchorToInnerRoot,
            WrapperRootDecision::SyncWrapperToCloud => Self::SyncWrapperToCloud,
            WrapperRootDecision::FlattenWrapperLocally => Self::FlattenWrapperLocally,
        }
    }
}

impl LocalApplyKind {
    pub(crate) fn phase(self) -> u8 {
        match self {
            Self::Create => 1,
            Self::Update => 2,
            Self::Move => 3,
            Self::Delete => 4,
        }
    }
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncBindingsQuery {
    pub peer_id: String,
    pub library_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PutSyncBindingRequest {
    pub peer_id: String,
    pub library_id: String,
    pub profile_id: Option<String>,
    pub remote_subtree_root_id: Option<String>,
    pub local_anchor_external_id: String,
    pub local_anchor_title: String,
    pub direction: Option<SyncDirection>,
    pub enabled: Option<bool>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncPeerBindingView {
    pub id: String,
    pub peer_id: String,
    pub library_id: String,
    pub profile_id: Option<String>,
    pub remote_subtree_root_id: String,
    pub local_anchor_external_id: String,
    pub local_anchor_title: String,
    pub direction: SyncDirection,
    pub enabled: bool,
    pub base_clock: i64,
    pub last_synced_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncBindingsResponse {
    pub bindings: Vec<SyncPeerBindingView>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct DeleteSyncBindingResponse {
    pub deleted: bool,
    pub id: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(default, rename_all = "camelCase")]
pub struct TreeSelection {
    #[serde(skip_serializing_if = "std::collections::BTreeSet::is_empty")]
    pub fixed_node_ids: std::collections::BTreeSet<String>,
    #[serde(skip_serializing_if = "std::collections::BTreeSet::is_empty")]
    pub locked_parent_ids: std::collections::BTreeSet<String>,
    pub exclude_node_types: Vec<NodeType>,
    pub exclude_paths: Vec<String>,
    pub exclude_titles: Vec<String>,
    pub replace_destination: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ActingSpoke {
    pub installation_id: uuid::Uuid,
    pub client_app: String,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PreviewScope {
    pub peer_id: uuid::Uuid,
    pub remote_subtree_root_id: uuid::Uuid,
}

/// Client-owned output settings. Only TreeSelection governs the merge.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PeerWritePolicy {
    pub target: String,
    pub preferences: std::collections::BTreeMap<String, bool>,
    pub folder_roles: std::collections::BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncPreviewRequest {
    pub write_policy: Option<PeerWritePolicy>,
    pub expected_scope: Option<PreviewScope>,
    /// Input ids distinguish nodes only within this observation.
    #[serde(default)]
    pub observation_scoped_ids: bool,
    pub actor: Option<ActingSpoke>,
    #[serde(default)]
    pub selection: TreeSelection,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub create_metadata: std::collections::BTreeMap<String, amagi_bookmarks::UpdateNodeMetaRequest>,
    pub local_snapshot_complete: bool,
    pub binding_id: String,
    pub profile_id: Option<String>,
    pub direction_override: Option<SyncDirection>,
    pub local_anchor_external_id: String,
    pub local_nodes: Vec<LocalNodeSnapshot>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LocalNodeSnapshot {
    pub client_external_id: String,
    pub parent_client_external_id: String,
    pub node_type: NodeType,
    pub title: String,
    pub url: Option<String>,
    pub index: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PreviewCounts {
    pub planned_changes: usize,
    pub open_conflicts: usize,
    pub plan_id: Option<String>,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, rename_all = "camelCase")]
pub struct PreviewSummaryQuery {
    /// Retain a ready plan for explicit application, including an initial alignment.
    pub prepare_if_ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncMergePlanResponse {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub write_policy: Option<PeerWritePolicy>,
    pub plan_id: String,
    pub binding_id: String,
    pub library_id: String,
    pub profile_id: String,
    pub direction: SyncDirection,
    pub status: MergePlanStatus,
    pub base_clock: i64,
    pub remote_clock: i64,
    pub is_initial_reconcile: bool,
    pub expires_at: String,
    pub summary: MergePlanSummary,
    pub wrapper_root_suggestion: Option<WrapperRootSuggestion>,
    pub items: Vec<MergePlanItem>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MergePlanSummary {
    #[serde(default)]
    pub excluded_node_count: usize,
    pub auto_resolved_count: usize,
    pub suggested_count: usize,
    pub hard_conflict_count: usize,
    pub resolved_conflict_count: usize,
    pub server_creates: usize,
    pub server_updates: usize,
    pub server_moves: usize,
    pub server_deletes: usize,
    pub local_creates: usize,
    pub local_updates: usize,
    pub local_moves: usize,
    pub local_deletes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WrapperRootSuggestion {
    pub suggestion_id: String,
    pub wrapper_external_id: String,
    pub wrapper_title: String,
    pub inner_external_id: String,
    pub covered_node_count: usize,
    pub coverage_ratio: f32,
    pub resolution: WrapperRootResolution,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MergePlanItem {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub peer_children_locked: bool,
    pub item_id: String,
    pub tier: MergeItemTier,
    pub action: MergeItemAction,
    pub conflict_kind: Option<MergeConflictKind>,
    pub node_type: NodeType,
    pub server_node_id: Option<String>,
    pub client_external_id: Option<String>,
    pub merged_parent_item_id: Option<String>,
    pub merged_title: String,
    pub merged_url: Option<String>,
    pub confidence: f32,
    pub match_reason: Option<String>,
    pub evidence: Vec<String>,
    pub base_state: Option<MergeItemState>,
    pub local_state: Option<MergeItemState>,
    pub remote_state: Option<MergeItemState>,
    pub resolution: Option<MergeItemDecision>,
    pub allowed_resolutions: Vec<MergeItemDecision>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MergeItemState {
    pub title: String,
    pub url: Option<String>,
    pub parent_path: String,
}

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncResolvePlanRequest {
    #[serde(default)]
    pub clear_resolutions: bool,
    #[serde(default)]
    pub reset_item_ids: Vec<String>,
    #[serde(default)]
    pub item_resolutions: Vec<MergeItemResolution>,
    pub wrapper_decision: Option<WrapperRootDecision>,
    pub bulk_action: Option<MergeBulkAction>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MergeItemResolution {
    pub item_id: String,
    pub decision: MergeItemDecision,
    pub custom_title: Option<String>,
    pub custom_url: Option<String>,
    pub custom_parent_item_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MergeBulkAction {
    pub kind: MergeBulkActionKind,
    pub conflict_kind_filter: Option<MergeConflictKind>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncApplyRequest {
    #[serde(default)]
    pub confirm: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncApplyResponse {
    pub applied: bool,
    pub plan_id: String,
    pub binding_id: String,
    pub new_clock: i64,
    pub updated_local_anchor_external_id: Option<String>,
    pub server_created_mappings: Vec<PeerNodeMappingView>,
    pub reconciled_mappings: Vec<PeerNodeMappingView>,
    pub local_apply_ops: Vec<LocalApplyOp>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LocalApplyOp {
    pub op_id: String,
    pub kind: LocalApplyKind,
    pub phase: u8,
    pub server_node_id: String,
    pub client_external_id: Option<String>,
    pub parent_server_node_id: Option<String>,
    pub parent_client_external_id: Option<String>,
    pub node_type: NodeType,
    pub title: String,
    pub url: Option<String>,
    pub target_index: u32,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncAckPlanRequest {
    pub applied_clock: i64,
    pub local_created_mappings: Vec<LocalCreatedMapping>,
    pub final_local_nodes: Vec<LocalNodeSnapshot>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LocalCreatedMapping {
    pub server_node_id: String,
    pub client_external_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncAckPlanResponse {
    pub acked: bool,
    pub base_clock: i64,
    pub cursor: CursorSummaryView,
}

/// The peer-side projection of a committed plan for adapters that write a complete tree.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PeerTreeOutput {
    pub anchor_id: String,
    pub nodes: Vec<LocalNodeSnapshot>,
    pub created_mappings: Vec<LocalCreatedMapping>,
    pub applied_clock: i64,
}
