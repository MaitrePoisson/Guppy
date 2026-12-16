// Reads the Authenticode signature of a file with PowerShell (Get-AuthenticodeSignature).
// CLI: node tools/verify-signature.js FILE [--unsigned | --subject CN [--thumbprint SHA1]]
//   --unsigned           expects NotSigned
//   --subject / --thumbprint   expects a signature by that certificate, hash intact (any status but NotSigned / HashMismatch:
//                        a self-signed certificate is reported NotTrusted / UnknownError, which is expected)
const { execFileSync } = require('child_process');

function signatureOf(file) {
  const cmd = "$s = Get-AuthenticodeSignature -LiteralPath $env:GUPPY_SIG_FILE; " +
    "[pscustomobject]@{ status = $s.Status.ToString(); message = $s.StatusMessage; thumbprint = if ($s.SignerCertificate) { $s.SignerCertificate.Thumbprint } else { '' }; " +
    "subject = if ($s.SignerCertificate) { $s.SignerCertificate.Subject } else { '' } } | ConvertTo-Json -Compress";
  const out = execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', env: { ...process.env, GUPPY_SIG_FILE: file } });
  return JSON.parse(out);
}

// Problem description, or '' when the file is signed by the expected certificate with an intact hash.
function problemWithSigned(sig, { subject, thumbprint } = {}) {
  if (sig.status === 'NotSigned') return 'not signed';
  if (sig.status === 'HashMismatch') return 'hash does not match the signature (file altered after signing)';
  if (subject && !sig.subject.includes(`CN=${subject}`)) return `signed by "${sig.subject}", expected CN=${subject}`;
  if (thumbprint && sig.thumbprint.toLowerCase() !== thumbprint.toLowerCase()) return `thumbprint ${sig.thumbprint}, expected ${thumbprint}`;
  return '';
}

module.exports = { signatureOf, problemWithSigned };

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const file = args[0];
  if (!file) { console.error('usage: node tools/verify-signature.js FILE [--unsigned | --subject CN [--thumbprint SHA1]]'); process.exit(2); }
  const sig = signatureOf(file);
  console.log(`${file}: ${sig.status} ${sig.subject}`);
  const problem = args.includes('--unsigned') ? (sig.status === 'NotSigned' ? '' : `expected NotSigned, got ${sig.status}`)
    : problemWithSigned(sig, { subject: opt('--subject'), thumbprint: opt('--thumbprint') });
  if (problem) { console.error(`${file}: ${problem}`); process.exit(1); }
}
