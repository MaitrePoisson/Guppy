const test = require('node:test');
const assert = require('node:assert');
// security.js imports electron : we replace the module with a stub to test the pure function.
require.cache[require.resolve('electron')] = { id: 'electron', filename: 'electron', loaded: true, exports: { shell: {} } };
const { pageNavigation, denyPermissions } = require('../../src/main/security');

test('pageNavigation : allowlist of page-initiated navigations', () => {
  assert.strictEqual(pageNavigation('https://a.org/x'), 'allow');
  assert.strictEqual(pageNavigation('http://a.org'), 'allow');
  assert.strictEqual(pageNavigation('mailto:a@b.c'), 'external');
  assert.strictEqual(pageNavigation('tel:+33123'), 'external');
  for (const u of ['javascript:alert(1)', 'data:text/html,x', 'file:///C:/x', 'ftp://a/b', 'foo://bar', 'about:blank', 'not a url']) assert.strictEqual(pageNavigation(u), 'block', u);
  assert.strictEqual(pageNavigation('guppy://settings', 'guppy://home/'), 'allow');
  assert.strictEqual(pageNavigation('guppy://settings', 'https://a.org'), 'block');
});

test('denyPermissions : fullscreen and copy allowed, everything else denied', () => {
  let req, chk;
  denyPermissions({ setPermissionRequestHandler: (f) => { req = f; }, setPermissionCheckHandler: (f) => { chk = f; } });
  for (const p of ['fullscreen', 'clipboard-sanitized-write']) { assert.strictEqual(chk(null, p), true); req(null, p, (ok) => assert.strictEqual(ok, true)); }
  for (const p of ['geolocation', 'notifications', 'media', 'clipboard-read']) { assert.strictEqual(chk(null, p), false); req(null, p, (ok) => assert.strictEqual(ok, false)); }
});
