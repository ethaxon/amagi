# 006-BROWSER-ADAPTERS

## 1. Document Purpose

This document defines amagi's adaptation strategy across different browsers/platforms. It does not attempt to fabricate a unified capability, but designs based on actual platform capabilities as boundaries.

For sync protocol see `005-SYNC.md`.
For Web UI see `007-WEB-UI.md`.

---

Before first registration, open Import / Export in a normal library, select an existing unbound peer and choose “Bind this browser’s bookmarks to this peer”. The background registers the current account, installation and store key. Starting sync directly resolves the local peer automatically. The background builds separately so deferred services can load in the DOM-free MV3 worker.

## 2. Core Principles

### 2.1 Platform Capability Before Abstract Unification

Do not assume all platforms can directly read and write the native bookmark tree in pursuit of uniformity.

### 2.2 Shared Core Logic, Minimal Adapters

Dashboard and extension share bookmark codecs and pure target representation rules in app-core. The extension adapter owns native API access, permissions, node IDs and write records. The server merges ordered trees within the supplied scope.

### 2.3 WXT as Extension Shell, Not Core Layer

The project defaults to using WXT as the browser extension engineering shell, rather than continuing to hand-write manifests, entrypoints, and build wrappers for each browser.

WXT's positioning should be limited to:

- Extension development scaffolding
- Build and cross-browser output layer for manifest/background/popup/options/side panel
- Extension UI entry points and background event listeners
- Accessing browser extension capabilities via `wxt/browser` / WebExtension API

The following capabilities should not be frozen in the WXT app shell:

- Sync protocol semantics
- Diff / normalization / projection logic
- Policy decisions
- Domain logic beyond platform capability detection

These capabilities should continue to reside in shared packages or thin adapter packages. WXT can smooth over many extension engineering differences, but cannot replace amagi's own sync semantics, projection rules, vault boundaries, and audit requirements.

### 2.4 Safari Handled Separately

Safari is a special case. The first stage should not promise full bidirectional native bookmark tree sync.

---

## 3. Bookmark tree access

The shared sync workflow uses `BookmarkTreeAccess` in `bookmark-tree-access.ts` to read and write bookmark trees. The binding picker uses `BookmarkAnchor` in `bookmark-anchor.ts` to display folders and their read and write capabilities.

The extension implements the contract in `tree-access.ts`. `tree-reader.ts` reads folders and snapshots. `tree-writer.ts` uses `tree-index.ts` to validate and apply operations. `node-metadata.ts` identifies managed nodes, built-in folders and the native root. Snapshot reads and pre-write validation share `bookmarks/write-policy/constraints.ts` in app-core.

```typescript
type BookmarkTreeScope = Pick<SyncBindingRef, "id" | "localAnchorExternalId" | "remoteSubtreeRootId">;

interface ApplyBookmarkOperationsOptions {
  ops: readonly LocalApplyOp[];
  binding: BookmarkTreeScope;
  knownMappings?: readonly LocalCreatedMapping[];
  completedMappings?: readonly LocalCreatedMapping[];
}

interface ApplyBookmarkOperationsResult {
  localCreatedMappings: LocalCreatedMapping[];
}

interface BookmarkSubtreeSnapshot {
  nodes: LocalNodeSnapshot[];
  writeConstraints?: { fixedNodeIds: string[]; lockedParentIds: string[] };
}

interface BookmarkTreeAccess {
  constrainSelection(selection?: SyncSelection): SyncSelection | undefined;
  readTree(options: {
    bindings: readonly BookmarkTreeScope[];
  }): Promise<BookmarkTreeSnapshot>;
  readSubtree(binding: BookmarkTreeScope): Promise<BookmarkSubtreeSnapshot>;
  applyOperations(options: ApplyBookmarkOperationsOptions): Promise<ApplyBookmarkOperationsResult>;
}
```

- A sync (`005-SYNC.md`) links one browser folder, the anchor, to one library folder. The server aligns and merges the two sides; the client reads the folder, shows the plan, and carries out its local half.
- In `amagi-app-core/src/sync`, `protocol.ts` defines the wire types and `api-client.ts` sends requests. `session.ts` registers peers and opens or renews sessions. `binding.ts` manages folder bindings.
- `preset.ts` defines the binding, direction and selection for a saved preset. `preview.ts` reads the bound subtree for both manual and scheduled previews. `scheduled-sync.ts` controls whether to report counts or apply a conflict-free plan. `storage.ts` keeps pending plans and recovery progress per binding.
- `plan-execution.ts` checks the subtree digest from `snapshot.ts` before committing, applies local operations and acknowledges the result. `local-operation-order.ts` orders those operations. `mapping-rebuild.ts` derives folder paths for mapping repair.
- The WXT / WebExtension adapter calls browser APIs, detects capabilities, converts between native bookmarks and domain snapshots, and persists local state.
- `readTree` reads the whole browser tree, which only a mapping rebuild needs. Syncing reads and writes linked folders only.
- User actions and scheduled tasks trigger previews. Bookmark change events do not directly trigger sync.

### 3.1 Linked folders

Subtree snapshots:

- `readSubtree` finds the anchor by its browser id and lists everything below it, parents first, each with its parent's id and its index among its siblings. The anchor itself is left out, and nothing outside it is read into the snapshot or sent. An id that is gone or is not a folder rejects with `local_anchor_not_found`.
- The browser root cannot accept new entries directly. Its immediate children are fixed, but their writable contents participate in sync. Managed branches protect both nodes and children. The pre-commit digest covers the snapshot and its write constraints. The adapter rechecks the whole operation batch before writing.
- A node with children is a folder. One that the browser calls a separator, or that has no URL, is a separator with `url: null`, because Firefox gives separators a placeholder URL.
- The Amagi client keeps a SHA-256 digest per pending plan. `applyAndAckSyncPlan` refuses a plan that this browser did not preview, and one whose folder changed since, with `local_tree_changed`, before the cloud is asked to apply anything.

Topological local apply:

- `applyOperations` runs the server's `localApplyOps` as creates, updates, moves, then deletes. Within each kind a parent comes before what goes into it, and otherwise the server's order stands, because every target index counts on the operations before it. Operations that put folders inside each other are refused with `invalid_local_plan`.
- The whole plan is checked against the browser's current tree first. A parent or bookmark that is missing means that nothing is written.
- Parents are found through the folders the plan just created, then the named browser id, then the mappings the plan returned; what names no parent goes into the anchor. Indexes are limited to the folder's size, and Chrome's index rule for moves down within one folder is corrected.
- A folder is deleted once with its contents, and what went with it is passed over. Moves come before deletes, so flattening a wrapper saves its contents first.
- A failure part-way rejects with `local_apply_incomplete` and carries the mappings created so far. They are stored, the server replays an applied plan, and applying again finishes it without creating anything twice. Acknowledging can be retried the same way.

Separators:

- The extension checks `BookmarkTreeNodeType.SEPARATOR` for native separator support. When unavailable, `constrainSelection` excludes `separator` before manual or scheduled previews. The plan computes indexes for the representable tree and preserves cloud separators.
- If the plan requires a node the adapter can no longer create, it rejects with `invalid_local_plan` before the first local write. A fresh preview uses the current capabilities.

Acknowledgement: after the local half, the anchor's subtree is read again and sent as `finalLocalNodes`, under the anchor the plan moved to if it was `reanchor_to_inner_root`. Only an accepted acknowledgement advances the server cursor, forgets the pending plan, and records the sync as done.

---

## 4. Chromium Family

Coverage:

- Chrome
- Edge
- Brave
- Vivaldi
- Opera (if API compatible)

### 4.1 First-Stage Capabilities

Considered the primary platform, targeting support for:

- Reading native bookmark tree
- Writing to native bookmark tree
- Local scanning
- Manual sync
- Background message shell
- Popup/options placeholder UI

The WXT extension uses the following WebExtension capabilities:

- `apps/extension-web/src/bookmarks`
  - `createBookmarkTreeAccessForWebExtension({ browser, storage })`
  - `bookmarkCapabilities(browser)`
  - `listBookmarkAnchors(browser)`
  - `browser.bookmarks.getTree()` → `BookmarkTreeSnapshot` with a root ID and parent-first `LocalNodeSnapshot[]`
  - `LocalApplyOp[]` -> `browser.bookmarks.create/update/move/remove/removeTree`
  - Server-created local node create -> local created mapping delta
- `apps/extension-web`
  - WXT `entrypoints/background.ts`
  - WXT `entrypoints/popup/index.html`
  - WXT `entrypoints/options/index.html`
  - Typed `amagi.sync.*` messages (section 4.7), and `amagi.scan.status` / `amagi.scan.run` / `amagi.scan.schedule` for the background scan
  - Chrome MV3 real extension load smoke (Playwright Chromium persistent context + popup page check)
  - Firefox / Safari build + manifest smoke baseline
  - Host permissions limited to `http://localhost/*` and `http://127.0.0.1/*`; self-hosted HTTPS hosts are optional permissions (section 4.4)
  - Extension config validation before options save and background sync

Adapter and subtree transfer conventions:

- Select sync source and target subtrees by native browser folder id / path; do not default to whole-tree sync.
- The extension identifies bookmark folders (`BookmarkAnchor`) by native ID and ancestry. Only direct children of the root can have special roles. Read `folderType` first and match exact built-in Chromium or Firefox IDs only when it is absent. Treat unknown folders as ordinary folders. Never infer a role from the title or UI language. Managed folders and their descendants are read-only.
- Both hosts annotate previews and resolved plans with the URL predicted by the target representation. Browsers may serialize `https://example.test` as `https://example.test/`. Chrome also stores `about:example` as `chrome://example/` while preserving `about:blank` and `about:srcdoc`. These hints are local to the view and do not affect merging.
- When a create or update returns the expected conversion, the extension persists the completed batch (including partial writes on interruption) with the original URL, native URL and available creation time by binding, remote subtree root and native node ID. Acknowledgements, retries and later previews recover the original only while the native URL and creation time match. A rename preserves the record. Observed URL edits, removals and ID reuse invalidate it. Native URLs without a record stay intact. Deleting a binding removes its records.
- Mapping rebuilds use records only under the corresponding bound folders for the current peer and library. File verification uses the representation saved with its plan and has no access to native write records. Only the Chromium representation applies Chrome URL conversions.
- The extension supplies its local store key, access capabilities and preferred folder. Native folder roles stay in the local picker. Bindings preserve the browser title, including an empty string. The UI builds paths from parent links and localizes the root label and fallbacks for empty titles. Missing `browser.bookmarks` access and unwritable targets produce typed errors.
- The extension reads the selected native folder into node snapshots and applies the confirmed plan through the bookmarks API. Manual one-way transfers and two-way sync use the same binding, preview, conflict resolution and application. Exclusions are evaluated against both trees.

Planned follow-ups (outside the current core loop): real-browser sideload E2E for Firefox / Safari.

### 4.2 Recommended Extension Architecture

Default to using WXT to build the extension application, outputting Chrome/Edge/Firefox/Safari builds per target browser. Chromium family delivered as MV3 in the first stage, including:

- Background service worker
- Options page
- Popup
- Side panel (optional but recommended)

WXT is only used for:

- Organizing the above extension entrypoints
- Producing build output for Chromium / Firefox
- Hosting SolidJS / Vite and other UI page containers

The extension composes storage, authentication and native bookmark adapters and invokes the shared workflow in `sync`.

### 4.3 Minimal UI

Should at minimum include:

- Login/connection status
- Current profile
- Preview summary
- Apply button
- Last sync status
- Conflict count

See Section 9 for the local state model.

### 4.4 Host Permission and Extension Config Baseline

- Do not add `<all_urls>` to the manifest
- Default local-development host permissions stay limited to `http://localhost/*` and `http://127.0.0.1/*`
- Options and background sync read the same `ClientSettings` from `amagi.client.settings` and validate the API URL and selected auth source. An unconfigured extension never connects to a development server implicitly.
- Extension pages and the worker obtain `StorageService` from `ExtensionStorageLive`. The host uses `storage.local` for settings, login records and sync state and declares native `storage.session` as shared memory. When available, `sharedSession` and `session` refer to the same area. Otherwise `sharedSession` is `null` and `session` uses only the current realm’s memory. It must never fall back to `local`.
- Each popup, options document, side panel and background worker has its own JavaScript realm. Rebuilding the Effect container within a realm retains memory data. Reloading the document or restarting the worker discards that realm’s data.
- Extension pages and the worker use the same `createExtensionAuthRecordStores` adapter. SecurityDept backend OIDC mode restores logins through `persistentStorage` and receives callbacks through the router. Temporary auth records use a separate `sessionStorage` area.
- The extension restores views only with native `storage.session`. Before mounting, the popup calls `AuthService.openLoginStorage({ namespace: "view" })`. The auth service scopes storage to the normalized API base URL, OIDC source and SecurityDept’s `metadata.principal.subject`. Without a subject or native session storage, restoration is disabled.
- The auth domain's `LoginSessionStorage` owns the login generation shared by extension pages. Token renewal preserves the area. Sign-out, a new sign-in attempt, a principal switch or a connection change rotates the generation and clears obsolete areas. Each issued area stays bound to its original login, so late writes cannot overwrite a new login’s data. Options and side panels trigger the same invalidation even though they never restore views.
- `ViewSessionService` checks the snapshot version, addresses, entries and age. It publishes the result only if the original login remains valid after all reads complete. The five-minute period starts at the last navigation, edit or 15-second heartbeat. The next read rejects expired snapshots and attempts to clear the current view area.
- The popup is the extension's primary operation surface. It exposes login / clear auth, cloud bookmark CRUD, search, sync preview/apply, HTML import/export, and native browser tree transfer entrypoints; options mainly carries connection settings, permissions, debugging, long forms, and advanced configuration, while reusing the same routes and feature components as popup / side panel
- Background sync restores the selected source's session using the shared SecurityDept client and extension storage. The worker does not mount a page service container or accept a manually entered bearer.
- Self-hosted HTTPS uses `optional_host_permissions: ["https://*/*"]`. Nothing is granted at install: checking or saving a non-localhost HTTPS address asks for exactly `https://<host>/*` through the host capability `requestOriginPermission`. The request is made inside the click, before anything is awaited, because Firefox requires it; `permissions.contains` answers when prompting is not allowed. Manifest checks verify both lists
- API permissions are exactly `bookmarks`, `storage`, `tabs`, `contextMenus`, and `alarms`, plus Chrome's `sidePanel`; the manifest check rejects any other. `tabs` is read only for what someone is about to save, and `alarms` only wakes the background scan
- The host capability `AppCoreTabCaptureClient` reads the active tab and this window's tabs, leaving out everything but `http(s)` pages
- The context menu items `Save page to Amagi` and `Save link to Amagi` are created on install using localized titles resolved from stored preferences (or browser language when set to `system`), and update dynamically via `storage.onChanged` without bundling full UI catalogs into the background worker. The click requests the popup immediately to preserve the user gesture required by Firefox. If the popup cannot open, the extension opens `options.html?capture` in a new tab with the same dialog over Settings.
- The background Effect layer injects `StorageService.session` into `CaptureRequestStore`. The context menu submits requests through `PendingCaptureRequests` and the background message handler takes them from the same instance. Without native session storage, undelivered requests are lost when the worker stops. The popup and the fallback options page receive requests through the host’s `CaptureRequest` port. The worker serializes writes and `amagi.capture.take` messages, removes the record on read and discards requests at least ten minutes old. This limit applies only to undelivered input.
- Once someone is signed in and the view snapshot has been read, the request is taken, without waiting for navigation or a list to load. The host then calls `CaptureService.begin` to create a task with its own ID. The view session of the current login keeps the task across ordinary navigation. The task ID, edit revision and draft stay out of the background request store and route address. The form never listens to browser storage or background messages.
- When the server allows the extension client in `[clients.<key>]` and references it from `vault.webauthn.allow_clients` (or `vault.webauthn.additional_origins`), extension pages (`chrome-extension://<id>`, `moz-extension://<internal_uuid>` with Firefox 150+ `moz-extension://<webauthn_origin_hash>`) natively register and verify passkeys: Scheme A (bound to the extension origin) is the default, and Scheme B (sharing Dashboard `vault.webauthn.rp_id` when host permissions allow) coexists with automatic Scheme A-first fallback. When `GET /api/v1/vault/config` reports `callerOriginAllowed = false`, the Vault view disables passkey registration/unlock on the extension origin and guides the user to TOTP or Dashboard. Each listed passkey displays its usability on the current extension origin and exact unavailability reason. Extensions also support cross-domain TOTP and single-use recovery codes for vault unlock and step-up. Pages that share a passkey still unlock independently.
- `just dev` and `just dev-extension-chrome` start WXT through `pnpm dev:chrome`. Chrome for Testing uses the dedicated persistent directory `apps/extension-web/.wxt/chrome-for-testing-data`. Reopening the browser keeps its executable and profile. Each launch has a distinct development worker URL and readiness callback. The extension directory and ID stay stable. The current worker reports readiness after its services initialize, so waking a cached worker cannot satisfy the check. If the browser fails to open after a successful build or the worker does not report readiness within 15 seconds of opening, the launcher closes that instance and retries once. Build failures and a failed second attempt surface directly.

### 4.5 Things Not Recommended

- Do not default to silent background bidirectional auto-sync
- Do not mix vault content directly into the local bookmark tree

### 4.6 Scheduled sync

Manual preview and scheduled sync share a `SyncPreset`. Save a preview to reuse it on a schedule. It records the binding, profile, direction, exclusions and one-way replacement policy. Each scan reads the current local subtree and compares it with the cloud subtree using the shared preview pipeline. The sync page reports the operation count across both sides and outstanding decisions, including wrapper choices. A summary leaves plan history and drafts untouched. An alarm with automatic application enabled may commit a ready plan, write back and acknowledge it. Scan now always requests a summary. Automatic application waits for an active manual draft on the same binding to finish or expire. Automatic application uses the plan ID from that comparison. Before committing, the extension reads the local tree again and verifies its SHA-256 digest. Interrupted automatic writes resume the original plan.

Schedule:

- The alarm is `amagi-scheduled-scan`. The setting (`preset`, `autoApply`, `enabled`, `intervalMinutes` 5–1440) and the last summary (`lastScanAt`, `plannedChanges`, `openConflicts`, `status`, `lastError`) are separate keys in `browser.storage.local`. Missing sign-in and preset prerequisites use the statuses `sign_in_required` and `preset_required`. The UI translates them. Only failures store diagnostics in `lastError`.
- It is off by default. When a sync or scan is given a `scheduled` profile, the scan follows its interval, and stops when that profile is manual again. Once someone sets the schedule on the Sync page, profiles no longer change it.
- Every background start restores a missing alarm and the badge, and leaves a matching alarm alone. An applied plan refreshes the counts while the scan is on or the badge shows something. Turning the scan off clears the summary and badge. Changing the preset clears the previous summary and badge.
- An alarm, a click, and a status read during a scan share that scan.

| State | Badge | Color |
| --- | --- | --- |
| Open conflicts | `!` followed by the planned change count when positive | `#B45309` |
| Planned operations | the count, `9+` above 9 | `#4E6E6A` |
| No changes or conflicts in the preview, or signed out | none | |

A failed scan keeps the counts and badge it had. The host capability `ScheduledSyncClient` reads the status, scans now, and sets the schedule; hosts without a background leave it out.

### 4.7 Sync messages

- The page calls `LocalBookmarkSyncClient`. A host without a browser's bookmarks passes `null` instead. `listBookmarkAnchors` reads the folder list in the page; every other call is one message to the background worker, which holds the session and the sync state.
- Binding and plan messages are `{ type, options }`, answered with `{ ok: true, result }`: `amagi.sync.bindings.list`, `.bindings.upsert`, `.bindings.delete`, `amagi.sync.preview`, `amagi.sync.resolve`, and `amagi.sync.apply`. `isLocalSyncMessage` rejects an incomplete one before it runs, including a `resolve` whose `clearResolutions` is not a boolean or whose `resetItemIds` is not a list of strings.
- `resolve` hands the whole request to `POST /sync/plans/{planId}/resolve`: item decisions with their custom title and address, the wrapper decision, a bulk action, `clearResolutions`, and `resetItemIds`.
- Failures return `{ status: "error", code?, message }`. The page translates known codes and otherwise shows the diagnostic message. `apply` covers the cloud apply, the local apply, and the acknowledgement in one message, and refreshes the background scan afterwards.
- `amagi.sync.rebuild` must state `dryRun`, so that an implied mode never writes.
- `amagi.sync.status` needs no session and answers `{ status, message }`: `idle`, `synced`, `error`, or `recovery-required` while a plan is applied in the cloud but not finished in this browser. Applying again, or a fresh preview, finishes it.

---

## 5. Firefox

### 5.1 Overall Strategy

Firefox and Chromium share the WXT app and WebExtension adapter. The Firefox build declares data transmission through `browser_specific_settings.gecko.data_collection_permissions.required`. Sign-in and sync require authentication and bookmark information. Saving a tab or link also sends the chosen address, page title or link text to the configured service. Background scans do not read browsing history.

Installation uses [Firefox built-in data consent](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/), which requires Firefox 140 on desktop and 142 on Android. Data consent grants no host access. The extension still requests permission for each self-hosted origin.

### 5.2 Difference Handling

Differences are only encapsulated where necessary:

- Bookmarks API details
- Permission differences
- Storage differences
- Event compatibility differences

If the differences are only in manifest, entrypoint, or build targets, they should be handled in WXT config / entrypoint include-exclude / target branches, rather than creating a new Firefox-specific sync implementation.

### 5.3 First-Stage Goal

Feature parity with Chromium version where possible:

- load tree
- apply ops
- preview, resolve, apply, and acknowledge
- conflict reporting

---

## 6. Safari

### 6.1 Basic Position

Safari is not a first-stage "full bidirectional native bookmark tree sync" platform.

The Safari file preset retains the original URL spelling, including host case and explicit ports. Re-exported URLs must match exactly. Safari HTML import can discard separators, retain only the last URL among identically titled sibling bookmarks, or combine sibling folders with identical names. Contents of a folder named `Bookmarks Bar` may move into Favorites. The preflight check compares parent identity, node type and case-sensitive title. These warnings do not change node identity or merge rules.

### 6.2 First-Stage Support Goals

Priority should be given to supporting:

- Save current page to amagi
- Search amagi bookmarks
- Open Dashboard
- Import/export bridge
- Vault access entry (if running within a controlled UI)

### 6.3 Non-Promised Capabilities

The first stage does not promise:

- Full read access to Safari's native bookmark tree
- Full write access to Safari's native bookmark tree
- Real-time bidirectional tree sync consistent with Chromium/Firefox

### 6.4 Engineering Strategy Recommendation

The first stage still uses capabilities that WXT/Safari Web Extension can cover for lightweight entry points. If stronger native capabilities are needed later, add a native wrapper; do not promise full Safari native bookmark tree sync just because WXT supports Safari builds.

### 6.5 Future Expansion Path

If investment increases in the future, consider:

- macOS app + Safari Web Extension collaboration
- Import/export bridge
- Management within a controlled app rather than forcibly controlling the native bookmark tree

---

## 7. iOS / Android Mobile

### 7.1 Native Browser Bookmark Tree Sync is Not the Goal

Mobile browser APIs are not uniform and are generally unsuitable for the same level of native tree control as desktop.

### 7.2 First-Stage Recommended Product Forms

- Responsive Web UI
- PWA
- System share entry through the PWA's share target (see `007-WEB-UI.md` section 4.9)

### 7.3 Supported Capabilities

- Browse bookmarks
- Search
- Save current page (via share)
- Open links
- Vault unlock
- View sync status (read-only)

### 7.4 Future Enhancement

If stronger biometric capabilities are needed, add native shells:

- iOS: Face ID / Touch ID
- Android: BiometricPrompt

But this does not change the cloud sync model.

---

## 8. Extension module responsibilities

### 8.1 Shared sync workflow

`packages/amagi-app-core/src/sync` coordinates bindings, previews, decisions, mapping rebuilds, operation ordering and recovery. It provides a typed sync API client. The server owns node alignment, merge decisions and rule projection.

### 8.2 Host capabilities

The extension groups code by capability under `apps/extension-web/src`.

| Directory | Responsibility |
| --- | --- |
| `bookmarks/` | Check read, write and separator support, read snapshots, resolve native IDs and apply local operations |
| `storage/` | Adapt local and session storage and supply memory private to the current JavaScript realm |
| `sync/` | Define sync messages, answer page requests, schedule scans and automatic application, and persist sync state through `createSyncStorage(storage.local)` |
| `auth/` | Read the connection settings and maintain a background sign-in session per server and auth source |
| `capture/` | Read tabs, handle context menus and hold pending pages or links |
| `permissions/` | Request access to specific origins |
| `view-session.ts` | Supply the storage area that keeps the page and unsaved input of a popup that just closed |

### 8.3 WXT entrypoints and composition

WXT owns manifest and entrypoint declarations and cross-browser builds. WXT auto-imports are disabled. Extension code imports each API explicitly so the build cannot inject extension dependencies into shared modules with matching local names. `pages/` provides the shared `AppCore`, routes and Effect services to the popup, options page and side panel. Navigation and layout adapt to available space and capabilities. The popup supports common tasks directly. `background/` registers wakeup listeners synchronously and wires the background event handlers. Each adapter handles browser differences within its own capability.

---

## 9. Local sync state

The extension stores the spoke ID, peer ID, last outcome and schedule. Each pending binding stores its plan ID, local anchor, preview SHA-256 digest, automatic origin, cloud commit status and mappings created so far. Sessions have a short in-memory cache. The server owns mappings, acknowledged pairs and library progress.

---

## 10. Local Operation Recommendations

### 10.1 Scan

Prefer tree scanning over fully relying on event streams.

### 10.2 Apply

Use the explicit op list returned by the server; do not "guess the final state" yourself.

### 10.3 Rollback

Full transactional rollback is not required, but ensure:

- Apply failure does not advance cursor
- User can apply again, re-preview, or rebuild

---

## 11. Browser-Side Minimum Deliverables

### Desktop WebExtension MVP

- Login
- Register the local bookmark peer on first use. Its binding references the spoke registered for this installation. Changing the spoke alias does not register a peer or alter a binding.
- Read bookmark tree
- Link a browser folder to a library folder
- Preview
- Resolve
- Apply
- Ack

Default to first verifying the complete loop with WXT-produced Chromium MV3 build, then use the same app to output Firefox builds and fill in necessary compatibility overrides.

### Safari MVP

- Save current page
- Open dashboard
- Search bookmarks
- Read-only access to basic lists
- No full tree sync promises

---

## 12. Risk Checklist

### 12.1 User Manually Modifying Local Tree

Can cause mapping mismatch, requiring rebuild. A rebuild only rewrites the server's mappings: `rebuildPeerMappings` sends the whole local tree, and drops the pending plans that were previewed against the old mappings. It keeps a plan that the cloud has already applied, which must still be finished here. A dry run drops nothing.

### 12.2 Platform API Differences

Do not let shared logic depend on any single platform feature.

### 12.3 Unreliable Local Storage

All critical state must ultimately be recoverable from the server side.

### 12.4 Vault Leak Risk

Do not cache vault content into regular extension local state unless there is a very clear security design.

---

[English](006-BROWSER-ADAPTERS.md) | [中文](../zh/006-BROWSER-ADAPTERS.md)
