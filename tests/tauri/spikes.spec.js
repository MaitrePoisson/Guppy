const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/tauri-launch');
const { startAuthServer } = require('../helpers/auth-server');
const { launchRaw } = require('../helpers/raw-cdp');
const { startSlowServer } = require('../helpers/slow-server');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

function serve() {
  const page = (body) => `<!doctype html><title>${body}</title><body style="margin:0">${body}</body>`;
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    if (request.url === '/find') {
      return response.end('<!doctype html><title>Find</title><body style="margin:0"><input id="q" style="width:100%;height:40px"><script>addEventListener("mousedown",()=>{window.__down=(window.__down||0)+1},true)</script></body>');
    }
    if (request.url === '/video') {
      return response.end('<!doctype html><title>Video</title><body><video id="v" controls width="300" height="200"></video><button id="go" onclick="v.requestFullscreen()">Fullscreen</button></body>');
    }
    response.end(page(`Page ${request.url.slice(1)}`));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.closeAllConnections() || server.close() })));
}

const api = (g) => {
  const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  const list = () => g.ui.evaluate(() => window.guppy.tabs.list());
  return {
    invoke,
    list,
    tab: async (id) => (await list()).find((t) => t.id === id),
    create: (url) => g.ui.evaluate((u) => window.guppy.tabs.create(u), url),
    state: () => invoke('test_state'),
    log: (kind, clear = false) => invoke('test_log', { kind, clear }),
    loaded: (id, title) => until(async () => { const tab = await api(g).tab(id); return tab && tab.title === title && !tab.loading; }, 'tab ' + id + ' titled ' + title),
  };
};

const CDP_KEYS = { ctrl: 'Control', shift: 'Shift', f5: 'F5' };

async function press(t, page, chord) {
  const physical = await t.invoke('test_keys', { chord }).then(() => true, () => false);
  if (!physical) await page.keyboard.press(chord.split('+').map((k) => CDP_KEYS[k] || k).join('+'));
  return physical ? 'SendInput' : 'CDP';
}

for (const mode of ['visible', 'hidden']) {
  test(`spike 1: native menu accelerators fire with the focus inside a tab webview (menu ${mode})`, { timeout: 180000 }, async () => {
    const srv = await serve();
    const g = await launchApp({ language: 'en', env: { GUPPY_SPIKE_MENU: mode } });
    const t = api(g);
    try {
      await until(async () => (await t.list()).length === 1, 'initial tab');
      const id = await t.create(`${srv.url}/menu`);
      await t.loaded(id, 'Page menu');
      const page = await g.page(`${srv.url}/menu`);
      await t.invoke('test_foreground').catch(() => false);
      await t.invoke('test_focus', { label: `tab-${id}` });
      await until(() => t.invoke('test_has_focus', { label: `tab-${id}` }), 'win32 focus inside the tab webview');
      await t.invoke('test_watch', { id, what: 'accelerators' });
      const way = new Set();
      for (const chord of ['ctrl+t', 'f5', 'ctrl+shift+t']) {
        way.add(await press(t, page, chord));
        await sleep(300);
      }
      if (way.has('SendInput')) {
        const keyed = await until(async () => { const log = await t.log('accelerator'); return log.length >= 3 && log; }, 'AcceleratorKeyPressed events');
        assert.deepEqual(keyed.filter((c) => ['ctrl+t', 'f5', 'ctrl+shift+t'].includes(c)), ['ctrl-t', 'f5', 'ctrl-shift-t'].map((c) => c.replace(/-/g, '+')));
        console.log(`spike 1 (${mode}): native menu events: ${JSON.stringify(await t.log('menu'))}`);
      } else {
        console.log(`spike 1 (${mode}): SendInput blocked (locked desktop), accelerator delivery not verified physically`);
      }
      assert.equal(await t.invoke('test_has_focus', { label: `tab-${id}` }), true, 'the focus stays in the tab webview');
      console.log(`spike 1 (${mode}): keys sent by ${[...way]}`);
    } finally {
      await g.close();
      srv.close();
    }
  });
}

test('spike 2: a find webview added after a tab webview is above it and takes the focus', { timeout: 180000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const a = await t.create(`${srv.url}/a`);
    await t.loaded(a, 'Page a');
    await t.invoke('test_spike_webview', { label: 'spike-find', url: `${srv.url}/find`, x: 600, y: 100, width: 300, height: 50 });
    const find = await g.page(`${srv.url}/find`);
    const at = (x, y) => t.invoke('test_hit', { x, y });
    const inFind = [750, 125];
    assert.equal(await at(...inFind), 'spike-find', 'the find webview, added last, is on top of the tab');
    assert.equal(await at(100, 300), `tab-${a}`);
    await t.invoke('test_focus', { label: 'spike-find' });
    await until(() => t.invoke('test_has_focus', { label: 'spike-find' }), 'find takes the Win32 focus');
    assert.equal(await t.invoke('test_has_focus', { label: `tab-${a}` }), false);
    await t.invoke('test_focus', { label: `tab-${a}` });
    await until(() => t.invoke('test_has_focus', { label: `tab-${a}` }), 'the tab takes the focus back');
    await find.focus('#q');
    await find.keyboard.type('abc');
    assert.equal(await find.inputValue('#q'), 'abc', 'typing reaches the find input');

    const b = await t.create(`${srv.url}/b`);
    await t.loaded(b, 'Page b');
    const covered = (await at(...inFind)) === `tab-${b}`;
    assert.equal(await t.invoke('test_raise', { label: 'spike-find' }), true);
    assert.equal(await at(...inFind), 'spike-find', 'raised above the tab added after it');
    assert.equal(await at(100, 300), `tab-${b}`);
    await t.invoke('test_focus', { label: 'spike-find' });
    await until(() => t.invoke('test_has_focus', { label: 'spike-find' }), 'focus returns to find after the raise');
    console.log(`spike 2: a tab created after find covers it without raise: ${covered}`);
  } finally {
    await g.close();
    srv.close();
  }
});

test('spike 4: WebView2 downloads give a forced path, progress, cancel, pause and resume', { timeout: 240000 }, async () => {
  const srv = await startSlowServer({ size: 1024 * 1024, chunks: 20, interval: 200 });
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-spike-dl-'));
  const g = await launchRaw();
  const t = {
    invoke: g.invoke,
    list: () => g.evaluate('window.guppy.tabs.list()').catch(() => []),
    log: (kind, clear = false) => g.invoke('test_log', { kind, clear }),
  };
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const id = (await t.list())[0].id;
    await until(() => t.invoke('test_watch', { id, what: 'downloads', folder }).then(() => true, () => false), 'the tab webview exists');
    const start = (name) => g.evaluate(`window.guppy.tabs.navigate(${id}, ${JSON.stringify(`${srv.url}/${name}`)})`);
    const events = async (dl) => (await t.log('download')).filter((e) => e.id === dl);

    await start('slow.bin');
    const started = await until(async () => (await t.log('download')).find((e) => e.event === 'started'), 'download started');
    assert.equal(started.path, path.join(folder, 'slow.bin'), 'the destination is the forced one');
    assert.equal(started.total, srv.size);
    await until(async () => (await events(started.id)).filter((e) => e.event === 'progress').length >= 2, 'progress events');
    assert.equal(await t.invoke('test_download', { id, download: started.id, action: 'pause' }), true);
    const paused = await until(async () => (await events(started.id)).find((e) => e.event === 'state' && e.state === 'interrupted'), 'paused state');
    assert.equal(paused.canResume, true, 'a paused download can be resumed');
    await sleep(600);
    const frozen = (await events(started.id)).filter((e) => e.event === 'progress').pop().received;
    await sleep(1200);
    assert.equal((await events(started.id)).filter((e) => e.event === 'progress').pop().received, frozen, 'no progress while paused');
    assert.equal(await t.invoke('test_download', { id, download: started.id, action: 'resume' }), true);
    const done = await until(async () => (await events(started.id)).find((e) => e.event === 'state' && e.state === 'completed'), 'completion', 40000);
    assert.equal(done.received, srv.size);
    const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(folder, 'slow.bin'))).digest('hex');
    assert.equal(hash, srv.hash, 'the file is intact after pause/resume');

    await start('other.bin');
    const second = await until(async () => (await t.log('download')).find((e) => e.event === 'started' && e.id !== started.id), 'second download');
    assert.equal(second.path, path.join(folder, 'other.bin'));
    await until(async () => (await events(second.id)).some((e) => e.event === 'progress'), 'second progress');
    assert.equal(await t.invoke('test_download', { id, download: second.id, action: 'cancel' }), true);
    const cancelled = await until(async () => (await events(second.id)).find((e) => e.event === 'state' && e.state === 'interrupted'), 'cancelled state');
    assert.equal(cancelled.canResume, false, 'a cancelled download cannot be resumed');
    await sleep(500);
    assert.equal(fs.existsSync(path.join(folder, 'other.bin')) && fs.statSync(path.join(folder, 'other.bin')).size === srv.size, false, 'no complete file after cancel');
  } finally {
    await g.close();
    srv.close();
  }
});

test('spike 5: BasicAuthenticationRequested gives the realm and takes credentials (Basic and Digest); video fullscreen goes fullscreen', { timeout: 240000 }, async () => {
  const basic = await startAuthServer();
  const digest = await startAuthServer({ scheme: 'digest', realm: 'Digest Zone' });
  const refused = await startAuthServer();
  const web = await serve();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const id = await t.create(`${web.url}/start`);
    await t.loaded(id, 'Page start');
    await t.invoke('test_watch', { id, what: 'auth' });
    const omnibox = g.ui.locator('#omnibox');
    const go = async (url) => { await omnibox.click(); await omnibox.fill(url); await omnibox.press('Enter'); };
    const challenges = async () => t.log('auth');
    const answer = async (command, args) => { await until(async () => { const tab = await t.tab(id); return tab && !tab.loading; }, 'cancelled challenge settled'); await sleep(300); return t.invoke(command, args); };

    await go(basic.url + '/');
    const first = await until(async () => (await challenges())[0], 'basic challenge');
    assert.equal(first.scheme, 'basic');
    assert.equal(first.realm, basic.realm);
    assert.ok(first.uri.startsWith(basic.url));
    assert.equal(await answer('test_auth_answer', { id, challenge: first.id, user: basic.user, password: 'wrong' }), true);
    const second = await until(async () => (await challenges())[1], 'challenge again after wrong credentials');
    assert.equal(second.realm, basic.realm);
    assert.equal(await answer('test_auth_answer', { id, challenge: second.id, user: basic.user, password: basic.pass }), true);
    await t.loaded(id, 'Secret');
    assert.ok(basic.log.authorized >= 1);

    await t.log('auth', true);
    await go(digest.url + '/');
    const dig = await until(async () => (await challenges())[0], 'digest challenge');
    assert.equal(dig.scheme, 'digest');
    assert.equal(dig.realm, 'Digest Zone');
    assert.equal(await answer('test_auth_answer', { id, challenge: dig.id, user: digest.user, password: digest.pass }), true);
    await t.loaded(id, 'Secret');
    assert.ok(digest.log.authorized >= 1);

    await t.log('auth', true);
    await go(refused.url + '/');
    const again = await until(async () => (await challenges())[0], 'challenge before cancel');
    assert.equal(await answer('test_auth_answer', { id, challenge: again.id }), true);
    await until(async () => { const tab = await t.tab(id); return tab && tab.url === refused.url + '/' && !tab.loading; }, 'cancelled challenge settles');

    const video = await t.create(`${web.url}/video`);
    await t.loaded(video, 'Video');
    await t.invoke('test_watch', { id: video, what: 'fullscreen' });
    const page = await g.page(`${web.url}/video`);
    assert.equal((await t.state()).fullscreen, false);
    await page.click('#go');
    await until(async () => (await t.state()).fullscreen === true, 'window fullscreen');
    await page.evaluate(() => document.exitFullscreen());
    await until(async () => (await t.state()).fullscreen === false, 'window back to normal');
    assert.deepEqual(await t.log('fullscreen'), [true, false]);
  } finally {
    await g.close();
    basic.close();
    digest.close();
    refused.close();
    web.close();
  }
});
