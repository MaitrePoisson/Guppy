# Code signing

Guppy.exe and the NSIS installer (GuppySetup.exe) can be signed with an Authenticode certificate. An unsigned build works the same, but Windows SmartScreen warns on first launch ("Windows protected your PC").

Nothing secret is stored in the repository: `.gitignore` excludes `*.pfx`, `*.p12`, `*.cer`, `*.pem`, `*.key` and `.signing-test/`, a unit test checks that no tracked file is one, and `electron-builder.yml` contains no certificate setting.

## Builds

| Command | Result |
| --- | --- |
| `npm run installer`, `npm run deliver`, `npm run dist:win` | Signed when `CSC_LINK` and `CSC_KEY_PASSWORD` are set, otherwise unsigned (the script says which, never fails). |
| `npm run dist:signed` | Always signed: stops with an explicit message when `CSC_LINK` or `CSC_KEY_PASSWORD` is missing. |

`CSC_LINK` is the path (or the base64 text) of the `.pfx` file, `CSC_KEY_PASSWORD` its password. electron-builder reads both itself; set them in the shell or in the CI secrets, never in a file of the project.

## Timestamp

electron-builder timestamps every signature with `http://timestamp.digicert.com` by default, so the signature stays valid after the certificate expires. Production builds should keep that default (or set `win.signtoolOptions.rfc3161TimeStampServer`). The test build below sets `ELECTRON_BUILDER_OFFLINE=true` to skip it.

## Test

`node tools/test-signing.js` (run by the full check):

1. `npm run dist:signed` without variables must fail with the clear message.
2. The unsigned `dist/` build must report `NotSigned`.
3. `tools/make-test-cert.js` creates a throwaway self-signed certificate (Git for Windows' openssl, code-signing EKU, random password, in `.signing-test/`), the app is built with it, and `tools/verify-signature.js` (`Get-AuthenticodeSignature`) must find both files signed by `CN=Guppy Test Signing` with an intact hash. The status is `UnknownError`/`NotTrusted` because the certificate is self-signed: that is expected. The certificate is never installed in a Windows store.

## Getting a real certificate (for the owner)

A certificate issued by a public authority (OV or EV code-signing certificate) is required to remove the SmartScreen warning. Export it as `.pfx`, then set `CSC_LINK` and `CSC_KEY_PASSWORD` and run `npm run dist:signed`.
