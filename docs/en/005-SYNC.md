# 005-SYNC

## 1. Document Purpose

A peer identifies a sync participant. Each preview reads the complete local subtree and current cloud projection. Changing the bound spoke invalidates outstanding plans, native ID mappings and active acknowledged pairs in the same transaction. The peer ID, cloud progress cursors and historical plans survive. The next preview matches the two current trees from scratch.

This document defines amagi's sync model, sync protocol, conflict handling, projection rules, and implementation suggestions.
This is one of the most critical documents in the entire system.

Related documents:

- Architecture: `000-OVERVIEW.md`
- Domain Model: `002-DOMAIN-MODEL.md`
- API: `004-API.md`
- Browser Adapters: `006-BROWSER-ADAPTERS.md`

---

### Planning from a peer tree

Select or create a peer, decode its current input into a tree and select a direction and subtree. The sync planner compares the peer tree with current cloud facts, presents the preview and records conflict decisions. Confirmation applies the cloud changes. Adapters consume the resulting local operations or serialize the peer tree. A download records no observation of the destination. A fresh read of the ordered tree can confirm the result.

## 2. Sync Design Principles

### 2.1 Cloud as Source of Truth

The browser's local bookmark tree is only a projection.
The goal of sync is to gradually align the local state with what the target should see from the cloud, not to give any single local endpoint the final say.

### 2.2 Sync is Projection, Not Mirroring

Different spokes / browsers can see different content.
Therefore:

- A missing local folder does not necessarily mean it was deleted in the cloud
- A folder existing in the cloud does not necessarily need to be delivered to the current target

### 2.3 Manual Sync First

The default workflow snapshots a bound browser subtree, previews the merge, resolves hard conflicts, confirms apply, and acknowledges successful browser operations.

### 2.4 Revisions, cursors, and merge bases

The revision feed exposes cloud changes. The cursor records the client's acknowledged library clock. Each binding stores its own acknowledged base for three-way merge.

### 2.5 Conflict is an Explicit Object

Conflicts are not logs; they are displayable and actionable domain objects.

---

## 3. Sync Participants

### 3.1 Source of Truth

Cloud library + revisions.

### 3.2 Target

A specific SyncPeer.
It is described by:

- spoke
- platform
- browser family
- capabilities
- matched profile

### 3.3 Sync Profile

Defines how the target should sync:

- mode
- direction
- conflict policy
- target selectors
- include/exclude/readonly rules

Profile constraints:

- The sync profile API guarantees each user has at least one enabled manual profile
- The session selects `selectedProfile` from cloud configuration. Saving a preset captures the actual profile used by the plan.

---

## 4. Sync Modes

### 4.1 Manual

Restoring a preview requires a reference to the exact plan. Check its binding, scope, direction, exclusions, replacement intent, write policy, cloud revision, status and expiry. Local sync rereads bookmarks and checks the observation digest. A file plan identifies the submitted input by plan ID. Selecting another file or changing format requires a new preview. Files and handles stay out of the view session. Restoration never applies a plan. Applied plans remain available for download and readback verification.

Preferred mode.
Only executes preview/apply when the user explicitly acts.

### 4.2 Scheduled

Scheduled tasks run every 5–1440 minutes, defaulting to 30. A manual run lets the user adjust the scope and confirm the preview. Saving its binding, profile, direction and exclusions as a preset lets the background compare the current subtrees using the same rules. With automatic application enabled, the alarm may commit a ready plan with no outstanding decisions and acknowledge the result through the same writeback path.

### 4.3 Auto

Near real-time automatic sync.
Not recommended for default enablement in the first stage; the UI/API does not allow creating this mode.

---

## 5. Sync Directions

### 5.1 Pull-only

Only pulls from the cloud and applies locally.

### 5.2 Push-only

Only sends local changes to the cloud.
Rare, but may be useful during import phase.

### 5.3 Bidirectional

Bidirectional sync.
Still recommended to explicitly confirm via preview/apply.

---

## 6. Projection Rules

### 6.1 Rule Inputs

Rule matching dimensions include:

- target attributes
  - platform
  - spoke_type
  - spoke_id
  - browser_family
  - peer_id
- content attributes
  - library kind
  - folder id
  - folder path
  - tag

In the sync profile API, JSON field names use camelCase such as `matcherType` / `matcherValue`, but matcher canonical values still use:

- `library_kind`
- `folder_id`
- `folder_path`
- `tag`

### 6.2 Rule Actions

- `include`
- `exclude`
- `readonly`

### 6.3 Evaluation

When no profile is specified, the server matches enabled manual and scheduled profiles. Every populated field on a target must match. UUIDs compare exactly. Text comparisons trim whitespace and fold ASCII case. The weights are 100 for `peer_id`, 40 for `spoke_id`, 20 for `browser_family`, 10 for `platform`, and 5 for `spoke_type`. Each target's weights are added together. Each profile gets its highest matching score. Profiles without targets match at zero. Higher scores win, with ties broken by `created_at ASC, id ASC`. If no profile matches, the server uses the default manual profile.

Normal libraries default to `include`. Library-level projection applies only `library_kind` rules. Node projection walks the tree from the root and includes tombstones so it can evaluate delete and restore revisions. Rules run in `rule_order ASC, created_at ASC, id ASC` order, with the last matching rule determining the action.

- `library_kind` matches the library kind.
- `folder_id` matches the node's own UUID or an ancestor's UUID.
- `folder_path` matches the node's or an ancestor's full folder path or slash-delimited prefix. The root's path is empty. Folder titles are trimmed, folded to ASCII lowercase, and joined by `/`. Bookmarks and separators inherit the containing folder's path. The rule value uses the same normalization and strips leading and trailing slashes.
- `tag` matches an entry in the current node's `bookmark_meta.tags`. Both values are trimmed and compared using ASCII case folding.

Vault libraries are always excluded. Rule overrides cannot include them. A newly created default profile has `include library_kind:normal` and `exclude library_kind:vault`.

The sync profile simulator uses the same ordered projection rules and tags to explain each live node, including the winning rule and matcher. It can report the selected profile for an owned client and returns no Vault nodes, tags, or counts.

### 6.4 Preview projection

Manual sync, scans and automatic sync share preview computation. Browser and file inputs pin the expected peer and cloud root to guard against a changed binding.

Preview reconciles the browser snapshot with the projected cloud subtree. Direction and rule actions gate the resulting operations, including writes to nodes and their target parents. The plan exposes projection violations as merge conflicts.

---

## 7. Sync Data Model

### 7.1 Cloud revisions and cursor

`node_revisions` records ordered library changes. `sync_cursors` records the acknowledged clock for each peer and library. It reports progress and cannot establish that a peer still contains a previous snapshot.

### 7.2 Bindings and plans

`sync_peer_bindings` pairs a native browser anchor with a folder in a normal library. `sync_binding_observations` stores each binding's last acknowledged pairs. `sync_merge_plans` stores the two snapshots, acknowledged base, decisions, computed operations, and apply and ack results. See the [database schema](003-DATABASE.md#59-sync_merge_plans).

### 7.3 Node identity and mappings

`peer_node_mappings` links cloud UUIDs to native IDs per sync peer. Apply returns known mappings and mappings for cloud creates. The adapter reports native IDs allocated by browser creates, and acknowledgement reconciles mappings against the final snapshot.

---

## 8. Standard Sync Flow

### 8.1 Registration and session

Register the sync peer and start a session to discover the selected profile and available normal libraries. Select an existing binding or pair a browser anchor with a cloud folder.

### 8.2 Reconcile and apply

1. Snapshot the descendants of the bound browser anchor and submit them to `POST /api/v1/sync/preview`.
2. Review the persisted plan. Submit item, wrapper, or bulk decisions to `POST /api/v1/sync/plans/{planId}/resolve` as needed.
3. Confirm a ready plan at `POST /api/v1/sync/plans/{planId}/apply`. The server commits cloud changes through the bookmark transaction boundary.
4. Apply the returned operations to the browser and snapshot the final subtree.
5. Submit the final snapshot, mappings from browser creates, and the returned clock to `POST /api/v1/sync/plans/{planId}/ack`.

Independent edits can converge and restored bookmarks can acquire new native IDs. Both cases may require new acknowledged pairs with zero bookmark operations. Read-only scans store no plan. Automatic sync saves and executes the same comparison only when no decisions remain and operations or new acknowledged pairs are needed. Only acknowledgement updates the confirmed pairs. See the [Sync API](004-API.md#54-subtree-reconciliation).

---

## 9. Subtree Reconciliation and Apply

A binding selects a browser anchor and a cloud folder. Each preview compares the local subtree and current projected cloud subtree. After the first successful ack with paired nodes, their acknowledged local and cloud states form the base for incremental comparisons. Bindings on different clients keep independent bases, even when they share a cloud subtree.

### 9.1 Four matching passes

1. Anchor by established browser mappings and acknowledged pairs. A node type mismatch or strong evidence that a native ID was recycled sets the pair aside.
2. Match exact Merkle fingerprints of content and child subtrees. A content-identical subtree can also match when its folder title changes.
3. Match unique normalized URLs, disambiguate duplicate URLs with title and folder paths, and let aligned descendant bookmarks vote for moved or renamed directories. Detect an unmatched outer folder or inner root that covers at least 80% of the cloud subtree and direct roots, with at least two covered nodes.
4. Score remaining candidates using URL structure, title, mapped parents, and shared descendants. Solve one-to-one assignments with maximum-weight matching over connected candidate sets. Fuzzy matches score at least 0.65 and appear as suggestions below 0.90 unless stronger conflict or wrapper handling applies.

Wrapper detection produces one top-level suggestion and folds aligned descendants into the automatic tier where appropriate. Leaving it pending uses the inner folder for the merge while preserving the physical wrapper. `reanchor_to_inner_root` saves the inner folder as the binding anchor. `sync_wrapper_to_cloud` creates the browser-side wrapper structure in the cloud and `flatten_wrapper_locally` removes the local wrapper after relocating its contents. The latter two require write access in the respective sync direction.

### 9.2 Three-way merge and preview

The adapter marks the local read complete only after reading the entire anchor. The adapter adds unrepresentable node types to `selection.excludeNodeTypes` for this observation, preserving user selections and leaving saved presets intact. An incomplete read is rejected before planning. After an acknowledged pair loses one side, a deletion that would propagate requires a decision. A restored backup and an intentional deletion can produce the same observed difference. Pairs with replaced native IDs are matched by current content; their old field values do not establish ancestry.


The server merges title, URL and parent against both sides of the acknowledged base. A change on one side can propagate while independent changes converge. Concurrent differences, delete versus update or move, and children added beneath a deleted parent are explicit conflicts. Both output trees undergo orphan and cycle checks. Direction and profile rules gate writes, and sibling order becomes Base-62 fractional keys on the server and indices in the browser.

- **Automatic (`auto_resolved`)** covers straightforward changes and strong matches.
- **Suggested (`suggested`)** offers lower-confidence matches with evidence. These can be accepted or split into independent items. A folder split also rechecks its descendants. Suggestions and a pending wrapper allow apply.
- **Hard conflict (`hard_conflict`)** blocks apply until resolved. The preview exposes base, local and cloud values. Each item lists its available choices, including custom edits where the projection permits them.

The Magic Wand accepts eligible suggestions or applies keep-local, keep-remote or keep-both to unresolved hard conflicts. Title-only commands target concurrent title differences without a competing URL or parent change. An optional conflict-kind filter narrows a bulk action. Reset the entire decision set or individual items to reconsider the plan. Explicit item decisions override bulk choices in the same request. The server recomputes the preview and reports `ready` when all hard conflicts are resolved.

### 9.3 Apply and acknowledgement

A preview records the ID and acknowledgement status of the last plan applied to its binding. The server checks both when saving the preview and before its first apply. Applying or acknowledging another plan invalidates the preview even if the library clock is unchanged. A fresh preview can recover an unacknowledged apply.

Apply checks confirmation, expiry, binding, policy and clocks before atomically committing cloud operations. It returns phased browser operations and mapping data. The browser applies creates parent-first, then updates and moves, and deletes children before parents. Only after successful browser application does ack replace the base, reconcile mappings and advance the cursor in one transaction. If local apply fails, resume from the cached apply result or regenerate a preview with a fresh browser snapshot. See the [Sync API](004-API.md#54-subtree-reconciliation).

Ack requires all creation mappings and checks node count, type, parent, sibling index, title and URL. URL normalization helps find candidate pairs. Merge and acknowledgement compare the actual URL values. An acknowledgement failure leaves completed browser writes in place. Retrying the same plan reuses its recorded native IDs.

Plans, preview requests, subtree digests and acknowledgements use the same domain representation. Each adapter handles host-specific URL conversions when reading and writing. The server checks the acknowledgement against the plan without inferring equivalence across URL schemes.

### 9.4 Direction, scope and write policy

A binding selects the peer anchor and a normal library subtree. The planner reads both ordered trees. Push, pull and bidirectional runs share the same preview, decisions and confirmation. A one-way run can preserve unmatched destination entries or explicitly replace the selected destination. Exclusions by node type, title or relative path protect the matched subtrees and their necessary ancestors. The preview includes proposed removals. A policy or projection conflict can require a decision before apply.

The planner checks peer operations against fixed nodes and locked destinations and preserves protected sibling order. Manual previews and scheduled scans report restricted writes as conflicts, so automatic application waits for a decision. Redirecting a bidirectional placement also moves the cloud item. Pull only changes the peer placement and retains the acknowledged destination while both observed parents remain unchanged.

The native adapter reads and writes browser bookmark IDs. After decoding, the file adapter assigns observation-local IDs. HTML and ordered bookmark tree JSON can each be read or written. The input and output formats are selected independently. An observation-scoped ID cannot anchor a future tree or identify a missing node. Neither the document format nor the peer template determines the direction. Applying an agreed plan commits the cloud facts and makes its peer operations and ordered output available. A file download can be repeated from the same applied plan. A subsequent observation of the target can confirm the result.

Each `FileBookmarkSync` session is scoped to an authenticated API client, peer choice and library folder. It recovers plans, binds peers, previews and resolves changes, applies merges and verifies readback. A failed preview reuses any transient peer already created for that attempt. Only an unambiguous match to the applied output permits acknowledgement. `sync/file-plan.ts` derives the write policy, preview validity, protected folders and risks. The page handles inputs, interactions, translation, query caching and downloads.

The peer identifies the tree, tree access reads and writes it, and the codec handles the document format. `BookmarkWritePolicy` records target compatibility, preferences and observed folder roles independently. Native capabilities are mandatory. Optional file constraints apply on pull and two-way sync. Both paths use the same structure rules to identify fixed nodes and locked parents and select excluded node types before merging. Fixed folders can have writable children. Managed protection propagates to descendants.

File defaults follow the declared browser. Unknown and one-time peers default to a generic tree. Browser presets protect explicitly marked folders. Loose bookmarks are valid at the file root, so blocking new top-level entries requires an explicit choice. Chrome, Edge and Safari default to excluding separators. Chrome, Edge and Firefox recognize URL conversions during preview and verification by default. Downloads retain original URLs. Users can override each setting. Import-only plans impose no file write restrictions.

HTML recognizes the toolbar only from a top-level folder marked `PERSONAL_TOOLBAR_FOLDER="true"` and restores it by observation ID on output. Tree JSON uses `folderRole`. Titles never establish a role. Imports may append entries under another folder and cannot guarantee in-place updates. Verification requires previously marked folders to retain their roles.

The HTML decoder accepts either one root `DL` or top-level `DT` entries in the document body. An explicit empty list is valid. Unparsed entries, orphaned lists and multiple unrelated root lists prevent preview and acknowledgement so that a partial input cannot replace a destination.

Verification compares node types, titles, order, hierarchy and counts. Each URL must match the original or its forward projection for the selected target. Indistinguishable addresses under the same path and title, decoder warnings and tree differences block acknowledgement. Users can explicitly scope the input to the contents of a sole outer folder. Successful verification submits the planned nodes and mappings. On the same binding and target, a complete and unambiguous match against the latest acknowledged output can recover original URLs for a new observation. The current observation still goes through comparison with the current cloud tree.

## 10. Conflict Handling

### 10.1 Merge conflicts

The plan records concurrent updates, conflicting moves, deletion versus update or move, children added under a deleted parent, move cycles, and projection violations. Each item shows its base, browser, and cloud values and lists valid decisions. Resolve hard conflicts on the plan before confirming apply.

### 10.2 Sync conflict records

The API lists conflict records for the current owner’s normal libraries and supports executable resolutions on those records. See [Conflict API](004-API.md#48-conflicts).

### 10.3 Executable Resolutions

With explicit execution, `keep_server` resets the affected client and library cursor to clock 0. `duplicate_both` reuses or creates the active `Amagi Conflicts` root child and copies a referenced live bookmark into it with a ` (Conflict copy)` suffix. Each new node advances the head clock and appends a create revision. `skip_or_exclude` reuses or appends an `exclude` rule for the referenced live folder on the explicit or matching profile. `keep_local` removes the affected client's mapping to the referenced server node.

The transaction stores the action result and writes the `sync.conflict.resolved` event. The audit payload contains the resolution and action kind, and omits bookmark content. A subsequent sync starts a fresh session and preview as needed.


---

## 11. Tombstone and Restore

### 11.1 Why Tombstone is Needed

Without a tombstone, the client struggles to determine:

- Whether something never existed
- Or existed but was deleted

### 11.2 Tombstone Lifecycle

Recommend retaining long enough to span:

- Multiple manual sync cycles
- Offline spoke reconnection cycles

### 11.3 Restore

Restore is essentially a new revision, not the deletion of tombstone history.

---

## 12. Local Apply Strategy

### 12.1 Idempotency Requirement

Local apply should be designed to be idempotent where possible.
Receiving the same op repeatedly should not corrupt the tree.

### 12.2 Phased Apply

Recommend local apply to execute in at least these phases:

1. Create missing containers
2. Update node payload
3. Move / reorder
4. Delete / cleanup

### 12.3 Failure Recovery

If apply is interrupted:

- Do not advance ack
- Record failure position
- Support retry
- Trigger rebuild mapping if necessary

---

## 13. Rebuild / Resync

### 13.1 When Rebuild is Needed

- User makes extensive manual changes to the tree in the browser
- Local extension state is lost
- Mapping table is corrupted
- Cross-browser migration

### 13.2 Matching

Rebuild considers live, non-root nodes in the requested normal library whose selected profile projects them as `include` or `readonly`. Profile selection uses the requested enabled profile or the target match order in §6.3.

1. Preserve existing visible mappings if the snapshot still has the same external ID and node type. Bookmarks must also agree on the title or normalized URL.
2. Match remaining folders by their normalized paths. Use a supplied `folderPath` or derive the path from the parent chain and folder title. Paths omit the server root title, strip outer slashes, and trim and lowercase each segment. A bookmark's path is its containing folder.
3. Match remaining bookmarks by normalized URL and folder path, then by normalized URL alone among the remaining candidates. Each pass requires one candidate per side for a key.
4. Pass the known pairs and remaining trees through the subtree matching algorithm. This recovers renamed and wrapped subtrees and accepts new pairs with confidence of at least 0.85. Ambiguous candidates and unpaired separators remain unmatched.

### 13.3 Persistence

A dry run returns candidate mappings and counts without changing mappings or recording an audit event. A rebuild with `dryRun=false` prunes stale mappings and saves the new pairs for the requested peer and library in the same owner-scoped transaction as the `sync.mapping.rebuild` audit event. External IDs already mapped to another library for the peer remain reserved there. The rebuild only changes mappings. Bookmarks and cursors are advanced through the normal synchronization flow.

---

## 14. Vault and Sync

### 14.1 Default Rule

Vault libraries are always excluded from the normal sync previews.

### 14.2 Special Cases

If future support for certain clients accessing the vault is needed, it must satisfy:

- Target explicitly authorized
- Current unlock session is valid
- Projection explicitly allows
- Local storage risks have been assessed

### 14.3 First Stage Recommendation

Do not deliver vault content to the browser's native bookmark tree.
Vault is only accessed in Web UI / controlled app shell.

---

## 15. Performance Recommendations

### 15.1 First Stage

Prioritize correctness over complex real-time performance.

### 15.2 Scans

Manual and scheduled scans compare both current subtrees. A digest only detects local changes between preview and commit. It cannot replace comparison.

### 15.3 Incrementalization

Revision feed should be primarily indexed by `(library_id, logical_clock)`.

---

## 16. Testing Recommendations

At minimum cover:

- create/update/move/delete/restore
- projection include/exclude/readonly
- local create + server create concurrent
- delete vs update
- missing mapping rebuild
- preview expiry apply failure
- idempotent plan acknowledgement and monotonic library progress
- vault content not entering normal sync previews

---

[English](005-SYNC.md) | [中文](../zh/005-SYNC.md)
