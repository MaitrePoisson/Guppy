# Guppy theme

Every page and window of Guppy (the interface, the `guppy://` pages, the sign-in, permission and find windows) is drawn from one set of **tokens** (`src/theme/tokens.css`) and one set of **components** (`src/theme/components.css`). A page adds only its own layout on top of them.

There are two themes, **light** (the default) and **dark**. Light is defined in `:root`, so a page the bridge never reaches is light; dark is the block `:root[data-theme="dark"]` after it in `tokens.css`, which redefines every color token (surfaces, text, accent, danger, success, private window, the hover, pressed and selected layers, the two shadows) and sets `color-scheme: dark` (`:root` sets `color-scheme: light`, so native fields, boxes, lists and scrollbars are light by default). Nothing reads `prefers-color-scheme`: the system theme never changes the interface. A profile that never chose a theme (no `themeChosen` in `settings.json`, which only a `theme` patch sets) is light whatever a former version stored. Sizes, type, space, radii and motion are shared. The bridge sets `data-theme` on `<html>` from the `theme` setting (see M232 in the architecture); a page that does nothing is light. The `:root` `--gp-bg` (`#fbf6ec`, the dark one is `#0f1b2d`) must stay equal to `LIGHT_BG` in `src-tauri/src/theme.rs`, the native background shown before a page paints; a unit test compares them. The forced-colors rule is the same in both themes. In the light theme (every theme but dark) the address field of the interface gets the ink border and, in the dark theme, `--gp-border-strong` (`styles.css`), because its fill alone does not stand out from the toolbar. `tests/e2e/theme.spec.js` computes the contrast (text 4.5:1, control borders and focus ring 3:1) and the horizontal overflow of every surface (the window, the nine internal pages and the small windows) at 360, 600 and 1100 px in both themes. Pages link the sheets in this order: `tokens.css`, `components.css`, `motion.css` (entrance animations: `transform` and `opacity` only, cut to 0.01 ms by `prefers-reduced-motion: reduce`; the only endless animation is the loading spinner of a tab), then their own sheet (the small windows use `../theme/tokens.css`). `npm run ui:build` copies the theme into the built interface.

**Text on the pattern.** `check-theme` computes the worst case: the pattern color at its own opacity over the whole surface (`--gp-bg`, `--gp-surface`, `--gp-raised`), in both themes. Text and secondary text and the accent must stay at 4.5:1 and the control border, the ink and the coral at 3:1 on top of it, and the opacity must stay under 8 %.

**Shapes.** Sticker buttons (`.btn`, `.btn-primary`, `.btn-danger`) have a 1.5 px `--gp-ink` outline, `--gp-shadow-sticker` and `--gp-radius-fin-sm`; on press the shadow goes and the button moves 2 px (`transform`). Secondary, ghost and icon buttons stay flat. The native controls (checkboxes, radios, scrollbars, fields) are light or dark with the theme (`color-scheme`) and take `--gp-accent` (`accent-color`).

## Rule: no raw value

Outside `tokens.css`, a stylesheet or an inline style never writes a color, a radius or a shadow, and never uses a variable that does not start with `--gp-` (`@font-face` blocks are ignored, and `@keyframes` blocks may not hold a raw color). Write `var(--gp-accent)`, not `#2dd4bf`. Spacing, sizes and fonts also come from the tokens.

`node tools/check-theme.js` enforces it on every CSS and HTML file of the repository (a new file is checked at once) and checks the contrast of the token pairs (text 4.5:1, borders and focus ring 3:1) for both themes, and that the light block redefines every color token. It runs as `node tools/check-theme.js` with the unit tests of `tests/unit/theme.test.js`, and `tests/e2e/theme.spec.js` compares the rendered styles of every component across pages.

## Tokens

Colors (surfaces, from the darkest):

| Token | Use |
|---|---|
| `--gp-bg` | Page background |
| `--gp-surface` | Cards, fields |
| `--gp-raised` | Secondary buttons, hovered rows, badges |
| `--gp-border` | Quiet separators |
| `--gp-border-strong` | Borders of controls (3:1 on every surface) |
| `--gp-text` | Main text |
| `--gp-text-2` | Secondary text |
| `--gp-accent` | Accent, primary button, focus ring |
| `--gp-on-accent` | Text on the accent |
| `--gp-danger` | Error text |
| `--gp-danger-bg` | Destructive button |
| `--gp-on-danger` | Text on the destructive button |
| `--gp-success` | Success text |
| `--gp-ink` | Outline and offset shadow of the sticker buttons (3:1 on every surface) |
| `--gp-coral` | Decoration and active-tab marker, never the only carrier of meaning (3:1 on every surface) |
| `--gp-sun` | Highlight and "new" dot background |
| `--gp-on-sun` | Text on the sun color (4.5:1) |
| `--gp-private-bg` | Tab bar of a private window (plum, under the scale pattern) |
| `--gp-private-badge` | Background of the "Private" label |
| `--gp-on-private` | Text of the "Private" label |

States (translucent layers drawn over any surface):

| Token | Use |
|---|---|
| `--gp-hover` | Pointer over a control |
| `--gp-hover-solid` | Pointer over a filled button (teal, red): a darker layer, because a lighter one hardly shows on the dark theme accent |
| `--gp-pressed` | Control being pressed |
| `--gp-selected` | Selected row, toggled icon button |
| `--gp-disabled-opacity` | Opacity of a disabled control |

Type:

| Token | Use |
|---|---|
| `--gp-font` | Text font stack: Figtree (embedded), then `system-ui` if the file is missing |
| `--gp-font-brand` | The *Guppy* wordmark: Sora (embedded), then `system-ui` |
| `--gp-font-display` | Heading font stack: Fraunces (embedded), then Georgia and `serif` |
| `--gp-text-xs` | 12 px: badges, table headings |
| `--gp-text-sm` | 13 px: buttons, status |
| `--gp-text-md` | 14 px: body, fields |
| `--gp-text-lg` | 16 px: card titles |
| `--gp-text-xl` | 20 px: dialog titles |
| `--gp-text-2xl` | 28 px: page titles |
| `--gp-weight-normal` | Regular weight |
| `--gp-weight-strong` | Buttons, titles |
| `--gp-leading` | Line height |

Space, shape, depth and motion:

| Token | Use |
|---|---|
| `--gp-space-1`, `--gp-space-2`, `--gp-space-3`, `--gp-space-4`, `--gp-space-5`, `--gp-space-6`, `--gp-space-7` | 4, 8, 12, 16, 24, 32, 48 px |
| `--gp-radius-sm` | Small corners (6 px) |
| `--gp-radius-md` | Tabs, code blocks and list rows (10 px) |
| `--gp-radius-pill` | Fields, badges, secondary and icon buttons |
| `--gp-radius-fin` | "Fin" corners (large radius, small one at the bottom left): cards, dialogs and welcome choices |
| `--gp-radius-fin-sm` | The same corners at button scale (10 px and 3 px): sticker buttons, which a large radius would turn into pills |
| `--gp-shadow-raised` | Menus, hovered cards |
| `--gp-shadow-float` | Floating windows |
| `--gp-shadow-sticker` | Solid 2 px offset shadow of the sticker buttons; it flattens when pressed |
| `--gp-logo-1` | Start of the logo gradient (sun) |
| `--gp-logo-2` | Middle of the logo gradient (coral) |
| `--gp-logo-3` | End of the logo gradient and the eye of the fish |
| `--gp-logo-fish` | Body of the fish in the logo, the same in both themes |
| `--gp-scales` | Surface pattern, `none` in both themes (the scale pattern was removed: it looked like grain); an SVG `data:` image put back must stay under 8 % opacity; use it through `.scales` (the page needs `img-src data:`) |
| `--gp-duration` | Transition length |
| `--gp-duration-enter` | Length of the entrance animations of `motion.css` (cards, new tab, bookmark star), 200 ms at most |
| `--gp-duration-flow` | Length of the liquid slide of a selection (settings), skipped when the system asks for reduced motion |
| `--gp-ease` | Transition curve |
| `--gp-focus-width` | Focus ring thickness |
| `--gp-focus-offset` | Gap between control and focus ring |
| `--gp-control-sm` | Compact control height (32 px) |
| `--gp-control-md` | Standard control height (38 px) |
| `--gp-page-width` | Width of the content column of a page |
| `--gp-split-bar` | Line of the divider between the two panes of the split view |
| `--gp-split-bar-hover` | The same line when hovered or dragged |
| `--gp-split-active` | Strip segment of the active pane (split view) |
| `--gp-split-idle` | Strip segment of the other pane (split view) |
| `--gp-clip-toast-bg` | Background of the Harpon confirmation toast |
| `--gp-clip-toast-text` | Text of the Harpon confirmation toast |
| `--gp-qr-paper` | Background of the page QR code, white in every theme so phones can read it |
| `--gp-qr-ink` | Squares of the page QR code |
| `--gp-clip-bg` | Background of the floating Harpon panel |
| `--gp-clip-text` | Text of the floating Harpon panel |
| `--gp-clip-border` | Border of the floating Harpon panel |

Reading view (`guppy://reader`). The normal set only references the tokens above, so it follows the theme; the high-contrast set (`data-reader-contrast="high"` on `<html>`, in both themes) has its own values (white on black in the dark theme, black on white in the light one, saturated links), and its text pairs reach 7:1. `check-theme` checks text, secondary text and links on the background (and on the code background) at 4.5:1 in the normal sets and 7:1 in the high-contrast sets, in both themes; `reader.css` uses only `var(--gp-*)`. The size is the only token set by the page (`reader.js`); the user's choice is described in [READER.md](READER.md).

| Token | Use |
|---|---|
| `--gp-paper` | Warm paper colour of the reading view in the light theme (the page background in the dark one) |
| `--gp-reader-bg` | Background of the reading view, the paper colour by default |
| `--gp-reader-text` | Article text |
| `--gp-reader-text-2` | Secondary text: byline, captions, quotations |
| `--gp-reader-link` | Links (always underlined) |
| `--gp-reader-link-visited` | Visited links |
| `--gp-reader-border` | Table borders, rules and the bar below the title |
| `--gp-reader-quote-bar` | Bar at the start of a quotation |
| `--gp-reader-code-bg` | Background of code |
| `--gp-reader-focus` | Focus ring in the reading view |
| `--gp-reader-measure` | Width of the text column (52ch) |
| `--gp-reader-leading` | Line height of the article (1.7) |
| `--gp-reader-size` | Font size of the article (18 px, set by the page) |
| `--gp-reader-margin` | Side margin of the page |

## Components

Each component has the same look, hover, pressed, focus and disabled states everywhere.

| Class | What it is |
|---|---|
| `.btn` | Default button on a raised background (sticker: ink outline, offset shadow, fin corners) |
| `.btn-primary` | The one main action of a view (accent, sticker) |
| `.btn-secondary` | Outlined button |
| `.btn-danger` | Destructive action (sticker) |
| `.btn-ghost` | Button with no background until hovered |
| `.btn-icon` | Round icon button; `aria-pressed="true"` shows it as toggled |
| `.btn-sm` | Compact size of any button |
| `.field` | Text field, number field or select |
| `.field-sm` | Compact field |
| `.check` | Checkbox |
| `.check-row` | A checkbox with its label, as one clickable row |
| `.card` | Surface that groups content (fin corners) |
| `.scales` | Puts the `--gp-scales` pattern on any surface |
| `.card-title` | Title of a card |
| `.list-row` | Row of a list; `aria-selected="true"` selects it |
| `.table` | Table with a quiet header |
| `.badge` | Small label |
| `.dialog` | Frame of a dialog or of a small window |
| `.dialog-title` | Title of a dialog |
| `.dialog-actions` | Right-aligned row of the dialog buttons |
| `.status` | Line for a result message |
| `.status-ok` | Result message in success color |
| `.status-error` | Result message in error color |
| `.sr-only` | Text for screen readers only |

The sheet also holds the thin scrollbar, the reduced-motion rule (animations off) and the forced-colors rule (system colors and a visible outline).

## Adding a component

1. Write it in `components.css` with tokens only, for every state: default, `:hover`, `:active`, `:focus-visible` (the shared ring), disabled and, if it can be selected, `[aria-selected="true"]`. Exclude disabled controls with `:not(:disabled):not([aria-disabled="true"])` as the buttons do.
2. Add it to the forced-colors block if it draws a border.
3. List it in the table above: `tests/unit/theme.test.js` fails when a class of `components.css` or a token of `tokens.css` is missing from this document.
4. Use it in a page, then add its rendered styles to the comparison in `tests/e2e/theme.spec.js` and run `node --test tests/e2e/theme.spec.js`.

A new token follows the same path: add it to `tokens.css`, to the tables above, and if it is a color give it a value in both the `:root` and the `:root[data-theme="light"]` blocks and put the pairs it must pass in `PAIRS` of `tools/check-theme.js`.

## Screenshots

The images of the README (`docs/screenshots/`) are made by the real application: `node tools/capture-readme.js` rebuilds the test build if needed, fills a throwaway profile and writes the four pictures. Run it again after any visual change.

## Capturing the interface

`tests/e2e/theme-captures.spec.js` opens the window, the nine internal pages and the small windows in each theme and saves one PNG per surface under `CAPTURE_DIR` (default: the test output folder, in `captures/<CAPTURE_SET>/`). `docs/screenshots/before/` holds the set taken before the Lagon redesign, and `python tools/make-sheet.py shrink 96 <png...>`, `python tools/make-sheet.py compare <out> <before sheet> <after sheet>` (side-by-side board; prints the share of pixels of the two sheets that differ by more than 8 on a channel, the gray gutters they share left out) and `python tools/make-sheet.py share <light|dark> docs/screenshots/before/<theme>-*.png` (share of pixels whose color changed by more than 8 on a channel; `docs/screenshots/after/` is the set taken after M297) / `python tools/make-sheet.py sheet <out> <columns> <tile width> <png...>` reduce the files and build the contact sheets.

## Fonts

Sora (the wordmark, weight 700), Fraunces (headings) and Figtree (text) are `woff2` files, latin subset, under the SIL Open Font License (`src/theme/fonts/`, licences next to them, credits in `docs/CREDITS.md`). `src/theme/fonts.css` declares them with flat `url()` (`font-display: swap`); the UI build copies the files next to the stylesheet, so the window and every `guppy://` page load them from their own origin (`font-src 'self'`, plus `img-src data:` in the small windows for the scale pattern).
