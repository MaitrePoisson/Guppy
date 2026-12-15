'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveInput } = require('../../src/main/url');

const DDG = 'https://duckduckgo.com/?q=';
const GGL = 'https://www.google.com/search?q=';

const cases = [
  ['example.com', 'duckduckgo', 'https://example.com'],
  ['  example.com  ', 'duckduckgo', 'https://example.com'],
  ['www.example.co.uk/a/b?x=1#h', 'duckduckgo', 'https://www.example.co.uk/a/b?x=1#h'],
  ['example.com:8080/path', 'duckduckgo', 'https://example.com:8080/path'],
  ['localhost', 'duckduckgo', 'http://localhost'],
  ['localhost:3000', 'duckduckgo', 'http://localhost:3000'],
  ['localhost:3000/app?x=1', 'duckduckgo', 'http://localhost:3000/app?x=1'],
  ['192.168.1.1', 'duckduckgo', 'http://192.168.1.1'],
  ['192.168.1.1:8080/admin', 'duckduckgo', 'http://192.168.1.1:8080/admin'],
  ['[::1]:8080', 'duckduckgo', 'http://[::1]:8080'],
  ['http://a.b', 'duckduckgo', 'http://a.b'],
  ['https://example.com/x?y=z', 'google', 'https://example.com/x?y=z'],
  ['guppy://history', 'duckduckgo', 'guppy://history'],
  ['file:///C:/test/page.html', 'duckduckgo', 'file:///C:/test/page.html'],
  ['HTTP://Example.com', 'duckduckgo', 'HTTP://Example.com'],
  ['chat perdu', 'duckduckgo', DDG + 'chat%20perdu'],
  ['chat perdu', 'google', GGL + 'chat%20perdu'],
  ['chat perdu', 'inconnu', DDG + 'chat%20perdu'],
  ['chat', 'duckduckgo', DDG + 'chat'],
  ['a&b=c d', 'duckduckgo', DDG + 'a%26b%3Dc%20d'],
  ['example.com is down', 'duckduckgo', DDG + 'example.com%20is%20down'],
  ['e.g.', 'duckduckgo', DDG + 'e.g.'],
  ['javascript:alert(1)', 'duckduckgo', DDG + 'javascript%3Aalert(1)'],
  ['JavaScript:alert(1)', 'google', GGL + 'JavaScript%3Aalert(1)'],
  ['data:text/html,<h1>x</h1>', 'duckduckgo', DDG + 'data%3Atext%2Fhtml%2C%3Ch1%3Ex%3C%2Fh1%3E'],
  ['mailto:a@b.fr', 'duckduckgo', DDG + 'mailto%3Aa%40b.fr'],
  ['café', 'duckduckgo', DDG + 'caf%C3%A9'],
];
for (const [input, engine, expected] of cases) {
  test(`resolveInput(${JSON.stringify(input)}, ${engine})`, () => {
    assert.equal(resolveInput(input, engine), expected);
  });
}

test('saisie vide ou non textuelle → null', () => {
  for (const v of ['', '   ', '\t\n', null, undefined]) assert.equal(resolveInput(v, 'google'), null);
});

test("saisie : schéma sans hôte → recherche ; domaine IDN → adresse https", () => {
  assert.match(resolveInput('http://', 'duckduckgo'), /^https:\/\/duckduckgo\.com\/\?q=/);
  assert.strictEqual(resolveInput('café.fr', 'duckduckgo'), 'https://café.fr');
});
