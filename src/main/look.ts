// Ce que le joueur porte réellement (objets débloqués uniquement) et ce qu'il accepte d'en montrer.
import type { CosmeticsConfig, Settings } from '../shared/types';
import { EMOTES, type EmoteDef } from '../shared/emotes';
import { encodeLook } from '../shared/look';
import { filterOwned } from '../shared/shop';
import { ownedItems } from './shop';

/** Le jeu n'affiche que les objets débloqués dans la boutique. */
export const wornCosmetics = async (s: Settings): Promise<CosmeticsConfig> => filterOwned(s.cosmetics, await ownedItems());

/** Émotes de la roue réellement débloquées, dans l'ordre choisi. */
export async function wornEmotes(s: Settings): Promise<EmoteDef[]> {
  const owned = await ownedItems();
  return s.emotes.wheel.filter((id) => owned.has(id)).flatMap((id) => EMOTES.filter((e) => `emote:${e.id}` === id));
}

/** Tenue envoyée à l'API Lithavo ; vide si le joueur préfère la garder pour lui. */
export const sharedLook = async (s: Settings): Promise<string> => (s.shareLook ? encodeLook(await wornCosmetics(s)) : '');

/** Cette émote peut-elle être annoncée aux autres ? (réglage, catalogue, objet débloqué) */
export const canShareEmote = async (s: Settings, id: string) => s.shareLook && EMOTES.some((e) => e.id === id) && (await ownedItems()).has(`emote:${id}`);
