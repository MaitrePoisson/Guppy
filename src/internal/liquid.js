// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const clamp = (value) => Math.min(1, Math.max(0, value));
const ease = (value) => value * value * (3 - 2 * value);
const mix = (a, b, value) => a + (b - a) * value;
const FRAMES = 40;

const goo = () => {
  if (document.getElementById('goo')) return;
  const make = (name, attributes) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  };
  const svg = make('svg', { class: 'goo-defs', 'aria-hidden': 'true', width: '0', height: '0' });
  const filter = make('filter', { id: 'goo', x: '-20%', y: '-60%', width: '140%', height: '220%', 'color-interpolation-filters': 'sRGB' });
  filter.append(
    make('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: '5', result: 'blur' }),
    make('feColorMatrix', { in: 'blur', values: '1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 22 -10' }),
  );
  svg.append(filter);
  document.body.append(svg);
};

const bodies = (from, to, time) => {
  const start = from.left + from.width / 2;
  const end = to.left + to.width / 2;
  const at = (delay, span) => mix(start, end, ease(clamp((time - delay) / span)));
  const width = mix(from.width, to.width, ease(time));
  const height = to.height;
  const pull = Math.sin(Math.PI * clamp(time / 0.85));
  const settle = time > 0.62 ? Math.sin((time - 0.62) * 24) * (1 - time) * 0.34 : 0;
  const blob = (x, w, h, drift = 0) => ({ left: x - w / 2, top: to.top + (height - h) / 2 + drift, width: w, height: h });
  const head = at(0, 0.62);
  const tail = at(0.2, 0.68);
  const merge = ease(clamp((time - 0.6) / 0.35));
  return [
    blob(head, width * (1 - 0.28 * pull + settle), height * (1 - 0.06 * pull - settle * 0.6)),
    blob(tail, width * (1 - 0.5 * pull), height * (1 - 0.34 * pull)),
    blob((head + tail) / 2, Math.abs(head - tail), height * mix(0.62, 0.34, pull)),
    ...[1, 2, 3].map((k) => {
      const size = mix(height * (0.78 - 0.1 * k), height * 0.5, merge);
      return blob(at(0.08 + 0.09 * k, 0.6), size, size, Math.sin(time * 9 + k * 2.1) * height * 0.3 * pull);
    }),
  ];
};

window.liquid = (box, current) => {
  goo();
  const layer = Object.assign(document.createElement('span'), { className: 'drop' });
  layer.setAttribute('aria-hidden', 'true');
  const blobs = Array.from({ length: 6 }, () => document.createElement('i'));
  layer.append(...blobs);
  layer.hidden = true;
  box.classList.add('liquid');
  box.prepend(layer);
  let goal = null;
  let ink = 0;

  const frame = ({ left, top, width, height }) => ({ left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  const rectOf = (node) => ({ left: node.offsetLeft, top: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight });

  function rest() {
    for (const node of [layer, ...blobs]) for (const running of node.getAnimations()) running.cancel();
    clearTimeout(ink);
    box.classList.remove('flowing', 'inked');
    layer.hidden = true;
  }

  function flow(from, to) {
    const duration = parseFloat(getComputedStyle(layer).getPropertyValue('--gp-duration-flow'));
    if (!from || !duration || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    layer.hidden = false;
    box.classList.add('flowing');
    ink = setTimeout(() => box.classList.add('inked'), duration * 0.55);
    const sameRow = from.top === to.top;
    const steps = Array.from({ length: FRAMES + 1 }, (_, i) => (sameRow ? bodies(from, to, i / FRAMES) : blobs.map(() => (i ? to : from))));
    blobs.forEach((blob, part) => {
      const running = blob.animate(steps.map((step) => frame(step[part])), { duration, easing: 'linear', fill: 'forwards' });
      if (!part) running.onfinish = rest;
    });
    layer.animate([{ opacity: 1 }, { opacity: 0.5, offset: 0.25 }, { opacity: 0.5, offset: 0.6 }, { opacity: 1 }], { duration });
  }

  function place() {
    const node = current();
    if (!node || !node.offsetWidth) return;
    const to = rectOf(node);
    if (goal && Object.entries(to).every(([side, value]) => goal[side] === value)) return;
    const from = layer.hidden ? goal : rectOf(blobs[0]);
    goal = to;
    rest();
    flow(from, to);
  }

  new ResizeObserver(place).observe(box);
  box.addEventListener('change', place);
  return place;
};
