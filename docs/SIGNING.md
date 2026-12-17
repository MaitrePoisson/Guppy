# Code signing

Guppy.exe and the NSIS installer (GuppySetup.exe) can be signed with an Authenticode certificate. An unsigned build works the same, but Windows SmartScreen warns on first launch ("Windows protected your PC").

Nothing secret is stored in the repository: `.gitignore` excludes `*.pfx`, `*.p12`, `*.cer`, `*.pem`, `*.key` and `.signing-test/`, a unit test checks that no tracked file is one, and `electron-builder.yml` contains no certificate setting.

## Builds

| Command | Result |
| --- | --- |
| `npm run installer`, `npm run deliver`, `npm run dist:win` | Signed when `CSC_LINK` and `CSC_KEY_PASSWORD` are set, otherwise unsigned (the script says which, never fails). |
| `npm run dist:signed` | Always signed: stops with an explicit message when `CSC_LINK` or `CSC_KEY_PASSWORD` is missing. |

`CSC_LINK` is the path (or the base64 text) of the `.pfx` file, `CSC_KEY_PASSWORD` its password. electron-builder reads both itself; set them in the shell or in the CI secrets, never in a file of the project. The Windows-only names `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` work the same and take precedence on Windows.

## Accepted certificates

- A code-signing (Authenticode) certificate in PKCS#12 format: `.pfx` or `.p12`, with the private key and the *Code Signing* usage. An **OV** certificate signs fine but SmartScreen keeps warning until the file has built a reputation; an **EV** certificate removes the warning at once.
- Not accepted: a certificate whose private key lives only on a hardware token or in a cloud HSM (it cannot be exported to a `.pfx`; use electron-builder's custom `signtoolOptions` / `sign` hook for it, which this project does not configure), and a certificate without the code-signing usage.
- A self-signed certificate produces a valid signature that Windows does not trust: it is only good for tests (see below).

## Variables

| Variable | Used by | Meaning |
| --- | --- | --- |
| `CSC_LINK` | electron-builder | Path or base64 of the `.pfx`. Presence turns signing on. |
| `CSC_KEY_PASSWORD` | electron-builder | Password of the `.pfx`. |
| `GUPPY_PUBLISHER_NAME` | `tools/write-update-config.js` | Certificate subject name (several allowed, comma-separated) written as `publisherName` in `app-update.yml`: the updater then accepts only packages signed by that publisher (see [UPDATES.md](UPDATES.md)). Optional: a signed build without it uses its own certificate's name; an unsigned build has none. |
| `ELECTRON_BUILDER_OFFLINE` | electron-builder | `true` skips the timestamp server (used by the signing test only). |

## Signed and unsigned builds

- **Signed**: set `CSC_LINK` and `CSC_KEY_PASSWORD` (and `GUPPY_PUBLISHER_NAME`), then `npm run dist:signed` (strict) or `npm run deliver` (signs when it can).
- **Unsigned** (development, or until a real certificate exists): leave the variables unset and run `npm run installer` or `npm run deliver`; the script prints that the build is unsigned and goes on. The binaries work the same but SmartScreen warns.
- Check a result by hand: `node tools/verify-signature.js dist/GuppySetup.exe --subject "CN=Your Company"` (or `--unsigned`), or right-click the file → Properties → Digital Signatures.

## CI secrets

Store the certificate as a base64 text secret and the password as another secret, then expose them only to the build step. Example for GitHub Actions (names only; never commit values):

```yaml
- run: npm run dist:signed
  env:
    CSC_LINK: ${{ secrets.CSC_LINK }}                    # base64 of the .pfx file
    CSC_KEY_PASSWORD: ${{ secrets.CSC_KEY_PASSWORD }}
    GUPPY_PUBLISHER_NAME: ${{ vars.GUPPY_PUBLISHER_NAME }} # certificate subject name, not secret
```

To prepare the base64 text on Windows: `certutil -encode cert.pfx cert.b64` (remove the header and footer lines), or `[Convert]::ToBase64String([IO.File]::ReadAllBytes('cert.pfx'))` in PowerShell.

## Timestamp

electron-builder timestamps every signature with `http://timestamp.digicert.com` by default, so the signature stays valid after the certificate expires. Production builds should keep that default (or set `win.signtoolOptions.rfc3161TimeStampServer`). The test build below sets `ELECTRON_BUILDER_OFFLINE=true` to skip it.

## Test certificate

`node tools/make-test-cert.js` creates a throwaway self-signed certificate (code-signing usage, random password) in `.signing-test/`, which is git-ignored along with every `.pfx`. `tools/test-signing.js` uses it and never installs it in any Windows store.

## Test

`node tools/test-signing.js` (run by the full check):

1. `npm run dist:signed` without variables must fail with the clear message.
2. The unsigned `dist/` build must report `NotSigned`.
3. `tools/make-test-cert.js` creates a throwaway self-signed certificate (Git for Windows' openssl, code-signing EKU, random password, in `.signing-test/`), the app is built with it, and `tools/verify-signature.js` (`Get-AuthenticodeSignature`) must find both files signed by `CN=Guppy Test Signing` with an intact hash. The status is `UnknownError`/`NotTrusted` because the certificate is self-signed: that is expected. The certificate is never installed in a Windows store.

## Getting a real certificate (for the owner)

A certificate issued by a public authority (OV or EV code-signing certificate) is required to remove the SmartScreen warning. Export it as `.pfx`, then set `CSC_LINK` and `CSC_KEY_PASSWORD` and run `npm run dist:signed`.

## Without a certificate for now

The owner will not share a certificate in the project. Builds stay unsigned during development (SmartScreen warning at first launch). Signing is to be set up later in the CI secrets, either with SignPath (free for open source) or Azure Artifact Signing; `npm run dist:signed` stays available for a local `.pfx`.
