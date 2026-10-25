use std::{
    collections::{BTreeMap, HashMap, HashSet},
    hash::Hash,
};

use amagi_bookmarks::{LibraryKind, NodeType, normalize_bookmark_url};
use amagi_db::entities::bookmark_nodes;
use sea_orm::{IsolationLevel, sea_query::LockType};
use uuid::Uuid;

use crate::{
    LocalNodeSnapshotInput, PeerNodeMappingView, RebuildMappingsRequest, RebuildMappingsResponse,
    RebuildMappingsSummaryView, SyncError, SyncResult,
    merge::cycle_members,
    policy::Projection,
    reconcile::{Tree, TreeNode, reconcile_with_trusted_anchors},
    repository::{RebuildMappingRow, SyncRepository, parse_uuid},
    service::{SyncService, finish_read_txn, finish_write_txn},
};

impl SyncService {
    pub async fn rebuild_mappings(
        &self,
        owner_user_id: Uuid,
        request: &RebuildMappingsRequest,
    ) -> SyncResult<RebuildMappingsResponse> {
        let peer_id = parse_uuid(&request.peer_id, "peer_id_invalid", "peerId")?;
        let library_id = parse_uuid(&request.library_id, "library_id_invalid", "libraryId")?;
        let txn = if request.dry_run {
            self.begin_owner_txn_with_isolation(owner_user_id, Some(IsolationLevel::RepeatableRead))
                .await?
        } else {
            self.begin_owner_txn(owner_user_id).await?
        };
        let result = async {
            let library = if request.dry_run {
                SyncRepository::find_library_for_owner(&txn, owner_user_id, library_id).await?
            } else {
                SyncRepository::lock_library_for_owner(
                    &txn,
                    owner_user_id,
                    library_id,
                    LockType::KeyShare,
                )
                .await?
            };
            if library.kind == LibraryKind::Vault.as_str() {
                return Err(SyncError::VaultSyncNotSupported);
            }
            let peer = SyncRepository::find_peer_for_owner(&txn, owner_user_id, peer_id).await?;
            let local = validate_snapshot(&request.local_nodes)?;
            let profile = Self::resolve_projection_profile(
                &txn,
                owner_user_id,
                &peer,
                request.profile_id.as_deref(),
            )
            .await?;

            let current_clock = if request.dry_run {
                SyncRepository::library_head_clock(&txn, library_id).await?
            } else {
                // Apply also locks the peer. Holding the head keeps the tree and clock aligned.
                SyncRepository::lock_peer(&txn, peer.id).await?;
                SyncRepository::lock_library_head_clock(&txn, library_id).await?
            };
            let (nodes, projection) =
                SyncRepository::projection_nodes(&txn, &library, profile.id).await?;
            let visible = nodes
                .iter()
                .filter(|node| {
                    node.parent_id.is_some()
                        && !node.is_deleted
                        && projection.action(node.id) != Projection::Exclude
                })
                .map(|node| (node.id, node))
                .collect();
            let existing = SyncRepository::list_rebuild_mappings(&txn, peer.id).await?;
            let plan = plan_rebuild(library_id, &nodes, &visible, &local, &existing);
            let response = RebuildMappingsResponse {
                peer_id: peer.id.to_string(),
                library_id: library_id.to_string(),
                profile_id: profile.id.to_string(),
                current_clock,
                dry_run: request.dry_run,
                summary: plan.summary,
                mappings: plan
                    .matches
                    .into_iter()
                    .map(|(server_node_id, client_external_id)| PeerNodeMappingView {
                        peer_id: peer.id.to_string(),
                        server_node_id: server_node_id.to_string(),
                        client_external_id: client_external_id.to_owned(),
                    })
                    .collect(),
            };
            if !request.dry_run {
                SyncRepository::reconcile_mappings(&txn, peer.id, &plan.pruned, &plan.created)
                    .await?;
                SyncRepository::audit_mapping_rebuild(
                    &txn,
                    owner_user_id,
                    &peer,
                    library_id,
                    &response,
                )
                .await?;
            }
            Ok(response)
        }
        .await;
        if request.dry_run {
            finish_read_txn(txn, result).await
        } else {
            finish_write_txn(txn, result).await
        }
    }
}

fn validate_snapshot(
    nodes: &[LocalNodeSnapshotInput],
) -> SyncResult<HashMap<&str, &LocalNodeSnapshotInput>> {
    let mut by_id = HashMap::with_capacity(nodes.len());
    for node in nodes {
        let id = node.client_external_id.as_str();
        if id.trim().is_empty() || by_id.insert(id, node).is_some() {
            return Err(SyncError::InvalidRequest {
                code: "invalid_request",
                message: "localNodes clientExternalId values must be non-empty and unique"
                    .to_owned(),
            });
        }
        if NodeType::from_db(&node.node_type).is_err() {
            return Err(SyncError::InvalidRequest {
                code: "invalid_request",
                message: "localNodes nodeType must be folder, bookmark, or separator".to_owned(),
            });
        }
    }
    Ok(by_id)
}

struct RebuildPlan<'a> {
    summary: RebuildMappingsSummaryView,
    matches: BTreeMap<Uuid, &'a str>,
    created: Vec<(Uuid, &'a str)>,
    pruned: Vec<Uuid>,
}

fn plan_rebuild<'a>(
    library_id: Uuid,
    nodes: &[bookmark_nodes::Model],
    visible: &HashMap<Uuid, &bookmark_nodes::Model>,
    local: &HashMap<&'a str, &'a LocalNodeSnapshotInput>,
    existing: &[RebuildMappingRow],
) -> RebuildPlan<'a> {
    let mut matches = BTreeMap::new();
    let mut unavailable_local = HashSet::new();
    let mut occupied_elsewhere = HashSet::new();
    let mut pruned = Vec::new();
    for mapping in existing {
        let Some((&id, local_node)) = local.get_key_value(mapping.client_external_id.as_str())
        else {
            if mapping.library_id == library_id {
                pruned.push(mapping.server_node_id);
            }
            continue;
        };
        if mapping.library_id != library_id {
            // The peer external ID is unique across all libraries for this browser.
            unavailable_local.insert(id);
            occupied_elsewhere.insert(id);
        } else if visible.get(&mapping.server_node_id).is_some_and(|node| {
            node.node_type == local_node.node_type
                && (node.node_type != "bookmark"
                    || node.title == local_node.title
                    || crate::merge::same_bookmark_url(
                        node.url.as_deref(),
                        local_node.url.as_deref(),
                    ))
        }) {
            matches.insert(mapping.server_node_id, id);
            unavailable_local.insert(id);
        } else {
            pruned.push(mapping.server_node_id);
        }
    }
    let preserved_mappings = matches.len();
    let mut created = Vec::new();

    let server_paths = folder_paths(nodes.iter().filter(|node| node.node_type == "folder").map(
        |node| {
            (
                node.id,
                Folder {
                    parent: node.parent_id,
                    title: if node.parent_id.is_some() {
                        &node.title
                    } else {
                        ""
                    },
                    explicit_path: None,
                },
            )
        },
    ));
    let local_paths = folder_paths(
        local
            .iter()
            .filter(|(_, node)| node.node_type == "folder")
            .map(|(&id, node)| {
                (
                    id,
                    Folder {
                        parent: node.parent_client_external_id.as_deref(),
                        title: &node.title,
                        explicit_path: node.folder_path.as_deref(),
                    },
                )
            }),
    );
    let server_folders = server_paths.iter().filter_map(|(&id, path)| {
        (visible.contains_key(&id) && !matches.contains_key(&id)).then_some((id, path.as_deref()?))
    });
    let local_folders = local_paths.iter().filter_map(|(&id, path)| {
        (!unavailable_local.contains(id)).then_some((id, path.as_deref()?))
    });
    created.extend(unique_matches(server_folders, local_folders));

    let server_bookmarks = visible
        .iter()
        .filter_map(|(&id, node)| {
            if node.node_type != "bookmark" || matches.contains_key(&id) {
                return None;
            }
            let url = node.url.as_deref().map(normalize_bookmark_url)?;
            let path = server_paths.get(&node.parent_id?)?.as_deref();
            Some((id, url, path))
        })
        .collect::<Vec<_>>();
    let local_bookmarks = local
        .iter()
        .filter_map(|(&id, node)| {
            if node.node_type != "bookmark" || unavailable_local.contains(id) {
                return None;
            }
            let url = node.url.as_deref().map(normalize_bookmark_url)?;
            if url.is_empty() {
                return None;
            }
            let path = match node
                .folder_path
                .as_deref()
                .filter(|path| !path.trim().is_empty())
            {
                Some(path) => Some(normalize_folder_path(path)),
                None => parent_path(node.parent_client_external_id.as_deref(), &local_paths)
                    .map(str::to_owned),
            };
            Some((id, url, path))
        })
        .collect::<Vec<_>>();

    let by_path = unique_matches(
        server_bookmarks
            .iter()
            .filter_map(|(id, url, path)| Some((*id, (url.as_str(), (*path)?)))),
        local_bookmarks
            .iter()
            .filter_map(|(id, url, path)| Some((*id, (url.as_str(), path.as_deref()?)))),
    );
    let matched_server = by_path.iter().map(|(id, _)| *id).collect::<HashSet<_>>();
    let matched_local = by_path.iter().map(|(_, id)| *id).collect::<HashSet<_>>();
    created.extend(by_path);
    created.extend(unique_matches(
        server_bookmarks
            .iter()
            .filter(|(id, _, _)| !matched_server.contains(id))
            .map(|(id, url, _)| (*id, url.as_str())),
        local_bookmarks
            .iter()
            .filter(|(id, _, _)| !matched_local.contains(id))
            .map(|(id, url, _)| (*id, url.as_str())),
    ));
    let anchored = matches
        .iter()
        .map(|(id, &local)| (*id, local))
        .chain(created.iter().copied())
        .map(|(id, local)| (local, id.to_string()))
        .collect::<BTreeMap<_, _>>();
    let anchored_remote = anchored.values().collect::<HashSet<_>>();
    let mut local_tree = local
        .iter()
        .filter(|(id, _)| !occupied_elsewhere.contains(*id))
        .map(|(&id, node)| {
            let node_type = NodeType::from_db(&node.node_type).expect("validated snapshot");
            (
                id.to_owned(),
                TreeNode {
                    parent: node
                        .parent_client_external_id
                        .as_deref()
                        .filter(|parent| {
                            !occupied_elsewhere.contains(parent)
                                && local
                                    .get(parent)
                                    .is_some_and(|node| node.node_type == "folder")
                        })
                        .map(str::to_owned),
                    node_type,
                    title: node.title.trim().to_owned(),
                    url: node.url.clone(),
                    url_normalized: node_type.normalized_url(node.url.as_deref()).ok().flatten(),
                    index: 0,
                    sort_key: String::new(),
                    projection: Projection::Include,
                },
            )
        })
        .collect::<Tree>();
    // The rebuild snapshot permits detached or cyclic ancestry. Ignore cycle edges for reconciliation.
    for id in cycle_members(&local_tree) {
        local_tree.get_mut(&id).expect("cycle member exists").parent = None;
    }
    let remote_tree = visible
        .iter()
        .map(|(id, node)| {
            (
                id.to_string(),
                TreeNode {
                    parent: node
                        .parent_id
                        .filter(|parent| visible.contains_key(parent))
                        .map(|parent| parent.to_string()),
                    node_type: NodeType::from_db(&node.node_type).expect("stored node type"),
                    title: node.title.clone(),
                    url: node.url.clone(),
                    url_normalized: node.url_normalized.clone(),
                    index: 0,
                    sort_key: node.sort_key.clone(),
                    projection: Projection::Include,
                },
            )
        })
        .collect::<Tree>();
    let (aligned, _) = reconcile_with_trusted_anchors(
        &local_tree,
        &remote_tree,
        anchored
            .iter()
            .map(|(&local, remote)| (local, remote.as_str())),
        true,
    );
    // Legacy rebuild leaves duplicate URL groups at the same path unresolved.
    let mut unmatched_url_counts = HashMap::new();
    for (id, node) in &remote_tree {
        if !anchored_remote.contains(id)
            && let Some(url) = &node.url_normalized
        {
            *unmatched_url_counts.entry(url).or_insert(0) += 1;
        }
    }
    for (id, found) in aligned {
        let remote = &remote_tree[&found.remote];
        if anchored.contains_key(id.as_str())
            || found.confidence < 0.85
            || remote.node_type == NodeType::Separator
            || (found.reason == "fuzzy_url_title_similarity"
                && remote
                    .url_normalized
                    .as_ref()
                    .is_some_and(|url| unmatched_url_counts.get(url).is_some_and(|&n| n > 1))
                && local_tree[&id].url_normalized == remote.url_normalized)
        {
            continue;
        }
        let (&local_id, _) = local
            .get_key_value(id.as_str())
            .expect("reconciled local ID");
        created.push((
            found.remote.parse().expect("reconciled server UUID"),
            local_id,
        ));
    }
    created.sort_unstable();
    pruned.sort_unstable();
    matches.extend(created.iter().copied());

    RebuildPlan {
        summary: RebuildMappingsSummaryView {
            preserved_mappings,
            created_mappings: created.len(),
            pruned_mappings: pruned.len(),
            unmatched_server_nodes: visible.len() - matches.len(),
            unmatched_local_nodes: local.len() - matches.len(),
        },
        matches,
        created,
        pruned,
    }
}

fn unique_matches<'a, K: Eq + Hash>(
    server: impl Iterator<Item = (Uuid, K)>,
    local: impl Iterator<Item = (&'a str, K)>,
) -> Vec<(Uuid, &'a str)> {
    fn index<K: Eq + Hash, V>(nodes: impl Iterator<Item = (V, K)>) -> HashMap<K, Option<V>> {
        let mut by_key = HashMap::new();
        for (id, key) in nodes {
            by_key
                .entry(key)
                .and_modify(|id| *id = None)
                .or_insert(Some(id));
        }
        by_key
    }
    let local = index(local);
    index(server)
        .into_iter()
        .filter_map(|(key, id)| Some((id?, (*local.get(&key)?)?)))
        .collect()
}

struct Folder<'a, K> {
    parent: Option<K>,
    title: &'a str,
    explicit_path: Option<&'a str>,
}

fn folder_paths<'a, K: Eq + Hash + Copy>(
    folders: impl Iterator<Item = (K, Folder<'a, K>)>,
) -> HashMap<K, Option<String>> {
    let folders: HashMap<_, _> = folders.collect();
    let mut paths = HashMap::with_capacity(folders.len());
    for &id in folders.keys() {
        let mut current = id;
        let mut unresolved = Vec::new();
        let mut visited = HashSet::new();
        loop {
            if paths.contains_key(&current) {
                break;
            }
            if !visited.insert(current) {
                // Cyclic ancestry cannot provide a folder-path match.
                paths.insert(current, None);
                break;
            }
            let folder = &folders[&current];
            if let Some(path) = folder.explicit_path.filter(|path| !path.trim().is_empty()) {
                paths.insert(current, Some(normalize_folder_path(path)));
                break;
            }
            unresolved.push(current);
            let Some(parent) = folder.parent.filter(|id| folders.contains_key(id)) else {
                break;
            };
            current = parent;
        }
        for id in unresolved.into_iter().rev() {
            let folder = &folders[&id];
            let path = parent_path(folder.parent, &paths).map(|parent| {
                let title = normalize_folder_path(folder.title);
                match (parent.is_empty(), title.is_empty()) {
                    (true, _) => title,
                    (_, true) => parent.to_owned(),
                    _ => format!("{parent}/{title}"),
                }
            });
            paths.insert(id, path);
        }
    }
    paths
}

fn parent_path<K: Eq + Hash>(
    parent: Option<K>,
    folders: &HashMap<K, Option<String>>,
) -> Option<&str> {
    match parent.and_then(|id| folders.get(&id)) {
        Some(path) => path.as_deref(),
        None => Some(""),
    }
}

fn normalize_folder_path(raw: &str) -> String {
    raw.trim()
        .trim_matches('/')
        .split('/')
        .map(|segment| segment.trim().to_lowercase())
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_rejects_blank_duplicate_ids_and_unknown_node_types() {
        let node = LocalNodeSnapshotInput {
            client_external_id: "native-id".to_owned(),
            parent_client_external_id: None,
            node_type: "separator".to_owned(),
            title: String::new(),
            url: None,
            folder_path: None,
        };
        assert!(validate_snapshot(std::slice::from_ref(&node)).is_ok());
        for snapshot in [
            vec![node.clone(), node.clone()],
            vec![LocalNodeSnapshotInput {
                client_external_id: "  ".to_owned(),
                ..node.clone()
            }],
            vec![LocalNodeSnapshotInput {
                node_type: "root".to_owned(),
                ..node.clone()
            }],
        ] {
            assert_eq!(
                validate_snapshot(&snapshot).unwrap_err().code(),
                "invalid_request"
            );
        }
    }

    #[test]
    fn folder_paths_honor_a_supplied_path_and_resolve_ancestry_and_cycles() {
        let paths = folder_paths(
            [
                (
                    "parent",
                    Folder {
                        parent: None,
                        title: "Unused",
                        explicit_path: Some("/ BAR / General /"),
                    },
                ),
                (
                    "child",
                    Folder {
                        parent: Some("parent"),
                        title: " Tools ",
                        explicit_path: None,
                    },
                ),
                (
                    "detached",
                    Folder {
                        parent: Some("outside"),
                        title: " Work ",
                        explicit_path: None,
                    },
                ),
                (
                    "cycle-a",
                    Folder {
                        parent: Some("cycle-b"),
                        title: "One",
                        explicit_path: None,
                    },
                ),
                (
                    "cycle-b",
                    Folder {
                        parent: Some("cycle-a"),
                        title: "Two",
                        explicit_path: None,
                    },
                ),
                (
                    "cycle-child",
                    Folder {
                        parent: Some("cycle-b"),
                        title: "Three",
                        explicit_path: None,
                    },
                ),
            ]
            .into_iter(),
        );
        assert_eq!(paths["parent"].as_deref(), Some("bar/general"));
        assert_eq!(paths["child"].as_deref(), Some("bar/general/tools"));
        assert_eq!(paths["detached"].as_deref(), Some("work"));
        assert_eq!(paths["cycle-a"], None);
        assert_eq!(paths["cycle-b"], None);
        assert_eq!(paths["cycle-child"], None);
    }

    #[test]
    fn only_pairs_unique_on_both_sides_match() {
        let ids = (1..=6).map(Uuid::from_u128).collect::<Vec<_>>();
        let server = [
            (ids[0], "match"),
            (ids[1], "server duplicate"),
            (ids[2], "server duplicate"),
            (ids[3], "local duplicate"),
            (ids[4], "only server"),
            (ids[5], "also only server"),
        ];
        let local = [
            ("match id", "match"),
            ("single local id", "server duplicate"),
            ("duplicate a", "local duplicate"),
            ("duplicate b", "local duplicate"),
            ("unmatched", "only local"),
        ];
        assert_eq!(
            unique_matches(server.into_iter(), local.into_iter()),
            [(ids[0], "match id")]
        );
    }
}
