# 007-WEB-UI

## 1. Document Purpose

This document defines the information architecture, key pages, frontend data flow, UI component standard, and recommended directory structure for amagi Dashboard Web and Extension Web.

Initial `just dev` hands-on use has shown that the current frontend is still an engineering draft: many components use raw browser-native styles, features are piled into a single screen, menu/routing hierarchy is weak, the extension popup is only a lightweight entrypoint instead of a complete extension app, and frontend code manually simulates data synchronization with local state. The frontend main line must pay down this architecture and UX debt before expanding product scope further.

The frontend baseline is now:

- Vite + `@solidjs/vite-plugin`
- SolidJS 2.0 (`solid-js` + `@solidjs/web`), using native async reactive graph primitives and `<Loading>` / `<Errored>` boundaries
- DaisyUI v5 + Tailwind CSS v4 as the default component and styling system (paired with `@lucide/solid` icons and `solid-sonner` toasts)
- TanStack Router (`@tanstack/solid-router`) for Dashboard Web and Extension Web SPA routing
- TanStack Query (`@tanstack/solid-query`) for server data fetching, caching, invalidation, and synchronization
- TanStack Form (a thin Solid 2.0 adapter over `@tanstack/form-core` + `@tanstack/solid-store`, ready to align with `@tanstack/solid-form` v2 once released) for form editing, validation, and submit state
- TanStack Store (`@tanstack/solid-store`) and Solid signals for cross-component local UI state or complex client state
- TanStack Table (`@tanstack/table-core` / Solid 2 adapter) when rich table column models are needed, avoiding hand-rolled table state machines
- RxJS for complex asynchronous event streams such as extension messages, browser capability state, and sync progress streams
- Effect Layer for constructing immutable domain services; Solid consumes streams, queries, forms, and commands exposed by those services through fine-grained read bridges

Formal user paths must no longer be implemented as raw unstyled `<button>` / `<select>` / inline style / demo-form UI. Interactive controls should use DaisyUI semantic classes and Tailwind layout/spacing rhythm consistently.

Visual tokens, component shapes, and interaction baselines come from the DaisyUI theme system, Tailwind theme, and actual code. Google Stitch / Figma drafts are useful only for information architecture, page hierarchy, and state coverage exploration, not as visual authority.

Current development-time calling convention:

- Dashboard Web and Extension Web both use `Client Settings` for client-local persisted configuration such as API base URL, enabled auth sources, the selected auth source, and log level
- the API server exposes public `GET /api/client/meta` so frontends can discover the OIDC sources and fixed login/config-projection paths that are safe to expose to clients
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
- Protected route loaders / beforeLoad handlers / wrappers consume `AmagiAuthService`. When SecurityDept provides a matching TanStack Router guard, use that guard first; non-component contexts not covered by SecurityDept fetch the service directly from the host’s typed services and return to Welcome when the requirement is not met.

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

Profile management exposes profiles, targets and rules. Show the API error code and message on failure. Creating a normal library requires an explicit user action, never an implicit sync preview side effect.

Shared UI requirements:

- `packages/amagi-app-core` / the shared frontend app layer is built on SolidJS 2.0 + DaisyUI + Tailwind CSS and Effect layers; bookmark management should no longer be assembled from demo forms or unstyled raw controls inside Dashboard / Extension.
- The current shared package foundation must evolve into reusable bookmark tree, node editor, create actions, move target picker, delete/restore action entrypoints, HTML import/export panel, native transfer panel, command/search entry, responsive layout primitives, and loading / empty / error / populated / stale states.
- The HTML import/export panel receives typed callbacks from the container; the shared UI owns file reading, mode selection, target/root selectors, excluded paths/titles, preview summary, apply confirmation, and export download, but not auth, API base URLs, or business clients.
- The extension popup is the compact form of the full amagi extension SPA. It should carry the main entrypoints for cloud bookmark CRUD, search, sync preview/apply, HTML import/export, and native browser tree transfer. Because width is constrained, the popup can reprioritize hierarchy through navigation menus, tabs, drill-down views, command palette, and bottom actions, but core functionality must not be moved permanently to options-only workflows.
- Extension options / side panel reuse the same routes, feature components, and data layer. Options mainly carries connection settings, permissions, debugging, long forms, and advanced configuration; side panel provides a wider layout for sustained management. An action may be options-only only when browser capability or file-selection constraints explicitly require it.
- Dashboard uses browser history. The popup, options page and side panel use the same route tree with separate memory histories and service containers. Hosts supply storage, the auth entry factory, the business client factory and the manual sync capability (explicitly `null` when unsupported).
- The host mounts the shared router and Solid shell once the typed `AppServices` are constructed. This does not wait for storage hydration, network probes or authentication decisions; consumers await only the domain output they need.
- UI must be responsive for:
  - desktop Dashboard wide screens
  - mobile Web / PWA narrow screens
  - browser extension popup
  - browser extension side panel / options page
- The shared app package does not own auth or API base URL; Dashboard Web / Extension Web bind the API client, authorization header, feature flags, navigation/history, and host capability adapters through Effect layers at the composition root.
- DaisyUI theme configuration, Tailwind tokens, and shared layouts/primitives live in `packages/amagi-app-core`, so Dashboard and Extension do not fork separate button, table, and tree-node styles.
- Feature components should not keep API fetches, auth-header assembly, URL construction, browser API mocks, or multi-layer effect data orchestration long-term; that logic belongs in route loaders, TanStack Query, client packages, TanStack Store, or RxJS stream boundaries.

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

### 5.0 Client Service Container and Auth State

Cross-component state such as server API source, server meta, enabled auth sources, selected auth source, login sessions, theme, and log level must not be bound to page-local variables. It should be owned by immutable domain services/controllers created at the host composition root, then bridged into Solid through fine-grained reactive read adapters such as `useObservable` returning Solid `Accessor<T>`. Future domain services should follow the same style: Solid is a UI rendering library, not the owner of business state machines, output-local readiness decisions, host capability orchestration, or API/client derivation logic.

`AmagiAuthService` is the standard frontend auth domain service:

- Identify dependencies with Effect `Context.Service`. Resolve them with `yield*` in `Layer.effect` and pass them explicitly to domain constructors. Do not look up dependencies inside service methods or add a UI provider per service.
- Internally, the service owns the SecurityDept token-set registry, related SecurityDept services, host environment, persistence adapter, callback/location/history/fetch/storage capabilities, and any other necessary host boundary.
- The SecurityDept registry is the multi-client/source/session truth. Amagi must not maintain a parallel `handles`, `sessions`, `currentAuthSelection`, or custom auth session manager.
- Domain services expose pure RxJS streams (for example `enabledClients$`, `selectedClient$`, `usableAuthorizationHeader$`, and `isAuthenticated$`), bridged into Solid via thin reactive accessors (`useAppCoreEnabledAuthClients`, `useAppCoreSelectedAuthClient`, `useAppCoreIsAuthenticated`). Whether a given bridge uses `<Loading>` or an initial value depends on the resource semantics of that output rather than a single template.
- `ready` must always be defined against the concrete output a caller depends on instead of acting as a shared lifecycle stage. If a consumer only needs the first `settings$` value, settings readiness is enough; if it actually gates on `isAuthenticated$`, auth readiness must be defined against that output instead.
- Complex auth events, SecurityDept auth event streams, background/session restore, callback resume, browser extension messages, and similar flows use RxJS bridges over SecurityDept Observable / Subject-like APIs. Ordinary local UI interaction stays in component signals or `@tanstack/solid-store`.
- TanStack Router guards, TanStack Query query clients, API client factories, and other non-component contexts fetch `AmagiAuthService` directly from the host’s typed services. Do not create extra UI context propagation paths for them.

Requirements:

- Dashboard localStorage and Extension chrome storage are persistence adapters, not state sources read and written directly by page components.
- Login state is expressed by streams or service methods derived by `AmagiAuthService` from the SecurityDept registry/service.
- Application components must not inspect `access_token`, `tokens.accessToken`, or localStorage token fields to decide whether a user is logged in.
- `devBearerToken`, `manualBearerToken`, `fallbackBearerToken`, and similar manually entered bearer fields must not enter formal UI or persisted configuration. Debugging needs should use a development/mock service with the same shape as the formal auth service.

### 5.1 Server State

Server state belongs in TanStack Query (`@tanstack/solid-query`) by default. Query-owned state includes:

- current user
- libraries
- tree data
- search results
- devices/clients
- profiles/rules
- conflicts
- unlock state

Do not use component-local `createEffect` + `createSignal` as the primary data fetching and caching strategy. In Solid Query v6 (Solid 2.0 native async model), reading `query.data` participates in `<Loading>` while pending and propagates errors to `<Errored>`; when rendering inline error alerts or local loading states, check `query.isSuccess` before reading `query.data`. Invalidation, optimistic updates, retry, background refresh, and error states should be expressed at the Query boundary.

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

## 10. UI Style Recommendations

### 10.0 Formal Component Standard

Formal UI must use DaisyUI v5 + Tailwind CSS v4 as its foundation. Buttons, inputs, selects, menus, tabs, dialogs, collapse panels, toasts, tables, badges, alerts, and stats must not remain long-term unstyled browser-native controls.

Requirements:

- Enable Tailwind CSS v4 and `@plugin "daisyui"` (with default `light` and prefers-dark `dark` themes) centrally in `packages/amagi-app-core/src/styles/globals.css`, paired with Inter typography and `@lucide/solid` icons.
- DaisyUI semantic classes and Tailwind tokens are the primary styling entrypoint; avoid large inline style blocks in feature components.
- Do not treat Stitch / Figma generated drafts as final color or component authority; they are IA / flow references only.
- Layout uses explicit app shell, navigation, content area, inspector, toolbar, and responsive breakpoints.
- Feature grouping uses routes, tabs, menus, collapse panels, dialogs, and progressive disclosure instead of piling every operation into one page.
- Destructive actions must have readable confirmation and impact summary.
- Loading, empty, error, unauthenticated, permission-denied, and capability-missing states must be explicit.
- Wide screen, mobile, extension popup, and side panel / options require visual verification paths.

### 10.0.1 DaisyUI Component and Layout Principles

Amagi follows a low-noise, tool-oriented control-plane aesthetic, relying on semantic hierarchy, spacing, and DaisyUI component structure rather than heavy decoration or gradients.

Implementation requirements:

- Use one app shell and a clear content grid; do not nest the old sidebar/main shell inside a route main and create a squeezed three-column layout.
- Use DaisyUI `card` with `card-body` / `card-title` / `card-actions` for independent information blocks or tools; avoid card-in-card and remove legacy custom `.panel` blocks.
- Default spacing should stay close to `gap-4`, `gap-6`, `p-4`, `p-5`, and `p-6`; compact mode may reduce density but must preserve labels, line-height, touch targets, and section spacing.
- Multi-column forms and tables need responsive breakpoints, horizontal overflow, or grouped disclosure (such as native `<details class="collapse collapse-arrow ...">`); do not force fixed four-column or six-column layouts into narrow content.
- DaisyUI `btn` default height fits single-line actions; multiline list items, navigation items, and profile rows should use `menu` or explicit `h-auto` with stable padding.
- Forms must use real `<label for="...">` / `aria-label` / `<fieldset>` relationships; a visual label cannot be just an adjacent `span`.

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

At minimum support:

- Tree keyboard navigation
- Table row selection
- Dialog focus trap
- Keyboard shortcut for search
- Keyboard shortcut for new bookmark

---

## SolidJS 2.0 and domain services

- Solid owns rendering and fine-grained reactive interaction. Resolve typed dependencies with `yield*` in `infra/app/layers.ts` and pass them to domain constructors. Run `just typecheck`: the sole remaining requirement of `appDomainLayer` must be `AppHost`. Guards and Solid share `AppServices`; neither creates another service container.
- Follow Solid 2.0 reactive contracts: never destructure reactive `props` and never perform untracked reactive reads at component top level. Derive values with `createMemo` instead of copying them into signals. Keep editable drafts, save and reset in the owning form; lift coordination only for cross-section constraints.
- Keep single-use Solid bindings and simple helpers or type guards at the call site. Extract for genuine reuse, complexity or independent tests. Rendering must not depend on mutable module state.
- Reserve Solid 2.0 two-argument `createEffect(compute, apply)` and `onSettled(() => cleanup)` for external subscriptions, timers and browser APIs; do not sequence domain state through effects.

### Starting, reading and releasing services

Each page host creates one Effect `ManagedRuntime` outside the UI tree. The host supplies storage, the auth entry factory, the business client factory and the native sync capability (explicitly `null` when unsupported). Each layer constructs its service and dispatches the initial seed once; the domain owns persistence keys, codecs and restoration. Navigation does not recreate services. Host shutdown or construction failure releases the scope, whose finalizer signals `destroyed$` to terminate subscriptions and pending commands.

Construction does not imply data readiness. Reading client settings waits for the first `settings$` value. A protected route waits for the selected source's auth decision, not for an unrelated slow source. A write racing restoration must wait for the output it depends on so defaults do not overwrite saved settings. Synchronous peeks are private fast paths: public methods return a usable value, wait for it or terminate explicitly on disposal. Place `<Loading>` at the subtree that actually needs that value.

Endpoint probes and auth clients use base HTTP. Only the business client for protected resources uses the interceptor that depends on settings and auth. Do not route authentication back through an interceptor that needs it or hide the cycle behind a dynamic lookup. Resource requests, error mapping and DTOs belong in shared clients, not in components or host-specific click handlers.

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
