# Dashboard

The home page holds three panels, *Blocker*, *Memory* and *Notes*, opened from the buttons at its bottom; they are called cards below. This document explains the memory method, the commands behind the cards and what they promise about privacy.

## Memory method

How the home page's "Memory" card measures the memory of each tab on WebView2. The method was tried on real windows (five tabs of different weight, a cross-origin iframe, two duplicated addresses, a second profile running at the same time).

## Method

1. **Processes.** `ICoreWebView2Environment13::GetProcessExtendedInfos` (reached from any webview of the window with `ICoreWebView2_2::Environment`) lists every process of the WebView2 environment: browser, GPU, utilities and renderers. Each entry has a process id, a kind and the frames the process hosts (`AssociatedFrameInfos`: address, frame id, `ParentFrameInfo`).
2. **Tab of a process.** A tab owns the renderer whose top-level frame (no parent) has the address of the tab. A frame with a parent (a cross-origin iframe lives in its own renderer) belongs to the tab of the top-level frame found by following `ParentFrameInfo` up. The shell renderer (`tauri.localhost`, the tab bar and menus) belongs to no tab.
3. **Memory of a process.** `GetProcessMemoryInfo` with `PROCESS_MEMORY_COUNTERS_EX`, field `PrivateUsage` (private bytes). The working set is not used: Chromium trims the working set of hidden renderers to 2-6 MB whatever they hold, so it hides the real cost of a background tab (a 130 MB tab showed 2 MB of working set).
4. **Total.** The sum of private bytes of every process listed by the environment (browser, GPU, utilities and renderers). The environment is the one of this profile, so another Guppy running at the same time is never counted: the two lists of process ids were disjoint in the test. The Guppy host process itself is not a WebView2 process and is not included.

## What is exact and what is approximate

| Value | Status |
| --- | --- |
| Process id, kind, memory of a process | Exact |
| Tab with a unique address | Exact: one renderer per tab, even for the same site (observed with 5 tabs) |
| Cross-origin iframe of a tab | Exact: counted in the tab through the parent chain |
| Two tabs with the same address | Approximate: the frames are told apart only by their frame ids, which grow in tab creation order. The tabs are paired in that order and flagged "approx." |
| Several tabs in one renderer (Chromium shares renderers when it is under process pressure) | Approximate: the memory of the process is split in equal shares between the tabs, flagged "approx." |
| Total | Exact for WebView2 processes; the shell renderer, GPU and browser processes are in the total but in no tab, so the total is higher than the sum of the tabs |

The frame id of a tab's top-level frame is not exposed by the bindings in use (`ICoreWebView2_20::FrameId` is missing from webview2-com 0.39), which is why same-address tabs cannot be told apart exactly.

## What a sleeping tab does

A sleeping tab (`discard.rs`) loses its webview: its renderer process exits and is no longer listed. It counts for 0 bytes. In the test, one sleeping heavy tab removed a 130 MB renderer, and the sum of all processes fell from 653 MB to 284 MB when four of five tabs went to sleep. The active tab is never put to sleep and keeps its memory (it dropped from 130 to 90 MB by itself after a garbage collection).

## Limits

- Only the environment of the calling window is sampled. Private windows were not measured.
- A process that exits between the list and the memory call gets no memory and is skipped.
- The call is asynchronous (a completion handler on the main thread): the sample must be requested without blocking the main thread.

## The `dashboard_memory` command

Called from an internal page (`window.guppyInternal.dashboard.memory()`), it samples the environment of the calling window and answers `{ total, approximate, tabs }`:

- `total`: private bytes of every WebView2 process of the profile (browser, GPU, utilities, renderers, the shell renderer).
- `tabs`: every tab of the calling window, heaviest first (ties by tab id), as `{ id, title, url, bytes, active, discarded, approx }`. A sleeping tab has 0 bytes. `approx` is true for a tab that shares its renderer or its address with another tab.
- `approximate`: true when at least one tab with memory is flagged `approx`.

The pairing is done on the address: each tab webview gives its own `Source`, each frame gives the address of its top-level frame. Roots with the same address are paired with the tabs of that address in creation order. The sum of the tabs never exceeds `total`.

## The `dashboard_sleep_all` command

Called from an internal page (`window.guppyInternal.dashboard.sleepAll()`), it puts to sleep every tab of the calling window that the automatic sweep would put to sleep with a zero delay (`discard::sweep_window`, the same path as the palette action) and answers their number. The active tab, the tabs of a split view, and the tabs that are loading or downloading are spared; a second call right after answers 0. The memory of a sleeping tab is 0 bytes in `dashboard_memory`.

## The `notes_get` and `notes_set` commands

Called from an internal page (`window.guppyInternal.notes.get()` and `notes.set(text)`), they read and write the single plain-text note of the home page, kept in `notes.json` in the profile (atomic write of the shared JSON store). `notes_set` refuses a text longer than 20,000 characters with the error `note too long (max 20000 characters)` and leaves the saved note unchanged. A missing or corrupt file reads as an empty note. The text is never logged.

## The `dashboard_blocker` command

Called from an internal page (`window.guppyInternal.dashboard.blocker()`), it answers `{ session: { blocked, savedBytes }, total: { blocked, savedBytes, since } }`. `session` counts since launch, `total` since the first launch (`blockstats.json`, written at most every 5 seconds and at exit), `since` is the Unix time of the first count.

**Bandwidth is an estimate.** A blocked request is never downloaded, so its size is unknown: each one is counted for a fixed size by type (`blockstats::saved_bytes`: document or frame 50 KB, script or font 30 KB, image 40 KB, style sheet 20 KB, media 200 KB, XHR 5 KB, other 10 KB). The page shows the figure with a `≈`.

## Privacy: nothing leaves the machine

The home page and its cards only talk to the application over its internal commands. The page's content security policy allows `'self'` only, no request goes to another origin (a test reloads the page, uses every control and lists the requests), the notes and the counters are plain files in the profile folder (the counters hold numbers only, never a host or an address; blocks in private windows are counted too, as a number), and the notes text is never written to the log. A web page cannot call any of these commands (`security.rs` refuses them: tested for `notes_get`, `notes_set`, `dashboard_blocker`, `dashboard_memory`, `dashboard_sleep_all`).

## Known limits of the page

- The *Total* of the Memory card is the whole WebView2 environment (browser, GPU and shell processes included), so it is larger than the sum of the rows. Only the tabs of the window that shows the page are listed.
- The bandwidth figure is rounded to two significant digits because it is an estimate.
- The note is read again when the page becomes visible again and nothing is being typed; two home pages open at once can still overwrite each other's last edit.

- The page refreshes every 3 seconds, paused while the page reports itself hidden. WebView2 does not report a hidden webview as hidden, so a home page open in a background tab keeps refreshing; the cost is one small call per refresh.
- The notes limit is counted in characters by the page (UTF-16 units, `maxlength`) and in code points by the application: the page is the stricter of the two.
