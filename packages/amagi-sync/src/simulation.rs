use amagi_bookmarks::LibraryKind;
use sea_orm::IsolationLevel;
use uuid::Uuid;

use crate::{
    Projection, ProjectionMatcher, SimulateSyncProfileNode, SimulateSyncProfileRequest,
    SimulateSyncProfileResponse, SimulateSyncProfileTargetMatch, SyncResult, SyncService,
    policy::{ProjectionRules, matching_profiles, profile_target_score},
    repository::{SyncRepository, parse_uuid},
    service::finish_read_txn,
};

impl SyncService {
    pub async fn simulate_profile(
        &self,
        owner: Uuid,
        profile_id: Uuid,
        request: &SimulateSyncProfileRequest,
    ) -> SyncResult<SimulateSyncProfileResponse> {
        let txn = self
            .begin_owner_txn_with_isolation(owner, Some(IsolationLevel::RepeatableRead))
            .await?;
        let result = async {
            let profile = SyncRepository::find_profile_for_owner(&txn, owner, profile_id).await?;
            let library_id = parse_uuid(&request.library_id, "library_id_invalid", "libraryId")?;
            let library = SyncRepository::find_library_for_owner(&txn, owner, library_id).await?;
            let target_match = if let Some(peer_id) = &request.peer_id {
                let id = parse_uuid(peer_id, "peer_id_invalid", "peerId")?;
                let peer = SyncRepository::find_peer_for_owner(&txn, owner, id).await?;
                let spoke = SyncRepository::bound_spoke(&txn, &peer).await?;
                let selectors = SyncRepository::list_profile_targets(&txn, profile_id).await?;
                let score = profile_target_score(&selectors, spoke.as_ref(), &peer);
                let profiles = SyncRepository::list_enabled_profiles_for_owner(&txn, owner).await?;
                let targets = SyncRepository::profile_targets_for_owner(&txn, owner).await?;
                let selected = matching_profiles(&profiles, &targets, spoke.as_ref(), &peer)
                    .first()
                    .copied()
                    .or_else(|| profiles.iter().find(|profile| profile.mode == "manual"));
                Some(SimulateSyncProfileTargetMatch {
                    peer_id: id,
                    matched: score.is_some(),
                    score: score.unwrap_or_default(),
                    is_selected_profile: selected.is_some_and(|selected| selected.id == profile_id),
                })
            } else {
                None
            };
            let mut response = SimulateSyncProfileResponse {
                profile_id,
                profile_name: profile.name,
                default_direction: profile.default_direction,
                library_id,
                library_name: library.name.clone(),
                library_kind: library.kind.clone(),
                library_projection: Projection::Exclude.library_label().to_owned(),
                vault_excluded: library.kind == LibraryKind::Vault.as_str(),
                target_match,
                summary: Default::default(),
                nodes: Vec::new(),
            };
            if response.vault_excluded {
                return Ok(response);
            }

            let rules = SyncRepository::list_profile_rules(&txn, profile_id).await?;
            let policy = ProjectionRules::new(&rules);
            let (nodes, tags) = SyncRepository::load_projection_tree(&txn, &library, true).await?;
            response.library_projection = policy.library(&library.kind).library_label().to_owned();
            response.nodes.reserve(nodes.len());
            let mut path = Vec::new();
            let append = |response: &mut SimulateSyncProfileResponse,
                          node: &amagi_db::entities::bookmark_nodes::Model,
                          path: &[String],
                          projection,
                          matched_rule_id,
                          matched_by| {
                response.summary.total_nodes += 1;
                match projection {
                    Projection::Include => response.summary.included_count += 1,
                    Projection::Readonly => response.summary.readonly_count += 1,
                    Projection::Exclude => response.summary.excluded_count += 1,
                }
                response.nodes.push(SimulateSyncProfileNode {
                    node_id: node.id,
                    parent_id: node.parent_id,
                    node_type: node.node_type.clone(),
                    title: node.title.clone(),
                    url: node.url.clone(),
                    path: path.to_vec(),
                    tags: tags.get(&node.id).cloned().unwrap_or_default(),
                    projection,
                    matched_rule_id,
                    matched_by,
                });
            };
            policy.visit_nodes(
                &library.kind,
                &nodes,
                &tags,
                |node, depth, projection, rule_id, matched_by| {
                    path.truncate(depth.saturating_sub(1));
                    if depth > 0 && node.node_type == "folder" {
                        path.push(node.title.clone());
                    }
                    append(&mut response, node, &path, projection, rule_id, matched_by);
                },
            );
            if response.nodes.len() != nodes.len() {
                // Disconnected nodes have the same excluded fallback as the live projection.
                let visited = response
                    .nodes
                    .iter()
                    .map(|node| node.node_id)
                    .collect::<std::collections::HashSet<_>>();
                for node in nodes.iter().filter(|node| !visited.contains(&node.id)) {
                    append(
                        &mut response,
                        node,
                        &[],
                        Projection::Exclude,
                        None,
                        ProjectionMatcher::Default,
                    );
                }
            }
            Ok(response)
        }
        .await;
        finish_read_txn(txn, result).await
    }
}
