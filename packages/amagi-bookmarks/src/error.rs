use snafu::Snafu;

pub type BookmarkResult<T> = Result<T, BookmarkError>;

#[derive(Debug, Snafu)]
pub enum BookmarkError {
    #[snafu(display("bookmark database connection is not available"))]
    DatabaseUnavailable,

    #[snafu(display("bookmark database operation failed during {action}"))]
    DatabaseQuery { action: &'static str },

    #[snafu(display("library was not found or is not visible to the current principal"))]
    LibraryNotFound,

    #[snafu(display("each user must retain at least one normal library"))]
    LastNormalLibrary,

    #[snafu(display("bookmark node was not found or is not visible to the current principal"))]
    NodeNotFound,

    #[snafu(display("node type is invalid for this operation"))]
    InvalidNodeType,

    #[snafu(display("bookmark request is empty or exceeds its field limits"))]
    InvalidRequest,

    #[snafu(display("readingState must be unread, reading, archived, or blank"))]
    InvalidReadingState,

    #[snafu(display("libraryId must be a UUID"))]
    LibraryIdInvalid,

    #[snafu(display("search cursor must be a non-negative integer offset"))]
    InvalidSearchCursor,

    #[snafu(display("vault access requires an active unlock session"))]
    VaultUnlockRequired,

    #[snafu(display("vault library name must not be blank"))]
    InvalidVaultName,

    #[snafu(display("parent node is invalid for this operation"))]
    InvalidParent,

    #[snafu(display("bookmark URL is invalid"))]
    InvalidUrl,

    #[snafu(display("root bookmark node is immutable"))]
    RootNodeImmutable,

    #[snafu(display("non-empty folder delete requires recursive=true"))]
    NonEmptyFolderRequiresRecursive,

    #[snafu(display("this operation only supports normal libraries"))]
    VaultNotSupported,

    #[snafu(display("authenticated principal is required for bookmark operations"))]
    Unauthenticated,

    #[snafu(display("current principal is not allowed to perform this bookmark operation"))]
    Forbidden,
}

impl BookmarkError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::DatabaseUnavailable => "database_unavailable",
            Self::DatabaseQuery { .. } => "database_query_failed",
            Self::LastNormalLibrary => "last_normal_library",
            Self::LibraryNotFound => "library_not_found",
            Self::NodeNotFound => "node_not_found",
            Self::InvalidNodeType => "invalid_node_type",
            Self::InvalidRequest | Self::InvalidVaultName => "invalid_request",
            Self::InvalidReadingState => "invalid_reading_state",
            Self::LibraryIdInvalid => "library_id_invalid",
            Self::InvalidSearchCursor => "invalid_search_cursor",
            Self::VaultUnlockRequired => "vault_unlock_required",
            Self::InvalidParent => "invalid_parent",
            Self::InvalidUrl => "invalid_url",
            Self::RootNodeImmutable => "root_node_immutable",
            Self::NonEmptyFolderRequiresRecursive => "non_empty_folder_requires_recursive",
            Self::VaultNotSupported => "vault_not_supported",
            Self::Unauthenticated => "unauthenticated",
            Self::Forbidden => "forbidden",
        }
    }

    pub fn http_status_code(&self) -> u16 {
        match self {
            Self::Unauthenticated => 401,
            Self::Forbidden | Self::VaultUnlockRequired => 403,
            Self::LibraryNotFound | Self::NodeNotFound => 404,
            Self::LastNormalLibrary => 409,
            Self::InvalidNodeType
            | Self::InvalidRequest
            | Self::InvalidVaultName
            | Self::InvalidReadingState
            | Self::LibraryIdInvalid
            | Self::InvalidSearchCursor
            | Self::InvalidParent
            | Self::InvalidUrl
            | Self::RootNodeImmutable
            | Self::NonEmptyFolderRequiresRecursive
            | Self::VaultNotSupported => 400,
            Self::DatabaseUnavailable => 503,
            Self::DatabaseQuery { .. } => 500,
        }
    }
}

pub type ExternalImportResult<T> = Result<T, ExternalImportError>;

#[derive(Debug, Snafu)]
pub enum ExternalImportError {
    #[snafu(transparent)]
    Bookmark { source: BookmarkError },

    #[snafu(display(
        "external bookmark import document could not be parsed or has no valid bookmarks"
    ))]
    ParseFailed,
}

pub type EnrichmentResult<T> = Result<T, EnrichmentError>;

#[derive(Debug, Snafu)]
pub enum EnrichmentError {
    #[snafu(transparent)]
    Bookmark { source: BookmarkError },

    #[snafu(display("external metadata enrichment is disabled for vault libraries"))]
    VaultEnrichmentDisabled,

    #[snafu(display("bookmark URL is blocked by the enrichment network policy"))]
    UrlBlocked,

    #[snafu(display("upstream bookmark page could not be fetched"))]
    FetchFailed,

    #[snafu(display("bookmark URL changed during enrichment"))]
    Stale,

    #[snafu(display("favicon asset was not found or is not visible to the current principal"))]
    AssetNotFound,
}

impl EnrichmentError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Bookmark { source } => source.code(),
            Self::VaultEnrichmentDisabled => "vault_enrichment_disabled",
            Self::UrlBlocked => "enrichment_url_blocked",
            Self::FetchFailed => "enrichment_fetch_failed",
            Self::Stale => "enrichment_stale",
            Self::AssetNotFound => "asset_not_found",
        }
    }

    pub fn http_status_code(&self) -> u16 {
        match self {
            Self::Bookmark { source } => source.http_status_code(),
            Self::VaultEnrichmentDisabled => 403,
            Self::UrlBlocked => 400,
            Self::FetchFailed => 502,
            Self::Stale => 409,
            Self::AssetNotFound => 404,
        }
    }
}
