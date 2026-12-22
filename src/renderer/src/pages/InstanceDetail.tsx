import { useEffect, useState } from 'react';
import { ArrowLeft, Calendar, Clock, FolderOpen, Globe, MoreHorizontal, PackageOpen, Play, Rocket, Server, Square, Star } from 'lucide-react';
import type { InstanceView } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, toast, useStore } from '../lib/store';
import { InstanceCover } from '../components/Stone';
import { cx, formatDate, formatPlayTime, LOADER_LABEL, loaderVersionLabel, timeAgo } from '../lib/format';
import { InstanceIcon } from '../components/visuals';
import { InstanceTaskBar, launchOrStop } from '../components/layout';
import { Check, Modal, openMenu, Segmented, Spinner } from '../components/ui';
import { instanceMenu } from './Instances';
import { ContentTab, InstanceSettings, LogsTab, WorldsTab } from './InstanceTabs';
import { ModIssues, UndoAfterCrash } from '../components/ModRepair';
import { ScreenshotsTab } from '../components/Screenshots';
import { ServersManager } from '../components/servers';
import { launchChecked } from '../components/ModCheck';

import { tr } from '../lib/i18n';
export default function InstanceDetail({ id, tab }: { id: string; tab?: string }) {
  const inst = useStore((s) => s.instances.find((i) => i.id === id));
  const game = useStore((s) => s.games[id]);
  const navigate = useStore((s) => s.navigate);
  const [current, setCurrent] = useState(tab || 'content');
  const [exporting, setExporting] = useState(false);
  const [serverOpen, setServerOpen] = useState(false);

  useEffect(() => setCurrent(tab || 'content'), [id, tab]);
  // Après un plantage, on affiche directement les journaux.
  useEffect(() => {
    if (game?.crashed && !game.running) setCurrent('logs');
  }, [game?.crashed, game?.running]);

  if (!inst) {
    return (
      <div className="page-inner">
        <button className="btn ghost" onClick={() => navigate({ page: 'instances' })}>
          <ArrowLeft size={16} /> {tr("Retour")}
        </button>
        <div className="muted" style={{ padding: 30 }}>{tr("Instance introuvable.")}</div>
      </div>
    );
  }

  return (
    <div className="page-inner">
      <div className="inst-header">
        <InstanceCover inst={inst} width={1240} height={170} cell={72} />
        <InstanceIcon inst={inst} size={84} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="row" style={{ gap: 10 }}>
            <h1 className="ellipsis">{inst.name}</h1>
            <button className="icon-btn" title={inst.favorite ? tr("Retirer des favoris") : tr("Ajouter aux favoris")} onClick={() => api.instances.update(inst.id, { favorite: !inst.favorite })}>
              <Star size={18} className={inst.favorite ? 'fav-star' : ''} fill={inst.favorite ? 'currentColor' : 'none'} />
            </button>
          </div>
          <div className="row wrap" style={{ gap: 6 }}>
            <span className="badge">{tr("Minecraft")} {inst.gameVersion}</span>
            <span className={`badge loader loader-${inst.loader}`}>
              {LOADER_LABEL[inst.loader]} {loaderVersionLabel(inst.loader, inst.loaderVersion)}
            </span>
            {inst.modpack?.name && (
              <span className="badge accent">
                <PackageOpen size={12} /> {inst.modpack.name} {inst.modpack.versionNumber}
              </span>
            )}
            {!inst.installed && <span className="badge warning">{tr("Fichiers à installer")}</span>}
            {inst.running && (
              <span className="badge success">
                <span className="running-dot" style={{ width: 6, height: 6 }} /> {tr("En cours d’exécution")}
              </span>
            )}
          </div>
          <div className="facts">
            <span><Clock size={14} /> {formatPlayTime(inst.playTime)}</span>
            <span><Rocket size={14} /> {inst.launchCount || 0} {tr("lancement")}{(inst.launchCount || 0) > 1 ? 's' : ''}</span>
            <span><Calendar size={14} /> {inst.lastPlayed ? tr("Joué {0}", timeAgo(inst.lastPlayed)) : tr("Créée le {0}", formatDate(inst.created))}</span>
          </div>
        </div>
        <div className="row">
          <button className="btn icon" title={tr("Ouvrir le dossier")} onClick={() => api.instances.openFolder(inst.id)}>
            <FolderOpen size={18} />
          </button>
          <button className="btn icon" title={tr("Rejoindre un serveur")} onClick={() => setServerOpen(true)} disabled={inst.running}>
            <Server size={18} />
          </button>
          <button className="btn icon" onClick={(e) => openMenu(e, instanceMenu(inst, () => setExporting(true)))}>
            <MoreHorizontal size={18} />
          </button>
          <button className={cx('btn xl', inst.running ? 'stop' : 'play')} onClick={() => launchOrStop(inst)} style={{ minWidth: 150 }}>
            {inst.running ? <Square size={15} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
            {inst.running ? tr("Arrêter") : tr("Jouer")}
          </button>
        </div>
      </div>
      <InstanceTaskBar id={inst.id} />
      {game?.crashed && !game.running && current !== 'logs' && (
        <div className="callout err" style={{ marginBottom: 16, cursor: 'pointer' }} onClick={() => setCurrent('logs')}>
          <span>
            <b>{tr("Le jeu s’est arrêté de manière inattendue.")}</b> {game.diagnosis?.[0]} {tr("— voir les journaux.")}
          </span>
        </div>
      )}
      <ModIssues inst={inst} />
      <UndoAfterCrash inst={inst} />
      <div className="tabs">
        {[
          ['content', tr("Contenu")],
          ['worlds', tr("Mondes")],
          ['shots', tr("Captures")],
          ['servers', tr("Serveurs")],
          ['logs', tr("Journaux")],
          ['settings', tr("Paramètres")],
        ].map(([k, label]) => (
          <button key={k} className={cx(current === k && 'active')} onClick={() => setCurrent(k)}>
            {label}
            {k === 'logs' && inst.running && <span className="running-dot" style={{ width: 6, height: 6 }} />}
          </button>
        ))}
      </div>
      {current === 'content' && <ContentTab inst={inst} />}
      {current === 'worlds' && <WorldsTab inst={inst} />}
      {current === 'shots' && <ScreenshotsTab inst={inst} />}
      {current === 'servers' && (
        <div className="card pad">
          <ServersManager
            instanceId={inst.id}
            running={inst.running}
            onPlay={(ip) => launchChecked(inst.id, { server: ip })}
          />
        </div>
      )}
      {current === 'logs' && <LogsTab inst={inst} />}
      {current === 'settings' && <InstanceSettings inst={inst} onExport={() => setExporting(true)} />}
      {exporting && <ExportModal inst={inst} onClose={() => setExporting(false)} />}
      {serverOpen && <ServerModal inst={inst} onClose={() => setServerOpen(false)} />}
    </div>
  );
}

function ServerModal({ inst, onClose }: { inst: InstanceView; onClose: () => void }) {
  const [addr, setAddr] = useState(localStorage.getItem(`server:${inst.id}`) || '');
  const join = () => {
    if (!addr.trim()) return;
    localStorage.setItem(`server:${inst.id}`, addr.trim());
    onClose();
    launchChecked(inst.id, { server: addr.trim() });
  };
  return (
    <Modal
      title={tr("Lancer et rejoindre un serveur")}
      icon={<Globe size={19} />}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>{tr("Annuler")}</button>
          <button className="btn play" onClick={join} disabled={!addr.trim()}>
            <Play size={16} fill="currentColor" /> {tr("Jouer")}
          </button>
        </>
      }
    >
      <div className="field">
        <label>{tr("Adresse du serveur")}</label>
        <input className="input" placeholder={tr("play.exemple.fr ou 192.168.1.20:25565")} value={addr} onChange={(e) => setAddr(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && join()} autoFocus />
        <div className="hint">{tr("Minecraft se connecte directement au serveur au démarrage (Quick Play sur les versions récentes).")}</div>
      </div>
    </Modal>
  );
}

export function ExportModal({ inst, onClose }: { inst: InstanceView; onClose: () => void }) {
  const [format, setFormat] = useState<'mrpack' | 'zip'>('mrpack');
  const [entries, setEntries] = useState<{ name: string; dir: boolean; default: boolean }[] | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [version, setVersion] = useState('1.0.0');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.instances.exportEntries(inst.id).then((e) => {
      setEntries(e);
      setSel(new Set(e.filter((x) => x.default).map((x) => x.name)));
    });
  }, [inst.id]);
  useEffect(() => {
    if (!entries) return;
    if (format === 'zip') setSel(new Set(entries.map((x) => x.name)));
    else setSel(new Set(entries.filter((x) => x.default).map((x) => x.name)));
  }, [format]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async () => {
    const ext = format === 'mrpack' ? 'mrpack' : 'zip';
    const target = await api.app.saveFile({
      title: tr("Exporter l’instance"),
      defaultPath: `${inst.name.replace(/[^\w\- .]/g, '_')}.${ext}`,
      filters: [{ name: format === 'mrpack' ? tr("Modpack Modrinth") : tr("Archive ZIP"), extensions: [ext] }],
    });
    if (!target) return;
    setBusy(true);
    const r = await attempt(() => api.instances.export(inst.id, { format, target, includes: [...sel], versionNumber: version }), tr("Exportation impossible"));
    setBusy(false);
    if (r) {
      toast({ type: 'success', title: tr("Exportation terminée"), message: r });
      api.app.showItem(r);
      onClose();
    }
  };
  return (
    <Modal
      title={tr("Exporter « {0} »", inst.name)}
      onClose={onClose}
      size="medium"
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>{tr("Annuler")}</button>
          <button className="btn primary" onClick={run} disabled={busy || !sel.size}>
            {busy ? <Spinner size={14} /> : <PackageOpen size={16} />} {tr("Exporter")}
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 16 }}>
        <Segmented
          value={format}
          onChange={setFormat}
          options={[
            { value: 'mrpack', label: tr("Modpack Modrinth (.mrpack)") },
            { value: 'zip', label: tr("Sauvegarde complète (.zip)") },
          ]}
        />
        <div className="callout">
          {format === 'mrpack'
            ? tr("Les mods disponibles sur Modrinth sont référencés par lien (fichier léger, partageable). Les autres fichiers sont inclus dans le dossier overrides.")
            : tr("Copie intégrale des éléments choisis, réimportable dans Lithavo sur un autre PC.")}
        </div>
        {format === 'mrpack' && (
          <div className="field">
            <label>{tr("Numéro de version du modpack")}</label>
            <input className="input" value={version} onChange={(e) => setVersion(e.target.value)} />
          </div>
        )}
        <div className="field">
          <label>{tr("Éléments à inclure")}</label>
          {!entries ? (
            <Spinner />
          ) : (
            <div className="grid-3">
              {entries.map((e) => (
                <Check
                  key={e.name}
                  on={sel.has(e.name)}
                  onChange={(v) => {
                    const n = new Set(sel);
                    v ? n.add(e.name) : n.delete(e.name);
                    setSel(n);
                  }}
                >
                  {e.name}
                  {e.dir ? '/' : ''}
                </Check>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
