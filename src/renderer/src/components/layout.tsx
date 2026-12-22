import { useMemo, useState } from 'react';
import { AlertTriangle, BarChart3, Boxes, Bug, CheckCircle2, Compass, Gem, Handshake, Home, Info, Play, Plus, Settings as Cog, Shirt, Square, Star, Users, X, XCircle } from 'lucide-react';
import { useStore, attempt } from '../lib/store';
import { api } from '../lib/api';
import { cx, formatSpeed, LOADER_LABEL } from '../lib/format';
import { InstanceIcon } from './visuals';
import { openMenu, Progress } from './ui';
import { BugReport } from './BugReport';
import { launchChecked } from './ModCheck';
import type { InstanceView } from '../../../shared/types';
import { LogoMark } from './LogoMark';

import { tr } from '../lib/i18n';
export function launchOrStop(inst: InstanceView) {
  if (inst.running) return attempt(() => api.instances.kill(inst.id), tr("Impossible d’arrêter le jeu"));
  return launchChecked(inst.id);
}

/** Rail de navigation : pages principales, puis instances favorites et récentes en un clic. */
export function Rail() {
  const route = useStore((s) => s.route);
  const navigate = useStore((s) => s.navigate);
  const instances = useStore((s) => s.instances);
  const setCreateOpen = useStore((s) => s.setCreateOpen);
  const requests = useStore((s) => s.friends?.received.length || 0);
  const role = useStore((s) => s.role);
  const [bugOpen, setBugOpen] = useState(false);

  const quick = useMemo(() => {
    const fav = instances.filter((i) => i.favorite);
    const recent = instances
      .filter((i) => !i.favorite)
      .sort((a, b) => (b.lastPlayed || b.created) - (a.lastPlayed || a.created))
      .slice(0, Math.max(0, 8 - fav.length));
    return [...fav, ...recent];
  }, [instances]);

  const nav = [
    { page: 'home', label: tr("Accueil"), icon: Home },
    { page: 'instances', label: tr("Instances"), icon: Boxes },
    { page: 'discover', label: tr("Découvrir"), icon: Compass },
    { page: 'skins', label: tr("Skins"), icon: Shirt },
    { page: 'cosmetics', label: tr("Boutique"), icon: Gem },
    { page: 'friends', label: tr("Amis"), icon: Users },
    { page: 'partners', label: tr("Partenaires"), icon: Handshake },
    { page: 'stats', label: tr("Activité"), icon: BarChart3 },
  ] as const;

  return (
    <aside className="rail">
      <div className="rail-brand">
        <LogoMark size={34} />
      </div>
      <nav className="rail-nav" aria-label={tr("Navigation principale")}>
        {nav.map((n) => {
          const on = route.page === n.page || (n.page === 'instances' && route.page === 'instance');
          return (
            <button key={n.page} className={cx('rail-item', on && 'active')} aria-current={on ? 'page' : undefined} onClick={() => navigate({ page: n.page })}>
              <n.icon size={20} strokeWidth={1.9} />
              {n.label}
              {n.page === 'friends' && requests > 0 && (
                <span className="count" aria-label={tr("{0} demande(s) d’ami", requests)}>
                  {requests}
                </span>
              )}
            </button>
          );
        })}
      </nav>
      <div className="rail-sep" aria-hidden />
      <div className="rail-instances">
        {quick.map((i) => (
          <button
            key={i.id}
            className={cx('rail-inst', route.page === 'instance' && route.id === i.id && 'active')}
            title={`${i.name}\n${i.gameVersion} · ${LOADER_LABEL[i.loader]}`}
            aria-label={i.name}
            onClick={() => navigate({ page: 'instance', id: i.id })}
            onContextMenu={(e) =>
              openMenu(e, [
                { label: i.running ? tr("Arrêter") : tr("Jouer"), icon: i.running ? <Square size={14} /> : <Play size={14} />, onClick: () => launchOrStop(i) },
                { label: i.favorite ? tr("Retirer des favoris") : tr("Épingler dans la barre"), icon: <Star size={14} />, onClick: () => void attempt(() => api.instances.update(i.id, { favorite: !i.favorite })) },
                { separator: true },
                { label: tr("Contenu"), icon: <Boxes size={14} />, onClick: () => navigate({ page: 'instance', id: i.id, tab: 'content' }) },
                { label: tr("Réglages de l’instance"), icon: <Cog size={14} />, onClick: () => navigate({ page: 'instance', id: i.id, tab: 'settings' }) },
              ])
            }
          >
            <InstanceIcon inst={i} size={38} />
            {i.running && <span className="running-dot" title={tr("En cours")} />}
          </button>
        ))}
        <button className="rail-add" title={tr("Nouvelle instance (Ctrl+N)")} aria-label={tr("Nouvelle instance")} onClick={() => setCreateOpen(true)}>
          <Plus size={18} />
        </button>
      </div>
      <div className="rail-foot">
        {role?.role && (
          <button className="rail-item" onClick={() => setBugOpen(true)} title={tr("Signaler un bug à l’équipe Lithavo")}>
            <Bug size={20} strokeWidth={1.9} />
            {tr("Signaler un bug")}
          </button>
        )}
        <button className={cx('rail-item', route.page === 'settings' && 'active')} onClick={() => navigate({ page: 'settings' })}>
          <Cog size={20} strokeWidth={1.9} />
          {tr("Paramètres")}
        </button>
      </div>
      {bugOpen && <BugReport onClose={() => setBugOpen(false)} />}
    </aside>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismiss);
  const navigate = useStore((s) => s.navigate);
  const icon = { success: CheckCircle2, error: XCircle, warning: AlertTriangle, info: Info };
  return (
    <div className="toasts">
      {toasts.map((t) => {
        const I = icon[t.type];
        return (
          <div key={t.id} className={cx('toast', t.type)}>
            <I size={19} className="ti" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="tt">{t.title}</div>
              {t.message && <div className="tm">{t.message}</div>}
              {t.action && (
                <button
                  className="btn sm ta"
                  onClick={() => {
                    dismiss(t.id);
                    navigate({ page: 'instance', id: t.action!.instanceId, tab: 'content' });
                  }}
                >
                  {t.action.label}
                </button>
              )}
            </div>
            <button className="icon-btn" style={{ width: 24, height: 24 }} onClick={() => dismiss(t.id)}>
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function TaskPanel() {
  const open = useStore((s) => s.taskPanel);
  const setOpen = useStore((s) => s.setTaskPanel);
  const tasks = useStore((s) => s.tasks);
  if (!open) return null;
  const list = Object.values(tasks).sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || b.startedAt - a.startedAt);
  return (
    <div className="task-pop">
      <div className="head">
        {tr("Téléchargements & tâches")}
        <div className="spacer" />
        <button className="btn ghost sm" onClick={() => api.tasks.clear()}>
          {tr("Effacer terminées")}
        </button>
        <button className="icon-btn" onClick={() => setOpen(false)}>
          <X size={16} />
        </button>
      </div>
      <div className="list">
        {list.length === 0 && <div className="faint small" style={{ padding: 16, textAlign: 'center' }}>{tr("Aucune tâche récente.")}</div>}
        {list.map((t) => (
          <div className="task" key={t.id}>
            <div className="row">
              <div className="t ellipsis" style={{ flex: 1 }}>
                {t.title}
              </div>
              {t.status === 'running' && t.cancellable && (
                <button className="icon-btn" title={tr("Annuler")} onClick={() => api.tasks.cancel(t.id)}>
                  <X size={14} />
                </button>
              )}
              {t.status === 'done' && <CheckCircle2 size={16} color="var(--success)" />}
              {t.status === 'error' && <XCircle size={16} color="var(--danger)" />}
              {t.status === 'cancelled' && <span className="badge">{tr("Annulée")}</span>}
            </div>
            <div className="d">
              {t.status === 'error' ? t.error : t.status === 'running' ? t.detail || tr("En cours…") : t.status === 'done' ? tr("Terminé") : ''}
              {t.status === 'running' && t.speed ? ` · ${formatSpeed(t.speed)}` : ''}
            </div>
            {t.status === 'running' && <Progress value={t.progress} thin />}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Barre de progression des tâches en cours pour une instance donnée. */
export function InstanceTaskBar({ id }: { id: string }) {
  const tasks = useStore((s) => s.tasks);
  const t = Object.values(tasks).find((x) => x.instanceId === id && x.status === 'running');
  if (!t) return null;
  return (
    <div className="card pad" style={{ marginBottom: 16 }}>
      <div className="row" style={{ marginBottom: 8 }}>
        <div className="spinner" />
        <b className="small">{t.title}</b>
        <span className="faint small ellipsis" style={{ flex: 1 }}>
          {t.detail}
        </span>
        {t.speed ? <span className="faint small">{formatSpeed(t.speed)}</span> : null}
        {t.cancellable && (
          <button className="btn ghost sm" onClick={() => api.tasks.cancel(t.id)}>
            {tr("Annuler")}
          </button>
        )}
      </div>
      <Progress value={t.progress} />
    </div>
  );
}
