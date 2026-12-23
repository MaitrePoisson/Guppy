# Private browsing

## Moving tabs

- A tab never crosses between a private window and a normal window: dragging it, `tabs_adopt` and the "Move to window" menu all refuse it, and a private window lists no destination windows.
- Private tabs are never adopted by another window either, because each private window has its own profile and a profile is deleted with its window.
- "Move to new window" on a private tab opens a new private window with a fresh profile and rebuilds the tab there from its address. The page is reloaded and cookies and site storage are not carried over. No warning is shown.
- "Duplicate", links opened in a new tab and `window.open` from a private tab open in the same private window.

## Looking private

- A private window sets `data-private="true"` on `<html>`, shows a "Private" label at the right of the tab bar, tints the tab bar with the `--gp-private-*` tokens and ends its title with "— Private browsing". A normal window shows none of them. Heights stay 36 / 44 / 32 px.
