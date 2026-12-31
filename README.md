<p align="center">
  <img src="docs/logo.svg" alt="Guppy logo" width="120">
</p>

<h1 align="center">Guppy</h1>

<p align="center"><strong>A small, minimalist web browser for Windows, built in Rust with Tauri 2.</strong></p>

<p align="center">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-1.92%2B-dea584?logo=rust&logoColor=white">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24c8db?logo=tauri&logoColor=white">
  <img alt="License: source-available, non-commercial" src="https://img.shields.io/badge/license-source--available-orange">
  <img alt="Platform: Windows" src="https://img.shields.io/badge/platform-Windows-0078d6">
  <img alt="Version 1.23.0" src="https://img.shields.io/badge/version-1.23.0-2ea44f">
</p>

## About

Guppy is a small desktop web browser for Windows: tabs, a smart address bar (URL or search), bookmarks, history and basic security. The back end is Rust (Tauri 2) and the pages are rendered by the WebView2 runtime of Windows; the interface is plain JavaScript. The installer weighs about 4 MiB.

## Features

- **Tabs** — open, close and switch with the mouse or the keyboard, reopen the last closed tab. Drag to reorder, or to pull a tab out into its own window (see [Tabs and windows](#tabs-and-windows)).
- **Pinned tabs** — right-click a tab to pin it: it shrinks to its icon on the left and comes back after a restart.
- **Private browsing** — `Ctrl+Shift+N` opens a private window that keeps no history, cookies, site data or download list, and erases them when it closes (see [Private browsing](#private-browsing)).
- **Window** — no native title bar: the tab bar reaches the top edge and holds minimize, maximize/restore and close at its right end (its empty zone moves the window); the ⋮ menu is the app's own card, in four groups with icons, and the home page leaves the address field empty.
- **Windows** — `Ctrl+N` opens another window; a tab moves between windows by dragging it or from its context menu, with the page kept as it is.
- **Omnibox** — one field for addresses and searches, with suggestions from the bookmarks and the history: `example.com` opens `https://example.com`, `localhost:3000` opens over `http`, anything else is a web search (DuckDuckGo by default; Google, Bing, Brave, Qwant, Ecosia or Startpage on request).
- **Bookmarks** — star a page or press `Ctrl+D`; a bar with site logos, folders, drag and drop and renaming in place; a manager on `guppy://bookmarks`; import and export (see [Bookmarks](#bookmarks)).
- **Import** — bring the bookmarks (folders, names and logos) and the history of Chrome or Edge in one click, from the settings or the first-launch setup; passwords and cookies are not read.
- **Tab sound** — a speaker marks the tab that plays sound; click it or use the tab menu to mute it.
- **Floating video** — `Alt+P`, the button of the toolbar or the tab menu puts the video of a page in a small window that stays above the others.
- **Search a selection** — highlight text, right-click, and search it with your search engine.
- **Page QR code** — the ⋮ menu (**Page QR code**) or the palette shows the address of a web page as a code to scan with your phone; it is drawn on your computer, nothing is sent.
- **About page** — `guppy://about` gathers the version, every keyboard shortcut, a short guide and the release notes.
- **Downloads** — `guppy://downloads` (`Ctrl+J`): progress, pause / resume, cancel, open the file or its folder (see [Downloads](#downloads)).
- **HTTP authentication** — a modal sign-in dialog for sites and proxies that ask for a login; nothing is written to disk (see [HTTP authentication](#http-authentication)).
- **Updates and signing** — updates from the latest GitHub release, checked by SHA-256, and Authenticode-signed Windows builds (see [Updates and signing](#updates-and-signing)).
- **Sleeping tabs** — an inactive tab is closed to free its memory after 30 minutes (configurable) and comes back when selected (see [Memory and size](#memory-and-size)).
- **Ad and tracker blocking** — requests to advertising and tracking hosts are cancelled before they leave the browser; a counter in the address bar shows how many were blocked on the page (see [Ad and tracker blocking](#ad-and-tracker-blocking)).
- **Site permissions** — camera, microphone, location and notifications are allowed, blocked or asked for each site, from a lock in the address bar and from the settings (see [Site permissions](#site-permissions)).
- **History** — pages grouped by day, with a filter, per-entry deletion and "clear all".
- **Home page** — a clock, the search field and eight shortcuts you can edit; the blocker figures, the memory of the tabs and a notes pad open from buttons at the bottom. Everything stays on the computer (see [Home page](#home-page)).
- **Settings** — language, light or dark, search engine, default browser, home page, tab restoration, clearing of browsing data, update history and automatic updates (`guppy://settings`).
- **Themes** — a background image and a main color for the window and the `guppy://` pages: four built-in themes, your own, and files to share them (see [Themes](#themes)).
- **Command palette** — `Ctrl+K` opens a search over the open tabs, bookmarks and history, with quick actions (new private window, sleep tabs, switch theme, clear cache, reader view, pinned clips, inspector, page QR code, About), all from the keyboard (see [docs/PALETTE.md](docs/PALETTE.md)). `Ctrl+K` is intercepted before web pages, so sites with their own `Ctrl+K` never see it.
- **Split view** — `Ctrl+Shift+S` shows two tabs side by side in the window, with a draggable divider and a strip showing the active pane; closing the view closes no tab (see [docs/SPLIT.md](docs/SPLIT.md)). Not saved in the session.
- **Reader view** — `Ctrl+Alt+R` (or the book button of the toolbar, the ⋮ menu, the palette) turns an article into a single readable column without clutter, with text size from 14 to 28 px and a high-contrast choice kept between sessions; the extraction is heuristic, nothing is read aloud and nothing is saved (see [docs/READER.md](docs/READER.md)).
- **Harpon (web clipper)** — right-click a page or a selection, **Harpon**, to copy it as clean Markdown (headings, lists, links, tables and code kept, menus and advertising dropped) or to pin it in a small floating panel that stays above the tabs (`Ctrl+Shift+H`); everything stays on the computer (see [docs/HARPON.md](docs/HARPON.md)).
- **Guppy Inspector** — `F12` opens a compact panel under the page (or to its right) with three tabs: *Network* (every request, its size, its time and the ad blocker's verdict, with **Block domain** / **Allow** buttons), *Console* (messages, errors and a line to evaluate JavaScript) and *Budget* (weight, requests, trackers blocked, third-party domains, memory of the tab). The page shrinks to make room and `Ctrl+Shift+I` still opens the native tools (see [docs/DEVTOOLS.md](docs/DEVTOOLS.md)).
- **Find in page** — `Ctrl+F` opens a floating bar: every match is highlighted, `n of N` counter, `Enter` / `Shift+Enter` for next / previous, `Esc` to close.
- **Languages** — English and French, chosen at first launch and changeable at any time (see [Language](#language)).
- **Zoom per site** — each site keeps its own zoom level (30 to 500 %), set with `Ctrl+=`, `Ctrl+-`, `Ctrl+0` or `Ctrl` + mouse wheel, and applied again on the next visit, even after a restart (see [Zoom per site](#zoom-per-site)).
- **Session restore** — open tabs come back at the next launch (can be turned off).
- **Light and dark themes** — light by default whatever the system setting (a profile that never chose keeps the light look); the dark theme is chosen in the settings or from the command palette and applies at once to every window. The "Lagon" identity is original: teal and coral palette, Fraunces and Figtree fonts embedded, an icon sprite, scale pattern, fin-shaped cards, a guppy illustration on the home and error pages, discreet entrance animations that stop under reduced motion (see [docs/THEME.md](docs/THEME.md)).
- **Error page** — an unreachable address (DNS, refused connection, certificate) shows `guppy://error` with a retry button.
- **Context menu** — links, images, copy/paste, back/reload, inspect.
- **Security** — web pages cannot call the back end, filtered popups, navigations and permissions (see [Project structure](#project-structure)).

## Screenshots

| | |
|---|---|
| ![Guppy: the home page with the bookmarks bar](docs/screenshots/home.png) | ![Guppy: the home page with the Dusk theme](docs/screenshots/home-theme.png) |
| Home page and bookmarks bar | The same with the *Dusk* theme |
| ![Guppy: the themes page](docs/screenshots/themes.png) | ![Guppy: the bookmarks manager](docs/screenshots/bookmarks.png) |
| Themes (`guppy://themes`) | Bookmarks manager (`guppy://bookmarks`) |
| ![Guppy: the history page](docs/screenshots/history.png) | ![Guppy: the settings page](docs/screenshots/settings.png) |
| History, grouped by day | Settings (`guppy://settings`) |

The pictures come from the real application (`node tools/capture-readme.js`); the look is described in [docs/THEME.md](docs/THEME.md).

## Installation

Windows 10 or 11, 64-bit. Guppy uses the [WebView2 runtime](https://developer.microsoft.com/microsoft-edge/webview2/), already present on Windows 11 and on up-to-date Windows 10.

- **Installer** — `GuppySetup.exe` (about 4 MiB): installs for the current user, no administrator rights, with a Desktop and a Start Menu shortcut. Details in [Windows installer](#windows-installer).
- **Portable zip** — `Guppy-win-x64.zip`: unzip it anywhere and run `Guppy.exe`; nothing is written to the registry and the data stays in `%APPDATA%\org.guppy.browser`. It still needs the WebView2 runtime.

Both files are attached to the [GitHub releases](https://github.com/MaitrePoisson/Guppy/releases), or you can build them yourself (see [Building from source](#building-from-source)).

### Windows installer

- **Where**: `dist-tauri/GuppySetup.exe` after a build, copied to `deliverable/GuppySetup.exe` by `npm run deliver` (about 4 MiB, 64-bit Windows). The WebView2 bootstrapper is embedded: on a PC without the runtime it is downloaded once.
- **What the wizard does** (French interface): welcome page, folder choice, progress, finish page. It creates a Desktop and a Start Menu shortcut named "Guppy" and an entry in "Apps & features".
- **Per-user, no administrator rights**: installs to `%LOCALAPPDATA%\Guppy` by default and writes only to the current user's registry hive.
- **Update**: run the newer `GuppySetup.exe` over the existing version, or let Guppy update itself. **Uninstall**: "Apps & features" → Guppy → Uninstall, or `uninstall.exe` in the install folder. The data in `%APPDATA%\org.guppy.browser` (bookmarks, history, settings) is kept, unless you tick **Delete the application data** in the uninstaller.
- **Replacing 1.2.0**: the installer takes the folder of an existing Electron install, runs its uninstaller (keeping `%APPDATA%\Guppy`) and leaves one folder and one "Guppy" entry.
- **One instance**: starting Guppy again brings the running window back instead of opening a second process.
- **Silent install** (tests): `GuppySetup.exe /S /D=C:\path\Guppy`; call it from a program or `cmd`, not from Git Bash, which turns `/S` into a path.
- **Test**: `node tools/test-installer.js` installs silently into a temporary folder, checks files, shortcuts and registry entry, launches Guppy, reinstalls over it, uninstalls and checks that nothing is left; the `bridge` part installs the Electron 1.2.0 build first. `node tools/test-update.js` and `node tools/test-update-bridge.js` check the update from a local feed. All refuse to run if Guppy is already installed on the PC.

Troubleshooting:
- *SmartScreen "Windows protected your PC"*: the installer is not signed (see docs/SIGNING.md). Click "More info" → "Run anyway".
- *Guppy is running during an update or uninstall*: close it and retry.
- *Blank window or no window*: the WebView2 runtime is missing or broken; install the Evergreen runtime from Microsoft.

## Building from source

Requirements (Windows 10 or 11, 64-bit):

- [Node.js](https://nodejs.org/) 20 or later and npm;
- [Rust](https://www.rust-lang.org/tools/install) 1.92 or later with the MSVC toolchain (Visual Studio Build Tools, "Desktop development with C++");
- the [WebView2 runtime](https://developer.microsoft.com/microsoft-edge/webview2/) (already on Windows 11 and on up-to-date Windows 10).

```
npm install
npm start         # run in development
npm run build     # release build (see Packaging)
npm run ui:build  # the interface into .build/ui, needed before any cargo command
cargo test --manifest-path src-tauri/Cargo.toml   # Rust unit tests
```

`npm start` builds the interface into `.build/ui` and runs `tauri dev`; the first run compiles the Rust dependencies, which takes a few minutes.

### Packaging

The Windows installer is built by `tauri build` (NSIS, configuration in `src-tauri/tauri.conf.json`; icons are generated by `node tools/make-icons.js`).

| Command | Result |
|---|---|
| `npm run build` | `tauri build`: the release binary `src-tauri/target/release/Guppy.exe` and the bundles |
| `npm run installer` | NSIS installer copied to `dist-tauri/GuppySetup.exe` (about 4 MiB) |
| `npm run installer:signed` | same, and stops unless `CSC_LINK` and `CSC_KEY_PASSWORD` are set |
| `npm run deliver` | runs `installer`, then fills `deliverable/` with `GuppySetup.exe` and `Guppy-win-x64.zip` (neither is versioned), plus `latest.json` and `latest.yml` when a minisign signature of the installer exists |

- Windows builds are unsigned unless `CSC_LINK` and `CSC_KEY_PASSWORD` are set (see [docs/SIGNING.md](docs/SIGNING.md)); an unsigned installer makes SmartScreen show a warning.
- Only Windows is built: the engine is WebView2.

### Tests

```
npm test                                                        # unit tests (node:test)
npm run test:e2e                                                # end-to-end tests: Playwright drives the real application through WebView2
npm run ui:build                                                # once, before cargo: the interface in .build/ui
cargo test --manifest-path src-tauri/Cargo.toml                 # Rust unit tests
```

The end-to-end tests build the application with the `e2e` feature (test commands that never exist in a release build) the first time they run. A manual checklist is in [TEST_GUIDE.md](TEST_GUIDE.md).

On every push and pull request, `.github/workflows/ci.yml` runs the unit tests and the `tools/check-no-comments.js`, `check-headers.js`, `check-theme.js`, `check-english.js` and `check-commits.js` checks, one job entry each; the workflow fails as soon as one exits with an error. The commit check fetches the whole history. Runs superseded by a newer push on the same branch are cancelled.

### Publishing a release

Every finished milestone is pushed as a release (see [CONTRIBUTING.md](CONTRIBUTING.md#a-release-at-every-milestone)); `npm run release:bump -- X.Y.Z` sets the version first.

```
npm run deliver                        # builds GuppySetup.exe and Guppy-win-x64.zip in deliverable/
npm run release:publish -- --dry-run   # shows the tag, the notes and the gh commands
npm run release:publish                # tag, GitHub release, files and SHA-256 sums
```

The notes come from the matching `## [X.Y.Z]` section of `CHANGELOG.md` (English) and `CHANGELOG.fr.md` (French), followed by the SHA-256 of the attached files. Pushing a `vX.Y.Z` tag alone also creates the release through `.github/workflows/release.yml` (notes only, no files). A tag without a release shows nothing on the releases page: that is why the earlier versions were missing. Signing the update feeds (`latest.json`, `latest.yml`) needs the owner's minisign key and stays manual: see [docs/UPDATES.md](docs/UPDATES.md#publishing-a-release).

## Usage

### Keyboard shortcuts

| Action | Shortcut |
|---|---|
| New tab / close tab | `Ctrl+T` / `Ctrl+W` |
| New window / new private window | `Ctrl+N` / `Ctrl+Shift+N` |
| Next / previous tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| Move the active tab | `Ctrl+Shift+PageUp` / `Ctrl+Shift+PageDown` |
| Reopen the closed tab | `Ctrl+Shift+T` |
| Go to tab 1–8 / last tab | `Ctrl+1`…`Ctrl+8` / `Ctrl+9` |
| Address bar | `Ctrl+L` |
| Reload / reload without cache | `Ctrl+R` or `F5` / `Ctrl+Shift+R` |
| Back / forward | `Alt+←` / `Alt+→` |
| Zoom in / out / actual size (per site) | `Ctrl+=` or `Ctrl++` / `Ctrl+-` / `Ctrl+0`, or `Ctrl` + mouse wheel up / down |
| Add or remove a bookmark | `Ctrl+D` |
| Show or hide the bookmarks bar | `Ctrl+Shift+B` |
| History / bookmarks | `Ctrl+H` / `Ctrl+Shift+O` |
| Command palette (tabs, bookmarks, history, actions) | `Ctrl+K` (`Esc` closes, `Ctrl+Enter` opens in a new tab) |
| Reader view (article without clutter) | `Ctrl+Alt+R`, the book button of the toolbar, the ⋮ menu or the palette |
| Pinned clips panel (Harpon) | `Ctrl+Shift+H`, the ⋮ menu (**Pinned clips**) or the palette (**Show pinned clips**); **Close panel** or the same shortcut closes it |
| Split view (two tabs side by side) | `Ctrl+Shift+S` (also in the ⋮ menu and the tab menu) |
| Floating video | `Alt+P` |
| Find in page | `Ctrl+F` (`Enter` / `Shift+Enter` next / previous, `Esc` closes) |
| Downloads | `Ctrl+J` |
| Guppy Inspector (network, console, budget) | `F12` |
| Native Developer Tools | `Ctrl+Shift+I` |

Internal pages: `guppy://home`, `guppy://themes`, `guppy://bookmarks`, `guppy://history`, `guppy://downloads`, `guppy://settings`, `guppy://about` and `guppy://welcome` (language choice).

### Home page

- **What it shows**: the time and date, the search field and a row of eight sites, taken from your bookmarks.
- **Shortcuts**: the pencil at the bottom right adds, renames, changes, removes and reorders them without touching the bookmarks; **Automatic** goes back to the bookmarks.
- **Buttons at the bottom**: *Blocker* (trackers blocked, this session and in total), *Memory* (the tabs of the window, with *Sleep all tabs*) and *Notes* (saved by itself). The page makes no network request (see [docs/DASHBOARD.md](docs/DASHBOARD.md)).

### Themes

- **Where**: `guppy://themes`, from the button at the bottom right of the home page or from the settings; light or dark is chosen on the same page.
- **What a theme holds**: a name, a main color, a background image (PNG, JPEG or WebP) and how much the image is veiled. It applies to the window and to the `guppy://` pages, never to web pages.
- **Sharing**: **Export** writes a `.guppytheme` file that anyone can import. A theme carries colors and a picture only, no code.

### Harpon (capture and pinned clips)

- **Copy**: right-click a page (or a selection), **Harpon** > **Copy page as Markdown** / **Copy selection as Markdown**; a toast confirms. The text goes through the reader view's extractor, so menus, advertising and cookie banners are left out and headings, lists, links, tables and code blocks stay.
- **Pin**: **Pin page** / **Pin selection** keeps the clip in a floating panel above the tabs (`Ctrl+Shift+H` shows or hides it). The panel moves, resizes (mouse or keyboard), collapses to its title bar, copies an item again as Markdown and unpins it. Up to 50 items are kept between sessions (`clips.json`); a private window keeps its clips in memory only.
- **Local**: no request is made and no clip text is logged. Limits (size, frames, PDF) and the privacy details are in [docs/HARPON.md](docs/HARPON.md).

### Guppy Inspector

- **Open**: `F12`, the ⋮ menu (**Inspector**) or the palette (**Inspect with Guppy**); `F12` or `Esc` closes it. It follows the active tab of its window, docks at the bottom (280 px) or to the right (400 px), and is resized by dragging its handle or with the arrow keys / `Alt+↑` `Alt+↓` (24 px per press).
- **Network** keeps the last 500 requests, **Console** the last 500 messages, **Budget** counts everything since the last navigation; the memory of the tab is an approximation sampled every 3 seconds while the tab is shown.
- **Block domain** / **Allow** on a request row adds a rule of yours to the ad blocker (up to 200 domains per list, kept in `domain-rules.json`; a private window keeps them in memory only). The row's detail shows the filter line or the rule behind a verdict.
- **Limits**: no DOM, no debugger, no `guppy://` pages, no sleeping tabs; **Full DevTools** (`Ctrl+Shift+I`) opens the native tools. Nothing leaves the machine and the logs are never written to disk. Details in [docs/DEVTOOLS.md](docs/DEVTOOLS.md).

### Language

Guppy speaks English and French. Every text of the interface (window, menus, context menus) and of the internal pages (`guppy://`) is translated.

- **First launch**: a welcome page (`guppy://welcome`) asks for the language. It is preselected from the system language (English when the system language is not supported) and the page changes as you move through the choices, but nothing is saved until you click **Continue** (or press `Enter`). The welcome page comes back at each launch until a language is chosen. An existing profile without a language sees it once.
- **Change it later**: `guppy://settings` (⋮ menu → Settings) → **Language**. The window, the menus and every open `guppy://` page switch at once, with no restart.
- **Where it is stored**: the `language` field of `settings.json` in the data folder (`%APPDATA%\org.guppy.browser`); `null` means "not chosen yet". An invalid value or a corrupted file brings the welcome page back, with the system language preselected.
- **Limits**: web content is never translated; only two languages exist. To add one, see [CONTRIBUTING.md](CONTRIBUTING.md#adding-a-language).

### Bookmarks

- **Where**: star a page or press `Ctrl+D` to add it at the end of the root; `guppy://bookmarks` is the manager (folders on the side up to 5 levels deep, rename in place, move up / down or "Move to…", drag and drop, delete — a non-empty folder asks for confirmation). Up to 5000 items.
- **Bookmarks bar**: it appears with the first bookmark; `Ctrl+Shift+B` (or the ⋮ menu) hides or shows it for good. Click opens the page, a folder opens a menu, right-click (on the bar or in a folder) offers new tab / rename in place / delete, dragging reorders the entries or files them into a folder, and what does not fit goes behind the overflow button.
- **Format on disk**: `bookmarks.json` in the data folder holds a flat list of `{id, type, title, url, parentId, addedAt}` items (`type` is `bookmark` or `folder`). A file written by an earlier version (a plain list of bookmarks) is read as root bookmarks and rewritten in the new format at the next change, with nothing lost.
- **Import** (`guppy://bookmarks` → *Import bookmarks…*): a Netscape bookmarks HTML file, as exported by Chrome, Edge, Firefox and others. The folder tree is kept, folders with the same name are merged, a bookmark whose address already exists in the same folder is skipped, and only valid `http(s)` addresses are kept. The result is shown as `3 added, 0 duplicates skipped`. A file that is not a bookmarks file (JSON, binary, empty, a web page, over 5 MiB) shows a clear message and changes nothing.
- **Export** (*Export bookmarks…*): writes the whole tree to a Netscape HTML file (UTF-8) that the same browsers can import. Guppy opens the file dialogs itself; the page never sees a path.

### Downloads

- A link that downloads a file is saved to your system *Downloads* folder with no dialog; `name (1).ext` is used when the name is taken. Names are cleaned (path separators, control characters, reserved Windows names).
- `guppy://downloads` (`Ctrl+J`, also in the ⋮ menu) lists each download with its file name, source site, size, progress, state (in progress, paused, completed, cancelled, failed) and date, and offers **Pause / Resume**, **Cancel**, **Open file**, **Show in folder** and **Remove from list** (the file itself is never deleted). A file moved or deleted afterwards shows "File missing".
- The history lives in `downloads.json` (500 entries at most).
- **Limits**: a download still running when Guppy quits is marked *failed* at the next launch and **cannot be resumed** — pause / resume only works during the same session; start it again from the page. The downloads page is not part of the restored session.

### HTTP authentication

When a site (Basic or Digest) or a proxy asks for a login, Guppy shows a modal dialog attached to the tab, naming the requesting site (`host:port` for a proxy) and the realm. `Enter` signs in, `Esc` or *Cancel* refuses, and `Tab` stays inside the dialog.

- **Nothing is stored on disk**: no password, no `Authorization` header. The *Remember for this session* box (unticked by default) keeps the login in memory only, per site and realm, until Guppy quits; unticked, the credentials are forgotten as soon as the page has loaded.
- A remembered login that the server refuses again is dropped and the dialog comes back.
- Closing the tab or navigating away closes the dialog. Guppy is not a password manager: it never offers to save passwords.

### Tabs and windows

- **Reorder**: drag a tab along the bar, or press `Ctrl+Shift+PageUp` / `Ctrl+Shift+PageDown` for the active tab.
- **New window**: `Ctrl+N`. Each window has its own tabs, find bar and bookmarks bar; settings, language, bookmarks and downloads are shared and update everywhere at once.
- **Move a tab to another window**: pull it out of the tab bar and the new window follows the mouse; drop it on the tab bar of another window to move it there. Or right-click it → *Move to new window* / *Move to window ›* (also with the `Menu` key or `Shift+F10`). The page is not reloaded: a video keeps playing and a form keeps its text.
- **Limits**: the saved session is the one of the **last window closed** (other windows’ tabs are not restored); a window with a single tab stays where it is when the tab is dropped in empty space.

### Private browsing

- **Open**: `Ctrl+Shift+N`, or *New Private Window* in the window menu. The window is marked: a *Private* label at the right of the tab bar, a tinted tab bar and a title ending with "— Private browsing". `Ctrl+N` from a private window opens another private window.
- **Not saved**: history, cookies, site storage and cache, the downloads list, HTTP sign-in logins, zoom levels and site permissions decided there. Each private window has its own profile, which is erased with the window; the saved session never holds a private tab.
- **Still saved**: the files you download stay where you chose, and bookmarks are shared with the normal windows (a bookmark added in a private window shows in the others).
- **Tabs**: a tab never moves between a private and a normal window. *Move to new window* on a private tab opens a new private window and reloads the page there.
- **Limits**: the sites you visit, your network, DNS and your employer or school still see the visits. Details in [docs/PRIVATE.md](docs/PRIVATE.md).

### Updates and signing

- **Updates**: Guppy reads the latest GitHub release 30 seconds after start and every 6 hours. When a newer version exists, a toolbar button shows *Update available*; nothing is downloaded until you click it and confirm, then Guppy downloads the installer, checks its SHA-256 and installs it. **Settings → Updates** has a **Check now** button and a status line, and turns it all off. Installed builds only. See [docs/UPDATES.md](docs/UPDATES.md).
- **From 1.2.0**: the 1.2.0 release was built on Electron. It finds this version through a `latest.yml` feed, replaces itself in the same folder and keeps your bookmarks, history and settings (copied to the new data folder at the first launch). Version 1.3.0 is the first Tauri release; version 1.5.0 (which includes everything of the never-published 1.4.0) is published as the [v1.5.0 release](https://github.com/MaitrePoisson/Guppy/releases/tag/v1.5.0) with `GuppySetup.exe` and `Guppy-win-x64.zip`. Only the signed update feed (`latest.json`, `latest.yml`) is still to be added by the owner (see [UPDATES.md](docs/UPDATES.md#publishing-a-release)).
- **Signing**: `CSC_LINK` and `CSC_KEY_PASSWORD` sign `Guppy.exe` and the installer with Authenticode; without them the build is unsigned and says so. See [docs/SIGNING.md](docs/SIGNING.md).

### Ad and tracker blocking

Guppy filters the network requests of every page with its own Rust module (`src-tauri/src/adblock.rs`), plugged into WebView2 (`AddWebResourceRequestedFilter` and the `WebResourceRequested` event). It is on by default.

- **What is blocked**: sub-resources (images, scripts, style sheets, fonts, media, XHR / fetch, frames) whose address matches a rule. A blocked request is answered with an empty `403 Blocked` response and never reaches the network.
- **What is never blocked**: the page you navigate to. Typing an address, clicking a link and redirections of the main frame always load, even to a listed host, so no site becomes unreachable. Pages of the application (`guppy://`) are never filtered.
- **The counter**: a small badge in the address bar shows the number blocked on the current page (`99+` above 99). It is per tab, goes back to 0 on each navigation (not on `#fragment` or `pushState` changes) and is updated at most 5 times per second, so a page that fires thousands of requests never slows the interface. Click it for a menu: *Blocked on this page: N*, and *Disable on this site* / *Enable on this site*.
- **Settings** (`guppy://settings` → *Ad and tracker blocking*): turn blocking off for everything, see the total blocked since launch, and manage the list of exempt sites (the host and its subdomains are never filtered; up to 200 hosts).
- **Your own rules**: **Block domain** / **Allow** in the Guppy Inspector adds a domain (and its subdomains) to your rules, applied before the lists: an allowed domain beats a list line, a blocked one counts as a blocked request. They do nothing while blocking is off, and the page you navigate to still always loads.
- **The lists** (`src-tauri/filters/`): `guppy-filters.txt` (390 rules, EasyList syntax: `||host^`, `|` and `*` patterns, `$third-party`, `$domain=`, resource types, `@@` exceptions) and `hosts.txt` (107 hosts, hosts-file format) were written for Guppy; no rule comes from another list (see [docs/CREDITS.md](docs/CREDITS.md)). They are embedded in the application. Comments and unsupported lines are skipped without error.
- **Speed**: rules are kept in a compact index (hash tables keyed on the host, then on pattern tokens). Measured on 60 000 synthetic rules in a debug build: 7.6 µs per URL check on average (20 000 checks in 152 ms) and an index of 5.0 MB (`cargo test adblock -- --nocapture`); the embedded lists are far smaller.
- **Totals on the home page**: the *Blocker* panel shows the count since launch (*This session*) and since the first launch (*Total*, kept in `blockstats.json`). The bandwidth is an estimate, not a measure: a blocked request is counted for a fixed size by type (document or frame 50 KB, script or font 30 KB, image 40 KB, style sheet 20 KB, media 200 KB, XHR 5 KB, other 10 KB), because a blocked request is never downloaded and its real size is unknown.

Limits, said plainly:

- The lists are short and written by hand: they cover the best-known advertising and tracking hosts, not what EasyList or StevenBlack cover. Expect some ads to get through.
- No cosmetic rules (`##` element hiding) and no scripts: an empty ad frame can stay on the page. Lines using them are skipped.
- No list update: the lists change with the application. A manual or periodic update is not part of this version.
- A frame (`<iframe>`) is filtered like any other request, except one loaded with `referrerpolicy="no-referrer"`: WebView2 then gives no way to tell it from a page you opened, so it is not blocked.
- WebSockets are not filtered: WebView2 raises no event for them (the engine itself rejects `ws:` / `wss:` addresses of the lists, but they never reach it).

### Site permissions

Each site decides on its own what it may use among four permissions: **camera**, **microphone**, **location** and **notifications**. The logic is in `src-tauri/src/permissions.rs` (store and rules) and `src-tauri/src/prompt.rs` (the questions), plugged into WebView2 through `PermissionRequested`.

- **Three states per permission**: *Ask* (the default), *Allow* and *Block*. The choice belongs to the site, not to the page: the host is the key (`example.org`), whatever the port, the scheme or the path, in every tab and every window. `www.example.org` and `example.org` are two different sites.
- **The question**: when a site asks for something still set to *Ask*, a small window opens in front of the application with the host, the tab and the permission. *Allow* and *Block* are remembered for that host; closing the window or pressing `Esc` refuses this request without remembering anything. One question at a time per window: if the page asks again, the next one follows. Answering also settles the same question waiting in other tabs.
- **The lock** (right of the address field, always visible): its look follows the real state of the current site: neutral when everything is on *Ask*, marked when at least one permission is set, red when one is blocked. A click opens a native menu: one sub-menu per permission (*Ask*, *Allow*, *Block*, the current one ticked), *Reset this site* (grayed when nothing is set) and *All site permissions*. A choice applies at once to the next request.
- **Overview**: `guppy://settings` → *Site permissions* lists every site that has a stored choice with its four states, *Reset* per site and *Clear all*; it follows changes made elsewhere, live.
- **Storage**: `permissions.json` in the data folder (`%APPDATA%\org.guppy.browser`), written atomically, local to the PC. A site with all four on *Ask* is not stored; at most 2000 sites; a damaged file is read as empty.

Limits, said plainly:

- The site is the exact host: no grouping of subdomains. A blocked top-level site also blocks the frames it embeds.
- Only these four permissions are managed. Every other request (clipboard reading, sensors, MIDI…) is refused without a question; only fullscreen, copying to the clipboard and multiple downloads are granted.
- A change applies to the next request: a page that already received a permission keeps it until it is reloaded or closed. There is no live revocation.
- Pages `guppy://`, `file:`, `data:` and `about:` have no permissions: the lock says so and nothing is stored.
- Windows still has the last word: the camera, microphone and location privacy switches of Windows, and its notification settings, can refuse what a site was allowed. Notifications that Windows hides appear in its notification center, not in Guppy.
- A write that fails (read-only or locked file, 2000 sites reached) leaves the previous choice in place without a message.
- Internationalised hosts are shown in their ASCII form (`xn--bcher-kva.de`).

### Zoom per site

The zoom level belongs to a site, not to a tab. The logic is in `src-tauri/src/zoom.rs`; the key is the same host as for the site permissions (`example.org`, whatever the port, the scheme or the path; `www.example.org` and `example.org` are two sites).

- **Keys**: `Ctrl+=` (or `Ctrl++`) zooms in, `Ctrl+-` zooms out, `Ctrl+0` (also on the numeric keypad) returns to 100 % and forgets the site. The menu of the three dots has the same three items.
- **Mouse wheel**: `Ctrl` + wheel up zooms in and `Ctrl` + wheel down zooms out, one notch per step, with the same steps and limits as the keys. The wheel without `Ctrl` scrolls the page as before. It also works in a page's frames from another site: the step applies to the site of the tab, not to the frame's.
- **Steps and limits**: 10 % per action (rounded to the ten), from 30 % to 500 %, 100 % by default.
- **Shared and isolated**: every tab and window on the same host shares one level; another host keeps its own, and a tab on another host is never touched. A new tab, a popup, a restored or a woken tab opens at the level stored for its host.
- **Storage**: `zoom.json` in the data folder (`%APPDATA%\org.guppy.browser`), host → percent, local to the PC and never sent anywhere. A site at 100 % has no entry; at most 2000 sites. Writes are grouped and done in the background (at most 2 s after a change, and again when the last window closes), so zooming never blocks the interface. A missing or damaged file is read as 100 % everywhere; a value outside 30-500 % is brought back inside, an invalid host is ignored.
- **Pages without a host** (`guppy://`, `file:`, `about:`, `data:`): the zoom lasts for the tab's session only and is not stored.

Limits, said plainly:

- The site is the exact host: no grouping of subdomains. A frame of another site follows the zoom of the page that contains it.
- A write that keeps failing (read-only or locked file) is retried and logged on the error output; the levels stay right until the application quits.
- There is no zoom indicator in the interface and no overview of the stored sites; delete `zoom.json` (application closed) to forget them all.

### Memory and size

Measured by `node tools/measure.js` on Windows 11 (20 tabs of text pages, median of 3 passes) against the Electron 1.2.0 build; the raw numbers are in [docs/measurements.json](docs/measurements.json) and the method in [docs/MIGRATION.md](docs/MIGRATION.md#measurements).

| Measure | Electron 1.2.0 | Tauri | Change |
| --- | --- | --- | --- |
| Private memory, 20 tabs loaded (median of 3) | 467.8 MiB | 443.9 MiB | -5 % |
| Private memory, tabs asleep | 467.8 MiB | 201.2 MiB | -57 % |
| Processes, 20 tabs loaded | 25 | 27 | |
| Processes, tabs asleep | 25 | 8 | |
| Installer | 116.1 MiB | 4.2 MiB | -96 % |
| Main executable | 239.2 MiB | 6.6 MiB | -97 % |
| Installed folder | 359.9 MiB | 6.7 MiB | -98 % |

Without flattering: the weight is the clear win, but Guppy does not embed a browser, it uses the WebView2 runtime of Windows (shared with Edge and other applications, not counted above). With every tab alive the memory is only 5 % lower; the real gain is the sleep of inactive tabs (after 30 minutes by default, `discardAfterMinutes` in the settings), which closes the page and reloads it when you come back. One machine and one page set: do not read these figures as a promise.

## Project structure

```
src-tauri/     Rust back end (Tauri 2, WebView2)
  src/         tabs/ (tabs, one webview each) · windows.rs (window registry) · commands.rs (commands called by the pages) · nav.rs · url.rs (omnibox)
               bookmarks.rs · bookmarks_io.rs (Netscape HTML) · history.rs · settings.rs · storage.rs (atomic JSON, migration) · state.rs
               downloads.rs · auth.rs (HTTP login) · find.rs · palette.rs · updater/ (state machine, failures, GitHub release) · discard.rs (sleeping tabs) · protocol.rs (guppy://)
               security.rs · adblock.rs (ad and tracker filter) · devtools/ (Guppy Inspector backend) · context_menu.rs · shortcuts.rs · webview2/ (WebView2 calls) · i18n.rs · e2e.rs (test build only)
  filters/     the built-in filter lists (guppy-filters.txt, hosts.txt)
  capabilities/  what each webview may call · commands.txt (the list of commands, checked by cargo test)
  nsis/        installer hooks (replacing an Electron install)
index.html  renderer.js  styles.css  tauri-bridge.js   # the interface (tab bar, toolbar) and its bridge to the Rust commands
src/internal/  guppy:// pages (themes, home, bookmarks, history, downloads, settings, about, error, welcome)
src/devtools/  Guppy Inspector panel (network, console, budget) · src/find/ find bar overlay · src/split/ split view divider · src/reader/ reader view extractor · src/palette/ command palette overlay · src/auth/ HTTP sign-in dialog
src/theme/     tokens.css (colors, type, space, motion) · components.css (buttons, fields, cards...): see docs/THEME.md
src/i18n/      i18n.js (languages, translator) · locales/en.json, fr.json (all texts)
tools/         build-ui.js, build-tauri-installer.js, make-deliverable.js, make-icons.js, measure.js, check-*.js (repository checks)
               signing and update: sign-file.js, make-update-key.js, make-update-feed.js, update-server.js, test-signing.js, test-update.js, test-update-bridge.js
tests/         unit/ · e2e/ · helpers/ · fixtures/
```

- **Why plain JavaScript for the interface?** It is a tab bar, a toolbar and a few small pages: React or Tailwind would add dependencies for no benefit. `npm run ui:build` only copies the files into `.build/ui`.
- **Why Tauri and WebView2?** A small binary that uses the system's Chromium-based engine. Each tab is its own webview, stacked under the interface webview inside the window, so web pages never share the interface's process.
- **Security:** a web page gets an error from every Rust command (capabilities per webview, a check of the caller on each command); `window.__TAURI__` is removed from web pages; `guppy://` pages are served only to the application itself and with strict addresses; popups, navigations (`target=_blank`, dangerous schemes) and permission requests are filtered; camera, microphone, location and notifications follow the choice stored for the site (asked by default), every other web permission is denied.
- **Data:** bookmarks, history, downloads, settings and the session are stored as JSON in `%APPDATA%\org.guppy.browser`. HTTP logins are never written there. Cookies and site storage belong to WebView2 and are not migrated from 1.2.0.

## Contributing

- Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Source code and issue tracker: <https://github.com/MaitrePoisson/Guppy>.
- To report a vulnerability, follow [SECURITY.md](SECURITY.md).

## License

Copyright (c) 2026 Maitre Poisson. Guppy is **source-available, not open source**: see [LICENSE](LICENSE) (English, authoritative) or [LICENSE.fr](LICENSE.fr) (French).

- **You may** use Guppy and modify its code freely for non-commercial purposes: personal use, education, research and personal projects. Browsing the web with it is allowed to everyone, at work included.
- **You may not** use it commercially without the prior written permission of Maitre Poisson.
- **Conditions:** keep the name "Maitre Poisson", the copyright header of each source file and the license in every copy, modified version or redistribution; the notice cannot be removed.
- **Name and logo:** "Guppy" and its logo are not covered by the license; a modified version you distribute must use another name and logo, and may say it is based on Guppy.
- **No warranty:** the software is provided "as is".
- Versions v1.0.0 to v1.3.0 were released earlier under the MIT License and keep it for the copies already distributed.
