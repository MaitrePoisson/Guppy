// Translations: flat JSON dictionaries (key -> text, "{name}" parameters). English is the reference and the fallback.
// Add a language: a JSON file in locales/ and one line in SUPPORTED (see CONTRIBUTING.md).
const en = require('./locales/en.json');

const SUPPORTED = [{ code: 'en', name: 'English', messages: en }, { code: 'fr', name: 'Fran\u00e7ais', messages: require('./locales/fr.json') }]; // native names
const LANGUAGES = SUPPORTED.map(({ code, name }) => ({ code, name }));
const LOCALES = Object.fromEntries(SUPPORTED.map((l) => [l.code, l.messages]));
const FALLBACK = 'en';

const isLanguage = (code) => typeof code === 'string' && LANGUAGES.some((l) => l.code === code);

// 'fr-FR' -> 'fr'; unknown or missing locale -> English.
function resolveLanguage(locale) {
  const base = typeof locale === 'string' ? locale.toLowerCase().split(/[-_]/)[0] : '';
  return isLanguage(base) ? base : FALLBACK;
}

// English merged with the language: a missing translation shows the English text.
const messagesFor = (code) => ({ ...en, ...(isLanguage(code) ? LOCALES[code] : {}) });

const interpolate = (text, params) => text.replace(/\{(\w+)\}/g, (m, k) => (params && k in params ? String(params[k]) : m));

// t(key, params): unknown key -> the key itself (visible in tests, never an exception).
function createTranslator(code) {
  const messages = messagesFor(code);
  return (key, params) => interpolate(Object.hasOwn(messages, key) ? messages[key] : key, params);
}

module.exports = { LANGUAGES, LOCALES, isLanguage, resolveLanguage, messagesFor, createTranslator };
