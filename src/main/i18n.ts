// Langue des textes produits par le processus principal (erreurs, tâches, notifications, menus Windows).
import { app } from 'electron';
import { localeOf, resolveLang, translate, type Lang } from '../shared/i18n';
import { getSettings } from './settings';

function systemLocale() {
  try {
    return app.getPreferredSystemLanguages?.()[0] || app.getLocale() || Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  }
}

export function uiLang(): Lang {
  return resolveLang(getSettings().language, systemLocale());
}

export const uiLocale = () => localeOf(uiLang());

export function tr(fr: string, ...args: unknown[]): string {
  return translate(uiLang(), fr, args);
}
