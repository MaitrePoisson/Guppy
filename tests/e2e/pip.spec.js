// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const PAGE = `<title>Film</title><canvas width="320" height="180"></canvas><video></video><script>
window.start = async () => {
  const paint = document.querySelector('canvas').getContext('2d');
  let n = 0;
  setInterval(() => { paint.fillStyle = n++ % 2 ? 'red' : 'blue'; paint.fillRect(0, 0, 320, 180); }, 100);
  const sound = new AudioContext();
  const tone = sound.createOscillator();
  const quiet = sound.createGain();
  quiet.gain.value = 0.002;
  const out = sound.createMediaStreamDestination();
  tone.connect(quiet).connect(out);
  tone.start();
  const video = document.querySelector('video');
  video.srcObject = new MediaStream([...document.querySelector('canvas').captureStream(10).getTracks(), ...out.stream.getTracks()]);
  await video.play();
};
</script>`;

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

test('the video floats in its own window, from the shortcut, the button and the tab menu', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(request.url === '/film' ? PAGE : '<title>Text</title><p>no video</p>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  const invoke = (cmd, args) => g.ui.evaluate(([c, a]) => window.__TAURI__.core.invoke(c, a), [cmd, args]);
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const button = g.ui.locator('#pip');
  try {
    await until(async () => (await tabs()).length === 1, 'first tab');
    const film = (await tabs())[0].id;
    await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [film, `${base}/film`]);
    const page = await g.page('/film');
    await until(async () => (await tabs())[0].title === 'Film', 'the page is loaded');
    assert.equal(await button.isVisible(), false, 'no button without sound');
    await page.evaluate(() => window.start());
    const floats = () => page.evaluate(() => !!document.pictureInPictureElement);
    const marked = async (wanted) => until(async () => (await tabs()).find((t) => t.id === film).pip === wanted && (await floats()) === wanted, `floating ${wanted}`);
    await until(async () => button.isVisible(), 'the button shows with the sound');

    await invoke('test_shortcut', { chord: 'alt+p' });
    await marked(true);
    await until(async () => (await button.getAttribute('aria-pressed')) === 'true', 'the button is pressed');

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${base}/text`);
    await until(async () => (await tabs()).some((t) => t.title === 'Text' && t.active), 'another tab');
    await sleep(800);
    assert.equal(await floats(), true, 'still floating from another tab');
    await invoke('test_shortcut', { chord: 'alt+p' });
    await until(async () => g.pages().some((p) => p.url().includes('toast.html#novideo')), 'told there is no video');

    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), film);
    await page.evaluate(() => document.exitPictureInPicture());
    await marked(false);

    await button.click();
    await marked(true);

    await invoke('test_context_menu');
    await g.ui.evaluate((id) => window.guppy.tabs.menu(id, 100, 20), film);
    await until(async () => (await invoke('test_context_menu'))?.entries?.some((e) => e.id === 'tab.pip' && e.label === 'Close floating video'), 'the menu entry');
    assert.equal(await invoke('test_context_pick', { id: 'tab.pip' }), true);
    await marked(false);
  } finally {
    await g.close();
    server.closeAllConnections();
    server.close();
  }
});
