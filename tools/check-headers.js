// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { headerSpan, listFiles, root } = require('./header');

const OWNER_FORBIDDEN = new RegExp(['Kyl', 'lian'].join(''), 'i');
const LICENSE_FILES = ['README.md', 'LICENSE', 'LICENSE.fr', 'CONTRIBUTING.md', 'SECURITY.md', 'package.json', 'src-tauri/Cargo.toml', 'src-tauri/tauri.conf.json', 'tools/portable-readme.txt', 'deliverable/README.txt'];
const OTHER_LICENSE = /\b(MIT|GPL|Apache)\b/;
const EARLIER_VERSIONS = /v1\.0\.0/;

function tracked() {
  return execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter((f) => f && fs.existsSync(path.join(root, f)));
}

function run(extensions) {
  const errors = [];
  for (const file of listFiles(extensions)) {
    if (!headerSpan(file, fs.readFileSync(path.join(root, file), 'utf8'))) errors.push(`${file} : copyright header missing or not exact`);
  }
  for (const file of tracked()) {
    const buffer = fs.readFileSync(path.join(root, file));
    if (buffer.includes(0)) continue;
    const text = buffer.toString('utf8');
    if (OWNER_FORBIDDEN.test(text)) errors.push(`${file} : forbidden name`);
    if (LICENSE_FILES.includes(file)) {
      text.split('\n').forEach((line, i) => {
        if (OTHER_LICENSE.test(line) && !EARLIER_VERSIONS.test(line)) errors.push(`${file}:${i + 1} : another license seems to describe Guppy`);
      });
    }
  }
  return errors;
}

if (require.main === module) {
  const errors = run(process.argv.slice(2));
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
  console.log('copyright headers ok');
}

module.exports = { run };
