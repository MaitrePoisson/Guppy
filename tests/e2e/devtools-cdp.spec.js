// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { launchApp } = require('../helpers/launch');
const { twoHosts } = require('../helpers/two-hosts');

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

const SIX = ['Network.requestWillBeSent', 'Network.responseReceived', 'Network.loadingFinished', 'Network.loadingFailed', 'Runtime.consoleAPICalled', 'Runtime.exceptionThrown'];

const PAGE = (resources) => `<title>Probe</title><body>probe
<script>
window.run = (tag) => {
  fetch('/data.json?' + tag);
  console.log('hello ' + tag);
  console.warn('careful ' + tag);
  console.error('bad ' + tag);
  setTimeout(() => { throw new Error('boom ' + tag); }, 0);
  const tracker = document.createElement('img');
  tracker.src = '${resources}/banner.png?' + tag;
  document.body.appendChild(tracker);
  fetch('${resources}/ad.json?' + tag).catch(() => {});
  fetch('/missing-host-refused', { method: 'POST', body: tag }).catch(() => {});
  fetch('http://127.0.0.1:1/never?' + tag).catch(() => {});
};
</script></body>`;

test('devtools cdp: six events reach the sink, calls answer, and an unsubscribe silences everything', { timeout: 240000 }, async () => {
  const hosts = await twoHosts(PAGE);
  const g = await launchApp({ language: 'en', env: { GUPPY_ADBLOCK_RULES: '||localhost^$third-party\n' } });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), hosts.page + '/');
    const tab = await until(async () => (await tabs()).find((t) => t.title === 'Probe' && !t.loading), 'page loaded');
    const web = await g.page(`${hosts.page}/`);
    const probe = (action, extra = {}) => invoke('test_cdp_probe', { id: tab.id, action, ...extra });
    const events = async () => (await probe('events')).map((e) => e.name);

    assert.deepEqual(await probe('subscribe'), { subscriptions: 6, received: 0 });
    await probe('subscribe');
    assert.equal((await probe('reset')).subscriptions, 6, 'subscribing twice replaces, never doubles');

    await web.evaluate(() => window.run('one'));
    await until(async () => { const seen = await events(); return SIX.every((name) => seen.includes(name)); }, 'the six events arrived');
    const first = await probe('events');
    const named = (name) => first.filter((e) => e.name === name).map((e) => e.event);
    assert.ok(named('Runtime.consoleAPICalled').some((e) => e.type === 'warning' && e.args[0].value === 'careful one'), 'console.warn carries its text');
    assert.ok(named('Runtime.exceptionThrown').some((e) => /boom one/.test(e.exceptionDetails.exception.description)), 'the exception carries its message');
    assert.ok(named('Network.requestWillBeSent').some((e) => e.request.url.endsWith('/data.json?one')), 'the fetch was announced');

    const answer = await probe('call', { method: 'Runtime.evaluate', params: JSON.stringify({ expression: '1+1', returnByValue: true }) });
    assert.equal(answer.result.value, 2);
    await assert.rejects(probe('call', { method: 'No.suchMethod' }), /./);

    await sleep(1500);
    const all = await probe('events');
    const byId = (id) => all.filter((e) => e.event.requestId === id).map((e) => ({ name: e.name, status: e.event.response && e.event.response.status, errorText: e.event.errorText, blockedReason: e.event.blockedReason, type: e.event.type }));
    const verdict = all
      .filter((e) => e.name === 'Network.requestWillBeSent' && /(banner\.png|ad\.json)\?one/.test(e.event.request.url))
      .map((e) => ({ url: e.event.request.url.replace(/^http:\/\/localhost:\d+/, ''), type: e.event.type, chain: byId(e.event.requestId) }));
    console.log('CDP verdict for blocked requests', JSON.stringify(verdict));
    const blockedImage = verdict.find((v) => v.url.startsWith('/banner.png'));
    assert.deepEqual(blockedImage.chain.map((c) => c.name), ['Network.requestWillBeSent', 'Network.responseReceived', 'Network.loadingFinished']);
    assert.equal(blockedImage.chain[1].status, 403, 'CDP sees the synthetic response as a plain 403');
    const blockedFetch = verdict.find((v) => v.url.startsWith('/ad.json'));
    assert.deepEqual(blockedFetch.chain.map((c) => [c.name, c.errorText]), [['Network.requestWillBeSent', undefined], ['Network.loadingFailed', 'net::ERR_FAILED']], 'a cross-origin fetch fails on CORS, with no status');

    await probe('unsubscribe');
    assert.equal((await probe('reset')).subscriptions, 0);
    await web.evaluate(() => window.run('two'));
    await sleep(1500);
    assert.deepEqual(await probe('events'), [], 'no event reaches the sink after the unsubscribe');
    assert.equal((await probe('unsubscribe')).subscriptions, 0, 'unsubscribing twice is harmless');
  } finally {
    await g.close();
    hosts.close();
  }
});
