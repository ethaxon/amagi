pub mod enrichment;
mod error;
mod external_io;

mod model;
mod repository;
mod search;
mod service;

pub use error::{
    BookmarkError, BookmarkResult, EnrichmentError, EnrichmentResult, ExternalImportError,
    ExternalImportResult,
};
pub use external_io::{DecodeBookmarksRequest, DecodedBookmarkTree, ExternalImportFormat};
pub use model::BookmarkTreeNode;
pub use model::{
    BatchCreateNodeItem, BatchCreateNodesRequest, BatchCreateNodesResponse, BatchNodeAction,
    BatchNodesRequest, BatchNodesResponse, BookmarkDuplicateGroup, BookmarkDuplicateItem,
    BookmarkMetaView, BookmarkNodeDetailView, BookmarkNodeView, BookmarkSearchHit,
    BookmarkSearchQuery, BookmarkSearchResponse, CreateLibraryRequest, CreateNodeRequest,
    CreateNodeWithMetaRequest, CreateVaultLibraryRequest, DeleteLibraryResponse, DeleteNodeRequest,
    EnrichNodeRequest, EnrichNodeResponse, EnrichmentFetchedView, FaviconAsset,
    LibraryDuplicatesResponse, LibraryKind, LibraryTreeView, LibraryView, LockedLibraryOp,
    LookupNodesByUrlQuery, LookupNodesByUrlResponse, MergeDuplicatesRequest,
    MergeDuplicatesResponse, MoveNodeRequest, NodeType, ReadingState, RestoreNodeRequest,
    RevisionFeedView, RevisionView, UpdateLibraryRequest, UpdateNodeMetaRequest, UpdateNodeRequest,
    VaultLibrarySummaryView, normalize_bookmark_url,
};
pub use service::{BookmarkService, BookmarkTxn};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_type_validation_requires_urls_only_for_bookmarks() {
        assert!(
            NodeType::Bookmark
                .validate_url(Some("https://example.com"))
                .is_ok()
        );
        assert!(matches!(
            NodeType::Bookmark.validate_url(Some("  ")),
            Err(BookmarkError::InvalidUrl)
        ));
        assert!(matches!(
            NodeType::Folder.validate_url(Some("https://example.com")),
            Err(BookmarkError::InvalidNodeType)
        ));
        assert!(matches!(
            NodeType::Separator.validate_url(Some("https://example.com")),
            Err(BookmarkError::InvalidNodeType)
        ));
    }

    #[test]
    fn url_normalization_trims_without_accepting_empty_values() {
        assert_eq!(
            NodeType::Bookmark
                .normalized_url(Some("  HTTPS://Example.COM/path?q=1  "))
                .expect("url normalizes"),
            Some("https://example.com/path?q=1".to_owned())
        );
        assert!(matches!(
            NodeType::Bookmark.normalized_url(Some("   ")),
            Err(BookmarkError::InvalidUrl)
        ));
    }

    #[test]
    fn bookmark_url_normalization_only_changes_scheme_host_and_http_default_port() {
        for (raw, expected) in [
            (
                " HTTP://EXample.COM:80/A?Q=V#Frag ",
                "http://example.com/A?Q=V#Frag",
            ),
            ("HTTPS://EXAMPLE.COM:443", "https://example.com"),
            (
                "HTTPS://EXAMPLE.COM:8443/A/../B%2f",
                "https://example.com:8443/A/../B%2f",
            ),
            (
                "http://User:Pass@[AB::CD]:80/?",
                "http://User:Pass@[ab::cd]/?",
            ),
            ("http://[AB::CD]#", "http://[ab::cd]#"),
            ("FTP://EXAMPLE.COM:21/Path", "ftp://example.com:21/Path"),
            (" MAILTO:User@EXAMPLE.COM ", "mailto:User@EXAMPLE.COM"),
            (" JAVASCRIPT:DoSomething() ", "javascript:DoSomething()"),
            (" HTTPS://Bad Host:443/Path ", "https://Bad Host:443/Path"),
            (" Not a standard URL ", "Not a standard URL"),
            (" 1NOT:URL ", "1NOT:URL"),
        ] {
            assert_eq!(normalize_bookmark_url(raw), expected);
        }
    }

    #[test]
    fn sort_key_fallback_is_non_empty_and_time_ordered() {
        let first = CreateNodeRequest::fallback_sort_key();
        let second = CreateNodeRequest::fallback_sort_key();

        assert!(first.starts_with('m'));
        assert!(second.starts_with('m'));
        assert!(!first.is_empty());
        assert!(first <= second);
    }

    #[test]
    fn create_accepts_omitted_and_null_metadata() {
        use serde_json::json;
        use uuid::Uuid;

        let mut body = json!({
            "nodeType": "bookmark",
            "parentId": Uuid::now_v7(),
            "title": "Example",
            "url": "https://example.test",
            "sortKey": null
        });
        let original = serde_json::from_value::<CreateNodeRequest>(body.clone()).unwrap();
        let omitted = serde_json::from_value::<CreateNodeWithMetaRequest>(body.clone()).unwrap();
        assert_eq!(omitted.node, original);
        assert!(omitted.meta.is_none());

        body["meta"] = serde_json::Value::Null;
        let null = serde_json::from_value::<CreateNodeWithMetaRequest>(body).unwrap();
        assert_eq!(null, omitted);
    }

    #[test]
    fn error_codes_match_bookmark_contract() {
        assert_eq!(
            BookmarkError::RootNodeImmutable.code(),
            "root_node_immutable"
        );
        assert_eq!(BookmarkError::InvalidParent.code(), "invalid_parent");
        assert_eq!(
            BookmarkError::VaultNotSupported.code(),
            "vault_not_supported"
        );
    }
}
