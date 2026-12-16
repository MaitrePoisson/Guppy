const crypto = require('crypto');
const http = require('http');

// Local HTTP server whose /slow.bin is a deterministic attachment sent in slow chunks (downloads can be paused, cancelled, interrupted).
// /slow.bin and /other.bin carry the same bytes under two names; /fast.txt is a tiny attachment.
async function startSlowServer({ size = 2 * 1024 * 1024, chunks = 20, interval = 150 } = {}) {
  const body = Buffer.alloc(size);
  for (let i = 0; i < size; i++) body[i] = (i * 31 + (i >> 8)) & 255;
  const hash = crypto.createHash('sha256').update(body).digest('hex');
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    const name = req.url === '/other.bin' ? 'other.bin' : req.url === '/slow.bin' ? 'slow.bin' : null;
    if (req.url === '/fast.txt') {
      res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="fast.txt"' });
      return res.end('hello');
    }
    if (!name) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': size, 'content-disposition': `attachment; filename="${name}"` });
    const step = Math.ceil(size / chunks);
    let sent = 0;
    const timer = setInterval(() => {
      if (res.destroyed) return clearInterval(timer);
      res.write(body.subarray(sent, sent + step));
      sent += step;
      if (sent >= size) { clearInterval(timer); res.end(); }
    }, interval);
    res.on('close', () => clearInterval(timer));
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, size, hash, close: () => { sockets.forEach((s) => s.destroy()); server.close(); } };
}

module.exports = { startSlowServer };
