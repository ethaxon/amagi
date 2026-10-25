use super::*;

#[test]
fn raindrop_csv_handles_bom_quoted_records_and_nested_paths() {
    let content = concat!(
        "\u{feff}Url,Title,Note,Excerpt,Folder,Tags,Favorite\r\n",
        "https://example.test/a,\"Example, \"\"quoted\"\"\",\"first\r\nsecond\",Ignored,Work / Docs,\"Rust, Guides\",yes\r\n",
        "https://example.test/b,,,Fallback,work/Docs,,false\n",
        "ftp://example.test/invalid,Invalid,,,,,\n",
        "https://example.test/missing-cols\n",
    );
    let mut summary = DecodeSummary::default();
    let nodes =
        parse_external_bookmarks(ExternalImportFormat::RaindropCsv, content, &mut summary).unwrap();
    assert_eq!(summary.warnings.len(), 2);
    assert_eq!(
        summary.warnings,
        [
            "Row 4 skipped: invalid HTTP(S) URL",
            "Row 5 skipped: incorrect number of columns"
        ]
    );
    assert_eq!(nodes.len(), 1);
    assert_eq!(nodes[0].title, "Work");
    assert_eq!(nodes[0].children[0].title, "Docs");
    let bookmarks = &nodes[0].children[0].children;
    assert_eq!(bookmarks[0].title, "Example, \"quoted\"");
    let meta = bookmarks[0].meta.as_ref().unwrap();
    assert_eq!(meta.description.as_deref(), Some("first\r\nsecond"));
    assert_eq!(meta.tags, Some(vec!["Rust".into(), "Guides".into()]));
    assert_eq!(meta.starred, Some(true));
    assert_eq!(bookmarks[1].title, "https://example.test/b");
    let meta = bookmarks[1].meta.as_ref().unwrap();
    assert_eq!(meta.description.as_deref(), Some("Fallback"));
    assert_eq!(meta.starred, Some(false));
}

#[test]
fn raindrop_json_handles_collection_titles_and_both_tag_shapes() {
    let rows = r#"[
        {"link":"https://example.test/a","title":"A","collection":{"title":"Work/Docs"},
         "note":"Note","excerpt":"Ignored","tags":["Rust","Guides"],"important":true},
        {"url":"https://example.test/b","folder":"Work / Docs","excerpt":"Fallback",
         "tags":"Frontend, Web","favorite":"1"},
        null
    ]"#;
    for content in [rows.to_owned(), format!(r#"{{"items":{rows}}}"#)] {
        let mut summary = DecodeSummary::default();
        let nodes =
            parse_external_bookmarks(ExternalImportFormat::RaindropJson, &content, &mut summary)
                .unwrap();
        assert_eq!(summary.warnings.len(), 1);
        assert_eq!(nodes.len(), 1);
        let books = &nodes[0].children[0].children;
        assert_eq!(books[0].title, "A");
        let meta = books[0].meta.as_ref().unwrap();
        assert_eq!(meta.tags, Some(vec!["Rust".into(), "Guides".into()]));
        assert_eq!(meta.description.as_deref(), Some("Note"));
        assert_eq!(meta.starred, Some(true));
        let meta = books[1].meta.as_ref().unwrap();
        assert_eq!(meta.tags, Some(vec!["Frontend".into(), "Web".into()]));
        assert_eq!(meta.description.as_deref(), Some("Fallback"));
        assert_eq!(meta.starred, Some(true));
    }
}

#[test]
fn pinboard_maps_description_to_title_and_toread_to_unread() {
    let mut summary = DecodeSummary::default();
    let nodes = parse_external_bookmarks(
        ExternalImportFormat::PinboardJson,
        r#"[{"href":"https://example.test","description":"Title","extended":"Content",
             "tags":"one  two","toread":"yes"},
            {"href":"https://second.test","toread":"no"},
            {"href":"javascript:alert(1)"}]"#,
        &mut summary,
    )
    .unwrap();
    assert_eq!(summary.warnings.len(), 1);
    assert_eq!(nodes[0].title, "Title");
    let meta = nodes[0].meta.as_ref().unwrap();
    assert_eq!(meta.description.as_deref(), Some("Content"));
    assert_eq!(meta.tags, Some(vec!["one".into(), "two".into()]));
    assert_eq!(meta.reading_state.as_deref(), Some("unread"));
    assert!(nodes[1].meta.is_none());
}

#[test]
fn pocket_uses_resolved_fields_and_maps_object_or_array_tags() {
    let archived = r#"{"resolved_url":"https://example.test/resolved","given_url":"https://example.test/given",
        "resolved_title":"Resolved","given_title":"Given","excerpt":"Text",
        "tags":{"first":{},"second":{}},"favorite":"1","status":"1"}"#;
    let unread = r#"{"resolved_url":"","given_url":"https://example.test/given","given_title":"Given",
        "tags":["third"],"favorite":true,"status":"0"}"#;
    for content in [
        format!("[{archived},{unread},{{}}]"),
        format!(r#"{{"list":{{"1":{archived},"2":{unread},"3":{{}}}}}}"#),
    ] {
        let mut summary = DecodeSummary::default();
        let nodes =
            parse_external_bookmarks(ExternalImportFormat::PocketJson, &content, &mut summary)
                .unwrap();
        assert_eq!(summary.warnings.len(), 1);
        assert_eq!(nodes[0].title, "Resolved");
        assert_eq!(
            nodes[0].url.as_deref(),
            Some("https://example.test/resolved")
        );
        let meta = nodes[0].meta.as_ref().unwrap();
        assert_eq!(meta.description.as_deref(), Some("Text"));
        assert_eq!(meta.tags, Some(vec!["first".into(), "second".into()]));
        assert_eq!(meta.starred, Some(true));
        assert_eq!(meta.reading_state.as_deref(), Some("archived"));
        assert_eq!(nodes[1].title, "Given");
        assert_eq!(nodes[1].url.as_deref(), Some("https://example.test/given"));
        let meta = nodes[1].meta.as_ref().unwrap();
        assert_eq!(meta.starred, Some(true));
        assert_eq!(meta.tags, Some(vec!["third".into()]));
        assert_eq!(meta.reading_state.as_deref(), Some("unread"));
    }
}

#[test]
fn malformed_or_all_invalid_documents_fail_to_parse() {
    use ExternalImportFormat::*;
    for (format, content) in [
        (RaindropCsv, ""),
        (RaindropCsv, "title,folder\nNo URL,folder"),
        (RaindropCsv, "url\n\"https://example.test"),
        (RaindropCsv, "url\nhttps://example.test\"bad"),
        (RaindropCsv, "url\nfile:///test"),
        (RaindropJson, "{\"items\":{}}"),
        (RaindropJson, "[{}]"),
        (PinboardJson, "[]"),
        (PinboardJson, "[{"),
        (PocketJson, "{\"list\":[]}"),
        (PocketJson, "{\"list\":{}}"),
    ] {
        assert!(
            matches!(
                parse_external_bookmarks(format, content, &mut DecodeSummary::default()),
                Err(ExternalImportError::ParseFailed)
            ),
            "{format:?}: {content}"
        );
    }
}

#[test]
fn rows_that_exceed_metadata_or_path_limits_are_skipped() {
    let content = serde_json::json!([
        {"link":"https://example.test/valid"},
        {"link":"https://example.test/description","note":"a".repeat(4001)},
        {"link":"https://example.test/tags","tags":["x".repeat(65)]},
        {"link":"https://example.test/folder","folder":"f/".repeat(MAX_FOLDER_DEPTH + 1)}
    ]);
    let mut summary = DecodeSummary::default();
    let nodes = parse_external_bookmarks(
        ExternalImportFormat::RaindropJson,
        &content.to_string(),
        &mut summary,
    )
    .unwrap();
    assert_eq!(nodes.len(), 1);
    assert_eq!(summary.warnings.len(), 3);
    assert_eq!(summary.warnings.len(), 3);
}
