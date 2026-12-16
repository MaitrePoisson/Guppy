// Generates a throwaway self-signed code-signing certificate (PFX) with the openssl of Git for Windows.
// Never installed in any Windows store; the folder is ignored by git. Usage: node tools/make-test-cert.js [dir]  (prints the JSON {pfx, password, subject, thumbprint})
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const SUBJECT = 'Guppy Test Signing';
const DEFAULT_DIR = path.join(root, '.signing-test', 'cert');

function findOpenssl() {
  const candidates = ['openssl', path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'usr', 'bin', 'openssl.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'mingw64', 'bin', 'openssl.exe')];
  for (const c of candidates) {
    try { execFileSync(c, ['version'], { stdio: 'ignore' }); return c; } catch {}
  }
  throw new Error('openssl not found (it ships with Git for Windows)');
}

function makeTestCert(dir = DEFAULT_DIR) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const openssl = findOpenssl();
  const password = crypto.randomBytes(18).toString('base64url');
  const cnf = path.join(dir, 'openssl.cnf');
  fs.writeFileSync(cnf, `[req]\ndistinguished_name = dn\nprompt = no\nx509_extensions = ext\n[dn]\nCN = ${SUBJECT}\n` +
    '[ext]\nbasicConstraints = critical,CA:false\nkeyUsage = critical,digitalSignature\nextendedKeyUsage = critical,codeSigning\n');
  const key = path.join(dir, 'key.pem');
  const crt = path.join(dir, 'cert.pem');
  const pfx = path.join(dir, 'guppy-test.pfx');
  const env = { ...process.env, OPENSSL_CONF: cnf, GUPPY_CERT_PASSWORD: password };
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '2', '-config', cnf, '-keyout', key, '-out', crt], { env, stdio: 'ignore' });
  // 3DES/SHA1 PKCS#12 protection: imported by every Windows version, unlike the OpenSSL 3 default.
  execFileSync(openssl, ['pkcs12', '-export', '-inkey', key, '-in', crt, '-out', pfx, '-passout', 'env:GUPPY_CERT_PASSWORD',
    '-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1'], { env, stdio: 'ignore' });
  fs.rmSync(key); fs.rmSync(cnf);
  const thumbprint = new crypto.X509Certificate(fs.readFileSync(crt)).fingerprint.replace(/:/g, '');
  fs.rmSync(crt);
  return { pfx, password, subject: SUBJECT, thumbprint };
}

module.exports = { makeTestCert, SUBJECT };

if (require.main === module) console.log(JSON.stringify(makeTestCert(process.argv[2] ? path.resolve(process.argv[2]) : undefined)));
