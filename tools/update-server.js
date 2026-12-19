// Tiny update server for tests and manual trials: serves `latest.yml` (electron-updater) and, given a signature, `latest.json` (tauri-plugin-updater) plus the package they describe.
// Usage as a module: const s = await startUpdateServer({ version, pkg: Buffer, name?, signature?, notes?, tamper? }); s.url; s.requests; await s.close().
// `tamper` changes one byte of the package actually sent (the feeds and the signature still describe the original): the updater must refuse it.
// Usage as a script: node tools/update-server.js <version> <package file> [port] [--sig <.sig file>] [--tamper]
const http = require('http');
const { latestYml, latestJson, sha512 } = require('./make-update-feed');

function startUpdateServer({ version, pkg, name = 'GuppySetup.exe', served = pkg, port = 0, signature, notes = '', tamper = false }) {
  if (tamper) { served = Buffer.from(served); served[served.length >> 1] ^= 1; }
  const requests = []; // every path asked for, in order: the tests count them
  const yml = latestYml({ version, name, pkg });
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    requests.push(p);
    if (p === '/latest.yml') { res.writeHead(200, { 'Content-Type': 'text/yaml' }); return res.end(yml); }
    if (p === '/latest.json' && signature) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(latestJson({ version, notes, signature, url: `http://${req.headers.host}/${name}` })); }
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
  const sigAt = a.indexOf('--sig');
  const [version, file, port] = a.filter((x, i) => !x.startsWith('--') && i !== sigAt + 1);
  if (!version || !file) { console.error('Usage: node tools/update-server.js <version> <package file> [port] [--sig <.sig file>] [--tamper]'); process.exit(2); }
  const fs = require('fs');
  startUpdateServer({ version, pkg: fs.readFileSync(file), name: require('path').basename(file), port: Number(port) || 0, tamper: a.includes('--tamper'), signature: sigAt < 0 ? undefined : fs.readFileSync(a[sigAt + 1], 'utf8').trim() })
    .then((s) => console.log(`Update server on ${s.url} (GUPPY_UPDATE_URL=${s.url})`));
}
