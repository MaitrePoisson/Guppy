// Copies the Tauri installer to deliverable/. Run after `npm run installer`.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const setup = path.join(root, 'dist-tauri', 'GuppySetup.exe');
if (!fs.existsSync(setup)) throw new Error('dist-tauri/GuppySetup.exe missing: run npm run installer');
fs.copyFileSync(setup, path.join(root, 'deliverable', 'GuppySetup.exe'));
console.log('written:', path.join(root, 'deliverable', 'GuppySetup.exe'), (fs.statSync(setup).size / 1048576).toFixed(1), 'MB');
