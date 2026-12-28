// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const SKIP_FILES = new Set(['package-lock.json', 'tools/check-english.js', 'CHANGELOG.fr.md', 'tools/publish-release.js', 'tests/unit/publish-release.test.js', 'tests/unit/bump-version.test.js', 'LICENSE.fr', 'tests/fixtures/reader/lang-fr.html']);
const OWNER = /Ma\u00eetre Poisson/g;
const SKIP_EXT = /\.(png|ico|svg|zip|jpe?g|gif|webp|woff2?|ttf|exe|dll|asar)$/i;
const FRENCH_WIZARD = { 'tools/test-installer.js': /Choisissez le dossier|Fin de l'installation|Lancer Guppy/, 'tools/wizard-capture.ps1': /Lancer|Terminer/, 'tests/e2e/update-ui.spec.js': /Pas de connexion/ };
const ACCENTS = /[àâçéèêëîïôùûüœÀÂÇÉÈÊËÎÏÔÙÛÜŒ«»]/;
const WORDS = /\b(pour|avec|dans|les|des|une|est|sont|vers|aussi|cette|chaque|fichier|dossier|lancer|ajouter)\b/i;

const git = (args) => execSync(`git ${args}`, { encoding: 'utf8' }).split('\n').filter(Boolean);
const files = process.argv.length > 2 ? process.argv.slice(2)
  : [...new Set([...git('ls-files'), ...git('ls-files --others --exclude-standard')])];

const bad = [];
for (const f of files) {
  const rel = f.split(path.sep).join('/');
  if (SKIP_FILES.has(rel) || rel.startsWith('src/i18n/locales/') || SKIP_EXT.test(rel) || !fs.existsSync(f)) continue;
  const buf = fs.readFileSync(f);
  if (buf.includes(0)) continue;
  buf.toString('utf8').replace(OWNER, 'Owner').split('\n').forEach((line, i) => {
    if (line.includes('check-english: allow') || FRENCH_WIZARD[rel]?.test(line)) return;
    const why = ACCENTS.test(line) ? 'accented letter' : WORDS.test(line) ? `French word "${line.match(WORDS)[0]}"` : null;
    if (why) bad.push(`${rel}:${i + 1}: ${why}: ${line.trim().slice(0, 100)}`);
  });
}
if (bad.length) { console.error(bad.join('\n')); console.error(`check-english: ${bad.length} line(s) not in English`); process.exit(1); }
console.log('check-english: ok');
