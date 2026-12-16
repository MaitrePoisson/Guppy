# Automatic updates (draft)

Guppy checks for a newer release 30 seconds after start and every 6 hours, downloads it in the background and installs it when the app is closed; the toolbar button "Restart to update" installs it at once. The setting "Check for updates automatically" (`guppy://settings`) turns all of this off.

## Test without a release: `tools/test-update.js`

`node tools/test-update.js` (after `npm run dist:dir`) starts `tools/update-server.js` on a free port and runs the packaged app (`dist/win-unpacked/Guppy.exe`) against it with:

- `GUPPY_UPDATE_URL=http://127.0.0.1:<port>`: replaces the update feed (https anywhere, plain http only towards this computer);
- `GUPPY_UPDATE_DELAY_MS=3000`: shortens the first check; only honoured together with `GUPPY_UPDATE_URL`, and then whole packages are downloaded (no blockmap needed);
- `LOCALAPPDATA` and `--user-data-dir` inside `.update-test/` (the `guppy-updater` cache never leaves the project).

It checks: newer version downloaded, sha512 verified, state `ready`; forged package (other bytes, same sha512) rejected with state `error`; same or lower version ignored; unreachable server without crash; `autoUpdate=false` sends no request. The update is never installed (the app is killed, not quit).

`node tools/update-server.js <version> <package file> [port]` serves a `latest.yml` (electron-builder format) and the package by hand.

## Signature check (`publisherName`)

`GUPPY_PUBLISHER_NAME` (certificate subject name, comma-separated for several) given at build time is written as `publisherName` into `resources/app-update.yml`; the updater then refuses a package whose Authenticode signature is not by that publisher. A signed build without it uses the name of its own certificate; an unsigned build has none. Covered by `tests/unit/update-publisher.test.js` and `tools/test-signing.js`.

Limit: the positive path (a correctly signed package accepted) needs a certificate Windows trusts and cannot be tested here; check it by hand (TEST_GUIDE 23).
