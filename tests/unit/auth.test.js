const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
// auth.js imports electron (through security.js): replaced by a stub; BrowserWindow is injected below.
require.cache[require.resolve('electron')] = { id: 'electron', filename: 'electron', loaded: true, exports: { shell: {} } };
const { createAuth, describeLogin, normalizeRealm, validAnswer } = require('../../src/main/auth');

test('describeLogin: site is the request origin, host:port for a proxy', () => {
  assert.deepStrictEqual(describeLogin('http://127.0.0.1:8080/a/b?x=1', { host: '127.0.0.1', port: 8080, realm: 'R' }), { site: 'http://127.0.0.1:8080', realm: 'R', proxy: false });
  assert.strictEqual(describeLogin('https://example.com/x', { host: 'example.com', port: 443 }).site, 'https://example.com');
  const p = describeLogin('http://example.com/', { isProxy: true, host: 'proxy.lan', port: 3128, realm: 'corp' });
  assert.deepStrictEqual(p, { site: 'proxy.lan:3128', realm: 'corp', proxy: true });
  assert.strictEqual(describeLogin('not a url', { host: 'h', port: 1 }).site, 'h:1'); // unusable URL: falls back to the auth host
  assert.strictEqual(describeLogin('file:///x', {}).site, '');
});

test('normalizeRealm: text only, one line, bounded', () => {
  assert.strictEqual(normalizeRealm('  My   Realm \n'), 'My Realm');
  assert.strictEqual(normalizeRealm('a\u0000b‮c'), 'a b c'); // control and bidi characters
  assert.strictEqual(normalizeRealm('x'.repeat(500)).length, 100);
  assert.strictEqual(normalizeRealm(undefined), '');
  assert.strictEqual(normalizeRealm(42), '');
});

test('validAnswer: null or two bounded strings', () => {
  assert.ok(validAnswer(null));
  assert.ok(validAnswer({ user: '', pass: 'p' }));
  for (const bad of [undefined, {}, { user: 'u' }, { user: 1, pass: 'p' }, { user: 'u', pass: 'p'.repeat(1001) }, 'x']) assert.ok(!validAnswer(bad));
});

// Fake BrowserWindow: enough surface for createAuth.
class FakeWindow extends EventEmitter {
  constructor() { super(); this.webContents = new EventEmitter(); this.webContents.setWindowOpenHandler = () => {}; this.destroyed = false; FakeWindow.last = this; }
  setMenuBarVisibility() {} setPosition() {} isDestroyed() { return this.destroyed; } loadFile() { return Promise.resolve(); }
  close() { this.destroyed = true; this.emit('closed'); }
}
const parent = { isDestroyed: () => false, getBounds: () => ({ x: 0, y: 0, width: 1000 }) };
const i18n = { t: (k) => k, get: () => ({ lang: 'en', messages: {} }) };
const setup = () => {
  const calls = [];
  const auth = createAuth({ i18n, BrowserWindow: FakeWindow });
  const tab = new EventEmitter();
  const cb = (...a) => calls.push(a);
  return { auth, tab, cb, calls };
};

test('request: sign in hands the credentials to the callback once', () => {
  const { auth, tab, cb, calls } = setup();
  auth.request(parent, tab, { url: 'http://h:1/' }, { host: 'h', port: 1, realm: 'R' }, cb);
  const wc = FakeWindow.last.webContents;
  assert.ok(auth.owns(wc));
  assert.strictEqual(auth.info(wc).site, 'http://h:1');
  assert.throws(() => auth.answer(wc, { user: 1 }), /invalid answer/);
  auth.answer(wc, { user: 'u', pass: 'p' });
  assert.deepStrictEqual(calls, [['u', 'p']]); // the closing of the window does not cancel a second time
  assert.ok(!auth.owns(wc));
  assert.throws(() => auth.answer(wc, null), /invalid answer/); // no dialog any more
});

test('request: cancel, closing the window and closeFor answer without credentials', () => {
  for (const end of [(a, wc) => a.answer(wc, null), () => FakeWindow.last.close(), (a, _wc, tab) => a.closeFor(tab)]) {
    const { auth, tab, cb, calls } = setup();
    auth.request(parent, tab, { url: 'http://h:1/' }, { host: 'h', port: 1 }, cb);
    end(auth, FakeWindow.last.webContents, tab);
    assert.deepStrictEqual(calls, [[]]);
  }
});

test('request: one dialog per tab, a second request is refused; a navigation of the tab closes the dialog', () => {
  const { auth, tab, cb, calls } = setup();
  auth.request(parent, tab, { url: 'http://h:1/' }, { host: 'h' }, cb);
  const first = FakeWindow.last;
  const second = (...a) => calls.push(['second', ...a]);
  auth.request(parent, tab, { url: 'http://h:1/' }, { host: 'h' }, second);
  assert.strictEqual(FakeWindow.last, first);
  assert.deepStrictEqual(calls, [['second']]);
  tab.emit('did-start-navigation', {}, 'http://h:1/b', false, true);
  assert.deepStrictEqual(calls, [['second'], []]);
});

test('request: a callback that throws (request already gone) is swallowed', () => {
  const { auth, tab } = setup();
  auth.request(parent, tab, { url: 'http://h:1/' }, { host: 'h' }, () => { throw new Error('gone'); });
  assert.doesNotThrow(() => auth.closeFor(tab));
});
