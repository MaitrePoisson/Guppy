// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const http = require('http');
const crypto = require('crypto');
const { latestYml, latestJson, sha512 } = require('./make-update-feed');

function startUpdateServer({ version, pkg, name = 'GuppySetup.exe', served = pkg, port = 0, signature, notes = '', tamper = false, status = 200, packageStatus = 200, hang = false, truncate = false, badSignature = false }) {
  if (badSignature) signature = Buffer.from('not a signature').toString('base64');
  if (tamper) { served = Buffer.from(served); served[served.length >> 1] ^= 1; }
  const requests = [];
  const yml = latestYml({ version, name, pkg });
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    requests.push(p);
    if (p !== '/' + name) {
      if (hang) return;
      if (status !== 200) { res.writeHead(status); return res.end(); }
    }
    if (p === '/releases/latest') {
      const digest = `sha256:${badSignature ? '0'.repeat(64) : crypto.createHash('sha256').update(pkg).digest('hex')}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ tag_name: `v${version}`, assets: [{ name, browser_download_url: `http://${req.headers.host}/${name}`, size: pkg.length, digest }] }));
    }
    if (p === '/latest.yml') { res.writeHead(200, { 'Content-Type': 'text/yaml' }); return res.end(yml); }
    if (p === '/latest.json' && signature) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(latestJson({ version, notes, signature, url: `http://${req.headers.host}/${name}` })); }
    if (p === '/' + name && packageStatus !== 200) { res.writeHead(packageStatus); return res.end(); }
    if (p === '/' + name && truncate) { res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': served.length }); return res.write(served.subarray(0, served.length >> 1), () => res.destroy()); }
    if (p === '/' + name) { res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': served.length }); return res.end(served); }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${server.address().port}`,
      requests,
      close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }),
    }));
  });
}

module.exports = { startUpdateServer, latestYml, sha512 };

if (require.main === module) {
  const a = process.argv.slice(2);
  const valueOf = (flag) => { const i = a.indexOf(flag); return i < 0 ? undefined : a[i + 1]; };
  const sigAt = a.indexOf('--sig'), statusAt = a.indexOf('--status'), packageAt = a.indexOf('--package-status');
  const [version, file, port] = a.filter((x, i) => !x.startsWith('--') && ![sigAt, statusAt, packageAt].some((k) => k >= 0 && i === k + 1));
  if (!version || !file) { console.error('Usage: node tools/update-server.js <version> <package file> [port] [--sig <.sig file>] [--tamper] [--status <code>] [--package-status <code>] [--hang] [--truncate] [--bad-signature]'); process.exit(2); }
  const fs = require('fs');
  startUpdateServer({ version, pkg: fs.readFileSync(file), name: require('path').basename(file), port: Number(port) || 0, tamper: a.includes('--tamper'), status: Number(valueOf('--status')) || 200, packageStatus: Number(valueOf('--package-status')) || 200, hang: a.includes('--hang'), truncate: a.includes('--truncate'), badSignature: a.includes('--bad-signature'), signature: sigAt < 0 ? undefined : fs.readFileSync(a[sigAt + 1], 'utf8').trim() })
    .then((s) => console.log(`Update server on ${s.url} (GUPPY_UPDATE_URL=${s.url})`));
}
