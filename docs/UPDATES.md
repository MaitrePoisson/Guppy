# Automatic updates

Guppy uses [electron-updater](https://www.electron.build/auto-update). Updates apply to the **installed or unpacked Windows build** only: running from source (`npm start`) never updates.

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

## Test without a release: `tools/test-update.js`

`node tools/test-update.js` (after `npm run dist:dir`) starts `tools/update-server.js` on a free port and runs the packaged app (`dist/win-unpacked/Guppy.exe`) against it with:

- `GUPPY_UPDATE_URL=http://127.0.0.1:<port>`: replaces the update feed;
- `GUPPY_UPDATE_DELAY_MS=3000`: shortens the first check; only honoured together with `GUPPY_UPDATE_URL`, and then whole packages are downloaded (no blockmap needed);
- `LOCALAPPDATA` and `--user-data-dir` inside `.update-test/` (the `guppy-updater` cache never leaves the project).

It checks: newer version downloaded, sha512 verified, state `ready`; forged package (other bytes, same sha512) rejected with state `error`; same or lower version ignored; unreachable server without crash; `autoUpdate=false` sends no request. The update is never installed (the app is killed, not quit).

Limit: the positive path with a correctly signed package (accepted) needs a certificate Windows trusts and cannot be tested here; check it by hand (TEST_GUIDE 23). The full check also runs the interface tests with a fake updater (`GUPPY_TEST_UPDATER=fake`, ignored by a packaged build).

## The Tauri build

The Tauri build uses `tauri-plugin-updater`. A background thread wakes the state machine (`updater.rs`) every 250 ms: the first check runs 30 s after start, then every 6 hours. The plugin reads `latest.json` from the endpoint set in `src-tauri/tauri.conf.json` (`GUPPY_UPDATE_URL` overrides it for tests: https anywhere, plain http only towards this computer), downloads the installer and verifies its minisign signature against the public key of the same file. Nothing is installed by itself: the toolbar button "Restart to update" asks for a confirmation, then runs the installer and restarts. A missing release (HTTP 404) means "up to date", never an error. With the setting off there is no button and no network request.
