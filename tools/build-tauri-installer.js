const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const version = require(path.join(root, 'src-tauri', 'tauri.conf.json')).version;
const run = (args) => execFileSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
run(['tools/build-ui.js']);
run([path.join('node_modules', '@tauri-apps', 'cli', 'tauri.js'), 'build', '--bundles', 'nsis']);
const built = path.join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis', `Guppy_${version}_x64-setup.exe`);
if (!fs.existsSync(built)) throw new Error(`${built} missing after tauri build`);
const out = path.join(root, 'dist-tauri', 'GuppySetup.exe');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.copyFileSync(built, out);
console.log('written:', out, (fs.statSync(out).size / 1048576).toFixed(1), 'MB');
