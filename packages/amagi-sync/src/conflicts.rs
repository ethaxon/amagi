use std::collections::HashMap;

use amagi_db::entities::{spokes, sync_conflicts, sync_peers};
use sea_orm::sea_query::LockType;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    SyncError, SyncResult,
    model::{
        ConflictResolution, ConflictStateFilter, ResolveSyncConflictRequest, SyncConflictQuery,
        SyncConflictView,
    },
    repository::{NormalLibrary, SyncRepository, parse_uuid},
    service::{SyncService, finish_read_txn, finish_write_txn},
};

impl SyncService {
    pub async fn list_conflicts(
        &self,
        owner_user_id: Uuid,
        query: &SyncConflictQuery,
    ) -> SyncResult<Vec<SyncConflictView>> {
        let state = ConflictStateFilter::parse(query.state.as_deref())?;
        let library_id = query
            .library_id
            .as_deref()
            .map(|id| parse_uuid(id, "library_id_invalid", "libraryId"))
            .transpose()?;
        let peer_id = query
            .peer_id
            .as_deref()
            .map(|id| parse_uuid(id, "peer_id_invalid", "peerId"))
            .transpose()?;

        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            let conflicts =
                SyncRepository::list_conflicts(&txn, owner_user_id, state, library_id, peer_id)
                    .await?;
            if conflicts.is_empty() {
                return Ok(Vec::new());
            }

            let peers = SyncRepository::list_sync_peers(&txn, owner_user_id)
                .await?
                .into_iter()
                .map(|peer| (peer.id, peer))
                .collect::<HashMap<_, _>>();
            let spokes = SyncRepository::list_spokes(&txn, owner_user_id)
                .await?
                .into_iter()
                .map(|spoke| (spoke.id, spoke))
                .collect::<HashMap<_, _>>();
            let libraries = SyncRepository::list_libraries_for_owner(&txn, owner_user_id)
                .await?
                .into_iter()
                .map(|library| (library.id, library))
                .collect::<HashMap<_, _>>();

            Ok(conflicts
                .into_iter()
                .filter_map(|conflict| {
                    let peer = peers.get(&conflict.peer_id)?;
                    let spoke = peer.spoke_id.and_then(|id| spokes.get(&id));
                    let library = libraries.get(&conflict.library_id)?;
                    Some(conflict_view(conflict, peer, spoke, library))
                })
                .collect())
        }
        .await;
        finish_read_txn(txn, result).await
    }

    pub async fn resolve_conflict(
        &self,
        owner_user_id: Uuid,
        conflict_id: Uuid,
        request: &ResolveSyncConflictRequest,
    ) -> SyncResult<SyncConflictView> {
        let txn = self.begin_owner_txn(owner_user_id).await?;
        let result = async {
            if request.execute && request.resolution == ConflictResolution::SkipOrExclude {
                SyncRepository::lock_profile_owner(&txn, owner_user_id).await?;
            }
            let library_lock = if request.execute
                && matches!(
                    request.resolution,
                    ConflictResolution::DuplicateBoth | ConflictResolution::SkipOrExclude
                ) {
                LockType::NoKeyUpdate
            } else {
                LockType::KeyShare
            };
            let (library, conflict) =
                SyncRepository::lock_conflict(&txn, owner_user_id, conflict_id, library_lock)
                    .await?;
            if conflict.state == "resolved" {
                return Err(SyncError::ConflictAlreadyResolved);
            }

            let peer =
                SyncRepository::find_peer_for_owner(&txn, owner_user_id, conflict.peer_id).await?;
            let spoke = SyncRepository::bound_spoke(&txn, &peer).await?;
            let mut details = match conflict.details_json.clone() {
                Value::Object(details) => details,
                value => serde_json::Map::from_iter([("originalDetails".to_owned(), value)]),
            };
            details.insert("resolution".to_owned(), json!(request.resolution));
            details.remove("resolutionNote");
            if let Some(note) = request
                .note
                .as_deref()
                .map(str::trim)
                .filter(|note| !note.is_empty())
            {
                details.insert("resolutionNote".to_owned(), json!(note));
            }
            details.remove("executedAction");
            if request.execute {
                let action = self
                    .execute_conflict_resolution(
                        &txn,
                        &library,
                        &peer,
                        spoke.as_ref(),
                        &conflict,
                        request.resolution,
                    )
                    .await?;
                details.insert("executedAction".to_owned(), action);
            }

            let conflict = SyncRepository::resolve_conflict(
                &txn,
                conflict,
                owner_user_id,
                Value::Object(details),
            )
            .await?;
            SyncRepository::audit_conflict_resolution(
                &txn,
                owner_user_id,
                &peer,
                &conflict,
                request.resolution,
            )
            .await?;

            Ok(conflict_view(conflict, &peer, spoke.as_ref(), &library))
        }
        .await;
        finish_write_txn(txn, result).await
    }
}

fn conflict_view(
    conflict: sync_conflicts::Model,
    peer: &sync_peers::Model,
    spoke: Option<&spokes::Model>,
    library: &NormalLibrary,
) -> SyncConflictView {
    SyncConflictView {
        id: conflict.id.to_string(),
        peer_id: peer.id.to_string(),
        browser_family: peer.last_observed_browser_family.clone(),
        peer_name: peer.resolved_name(spoke).to_owned(),
        library_id: library.id.to_string(),
        library_name: library.name.clone(),
        conflict_type: conflict.conflict_type,
        state: conflict.state,
        summary: conflict.summary,
        resolution: conflict
            .details_json
            .get("resolution")
            .and_then(|value| serde_json::from_value(value.clone()).ok()),
        resolution_note: conflict
            .details_json
            .get("resolutionNote")
            .and_then(Value::as_str)
            .map(str::to_owned),
        executed_action: conflict
            .details_json
            .get("executedAction")
            .filter(|action| action.is_object())
            .cloned(),
        details: conflict.details_json,
        created_at: conflict.created_at.to_rfc3339(),
        resolved_at: conflict.resolved_at.map(|value| value.to_rfc3339()),
        resolved_by: conflict.resolved_by.map(|id| id.to_string()),
    }
}
