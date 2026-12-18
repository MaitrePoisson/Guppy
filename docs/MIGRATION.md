# Migrating from Electron to Tauri

## Parity status (end of stage 1)

Ported and covered by `tests/tauri/` and `cargo test`: tabs (create, close, activate, reorder, reopen, states and favicons), navigation (omnibox, back, forward, reload, zoom, load-error page), history (live list, filter, delete, clear), bookmarks (star, manager, folders), settings (engine, home page, language, restoration, updates, sleep delay), the `guppy://` pages (home, history, bookmarks, settings, error, welcome), first-launch language choice, tab restoration, sleeping inactive tabs, command isolation, and the full user journey (`tests/tauri/full-journey.spec.js`: three local sites, bookmark, history, settings, French, sleep, relaunch and restore).

Not ported yet (later stages): several windows and moving tabs between them, automatic updates, installer and signing, web permission prompts. The Electron build remains the shipped one until these are done.

## User data

On first launch, Guppy copies `bookmarks.json`, `history.json`, `settings.json`, `downloads.json` and `session.json` from the old Electron folder (`%APPDATA%\Guppy`) to the application data folder (`%APPDATA%\org.guppy.browser`). A file already present in the new folder is never overwritten.

File formats are unchanged: old bookmarks (no type, no folders) and old history entries (no title) are normalized when read. `settings.json` gains `discardAfterMinutes` (0 = never, 1440 at most, 30 by default).

Inactive tabs are put to sleep: after `discardAfterMinutes` without being the active tab (never while loading or downloading), the page is closed to free its memory, the tab stays in the bar (dimmed) and reloads the same address when selected. On five loaded tabs this took the WebView2 process family from 12 to 7 processes and from about 830 MB to 430 MB of working set.

## What is not migrated

- Cookies and site storage (`localStorage`, `IndexedDB`): they belong to the web engine and cannot be converted, so you have to sign in to sites again.

The `GUPPY_USER_DATA` environment variable replaces the data folder (tests, isolated profiles); no migration happens then.

## WebView2 spikes (decisions)

Five risks of the move to Tauri/WebView2 were tested with `tests/tauri/spikes.spec.js` before the rest of the port. None removes a feature.

1. **Keyboard shortcuts with the focus in a tab.** Shortcuts are caught by `AcceleratorKeyPressed` on each tab's WebView2 controller (`webview2::watch_accelerators`), so they do not depend on a native menu. The test sends the keys with `SendInput`; on a locked Windows session `SendInput` is refused and the test only reports it, so physical delivery has to be re-run on an unlocked desktop (listed in the known limits of the project).
2. **Find bar above the page.** A webview added after a tab's webview is above it, but a tab created later covers it: the find bar is raised (`webview2::raise`, `SetWindowPos` to the top) and focused after each tab creation.
3. **Moving a tab to another window.** `Webview::reparent` keeps the page alive: a JavaScript variable and `performance.timeOrigin` survive the move and the move back.
4. **Downloads.** `DownloadStarting` gives a forced path, progress, cancel, and real pause and resume (the paused download reports `canResume`, a cancelled one does not; the resumed file has the same hash). The pause button stays.
5. **HTTP authentication (ported: `src-tauri/src/auth.rs`, `tests/tauri/auth.spec.js`) and full screen.** `BasicAuthenticationRequested` gives the realm and scheme (Basic and Digest). Its deferral is ignored by WebView2, so credentials are answered synchronously from a per-realm store: an unknown realm cancels the request and raises a prompt, the typed credentials are stored and the page is loaded again; a second challenge on the same URL means they were wrong and the prompt returns. WebErrorStatus 17 (credentials required) is not an error and must not open the error page. After a cancelled prompt the tab stays on the address with an empty page (the 401 body is not shown). The prompt is a modal child window `auth-<n>` (main window disabled while it is open), one at a time: other challenges wait in a queue and a tab that loads another page or closes drops its own. Typed credentials live in memory only (`origin|realm`), never on disk or in logs; "Remember for this session" keeps them until the app quits, otherwise they are forgotten when the tab stops loading. Known limits: WebView2 has no call to clear Chromium's own HTTP auth cache (Electron's `clearAuthCache`), so credentials sent once also stay in WebView2's in-memory session cache; Digest works through the same event (checked against a Digest server); NTLM and Negotiate are handled by WebView2 itself and never reach the prompt. `ContainsFullScreenElementChanged` switches the window to full screen and back.

## Find in page

The engine is the WebView2 find API (`ICoreWebView2Find`, runtime 135 and later, `webview2::find_start`): it highlights every match in the page and reports the active index and the match count, so no DevTools fallback is needed. The bar is a `find-1` child webview (`src/find/find.html`), 360x44 at the top right of the content area, added after the tabs so it is drawn above them and resized with the window (`find::layout`). Ctrl+F opens it (a second Ctrl+F only refocuses it), Escape closes it, clears the highlight and gives the focus back to the page; switching, creating or closing the searched tab closes it too, and so does a reload or a navigation of that tab (`find::navigated`, from `NavigationStarting`; only a change of anchor keeps the search, and `pushState` raises no `NavigationStarting`). Match case restarts the search with the new option, and the choice survives closing the bar while the window lives. The bridge keeps the Electron channel names (`find_search`, `find_next`, `find_match_case`, `find_close`).

## Isolation (commands and capabilities)

- Only the `main` window webviews `ui` and `find` call every command; tab webviews showing `http://guppy.localhost/*` call only the `page` commands of `src-tauri/commands.txt` (settings, language, bookmarks manager, history, `nav_open_url`); a web page gets an error from every command, plugin commands included.
- Requests to `http://guppy.localhost/` from a web page, an iframe or a script tag are refused by the protocol handler (403).
- Web permission prompts are denied by `PermissionRequested` (`security::is_permission_allowed`); the menus, update button, find bar and bookmarks bar leak checks come back with their own stage 2 milestones.

## Context menus

Every webview (tabs, `ui`, `find`, the authentication dialog) handles `ContextMenuRequested` (`webview2::watch_context_menu`, `context_menu::watch`): the event is marked handled, so the Edge menu never shows, and Guppy pops up its own native `muda` menu at the click (webview origin plus the event location, so the keyboard menu key works too). Default context menus stay enabled in WebView2 on purpose: with `AreDefaultContextMenusEnabled` off the event is never raised. The entries come from the pure `context_menu::entries` (link, image address, edit commands, back/forward/reload with the tab's states, inspect) and `tab_entries` (close, close others, reopen, duplicate, move to a new window disabled until stage 3). Only `http(s)` link and image addresses are offered. Edit commands run through `Input.dispatchKeyEvent` with the `commands` field; address copies write `CF_UNICODETEXT` directly. The tab menu is the `tabs_menu` command of the `ui` webview. In e2e builds nothing pops up: `test_context_menu` returns (and clears) the last requested menu and `test_context_pick` runs an entry.
- Bookmarks import and export (`bookmarks_io.rs`): Netscape HTML read by a tolerant tokenizer (any case, optional `<p>`, entities, only http(s) links, folders deeper than 4 flattened), written with escaped titles and `ADD_DATE` in seconds. The commands `bookmarks_import` and `bookmarks_export` take no argument, run the native dialog (`tauri-plugin-dialog`, no `dialog:*` permission is granted to any webview) and answer `{status: ok | canceled | invalid | error, added, duplicates, skipped}`; they refuse every webview that is not `guppy://bookmarks`. Merge rule: a folder is reused when a sibling has the same title, a URL already in the same folder is a duplicate, one write and one change event. E2E builds read the dialog answer from the JSON file named by `GUPPY_E2E_DIALOG_FILE` (`{open, save}`, null = cancelled).
- Bookmarks bar: the `ui` view is 80 px high, 112 px with the bar (`tabs::chrome_height`); `bookmarksBar` in the settings emits `ui:bookmarksBar` and relays out every view. Folder, item and overflow menus are native (`context_menu.rs`, ids `bm:<action>:<id>`), never HTML.
- Robustness (`security.rs`, `tabs.rs`, `webview2.rs`): a `mailto:` or `tel:` link or `window.open` goes to the system through `tauri-plugin-opener` (`open_external`, e2e builds append the URL to the file named by `GUPPY_E2E_EXTERNAL_FILE` instead); `file:`, `ms-*`, `search-ms:`, `javascript:` and unknown schemes never open (a clicked `javascript:` link runs inside the page itself, as in Chromium and Electron). `window.open` is limited to 5 tabs per tab within 5 s (`flood_allows`). `ProcessFailed` (render process exited) sends the tab to `guppy://error?d=crashed` ("The tab crashed." and Retry, the address kept); a browser process failure is not handled.
