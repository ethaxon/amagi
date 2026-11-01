# 007-WEB-UI

## 1. Document Purpose

This document defines the information architecture, key pages, frontend data flow, UI component standard, and recommended directory structure for amagi Dashboard Web and Extension Web.

Frontend technical baseline:

- Vite + `@solidjs/vite-plugin`
- SolidJS 2.0 (`solid-js` + `@solidjs/web`), using native async reactive graph primitives and `<Loading>` / `<Errored>` boundaries
- DaisyUI + Tailwind CSS as the default component and styling system (paired with `@lucide/solid` icons and `solid-sonner` toasts)
- TanStack Router (`@tanstack/solid-router`) for Dashboard Web and Extension Web SPA routing
- TanStack Query (`@tanstack/solid-query`) for server data fetching, caching, invalidation, and synchronization
- TanStack Form (a thin Solid 2.0 adapter over `@tanstack/form-core` + `@tanstack/solid-store`) for form editing, validation, and submit state
- Schema validation uses `arktype` for internal implementations; any public API that accepts a validation schema must type it against Standard Schema (`@standard-schema/spec` / `StandardSchemaV1`) instead of leaking a concrete validation library type
- TanStack Store (`@tanstack/solid-store`) and Solid signals for cross-component local UI state or complex client state
- TanStack Table (`@tanstack/table-core`) when rich table column models are needed, avoiding hand-rolled table state machines
- RxJS for complex asynchronous event streams such as extension messages, browser capability state, and sync progress streams
- Effect Layer for constructing immutable domain services; Solid consumes streams, queries, forms, and commands exposed by those services through fine-grained read bridges

Interactive controls should use DaisyUI semantic classes and Tailwind layout/spacing rhythm consistently rather than raw unstyled controls or inline-styled drafts.

Visual tokens, component shapes, and interaction baselines come from the DaisyUI theme system, Tailwind theme, and actual code. Google Stitch / Figma drafts are useful only for information architecture, page hierarchy, and state coverage exploration, not as visual authority.

Current development-time calling convention:

- Dashboard Web and Extension Web both use `Client Settings` for client-local persisted configuration such as API base URL, enabled auth sources, the selected auth source, log level, and preferences
- the API server exposes public `GET /api/v1/client/meta` so frontends can discover the OIDC sources and fixed login/config-projection paths that are safe to expose to clients
- the default local pairing is `http://localhost:4174` or `http://127.0.0.1:4174` -> API server `http://127.0.0.1:7800`
- the API server provides a restricted CORS baseline that allows those two Dashboard dev origins to send requests with `Authorization` and `X-Amagi-Oidc-Source`

For architecture see `000-OVERVIEW.md`.
For API see `004-API.md`.

---

## 2. Design Goals

The Dashboard is not a simple list page, but rather:

- A bookmark control panel
- A sync rule management center
- A device and client observation point
- A vault unlock entry point
- A conflict handling entry point

Therefore, the UI design should serve the following goals:

- Quick browsing and editing of library/tree
- Clear understanding of sync projection
- Display sync risks and conflicts
- Clear distinction between normal and vault
- Support for large trees and large lists

---

## 3. Recommended Information Architecture

Top-level navigation includes:

- Welcome
- Libraries
- Search
- Capture
- Spokes
- Sync
- Vault
- Conflicts
- Client Settings

Dashboard Web and Extension Web should share the same functional information architecture, adjusting priority only by container width and browser capability. Dashboard is the wide control console; the extension popup is the compact SPA; side panel / options are wider or more configuration-oriented presentations of the same app shell. Core bookmark CRUD, search, sync preview/apply, and HTML import/export must not live only in the options page, and the popup must not remain a long-term lite entrypoint.

Routes and navigation must be gated by client configuration and login state:

- When the API base URL is not configured, or `GET /api/v1/client/meta` cannot be loaded, only `Welcome` and `Client Settings` are shown.
- When server meta is loaded but there is no current authenticated source, only `Welcome` and `Client Settings` are shown; protected entries such as Libraries, Search, Sync, Transfers, and Native must not appear.
- “Logged in” does not mean `selectedAuthSource` is non-null, and it does not mean a token field exists. It must be expressed by `AuthService` deriving the current selected source authenticated predicate and valid authorization header from the SecurityDept registry/service.
- After login, Dashboard defaults to Libraries, while the extension popup defaults to the Sync / Export primary workspace.
- Once signed in, Welcome leaves the navigation. Libraries, Search, Capture, Sync, Conflicts, Spokes, and Vault are the primary navigation. The compact bottom bar holds Libraries, Search, Sync, and Settings; Capture is an icon in the top strip, and the rest sit under More. The rail and More set the primary navigation in three runs by space alone: collecting (Libraries, Search, Capture), syncing (Sync, Conflicts, Spokes), and Vault.
- Protected route loaders / beforeLoad handlers / wrappers consume `AuthService`. When SecurityDept provides a matching TanStack Router guard, use that guard first; non-component contexts not covered by SecurityDept fetch the service directly from the host’s typed services and return to Welcome when the requirement is not met.

The app shell needs at minimum:

- top-level navigation or compact menu
- route-aware page title / breadcrumbs
- current library / folder context
- primary action area
- loading / empty / error / stale data states
- destructive operation confirmation
- keyboard-friendly command / search entry

---

## 4. Key Pages

### 4.0 Welcome Page

Welcome is a state-guidance page, not a marketing landing page.

Behavior:

- When logged in, redirect or clearly guide to the core workspace. Dashboard goes to Libraries; Extension goes to the Sync / Export primary workspace.
- When basic client configuration is missing, or the API server meta endpoint cannot be loaded, show a primary `Client Settings` button with short explanatory copy.
- When configuration and meta are available but there is no current authenticated source, show login buttons for the currently enabled auth sources. The source list comes from server meta plus client-local enabled-source settings.
- If a source is enabled but unauthenticated, its action is an external login guide. If a source is authenticated but not current, its action clearly switches the current login state.
- `Client Settings` remains reachable in this state, but as a lower-prominence “Need more settings?” entry; it must not compete visually with the primary login CTA.

### 4.1 Libraries Page

Main workspace, laid out as tree, list, and inspector. In the page toolbar, library settings and library creation sit right beside the library switcher, since all three are about which library. Duplicates and Import / Export, which act on its contents, sit at the other end, with reload set apart. The list toolbar works the same way: folder details beside the folder's name, then filters and Add at the other end.

- `/libraries/{libraryId}/{folderId}` shows the root when the folder is omitted. Only `/libraries` may select the first library. Missing explicit libraries or folders show an error. `nodeId`, `deleted`, `starred` and `dialog` control the current view. `/libraries/{libraryId}/transfer` selects its scope with `folderId`. Changing folder, peer or direction starts a new task. An unavailable target blocks transfer.
- The list shows one folder at a time. Opening a folder changes the path; selecting an item sets `nodeId` and opens the inspector. Switching folders keeps a new item that is being entered, and the list starts at its top.
- Creating a library is a page of its own, `/libraries/new`, and cancelling returns to where it was opened. Library settings and Duplicates are dialogs over the current page, opened by the `dialog` search parameter.
- New items are entered inline above the list. Addresses without a scheme get `https://`; text that cannot become a URL is rejected before the request.
- Items move by dragging onto a folder or through the inspector's folder field. A folder is never offered itself or its descendants as a target.
- Create and move omit the sort key so the server places the item. Only an explicit edit in the inspector sends one.
- Deletion is confirmed with the number of affected items. Deleting items without contents offers Undo; a recursive delete does not, because restoring the subtree also brings back what was deleted earlier.
- A deleted folder that holds deleted items is restored with `Restore folder & contents` (`recursive: true`) or `Restore folder only`, and the page says that the former also brings back items deleted earlier. Everything else has a plain Restore.
- The library root is read only, because the server rejects changes to it.

Import / Export in the page toolbar opens a page of its own, `/libraries/{libraryId}/transfer`, shared by every host. `folderId`, `peerId`, `direction`, `inputFormat`, and `outputFormat` are search parameters. Opened from a folder it starts with that folder, and a link at the top leads back to it:

- Select a peer or a one-time file, choose the scope and direction, then preview and resolve the shared plan. The file adapter accepts pasted text or a file. Netscape HTML and ordered bookmark tree JSON support read/write and external imports retain metadata on newly created bookmarks. Export downloads the confirmed peer tree.
- Choose input format, output format and target compatibility independently. Pull and two-way sync offer generic, Chrome, Edge, Firefox, Safari and custom targets. Options protect marked folders, block new entries at the root, skip separators and recognize URL conversions where supported. Native restrictions are read-only.
- When a file lacks a toolbar marker, select an optional top-level folder by position. Changing the input, format or scope clears the choice.
- Preview distinguishes excluded counts, protected folders, write conflicts and import risks. A changed direction or policy requires a fresh preview. Applied plans lock their policy. Output availability and verification are separate states. Verify with a fresh export of the target tree. Explicitly select the contents of any extra wrapper folder.
- Pull and two-way previews surface HTML writeback risks. Before downloading, the client checks the actual output. If the target may merge, move or discard entries, users can cancel and choose bookmark tree JSON or confirm an HTML download retaining the original entries. This confirmation applies only to the download.
- Failures stay on the page. Applying refreshes the library tree and search data, and the page keeps the download and verification.

Metadata:

- The inspector edits the star, tags, and notes of every bookmark and folder except the root, and the reading state (`None`, `Unread`, `Reading`, `Archived`) of bookmarks. Deleted items show them read-only.
- Tags are trimmed, lowercased, and kept once each in the order they were added. Enter, a comma, or leaving the box adds one; its button removes it.
- Saving sends only the requests whose fields changed (update, move, metadata), then invalidates the library tree, searches, and audit events. When part of a save fails, the fields that were not stored stay in the draft.
- A list row shows a brass star when starred and at most three tags as plain muted text. `Starred only` in the folder toolbar filters the open folder.

Page info (`POST /nodes/{id}/enrich`, only on request):

- The inspector offers `Fetch page info` for a bookmark in a normal library that is not deleted. The server reads the page's title, description, and icon; this client never contacts the page. Nothing is looked up automatically, and no page content is kept or shown.
- It shows the `pageTitle`, with `Use as title` while that differs from the title, and the read-only monospace `canonicalUrl`. `Use as title` only fills the title field; saving is a separate step.
- Written notes stay unless `Replace notes with the page description` is checked, which appears only when there are notes, and the result says when they were kept. Looking up waits until a changed address or notes are saved or discarded, and notes are locked meanwhile, so nothing typed is lost.
- Failures stay in the section: `enrichment_url_blocked` and `enrichment_fetch_failed` are explained, other errors show their message. When only the icon failed (`faviconError`), the rest counts as fetched and the section says why the icon is missing.
- A vault has no button, only a note that page lookup is disabled to keep private URLs off the network.
- Afterwards, successful or not, the library tree, searches, and audit events are invalidated.

Multi-select and batch operations (`POST /nodes/batch`, one transaction):

- Every row starts with a checkbox. Shift-click extends the selection, and the checkbox in the folder toolbar selects all or none and shows a partial selection. The selection belongs to the open folder: switching library or folder, a successful action, Clear, and Escape empty it. Items hidden by a filter are never acted on.
- While anything is selected, the batch bar replaces the rest of the folder toolbar: Move, Tags, Star, Unstar, Delete, and Clear. With only deleted items selected it offers Restore.
- Tags, Star, and Unstar are disabled with a reason when the selection includes anything but bookmarks. Mixing deleted and current items, or selecting more than 200, disables the actions with a reason too.
- Move leaves out the current folder, the folders being moved, and their descendants. Tags adds typed tags or removes tags the selected bookmarks carry. Delete is confirmed with `ConfirmDialog` and counts folder contents; a delete without folder contents offers Undo.
- Failures stay in the bar or dialog and keep the selection.

Library settings (a toolbar icon, also available for an unlocked vault):

- Rename, up to 120 characters. Failures stay in the dialog.
- Delete is confirmed with `ConfirmDialog`, which says that bookmarks and sync mappings are removed for good. The only normal library cannot be deleted and the dialog says why; `last_normal_library` from the server shows the same reason. Afterwards the next library is shown.

The Duplicates dialog (`GET /libraries/{id}/duplicates`, read only while open and not cached):

- Copies are grouped by normalized address, with title, path, time added, star, and tags. `suggestedKeepNodeId` is kept by default; radios change it.
- Each group has `Merge tags & notes`, on by default and covering the star and reading state, and `Merge group`. Merging re-reads the list, the library tree, searches, and audit events. Failures stay in their group.

### 4.2 Search Page

The server searches (`GET /api/v1/search`); the page neither matches nor ranks.

- The URL carries `q`, `libraryId`, `tags` (comma-separated), and `starred` (`true`). Typing reaches the URL after a short pause, and results on their way never overwrite what is being typed.
- Nothing is requested until there is a query, a tag, or the star filter; a library alone does not start a search.
- The filter bar holds the query, a normal library, tags, `Starred`, and `Include unlocked vault`. The query has its own line. The rest share one from 60rem of page width and wrap below that. Controls answer at once while the previous results stay until the new ones arrive.
- A result shows its type, title, star, up to three tags, one line of notes, the address, and its path, and links to the item in Libraries. From 44rem of page width the path and tags move to a column on the right, and below that they follow the address. The total count is shown, and `Load more` appends the next `nextCursor` page. When a later page fails, the earlier ones stay and Retry sits below them.
- `Include unlocked vault` is off by default and kept in the URL as `includeVault`. Results from a vault carry a lock mark and link to Vault. On `vault_unlock_required` every result goes and an inline notice links to `/vault` and offers to search without it. These results are not cached once off screen.

### 4.3 Spokes Page

This page lists spokes, their bound sync peers and recent activity. From 64rem of page width recent activity sits to the right of the spokes.

- A spoke shows its name, platform, spoke type, trust level, and last seen time.
- A peer shows its resolved name, available browser and profile information, bookmark access and last seen time. The list, projection simulator and file transfer picker distinguish peers with identical names by a short ID suffix.
- Matched sync profiles link to `/sync/{profileId}`, with the default match and disabled profiles marked.
- Each library shows its cursor as `applied / library head` clock, how far behind it is, and the last sync time.
- Open conflicts link to Conflicts.
- The empty state explains how signing in registers a spoke.
- Recent activity lists the latest 30 audit events: a readable event name, a one-line summary for some events (such as the counts of a batch or merge, or the source format of an external import), library, peer name and available browser information, time, and the expandable monospace `payload`. Unknown event types get a readable name from the type. `eventType` in the URL filters by one type, and unknown values fall back to all activity. Loading, empty, and error states affect only this section. Manual sync, conflict resolution, transfers, and library edits in this client invalidate the list.

### 4.4 Sync Page

Displays:

- sync profiles
- target selectors
- include/exclude/readonly rules
- preview history
- last sync status

Profile management exposes profiles, targets and rules. Show the API error code and message on failure. Creating a normal library requires an explicit user action, never an implicit sync preview side effect.

- Rules are scannable ordered rows. Save and Discard appear only on an edited row, and saving one row keeps unsaved edits in the others.
- The page states the rule semantics: rules are evaluated by ascending `Order`, the last match wins, normal libraries are included when nothing matches, and Vault is always excluded. A profile without targets is the fallback for any sync peer.
- The profile settings delete a profile after a `ConfirmDialog`. The only enabled manual profile cannot be deleted and the page says why; `last_enabled_manual_profile` from the server shows the same reason in the dialog.
- A profile is Manual or Scheduled. Scheduled adds `Schedule interval (minutes)` (whole, 5–1440, default 30), and the list and profile heading show the interval. The profile sets the default scan interval. Local scheduled sync settings control automatic application separately. The only enabled manual profile cannot become scheduled and the page says why; a refusal from the server shows the same reason.
- Simulate projection asks the server where every item of a library lands under the saved rules (`POST /sync-profiles/{id}/simulate`). It takes a library, vaults included, and optionally a sync peer. The result shows the Included, Readonly and Excluded counts, whether the chosen peer matches and uses this profile, and the nested items, each with its projection and the rule that decided, or that none matched. For a vault it explains why it is left out and lists nothing. When the profile changes afterwards, the result is marked as outdated. Failures stay in the section.
- Where the host supplies local bookmark sync, so only in the extension, one Folder sync section above the profiles holds the whole sync: linking, preview, decisions, apply, and mapping rebuild (section 4.4.1). Dashboard Web shows the profiles and the history without it.
- `/sync` may select the first profile. `/sync/new` creates one. `/sync/{profileId}` edits the named profile and reports a missing profile. The shared sync layout owns folder sync and its preview.
- The page has three parts: this browser's own sync (Folder sync with Scheduled sync close below it), profiles, and Recent previews. New profile, and the profile switcher on narrow pages, sit on the profile part's own heading line. Wide pages put a profile's settings beside its targets, with rules and simulation at full width.
- Recent previews lists the last 15 merge plans across peers: time, peer name snapshot and available browser information, library, status, and the counts to the peer, to the cloud, and of open conflicts. A preview, a decision, an apply, or a rebuild reads it again. Its loading, empty and error states stay inside the section, so profiles remain usable.
- The extension sync page shares one status query for the preset, interval (5–1440 minutes), automatic application switch and last outcome. Scan now is always read-only. Only scheduled tasks with automatic application enabled may commit a conflict-free plan.
- Folder sync accepts push, pull or bidirectional bindings and supports path and title exclusions.

Shared UI requirements:

- `packages/amagi-app-core` / the shared frontend app layer is built on SolidJS 2.0 + DaisyUI + Tailwind CSS and Effect layers; bookmark management should no longer be assembled from demo forms or unstyled raw controls inside Dashboard / Extension.
- The shared layer provides the bookmark tree, editing, move, delete and restore actions, peer transfer, command search, responsive layout and query states.
- Files and browsers share direction, scope, exclusions and preview decisions. The file adapter decodes documents into ordered nodes, serializes the result and reads back the destination for verification. The extension adapter reads and writes through the native bookmarks API.
- The extension popup is the compact form of the full amagi extension SPA. It should carry the main entrypoints for cloud bookmark CRUD, search, sync preview/apply, HTML import/export, and native browser tree transfer. Because width is constrained, the popup can reprioritize hierarchy through navigation menus, tabs, drill-down views, command palette, and bottom actions, but core functionality must not be moved permanently to options-only workflows.
- Extension options / side panel reuse the same routes, feature components, and data layer. Options mainly carries connection settings, permissions, debugging, long forms, and advanced configuration; side panel provides a wider layout for sustained management. An action may be options-only only when browser capability or file-selection constraints explicitly require it.
- Dashboard uses browser history. The popup, options page and side panel use the same route tree with separate memory histories and service containers. Each host supplies its surface name, application identifier and localized label key and authenticated home route in `hostConfig`. Its stylesheet imports the shared styles and declares its own Tailwind source paths. Hosts supply storage, the auth entry factory, the HTTP transport, and the local bookmark sync and tab capture capabilities (each explicitly `null` when unsupported). Hosts without a background may leave out `scheduledSync`, and hosts that need no grant to reach an origin may leave out `requestOriginPermission`.
- The host mounts the shared router and Solid shell once the typed `AppServices` are constructed. Before mounting, the extension popup opens its view session and seeds its memory history with the recovered addresses. Until the route is known only a centered spinner shows, not a skeleton: the popup may return to any page, so its layout cannot be predicted. The popup HTML inlines the same spinner to show before any script loads. Once the app shell is there, `BootScreen` shows it in the content area until the page is ready.
- UI must be responsive for:
  - desktop Dashboard wide screens
  - mobile Web / PWA narrow screens
  - browser extension popup
  - browser extension side panel / options page
- The shared app package does not own auth or API base URL; Dashboard Web / Extension Web bind the API client, authorization header, feature flags, navigation/history, and host capability adapters through Effect layers at the composition root.
- DaisyUI theme configuration, Tailwind tokens, and shared layouts/primitives live in `packages/amagi-app-core`, so Dashboard and Extension do not fork separate button, table, and tree-node styles.
- Feature components should not keep API fetches, auth-header assembly, URL construction, browser API mocks, or chains of effects that propagate data long-term; that logic belongs in route loaders, TanStack Query, client packages, TanStack Store, or RxJS stream boundaries.

**Addresses and the view session**

- What a page is about goes in its path: the library, the folder, the vault, the sync profile, and tasks of their own such as creating something or importing and exporting. How it is looked at is a search parameter declared with TanStack Router `validateSearch`: search terms, filters, the selected item, library dialogs, and the peer and formats of a transfer. Copying a Dashboard link leaves out unsaved edits.
- `/libraries`, `/sync`, `/vault` and `/vault/libraries` name no item. Navigation, the default home page and the return after a deletion use them. The route reads the list in `beforeLoad` and redirects to the first item, so the address on the way never counts as a page that was entered: it stays out of the history and the view session, and clears no entry. The read shares the TanStack Query cache with the pages. Do not choose the default with a `<Navigate>` after a component has mounted.
- With nothing to choose, `/libraries` leads to the page for creating one, while `/sync` and `/vault` stay and show their empty state. If the list cannot be read, the address stays, the layout shows the error and a retry, and a successful read enters the address again.
- A layout route holds what stays the same across its child addresses. A child can be an address and nothing more: the bookmark pane is in the layout and the folder route only says which folder to list, so switching folders does not rebuild the pane.
- `useDraft` uses `draftSchema` to validate original values and edited fields. On restoration and after partial saves it retains changes only where the original value still matches and the edit still differs. `useViewState` restores checked rows, scroll positions and preview references using their declared schemas. Unmounting detaches subscriptions. Cancelling, saving successfully or changing the edited object clears the corresponding draft.
- Creating a peer and editing an existing peer have separate drafts. Edits to an existing peer are restored field by field after loading its metadata. Saving successfully or changing the peer, target folder or transfer direction clears the previous draft.
- For `useDraft` and `useViewState`, the `key` is local to the route, as in `"create"` or `["edit", nodeId]`. Where the component is mounted decides the route, along with the parameters in that route's own path. The same form in two libraries is therefore two entries, and a component need not know where it is placed.
- `ViewSessionService` owns the current login’s page history and resources. Routes and domain services both acquire a `ViewResource<T>` through `viewSession.resource({ owner, key, schema })`. The owner and key identify a single resource with one schema and observable value. Resources can be declared after loading the snapshot. Restored values must pass Standard Schema validation before publication. A failed check removes only that entry. Late results cannot overwrite newer edits.
- `useRouteResource` binds to the nearest match (`kind: "route"`). Committed navigation releases resources of exited matches and retains those of active parent layouts. Domain services own cross-page tasks in the session (`kind: "session"`). `open()` restores them as soon as it has confirmed the login, without waiting for the first navigation. `opened$` emits once restoration has finished or failed. No snapshot replaces a value set after that. Completion or dismissal calls `clear()` to remove the value. Calling `release()` ends the resource lifetime and rejects late writes. Closing the surface preserves snapshots. Login invalidation or expiry prevents restoration.
- The extension supplies memory-only `StorageService.sharedSession`. Only the popup enables `resumesViewSession`. The auth service supplies an isolated view area. Its snapshot contains only addresses, entry references, the schema version and the last activity time. Popup dismissal does not exit a route, so drafts belonging to active matches can be restored. Only committed navigation changes the active chain. Preloading and cancelled navigation leave entries alone.
- `staticData.resume` opts into restoring the path and validated query parameters, up to 30 addresses. Only pages people stay on declare it: `/sync` still syncs folders when there is no profile, so it can be restored. `/libraries` only stays when its list cannot be read, so it does not. History holds no drafts. Entering Vault, private search, auth callbacks or capture clears exited matches and never saves these pages.
- `staticData.privateView` marks Vault and searches that include private libraries. Entering a private area clears saved tasks. New tasks there stay in memory and are discarded on exit. This applies even if only the query parameters change. Ordinary pages can omit their addresses from history without ending independent tasks.
- Expanded folders, merge preview filters and query results are not kept. Query results are fetched again. With a library ID in the address, the bookmark tree is requested alongside the library list and shown once the list confirms the library.
- Local sync keeps a preview reference and the sync scope, never the plan itself. On reopen, recheck the binding, plan status and expiry, cloud revision and local tree digest. An invalid plan requires a new preview. Restoration never applies changes. File transfers require selecting the file again.

#### 4.4.1 Folder sync

- The section title carries Rebuild mappings where the host can rebuild them. The dialog opens with a dry run and shows the links kept, added and removed and what stays unmatched on each side. Only an explicit confirmation applies it, which also drops the plan on screen, since it was made from the old mappings.
- A warning says when the last sync reached the cloud but is not finished in this browser, as after the page was closed half-way. Previewing the link again finishes it. A plan that is still on screen says itself what is left and can be applied again.
- Apply asks for confirmation, with saving as the scheduled preset next to it. The counts of creates, updates, moves and deletes in both directions stand beside it, and so does the reason while it is blocked.

Peer Binding Bar:

- New links default to all bookmarks in this browser and the normal library root. Existing links take precedence. A browser root with writable folders supports two-way sync and pull. Choose a writable folder in the conflict row for a new top-level cloud item. Read-only folders allow push only.
- The fields read as a sentence: browser folder, direction, then Amagi library and folder. From 64rem of page width they share one line. Narrower pages move the direction to the next line, and the narrowest stack them while library and folder stay side by side. Exclusions and the replace option for this run follow, then a last line with the link's state on the left and its actions on the right.
- A link shows Not linked yet, Initial Reconcile, or the clock and time of its last sync. A changed link is saved before it can be previewed, and the change drops a preview it outdates. Unlink removes the link only.
- An initial reconcile says that nothing will be deleted.

Wrapper Root Suggestion Card: when a new folder was put around the linked bookmarks, a card above the tree says which folder, how many items it covers and their share. It offers linking the inner folder instead, adding the folder to the cloud, or keeping the cloud's flat structure, each with its effect. A decision can be reset. After a merge that moved the link inwards, the bar follows it.

3-Tier Merge Preview Tree:

- Hard conflicts come first and block Apply. Each says what collided and offers only the decisions the server allows for it.
- Suggested matches show their likelihood and the evidence, and can be accepted or undone. They do not block Apply.
- Auto-resolved items are folded away behind their count and laid out only on demand.
- Every decision is sent to the server, which recomputes the plan; the page shows that result and never predicts it. A refused decision leaves the plan as it was, with the reason above it.
- A row that has a decision also has Reset decision (`resetItemIds`), in every tier, since an accepted match moves to the auto-resolved items.
- A plan that is already applied is only left to finish, so its decisions are disabled.

Magic Wand Toolbar, above the tree and kept in view on wide layouts:

- The menu accepts all suggested matches; keeps the browser, the cloud, or both for all undecided conflicts; or keeps the cloud's or the browser's titles where a conflict is in the title only. Each entry shows how many items it would decide and is disabled at zero. Decided items are never changed. Reset all decisions sends `clearResolutions`.
- The menu is a native popover anchored to its button, so Escape and outside clicks close it. A browser without CSS anchor positioning shows it centered.
- The conflict navigator shows how many hard conflicts are resolved. Previous and Next go to the nearest undecided conflict, around both ends. They open it, focus it, scroll it into view and outline it, and clear a filter or search that hides it. Both are disabled when none is left.
- Filter chips show all items, hard conflicts, suggested matches, or auto-resolved items, with counts. Search matches every word in titles, addresses and folders, those of all three versions included. Folders above a match stay as plain rows, so the tree still reads. With no match the page says so and offers Show all.
- Filters, search, opened rows and the current conflict last as long as the plan; a new preview starts over.

3-Way Diff and Custom Edit:

- A row's title opens the comparison: Last synced (`Base`), This browser (`Local`) and Cloud (`Remote`), side by side from 40rem and stacked below that, as in the popup. Each shows title, address and folder, or that the item is not present. Undecided conflicts start open.
- When a local write converts an address, the preview shows both addresses outside the collapsed rows. Both addresses are searchable.
- A value is marked when it differs from the base or, without a base, from the other side. The mark is also announced to screen readers.
- Edit manually appears where `custom_edit` is allowed, except on separators. The form starts from the merged title and, for a bookmark, the address. A title is required, and the address must be one that Libraries would accept. It submits `custom_edit` with `customTitle` and `customUrl` (`null` for a folder), stays open with the draft if refused, and closes once saved.

### 4.5 Vault Page

Private libraries unlocked with a passkey or authenticator app (TOTP / single-use recovery codes). Behavior is in section 8.

- `/vault` and `/vault/libraries` open the private area. `/vault/libraries/new` creates a private library. `/vault/libraries/{vaultLibraryId}/{folderId}` opens the selected library, retaining its address while locked. Omit the folder for the root. `/vault/security` manages user credentials.
- The Passkeys section lists, registers (optional nickname; extension origins default to extension-bound Scheme A and can optionally pick Dashboard-shared Scheme B), and deletes passkeys. Every listed passkey shows its status on the current page (`Available`, `Available (shared with Dashboard)`, or `Unavailable`) along with the exact reason when unavailable (different domain, different extension, disallowed origin, or WebAuthn unsupported).
- The Authenticator app (TOTP) section shows active status, remaining recovery codes, a vector-SVG QR setup wizard, copy/download recovery codes, regeneration, and disable controls.
- Sidecar setup and strong recommendation: initiating passkey registration while TOTP is disabled prompts the user first to set up TOTP (explaining the domain-change lockout risk and seamlessly handing the returned `stepUpToken` straight into passkey registration after saving recovery codes), with an option to skip. Whenever passkeys exist without TOTP, a strong warning banner stays visible and a dismissible reminder modal pops up once per browser session (`storageService.session`).
- A locked vault shows the methods available here: `Unlock with passkey` when a compatible passkey exists on the current origin, a TOTP / recovery-code form whenever TOTP is enabled, or both setup actions when no factor exists yet.
- An unlocked vault shows a status strip (displaying Passkey, TOTP, or Recovery code plus remaining time) and the Libraries workspace, without HTML import, export, or Duplicates. Beside the vault switcher, the toolbar still opens Vault security (Passkeys & TOTP), and renames or deletes the vault.
- Failed creation, registration, TOTP setup, and unlock stay where they happened. Loading, empty, and failed lists each have their own state with Retry.

### 4.6 Conflicts Page

Lists recorded sync conflicts. Conflicts of a merge plan are decided in its preview (section 4.4.1).

- The URL carries `state` (`open`, `resolved`, `all`; default `open`) and an optional `libraryId`. Invalid values fall back by derivation.
- Each row shows a readable type name, the library, the peer name and available browser information, the time, the summary, and expandable monospace `details`. Unknown types get readable text from the type name.
- Open conflicts offer Keep server, Keep local, Duplicate both, Skip or exclude, and Mark resolved. The first three pick a version and form one group. The last two step around the conflict and form a second, quieter one. Each is confirmed in a `ConfirmDialog` with an optional note, which survives a failed request.
- `Execute resolution action` is checked by default, with one line on what the choice does: reset the sync position of this browser on the server, clear its stale link, put a copy in the `Amagi Conflicts` folder, or add an exclude rule for the folder. Unchecked, the dialog says that this only records the choice. Mark resolved has nothing to execute and shows no checkbox.
- Resolved conflicts are read only and show when, how, and with what note they were resolved, and `executedAction` as a sentence with its expandable record.
- Resolving invalidates the conflict and device queries whether or not it succeeds, because the conflict may have been resolved elsewhere. Executing also invalidates libraries and sync profiles.

### 4.7 Client Settings Page

Displays:

- client-local system settings; these settings are stored only in the current client’s persistent storage
- basic configuration collapsible panel: API endpoint draft input, Save, Reset, Check connection, connection status, and explanatory copy
- auth session management: current source type, login state, user information, source/session switcher, login, and logout
- auth source management: OIDC sources loaded from server meta; users enable one or more sources; at least one source remains enabled; disabling a source clears that source’s local login state
- preferences collapsible panel: language, theme, list density, and spoke alias
- quick capture collapsible panel, where the host has a web address (`hostConfig.captureUrl`): a bookmarklet with a copy button
- advanced settings collapsible panel: log level selector

Client Settings does not carry business CRUD. It answers which server this client connects to, which login sources are enabled, which login state is selected, what debug log level is active, and how this client looks.

Client Settings must follow this structure:

- Basic configuration is a collapsible panel. On narrow screens and in the extension popup, non-critical explanatory copy defaults to collapsed while status summaries and primary actions remain visible.
- The server API section contains the endpoint input, Save, Reset, explanatory copy, connection status, and Check connection. Input changes only update local draft state; Save commits to client-local persisted settings and triggers one connection check; Reset returns to the last saved value. Checking or saving an HTTPS address other than localhost first asks the host for `requestOriginPermission`; a refusal shows an error and stops there.
- The auth session management section first shows the current session. When no current session is selected, show “No current selected session.” or equivalent English copy. When a current session exists, show source type, session status, user/subject information, and error message when present.
- The current session switcher is only enabled after server meta connection succeeds. It lists all enabled sources and their logged-in / logged-out state. Authenticated entries provide switch-current and logout actions; unauthenticated entries provide a login action.
- The auth source management section is only enabled after server meta connection succeeds. The multi-select list comes from server meta; at least one source remains enabled; disabling a source clears that source’s local login state.
- The current session shows the app, the environment suggested by the server, and the optional spoke alias. The list distinguishes identical names with a short ID suffix.
- Preferences are `locale` (`system`, `en`, `zh-CN`), `theme` (`system`, `light`, `dark`), `density` (`comfortable`, `compact`), and `spokeAlias` (trimmed, 80 characters) in `ClientSettings`. Language, theme, and density apply at once, without Save. Explicit languages are listed by their own names; `system` follows the browser language list and falls back to `en`. Settings stored without these fields take `system`, `system`, `comfortable`, and an empty name.
- The shell keeps the document in step: `lang` is the resolved BCP-47 locale (`en` or `zh-CN`, never `system`), `data-density` the density, and `data-theme` is `amagi` or `amagi-dark`, or absent for `system`, where the stylesheet follows the system.
- Dashboard and extension users save a spoke alias explicitly. The auth client sends it as `spoke.displayAlias` with user info for the signed-in source, or on the next sign-in. Clearing it restores the inferred name. Peer names are independent.
- Advanced settings is a collapsible panel. Initially it only contains the developer log-level selector and explains that debug/trace levels increase console diagnostics.
- Dashboard, extension popup, extension side panel, and extension options share the same Client Settings semantics, changing only density and default panel expansion by container width.

### 4.8 Capture Page

`/capture` saves one page, on one sheet. Its fields form three groups: what it is (address, title, star), where it goes (library, folder, tags), and notes. From 52rem of page width the destination sits beside the other two.

- The URL carries `url`, `title`, and `text`, the Web Share Target parameters. Without `url`, the first `http(s)://` address in `text` is used and the surrounding text becomes the note. Sharing again into an open window starts over.
- Only `http(s)` addresses are accepted, because any page can link here. Nothing is saved without a submit.
- Library and folder default to where this client last saved (`amagi.capture.target`), otherwise the first normal library's root. Vaults are not offered.
- Once typing pauses on a valid address, `lookupNodesByUrl` runs. Matches show in place with their path and a link to Libraries; they never block saving. Answers are not cached, and a failed lookup is stated quietly.
- Saving is one `createNode` request with inline `meta`, which carries only what was filled in. Success clears the form and invalidates the library tree, search, and audit events. The capture page also clears its share parameters on success. A failure keeps the form.
- Hosts with `tabCapture` can prefill an untouched address on the capture page from the active tab. `Save open tabs` lists this window's web pages with checkboxes, target, optional new folder, and `Skip duplicates`, and sends at most 200 through `batchCreateNodes`. Other hosts show none of this.
- The session resource `capture.activeTask` holds one `CaptureTask`. Every call to `CaptureService.begin` assigns a new UUID and replaces the active task, even for identical inputs. The draft is a `CaptureDraft` value object. Only changes to its contents advance the task’s local `revision`. Ordinary navigation and reopening the popup preserve the task ID, revision and draft. Restoration reloads libraries and folders and checks for duplicates without submitting.
- `CaptureDialog` subscribes to `activeTask$` and binds `update`, `save` and `discard` to the task ID. Stale callbacks cannot act on another task. A successful save clears the task only if its ID and revision still match the submission. Failure preserves the input. The form is disabled while saving, since editing on and submitting again would create a second bookmark. The separate `/capture` page shares the form and save logic, with share parameters initializing only that page’s form.

### 4.9 Installable Dashboard

- `manifest.webmanifest` makes the dashboard installable and a share target for `/capture`. A share that arrives signed out leads to sign-in and has to be repeated.
- `sw.js` is registered in production builds only and nothing waits for it. It is network only: it stores nothing, passes `/api/*` and every non-page request through untouched, and answers a page load that fails with a short offline notice.

---

## 5. State Management Strategy

### 5.0 Client Service Container and Auth State

Cross-component state such as server API source, server meta, enabled auth sources, selected auth source, login sessions, theme, and log level must not be bound to page-local variables. It should be owned by immutable domain services/controllers created at the host composition root, then bridged into Solid through fine-grained reactive read adapters such as `useObservable` returning Solid `Accessor<T>`. Future domain services should follow the same style: Solid is a UI rendering library, not the owner of business state machines, output-local readiness decisions, selection of host adapters, or API/client derivation logic.

`AuthService` is the standard frontend auth domain service:

- Identify dependencies with Effect `Context.Service`. Resolve them with `yield*` in `Layer.effect` and pass them explicitly to domain constructors. Do not look up dependencies inside service methods or add a UI provider per service.
- Internally, the service owns the SecurityDept token-set registry, related SecurityDept services, host environment, persistence adapter, callback/location/history/fetch/storage capabilities, and any other necessary host boundary.
- The SecurityDept registry is the multi-client/source/session truth. Amagi must not maintain a second registry of clients, sessions or the current selection.
- `AuthService` exposes per-source sessions through `sessions$` and the selected source’s authentication state through `isAuthenticated$`. `AppServicesProvider` binds authentication, the connection snapshot and current settings once with `useObservable`. Components read the resulting accessors through `useAppServices()`. The settings page subscribes to the session list while mounted.
- `ServerConnectionService` probes the API server and reads public metadata. The settings page can probe a draft URL before committing it. Pages call `solid-sonner` directly for notifications after an action.
- `ready` must always be defined against the concrete output a caller depends on instead of acting as a shared lifecycle stage. If a consumer only needs the first `settings$` value, settings readiness is enough; if it actually gates on `isAuthenticated$`, auth readiness must be defined against that output instead.
- Complex auth events, SecurityDept auth event streams, background/session restore, callback resume, browser extension messages, and similar flows use RxJS bridges over SecurityDept Observable / Subject-like APIs. Ordinary local UI interaction stays in component signals or `@tanstack/solid-store`.
- TanStack Router guards, TanStack Query query clients, API client factories, and other non-component contexts fetch `AuthService` directly from the host’s typed services. Do not create extra UI context propagation paths for them.

Requirements:

- Dashboard localStorage and Extension chrome storage are persistence adapters, not state sources read and written directly by page components.
- Login state is expressed by streams or service methods derived by `AuthService` from the SecurityDept registry/service.
- Application components must not inspect `access_token`, `tokens.accessToken`, or localStorage token fields to decide whether a user is logged in.
- `devBearerToken`, `manualBearerToken`, `fallbackBearerToken`, and similar manually entered bearer fields must not enter formal UI or persisted configuration. Debugging needs should use a development/mock service with the same shape as the formal auth service.

### 5.1 Server State

Server state belongs in TanStack Query (`@tanstack/solid-query`) by default. Query-owned state includes:

- current user
- libraries
- tree data
- search results
- spokes/clients
- profiles/rules
- conflicts
- unlock state

Do not use component-local `createEffect` + `createSignal` as the primary data fetching and caching strategy. In Solid Query v6 (Solid 2.0 native async model), reading `query.data` participates in `<Loading>` while pending and propagates errors to `<Errored>`; when rendering inline error alerts or local loading states, check `query.isSuccess` before reading `query.data`. Invalidation, optimistic updates, retry, background refresh, and error states should be expressed at the Query boundary.

A disabled query never resolves, and its pending read holds every update committed with it. Mount the component that owns a query only when its inputs exist instead of toggling `enabled`. Close dialogs and navigate from the promise `mutate` returns, because writes inside mutation callbacks wait for the refetches they trigger.

After a successful nonrecursive delete or restore in a normal library, replace the node in the idle tree cache with the server response. Mark the tree stale so its library clock can be revalidated, and refresh search and audit queries. Refetch the tree for recursive changes, Vault operations, failed writes or an outstanding tree read.

### 5.2 Route State

Dashboard Web and Extension Web SPA routing defaults to TanStack Router (`@tanstack/solid-router`) + URL. Router-owned state includes:

- selected library
- selected folder
- search keyword
- filters
- pagination
- active tab

Route loaders can cooperate with Query preload / `<Loading>` to avoid hand-written loading waterfalls on initial page entry.

### 5.3 Form State

Create, edit, move, import/export, sync profile/rule, and connection settings forms default to TanStack Form (currently via the thin Solid 2.0 `createForm` adapter over `@tanstack/form-core` + `@tanstack/solid-store`). The form layer owns:

- field-level validation
- submit lifecycle
- dirty / touched state
- disabled / pending state
- server error mapping

Do not split complex forms into scattered `createSignal` and ad-hoc `onInput` combinations.

### 5.4 Local UI State

Only retains short-lived interaction state, such as:

- modal open/close
- drag state
- selected rows
- right panel collapse
- inline form draft

Cross-component local UI state uses Solid signals / `@tanstack/solid-store`, for example selected rows, command palette, panel layout, and active transfer drafts. Server data, API response caches, and the bookmark tree source of truth do not belong in local UI stores.

### 5.5 Asynchronous Event Streams

Complex streaming or multi-source events use RxJS, for example:

- extension background / popup / options messages
- browser capability detection state
- sync progress / pending preview recovery
- debounced command/search input with cancellation

Ordinary CRUD requests and single preview/apply requests do not need RxJS; they remain Query mutations.

---

## 6. Recommended Component Layers

### 6.1 Route Layer

Responsibilities:

- route params
- loader
- page assembly

### 6.2 Feature Layer

Responsibilities:

- libraries
- search
- sync
- vault
- conflicts

### 6.3 Shared UI

Responsibilities:

- tree view
- data table
- badges
- forms
- dialogs
- diff viewer

---

## 7. Page Detail Recommendations

### 7.1 Tree View

`BookmarkTree` indexes the flat node list and owns ordering, paths, descendant counts, and move targets. It is pure and tested on its own. The folder tree uses roving focus and lists only live folders. Long lists skip offscreen rows with `content-visibility`; introduce full virtualization when real libraries need it.

### 7.2 List View

Rows show the type, title, tags, star, host, and last change. Under 34rem of list width the title has its own line with the host and tags below it, and a folder's item count stays on the right of the same line. From 34rem the host or count lines up as a column, and from 42rem the date does too. Use TanStack Table when a view needs column models or multi-row selection.

### 7.3 Details Inspector

Shows title, address, folder, star, tags, notes, reading state, sort key, dates, and the number of contained items. Fields are grouped by question: what it is (title, address), where it is filed (folder, sort key), and what you made of it (reading state, star, tags, notes). With unsaved changes, Save and Discard appear in the fixed footer and Delete shrinks to its icon. Drafts are keyed by saved value, so a background refetch does not discard typing; a field the server did change takes the server's value. Bookmarks also have the page info section of 4.1.

### 7.4 Diff / Preview Viewer

This is a critical component. Should at minimum show:

- server -> local changes
- local -> server changes
- conflicts
- readonly violations
- affected counts

The merge preview (section 4.4.1) adds a three-way comparison per item, filters, search, and bulk decisions.

---

## 8. Vault Interaction Design

### 8.1 Default Isolation

Vault should not be mixed into the normal tree like a regular folder. It should be clearly distinguished at the navigation level.

### 8.2 Unlock and Step-Up Flow

1. Passkey unlock: request a challenge from the server (which resolves Scheme A or extension-shared Scheme B from the `Origin` header), ask the browser for an assertion (`auth/webauthn.ts`, injectable as the host's `webAuthn`), send the assertion, receive an unlock session, and only then read the tree.
2. TOTP / recovery-code unlock: submit a 6-digit TOTP code or single-use recovery code (`POST .../unlock/totp`) from any trusted origin or extension, receive an unlock session, and then read the tree.

Whenever the account already has any vault factor (passkey or TOTP), adding or deleting a passkey, enabling TOTP, regenerating recovery codes, or disabling TOTP requires a single-use `stepUpToken` from unified step-up verification (either WebAuthn `/api/v1/auth/webauthn/step-up/{start,finish}` when a compatible passkey exists on the current origin, cross-domain `/api/v1/auth/totp/step-up`, or the token handed off directly from sidecar TOTP setup). Passkey deletion, recovery-code regeneration, and TOTP disable send the token in `X-Amagi-Step-Up-Token`. Cancelling the dialog performs no mutation, and factor verification errors (`401 webauthn_verification_failed` / `401 totp_verification_failed`) stay inside the dialog without invalidating the OIDC session.

Extension hosts natively run WebAuthn and TOTP by default; an explicit `hostConfig.passkeyChecksElsewhere` override remains supported for hosts that delegate passkey checks to the Dashboard.

An unlock applies to the current authenticated page context. Normal and private trees use separate query keys. Private trees are scoped by library and unlock session. Private searches follow the active grants. Login invalidation clears the query cache.

### 8.3 Unlock State and Locking

- The strip shows `ShieldCheck`, the authentication method, the remaining time, and `Lock now`.
- The vault returns to its locked sheet when the time is up, on `Lock now`, and on `vault_unlock_required`. Expiry does not wait for the server: in-flight reads are cancelled first, because they would hold the change back.
- Vault trees have no cache time, so what was read is dropped as soon as the workspace leaves the screen.

### 8.4 Vault in Search

Off by default; see section 4.2.

---

## 9. Sync Management Interaction Design

### 9.1 Profile Editor

Should support:

- Basic info
- mode
- direction
- enabled
- target selectors
- ordered rules

### 9.2 Rule Editor

At minimum support:

- action
- matcher type
- matcher value
- reorder

### 9.3 Preview Page

Must be readable, not just raw JSON. Should include:

- counts in both directions
- items in three tiers, hard conflicts first
- a three-way comparison per item
- apply button, with the reason while it is blocked

### 9.4 Conflict Resolution

A merge plan is decided in its preview (section 4.4.1):

- keep the browser's or the cloud's version, or both
- edit the outcome manually
- decide in bulk, and reset one or all decisions

The Conflicts page (section 4.6) settles recorded conflicts:

- keep server
- keep local
- keep a copy in the conflict folder
- skip, or exclude the folder
- mark resolved manually

---

## 10. UI Style Recommendations

### 10.0 Visual System

Amagi reads like a well-made private catalogue: warm paper, soft brown ink, and quiet tools. Warmth comes from materials and soft light and shade, never from a yellow cast over the page. The look does not depend on the mascot, and `components/layout/brand.tsx` is the only place the shell draws the product identity.

**Colour roles.** Each hue has one job. `styles/theme.css` defines both themes; components never write literal colours. Neither theme uses black or near-black fills, and the light theme has no inverted panels.

| Role | Tokens | Used for |
| --- | --- | --- |
| Paper | `canvas`, `rail`, `surface`, `surface-raised`, `surface-subtle` | page, navigation, sheets, overlays, wells |
| Ink | `ink`, `ink-muted` | text and icons, in soft chocolate brown |
| Sage | `primary`, `primary-strong` | the filled action |
| Seafoam | `secondary`, `ring`, `wash-seafoam` | links, focus, selection, healthy state |
| Brass and amber | `accent`, `warning`, `wash-brass` | folders and stars; waiting for the user |
| Brick | `error`, `wash-brick` | deletion, conflict, failure |

`info` and `success` alias seafoam. Text contrast is at least 4.5:1 on every surface it sits on, and colour always accompanies words or a shape. A context has at most one filled action; competing commits use `btn-tint`, and other actions are outlined or ghost buttons.

**Type.** Use Newsreader for the wordmark, page titles and opening lines, Figtree for body text, and JetBrains Mono with ligatures disabled for addresses, paths, identifiers and shortcuts. These Latin fonts ship with the app through Fontsource. Body text is 14px and page titles are 22–26px.

System fonts supply CJK glyphs. Based on the document’s `lang`, `theme.css` selects regional sans and serif families for Simplified Chinese, Traditional Chinese, Japanese and Korean. Other languages use platform defaults. Font selection is independent of translation coverage. The interface currently supports English and Simplified Chinese. Bookmark titles, tags and notes can contain arbitrary characters and use the same system fallback without requesting remote fonts for individual characters.

**Icons.** One voice: lucide outlines at a 1.625 stroke, never filled, two-toned, or outlined in a darker shade. The folder tree uses bare outlines that open with the folder. `IconTile` frames an icon on a soft square where it leads a list row, header, empty state, or confirmation; toolbar buttons and navigation stay bare. A web bookmark's tile shows the first character of its host, or the 16×16 icon the Amagi server cached for it. Carets and disclosure marks are line chevrons.

**Page icons.** No favicon is ever requested from another server or a favicon service, and the client never downloads image blobs in JS to wrap as `object URL`s. Within one signed-in connection, `ResourceGrantService` coalesces `POST /api/v1/auth/resource-grants` to hold an in-memory primary Macaroon grant (proactively renewed five minutes before expiry while views are active and the page is visible, and cleared immediately on server/source change or sign-out). When a bookmark tile nears the viewport, it locally attenuates the grant with HMAC-SHA256 into a short-lived (`<= 300s`) `?resource_token=...` URL bound to `assets/{assetId}` and passes it directly to a native `<img crossorigin="anonymous" referrerpolicy="no-referrer" loading="lazy" decoding="async">` so the browser handles fetching, decoding, and HTTP revalidation natively. Routine primary renewals never rewrite already-loaded `<img>` URLs; an initial load error triggers one forced-renewal retry on a fresh `<img>` element before falling back to the host initial. Libraries, the inspector, and Search share this path; Vault bookmarks always show the character, so no icon outlives the lock.

**Surfaces.** A sheet (`surface`, `workspace-sheet`) sits on paper with a hairline and a faint warm shadow. Sheets never nest, and list rows never get their own box. Group with alignment, spacing, and tone before adding a line. Radii are 12px for sheets and overlays, 8px for controls and rows, and 5px for small parts. Do not use gradients, textures, glass, uppercase eyebrow labels, card grids, metric tiles, badge clusters, dashed placeholders, floating pill navigation, or copy that explains the implementation.

**Spacing and composition.** Choose a block by function and a control by action priority. Use a 4px step expressed in rem. At 40rem of page width only the outer spacing and the gaps between groups grow. Spacing inside a group stays. Parents own spacing between siblings and children own their internal padding. Leave each gap once.

| Relationship | Shared style or component | Narrow / wide |
| --- | --- | --- |
| Align titles, toolbars and content | Use `page-gutter` on a container or `page-inset` on a single sheet placed straight on the page, once per edge | 16 / 24px |
| Independent tasks or settings groups | `section-stack` spaces siblings, `page-sections` clears the scroll end | 24 / 32px |
| A main task and what it is checked against | `page-columns`. From 64rem of page width the reference becomes a 22rem side column | Same |
| Field groups in one form that answer different questions | `field-groups` | 24px |
| Separate clusters of controls on one line | `cluster-row`, and the `actions` of `Page` | 12 / 20px |
| Bounded content | Pair `surface` with `panel-padding`. In lists, pad each entry | 16 / 20px |
| Fields in a task, closely related controls | `form-stack` and `control-stack`. Use `divided-section` for a subgroup needing a rule | 16 and 12px respectively |
| Related actions, heading with actions | `action-group` and `section-heading` wrap as needed. Use `cluster` for icon buttons that act on one thing | 8px, 4px for `cluster` |
| Labels and supporting text | `Field` and `caption`. Preserve error tone and alert semantics | 4px |

Distance states the relationship. A control sits closest to what it acts on: 4–8px within a cluster, 12–20px within a task, 24–32px between tasks, with neighbouring steps easy to tell apart. Group by distance first, and add a rule or a heading only where distance is not enough. Wide pages absorb extra width with columns rather than by stretching one control. Narrow pages move secondary facts under the primary one rather than truncating both.

Forms and control groups use grid `gap` for vertical spacing. Use `CheckboxField` for standalone options with a clickable label. Check the gap between conditional options and the next field in both extension bookmark sync and file sync.

Use `section-title` for task headings, `btn-primary` for the main action, `btn-tint` for a secondary commit and plain or ghost buttons for cancellation or supporting actions. Confirmations use `dialog-actions`, stacked below 22rem of dialog content width. Tree indentation, touch targets, sticky toolbars and full-bleed workspaces have dedicated layouts. Keep those exceptions local.

### 10.0.1 Foundation and Boundaries

- `styles/theme.css` holds tokens, `base.css` the document, `shell.css` the frame, and `components.css` shared classes. DaisyUI emits into sublayers of `utilities`, so overrides of its classes go in `@layer utilities`. Sonner and Chrome's extension page defaults are unlayered, so the rules that answer them are too.
- `components/ui` holds shared primitives: `Page`, `Field`, `SettingRow`, `SegmentedControl`, `Notice`, `EmptyState`, `StatusText`, `IconTile`, `TagInput`, `StarToggle`, `RecordDetails`, `Dialog` / `ConfirmDialog`, and `ReloadButton`. `components/layout` holds the shell and the navigation model.
- DaisyUI remains the source of buttons, inputs, selects, checkboxes, toggles, and modals.
- Layout responds to containers, not the viewport, so every host shares one set of rules. Under 56rem of app width the rail becomes a top strip and a docked tab bar. Under 40rem of page width the workspace sheet goes full bleed and Libraries drills down; from 40rem the folder tree sits on paper beside the sheet, with the inspector as an overlay; from 64rem the inspector docks inside the sheet.
- The frame never scrolls, only the scroll areas inside a page do. A scroll area has to be a positioned container. Otherwise the visually hidden, absolutely positioned controls in it stretch the frame, and focusing one scrolls the whole page out of the window.
- Settings place explanations on paper and controls on a sheet.
- The popup declares `data-surface="popup"` and is 400×600.
- `--row-height` and `--size-field` grow for coarse pointers. Compact density lowers `--row-height` (1.875rem, 2.5rem for coarse pointers) and the padding of two-line rows (`row-roomy`); text and controls keep their size. State transitions last 120–160ms; pages have no entrance animation.
- Success feedback is a toast. Load failures appear in place with Retry. Destructive actions use `ConfirmDialog` and state the effect.
- Controls have a real `<label>`, `aria-label`, or `<fieldset>`; a disabled section says why.
- A change to a lucide icon's props rebuilds its SVG, so put changing classes on a wrapper.

### 10.1 Normal vs Vault

Must have clear visual distinction:

- Vault uses lock/shield style markers
- Normal uses regular folder/bookmark icons

### 10.2 Risk Prompts

Sync and conflict-related operations must have clear prompts; they should not be understated.

### 10.3 High Density but Not Crowded

Designed for power users:

- List density can be slightly higher
- But partitions and status colors must be clear

---

## 11. Accessibility and Keyboard Operation

- `/` opens search or focuses its field; `n` adds a bookmark in Libraries. Both are ignored while typing or in a dialog.
- `⌘K` / `Ctrl+K` opens the command palette, also from a field, and closes it again. It is left alone while another dialog is open. A button in the rail and an icon in the top strip open it too.
- In the palette, up and down move and wrap, Enter runs, and Escape closes. Focus stays in its field (`combobox` with `aria-activedescendant`).
- Folder tree: arrows, Home, and End. List: up and down. Escape closes the composer, then the inspector.
- Dialogs are native `<dialog>` modals, so focus trapping and Escape come from the platform. A click on the backdrop closes them by default. Dialogs on the Vault page differ, because people leave for an authenticator or password manager and click their way back: the backdrop does not close them, and where a TOTP key or recovery codes are shown Escape does not either, only the buttons inside. `closedBy` on `Dialog` sets this.
- The shell has a skip link, and motion respects `prefers-reduced-motion`.

### 11.1 Command palette

`components/layout/command-palette.tsx` is mounted only while open. Every word typed has to match an entry, in either language.

- Go to: the pages of the navigation model, so only Welcome and Client Settings before sign-in.
- Libraries: the normal libraries. Choosing one opens it.
- Actions: theme, language, and density, with the current one marked; and `Lock unlocked vaults`, only while one is unlocked. Locking marks the vaults locked, drops what was read from them, and reports any that stayed open.
- Bookmarks: from two characters on, `searchBookmarks({ q, limit: 8 })` after a short pause, with title, tags, and host and path. `includeVault` is never sent, so vaults are never searched. Choosing one opens it in Libraries; a last entry opens Search with the query. Results of an earlier query are never shown.

### 11.2 Languages

- `i18n` uses `@solid-primitives/i18n`. Settings and palette language options come from `ClientLocale`. The extension's small context menu catalog must cover every supported locale. The default `system` preference tries the exact tag and then the language for each host preference in order, falling back to `en`.
- English catalogs under `locales/en/*` define keys and provide the synchronous fallback. Other catalogs load on demand while the previous catalog stays visible. Each locale's `palette-keywords.ts` supplies both catalog entries and cross-language search terms, so search need not load every full catalog. Tests check each locale's keys, placeholders, navigation and language search terms, and detect unused keys.
- `useI18n()` gives `locale`, `resolvedLocale`, `t(key, params?)`, `formatDate`, `formatDateTime`, `formatNumber`, `formatList`, and `formatRelativeTime`, all reactive to the resolved locale with cached `Intl` formatters. `AppServicesProvider` provides it; without a provider the text is English. Date values are ISO strings or `Temporal.Instant`. Formatting stays on the platform `Intl`: passing a `Temporal` object does not match the existing locale pattern, so the formatter receives epoch milliseconds.
- `{name}` takes a value; `{count:item|items}` and explicit CLDR `{count:zero=…|one=…|other=…}` choose plural wording via `Intl.PluralRules`. Keys and parameters are checked by the compiler.
- Extension sync errors carry separate `code` and `message` fields. Translate known codes at display time and retain unknown diagnostics. Business decisions must never parse display text. Preserve user names, addresses and bookmark titles as data. The stored bookmark separator title stays in English.
- Names people gave, addresses, and messages from the server or the browser's sync service are shown as they come. The bookmark separator's stored title is data and stays English.

---

## SolidJS 2.0 and domain services

- Solid owns rendering and fine-grained reactive interaction. Multi-implementation host ports live in `app/ports.ts` as `Context.Service` (required) or `Context.Reference` (defaulted); the application lifetime and domain services live in `app/layers.ts` using Effect v4 `Context.Service<Self>()(id, { make })` + `static readonly layer` and resolve dependencies with `yield*`. Run `just typecheck`: the remaining requirements of `appDomainLayer` must be strictly `RequiredHostService | Lifetime`. Guards and Solid share `AppServices`; neither creates another service container.
- Follow Solid 2.0 reactive contracts: never destructure reactive `props` and never perform untracked reactive reads at component top level. Derive values with `createMemo` instead of copying them into signals. Keep editable drafts, save and reset in the owning form; lift coordination only for cross-section constraints.
- Keep single-use Solid bindings and simple helpers or type guards at the call site. Extract for genuine reuse, complexity or independent tests. Rendering must not depend on mutable module state.
- Reserve Solid 2.0 two-argument `createEffect(compute, apply)` and `onSettled(() => cleanup)` for external subscriptions, timers and browser APIs; do not sequence domain state through effects.
- `@lucide/solid`'s `solid` export condition points to uncompiled JSX barrel sources, so `@solidjs/vite-plugin` excludes it from Vite dependency pre-bundling; importing from the barrel triggers 2,400+ unbundled `.jsx` requests in dev mode (severely slowing extension popups that re-initialize on every open). Always import icons via single-icon subpaths `@lucide/solid/icons/<kebab-name>`. Likewise, import `effect` (`effect/Effect`, `effect/Layer`, etc.) and `es-toolkit` (`es-toolkit/predicate`, `es-toolkit/object`, etc.) via subpaths to avoid multi-megabyte Vite dev pre-bundles (all enforced by `noRestrictedImports` in `biome.jsonc`).
- The host passes `StorageCapabilities` to `createStorageService` with memory private to the current JavaScript realm and the available local and session areas. The session descriptor is `{ area, shared }`. Use `shared: true` only when the host guarantees an in-memory area shared across surfaces. The factory derives `StorageService.sharedSession` from this descriptor. Auth uses that property for cross-surface restoration and disables it when the area is unavailable.
- A single memory store backs each realm. The `realm` area always has its own namespace. Missing `local` and `session` areas each use a separate namespace in the same store. Rebuilding a service container preserves fallback data. Listing and clearing keys affect only the chosen namespace. Dashboard’s `sessionStorage` is tab-scoped, so `sharedSession` is always `null` there.
- Each feature provides its own initializer through `ensureTemporal`, `ensureResourceManagement` or `ensureCrypto`. `ensurePolyfills()` loads missing APIs in parallel. Page entries wait before dynamically importing the mount module. Dashboard passes `localStorage` and `sessionStorage` explicitly to `createStorageAreaForWeb`.
- The extension calls `registerBackgroundListeners()` in `src/background/register-listeners.ts` to register MV3 wakeup listeners synchronously. Once the standard APIs are ready, it dynamically imports `src/background/event-handlers.ts` and creates `BackgroundEventHandlers`. Context menu clicks request the popup during the user gesture before waiting for the background to store the capture.
- Pages use `ExtensionPageApi` for `browser.runtime.sendMessage`, tab queries and permission requests. The worker uses `BackgroundExtensionApi` for `browser.runtime.onMessage`, alarms and context menus. They share `ExtensionStorageApi` and `ExtensionStorageLive`. The worker owns a separate Effect `ManagedRuntime`. It imports only non-UI app-core subpaths and excludes the root barrel, Solid, routing and UI catalogs.

### Starting, reading and releasing services

Shared services take host capabilities through typed contracts. Page hosts select Web adapters explicitly, including `fetchForWeb`, `createWebAuthnClientForWeb`, and `createPresentationForWeb`. Presentation supplies language preferences, keyboard hints, clipboard writes, downloads, viewport observation, and private asset access. DOM components use their mounted elements’ owner document. Each host supplies router history and a spoke client loader. A worker supplies its own authentication environment. Realm facilities such as timers and `Temporal` can be used directly.

Hosts compose `CryptoService` with `createCryptoServiceForStd()`. `sha256` and `randomUuid` use `crypto.subtle.digest` and `crypto.randomUUID` directly (guaranteed at startup by `ensureCrypto()`), while resource-grant `hmacSha256` prefers native `crypto.subtle.importKey`/`sign` and loads `@noble/hashes` on first use when unavailable on non-secure origins.

Pages and background workers share the framework-independent `AmagiAuthClient`. The registry in `auth/registry.ts` creates one client per source. `auth/session.ts` projects the SDK snapshot, authentication and login progress into `AuthSessionState`. The UI reads that state directly.

`IntlPreferences` and language matching belong to `i18n/locale`, and theme and density to `appearance`. The application id and local installation UUID belong to `installation`. The spoke display alias belongs to `spoke/preferences`. Browser and platform display names belong to `spoke/environment`. Connection settings belong to `server-connection/settings`. The developer panel and both hosts use `DevToolSettings` from `dev-tools` for log level validation and defaults.

`SettingsService` composes the normalized domain values into a single observable snapshot and serializes writes to `amagi.client.settings`.

Each page host creates one Effect `ManagedRuntime` outside the UI tree via `createAppContainer(hostLayer)`. The host composes native Effect `Layer`s to provide `HostConfig`, `Storage`, `InstallationLoader`, `AuthEntryFactory`, `WebAuthn`, `FetchImpl`, `PublicHttp`, `LocalBookmarkSync`, (explicitly `Layer.succeed(..., null)` when unsupported), and may override `Context.Reference` defaults such as `ScheduledSync`, `TabCapture`, `OriginPermission`, or `SettingsInitializer`, as well as `ApiClient` (which defaults to the domain layer built on `AuthenticatedHttp`, so hosts no longer wire an API client factory). Each layer constructs its service and dispatches the initial seed once; the domain owns persistence keys, codecs and restoration. Navigation does not recreate services. Host shutdown or construction failure releases the scope, whose finalizer signals `destroyed$` to terminate subscriptions and pending commands.

Construction does not imply data readiness. Reading client settings waits for the first `settings$` value. A protected route waits for the selected source's auth decision, not for an unrelated slow source. A write racing restoration must wait for the output it depends on so defaults do not overwrite saved settings. Synchronous peeks are private fast paths: public methods return a usable value, wait for it or terminate explicitly on disposal. Place `<Loading>` at the subtree that actually needs that value.

Endpoint probes and auth clients use base HTTP. Only `AppCoreApiClient` for protected resources uses the interceptor that depends on settings and auth. Do not route authentication back through an interceptor that needs it or hide the cycle behind a dynamic lookup. Dashboard and Extension use the same app-core implementation for libraries, bookmarks, Vault, sync profiles, conflicts, audit, spokes and sync peers. The factory returns `null` until a source and usable authorization are available. The client supplies the API base URL and OIDC source, maps HTTP errors to `AppCoreApiError`, and leaves Bearer handling to `DefaultAuthHttpInterceptor` in `auth/http-interceptor.ts`. Components under one `AppServicesProvider` share a client and can read the client, API base URL, or OIDC source independently. Token renewal reuses the client because the interceptor reads the current token for each request.

### Reviewing forms and side effects

For the API endpoint editor, SettingsService owns the saved value; the section's TanStack Form (`createForm`) owns the draft. Reset restores the saved value; Save submits it and checks connectivity. Derive button availability via `form.Subscribe` / `createMemo` from draft, validation and submission state instead of mirroring it into a boolean with an effect. Lift coordination to the page only for constraints shared by distinct sections.

When reviewing a custom reactive helper, look for a second component needing the same Solid binding. If reading one form requires tracing a route, a controller helper and a view, and the helper only repackages callbacks and fields, keep it in the owning section instead. Independently testable normalization can be a pure function. For a necessary external subscription, use `onSettled` and return an explicit cleanup:

```tsx
onSettled(() => {
  const subscription = updates$.subscribe(onUpdate);
  return () => {
    subscription.unsubscribe();
  };
});
```

[English](007-WEB-UI.md) | [中文](../zh/007-WEB-UI.md)
