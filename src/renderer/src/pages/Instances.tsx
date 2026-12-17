import { useMemo, useState } from 'react';
import { Boxes, Clock, Copy, FolderOpen, LayoutGrid, Link2, List, MoreHorizontal, Play, Plus, Search, Square, Star, Trash2, Upload, Wrench, PackageOpen, MonitorUp } from 'lucide-react';
import type { InstanceView, Loader } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, navigate, toast, useStore } from '../lib/store';
import { cx, formatPlayTime, LOADER_LABEL, loaderVersionLabel, timeAgo } from '../lib/format';
import { InstanceIcon } from '../components/visuals';
import { InstanceCover } from '../components/Stone';
import { confirmDialog, Empty, openMenu, Progress, Segmented, type MenuItem } from '../components/ui';
import { launchOrStop } from '../components/layout';
import { ExportModal } from './InstanceDetail';

import { LOCALE, tr } from '../lib/i18n';
export function instanceMenu(i: InstanceView, setExport?: (i: InstanceView) => void): MenuItem[] {
  const share = () => useStore.setState({ sharing: i.id });
  return [
    { label: i.running ? tr("Arrêter") : tr("Jouer"), icon: i.running ? <Square size={15} /> : <Play size={15} />, onClick: () => launchOrStop(i) },
    { label: i.favorite ? tr("Retirer des favoris") : tr("Ajouter aux favoris"), icon: <Star size={15} />, onClick: () => api.instances.update(i.id, { favorite: !i.favorite }) },
    { label: tr("Ouvrir le dossier"), icon: <FolderOpen size={15} />, onClick: () => api.instances.openFolder(i.id) },
    ...(window.lithavo.platform === 'win32'
      ? [
          {
            label: tr("Créer un raccourci sur le Bureau"),
            icon: <MonitorUp size={15} />,
            onClick: () =>
              attempt(async () => {
                await api.instances.desktopShortcut(i.id);
                toast({ type: 'success', title: tr("Raccourci créé sur le Bureau"), message: tr("Double-cliquez dessus pour lancer directement « {0} ».", i.name) });
              }, tr("Création du raccourci impossible")),
          },
        ]
      : []),
    { separator: true },
    { label: tr("Dupliquer"), icon: <Copy size={15} />, onClick: () => attempt(() => api.instances.duplicate(i.id), tr("Duplication impossible")) },
    { label: tr("Partager avec un code…"), icon: <Link2 size={15} />, onClick: share },
    ...(setExport ? [{ label: tr("Exporter…"), icon: <PackageOpen size={15} />, onClick: () => setExport(i) }] : []),
    { label: tr("Réparer les fichiers"), icon: <Wrench size={15} />, onClick: () => attempt(() => api.instances.install(i.id, 'hash'), tr("Réparation impossible")) },
    { separator: true },
    {
      label: tr("Supprimer"),
      icon: <Trash2 size={15} />,
      danger: true,
      onClick: async () => {
        if (
          await confirmDialog({
            title: tr("Supprimer « {0} » ?", i.name),
            message: tr("Le dossier de l’instance (mondes, mods, configuration) sera déplacé vers la Corbeille de Windows."),
            confirm: tr("Supprimer"),
            danger: true,
          })
        ) {
          const ok = await attempt(() => api.instances.delete(i.id), tr("Suppression impossible"));
          if (ok !== undefined) toast({ type: 'success', title: tr("Instance supprimée"), message: tr("{0} a été placée dans la Corbeille.", i.name) });
        }
      },
    },
  ];
}

export default function Instances() {
  const instances = useStore((s) => s.instances);
  const settings = useStore((s) => s.settings);
  const saveSettings = useStore((s) => s.saveSettings);
  const tasks = useStore((s) => s.tasks);
  const setCreateOpen = useStore((s) => s.setCreateOpen);
  const [q, setQ] = useState('');
  const [loader, setLoader] = useState<'all' | Loader>('all');
  const [exporting, setExporting] = useState<InstanceView | null>(null);
  const view = settings?.instanceView || 'grid';
  const sort = settings?.instanceSort || 'lastPlayed';

  const list = useMemo(() => {
    let l = instances.filter((i) => (loader === 'all' || i.loader === loader) && (!q || i.name.toLowerCase().includes(q.toLowerCase()) || i.gameVersion.includes(q)));
    l = [...l].sort((a, b) => {
      if (!!b.favorite !== !!a.favorite) return Number(!!b.favorite) - Number(!!a.favorite);
      switch (sort) {
        case 'name':
          return a.name.localeCompare(b.name, LOCALE);
        case 'version':
          return b.gameVersion.localeCompare(a.gameVersion, LOCALE, { numeric: true });
        case 'created':
          return b.created - a.created;
        default:
          return (b.lastPlayed || 0) - (a.lastPlayed || 0) || b.created - a.created;
      }
    });
    return l;
  }, [instances, q, loader, sort]);

  const busyTask = (id: string) => Object.values(tasks).find((t) => t.instanceId === id && t.status === 'running');

  const importFile = async () => {
    const f = (await api.app.pickFiles({ title: tr("Importer"), filters: [{ name: tr("Modpacks"), extensions: ['mrpack', 'zip'] }] }))[0];
    if (!f) return;
    toast({ type: 'info', title: tr("Import en cours"), message: f.split(/[\\/]/).pop() });
    const inst = await attempt(() => api.instances.import(f), tr("Import impossible"));
    if (inst) navigate({ page: 'instance', id: inst.id });
  };

  return (
    <div className="page-inner">
      <div className="page-head">
        <div>
          <h1 className="page-title">{tr("Instances")}</h1>
          <div className="page-sub">{tr("Chaque instance a ses propres mods, mondes et réglages.")}</div>
        </div>
        <div className="spacer" />
        <button className="btn" onClick={importFile}>
          <Upload size={16} /> {tr("Importer")}
        </button>
        <button className="btn primary" onClick={() => setCreateOpen(true)}>
          <Plus size={16} /> {tr("Nouvelle instance")}
        </button>
      </div>
      <div className="toolbar">
        <div className="search" style={{ width: 260 }}>
          <Search size={15} />
          <input className="input" placeholder={tr("Rechercher une instance")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Segmented
          value={loader}
          onChange={setLoader}
          options={[{ value: 'all', label: tr("Toutes") }, ...(['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'] as Loader[]).map((l) => ({ value: l, label: LOADER_LABEL[l] }))]}
        />
        <div className="spacer" />
        <select className="select" value={sort} onChange={(e) => saveSettings({ instanceSort: e.target.value as any })}>
          <option value="lastPlayed">{tr("Dernière partie")}</option>
          <option value="name">{tr("Nom")}</option>
          <option value="version">{tr("Version")}</option>
          <option value="created">{tr("Date de création")}</option>
        </select>
        <Segmented
          value={view}
          onChange={(v) => saveSettings({ instanceView: v })}
          options={[
            { value: 'grid', label: <LayoutGrid size={15} /> },
            { value: 'list', label: <List size={15} /> },
          ]}
        />
      </div>

      {instances.length === 0 ? (
        <Empty
          icon={<Boxes size={28} />}
          title={tr("Aucune instance")}
          action={
            <button className="btn primary lg" onClick={() => setCreateOpen(true)}>
              <Plus size={18} /> {tr("Créer ma première instance")}
            </button>
          }
        >
          {tr("Une instance est une installation de Minecraft indépendante : choisissez une version, un loader (Fabric, Forge…) et ajoutez vos mods.")}
        </Empty>
      ) : list.length === 0 ? (
        <div className="muted" style={{ padding: 30, textAlign: 'center' }}>{tr("Aucune instance ne correspond à la recherche.")}</div>
      ) : view === 'grid' ? (
        <div className="inst-grid">
          {list.map((i, idx) => {
            const t = busyTask(i.id);
            return (
              <div
                key={i.id}
                className="card inst-card"
                style={{ animationDelay: `${Math.min(idx, 12) * 25}ms` }}
                onClick={() => navigate({ page: 'instance', id: i.id })}
                onContextMenu={(e) => openMenu(e, instanceMenu(i, setExporting))}
              >
                <InstanceCover inst={i} />
                <div className="top">
                  <InstanceIcon inst={i} size={56} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="name">{i.name}</div>
                    <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                      <span className="badge">{i.gameVersion}</span>
                      <span className={`badge loader loader-${i.loader}`}>{LOADER_LABEL[i.loader]}</span>
                    </div>
                  </div>
                  <button className="icon-btn" onClick={(e) => openMenu(e, instanceMenu(i, setExporting))}>
                    <MoreHorizontal size={17} />
                  </button>
                </div>
                {t ? (
                  <div>
                    <div className="tiny faint ellipsis" style={{ marginBottom: 6 }}>{t.detail || t.title}</div>
                    <Progress value={t.progress} thin />
                  </div>
                ) : (
                  <div className="foot">
                    {i.favorite && <Star size={13} className="fav-star" fill="currentColor" />}
                    {i.running ? (
                      <span className="row" style={{ gap: 6, color: 'var(--success)' }}>
                        <span className="running-dot" /> {tr("En cours")}
                      </span>
                    ) : (
                      <>
                        <Clock size={12} /> {formatPlayTime(i.playTime)}
                        {i.lastPlayed ? <span>· {timeAgo(i.lastPlayed)}</span> : null}
                      </>
                    )}
                  </div>
                )}
                <button
                  className={cx('icon-btn play-fab', i.running ? 'round-stop' : 'round-play')}
                  style={{ width: 38, height: 38 }}
                  title={i.running ? tr("Arrêter") : tr("Jouer")}
                  onClick={(e) => {
                    e.stopPropagation();
                    launchOrStop(i);
                  }}
                >
                  {i.running ? <Square size={14} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="inst-list">
          {list.map((i) => {
            const t = busyTask(i.id);
            return (
              <div key={i.id} className="card inst-row" onClick={() => navigate({ page: 'instance', id: i.id })} onContextMenu={(e) => openMenu(e, instanceMenu(i, setExporting))}>
                <InstanceIcon inst={i} size={40} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <b className="ellipsis">{i.name}</b>
                    {i.favorite && <Star size={13} className="fav-star" fill="currentColor" />}
                    {i.running && <span className="running-dot" />}
                  </div>
                  {t ? <Progress value={t.progress} thin /> : <div className="tiny faint">{i.modpack?.name ? tr("Modpack {0}", i.modpack.name) : tr("Créée {0}", timeAgo(i.created))}</div>}
                </div>
                <span className="badge" style={{ width: 70, justifyContent: 'center' }}>{i.gameVersion}</span>
                <span className={`badge loader loader-${i.loader}`} style={{ width: 150, justifyContent: 'center' }}>
                  {LOADER_LABEL[i.loader]} {loaderVersionLabel(i.loader, i.loaderVersion)}
                </span>
                <span className="small faint" style={{ width: 90, textAlign: 'right' }}>{formatPlayTime(i.playTime)}</span>
                <span className="small faint" style={{ width: 110, textAlign: 'right' }}>{i.lastPlayed ? timeAgo(i.lastPlayed) : '—'}</span>
                <button
                  className={cx('icon-btn', i.running ? 'round-stop' : 'round-play')}
                  onClick={(e) => {
                    e.stopPropagation();
                    launchOrStop(i);
                  }}
                >
                  {i.running ? <Square size={11} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
                </button>
                <button className="icon-btn" onClick={(e) => openMenu(e, instanceMenu(i, setExporting))}>
                  <MoreHorizontal size={17} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {exporting && <ExportModal inst={exporting} onClose={() => setExporting(null)} />}
    </div>
  );
}
