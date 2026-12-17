// Langue de l'interface. Le texte source est le français ; les autres langues sont des dictionnaires
// « texte français → traduction ». Un texte sans traduction s'affiche en français (jamais une clé brute).
import { EN } from './i18n-en';

export type Lang = 'fr' | 'en';
/** Réglage : « auto » suit la langue de Windows (français si elle est française, anglais sinon). */
export type LangSetting = 'auto' | Lang;

export function resolveLang(setting: LangSetting | undefined, systemLocale: string): Lang {
  if (setting === 'fr' || setting === 'en') return setting;
  return /^fr\b/i.test(systemLocale || '') ? 'fr' : 'en';
}

export const localeOf = (lang: Lang) => (lang === 'en' ? 'en-GB' : 'fr-FR');

/** Remplace {0}, {1}… par les valeurs données. */
export function format(text: string, args: readonly unknown[]): string {
  if (!args.length) return text;
  return text.replace(/\{(\d+)\}/g, (m, i) => (Number(i) < args.length ? String(args[Number(i)] ?? '') : m));
}

export function translate(lang: Lang, fr: string, args: readonly unknown[] = []): string {
  return format(lang === 'en' ? (EN[fr] ?? fr) : fr, args);
}
