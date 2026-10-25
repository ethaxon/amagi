use std::collections::HashMap;

use amagi_bookmarks::LibraryKind;

use amagi_db::entities::{
    audit_events, bookmark_meta, bookmark_nodes, libraries, library_heads, peer_node_mappings,
    spokes, sync_conflicts, sync_cursors, sync_merge_plans, sync_peers, sync_profile_rules,
    sync_profile_targets, sync_profiles, users,
};
use chrono::Utc;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, DatabaseTransaction, EntityTrait, FromQueryResult,
    IntoActiveModel, JoinType, PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, QueryTrait,
    Select, Set,
    sea_query::{
        Expr, LockType, NullOrdering, OnConflict, Order, SelectStatement,
        extension::postgres::PgExpr,
    },
};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{
    SyncError, SyncResult,
    model::{
        ConflictResolution, ConflictStateFilter, CreateSyncProfileRequest,
        CreateSyncProfileRuleRequest, CreateSyncProfileTargetRequest, CursorSummaryView,
        RebuildMappingsResponse, SpokeRegistrationRequest, SpokeView, SyncLibraryView,
        SyncPeerRegistrationRequest, SyncPeerView, SyncProfileDetailView, SyncProfileRuleView,
        SyncProfileTargetView, SyncProfileView, UpdateSyncProfileRequest,
        UpdateSyncProfileRuleRequest,
    },
    policy::{NodeProjection, ProfileTargets, Projection, ProjectionRules},
};

const DEFAULT_PROFILE_NAME: &str = "Default Manual Sync";

#[derive(FromQueryResult)]
pub(crate) struct NormalLibrary {
    pub(crate) id: Uuid,
    pub(crate) name: String,
    owner_user_id: Uuid,
}

impl NormalLibrary {
    pub(crate) fn owner_user_id(&self) -> Uuid {
        self.owner_user_id
    }
}

fn owned_normal_libraries(owner: Uuid) -> Select<libraries::Entity> {
    libraries::Entity::find()
        .filter(libraries::Column::OwnerUserId.eq(owner))
        .filter(libraries::Column::Kind.eq(LibraryKind::Normal.as_str()))
}

fn normal_library_rows(owner: Uuid) -> Select<libraries::Entity> {
    owned_normal_libraries(owner).select_only().columns([
        libraries::Column::Id,
        libraries::Column::Name,
        libraries::Column::OwnerUserId,
    ])
}

#[derive(FromQueryResult)]
pub(crate) struct RebuildMappingRow {
    pub library_id: Uuid,
    pub server_node_id: Uuid,
    pub client_external_id: String,
}

#[derive(FromQueryResult)]
pub(crate) struct PreviewHistoryRow {
    pub id: Uuid,
    pub peer_id: Uuid,
    pub browser_family: String,
    pub resolved_name_snapshot: String,
    pub library_id: Uuid,
    pub library_name: String,
    pub base_clock: i64,
    pub remote_clock: i64,
    pub status: String,
    pub summary_json: Value,
    pub expires_at: chrono::DateTime<chrono::FixedOffset>,
    pub created_at: chrono::DateTime<chrono::FixedOffset>,
    pub applied_at: Option<chrono::DateTime<chrono::FixedOffset>>,
}

pub struct SyncRepository;

impl SyncRepository {
    pub async fn update_spoke_environment(
        txn: &DatabaseTransaction,
        spoke_id: Uuid,
        request: &SpokeRegistrationRequest,
    ) -> SyncResult<spokes::Model> {
        spokes::ActiveModel {
            id: Set(spoke_id),
            spoke_name: Set(request.spoke_name.trim().to_owned()),
            spoke_type: Set(request.spoke_type.trim().to_owned()),
            platform: Set(request.platform.trim().to_owned()),
            ..Default::default()
        }
        .update(txn)
        .await
        .map_err(|_| SyncError::DatabaseQuery {
            action: "update spoke environment",
        })
    }

    pub async fn upsert_peer(
        txn: &DatabaseTransaction,
        spoke: &spokes::Model,
        request: &SyncPeerRegistrationRequest,
    ) -> SyncResult<sync_peers::Model> {
        let now = now();
        let existing = sync_peers::Entity::find()
            .filter(sync_peers::Column::SpokeId.eq(spoke.id))
            .filter(sync_peers::Column::LocalStoreKey.eq(&request.local_store_key))
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load sync peer for register",
            })?;

        let existing = if let Some(id) = request.existing_peer_id {
            let selected = Self::find_peer_for_owner(txn, spoke.user_id, id).await?;
            if selected.transient
                || existing.as_ref().is_some_and(|bound| bound.id != id)
                || (selected.spoke_id.is_some() && existing.is_none())
            {
                return Err(SyncError::InvalidRequest {
                    code: "peer_binding_invalid",
                    message: "Peer or local store is already bound".into(),
                });
            }
            Some(selected)
        } else {
            existing
        };
        match existing {
            Some(peer) => {
                let binding_generation = peer.binding_generation;
                let attaching = peer.spoke_id.is_none();
                let mut active = peer.into_active_model();
                if attaching {
                    active.spoke_id = Set(Some(spoke.id));
                    active.local_store_key = Set(Some(request.local_store_key.clone()));
                    active.binding_generation = Set(binding_generation + 1);
                }
                active.last_observed_browser_family = Set(request.browser_family.trim().to_owned());
                active.last_observed_host_profile_name = Set(request
                    .host_profile_name
                    .as_deref()
                    .map(str::trim)
                    .map(ToOwned::to_owned));
                active.last_observed_capabilities_json = Set(request.capabilities.clone());
                active.last_seen_at = Set(Some(now));
                active
                    .update(txn)
                    .await
                    .map_err(|_| SyncError::DatabaseQuery {
                        action: "update sync peer for register",
                    })
            }
            None => sync_peers::ActiveModel {
                id: Set(Uuid::now_v7()),
                spoke_id: Set(Some(spoke.id)),
                owner_user_id: Set(spoke.user_id),
                last_known_name: Set(spoke.display_name().to_owned()),
                last_observed_browser_family: Set(request.browser_family.trim().to_owned()),
                last_observed_host_profile_name: Set(request
                    .host_profile_name
                    .as_deref()
                    .map(str::trim)
                    .map(ToOwned::to_owned)),
                local_store_key: Set(Some(request.local_store_key.clone())),
                last_observed_capabilities_json: Set(request.capabilities.clone()),
                last_seen_at: Set(Some(now)),
                ..Default::default()
            }
            .insert(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "insert sync peer for register",
            }),
        }
    }

    pub async fn find_peer_for_owner(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        peer_id: Uuid,
    ) -> SyncResult<sync_peers::Model> {
        owned_sync_peers(owner_user_id)
            .filter(sync_peers::Column::Id.eq(peer_id))
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load sync peer",
            })?
            .ok_or(SyncError::SyncPeerNotFound)
    }

    pub async fn find_spoke_for_owner(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        spoke_id: Uuid,
    ) -> SyncResult<spokes::Model> {
        spokes::Entity::find_by_id(spoke_id)
            .filter(spokes::Column::UserId.eq(owner_user_id))
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load sync target spoke",
            })?
            .ok_or(SyncError::SpokeNotFound)
    }

    pub async fn lock_peer(txn: &DatabaseTransaction, peer_id: Uuid) -> SyncResult<()> {
        sync_peers::Entity::find_by_id(peer_id)
            .lock_exclusive()
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "lock sync peer for mapping changes",
            })?
            .ok_or(SyncError::SyncPeerNotFound)?;
        Ok(())
    }

    pub async fn find_library_for_owner(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        library_id: Uuid,
    ) -> SyncResult<libraries::Model> {
        libraries::Entity::find_by_id(library_id)
            .filter(libraries::Column::OwnerUserId.eq(owner_user_id))
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load sync library",
            })?
            .ok_or(SyncError::LibraryNotFound)
    }

    pub async fn lock_library_for_owner(
        txn: &DatabaseTransaction,
        owner: Uuid,
        library_id: Uuid,
        lock: LockType,
    ) -> SyncResult<libraries::Model> {
        libraries::Entity::find_by_id(library_id)
            .filter(libraries::Column::OwnerUserId.eq(owner))
            .lock(lock)
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "lock sync library",
            })?
            .ok_or(SyncError::LibraryNotFound)
    }

    pub async fn list_libraries_for_owner(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> SyncResult<Vec<NormalLibrary>> {
        normal_library_rows(owner_user_id)
            .order_by_asc(libraries::Column::CreatedAt)
            .into_model::<NormalLibrary>()
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "list sync libraries",
            })
    }

    pub async fn library_head_clock(
        txn: &DatabaseTransaction,
        library_id: Uuid,
    ) -> SyncResult<i64> {
        library_heads::Entity::find_by_id(library_id)
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load library head clock",
            })?
            .map(|head| head.current_revision_clock)
            .ok_or(SyncError::LibraryNotFound)
    }

    pub async fn library_head_clocks(
        txn: &DatabaseTransaction,
        library_ids: &[Uuid],
    ) -> SyncResult<HashMap<Uuid, i64>> {
        if library_ids.is_empty() {
            return Ok(HashMap::new());
        }
        library_heads::Entity::find()
            .filter(library_heads::Column::LibraryId.is_in(library_ids.iter().copied()))
            .select_only()
            .columns([
                library_heads::Column::LibraryId,
                library_heads::Column::CurrentRevisionClock,
            ])
            .into_tuple::<(Uuid, i64)>()
            .all(txn)
            .await
            .map(|rows| rows.into_iter().collect())
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load library head clocks",
            })
    }

    pub async fn find_library_root_id(
        txn: &DatabaseTransaction,
        library_id: Uuid,
    ) -> SyncResult<Uuid> {
        bookmark_nodes::Entity::find()
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .filter(bookmark_nodes::Column::ParentId.is_null())
            .filter(bookmark_nodes::Column::NodeType.eq("folder"))
            .filter(bookmark_nodes::Column::IsDeleted.eq(false))
            .order_by_asc(bookmark_nodes::Column::Id)
            .select_only()
            .column(bookmark_nodes::Column::Id)
            .into_tuple::<Uuid>()
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load library root folder id",
            })?
            .ok_or(SyncError::LibraryNotFound)
    }

    pub async fn lock_library_head_clock(
        txn: &DatabaseTransaction,
        library_id: Uuid,
    ) -> SyncResult<i64> {
        library_heads::Entity::find_by_id(library_id)
            .lock_shared()
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "lock library head for mapping rebuild",
            })?
            .map(|head| head.current_revision_clock)
            .ok_or(SyncError::LibraryNotFound)
    }

    pub async fn ensure_default_profile(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> SyncResult<sync_profiles::Model> {
        Self::lock_profile_owner(txn, owner_user_id).await?;
        if let Some(profile) = sync_profiles::Entity::find()
            .filter(sync_profiles::Column::UserId.eq(owner_user_id))
            .filter(sync_profiles::Column::Mode.eq("manual"))
            .filter(sync_profiles::Column::Enabled.eq(true))
            .order_by_asc(sync_profiles::Column::CreatedAt)
            .order_by_asc(sync_profiles::Column::Id)
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load default sync profile",
            })?
        {
            Self::ensure_default_profile_rules(txn, profile.id).await?;
            return Ok(profile);
        }

        let profile = sync_profiles::ActiveModel {
            id: Set(Uuid::now_v7()),
            user_id: Set(owner_user_id),
            name: Set(DEFAULT_PROFILE_NAME.to_owned()),
            mode: Set("manual".to_owned()),
            default_direction: Set("bidirectional".to_owned()),
            conflict_policy: Set("manual".to_owned()),
            enabled: Set(true),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| SyncError::DatabaseQuery {
            action: "insert default sync profile",
        })?;

        Self::ensure_default_profile_rules(txn, profile.id).await?;

        Ok(profile)
    }

    async fn ensure_default_profile_rules(
        txn: &DatabaseTransaction,
        profile_id: Uuid,
    ) -> SyncResult<()> {
        if sync_profile_rules::Entity::find()
            .filter(sync_profile_rules::Column::ProfileId.eq(profile_id))
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load default sync profile rules",
            })?
            .is_some()
        {
            return Ok(());
        }

        for (rule_order, action, matcher_value) in
            [(1, "include", "normal"), (2, "exclude", "vault")]
        {
            sync_profile_rules::ActiveModel {
                id: Set(Uuid::now_v7()),
                profile_id: Set(profile_id),
                rule_order: Set(rule_order),
                action: Set(action.to_owned()),
                matcher_type: Set("library_kind".to_owned()),
                matcher_value: Set(matcher_value.to_owned()),
                options_json: Set(json!({})),
                ..Default::default()
            }
            .insert(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "insert default sync profile rule",
            })?;
        }

        Ok(())
    }

    pub async fn list_profiles_for_owner(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> SyncResult<Vec<sync_profiles::Model>> {
        sync_profiles::Entity::find()
            .filter(sync_profiles::Column::UserId.eq(owner_user_id))
            .order_by_asc(sync_profiles::Column::CreatedAt)
            .order_by_asc(sync_profiles::Column::Id)
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "list sync profiles",
            })
    }

    pub async fn list_enabled_profiles_for_owner(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> SyncResult<Vec<sync_profiles::Model>> {
        sync_profiles::Entity::find()
            .filter(sync_profiles::Column::UserId.eq(owner_user_id))
            .filter(sync_profiles::Column::Enabled.eq(true))
            .filter(sync_profiles::Column::Mode.is_in(["manual", "scheduled"]))
            .order_by_asc(sync_profiles::Column::CreatedAt)
            .order_by_asc(sync_profiles::Column::Id)
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "list enabled sync profiles",
            })
    }

    pub async fn find_profile_for_owner(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        profile_id: Uuid,
    ) -> SyncResult<sync_profiles::Model> {
        sync_profiles::Entity::find_by_id(profile_id)
            .filter(sync_profiles::Column::UserId.eq(owner_user_id))
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load sync profile",
            })?
            .ok_or(SyncError::ProfileNotFound)
    }

    pub async fn find_enabled_profile_for_owner(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        profile_id: Uuid,
    ) -> SyncResult<sync_profiles::Model> {
        let profile = Self::find_profile_for_owner(txn, owner_user_id, profile_id).await?;
        if !profile.enabled || !matches!(profile.mode.as_str(), "manual" | "scheduled") {
            return Err(SyncError::ProfileDisabled);
        }
        Ok(profile)
    }

    pub async fn list_profile_rules(
        txn: &DatabaseTransaction,
        profile_id: Uuid,
    ) -> SyncResult<Vec<sync_profile_rules::Model>> {
        sync_profile_rules::Entity::find()
            .filter(sync_profile_rules::Column::ProfileId.eq(profile_id))
            .order_by_asc(sync_profile_rules::Column::RuleOrder)
            .order_by_asc(sync_profile_rules::Column::CreatedAt)
            .order_by_asc(sync_profile_rules::Column::Id)
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "list sync profile rules",
            })
    }

    pub async fn list_profile_rules_for_profiles(
        txn: &DatabaseTransaction,
        profile_ids: &[Uuid],
    ) -> SyncResult<HashMap<Uuid, Vec<sync_profile_rules::Model>>> {
        if profile_ids.is_empty() {
            return Ok(HashMap::new());
        }
        let rules = sync_profile_rules::Entity::find()
            .filter(sync_profile_rules::Column::ProfileId.is_in(profile_ids.iter().copied()))
            .order_by_asc(sync_profile_rules::Column::RuleOrder)
            .order_by_asc(sync_profile_rules::Column::CreatedAt)
            .order_by_asc(sync_profile_rules::Column::Id)
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "list sync profile rules",
            })?;
        let mut by_profile = HashMap::<Uuid, Vec<sync_profile_rules::Model>>::new();
        for rule in rules {
            by_profile.entry(rule.profile_id).or_default().push(rule);
        }
        Ok(by_profile)
    }

    pub async fn list_profile_targets(
        txn: &DatabaseTransaction,
        profile_id: Uuid,
    ) -> SyncResult<Vec<sync_profile_targets::Model>> {
        sync_profile_targets::Entity::find()
            .filter(sync_profile_targets::Column::ProfileId.eq(profile_id))
            .order_by_asc(sync_profile_targets::Column::CreatedAt)
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "list sync profile targets",
            })
    }

    pub async fn list_profile_targets_for_profiles(
        txn: &DatabaseTransaction,
        profile_ids: &[Uuid],
    ) -> SyncResult<ProfileTargets> {
        if profile_ids.is_empty() {
            return Ok(ProfileTargets::new());
        }
        let targets = sync_profile_targets::Entity::find()
            .filter(sync_profile_targets::Column::ProfileId.is_in(profile_ids.iter().copied()))
            .order_by_asc(sync_profile_targets::Column::CreatedAt)
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "list sync profile targets",
            })?;
        let mut by_profile = ProfileTargets::new();
        for target in targets {
            by_profile
                .entry(target.profile_id)
                .or_default()
                .push(target);
        }
        Ok(by_profile)
    }

    pub async fn profile_targets_for_owner(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> SyncResult<ProfileTargets> {
        let profile_ids = sync_profiles::Entity::find()
            .filter(sync_profiles::Column::UserId.eq(owner_user_id))
            .filter(sync_profiles::Column::Enabled.eq(true))
            .select_only()
            .column(sync_profiles::Column::Id)
            .into_query();
        let targets = sync_profile_targets::Entity::find()
            .filter(sync_profile_targets::Column::ProfileId.in_subquery(profile_ids))
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load enabled sync profile targets",
            })?;
        let mut by_profile = ProfileTargets::new();
        for target in targets {
            by_profile
                .entry(target.profile_id)
                .or_default()
                .push(target);
        }
        Ok(by_profile)
    }

    pub async fn projection_nodes(
        txn: &DatabaseTransaction,
        library: &libraries::Model,
        profile_id: Uuid,
    ) -> SyncResult<(Vec<bookmark_nodes::Model>, NodeProjection)> {
        let rules = Self::list_profile_rules(txn, profile_id).await?;
        let (nodes, tags) = Self::load_projection_tree(txn, library, false).await?;
        let projection = ProjectionRules::new(&rules).nodes(&library.kind, &nodes, &tags);
        Ok((nodes, projection))
    }

    pub async fn load_projection_tree(
        txn: &DatabaseTransaction,
        library: &libraries::Model,
        live_only: bool,
    ) -> SyncResult<(Vec<bookmark_nodes::Model>, HashMap<Uuid, Vec<String>>)> {
        if library.kind == LibraryKind::Vault.as_str() {
            return Err(SyncError::VaultSyncNotSupported);
        }
        let mut tree_query =
            bookmark_nodes::Entity::find().filter(bookmark_nodes::Column::LibraryId.eq(library.id));
        if live_only {
            tree_query = tree_query
                .filter(bookmark_nodes::Column::IsDeleted.eq(false))
                .order_by_asc(bookmark_nodes::Column::SortKey)
                .order_by_asc(bookmark_nodes::Column::Id);
        }
        let nodes = tree_query
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load nodes for sync projection",
            })?;
        let mut tags = HashMap::new();
        if !nodes.is_empty() {
            let node_ids: Vec<Uuid> = nodes.iter().map(|node| node.id).collect();
            for chunk in node_ids.chunks(4096) {
                let rows = bookmark_meta::Entity::find()
                    .filter(bookmark_meta::Column::NodeId.is_in(chunk.iter().copied()))
                    .select_only()
                    .columns([bookmark_meta::Column::NodeId, bookmark_meta::Column::Tags])
                    .into_tuple::<(Uuid, Vec<String>)>()
                    .all(txn)
                    .await
                    .map_err(|_| SyncError::DatabaseQuery {
                        action: "load tags for sync projection",
                    })?;
                tags.extend(rows);
            }
        }
        Ok((nodes, tags))
    }

    pub async fn count_enabled_manual_profiles(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> SyncResult<u64> {
        sync_profiles::Entity::find()
            .filter(sync_profiles::Column::UserId.eq(owner_user_id))
            .filter(sync_profiles::Column::Mode.eq("manual"))
            .filter(sync_profiles::Column::Enabled.eq(true))
            .count(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "count enabled manual sync profiles",
            })
    }

    pub async fn create_profile(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        request: &CreateSyncProfileRequest,
        schedule_interval_minutes: Option<i32>,
    ) -> SyncResult<sync_profiles::Model> {
        sync_profiles::ActiveModel {
            id: Set(Uuid::now_v7()),
            user_id: Set(owner_user_id),
            name: Set(request.name.trim().to_owned()),
            mode: Set(request.mode.trim().to_owned()),
            schedule_interval_minutes: Set(schedule_interval_minutes),
            default_direction: Set(request.default_direction.trim().to_owned()),
            conflict_policy: Set(request.conflict_policy.trim().to_owned()),
            enabled: Set(true),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| SyncError::DatabaseQuery {
            action: "insert sync profile",
        })
    }

    pub async fn update_profile(
        txn: &DatabaseTransaction,
        profile: sync_profiles::Model,
        request: &UpdateSyncProfileRequest,
        schedule_interval_minutes: Option<i32>,
    ) -> SyncResult<sync_profiles::Model> {
        let interval_changed = profile.schedule_interval_minutes != schedule_interval_minutes;
        let mut active = profile.into_active_model();
        if let Some(name) = &request.name {
            active.name = Set(name.trim().to_owned());
        }
        if let Some(enabled) = request.enabled {
            active.enabled = Set(enabled);
        }
        if let Some(mode) = &request.mode {
            active.mode = Set(mode.trim().to_owned());
        }
        if interval_changed {
            active.schedule_interval_minutes = Set(schedule_interval_minutes);
        }
        if let Some(default_direction) = &request.default_direction {
            active.default_direction = Set(default_direction.trim().to_owned());
        }
        if let Some(conflict_policy) = &request.conflict_policy {
            active.conflict_policy = Set(conflict_policy.trim().to_owned());
        }
        active
            .update(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "update sync profile",
            })
    }

    pub async fn lock_profile_owner(txn: &DatabaseTransaction, owner: Uuid) -> SyncResult<()> {
        users::Entity::find_by_id(owner)
            .lock(LockType::NoKeyUpdate)
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "lock sync profile owner",
            })?;
        Ok(())
    }

    pub async fn delete_profile(
        txn: &DatabaseTransaction,
        owner: Uuid,
        profile_id: Uuid,
    ) -> SyncResult<()> {
        Self::lock_profile_owner(txn, owner).await?;
        let profile = sync_profiles::Entity::find_by_id(profile_id)
            .filter(sync_profiles::Column::UserId.eq(owner))
            .lock_exclusive()
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "lock sync profile for deletion",
            })?
            .ok_or(SyncError::ProfileNotFound)?;
        if profile.enabled
            && profile.mode == "manual"
            && Self::count_enabled_manual_profiles(txn, owner).await? <= 1
        {
            return Err(SyncError::LastEnabledManualProfile);
        }

        sync_profile_rules::Entity::delete_many()
            .filter(sync_profile_rules::Column::ProfileId.eq(profile_id))
            .exec(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "delete sync profile rules",
            })?;
        sync_profile_targets::Entity::delete_many()
            .filter(sync_profile_targets::Column::ProfileId.eq(profile_id))
            .exec(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "delete sync profile targets",
            })?;
        sync_profiles::Entity::delete_by_id(profile_id)
            .exec(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "delete sync profile",
            })?;
        audit_events::ActiveModel {
            id: Set(Uuid::now_v7()),
            user_id: Set(Some(owner)),
            event_type: Set("sync.profile.deleted".to_owned()),
            payload_json: Set(json!({ "profileId": profile_id, "name": profile.name })),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| SyncError::DatabaseQuery {
            action: "audit sync profile deletion",
        })?;
        Ok(())
    }

    pub async fn create_profile_target(
        txn: &DatabaseTransaction,
        profile_id: Uuid,
        request: &CreateSyncProfileTargetRequest,
    ) -> SyncResult<sync_profile_targets::Model> {
        sync_profile_targets::ActiveModel {
            id: Set(Uuid::now_v7()),
            profile_id: Set(profile_id),
            platform: Set(request.platform.clone()),
            spoke_type: Set(request.spoke_type.clone()),
            spoke_id: Set(request
                .spoke_id
                .as_deref()
                .map(Uuid::parse_str)
                .transpose()
                .map_err(|_| SyncError::InvalidRequest {
                    code: "spoke_id_invalid",
                    message: "spokeId must be a UUID".to_owned(),
                })?),
            browser_family: Set(request.browser_family.clone()),
            peer_id: Set(request
                .peer_id
                .as_deref()
                .map(Uuid::parse_str)
                .transpose()
                .map_err(|_| SyncError::InvalidRequest {
                    code: "peer_id_invalid",
                    message: "peerId must be a UUID".to_owned(),
                })?),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| SyncError::DatabaseQuery {
            action: "insert sync profile target",
        })
    }

    pub async fn find_profile_target(
        txn: &DatabaseTransaction,
        profile_id: Uuid,
        target_id: Uuid,
    ) -> SyncResult<sync_profile_targets::Model> {
        sync_profile_targets::Entity::find_by_id(target_id)
            .filter(sync_profile_targets::Column::ProfileId.eq(profile_id))
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load sync profile target",
            })?
            .ok_or(SyncError::TargetNotFound)
    }

    pub async fn delete_profile_target(
        txn: &DatabaseTransaction,
        target: sync_profile_targets::Model,
    ) -> SyncResult<()> {
        target
            .into_active_model()
            .delete(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "delete sync profile target",
            })?;
        Ok(())
    }

    pub async fn create_profile_rule(
        txn: &DatabaseTransaction,
        profile_id: Uuid,
        request: &CreateSyncProfileRuleRequest,
    ) -> SyncResult<sync_profile_rules::Model> {
        sync_profile_rules::ActiveModel {
            id: Set(Uuid::now_v7()),
            profile_id: Set(profile_id),
            rule_order: Set(request.rule_order),
            action: Set(request.action.trim().to_owned()),
            matcher_type: Set(request.matcher_type.trim().to_owned()),
            matcher_value: Set(request.matcher_value.trim().to_owned()),
            options_json: Set(request.options.clone()),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| SyncError::DatabaseQuery {
            action: "insert sync profile rule",
        })
    }

    pub async fn find_profile_rule(
        txn: &DatabaseTransaction,
        profile_id: Uuid,
        rule_id: Uuid,
    ) -> SyncResult<sync_profile_rules::Model> {
        sync_profile_rules::Entity::find_by_id(rule_id)
            .filter(sync_profile_rules::Column::ProfileId.eq(profile_id))
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load sync profile rule",
            })?
            .ok_or(SyncError::RuleNotFound)
    }

    pub async fn update_profile_rule(
        txn: &DatabaseTransaction,
        rule: sync_profile_rules::Model,
        request: &UpdateSyncProfileRuleRequest,
    ) -> SyncResult<sync_profile_rules::Model> {
        let mut active = rule.into_active_model();
        if let Some(rule_order) = request.rule_order {
            active.rule_order = Set(rule_order);
        }
        if let Some(action) = &request.action {
            active.action = Set(action.trim().to_owned());
        }
        if let Some(matcher_type) = &request.matcher_type {
            active.matcher_type = Set(matcher_type.trim().to_owned());
        }
        if let Some(matcher_value) = &request.matcher_value {
            active.matcher_value = Set(matcher_value.trim().to_owned());
        }
        if let Some(options) = &request.options {
            active.options_json = Set(options.clone());
        }
        active
            .update(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "update sync profile rule",
            })
    }

    pub async fn delete_profile_rule(
        txn: &DatabaseTransaction,
        rule: sync_profile_rules::Model,
    ) -> SyncResult<()> {
        rule.into_active_model()
            .delete(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "delete sync profile rule",
            })?;
        Ok(())
    }

    pub async fn upsert_cursor(
        txn: &DatabaseTransaction,
        peer_id: Uuid,
        library_id: Uuid,
        applied_clock: i64,
    ) -> SyncResult<sync_cursors::Model> {
        let now = now();
        let existing = sync_cursors::Entity::find_by_id((peer_id, library_id))
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load sync cursor for ack",
            })?;

        match existing {
            Some(cursor) if applied_clock < cursor.last_applied_clock => Ok(cursor),
            Some(cursor) => {
                let mut active = cursor.into_active_model();
                active.last_applied_clock = Set(applied_clock);
                active.last_sync_at = Set(Some(now));
                active
                    .update(txn)
                    .await
                    .map_err(|_| SyncError::DatabaseQuery {
                        action: "update sync cursor",
                    })
            }
            None => sync_cursors::ActiveModel {
                peer_id: Set(peer_id),
                library_id: Set(library_id),
                last_applied_clock: Set(applied_clock),
                last_sync_at: Set(Some(now)),
                ..Default::default()
            }
            .insert(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "insert sync cursor",
            }),
        }
    }

    pub async fn list_sync_previews(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        library_id: Option<Uuid>,
        peer_id: Option<Uuid>,
        binding_id: Option<Uuid>,
        limit: u64,
    ) -> SyncResult<Vec<PreviewHistoryRow>> {
        let mut query = sync_merge_plans::Entity::find()
            .join(
                JoinType::InnerJoin,
                sync_merge_plans::Entity::belongs_to(libraries::Entity)
                    .from(sync_merge_plans::Column::LibraryId)
                    .to(libraries::Column::Id)
                    .into(),
            )
            .join(
                JoinType::InnerJoin,
                sync_merge_plans::Entity::belongs_to(sync_peers::Entity)
                    .from(sync_merge_plans::Column::PeerId)
                    .to(sync_peers::Column::Id)
                    .into(),
            )
            .filter(sync_merge_plans::Column::OwnerUserId.eq(owner_user_id))
            .filter(libraries::Column::OwnerUserId.eq(owner_user_id))
            .filter(libraries::Column::Kind.eq(LibraryKind::Normal.as_str()))
            .filter(sync_peers::Column::OwnerUserId.eq(owner_user_id));
        if let Some(binding) = binding_id {
            query = query.filter(sync_merge_plans::Column::BindingId.eq(binding));
        }
        if let Some(library_id) = library_id {
            query = query.filter(sync_merge_plans::Column::LibraryId.eq(library_id));
        }
        if let Some(peer_id) = peer_id {
            query = query.filter(sync_merge_plans::Column::PeerId.eq(peer_id));
        }
        query
            .select_only()
            .columns([
                sync_merge_plans::Column::Id,
                sync_merge_plans::Column::PeerId,
                sync_merge_plans::Column::LibraryId,
                sync_merge_plans::Column::BaseClock,
                sync_merge_plans::Column::RemoteClock,
                sync_merge_plans::Column::Status,
                sync_merge_plans::Column::ExpiresAt,
                sync_merge_plans::Column::CreatedAt,
                sync_merge_plans::Column::AppliedAt,
            ])
            .column_as(
                Expr::col((sync_merge_plans::Entity, sync_merge_plans::Column::PlanJson))
                    .get_json_field("summary"),
                "summary_json",
            )
            .column_as(libraries::Column::Name, "library_name")
            .column_as(
                sync_merge_plans::Column::BrowserFamilySnapshot,
                "browser_family",
            )
            .column(sync_merge_plans::Column::ResolvedNameSnapshot)
            .order_by_desc(sync_merge_plans::Column::CreatedAt)
            .order_by_desc(sync_merge_plans::Column::Id)
            .limit(limit)
            .into_model::<PreviewHistoryRow>()
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "list sync previews",
            })
    }

    pub async fn list_rebuild_mappings(
        txn: &DatabaseTransaction,
        peer_id: Uuid,
    ) -> SyncResult<Vec<RebuildMappingRow>> {
        peer_node_mappings::Entity::find()
            .join(
                JoinType::InnerJoin,
                peer_node_mappings::Entity::belongs_to(bookmark_nodes::Entity)
                    .from(peer_node_mappings::Column::ServerNodeId)
                    .to(bookmark_nodes::Column::Id)
                    .into(),
            )
            .filter(peer_node_mappings::Column::PeerId.eq(peer_id))
            .select_only()
            .columns([
                peer_node_mappings::Column::ServerNodeId,
                peer_node_mappings::Column::ClientExternalId,
            ])
            .column(bookmark_nodes::Column::LibraryId)
            .into_model::<RebuildMappingRow>()
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load peer mappings for rebuild",
            })
    }

    pub async fn reconcile_mappings(
        txn: &DatabaseTransaction,
        peer_id: Uuid,
        pruned: &[Uuid],
        created: &[(Uuid, &str)],
    ) -> SyncResult<()> {
        for ids in pruned.chunks(1000) {
            peer_node_mappings::Entity::delete_many()
                .filter(peer_node_mappings::Column::PeerId.eq(peer_id))
                .filter(peer_node_mappings::Column::ServerNodeId.is_in(ids.iter().copied()))
                .exec(txn)
                .await
                .map_err(|_| SyncError::DatabaseQuery {
                    action: "prune stale peer mappings",
                })?;
        }
        for mappings in created.chunks(1000) {
            peer_node_mappings::Entity::insert_many(mappings.iter().map(
                |&(server_node_id, client_external_id)| peer_node_mappings::ActiveModel {
                    peer_id: Set(peer_id),
                    server_node_id: Set(server_node_id),
                    client_external_id: Set(client_external_id.to_owned()),
                    ..Default::default()
                },
            ))
            .on_conflict(
                OnConflict::columns([
                    peer_node_mappings::Column::PeerId,
                    peer_node_mappings::Column::ServerNodeId,
                ])
                .update_column(peer_node_mappings::Column::ClientExternalId)
                .to_owned(),
            )
            .exec_without_returning(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "upsert rebuilt peer mappings",
            })?;
        }
        Ok(())
    }

    pub async fn audit_mapping_rebuild(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        peer: &sync_peers::Model,
        library_id: Uuid,
        response: &RebuildMappingsResponse,
    ) -> SyncResult<()> {
        Self::audit_peer_operation(
            txn,
            owner_user_id,
            peer,
            peer.spoke_id,
            library_id,
            "sync.mapping.rebuild",
            json!({
                "profileId": response.profile_id,
                "currentClock": response.current_clock,
                "summary": response.summary,
            }),
        )
        .await
    }

    pub async fn peer_name(
        txn: &DatabaseTransaction,
        peer: &sync_peers::Model,
    ) -> SyncResult<String> {
        let spoke = Self::bound_spoke(txn, peer).await?;
        Ok(peer.resolved_name(spoke.as_ref()).to_owned())
    }

    pub async fn bound_spoke(
        txn: &DatabaseTransaction,
        peer: &sync_peers::Model,
    ) -> SyncResult<Option<spokes::Model>> {
        Ok(match peer.spoke_id {
            Some(id) => Some(Self::find_spoke_for_owner(txn, peer.owner_user_id, id).await?),
            None => None,
        })
    }

    pub async fn audit_peer_operation(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        peer: &sync_peers::Model,
        actor_spoke_id: Option<Uuid>,
        library_id: Uuid,
        event_type: &str,
        payload: Value,
    ) -> SyncResult<()> {
        audit_events::ActiveModel {
            id: Set(Uuid::now_v7()),
            user_id: Set(Some(owner_user_id)),
            spoke_id: Set(actor_spoke_id),
            browser_family_snapshot: Set(Some(peer.last_observed_browser_family.clone())),
            resolved_name_snapshot: Set(Some(Self::peer_name(txn, peer).await?)),
            peer_id: Set(Some(peer.id)),
            library_id: Set(Some(library_id)),
            event_type: Set(event_type.to_owned()),
            payload_json: Set(payload),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| SyncError::DatabaseQuery {
            action: "audit browser operation",
        })?;
        Ok(())
    }

    pub async fn list_spokes(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> SyncResult<Vec<spokes::Model>> {
        spokes::Entity::find()
            .filter(spokes::Column::UserId.eq(owner_user_id))
            .order_by_with_nulls(spokes::Column::LastSeenAt, Order::Desc, NullOrdering::Last)
            .order_by_desc(spokes::Column::CreatedAt)
            .order_by_desc(spokes::Column::Id)
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "list spokes",
            })
    }

    pub async fn list_sync_peers(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> SyncResult<Vec<sync_peers::Model>> {
        owned_sync_peers(owner_user_id)
            .filter(sync_peers::Column::Transient.eq(false))
            .order_by_with_nulls(
                sync_peers::Column::LastSeenAt,
                Order::Desc,
                NullOrdering::Last,
            )
            .order_by_desc(sync_peers::Column::CreatedAt)
            .order_by_desc(sync_peers::Column::Id)
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "list sync peers",
            })
    }

    pub async fn list_cursors_for_owner(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> SyncResult<Vec<sync_cursors::Model>> {
        sync_cursors::Entity::find()
            .filter(sync_cursors::Column::PeerId.in_subquery(owned_peer_ids(owner_user_id)))
            .filter(sync_cursors::Column::LibraryId.in_subquery(owned_library_ids(owner_user_id)))
            .order_by_asc(sync_cursors::Column::LibraryId)
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "list sync cursors",
            })
    }

    pub async fn list_library_heads_for_owner(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> SyncResult<HashMap<Uuid, i64>> {
        let heads = library_heads::Entity::find()
            .filter(library_heads::Column::LibraryId.in_subquery(owned_library_ids(owner_user_id)))
            .select_only()
            .columns([
                library_heads::Column::LibraryId,
                library_heads::Column::CurrentRevisionClock,
            ])
            .into_tuple::<(Uuid, i64)>()
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "list library heads",
            })?;
        Ok(HashMap::from_iter(heads))
    }

    pub async fn open_conflict_counts(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> SyncResult<HashMap<Uuid, i64>> {
        let counts = owned_sync_conflicts(owner_user_id)
            .filter(sync_conflicts::Column::State.eq("open"))
            .select_only()
            .column(sync_conflicts::Column::PeerId)
            .column_as(sync_conflicts::Column::Id.count(), "open_count")
            .group_by(sync_conflicts::Column::PeerId)
            .into_tuple::<(Uuid, i64)>()
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "count open sync conflicts",
            })?;
        Ok(HashMap::from_iter(counts))
    }

    pub async fn list_conflicts(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        state: ConflictStateFilter,
        library_id: Option<Uuid>,
        peer_id: Option<Uuid>,
    ) -> SyncResult<Vec<sync_conflicts::Model>> {
        let mut query = owned_sync_conflicts(owner_user_id);
        query = match state {
            ConflictStateFilter::Open => query.filter(sync_conflicts::Column::State.eq("open")),
            ConflictStateFilter::Resolved => {
                query.filter(sync_conflicts::Column::State.eq("resolved"))
            }
            ConflictStateFilter::All => query,
        };
        if let Some(library_id) = library_id {
            query = query.filter(sync_conflicts::Column::LibraryId.eq(library_id));
        }
        if let Some(peer_id) = peer_id {
            query = query.filter(sync_conflicts::Column::PeerId.eq(peer_id));
        }
        query
            .order_by_desc(sync_conflicts::Column::CreatedAt)
            .order_by_desc(sync_conflicts::Column::Id)
            .all(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "list sync conflicts",
            })
    }

    pub async fn lock_conflict(
        txn: &DatabaseTransaction,
        owner: Uuid,
        conflict_id: Uuid,
        library_lock: LockType,
    ) -> SyncResult<(NormalLibrary, sync_conflicts::Model)> {
        let query = owned_sync_conflicts(owner).filter(sync_conflicts::Column::Id.eq(conflict_id));
        let library_id = query
            .clone()
            .select_only()
            .column(sync_conflicts::Column::LibraryId)
            .into_tuple::<Uuid>()
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "locate sync conflict library",
            })?
            .ok_or(SyncError::ConflictNotFound)?;
        let library = normal_library_rows(owner)
            .filter(libraries::Column::Id.eq(library_id))
            .lock(library_lock)
            .into_model::<NormalLibrary>()
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "lock conflict library",
            })?
            .ok_or(SyncError::ConflictNotFound)?;
        let conflict = query
            .lock_exclusive()
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "lock sync conflict",
            })?
            .ok_or(SyncError::ConflictNotFound)?;
        Ok((library, conflict))
    }

    pub async fn resolve_conflict(
        txn: &DatabaseTransaction,
        conflict: sync_conflicts::Model,
        owner_user_id: Uuid,
        details: Value,
    ) -> SyncResult<sync_conflicts::Model> {
        let mut update = conflict.into_active_model();
        update.state = Set("resolved".to_owned());
        update.resolved_at = Set(Some(now()));
        update.resolved_by = Set(Some(owner_user_id));
        update.details_json = Set(details);
        update
            .update(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "resolve sync conflict",
            })
    }

    pub async fn audit_conflict_resolution(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        peer: &sync_peers::Model,
        conflict: &sync_conflicts::Model,
        resolution: ConflictResolution,
    ) -> SyncResult<()> {
        let executed_action_kind = conflict.details_json["executedAction"]["kind"].as_str();
        audit_events::ActiveModel {
            id: Set(Uuid::now_v7()),
            user_id: Set(Some(owner_user_id)),
            spoke_id: Set(peer.spoke_id),
            browser_family_snapshot: Set(Some(peer.last_observed_browser_family.clone())),
            resolved_name_snapshot: Set(Some(Self::peer_name(txn, peer).await?)),
            peer_id: Set(Some(conflict.peer_id)),
            library_id: Set(Some(conflict.library_id)),
            event_type: Set("sync.conflict.resolved".to_owned()),
            payload_json: Set(json!({
                "conflictId": conflict.id,
                "resolution": resolution,
                "executed": executed_action_kind.is_some(),
                "executedActionKind": executed_action_kind,
            })),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| SyncError::DatabaseQuery {
            action: "audit sync conflict resolution",
        })?;
        Ok(())
    }
}

fn owned_sync_peers(owner_user_id: Uuid) -> Select<sync_peers::Entity> {
    sync_peers::Entity::find().filter(sync_peers::Column::OwnerUserId.eq(owner_user_id))
}

fn owned_peer_ids(owner_user_id: Uuid) -> SelectStatement {
    owned_sync_peers(owner_user_id)
        .select_only()
        .column(sync_peers::Column::Id)
        .into_query()
}

fn owned_library_ids(owner_user_id: Uuid) -> SelectStatement {
    owned_normal_libraries(owner_user_id)
        .select_only()
        .column(libraries::Column::Id)
        .into_query()
}

fn owned_sync_conflicts(owner_user_id: Uuid) -> Select<sync_conflicts::Entity> {
    sync_conflicts::Entity::find()
        .filter(sync_conflicts::Column::PeerId.in_subquery(owned_peer_ids(owner_user_id)))
        .filter(sync_conflicts::Column::LibraryId.in_subquery(owned_library_ids(owner_user_id)))
}

pub fn spoke_view(model: spokes::Model) -> SpokeView {
    SpokeView {
        client_app: model.client_app,
        id: model.id.to_string(),
        spoke_name: model.display_alias.unwrap_or(model.spoke_name),
        spoke_type: model.spoke_type,
        platform: model.platform,
        trust_level: model.trust_level,
        last_seen_at: model.last_seen_at.map(|value| value.to_rfc3339()),
    }
}

pub fn peer_view(model: sync_peers::Model) -> SyncPeerView {
    SyncPeerView {
        id: model.id.to_string(),
        spoke_id: model.spoke_id.map(|id| id.to_string()),
        browser_family: model.last_observed_browser_family,
        host_profile_name: model.last_observed_host_profile_name,
        local_store_key: model.local_store_key,
        metadata: crate::PeerMetadata {
            declared_browser: model.declared_browser,
            profile_label: model.profile_label,
            device_label: model.device_label,
            notes: model.notes,
        },
        capabilities: model.last_observed_capabilities_json,
        last_seen_at: model.last_seen_at.map(|value| value.to_rfc3339()),
    }
}

pub fn profile_view(
    model: sync_profiles::Model,
    rules: Vec<sync_profile_rules::Model>,
) -> SyncProfileView {
    SyncProfileView {
        id: model.id.to_string(),
        name: model.name,
        mode: model.mode,
        schedule_interval_minutes: model.schedule_interval_minutes,
        default_direction: model.default_direction,
        conflict_policy: model.conflict_policy,
        enabled: model.enabled,
        rules: rules
            .into_iter()
            .map(|rule| SyncProfileRuleView {
                id: rule.id.to_string(),
                rule_order: rule.rule_order,
                action: rule.action,
                matcher_type: rule.matcher_type,
                matcher_value: rule.matcher_value,
                options: rule.options_json,
            })
            .collect(),
    }
}

pub fn target_view(model: sync_profile_targets::Model) -> SyncProfileTargetView {
    SyncProfileTargetView {
        id: model.id.to_string(),
        platform: model.platform,
        spoke_type: model.spoke_type,
        spoke_id: model.spoke_id.map(|value| value.to_string()),
        browser_family: model.browser_family,
        peer_id: model.peer_id.map(|value| value.to_string()),
    }
}

pub fn profile_detail_view(
    model: sync_profiles::Model,
    rules: Vec<sync_profile_rules::Model>,
    targets: Vec<sync_profile_targets::Model>,
) -> SyncProfileDetailView {
    SyncProfileDetailView {
        id: model.id.to_string(),
        name: model.name,
        mode: model.mode,
        schedule_interval_minutes: model.schedule_interval_minutes,
        default_direction: model.default_direction,
        conflict_policy: model.conflict_policy,
        enabled: model.enabled,
        rules: rules
            .into_iter()
            .map(|rule| SyncProfileRuleView {
                id: rule.id.to_string(),
                rule_order: rule.rule_order,
                action: rule.action,
                matcher_type: rule.matcher_type,
                matcher_value: rule.matcher_value,
                options: rule.options_json,
            })
            .collect(),
        targets: targets.into_iter().map(target_view).collect(),
    }
}

pub fn cursor_view(model: sync_cursors::Model) -> CursorSummaryView {
    CursorSummaryView {
        peer_id: model.peer_id.to_string(),
        library_id: model.library_id.to_string(),
        last_applied_clock: model.last_applied_clock,
        last_sync_at: model.last_sync_at.map(|value| value.to_rfc3339()),
    }
}

pub fn library_view(
    model: NormalLibrary,
    current_revision_clock: i64,
    projection: Projection,
) -> SyncLibraryView {
    SyncLibraryView {
        id: model.id.to_string(),
        name: model.name,
        projection: projection.library_label().to_owned(),
        kind: LibraryKind::Normal.as_str().to_owned(),
        current_revision_clock,
    }
}

pub fn hash_json<T: Serialize>(value: &T) -> String {
    let mut hasher = Sha256::new();
    hasher.update(serde_json::to_vec(value).expect("value serializes"));
    hex::encode(hasher.finalize())
}

pub fn now() -> chrono::DateTime<chrono::FixedOffset> {
    Utc::now().fixed_offset()
}

pub fn parse_uuid(value: &str, code: &'static str, field_name: &str) -> SyncResult<Uuid> {
    Uuid::parse_str(value).map_err(|_| SyncError::InvalidRequest {
        code,
        message: format!("{field_name} must be a UUID"),
    })
}
