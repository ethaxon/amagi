use snafu::Snafu;

pub type SyncResult<T> = Result<T, SyncError>;

#[derive(Debug, Snafu)]
pub enum SyncError {
    #[snafu(display("sync database connection is not available"))]
    DatabaseUnavailable,

    #[snafu(display("sync database operation failed during {action}"))]
    DatabaseQuery { action: &'static str },

    #[snafu(display("sync request is invalid: {message}"))]
    InvalidRequest { code: &'static str, message: String },

    #[snafu(display("sync principal is required"))]
    Unauthenticated,

    #[snafu(display("sync peer was not found or is not visible to the current principal"))]
    SyncPeerNotFound,

    #[snafu(display("spoke was not found or is not visible to the current principal"))]
    SpokeNotFound,

    #[snafu(display("sync profile was not found or is not visible to the current principal"))]
    ProfileNotFound,

    #[snafu(display("sync profile is disabled and cannot be used for synchronization"))]
    ProfileDisabled,

    #[snafu(display("sync profile rule was not found or is not visible to the current principal"))]
    RuleNotFound,

    #[snafu(display(
        "sync profile target was not found or is not visible to the current principal"
    ))]
    TargetNotFound,

    #[snafu(display("library was not found or is not visible to the current principal"))]
    LibraryNotFound,

    #[snafu(display("sync conflict was not found or is not visible to the current principal"))]
    ConflictNotFound,

    #[snafu(display("sync conflict has already been resolved"))]
    ConflictAlreadyResolved,

    #[snafu(display("sync apply requires explicit confirmation"))]
    ConfirmationRequired,

    #[snafu(display("each user must retain at least one enabled manual sync profile"))]
    LastEnabledManualProfile,

    #[snafu(display("vault libraries cannot be synchronized"))]
    VaultSyncNotSupported,
    #[snafu(display("sync binding was not found or is not visible to the current principal"))]
    BindingNotFound,

    #[snafu(display("sync merge plan was not found or is not visible to the current principal"))]
    PlanNotFound,

    #[snafu(display("sync merge plan has unresolved conflicts"))]
    PlanHasUnresolvedConflicts,

    #[snafu(display("sync merge plan is stale and must be regenerated"))]
    PlanStale,

    #[snafu(display("sync merge plan is expired and must be regenerated"))]
    PlanExpired,

    #[snafu(display("vault libraries cannot be synchronized"))]
    UnsupportedVaultSync,
}

impl SyncError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::DatabaseUnavailable => "database_unavailable",
            Self::DatabaseQuery { .. } => "database_query_failed",
            Self::InvalidRequest { code, .. } => code,
            Self::Unauthenticated => "unauthenticated",
            Self::SyncPeerNotFound => "peer_not_found",
            Self::SpokeNotFound => "spoke_not_found",
            Self::ProfileNotFound => "profile_not_found",
            Self::ProfileDisabled => "profile_disabled",
            Self::RuleNotFound => "rule_not_found",
            Self::TargetNotFound => "target_not_found",
            Self::LibraryNotFound => "library_not_found",
            Self::ConflictNotFound => "conflict_not_found",
            Self::ConflictAlreadyResolved => "conflict_already_resolved",
            Self::ConfirmationRequired => "confirmation_required",
            Self::LastEnabledManualProfile => "last_enabled_manual_profile",
            Self::VaultSyncNotSupported => "vault_sync_not_supported",
            Self::BindingNotFound => "binding_not_found",
            Self::PlanNotFound => "plan_not_found",
            Self::PlanHasUnresolvedConflicts => "plan_has_unresolved_conflicts",
            Self::PlanStale => "plan_stale",
            Self::PlanExpired => "plan_expired",
            Self::UnsupportedVaultSync => "unsupported_vault_sync",
        }
    }

    pub fn http_status_code(&self) -> u16 {
        match self {
            Self::Unauthenticated => 401,
            Self::SyncPeerNotFound
            | Self::SpokeNotFound
            | Self::ProfileNotFound
            | Self::RuleNotFound
            | Self::TargetNotFound
            | Self::LibraryNotFound
            | Self::ConflictNotFound
            | Self::BindingNotFound
            | Self::PlanNotFound => 404,
            Self::ProfileDisabled => 400,
            Self::LastEnabledManualProfile
            | Self::ConflictAlreadyResolved
            | Self::PlanHasUnresolvedConflicts
            | Self::PlanStale
            | Self::PlanExpired => 409,
            Self::DatabaseUnavailable => 503,
            Self::DatabaseQuery { .. } => 500,
            Self::ConfirmationRequired
            | Self::VaultSyncNotSupported
            | Self::UnsupportedVaultSync
            | Self::InvalidRequest { .. } => 400,
        }
    }
}
