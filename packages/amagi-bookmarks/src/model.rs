use rovo::schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{BookmarkError, BookmarkResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum LibraryKind {
    Normal,
    Vault,
}

impl LibraryKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Normal => "normal",
            Self::Vault => "vault",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum NodeType {
    Folder,
    Bookmark,
    Separator,
}

impl NodeType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Folder => "folder",
            Self::Bookmark => "bookmark",
            Self::Separator => "separator",
        }
    }

    pub fn from_db(value: &str) -> BookmarkResult<Self> {
        match value {
            "folder" => Ok(Self::Folder),
            "bookmark" => Ok(Self::Bookmark),
            "separator" => Ok(Self::Separator),
            _ => Err(BookmarkError::InvalidNodeType),
        }
    }

    pub fn validate_url(self, url: Option<&str>) -> BookmarkResult<()> {
        match (self, url.map(str::trim).filter(|value| !value.is_empty())) {
            (Self::Bookmark, Some(_)) => Ok(()),
            (Self::Bookmark, None) => Err(BookmarkError::InvalidUrl),
            (Self::Folder | Self::Separator, None) => Ok(()),
            (Self::Folder | Self::Separator, Some(_)) => Err(BookmarkError::InvalidNodeType),
        }
    }

    pub fn normalized_url(self, url: Option<&str>) -> BookmarkResult<Option<String>> {
        self.validate_url(url)?;
        Ok(match self {
            Self::Bookmark => url.map(normalize_bookmark_url),
            Self::Folder | Self::Separator => None,
        })
    }
}

pub fn normalize_bookmark_url(raw: &str) -> String {
    let raw = raw.trim();
    let Some((scheme, rest)) = raw.split_once(':').filter(|(scheme, _)| {
        let mut bytes = scheme.bytes();
        bytes.next().is_some_and(|byte| byte.is_ascii_alphabetic())
            && bytes.all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'-' | b'.'))
    }) else {
        return raw.to_owned();
    };
    let scheme = scheme.to_ascii_lowercase();
    let fallback = || format!("{scheme}:{rest}");
    let Some(hierarchical) = rest.strip_prefix("//") else {
        return fallback();
    };
    let (authority, suffix) = hierarchical.split_at(
        hierarchical
            .find(['/', '?', '#'])
            .unwrap_or(hierarchical.len()),
    );
    // Validate the URL without reserializing its path, query, fragment, or credentials.
    if authority.is_empty()
        || authority.contains(['\\', '\r', '\n', '\t'])
        || !url::Url::parse(raw).is_ok_and(|url| url.has_host())
    {
        return fallback();
    }
    let (credentials, host_and_port) = authority
        .rfind('@')
        .map_or(("", authority), |index| authority.split_at(index + 1));
    let (host, port) = if host_and_port.ends_with(']') {
        (host_and_port, "")
    } else {
        host_and_port
            .rfind(':')
            .map_or((host_and_port, ""), |index| host_and_port.split_at(index))
    };
    let port = match (
        scheme.as_str(),
        port.strip_prefix(':')
            .and_then(|value| value.parse::<u16>().ok()),
    ) {
        ("http", Some(80)) | ("https", Some(443)) => "",
        _ => port,
    };
    format!(
        "{scheme}://{credentials}{}{port}{suffix}",
        host.to_lowercase()
    )
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateLibraryRequest {
    pub name: String,
    pub kind: LibraryKind,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateNodeRequest {
    pub node_type: NodeType,
    pub parent_id: Option<Uuid>,
    pub title: String,
    pub url: Option<String>,
    pub sort_key: Option<String>,
}

impl CreateNodeRequest {
    pub fn fallback_sort_key() -> String {
        format!("m{}", Uuid::now_v7().as_simple())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
#[schemars(rename = "CreateNodeRequest")]
pub struct CreateNodeWithMetaRequest {
    #[serde(flatten)]
    pub node: CreateNodeRequest,
    pub meta: Option<UpdateNodeMetaRequest>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BatchCreateNodesRequest {
    pub parent_id: Uuid,
    pub folder_title: Option<String>,
    pub skip_duplicate_urls: bool,
    #[schemars(length(min = 1, max = 200))]
    pub items: Vec<BatchCreateNodeItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BatchCreateNodeItem {
    pub title: String,
    pub url: String,
    pub meta: Option<UpdateNodeMetaRequest>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BatchCreateNodesResponse {
    pub folder: Option<BookmarkNodeView>,
    pub created: Vec<BookmarkNodeView>,
    pub skipped_duplicates: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNodeRequest {
    pub title: Option<String>,
    pub url: Option<String>,
    pub sort_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MoveNodeRequest {
    pub parent_id: Uuid,
    pub sort_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct DeleteNodeRequest {
    pub recursive: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct RestoreNodeRequest {
    #[serde(default)]
    pub recursive: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateLibraryRequest {
    /// Name is trimmed and must contain 1 to 120 characters after trimming.
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct DeleteLibraryResponse {
    pub deleted: bool,
    pub id: Uuid,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BatchNodesRequest {
    pub library_id: Uuid,
    /// Between 1 and 200 distinct IDs, after deduplication in request order.
    pub node_ids: Vec<Uuid>,
    pub action: BatchNodeAction,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum BatchNodeAction {
    Move {
        parent_id: Uuid,
    },
    Delete {
        #[serde(default)]
        recursive: bool,
    },
    Restore {
        #[serde(default)]
        recursive: bool,
    },
    AddTags {
        tags: Vec<String>,
    },
    RemoveTags {
        tags: Vec<String>,
    },
    SetStarred {
        starred: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BatchNodesResponse {
    pub library_id: Uuid,
    pub action: &'static str,
    /// Number of changed nodes, including descendants changed by recursive operations.
    pub affected_count: usize,
    /// Changed nodes from nodeIds, in request order.
    pub nodes: Vec<BookmarkNodeView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LibraryDuplicatesResponse {
    pub library_id: Uuid,
    pub total_groups: usize,
    pub total_duplicate_nodes: usize,
    pub groups: Vec<BookmarkDuplicateGroup>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkDuplicateGroup {
    pub normalized_url: String,
    pub suggested_keep_node_id: Uuid,
    pub items: Vec<BookmarkDuplicateItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkDuplicateItem {
    pub node: BookmarkNodeView,
    pub path: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MergeDuplicatesRequest {
    pub keep_node_id: Uuid,
    /// Between 1 and 200 distinct IDs, excluding keepNodeId.
    pub remove_node_ids: Vec<Uuid>,
    pub merge_meta: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MergeDuplicatesResponse {
    pub keep_node: BookmarkNodeView,
    pub removed_node_ids: Vec<Uuid>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LibraryView {
    pub id: String,
    pub kind: LibraryKind,
    pub name: String,
    pub current_revision_clock: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateVaultLibraryRequest {
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct VaultLibrarySummaryView {
    #[serde(flatten)]
    pub library: LibraryView,
    pub unlocked: bool,
    pub unlock_session_id: Option<String>,
    pub expires_at: Option<String>,
    pub auth_method: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkNodeView {
    pub id: String,
    pub library_id: String,
    pub parent_id: Option<String>,
    pub node_type: String,
    pub title: String,
    pub sort_key: String,
    pub url: Option<String>,
    pub url_normalized: Option<String>,
    pub is_deleted: bool,
    pub created_at: String,
    pub updated_at: String,
    pub meta: BookmarkMetaView,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum ReadingState {
    Unread,
    Reading,
    Archived,
}

impl ReadingState {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Unread => "unread",
            Self::Reading => "reading",
            Self::Archived => "archived",
        }
    }
}

impl std::str::FromStr for ReadingState {
    type Err = BookmarkError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "unread" => Ok(Self::Unread),
            "reading" => Ok(Self::Reading),
            "archived" => Ok(Self::Archived),
            _ => Err(BookmarkError::InvalidReadingState),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkMetaView {
    pub description: Option<String>,
    pub tags: Vec<String>,
    pub starred: bool,
    pub reading_state: Option<ReadingState>,
    pub page_title: Option<String>,
    pub canonical_url: Option<String>,
    #[schemars(with = "Option<Uuid>")]
    pub favicon_asset_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct EnrichNodeRequest {
    pub overwrite_description: bool,
    pub fetch_favicon: bool,
}

impl Default for EnrichNodeRequest {
    fn default() -> Self {
        Self {
            overwrite_description: false,
            fetch_favicon: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct EnrichNodeResponse {
    pub node: BookmarkNodeView,
    pub fetched: EnrichmentFetchedView,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct EnrichmentFetchedView {
    pub page_title: Option<String>,
    pub description: Option<String>,
    pub canonical_url: Option<String>,
    #[schemars(with = "Option<Uuid>")]
    pub favicon_asset_id: Option<String>,
    pub favicon_error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FaviconAsset {
    pub sha256: String,
    pub content_type: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNodeMetaRequest {
    pub description: Option<String>,
    pub tags: Option<Vec<String>>,
    pub starred: Option<bool>,
    /// One of unread, reading, archived, or an empty string to clear the reading state.
    pub reading_state: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkSearchQuery {
    pub q: Option<String>,
    #[schemars(with = "Option<Uuid>")]
    pub library_id: Option<String>,
    pub tags: Option<String>,
    pub starred: Option<bool>,
    pub include_vault: Option<bool>,
    pub limit: Option<i64>,
    pub cursor: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkSearchHit {
    pub node: BookmarkNodeView,
    pub library_name: String,
    pub library_kind: LibraryKind,
    pub path: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkSearchResponse {
    pub items: Vec<BookmarkSearchHit>,
    pub total_count: i64,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LookupNodesByUrlQuery {
    #[schemars(required, length(min = 1))]
    pub url: Option<String>,
    #[schemars(with = "Option<Uuid>")]
    pub library_id: Option<String>,
    pub include_vault: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LookupNodesByUrlResponse {
    pub normalized_url: String,
    pub matches: Vec<BookmarkSearchHit>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LibraryTreeView {
    pub library: LibraryView,
    pub nodes: Vec<BookmarkNodeView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkNodeDetailView {
    pub library: LibraryView,
    pub node: BookmarkNodeView,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct RevisionView {
    pub rev_id: String,
    pub library_id: String,
    pub node_id: String,
    pub actor_type: String,
    pub actor_id: Option<String>,
    pub op_type: String,
    pub payload: serde_json::Value,
    pub logical_clock: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct RevisionFeedView {
    pub library_id: String,
    pub from_clock: i64,
    pub to_clock: i64,
    pub revisions: Vec<RevisionView>,
    pub next_cursor: Option<i64>,
}

/// Mutation applied against a library row already locked by the caller's transaction.
#[derive(Debug, Clone)]
pub enum LockedLibraryOp {
    Create {
        meta: Option<UpdateNodeMetaRequest>,
        node_id: Uuid,
        parent_id: Uuid,
        request: CreateNodeRequest,
    },
    RestoreStaged {
        node_id: Uuid,
        parent_id: Uuid,
        title: String,
        url: Option<String>,
        url_normalized: Option<String>,
        sort_key: String,
    },
    Update {
        node_id: Uuid,
        request: UpdateNodeRequest,
    },
    Move {
        node_id: Uuid,
        request: MoveNodeRequest,
    },
    Delete {
        node_id: Uuid,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, rovo::schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkTreeNode {
    pub node_type: NodeType,
    pub title: String,
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meta: Option<UpdateNodeMetaRequest>,
    #[serde(default)]
    pub children: Vec<BookmarkTreeNode>,
}
