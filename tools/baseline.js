// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { outDir } = require('./build-electron-baseline');

const files = { setup: path.join(outDir, 'GuppySetup.exe'), latest: path.join(outDir, 'latest.yml') };

function ensureBaseline() {
  if (!Object.values(files).every((f) => fs.existsSync(f))) {
    const built = spawnSync(process.execPath, [path.join(__dirname, 'build-electron-baseline.js')], { stdio: 'inherit' });
    if (built.status !== 0 || !Object.values(files).every((f) => fs.existsSync(f))) throw new Error(`the Electron 1.2.0 baseline is missing from ${outDir} and could not be built`);
  }
  return files;
}

module.exports = { ensureBaseline, baselineSetup: files.setup };
