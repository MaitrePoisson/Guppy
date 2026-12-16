const { LANGUAGES, isLanguage, resolveLanguage, messagesFor, createTranslator } = require('../i18n/i18n');

// Language service of the main process: the chosen language, else the system's (null = not chosen yet).
function createI18n({ settings, getLocale }) {
  const current = () => settings.get().language ?? resolveLanguage(getLocale());
  const t = (key, params) => createTranslator(current())(key, params);
  // lang: another language (preview: nothing is stored); omitted: the current one.
  const messages = (lang) => messagesFor(lang ?? current());
  const get = (lang) => {
    if (lang != null && !isLanguage(lang)) throw new Error('invalid language');
    const code = lang ?? current();
    return { lang: code, messages: messagesFor(code), languages: LANGUAGES };
  };
  return { current, t, messages, get };
}

module.exports = { createI18n };
