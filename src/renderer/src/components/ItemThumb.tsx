// Vignette 3D d'un objet de la boutique (cosmétique seul, ou émote jouée par le joueur avec son skin).
// Les textures sont dessinées par le launcher ; elles sont gardées d'une visite à l'autre.
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_COSMETICS, type TextureKey } from '../../../shared/cosmetics';
import type { CosmeticsConfig } from '../../../shared/types';
import { emoteIdOf, type ShopItem } from '../../../shared/shop';
import { emoteById } from '../../../shared/emotes';
import { api } from '../lib/api';
import { useAccount } from '../lib/store';
import { ItemModel } from './CosmeticModel';
import { EmoteFigure } from './SkinViewer';

type Urls = Partial<Record<TextureKey, string>>;
const cache = new Map<string, Promise<Urls>>();
const ready = new Map<string, Urls>();

function texturesOf(item: ShopItem): Promise<Urls> {
  let p = cache.get(item.id);
  if (!p) {
    p = api.cosmetics.preview({ ...DEFAULT_COSMETICS, [item.slot]: item.preset } as CosmeticsConfig).then((u) => (ready.set(item.id, u), u));
    p.catch(() => cache.delete(item.id));
    cache.set(item.id, p);
  }
  return p;
}

/** Orientation des vignettes d'émotes (de profil quand le geste se voit mal de face). */
export const EMOTE_YAW: Record<string, number> = {
  bow: -64, clap: -36, meditate: -50, thanks: -50, sit: -50, chill: -62, sleep: -62, pushups: -66, worm: -66, swim: -66, superfly: -58, run: -58, squat: -58, kick: -62, backflip: -62, frontflip: -62,
  headbang: -56, mining: -52, fishing: -56, sword: -44, archery: -60, spell: -46, landing: -44, zombie: -50, moonwalk: -62, shuffle: -50, point: -40, stomp: -44, laugh: -50, chicken: -50, boxing: -40, surf: -20,
};

export const emoteDefOf = (itemId: string) => {
  const id = emoteIdOf(itemId);
  return id ? emoteById(id) : undefined;
};

interface ThumbProps {
  item: ShopItem;
  width: number;
  height: number;
  play?: boolean;
  /** ne construit le modèle 3D que près de la zone visible (longues grilles) */
  lazy?: boolean;
}

export function ItemThumb({ lazy, ...p }: ThumbProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(!lazy);
  useEffect(() => {
    if (!lazy || !ref.current) return;
    const io = new IntersectionObserver((e) => setNear(e[e.length - 1].isIntersecting), { scrollMargin: '400px 0px' } as IntersectionObserverInit);
    io.observe(ref.current);
    return () => io.disconnect();
  }, [lazy]);
  return lazy ? (
    <div ref={ref} style={{ position: 'absolute', inset: 0 }}>
      {near && <Thumb {...p} />}
    </div>
  ) : (
    <Thumb {...p} />
  );
}

function Thumb({ item, width, height, play }: Omit<ThumbProps, 'lazy'>) {
  const account = useAccount();
  const emote = emoteDefOf(item.id);
  const [urls, setUrls] = useState<Urls | undefined>(() => ready.get(item.id));
  useEffect(() => {
    if (emote || !item.preset) return;
    let alive = true;
    texturesOf(item).then((u) => alive && setUrls(u), () => {});
    return () => {
      alive = false;
    };
  }, [item, emote]);
  if (emote) return <EmoteFigure skin={account?.skinUrl} slim={account?.skinVariant === 'slim'} def={emote} play={!!play} width={width} height={height} yaw={EMOTE_YAW[emote.id]} />;
  return urls ? <ItemModel item={item} urls={urls} width={width} height={height} /> : null;
}
