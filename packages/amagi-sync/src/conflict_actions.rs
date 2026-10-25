use amagi_bookmarks::{CreateNodeRequest, NodeType};
use amagi_db::entities::{
    bookmark_nodes, peer_node_mappings, spokes, sync_conflicts, sync_cursors, sync_peers,
};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, DatabaseTransaction, EntityTrait, IntoActiveModel, QueryFilter,
    QueryOrder, QuerySelect, QueryTrait, Select, Set,
};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    ConflictResolution, CreateSyncProfileRuleRequest, SyncError, SyncResult, SyncService,
    policy::matching_profiles,
    repository::{NormalLibrary, SyncRepository},
    service::map_bookmark_error,
};

const QUARANTINE_FOLDER: &str = "Amagi Conflicts";

impl SyncService {
    pub(crate) async fn execute_conflict_resolution(
        &self,
        txn: &DatabaseTransaction,
        library: &NormalLibrary,
        client: &sync_peers::Model,
        spoke: Option<&spokes::Model>,
        conflict: &sync_conflicts::Model,
        resolution: ConflictResolution,
    ) -> SyncResult<Value> {
        let details = &conflict.details_json;
        let server_node_id = detail_id(details, "serverNodeId");
        match resolution {
            ConflictResolution::KeepServer => {
                SyncRepository::lock_peer(txn, client.id).await?;
                let cursor = sync_cursors::Entity::find_by_id((client.id, library.id))
                    .one(txn)
                    .await
                    .map_err(|_| SyncError::DatabaseQuery {
                        action: "load cursor for realignment",
                    })?;
                let Some(cursor) = cursor else {
                    return Ok(noop("no_cursor_to_realign"));
                };
                let previous_clock = cursor.last_applied_clock;
                let mut update = cursor.into_active_model();
                update.last_applied_clock = Set(0);
                update
                    .update(txn)
                    .await
                    .map_err(|_| SyncError::DatabaseQuery {
                        action: "realign sync cursor",
                    })?;
                Ok(
                    json!({ "kind": "realign_cursor", "previousClock": previous_clock, "targetClock": 0 }),
                )
            }
            ConflictResolution::DuplicateBoth => {
                self.quarantine_conflict(txn, library, server_node_id).await
            }
            ConflictResolution::SkipOrExclude => {
                exclude_conflict_folder(txn, library, client, spoke, details, server_node_id).await
            }
            ConflictResolution::KeepLocal => {
                let Some(node_id) = server_node_id else {
                    return Ok(noop("no_mapping_target"));
                };
                SyncRepository::lock_peer(txn, client.id).await?;
                let node_ids = bookmark_nodes::Entity::find_by_id(node_id)
                    .filter(bookmark_nodes::Column::LibraryId.eq(library.id))
                    .select_only()
                    .column(bookmark_nodes::Column::Id)
                    .into_query();
                let deleted = peer_node_mappings::Entity::delete_many()
                    .filter(peer_node_mappings::Column::PeerId.eq(client.id))
                    .filter(peer_node_mappings::Column::ServerNodeId.in_subquery(node_ids))
                    .exec(txn)
                    .await
                    .map_err(|_| SyncError::DatabaseQuery {
                        action: "clear conflicting node mapping",
                    })?;
                Ok(json!({ "kind": "cleared_mapping", "clearedCount": deleted.rows_affected }))
            }
            ConflictResolution::MarkResolved => Ok(noop("resolution_recorded")),
        }
    }

    async fn quarantine_conflict(
        &self,
        txn: &DatabaseTransaction,
        library: &NormalLibrary,
        server_node_id: Option<Uuid>,
    ) -> SyncResult<Value> {
        let find_folder =
            || live_nodes(library.id).filter(bookmark_nodes::Column::NodeType.eq("folder"));
        let root = find_folder()
            .filter(bookmark_nodes::Column::ParentId.is_null())
            .order_by_asc(bookmark_nodes::Column::Id)
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load conflict library root",
            })?
            .ok_or(SyncError::DatabaseQuery {
                action: "locate conflict library root",
            })?;
        let folder = find_folder()
            .filter(bookmark_nodes::Column::ParentId.eq(root.id))
            .filter(bookmark_nodes::Column::Title.eq(QUARANTINE_FOLDER))
            .order_by_asc(bookmark_nodes::Column::SortKey)
            .order_by_asc(bookmark_nodes::Column::Id)
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "load conflict quarantine folder",
            })?;
        let bookmarks = self.bookmarks.bind_txn(txn, library.owner_user_id());
        let folder_id = if let Some(folder) = folder {
            folder.id
        } else {
            let folder = bookmarks
                .create_node(
                    library.id,
                    &CreateNodeRequest {
                        node_type: NodeType::Folder,
                        parent_id: Some(root.id),
                        title: QUARANTINE_FOLDER.to_owned(),
                        url: None,
                        sort_key: None,
                    },
                )
                .await
                .map_err(map_bookmark_error)?;
            folder.id.parse().expect("created folder id is a UUID")
        };
        let mut copied_node_id = None;
        if let Some(server_node_id) = server_node_id {
            let bookmark = live_nodes(library.id)
                .filter(bookmark_nodes::Column::Id.eq(server_node_id))
                .filter(bookmark_nodes::Column::NodeType.eq("bookmark"))
                .one(txn)
                .await
                .map_err(|_| SyncError::DatabaseQuery {
                    action: "load bookmark for conflict copy",
                })?;
            if let Some(bookmark) = bookmark {
                let copy = bookmarks
                    .create_node(
                        library.id,
                        &CreateNodeRequest {
                            node_type: NodeType::Bookmark,
                            parent_id: Some(folder_id),
                            title: format!("{} (Conflict copy)", bookmark.title),
                            url: bookmark.url,
                            sort_key: None,
                        },
                    )
                    .await
                    .map_err(map_bookmark_error)?;
                copied_node_id = Some(copy.id);
            }
        }
        Ok(
            json!({ "kind": "quarantine_folder_ready", "folderId": folder_id, "copiedNodeId": copied_node_id }),
        )
    }
}

async fn exclude_conflict_folder(
    txn: &DatabaseTransaction,
    library: &NormalLibrary,
    client: &sync_peers::Model,
    spoke: Option<&spokes::Model>,
    details: &Value,
    server_node_id: Option<Uuid>,
) -> SyncResult<Value> {
    let mut folder_id = None;
    for candidate in detail_id(details, "folderId")
        .into_iter()
        .chain(server_node_id)
    {
        if live_nodes(library.id)
            .filter(bookmark_nodes::Column::Id.eq(candidate))
            .filter(bookmark_nodes::Column::NodeType.eq("folder"))
            .select_only()
            .column(bookmark_nodes::Column::Id)
            .into_tuple::<Uuid>()
            .one(txn)
            .await
            .map_err(|_| SyncError::DatabaseQuery {
                action: "validate excludable conflict folder",
            })?
            .is_some()
        {
            folder_id = Some(candidate);
            break;
        }
    }
    let Some(folder_id) = folder_id else {
        return Ok(noop("no_excludable_folder"));
    };

    let owner = library.owner_user_id();
    let explicit_profile = if let Some(id) = detail_id(details, "profileId") {
        match SyncRepository::find_profile_for_owner(txn, owner, id).await {
            Ok(profile) => Some(profile.id),
            Err(SyncError::ProfileNotFound) => None,
            Err(error) => return Err(error),
        }
    } else {
        None
    };
    let profile_id = if let Some(id) = explicit_profile {
        id
    } else {
        let profiles = SyncRepository::list_enabled_profiles_for_owner(txn, owner).await?;
        let targets = SyncRepository::profile_targets_for_owner(txn, owner).await?;
        let matches = matching_profiles(&profiles, &targets, spoke, client);
        let Some(profile) = matches.first() else {
            return Ok(noop("no_excludable_folder"));
        };
        profile.id
    };

    let rules = SyncRepository::list_profile_rules(txn, profile_id).await?;
    let existing = rules.iter().find(|rule| {
        rule.action == "exclude"
            && rule.matcher_type == "folder_id"
            && rule.matcher_value.trim().parse() == Ok(folder_id)
    });
    let rule_id = if let Some(rule) = existing {
        rule.id
    } else {
        let rule_order = rules
            .last()
            .map_or(1, |rule| rule.rule_order.saturating_add(1));
        SyncRepository::create_profile_rule(
            txn,
            profile_id,
            &CreateSyncProfileRuleRequest {
                rule_order,
                action: "exclude".to_owned(),
                matcher_type: "folder_id".to_owned(),
                matcher_value: folder_id.to_string(),
                options: json!({}),
            },
        )
        .await?
        .id
    };
    Ok(
        json!({ "kind": "exclude_rule_added", "profileId": profile_id, "ruleId": rule_id, "folderId": folder_id }),
    )
}

fn live_nodes(library_id: Uuid) -> Select<bookmark_nodes::Entity> {
    bookmark_nodes::Entity::find()
        .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
        .filter(bookmark_nodes::Column::IsDeleted.eq(false))
}

fn detail_id(details: &Value, key: &str) -> Option<Uuid> {
    details.get(key)?.as_str()?.parse().ok()
}

fn noop(reason: &str) -> Value {
    json!({ "kind": "noop_recorded", "reason": reason })
}
