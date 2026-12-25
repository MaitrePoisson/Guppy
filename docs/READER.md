# Reader view

`Ctrl+Alt+R` turns the page of the active tab into a calm reading page: the title, the byline and the text of the article in a single column, without menus, advertising, banners, comment blocks or scripts. Pressing it again (or `Esc`) goes back to the page you were reading.

## Gestures

- **Open**: `Ctrl+Alt+R`, the book button of the toolbar (after the star), **Reader View** in the ⋮ menu, or the **Reader view** action of the command palette (`Ctrl+K`, found by "reader view", "reading mode" or "mode lecture").
- **Leave**: `Ctrl+Alt+R` again, the same button (pressed while reading, named **Exit reader view**), the **Exit reader view** button of the page, or `Esc`. You come back to the page where you were: if it is the previous entry of the tab history it is the same entry (scrolling and typing are kept by the engine), otherwise the address is opened again.
- **Text size**: `A-` and `A+` change the size from 14 to 28 px by steps of 2 (18 px at first). The size is shown between the two buttons and announced to screen readers.
- **Contrast**: **Normal** follows the theme of the application; **High** uses pure white on black in the dark theme and black on white in the light theme, with saturated links, and every text pair reaches 7:1.
- **Links**: they open in the same tab with `rel="noopener noreferrer"` and are always underlined. Going back from a followed link returns to the reading view only while its content is still in memory (see the limits).

## What you see

- The title, then a line with the author, the site and the date when the page gives them, in the language of the page.
- The body: headings, paragraphs, lists, quotations, code, tables, figures with captions and images. Code and wide tables scroll sideways inside the column; images never exceed it.
- A column of about 70 characters (`52ch`, the Figtree body font is narrow for its digit width) with a line height of 1.7, centred, with a margin that shrinks on narrow windows. It stays readable from 360 px to 1100 px and beyond.
- A toolbar at the top, kept in view while you scroll, with **Exit reader view**, `A-`, the size, `A+` and the contrast choice. The keyboard reaches them before the links of the article, the arrow keys move inside the contrast choice, and the article takes the focus when the view opens.

## Settings

The size and the contrast are kept in `settings.json` (`readerFontSize`, 14 to 28 in steps of 2; `readerContrast`, `normal` or `high`) and apply to every reading view at once, including those already open, and after a restart. Other values are refused. There is no entry for them in `guppy://settings`: they are changed from the reading view itself. The colors follow the light or the dark theme and the language of the application (English or French).

## Behaviour

- **Where it works**: pages loaded from `http` or `https`. The button is disabled on the home page, on `guppy://` pages and on error pages.
- **A page without an article**: when the page has no block of text that looks like an article, or does not answer within 4 seconds (loading, asleep, blocked), the tab stays where it is and a short **Reader view unavailable on this page** status appears next to the toolbar for a few seconds.
- **Split view**: only the active pane is concerned. **Private windows**: the view works the same and writes nothing. **Find in page** (`Ctrl+F`) and the palette work on the reading page like on any other.
- **History and address bar**: the reading view is not recorded in the history; the address bar shows the address of the original page.
- **Ad filter**: the images of the reading view go through the same filter as the original page.
- **Privacy**: the page is rebuilt from a white list of tags and attributes; no script, style, frame, `srcset`, `data-*` attribute or event handler survives, and images are fetched without a referrer.

## Limits

- **The extraction is heuristic.** It looks for the main block of text with rules (tags, scores, noise words in names); some pages come out incomplete, with a menu left in or a figure missing, and pages made of many short blocks (forums, shops, dashboards) may have no article at all.
- **No reading aloud.** The page is not read by the application; screen readers read it like any page.
- **No automatic mode.** The view is never opened by itself, for a site or for a kind of page: it is always your action.
- **Images come from their own sites.** They are loaded from the original servers when the reading view is shown (the ad filter still applies); offline or when the site refuses, the alternative text is shown.
- **The content lives in memory only.** It is kept for the tab and dropped when the tab closes; nothing is written to the disk. A sleeping tab keeps its article and wakes on the same reading view; after a restart or a session restoration the reading view says it is no longer available and offers **Back to the page**.
- Articles are limited to about 1.5 MB of text (cut at a block boundary) and to 2 MB for what the page may send.

## For developers

The extractor is `src/reader/extract.js`, a stand-alone script run in the page of the tab through `ExecuteScript` (on a clone of the document: the page is never changed). `src-tauri/src/reader.rs` validates its answer (size, title, web addresses only), keeps the article per tab in `AppState` and builds the address `guppy://reader?u=<original address>`; the page is `src/internal/reader.{html,css,js}`, where `reader.js` sanitises the article again before showing it. The settings are in `settings.rs`, the colors are the `--gp-reader-*` tokens of `docs/THEME.md`. Commands: `reader_toggle`, `reader_get`, `reader_exit` (`src-tauri/commands.txt`). Tests: `cargo test reader`, and the specs `tests/e2e/reader-extract.spec.js` (on `tests/fixtures/reader/*.html`) and `tests/e2e/reader.spec.js` (`node --test tests/e2e/reader.spec.js`).
