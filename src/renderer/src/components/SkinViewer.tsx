// Aperçu 3D du joueur en CSS 3D (aucune bibliothèque WebGL) : chaque partie du modèle est une boîte dont les
// six faces affichent la zone correspondante de la texture, comme dans le jeu (format 64×64, couches
// intérieure et extérieure). Utilisé pour les skins, les capes et les cosmétiques Lithavo.
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { EMOTE_PARTS, emotePose, type EmoteDef, type EmotePart, type PartPose } from '../../../shared/emotes';
import { api } from '../lib/api';
import { STEVE } from './visuals';

import { tr } from '../lib/i18n';
type Vec3 = [number, number, number];

export interface Texture {
  url: string;
  /** dimensions de la texture en pixels */
  w: number;
  h: number;
}

/** Taille d'un pixel du modèle, en pixels CSS. */
const UnitCtx = createContext(8);

/**
 * Boîte texturée. `uv` est l'origine de la zone de texture (disposition standard de Minecraft : côté droit,
 * face, côté gauche, dos sur une ligne ; dessus et dessous au-dessus). `at` est le centre de la boîte.
 */
export function Box({ tex, uv, size, at = [0, 0, 0], inflate = 0, className }: { tex: Texture; uv: [number, number]; size: Vec3; at?: Vec3; inflate?: number; className?: string }) {
  const U = useContext(UnitCtx);
  const [u, v] = uv;
  const [w, h, d] = size;
  const W = (w + inflate * 2) * U;
  const H = (h + inflate * 2) * U;
  const D = (d + inflate * 2) * U;
  const face = (key: string, fw: number, fh: number, tu: number, tv: number, tw: number, th: number, transform: string) => {
    const sx = fw / tw;
    const sy = fh / th;
    return (
      <div
        key={key}
        className="sv-face"
        style={{
          width: fw,
          height: fh,
          marginLeft: -fw / 2,
          marginTop: -fh / 2,
          transform,
          backgroundImage: `url("${tex.url}")`,
          backgroundSize: `${tex.w * sx}px ${tex.h * sy}px`,
          backgroundPosition: `${-tu * sx}px ${-tv * sy}px`,
        }}
      />
    );
  };
  return (
    <div className={className ? `sv-group ${className}` : 'sv-group'} style={{ transform: `translate3d(${at[0] * U}px, ${at[1] * U}px, ${at[2] * U}px)` }}>
      {face('front', W, H, u + d, v + d, w, h, `translateZ(${D / 2}px)`)}
      {face('back', W, H, u + 2 * d + w, v + d, w, h, `rotateY(180deg) translateZ(${D / 2}px)`)}
      {face('right', D, H, u, v + d, d, h, `rotateY(-90deg) translateZ(${W / 2}px)`)}
      {face('left', D, H, u + d + w, v + d, d, h, `rotateY(90deg) translateZ(${W / 2}px)`)}
      {face('top', W, D, u + d, v, w, d, `rotateX(90deg) translateZ(${H / 2}px)`)}
      {face('bottom', W, D, u + d + w, v, w, d, `rotateX(-90deg) translateZ(${H / 2}px)`)}
    </div>
  );
}

/**
 * Groupe articulé : placé au point de pivot, le groupe intérieur porte l'animation (rotation autour du pivot) ;
 * `part` le désigne aux émotes, qui y écrivent leur posture directement.
 */
export function Part({ pivot, transform, className, part, children }: { pivot: Vec3; transform?: string; className?: string; part?: EmotePart; children: ReactNode }) {
  const U = useContext(UnitCtx);
  return (
    <div className="sv-group" style={{ transform: `translate3d(${pivot[0] * U}px, ${pivot[1] * U}px, ${pivot[2] * U}px)${transform ? ` ${transform}` : ''}` }}>
      <div className={className ? `sv-group ${className}` : 'sv-group'} data-part={part}>
        {children}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ émotes

export interface EmotePlayback {
  def: EmoteDef;
  /** lecture animée (en boucle, avec une pause pour les émotes courtes) ; sinon posture fixe à `at` */
  play: boolean;
  /** instant de la posture fixe (s) ; par défaut celui de la vignette */
  at?: number;
}

/**
 * Posture d'une partie en CSS. Le jeu regarde vers −z et l'aperçu vers +z : z change de signe, et avec lui les
 * rotations autour de X et de Y (ordre du jeu : Z, Y puis X). La racine tourne autour des pieds (y = 16).
 */
function partCss(p: PartPose | undefined, w: number, U: number, root: boolean): string {
  if (!p || w <= 0) return '';
  const [rx, ry, rz] = p.rot;
  const [px, py, pz] = p.pos;
  const t = `translate3d(${px * w * U}px, ${(py * w + (root ? 16 : 0)) * U}px, ${-pz * w * U}px) rotateZ(${rz * w}deg) rotateY(${-ry * w}deg) rotateX(${-rx * w}deg)`;
  return root ? `${t} translate3d(0, ${-16 * U}px, 0)` : t;
}

/** Joue une émote sur le modèle contenu dans `ref` (sans rendu React à chaque image). */
function useEmotePose(ref: RefObject<HTMLElement | null>, emote: EmotePlayback | null | undefined, U: number, ready: boolean) {
  const def = emote?.def;
  const play = !!emote?.play;
  const at = emote?.at;
  useEffect(() => {
    const el = ref.current;
    if (!el || !ready) return;
    const nodes = EMOTE_PARTS.map((p) => [p, el.querySelector<HTMLElement>(`[data-part="${p}"]`)] as const);
    const apply = (parts: Partial<Record<EmotePart, PartPose>>, w: number) => {
      for (const [p, n] of nodes) if (n) n.style.transform = partCss(parts[p], w, U, p === 'root');
    };
    if (!def) {
      apply({}, 0);
      return;
    }
    const reduce = document.documentElement.dataset.reduceMotion === 'true' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!play || reduce) {
      apply(emotePose(def, at ?? def.thumb).parts, 1);
      return () => apply({}, 0);
    }
    const cycle = def.duration + 0.9;
    const start = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const t = (now - start) / 1000;
      const r = emotePose(def, def.loop ? t : t % cycle);
      apply(r.parts, r.weight);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      apply({}, 0);
    };
  }, [ref, def, play, at, U, ready]);
}

/** Le joueur (ombre comprise) dans le repère de l'aperçu ; la cape est accrochée au torse. */
function PlayerFigure({ tex, slim, capeTex, extras }: { tex: Texture; slim?: boolean; capeTex?: Texture | null; extras?: ViewerExtras }) {
  const U = useContext(UnitCtx);
  const aw = slim ? 3 : 4;
  const ax = slim ? 0.5 : 1;
  return (
    <>
      <div className="sv-shadow" style={{ transform: `translate3d(0, ${16 * U}px, 0) rotateX(90deg)`, width: 18 * U, height: 12 * U, marginLeft: -9 * U, marginTop: -6 * U }} />
      <div className="sv-group" data-part="root">
        {/* tête : pivot au cou */}
        <Part pivot={[0, -8, 0]} className="sv-head" part="head">
          <Box tex={tex} uv={[0, 0]} size={[8, 8, 8]} at={[0, -4, 0]} />
          <Box tex={tex} uv={[32, 0]} size={[8, 8, 8]} at={[0, -4, 0]} inflate={0.5} />
          {extras?.head}
        </Part>
        {/* torse (la cape, accrochée en haut du dos, suit ses mouvements) */}
        <Part pivot={[0, -8, 0]} part="body">
          <Box tex={tex} uv={[16, 16]} size={[8, 12, 4]} at={[0, 6, 0]} />
          <Box tex={tex} uv={[16, 32]} size={[8, 12, 4]} at={[0, 6, 0]} inflate={0.25} />
          {capeTex && (
            <Part pivot={[0, 0, -2]} transform="rotateY(180deg)" className="sv-cape">
              <Box tex={{ url: capeTex.url, w: 64, h: 32 }} uv={[0, 0]} size={[10, 16, 1]} at={[0, 8, 0.5]} />
            </Part>
          )}
          {extras?.body}
        </Part>
        {/* bras : pivot à l'épaule */}
        <Part pivot={[-5, -6, 0]} className="sv-arm-r" part="rightArm">
          <Box tex={tex} uv={[40, 16]} size={[aw, 12, 4]} at={[-ax, 4, 0]} />
          <Box tex={tex} uv={[40, 32]} size={[aw, 12, 4]} at={[-ax, 4, 0]} inflate={0.25} />
        </Part>
        <Part pivot={[5, -6, 0]} className="sv-arm-l" part="leftArm">
          <Box tex={tex} uv={[32, 48]} size={[aw, 12, 4]} at={[ax, 4, 0]} />
          <Box tex={tex} uv={[48, 48]} size={[aw, 12, 4]} at={[ax, 4, 0]} inflate={0.25} />
        </Part>
        {/* jambes : pivot à la hanche */}
        <Part pivot={[-2, 4, 0]} className="sv-leg-r" part="rightLeg">
          <Box tex={tex} uv={[0, 16]} size={[4, 12, 4]} at={[0, 6, 0]} />
          <Box tex={tex} uv={[0, 32]} size={[4, 12, 4]} at={[0, 6, 0]} inflate={0.25} />
        </Part>
        <Part pivot={[2, 4, 0]} className="sv-leg-l" part="leftLeg">
          <Box tex={tex} uv={[16, 48]} size={[4, 12, 4]} at={[0, 6, 0]} />
          <Box tex={tex} uv={[0, 48]} size={[4, 12, 4]} at={[0, 6, 0]} inflate={0.25} />
        </Part>
        {extras?.world}
      </div>
    </>
  );
}

/** Texture officielle (https://textures.minecraft.net/…) mise en cache par le launcher ; les adresses lithavo: sont déjà locales. */
export function useTexture(url: string | undefined, kind: 'skin' | 'cape'): { tex: Texture | null; error: string | null } {
  const [state, setState] = useState<{ tex: Texture | null; error: string | null }>({ tex: null, error: null });
  useEffect(() => {
    let alive = true;
    const src = url || (kind === 'skin' ? STEVE : '');
    if (!src) {
      setState({ tex: null, error: null });
      return;
    }
    (src.startsWith('lithavo:') ? Promise.resolve(src) : api.skins.texture(src, kind))
      .then(
        (local) =>
          new Promise<Texture>((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve({ url: local, w: img.naturalWidth, h: img.naturalHeight });
            img.onerror = () => reject(new Error(tr("Texture illisible")));
            img.src = local;
          }),
      )
      .then((tex) => alive && setState({ tex, error: null }))
      .catch((e) => alive && setState({ tex: null, error: e?.message || tr("Texture indisponible") }));
    return () => {
      alive = false;
    };
  }, [url, kind]);
  return state;
}

export interface ViewerExtras {
  /** attaché à la tête (suit ses mouvements) ; origine = base du cou */
  head?: ReactNode;
  /** attaché au torse ; origine = base du cou */
  body?: ReactNode;
  /** dans l'espace du joueur ; origine = centre du modèle */
  world?: ReactNode;
}

/**
 * Joueur en 3D, orientable à la souris (glisser) ou au clavier (flèches). Coordonnées du modèle en pixels
 * de skin, centrées sur le milieu du joueur (tête en haut à y = −16, pieds à y = +16), face vers l'écran.
 */
export function SkinViewer({
  skin,
  slim,
  cape,
  height = 320,
  anim = 'idle',
  extras,
  showCape = true,
  label = tr("Aperçu 3D du skin"),
  facing,
  span = 44,
  lift = 0,
  emote,
}: {
  skin?: string;
  slim?: boolean;
  cape?: string;
  height?: number;
  anim?: 'idle' | 'walk' | 'none';
  extras?: ViewerExtras;
  showCape?: boolean;
  label?: string;
  /** orientation imposée par la page (le joueur peut ensuite tourner le modèle) */
  facing?: 'front' | 'back';
  /** hauteur visible, en pixels de skin (44 : le joueur avec une marge) */
  span?: number;
  /** décalage vertical du modèle vers le bas, en pixels de skin (place pour un chapeau, une auréole…) */
  lift?: number;
  /** émote jouée sur le modèle (remplace l'animation choisie) */
  emote?: EmotePlayback | null;
}) {
  const U = Math.max(2, Math.floor(height / span));
  const s = useTexture(skin, 'skin');
  const c = useTexture(showCape ? cape : undefined, 'cape');
  const [rot, setRot] = useState({ yaw: -28, pitch: -10 });
  const drag = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  useEffect(() => {
    if (facing) setRot({ yaw: facing === 'back' ? 152 : -28, pitch: -10 });
  }, [facing]);

  const onDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, ...rot };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    setRot({ yaw: d.yaw + (e.clientX - d.x) * 0.6, pitch: Math.max(-45, Math.min(45, d.pitch - (e.clientY - d.y) * 0.4)) });
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: [-15, 0], ArrowRight: [15, 0], ArrowUp: [0, 8], ArrowDown: [0, -8] }[e.key];
    if (step) {
      e.preventDefault();
      setRot((r) => ({ yaw: r.yaw + step[0], pitch: Math.max(-45, Math.min(45, r.pitch + step[1])) }));
    } else if (e.key === 'Home') setRot({ yaw: -28, pitch: -10 });
  };

  const tex = s.tex;
  const stage = useRef<HTMLDivElement>(null);
  useEmotePose(stage, emote, U, !!tex);
  return (
    <div
      ref={stage}
      className={`sv-stage sv-${emote ? 'none' : anim}`}
      style={{ height, ['--u' as string]: `${U}px` }}
      role="img"
      aria-label={tr("{0} : glisser ou utiliser les flèches pour tourner, Origine pour recentrer", label)}
      tabIndex={0}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={() => setRot({ yaw: -28, pitch: -10 })}
      onKeyDown={onKey}
    >
      {!tex ? (
        <div className="sv-msg small faint">{s.error ? tr("Aperçu indisponible hors connexion") : ''}</div>
      ) : (
        <UnitCtx.Provider value={U}>
          <div className="sv-model" style={{ marginTop: lift * U, transform: `rotateX(${rot.pitch}deg) rotateY(${rot.yaw}deg)` }}>
            <PlayerFigure tex={tex} slim={slim} capeTex={c.tex} extras={extras} />
          </div>
        </UnitCtx.Provider>
      )}
    </div>
  );
}

/** Vignette d'une émote : le joueur (son skin) figé à l'instant représentatif, animé pendant `play`. */
/** Boîtes du joueur par partie : pivot, coin et taille (repère du jeu : y vers le bas, devant = −z). */
const BODY_BOXES: [EmotePart, Vec3, Vec3, Vec3][] = [
  ['head', [0, -8, 0], [-4, -8, -4], [8, 8, 8]],
  ['body', [0, -8, 0], [-4, 0, -2], [8, 12, 4]],
  ['rightArm', [-5, -6, 0], [-3, -2, -2], [4, 12, 4]],
  ['leftArm', [5, -6, 0], [-1, -2, -2], [4, 12, 4]],
  ['rightLeg', [-2, 4, 0], [-2, 0, -2], [4, 12, 4]],
  ['leftLeg', [2, 4, 0], [-2, 0, -2], [4, 12, 4]],
];
const frames = new Map<string, [number, number, number, number]>();

/** Rectangle occupé à l'écran par toute l'émote (en pixels du modèle), vue sous l'angle donné. */
function emoteFrame(def: EmoteDef, yaw: number, pitch: number): [number, number, number, number] {
  const key = `${def.id} ${yaw}`;
  const known = frames.get(key);
  if (known) return known;
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const turn = (p: Vec3, [rx, ry, rz]: Vec3): Vec3 => {
    const r = Math.PI / 180;
    let [x, y, z] = p;
    [y, z] = [y * Math.cos(rx * r) - z * Math.sin(rx * r), y * Math.sin(rx * r) + z * Math.cos(rx * r)];
    [x, z] = [x * Math.cos(ry * r) + z * Math.sin(ry * r), -x * Math.sin(ry * r) + z * Math.cos(ry * r)];
    [x, y] = [x * Math.cos(rz * r) - y * Math.sin(rz * r), x * Math.sin(rz * r) + y * Math.cos(rz * r)];
    return [x, y, z];
  };
  for (let i = 0; i <= 12; i++) {
    const { parts } = emotePose(def, (def.duration * i) / 12.001);
    const root = parts.root;
    for (const [part, pivot, from, size] of BODY_BOXES) {
      const pose = parts[part];
      for (let c = 0; c < 8; c++) {
        let p: Vec3 = [from[0] + (c & 1 ? size[0] : 0), from[1] + (c & 2 ? size[1] : 0), from[2] + (c & 4 ? size[2] : 0)];
        if (pose) p = turn(p, pose.rot).map((v, k) => v + pose.pos[k]) as Vec3;
        p = p.map((v, k) => v + pivot[k]) as Vec3;
        if (root) {
          p = turn([p[0], p[1] - 16, p[2]], root.rot);
          p = [p[0] + root.pos[0], p[1] + 16 + root.pos[1], p[2] + root.pos[2]];
        }
        const [x, y] = turn(turn([p[0], p[1], -p[2]], [0, yaw, 0]), [pitch, 0, 0]);
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
      }
    }
  }
  frames.set(key, box);
  return box;
}

export function EmoteFigure({ skin, slim, def, play, width, height, yaw = -24 }: { skin?: string; slim?: boolean; def: EmoteDef; play: boolean; width: number; height: number; yaw?: number }) {
  const s = useTexture(skin, 'skin');
  const [x0, y0, x1, y1] = emoteFrame(def, yaw, -8);
  const U = Math.max(1.4, Math.round(Math.min((height * 0.9) / (y1 - y0), (width * 0.86) / (x1 - x0), height / 38) * 10) / 10);
  const ref = useRef<HTMLDivElement>(null);
  useEmotePose(ref, { def, play }, U, !!s.tex);
  return (
    <div ref={ref} className="sv-stage sv-mini sv-none" style={{ ['--u' as string]: `${U}px` }} aria-hidden>
      {s.tex && (
        <UnitCtx.Provider value={U}>
          <div className="sv-model" style={{ transform: `translate(${(-(x0 + x1) / 2) * U}px, ${(-(y0 + y1) / 2) * U}px) rotateX(-8deg) rotateY(${yaw}deg)` }}>
            <PlayerFigure tex={s.tex} slim={slim} />
          </div>
        </UnitCtx.Provider>
      )}
    </div>
  );
}

/** Petite scène fixe (vignettes de la boutique) : contenu centré sur l'origine, sans interaction. */
export function MiniStage({ unit, yaw, pitch = -12, at, children }: { unit: number; yaw: number; pitch?: number; /** décalage à l'écran (pixels) */ at?: [number, number]; children: ReactNode }) {
  return (
    <div className="sv-stage sv-mini" style={{ ['--u' as string]: `${unit}px` }} aria-hidden>
      <UnitCtx.Provider value={unit}>
        <div className="sv-model" style={{ transform: `${at ? `translate(${at[0]}px, ${at[1]}px) ` : ''}rotateX(${pitch}deg) rotateY(${yaw}deg)` }}>
          {children}
        </div>
      </UnitCtx.Provider>
    </div>
  );
}
