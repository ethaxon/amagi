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
            Self::Bookmark => Some(
                url.expect("bookmark URL exists after validation")
                    .trim()
                    .to_owned(),
            ),
            Self::Folder | Self::Separator => None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum BookmarkTransferMode {
    MergeImport,
    OverwriteImport,
    MergeExport,
    OverwriteExport,
}

impl BookmarkTransferMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::MergeImport => "merge_import",
            Self::OverwriteImport => "overwrite_import",
            Self::MergeExport => "merge_export",
            Self::OverwriteExport => "overwrite_export",
        }
    }

    pub fn is_import(self) -> bool {
        matches!(self, Self::MergeImport | Self::OverwriteImport)
    }

    pub fn is_overwrite(self) -> bool {
        matches!(self, Self::OverwriteImport | Self::OverwriteExport)
    }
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
pub struct RestoreNodeRequest {}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkTransferSelector {
    pub library_id: Option<Uuid>,
    pub root_node_id: Option<Uuid>,
    pub target_parent_id: Option<Uuid>,
    pub exclude_node_ids: Vec<Uuid>,
    pub exclude_paths: Vec<String>,
    pub exclude_titles: Vec<String>,
    pub browser_root_kind: Option<String>,
    pub browser_folder_id: Option<String>,
    pub browser_folder_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct HtmlImportPreviewRequest {
    pub target_parent_id: Uuid,
    pub mode: BookmarkTransferMode,
    pub html: String,
    pub filename: Option<String>,
    #[serde(default)]
    pub exclude_node_ids: Vec<Uuid>,
    #[serde(default)]
    pub exclude_paths: Vec<String>,
    #[serde(default)]
    pub exclude_titles: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct HtmlImportApplyRequest {
    pub preview_id: Uuid,
    pub confirm: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct HtmlExportRequest {
    pub root_node_id: Uuid,
    pub mode: BookmarkTransferMode,
    #[serde(default)]
    pub exclude_node_ids: Vec<Uuid>,
    #[serde(default)]
    pub exclude_paths: Vec<String>,
    #[serde(default)]
    pub exclude_titles: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct HtmlImportSummaryView {
    pub folders_created: u64,
    pub bookmarks_created: u64,
    pub nodes_updated: u64,
    pub nodes_deleted: u64,
    pub nodes_skipped: u64,
    pub duplicates_merged: u64,
    pub excluded_subtrees: u64,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct HtmlExportSummaryView {
    pub folders_exported: u64,
    pub bookmarks_exported: u64,
    pub separators_exported: u64,
    pub excluded_subtrees: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct HtmlImportPreviewView {
    pub preview_id: String,
    pub library_id: String,
    pub target_parent_id: String,
    pub mode: BookmarkTransferMode,
    pub expires_at: String,
    pub summary: HtmlImportSummaryView,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct HtmlImportApplyView {
    pub library: LibraryView,
    pub nodes: Vec<BookmarkNodeView>,
    pub summary: HtmlImportSummaryView,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct HtmlExportView {
    pub filename: String,
    pub content_type: String,
    pub html: String,
    pub summary: HtmlExportSummaryView,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LibraryView {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub current_revision_clock: i64,
    pub created_at: String,
    pub updated_at: String,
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

#[derive(Debug, Clone, PartialEq, Serialize)]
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

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevisionFeedView {
    pub library_id: String,
    pub from_clock: i64,
    pub to_clock: i64,
    pub revisions: Vec<RevisionView>,
    pub next_cursor: Option<i64>,
}
