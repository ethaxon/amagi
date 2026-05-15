use std::{
    collections::{HashMap, HashSet},
    future::Future,
    pin::Pin,
};

use amagi_db::entities::{
    bookmark_meta, bookmark_nodes, html_import_previews, libraries, library_heads, node_revisions,
};
use chrono::{Duration, Utc};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseTransaction, DbBackend, EntityTrait,
    IntoActiveModel, QueryFilter, QueryOrder, QuerySelect, Set, Statement,
};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    BookmarkError, BookmarkNodeDetailView, BookmarkNodeView, BookmarkResult, BookmarkTransferMode,
    CreateLibraryRequest, CreateNodeRequest, DeleteNodeRequest, HtmlExportRequest,
    HtmlExportSummaryView, HtmlExportView, HtmlImportApplyRequest, HtmlImportApplyView,
    HtmlImportPreviewRequest, HtmlImportPreviewView, HtmlImportSummaryView, LibraryKind,
    LibraryTreeView, LibraryView, MoveNodeRequest, NodeType, RevisionFeedView, RevisionView,
    UpdateNodeRequest,
    html_io::{HtmlBookmarkNode, parse_netscape_bookmarks, serialize_netscape_bookmarks},
    transfer::{
        HtmlImportPreviewPayload, TransferExclusions, import_payload, normalize_title,
        prepare_import_nodes, validate_export_mode, validate_import_mode,
    },
};

const ROOT_SORT_KEY: &str = "root";
const ACTOR_USER: &str = "user";

pub struct BookmarkRepository;

impl BookmarkRepository {
    pub async fn list_libraries(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> BookmarkResult<Vec<LibraryView>> {
        let libraries = libraries::Entity::find()
            .filter(libraries::Column::OwnerUserId.eq(owner_user_id))
            .order_by_asc(libraries::Column::CreatedAt)
            .all(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "list libraries",
            })?;

        let mut views = Vec::with_capacity(libraries.len());
        for library in libraries {
            let head = Self::library_head(txn, library.id).await?;
            views.push(library_view(library, head.current_revision_clock));
        }

        Ok(views)
    }

    pub async fn create_library(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        request: &CreateLibraryRequest,
    ) -> BookmarkResult<LibraryTreeView> {
        if request.kind != LibraryKind::Normal {
            return Err(BookmarkError::VaultNotSupportedInIter6);
        }

        let library_id = Uuid::now_v7();
        let root_id = Uuid::now_v7();
        let library = libraries::ActiveModel {
            id: Set(library_id),
            owner_user_id: Set(owner_user_id),
            kind: Set(LibraryKind::Normal.as_str().to_owned()),
            name: Set(request.name.trim().to_owned()),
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
            title: Set(request.name.trim().to_owned()),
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

        Ok(LibraryTreeView {
            library: library_view(library, revision.logical_clock),
            nodes: vec![node_view(root)],
        })
    }

    pub async fn tree(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        library_id: Uuid,
    ) -> BookmarkResult<LibraryTreeView> {
        let library = Self::owned_library(txn, owner_user_id, library_id).await?;
        let head = Self::library_head(txn, library_id).await?;
        let nodes = bookmark_nodes::Entity::find()
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .order_by_asc(bookmark_nodes::Column::ParentId)
            .order_by_asc(bookmark_nodes::Column::SortKey)
            .all(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load library tree",
            })?
            .into_iter()
            .map(node_view)
            .collect();

        Ok(LibraryTreeView {
            library: library_view(library, head.current_revision_clock),
            nodes,
        })
    }

    pub async fn node(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        node_id: Uuid,
    ) -> BookmarkResult<BookmarkNodeDetailView> {
        let node = Self::owned_live_node(txn, owner_user_id, node_id).await?;
        let library = Self::owned_library(txn, owner_user_id, node.library_id).await?;
        let head = Self::library_head(txn, node.library_id).await?;

        Ok(BookmarkNodeDetailView {
            library: library_view(library, head.current_revision_clock),
            node: node_view(node),
        })
    }

    pub async fn create_node(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        library_id: Uuid,
        request: &CreateNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        Self::owned_library(txn, owner_user_id, library_id).await?;
        let parent_id = request.parent_id.ok_or(BookmarkError::InvalidParent)?;
        Self::folder_parent(txn, library_id, parent_id).await?;
        let url_normalized = request.node_type.normalized_url(request.url.as_deref())?;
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
            url: Set(url_normalized.clone()),
            url_normalized: Set(url_normalized),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "insert bookmark node",
        })?;

        Self::insert_empty_meta(txn, node_id).await?;
        Self::append_revision(
            txn,
            library_id,
            node_id,
            owner_user_id,
            "node.create",
            json!({ "node": node_payload(&node) }),
        )
        .await?;

        Ok(node_view(node))
    }

    pub async fn update_node(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        node_id: Uuid,
        request: &UpdateNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let node = Self::owned_live_node(txn, owner_user_id, node_id).await?;
        Self::ensure_not_root(&node)?;
        let node_type = NodeType::from_db(&node.node_type)?;
        let next_title = request
            .title
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or(node.title.as_str())
            .to_owned();
        let next_url = if request.url.is_some() {
            node_type.normalized_url(request.url.as_deref())?
        } else {
            node.url.clone()
        };
        if node_type != NodeType::Bookmark && request.url.is_some() {
            return Err(BookmarkError::InvalidNodeType);
        }

        let mut update = bookmark_nodes::ActiveModel {
            id: Set(node_id),
            title: Set(next_title),
            url: Set(next_url.clone()),
            url_normalized: Set(next_url),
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

        Ok(node_view(updated))
    }

    pub async fn move_node(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        node_id: Uuid,
        request: &MoveNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let node = Self::owned_live_node(txn, owner_user_id, node_id).await?;
        Self::ensure_not_root(&node)?;
        let parent = Self::folder_parent(txn, node.library_id, request.parent_id).await?;
        if parent.id == node_id || Self::is_descendant(txn, node_id, parent.id).await? {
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
            id: Set(node_id),
            parent_id: Set(Some(parent.id)),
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
            json!({ "node": node_payload(&updated), "parentId": parent.id }),
        )
        .await?;

        Ok(node_view(updated))
    }

    pub async fn delete_node(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        node_id: Uuid,
        request: &DeleteNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let node = Self::owned_node(txn, owner_user_id, node_id).await?;
        Self::ensure_not_root(&node)?;
        if node.is_deleted {
            return Ok(node_view(node));
        }

        let node_type = NodeType::from_db(&node.node_type)?;
        let descendants = Self::descendant_nodes(txn, node.library_id, node.id).await?;
        let live_descendants = descendants
            .into_iter()
            .filter(|descendant| !descendant.is_deleted)
            .collect::<Vec<_>>();

        if node_type == NodeType::Folder && !live_descendants.is_empty() && !request.recursive {
            return Err(BookmarkError::NonEmptyFolderRequiresRecursive);
        }

        let mut deleted =
            Self::update_deleted_state(txn, &node, owner_user_id, true, "node.delete").await?;
        if request.recursive {
            for descendant in live_descendants {
                Self::update_deleted_state(txn, &descendant, owner_user_id, true, "node.delete")
                    .await?;
            }
        }

        deleted.is_deleted = true;
        Ok(node_view(deleted))
    }

    pub async fn restore_node(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        node_id: Uuid,
    ) -> BookmarkResult<BookmarkNodeView> {
        let node = Self::owned_node(txn, owner_user_id, node_id).await?;
        Self::ensure_not_root(&node)?;
        if !node.is_deleted {
            return Ok(node_view(node));
        }

        let restored =
            Self::update_deleted_state(txn, &node, owner_user_id, false, "node.restore").await?;
        Ok(node_view(restored))
    }

    pub async fn revisions(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        library_id: Uuid,
        after_clock: i64,
        limit: u64,
    ) -> BookmarkResult<RevisionFeedView> {
        Self::owned_library(txn, owner_user_id, library_id).await?;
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

    pub async fn html_import_preview(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        library_id: Uuid,
        request: &HtmlImportPreviewRequest,
    ) -> BookmarkResult<HtmlImportPreviewView> {
        validate_import_mode(request.mode)?;
        let library = Self::owned_library(txn, owner_user_id, library_id).await?;
        if library.kind != LibraryKind::Normal.as_str() {
            return Err(BookmarkError::HtmlTransferInvalidTarget);
        }
        Self::folder_parent(txn, library_id, request.target_parent_id).await?;

        let parsed = parse_netscape_bookmarks(&request.html)?;
        let mut summary = HtmlImportSummaryView::default();
        let exclusions = TransferExclusions::new(
            &request.exclude_node_ids,
            &request.exclude_paths,
            &request.exclude_titles,
        );
        let nodes = prepare_import_nodes(parsed, &exclusions, &mut summary);
        let live_nodes = Self::live_library_nodes(txn, library_id).await?;
        let by_parent = nodes_by_parent(&live_nodes);
        preview_import_group(
            &nodes,
            &by_parent,
            request.target_parent_id,
            request.mode.is_overwrite(),
            &mut summary,
        );

        let head = Self::library_head(txn, library_id).await?;
        let preview_id = Uuid::now_v7();
        let expires_at = (Utc::now() + Duration::minutes(15)).fixed_offset();
        let payload = import_payload(request, nodes);
        html_import_previews::ActiveModel {
            id: Set(preview_id),
            owner_user_id: Set(owner_user_id),
            library_id: Set(library_id),
            target_parent_id: Set(request.target_parent_id),
            mode: Set(request.mode.as_str().to_owned()),
            status: Set("pending".to_owned()),
            base_head_clock: Set(head.current_revision_clock),
            summary_json: Set(to_json(&summary, "serialize html import preview summary")?),
            payload_json: Set(to_json(&payload, "serialize html import preview payload")?),
            expires_at: Set(expires_at),
            ..Default::default()
        }
        .insert(txn)
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "insert html import preview",
        })?;

        Ok(HtmlImportPreviewView {
            preview_id: preview_id.to_string(),
            library_id: library_id.to_string(),
            target_parent_id: request.target_parent_id.to_string(),
            mode: request.mode,
            expires_at: expires_at.to_rfc3339(),
            summary,
        })
    }

    pub async fn html_import_apply(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        library_id: Uuid,
        request: &HtmlImportApplyRequest,
    ) -> BookmarkResult<HtmlImportApplyView> {
        if !request.confirm {
            return Err(BookmarkError::HtmlImportConfirmRequired);
        }

        let preview = html_import_previews::Entity::find_by_id(request.preview_id)
            .filter(html_import_previews::Column::OwnerUserId.eq(owner_user_id))
            .filter(html_import_previews::Column::LibraryId.eq(library_id))
            .one(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load html import preview",
            })?
            .ok_or(BookmarkError::HtmlImportPreviewNotFound)?;
        if preview.status != "pending" {
            return Err(BookmarkError::HtmlImportPreviewNotFound);
        }
        if preview.expires_at <= Utc::now().fixed_offset() {
            let mut active = preview.clone().into_active_model();
            active.status = Set("expired".to_owned());
            active
                .update(txn)
                .await
                .map_err(|_| BookmarkError::DatabaseQuery {
                    action: "expire html import preview",
                })?;
            return Err(BookmarkError::HtmlImportPreviewExpired);
        }

        let mode = import_mode_from_db(&preview.mode)?;
        let head = Self::library_head(txn, library_id).await?;
        if head.current_revision_clock != preview.base_head_clock {
            return Err(BookmarkError::HtmlImportPreviewStale);
        }
        Self::folder_parent(txn, library_id, preview.target_parent_id).await?;

        let payload: HtmlImportPreviewPayload = from_json(
            preview.payload_json.clone(),
            "deserialize html import preview payload",
        )?;
        let mut summary = HtmlImportSummaryView::default();
        let kept_ids = Self::apply_import_group(
            txn,
            owner_user_id,
            library_id,
            preview.target_parent_id,
            &payload.nodes,
            mode.is_overwrite(),
            &mut summary,
        )
        .await?;

        if mode.is_overwrite() {
            let children =
                Self::live_child_nodes(txn, library_id, preview.target_parent_id).await?;
            for child in children {
                if !kept_ids.contains(&child.id) {
                    summary.nodes_deleted +=
                        1 + Self::descendant_live_count(txn, library_id, child.id).await?;
                    Self::delete_node(
                        txn,
                        owner_user_id,
                        child.id,
                        &DeleteNodeRequest { recursive: true },
                    )
                    .await?;
                }
            }
        }

        let mut active = preview.into_active_model();
        active.status = Set("applied".to_owned());
        active.applied_at = Set(Some(Utc::now().fixed_offset()));
        active
            .update(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "mark html import preview applied",
            })?;

        let tree = Self::tree(txn, owner_user_id, library_id).await?;
        Ok(HtmlImportApplyView {
            library: tree.library,
            nodes: tree.nodes,
            summary,
        })
    }

    pub async fn html_export(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        library_id: Uuid,
        request: &HtmlExportRequest,
    ) -> BookmarkResult<HtmlExportView> {
        validate_export_mode(request.mode)?;
        let library = Self::owned_library(txn, owner_user_id, library_id).await?;
        if library.kind != LibraryKind::Normal.as_str() {
            return Err(BookmarkError::HtmlTransferInvalidTarget);
        }
        let root = Self::owned_live_node(txn, owner_user_id, request.root_node_id)
            .await
            .map_err(|error| match error {
                BookmarkError::NodeNotFound => BookmarkError::HtmlExportRootNotFound,
                error => error,
            })?;
        if root.library_id != library_id {
            return Err(BookmarkError::HtmlExportRootNotFound);
        }

        let live_nodes = Self::live_library_nodes(txn, library_id).await?;
        let by_parent = nodes_by_parent(&live_nodes);
        let exclusions = TransferExclusions::new(
            &request.exclude_node_ids,
            &request.exclude_paths,
            &request.exclude_titles,
        );
        let mut summary = HtmlExportSummaryView::default();
        let export_nodes = if root.node_type == NodeType::Folder.as_str() {
            export_children(&by_parent, root.id, "", &exclusions, &mut summary)
        } else {
            export_one(&root, "", &by_parent, &exclusions, &mut summary)
                .into_iter()
                .collect()
        };
        let html = serialize_netscape_bookmarks(&export_nodes);
        Ok(HtmlExportView {
            filename: "amagi-bookmarks.html".to_owned(),
            content_type: "text/html; charset=utf-8".to_owned(),
            html,
            summary,
        })
    }

    fn apply_import_group<'a>(
        txn: &'a DatabaseTransaction,
        owner_user_id: Uuid,
        library_id: Uuid,
        parent_id: Uuid,
        nodes: &'a [HtmlBookmarkNode],
        overwrite: bool,
        summary: &'a mut HtmlImportSummaryView,
    ) -> Pin<Box<dyn Future<Output = BookmarkResult<HashSet<Uuid>>> + Send + 'a>> {
        Box::pin(async move {
            let mut kept_ids = HashSet::new();
            let mut used_existing = HashSet::new();
            let existing_children = Self::live_child_nodes(txn, library_id, parent_id).await?;

            for (index, node) in nodes.iter().enumerate() {
                let sort_key = Some(format!("html-{index:06}"));
                match node.node_type {
                    NodeType::Folder => {
                        let existing = existing_children.iter().find(|candidate| {
                            !used_existing.contains(&candidate.id)
                                && candidate.node_type == NodeType::Folder.as_str()
                                && normalize_title(&candidate.title) == normalize_title(&node.title)
                        });
                        let folder_id = if let Some(existing) = existing {
                            used_existing.insert(existing.id);
                            kept_ids.insert(existing.id);
                            if existing.title != node.title
                                || existing.sort_key != sort_key.as_deref().unwrap()
                            {
                                Self::update_node(
                                    txn,
                                    owner_user_id,
                                    existing.id,
                                    &UpdateNodeRequest {
                                        title: Some(node.title.clone()),
                                        url: None,
                                        sort_key: sort_key.clone(),
                                    },
                                )
                                .await?;
                                summary.nodes_updated += 1;
                            }
                            existing.id
                        } else {
                            let created = Self::create_node(
                                txn,
                                owner_user_id,
                                library_id,
                                &CreateNodeRequest {
                                    node_type: NodeType::Folder,
                                    parent_id: Some(parent_id),
                                    title: node.title.clone(),
                                    url: None,
                                    sort_key: sort_key.clone(),
                                },
                            )
                            .await?;
                            summary.folders_created += 1;
                            parse_node_view_id(&created)?
                        };
                        kept_ids.insert(folder_id);
                        let child_kept = Self::apply_import_group(
                            txn,
                            owner_user_id,
                            library_id,
                            folder_id,
                            &node.children,
                            overwrite,
                            summary,
                        )
                        .await?;
                        if overwrite {
                            let children =
                                Self::live_child_nodes(txn, library_id, folder_id).await?;
                            for child in children {
                                if !child_kept.contains(&child.id) {
                                    summary.nodes_deleted +=
                                        1 + Self::descendant_live_count(txn, library_id, child.id)
                                            .await?;
                                    Self::delete_node(
                                        txn,
                                        owner_user_id,
                                        child.id,
                                        &DeleteNodeRequest { recursive: true },
                                    )
                                    .await?;
                                }
                            }
                        }
                    }
                    NodeType::Bookmark => {
                        let normalized_url =
                            NodeType::Bookmark.normalized_url(node.url.as_deref())?;
                        let existing = existing_children.iter().find(|candidate| {
                            !used_existing.contains(&candidate.id)
                                && candidate.node_type == NodeType::Bookmark.as_str()
                                && candidate.url_normalized == normalized_url
                        });
                        let node_id = if let Some(existing) = existing {
                            used_existing.insert(existing.id);
                            if existing.title != node.title
                                || existing.sort_key != sort_key.as_deref().unwrap()
                            {
                                Self::update_node(
                                    txn,
                                    owner_user_id,
                                    existing.id,
                                    &UpdateNodeRequest {
                                        title: Some(node.title.clone()),
                                        url: node.url.clone(),
                                        sort_key: sort_key.clone(),
                                    },
                                )
                                .await?;
                                summary.nodes_updated += 1;
                            }
                            existing.id
                        } else {
                            let created = Self::create_node(
                                txn,
                                owner_user_id,
                                library_id,
                                &CreateNodeRequest {
                                    node_type: NodeType::Bookmark,
                                    parent_id: Some(parent_id),
                                    title: node.title.clone(),
                                    url: node.url.clone(),
                                    sort_key: sort_key.clone(),
                                },
                            )
                            .await?;
                            summary.bookmarks_created += 1;
                            parse_node_view_id(&created)?
                        };
                        kept_ids.insert(node_id);
                    }
                    NodeType::Separator => {
                        let existing = existing_children.iter().find(|candidate| {
                            !used_existing.contains(&candidate.id)
                                && candidate.node_type == NodeType::Separator.as_str()
                        });
                        let node_id = if let Some(existing) = existing {
                            used_existing.insert(existing.id);
                            if existing.sort_key != sort_key.as_deref().unwrap() {
                                Self::update_node(
                                    txn,
                                    owner_user_id,
                                    existing.id,
                                    &UpdateNodeRequest {
                                        title: Some(existing.title.clone()),
                                        url: None,
                                        sort_key: sort_key.clone(),
                                    },
                                )
                                .await?;
                                summary.nodes_updated += 1;
                            }
                            existing.id
                        } else {
                            let created = Self::create_node(
                                txn,
                                owner_user_id,
                                library_id,
                                &CreateNodeRequest {
                                    node_type: NodeType::Separator,
                                    parent_id: Some(parent_id),
                                    title: String::new(),
                                    url: None,
                                    sort_key: sort_key.clone(),
                                },
                            )
                            .await?;
                            parse_node_view_id(&created)?
                        };
                        kept_ids.insert(node_id);
                    }
                }
            }

            Ok(kept_ids)
        })
    }

    async fn live_library_nodes(
        txn: &DatabaseTransaction,
        library_id: Uuid,
    ) -> BookmarkResult<Vec<bookmark_nodes::Model>> {
        bookmark_nodes::Entity::find()
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .filter(bookmark_nodes::Column::IsDeleted.eq(false))
            .order_by_asc(bookmark_nodes::Column::ParentId)
            .order_by_asc(bookmark_nodes::Column::SortKey)
            .all(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load live bookmark nodes",
            })
    }

    async fn live_child_nodes(
        txn: &DatabaseTransaction,
        library_id: Uuid,
        parent_id: Uuid,
    ) -> BookmarkResult<Vec<bookmark_nodes::Model>> {
        bookmark_nodes::Entity::find()
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .filter(bookmark_nodes::Column::ParentId.eq(Some(parent_id)))
            .filter(bookmark_nodes::Column::IsDeleted.eq(false))
            .order_by_asc(bookmark_nodes::Column::SortKey)
            .all(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load live bookmark children",
            })
    }

    async fn descendant_live_count(
        txn: &DatabaseTransaction,
        library_id: Uuid,
        ancestor_id: Uuid,
    ) -> BookmarkResult<u64> {
        Ok(Self::descendant_nodes(txn, library_id, ancestor_id)
            .await?
            .into_iter()
            .filter(|node| !node.is_deleted)
            .count() as u64)
    }

    async fn update_deleted_state(
        txn: &DatabaseTransaction,
        node: &bookmark_nodes::Model,
        actor_id: Uuid,
        is_deleted: bool,
        op_type: &'static str,
    ) -> BookmarkResult<bookmark_nodes::Model> {
        let updated = bookmark_nodes::ActiveModel {
            id: Set(node.id),
            is_deleted: Set(is_deleted),
            ..Default::default()
        }
        .update(txn)
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "update bookmark node deleted state",
        })?;

        Self::append_revision(
            txn,
            updated.library_id,
            updated.id,
            actor_id,
            op_type,
            json!({ "node": node_payload(&updated) }),
        )
        .await?;

        Ok(updated)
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

    async fn owned_node(
        txn: &DatabaseTransaction,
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
        Self::owned_library(txn, owner_user_id, node.library_id).await?;
        Ok(node)
    }

    async fn owned_live_node(
        txn: &DatabaseTransaction,
        owner_user_id: Uuid,
        node_id: Uuid,
    ) -> BookmarkResult<bookmark_nodes::Model> {
        let node = Self::owned_node(txn, owner_user_id, node_id).await?;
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
        mut candidate_id: Uuid,
    ) -> BookmarkResult<bool> {
        for _ in 0..128 {
            let Some(candidate) = bookmark_nodes::Entity::find_by_id(candidate_id)
                .one(txn)
                .await
                .map_err(|_| BookmarkError::DatabaseQuery {
                    action: "walk bookmark ancestor chain",
                })?
            else {
                return Ok(false);
            };

            let Some(parent_id) = candidate.parent_id else {
                return Ok(false);
            };
            if parent_id == ancestor_id {
                return Ok(true);
            }
            candidate_id = parent_id;
        }

        Err(BookmarkError::InvalidParent)
    }

    async fn descendant_nodes(
        txn: &DatabaseTransaction,
        library_id: Uuid,
        ancestor_id: Uuid,
    ) -> BookmarkResult<Vec<bookmark_nodes::Model>> {
        let nodes = bookmark_nodes::Entity::find()
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .order_by_asc(bookmark_nodes::Column::ParentId)
            .order_by_asc(bookmark_nodes::Column::SortKey)
            .all(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load bookmark descendants",
            })?;
        let mut descendant_ids = HashSet::new();
        let mut descendants = Vec::new();

        loop {
            let mut changed = false;
            for node in &nodes {
                if descendant_ids.contains(&node.id) {
                    continue;
                }
                let Some(parent_id) = node.parent_id else {
                    continue;
                };
                if parent_id == ancestor_id || descendant_ids.contains(&parent_id) {
                    descendant_ids.insert(node.id);
                    descendants.push(node.clone());
                    changed = true;
                }
            }

            if !changed {
                break;
            }
        }

        Ok(descendants)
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
}

async fn next_library_clock(txn: &DatabaseTransaction, library_id: Uuid) -> BookmarkResult<i64> {
    let row = txn
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "UPDATE library_heads SET current_revision_clock = current_revision_clock + 1, \
             updated_at = CURRENT_TIMESTAMP WHERE library_id = $1 RETURNING current_revision_clock",
            [library_id.into()],
        ))
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "advance library revision clock",
        })?
        .ok_or(BookmarkError::LibraryNotFound)?;

    row.try_get::<i64>("", "current_revision_clock")
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "read advanced library revision clock",
        })
}

fn library_view(library: libraries::Model, current_revision_clock: i64) -> LibraryView {
    LibraryView {
        id: library.id.to_string(),
        kind: library.kind,
        name: library.name,
        current_revision_clock,
        created_at: library.created_at.to_rfc3339(),
        updated_at: library.updated_at.to_rfc3339(),
    }
}

fn node_view(node: bookmark_nodes::Model) -> BookmarkNodeView {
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

fn parse_node_view_id(view: &BookmarkNodeView) -> BookmarkResult<Uuid> {
    Uuid::parse_str(&view.id).map_err(|_| BookmarkError::DatabaseQuery {
        action: "parse created bookmark node id",
    })
}

fn to_json<T: serde::Serialize>(value: &T, action: &'static str) -> BookmarkResult<Value> {
    serde_json::to_value(value).map_err(|_| BookmarkError::DatabaseQuery { action })
}

fn from_json<T: serde::de::DeserializeOwned>(
    value: Value,
    action: &'static str,
) -> BookmarkResult<T> {
    serde_json::from_value(value).map_err(|_| BookmarkError::DatabaseQuery { action })
}

fn import_mode_from_db(value: &str) -> BookmarkResult<BookmarkTransferMode> {
    match value {
        "merge_import" => Ok(BookmarkTransferMode::MergeImport),
        "overwrite_import" => Ok(BookmarkTransferMode::OverwriteImport),
        _ => Err(BookmarkError::HtmlTransferInvalidMode),
    }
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

fn preview_import_group(
    nodes: &[HtmlBookmarkNode],
    by_parent: &HashMap<Option<Uuid>, Vec<bookmark_nodes::Model>>,
    parent_id: Uuid,
    overwrite: bool,
    summary: &mut HtmlImportSummaryView,
) {
    let existing = by_parent.get(&Some(parent_id)).cloned().unwrap_or_default();
    let mut matched = HashSet::new();
    for node in nodes {
        match node.node_type {
            NodeType::Folder => {
                let existing_folder = existing.iter().find(|candidate| {
                    !matched.contains(&candidate.id)
                        && candidate.node_type == NodeType::Folder.as_str()
                        && normalize_title(&candidate.title) == normalize_title(&node.title)
                });
                if let Some(existing_folder) = existing_folder {
                    matched.insert(existing_folder.id);
                    summary.nodes_updated += 1;
                    preview_import_group(
                        &node.children,
                        by_parent,
                        existing_folder.id,
                        overwrite,
                        summary,
                    );
                } else {
                    summary.folders_created += 1;
                    count_new_import_nodes(&node.children, summary);
                }
            }
            NodeType::Bookmark => {
                let normalized_url = NodeType::Bookmark
                    .normalized_url(node.url.as_deref())
                    .unwrap_or(None);
                let existing_bookmark = existing.iter().find(|candidate| {
                    !matched.contains(&candidate.id)
                        && candidate.node_type == NodeType::Bookmark.as_str()
                        && candidate.url_normalized == normalized_url
                });
                if let Some(existing_bookmark) = existing_bookmark {
                    matched.insert(existing_bookmark.id);
                    summary.nodes_updated += 1;
                } else {
                    summary.bookmarks_created += 1;
                }
            }
            NodeType::Separator => {
                let existing_separator = existing.iter().find(|candidate| {
                    !matched.contains(&candidate.id)
                        && candidate.node_type == NodeType::Separator.as_str()
                });
                if let Some(existing_separator) = existing_separator {
                    matched.insert(existing_separator.id);
                    summary.nodes_updated += 1;
                }
            }
        }
    }

    if overwrite {
        summary.nodes_deleted += existing
            .iter()
            .filter(|node| !matched.contains(&node.id))
            .count() as u64;
    }
}

fn count_new_import_nodes(nodes: &[HtmlBookmarkNode], summary: &mut HtmlImportSummaryView) {
    for node in nodes {
        match node.node_type {
            NodeType::Folder => {
                summary.folders_created += 1;
                count_new_import_nodes(&node.children, summary);
            }
            NodeType::Bookmark => summary.bookmarks_created += 1,
            NodeType::Separator => {}
        }
    }
}

fn export_children(
    by_parent: &HashMap<Option<Uuid>, Vec<bookmark_nodes::Model>>,
    parent_id: Uuid,
    parent_path: &str,
    exclusions: &TransferExclusions,
    summary: &mut HtmlExportSummaryView,
) -> Vec<HtmlBookmarkNode> {
    by_parent
        .get(&Some(parent_id))
        .into_iter()
        .flatten()
        .filter_map(|node| export_one(node, parent_path, by_parent, exclusions, summary))
        .collect()
}

fn export_one(
    node: &bookmark_nodes::Model,
    parent_path: &str,
    by_parent: &HashMap<Option<Uuid>, Vec<bookmark_nodes::Model>>,
    exclusions: &TransferExclusions,
    summary: &mut HtmlExportSummaryView,
) -> Option<HtmlBookmarkNode> {
    if exclusions.excludes_node_id(node.id) {
        summary.excluded_subtrees += 1;
        return None;
    }
    let path = if parent_path.is_empty() {
        node.title.clone()
    } else {
        format!("{parent_path}/{}", node.title)
    };
    if exclusions.excludes_title_or_path(&node.title, &path) {
        summary.excluded_subtrees += 1;
        return None;
    }

    match NodeType::from_db(&node.node_type).ok()? {
        NodeType::Folder => {
            summary.folders_exported += 1;
            Some(HtmlBookmarkNode {
                node_type: NodeType::Folder,
                title: node.title.clone(),
                url: None,
                children: export_children(by_parent, node.id, &path, exclusions, summary),
            })
        }
        NodeType::Bookmark => {
            summary.bookmarks_exported += 1;
            Some(HtmlBookmarkNode {
                node_type: NodeType::Bookmark,
                title: node.title.clone(),
                url: node.url.clone(),
                children: Vec::new(),
            })
        }
        NodeType::Separator => {
            summary.separators_exported += 1;
            Some(HtmlBookmarkNode {
                node_type: NodeType::Separator,
                title: String::new(),
                url: None,
                children: Vec::new(),
            })
        }
    }
}
