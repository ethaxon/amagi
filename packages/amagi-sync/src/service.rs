use amagi_bookmarks::LibraryKind;
use amagi_db::{
    CurrentUserId, DatabaseService,
    entities::{sync_peers, sync_profiles},
    set_current_user_id,
};
use chrono::Utc;
use sea_orm::{DatabaseTransaction, IsolationLevel, TransactionTrait};
use uuid::Uuid;

use crate::{
    SyncError, SyncResult,
    model::{
        CreateSyncProfileRequest, CreateSyncProfileRuleRequest, CreateSyncProfileTargetRequest,
        DeleteSyncProfileResponse, RegisterPeerRequest, RegisterPeerResponse,
        SyncProfileDetailView, SyncSessionStartRequest, SyncSessionStartResponse,
        UpdateSyncProfileRequest, UpdateSyncProfileRuleRequest,
    },
    policy::{ProjectionRules, matching_profiles},
    repository::{
        SyncRepository, library_view, parse_uuid, peer_view, profile_detail_view, profile_view,
        spoke_view,
    },
};

#[derive(Debug, Clone)]
pub struct SyncService {
    database: DatabaseService,
    pub(crate) bookmarks: amagi_bookmarks::BookmarkService,
}

impl SyncService {
    pub fn new(database: DatabaseService, bookmarks: amagi_bookmarks::BookmarkService) -> Self {
        Self {
            database,
            bookmarks,
        }
    }

    pub async fn register_peer(
        &self,
        owner_user_id: Uuid,
        request: &RegisterPeerRequest,
    ) -> SyncResult<RegisterPeerResponse> {
        if request.peer.local_store_key.trim().is_empty()
            || request.peer.local_store_key.len() > 256
        {
            return Err(SyncError::InvalidRequest {
                code: "local_store_key_invalid",
                message: "localStoreKey must identify a store in at most 256 bytes".into(),
            });
        }
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            // Keep the owner lock ahead of peer rows and default-profile writes.
            SyncRepository::lock_profile_owner(&txn, owner_user_id).await?;
            let identity = amagi_db::spoke_registry::observe(
                &txn,
                owner_user_id,
                amagi_db::spoke_registry::ClientApp::AmagiExtension,
                request.spoke.installation_id,
                (request.spoke.platform != "unknown").then(|| request.spoke.platform.clone()),
                (request.peer.browser_family != "unknown")
                    .then(|| request.peer.browser_family.clone()),
                sea_orm::ActiveValue::NotSet,
            )
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "register spoke",
            })?;
            if request
                .spoke
                .spoke_id
                .as_ref()
                .is_some_and(|id| Uuid::parse_str(id).ok() != Some(identity))
            {
                return Err(SyncError::SpokeNotFound);
            }
            let spoke =
                SyncRepository::update_spoke_environment(&txn, identity, &request.spoke).await?;
            let peer = SyncRepository::upsert_peer(&txn, &spoke, &request.peer).await?;
            let default_profile =
                SyncRepository::ensure_default_profile(&txn, owner_user_id).await?;
            let default_rules =
                SyncRepository::list_profile_rules(&txn, default_profile.id).await?;

            Ok(RegisterPeerResponse {
                spoke: spoke_view(spoke),
                peer: peer_view(peer),
                default_profile: profile_view(default_profile, default_rules),
            })
        }
        .await;

        finish_write_txn(txn, result).await
    }

    pub async fn start_session(
        &self,
        owner_user_id: Uuid,
        request: &SyncSessionStartRequest,
    ) -> SyncResult<SyncSessionStartResponse> {
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            let peer_id = parse_uuid(&request.peer_id, "peer_id_invalid", "peerId")?;
            let peer = SyncRepository::find_peer_for_owner(&txn, owner_user_id, peer_id).await?;
            if peer.spoke_id.is_none() {
                return Err(SyncError::SyncPeerNotFound);
            }
            let default_profile =
                SyncRepository::ensure_default_profile(&txn, owner_user_id).await?;
            let selected_profile = match request.preferred_profile_id.as_deref() {
                Some(id) => {
                    SyncRepository::find_enabled_profile_for_owner(
                        &txn,
                        owner_user_id,
                        parse_uuid(id, "profile_id_invalid", "preferredProfileId")?,
                    )
                    .await?
                }
                None => {
                    let profiles =
                        SyncRepository::list_enabled_profiles_for_owner(&txn, owner_user_id)
                            .await?;
                    Self::auto_select_profile(&txn, owner_user_id, &peer, &profiles)
                        .await?
                        .unwrap_or(default_profile)
                }
            };
            let selected_rules =
                SyncRepository::list_profile_rules(&txn, selected_profile.id).await?;
            let libraries = SyncRepository::list_libraries_for_owner(&txn, owner_user_id).await?;
            let library_ids: Vec<Uuid> = libraries.iter().map(|library| library.id).collect();
            let mut head_clocks = SyncRepository::library_head_clocks(&txn, &library_ids).await?;
            let policy = ProjectionRules::new(&selected_rules);
            let mut library_views = Vec::with_capacity(libraries.len());
            for library in libraries {
                let head_clock = head_clocks
                    .remove(&library.id)
                    .ok_or(SyncError::LibraryNotFound)?;
                let projection = policy.library(LibraryKind::Normal.as_str());
                library_views.push(library_view(library, head_clock, projection));
            }

            Ok(SyncSessionStartResponse {
                peer: peer_view(peer),
                selected_profile: profile_view(selected_profile, selected_rules),
                libraries: library_views,
                server_time: Utc::now().to_rfc3339(),
            })
        }
        .await;

        finish_write_txn(txn, result).await
    }

    pub async fn list_profile_details(
        &self,
        owner_user_id: Uuid,
    ) -> SyncResult<Vec<SyncProfileDetailView>> {
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            SyncRepository::ensure_default_profile(&txn, owner_user_id).await?;
            let profiles = SyncRepository::list_profiles_for_owner(&txn, owner_user_id).await?;
            let profile_ids: Vec<Uuid> = profiles.iter().map(|profile| profile.id).collect();
            let mut rules_by_profile =
                SyncRepository::list_profile_rules_for_profiles(&txn, &profile_ids).await?;
            let mut targets_by_profile =
                SyncRepository::list_profile_targets_for_profiles(&txn, &profile_ids).await?;
            let mut views = Vec::with_capacity(profiles.len());
            for profile in profiles {
                let rules = rules_by_profile.remove(&profile.id).unwrap_or_default();
                let targets = targets_by_profile.remove(&profile.id).unwrap_or_default();
                views.push(profile_detail_view(profile, rules, targets));
            }
            Ok(views)
        }
        .await;

        finish_write_txn(txn, result).await
    }

    pub async fn create_profile(
        &self,
        owner_user_id: Uuid,
        request: &CreateSyncProfileRequest,
    ) -> SyncResult<SyncProfileDetailView> {
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            validate_profile_create_request(request)?;
            let mode = request.mode.trim();
            let interval = schedule_interval(mode, request.schedule_interval_minutes, None)?;
            if mode == "scheduled" {
                SyncRepository::ensure_default_profile(&txn, owner_user_id).await?;
            }
            let profile =
                SyncRepository::create_profile(&txn, owner_user_id, request, interval).await?;
            let rules = SyncRepository::list_profile_rules(&txn, profile.id).await?;
            let targets = SyncRepository::list_profile_targets(&txn, profile.id).await?;
            Ok(profile_detail_view(profile, rules, targets))
        }
        .await;

        finish_write_txn(txn, result).await
    }

    pub async fn update_profile(
        &self,
        owner_user_id: Uuid,
        profile_id: Uuid,
        request: &UpdateSyncProfileRequest,
    ) -> SyncResult<SyncProfileDetailView> {
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            validate_profile_update_request(request)?;
            SyncRepository::lock_profile_owner(&txn, owner_user_id).await?;
            let profile =
                SyncRepository::find_profile_for_owner(&txn, owner_user_id, profile_id).await?;
            let mode = request
                .mode
                .as_deref()
                .map_or(profile.mode.as_str(), str::trim);
            if (mode != "manual" || request.enabled == Some(false))
                && profile.mode == "manual"
                && profile.enabled
                && SyncRepository::count_enabled_manual_profiles(&txn, owner_user_id).await? <= 1
            {
                return Err(SyncError::LastEnabledManualProfile);
            }
            let interval = schedule_interval(
                mode,
                request.schedule_interval_minutes,
                profile.schedule_interval_minutes,
            )?;
            let profile = SyncRepository::update_profile(&txn, profile, request, interval).await?;
            if profile.mode == "manual" && profile.enabled {
                SyncRepository::ensure_default_profile(&txn, owner_user_id).await?;
            }
            let rules = SyncRepository::list_profile_rules(&txn, profile.id).await?;
            let targets = SyncRepository::list_profile_targets(&txn, profile.id).await?;
            Ok(profile_detail_view(profile, rules, targets))
        }
        .await;

        finish_write_txn(txn, result).await
    }

    pub async fn delete_profile(
        &self,
        owner_user_id: Uuid,
        profile_id: Uuid,
    ) -> SyncResult<DeleteSyncProfileResponse> {
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = SyncRepository::delete_profile(&txn, owner_user_id, profile_id)
            .await
            .map(|()| DeleteSyncProfileResponse {
                deleted: true,
                id: profile_id,
            });
        finish_write_txn(txn, result).await
    }

    pub async fn create_profile_target(
        &self,
        owner_user_id: Uuid,
        profile_id: Uuid,
        request: &CreateSyncProfileTargetRequest,
    ) -> SyncResult<SyncProfileDetailView> {
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            let normalized_request = normalize_target_request(request)?;
            let profile =
                SyncRepository::find_profile_for_owner(&txn, owner_user_id, profile_id).await?;
            if let Some(spoke_id) = normalized_request.spoke_id.as_deref() {
                SyncRepository::find_spoke_for_owner(
                    &txn,
                    owner_user_id,
                    parse_uuid(spoke_id, "spoke_id_invalid", "spokeId")?,
                )
                .await?;
            }
            if let Some(peer_id) = normalized_request.peer_id.as_deref() {
                SyncRepository::find_peer_for_owner(
                    &txn,
                    owner_user_id,
                    parse_uuid(peer_id, "peer_id_invalid", "peerId")?,
                )
                .await?;
            }
            SyncRepository::create_profile_target(&txn, profile.id, &normalized_request).await?;
            let rules = SyncRepository::list_profile_rules(&txn, profile.id).await?;
            let targets = SyncRepository::list_profile_targets(&txn, profile.id).await?;
            Ok(profile_detail_view(profile, rules, targets))
        }
        .await;

        finish_write_txn(txn, result).await
    }

    pub async fn delete_profile_target(
        &self,
        owner_user_id: Uuid,
        profile_id: Uuid,
        target_id: Uuid,
    ) -> SyncResult<SyncProfileDetailView> {
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            let profile =
                SyncRepository::find_profile_for_owner(&txn, owner_user_id, profile_id).await?;
            let target = SyncRepository::find_profile_target(&txn, profile.id, target_id).await?;
            SyncRepository::delete_profile_target(&txn, target).await?;
            let rules = SyncRepository::list_profile_rules(&txn, profile.id).await?;
            let targets = SyncRepository::list_profile_targets(&txn, profile.id).await?;
            Ok(profile_detail_view(profile, rules, targets))
        }
        .await;

        finish_write_txn(txn, result).await
    }

    pub async fn create_profile_rule(
        &self,
        owner_user_id: Uuid,
        profile_id: Uuid,
        request: &CreateSyncProfileRuleRequest,
    ) -> SyncResult<SyncProfileDetailView> {
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            let normalized_request = validate_profile_rule_create_request(request)?;
            SyncRepository::lock_profile_owner(&txn, owner_user_id).await?;
            let profile =
                SyncRepository::find_profile_for_owner(&txn, owner_user_id, profile_id).await?;
            SyncRepository::create_profile_rule(&txn, profile.id, &normalized_request).await?;
            let rules = SyncRepository::list_profile_rules(&txn, profile.id).await?;
            let targets = SyncRepository::list_profile_targets(&txn, profile.id).await?;
            Ok(profile_detail_view(profile, rules, targets))
        }
        .await;

        finish_write_txn(txn, result).await
    }

    pub async fn update_profile_rule(
        &self,
        owner_user_id: Uuid,
        profile_id: Uuid,
        rule_id: Uuid,
        request: &UpdateSyncProfileRuleRequest,
    ) -> SyncResult<SyncProfileDetailView> {
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            SyncRepository::lock_profile_owner(&txn, owner_user_id).await?;
            let profile =
                SyncRepository::find_profile_for_owner(&txn, owner_user_id, profile_id).await?;
            let normalized_request = validate_profile_rule_update_request(request)?;
            let rule = SyncRepository::find_profile_rule(&txn, profile.id, rule_id).await?;
            SyncRepository::update_profile_rule(&txn, rule, &normalized_request).await?;
            let rules = SyncRepository::list_profile_rules(&txn, profile.id).await?;
            let targets = SyncRepository::list_profile_targets(&txn, profile.id).await?;
            Ok(profile_detail_view(profile, rules, targets))
        }
        .await;

        finish_write_txn(txn, result).await
    }

    pub async fn delete_profile_rule(
        &self,
        owner_user_id: Uuid,
        profile_id: Uuid,
        rule_id: Uuid,
    ) -> SyncResult<SyncProfileDetailView> {
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            SyncRepository::lock_profile_owner(&txn, owner_user_id).await?;
            let profile =
                SyncRepository::find_profile_for_owner(&txn, owner_user_id, profile_id).await?;
            let rule = SyncRepository::find_profile_rule(&txn, profile.id, rule_id).await?;
            SyncRepository::delete_profile_rule(&txn, rule).await?;
            let rules = SyncRepository::list_profile_rules(&txn, profile.id).await?;
            let targets = SyncRepository::list_profile_targets(&txn, profile.id).await?;
            Ok(profile_detail_view(profile, rules, targets))
        }
        .await;

        finish_write_txn(txn, result).await
    }

    pub(crate) async fn resolve_projection_profile(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        peer: &sync_peers::Model,
        profile_id: Option<&str>,
    ) -> SyncResult<sync_profiles::Model> {
        if let Some(profile_id) = profile_id {
            let profile_id = parse_uuid(profile_id, "profile_id_invalid", "profileId")?;
            return SyncRepository::find_enabled_profile_for_owner(txn, owner_user_id, profile_id)
                .await;
        }
        let profiles = SyncRepository::list_enabled_profiles_for_owner(txn, owner_user_id).await?;
        Self::auto_select_profile(txn, owner_user_id, peer, &profiles)
            .await?
            .or_else(|| {
                profiles
                    .into_iter()
                    .find(|profile| profile.mode == "manual")
            })
            .ok_or(SyncError::ProfileNotFound)
    }

    async fn auto_select_profile(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        peer: &sync_peers::Model,
        profiles: &[sync_profiles::Model],
    ) -> SyncResult<Option<sync_profiles::Model>> {
        let spoke = SyncRepository::bound_spoke(txn, peer).await?;
        let targets = SyncRepository::profile_targets_for_owner(txn, owner_user_id).await?;
        Ok(matching_profiles(profiles, &targets, spoke.as_ref(), peer)
            .first()
            .map(|profile| (*profile).clone()))
    }

    pub(crate) async fn begin_owner_txn(
        &self,
        owner_user_id: Uuid,
    ) -> SyncResult<DatabaseTransaction> {
        self.begin_owner_txn_with_isolation(owner_user_id, None)
            .await
    }

    pub(crate) async fn begin_owner_txn_with_isolation(
        &self,
        owner_user_id: Uuid,
        isolation: Option<IsolationLevel>,
    ) -> SyncResult<DatabaseTransaction> {
        let connection = self
            .database
            .connection()
            .ok_or(SyncError::DatabaseUnavailable)?;
        let txn = connection
            .begin_with_config(isolation, None)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "start sync transaction",
            })?;
        set_current_user_id(&txn, CurrentUserId::new(owner_user_id))
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "set sync current user",
            })?;
        Ok(txn)
    }
}

pub(crate) fn map_bookmark_error(error: amagi_bookmarks::BookmarkError) -> SyncError {
    match error {
        amagi_bookmarks::BookmarkError::InvalidParent => SyncError::InvalidRequest {
            code: "invalid_parent",
            message: error.to_string(),
        },
        amagi_bookmarks::BookmarkError::InvalidNodeType => SyncError::InvalidRequest {
            code: "invalid_node_type",
            message: error.to_string(),
        },
        amagi_bookmarks::BookmarkError::InvalidUrl => SyncError::InvalidRequest {
            code: "invalid_url",
            message: error.to_string(),
        },
        amagi_bookmarks::BookmarkError::RootNodeImmutable => SyncError::InvalidRequest {
            code: "root_node_immutable",
            message: error.to_string(),
        },
        amagi_bookmarks::BookmarkError::NonEmptyFolderRequiresRecursive => {
            SyncError::InvalidRequest {
                code: "non_empty_folder_requires_recursive",
                message: error.to_string(),
            }
        }
        amagi_bookmarks::BookmarkError::LibraryNotFound => SyncError::LibraryNotFound,
        amagi_bookmarks::BookmarkError::DatabaseUnavailable => SyncError::DatabaseUnavailable,
        amagi_bookmarks::BookmarkError::DatabaseQuery { action } => {
            SyncError::DatabaseQuery { action }
        }
        amagi_bookmarks::BookmarkError::VaultNotSupported
        | amagi_bookmarks::BookmarkError::VaultUnlockRequired => SyncError::VaultSyncNotSupported,
        amagi_bookmarks::BookmarkError::NodeNotFound => SyncError::InvalidRequest {
            code: "mapping_missing",
            message: "node target could not be resolved".to_owned(),
        },
        amagi_bookmarks::BookmarkError::Unauthenticated => SyncError::Unauthenticated,
        amagi_bookmarks::BookmarkError::Forbidden => SyncError::SyncPeerNotFound,
        error @ (amagi_bookmarks::BookmarkError::InvalidRequest
        | amagi_bookmarks::BookmarkError::LastNormalLibrary
        | amagi_bookmarks::BookmarkError::InvalidVaultName
        | amagi_bookmarks::BookmarkError::InvalidReadingState
        | amagi_bookmarks::BookmarkError::LibraryIdInvalid
        | amagi_bookmarks::BookmarkError::InvalidSearchCursor) => SyncError::InvalidRequest {
            code: error.code(),
            message: error.to_string(),
        },
    }
}

fn validate_profile_create_request(request: &CreateSyncProfileRequest) -> SyncResult<()> {
    if request.name.trim().is_empty() {
        return Err(SyncError::InvalidRequest {
            code: "profile_name_required",
            message: "name is required".to_owned(),
        });
    }
    validate_profile_mode(request.mode.trim())?;
    validate_default_direction(request.default_direction.trim())?;
    validate_conflict_policy(request.conflict_policy.trim())?;
    Ok(())
}

fn validate_profile_update_request(request: &UpdateSyncProfileRequest) -> SyncResult<()> {
    if let Some(name) = &request.name
        && name.trim().is_empty()
    {
        return Err(SyncError::InvalidRequest {
            code: "profile_name_required",
            message: "name is required".to_owned(),
        });
    }
    if let Some(default_direction) = &request.default_direction {
        validate_default_direction(default_direction.trim())?;
    }
    if let Some(conflict_policy) = &request.conflict_policy {
        validate_conflict_policy(conflict_policy.trim())?;
    }
    if let Some(mode) = &request.mode {
        validate_profile_mode(mode.trim())?;
    }
    Ok(())
}

fn validate_profile_mode(mode: &str) -> SyncResult<()> {
    if matches!(mode, "manual" | "scheduled") {
        Ok(())
    } else {
        Err(SyncError::InvalidRequest {
            code: "invalid_profile_mode",
            message: "mode must be manual or scheduled".to_owned(),
        })
    }
}

fn schedule_interval(
    mode: &str,
    requested: Option<i32>,
    current: Option<i32>,
) -> SyncResult<Option<i32>> {
    match (mode, requested) {
        ("scheduled", None) => Ok(Some(current.unwrap_or(30))),
        ("scheduled", Some(interval @ 5..=1440)) => Ok(Some(interval)),
        (_, None) => Ok(None),
        _ => Err(SyncError::InvalidRequest {
            code: "invalid_schedule_interval",
            message:
                "scheduleIntervalMinutes requires scheduled mode and must be between 5 and 1440"
                    .to_owned(),
        }),
    }
}

fn validate_default_direction(default_direction: &str) -> SyncResult<()> {
    if matches!(default_direction, "pull" | "push" | "bidirectional") {
        Ok(())
    } else {
        Err(SyncError::InvalidRequest {
            code: "invalid_default_direction",
            message: "defaultDirection must be pull, push, or bidirectional".to_owned(),
        })
    }
}

fn validate_conflict_policy(conflict_policy: &str) -> SyncResult<()> {
    if conflict_policy == "manual" {
        Ok(())
    } else {
        Err(SyncError::InvalidRequest {
            code: "invalid_conflict_policy",
            message: "conflictPolicy must be manual".to_owned(),
        })
    }
}

fn normalize_target_request(
    request: &CreateSyncProfileTargetRequest,
) -> SyncResult<CreateSyncProfileTargetRequest> {
    let normalized_request = CreateSyncProfileTargetRequest {
        platform: trim_optional(&request.platform),
        spoke_type: trim_optional(&request.spoke_type),
        spoke_id: trim_optional(&request.spoke_id),
        browser_family: trim_optional(&request.browser_family),
        peer_id: trim_optional(&request.peer_id),
    };
    if normalized_request.platform.is_none()
        && normalized_request.spoke_type.is_none()
        && normalized_request.spoke_id.is_none()
        && normalized_request.browser_family.is_none()
        && normalized_request.peer_id.is_none()
    {
        return Err(SyncError::InvalidRequest {
            code: "target_selector_required",
            message: "at least one target selector field is required".to_owned(),
        });
    }
    Ok(normalized_request)
}

fn validate_profile_rule_create_request(
    request: &CreateSyncProfileRuleRequest,
) -> SyncResult<CreateSyncProfileRuleRequest> {
    validate_rule_action(request.action.trim())?;
    validate_rule_matcher(request.matcher_type.trim(), request.matcher_value.trim())?;
    Ok(CreateSyncProfileRuleRequest {
        rule_order: request.rule_order,
        action: request.action.trim().to_owned(),
        matcher_type: request.matcher_type.trim().to_owned(),
        matcher_value: request.matcher_value.trim().to_owned(),
        options: request.options.clone(),
    })
}

fn validate_profile_rule_update_request(
    request: &UpdateSyncProfileRuleRequest,
) -> SyncResult<UpdateSyncProfileRuleRequest> {
    let action = request.action.as_ref().map(|value| value.trim().to_owned());
    if let Some(action) = &action {
        validate_rule_action(action)?;
    }
    let matcher_type = request
        .matcher_type
        .as_ref()
        .map(|value| value.trim().to_owned());
    let matcher_value = request
        .matcher_value
        .as_ref()
        .map(|value| value.trim().to_owned());
    match (matcher_type.as_deref(), matcher_value.as_deref()) {
        (Some(matcher_type), Some(matcher_value)) => {
            validate_rule_matcher(matcher_type, matcher_value)?;
        }
        (Some(_), None) | (None, Some(_)) => {
            return Err(SyncError::InvalidRequest {
                code: "rule_matcher_update_incomplete",
                message: "matcherType and matcherValue must be updated together".to_owned(),
            });
        }
        (None, None) => {}
    }
    Ok(UpdateSyncProfileRuleRequest {
        rule_order: request.rule_order,
        action,
        matcher_type,
        matcher_value,
        options: request.options.clone(),
    })
}

fn validate_rule_action(action: &str) -> SyncResult<()> {
    if matches!(action, "include" | "exclude" | "readonly") {
        Ok(())
    } else {
        Err(SyncError::InvalidRequest {
            code: "invalid_rule_action",
            message: "action must be include, exclude, or readonly".to_owned(),
        })
    }
}

fn validate_rule_matcher(matcher_type: &str, matcher_value: &str) -> SyncResult<()> {
    match matcher_type {
        "library_kind" => {
            if matches!(matcher_value, "normal" | "vault") {
                Ok(())
            } else {
                Err(SyncError::InvalidRequest {
                    code: "invalid_library_kind",
                    message: "library_kind matcherValue must be normal or vault".to_owned(),
                })
            }
        }
        "folder_id" => {
            Uuid::parse_str(matcher_value).map_err(|_| SyncError::InvalidRequest {
                code: "folder_id_invalid",
                message: "folder_id matcherValue must be a UUID".to_owned(),
            })?;
            Ok(())
        }
        "folder_path" | "tag" => {
            if matcher_value.is_empty() {
                Err(SyncError::InvalidRequest {
                    code: "matcher_value_required",
                    message: "matcherValue must be non-empty".to_owned(),
                })
            } else {
                Ok(())
            }
        }
        _ => Err(SyncError::InvalidRequest {
            code: "invalid_matcher_type",
            message: "matcherType must be library_kind, folder_id, folder_path, or tag".to_owned(),
        }),
    }
}

fn trim_optional(value: &Option<String>) -> Option<String> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

pub(crate) async fn finish_read_txn<T>(
    txn: DatabaseTransaction,
    result: SyncResult<T>,
) -> SyncResult<T> {
    txn.rollback().await.map_err(|_| SyncError::DatabaseQuery {
        action: "rollback sync read transaction",
    })?;
    result
}

pub(crate) async fn finish_write_txn<T>(
    txn: DatabaseTransaction,
    result: SyncResult<T>,
) -> SyncResult<T> {
    match result {
        Ok(value) => {
            txn.commit().await.map_err(|_| SyncError::DatabaseQuery {
                action: "commit sync transaction",
            })?;
            Ok(value)
        }
        Err(error) => {
            txn.rollback().await.map_err(|_| SyncError::DatabaseQuery {
                action: "rollback sync transaction",
            })?;
            Err(error)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schedule_interval_validates_bounds_and_preserves_an_existing_schedule() {
        for interval in [5, 1440] {
            assert_eq!(
                schedule_interval("scheduled", Some(interval), None).unwrap(),
                Some(interval)
            );
        }
        for interval in [i32::MIN, 4, 1441, i32::MAX] {
            assert_eq!(
                schedule_interval("scheduled", Some(interval), None)
                    .unwrap_err()
                    .code(),
                "invalid_schedule_interval"
            );
        }
        assert_eq!(
            schedule_interval("manual", Some(30), None)
                .unwrap_err()
                .code(),
            "invalid_schedule_interval"
        );
        assert_eq!(schedule_interval("manual", None, Some(10)).unwrap(), None);
        assert_eq!(
            schedule_interval("scheduled", None, Some(10)).unwrap(),
            Some(10)
        );
        assert_eq!(
            schedule_interval("scheduled", None, None).unwrap(),
            Some(30)
        );
    }
}
