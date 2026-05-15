use html_escape::{decode_html_entities, encode_double_quoted_attribute, encode_text};
use scraper::{ElementRef, Html, Selector};
use serde::{Deserialize, Serialize};
use url::Url;

use crate::{BookmarkError, BookmarkResult, NodeType};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HtmlBookmarkNode {
    pub node_type: NodeType,
    pub title: String,
    pub url: Option<String>,
    #[serde(default)]
    pub children: Vec<HtmlBookmarkNode>,
}

pub fn parse_netscape_bookmarks(html: &str) -> BookmarkResult<Vec<HtmlBookmarkNode>> {
    let document = Html::parse_document(html);
    let selector = Selector::parse("dl").expect("valid selector");
    let root = document
        .select(&selector)
        .next()
        .ok_or(BookmarkError::HtmlImportParseFailed)?;
    let nodes = parse_dl(root)?;
    if nodes.is_empty() {
        return Err(BookmarkError::HtmlImportParseFailed);
    }
    Ok(nodes)
}

pub fn serialize_netscape_bookmarks(nodes: &[HtmlBookmarkNode]) -> String {
    let mut html = String::from(
        "<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV=\"Content-Type\" \
         CONTENT=\"text/html; \
         charset=UTF-8\">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n",
    );
    serialize_nodes(nodes, 1, &mut html);
    html.push_str("</DL><p>\n");
    html
}

fn parse_dl(dl: ElementRef<'_>) -> BookmarkResult<Vec<HtmlBookmarkNode>> {
    let children = dl.child_elements().collect::<Vec<_>>();
    let mut nodes = Vec::new();
    let mut index = 0;
    while index < children.len() {
        let child = children[index];
        let name = child.value().name();
        if name != "dt" {
            index += 1;
            continue;
        }

        if child
            .child_elements()
            .any(|element| element.value().name() == "hr")
        {
            nodes.push(HtmlBookmarkNode {
                node_type: NodeType::Separator,
                title: String::new(),
                url: None,
                children: Vec::new(),
            });
            index += 1;
            continue;
        }

        if let Some(heading) = child
            .child_elements()
            .find(|element| element.value().name() == "h3")
            .or_else(|| {
                child
                    .descendent_elements()
                    .find(|element| element.value().name() == "h3")
            })
        {
            let nested_dl = child
                .child_elements()
                .find(|element| element.value().name() == "dl")
                .or_else(|| {
                    children
                        .get(index + 1)
                        .copied()
                        .filter(|element| element.value().name() == "dl")
                });
            let nested_children = match nested_dl {
                Some(dl) => parse_dl(dl)?,
                None => Vec::new(),
            };
            if child
                .child_elements()
                .all(|element| element.value().name() != "dl")
                && children
                    .get(index + 1)
                    .is_some_and(|element| element.value().name() == "dl")
            {
                index += 1;
            }
            nodes.push(HtmlBookmarkNode {
                node_type: NodeType::Folder,
                title: text_content(heading),
                url: None,
                children: nested_children,
            });
            index += 1;
            continue;
        }

        if let Some(anchor) = child
            .child_elements()
            .find(|element| element.value().name() == "a")
            .or_else(|| {
                child
                    .descendent_elements()
                    .find(|element| element.value().name() == "a")
            })
        {
            let url = anchor
                .attr("href")
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .ok_or(BookmarkError::InvalidUrl)?;
            Url::parse(url).map_err(|_| BookmarkError::InvalidUrl)?;
            nodes.push(HtmlBookmarkNode {
                node_type: NodeType::Bookmark,
                title: text_content(anchor),
                url: Some(url.to_owned()),
                children: Vec::new(),
            });
            index += 1;
            continue;
        }
        index += 1;
    }

    Ok(nodes)
}

fn serialize_nodes(nodes: &[HtmlBookmarkNode], depth: usize, html: &mut String) {
    let indent = "    ".repeat(depth);
    for node in nodes {
        match node.node_type {
            NodeType::Folder => {
                html.push_str(&format!(
                    "{indent}<DT><H3>{}</H3>\n{indent}<DL><p>\n",
                    encode_text(&node.title)
                ));
                serialize_nodes(&node.children, depth + 1, html);
                html.push_str(&format!("{indent}</DL><p>\n"));
            }
            NodeType::Bookmark => {
                let url = node.url.as_deref().unwrap_or_default();
                html.push_str(&format!(
                    "{indent}<DT><A HREF=\"{}\">{}</A>\n",
                    encode_double_quoted_attribute(url),
                    encode_text(&node.title)
                ));
            }
            NodeType::Separator => {
                html.push_str(&format!("{indent}<DT><HR>\n"));
            }
        }
    }
}

fn text_content(element: ElementRef<'_>) -> String {
    decode_html_entities(&element.text().collect::<String>())
        .trim()
        .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = r#"<!DOCTYPE NETSCAPE-Bookmark-file-1>
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
  <DT><H3>Bookmarks Toolbar</H3>
  <DL><p>
    <DT><A HREF="https://example.com?a=1&amp;b=2">Example &amp; Docs</A>
    <DT><H3>Nested</H3>
    <DL><p>
      <DT><A HREF="https://nested.example">Nested</A>
      <DT><HR>
    </DL><p>
  </DL><p>
</DL><p>"#;

    #[test]
    fn parse_netscape_html_handles_nested_entities_and_separators() {
        let nodes = parse_netscape_bookmarks(FIXTURE).expect("fixture parses");
        assert_eq!(nodes[0].node_type, NodeType::Folder);
        assert_eq!(nodes[0].title, "Bookmarks Toolbar");
        assert_eq!(nodes[0].children[0].title, "Example & Docs");
        assert_eq!(
            nodes[0].children[0].url.as_deref(),
            Some("https://example.com?a=1&b=2")
        );
        assert_eq!(
            nodes[0].children[1].children[1].node_type,
            NodeType::Separator
        );
    }

    #[test]
    fn serialize_round_trips_to_stable_tree() {
        let nodes = parse_netscape_bookmarks(FIXTURE).expect("fixture parses");
        let serialized = serialize_netscape_bookmarks(&nodes);
        let reparsed = parse_netscape_bookmarks(&serialized).expect("serialized parses");
        assert_eq!(reparsed, nodes);
    }

    #[test]
    fn invalid_bookmark_url_is_rejected() {
        let html = r#"<DL><p><DT><A HREF="not a url">Bad</A></DL><p>"#;
        assert!(matches!(
            parse_netscape_bookmarks(html),
            Err(BookmarkError::InvalidUrl)
        ));
    }
}
