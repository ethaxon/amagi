use crate::service::LibraryAccess;
mod enrichment;
mod library_lifecycle;
mod node_maintenance;

use std::collections::{HashMap, HashSet};

use amagi_db::entities::{
    audit_events, bookmark_meta, bookmark_nodes, libraries, library_heads, node_revisions,
    vault_unlock_sessions,
};
use chrono::Utc;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseTransaction, DbBackend, EntityTrait,
    FromQueryResult, QueryFilter, QueryOrder, QuerySelect, Set, Statement,
    sea_query::{Expr, ExprTrait, LockType, Query},
};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    BatchCreateNodesRequest, BatchCreateNodesResponse, BookmarkError, BookmarkMetaView,
    BookmarkNodeDetailView, BookmarkNodeView, BookmarkResult, CreateLibraryRequest,
    CreateNodeRequest, DeleteNodeRequest, LibraryKind, LibraryTreeView, LibraryView,
    LockedLibraryOp, MoveNodeRequest, NodeType, ReadingState, RevisionFeedView, RevisionView,
    UpdateNodeMetaRequest, UpdateNodeRequest, VaultLibrarySummaryView, normalize_bookmark_url,
    search::normalize_tags,
};

const ROOT_SORT_KEY: &str = "root";
const ACTOR_USER: &str = "user";
const NODE_INSERT_CHUNK_SIZE: usize = 500;
const REVISION_INSERT_CHUNK_SIZE: usize = 500;

pub struct BookmarkRepository;

impl BookmarkRepository {
    pub async fn list_libraries(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> BookmarkResult<Vec<LibraryView>> {
        Self::list_libraries_by_kind(txn, owner_user_id, LibraryKind::Normal).await
    }

    pub async fn list_vault_libraries(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        context: Uuid,
    ) -> BookmarkResult<Vec<VaultLibrarySummaryView>> {
        let libraries =
            Self::list_libraries_by_kind(txn, owner_user_id, LibraryKind::Vault).await?;
        let mut sessions = HashMap::new();
        for session in vault_unlock_sessions::active_for_context(owner_user_id, context)
            .order_by_desc(vault_unlock_sessions::Column::ExpiresAt)
            .order_by_desc(vault_unlock_sessions::Column::Id)
            .all(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "list vault unlock sessions",
            })?
        {
            sessions
                .entry(session.library_id.to_string())
                .or_insert(session);
        }
        Ok(libraries
            .into_iter()
            .map(|library| {
                let session = sessions.remove(&library.id);
                vault_library_summary(library, session)
            })
            .collect())
    }

    async fn list_libraries_by_kind(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        kind: LibraryKind,
    ) -> BookmarkResult<Vec<LibraryView>> {
        let libraries = libraries::Entity::find()
            .filter(libraries::Column::OwnerUserId.eq(owner_user_id))
            .filter(libraries::Column::Kind.eq(kind.as_str()))
            .order_by_asc(libraries::Column::CreatedAt)
            .order_by_asc(libraries::Column::Id)
            .all(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "list libraries",
            })?;
        if libraries.is_empty() {
            return Ok(Vec::new());
        }

        let library_ids: Vec<Uuid> = libraries.iter().map(|library| library.id).collect();
        let mut heads: HashMap<Uuid, i64> = library_heads::Entity::find()
            .filter(library_heads::Column::LibraryId.is_in(library_ids))
            .select_only()
            .columns([
                library_heads::Column::LibraryId,
                library_heads::Column::CurrentRevisionClock,
            ])
            .into_tuple::<(Uuid, i64)>()
            .all(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load library heads",
            })?
            .into_iter()
            .collect();

        let mut views = Vec::with_capacity(libraries.len());
        for library in libraries {
            let clock = heads
                .remove(&library.id)
                .ok_or(BookmarkError::LibraryNotFound)?;
            views.push(library_view(library, kind, clock));
        }

        Ok(views)
    }

    pub async fn create_library(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        request: &CreateLibraryRequest,
    ) -> BookmarkResult<LibraryTreeView> {
        if request.kind != LibraryKind::Normal {
            return Err(BookmarkError::VaultNotSupported);
        }

        Self::create_library_with_root(txn, owner_user_id, request.kind, &request.name).await
    }

    pub async fn create_vault_library(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        name: &str,
    ) -> BookmarkResult<VaultLibrarySummaryView> {
        let name = name.trim();
        if name.is_empty() {
            return Err(BookmarkError::InvalidVaultName);
        }
        let tree =
            Self::create_library_with_root(txn, owner_user_id, LibraryKind::Vault, name).await?;
        Ok(vault_library_summary(tree.library, None))
    }

    async fn create_library_with_root(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        kind: LibraryKind,
        name: &str,
    ) -> BookmarkResult<LibraryTreeView> {
        let library_id = Uuid::now_v7();
        let root_id = Uuid::now_v7();
        let library = libraries::ActiveModel {
            id: Set(library_id),
            owner_user_id: Set(owner_user_id),
            kind: Set(kind.as_str().to_owned()),
            name: Set(name.trim().to_owned()),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "insert library",
        })?;

        library_heads::ActiveModel {
            library_id: Set(library_id),
            current_revision_clock: Set(0),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "insert library head",
        })?;

        let root = bookmark_nodes::ActiveModel {
            id: Set(root_id),
            library_id: Set(library_id),
            node_type: Set(NodeType::Folder.as_str().to_owned()),
            parent_id: Set(None),
            sort_key: Set(ROOT_SORT_KEY.to_owned()),
            title: Set(name.trim().to_owned()),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "insert library root node",
        })?;

        Self::insert_empty_meta(txn, root_id).await?;
        let revision = Self::append_revision(
            txn,
            library_id,
            root_id,
            owner_user_id,
            "library.create",
            json!({
                "library": {
                    "id": library_id,
                    "kind": library.kind,
                    "name": library.name,
                },
                "rootNode": node_payload(&root),
            }),
        )
        .await?;

        if kind == LibraryKind::Vault {
            insert_bookmark_audit(
                txn,
                owner_user_id,
                library_id,
                "vault.library.created",
                json!({ "libraryId": library_id }),
            )
            .await?;
        }

        Ok(LibraryTreeView {
            library: library_view(library, kind, revision.logical_clock),
            nodes: vec![node_view(root, BookmarkMetaView::default())],
        })
    }

    pub async fn tree(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        library_id: Uuid,
    ) -> BookmarkResult<LibraryTreeView> {
        let library = Self::accessible_library(txn, access, owner_user_id, library_id).await?;
        let head = Self::library_head(txn, library_id).await?;
        let nodes = bookmark_nodes::Entity::find()
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .order_by_asc(bookmark_nodes::Column::ParentId)
            .order_by_asc(bookmark_nodes::Column::SortKey)
            .find_also_related(bookmark_meta::Entity)
            .all(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load library tree",
            })?
            .into_iter()
            .map(|(node, meta)| node_view(node, meta.map(meta_view).unwrap_or_default()))
            .collect();

        Ok(LibraryTreeView {
            library: library_view(library, access.kind(), head.current_revision_clock),
            nodes,
        })
    }

    pub async fn node(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        node_id: Uuid,
    ) -> BookmarkResult<BookmarkNodeDetailView> {
        let node = Self::owned_live_node(txn, access, owner_user_id, node_id).await?;
        let library = Self::owned_library(txn, owner_user_id, node.library_id).await?;
        let head = Self::library_head(txn, node.library_id).await?;

        Ok(BookmarkNodeDetailView {
            library: library_view(library, access.kind(), head.current_revision_clock),
            node: load_node_view(txn, node).await?,
        })
    }

    pub async fn create_node(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        library_id: Uuid,
        request: &CreateNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        Self::create_node_with_meta(txn, access, owner_user_id, library_id, request, None).await
    }

    pub async fn create_node_with_meta(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        library_id: Uuid,
        request: &CreateNodeRequest,
        meta: Option<&UpdateNodeMetaRequest>,
    ) -> BookmarkResult<BookmarkNodeView> {
        Self::lock_accessible_library(
            txn,
            access,
            owner_user_id,
            library_id,
            LockType::NoKeyUpdate,
        )
        .await?;
        let parent_id = request.parent_id.ok_or(BookmarkError::InvalidParent)?;
        Self::folder_parent(txn, library_id, parent_id).await?;
        Self::insert_node(txn, owner_user_id, library_id, request, parent_id, meta).await
    }

    async fn insert_node(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        library_id: Uuid,
        request: &CreateNodeRequest,
        parent_id: Uuid,
        meta: Option<&UpdateNodeMetaRequest>,
    ) -> BookmarkResult<BookmarkNodeView> {
        let meta = match (request.node_type, meta) {
            (_, None) => None,
            (NodeType::Separator, Some(patch)) if *patch == UpdateNodeMetaRequest::default() => {
                None
            }
            (NodeType::Separator, Some(_)) => return Err(BookmarkError::InvalidNodeType),
            (_, Some(patch)) => Some(validated_meta_patch(patch)?),
        };
        let url_normalized = request.node_type.normalized_url(request.url.as_deref())?;
        let url = request
            .url
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned);
        let node_id = Uuid::now_v7();
        let sort_key = request
            .sort_key
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(CreateNodeRequest::fallback_sort_key);

        let node = bookmark_nodes::ActiveModel {
            id: Set(node_id),
            library_id: Set(library_id),
            node_type: Set(request.node_type.as_str().to_owned()),
            parent_id: Set(Some(parent_id)),
            sort_key: Set(sort_key),
            title: Set(request.title.trim().to_owned()),
            url: Set(url),
            url_normalized: Set(url_normalized),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "insert bookmark node",
        })?;

        let mut meta = meta.unwrap_or_default();
        meta.node_id = Set(node_id);
        let meta = meta_view(
            meta.insert(txn)
                .await
                .map_err(|_| BookmarkError::DatabaseQuery {
                    action: "insert bookmark metadata",
                })?,
        );
        Self::append_revision(
            txn,
            library_id,
            node_id,
            owner_user_id,
            "node.create",
            json!({ "node": node_payload(&node) }),
        )
        .await?;

        Ok(node_view(node, meta))
    }

    pub async fn batch_create_nodes(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        library_id: Uuid,
        request: &BatchCreateNodesRequest,
    ) -> BookmarkResult<BatchCreateNodesResponse> {
        Self::lock_accessible_library(
            txn,
            access,
            owner_user_id,
            library_id,
            LockType::NoKeyUpdate,
        )
        .await?;
        if !(1..=200).contains(&request.items.len()) {
            return Err(BookmarkError::InvalidRequest);
        }
        let urls = request
            .items
            .iter()
            .map(|item| {
                NodeType::Bookmark.validate_url(Some(&item.url))?;
                if item.url.contains('\0') || url::Url::parse(item.url.trim()).is_err() {
                    return Err(BookmarkError::InvalidUrl);
                }
                Ok(normalize_bookmark_url(&item.url))
            })
            .collect::<BookmarkResult<Vec<_>>>()?;

        // Serialize batches targeting this parent before checking past captures.
        let parent_id = request.parent_id;
        txn.query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "WITH RECURSIVE ancestors AS (
                 SELECT id, parent_id FROM bookmark_nodes
                 WHERE id = $1 AND library_id = $2 AND node_type = 'folder' AND NOT is_deleted
                 UNION
                 SELECT n.id, n.parent_id FROM bookmark_nodes n
                 JOIN ancestors a ON n.id = a.parent_id
                 WHERE n.library_id = $2 AND n.node_type = 'folder' AND NOT n.is_deleted
             )
             SELECT n.id FROM bookmark_nodes n
             WHERE n.id = $1 AND n.library_id = $2 AND n.node_type = 'folder' AND NOT n.is_deleted
               AND EXISTS (SELECT FROM ancestors WHERE parent_id IS NULL)
             FOR NO KEY UPDATE OF n",
            [parent_id.into(), library_id.into()],
        ))
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "lock live bookmark batch parent",
        })?
        .ok_or(BookmarkError::InvalidParent)?;

        let folder_title = request
            .folder_title
            .as_deref()
            .map(str::trim)
            .filter(|title| !title.is_empty());
        let folder_id = folder_title.map(|_| Uuid::now_v7());
        let target_id = folder_id.unwrap_or(parent_id);

        let mut seen = HashSet::new();
        if request.skip_duplicate_urls && folder_id.is_none() {
            seen.extend(
                bookmark_nodes::Entity::find()
                    .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
                    .filter(bookmark_nodes::Column::ParentId.eq(target_id))
                    .filter(bookmark_nodes::Column::NodeType.eq(NodeType::Bookmark.as_str()))
                    .filter(bookmark_nodes::Column::IsDeleted.eq(false))
                    .filter(bookmark_nodes::Column::UrlNormalized.is_in(urls.iter().cloned()))
                    .select_only()
                    .column(bookmark_nodes::Column::UrlNormalized)
                    .into_tuple::<String>()
                    .all(txn)
                    .await
                    .map_err(|_| BookmarkError::DatabaseQuery {
                        action: "load duplicate URLs for bookmark batch",
                    })?,
            );
        }

        let mut pending_node_models = Vec::with_capacity(request.items.len());
        let mut pending_meta_models =
            Vec::with_capacity(request.items.len() + usize::from(folder_id.is_some()));
        let mut created_ids = Vec::with_capacity(request.items.len());
        let mut skipped_duplicates = 0;

        let folder_model = if let (Some(fid), Some(title)) = (folder_id, folder_title) {
            pending_meta_models.push(uniform_meta_active_model(fid, None)?);
            Some(
                bookmark_nodes::ActiveModel {
                    id: Set(fid),
                    library_id: Set(library_id),
                    node_type: Set(NodeType::Folder.as_str().to_owned()),
                    parent_id: Set(Some(parent_id)),
                    sort_key: Set(CreateNodeRequest::fallback_sort_key()),
                    title: Set(title.to_owned()),
                    url: Set(None),
                    url_normalized: Set(None),
                    ..Default::default()
                }
                .insert(txn)
                .await
                .map_err(|_| BookmarkError::DatabaseQuery {
                    action: "insert bookmark batch folder",
                })?,
            )
        } else {
            None
        };

        for (item, normalized_url) in request.items.iter().zip(urls) {
            if request.skip_duplicate_urls && !seen.insert(normalized_url.clone()) {
                skipped_duplicates += 1;
                continue;
            }
            let node_id = Uuid::now_v7();
            let meta_model = uniform_meta_active_model(node_id, item.meta.as_ref())?;
            let url = Some(item.url.trim().to_owned());
            pending_node_models.push(bookmark_nodes::ActiveModel {
                id: Set(node_id),
                library_id: Set(library_id),
                node_type: Set(NodeType::Bookmark.as_str().to_owned()),
                parent_id: Set(Some(target_id)),
                sort_key: Set(CreateNodeRequest::fallback_sort_key()),
                title: Set(item.title.trim().to_owned()),
                url: Set(url),
                url_normalized: Set(Some(normalized_url)),
                ..Default::default()
            });
            pending_meta_models.push(meta_model);
            created_ids.push(node_id);
        }

        let mut inserted_nodes: HashMap<Uuid, bookmark_nodes::Model> =
            insert_nodes_batch(txn, pending_node_models)
                .await?
                .into_iter()
                .map(|node| (node.id, node))
                .collect();
        let mut inserted_metas: HashMap<Uuid, BookmarkMetaView> =
            insert_metas_batch(txn, pending_meta_models)
                .await?
                .into_iter()
                .map(|meta| (meta.node_id, meta_view(meta)))
                .collect();

        let mut revisions =
            Vec::with_capacity(created_ids.len() + usize::from(folder_model.is_some()));
        let folder = folder_model.map(|node| {
            revisions.push((
                node.id,
                "node.create",
                json!({ "node": node_payload(&node) }),
            ));
            let meta = inserted_metas.remove(&node.id).unwrap_or_default();
            node_view(node, meta)
        });
        let mut created = Vec::with_capacity(created_ids.len());
        for id in created_ids {
            let node = inserted_nodes
                .remove(&id)
                .ok_or(BookmarkError::DatabaseQuery {
                    action: "match inserted bookmark batch node",
                })?;
            revisions.push((
                node.id,
                "node.create",
                json!({ "node": node_payload(&node) }),
            ));
            let meta = inserted_metas.remove(&id).unwrap_or_default();
            created.push(node_view(node, meta));
        }
        Self::insert_revisions_batch(txn, library_id, owner_user_id, revisions).await?;

        insert_bookmark_audit(
            txn,
            owner_user_id,
            library_id,
            "bookmark.batch.create",
            json!({
                "folderId": target_id,
                "createdCount": created.len(),
                "skippedDuplicates": skipped_duplicates,
            }),
        )
        .await?;
        Ok(BatchCreateNodesResponse {
            folder,
            created,
            skipped_duplicates,
        })
    }

    pub async fn update_node(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        node_id: Uuid,
        request: &UpdateNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let node = Self::update_node_model(txn, access, owner_user_id, node_id, request).await?;
        load_node_view(txn, node).await
    }

    async fn update_node_model(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        node_id: Uuid,
        request: &UpdateNodeRequest,
    ) -> BookmarkResult<bookmark_nodes::Model> {
        let node = Self::lock_live_node(txn, access, owner_user_id, node_id).await?;
        Self::ensure_not_root(&node)?;
        let node_type = NodeType::from_db(&node.node_type)?;
        let next_title = request
            .title
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or(node.title.as_str())
            .to_owned();
        if node_type != NodeType::Bookmark && request.url.is_some() {
            return Err(BookmarkError::InvalidNodeType);
        }
        let next_url = request
            .url
            .as_deref()
            .or(node.url.as_deref())
            .map(str::trim);
        let url_normalized = node_type.normalized_url(next_url)?;

        let mut update = bookmark_nodes::ActiveModel {
            id: Set(node_id),
            title: Set(next_title),
            url: Set(next_url.map(str::to_owned)),
            url_normalized: Set(url_normalized),
            ..Default::default()
        };
        if let Some(sort_key) = request
            .sort_key
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            update.sort_key = Set(sort_key.to_owned());
        }

        let updated = update
            .update(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "update bookmark node",
            })?;

        Self::append_revision(
            txn,
            updated.library_id,
            node_id,
            owner_user_id,
            "node.update",
            json!({ "node": node_payload(&updated) }),
        )
        .await?;

        Ok(updated)
    }

    pub async fn update_node_meta(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        node_id: Uuid,
        request: &UpdateNodeMetaRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let node = Self::lock_live_node(txn, access, owner_user_id, node_id).await?;
        Self::ensure_not_root(&node)?;
        if node.node_type == NodeType::Separator.as_str() {
            return Err(BookmarkError::InvalidNodeType);
        }

        let mut patch = validated_meta_patch(request)?;
        patch.node_id = Set(node_id);
        let existing = bookmark_meta::Entity::find_by_id(node_id)
            .one(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load bookmark metadata for patch",
            })?;
        let meta = save_bookmark_meta(txn, patch, existing.is_some()).await?;

        let node = Self::record_meta_update(txn, owner_user_id, node, &meta).await?;
        insert_bookmark_audit(
            txn,
            owner_user_id,
            node.library_id,
            "bookmark.meta.update",
            json!({ "nodeId": node_id }),
        )
        .await?;
        Ok(node_view(node, meta))
    }

    async fn record_meta_update(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        node: bookmark_nodes::Model,
        meta: &BookmarkMetaView,
    ) -> BookmarkResult<bookmark_nodes::Model> {
        let node_id = node.id;
        let node = bookmark_nodes::ActiveModel {
            id: Set(node_id),
            updated_at: Set(Utc::now().fixed_offset()),
            ..Default::default()
        }
        .update(txn)
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "touch bookmark node for metadata patch",
        })?;
        Self::append_revision(
            txn,
            node.library_id,
            node_id,
            owner_user_id,
            "node.meta.update",
            json!({ "node": node_payload(&node), "meta": meta }),
        )
        .await?;
        Ok(node)
    }

    pub async fn move_node(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        node_id: Uuid,
        request: &MoveNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let node = Self::lock_live_node(txn, access, owner_user_id, node_id).await?;
        Self::ensure_not_root(&node)?;
        let parent = Self::folder_parent(txn, node.library_id, request.parent_id).await?;
        if parent.id == node_id || Self::is_descendant(txn, node_id, parent.id).await? {
            return Err(BookmarkError::InvalidParent);
        }
        let updated = Self::move_node_model(txn, owner_user_id, node, request).await?;
        load_node_view(txn, updated).await
    }

    async fn move_node_model(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        node: bookmark_nodes::Model,
        request: &MoveNodeRequest,
    ) -> BookmarkResult<bookmark_nodes::Model> {
        let node_id = node.id;
        let sort_key = request
            .sort_key
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(CreateNodeRequest::fallback_sort_key);

        let updated = bookmark_nodes::ActiveModel {
            id: Set(node_id),
            parent_id: Set(Some(request.parent_id)),
            sort_key: Set(sort_key),
            ..Default::default()
        }
        .update(txn)
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "move bookmark node",
        })?;

        Self::append_revision(
            txn,
            updated.library_id,
            node_id,
            owner_user_id,
            "node.move",
            json!({ "node": node_payload(&updated), "parentId": request.parent_id }),
        )
        .await?;

        Ok(updated)
    }

    pub async fn delete_node(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        node_id: Uuid,
        request: &DeleteNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let node = Self::delete_node_model(txn, access, owner_user_id, node_id, request).await?;
        load_node_view(txn, node).await
    }

    async fn delete_node_model(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        node_id: Uuid,
        request: &DeleteNodeRequest,
    ) -> BookmarkResult<bookmark_nodes::Model> {
        let node = Self::lock_owned_node(txn, access, owner_user_id, node_id).await?;
        Self::ensure_not_root(&node)?;
        if node.is_deleted {
            return Ok(node);
        }

        let node_type = NodeType::from_db(&node.node_type)?;
        let live_descendants = if node_type == NodeType::Folder {
            if request.recursive {
                Self::descendant_nodes(txn, node.library_id, node.id)
                    .await?
                    .into_iter()
                    .filter(|descendant| !descendant.is_deleted)
                    .collect()
            } else {
                if Self::descendant_live_count(txn, node.library_id, node.id).await? > 0 {
                    return Err(BookmarkError::NonEmptyFolderRequiresRecursive);
                }
                Vec::new()
            }
        } else {
            Vec::new()
        };

        let mut ids = Vec::with_capacity(1 + live_descendants.len());
        ids.push(node.id);
        ids.extend(live_descendants.into_iter().map(|descendant| descendant.id));
        let updated = batch_update_deleted_state(txn, node.library_id, &ids, true).await?;
        let revisions = updated
            .iter()
            .map(|item| {
                (
                    item.id,
                    "node.delete",
                    json!({ "node": node_payload(item) }),
                )
            })
            .collect();
        Self::insert_revisions_batch(txn, node.library_id, owner_user_id, revisions).await?;
        updated
            .into_iter()
            .next()
            .ok_or(BookmarkError::NodeNotFound)
    }

    pub async fn restore_node(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        node_id: Uuid,
        recursive: bool,
    ) -> BookmarkResult<BookmarkNodeView> {
        let node = Self::lock_owned_node(txn, access, owner_user_id, node_id).await?;
        let parent_id = node.parent_id.ok_or(BookmarkError::RootNodeImmutable)?;
        Self::folder_parent(txn, node.library_id, parent_id).await?;

        let descendants = if recursive && node.node_type == NodeType::Folder.as_str() {
            Self::descendant_nodes(txn, node.library_id, node.id).await?
        } else {
            Vec::new()
        };
        let mut to_restore = Vec::new();
        if node.is_deleted {
            to_restore.push(node.id);
        }
        to_restore.extend(
            descendants
                .iter()
                .filter(|descendant| descendant.is_deleted)
                .map(|descendant| descendant.id),
        );
        let restored = if to_restore.is_empty() {
            node
        } else {
            let updated =
                batch_update_deleted_state(txn, node.library_id, &to_restore, false).await?;
            let revisions = updated
                .iter()
                .map(|item| {
                    (
                        item.id,
                        "node.restore",
                        json!({ "node": node_payload(item) }),
                    )
                })
                .collect();
            Self::insert_revisions_batch(txn, node.library_id, owner_user_id, revisions).await?;
            if node.is_deleted {
                updated
                    .into_iter()
                    .next()
                    .ok_or(BookmarkError::NodeNotFound)?
            } else {
                node
            }
        };
        load_node_view(txn, restored).await
    }

    pub async fn revisions(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        library_id: Uuid,
        after_clock: i64,
        limit: u64,
    ) -> BookmarkResult<RevisionFeedView> {
        Self::accessible_library(txn, access, owner_user_id, library_id).await?;
        let limit = limit.clamp(1, 500);
        let revisions = node_revisions::Entity::find()
            .filter(node_revisions::Column::LibraryId.eq(library_id))
            .filter(node_revisions::Column::LogicalClock.gt(after_clock))
            .order_by_asc(node_revisions::Column::LogicalClock)
            .limit(limit)
            .all(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load node revisions",
            })?;
        let to_clock = revisions
            .last()
            .map(|revision| revision.logical_clock)
            .unwrap_or(after_clock);
        let next_cursor = if revisions.len() as u64 == limit {
            Some(to_clock)
        } else {
            None
        };

        Ok(RevisionFeedView {
            library_id: library_id.to_string(),
            from_clock: after_clock,
            to_clock,
            revisions: revisions.into_iter().map(revision_view).collect(),
            next_cursor,
        })
    }

    pub async fn apply_locked_library_ops(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        library_id: Uuid,
        ops: &[LockedLibraryOp],
    ) -> BookmarkResult<()> {
        if ops.is_empty() {
            return Ok(());
        }
        Self::accessible_library(txn, LibraryAccess::Normal, owner_user_id, library_id).await?;

        let created_ids: HashSet<Uuid> = ops
            .iter()
            .filter_map(|op| match op {
                LockedLibraryOp::Create { node_id, .. } => Some(*node_id),
                _ => None,
            })
            .collect();
        let mut preload_ids = HashSet::new();
        for op in ops {
            match op {
                LockedLibraryOp::Create { parent_id, .. } => {
                    if !created_ids.contains(parent_id) {
                        preload_ids.insert(*parent_id);
                    }
                }
                LockedLibraryOp::RestoreStaged {
                    node_id, parent_id, ..
                } => {
                    preload_ids.insert(*node_id);
                    if !created_ids.contains(parent_id) {
                        preload_ids.insert(*parent_id);
                    }
                }
                LockedLibraryOp::Update { node_id, .. } | LockedLibraryOp::Delete { node_id } => {
                    preload_ids.insert(*node_id);
                }
                LockedLibraryOp::Move { node_id, request } => {
                    preload_ids.insert(*node_id);
                    if !created_ids.contains(&request.parent_id) {
                        preload_ids.insert(request.parent_id);
                    }
                }
            }
        }
        let mut existing = HashMap::new();
        let preload_vec: Vec<Uuid> = preload_ids.into_iter().collect();
        for chunk in preload_vec.chunks(4096) {
            for node in bookmark_nodes::Entity::find()
                .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
                .filter(bookmark_nodes::Column::Id.is_in(chunk.iter().copied()))
                .all(txn)
                .await
                .map_err(|_| BookmarkError::DatabaseQuery {
                    action: "preload sync target bookmark nodes",
                })?
            {
                existing.insert(node.id, node);
            }
        }
        let mut live_folders: HashSet<Uuid> = existing
            .values()
            .filter(|node| !node.is_deleted && node.node_type == NodeType::Folder.as_str())
            .map(|node| node.id)
            .collect();

        let mut pending_create_nodes: Vec<bookmark_nodes::ActiveModel> = Vec::new();
        let mut pending_create_metas: Vec<bookmark_meta::ActiveModel> = Vec::new();
        let mut pending_deletes: Vec<Uuid> = Vec::new();
        let mut revision_entries: Vec<PendingLockedRevision> = Vec::with_capacity(ops.len());
        let mut created_models: HashMap<Uuid, bookmark_nodes::Model> = HashMap::new();
        let mut deleted_models: HashMap<Uuid, bookmark_nodes::Model> = HashMap::new();

        for op in ops {
            if !matches!(op, LockedLibraryOp::Create { .. }) && !pending_create_nodes.is_empty() {
                flush_locked_creates(
                    txn,
                    &mut pending_create_nodes,
                    &mut pending_create_metas,
                    &mut created_models,
                    &mut existing,
                )
                .await?;
            }
            if !matches!(op, LockedLibraryOp::Delete { .. }) && !pending_deletes.is_empty() {
                flush_locked_deletes(
                    txn,
                    library_id,
                    &mut pending_deletes,
                    &mut existing,
                    &mut live_folders,
                    &mut deleted_models,
                )
                .await?;
            }
            match op {
                LockedLibraryOp::Create {
                    meta,
                    node_id,
                    parent_id,
                    request,
                } => {
                    if !live_folders.contains(parent_id) {
                        return Err(BookmarkError::InvalidParent);
                    }
                    let url_normalized =
                        request.node_type.normalized_url(request.url.as_deref())?;
                    let url = request
                        .url
                        .as_deref()
                        .map(str::trim)
                        .filter(|value| !value.is_empty())
                        .map(str::to_owned);
                    let sort_key = request
                        .sort_key
                        .as_deref()
                        .map(str::trim)
                        .filter(|value| !value.is_empty())
                        .map(ToOwned::to_owned)
                        .unwrap_or_else(CreateNodeRequest::fallback_sort_key);
                    pending_create_nodes.push(bookmark_nodes::ActiveModel {
                        id: Set(*node_id),
                        library_id: Set(library_id),
                        node_type: Set(request.node_type.as_str().to_owned()),
                        parent_id: Set(Some(*parent_id)),
                        sort_key: Set(sort_key),
                        title: Set(request.title.trim().to_owned()),
                        url: Set(url),
                        url_normalized: Set(url_normalized),
                        ..Default::default()
                    });
                    pending_create_metas.push(uniform_meta_active_model(*node_id, meta.as_ref())?);
                    if request.node_type == NodeType::Folder {
                        live_folders.insert(*node_id);
                    }
                    revision_entries.push(PendingLockedRevision::DeferredCreate(*node_id));
                }
                LockedLibraryOp::RestoreStaged {
                    node_id,
                    parent_id,
                    title,
                    url,
                    url_normalized,
                    sort_key,
                } => {
                    let node = existing.get(node_id).ok_or(BookmarkError::NodeNotFound)?;
                    Self::ensure_not_root(node)?;
                    if !live_folders.contains(parent_id) {
                        return Err(BookmarkError::InvalidParent);
                    }
                    let updated = bookmark_nodes::ActiveModel {
                        id: Set(*node_id),
                        parent_id: Set(Some(*parent_id)),
                        title: Set(title.clone()),
                        url: Set(url.clone()),
                        url_normalized: Set(url_normalized.clone()),
                        sort_key: Set(sort_key.clone()),
                        is_deleted: Set(false),
                        ..Default::default()
                    }
                    .update(txn)
                    .await
                    .map_err(|_| BookmarkError::DatabaseQuery {
                        action: "restore staged bookmark node",
                    })?;
                    if updated.node_type == NodeType::Folder.as_str() {
                        live_folders.insert(updated.id);
                    }
                    revision_entries.push(PendingLockedRevision::Ready(
                        updated.id,
                        "node.restore",
                        json!({ "node": node_payload(&updated) }),
                    ));
                    existing.insert(updated.id, updated);
                }
                LockedLibraryOp::Update { node_id, request } => {
                    let node = existing.get(node_id).ok_or(BookmarkError::NodeNotFound)?;
                    if node.is_deleted {
                        return Err(BookmarkError::NodeNotFound);
                    }
                    Self::ensure_not_root(node)?;
                    let update = build_node_update_model(node, request)?;
                    let updated =
                        update
                            .update(txn)
                            .await
                            .map_err(|_| BookmarkError::DatabaseQuery {
                                action: "update bookmark node",
                            })?;
                    revision_entries.push(PendingLockedRevision::Ready(
                        updated.id,
                        "node.update",
                        json!({ "node": node_payload(&updated) }),
                    ));
                    existing.insert(updated.id, updated);
                }
                LockedLibraryOp::Move { node_id, request } => {
                    let node = existing.get(node_id).ok_or(BookmarkError::NodeNotFound)?;
                    if node.is_deleted {
                        return Err(BookmarkError::NodeNotFound);
                    }
                    Self::ensure_not_root(node)?;
                    if !live_folders.contains(&request.parent_id) || request.parent_id == *node_id {
                        return Err(BookmarkError::InvalidParent);
                    }
                    if node.node_type == NodeType::Folder.as_str()
                        && Self::is_descendant(txn, *node_id, request.parent_id).await?
                    {
                        return Err(BookmarkError::InvalidParent);
                    }
                    let sort_key = request
                        .sort_key
                        .as_deref()
                        .map(str::trim)
                        .filter(|value| !value.is_empty())
                        .map(ToOwned::to_owned)
                        .unwrap_or_else(CreateNodeRequest::fallback_sort_key);
                    let updated = bookmark_nodes::ActiveModel {
                        id: Set(*node_id),
                        parent_id: Set(Some(request.parent_id)),
                        sort_key: Set(sort_key),
                        ..Default::default()
                    }
                    .update(txn)
                    .await
                    .map_err(|_| BookmarkError::DatabaseQuery {
                        action: "move bookmark node",
                    })?;
                    revision_entries.push(PendingLockedRevision::Ready(
                        updated.id,
                        "node.move",
                        json!({ "node": node_payload(&updated), "parentId": request.parent_id }),
                    ));
                    existing.insert(updated.id, updated);
                }
                LockedLibraryOp::Delete { node_id } => {
                    let node = existing.get(node_id).ok_or(BookmarkError::NodeNotFound)?;
                    Self::ensure_not_root(node)?;
                    if !node.is_deleted {
                        pending_deletes.push(*node_id);
                        revision_entries.push(PendingLockedRevision::DeferredDelete(*node_id));
                    }
                }
            }
        }
        if !pending_create_nodes.is_empty() {
            flush_locked_creates(
                txn,
                &mut pending_create_nodes,
                &mut pending_create_metas,
                &mut created_models,
                &mut existing,
            )
            .await?;
        }
        if !pending_deletes.is_empty() {
            flush_locked_deletes(
                txn,
                library_id,
                &mut pending_deletes,
                &mut existing,
                &mut live_folders,
                &mut deleted_models,
            )
            .await?;
        }

        let mut revisions = Vec::with_capacity(revision_entries.len());
        for entry in revision_entries {
            match entry {
                PendingLockedRevision::Ready(id, op_type, payload) => {
                    revisions.push((id, op_type, payload));
                }
                PendingLockedRevision::DeferredCreate(id) => {
                    let node = created_models
                        .remove(&id)
                        .ok_or(BookmarkError::DatabaseQuery {
                            action: "match created sync bookmark node",
                        })?;
                    revisions.push((id, "node.create", json!({ "node": node_payload(&node) })));
                }
                PendingLockedRevision::DeferredDelete(id) => {
                    let node = deleted_models
                        .remove(&id)
                        .ok_or(BookmarkError::DatabaseQuery {
                            action: "match deleted sync bookmark node",
                        })?;
                    revisions.push((id, "node.delete", json!({ "node": node_payload(&node) })));
                }
            }
        }
        Self::insert_revisions_batch(txn, library_id, owner_user_id, revisions).await?;
        Ok(())
    }

    async fn descendant_live_count(
        txn: &DatabaseTransaction,
        library_id: Uuid,
        ancestor_id: Uuid,
    ) -> BookmarkResult<u64> {
        // Recursive subtree count uses PostgreSQL CYCLE protection and binds inputs.
        let row = txn
            .query_one_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                "WITH RECURSIVE subtree AS (
                     SELECT id, is_deleted
                     FROM bookmark_nodes
                     WHERE library_id = $1 AND parent_id = $2
                     UNION ALL
                     SELECT child.id, child.is_deleted
                     FROM bookmark_nodes child
                     JOIN subtree s ON child.parent_id = s.id AND child.library_id = $1
                 ) CYCLE id SET is_cycle USING visited
                 SELECT COUNT(*)::bigint AS live_count
                 FROM subtree
                 WHERE NOT is_cycle AND NOT is_deleted",
                [library_id.into(), ancestor_id.into()],
            ))
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "count live bookmark descendants",
            })?;
        let count = row
            .map(|row| row.try_get::<i64>("", "live_count"))
            .transpose()
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "decode live bookmark descendant count",
            })?
            .unwrap_or(0);
        Ok(u64::try_from(count).unwrap_or(0))
    }

    async fn owned_library(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        library_id: Uuid,
    ) -> BookmarkResult<libraries::Model> {
        libraries::Entity::find_by_id(library_id)
            .filter(libraries::Column::OwnerUserId.eq(owner_user_id))
            .one(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load owned library",
            })?
            .ok_or(BookmarkError::LibraryNotFound)
    }

    async fn accessible_library(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        library_id: Uuid,
    ) -> BookmarkResult<libraries::Model> {
        let library = Self::owned_library(txn, owner_user_id, library_id).await?;
        Self::ensure_library_access(txn, access, owner_user_id, &library).await?;
        Ok(library)
    }

    async fn lock_owned_library(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        library_id: Uuid,
        lock: LockType,
    ) -> BookmarkResult<libraries::Model> {
        libraries::Entity::find_by_id(library_id)
            .filter(libraries::Column::OwnerUserId.eq(owner_user_id))
            .lock(lock)
            .one(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "lock owned library",
            })?
            .ok_or(BookmarkError::LibraryNotFound)
    }

    async fn lock_accessible_library(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        library_id: Uuid,
        lock: LockType,
    ) -> BookmarkResult<libraries::Model> {
        // Serialize topology and metadata changes before taking node or Vault session locks.
        let library = Self::lock_owned_library(txn, owner_user_id, library_id, lock).await?;
        Self::ensure_library_access(txn, access, owner_user_id, &library).await?;
        Ok(library)
    }

    async fn ensure_library_access(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        library: &libraries::Model,
    ) -> BookmarkResult<()> {
        if library.kind != access.kind().as_str() {
            return Err(BookmarkError::LibraryNotFound);
        }
        if let LibraryAccess::Vault(context) = access {
            // A concurrent lock waits for operations already authorized by this session.
            vault_unlock_sessions::active_for_context(owner_user_id, context)
                .filter(vault_unlock_sessions::Column::LibraryId.eq(library.id))
                .order_by_desc(vault_unlock_sessions::Column::ExpiresAt)
                .order_by_desc(vault_unlock_sessions::Column::Id)
                .lock_shared()
                .one(txn)
                .await
                .map_err(|_| BookmarkError::DatabaseQuery {
                    action: "check vault unlock session",
                })?
                .ok_or(BookmarkError::VaultUnlockRequired)?;
        }
        Ok(())
    }

    async fn owned_node(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        node_id: Uuid,
    ) -> BookmarkResult<bookmark_nodes::Model> {
        let node = bookmark_nodes::Entity::find_by_id(node_id)
            .one(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load bookmark node",
            })?
            .ok_or(BookmarkError::NodeNotFound)?;
        Self::accessible_library(txn, access, owner_user_id, node.library_id).await?;
        Ok(node)
    }

    async fn lock_owned_node(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        node_id: Uuid,
    ) -> BookmarkResult<bookmark_nodes::Model> {
        let library_id = bookmark_nodes::Entity::find_by_id(node_id)
            .select_only()
            .column(bookmark_nodes::Column::LibraryId)
            .into_tuple::<Uuid>()
            .one(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "locate bookmark node",
            })?
            .ok_or(BookmarkError::NodeNotFound)?;
        Self::lock_accessible_library(
            txn,
            access,
            owner_user_id,
            library_id,
            LockType::NoKeyUpdate,
        )
        .await
        .map_err(|error| match error {
            BookmarkError::LibraryNotFound => BookmarkError::NodeNotFound,
            error => error,
        })?;
        bookmark_nodes::Entity::find_by_id(node_id)
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .one(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load bookmark node for mutation",
            })?
            .ok_or(BookmarkError::NodeNotFound)
    }

    async fn lock_live_node(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        node_id: Uuid,
    ) -> BookmarkResult<bookmark_nodes::Model> {
        let node = Self::lock_owned_node(txn, access, owner_user_id, node_id).await?;
        if node.is_deleted {
            return Err(BookmarkError::NodeNotFound);
        }
        Ok(node)
    }

    async fn owned_live_node(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner_user_id: Uuid,
        node_id: Uuid,
    ) -> BookmarkResult<bookmark_nodes::Model> {
        let node = Self::owned_node(txn, access, owner_user_id, node_id).await?;
        if node.is_deleted {
            return Err(BookmarkError::NodeNotFound);
        }
        Ok(node)
    }

    async fn folder_parent(
        txn: &DatabaseTransaction,
        library_id: Uuid,
        parent_id: Uuid,
    ) -> BookmarkResult<bookmark_nodes::Model> {
        let parent = bookmark_nodes::Entity::find_by_id(parent_id)
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .one(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load parent bookmark node",
            })?
            .ok_or(BookmarkError::InvalidParent)?;

        if parent.is_deleted || parent.node_type != NodeType::Folder.as_str() {
            return Err(BookmarkError::InvalidParent);
        }

        Ok(parent)
    }

    fn ensure_not_root(node: &bookmark_nodes::Model) -> BookmarkResult<()> {
        if node.parent_id.is_none() {
            return Err(BookmarkError::RootNodeImmutable);
        }
        Ok(())
    }

    async fn is_descendant(
        txn: &DatabaseTransaction,
        ancestor_id: Uuid,
        candidate_id: Uuid,
    ) -> BookmarkResult<bool> {
        // Recursive ancestor walk uses PostgreSQL CYCLE protection and binds inputs.
        let row = txn
            .query_one_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                "WITH RECURSIVE ancestors AS (
                     SELECT id, parent_id, 0 AS depth
                     FROM bookmark_nodes
                     WHERE id = $1
                     UNION ALL
                     SELECT n.id, n.parent_id, a.depth + 1
                     FROM bookmark_nodes n
                     JOIN ancestors a ON n.id = a.parent_id
                     WHERE a.depth < 128
                 ) CYCLE id SET is_cycle USING visited
                 SELECT
                     coalesce(bool_or(parent_id = $2), false) AS is_descendant,
                     coalesce(bool_or(is_cycle OR (depth = 128 AND parent_id IS NOT NULL)), false) AS invalid_chain
                 FROM ancestors",
                [candidate_id.into(), ancestor_id.into()],
            ))
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "walk bookmark ancestor chain",
            })?
            .ok_or(BookmarkError::DatabaseQuery {
                action: "decode bookmark ancestor walk",
            })?;
        let is_descendant: bool =
            row.try_get("", "is_descendant")
                .map_err(|_| BookmarkError::DatabaseQuery {
                    action: "decode bookmark ancestor walk",
                })?;
        if is_descendant {
            return Ok(true);
        }
        let invalid_chain: bool =
            row.try_get("", "invalid_chain")
                .map_err(|_| BookmarkError::DatabaseQuery {
                    action: "decode bookmark ancestor walk",
                })?;
        if invalid_chain {
            return Err(BookmarkError::InvalidParent);
        }
        Ok(false)
    }

    async fn descendant_nodes(
        txn: &DatabaseTransaction,
        library_id: Uuid,
        ancestor_id: Uuid,
    ) -> BookmarkResult<Vec<bookmark_nodes::Model>> {
        // Recursive subtree fetch uses PostgreSQL CYCLE protection and breadth-first ordering.
        let rows = txn
            .query_all_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                "WITH RECURSIVE subtree AS (
                     SELECT n.*, 1 AS depth
                     FROM bookmark_nodes n
                     WHERE n.library_id = $1 AND n.parent_id = $2
                     UNION ALL
                     SELECT child.*, s.depth + 1
                     FROM bookmark_nodes child
                     JOIN subtree s ON child.parent_id = s.id AND child.library_id = $1
                 ) CYCLE id SET is_cycle USING visited
                 SELECT id, library_id, node_type, parent_id, sort_key, title, url, url_normalized,
                        content_hash, is_deleted, created_at, updated_at
                 FROM subtree
                 WHERE NOT is_cycle
                 ORDER BY depth ASC, sort_key ASC, id ASC",
                [library_id.into(), ancestor_id.into()],
            ))
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load bookmark descendants",
            })?;
        rows.iter()
            .map(|row| bookmark_nodes::Model::from_query_result(row, ""))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "decode bookmark descendants",
            })
    }

    async fn descendant_nodes_for_folders(
        txn: &DatabaseTransaction,
        library_id: Uuid,
        folder_ids: &[Uuid],
    ) -> BookmarkResult<Vec<bookmark_nodes::Model>> {
        if folder_ids.is_empty() {
            return Ok(Vec::new());
        }
        // Recursive subtree fetch uses PostgreSQL CYCLE protection and binds inputs.
        let rows = txn
            .query_all_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                "WITH RECURSIVE subtree AS (
                     SELECT n.*
                     FROM bookmark_nodes n
                     WHERE n.library_id = $1 AND n.parent_id = ANY($2::uuid[])
                     UNION ALL
                     SELECT child.*
                     FROM bookmark_nodes child
                     JOIN subtree s ON child.parent_id = s.id AND child.library_id = $1
                 ) CYCLE id SET is_cycle USING visited
                 SELECT DISTINCT ON (id)
                        id, library_id, node_type, parent_id, sort_key, title, url, url_normalized,
                        content_hash, is_deleted, created_at, updated_at
                 FROM subtree
                 WHERE NOT is_cycle
                 ORDER BY id ASC",
                [library_id.into(), folder_ids.to_vec().into()],
            ))
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load bookmark folder descendants",
            })?;
        let mut nodes = rows
            .iter()
            .map(|row| bookmark_nodes::Model::from_query_result(row, ""))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "decode bookmark folder descendants",
            })?;
        nodes.sort_by(|left, right| (&left.sort_key, left.id).cmp(&(&right.sort_key, right.id)));
        Ok(nodes)
    }

    async fn insert_empty_meta(txn: &DatabaseTransaction, node_id: Uuid) -> BookmarkResult<()> {
        bookmark_meta::ActiveModel {
            node_id: Set(node_id),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "insert bookmark metadata",
        })?;
        Ok(())
    }

    async fn library_head(
        txn: &DatabaseTransaction,
        library_id: Uuid,
    ) -> BookmarkResult<library_heads::Model> {
        library_heads::Entity::find_by_id(library_id)
            .one(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load library head",
            })?
            .ok_or(BookmarkError::LibraryNotFound)
    }

    async fn append_revision(
        txn: &DatabaseTransaction,
        library_id: Uuid,
        node_id: Uuid,
        actor_id: Uuid,
        op_type: &'static str,
        payload: serde_json::Value,
    ) -> BookmarkResult<RevisionView> {
        let logical_clock = next_library_clock(txn, library_id).await?;
        let revision = node_revisions::ActiveModel {
            rev_id: Set(Uuid::now_v7()),
            library_id: Set(library_id),
            node_id: Set(node_id),
            actor_type: Set(ACTOR_USER.to_owned()),
            actor_id: Set(Some(actor_id)),
            op_type: Set(op_type.to_owned()),
            payload_json: Set(payload),
            logical_clock: Set(logical_clock),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "insert node revision",
        })?;

        Ok(revision_view(revision))
    }

    pub(super) async fn insert_revisions_batch(
        txn: &DatabaseTransaction,
        library_id: Uuid,
        actor_id: Uuid,
        entries: Vec<(Uuid, &'static str, Value)>,
    ) -> BookmarkResult<Option<i64>> {
        if entries.is_empty() {
            return Ok(None);
        }
        let count = entries.len();
        let first_clock = allocate_library_clocks(txn, library_id, count).await?;
        let models: Vec<node_revisions::ActiveModel> = entries
            .into_iter()
            .enumerate()
            .map(
                |(offset, (node_id, op_type, payload))| node_revisions::ActiveModel {
                    rev_id: Set(Uuid::now_v7()),
                    library_id: Set(library_id),
                    node_id: Set(node_id),
                    actor_type: Set(ACTOR_USER.to_owned()),
                    actor_id: Set(Some(actor_id)),
                    op_type: Set(op_type.to_owned()),
                    payload_json: Set(payload),
                    logical_clock: Set(first_clock + offset as i64),
                    ..Default::default()
                },
            )
            .collect();
        for chunk in models.chunks(REVISION_INSERT_CHUNK_SIZE) {
            node_revisions::Entity::insert_many(chunk.iter().cloned())
                .exec_without_returning(txn)
                .await
                .map_err(|_| BookmarkError::DatabaseQuery {
                    action: "batch insert node revisions",
                })?;
        }
        Ok(Some(first_clock + count as i64 - 1))
    }
}

async fn next_library_clock(txn: &DatabaseTransaction, library_id: Uuid) -> BookmarkResult<i64> {
    allocate_library_clocks(txn, library_id, 1).await
}

/// Atomically reserves `count` contiguous revision clocks in one `library_heads` update
/// and returns the first clock in the reserved range.
async fn allocate_library_clocks(
    txn: &DatabaseTransaction,
    library_id: Uuid,
    count: usize,
) -> BookmarkResult<i64> {
    use library_heads::Column::{CurrentRevisionClock, LibraryId, UpdatedAt};

    let delta = i64::try_from(count).map_err(|_| BookmarkError::InvalidRequest)?;
    if delta <= 0 {
        return Err(BookmarkError::InvalidRequest);
    }
    let row = txn
        .query_one(
            Query::update()
                .table(library_heads::Entity)
                .value(
                    CurrentRevisionClock,
                    Expr::col(CurrentRevisionClock).add(delta),
                )
                .value(UpdatedAt, Expr::current_timestamp())
                .and_where(Expr::col(LibraryId).eq(library_id))
                .returning_col(CurrentRevisionClock),
        )
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "advance library revision clock",
        })?
        .ok_or(BookmarkError::LibraryNotFound)?;

    let end_clock = row
        .try_get::<i64>("", "current_revision_clock")
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "read advanced library revision clock",
        })?;
    Ok(end_clock - delta + 1)
}

async fn insert_nodes_batch(
    txn: &DatabaseTransaction,
    models: Vec<bookmark_nodes::ActiveModel>,
) -> BookmarkResult<Vec<bookmark_nodes::Model>> {
    if models.is_empty() {
        return Ok(Vec::new());
    }
    let mut inserted = Vec::with_capacity(models.len());
    for chunk in models.chunks(NODE_INSERT_CHUNK_SIZE) {
        let rows = bookmark_nodes::Entity::insert_many(chunk.iter().cloned())
            .exec_with_returning(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "batch insert bookmark nodes",
            })?;
        inserted.extend(rows);
    }
    Ok(inserted)
}

async fn insert_metas_batch(
    txn: &DatabaseTransaction,
    models: Vec<bookmark_meta::ActiveModel>,
) -> BookmarkResult<Vec<bookmark_meta::Model>> {
    if models.is_empty() {
        return Ok(Vec::new());
    }
    let mut inserted = Vec::with_capacity(models.len());
    for chunk in models.chunks(NODE_INSERT_CHUNK_SIZE) {
        let rows = bookmark_meta::Entity::insert_many(chunk.iter().cloned())
            .exec_with_returning(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "batch insert bookmark metadata",
            })?;
        inserted.extend(rows);
    }
    Ok(inserted)
}

async fn insert_metas_batch_without_returning(
    txn: &DatabaseTransaction,
    models: Vec<bookmark_meta::ActiveModel>,
) -> BookmarkResult<()> {
    if models.is_empty() {
        return Ok(());
    }
    for chunk in models.chunks(NODE_INSERT_CHUNK_SIZE) {
        bookmark_meta::Entity::insert_many(chunk.iter().cloned())
            .exec_without_returning(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "batch insert bookmark metadata",
            })?;
    }
    Ok(())
}

pub(super) async fn batch_update_deleted_state(
    txn: &DatabaseTransaction,
    library_id: Uuid,
    ids: &[Uuid],
    is_deleted: bool,
) -> BookmarkResult<Vec<bookmark_nodes::Model>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut by_id = HashMap::with_capacity(ids.len());
    for chunk in ids.chunks(4096) {
        let rows = bookmark_nodes::Entity::update_many()
            .col_expr(bookmark_nodes::Column::IsDeleted, Expr::value(is_deleted))
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .filter(bookmark_nodes::Column::Id.is_in(chunk.iter().copied()))
            .exec_with_returning(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "batch update bookmark node deleted state",
            })?;
        for row in rows {
            by_id.insert(row.id, row);
        }
    }
    ids.iter()
        .map(|id| by_id.remove(id).ok_or(BookmarkError::NodeNotFound))
        .collect()
}

/// Builds a `bookmark_meta::ActiveModel` with a uniform set of `Set` columns so multiple rows
/// can be safely batched in a single SeaORM `insert_many` statement.
fn uniform_meta_active_model(
    node_id: Uuid,
    patch: Option<&UpdateNodeMetaRequest>,
) -> BookmarkResult<bookmark_meta::ActiveModel> {
    let mut description: Option<String> = None;
    let mut tags: Vec<String> = Vec::new();
    let mut starred = false;
    let mut reading_state: Option<String> = None;

    if let Some(patch) = patch {
        let validated = validated_meta_patch(patch)?;
        if let sea_orm::ActiveValue::Set(value) = validated.description {
            description = value;
        }
        if let sea_orm::ActiveValue::Set(value) = validated.tags {
            tags = value;
        }
        if let sea_orm::ActiveValue::Set(value) = validated.starred {
            starred = value;
        }
        if let sea_orm::ActiveValue::Set(value) = validated.reading_state {
            reading_state = value;
        }
    }

    Ok(bookmark_meta::ActiveModel {
        node_id: Set(node_id),
        description: Set(description),
        tags: Set(tags),
        starred: Set(starred),
        reading_state: Set(reading_state),
        ..Default::default()
    })
}

fn build_node_update_model(
    node: &bookmark_nodes::Model,
    request: &UpdateNodeRequest,
) -> BookmarkResult<bookmark_nodes::ActiveModel> {
    let node_type = NodeType::from_db(&node.node_type)?;
    let next_title = request
        .title
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(node.title.as_str())
        .to_owned();
    if node_type != NodeType::Bookmark && request.url.is_some() {
        return Err(BookmarkError::InvalidNodeType);
    }
    let next_url = request
        .url
        .as_deref()
        .or(node.url.as_deref())
        .map(str::trim);
    let url_normalized = node_type.normalized_url(next_url)?;

    let mut update = bookmark_nodes::ActiveModel {
        id: Set(node.id),
        title: Set(next_title),
        url: Set(next_url.map(str::to_owned)),
        url_normalized: Set(url_normalized),
        ..Default::default()
    };
    if let Some(sort_key) = request
        .sort_key
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        update.sort_key = Set(sort_key.to_owned());
    }
    Ok(update)
}

enum PendingLockedRevision {
    Ready(Uuid, &'static str, Value),
    DeferredCreate(Uuid),
    DeferredDelete(Uuid),
}

async fn flush_locked_creates(
    txn: &DatabaseTransaction,
    pending_nodes: &mut Vec<bookmark_nodes::ActiveModel>,
    pending_metas: &mut Vec<bookmark_meta::ActiveModel>,
    created_models: &mut HashMap<Uuid, bookmark_nodes::Model>,
    existing: &mut HashMap<Uuid, bookmark_nodes::Model>,
) -> BookmarkResult<()> {
    let nodes = std::mem::take(pending_nodes);
    let metas = std::mem::take(pending_metas);
    let inserted = insert_nodes_batch(txn, nodes).await?;
    insert_metas_batch_without_returning(txn, metas).await?;
    for node in inserted {
        existing.insert(node.id, node.clone());
        created_models.insert(node.id, node);
    }
    Ok(())
}

async fn flush_locked_deletes(
    txn: &DatabaseTransaction,
    library_id: Uuid,
    pending_deletes: &mut Vec<Uuid>,
    existing: &mut HashMap<Uuid, bookmark_nodes::Model>,
    live_folders: &mut HashSet<Uuid>,
    deleted_models: &mut HashMap<Uuid, bookmark_nodes::Model>,
) -> BookmarkResult<()> {
    let delete_ids = std::mem::take(pending_deletes);
    if delete_ids.is_empty() {
        return Ok(());
    }
    let delete_pos: HashMap<Uuid, usize> = delete_ids
        .iter()
        .enumerate()
        .map(|(index, &id)| (id, index))
        .collect();
    let folder_ids: Vec<Uuid> = delete_ids
        .iter()
        .copied()
        .filter(|id| {
            existing
                .get(id)
                .is_some_and(|node| node.node_type == NodeType::Folder.as_str())
        })
        .collect();
    if !folder_ids.is_empty() {
        for chunk in folder_ids.chunks(4096) {
            let live_children = bookmark_nodes::Entity::find()
                .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
                .filter(bookmark_nodes::Column::ParentId.is_in(chunk.iter().copied()))
                .filter(bookmark_nodes::Column::IsDeleted.eq(false))
                .select_only()
                .columns([bookmark_nodes::Column::Id, bookmark_nodes::Column::ParentId])
                .into_tuple::<(Uuid, Option<Uuid>)>()
                .all(txn)
                .await
                .map_err(|_| BookmarkError::DatabaseQuery {
                    action: "verify deleted folders are empty",
                })?;
            for (child_id, parent_id) in live_children {
                let Some(parent_id) = parent_id else {
                    continue;
                };
                let parent_pos = delete_pos[&parent_id];
                if !delete_pos
                    .get(&child_id)
                    .is_some_and(|&child_pos| child_pos < parent_pos)
                {
                    return Err(BookmarkError::NonEmptyFolderRequiresRecursive);
                }
            }
        }
    }
    let updated = batch_update_deleted_state(txn, library_id, &delete_ids, true).await?;
    for node in updated {
        live_folders.remove(&node.id);
        existing.insert(node.id, node.clone());
        deleted_models.insert(node.id, node);
    }
    Ok(())
}

fn library_view(
    library: libraries::Model,
    kind: LibraryKind,
    current_revision_clock: i64,
) -> LibraryView {
    LibraryView {
        id: library.id.to_string(),
        kind,
        name: library.name,
        current_revision_clock,
        created_at: library.created_at.to_rfc3339(),
        updated_at: library.updated_at.to_rfc3339(),
    }
}

async fn load_node_view(
    txn: &DatabaseTransaction,
    node: bookmark_nodes::Model,
) -> BookmarkResult<BookmarkNodeView> {
    let meta = bookmark_meta::Entity::find_by_id(node.id)
        .one(txn)
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "load bookmark metadata",
        })?
        .map(meta_view)
        .unwrap_or_default();
    Ok(node_view(node, meta))
}

fn meta_view(meta: bookmark_meta::Model) -> BookmarkMetaView {
    BookmarkMetaView {
        description: meta.description,
        tags: meta.tags,
        starred: meta.starred,
        reading_state: meta
            .reading_state
            .as_deref()
            .and_then(|state| state.parse().ok()),
        page_title: meta.page_title,
        canonical_url: meta.canonical_url,
        favicon_asset_id: meta.favicon_asset_id.map(|id| id.to_string()),
    }
}

async fn save_bookmark_meta(
    txn: &DatabaseTransaction,
    patch: bookmark_meta::ActiveModel,
    exists: bool,
) -> BookmarkResult<BookmarkMetaView> {
    let meta = if exists {
        patch.update(txn).await
    } else {
        patch.insert(txn).await
    }
    .map_err(|_| BookmarkError::DatabaseQuery {
        action: "save bookmark metadata",
    })?;
    Ok(meta_view(meta))
}

pub(crate) fn validated_meta_patch(
    request: &UpdateNodeMetaRequest,
) -> BookmarkResult<bookmark_meta::ActiveModel> {
    if *request == UpdateNodeMetaRequest::default() {
        return Err(BookmarkError::InvalidRequest);
    }
    let mut patch: bookmark_meta::ActiveModel = Default::default();
    if let Some(description) = request.description.as_deref().map(str::trim) {
        if description.chars().count() > 4000 || description.contains('\0') {
            return Err(BookmarkError::InvalidRequest);
        }
        patch.description = Set((!description.is_empty()).then(|| description.to_owned()));
    }
    if let Some(tags) = &request.tags {
        let normalized = normalize_tags(tags.iter().map(String::as_str));
        if tags.len() > 50
            || normalized
                .iter()
                .any(|tag| tag.chars().count() > 64 || tag.contains('\0'))
        {
            return Err(BookmarkError::InvalidRequest);
        }
        patch.tags = Set(normalized);
    }
    if let Some(starred) = request.starred {
        patch.starred = Set(starred);
    }
    if let Some(reading_state) = request.reading_state.as_deref().map(str::trim) {
        let state = (!reading_state.is_empty())
            .then(|| reading_state.parse::<ReadingState>())
            .transpose()?;
        patch.reading_state = Set(state.map(|state| state.as_str().to_owned()));
    }
    Ok(patch)
}

async fn insert_bookmark_audit(
    txn: &DatabaseTransaction,
    owner_user_id: Uuid,
    library_id: Uuid,
    event_type: &str,
    payload: Value,
) -> BookmarkResult<()> {
    insert_audit(txn, owner_user_id, Some(library_id), event_type, payload).await
}

async fn insert_audit(
    txn: &DatabaseTransaction,
    owner_user_id: Uuid,
    library_id: Option<Uuid>,
    event_type: &str,
    payload: Value,
) -> BookmarkResult<()> {
    audit_events::ActiveModel {
        id: Set(Uuid::now_v7()),
        user_id: Set(Some(owner_user_id)),
        library_id: Set(library_id),
        event_type: Set(event_type.to_owned()),
        payload_json: Set(payload),
        ..Default::default()
    }
    .insert(txn)
    .await
    .map_err(|_| BookmarkError::DatabaseQuery {
        action: "audit bookmark operation",
    })?;
    Ok(())
}

pub(crate) fn node_view(node: bookmark_nodes::Model, meta: BookmarkMetaView) -> BookmarkNodeView {
    BookmarkNodeView {
        id: node.id.to_string(),
        library_id: node.library_id.to_string(),
        parent_id: node.parent_id.map(|id| id.to_string()),
        node_type: node.node_type,
        title: node.title,
        sort_key: node.sort_key,
        url: node.url,
        url_normalized: node.url_normalized,
        is_deleted: node.is_deleted,
        meta,
        created_at: node.created_at.to_rfc3339(),
        updated_at: node.updated_at.to_rfc3339(),
    }
}

fn revision_view(revision: node_revisions::Model) -> RevisionView {
    RevisionView {
        rev_id: revision.rev_id.to_string(),
        library_id: revision.library_id.to_string(),
        node_id: revision.node_id.to_string(),
        actor_type: revision.actor_type,
        actor_id: revision.actor_id.map(|id| id.to_string()),
        op_type: revision.op_type,
        payload: revision.payload_json,
        logical_clock: revision.logical_clock,
        created_at: revision.created_at.to_rfc3339(),
    }
}

fn node_payload(node: &bookmark_nodes::Model) -> serde_json::Value {
    json!({
        "id": node.id,
        "libraryId": node.library_id,
        "parentId": node.parent_id,
        "nodeType": node.node_type,
        "title": node.title,
        "sortKey": node.sort_key,
        "url": node.url,
        "urlNormalized": node.url_normalized,
        "isDeleted": node.is_deleted,
    })
}

fn nodes_by_parent(
    nodes: &[bookmark_nodes::Model],
) -> HashMap<Option<Uuid>, Vec<bookmark_nodes::Model>> {
    let mut by_parent = HashMap::<Option<Uuid>, Vec<bookmark_nodes::Model>>::new();
    for node in nodes {
        by_parent
            .entry(node.parent_id)
            .or_default()
            .push(node.clone());
    }
    by_parent
}

fn vault_library_summary(
    library: LibraryView,
    session: Option<vault_unlock_sessions::Model>,
) -> VaultLibrarySummaryView {
    VaultLibrarySummaryView {
        library,
        unlocked: session.is_some(),
        unlock_session_id: session.as_ref().map(|session| session.id.to_string()),
        expires_at: session
            .as_ref()
            .map(|session| session.expires_at.to_rfc3339()),
        auth_method: session
            .as_ref()
            .and_then(vault_unlock_sessions::Model::auth_method)
            .map(str::to_owned),
    }
}

fn db_error(action: &'static str) -> BookmarkError {
    BookmarkError::DatabaseQuery { action }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metadata_patch_validates_limits_and_preserves_omitted_fields() {
        for (request, code) in [
            (UpdateNodeMetaRequest::default(), "invalid_request"),
            (
                UpdateNodeMetaRequest {
                    description: Some("界".repeat(4001)),
                    ..Default::default()
                },
                "invalid_request",
            ),
            (
                UpdateNodeMetaRequest {
                    tags: Some((0..51).map(|index| index.to_string()).collect()),
                    ..Default::default()
                },
                "invalid_request",
            ),
            (
                UpdateNodeMetaRequest {
                    tags: Some(vec!["界".repeat(65)]),
                    ..Default::default()
                },
                "invalid_request",
            ),
            (
                UpdateNodeMetaRequest {
                    reading_state: Some("finished".to_owned()),
                    ..Default::default()
                },
                "invalid_reading_state",
            ),
        ] {
            assert_eq!(validated_meta_patch(&request).unwrap_err().code(), code);
        }

        let patch = validated_meta_patch(&UpdateNodeMetaRequest {
            description: Some(" ".to_owned()),
            reading_state: Some("\t".to_owned()),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(patch.description, Set(None));
        assert_eq!(patch.reading_state, Set(None));
        assert!(patch.tags.is_not_set());
        assert!(patch.starred.is_not_set());
    }
}
