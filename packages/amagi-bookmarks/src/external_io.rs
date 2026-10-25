use std::collections::HashMap;

use rovo::schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;

use crate::{
    BookmarkTreeNode, ExternalImportError, ExternalImportResult, NodeType, ReadingState,
    UpdateNodeMetaRequest, repository::validated_meta_patch,
};

// Bound nesting so the resulting tree fits within JSON deserialization limits.
const MAX_FOLDER_DEPTH: usize = 48;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ExternalImportFormat {
    RaindropCsv,
    RaindropJson,
    PinboardJson,
    PocketJson,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct DecodeBookmarksRequest {
    pub format: ExternalImportFormat,
    pub content: String,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct DecodedBookmarkTree {
    pub nodes: Vec<BookmarkTreeNode>,
    pub warnings: Vec<String>,
}

#[derive(Default)]
struct DecodeSummary {
    warnings: Vec<String>,
}
impl DecodeBookmarksRequest {
    pub fn decode(self) -> ExternalImportResult<DecodedBookmarkTree> {
        let mut summary = DecodeSummary::default();
        let nodes = parse_external_bookmarks(self.format, &self.content, &mut summary)?;
        Ok(DecodedBookmarkTree {
            nodes,
            warnings: summary.warnings,
        })
    }
}

fn parse_external_bookmarks(
    format: ExternalImportFormat,
    content: &str,
    summary: &mut DecodeSummary,
) -> ExternalImportResult<Vec<BookmarkTreeNode>> {
    let content = content.trim_start_matches('\u{feff}');
    let mut root = ImportFolder::default();
    if format == ExternalImportFormat::RaindropCsv {
        parse_raindrop_csv(content, &mut root, summary)?;
    } else {
        let document: Value =
            serde_json::from_str(content).map_err(|_| ExternalImportError::ParseFailed)?;
        let rows = if let Some(rows) = document.as_array() {
            rows.iter().collect::<Vec<_>>()
        } else {
            match format {
                ExternalImportFormat::RaindropJson => document["items"]
                    .as_array()
                    .map(|items| items.iter().collect()),
                ExternalImportFormat::PocketJson => document["list"]
                    .as_object()
                    .map(|list| list.values().collect()),
                _ => None,
            }
            .ok_or(ExternalImportError::ParseFailed)?
        };
        for (index, row) in rows.into_iter().enumerate() {
            let item = json_bookmark(format, row);
            if let Err(reason) = root.insert(item) {
                skip_row(summary, index + 1, reason);
            }
        }
    }
    if root.entries.is_empty() {
        return Err(ExternalImportError::ParseFailed);
    }
    Ok(root.into_nodes())
}

#[derive(Default)]
struct ImportFolder {
    entries: Vec<ImportEntry>,
    folder_indexes: HashMap<String, usize>,
}

enum ImportEntry {
    Folder(String, ImportFolder),
    Bookmark(BookmarkTreeNode),
}

impl ImportFolder {
    fn insert(&mut self, item: ImportBookmark<'_>) -> Result<(), &'static str> {
        let raw_url = item.url.ok_or("missing URL")?;
        let url = Url::parse(raw_url).map_err(|_| "invalid URL")?;
        if !matches!(url.scheme(), "http" | "https") || raw_url.chars().any(char::is_control) {
            return Err("invalid HTTP(S) URL");
        }

        let title = item.title.unwrap_or(raw_url);
        let folders = item
            .folder
            .unwrap_or_default()
            .split('/')
            .map(str::trim)
            .filter(|segment| !segment.is_empty())
            .collect::<Vec<_>>();
        if folders.len() > MAX_FOLDER_DEPTH {
            return Err("folder path is too deep");
        }
        if title.contains('\0') || folders.iter().any(|segment| segment.contains('\0')) {
            return Err("invalid title or folder");
        }
        let meta = (item.meta != UpdateNodeMetaRequest::default()).then_some(item.meta);
        if let Some(meta) = &meta {
            validated_meta_patch(meta).map_err(|_| "invalid bookmark metadata")?;
        }

        let mut parent = self;
        for title in folders {
            let index = *parent
                .folder_indexes
                .entry(title.trim().to_lowercase())
                .or_insert_with(|| {
                    let index = parent.entries.len();
                    parent
                        .entries
                        .push(ImportEntry::Folder(title.to_owned(), Self::default()));
                    index
                });
            let ImportEntry::Folder(_, folder) = &mut parent.entries[index] else {
                unreachable!("folder indexes refer to folders");
            };
            parent = folder;
        }
        parent.entries.push(ImportEntry::Bookmark(BookmarkTreeNode {
            node_type: NodeType::Bookmark,
            title: title.to_owned(),
            url: Some(raw_url.to_owned()),
            meta,
            children: Vec::new(),
        }));
        Ok(())
    }

    fn into_nodes(self) -> Vec<BookmarkTreeNode> {
        self.entries
            .into_iter()
            .map(|entry| match entry {
                ImportEntry::Folder(title, folder) => BookmarkTreeNode {
                    node_type: NodeType::Folder,
                    title,
                    url: None,
                    meta: None,
                    children: folder.into_nodes(),
                },
                ImportEntry::Bookmark(bookmark) => bookmark,
            })
            .collect()
    }
}

struct ImportBookmark<'a> {
    url: Option<&'a str>,
    title: Option<&'a str>,
    folder: Option<&'a str>,
    meta: UpdateNodeMetaRequest,
}

fn json_bookmark(format: ExternalImportFormat, row: &Value) -> ImportBookmark<'_> {
    let field = |key: &str| row.get(key).and_then(Value::as_str).and_then(nonblank);
    let first = |primary, fallback| field(primary).or_else(|| field(fallback));
    match format {
        ExternalImportFormat::RaindropJson => {
            let folder = |key: &str| {
                let value = row.get(key)?;
                value
                    .as_str()
                    .or_else(|| value.get("title").and_then(Value::as_str))
                    .and_then(nonblank)
            };
            ImportBookmark {
                url: first("link", "url"),
                title: field("title"),
                folder: folder("collection").or_else(|| folder("folder")),
                meta: UpdateNodeMetaRequest {
                    description: first("note", "excerpt").map(str::to_owned),
                    tags: json_tags(&row["tags"]).or_else(|| field("tags").map(comma_tags)),
                    starred: json_flag(&row["important"], csv_favorite)
                        .or_else(|| json_flag(&row["favorite"], csv_favorite)),
                    ..Default::default()
                },
            }
        }
        ExternalImportFormat::PinboardJson => ImportBookmark {
            url: field("href"),
            title: field("description"),
            folder: None,
            meta: UpdateNodeMetaRequest {
                description: field("extended").map(str::to_owned),
                tags: field("tags")
                    .map(|value| value.split_whitespace().map(str::to_owned).collect()),
                reading_state: (field("toread") == Some("yes"))
                    .then(|| ReadingState::Unread.as_str().to_owned()),
                ..Default::default()
            },
        },
        ExternalImportFormat::PocketJson => ImportBookmark {
            url: first("resolved_url", "given_url"),
            title: first("resolved_title", "given_title"),
            folder: None,
            meta: UpdateNodeMetaRequest {
                description: field("excerpt").map(str::to_owned),
                tags: row["tags"]
                    .as_object()
                    .map(|tags| tags.keys().cloned().collect())
                    .or_else(|| json_tags(&row["tags"])),
                starred: json_flag(&row["favorite"], |value| value == "1"),
                reading_state: match field("status") {
                    Some("0") => Some(ReadingState::Unread),
                    Some("1") => Some(ReadingState::Archived),
                    _ => None,
                }
                .map(|state| state.as_str().to_owned()),
            },
        },
        ExternalImportFormat::RaindropCsv => unreachable!("CSV is parsed separately"),
    }
}

fn json_tags(value: &Value) -> Option<Vec<String>> {
    value.as_array().map(|tags| {
        tags.iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect()
    })
}

fn json_flag(value: &Value, string_is_true: impl FnOnce(&str) -> bool) -> Option<bool> {
    match value {
        Value::Bool(value) => Some(*value),
        Value::String(value) => nonblank(value).map(string_is_true),
        _ => None,
    }
}

fn nonblank(value: &str) -> Option<&str> {
    let value = value.trim();
    (!value.is_empty()).then_some(value)
}

fn comma_tags(value: &str) -> Vec<String> {
    value
        .split(',')
        .filter_map(nonblank)
        .map(str::to_owned)
        .collect()
}

fn csv_favorite(value: &str) -> bool {
    value == "1" || value.eq_ignore_ascii_case("true") || value.eq_ignore_ascii_case("yes")
}

fn skip_row(summary: &mut DecodeSummary, index: usize, reason: &str) {
    summary
        .warnings
        .push(format!("Row {index} skipped: {reason}"));
}

fn parse_raindrop_csv(
    mut content: &str,
    root: &mut ImportFolder,
    summary: &mut DecodeSummary,
) -> ExternalImportResult<()> {
    let header = csv_record(&mut content)?;
    let column = |name| {
        header
            .iter()
            .position(|field| field.trim().eq_ignore_ascii_case(name))
    };
    let url = column("url").ok_or(ExternalImportError::ParseFailed)?;
    let title = column("title");
    let note = column("note");
    let excerpt = column("excerpt");
    let folder = column("folder");
    let tags = column("tags");
    let favorite = column("favorite");

    let mut index = 1;
    while !content.is_empty() {
        index += 1;
        let row = csv_record(&mut content)?;
        if row.len() != header.len() {
            skip_row(summary, index, "incorrect number of columns");
            continue;
        }
        let field = |column: Option<usize>| column.and_then(|column| nonblank(&row[column]));
        let item = ImportBookmark {
            url: field(Some(url)),
            title: field(title),
            folder: field(folder),
            meta: UpdateNodeMetaRequest {
                description: field(note).or_else(|| field(excerpt)).map(str::to_owned),
                tags: field(tags).map(comma_tags),
                starred: field(favorite).map(csv_favorite),
                ..Default::default()
            },
        };
        if let Err(reason) = root.insert(item) {
            skip_row(summary, index, reason);
        }
    }
    Ok(())
}

fn csv_record(input: &mut &str) -> ExternalImportResult<Vec<String>> {
    let mut fields = Vec::new();
    loop {
        let field = if let Some(rest) = input.strip_prefix('"') {
            *input = rest;
            let mut field = String::new();
            loop {
                let (text, rest) = input
                    .split_once('"')
                    .ok_or(ExternalImportError::ParseFailed)?;
                field.push_str(text);
                if let Some(escaped) = rest.strip_prefix('"') {
                    field.push('"');
                    *input = escaped;
                } else {
                    *input = rest;
                    break;
                }
            }
            field
        } else {
            let end = input.find([',', '\r', '\n', '"']).unwrap_or(input.len());
            let (field, rest) = input.split_at(end);
            *input = rest;
            field.to_owned()
        };
        fields.push(field);
        if let Some(rest) = input.strip_prefix(',') {
            *input = rest;
        } else {
            if !input.is_empty() {
                *input = input
                    .strip_prefix("\r\n")
                    .or_else(|| input.strip_prefix('\n'))
                    .or_else(|| input.strip_prefix('\r'))
                    .ok_or(ExternalImportError::ParseFailed)?;
            }
            return Ok(fields);
        }
    }
}

#[cfg(test)]
mod tests;
