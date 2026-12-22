// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('node:fs');
const path = require('node:path');
const { addHeader, listFiles, root } = require('./header');

function apply(dir, files, dryRun) {
  const changed = [];
  for (const file of files) {
    const full = path.join(dir, file);
    const source = fs.readFileSync(full, 'utf8');
    const result = addHeader(file, source);
    if (result === source) continue;
    if (!dryRun) fs.writeFileSync(full, result);
    changed.push(file);
  }
  return changed;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const changed = apply(root, listFiles(args.filter((a) => a !== '--dry-run')), dryRun);
  console.log(changed.join('\n'));
  console.log(`${changed.length} files ${dryRun ? 'to change' : 'changed'}`);
}

module.exports = { apply };
