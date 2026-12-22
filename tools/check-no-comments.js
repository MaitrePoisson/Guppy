// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const acorn = require('acorn');
const { headerSpan } = require('./header');

const root = path.join(__dirname, '..');
const BACKSLASH = String.fromCharCode(92);
const CHAR_LITERAL = new RegExp(["^'(?:", BACKSLASH, BACKSLASH, "(?:x[0-9a-fA-F]{2}|u", BACKSLASH, "{[0-9a-fA-F_]+", BACKSLASH, "}|.)|[^", BACKSLASH, BACKSLASH, "'])'"].join(''));
const EXTENSIONS = new Set(['.rs', '.js', '.css', '.html', '.json', '.nsh', '.ps1', '.py', '.toml', '.yaml', '.gitignore', '.gitattributes']);
const EXCLUDED = [/^src-tauri\/gen\//, /^src-tauri\/target\//, /^\.build\//, /(^|\/)node_modules\//, /(^|\/)package-lock\.json$/];

function jsComments(source) {
  const found = [];
  for (const sourceType of ['script', 'module']) {
    found.length = 0;
    try {
      acorn.parse(source, {
        ecmaVersion: 'latest',
        sourceType,
        allowHashBang: true,
        allowReturnOutsideFunction: true,
        onComment: (block, text, start, end) => {
          if (!(start === 0 && source.startsWith('#!'))) found.push([start, end]);
        }
      });
      return found.slice();
    } catch (error) {
      if (sourceType === 'module') throw error;
    }
  }
  return found;
}

function cssComments(source) {
  const found = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '"' || c === "'") {
      i++;
      while (i < source.length && source[i] !== c) i += source[i] === BACKSLASH ? 2 : 1;
      i++;
    } else if (c === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      found.push([i, stop]);
      i = stop;
    } else i++;
  }
  return found;
}

function rustComments(source) {
  const found = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      const start = i;
      while (i < n && source[i] !== '\n') i++;
      found.push([start, i]);
    } else if (c === '/' && next === '*') {
      const start = i;
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (source[i] === '/' && source[i + 1] === '*') { depth++; i += 2; }
        else if (source[i] === '*' && source[i + 1] === '/') { depth--; i += 2; }
        else i++;
      }
      found.push([start, i]);
    } else if (c === '"') {
      i++;
      while (i < n && source[i] !== '"') i += source[i] === BACKSLASH ? 2 : 1;
      i++;
    } else if ((c === 'r' || (c === 'b' && next === 'r')) && /^b?r#*"/.test(source.slice(i, i + 12)) && !/[A-Za-z0-9_]/.test(source[i - 1] || '')) {
      const hashes = source.slice(i).match(/^b?r(#*)"/);
      const close = '"' + hashes[1];
      const end = source.indexOf(close, i + hashes[0].length);
      i = end === -1 ? n : end + close.length;
    } else if (c === "'") {
      const literal = source.slice(i).match(CHAR_LITERAL);
      i += literal ? literal[0].length : 1;
    } else i++;
  }
  return found;
}

function htmlComments(source) {
  const found = [];
  const blocks = /<(script|style)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  let last = 0;
  const markup = (from, to) => {
    let at = from;
    for (;;) {
      const start = source.indexOf('<!--', at);
      if (start === -1 || start >= to) return;
      const end = source.indexOf('-->', start + 4);
      at = end === -1 ? to : end + 3;
      found.push([start, at]);
    }
  };
  let m;
  while ((m = blocks.exec(source))) {
    markup(last, m.index);
    const bodyStart = m.index + m[0].indexOf(m[2], m[0].indexOf('>') + 1);
    const body = m[2];
    const type = (m[0].match(/\btype\s*=\s*["']?([^"'\s>]+)/i) || [])[1] || '';
    if (/^(|module|text\/javascript|application\/javascript)$/i.test(type) || m[1].toLowerCase() === 'style') {
      const inner = m[1].toLowerCase() === 'script' ? jsComments(body) : cssComments(body);
      for (const [a, b] of inner) found.push([bodyStart + a, bodyStart + b]);
    }
    last = m.index + m[0].length;
  }
  markup(last, source.length);
  return found;
}

function lineComments(markers) {
  return (source) => {
    const found = [];
    let offset = 0;
    for (const line of source.split('\n')) {
      let quote = '';
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quote) {
          if (c === quote) quote = '';
        } else if (c === '"' || c === "'") quote = c;
        else if (markers.includes(c) && (i === 0 || /\s/.test(line[i - 1]))) {
          found.push([offset + i, offset + line.replace(/\r$/, '').length]);
          break;
        }
      }
      offset += line.length + 1;
    }
    return found;
  };
}

function jsonComments(source) {
  try {
    JSON.parse(source);
    return [];
  } catch {
    return [[0, 0]];
  }
}

const ANALYZERS = { '.js': jsComments, '.rs': rustComments, '.css': cssComments, '.html': htmlComments, '.json': jsonComments, '.nsh': lineComments(['#', ';']), '.ps1': lineComments(['#']), '.py': lineComments(['#']), '.yaml': lineComments(['#']), '.toml': lineComments(['#']), '.gitignore': lineComments(['#']), '.gitattributes': lineComments(['#']) };

function commentRanges(file, source) {
  const ranges = ANALYZERS[path.extname(file) || path.basename(file)](source);
  const header = headerSpan(file, source);
  return header ? ranges.filter(([start]) => start < header[0] || start >= header[1]) : ranges;
}

function commentOffsets(file, source) {
  return commentRanges(file, source).map(([start]) => start);
}

function lineOf(source, offset) {
  return source.slice(0, offset).split('\n').length;
}

function listFiles() {
  const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });
  return out.split('\0').filter((f) => f && EXTENSIONS.has(path.extname(f) || path.basename(f)) && !EXCLUDED.some((r) => r.test(f)) && fs.existsSync(path.join(root, f)));
}

function run() {
  const errors = [];
  for (const file of listFiles()) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    let offsets;
    try {
      offsets = commentOffsets(file, source);
    } catch (error) {
      errors.push(`${file} : cannot be analysed (${error.message})`);
      continue;
    }
    if (offsets.length === 0) continue;
    errors.push(`${file}:${lineOf(source, offsets[0])} : comment not allowed (${offsets.length} in total)`);
  }
  return { errors };
}

if (require.main === module) {
  const { errors } = run();
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
  console.log('no comments');
}

module.exports = { commentOffsets, commentRanges, listFiles };
