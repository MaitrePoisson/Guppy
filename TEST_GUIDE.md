# Guppy — test guide

## Running
- **Windows installer**: run `deliverable/GuppySetup.exe` (about 4 MiB, no administrator rights; SmartScreen: "More info" → "Run anyway"). Choose the folder, install, keep "Run Guppy" ticked. Shortcuts "Guppy" appear on the Desktop and in the Start Menu. Needs the WebView2 runtime (already on Windows 11; the installer downloads it once otherwise).
- **Update**: run a newer `GuppySetup.exe` over the existing install, or wait for the in-app update; bookmarks and settings are kept.
- **Uninstall**: Settings → Apps → Installed apps → Guppy → Uninstall (or `uninstall.exe` in the install folder); `%APPDATA%\org.guppy.browser` is kept.
- **Windows without installation**: unzip `deliverable/Guppy-win-x64.zip` and run `Guppy.exe`.
- **From source**: install Node.js 20+, Rust 1.92+ (MSVC) and the WebView2 runtime, then `npm install` and `npm start`.
- **Automated tests**: `npm test` (unit), `npm run test:e2e` (end to end, drives the real application through WebView2) and `cargo test --manifest-path src-tauri/Cargo.toml` (Rust).
- **Installer and update tests**: `node tools/test-installer.js`, `node tools/test-update.js` and `node tools/test-update-bridge.js` (after `npm run installer`; they refuse to run if Guppy is already installed).

## Shortcuts

| Action | Shortcut |
|---|---|
| New tab / close / reopen the last closed | `Ctrl+T` / `Ctrl+W` / `Ctrl+Shift+T` |
| New window | `Ctrl+N` |
| Next / previous / tab 1–8 / last tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` / `Ctrl+1`…`8` / `Ctrl+9` |
| Move the active tab left / right | `Ctrl+Shift+PageUp` / `Ctrl+Shift+PageDown` (or drag a tab) |
| Address bar | `Ctrl+L` |
| Reload / without cache | `Ctrl+R` or `F5` / `Ctrl+Shift+R` |
| Back / forward | `Alt+←` / `Alt+→` |
| Zoom in / out / actual size (per site) | `Ctrl+=` / `Ctrl+-` / `Ctrl+0`, or `Ctrl` + wheel up / down |
| Bookmark / bookmarks / history | `Ctrl+D` / `Ctrl+Shift+O` / `Ctrl+H` |
| Bookmarks bar | `Ctrl+Shift+B` |
| Command palette | `Ctrl+K` |
| Split view | `Ctrl+Shift+S` |
| Pinned clips panel | `Ctrl+Shift+H`, ⋮ menu **Pinned clips**, or `Ctrl+K` "pinned clips"; empty list reads "Nothing pinned yet" |
| Reader view | `Ctrl+Alt+R` or the toolbar button (disabled on the home page and error pages) |
| Find in page | `Ctrl+F` |
| Downloads | `Ctrl+J` |
| Guppy Inspector (network, console, budget) | `F12` |
| Native Developer Tools | `Ctrl+Shift+I` |

## Manual checks
1. At launch: a light window with one tab on the home page (search field, bookmarks) and an empty address field (see 110).
2. Type `example.com` → opens `https://example.com`; type `goldfish` → web search on DuckDuckGo; `localhost:3000` → `http`.
3. Open 3 tabs and switch between them with the mouse and with `Ctrl+Tab`; close the last one → a new tab appears.
3b. Drag a tab left or right along the bar: it moves to where you release it; `Ctrl+Shift+PageUp/PageDown` does the same from the keyboard.
3c. Right-click a tab (or focus its close button and press `Menu` / `Shift+F10`): "Move to new window" and "Move to window ›" move the tab, page intact (play a video or type in a form first: nothing reloads); moving the only tab of a window closes that window.
3d. Drag a tab with the mouse (the automated tests only play synthetic events): (a) pull it down out of the tab bar: it becomes a window that follows the mouse, page intact; (b) drop it on the tab bar of another window: the tab joins it at that spot and becomes active; (c) release a tab on its own bar: it is only reordered; (d) a window with a single tab released in the void does nothing.
4. ◀ ▶ ⟳: browse two pages, go back, forward, reload.
5. Star (or `Ctrl+D`): add a bookmark, find it on `guppy://bookmarks` and on the home page; remove it.
6. `Ctrl+H`: history grouped by day, filter, delete one entry, "clear all".
7. Settings (⋮ menu): change the search engine and the home page, turn off tab restoration.
7b. Bookmarks bar: it shows with the first bookmark, `Ctrl+Shift+B` hides it; click an item, open a folder and a sub-folder, right-click an item on the bar and in a folder (new tab, rename in place, delete), drag an item before another and onto a folder, shrink the window (the more button); relaunch: the order and the state of the bar are kept.
8. Quit and relaunch: bookmarks, history, settings and open tabs are restored.
9. Enter an unreachable address (`http://localhost:9`, `no-such-domain.invalid`) → an error page with a retry button; Back returns to the previous page; nothing is added to history.
10. Right-click: on a link (open in new tab, copy address), on text (copy), in the address bar (cut/paste), on the page (back, reload, inspect).
11. A `target="_blank"` link opens in a new tab; `Ctrl+Shift+T` reopens a closed tab; `Ctrl+=` zooms in (see 48 to 54 for the per-site zoom).
12. Resize to 600×400: the toolbar does not overflow, the address bar stays visible, tabs shrink.
13. Security: a web page cannot open `file:`, `javascript:` or `guppy://` URLs; a camera, microphone, location or notification request opens a question window (see 40 to 47); any other permission (clipboard reading, sensors) is refused silently.

## Language checks
14. First launch on a fresh profile (delete `%APPDATA%\org.guppy.browser`): a `guppy://welcome` tab opens with the language preselected from the system. Press the Down/Up arrow: the page switches language, the window does not. Press `Enter` (or click Continue): the home page opens in that language.
15. Relaunch: no welcome page, same language. A profile that already has a `settings.json` without `language` sees the welcome page once, with its tabs kept.
16. Settings → Language: choose the other language; the window, the ⋮ menu, the context menus and the open internal pages (bookmarks, history) change at once, without a reload, and a filter typed in History is kept.
17. Quit and relaunch: the chosen language is still there. Edit `settings.json` to an invalid language (`"xx"`): the welcome page reappears, with the system language preselected.
18. At 600×400 in French (longer texts): the toolbar, the welcome page ("Continue" visible) and Settings stay usable.
19. Find: `Ctrl+F` on a long page → a bar at the top right with the field focused; type a word → matches highlighted and `1 of N`; `Enter` / `Shift+Enter` move between matches (the page scrolls); `Ctrl+F` again selects the text; `Esc` or ✕ closes it and clears the highlight; a click on the page right under the bar works.
20. Automated: `npm test` (key parity, no unused or missing key) and `npm run test:e2e` (`welcome`, `i18n`, `i18n-leaks` specs: no text of the other language anywhere).
21. Signing (see docs/SIGNING.md): `npm run installer:signed` without `CSC_LINK` / `CSC_KEY_PASSWORD` stops with a clear message; `npm run installer` without them builds an unsigned installer and says so; `node tools/test-signing.js` builds with a throwaway self-signed certificate and checks `Get-AuthenticodeSignature` on `Guppy.exe` and `GuppySetup.exe` (right-click the signed file → Properties → Digital Signatures shows "Guppy Test Signing", untrusted). With a real certificate, the SmartScreen warning disappears (after reputation builds up for a standard OV certificate).
22. Updates (installed build with a newer release published): a discreet "Update available" button appears in the toolbar (nothing while there is no update), then "Downloading N%", then "Restart to update"; open a second window: it shows the same button. Clicking it asks for confirmation (Cancel changes nothing), OK restarts Guppy on the new version. A failed check shows "Update failed" (the cause in plain words, then the raw detail, in the tooltip; dismissed by a click). `guppy://settings` → Updates → untick "Check for updates automatically": the button goes away at once and nothing is checked or installed. Automated: `update-ui.spec.js` (fake updater).
23. Update from a local feed (automated, no release, no real key): `node tools/test-update.js` builds the current and the next patch version with a throwaway minisign key, serves the next one and expects: downloaded, signature verified, `ready`; a tampered installer and one signed by another key rejected; the same or a lower version ignored; after "Restart to update" the installed `Guppy.exe` and the uninstall entry are the new version. `node tools/test-update-bridge.js` does the same from an installed Electron 1.2.0 through `latest.yml`. See `docs/UPDATES.md`.

## Checks per new feature
24. Import / export (`guppy://bookmarks`): *Export bookmarks…* → save an `.html` file; open it in a text editor (Netscape bookmarks) and import it in Chrome or Firefox. In Guppy, *Import bookmarks…* with a file exported from Chrome or Firefox: folders are kept and the status says `N added, M duplicates skipped`; import the same file again → everything counts as duplicates; choose a `.json` or an image → a clear error and nothing changes; cancel the dialog → no message. The bar (`Ctrl+Shift+B`) and the star update at once.
25. Downloads: download a large file (a link to any ~100 MB file), press `Ctrl+J`. Progress bar and size move; **Pause** then **Resume** continues from where it stopped; **Cancel** stops it; on a finished one **Open file** and **Show in folder** work; delete the file in Explorer → "File missing"; **Remove from list** keeps the file. Quit Guppy during a download and relaunch: it shows *Failed* and cannot be resumed (documented limit).
26. HTTP authentication: open a page protected by Basic or Digest authentication (for example `https://httpbin.org/basic-auth/user/pass`). A modal dialog names the site; `Esc` cancels (the 401 page stays), a wrong password brings the dialog back, the right one loads the page. With *Remember for this session* ticked, a second tab on the same site opens with no dialog; unticked, it asks again; after quitting and relaunching it always asks (nothing on disk: search `%APPDATA%\org.guppy.browser` for the password, no match). `Tab` stays inside the dialog.
27. Real signing certificate (cannot be automated): see check 21 and `docs/SIGNING.md`. With `CSC_LINK` and `CSC_KEY_PASSWORD` set, `npm run installer:signed`, then `node tools/verify-signature.js dist-tauri/GuppySetup.exe --subject "CN=<your name>"`; install it on a clean PC and see the publisher name in the SmartScreen / UAC prompt.
28. Real update (cannot be automated): install the previous release, publish a newer one (GitHub release with `GuppySetup.exe`), start Guppy and wait at least 30 seconds: the button shows *Update available* and nothing is downloaded; click it, confirm, watch *Downloading N%*, and check the new version after the restart. Details in `docs/UPDATES.md`.
29. Upgrade from 1.2.0 (Electron), on a PC that has it installed: let it update itself or run the new `GuppySetup.exe`. Same folder, one "Guppy" entry in Apps, the shortcuts still work, and at the first launch your bookmarks, history and settings are there (cookies and site logins are not: sign in again).
30. Single instance: start `Guppy.exe` a second time (also while the window is minimized): no second window, the first one comes back and the second process exits. Taskbar flashing instead of the front window is a Windows focus rule, not a failure.
31. Sleeping tabs: set the sleep delay to 1 minute in `guppy://settings`, open three tabs, stay on the last one for a minute: the other tabs dim; selecting one reloads its address. A tab that is loading or downloading is never put to sleep.
32. Memory and size: `npm run installer` gives an installer of about 4 MiB and `src-tauri/target/release/Guppy.exe` about 7 MiB; `node tools/measure.js` (about 6 minutes, needs the Electron 1.2.0 baseline that `tools/build-electron-baseline.js` builds) rewrites `docs/measurements.json`, and `node --test tests/unit/doc-measurements.test.js` checks that README and CHANGELOG quote those figures.

## Ad and tracker blocking
33. Blocking: open a page that loads an advertising or tracking resource (for example a page embedding `https://www.googletagmanager.com/gtag/js`, or any news site). A badge with a number appears in the address bar and grows as requests are blocked; DevTools (`F12`) → Network shows those requests as failed (`403`). The page itself loads normally, and so do the other sites you open.
34. Counter: go to another address: the badge goes back to 0 (it stays on a `#fragment` change). Two tabs have their own count. On `guppy://home` there is no badge.
35. Badge menu: click the badge → *Blocked on this page: N* (grayed) and *Disable on this site*. Pick it: reload the page, nothing is blocked any more, the badge is grayed and the site appears in Settings → *Ad and tracker blocking* → exempt sites. Click the badge again → *Enable on this site*.
36. Settings: uncheck *Block ads and trackers*: nothing is blocked on any page and the badge is grayed. Add `example.org` in *Add a site*, remove it with *Remove*; an invalid entry (`http://x y`) shows an error and changes nothing. Quit and relaunch: the choices are still there.
37. Never a dead end: type the address of a listed host (for example `doubleclick.net`) in the address bar: the page tries to load as for any other address (the document is never blocked).
38. Limits (expected): a few ads still show (short hand-written lists, no element hiding); a WebSocket to a listed host is not blocked; an iframe with `referrerpolicy="no-referrer"` is not blocked.
39. Automated: `cargo test --manifest-path src-tauri/Cargo.toml adblock -- --nocapture` (parsing, matching, 60 000 rules: time and size are printed) and `node --test tests/e2e/adblock.spec.js` (24 end-to-end tests).

## Themes and shortcuts

- `guppy://themes`: apply each built-in theme in light and dark; create one with an image, edit it, export it, delete it, import the file back. The window and the `guppy://` pages follow at once.
- Home page: the pencil adds, renames, changes the address of, removes and drags the shortcuts; **Automatic** goes back to the bookmarks.

## Home dashboard

1. Open a new tab: the home page shows the clock, the search field and up to eight sites; *Blocker*, *Memory* and *Notes* open from the buttons at the bottom. Before the first values arrive the numbers read a dash.
2. Blocker: open a page that loads advertising or tracking resources (as in the blocking checks above), then go back to the home tab: *Trackers blocked* grows by itself within a few seconds, without reloading the home page. *This session* and *Total* are two buttons, the chosen one is highlighted. Quit and relaunch: *Total* keeps its value, *This session* starts again at 0. The bandwidth is marked `≈`: it is an estimate by type of resource, not a measure.
3. Memory: the total and one row per tab, heaviest first, with a bar; the active tab is in bold. Open a heavy page (video, large web app): its row grows. A `≈` before the total means some tabs share a renderer or an address (approximate split).
4. *Sleep all tabs*: every tab except the active one goes to sleep ("N tabs asleep"), their rows read *asleep* and the total goes down. Pressing it again says there is no tab to put to sleep. Tabs that are loading or downloading are spared.
5. Notes: type a text, wait a second: *Saved* appears. Close the tab or quit, come back: the text is there. The pad is disabled until the saved note is loaded, so a slow start never overwrites it. More than 20,000 characters cannot be typed.
6. Privacy: nothing leaves the machine (no request outside `guppy://`). Switch the language (French/English) and the theme: the cards follow, with no untranslated text and readable text in both themes.
7. Automated: `node --test tests/e2e/dashboard.spec.js` (memory and sleep commands, then the three cards on screen, a restart, no outside request) and `cargo test --manifest-path src-tauri/Cargo.toml notes`, then the same with `blockstats` and `memory`.

## Site permissions
40. Question: open a page that asks for the camera (for example `https://webcamtests.com` or a local page calling `navigator.mediaDevices.getUserMedia({video:true})`). A small window opens in front of Guppy naming the host, the tab and the permission, with *Block* focused. *Allow*: the page gets the camera (Windows may still ask for its own consent) and the choice is remembered; reload and ask again: no question.
41. Dismiss: ask again on another site and press `Esc` (or close the window): the request is refused and nothing is remembered, the next request asks again. A page that asks twice in a row gets one question at a time. Navigate the tab to another host while a question is open: the window closes and the request is refused.
42. Lock: the lock to the right of the address field is always there. Neutral while the site is on *Ask* everywhere, accent colour when a permission is set, red when one is blocked; hover it for the tooltip. It follows the tab you select and the page you navigate to; on `guppy://` and `file:` pages the menu says the page has no permissions.
43. Panel: click the lock: a native menu with *Camera*, *Microphone*, *Location*, *Notifications* (each with *Ask*, *Allow*, *Block* and the current one ticked), *Reset this site* and *All site permissions*. Pick *Block* for the camera: the next request of the page is refused without a question and the lock turns red. *Reset this site* returns everything to *Ask* (grayed when nothing is set); *All site permissions* opens the settings in a new tab.
44. Overview: `guppy://settings` → *Site permissions*: one row per site with its four states, *Reset* on a row, *Clear all*; an empty store says so. Change a state with the lock while the page is open: the row changes at once. Switch to French: the table and the lock are translated.
45. Restart: quit and relaunch: the choices, the lock and the overview are unchanged. Delete or damage `%APPDATA%\org.guppy.browser\permissions.json`: Guppy starts, every site is back on *Ask*.
46. Two windows share the choices: block a site in one window, the other window's lock turns red and its next request is refused. A question open in two windows for the same host is settled in both by one answer.
47. Limits (expected): a permission already given to a loaded page stays active until the page is reloaded (no live revocation); `www.example.org` and `example.org` are two sites; other permissions (clipboard reading, sensors, MIDI) are refused without a question; Windows privacy settings (camera, microphone, location) and notification settings can still refuse what Guppy allowed, and Windows may show web notifications only in its notification center. Automated: `cargo test --manifest-path src-tauri/Cargo.toml permission` and `node --test tests/e2e/permissions.spec.js` (28 end-to-end tests).

## Zoom per site
48. Keys: open `https://example.org`, press `Ctrl+=` three times: the page is at 130 %. `Ctrl+-` once: 120 %. `Ctrl+0`: back to 100 %. At the ends the page stops at 500 % (about 40 presses) and at 30 % without any error.
49. Wheel: hold `Ctrl` and turn the wheel up (zoom in) and down (zoom out): one step of 10 % per notch, same limits as the keys. Without `Ctrl` the wheel scrolls the page as usual. With `Ctrl` the page does not scroll. Also try over a page that embeds a frame of another site.
50. Two sites: zoom `example.org` to 150 %, open `example.com` in another tab: it opens at 100 %. Switch between the tabs: each keeps its level. Open a second tab on `example.org`: it opens at 150 % and zooming in either tab changes both.
51. Restart: with `example.org` at 150 % and `example.com` at 80 %, quit (close every window) and relaunch: both sites open again at their level. `Ctrl+0` on a site, quit and relaunch: it is at 100 % and its entry is gone from `%APPDATA%\org.guppy.browser\zoom.json`.
52. Damaged file: close Guppy, write `{oops` in `zoom.json` (or delete it), relaunch: Guppy starts, every site is at 100 %. A value like `9000` is brought back to 500 and `5` to 30.
53. Pages without a host: on `guppy://settings` press `Ctrl+=`: the zoom changes for this tab only and nothing is written to `zoom.json`; a new `guppy://settings` tab is at 100 %.
54. Limits (expected): `www.example.org` and `example.org` are two sites; a frame of another site follows its page's zoom; no zoom indicator and no list of stored sites. Automated: `cargo test --manifest-path src-tauri/Cargo.toml zoom` and `node --test tests/e2e/zoom.spec.js` (16 end-to-end tests).

## Visual review
55. Look: open `guppy://home`, `guppy://bookmarks`, `guppy://history`, `guppy://downloads` and `guppy://settings`. Same light surfaces (plain cream background), same sticker buttons with an ink outline and offset shadow, same fin-shaped cards and fields, same title size and column width on every page; nothing cut off, no stray light or default-gray control.
56. States: on each page tab through the controls (a teal ring around the focused one, never cut off), hover and press a button and a row (a lighter layer), disable one (dimmed, arrow cursor). Open a sign-in, a permission and a find window: same buttons, fields and ring.
57. Narrow: shrink the window to 600×400 and back to about 360 px wide on the settings, downloads and permissions pages: no horizontal scroll, buttons stay at least 32 px high, long titles wrap or are cut with an ellipsis.
58. Accessibility: turn on Windows contrast themes (Alt+Left Shift+Print Screen) and "Show animations" off: text stays readable, controls keep a border, focus stays visible, nothing animates.
59. French: switch to French in the settings and repeat 55: no overlap or cut label.

## Private browsing
60. Open: `Ctrl+Shift+N` opens a private window (a *Private* label at the right of the tab bar, a tinted tab bar, a title ending with "— Private browsing", `guppy://private` in its first tab that says what is and is not saved). `Ctrl+N` from it opens another private window; from a normal window it opens a normal one.
61. Isolation: on a page that sets a cookie, sign in or store something in a normal window, open the same address in a private window: nothing is there. Do the reverse. Two private windows do not see each other either. Nothing from a private window shows in `guppy://history` (`Ctrl+H`) or `guppy://downloads` (`Ctrl+J`), which stay empty inside a private window.
62. Downloads: download a file in a private window: it is saved where you chose, the downloads list stays empty. Close the window during a download: the partial file is removed.
63. Authentication, zoom, permissions: sign in to an HTTP-protected page in a private window, change a zoom level and answer a permission question, then close the window and open the page in a normal one: asked again, 100 %, asked again.
64. Bookmarks: press `Ctrl+D` in a private window: the bookmark is saved and shows in the normal windows (it is the one thing kept on purpose, and `guppy://private` says so).
65. Tabs: drag a private tab onto a normal window (and the reverse): refused. Right-click it → *Move to new window* opens a new private window with the page reloaded; no destination window is listed.
66. Closing: close the last normal window while a private window is open, then relaunch: only the normal tabs come back. Close every private window and quit: no `WV2Profile_*` folder is left in `%APPDATA%\org.guppy.browser`. Kill the process with a private window open and relaunch: the leftover profile is swept at start.
67. Limits (expected): the sites visited, the network and DNS still see the visits; the browser state file may keep the name of the last private profile until the next start. Automated: `node --test tests/e2e/private*.spec.js` (specs `private`, `private-disk`, `private-review`) and `cargo test --manifest-path src-tauri/Cargo.toml private`. Details in `docs/PRIVATE.md`.

## Command palette checks
68. Open: `Ctrl+K` from the interface (also with the cursor in the address bar) and from a web page, a `guppy://` page and a full-screen page: a card appears in the middle with the field focused and the groups Tabs, Bookmarks, History, Actions. `Esc`, `Ctrl+K` again and a click outside each close it and give the focus back where it was (type in the page afterwards).
69. Search: with 3 tabs open, type part of a title, then the same without accents or in capitals: the tab is listed first and selected; `↓` / `↑` move (wrapping), `Enter` switches to the tab. A gibberish query shows "No results".
70. Bookmarks and history: type the name of a bookmark and of a visited page; `Enter` opens it in the current tab, `Ctrl+Enter` (or `Ctrl` + click) in a new one. No group shows more than 6 results.
71. Actions: *New private window* opens a private window; *Put background tabs to sleep* says how many tabs slept (and "No inactive tabs to sleep" with none); *Switch to light theme* changes every window and the settings page at once, then offers the dark theme.
72. Clear the cache: `Enter` on the action does not clear anything, it asks "Press Enter again…"; `Esc` cancels with no effect; a second `Enter` clears and says "Cache cleared". Cookies and history stay.
73. Private window: `Ctrl+K` lists only its own tabs and the bookmarks, never history; two normal windows each list only their own tabs.
74. Limits (expected): `Ctrl+K` no longer reaches a site that uses it; the page behind is not dimmed; opening the find bar (`Ctrl+F`) closes the palette.
75. Look and language: in French the labels and groups are French; at 600×400 the card fits and stays readable; light theme and the Windows high-contrast mode keep the selected line visible. Automated: `npm run test:e2e` (`palette` spec) and `cargo test palette`.

## Split view checks
76. Open: with two or three tabs open press `Ctrl+Shift+S` (or **Split View** in the ⋮ menu): the active tab is on the left, the next one on the right, 50 / 50 with a thin bar between them. The two tabs are underlined in the tab bar and a 3 px strip under the toolbar shows two segments, the active pane's one in the accent color.
77. Panes: click each page: the strip, the address bar and the title follow; scroll and type in one without moving the other. Click a third tab: only the active pane changes.
78. Divider: hover the bar (cursor `↔`, line highlighted), drag it: both pages follow while you move and the strip too; neither pane gets under 200 px, even with the pointer far outside the bar. Double-click puts it back at 50 / 50. Resize the window: the ratio stays.
79. Menus: right-click a tab → **Open in split view** (the clicked tab goes right); right-click one of the two → **Close split view**. `Ctrl+Shift+S` again closes it too. No tab closes with these.
80. Ending: close, drag to another window or detach one of the two tabs: the other tab fills the window, the strip and the bar disappear.
81. Cases: a video or a page in fullscreen covers the window with its pane and gives the view back on exit; shrink the window under about 400 px wide: only the active pane shows, and the view returns when you widen it; `Ctrl+F` and `Ctrl+K` cover the whole page area; the two tabs of the view never sleep; in a private window it behaves the same and leaves nothing behind.
82. Limits (expected): two panes, side by side only; restarting does not bring the view back (the tabs do). Look and language: in French **Vue scindée**, **Ouvrir en vue scindée**, **Fermer la vue scindée**; in the light theme the strip and the bar stay visible. Automated: `node --test tests/e2e/split.spec.js`, `cargo test split`. Details in `docs/SPLIT.md`. <!-- check-english: allow -->

## Reader view checks
83. Open and leave: on a news article press `Ctrl+Alt+R`: the page becomes one column with the title, the byline and the text, and the toolbar button shows as pressed. `Ctrl+Alt+R`, the button, **Exit reader** or `Esc` bring the original page back. The same works from the ⋮ menu (**Reader View**) and from `Ctrl+K` (type "reader").
84. Content: menus, advertising, cookie banners and comment blocks are gone; headings, lists, quotations, code, tables and images stay. Links are underlined and open in the same tab; code and wide tables scroll sideways, images stay inside the column.
85. Size: `A-` / `A+` change the text from 14 to 28 px by steps of 2 and stop at both ends; the size shows between the buttons. Restart the application: the size is the same, also in a second reading view.
86. Contrast: choose **High**: white on black (black on white in the light theme), links clearly coloured; **Normal** follows the theme. Switch the theme of the application: the reading view follows. Change the choice in one tab: another open reading view follows at once.
87. Keyboard: `Tab` reaches **Exit reader**, `A-`, `A+`, the contrast choice (arrow keys move inside it), then the links; the focus ring is visible everywhere. With a screen reader the size and the contrast are announced when they change.
88. Window size: shrink the window to 360 px wide and enlarge it to 1100 px: the column stays readable, nothing is cut, the toolbar button is still visible.
89. Unavailable: on the home page, a `guppy://` page or an error page the button is disabled; on a page with no article (a search form, a photo gallery) the status **Reader view unavailable on this page** shows for a few seconds and the tab does not move.
90. Cases: in a split view only the active pane changes; in a private window it works the same; a sleeping tab wakes on the same reading view; after a restart with the reading view open, the page says it is no longer available and **Back to the page** returns to the article. Closing the tab keeps nothing.
91. Limits (expected): the extraction is a best guess (a menu left in or a part missing on some sites is not a bug to report here); nothing is read aloud; the view never opens by itself; images come from their own sites and the ad filter still applies. Look and language: in French **Mode lecture**, **Quitter le mode lecture**, **Contraste**; in the light theme every text stays readable. Automated: `npm run test:e2e` (`reader` specs) and `cargo test reader`.

## Update checks

Automated: `cargo test updater`, `npm run test:e2e` (`update-ui`, `update-failures`, `i18n-leaks` specs), `node tools/test-update.js` and `node tools/test-update-bridge.js`. What only a person can judge, on an installed build (see `docs/UPDATES.md` for every state, error, delay and retry rule):

92. Offline at start: disconnect the network, start Guppy and wait 40 seconds: no *Update failed* banner and nothing in the toolbar. In `guppy://settings` -> Updates, **Check now** shows the cause *No connection*; reconnect and **Check now** again: *Up to date, checked HH:MM* with the current time.
93. Silent server: point `GUPPY_UPDATE_URL` at a server that accepts the connection and never answers (`node tools/update-server.js` with the `hang` option), then **Check now**: within about 25 seconds the status line gives a *too slow* cause, the button works again, and a second click starts a new check.
94. Real update: with a newer signed release published, the toolbar goes *Update available* -> *Downloading N%* -> *Restart to update*, and the Settings status line follows each step. Click, confirm, and check the new version after the restart.
95. Double click: click **Restart to update** and confirm, then click again while *Installing…* shows: nothing happens twice and no error appears.
96. Option turned off: untick *Check for updates automatically* during a download: the button disappears at once, the status line reads *Updates are turned off*, **Check now** is disabled; tick it again: a check starts within a second.
97. Several windows: open a second and a private window: they all show the same button and percentage, and a window opened during the download shows the current state at once.
98. Language: change the language while an error is shown: the tooltip, the announcement and the Settings status line change language, with the raw detail kept on the second line.

## Lagon redesign checks
99. First launch: delete the profile folder (`%APPDATA%\org.guppy.browser`) with Windows set to dark mode and start Guppy: the window, the home page and the settings are **light** (cream background, teal and coral accents), the native fields and scroll bars too. Compare with `docs/screenshots/before-after-light.png`: the difference is obvious.
100. Identity: the home and error pages show the guppy illustration; the *Guppy* wordmark is in Sora, titles are in the serif font (Fraunces), the rest in Figtree; tabs, toolbar and bookmarks bar use the same icons, no raw emoji or default control anywhere on the nine `guppy://` pages and the small windows (sign-in, permission, find, palette, split).
101. Dark: choose **Dark** in the settings: every window and page switches at once, text stays readable and every field keeps a visible border; choose **Light** again.
102. Motion: cards fade in on the home page, a new tab fades in; with Windows "Show animations" off nothing moves (only the loading spinner of a tab turns). Automated: `node --test tests/e2e/theme.spec.js tests/e2e/theme-review.spec.js`, `node tools/check-theme.js`.


## Code split checks
103. Same behavior as before the split: open, close and reopen tabs (`Ctrl+T`, `Ctrl+W`, `Ctrl+Shift+T`), drag a tab to another window, turn split view on (`Ctrl+Shift+S`), search a page (`Ctrl+F`), start a download, open a page that asks for a login, load a dead address and come back, enter HTML full screen (a video), use a private window: everything works exactly as in 1.15.3.
104. Module size: `node --test tests/unit/module-size.test.js` fails if a file of `src-tauri/src/tabs/` or `src-tauri/src/webview2/` reaches 20 KB, or if `tabs.rs` or `webview2.rs` comes back next to its folder.

## Electron leftovers
105. Kept leftovers: `node --test tests/unit/legacy-leftovers.test.js` fails as soon as `build/` (output of `tools/make-icons.js`, compared by `tests/unit/icons.test.js`) or `tools/build-electron-baseline.js` (called by `tools/baseline.js`) loses its last user; `docs/MIGRATION.md` explains why they are kept. `docs/measurements.json` must be unchanged (`git diff` empty).

## Continuous integration
106. CI: push a branch or open a pull request: the *CI* workflow shows one entry per check (unit tests, no comments, copyright headers, theme, English only, commit messages) and fails when one of them fails. Locally: `node --test tests/unit/ci-workflow.test.js` checks that `.github/workflows/ci.yml` runs the unit tests and the five scripts of `tools/` by their real path; `node tools/check-commits.js` needs the full history.
107. Window controls: the window has no native title bar; the tab bar touches the top edge with minimize, maximize/restore and close at its right (the cross turns red on hover). Drag the empty zone after `+` to move the window, double-click it to maximize and restore (the middle icon follows). Open 40 tabs: the buttons stay put and a free zone remains. `node --test tests/e2e/window-controls.spec.js` checks it in the dark, light, French and private windows.
108. Window edges: grab each side and each corner of the window (the pointer turns into the matching double arrow, just outside the visible edge or on the first pixel inside; at the top, over the first 4 px of the tab bar) and drag: the window resizes and stops at 600 × 400. Maximize it (button, double-click on the empty zone or `Win+Up`): it fills the screen above the taskbar and the top strip is inert; `Win+Left` and `Win+Right` snap it to a half, `F11` goes full screen keeping the tab bar and its buttons, and a video's full-screen button hides the bar as before. Close and reopen: the window comes back at the same place and size. `node --test tests/e2e/window-edges.spec.js` checks the edges and codes through the system's hit test (no mouse needed).
109. Menu overlay: click the ⋮ button: a card opens under it, its right edge on the button's, with the entries in four groups and a Zoom row. Click the button again, press `Esc` (the focus returns to the button), click the page, the tab bar or the address bar, switch tab or resize the window: it closes each time. Open it, press `Ctrl+K` or `Ctrl+F`: it gives way to the palette or the find bar, and opening it closes them. Pick **New Tab**, **Hide Bookmarks Bar**, **Full Screen**: same result as the shortcut. Shrink the window to its minimum: the card stays inside it. `node --test tests/e2e/shortcuts.spec.js` and `tests/e2e/menu.spec.js` (order and groups, one action per group, the Zoom row, the bar label, keyboard, Escape, focus loss, second click, French, light, dark and private contrast) check all this.
110. Empty address: on the home page the address field is empty (no `guppy://home`, no placeholder) but stays a bordered field: click it, type `example.com` or a search and press `Enter`, it works as usual. Go back to the home page (or open a new tab): the field is empty again; `guppy://settings` still shows its address. `node --test tests/e2e/omnibox-home.spec.js` checks it.

## Harpon checks
111. Copy a page: open a news or documentation page, right-click an empty part of it, **Harpon** > **Copy page as Markdown**. A toast *Copied as Markdown* appears bottom right and fades by itself. Paste into a text editor: a title, headings, lists, links and tables as `|` rows, with no menu, advertising or cookie text.
112. Copy a selection: select two paragraphs (and a table row), right-click, **Copy selection as Markdown**: only that text is pasted. With nothing selected the two *selection* entries are absent; in a text field or on `guppy://home` there is no Harpon entry at all.
113. Table and code: capture a page with a table and a code block: the table pastes as a pipe table, the code in a fence, and text with `*`, `_` or `[` is escaped so it renders as written.
114. Pin: **Pin page** shows the toast *Pinned* and opens the panel at the bottom right with the clip in it. Pin a second item: both are listed; choose each one, check the table scrolls sideways when wide. **Copy Markdown** pastes it; **Unpin** removes the chosen item.
115. Above the tabs: with the panel open, open a new tab, switch tabs, navigate, close a tab: the panel stays on top and the page under it stays clickable outside the panel.
116. Panel: drag the title bar, drag the corner, then focus the bar with `Tab` and use the arrow keys (move), `Alt` + arrows (resize), `Esc` (back to the page). **Collapse** keeps the bar only. `Ctrl+Shift+H` and **Close panel** close it, and the same shortcut reopens it where it was. Resize the window to 800 x 600: the panel stays inside the page.
117. Restart: pin an item, quit Guppy, start it again: the panel is not open, `Ctrl+Shift+H` opens it and the item is still there. Clear the history in `guppy://history`: the panel's list is emptied too.
118. Private window: in a private window (`Ctrl+Shift+N`) pin a page: the item shows in that window's panel only, not in a normal window; close the private window and open a new one: nothing is left. The normal window's items are not shown in the private panel.
119. Odd pages: capture a page with no readable text, a very long page (several MB) and a PDF: the toast says *Nothing to copy here*, *Copied, cut because it was too long* or *Capture failed*, and the clipboard keeps its previous content when the capture fails.
120. Languages and themes: switch to French and to the dark theme: the submenu is still *Harpon*, the entries and the panel are translated (copy page, unpin, collapse), the contrast stays readable and the bar shows a visible focus.
121. Automated: `cargo test clip` and `node --test tests/e2e/harpon.spec.js tests/e2e/harpon-panel.spec.js tests/e2e/clip-panel-move.spec.js tests/e2e/clip-persist.spec.js tests/e2e/private-disk.spec.js` (menu to clipboard, panel above the tabs, restart, private window, no outside request).

## Guppy Inspector checks
122. Open and close: on a normal page press `F12`: a panel opens under the page (about 280 px) and the page shrinks, nothing is covered. `F12` again, `Esc` and the ✕ button each close it and the page takes the whole window back. The ⋮ menu entry **Inspector** and the palette action **Inspect with Guppy** do the same.
123. Docking: press the dock button: the panel moves to the right (about 400 px) and the page narrows instead. Drag its handle: the size follows the pointer and stops at the minimums (140 px at the bottom, 280 px on the right) and when the page would drop under 160 px high or 320 px wide. Focus the handle and use the arrow keys, or press `Alt+↑` / `Alt+↓`: 24 px per press. Restart Guppy: the last dock and size come back.
124. Network: load a page with scripts, images and an `fetch` call. Each request lists method, status, type, size, time and a verdict (*Allowed* / *Blocked*, text and colour). The filters (All, Blocked, Errors, Scripts, XHR) and the search field narrow the list; **Clear** empties it; a reload fills it again.
125. Block and allow: on a row of a third-party domain press **Block domain** and reload: the request shows *Blocked*, the row's detail names your rule, and the button now reads **Allow**. Press it and reload: the request loads again. Open `%APPDATA%\org.guppy.browser\domain-rules.json`: it lists only the domains you chose. Turn the ad blocker off in `guppy://settings`: the rules stop applying.
126. Console: run `console.log`, `console.warn`, `console.error` and a throw from the page: each line has a level icon, the source and line, and the time; the filters (All, Errors, Warnings, Logs) work. In the line at the bottom type `1+1` and press `Enter` (`2`), then `await fetch('/')` and a faulty expression (an error line), then `↑` to bring the previous expressions back.
127. Budget: the cards show weight, requests, trackers blocked, third-party domains and an approximate tab memory; the table lists the heaviest domains with a bar. Load a page with more than 500 requests (or press `F5` repeatedly on a busy page): the Network table keeps 500 lines but the Budget totals keep counting. A navigation resets them.
128. Refusals: open `guppy://home` and press `F12`: *Not available on Guppy pages*. Sleep a tab (palette → sleep tabs) and inspect it: *This tab is asleep*. Switching tabs moves the inspection to the new tab and empties the logs.
129. Tabs and windows: with the panel open, switch tabs, close the inspected tab, split the view, open a second window with its own panel and close one of them while a page is loading: no empty frame stays on screen and the other panel keeps working.
130. Native tools: `Ctrl+Shift+I` and the **Full DevTools** button open the Chromium DevTools of the active tab; they work together with the panel.
131. Private window: in a private window (`Ctrl+Shift+N`) inspect a page and block a domain: it works, then close the window and check that `domain-rules.json` and `devtools.json` did not change. A new private window starts from the default size and without that rule.
132. Languages and themes: switch to French and to the dark theme: the tabs, the buttons and the empty states are translated, the contrast stays readable and the focus ring is visible on the tabs, the handle and the row buttons.
133. Automated: `cargo test -- devtools adblock` and `node --test tests/e2e/devtools.spec.js tests/e2e/devtools-ui.spec.js tests/e2e/devtools-adblock.spec.js tests/e2e/devtools-robustness.spec.js`.
134. Settings page: `guppy://settings` shows four categories (General, Privacy, Personalize, System) with a list of links; at 1100 px it is a sticky column on the left, below 720 px a scrolling row on top. Click a link: the page scrolls to the section, the link stays highlighted and the address does not change.
135. Settings controls: every on/off option is a switch (Space toggles it), the search engine and the theme are segmented controls (seven engines, two themes) (arrow keys move the choice), each setting has a short help text, and at 480 px label and control stack. Tab reaches every control with a visible focus ring.
136. Settings, *Site permissions*: *Clear all* sits in a red-edged box; the first click turns it into *Confirm*, the second empties the table; `Esc`, a click elsewhere or leaving the button cancels. Switch to French and to the dark theme and repeat 134 to 136: no cut label, no horizontal scroll, readable text.
137. Automated: `node --test tests/e2e/settings.spec.js tests/e2e/settings-design.spec.js tests/e2e/permissions.spec.js` (inventory of the stored settings, saved values shown unchanged, no overflow and 4.5:1 contrast in both themes at 1280 and 480 px, in English and French).
