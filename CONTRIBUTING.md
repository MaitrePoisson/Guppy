# Contributing to Guppy

Thanks for your interest in Guppy. Contributions of all sizes are welcome: bug reports, ideas, documentation and code.

## Reporting a bug or suggesting a feature

Open an issue at <https://github.com/MaitrePoisson/Guppy/issues>.

- **Bug**: describe what you did, what you expected and what happened. Add your OS, the Guppy version and any error message.
- **Feature**: explain the problem you want to solve before the solution. Guppy aims to stay small and minimalist, so please open an issue and discuss larger changes before writing code.

To report a security vulnerability, do **not** open a public issue: follow [SECURITY.md](SECURITY.md).

## Local setup

You need [Node.js](https://nodejs.org/) 20 or later and git.

```bash
git clone https://github.com/MaitrePoisson/Guppy.git
cd Guppy
npm install
npm start
```

See [README.md](README.md) for the features, the project layout and the packaging commands.

## Code style and tests

- The code is plain JavaScript (CommonJS: `require` / `module.exports`), with no build step. Match the style of the surrounding code and keep changes small and focused.
- Add or update tests with every behavior change. Unit tests live in `tests/unit` and use the built-in `node --test` runner. End-to-end tests live in `tests/e2e` and drive the real app with Playwright.
- Run both suites before opening a pull request:

```bash
npm test            # unit tests
npm run test:e2e    # end-to-end tests (opens the app window)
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

Release documentation lives in `docs/SIGNING.md` and `docs/UPDATES.md`; update them with any change to the build variables (`CSC_LINK`, `CSC_KEY_PASSWORD`, `GUPPY_PUBLISHER_NAME`, `GUPPY_UPDATE_URL`). Never commit a certificate, a password or a token: the pull request must not contain any `.pfx` / `.p12` / `.pem` / `.key` file.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Make your change, with its tests and any documentation update.
3. Make sure `npm test` and `npm run test:e2e` pass.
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

Example: `[FIX] Tabs - Keep the active tab when closing a neighbour`.

## License

By contributing, you agree that your contributions are released under the [MIT License](LICENSE).
