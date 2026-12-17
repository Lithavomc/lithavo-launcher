// Traduction de l'interface : la langue est fixée au chargement de la fenêtre (fournie de façon synchrone par le
// preload), ce qui permet aussi de traduire les constantes de module. Changer de langue recharge la fenêtre.
import { localeOf, translate, type Lang } from '../../../shared/i18n';

export const LANG: Lang = (window as unknown as { lithavo?: { lang?: string } }).lithavo?.lang === 'en' ? 'en' : 'fr';
/** Locale des dates et nombres (Intl). */
export const LOCALE = localeOf(LANG);

/** Texte affiché : `tr('Texte français {0}', valeur)`. */
export function tr(fr: string, ...args: unknown[]): string {
  return translate(LANG, fr, args);
}

document.documentElement.lang = LANG;
