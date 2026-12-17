// Menu Lithavo : affiché par-dessus le jeu (bouton « Menu Lithavo » en jeu ou raccourci clavier).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Clock,
  Copy,
  FolderOpen,
  Gamepad2,
  Gauge,
  Globe,
  RefreshCw,
  Image as ImageIcon,
  MemoryStick,
  MessageSquare,
  NotebookPen,
  Power,
  Puzzle,
  Search,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import { LogoMark } from '../components/LogoMark';
import { DEFAULT_ACCENT, onAccent } from '../lib/accent';
import type { LocalContent, OverlayContext, ScreenshotInfo, Settings } from '../../../shared/types';
import { api, on } from '../lib/api';
import { cx, formatBytes, formatPlayTime, timeAgo } from '../lib/format';
import { CopyAddress, ServerRow, useServers } from '../components/servers';

import { LOCALE, tr } from '../lib/i18n';
type Tab = 'session' | 'shots' | 'chat' | 'servers' | 'mods' | 'notes';

const TABS: { id: Tab; label: string; icon: typeof Activity }[] = [
  { id: 'session', label: tr("Session"), icon: Activity },
  { id: 'shots', label: tr("Captures"), icon: ImageIcon },
  { id: 'chat', label: tr("Chat"), icon: MessageSquare },
  { id: 'servers', label: tr("Serveurs"), icon: Globe },
  { id: 'mods', label: tr("Mods"), icon: Puzzle },
  { id: 'notes', label: tr("Notes"), icon: NotebookPen },
];

function useOverlayTheme() {
  useEffect(() => {
    const apply = (s: Settings) => {
      const dark = s.theme === 'system' ? window.matchMedia('(prefers-color-scheme: dark)').matches : s.theme === 'dark';
      const root = document.documentElement;
      root.dataset.theme = dark ? 'dark' : 'light';
      root.style.colorScheme = dark ? 'dark' : 'light';
      root.style.setProperty('--accent', s.accent || DEFAULT_ACCENT);
      root.style.setProperty('--on-accent', onAccent(s.accent || DEFAULT_ACCENT));
      root.dataset.reduceMotion = String(!!s.reduceMotion);
    };
    api.settings.get().then(apply).catch(() => {});
    return on('settings', apply);
  }, []);
}

export default function Overlay({ instanceId }: { instanceId: string }) {
  useOverlayTheme();
  const [tab, setTab] = useState<Tab>('session');
  const [ctx, setCtx] = useState<OverlayContext | null>(null);
  const [error, setError] = useState('');
  const [confirmQuit, setConfirmQuit] = useState(false);
  const close = useCallback(() => void api.overlay.close(instanceId).catch(() => window.close()), [instanceId]);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api.overlay
        .context(instanceId)
        .then((c) => alive && setCtx(c))
        .catch((e) => alive && setError(String(e?.message || e)));
    load();
    const t = setInterval(load, 1000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [instanceId]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('.ov-lightbox')) return; // la visionneuse gère sa propre fermeture
        e.preventDefault();
        close();
      }
      const target = e.target as HTMLElement;
      if (target && /INPUT|TEXTAREA/.test(target.tagName)) return;
      const n = Number(e.key);
      if (n >= 1 && n <= TABS.length) setTab(TABS[n - 1].id);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [close]);

  const inst = ctx?.instance;
  return (
    <div className="ov-root" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="ov-panel" role="dialog" aria-label={tr("Menu Lithavo")}>
        <aside className="ov-side">
          <div className="ov-brand">
            <LogoMark size={38} tile className="ov-logo" />
            <div className="col" style={{ gap: 1, minWidth: 0 }}>
              <b>{tr("Menu Lithavo")}</b>
              <span className="tiny muted ellipsis">{inst ? `${inst.name} · ${inst.gameVersion}` : '…'}</span>
            </div>
          </div>
          <nav className="ov-nav">
            {TABS.map((t, i) => (
              <button key={t.id} className={cx('ov-tab', tab === t.id && 'active')} onClick={() => setTab(t.id)}>
                <t.icon size={16} />
                <span>{t.label}</span>
                <span className="ov-key">{i + 1}</span>
              </button>
            ))}
          </nav>
          <div className="spacer" />
          <div className="col" style={{ gap: 8 }}>
            <button className="btn primary" onClick={close}>
              <Gamepad2 size={16} /> {tr("Retour au jeu")} <span className="ov-key light">{tr("Échap")}</span>
            </button>
            {confirmQuit ? (
              <div className="ov-confirm">
                <span className="small">{tr("Quitter sans sauvegarder ? Le jeu sera arrêté immédiatement.")}</span>
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn sm danger" onClick={() => api.instances.kill(instanceId).then(close)}>
                    {tr("Arrêter")}
                  </button>
                  <button className="btn sm ghost" onClick={() => setConfirmQuit(false)}>
                    {tr("Annuler")}
                  </button>
                </div>
              </div>
            ) : (
              <button className="btn ghost sm" onClick={() => setConfirmQuit(true)} title={tr("Ferme Minecraft immédiatement (préférez « Sauvegarder et quitter » dans le jeu)")}>
                <Power size={14} /> {tr("Forcer l'arrêt du jeu")}
              </button>
            )}
          </div>
        </aside>
        <main className="ov-main">
          <header className="ov-head">
            <h2>{TABS.find((t) => t.id === tab)!.label}</h2>
            <button className="icon-btn" onClick={close} title={tr("Fermer (Échap)")}>
              <X size={18} />
            </button>
          </header>
          <div className="ov-body">
            {error && <div className="callout err">{error}</div>}
            {ctx && !ctx.running && <div className="callout warn">{tr("La partie est terminée.")}</div>}
            {tab === 'session' && ctx && <SessionTab ctx={ctx} instanceId={instanceId} />}
            {tab === 'shots' && <ShotsTab instanceId={instanceId} />}
            {tab === 'chat' && <ChatTab instanceId={instanceId} />}
            {tab === 'servers' && <ServersTab instanceId={instanceId} />}
            {tab === 'mods' && <ModsTab instanceId={instanceId} loader={inst?.loader} />}
            {tab === 'notes' && <NotesTab instanceId={instanceId} />}
          </div>
        </main>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Session

function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function duration(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h ? tr("{0} h {1}", h, String(m).padStart(2, '0')) : `${m}:${String(s).padStart(2, '0')}`;
}

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <div className="ov-spark empty" />;
  const W = 220;
  const H = 46;
  const max = Math.max(30, ...values) * 1.1;
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * W).toFixed(1)},${(H - (v / max) * H).toFixed(1)}`);
  return (
    <svg className="ov-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
      <polygon points={`0,${H} ${pts.join(' ')} ${W},${H}`} className="area" />
      <polyline points={pts.join(' ')} className="line" />
    </svg>
  );
}

const SCREEN_LABEL: Record<string, string> = { title: tr("Écran titre"), pause: tr("Menu pause"), game: tr("En jeu"), other: tr("Dans un menu") };

function SessionTab({ ctx, instanceId }: { ctx: OverlayContext; instanceId: string }) {
  const now = useNow();
  const st = ctx.stats;
  const session = ctx.startedAt ? Math.max(0, (now - ctx.startedAt) / 1000) : 0;
  const total = (ctx.instance.playTime || 0) + session;
  const history = st?.fpsHistory || [];
  // Statistiques sans les secondes de chargement (0 image/s tant que le jeu démarre)
  const rendered = history.filter((v) => v > 0);
  const avg = rendered.length ? Math.round(rendered.reduce((a, b) => a + b, 0) / rendered.length) : null;
  const min = rendered.length ? Math.min(...rendered) : null;
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="ov-cards">
        <div className="ov-card wide">
          <div className="ov-card-label">
            <Gauge size={14} /> {tr("Images par seconde")}
          </div>
          <div className="row" style={{ alignItems: 'flex-end', gap: 16 }}>
            <div className="ov-big">{st && st.fps >= 0 ? st.fps : '—'}</div>
            <div className="col tiny muted" style={{ gap: 2, paddingBottom: 6 }}>
              <span>{tr("moyenne")} {avg ?? '—'}</span>
              <span>{tr("minimum")} {min ?? '—'}</span>
            </div>
            <div className="spacer" />
            <Sparkline values={history} />
          </div>
        </div>
        <div className="ov-card">
          <div className="ov-card-label">
            <MemoryStick size={14} /> {tr("Mémoire du jeu")}
          </div>
          <div className="ov-big">{ctx.memoryMb != null ? (ctx.memoryMb >= 1024 ? tr("{0} Go", (ctx.memoryMb / 1024).toFixed(1)) : tr("{0} Mo", ctx.memoryMb)) : '—'}</div>
          <div className="tiny muted">{tr("utilisée par le processus Java")}</div>
        </div>
        <div className="ov-card">
          <div className="ov-card-label">
            <Timer size={14} /> {tr("Cette session")}
          </div>
          <div className="ov-big">{duration(session)}</div>
          <div className="tiny muted">{st?.screen ? SCREEN_LABEL[st.screen] || '' : ''}</div>
        </div>
        <div className="ov-card">
          <div className="ov-card-label">
            <Clock size={14} /> {tr("Temps de jeu total")}
          </div>
          <div className="ov-big">{formatPlayTime(Math.round(total))}</div>
          <div className="tiny muted">{tr("sur cette instance")}</div>
        </div>
      </div>
      <div className="ov-section-title">{tr("Raccourcis")}</div>
      <div className="ov-actions">
        <button className="btn" onClick={() => api.instances.openFolder(instanceId)}>
          <FolderOpen size={15} /> {tr("Dossier du jeu")}
        </button>
        <button className="btn" onClick={() => api.instances.openFolder(instanceId, 'screenshots')}>
          <ImageIcon size={15} /> {tr("Captures d'écran")}
        </button>
        <button className="btn" onClick={() => api.instances.openFolder(instanceId, 'saves')}>
          <FolderOpen size={15} /> {tr("Mondes")}
        </button>
        <button className="btn" onClick={() => api.instances.openFolder(instanceId, 'resourcepacks')}>
          <FolderOpen size={15} /> {tr("Packs de ressources")}
        </button>
      </div>
      <div className="ov-hint tiny muted">
        {tr("Ouvrez ce menu avec le bouton « Menu Lithavo » de l'écran titre et du menu pause, ou avec la touche")} <span className="kbd">{ctx.hotkey}</span> {tr("en jeu.")}
        {st && !st.connected && tr(" La liaison avec le jeu est interrompue : les statistiques en direct ne sont pas disponibles.")}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Captures

function ShotsTab({ instanceId }: { instanceId: string }) {
  const [shots, setShots] = useState<ScreenshotInfo[] | null>(null);
  const [open, setOpen] = useState<ScreenshotInfo | null>(null);
  const [flash, setFlash] = useState('');
  const load = useCallback(() => api.overlay.screenshots(instanceId).then(setShots).catch(() => setShots([])), [instanceId]);
  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [load]);
  const notify = (m: string) => {
    setFlash(m);
    setTimeout(() => setFlash(''), 1800);
  };
  const copy = async (s: ScreenshotInfo) => {
    try {
      await api.overlay.copyScreenshot(instanceId, s.name);
      notify(tr("Image copiée dans le presse-papiers"));
    } catch (e: any) {
      notify(e?.message || tr("Copie impossible"));
    }
  };
  const trash = async (s: ScreenshotInfo) => {
    await api.overlay.trashScreenshot(instanceId, s.name).catch(() => {});
    setOpen(null);
    load();
    notify(tr("Capture placée dans la corbeille"));
  };
  if (!shots) return <div className="muted small">{tr("Chargement…")}</div>;
  if (!shots.length)
    return (
      <div className="ov-empty">
        <ImageIcon size={28} />
        <b>{tr("Aucune capture pour l'instant")}</b>
        <span className="small muted">
          {tr("Appuyez sur")} <span className="kbd">{tr("F2")}</span> {tr("en jeu : vos captures apparaîtront ici.")}
        </span>
      </div>
    );
  return (
    <>
      <div className="ov-shots">
        {shots.map((s) => (
          <button key={s.name} className="ov-shot" onClick={() => setOpen(s)} title={s.name}>
            <img src={s.url} alt="" loading="lazy" />
            <span className="tiny">{timeAgo(s.modified)}</span>
          </button>
        ))}
      </div>
      {open && (
        <div className="ov-lightbox" onMouseDown={(e) => e.target === e.currentTarget && setOpen(null)}>
          <img src={open.url} alt="" />
          <div className="ov-lightbox-bar">
            <span className="small ellipsis">
              {open.name} · {formatBytes(open.size)}
            </span>
            <div className="spacer" />
            <button className="btn sm" onClick={() => copy(open)}>
              <Copy size={14} /> {tr("Copier")}
            </button>
            <button className="btn sm" onClick={() => api.overlay.showScreenshot(instanceId, open.name)}>
              <FolderOpen size={14} /> {tr("Afficher")}
            </button>
            <button className="btn sm danger" onClick={() => trash(open)}>
              <Trash2 size={14} /> {tr("Corbeille")}
            </button>
            <button className="icon-btn" onClick={() => setOpen(null)} title={tr("Fermer")}>
              <X size={16} />
            </button>
          </div>
          <LightboxKeys onClose={() => setOpen(null)} />
        </div>
      )}
      {flash && (
        <div className="ov-flash">
          <Check size={14} /> {flash}
        </div>
      )}
    </>
  );
}

function LightboxKeys({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return null;
}

// ------------------------------------------------------------------ Chat

function ChatTab({ instanceId }: { instanceId: string }) {
  const [lines, setLines] = useState<{ t: number; text: string }[]>([]);
  const [q, setQ] = useState('');
  const [copied, setCopied] = useState(-1);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    const load = () => api.overlay.chat(instanceId).then((l) => alive && setLines(l)).catch(() => {});
    load();
    const t = setInterval(load, 2000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [instanceId]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? lines.filter((l) => l.text.toLowerCase().includes(s)) : lines;
  }, [lines, q]);
  useEffect(() => {
    if (!q) end.current?.scrollIntoView({ block: 'end' });
  }, [shown.length, q]);
  return (
    <div className="col" style={{ gap: 10, height: '100%' }}>
      <div className="search">
        <Search size={15} />
        <input className="input" placeholder={tr("Rechercher dans le chat…")} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      </div>
      <div className="ov-chat">
        {!shown.length && <div className="muted small" style={{ padding: 12 }}>{lines.length ? tr("Aucun message ne correspond.") : tr("Aucun message de chat depuis le lancement.")}</div>}
        {shown.map((l, i) => (
          <div key={i} className="ov-chat-line">
            <span className="mono tiny faint">{new Date(l.t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}</span>
            <span className="selectable">{l.text}</span>
            <button
              className="icon-btn"
              title={tr("Copier")}
              onClick={() =>
                navigator.clipboard.writeText(l.text).then(() => {
                  setCopied(i);
                  setTimeout(() => setCopied(-1), 1200);
                })
              }
            >
              {copied === i ? <Check size={13} /> : <Copy size={13} />}
            </button>
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="tiny muted">{tr("Messages lus dans les journaux de la partie en cours (y compris les messages système).")}</div>
    </div>
  );
}

// ------------------------------------------------------------------ Mods

function ModsTab({ instanceId, loader }: { instanceId: string; loader?: string }) {
  const [mods, setMods] = useState<LocalContent[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    api.content
      .list(instanceId, 'mods')
      .then(setMods)
      .catch(() => setMods([]));
  }, [instanceId]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = (mods || []).slice().sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));
    return s ? list.filter((m) => m.name.toLowerCase().includes(s) || m.fileName.toLowerCase().includes(s)) : list;
  }, [mods, q]);
  if (loader === 'vanilla')
    return (
      <div className="ov-empty">
        <Puzzle size={28} />
        <b>{tr("Instance vanilla")}</b>
        <span className="small muted">{tr("Cette instance n'utilise pas de loader de mods.")}</span>
      </div>
    );
  if (!mods) return <div className="muted small">{tr("Chargement…")}</div>;
  if (!mods.length)
    return (
      <div className="ov-empty">
        <Puzzle size={28} />
        <b>{tr("Aucun mod installé")}</b>
        <span className="small muted">{tr("Ajoutez des mods depuis le launcher (onglet Contenu de l'instance), une fois le jeu fermé.")}</span>
      </div>
    );
  const active = mods.filter((m) => m.enabled).length;
  return (
    <div className="col" style={{ gap: 10, height: '100%' }}>
      <div className="row" style={{ gap: 10 }}>
        <div className="search" style={{ flex: 1 }}>
          <Search size={15} />
          <input className="input" placeholder={tr("Rechercher parmi {0} mods…", mods.length)} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <span className="badge">{active} {tr("actifs")}</span>
      </div>
      <div className="ov-mods">
        {shown.map((m) => (
          <div key={m.fileName} className={cx('ov-mod', !m.enabled && 'off')}>
            {m.iconUrl || m.project?.iconUrl ? <img src={m.iconUrl || m.project?.iconUrl} alt="" /> : <div className="ov-mod-ph">{m.name.slice(0, 1).toUpperCase()}</div>}
            <div className="col" style={{ gap: 1, minWidth: 0 }}>
              <span className="small ellipsis" style={{ fontWeight: 600 }}>
                {m.name}
              </span>
              <span className="tiny muted ellipsis">{m.version || m.fileName}</span>
            </div>
            {!m.enabled && <span className="badge">{tr("désactivé")}</span>}
          </div>
        ))}
      </div>
      <div className="tiny muted">{tr("Consultation seule : activez ou retirez des mods depuis le launcher, une fois le jeu fermé.")}</div>
    </div>
  );
}

// ------------------------------------------------------------------ Serveurs

function ServersTab({ instanceId }: { instanceId: string }) {
  const { servers, status, error, refresh } = useServers(instanceId);
  if (!servers) return <div className="muted small">{tr("Chargement…")}</div>;
  if (!servers.length)
    return (
      <div className="ov-empty">
        <Globe size={28} />
        <b>{tr("Aucun serveur enregistré")}</b>
        <span className="small muted">{tr("Les serveurs ajoutés dans l'écran Multijoueur du jeu apparaissent ici avec leur état en direct.")}</span>
      </div>
    );
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 10 }}>
        <span className="small muted" style={{ flex: 1 }}>
          {servers.length} {tr("serveur")}{servers.length > 1 ? 's' : ''} · {Object.values(status).filter((s) => s.online).length} {tr("en ligne")}
        </span>
        <button className="btn sm ghost" onClick={refresh}>
          <RefreshCw size={14} /> {tr("Actualiser")}
        </button>
      </div>
      {error && <div className="callout err">{error}</div>}
      <div className="srv-list">
        {servers.map((s, i) => (
          <ServerRow key={`${i}:${s.ip}`} server={s} status={status[s.ip]} actions={<CopyAddress ip={s.ip} />} />
        ))}
      </div>
      <div className="tiny muted">{tr("Pour rejoindre un serveur : écran Multijoueur du jeu, ou bouton « Jouer » de l'onglet Serveurs du launcher (jeu fermé).")}</div>
    </div>
  );
}

// ------------------------------------------------------------------ Notes

function NotesTab({ instanceId }: { instanceId: string }) {
  const [text, setText] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef('');
  useEffect(() => {
    api.overlay.notes(instanceId).then((t) => {
      latest.current = t;
      setText(t);
    });
  }, [instanceId]);
  const save = useCallback(
    (v: string) => {
      setState('saving');
      api.overlay
        .saveNotes(instanceId, v)
        .then(() => setState('saved'))
        .catch(() => setState('error'));
    },
    [instanceId],
  );
  // Enregistre aussi à la fermeture du menu
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (text !== null) void api.overlay.saveNotes(instanceId, latest.current).catch(() => {});
    },
    [instanceId, text === null], // eslint-disable-line react-hooks/exhaustive-deps
  );
  if (text === null) return <div className="muted small">{tr("Chargement…")}</div>;
  return (
    <div className="col" style={{ gap: 8, height: '100%' }}>
      <textarea
        className="input ov-notes"
        value={text}
        autoFocus
        spellCheck={false}
        placeholder={tr("Coordonnées, idées de construction, objectifs…\nCes notes sont propres à cette instance.")}
        onChange={(e) => {
          const v = e.target.value;
          setText(v);
          latest.current = v;
          clearTimeout(timer.current);
          timer.current = setTimeout(() => save(v), 600);
        }}
      />
      <div className="tiny muted">{state === 'saving' ? tr("Enregistrement…") : state === 'saved' ? tr("Enregistré") : state === 'error' ? tr("Échec de l’enregistrement") : tr("Enregistrement automatique")}</div>
    </div>
  );
}
