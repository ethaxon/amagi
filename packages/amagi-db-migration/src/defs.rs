use sea_orm_migration::prelude::*;

#[derive(DeriveIden, Clone, Copy)]
pub enum Users {
    Table,
    Id,
    Email,
    DisplayName,
    Status,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum AuthUsers {
    Table,
    Id,
    UserId,
    Status,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum OidcAccountBindings {
    Table,
    Id,
    AuthUserId,
    UserId,
    OidcSource,
    OidcSubject,
    OidcIdentityKey,
    ClaimsSnapshotJson,
    LastSeenAt,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum Spokes {
    Table,
    Id,
    UserId,
    ClientApp,
    InstallationId,
    DisplayAlias,
    BrowserFamily,
    SpokeName,
    SpokeType,
    Platform,
    TrustLevel,
    LastSeenAt,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum SyncPeers {
    Transient,
    BindingGeneration,
    OwnerUserId,
    CustomName,
    LastKnownName,
    Table,
    Id,
    SpokeId,
    LastObservedBrowserFamily,
    LastObservedHostProfileName,
    LocalStoreKey,
    DeclaredBrowser,
    ProfileLabel,
    DeviceLabel,
    Notes,
    LastObservedCapabilitiesJson,
    LastSeenAt,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum Libraries {
    Table,
    Id,
    OwnerUserId,
    Kind,
    Name,
    VisibilityPolicyId,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum BookmarkNodes {
    Table,
    Id,
    LibraryId,
    NodeType,
    ParentId,
    SortKey,
    Title,
    Url,
    UrlNormalized,
    ContentHash,
    IsDeleted,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum BookmarkMeta {
    Table,
    NodeId,
    Description,
    Tags,
    CanonicalUrl,
    PageTitle,
    FaviconAssetId,
    ReadingState,
    Starred,
    ExtraJson,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum LibraryHeads {
    Table,
    LibraryId,
    CurrentRevisionClock,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum NodeRevisions {
    Table,
    RevId,
    LibraryId,
    NodeId,
    ActorType,
    ActorId,
    OpType,
    PayloadJson,
    LogicalClock,
    CreatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum SyncCursors {
    Table,
    PeerId,
    LibraryId,
    LastAppliedClock,
    LastSyncAt,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum PeerNodeMappings {
    Table,
    PeerId,
    ServerNodeId,
    ClientExternalId,
    LastSeenHash,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum SyncConflicts {
    Table,
    Id,
    PeerId,
    LibraryId,
    ConflictType,
    State,
    Summary,
    DetailsJson,
    CreatedAt,
    ResolvedAt,
    ResolvedBy,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum SyncProfiles {
    Table,
    Id,
    UserId,
    Name,
    Mode,
    ScheduleIntervalMinutes,
    DefaultDirection,
    ConflictPolicy,
    Enabled,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum SyncProfileTargets {
    Table,
    Id,
    ProfileId,
    Platform,
    SpokeType,
    SpokeId,
    BrowserFamily,
    PeerId,
    CreatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum SyncProfileRules {
    Table,
    Id,
    ProfileId,
    RuleOrder,
    Action,
    MatcherType,
    MatcherValue,
    OptionsJson,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum VaultUnlockSessions {
    Table,
    Id,
    UserId,
    LibraryId,
    AuthContextJson,
    Acr,
    Amr,
    ExpiresAt,
    CreatedAt,
    RevokedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum AuditEvents {
    BrowserFamilySnapshot,
    ResolvedNameSnapshot,
    Table,
    Id,
    UserId,
    SpokeId,
    PeerId,
    LibraryId,
    EventType,
    PayloadJson,
    CreatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum FaviconAssets {
    Table,
    Id,
    OwnerUserId,
    Sha256,
    ContentType,
    ByteSize,
    Bytes,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum WebauthnCredentials {
    Table,
    Id,
    UserId,
    CredentialId,
    PublicKey,
    PasskeyJson,
    SignCount,
    Transports,
    Aaguid,
    Nickname,
    CreatedAt,
    UpdatedAt,
    RpId,
    Origin,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum VaultTotpCredentials {
    Table,
    Id,
    UserId,
    SecretBytes,
    Digits,
    PeriodSeconds,
    Algorithm,
    LastUsedStep,
    LastUsedAt,
    FailedAttempts,
    LockedUntil,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum VaultRecoveryCodes {
    Table,
    Id,
    UserId,
    CodeSalt,
    CodeHash,
    UsedAt,
    CreatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum SyncPeerBindings {
    Table,
    Id,
    OwnerUserId,
    PeerId,
    LibraryId,
    ProfileId,
    RemoteSubtreeRootId,
    LocalAnchorExternalId,
    LocalAnchorKind,
    LocalAnchorTitle,
    Direction,
    Enabled,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum SyncBindingObservations {
    Table,
    BindingId,
    OwnerUserId,
    BaseClock,
    NodesJson,
    UpdatedAt,
}

#[derive(DeriveIden, Clone, Copy)]
pub enum SyncMergePlans {
    BindingGeneration,
    BrowserFamilySnapshot,
    ResolvedNameSnapshot,
    Table,
    Id,
    OwnerUserId,
    BindingId,
    PeerId,
    LibraryId,
    ProfileId,
    Direction,
    BaseClock,
    RemoteClock,
    Status,
    InputsJson,
    ResolutionsJson,
    PlanJson,
    ApplyResultJson,
    AppliedAt,
    ExpiresAt,
    CreatedAt,
    UpdatedAt,
}
