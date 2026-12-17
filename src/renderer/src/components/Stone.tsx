// Fonds « face de pierre » de l'interface : le dessin de shared/facets.ts, aux couleurs de l'accent choisi.
import { useMemo } from 'react';
import { facetUrl, type FacetOptions } from '../../../shared/facets';
import { useStore } from '../lib/store';
import type { InstanceView } from '../../../shared/types';
import { cx } from '../lib/format';
import { PRESET_ICONS } from './visuals';

/** Teintes voisines de l'accent (mêmes décalages que --accent-2 et --accent-3 dans app.css, en TSL). */
export function flashColors(accent: string): [string, string, string] {
  const n = parseInt(/^#([0-9a-f]{6})$/i.exec(accent)?.[1] || '2fd9c7', 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const make = (dh: number, ds: number, dl: number) => {
    const H = (h * 60 + dh + 360) % 360;
    const S = Math.min(1, s * ds);
    const L = Math.max(0.3, Math.min(0.78, l + dl));
    const a = S * Math.min(L, 1 - L);
    const f = (k: number) => {
      const t = (k + H / 30) % 12;
      return Math.round(255 * (L - a * Math.max(-1, Math.min(t - 3, 9 - t, 1))));
    };
    return '#' + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('');
  };
  return [make(0, 1, 0), make(38, 1.2, 0.08), make(78, 1.15, 0.12)];
}

export function useDark() {
  const theme = useStore((s) => s.settings?.theme);
  return theme === 'light' ? false : theme === 'system' ? window.matchMedia('(prefers-color-scheme: dark)').matches : true;
}

export function Stone({ className, ...o }: Partial<FacetOptions> & { className?: string }) {
  const accent = useStore((s) => s.settings?.accent) || '#2fd9c7';
  const dark = useDark();
  const key = JSON.stringify(o);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const url = useMemo(() => facetUrl({ width: 1240, height: 340, colors: flashColors(accent), light: !dark, ...o }), [accent, dark, key]);
  return <div className={cx('stone', className)} style={{ backgroundImage: `url("${url}")` }} aria-hidden />;
}

const LOADER_TINT: Record<string, string> = { vanilla: '#4fc07a', fabric: '#d9b48c', quilt: '#b98af6', forge: '#8ea0d4', neoforge: '#f0883e' };

/** Couverture d'une instance : même pierre, dessin et reflet propres à chacune (stables d'une visite à l'autre). */
export function InstanceCover({ inst, width = 320, height = 96, cell = 44 }: { inst: Pick<InstanceView, 'id' | 'icon' | 'iconUrl' | 'loader'>; width?: number; height?: number; cell?: number }) {
  let seed = 7;
  for (const ch of inst.id) seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) >>> 0;
  const p = !inst.iconUrl && inst.icon?.startsWith('preset:') ? PRESET_ICONS[inst.icon.slice(7)] : undefined;
  const tint = p?.from || LOADER_TINT[inst.loader] || '#2fd9c7';
  const colors = useMemo(() => [...flashColors(tint)], [tint]);
  return <Stone width={width} height={height} cell={cell} seed={seed} colors={colors} vein={0.7} spread={0.42} gold={0} />;
}
