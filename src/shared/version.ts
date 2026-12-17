// Numéros de version de Lithavo : « 1.0.0 » pour une version publique, « 1.0.0-beta.N » pour la bêta 1.0 (N : révision,
// pour que les mises à jour de la bêta se suivent). Affichés « 1.0 » et « bêta 1.0 ».

type Tr = (fr: string, ...args: unknown[]) => string;

const RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

export function isBeta(v: string): boolean {
  return /-beta\.\d+$/.test(v);
}

/** « 1.0 », « 1.0.2 », « bêta 1.0 », « bêta 1.0 (révision 3) » */
export function versionLabel(v: string | undefined, tr: Tr): string {
  const m = RE.exec(v ?? '');
  if (!m) return v ?? '';
  const base = m[3] === '0' ? `${m[1]}.${m[2]}` : `${m[1]}.${m[2]}.${m[3]}`;
  const beta = /^beta\.(\d+)$/.exec(m[4] ?? '');
  if (!beta) return base;
  return Number(beta[1]) > 1 ? tr("bêta {0} (révision {1})", base, beta[1]) : tr("bêta {0}", base);
}

/** Nom du fichier de l'installateur : lithavomc-1.0.exe, lithavomc-beta1.0.exe */
export function installerName(v: string): string {
  const m = RE.exec(v);
  if (!m) throw new Error(`version invalide : ${v}`);
  const base = m[3] === '0' ? `${m[1]}.${m[2]}` : `${m[1]}.${m[2]}.${m[3]}`;
  return isBeta(v) ? `lithavomc-beta${base}.exe` : `lithavomc-${base}.exe`;
}

/** Ordre des versions (règles semver : 1.0.0-beta.2 < 1.0.0-beta.10 < 1.0.0 < 1.0.1). Négatif : a plus ancienne. */
export function compareVersions(a: string, b: string): number {
  const pa = RE.exec(a);
  const pb = RE.exec(b);
  if (!pa || !pb) return a.localeCompare(b);
  for (let i = 1; i <= 3; i++) if (+pa[i] !== +pb[i]) return +pa[i] - +pb[i];
  if (!pa[4] || !pb[4]) return pa[4] ? -1 : pb[4] ? 1 : 0;
  const x = pa[4].split('.');
  const y = pb[4].split('.');
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1;
    if (y[i] === undefined) return 1;
    const nx = /^\d+$/.test(x[i]);
    const ny = /^\d+$/.test(y[i]);
    if (nx && ny && +x[i] !== +y[i]) return +x[i] - +y[i];
    if (nx !== ny) return nx ? -1 : 1;
    if (!nx && x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return 0;
}
