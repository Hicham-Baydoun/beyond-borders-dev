import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { resources } from './translations.js';

function readPreferredLanguage() {
  const cookie = document.cookie
    .split('; ')
    .find((part) => part.startsWith('bb-language='))
    ?.split('=')[1];
  const stored = cookie || window.localStorage.getItem('bb-language');
  return stored === 'ar' ? 'ar' : 'en';
}

export function persistLanguage(language) {
  window.localStorage.setItem('bb-language', language);
  document.cookie = `bb-language=${language}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

i18n.use(initReactI18next).init({
  resources,
  lng: readPreferredLanguage(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
});

i18n.on('languageChanged', (language) => {
  const isArabic = language === 'ar';
  document.documentElement.lang = language;
  document.documentElement.dir = isArabic ? 'rtl' : 'ltr';
  persistLanguage(language);
});

document.documentElement.lang = i18n.language;
document.documentElement.dir = i18n.language === 'ar' ? 'rtl' : 'ltr';

export default i18n;

