// Géométrie des cosmétiques Lithavo, partagée par l'aperçu 3D du launcher et par le mod Lithavo Companion
// (qui reçoit ces boîtes dans son fichier de configuration) : l'aperçu correspond donc exactement au jeu.
//
// Repère du modèle de joueur de Minecraft, en pixels de skin : origine à la base du cou, y vers le bas,
// avant du joueur vers −z, côté droit du joueur vers −x. La tête occupe y ∈ [−8, 0], le torse y ∈ [0, 12].
import type { CosmeticsConfig } from './types';
import { modelGroups, modelTop, type ModelDef } from './models';
import { HATS } from './items/hats';
import { COMPANIONS } from './items/companions';
import { BACKS, FACES, HALOS } from './items/worn';
import { BETA_MODELS, PARTNER_MODELS } from './items/exclusifs';

/** objets réservés aux rôles, par identifiant complet (« halo:partenaire ») */
const ROLE_MODELS: Record<string, ModelDef> = { ...PARTNER_MODELS, ...BETA_MODELS };

export type Vec3 = [number, number, number];

export interface CosmeticBox {
  /** origine de la zone de texture (disposition standard des boîtes de Minecraft) */
  uv: [number, number];
  /** coin minimal de la boîte, dans le repère du groupe */
  from: Vec3;
  size: Vec3;
  /** agrandissement de chaque face (comme CubeDeformation) */
  inflate?: number;
}

export interface CosmeticAnim {
  /** oscillation verticale : amplitude (pixels), période (s), décalage (0 à 1) */
  bob?: { amp: number; period: number; phase?: number };
  /** rotation continue autour de y : période (s), négative pour l'autre sens */
  spin?: { period: number };
  /** balancement autour de x ou z, dans le repère du groupe : amplitude (degrés), période (s), décalage (0 à 1) */
  sway?: { axis: 'x' | 'z'; amp: number; period: number; phase?: number };
  /** battement autour de y : amplitude (degrés), période (s), sens (+1 / −1) */
  flap?: { amp: number; period: number; dir: 1 | -1 };
}

export interface CosmeticGroup {
  id: string;
  /** partie du joueur suivie : la tête (rotation du regard) ou le torse */
  attach: 'head' | 'body';
  texture: TextureKey;
  /** dimensions de la texture (TEXTURE_SIZE par défaut) */
  size?: [number, number];
  /** taille du groupe autour de son pivot */
  scale?: number;
  /** point de pivot, repère du modèle */
  pivot: Vec3;
  /** rotation de base, en degrés (appliquée dans l'ordre Z, Y, X comme le jeu) */
  rotation?: Vec3;
  anim?: CosmeticAnim;
  /** pleine luminosité (halo) */
  glow?: boolean;
  /** masqué si le joueur porte un casque (h) ou un plastron / des élytres (c) */
  hideWith?: 'helmet' | 'chest';
  boxes: CosmeticBox[];
}

export type TextureKey = keyof CosmeticsConfig;

export const TEXTURE_SIZE: Record<TextureKey, [number, number]> = {
  cape: [64, 32],
  wings: [64, 64],
  halo: [32, 32],
  hat: [64, 32],
  companion: [32, 16],
  back: [64, 64],
  face: [64, 64],
};

/** Modèle décrit par des données (src/shared/items), ou undefined pour les objets d'origine dessinés ci-dessous. */
export function modelOf(slot: TextureKey, style: string | undefined): ModelDef | undefined {
  const all: Partial<Record<TextureKey, Record<string, ModelDef>>> = { hat: HATS, companion: COMPANIONS, halo: HALOS, back: BACKS, face: FACES };
  return style ? (ROLE_MODELS[`${slot}:${style}`] ?? all[slot]?.[style]) : undefined;
}

/** Dimensions d'une aile (boîte de 1 pixel d'épaisseur ; la forme vient de la transparence de la texture). */
export const WING = { w: 16, h: 20, top: -4 };

export function cosmeticGroups(c: CosmeticsConfig): CosmeticGroup[] {
  const out: CosmeticGroup[] = [];
  if (c.wings) {
    const anim = (dir: 1 | -1): CosmeticAnim => ({ flap: { amp: 12, period: 2.6, dir } });
    out.push(
      {
        id: 'wing_right',
        attach: 'body',
        texture: 'wings',
        pivot: [-1.5, 2, 2.5],
        rotation: [0, 28, 0],
        anim: anim(1),
        hideWith: 'chest',
        boxes: [{ uv: [0, 0], from: [-WING.w, WING.top, 0], size: [WING.w, WING.h, 1] }],
      },
      {
        id: 'wing_left',
        attach: 'body',
        texture: 'wings',
        pivot: [1.5, 2, 2.5],
        rotation: [0, -28, 0],
        anim: anim(-1),
        hideWith: 'chest',
        boxes: [{ uv: [0, 32], from: [0, WING.top, 0], size: [WING.w, WING.h, 1] }],
      },
    );
  }
  // au-dessus du chapeau éventuel (sommet : bonnet −12,8, couronne −12,4, haut-de-forme −16,4, sorcier −19, cornes −12,1)
  const hatModel = modelOf('hat', c.hat?.style);
  const y = !c.hat ? -11 : hatModel ? Math.min(-11, modelTop(hatModel) - 2) : HALO_OVER_HAT[c.hat.style] ?? -14.4;
  const haloModel = modelOf('halo', c.halo?.style);
  if (haloModel) out.push(...modelGroups(haloModel, 'halo', c.halo!.style === 'soleil' ? 0 : -11 - y));
  else if (c.halo) {
    out.push({
      id: 'halo',
      attach: 'head',
      texture: 'halo',
      pivot: [0, y, 0],
      anim: { bob: { amp: 0.6, period: 3.2 }, spin: { period: 12 } },
      glow: true,
      boxes: [
        { uv: [0, 0], from: [-5, -0.5, -5], size: [10, 1, 1] },
        { uv: [0, 0], from: [-5, -0.5, 4], size: [10, 1, 1] },
        { uv: [0, 0], from: [-5, -0.5, -4], size: [1, 1, 8] },
        { uv: [0, 0], from: [4, -0.5, -4], size: [1, 1, 8] },
      ],
    });
  }
  if (hatModel) out.push(...modelGroups(hatModel, 'hat'));
  else if (c.hat) {
    const boxes: CosmeticBox[] =
      c.hat.style === 'sorcier'
        ? [
            // bord large, cône en trois paliers et pointe pliée vers l'arrière
            { uv: [0, 0], from: [-6.5, -9, -6.5], size: [13, 1, 13] },
            { uv: [0, 14], from: [-4, -12, -4], size: [8, 3, 8], inflate: 0.45 },
            { uv: [32, 14], from: [-3, -15, -2.6], size: [6, 3, 6] },
            { uv: [32, 23], from: [-2, -17, -1.6], size: [4, 2, 4] },
            { uv: [48, 23], from: [-1, -19, -0.2], size: [2, 2, 2] },
          ]
        : c.hat.style === 'cornes'
          ? HORN.flatMap(([x, y, z, s, inflate, uv]): CosmeticBox[] => [
              { uv, from: [x, y, z], size: [s, s === 1 ? 1 : 2, s], inflate },
              { uv, from: [-x - s, y, z], size: [s, s === 1 ? 1 : 2, s], inflate },
            ])
          : c.hat.style === 'bonnet'
        ? [
            { uv: [0, 0], from: [-4, -10, -4], size: [8, 4, 8], inflate: 0.75 },
            { uv: [0, 12], from: [-4, -7, -4], size: [8, 2, 8], inflate: 1 },
            { uv: [32, 0], from: [-1, -12.4, -1], size: [2, 2, 2], inflate: 0.35 },
          ]
        : c.hat.style === 'couronne'
          ? [
              { uv: [0, 0], from: [-4, -10, -4], size: [8, 3, 8], inflate: 0.7 },
              ...([
                [-4.5, -4.5],
                [-0.5, -4.5],
                [3.5, -4.5],
                [3.5, -0.5],
                [3.5, 3.5],
                [-0.5, 3.5],
                [-4.5, 3.5],
                [-4.5, -0.5],
              ] as const).map(([x, z]): CosmeticBox => ({ uv: [32, 0], from: [x, -12.2, z], size: [1, 2, 1], inflate: 0.15 })),
            ]
          : [
              { uv: [0, 0], from: [-6, -9, -6], size: [12, 1, 12] },
              { uv: [0, 13], from: [-4, -16, -4], size: [8, 7, 8], inflate: 0.4 },
              { uv: [32, 13], from: [-4, -10, -4], size: [8, 1, 8], inflate: 0.55 },
            ];
    out.push({ id: 'hat', attach: 'head', texture: 'hat', pivot: [0, 0, 0], hideWith: 'helmet', boxes });
  }
  const pet = modelOf('companion', c.companion?.style);
  if (pet) out.push(...modelGroups(pet, 'companion'));
  else if (c.companion) {
    out.push(
      c.companion.style === 'cristal'
        ? {
            id: 'companion',
            attach: 'body',
            texture: 'companion',
            pivot: [-10, -3, 5],
            anim: { bob: { amp: 1.3, period: 3.4 }, spin: { period: 8 } },
            glow: true,
            boxes: [
              { uv: [0, 0], from: [-2, -2, -2], size: [4, 4, 4] },
              { uv: [16, 0], from: [-1, -4, -1], size: [2, 2, 2], inflate: 0.2 },
              { uv: [16, 4], from: [-1, 2, -1], size: [2, 2, 2], inflate: 0.2 },
              { uv: [24, 0], from: [-0.5, -5.2, -0.5], size: [1, 1, 1] },
              { uv: [24, 2], from: [-0.5, 4.2, -0.5], size: [1, 1, 1] },
            ],
          }
        : {
            id: 'companion',
            attach: 'body',
            texture: 'companion',
            pivot: [-10, -3, 5],
            anim: { bob: { amp: 1.1, period: 2.8 }, flap: { amp: 22, period: 6, dir: 1 } },
            boxes: [{ uv: [0, 0], from: [-3, -3, -3], size: [6, 6, 6] }],
          },
    );
  }
  for (const slot of ['back', 'face'] as const) {
    const m = modelOf(slot, c[slot]?.style);
    if (m) out.push(...modelGroups(m, slot));
  }
  return out;
}

/** Hauteur de l'auréole au-dessus de chaque chapeau. */
const HALO_OVER_HAT: Record<string, number> = { bonnet: -14.4, couronne: -14.4, 'haut-de-forme': -18.2, sorcier: -21, cornes: -15 };

/** Corne droite (côté −x), de la base à la pointe : x, y, z, taille, gonflement, zone de texture ; la gauche est symétrique. */
const HORN: Array<[number, number, number, 1 | 2, number, [number, number]]> = [
  [-5.8, -7.6, -1.6, 2, 0.3, [0, 0]],
  [-6.9, -9.8, -1.4, 2, 0.05, [8, 0]],
  [-7.4, -11, -0.9, 1, 0.2, [16, 0]],
  [-6.9, -12.1, -0.9, 1, 0, [20, 0]],
];

export const DEFAULT_COSMETICS: CosmeticsConfig = { cape: null, wings: null, halo: null, hat: null, companion: null, back: null, face: null };

export function hasCosmetics(c: CosmeticsConfig | undefined) {
  return !!c && Object.values(c).some(Boolean);
}
