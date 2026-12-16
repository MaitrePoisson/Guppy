const http = require('http');

// Local HTTP server protected by Basic authentication (realm `realm`): `/` and `/pic*.png` need the credentials, `/page` is public
// and embeds two protected images. `authorized` counts the requests that carried the right credentials, `headers` every Authorization header seen.
async function startAuthServer({ user = 'alice', pass = 's3cret-pw-9Zq', realm = 'Guppy Test Realm' } = {}) {
  const expected = 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
  const log = { authorized: 0, headers: [] };
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    if (req.url === '/page') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<title>Public</title><img src="/pic1.png"><img src="/pic2.png">');
    }
    const got = req.headers.authorization;
    if (got) log.headers.push(got);
    if (got === expected) {
      log.authorized++;
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<title>Secret</title>secret page');
    }
    res.writeHead(401, { 'content-type': 'text/html', 'www-authenticate': `Basic realm="${realm}"` });
    res.end('<title>Denied</title>access denied');
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    port, user, pass, realm, log, url: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(r); }),
  };
}

module.exports = { startAuthServer };
