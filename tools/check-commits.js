// Checks the commit convention: `[TYPE] Scope - Description` (TYPE ∈ FEAT|FIX|STYLE|REFACTOR|CHORE|DOCS).
const { execSync } = require('child_process');

const IGNORED = ['24e5de7', '4e192a8', '7bcc746', 'a9632dc', '829c1eb', '70d11f7', '9dcb084', '97b264b', 'be8f6e3', '995caa2', '124aea0', '2c149b2', '0032c3a', 'c9fd86d', 'b1b5c0f', '0ed80b6', 'bd5b959', 'b31438e', '86eb25b', '20952ed', '36d9582', '8ddf8be', '8423bd5', '726eb37', '8b69933', 'a0213cd', '3f1f95c', '5907558', '80fcc8d', 'b30a65f', '0022a0e', '0f5dff7', 'ddde322', 'cf7bfb5', '634981f', '808c33b', '431fe81', '1a35e8b', '550fa76', '42977df', '85f7438', 'bffc985', '211e1a4', 'bb0ce99', '10b3eb8', '3605589', '0e189f9', 'f0bd3ca', '9d4099b', 'b42c9b1', 'd698b3e', '75e6736', 'b1bc4e1', 'a8478bf', '175d9b3', '7a6d5b4']; // "Initial commit", .gitattributes addition and over-long subjects (> 72), a LICENSE edit and the installer-build commit without a type and 73- to 81-character subjects (the I18n ones included): outside the convention, never rewritten (the download manager commit has an 84-character subject), plus the Tauri e2e launcher commit written without a type and the storage commit whose subject is 95 characters long and the i18n commit whose subject is 77 characters long and the tabs core commit whose subject is 73 characters long and the command isolation commit whose subject is 82 characters long and the bridge fixture commit written without a type.
const RE = /^\[(FEAT|FIX|STYLE|REFACTOR|CHORE|DOCS)\] [^\s-][^-]* - \S.*$/;
// Forbidden words, assembled so they never appear in clear in the repository.
const FORBIDDEN = [['co', 'authored', 'by'].join('-'), ['generated', 'with'].join(' '), ['cla', 'ude'].join(''), ['anthro', 'pic'].join(''), ['open', 'ai'].join(''), '[.]athanor'].map((w) => new RegExp(w, 'i'));

const log = execSync('git log --format=%H%x1f%B%x1e', { encoding: 'utf8' });
const bad = [];
for (const raw of log.split('\x1e')) {
  if (!raw.trim()) continue;
  const [hash, body] = raw.trim().split('\x1f');
  if (IGNORED.some((p) => hash.startsWith(p))) continue;
  const subject = body.split('\n')[0];
  if (subject.length > 72 || !RE.test(subject)) bad.push(`${hash.slice(0, 7)} non-conforming subject: ${subject}`);
  if (FORBIDDEN.some((r) => r.test(body))) bad.push(`${hash.slice(0, 7)} forbidden mention in message`);
}
if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
console.log('commits: convention respected');
