# Command palette

`Ctrl+K` opens a small card in the middle of the window, over the page. One field searches the open tabs of the window, the bookmarks, the history and six quick actions, with the keyboard alone.

## Gestures

- **Open**: `Ctrl+K`, from the interface (including the address bar) or from a web page. The field is focused at once.
- **Close**: `Esc`, `Ctrl+K` again, or a click outside the card. Focus goes back to where it was: the page of the active tab, or the address bar if it had it.
- **Move**: `↑` / `↓` (the list wraps). The result selected when the list appears is the best match of all groups (the first one on a tie); with an empty field it is the active tab, listed first. `Tab` keeps the focus in the field.
- **Validate**: `Enter`, or a click on a result. `Ctrl+Enter` (or `Ctrl` + click) opens a bookmark or a history entry in a new tab; a tab is simply switched to.
- The palette also closes when the active tab changes, when the window closes, or when the find bar opens (and the find bar closes when the palette opens).

## Results

The query is matched without regard to case or accents (an unaccented query finds accented titles), on the title and the address. Partial words match, and every word of the query must match. A prefix of a word ranks above a part of a word, which ranks above scattered letters; scattered letters count only in the title (never in an address or keywords). Accents are folded for the Latin letters of French, German, Polish, Czech, Turkish, Romanian and Vietnamese. The actions are also found by the words of their request ("put inactive tabs to sleep", "change theme"). When a group holds more than 6 matches only the 6 best are shown, with no indicator. Each group shows at most 6 results.

| Group | What it holds | On validation |
|---|---|---|
| Tabs | the tabs of this window only, with their address (`guppy://` pages included) | switches to the tab (a sleeping tab wakes up) |
| Bookmarks | bookmarks, not folders | opens in the current tab (`Ctrl+Enter`: new tab) |
| History | the recorded history, without duplicates of an address already listed as a bookmark | opens in the current tab (`Ctrl+Enter`: new tab) |
| Actions | the six actions below, with their synonyms in the current language | runs the action |

With an empty field the palette lists the tabs, the actions, the 6 latest bookmarks and the 6 latest history entries. With no match it says "No results".

## Actions

| Action | Effect |
|---|---|
| New private window | opens a private window (same as `Ctrl+Shift+N`) |
| Put background tabs to sleep | puts every inactive tab to sleep at once (see the README, "Memory and size") and says how many |
| Switch to light / dark theme | toggles the `theme` setting, for every window and page at once; the label names the theme you will get |
| Clear the cache | removes the disk cache and the cache storage of the window's profile. Cookies, passwords, history and site data are kept |
| Reader view | opens the active tab in the reading view, or leaves it when it is already open (same as `Ctrl+Alt+R`); does nothing on `guppy://` pages and error pages. Found by "reader view", "reading mode", "mode lecture" |
| Show pinned clips | opens the Harpon panel of the window, or brings it back when it is already open (same as `Ctrl+Shift+H`). Found by "pinned clips", "harpon", "extraits épinglés" |

**Confirmation.** Only *Clear the cache* is destructive. `Ctrl+Enter` on it asks for the same confirmation. The first validation turns the line into "Press Enter again to clear the cache — Esc to cancel" with a *Clear cache* button; a second `Enter` (or a click on the button) runs it. The back end refuses the action without that confirmation, whatever the page sends. After an action a status line (for example "3 tabs put to sleep", "Cache cleared") shows for about a second, and the palette closes by itself or at the next key.

Texts and synonyms follow the language of the application (`palette.*` in `src/i18n/locales`).

## Limits

- **`Ctrl+K` is taken from web pages.** It had no meaning in Guppy before, but several sites use it for their own search or command bar (chat, mail and code sites): the shortcut is intercepted before the page, so those sites never see it. There is no setting to give it back to the pages.
- **No dimming.** The card is its own small web view; the page behind is not dimmed or blurred (the system does not compose a web view over a sibling one), and the card has a border and no shadow for the same reason.
- **Private windows.** The palette lists the tabs of that window, the saved bookmarks and no history (a private window keeps none). It writes nothing: the queries are never stored. *Clear the cache* applies to the private profile of that window.
- **Other windows.** Each window has its own palette and shows only its own tabs.
- **Pages.** It searches titles and addresses, never the content of pages.
- Only the six actions above exist; they cannot be changed or added to.
- At 600 × 400 the card shrinks to the window and stays readable; its width is at most 560 px.

## For developers

The module is `src-tauri/src/palette.rs` (search and layout, tested without WebView2) with the page in `src/palette/`. The commands (`palette_query`, `palette_run`, `palette_ready`, `palette_close`) are listed in `src-tauri/commands.txt` and allowed to the palette window in `src-tauri/capabilities/default.json`; the page never sends an address, only the `id` of a result, which the back end reads again from the calling window. The shortcut is `ctrl+k` in the table of `src-tauri/src/shortcuts.rs`. The look uses the tokens of `docs/THEME.md`; the end-to-end spec is `tests/e2e/palette.spec.js` (`node --test tests/e2e/palette.spec.js`).
