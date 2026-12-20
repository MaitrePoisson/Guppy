# Automatic updates

The shipped build (1.2.0) uses [electron-updater](https://www.electron.build/auto-update); the Tauri build, described in [The Tauri build](#the-tauri-build), uses `tauri-plugin-updater` and is complete (check, download, signature, install, bridge from 1.2.0). The sections up to "Test without a release" describe the Electron build. Updates apply to the **installed or unpacked Windows build** only: running from source (`npm start`) never updates.

## How it works

1. 30 seconds after start, then every 6 hours, Guppy asks the update server for the newest version. Two checks never run at once.
2. A newer version is downloaded in the background. The toolbar button shows *Update available*, then *Downloading N%*; it stays hidden while nothing is happening.
3. When the download is complete the button says *Restart to update*. Clicking it asks for confirmation, then restarts Guppy on the new version. Otherwise the update is installed when Guppy quits.
4. A failed check or download shows *Update failed* (details in the tooltip) for a minute; the next scheduled check tries again. Nothing loops.

User data in `%APPDATA%\Guppy` is kept.

## Turning it off

**Settings** (`guppy://settings`) → *Updates* → untick *Check for updates automatically*. It takes effect at once: the button disappears and no request is sent. The setting is `autoUpdate` in `settings.json` (`true` by default).

## Where updates come from

- **GitHub Releases (default)**: `electron-builder.yml` publishes to `MaitrePoisson/Guppy`. Publishing a release means uploading `GuppySetup.exe` **and** `latest.yml` (written next to the installer by `npm run installer`) as release assets, with the release tagged with the version of `package.json`.
- **Generic server**: set `GUPPY_UPDATE_URL` in the environment of the running app (https anywhere; plain http only towards this computer, for tests). The folder at that URL must contain `latest.yml` and the installer it names:

  ```yaml
  version: 1.2.0
  files:
    - url: GuppySetup.exe
      sha512: <base64 sha512 of GuppySetup.exe>
      size: 123456789
  path: GuppySetup.exe
  sha512: <same value>
  releaseDate: '2026-12-16T00:00:00.000Z'
  ```

  Copy `latest.yml` and the installer produced by the build; do not edit the hash by hand. `node tools/update-server.js <version> <package file> [port]` serves such a folder for a quick local trial. Any static file host works.

## Security

- **Integrity**: the downloaded file's sha512 must match the one in `latest.yml`; a package with other bytes is rejected (state *Update failed*, nothing kept).
- **Origin**: a signed build also checks the package's Authenticode signature against `publisherName` (see below). Together with https for the update URL, this is what stops a tampered server from installing code.
- Only a version **higher** than the running one is offered; the same or a lower version is ignored.
- The renderer can only read the state and ask to check or install: the update URL and the files are never given by a page.

## Signature check (`publisherName`)

`GUPPY_PUBLISHER_NAME` (certificate subject name, comma-separated for several) given at build time is written as `publisherName` into `resources/app-update.yml`; the updater then refuses a package whose Authenticode signature is not by that publisher. A signed build without it uses the name of its own certificate; an unsigned build has none and checks only the sha512. See [SIGNING.md](SIGNING.md). Covered by `tests/unit/update-publisher.test.js` and `tools/test-signing.js`.

## Test without a release (Electron build): `tools/test-update-electron.js`

`node tools/test-update-electron.js` (after `npm run dist:dir`) starts `tools/update-server.js` on a free port and runs the packaged app (`dist/win-unpacked/Guppy.exe`) against it with:

- `GUPPY_UPDATE_URL=http://127.0.0.1:<port>`: replaces the update feed;
- `GUPPY_UPDATE_DELAY_MS=3000`: shortens the first check; only honoured together with `GUPPY_UPDATE_URL`, and then whole packages are downloaded (no blockmap needed);
- `LOCALAPPDATA` and `--user-data-dir` inside `.update-test/` (the `guppy-updater` cache never leaves the project).

It checks: newer version downloaded, sha512 verified, state `ready`; forged package (other bytes, same sha512) rejected with state `error`; same or lower version ignored; unreachable server without crash; `autoUpdate=false` sends no request. The update is never installed (the app is killed, not quit).

Limit: the positive path with a correctly signed package (accepted) needs a certificate Windows trusts and cannot be tested here; check it by hand (TEST_GUIDE 23). The full check also runs the interface tests with a fake updater (`GUPPY_TEST_UPDATER=fake`, ignored by a packaged build).

## The Tauri build

The Tauri build uses `tauri-plugin-updater`. A background thread wakes the state machine (`updater.rs`) every 250 ms: the first check runs 30 s after start, then every 6 hours. The plugin reads `latest.json` from the endpoint set in `src-tauri/tauri.conf.json` (`GUPPY_UPDATE_URL` overrides it for tests: https anywhere, plain http only towards this computer), downloads the installer and verifies its minisign signature against the public key of the same file. Nothing is installed by itself: the toolbar button "Restart to update" asks for a confirmation, then runs the installer and restarts. A missing release (HTTP 404) means "up to date", never an error. With the setting off there is no button and no network request.

### The signing key

Every update is signed with a minisign key pair. The **public** key is in `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`) and ships inside every build; the **private** key never enters the repository.

```
set TAURI_SIGNING_PRIVATE_KEY_PASSWORD=<a long password>
node tools/make-update-key.js --out <folder outside the repository>/guppy-update.key
```

The tool runs `tauri signer generate`, refuses to write inside the repository or over an existing key, and writes the public key into `tauri.conf.json` (commit that file). Keep the private key file **and** its password in a password manager and in a second backup: without both, no update can be published. `--no-config` generates a key without touching `tauri.conf.json` (the tests use throwaway keys this way).

### Publishing a release

1. Raise the version in `src-tauri/tauri.conf.json` and `package.json`.
2. Build the installer with the private key in the environment: `TAURI_SIGNING_PRIVATE_KEY` (the key text or its file path) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Next to `GuppySetup.exe` this produces `GuppySetup.exe.sig`. For an installer built without the key, sign it by hand: `npx tauri signer sign -f <key file> GuppySetup.exe`.
3. Write the two feeds: `node tools/make-update-feed.js GuppySetup.exe --notes release-notes.md`. It first checks the signature against the public key in `tauri.conf.json` and refuses to write anything if it does not match, then writes next to the installer:
   - `latest.json`: `version`, `notes`, `pub_date` and `platforms.windows-x86_64.{signature,url}` for `tauri-plugin-updater`. The url points to the release asset (`--base-url` changes it);
   - `latest.yml`: the same version for `electron-updater`, with the sha512 (base64), size and `path` of the same installer. Guppy 1.2.0 (Electron) reads this file to replace itself with the Tauri build.
4. Create the GitHub release tagged `v<version>` and upload **three assets**: `GuppySetup.exe`, `latest.json` and `latest.yml`. Keep `latest.yml` published for as long as a 1.2.0 install may exist.

`tools/update-server.js` serves both feeds for a trial: `node tools/update-server.js <version> GuppySetup.exe --sig GuppySetup.exe.sig` (add `--tamper` to send the installer with one byte changed: the updater must refuse it). It is covered by `tests/unit/update-feed.test.js`, which also checks that the signature of a modified installer, of another key or with a forged comment is refused and that no tracked file holds a private key.

### Lost key or rotation

- **Rotation (key still available)**: generate the new pair, publish **one** release signed with the **old** key that contains the new public key in `tauri.conf.json`; installs accept it with the old key and from then on only trust the new one. Later releases are signed with the new key only.
- **Lost or leaked key**: installed copies cannot be updated any more (they only trust the old public key, and a leaked key lets anybody sign an update). Generate a new pair, ship it in a new installer and ask users to download it by hand from the releases page. Do this at once for a leaked key and remove the old releases.

### Testing an update end to end: `tools/test-update.js`

`node tools/test-update.js` (or `npm run test:update`) needs no release and no real key. It builds two test installers from the working tree, `Guppy_<version>` (the current version) and the next patch version, each with a throwaway minisign key as public key and `dangerousInsecureTransportProtocol` so that a local http feed is accepted. The builds go into `src-tauri/target/ut-<version>/` (seeded from `release/`, so only the app crate is compiled), the real key is never read. The next-version installer is signed with `tauri signer sign` and served by `tools/update-server.js` on a free port. The current-version installer is installed silently in a temporary folder and run with `GUPPY_UPDATE_URL=<server>/latest.json` and `GUPPY_UPDATE_DELAY_MS=3000`. It checks:

- an installer with one byte changed, and one signed by another key: state `error`, never `ready`, `update_install` refused, installed version unchanged;
- the same or a lower version: state `idle`, installer never requested;
- the next version: state `ready`, then closing the app installs nothing (the installed `Guppy.exe` keeps its version);
- after `update_install`: the installed `Guppy.exe` and the uninstall entry are the new version, there is still one entry, the profile is kept.

Like `tools/test-installer.js` it writes to HKCU and the Start Menu, so it refuses to run when Guppy is already installed, and removes everything at the end.

### One update state for every window

The update state lives in Rust (`updater.rs`), not in a page. Each window asks for it when its toolbar loads (`update_get`) and then follows `update:state`, which is sent to every window: *Update available*, *Downloading N%* and *Restart to update* appear in all of them at once, and a window opened later shows the current state straight away. The confirmation and `update_install` can be started from any window; the installer closes the whole application. `tests/tauri/update-ui.spec.js` checks the states and the shared button, and `tests/tauri/full-journey.spec.js` checks it again with a moved tab and a relaunch.

## Upgrading from 1.2.0 (Electron)

An installed Guppy 1.2.0 is the Electron build. It knows nothing about `latest.json`: it reads `latest.yml` from the GitHub release (`electron-updater`), downloads the installer that file names and runs it with `/S --updated` (installed when Guppy is closed) or `/S --updated --force-run` (the button *Restart to update*). The Tauri installer is that installer, so publishing it with a `latest.yml` is all that is needed:

- `latest.yml` must stay published, with the same name for the installer (`GuppySetup.exe`), for as long as a 1.2.0 install may exist. Its `version` must be higher than 1.2.0; the sha512 and size are those of the Tauri installer (`tools/make-update-feed.js` writes them).
- The Tauri installer ignores `--updated`, reuses the folder of the Electron install, removes the Electron uninstaller and its registry keys, and keeps `%APPDATA%\Guppy` (see [MIGRATION.md](MIGRATION.md)). With `--force-run` it starts the new app, as an Electron installer does.
- The release has no `GuppySetup.exe.blockmap` for the Tauri installer: electron-updater then downloads the whole file (4 MB) instead of a differential update.
- Nothing is signed by Authenticode, so a 1.2.0 install checks the sha512 only: the integrity of the first Tauri build rests on https and on the GitHub account. From the Tauri build on, every update also needs the minisign signature.

`node tools/test-update-bridge.js` checks it with the real installers (`dist/GuppySetup.exe` from `npm run installer` and `dist-tauri/GuppySetup.exe`) and a local `latest.yml`: Guppy 1.2.0 is installed, run on a throwaway profile, downloads the update, and then (1) is closed: the Tauri build replaces it in the same folder with one uninstall entry, the same shortcuts and `%APPDATA%\Guppy` unchanged, and nothing starts by itself; (2) *Restart to update* is used: the Tauri app starts again and has copied `bookmarks.json` into `%APPDATA%\org.guppy.browser` (deleted at the end; the test refuses to run when that folder, an install or a shortcut already exists).
