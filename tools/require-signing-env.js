// Signing gate for the build scripts.
//   node tools/require-signing-env.js          strict (installer:signed): exit 1 with a clear message if CSC_LINK / CSC_KEY_PASSWORD are missing
//   node tools/require-signing-env.js --warn   permissive (installer, deliver): says whether the build is signed, never fails
const REQUIRED = ['CSC_LINK', 'CSC_KEY_PASSWORD'];

// Names of the signing variables that are absent or blank.
function missingSigningEnv(env = process.env) {
  return REQUIRED.filter((name) => !String(env[name] || '').trim());
}

function message(env, strict) {
  const missing = missingSigningEnv(env);
  if (!missing.length) return { ok: true, text: 'Code signing: CSC_LINK and CSC_KEY_PASSWORD are set, the exe and the installer will be signed.' };
  if (strict) {
    return { ok: false, text: `Cannot build a signed release: ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} not set.\n` +
      'Set CSC_LINK (path or base64 of the .pfx certificate) and CSC_KEY_PASSWORD, then run npm run installer:signed again (see docs/SIGNING.md).\n' +
      'For an unsigned build use npm run installer.' };
  }
  return { ok: true, text: `Unsigned build: ${missing.join(' and ')} not set, Guppy.exe and the installer will not be signed (Windows SmartScreen will warn). See docs/SIGNING.md.` };
}

module.exports = { REQUIRED, missingSigningEnv, message };

if (require.main === module) {
  const { ok, text } = message(process.env, !process.argv.includes('--warn'));
  (ok ? console.log : console.error)(text);
  process.exit(ok ? 0 : 1);
}
