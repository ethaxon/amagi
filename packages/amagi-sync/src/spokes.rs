use std::collections::HashMap;

use amagi_db::entities::spokes;
use sea_orm::DatabaseTransaction;
use uuid::Uuid;

use crate::{
    SyncResult,
    model::{
        LibraryCursorDetailView, MatchedSyncProfileView, SpokeDetailView, SyncPeerDetailView,
        SyncPeerWithSpokeView,
    },
    policy::matching_profiles,
    repository::{SyncRepository, cursor_view, peer_view, spoke_view},
    service::{SyncService, finish_read_txn},
};

fn assign_metadata(
    active: &mut amagi_db::entities::sync_peers::ActiveModel,
    metadata: crate::PeerMetadata,
) -> SyncResult<()> {
    fn text(value: Option<String>, limit: usize) -> SyncResult<Option<String>> {
        let value = value.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty());
        if value.as_ref().is_some_and(|s| s.chars().count() > limit) {
            return Err(crate::SyncError::InvalidRequest {
                code: "peer_metadata_invalid",
                message: "Peer metadata exceeds the field length limit".into(),
            });
        }
        Ok(value)
    }
    active.declared_browser = sea_orm::Set(text(metadata.declared_browser, 80)?);
    active.profile_label = sea_orm::Set(text(metadata.profile_label, 80)?);
    active.device_label = sea_orm::Set(text(metadata.device_label, 80)?);
    active.notes = sea_orm::Set(text(metadata.notes, 2048)?);
    Ok(())
}

impl SyncService {
    pub async fn create_peer(
        &self,
        owner: Uuid,
        request: crate::CreatePeerRequest,
    ) -> SyncResult<crate::SyncPeerView> {
        use sea_orm::{ActiveModelTrait, Set};
        let name = request.name.trim();
        if name.is_empty() || name.chars().count() > 80 {
            return Err(crate::SyncError::InvalidRequest {
                code: "peer_name_invalid",
                message: "Peer name must contain 1 to 80 characters".into(),
            });
        }
        let mut active = amagi_db::entities::sync_peers::ActiveModel {
            id: Set(Uuid::now_v7()),
            owner_user_id: Set(owner),
            transient: Set(request.transient),
            custom_name: Set(Some(name.into())),
            last_known_name: Set(name.into()),
            last_observed_browser_family: Set("unknown".into()),
            ..Default::default()
        };
        assign_metadata(&mut active, request.metadata)?;
        let txn = self.begin_owner_txn(owner).await?;
        let result =
            active
                .insert(&txn)
                .await
                .map(peer_view)
                .map_err(|_| crate::SyncError::DatabaseQuery {
                    action: "create peer",
                });
        crate::service::finish_write_txn(txn, result).await
    }

    pub async fn update_peer(
        &self,
        owner: Uuid,
        id: Uuid,
        command: crate::UpdatePeerRequest,
    ) -> SyncResult<()> {
        use crate::{SyncError, UpdatePeerRequest, service::finish_write_txn};
        use amagi_db::entities::sync_peers;
        use sea_orm::{
            ActiveModelTrait, ColumnTrait, EntityTrait, IntoActiveModel, QueryFilter, QuerySelect,
            QueryTrait, Set,
        };
        let txn = self.begin_owner_txn(owner).await?;
        let result = async {
            SyncRepository::lock_profile_owner(&txn, owner).await?;
            let peer = SyncRepository::find_peer_for_owner(&txn, owner, id).await?;
            SyncRepository::lock_peer(&txn, id).await?;
            if peer.transient {
                return Err(SyncError::InvalidRequest {
                    code: "transient_peer",
                    message: "A one-time peer cannot be edited or bound".into(),
                });
            }
            let mut active = peer.clone().into_active_model();
            match command {
                UpdatePeerRequest::Rename { name } => {
                    let name = name.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty());
                    if name.as_ref().is_some_and(|s| s.chars().count() > 80) {
                        return Err(SyncError::InvalidRequest {
                            code: "peer_name_invalid",
                            message: "Peer name exceeds 80 characters".into(),
                        });
                    }
                    active.custom_name = Set(name);
                }
                UpdatePeerRequest::SetMetadata { name, metadata } => {
                    if let Some(name) = name {
                        let name = name.trim();
                        if name.is_empty() || name.chars().count() > 80 {
                            return Err(SyncError::InvalidRequest {
                                code: "peer_name_invalid",
                                message: "Peer name must contain 1 to 80 characters".into(),
                            });
                        }
                        active.custom_name = Set(Some(name.to_owned()));
                    }
                    assign_metadata(&mut active, metadata)?
                }
                UpdatePeerRequest::Detach => {
                    if let Some(id) = peer.spoke_id {
                        let spoke = SyncRepository::find_spoke_for_owner(&txn, owner, id).await?;
                        active.last_known_name = Set(spoke.display_name().to_owned());
                        active.spoke_id = Set(None);
                        active.local_store_key = Set(None);
                        active.binding_generation = Set(peer.binding_generation + 1);
                    }
                }
                UpdatePeerRequest::Rebind {
                    spoke_id,
                    local_store_key,
                } => {
                    if local_store_key.trim().is_empty() || local_store_key.len() > 256 {
                        return Err(SyncError::InvalidRequest {
                            code: "local_store_key_invalid",
                            message: "Invalid local store key".into(),
                        });
                    }
                    let spoke = SyncRepository::find_spoke_for_owner(&txn, owner, spoke_id).await?;
                    if spoke.client_app != "amagi-extension"
                        || sync_peers::Entity::find()
                            .filter(sync_peers::Column::SpokeId.eq(spoke.id))
                            .filter(sync_peers::Column::LocalStoreKey.eq(&local_store_key))
                            .filter(sync_peers::Column::Id.ne(id))
                            .one(&txn)
                            .await
                            .map_err(|_| SyncError::DatabaseQuery {
                                action: "check peer binding",
                            })?
                            .is_some()
                    {
                        return Err(SyncError::InvalidRequest {
                            code: "peer_binding_invalid",
                            message: "Spoke cannot bind this store".into(),
                        });
                    }
                    if peer.spoke_id != Some(spoke.id)
                        || peer.local_store_key.as_ref() != Some(&local_store_key)
                    {
                        active.binding_generation = Set(peer.binding_generation + 1);
                    }
                    active.spoke_id = Set(Some(spoke.id));
                    active.local_store_key = Set(Some(local_store_key));
                    active.last_known_name = Set(spoke.display_name().to_owned());
                }
            }
            if active.binding_generation.as_ref() != &peer.binding_generation {
                use amagi_db::entities::{
                    peer_node_mappings, sync_binding_observations, sync_peer_bindings,
                };
                sync_binding_observations::Entity::delete_many()
                    .filter(
                        sync_binding_observations::Column::BindingId.in_subquery(
                            sync_peer_bindings::Entity::find()
                                .filter(sync_peer_bindings::Column::PeerId.eq(id))
                                .select_only()
                                .column(sync_peer_bindings::Column::Id)
                                .into_query(),
                        ),
                    )
                    .exec(&txn)
                    .await
                    .map_err(|_| SyncError::DatabaseQuery {
                        action: "invalidate peer observations",
                    })?;
                peer_node_mappings::Entity::delete_many()
                    .filter(peer_node_mappings::Column::PeerId.eq(id))
                    .exec(&txn)
                    .await
                    .map_err(|_| SyncError::DatabaseQuery {
                        action: "invalidate native node mappings",
                    })?;
            }
            active
                .update(&txn)
                .await
                .map_err(|_| SyncError::DatabaseQuery {
                    action: "update peer",
                })?;
            Ok(())
        }
        .await;
        finish_write_txn(txn, result).await
    }

    pub async fn list_spokes(&self, owner_user_id: Uuid) -> SyncResult<Vec<SpokeDetailView>> {
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            let spokes = SyncRepository::list_spokes(&txn, owner_user_id).await?;
            let peers = peer_details(&txn, owner_user_id, &spokes).await?;
            let mut by_spoke = HashMap::<_, Vec<_>>::new();
            for view in peers {
                by_spoke
                    .entry(view.detail.peer.spoke_id.clone())
                    .or_default()
                    .push(view.detail);
            }

            Ok(spokes
                .into_iter()
                .map(|spoke| SpokeDetailView {
                    sync_peers: by_spoke
                        .remove(&Some(spoke.id.to_string()))
                        .unwrap_or_default(),
                    created_at: spoke.created_at.to_rfc3339(),
                    spoke: spoke_view(spoke),
                })
                .collect())
        }
        .await;
        finish_read_txn(txn, result).await
    }

    pub async fn list_sync_peers(
        &self,
        owner_user_id: Uuid,
    ) -> SyncResult<Vec<SyncPeerWithSpokeView>> {
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            let spokes = SyncRepository::list_spokes(&txn, owner_user_id).await?;
            peer_details(&txn, owner_user_id, &spokes).await
        }
        .await;
        finish_read_txn(txn, result).await
    }
}

async fn peer_details(
    txn: &DatabaseTransaction,
    owner_user_id: Uuid,
    spokes: &[spokes::Model],
) -> SyncResult<Vec<SyncPeerWithSpokeView>> {
    let peers = SyncRepository::list_sync_peers(txn, owner_user_id).await?;
    if peers.is_empty() {
        return Ok(Vec::new());
    }
    let spokes = spokes
        .iter()
        .map(|spoke| (spoke.id, spoke))
        .collect::<HashMap<_, _>>();
    let profiles = SyncRepository::list_enabled_profiles_for_owner(txn, owner_user_id).await?;
    let targets = SyncRepository::profile_targets_for_owner(txn, owner_user_id).await?;
    let mut open_counts = SyncRepository::open_conflict_counts(txn, owner_user_id).await?;
    let mut cursors_by_peer = HashMap::<_, Vec<_>>::new();
    let cursors = SyncRepository::list_cursors_for_owner(txn, owner_user_id).await?;
    if !cursors.is_empty() {
        let libraries = SyncRepository::list_libraries_for_owner(txn, owner_user_id)
            .await?
            .into_iter()
            .map(|library| (library.id, library.name))
            .collect::<HashMap<_, _>>();
        let heads = SyncRepository::list_library_heads_for_owner(txn, owner_user_id).await?;
        for cursor in cursors {
            if let (Some(library_name), Some(library_head_clock)) = (
                libraries.get(&cursor.library_id),
                heads.get(&cursor.library_id),
            ) {
                cursors_by_peer
                    .entry(cursor.peer_id)
                    .or_default()
                    .push(LibraryCursorDetailView {
                        cursor: cursor_view(cursor),
                        library_name: library_name.clone(),
                        library_head_clock: *library_head_clock,
                    });
            }
        }
    }

    Ok(peers
        .into_iter()
        .map(|peer| {
            let spoke = peer.spoke_id.and_then(|id| spokes.get(&id).copied());
            let resolved = peer.resolved_name(spoke).to_owned();
            let profiles = matching_profiles(&profiles, &targets, spoke, &peer);
            let matched_profiles = profiles
                .into_iter()
                .enumerate()
                .map(|(index, profile)| MatchedSyncProfileView {
                    id: profile.id.to_string(),
                    name: profile.name.clone(),
                    enabled: profile.enabled,
                    is_selected_default: index == 0,
                })
                .collect();
            let detail = SyncPeerDetailView {
                display_name: resolved.clone(),
                display_alias: peer
                    .custom_name
                    .clone()
                    .or_else(|| spoke.and_then(|s| s.display_alias.clone())),
                open_conflict_count: open_counts.remove(&peer.id).unwrap_or_default(),
                cursors: cursors_by_peer.remove(&peer.id).unwrap_or_default(),
                peer: peer_view(peer),
                matched_profiles,
            };
            SyncPeerWithSpokeView {
                detail,
                spoke_name: spoke.map(|s| s.display_name().to_owned()),
                spoke_type: spoke.map_or("unknown", |s| &s.spoke_type).to_owned(),
                platform: spoke.map_or("unknown", |s| &s.platform).to_owned(),
                trust_level: spoke.map_or("unknown", |s| &s.trust_level).to_owned(),
            }
        })
        .collect())
}
