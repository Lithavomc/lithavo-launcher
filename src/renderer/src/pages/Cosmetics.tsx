// Boutique et garde-robe : cosmétiques et émotes créés et dessinés par Lithavo, affichés en jeu par le mod Lithavo
// Companion (voir shared/companion.ts), chez le joueur et chez les autres joueurs Lithavo. Aucun avantage de jeu. Tout se débloque avec des éclats gagnés uniquement en jouant.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Backpack, Bird, CalendarDays, Check, ChevronLeft, Circle, Clock, Crown, Feather, Flame, Gem, Glasses, Hand, Info, LayoutGrid, Lock, Play, Plus, RotateCcw, Search, Shirt, Sparkles, Square, Store, Trophy, X } from 'lucide-react';
import type { CosmeticsConfig, EmoteSettings, ShopState } from '../../../shared/types';
import { companionSupports } from '../../../shared/companion';
import { DEFAULT_COSMETICS, hasCosmetics, type TextureKey } from '../../../shared/cosmetics';
import { ACHIEVEMENTS, CATALOG, ECONOMY, RARITIES, ROLE_ITEMS, roleItems, addToWheel, applyItem, dailyBonus, filterOwned, itemById, itemIdOf, priceOf, type ItemSlot, type Rarity, type ShopItem, type ShopSlot } from '../../../shared/shop';
import { EMOTE_KEYS, MAX_WHEEL } from '../../../shared/emotes';
import { roleName } from '../../../shared/role-badges';
import type { WeeklyKind, WeeklyTier } from '../../../shared/weekly';
import { api } from '../lib/api';
import { navigate, refreshShop as readShop, toast, useAccount, useStore } from '../lib/store';
import { cx } from '../lib/format';
import { itemName } from '../lib/items';
import { SkinViewer, type EmotePlayback } from '../components/SkinViewer';
import { cosmeticExtras } from '../components/CosmeticModel';
import { ItemThumb, emoteDefOf } from '../components/ItemThumb';
import { Stone } from '../components/Stone';
import { confirmDialog, Progress, Segmented, Switch } from '../components/ui';

import { LOCALE, tr } from '../lib/i18n';
type Slot = ShopSlot;
type Urls = Partial<Record<TextureKey, string>>;
type Tab = 'wardrobe' | 'shop' | 'challenges';

const PALETTE = ['#f5f3ee', '#f3c74f', '#ff7a45', '#e2484d', '#ff5fa2', '#a77bff', '#4ea6ff', '#2fd9c7', '#5fb35a', '#85512d', '#2b3040'];

const RARITY_NAMES: Record<Rarity, string> = { commun: tr("Commun"), rare: tr("Rare"), epique: tr("Épique"), legendaire: tr("Légendaire") };

const SLOTS: { id: ItemSlot; label: string; plural: string; desc: string; icon: typeof Shirt }[] = [
  { id: 'cape', label: tr("Cape"), plural: tr("Capes"), desc: tr("Remplace votre cape officielle en jeu ; elle suit vos mouvements de la même façon. Masquée avec des élytres."), icon: Shirt },
  { id: 'hat', label: tr("Chapeau"), plural: tr("Chapeaux"), desc: tr("Suit les mouvements de la tête. Masqué quand vous portez un casque."), icon: Crown },
  { id: 'face', label: tr("Visage"), plural: tr("Visage"), desc: tr("Lunettes, masques et barbes. Masqué quand vous portez un casque."), icon: Glasses },
  { id: 'wings', label: tr("Ailes"), plural: tr("Ailes"), desc: tr("Deux ailes dans le dos qui battent doucement. Masquées avec des élytres."), icon: Feather },
  { id: 'back', label: tr("Dos"), plural: tr("Dos"), desc: tr("Sacs, armes et queues accrochés au dos. Masqué avec des élytres."), icon: Backpack },
  { id: 'halo', label: tr("Auréole"), plural: tr("Auréoles"), desc: tr("Un anneau lumineux qui flotte et tourne au-dessus de la tête."), icon: Circle },
  { id: 'companion', label: tr("Compagnon"), plural: tr("Compagnons"), desc: tr("Un petit compagnon qui flotte à côté de votre épaule."), icon: Bird },
  { id: 'emote', label: tr("Émote"), plural: tr("Émotes"), desc: tr("Des gestes et des danses à jouer depuis la roue en jeu."), icon: Hand },
];
const slotInfo = (slot: ItemSlot) => SLOTS.find((s) => s.id === slot)!;
const slotOrder = (slot: ItemSlot) => SLOTS.findIndex((s) => s.id === slot);

const ACHIEVEMENT_TEXT: Record<string, [string, string]> = {
  first: [tr("Premiers pas"), tr("Jouer une partie d’au moins 2 minutes")],
  sessions25: [tr("Régulier"), tr("Jouer 25 parties")],
  sessions100: [tr("Pilier"), tr("Jouer 100 parties")],
  h10: [tr("Habitué"), tr("Cumuler 10 heures de jeu")],
  h50: [tr("Vétéran"), tr("Cumuler 50 heures de jeu")],
  h200: [tr("Légende"), tr("Cumuler 200 heures de jeu")],
  h500: [tr("Mythe"), tr("Cumuler 500 heures de jeu")],
  streak3: [tr("Bien lancé"), tr("Jouer 3 jours d’affilée (10 minutes par jour)")],
  streak7: [tr("Assidu"), tr("Jouer 7 jours d’affilée (10 minutes par jour)")],
  streak30: [tr("Inarrêtable"), tr("Jouer 30 jours d’affilée (10 minutes par jour)")],
  days20: [tr("Fidèle"), tr("Jouer 20 jours différents (10 minutes par jour)")],
  days100: [tr("Centenaire"), tr("Jouer 100 jours différents (10 minutes par jour)")],
  explorer: [tr("Explorateur"), tr("Jouer avec 3 instances différentes")],
  traveller: [tr("Globe-trotteur"), tr("Jouer avec 8 instances différentes")],
  marathon: [tr("Marathon"), tr("Jouer 3 heures d’affilée")],
  collector: [tr("Collectionneur"), tr("Posséder 15 objets de la boutique (cosmétiques ou émotes)")],
  curator: [tr("Conservateur"), tr("Posséder 60 objets de la boutique")],
  museum: [tr("Musée vivant"), tr("Posséder 150 objets de la boutique")],
  showman: [tr("Bête de scène"), tr("Posséder 20 émotes")],
};
/** Défi de la semaine : nom et consigne, selon sa sorte et son objectif. */
function weeklyText(kind: WeeklyKind, goal: number): [string, string] {
  const h = goal < 1 ? tr("{0} minutes", goal * 60) : goal === 1 ? tr("1 heure") : tr("{0} heures", goal.toLocaleString(LOCALE));
  switch (kind) {
    case 'hours':
      return [tr("Temps de jeu"), tr("Jouer {0} cette semaine", h)];
    case 'days':
      return [tr("Présence"), tr("Jouer {0} jours différents (10 minutes par jour)", goal)];
    case 'sessions':
      return [tr("Encore une partie"), tr("Jouer {0} parties d’au moins 10 minutes", goal)];
    case 'instances':
      return [tr("Changer d’air"), tr("Jouer avec {0} instances différentes", goal)];
    case 'longest':
      return [tr("Longue partie"), tr("Jouer {0} d’affilée", h)];
    case 'servers':
      return [tr("En bonne compagnie"), tr("Jouer {0} parties d’au moins 10 minutes sur un serveur", goal)];
    case 'weekend':
      return [tr("Week-end"), tr("Jouer {0} entre samedi et dimanche", h)];
    case 'unlock':
      return [tr("Nouvelle acquisition"), goal > 1 ? tr("Débloquer {0} objets dans la boutique", goal) : tr("Débloquer un objet dans la boutique")];
  }
}
const weeklyUnit = (k: WeeklyKind) => (k === 'hours' || k === 'longest' || k === 'weekend' ? ' h' : k === 'days' ? tr(" j") : '');
const TIER_NAMES: Record<WeeklyTier, string> = { easy: tr("Facile"), medium: tr("Moyen"), hard: tr("Difficile"), beta: tr("Défi bêta") };

const kindOf = (id: string) => ACHIEVEMENTS.find((a) => a.id === id)?.kind;

const num = (n: number) => Math.round(n).toLocaleString();

function Price({ value, old }: { value: number; old?: number }) {
  const price = (
    <span className="price">
      <Gem size={14} aria-hidden />
      {num(value)}
    </span>
  );
  if (old === undefined || old === value) return price;
  return (
    <span className="price-stack">
      {price}
      <span className="old" aria-label={tr("au lieu de {0}", num(old))}>
        {num(old)}
      </span>
    </span>
  );
}

function Colors({ value, onChange, label, original }: { value: string; onChange: (c: string) => void; label: string; original?: string }) {
  const colors = original && !PALETTE.includes(original) ? [original, ...PALETTE] : PALETTE;
  const custom = !colors.includes(value.toLowerCase());
  return (
    <div className="cos-field">
      <span className="small muted">{label}</span>
      <div className="row cos-colors" role="radiogroup" aria-label={label}>
        {colors.map((c) => (
          <button
            key={c}
            role="radio"
            aria-checked={value.toLowerCase() === c}
            className={cx('swatch', value.toLowerCase() === c && 'active')}
            style={{ background: c }}
            title={c === original ? tr("Couleur d’origine") : c}
            onClick={() => onChange(c)}
          />
        ))}
        <label className={cx('swatch', custom && 'active')} title={tr("Couleur personnalisée")} style={{ background: custom ? value : 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)', position: 'relative', overflow: 'hidden' }}>
          <input type="color" aria-label={tr("{0} : couleur personnalisée", label)} value={value} onChange={(e) => onChange(e.target.value)} style={{ opacity: 0, position: 'absolute', inset: 0, cursor: 'pointer' }} />
        </label>
      </div>
    </div>
  );
}

function ShopCard({
  item,
  shop,
  featuredPrice,
  equipped,
  selected,
  onTry,
  onBuy,
  onEquip,
}: {
  item: ShopItem;
  shop: ShopState;
  featuredPrice?: number;
  equipped: boolean;
  selected: boolean;
  onTry: () => void;
  onBuy: () => void;
  onEquip: () => void;
}) {
  const owned = shop.owned.includes(item.id);
  const reserved = item.role === 'partner' ? tr("Réservé aux partenaires") : item.role === 'beta' ? tr("Réservé aux bêta-testeurs") : '';
  const price = featuredPrice ?? priceOf(item);
  const missing = price - shop.balance;
  const emote = item.slot === 'emote';
  const [hover, setHover] = useState(false);
  return (
    <div className={cx('shop-card', `r-${item.rarity}`, item.role && `role-${item.role}`, selected && 'selected', owned && 'owned')} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button className="shop-try" onClick={onTry} title={tr("Essayer sur l’aperçu")} aria-label={tr("Essayer : {0}", itemName(item.id))}>
        <div className="shop-thumb">
          <ItemThumb item={item} width={176} height={132} play={hover} lazy />
          {featuredPrice !== undefined && !owned && <span className="badge accent shop-tag">−{Math.round(ECONOMY.featuredDiscount * 100)} %</span>}
        </div>
        <div className="shop-info">
          <span className="shop-name">{itemName(item.id)}</span>
          <span className="shop-meta">
            <span className="rarity-dot" aria-hidden />
            {RARITY_NAMES[item.rarity]} · {slotInfo(item.slot).label}
          </span>
        </div>
      </button>
      <div className="shop-foot">
        {owned ? (
          <>
            {equipped ? (
              <span className="small shop-on">
                <Check size={14} aria-hidden /> {emote ? tr("Dans la roue") : tr("Équipé")}
              </span>
            ) : (
              <span className="small muted">{item.role ? roleName(item.role, tr) : item.free ? tr("Offert") : tr("Débloqué")}</span>
            )}
            {!equipped && (
              <button className="btn sm" onClick={onEquip}>
                {emote ? tr("Ajouter") : tr("Équiper")}
              </button>
            )}
          </>
        ) : reserved ? (
          <span className="small muted shop-reserved">
            <Lock size={13} aria-hidden /> {reserved}
          </span>
        ) : (
          <>
            <Price value={price} old={featuredPrice !== undefined ? priceOf(item) : undefined} />
            {missing > 0 ? (
              <span className="shop-missing" title={tr("Il vous manque {0} éclats", num(missing))}>
                <Lock size={13} aria-hidden /> {tr("{0} %", Math.floor((shop.balance / price) * 100))}
              </span>
            ) : (
              <button className="btn sm primary" onClick={onBuy}>
                {tr("Débloquer")}
              </button>
            )}
          </>
        )}
      </div>
      {!owned && !reserved && missing > 0 && (
        <div className="shop-progress" role="progressbar" aria-label={tr("Il vous manque {0} éclats", num(missing))} aria-valuenow={Math.floor((shop.balance / price) * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div style={{ width: `${Math.min(100, (shop.balance / price) * 100)}%` }} />
        </div>
      )}
    </div>
  );
}

function untilText(t: number) {
  const m = Math.max(1, Math.round((t - Date.now()) / 60000));
  if (m >= 2880) return tr("{0} jours", Math.floor(m / 1440));
  return m >= 60 ? tr("{0} h {1} min", Math.floor(m / 60), String(m % 60).padStart(2, '0')) : tr("{0} min", m);
}

const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, ' ').toLowerCase();

export default function Cosmetics() {
  const settings = useStore((s) => s.settings)!;
  const saveSettings = useStore((s) => s.saveSettings);
  const instances = useStore((s) => s.instances);
  const route = useStore((s) => s.route);
  const account = useAccount();
  const role = useStore((s) => s.role);

  const [tab, setTabState] = useState<Tab>((route.page === 'cosmetics' && route.tab) || 'shop');

  // porte-monnaie et objets débloqués (recalculés par le launcher à partir des parties jouées)
  const shop = useStore((s) => s.shop);
  const setShop = (s: ShopState) => useStore.setState({ shop: s });
  const [shopError, setShopError] = useState<string | null>(null);
  const refreshShop = useCallback(() => void readShop().then(setShopError), []);
  useEffect(() => {
    refreshShop();
    const t = window.setInterval(refreshShop, 60000);
    return () => window.clearInterval(t);
  }, [refreshShop]);
  const owned = useMemo(() => new Set(shop?.owned || CATALOG.filter((i) => i.free).map((i) => i.id)), [shop]);

  // émotes : roue jouée en jeu (enregistrée tout de suite) et aperçu sur le modèle
  const emotes = settings.emotes;
  const saveEmotes = (patch: Partial<EmoteSettings>) => void saveSettings({ emotes: { ...emotes, ...patch } });
  const [previewEmote, setPreviewEmote] = useState<string | null>(null);
  const addEmote = (it: ShopItem, quiet = false) => {
    const next = addToWheel(emotes.wheel, it.id, MAX_WHEEL);
    if (!next) {
      toast({ type: 'error', title: tr("Roue d’émotes pleine"), message: tr("Retirez une émote de la roue dans la Garde-robe ({0} au plus).", MAX_WHEEL) });
      return false;
    }
    saveEmotes({ wheel: next });
    if (!quiet) toast({ type: 'success', title: tr("{0} ajoutée à la roue", itemName(it.id)), message: tr("En jeu, maintenez {0} pour ouvrir la roue des émotes.", emotes.key) });
    return true;
  };
  const moveEmote = (i: number) => {
    const w = [...emotes.wheel];
    [w[i - 1], w[i]] = [w[i], w[i - 1]];
    saveEmotes({ wheel: w });
  };

  // brouillon local : l'aperçu suit chaque changement, l'enregistrement est regroupé (sélecteur de couleur)
  const [draft, setDraft] = useState<CosmeticsConfig>(() => ({ ...DEFAULT_COSMETICS, ...settings.cosmetics }));
  const saveTimer = useRef<number | undefined>(undefined);
  const update = (next: CosmeticsConfig) => {
    setDraft(next);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => saveSettings({ cosmetics: next }), 350);
  };
  const pending = useRef(draft);
  pending.current = draft;
  useEffect(
    () => () => {
      // départ de la page : enregistre tout de suite ce qui attendait encore
      window.clearTimeout(saveTimer.current);
      const cur = useStore.getState().settings?.cosmetics;
      if (JSON.stringify({ ...DEFAULT_COSMETICS, ...cur }) !== JSON.stringify(pending.current)) void useStore.getState().saveSettings({ cosmetics: pending.current });
    },
    [],
  );
  // objets équipés mais pas (ou plus) débloqués : retirés, comme en jeu
  useEffect(() => {
    if (!shop) return;
    const clean = filterOwned(draft, owned);
    if (JSON.stringify(clean) !== JSON.stringify(draft)) update(clean);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shop]);

  // essai d'un objet de la boutique sur l'aperçu (rien n'est enregistré)
  const [trial, setTrial] = useState<string | null>((route.page === 'cosmetics' && route.item) || null);
  useEffect(() => {
    if (route.page !== 'cosmetics') return;
    if (route.tab) setTabState(route.tab);
    if (route.item && itemById(route.item)) {
      setTabState('shop');
      setTrial(route.item);
    }
  }, [route]);
  const setTab = (t: Tab) => {
    setTabState(t);
    if (t !== 'shop') setTrial(null);
  };
  const trialItem = trial ? itemById(trial) : undefined;
  const shown = useMemo(() => (trialItem ? applyItem(draft, trialItem) : draft), [draft, trialItem]);

  // textures de l'aperçu, générées par le launcher (mêmes fichiers que ceux du jeu) ; gardées avec la tenue qu'elles
  // habillent pour ne jamais montrer un objet avec la texture du précédent
  const [dressed, setDressed] = useState<{ config: CosmeticsConfig; urls: Urls }>({ config: DEFAULT_COSMETICS, urls: {} });
  const [texError, setTexError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(() => {
      api.cosmetics
        .preview(shown)
        .then((urls) => {
          if (!alive) return;
          setDressed({ config: shown, urls });
          setTexError(null);
        })
        .catch((e) => alive && setTexError((e as Error).message));
    }, 60);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [shown]);

  const [anim, setAnim] = useState<'idle' | 'walk'>('idle');
  const [slot, setSlot] = useState<ItemSlot>('cape');
  const focus = trialItem?.slot || (tab === 'wardrobe' ? slot : null);
  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const viewerEmoteId = trialItem?.slot === 'emote' ? trialItem.id : tab === 'wardrobe' && slot === 'emote' ? previewEmote : null;
  const viewerEmote = useMemo<EmotePlayback | null>(() => {
    const def = viewerEmoteId ? emoteDefOf(viewerEmoteId) : undefined;
    return def ? { def, play: true } : null;
  }, [viewerEmoteId]);
  // le côté qui montre le mieux ce qu'on essaie
  useEffect(() => {
    if (focus) setFacing(focus === 'cape' || focus === 'wings' || focus === 'back' ? 'back' : 'front');
  }, [focus, trial]);
  const extras = useMemo(() => cosmeticExtras(dressed.config, dressed.urls), [dressed]);
  const cape = dressed.config.cape ? dressed.urls.cape : account?.capeUrl;
  const tall = !!(dressed.config.halo || dressed.config.hat || dressed.config.back?.style === 'ballon' || dressed.config.back?.style === 'banniere');
  const compatible = instances.filter(companionSupports);
  // qui voit la tenue : les joueurs Lithavo aussi, sauf partage désactivé ou profil hors-ligne
  const shared = settings.badge && settings.shareLook && account?.type === 'msa';

  const equippedIds = new Set([...((Object.keys(draft) as Slot[]).map((s) => itemIdOf(s, draft[s])).filter(Boolean) as string[]), ...emotes.wheel]);
  const featuredPrice = (id: string) => shop?.featured.find((f) => f.id === id)?.price;

  const equip = (it: ShopItem) => {
    if (it.slot === 'emote') {
      if (addEmote(it)) setTrial(null);
      return;
    }
    update(applyItem(draft, it));
    setTrial(null);
    toast({ type: 'success', title: tr("{0} équipé", itemName(it.id)) });
  };
  const buy = async (it: ShopItem) => {
    if (!shop) return;
    const price = featuredPrice(it.id) ?? priceOf(it);
    const isEmote = it.slot === 'emote';
    const ok = await confirmDialog({
      title: tr("Débloquer « {0} » ?", itemName(it.id)),
      message: isEmote
        ? tr("{0} éclats seront dépensés (solde après : {1}). L’émote est à vous définitivement et sera ajoutée à votre roue.", num(price), num(shop.balance - price))
        : tr("{0} éclats seront dépensés (solde après : {1}). L’objet est à vous définitivement et sera équipé tout de suite.", num(price), num(shop.balance - price)),
      confirm: tr("Débloquer"),
    });
    if (!ok) return;
    try {
      const st = await api.shop.buy(it.id);
      setShop(st);
      setTrial(null);
      if (isEmote) {
        const added = addEmote(it, true);
        toast({
          type: 'success',
          title: tr("{0} débloquée", itemName(it.id)),
          message: added ? tr("Ajoutée à votre roue : en jeu, maintenez {0} pour l’utiliser.", emotes.key) : tr("Votre roue est pleine : ajoutez-la depuis la Garde-robe."),
        });
        return;
      }
      update(applyItem(draft, it));
      toast({ type: 'success', title: tr("{0} débloqué", itemName(it.id)), message: tr("Équipé sur votre personnage. Changez ses couleurs dans la Garde-robe.") });
    } catch (e) {
      toast({ type: 'error', title: tr("Déblocage impossible"), message: (e as Error).message });
      refreshShop();
    }
  };
  const openShop = (s: ItemSlot) => {
    setFilter(s);
    setTab('shop');
  };

  // ------------------------------------------------------------------ catalogue
  const [filter, setFilter] = useState<'all' | ItemSlot>('all');
  const [rarity, setRarity] = useState<'all' | Rarity>('all');
  const [q, setQ] = useState('');
  const [hideOwned, setHideOwned] = useState(false);
  const [sort, setSort] = useState<'slot' | 'asc' | 'desc'>('slot');
  const catalog = useMemo(() => {
    const words = plain(q).split(/\s+/).filter(Boolean);
    const rank = (i: ShopItem) => RARITIES.indexOf(i.rarity);
    return CATALOG.filter(
      (i) =>
        (filter === 'all' || i.slot === filter) &&
        (rarity === 'all' || i.rarity === rarity) &&
        (!hideOwned || !owned.has(i.id)) &&
        words.every((w) => plain(`${itemName(i.id)} ${slotInfo(i.slot).label} ${slotInfo(i.slot).plural}`).includes(w)),
    ).sort((a, b) => (sort === 'asc' ? priceOf(a) - priceOf(b) : sort === 'desc' ? priceOf(b) - priceOf(a) : slotOrder(a.slot) - slotOrder(b.slot) || rank(a) - rank(b)));
  }, [filter, rarity, q, hideOwned, owned, sort]);
  const count = (s: 'all' | ItemSlot) => CATALOG.filter((i) => s === 'all' || i.slot === s).length;
  const ownedCount = (s: 'all' | ItemSlot) => CATALOG.filter((i) => (s === 'all' || i.slot === s) && owned.has(i.id)).length;

  const card = (it: ShopItem, fp?: number) =>
    shop && (
      <ShopCard
        key={it.id}
        item={it}
        shop={shop}
        featuredPrice={fp}
        equipped={equippedIds.has(it.id)}
        selected={trial === it.id}
        onTry={() => setTrial(trial === it.id ? null : it.id)}
        onBuy={() => void buy(it)}
        onEquip={() => equip(it)}
      />
    );

  // ------------------------------------------------------------------ garde-robe
  const mine = [...ROLE_ITEMS, ...CATALOG].filter((i) => i.slot === slot && owned.has(i.id));
  const worn = slot === 'emote' ? null : draft[slot];
  const wornItem = slot === 'emote' ? undefined : itemById(itemIdOf(slot, worn) || '');
  const recolor = (patch: { color?: string; color2?: string }) => slot !== 'emote' && worn && update({ ...draft, [slot]: { ...worn, ...patch } } as CosmeticsConfig);

  return (
    <div className="page-inner">
      <div className="page-head">
        <div>
          <h1 className="page-title">{tr("Boutique")}</h1>
          <div className="page-sub">{tr("{0} cosmétiques et {1} émotes créés par Lithavo. Tout se gagne en jouant, rien ne s’achète avec de l’argent.", count('all') - count('emote'), count('emote'))}</div>
        </div>
        <div className="spacer" />
        {tab === 'wardrobe' && hasCosmetics(draft) && (
          <button
            className="btn ghost"
            onClick={async () => {
              if (await confirmDialog({ title: tr("Retirer tous les cosmétiques ?"), message: tr("Tous les emplacements seront vidés. Vous pourrez les rééquiper à tout moment."), confirm: tr("Tout retirer") })) update({ ...DEFAULT_COSMETICS });
            }}
          >
            <RotateCcw size={15} /> {tr("Tout retirer")}
          </button>
        )}
      </div>

      <div className="tabs">
        {(
          [
            ['shop', tr("Boutique"), Store],
            ['wardrobe', tr("Garde-robe"), Shirt],
            ['challenges', tr("Défis et gains"), Trophy],
          ] as const
        ).map(([k, label, Icon]) => (
          <button key={k} className={cx(tab === k && 'active')} onClick={() => setTab(k)}>
            <Icon size={15} /> {label}
          </button>
        ))}
      </div>
      {shopError && <div className="callout err small" style={{ marginBottom: 12 }}>{tr("Boutique indisponible :")} {shopError}</div>}

      <div className="cosmetics">
        <div className="cos-viewer">
          <div className={cx('cos-stage', trialItem && `r-${trialItem.rarity}`)}>
            <Stone width={420} height={460} cell={78} seed={23} vein={0.5} spread={0.4} gold={0.02} />
            <SkinViewer
              skin={account?.skinUrl}
              slim={account?.skinVariant === 'slim'}
              cape={cape}
              height={430}
              anim={anim}
              facing={facing}
              span={dressed.config.back?.style === 'ballon' ? 66 : tall ? 58 : 48}
              lift={dressed.config.back?.style === 'ballon' ? 9 : tall ? 5 : 1}
              extras={extras}
              emote={viewerEmote}
              label={tr("Aperçu 3D des cosmétiques")}
            />
            <div className="cos-tools">
              <Segmented value={facing} onChange={setFacing} options={[{ value: 'front', label: tr("Face") }, { value: 'back', label: tr("Dos") }]} />
              {!viewerEmote && <Segmented value={anim} onChange={setAnim} options={[{ value: 'idle', label: tr("Immobile") }, { value: 'walk', label: tr("Marche") }]} />}
            </div>
          </div>
          {viewerEmote && !trialItem && (
            <div className="cos-trial">
              <Hand size={16} aria-hidden />
              <div className="col" style={{ gap: 1, minWidth: 0, flex: 1 }}>
                <span className="small muted">{tr("Aperçu de l’émote")}</span>
                <b className="ellipsis">{itemName(viewerEmoteId!)}</b>
              </div>
              <button className="btn sm" onClick={() => setPreviewEmote(null)}>
                <Square size={13} /> {tr("Arrêter")}
              </button>
            </div>
          )}
          {trialItem && shop && (
            <div className="cos-trial">
              <Sparkles size={16} aria-hidden />
              <div className="col" style={{ gap: 1, minWidth: 0, flex: 1 }}>
                <span className="small muted">{tr("Essai")}</span>
                <b className="ellipsis">{itemName(trialItem.id)}</b>
              </div>
              {owned.has(trialItem.id) ? (
                <button className="btn sm primary" disabled={equippedIds.has(trialItem.id)} onClick={() => equip(trialItem)}>
                  {trialItem.slot === 'emote' ? (equippedIds.has(trialItem.id) ? tr("Dans la roue") : tr("Ajouter à la roue")) : tr("Équiper")}
                </button>
              ) : trialItem.role ? (
                <span className="small muted">
                  <Lock size={13} style={{ verticalAlign: -2 }} aria-hidden /> {trialItem.role === 'partner' ? tr("Réservé aux partenaires") : tr("Réservé aux bêta-testeurs")}
                </span>
              ) : (
                <button className="btn sm primary" disabled={(featuredPrice(trialItem.id) ?? priceOf(trialItem)) > shop.balance} onClick={() => void buy(trialItem)}>
                  {tr("Débloquer")} · {num(featuredPrice(trialItem.id) ?? priceOf(trialItem))}
                </button>
              )}
              <button className="icon-btn" onClick={() => setTrial(null)} aria-label={tr("Arrêter l’essai")} title={tr("Arrêter l’essai")}>
                <X size={16} />
              </button>
            </div>
          )}
          {texError && <div className="callout err small">{tr("Textures indisponibles :")} {texError}</div>}
          <div className={cx('callout small', compatible.length ? 'ok' : '')}>
            <Info size={16} />
            <div className="col" style={{ gap: 6 }}>
              {compatible.length ? (
                <span>
                  {shared ? tr("Visibles en jeu, par vous et par les joueurs Lithavo qui vous croisent, dans :") : tr("Visibles en jeu, par vous seul, dans :")} <b>{compatible.map((i) => i.name).join(', ')}</b>
                  {tr(". Les changements s’appliquent aussi pendant une partie en cours.")}
                </span>
              ) : (
                <span>{tr("Vous n’avez pas encore d’instance qui affiche les cosmétiques en jeu. Il en faut une en Minecraft 1.14.4 ou plus, ou de la 1.7.10 à la 1.12.2.")}</span>
              )}
              <span className="muted">
                {shared
                  ? tr("Les joueurs sans Lithavo voient seulement votre skin et votre cape officielle.")
                  : account?.type !== 'msa'
                    ? tr("Avec un compte Microsoft, les joueurs Lithavo qui vous croisent les verraient aussi.")
                    : tr("Le partage avec les autres joueurs Lithavo est désactivé.")}{' '}
                <a style={{ cursor: 'pointer' }} onClick={() => navigate({ page: 'settings', section: 'session' })}>{tr("Régler le partage")}</a>
              </span>
              {!compatible.length && (
                <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => useStore.getState().setCreateOpen(true)}>
                  <Plus size={14} /> {tr("Créer une instance")}
                </button>
              )}
              {!account && (
                <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => navigate({ page: 'accounts' })}>
                  {tr("Ajouter un compte pour voir votre skin")}
                </button>
              )}
            </div>
          </div>
        </div>

        {tab === 'wardrobe' && (
          <div className="col" style={{ gap: 16, minWidth: 0 }}>
            <div className="wear-slots" role="tablist" aria-label={tr("Emplacements")}>
              {SLOTS.map((s) => {
                const id = s.id === 'emote' ? null : itemIdOf(s.id, draft[s.id]);
                return (
                  <button key={s.id} role="tab" aria-selected={slot === s.id} className={cx('wear-slot', slot === s.id && 'active', id && 'on')} onClick={() => setSlot(s.id)}>
                    <s.icon size={17} aria-hidden />
                    <span className="n">{s.label}</span>
                    <span className="v ellipsis">{s.id === 'emote' ? `${emotes.wheel.length}/${MAX_WHEEL}` : id ? itemName(id) : tr("Rien")}</span>
                  </button>
                );
              })}
            </div>

            <section className="card pad col" style={{ gap: 14 }}>
              <div className="row" style={{ gap: 12 }}>
                <div className="col" style={{ gap: 3, minWidth: 0, flex: 1 }}>
                  <h3 style={{ margin: 0 }}>{slotInfo(slot).plural}</h3>
                  <span className="small muted">{slot === 'emote' ? tr("En jeu, maintenez {0}, visez une émote avec la souris et relâchez. Bouger, sauter ou frapper l’interrompt.", emotes.key) : slotInfo(slot).desc}</span>
                </div>
                {count(slot) > ownedCount(slot) && (
                  <button className="btn sm" onClick={() => openShop(slot)}>
                    <Store size={14} /> {tr("{0} à débloquer", count(slot) - ownedCount(slot))}
                  </button>
                )}
              </div>

              {slot === 'emote' && (
                <div className="cos-field">
                  <span className="small muted">{tr("Votre roue")}</span>
                  {emotes.wheel.length ? (
                    <ol className="emote-wheel">
                      {emotes.wheel.map((id, i) => (
                        <li key={id} className={cx('emote-chip', previewEmote === id && 'active', !owned.has(id) && 'locked')}>
                          <span className="emote-num" aria-hidden>
                            {i + 1}
                          </span>
                          <button className="emote-name" onClick={() => setPreviewEmote(previewEmote === id ? null : id)} aria-pressed={previewEmote === id} title={tr("Voir sur l’aperçu")}>
                            {previewEmote === id ? <Square size={11} aria-hidden /> : <Play size={11} aria-hidden />}
                            {itemName(id)}
                          </button>
                          {i > 0 && (
                            <button className="emote-act" onClick={() => moveEmote(i)} title={tr("Avancer dans la roue")} aria-label={tr("Avancer dans la roue : {0}", itemName(id))}>
                              <ChevronLeft size={14} />
                            </button>
                          )}
                          <button
                            className="emote-act"
                            onClick={() => {
                              if (previewEmote === id) setPreviewEmote(null);
                              saveEmotes({ wheel: emotes.wheel.filter((x) => x !== id) });
                            }}
                            title={tr("Retirer de la roue")}
                            aria-label={tr("Retirer de la roue : {0}", itemName(id))}
                          >
                            <X size={14} />
                          </button>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <span className="small muted">{tr("Aucune émote dans la roue : la touche ne fait rien en jeu.")}</span>
                  )}
                </div>
              )}

              {mine.length === 0 ? (
                <div className="muted small">{tr("Vous n’avez encore rien ici : jouez pour gagner des éclats, puis passez à la boutique.")}</div>
              ) : (
                <div className="wear-grid">
                  {slot !== 'emote' && (
                    <button className={cx('wear-tile none', !worn && 'active')} aria-pressed={!worn} onClick={() => update({ ...draft, [slot]: null } as CosmeticsConfig)}>
                      <X size={20} aria-hidden />
                      <span>{tr("Rien")}</span>
                    </button>
                  )}
                  {mine.map((it) => {
                    const on = equippedIds.has(it.id);
                    return (
                      <WearTile
                        key={it.id}
                        item={it}
                        on={on}
                        onClick={() => {
                          if (it.slot !== 'emote') return update(applyItem(draft, it));
                          if (on) saveEmotes({ wheel: emotes.wheel.filter((x) => x !== it.id) });
                          else addEmote(it, true);
                        }}
                      />
                    );
                  })}
                </div>
              )}

              {worn && (
                <div className="cos-body">
                  <Colors label={slot === 'cape' ? tr("Couleur principale") : tr("Couleur")} value={worn.color} original={(wornItem?.preset as { color?: string } | null)?.color} onChange={(color) => recolor({ color })} />
                  {slot === 'cape' && draft.cape && (
                    <Colors label={tr("Couleur du fond")} value={draft.cape.color2} original={(wornItem?.preset as { color2?: string } | null)?.color2} onChange={(color2) => recolor({ color2 })} />
                  )}
                </div>
              )}

              {slot === 'emote' && (
                <div className="cos-body">
                  <div className="row" style={{ gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                    <label className="row small" style={{ gap: 8 }}>
                      {tr("Touche de la roue")}
                      <select className="select" value={emotes.key} onChange={(e) => saveEmotes({ key: e.target.value })} style={{ width: 72 }}>
                        {EMOTE_KEYS.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="row small" style={{ gap: 8 }}>
                      <Switch on={emotes.camera} onChange={(camera) => saveEmotes({ camera })} title={tr("Vue de face pendant une émote")} />
                      <span>{tr("Se voir de face pendant une émote (depuis la vue subjective)")}</span>
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'shop' && (
          <div className="col" style={{ gap: 18, minWidth: 0 }}>
            {!shop ? (
              <div className="small muted">{tr("Chargement de la boutique…")}</div>
            ) : (
              <>
                {shop.featured.length > 0 && filter === 'all' && !q && rarity === 'all' && (
                  <section className="col" style={{ gap: 10 }}>
                    <div className="shop-section-head">
                      <h2>{tr("Vitrine du jour")}</h2>
                      <span className="small muted">
                        <Clock size={13} style={{ verticalAlign: -2 }} /> {tr("−{0} % sur ces objets, renouvelée dans {1}", Math.round(ECONOMY.featuredDiscount * 100), untilText(shop.featuredUntil))}
                      </span>
                    </div>
                    <div className="shop-grid">{shop.featured.map((f) => itemById(f.id) && card(itemById(f.id)!, f.price))}</div>
                  </section>
                )}
                {!!shop.upcoming?.length && filter === 'all' && !q && rarity === 'all' && (
                  <section className="col" style={{ gap: 10 }}>
                    <div className="shop-section-head">
                      <h2>{tr("Prochaines vitrines")}</h2>
                      <span className="small muted">{tr("Aperçu réservé à votre rôle. Un objet débloqué d’ici là est remplacé par un autre.")}</span>
                    </div>
                    <div className="upcoming">
                      {shop.upcoming.map((u, k) => (
                        <div key={u.day} className="col" style={{ gap: 8 }}>
                          <span className="small muted">{k === 0 ? tr("Demain") : new Date(`${u.day}T12:00:00`).toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
                          <div className="mini-shop upcoming-row">
                            {u.items.map((f) => {
                              const it = itemById(f.id);
                              return (
                                it && (
                                  <button key={f.id} className={cx('mini-item', `r-${it.rarity}`, trial === it.id && 'selected')} onClick={() => setTrial(trial === it.id ? null : it.id)} title={tr("Essayer : {0}", itemName(it.id))}>
                                    <div className="view">
                                      <ItemThumb item={it} width={118} height={92} />
                                    </div>
                                    <span className="n ellipsis">{itemName(it.id)}</span>
                                    <span className="price" style={{ justifyContent: 'center', fontSize: 12 }}>
                                      <Gem size={12} aria-hidden /> {num(f.price)}
                                    </span>
                                  </button>
                                )
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                {filter === 'all' && !q && rarity === 'all' && (
                  <section className="col" style={{ gap: 10 }}>
                    <div className="shop-section-head">
                      <h2>{role?.role ? tr("Vos objets réservés") : tr("Objets réservés")}</h2>
                      <span className="small muted">
                        {role?.role
                          ? tr("Offerts avec votre rôle : {0}. Ils ne se vendent pas.", roleName(role.role, tr))
                          : tr("Ils ne s’achètent pas : ils viennent avec le rôle de partenaire ou de bêta-testeur, donné par l’équipe Lithavo.")}
                      </span>
                    </div>
                    <div className="shop-grid">{(role?.role ? roleItems(role.role) : ROLE_ITEMS).map((it) => card(it))}</div>
                  </section>
                )}
                <section className="col" style={{ gap: 12 }}>
                  <div className="shop-section-head">
                    <h2>{tr("Catalogue")}</h2>
                    <span className="small muted">{tr("{0} sur {1} débloqués", ownedCount(filter), count(filter))}</span>
                  </div>
                  <div className="picks" role="radiogroup" aria-label={tr("Catégorie")}>
                    {([{ id: 'all', plural: tr("Tout"), icon: LayoutGrid }, ...SLOTS] as const).map((s) => (
                      <button key={s.id} role="radio" aria-checked={filter === s.id} className={cx('pick-chip', filter === s.id && 'active')} onClick={() => setFilter(s.id)}>
                        <s.icon size={15} aria-hidden /> {s.plural} <span className="tiny faint">{count(s.id)}</span>
                      </button>
                    ))}
                  </div>
                  <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                    <div className="search" style={{ width: 210 }}>
                      <Search size={15} />
                      <input className="input" placeholder={tr("Rechercher un objet")} value={q} onChange={(e) => setQ(e.target.value)} />
                    </div>
                    <select className="select" value={rarity} aria-label={tr("Rareté")} onChange={(e) => setRarity(e.target.value as 'all' | Rarity)}>
                      <option value="all">{tr("Toutes les raretés")}</option>
                      {RARITIES.map((r) => (
                        <option key={r} value={r}>
                          {RARITY_NAMES[r]}
                        </option>
                      ))}
                    </select>
                    <select className="select" value={sort} aria-label={tr("Tri")} onChange={(e) => setSort(e.target.value as typeof sort)}>
                      <option value="slot">{tr("Par catégorie")}</option>
                      <option value="asc">{tr("Prix croissant")}</option>
                      <option value="desc">{tr("Prix décroissant")}</option>
                    </select>
                    <label className="row small" style={{ gap: 8, marginLeft: 'auto' }}>
                      <Switch on={hideOwned} onChange={setHideOwned} title={tr("Masquer ce que j’ai")} /> {tr("Masquer ce que j’ai")}
                    </label>
                  </div>
                  {catalog.length ? (
                    <div className="shop-grid">{catalog.map((it) => card(it, featuredPrice(it.id)))}</div>
                  ) : (
                    <div className="muted" style={{ padding: 30, textAlign: 'center' }}>{tr("Aucun objet ne correspond.")}</div>
                  )}
                </section>
              </>
            )}
          </div>
        )}

        {tab === 'challenges' && (
          <div className="col" style={{ gap: 12, minWidth: 0 }}>
            {!shop ? (
              <div className="small muted">{tr("Chargement…")}</div>
            ) : (
              <>
                <section className="card pad col" style={{ gap: 12 }}>
                  <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <h3 style={{ margin: 0 }}>{tr("Aujourd’hui")}</h3>
                    <span className={cx('badge', shop.streak > 0 && 'accent')}>
                      <Flame size={12} /> {shop.streak > 1 ? tr("Série de {0} jours", shop.streak) : shop.streak === 1 ? tr("Série de 1 jour") : tr("Pas de série en cours")}
                    </span>
                  </div>
                  <div className="col" style={{ gap: 6 }}>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <span className="small muted">{tr("Éclats du temps de jeu")}</span>
                      <span className="small">
                        <b>{num(shop.today.play)}</b> / {num(shop.today.cap)}
                      </span>
                    </div>
                    <Progress value={shop.today.play / shop.today.cap} />
                  </div>
                  <div className="small muted">
                    {shop.today.active
                      ? tr("Bonus quotidien obtenu : +{0} éclats. Demain : +{1} si vous jouez au moins 10 minutes.", shop.today.bonus, shop.nextBonus)
                      : tr("Bonus quotidien : +{0} éclats dès 10 minutes de jeu aujourd’hui (encore {1} min).", shop.nextBonus, Math.max(1, Math.ceil((ECONOMY.activeDay - shop.today.seconds) / 60)))}
                  </div>
                </section>

                <section className="card pad">
                  <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                    <h3 style={{ margin: 0 }}>{tr("Défis de la semaine")}</h3>
                    <span className="small muted">
                      <Clock size={13} style={{ verticalAlign: -2 }} /> {tr("renouvelés dans {0}", untilText(shop.weekly.until))}
                    </span>
                  </div>
                  <div className="ach-list">
                    {shop.weekly.items.map((a) => {
                      const [name, desc] = weeklyText(a.kind, a.goal);
                      // moins d'une heure à jouer : en minutes
                      const min = a.goal < 1;
                      const unit = min ? ' min' : weeklyUnit(a.kind);
                      const p = min ? Math.floor(a.progress * 60) : unit === ' h' ? Math.floor(a.progress * 10) / 10 : Math.floor(a.progress);
                      return (
                        <div key={a.id} className={cx('ach', a.done && 'done')}>
                          <div className="ach-icon">{a.done ? <Check size={17} /> : <CalendarDays size={17} />}</div>
                          <div className="col" style={{ gap: 5, minWidth: 0 }}>
                            <div className="row" style={{ gap: 8, justifyContent: 'space-between' }}>
                              <span style={{ fontWeight: 600 }}>
                                {name} <span className={cx('tier', a.tier)}>{TIER_NAMES[a.tier]}</span>
                              </span>
                              <span className="tiny muted">{a.done ? tr("Réussi") : `${p.toLocaleString(LOCALE)}${unit} / ${(min ? a.goal * 60 : a.goal).toLocaleString(LOCALE)}${unit}`}</span>
                            </div>
                            <span className="small muted">{desc}</span>
                            {!a.done && <Progress thin value={a.progress / a.goal} />}
                          </div>
                          <span className={cx('price', a.done && 'muted')}>
                            +{num(a.reward)} <Gem size={13} aria-hidden />
                          </span>
                        </div>
                      );
                    })}
                    <div className={cx('ach', shop.weekly.bonusDone && 'done')}>
                      <div className="ach-icon">{shop.weekly.bonusDone ? <Check size={17} /> : <Sparkles size={17} />}</div>
                      <div className="col" style={{ gap: 2, minWidth: 0 }}>
                        <span style={{ fontWeight: 600 }}>{tr("Semaine parfaite")}</span>
                        <span className="small muted">{shop.weekly.bonusDone ? tr("Les trois défis sont réussis. Rendez-vous lundi !") : tr("Réussir les trois défis avant lundi")}</span>
                      </div>
                      <span className={cx('price', shop.weekly.bonusDone && 'muted')}>
                        +{num(shop.weekly.bonus)} <Gem size={13} aria-hidden />
                      </span>
                    </div>
                  </div>
                </section>

                <section className="card pad col" style={{ gap: 8 }}>
                  <h3 style={{ margin: 0 }}>{tr("Comment gagner des éclats")}</h3>
                  <ul className="earn-rules small">
                    <li>{tr("{0} éclats par minute de jeu, pour les parties lancées depuis Lithavo (au moins 2 minutes), jusqu’à {1} par jour.", ECONOMY.perMinute, ECONOMY.dailyCap)}</li>
                    <li>{tr("Un bonus chaque jour où vous jouez au moins 10 minutes : {0} éclats, +{1} par jour de série, jusqu’à {2}.", ECONOMY.bonusBase, ECONOMY.bonusStep, dailyBonus(99))}</li>
                    <li>{tr("Trois défis chaque semaine, renouvelés le lundi, avec un bonus de {0} éclats pour les trois.", shop.weekly.bonus)}</li>
                    <li>{tr("Les défis permanents, à réussir une seule fois, rapportent des éclats en plus.")}</li>
                    <li>{tr("Aucun achat avec de l’argent réel : tout se gagne en jouant, et les cosmétiques ne donnent aucun avantage.")}</li>
                  </ul>
                </section>

                <section className="card pad">
                  <h3 style={{ margin: '0 0 4px' }}>{tr("Défis permanents")}</h3>
                  <div className="ach-list">
                    {shop.achievements.map((a) => {
                      const [name, desc] = ACHIEVEMENT_TEXT[a.id] || [a.id, ''];
                      const kind = kindOf(a.id);
                      const hours = kind === 'hours' || kind === 'longest';
                      const unit = hours ? ' h' : kind === 'streak' || kind === 'days' ? tr(" j") : '';
                      const p = hours ? Math.floor(a.progress * 10) / 10 : Math.floor(a.progress);
                      return (
                        <div key={a.id} className={cx('ach', a.done && 'done')}>
                          <div className="ach-icon">{a.done ? <Check size={17} /> : <Trophy size={17} />}</div>
                          <div className="col" style={{ gap: 5, minWidth: 0 }}>
                            <div className="row" style={{ gap: 8, justifyContent: 'space-between' }}>
                              <span style={{ fontWeight: 600 }}>{name}</span>
                              <span className="tiny muted">{a.done ? tr("Réussi") : `${p.toLocaleString()}${unit} / ${a.goal}${unit}`}</span>
                            </div>
                            <span className="small muted">{desc}</span>
                            {!a.done && <Progress thin value={a.progress / a.goal} />}
                          </div>
                          <span className={cx('price', a.done && 'muted')}>
                            +{num(a.reward)} <Gem size={13} aria-hidden />
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </section>

                <div className="tiny faint" style={{ textAlign: 'center' }}>
                  {tr("Gagnés au total : {0} (jeu {1}, bonus {2}, défis {3}) · dépensés : {4}", num(shop.earned.total), num(shop.earned.play), num(shop.earned.bonus), num(shop.earned.achievements + shop.earned.weekly), num(shop.spent))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function WearTile({ item, on, onClick }: { item: ShopItem; on: boolean; onClick: () => void }): ReactNode {
  const [hover, setHover] = useState(false);
  return (
    <button className={cx('wear-tile', `r-${item.rarity}`, on && 'active')} aria-pressed={on} onClick={onClick} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <div className="wear-thumb">
        <ItemThumb item={item} width={108} height={84} play={hover} lazy />
      </div>
      <span className="ellipsis">{itemName(item.id)}</span>
      {on && <Check className="wear-check" size={14} aria-hidden />}
    </button>
  );
}
