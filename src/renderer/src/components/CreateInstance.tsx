import { useEffect, useMemo, useState } from 'react';
import { Anvil, Box, ChevronRight, FileArchive, Flame, Gauge, Ghost, ImagePlus, Play, Plus, Puzzle, Sprout, Upload } from 'lucide-react';
import type { Loader, LoaderVersion, McVersion } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, navigate, toast, useStore } from '../lib/store';
import { cx, LOADER_LABEL, loaderVersionLabel } from '../lib/format';
import { Modal, Segmented, Spinner, Switch } from './ui';
import { InstanceIcon, PRESET_KEYS } from './visuals';
import { ImportLaunchers } from './ImportLaunchers';
import { launchChecked } from './ModCheck';
import { Stone } from './Stone';
import { CodeImport } from './ShareInstance';

import { tr } from '../lib/i18n';
export const LOADERS: { id: Loader; icon: typeof Box; desc: string }[] = [
  { id: 'vanilla', icon: Sprout, desc: tr("Le jeu original") },
  { id: 'fabric', icon: Box, desc: tr("Léger, mods modernes") },
  { id: 'quilt', icon: Ghost, desc: tr("Compatible Fabric") },
  { id: 'forge', icon: Anvil, desc: tr("Le grand classique") },
  { id: 'neoforge', icon: Flame, desc: tr("Successeur de Forge") },
];

export function LoaderPicker({ value, onChange }: { value: Loader; onChange: (l: Loader) => void }) {
  return (
    <div className="loader-cards">
      {LOADERS.map((l) => (
        <div key={l.id} className={cx('loader-card', `loader-${l.id}`, value === l.id && 'active')} onClick={() => onChange(l.id)} title={l.desc}>
          <div className="dot">
            <l.icon size={16} />
          </div>
          {LOADER_LABEL[l.id]}
        </div>
      ))}
    </div>
  );
}

/** Sélection d'une version Minecraft compatible avec le loader choisi. */
export function useVersionChoices(loader: Loader, snapshots: boolean) {
  const [all, setAll] = useState<McVersion[]>([]);
  const [supported, setSupported] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    api.versions
      .minecraft()
      .then((m) => setAll(m.versions))
      .catch((e) => toast({ type: 'error', title: tr("Liste des versions indisponible"), message: e.message }))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    setSupported(null);
    if (loader === 'vanilla') return;
    api.versions.loaderGames(loader).then(setSupported).catch(() => setSupported(null));
  }, [loader]);
  const list = useMemo(() => {
    let l = all.filter((v) => (snapshots ? true : v.type === 'release'));
    if (supported) {
      const s = new Set(supported);
      l = l.filter((v) => s.has(v.id));
    }
    return l;
  }, [all, supported, snapshots]);
  return { list, loading: loading || (loader !== 'vanilla' && supported === null && all.length > 0 && false) };
}

export function useLoaderVersions(loader: Loader, mc: string) {
  const [list, setList] = useState<LoaderVersion[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setList([]);
    if (loader === 'vanilla' || !mc) return;
    setLoading(true);
    api.versions
      .loaders(loader, mc)
      .then(setList)
      .catch(() => setList([]))
      .finally(() => setLoading(false));
  }, [loader, mc]);
  return { list, loading };
}

export function CreateInstanceModal() {
  const open = useStore((s) => s.createOpen);
  const setOpen = useStore((s) => s.setCreateOpen);
  if (!open) return null;
  return <CreateInner onClose={() => setOpen(false)} />;
}

/** Façon de jouer : le choix de départ, traduit en loader et en mods. */
type Style = 'vanilla' | 'performance' | 'mods';
const STYLES: { id: Style; icon: typeof Box; title: string; desc: string; seed: number }[] = [
  { id: 'performance', icon: Gauge, title: tr("Optimisé"), desc: tr("Fabric avec Sodium, Lithium et d’autres mods de performance déjà installés."), seed: 5 },
  { id: 'vanilla', icon: Sprout, title: tr("Original"), desc: tr("Minecraft tel que Mojang le distribue, sans aucun mod."), seed: 12 },
  { id: 'mods', icon: Puzzle, title: tr("Avec mods"), desc: tr("Une base Fabric, Forge, NeoForge ou Quilt prête à recevoir vos mods."), seed: 31 },
];
/** Versions les plus jouées avec des mods, proposées après les deux dernières. */
const CLASSICS = ['1.21.1', '1.20.1', '1.19.2', '1.16.5', '1.12.2', '1.8.9'];

function CreateInner({ onClose }: { onClose: () => void }) {
  const settings = useStore((s) => s.settings);
  const hasAccount = useStore((s) => s.accounts.length > 0);
  const [tab, setTab] = useState<'new' | 'code' | 'import' | 'launchers'>('new');
  const [style, setStyle] = useState<Style>('performance');
  const [modLoader, setModLoader] = useState<Loader>('fabric');
  const loader: Loader = style === 'vanilla' ? 'vanilla' : style === 'performance' ? 'fabric' : modLoader;
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<string>('');
  const [more, setMore] = useState(false);
  const [allVersions, setAllVersions] = useState(false);
  const [snapshots, setSnapshots] = useState(!!settings?.showSnapshots);
  const [mc, setMc] = useState('');
  const [filter, setFilter] = useState('');
  const [loaderVersion, setLoaderVersion] = useState('');
  const [busy, setBusy] = useState<'create' | 'play' | null>(null);
  const versions = useVersionChoices(loader, snapshots);
  const lv = useLoaderVersions(loader, mc);

  useEffect(() => {
    if (!versions.list.length) return;
    if (!mc || !versions.list.some((v) => v.id === mc)) setMc(versions.list[0].id);
  }, [versions.list]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const def = lv.list.find((v) => v.recommended) || lv.list.find((v) => v.stable) || lv.list[0];
    setLoaderVersion(def?.version || '');
  }, [lv.list]);

  const quick = useMemo(() => {
    const ids = new Set(versions.list.map((v) => v.id));
    const recent = versions.list.filter((v) => v.type === 'release').slice(0, 2).map((v) => v.id);
    const l = [...recent, ...CLASSICS.filter((v) => ids.has(v) && !recent.includes(v))];
    return mc && !l.includes(mc) ? [mc, ...l] : l;
  }, [versions.list, mc]);
  const latest = versions.list.find((v) => v.type === 'release')?.id;

  const autoIcon = `preset:${style === 'performance' ? 'zap' : { vanilla: 'grass', fabric: 'box', quilt: 'ghost', forge: 'anvil', neoforge: 'flame' }[loader]}`;
  const shownIcon = icon || autoIcon;
  const autoName = style === 'performance' ? tr("Optimisé {0}", mc) : `${loader === 'vanilla' ? 'Minecraft' : LOADER_LABEL[loader]} ${mc}`;
  const shown = versions.list.filter((v) => !filter || v.id.includes(filter.trim()));
  const unavailable = loader !== 'vanilla' && !lv.loading && !!mc && lv.list.length === 0;

  const create = async (play: boolean) => {
    if (!mc || busy) return;
    setBusy(play ? 'play' : 'create');
    const inst = await attempt(
      () =>
        api.instances.create({
          name: name.trim() || autoName,
          gameVersion: mc,
          loader,
          loaderVersion: loader === 'vanilla' ? undefined : loaderVersion || undefined,
          icon: shownIcon.startsWith('preset:') ? shownIcon : undefined,
        }),
      tr("Création impossible"),
    );
    if (!inst) return setBusy(null);
    if (!shownIcon.startsWith('preset:')) await attempt(() => api.instances.setIcon(inst.id, shownIcon));
    onClose();
    navigate({ page: 'instance', id: inst.id });
    toast({ type: 'success', title: tr("{0} est créée", inst.name), message: play ? tr("Le jeu s’ouvre dès que ses fichiers sont prêts.") : tr("Les fichiers du jeu sont téléchargés en arrière-plan.") });
    if (style === 'performance') {
      const ok = await attempt(async () => {
        const list = (await api.optimize.suggest(inst.id)).filter((s) => s.compatible && s.recommended && !s.installed && s.versionId);
        if (list.length) await api.optimize.install(inst.id, list.map((s) => ({ projectId: s.projectId, versionId: s.versionId!, title: s.title })));
        return list;
      }, tr("Mods de performance non installés"));
      if (ok) {
        if (ok.length) toast({ type: 'success', title: tr("{0} mods de performance installés", ok.length), message: ok.map((s) => s.title).join(', ') });
        else toast({ type: 'info', title: tr("Aucun mod de performance pour Minecraft {0}", mc), message: tr("Ils n’existent pas encore pour cette version : l’onglet Contenu › Sélections les proposera dès leur sortie.") });
      }
    }
    if (play) await launchChecked(inst.id);
  };

  const pickIcon = async () => {
    const f = await api.app.pickFiles({ title: tr("Choisir une icône"), filters: [{ name: tr("Images"), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] });
    if (f[0]) setIcon(f[0]);
  };

  const doImport = async (file?: string) => {
    const f = file || (await api.app.pickFiles({ title: tr("Importer un modpack ou une instance"), filters: [{ name: tr("Modpacks"), extensions: ['mrpack', 'zip'] }] }))[0];
    if (!f) return;
    onClose();
    toast({ type: 'info', title: tr("Import en cours"), message: f.split(/[\\/]/).pop() });
    const inst = await attempt(() => api.instances.import(f), tr("Import impossible"));
    if (inst) navigate({ page: 'instance', id: inst.id });
  };

  return (
    <Modal
      title={tr("Nouvelle instance")}
      size="medium"
      onClose={onClose}
      footer={
        tab === 'new' ? (
          <>
            <button className="btn ghost" onClick={onClose}>
              {tr("Annuler")}
            </button>
            <button className="btn lg" disabled={!mc || !!busy || unavailable} onClick={() => create(false)}>
              {busy === 'create' ? <Spinner size={14} /> : <Plus size={16} />} {tr("Créer")}
            </button>
            <button className="btn lg play" disabled={!mc || !!busy || unavailable || !hasAccount} title={hasAccount ? undefined : tr("Connectez d’abord un compte")} onClick={() => create(true)}>
              {busy === 'play' ? <Spinner size={14} /> : <Play size={16} fill="currentColor" />} {tr("Créer et jouer")}
            </button>
          </>
        ) : undefined
      }
    >
      <div style={{ marginBottom: 18 }}>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'new', label: tr("Nouvelle") },
            { value: 'code', label: tr("Avec un code") },
            { value: 'import', label: tr("Importer un fichier") },
            { value: 'launchers', label: tr("Depuis un autre launcher") },
          ]}
        />
      </div>
      {tab === 'launchers' ? (
        <ImportLaunchers onClose={onClose} />
      ) : tab === 'code' ? (
        <CodeImport onDone={onClose} />
      ) : tab === 'import' ? (
        <div
          className="card"
          style={{ padding: 40, textAlign: 'center', borderStyle: 'dashed', cursor: 'pointer' }}
          onClick={() => doImport()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files[0];
            if (f) doImport(window.lithavo.pathForFile(f));
          }}
        >
          <div className="empty" style={{ padding: 0 }}>
            <div className="ico">
              <FileArchive size={28} />
            </div>
            <h3>{tr("Déposez un fichier ou cliquez pour parcourir")}</h3>
            <div className="muted small">{tr("Modpack Modrinth (.mrpack), modpack CurseForge (.zip, clé API requise) ou sauvegarde d’instance Lithavo (.zip).")}</div>
            <button className="btn primary" style={{ marginTop: 16 }}>
              <Upload size={16} /> {tr("Choisir un fichier")}
            </button>
          </div>
        </div>
      ) : (
        <div className="col" style={{ gap: 22 }}>
          <div className="field">
            <span className="label">{tr("Comment voulez-vous jouer ?")}</span>
            <div className="style-cards" role="radiogroup" aria-label={tr("Comment voulez-vous jouer ?")}>
              {STYLES.map((s) => (
                <button key={s.id} role="radio" aria-checked={style === s.id} className={cx('style-card', style === s.id && 'active')} onClick={() => setStyle(s.id)}>
                  <Stone width={260} height={140} cell={52} seed={s.seed} vein={0.8} spread={0.5} gold={0} />
                  <span className="ico"><s.icon size={19} /></span>
                  <b>{s.title}</b>
                  <span className="d">{s.desc}</span>
                </button>
              ))}
            </div>
            {style === 'mods' && (
              <div className="picks" role="radiogroup" aria-label={tr("Loader")} style={{ marginTop: 4 }}>
                {LOADERS.filter((l) => l.id !== 'vanilla').map((l) => (
                  <button key={l.id} role="radio" aria-checked={modLoader === l.id} className={cx('pick-chip', `loader-${l.id}`, modLoader === l.id && 'active')} onClick={() => setModLoader(l.id)}>
                    <l.icon size={15} color="var(--lc)" /> {LOADER_LABEL[l.id]} <span className="tiny faint">{l.desc}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="field">
            <span className="label">{tr("Version de Minecraft")}</span>
            {versions.list.length === 0 ? (
              <div className="row faint small" style={{ padding: 8 }}>
                <Spinner size={14} /> {tr("Chargement…")}
              </div>
            ) : (
              <div className="picks" role="radiogroup" aria-label={tr("Version de Minecraft")}>
                {quick.map((v) => (
                  <button key={v} role="radio" aria-checked={mc === v} className={cx('pick-chip', mc === v && 'active')} onClick={() => setMc(v)}>
                    {v} {v === latest && <span className="tiny faint">{tr("dernière")}</span>}
                  </button>
                ))}
                <button className="pick-chip" aria-expanded={allVersions} onClick={() => setAllVersions(!allVersions)}>
                  {allVersions ? tr("Masquer la liste") : tr("Toutes les versions")}
                </button>
              </div>
            )}
            {allVersions && (
              <div className="col" style={{ gap: 8, marginTop: 4 }}>
                <div className="row">
                  <input className="input" autoFocus placeholder={tr("Filtrer (ex. 1.21)")} value={filter} onChange={(e) => setFilter(e.target.value)} style={{ flex: 1 }} />
                  <span className="small muted">{tr("Snapshots")}</span>
                  <Switch on={snapshots} onChange={setSnapshots} />
                </div>
                <div className="version-list" style={{ maxHeight: 190 }}>
                  {shown.slice(0, 400).map((v) => (
                    <div key={v.id} className={cx('version-item', mc === v.id && 'active')} onClick={() => setMc(v.id)}>
                      <span style={{ flex: 1 }}>{v.id}</span>
                      {v.type !== 'release' && <span className="badge warning">{v.type === 'snapshot' ? 'snapshot' : v.type.replace('old_', '')}</span>}
                      <span className="tiny faint">{new Date(v.releaseTime).getFullYear()}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {unavailable && <div className="callout warn small">{tr("{0} n’est pas disponible pour Minecraft {1}.", LOADER_LABEL[loader], mc)}</div>}
          </div>

          <div className="row" style={{ alignItems: 'flex-end', gap: 14 }}>
            <InstanceIcon preset={shownIcon.startsWith('preset:') ? shownIcon.slice(7) : 'box'} size={42} />
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="inst-name">{tr("Nom")}</label>
              <input id="inst-name" className="input" placeholder={autoName} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} onKeyDown={(e) => e.key === 'Enter' && void create(false)} />
            </div>
          </div>

          <button className="more-toggle" aria-expanded={more} onClick={() => setMore(!more)}>
            <ChevronRight size={15} /> {tr("Icône et version du loader")}
          </button>
          {more && (
            <div className="col" style={{ gap: 16 }}>
              <div className="icon-picker">
                {PRESET_KEYS.map((k) => (
                  <button key={k} className={cx(shownIcon === `preset:${k}` && 'active')} aria-label={tr("Icône {0}", k)} onClick={() => setIcon(`preset:${k}`)}>
                    <InstanceIcon preset={k} size={38} />
                  </button>
                ))}
                <button className={cx(icon && !icon.startsWith('preset:') && 'active')} onClick={pickIcon} title={icon && !icon.startsWith('preset:') ? icon : tr("Votre image")} aria-label={tr("Votre image")}>
                  <div className="inst-icon" style={{ width: 38, height: 38, background: 'var(--surface-3)', color: 'var(--text-2)' }}>
                    <ImagePlus size={17} />
                  </div>
                </button>
              </div>
              {loader !== 'vanilla' && (
                <div className="field">
                  <label>{tr("Version de {0}", LOADER_LABEL[loader])}</label>
                  {lv.loading ? (
                    <div className="row faint small">
                      <Spinner size={14} /> {tr("Chargement…")}
                    </div>
                  ) : (
                    <select className="select" value={loaderVersion} onChange={(e) => setLoaderVersion(e.target.value)} disabled={!lv.list.length}>
                      {lv.list.slice(0, 200).map((v) => (
                        <option key={v.version} value={v.version}>
                          {loaderVersionLabel(loader, v.version)}
                          {v.recommended ? tr(" (recommandée)") : v.stable === false ? tr(" (bêta)") : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
