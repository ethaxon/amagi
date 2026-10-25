use amagi_db::entities::favicon_assets;
use sea_orm::sea_query::OnConflict;
use sha2::{Digest, Sha256};

use crate::{
    EnrichNodeRequest, EnrichNodeResponse, EnrichmentError, EnrichmentFetchedView,
    EnrichmentResult, FaviconAsset,
    enrichment::{FetchedFavicon, FetchedPage},
};

use super::*;

impl BookmarkRepository {
    pub(crate) async fn enrichment_target(
        txn: &DatabaseTransaction,
        owner: Uuid,
        node_id: Uuid,
        lock: bool,
    ) -> EnrichmentResult<bookmark_nodes::Model> {
        let live_node = bookmark_nodes::Entity::find_by_id(node_id)
            .filter(bookmark_nodes::Column::IsDeleted.eq(false));
        let library_id = live_node
            .clone()
            .select_only()
            .column(bookmark_nodes::Column::LibraryId)
            .into_tuple::<Uuid>()
            .one(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "locate bookmark for enrichment",
            })?
            .ok_or(BookmarkError::NodeNotFound)?;
        let library = if lock {
            Self::lock_owned_library(txn, owner, library_id, LockType::NoKeyUpdate).await
        } else {
            Self::owned_library(txn, owner, library_id).await
        }
        .map_err(|error| match error {
            BookmarkError::LibraryNotFound => BookmarkError::NodeNotFound,
            error => error,
        })?;
        let node = live_node
            .filter(bookmark_nodes::Column::LibraryId.eq(library_id))
            .one(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load bookmark for enrichment",
            })?
            .ok_or(BookmarkError::NodeNotFound)?;
        if node.node_type != NodeType::Bookmark.as_str() {
            return Err(BookmarkError::InvalidNodeType.into());
        }
        if library.kind != LibraryKind::Normal.as_str() {
            return Err(EnrichmentError::VaultEnrichmentDisabled);
        }
        Ok(node)
    }

    pub(crate) async fn save_enrichment(
        txn: &DatabaseTransaction,
        owner: Uuid,
        original_node: bookmark_nodes::Model,
        request: &EnrichNodeRequest,
        fetched: FetchedPage,
    ) -> EnrichmentResult<EnrichNodeResponse> {
        let node = Self::enrichment_target(txn, owner, original_node.id, true).await?;
        if node.library_id != original_node.library_id || node.url != original_node.url {
            return Err(EnrichmentError::Stale);
        }
        let node_id = node.id;
        let previous = bookmark_meta::Entity::find_by_id(node_id)
            .one(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load bookmark metadata for enrichment",
            })?;
        let favicon_id = match fetched.favicon {
            Some(icon) => Some(save_favicon(txn, owner, icon).await?),
            None => None,
        };

        let mut patch = bookmark_meta::ActiveModel {
            node_id: Set(node_id),
            ..Default::default()
        };
        let previous_description = previous
            .as_ref()
            .and_then(|meta| meta.description.as_deref());
        let updated_description = fetched.description.as_deref().is_some_and(|value| {
            (request.overwrite_description || previous_description.is_none_or(str::is_empty))
                && previous_description != Some(value)
        });
        if updated_description {
            patch.description = Set(fetched.description.clone());
        }
        let previous_title = previous
            .as_ref()
            .and_then(|meta| meta.page_title.as_deref());
        let updated_page_title = fetched
            .page_title
            .as_deref()
            .is_some_and(|value| previous_title != Some(value));
        if updated_page_title {
            patch.page_title = Set(fetched.page_title.clone());
        }
        let previous_canonical = previous
            .as_ref()
            .and_then(|meta| meta.canonical_url.as_deref());
        let updated_canonical_url = fetched
            .canonical_url
            .as_deref()
            .is_some_and(|value| previous_canonical != Some(value));
        if updated_canonical_url {
            patch.canonical_url = Set(fetched.canonical_url.clone());
        }
        let updated_favicon = favicon_id
            .is_some_and(|id| previous.as_ref().and_then(|meta| meta.favicon_asset_id) != Some(id));
        if updated_favicon {
            patch.favicon_asset_id = Set(favicon_id);
        }

        let meta_exists = previous.is_some();
        let meta = if let Some(previous) = previous
            && !(updated_description
                || updated_page_title
                || updated_canonical_url
                || updated_favicon)
        {
            meta_view(previous)
        } else {
            save_bookmark_meta(txn, patch, meta_exists).await?
        };
        let node = Self::record_meta_update(txn, owner, node, &meta).await?;
        insert_bookmark_audit(
            txn,
            owner,
            node.library_id,
            "bookmark.meta.enriched",
            json!({
                "nodeId": node_id,
                "updatedPageTitle": updated_page_title,
                "updatedDescription": updated_description,
                "updatedCanonicalUrl": updated_canonical_url,
                "updatedFavicon": updated_favicon,
            }),
        )
        .await?;
        Ok(EnrichNodeResponse {
            node: node_view(node, meta),
            fetched: EnrichmentFetchedView {
                page_title: fetched.page_title,
                description: fetched.description,
                canonical_url: fetched.canonical_url,
                favicon_asset_id: favicon_id.map(|id| id.to_string()),
                favicon_error: fetched.favicon_error,
            },
        })
    }

    pub(crate) async fn favicon_asset(
        txn: &DatabaseTransaction,
        owner: Uuid,
        asset_id: Uuid,
    ) -> EnrichmentResult<FaviconAsset> {
        let (sha256, content_type, bytes) = favicon_assets::Entity::find_by_id(asset_id)
            .filter(favicon_assets::Column::OwnerUserId.eq(owner))
            .select_only()
            .columns([
                favicon_assets::Column::Sha256,
                favicon_assets::Column::ContentType,
                favicon_assets::Column::Bytes,
            ])
            .into_tuple::<(String, String, Vec<u8>)>()
            .one(txn)
            .await
            .map_err(|_| BookmarkError::DatabaseQuery {
                action: "load favicon asset",
            })?
            .ok_or(EnrichmentError::AssetNotFound)?;
        Ok(FaviconAsset {
            sha256,
            content_type,
            bytes,
        })
    }
}

async fn save_favicon(
    txn: &DatabaseTransaction,
    owner: Uuid,
    icon: FetchedFavicon,
) -> EnrichmentResult<Uuid> {
    use favicon_assets::Column;

    let sha256 = hex::encode(Sha256::digest(&icon.bytes));
    let id = Uuid::now_v7();
    let byte_size = i32::try_from(icon.bytes.len()).map_err(|_| EnrichmentError::FetchFailed)?;
    let rows = favicon_assets::Entity::insert(favicon_assets::ActiveModel {
        id: Set(id),
        owner_user_id: Set(owner),
        sha256: Set(sha256.clone()),
        content_type: Set(icon.content_type),
        byte_size: Set(byte_size),
        bytes: Set(icon.bytes),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::columns([Column::OwnerUserId, Column::Sha256])
            .do_nothing()
            .to_owned(),
    )
    .exec_without_returning(txn)
    .await
    .map_err(|_| BookmarkError::DatabaseQuery {
        action: "cache favicon asset",
    })?;
    if rows != 0 {
        return Ok(id);
    }

    favicon_assets::Entity::find()
        .filter(Column::OwnerUserId.eq(owner))
        .filter(Column::Sha256.eq(sha256))
        .select_only()
        .column(Column::Id)
        .into_tuple::<Uuid>()
        .one(txn)
        .await
        .map_err(|_| BookmarkError::DatabaseQuery {
            action: "load cached favicon asset",
        })?
        .ok_or(EnrichmentError::AssetNotFound)
}
