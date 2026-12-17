import { LOCALE, tr } from './i18n';
export function formatBytes(n: number) {
  if (!n) return tr("0 o");
  if (n < 1024) return tr("{0} o", n);
  const u = [tr("Ko"), tr("Mo"), tr("Go"), tr("To")];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0).replace('.', ',')} ${u[i]}`;
}

export function formatPlayTime(sec: number) {
  if (!sec || sec < 60) return sec ? tr("< 1 min") : tr("Jamais joué");
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h === 0) return tr("{0} min", m);
  if (h < 100) return tr("{0} h {1}", h, m.toString().padStart(2, '0'));
  return tr("{0} h", h);
}

const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });

export function timeAgo(ts?: number | string) {
  if (!ts) return 'jamais';
  const t = typeof ts === 'string' ? Date.parse(ts) : ts;
  const diff = (t - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return tr("à l’instant");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  if (abs < 86400 * 365) return rtf.format(Math.round(diff / (86400 * 30)), 'month');
  return rtf.format(Math.round(diff / (86400 * 365)), 'year');
}

const nf = new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 });
export const compact = (n: number) => nf.format(n || 0);

export function formatDate(ts: number | string) {
  return new Date(ts).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatSpeed(bps?: number) {
  if (!bps) return '';
  return `${formatBytes(bps)}/s`;
}

export const LOADER_LABEL: Record<string, string> = {
  vanilla: tr("Vanilla"),
  fabric: tr("Fabric"),
  quilt: tr("Quilt"),
  forge: tr("Forge"),
  neoforge: 'NeoForge',
};

export function loaderVersionLabel(loader: string, v?: string) {
  if (!v) return '';
  if (loader === 'forge' || (loader === 'neoforge' && v.startsWith('1.20.1-'))) return v.split('-').slice(1).join('-');
  return v;
}

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}
