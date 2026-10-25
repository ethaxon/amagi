pub(super) const V1: &str = "/api/v1";

pub(super) const ASSETS_ASSET_ID: &str = "/assets/{assetId}";
pub(super) const AUDIT_EVENTS: &str = "/audit-events";
pub(super) const AUTH_RESOURCE_GRANTS: &str = "/auth/resource-grants";
pub(super) const OIDC_CALLBACK: &str = "/auth/token-set/oidc/source/{source}/callback";
pub(super) const OIDC_CONFIG: &str = "/auth/token-set/oidc/source/{source}/config";
pub(super) const OIDC_METADATA_REDEEM: &str =
    "/auth/token-set/oidc/source/{source}/metadata/redeem";
pub(super) const OIDC_REFRESH: &str = "/auth/token-set/oidc/source/{source}/refresh";
pub(super) const OIDC_START: &str = "/auth/token-set/oidc/source/{source}/start";
pub(super) const OIDC_USER_INFO: &str = "/auth/token-set/oidc/source/{source}/user-info";
pub(super) const AUTH_TOTP: &str = "/auth/totp";
pub(super) const AUTH_TOTP_RECOVERY_CODES_REGENERATE: &str = "/auth/totp/recovery-codes/regenerate";
pub(super) const AUTH_TOTP_SETUP_FINISH: &str = "/auth/totp/setup/finish";
pub(super) const AUTH_TOTP_SETUP_START: &str = "/auth/totp/setup/start";
pub(super) const AUTH_TOTP_STATUS: &str = "/auth/totp/status";
pub(super) const AUTH_TOTP_STEP_UP: &str = "/auth/totp/step-up";
pub(super) const AUTH_WEBAUTHN_CREDENTIALS: &str = "/auth/webauthn/credentials";
pub(super) const AUTH_WEBAUTHN_CREDENTIALS_CREDENTIAL_ID: &str =
    "/auth/webauthn/credentials/{credentialId}";
pub(super) const AUTH_WEBAUTHN_REGISTER_FINISH: &str = "/auth/webauthn/register/finish";
pub(super) const AUTH_WEBAUTHN_REGISTER_START: &str = "/auth/webauthn/register/start";
pub(super) const AUTH_WEBAUTHN_STEP_UP_FINISH: &str = "/auth/webauthn/step-up/finish";
pub(super) const AUTH_WEBAUTHN_STEP_UP_START: &str = "/auth/webauthn/step-up/start";
pub(super) const SYNC_PEER: &str = "/sync-peers/{peerId}";
pub(super) const SYNC_PEERS: &str = "/sync-peers";
pub(super) const CLIENT_META: &str = "/client/meta";
pub(super) const CONFLICTS: &str = "/conflicts";
pub(super) const CONFLICTS_CONFLICT_ID_RESOLVE: &str = "/conflicts/{conflictId}/resolve";
pub(super) const SPOKES: &str = "/spokes";
pub(super) const LIBRARIES: &str = "/libraries";
pub(super) const LIBRARIES_LIBRARY_ID: &str = "/libraries/{libraryId}";
pub(super) const LIBRARIES_LIBRARY_ID_DUPLICATES: &str = "/libraries/{libraryId}/duplicates";
pub(super) const LIBRARIES_LIBRARY_ID_DUPLICATES_MERGE: &str =
    "/libraries/{libraryId}/duplicates/merge";
pub(super) const LIBRARIES_LIBRARY_ID_NODES: &str = "/libraries/{libraryId}/nodes";
pub(super) const LIBRARIES_LIBRARY_ID_NODES_BATCH_CREATE: &str =
    "/libraries/{libraryId}/nodes/batch-create";
pub(super) const LIBRARIES_LIBRARY_ID_REVISIONS: &str = "/libraries/{libraryId}/revisions";
pub(super) const LIBRARIES_LIBRARY_ID_TREE: &str = "/libraries/{libraryId}/tree";
pub(super) const ME: &str = "/me";
pub(super) const NODES_BATCH: &str = "/nodes/batch";
pub(super) const NODES_LOOKUP: &str = "/nodes/lookup";
pub(super) const NODES_NODE_ID: &str = "/nodes/{nodeId}";
pub(super) const NODES_NODE_ID_DELETE: &str = "/nodes/{nodeId}/delete";
pub(super) const NODES_NODE_ID_ENRICH: &str = "/nodes/{nodeId}/enrich";
pub(super) const NODES_NODE_ID_META: &str = "/nodes/{nodeId}/meta";
pub(super) const NODES_NODE_ID_MOVE: &str = "/nodes/{nodeId}/move";
pub(super) const NODES_NODE_ID_RESTORE: &str = "/nodes/{nodeId}/restore";
pub(super) const SEARCH: &str = "/search";
pub(super) const SYNC_PREVIEWS: &str = "/sync-previews";
pub(super) const SYNC_PROFILES: &str = "/sync-profiles";
pub(super) const SYNC_PROFILES_PROFILE_ID: &str = "/sync-profiles/{profileId}";
pub(super) const SYNC_PROFILES_PROFILE_ID_RULES: &str = "/sync-profiles/{profileId}/rules";
pub(super) const SYNC_PROFILES_PROFILE_ID_RULES_RULE_ID: &str =
    "/sync-profiles/{profileId}/rules/{ruleId}";
pub(super) const SYNC_PROFILES_PROFILE_ID_SIMULATE: &str = "/sync-profiles/{profileId}/simulate";
pub(super) const SYNC_PROFILES_PROFILE_ID_TARGETS: &str = "/sync-profiles/{profileId}/targets";
pub(super) const SYNC_PROFILES_PROFILE_ID_TARGETS_TARGET_ID: &str =
    "/sync-profiles/{profileId}/targets/{targetId}";
pub(super) const SYNC_BINDINGS: &str = "/sync/bindings";
pub(super) const SYNC_BINDINGS_BINDING_ID: &str = "/sync/bindings/{bindingId}";
pub(super) const SYNC_PEERS_REGISTER: &str = "/sync/peers/register";
pub(super) const SYNC_MAPPINGS_REBUILD: &str = "/sync/mappings/rebuild";
pub(super) const SYNC_PLANS_PLAN_ID: &str = "/sync/plans/{planId}";
pub(super) const SYNC_PLAN_PEER_TREE: &str = "/sync/plans/{planId}/peer-tree";
pub(super) const SYNC_PLANS_PLAN_ID_ACK: &str = "/sync/plans/{planId}/ack";
pub(super) const SYNC_PLANS_PLAN_ID_APPLY: &str = "/sync/plans/{planId}/apply";
pub(super) const SYNC_PLANS_PLAN_ID_RESOLVE: &str = "/sync/plans/{planId}/resolve";
pub(super) const SYNC_PREVIEW_SUMMARY: &str = "/sync/preview/summary";
pub(super) const SYNC_PREVIEW: &str = "/sync/preview";
pub(super) const SYNC_SESSION_START: &str = "/sync/session/start";
pub(super) const VAULT_CONFIG: &str = "/vault/config";
pub(super) const VAULT_LIBRARIES: &str = "/vault/libraries";
pub(super) const VAULT_LIBRARIES_LIBRARY_ID_LOCK: &str = "/vault/libraries/{libraryId}/lock";
pub(super) const VAULT_LIBRARIES_LIBRARY_ID_UNLOCK_FINISH: &str =
    "/vault/libraries/{libraryId}/unlock/finish";
pub(super) const VAULT_LIBRARIES_LIBRARY_ID_UNLOCK_START: &str =
    "/vault/libraries/{libraryId}/unlock/start";
pub(super) const VAULT_LIBRARIES_LIBRARY_ID_UNLOCK_TOTP: &str =
    "/vault/libraries/{libraryId}/unlock/totp";

pub const BOOKMARK_DECODE: &str = "/bookmark-formats/decode";

pub(super) fn oidc_source_path(route: &str, source: &str) -> String {
    format!("{V1}{}", route.replace("{source}", source))
}
