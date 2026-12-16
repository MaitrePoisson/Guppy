# Changelog

All notable changes to Guppy are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Find in page (`Ctrl+F`, Edit menu): a floating bar with highlighted matches, an `n of N` counter, `Enter` / `Shift+Enter` and `Esc`.
- Bookmarks bar under the address bar (`Ctrl+Shift+B` or the three-dot menu, off by default): root bookmarks and folders, folder and context menus, a native menu for what does not fit.
- Language selection at first launch (`guppy://welcome`, preselected from the system language) and in Settings, applied at once to the window, the menus and every internal page; stored in `settings.json`.
- Centralised translations: every interface text lives in `src/i18n/locales/*.json`, with unit tests for key parity and key usage and an end-to-end test that detects text of the wrong language.
- English and French.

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
