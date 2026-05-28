# 007-WEB-UI

## 1. Document Purpose

This document defines the information architecture, key pages, frontend data flow, UI component standard, and recommended directory structure for amagi Dashboard Web and Extension Web.

Initial `just dev` hands-on use has shown that the current frontend is still an engineering draft: many components use raw browser-native styles, features are piled into a single screen, menu/routing hierarchy is weak, the extension popup is only a lightweight entrypoint instead of a complete extension app, and React code uses local hooks to manually simulate data synchronization. The frontend main line must pay down this architecture and UX debt before expanding product scope further.

The frontend baseline is now:

- Vite
- React 19+, preferring Suspense / concurrent-friendly data boundaries
- shadcn/ui + Tailwind CSS as the default component and styling system; the project applies its shadcn preset with `pnpm dlx shadcn@latest apply --preset bJMSkfGi` by default
- TanStack Router for Dashboard Web and Extension Web SPA routing
- TanStack Query for server data fetching, caching, invalidation, and synchronization
- TanStack DB to enhance Query with reactive, client-first API data storage
- TanStack Form for form editing, validation, and submit state
- TanStack Table for table/list presentation
- Jotai for cross-component local UI state or complex client state
- RxJS for complex asynchronous event streams such as extension runtime messages, browser capability state, and sync progress streams
- `injection-js` for constructing immutable domain services; React only consumes atoms, queries, forms, and commands exposed by those services

Formal user paths must no longer be implemented as raw `<button>` / `<select>` / inline style / demo-form UI. Native elements are acceptable only inside shadcn wrappers or unavoidable boundaries such as file inputs.

When a shadcn preset already exists, AI-generated UI mockups are not visual authority. Google Stitch / Figma drafts are useful only for information architecture, page hierarchy, and state coverage exploration; final visual tokens, component shapes, and interaction baselines come from the project preset, Tailwind theme, and actual code.

Current development-time calling convention:

- Dashboard Web and Extension Web both use `Client Settings` for client-local persisted configuration such as API base URL, enabled auth sources, the selected auth source, and log level
- the API server exposes public `GET /api/client/meta` so frontends can discover the OIDC sources and fixed login/config-projection paths that are safe to expose to clients
- the default local pairing is `http://localhost:4174` or `http://127.0.0.1:4174` -> API server `http://127.0.0.1:7800`
- the API server provides a restricted CORS baseline that allows those two Dashboard dev origins to send requests with `Authorization` and `X-Amagi-Oidc-Source`

For architecture see `001-ARCHITECTURE.md`.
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
- Devices
- Sync
- Vault
- Conflicts
- Client Settings

Dashboard Web and Extension Web should share the same functional information architecture, adjusting priority only by container width and browser capability. Dashboard is the wide control console; the extension popup is the compact SPA; side panel / options are wider or more configuration-oriented presentations of the same app shell. Core bookmark CRUD, search, sync preview/apply, and HTML import/export must not live only in the options page, and the popup must not remain a long-term lite entrypoint.

Routes and navigation must be gated by client configuration and login state:

- When the API base URL is not configured, or `GET /api/client/meta` cannot be loaded, only `Welcome` and `Client Settings` are shown.
- When server meta is loaded but there is no current authenticated source, only `Welcome` and `Client Settings` are shown; protected entries such as Libraries, Search, Sync, Transfers, and Native must not appear.
- “Logged in” does not mean `selectedAuthSource` is non-null, and it does not mean a token field exists. It must be expressed by `AmagiAuthService` deriving the current selected source authenticated predicate and valid authorization header from the SecurityDept registry/service.
- After login, Dashboard defaults to Libraries, while the extension popup defaults to the Sync / Export primary workspace.
- Protected route loaders / beforeLoad handlers / wrappers consume `AmagiAuthService`. When SecurityDept provides a matching TanStack Router guard, use that guard first; non-React contexts not covered by SecurityDept fetch the service directly from the injector and return to Welcome when the requirement is not met.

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

Main workspace.

Recommended layout:

- Left: library tree
- Center: current folder content list / cards
- Right: detail inspector
- Top: global search, quick actions

Supported operations:

- Create folder/bookmark
- Drag-and-drop move
- Batch tagging
- Delete/restore
- Star
- Open details

### 4.2 Search Page

Supports:

- Keyword search
- Tag filtering
- Starred filtering
- Library scope filtering
- Whether to include vault (requires unlock)

### 4.3 Devices Page

Displays:

- devices
- browser clients
- platform/browser family
- last seen
- trust level
- bound profiles

### 4.4 Sync Page

Displays:

- sync profiles
- target selectors
- include/exclude/readonly rules
- preview history
- last sync status

The current Iter11 baseline only implements the first sync profile management screen, including:

- auth panel: API base URL, OIDC source, SecurityDept backend-oidc login / clear local token-set state, authentication status display
- normal library action: an explicit `Create Demo Library` button calls `/api/v1/dashboard/libraries` with `kind=normal` to resolve the extension manual sync empty-library precondition; sync preview/background must not trigger this silently
- the early advanced dev bearer fallback is now classified as transition debt; the formal UI does not keep `devBearerToken` or similar manually entered bearer configuration
- profile list: name, enabled, mode, default direction, conflict policy
- selected profile detail: edit profile, list targets, add/delete target, list rules, add/edit/delete rule
- error panel: display API error code / message

Dashboard and Extension already share the same `packages/amagi-app-core` composition root and continue to extend bookmark management on top of that baseline:

- Add or refactor `packages/amagi-app-core` / the shared frontend app layer based on shadcn + Tailwind CSS and `injection-js` in non-reflect-metadata mode; bookmark management should no longer be assembled from demo forms or raw native controls inside Dashboard / Extension.
- The current shared package foundation must evolve into reusable bookmark tree, node editor, create actions, move target picker, delete/restore action entrypoints, HTML import/export panel, native transfer panel, command/search entry, responsive layout primitives, and loading / empty / error / populated / stale states.
- The HTML import/export panel receives typed callbacks from the container; the shared UI owns file reading, mode selection, target/root selectors, excluded paths/titles, preview summary, apply confirmation, and export download, but not auth, API base URLs, or business clients.
- The extension popup is the compact form of the full amagi extension SPA. It should carry the main entrypoints for cloud bookmark CRUD, search, sync preview/apply, HTML import/export, and native browser tree transfer. Because width is constrained, the popup can reprioritize hierarchy through navigation menus, tabs, drill-down views, command palette, and bottom actions, but core functionality must not be moved permanently to options-only workflows.
- Extension options / side panel reuse the same routes, feature components, and data layer. Options mainly carries connection settings, permissions, debugging, long forms, and advanced configuration; side panel provides a wider layout for sustained management. An action may be options-only only when browser capability or file-selection constraints explicitly require it.
- `apps/dashboard-web` and `apps/extension-web` now mount the same `packages/amagi-app-core` `AppCore` composition root. Dashboard uses browser history; extension popup / options / sidepanel reuse the same route tree and choose default entry flows through host config plus memory history. Hosts only assemble host providers, history, and capability adapters, then bind a host-specific `StorageService` in the composition root; `provideSettings()` reads its default seed from `storageService.local`, while auth client handles derive persistent/session record stores from the same service instead of flattening domain-internal initialization details into host-specific runtime wiring.
- Extension host asynchronous storage boundaries should live inside `StorageService`, which exposes raw local/session storage areas backed by the browser's available storage primitives. Domain services own their own keys, codecs, and prefix rules on top of those areas; the host only creates the injector, renders the shell, and may call `runAppInitializers()` asynchronously as a provider-initializer dispatch path. Do not turn the host back into the owner of per-domain seed orchestration, do not hang shell render on `runAppInitializers()`, and do not fall back to duplicated router/provider shells per entrypoint or a raw runtime-shaped dependency on the shared UI main path.
- UI must be responsive for:
  - desktop Dashboard wide screens
  - mobile Web / PWA narrow screens
  - browser extension popup
  - browser extension side panel / options page
- The shared app package does not own auth or API base URL; Dashboard Web / Extension Web bind the API client, authorization header, feature flags, navigation/history, and host capability adapters through the injector at the composition root.
- Generated shadcn components, Tailwind tokens, and design constraints should live in the shared package or a reusable theme layer, so Dashboard and Extension do not fork separate button, table, and tree-node styles.
- Apply the shadcn preset with `pnpm dlx shadcn@latest apply --preset bJMSkfGi`. Workers should apply this preset first, then build product-specific components and layouts around it, instead of creating a separate visual style from external AI mockups.
- Feature components should not keep API fetches, auth-header assembly, URL construction, browser API mocks, or multi-layer `useEffect` data orchestration long-term; that logic belongs in route loaders, Query hooks, client packages, Jotai atoms, or RxJS stream boundaries.

### 4.5 Vault Page

Displays:

- vault libraries
- current unlock status
- unlock TTL
- lock / unlock actions
- optional recent audit

### 4.6 Conflicts Page

Displays:

- open conflicts
- conflict type
- affected nodes
- server/local summary
- resolve actions

### 4.7 Client Settings Page

Displays:

- client-local system settings; these settings are stored only in the current client’s persistent storage
- basic configuration collapsible panel: API endpoint draft input, Save, Reset, Check connection, connection status, and explanatory copy
- auth session management: current source type, login state, user information, source/session switcher, login, and logout
- auth source management: OIDC sources loaded from server meta; users enable one or more sources; at least one source remains enabled; disabling a source clears that source’s local login state
- advanced settings collapsible panel: log level selector

Client Settings does not carry business CRUD. It answers which server this client connects to, which login sources are enabled, which login state is selected, and what debug log level is active.

Client Settings must follow this structure:

- Basic configuration is a collapsible panel. On narrow screens and in the extension popup, non-critical explanatory copy defaults to collapsed while status summaries and primary actions remain visible.
- The server API section contains the endpoint input, Save, Reset, explanatory copy, connection status, and Check connection. Input changes only update local draft state; Save commits to client-local persisted settings and triggers one connection check; Reset returns to the last saved value.
- The auth session management section first shows the current session. When no current session is selected, show “No current selected session.” or equivalent English copy. When a current session exists, show source type, session status, user/subject information, and error message when present.
- The current session switcher is only enabled after server meta connection succeeds. It lists all enabled sources and their logged-in / logged-out state. Authenticated entries provide switch-current and logout actions; unauthenticated entries provide a login action.
- The auth source management section is only enabled after server meta connection succeeds. The multi-select list comes from server meta; at least one source remains enabled; disabling a source clears that source’s local login state.
- Advanced settings is a collapsible panel. Initially it only contains the developer log-level selector and explains that debug/trace levels increase console diagnostics.
- Dashboard, extension popup, extension side panel, and extension options share the same Client Settings semantics, changing only density and default panel expansion by container width.

---

## 5. State Management Strategy

### 5.0 Client Runtime and Auth State

Cross-component state such as server API source, server meta, enabled auth sources, selected auth source, login sessions, theme, and log level must not be bound to React page-local variables. It should be owned by immutable domain services/controllers created at the host composition root, then bridged into React through Jotai atoms attached to those services, `atomWithObservable`, or an equivalent read adapter. Future domain services should follow the same style: React is a UI rendering library, not the owner of business state machines, output-local readiness decisions, host capability orchestration, or API/client derivation logic.

`AmagiAuthService` is the standard frontend auth domain service:

- The service object is immutable. Dependencies are injected through `injection-js` tokens, with service internals using `x = inject(TOKEN)` to obtain them.
- Internally, the service owns the SecurityDept token-set registry, related SecurityDept services, host environment, persistence adapter, callback/location/history/fetch/storage capabilities, and any other necessary host boundary.
- The SecurityDept registry is the multi-client/source/session truth. Amagi must not maintain a parallel `handles`, `sessions`, `currentAuthSelection`, or custom auth runtime.
- The service exposes fine-grained Jotai atoms attached to the service object, for example `settingsAtom`, `serverMetaAtom`, `enabledSourcesAtom`, `selectedSourceAtom`, `selectedSessionAtom`, `authorizationHeaderAtom`, `isAuthenticatedAtom`, and `connectionStatusAtom`. These atoms are React read bridges derived from service-owned outputs; whether a given bridge uses Suspense or an initial value depends on the resource semantics of that output rather than a single template.
- `ready` must always be defined against the concrete output a caller depends on instead of acting as a shared lifecycle stage. If a consumer only needs the first `settings$` value, settings readiness is enough; if it actually gates on `isAuthenticated$`, auth readiness must be defined against that output instead.
- Common reads may get thin hooks. Other UI should obtain atoms from `AmagiAuthService` and use standard `useAtom` / `useAtomValue`; do not create equivalent context hooks on top.
- Complex auth events, SecurityDept auth event streams, background/session restore, callback resume, browser runtime messages, and similar flows use RxJS bridges over SecurityDept Observable / Subject-like APIs. Ordinary local UI interaction stays in components or local Jotai atoms.
- TanStack Router guards, TanStack Query query clients, API client factories, and other non-React contexts fetch `AmagiAuthService` directly from the injector. Do not create React provider / context propagation paths for them.

Requirements:

- Dashboard localStorage and Extension chrome storage are persistence adapters, not state sources read and written directly by page components.
- Login state is expressed by atoms or service methods derived by `AmagiAuthService` from the SecurityDept registry/service.
- Application components must not inspect `access_token`, `tokens.accessToken`, or localStorage token fields to decide whether a user is logged in.
- `devBearerToken`, `manualBearerToken`, `fallbackBearerToken`, and similar manually entered bearer fields must not enter formal UI or persisted configuration. Debugging needs should use a development/mock service with the same shape as the formal auth service.

### 5.1 Server State

Server state belongs in TanStack Query by default, with TanStack DB added when reactive, client-first collection / local mutation behavior is needed on top of Query. Query-owned state includes:

- current user
- libraries
- tree data
- search results
- devices/clients
- profiles/rules
- conflicts
- unlock state

Do not use component-local `useEffect` + `useState` as the primary data fetching and caching strategy. Components may consume Query / DB results or trigger mutations; invalidation, optimistic updates, retry, background refresh, and error states should be expressed at the Query / DB boundary.

### 5.2 Route State

Dashboard Web and Extension Web SPA routing defaults to TanStack Router + URL. Router-owned state includes:

- selected library
- selected folder
- search keyword
- filters
- pagination
- active tab

Route loaders can cooperate with Query preload / Suspense to avoid hand-written loading waterfalls on initial page entry.

### 5.3 Form State

Create, edit, move, import/export, sync profile/rule, and connection settings forms default to TanStack Form. The form layer owns:

- field-level validation
- submit lifecycle
- dirty / touched state
- disabled / pending state
- server error mapping

Do not split complex forms into scattered `useState` and ad-hoc `onChange` combinations.

### 5.4 Local UI State

Only retains short-lived interaction state, such as:

- modal open/close
- drag state
- selected rows
- right panel collapse
- inline form draft

Cross-component local UI state uses Jotai, for example selected rows, command palette, panel layout, and active transfer drafts. Server data, API response caches, and the bookmark tree source of truth do not belong in Jotai.

### 5.5 Asynchronous Event Streams

Complex streaming or multi-source events use RxJS, for example:

- extension background / popup / options runtime messages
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

Requirements:

- Virtualization for large trees
- Expand/collapse support
- Icon and status markers
- Different styling for normal/vault
- Drag-and-drop move support

### 7.2 List/Table View

Recommend using TanStack Table.

Fields may include:

- title
- url
- tags
- starred
- updated_at
- source library
- visibility/sync markers

### 7.3 Details Inspector

Displays:

- title
- url
- normalized url
- description
- tags
- starred
- created/updated time
- revision summary
- sync visibility summary

### 7.4 Diff / Preview Viewer

This is a critical component. Should at minimum show:

- server -> local changes
- local -> server changes
- conflicts
- readonly violations
- affected counts

---

## 8. Vault Interaction Design

### 8.1 Default Isolation

Vault should not be mixed into the normal tree like a regular folder. It should be clearly distinguished at the navigation level.

### 8.2 Unlock Flow

When a user clicks on a vault library:

1. Check unlock state
2. If invalid, show unlock dialog
3. Complete step-up / WebAuthn
4. Obtain unlock session
5. Refresh vault content

### 8.3 Unlock State Display

Should explicitly show:

- remaining TTL
- current authentication method
- lock action

### 8.4 Vault in Search

Not included by default. If the user enables "include vault", unlock should be checked first.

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

- summary cards
- grouped diff list
- conflict list
- apply button

### 9.4 Conflict Resolution

At minimum support:

- keep server
- keep local
- move to conflict folder
- mark resolved manually

---

## 10. Recommended Frontend Directory Structure

Dashboard Web, Extension Web, and the shared UI package should move to a multi-page SPA structure. Do not continue expanding the draft mode of a single `App.tsx`, local `api.ts`, and local CSS.

```
src/
  app/
    router.tsx
    providers.tsx
  routes/
    __root.tsx
    libraries.tsx
    search.tsx
    devices.tsx
    sync.tsx
    vault.tsx
    conflicts.tsx
    settings.tsx
  features/
    libraries/
    search/
    devices/
    sync/
    vault/
    conflicts/
    auth/
  components/
    tree/
    table/
    diff/
    forms/
    layout/
  lib/
    api/
    query/
    utils/
    auth/
  styles/
```

Extension Web should keep only host assembly in WXT entrypoints:

```
entrypoints/
  popup/
  options/
  sidepanel/
src/
  app/
  routes/
  features/
  extension/
  lib/
```

`popup`, `options`, and `sidepanel` should reuse the same router, providers, feature modules, and shared UI. Differences are handled through layout mode, route defaults, capability flags, and container size, not through three forked feature implementations.

---

## 11. API Client Recommendations

The current Iter11 baseline already requires pulling requests out of component JSX. In the later multi-resource stage, establish `lib/api/`, organized by resource file:

- `me.ts`
- `libraries.ts`
- `nodes.ts`
- `search.ts`
- `devices.ts`
- `syncProfiles.ts`
- `sync.ts`
- `vault.ts`
- `conflicts.ts`

Do not write all requests inside components.

---

## 12. UI Style Recommendations

### 12.0 Formal Component Standard

Formal UI must use shadcn/ui + Tailwind CSS as its foundation. Buttons, inputs, selects, menus, tabs, dialogs, popovers, toasts, tables, badges, alerts, tooltips, and command palettes must not remain long-term browser-native default controls.

Requirements:

- Apply the project shadcn preset first: `pnpm dlx shadcn@latest apply --preset bJMSkfGi`.
- Tailwind tokens / theme are the primary styling entrypoint; avoid large inline style blocks in feature components.
- Do not treat Stitch / Figma generated drafts as final color or component authority; they are IA / flow references only.
- Layout uses explicit app shell, navigation, content area, inspector, toolbar, and responsive breakpoints.
- Feature grouping uses routes, tabs, menus, dialogs, and progressive disclosure instead of piling every operation into one page.
- Destructive actions must have readable confirmation and impact summary.
- Loading, empty, error, unauthenticated, permission-denied, and capability-missing states must be explicit.
- Wide screen, mobile, extension popup, and side panel / options require visual verification paths.

### 12.0.1 shadcn Preset / Preview Principles

Reference the official preset create and preview pages:

- `https://ui.shadcn.com/create?preset=bJMSkfGi`
- `https://ui.shadcn.com/create?preset=bJMSkfGi&item=preview`

This preset is not a purple marketing visual style. It is a low-saturation tool UI built around Nova + Stone + Inter + Lucide. The official examples combine theme tokens, icons, forms, charts, lists, tabs, button groups, badges, dialogs, and empty states in one neutral system, using hierarchy, spacing, and component structure to express state instead of gradients or heavy decoration.

Implementation requirements:

- Use one app shell and a clear content grid; do not nest the old sidebar/main shell inside a route main and create a squeezed three-column layout.
- Use cards for independent information blocks or tools; avoid card-in-card. Card internals should follow a structured rhythm like `CardHeader` / `CardContent` / `CardFooter`, not scattered `.panel` blocks and arbitrary margins.
- Theme tokens only provide the baseline; real page quality comes from component composition. Forms, lists, tables, charts, state prompts, and actions should be grouped by task into scannable modules.
- Default spacing should stay close to Tailwind/shadcn rhythms such as `gap-4`, `gap-6`, `p-4`, and `p-6`; compact mode may reduce density but must preserve labels, line-height, touch targets, and section spacing.
- Multi-column forms and tables need responsive breakpoints, horizontal overflow, or grouped disclosure; do not force fixed four-column or six-column layouts into narrow content.
- shadcn `Button` default height fits single-line actions; multiline list items, navigation items, and profile rows need a dedicated item/card/list primitive or explicit fixed-height removal with stable padding.
- Forms must use real label / aria relationships; a visual label cannot be just an adjacent `span`.
- The preview page is a component-composition reference, not business content to copy. Amagi should reuse its theme, spacing, component rhythm, and hierarchy methods, then map them to bookmark, sync, import/export, and settings tasks.

### 12.1 Normal vs Vault

Must have clear visual distinction:

- Vault uses lock/shield style markers
- Normal uses regular folder/bookmark icons

### 12.2 Risk Prompts

Sync and conflict-related operations must have clear prompts; they should not be understated.

### 12.3 High Density but Not Crowded

Designed for power users:

- List density can be slightly higher
- But partitions and status colors must be clear

---

## 13. Accessibility and Keyboard Operation

At minimum support:

- Tree keyboard navigation
- Table row selection
- Dialog focus trap
- Keyboard shortcut for search
- Keyboard shortcut for new bookmark

---

## 14. First-Stage Delivery Focus

1. Libraries main interface
2. Search
3. Devices
4. Sync Profiles: Iter11 now has the first management-screen baseline
5. Preview/Apply Viewer
6. Vault Unlock
7. Conflicts

Full historical timeline or complex multi-user sharing interface is not required in the first stage.

---

## 15. Relationship to Other Documents

- Architecture: `001-ARCHITECTURE.md`
- API: `004-API.md`
- Sync: `005-SYNC.md`
- Security and unlock: `008-SECURITY.md`

---

[English](007-WEB-UI.md) | [中文](../zh/007-WEB-UI.md)
