// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('fs');
const path = require('path');

function walk(dir, found = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return found; }
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    found.push({ file, dir: entry.isDirectory() });
    if (entry.isDirectory()) walk(file, found);
  }
  return found;
}

function scan(dir, needles) {
  const hits = {};
  const unreadable = [];
  const wide = (n) => Buffer.from(n, 'utf16le').toString('latin1');
  for (const { file, dir: isDir } of walk(dir)) {
    for (const n of needles) if (file.includes(n)) (hits[n] ||= []).push(file);
    if (isDir) continue;
    let data;
    try { data = fs.readFileSync(file).toString('latin1'); } catch { unreadable.push(file); continue; }
    for (const n of needles) if (data.includes(n) || data.includes(wide(n))) (hits[n] ||= []).push(file);
  }
  return { hits, unreadable };
}

module.exports = { walk, scan };
