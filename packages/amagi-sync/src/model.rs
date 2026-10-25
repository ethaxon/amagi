use rovo::schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

fn empty_json_object() -> Value {
    Value::Object(Default::default())
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterPeerRequest {
    pub spoke: SpokeRegistrationRequest,
    pub peer: SyncPeerRegistrationRequest,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpokeRegistrationRequest {
    pub installation_id: Uuid,
    pub spoke_id: Option<String>,
    pub spoke_name: String,
    pub spoke_type: String,
    pub platform: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPeerRegistrationRequest {
    pub existing_peer_id: Option<Uuid>,
    pub browser_family: String,
    pub host_profile_name: Option<String>,
    pub local_store_key: String,
    pub capabilities: Value,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PeerMetadata {
    pub declared_browser: Option<String>,
    pub profile_label: Option<String>,
    pub device_label: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreatePeerRequest {
    #[serde(default)]
    pub transient: bool,
    pub name: String,
    #[serde(default)]
    pub metadata: PeerMetadata,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct RegisterPeerResponse {
    pub spoke: SpokeView,
    pub peer: SyncPeerView,
    pub default_profile: SyncProfileView,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSessionStartRequest {
    pub peer_id: String,
    pub preferred_profile_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncSessionStartResponse {
    pub peer: SyncPeerView,
    pub selected_profile: SyncProfileView,
    pub libraries: Vec<SyncLibraryView>,
    pub server_time: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSyncProfileRequest {
    pub name: String,
    pub mode: String,
    #[schemars(range(min = 5, max = 1440))]
    pub schedule_interval_minutes: Option<i32>,
    pub default_direction: String,
    pub conflict_policy: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSyncProfileRequest {
    pub name: Option<String>,
    pub enabled: Option<bool>,
    pub mode: Option<String>,
    #[schemars(range(min = 5, max = 1440))]
    pub schedule_interval_minutes: Option<i32>,
    pub default_direction: Option<String>,
    pub conflict_policy: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct DeleteSyncProfileResponse {
    pub deleted: bool,
    pub id: Uuid,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSyncProfileTargetRequest {
    pub platform: Option<String>,
    pub spoke_type: Option<String>,
    pub spoke_id: Option<String>,
    pub browser_family: Option<String>,
    pub peer_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSyncProfileRuleRequest {
    pub rule_order: i32,
    pub action: String,
    pub matcher_type: String,
    pub matcher_value: String,
    #[serde(default = "empty_json_object")]
    pub options: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSyncProfileRuleRequest {
    pub rule_order: Option<i32>,
    pub action: Option<String>,
    pub matcher_type: Option<String>,
    pub matcher_value: Option<String>,
    pub options: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SpokeView {
    pub client_app: String,
    pub id: String,
    pub spoke_name: String,
    pub spoke_type: String,
    pub platform: String,
    pub trust_level: String,
    pub last_seen_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncPeerView {
    pub id: String,
    pub spoke_id: Option<String>,
    pub browser_family: String,
    pub host_profile_name: Option<String>,
    pub local_store_key: Option<String>,
    pub metadata: PeerMetadata,
    pub capabilities: Value,
    pub last_seen_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncProfileRuleView {
    pub id: String,
    pub rule_order: i32,
    pub action: String,
    pub matcher_type: String,
    pub matcher_value: String,
    pub options: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncProfileTargetView {
    pub id: String,
    pub platform: Option<String>,
    pub spoke_type: Option<String>,
    pub spoke_id: Option<String>,
    pub browser_family: Option<String>,
    pub peer_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncProfileView {
    pub id: String,
    pub name: String,
    pub mode: String,
    pub schedule_interval_minutes: Option<i32>,
    pub default_direction: String,
    pub conflict_policy: String,
    pub enabled: bool,
    pub rules: Vec<SyncProfileRuleView>,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncProfileDetailView {
    pub id: String,
    pub name: String,
    pub mode: String,
    pub schedule_interval_minutes: Option<i32>,
    pub default_direction: String,
    pub conflict_policy: String,
    pub enabled: bool,
    pub rules: Vec<SyncProfileRuleView>,
    pub targets: Vec<SyncProfileTargetView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SimulateSyncProfileRequest {
    #[schemars(with = "Uuid")]
    pub library_id: String,
    #[schemars(with = "Option<Uuid>")]
    pub peer_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SimulateSyncProfileResponse {
    pub profile_id: Uuid,
    pub profile_name: String,
    pub default_direction: String,
    pub library_id: Uuid,
    pub library_name: String,
    pub library_kind: String,
    pub library_projection: String,
    pub vault_excluded: bool,
    pub target_match: Option<SimulateSyncProfileTargetMatch>,
    pub summary: SimulateSyncProfileSummary,
    pub nodes: Vec<SimulateSyncProfileNode>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SimulateSyncProfileTargetMatch {
    pub peer_id: Uuid,
    pub matched: bool,
    pub score: u16,
    pub is_selected_profile: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SimulateSyncProfileSummary {
    pub total_nodes: usize,
    pub included_count: usize,
    pub readonly_count: usize,
    pub excluded_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SimulateSyncProfileNode {
    pub node_id: Uuid,
    pub parent_id: Option<Uuid>,
    pub node_type: String,
    pub title: String,
    pub url: Option<String>,
    pub path: Vec<String>,
    pub tags: Vec<String>,
    pub projection: crate::policy::Projection,
    pub matched_rule_id: Option<Uuid>,
    pub matched_by: ProjectionMatcher,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ProjectionMatcher {
    Default,
    VaultExcluded,
    LibraryKind,
    FolderId,
    FolderPath,
    Tag,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CursorSummaryView {
    pub peer_id: String,
    pub library_id: String,
    pub last_applied_clock: i64,
    pub last_sync_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncLibraryView {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub projection: String,
    pub current_revision_clock: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewSummaryView {
    pub server_to_local: usize,
    pub local_to_server_accepted: usize,
    pub conflicts: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerNodeMappingView {
    pub peer_id: String,
    pub server_node_id: String,
    pub client_external_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct RebuildMappingsRequest {
    #[schemars(with = "uuid::Uuid")]
    pub peer_id: String,
    #[schemars(with = "uuid::Uuid")]
    pub library_id: String,
    #[schemars(with = "Option<uuid::Uuid>")]
    pub profile_id: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
    pub local_nodes: Vec<LocalNodeSnapshotInput>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LocalNodeSnapshotInput {
    pub client_external_id: String,
    pub parent_client_external_id: Option<String>,
    #[schemars(with = "amagi_bookmarks::NodeType")]
    pub node_type: String,
    pub title: String,
    pub url: Option<String>,
    pub folder_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct RebuildMappingsSummaryView {
    pub preserved_mappings: usize,
    pub created_mappings: usize,
    pub pruned_mappings: usize,
    pub unmatched_server_nodes: usize,
    pub unmatched_local_nodes: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct RebuildMappingsResponse {
    pub peer_id: String,
    pub library_id: String,
    pub profile_id: String,
    pub current_clock: i64,
    pub dry_run: bool,
    pub summary: RebuildMappingsSummaryView,
    pub mappings: Vec<PeerNodeMappingView>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncPreviewHistoryQuery {
    pub binding_id: Option<Uuid>,
    #[schemars(with = "Option<uuid::Uuid>")]
    pub library_id: Option<String>,
    #[schemars(with = "Option<uuid::Uuid>")]
    pub peer_id: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncPreviewHistoryItemView {
    pub id: String,
    pub peer_id: String,
    pub browser_family: String,
    pub resolved_name_snapshot: String,
    pub library_id: String,
    pub library_name: String,
    pub base_clock: i64,
    pub to_clock: i64,
    pub status: String,
    pub summary: PreviewSummaryView,
    pub expires_at: String,
    pub created_at: String,
    pub applied_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct AuditEventQuery {
    pub event_type: Option<String>,
    #[schemars(with = "Option<uuid::Uuid>")]
    pub library_id: Option<String>,
    #[schemars(with = "Option<uuid::Uuid>")]
    pub peer_id: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct AuditEventView {
    pub id: String,
    pub event_type: String,
    pub user_id: String,
    pub spoke_id: Option<String>,
    pub resolved_name_snapshot: Option<String>,
    pub peer_id: Option<String>,
    pub browser_family: Option<String>,
    pub library_id: Option<String>,
    pub library_name: Option<String>,
    pub payload: serde_json::Value,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SpokeDetailView {
    #[serde(flatten)]
    pub spoke: SpokeView,
    pub created_at: String,
    pub sync_peers: Vec<SyncPeerDetailView>,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncPeerDetailView {
    pub display_name: String,
    pub display_alias: Option<String>,
    #[serde(flatten)]
    pub peer: SyncPeerView,
    pub matched_profiles: Vec<MatchedSyncProfileView>,
    pub cursors: Vec<LibraryCursorDetailView>,
    pub open_conflict_count: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncPeerWithSpokeView {
    #[serde(flatten)]
    pub detail: SyncPeerDetailView,
    pub spoke_name: Option<String>,
    pub spoke_type: String,
    pub platform: String,
    pub trust_level: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MatchedSyncProfileView {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub is_selected_default: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LibraryCursorDetailView {
    #[serde(flatten)]
    pub cursor: CursorSummaryView,
    pub library_name: String,
    pub library_head_clock: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncConflictQuery {
    #[schemars(with = "Option<ConflictStateFilter>")]
    pub state: Option<String>,
    #[schemars(with = "Option<uuid::Uuid>")]
    pub library_id: Option<String>,
    #[schemars(with = "Option<uuid::Uuid>")]
    pub peer_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ConflictStateFilter {
    Open,
    Resolved,
    All,
}

impl ConflictStateFilter {
    pub(crate) fn parse(state: Option<&str>) -> crate::SyncResult<Self> {
        match state.unwrap_or("open") {
            "open" => Ok(Self::Open),
            "resolved" => Ok(Self::Resolved),
            "all" => Ok(Self::All),
            _ => Err(crate::SyncError::InvalidRequest {
                code: "invalid_conflict_state",
                message: "state must be open, resolved, or all".to_owned(),
            }),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ConflictResolution {
    KeepServer,
    KeepLocal,
    DuplicateBoth,
    SkipOrExclude,
    MarkResolved,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ResolveSyncConflictRequest {
    pub resolution: ConflictResolution,
    pub note: Option<String>,
    #[serde(default)]
    pub execute: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncConflictView {
    pub id: String,
    pub peer_id: String,
    pub browser_family: String,
    pub peer_name: String,
    pub library_id: String,
    pub library_name: String,
    pub conflict_type: String,
    pub state: String,
    pub summary: String,
    pub details: Value,
    pub created_at: String,
    pub resolved_at: Option<String>,
    pub resolved_by: Option<String>,
    pub resolution: Option<ConflictResolution>,
    pub resolution_note: Option<String>,
    #[schemars(with = "Option<std::collections::BTreeMap<String, Value>>")]
    pub executed_action: Option<Value>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum UpdatePeerRequest {
    Rename {
        name: Option<String>,
    },
    Detach,
    Rebind {
        spoke_id: Uuid,
        local_store_key: String,
    },
    SetMetadata {
        name: Option<String>,
        metadata: PeerMetadata,
    },
}
