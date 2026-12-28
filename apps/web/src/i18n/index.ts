import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en.json';
import tr from './tr.json';

const savedLang =
  typeof window !== 'undefined' ? window.localStorage.getItem('viber-desktop.lang') : null;

void i18n.use(initReactI18next).init({
  resources: {
    tr: { translation: tr },
    en: { translation: en },
  },
  lng: savedLang === 'en' ? 'en' : 'tr',
  fallbackLng: 'tr',
  interpolation: {
    escapeValue: false,
  },
});

export { i18n };
