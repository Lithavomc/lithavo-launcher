/** Accent d'origine (turquoise de la labradorite). */
export const DEFAULT_ACCENT = '#2fd9c7';

/** Texte lisible posé sur l'accent choisi : encre sur une couleur claire, blanc sur une couleur sombre. */
export function onAccent(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#04110f';
  const n = parseInt(m[1], 16);
  const lin = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  return 1.05 / (L + 0.05) >= (L + 0.05) / 0.052 ? '#ffffff' : '#04110f';
}
