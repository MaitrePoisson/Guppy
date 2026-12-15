const ENGINES = ['duckduckgo', 'google'];
const DEFAULTS = { searchEngine: 'duckduckgo', homepage: 'guppy://home', restoreTabs: true };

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
};

// Réglages au-dessus d'un JsonStore (défauts : DEFAULTS). set(patch) valide tout avant d'écrire.
function createSettings(store) {
  const get = () => {
    const stored = store.read();
    const out = { ...DEFAULTS };
    for (const k of Object.keys(VALIDATORS)) if (VALIDATORS[k](stored?.[k])) out[k] = stored[k];
    return out;
  };
  const set = (patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('réglages invalides');
    for (const [k, v] of Object.entries(patch)) {
      if (!VALIDATORS[k]) throw new Error(`réglage inconnu : ${k}`);
      if (!VALIDATORS[k](v)) throw new Error(`valeur invalide pour ${k}`);
    }
    const next = { ...get(), ...patch };
    store.write(next);
    return next;
  };
  return { get, set };
}

module.exports = { createSettings, DEFAULTS, ENGINES };
