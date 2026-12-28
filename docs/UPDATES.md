# Automatic updates

Guppy updates itself with [`tauri-plugin-updater`](https://v2.tauri.app/plugin/updater/): a signed `latest.json` feed and a minisign signature on every installer. Updates apply to the **installed Windows build** only: running from source or from the portable zip never updates. `electron-updater` is gone from the product; it only survives on the installed Guppy 1.2.0 (Electron), which the bridge in [Upgrading from 1.2.0](#upgrading-from-120-electron) replaces by the Tauri build.

## How it works

1. 30 seconds after start, then every 6 hours, Guppy asks the update server for the newest version. Two checks never run at once. A background thread wakes the state machine (`src-tauri/src/updater/`) every 250 ms.
2. A newer version is downloaded in the background and its minisign signature is verified against the public key built into the application. The toolbar button shows *Update available*, then *Downloading N%*; it stays hidden while nothing is happening.
3. When the download is complete the button says *Restart to update*. Clicking it asks for confirmation, then runs the installer and restarts Guppy on the new version. Closing Guppy without clicking installs nothing. While the installer is being launched the state is `installing` and the button reads *Installing…* (`aria-disabled`, announced once in the live region): a second click, or a second `update_install`, is refused with `false`, not as an error. The downloaded package stays in memory during the install (it is borrowed, never taken), so when the plugin reports a failure the state is `error` of kind `install` for a minute with the version kept, then goes back to `ready` and the install can be tried again; the old version keeps running. **Limit**: on Windows `Update::install` starts the NSIS installer and then exits the application, so only a failure before or at the launch (signature check, installer not started) comes back as an `install` error; if the NSIS installer itself fails, nothing comes back, Guppy is already closed and the installed version stays the old one.
4. A failed check or download shows *Update failed* for a minute; the tooltip and the screen-reader announcement give the cause in plain words, chosen by `kind` (for example *No connection: Guppy will try again later*, *The update could not be verified and was not installed*), then the raw detail on a second line (an unknown `kind` reads as `other`); the next scheduled check tries again. A scheduled check that comes due while the error is shown waits for it to leave the screen (it runs right after, never cutting the minute short). Nothing loops. Every failure is typed from the plugin's error variant, never from its text: `offline`, `timeout`, `server`, `signature`, `interrupted`, `install`, `other` (the state carries it as `kind`). A missing release means "up to date", never an error. The plugin treats any non-2xx answer of the feed as "no release" (a 500 included), so a feed answering 500 also reads as "up to date"; only the package download reports a non-2xx answer, as `server`.

5. Every check carries a run number. Turning the automatic updates off during a check, a download or with an update ready abandons the run: the state becomes *disabled*, the downloaded package is dropped and the background task is cancelled (otherwise the download would finish unseen); any late result of that run is ignored. Turning them back on checks again at the next tick (within 250 ms) instead of waiting for 6 hours.

6. Nothing waits for ever. A check is limited to 20 seconds (the updater's `timeout`) and a download to 15 minutes (`Update.timeout`, set explicitly before `download`: the plugin does not copy the builder's delay to the `Update`). As a safety net the state machine abandons any *checking* run older than its delay plus 10 seconds, and any *available* or *downloading* run older than 15 minutes plus 10 seconds: the task is cancelled, the run number moves on (a late result is ignored) and the failure is a `timeout`, so the next check can start. The age of a run comes from the clock of the last 250 ms tick, so it can be 250 ms short; the 10 seconds absorb it. In a test build, `GUPPY_TEST_UPDATE_TIMEOUT_MS` (with a valid `GUPPY_UPDATE_URL`) shortens both delays.
7. A check made by the schedule (30 seconds after start, every 6 hours) that fails with `offline` or `timeout` is silent: the state goes back to *idle*, no banner, and Guppy tries again 15 minutes later, 3 times at most, then waits for the 6-hour rhythm; a success clears the count. Any other failure (`server`, `signature`, `interrupted`, `other`) shows the banner as before. A check asked by the user (`update_check`) shows every failure and never retries.

User data in `%APPDATA%\org.guppy.browser` is kept.

## Reference

The code is in `src-tauri/src/updater/`: `machine.rs` (the state machine and its schedule), `failure.rs` (the typed failures), `config.rs` (delays, feed address), `app_feed.rs` (the Tauri plugin), `model.rs` (the state sent to the windows) and `mod.rs` (the 250 ms thread and the `update:state` event).

### States

| `status` | Meaning | Button | Leaves when |
| --- | --- | --- | --- |
| `idle` | Nothing to show (never checked, up to date, or a silent failure) | hidden | the next check |
| `checking` | Asking the feed | hidden (*Checking…* in Settings) | answer, failure or the 20 s limit |
| `available` | A newer version exists, the download starts | *Update available* | the download starts at once |
| `downloading` | Package being downloaded and verified (`progress`, 0-100) | *Downloading N%* | complete, failure or the 15 minute limit |
| `ready` | Verified package kept in memory | *Restart to update* | a click, or the option turned off |
| `installing` | The installer is being launched | *Installing…* (disabled) | the application exits, or the install fails |
| `error` | A check, download or install failed (`kind`, `error`) | *Update failed* | 60 seconds later (back to `ready` after a failed install) |
| `disabled` | *Check for updates automatically* is off, or the build is not an installed one | hidden | the option turned on |

The state also carries `version` (the new version), `error` (the raw detail) and `checkedAt`.

### Errors

| `kind` | Cause | Shown in the banner |
| --- | --- | --- |
| `offline` | No connection to the feed or to the package (connect failure) | in a manual check only |
| `timeout` | No answer within the limit | in a manual check only |
| `server` | The package download answered a non-2xx status | yes |
| `signature` | The minisign signature does not verify | yes |
| `interrupted` | The body was cut or unreadable during the download | yes |
| `install` | The plugin refused or could not start the install | yes, then back to `ready` |
| `other` | Anything else, and any `kind` the page does not know | yes |

### Delays

| What | Value |
| --- | --- |
| First check after start | 30 seconds |
| Between two scheduled checks | 6 hours |
| Check limit | 20 seconds |
| Download limit | 15 minutes |
| Safety net on top of the limit | 10 seconds |
| Error shown | 60 seconds |
| Retry after a silent failure | 15 minutes, 3 times at most |
| Tick of the state machine | 250 ms |

### Retry rules

- A scheduled check that fails with `offline` or `timeout` is silent (state `idle`) and starts again 15 minutes later, 3 times at most; after the third the 6-hour rhythm resumes and a success clears the count.
- Any other failure of a scheduled check shows the banner and is not retried before the next scheduled check.
- A failed install returns to `ready` after the error is shown, and clicking again retries it with the same package.
- A missing release, and a feed answering any non-2xx status, is "up to date", never an error.

### Manual check

**Settings** -> *Updates* -> **Check now** (`update_check`) starts a check at once and never waits for the schedule. It is refused, with the current state unchanged, while a check, a download or an install is under way or while the option is off, and also while an update is available or ready (the button is `aria-disabled`, not `disabled`, so keyboard focus is kept). Unlike a scheduled check it shows every failure, `offline` and `timeout` included, and never retries. The status line under the button reads: checking, *Up to date, checked HH:MM* (from `checkedAt`), *Update N available*, *Downloading N%*, *Restart to update*, *Installing…*, *Updates are turned off*, or *Update failed: * followed by the plain-words cause. The line is not announced while the percentage moves (`aria-live` is `off` during a download). It follows `update:state`, so a check started from another window shows up here too.

### Rolling back

There is no downgrade and no second copy of the application. What can be undone is the **package**: a failed check, download or verification keeps the running version untouched and drops the package; a failed install keeps the verified package in memory and returns to `ready`. Once the installer is running nothing comes back (see the limit in step 3 above): on Windows the NSIS installer replaces the files after Guppy has exited, so an installer that fails half way leaves what NSIS leaves. Installing the previous `GuppySetup.exe` over it is the recovery.

### What is not protected

- A release feed that answers 500 reads as "up to date", so a broken server hides an update instead of reporting a problem (the plugin hides the status).
- The first Tauri build rests on https and on the GitHub account for people coming from 1.2.0 (sha512 only); see the bridge below.
- An attacker who holds the signing key, or who can change the public key in `tauri.conf.json` of a build the user already trusts, can publish a package that is accepted. Nothing detects a feed that simply stops publishing.
- Closing Guppy while an update is `ready` installs nothing: the package lives in memory only and is downloaded again at the next start.
- Nothing protects against two copies of Guppy installed side by side, or an install run while another one is still running.

### Why these choices

- **State in Rust, not in the pages**: every window and the Settings page must show the same thing at once, and a window opened later must not wait for an event it missed.
- **Typed failures, never matched on text**: the plugin's messages are not a contract; the variant of its error is.
- **Run numbers**: a result that arrives after the option was turned off or after a time-out must not bring back a button the user no longer wants.
- **Silent retries for `offline` and `timeout`**: a laptop that wakes up without a network must not greet the user with an error, but a manual check must always answer.
- **`installing` and a package that is borrowed**: a double click must not install twice, and a failure must not lose a download of several megabytes.
- **Time limits at two levels**: the HTTP limit is the normal way out; the state machine's limit exists because a stuck connection must never leave `checking` for ever (it would block every later check until the restart).
- **No comments in the code**: this repository bans them, so the reasons are here.

## Turning it off

**Settings** (`guppy://settings`) -> *Updates* -> untick *Check for updates automatically*. It takes effect at once: the button disappears, no request is sent, *Check now* is disabled and the status line reads "Updates are turned off". The setting is `autoUpdate` in `settings.json` (`true` by default).

## Where updates come from

- **GitHub Releases (default)**: `plugins.updater.endpoints` in `src-tauri/tauri.conf.json` points to `https://github.com/MaitrePoisson/Guppy/releases/latest/download/latest.json`.
- **Generic server**: set `GUPPY_UPDATE_URL` in the environment of the running app, the full address of a `latest.json` (https anywhere; plain http only towards this computer, for tests). The installer named by the feed must be reachable from it.

## Security

- **Integrity and origin**: the installer is accepted only when its minisign signature, written in `latest.json`, verifies against the public key of `tauri.conf.json`. A package with other bytes, signed by another key, or with a forged signature comment is rejected (state *Update failed*, nothing kept, `update_install` refused).
- Only a version **higher** than the running one is offered; the same or a lower version is ignored.
- The renderer can only read the state and ask to check or install: the update URL and the files are never given by a page.
- The minisign signature is independent of the Authenticode signature of the executable (see [SIGNING.md](SIGNING.md)): an unsigned build still verifies every update.

## The signing key

Every update is signed with a minisign key pair. The **public** key is in `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`) and ships inside every build; the **private** key never enters the repository.

```
set TAURI_SIGNING_PRIVATE_KEY_PASSWORD=<a long password>
node tools/make-update-key.js --out <folder outside the repository>/guppy-update.key
```

The tool runs `tauri signer generate`, refuses to write inside the repository or over an existing key, and writes the public key into `tauri.conf.json` (commit that file). The private key and its password are never in the repository, and **backing them up is the owner's job**: keep the key file **and** its password in a password manager and in a second backup, because without both no update can ever be published again (see [Lost key or rotation](#lost-key-or-rotation)). `--no-config` generates a key without touching `tauri.conf.json` (the tests use throwaway keys this way).

## Publishing a release

State of 1.5.0 (1.4.0 was tagged locally but never published, so 1.5.0 carries its changes): published on 2026-12-23 as the [v1.5.0 release](https://github.com/MaitrePoisson/Guppy/releases/tag/v1.5.0) (not a draft, marked Latest) with `GuppySetup.exe` and `Guppy-win-x64.zip`. The installer is not signed with the update key, so no `latest.json` or `latest.yml` is attached yet: adding them is the owner's step (steps 2 to 4 below, with the key and its password, then `gh release upload v1.5.0`). 1.3.0 was published as a plain release without `latest.json`.

### In short

This is the procedure of the rule *A release at every milestone* in [CONTRIBUTING.md](../CONTRIBUTING.md#a-release-at-every-milestone): every finished milestone ends with it.

```
npm run release:bump -- X.Y.Z      # 1. Version in the 6 version files; CHANGELOG and CHANGELOG.fr "Unreleased" move under "## [X.Y.Z]"; then commit
npm run deliver                    # 2. GuppySetup.exe and Guppy-win-x64.zip in deliverable/
npm run release:publish -- --dry-run   # 3. shows the tag, the notes and the gh commands, changes nothing
npm run release:publish            # 4. creates and pushes the tag if needed, then the GitHub release with the files
```

`tools/publish-release.js` takes the version from `package.json`, the notes from the `## [X.Y.Z]` sections of `CHANGELOG.md` (shown under *English*) and `CHANGELOG.fr.md` (under the French heading), and the files present in `deliverable/` (`GuppySetup.exe`, `Guppy-win-x64.zip`, `latest.json`, `latest.yml`, `GuppySetup.exe.sig`); their SHA-256 (`name  hash`, one per line) end the notes. It needs `gh auth status` to be logged in. Run again, it updates the existing release (notes, files with `--clobber`) instead of failing. It refuses a tag that differs from `v<version>` of `package.json`.

Without the script, `git push origin vX.Y.Z` (an annotated tag on the release commit) is enough: `.github/workflows/release.yml` creates the release with the notes of the CHANGELOG and checks that the tag matches the version. It builds nothing and uploads no file, so add the files afterwards with `npm run release:publish` or `gh release upload vX.Y.Z deliverable/GuppySetup.exe deliverable/Guppy-win-x64.zip`. A tag already pushed can be published from the Actions tab (*Release*, *Run workflow*, field `tag`).

**Why releases used to be missing**: a tag is not a release. Pushing `v1.5.0` only creates a tag; GitHub shows nothing under *Releases* until a release is created for it, and that was a manual command with no script or workflow behind it. Both now exist, so a pushed tag no longer ends without a release.

**What stays with the owner**: the minisign private key and its password (never in the repository nor in CI, so the workflow cannot sign). A release published without them has no `latest.json`, so installed 1.3.0 or later copies see no update. To add it: steps 2 and 3 below, then `gh release upload vX.Y.Z deliverable/latest.json deliverable/latest.yml --clobber`.

### Step by step with the signing key

1. Raise the version in `src-tauri/tauri.conf.json` and `package.json`.
2. Build the installer with the private key in the environment: `TAURI_SIGNING_PRIVATE_KEY` (the key text or its file path) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Next to `GuppySetup.exe` this produces `GuppySetup.exe.sig`. For an installer built without the key, sign it by hand: `npx tauri signer sign -f <key file> GuppySetup.exe`.
3. Write the feeds: `node tools/make-update-feed.js GuppySetup.exe --notes release-notes.md`. It first checks the signature against the public key in `tauri.conf.json` and refuses to write anything if it does not match, then writes next to the installer:
   - `latest.json`: `version`, `notes`, `pub_date` and `platforms.windows-x86_64.{signature,url}` for `tauri-plugin-updater`. The url points to the release asset (`--base-url` changes it);
   - `latest.yml`: a bridge file only, the same version in the format read by `electron-updater`, with the sha512 (base64), size and `path` of the same installer. Guppy 1.2.0 (Electron) reads this file to replace itself with the Tauri build.
4. Create the GitHub release tagged `v<version>` and upload **three assets**: `GuppySetup.exe`, `latest.json` and `latest.yml`. `latest.json` is what the Tauri build reads; keep `latest.yml` published for as long as a 1.2.0 install may exist.

`tools/update-server.js` serves both feeds for a trial: `node tools/update-server.js <version> GuppySetup.exe --sig GuppySetup.exe.sig` (add `--tamper` to send the installer with one byte changed: the updater must refuse it). To fail on purpose: `--status <code>` answers both feeds with that code, `--package-status <code>` the installer, `--hang` never answers a feed, `--truncate` promises the whole installer and cuts the body, `--bad-signature` serves a signature that is not one (`startUpdateServer` takes the same options as `status`, `packageStatus`, `hang`, `truncate`, `badSignature`). It is covered by `tests/unit/update-feed.test.js`, which also checks that the signature of a modified installer, of another key or with a forged comment is refused and that no tracked file holds a private key.

## Lost key or rotation

- **Rotation (key still available)**: generate the new pair, publish **one** release signed with the **old** key that contains the new public key in `tauri.conf.json`; installs accept it with the old key and from then on only trust the new one. Later releases are signed with the new key only.
- **Lost or leaked key**: installed copies cannot be updated any more (they only trust the old public key, and a leaked key lets anybody sign an update). Generate a new pair, ship it in a new installer and ask users to download it by hand from the releases page. Do this at once for a leaked key and remove the old releases.

## Testing an update end to end: `tools/test-update.js`

`node tools/test-update.js` (or `npm run test:update`) needs no release and no real key. It builds two test installers from the working tree, `Guppy_<version>` (the current version) and the next patch version, each with a throwaway minisign key as public key and `dangerousInsecureTransportProtocol` so that a local http feed is accepted. The builds go into `src-tauri/target/ut-<version>/` (seeded from `release/`, so only the app crate is compiled), the real key is never read. The next-version installer is signed with `tauri signer sign` and served by `tools/update-server.js` on a free port. The current-version installer is installed silently in a temporary folder and run with `GUPPY_UPDATE_URL=<server>/latest.json` and `GUPPY_UPDATE_DELAY_MS=3000`. It checks:

- an installer with one byte changed, and one signed by another key: state `error`, never `ready`, `update_install` refused, installed version unchanged;
- the same or a lower version: state `idle`, installer never requested;
- the next version: state `ready`, then closing the app installs nothing (the installed `Guppy.exe` keeps its version);
- after `update_install`: the installed `Guppy.exe` and the uninstall entry are the new version, there is still one entry, the profile is kept.

Like `tools/test-installer.js` it writes to HKCU and the Start Menu, so it refuses to run when Guppy is already installed, and removes everything at the end.

## Failures against a real local server: `tests/e2e/update-failures.spec.js`

The spec runs the application with the real plugin (not `GUPPY_TEST_UPDATER=fake`), `GUPPY_UPDATE_DELAY_MS=500` and `GUPPY_TEST_UPDATE_TIMEOUT_MS=1500` against `tools/update-server.js` set to fail. It checks that, in the background, a 404 or a 500 on the feed (the plugin reads a 5xx on the check as "no version"), a closed port and a silent server all end as `idle` with no error; that a manual check on a closed port is `error` / `offline`, on a silent server `error` / `timeout` in under 10 s (and a second manual check starts again, no more stuck check); that an installer served as a 500, with a cut body or with a wrong signature is `error` / `server`, `interrupted` or `signature`, never `ready`, and `update_install` is refused; that the same or a lower version is `idle` and the installer is never requested; and that no process is left behind. The closed-port case uses a 6 s delay because Windows takes about 2 s to refuse a connection, which a 1.5 s delay would report as a timeout.

## One update state for every window

The update state lives in Rust (`src-tauri/src/updater/`), not in a page. Each window asks for it when its toolbar loads (`update_get`) and then follows `update:state`, which is sent to every window: *Update available*, *Downloading N%* and *Restart to update* appear in all of them at once, and a window opened later shows the current state straight away. The confirmation and `update_install` can be started from any window; the installer closes the whole application. `tests/e2e/update-ui.spec.js` checks the states and the shared button, and `tests/e2e/full-journey.spec.js` checks it again with a moved tab and a relaunch.

## What the Settings page may do

`update_get` and `update_check` are reachable from the toolbar and from `guppy://` pages (scope `page` in `src-tauri/commands.txt`); `update_install` stays toolbar-only, and an ordinary web page has none of the three (`security.rs`, `tests/e2e/security.spec.js`). `update:state` is also sent to the tabs: a `guppy://` page follows it with `guppyInternal.update.onState`. The state holds `checkedAt`, the wall-clock time in milliseconds since 1970 (`SystemTime`, never the monotonic clock of the scheduler) of the last check that reached the server, whether or not an update was found; a failure keeps the previous value and it is absent before the first check. `tests/e2e/update-ui.spec.js` checks the page.

## Compared with the single-file model

A common recipe for self-updating tools is a single executable that downloads the next executable from GitHub Releases, checks a `SHA256SUMS.txt`, and then lets the new file replace the old one. Guppy is not one file: it is installed by an NSIS installer, so it keeps the same principle (the new version installs the new version, no server of its own, nothing changes when a step fails) with the parts of the Tauri updater instead.

| Requirement of the model | In Guppy |
| --- | --- |
| Read the latest published version, no account | `latest.json` of the latest GitHub release; see [Where updates come from](#where-updates-come-from). |
| First check shortly after start, then regularly | 30 seconds after start, then every 6 hours. |
| Numeric version comparison, only newer offered | The plugin compares versions as semantic versions: `1.100.0` is offered to `1.16.0` and `1.9.0` is not (`tests/e2e/update-failures.spec.js`). Drafts and pre-releases are never `latest`. |
| 15 second limit, network failure harmless | 20 seconds for a check, 15 minutes for a download; a failure in the background is silent and retried; see [Delays](#delays). |
| Option to turn it off, manual check | *Check for updates automatically* and *Check now* in Settings. |
| Size, checksum and start-up test of the download | The minisign signature of the installer replaces the SHA-256 sum: it proves the origin as well as the content, and a missing or wrong signature is refused. Guppy applies no size limit (the plugin has none). |
| Atomic replacement, rollback if it fails | The installer replaces the files after Guppy exits; a failure before that keeps the old version and the package; see [Rolling back](#rolling-back). |
| Always reopen the application | The installer restarts Guppy; if it cannot, the old version stays installed. |
| User data never touched | `%APPDATA%\org.guppy.browser` is kept (`tools/test-update.js` checks the profile after a real update). |
| Clean up after the update | The package lives in memory, so there is no download folder and no `.old` file to remove. |
| A second launch (double click) | A second launch hands over to the running window (single-instance lock). |
| Running from the sources, a second update | A build that is not installed is `disabled`; a second `update_install` is refused. |
| Fixed names of the published files | `GuppySetup.exe`, `Guppy-win-x64.zip`, `latest.json`, `latest.yml` and `GuppySetup.exe.sig`, written by `npm run deliver` and uploaded by `npm run release:publish`; their SHA-256 are in the release notes. `tests/unit/publish-release.test.js` fails if one of these names changes. |
| Workflow triggered by a `v*` tag, no release if a test fails | `.github/workflows/release.yml` first runs `npm test` on Windows and only then (`needs: tests`) checks the tag against the version and creates the release; the installer is built and signed on the owner's computer, because the signing key never leaves it. |
| Test with a local fake server | `tools/update-server.js` with `tools/test-update.js` (a real update to the new version) and `tests/e2e/update-failures.spec.js` (every failure). |

Not provided: Linux and macOS builds (Guppy is a Windows browser), `SHA256SUMS.txt` and build attestation (the signature covers the same ground, and nothing in the application verifies an attestation), and a package-manager command (Guppy is not distributed by one).

## Upgrading from 1.2.0 (Electron)

This section is a bridge, kept only while a 1.2.0 install may exist (retire the bridge at the first patch release after no 1.2.0 install is expected any more; the maintainer decides.). An installed Guppy 1.2.0 is the Electron build. It knows nothing about `latest.json`: it reads `latest.yml` from the GitHub release (`electron-updater`), downloads the installer that file names and runs it with `/S --updated` (installed when Guppy is closed) or `/S --updated --force-run` (the button *Restart to update*). The Tauri installer is that installer, so publishing it with a `latest.yml` is all that is needed:

- `latest.yml` must stay published, with the same name for the installer (`GuppySetup.exe`), for as long as a 1.2.0 install may exist. Its `version` must be higher than 1.2.0; the sha512 and size are those of the Tauri installer (`tools/make-update-feed.js` writes them).
- The Tauri installer ignores `--updated`, reuses the folder of the Electron install, removes the Electron uninstaller and its registry keys, and keeps `%APPDATA%\Guppy` (see [MIGRATION.md](MIGRATION.md)). With `--force-run` it starts the new app, as an Electron installer does.
- The release has no `GuppySetup.exe.blockmap` for the Tauri installer: `electron-updater` of the 1.2.0 install then downloads the whole file (4 MiB) instead of a differential update.
- Nothing is signed by Authenticode, so a 1.2.0 install checks the sha512 only: the integrity of the first Tauri build rests on https and on the GitHub account. From the Tauri build on, every update also needs the minisign signature.

`node tools/test-update-bridge.js` checks it with the real installers (`dist/GuppySetup.exe` from `npm run installer` and `dist-tauri/GuppySetup.exe`) and a local `latest.yml`: Guppy 1.2.0 is installed, run on a throwaway profile, downloads the update, and then (1) is closed: the Tauri build replaces it in the same folder with one uninstall entry, the same shortcuts and `%APPDATA%\Guppy` unchanged, and nothing starts by itself; (2) *Restart to update* is used: the Tauri app starts again and has copied `bookmarks.json` into `%APPDATA%\org.guppy.browser` (deleted at the end; the test refuses to run when that folder, an install or a shortcut already exists).
