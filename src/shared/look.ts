// Tenue transmise aux autres joueurs Lithavo : une ligne courte, faite de noms du catalogue et de couleurs (jamais
// d'image). Exemple : « cape=strates,7c6cff,1a1230;wings=ange,ffffff ». L'API n'en vérifie que la forme ; chaque
// launcher la compare ensuite à son propre catalogue et redessine lui-même les objets.
import type { CosmeticsConfig } from './types';
import { itemById, itemIdOf } from './shop';

const SLOTS = ['cape', 'wings', 'halo', 'hat', 'companion', 'back', 'face'] as const;
const HEX = /^[0-9a-f]{6}$/;

export function encodeLook(c: CosmeticsConfig): string {
  const out: string[] = [];
  for (const slot of SLOTS) {
    const v = c[slot] as { style?: string; color: string; color2?: string } | null;
    if (!v || !itemById(itemIdOf(slot, c[slot]) ?? '')) continue;
    const colors = [v.color, ...(v.color2 ? [v.color2] : [])].map((x) => x.slice(1).toLowerCase());
    if (colors.every((x) => HEX.test(x))) out.push(`${slot}=${v.style ?? ''},${colors.join(',')}`);
  }
  return out.join(';');
}

/** Tenue reçue ; un objet inconnu (version plus récente de Lithavo, par exemple) est ignoré, le reste est gardé. */
export function decodeLook(look: string): CosmeticsConfig {
  const out = Object.fromEntries(SLOTS.map((s) => [s, null])) as unknown as CosmeticsConfig;
  if (typeof look !== 'string' || look.length > 400) return out;
  for (const part of look.split(';')) {
    const m = /^([a-z]+)=([a-z0-9-]*),([0-9a-f]{6})(?:,([0-9a-f]{6}))?$/.exec(part);
    const slot = SLOTS.find((s) => s === m?.[1]);
    if (!m || !slot || (slot === 'cape') !== !!m[4]) continue;
    const v = { ...(m[2] ? { style: m[2] } : {}), color: `#${m[3]}`, ...(m[4] ? { color2: `#${m[4]}` } : {}) } as CosmeticsConfig[typeof slot];
    if (itemById(itemIdOf(slot, v) ?? '')) (out as unknown as Record<string, unknown>)[slot] = v;
  }
  return out;
}
