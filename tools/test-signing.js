// Signing test: builds Guppy.exe + GuppySetup.exe signed with a throwaway self-signed certificate, then proves with
// Get-AuthenticodeSignature that both carry a signature by that certificate (status NotTrusted/UnknownError expected: self-signed)
// and that an unsigned build reports NotSigned. Nothing is installed in a Windows store, nothing leaves the project.
// Run after `npm run installer` (its unsigned dist/ is the control); builds it itself when absent.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { makeTestCert } = require('./make-test-cert');
const { signatureOf, problemWithSigned } = require('./verify-signature');
const { missingSigningEnv } = require('./require-signing-env');

const root = path.join(__dirname, '..');
const work = path.join(root, '.signing-test');
const builder = path.join(root, 'node_modules', 'electron-builder', 'cli.js');

function check(cond, msg) { if (!cond) throw new Error(msg); }
const build = (outDir, env) => execFileSync(process.execPath, [builder, '--win', 'nsis', `--config.directories.output=${outDir}`],
  { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'], timeout: 600000 });
const cleanEnv = () => { const e = { ...process.env }; for (const k of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']) delete e[k]; return e; };
const storeHas = (thumb) => execFileSync('powershell', ['-NoProfile', '-Command',
  `@(Get-ChildItem Cert:\CurrentUser\My, Cert:\CurrentUser\Root, Cert:\CurrentUser\TrustedPublisher, Cert:\LocalMachine\My, Cert:\LocalMachine\Root -ErrorAction SilentlyContinue | Where-Object Thumbprint -eq '${thumb}').Count`], { encoding: 'utf8' }).trim() !== '0';

function main() {
  check(process.platform === 'win32', 'Windows only');
  // 1. dist:signed refuses to run without the variables, with a clear message.
  const gate = (env) => { try { execFileSync('npm run dist:signed --silent', { cwd: root, env, encoding: 'utf8', stdio: 'pipe', shell: true }); return { code: 0 }; } catch (e) { return { code: e.status, err: String(e.stderr) }; } };
  const refused = gate({ ...cleanEnv(), ELECTRON_BUILDER_OFFLINE: 'true' });
  check(refused.code === 1 && /CSC_LINK and CSC_KEY_PASSWORD are not set/.test(refused.err), `dist:signed without variables: expected a clear failure, got ${JSON.stringify(refused)}`);
  console.log('SIGNING (dist:signed refuses without CSC_LINK / CSC_KEY_PASSWORD): OK');

  // 2. Unsigned control: npm run installer without variables.
  const unsignedDir = fs.existsSync(path.join(root, 'dist', 'GuppySetup.exe')) ? path.join(root, 'dist') : path.join(work, 'dist-unsigned');
  if (unsignedDir !== path.join(root, 'dist')) build(unsignedDir, cleanEnv());
  for (const f of [path.join(unsignedDir, 'win-unpacked', 'Guppy.exe'), path.join(unsignedDir, 'GuppySetup.exe')]) {
    const sig = signatureOf(f);
    check(sig.status === 'NotSigned', `${f}: expected NotSigned, got ${sig.status} (was dist/ built with CSC_LINK set?)`);
  }
  console.log('SIGNING (unsigned build reports NotSigned): OK');

  // 3. Signed build with the throwaway certificate.
  const cert = makeTestCert(path.join(work, 'cert'));
  check(!storeHas(cert.thumbprint), 'certificate already in a Windows store');
  const env = { ...cleanEnv(), CSC_LINK: cert.pfx, CSC_KEY_PASSWORD: cert.password, GUPPY_PUBLISHER_NAME: 'Guppy Test Publisher', ELECTRON_BUILDER_OFFLINE: 'true' }; // offline: no timestamp server needed
  check(missingSigningEnv(env).length === 0, 'test environment incomplete');
  const outDir = path.join(work, 'dist');
  fs.rmSync(outDir, { recursive: true, force: true });
  build(outDir, env);
  for (const f of [path.join(outDir, 'win-unpacked', 'Guppy.exe'), path.join(outDir, 'GuppySetup.exe')]) {
    const sig = signatureOf(f);
    const problem = problemWithSigned(sig, { subject: cert.subject, thumbprint: cert.thumbprint });
    check(!problem, `${f}: ${problem} (${sig.status})`);
    console.log(`  ${path.relative(root, f)}: ${sig.status}, ${sig.subject}`);
  }
  // The update config of the signed build names the publisher from GUPPY_PUBLISHER_NAME; the unsigned control has none.
  const publisherOf = (dir) => fs.readFileSync(path.join(dir, 'win-unpacked', 'resources', 'app-update.yml'), 'utf8');
  check(/publisherName:\s+- Guppy Test Publisher\s*$/.test(publisherOf(outDir)), `signed app-update.yml: ${publisherOf(outDir)}`);
  check(!/publisherName/.test(publisherOf(unsignedDir)), 'unsigned app-update.yml names a publisher');
  console.log('SIGNING (app-update.yml carries publisherName only in the signed build): OK');
  check(!storeHas(cert.thumbprint), 'the test certificate ended up in a Windows store');
  fs.rmSync(path.join(work, 'cert'), { recursive: true, force: true });
  console.log('SIGNING TEST: OK');
}

try { main(); } catch (e) { console.error('SIGNING TEST FAILED:', e.message); process.exitCode = 1; }
