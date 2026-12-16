// Guard: the repository is English-only. Fails on French accented letters, « » quotes and a few unambiguous French words.
// Usage: node tools/check-english.js [file...] (default: every text file listed by git, plus new unignored ones).
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const SKIP_FILES = new Set(['package-lock.json', 'tools/check-english.js']); // this script lists the forbidden words itself; src/i18n/locales/ holds translations
const SKIP_EXT = /\.(png|ico|svg|zip|jpe?g|gif|webp|woff2?|ttf|exe|dll|asar)$/i;
// French letters (build/ cases, escapes keep this file ASCII) and guillemets.
const ACCENTS = /[àâçéèêëîïôùûüœÀÂÇÉÈÊËÎÏÔÙÛÜŒ«»]/;
// Words that are not English: "a", "le", "sur", "mais"... are left out as too ambiguous.
const WORDS = /\b(pour|avec|dans|les|des|une|est|sont|vers|aussi|cette|chaque|fichier|dossier|lancer|ajouter)\b/i;

const git = (args) => execSync(`git ${args}`, { encoding: 'utf8' }).split('\n').filter(Boolean);
const files = process.argv.length > 2 ? process.argv.slice(2)
  : [...new Set([...git('ls-files'), ...git('ls-files --others --exclude-standard')])];

const bad = [];
for (const f of files) {
  const rel = f.split(path.sep).join('/');
  if (SKIP_FILES.has(rel) || rel.startsWith('src/i18n/locales/') || SKIP_EXT.test(rel) || !fs.existsSync(f)) continue;
  const buf = fs.readFileSync(f);
  if (buf.includes(0)) continue; // binary
  buf.toString('utf8').split('\n').forEach((line, i) => {
    if (line.includes('check-english: allow')) return; // French installer UI text the wizard test must match
    const why = ACCENTS.test(line) ? 'accented letter' : WORDS.test(line) ? `French word "${line.match(WORDS)[0]}"` : null;
    if (why) bad.push(`${rel}:${i + 1}: ${why}: ${line.trim().slice(0, 100)}`);
  });
}
if (bad.length) { console.error(bad.join('\n')); console.error(`check-english: ${bad.length} line(s) not in English`); process.exit(1); }
console.log('check-english: ok');
