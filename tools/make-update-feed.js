// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { verify } = require('./minisign');

const root = path.join(__dirname, '..');
const CONF = path.join(root, 'src-tauri', 'tauri.conf.json');
const sha512 = (buf) => crypto.createHash('sha512').update(buf).digest('base64');

function latestYml({ version, name, pkg, listedSha512, date = new Date() }) {
  const sum = listedSha512 ?? sha512(pkg);
  return [`version: ${version}`, 'files:', `  - url: ${name}`, `    sha512: ${sum}`, `    size: ${pkg.length}`,
    `path: ${name}`, `sha512: ${sum}`, `releaseDate: '${date.toISOString()}'`, ''].join('\n');
}

function latestJson({ version, notes = '', signature, url, date = new Date() }) {
  return JSON.stringify({ version, notes, pub_date: date.toISOString(), platforms: { 'windows-x86_64': { signature, url } } }, null, 2) + '\n';
}

function makeFeed({ installer, sig, outDir, baseUrl, notes = '', conf = CONF, date = new Date() }) {
  const pkg = fs.readFileSync(installer);
  const name = path.basename(installer);
  const cfg = JSON.parse(fs.readFileSync(conf, 'utf8'));
  const signature = fs.readFileSync(sig || installer + '.sig', 'utf8').trim();
  verify(cfg.plugins.updater.pubkey, signature, pkg);
  const version = cfg.version;
  baseUrl = (baseUrl || `https://github.com/MaitrePoisson/Guppy/releases/download/v${version}`).replace(/\/$/, '');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'latest.json'), latestJson({ version, notes, signature, url: `${baseUrl}/${name}`, date }));
  fs.writeFileSync(path.join(outDir, 'latest.yml'), latestYml({ version, name, pkg, date }));
  return { version, name, outDir };
}

module.exports = { makeFeed, latestYml, latestJson, sha512 };

if (require.main === module) {
  const a = process.argv.slice(2);
  const opt = (n) => { const i = a.indexOf(n); return i < 0 ? undefined : a[i + 1]; };
  const installer = a.find((x, i) => !x.startsWith('--') && !(i > 0 && a[i - 1].startsWith('--')));
  if (!installer) { console.error('Usage: node tools/make-update-feed.js <installer> [--sig <file>] [--out <dir>] [--base-url <url>] [--notes <text or file>]'); process.exit(2); }
  try {
    const n = opt('--notes') || '';
    const r = makeFeed({ installer, sig: opt('--sig'), outDir: opt('--out') || path.dirname(installer), baseUrl: opt('--base-url'), notes: fs.existsSync(n) ? fs.readFileSync(n, 'utf8') : n });
    console.log(`latest.json and latest.yml for ${r.name} ${r.version} written to ${r.outDir}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
