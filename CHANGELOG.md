# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- The extension popup restores eligible pages, unsaved input, checked rows and scroll positions for five minutes after the last activity. Entering Vault discards drafts from the pages left behind. Private libraries require a fresh unlock after a page reload.

### Changed

- OIDC `user-info` returns SecurityDept principal fields at the top level. Extension drafts are scoped to the server, login source and subject.

- Libraries, folders, vaults and sync profiles have their own addresses, such as `/libraries/{libraryId}/{folderId}` and `/sync/{profileId}`. Addresses that named them in search parameters open the first one instead.
- Import / Export, creating a library and creating a sync profile are pages instead of dialogs.
- Page layouts group controls by what they act on, use side-by-side columns on wide pages, and move secondary details under the title on narrow ones.
- Instants, civil dates, and durations use Temporal. Browser and extension startup load a packaged Temporal polyfill only when the platform does not provide it.
- Sign-in registers the current spoke on user-info as `spoke`. The browser stores that spoke's local id under `amagi.spoke.<clientApp>`.

## [0.1.0-alpha.1] - 2026-12-01

### Added

- Shared Dashboard and extension library workspace, with a tree, list, and inspector, drag-and-drop, undo, batch edits, library lifecycle, duplicate cleanup, and two-step Netscape HTML import and export.
- Bookmark notes, tags, stars, and reading state, plus server-side search. Locked Vault content stays out of the results.
- Quick Capture on the Dashboard, including the PWA share target and a bookmarklet, and in the extension for the current page, a link, or open tabs, with duplicate-URL checks.
- Optional page info and same-server raster favicons, with SSRF protection. Vault bookmarks are left untouched, and page contents are not stored.
- Manual sync with targets and projection rules, a projection simulator, mapping rebuild, scheduled read-only scans with a badge, and conflict actions that realign the server, quarantine a copy, exclude a folder, or drop a stale mapping. The extension can transfer a chosen browser subtree either way. The Dashboard stays on the cloud tree and HTML.
- Private Vault libraries unlocked with WebAuthn passkeys. Adding or removing a passkey requires step-up. Unlock sessions expire and can be locked immediately.
- English and Simplified Chinese, light and dark themes, list density, and a command palette.
- Devices, browser clients, conflicts, and an audited activity feed.
- Raindrop, Pinboard, and Pocket import.
- Self-hosted API and Dashboard images. PostgreSQL 19 is migrated and isolated with RLS before the API serves traffic. The extension asks for each HTTPS host on its own.

[English](CHANGELOG.md) | [中文](docs/zh/CHANGELOG.md)
