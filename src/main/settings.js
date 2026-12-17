const { isLanguage } = require('../i18n/i18n');

const ENGINES = ['duckduckgo', 'google'];
const DEFAULTS = { searchEngine: 'duckduckgo', homepage: 'guppy://home', restoreTabs: true, bookmarksBar: false, autoUpdate: true, language: null, discardAfterMinutes: 30 }; // language null = not chosen yet (first launch)

function isValidHomepage(v) {
  if (v === 'guppy://home') return true;
  if (typeof v !== 'string') return false;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch { return false; }
}

const VALIDATORS = {
  searchEngine: (v) => ENGINES.includes(v),
  homepage: isValidHomepage,
  restoreTabs: (v) => typeof v === 'boolean',
  bookmarksBar: (v) => typeof v === 'boolean',
  autoUpdate: (v) => typeof v === 'boolean',
  language: (v) => v === null || isLanguage(v),
  discardAfterMinutes: (v) => Number.isInteger(v) && v >= 0 && v <= 1440,
};

// Settings on top of a JsonStore (defaults: DEFAULTS). set(patch) validates everything before writing.
function createSettings(store) {
  const get = () => {
    const stored = store.read();
    const out = { ...DEFAULTS };
    for (const k of Object.keys(VALIDATORS)) if (VALIDATORS[k](stored?.[k])) out[k] = stored[k];
    return out;
  };
  const set = (patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('invalid settings');
    for (const [k, v] of Object.entries(patch)) {
      if (!VALIDATORS[k]) throw new Error(`unknown setting: ${k}`);
      if (!VALIDATORS[k](v)) throw new Error(`invalid value for ${k}`);
    }
    const next = { ...get(), ...patch };
    store.write(next);
    return next;
  };
  return { get, set };
}

module.exports = { createSettings, DEFAULTS, ENGINES };
