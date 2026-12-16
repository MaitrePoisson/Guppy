# Guppy — test guide

## Running
- **Windows installer**: run `deliverable/GuppySetup.exe` (no administrator rights; SmartScreen: "More info" → "Run anyway"). Choose the folder, install, keep "Run Guppy" ticked. Shortcuts "Guppy" appear on the Desktop and in the Start Menu.
- **Update**: run a newer `GuppySetup.exe` over the existing install; bookmarks and settings are kept.
- **Uninstall**: Settings → Apps → Installed apps → Guppy → Uninstall (or `Uninstall Guppy.exe` in the install folder); `%APPDATA%\Guppy` is kept.
- **Windows without installation**: unzip `deliverable/Guppy-win-x64.zip` and run `Guppy.exe`.
- **Installer test**: `node tools/test-installer.js` after `npm run installer`.
- **From source**: `npm install`, then `npm start`.
- **Automated tests**: `npm test` (unit) and `npm run test:e2e` (end to end, drives Electron).

## Shortcuts
`Ctrl` becomes `Cmd` on macOS.

| Action | Shortcut |
|---|---|
| New tab / close / reopen the last closed | `Ctrl+T` / `Ctrl+W` / `Ctrl+Shift+T` |
| New window | `Ctrl+N` |
| Next / previous / tab 1–8 / last tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` / `Ctrl+1`…`8` / `Ctrl+9` |
| Move the active tab left / right | `Ctrl+Shift+PageUp` / `Ctrl+Shift+PageDown` (or drag a tab) |
| Address bar | `Ctrl+L` |
| Reload / without cache | `Ctrl+R` or `F5` / `Ctrl+Shift+R` |
| Back / forward | `Alt+←` / `Alt+→` |
| Zoom in / out / actual size | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` |
| Bookmark / bookmarks / history | `Ctrl+D` / `Ctrl+Shift+O` / `Ctrl+H` |
| Bookmarks bar | `Ctrl+Shift+B` |
| Find in page | `Ctrl+F` |
| Downloads | `Ctrl+J` |
| Developer tools | `F12` |

## Manual checks
1. At launch: a dark window with one tab on `guppy://home` (search field, bookmarks).
2. Type `example.com` → opens `https://example.com`; type `goldfish` → web search on DuckDuckGo; `localhost:3000` → `http`.
3. Open 3 tabs and switch between them with the mouse and with `Ctrl+Tab`; close the last one → a new tab appears.
3b. Drag a tab left or right: it dims, a bar shows where it will land, `Esc` cancels; `Ctrl+Shift+PageUp/PageDown` does the same from the keyboard.
3c. Right-click a tab (or focus its close button and press `Menu` / `Shift+F10`): "Move to new window" and "Move to window ›" move the tab, page intact (play a video or type in a form first: nothing reloads); moving the only tab of a window closes that window.
3d. Drag a tab with the mouse (a real OS drag; the automated tests only play synthetic events): (a) pull it down out of the tab bar into empty desktop space: a new window opens under the pointer with the tab, page intact; (b) drag a tab of window A onto the bar of window B: an insertion bar shows where it lands, the tab joins B at that spot and becomes active; (c) release a tab back on its own bar: it is only reordered; (d) a window with a single tab released in the void does nothing; (e) known limit: pressing Esc to cancel while the pointer is away from the bar may still open a window (the page does not receive the key during an OS drag); Esc over the bar cancels.
4. ◀ ▶ ⟳: browse two pages, go back, forward, reload.
5. Star (or `Ctrl+D`): add a bookmark, find it on `guppy://bookmarks` and on the home page; remove it.
6. `Ctrl+H`: history grouped by day, filter, delete one entry, "clear all".
7. Settings (⋮ menu): change the search engine and the home page, turn off tab restoration.
7b. `Ctrl+Shift+B`: the bookmarks bar appears under the address bar; click an item, open a folder, right-click an item (new tab, rename, delete), shrink the window (the more button); relaunch: the bar is still shown.
8. Quit and relaunch: bookmarks, history, settings and open tabs are restored.
9. Enter an unreachable address (`http://localhost:9`, `no-such-domain.invalid`) → an error page with a retry button; Back returns to the previous page; nothing is added to history.
10. Right-click: on a link (open in new tab, copy address), on text (copy), in the address bar (cut/paste), on the page (back, reload, inspect).
11. A `target="_blank"` link opens in a new tab; `Ctrl+Shift+T` reopens a closed tab; `Ctrl+=` zooms in.
12. Resize to 600×400: the toolbar does not overflow, the address bar stays visible, tabs shrink.
13. Security: a web page cannot open `file:`, `javascript:` or `guppy://` URLs; camera, microphone and geolocation are denied.

## Language checks
14. First launch on a fresh profile (delete `%APPDATA%\Guppy`): a `guppy://welcome` tab opens with the language preselected from the system. Press the Down/Up arrow: the page switches language, the window does not. Press `Enter` (or click Continue): the home page opens in that language.
15. Relaunch: no welcome page, same language. A profile that already has a `settings.json` without `language` sees the welcome page once, with its tabs kept.
16. Settings → Language: choose the other language; the window, the ⋮ menu, the context menus and the open internal pages (bookmarks, history) change at once, without a reload, and a filter typed in History is kept.
17. Quit and relaunch: the chosen language is still there. Edit `settings.json` to an invalid language (`"xx"`): the welcome page reappears, with the system language preselected.
18. At 600×400 in French (longer texts): the toolbar, the welcome page ("Continue" visible) and Settings stay usable.
19. Find: `Ctrl+F` on a long page → a bar at the top right with the field focused; type a word → matches highlighted and `1 of N`; `Enter` / `Shift+Enter` move between matches (the page scrolls); `Ctrl+F` again selects the text; `Esc` or ✕ closes it and clears the highlight; a click on the page right under the bar works.
20. Automated: `npm test` (key parity, no unused or missing key) and `npm run test:e2e` (`welcome`, `i18n`, `i18n-leaks` specs: no text of the other language anywhere).
21. Signing (see docs/SIGNING.md): `npm run dist:signed` without `CSC_LINK` / `CSC_KEY_PASSWORD` stops with a clear message; `npm run installer` without them builds an unsigned installer and says so; `node tools/test-signing.js` builds with a throwaway self-signed certificate and checks `Get-AuthenticodeSignature` on `Guppy.exe` and `GuppySetup.exe` (right-click the signed file → Properties → Digital Signatures shows "Guppy Test Signing", untrusted). With a real certificate, the SmartScreen warning disappears (after reputation builds up for a standard OV certificate).
22. Updates (packaged build with a newer release published): a discreet "Update available" button appears in the toolbar (nothing while there is no update), then "Downloading N%", then "Restart to update"; clicking it asks for confirmation (Cancel changes nothing), OK restarts Guppy on the new version. A failed check shows "Update failed" (message in the tooltip, dismissed by a click). `guppy://settings` → Updates → untick "Check for updates automatically": the button goes away at once and nothing is checked or installed. Automated: `update-ui.spec.js` (fake updater, `GUPPY_TEST_UPDATER=fake`, ignored by a packaged build).
23. Update check on a test server (automated, never installs): `node tools/test-update.js` (needs `npm run dist:dir`; `check.sh` runs it). It serves a newer package from `tools/update-server.js` to the packaged app and expects: downloaded, sha512 verified, `ready`; a forged package rejected; same or lower version ignored; unreachable server without crash; no request at all with `autoUpdate=false`. Manual, with a real signing certificate (cannot be automated: a self-signed certificate is never trusted): build with `CSC_LINK`, `CSC_KEY_PASSWORD` and `GUPPY_PUBLISHER_NAME=<certificate subject>`, publish a newer signed build, check that it is offered; then a build signed by another certificate must be refused (state "Update failed"). See `docs/UPDATES.md`.

## Checks per new feature
24. Import / export (`guppy://bookmarks`): *Export bookmarks…* → save an `.html` file; open it in a text editor (Netscape bookmarks) and import it in Chrome or Firefox. In Guppy, *Import bookmarks…* with a file exported from Chrome or Firefox: folders are kept and the status says `N added, M duplicates skipped`; import the same file again → everything counts as duplicates; choose a `.json` or an image → a clear error and nothing changes; cancel the dialog → no message. The bar (`Ctrl+Shift+B`) and the star update at once.
25. Downloads: download a large file (a link to any ~100 MB file), press `Ctrl+J`. Progress bar and size move; **Pause** then **Resume** continues from where it stopped; **Cancel** stops it; on a finished one **Open file** and **Show in folder** work; delete the file in Explorer → "File missing"; **Remove from list** keeps the file. Quit Guppy during a download and relaunch: it shows *Failed* and cannot be resumed (documented limit).
26. HTTP authentication: open a page protected by Basic or Digest authentication (for example `https://httpbin.org/basic-auth/user/pass`). A modal dialog names the site; `Esc` cancels (the 401 page stays), a wrong password brings the dialog back, the right one loads the page. With *Remember for this session* ticked, a second tab on the same site opens with no dialog; unticked, it asks again; after quitting and relaunching it always asks (nothing on disk: search `%APPDATA%\Guppy` for the password, no match). `Tab` stays inside the dialog.
27. Real signing certificate (cannot be automated): see check 21 and `docs/SIGNING.md`. With `CSC_LINK`, `CSC_KEY_PASSWORD` and `GUPPY_PUBLISHER_NAME` set, `npm run dist:signed`, then `node tools/verify-signature.js dist/GuppySetup.exe --subject "CN=<your name>"`; install it on a clean PC and see the publisher name in the SmartScreen / UAC prompt.
28. Real update (cannot be automated): install a signed build, publish a newer one (GitHub release with `GuppySetup.exe` and `latest.yml`, or a folder behind `GUPPY_UPDATE_URL`), start Guppy and wait at least 30 seconds: the button goes *Update available* → *Downloading N%* → *Restart to update*; click it, confirm, and check the new version after the restart (right-click `Guppy.exe` → Properties → Details, or the installer's "Apps & features" entry). Details in `docs/UPDATES.md`.
