// Signing test: builds the Tauri installer signed with a throwaway self-signed certificate and proves with
// Get-AuthenticodeSignature that Guppy.exe and GuppySetup.exe carry a signature by that certificate (status NotTrusted/UnknownError
// expected: self-signed), that flipping one byte breaks it, and that without variables the build stays unsigned
// (strict mode fails with a clear message). Nothing is installed in a Windows store, nothing leaves the project.
// Needs the unsigned build of `npm run installer` as control (builds it when absent); restores it at the end.
// Guppy.exe is judged where it matters: the one the signed installer puts on disk (silent install in a temp folder, uninstalled after).
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeTestCert } = require('./make-test-cert');
const { signatureOf, problemWithSigned } = require('./verify-signature');
const { missingSigningEnv } = require('./require-signing-env');

const root = path.join(__dirname, '..');
const work = path.join(root, '.signing-test');
const release = path.join(root, 'src-tauri', 'target', 'release');
const exe = path.join(release, 'Guppy.exe');
const installDir = path.join(os.tmpdir(), 'guppy-sign-install');
const setup = path.join(release, 'bundle', 'nsis', `Guppy_${require(path.join(root, 'src-tauri', 'tauri.conf.json')).version}_x64-setup.exe`);
const control = path.join(root, 'dist-tauri', 'GuppySetup.exe');

const check = (cond, msg) => { if (!cond) throw new Error(msg); };
const cleanEnv = () => { const e = { ...process.env }; for (const k of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'GUPPY_TIMESTAMP_URL']) delete e[k]; return e; };
const node = (args, env, stdio = 'inherit') => spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8', stdio: stdio === 'inherit' ? ['ignore', 'ignore', 'inherit'] : 'pipe', timeout: 840000 });
const storeHas = (thumb) => execFileSync('powershell', ['-NoProfile', '-Command',
  `@(Get-ChildItem Cert:\\CurrentUser\\My, Cert:\\CurrentUser\\Root, Cert:\\CurrentUser\\TrustedPublisher, Cert:\\LocalMachine\\My, Cert:\\LocalMachine\\Root -ErrorAction SilentlyContinue | Where-Object Thumbprint -eq '${thumb}').Count`], { encoding: 'utf8' }).trim() !== '0';

function main() {
  check(process.platform === 'win32', 'Windows only');
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });

  // 1. Strict mode refuses to build without the variables, with a clear message.
  const refused = node(['tools/build-tauri-installer.js', '--strict'], cleanEnv(), 'pipe');
  check(refused.status === 1 && /CSC_LINK and CSC_KEY_PASSWORD are not set/.test(refused.stderr), `strict without variables: expected a clear failure, got ${refused.status} ${refused.stderr}`);
  console.log('SIGNING (strict mode refuses without CSC_LINK / CSC_KEY_PASSWORD): OK');

  // 2. Unsigned control: the build without variables.
  if (!fs.existsSync(control)) check(node(['tools/build-tauri-installer.js'], cleanEnv()).status === 0, 'unsigned installer build failed');
  for (const f of [exe, control]) check(signatureOf(f).status === 'NotSigned', `${f}: expected NotSigned (built with the signing variables set?)`);
  console.log('SIGNING (build without variables is unsigned): OK');

  // 3. Signed build with the throwaway certificate (offline: no timestamp server).
  const cert = makeTestCert(path.join(work, 'cert'));
  check(!storeHas(cert.thumbprint), 'certificate already in a Windows store');
  const env = { ...cleanEnv(), CSC_LINK: cert.pfx, CSC_KEY_PASSWORD: cert.password, GUPPY_TIMESTAMP_URL: '' };
  check(missingSigningEnv(env).length === 0, 'test environment incomplete');
  const tauri = [path.join('node_modules', '@tauri-apps', 'cli', 'tauri.js'), 'build', '--bundles', 'nsis'];
  try {
    check(node(['tools/build-ui.js'], env).status === 0, 'build-ui failed');
    check(node(tauri, env).status === 0, 'signed tauri build failed');
    const sig = signatureOf(setup);
    check(!problemWithSigned(sig, { subject: cert.subject, thumbprint: cert.thumbprint }), `GuppySetup.exe: ${problemWithSigned(sig, { subject: cert.subject, thumbprint: cert.thumbprint })} (${sig.status})`);
    console.log(`  GuppySetup.exe: ${sig.status}, ${sig.subject}`);
    fs.rmSync(installDir, { recursive: true, force: true });
    const install = spawnSync(setup, ['/S', `/D=${installDir}`], { windowsVerbatimArguments: true, timeout: 180000 });
    try {
      check(install.status === 0, `silent install failed (${install.status})`);
      const installed = path.join(installDir, 'Guppy.exe');
      const isig = signatureOf(installed);
      const problem = problemWithSigned(isig, { subject: cert.subject, thumbprint: cert.thumbprint });
      check(!problem, `installed Guppy.exe: ${problem} (${isig.status})`);
      console.log(`  Guppy.exe (installed): ${isig.status}, ${isig.subject}`);
      // 4. One altered byte breaks the signature.
      const tampered = path.join(work, 'tampered.exe');
      const bytes = fs.readFileSync(installed);
      bytes[Math.floor(bytes.length / 2)] ^= 0xff;
      fs.writeFileSync(tampered, bytes);
      check(signatureOf(tampered).status === 'HashMismatch', 'a modified byte did not break the signature');
    } finally {
      spawnSync(path.join(installDir, 'uninstall.exe'), ['/S', `_?=${installDir}`], { windowsVerbatimArguments: true, timeout: 120000 });
      fs.rmSync(installDir, { recursive: true, force: true });
    }
    console.log('SIGNING (GuppySetup.exe and the installed Guppy.exe signed, signature broken by one modified byte): OK');
  } finally {
    fs.copyFileSync(control, setup);
  }
  check(signatureOf(setup).status === 'NotSigned', 'the unsigned installer was not restored');
  check(!storeHas(cert.thumbprint), 'the test certificate ended up in a Windows store');
  fs.rmSync(work, { recursive: true, force: true });
  console.log('SIGNING TEST: OK');
}

try { main(); } catch (e) { console.error('SIGNING TEST FAILED:', e.message); process.exitCode = 1; }
