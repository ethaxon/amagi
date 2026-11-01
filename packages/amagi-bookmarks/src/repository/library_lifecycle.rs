use crate::service::LibraryAccess;
use amagi_db::entities::{
    audit_events, bookmark_meta, bookmark_nodes, libraries, library_heads, node_revisions,
    peer_node_mappings, sync_conflicts, sync_cursors, sync_merge_plans, users,
    vault_unlock_sessions,
};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, DatabaseTransaction, EntityTrait, IntoActiveModel,
    PaginatorTrait, QueryFilter, QuerySelect, QueryTrait, Set,
    sea_query::{Expr, LockType},
};
use serde_json::json;
use uuid::Uuid;

use crate::{
    BookmarkError, BookmarkResult, DeleteLibraryResponse, LibraryKind, LibraryView,
    UpdateLibraryRequest,
};

use super::{BookmarkRepository, insert_audit, insert_bookmark_audit, library_view};

use super::db_error;
impl BookmarkRepository {
    pub async fn update_library(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner: Uuid,
        library_id: Uuid,
        request: &UpdateLibraryRequest,
    ) -> BookmarkResult<LibraryView> {
        let library =
            Self::lock_accessible_library(txn, access, owner, library_id, LockType::NoKeyUpdate)
                .await?;
        let name = request.name.trim();
        if !(1..=120).contains(&name.chars().count()) || name.contains('\0') {
            return Err(BookmarkError::InvalidRequest);
        }
        let mut update = library.into_active_model();
        update.name = Set(name.to_owned());
        let library = update
            .update(txn)
            .await
            .map_err(|_| db_error("rename library"))?;
        insert_bookmark_audit(
            txn,
            owner,
            library_id,
            "library.updated",
            json!({ "libraryId": library_id, "kind": library.kind }),
        )
        .await?;
        let head = Self::library_head(txn, library_id).await?;
        Ok(library_view(
            library,
            access.kind(),
            head.current_revision_clock,
        ))
    }

    pub async fn delete_library(
        txn: &DatabaseTransaction,
        access: LibraryAccess,
        owner: Uuid,
        library_id: Uuid,
    ) -> BookmarkResult<DeleteLibraryResponse> {
        users::Entity::find_by_id(owner)
            .lock(LockType::NoKeyUpdate)
            .one(txn)
            .await
            .map_err(|_| db_error("lock library owner"))?;
        // The exclusive lock also blocks foreign-key checks for new dependents.
        let library =
            Self::lock_accessible_library(txn, access, owner, library_id, LockType::Update).await?;
        if library.kind == LibraryKind::Normal.as_str()
            && libraries::Entity::find()
                .filter(libraries::Column::OwnerUserId.eq(owner))
                .filter(libraries::Column::Kind.eq(LibraryKind::Normal.as_str()))
                .count(txn)
                .await
                .map_err(|_| db_error("count normal libraries"))?
                <= 1
        {
            return Err(BookmarkError::LastNormalLibrary);
        }

        audit_events::Entity::update_many()
            .col_expr(audit_events::Column::LibraryId, Expr::value(None::<Uuid>))
            .filter(audit_events::Column::LibraryId.eq(library_id))
            .filter(audit_events::Column::UserId.eq(owner))
            .exec(txn)
            .await
            .map_err(|_| db_error("detach library audit history"))?;
        vault_unlock_sessions::Entity::delete_many()
            .filter(vault_unlock_sessions::Column::LibraryId.eq(library_id))
            .exec(txn)
            .await
            .map_err(|_| db_error("delete library unlock sessions"))?;
        sync_merge_plans::Entity::delete_many()
            .filter(sync_merge_plans::Column::LibraryId.eq(library_id))
            .exec(txn)
            .await
            .map_err(|_| db_error("delete library sync merge plans"))?;
        sync_conflicts::Entity::delete_many()
            .filter(sync_conflicts::Column::LibraryId.eq(library_id))
            .exec(txn)
            .await
            .map_err(|_| db_error("delete library sync conflicts"))?;
        sync_cursors::Entity::delete_many()
            .filter(sync_cursors::Column::LibraryId.eq(library_id))
            .exec(txn)
            .await
            .map_err(|_| db_error("delete library sync cursors"))?;

        let node_ids = bookmark_nodes::Entity::find()
            .select_only()
            .column(bookmark_nodes::Column::Id)
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .into_query();
        peer_node_mappings::Entity::delete_many()
            .filter(peer_node_mappings::Column::ServerNodeId.in_subquery(node_ids.clone()))
            .exec(txn)
            .await
            .map_err(|_| db_error("delete library node mappings"))?;
        bookmark_meta::Entity::delete_many()
            .filter(bookmark_meta::Column::NodeId.in_subquery(node_ids))
            .exec(txn)
            .await
            .map_err(|_| db_error("delete library node metadata"))?;
        node_revisions::Entity::delete_many()
            .filter(node_revisions::Column::LibraryId.eq(library_id))
            .exec(txn)
            .await
            .map_err(|_| db_error("delete library node revisions"))?;
        bookmark_nodes::Entity::update_many()
            .col_expr(bookmark_nodes::Column::ParentId, Expr::value(None::<Uuid>))
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .filter(bookmark_nodes::Column::ParentId.is_not_null())
            .exec(txn)
            .await
            .map_err(|_| db_error("detach library node parents"))?;
        bookmark_nodes::Entity::delete_many()
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .exec(txn)
            .await
            .map_err(|_| db_error("delete library nodes"))?;
        library_heads::Entity::delete_by_id(library_id)
            .exec(txn)
            .await
            .map_err(|_| db_error("delete library head"))?;
        libraries::Entity::delete_by_id(library_id)
            .exec(txn)
            .await
            .map_err(|_| db_error("delete library"))?;
        insert_audit(
            txn,
            owner,
            None,
            "library.deleted",
            json!({ "libraryId": library_id, "kind": library.kind }),
        )
        .await?;
        Ok(DeleteLibraryResponse {
            deleted: true,
            id: library_id,
        })
    }
}
