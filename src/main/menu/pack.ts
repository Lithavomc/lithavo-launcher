// Écran titre personnalisé, pour toutes les versions depuis la 1.7.2 et tous les loaders.
// Lithavo génère un pack de ressources « Lithavo Menu » dans le dossier de l'instance (panorama, boutons,
// messages d'accueil) et l'active dans options.txt, juste au-dessus de « vanilla » : les packs de
// l'utilisateur et les ressources des mods gardent la priorité. Le logo n'est remplacé (logo Lithavo) que si
// l'option est activée.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { MenuTheme } from '../../shared/types';
import { ZipReader } from '../content/zipread';
import { versionJarPath } from '../core/versions';
import { P, ensureDir, errMsg, exists, readJson, sha1 } from '../util';
import { renderPanorama, renderPreviewStrip, type PanoramaOptions, type PanoramaTheme } from './panorama';
import { createImage, decodePNG, encodePNG, type Image } from './png';
import { renderLogo } from './logo';
import { LEGACY_PACK } from '../legacy';
import { LOGO_FACETS, LOGO_GLINT, logoProjection, type Pt } from '../../shared/logo';

import { tr, uiLang } from '../i18n';
export const PACK_NAME = 'Lithavo Menu';
/** À incrémenter quand le rendu change : force la régénération des packs existants. */
const GEN_VERSION = 12;
const MARKER = '.lithavo-generated.json';
const PANORAMA_SIZE = 1024;

// ------------------------------------------------------------------ génération du panorama

function workerFile() {
  return path.join(__dirname, 'menu-worker.js');
}

/** Calcule dans un thread séparé (repli dans le thread courant si le script du worker est absent). */
function compute(kind: 'faces' | 'preview', opts: PanoramaOptions): Promise<Buffer[]> {
  if (!fs.existsSync(workerFile())) {
    return Promise.resolve(kind === 'faces' ? renderPanorama(opts) : [renderPreviewStrip(opts)]);
  }
  return new Promise<Buffer[]>((resolve, reject) => {
    // Le code est passé en texte (eval) : fonctionne aussi depuis l'archive app.asar.
    const w = new Worker(fs.readFileSync(workerFile(), 'utf8'), { eval: true, workerData: { kind, opts } });
    w.once('message', (m: { ok: boolean; data?: Uint8Array[]; error?: string }) => {
      if (m.ok && m.data) resolve(m.data.map((u) => Buffer.from(u.buffer, u.byteOffset, u.byteLength)));
      else reject(new Error(m.error || tr("Échec de la génération du panorama")));
      w.terminate().catch(() => {});
    });
    w.once('error', reject);
    w.once('exit', (code) => code !== 0 && reject(new Error(tr("Génération interrompue (code {0})", code))));
  }).catch((e) => {
    // worker indisponible : même calcul dans le thread courant (plus lent, mais le panorama est généré)
    console.warn('[menu] worker du panorama indisponible, calcul sur place :', (e as Error).message);
    return kind === 'faces' ? renderPanorama(opts) : [renderPreviewStrip(opts)];
  });
}

const inflight = new Map<string, Promise<string>>();

function themeKey(theme: PanoramaTheme, accent: string, size: number) {
  return sha1(`${GEN_VERSION}|${theme}|${accent.toLowerCase()}|${size}`).slice(0, 12);
}

/** Renvoie le dossier contenant panorama_0..5.png pour ce thème (généré et mis en cache au besoin). */
export function ensurePanorama(theme: PanoramaTheme, accent: string): Promise<string> {
  const key = themeKey(theme, accent, PANORAMA_SIZE);
  const dir = path.join(P.cache, 'menu', key);
  const pending = inflight.get(dir);
  if (pending) return pending;
  const job = (async () => {
    const files = [0, 1, 2, 3, 4, 5].map((i) => path.join(dir, `panorama_${i}.png`));
    if ((await Promise.all(files.map(exists))).every(Boolean)) return dir;
    const faces = await compute('faces', { theme, accent, size: PANORAMA_SIZE });
    const tmp = `${dir}.tmp-${process.pid}`;
    await fsp.rm(tmp, { recursive: true, force: true });
    await ensureDir(tmp);
    await Promise.all(faces.map((b, i) => fsp.writeFile(path.join(tmp, `panorama_${i}.png`), b)));
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.rename(tmp, dir);
    return dir;
  })().finally(() => inflight.delete(dir));
  inflight.set(dir, job);
  return job;
}

/** Aperçu à 360° (bande horizontale) pour la page Paramètres. */
export function ensurePreview(theme: PanoramaTheme, accent: string, size = 160): Promise<string> {
  const key = themeKey(theme, accent, size);
  const file = path.join(P.cache, 'menu', `preview-${key}.png`);
  const pending = inflight.get(file);
  if (pending) return pending;
  const job = (async () => {
    if (await exists(file)) return file;
    const [png] = await compute('preview', { theme, accent, size });
    await ensureDir(path.dirname(file));
    await fsp.writeFile(file, png);
    return file;
  })().finally(() => inflight.delete(file));
  inflight.set(file, job);
  return job;
}

// ------------------------------------------------------------------ boutons

type RGB = [number, number, number];
type RGBA = [number, number, number, number];

function hexToRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0x2fd9c7;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const mixc = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export type ButtonState = 'normal' | 'hover' | 'disabled';

/**
 * Dessine un bouton plat et translucide (coins arrondis au pixel près) dans une image.
 * `s` : facteur d'échelle des textures HD (1 pour les textures vanilla).
 */
export function drawButton(img: Image, ox: number, oy: number, w: number, h: number, state: ButtonState, accentHex: string, s = 1) {
  const accent = hexToRgb(accentHex);
  const black: RGB = [0, 0, 0];
  const white: RGB = [255, 255, 255];
  let top: RGBA, bottom: RGBA, border: RGBA;
  if (state === 'hover') {
    top = [...mixc(accent, black, 0.3), 235];
    bottom = [...mixc(accent, black, 0.5), 240];
    border = [...mixc(accent, white, 0.45), 255];
  } else if (state === 'disabled') {
    top = [22, 22, 30, 140];
    bottom = [16, 16, 22, 150];
    border = [255, 255, 255, 34];
  } else {
    top = [...mixc([30, 28, 44], accent, 0.1), 200];
    bottom = [...mixc([16, 15, 25], accent, 0.06), 212];
    border = [...mixc(accent, [150, 150, 165], 0.45), 200];
  }
  const put = (lx: number, ly: number, c: RGBA) => {
    for (let dy = 0; dy < s; dy++) {
      for (let dx = 0; dx < s; dx++) {
        const x = ox + lx * s + dx;
        const y = oy + ly * s + dy;
        if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
        const o = (y * img.width + x) * 4;
        img.data[o] = Math.round(c[0]);
        img.data[o + 1] = Math.round(c[1]);
        img.data[o + 2] = Math.round(c[2]);
        img.data[o + 3] = Math.round(c[3]);
      }
    }
  };
  for (let ly = 0; ly < h; ly++) {
    for (let lx = 0; lx < w; lx++) {
      const edgeX = lx === 0 || lx === w - 1;
      const edgeY = ly === 0 || ly === h - 1;
      if (edgeX && edgeY) {
        put(lx, ly, [0, 0, 0, 0]); // coin extérieur transparent
        continue;
      }
      const innerCorner = (lx === 1 || lx === w - 2) && (ly === 1 || ly === h - 2);
      if (edgeX || edgeY || innerCorner) {
        put(lx, ly, border);
        continue;
      }
      const t = (ly - 1) / Math.max(1, h - 3);
      const c: RGBA = [top[0] + (bottom[0] - top[0]) * t, top[1] + (bottom[1] - top[1]) * t, top[2] + (bottom[2] - top[2]) * t, top[3] + (bottom[3] - top[3]) * t];
      if (ly === 1 && state !== 'disabled') {
        // Reflet discret sur la première ligne intérieure
        c[0] += (255 - c[0]) * 0.12;
        c[1] += (255 - c[1]) * 0.12;
        c[2] += (255 - c[2]) * 0.12;
      }
      put(lx, ly, c);
    }
  }
}

function buttonImage(state: ButtonState, accent: string) {
  const img = createImage(200, 20);
  drawButton(img, 0, 0, 200, 20, state, accent);
  return encodePNG(img, 9);
}

const NINE_SLICE = JSON.stringify({ gui: { scaling: { type: 'nine_slice', width: 200, height: 20, border: 3 } } });

/** Icône du pack (64×64) : le logo de Lithavo sur une tuile de pierre sombre. */
function packIcon() {
  const S = 64;
  const SS = 4; // sur-échantillonnage (bords lisses)
  const img = createImage(S, S);
  const { project } = logoProjection({ x: 13, y: 10, w: 38, h: 44 });
  const inside = (pts: Pt[], x: number, y: number) => {
    let hit = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  };
  // coins taillés, comme l'icône de l'application
  const cut = 9;
  const tile: Pt[] = [[cut, 1], [S - cut, 1], [S - 1, cut], [S - 1, S - cut], [S - cut, S - 1], [cut, S - 1], [1, S - cut], [1, cut]];
  const facets = LOGO_FACETS.map((f) => {
    const a = project(f.from);
    const b = project(f.to);
    const len = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    const [c0, c1] = f.colors.map(hexToRgb);
    return { pts: f.pts.map(project), at: (x: number, y: number) => mixc(c0, c1, Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / len))) };
  });
  const glint = { pts: LOGO_GLINT.pts.map(project), at: () => hexToRgb(LOGO_GLINT.color) };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const acc: RGB = [0, 0, 0];
      let n = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const px = x + (sx + 0.5) / SS;
          const py = y + (sy + 0.5) / SS;
          if (!inside(tile, px, py)) continue;
          let col: RGB = mixc([27, 38, 56], [8, 10, 17], (px + py) / (2 * S));
          col = mixc(col, [47, 214, 198], 0.28 * Math.max(0, 1 - Math.hypot(px - 16, py - 12) / 38));
          col = mixc(col, [109, 77, 255], 0.34 * Math.max(0, 1 - Math.hypot(px - 56, py - 58) / 38));
          for (const f of [...facets, glint]) if (inside(f.pts, px, py)) col = f.at(px, py);
          acc[0] += col[0];
          acc[1] += col[1];
          acc[2] += col[2];
          n++;
        }
      if (!n) continue;
      const o = (y * S + x) * 4;
      for (let i = 0; i < 3; i++) img.data[o + i] = Math.round(acc[i] / n);
      img.data[o + 3] = Math.round((255 * n) / (SS * SS));
    }
  }
  return encodePNG(img, 9);
}

// ------------------------------------------------------------------ messages d'accueil

const SPLASHES = () => [
  tr("Propulsé par Lithavo !"),
  tr("Strate après strate !"),
  tr("Une couche de plus !"),
  tr("Bienvenue, aventurier !"),
  tr("Construis, explore, recommence !"),
  tr("Une pioche, un rêve !"),
  tr("Bonne partie !"),
  tr("N'oublie pas ton lit !"),
  tr("Aurores boréales incluses !"),
  tr("Tu as pensé à sauvegarder ?"),
  tr("Lancé en un clic !"),
  tr("Mods à volonté !"),
  tr("Le Nether t'attend !"),
  tr("Attention aux chutes !"),
  tr("Plus de blocs, moins de soucis !"),
  tr("Optimisé, sans promesses folles !"),
  tr("Tout en français !"),
  tr("Instance par instance !"),
  tr("Garde un seau d'eau sur toi !"),
  tr("Ne creuse jamais tout droit !"),
  tr("Le monde est carré, et alors ?"),
  tr("Exploration en cours..."),
  tr("Fabric, Forge, NeoForge, Quilt !"),
  tr("Panorama fait maison !"),
  tr("Allez, encore une nuit !"),
  tr("Les moutons sont de sortie !"),
  tr("Vive les crafts !"),
  tr("À la mine !"),
  tr("Ici, tout s'empile !"),
  tr("Les villageois négocient dur !"),
  tr("Bonne chance contre le Wither !"),
  tr("Un launcher, mille mondes !"),
  tr("Creepers, tenez-vous bien !"),
  tr("Fait avec soin !"),
  tr("Couches géologiques comprises !"),
  tr("Le diamant se mérite !"),
  tr("Torches en stock ?"),
  tr("Entre deux strates !"),
];

// ------------------------------------------------------------------ analyse de la version

interface JarInfo {
  /** Format du pack de ressources ; null si la version ne gère pas les packs multiples (< 1.7.2) */
  format: { major: number; minor?: number } | null;
  dataVersion?: number;
  buttons: 'sprites' | 'atlas' | 'none';
  widgets?: Buffer;
  /** format du logo : 256×64 (1.20+) ou 256×256 en deux moitiés (avant) */
  logo?: 'modern' | 'legacy';
}

const jarCache = new Map<string, JarInfo>();

function fallbackFormat(id: string): number | null {
  const m = /^1\.(\d+)(?:\.(\d+))?/.exec(id);
  if (!m) return null;
  const minor = Number(m[1]);
  const patch = Number(m[2] || 0);
  if (minor < 7 || (minor === 7 && patch < 2)) return null;
  if (minor <= 8) return 1;
  if (minor <= 10) return 2;
  if (minor <= 12) return 3;
  if (minor <= 14) return 4;
  return null;
}

async function inspectJar(vanillaId: string): Promise<JarInfo> {
  const cached = jarCache.get(vanillaId);
  if (cached) return cached;
  const z = await ZipReader.open(versionJarPath(vanillaId));
  try {
    const info: JarInfo = { format: null, buttons: 'none' };
    const vj = await z.read('version.json');
    if (vj) {
      const v = JSON.parse(vj.toString('utf8'));
      const pv = v.pack_version;
      if (typeof pv === 'number') info.format = { major: pv };
      else if (pv && typeof pv.resource === 'number') info.format = { major: pv.resource };
      else if (pv && typeof pv.resource_major === 'number') info.format = { major: pv.resource_major, minor: pv.resource_minor || 0 };
      if (typeof v.world_version === 'number') info.dataVersion = v.world_version;
    }
    if (!info.format) {
      const f = fallbackFormat(vanillaId);
      if (f) info.format = { major: f };
    }
    if (z.has('assets/minecraft/textures/gui/sprites/widget/button.png')) info.buttons = 'sprites';
    else if (z.has('assets/minecraft/textures/gui/widgets.png')) {
      info.buttons = 'atlas';
      info.widgets = (await z.read('assets/minecraft/textures/gui/widgets.png')) || undefined;
    }
    const logo = await z.read('assets/minecraft/textures/gui/title/minecraft.png');
    if (logo && logo.length > 24) {
      const w = logo.readUInt32BE(16);
      const h = logo.readUInt32BE(20);
      if (w === h * 4) info.logo = 'modern';
      else if (w === h) info.logo = 'legacy';
    }
    jarCache.set(vanillaId, info);
    return info;
  } finally {
    await z.close();
  }
}

// ------------------------------------------------------------------ options.txt

/**
 * Active ou retire le pack dans options.txt sans toucher aux autres réglages.
 * Renvoie false si la ligne resourcePacks est illisible (le fichier n'est alors pas modifié).
 */
async function setPackInOptions(gameDir: string, enable: boolean, modern: boolean, dataVersion?: number): Promise<boolean> {
  const file = path.join(gameDir, 'options.txt');
  const entry = modern ? `file/${PACK_NAME}` : PACK_NAME;
  const ours = new Set([`file/${PACK_NAME}`, PACK_NAME, `file/${LEGACY_PACK.name}`, LEGACY_PACK.name]);
  let text: string | null = null;
  try {
    text = await fsp.readFile(file, 'utf8');
  } catch {
    text = null;
  }
  if (text === null) {
    if (!enable) return true;
    const lines: string[] = [];
    if (modern && dataVersion) lines.push(`version:${dataVersion}`);
    lines.push(`resourcePacks:${JSON.stringify(modern ? ['vanilla', entry] : [entry])}`);
    await ensureDir(gameDir);
    await fsp.writeFile(file, lines.join('\n') + '\n');
    return true;
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const idx = lines.findIndex((l) => l.startsWith('resourcePacks:'));
  let list: string[] = [];
  if (idx >= 0) {
    try {
      const parsed = JSON.parse(lines[idx].slice('resourcePacks:'.length));
      if (!Array.isArray(parsed)) return false;
      list = parsed.map(String);
    } catch {
      return false;
    }
  }
  const next = list.filter((x) => !ours.has(x));
  if (enable) {
    const vi = modern ? next.indexOf('vanilla') : -1;
    next.splice(vi + 1, 0, entry);
  }
  if (idx >= 0 && JSON.stringify(next) === JSON.stringify(list)) return true;
  if (idx < 0 && !enable) return true;
  const line = `resourcePacks:${JSON.stringify(next)}`;
  if (idx >= 0) lines[idx] = line;
  else {
    // Insertion avant la dernière ligne vide éventuelle
    const at = lines.length && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
    lines.splice(at, 0, line);
  }
  await fsp.writeFile(file, lines.join(eol));
  return true;
}

// ------------------------------------------------------------------ application

export interface MenuPackOptions {
  gameDir: string;
  vanillaId: string;
  enabled: boolean;
  theme: MenuTheme;
  accent: string;
  buttons: boolean;
  splashes: boolean;
  /** remplacer le logo Minecraft par le logo Lithavo */
  logo?: boolean;
}

export interface MenuPackResult {
  status: 'applied' | 'unchanged' | 'removed' | 'skipped';
  detail: string;
}

async function isOurs(dir: string) {
  return exists(path.join(dir, MARKER));
}

/** Pack généré sous l'ancien nom du launcher : retiré (il est remplacé par « Lithavo Menu »). */
async function removeLegacyPack(gameDir: string) {
  const dir = path.join(gameDir, 'resourcepacks', LEGACY_PACK.name);
  if (await exists(path.join(dir, LEGACY_PACK.marker))) await fsp.rm(dir, { recursive: true, force: true });
}

async function removePack(gameDir: string, info: JarInfo | null): Promise<MenuPackResult> {
  const dir = path.join(gameDir, 'resourcepacks', PACK_NAME);
  const modern = info?.format ? info.format.major >= 4 : true;
  await setPackInOptions(gameDir, false, modern);
  if (await isOurs(dir)) {
    await fsp.rm(dir, { recursive: true, force: true });
    return { status: 'removed', detail: tr("Écran titre d'origine rétabli.") };
  }
  return { status: 'skipped', detail: tr("Écran titre d'origine.") };
}

export async function applyMenuPack(o: MenuPackOptions): Promise<MenuPackResult> {
  let info: JarInfo | null = null;
  try {
    info = await inspectJar(o.vanillaId);
  } catch (e) {
    return { status: 'skipped', detail: tr("Jar du jeu illisible : {0}", errMsg(e)) };
  }
  await removeLegacyPack(o.gameDir);
  const nothing = o.theme === 'vanilla' && !o.buttons && !o.splashes && !o.logo;
  if (!o.enabled || nothing) return removePack(o.gameDir, info);
  if (!info.format) return { status: 'skipped', detail: tr("Version trop ancienne : la personnalisation de l'écran titre demande Minecraft 1.7.2 ou plus récent.") };

  const modern = info.format.major >= 4;
  const dir = path.join(o.gameDir, 'resourcepacks', PACK_NAME);
  if ((await exists(dir)) && !(await isOurs(dir))) {
    return { status: 'skipped', detail: tr("Un dossier « {0} » qui n'a pas été créé par Lithavo existe déjà : il n'est pas modifié.", PACK_NAME) };
  }

  const signature = sha1(
    JSON.stringify({ v: GEN_VERSION, theme: o.theme, accent: o.accent.toLowerCase(), buttons: o.buttons, splashes: o.splashes && uiLang(), logo: (o.logo && info.logo) || false, format: info.format, mode: info.buttons, size: PANORAMA_SIZE }),
  );
  const marker = await readJson<{ signature?: string }>(path.join(dir, MARKER), {});
  let status: MenuPackResult['status'] = 'unchanged';
  if (marker.signature !== signature) {
    const files = new Map<string, Buffer | string>();
    const pack: Record<string, unknown> = { description: tr("Menu Lithavo — généré par Lithavo Launcher") };
    if (info.format.major >= 65) {
      const f = info.format.minor ? [info.format.major, info.format.minor] : info.format.major;
      pack.min_format = f;
      pack.max_format = f;
    } else pack.pack_format = info.format.major;
    files.set('pack.mcmeta', JSON.stringify({ pack }, null, 2));
    files.set('pack.png', packIcon());

    const A = 'assets/minecraft/';
    if (o.theme !== 'vanilla') {
      const pano = await ensurePanorama(o.theme, o.accent);
      for (let i = 0; i < 6; i++) files.set(`${A}textures/gui/title/background/panorama_${i}.png`, await fsp.readFile(path.join(pano, `panorama_${i}.png`)));
    }
    if (o.splashes) files.set(`${A}texts/splashes.txt`, SPLASHES().join('\n') + '\n');
    if (o.logo && info.logo) {
      const l = renderLogo(o.accent, info.logo);
      files.set(`${A}textures/gui/title/minecraft.png`, l.logo);
      if (info.logo === 'modern') files.set(`${A}textures/gui/title/minceraft.png`, l.logo);
      if (l.edition) files.set(`${A}textures/gui/title/edition.png`, l.edition);
    }
    if (o.buttons) {
      if (info.buttons === 'sprites') {
        const states: Array<[string, ButtonState]> = [
          ['button', 'normal'],
          ['button_highlighted', 'hover'],
          ['button_disabled', 'disabled'],
        ];
        for (const [name, state] of states) {
          files.set(`${A}textures/gui/sprites/widget/${name}.png`, buttonImage(state, o.accent));
          files.set(`${A}textures/gui/sprites/widget/${name}.png.mcmeta`, NINE_SLICE);
        }
      } else if (info.buttons === 'atlas' && info.widgets) {
        try {
          // On repart de la texture d'origine du jeu (barre d'inventaire, etc.) et on ne remplace que les boutons.
          const img = decodePNG(info.widgets);
          const s = Math.max(1, Math.round(img.width / 256));
          const rows: Array<[number, ButtonState]> = [
            [46, 'disabled'],
            [66, 'normal'],
            [86, 'hover'],
          ];
          for (const [y, state] of rows) drawButton(img, 0, y * s, 200, 20, state, o.accent, s);
          files.set(`${A}textures/gui/widgets.png`, encodePNG(img, 9));
        } catch {
          /* format PNG inattendu : on garde les boutons d'origine */
        }
      }
    }

    const tmp = path.join(o.gameDir, 'resourcepacks', `.lithavo-menu-${process.pid}.tmp`);
    await fsp.rm(tmp, { recursive: true, force: true });
    for (const [rel, data] of files) {
      const f = path.join(tmp, rel);
      await ensureDir(path.dirname(f));
      await fsp.writeFile(f, data);
    }
    await fsp.writeFile(path.join(tmp, MARKER), JSON.stringify({ signature, generator: 'Lithavo Launcher', theme: o.theme }, null, 2));
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.rename(tmp, dir);
    status = 'applied';
  }
  const ok = await setPackInOptions(o.gameDir, true, modern, info.dataVersion);
  if (!ok) return { status: 'skipped', detail: tr("options.txt illisible : le pack « Lithavo Menu » a été créé mais doit être activé à la main.") };
  return { status, detail: status === 'applied' ? tr("Écran titre Lithavo généré.") : tr("Écran titre Lithavo à jour.") };
}
