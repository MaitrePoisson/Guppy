// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const main = document.getElementById('reader');
const BLOCKS = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,figcaption,td,th';

const add = (tag, text) => {
  const element = document.createElement(tag);
  element.textContent = text;
  main.append(element);
};

const render = (view) => {
  main.replaceChildren();
  if (view.status !== 'ok') return add('p', t(view.status === 'empty' ? 'reader.empty' : 'reader.missing'));
  const { article } = view;
  document.title = article.title;
  add('h1', article.title);
  const inert = new DOMParser().parseFromString(article.html, 'text/html');
  for (const block of inert.body.querySelectorAll(BLOCKS)) {
    const text = block.textContent.trim();
    if (text) add('p', text);
  }
};

window.i18nReady.then(() => window.guppyInternal.reader.get()).then(render, () => render({ status: 'missing' }));
