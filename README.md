<img src="./assets/icons/cel/icon-1024.png" width="400" height="400" alt="amagi" align="right" />
<div align="center">

# Amagi

>
> — **𝓣𝓱𝓮 𝓔𝔁𝓬𝓮𝓹𝓽𝓲𝓸𝓷𝓪𝓵 𝓑𝓸𝓸𝓴𝓶𝓪𝓻𝓴-𝓜𝓪𝓷𝓪𝓰𝓲𝓷𝓰 𝓜𝓪𝓲𝓭 𝓐𝓷𝓭𝓻𝓸𝓲𝓭-**
>

<!-- placeholder for badges -->

</div>

## Introduction

Amagi is a self-hosted bookmark control plane.

Instead of treating browser bookmark trees as the source of truth, Amagi stores your libraries in the cloud and projects selected subtrees into each browser according to explicit sync profiles and rules.

> **Status: early prototype**
>
> Amagi is under active development and is not production-ready. APIs, database schema, configuration, browser extension packaging, and sync protocols may change without notice.

---

[English](README.md) | [中文](docs/zh/README.md)

## Key Capabilities

- **Cloud-owned bookmark libraries**: Organize bookmarks, folders, separators, tags, notes, starred items, and reading states in a unified cloud hierarchy across devices.
- **Rule-driven projection**: Sync different subsets of your library to different browsers or devices with target matching and ordered `include` / `exclude` / `readonly` rules instead of mirroring one flat tree everywhere.
- **Explicit preview-and-apply sync**: Review planned additions, updates, deletions, and conflicts before applying changes to your browser, with mapping rebuilds, preview history, and conflict resolution.
- **HTML & subtree transfers**: Import and export Netscape bookmark HTML with subtree selection and exclusions, plus native browser subtree transfers in the desktop extension. Import Raindrop, Pinboard, and Pocket exports with a preview.
- **Server-side search & audit trail**: Search across normal libraries (and explicitly unlocked vaults) by text, tags, and starred state, backed by PostgreSQL FTS and an owner-scoped audit activity feed.
- **Vault isolation with WebAuthn step-up**: Keep private Vault libraries isolated from ordinary trees, default search, HTML transfers, and sync streams, unlocked only through time-limited WebAuthn passkey sessions.
- **Self-hosted & OIDC-based authentication**: Run your own API server with configurable CORS and connect with one or more OIDC identity providers.

## Platform Support

- **Dashboard Web UI**: Manage libraries, sync profiles, rules, and HTML imports/exports in any modern browser.
- **Browser Extension**: Desktop Chromium (Chrome / Edge) and Firefox via WebExtension.
- **Safari & Mobile**: Treated as degraded-capability targets (HTML exchange and web access) rather than full native bookmark tree sync.

## Self-hosting

Run the API, Dashboard, and PostgreSQL 19 with Docker Compose. Follow the [self-hosted deployment guide](docs/en/010-DEPLOYMENT.md) to configure HTTPS, OIDC, and backups.

## Documentation

Full architecture, domain, API, sync, UI, and security documentation lives in `docs/en/` and `docs/zh/`.

Start with [Product & Architecture Overview](docs/en/000-OVERVIEW.md), which links to all topic guides.

## Contributing & Changelog

- Local setup, development commands, and documentation conventions: [Contributing](CONTRIBUTING.md)
- Release and change history: [Changelog](CHANGELOG.md)

## License

Licensed under [MPL-2.0](LICENSE.md).

## Naming

The project name `amagi` comes from "Amagi", a state-management maid robot from the light novel series *I'm the Villainous Lord of the Interstellar Nation!*.

In this project, Amagi serves as the control plane for bookmark state, sync projection, device coordination, authorization, and audit.

---

[English](README.md) | [中文](docs/zh/README.md)
