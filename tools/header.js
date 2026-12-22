// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const LINES = ['Copyright (c) 2026 Maître Poisson.', 'All rights reserved except under the conditions of the LICENSE file.'];
const SLASHES = ['// ', ''];
const HASH = ['# ', ''];
const STYLES = { '.js': SLASHES, '.rs': SLASHES, '.css': ['/* ', ' */'], '.html': ['<!-- ', ' -->'], '.ps1': HASH, '.py': HASH, '.toml': HASH, '.yaml': HASH, '.nsh': ['; ', ''] };
const EXCLUDED = [/^src-tauri\/gen\//, /(^|\/)target\//, /(^|\/)node_modules\//, /^\.athanor\//, /^deliverable\//, /^dist-tauri\//];

function lineEnd(source, at) {
  const newline = source.indexOf('\n', at);
  return newline === -1 ? source.length : newline + 1;
}

function place(file, source) {
  const style = STYLES[path.extname(file)];
  if (!style) return null;
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const bom = source.startsWith('\uFEFF') ? 1 : 0;
  let at = bom;
  if (source.startsWith('#!', at)) at = lineEnd(source, at);
  const doctype = path.extname(file) === '.html' && source.slice(at).match(/^<!doctype[^>]*>[ \t]*(\r?\n|$)/i);
  if (doctype) at += doctype[0].length;
  const header = LINES.map((line) => style[0] + line + style[1]).join(eol) + eol;
  const lead = at > bom && source[at - 1] !== '\n' ? eol : '';
  return { at, header, lead };
}

function headerSpan(file, source) {
  const p = place(file, source);
  return p && source.startsWith(p.header, p.at) ? [p.at, p.at + p.header.length] : null;
}

function addHeader(file, source) {
  const p = place(file, source);
  if (!p || source.startsWith(p.header, p.at)) return source;
  return source.slice(0, p.at) + p.lead + p.header + source.slice(p.at);
}

function listFiles(extensions) {
  const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });
  const wanted = extensions && extensions.length ? extensions.map((e) => '.' + e.replace(/^\./, '')) : Object.keys(STYLES);
  return out.split('\0').filter((f) => f && wanted.includes(path.extname(f)) && !EXCLUDED.some((r) => r.test(f)));
}

module.exports = { LINES, STYLES, addHeader, headerSpan, listFiles, root };
