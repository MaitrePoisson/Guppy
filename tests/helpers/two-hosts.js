// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const http = require('http');

const listen = (server, host) => new Promise((resolve) => (host ? server.listen(0, host, resolve) : server.listen(0, resolve)));

const TYPES = { '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.html': 'text/html' };
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

async function twoHosts(pageHtml, routes = {}) {
  const log = [];
  let page;
  let resources;
  const handler = (host) => (request, response) => {
    const path = request.url.split('?')[0];
    log.push({ host, path });
    const ext = path.slice(path.lastIndexOf('.'));
    response.setHeader('content-type', TYPES[ext] || 'text/html');
    response.setHeader('access-control-allow-origin', '*');
    if (ext === '.png') return response.end(PIXEL);
    if (ext === '.css') return response.end('body{}');
    if (ext === '.json') return response.end('{}');
    if (ext === '.js') return response.end(`window.${host}Ran = (window.${host}Ran || 0) + 1;`);
    const marked = /^\/p-(\w+)$/.exec(path);
    const mark = marked && `<title>Marked</title><script>document.cookie = 'n${marked[1]}=v${marked[1]}; path=/'; localStorage.setItem('n${marked[1]}', 'v${marked[1]}');</script>`;
    const html = path === '/' ? pageHtml(resources) : mark || (routes[path] && routes[path](resources, page));
    response.end(html || '<title>Other</title><body>other</body>');
  };
  const pageServer = http.createServer(handler('page'));
  const resourceServer = http.createServer(handler('resource'));
  await listen(pageServer, '127.0.0.1');
  await listen(resourceServer);
  page = `http://127.0.0.1:${pageServer.address().port}`;
  resources = `http://localhost:${resourceServer.address().port}`;
  return {
    page,
    resources,
    log,
    received: (host) => log.filter((entry) => entry.host === host).map((entry) => entry.path),
    close: () => { pageServer.close(); resourceServer.close(); },
  };
}

module.exports = { twoHosts };
