# Contributing to Guppy

Thanks for your interest in Guppy. Contributions of all sizes are welcome: bug reports, ideas, documentation and code.

## Reporting a bug or suggesting a feature

Open an issue at <https://github.com/MaitrePoisson/Guppy/issues>.

- **Bug**: describe what you did, what you expected and what happened. Add your OS, the Guppy version and any error message.
- **Feature**: explain the problem you want to solve before the solution. Guppy aims to stay small and minimalist, so please open an issue and discuss larger changes before writing code.

To report a security vulnerability, do **not** open a public issue: follow [SECURITY.md](SECURITY.md).

## Local setup

Guppy runs on Windows 10 or 11 (64-bit). You need git, [Node.js](https://nodejs.org/) 20 or later, [Rust](https://www.rust-lang.org/tools/install) 1.92 or later with the MSVC toolchain (Visual Studio Build Tools, "Desktop development with C++") and the [WebView2 runtime](https://developer.microsoft.com/microsoft-edge/webview2/).

```bash
git clone https://github.com/MaitrePoisson/Guppy.git
cd Guppy
npm install
npm start
```

The first `npm start` compiles the Rust dependencies (a few minutes). See [README.md](README.md) for the features, the project layout and the packaging commands.

## Project layout

- `src-tauri/`: the Rust back end (Tauri 2, WebView2). `src/` holds one module per feature (`src/updater/` is a folder: state machine, typed failures, configuration and the plugin feed, with their unit tests); `capabilities/` says which webview may call what; `commands.txt` lists every command, and `cargo test` fails when a command is registered in `lib.rs` and missing there (or the other way round). A new command that a web page must never reach goes in no capability.
- `index.html`, `renderer.js`, `styles.css`, `tauri-bridge.js`: the interface (tab bar and toolbar). `src/internal/`, `src/find/`, `src/split/`, `src/palette/`, `src/auth/`: the `guppy://` pages and the overlays. `src/reader/`: the script that extracts the article from a page (the reading page itself is `src/internal/reader.*`, see `docs/READER.md`). `src/i18n/`: the texts.
- `tests/unit/`, `tests/e2e/`, `tests/helpers/`, `tests/fixtures/`: the tests; `tools/`: build, signing, update, measurement and repository-check scripts.

## Code style and tests

- The interface is plain JavaScript (no framework; `npm run ui:build` only copies files) and the back end is Rust. Match the style of the surrounding code and keep changes small and focused.
- **No comments**: the code, the stylesheets, the pages and the configuration files carry no comment at all (`node tools/check-no-comments.js` fails otherwise). Name things so that the code explains itself, and put the reasons in the commit message or in `docs/`. `node tools/strip-comments.js <files>` removes the comments of a file.
- **Theme**: colors, sizes, radii and shadows come from `src/theme/tokens.css` and the shared components of `components.css`, never from a raw value in a page's own sheet (`node tools/check-theme.js` fails otherwise). See [docs/THEME.md](docs/THEME.md) for the tokens, the components and how to add one.
- **English only**: every text of the repository is in English, except `src/i18n/locales/` (`node tools/check-english.js`).
- **No Electron**: the repository no longer depends on it; `node tools/check-no-electron.js` allows the word only in the documents and tools that explain the move from 1.2.0.
- Add or update tests with every behavior change. Unit tests live in `tests/unit` and use the built-in `node --test` runner. End-to-end tests live in `tests/e2e` and drive the real application (built with the `e2e` feature, which adds `test_*` commands) with Playwright over the WebView2 debugging port; Rust unit tests sit in the `#[cfg(test)]` modules of `src-tauri/src/`.
- Run the three suites before opening a pull request:

```bash
npm test                                          # unit tests
cargo test --manifest-path src-tauri/Cargo.toml   # Rust unit tests
npm run test:e2e                                  # end-to-end tests (opens the app window)
```

## Adding a language

Every text shown to the user lives in `src/i18n/locales/<code>.json`: flat dictionaries (`"key": "text"`, `{name}` for parameters). `en.json` is the reference and the fallback. To add, say, Spanish (`es`):

1. Copy `src/i18n/locales/en.json` to `src/i18n/locales/es.json` and translate the values. Keep every key and every `{parameter}` unchanged; a missing key shows the English text.
2. In `src/i18n/i18n.js`, add `{ code: 'es', name: 'Español', messages: require('./locales/es.json') }` to `SUPPORTED` (the language's own name: it is what the choice list shows).
3. Run `npm test`: the parity tests check that the new file has exactly the keys and parameters of `en.json`, and that every key used in the code exists.
4. The repository is English-only: `node tools/check-english.js` (part of the full check) rejects French text everywhere except `src/i18n/locales/`, so your file is exempt automatically; no other file may hold translated text.
5. Run `npm run test:e2e` and look at the welcome page and the settings page in your language (long texts at 600×400 must not overflow).

### Texts of the newer surfaces

Every text of the bookmarks bar and manager, the downloads page, the HTTP sign-in dialog, the tab context menu and the update button is a key of `src/i18n/locales/*.json` with a prefix per surface: `bookmarksBar.*`, `bookmarks.*`, `downloads.*`, `auth.*`, `update.*`, `settings.update.*`, `menu.*`. Never write a user-visible string in the code, and never build a sentence by gluing keys: use one key with `{name}` parameters, since word order differs between languages. Texts that can appear in a tooltip (`title`) or a live region (`aria-live`) must follow the language even while their element is hidden. `tests/e2e/i18n-leaks.spec.js` visits each of these surfaces in every state (progress, error, confirmation dialog…) in both languages and fails on a text of the wrong language: when you add a state, add it to that visit.

Release documentation lives in `docs/SIGNING.md` and `docs/UPDATES.md` (publishing a release: `npm run release:publish`, or push a `vX.Y.Z` tag for the workflow); update them with any change to the build variables (`CSC_LINK`, `CSC_KEY_PASSWORD`, `TAURI_SIGNING_PRIVATE_KEY`, `GUPPY_UPDATE_URL`). Never commit a certificate, a password, a token or the minisign private key: the pull request must not contain any `.pfx` / `.p12` / `.pem` / `.key` file.

Private browsing (`src-tauri/src/private.rs`, the window kinds in `src-tauri/src/windows.rs`) must never write anything about a private window to disk: read `docs/PRIVATE.md` before touching history, downloads, permissions, zoom, authentication or session code, and keep the `private`, `private-disk` and `private-review` e2e specs green.

## A release at every milestone

Important rule for the developer: **every finished milestone is pushed as a release, with no exception, before the next milestone starts.**

- **When**: a milestone is finished when its features are implemented and the checks (build, `npm test`, `npm run test:e2e`, `cargo test`) pass. A milestone whose commit changes no file tracked by git (documents kept outside the repository only) has nothing to release.
- **Version number**: Semantic Versioning, always increasing from the last tag: a minor version (`v1.6.0`, `v1.7.0`) when users see a change, a patch version (`v1.6.1`) otherwise (documentation, tooling, tests).
- **Steps**: `npm run release:bump -- X.Y.Z` (the version files, the README badge and the CHANGELOG), `npm run deliver` when the application code changed, commit `[CHORE] Release - Publish version X.Y.Z`, `npm run release:publish` (annotated tag `vX.Y.Z`, GitHub release with the CHANGELOG notes, installers and SHA-256 sums), then `git push origin main`. [docs/UPDATES.md](docs/UPDATES.md#publishing-a-release) has the details and the checks.
- **Notes**: the short description of the release is the `## [X.Y.Z]` section of `CHANGELOG.md` and its French twin in `CHANGELOG.fr.md` (same bullets); write both as part of the milestone. The release text shows English, then French, then the SHA-256 of the attached files.
- **If it fails** (no remote, missing authentication, `gh` refused): say so clearly (`BLOCKERS.md`, a task for the owner), never skip the rule silently, and do not start the next milestone until the release exists.
- **Autonomous builds**: when a request is built milestone by milestone by the automated builder, the release comes out once, after the last milestone of the request, and its notes gather everything under `[Unreleased]`; nothing is published between milestones.
- The rule starts with version 1.6.0: the earlier milestones are covered by the tags `v1.1.0` to `v1.5.0`.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Make your change, with its tests and any documentation update.
3. Make sure `npm test`, `cargo test` and `npm run test:e2e` pass.
4. Open a pull request that explains what changes and why, and links the related issue.

Keep each pull request to one topic, and expect a review with possible requests for changes.

## Commit messages

Each commit subject follows this format, in at most 72 characters:

```
[TYPE] Scope - Imperative description
```

`TYPE` is one of:

| Type | Use for |
| --- | --- |
| `FEAT` | a new feature |
| `FIX` | a bug fix |
| `STYLE` | look and feel, formatting, no logic change |
| `REFACTOR` | code restructuring with no behavior change |
| `CHORE` | maintenance, tooling, dependencies, release |
| `DOCS` | documentation only |
| `TEST` | tests only, no change to the product |

Example: `[FIX] Tabs - Keep the active tab when closing a neighbour`.

## License

By contributing, you agree that your contributions are released under the [Guppy license](LICENSE) (source-available, non-commercial), and that Maître Poisson may use them under it.
