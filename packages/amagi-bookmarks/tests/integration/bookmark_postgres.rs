use std::time::Duration;

use amagi_bookmarks::{
    BatchCreateNodesRequest, BookmarkError, BookmarkSearchQuery, BookmarkService,
    CreateLibraryRequest, CreateNodeRequest, CreateNodeWithMetaRequest, DeleteNodeRequest,
    LibraryKind, LookupNodesByUrlQuery, MoveNodeRequest, NodeType, ReadingState,
    RestoreNodeRequest, UpdateNodeMetaRequest, UpdateNodeRequest,
};
use amagi_config::DatabaseConfig;
use amagi_db::{
    CurrentUserId, DatabaseService,
    entities::{audit_events, bookmark_meta, bookmark_nodes, libraries, users},
    set_current_user_id,
};
use amagi_test_utils::postgres::{StartedPostgres, start_amagi_postgres, start_amagi_rls_postgres};
use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter, Set, TransactionTrait};
use serde_json::json;
use uuid::Uuid;

#[derive(Debug)]
struct PausedEnrichment {
    started: std::sync::Arc<tokio::sync::Notify>,
    resume: std::sync::Arc<tokio::sync::Notify>,
}

impl amagi_bookmarks::enrichment::EnrichmentFetcher for PausedEnrichment {
    fn fetch(
        &self,
        url: amagi_bookmarks::enrichment::Url,
        _kind: amagi_bookmarks::enrichment::FetchKind,
    ) -> amagi_bookmarks::enrichment::EnrichmentFetchFuture<'_> {
        use amagi_bookmarks::enrichment::EnrichmentResource;

        Box::pin(async move {
            self.started.notify_one();
            self.resume.notified().await;
            Ok(EnrichmentResource {
                final_url: url,
                content_type: "text/html".into(),
                bytes: b"<title>Old address</title>".to_vec(),
            })
        })
    }
}

#[tokio::test]
async fn enrichment_does_not_commit_metadata_for_a_concurrently_replaced_url() {
    use amagi_bookmarks::{EnrichNodeRequest, EnrichmentError};

    let (_postgres, database, service) = bookmark_rls_service().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let tree = service
        .create_library(
            owner,
            &CreateLibraryRequest {
                kind: LibraryKind::Normal,
                name: "Enrichment".into(),
            },
        )
        .await
        .unwrap();
    let library_id = parse_uuid(&tree.library.id);
    let node = create_test_node(
        &service,
        owner,
        library_id,
        parse_uuid(&tree.nodes[0].id),
        NodeType::Bookmark,
        "Bookmark",
        Some("https://example.test/original"),
    )
    .await;
    let node_id = parse_uuid(&node.id);
    let started = std::sync::Arc::new(tokio::sync::Notify::new());
    let resume = std::sync::Arc::new(tokio::sync::Notify::new());
    let paused_service = service.clone().with_enrichment_fetcher(PausedEnrichment {
        started: started.clone(),
        resume: resume.clone(),
    });
    let enrichment = tokio::spawn(async move {
        paused_service
            .enrich_node(
                owner,
                node_id,
                &EnrichNodeRequest {
                    fetch_favicon: false,
                    ..Default::default()
                },
            )
            .await
    });
    tokio::time::timeout(Duration::from_secs(5), started.notified())
        .await
        .unwrap();
    let updated = tokio::time::timeout(
        Duration::from_secs(5),
        service.update_node(
            owner,
            node_id,
            &UpdateNodeRequest {
                url: Some("https://example.test/replacement".into()),
                ..Default::default()
            },
        ),
    )
    .await
    .unwrap()
    .unwrap();
    resume.notify_one();
    assert!(matches!(
        enrichment.await.unwrap(),
        Err(EnrichmentError::Stale)
    ));
    assert_eq!(service.node(owner, node_id).await.unwrap().node, updated);
    assert_eq!(updated.meta.page_title, None);
    assert_eq!(
        service
            .revisions(owner, library_id, 0, 10)
            .await
            .unwrap()
            .to_clock,
        3
    );
}

#[tokio::test]
async fn url_lookup_and_inline_metadata_use_live_owner_scoped_paths() {
    let (_postgres, database, service) = bookmark_rls_service().await;
    let owner = Uuid::now_v7();
    let other = Uuid::now_v7();
    let library_request = CreateLibraryRequest {
        kind: LibraryKind::Normal,
        name: "Daily".into(),
    };
    insert_user(&database, owner).await;
    insert_user(&database, other).await;
    let tree = service
        .create_library(owner, &library_request)
        .await
        .unwrap();
    let other_tree = service
        .create_library(other, &library_request)
        .await
        .unwrap();
    let library = parse_uuid(&tree.library.id);
    let root = parse_uuid(&tree.nodes[0].id);
    let folder = create_test_node(
        &service,
        owner,
        library,
        root,
        NodeType::Folder,
        "Work",
        None,
    )
    .await;
    let folder_id = parse_uuid(&folder.id);
    let url = "https://example.test/Path?Q=1#top";
    create_test_node(
        &service,
        other,
        parse_uuid(&other_tree.library.id),
        parse_uuid(&other_tree.nodes[0].id),
        NodeType::Bookmark,
        "Foreign",
        Some(url),
    )
    .await;

    let mut request: CreateNodeWithMetaRequest = serde_json::from_value(json!({
        "nodeType": "bookmark", "parentId": folder_id, "title": " New ",
        "url": " HTTPS://EXAMPLE.TEST:443/Path?Q=1#top ",
        "meta": { "description": " Notes ", "tags": [" Rust ", "RUST", " Systems "],
                  "starred": true, "readingState": " unread " }
    }))
    .unwrap();
    let created = service
        .create_node_with_meta(owner, library, &request)
        .await
        .unwrap();
    assert_eq!(created.meta.description.as_deref(), Some("Notes"));
    assert_eq!(created.meta.tags, ["rust", "systems"]);
    assert!(created.meta.starred);
    assert_eq!(created.meta.reading_state, Some(ReadingState::Unread));
    assert_eq!(
        service
            .node(owner, parse_uuid(&created.id))
            .await
            .unwrap()
            .node,
        created
    );
    let plain = create_test_node(
        &service,
        owner,
        library,
        root,
        NodeType::Bookmark,
        "Plain",
        Some(url),
    )
    .await;
    let query = LookupNodesByUrlQuery {
        url: Some(" HTTPS://EXAMPLE.TEST:443/Path?Q=1#top ".into()),
        library_id: None,
        include_vault: None,
    };
    let result = service.lookup_by_url(owner, &query).await.unwrap();
    assert_eq!(result.normalized_url, url);
    assert_eq!(result.matches.len(), 2);
    assert_eq!(result.matches[0].node, plain);
    assert_eq!(result.matches[0].path, ["Daily"]);
    assert_eq!(result.matches[1].node, created);
    assert_eq!(result.matches[1].library_name, "Daily");
    assert_eq!(result.matches[1].path, ["Daily", "Work"]);
    let foreign_filter = LookupNodesByUrlQuery {
        library_id: Some(other_tree.library.id),
        ..query.clone()
    };
    assert!(
        service
            .lookup_by_url(owner, &foreign_filter)
            .await
            .unwrap()
            .matches
            .is_empty()
    );

    request.meta.as_mut().unwrap().reading_state = Some("unknown".into());
    assert!(matches!(
        service
            .create_node_with_meta(owner, library, &request)
            .await,
        Err(BookmarkError::InvalidReadingState)
    ));
    request.node.node_type = NodeType::Separator;
    request.node.url = None;
    assert!(matches!(
        service
            .create_node_with_meta(owner, library, &request)
            .await,
        Err(BookmarkError::InvalidNodeType)
    ));
    let feed = service.revisions(owner, library, 0, 100).await.unwrap();
    assert_eq!(feed.to_clock, 4);
    assert_eq!(feed.revisions[2].op_type, "node.create");
    assert_eq!(feed.revisions[2].node_id, created.id);

    service
        .delete_node(owner, folder_id, &DeleteNodeRequest { recursive: true })
        .await
        .unwrap();
    service
        .delete_node(owner, parse_uuid(&plain.id), &DeleteNodeRequest::default())
        .await
        .unwrap();
    let legacy_child = parse_uuid(&created.id);
    assert!(matches!(
        service
            .restore_node(owner, legacy_child, &RestoreNodeRequest::default())
            .await,
        Err(BookmarkError::InvalidParent)
    ));
    seed_live_child_of_deleted_folder(&service, owner, legacy_child).await;
    assert!(
        service
            .lookup_by_url(owner, &query)
            .await
            .unwrap()
            .matches
            .is_empty()
    );
}

async fn seed_live_child_of_deleted_folder(service: &BookmarkService, owner: Uuid, child: Uuid) {
    // Older restores could leave live nodes beneath deleted folders.
    let txn = service.begin_owner_txn(owner).await.unwrap();
    bookmark_nodes::ActiveModel {
        id: Set(child),
        is_deleted: Set(false),
        ..Default::default()
    }
    .update(&txn)
    .await
    .unwrap();
    txn.commit().await.unwrap();
}

#[tokio::test]
async fn batch_capture_is_atomic_and_deduplicates_within_the_target_folder() {
    let (_postgres, database, service) = bookmark_rls_service().await;
    let owner = Uuid::now_v7();
    insert_user(&database, owner).await;
    let tree = service
        .create_library(
            owner,
            &CreateLibraryRequest {
                kind: LibraryKind::Normal,
                name: "Daily".into(),
            },
        )
        .await
        .unwrap();
    let library = parse_uuid(&tree.library.id);
    let root = parse_uuid(&tree.nodes[0].id);
    let existing = create_test_node(
        &service,
        owner,
        library,
        root,
        NodeType::Bookmark,
        "Existing",
        Some("https://example.test/capture"),
    )
    .await;
    let mut request: BatchCreateNodesRequest = serde_json::from_value(json!({
        "parentId": root, "folderTitle": " Capture session ", "skipDuplicateUrls": true, "items": [
            {"title": "Private capture content", "url": "HTTPS://EXAMPLE.TEST:443/capture", "meta": {"tags": [" Session "]}},
            {"title": "Duplicate title", "url": "https://example.test/capture"},
            {"title": "Second title", "url": "https://example.test/other"}
        ]
    })).unwrap();
    let response = service
        .batch_create_nodes(owner, library, &request)
        .await
        .unwrap();
    let folder = response.folder.unwrap();
    assert_eq!(folder.title, "Capture session");
    assert_eq!(folder.parent_id, Some(root.to_string()));
    assert_eq!(response.created.len(), 2);
    assert_eq!(response.skipped_duplicates, 1);
    assert!(
        response
            .created
            .iter()
            .all(|item| item.parent_id.as_deref() == Some(&folder.id))
    );
    assert_eq!(response.created[0].meta.tags, ["session"]);
    let feed = service.revisions(owner, library, 2, 100).await.unwrap();
    assert_eq!(feed.to_clock, 5);
    assert_eq!(feed.revisions.len(), 3);
    assert_eq!(feed.revisions[1].node_id, response.created[0].id);
    let saved = service
        .node(owner, parse_uuid(&response.created[0].id))
        .await
        .unwrap();
    assert_eq!(saved.node.meta, response.created[0].meta);

    request.folder_title = Some(" ".into());
    let response = service
        .batch_create_nodes(owner, library, &request)
        .await
        .unwrap();
    assert!(response.folder.is_none());
    assert_eq!(response.created.len(), 1);
    assert_eq!(response.created[0].title, "Second title");
    assert_eq!(response.skipped_duplicates, 2);
    service
        .delete_node(
            owner,
            parse_uuid(&existing.id),
            &DeleteNodeRequest::default(),
        )
        .await
        .unwrap();
    let response = service
        .batch_create_nodes(owner, library, &request)
        .await
        .unwrap();
    assert_eq!(response.created.len(), 1);
    assert_eq!(response.skipped_duplicates, 2);

    let txn = service.begin_owner_txn(owner).await.unwrap();
    let events = audit_events::Entity::find()
        .filter(audit_events::Column::EventType.eq("bookmark.batch.create"))
        .all(&txn)
        .await
        .unwrap();
    assert_eq!(events.len(), 3);
    assert!(events.iter().any(|event| event.payload_json
        == json!({
            "folderId": folder.id, "createdCount": 2, "skippedDuplicates": 1,
        })));
    txn.rollback().await.unwrap();

    let before_failed_batch = service.tree(owner, library).await.unwrap();
    request.folder_title = Some("Must roll back".into());
    request.items[1].url = "https://example.test/new".into();
    request.items[1].meta = Some(UpdateNodeMetaRequest {
        description: Some("x".repeat(4001)),
        ..Default::default()
    });
    assert!(matches!(
        service.batch_create_nodes(owner, library, &request).await,
        Err(BookmarkError::InvalidRequest)
    ));
    assert_eq!(
        service.tree(owner, library).await.unwrap(),
        before_failed_batch
    );

    request.items = vec![request.items[0].clone(); 201];
    assert!(matches!(
        service.batch_create_nodes(owner, library, &request).await,
        Err(BookmarkError::InvalidRequest)
    ));
    request.items.truncate(200);
    request.skip_duplicate_urls = false;
    let accepted = service
        .batch_create_nodes(owner, library, &request)
        .await
        .unwrap();
    assert_eq!(accepted.created.len(), 200);
    assert_eq!(accepted.skipped_duplicates, 0);
    request.items.clear();
    assert!(matches!(
        service.batch_create_nodes(owner, library, &request).await,
        Err(BookmarkError::InvalidRequest)
    ));
    request.items = serde_json::from_value(json!([{"title":"Invalid","url":"not a URL"}])).unwrap();
    assert!(matches!(
        service.batch_create_nodes(owner, library, &request).await,
        Err(BookmarkError::InvalidUrl)
    ));
    request.items[0].url = "https://example.test/valid".into();
    request.parent_id = parse_uuid(&existing.id);
    assert!(matches!(
        service.batch_create_nodes(owner, library, &request).await,
        Err(BookmarkError::InvalidParent)
    ));

    request.parent_id = root;
    request.folder_title = None;
    request.skip_duplicate_urls = true;
    let (a, b) = tokio::join!(
        service.batch_create_nodes(owner, library, &request),
        service.batch_create_nodes(owner, library, &request),
    );
    let (a, b) = (a.unwrap(), b.unwrap());
    assert_eq!(a.created.len() + b.created.len(), 1);
    assert_eq!(a.skipped_duplicates + b.skipped_duplicates, 1);
}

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
    assert_eq!(created.library.kind, amagi_bookmarks::LibraryKind::Normal);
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
                url: Some("  HTTPS://Example.COM:443/path?q=1  ".to_owned()),
                sort_key: None,
            },
        )
        .await
        .expect("bookmark creates");
    assert_eq!(
        bookmark.url.as_deref(),
        Some("HTTPS://Example.COM:443/path?q=1")
    );
    assert_eq!(
        bookmark.url_normalized.as_deref(),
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
                url: Some(" HTTP://EXAMPLE.COM:80/Updated?Q=Value#Top ".to_owned()),
                sort_key: Some("updated-sort".to_owned()),
            },
        )
        .await
        .expect("bookmark updates");
    assert_eq!(updated.title, "Example Updated");
    assert_eq!(updated.sort_key, "updated-sort");
    assert_eq!(
        updated.url.as_deref(),
        Some("HTTP://EXAMPLE.COM:80/Updated?Q=Value#Top")
    );
    assert_eq!(
        updated.url_normalized.as_deref(),
        Some("http://example.com/Updated?Q=Value#Top")
    );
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
        Err(BookmarkError::VaultNotSupported)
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
async fn bookmark_metadata_upserts_and_projects_views_under_rls() {
    let (_postgres, database, service) = bookmark_rls_service().await;
    let owner = Uuid::now_v7();
    let other = Uuid::now_v7();
    insert_user(&database, owner).await;
    insert_user(&database, other).await;
    let tree = service
        .create_library(
            owner,
            &CreateLibraryRequest {
                name: "Metadata".to_owned(),
                kind: LibraryKind::Normal,
            },
        )
        .await
        .unwrap();
    let library = parse_uuid(&tree.library.id);
    let root = parse_uuid(&tree.nodes[0].id);
    let bookmark = create_test_node(
        &service,
        owner,
        library,
        root,
        NodeType::Bookmark,
        "Example",
        Some("https://example.com"),
    )
    .await;
    let node = parse_uuid(&bookmark.id);
    let separator = create_test_node(
        &service,
        owner,
        library,
        root,
        NodeType::Separator,
        "",
        None,
    )
    .await;
    let txn = service.begin_owner_txn(owner).await.unwrap();
    bookmark_meta::Entity::delete_by_id(node)
        .exec(&txn)
        .await
        .unwrap();
    txn.commit().await.unwrap();
    assert_eq!(
        service.node(owner, node).await.unwrap().node.meta,
        Default::default()
    );

    let request = UpdateNodeMetaRequest {
        description: Some("  Research notes  ".to_owned()),
        tags: Some(vec![
            " Rust ".to_owned(),
            "研究".to_owned(),
            "RUST".to_owned(),
            " ".to_owned(),
        ]),
        starred: Some(true),
        reading_state: Some(" reading ".to_owned()),
    };
    for (user, node, code) in [
        (other, node, "node_not_found"),
        (owner, Uuid::now_v7(), "node_not_found"),
        (owner, root, "root_node_immutable"),
        (owner, parse_uuid(&separator.id), "invalid_node_type"),
    ] {
        assert_eq!(
            service
                .update_node_meta(user, node, &request)
                .await
                .unwrap_err()
                .code(),
            code
        );
    }

    let saved = service
        .update_node_meta(owner, node, &request)
        .await
        .unwrap();
    assert_eq!(saved.meta.description.as_deref(), Some("Research notes"));
    assert_eq!(saved.meta.tags, ["rust", "研究"]);
    assert!(saved.meta.starred);
    assert_eq!(saved.meta.reading_state, Some(ReadingState::Reading));
    assert!(saved.updated_at > bookmark.updated_at);

    let clear_request = UpdateNodeMetaRequest {
        description: Some(" ".to_owned()),
        reading_state: Some(" ".to_owned()),
        ..Default::default()
    };
    let unstar_request = UpdateNodeMetaRequest {
        starred: Some(false),
        ..Default::default()
    };
    let (clear, unstar) = tokio::join!(
        service.update_node_meta(owner, node, &clear_request),
        service.update_node_meta(owner, node, &unstar_request),
    );
    clear.unwrap();
    unstar.unwrap();
    let detail = service.node(owner, node).await.unwrap();
    assert_eq!(detail.node.meta.description, None);
    assert_eq!(detail.node.meta.reading_state, None);
    assert!(!detail.node.meta.starred);
    assert_eq!(detail.node.meta.tags, ["rust", "研究"]);
    assert_eq!(detail.library.current_revision_clock, 6);
    assert_eq!(
        service
            .tree(owner, library)
            .await
            .unwrap()
            .nodes
            .into_iter()
            .find(|view| view.id == saved.id)
            .unwrap()
            .meta,
        detail.node.meta
    );

    let revisions = service.revisions(owner, library, 3, 100).await.unwrap();
    assert_eq!(revisions.revisions.len(), 3);
    for (index, revision) in revisions.revisions.iter().enumerate() {
        assert_eq!(revision.op_type, "node.meta.update");
        assert_eq!(revision.logical_clock, 4 + index as i64);
        assert_eq!(revision.payload["meta"]["tags"], json!(["rust", "研究"]));
    }
    let txn = service.begin_owner_txn(owner).await.unwrap();
    let events = audit_events::Entity::find().all(&txn).await.unwrap();
    assert_eq!(events.len(), 3);
    for event in events {
        assert_eq!(event.event_type, "bookmark.meta.update");
        assert_eq!(event.payload_json, json!({ "nodeId": node }));
    }
    txn.rollback().await.unwrap();

    let deleted = service
        .delete_node(owner, node, &DeleteNodeRequest::default())
        .await
        .unwrap();
    assert_eq!(deleted.meta, detail.node.meta);
    assert_eq!(
        service
            .update_node_meta(owner, node, &request)
            .await
            .unwrap_err()
            .code(),
        "node_not_found"
    );
    assert_eq!(
        service
            .restore_node(owner, node, &RestoreNodeRequest::default())
            .await
            .unwrap()
            .meta,
        detail.node.meta
    );
}

#[tokio::test]
async fn search_matches_fields_ranks_and_paginates_visible_nodes() {
    let (_postgres, database, service) = bookmark_rls_service().await;
    let owner = Uuid::now_v7();
    let other = Uuid::now_v7();
    insert_user(&database, owner).await;
    insert_user(&database, other).await;
    let library = service
        .create_library(
            owner,
            &CreateLibraryRequest {
                name: "Daily library".to_owned(),
                kind: LibraryKind::Normal,
            },
        )
        .await
        .unwrap();
    let library_id = parse_uuid(&library.library.id);
    let root = parse_uuid(&library.nodes[0].id);
    let create = |parent: Uuid, title: &str, kind, url: Option<&str>| {
        let title = title.to_owned();
        let url = url.map(str::to_owned);
        let service = &service;
        async move {
            create_test_node(
                service,
                owner,
                library_id,
                parent,
                kind,
                &title,
                url.as_deref(),
            )
            .await
        }
    };
    let folder = create(root, "开发 Development", NodeType::Folder, None).await;
    let headline = create(
        parse_uuid(&folder.id),
        "Rust 日本語資料",
        NodeType::Bookmark,
        Some("https://example.com"),
    )
    .await;
    let tag_match = create(
        root,
        "Tagged",
        NodeType::Bookmark,
        Some("https://example.com"),
    )
    .await;
    let note_match = create(
        root,
        "Notes",
        NodeType::Bookmark,
        Some("https://example.com"),
    )
    .await;
    let url_match = create(
        root,
        "Link",
        NodeType::Bookmark,
        Some("https://example.com/rust"),
    )
    .await;
    let rust_folder = create(root, "Rust tooling", NodeType::Folder, None).await;
    let path_match = create(
        parse_uuid(&rust_folder.id),
        "Path",
        NodeType::Bookmark,
        Some("https://example.com"),
    )
    .await;
    create(root, "Rust separator", NodeType::Separator, None).await;

    service
        .update_node_meta(
            owner,
            parse_uuid(&headline.id),
            &UpdateNodeMetaRequest {
                tags: Some(vec![" Rust ".to_owned(), "READ".to_owned()]),
                starred: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    service
        .update_node_meta(
            owner,
            parse_uuid(&tag_match.id),
            &UpdateNodeMetaRequest {
                tags: Some(vec!["Rust".to_owned()]),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let txn = service.begin_owner_txn(owner).await.unwrap();
    bookmark_meta::ActiveModel {
        node_id: Set(parse_uuid(&note_match.id)),
        page_title: Set(Some("Learning Rust".to_owned())),
        ..Default::default()
    }
    .update(&txn)
    .await
    .unwrap();
    bookmark_meta::Entity::delete_by_id(parse_uuid(&url_match.id))
        .exec(&txn)
        .await
        .unwrap();
    txn.commit().await.unwrap();

    let deleted = create(root, "Discarded", NodeType::Folder, None).await;
    let deleted_id = parse_uuid(&deleted.id);
    let hidden = create(
        deleted_id,
        "Rust hidden",
        NodeType::Bookmark,
        Some("https://example.com"),
    )
    .await;
    service
        .delete_node(owner, deleted_id, &DeleteNodeRequest { recursive: true })
        .await
        .unwrap();
    let legacy_child = parse_uuid(&hidden.id);
    assert!(matches!(
        service
            .restore_node(owner, legacy_child, &RestoreNodeRequest::default())
            .await,
        Err(BookmarkError::InvalidParent)
    ));
    seed_live_child_of_deleted_folder(&service, owner, legacy_child).await;

    for (user, name) in [(owner, "Vault"), (other, "Other")] {
        let fixture = service
            .create_library(
                user,
                &CreateLibraryRequest {
                    name: name.to_owned(),
                    kind: LibraryKind::Normal,
                },
            )
            .await
            .unwrap();
        let id = parse_uuid(&fixture.library.id);
        create_test_node(
            &service,
            user,
            id,
            parse_uuid(&fixture.nodes[0].id),
            NodeType::Bookmark,
            "Rust hidden",
            Some("https://example.com"),
        )
        .await;
        if user == owner {
            let txn = service.begin_owner_txn(owner).await.unwrap();
            libraries::ActiveModel {
                id: Set(id),
                kind: Set("vault".to_owned()),
                ..Default::default()
            }
            .update(&txn)
            .await
            .unwrap();
            txn.commit().await.unwrap();
        }
    }

    let first = service
        .search(
            owner,
            &BookmarkSearchQuery {
                q: Some("RUST".to_owned()),
                limit: Some(2),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(first.total_count, 6);
    assert_eq!(first.next_cursor.as_deref(), Some("2"));
    assert!(
        first
            .items
            .iter()
            .any(|item| item.node.id == rust_folder.id)
    );
    assert!(first.items.iter().any(|item| item.node.id == headline.id));
    let second = service
        .search(
            owner,
            &BookmarkSearchQuery {
                q: Some("rust".to_owned()),
                cursor: first.next_cursor,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(second.total_count, 6);
    assert!(second.next_cursor.is_none());
    assert_eq!(
        second
            .items
            .iter()
            .map(|item| item.node.id.as_str())
            .collect::<Vec<_>>(),
        [
            tag_match.id.as_str(),
            path_match.id.as_str(),
            note_match.id.as_str(),
            url_match.id.as_str()
        ]
    );
    assert_eq!(second.items.last().unwrap().node.meta, Default::default());

    let fts_only = service
        .search(
            owner,
            &BookmarkSearchQuery {
                q: Some("Learning,Rust".to_owned()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(fts_only.total_count, 1);
    assert_eq!(fts_only.items[0].node.id, note_match.id);

    let missing_term = service
        .search(
            owner,
            &BookmarkSearchQuery {
                q: Some("日本語 absent".to_owned()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(missing_term.total_count, 0);

    let mixed = service
        .search(
            owner,
            &BookmarkSearchQuery {
                q: Some("  本語  发　RuSt ".to_owned()),
                library_id: Some(library.library.id),
                tags: Some(" RUST, read, ,rust ".to_owned()),
                starred: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(mixed.total_count, 1);
    assert_eq!(mixed.items[0].node.id, headline.id);
    assert_eq!(mixed.items[0].library_name, "Daily library");
    assert_eq!(mixed.items[0].path, ["Daily library", "开发 Development"]);
    assert!(
        !service
            .search(
                owner,
                &BookmarkSearchQuery {
                    starred: Some(false),
                    ..Default::default()
                }
            )
            .await
            .unwrap()
            .items
            .iter()
            .any(|item| item.node.id == headline.id)
    );
    assert_eq!(
        service
            .search(
                owner,
                &BookmarkSearchQuery {
                    q: Some("rust".to_owned()),
                    cursor: Some("100".to_owned()),
                    ..Default::default()
                }
            )
            .await
            .unwrap()
            .total_count,
        6
    );
    assert_eq!(
        service
            .search(owner, &BookmarkSearchQuery::default())
            .await
            .unwrap(),
        Default::default()
    );
    for (query, code) in [
        (
            BookmarkSearchQuery {
                cursor: Some("-1".to_owned()),
                ..Default::default()
            },
            "invalid_search_cursor",
        ),
        (
            BookmarkSearchQuery {
                library_id: Some("invalid".to_owned()),
                ..Default::default()
            },
            "library_id_invalid",
        ),
    ] {
        assert_eq!(
            service.search(owner, &query).await.unwrap_err().code(),
            code
        );
    }

    let txn = database.connection().unwrap().begin().await.unwrap();
    assert!(
        bookmark_nodes::Entity::find()
            .all(&txn)
            .await
            .unwrap()
            .is_empty()
    );
    txn.rollback().await.unwrap();
}

async fn bookmark_rls_service() -> (StartedPostgres, DatabaseService, BookmarkService) {
    let (postgres, role_url) = start_amagi_rls_postgres().await;
    let config: DatabaseConfig = serde_json::from_value(json!({
        "url": role_url,
        "auto_migrate": false,
    }))
    .unwrap();
    let database = DatabaseService::initialize(&config).await;
    let service = BookmarkService::new(database.clone());
    (postgres, database, service)
}

async fn create_test_node(
    service: &BookmarkService,
    owner: Uuid,
    library: Uuid,
    parent: Uuid,
    node_type: NodeType,
    title: &str,
    url: Option<&str>,
) -> amagi_bookmarks::BookmarkNodeView {
    service
        .create_node(
            owner,
            library,
            &CreateNodeRequest {
                node_type,
                parent_id: Some(parent),
                title: title.to_owned(),
                url: url.map(str::to_owned),
                sort_key: None,
            },
        )
        .await
        .unwrap()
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
        .connection()
        .expect("database connection is available")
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

fn parse_uuid(value: &str) -> Uuid {
    Uuid::parse_str(value).expect("view id is a uuid")
}
