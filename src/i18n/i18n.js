// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const en = require('./locales/en.json');

const SUPPORTED = [{ code: 'en', name: 'English', messages: en }, { code: 'fr', name: 'Fran\u00e7ais', messages: require('./locales/fr.json') }];
const LANGUAGES = SUPPORTED.map(({ code, name }) => ({ code, name }));
const LOCALES = Object.fromEntries(SUPPORTED.map((l) => [l.code, l.messages]));
const FALLBACK = 'en';

const isLanguage = (code) => typeof code === 'string' && LANGUAGES.some((l) => l.code === code);

function resolveLanguage(locale) {
  const base = typeof locale === 'string' ? locale.toLowerCase().split(/[-_]/)[0] : '';
  return isLanguage(base) ? base : FALLBACK;
}

const messagesFor = (code) => ({ ...en, ...(isLanguage(code) ? LOCALES[code] : {}) });

const interpolate = (text, params) => text.replace(/\{(\w+)\}/g, (m, k) => (params && k in params ? String(params[k]) : m));

function createTranslator(code) {
  const messages = messagesFor(code);
  return (key, params) => interpolate(Object.hasOwn(messages, key) ? messages[key] : key, params);
}

module.exports = { LANGUAGES, LOCALES, isLanguage, resolveLanguage, messagesFor, createTranslator };
