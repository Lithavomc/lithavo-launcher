// Outils de l'onglet Contenu : sélections Lithavo (performances, confort, shaders) et profils de mods.
import { useEffect, useState } from 'react';
import { AlertTriangle, Check as CheckIcon, Download, Layers, Pencil, Play, Save, Sparkles, Trash2, X } from 'lucide-react';
import type { InstanceView, ModProfile, OptimizationSuggestion, SelectionId } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, toast, useStore } from '../lib/store';
import { cx, LOADER_LABEL, timeAgo } from '../lib/format';
import { RemoteIcon } from './visuals';
import { Check, confirmDialog, Modal, Segmented, Spinner, Switch } from './ui';

import { tr } from '../lib/i18n';
// ============================================================ Sélections Lithavo

const SEL_INTRO: Record<SelectionId, string> = {
  performance:
    tr("Mods de performance reconnus. Les gains réels dépendent de votre matériel et de vos mods : ils réduisent surtout la charge CPU, la mémoire et les saccades."),
  confort: tr("Petits mods de qualité de vie, sans effet sur l’équilibre du jeu : informations, inventaire, interface."),
  shaders:
    tr("Le chargeur de shaders et quelques packs reconnus. Les shaders demandent une carte graphique correcte : commencez par un pack léger sur un PC portable."),
};

const CATEGORY_LABEL: Record<OptimizationSuggestion['category'], string> = {
  rendu: tr("rendu"),
  logique: tr("logique"),
  mémoire: tr("mémoire"),
  démarrage: tr("démarrage"),
  shaders: tr("shaders"),
  'pack de shaders': tr("pack de shaders"),
  interface: tr("interface"),
  informations: tr("informations"),
  inventaire: tr("inventaire"),
};

export function SelectionsModal({ inst, initial = 'performance', onClose, onDone }: { inst: InstanceView; initial?: SelectionId; onClose: () => void; onDone: () => void }) {
  const [tab, setTab] = useState<SelectionId>(initial);
  const [lists, setLists] = useState<Partial<Record<SelectionId, OptimizationSuggestion[]>>>({});
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [rev, setRev] = useState(0);
  const list = lists[tab];

  useEffect(() => {
    if (inst.loader === 'vanilla' || lists[tab]) return;
    api.selections
      .suggest(inst.id, tab)
      .then((l) => {
        setLists((m) => ({ ...m, [tab]: l }));
        setSel((s) => new Set([...s, ...l.filter((x) => x.compatible && !x.installed && x.recommended).map((x) => x.projectId)]));
      })
      .catch((e) => {
        toast({ type: 'error', title: tr("Vérification impossible"), message: (e as Error).message });
        setLists((m) => ({ ...m, [tab]: [] }));
      });
  }, [inst.id, tab, rev]); // eslint-disable-line react-hooks/exhaustive-deps

  // Seuls les éléments de l'onglet affiché sont installés
  const chosen = (list || []).filter((x) => sel.has(x.projectId) && x.versionId && !x.installed);
  const TAB_LABEL: Record<SelectionId, string> = { performance: tr("Performances"), confort: tr("Confort"), shaders: tr("Shaders") };
  const install = async () => {
    setBusy(true);
    const r = await attempt(
      () => api.selections.install(inst.id, chosen.map((x) => ({ projectId: x.projectId, versionId: x.versionId!, title: x.title, type: x.type }))),
      tr("Installation impossible"),
    );
    setBusy(false);
    if (!r) return;
    if (r.failed.length)
      toast({ type: 'warning', title: tr("{0} élément(s) non installé(s)", r.failed.length), message: r.failed.map((f) => `${f.title} : ${f.error}`).join('\n') });
    if (r.installed.length)
      toast({
        type: 'success',
        title: tr("Sélection installée"),
        message: tr("{0} fichier(s) ajouté(s) à {1}, dépendances comprises.{2}", r.installed.length, inst.name, r.preselected ? tr(" Pack de shaders activé au prochain lancement : {0}.", r.preselected) : ''),
      });
    onDone();
    setLists((m) => ({ ...m, [tab]: undefined }));
    setRev((n) => n + 1);
    if (!r.failed.length && r.installed.length) onClose();
  };

  const toggle = (id: string, v: boolean) =>
    setSel((s) => {
      const n = new Set(s);
      if (v) n.add(id);
      else n.delete(id);
      return n;
    });

  return (
    <Modal
      title={tr("Sélections Lithavo")}
      icon={<Sparkles size={20} color="var(--accent-text)" />}
      size="medium"
      onClose={onClose}
      footer={
        <>
          <div className="spacer" />
          <button className="btn ghost" onClick={onClose}>
            {tr("Fermer")}
          </button>
          <button className="btn primary" disabled={busy || !chosen.length} onClick={install}>
            {busy ? <Spinner size={14} /> : <Download size={16} />} {tr("Installer «")} {TAB_LABEL[tab]} » ({chosen.length})
          </button>
        </>
      }
    >
      {inst.loader === 'vanilla' ? (
        <div className="callout warn">
          <AlertTriangle size={16} />
          <span>{tr("Ces sélections nécessitent un loader. Passez l’instance sur Fabric (recommandé) ou NeoForge dans ses paramètres.")}</span>
        </div>
      ) : (
        <>
          <div className="row" style={{ marginBottom: 12 }}>
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: 'performance', label: tr("Performances") },
                { value: 'confort', label: tr("Confort") },
                { value: 'shaders', label: tr("Shaders") },
              ]}
            />
          </div>
          <div className="muted small" style={{ marginBottom: 12 }}>
            {SEL_INTRO[tab]} {tr("Vérifié en direct sur Modrinth pour")} <b>{tr("Minecraft")} {inst.gameVersion}</b> {tr("et")} <b>{LOADER_LABEL[inst.loader]}</b> {tr("; les dépendances sont installées automatiquement.")}
          </div>
          {!list ? (
            <div className="row muted" style={{ padding: 20 }}>
              <Spinner /> {tr("Vérification de la compatibilité…")}
            </div>
          ) : !list.length ? (
            <div className="muted small" style={{ padding: 12 }}>
              {tr("Modrinth est injoignable pour le moment.")}
            </div>
          ) : (
            <div className="col" style={{ gap: 4 }}>
              {list.map((s) => (
                <div key={s.projectId} className="content-row" style={{ opacity: s.compatible ? 1 : 0.55 }}>
                  <div className="c-main">
                    <RemoteIcon url={s.iconUrl} size={36} />
                    <div style={{ minWidth: 0 }}>
                      <div className="row" style={{ gap: 8 }}>
                        <span className="c-name">{s.title}</span>
                        <span className="badge">{CATEGORY_LABEL[s.category] ?? s.category}</span>
                        {s.recommended && s.compatible && !s.installed && <span className="badge accent">{tr("conseillé")}</span>}
                      </div>
                      <div className="c-sub">{s.description}</div>
                    </div>
                  </div>
                  {s.installed ? (
                    <span className="badge success">{tr("Installé")}</span>
                  ) : !s.compatible ? (
                    <span className="badge" title={tr("Aucune version pour Minecraft {0} ({1}) sur Modrinth", inst.gameVersion, LOADER_LABEL[inst.loader])}>
                      {tr("Indisponible")}
                    </span>
                  ) : (
                    <Switch on={sel.has(s.projectId)} onChange={(v) => toggle(s.projectId, v)} />
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

// ============================================================ Profils de mods

function profileStatus(p: ModProfile) {
  if (p.matches) return { label: tr("État actuel"), cls: 'success' };
  const parts: string[] = [];
  if (p.differs) parts.push(tr("{0} mod(s) à basculer", p.differs));
  if (p.unknown) parts.push(tr("{0} nouveau(x)", p.unknown));
  return { label: parts.join(' · ') || tr("Différent"), cls: '' };
}

export function ProfilesModal({ inst, onClose, onDone }: { inst: InstanceView; onClose: () => void; onDone: () => void }) {
  const running = useStore((s) => !!s.games[inst.id]?.running);
  const [list, setList] = useState<ModProfile[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [disableNew, setDisableNew] = useState(false);
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);
  const refresh = () =>
    api.profiles
      .list(inst.id)
      .then((r) => setList(r.profiles))
      .catch(() => setList([]));
  useEffect(() => {
    refresh();
  }, [inst.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveCurrent = async (n: string, replace = false) => {
    if (!n.trim()) return;
    const exists = list?.some((p) => p.name.toLowerCase() === n.trim().toLowerCase());
    if (exists && !replace && !(await confirmDialog({ title: tr("Remplacer « {0} » ?", n.trim()), message: tr("Le profil prendra l’état actuel des mods (activés et désactivés)."), confirm: tr("Remplacer") })))
      return;
    setBusy('save');
    const r = await attempt(() => api.profiles.save(inst.id, n), tr("Enregistrement impossible"));
    setBusy(null);
    if (r) {
      setList(r.profiles);
      setName('');
      toast({ type: 'success', title: tr("Profil enregistré"), message: n.trim() });
    }
  };
  const apply = async (p: ModProfile) => {
    setBusy(p.name);
    const r = await attempt(() => api.profiles.apply(inst.id, p.name, { unknown: disableNew ? 'disable' : 'keep' }), tr("Changement de profil impossible"));
    setBusy(null);
    if (!r) return;
    const msg = [tr("{0} activé(s), {1} désactivé(s).", r.enabled, r.disabled)];
    if (r.unknown.length && !disableNew) msg.push(tr("{0} mod(s) ajouté(s) depuis la création du profil laissé(s) tel(s) quel(s).", r.unknown.length));
    if (r.missing) msg.push(tr("{0} mod(s) du profil ne sont plus installés.", r.missing));
    toast({ type: 'success', title: tr("Profil « {0} » appliqué", p.name), message: msg.join(' ') });
    refresh();
    onDone();
  };
  const remove = async (p: ModProfile) => {
    if (!(await confirmDialog({ title: tr("Supprimer le profil « {0} » ?", p.name), message: tr("Seul le profil est supprimé : les mods restent dans leur état actuel."), confirm: tr("Supprimer"), danger: true })))
      return;
    const r = await attempt(() => api.profiles.remove(inst.id, p.name), tr("Suppression impossible"));
    if (r) setList(r.profiles);
  };
  const rename = async () => {
    if (!renaming) return;
    const r = await attempt(() => api.profiles.rename(inst.id, renaming.from, renaming.to), tr("Renommage impossible"));
    if (r) {
      setList(r.profiles);
      setRenaming(null);
    }
  };

  return (
    <Modal title={tr("Profils de mods")} icon={<Layers size={20} color="var(--accent-text)" />} size="medium" onClose={onClose} footer={<button className="btn primary" onClick={onClose}>{tr("Fermer")}</button>}>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {tr("Un profil mémorise quels mods sont activés. Passez de « Solo complet » à « Serveur PvP » en un clic : les mods sont seulement activés ou désactivés, jamais supprimés.")}
      </div>
      <div className="row" style={{ gap: 8, marginBottom: 14 }}>
        <input
          className="input"
          style={{ flex: 1 }}
          placeholder={tr("Nom du profil (ex. Serveur PvP)")}
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && saveCurrent(name)}
        />
        <button className="btn" disabled={!name.trim() || busy === 'save'} onClick={() => saveCurrent(name)}>
          {busy === 'save' ? <Spinner size={14} /> : <Save size={15} />} {tr("Enregistrer l’état actuel")}
        </button>
      </div>
      {running && (
        <div className="callout warn" style={{ marginBottom: 12 }}>
          <AlertTriangle size={16} />
          <span>{tr("Le jeu est lancé : fermez-le pour changer de profil.")}</span>
        </div>
      )}
      {list === null ? (
        <div className="row muted" style={{ padding: 16 }}>
          <Spinner /> {tr("Chargement…")}
        </div>
      ) : !list.length ? (
        <div className="muted small" style={{ padding: '10px 2px' }}>
          {tr("Aucun profil pour l’instant. Activez les mods voulus dans la liste, puis enregistrez l’état actuel sous un nom.")}
        </div>
      ) : (
        <div className="col" style={{ gap: 4 }}>
          {list.map((p) => {
            const st = profileStatus(p);
            return (
              <div key={p.name} className={cx('content-row', p.active && 'profile-active')}>
                <div className="c-main">
                  <div className="profile-dot">{p.matches ? <CheckIcon size={14} strokeWidth={3} /> : <Layers size={14} />}</div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    {renaming?.from === p.name ? (
                      <div className="row" style={{ gap: 6 }}>
                        <input
                          className="input"
                          autoFocus
                          maxLength={40}
                          value={renaming.to}
                          onChange={(e) => setRenaming({ ...renaming, to: e.target.value })}
                          onKeyDown={(e) => (e.key === 'Enter' ? rename() : e.key === 'Escape' && setRenaming(null))}
                        />
                        <button className="btn sm icon" title={tr("Valider")} onClick={rename}>
                          <CheckIcon size={14} />
                        </button>
                        <button className="btn sm icon ghost" title={tr("Annuler")} onClick={() => setRenaming(null)}>
                          <X size={14} />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="row" style={{ gap: 8 }}>
                          <span className="c-name">{p.name}</span>
                          <span className={cx('badge', st.cls)}>{st.label}</span>
                        </div>
                        <div className="c-sub">
                          {p.enabled} {tr("mod(s) activé(s) sur")} {p.total}
                          {p.missing ? tr(" · {0} absent(s) du dossier", p.missing) : ''} {tr("· modifié")} {timeAgo(p.updated)}
                        </div>
                      </>
                    )}
                  </div>
                </div>
                {renaming?.from !== p.name && (
                  <div className="row" style={{ gap: 4 }}>
                    <button className="btn sm" disabled={running || !!busy || p.matches} onClick={() => apply(p)} title={p.matches ? tr("Ce profil correspond déjà à l’état actuel") : tr("Activer / désactiver les mods selon ce profil")}>
                      {busy === p.name ? <Spinner size={13} /> : <Play size={13} />} {tr("Appliquer")}
                    </button>
                    <button className="btn sm icon ghost" title={tr("Remplacer par l’état actuel")} onClick={() => saveCurrent(p.name)}>
                      <Save size={14} />
                    </button>
                    <button className="btn sm icon ghost" title={tr("Renommer")} onClick={() => setRenaming({ from: p.name, to: p.name })}>
                      <Pencil size={14} />
                    </button>
                    <button className="btn sm icon ghost" title={tr("Supprimer le profil")} onClick={() => remove(p)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!!list?.some((p) => p.unknown > 0) && (
        <div style={{ marginTop: 12 }}>
          <Check on={disableNew} onChange={setDisableNew}>
            {tr("En appliquant, désactiver aussi les mods ajoutés après la création du profil")}
          </Check>
        </div>
      )}
    </Modal>
  );
}
