# Code signing

`Guppy.exe` and the NSIS installer (`GuppySetup.exe`) can be signed with an Authenticode certificate. An unsigned build works the same, but Windows SmartScreen warns on first launch ("Windows protected your PC").

Nothing secret is stored in the repository: `.gitignore` excludes `*.pfx`, `*.p12`, `*.cer`, `*.pem`, `*.key` and `.signing-test/`, a unit test checks that no tracked file is one, and `src-tauri/tauri.conf.json` contains no certificate setting, only the command to run.

## Two separate signatures

Authenticode (this document) signs `Guppy.exe` and `GuppySetup.exe` for Windows and SmartScreen. The minisign signature that protects automatic updates is a different key, made by `tools/make-update-key.js`, kept outside the repository and backed up by the owner ([UPDATES.md](UPDATES.md#the-signing-key)). An unsigned (Authenticode) build still verifies every update by minisign.

## How it works

Tauri calls `bundle.windows.signCommand` (`node ../tools/sign-file.js "%1"`) for every file it must sign: `Guppy.exe`, the NSIS plugins and the installer. `tools/sign-file.js` runs `signtool sign` (SHA-256, RFC 3161 timestamp) with the certificate named by the variables below. Without them it prints `Not signed (CSC_LINK / CSC_KEY_PASSWORD not set)` and leaves the file alone, so the same build works with or without a certificate.

`signtool.exe` comes from the Windows SDK (`C:\Program Files (x86)\Windows Kits\10\bin\<version>\x64`) or from `%TOOLS%\windows\signtool.exe`. The signing computer needs it; an unsigned build does not.

## Builds

| Command | Result |
| --- | --- |
| `npm run installer`, `npm run deliver` | Signed when `CSC_LINK` and `CSC_KEY_PASSWORD` are set, otherwise unsigned (the script says which, never fails). |
| `npm run installer:signed` | Always signed: stops with an explicit message when `CSC_LINK` or `CSC_KEY_PASSWORD` is missing. |

After a signed build the script reads the signature of `dist-tauri/GuppySetup.exe` and fails if it is missing.

## Accepted certificates

- A code-signing (Authenticode) certificate in PKCS#12 format: `.pfx` or `.p12`, with the private key and the *Code Signing* usage. An **OV** certificate signs fine but SmartScreen keeps warning until the file has built a reputation; an **EV** certificate removes the warning at once.
- Not accepted: a certificate whose private key lives only on a hardware token or in a cloud HSM (it cannot be exported to a `.pfx`; point `signCommand` at the provider's tool instead), and a certificate without the code-signing usage.
- A self-signed certificate produces a valid signature that Windows does not trust: it is only good for tests (see below).

## Variables

| Variable | Meaning |
| --- | --- |
| `CSC_LINK` | Path or base64 text of the `.pfx`. Presence turns signing on. A base64 value is written to a temporary file for the duration of one signature. |
| `CSC_KEY_PASSWORD` | Password of the `.pfx`. Never printed: it is masked in any error message. |
| `GUPPY_TIMESTAMP_URL` | RFC 3161 timestamp server. Default `http://timestamp.digicert.com`; an empty value skips the timestamp (offline tests only). |

Set them in the shell or in the CI secrets, never in a file of the project. Limit: `signtool` only accepts the password as a command-line argument, so it is visible to other processes of the signing computer for the duration of one signature.

## CI secrets

Store the certificate as a base64 text secret and the password as another secret, then expose them only to the build step. Example for GitHub Actions (names only; never commit values):

```yaml
- run: npm run installer:signed
  env:
    CSC_LINK: ${{ secrets.CSC_LINK }}                    # base64 of the .pfx file
    CSC_KEY_PASSWORD: ${{ secrets.CSC_KEY_PASSWORD }}
```

To prepare the base64 text on Windows: `[Convert]::ToBase64String([IO.File]::ReadAllBytes('cert.pfx'))` in PowerShell.

## Timestamp

Every signature is timestamped, so it stays valid after the certificate expires. Production builds keep the default server. The signing test sets `GUPPY_TIMESTAMP_URL` to an empty value to work offline.

## Test certificate

`node tools/make-test-cert.js` creates a throwaway self-signed certificate (code-signing usage, random password, 2 days) in `.signing-test/cert`, which is git-ignored along with every `.pfx`. It is built with the openssl of Git for Windows and never installed in any Windows store.

Check a result by hand: `node tools/verify-signature.js dist-tauri/GuppySetup.exe --subject "Guppy Test Signing"` (or `--unsigned`). A self-signed certificate is reported `UnknownError` or `NotTrusted`: that is expected, what matters is the signer and an intact hash. The installed `Guppy.exe` carries the same signature (Tauri signs a copy of the binary: the file left in `src-tauri/target/release` stays unsigned).

`node tools/test-signing.js` runs the whole proof (also a step of the full check): strict mode refuses without variables, the build without variables is unsigned, a build with the throwaway certificate gives a signed `GuppySetup.exe` and a signed installed `Guppy.exe` (silent install in a temp folder, uninstalled after), and one modified byte turns the signature into `HashMismatch`. It restores the unsigned installer and deletes `.signing-test/` at the end.

## Getting a real certificate (for the owner)

A certificate issued by a public authority (OV or EV code-signing certificate) is required to remove the SmartScreen warning. Export it as `.pfx`, then set `CSC_LINK` and `CSC_KEY_PASSWORD` and run `npm run installer:signed`.

## Without a certificate for now

The owner will not share a certificate in the project. Builds stay unsigned during development (SmartScreen warning at first launch). Signing is to be set up later in the CI secrets, either with SignPath (free for open source) or Azure Artifact Signing; `npm run installer:signed` stays available for a local `.pfx`.
