const http = require('http');
const crypto = require('crypto');

const md5 = (x) => crypto.createHash('md5').update(x).digest('hex');
// Parses `Digest a="b", c=d` into an object.
const parseDigest = (h) => Object.fromEntries([...h.slice(7).matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)].map((m) => [m[1], m[2] ?? m[3]]));

// Local HTTP server protected by Basic authentication (realm `realm`): `/` and `/pic*.png` need the credentials, `/page` is public
// and embeds two protected images. `authorized` counts the requests that carried the right credentials, `headers` every Authorization header seen.
async function startAuthServer({ user = 'alice', pass = 's3cret-pw-9Zq', realm = 'Guppy Test Realm', scheme = 'basic' } = {}) {
  const state = { pass };
  const nonce = crypto.randomBytes(8).toString('hex');
  const basicOk = (got) => got === 'Basic ' + Buffer.from(`${user}:${state.pass}`).toString('base64');
  // RFC 7616 (MD5, qop=auth): the response must match the one computed from the current password.
  const digestOk = (got, method) => {
    if (!/^Digest /i.test(got)) return false;
    const d = parseDigest(got);
    const ha1 = md5(`${user}:${realm}:${state.pass}`);
    const ha2 = md5(`${method}:${d.uri}`);
    return d.username === user && d.nonce === nonce && d.response === md5(`${ha1}:${nonce}:${d.nc}:${d.cnonce}:auth:${ha2}`);
  };
  const challenge = () => (scheme === 'digest' ? `Digest realm="${realm}", qop="auth", nonce="${nonce}", algorithm=MD5` : `Basic realm="${realm}"`);
  const log = { authorized: 0, headers: [] };
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    if (req.url === '/page') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<title>Public</title><img src="/pic1.png"><img src="/pic2.png">');
    }
    const got = req.headers.authorization;
    if (got) log.headers.push(got);
    if (got && (scheme === 'digest' ? digestOk(got, req.method) : basicOk(got))) {
      log.authorized++;
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<title>Secret</title>secret page');
    }
    res.writeHead(401, { 'content-type': 'text/html', 'www-authenticate': challenge() });
    res.end('<title>Denied</title>access denied');
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    port, user, get pass() { return state.pass; }, setPass: (p) => { state.pass = p; }, realm, log, url: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(r); }),
  };
}

module.exports = { startAuthServer };
