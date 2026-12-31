# Changelog

All notable changes to Guppy are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Page QR code: show the current address as a code to scan with your phone, from the menu or the command palette.
- An "About Guppy" page (guppy://about), in the menu and the command palette: version and creator, every keyboard shortcut, a short guide and the release notes.
- Selected text can be searched from the right-click menu: "Search with" your search engine opens the results in a new tab.
- A video can float in its own window, above everything else: button in the address bar when the tab plays sound, "Floating video" in the tab menu, or Alt+P.

## [1.23.0] - 2026-12-31

### Added

- Tabs can be pinned from their right-click menu: they shrink to their icon on the left, ignore Ctrl+W, middle click and "Close other tabs", and come back after a restart.

## [1.22.1] - 2026-12-30

### Fixed

- A command palette, find bar, clipboard panel or address suggestions dismissed while still opening no longer stay stuck on screen.

## [1.22.0] - 2026-12-30

### Changed

- History is kept in memory: opening a page and typing in the address bar do much less work.
- Restored tabs load when you open them: only the tab on screen loads at startup.
- Bookmarks and settings are kept in memory, so the tab bar no longer reads them from disk for every tab.
- A memory limit (2 GB by default) puts the oldest tabs to sleep, and a site can be kept awake from the tab menu.

### Fixed

- A page opened right after a download is no longer replaced by an error page.

## [1.21.0] - 2026-12-30

### Added

- Bookmarks bar: drag an entry to reorder it, or drop it on a folder to file it.
- Tabs: drag one out of the bar and the new window follows the mouse; drop it on the tab bar of another window to move it there.
- Home page: an edit button to choose, add, rename, remove and reorder the eight shortcuts without touching the bookmarks.
- Themes: a background image and a main color for the window and the guppy:// pages, four built-in themes, your own, and `.guppytheme` files to share them.
- Import from Chrome or Edge in one click (the bookmarks of the chosen profile and the history of this computer), from the settings and the first-launch setup.
- Bookmarks: site logos in the bar, on the bookmarks page and on the home page, imported from Chrome and Edge and picked up while browsing.
- Tabs: a speaker shows which tab plays sound; click it, or use the tab menu, to mute it.

### Changed

- Bookmarks bar: folders open in a Guppy menu with the site logos, and a right click on an entry offers to open it in a new tab, rename it in place or delete it.
- Home page: a clock, the search, a row of eight sites, and the blocker, memory and notes behind buttons at the bottom, with a shortcut to the themes.
- The bookmarks bar shows by itself as soon as there is a bookmark, unless you hid it.
- Bookmarks page: folders on the side and a compact list, with the actions on the row you point at.

### Fixed

- Windows: dragging tabs and bookmarks with the mouse works.
- First launch: importing a bookmarks file is no longer refused as an invalid file.
- Zoom: Ctrl + wheel could do nothing on a page that had just opened.
- Themes: a change made while a page was opening could be missed by that page.

## [1.20.0] - 2026-12-28

### Added

- Settings: the selection flows like water from one choice to the next.
- Search engines: each one shows its logo in the settings and in the first-launch setup.
- Default browser: Guppy registers with Windows, opens the links it receives, and the settings lead to the Windows choice.
- Settings: clear the browsing history, cookies and site data, or cache over a chosen time range.
- Address bar: suggestions from the bookmarks and the history while typing (bookmarks only in a private window); arrows to choose, Escape to close.

### Fixed

- Settings: choosing a category in the header no longer leaves the previous one selected.

## [1.19.0] - 2026-12-28

### Changed
- Settings: a new layout in tiles, with the categories on top; Bing, Brave, Qwant, Ecosia and Startpage join DuckDuckGo and Google as search engines.
- Menu: no empty space under the last entry, and slightly rounded corners, with no background showing around them.
- Identity: a new logo (a white fish on a coral gradient) for the pages and the application icon, and the *Guppy* wordmark in Sora.
- Appearance: the scale pattern behind the tab bar, the internal pages and the small windows is gone; it looked like grain.
- Updates: Guppy reads the latest GitHub release and downloads the installer only when you ask for it; the file is checked by its SHA-256 instead of a signature.
- Releases: the release text is now in English then French (the `CHANGELOG.md` and `CHANGELOG.fr.md` sections of the version), with the SHA-256 of every attached file at the very bottom, one `name  hash` line each. `npm run release:bump` bumps both changelogs and `npm run release:publish` refuses a version without French notes.

### Added

- First launch: four steps (language, search engine, look and privacy, bookmarks) with a way to skip, and *Run the setup again* in the settings.
- Settings: *Past updates* lists the published releases with their notes, in the language of the browser when the release has it.

### Fixed

- Uninstall: deleting the application data also removes the profile left by the former version, so a new installation no longer reopens old tabs.

## [1.18.0] - 2026-12-28

### Changed
- Settings page: redesigned. Four categories (General, Privacy, Personalize, System) with a navigation column (a scrolling row on narrow windows), a label and short help on the left and the control on the right of each setting, switches for on/off options, segmented choices for the search engine and the theme, and *Clear all* permissions in a separate box that needs a second click (*Confirm*). No setting was added, removed or renamed, and saved values are shown as before.
- Tests: `settings-design.spec.js` checks that every stored setting has a labelled control, that saved values are shown unchanged, and that the page has no horizontal overflow and a text contrast of at least 4.5:1 in light and dark, at 1280 and 480 px, in English and French.

## [1.17.1] - 2026-12-27

### Changed
- Releases: the release workflow runs the unit tests first and publishes nothing if one fails; a test pins the names of the published files.

## [1.17.0] - 2026-12-27

### Added
- Home dashboard: three cards on the home page. *Blocker* shows the trackers blocked this session and in total (kept in `blockstats.json`) with an estimated bandwidth saved; *Memory* shows the private memory of every tab, heaviest first, and a *Sleep all tabs* button; *Notes* is a pad saved by itself (`notes.json`, 20,000 characters at most). The page refreshes every 3 seconds, makes no network request, and is translated in English and French.
- Commands for internal pages only: `dashboard_blocker`, `dashboard_memory` (per-tab memory read from WebView2's process list), `dashboard_sleep_all`, `notes_get` and `notes_set`; a web page is refused. The method and its limits are in `docs/DASHBOARD.md`.
- End-to-end tests of the three cards (`tests/e2e/dashboard.spec.js`): live counter, total and note kept after a restart, sleep from the page, no outside request.
- Harpon, a local web clipper: right-click a page or a selection, **Harpon**, to copy it as clean Markdown or pin it in a floating panel above the tabs (`Ctrl+Shift+H`, the ⋮ menu or the palette). The text goes through the reader view's `extract.js` (one additive hook for selections), is converted by a dependency-free Rust module (tables, code fences, lists, links, entities), confirmed by a toast, and capped at 4 MB read, 1 MB written and 400 KB per pinned item. The panel moves, resizes (mouse or keyboard), collapses, copies and unpins; 50 items are kept in `clips.json`, in memory only for private windows. Nothing is sent anywhere and no clip text is logged. Details and limits in `docs/HARPON.md`.
- Commands of the panel (`clip_list`, `clip_copy`, `clip_remove`, `clip_panel_*`), refused to web pages, and end-to-end tests (`harpon`, `harpon-panel`, `clip-panel-move`, `clip-persist`, `private-disk`).
- Updates: a test that versions are compared as numbers (`1.100.0` is offered to `1.16.0`, `1.9.0` is not), and a table in `docs/UPDATES.md` that sets the update system against the single-file self-update model.
- Guppy Inspector: `F12` (also the ⋮ menu and the palette) opens a compact panel under the page, or to its right, that never covers it. *Network* lists the last 500 requests with their size, time and the ad blocker's verdict; *Console* keeps the last 500 messages and evaluates JavaScript in the page; *Budget* totals weight, requests, trackers blocked and third-party domains since the last navigation, with an approximate tab memory. The dock and sizes are kept in `devtools.json`; `Ctrl+Shift+I` still opens the native tools, also from the panel's **Full DevTools** button. See `docs/DEVTOOLS.md`.
- Ad blocker: **Block domain** / **Allow** on a request of the Inspector adds a rule of your own (up to 200 domains per list, kept in `domain-rules.json`, in memory only in a private window); the row's detail shows the rule or list line behind a verdict. The commands of the panel (`devtools_*`) are refused to web pages.
- End-to-end tests of the Inspector (`devtools`, `devtools-ui`, `devtools-adblock`, `devtools-robustness`): geometry of both docks, real data in each tab, rules and reloads, floods of 2,000 requests and messages, tabs and windows closing under traffic.

### Changed
- Installer: the Windows setup wizard offers English and French and follows the language of Windows (English when it is neither); the file is published as `Guppy-Setup-1.17.0.exe`.

### Fixed
- Inspector: the header no longer overlaps at the right dock; a blocked request has no invented 403 status and is not listed under *Errors*; cached answers show *(cache)*; objects, arrays and maps are previewed in the Console and `%s %d %i %f %o %O %c` are applied; evaluated lines are echoed; a burst of `F12` can no longer leave a hidden panel; an empty Network log tells to reload the page.
- Ad blocker: the most specific rule of yours wins (*Block* `b.a.com` under *Allow* `a.com`); a rule set in a private window stays in that window and is forgotten when it closes.

## [1.16.0] - 2026-12-25

### Changed
- Menu and window: the menu follows the private window's colours, shrinks its rows in a short window, and no longer stays on screen after two quick clicks on its button; the cross also works at the very corner of the window; an address like `guppy://home?x=1` leaves the address bar empty too.
- Menu: the ⋮ button now opens an overlay of the app's own (a `menu-N` view, drawn like the command palette) instead of the native menu: it sits under the button on its right edge and never leaves the window; a second click, `Esc` (focus returns to the button), a click elsewhere or in the page, a tab change, a resize or closing the window close it; it is alone with the palette and the find bar; each entry runs the same action as before. Each entry has an icon of the same size and stroke, shortcuts sit greyed on the right, the Zoom row has its three buttons, and the keyboard works as in a system menu: Up/Down, Home/End, Tab (trapped), letters, Enter or Space, Left/Right inside the Zoom row.
- Window: with the title bar gone, the borderless window still resizes by every edge and corner: the system's invisible frame (about 6 px outside the visible edge, plus 1 px inside) handles the sides, and thin strips at the top, top corners and sides of the tab bar handle the top edge; maximized or in full screen the strips disappear and the window fits the work area (taskbar visible), Win+arrows snapping keeps working, and the 600 × 400 minimum is kept.
- Window: the native title bar is gone; the tab bar reaches the top of the window and holds minimize, maximize/restore and close buttons at its right edge (the cross turns red on hover, all labelled in English and French), and its empty zone (at least 48 px, after `+` and the Private label) moves the window and maximizes or restores it on a double click.
- CI: `.github/workflows/ci.yml` runs the unit tests and the five repository checks (`check-no-comments`, `check-headers`, `check-theme`, `check-english`, `check-commits`) on every push and pull request, with read-only permissions, cached dependencies and cancellation of superseded runs; `tests/unit/ci-workflow.test.js` guards it. `release.yml` is unchanged.
- Documentation: `docs/MIGRATION.md` explains why `build/` and `tools/build-electron-baseline.js` are kept, and a unit test warns when either loses its last user.
- Appearance: the light theme is now the default, whatever the system setting (a profile that never chose a theme moves to light once); the dark theme stays a choice in the settings and the palette. Native fields, scroll bars and lists follow the theme.
- Appearance: a new original identity, "Lagon": teal and coral palette, Fraunces and Figtree fonts embedded, a 16-icon sprite, a scale pattern, sticker buttons and fin-shaped cards, the same look on the window, the nine `guppy://` pages and the small windows. Texts, identifiers and behaviour are unchanged.
- Appearance: the home and error pages show an original guppy illustration.
- Appearance: discreet entrance animations (cards, new tab, button press), all cut off under reduced motion; the contrast of disabled controls, sleeping tabs and the high-contrast (forced colors) mode were reviewed.
- Code: `tabs.rs` and `webview2.rs` are split into the `tabs/` (12 files) and `webview2/` (16 files) modules, one responsibility per file, none over 20 KB, with the public paths kept by re-exports; no change of behavior (same 499 unit tests, same end-to-end specs). `tests/unit/module-size.test.js` keeps the files small.

### Added
- Window: `window.guppy.frame` (`minimize`, `toggleMaximize`, `close`, `startDrag`, `state`, `onState`) lets a window's own interface drive its window; each command acts on the calling window only, `close` takes the usual close path and a web page is refused.
- Docs: the "after" captures of the Lagon redesign (`docs/screenshots/after/`) and two before/after boards in the README; 88.5 % (light) and 99.5 % (dark) of the pixels of each contact sheet differ from the 1.15.2 sheets (`python tools/make-sheet.py compare`).
- Tests: the contrast and overflow audit now covers both themes and also the welcome page, the reading view and the command palette.

### Fixed
- Interface: the address field has a visible border in the dark theme (its fill alone did not stand out from the toolbar).

## [1.15.3] - 2026-12-24

### Added
- Docs: screenshots of version 1.15.2 (the interface, the nine internal pages and the small windows, light and dark) in `docs/screenshots/before/`, taken by the new `theme-captures` spec, with `tools/make-sheet.py` to shrink them and build contact sheets.

## [1.15.2] - 2026-12-24

### Fixed
- Updates: a scheduled check no longer erases the "Update failed" banner before its minute is over (it waits for the error to leave, then runs); the same race could lose the return to "Restart to update" after a failed install.
- Settings: *Check now* is also unavailable while an update is available or ready (a click did nothing); it keeps keyboard focus while busy; the failure line reads "Update failed: cause"; the status line is not announced at every percent of a download.

## [1.15.1] - 2026-12-24

### Changed
- Docs: `docs/UPDATES.md` now has a reference for the update states, error kinds, delays, retry rules, the manual check, what a rollback can and cannot do on Windows, what is not protected and why the update is built this way; the README, the contributing guide and the test guide point to the `updater/` folder and list the manual update checks.

## [1.15.0] - 2026-12-24

### Added
- Settings: *Updates* now has a **Check now** button and a status line (checking, up to date with the time of the last check, update available, download progress, restart to update, installing, or the plain-words cause of a failure), in English and French. The button is disabled while a check, download or installation runs, and when updates are turned off (the line then reads "Updates are turned off").

## [1.14.2] - 2026-12-24

### Changed
- Updates: the `guppy://settings` page can now read the update state (`update_get`), start a check (`update_check`) and follow `update:state`; installing stays reserved to the toolbar. The state carries `checkedAt`, the wall-clock time (milliseconds since 1970) of the last successful check, absent until the first one.

## [1.14.1] - 2026-12-24

### Changed
- Updates: a failed update now explains the cause in plain words, in English and French (no connection, server too slow or in trouble, download interrupted, signature not verified, install failed), in the button tooltip and the screen-reader announcement; the raw detail follows on a second line.

## [1.14.0] - 2026-12-24

### Changed
- Updates: clicking *Restart to update* now shows *Installing…* (button disabled, announced to screen readers), a second click is ignored, and a failed install keeps the downloaded package and returns to *Restart to update* after the error so it can be tried again.

## [1.13.10] - 2026-12-24

### Changed
- Updates: a new end-to-end spec runs the real updater against a local server that fails on purpose (404 or 500 feed, closed port, silent server, installer in 500, cut body, wrong signature, same or lower version); `tools/update-server.js` gained `status`, `packageStatus`, `hang`, `truncate` and `badSignature`.

## [1.13.9] - 2026-12-24

### Fixed
- Updates: a check is limited to 20 seconds and a download to 15 minutes, and a run stuck beyond its delay ends as a timeout instead of blocking every later check; being offline at the scheduled check no longer shows "Update failed" and is retried 15 minutes later, 3 times at most.

## [1.13.8] - 2026-12-24

### Fixed
- Updates: turning the automatic updates off during a check or a download now cancels it and drops the package instead of showing "ready" later; late results of an abandoned run are ignored; turning them back on checks again at once.

## [1.13.7] - 2026-12-24

### Changed
- Updates: the feed has a single way to answer (`start_check`, the result always comes back through `finish_check`); the settings are one `Config` built once from the environment; test-only variants and accessors are out of the production code.

## [1.13.6] - 2026-12-24

### Changed
- Updates: failures are typed (`offline`, `timeout`, `server`, `signature`, `interrupted`, `install`, `other`) from the update plugin's error variants instead of its message text; the update state carries a `kind`. A feed answering 500 stays "up to date", as in the plugin.

## [1.13.5] - 2026-12-24

### Fixed
- Tests: the translation key check reads the Rust sources of sub-folders such as `updater/`.

## [1.13.4] - 2026-12-24

### Changed
- Updates: the update code is split into modules (settings, errors, state machine, application link) with the same behaviour and a size test; the address checks are rewritten on top of the `url` crate and refuse tabs, line breaks and backslashes explicitly.

## [1.13.3] - 2026-12-24

### Fixed
- Reader view: the real article title is kept when the page heading sits outside the text block, right-to-left pages are laid out right to left, and an address that does not name a web page no longer traps the tab (Exit goes to the home page).

### Changed
- Reader view: the toolbar button tooltip shows `Ctrl+Alt+R`, the reading bar stays visible while scrolling, the size and contrast controls are hidden on the empty and missing views, minor headings are told apart, images never exceed 90% of the window height, and the exit label reads "Exit reader view".

## [1.13.2] - 2026-12-24

### Added
- Reader view guide: `docs/READER.md` describes the gestures, the reading size and contrast settings, the behaviour on each kind of page and the limits (heuristic extraction, no reading aloud, no automatic mode, pages without an article, images loaded from their own sites, content kept in memory only); the README, the manual test list and the contributor layout now mention it.

## [1.13.1] - 2026-12-24

### Changed
- Reader view accessibility: the keyboard reaches Exit reader, `A-`, `A+` and the chosen contrast before the article links (arrow keys move inside the contrast group), the article takes the focus when the view opens without scrolling the toolbar away, wide tables no longer squeeze their cells into columns of letters, and in forced-colors mode the chosen contrast stays visible. On a 360 px window the toolbar now tightens its spacing so the Reader view button no longer pushes it past the window edge.

## [1.13.0] - 2026-12-24

### Added
- Reader view button: a toolbar button after the star opens and leaves the reading view (`aria-pressed` while reading, label and tooltip "Reader view" / "Exit reader view" in English and French); it is disabled on the home page, internal pages and error pages, and a page that is loading or does not answer shows a short "Reader view unavailable on this page" status that goes away by itself. Tabs now report `error` next to `reader`.

## [1.12.0] - 2026-12-24

### Added
- Reading size and contrast: `A-` / `A+` change the text from 14 to 28 px by steps of two, a Normal / High contrast choice applies the high-contrast reading tokens, both announce their result, apply live to every open reading view and are kept after a restart (`readerFontSize` and `readerContrast` in `settings.json`; other values are refused).
- Reading view entries: `Ctrl+Alt+R`, the **Reader View** entry of the ⋮ menu and the **Reader view** action of the command palette (found by "reader view", "reading mode", "mode lecture") open the reading view of the active tab and leave it again; the home page, error pages and a page that does not answer are left alone, and in a split view only the active pane is concerned. The palette now has five actions.

## [1.11.0] - 2026-12-24

### Added
- Reading view colors and layout: the `--gp-reader-*` tokens (dark, light and a high-contrast set in both themes, 7:1 for text), a single 60-character column with underlined links, scrolling code and tables, and images that never exceed the column. `check-theme` now checks the reading pairs in all four sets.

## [1.10.6] - 2026-12-24

### Added
- Reader view page: the article is rebuilt through a white list (no script, style, frame, `srcset`, `data-*` or event handler survives), links open with `rel="noopener noreferrer"`, images load without a referrer, an `Exit reader` button and `Escape` leave the view, and an empty or lost reading view says so with a `Back to the page` button.

### Fixed
- The ad filter now applies to the images of the reader view, judged against the address of the original page.

## [1.10.5] - 2026-12-24

### Added
- Reader mode plumbing: `guppy.reader.toggle` switches the active tab to its reader view and back, the reader page fetches the article through `reader_get` and leaves through `reader_exit`; both commands are refused for any other page, and a page that is asleep, loading or silent reports `unavailable` without navigating (no visible button yet).

## [1.10.4] - 2026-12-24

### Added
- Reader mode groundwork: an in-memory article store per tab, `guppy://reader` addresses that show the original address and the article title, and a reader page that may load remote images (no visible button yet).

## [1.10.3] - 2026-12-24

### Fixed
- The commit convention check ignores the over-long subject of the 1.10.2 fix commit (history is not rewritten).

## [1.10.2] - 2026-12-24

### Added
- Reader mode groundwork: the page script that extracts the main content of a page (`src/reader/extract.js`) and its end-to-end spec on ten test pages (`tests/e2e/reader-extract.spec.js`). Nothing is visible yet: the reader view itself comes in the next releases.

### Fixed
- The bookmarks import / export spec now waits for the internal page API before calling it (it failed at random in the full run).

## [1.10.1] - 2026-12-23

### Fixed
- Split view: with the find bar open on a pane, clicking the other pane now activates it at once (closing the find bar no longer gives the focus back to the searched pane); releasing the divider in a window too narrow for two panes keeps the ratio for the widening; the 3 px strip is redrawn from the current state at each resize; the idle segment of the strip is 1 px high so the active pane is not told by color alone; the divider line at rest meets the 3:1 contrast in both themes (checked by `check-theme`); a screen reader announces which pane becomes active (English and French).
- Added an independent end-to-end review spec of the split view (`tests/e2e/split-review.spec.js`: two real pages, fast drags, resizes, 20 open / close round trips without an orphan webview).

## [1.10.0] - 2026-12-23

### Added
- Split view documentation (`docs/SPLIT.md`: gestures, behaviour, limits), README and manual test list, and end-to-end captures of the view in the dark and light themes, while dragging and in a narrow window (French included).

### Fixed
- Split view: the 3 px strip no longer stays drawn when the window becomes too narrow to show both panes (the interface now learns of the change at each resize).

## [1.9.1] - 2026-12-23

### Fixed
- Split view edge cases: closing, moving or detaching one of the two tabs ends the view and keeps the other one shown; a page going fullscreen from a pane covers the window with that pane alone and gives the view back on exit; a window narrower than 406 px shows the active pane only and the view returns with the same ratio; the two tabs of the view are never put to sleep; the find bar and the palette now sit on the whole page area, below the 3 px strip of the view; a private window, closing a window with a view open and the saved session are covered by tests (nothing of the view is written).

## [1.9.0] - 2026-12-23

### Added
- Split view interface: the two tabs of the view are marked in the tab bar (`.in-split`, underlined; the active pane's tab also keeps the accent line), and a 3 px strip under the toolbar shows two segments with the width of each pane, in the accent color for the active pane, following the divider while it is dragged. The strip exists only while the view is shown (the interface is 3 px taller then, nothing changes outside the view). The tab context menu offers **Open in split view** (the clicked tab goes to the second pane, or replaces the active pane when the view is already open) and **Close split view** (French texts included). Clicking a third tab replaces the content of the active pane only.

## [1.8.0] - 2026-12-23

### Added
- Split view divider (`src/split/`, `src-tauri/src/split.rs`): a 6 px bar between the two panes, highlighted on hover and while dragged, with the `col-resize` cursor. Dragging it resizes both pages as you move (at most one layout pass per frame, each pane keeps 200 px at least, also when the pointer leaves the bar), a double-click puts it back at 50 / 50 and resizing the window keeps the ratio.

## [1.7.0] - 2026-12-23

### Added
- Split view: `Ctrl+Shift+S` (or **Split View** in the ⋮ menu) shows the active tab on the left and the next tab (or a new one) on the right, side by side in the same window, 50 / 50 with a 6 px gap. Clicking a page makes its pane the active one (the address bar follows, each pane keeps its own history, scrolling and typing); the same shortcut closes the view without closing any tab. Tabs of the view are marked `inSplit` and the view is described by the `split_state` command. The draggable separator and the tab bar marks follow in the next releases.

## [1.6.1] - 2026-12-23

### Changed
- Split view groundwork (`src-tauri/src/split.rs`, `TabList.split`): pure model of two tabs shown side by side (geometry with a 6 px bar and a 200 px minimum per pane, active pane rules) and its state in the tab list. Closing, detaching or adopting one of the two tabs ends the view, the tabs of a view are never put to sleep and the saved session ignores it. Nothing is visible yet: the view opens in the next release.

## [1.6.0] - 2026-12-23

### Added
- Command palette (`src-tauri/src/palette.rs`, `src/palette/`): `Ctrl+K` opens a card over the page that searches the tabs of the window, the bookmarks and the history (case and accent insensitive, 6 results per group) and offers four actions: new private window, put background tabs to sleep, switch theme and clear the cache (with a confirmation). `Ctrl+K` is now taken from web pages. Details and limits in `docs/PALETTE.md`.
- Light theme: new `theme` setting (`dark` by default, `light`) in the settings page and from the palette, applied at once to every window and page; contrast checked for both themes by `tools/check-theme.js`.
- Release publishing (`tools/publish-release.js`, `npm run release:publish`): creates the tag if needed and the GitHub release with the notes of this file, the installers and their SHA-256 sums; `--dry-run` only shows the commands.
- `.github/workflows/release.yml`: pushing a `vX.Y.Z` tag (or running the workflow by hand) creates the release with the notes of this file and checks that the tag matches the version. The procedure is in `docs/UPDATES.md`.
- Rule *A release at every milestone* in `CONTRIBUTING.md` (condition, version numbers, steps, what to do when it fails) and `tools/bump-version.js` (`npm run release:bump -- X.Y.Z`): sets the version in `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `src-tauri/Cargo.lock` and the README badge, and moves the Unreleased notes under the new version; it refuses an older version or empty notes.

## [1.5.0] - 2026-12-23

Version 1.4.0 was never published: this release includes everything listed under 1.4.0 below.

### Added
- Private browsing (`src-tauri/src/private.rs`, `windows.rs`): `Ctrl+Shift+N` (or *New Private Window*) opens a window with its own WebView2 profile, erased when it closes. History, cookies, site storage and cache, the downloads list, HTTP sign-in logins, zoom levels and site permissions decided there are never written to disk; the saved session never holds a private tab. Downloaded files and bookmarks are kept on purpose. A private tab never moves to a normal window or back, and `Ctrl+N` from a private window opens another private one.
- A private window is marked by a *Private* label, a tinted tab bar (`--gp-private-*` tokens) and a title ending with "— Private browsing"; its first tab is `guppy://private`, which says what is and is not saved. Profiles left by a crash are swept at the next start, including their entry in the browser state file.
- Checks: the end-to-end `private`, `private-disk` and `private-review` specs (disk scans for traces, crash and restart, bookmarks, tabs, French) and Rust tests for the stores, the sweep and the window kinds. Limits and details in `docs/PRIVATE.md`.

## [1.4.0] - 2026-12-23

### Added
- Zoom per site (`src-tauri/src/zoom.rs`): each host keeps its own zoom level (30 to 500 %, 10 % steps, 100 % by default), set with `Ctrl+=`, `Ctrl+-`, `Ctrl+0` or `Ctrl` + mouse wheel (same steps and limits, plain wheel still scrolls). The level is stored in `zoom.json`, written in the background, and applied to every tab, popup and window of the host at once and on the next visit, after a restart too. `Ctrl+0` (numeric keypad included) removes the entry. A missing or damaged file means 100 %.
- Checks: 387 Rust tests (steps, bounds, host keys, corrupt file, write retry, flush) and the end-to-end `zoom` and `zoom-review` specs (16 tests: restart, two hosts, popups, frames, `guppy://` pages, corrupt file, bursts, AZERTY keys).
- Site permissions (`src-tauri/src/permissions.rs`, `prompt.rs`): camera, microphone, location and notifications can be allowed, blocked or asked for each host, in three states (*Ask* by default). A question window opens when a site asks and its answer is remembered; a lock in the address bar shows the state of the current site and opens a native menu to change it or reset the site; `guppy://settings` lists every site with a stored choice (*Reset*, *Clear all*). Stored in `permissions.json`, kept across restarts.
- Checks: 365 Rust tests (store, host keys, queue of questions) and the end-to-end `permissions` spec (28 tests: the whole journey, two windows, bursts, odd hosts, long titles, French).
- Ad and tracker blocking (`src-tauri/src/adblock.rs`): requests to advertising and tracking hosts are answered with an empty `403` through WebView2 (`WebResourceRequested`) before they reach the network. The page you navigate to is never blocked. Built-in lists written for Guppy (`src-tauri/filters/`: 390 rules in EasyList syntax and 107 hosts), no cosmetic rules, no list update.
- A badge in the address bar counts the requests blocked on the page (per tab, reset on navigation, at most 5 updates per second); clicking it opens a menu to disable or enable blocking on that site.
- Settings: a switch for blocking and a list of exempt sites (host and subdomains), in `guppy://settings`; `adblockEnabled` and `adblockAllowlist` in `settings.json`.
- Checks: 335 Rust tests, among them the parsing of the lists and the matching of URLs; the end-to-end `adblock` spec (24 tests: every resource type, tabs, iframes, sleeping and moved tabs, 200 blocked images, closing a window). 60 000 rules: 7.6 µs per check, 5.0 MB of index.
- Unified visual refresh: one theme for every page and window (`src/theme/tokens.css`: 46 tokens; `src/theme/components.css`: 23 components), with no raw color, radius or shadow anywhere else. The interface, the `guppy://` pages (home, welcome, settings, bookmarks, history, downloads, error) and the sign-in, permission and find windows all use it, with visible focus rings, AA contrast, narrow windows (360 px), reduced motion and forced colors. `docs/THEME.md` documents it and the README screenshots were regenerated.
- Checks: `tools/check-theme.js` (no raw value, token contrasts) and the end-to-end `theme` and `theme-review` specs (rendered styles compared from page to page, contrast measured on the real text, three widths).

### Changed
- The per-tab zoom (50 to 300 %) is replaced by the per-site zoom above (30 to 500 %): the level is no longer lost when a tab is closed or the application restarts.
- Camera, microphone, location and notification requests of web pages are no longer denied outright: they follow the stored choice of the site, and ask by default. Every other web permission is still denied.
- License changed from MIT to a source-available, non-commercial license in the name of Maitre Poisson (`LICENSE`, `LICENSE.fr`); copyright header added to every source file; versions v1.0.0 to v1.3.0 keep the MIT License for the copies already distributed.
- README refreshed for the Rust version: logo, badges, screenshots (`docs/screenshots/`, generated by `tools/capture-readme.js`), install, build and usage sections; GitHub description and topics now mention Rust and Tauri.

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
