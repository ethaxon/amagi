use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    BookmarkError, BookmarkResult, BookmarkTransferMode, HtmlImportPreviewRequest,
    HtmlImportSummaryView, NodeType, html_io::HtmlBookmarkNode,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HtmlImportPreviewPayload {
    pub filename: Option<String>,
    pub nodes: Vec<HtmlBookmarkNode>,
    pub exclude_node_ids: Vec<Uuid>,
    pub exclude_paths: Vec<String>,
    pub exclude_titles: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct TransferExclusions {
    node_ids: HashSet<Uuid>,
    paths: HashSet<String>,
    titles: HashSet<String>,
}

impl TransferExclusions {
    pub fn new(node_ids: &[Uuid], paths: &[String], titles: &[String]) -> Self {
        Self {
            node_ids: node_ids.iter().copied().collect(),
            paths: paths.iter().map(|value| normalize_path(value)).collect(),
            titles: titles.iter().map(|value| normalize_title(value)).collect(),
        }
    }

    pub fn excludes_node_id(&self, node_id: Uuid) -> bool {
        self.node_ids.contains(&node_id)
    }

    pub fn excludes_folder(&self, title: &str, path: &str) -> bool {
        self.titles.contains(&normalize_title(title)) || self.paths.contains(&normalize_path(path))
    }

    pub fn excludes_title_or_path(&self, title: &str, path: &str) -> bool {
        self.titles.contains(&normalize_title(title)) || self.paths.contains(&normalize_path(path))
    }
}

pub fn import_payload(
    request: &HtmlImportPreviewRequest,
    nodes: Vec<HtmlBookmarkNode>,
) -> HtmlImportPreviewPayload {
    HtmlImportPreviewPayload {
        filename: request.filename.clone(),
        nodes,
        exclude_node_ids: request.exclude_node_ids.clone(),
        exclude_paths: request.exclude_paths.clone(),
        exclude_titles: request.exclude_titles.clone(),
    }
}

pub fn validate_import_mode(mode: BookmarkTransferMode) -> BookmarkResult<()> {
    if mode.is_import() {
        return Ok(());
    }
    Err(BookmarkError::HtmlTransferInvalidMode)
}

pub fn validate_export_mode(mode: BookmarkTransferMode) -> BookmarkResult<()> {
    if matches!(
        mode,
        BookmarkTransferMode::MergeExport | BookmarkTransferMode::OverwriteExport
    ) {
        return Ok(());
    }
    Err(BookmarkError::HtmlTransferInvalidMode)
}

pub fn prepare_import_nodes(
    nodes: Vec<HtmlBookmarkNode>,
    exclusions: &TransferExclusions,
    summary: &mut HtmlImportSummaryView,
) -> Vec<HtmlBookmarkNode> {
    let filtered = filter_nodes(nodes, exclusions, "", summary);
    dedupe_siblings(filtered, summary)
}

fn filter_nodes(
    nodes: Vec<HtmlBookmarkNode>,
    exclusions: &TransferExclusions,
    parent_path: &str,
    summary: &mut HtmlImportSummaryView,
) -> Vec<HtmlBookmarkNode> {
    nodes
        .into_iter()
        .filter_map(|mut node| {
            let path = if parent_path.is_empty() {
                node.title.clone()
            } else {
                format!("{parent_path}/{}", node.title)
            };
            if node.node_type == NodeType::Folder && exclusions.excludes_folder(&node.title, &path)
            {
                summary.excluded_subtrees += 1;
                return None;
            }
            node.children = filter_nodes(node.children, exclusions, &path, summary);
            Some(node)
        })
        .collect()
}

fn dedupe_siblings(
    nodes: Vec<HtmlBookmarkNode>,
    summary: &mut HtmlImportSummaryView,
) -> Vec<HtmlBookmarkNode> {
    let mut last_bookmark_by_url = HashMap::<String, usize>::new();
    for (index, node) in nodes.iter().enumerate() {
        if node.node_type == NodeType::Bookmark
            && let Some(url) = node.url.as_deref()
            && last_bookmark_by_url.contains_key(&normalize_title(url))
        {
            summary.duplicates_merged += 1;
        } else if node.node_type == NodeType::Bookmark
            && let Some(url) = node.url.as_deref()
        {
            last_bookmark_by_url.insert(normalize_title(url), index);
        }
    }

    nodes
        .into_iter()
        .enumerate()
        .filter_map(|(index, mut node)| {
            if node.node_type == NodeType::Bookmark
                && let Some(url) = node.url.as_deref()
                && last_bookmark_by_url
                    .get(&normalize_title(url))
                    .is_some_and(|last_index| *last_index != index)
            {
                return None;
            }
            node.children = dedupe_siblings(node.children, summary);
            Some(node)
        })
        .collect()
}

pub fn normalize_title(value: &str) -> String {
    value.trim().to_ascii_lowercase()
}

pub fn normalize_path(value: &str) -> String {
    value
        .split('/')
        .map(normalize_title)
        .filter(|segment| !segment.is_empty())
        .collect::<Vec<_>>()
        .join("/")
}
