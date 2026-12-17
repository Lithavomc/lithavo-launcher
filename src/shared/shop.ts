// Boutique Lithavo : des cosmétiques qui se gagnent uniquement en jouant (« farm to win »). Aucun achat avec de
// l'argent réel, aucun avantage de jeu : la monnaie (les éclats) vient du temps de jeu lancé depuis Lithavo et des
// défis. Catalogue et règles partagés par le processus principal (calcul du solde, achats) et l'interface.
import type { CosmeticsConfig } from './types';

export type Rarity = 'commun' | 'rare' | 'epique' | 'legendaire';
export type ShopSlot = keyof CosmeticsConfig;
/** Emplacement d'un objet : un cosmétique, ou une émote (jouée depuis la roue en jeu) */
export type ItemSlot = ShopSlot | 'emote';
type SlotValue = NonNullable<CosmeticsConfig[ShopSlot]>;

export const RARITY_PRICE: Record<Rarity, number> = { commun: 250, rare: 600, epique: 1500, legendaire: 4000 };
export const RARITIES: Rarity[] = ['commun', 'rare', 'epique', 'legendaire'];

export interface ShopItem {
  /** « emplacement:style » (« halo » seul pour l'auréole, « emote:nom » pour une émote) */
  id: string;
  slot: ItemSlot;
  rarity: Rarity;
  /** offert à tous */
  free?: boolean;
  /** couleurs de présentation (vignette, essai) ; aucune pour une émote */
  preset: SlotValue | null;
  /** réservé à un rôle Lithavo : ne s'achète pas, débloqué par le rôle (un administrateur a tout) */
  role?: ItemRole;
}

/** Rôles qui débloquent des objets (l'administrateur débloque ceux des deux). */
export type ItemRole = 'partner' | 'beta';

const FREE = new Set(['cape:strates', 'hat:bonnet', 'emote:wave', 'face:nez-rouge', 'emote:yes', 'emote:sit']);

/** « style couleur [couleur du fond] » par rareté ; un style « - » désigne l'objet d'origine sans style. */
function section(slot: ItemSlot, byRarity: Partial<Record<Rarity, string[]>>): ShopItem[] {
  return RARITIES.flatMap((rarity) =>
    (byRarity[rarity] || []).map((line): ShopItem => {
      const [style, color, color2] = line.split(' ');
      const id = style === '-' ? slot : `${slot}:${style}`;
      const preset = color ? ({ ...(style === '-' ? {} : { style }), color, ...(color2 ? { color2 } : {}) } as SlotValue) : null;
      return { id, slot, rarity, preset, ...(FREE.has(id) ? { free: true } : {}) };
    }),
  );
}

export const CATALOG: ShopItem[] = [
  ...section('cape', {
    commun: [
      'strates #a77bff #1c2030', 'damier #e9e6ff #2b3040', 'rayures #e2484d #f5f3ee', 'diagonales #2fd9c7 #17324a', 'losanges #f2c14b #3b2a5c', 'degrade #ff7a9c #4b3a8c',
      'briques #b8583f #d9cbb8', 'coeur #ff4f70 #2a1a26', 'etoile #ffd84f #1d2a52', 'smiley #ffd84f #2f7fd6', 'epingle #e2484d #f0ece2', 'ecossais #c8383f #1e3a36',
    ],
    rare: [
      'braise #ff7a45 #2b1a1a', 'constellation #4ea6ff #1c2340', 'eclats #a77bff #17141f', 'vagues #57c7ee #17407a', 'montagnes #f2a65a #4a3a78', 'foret #3f9156 #9fd0d8',
      'champs #9ac44c #6db7e8', 'crane #ece6d6 #2a2c38', 'cerisier #ff9dbb #8fb8dd', 'eclair #ffe14f #26306e', 'flocons #a9dcff #274a80', 'lunes #dfe6ff #1a1f44', 'tresor #c8383f #d9b377', 'ancre #f0ece2 #1d3557',
    ],
    epique: [
      'runes #22c3a6 #2b3040', 'circuit #4dffb0 #12352d', 'vitrail #3f86e8 #e2484d', 'galaxie #8a7bff #141230', 'ecailles #35c07e #14483f', 'lave #ff6a2a #2c2226', 'couchant #ff6f61 #3a2a6b', 'royale #a2273c #d9a93a', 'neon #ff4fd8 #1c1442',
    ],
    legendaire: ['aurore #34c98a #1b2340', 'phenix #ff7a2f #331626', 'labradorite #2fd9c7 #1a2232', 'doree #e8b84a #4a1626', 'portail #9a5cff #1c1830'],
  }),
  ...section('wings', {
    rare: ['feuillage #5fb35a', 'libellule #57c7ee'],
    epique: ['plumes #e9e6ff', 'papillon #ff5fa2', 'chauve-souris #6b4a8c', 'fee #7fe8c8', 'os #e9e1cc', 'mecaniques #ff9b3d'],
    legendaire: ['cristal #a77bff', 'dragon #ee5d5d', 'ange #f7e8c0', 'flammes #ff6a2a', 'neon #2fd9c7'],
  }),
  ...section('halo', {
    rare: ['- #f3c74f', 'double #f3c74f', 'saturne #e8b87a', 'cubes #2fd9c7'],
    epique: ['etoiles #ffd84f', 'brisee #b9a5ff', 'epines #a13b4c', 'runes #4de3ff'],
    legendaire: ['gemmes #ff5fa2', 'flammes #ff6a2a', 'soleil #f2c14b'],
  }),
  ...section('hat', {
    commun: [
      'bonnet #ee5d5d', 'haut-de-forme #2b3040', 'casquette #3f86e8', 'beret #a2273c', 'bandeau #e2484d', 'paille #e2484d', 'fete #ff5fa2', 'chantier #ffc23d', 'chapeau-melon #33323c', 'toque #f5f3ee', 'pousse #5fb35a',
    ],
    rare: [
      'sorcier #4b3a8c', 'cowboy #85512d', 'pirate #2b2a36', 'viking #85512d', 'casque-audio #2fd9c7', 'oreilles-chat #3a3844', 'oreilles-lapin #f0e6dc', 'oreilles-renard #f28a35', 'grenouille #5fb35a', 'champignon #e2484d',
      'citrouille #f28a35', 'noel #d2353c', 'diplome #26283a', 'couronne-fleurs #ff7fa8', 'canard #ffd84f', 'cactus #4f9d57', 'aviateur #7a4a2c', 'chouette #8d6a4a',
    ],
    epique: [
      'couronne #f3c74f', 'cornes #e9e6ff', 'chevalier #c8383f', 'bouffon #8a3fc0', 'helice #e2484d', 'gateau #ff9dbb', 'requin #5f86a8', 'astronaute #e8edf5', 'laurier #e2b84a', 'bois-cerf #8d5f37', 'diademe #cfd8e8', 'pharaon #2456b8',
    ],
    legendaire: ['licorne #f5f3ee', 'samourai #8f2230', 'flammes #ff6a2a', 'couronne-glace #8fdcff'],
  }),
  ...section('face', {
    commun: ['nez-rouge #e2484d', 'lunettes #2b2a36', 'moustache #4a2f1f', 'cache-oeil #1b1d26', 'bulle #ff8fc7'],
    rare: ['soleil #1b1d26', 'foulard #c8383f', 'lunettes-3d #f5f3ee', 'monocle #f2c14b', 'barbe #8d5f37', 'lunettes-coeur #ff4f70', 'plongee #ffc23d'],
    epique: ['loup #5b3fa8', 'crane #ece6d6', 'renard #e2484d', 'visiere #2fd9c7'],
    legendaire: ['oni #b3262e'],
  }),
  ...section('back', {
    commun: ['sac #3f86e8', 'baguette #e2484d', 'parchemin #c8383f', 'planche #ff5fa2'],
    rare: ['ballon #e2484d', 'bouclier #2f6fb8', 'epee #57c7ee', 'carquois #4fa551', 'hache #e6edf5', 'guitare #c0392b', 'carapace #4fa551', 'queue-chat #3a3844'],
    epique: ['queue-renard #f28a35', 'banniere #a2273c', 'katanas #8f2230', 'queue-dragon #c8383f'],
    legendaire: ['jetpack #e8edf5', 'cristaux #2fd9c7'],
  }),
  ...section('companion', {
    commun: ['cube #22c3a6', 'poussin #ffd84f', 'champignon #e2484d', 'nuage #e8edf5'],
    rare: ['coeur #ff4f70', 'abeille #ffc23d', 'chat #f0a35a', 'fantome #f0f2ff', 'lanterne #ff9b3d', 'poisson #ff8a3d', 'etoile #ffd84f', 'pingouin #2b3040'],
    epique: ['cristal #a77bff', 'chouette #a0714a', 'renard #f28a35', 'lune #ffe9a8', 'livre #6b3fa8', 'meduse #ff7fd0', 'robot #57c7ee', 'planete #e08a4f'],
    legendaire: ['epee #7fd8ff', 'boule-cristal #9a6bff', 'ovni #5dff9b', 'dragonnet #35b58a'],
  }),
  ...section('emote', {
    commun: ['wave', 'shrug', 'clap', 'yes', 'no', 'sit', 'point', 'salute', 'thanks', 'facepalm', 'think', 'crossed', 'yawn', 'run', 'tpose'],
    rare: ['bow', 'cheer', 'spin', 'flex', 'heart', 'kiss', 'selfie', 'stretch', 'cheers', 'dab', 'stomp', 'laugh', 'bravo', 'chill', 'sleep', 'cry', 'scared', 'jumpingjack', 'squat', 'pushups', 'boxing', 'zombie', 'fishing', 'mining', 'ola', 'headbang'],
    epique: ['dance', 'swim', 'kick', 'cartwheel', 'disco', 'robot', 'twist', 'samba', 'shuffle', 'airguitar', 'drums', 'conductor', 'worm', 'ballet', 'chicken', 'surf', 'archery', 'sword', 'ninja', 'levitate'],
    legendaire: ['meditate', 'backflip', 'frontflip', 'moonwalk', 'breakdance', 'superfly', 'tornado', 'spell', 'landing', 'rocket', 'teleport'],
  }),
];

/**
 * Objets réservés aux rôles (modèles : items/exclusifs.ts, motifs : main/exclusifs-peinture.ts, émotes :
 * items/emotes-exclusives.ts). Mêmes identifiants que la liste EXCLUSIVE de l'API, qui les retire des tenues publiées
 * par les autres joueurs. Hors du catalogue : ni vitrine, ni achat, ni succès.
 */
export const ROLE_ITEMS: ShopItem[] = (
  [
    ['partner', 'cape', 'partenaire', '#e8b84a', '#2a2230'],
    ['partner', 'wings', 'partenaire', '#e8b84a'],
    ['partner', 'halo', 'partenaire', '#e8b84a'],
    ['partner', 'companion', 'partenaire', '#e8b84a'],
    ['partner', 'back', 'partenaire', '#e8b84a'],
    ...['royal-bow', 'victory', 'welcome', 'spotlight', 'showtime'].map((id) => ['partner', 'emote', id]),
    ['beta', 'hat', 'beta', '#20a07c'],
    ['beta', 'face', 'beta', '#20a07c'],
    ['beta', 'companion', 'beta', '#20a07c'],
    ['beta', 'back', 'beta', '#20a07c'],
    ['beta', 'cape', 'beta', '#2fd9a0', '#103a33'],
    ...['glitch', 'debug', 'eureka', 'scan', 'reboot'].map((id) => ['beta', 'emote', id]),
  ] as Array<[ItemRole, ItemSlot, string, string?, string?]>
).map(([role, slot, style, color, color2]) => ({
  id: `${slot}:${style}`,
  slot,
  rarity: 'legendaire',
  role,
  preset: color ? ({ style, color, ...(color2 ? { color2 } : {}) } as SlotValue) : null,
}));

/** Objets débloqués par un rôle : ceux du rôle, ou tous pour un administrateur. */
export const roleItems = (role: string | undefined): ShopItem[] =>
  role === 'admin' ? ROLE_ITEMS : ROLE_ITEMS.filter((i) => i.role === role);

/** Nom de l'émote (« wave ») d'un objet « emote:wave ». */
export const emoteIdOf = (itemId: string) => (itemId.startsWith('emote:') ? itemId.slice(6) : null);

const BY_ID = new Map([...CATALOG, ...ROLE_ITEMS].map((i) => [i.id, i]));
export const itemById = (id: string) => BY_ID.get(id);
export const priceOf = (i: ShopItem) => (i.free ? 0 : RARITY_PRICE[i.rarity]);

/** Objet correspondant à ce qui est équipé dans un emplacement. */
export function itemIdOf(slot: ShopSlot, v: CosmeticsConfig[ShopSlot]): string | null {
  if (!v) return null;
  const style = (v as { style?: string }).style ?? (slot === 'companion' ? 'cube' : '');
  return style ? `${slot}:${style}` : slot;
}

/** Essaie (ou équipe) un objet dans ses couleurs d'origine ; l'objet déjà porté garde les couleurs choisies. */
export function applyItem(c: CosmeticsConfig, it: ShopItem): CosmeticsConfig {
  if (it.slot === 'emote' || !it.preset) return c;
  if (itemIdOf(it.slot, c[it.slot]) === it.id) return c;
  return { ...c, [it.slot]: it.preset } as CosmeticsConfig;
}

/** Ajoute une émote à la roue (si elle n'y est pas et qu'il reste de la place). */
export function addToWheel(wheel: string[], id: string, max = 8): string[] | null {
  if (wheel.includes(id)) return wheel;
  return wheel.length >= max ? null : [...wheel, id];
}

/** Retire ce qui n'est pas possédé (le jeu n'affiche que les objets débloqués). */
export function filterOwned(c: CosmeticsConfig, owned: ReadonlySet<string>): CosmeticsConfig {
  const out = { ...c };
  for (const slot of Object.keys(out) as ShopSlot[]) {
    const id = itemIdOf(slot, out[slot]);
    if (id && !owned.has(id)) (out as Record<ShopSlot, unknown>)[slot] = null;
  }
  return out;
}

// ------------------------------------------------------------------ règles de gain

export const ECONOMY = {
  /** éclats par minute de jeu */
  perMinute: 2,
  /** plafond des éclats de temps de jeu par jour */
  dailyCap: 600,
  /** parties plus courtes ignorées (s) */
  minSession: 120,
  /** jour actif : bonus quotidien et séries (s) */
  activeDay: 600,
  /** bonus quotidien = base + pas × min(série − 1, max) */
  bonusBase: 40,
  bonusStep: 10,
  bonusMaxSteps: 6,
  featuredCount: 4,
  featuredDiscount: 0.2,
};

export const dailyBonus = (streak: number) => ECONOMY.bonusBase + ECONOMY.bonusStep * Math.min(Math.max(0, streak - 1), ECONOMY.bonusMaxSteps);
export const featuredPrice = (i: ShopItem) => Math.round((priceOf(i) * (1 - ECONOMY.featuredDiscount)) / 10) * 10;

export type AchievementKind = 'sessions' | 'hours' | 'streak' | 'instances' | 'longest' | 'owned' | 'emotes' | 'days';
export interface Achievement {
  id: string;
  kind: AchievementKind;
  /** heures (hours, longest), jours (streak), nombre (autres) */
  goal: number;
  reward: number;
}

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'first', kind: 'sessions', goal: 1, reward: 100 },
  { id: 'sessions25', kind: 'sessions', goal: 25, reward: 250 },
  { id: 'sessions100', kind: 'sessions', goal: 100, reward: 800 },
  { id: 'h10', kind: 'hours', goal: 10, reward: 300 },
  { id: 'h50', kind: 'hours', goal: 50, reward: 1000 },
  { id: 'h200', kind: 'hours', goal: 200, reward: 3000 },
  { id: 'h500', kind: 'hours', goal: 500, reward: 6000 },
  { id: 'streak3', kind: 'streak', goal: 3, reward: 150 },
  { id: 'streak7', kind: 'streak', goal: 7, reward: 400 },
  { id: 'streak30', kind: 'streak', goal: 30, reward: 2000 },
  { id: 'days20', kind: 'days', goal: 20, reward: 600 },
  { id: 'days100', kind: 'days', goal: 100, reward: 3000 },
  { id: 'explorer', kind: 'instances', goal: 3, reward: 200 },
  { id: 'traveller', kind: 'instances', goal: 8, reward: 600 },
  { id: 'marathon', kind: 'longest', goal: 3, reward: 300 },
  { id: 'collector', kind: 'owned', goal: 15, reward: 500 },
  { id: 'curator', kind: 'owned', goal: 60, reward: 2000 },
  { id: 'museum', kind: 'owned', goal: 150, reward: 6000 },
  { id: 'showman', kind: 'emotes', goal: 20, reward: 800 },
];

/** Tirage déterministe de la vitrine du jour parmi les objets encore à débloquer. */
export function pickFeatured(day: string, candidates: ShopItem[]): ShopItem[] {
  // Classement propre au jour et à chaque objet : débloquer un objet ne change la vitrine d'un jour que s'il en
  // faisait partie (l'objet suivant du classement prend sa place). L'aperçu des jours suivants reste donc juste.
  const score = (id: string) => {
    let h = 2166136261;
    for (const ch of `${day}|${id}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  };
  return [...candidates]
    .map((it) => ({ it, s: score(it.id) }))
    .sort((a, b) => a.s - b.s || (a.it.id < b.it.id ? -1 : 1))
    .slice(0, ECONOMY.featuredCount)
    .map((x) => x.it);
}
