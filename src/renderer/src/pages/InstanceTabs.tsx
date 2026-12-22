import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArchiveRestore, ArrowUpCircle, Copy, Cpu, Download, ExternalLink, FileText, FolderOpen, Gauge, Globe, ImagePlus, Link2, MemoryStick, PackageOpen, Plus, RefreshCw, Save,
  Search, ShieldCheck, Trash2, Upload, Wrench, Zap, Eraser, ArrowDownToLine, Layers, Sparkles, History, Pin,
} from 'lucide-react';
import { ProfilesModal, SelectionsModal } from '../components/ModTools';
import { RollbackModal } from '../components/ModRepair';
import type { ContentKind, InstanceView, JavaInstall, JvmProfile, LocalContent, LogLine, OptimizationSuggestion, ProjectVersion, WorldInfo, Loader } from '../../../shared/types';
import { api, on } from '../lib/api';
import { attempt, navigate, toast, useStore } from '../lib/store';
import { cx, formatBytes, formatDate, LOADER_LABEL, loaderVersionLabel, timeAgo } from '../lib/format';
import { InstanceIcon, PRESET_KEYS, RemoteIcon } from '../components/visuals';
import { Check, confirmDialog, Empty, Modal, RangeSlider, Segmented, SettingRow, Spinner, Switch } from '../components/ui';
import { LoaderPicker, useLoaderVersions, useVersionChoices } from '../components/CreateInstance';

import { LOCALE, tr } from '../lib/i18n';
// ============================================================ Contenu

const KIND_LABEL: Record<ContentKind, string> = { mods: tr("Mods"), resourcepacks: tr("Packs de ressources"), shaderpacks: tr("Shaders") };
const KIND_TYPE = { mods: 'mod', resourcepacks: 'resourcepack', shaderpacks: 'shader' } as const;

/** Recharge une liste quand une tâche de l'instance se termine. */
function useTaskDone(instanceId: string, cb: () => void) {
  const tasks = useStore((s) => s.tasks);
  const doneCount = useMemo(() => Object.values(tasks).filter((t) => t.instanceId === instanceId && t.status === 'done').length, [tasks, instanceId]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    cb();
  }, [doneCount]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function ContentTab({ inst }: { inst: InstanceView }) {
  const [kind, setKind] = useState<ContentKind>(inst.loader === 'vanilla' ? 'resourcepacks' : 'mods');
  const [items, setItems] = useState<LocalContent[] | null>(null);
  const [q, setQ] = useState('');
  const [checking, setChecking] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [selections, setSelections] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [rollback, setRollback] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [profile, setProfile] = useState<{ name: string; matches: boolean } | null>(null);
  const loadProfile = () =>
    api.profiles
      .list(inst.id)
      .then((r) => {
        const a = r.profiles.find((p) => p.active);
        setProfile(a ? { name: a.name, matches: a.matches } : null);
      })
      .catch(() => setProfile(null));
  const [drag, setDrag] = useState(false);

  const load = async (withUpdates = false) => {
    api.content.history(inst.id, kind).then((b) => setCanUndo(b.length > 0)).catch(() => setCanUndo(false));
    try {
      const r = withUpdates ? await api.content.checkUpdates(inst.id, kind) : await api.content.list(inst.id, kind);
      setItems((prev) => {
        if (withUpdates || !prev) return r;
        // conserver les informations de mise à jour déjà connues
        const up = new Map(prev.filter((p) => p.update || p.held).map((p) => [p.fileName, p]));
        return r.map((x) => (up.has(x.fileName) ? { ...x, update: up.get(x.fileName)!.update, held: up.get(x.fileName)!.held } : x));
      });
    } catch (e) {
      toast({ type: 'error', title: tr("Lecture du contenu impossible"), message: (e as Error).message });
      setItems((prev) => prev || []);
    }
  };
  useEffect(() => {
    setItems(null);
    load();
    if (kind === 'mods') loadProfile();
  }, [inst.id, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  useTaskDone(inst.id, () => load());

  const shown = (items || []).filter((i) => !q || i.name.toLowerCase().includes(q.toLowerCase()) || i.fileName.toLowerCase().includes(q.toLowerCase()));
  const updates = (items || []).filter((i) => i.update);

  const toggle = async (it: LocalContent) => {
    setItems((l) => l?.map((x) => (x.fileName === it.fileName ? { ...x, enabled: !x.enabled, fileName: x.enabled ? `${x.fileName}.disabled` : x.fileName.replace(/\.disabled$/, '') } : x)) || null);
    await attempt(() => api.content.toggle(inst.id, kind, it.fileName, !it.enabled), tr("Modification impossible"));
    if (kind === 'mods') loadProfile();
  };
  const remove = async (it: LocalContent) => {
    if (!(await confirmDialog({ title: tr("Supprimer {0} ?", it.name), message: tr("{0} sera déplacé vers la Corbeille.", it.fileName), confirm: tr("Supprimer"), danger: true }))) return;
    await attempt(() => api.content.remove(inst.id, kind, [it.fileName]), tr("Suppression impossible"));
    load();
  };
  const check = async () => {
    setChecking(true);
    await load(true);
    setChecking(false);
  };
  useEffect(() => {
    if (items && items.length && updates.length === 0 && checking === false) return;
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps
  const updateAll = async (list = updates) => {
    await attempt(() => api.content.update(inst.id, kind, list.map((u) => ({ fileName: u.fileName, versionId: u.update!.versionId }))), tr("Mise à jour impossible"));
    load(true);
  };
  const addFiles = async (paths?: string[]) => {
    const files =
      paths ||
      (await api.app.pickFiles({
        title: tr("Ajouter des {0}", KIND_LABEL[kind].toLowerCase()),
        multi: true,
        filters: [{ name: KIND_LABEL[kind], extensions: kind === 'mods' ? ['jar'] : ['zip'] }],
      }));
    if (!files.length) return;
    await attempt(() => api.content.add(inst.id, kind, files), tr("Ajout impossible"));
    toast({ type: 'success', title: tr("{0} fichier(s) ajouté(s)", files.length) });
    load();
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        const paths = [...e.dataTransfer.files].map((f) => window.lithavo.pathForFile(f)).filter((p) => /\.(jar|zip)$/i.test(p));
        if (paths.length) addFiles(paths);
      }}
    >
      <div className="toolbar">
        <Segmented
          value={kind}
          onChange={setKind}
          options={(['mods', 'resourcepacks', 'shaderpacks'] as ContentKind[]).map((k) => ({ value: k, label: KIND_LABEL[k], disabled: k === 'mods' && inst.loader === 'vanilla' }))}
        />
        <div className="search" style={{ width: 180 }}>
          <Search size={15} />
          <input className="input" placeholder={tr("Filtrer")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="spacer" />
        {kind === 'mods' && (
          <button
            className="btn icon"
            title={tr("Vérifier les mods : doublons, compatibilité, dépendances et analyse de sécurité")}
            disabled={verifying || !items?.length}
            onClick={async () => {
              setVerifying(true);
              const report = await attempt(() => api.mods.check(inst.id), tr("Vérification impossible"));
              setVerifying(false);
              if (report) useStore.getState().setModCheck({ report });
            }}
          >
            {verifying ? <Spinner size={14} /> : <ShieldCheck size={16} />}
          </button>
        )}
        {kind === 'mods' && (
          <button
            className="btn"
            title={tr("Enregistrer et changer d’ensemble de mods activés")}
            onClick={() => setProfilesOpen(true)}
            disabled={!items}
          >
            <Layers size={16} /> {profile ? <span className="ellipsis" style={{ maxWidth: 140 }}>{profile.name}{profile.matches ? '' : tr(" (modifié)")}</span> : tr("Profils")}
          </button>
        )}
        {inst.loader !== 'vanilla' && (
          <button className="btn" title={tr("Performances, confort et shaders : mods reconnus, vérifiés pour cette instance")} onClick={() => setSelections(true)}>
            <Sparkles size={16} /> {tr("Sélections")}
          </button>
        )}
        {canUndo && (
          <button className="btn icon" title={tr("Versions précédentes : annuler une mise à jour")} onClick={() => setRollback(true)}>
            <History size={16} />
          </button>
        )}
        <button className="btn icon" title={tr("Rechercher les mises à jour")} onClick={check} disabled={checking || !items?.length}>
          {checking ? <Spinner size={14} /> : <RefreshCw size={15} />}
        </button>
        <button className="btn icon" title={tr("Ajouter depuis un fichier (ou glisser-déposer)")} onClick={() => addFiles()}>
          <Upload size={15} />
        </button>
        <button className="btn primary" onClick={() => navigate({ page: 'discover', type: KIND_TYPE[kind], instanceId: inst.id })}>
          <Plus size={16} /> {tr("Ajouter")}
        </button>
      </div>

      {inst.loader === 'vanilla' && kind !== 'mods' && (
        <div className="callout" style={{ marginBottom: 14 }}>
          <Zap size={16} />
          <span>
            {tr("Pour installer des mods, choisissez un loader (Fabric, NeoForge…) dans l’onglet")} <b>{tr("Paramètres")}</b> {tr("de l’instance.")}
          </span>
        </div>
      )}
      {updates.length > 0 && (
        <div className="callout ok" style={{ marginBottom: 14, alignItems: 'center' }}>
          <ArrowUpCircle size={16} color="var(--success)" />
          <span style={{ flex: 1 }}>
            {updates.length} {tr("mise")}{updates.length > 1 ? 's' : ''} {tr("à jour disponible")}{updates.length > 1 ? 's' : ''} {tr("(versions compatibles avec")} {inst.gameVersion}).
          </span>
          <button className="btn sm success" onClick={() => updateAll()}>
            {tr("Tout mettre à jour")}
          </button>
        </div>
      )}

      <div className={cx('card list-card', drag && 'dropzone-active')}>
        {items === null ? (
          <div className="col" style={{ padding: 8 }}>
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="skeleton" style={{ height: 46 }} />
            ))}
          </div>
        ) : items.length === 0 ? (
          <Empty
            icon={<PackageOpen size={28} />}
            title={tr("Aucun {0}", kind === 'mods' ? 'mod' : kind === 'resourcepacks' ? tr("pack de ressources") : 'shader')}
            action={
              <button className="btn primary" onClick={() => navigate({ page: 'discover', type: KIND_TYPE[kind], instanceId: inst.id })}>
                <Plus size={16} /> {tr("Parcourir")} {kind === 'mods' ? tr("les mods") : tr("le catalogue")}
              </button>
            }
          >
            {tr("Glissez-déposez des fichiers ici ou parcourez le catalogue Modrinth.")}
          </Empty>
        ) : (
          <>
            <div className="row tiny faint" style={{ padding: '6px 12px 4px' }}>
              {items.length} {tr("élément")}{items.length > 1 ? 's' : ''} · {items.filter((i) => i.enabled).length} {tr("actif")}{items.filter((i) => i.enabled).length > 1 ? 's' : ''}
            </div>
            {shown.map((it) => (
              <div key={it.fileName} className={cx('content-row', !it.enabled && 'disabled')}>
                <div className="c-main">
                  <RemoteIcon url={it.iconUrl} size={38} />
                  <div style={{ minWidth: 0 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <span className="c-name ellipsis">{it.project?.title || it.name}</span>
                      {it.version && <span className="tiny faint ellipsis" style={{ maxWidth: 160 }}>{it.version}</span>}
                    </div>
                    <div className="c-sub ellipsis">
                      {it.authors?.length ? `${it.authors.slice(0, 2).join(', ')} · ` : ''}
                      {it.fileName.replace(/\.disabled$/, '')} · {formatBytes(it.size)}
                    </div>
                  </div>
                </div>
                {it.update && (
                  <button className="btn sm success" title={tr("Mettre à jour vers {0}", it.update.versionNumber)} onClick={() => updateAll([it])}>
                    <ArrowDownToLine size={13} /> {it.update.versionNumber.length > 14 ? tr("Mettre à jour") : it.update.versionNumber}
                  </button>
                )}
                {it.held && (
                  <span className="badge" title={tr("La version {0} existe, mais elle ne va pas avec « {1} » : Lithavo garde celle-ci.", it.held.versionNumber, it.held.by)}>
                    <Pin size={11} /> {tr("Version gardée")}
                  </span>
                )}
                {it.project && (
                  <button className="icon-btn" title={tr("Voir sur Modrinth")} onClick={() => api.app.openExternal(`https://modrinth.com/project/${it.project!.slug}`)}>
                    <ExternalLink size={15} />
                  </button>
                )}
                <Switch on={it.enabled} onChange={() => toggle(it)} title={it.enabled ? tr("Désactiver") : tr("Activer")} />
                <button className="icon-btn danger" title={tr("Supprimer")} onClick={() => remove(it)}>
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </>
        )}
      </div>
      {selections && <SelectionsModal inst={inst} initial={kind === 'shaderpacks' ? 'shaders' : 'performance'} onClose={() => setSelections(false)} onDone={() => load()} />}
      {rollback && <RollbackModal inst={inst} kind={kind} onClose={() => setRollback(false)} onDone={() => load(true)} />}
      {profilesOpen && (
        <ProfilesModal
          inst={inst}
          onClose={() => {
            setProfilesOpen(false);
            loadProfile();
          }}
          onDone={() => {
            load();
            loadProfile();
          }}
        />
      )}
    </div>
  );
}

// ============================================================ Mondes

export function WorldsTab({ inst }: { inst: InstanceView }) {
  const [worlds, setWorlds] = useState<WorldInfo[] | null>(null);
  const [backups, setBackups] = useState<{ file: string; size: number; created: number; auto?: boolean }[]>([]);
  const load = () => {
    api.worlds.list(inst.id).then(setWorlds).catch(() => setWorlds([]));
    api.worlds.backups(inst.id).then(setBackups).catch(() => setBackups([]));
  };
  useEffect(load, [inst.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useTaskDone(inst.id, load);

  const backup = (w: WorldInfo) => {
    if (inst.running) toast({ type: 'warning', title: tr("Jeu en cours"), message: tr("Pour une sauvegarde cohérente, quittez le monde avant de le sauvegarder.") });
    attempt(() => api.worlds.backup(inst.id, w.folder), tr("Sauvegarde impossible"));
  };
  const del = async (w: WorldInfo) => {
    if (!(await confirmDialog({ title: tr("Supprimer le monde « {0} » ?", w.name), message: tr("Le dossier du monde sera déplacé vers la Corbeille. Pensez à le sauvegarder avant."), confirm: tr("Supprimer"), danger: true })))
      return;
    await attempt(() => api.worlds.delete(inst.id, w.folder), tr("Suppression impossible"));
    load();
  };

  return (
    <div className="grid-2" style={{ gridTemplateColumns: '1.6fr 1fr', alignItems: 'start' }}>
      <div className="card list-card">
        <div className="row" style={{ padding: '8px 12px' }}>
          <b>{tr("Mondes")}</b>
          <div className="spacer" />
          <button className="btn ghost sm" onClick={() => api.instances.openFolder(inst.id, 'saves')}>
            <FolderOpen size={14} /> {tr("Dossier")}
          </button>
        </div>
        {worlds === null ? (
          <Spinner />
        ) : worlds.length === 0 ? (
          <Empty icon={<Globe size={28} />} title={tr("Aucun monde")}>
            {tr("Lancez le jeu et créez un monde : il apparaîtra ici.")}
          </Empty>
        ) : (
          worlds.map((w) => (
            <div key={w.folder} className="content-row">
              <div className="c-main">
                <RemoteIcon url={w.iconUrl} size={44} fallback={<Globe size={18} />} />
                <div style={{ minWidth: 0 }}>
                  <div className="c-name ellipsis">{w.name}</div>
                  <div className="c-sub">
                    {w.gameMode ? `${w.gameMode} · ` : ''}{tr("joué")} {timeAgo(w.modified)} · <span className="mono tiny">{w.folder}</span>
                  </div>
                </div>
              </div>
              <button className="btn sm" onClick={() => backup(w)}>
                <Save size={13} /> {tr("Sauvegarder")}
              </button>
              <button className="icon-btn" title={tr("Ouvrir le dossier")} onClick={() => api.instances.openFolder(inst.id, `saves/${w.folder}`)}>
                <FolderOpen size={15} />
              </button>
              <button className="icon-btn danger" title={tr("Supprimer")} onClick={() => del(w)}>
                <Trash2 size={15} />
              </button>
            </div>
          ))
        )}
      </div>
      <div className="card list-card">
        <div className="row" style={{ padding: '8px 12px' }}>
          <b>{tr("Sauvegardes")}</b>
          <div className="spacer" />
          <button className="btn ghost sm" onClick={() => api.worlds.openBackups(inst.id)}>
            <FolderOpen size={14} /> {tr("Dossier")}
          </button>
        </div>
        {backups.length === 0 ? (
          <div className="faint small" style={{ padding: '10px 12px 14px' }}>
            {tr("Aucune sauvegarde pour l’instant. Avec les sauvegardes automatiques, une copie de chaque monde modifié est faite à la fin de chaque partie.")}
          </div>
        ) : (
          backups.map((b) => (
            <div key={b.file} className="content-row">
              <div className="c-main">
                <div style={{ minWidth: 0 }}>
                  <div className="c-name ellipsis small row" style={{ gap: 6 }}>
                    {b.file.replace(/_d{4}-d{2}-d{2}-d{2}-d{2}-d{2}(_auto)?.zip$/, '')}
                    {b.auto ? <span className="badge accent">{tr("auto")}</span> : <span className="badge">{tr("manuelle")}</span>}
                  </div>
                  <div className="c-sub">
                    {formatDate(b.created)} · {formatBytes(b.size)}
                  </div>
                </div>
              </div>
              <button
                className="btn sm"
                title={tr("Restaurer comme nouveau monde")}
                onClick={async () => {
                  const r = await attempt(() => api.worlds.restore(inst.id, b.file), tr("Restauration impossible"));
                  if (r) {
                    toast({ type: 'success', title: tr("Monde restauré"), message: r });
                    load();
                  }
                }}
              >
                <ArchiveRestore size={13} /> {tr("Restaurer")}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ============================================================ Journaux

const LEVEL_ORDER: Record<string, number> = { TRACE: 0, DEBUG: 1, RAW: 2, INFO: 2, WARN: 3, ERROR: 4, FATAL: 5 };

function parseFileLines(text: string): LogLine[] {
  return text.split(/\r?\n/).map((l) => {
    const m = /^\[[^\]]*\]\s*\[([^\]]*?)\/([A-Z]+)\]/.exec(l);
    const level = (m?.[2] as LogLine['level']) || (/^\s+at |Exception|Error/.test(l) ? 'ERROR' : 'RAW');
    return { t: 0, level: LEVEL_ORDER[level] !== undefined ? level : 'RAW', text: l };
  });
}

export function LogsTab({ inst }: { inst: InstanceView }) {
  const game = useStore((s) => s.games[inst.id]);
  const [live, setLive] = useState<LogLine[]>([]);
  const [files, setFiles] = useState<{ rel: string; size: number; modified: number; type: 'log' | 'crash' }[]>([]);
  const [source, setSource] = useState<string>('live');
  const [fileLines, setFileLines] = useState<LogLine[] | null>(null);
  const [level, setLevel] = useState<'all' | 'warn' | 'error'>('all');
  const [q, setQ] = useState('');
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.instances.logs(inst.id).then(setLive);
    api.instances.logFiles(inst.id).then(setFiles);
    const off = on('game-log', (p: { instanceId: string; lines: LogLine[] }) => {
      if (p.instanceId !== inst.id) return;
      setLive((l) => {
        const n = l.concat(p.lines);
        return n.length > 6000 ? n.slice(-6000) : n;
      });
    });
    return off;
  }, [inst.id]);
  useEffect(() => {
    if (!inst.running) api.instances.logFiles(inst.id).then(setFiles);
  }, [inst.running, inst.id]);
  // Nouvelle session : la console repart du tampon du processus principal.
  useEffect(() => {
    if (game?.startedAt) api.instances.logs(inst.id).then(setLive);
  }, [game?.startedAt, inst.id]);
  useEffect(() => {
    if (source === 'live') return setFileLines(null);
    setFileLines(null);
    api.instances
      .readLogFile(inst.id, source)
      .then((t) => setFileLines(parseFileLines(t)))
      .catch((e) => toast({ type: 'error', title: tr("Lecture impossible"), message: e.message }));
  }, [source, inst.id]);

  const lines = source === 'live' ? live : fileLines || [];
  const filtered = useMemo(() => {
    const min = level === 'all' ? 0 : level === 'warn' ? 3 : 4;
    const qq = q.toLowerCase();
    const r = lines.filter((l) => (LEVEL_ORDER[l.level] ?? 2) >= min && (!qq || l.text.toLowerCase().includes(qq)));
    return r.length > 2500 ? r.slice(-2500) : r;
  }, [lines, level, q]);

  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [filtered, follow]);

  const copy = () => {
    navigator.clipboard.writeText(filtered.map((l) => l.text).join('\n'));
    toast({ type: 'success', title: tr("Journal copié dans le presse-papiers") });
  };

  return (
    <div className="col" style={{ gap: 14 }}>
      {game?.crashed && !inst.running && (
        <div className="callout err" style={{ display: 'block' }}>
          <div className="row" style={{ marginBottom: 6 }}>
            <AlertTriangle size={17} color="var(--danger)" />
            <b>{tr("Diagnostic du dernier plantage")}</b>
            <div className="spacer" />
            {game.crashReport && (
              <button className="btn sm" onClick={() => api.app.openPath(game.crashReport!)}>
                <FileText size={13} /> {tr("Ouvrir le rapport")}
              </button>
            )}
          </div>
          <ul style={{ margin: '4px 0 0', paddingLeft: 20, whiteSpace: 'pre-line' }} className="selectable">
            {(game.diagnosis || []).map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="toolbar" style={{ marginBottom: 0 }}>
        <select className="select" value={source} onChange={(e) => setSource(e.target.value)} style={{ maxWidth: 320 }}>
          <option value="live">{tr("Console")} {inst.running ? tr("(en direct)") : tr("(dernière session)")}</option>
          {files.map((f) => (
            <option key={f.rel} value={f.rel}>
              {f.type === 'crash' ? '💥 ' : ''}
              {f.rel} — {timeAgo(f.modified)}
            </option>
          ))}
        </select>
        <Segmented
          value={level}
          onChange={setLevel}
          options={[
            { value: 'all', label: tr("Tout") },
            { value: 'warn', label: tr("Avertissements") },
            { value: 'error', label: tr("Erreurs") },
          ]}
        />
        <div className="search" style={{ width: 200 }}>
          <Search size={15} />
          <input className="input" placeholder={tr("Rechercher")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="spacer" />
        <span className="tiny faint">{tr("Défilement auto")}</span>
        <Switch on={follow} onChange={setFollow} />
        <button className="icon-btn" title={tr("Copier")} onClick={copy}>
          <Copy size={15} />
        </button>
        {source === 'live' && (
          <button className="icon-btn" title={tr("Effacer")} onClick={() => (api.instances.clearLogs(inst.id), setLive([]))}>
            <Eraser size={15} />
          </button>
        )}
        <button className="icon-btn" title={tr("Dossier des journaux")} onClick={() => api.instances.openFolder(inst.id, 'logs')}>
          <FolderOpen size={15} />
        </button>
      </div>
      <div className="console" ref={box} onScroll={(e) => {
        const el = e.currentTarget;
        const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        if (!atBottom && follow) setFollow(false);
      }}>
        {source !== 'live' && fileLines === null ? (
          <Spinner />
        ) : filtered.length === 0 ? (
          <div className="faint">{source === 'live' ? tr("Aucune sortie pour le moment. Lancez le jeu pour voir sa console ici.") : tr("Fichier vide.")}</div>
        ) : (
          filtered.map((l, i) => (
            <div key={i} className={cx('l', l.level, l.thread === 'Lithavo' && 'lithavo')}>
              {l.t && source === 'live' ? <span className="th">[{new Date(l.t).toLocaleTimeString(LOCALE)}] </span> : null}
              {l.thread && source === 'live' && l.level !== 'RAW' ? <span className="th">[{l.thread}/{l.level}] </span> : null}
              {l.text}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ============================================================ Paramètres de l'instance

export function InstanceSettings({ inst, onExport }: { inst: InstanceView; onExport: () => void }) {
  const settings = useStore((s) => s.settings)!;
  const sys = useStore((s) => s.sys);
  const [name, setName] = useState(inst.name);
  const [mem, setMem] = useState<{ auto: number; mods: number; recommended: { vanilla: number; modded: number; heavy: number; max: number } } | null>(null);
  const [javas, setJavas] = useState<JavaInstall[]>([]);
  const [size, setSize] = useState<number | null>(null);
  // Version
  const [loader, setLoader] = useState<Loader>(inst.loader);
  const [mc, setMc] = useState(inst.gameVersion);
  const [lver, setLver] = useState(inst.loaderVersion || '');
  const [snap, setSnap] = useState(false);
  const versions = useVersionChoices(loader, snap || !/^\d+\.\d+(\.\d+)?$/.test(inst.gameVersion));
  const lv = useLoaderVersions(loader, mc);
  // Modpack
  const [packVersions, setPackVersions] = useState<ProjectVersion[] | null>(null);
  const [packTarget, setPackTarget] = useState('');

  useEffect(() => {
    setName(inst.name);
  }, [inst.name]);
  useEffect(() => {
    api.instances.memory(inst.id).then(setMem);
    api.java.detect().then(setJavas).catch(() => {});
    api.instances.size(inst.id).then(setSize).catch(() => {});
    if (inst.modpack?.source === 'modrinth' && inst.modpack.projectId) {
      api.modpacks
        .versions(inst.id)
        .then((v) => {
          setPackVersions(v);
          setPackTarget(v[0]?.id || '');
        })
        .catch(() => setPackVersions([]));
    }
  }, [inst.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (lv.list.length && !lv.list.some((v) => v.version === lver)) {
      const def = lv.list.find((v) => v.recommended) || lv.list.find((v) => v.stable) || lv.list[0];
      setLver(def.version);
    }
  }, [lv.list]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (patch: Partial<InstanceView>) => attempt(() => api.instances.update(inst.id, patch), tr("Modification impossible"));
  const versionDirty = loader !== inst.loader || mc !== inst.gameVersion || (loader !== 'vanilla' && lver !== (inst.loaderVersion || ''));

  const applyVersion = async () => {
    const modsWarn = inst.loader !== loader || inst.gameVersion !== mc;
    if (
      modsWarn &&
      !(await confirmDialog({
        title: tr("Changer de version ?"),
        message: tr("Les mods installés peuvent ne pas être compatibles avec la nouvelle version ou le nouveau loader. Pensez à sauvegarder vos mondes : un monde ouvert dans une version plus récente ne peut pas revenir en arrière."),
        confirm: tr("Appliquer"),
      }))
    )
      return;
    const r = await update({ gameVersion: mc, loader, loaderVersion: loader === 'vanilla' ? undefined : lver });
    if (r) {
      toast({ type: 'success', title: tr("Version modifiée"), message: tr("Les nouveaux fichiers sont installés en arrière-plan.") });
      api.instances.install(inst.id).catch(() => {});
    }
  };

  const pickIcon = async () => {
    const f = await api.app.pickFiles({ title: tr("Choisir une icône"), filters: [{ name: tr("Images"), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] });
    if (f[0]) attempt(() => api.instances.setIcon(inst.id, f[0]));
  };

  const pickJava = async () => {
    const f = await api.app.pickFiles({ title: tr("Choisir javaw.exe ou java.exe"), filters: [{ name: tr("Java"), extensions: ['exe'] }] });
    if (!f[0]) return;
    const j = await api.java.probe(f[0]);
    if (!j) return toast({ type: 'error', title: tr("Java invalide"), message: tr("Ce fichier ne semble pas être un exécutable Java.") });
    update({ javaPath: f[0] });
  };

  const rec = mem?.recommended || sys?.recommendedMemory;
  const maxMem = rec?.max || 8192;
  const memValue = inst.memoryMax || settings.memoryMax || mem?.auto || 2048;
  const usingCustomMem = !!inst.memoryMax;

  const updatePack = async () => {
    const r = await attempt(() => api.modpacks.update(inst.id, packTarget || undefined), tr("Mise à jour du modpack impossible"));
    if (r) {
      toast({
        type: 'success',
        title: tr("Modpack mis à jour"),
        message: r.kept.length ? tr("{0} fichier(s) que vous aviez modifiés ont été conservés.", r.kept.length) : tr("Aucune modification personnelle à préserver."),
      });
    }
  };

  return (
    <div className="col" style={{ gap: 16, maxWidth: 900 }}>
      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Général")}</div>
        <SettingRow title={tr("Nom de l’instance")}>
          <input className="input" style={{ width: 320 }} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== inst.name && update({ name: name.trim() })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
        </SettingRow>
        <SettingRow title={tr("Icône")} desc={tr("Choisissez une icône prédéfinie ou une image personnelle.")}>
          <div className="row">
            <InstanceIcon inst={inst} size={42} />
            <button className="btn sm" onClick={pickIcon}>
              <ImagePlus size={14} /> {tr("Image…")}
            </button>
          </div>
        </SettingRow>
        <div className="icon-picker" style={{ gridTemplateColumns: 'repeat(12, 1fr)', paddingBottom: 6 }}>
          {PRESET_KEYS.map((k) => (
            <button key={k} className={cx(inst.icon === `preset:${k}` && 'active')} onClick={() => api.instances.setIcon(inst.id, `preset:${k}`)}>
              <InstanceIcon preset={k} size={36} />
            </button>
          ))}
        </div>
      </div>

      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 12 }}>{tr("Version du jeu & loader")}</div>
        <div className="col" style={{ gap: 14 }}>
          <LoaderPicker value={loader} onChange={setLoader} />
          <div className="grid-2">
            <div className="field">
              <div className="row">
                <label className="label">{tr("Minecraft")}</label>
                <div className="spacer" />
                <span className="tiny faint">{tr("Snapshots")}</span>
                <Switch on={snap} onChange={setSnap} />
              </div>
              <select className="select" value={mc} onChange={(e) => setMc(e.target.value)}>
                {!versions.list.some((v) => v.id === mc) && <option value={mc}>{mc}</option>}
                {versions.list.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.id}
                    {v.type !== 'release' ? ` (${v.type})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>{tr("Version de")} {LOADER_LABEL[loader]}</label>
              {loader === 'vanilla' ? (
                <select className="select" disabled>
                  <option>—</option>
                </select>
              ) : lv.loading ? (
                <Spinner />
              ) : lv.list.length === 0 ? (
                <div className="callout warn small">{tr("Indisponible pour")} {mc}</div>
              ) : (
                <select className="select" value={lver} onChange={(e) => setLver(e.target.value)}>
                  {lv.list.slice(0, 200).map((v) => (
                    <option key={v.version} value={v.version}>
                      {loaderVersionLabel(loader, v.version)}
                      {v.recommended ? tr(" (recommandée)") : v.stable === false ? tr(" (bêta)") : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
          {versionDirty && (
            <div className="row">
              <button className="btn primary" onClick={applyVersion} disabled={inst.running || (loader !== 'vanilla' && !lv.list.length)}>
                {tr("Appliquer les changements")}
              </button>
              <button className="btn ghost" onClick={() => (setLoader(inst.loader), setMc(inst.gameVersion), setLver(inst.loaderVersion || ''))}>
                {tr("Annuler")}
              </button>
            </div>
          )}
        </div>
      </div>

      {inst.modpack && (
        <div className="card pad">
          <div className="card-title" style={{ marginBottom: 6 }}>{tr("Modpack")}</div>
          <SettingRow
            title={`${inst.modpack.name || tr("Modpack")} ${inst.modpack.versionNumber || ''}`}
            desc={
              inst.modpack.source === 'modrinth'
                ? tr("Mise à jour non destructive : vos mods ajoutés et les fichiers de configuration que vous avez modifiés sont conservés.")
                : tr("Modpack importé depuis un fichier : mettez-le à jour en important la nouvelle version.")
            }
          >
            {inst.modpack.source === 'modrinth' && (
              <div className="row">
                {packVersions === null ? (
                  <Spinner />
                ) : (
                  <select className="select" value={packTarget} onChange={(e) => setPackTarget(e.target.value)} style={{ maxWidth: 240 }}>
                    {packVersions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.versionNumber}
                        {v.id === inst.modpack!.versionId ? tr(" (installée)") : ''}
                      </option>
                    ))}
                  </select>
                )}
                <button className="btn primary" disabled={!packTarget || packTarget === inst.modpack.versionId || inst.running} onClick={updatePack}>
                  <RefreshCw size={15} /> {tr("Mettre à jour")}
                </button>
              </div>
            )}
          </SettingRow>
        </div>
      )}

      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Java & mémoire")}</div>
        <SettingRow
          title={
            <span className="row" style={{ gap: 8 }}>
              <MemoryStick size={16} /> {tr("Mémoire maximale :")} {memValue >= 1024 ? tr("{0} Go", (memValue / 1024).toFixed(1).replace('.', ',')) : tr("{0} Mo", memValue)}
            </span>
          }
          desc={
            mem
              ? tr("{0} {1} · recommandé : {2} Mo (max conseillé {3} Mo pour {4} Mo de RAM)", usingCustomMem ? tr("Réglage personnalisé.") : tr("Automatique"), mem.mods ? tr("· {0} mods", mem.mods) : '', inst.loader === 'vanilla' ? rec?.vanilla : mem.mods > 120 ? rec?.heavy : rec?.modded, maxMem, sys?.totalMemMB)
              : ''
          }
        >
          <span className="tiny faint">{tr("Auto")}</span>
          <Switch on={!usingCustomMem} onChange={(v) => update({ memoryMax: v ? undefined : memValue } as any)} />
        </SettingRow>
        {usingCustomMem && (
          <div style={{ padding: '0 0 14px' }}>
            <RangeSlider value={memValue} min={1024} max={Math.max(maxMem, memValue)} step={256} onChange={(v) => update({ memoryMax: v })} />
            {memValue > maxMem && <div className="hint" style={{ color: 'var(--warning)' }}>{tr("Au-delà du maximum conseillé : Windows risque de manquer de mémoire.")}</div>}
          </div>
        )}
        <SettingRow title={<span className="row" style={{ gap: 8 }}><Cpu size={16} /> {tr("Java")}</span>} desc={inst.javaPath ? inst.javaPath : tr("Automatique : le Java officiel adapté à la version est téléchargé et utilisé.")}>
          <select
            className="select"
            style={{ width: 280 }}
            value={inst.javaPath || ''}
            onChange={(e) => (e.target.value === '__browse' ? pickJava() : update({ javaPath: e.target.value || undefined } as any))}
          >
            <option value="">{tr("Automatique (recommandé)")}</option>
            {javas.map((j) => (
              <option key={j.path} value={j.path}>
                {tr("Java")} {j.major} — {j.source}
              </option>
            ))}
            {inst.javaPath && !javas.some((j) => j.path === inst.javaPath) && <option value={inst.javaPath}>{inst.javaPath}</option>}
            <option value="__browse">{tr("Parcourir…")}</option>
          </select>
        </SettingRow>
        <SettingRow title={tr("Profil JVM")} desc={tr("Réglages du ramasse-miettes : réduisent les micro-saccades, sans promesse de FPS.")}>
          <select className="select" style={{ width: 280 }} value={inst.jvmProfile || ''} onChange={(e) => update({ jvmProfile: (e.target.value || undefined) as JvmProfile } as any)}>
            <option value="">{tr("Global (")}{settings.jvmProfile})</option>
            <option value="balanced">{tr("Équilibré (G1, recommandé)")}</option>
            <option value="performance">{tr("Performance (ZGC si Java 21+ et ≥ 4 Go)")}</option>
            <option value="lowmem">{tr("Faible mémoire")}</option>
            <option value="none">{tr("Aucun (défaut Java)")}</option>
          </select>
        </SettingRow>
        <div className="field" style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          <label>{tr("Arguments JVM supplémentaires")}</label>
          <input className="input mono" placeholder={settings.jvmArgs || tr("ex. -Dfml.ignorePatchDiscrepancies=true")} defaultValue={inst.jvmArgs || ''} onBlur={(e) => update({ jvmArgs: e.target.value.trim() || undefined } as any)} />
        </div>
        <div className="field" style={{ paddingTop: 12 }}>
          <label>{tr("Arguments du jeu")}</label>
          <input className="input mono" placeholder={tr("ex. --demo")} defaultValue={inst.gameArgs || ''} onBlur={(e) => update({ gameArgs: e.target.value.trim() || undefined } as any)} />
        </div>
      </div>

      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Écran titre & Menu Lithavo")}</div>
        <SettingRow title={tr("Écran titre Lithavo")} desc={tr("Panorama, boutons et messages d’accueil (pack de ressources généré). Désactivez-le si ce modpack fournit déjà son propre menu.")}>
          <select
            className="select"
            style={{ width: 220 }}
            value={inst.menuPack === undefined ? '' : inst.menuPack ? 'on' : 'off'}
            onChange={(e) => update({ menuPack: e.target.value === '' ? undefined : e.target.value === 'on' } as any)}
          >
            <option value="">{tr("Global (")}{settings.menuEnabled ? tr("activé") : tr("désactivé")})</option>
            <option value="on">{tr("Activé")}</option>
            <option value="off">{tr("Désactivé")}</option>
          </select>
        </SettingRow>
        <SettingRow title={tr("Menu Lithavo en jeu")} desc={tr("Bouton sur l’écran titre et le menu pause, touche {0}.", settings.overlayHotkey)}>
          <select
            className="select"
            style={{ width: 220 }}
            value={inst.lithavoOverlay === undefined ? '' : inst.lithavoOverlay ? 'on' : 'off'}
            onChange={(e) => update({ lithavoOverlay: e.target.value === '' ? undefined : e.target.value === 'on' } as any)}
          >
            <option value="">{tr("Global (")}{settings.overlayEnabled ? tr("activé") : tr("désactivé")})</option>
            <option value="on">{tr("Activé")}</option>
            <option value="off">{tr("Désactivé")}</option>
          </select>
        </SettingRow>
      </div>

      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Sauvegardes")}</div>
        <SettingRow
          title={tr("Sauvegardes automatiques des mondes")}
          desc={tr("Après chaque partie et avant chaque mise à jour du modpack, les mondes modifiés sont copiés ({0} dernières copies gardées par monde).", settings.autoBackupKeep)}
        >
          <select
            className="select"
            style={{ width: 220 }}
            value={inst.autoBackup === undefined ? '' : inst.autoBackup ? 'on' : 'off'}
            onChange={(e) => update({ autoBackup: e.target.value === '' ? undefined : e.target.value === 'on' } as any)}
          >
            <option value="">{tr("Global (")}{settings.autoBackup ? tr("activé") : tr("désactivé")})</option>
            <option value="on">{tr("Activé")}</option>
            <option value="off">{tr("Désactivé")}</option>
          </select>
        </SettingRow>
      </div>

      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Fenêtre du jeu")}</div>
        <SettingRow title={tr("Utiliser les réglages globaux")} desc={tr("{0}×{1}{2}", settings.resolution.width, settings.resolution.height, settings.resolution.fullscreen ? tr(", plein écran") : '')}>
          <Switch on={!inst.resolution} onChange={(v) => update({ resolution: v ? undefined : { ...settings.resolution } } as any)} />
        </SettingRow>
        {inst.resolution && (
          <SettingRow title={tr("Résolution")}>
            <div className="row">
              <input className="input" type="number" style={{ width: 90 }} defaultValue={inst.resolution.width} onBlur={(e) => update({ resolution: { ...inst.resolution!, width: Number(e.target.value) || 854 } })} />
              {tr("×")}
              <input className="input" type="number" style={{ width: 90 }} defaultValue={inst.resolution.height} onBlur={(e) => update({ resolution: { ...inst.resolution!, height: Number(e.target.value) || 480 } })} />
              <Check on={!!inst.resolution.fullscreen} onChange={(v) => update({ resolution: { ...inst.resolution!, fullscreen: v } })}>
                {tr("Plein écran")}
              </Check>
            </div>
          </SettingRow>
        )}
      </div>

      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Maintenance")}</div>
        <SettingRow title={tr("Réparer les fichiers")} desc={tr("Vérifie l’intégrité (SHA-1) de toutes les bibliothèques, ressources et du runtime Java, puis retélécharge ce qui est corrompu.")}>
          <button className="btn" onClick={() => attempt(() => api.instances.install(inst.id, 'hash'), tr("Réparation impossible"))}>
            <Wrench size={15} /> {tr("Réparer")}
          </button>
        </SettingRow>
        <SettingRow title={tr("Partager avec un code")} desc={tr("Un ami installe les mêmes mods, packs et shaders en un clic, sans fichier à envoyer.")}>
          <button className="btn" onClick={() => useStore.setState({ sharing: inst.id })}>
            <Link2 size={15} /> {tr("Partager…")}
          </button>
        </SettingRow>
        <SettingRow title={tr("Exporter")} desc={tr("Modpack .mrpack partageable ou sauvegarde complète .zip.")}>
          <button className="btn" onClick={onExport}>
            <PackageOpen size={15} /> {tr("Exporter…")}
          </button>
        </SettingRow>
        <SettingRow title={tr("Dossier de l’instance")} desc={`${inst.gameDir}${size !== null ? ` · ${formatBytes(size)}` : ''}`}>
          <button className="btn" onClick={() => api.instances.openFolder(inst.id)}>
            <FolderOpen size={15} /> {tr("Ouvrir")}
          </button>
        </SettingRow>
        <SettingRow title={tr("Supprimer l’instance")} desc={tr("Le dossier est déplacé vers la Corbeille de Windows.")}>
          <button
            className="btn danger"
            disabled={inst.running}
            onClick={async () => {
              if (await confirmDialog({ title: tr("Supprimer « {0} » ?", inst.name), message: tr("Mondes, mods et réglages seront placés dans la Corbeille."), confirm: tr("Supprimer"), danger: true })) {
                const r = await attempt(() => api.instances.delete(inst.id), tr("Suppression impossible"));
                if (r !== undefined) navigate({ page: 'instances' });
              }
            }}
          >
            <Trash2 size={15} /> {tr("Supprimer")}
          </button>
        </SettingRow>
      </div>
    </div>
  );
}
