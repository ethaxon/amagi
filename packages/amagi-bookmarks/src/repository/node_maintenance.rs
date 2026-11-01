use crate::service::LibraryAccess;

use std::collections::{HashMap, HashSet, VecDeque};

use amagi_db::entities::{bookmark_meta, bookmark_nodes};
use chrono::Utc;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseTransaction, DbBackend, EntityTrait,
    ExprTrait, QueryFilter, QueryOrder, QuerySelect, QueryTrait, Set, Statement,
    sea_query::{Expr, LockType, OnConflict},
};
use serde_json::json;
use uuid::Uuid;

use crate::{
    BatchNodeAction, BatchNodesRequest, BatchNodesResponse, BookmarkDuplicateGroup,
    BookmarkDuplicateItem, BookmarkError, BookmarkMetaView, BookmarkResult, CreateNodeRequest,
    LibraryDuplicatesResponse, MergeDuplicatesRequest, MergeDuplicatesResponse, NodeType,
    search::normalize_tags,
};

use super::{
    BookmarkRepository, batch_update_deleted_state, db_error, insert_bookmark_audit, meta_view,
    node_payload, node_view, nodes_by_parent,
};

const MAX_NODE_IDS: usize = 200;
const MAX_TAGS: usize = 32;

impl BookmarkRepository {
    pub async fn batch_nodes(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner: Uuid,
        request: &BatchNodesRequest,
    ) -> BookmarkResult<BatchNodesResponse> {
        let library_id = request.library_id;
        Self::lock_accessible_library(txn, access, owner, library_id, LockType::NoKeyUpdate)
            .await?;
        let ids = distinct_node_ids(&request.node_ids)?;
        let selected = select_nodes(txn, library_id, &ids).await?;
        let (action, changed) = match &request.action {
            BatchNodeAction::Move { parent_id } => (
                "move",
                Self::batch_move(txn, owner, library_id, selected, *parent_id).await?,
            ),
            BatchNodeAction::Delete { recursive } => (
                "delete",
                Self::batch_deleted_state(txn, owner, library_id, &selected, *recursive, true)
                    .await?,
            ),
            BatchNodeAction::Restore { recursive } => (
                "restore",
                Self::batch_deleted_state(txn, owner, library_id, &selected, *recursive, false)
                    .await?,
            ),
            BatchNodeAction::AddTags { .. } => (
                "add_tags",
                Self::batch_metadata(txn, owner, selected, &request.action).await?,
            ),
            BatchNodeAction::RemoveTags { .. } => (
                "remove_tags",
                Self::batch_metadata(txn, owner, selected, &request.action).await?,
            ),
            BatchNodeAction::SetStarred { .. } => (
                "set_starred",
                Self::batch_metadata(txn, owner, selected, &request.action).await?,
            ),
        };
        let affected_count = changed.len();
        let mut changed: HashMap<_, _> = changed.into_iter().map(|node| (node.id, node)).collect();
        let returned: Vec<_> = ids.iter().filter_map(|id| changed.remove(id)).collect();
        let mut metadata = load_metadata(txn, returned.iter().map(|node| node.id)).await?;
        let nodes = returned
            .into_iter()
            .map(|node| {
                let meta = metadata.remove(&node.id).unwrap_or_default();
                node_view(node, meta)
            })
            .collect();
        insert_bookmark_audit(
            txn,
            owner,
            library_id,
            "bookmark.batch.update",
            json!({ "action": action, "requestedCount": ids.len(), "affectedCount": affected_count }),
        )
        .await?;
        Ok(BatchNodesResponse {
            library_id,
            action,
            affected_count,
            nodes,
        })
    }

    async fn batch_move(
        txn: &DatabaseTransaction,
        owner: Uuid,
        library_id: Uuid,
        selected: Vec<bookmark_nodes::Model>,
        parent_id: Uuid,
    ) -> BookmarkResult<Vec<bookmark_nodes::Model>> {
        for node in &selected {
            Self::ensure_not_root(node)?;
            if node.is_deleted {
                return Err(BookmarkError::InvalidRequest);
            }
        }
        let parent = Self::folder_parent(txn, library_id, parent_id).await?;
        let selected_ids: Vec<Uuid> = selected.iter().map(|node| node.id).collect();
        // Validate against the original topology in one recursive ancestor walk before moving.
        let row = txn
            .query_one_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                "WITH RECURSIVE ancestors AS (
                     SELECT id, parent_id
                     FROM bookmark_nodes
                     WHERE id = $1 AND library_id = $2
                     UNION ALL
                     SELECT n.id, n.parent_id
                     FROM bookmark_nodes n
                     JOIN ancestors a ON n.id = a.parent_id AND n.library_id = $2
                 ) CYCLE id SET is_cycle USING visited
                 SELECT
                     coalesce(bool_or(is_cycle), false) AS has_cycle,
                     coalesce(bool_or(parent_id IS NULL AND NOT is_cycle), false) AS reached_root,
                     coalesce(bool_or(id = ANY($3::uuid[])), false) AS hits_selected
                 FROM ancestors",
                [parent.id.into(), library_id.into(), selected_ids.into()],
            ))
            .await
            .map_err(|_| db_error("walk batch move destination ancestors"))?
            .ok_or_else(|| db_error("decode batch move destination ancestors"))?;
        let has_cycle: bool = row
            .try_get("", "has_cycle")
            .map_err(|_| db_error("decode batch move destination ancestors"))?;
        let reached_root: bool = row
            .try_get("", "reached_root")
            .map_err(|_| db_error("decode batch move destination ancestors"))?;
        let hits_selected: bool = row
            .try_get("", "hits_selected")
            .map_err(|_| db_error("decode batch move destination ancestors"))?;
        if has_cycle || !reached_root || hits_selected {
            return Err(BookmarkError::InvalidParent);
        }
        let mut changed = Vec::with_capacity(selected.len());
        let mut revisions = Vec::with_capacity(selected.len());
        for node in selected {
            let updated = bookmark_nodes::ActiveModel {
                id: Set(node.id),
                parent_id: Set(Some(parent_id)),
                sort_key: Set(CreateNodeRequest::fallback_sort_key()),
                ..Default::default()
            }
            .update(txn)
            .await
            .map_err(|_| db_error("move bookmark node"))?;
            revisions.push((
                updated.id,
                "node.move",
                json!({ "node": node_payload(&updated), "parentId": parent_id }),
            ));
            changed.push(updated);
        }
        Self::insert_revisions_batch(txn, library_id, owner, revisions).await?;
        Ok(changed)
    }

    async fn batch_deleted_state(
        txn: &DatabaseTransaction,
        owner: Uuid,
        library_id: Uuid,
        selected: &[bookmark_nodes::Model],
        recursive: bool,
        deleted: bool,
    ) -> BookmarkResult<Vec<bookmark_nodes::Model>> {
        for node in selected {
            Self::ensure_not_root(node)?;
        }

        let mut nodes: HashMap<Uuid, bookmark_nodes::Model> = selected
            .iter()
            .cloned()
            .map(|node| (node.id, node))
            .collect();
        let ids = if recursive {
            let folder_ids: Vec<Uuid> = selected
                .iter()
                .filter(|node| node.node_type == NodeType::Folder.as_str())
                .map(|node| node.id)
                .collect();
            let descendants =
                Self::descendant_nodes_for_folders(txn, library_id, &folder_ids).await?;
            for node in descendants {
                nodes.entry(node.id).or_insert(node);
            }
            let mut topology: Vec<bookmark_nodes::Model> = nodes.values().cloned().collect();
            topology
                .sort_by(|left, right| (&left.sort_key, left.id).cmp(&(&right.sort_key, right.id)));
            let by_parent = nodes_by_parent(&topology);
            subtree_ids(selected.iter().map(|node| node.id), &by_parent)
        } else {
            selected.iter().map(|node| node.id).collect()
        };

        let pending: Vec<Uuid> = ids
            .into_iter()
            .filter(|id| nodes[id].is_deleted != deleted)
            .collect();
        if pending.is_empty() {
            return Ok(Vec::new());
        }

        let ordered = if deleted {
            if !recursive {
                let pending_folder_ids: Vec<Uuid> = pending
                    .iter()
                    .copied()
                    .filter(|id| nodes[id].node_type == NodeType::Folder.as_str())
                    .collect();
                if !pending_folder_ids.is_empty() {
                    let has_live_child = bookmark_nodes::Entity::find()
                        .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
                        .filter(bookmark_nodes::Column::ParentId.is_in(pending_folder_ids))
                        .filter(bookmark_nodes::Column::IsDeleted.eq(false))
                        .select_only()
                        .column(bookmark_nodes::Column::Id)
                        .into_tuple::<Uuid>()
                        .one(txn)
                        .await
                        .map_err(|_| db_error("check live children for batch delete"))?
                        .is_some();
                    if has_live_child {
                        return Err(BookmarkError::NonEmptyFolderRequiresRecursive);
                    }
                }
            }
            pending
        } else {
            let missing_parents: Vec<Uuid> = pending
                .iter()
                .filter_map(|id| nodes[id].parent_id)
                .filter(|parent_id| !nodes.contains_key(parent_id))
                .collect::<HashSet<_>>()
                .into_iter()
                .collect();
            if !missing_parents.is_empty() {
                for parent in bookmark_nodes::Entity::find()
                    .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
                    .filter(bookmark_nodes::Column::Id.is_in(missing_parents))
                    .all(txn)
                    .await
                    .map_err(|_| db_error("load parent folders for batch restore"))?
                {
                    nodes.insert(parent.id, parent);
                }
            }
            restore_order(&pending, &nodes)?
        };

        let op = if deleted {
            "node.delete"
        } else {
            "node.restore"
        };
        let changed = batch_update_deleted_state(txn, library_id, &ordered, deleted).await?;
        let revisions = changed
            .iter()
            .map(|node| (node.id, op, json!({ "node": node_payload(node) })))
            .collect();
        Self::insert_revisions_batch(txn, library_id, owner, revisions).await?;
        Ok(changed)
    }

    async fn batch_metadata(
        txn: &DatabaseTransaction,
        owner: Uuid,
        selected: Vec<bookmark_nodes::Model>,
        action: &BatchNodeAction,
    ) -> BookmarkResult<Vec<bookmark_nodes::Model>> {
        if selected
            .iter()
            .any(|node| node.node_type != NodeType::Bookmark.as_str())
        {
            return Err(BookmarkError::InvalidNodeType);
        }
        let tags = match action {
            BatchNodeAction::AddTags { tags } | BatchNodeAction::RemoveTags { tags } => {
                let tags = normalize_tags(tags.iter().map(String::as_str));
                if tags.is_empty()
                    || tags
                        .iter()
                        .any(|tag| tag.chars().count() > 48 || tag.contains('\0'))
                {
                    return Err(BookmarkError::InvalidRequest);
                }
                tags
            }
            _ => Vec::new(),
        };
        let library_id = match selected.first() {
            Some(node) => node.library_id,
            None => return Ok(Vec::new()),
        };
        let mut metadata = load_metadata(txn, selected.iter().map(|node| node.id)).await?;
        let mut updates: Vec<(Uuid, BookmarkMetaView)> = Vec::with_capacity(selected.len());
        for node in selected {
            let existing = metadata.remove(&node.id).unwrap_or_default();
            let mut meta = existing.clone();
            match action {
                BatchNodeAction::AddTags { .. } => {
                    meta.tags =
                        normalize_tags(existing.tags.iter().chain(&tags).map(String::as_str));
                    if meta.tags.len() > MAX_TAGS {
                        return Err(BookmarkError::InvalidRequest);
                    }
                }
                BatchNodeAction::RemoveTags { .. } => {
                    meta.tags
                        .retain(|tag| !tags.contains(&tag.trim().to_lowercase()));
                }
                BatchNodeAction::SetStarred { starred } => meta.starred = *starred,
                _ => unreachable!("only metadata actions are routed here"),
            }
            if meta != existing {
                updates.push((node.id, meta));
            }
        }
        if updates.is_empty() {
            return Ok(Vec::new());
        }

        upsert_metadata_batch(txn, &updates).await?;
        let changed_ids: Vec<Uuid> = updates.iter().map(|(id, _)| *id).collect();
        let touched = touch_nodes_batch(txn, library_id, &changed_ids).await?;
        let revisions = touched
            .iter()
            .zip(updates.iter())
            .map(|(node, (_, meta))| {
                (
                    node.id,
                    "node.meta.update",
                    json!({ "node": node_payload(node), "meta": meta }),
                )
            })
            .collect();
        Self::insert_revisions_batch(txn, library_id, owner, revisions).await?;
        Ok(touched)
    }

    pub async fn list_duplicates(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner: Uuid,
        library_id: Uuid,
    ) -> BookmarkResult<LibraryDuplicatesResponse> {
        let library =
            Self::lock_accessible_library(txn, access, owner, library_id, LockType::Share).await?;
        let live_bookmarks = bookmark_nodes::Entity::find()
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .filter(bookmark_nodes::Column::NodeType.eq(NodeType::Bookmark.as_str()))
            .filter(bookmark_nodes::Column::IsDeleted.eq(false))
            .filter(bookmark_nodes::Column::UrlNormalized.is_not_null());
        let group_urls = live_bookmarks
            .clone()
            .select_only()
            .column(bookmark_nodes::Column::UrlNormalized)
            .group_by(bookmark_nodes::Column::UrlNormalized)
            .having(Expr::col(bookmark_nodes::Column::Id).count().gte(2))
            .into_query();
        let nodes = live_bookmarks
            .filter(bookmark_nodes::Column::UrlNormalized.in_subquery(group_urls))
            .order_by_asc(bookmark_nodes::Column::CreatedAt)
            .order_by_asc(bookmark_nodes::Column::Id)
            .all(txn)
            .await
            .map_err(|_| db_error("load duplicate bookmark groups"))?;
        let total_duplicate_nodes = nodes.len();
        if nodes.is_empty() {
            return Ok(LibraryDuplicatesResponse {
                library_id,
                total_groups: 0,
                total_duplicate_nodes,
                groups: Vec::new(),
            });
        }
        let mut metadata = load_metadata(txn, nodes.iter().map(|node| node.id)).await?;
        let folders: HashMap<_, _> = bookmark_nodes::Entity::find()
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .filter(bookmark_nodes::Column::NodeType.eq(NodeType::Folder.as_str()))
            .all(txn)
            .await
            .map_err(|_| db_error("load duplicate bookmark paths"))?
            .into_iter()
            .map(|node| (node.id, node))
            .collect();
        let mut groups: HashMap<String, Vec<(Uuid, BookmarkDuplicateItem)>> = HashMap::new();
        for node in nodes {
            let id = node.id;
            let meta = metadata.remove(&id).unwrap_or_default();
            let path = duplicate_path(node.parent_id, &folders, &library.name);
            groups
                .entry(node.url_normalized.clone().unwrap())
                .or_default()
                .push((
                    id,
                    BookmarkDuplicateItem {
                        node: node_view(node, meta),
                        path,
                    },
                ));
        }
        let mut groups: Vec<_> = groups
            .into_iter()
            .map(|(normalized_url, items)| {
                // min_by_key retains the first item on ties, in creation order.
                let (suggested_keep_node_id, _) = items
                    .iter()
                    .min_by_key(|(_, item)| {
                        let meta = &item.node.meta;
                        let richness = meta.tags.len()
                            + usize::from(nonempty_description(meta))
                            + usize::from(meta.reading_state.is_some());
                        (std::cmp::Reverse(meta.starred), std::cmp::Reverse(richness))
                    })
                    .unwrap();
                BookmarkDuplicateGroup {
                    normalized_url,
                    suggested_keep_node_id: *suggested_keep_node_id,
                    items: items.into_iter().map(|(_, item)| item).collect(),
                }
            })
            .collect();
        groups.sort_by(|left, right| {
            right
                .items
                .len()
                .cmp(&left.items.len())
                .then_with(|| left.normalized_url.cmp(&right.normalized_url))
        });
        Ok(LibraryDuplicatesResponse {
            library_id,
            total_groups: groups.len(),
            total_duplicate_nodes,
            groups,
        })
    }

    pub async fn merge_duplicates(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner: Uuid,
        library_id: Uuid,
        request: &MergeDuplicatesRequest,
    ) -> BookmarkResult<MergeDuplicatesResponse> {
        Self::lock_accessible_library(txn, access, owner, library_id, LockType::NoKeyUpdate)
            .await?;
        let removed_node_ids = distinct_node_ids(&request.remove_node_ids)?;
        if removed_node_ids.contains(&request.keep_node_id) {
            return Err(BookmarkError::InvalidRequest);
        }
        let ids: Vec<_> = std::iter::once(request.keep_node_id)
            .chain(removed_node_ids.iter().copied())
            .collect();
        let mut nodes = select_nodes(txn, library_id, &ids).await?.into_iter();
        let mut keep = nodes.next().ok_or(BookmarkError::NodeNotFound)?;
        let removes: Vec<_> = nodes.collect();
        let url = keep
            .url_normalized
            .as_ref()
            .ok_or(BookmarkError::InvalidRequest)?;
        if std::iter::once(&keep).chain(&removes).any(|node| {
            node.is_deleted
                || node.node_type != NodeType::Bookmark.as_str()
                || node.url_normalized.as_ref() != Some(url)
        }) {
            return Err(BookmarkError::InvalidRequest);
        }

        let mut metadata = load_metadata(txn, ids).await?;
        let mut keep_meta = metadata.remove(&keep.id).unwrap_or_default();
        let mut revisions =
            Vec::with_capacity(removed_node_ids.len() + usize::from(request.merge_meta));
        if request.merge_meta {
            let mut by_creation: Vec<_> = removes.iter().collect();
            by_creation.sort_by_key(|node| (node.created_at, node.id));
            let remove_meta: Vec<_> = by_creation
                .into_iter()
                .filter_map(|node| metadata.get(&node.id))
                .collect();
            keep_meta.tags = normalize_tags(
                keep_meta
                    .tags
                    .iter()
                    .chain(
                        removes
                            .iter()
                            .filter_map(|node| metadata.get(&node.id))
                            .flat_map(|meta| &meta.tags),
                    )
                    .map(String::as_str),
            );
            keep_meta.tags.truncate(MAX_TAGS);
            keep_meta.starred |= remove_meta.iter().any(|meta| meta.starred);
            if !nonempty_description(&keep_meta) {
                keep_meta.description = remove_meta
                    .iter()
                    .find(|meta| nonempty_description(meta))
                    .and_then(|meta| meta.description.clone());
            }
            if keep_meta.reading_state.is_none() {
                keep_meta.reading_state = remove_meta.iter().find_map(|meta| meta.reading_state);
            }
            upsert_metadata_batch(txn, &[(keep.id, keep_meta.clone())]).await?;
            keep = bookmark_nodes::ActiveModel {
                id: Set(keep.id),
                updated_at: Set(Utc::now().fixed_offset()),
                ..Default::default()
            }
            .update(txn)
            .await
            .map_err(|_| db_error("touch node after metadata update"))?;
            revisions.push((
                keep.id,
                "node.meta.update",
                json!({ "node": node_payload(&keep), "meta": &keep_meta }),
            ));
        }
        let deleted_nodes =
            batch_update_deleted_state(txn, library_id, &removed_node_ids, true).await?;
        for node in &deleted_nodes {
            revisions.push((
                node.id,
                "node.delete",
                json!({ "node": node_payload(node) }),
            ));
        }
        Self::insert_revisions_batch(txn, library_id, owner, revisions).await?;
        insert_bookmark_audit(
            txn,
            owner,
            library_id,
            "bookmark.duplicates.merge",
            json!({
                "keepNodeId": keep.id,
                "removedCount": removed_node_ids.len(),
                "mergeMeta": request.merge_meta,
            }),
        )
        .await?;
        Ok(MergeDuplicatesResponse {
            keep_node: node_view(keep, keep_meta),
            removed_node_ids,
        })
    }
}

async fn upsert_metadata_batch(
    txn: &DatabaseTransaction,
    updates: &[(Uuid, BookmarkMetaView)],
) -> BookmarkResult<()> {
    use bookmark_meta::Column;

    if updates.is_empty() {
        return Ok(());
    }
    for chunk in updates.chunks(500) {
        let models = chunk
            .iter()
            .map(|(node_id, meta)| bookmark_meta::ActiveModel {
                node_id: Set(*node_id),
                description: Set(meta.description.clone()),
                tags: Set(meta.tags.clone()),
                starred: Set(meta.starred),
                reading_state: Set(meta.reading_state.map(|state| state.as_str().to_owned())),
                ..Default::default()
            });
        bookmark_meta::Entity::insert_many(models)
            .on_conflict(
                OnConflict::column(Column::NodeId)
                    .update_columns([
                        Column::Description,
                        Column::Tags,
                        Column::Starred,
                        Column::ReadingState,
                    ])
                    .to_owned(),
            )
            .exec_without_returning(txn)
            .await
            .map_err(|_| db_error("upsert batch bookmark metadata"))?;
    }
    Ok(())
}

async fn touch_nodes_batch(
    txn: &DatabaseTransaction,
    library_id: Uuid,
    ids: &[Uuid],
) -> BookmarkResult<Vec<bookmark_nodes::Model>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let now = Utc::now().fixed_offset();
    let mut by_id = HashMap::with_capacity(ids.len());
    for chunk in ids.chunks(4096) {
        let rows = bookmark_nodes::Entity::update_many()
            .col_expr(bookmark_nodes::Column::UpdatedAt, Expr::value(now))
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .filter(bookmark_nodes::Column::Id.is_in(chunk.iter().copied()))
            .exec_with_returning(txn)
            .await
            .map_err(|_| db_error("touch nodes after metadata update"))?;
        for row in rows {
            by_id.insert(row.id, row);
        }
    }
    ids.iter()
        .map(|id| by_id.remove(id).ok_or(BookmarkError::NodeNotFound))
        .collect()
}

fn distinct_node_ids(ids: &[Uuid]) -> BookmarkResult<Vec<Uuid>> {
    let mut seen = HashSet::new();
    let ids: Vec<_> = ids
        .iter()
        .copied()
        .filter(|id| seen.insert(*id))
        .take(MAX_NODE_IDS + 1)
        .collect();
    if !(1..=MAX_NODE_IDS).contains(&ids.len()) {
        return Err(BookmarkError::InvalidRequest);
    }
    Ok(ids)
}

async fn select_nodes(
    txn: &DatabaseTransaction,
    library_id: Uuid,
    ids: &[Uuid],
) -> BookmarkResult<Vec<bookmark_nodes::Model>> {
    let mut nodes: HashMap<_, _> = bookmark_nodes::Entity::find()
        .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
        .filter(bookmark_nodes::Column::Id.is_in(ids.iter().copied()))
        .all(txn)
        .await
        .map_err(|_| db_error("load selected library nodes"))?
        .into_iter()
        .map(|node| (node.id, node))
        .collect();
    ids.iter()
        .map(|id| nodes.remove(id).ok_or(BookmarkError::NodeNotFound))
        .collect()
}

async fn load_metadata(
    txn: &DatabaseTransaction,
    ids: impl IntoIterator<Item = Uuid>,
) -> BookmarkResult<HashMap<Uuid, BookmarkMetaView>> {
    let ids: Vec<_> = ids.into_iter().collect();
    let mut metadata = HashMap::new();
    for ids in ids.chunks(4096) {
        let rows = bookmark_meta::Entity::find()
            .filter(bookmark_meta::Column::NodeId.is_in(ids.iter().copied()))
            .all(txn)
            .await
            .map_err(|_| db_error("load selected bookmark metadata"))?;
        metadata.extend(rows.into_iter().map(|row| (row.node_id, meta_view(row))));
    }
    Ok(metadata)
}

pub(super) fn subtree_ids(
    roots: impl IntoIterator<Item = Uuid>,
    by_parent: &HashMap<Option<Uuid>, Vec<bookmark_nodes::Model>>,
) -> Vec<Uuid> {
    let mut pending: VecDeque<_> = roots.into_iter().collect();
    let mut seen = HashSet::new();
    let mut ordered = Vec::new();
    while let Some(id) = pending.pop_front() {
        if seen.insert(id) {
            ordered.push(id);
            if let Some(children) = by_parent.get(&Some(id)) {
                pending.extend(children.iter().map(|node| node.id));
            }
        }
    }
    ordered
}

fn restore_order(
    pending: &[Uuid],
    nodes: &HashMap<Uuid, bookmark_nodes::Model>,
) -> BookmarkResult<Vec<Uuid>> {
    let selected: HashSet<_> = pending.iter().copied().collect();
    let mut roots = VecDeque::new();
    let mut children: HashMap<Uuid, Vec<Uuid>> = HashMap::new();
    for &id in pending {
        let parent = nodes[&id]
            .parent_id
            .and_then(|parent_id| nodes.get(&parent_id))
            .filter(|parent| parent.node_type == NodeType::Folder.as_str())
            .ok_or(BookmarkError::InvalidParent)?;
        if selected.contains(&parent.id) {
            children.entry(parent.id).or_default().push(id);
        } else if parent.is_deleted {
            return Err(BookmarkError::InvalidParent);
        } else {
            roots.push_back(id);
        }
    }
    let mut ordered = Vec::with_capacity(pending.len());
    while let Some(id) = roots.pop_front() {
        ordered.push(id);
        roots.extend(children.remove(&id).into_iter().flatten());
    }
    if ordered.len() != pending.len() {
        return Err(BookmarkError::InvalidParent);
    }
    Ok(ordered)
}

fn duplicate_path(
    mut parent_id: Option<Uuid>,
    folders: &HashMap<Uuid, bookmark_nodes::Model>,
    library_name: &str,
) -> Vec<String> {
    let mut path = Vec::new();
    let mut seen = HashSet::new();
    while let Some(id) = parent_id.filter(|id| seen.insert(*id)) {
        let Some(folder) = folders.get(&id) else {
            break;
        };
        parent_id = folder.parent_id;
        path.push(if parent_id.is_none() {
            library_name.to_owned()
        } else {
            folder.title.clone()
        });
    }
    path.reverse();
    path
}

fn nonempty_description(meta: &BookmarkMetaView) -> bool {
    meta.description
        .as_deref()
        .is_some_and(|description| !description.trim().is_empty())
}
