use std::sync::Arc;

use amagi_db::{CurrentUserId, DatabaseService, set_current_user_id};
use sea_orm::{DatabaseTransaction, TransactionTrait};
use uuid::Uuid;

use crate::{
    BatchCreateNodesRequest, BatchCreateNodesResponse, BatchNodesRequest, BatchNodesResponse,
    BookmarkError, BookmarkNodeDetailView, BookmarkNodeView, BookmarkResult, CreateLibraryRequest,
    CreateNodeRequest, CreateNodeWithMetaRequest, DeleteLibraryResponse, DeleteNodeRequest,
    EnrichNodeRequest, EnrichNodeResponse, EnrichmentError, EnrichmentResult, FaviconAsset,
    LibraryDuplicatesResponse, LibraryKind, LibraryTreeView, LibraryView, LockedLibraryOp,
    MergeDuplicatesRequest, MergeDuplicatesResponse, MoveNodeRequest, RestoreNodeRequest,
    RevisionFeedView, UpdateLibraryRequest, UpdateNodeMetaRequest, UpdateNodeRequest,
    VaultLibrarySummaryView,
    enrichment::{EnrichmentFetchError, EnrichmentFetcher, ReqwestEnrichmentFetcher, fetch_page},
    repository::BookmarkRepository,
};

#[derive(Clone, Copy)]
pub(crate) enum LibraryAccess {
    Normal,
    Vault(Uuid),
}
impl std::fmt::Debug for LibraryAccess {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        self.kind().fmt(f)
    }
}
impl LibraryAccess {
    pub(crate) fn kind(self) -> LibraryKind {
        match self {
            Self::Normal => LibraryKind::Normal,
            Self::Vault(_) => LibraryKind::Vault,
        }
    }
}

#[derive(Debug, Clone)]
pub struct BookmarkService {
    access: LibraryAccess,
    database: DatabaseService,
    enrichment_fetcher: Arc<dyn EnrichmentFetcher>,
}

#[derive(Debug, Clone, Copy)]
pub struct BookmarkTxn<'a> {
    access: LibraryAccess,
    txn: &'a DatabaseTransaction,
    owner_user_id: Uuid,
}

impl BookmarkService {
    pub fn new(database: DatabaseService) -> Self {
        Self {
            access: LibraryAccess::Normal,
            database,
            enrichment_fetcher: Arc::new(ReqwestEnrichmentFetcher),
        }
    }

    pub fn for_vault(&self, context: Uuid) -> Self {
        Self {
            access: LibraryAccess::Vault(context),
            ..self.clone()
        }
    }

    pub fn with_enrichment_fetcher(mut self, fetcher: impl EnrichmentFetcher + 'static) -> Self {
        self.enrichment_fetcher = Arc::new(fetcher);
        self
    }

    pub async fn enrich_node(
        &self,
        user_id: Uuid,
        node_id: Uuid,
        request: &EnrichNodeRequest,
    ) -> EnrichmentResult<EnrichNodeResponse> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = BookmarkRepository::enrichment_target(&txn, user_id, node_id, false).await;
        let node = finish_read_txn(txn, result).await?;
        let url = node.url.as_deref().ok_or(EnrichmentError::UrlBlocked)?;
        let fetched = fetch_page(self.enrichment_fetcher.as_ref(), url, request.fetch_favicon)
            .await
            .map_err(|error| match error {
                EnrichmentFetchError::UrlBlocked => EnrichmentError::UrlBlocked,
                _ => EnrichmentError::FetchFailed,
            })?;
        let txn = self.begin_owner_txn(user_id).await?;
        let result =
            BookmarkRepository::save_enrichment(&txn, user_id, node, request, fetched).await;
        finish_write_txn(txn, result).await
    }

    pub async fn favicon_asset(
        &self,
        user_id: Uuid,
        asset_id: Uuid,
    ) -> EnrichmentResult<FaviconAsset> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = BookmarkRepository::favicon_asset(&txn, user_id, asset_id).await;
        finish_read_txn(txn, result).await
    }

    pub fn bind_txn<'a>(
        &self,
        txn: &'a DatabaseTransaction,
        owner_user_id: Uuid,
    ) -> BookmarkTxn<'a> {
        BookmarkTxn {
            txn,
            owner_user_id,
            access: self.access,
        }
    }

    pub async fn list_libraries(&self, user_id: Uuid) -> BookmarkResult<Vec<LibraryView>> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = self.bind_txn(&txn, user_id).list_libraries().await;
        finish_read_txn(txn, result).await
    }

    pub async fn create_library(
        &self,
        user_id: Uuid,
        request: &CreateLibraryRequest,
    ) -> BookmarkResult<LibraryTreeView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = self.bind_txn(&txn, user_id).create_library(request).await;
        finish_write_txn(txn, result).await
    }

    pub async fn update_library(
        &self,
        user_id: Uuid,
        library_id: Uuid,
        request: &UpdateLibraryRequest,
    ) -> BookmarkResult<LibraryView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result =
            BookmarkRepository::update_library(&txn, self.access, user_id, library_id, request)
                .await;
        finish_write_txn(txn, result).await
    }

    pub async fn delete_library(
        &self,
        user_id: Uuid,
        library_id: Uuid,
    ) -> BookmarkResult<DeleteLibraryResponse> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result =
            BookmarkRepository::delete_library(&txn, self.access, user_id, library_id).await;
        finish_write_txn(txn, result).await
    }

    pub async fn list_duplicates(
        &self,
        user_id: Uuid,
        library_id: Uuid,
    ) -> BookmarkResult<LibraryDuplicatesResponse> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result =
            BookmarkRepository::list_duplicates(&txn, self.access, user_id, library_id).await;
        finish_read_txn(txn, result).await
    }

    pub async fn merge_duplicates(
        &self,
        user_id: Uuid,
        library_id: Uuid,
        request: &MergeDuplicatesRequest,
    ) -> BookmarkResult<MergeDuplicatesResponse> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result =
            BookmarkRepository::merge_duplicates(&txn, self.access, user_id, library_id, request)
                .await;
        finish_write_txn(txn, result).await
    }

    pub async fn batch_nodes(
        &self,
        user_id: Uuid,
        request: &BatchNodesRequest,
    ) -> BookmarkResult<BatchNodesResponse> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = BookmarkRepository::batch_nodes(&txn, self.access, user_id, request).await;
        finish_write_txn(txn, result).await
    }

    pub(crate) fn vault_context(&self) -> Option<Uuid> {
        match self.access {
            LibraryAccess::Normal => None,
            LibraryAccess::Vault(id) => Some(id),
        }
    }
    pub async fn list_vault_libraries(
        &self,
        user_id: Uuid,
    ) -> BookmarkResult<Vec<VaultLibrarySummaryView>> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = BookmarkRepository::list_vault_libraries(
            &txn,
            user_id,
            self.vault_context()
                .ok_or(BookmarkError::VaultUnlockRequired)?,
        )
        .await;
        finish_read_txn(txn, result).await
    }

    pub async fn create_vault_library(
        &self,
        user_id: Uuid,
        name: &str,
    ) -> BookmarkResult<VaultLibrarySummaryView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = BookmarkRepository::create_vault_library(&txn, user_id, name).await;
        finish_write_txn(txn, result).await
    }

    pub async fn tree(&self, user_id: Uuid, library_id: Uuid) -> BookmarkResult<LibraryTreeView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = self.bind_txn(&txn, user_id).tree(library_id).await;
        finish_read_txn(txn, result).await
    }

    pub async fn node(
        &self,
        user_id: Uuid,
        node_id: Uuid,
    ) -> BookmarkResult<BookmarkNodeDetailView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = self.bind_txn(&txn, user_id).node(node_id).await;
        finish_read_txn(txn, result).await
    }

    pub async fn create_node(
        &self,
        user_id: Uuid,
        library_id: Uuid,
        request: &CreateNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = self
            .bind_txn(&txn, user_id)
            .create_node(library_id, request)
            .await;
        finish_write_txn(txn, result).await
    }

    pub async fn create_node_with_meta(
        &self,
        user_id: Uuid,
        library_id: Uuid,
        request: &CreateNodeWithMetaRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = BookmarkRepository::create_node_with_meta(
            &txn,
            self.access,
            user_id,
            library_id,
            &request.node,
            request.meta.as_ref(),
        )
        .await;
        finish_write_txn(txn, result).await
    }

    pub async fn batch_create_nodes(
        &self,
        user_id: Uuid,
        library_id: Uuid,
        request: &BatchCreateNodesRequest,
    ) -> BookmarkResult<BatchCreateNodesResponse> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result =
            BookmarkRepository::batch_create_nodes(&txn, self.access, user_id, library_id, request)
                .await;
        finish_write_txn(txn, result).await
    }

    pub async fn update_node(
        &self,
        user_id: Uuid,
        node_id: Uuid,
        request: &UpdateNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = self
            .bind_txn(&txn, user_id)
            .update_node(node_id, request)
            .await;
        finish_write_txn(txn, result).await
    }

    pub async fn update_node_meta(
        &self,
        user_id: Uuid,
        node_id: Uuid,
        request: &UpdateNodeMetaRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result =
            BookmarkRepository::update_node_meta(&txn, self.access, user_id, node_id, request)
                .await;
        finish_write_txn(txn, result).await
    }

    pub async fn move_node(
        &self,
        user_id: Uuid,
        node_id: Uuid,
        request: &MoveNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = self
            .bind_txn(&txn, user_id)
            .move_node(node_id, request)
            .await;
        finish_write_txn(txn, result).await
    }

    pub async fn delete_node(
        &self,
        user_id: Uuid,
        node_id: Uuid,
        request: &DeleteNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = self
            .bind_txn(&txn, user_id)
            .delete_node(node_id, request)
            .await;
        finish_write_txn(txn, result).await
    }

    pub async fn restore_node(
        &self,
        user_id: Uuid,
        node_id: Uuid,
        request: &RestoreNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = BookmarkRepository::restore_node(
            &txn,
            self.access,
            user_id,
            node_id,
            request.recursive,
        )
        .await;
        finish_write_txn(txn, result).await
    }

    pub async fn revisions(
        &self,
        user_id: Uuid,
        library_id: Uuid,
        after_clock: i64,
        limit: u64,
    ) -> BookmarkResult<RevisionFeedView> {
        let txn = self.begin_owner_txn(user_id).await?;
        let result = self
            .bind_txn(&txn, user_id)
            .revisions(library_id, after_clock, limit)
            .await;
        finish_read_txn(txn, result).await
    }

    pub async fn begin_owner_txn(&self, user_id: Uuid) -> BookmarkResult<DatabaseTransaction> {
        let connection = self
            .database
            .connection()
            .ok_or(BookmarkError::DatabaseUnavailable)?;
        let txn = connection
            .begin()
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "start bookmark transaction",
            })?;
        set_current_user_id(&txn, CurrentUserId::new(user_id))
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "set bookmark current user",
            })?;
        Ok(txn)
    }
}

impl<'a> BookmarkTxn<'a> {
    pub fn txn(&self) -> &'a DatabaseTransaction {
        self.txn
    }

    pub fn owner_user_id(&self) -> Uuid {
        self.owner_user_id
    }

    pub async fn list_libraries(&self) -> BookmarkResult<Vec<LibraryView>> {
        BookmarkRepository::list_libraries(self.txn, self.owner_user_id).await
    }

    pub async fn create_library(
        &self,
        request: &CreateLibraryRequest,
    ) -> BookmarkResult<LibraryTreeView> {
        BookmarkRepository::create_library(self.txn, self.owner_user_id, request).await
    }

    pub async fn tree(&self, library_id: Uuid) -> BookmarkResult<LibraryTreeView> {
        BookmarkRepository::tree(self.txn, self.access, self.owner_user_id, library_id).await
    }

    pub async fn node(&self, node_id: Uuid) -> BookmarkResult<BookmarkNodeDetailView> {
        BookmarkRepository::node(self.txn, self.access, self.owner_user_id, node_id).await
    }

    pub async fn create_node(
        &self,
        library_id: Uuid,
        request: &CreateNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        BookmarkRepository::create_node(
            self.txn,
            self.access,
            self.owner_user_id,
            library_id,
            request,
        )
        .await
    }

    pub async fn update_node(
        &self,
        node_id: Uuid,
        request: &UpdateNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        BookmarkRepository::update_node(self.txn, self.access, self.owner_user_id, node_id, request)
            .await
    }

    pub async fn move_node(
        &self,
        node_id: Uuid,
        request: &MoveNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        BookmarkRepository::move_node(self.txn, self.access, self.owner_user_id, node_id, request)
            .await
    }

    pub async fn delete_node(
        &self,
        node_id: Uuid,
        request: &DeleteNodeRequest,
    ) -> BookmarkResult<BookmarkNodeView> {
        BookmarkRepository::delete_node(self.txn, self.access, self.owner_user_id, node_id, request)
            .await
    }

    pub async fn restore_node(&self, node_id: Uuid) -> BookmarkResult<BookmarkNodeView> {
        BookmarkRepository::restore_node(self.txn, self.access, self.owner_user_id, node_id, false)
            .await
    }

    pub async fn apply_locked_library_ops(
        &self,
        library_id: Uuid,
        ops: &[LockedLibraryOp],
    ) -> BookmarkResult<()> {
        BookmarkRepository::apply_locked_library_ops(self.txn, self.owner_user_id, library_id, ops)
            .await
    }

    pub async fn revisions(
        &self,
        library_id: Uuid,
        after_clock: i64,
        limit: u64,
    ) -> BookmarkResult<RevisionFeedView> {
        BookmarkRepository::revisions(
            self.txn,
            self.access,
            self.owner_user_id,
            library_id,
            after_clock,
            limit,
        )
        .await
    }
}

pub(crate) async fn finish_read_txn<T, E: From<BookmarkError>>(
    txn: DatabaseTransaction,
    result: Result<T, E>,
) -> Result<T, E> {
    txn.rollback()
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "rollback bookmark read transaction",
        })?;
    result
}

async fn finish_write_txn<T, E: From<BookmarkError>>(
    txn: DatabaseTransaction,
    result: Result<T, E>,
) -> Result<T, E> {
    match result {
        Ok(value) => {
            txn.commit()
                .await
                .map_err(|_| BookmarkError::DatabaseQuery {
                    action: "commit bookmark transaction",
                })?;
            Ok(value)
        }
        Err(error) => {
            txn.rollback()
                .await
                .map_err(|_| BookmarkError::DatabaseQuery {
                    action: "rollback bookmark transaction",
                })?;
            Err(error)
        }
    }
}
