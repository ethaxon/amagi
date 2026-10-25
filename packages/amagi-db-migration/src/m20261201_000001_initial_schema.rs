use sea_orm_migration::{
    prelude::*,
    schema::*,
    sea_query::{
        DynIden, Expr, IndexOrder, IndexType, PostgresQueryBuilder, QueryBuilder,
        extension::postgres::{PgBinOper, PgExpr},
    },
};

use crate::{
    defs::{
        AuditEvents, AuthUsers, BookmarkMeta, BookmarkNodes, FaviconAssets, Libraries,
        LibraryHeads, NodeRevisions, OidcAccountBindings, PeerNodeMappings, Spokes,
        SyncBindingObservations as Base, SyncConflicts, SyncCursors, SyncMergePlans as Plan,
        SyncPeerBindings as Binding, SyncPeers, SyncProfileRules, SyncProfileTargets, SyncProfiles,
        Users, VaultRecoveryCodes, VaultTotpCredentials, VaultUnlockSessions, WebauthnCredentials,
    },
    rls::{
        apply_rls_sql, audit_events_owner_condition, bookmark_meta_owner_condition,
        bookmark_node_owner_condition, library_owner_exists_condition,
        oidc_account_binding_lookup_condition, owner_match_condition, owner_scoped_policy_sql,
        peer_owner_condition, select_policy_sql, sync_profile_owner_condition,
        sync_reconciliation_policies,
    },
    schema::{
        boolean_default_false, boolean_default_true, desc_index, gin_index, index, jsonb,
        jsonb_default_array, jsonb_default_object, pg_identifier, pk_uuid_v7, shared_pk_uuid,
        text_array_default_empty, timestamptz, timestamptz_null, unique_index,
    },
};

macro_rules! fk {
    ($name:expr, $from_table:expr, $from_col:expr, $to_table:expr, $to_col:expr $(,)?) => {
        ForeignKey::create()
            .name($name)
            .from($from_table, $from_col)
            .to($to_table, $to_col)
    };
}

#[derive(DeriveMigrationName)]
pub struct Migration {
    pub(crate) application_password_verifier: Option<String>,
}

#[async_trait::async_trait]
impl MigrationTrait for Migration {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        for table in core_tables() {
            manager.create_table(table).await?;
        }

        for index in core_indexes() {
            manager.create_index(index).await?;
        }

        apply_auto_update_triggers(manager).await?;

        apply_rls(manager).await?;

        if let Some(verifier) = &self.application_password_verifier {
            let db = manager.get_connection();
            // PostgreSQL role membership and object privileges require utility DDL.
            db.execute_unprepared(include_str!("application_roles.sql"))
                .await?;
            // ALTER ROLE requires a literal. Only render the generated SCRAM verifier.
            let literal = PostgresQueryBuilder.value_to_string(&verifier.clone().into());
            db.execute_unprepared(&format!("ALTER ROLE amagi PASSWORD {literal}"))
                .await
                .map_err(|_| {
                    DbErr::Custom("Could not set the application database password".into())
                })?;
        }

        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        for table in vec![
            VaultRecoveryCodes::Table.into_iden(),
            VaultTotpCredentials::Table.into_iden(),
            WebauthnCredentials::Table.into_iden(),
            FaviconAssets::Table.into_iden(),
            AuditEvents::Table.into_iden(),
            VaultUnlockSessions::Table.into_iden(),
            SyncProfileRules::Table.into_iden(),
            SyncProfileTargets::Table.into_iden(),
            Plan::Table.into_iden(),
            Base::Table.into_iden(),
            Binding::Table.into_iden(),
            SyncProfiles::Table.into_iden(),
            SyncConflicts::Table.into_iden(),
            PeerNodeMappings::Table.into_iden(),
            SyncCursors::Table.into_iden(),
            NodeRevisions::Table.into_iden(),
            LibraryHeads::Table.into_iden(),
            BookmarkMeta::Table.into_iden(),
            BookmarkNodes::Table.into_iden(),
            Libraries::Table.into_iden(),
            SyncPeers::Table.into_iden(),
            Spokes::Table.into_iden(),
            OidcAccountBindings::Table.into_iden(),
            AuthUsers::Table.into_iden(),
            Users::Table.into_iden(),
        ] {
            manager
                .drop_table(Table::drop().table(table).to_owned())
                .await?;
        }

        // Dropping each table removes its triggers before we drop the shared function.
        manager
            .get_connection()
            .execute_unprepared("DROP FUNCTION IF EXISTS update_updated_at_column()")
            .await?;
        Ok(())
    }
}

async fn apply_auto_update_triggers(manager: &SchemaManager<'_>) -> Result<(), DbErr> {
    // SeaQuery has no trigger or PL/pgSQL function DDL.
    let db = manager.get_connection();
    db.execute_unprepared(
        "CREATE OR REPLACE FUNCTION update_updated_at_column() RETURNS TRIGGER AS $$ \
         BEGIN NEW.updated_at = current_timestamp; RETURN NEW; END; $$ LANGUAGE plpgsql",
    )
    .await?;
    for table in updated_at_tables() {
        let trigger = pg_identifier(format!("update_{table}_updated_at_column_trigger"));
        let table = pg_identifier(table);
        db.execute_unprepared(&format!(
            "CREATE OR REPLACE TRIGGER {trigger} BEFORE UPDATE ON {table}
             FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()"
        ))
        .await?;
    }
    Ok(())
}

fn updated_at_tables() -> [DynIden; 18] {
    [
        Users::Table.into_iden(),
        AuthUsers::Table.into_iden(),
        OidcAccountBindings::Table.into_iden(),
        Spokes::Table.into_iden(),
        SyncPeers::Table.into_iden(),
        Libraries::Table.into_iden(),
        BookmarkNodes::Table.into_iden(),
        BookmarkMeta::Table.into_iden(),
        LibraryHeads::Table.into_iden(),
        SyncCursors::Table.into_iden(),
        PeerNodeMappings::Table.into_iden(),
        SyncProfiles::Table.into_iden(),
        SyncProfileRules::Table.into_iden(),
        WebauthnCredentials::Table.into_iden(),
        VaultTotpCredentials::Table.into_iden(),
        Binding::Table.into_iden(),
        Base::Table.into_iden(),
        Plan::Table.into_iden(),
    ]
}

fn core_tables() -> Vec<TableCreateStatement> {
    vec![
        users_table(),
        auth_users_table(),
        oidc_account_bindings_table(),
        spokes_table(),
        sync_peers_table(),
        libraries_table(),
        bookmark_nodes_table(),
        bookmark_meta_table(),
        library_heads_table(),
        node_revisions_table(),
        sync_cursors_table(),
        peer_node_mappings_table(),
        sync_conflicts_table(),
        sync_profiles_table(),
        sync_profile_targets_table(),
        sync_profile_rules_table(),
        sync_peer_bindings_table(),
        sync_binding_observations_table(),
        sync_merge_plans_table(),
        vault_unlock_sessions_table(),
        audit_events_table(),
        favicon_assets_table(),
        webauthn_credentials_table(),
        vault_totp_credentials_table(),
        vault_recovery_codes_table(),
    ]
}

fn core_indexes() -> Vec<IndexCreateStatement> {
    let text_or_empty = |col| Func::coalesce([Expr::col(col), Expr::val("")]);
    let meta_text = text_or_empty(BookmarkMeta::Description)
        .concatenate(" ")
        .concatenate(text_or_empty(BookmarkMeta::PageTitle));
    vec![
        fts_index(
            "idx_bookmark_nodes_title_fts",
            BookmarkNodes::Table,
            Func::coalesce([Expr::col(BookmarkNodes::Title), Expr::val("")]).into(),
        ),
        fts_index("idx_bookmark_meta_text_fts", BookmarkMeta::Table, meta_text),
        index("idx_users_email", Users::Table, &[Users::Email]),
        index(
            "idx_oidc_account_bindings_auth_user",
            OidcAccountBindings::Table,
            &[OidcAccountBindings::AuthUserId],
        ),
        index(
            "idx_oidc_account_bindings_user",
            OidcAccountBindings::Table,
            &[OidcAccountBindings::UserId],
        ),
        index(
            "idx_oidc_account_bindings_source_subject",
            OidcAccountBindings::Table,
            &[
                OidcAccountBindings::OidcSource,
                OidcAccountBindings::OidcSubject,
            ],
        ),
        unique_index(
            "idx_oidc_account_bindings_source_identity_key_unique",
            OidcAccountBindings::Table,
            &[
                OidcAccountBindings::OidcSource,
                OidcAccountBindings::OidcIdentityKey,
            ],
        ),
        index(
            "idx_spokes_user_platform",
            Spokes::Table,
            &[Spokes::UserId, Spokes::Platform],
        ),
        index(
            "idx_spokes_user_spoke_type",
            Spokes::Table,
            &[Spokes::UserId, Spokes::SpokeType],
        ),
        index(
            "idx_sync_peers_spoke_family",
            SyncPeers::Table,
            &[SyncPeers::SpokeId, SyncPeers::LastObservedBrowserFamily],
        ),
        unique_index(
            "idx_spoke_registry_owner_app_instance",
            Spokes::Table,
            &[Spokes::UserId, Spokes::ClientApp, Spokes::InstallationId],
        ),
        unique_index(
            "idx_sync_peers_spoke_local_store_unique",
            SyncPeers::Table,
            &[SyncPeers::SpokeId, SyncPeers::LocalStoreKey],
        ),
        index(
            "idx_libraries_owner_kind",
            Libraries::Table,
            &[Libraries::OwnerUserId, Libraries::Kind],
        ),
        index(
            "idx_bookmark_nodes_library_parent_deleted",
            BookmarkNodes::Table,
            &[
                BookmarkNodes::LibraryId,
                BookmarkNodes::ParentId,
                BookmarkNodes::IsDeleted,
            ],
        ),
        index(
            "idx_bookmark_nodes_library_parent_sort_key",
            BookmarkNodes::Table,
            &[
                BookmarkNodes::LibraryId,
                BookmarkNodes::ParentId,
                BookmarkNodes::SortKey,
            ],
        ),
        index(
            "idx_bookmark_nodes_library_url_normalized",
            BookmarkNodes::Table,
            &[BookmarkNodes::LibraryId, BookmarkNodes::UrlNormalized],
        ),
        index(
            "idx_bookmark_nodes_library_type_deleted",
            BookmarkNodes::Table,
            &[
                BookmarkNodes::LibraryId,
                BookmarkNodes::NodeType,
                BookmarkNodes::IsDeleted,
            ],
        ),
        gin_index(
            "idx_bookmark_meta_tags_gin",
            BookmarkMeta::Table,
            &[BookmarkMeta::Tags],
        ),
        index(
            "idx_bookmark_meta_starred",
            BookmarkMeta::Table,
            &[BookmarkMeta::Starred],
        ),
        index(
            "idx_node_revisions_node_clock",
            NodeRevisions::Table,
            &[NodeRevisions::NodeId, NodeRevisions::LogicalClock],
        ),
        index(
            "idx_node_revisions_actor",
            NodeRevisions::Table,
            &[NodeRevisions::ActorType, NodeRevisions::ActorId],
        ),
        unique_index(
            "idx_node_revisions_library_clock_unique",
            NodeRevisions::Table,
            &[NodeRevisions::LibraryId, NodeRevisions::LogicalClock],
        ),
        index(
            "idx_sync_cursors_library",
            SyncCursors::Table,
            &[SyncCursors::LibraryId],
        ),
        unique_index(
            "idx_peer_node_mappings_client_external_unique",
            PeerNodeMappings::Table,
            &[PeerNodeMappings::PeerId, PeerNodeMappings::ClientExternalId],
        ),
        index(
            "idx_peer_node_mappings_server_node",
            PeerNodeMappings::Table,
            &[PeerNodeMappings::ServerNodeId],
        ),
        index(
            "idx_sync_conflicts_browser_state",
            SyncConflicts::Table,
            &[SyncConflicts::PeerId, SyncConflicts::State],
        ),
        index(
            "idx_sync_conflicts_library_state",
            SyncConflicts::Table,
            &[SyncConflicts::LibraryId, SyncConflicts::State],
        ),
        index(
            "idx_sync_profiles_user_enabled_mode",
            SyncProfiles::Table,
            &[
                SyncProfiles::UserId,
                SyncProfiles::Enabled,
                SyncProfiles::Mode,
            ],
        ),
        index(
            "idx_sync_profile_targets_profile",
            SyncProfileTargets::Table,
            &[SyncProfileTargets::ProfileId],
        ),
        index(
            "idx_sync_profile_rules_profile_order",
            SyncProfileRules::Table,
            &[SyncProfileRules::ProfileId, SyncProfileRules::RuleOrder],
        ),
        unique_index(
            "sync_peer_bindings_client_anchor",
            Binding::Table,
            &[Binding::PeerId, Binding::LocalAnchorExternalId],
        ),
        index(
            "sync_peer_bindings_owner_client_library",
            Binding::Table,
            &[Binding::OwnerUserId, Binding::PeerId, Binding::LibraryId],
        ),
        Index::create()
            .name("sync_merge_plans_owner_binding_created")
            .table(Plan::Table)
            .col(Plan::OwnerUserId)
            .col(Plan::BindingId)
            .col((Plan::CreatedAt, IndexOrder::Desc))
            .take(),
        Index::create()
            .name("idx_sync_merge_plans_owner_binding_status_updated")
            .table(Plan::Table)
            .if_not_exists()
            .col(Plan::OwnerUserId)
            .col(Plan::BindingId)
            .col(Plan::Status)
            .col((Plan::UpdatedAt, IndexOrder::Desc))
            .col((Plan::Id, IndexOrder::Desc))
            .take(),
        index(
            "idx_sync_merge_plans_library",
            Plan::Table,
            &[Plan::LibraryId],
        ),
        index(
            "sync_merge_plans_owner_status_expiry",
            Plan::Table,
            &[Plan::OwnerUserId, Plan::Status, Plan::ExpiresAt],
        ),
        desc_index(
            "idx_sync_merge_plans_owner_created_at",
            Plan::Table,
            Plan::OwnerUserId,
            Plan::CreatedAt,
        ),
        index(
            "idx_vault_unlock_sessions_user_library_expires",
            VaultUnlockSessions::Table,
            &[
                VaultUnlockSessions::UserId,
                VaultUnlockSessions::LibraryId,
                VaultUnlockSessions::ExpiresAt,
            ],
        ),
        desc_index(
            "idx_audit_events_user_created_at",
            AuditEvents::Table,
            AuditEvents::UserId,
            AuditEvents::CreatedAt,
        ),
        desc_index(
            "idx_audit_events_library_created_at",
            AuditEvents::Table,
            AuditEvents::LibraryId,
            AuditEvents::CreatedAt,
        ),
        desc_index(
            "idx_audit_events_type_created_at",
            AuditEvents::Table,
            AuditEvents::EventType,
            AuditEvents::CreatedAt,
        ),
        Index::create()
            .name("idx_audit_events_spoke_id")
            .table(AuditEvents::Table)
            .if_not_exists()
            .col(AuditEvents::SpokeId)
            .and_where(Expr::col(AuditEvents::SpokeId).is_not_null())
            .take(),
        Index::create()
            .name("idx_audit_events_peer_id")
            .table(AuditEvents::Table)
            .if_not_exists()
            .col(AuditEvents::PeerId)
            .and_where(Expr::col(AuditEvents::PeerId).is_not_null())
            .take(),
        unique_index(
            "uq_favicon_assets_owner_sha256",
            FaviconAssets::Table,
            &[FaviconAssets::OwnerUserId, FaviconAssets::Sha256],
        ),
        index(
            "idx_webauthn_credentials_user_created_at",
            WebauthnCredentials::Table,
            &[WebauthnCredentials::UserId, WebauthnCredentials::CreatedAt],
        ),
        index(
            "idx_webauthn_credentials_user_rp_id",
            WebauthnCredentials::Table,
            &[WebauthnCredentials::UserId, WebauthnCredentials::RpId],
        ),
        index(
            "idx_vault_recovery_codes_user_used_at",
            VaultRecoveryCodes::Table,
            &[VaultRecoveryCodes::UserId, VaultRecoveryCodes::UsedAt],
        ),
    ]
}

fn users_table() -> TableCreateStatement {
    Table::create()
        .table(Users::Table)
        .if_not_exists()
        .col(pk_uuid_v7(Users::Id))
        .col(text_null(Users::Email))
        .col(text_null(Users::DisplayName))
        .col(text(Users::Status))
        .col(timestamptz(Users::CreatedAt))
        .col(timestamptz(Users::UpdatedAt))
        .to_owned()
}

fn auth_users_table() -> TableCreateStatement {
    Table::create()
        .table(AuthUsers::Table)
        .if_not_exists()
        .col(pk_uuid_v7(AuthUsers::Id))
        .col(uuid(AuthUsers::UserId).unique_key().take())
        .col(text(AuthUsers::Status))
        .col(timestamptz(AuthUsers::CreatedAt))
        .col(timestamptz(AuthUsers::UpdatedAt))
        .foreign_key(fk!(
            "fk_auth_users_user",
            AuthUsers::Table,
            AuthUsers::UserId,
            Users::Table,
            Users::Id,
        ))
        .to_owned()
}

fn oidc_account_bindings_table() -> TableCreateStatement {
    Table::create()
        .table(OidcAccountBindings::Table)
        .if_not_exists()
        .col(pk_uuid_v7(OidcAccountBindings::Id))
        .col(uuid(OidcAccountBindings::AuthUserId))
        .col(uuid(OidcAccountBindings::UserId))
        .col(text(OidcAccountBindings::OidcSource))
        .col(text(OidcAccountBindings::OidcSubject))
        .col(text(OidcAccountBindings::OidcIdentityKey))
        .col(jsonb_default_object(
            OidcAccountBindings::ClaimsSnapshotJson,
        ))
        .col(timestamptz_null(OidcAccountBindings::LastSeenAt))
        .col(timestamptz(OidcAccountBindings::CreatedAt))
        .col(timestamptz(OidcAccountBindings::UpdatedAt))
        .foreign_key(fk!(
            "fk_oidc_account_bindings_auth_user",
            OidcAccountBindings::Table,
            OidcAccountBindings::AuthUserId,
            AuthUsers::Table,
            AuthUsers::Id,
        ))
        .foreign_key(fk!(
            "fk_oidc_account_bindings_user",
            OidcAccountBindings::Table,
            OidcAccountBindings::UserId,
            Users::Table,
            Users::Id,
        ))
        .to_owned()
}

fn spokes_table() -> TableCreateStatement {
    Table::create()
        .table(Spokes::Table)
        .if_not_exists()
        .col(pk_uuid_v7(Spokes::Id))
        .index(Index::create().unique().col(Spokes::UserId).col(Spokes::Id))
        .col(uuid(Spokes::UserId))
        .col(text(Spokes::ClientApp))
        .col(uuid(Spokes::InstallationId))
        .col(text_null(Spokes::DisplayAlias))
        .col(text_null(Spokes::BrowserFamily))
        .col(text(Spokes::SpokeName))
        .col(text(Spokes::SpokeType))
        .col(text(Spokes::Platform))
        .col(text(Spokes::TrustLevel))
        .col(timestamptz_null(Spokes::LastSeenAt))
        .col(timestamptz(Spokes::CreatedAt))
        .col(timestamptz(Spokes::UpdatedAt))
        .foreign_key(fk!(
            "fk_spokes_user",
            Spokes::Table,
            Spokes::UserId,
            Users::Table,
            Users::Id,
        ))
        .to_owned()
}

fn sync_peers_table() -> TableCreateStatement {
    Table::create()
        .table(SyncPeers::Table)
        .if_not_exists()
        .col(pk_uuid_v7(SyncPeers::Id))
        .col(boolean_default_false(SyncPeers::Transient))
        .col(uuid_null(SyncPeers::SpokeId))
        .col(uuid(SyncPeers::OwnerUserId))
        .col(big_integer(SyncPeers::BindingGeneration).default(0))
        .col(text_null(SyncPeers::CustomName))
        .col(text(SyncPeers::LastKnownName))
        .foreign_key(fk!(
            "fk_peers_owner",
            SyncPeers::Table,
            SyncPeers::OwnerUserId,
            Users::Table,
            Users::Id
        ))
        .col(text(SyncPeers::LastObservedBrowserFamily))
        .col(text_null(SyncPeers::LastObservedHostProfileName))
        .col(text_null(SyncPeers::LocalStoreKey))
        .col(text_null(SyncPeers::DeclaredBrowser))
        .col(text_null(SyncPeers::ProfileLabel))
        .col(text_null(SyncPeers::DeviceLabel))
        .col(text_null(SyncPeers::Notes))
        .check((
            "ck_peer_local_reference",
            Expr::col(SyncPeers::SpokeId)
                .is_null()
                .eq(Expr::col(SyncPeers::LocalStoreKey).is_null()),
        ))
        .col(jsonb_default_object(
            SyncPeers::LastObservedCapabilitiesJson,
        ))
        .col(timestamptz_null(SyncPeers::LastSeenAt))
        .col(timestamptz(SyncPeers::CreatedAt))
        .col(timestamptz(SyncPeers::UpdatedAt))
        .foreign_key(
            ForeignKey::create()
                .name("fk_sync_peers_spoke")
                .from(
                    SyncPeers::Table,
                    (SyncPeers::OwnerUserId, SyncPeers::SpokeId),
                )
                .to(Spokes::Table, (Spokes::UserId, Spokes::Id)),
        )
        .to_owned()
}

fn libraries_table() -> TableCreateStatement {
    Table::create()
        .table(Libraries::Table)
        .if_not_exists()
        .col(pk_uuid_v7(Libraries::Id))
        .col(uuid(Libraries::OwnerUserId))
        .col(text(Libraries::Kind))
        .col(text(Libraries::Name))
        .col(uuid_null(Libraries::VisibilityPolicyId))
        .col(timestamptz(Libraries::CreatedAt))
        .col(timestamptz(Libraries::UpdatedAt))
        .check((
            "ck_libraries_kind",
            Expr::col(Libraries::Kind).is_in(["normal", "vault"]),
        ))
        .foreign_key(fk!(
            "fk_libraries_owner_user",
            Libraries::Table,
            Libraries::OwnerUserId,
            Users::Table,
            Users::Id,
        ))
        .to_owned()
}

fn bookmark_nodes_table() -> TableCreateStatement {
    Table::create()
        .table(BookmarkNodes::Table)
        .if_not_exists()
        .col(pk_uuid_v7(BookmarkNodes::Id))
        .col(uuid(BookmarkNodes::LibraryId))
        .col(text(BookmarkNodes::NodeType))
        .col(uuid_null(BookmarkNodes::ParentId))
        .col(text(BookmarkNodes::SortKey))
        .col(text(BookmarkNodes::Title))
        .col(text_null(BookmarkNodes::Url))
        .col(text_null(BookmarkNodes::UrlNormalized))
        .col(text_null(BookmarkNodes::ContentHash))
        .col(boolean_default_false(BookmarkNodes::IsDeleted))
        .col(timestamptz(BookmarkNodes::CreatedAt))
        .col(timestamptz(BookmarkNodes::UpdatedAt))
        .check((
            "ck_bookmark_nodes_node_type",
            Expr::col(BookmarkNodes::NodeType).is_in(["folder", "bookmark", "separator"]),
        ))
        .check((
            "ck_bookmark_nodes_bookmark_url",
            Expr::col(BookmarkNodes::NodeType)
                .ne("bookmark")
                .or(Expr::col(BookmarkNodes::Url).is_not_null()),
        ))
        .foreign_key(fk!(
            "fk_bookmark_nodes_library",
            BookmarkNodes::Table,
            BookmarkNodes::LibraryId,
            Libraries::Table,
            Libraries::Id,
        ))
        .foreign_key(fk!(
            "fk_bookmark_nodes_parent",
            BookmarkNodes::Table,
            BookmarkNodes::ParentId,
            BookmarkNodes::Table,
            BookmarkNodes::Id,
        ))
        .to_owned()
}

fn bookmark_meta_table() -> TableCreateStatement {
    Table::create()
        .table(BookmarkMeta::Table)
        .if_not_exists()
        .col(shared_pk_uuid(BookmarkMeta::NodeId))
        .col(text_null(BookmarkMeta::Description))
        .col(text_array_default_empty(BookmarkMeta::Tags))
        .col(text_null(BookmarkMeta::CanonicalUrl))
        .col(text_null(BookmarkMeta::PageTitle))
        .col(uuid_null(BookmarkMeta::FaviconAssetId))
        .col(text_null(BookmarkMeta::ReadingState))
        .col(boolean_default_false(BookmarkMeta::Starred))
        .col(jsonb_default_object(BookmarkMeta::ExtraJson))
        .col(timestamptz(BookmarkMeta::UpdatedAt))
        .foreign_key(fk!(
            "fk_bookmark_meta_node",
            BookmarkMeta::Table,
            BookmarkMeta::NodeId,
            BookmarkNodes::Table,
            BookmarkNodes::Id,
        ))
        .to_owned()
}

fn library_heads_table() -> TableCreateStatement {
    Table::create()
        .table(LibraryHeads::Table)
        .if_not_exists()
        .col(shared_pk_uuid(LibraryHeads::LibraryId))
        .col(big_integer(LibraryHeads::CurrentRevisionClock))
        .col(timestamptz(LibraryHeads::UpdatedAt))
        .foreign_key(fk!(
            "fk_library_heads_library",
            LibraryHeads::Table,
            LibraryHeads::LibraryId,
            Libraries::Table,
            Libraries::Id,
        ))
        .to_owned()
}

fn node_revisions_table() -> TableCreateStatement {
    Table::create()
        .table(NodeRevisions::Table)
        .if_not_exists()
        .col(pk_uuid_v7(NodeRevisions::RevId))
        .col(uuid(NodeRevisions::LibraryId))
        .col(uuid(NodeRevisions::NodeId))
        .col(text(NodeRevisions::ActorType))
        .col(uuid_null(NodeRevisions::ActorId))
        .col(text(NodeRevisions::OpType))
        .col(jsonb(NodeRevisions::PayloadJson))
        .col(big_integer(NodeRevisions::LogicalClock))
        .col(timestamptz(NodeRevisions::CreatedAt))
        .foreign_key(fk!(
            "fk_node_revisions_library",
            NodeRevisions::Table,
            NodeRevisions::LibraryId,
            Libraries::Table,
            Libraries::Id,
        ))
        .foreign_key(fk!(
            "fk_node_revisions_node",
            NodeRevisions::Table,
            NodeRevisions::NodeId,
            BookmarkNodes::Table,
            BookmarkNodes::Id,
        ))
        .to_owned()
}

fn sync_cursors_table() -> TableCreateStatement {
    Table::create()
        .table(SyncCursors::Table)
        .if_not_exists()
        .col(uuid(SyncCursors::PeerId))
        .col(uuid(SyncCursors::LibraryId))
        .col(big_integer(SyncCursors::LastAppliedClock))
        .col(timestamptz_null(SyncCursors::LastSyncAt))
        .col(timestamptz(SyncCursors::UpdatedAt))
        .primary_key(
            Index::create()
                .name("pk_sync_cursors")
                .col(SyncCursors::PeerId)
                .col(SyncCursors::LibraryId),
        )
        .foreign_key(fk!(
            "fk_sync_cursors_peer",
            SyncCursors::Table,
            SyncCursors::PeerId,
            SyncPeers::Table,
            SyncPeers::Id,
        ))
        .foreign_key(fk!(
            "fk_sync_cursors_library",
            SyncCursors::Table,
            SyncCursors::LibraryId,
            Libraries::Table,
            Libraries::Id,
        ))
        .to_owned()
}

fn peer_node_mappings_table() -> TableCreateStatement {
    Table::create()
        .table(PeerNodeMappings::Table)
        .if_not_exists()
        .col(uuid(PeerNodeMappings::PeerId))
        .col(uuid(PeerNodeMappings::ServerNodeId))
        .col(text(PeerNodeMappings::ClientExternalId))
        .col(text_null(PeerNodeMappings::LastSeenHash))
        .col(timestamptz(PeerNodeMappings::UpdatedAt))
        .primary_key(
            Index::create()
                .name("pk_peer_node_mappings")
                .col(PeerNodeMappings::PeerId)
                .col(PeerNodeMappings::ServerNodeId),
        )
        .foreign_key(fk!(
            "fk_peer_node_mappings_peer",
            PeerNodeMappings::Table,
            PeerNodeMappings::PeerId,
            SyncPeers::Table,
            SyncPeers::Id,
        ))
        .foreign_key(fk!(
            "fk_peer_node_mappings_server_node",
            PeerNodeMappings::Table,
            PeerNodeMappings::ServerNodeId,
            BookmarkNodes::Table,
            BookmarkNodes::Id,
        ))
        .to_owned()
}

fn sync_conflicts_table() -> TableCreateStatement {
    Table::create()
        .table(SyncConflicts::Table)
        .if_not_exists()
        .col(pk_uuid_v7(SyncConflicts::Id))
        .col(uuid(SyncConflicts::PeerId))
        .col(uuid(SyncConflicts::LibraryId))
        .col(text(SyncConflicts::ConflictType))
        .col(text(SyncConflicts::State))
        .col(text(SyncConflicts::Summary))
        .col(jsonb(SyncConflicts::DetailsJson))
        .col(timestamptz(SyncConflicts::CreatedAt))
        .col(timestamptz_null(SyncConflicts::ResolvedAt))
        .col(uuid_null(SyncConflicts::ResolvedBy))
        .foreign_key(fk!(
            "fk_sync_conflicts_peer",
            SyncConflicts::Table,
            SyncConflicts::PeerId,
            SyncPeers::Table,
            SyncPeers::Id,
        ))
        .foreign_key(fk!(
            "fk_sync_conflicts_library",
            SyncConflicts::Table,
            SyncConflicts::LibraryId,
            Libraries::Table,
            Libraries::Id,
        ))
        .foreign_key(fk!(
            "fk_sync_conflicts_resolved_by",
            SyncConflicts::Table,
            SyncConflicts::ResolvedBy,
            Users::Table,
            Users::Id,
        ))
        .to_owned()
}

fn sync_profiles_table() -> TableCreateStatement {
    let interval = Expr::col(SyncProfiles::ScheduleIntervalMinutes);

    Table::create()
        .table(SyncProfiles::Table)
        .if_not_exists()
        .col(pk_uuid_v7(SyncProfiles::Id))
        .col(uuid(SyncProfiles::UserId))
        .col(text(SyncProfiles::Name))
        .col(text(SyncProfiles::Mode))
        .col(text(SyncProfiles::DefaultDirection))
        .col(text(SyncProfiles::ConflictPolicy))
        .col(boolean_default_true(SyncProfiles::Enabled))
        .col(timestamptz(SyncProfiles::CreatedAt))
        .col(timestamptz(SyncProfiles::UpdatedAt))
        .col(
            ColumnDef::new(SyncProfiles::ScheduleIntervalMinutes)
                .integer()
                .check((
                    "ck_sync_profiles_schedule_interval",
                    interval.clone().is_null().or(interval.between(5, 1440)),
                )),
        )
        .check((
            "ck_sync_profiles_mode",
            Expr::col(SyncProfiles::Mode).is_in(["manual", "scheduled", "auto"]),
        ))
        .foreign_key(fk!(
            "fk_sync_profiles_user",
            SyncProfiles::Table,
            SyncProfiles::UserId,
            Users::Table,
            Users::Id,
        ))
        .to_owned()
}

fn sync_profile_targets_table() -> TableCreateStatement {
    Table::create()
        .table(SyncProfileTargets::Table)
        .if_not_exists()
        .col(pk_uuid_v7(SyncProfileTargets::Id))
        .col(uuid(SyncProfileTargets::ProfileId))
        .col(text_null(SyncProfileTargets::Platform))
        .col(text_null(SyncProfileTargets::SpokeType))
        .col(uuid_null(SyncProfileTargets::SpokeId))
        .col(text_null(SyncProfileTargets::BrowserFamily))
        .col(uuid_null(SyncProfileTargets::PeerId))
        .col(timestamptz(SyncProfileTargets::CreatedAt))
        .foreign_key(fk!(
            "fk_sync_profile_targets_profile",
            SyncProfileTargets::Table,
            SyncProfileTargets::ProfileId,
            SyncProfiles::Table,
            SyncProfiles::Id,
        ))
        .foreign_key(fk!(
            "fk_sync_profile_targets_spoke",
            SyncProfileTargets::Table,
            SyncProfileTargets::SpokeId,
            Spokes::Table,
            Spokes::Id,
        ))
        .foreign_key(fk!(
            "fk_sync_profile_targets_peer",
            SyncProfileTargets::Table,
            SyncProfileTargets::PeerId,
            SyncPeers::Table,
            SyncPeers::Id,
        ))
        .to_owned()
}

fn sync_profile_rules_table() -> TableCreateStatement {
    Table::create()
        .table(SyncProfileRules::Table)
        .if_not_exists()
        .col(pk_uuid_v7(SyncProfileRules::Id))
        .col(uuid(SyncProfileRules::ProfileId))
        .col(integer(SyncProfileRules::RuleOrder))
        .col(text(SyncProfileRules::Action))
        .col(text(SyncProfileRules::MatcherType))
        .col(text(SyncProfileRules::MatcherValue))
        .col(jsonb_default_object(SyncProfileRules::OptionsJson))
        .col(timestamptz(SyncProfileRules::CreatedAt))
        .col(timestamptz(SyncProfileRules::UpdatedAt))
        .check((
            "ck_sync_profile_rules_action",
            Expr::col(SyncProfileRules::Action).is_in(["include", "exclude", "readonly"]),
        ))
        .foreign_key(fk!(
            "fk_sync_profile_rules_profile",
            SyncProfileRules::Table,
            SyncProfileRules::ProfileId,
            SyncProfiles::Table,
            SyncProfiles::Id,
        ))
        .to_owned()
}

fn sync_peer_bindings_table() -> TableCreateStatement {
    Table::create()
        .table(Binding::Table)
        .col(pk_uuid_v7(Binding::Id))
        .col(uuid(Binding::OwnerUserId))
        .col(uuid(Binding::PeerId))
        .col(uuid(Binding::LibraryId))
        .col(uuid_null(Binding::ProfileId))
        .col(uuid(Binding::RemoteSubtreeRootId))
        .col(text(Binding::LocalAnchorExternalId))
        .col(text(Binding::LocalAnchorKind))
        .col(text(Binding::LocalAnchorTitle).default(""))
        .col(text(Binding::Direction).default("bidirectional"))
        .col(boolean_default_true(Binding::Enabled))
        .col(timestamptz(Binding::CreatedAt))
        .col(timestamptz(Binding::UpdatedAt))
        .check(Expr::col(Binding::Direction).is_in(["bidirectional", "pull", "push"]))
        .check(
            Expr::col(Binding::LocalAnchorKind)
                .is_in(["toolbar", "other", "mobile", "folder", "root"]),
        )
        .foreign_key(
            fk!(
                "sync_peer_binding_owner_fk",
                Binding::Table,
                Binding::OwnerUserId,
                Users::Table,
                Users::Id
            )
            .on_delete(ForeignKeyAction::Cascade),
        )
        .foreign_key(
            fk!(
                "sync_peer_binding_client_fk",
                Binding::Table,
                Binding::PeerId,
                SyncPeers::Table,
                SyncPeers::Id
            )
            .on_delete(ForeignKeyAction::Cascade),
        )
        .foreign_key(
            fk!(
                "sync_peer_binding_library_fk",
                Binding::Table,
                Binding::LibraryId,
                Libraries::Table,
                Libraries::Id
            )
            .on_delete(ForeignKeyAction::Cascade),
        )
        .foreign_key(
            fk!(
                "sync_peer_binding_profile_fk",
                Binding::Table,
                Binding::ProfileId,
                SyncProfiles::Table,
                SyncProfiles::Id
            )
            .on_delete(ForeignKeyAction::SetNull),
        )
        .foreign_key(
            fk!(
                "sync_peer_binding_root_fk",
                Binding::Table,
                Binding::RemoteSubtreeRootId,
                BookmarkNodes::Table,
                BookmarkNodes::Id
            )
            .on_delete(ForeignKeyAction::Cascade),
        )
        .take()
}

fn sync_binding_observations_table() -> TableCreateStatement {
    Table::create()
        .table(Base::Table)
        .col(shared_pk_uuid(Base::BindingId))
        .col(uuid(Base::OwnerUserId))
        .col(big_integer(Base::BaseClock).default(0))
        .col(jsonb_default_array(Base::NodesJson))
        .col(timestamptz(Base::UpdatedAt))
        .foreign_key(
            fk!(
                "sync_binding_observation_binding_fk",
                Base::Table,
                Base::BindingId,
                Binding::Table,
                Binding::Id
            )
            .on_delete(ForeignKeyAction::Cascade),
        )
        .foreign_key(
            fk!(
                "sync_binding_observation_owner_fk",
                Base::Table,
                Base::OwnerUserId,
                Users::Table,
                Users::Id
            )
            .on_delete(ForeignKeyAction::Cascade),
        )
        .take()
}

fn sync_merge_plans_table() -> TableCreateStatement {
    Table::create()
        .table(Plan::Table)
        .col(pk_uuid_v7(Plan::Id))
        .col(uuid(Plan::OwnerUserId))
        .col(big_integer(Plan::BindingGeneration).default(0))
        .col(uuid(Plan::BindingId))
        .col(text(Plan::BrowserFamilySnapshot))
        .col(text(Plan::ResolvedNameSnapshot))
        .col(uuid(Plan::PeerId))
        .col(uuid(Plan::LibraryId))
        .col(uuid(Plan::ProfileId))
        .col(text(Plan::Direction))
        .col(big_integer(Plan::BaseClock))
        .col(big_integer(Plan::RemoteClock))
        .col(text(Plan::Status))
        .col(jsonb(Plan::InputsJson))
        .col(jsonb_default_object(Plan::ResolutionsJson))
        .col(jsonb(Plan::PlanJson))
        .col(json_binary_null(Plan::ApplyResultJson))
        .col(timestamptz_null(Plan::AppliedAt))
        .col(timestamp_with_time_zone(Plan::ExpiresAt))
        .col(timestamptz(Plan::CreatedAt))
        .col(timestamptz(Plan::UpdatedAt))
        .check(Expr::col(Plan::Direction).is_in(["bidirectional", "pull", "push"]))
        .check(Expr::col(Plan::Status).is_in(["draft", "ready", "applied", "acked", "expired"]))
        .foreign_key(
            fk!(
                "sync_merge_plan_owner_fk",
                Plan::Table,
                Plan::OwnerUserId,
                Users::Table,
                Users::Id
            )
            .on_delete(ForeignKeyAction::Cascade),
        )
        .foreign_key(
            fk!(
                "sync_merge_plan_binding_fk",
                Plan::Table,
                Plan::BindingId,
                Binding::Table,
                Binding::Id
            )
            .on_delete(ForeignKeyAction::Cascade),
        )
        .foreign_key(
            fk!(
                "sync_merge_plan_client_fk",
                Plan::Table,
                Plan::PeerId,
                SyncPeers::Table,
                SyncPeers::Id
            )
            .on_delete(ForeignKeyAction::Cascade),
        )
        .foreign_key(
            fk!(
                "sync_merge_plan_library_fk",
                Plan::Table,
                Plan::LibraryId,
                Libraries::Table,
                Libraries::Id
            )
            .on_delete(ForeignKeyAction::Cascade),
        )
        .foreign_key(
            fk!(
                "sync_merge_plan_profile_fk",
                Plan::Table,
                Plan::ProfileId,
                SyncProfiles::Table,
                SyncProfiles::Id
            )
            .on_delete(ForeignKeyAction::Cascade),
        )
        .take()
}

fn vault_unlock_sessions_table() -> TableCreateStatement {
    Table::create()
        .table(VaultUnlockSessions::Table)
        .if_not_exists()
        .col(pk_uuid_v7(VaultUnlockSessions::Id))
        .col(uuid(VaultUnlockSessions::UserId))
        .col(uuid(VaultUnlockSessions::LibraryId))
        .col(jsonb(VaultUnlockSessions::AuthContextJson))
        .col(text_null(VaultUnlockSessions::Acr))
        .col(text_array_default_empty(VaultUnlockSessions::Amr))
        .col(timestamptz(VaultUnlockSessions::ExpiresAt))
        .col(timestamptz(VaultUnlockSessions::CreatedAt))
        .col(timestamptz_null(VaultUnlockSessions::RevokedAt))
        .foreign_key(fk!(
            "fk_vault_unlock_sessions_user",
            VaultUnlockSessions::Table,
            VaultUnlockSessions::UserId,
            Users::Table,
            Users::Id,
        ))
        .foreign_key(fk!(
            "fk_vault_unlock_sessions_library",
            VaultUnlockSessions::Table,
            VaultUnlockSessions::LibraryId,
            Libraries::Table,
            Libraries::Id,
        ))
        .to_owned()
}

fn audit_events_table() -> TableCreateStatement {
    Table::create()
        .table(AuditEvents::Table)
        .if_not_exists()
        .col(pk_uuid_v7(AuditEvents::Id))
        .col(uuid_null(AuditEvents::UserId))
        .col(uuid_null(AuditEvents::SpokeId))
        .col(text_null(AuditEvents::BrowserFamilySnapshot))
        .col(text_null(AuditEvents::ResolvedNameSnapshot))
        .col(uuid_null(AuditEvents::PeerId))
        .col(uuid_null(AuditEvents::LibraryId))
        .col(text(AuditEvents::EventType))
        .col(jsonb(AuditEvents::PayloadJson))
        .col(timestamptz(AuditEvents::CreatedAt))
        .foreign_key(fk!(
            "fk_audit_events_user",
            AuditEvents::Table,
            AuditEvents::UserId,
            Users::Table,
            Users::Id,
        ))
        .foreign_key(fk!(
            "fk_audit_events_spoke",
            AuditEvents::Table,
            AuditEvents::SpokeId,
            Spokes::Table,
            Spokes::Id,
        ))
        .foreign_key(fk!(
            "fk_audit_events_peer",
            AuditEvents::Table,
            AuditEvents::PeerId,
            SyncPeers::Table,
            SyncPeers::Id,
        ))
        .foreign_key(fk!(
            "fk_audit_events_library",
            AuditEvents::Table,
            AuditEvents::LibraryId,
            Libraries::Table,
            Libraries::Id,
        ))
        .to_owned()
}

fn favicon_assets_table() -> TableCreateStatement {
    use FaviconAssets as A;

    Table::create()
        .table(A::Table)
        .col(pk_uuid_v7(A::Id))
        .col(uuid(A::OwnerUserId))
        .col(text(A::Sha256))
        .col(text(A::ContentType))
        .col(integer(A::ByteSize))
        .col(ColumnDef::new(A::Bytes).binary().not_null())
        .col(timestamptz(A::CreatedAt))
        .col(timestamptz(A::UpdatedAt))
        .check(Expr::col(A::Sha256).binary(PgBinOper::Regex, "^[0-9a-f]{64}$"))
        .check(Expr::col(A::ContentType).is_in([
            "image/png",
            "image/x-icon",
            "image/vnd.microsoft.icon",
            "image/webp",
            "image/gif",
            "image/jpeg",
        ]))
        .check(Expr::col(A::ByteSize).between(1, 262144))
        .check(
            Expr::col(A::ByteSize)
                .eq(Func::cust(Alias::new("octet_length")).arg(Expr::col(A::Bytes))),
        )
        .foreign_key(
            ForeignKey::create()
                .name("fk_favicon_assets_owner")
                .from(A::Table, A::OwnerUserId)
                .to(Users::Table, Users::Id)
                .on_delete(ForeignKeyAction::Cascade),
        )
        .take()
}

fn webauthn_credentials_table() -> TableCreateStatement {
    use WebauthnCredentials as C;

    Table::create()
        .table(C::Table)
        .col(pk_uuid_v7(C::Id))
        .col(uuid(C::UserId))
        .col(
            ColumnDef::new(C::CredentialId)
                .binary()
                .not_null()
                .unique_key(),
        )
        .col(ColumnDef::new(C::PublicKey).binary().not_null())
        .col(json_binary(C::PasskeyJson))
        .col(big_integer(C::SignCount).default(0_i64).take())
        .col(text_array_default_empty(C::Transports))
        .col(uuid_null(C::Aaguid))
        .col(text_null(C::Nickname))
        .col(timestamptz(C::CreatedAt))
        .col(timestamptz(C::UpdatedAt))
        .col(text_null(C::RpId))
        .col(text_null(C::Origin))
        .foreign_key(
            ForeignKey::create()
                .name("fk_webauthn_credentials_user")
                .from(C::Table, C::UserId)
                .to(Users::Table, Users::Id)
                .on_delete(ForeignKeyAction::Cascade),
        )
        .take()
}

fn vault_totp_credentials_table() -> TableCreateStatement {
    use VaultTotpCredentials as T;

    Table::create()
        .table(T::Table)
        .col(pk_uuid_v7(T::Id))
        .col(uuid_uniq(T::UserId))
        .col(ColumnDef::new(T::SecretBytes).binary().not_null())
        .col(small_integer(T::Digits).default(6_i16).take())
        .col(small_integer(T::PeriodSeconds).default(30_i16).take())
        .col(
            ColumnDef::new(T::Algorithm)
                .text()
                .not_null()
                .default("SHA1")
                .check(Expr::col(T::Algorithm).is_in(["SHA1", "SHA256", "SHA512"])),
        )
        .col(big_integer_null(T::LastUsedStep))
        .col(timestamptz_null(T::LastUsedAt))
        .col(integer(T::FailedAttempts).default(0_i32).take())
        .col(timestamptz_null(T::LockedUntil))
        .col(timestamptz(T::CreatedAt))
        .col(timestamptz(T::UpdatedAt))
        .foreign_key(
            ForeignKey::create()
                .name("fk_vault_totp_credentials_user")
                .from(T::Table, T::UserId)
                .to(Users::Table, Users::Id)
                .on_delete(ForeignKeyAction::Cascade),
        )
        .take()
}

fn vault_recovery_codes_table() -> TableCreateStatement {
    use VaultRecoveryCodes as R;

    Table::create()
        .table(R::Table)
        .col(pk_uuid_v7(R::Id))
        .col(uuid(R::UserId))
        .col(ColumnDef::new(R::CodeSalt).binary().not_null())
        .col(ColumnDef::new(R::CodeHash).binary().not_null())
        .col(timestamptz_null(R::UsedAt))
        .col(timestamptz(R::CreatedAt))
        .foreign_key(
            ForeignKey::create()
                .name("fk_vault_recovery_codes_user")
                .from(R::Table, R::UserId)
                .to(Users::Table, Users::Id)
                .on_delete(ForeignKeyAction::Cascade),
        )
        .take()
}

fn fts_index(name: &str, table: impl IntoIden, text: Expr) -> IndexCreateStatement {
    Index::create()
        .name(name)
        .table(table)
        .index_type(IndexType::Custom("gin".into_iden()))
        .col(Expr::from(
            Func::cust("to_tsvector").args([Expr::val("simple"), text]),
        ))
        .take()
}

async fn apply_rls(manager: &SchemaManager<'_>) -> Result<(), DbErr> {
    let mut statements = rls_statements();
    statements.extend(sync_reconciliation_policies());
    apply_rls_sql(manager, statements).await
}

fn rls_statements() -> Vec<String> {
    vec![
        owner_scoped_policy_sql(
            Users::Table,
            "users_owner_isolation",
            owner_match_condition(Users::Table, Users::Id),
        ),
        owner_scoped_policy_sql(
            AuthUsers::Table,
            "auth_users_owner_isolation",
            owner_match_condition(AuthUsers::Table, AuthUsers::UserId),
        ),
        owner_scoped_policy_sql(
            OidcAccountBindings::Table,
            "oidc_account_bindings_owner_isolation",
            owner_match_condition(OidcAccountBindings::Table, OidcAccountBindings::UserId),
        ),
        select_policy_sql(
            OidcAccountBindings::Table,
            "oidc_account_bindings_auth_lookup",
            oidc_account_binding_lookup_condition(),
        ),
        owner_scoped_policy_sql(
            Spokes::Table,
            "spokes_owner_isolation",
            owner_match_condition(Spokes::Table, Spokes::UserId),
        ),
        owner_scoped_policy_sql(
            SyncPeers::Table,
            "sync_peers_owner_isolation",
            owner_match_condition(SyncPeers::Table, SyncPeers::OwnerUserId),
        ),
        owner_scoped_policy_sql(
            Libraries::Table,
            "libraries_owner_isolation",
            owner_match_condition(Libraries::Table, Libraries::OwnerUserId),
        ),
        owner_scoped_policy_sql(
            BookmarkNodes::Table,
            "bookmark_nodes_owner_isolation",
            library_owner_exists_condition(BookmarkNodes::Table, BookmarkNodes::LibraryId),
        ),
        owner_scoped_policy_sql(
            BookmarkMeta::Table,
            "bookmark_meta_owner_isolation",
            bookmark_meta_owner_condition(),
        ),
        owner_scoped_policy_sql(
            LibraryHeads::Table,
            "library_heads_owner_isolation",
            library_owner_exists_condition(LibraryHeads::Table, LibraryHeads::LibraryId),
        ),
        owner_scoped_policy_sql(
            NodeRevisions::Table,
            "node_revisions_owner_isolation",
            library_owner_exists_condition(NodeRevisions::Table, NodeRevisions::LibraryId),
        ),
        owner_scoped_policy_sql(
            SyncCursors::Table,
            "sync_cursors_owner_isolation",
            Condition::all()
                .add(library_owner_exists_condition(
                    SyncCursors::Table,
                    SyncCursors::LibraryId,
                ))
                .add(peer_owner_condition(
                    SyncCursors::Table,
                    SyncCursors::PeerId,
                )),
        ),
        owner_scoped_policy_sql(
            PeerNodeMappings::Table,
            "peer_node_mappings_owner_isolation",
            Condition::all()
                .add(bookmark_node_owner_condition(
                    PeerNodeMappings::Table,
                    PeerNodeMappings::ServerNodeId,
                ))
                .add(peer_owner_condition(
                    PeerNodeMappings::Table,
                    PeerNodeMappings::PeerId,
                )),
        ),
        owner_scoped_policy_sql(
            SyncConflicts::Table,
            "sync_conflicts_owner_isolation",
            Condition::all()
                .add(library_owner_exists_condition(
                    SyncConflicts::Table,
                    SyncConflicts::LibraryId,
                ))
                .add(peer_owner_condition(
                    SyncConflicts::Table,
                    SyncConflicts::PeerId,
                )),
        ),
        owner_scoped_policy_sql(
            SyncProfiles::Table,
            "sync_profiles_owner_isolation",
            owner_match_condition(SyncProfiles::Table, SyncProfiles::UserId),
        ),
        owner_scoped_policy_sql(
            SyncProfileTargets::Table,
            "sync_profile_targets_owner_isolation",
            sync_profile_owner_condition(SyncProfileTargets::Table, SyncProfileTargets::ProfileId),
        ),
        owner_scoped_policy_sql(
            SyncProfileRules::Table,
            "sync_profile_rules_owner_isolation",
            sync_profile_owner_condition(SyncProfileRules::Table, SyncProfileRules::ProfileId),
        ),
        owner_scoped_policy_sql(
            VaultUnlockSessions::Table,
            "vault_unlock_sessions_owner_isolation",
            Condition::all()
                .add(owner_match_condition(
                    VaultUnlockSessions::Table,
                    VaultUnlockSessions::UserId,
                ))
                .add(library_owner_exists_condition(
                    VaultUnlockSessions::Table,
                    VaultUnlockSessions::LibraryId,
                )),
        ),
        owner_scoped_policy_sql(
            AuditEvents::Table,
            "audit_events_owner_isolation",
            audit_events_owner_condition(),
        ),
        owner_scoped_policy_sql(
            FaviconAssets::Table,
            "favicon_assets_owner_isolation",
            owner_match_condition(FaviconAssets::Table, FaviconAssets::OwnerUserId),
        ),
        owner_scoped_policy_sql(
            WebauthnCredentials::Table,
            "webauthn_credentials_owner_isolation",
            owner_match_condition(WebauthnCredentials::Table, WebauthnCredentials::UserId),
        ),
        owner_scoped_policy_sql(
            VaultTotpCredentials::Table,
            "vault_totp_credentials_owner_isolation",
            owner_match_condition(VaultTotpCredentials::Table, VaultTotpCredentials::UserId),
        ),
        owner_scoped_policy_sql(
            VaultRecoveryCodes::Table,
            "vault_recovery_codes_owner_isolation",
            owner_match_condition(VaultRecoveryCodes::Table, VaultRecoveryCodes::UserId),
        ),
    ]
}
