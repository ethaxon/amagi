use std::collections::HashMap;

use amagi_db::entities::{
    bookmark_nodes, spokes, sync_peers, sync_profile_rules, sync_profile_targets, sync_profiles,
};
use rovo::schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::model::ProjectionMatcher;

pub(crate) type ProfileTargets = HashMap<Uuid, Vec<sync_profile_targets::Model>>;

pub(crate) fn matching_profiles<'a>(
    profiles: &'a [sync_profiles::Model],
    targets: &ProfileTargets,
    spoke: Option<&spokes::Model>,
    peer: &sync_peers::Model,
) -> Vec<&'a sync_profiles::Model> {
    let mut matches = profiles
        .iter()
        .filter(|profile| {
            profile.enabled && matches!(profile.mode.as_str(), "manual" | "scheduled")
        })
        .filter_map(|profile| {
            let selectors = targets.get(&profile.id).map_or(&[][..], Vec::as_slice);
            profile_target_score(selectors, spoke, peer).map(|score| (profile, score))
        })
        .collect::<Vec<_>>();
    matches.sort_unstable_by_key(|(profile, score)| {
        (std::cmp::Reverse(*score), profile.created_at, profile.id)
    });
    matches.into_iter().map(|(profile, _)| profile).collect()
}

pub(crate) fn profile_target_score(
    selectors: &[sync_profile_targets::Model],
    spoke: Option<&spokes::Model>,
    peer: &sync_peers::Model,
) -> Option<u16> {
    if selectors.is_empty() {
        return Some(0);
    }
    selectors
        .iter()
        .filter_map(|target| target_score(target, spoke, peer))
        .max()
}

fn target_score(
    target: &sync_profile_targets::Model,
    spoke: Option<&spokes::Model>,
    peer: &sync_peers::Model,
) -> Option<u16> {
    fn text_selector(value: Option<&str>) -> Option<&str> {
        value.map(str::trim).filter(|value| !value.is_empty())
    }

    fn matches_text(selector: Option<&str>, actual: &str) -> bool {
        selector.is_none_or(|expected| expected.eq_ignore_ascii_case(actual.trim()))
    }

    let platform = text_selector(target.platform.as_deref());
    let spoke_type = text_selector(target.spoke_type.as_deref());
    let browser_family = text_selector(target.browser_family.as_deref());

    if !matches_text(platform, spoke.map_or("", |s| &s.platform))
        || !matches_text(spoke_type, spoke.map_or("", |s| &s.spoke_type))
        || !matches_text(browser_family, &peer.last_observed_browser_family)
        || target
            .spoke_id
            .is_some_and(|id| Some(id) != spoke.map(|s| s.id))
        || target.peer_id.is_some_and(|id| id != peer.id)
    {
        return None;
    }

    Some(
        u16::from(target.peer_id.is_some()) * 100
            + u16::from(target.spoke_id.is_some()) * 40
            + u16::from(browser_family.is_some()) * 20
            + u16::from(platform.is_some()) * 10
            + u16::from(spoke_type.is_some()) * 5,
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Projection {
    Include,
    Exclude,
    Readonly,
}

impl Projection {
    pub(crate) fn library_label(self) -> &'static str {
        match self {
            Self::Include => "include",
            Self::Exclude => "excluded",
            Self::Readonly => "readonly",
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
enum Matcher {
    LibraryKind(String),
    FolderId(Uuid),
    FolderPath(String),
    Tag(String),
}

impl Matcher {
    fn kind(&self) -> ProjectionMatcher {
        match self {
            Self::LibraryKind(_) => ProjectionMatcher::LibraryKind,
            Self::FolderId(_) => ProjectionMatcher::FolderId,
            Self::FolderPath(_) => ProjectionMatcher::FolderPath,
            Self::Tag(_) => ProjectionMatcher::Tag,
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct ProjectionRule {
    id: Uuid,
    matcher: Matcher,
    action: Projection,
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct ProjectionRules(Vec<ProjectionRule>);

impl ProjectionRules {
    pub(crate) fn new(rules: &[sync_profile_rules::Model]) -> Self {
        let mut ordered = rules.iter().collect::<Vec<_>>();
        ordered.sort_unstable_by_key(|rule| (rule.rule_order, rule.created_at, rule.id));
        Self(
            ordered
                .into_iter()
                .filter_map(|rule| {
                    let value = rule.matcher_value.trim().to_ascii_lowercase();
                    let matcher = match rule.matcher_type.as_str() {
                        "library_kind" => Matcher::LibraryKind(value),
                        "folder_id" => Matcher::FolderId(value.parse().ok()?),
                        "folder_path" => {
                            Matcher::FolderPath(value.trim_matches('/').trim().to_owned())
                        }
                        "tag" => Matcher::Tag(value),
                        _ => return None,
                    };
                    let action = match rule.action.as_str() {
                        "include" => Projection::Include,
                        "exclude" => Projection::Exclude,
                        "readonly" => Projection::Readonly,
                        _ => return None,
                    };
                    Some(ProjectionRule {
                        id: rule.id,
                        matcher,
                        action,
                    })
                })
                .collect(),
        )
    }

    pub(crate) fn library(&self, kind: &str) -> Projection {
        if kind.trim().eq_ignore_ascii_case("vault") {
            return Projection::Exclude;
        }
        self.library_rule(kind)
            .map_or(Projection::Include, |index| self.0[index].action)
    }

    fn library_rule(&self, kind: &str) -> Option<usize> {
        self.0.iter().rposition(|rule| {
            matches!(&rule.matcher, Matcher::LibraryKind(value) if value.eq_ignore_ascii_case(kind.trim()))
        })
    }

    pub(crate) fn nodes(
        &self,
        kind: &str,
        nodes: &[bookmark_nodes::Model],
        tags: &HashMap<Uuid, Vec<String>>,
    ) -> NodeProjection {
        let mut projected = HashMap::new();
        self.visit_nodes(kind, nodes, tags, |node, _, action, _, _| {
            projected.insert(node.id, action);
        });
        NodeProjection(projected)
    }

    pub(crate) fn visit_nodes(
        &self,
        kind: &str,
        nodes: &[bookmark_nodes::Model],
        tags: &HashMap<Uuid, Vec<String>>,
        mut visit: impl FnMut(
            &bookmark_nodes::Model,
            usize,
            Projection,
            Option<Uuid>,
            ProjectionMatcher,
        ),
    ) {
        if kind.trim().eq_ignore_ascii_case("vault") {
            return;
        }

        let mut children = HashMap::<_, Vec<_>>::new();
        for node in nodes {
            children.entry(node.parent_id).or_default().push(node);
        }

        let roots = children.remove(&None).unwrap_or_default();
        let mut folders = vec![(roots.into_iter(), None::<String>, self.library_rule(kind))];
        while !folders.is_empty() {
            let depth = folders.len() - 1;
            let (siblings, parent_path, ancestor_rule) = &mut folders[depth];
            let Some(node) = siblings.next() else {
                folders.pop();
                continue;
            };
            let is_folder = node.node_type == "folder";
            let path = if depth > 0 && is_folder {
                let title = node.title.trim().to_ascii_lowercase();
                Some(match &parent_path {
                    None => title,
                    Some(parent_path) => format!("{parent_path}/{title}"),
                })
            } else {
                parent_path.clone()
            };

            let normalized_path = path.as_deref().unwrap_or_default();
            let folder_rule = self.0.iter().rposition(|rule| match &rule.matcher {
                Matcher::FolderId(id) => node.id == *id,
                Matcher::FolderPath(prefix) => {
                    normalized_path == prefix
                        || normalized_path
                            .strip_prefix(prefix)
                            .is_some_and(|suffix| suffix.starts_with('/'))
                }
                _ => false,
            });
            let inherited = (*ancestor_rule).max(folder_rule);
            let tag_rule = tags.get(&node.id).and_then(|tags| {
                self.0.iter().rposition(|rule| {
                    matches!(&rule.matcher, Matcher::Tag(value) if tags.iter().any(|tag| value.eq_ignore_ascii_case(tag.trim())))
                })
            });
            let decision = inherited.max(tag_rule).map_or(
                (Projection::Include, None, ProjectionMatcher::Default),
                |index| {
                    let rule = &self.0[index];
                    (rule.action, Some(rule.id), rule.matcher.kind())
                },
            );
            visit(node, depth, decision.0, decision.1, decision.2);
            if is_folder && let Some(descendants) = children.remove(&Some(node.id)) {
                folders.push((descendants.into_iter(), path, inherited));
            }
        }
    }
}

pub(crate) struct NodeProjection(HashMap<Uuid, Projection>);

impl NodeProjection {
    pub(crate) fn action(&self, node_id: Uuid) -> Projection {
        self.0.get(&node_id).copied().unwrap_or(Projection::Exclude)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{Duration, Utc};
    use serde_json::json;

    #[test]
    fn selectors_require_every_field_and_rank_by_best_matching_target() {
        let now = Utc::now().fixed_offset();
        let spoke = spokes::Model {
            id: Uuid::from_u128(1),
            user_id: Uuid::nil(),
            client_app: "amagi-extension".into(),
            installation_id: Uuid::nil(),
            display_alias: None,
            browser_family: None,
            spoke_name: "Laptop".to_owned(),
            spoke_type: "desktop".to_owned(),
            platform: "  MACOS".to_owned(),
            trust_level: "trusted".to_owned(),
            last_seen_at: None,
            created_at: now,
            updated_at: now,
        };
        let peer = sync_peers::Model {
            transient: false,
            id: Uuid::from_u128(2),
            spoke_id: Some(spoke.id),
            owner_user_id: spoke.user_id,
            custom_name: None,
            last_known_name: spoke.spoke_name.clone(),
            last_observed_browser_family: "Chrome  ".to_owned(),
            last_observed_host_profile_name: None,
            local_store_key: Some("browser-bookmarks".into()),
            declared_browser: None,
            profile_label: None,
            device_label: None,
            notes: None,
            binding_generation: 0,
            last_observed_capabilities_json: json!({}),
            last_seen_at: None,
            created_at: now,
            updated_at: now,
        };
        let profiles = (1..=7)
            .map(|id| sync_profiles::Model {
                id: Uuid::from_u128(id),
                user_id: spoke.user_id,
                name: id.to_string(),
                mode: "manual".to_owned(),
                schedule_interval_minutes: None,
                default_direction: "bidirectional".to_owned(),
                conflict_policy: "manual".to_owned(),
                enabled: id != 7,
                created_at: if id == 3 {
                    now - Duration::seconds(1)
                } else {
                    now
                },
                updated_at: now,
            })
            .rev()
            .collect::<Vec<_>>();
        let target = sync_profile_targets::Model {
            id: Uuid::nil(),
            profile_id: profiles[0].id,
            platform: Some(" ".to_owned()),
            spoke_type: None,
            spoke_id: None,
            browser_family: None,
            peer_id: None,
            created_at: now,
        };
        let spoke_target = sync_profile_targets::Model {
            spoke_id: Some(spoke.id),
            browser_family: Some(" chrome".to_owned()),
            platform: Some("macOS".to_owned()),
            spoke_type: Some("Desktop  ".to_owned()),
            ..target.clone()
        };
        let client_target = sync_profile_targets::Model {
            peer_id: Some(peer.id),
            ..target.clone()
        };
        let mismatch = sync_profile_targets::Model {
            spoke_id: Some(Uuid::nil()),
            ..client_target.clone()
        };
        assert_eq!(target_score(&spoke_target, Some(&spoke), &peer), Some(75));
        assert_eq!(target_score(&client_target, Some(&spoke), &peer), Some(100));
        assert_eq!(target_score(&mismatch, Some(&spoke), &peer), None);
        assert_eq!(target_score(&target, Some(&spoke), &peer), Some(0));

        let targets = HashMap::from([
            (Uuid::from_u128(2), vec![spoke_target.clone()]),
            (Uuid::from_u128(3), vec![spoke_target.clone()]),
            (Uuid::from_u128(4), vec![spoke_target]),
            (Uuid::from_u128(5), vec![target, client_target.clone()]),
            (Uuid::from_u128(6), vec![mismatch]),
            (Uuid::from_u128(7), vec![client_target]),
        ]);
        let matches = matching_profiles(&profiles, &targets, Some(&spoke), &peer);
        assert_eq!(
            matches
                .iter()
                .map(|profile| profile.id.as_u128())
                .collect::<Vec<_>>(),
            [5, 3, 2, 4, 1],
        );
        assert!(matching_profiles(&profiles[..2], &targets, Some(&spoke), &peer).is_empty());
    }

    #[test]
    fn ordered_projection_inherits_folder_rules_and_applies_tags_to_the_node() {
        let now = Utc::now().fixed_offset();
        let node =
            |id, parent_id: Option<u128>, node_type: &str, title: &str| bookmark_nodes::Model {
                id: Uuid::from_u128(id),
                library_id: Uuid::nil(),
                node_type: node_type.to_owned(),
                parent_id: parent_id.map(Uuid::from_u128),
                sort_key: String::new(),
                title: title.to_owned(),
                url: None,
                url_normalized: None,
                content_hash: None,
                is_deleted: id == 5,
                created_at: now,
                updated_at: now,
            };
        let nodes = [
            node(5, Some(3), "bookmark", "Pinned"),
            node(1, None, "folder", "Library name is omitted"),
            node(2, Some(1), "folder", " Development "),
            node(6, Some(2), "separator", ""),
            node(3, Some(2), "folder", "RUST"),
            node(4, Some(3), "bookmark", "Visible"),
            node(7, Some(1), "folder", "Developmental"),
            node(8, Some(1), "folder", "Private"),
            node(9, Some(8), "bookmark", "Private child"),
            node(10, Some(7), "bookmark", "Child of tagged folder"),
        ];
        let rule = |id, rule_order, action: &str, matcher_type: &str, matcher_value: &str| {
            sync_profile_rules::Model {
                id: Uuid::from_u128(id),
                profile_id: Uuid::nil(),
                rule_order,
                action: action.to_owned(),
                matcher_type: matcher_type.to_owned(),
                matcher_value: matcher_value.to_owned(),
                options_json: json!({}),
                created_at: if id == 20 {
                    now + Duration::seconds(1)
                } else {
                    now
                },
                updated_at: now,
            }
        };
        let rules = ProjectionRules::new(&[
            rule(
                6,
                40,
                "exclude",
                "folder_id",
                &Uuid::from_u128(8).to_string(),
            ),
            rule(20, 20, "include", "folder_path", "/Development/Rust/"),
            rule(5, 30, "readonly", "tag", " PINNED "),
            rule(21, 20, "exclude", "folder_path", "Development/Rust"),
            rule(3, 10, "exclude", "folder_path", " / DEVELOPMENT / "),
            rule(2, 0, "exclude", "library_kind", "normal"),
            rule(1, 50, "include", "library_kind", " VAULT "),
            rule(0, 0, "readonly", "library_kind", "NORMAL"),
            rule(4, 0, "include", "library_kind", " Normal  "),
        ]);
        let tags = HashMap::from([
            (
                Uuid::from_u128(5),
                vec!["other".to_owned(), " Pinned ".to_owned()],
            ),
            (Uuid::from_u128(7), vec!["pinned".to_owned()]),
        ]);
        assert_eq!(rules.library("normal"), Projection::Include);
        assert_eq!(rules.library("vault"), Projection::Exclude);
        let projection = rules.nodes("normal", &nodes, &tags);
        assert_eq!(
            (1..=10)
                .map(|id| projection.action(Uuid::from_u128(id)))
                .collect::<Vec<_>>(),
            [
                Projection::Include,
                Projection::Exclude,
                Projection::Include,
                Projection::Include,
                Projection::Readonly,
                Projection::Exclude,
                Projection::Readonly,
                Projection::Exclude,
                Projection::Exclude,
                Projection::Include,
            ],
        );
        let vault = rules.nodes("vault", &nodes, &tags);
        assert!(
            nodes
                .iter()
                .all(|node| vault.action(node.id) == Projection::Exclude)
        );
        assert_eq!(
            ProjectionRules::new(&[]).library("normal"),
            Projection::Include
        );
        assert_eq!(Projection::Exclude.library_label(), "excluded");
        assert_eq!(Projection::Readonly.library_label(), "readonly");
    }
}
