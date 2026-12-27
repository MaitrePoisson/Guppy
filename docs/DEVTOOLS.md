# Guppy Inspector

A compact panel for the questions a web developer asks ten times a day: what did this page load, what did it log, how heavy is it, and which of it did the ad blocker stop. It opens with `F12`, sits under the page (or to its right) and never covers it: the page shrinks to make room. The full Chromium DevTools stay one click away for everything else.

This document explains what each tab measures, the limits of the panel, how the domain rules of the ad blocker work and what the panel promises about privacy.

## Opening and moving it

| Action | Gesture |
| --- | --- |
| Open or close the Inspector | `F12`, the ⋮ menu (**Inspector**) or the palette (**Inspect with Guppy**); `Esc` or the ✕ button closes it |
| Native Developer Tools | `Ctrl+Shift+I`, or **Full DevTools** in the panel header |
| Dock below or to the right | the dock button in the header |
| Resize | drag the 6 px handle on the page side; focus it and press the arrow keys across the panel (`↑` / `↓` at the bottom, `←` / `→` on the right), or press `Alt+↑` / `Alt+↓` inside the panel: 24 px per press |

The Inspector belongs to a window and follows its active tab: switching tab moves the inspection to the new tab and empties the logs. Defaults: 280 px high at the bottom, 400 px wide on the right. Minimums: 140 px at the bottom, 280 px on the right. The page always keeps at least 160 px of height (bottom dock) or 320 px of width (right dock); when the window is too small for both, the Inspector stays open but hidden until there is room. A page in HTML full screen covers the window and the panel is not shown over it.

The last dock and the last sizes are kept in `devtools.json` of the profile and reused by new windows. A private window starts from the defaults and keeps its choices in memory only.

## Network

Every HTTP request of the page (WebSocket and EventSource connections are not listed), assembled from the browser's own network events: method, status, type (document, script, style, image, font, XHR, media, other), transfer size (*(cache)* when the answer came from the cache or a service worker: no transfer is measured), duration and the verdict of the ad blocker (*Allowed* or *Blocked*, text and colour; hover the badge for the kind of rule). A blocked request has no status (—) and is not listed under *Errors*. Rows are focusable: `Enter` shows the rule behind the verdict. URLs show the domain in bold and the path dimmed. Filters: all, blocked, errors, scripts, XHR, plus a search field on the URL or the domain (`Esc` clears it). **Clear** empties the table.

- The table keeps the last **500** requests; older ones leave. A URL is cut at 2,048 characters.
- The log restarts at each navigation of the tab (not on a `#fragment` or `pushState` change).
- A request that Guppy blocked before it left the browser is listed as *Blocked*, with the reason: a rule of yours, or a line of a filter list. Click a row to read the rule: the list line that matched, your rule, the exception, the site you exempted, or the fact that the blocker is off.
- A request that failed (network error, refused connection) shows *Failed* in the verdict column.

## Console

What the page writes with `console.log`, `info`, `warn` and `error`, and the uncaught exceptions, with the source file and line and the time. The level is shown by an icon as well as by colour. Filters: all, errors, warnings, logs.

- The console keeps the last **500** messages and says so when it dropped older ones; a message is cut at 2,000 characters. It survives a navigation of the same tab.
- The line at the bottom (`>`) evaluates JavaScript in the page: `Enter` runs it, `↑` / `↓` walk through the last 50 expressions. The expression is limited to 10,000 characters, the result too; a promise is awaited, and an evaluation that runs longer than 5 seconds is cut. The expression is evaluated in the page itself, as a user gesture, so treat it as you would the page's own console.

## Budget

A summary of what the page cost since its last navigation: total weight, number of requests, trackers blocked, third-party domains, and a table of the top domains by weight with a proportional bar.

- Weight, requests, blockers and domains are **cumulative**: they keep counting after the Network table reached its 500 lines. They add up the transfer sizes the browser reports, so responses served from the cache count for 0.
- A *third-party* domain is one whose registrable domain differs from the page's.
- *Tab memory* is an **approximation**: the memory of the tab's renderer process, read from WebView2's process list (the method is described in [DASHBOARD.md](DASHBOARD.md)) and sampled every 3 seconds, only while the Budget tab is on screen.

## Block and allow a domain

Each row of the Network tab has a **Block domain** button (or **Allow** once a verdict is set), visible on hover and on focus. It adds a rule of yours to the ad blocker:

- A rule covers the domain and its subdomains; the most specific rule wins (*Allow* `a.com` with *Block* `b.a.com` blocks `b.a.com` and allows the rest of `a.com`). At most **200** domains per list (blocked, allowed).
- Order of decisions: the ad blocker off for the whole browser lets everything through (your rules are then ignored); a site you exempted in the settings; a domain you allowed; a domain you blocked (counted as a blocked request); finally the filter lists. So *Allow* beats a filter list and *Block* beats nothing but your own exemptions.
- A rule only applies to sub-resources: the page you navigate to always loads, as with the lists. Reload the page to see the effect on what it already loaded.
- Only a domain that appears in the Network log of the window can be given a rule.
- Rules are kept in `domain-rules.json` of the profile. A private window never writes it: its rules live in memory, apply to that window only and are forgotten when it closes. A damaged file is set aside as `domain-rules.json.bak` and the browser starts without rules.

## Limits

- The panel does not show the DOM, the styles, the storage, the performance timeline, request headers or bodies, and has no debugger or breakpoints. For these, **Full DevTools** (or `Ctrl+Shift+I`) opens the native tools on the same tab.
- It cannot inspect `guppy://` pages (*Not available on Guppy pages*), a sleeping tab (open it again first) or a page that crashed (reload it). A new empty tab (`about:blank`) can be inspected.
- The Console shows a short preview of objects (two levels, 100 characters per value) and applies `%s %d %i %f %o %O %c`; it does not expand objects or group repeated messages. Evaluated lines are echoed with `>`; a `let` or `const` cannot be declared twice.
- The Network log and the Budget start again at each navigation; the Console keeps its messages.
- Opening the Inspector does not slow the page when it is closed: it subscribes to six browser events when it opens and releases them all when it closes; counters and the memory sampler stop with it.

## Privacy

- Nothing leaves the machine: no request, no log line, no statistic is sent anywhere.
- The logs live in memory only and are lost when the tab changes, the panel closes or Guppy quits. The profile keeps three small things: the dock and sizes (`devtools.json`), your domain rules (`domain-rules.json`), and nothing about the pages inspected.
- A private window keeps nothing on disk: neither the dock, nor the sizes, nor the rules.
- The panel is an internal view: a web page cannot open it, read it or call its commands (`devtools_snapshot`, `devtools_view`, `devtools_set_dock`, `devtools_resize`, `devtools_clear`, `devtools_eval`, `devtools_domain_rule`, `devtools_explain`, `devtools_open_native`, `devtools_close`); each one is refused to any caller other than the panel of the same window, and the inspected tab is the one Guppy bound, never an identifier sent by the panel.

## Where it lives

- `src-tauri/src/devtools/`: `model.rs` (sizes, geometry, request and console assembly, caps), `state.rs` (state per window, `devtools.json`), `network.rs`, `console.rs`, `ram.rs`, `relay.rs` (batched events to the panel, at most one per 200 ms and per kind), `mod.rs` (open, close, tab change, commands).
- `src-tauri/src/webview2/cdp.rs`: subscription to the browser's events and calls (Windows only).
- `src-tauri/src/adblock.rs`: your domain rules and the explanation of a verdict.
- `src/devtools/`: the panel's page, styles and scripts. Texts are in `src/i18n/locales/` (keys `devtools.*`).
- Tests: `cargo test -- devtools adblock`, and the end-to-end specs `devtools`, `devtools-ui`, `devtools-adblock` and `devtools-robustness` in `tests/e2e/`.
