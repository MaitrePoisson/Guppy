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
