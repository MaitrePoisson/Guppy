const test = require('node:test');
const assert = require('node:assert');
// security.js importe electron : on remplace le module par un stub pour tester la fonction pure.
require.cache[require.resolve('electron')] = { id: 'electron', filename: 'electron', loaded: true, exports: { shell: {} } };
const { pageNavigation } = require('../../src/main/security');

test('pageNavigation : liste blanche des navigations initiées par une page', () => {
  assert.strictEqual(pageNavigation('https://a.org/x'), 'allow');
  assert.strictEqual(pageNavigation('http://a.org'), 'allow');
  assert.strictEqual(pageNavigation('mailto:a@b.c'), 'external');
  assert.strictEqual(pageNavigation('tel:+33123'), 'external');
  for (const u of ['javascript:alert(1)', 'data:text/html,x', 'file:///C:/x', 'ftp://a/b', 'foo://bar', 'about:blank', 'pas une url']) assert.strictEqual(pageNavigation(u), 'block', u);
  assert.strictEqual(pageNavigation('guppy://settings', 'guppy://home/'), 'allow');
  assert.strictEqual(pageNavigation('guppy://settings', 'https://a.org'), 'block');
});
