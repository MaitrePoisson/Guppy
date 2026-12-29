// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
'use strict';
window.createBudget = ({ el, sizeText }) => {
  const $ = (id) => document.getElementById(id);
  let last = null;

  const cell = (row, text, cls) => {
    const c = el('td', cls, row);
    c.textContent = text;
    return c;
  };

  const set = (budget) => {
    last = budget;
    const [weight, requests, blocked, third, ram] = ['weight', 'requests', 'blocked', 'third', 'ram'].map((n) => $(`b-${n}`));
    weight.textContent = sizeText(budget.bytes);
    requests.textContent = String(budget.requests);
    blocked.textContent = String(budget.blocked);
    third.textContent = String(budget.thirdParty);
    ram.textContent = budget.ram ? (budget.ram.approx ? window.t('devtools.budget.approx', { size: sizeText(budget.ram.bytes) }) : sizeText(budget.ram.bytes)) : '—';
    const top = budget.top || [];
    $('b-top').hidden = top.length === 0;
    const rows = top.map(([domain, bytes]) => {
      const row = document.createElement('tr');
      cell(row, domain, 'dom');
      cell(row, sizeText(bytes), 'num');
      cell(row, `${budget.bytes ? Math.round((bytes * 100) / budget.bytes) : 0}%`, 'num');
      const bar = el('span', 'bar-fill', el('span', 'bar-track', cell(row, '', 'barcell')));
      bar.parentNode.setAttribute('aria-hidden', 'true');
      bar.style.width = `${top[0][1] ? Math.max(2, Math.round((bytes * 100) / top[0][1])) : 0}%`;
      return row;
    });
    $('b-rows').replaceChildren(...rows);
  };

  return {
    set,
    repaint() {
      if (last) set(last);
    },
  };
};
