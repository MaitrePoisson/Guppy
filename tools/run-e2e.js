// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { ensureBuilt } = require('../tests/helpers/launch.js');

const DIR = path.join(__dirname, '..', 'tests', 'e2e');
const LOGS = process.env.E2E_LOGS || path.join(os.tmpdir(), 'guppy-e2e');
const WORKERS = Number(process.env.E2E_WORKERS) || 4;
const SHARED = /\.ps1|powershell|SendInput|SetCursorPos|clipboard|act\.copy|ctx\.copy|clip\.copy/i;
const ALONE = ['clip-toast.spec.js', 'devtools-ui.spec.js', 'menu.spec.js', 'menu-window-review.spec.js', 'nav-errors.spec.js', 'navigation.spec.js', 'qr.spec.js', 'reader-review.spec.js', 'settings.spec.js', 'shortcuts.spec.js', 'spikes.spec.js', 'split.spec.js', 'tab-race.spec.js', 'theme-review.spec.js'];

const needsTheDesktop = (file) => ALONE.includes(file) || SHARED.test(fs.readFileSync(path.join(DIR, file), 'utf8'));

function run(file) {
  const started = Date.now();
  const log = fs.openSync(path.join(LOGS, `${file}.log`), 'w');
  const child = spawn(process.execPath, ['--test', '--test-force-exit', '--test-concurrency=1', path.join('tests', 'e2e', file)], { cwd: path.join(__dirname, '..'), env: { ...process.env, GUPPY_E2E_PREBUILT: '1' }, stdio: ['ignore', log, log] });
  fs.closeSync(log);
  return new Promise((resolve) => child.once('exit', (code) => {
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${String(seconds).padStart(4)}s ${file}`);
    resolve({ file, code, seconds });
  }));
}

async function pool(files, size) {
  const queue = [...files];
  const results = [];
  const worker = async () => {
    while (queue.length) results.push(await run(queue.shift()));
  };
  await Promise.all(Array.from({ length: size }, worker));
  return results;
}

async function main() {
  const wanted = process.argv.slice(2);
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.spec.js') && (wanted.length === 0 || wanted.includes(f)));
  if (files.length === 0) throw new Error('no spec matches');
  fs.mkdirSync(LOGS, { recursive: true });
  ensureBuilt();
  const started = Date.now();
  const together = files.filter((f) => !needsTheDesktop(f));
  console.log(`${together.length} specs on ${WORKERS} workers, then ${files.length - together.length} alone`);
  const first = await pool(together, WORKERS);
  const shaken = first.filter((r) => r.code !== 0).map((r) => r.file);
  const results = [...first.filter((r) => r.code === 0), ...await pool([...shaken, ...files.filter(needsTheDesktop)], 1)];
  const failed = results.filter((r) => r.code !== 0);
  console.log(`${results.length - failed.length}/${results.length} specs passed in ${Math.round((Date.now() - started) / 1000)}s, logs in ${LOGS}`);
  for (const file of shaken.filter((f) => !failed.some((r) => r.file === f))) console.log(`passed only alone: ${file}`);
  for (const r of failed) console.log(`failed: ${r.file}`);
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
