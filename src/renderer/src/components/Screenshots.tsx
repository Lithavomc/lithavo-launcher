// Onglet « Captures » d'une instance : les images du dossier screenshots, sans avoir à lancer le jeu.
import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, FolderOpen, Image as ImageIcon, RefreshCw, Trash2, X } from 'lucide-react';
import type { InstanceView, ScreenshotInfo } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, toast } from '../lib/store';
import { formatBytes, formatDate, timeAgo } from '../lib/format';
import { confirmDialog, Empty, Spinner } from './ui';
import { tr } from '../lib/i18n';

/** Images affichées d'un coup : des centaines de captures en 4K prendraient beaucoup de mémoire. */
const PAGE = 48;

export function ScreenshotsTab({ inst }: { inst: InstanceView }) {
  const [shots, setShots] = useState<ScreenshotInfo[] | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => api.overlay.screenshots(inst.id).then(setShots).catch(() => setShots([])), [inst.id]);
  useEffect(() => {
    setShots(null);
    setLimit(PAGE);
    setOpen(null);
    load();
  }, [load]);
  // nouvelles captures : relues au retour sur le launcher et à la fin de la partie
  useEffect(() => {
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);
  useEffect(() => {
    load();
  }, [inst.running, load]);

  const index = shots?.findIndex((s) => s.name === open) ?? -1;
  const current = index >= 0 ? shots![index] : null;
  const go = useCallback(
    (d: number) => {
      const next = shots?.[index + d];
      if (next) setOpen(next.name);
    },
    [shots, index],
  );
  const copy = async (s: ScreenshotInfo) => {
    const ok = await attempt(() => api.overlay.copyScreenshot(inst.id, s.name).then(() => true), tr("Copie impossible"));
    if (ok) toast({ type: 'success', title: tr("Image copiée dans le presse-papiers") });
  };
  const trash = async (s: ScreenshotInfo) => {
    if (!(await confirmDialog({ title: tr("Supprimer cette capture ?"), message: tr("{0} sera déplacé vers la Corbeille.", s.name), confirm: tr("Supprimer"), danger: true }))) return;
    const next = shots?.[index + 1] || shots?.[index - 1];
    await attempt(() => api.overlay.trashScreenshot(inst.id, s.name), tr("Suppression impossible"));
    setOpen(next?.name ?? null);
    load();
  };

  // flèches du clavier et Échap dans la visionneuse
  useEffect(() => {
    if (!current) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'Escape' && !document.querySelector('.modal')) setOpen(null);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [current, go]);

  if (!shots) return <Spinner />;
  if (!shots.length)
    return (
      <div className="card list-card">
        <Empty
          icon={<ImageIcon size={28} />}
          title={tr("Aucune capture pour l'instant")}
          action={
            <button className="btn" onClick={() => api.instances.openFolder(inst.id, 'screenshots')}>
              <FolderOpen size={16} /> {tr("Ouvrir le dossier")}
            </button>
          }
        >
          {tr("Appuyez sur")} <span className="kbd">{tr("F2")}</span> {tr("en jeu : vos captures apparaîtront ici.")}
        </Empty>
      </div>
    );

  const total = shots.reduce((n, s) => n + s.size, 0);
  return (
    <>
      <div className="toolbar">
        <span className="small muted">
          {shots.length > 1 ? tr("{0} captures", shots.length) : tr("1 capture")} · {formatBytes(total)}
        </span>
        <div className="spacer" />
        <button className="btn icon" title={tr("Actualiser")} onClick={load}>
          <RefreshCw size={15} />
        </button>
        <button className="btn" onClick={() => api.instances.openFolder(inst.id, 'screenshots')}>
          <FolderOpen size={16} /> {tr("Ouvrir le dossier")}
        </button>
      </div>
      <div className="ov-shots shots-page">
        {shots.slice(0, limit).map((s) => (
          <button key={s.name} className="ov-shot" onClick={() => setOpen(s.name)} title={`${s.name} · ${formatDate(s.modified)}`}>
            <img src={s.url} alt={s.name} loading="lazy" decoding="async" />
            <span className="tiny">{timeAgo(s.modified)}</span>
          </button>
        ))}
      </div>
      {shots.length > limit && (
        <div className="row" style={{ justifyContent: 'center', marginTop: 16 }}>
          <button className="btn" onClick={() => setLimit(limit + PAGE)}>
            {tr("Afficher plus")} ({shots.length - limit})
          </button>
        </div>
      )}
      {current && (
        <div className="ov-lightbox" onMouseDown={(e) => e.target === e.currentTarget && setOpen(null)}>
          <img src={current.url} alt={current.name} />
          <div className="ov-lightbox-bar">
            <button className="icon-btn" disabled={index <= 0} onClick={() => go(-1)} title={tr("Capture précédente")}>
              <ChevronLeft size={18} />
            </button>
            <button className="icon-btn" disabled={index >= shots.length - 1} onClick={() => go(1)} title={tr("Capture suivante")}>
              <ChevronRight size={18} />
            </button>
            <span className="small ellipsis">
              {formatDate(current.modified)} · {current.name} · {formatBytes(current.size)}
            </span>
            <div className="spacer" />
            <button className="btn sm" onClick={() => copy(current)}>
              <Copy size={14} /> {tr("Copier")}
            </button>
            <button className="btn sm" onClick={() => api.overlay.showScreenshot(inst.id, current.name)}>
              <FolderOpen size={14} /> {tr("Afficher")}
            </button>
            <button className="btn sm danger" onClick={() => trash(current)}>
              <Trash2 size={14} /> {tr("Supprimer")}
            </button>
            <button className="icon-btn" onClick={() => setOpen(null)} title={tr("Fermer")}>
              <X size={16} />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
