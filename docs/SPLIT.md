# Split view

`Ctrl+Shift+S` shows two tabs of the window side by side, in the same window. Each page keeps its own history, scrolling and typing; the tab bar and the address bar follow the pane you are working in.

## Gestures

- **Open**: `Ctrl+Shift+S`, or **Split View** in the ⋮ menu, or **Open in split view** in the context menu of a tab. The active tab stays on the left and the next tab (or a new one when there is only one) goes to the right, 50 / 50. From the tab menu, the clicked tab goes to the right pane (or replaces the active pane when the view is already open).
- **Active pane**: click in a page. The address bar, the reload and the back / forward buttons then act on that pane. A strip of 3 px under the toolbar shows one segment per pane, with the width of the pane; the active one is in the accent color. The two tabs of the view are underlined in the tab bar.
- **Resize**: drag the 6 px bar between the panes (the pages follow as you move), or double-click it to go back to 50 / 50. Each pane keeps 200 px at least. The ratio is kept when the window is resized.
- **Third tab**: clicking another tab replaces the content of the active pane only; the other pane stays.
- **Close**: `Ctrl+Shift+S` again, **Close split view** in the tab menu, or closing, moving to another window or detaching one of the two tabs. No tab is closed by the first two; the remaining tab fills the window.

## Behaviour

- **Fullscreen**: a page that goes fullscreen (video, `requestFullscreen`) covers the window with its pane alone; the view comes back on exit.
- **Narrow window**: under 406 px the window shows the active pane only (no bar, no strip); the view returns with the same ratio when the window widens.
- **Find and palette**: `Ctrl+F` and `Ctrl+K` sit over the whole page area, below the strip, and act on the active pane.
- **Sleeping tabs**: the two tabs of the view are never put to sleep.
- **Private windows**: the view works the same and writes nothing.
- **Themes and language**: the strip and the bar use the `--gp-split-*` tokens of `docs/THEME.md` (contrast checked in both themes by `tools/check-theme.js`); the texts follow the language of the application.

## Limits

- **No session.** The view is not saved: after a restart the tabs come back as usual tabs, without the view.
- **Two panes only**, **side by side only** (no stacked panes, no more than two pages at once).
- One view per window; a tab can be in one view at a time, and a view cannot span two windows.

## For developers

The model (geometry, active pane rules) is `src-tauri/src/split.rs`, tested without WebView2; the placement of the two webviews and of the bar is in `tabs::sync`. The bar page is `src/split/`, the strip and the tab marks are in `renderer.js` and `styles.css`. Commands: `split_state`, `split_open`, `split_close`, `split_drag`, `split_reset` (`src-tauri/commands.txt`). The end-to-end spec is `tests/e2e/split.spec.js` (`node --test tests/e2e/split.spec.js`).
