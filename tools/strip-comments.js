// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const { commentRanges, listFiles } = require('./check-no-comments');

const root = path.join(__dirname, '..');

function removeRange(text, start, end) {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const newline = text.indexOf('\n', end);
  const lineEnd = newline === -1 ? text.length : newline;
  const before = text.slice(lineStart, start);
  const after = text.slice(end, lineEnd);
  if (before.trim() === '' && after.trim() === '') return text.slice(0, lineStart) + text.slice(newline === -1 ? lineEnd : lineEnd + 1);
  if (after.trim() === '') return text.slice(0, start - (before.length - before.trimEnd().length)) + text.slice(end);
  if (before.trim() === '' || /\s$/.test(before)) return text.slice(0, start) + text.slice(end).replace(/^[ \t]+/, '');
  const glued = /\S$/.test(before) && /^\S/.test(after);
  return text.slice(0, start) + (glued ? ' ' : '') + text.slice(end);
}

function strip(file, source) {
  const ranges = commentRanges(file, source).sort((a, b) => b[0] - a[0]);
  let text = source;
  for (const [start, end] of ranges) text = removeRange(text, start, end);
  return text.replace(/^(?:[ \t]*\r?\n)+/, '');
}

function parseJs(source) {
  for (const sourceType of ['script', 'module']) {
    try {
      return acorn.parse(source, { ecmaVersion: 'latest', sourceType, allowHashBang: true, allowReturnOutsideFunction: true });
    } catch (error) {
      if (sourceType === 'module') throw error;
    }
  }
}

function shape(source) {
  return JSON.stringify(parseJs(source), (key, value) => (key === 'start' || key === 'end' ? undefined : value));
}

function scripts(html) {
  const found = [];
  const blocks = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let m;
  while ((m = blocks.exec(html))) if (/^(|module|text\/javascript|application\/javascript)$/i.test((m[1].match(/\btype\s*=\s*["']?([^"'\s>]+)/i) || [])[1] || '')) found.push(m[2]);
  return found;
}

function squeeze(text) {
  return text.replace(/\s+/g, '');
}

function verify(file, source, result) {
  const ext = path.extname(file);
  if (ext === '.js') {
    if (shape(source) !== shape(result)) throw new Error('the syntax tree changed');
  } else if (ext === '.html') {
    const before = scripts(source);
    const after = scripts(result);
    if (before.length !== after.length || before.some((code, i) => shape(code) !== shape(after[i]))) throw new Error('a script changed');
  }
  const ranges = commentRanges(file, source).sort((a, b) => b[0] - a[0]);
  let rest = source;
  for (const [start, end] of ranges) rest = rest.slice(0, start) + rest.slice(end);
  if (squeeze(rest) !== squeeze(result)) throw new Error('something other than comments was removed');
  if (commentRanges(file, result).length) throw new Error('a comment is left');
}

function run(files) {
  let total = 0;
  for (const file of files) {
    const full = path.join(root, file);
    const source = fs.readFileSync(full, 'utf8');
    const ranges = commentRanges(file, source);
    if (ranges.length === 0) continue;
    const result = strip(file, source);
    try {
      verify(file, source, result);
    } catch (error) {
      console.error(`${file} : ${error.message}, not written`);
      process.exitCode = 1;
      continue;
    }
    fs.writeFileSync(full, result);
    total += ranges.length;
    console.log(`${file} : ${ranges.length} -> 0`);
  }
  console.log(`${total} comments removed`);
}

if (require.main === module) run(process.argv.length > 2 ? process.argv.slice(2) : listFiles().filter((f) => path.extname(f) !== '.json' && path.extname(f) !== '.rs'));

module.exports = { strip, verify };
