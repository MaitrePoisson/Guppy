const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');
const { launchApp, capture, ROOT } = require('../helpers/launch');

const fx = (n) => pathToFileURL(path.join(ROOT, 'tests', 'fixtures', n)).href;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('délai dépassé : ' + label);
}

// Serveur local : /ok (compteur dans le titre : un rechargement le change), /home, /slow (ne répond jamais).
function startServer() {
  let hits = 0;
  const sockets = new Set();
  const page = (title) => `<!doctype html><title>${title}</title><body>${title}</body>`;
  const server = http.createServer((req, res) => {
    if (req.url === '/slow') return;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(page(req.url === '/ok' ? `OK ${++hits}` : 'Accueil HTTP'));
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  return new Promise((res) => server.listen(0, () => res({
    port: server.address().port,
    close: () => { for (const s of sockets) s.destroy(); server.close(); },
  })));
}

test('Navigation : ◀ ▶ ⟳/✕ ⌂ et omnibox', { timeout: 120000 }, async () => {
  const srv = await startServer();
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const omni = win.locator('#omnibox');
    const disabled = (id) => win.locator('#' + id).isDisabled();
    const goto = async (text) => { await omni.click(); await omni.fill(text); await omni.press('Enter'); };
    const at = (url, title) => until(async () => { const t = await act(); return t.url === url && !t.loading && (!title || t.title === title); }, 'onglet sur ' + url);

    // Nouvel onglet sur une page locale : ◀ ▶ grisés, ⌂ actif, omnibox = URL réelle
    await win.evaluate((u) => window.guppy.tabs.create(u), fx('page-a.html'));
    await at(fx('page-a.html'));
    await until(async () => (await omni.inputValue()) === fx('page-a.html'), 'omnibox = URL de l\'onglet');
    assert.strictEqual(await disabled('back'), true);
    assert.strictEqual(await disabled('forward'), true);
    assert.strictEqual(await disabled('home'), false);
    assert.strictEqual(await win.locator('#reload').getAttribute('data-mode'), 'reload');

    // Focus : tout le texte est sélectionné
    await omni.click();
    assert.deepStrictEqual(await omni.evaluate((e) => [e.selectionStart, e.selectionEnd, e.value.length]), [0, fx('page-a.html').length, fx('page-a.html').length]);

    // Échap : la saisie est abandonnée, l'URL réelle revient
    await omni.fill('texte abandonné');
    await omni.press('Escape');
    assert.strictEqual(await omni.inputValue(), fx('page-a.html'));

    // Entrée sur une URL file:// ; ◀ devient actif
    await goto(fx('page-b.html'));
    await at(fx('page-b.html'), 'Page B');
    await until(async () => (await omni.inputValue()) === fx('page-b.html'), 'omnibox sur B');
    await until(async () => !(await disabled('back')), '◀ actif');
    assert.strictEqual(await disabled('forward'), true);

    // Saisie sans protocole : localhost:port/ok → http://localhost:port/ok
    const ok = `http://localhost:${srv.port}/ok`;
    await goto(`localhost:${srv.port}/ok`);
    await at(ok, 'OK 1');
    await until(async () => (await omni.inputValue()) === ok, 'omnibox sur http local');

    // Retour, avance
    await win.click('#back');
    await at(fx('page-b.html'), 'Page B');
    await until(async () => !(await disabled('forward')), '▶ actif');
    await win.click('#forward');
    await at(ok, 'OK 1');

    // Recharger : le serveur compte une visite de plus
    await win.click('#reload');
    await at(ok, 'OK 2');

    // Stop : /slow ne répond jamais ; ⟳ devient ✕, un clic arrête réellement le chargement
    await goto(`http://localhost:${srv.port}/slow`);
    await until(async () => (await win.locator('#reload').getAttribute('data-mode')) === 'stop', '⟳ devient ✕');
    await capture(g, 'm6-navigation');
    await win.click('#reload');
    await until(async () => !(await act()).loading, 'chargement stoppé');
    await until(async () => (await win.locator('#reload').getAttribute('data-mode')) === 'reload', '✕ redevient ⟳');
    assert.strictEqual((await act()).url, ok, 'la page précédente reste affichée');
    await until(async () => (await omni.inputValue()) === ok, 'omnibox restaurée après stop');

    // Accueil : ouvre la page d'accueil des réglages
    const home = `http://localhost:${srv.port}/home`;
    await win.evaluate((u) => window.guppy.settings.set({ homepage: u }), home);
    await win.click('#home');
    await at(home, 'Accueil HTTP');

    // Changement d'onglet : l'omnibox suit l'onglet actif
    const [first] = await tabs();
    await win.evaluate((id) => window.guppy.tabs.activate(id), first.id);
    await until(async () => (await omni.inputValue()) === (await act()).url, 'omnibox suit l\'onglet');
    assert.notStrictEqual(await omni.inputValue(), home);

    // Arguments invalides refusés
    assert.ok(await win.evaluate(() => window.guppy.tabs.action(1, 'explose').then(() => false, () => true)));
  } finally {
    await g.close();
    srv.close();
  }
});
