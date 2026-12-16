# Changelog

All notable changes to Guppy are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.2.0] - 2026-12-16

### Added
- Find in page (`Ctrl+F`, Edit menu): a floating bar with highlighted matches, an `n of N` counter, `Enter` / `Shift+Enter` and `Esc`.
- Bookmarks bar under the address bar (`Ctrl+Shift+B` or the three-dot menu, off by default): root bookmarks and folders, folder and context menus, a native menu for what does not fit.
- Language selection at first launch (`guppy://welcome`, preselected from the system language) and in Settings, applied at once to the window, the menus and every internal page; stored in `settings.json`.
- Centralised translations: every interface text lives in `src/i18n/locales/*.json`, with unit tests for key parity and key usage and an end-to-end test that detects text of the wrong language.
- English and French.
- Tabs can be reordered by dragging or with `Ctrl+Shift+PageUp` / `Ctrl+Shift+PageDown`; `Ctrl+N` opens a new window; a tab moves to another window (or a new one) by dragging or from its context menu, without reloading the page.
- Bookmark folders, renaming, reordering and deletion on `guppy://bookmarks`; import and export of Netscape bookmark HTML files, with folders kept, duplicates skipped and a clear message for an invalid file.
- Downloads: `guppy://downloads` (`Ctrl+J`) with progress, pause / resume, cancel, open file, show in folder and a persistent history (`downloads.json`).
- HTTP authentication (Basic and Digest, also proxies): a modal sign-in dialog with an optional "Remember for this session" kept in memory only; no password is ever written to disk.
- Windows builds are signed when `CSC_LINK` and `CSC_KEY_PASSWORD` are set (`npm run dist:signed` requires them); unsigned otherwise. Documented in `docs/SIGNING.md`, with `tools/test-signing.js` and `tools/verify-signature.js`.
- Automatic updates with `electron-updater` (GitHub Releases by default, `GUPPY_UPDATE_URL` for another server, sha512 and `publisherName` checks), a discreet toolbar button and a setting to turn them off. Documented in `docs/UPDATES.md`, tested with `tools/test-update.js`.

### Fixed
- `guppy://bookmarks` no longer overflows a 600×400 window; long unbroken addresses wrap on the error page; a legacy bookmark with an empty title shows its address; the tab bar scrolls with the mouse wheel.
- A missing update release (HTTP 404) is no longer shown as a failed update.
- Downloaded programs and scripts (`.exe`, `.bat`, `.lnk`, `.js`…) are shown in their folder instead of being run by "Open file".

### Changed
- The bookmarks file is now a tree of folders and bookmarks; the previous flat format is read and converted without loss.
- The saved session is the one of the last window closed.

## [1.1.0] - 2026-12-16

### Added
- Windows installer `GuppySetup.exe` (NSIS): per-user install without administrator rights, editable install folder, Desktop and Start Menu shortcuts, "Run Guppy" option, clean uninstall from "Apps & features". User data in `%APPDATA%\Guppy` is kept on update and uninstall.
- `node tools/test-installer.js` (install, launch, update by reinstall, uninstall) and `--wizard` (real wizard pages and cancel), both part of the full check.
- Open-source files: MIT `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, repository description and topics in the README.

### Changed
- The whole project (interface, documentation, code comments, commit messages) is now in English.
- `npm run deliver` builds the installer, then fills `deliverable/` with `GuppySetup.exe` and `Guppy-win-x64.zip`.

### Removed
- The Windows portable build target (the zip of the unpacked app remains).

## [1.0.0] - 2026-12-15

### Added
- Tabs: open, close (button, middle click, Ctrl+W), switch, reorder, reopen closed tab (Ctrl+Shift+T), Ctrl+1..9.
- Omnibox: URL or search (DuckDuckGo by default), back, forward, reload, home, error page with retry.
- Bookmarks and history, persistent and searchable, through `guppy://` pages.
- Settings page, per-page zoom, session restore, dark theme, keyboard shortcuts.
- Security basics: context isolation, minimal preload API, navigation allow-list, no Electron token in the user agent.

[1.2.0]: https://github.com/MaitrePoisson/Guppy/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/MaitrePoisson/Guppy/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/MaitrePoisson/Guppy/releases/tag/v1.0.0
