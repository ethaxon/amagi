use std::time::Duration;

use amagi_bookmarks::{
    BookmarkError, BookmarkService, BookmarkTransferMode, CreateLibraryRequest, CreateNodeRequest,
    DeleteNodeRequest, HtmlExportRequest, HtmlImportApplyRequest, HtmlImportPreviewRequest,
    LibraryKind, MoveNodeRequest, NodeType, RestoreNodeRequest, UpdateNodeRequest,
    parse_netscape_bookmarks,
};
use amagi_config::DatabaseConfig;
use amagi_db::{
    CurrentUserId, DatabaseService,
    entities::{html_import_previews, users},
    set_current_user_id,
};
use amagi_test_utils::postgres::{StartedPostgres, start_amagi_postgres};
use chrono::{Duration as ChronoDuration, Utc};
use sea_orm::{ActiveModelTrait, Set, TransactionTrait};
use serde_json::json;
use uuid::Uuid;

#[tokio::test]
async fn bookmark_service_vertical_slice_works_with_postgres_rls_and_revisions() {
    let (_postgres, database, service) = bookmark_service().await;
    let user_a = Uuid::now_v7();
    let user_b = Uuid::now_v7();
    insert_user(&database, user_a).await;
    insert_user(&database, user_b).await;

    let created = service
        .create_library(
            user_a,
            &CreateLibraryRequest {
                name: "Default".to_owned(),
                kind: LibraryKind::Normal,
            },
        )
        .await
        .expect("normal library creates");
    assert_eq!(created.library.kind, "normal");
    assert_eq!(created.library.current_revision_clock, 1);
    assert_eq!(created.nodes.len(), 1);
    let library_id = parse_uuid(&created.library.id);
    let root_id = parse_uuid(&created.nodes[0].id);
    assert_eq!(created.nodes[0].node_type, "folder");
    assert_eq!(created.nodes[0].parent_id, None);

    let first_feed = service
        .revisions(user_a, library_id, 0, 100)
        .await
        .expect("initial revisions load");
    assert_eq!(first_feed.revisions.len(), 1);
    assert_eq!(first_feed.revisions[0].logical_clock, 1);
    assert_eq!(first_feed.revisions[0].op_type, "library.create");

    let bookmark = service
        .create_node(
            user_a,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Bookmark,
                parent_id: Some(root_id),
                title: "Example".to_owned(),
                url: Some("  https://example.com/path?q=1  ".to_owned()),
                sort_key: None,
            },
        )
        .await
        .expect("bookmark creates");
    assert_eq!(
        bookmark.url.as_deref(),
        Some("https://example.com/path?q=1")
    );
    let bookmark_id = parse_uuid(&bookmark.id);

    let folder = service
        .create_node(
            user_a,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Folder,
                parent_id: Some(root_id),
                title: "Nested".to_owned(),
                url: None,
                sort_key: Some("m-folder".to_owned()),
            },
        )
        .await
        .expect("folder creates");
    let folder_id = parse_uuid(&folder.id);

    let separator = service
        .create_node(
            user_a,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Separator,
                parent_id: Some(root_id),
                title: "---".to_owned(),
                url: None,
                sort_key: None,
            },
        )
        .await
        .expect("separator creates");
    let separator_id = parse_uuid(&separator.id);

    tokio::time::sleep(Duration::from_millis(5)).await;
    let updated = service
        .update_node(
            user_a,
            bookmark_id,
            &UpdateNodeRequest {
                title: Some("Example Updated".to_owned()),
                url: Some("https://example.com/updated".to_owned()),
                sort_key: Some("updated-sort".to_owned()),
            },
        )
        .await
        .expect("bookmark updates");
    assert_eq!(updated.title, "Example Updated");
    assert_eq!(updated.sort_key, "updated-sort");
    assert!(updated.updated_at > bookmark.updated_at);

    tokio::time::sleep(Duration::from_millis(5)).await;
    let moved = service
        .move_node(
            user_a,
            bookmark_id,
            &MoveNodeRequest {
                parent_id: folder_id,
                sort_key: Some("moved".to_owned()),
            },
        )
        .await
        .expect("bookmark moves");
    assert_eq!(moved.parent_id.as_deref(), Some(folder.id.as_str()));
    assert!(moved.updated_at > updated.updated_at);

    tokio::time::sleep(Duration::from_millis(5)).await;
    let deleted = service
        .delete_node(user_a, bookmark_id, &DeleteNodeRequest::default())
        .await
        .expect("bookmark logical deletes");
    assert!(deleted.is_deleted);
    assert!(deleted.updated_at > moved.updated_at);

    tokio::time::sleep(Duration::from_millis(5)).await;
    let restored = service
        .restore_node(user_a, bookmark_id, &RestoreNodeRequest::default())
        .await
        .expect("bookmark restores");
    assert!(!restored.is_deleted);
    assert!(restored.updated_at > deleted.updated_at);
    let detail = service
        .node(user_a, bookmark_id)
        .await
        .expect("single node loads");
    assert_eq!(detail.library.id, created.library.id);
    assert_eq!(detail.node.id, bookmark.id);

    let tree = service
        .tree(user_a, library_id)
        .await
        .expect("tree loads for owner");
    assert_eq!(tree.library.current_revision_clock, 8);
    assert_eq!(tree.nodes.len(), 4);
    assert!(tree.nodes.iter().any(|node| node.node_type == "bookmark"));
    assert!(tree.nodes.iter().any(|node| node.node_type == "separator"));

    let delta = service
        .revisions(user_a, library_id, 4, 100)
        .await
        .expect("delta revisions load");
    assert_eq!(delta.from_clock, 4);
    assert_eq!(delta.to_clock, 8);
    assert_eq!(
        delta
            .revisions
            .iter()
            .map(|revision| revision.logical_clock)
            .collect::<Vec<_>>(),
        vec![5, 6, 7, 8]
    );

    assert!(
        service
            .list_libraries(user_b)
            .await
            .expect("other user can list their libraries")
            .is_empty()
    );
    assert!(matches!(
        service.tree(user_b, library_id).await,
        Err(BookmarkError::LibraryNotFound)
    ));

    assert!(matches!(
        service
            .create_node(
                user_a,
                library_id,
                &CreateNodeRequest {
                    node_type: NodeType::Bookmark,
                    parent_id: Some(separator_id),
                    title: "Invalid".to_owned(),
                    url: Some("https://invalid.example".to_owned()),
                    sort_key: None,
                },
            )
            .await,
        Err(BookmarkError::InvalidParent)
    ));

    let second_library = service
        .create_library(
            user_a,
            &CreateLibraryRequest {
                name: "Second".to_owned(),
                kind: LibraryKind::Normal,
            },
        )
        .await
        .expect("second library creates");
    let second_root_id = parse_uuid(&second_library.nodes[0].id);
    assert!(matches!(
        service
            .create_node(
                user_a,
                library_id,
                &CreateNodeRequest {
                    node_type: NodeType::Bookmark,
                    parent_id: Some(second_root_id),
                    title: "Cross library".to_owned(),
                    url: Some("https://invalid.example".to_owned()),
                    sort_key: None,
                },
            )
            .await,
        Err(BookmarkError::InvalidParent)
    ));

    assert!(matches!(
        service
            .delete_node(user_a, root_id, &DeleteNodeRequest::default())
            .await,
        Err(BookmarkError::RootNodeImmutable)
    ));
    assert!(matches!(
        service
            .move_node(
                user_a,
                root_id,
                &MoveNodeRequest {
                    parent_id: folder_id,
                    sort_key: None,
                },
            )
            .await,
        Err(BookmarkError::RootNodeImmutable)
    ));
    assert!(matches!(
        service
            .update_node(
                user_a,
                root_id,
                &UpdateNodeRequest {
                    title: Some("Root rename".to_owned()),
                    url: None,
                    sort_key: None,
                },
            )
            .await,
        Err(BookmarkError::RootNodeImmutable)
    ));

    assert!(matches!(
        service
            .create_library(
                user_a,
                &CreateLibraryRequest {
                    name: "Vault".to_owned(),
                    kind: LibraryKind::Vault,
                },
            )
            .await,
        Err(BookmarkError::VaultNotSupportedInIter6)
    ));
}

#[tokio::test]
async fn bookmark_delete_requires_recursive_for_non_empty_folders() {
    let (_postgres, database, service) = bookmark_service().await;
    let user_id = Uuid::now_v7();
    insert_user(&database, user_id).await;

    let created = service
        .create_library(
            user_id,
            &CreateLibraryRequest {
                name: "Default".to_owned(),
                kind: LibraryKind::Normal,
            },
        )
        .await
        .expect("library creates");
    let library_id = parse_uuid(&created.library.id);
    let root_id = parse_uuid(&created.nodes[0].id);

    let folder = service
        .create_node(
            user_id,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Folder,
                parent_id: Some(root_id),
                title: "Folder".to_owned(),
                url: None,
                sort_key: Some("a".to_owned()),
            },
        )
        .await
        .expect("folder creates");
    let folder_id = parse_uuid(&folder.id);
    let child = service
        .create_node(
            user_id,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Bookmark,
                parent_id: Some(folder_id),
                title: "Child".to_owned(),
                url: Some("https://child.example".to_owned()),
                sort_key: Some("b".to_owned()),
            },
        )
        .await
        .expect("child creates");
    let child_id = parse_uuid(&child.id);

    assert!(matches!(
        service
            .delete_node(user_id, folder_id, &DeleteNodeRequest::default())
            .await,
        Err(BookmarkError::NonEmptyFolderRequiresRecursive)
    ));

    let deleted_folder = service
        .delete_node(user_id, folder_id, &DeleteNodeRequest { recursive: true })
        .await
        .expect("recursive folder delete succeeds");
    assert!(deleted_folder.is_deleted);
    assert!(matches!(
        service.node(user_id, folder_id).await,
        Err(BookmarkError::NodeNotFound)
    ));

    let tree = service
        .tree(user_id, library_id)
        .await
        .expect("tree loads after recursive delete");
    assert!(
        tree.nodes
            .iter()
            .find(|node| node.id == folder.id)
            .expect("folder remains as tombstone")
            .is_deleted
    );
    assert!(
        tree.nodes
            .iter()
            .find(|node| node.id == child.id)
            .expect("child remains as tombstone")
            .is_deleted
    );
    assert_eq!(tree.library.current_revision_clock, 5);

    let restored_folder = service
        .restore_node(user_id, folder_id, &RestoreNodeRequest::default())
        .await
        .expect("folder restores");
    assert!(!restored_folder.is_deleted);
    assert!(matches!(
        service.node(user_id, child_id).await,
        Err(BookmarkError::NodeNotFound)
    ));
    let clock_after_restore = service
        .tree(user_id, library_id)
        .await
        .expect("tree loads after restore")
        .library
        .current_revision_clock;
    assert_eq!(clock_after_restore, 6);

    service
        .restore_node(user_id, folder_id, &RestoreNodeRequest::default())
        .await
        .expect("live restore is idempotent");
    let clock_after_live_restore = service
        .tree(user_id, library_id)
        .await
        .expect("tree loads after idempotent restore")
        .library
        .current_revision_clock;
    assert_eq!(clock_after_live_restore, clock_after_restore);
}

#[tokio::test]
async fn bookmark_html_import_preview_apply_and_export_are_two_phase() {
    let (_postgres, database, service) = bookmark_service().await;
    let user_id = Uuid::now_v7();
    insert_user(&database, user_id).await;

    let created = service
        .create_library(
            user_id,
            &CreateLibraryRequest {
                name: "Default".to_owned(),
                kind: LibraryKind::Normal,
            },
        )
        .await
        .expect("library creates");
    let library_id = parse_uuid(&created.library.id);
    let root_id = parse_uuid(&created.nodes[0].id);

    let html = r#"<!DOCTYPE NETSCAPE-Bookmark-file-1>
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
  <DT><H3>Toolbar</H3>
  <DL><p>
    <DT><A HREF="https://example.com?a=1&amp;b=2">Example &amp; Docs</A>
    <DT><A HREF="https://example.com?a=1&amp;b=2">Duplicate</A>
    <DT><H3>Skip Me</H3>
    <DL><p><DT><A HREF="https://skip.example">Skip</A></DL><p>
    <DT><H3>Nested</H3>
    <DL><p><DT><HR></DL><p>
  </DL><p>
</DL><p>"#;

    let preview = service
        .html_import_preview(
            user_id,
            library_id,
            &HtmlImportPreviewRequest {
                target_parent_id: root_id,
                mode: BookmarkTransferMode::MergeImport,
                html: html.to_owned(),
                filename: Some("bookmarks.html".to_owned()),
                exclude_node_ids: Vec::new(),
                exclude_paths: Vec::new(),
                exclude_titles: vec!["skip me".to_owned()],
            },
        )
        .await
        .expect("html import previews");
    assert_eq!(preview.summary.folders_created, 2);
    assert_eq!(preview.summary.bookmarks_created, 1);
    assert_eq!(preview.summary.duplicates_merged, 1);
    assert_eq!(preview.summary.excluded_subtrees, 1);
    assert_eq!(
        service
            .tree(user_id, library_id)
            .await
            .expect("tree after preview loads")
            .nodes
            .len(),
        1
    );

    assert!(matches!(
        service
            .html_import_apply(
                user_id,
                library_id,
                &HtmlImportApplyRequest {
                    preview_id: parse_uuid(&preview.preview_id),
                    confirm: false,
                },
            )
            .await,
        Err(BookmarkError::HtmlImportConfirmRequired)
    ));

    let applied = service
        .html_import_apply(
            user_id,
            library_id,
            &HtmlImportApplyRequest {
                preview_id: parse_uuid(&preview.preview_id),
                confirm: true,
            },
        )
        .await
        .expect("html import applies");
    assert_eq!(applied.summary.folders_created, 2);
    assert_eq!(applied.summary.bookmarks_created, 1);
    assert!(
        applied
            .nodes
            .iter()
            .any(|node| node.title == "Example & Docs" && node.node_type == "bookmark")
    );
    assert!(!applied.nodes.iter().any(|node| node.title == "Skip Me"));

    let exported = service
        .html_export(
            user_id,
            library_id,
            &HtmlExportRequest {
                root_node_id: root_id,
                mode: BookmarkTransferMode::MergeExport,
                exclude_node_ids: Vec::new(),
                exclude_paths: Vec::new(),
                exclude_titles: Vec::new(),
            },
        )
        .await
        .expect("html export succeeds");
    assert!(
        exported
            .html
            .contains("<!DOCTYPE NETSCAPE-Bookmark-file-1>")
    );
    assert!(exported.html.contains("Example &amp; Docs"));
    assert!(exported.html.contains("https://example.com?a=1&amp;b=2"));
    assert_eq!(exported.summary.folders_exported, 2);
    assert_eq!(exported.summary.bookmarks_exported, 1);
}

#[tokio::test]
async fn bookmark_html_overwrite_import_deletes_unkept_nodes_and_rejects_invalid_previews() {
    let (_postgres, database, service) = bookmark_service().await;
    let user_id = Uuid::now_v7();
    let other_user_id = Uuid::now_v7();
    insert_user(&database, user_id).await;
    insert_user(&database, other_user_id).await;

    let created = service
        .create_library(
            user_id,
            &CreateLibraryRequest {
                name: "Default".to_owned(),
                kind: LibraryKind::Normal,
            },
        )
        .await
        .expect("library creates");
    let library_id = parse_uuid(&created.library.id);
    let root_id = parse_uuid(&created.nodes[0].id);
    let toolbar = service
        .create_node(
            user_id,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Folder,
                parent_id: Some(root_id),
                title: "Toolbar".to_owned(),
                url: None,
                sort_key: Some("a".to_owned()),
            },
        )
        .await
        .expect("toolbar creates");
    let toolbar_id = parse_uuid(&toolbar.id);
    let old_child = service
        .create_node(
            user_id,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Bookmark,
                parent_id: Some(toolbar_id),
                title: "Old child".to_owned(),
                url: Some("https://old.example".to_owned()),
                sort_key: Some("b".to_owned()),
            },
        )
        .await
        .expect("old child creates");
    let root_bookmark = service
        .create_node(
            user_id,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Bookmark,
                parent_id: Some(root_id),
                title: "Remove me".to_owned(),
                url: Some("https://remove.example".to_owned()),
                sort_key: Some("c".to_owned()),
            },
        )
        .await
        .expect("root bookmark creates");
    let clock_before_preview = service
        .tree(user_id, library_id)
        .await
        .expect("tree loads")
        .library
        .current_revision_clock;

    let html = r#"<DL><p>
  <DT><H3>Toolbar</H3>
  <DL><p><DT><A HREF="https://new.example">New child</A></DL><p>
</DL><p>"#;
    let preview = service
        .html_import_preview(
            user_id,
            library_id,
            &HtmlImportPreviewRequest {
                target_parent_id: root_id,
                mode: BookmarkTransferMode::OverwriteImport,
                html: html.to_owned(),
                filename: None,
                exclude_node_ids: Vec::new(),
                exclude_paths: Vec::new(),
                exclude_titles: Vec::new(),
            },
        )
        .await
        .expect("overwrite import previews");
    assert_eq!(
        service
            .tree(user_id, library_id)
            .await
            .expect("preview does not mutate")
            .library
            .current_revision_clock,
        clock_before_preview
    );

    let applied = service
        .html_import_apply(
            user_id,
            library_id,
            &HtmlImportApplyRequest {
                preview_id: parse_uuid(&preview.preview_id),
                confirm: true,
            },
        )
        .await
        .expect("overwrite import applies");
    assert!(applied.summary.nodes_deleted >= 2);
    assert!(
        applied
            .nodes
            .iter()
            .any(|node| node.title == "New child" && !node.is_deleted)
    );
    assert!(
        applied
            .nodes
            .iter()
            .find(|node| node.id == old_child.id)
            .expect("old child tombstone remains")
            .is_deleted
    );
    assert!(
        applied
            .nodes
            .iter()
            .find(|node| node.id == root_bookmark.id)
            .expect("root bookmark tombstone remains")
            .is_deleted
    );
    assert!(applied.library.current_revision_clock > clock_before_preview);

    let stale_preview = service
        .html_import_preview(
            user_id,
            library_id,
            &HtmlImportPreviewRequest {
                target_parent_id: root_id,
                mode: BookmarkTransferMode::MergeImport,
                html: r#"<DL><p><DT><A HREF="https://stale.example">Stale</A></DL><p>"#.to_owned(),
                filename: None,
                exclude_node_ids: Vec::new(),
                exclude_paths: Vec::new(),
                exclude_titles: Vec::new(),
            },
        )
        .await
        .expect("stale preview creates");
    service
        .create_node(
            user_id,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Bookmark,
                parent_id: Some(root_id),
                title: "Concurrent".to_owned(),
                url: Some("https://concurrent.example".to_owned()),
                sort_key: None,
            },
        )
        .await
        .expect("concurrent mutation creates");
    assert!(matches!(
        service
            .html_import_apply(
                user_id,
                library_id,
                &HtmlImportApplyRequest {
                    preview_id: parse_uuid(&stale_preview.preview_id),
                    confirm: true,
                },
            )
            .await,
        Err(BookmarkError::HtmlImportPreviewStale)
    ));

    let second_library = service
        .create_library(
            user_id,
            &CreateLibraryRequest {
                name: "Second".to_owned(),
                kind: LibraryKind::Normal,
            },
        )
        .await
        .expect("second library creates");
    assert!(matches!(
        service
            .html_import_apply(
                user_id,
                parse_uuid(&second_library.library.id),
                &HtmlImportApplyRequest {
                    preview_id: parse_uuid(&stale_preview.preview_id),
                    confirm: true,
                },
            )
            .await,
        Err(BookmarkError::HtmlImportPreviewNotFound)
    ));
    assert!(matches!(
        service
            .html_import_apply(
                other_user_id,
                library_id,
                &HtmlImportApplyRequest {
                    preview_id: parse_uuid(&stale_preview.preview_id),
                    confirm: true,
                },
            )
            .await,
        Err(BookmarkError::HtmlImportPreviewNotFound)
    ));

    let expired_preview = service
        .html_import_preview(
            user_id,
            library_id,
            &HtmlImportPreviewRequest {
                target_parent_id: root_id,
                mode: BookmarkTransferMode::MergeImport,
                html: r#"<DL><p><DT><A HREF="https://expired.example">Expired</A></DL><p>"#
                    .to_owned(),
                filename: None,
                exclude_node_ids: Vec::new(),
                exclude_paths: Vec::new(),
                exclude_titles: Vec::new(),
            },
        )
        .await
        .expect("expired preview creates");
    expire_html_import_preview(&database, user_id, parse_uuid(&expired_preview.preview_id)).await;
    assert!(matches!(
        service
            .html_import_apply(
                user_id,
                library_id,
                &HtmlImportApplyRequest {
                    preview_id: parse_uuid(&expired_preview.preview_id),
                    confirm: true,
                },
            )
            .await,
        Err(BookmarkError::HtmlImportPreviewExpired)
    ));
}

#[tokio::test]
async fn bookmark_html_export_excludes_titles_paths_node_ids_and_round_trips_subtree() {
    let (_postgres, database, service) = bookmark_service().await;
    let user_id = Uuid::now_v7();
    insert_user(&database, user_id).await;

    let created = service
        .create_library(
            user_id,
            &CreateLibraryRequest {
                name: "Default".to_owned(),
                kind: LibraryKind::Normal,
            },
        )
        .await
        .expect("library creates");
    let library_id = parse_uuid(&created.library.id);
    let root_id = parse_uuid(&created.nodes[0].id);
    let archive = service
        .create_node(
            user_id,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Folder,
                parent_id: Some(root_id),
                title: "Archive".to_owned(),
                url: None,
                sort_key: Some("a".to_owned()),
            },
        )
        .await
        .expect("archive creates");
    service
        .create_node(
            user_id,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Bookmark,
                parent_id: Some(parse_uuid(&archive.id)),
                title: "Archived".to_owned(),
                url: Some("https://archive.example".to_owned()),
                sort_key: Some("a".to_owned()),
            },
        )
        .await
        .expect("archived bookmark creates");
    let work = service
        .create_node(
            user_id,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Folder,
                parent_id: Some(root_id),
                title: "Work".to_owned(),
                url: None,
                sort_key: Some("b".to_owned()),
            },
        )
        .await
        .expect("work creates");
    let work_id = parse_uuid(&work.id);
    service
        .create_node(
            user_id,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Bookmark,
                parent_id: Some(work_id),
                title: "Keep".to_owned(),
                url: Some("https://keep.example".to_owned()),
                sort_key: Some("a".to_owned()),
            },
        )
        .await
        .expect("keep creates");
    service
        .create_node(
            user_id,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Bookmark,
                parent_id: Some(work_id),
                title: "Drop Title".to_owned(),
                url: Some("https://drop-title.example".to_owned()),
                sort_key: Some("b".to_owned()),
            },
        )
        .await
        .expect("drop title creates");
    let excluded_by_id = service
        .create_node(
            user_id,
            library_id,
            &CreateNodeRequest {
                node_type: NodeType::Bookmark,
                parent_id: Some(root_id),
                title: "Drop ID".to_owned(),
                url: Some("https://drop-id.example".to_owned()),
                sort_key: Some("c".to_owned()),
            },
        )
        .await
        .expect("drop id creates");

    let exported = service
        .html_export(
            user_id,
            library_id,
            &HtmlExportRequest {
                root_node_id: root_id,
                mode: BookmarkTransferMode::MergeExport,
                exclude_node_ids: vec![parse_uuid(&excluded_by_id.id)],
                exclude_paths: vec!["archive".to_owned()],
                exclude_titles: vec!["drop title".to_owned()],
            },
        )
        .await
        .expect("html export succeeds");
    assert!(exported.html.contains("Keep"));
    assert!(!exported.html.contains("Archived"));
    assert!(!exported.html.contains("Drop Title"));
    assert!(!exported.html.contains("Drop ID"));

    let subtree = service
        .html_export(
            user_id,
            library_id,
            &HtmlExportRequest {
                root_node_id: work_id,
                mode: BookmarkTransferMode::MergeExport,
                exclude_node_ids: Vec::new(),
                exclude_paths: Vec::new(),
                exclude_titles: vec!["drop title".to_owned()],
            },
        )
        .await
        .expect("subtree export succeeds");
    let parsed = parse_netscape_bookmarks(&subtree.html).expect("export parses");
    assert_eq!(parsed.len(), 1);
    assert_eq!(parsed[0].title, "Keep");
    assert_eq!(parsed[0].url.as_deref(), Some("https://keep.example"));
}

async fn bookmark_service() -> (StartedPostgres, DatabaseService, BookmarkService) {
    let postgres = start_amagi_postgres().await;
    let config: DatabaseConfig = serde_json::from_value(json!({
        "url": postgres.database_url(),
        "auto_migrate": true,
    }))
    .expect("database config parses");
    let database = DatabaseService::initialize(&config).await;
    let service = BookmarkService::new(database.clone());
    (postgres, database, service)
}

async fn insert_user(database: &DatabaseService, user_id: Uuid) {
    let txn = database
        .runtime()
        .expect("database runtime is available")
        .connection()
        .begin()
        .await
        .expect("user transaction starts");
    set_current_user_id(&txn, CurrentUserId::new(user_id))
        .await
        .expect("current user id sets");
    users::ActiveModel {
        id: Set(user_id),
        status: Set("active".to_owned()),
        ..Default::default()
    }
    .insert(&txn)
    .await
    .expect("user inserts");
    txn.commit().await.expect("user transaction commits");
}

async fn expire_html_import_preview(database: &DatabaseService, user_id: Uuid, preview_id: Uuid) {
    let txn = database
        .runtime()
        .expect("database runtime is available")
        .connection()
        .begin()
        .await
        .expect("preview transaction starts");
    set_current_user_id(&txn, CurrentUserId::new(user_id))
        .await
        .expect("current user id sets");
    html_import_previews::ActiveModel {
        id: Set(preview_id),
        expires_at: Set((Utc::now() - ChronoDuration::minutes(1)).fixed_offset()),
        ..Default::default()
    }
    .update(&txn)
    .await
    .expect("preview expires");
    txn.commit().await.expect("preview transaction commits");
}

fn parse_uuid(value: &str) -> Uuid {
    Uuid::parse_str(value).expect("view id is a uuid")
}
