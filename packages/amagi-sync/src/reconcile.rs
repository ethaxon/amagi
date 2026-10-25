use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use amagi_bookmarks::NodeType;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use url::Url;

use crate::{Projection, WrapperRootResolution, WrapperRootSuggestion};

pub(crate) type Tree = BTreeMap<String, TreeNode>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct TreeNode {
    pub parent: Option<String>,
    pub node_type: NodeType,
    pub title: String,
    pub url: Option<String>,
    pub url_normalized: Option<String>,
    pub index: u32,
    pub sort_key: String,
    pub projection: Projection,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct Match {
    pub remote: String,
    pub confidence: f32,
    pub reason: String,
    pub evidence: Vec<String>,
}

pub(crate) type Matches = BTreeMap<String, Match>;

pub(crate) fn children(tree: &Tree) -> BTreeMap<Option<&str>, Vec<&str>> {
    let mut children = BTreeMap::<_, Vec<_>>::new();
    for (id, node) in tree {
        children
            .entry(node.parent.as_deref())
            .or_default()
            .push(id.as_str());
    }
    for siblings in children.values_mut() {
        siblings.sort_unstable_by_key(|&id| (tree[id].index, id));
    }
    children
}

fn traversal_depths<'a>(
    children: &BTreeMap<Option<&'a str>, Vec<&'a str>>,
) -> Vec<(&'a str, usize)> {
    let mut order = Vec::new();
    let mut stack = Vec::new();
    if let Some(roots) = children.get(&None) {
        stack.extend(roots.iter().map(|&id| (id, 0)));
    }
    while let Some((id, depth)) = stack.pop() {
        order.push((id, depth));
        if let Some(children) = children.get(&Some(id)) {
            stack.extend(children.iter().map(|&id| (id, depth + 1)));
        }
    }
    order
}

#[derive(Debug)]
pub(crate) struct Fingerprint {
    pub exact: String,
    pub structure: Option<String>,
}

fn digest(value: &str) -> String {
    hex::encode(Sha256::digest(value))
}

pub(crate) fn fingerprints(tree: &Tree) -> BTreeMap<&str, Fingerprint> {
    let children = children(tree);
    fingerprints_with_children(tree, &children)
}

fn fingerprints_with_children<'a>(
    tree: &'a Tree,
    children: &BTreeMap<Option<&'a str>, Vec<&'a str>>,
) -> BTreeMap<&'a str, Fingerprint> {
    let mut hashes = BTreeMap::<_, Fingerprint>::new();
    for (id, _) in traversal_depths(children).into_iter().rev() {
        let node = &tree[id];
        let title = normalized_title(&node.title);
        let hash = match node.node_type {
            NodeType::Bookmark => Fingerprint {
                exact: digest(&format!(
                    "b|{}|{title}",
                    node.url_normalized.as_deref().unwrap_or_default()
                )),
                structure: None,
            },
            NodeType::Separator => Fingerprint {
                exact: digest("separator"),
                structure: None,
            },
            NodeType::Folder => {
                let mut parts = children
                    .get(&Some(id))
                    .into_iter()
                    .flatten()
                    .map(|&child| hashes[child].exact.as_str())
                    .collect::<Vec<_>>();
                parts.sort_unstable();
                let parts = parts.join(",");
                Fingerprint {
                    exact: digest(&format!("f|{title}|{parts}")),
                    structure: (!parts.is_empty()).then(|| digest(&format!("s|{parts}"))),
                }
            }
        };
        hashes.insert(id, hash);
    }
    hashes
}

struct Alignment<'a> {
    local: &'a Tree,
    remote: &'a Tree,
    matches: Matches,
    paired_remote: HashSet<String>,
}

impl Alignment<'_> {
    fn available(&self, local: &str, remote: &str) -> bool {
        !self.matches.contains_key(local) && !self.remote_taken(remote)
    }

    fn remote_taken(&self, id: &str) -> bool {
        self.paired_remote.contains(id)
    }

    fn pair(
        &mut self,
        local: &str,
        remote: &str,
        confidence: f32,
        reason: &str,
        evidence: Vec<String>,
    ) {
        if self.available(local, remote) {
            self.paired_remote.insert(remote.to_owned());
            self.matches.insert(
                local.to_owned(),
                Match {
                    remote: remote.to_owned(),
                    confidence,
                    reason: reason.to_owned(),
                    evidence,
                },
            );
        }
    }

    fn same_parent(&self, local: &TreeNode, remote: &TreeNode) -> bool {
        match (&local.parent, &remote.parent) {
            (None, None) => true,
            (Some(local), Some(remote)) => self
                .matches
                .get(local)
                .is_some_and(|paired| paired.remote == *remote),
            _ => false,
        }
    }
}

pub(crate) fn reconcile(
    local: &Tree,
    remote: &Tree,
    base: &Tree,
    anchors: &[(String, String)],
    initial: bool,
) -> (Matches, Option<WrapperRootSuggestion>) {
    let corroborated_parents: HashSet<_> = anchors
        .iter()
        .filter_map(|(native_id, cloud_id)| {
            let child = local.get(native_id)?;
            let other = remote.get(cloud_id).or_else(|| base.get(cloud_id))?;
            if recycled(child, other) {
                return None;
            }
            Some((child.parent.as_deref()?, other.parent.as_deref()?))
        })
        .collect();
    reconcile_with_trusted_anchors(
        local,
        remote,
        anchors.iter().filter_map(|(local_id, remote_id)| {
            let local = local.get(local_id)?;
            let remote = remote.get(remote_id);
            let base = base.get(remote_id);
            let old = remote.or(base)?;
            (local.node_type == old.node_type
                && (!recycled(local, old)
                    || (local.node_type == NodeType::Folder
                        && corroborated_parents
                            .contains(&(local_id.as_str(), remote_id.as_str())))
                    || base.is_some_and(|prior| !recycled(local, prior))))
            .then_some((local_id.as_str(), remote_id.as_str()))
        }),
        initial,
    )
}

pub(crate) fn reconcile_with_trusted_anchors<'a>(
    local: &Tree,
    remote: &Tree,
    anchors: impl IntoIterator<Item = (&'a str, &'a str)>,
    initial: bool,
) -> (Matches, Option<WrapperRootSuggestion>) {
    let mut alignment = Alignment {
        local,
        remote,
        matches: BTreeMap::new(),
        paired_remote: HashSet::new(),
    };
    for (local_id, remote_id) in anchors {
        alignment.pair(
            local_id,
            remote_id,
            1.0,
            "existing_mapping",
            vec!["existing_mapping".to_owned()],
        );
    }

    let remote_candidates = remote
        .iter()
        .filter(|(_, node)| node.projection != Projection::Exclude)
        .map(|(id, node)| (id.clone(), node.clone()))
        .collect::<Tree>();
    let mut alignment = Alignment {
        remote: &remote_candidates,
        ..alignment
    };
    let left_children = children(local);
    let right_children = children(&remote_candidates);
    match_fingerprints(&mut alignment, &left_children, &right_children);
    match_urls(&mut alignment);
    let remote_vote_ids: HashMap<&str, u32> = remote_candidates
        .keys()
        .enumerate()
        .map(|(index, id)| (id.as_str(), index as u32))
        .collect();
    let (left_votes, right_votes) = directory_votes(
        &alignment,
        &left_children,
        &right_children,
        &remote_vote_ids,
    );
    match_directories(
        &mut alignment,
        &left_children,
        &left_votes,
        &right_votes,
        initial,
    );
    let wrapper = detect_wrapper(
        local,
        &remote_candidates,
        &left_children,
        &right_children,
        &remote_vote_ids,
        &alignment.matches,
    );
    match_fuzzy(&mut alignment, &left_votes, &right_votes, wrapper.as_ref());
    (alignment.matches, wrapper)
}

fn recycled(local: &TreeNode, remote: &TreeNode) -> bool {
    local.node_type != remote.node_type
        || (local.node_type == NodeType::Folder && local.title != remote.title)
        || (local.node_type == NodeType::Bookmark
            && local.url_normalized != remote.url_normalized
            && structured_url_similarity(
                local.url.as_deref().unwrap_or_default(),
                remote.url.as_deref().unwrap_or_default(),
            ) < 0.25
            && title_similarity(&local.title, &remote.title) < 0.25)
}

fn match_fingerprints<'a>(
    alignment: &mut Alignment<'a>,
    left_children: &BTreeMap<Option<&'a str>, Vec<&'a str>>,
    right_children: &BTreeMap<Option<&'a str>, Vec<&'a str>>,
) {
    let left_hashes = fingerprints_with_children(alignment.local, left_children);
    let right_hashes = fingerprints_with_children(alignment.remote, right_children);
    let child_pairs = |left: &[&str], right: &[&str], alignment: &Alignment<'_>| {
        let mut remaining = HashMap::<_, std::collections::VecDeque<_>>::new();
        for &id in right.iter().filter(|id| !alignment.remote_taken(id)) {
            remaining
                .entry(right_hashes[id].exact.as_str())
                .or_default()
                .push_back(id);
        }
        left.iter()
            .copied()
            .filter(|id| !alignment.matches.contains_key(*id))
            .filter_map(|id| {
                let remote = remaining
                    .get_mut(left_hashes[id].exact.as_str())?
                    .pop_front()?;
                Some((id.to_owned(), remote.to_owned()))
            })
            .collect::<Vec<_>>()
    };
    let walk_pairs = |mut pending: Vec<(String, String)>,
                      alignment: &mut Alignment<'_>,
                      confidence,
                      reason: &str| {
        while let Some((local, remote)) = pending.pop() {
            if alignment.available(&local, &remote) {
                alignment.pair(&local, &remote, confidence, reason, vec![reason.to_owned()]);
            } else if alignment
                .matches
                .get(&local)
                .is_none_or(|matched| matched.remote != remote)
            {
                continue;
            }
            if let (Some(left), Some(right)) = (
                left_children.get(&Some(local.as_str())),
                right_children.get(&Some(remote.as_str())),
            ) {
                pending.extend(child_pairs(left, right, alignment));
            }
        }
    };
    for (structure, confidence, reason) in [
        (false, 0.99, "exact_subtree_hash"),
        (true, 0.96, "exact_subtree_structure_renamed"),
    ] {
        let groups = |hashes: &BTreeMap<&str, Fingerprint>| {
            let mut groups = BTreeMap::<_, Vec<_>>::new();
            for (id, hash) in hashes {
                let key = if structure {
                    hash.structure.as_ref()
                } else {
                    Some(&hash.exact)
                };
                if let Some(key) = key {
                    groups
                        .entry(key.clone())
                        .or_default()
                        .push((*id).to_owned());
                }
            }
            groups
        };
        let left = groups(&left_hashes);
        let right = groups(&right_hashes);
        for (hash, left) in left {
            if let [local] = left.as_slice()
                && let Some([remote]) = right.get(&hash).map(Vec::as_slice)
            {
                walk_pairs(
                    vec![(local.clone(), remote.clone())],
                    alignment,
                    confidence,
                    reason,
                );
            }
        }
    }

    // The bound cloud root is structural context, never a merge item. Compare its
    // child fingerprint with both the native anchor and its potential inner roots.
    let (Some(left_roots), Some(right_roots)) =
        (left_children.get(&None), right_children.get(&None))
    else {
        return;
    };
    let signature = |hashes: &BTreeMap<&str, Fingerprint>, ids: &[&str]| {
        let mut parts = ids
            .iter()
            .map(|&id| hashes[id].exact.clone())
            .collect::<Vec<_>>();
        parts.sort_unstable();
        parts
    };
    let right_signature = signature(&right_hashes, right_roots);
    let exact_children_at_root = if signature(&left_hashes, left_roots) == right_signature {
        Some(left_roots)
    } else {
        let candidates = left_roots
            .iter()
            .flat_map(|&outer| {
                std::iter::once(outer).chain(
                    left_children
                        .get(&Some(outer))
                        .into_iter()
                        .flatten()
                        .copied(),
                )
            })
            .filter(|id| !alignment.matches.contains_key(*id))
            .filter_map(|id| left_children.get(&Some(id)))
            .filter(|ids| signature(&left_hashes, ids) == right_signature)
            .collect::<Vec<_>>();
        match candidates.as_slice() {
            [inner] => Some(*inner),
            _ => None,
        }
    };
    if let Some(left) = exact_children_at_root {
        walk_pairs(
            child_pairs(left, right_roots, alignment),
            alignment,
            0.99,
            "exact_subtree_hash",
        );
    }
}

fn normalized_path(tree: &Tree, node: &TreeNode) -> Vec<String> {
    let mut segments = Vec::new();
    let mut parent = node.parent.as_deref();
    while let Some(folder) = parent.and_then(|id| tree.get(id)) {
        segments.push(normalized_title(&folder.title));
        parent = folder.parent.as_deref();
    }
    segments
}

fn normalized_path_suffix_similarity(left: &[String], right: &[String]) -> f32 {
    let length = left.len().max(right.len());
    if length == 0 {
        return 1.0;
    }
    left.iter()
        .zip(right)
        .take_while(|(left, right)| left == right)
        .count() as f32
        / length as f32
}

fn match_urls(alignment: &mut Alignment<'_>) {
    fn groups(tree: &Tree, present: impl Fn(&str) -> bool) -> BTreeMap<&str, Vec<&str>> {
        let mut groups = BTreeMap::<_, Vec<_>>::new();
        for (id, node) in tree {
            if let Some(url) = &node.url_normalized
                && !present(id)
            {
                groups.entry(url.as_str()).or_default().push(id.as_str());
            }
        }
        groups
    }
    let left = groups(alignment.local, |id| alignment.matches.contains_key(id));
    let right = groups(alignment.remote, |id| alignment.remote_taken(id));
    for (url, left) in left {
        let Some(right) = right.get(url) else {
            continue;
        };
        if let ([local], [remote]) = (left.as_slice(), right.as_slice()) {
            let local_parent = alignment.local[*local]
                .parent
                .as_deref()
                .and_then(|id| alignment.local.get(id))
                .map(|node| normalized_title(&node.title))
                .unwrap_or_default();
            let remote_parent = alignment.remote[*remote]
                .parent
                .as_deref()
                .and_then(|id| alignment.remote.get(id))
                .map(|node| normalized_title(&node.title))
                .unwrap_or_default();
            alignment.pair(
                local,
                remote,
                if local_parent == remote_parent {
                    0.98
                } else {
                    0.95
                },
                "unique_normalized_url",
                vec!["same_normalized_url".to_owned()],
            );
        } else {
            let left_paths: Vec<Vec<String>> = left
                .iter()
                .map(|&l| normalized_path(alignment.local, &alignment.local[l]))
                .collect();
            let right_paths: Vec<Vec<String>> = right
                .iter()
                .map(|&r| normalized_path(alignment.remote, &alignment.remote[r]))
                .collect();
            let weights = left
                .iter()
                .enumerate()
                .map(|(li, &l)| {
                    let local = &alignment.local[l];
                    right
                        .iter()
                        .enumerate()
                        .map(|(ri, &r)| {
                            let remote = &alignment.remote[r];
                            let score = 0.5 * title_similarity(&local.title, &remote.title)
                                + 0.5
                                    * normalized_path_suffix_similarity(
                                        &left_paths[li],
                                        &right_paths[ri],
                                    );
                            if score >= 0.85 { score } else { 0.0 }
                        })
                        .collect::<Vec<_>>()
                })
                .collect::<Vec<_>>();
            for (l, r, score) in maximum_matching(&weights) {
                alignment.pair(
                    left[l],
                    right[r],
                    score,
                    "duplicate_url_disambiguated",
                    vec![
                        "same_normalized_url".to_owned(),
                        format!("title_and_path_similarity:{score:.2}"),
                    ],
                );
            }
        }
    }
}

type Votes<'a> = HashMap<&'a str, Vec<u32>>;

fn descendant_votes<'a>(
    children: &BTreeMap<Option<&'a str>, Vec<&'a str>>,
    mut vote: impl FnMut(&'a str) -> Option<u32>,
) -> Votes<'a> {
    let mut votes = HashMap::<&'a str, Vec<u32>>::new();
    for (id, _) in traversal_depths(children).into_iter().rev() {
        let mut collected = Vec::new();
        if let Some(own) = vote(id) {
            collected.push(own);
        }
        if let Some(direct_children) = children.get(&Some(id)) {
            for &child in direct_children {
                if let Some(child_votes) = votes.get(child) {
                    collected.extend_from_slice(child_votes);
                }
            }
        }
        if !collected.is_empty() {
            collected.sort_unstable();
            collected.dedup();
            votes.insert(id, collected);
        }
    }
    votes
}

fn directory_votes<'a>(
    alignment: &Alignment<'a>,
    left_children: &BTreeMap<Option<&'a str>, Vec<&'a str>>,
    right_children: &BTreeMap<Option<&'a str>, Vec<&'a str>>,
    remote_vote_ids: &HashMap<&'a str, u32>,
) -> (Votes<'a>, Votes<'a>) {
    let mut next_local_vote = remote_vote_ids.len() as u32;
    let left = descendant_votes(left_children, |id| {
        (alignment.local[id].node_type == NodeType::Bookmark).then(|| {
            alignment
                .matches
                .get(id)
                .and_then(|m| remote_vote_ids.get(m.remote.as_str()).copied())
                .unwrap_or_else(|| {
                    let assigned = next_local_vote;
                    next_local_vote += 1;
                    assigned
                })
        })
    });
    let right = descendant_votes(right_children, |id| {
        (alignment.remote[id].node_type == NodeType::Bookmark).then(|| remote_vote_ids[id])
    });
    (left, right)
}

fn match_directories<'a>(
    alignment: &mut Alignment<'a>,
    left_children: &BTreeMap<Option<&'a str>, Vec<&'a str>>,
    left_votes: &Votes<'a>,
    right_votes: &Votes<'a>,
    initial: bool,
) {
    let mut right_folders: Vec<(&str, &TreeNode, usize)> = Vec::new();
    let mut inv_index: HashMap<u32, Vec<usize>> = HashMap::new();
    for (r, remote) in alignment.remote {
        if remote.node_type != NodeType::Folder || alignment.remote_taken(r) {
            continue;
        }
        let Some(r_votes) = right_votes.get(r.as_str()) else {
            continue;
        };
        if r_votes.is_empty() {
            continue;
        }
        let folder_idx = right_folders.len();
        right_folders.push((r.as_str(), remote, r_votes.len()));
        for &vote_id in r_votes {
            inv_index.entry(vote_id).or_default().push(folder_idx);
        }
    }

    let left_depths = traversal_depths(left_children);
    let mut candidates = Vec::new();
    let mut common_counts: HashMap<usize, usize> = HashMap::new();
    for (l, depth) in left_depths {
        if alignment.local[l].node_type != NodeType::Folder || alignment.matches.contains_key(l) {
            continue;
        }
        let Some(l_votes) = left_votes.get(l) else {
            continue;
        };
        if l_votes.is_empty() {
            continue;
        }
        common_counts.clear();
        for &vote_id in l_votes {
            if let Some(folders) = inv_index.get(&vote_id) {
                for &folder_idx in folders {
                    *common_counts.entry(folder_idx).or_insert(0) += 1;
                }
            }
        }
        let l_len = l_votes.len();
        for (&folder_idx, &common) in &common_counts {
            let (r, remote, r_len) = right_folders[folder_idx];
            let jaccard = common as f32 / (l_len + r_len - common) as f32;
            let containment = common as f32 / l_len.min(r_len) as f32;
            let title = title_similarity(&alignment.local[l].title, &remote.title);
            let vote = 0.65 * jaccard + 0.25 * containment + 0.10 * title;
            if vote >= 0.85 && (!initial || l_len >= 2 || title >= 0.70) {
                candidates.push((l, r, depth, vote, jaccard, containment));
            }
        }
    }
    candidates.sort_by(|a, b| {
        b.4.total_cmp(&a.4)
            .then(b.2.cmp(&a.2))
            .then(b.3.total_cmp(&a.3))
            .then(a.0.cmp(b.0))
            .then(a.1.cmp(b.1))
    });
    for (l, r, _, score, jaccard, containment) in candidates {
        alignment.pair(
            l,
            r,
            score.min(0.98),
            "directory_majority_vote",
            vec![
                format!("weighted_jaccard:{jaccard:.2}"),
                format!("containment:{containment:.2}"),
            ],
        );
    }
}

fn detect_wrapper<'a>(
    local: &'a Tree,
    remote: &'a Tree,
    local_children: &BTreeMap<Option<&'a str>, Vec<&'a str>>,
    remote_children: &BTreeMap<Option<&'a str>, Vec<&'a str>>,
    remote_vote_ids: &HashMap<&'a str, u32>,
    matches: &Matches,
) -> Option<WrapperRootSuggestion> {
    let remote_roots = remote_children.get(&None)?;
    let mut is_remote_root = vec![false; remote_vote_ids.len()];
    for &root_id in remote_roots {
        if let Some(&vote_id) = remote_vote_ids.get(root_id) {
            is_remote_root[vote_id as usize] = true;
        }
    }
    let votes = descendant_votes(local_children, |id| {
        matches
            .get(id)
            .and_then(|m| remote_vote_ids.get(m.remote.as_str()).copied())
    });
    let coverage = |id| -> (usize, f32, f32) {
        let Some(v) = votes.get(id) else {
            return (0, 0.0, 0.0);
        };
        let count = v.len();
        let roots = v
            .iter()
            .filter(|&&vote_id| is_remote_root[vote_id as usize])
            .count();
        (
            count,
            count as f32 / remote.len() as f32,
            roots as f32 / remote_roots.len() as f32,
        )
    };
    local_children
        .get(&None)?
        .iter()
        .filter_map(|&wrapper| {
            if local[wrapper].node_type != NodeType::Folder || matches.contains_key(wrapper) {
                return None;
            }
            let inner = local_children
                .get(&Some(wrapper))?
                .iter()
                .copied()
                .filter(|&id| local[id].node_type == NodeType::Folder && !matches.contains_key(id))
                .filter(|&id| coverage(id).2 >= 0.8)
                .max_by_key(|&id| coverage(id).0)
                .unwrap_or(wrapper);
            let (count, ratio, roots) = coverage(inner);
            (count >= 2 && ratio >= 0.8 && roots >= 0.8).then(|| WrapperRootSuggestion {
                suggestion_id: format!("wrapper:{wrapper}"),
                wrapper_external_id: wrapper.to_owned(),
                wrapper_title: local[wrapper].title.clone(),
                inner_external_id: inner.to_owned(),
                covered_node_count: count,
                coverage_ratio: ratio,
                resolution: WrapperRootResolution::Pending,
            })
        })
        .max_by_key(|suggestion| suggestion.covered_node_count)
}

fn match_fuzzy<'a>(
    alignment: &mut Alignment<'a>,
    left_votes: &Votes<'a>,
    right_votes: &Votes<'a>,
    wrapper: Option<&WrapperRootSuggestion>,
) {
    let left = alignment
        .local
        .iter()
        .filter(|(id, _)| {
            !alignment.matches.contains_key(*id)
                && wrapper
                    .is_none_or(|w| **id != w.wrapper_external_id && **id != w.inner_external_id)
        })
        .collect::<Vec<_>>();
    let right = alignment
        .remote
        .iter()
        .filter(|(id, _)| !alignment.remote_taken(id))
        .collect::<Vec<_>>();
    let right_urls = right
        .iter()
        .map(|(_, node)| node.url.as_deref().and_then(StructuredUrl::parse))
        .collect::<Vec<_>>();
    let mut by_host = HashMap::<_, Vec<_>>::new();
    let mut by_parent = HashMap::<_, Vec<_>>::new();
    let mut folder_inv_index: HashMap<u32, Vec<usize>> = HashMap::new();
    let mut right_folder_vote_lens: HashMap<usize, usize> = HashMap::new();
    for (index, (remote_id, node)) in right.iter().enumerate() {
        match node.node_type {
            NodeType::Bookmark => {
                if let Some(url) = &right_urls[index] {
                    by_host.entry(url.host.as_str()).or_default().push(index);
                }
                by_parent
                    .entry(node.parent.as_deref())
                    .or_default()
                    .push(index);
            }
            NodeType::Folder => {
                if let Some(r_votes) = right_votes.get(remote_id.as_str())
                    && !r_votes.is_empty()
                {
                    right_folder_vote_lens.insert(index, r_votes.len());
                    for &vote_id in r_votes {
                        folder_inv_index.entry(vote_id).or_default().push(index);
                    }
                }
            }
            NodeType::Separator => {}
        }
    }
    let mut edges = Vec::new();
    let mut evidence = HashMap::new();
    let mut common_counts: HashMap<usize, usize> = HashMap::new();
    for (l, (id, local)) in left.iter().enumerate() {
        match local.node_type {
            NodeType::Folder => {
                // Score is 0.65 * jaccard + 0.25 * title + 0.10 * parent, which can only
                // reach 0.65 when jaccard > 0 (at least one shared descendant vote).
                let Some(l_votes) = left_votes.get(id.as_str()) else {
                    continue;
                };
                if l_votes.is_empty() {
                    continue;
                }
                common_counts.clear();
                for &vote_id in l_votes {
                    if let Some(indices) = folder_inv_index.get(&vote_id) {
                        for &r in indices {
                            *common_counts.entry(r).or_insert(0) += 1;
                        }
                    }
                }
                let l_len = l_votes.len();
                for (&r, &common) in &common_counts {
                    let (_, remote) = right[r];
                    let r_len = right_folder_vote_lens[&r];
                    let jaccard = common as f32 / (l_len + r_len - common) as f32;
                    let same_parent = alignment.same_parent(local, remote);
                    let title = title_similarity(&local.title, &remote.title);
                    let parent = f32::from(u8::from(same_parent));
                    let score = 0.65 * jaccard + 0.25 * title + 0.10 * parent;
                    if score >= 0.65 {
                        let mut labels = vec![format!("title_similarity:{title:.2}")];
                        if !same_parent {
                            labels.push("moved_folder".to_owned());
                        }
                        labels.push(format!("weighted_jaccard:{jaccard:.2}"));
                        edges.push((l, r, score));
                        evidence.insert((l, r), ("fuzzy_folder_similarity", labels));
                    }
                }
            }
            NodeType::Bookmark => {
                let local_url = local.url.as_deref().and_then(StructuredUrl::parse);
                let host = local_url
                    .as_ref()
                    .and_then(|u| by_host.get(u.host.as_str()));
                let parent = match &local.parent {
                    None => by_parent.get(&None),
                    Some(parent) => alignment
                        .matches
                        .get(parent)
                        .and_then(|m| by_parent.get(&Some(m.remote.as_str()))),
                };
                let candidates: Vec<usize> = host
                    .into_iter()
                    .chain(parent)
                    .flatten()
                    .copied()
                    .collect::<BTreeSet<_>>()
                    .into_iter()
                    .collect();
                for r in candidates {
                    let (_, remote) = right[r];
                    let same_parent = alignment.same_parent(local, remote);
                    let title = title_similarity(&local.title, &remote.title);
                    let mut labels = vec![format!("title_similarity:{title:.2}")];
                    if !same_parent {
                        labels.push("moved_folder".to_owned());
                    }
                    let parent = f32::from(u8::from(same_parent));
                    let mut url_score = 0.0;
                    if let Some((local_parsed, remote_parsed)) =
                        local_url.as_ref().zip(right_urls[r].as_ref())
                        && local_parsed.host == remote_parsed.host
                    {
                        labels.push(format!("same_host:{}", local_parsed.host));
                        url_score = local_parsed.similarity(remote_parsed);
                    }
                    let score = 0.55 * url_score + 0.30 * title + 0.15 * parent;
                    if score >= 0.65 {
                        edges.push((l, r, score));
                        evidence.insert((l, r), ("fuzzy_url_title_similarity", labels));
                    }
                }
            }
            NodeType::Separator => continue,
        }
    }
    for (l, r, score) in match_components(left.len(), right.len(), &edges) {
        let (reason, labels) = evidence.remove(&(l, r)).expect("matched edge has evidence");
        alignment.pair(left[l].0, right[r].0, score.min(0.89), reason, labels);
    }
}

fn normalized_title(title: &str) -> String {
    title
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn title_similarity(left: &str, right: &str) -> f32 {
    let left = normalized_title(left);
    let right = normalized_title(right);
    if left == right {
        return 1.0;
    }
    let tokens_left = left
        .split(|c: char| !c.is_alphanumeric())
        .filter(|token| !token.is_empty())
        .collect::<HashSet<_>>();
    let tokens_right = right
        .split(|c: char| !c.is_alphanumeric())
        .filter(|token| !token.is_empty())
        .collect::<HashSet<_>>();
    let words = jaccard(&tokens_left, &tokens_right);
    let left = left.chars().collect::<Vec<_>>();
    let right = right.chars().collect::<Vec<_>>();
    let mut row = (0..=right.len()).collect::<Vec<_>>();
    for (i, l) in left.iter().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, r) in right.iter().enumerate() {
            let old = row[j + 1];
            row[j + 1] = (row[j] + 1)
                .min(old + 1)
                .min(diagonal + usize::from(l != r));
            diagonal = old;
        }
    }
    words.max(1.0 - row[right.len()] as f32 / left.len().max(right.len()) as f32)
}

fn jaccard<T: Eq + std::hash::Hash>(left: &HashSet<T>, right: &HashSet<T>) -> f32 {
    let common = left.intersection(right).count();
    let total = left.len() + right.len() - common;
    if total == 0 {
        1.0
    } else {
        common as f32 / total as f32
    }
}

struct StructuredUrl {
    scheme: String,
    host: String,
    port: Option<u16>,
    path: Vec<String>,
    query: HashSet<(String, String)>,
    fragment: Option<String>,
}

impl StructuredUrl {
    fn parse(value: &str) -> Option<Self> {
        let url = Url::parse(value).ok()?;
        let host = url.host_str()?;
        Some(Self {
            scheme: url.scheme().to_owned(),
            host: host.strip_prefix("www.").unwrap_or(host).to_lowercase(),
            port: url.port(),
            path: url
                .path_segments()?
                .filter(|segment| !segment.is_empty())
                .map(str::to_owned)
                .collect(),
            query: url
                .query_pairs()
                .filter(|(key, _)| {
                    let key = key.to_ascii_lowercase();
                    !key.starts_with("utm_") && !matches!(key.as_str(), "fbclid" | "gclid" | "ref")
                })
                .map(|(key, value)| (key.into_owned(), value.into_owned()))
                .collect(),
            fragment: url.fragment().map(str::to_owned),
        })
    }

    fn similarity(&self, other: &Self) -> f32 {
        if self.host != other.host {
            return 0.0;
        }
        let count = self.path.len().max(other.path.len());
        let weight = |index| {
            1.0 + if index == count.saturating_sub(1) {
                2.0
            } else {
                0.0
            } + if index == 0 { 1.0 } else { 0.0 }
        };
        let path = if count == 0 {
            1.0
        } else {
            self.path
                .iter()
                .zip(&other.path)
                .enumerate()
                .filter(|(_, (l, r))| l == r)
                .map(|(i, _)| weight(i))
                .sum::<f32>()
                / (0..count).map(weight).sum::<f32>()
        };
        let host =
            0.30 - if self.scheme == other.scheme
                || matches!(
                    (self.scheme.as_str(), other.scheme.as_str()),
                    ("http", "https") | ("https", "http")
                ) {
                0.0
            } else {
                0.05
            } - if self.port == other.port { 0.0 } else { 0.05 };
        host + 0.50 * path
            + 0.15 * jaccard(&self.query, &other.query)
            + if self.fragment == other.fragment {
                0.05
            } else {
                0.0
            }
    }
}

fn structured_url_similarity(left: &str, right: &str) -> f32 {
    if left == right {
        return 1.0;
    }
    StructuredUrl::parse(left)
        .zip(StructuredUrl::parse(right))
        .map_or(0.0, |(l, r)| l.similarity(&r))
}

const HUNGARIAN_VERTEX_CAP: usize = 128;

fn greedy_matching(mut edges: Vec<(usize, usize, f32)>) -> Vec<(usize, usize, f32)> {
    edges.retain(|&(_, _, weight)| weight > 0.0);
    edges.sort_by(|a, b| b.2.total_cmp(&a.2).then(a.0.cmp(&b.0)).then(a.1.cmp(&b.1)));
    let mut used_left = HashSet::new();
    let mut used_right = HashSet::new();
    let mut matched = Vec::new();
    for (l, r, weight) in edges {
        if used_left.insert(l) {
            if used_right.insert(r) {
                matched.push((l, r, weight));
            } else {
                used_left.remove(&l);
            }
        }
    }
    matched
}

fn match_components(
    left_count: usize,
    right_count: usize,
    edges: &[(usize, usize, f32)],
) -> Vec<(usize, usize, f32)> {
    let mut left_edges = vec![Vec::new(); left_count];
    let mut right_edges = vec![Vec::new(); right_count];
    for &(l, r, weight) in edges {
        left_edges[l].push((r, weight));
        right_edges[r].push(l);
    }
    let mut seen_left = vec![false; left_count];
    let mut seen_right = vec![false; right_count];
    let mut matches = Vec::new();
    for start in 0..left_count {
        if seen_left[start] || left_edges[start].is_empty() {
            continue;
        }
        let mut left = Vec::new();
        let mut right = Vec::new();
        let mut pending = vec![start];
        while let Some(l) = pending.pop() {
            if std::mem::replace(&mut seen_left[l], true) {
                continue;
            }
            left.push(l);
            for &(r, _) in &left_edges[l] {
                if !std::mem::replace(&mut seen_right[r], true) {
                    right.push(r);
                    pending.extend(&right_edges[r]);
                }
            }
        }
        if left.len() > HUNGARIAN_VERTEX_CAP || right.len() > HUNGARIAN_VERTEX_CAP {
            let mut component_edges = Vec::new();
            for &l in &left {
                for &(r, weight) in &left_edges[l] {
                    if weight > 0.0 {
                        component_edges.push((l, r, weight));
                    }
                }
            }
            matches.extend(greedy_matching(component_edges));
            continue;
        }
        left.sort_unstable();
        right.sort_unstable();
        let weights = left
            .iter()
            .map(|&l| {
                let mut row = vec![0.0; right.len()];
                for &(r, weight) in &left_edges[l] {
                    row[right
                        .binary_search(&r)
                        .expect("neighbor belongs to component")] = weight;
                }
                row
            })
            .collect::<Vec<_>>();
        matches.extend(
            maximum_matching(&weights)
                .into_iter()
                .map(|(l, r, weight)| (left[l], right[r], weight)),
        );
    }
    matches
}

// The rectangular Hungarian algorithm assigns zero-weight edges as dummy matches.
fn maximum_matching(weights: &[Vec<f32>]) -> Vec<(usize, usize, f32)> {
    let columns = weights.first().map_or(0, Vec::len);
    if columns == 0 {
        return Vec::new();
    }
    if weights.len() > HUNGARIAN_VERTEX_CAP || columns > HUNGARIAN_VERTEX_CAP {
        let mut edges = Vec::new();
        for (l, row) in weights.iter().enumerate() {
            for (r, &weight) in row.iter().enumerate() {
                if weight > 0.0 {
                    edges.push((l, r, weight));
                }
            }
        }
        return greedy_matching(edges);
    }
    let transposed = weights.len() > columns;
    let rows = weights.len().min(columns);
    let columns = weights.len().max(columns);
    let weight = |i: usize, j: usize| {
        if transposed {
            weights[j][i]
        } else {
            weights[i][j]
        }
    };
    let mut u = vec![0.0_f64; rows + 1];
    let mut v = vec![0.0_f64; columns + 1];
    let mut assigned = vec![0; columns + 1];
    let mut previous = vec![0; columns + 1];
    for row in 1..=rows {
        assigned[0] = row;
        let mut column = 0;
        let mut distance = vec![f64::INFINITY; columns + 1];
        let mut used = vec![false; columns + 1];
        loop {
            used[column] = true;
            let active = assigned[column];
            let mut delta = f64::INFINITY;
            let mut next = 0;
            for candidate in 1..=columns {
                if used[candidate] {
                    continue;
                }
                let reduced =
                    -f64::from(weight(active - 1, candidate - 1)) - u[active] - v[candidate];
                if reduced < distance[candidate] {
                    distance[candidate] = reduced;
                    previous[candidate] = column;
                }
                if distance[candidate] < delta {
                    delta = distance[candidate];
                    next = candidate;
                }
            }
            for j in 0..=columns {
                if used[j] {
                    u[assigned[j]] += delta;
                    v[j] -= delta;
                } else {
                    distance[j] -= delta;
                }
            }
            column = next;
            if assigned[column] == 0 {
                break;
            }
        }
        while column != 0 {
            let parent = previous[column];
            assigned[column] = assigned[parent];
            column = parent;
        }
    }
    assigned
        .into_iter()
        .enumerate()
        .skip(1)
        .filter_map(|(column, row)| {
            let row = row.checked_sub(1)?;
            let column = column - 1;
            let score = weight(row, column);
            let (left, right) = if transposed {
                (column, row)
            } else {
                (row, column)
            };
            (score > 0.0).then_some((left, right, score))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(kind: NodeType, title: &str, url: Option<&str>, parent: Option<&str>) -> TreeNode {
        TreeNode {
            parent: parent.map(str::to_owned),
            node_type: kind,
            title: title.to_owned(),
            url: url.map(str::to_owned),
            url_normalized: url.map(str::to_owned),
            index: 0,
            sort_key: "V".to_owned(),
            projection: Projection::Include,
        }
    }

    #[test]
    fn duplicate_normalized_urls_are_matched_by_folder() {
        let tree = |docs_id: &str, work_id: &str| {
            let mut tree = Tree::new();
            for (id, parent, title, url) in [
                (docs_id, "docs", "Documentation", "https://example.test/"),
                (work_id, "work", "Workspace", "HTTPS://EXAMPLE.TEST:443/"),
            ] {
                tree.insert(parent.into(), node(NodeType::Folder, title, None, None));
                let mut bookmark = node(NodeType::Bookmark, "Reference", Some(url), Some(parent));
                bookmark.url_normalized = Some("https://example.test/".into());
                tree.insert(id.into(), bookmark);
            }
            tree
        };
        let mut local = tree("2", "1");
        for parent in ["docs", "work"] {
            let url = format!("https://{parent}-extra.test/");
            local.insert(
                format!("{parent}-extra"),
                node(NodeType::Bookmark, "Local only", Some(&url), Some(parent)),
            );
        }
        let remote = tree("a", "b");
        let (matches, _) = reconcile(&local, &remote, &Tree::new(), &[], true);
        for (id, expected) in [("2", "a"), ("1", "b")] {
            assert_eq!(matches[id].remote, expected);
            assert_eq!(matches[id].reason, "duplicate_url_disambiguated");
        }
        assert_eq!(matches.len(), remote.len());
        assert!(!matches.contains_key("docs-extra"));
        assert!(!matches.contains_key("work-extra"));
    }

    #[test]
    fn url_similarity_uses_host_path_and_semantic_query() {
        let original = "https://www.example.com/docs/topic?a=1#link";
        assert!(
            (structured_url_similarity(
                original,
                "http://example.com/docs/topic?utm_source=mail&a=1#link"
            ) - 1.0)
                .abs()
                < 0.0001
        );
        assert_eq!(
            structured_url_similarity(original, "https://other.test/docs/topic?a=1#link"),
            0.0
        );
        assert!(
            structured_url_similarity(original, "https://example.com/docs/other?a=1#link")
                < structured_url_similarity(original, "https://example.com/api/topic?a=1#link")
        );
        assert!(
            structured_url_similarity(original, "https://example.com/docs/topic?a=2#link") < 0.9
        );
        assert!(
            structured_url_similarity(original, "https://example.com:8443/docs/topic?a=1#link")
                < 1.0
        );
    }

    #[test]
    fn fingerprints_ignore_order_and_path_but_distinguish_structure_and_title() {
        let tree = |folder, parent, index| {
            BTreeMap::from([
                (
                    "folder".to_owned(),
                    node(NodeType::Folder, folder, None, parent),
                ),
                (
                    "leaf".to_owned(),
                    TreeNode {
                        index,
                        ..node(
                            NodeType::Bookmark,
                            " Example  Title ",
                            Some("https://example.test/"),
                            Some("folder"),
                        )
                    },
                ),
                ("bar".to_owned(), node(NodeType::Folder, "Bar", None, None)),
            ])
        };
        let before = tree("Folder", None, 0);
        let after = tree("Renamed", Some("bar"), 7);
        let left = fingerprints(&before);
        let right = fingerprints(&after);
        assert_eq!(left["leaf"].exact, right["leaf"].exact);
        assert_eq!(left["folder"].structure, right["folder"].structure);
        assert_ne!(left["folder"].exact, right["folder"].exact);
        assert!(left["bar"].structure.is_none());
    }

    #[test]
    fn hungarian_beats_greedy_and_supports_rectangular_components() {
        let matches =
            match_components(4, 3, &[(0, 0, 0.95), (0, 1, 0.8), (1, 0, 0.8), (3, 2, 0.7)]);
        assert_eq!(matches, [(1, 0, 0.8), (0, 1, 0.8), (3, 2, 0.7)]);
        assert_eq!(
            maximum_matching(&[vec![0.4], vec![0.9], vec![0.0]]),
            [(1, 0, 0.9)]
        );
    }

    #[test]
    fn large_component_falls_back_to_deterministic_greedy_matching() {
        let count = HUNGARIAN_VERTEX_CAP + 40;
        let mut edges = Vec::new();
        for i in 0..count {
            edges.push((i, i, 0.95));
            edges.push((i, (i + 1) % count, 0.75));
        }
        let forward = match_components(count, count, &edges);
        edges.reverse();
        let reversed = match_components(count, count, &edges);
        assert_eq!(forward.len(), count);
        assert_eq!(forward, reversed);
        for (idx, &(l, r, weight)) in forward.iter().enumerate() {
            assert_eq!((l, r), (idx, idx));
            assert!((weight - 0.95).abs() < 1e-6);
        }
    }

    #[test]
    fn wrapper_prefers_the_inner_root_and_detects_direct_wrapping() {
        let remote = BTreeMap::from([
            (
                "one".to_owned(),
                node(NodeType::Bookmark, "One", Some("https://one.test/"), None),
            ),
            (
                "two".to_owned(),
                node(NodeType::Bookmark, "Two", Some("https://two.test/"), None),
            ),
        ]);
        for separate_inner in [true, false] {
            let mut local = remote.clone();
            let container = if separate_inner { "inner" } else { "wrapper" };
            for value in local.values_mut() {
                value.parent = Some(container.to_owned());
            }
            local.insert(
                "wrapper".to_owned(),
                node(NodeType::Folder, "Wrapper", None, None),
            );
            if separate_inner {
                local.insert(
                    "inner".to_owned(),
                    node(NodeType::Folder, "Inner", None, Some("wrapper")),
                );
            }
            let (matches, wrapper) = reconcile(&local, &remote, &Tree::new(), &[], true);
            assert_eq!(matches.len(), 2);
            let wrapper = wrapper.unwrap();
            assert_eq!(wrapper.inner_external_id, container);
            assert_eq!(wrapper.covered_node_count, 2);
            assert_eq!(wrapper.coverage_ratio, 1.0);
        }
    }
}
