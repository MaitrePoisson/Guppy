# Harpon

Harpon captures the text of a page, or of what you selected, as clean Markdown. You can copy it in one click or pin it in a small floating panel that stays above the tabs while you browse. Everything happens on your computer.

## Gestures

- **Copy**: right-click a page, then **Harpon** > **Copy page as Markdown**. With a selection, **Copy selection as Markdown** is offered too. A small toast says **Copied as Markdown** and fades after about 2.5 seconds without taking the focus.
- **Pin**: **Pin page** or **Pin selection** in the same submenu. The toast says **Pinned** and the panel shows the clip (it opens by itself when it was closed).
- **Panel**: `Ctrl+Shift+H`, **Pinned clips** in the ⋮ menu or **Show pinned clips** in the command palette (`Ctrl+K`) opens or closes it.
- **In the panel**: the list of pinned items, the chosen one below it, **Copy Markdown**, **Unpin**, **Collapse** (only the title bar stays) and **Close panel**.
- **Move and resize**: drag the title bar to move the panel and the corner to resize it. With the keyboard, focus the bar: the arrow keys move it by 16 px (`Shift`: 64 px), `Alt` + arrow keys resize it, `Esc` gives the focus back to the page.
- No entry is offered on `guppy://` pages, on a page still loading, on a sleeping tab, in a text field, or on a page that is not `http` or `https`. A selection inside a text field is not captured.

## What is kept

The text goes through the same extractor as the reader view (`src/reader/extract.js`): headings, paragraphs, lists, links, tables, code blocks, quotes, emphasis and image descriptions stay; menus, advertising, cookie banners, sidebars and footers go. A link is kept only when it is `http`, `https` or `mailto`; an image becomes its description (`![text](address)` in the Markdown, the description alone in the panel, which never loads a remote image and shows links as plain text; the Markdown copy keeps both).

Why the extractor is shared: one copy of the cleaning rules means a page reads the same in the reader view and in a clip, and a fix made for one benefits the other. Harpon adds one small hook to `extract.js`: when the script is started with `globalThis.__harpon = 'selection'` and the page has a non-empty selection outside a text field, the extractor works on the nearest element that holds the whole selection instead of looking for the main article. Without that variable the output is the one of the reader view, byte for byte.

The Markdown is produced in Rust (`src-tauri/src/clip/markdown.rs`), with no dependency, from the extractor's closed set of tags. A table becomes a pipe table (one line per row, `|` escaped), a code block gets a fence longer than any run of backticks it contains, and the characters that mean something in Markdown are escaped in the text.

## Privacy

- Nothing leaves the computer: no request is made by a capture, the panel loads no remote image or font, and its page has a strict content policy (`default-src 'none'`).
- The text of a clip is never written to the log.
- Pinned clips are kept in `clips.json` of the profile folder, in plain text, like the notes and counters of the home page. They hold the page text and its sanitised HTML. Clearing the history does not remove them, because pinning is a deliberate act: remove an item with **Unpin**; deleting the file removes them all.
- In a **private window** nothing is pinned to disk: the clips live in memory, separately for each private window, and disappear when it closes. The panel of a normal window never shows them, and the panel of a private window does not show the normal clips. Copying to the clipboard is, as everywhere, outside Guppy's control: other programs can read the clipboard.

## Limits

- 50 pinned items at most; the oldest leaves when a 51st arrives.
- A page is read up to 4 MB of cleaned HTML and gives 1 MB of Markdown at most; a pinned item keeps 400 KB at most. Beyond, the clip is cut and the toast says **Copied, cut because it was too long** (the panel shows a note on a cut clip).
- The page is read for 4 seconds at most: a page that does not answer gives **Capture failed**; a page with no readable text gives **Nothing to copy here**. Neither changes the clipboard.
- A selection spanning two distant parts of a page gives their common ancestor, which can include text between them.
- A selection inside a frame (`iframe`) is not read: the capture covers the page's own text. A PDF cannot be read: the menu is offered and the toast says the capture failed. No entry is offered on `guppy://` pages.
- Page structure that the extractor drops (scripts, forms, canvas, video) is not in the clip.

## Where it lives

| What | Where |
| --- | --- |
| Menu entries and toast | `src-tauri/src/context_menu.rs`, `src-tauri/src/clip/toast.rs` |
| Capture, Markdown, storage | `src-tauri/src/clip/mod.rs`, `markdown.rs`, `store.rs` |
| Floating panel (Rust, page) | `src-tauri/src/clip/panel.rs`, `src/clip/` |
| Extractor | `src/reader/extract.js` (shared with `src/reader/`) |
| Tests | `cargo test clip`, `tests/e2e/harpon*.spec.js`, `tests/e2e/clip-*.spec.js`, `tests/fixtures/harpon/` |
