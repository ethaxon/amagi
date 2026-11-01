# 002-DOMAIN-MODEL

## 1. Document Purpose

This document defines amagi's core domain model, including:

- Users, spokes, sync peers
- Library, node, metadata
- Policy and sync profile
- Revision, cursor, conflict
- Vault and unlock session

For database persistence see `003-DATABASE.md`.
For API representation see `004-API.md`.

---

## 2. Domain View

amagi's domain can be divided into six subdomains:

1. identity
2. content
3. sync
4. policy
5. vault
6. audit

---

## 3. Identity Subdomain

### 3.1 User

Represents an owner within the amagi bookmark management domain.

`User` is the owning entity for bookmarks, spokes, sync profiles, vault unlocks, and other domain objects. It is not equivalent to an OIDC provider account, and does not directly store OIDC claim keys.

Key attributes:

- `user_id`
- `email`
- `display_name`
- `created_at`
- `status`

Responsibilities:

- Owns libraries
- Owns spokes
- Owns sync profiles
- Initiates vault unlock
- CRUD and sync on own data

### 3.2 AuthUser

Represents the amagi account principal at the authentication level.

Notes:

- Can be one-to-one with `User` initially
- Should still have an independent stable ID
- Should not assume one auth principal binds to only one OIDC source
- Should not put OIDC claims directly into the domain `User`

### 3.3 OidcAccountBinding

Represents the binding relationship between an external OIDC account and an amagi auth principal / domain owner.

Key attributes:

- `binding_id`
- `auth_user_id`
- `user_id`
- `oidc_source`
- `oidc_subject`
- `oidc_identity_key`
- `claims_snapshot_json`
- `last_seen_at`

Constraints:

- `(oidc_source, oidc_identity_key)` must be unique
- `oidc_subject` must always be stored structurally for subsequent bearer token principal resolution
- `oidc_identity_key` is determined by `oidc_identity_claim`, so it is not fixed to the OIDC `sub`
- Can later support one user binding to multiple OIDC sources or multiple external accounts
- `claims_snapshot_json` is only for audit, troubleshooting, and display assistance; not the sole basis for authorization

The application auth principal `AmagiPrincipal` is resolved from `ExternalOidcIdentity` + `AuthUser` + `User`. It represents the amagi application-layer bound principal, not an alias for the SecurityDept base authenticated principal; vault access still requires independent unlock / authorization decisions.

### 3.4 Spoke

A Dashboard site profile or extension installation registers a spoke. The server identifies it by owner, application and persistent installation UUID, and assigns its own spoke UUID. Platform and browser family describe the environment for presentation and rule matching. Dashboard sign-in registers a spoke with zero peers.

### 3.5 SyncPeer and one-time transfers

A peer template supplies editable defaults. Creating two peers from the Safari template produces two UUIDs. A local store reference (owner, spoke, local store key) resolves one peer and can attach an existing unbound peer. A transfer from a file can select that same peer independently of the application reading the file. The display name, declared browser, profile label, device label and notes belong to the peer. Registration updates its observed environment separately.


A sync peer identifies a persistent source or destination. A spoke and local store key select a peer. Copying, restoring or importing a bookmark tree can change every native ID or reuse the old ones. Browser and profile metadata describe the last observation. The cursor tracks acknowledged cloud progress. Only a pair acknowledged for this binding and still matched in the current observation provides field-level merge evidence.

The peer resolves its name from its custom name, its bound spoke’s display name, then the name frozen at detachment. Rebinding preserves the peer UUID and cloud progress cursor. Previews and audit records snapshot the resolved name. One-time transfers record the acting spoke and the source and target locations, including files, native bookmarks and library folders.

---

## 4. Content Subdomain

### 4.1 Library

`NormalLibrary` and `VaultLibrary` have the discriminants `normal` and `vault` respectively. They share tables, tree algorithms and revision tracking. Only normal libraries participate in sync and file transfers. Unlocking changes access to a private library without changing its kind. Search and URL lookup report `libraryKind` for each hit.

Represents a logical bookmark space.

Core attributes:

- `library_id`
- `owner_user_id`
- `kind`
- `name`
- `visibility_policy_id`

Where `kind` at least includes:

- `normal`
- `vault`

Constraints:

- `normal` libraries can participate in normal sync
- `vault` libraries do not participate in normal sync by default; access requires unlock

### 4.2 Node

Represents a node in the bookmark tree.

Node types:

- `folder`
- `bookmark`
- `separator`

Core attributes:

- `node_id`
- `library_id`
- `parent_id`
- `node_type`
- `title`
- `sort_key`
- `is_deleted`
- `created_at`
- `updated_at`

Additional notes:

- `bookmark` nodes have a `url`
- `folder` nodes can contain child nodes
- `separator` nodes have no URL

### 4.3 BookmarkMeta

Represents rich metadata attached to a bookmark or folder.

Can include:

- `description`
- `tags`
- `canonical_url`
- `page_title`
- `favicon_asset_id`
- `reading_state`
- `starred`
- `extra_json`

Notes:

- Metadata should not be overly coupled with the core node table
- The first stage does not require full crawling and archiving

Bookmark node views always include `description`, `tags`, `starred`, and `readingState` under `meta`. A missing metadata row defaults to null description and reading state, an empty tag list, and an unset star. Owners can patch metadata on live bookmarks and non-root folders in normal libraries. Tags are trimmed, lowercased, and deduplicated in input order. Reading state is `unread`, `reading`, `archived`, or null.

Metadata patches advance the library clock. Sync profiles evaluate `tag` rules against current metadata. Metadata itself produces no native bookmark operations.

### 4.4 Persistence contract

The bookmark domain implementation lives in `packages/amagi-bookmarks` and enforces the following contract:

- Normal libraries (`kind=normal`) are created via `POST /api/v1/libraries` (which rejects `kind=vault` with `vault_not_supported`); Vault libraries (`kind=vault`) are created via `POST /api/v1/vault/libraries`. Libraries can be renamed and deleted, while keeping at least one `normal` library per user (`409 last_normal_library`).
- Creating a library creates a root folder node with `parent_id=null`, `node_type=folder`, `sort_key=root`, and writes the initial revision.
- Library tree response uses a flat adjacency list; UI / sync adapter builds the tree later.
- A `bookmark` requires a non-empty URL. Folders and separators have no URL. The server stores the trimmed input in `url` and a matching key in `url_normalized`. The key lowercases the scheme and host and removes HTTP port 80 or HTTPS port 443. It preserves non-default ports, path case, query, and fragment. For opaque or unparseable addresses it preserves the trimmed value and lowercases any valid scheme prefix. HTML import and duplicate bookmark hygiene use the same key.
- Delete is logical delete, setting `is_deleted=true`; restore restores only the target node by default (`recursive=false`), or recursively restores all deleted descendants in top-down order when `recursive=true`.
- Root node is not allowed to be updated, moved, or deleted via business API.
- Normal create node must specify an undeleted folder parent within the same library; moving prohibits moving to self or descendant.

---

## 5. Tree Model Constraints

### 5.1 Single Parent Tree Structure

Each node has only one `parent_id`.
Multi-parent references are not supported.

### 5.2 Stable Ordering

Sibling order uses the lexicographic `sort_key`. Sync uses fractional indexing with variable-length Base-62 keys so an insertion or move can usually allocate a key between its neighbors and retain stable siblings' keys. A sibling group can receive fresh keys when legacy keys leave no space for the requested ordering. Browsers express the same order with zero-based sibling indices.

### 5.3 Logical Deletion

Node deletion uses logical deletion and retains a tombstone.
Rationale:

- Supports incremental sync
- Supports conflict recovery
- Supports multi-client reconciliation

### 5.4 Path is Not a Primary Key

Folder path is only a display/matching semantic; it should not be the primary entity identifier.

---

## 6. Policy Subdomain

### 6.1 SyncProfile

Defines a configuration set for a class of sync behavior.

Key attributes:

- `profile_id`
- `user_id`
- `name`
- `mode`
- `default_direction`
- `conflict_policy`
- `enabled`

Where `mode` at least includes:

- `manual`
- `scheduled`
- `auto`

The first stage defaults to recommending `manual`.

### 6.2 SyncTargetSelector

Defines which targets a profile applies to.

Matching can be done by:

- platform
- spoke_type
- spoke_id
- browser_family
- peer_id

### 6.3 SyncRule

Defines include / exclude / readonly trimming rules for content.

Key attributes:

- `rule_order`
- `action`
- `matcher_type`
- `matcher_value`
- `options`

`action` at least includes:

- `include`
- `exclude`
- `readonly`

`matcher_type` can include:

- `folder_id`
- `folder_path`
- `library_kind`
- `tag`

Notes:

- A profile applies to targets
- A rule applies to content
- Together they form a projection

---

## 7. Sync Subdomain

### 7.1 Revision

Represents an ordered change event on the server.

Key attributes:

- `rev_id`
- `library_id`
- `node_id`
- `actor_type`
- `actor_id`
- `op_type`
- `payload`
- `logical_clock`
- `created_at`

Notes:

- Revisions are the basis for sync deltas
- Not all UI events need to be exposed to users, but must be usable for debugging and sync
- Each bookmark tree mutation writes to `node_revisions`, with `actor_type=user` and `actor_id` as the bound amagi `user_id`

### 7.2 LibraryHead

Represents the current global logical clock for a library.

Key attributes:

- `library_id`
- `current_revision_clock`

The current implementation advances the clock via `library_heads.current_revision_clock = current_revision_clock + 1 ... RETURNING` within the same transaction, then writes the advanced clock to `node_revisions.logical_clock`. `library.create` initially advances to `1`.

### 7.3 SyncCursor

Represents the position up to which a SyncPeer has synced for a Library.

Key attributes:

- `peer_id`
- `library_id`
- `last_applied_clock`
- `last_sync_at`

### 7.4 Client Mapping

Represents the mapping between server-side nodes and client-side local nodes.

Key attributes:

- `peer_id`
- `server_node_id`
- `client_external_id`
- `last_seen_hash`

Notes:

- The browser's local node id is only valid within the context of that client
- Must be bridged through a dedicated mapping table

### 7.5 Conflict

Divergent peer changes appear as merge plan items with the relevant values, conflict kind, and allowed decisions. Unresolved hard conflicts block apply. Owner-scoped sync conflict records have their own resolution state and can record an executed action. See [conflict handling](005-SYNC.md#10-conflict-handling).

### 7.6 SyncPeerBinding

An owner-scoped binding pairs a sync peer's native folder or root ID with a folder subtree in a normal library. It stores the local anchor ID and title, remote root, optional profile, direction, and enabled state. A sync peer and local anchor identify at most one binding. The roots provide structural context for their descendants. Reanchoring can move the local anchor to an existing inner folder without changing cloud node identities.

### 7.7 SyncBindingObservation

Each binding has at most one acknowledged base snapshot. Its clock and paired node records describe both peers at the last successful ack. A record links the server UUID and native ID and preserves each side's content, parent and order, plus cloud fingerprints. This lets one-way bindings keep different local and cloud versions at the same clock. A binding can also have an acknowledged empty snapshot.

### 7.8 SyncMergePlan

A persisted plan captures one binding's input snapshot, projection, base and remote clocks, reconciliation evidence, merged items and operations, and user decisions. Items use server identity where available and native identity for local-only nodes. Draft plans have unresolved hard conflicts, ready plans can be confirmed, and applied and acked plans keep their results for retry. Unapplied plans can expire. Apply records its first successful commit time. See [Subtree reconciliation](005-SYNC.md#9-subtree-reconciliation-and-apply).

---

## 8. Vault Subdomain

### 8.1 VaultLibrary

Each private library has its own library ID. Vault manages credentials and grants without a separate container ID.

Characteristics:

- Requires unlock to read
- Does not participate in normal sync by default
- Not visible in normal search by default
- Unlock state has a TTL

### 8.2 VaultUnlockSession

A grant binds a user, a private library and the current authenticated client context. Each private library requires its own unlock.

Key attributes:

- `unlock_session_id`
- `user_id`
- `library_id`
- `auth_context`
- `acr`
- `amr`
- `expires_at`

### 8.3 VaultAccessPolicy

Defines the conditions required to access a vault.

Can include:

- Minimum `acr`
- Allowed `amr`
- Unlock TTL
- Whether WebAuthn assertion is required
- Whether to remember the spoke for a period

---

## 9. Audit Subdomain

At minimum, record the following actions:

- User login
- Step-up auth
- Vault unlock
- Node create/update/move/delete/restore
- Profile/rule changes
- Sync apply
- Conflict resolution

Audit and engineering logs are separate.
Audit should be searchable by user / spoke / sync peer / library.

The owner-scoped audit feed includes metadata updates, applied HTML imports, successful sync applies and acknowledgements, conflict resolutions, and mapping rebuilds. These writes commit with their corresponding operations. Repeated apply and ack requests return their recorded results and each operation retains one audit event.

---

## 10. Core Invariants

### 10.1 Cloud Nodes Must Have Stable Identifiers

Once `server_node_id` is assigned, it is not rebuilt due to client changes.

### 10.2 Vault Must Not Fall Into the Normal Sync Flow by Default

Unless specifically designed and explicitly authorized, vault content must not appear in a normal projection.

### 10.3 Projection is Not a Full View

What a client sees may be only part of the library.
Therefore, a missing local tree entry does not mean it was deleted in the cloud.

### 10.4 Revisions Must Be Ordered

The revision clock within each library must increase monotonically.

### 10.5 Cursors Can Only Advance or Be Rebuilt

Under normal circumstances, cursors should not regress.
If a rebuild is needed, a reindex/resync flow should be explicitly triggered.

---

## 11. Domain Operations

### 11.1 Content Operations

- create folder
- create bookmark
- update title/url/meta
- move node
- reorder siblings
- delete node
- restore node

### 11.2 Sync Operations

- select or register a peer
- observe the peer subtree and preview the merge
- resolve conflicts and confirm the plan
- apply and acknowledge the plan
- rebuild mappings

### 11.3 Policy Operations

- create profile
- attach target selector
- add rule
- reorder rule
- enable / disable profile

### 11.4 Security Operations

- login
- register passkey
- step-up auth
- unlock vault
- revoke unlock session

---

[English](002-DOMAIN-MODEL.md) | [中文](../zh/002-DOMAIN-MODEL.md)
