# Migrating from Electron to Tauri

## Final state (1.3.0)

Guppy 1.3.0 is the Tauri 2 build on WebView2. Every feature of the Electron 1.2.0 is ported and covered by `cargo test` and by the end-to-end specs of `tests/e2e/` (Playwright over CDP on the real application): tabs (create, close, activate, reorder, reopen, states, favicons, sleeping), navigation (omnibox, back, forward, reload, zoom, error page), history, bookmarks (star, manager, folders, bar, import and export), settings, language and first-launch choice, `guppy://` pages, tab restoration, find in page, keyboard shortcuts, downloads (pause, resume, cancel), HTTP authentication (Basic and Digest), native menus, several windows and tabs moved between them, command isolation, robustness (external links, crashes, `window.open` bursts), the installer, the signed updates and the full user journeys (`full-journey.spec.js`). The Electron code is no longer in the repository: `tools/check-no-electron.js` fails the full check when a trace comes back outside the files listed in its allowance (this document, the update bridge and the measurement tools). The published 1.2.0 stays reachable through the tag `v1.2.0`.

### Remaining limits

- The saved session is the one of the last window closed (the other windows' tabs are not restored, as in 1.2.0); a hard kill keeps the last session written (every 30 s and on each window close).
- Web permission prompts: camera, microphone, location and notifications follow a per-site choice (*Ask* by default, with a question window; see the README, Site permissions); every other request is denied (`fullscreen`, `clipboard-sanitized-write` and `multiple-downloads` are granted). NTLM and Negotiate (integrated Windows authentication) are answered by WebView2 and never shown as a prompt; WebView2 cannot clear Chromium's HTTP authentication cache.
- Cookies and site storage are not migrated (see below).
- The release has no blockmap, so an installed 1.2.0 downloads the whole 4 MiB installer; nothing is signed by Authenticode until the owner provides a certificate ([SIGNING.md](SIGNING.md)), so SmartScreen warns on first launch and a 1.2.0 install checks only the sha512 of the first Tauri build.
- A positive update with a real release and the profile migration on a real profile are covered only by throwaway-profile tests (`tools/test-update.js`, `tools/test-update-bridge.js`, the `migrate_legacy` unit tests).
- The second launch brings the first window back but Windows may refuse to give it the foreground (foreground lock); on a locked session `SendInput` is refused, so physical keyboard delivery is re-checked by hand (TEST_GUIDE).
- Tauri uses the WebView2 runtime of the system (Evergreen); on a PC without it the installer downloads it once.

### How to read the bridge

The bridge is everything that lets an installed Electron 1.2.0 become the Tauri build without losing its data:

- `latest.yml` (published next to `latest.json`) is what 1.2.0 reads; see [UPDATES.md](UPDATES.md#upgrading-from-120-electron).
- The NSIS hooks `src-tauri/nsis/hooks.nsh` replace the Electron installation in place ([Installer](#installer-replacing-an-electron-installation)).
- `migrate_legacy` copies the JSON files at first launch ([User data](#user-data)).
- `tools/build-electron-baseline.js` rebuilds the real 1.2.0 outside the repository ([Electron baseline](#electron-baseline)) for `tools/test-installer.js bridge`, `tools/test-update-bridge.js` and `tools/measure.js`.

Once no 1.2.0 install is expected any more (the maintainer decides, at the first patch release after that), remove `latest.yml` from the releases, the `hooks.nsh` Electron sections, `tools/make-update-feed.js`'s `latest.yml`, the baseline and bridge tools, and shrink the allowance of `check-no-electron.js`.

## User data

On first launch, Guppy copies `bookmarks.json`, `history.json`, `settings.json`, `downloads.json` and `session.json` from the old Electron folder (`%APPDATA%\Guppy`) to the application data folder (`%APPDATA%\org.guppy.browser`). A file already present in the new folder is never overwritten.

File formats are unchanged: old bookmarks (no type, no folders) and old history entries (no title) are normalized when read. `settings.json` gains `discardAfterMinutes` (0 = never, 1440 at most, 30 by default).

Inactive tabs are put to sleep: after `discardAfterMinutes` without being the active tab (never while loading or downloading), the page is closed to free its memory, the tab stays in the bar (dimmed) and reloads the same address when selected.

## What is not migrated

- Cookies and site storage (`localStorage`, `IndexedDB`): they belong to the web engine and cannot be converted, so you have to sign in to sites again.

The `GUPPY_USER_DATA` environment variable replaces the data folder (tests, isolated profiles); no migration happens then. Guppy runs a single instance whatever the data folder: a second launch brings the existing window back (restored if minimized) and exits; only the test builds read `GUPPY_SINGLE_INSTANCE=off` to run several instances side by side. This lock is new compared with 1.2.0, which started a second process.

## WebView2 spikes (decisions)

Five risks of the move to Tauri/WebView2 were tested with `tests/e2e/spikes.spec.js` before the rest of the port. None removes a feature.

1. **Keyboard shortcuts with the focus in a tab.** Shortcuts are caught by `AcceleratorKeyPressed` on each tab's WebView2 controller (`webview2::watch_accelerators`), so they do not depend on a native menu. The test sends the keys with `SendInput`; on a locked Windows session `SendInput` is refused and the test only reports it, so physical delivery has to be re-run on an unlocked desktop (listed in the known limits of the project).
2. **Find bar above the page.** A webview added after a tab's webview is above it, but a tab created later covers it: the find bar is raised (`webview2::raise`, `SetWindowPos` to the top) and focused after each tab creation.
3. **Moving a tab to another window.** `Webview::reparent` keeps the page alive: a JavaScript variable and `performance.timeOrigin` survive the move and the move back.
4. **Downloads.** `DownloadStarting` gives a forced path, progress, cancel, and real pause and resume (the paused download reports `canResume`, a cancelled one does not; the resumed file has the same hash). The pause button stays.
5. **HTTP authentication (ported: `src-tauri/src/auth.rs`, `tests/e2e/auth.spec.js`) and full screen.** `BasicAuthenticationRequested` gives the realm and scheme (Basic and Digest). Its deferral is ignored by WebView2, so credentials are answered synchronously from a per-realm store: an unknown realm cancels the request and raises a prompt, the typed credentials are stored and the page is loaded again; a second challenge on the same URL means they were wrong and the prompt returns. WebErrorStatus 17 (credentials required) is not an error and must not open the error page. After a cancelled prompt the tab stays on the address with an empty page (the 401 body is not shown). The prompt is a modal child window `auth-<n>` (main window disabled while it is open), one at a time: other challenges wait in a queue and a tab that loads another page or closes drops its own. Typed credentials live in memory only (`origin|realm`), never on disk or in logs; "Remember for this session" keeps them until the app quits, otherwise they are forgotten when the tab stops loading. Known limits: WebView2 has no call to clear Chromium's own HTTP auth cache (Electron's `clearAuthCache`), so credentials sent once also stay in WebView2's in-memory session cache; Digest works through the same event (checked against a Digest server); NTLM and Negotiate are handled by WebView2 itself and never reach the prompt. `ContainsFullScreenElementChanged` (`webview2::watch_fullscreen`, `tabs::set_html_fullscreen`) switches the window to full screen and back: while the fullscreen tab is the active one, the `ui` view is hidden and the page covers the whole window, as in Electron; another tab brings the bar back, and the previous window state (windowed or already F11) is restored on exit or when the tab closes.

## Find in page

The engine is the WebView2 find API (`ICoreWebView2Find`, runtime 135 and later, `webview2::find_start`): it highlights every match in the page and reports the active index and the match count, so no DevTools fallback is needed. The bar is a `find-1` child webview (`src/find/find.html`), 360x44 at the top right of the content area, added after the tabs so it is drawn above them and resized with the window (`find::layout`). Ctrl+F opens it (a second Ctrl+F only refocuses it), Escape closes it, clears the highlight and gives the focus back to the page; switching, creating or closing the searched tab closes it too, and so does a reload or a navigation of that tab (`find::navigated`, from `NavigationStarting`; only a change of anchor keeps the search, and `pushState` raises no `NavigationStarting`). Match case restarts the search with the new option, and the choice survives closing the bar while the window lives. The bridge keeps the Electron channel names (`find_search`, `find_next`, `find_match_case`, `find_close`).

## Isolation (commands and capabilities)

- The allowlist is `src-tauri/commands.txt` (one command and one scope per line: `ui`, `page`, `auth` or `e2e`); `src-tauri/build.rs` turns the names into the application manifest, and the files of `src-tauri/capabilities/` grant each scope its commands. Today 76 lines: 27 `ui`, 24 `page`, 2 `auth` and 23 `e2e` (compiled only with `--features e2e`, never in the delivered binary). A command missing from that file does not exist for any webview, and every command also checks its caller (`security::authorize`, window ownership of the tab).
- Only the `main` window webviews `ui` and `find` call every command; tab webviews showing `http://guppy.localhost/*` call only the `page` commands of `src-tauri/commands.txt` (settings, language, bookmarks manager, history, `nav_open_url`); a web page gets an error from every command, plugin commands included.
- Requests to `http://guppy.localhost/` from a web page, an iframe or a script tag are refused by the protocol handler (403).
- Web permission requests go through `PermissionRequested`: the four managed kinds are decided by `permissions.rs` and `prompt.rs`, the others by `security::is_permission_allowed`; the leak checks of the menus, update button, find bar and bookmarks bar are in `tests/e2e/security.spec.js`.

## Web pages and the Tauri globals

Tab webviews delete `window.__TAURI__` (the global API added by `withGlobalTauri`) in every frame whose host is not `guppy.localhost` (`webview2::HIDE_TAURI`, initialization script). `window.__TAURI_INTERNALS__` and `window.ipc` are defined as non-configurable by Tauri and wry and stay visible, so a page can still detect the engine; every command it sends is refused by the capabilities and the command guard (`tests/e2e/security.spec.js` invokes them through `__TAURI_INTERNALS__`). `lock_down`, `watch_fullscreen` and the download watcher retry for 5 s (`webview2::retry`) when `CoreWebView2` is not ready yet, and `lock_down` reports on stderr when it gives up.

## Context menus

Every webview (tabs, `ui`, `find`, the authentication dialog) handles `ContextMenuRequested` (`webview2::watch_context_menu`, `context_menu::watch`): the event is marked handled, so the Edge menu never shows, and Guppy pops up its own native `muda` menu at the click (webview origin plus the event location, so the keyboard menu key works too). Default context menus stay enabled in WebView2 on purpose: with `AreDefaultContextMenusEnabled` off the event is never raised. The entries come from the pure `context_menu::entries` (link, image address, edit commands, back/forward/reload with the tab's states, inspect) and `tab_entries` (close, close others, reopen, duplicate, move to a new window or to another window). Only `http(s)` link and image addresses are offered. Edit commands run through `Input.dispatchKeyEvent` with the `commands` field; address copies write `CF_UNICODETEXT` directly. The tab menu is the `tabs_menu` command of the `ui` webview. In e2e builds nothing pops up: `test_context_menu` returns (and clears) the last requested menu and `test_context_pick` runs an entry.
- Bookmarks import and export (`bookmarks_io.rs`): Netscape HTML read by a tolerant tokenizer (any case, optional `<p>`, entities, only http(s) links, folders deeper than 4 flattened), written with escaped titles and `ADD_DATE` in seconds. The commands `bookmarks_import` and `bookmarks_export` take no argument, run the native dialog (`tauri-plugin-dialog`, no `dialog:*` permission is granted to any webview) and answer `{status: ok | canceled | invalid | error, added, duplicates, skipped}`; they refuse every webview that is not `guppy://bookmarks`. Merge rule: a folder is reused when a sibling has the same title, a URL already in the same folder is a duplicate, one write and one change event. E2E builds read the dialog answer from the JSON file named by `GUPPY_E2E_DIALOG_FILE` (`{open, save}`, null = cancelled).
- Bookmarks bar: the `ui` view is 80 px high, 112 px with the bar (`tabs::chrome_height`); `bookmarksBar` in the settings emits `ui:bookmarksBar` and relays out every view. Folder, item and overflow menus are native (`context_menu.rs`, ids `bm:<action>:<id>`), never HTML.
- Robustness (`security.rs`, `tabs/`, `webview2/`): a `mailto:` or `tel:` link or `window.open` goes to the system through `tauri-plugin-opener` (`open_external`, e2e builds append the URL to the file named by `GUPPY_E2E_EXTERNAL_FILE` instead); `file:`, `ms-*`, `search-ms:`, `javascript:` and unknown schemes never open (a clicked `javascript:` link runs inside the page itself, as in Chromium and Electron). `window.open` is limited to 5 tabs per tab within 5 s (`flood_allows`). `ProcessFailed` (render process exited) sends the tab to `guppy://error?d=crashed` ("The tab crashed." and Retry, the address kept); a browser process failure is not handled.

- Windows (`windows.rs`, `lib.rs`): `Ctrl+N` (and the menu entry) opens `win-N` with its own `ui-N` and `find-N` views and a home tab, offset 32 px from the window it came from and kept inside the work area; only the first window gets the welcome screen or the restored session. Closing a window (`WindowEvent::Destroyed`) drops its tabs, find bar and authentication dialogs and frees its views; the last one closed quits. The session file holds one window: the last one closed, the focused one on `app.exit` (as Electron), and the focused one every 30 s while it changed (`GUPPY_SESSION_MS` shortens it in tests), so a hard kill loses at most 30 s.

## Electron baseline

`node tools/build-electron-baseline.js` rebuilds the published Electron 1.2.0 from the `v1.2.0` tag in a temporary git worktree and keeps `GuppySetup.exe`, `latest.yml`, `win-unpacked/` and `manifest.json` (version, commit, sha256) in `guppy-baseline/1.2.0/` in the tools folder (the `TOOLS` environment variable, `%USERPROFILE%\.guppy-tools` by default), outside the repository. A second run answers "already up to date" without rebuilding. The update-bridge tests and the before/after measurements use this folder, so they keep working once Electron is removed from the repository. The build is unsigned and never touches `%APPDATA%\Guppy`. If the tag cannot be built, the script falls back to a copy of the current `dist/` and marks `manifest.json` with `"fallback": "dist"`. To rebuild from scratch, delete `$TOOLS/guppy-baseline/1.2.0/` and run the script again (several minutes: `npm ci` and `electron-builder` run in `$TOOLS/guppy-baseline/work`, which is removed afterwards). `tools/baseline.js` (`ensureBaseline`) runs it when that folder is missing; `tools/test-installer.js` (Electron and bridge parts) and `tools/test-update-bridge.js` take the Electron 1.2.0 installer from there, never from `dist/`, so they no longer depend on the current Electron packaging.

## Electron leftovers: what is kept and why

Checked with `git grep` over the code, `package.json`, the CI workflows, the documentation, the README and the tests. Nothing was archived or removed, because nothing was proven unused.

- `build/` (`icon.svg`, `icon.png`, `icon.ico`) is the output of `node tools/make-icons.js`; `tests/unit/icons.test.js` compares `build/icon.png` with the generated image. It is the source of the application icon, not a build output of the old base. Kept.
- `tools/build-electron-baseline.js` is required by `tools/baseline.js`, which `tools/measure.js`, `tools/test-installer.js bridge` and `tools/test-update-bridge.js` use. They are still needed while a 1.2.0 installation can upgrade. Kept; the removal condition is stated in [Final state](#final-state-130) (once no 1.2.0 install is expected, remove the baseline and bridge tools together).
- `docs/measurements.json` is written only by `tools/measure.js` and read by `tests/unit/doc-measurements.test.js`; it is left as it is.

`tests/unit/legacy-leftovers.test.js` fails as soon as `build/` or `tools/build-electron-baseline.js` loses its last user, which is the signal to archive or remove it with its section here.

## Installer: replacing an Electron installation

`npm run installer` builds the Tauri NSIS installer (`src-tauri/tauri.conf.json`, `bundle.windows.nsis`: current user, French, WebView2 bootstrapper embedded, product name `Guppy`, main binary `Guppy.exe`) and copies it to `dist-tauri/GuppySetup.exe`; `npm run deliver` also fills `deliverable/`: `GuppySetup.exe`, `Guppy-win-x64.zip` (the production `Guppy.exe`, signed when the signing variables are set, plus a portable `README.txt`; the data stays in `%APPDATA%\org.guppy.browser` like the installed version) and, only when a minisign signature of the installer exists, `latest.json` and `latest.yml`.

The hooks in `src-tauri/nsis/hooks.nsh` bridge the two installers (same app id, `org.guppy.browser`):
- The Electron installer registers its folder in `HKCU\Software\<GUID>\InstallLocation` and its uninstall entry under the same GUID (UUID v5 of the app id). `InstallDirRegKey` makes that folder the default, so the Tauri installer proposes the folder of the existing installation; an explicit `/D=` still wins.
- Before copying files, the installer runs the old `Uninstall Guppy.exe /S /KEEP_APP_DATA` in place and waits for it, deletes it, then deletes both Electron registry keys (also when the uninstaller is missing). The old shortcuts disappear with it and the new installer recreates them, pointing to the same `Guppy.exe`.
- The result is one folder, one "Guppy" entry in Apps (the Tauri one, `HKCU\...\Uninstall\Guppy`, with its `uninstall.exe`) and the Tauri executable. `%APPDATA%\Guppy` is never touched: the first launch of the Tauri build copies its files to `%APPDATA%\org.guppy.browser` (see "User data").

`node tools/test-installer.js bridge` checks it with the real installers: Electron installed in a temporary folder, then Tauri without `/D`: same folder, no Electron file left, a single uninstall entry, shortcuts to the new executable, `%APPDATA%\Guppy` unchanged, the installed binary stays alive, then the uninstall removes everything. Not covered there: the migration itself on a real profile (covered by the unit tests of `migrate_legacy`, because the test must not write into the real user profile).

## Measurements

`node tools/measure.js` measures Electron 1.2.0 (the baseline of `guppy-baseline/1.2.0/` of the tools folder, `win-unpacked`) and the Tauri production binary (`src-tauri/target/release/Guppy.exe`, without the `e2e` feature, installer `dist-tauri/GuppySetup.exe`), then writes `docs/measurements.json` and prints the table. `GUPPY_MEASURE_PASSES=1` runs a single pass for a quick look. It needs the Electron baseline of `$TOOLS/guppy-baseline/1.2.0/` (built on demand).

Protocol: a local server serves 20 distinct pages (40 paragraphs each). Each pass launches the application on a throwaway profile, navigates the first tab and opens 19 more through `window.guppy.tabs`, waits until the 20 tabs are loaded, lets it settle for 5 seconds, then sums the **private working set** (`WorkingSetPrivate`) of the whole process tree: `guppy.exe` and its descendants, plus every `msedgewebview2.exe` whose command line holds the profile folder (Electron: tree of `Guppy.exe`). Three passes, median. Tauri is measured twice: with the default settings (all 20 tabs alive) and after the tabs went to sleep (`GUPPY_DISCARD_MS=3000`: the 19 background tabs are closed, only the active one stays). Electron has no sleep, its second reading is the first one. Application folders are closed and removed between passes and the tool fails if a process is left behind. Weights: the installers, the main executable, and the whole installed folder (Electron: `win-unpacked`; Tauri: the real installer run silently into a temporary folder, then uninstalled).

Result (Windows 11 10.0.26300, 20 tabs, median of 3, `docs/measurements.json`):

| Measure | Electron 1.2.0 | Tauri | Change |
| --- | --- | --- | --- |
| Private memory, 20 tabs loaded | 467.8 MiB | 443.9 MiB | -5 % |
| Private memory, tabs asleep | 467.8 MiB | 201.2 MiB | -57 % |
| Processes, 20 tabs loaded | 25 | 27 | |
| Processes, tabs asleep | 25 | 8 | |
| Installer | 116.1 MiB | 4.2 MiB | -96 % |
| Main executable | 239.2 MiB | 6.6 MiB | -97 % |
| Installed folder | 359.9 MiB | 6.7 MiB | -98 % |

Reading, without flattering:

- Weight is the clear win (installer 28 times smaller), but Tauri does not embed a browser: it uses the WebView2 runtime of the system (Evergreen, shared with Edge and other applications, not counted in the folder or the installer; the installer only carries its bootstrapper). On a PC without WebView2 the runtime is downloaded once.
- With all 20 tabs alive, Tauri is only 5 % under Electron. Per process type (MB, last pass): Electron main 60, renderers 331, GPU 59; Tauri main 69, renderers 97, GPU 266. Every WebView2 tab has its own surface in the shared GPU process, which costs more than Electron's views; Tauri wins on renderers.
- The first measure of the production binary was 657 MiB (35 % **above** Electron): background tabs were only hidden. Hidden tabs now ask WebView2 for the low memory target (`ICoreWebView2_19::SetMemoryUsageTargetLevel`, `webview2::memory_target`, set in `tabs::sync`; normal again when the tab is shown): renderers went from 297 to 95 MiB.
- The big gain is the sleep of idle tabs (default: after 30 minutes): 201 MiB, 57 % under Electron, 8 processes instead of 25. The WebView2 browser and GPU processes stay, shared with the system's runtime if Edge or another WebView2 application is running; their private memory is counted here because they belong to Guppy's profile.
- Single-machine measure, one page set (same origin, text only): heavier pages move both numbers, and the margin of the loaded reading (-5 %) is inside the variation between machines. Do not quote it as a promise.
