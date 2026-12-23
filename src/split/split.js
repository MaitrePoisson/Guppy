// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const split = window.guppySplit;
const bar = document.getElementById('bar');
let grab = 0;
let x = 0;
let frame = 0;
let dragging = false;

const place = (e) => e.screenX - grab;
const send = (done) => { frame = 0; split.drag(x, done); };

bar.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  bar.setPointerCapture(e.pointerId);
  grab = e.clientX - window.innerWidth / 2;
  x = place(e);
  dragging = true;
  bar.classList.add('dragging');
});
bar.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  x = place(e);
  if (!frame) frame = requestAnimationFrame(() => send());
});
bar.addEventListener('lostpointercapture', () => {
  if (!dragging) return;
  dragging = false;
  cancelAnimationFrame(frame);
  bar.classList.remove('dragging');
  send(true);
});
bar.addEventListener('dblclick', () => split.reset());
