import { useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import {
  Anvil, Axe, Box, Castle, Compass, Crown, Flame, Gem, Ghost, Heart, Leaf, Moon, Mountain, Pickaxe, Rocket, Shield, Skull, Snowflake, Sprout, Star, Sword, TreePine, Trophy, Zap,
} from 'lucide-react';
import type { InstanceView } from '../../../shared/types';
import { api } from '../lib/api';

import { tr } from '../lib/i18n';
// ------------------------------------------------------------ Icônes d'instance

export const PRESET_ICONS: Record<string, { icon: typeof Box; from: string; to: string }> = {
  grass: { icon: Sprout, from: '#3fa45b', to: '#1f6e3a' },
  pickaxe: { icon: Pickaxe, from: '#6b7c93', to: '#384457' },
  sword: { icon: Sword, from: '#4aa8ff', to: '#2a5bd7' },
  gem: { icon: Gem, from: '#32d1c6', to: '#147a8f' },
  flame: { icon: Flame, from: '#ff8a3d', to: '#c4321c' },
  castle: { icon: Castle, from: '#9b8cff', to: '#5a3fd6' },
  rocket: { icon: Rocket, from: '#ff6ad5', to: '#8b3fd6' },
  zap: { icon: Zap, from: '#ffd54a', to: '#e08a00' },
  mountain: { icon: Mountain, from: '#8aa1b8', to: '#47607a' },
  tree: { icon: TreePine, from: '#2fbf71', to: '#0f5f3c' },
  skull: { icon: Skull, from: '#6d6f7a', to: '#2b2d35' },
  star: { icon: Star, from: '#ffb347', to: '#ff6a3d' },
  moon: { icon: Moon, from: '#5b6cff', to: '#1e246b' },
  compass: { icon: Compass, from: '#e0a96d', to: '#8a5a2b' },
  heart: { icon: Heart, from: '#ff5f7e', to: '#b3204a' },
  crown: { icon: Crown, from: '#f6d365', to: '#c58b16' },
  shield: { icon: Shield, from: '#5ec1ff', to: '#1d6fa5' },
  anvil: { icon: Anvil, from: '#7d8597', to: '#3a404d' },
  axe: { icon: Axe, from: '#c98b5a', to: '#7a4522' },
  leaf: { icon: Leaf, from: '#a6e36b', to: '#4c8a1e' },
  snow: { icon: Snowflake, from: '#a8e6ff', to: '#3e8fc6' },
  ghost: { icon: Ghost, from: '#b8b5ff', to: '#6a5fd0' },
  trophy: { icon: Trophy, from: '#ffd166', to: '#ef8a17' },
  box: { icon: Box, from: '#8f7cff', to: '#4b3cc4' },
};
export const PRESET_KEYS = Object.keys(PRESET_ICONS);

const LOADER_DEFAULT: Record<string, string> = { vanilla: 'grass', fabric: 'box', quilt: 'ghost', forge: 'anvil', neoforge: 'flame' };

export function InstanceIcon({ inst, size = 44, preset }: { inst?: Pick<InstanceView, 'icon' | 'iconUrl' | 'loader' | 'id'>; size?: number; preset?: string }) {
  const [broken, setBroken] = useState(false);
  const key = preset || (inst?.icon?.startsWith('preset:') ? inst.icon.slice(7) : undefined) || LOADER_DEFAULT[inst?.loader || 'vanilla'] || 'grass';
  const style = { width: size, height: size, borderRadius: size * 0.24 };
  if (!preset && inst?.iconUrl && !broken) {
    return (
      <div className="inst-icon" style={{ ...style, background: 'var(--surface-3)' }}>
        <img src={inst.iconUrl} alt="" onError={() => setBroken(true)} draggable={false} />
      </div>
    );
  }
  const p = PRESET_ICONS[key] || PRESET_ICONS.grass;
  const I = p.icon;
  return (
    <div className="inst-icon" style={{ ...style, background: `linear-gradient(140deg, ${p.from}, ${p.to})` }}>
      <I size={size * 0.48} strokeWidth={2} />
    </div>
  );
}

export function RemoteIcon({ url, size = 48, fallback }: { url?: string; size?: number; fallback?: React.ReactNode }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, borderRadius: size * 0.22 };
  if (!url || broken)
    return (
      <div className="inst-icon" style={{ ...style, background: 'var(--surface-3)', color: 'var(--text-3)' }}>
        {fallback || <Box size={size * 0.45} />}
      </div>
    );
  return (
    <div className="inst-icon" style={{ ...style, background: 'var(--surface-2)' }}>
      <img src={url} alt="" loading="lazy" onError={() => setBroken(true)} draggable={false} />
    </div>
  );
}

// ------------------------------------------------------------ Skins

// Skins par défaut (textures officielles hébergées par Mojang).
export const STEVE = 'https://textures.minecraft.net/texture/31f477eb1a7beee631c2ca64d06f8f68fa93a3386d04452ab27f43acdf1b60cb';

const skinCache = new Map<string, Promise<HTMLImageElement>>();
function loadImage(url: string) {
  let p = skinCache.get(url);
  if (!p) {
    // textures officielles : copie locale gardée par le launcher (aperçu hors connexion, skins 64×32 convertis)
    const src = /^https?:\/\/textures\.minecraft\.net\/texture\//.test(url) ? api.skins.texture(url, 'skin').catch(() => url) : Promise.resolve(url);
    p = src.then(
      (u) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = u;
        }),
    );
    skinCache.set(url, p);
    p.catch(() => skinCache.delete(url));
  }
  return p;
}

function initials(name: string) {
  return name.slice(0, 2).toUpperCase();
}

/** Tête du joueur (face + calque du chapeau), dessinée depuis la texture du skin. */
export function SkinHead({ url, name, size = 36 }: { url?: string; name: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    loadImage(url || STEVE)
      .then((img) => {
        if (!alive || !ref.current) return;
        const c = ref.current.getContext('2d')!;
        c.imageSmoothingEnabled = false;
        c.clearRect(0, 0, 64, 64);
        c.drawImage(img, 8, 8, 8, 8, 4, 4, 56, 56);
        c.drawImage(img, 40, 8, 8, 8, 0, 0, 64, 64);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [url]);
  if (failed)
    return (
      <div className="inst-icon" style={{ width: size, height: size, borderRadius: size * 0.24, background: 'linear-gradient(140deg, var(--accent), var(--accent-2))', fontWeight: 700, fontSize: size * 0.38 }}>
        {initials(name)}
      </div>
    );
  return <canvas ref={ref} width={64} height={64} style={{ width: size, height: size, borderRadius: size * 0.2, imageRendering: 'pixelated', background: 'var(--surface-3)' }} />;
}

/** Rendu 2D de face du skin complet (format 64×64 et ancien format 64×32). */
export function SkinBody({ url, slim, scale = 9 }: { url?: string; slim?: boolean; scale?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    loadImage(url || STEVE)
      .then((img) => {
        if (!alive || !ref.current) return;
        const c = ref.current.getContext('2d')!;
        c.imageSmoothingEnabled = false;
        c.clearRect(0, 0, 16 * scale, 32 * scale);
        const legacy = img.height === 32;
        const aw = slim ? 3 : 4;
        const d = (sx: number, sy: number, w: number, h: number, dx: number, dy: number, flip = false) => {
          c.save();
          if (flip) {
            c.translate((dx + w) * scale, dy * scale);
            c.scale(-1, 1);
            c.drawImage(img, sx, sy, w, h, 0, 0, w * scale, h * scale);
          } else c.drawImage(img, sx, sy, w, h, dx * scale, dy * scale, w * scale, h * scale);
          c.restore();
        };
        // Base
        d(8, 8, 8, 8, 4, 0); // tête
        d(20, 20, 8, 12, 4, 8); // torse
        d(44, 20, aw, 12, 4 - aw, 8); // bras droit
        if (legacy) d(44, 20, aw, 12, 12, 8, true);
        else d(36, 52, aw, 12, 12, 8); // bras gauche
        d(4, 20, 4, 12, 4, 20); // jambe droite
        if (legacy) d(4, 20, 4, 12, 8, 20, true);
        else d(20, 52, 4, 12, 8, 20); // jambe gauche
        // Calques extérieurs
        d(40, 8, 8, 8, 4, 0);
        if (!legacy) {
          d(20, 36, 8, 12, 4, 8);
          d(44, 36, aw, 12, 4 - aw, 8);
          d(52, 52, aw, 12, 12, 8);
          d(4, 36, 4, 12, 4, 20);
          d(4, 52, 4, 12, 8, 20);
        }
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [url, slim, scale]);
  if (failed) return <div className="muted small">{tr("Aperçu du skin indisponible hors-ligne")}</div>;
  return <canvas ref={ref} width={16 * scale} height={32 * scale} style={{ imageRendering: 'pixelated', filter: 'drop-shadow(0 18px 24px rgba(0,0,0,.35))' }} />;
}

// ------------------------------------------------------------ Markdown / HTML assaini

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noreferrer');
  }
  if (node.tagName === 'IMG') node.setAttribute('loading', 'lazy');
});

export function RichText({ source, format = 'markdown' }: { source: string; format?: 'markdown' | 'html' }) {
  const html = useMemo(() => {
    const raw = format === 'markdown' ? (marked.parse(source || '', { async: false, gfm: true, breaks: false }) as string) : source || '';
    return DOMPurify.sanitize(raw, { FORBID_TAGS: ['style', 'iframe', 'form', 'input', 'script'], FORBID_ATTR: ['style', 'onerror', 'onclick'] });
  }, [source, format]);
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}
