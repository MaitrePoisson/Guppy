// Tiny update server for tests and manual trials: serves a `latest.yml` in electron-builder format plus the package it describes.
// Usage as a module: const s = await startUpdateServer({ version, pkg: Buffer, name?, listedSha512? }); s.url; s.requests; await s.close().
// Usage as a script: node tools/update-server.js <version> <package file> [port]
const http = require('http');
const crypto = require('crypto');

const sha512 = (buf) => crypto.createHash('sha512').update(buf).digest('base64');

// `served` is what is sent for the package, `listedSha512` what latest.yml declares (default: the hash of `pkg`): a different `served` is a forged package.
function latestYml({ version, name, pkg, listedSha512 }) {
  const sum = listedSha512 ?? sha512(pkg);
  return [`version: ${version}`, 'files:', `  - url: ${name}`, `    sha512: ${sum}`, `    size: ${pkg.length}`,
    `path: ${name}`, `sha512: ${sum}`, `releaseDate: '${new Date().toISOString()}'`, ''].join('\n');
}

function startUpdateServer({ version, pkg, name = 'GuppySetup.exe', served = pkg, port = 0 }) {
  const requests = []; // every path asked for, in order: the tests count them
  const yml = latestYml({ version, name, pkg });
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    requests.push(p);
    if (p === '/latest.yml') { res.writeHead(200, { 'Content-Type': 'text/yaml' }); return res.end(yml); }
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
  const [version, file, port] = process.argv.slice(2);
  if (!version || !file) { console.error('Usage: node tools/update-server.js <version> <package file> [port]'); process.exit(2); }
  startUpdateServer({ version, pkg: require('fs').readFileSync(file), name: require('path').basename(file), port: Number(port) || 0 })
    .then((s) => console.log(`Update server on ${s.url} (GUPPY_UPDATE_URL=${s.url})`));
}
