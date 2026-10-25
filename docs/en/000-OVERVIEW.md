# Amagi | Product and architecture

Amagi is a self-hosted bookmark control plane. Libraries in PostgreSQL are the shared source of truth. A browser’s native bookmark tree is a projection selected by device, profile and rules; two spokes need not contain the same folders.

## How a change propagates

1. Dashboard or the extension edits a normal library through the API. The Rust service verifies the caller and ownership, mutates the node, records a revision and advances the library head in one transaction.
2. The client reads the current peer subtree. The sync service compares it with the cloud projection using the binding’s acknowledged pairs and the user’s choices. Ordinary CRUD does not write directly to a browser.
3. After confirmation, the adapter applies local operations and reconciles mappings. Acknowledge only success: an apply failure or unresolved conflict is not a completed sync.

## Deployment and scope

Deploy a single Axum API service with PostgreSQL first. Dashboard and the WXT extension share the app core; adapters isolate browser capability differences. SecurityDept handles OIDC, while Amagi binds identities and authorizes business resources. Audit records must identify the actor, resource and outcome without recording tokens or private content.

The core delivery covers normal bookmark management, manual desktop sync, HTML and selected-subtree transfers, server-side search, and server-gated Vault libraries with WebAuthn step-up unlock. End-to-end content encryption remains a future design target: private libraries must remain isolated from ordinary trees, search and sync. Safari and mobile clients cannot assume desktop write capabilities; HTML is an interchange path.

**Delivery order:** normal-library CRUD, subtree transfer, HTML round trips, rule projection, conflict resolution, rich metadata/search, and WebAuthn-gated Vault unlock form the core control plane. End-to-end encryption, native two-way Safari sync, real-time CRDTs, and archive workers remain later-stage extensions.

## Component boundaries

| Component | Owns | Must not own |
| --- | --- | --- |
| Dashboard / extension pages | Library views, target selection, rule editing, preview and confirmation | Sync policy in JSX or assumptions about native bookmark write access |
| Browser adapter | Capability detection, local tree reads and writes, native ID mapping | Cloud identity, authorization or conflict resolution policy |
| API and shared domain modules | Auth resolves application identities; bookmarks validate trees; policy evaluates targets; sync computes deltas, conflicts and acknowledgements | Copies of OIDC, browser APIs or separate rule implementations in handlers |
| PostgreSQL | Atomic node and revision writes; durable rules, spokes, mappings, previews and cursors | Treating a native browser ID as a cross-device primary key |
| Optional workers | Metadata enrichment, favicons, archives, index maintenance and expiry cleanup | Becoming a prerequisite for bookmark writes or manual sync |

Start with one service to preserve transaction boundaries, not one undifferentiated module. A node mutation, its revision and the library head must commit together. Slow work such as archiving can move to a worker when load warrants it without changing identity, versioning or visibility rules. Neither object storage nor Redis is required for the core workflow.

### Identity, location and progress

A **spoke** identifies an application installation. A **sync peer** identifies a persistent source or destination. Each preview reads its current tree. Profiles match the accessing environment and peer. Node mappings track local identity, and cursors record acknowledged library progress.

### Failure and observability

- If a server write succeeds but local apply fails, preserve the error, outstanding operations, mappings and original cursor for recovery. Do not overwrite the tree or acknowledge merely to clear the error. Return an actionable difference for conflicts; see the [sync protocol](005-SYNC.md) for retry semantics.
- The vault design requires step-up after base login. Only success grants a time-limited unlock session. Failure or expiry denies reads; never fall back to normal library access. See the [security model](008-SECURITY.md).
- Operational logs explain which step failed. Audit events identify the actor, resource, action and outcome. Correlate login and step-up, unlock and expiry, node mutations, preview/apply, conflict resolution, target registration and last activity without logging tokens or private bookmark content.

## Where to look

- [Domain Model](002-DOMAIN-MODEL.md)
- [Database](003-DATABASE.md)
- [API](004-API.md)
- [Sync](005-SYNC.md)
- [Browser Adapters](006-BROWSER-ADAPTERS.md)
- [Web UI](007-WEB-UI.md)
- [Security](008-SECURITY.md)
- [Repository & Delivery](009-REPOSITORY-AND-DELIVERY.md)
- [Self-hosted Deployment](010-DEPLOYMENT.md)

[English](000-OVERVIEW.md) | [中文](../zh/000-OVERVIEW.md)
