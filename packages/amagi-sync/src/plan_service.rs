use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use amagi_bookmarks::{
    CreateNodeRequest, LibraryKind, LockedLibraryOp, MoveNodeRequest, NodeType, UpdateNodeRequest,
};
use amagi_db::entities::{
    bookmark_nodes, libraries, sync_merge_plans as plans, sync_peer_bindings as bindings,
};
use chrono::Duration;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, DatabaseTransaction, EntityTrait, IntoActiveModel,
    IsolationLevel, PaginatorTrait, QueryFilter, QuerySelect, Set, sea_query::LockType,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::{
    DeleteSyncBindingResponse, LocalApplyKind, LocalApplyOp, MergePlanStatus, PeerNodeMappingView,
    Projection, PutSyncBindingRequest, SyncAckPlanRequest, SyncAckPlanResponse, SyncApplyRequest,
    SyncApplyResponse, SyncBindingsQuery, SyncBindingsResponse, SyncDirection, SyncError,
    SyncMergePlanResponse, SyncPeerBindingView, SyncPreviewRequest, SyncResolvePlanRequest,
    SyncResult, SyncService,
    merge::{
        self, AcknowledgedNodePair, MergeInputs, MergePlan, MergeResolutions, invalid,
        local_snapshot,
    },
    plan_repository::{self as repo, database_error, decode, encode, enum_value, read_enum},
    policy::ProjectionRules,
    reconcile::{Tree, fingerprints, reconcile},
    repository::{SyncRepository, cursor_view, hash_json, now, parse_uuid},
    service::{finish_read_txn, finish_write_txn, map_bookmark_error},
};

const PLAN_TTL_MINUTES: i64 = 15;
const EXPIRED_PLAN_RETENTION_HOURS: i64 = 24;
const PREVIEW_CONSISTENCY_ATTEMPTS: usize = 2;

#[derive(Serialize, Deserialize)]
struct AppliedPlan {
    response: SyncApplyResponse,
    ids: BTreeMap<String, Uuid>,
    ack: Option<SyncAckPlanResponse>,
}

struct PreparedPreview {
    binding: bindings::Model,
    peer_generation: i64,
    profile_id: Uuid,
    direction: SyncDirection,
    remote_clock: i64,
    base_clock: i64,
    inputs: MergeInputs,
    computed: MergePlan,
}

impl SyncService {
    pub async fn list_bindings(
        &self,
        owner: Uuid,
        request: &SyncBindingsQuery,
    ) -> SyncResult<SyncBindingsResponse> {
        let peer = peer_id(&request.peer_id)?;
        let library = request.library_id.as_deref().map(library_id).transpose()?;
        let txn = self.begin_owner_txn(owner).await?;
        let result = async {
            SyncRepository::find_peer_for_owner(&txn, owner, peer).await?;
            if let Some(library) = library {
                ensure_normal(
                    &SyncRepository::find_library_for_owner(&txn, owner, library).await?,
                )?;
            }
            Ok(SyncBindingsResponse {
                bindings: repo::list_bindings(&txn, owner, peer, library).await?,
            })
        }
        .await;
        finish_read_txn(txn, result).await
    }

    pub async fn put_binding(
        &self,
        owner: Uuid,
        request: &PutSyncBindingRequest,
    ) -> SyncResult<SyncPeerBindingView> {
        let peer = peer_id(&request.peer_id)?;
        let library = library_id(&request.library_id)?;
        let profile = request
            .profile_id
            .as_deref()
            .map(|id| parse_uuid(id, "profile_id_invalid", "profileId"))
            .transpose()?;
        let anchor = &request.local_anchor_external_id;
        if anchor.trim().is_empty() {
            return Err(invalid(
                "local_anchor_invalid",
                "localAnchorExternalId must be nonempty",
            ));
        }
        let txn = self.begin_owner_txn(owner).await?;
        let result = async {
            SyncRepository::lock_profile_owner(&txn, owner).await?;
            let library =
                SyncRepository::lock_library_for_owner(&txn, owner, library, LockType::NoKeyUpdate)
                    .await?;
            ensure_normal(&library)?;
            SyncRepository::find_peer_for_owner(&txn, owner, peer).await?;
            SyncRepository::lock_peer(&txn, peer).await?;
            if let Some(profile) = profile {
                SyncRepository::find_profile_for_owner(&txn, owner, profile).await?;
            }
            if profile.is_none() {
                SyncRepository::ensure_default_profile(&txn, owner).await?;
            }
            let root = match &request.remote_subtree_root_id {
                Some(root) => {
                    parse_uuid(root, "remote_subtree_root_invalid", "remoteSubtreeRootId")?
                }
                None => SyncRepository::find_library_root_id(&txn, library.id).await?,
            };
            repo::ensure_root(&txn, library.id, root).await?;
            let existing = repo::binding_for_anchor(&txn, owner, peer, anchor).await?;
            let direction = enum_value(request.direction.unwrap_or(SyncDirection::Bidirectional));
            let enabled = request.enabled.unwrap_or(true);
            let timestamp = now();
            let (mut active, base) = if let Some(old) = existing {
                let reset_base = old.library_id != library.id
                    || old.remote_subtree_root_id != root
                    || old.profile_id != profile;
                if reset_base || old.direction != direction || old.enabled != enabled {
                    repo::clear_binding_state(&txn, &old, reset_base).await?;
                }
                let snapshot = repo::snapshot(&txn, &old)
                    .await?
                    .map(|base| (base.base_clock, base.updated_at.to_rfc3339()));
                (old.into_active_model(), snapshot)
            } else {
                (
                    bindings::ActiveModel {
                        owner_user_id: Set(owner),
                        peer_id: Set(peer),
                        local_anchor_external_id: Set(anchor.clone()),
                        created_at: Set(timestamp),
                        ..Default::default()
                    },
                    None,
                )
            };
            active.library_id = Set(library.id);
            active.profile_id = Set(profile);
            active.remote_subtree_root_id = Set(root);
            active.local_anchor_title = Set(request.local_anchor_title.trim().to_owned());
            active.direction = Set(direction);
            active.enabled = Set(enabled);
            active.updated_at = Set(timestamp);
            let saved = match active.id {
                sea_orm::ActiveValue::NotSet => active.insert(&txn).await,
                _ => active.update(&txn).await,
            }
            .map_err(database_error("save sync binding"))?;
            repo::binding_view(saved, base)
        }
        .await;
        finish_write_txn(txn, result).await
    }

    pub async fn delete_binding(
        &self,
        owner: Uuid,
        id: &str,
    ) -> SyncResult<DeleteSyncBindingResponse> {
        let id = binding_id(id)?;
        let txn = self.begin_owner_txn(owner).await?;
        let result = async {
            let binding = repo::binding(&txn, owner, id, false).await?;
            ensure_normal(
                &SyncRepository::find_library_for_owner(&txn, owner, binding.library_id).await?,
            )?;
            SyncRepository::lock_peer(&txn, binding.peer_id).await?;
            let removed = bindings::Entity::delete_by_id(id)
                .filter(bindings::Column::OwnerUserId.eq(owner))
                .exec(&txn)
                .await
                .map_err(database_error("delete sync binding"))?;
            if removed.rows_affected == 0 {
                return Err(SyncError::BindingNotFound);
            }
            Ok(DeleteSyncBindingResponse {
                deleted: true,
                id: id.to_string(),
            })
        }
        .await;
        finish_write_txn(txn, result).await
    }

    async fn prepare_preview(
        &self,
        owner: Uuid,
        request: &SyncPreviewRequest,
    ) -> SyncResult<PreparedPreview> {
        let id = binding_id(&request.binding_id)?;
        if !request.local_snapshot_complete {
            return Err(invalid(
                "local_snapshot_incomplete",
                "preview requires the complete subtree under the selected anchor",
            ));
        }
        let local = local_snapshot(&request.local_anchor_external_id, &request.local_nodes)?;

        if let Some(policy) = &request.write_policy {
            let identifier = |key: &str| {
                !key.is_empty()
                    && key.len() <= 64
                    && key
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
            };
            if !identifier(&policy.target)
                || policy.preferences.len() > 32
                || !policy.preferences.keys().all(|k| identifier(k))
                || !policy.folder_roles.iter().all(|(id, role)| {
                    identifier(role)
                        && local
                            .get(id)
                            .is_some_and(|node| node.node_type == NodeType::Folder)
                })
            {
                return Err(invalid(
                    "invalid_write_policy",
                    "invalid write policy identifier or folder reference",
                ));
            }
        }

        // Phase 1: load a consistent snapshot under RepeatableRead without taking row locks.
        let read_txn = self
            .begin_owner_txn_with_isolation(owner, Some(IsolationLevel::RepeatableRead))
            .await?;
        let loaded = async {
            let binding = repo::binding(&read_txn, owner, id, false).await?;
            if request.expected_scope.as_ref().is_some_and(|scope| {
                scope.peer_id != binding.peer_id
                    || scope.remote_subtree_root_id != binding.remote_subtree_root_id
            }) {
                return Err(SyncError::PlanStale);
            }
            let library =
                SyncRepository::find_library_for_owner(&read_txn, owner, binding.library_id)
                    .await?;
            ensure_normal(&library)?;
            let peer =
                SyncRepository::find_peer_for_owner(&read_txn, owner, binding.peer_id).await?;
            if binding.local_anchor_external_id != request.local_anchor_external_id {
                return Err(invalid(
                    "local_anchor_mismatch",
                    "the preview anchor must match the current binding",
                ));
            }
            if !binding.enabled {
                return Err(invalid("binding_disabled", "the sync binding is disabled"));
            }
            let profile_id = request
                .profile_id
                .clone()
                .or(binding.profile_id.map(|id| id.to_string()));
            let profile =
                Self::resolve_projection_profile(&read_txn, owner, &peer, profile_id.as_deref())
                    .await?;
            let actor_spoke_id = if let Some(actor) = &request.actor {
                use amagi_db::entities::spokes;
                spokes::Entity::find()
                    .filter(spokes::Column::UserId.eq(owner))
                    .filter(spokes::Column::InstallationId.eq(actor.installation_id))
                    .filter(spokes::Column::ClientApp.eq(&actor.client_app))
                    .one(&read_txn)
                    .await
                    .map_err(database_error("load acting spoke"))?
                    .map(|s| s.id)
            } else {
                peer.spoke_id
            };
            let direction = request
                .direction_override
                .unwrap_or(read_enum(binding.direction.clone())?);
            let remote_clock = SyncRepository::library_head_clock(&read_txn, library.id).await?;
            let remote = repo::remote_snapshot(
                &read_txn,
                &library,
                binding.remote_subtree_root_id,
                profile.id,
            )
            .await?;
            let snapshot = repo::snapshot(&read_txn, &binding).await?;
            let mapped = SyncRepository::list_rebuild_mappings(&read_txn, peer.id).await?;
            let latest_applied = repo::latest_applied_plan(&read_txn, &binding).await?;
            let previous_apply_result = if let Some(previous) = latest_applied.as_ref()
                && previous.status == "applied"
            {
                // A fresh preview can recover after the peer loses an apply response.
                Some(
                    repo::plan_apply_result(&read_txn, owner, previous.id)
                        .await?
                        .ok_or(SyncError::PlanStale)?,
                )
            } else {
                None
            };
            Ok((
                binding,
                library,
                peer,
                profile,
                direction,
                remote_clock,
                remote,
                snapshot,
                mapped,
                latest_applied,
                previous_apply_result,
                actor_spoke_id,
            ))
        }
        .await;
        let (
            binding,
            library,
            peer,
            profile,
            direction,
            remote_clock,
            remote,
            snapshot,
            mut mapped,
            latest_applied,
            previous_apply_result,
            actor_spoke_id,
        ) = finish_read_txn(read_txn, loaded).await?;

        // Phase 2: run reconciliation, merge computation, and JSON encoding off the DB locks.
        let local_for_compute = local;
        let local_anchor = request.local_anchor_external_id.clone();
        let remote_root = binding.remote_subtree_root_id.to_string();
        let library_id = library.id;
        let selection = request.selection.clone();
        let write_policy = request.write_policy.clone();
        let create_metadata = request.create_metadata.clone();
        let observation_scoped_ids = request.observation_scoped_ids;
        let computed_state = tokio::task::spawn_blocking(move || {
            let base_at = snapshot.as_ref().map(|base| base.updated_at);
            let (base_clock, base): (i64, Vec<AcknowledgedNodePair>) =
                if let Some(snapshot) = snapshot {
                    (
                        snapshot.base_clock,
                        if observation_scoped_ids {
                            Vec::new()
                        } else {
                            decode(snapshot.nodes_json)?
                        },
                    )
                } else {
                    (0, Vec::new())
                };
            let base_tree = base
                .iter()
                .map(|node| {
                    let mut remote = node.remote();
                    if remote.parent.as_deref() == Some(remote_root.as_str()) {
                        remote.parent = None;
                    }
                    (node.server_node_id.clone(), remote)
                })
                .collect::<Tree>();
            let mut anchors: Vec<_> = base
                .iter()
                .map(|node| (node.client_external_id.clone(), node.server_node_id.clone()))
                .collect();
            mapped.sort_by_key(|mapping| mapping.server_node_id);
            anchors.extend(
                mapped
                    .into_iter()
                    .filter(|mapping| {
                        mapping.library_id == library_id
                            && (remote
                                .tree
                                .contains_key(&mapping.server_node_id.to_string())
                                || base_tree.contains_key(&mapping.server_node_id.to_string()))
                    })
                    .map(|mapping| {
                        (
                            mapping.client_external_id,
                            mapping.server_node_id.to_string(),
                        )
                    }),
            );
            if let Some(apply_result) = previous_apply_result {
                let applied = decode::<AppliedPlan>(apply_result)?.response;
                anchors.extend(
                    applied
                        .reconciled_mappings
                        .into_iter()
                        .chain(applied.server_created_mappings)
                        .filter(|mapping| remote.tree.contains_key(&mapping.server_node_id))
                        .map(|mapping| (mapping.client_external_id, mapping.server_node_id)),
                );
            }
            if observation_scoped_ids {
                anchors.clear();
            }
            let (matches, wrapper) = reconcile(
                &local_for_compute,
                &remote.tree,
                &base_tree,
                &anchors,
                base_at.is_none() || observation_scoped_ids,
            );
            // A structural container is not a removable wrapper around the binding.
            let wrapper = wrapper.filter(|w| {
                !selection.locked_parent_ids.contains(&local_anchor)
                    && !selection.fixed_node_ids.contains(&w.wrapper_external_id)
                    && !selection.fixed_node_ids.contains(&w.inner_external_id)
            });
            let inputs = MergeInputs {
                write_policy,
                actor_spoke_id,
                selection,
                create_metadata,
                local_anchor,
                remote_root,
                local: local_for_compute,
                remote: remote.tree,
                base,
                base_at,
                previous_applied_plan: latest_applied,
                matches,
                wrapper: wrapper.filter(|_| !observation_scoped_ids),
                root_projection: remote.root_projection,
                hidden_children: remote.hidden_children,
                outside_remote: remote.outside,
                projection: Some(remote.projection),
                rules_hash: remote.rules_hash,
            };
            let resolutions = MergeResolutions::default();
            let computed = merge::build_merge_plan(&inputs, direction, &resolutions);
            Ok::<_, SyncError>((base_clock, inputs, computed))
        })
        .await
        .map_err(|_| SyncError::DatabaseQuery {
            action: "compute sync merge preview",
        })??;
        let (base_clock, inputs, computed) = computed_state;
        Ok(PreparedPreview {
            binding,
            peer_generation: peer.binding_generation,
            profile_id: profile.id,
            direction,
            remote_clock,
            base_clock,
            inputs,
            computed,
        })
    }

    pub async fn preview_summary(
        &self,
        owner: Uuid,
        request: &SyncPreviewRequest,
        query: &crate::PreviewSummaryQuery,
    ) -> SyncResult<crate::PreviewCounts> {
        for _ in 0..PREVIEW_CONSISTENCY_ATTEMPTS {
            let prepared = self.prepare_preview(owner, request).await?;
            let computed = &prepared.computed;
            let changes = computed.server_ops.len() + computed.local_ops.len();
            let conflicts = computed.summary.hard_conflict_count
                - computed.summary.resolved_conflict_count
                + usize::from(computed.wrapper.is_some());
            let mut counts = crate::PreviewCounts {
                planned_changes: changes,
                open_conflicts: conflicts,
                plan_id: None,
            };
            if !query.prepare_if_ready
                || conflicts > 0
                || (changes == 0 && !computed.alignment_changed)
            {
                return Ok(counts);
            }
            if let Some(plan) = self.persist_preview(owner, prepared).await? {
                counts.plan_id = Some(plan.plan_id);
                return Ok(counts);
            }
        }
        Err(SyncError::PlanStale)
    }

    pub async fn preview(
        &self,
        owner: Uuid,
        request: &SyncPreviewRequest,
    ) -> SyncResult<SyncMergePlanResponse> {
        for _ in 0..PREVIEW_CONSISTENCY_ATTEMPTS {
            let prepared = self.prepare_preview(owner, request).await?;
            if let Some(plan) = self.persist_preview(owner, prepared).await? {
                return Ok(plan);
            }
        }
        Err(SyncError::PlanStale)
    }

    async fn persist_preview(
        &self,
        owner: Uuid,
        prepared: PreparedPreview,
    ) -> SyncResult<Option<SyncMergePlanResponse>> {
        let PreparedPreview {
            binding,
            peer_generation,
            profile_id,
            direction,
            remote_clock,
            base_clock,
            inputs,
            computed,
        } = prepared;
        let id = binding.id;
        let status = merge_plan_status(&computed);
        let (inputs, computed, inputs_json, plan_json) = tokio::task::spawn_blocking(move || {
            let inputs_json = encode(&inputs)?;
            let plan_json = encode(&computed)?;
            Ok::<_, SyncError>((inputs, computed, inputs_json, plan_json))
        })
        .await
        .map_err(|_| SyncError::DatabaseQuery {
            action: "encode sync merge plan",
        })??;
        let resolutions_json = encode(&MergeResolutions::default())?;
        // Phase 3: short write transaction that re-locks, checks state consistency, and stores.
        let write_txn = self.begin_owner_txn(owner).await?;
        let persist = async {
            SyncRepository::lock_profile_owner(&write_txn, owner).await?;
            let current_binding = repo::binding(&write_txn, owner, id, false).await?;
            let current_library = SyncRepository::lock_library_for_owner(
                &write_txn,
                owner,
                current_binding.library_id,
                LockType::NoKeyUpdate,
            )
            .await?;
            ensure_normal(&current_library)?;
            SyncRepository::lock_peer(&write_txn, current_binding.peer_id).await?;
            let current_peer =
                SyncRepository::find_peer_for_owner(&write_txn, owner, current_binding.peer_id)
                    .await?;

            let current_binding = repo::binding(&write_txn, owner, id, true).await?;
            if current_binding.library_id != current_library.id
                || current_binding.local_anchor_external_id != binding.local_anchor_external_id
            {
                return Err(invalid(
                    "local_anchor_mismatch",
                    "the preview anchor must match the current binding",
                ));
            }
            if !current_binding.enabled {
                return Err(invalid("binding_disabled", "the sync binding is disabled"));
            }

            let current_clock =
                SyncRepository::lock_library_head_clock(&write_txn, current_library.id).await?;
            let current_snapshot = repo::snapshot(&write_txn, &current_binding).await?;
            let current_latest = repo::latest_applied_plan(&write_txn, &current_binding).await?;
            let profile_consistent =
                SyncRepository::find_enabled_profile_for_owner(&write_txn, owner, profile_id)
                    .await
                    .is_ok()
                    && {
                        let rules =
                            SyncRepository::list_profile_rules(&write_txn, profile_id).await?;
                        hash_json(&ProjectionRules::new(&rules)) == inputs.rules_hash
                    };
            let state_consistent = current_binding.library_id == binding.library_id
                && current_peer.binding_generation == peer_generation
                && current_binding.peer_id == binding.peer_id
                && current_binding.remote_subtree_root_id == binding.remote_subtree_root_id
                && current_binding.direction == binding.direction
                && current_binding.profile_id == binding.profile_id
                && current_clock == remote_clock
                && current_snapshot.as_ref().map_or(0, |base| base.base_clock) == base_clock
                && current_snapshot.as_ref().map(|base| base.updated_at) == inputs.base_at
                && current_latest == inputs.previous_applied_plan
                && profile_consistent;

            if !state_consistent {
                return Ok(None);
            }

            let timestamp = now();
            repo::cleanup_expired_plans(
                &write_txn,
                owner,
                timestamp - Duration::hours(EXPIRED_PLAN_RETENTION_HOURS),
            )
            .await?;
            let plan = plans::ActiveModel {
                binding_generation: Set(current_peer.binding_generation),
                browser_family_snapshot: Set(current_peer.last_observed_browser_family.clone()),
                resolved_name_snapshot: Set(
                    SyncRepository::peer_name(&write_txn, &current_peer).await?
                ),
                owner_user_id: Set(owner),
                binding_id: Set(current_binding.id),
                peer_id: Set(current_peer.id),
                library_id: Set(current_library.id),
                profile_id: Set(profile_id),
                direction: Set(enum_value(direction)),
                base_clock: Set(base_clock),
                remote_clock: Set(remote_clock),
                status: Set(enum_value(status)),
                inputs_json: Set(inputs_json),
                resolutions_json: Set(resolutions_json),
                plan_json: Set(plan_json),
                expires_at: Set(timestamp + Duration::minutes(PLAN_TTL_MINUTES)),
                created_at: Set(timestamp),
                updated_at: Set(timestamp),
                ..Default::default()
            }
            .insert(&write_txn)
            .await
            .map_err(database_error("store sync merge plan"))?;
            Ok(Some(plan_response(
                &plan, &inputs, computed, direction, status,
            )))
        }
        .await;

        finish_write_txn(write_txn, persist).await
    }

    pub async fn peer_tree_output(
        &self,
        owner: Uuid,
        id: &str,
    ) -> SyncResult<crate::PeerTreeOutput> {
        let id = plan_id(id)?;
        let txn = self.begin_owner_txn(owner).await?;
        let result = async {
            let plan = repo::plan(&txn, owner, id, false).await?;
            ensure_normal(
                &SyncRepository::find_library_for_owner(&txn, owner, plan.library_id).await?,
            )?;
            let peer = SyncRepository::find_peer_for_owner(&txn, owner, plan.peer_id).await?;
            if peer.binding_generation != plan.binding_generation {
                return Err(SyncError::PlanStale);
            }
            let applied = read_applied_plan(&plan)?;
            let computed: MergePlan = decode(plan.plan_json)?;
            let anchor_id = computed.effective_local_root;
            let mut ids = computed.local_ids;
            let mut created_mappings = Vec::new();
            let mut occupied = ids.values().cloned().collect::<HashSet<_>>();
            occupied.insert(anchor_id.clone());
            for key in computed
                .local_nodes
                .keys()
                .filter(|key| !ids.contains_key(*key))
                .cloned()
                .collect::<Vec<_>>()
            {
                let server = applied
                    .ids
                    .get(&key)
                    .ok_or(SyncError::PlanStale)?
                    .to_string();
                let mut external = format!("peer:{server}");
                while !occupied.insert(external.clone()) {
                    external.push('_');
                }
                created_mappings.push(crate::LocalCreatedMapping {
                    server_node_id: server,
                    client_external_id: external.clone(),
                });
                ids.insert(key, external);
            }
            let nodes = computed
                .local_nodes
                .into_iter()
                .map(|(key, n)| {
                    Ok(crate::LocalNodeSnapshot {
                        client_external_id: ids.get(&key).ok_or(SyncError::PlanStale)?.clone(),
                        parent_client_external_id: match n.parent {
                            Some(parent) => ids.get(&parent).ok_or(SyncError::PlanStale)?.clone(),
                            None => anchor_id.clone(),
                        },
                        node_type: n.node_type,
                        title: n.title,
                        url: n.url,
                        index: n.index,
                    })
                })
                .collect::<SyncResult<Vec<_>>>()?;
            Ok(crate::PeerTreeOutput {
                nodes,
                created_mappings,
                anchor_id,
                applied_clock: applied.response.new_clock,
            })
        }
        .await;
        finish_read_txn(txn, result).await
    }

    pub async fn get_plan(&self, owner: Uuid, id: &str) -> SyncResult<SyncMergePlanResponse> {
        let id = plan_id(id)?;
        let txn = self.begin_owner_txn(owner).await?;
        let result = async {
            let plan = repo::plan(&txn, owner, id, false).await?;
            ensure_normal(
                &SyncRepository::find_library_for_owner(&txn, owner, plan.library_id).await?,
            )?;
            let direction = read_enum(plan.direction.clone())?;
            let peer = SyncRepository::find_peer_for_owner(&txn, owner, plan.peer_id).await?;
            let status = if peer.binding_generation != plan.binding_generation {
                MergePlanStatus::Expired
            } else {
                current_status(&plan)?
            };
            Ok(plan_response(
                &plan,
                &decode(plan.inputs_json.clone())?,
                decode(plan.plan_json.clone())?,
                direction,
                status,
            ))
        }
        .await;
        finish_read_txn(txn, result).await
    }

    pub async fn resolve_plan(
        &self,
        owner: Uuid,
        id: &str,
        request: &SyncResolvePlanRequest,
    ) -> SyncResult<SyncMergePlanResponse> {
        let id = plan_id(id)?;
        let txn = self.begin_owner_txn(owner).await?;
        let result = async {
            let (library, _, plan) = lock_plan_and_binding(&txn, owner, id).await?;
            ensure_normal(&library)?;
            match current_status(&plan)? {
                MergePlanStatus::Draft | MergePlanStatus::Ready => {}
                MergePlanStatus::Expired => return Err(SyncError::PlanExpired),
                MergePlanStatus::Applied | MergePlanStatus::Acked => {
                    return Err(SyncError::PlanStale);
                }
            }
            let inputs = decode(plan.inputs_json.clone())?;
            let previous = decode(plan.plan_json.clone())?;
            let mut resolutions = decode(plan.resolutions_json.clone())?;
            let direction = read_enum(plan.direction.clone())?;
            let computed = merge::resolve_merge_conflicts(
                &inputs,
                direction,
                &previous,
                &mut resolutions,
                request,
            )?;
            let status = merge_plan_status(&computed);
            let response = plan_response_metadata(&plan, &inputs, &computed, direction, status);
            let mut active = plan.into_active_model();
            active.status = Set(enum_value(status));
            active.resolutions_json = Set(encode(&resolutions)?);
            active.plan_json = Set(encode(&computed)?);
            active.updated_at = Set(now());
            active
                .update(&txn)
                .await
                .map_err(database_error("update sync merge plan"))?;
            Ok(SyncMergePlanResponse {
                items: computed.items,
                ..response
            })
        }
        .await;
        finish_write_txn(txn, result).await
    }

    pub async fn apply_plan(
        &self,
        owner: Uuid,
        id: &str,
        request: &SyncApplyRequest,
    ) -> SyncResult<SyncApplyResponse> {
        if !request.confirm {
            return Err(SyncError::ConfirmationRequired);
        }
        let id = plan_id(id)?;
        let txn = self.begin_owner_txn(owner).await?;
        let result = async {
            // Keep projection rules stable through cloud mutation.
            SyncRepository::lock_profile_owner(&txn, owner).await?;
            let (library, binding, plan) = lock_plan_and_binding(&txn, owner, id).await?;
            ensure_normal(&library)?;
            match current_status(&plan)? {
                MergePlanStatus::Applied | MergePlanStatus::Acked => {
                    return Ok(read_applied_plan(&plan)?.response);
                }
                MergePlanStatus::Expired => return Err(SyncError::PlanExpired),
                MergePlanStatus::Draft => return Err(SyncError::PlanHasUnresolvedConflicts),
                MergePlanStatus::Ready => {}
            }
            let inputs: MergeInputs = decode(plan.inputs_json.clone())?;
            let computed: MergePlan = decode(plan.plan_json.clone())?;
            let snapshot = repo::snapshot(&txn, &binding).await?;
            let rules = SyncRepository::list_profile_rules(&txn, plan.profile_id).await?;
            SyncRepository::find_enabled_profile_for_owner(&txn, owner, plan.profile_id).await?;
            if !binding.enabled
                || binding.local_anchor_external_id != inputs.local_anchor
                || binding.remote_subtree_root_id.to_string() != inputs.remote_root
                || snapshot.as_ref().map_or(0, |base| base.base_clock) != plan.base_clock
                || snapshot.as_ref().map(|base| base.updated_at) != inputs.base_at
                || SyncRepository::library_head_clock(&txn, library.id).await? != plan.remote_clock
                || inputs.rules_hash != hash_json(&ProjectionRules::new(&rules))
                || repo::latest_applied_plan(&txn, &binding).await? != inputs.previous_applied_plan
            {
                return Err(SyncError::PlanStale);
            }
            if let Some(anchor) = &computed.updated_anchor
                && repo::binding_for_anchor(&txn, owner, binding.peer_id, anchor)
                    .await?
                    .is_some_and(|existing| existing.id != binding.id)
            {
                return Err(invalid(
                    "local_anchor_already_bound",
                    "the new local anchor already belongs to a binding",
                ));
            }
            let bookmark_txn = self.bookmarks.bind_txn(&txn, owner);
            let mut ids = BTreeMap::new();
            for key in computed
                .server_nodes
                .keys()
                .chain(computed.local_nodes.keys())
                .chain(computed.server_ops.iter().map(|op| &op.key))
                .chain(computed.local_ops.iter().map(|op| &op.key))
            {
                if let Some(server) = key.strip_prefix("server:") {
                    ids.insert(
                        key.clone(),
                        server.parse().map_err(|_| SyncError::PlanStale)?,
                    );
                }
            }
            let root = binding.remote_subtree_root_id;
            let parent_id = |parent: Option<&String>, ids: &BTreeMap<String, Uuid>| {
                parent
                    .map(|parent| ids.get(parent).copied().ok_or(SyncError::PlanStale))
                    .unwrap_or(Ok(root))
            };
            let mut locked_ops = Vec::with_capacity(computed.server_ops.len());
            let mut restored_ids = Vec::new();
            for op in &computed.server_ops {
                let node = &op.node;
                let sort_key = Some(node.sort_key.clone());
                let title = Some(node.title.clone());
                let url = node.url.clone();
                match op.kind {
                    LocalApplyKind::Create if op.key.starts_with("server:") => {
                        let id = ids[&op.key];
                        let parent = parent_id(node.parent.as_ref(), &ids)?;
                        restored_ids.push(id);
                        locked_ops.push(LockedLibraryOp::RestoreStaged {
                            node_id: id,
                            parent_id: parent,
                            title: node.title.clone(),
                            url,
                            url_normalized: node.url_normalized.clone(),
                            sort_key: node.sort_key.clone(),
                        });
                    }
                    LocalApplyKind::Create => {
                        let parent = parent_id(node.parent.as_ref(), &ids)?;
                        let new_id = Uuid::now_v7();
                        ids.insert(op.key.clone(), new_id);
                        locked_ops.push(LockedLibraryOp::Create {
                            meta: computed
                                .local_ids
                                .get(&op.key)
                                .and_then(|id| inputs.create_metadata.get(id))
                                .cloned(),
                            node_id: new_id,
                            parent_id: parent,
                            request: CreateNodeRequest {
                                node_type: node.node_type,
                                parent_id: Some(parent),
                                title: node.title.clone(),
                                url,
                                sort_key,
                            },
                        });
                    }
                    LocalApplyKind::Update => {
                        locked_ops.push(LockedLibraryOp::Update {
                            node_id: ids[&op.key],
                            request: UpdateNodeRequest {
                                title,
                                url,
                                sort_key: None,
                            },
                        });
                    }
                    LocalApplyKind::Move => {
                        locked_ops.push(LockedLibraryOp::Move {
                            node_id: ids[&op.key],
                            request: MoveNodeRequest {
                                parent_id: parent_id(node.parent.as_ref(), &ids)?,
                                sort_key,
                            },
                        });
                    }
                    LocalApplyKind::Delete => {
                        locked_ops.push(LockedLibraryOp::Delete {
                            node_id: ids[&op.key],
                        });
                    }
                }
            }
            if !restored_ids.is_empty() {
                let deleted_count = bookmark_nodes::Entity::find()
                    .filter(bookmark_nodes::Column::LibraryId.eq(library.id))
                    .filter(bookmark_nodes::Column::Id.is_in(restored_ids.iter().copied()))
                    .filter(bookmark_nodes::Column::IsDeleted.eq(true))
                    .count(&txn)
                    .await
                    .map_err(database_error("verify staged sync node restorations"))?;
                if deleted_count as usize != restored_ids.len() {
                    return Err(SyncError::PlanStale);
                }
            }
            bookmark_txn
                .apply_locked_library_ops(library.id, &locked_ops)
                .await
                .map_err(map_bookmark_error)?;
            let new_clock = SyncRepository::library_head_clock(&txn, library.id).await?;
            let applied = AppliedPlan {
                response: apply_response(&plan, &inputs, &computed, &ids, new_clock)?,
                ids,
                ack: None,
            };
            if let Some(anchor) = &computed.updated_anchor {
                repo::reanchor(
                    &txn,
                    binding,
                    anchor.clone(),
                    inputs.local[anchor].title.clone(),
                )
                .await?;
            }
            audit(&txn, &plan, inputs.actor_spoke_id, "sync.apply", new_clock).await?;
            let mut active = plan.into_active_model();
            active.status = Set(enum_value(MergePlanStatus::Applied));
            active.applied_at = Set(Some(now()));
            active.apply_result_json = Set(Some(encode(&applied)?));
            active
                .update(&txn)
                .await
                .map_err(database_error("store sync merge apply result"))?;
            Ok(applied.response)
        }
        .await;
        finish_write_txn(txn, result).await
    }

    pub async fn ack_plan(
        &self,
        owner: Uuid,
        id: &str,
        request: &SyncAckPlanRequest,
    ) -> SyncResult<SyncAckPlanResponse> {
        let id = plan_id(id)?;
        let txn = self.begin_owner_txn(owner).await?;
        let result = async {
            let (library, binding, plan) = lock_plan_and_binding(&txn, owner, id).await?;
            ensure_normal(&library)?;
            match current_status(&plan)? {
                MergePlanStatus::Applied | MergePlanStatus::Acked => {}
                MergePlanStatus::Expired => return Err(SyncError::PlanExpired),
                _ => return Err(SyncError::PlanStale),
            }
            let mut applied = read_applied_plan(&plan)?;
            if request.applied_clock != applied.response.new_clock {
                return Err(invalid(
                    "applied_clock_mismatch",
                    "appliedClock must match the stored apply response",
                ));
            }
            if let Some(ack) = applied.ack {
                return Ok(ack);
            }
            if repo::latest_applied_plan(&txn, &binding)
                .await?
                .is_none_or(|latest| latest.id != plan.id)
            {
                return Err(SyncError::PlanStale);
            }
            let inputs: MergeInputs = decode(plan.inputs_json.clone())?;
            let computed: MergePlan = decode(plan.plan_json.clone())?;
            if !binding.enabled
                || binding.remote_subtree_root_id.to_string() != inputs.remote_root
                || binding.local_anchor_external_id
                    != *computed
                        .updated_anchor
                        .as_ref()
                        .unwrap_or(&inputs.local_anchor)
            {
                return Err(SyncError::PlanStale);
            }
            let final_local = local_snapshot(
                &binding.local_anchor_external_id,
                &request.final_local_nodes,
            )?;
            let (final_ids, nodes) =
                ack_state(&inputs, &computed, &applied, &final_local, request)?;
            let old_mappings = SyncRepository::list_rebuild_mappings(&txn, binding.peer_id).await?;
            let current_scope = inputs
                .remote
                .keys()
                .chain(inputs.base.iter().map(|node| &node.server_node_id))
                .collect::<HashSet<_>>();
            let final_by_local = final_ids
                .iter()
                .map(|(server, local)| (local, *server))
                .collect::<HashMap<_, _>>();
            let mut pruned = BTreeSet::new();
            let mut displaced_ids = Vec::new();
            for mapping in old_mappings {
                let id = mapping.server_node_id;
                let id_str = id.to_string();
                let overlaps = final_by_local
                    .get(&mapping.client_external_id)
                    .is_some_and(|server| *server != id);
                if overlaps && !current_scope.contains(&id_str) {
                    displaced_ids.push(id);
                } else if current_scope.contains(&id_str)
                    && !inputs.outside_remote.contains(&id_str)
                    && inputs
                        .remote
                        .get(&id_str)
                        .is_none_or(|node| node.projection != Projection::Exclude)
                {
                    pruned.insert(id);
                }
            }
            if !displaced_ids.is_empty() {
                let has_live_displaced = bookmark_nodes::Entity::find()
                    .filter(bookmark_nodes::Column::Id.is_in(displaced_ids.iter().copied()))
                    .filter(bookmark_nodes::Column::IsDeleted.eq(false))
                    .select_only()
                    .column(bookmark_nodes::Column::Id)
                    .into_tuple::<Uuid>()
                    .one(&txn)
                    .await
                    .map_err(database_error("check displaced sync mapping"))?
                    .is_some();
                if has_live_displaced {
                    return Err(invalid(
                        "mapping_already_exists",
                        "a native ID belongs to a node outside the binding",
                    ));
                }
                pruned.extend(displaced_ids);
            }
            let ids = final_ids
                .iter()
                .map(|(id, local)| (*id, local.as_str()))
                .collect::<Vec<_>>();
            SyncRepository::reconcile_mappings(
                &txn,
                binding.peer_id,
                &pruned.into_iter().collect::<Vec<_>>(),
                &ids,
            )
            .await?;
            repo::save_snapshot(&txn, &binding, request.applied_clock, &nodes).await?;
            let cursor = SyncRepository::upsert_cursor(
                &txn,
                binding.peer_id,
                binding.library_id,
                request.applied_clock,
            )
            .await?;
            let ack = SyncAckPlanResponse {
                acked: true,
                base_clock: request.applied_clock,
                cursor: cursor_view(cursor),
            };
            applied.ack = Some(ack.clone());
            audit(
                &txn,
                &plan,
                inputs.actor_spoke_id,
                "sync.ack",
                request.applied_clock,
            )
            .await?;
            let mut active = plan.into_active_model();
            active.status = Set(enum_value(MergePlanStatus::Acked));
            active.apply_result_json = Set(Some(encode(&applied)?));
            active.updated_at = Set(now());
            active
                .update(&txn)
                .await
                .map_err(database_error("store sync merge acknowledgement"))?;
            Ok(ack)
        }
        .await;
        finish_write_txn(txn, result).await
    }
}

fn peer_id(id: &str) -> SyncResult<Uuid> {
    parse_uuid(id, "peer_id_invalid", "peerId")
}

fn library_id(id: &str) -> SyncResult<Uuid> {
    parse_uuid(id, "library_id_invalid", "libraryId")
}

fn binding_id(id: &str) -> SyncResult<Uuid> {
    parse_uuid(id, "binding_id_invalid", "bindingId")
}

fn plan_id(id: &str) -> SyncResult<Uuid> {
    parse_uuid(id, "plan_id_invalid", "planId")
}

fn ensure_normal(library: &libraries::Model) -> SyncResult<()> {
    if library.kind == LibraryKind::Vault.as_str() {
        Err(SyncError::UnsupportedVaultSync)
    } else {
        Ok(())
    }
}

async fn lock_plan_and_binding(
    txn: &DatabaseTransaction,
    owner: Uuid,
    id: Uuid,
) -> SyncResult<(libraries::Model, bindings::Model, plans::Model)> {
    let keys = repo::plan_lock_keys(txn, owner, id).await?;
    let library =
        SyncRepository::lock_library_for_owner(txn, owner, keys.library_id, LockType::NoKeyUpdate)
            .await?;
    SyncRepository::lock_peer(txn, keys.peer_id).await?;
    let binding = repo::binding(txn, owner, keys.binding_id, true)
        .await
        .map_err(|error| {
            if matches!(error, SyncError::BindingNotFound) {
                SyncError::PlanNotFound
            } else {
                error
            }
        })?;
    let plan = repo::plan(txn, owner, id, true).await?;
    let peer = SyncRepository::find_peer_for_owner(txn, owner, plan.peer_id).await?;
    if peer.binding_generation != plan.binding_generation {
        return Err(SyncError::PlanStale);
    }
    Ok((library, binding, plan))
}

fn current_status(plan: &plans::Model) -> SyncResult<MergePlanStatus> {
    let status = read_enum(plan.status.clone())?;
    if matches!(status, MergePlanStatus::Draft | MergePlanStatus::Ready) && plan.expires_at <= now()
    {
        Ok(MergePlanStatus::Expired)
    } else {
        Ok(status)
    }
}

fn merge_plan_status(computed: &MergePlan) -> MergePlanStatus {
    if computed.summary.hard_conflict_count > computed.summary.resolved_conflict_count {
        MergePlanStatus::Draft
    } else {
        MergePlanStatus::Ready
    }
}

fn plan_response(
    plan: &plans::Model,
    inputs: &MergeInputs,
    computed: MergePlan,
    direction: SyncDirection,
    status: MergePlanStatus,
) -> SyncMergePlanResponse {
    let metadata = plan_response_metadata(plan, inputs, &computed, direction, status);
    SyncMergePlanResponse {
        items: computed.items,
        ..metadata
    }
}

fn plan_response_metadata(
    plan: &plans::Model,
    inputs: &MergeInputs,
    computed: &MergePlan,
    direction: SyncDirection,
    status: MergePlanStatus,
) -> SyncMergePlanResponse {
    SyncMergePlanResponse {
        write_policy: inputs.write_policy.clone(),
        plan_id: plan.id.to_string(),
        binding_id: plan.binding_id.to_string(),
        library_id: plan.library_id.to_string(),
        profile_id: plan.profile_id.to_string(),
        direction,
        status,
        base_clock: plan.base_clock,
        remote_clock: plan.remote_clock,
        is_initial_reconcile: inputs.base_at.is_none(),
        expires_at: plan.expires_at.to_rfc3339(),
        summary: computed.summary.clone(),
        wrapper_root_suggestion: computed.wrapper.clone(),
        items: Vec::new(),
    }
}

fn read_applied_plan(plan: &plans::Model) -> SyncResult<AppliedPlan> {
    decode(plan.apply_result_json.clone().ok_or(SyncError::PlanStale)?)
}

fn apply_response(
    plan: &plans::Model,
    inputs: &MergeInputs,
    computed: &MergePlan,
    ids: &BTreeMap<String, Uuid>,
    new_clock: i64,
) -> SyncResult<SyncApplyResponse> {
    let created = computed
        .server_ops
        .iter()
        .filter(|op| op.kind == LocalApplyKind::Create && op.key.starts_with("local:"))
        .map(|op| op.key.as_str())
        .collect::<HashSet<_>>();
    let mut server_created_mappings = Vec::new();
    let mut reconciled_mappings = Vec::new();
    for (key, external) in &computed.local_ids {
        if let Some(node) = computed.server_nodes.get(key)
            && node.projection != Projection::Exclude
            && computed.local_nodes.contains_key(key)
        {
            let mapping = PeerNodeMappingView {
                peer_id: plan.peer_id.to_string(),
                server_node_id: ids[key].to_string(),
                client_external_id: external.clone(),
            };
            if created.contains(key.as_str()) {
                server_created_mappings.push(mapping)
            } else {
                reconciled_mappings.push(mapping)
            }
        }
    }
    let local_apply_ops = computed
        .local_ops
        .iter()
        .enumerate()
        .map(|(index, op)| {
            let node = &op.node;
            let server_node_id = match ids.get(&op.key) {
                Some(id) => id.to_string(),
                None if op.kind != LocalApplyKind::Create
                    && computed.local_ids.contains_key(&op.key) =>
                {
                    use sha2::{Digest, Sha256};
                    let bytes: [u8; 16] = Sha256::digest(format!("{}:{}", plan.id, op.key))[..16]
                        .try_into()
                        .expect("SHA-256 digest has 32 bytes");
                    uuid::Builder::from_custom_bytes(bytes)
                        .into_uuid()
                        .to_string()
                }
                None => return Err(SyncError::PlanStale),
            };
            let (parent_server_node_id, parent_client_external_id) =
                match (op.kind, node.parent.as_ref()) {
                    (LocalApplyKind::Delete, _) => (None, None),
                    (_, Some(parent)) => (
                        ids.get(parent).map(Uuid::to_string),
                        computed.local_ids.get(parent).cloned(),
                    ),
                    (_, None) => (
                        Some(inputs.remote_root.clone()),
                        Some(
                            computed
                                .updated_anchor
                                .as_ref()
                                .unwrap_or(&inputs.local_anchor)
                                .clone(),
                        ),
                    ),
                };
            Ok(LocalApplyOp {
                op_id: format!("op:{}", index + 1),
                kind: op.kind,
                phase: op.kind.phase(),
                server_node_id,
                client_external_id: computed.local_ids.get(&op.key).cloned(),
                parent_server_node_id,
                parent_client_external_id,
                node_type: node.node_type,
                title: node.title.clone(),
                url: node.url.clone(),
                target_index: if op.kind == LocalApplyKind::Delete {
                    0
                } else {
                    node.index
                },
            })
        })
        .collect::<SyncResult<Vec<_>>>()?;
    Ok(SyncApplyResponse {
        applied: true,
        plan_id: plan.id.to_string(),
        binding_id: plan.binding_id.to_string(),
        new_clock,
        updated_local_anchor_external_id: computed.updated_anchor.clone(),
        server_created_mappings,
        reconciled_mappings,
        local_apply_ops,
    })
}

fn ack_state(
    inputs: &MergeInputs,
    computed: &MergePlan,
    applied: &AppliedPlan,
    final_local: &Tree,
    request: &SyncAckPlanRequest,
) -> SyncResult<(BTreeMap<Uuid, String>, Vec<AcknowledgedNodePair>)> {
    let mismatch = || {
        invalid(
            "final_local_snapshot_invalid",
            "finalLocalNodes and localCreatedMappings must reflect the applied plan",
        )
    };
    let mut ids = computed.local_ids.clone();
    let creates = applied
        .response
        .local_apply_ops
        .iter()
        .filter(|op| op.kind == LocalApplyKind::Create)
        .map(|op| op.server_node_id.as_str())
        .collect::<HashSet<_>>();
    let mut supplied = HashSet::new();
    let mut external_ids = ids
        .values()
        .filter(|id| final_local.contains_key(*id))
        .cloned()
        .collect::<HashSet<_>>();
    let by_server = applied
        .ids
        .iter()
        .map(|(key, id)| (id.to_string(), key))
        .collect::<HashMap<_, _>>();
    for mapping in &request.local_created_mappings {
        if !creates.contains(mapping.server_node_id.as_str())
            || !supplied.insert(mapping.server_node_id.as_str())
            || !external_ids.insert(mapping.client_external_id.clone())
            || !final_local.contains_key(&mapping.client_external_id)
        {
            return Err(mismatch());
        }
        ids.insert(
            by_server[&mapping.server_node_id].clone(),
            mapping.client_external_id.clone(),
        );
    }
    if supplied != creates || final_local.len() != computed.local_nodes.len() {
        return Err(mismatch());
    }
    for op in &computed.local_ops {
        if op.kind == LocalApplyKind::Delete
            && ids
                .get(&op.key)
                .is_some_and(|id| final_local.contains_key(id))
        {
            return Err(mismatch());
        }
    }

    let mut mappings = BTreeMap::new();
    let hashes = fingerprints(&computed.server_nodes);
    let relative_root = &computed.effective_local_root;
    let parent_server = |parent: Option<&String>| {
        parent.and_then(|parent| applied.ids.get(parent).map(Uuid::to_string))
    };
    let mut nodes = Vec::new();
    for (key, expected) in &computed.local_nodes {
        let Some((external, actual)) = ids
            .get(key)
            .and_then(|external| final_local.get(external).map(|actual| (external, actual)))
        else {
            return Err(mismatch());
        };
        let expected_parent = expected
            .parent
            .as_ref()
            .and_then(|parent| ids.get(parent))
            .map(String::as_str);
        if actual.node_type != expected.node_type
            || actual.title != expected.title
            || actual.url != expected.url
            || actual.index != expected.index
            || actual.parent.as_deref() != expected_parent
        {
            return Err(mismatch());
        }
        let Some(remote) = computed
            .server_nodes
            .get(key)
            .filter(|node| node.projection != Projection::Exclude)
        else {
            continue;
        };
        let server = applied.ids[key];
        let hash = &hashes[key.as_str()];
        let mut local = actual.clone();
        local.parent = if actual.parent.as_ref() == Some(relative_root) {
            None
        } else {
            parent_server(expected.parent.as_ref())
        };
        let parent = parent_server(remote.parent.as_ref()).or(Some(inputs.remote_root.clone()));
        mappings.insert(server, external.clone());
        nodes.push(AcknowledgedNodePair {
            server_node_id: server.to_string(),
            client_external_id: external.clone(),
            parent_server_node_id: parent,
            node_type: remote.node_type,
            title: remote.title.clone(),
            url: remote.url.clone(),
            url_normalized: remote.url_normalized.clone(),
            sort_key: remote.sort_key.clone(),
            content_hash: hash.exact.clone(),
            subtree_hash: (remote.node_type == NodeType::Folder).then(|| hash.exact.clone()),
            index: remote.index,
            local,
        });
    }
    Ok((mappings, nodes))
}

async fn audit(
    txn: &DatabaseTransaction,
    plan: &plans::Model,
    actor_spoke_id: Option<Uuid>,
    action: &'static str,
    clock: i64,
) -> SyncResult<()> {
    let peer = SyncRepository::find_peer_for_owner(txn, plan.owner_user_id, plan.peer_id).await?;
    SyncRepository::audit_peer_operation(
        txn,
        plan.owner_user_id,
        &peer,
        actor_spoke_id,
        plan.library_id,
        action,
        json!({ "planId": plan.id, "bindingId": plan.binding_id, "clock": clock }),
    )
    .await
}
