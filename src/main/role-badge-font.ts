// Image de la police du badge avec les badges de rôle : quatre logos de 9 × 9 pixels côte à côte (Lithavo, admin,
// partenaire, bêta-testeur), un caractère chacun (BADGE_GLYPHS). Remplacera l'image d'un seul logo de writeBadgeFont.
import { LOGO_PIXELS } from '../shared/logo';
import { BADGE_GLYPHS, BADGE_ORDER, badgeColors } from '../shared/role-badges';
import { createImage, encodePNG } from './menu/png';
import { fill, hex, op } from './paint';

export const BADGE_SIZE = 9;

/** Image PNG (36 × 9) et description de la police, pour assets/lithavo_companion/font/badge.json. */
export function roleBadgeFont(file = 'lithavo_companion:font/badge.png') {
  const img = createImage(BADGE_SIZE * BADGE_ORDER.length, BADGE_SIZE);
  BADGE_ORDER.forEach((role, i) => {
    const colors = badgeColors(role);
    LOGO_PIXELS.forEach((row, y) => [...row].forEach((ch, x) => colors[ch] && fill(img, i * BADGE_SIZE + x, y, 1, 1, () => op(hex(colors[ch])))));
  });
  const json = { providers: [{ type: 'bitmap', file, ascent: 8, height: 9, chars: [BADGE_ORDER.map((r) => BADGE_GLYPHS[r]).join('')] }] };
  return { png: encodePNG(img), json: JSON.stringify(json) };
}
