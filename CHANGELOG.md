# Changelog

All notable changes to Guppy are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.3.0] - 2026-12-20

### Changed
- Guppy now runs on Tauri 2 and WebView2 instead of Electron: a Rust back end in `src-tauri/` and the same interface. Measured on 20 tabs against 1.2.0 (`docs/measurements.json`, method in `docs/MIGRATION.md`): installer 4.2 MiB instead of 116.1 MiB (-96 %), installed folder 6.7 MiB instead of 359.9 MiB (-98 %), private memory 443.9 MiB instead of 467.8 MiB with every tab loaded (-5 %) and 201.2 MiB once the idle tabs are asleep (-57 %). WebView2 is the runtime of Windows, not part of these figures.
- Automatic updates are checked with a minisign signature (`latest.json`, public key in the application); an installed 1.2.0 finds this version through `latest.yml`, replaces itself in the same folder and keeps its data. The update button and its state are shared by every window. See `docs/UPDATES.md`.
- The data folder is now `%APPDATA%\org.guppy.browser`: bookmarks, history, settings, downloads and the session are copied there from `%APPDATA%\Guppy` at the first launch (nothing is overwritten). Cookies and site storage cannot be converted: sign in to sites again.
- The installer is built by NSIS through Tauri, per user and without administrator rights; it takes the folder of an existing 1.2.0 install and removes the old uninstaller. The portable `Guppy-win-x64.zip` is the production `Guppy.exe` and a short `README.txt`.
- Web permission prompts are not offered: camera, microphone, location and the other permission requests are denied. NTLM and Negotiate are answered by WebView2 itself and never show a prompt.

### Added
- Sleeping tabs: an inactive tab is closed after 30 minutes (0 to 1440 in Settings, `discardAfterMinutes`) and reloads its address when selected; hidden tabs also ask WebView2 for its low memory level.
- Single instance: starting Guppy again brings the existing window back, restored if it was minimized, instead of opening a second process.
- Windows builds are signed with Authenticode when `CSC_LINK` and `CSC_KEY_PASSWORD` are set (`npm run installer:signed` requires them). See `docs/SIGNING.md`.
- `tools/measure.js` and `docs/measurements.json`: the memory and size measurements; `tools/check-no-comments.js`, `tools/check-no-electron.js` and `tools/check-english.js` keep the repository free of comments, of Electron and of French text.

### Fixed
- A tab moved to another window while asleep is woken; `guppy://` addresses are strict (`guppy://<page>`, anything else is a plain "Not found").
- A download interrupted by a closed window or by quitting is marked interrupted and its partial file is removed; a second download from the same click is no longer lost.
- A web page can no longer reach the application's commands: every command checks that the tab belongs to the window of its caller, and `window.__TAURI__` is removed from web pages.
- The find bar and the update button no longer miss an event emitted while their page was loading.
- `mailto:` and `tel:` links and `window.open` go to the system; `file:`, `javascript:` and unknown schemes never open.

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

[1.3.0]: https://github.com/MaitrePoisson/Guppy/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/MaitrePoisson/Guppy/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/MaitrePoisson/Guppy/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/MaitrePoisson/Guppy/releases/tag/v1.0.0
