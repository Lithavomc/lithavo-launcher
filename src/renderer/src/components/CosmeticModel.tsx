// Cosmétiques Lithavo dans l'aperçu 3D : mêmes boîtes, pivots, rotations et animations que le mod Lithavo Companion
// (src/shared/cosmetics.ts), convertis du repère du jeu vers celui du CSS.
//
// Le repère du modèle de Minecraft et celui de l'aperçu ne diffèrent que par l'axe z (avant du joueur vers −z
// dans le jeu, vers l'écran dans l'aperçu) : une rotation R du jeu devient M·R·M avec M = diag(1, 1, −1), soit
// rotateZ(a), rotateY(−a) et rotateX(−a) en CSS.
import type { CSSProperties } from 'react';
import type { CosmeticsConfig } from '../../../shared/types';
import { DEFAULT_COSMETICS, TEXTURE_SIZE, cosmeticGroups, modelOf, type CosmeticGroup, type Vec3, type TextureKey } from '../../../shared/cosmetics';
import type { ShopItem, ShopSlot } from '../../../shared/shop';
import { Box, MiniStage, Part, type ViewerExtras } from './SkinViewer';

type Urls = Partial<Record<TextureKey, string>>;

function Group({ g, url }: { g: CosmeticGroup; url: string }) {
  const [w, h] = g.size || TEXTURE_SIZE[g.texture];
  const tex = { url, w, h };
  const [rx, ry, rz] = g.rotation || [0, 0, 0];
  const a = g.anim || {};
  // phase : avance dans le cycle (délai négatif)
  const bob: CSSProperties | undefined = a.bob && { ['--amp' as string]: a.bob.amp, animationDuration: `${a.bob.period / 2}s`, animationDelay: `${-(a.bob.phase || 0) * a.bob.period}s` };
  const spin: CSSProperties | undefined = a.spin && { animationDuration: `${Math.abs(a.spin.period)}s`, ...(a.spin.period < 0 ? { animationDirection: 'reverse' } : {}) };
  const sway: CSSProperties | undefined = a.sway && { ['--a' as string]: `${a.sway.axis === 'x' ? a.sway.amp : -a.sway.amp}deg`, animationDuration: `${a.sway.period / 2}s`, animationDelay: `${-(a.sway.phase || 0) * a.sway.period}s` };
  // jeu : Ry(ry + sin(t)·amp·sens) ; CSS : rotateY(−…)
  const flap: CSSProperties | undefined = a.flap && { ['--a' as string]: `${-a.flap.amp * a.flap.dir}deg`, animationDuration: `${a.flap.period / 2}s` };
  return (
    <Part pivot={[g.pivot[0], g.pivot[1], -g.pivot[2]]}>
      <div className={bob ? 'sv-group cos-bob' : 'sv-group'} style={bob}>
        <div className={spin ? 'sv-group cos-spin' : 'sv-group'} style={spin}>
          <div className="sv-group" style={{ transform: `rotateZ(${rz}deg) rotateY(${-ry}deg)` }}>
            <div className={flap ? 'sv-group cos-flap' : 'sv-group'} style={flap}>
              <div className="sv-group" style={{ transform: `rotateX(${-rx}deg)` }}>
               <div className={a.sway ? `sv-group cos-sway-${a.sway.axis}` : 'sv-group'} style={sway}>
                <div className="sv-group" style={g.scale ? { transform: `scale3d(${g.scale}, ${g.scale}, ${g.scale})` } : undefined}>
                {g.boxes.map((b, i) => (
                  <Box
                    key={i}
                    tex={tex}
                    uv={b.uv}
                    size={b.size}
                    at={[b.from[0] + b.size[0] / 2, b.from[1] + b.size[1] / 2, -(b.from[2] + b.size[2] / 2)]}
                    inflate={b.inflate}
                    className={g.glow ? 'cos-glow' : undefined}
                  />
                ))}
                </div>
               </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Part>
  );
}

/** Éléments à greffer sur la tête et le torse de l'aperçu (la cape passe par la propriété `cape` du SkinViewer). */
export function cosmeticExtras(c: CosmeticsConfig, urls: Urls): ViewerExtras {
  const groups = cosmeticGroups(c).filter((g) => urls[g.texture]);
  const render = (attach: 'head' | 'body') => groups.filter((g) => g.attach === attach).map((g) => <Group key={g.id} g={g} url={urls[g.texture]!} />);
  return { head: <>{render('head')}</>, body: <>{render('body')}</> };
}

/** Orientation des vignettes : la face la plus parlante de chaque emplacement. */
const VIEW: Record<ShopSlot, { yaw: number; pitch: number }> = {
  cape: { yaw: -24, pitch: -8 },
  wings: { yaw: 162, pitch: -10 },
  halo: { yaw: -20, pitch: -38 },
  hat: { yaw: -32, pitch: -16 },
  companion: { yaw: -34, pitch: -14 },
  back: { yaw: 152, pitch: -10 },
  face: { yaw: 28, pitch: -8 },
};

/** Tête neutre (8×8×8) sous les chapeaux des vignettes, pour situer l'objet. */
let mannequin = '';
function mannequinTexture() {
  if (mannequin) return mannequin;
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 16;
  const g = c.getContext('2d')!;
  g.fillStyle = '#5c5c6b';
  g.fillRect(0, 0, 32, 16);
  g.fillStyle = '#6c6c7c';
  g.fillRect(8, 0, 8, 8); // dessus
  g.fillStyle = '#4c4c59';
  for (const x of [0, 8, 16, 24]) g.fillRect(x, 15, 8, 1); // ombre en bas de chaque côté
  mannequin = c.toDataURL('image/png');
  return mannequin;
}

/** Vignette 3D d'un objet de la boutique, seul et centré (mêmes boîtes et textures que dans le jeu). */
const RAD = Math.PI / 180;
const turnX = ([x, y, z]: Vec3, d: number): Vec3 => [x, y * Math.cos(d * RAD) - z * Math.sin(d * RAD), y * Math.sin(d * RAD) + z * Math.cos(d * RAD)];
const turnY = ([x, y, z]: Vec3, d: number): Vec3 => [x * Math.cos(d * RAD) + z * Math.sin(d * RAD), y, -x * Math.sin(d * RAD) + z * Math.cos(d * RAD)];
const turnZ = ([x, y, z]: Vec3, d: number): Vec3 => [x * Math.cos(d * RAD) - y * Math.sin(d * RAD), x * Math.sin(d * RAD) + y * Math.cos(d * RAD), z];

export function ItemModel({ item, urls, width, height }: { item: ShopItem; urls: Urls; width: number; height: number }) {
  if (item.slot === 'emote') return null;
  const model = modelOf(item.slot, (item.preset as { style?: string } | null)?.style);
  const v = model?.view || VIEW[item.slot];
  if (item.slot === 'cape') {
    if (!urls.cape) return null;
    const U = Math.round(((height * 0.74) / 16) * 2) / 2;
    return (
      <MiniStage unit={U} yaw={v.yaw} pitch={v.pitch}>
        <Box tex={{ url: urls.cape, w: 64, h: 32 }} uv={[0, 0]} size={[10, 16, 1]} />
      </MiniStage>
    );
  }
  const groups = cosmeticGroups({ ...DEFAULT_COSMETICS, [item.slot]: item.preset } as CosmeticsConfig).filter((g) => urls[g.texture]);
  if (!groups.length) return null;
  const head = item.slot === 'hat' || item.slot === 'face';
  // cadrage : boîtes projetées à l'écran (rotations des groupes et de la vue), puis centrées
  const lo = [Infinity, Infinity];
  const hi = [-Infinity, -Infinity];
  const see = (q: Vec3) => {
    const [x, y] = turnX(turnY(q, v.yaw), v.pitch);
    lo[0] = Math.min(lo[0], x);
    lo[1] = Math.min(lo[1], y);
    hi[0] = Math.max(hi[0], x);
    hi[1] = Math.max(hi[1], y);
  };
  const corners = (from: number[], size: number[]): Vec3[] => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [from[0] + (i & 1 ? size[0] : 0), from[1] + (i & 2 ? size[1] : 0), from[2] + (i & 4 ? size[2] : 0)]);
  if (head) corners([-4, -8, -4], [8, 8, 8]).forEach(see);
  for (const g of groups) {
    const [rx, ry, rz] = g.rotation || [0, 0, 0];
    const k = g.scale || 1;
    for (const box of g.boxes)
      for (const [x, y, z] of corners(box.from, box.size)) {
        const q = turnZ(turnY(turnX([x * k, y * k, -z * k], -rx), -ry), rz);
        for (const t of g.anim?.spin ? [0, 60, 120, 180, 240, 300] : [0]) {
          const r = turnY(q, t);
          see([r[0] + g.pivot[0], r[1] + g.pivot[1], r[2] - g.pivot[2]]);
        }
      }
  }
  const U = Math.max(1.5, Math.min(13, Math.round(Math.min((width * 0.74) / (hi[0] - lo[0]), (height * 0.76) / (hi[1] - lo[1])) * 4) / 4));
  const at: [number, number] = [(-(lo[0] + hi[0]) / 2) * U, (-(lo[1] + hi[1]) / 2) * U];
  return (
    <MiniStage unit={U} yaw={v.yaw} pitch={v.pitch} at={at}>
      <div className="sv-group">
        {head && <Box tex={{ url: mannequinTexture(), w: 32, h: 16 }} uv={[0, 0]} size={[8, 8, 8]} at={[0, -4, 0]} className="cos-mannequin" />}
        {groups.map((g) => (
          <Group key={g.id} g={g} url={urls[g.texture]!} />
        ))}
      </div>
    </MiniStage>
  );
}
