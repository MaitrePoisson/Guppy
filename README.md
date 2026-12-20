# Guppy

A small, minimalist desktop web browser built on Electron: tabs, a smart address bar (URL or search), bookmarks, history and basic security — in plain JavaScript, with no build step.

## Repository description

Paste these on the GitHub repository page (About → description and topics).

**Description:** Guppy — a small, minimalist desktop web browser built on Electron, in plain JavaScript.

**Topics:** `browser`, `web-browser`, `electron`, `desktop-app`, `javascript`, `tabs`, `bookmarks`, `minimalist`

## Features

- **Tabs** — open, close and switch with the mouse or the keyboard, reopen the last closed tab. Reorder by dragging, or with `Ctrl+Shift+PageUp` / `Ctrl+Shift+PageDown` (see [Tabs and windows](#tabs-and-windows)).
- **Windows** — `Ctrl+N` opens another window; move a tab between windows by dragging it or from its context menu, with the page kept as it is.
- **Omnibox** — one field for addresses and searches: `example.com` opens `https://example.com`, `localhost:3000` opens over `http`, anything else is a web search (DuckDuckGo by default, Google optional).
- **Bookmarks** — star a page or press `Ctrl+D`; folders, renaming and reordering on `guppy://bookmarks`; a bar under the address bar with `Ctrl+Shift+B`; import and export (see [Bookmarks](#bookmarks)).
- **Downloads** — `guppy://downloads` (`Ctrl+J`): progress, pause / resume, cancel, open the file or its folder (see [Downloads](#downloads)).
- **HTTP authentication** — a modal sign-in dialog for sites and proxies that ask for a login; nothing is written to disk (see [HTTP authentication](#http-authentication)).
- **Updates and signing** — automatic updates from GitHub Releases or your own server, and signed Windows builds (see [Updates and signing](#updates-and-signing)).
- **History** — pages grouped by day, with a filter, per-entry deletion and "clear all".
- **Settings** — language, search engine, home page, tab restoration and automatic updates (`guppy://settings`).
- **Find in page** — `Ctrl+F` opens a floating bar: every match is highlighted, `n of N` counter, `Enter` / `Shift+Enter` for next / previous, `Esc` to close.
- **Languages** — English and French, chosen at first launch and changeable at any time (see [Language](#language)).
- **Zoom** — in, out and reset, per tab.
- **Session restore** — open tabs come back at the next launch (can be turned off).
- **Dark theme** — the interface and the internal pages are dark.
- **Error page** — an unreachable address (DNS, refused connection, certificate) shows `guppy://error` with a retry button.
- **Context menu** — links, copy/paste, back/reload, inspect.
- **Security** — context isolation, sandboxed renderers, validated IPC, filtered popups, navigations and permissions (see [Architecture](#architecture)).

## Getting started

Requirements: Node.js 20 or later and npm.

```
npm install
npm start
```

## Language

Guppy speaks English and French. Every text of the interface (window, menus, context menus) and of the internal pages (`guppy://`) is translated.

- **First launch**: a welcome page (`guppy://welcome`) asks for the language. It is preselected from the system language (English when the system language is not supported) and the page changes as you move through the choices, but nothing is saved until you click **Continue** (or press `Enter`). The welcome page comes back at each launch until a language is chosen. An existing profile without a language sees it once.
- **Change it later**: `guppy://settings` (⋮ menu → Settings) → **Language**. The window, the menus and every open `guppy://` page switch at once, with no restart.
- **Where it is stored**: the `language` field of `settings.json` in the `userData` folder (`%APPDATA%\Guppy` on Windows); `null` means "not chosen yet". An invalid value or a corrupted file brings the welcome page back, with the system language preselected.
- **Limits**: web content is never translated; Chromium's own error pages and the macOS application menu (`appMenu`) stay in English; only two languages exist. To add one, see [CONTRIBUTING.md](CONTRIBUTING.md#adding-a-language).

## Keyboard shortcuts

`Ctrl` becomes `Cmd` on macOS.

| Action | Shortcut |
|---|---|
| New tab / close tab | `Ctrl+T` / `Ctrl+W` |
| New window | `Ctrl+N` |
| Next / previous tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| Move the active tab | `Ctrl+Shift+PageUp` / `Ctrl+Shift+PageDown` |
| Reopen the closed tab | `Ctrl+Shift+T` |
| Go to tab 1–8 / last tab | `Ctrl+1`…`Ctrl+8` / `Ctrl+9` |
| Address bar | `Ctrl+L` |
| Reload / reload without cache | `Ctrl+R` or `F5` / `Ctrl+Shift+R` |
| Back / forward | `Alt+←` / `Alt+→` |
| Zoom in / out / actual size | `Ctrl+=` or `Ctrl++` / `Ctrl+-` / `Ctrl+0` |
| Add or remove a bookmark | `Ctrl+D` |
| Show or hide the bookmarks bar | `Ctrl+Shift+B` |
| History / bookmarks | `Ctrl+H` / `Ctrl+Shift+O` |
| Find in page | `Ctrl+F` (`Enter` / `Shift+Enter` next / previous, `Esc` closes) |
| Downloads | `Ctrl+J` |
| Developer tools | `F12` or `Ctrl+Shift+I` |

Internal pages: `guppy://home`, `guppy://bookmarks`, `guppy://history`, `guppy://downloads`, `guppy://settings` and `guppy://welcome` (language choice).

## Bookmarks

- **Where**: star a page or press `Ctrl+D` to add it at the end of the root; `guppy://bookmarks` is the manager (folders up to 5 levels deep, rename in place, move up / down or "Move to…", drag and drop, delete — a non-empty folder asks for confirmation). Up to 5000 items.
- **Bookmarks bar**: `Ctrl+Shift+B` (or ⋮ menu) shows or hides it; the choice is the `bookmarksBar` setting (hidden by default). Click opens the page, a folder opens a menu, right-click offers new tab / rename / delete, and what does not fit goes behind the overflow button at the right end of the bar.
- **Format on disk**: `bookmarks.json` in the `userData` folder holds a flat list of `{id, type, title, url, parentId, addedAt}` items (`type` is `bookmark` or `folder`). A file written by an earlier version (a plain list of bookmarks) is read as root bookmarks and rewritten in the new format at the next change, with nothing lost.
- **Import** (`guppy://bookmarks` → *Import bookmarks…*): a Netscape bookmarks HTML file, as exported by Chrome, Edge, Firefox and others. The folder tree is kept, folders with the same name are merged, a bookmark whose address already exists in the same folder is skipped, and only valid `http(s)` addresses are kept. The result is shown as `3 added, 0 duplicates skipped`. A file that is not a bookmarks file (JSON, binary, empty, a web page, over 5 MB) shows a clear message and changes nothing.
- **Export** (*Export bookmarks…*): writes the whole tree to a Netscape HTML file (UTF-8) that the same browsers can import. Guppy opens the file dialogs itself; the page never sees a path.

## Downloads

- A link that downloads a file is saved to your system *Downloads* folder with no dialog; `name (1).ext` is used when the name is taken. Names are cleaned (path separators, control characters, reserved Windows names).
- `guppy://downloads` (`Ctrl+J`, also in the ⋮ menu) lists each download with its file name, source site, size, progress, state (in progress, paused, completed, cancelled, failed) and date, and offers **Pause / Resume**, **Cancel**, **Open file**, **Show in folder** and **Remove from list** (the file itself is never deleted). A file moved or deleted afterwards shows "File missing".
- The history lives in `downloads.json` (500 entries at most).
- **Limits**: a download still running when Guppy quits is marked *failed* at the next launch and **cannot be resumed** — pause / resume only works during the same session; start it again from the page. The downloads page is not part of the restored session.

## HTTP authentication

When a site (Basic or Digest) or a proxy asks for a login, Guppy shows a modal dialog attached to the tab, naming the requesting site (`host:port` for a proxy) and the realm. `Enter` signs in, `Esc` or *Cancel* refuses, and `Tab` stays inside the dialog.

- **Nothing is stored on disk**: no password, no `Authorization` header. The *Remember for this session* box (unticked by default) keeps the login in memory only, per site and realm, until Guppy quits; unticked, the credentials are forgotten as soon as the page has loaded.
- A remembered login that the server refuses again is dropped and the dialog comes back.
- Closing the tab or navigating away closes the dialog. Guppy is not a password manager: it never offers to save passwords.

## Tabs and windows

- **Reorder**: drag a tab (it dims, a bar shows where it lands, `Esc` cancels) or press `Ctrl+Shift+PageUp` / `Ctrl+Shift+PageDown` for the active tab.
- **New window**: `Ctrl+N`. Each window has its own tabs, find bar and bookmarks bar; settings, language, bookmarks and downloads are shared and update everywhere at once.
- **Move a tab to another window**: drag it out of the tab bar into empty space (a new window opens under the pointer) or onto another window's tab bar (an insertion bar shows the spot), or right-click it → *Move to new window* / *Move to window ›* (also with the `Menu` key or `Shift+F10`). The page is not reloaded: a video keeps playing and a form keeps its text.
- **Limits**: the saved session is the one of the **last window closed** (other windows' tabs are not restored); a window with a single tab dropped in empty space stays where it is; pressing `Esc` to cancel a drag while the pointer is away from the tab bar may still open a window (the page does not receive keys during a system drag).

## Updates and signing

- **Tauri build**: the update button is the same in every window and follows one shared state; releases are checked with a minisign signature, and an installed 1.2.0 (Electron) updates itself to the Tauri build. See [docs/UPDATES.md](docs/UPDATES.md).
- **Updates**: Guppy checks for a new release 30 seconds after start and every 6 hours, downloads it in the background, and installs it when it quits. A discreet toolbar button appears only when something is happening (*Update available*, *Downloading N%*, *Restart to update*, *Update failed*). Turn it all off with **Settings → Updates**. Packaged builds only. See [docs/UPDATES.md](docs/UPDATES.md).
- **Update integrity**: the downloaded package is always checked against the SHA-512 in `latest.yml`; the publisher's signature is checked too only for a signed build with `GUPPY_PUBLISHER_NAME` set. An unsigned build therefore trusts whoever controls the update server or repository. No published release (HTTP 404) simply counts as "up to date".
- **From 1.1.0**: that version has no updater, so moving to 1.2.0 is manual (run the new `GuppySetup.exe` over it); later versions update themselves.
- **Signing**: `CSC_LINK` and `CSC_KEY_PASSWORD` sign `Guppy.exe` and the installer; without them the build is unsigned and says so. See [docs/SIGNING.md](docs/SIGNING.md).

## Tauri port (in progress)

Guppy is being moved from Electron to Tauri 2 with WebView2 (Rust back end in `src-tauri/`, same interface in `src/`). Electron is still the shipped build and the reference the port is compared with; the Tauri build is not released yet.

Stages 1 to 3 are done (stage 3: several windows, tabs moved between them, automatic updates, NSIS installer and the bridge from 1.2.0): tabs, navigation, history, bookmarks (bar, import and export), settings, the French language, the `guppy://` pages, tab restoration, sleeping inactive tabs, find in page, keyboard shortcuts, native menus, downloads, HTTP authentication, robustness and the isolation of commands are ported and tested end to end (`tests/tauri/`, including `full-journey.spec.js`). Stages 3 and 4 (several windows, updates, installer, removal of Electron) are still to do. [docs/MIGRATION.md](docs/MIGRATION.md) lists what is ported, what is not, and the user data that moves.

```
cargo test --manifest-path src-tauri/Cargo.toml                 # Rust unit tests
node --test --test-concurrency=1 tests/tauri/*.spec.js          # end-to-end tests of the Tauri build
```

## Tests

```
npm test            # unit tests (node:test)
npm run test:e2e    # end-to-end tests (Playwright driving Electron)
```

A manual checklist is in [TEST_GUIDE.md](TEST_GUIDE.md).

## Packaging

Packaging uses [electron-builder](https://www.electron.build/) (configuration: `electron-builder.yml`; icons are generated by `node tools/make-icons.js` into `build/`). Binaries are written to `dist/`.

| Command | Result | Build on |
|---|---|---|
| `npm run dist:dir` | `dist/win-unpacked/Guppy.exe` (unpacked folder, fast) | Windows |
| `npm run installer` (alias `dist:win`) | NSIS installer `dist/GuppySetup.exe` | Windows |
| `npm run dist:mac` | `.dmg` disk image | macOS only |
| `npm run dist:linux` | `.AppImage` | Linux only |
| `npm run dist` | target of the current platform | — |
| `npm run deliver` | runs `installer`, then fills `deliverable/` with `GuppySetup.exe` and `Guppy-win-x64.zip` (neither is versioned) | Windows |

Notes:
- Windows builds are unsigned unless `CSC_LINK` and `CSC_KEY_PASSWORD` are set; `npm run dist:signed` refuses to build without them (see [docs/SIGNING.md](docs/SIGNING.md)). `latest.yml`, written next to the installer, is what the updater reads (see [docs/UPDATES.md](docs/UPDATES.md)). Unsigned builds, and macOS Gatekeeper, show a warning. The Windows executables still carry their product name, version and publisher (`signAndEditExecutable: true`).
- The first run downloads Electron and NSIS (network required, cached afterwards).
- `dist:mac` and `dist:linux` are provided as configuration but have only been built on Windows so far.

### Windows installer

- **Where**: `dist/GuppySetup.exe` after a build, copied to `deliverable/GuppySetup.exe` by `npm run deliver` (about 120 MB, 64-bit Windows).
- **Rebuild**: `npm install`, then `npm run installer` (about 30 s once Electron and NSIS are cached).
- **What the wizard does** (French interface): welcome page, folder choice (editable, shows required and available space), progress, then a finish page with a "Run Guppy" box. It creates a Desktop and a Start Menu shortcut named "Guppy" and an entry in "Apps & features".
- **Per-user, no administrator rights**: installs to `%LOCALAPPDATA%\Programs\Guppy` by default and writes only to the current user's registry hive.
- **Update**: run the newer `GuppySetup.exe`; it installs over the existing version. **Uninstall**: "Apps & features" → Guppy → Uninstall, or `Uninstall Guppy.exe` in the install folder. In both cases the data in `%APPDATA%\Guppy` (bookmarks, history, settings) is kept.
- **Silent install** (for tests): `GuppySetup.exe /S /D=C:\path\Guppy`.
- **Test**: `node tools/test-installer.js` installs silently into a temporary folder, checks files, shortcuts and registry entry, launches Guppy, reinstalls over it, uninstalls and checks that nothing is left. It covers the Electron installer (`dist/`), the Tauri installer (`dist-tauri/`, same install, update, uninstall cases) and the bridge from an Electron install to the Tauri one; name `electron`, `tauri` or `bridge` to run one part. `--wizard` drives the real Electron wizard and captures its pages. `tests/tauri/packaged.spec.js` installs the Tauri installer and runs the installed production binary: one window and tab, navigation, `guppy://settings`, and none of the `test_*` commands reachable. `cargo test` fails if a command is in one `generate_handler!` list of `lib.rs` and not in `commands.txt`. The installer test refuses to run if Guppy is already installed on the PC.

Troubleshooting:
- *SmartScreen "Windows protected your PC"*: the installer is not signed (see docs/SIGNING.md). Click "More info" → "Run anyway".
- *Not enough disk space*: the folder page shows "Space required" and "Space available"; the Install button stays disabled until the chosen drive has enough room.
- *Cancel or close the wizard before the copy*: nothing is created (tested).
- *Guppy is running during an update or uninstall*: the installer asks to close it ("Guppy cannot be closed. Please close it manually and click Retry"); close Guppy and retry.

## Architecture

```
main.js  preload.js  index.html  renderer.js  styles.css    # window and interface (tab bar, toolbar)
src/main/      tabs.js (tabs) · ipc.js (validated IPC) · url.js (omnibox) · store.js (atomic JSON)
               find.js (find bar) · windows.js (window registry) · bookmarks.js · bookmarks-io.js (Netscape HTML) · bookmarks-menu.js · bookmarks-file.js
               downloads.js · auth.js (HTTP login) · updater.js (electron-updater) · history.js · settings.js · protocol.js (guppy://) · security.js · shortcuts.js (menus)
src/internal/  guppy:// pages (home, bookmarks, history, downloads, settings, error, welcome)
src/find/      find bar overlay (page, preload)
src/auth/      HTTP sign-in dialog (page, preload)
src/i18n/      i18n.js (languages, translator) · locales/en.json, fr.json (all texts)
tools/         make-icons.js (icons), make-deliverable.js (Windows zip), check-commits.js (commit convention)
               signing and update tests: test-signing.js, test-update.js, update-server.js, make-test-cert.js, verify-signature.js
tests/         unit/ · e2e/ · fixtures/
```

- **Why plain JavaScript?** The interface is a tab bar, a toolbar and a few small pages: React or Tailwind would add a build step and dependencies for no benefit. The result starts fast, reads easily and needs no bundler.
- **Why `WebContentsView`?** It is Electron's current API for embedding web content in a window (`BrowserView` is deprecated and `<webview>` is discouraged). Each tab is a view managed by the main process and stacked under the interface bar, so web pages never share the interface's renderer.
- **Security:** `contextIsolation` and `sandbox` are on and `nodeIntegration` is off; a minimal preload exposes an IPC API whose arguments are all validated in the main process; popups, navigations (`target=_blank`, dangerous schemes) and permission requests are filtered.
- **Data:** bookmarks, history, downloads, settings and the session are stored as JSON in the application's `userData` folder. HTTP logins are never written there.

## Contributing and security

- Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
- To report a vulnerability, follow [SECURITY.md](SECURITY.md).

## Repository

Source code and issue tracker: https://github.com/MaitrePoisson/Guppy

## License

Released under the [MIT License](LICENSE). Copyright (c) 2026 Kyllian. The copyright notice must be kept in all copies and derivative works.
