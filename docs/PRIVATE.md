# Private browsing

## Moving tabs

- A tab never crosses between a private window and a normal window: dragging it, `tabs_adopt` and the "Move to window" menu all refuse it, and a private window lists no destination windows.
- Private tabs are never adopted by another window either, because each private window has its own profile and a profile is deleted with its window.
- "Move to new window" on a private tab opens a new private window with a fresh profile and rebuilds the tab there from its address. The page is reloaded and cookies and site storage are not carried over. No warning is shown.
- "Duplicate", links opened in a new tab and `window.open` from a private tab open in the same private window.

## Looking private

- A private window sets `data-private="true"` on `<html>`, shows a "Private" label at the right of the tab bar, tints the tab bar with the `--gp-private-*` tokens and ends its title with "— Private browsing". A normal window shows none of them. Heights stay 36 / 44 / 32 px.

## What is and is not saved

- Not saved, erased with the window: history, cookies, site storage and cache (each private window has its own profile), the list of downloads, saved logins for HTTP authentication, zoom levels and site permissions decided in the window. The session saved for the next start never holds a private tab.
- Saved on purpose: the downloaded file stays where the user chose it, and bookmarks are shared with the normal windows. A bookmark added from a private window is written to `bookmarks.json` with its address and shows at once in the normal windows. The `guppy://private` page says so.
- A private download has no entry in the downloads list and no progress. Closing its window, or quitting, cancels it and removes the partial file.
- `Ctrl+N` and "New window" from a private window open another private window; `Ctrl+Shift+N` opens one from anywhere.
- `guppy://history` and `guppy://downloads` stay empty in a private window.

## Limits

- Not hidden: the sites visited, the network and DNS, the employer or school still see the visits.
- The profile folder of a closed private window can stay on disk until the application quits (the browser process keeps it open); a crash leaves it until the next start, which sweeps it. Between quitting and the next start, the browser state file keeps the name and the time of use of the last private profile, never an address or site data.
