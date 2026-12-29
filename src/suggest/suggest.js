// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const api = window.guppySuggest;
const list = document.getElementById('list');
const SVG = 'http://www.w3.org/2000/svg';

const icon = (symbol) => {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', `../theme/icons.svg#i-${symbol}`);
  svg.append(use);
  return svg;
};

const span = (className, textContent) => Object.assign(document.createElement('span'), { className, textContent });

const render = ({ rows, selected }) => {
  list.replaceChildren(...rows.map((row, index) => {
    const node = document.createElement('li');
    node.className = 'row';
    node.setAttribute('role', 'option');
    node.setAttribute('aria-selected', String(index === selected));
    node.append(icon(row.bookmark ? 'star' : 'history'), span('title', row.title || row.url), span('url', row.url));
    node.addEventListener('mousedown', (e) => { e.preventDefault(); api.pick(index).catch(() => {}); });
    return node;
  }));
};

const load = () => api.rows().then(render);
api.onChange(load).ready.then(load);
