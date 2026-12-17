// Comparaison de versions et d'intervalles de dépendances :
// - prédicats Fabric / Quilt (« >=0.15 », « ~1.21.1 », « 1.21.x », « * », listes = OU, espaces = ET) ;
// - intervalles Maven de Forge / NeoForge (« [1.20.1,1.21) », « (,2.0] », « [47,) »).
// Règle de prudence : une version ou un intervalle illisible est considéré comme compatible
// (mieux vaut ne rien signaler qu'afficher un faux problème).

interface Parsed {
  core: (number | string)[];
  pre: (number | string)[];
}

function parse(v: string): Parsed | null {
  let s = v.trim().replace(/^v(?=\d)/i, '');
  s = s.split('+')[0]; // métadonnées de build ignorées
  if (!s || !/^\d/.test(s)) return null;
  const dash = s.indexOf('-');
  const corePart = dash >= 0 ? s.slice(0, dash) : s;
  const prePart = dash >= 0 ? s.slice(dash + 1) : '';
  const seg = (x: string) => (/^\d+$/.test(x) ? Number(x) : x.toLowerCase());
  const core = corePart.split('.').filter((x) => x !== '').map(seg);
  if (!core.length || typeof core[0] !== 'number') return null;
  return { core, pre: prePart ? prePart.split(/[.-]/).map(seg) : [] };
}

function cmpSeg(a: number | string | undefined, b: number | string | undefined) {
  if (a === b) return 0;
  if (a === undefined) return typeof b === 'number' && b === 0 ? 0 : -1;
  if (b === undefined) return typeof a === 'number' && a === 0 ? 0 : 1;
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : 1;
  if (typeof a === 'number') return 1; // 1.2.3 > 1.2.beta
  if (typeof b === 'number') return -1;
  return a < b ? -1 : 1;
}

/** < 0 si a < b ; null si l'une des versions est illisible. */
export function compareVersions(a: string, b: string): number | null {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.core.length, y.core.length); i++) {
    const c = cmpSeg(x.core[i], y.core[i]);
    if (c) return c;
  }
  if (!x.pre.length && !y.pre.length) return 0;
  if (!x.pre.length) return 1; // version finale > pré-version
  if (!y.pre.length) return -1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const c = cmpSeg(x.pre[i], y.pre[i]);
    if (c) return c;
  }
  return 0;
}

// ------------------------------------------------------------------ Fabric / Quilt

function bump(v: string, index: number): string | null {
  const p = parse(v);
  if (!p) return null;
  const nums = p.core.map((x) => (typeof x === 'number' ? x : 0));
  while (nums.length <= index) nums.push(0);
  nums[index]++;
  return nums.slice(0, index + 1).join('.');
}

/** Un seul prédicat (sans espace). true / false, ou null si illisible. */
function predicate(version: string, pred: string): boolean | null {
  const p = pred.trim();
  if (!p || p === '*') return true;
  const m = /^(>=|<=|>|<|=|~|\^)?\s*(.+)$/.exec(p);
  if (!m) return null;
  const op = m[1] || '';
  let target = m[2];
  // x-ranges : 1.21.x, 1.21.*, 1.x
  if (/(^|\.)[xX*](\.|$)/.test(target)) {
    if (op && op !== '=') return null;
    const prefix = target.split('.').filter((s) => !/^[xX*]$/.test(s));
    const pv = parse(version);
    if (!pv) return null;
    return prefix.every((s, i) => String(pv.core[i] ?? '') === s.toLowerCase() || (typeof pv.core[i] === 'number' && Number(s) === pv.core[i]));
  }
  target = target.trim();
  const c = compareVersions(version, target);
  if (c === null) return null;
  switch (op) {
    case '>=': return c >= 0;
    case '<=': return c <= 0;
    case '>': return c > 0;
    case '<': return c < 0;
    case '':
    case '=': return c === 0;
    case '~': {
      const t = parse(target);
      const upper = bump(target, t && t.core.length >= 2 ? 1 : 0);
      const u = upper ? compareVersions(version, upper) : null;
      return u === null ? null : c >= 0 && u < 0;
    }
    case '^': {
      // Fabric : même version majeure (plus tolérant que npm pour les versions 0.x)
      const upper = bump(target, 0);
      const u = upper ? compareVersions(version, upper) : null;
      return u === null ? null : c >= 0 && u < 0;
    }
  }
  return null;
}

/** Fabric : chaîne ou liste de chaînes (OU) ; dans une chaîne, prédicats séparés par des espaces (ET). */
export function satisfiesFabric(version: string, spec: string | string[]): boolean {
  const alts = Array.isArray(spec) ? spec : [spec];
  if (!alts.length) return true;
  let anyUnknown = false;
  for (const alt of alts) {
    if (typeof alt !== 'string') return true;
    const parts = alt.trim().split(/\s+/).filter(Boolean);
    let ok: boolean | null = true;
    for (const part of parts) {
      const r = predicate(version, part);
      if (r === null) {
        ok = null;
        break;
      }
      if (!r) {
        ok = false;
        break;
      }
    }
    if (ok === true) return true;
    if (ok === null) anyUnknown = true;
  }
  return anyUnknown;
}

// ------------------------------------------------------------------ Maven (Forge / NeoForge)

/** « [1.20.1,1.21) » ; plusieurs intervalles séparés par des virgules = OU ; version seule = recommandée (tout accepté). */
export function satisfiesMaven(version: string, spec: string): boolean {
  const s = (spec || '').replace(/\s+/g, '');
  if (!s || s === '*' || !/[[(]/.test(s)) return true;
  const ranges = s.match(/[[(][^\])]*[\])]/g);
  if (!ranges) return true;
  let anyUnknown = false;
  for (const r of ranges) {
    const lowInc = r[0] === '[';
    const highInc = r[r.length - 1] === ']';
    const inner = r.slice(1, -1);
    const [lo, hi] = inner.includes(',') ? inner.split(',') : [inner, inner];
    let ok = true;
    if (lo) {
      const c = compareVersions(version, lo);
      if (c === null) {
        anyUnknown = true;
        continue;
      }
      if (lowInc ? c < 0 : c <= 0) ok = false;
    }
    if (ok && hi) {
      const c = compareVersions(version, hi);
      if (c === null) {
        anyUnknown = true;
        continue;
      }
      if (highInc ? c > 0 : c >= 0) ok = false;
    }
    if (ok) return true;
  }
  return anyUnknown;
}

/** Version de Minecraft « release » comparable (1.21.1, 26.1…) ; les snapshots ne sont pas vérifiés. */
export const isReleaseVersion = (v: string) => /^\d+(\.\d+){1,3}$/.test(v);
