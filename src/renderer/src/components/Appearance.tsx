// Skins et capes du compte actif : bibliothèque locale, aperçu 3D avant d'appliquer, capes possédées.
// Les changements passent par l'API officielle Minecraft Services (compte Microsoft requis).
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, FileUp, PencilLine, MoreHorizontal, RefreshCw, RotateCcw, Save, Shirt, Trash2, X } from 'lucide-react';
import type { Account, SkinLibraryEntry, SkinProfile, SkinVariant } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, toast } from '../lib/store';
import { cx } from '../lib/format';
import { SkinBody } from './visuals';
import { SkinViewer, useTexture } from './SkinViewer';
import { confirmDialog, Modal, openMenu, Segmented, Spinner } from './ui';

import { tr } from '../lib/i18n';
type CapeChoice = string | null; // id de cape, null = aucune

export function Appearance({ account }: { account: Account }) {
  const msa = account.type === 'msa';
  const [library, setLibrary] = useState<SkinLibraryEntry[]>([]);
  const [profile, setProfile] = useState<SkinProfile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [preview, setPreview] = useState<SkinLibraryEntry | null>(null);
  const [capePick, setCapePick] = useState<CapeChoice | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);

  const [defaults, setDefaults] = useState<SkinLibraryEntry[]>([]);
  const [over, setOver] = useState(false);
  const [renaming, setRenaming] = useState<SkinLibraryEntry | null>(null);
  useEffect(() => {
    api.skins.defaults().then(setDefaults).catch(() => {});
  }, []);

  const loadLibrary = useCallback(() => api.skins.library().then(setLibrary).catch(() => setLibrary([])), []);
  const loadProfile = useCallback(async () => {
    if (!msa) return;
    setLoadingProfile(true);
    setProfileError(null);
    try {
      setProfile(await api.skins.profile(account.id));
    } catch (e: any) {
      setProfileError(e?.message || tr("Profil indisponible"));
    } finally {
      setLoadingProfile(false);
    }
  }, [account.id, msa]);

  useEffect(() => {
    loadLibrary();
  }, [loadLibrary]);
  useEffect(() => {
    setProfile(null);
    setPreview(null);
    setCapePick(undefined);
    loadProfile();
  }, [loadProfile]);

  const activeCape = profile?.capes.find((c) => c.state === 'ACTIVE') || null;
  const pickedCape = capePick === undefined ? undefined : capePick === null ? null : profile?.capes.find((c) => c.id === capePick) || null;
  const viewCape = pickedCape === undefined ? account.capeUrl : pickedCape?.url;
  const capeChanged = capePick !== undefined && capePick !== (activeCape?.id ?? null);

  const run = async (key: string, fn: () => Promise<SkinProfile>, ok: string) => {
    setBusy(key);
    const r = await attempt(fn, tr("Modification impossible"));
    setBusy(null);
    if (r) {
      setProfile(r);
      toast({ type: 'success', title: ok, message: tr("Visible en jeu à la prochaine connexion (et par les autres joueurs après quelques minutes).") });
    }
    return r;
  };

  const importFiles = async (dropped?: string[]) => {
    const files = dropped || (await api.app.pickFiles({ title: tr("Importer des skins"), filters: [{ name: tr("Skin Minecraft (PNG)"), extensions: ['png'] }], multi: true }));
    let first: SkinLibraryEntry | null = null;
    for (const f of files) {
      const r = await attempt(() => api.skins.addFile(f), tr("{0} n’a pas été importé", f.split(/[\\/]/).pop()));
      if (r && !first) first = r;
    }
    await loadLibrary();
    if (first) setPreview(first);
  };

  const saveCurrent = async () => {
    setBusy('save');
    const r = await attempt(() => api.skins.saveCurrent(account.id), tr("Copie impossible"));
    setBusy(null);
    if (r) {
      toast({ type: 'success', title: tr("Skin actuel gardé"), message: r.name });
      await loadLibrary();
    }
  };

  const apply = async (e: SkinLibraryEntry) => {
    if (await run('apply', () => api.skins.apply(account.id, e.id), tr("Skin appliqué"))) setPreview(null);
  };

  const resetSkin = async () => {
    if (
      await confirmDialog({
        title: tr("Revenir au skin par défaut ?"),
        message: tr("Le skin actuel sera remplacé par un skin par défaut de Minecraft. Gardez-en d’abord une copie si vous voulez pouvoir y revenir."),
        confirm: tr("Revenir au skin par défaut"),
      })
    )
      await run('reset', () => api.skins.reset(account.id), tr("Skin par défaut rétabli"));
  };

  const setVariant = async (e: SkinLibraryEntry, variant: SkinVariant) => {
    if (e.source === 'default') {
      setPreview(defaults.find((d) => d.name === e.name && d.variant === variant) || e);
      return;
    }
    const r = await attempt(() => api.skins.update(e.id, { variant }));
    if (r) {
      setLibrary((l) => l.map((x) => (x.id === r.id ? r : x)));
      if (preview?.id === r.id) setPreview(r);
    }
  };

  const remove = async (e: SkinLibraryEntry) => {
    if (await confirmDialog({ title: tr("Retirer « {0} » ?", e.name), message: tr("La copie gardée par Lithavo sera supprimée. Le fichier d’origine et le skin de vos comptes ne changent pas."), confirm: tr("Retirer"), danger: true })) {
      await attempt(() => api.skins.remove(e.id));
      if (preview?.id === e.id) setPreview(null);
      loadLibrary();
    }
  };

  const rename = async (e: SkinLibraryEntry, name: string) => {
    setRenaming(null);
    const r = name.trim() && (await attempt(() => api.skins.update(e.id, { name: name.trim() })));
    if (r) setLibrary((l) => l.map((x) => (x.id === r.id ? r : x)));
  };

  const viewSkin = preview ? preview.url : account.skinUrl;
  const viewSlim = preview ? preview.variant === 'slim' : account.skinVariant === 'slim';

  return (
    <div className="appearance">
      <div className="card pad appearance-viewer">
        <SkinViewer skin={viewSkin} slim={viewSlim} cape={viewCape || undefined} height={360} label={tr("Aperçu 3D de {0}", preview ? preview.name : account.username)} />
        <div className="appearance-caption">
          {preview || capeChanged ? (
            <>
              <div className="small">
                <span className="badge accent">{tr("Aperçu")}</span> {[preview?.name, capeChanged ? (pickedCape ? pickedCape.alias : tr("Sans cape")) : null].filter(Boolean).join(' · ')}
              </div>
              {preview && (
                <Segmented<SkinVariant>
                  value={preview.variant}
                  onChange={(v) => setVariant(preview, v)}
                  options={[
                    { value: 'classic', label: tr("Bras classiques") },
                    { value: 'slim', label: tr("Bras fins") },
                  ]}
                />
              )}
              <div className="row" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
                {preview && msa && (
                  <button className="btn primary" disabled={!!busy} onClick={() => apply(preview)}>
                    {busy === 'apply' ? <Spinner size={14} /> : <Check size={15} />} {tr("Appliquer ce skin")}
                  </button>
                )}
                {capeChanged && (
                  <button className="btn primary" disabled={!!busy} onClick={() => run('cape', () => api.skins.setCape(account.id, capePick ?? null), capePick ? tr("Cape équipée") : tr("Cape retirée")).then((r) => r && setCapePick(undefined))}>
                    {busy === 'cape' ? <Spinner size={14} /> : <Check size={15} />} {capePick ? tr("Équiper cette cape") : tr("Retirer la cape")}
                  </button>
                )}
                <button className="btn ghost" onClick={() => (setPreview(null), setCapePick(undefined))}>
                  <X size={15} /> {tr("Annuler l’aperçu")}
                </button>
              </div>
            </>
          ) : (
            <div className="small faint">{tr("Glissez pour tourner le personnage · double-clic pour recentrer")}</div>
          )}
        </div>
      </div>

      <div className="col" style={{ gap: 16, minWidth: 0 }}>
        {!msa && (
          <div className="callout small">
            <AlertTriangle size={16} style={{ flex: 'none' }} />
            <span>
              {tr("Un profil hors-ligne utilise le skin par défaut en jeu : changer de skin ou de cape passe par l’API officielle de Minecraft et demande un compte Microsoft. Vous pouvez tout de même préparer votre bibliothèque et essayer vos skins dans l’aperçu.")}
            </span>
          </div>
        )}

        <div
          className="card pad"
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            setOver(false);
            const files = [...e.dataTransfer.files].map((f) => window.lithavo.pathForFile(f)).filter((f) => /\.png$/i.test(f));
            if (!files.length) return;
            e.preventDefault();
            void importFiles(files);
          }}
        >
          <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
            <h3 className="card-title" style={{ margin: 0 }}>
              {tr("Vos skins")}
            </h3>
            <div className="spacer" />
            {msa && (
              <>
                <button className="btn sm" disabled={!!busy || !account.skinUrl} onClick={saveCurrent} title={account.skinUrl ? tr("Copier le skin actuel du compte dans la bibliothèque") : tr("Ce compte utilise un skin par défaut")}>
                  {busy === 'save' ? <Spinner size={13} /> : <Save size={14} />} {tr("Garder le skin actuel")}
                </button>
                <button className="btn sm ghost" disabled={!!busy || !account.skinUrl} onClick={resetSkin}>
                  {busy === 'reset' ? <Spinner size={13} /> : <RotateCcw size={14} />} {tr("Skin par défaut")}
                </button>
              </>
            )}
          </div>
          <div className="skin-grid" role="list">
              <button className={cx('skin-drop', over && 'over')} onClick={() => void importFiles()}>
                <FileUp size={22} />
                {tr("Ajouter un skin")}
                <span className="tiny faint">{tr("PNG 64×64, à déposer ici ou à choisir")}</span>
              </button>
              {library.map((e) => (
                <div key={e.id} role="listitem" className={cx('skin-tile', preview?.id === e.id && 'on')}>
                  <button className="skin-tile-main" aria-pressed={preview?.id === e.id} onClick={() => setPreview(preview?.id === e.id ? null : e)} title={tr("Essayer dans l’aperçu")}>
                    <SkinBody url={e.url} slim={e.variant === 'slim'} scale={4} />
                    <span className="skin-tile-name ellipsis">{e.name}</span>
                    <span className="tiny faint">{e.variant === 'slim' ? tr("Bras fins") : tr("Bras classiques")}</span>
                  </button>
                  <button
                    className="icon-btn skin-tile-more"
                    title={tr("Options")}
                    onClick={(ev) =>
                      openMenu(ev, [
                        ...(msa ? [{ label: tr("Appliquer au compte"), icon: <Check size={15} />, onClick: () => apply(e), disabled: !!busy }] : []),
                        { label: tr("Renommer"), icon: <PencilLine size={15} />, onClick: () => setRenaming(e) },
                        { label: e.variant === 'slim' ? tr("Utiliser des bras classiques") : tr("Utiliser des bras fins"), icon: <Shirt size={15} />, onClick: () => setVariant(e, e.variant === 'slim' ? 'classic' : 'slim') },
                        { separator: true },
                        { label: tr("Retirer de la bibliothèque"), icon: <Trash2 size={15} />, danger: true, onClick: () => remove(e) },
                      ])
                    }
                  >
                    <MoreHorizontal size={15} />
                  </button>
                </div>
              ))}
          </div>
        </div>

        {defaults.length > 0 && (
          <div className="card pad">
            <h3 className="card-title" style={{ margin: '0 0 12px' }}>
              {tr("Personnages de Minecraft")}
            </h3>
            <div className="skin-grid" role="list">
              {defaults
                .filter((d) => d.variant === (['Alex', 'Ari', 'Makena', 'Noor', 'Sunny', 'Zuri'].includes(d.name) ? 'slim' : 'classic'))
                .map((d) => (
                  <div key={d.id} role="listitem" className={cx('skin-tile', preview?.source === 'default' && preview.name === d.name && 'on')}>
                    <button className="skin-tile-main" aria-pressed={preview?.id === d.id} onClick={() => setPreview(preview?.source === 'default' && preview.name === d.name ? null : d)} title={tr("Essayer dans l’aperçu")}>
                      <SkinBody url={d.url} slim={d.variant === 'slim'} scale={4} />
                      <span className="skin-tile-name ellipsis">{d.name}</span>
                    </button>
                  </div>
                ))}
            </div>
          </div>
        )}

        {msa && (
          <div className="card pad">
            <div className="row" style={{ marginBottom: 12 }}>
              <h3 className="card-title" style={{ margin: 0 }}>
                {tr("Capes")}
              </h3>
              <div className="spacer" />
              <button className="icon-btn" title={tr("Relire le profil")} onClick={loadProfile} disabled={loadingProfile}>
                {loadingProfile ? <Spinner size={14} /> : <RefreshCw size={14} />}
              </button>
            </div>
            {profileError ? (
              <div className="callout err small">
                <AlertTriangle size={16} color="var(--danger)" style={{ flex: 'none' }} />
                <span className="selectable">{profileError}</span>
              </div>
            ) : !profile ? (
              <div className="row muted small" style={{ padding: 12 }}>
                <Spinner size={14} /> {tr("Lecture du profil Minecraft…")}
              </div>
            ) : (
              <>
                <div className="cape-grid" role="radiogroup" aria-label={tr("Cape")}>
                  <CapeTile label={tr("Aucune cape")} active={!activeCape} picked={(capePick === undefined ? activeCape?.id ?? null : capePick) === null} onPick={() => setCapePick(null)} />
                  {profile.capes.map((c) => (
                    <CapeTile key={c.id} label={c.alias} url={c.url} active={c.state === 'ACTIVE'} picked={(capePick === undefined ? activeCape?.id : capePick) === c.id} onPick={() => setCapePick(c.id)} />
                  ))}
                </div>
                {profile.capes.length === 0 && (
                  <div className="small faint" style={{ marginTop: 10 }}>
                    {tr("Ce compte ne possède aucune cape officielle. Les capes s’obtiennent auprès de Mojang (événements, Minecraft Live…) ; Lithavo ne peut ni en créer ni en débloquer.")}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {renaming && <RenameSkin entry={renaming} onClose={() => setRenaming(null)} onSave={(n) => void rename(renaming, n)} />}
    </div>
  );
}

function RenameSkin({ entry, onClose, onSave }: { entry: SkinLibraryEntry; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(entry.name);
  return (
    <Modal
      title={tr("Renommer le skin")}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            {tr("Annuler")}
          </button>
          <button className="btn primary" disabled={!name.trim()} onClick={() => onSave(name)}>
            {tr("Renommer")}
          </button>
        </>
      }
    >
      <input className="input" autoFocus maxLength={40} value={name} aria-label={tr("Nom")} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && onSave(name)} style={{ width: '100%' }} />
    </Modal>
  );
}

function CapeTile({ label, url, active, picked, onPick }: { label: string; url?: string; active: boolean; picked: boolean; onPick: () => void }) {
  const { tex } = useTexture(url, 'cape');
  const S = 4; // pixels CSS par pixel de cape (face extérieure 10×16)
  return (
    <button role="radio" aria-checked={picked} className={cx('cape-tile', picked && 'on')} onClick={onPick} title={label}>
      <span className="cape-swatch" style={{ width: 10 * S, height: 16 * S }}>
        {url && tex ? (
          <span
            style={{
              display: 'block',
              width: '100%',
              height: '100%',
              backgroundImage: `url("${tex.url}")`,
              backgroundSize: `${64 * S}px ${32 * S}px`,
              backgroundPosition: `${-1 * S}px ${-1 * S}px`,
              imageRendering: 'pixelated',
            }}
          />
        ) : url ? (
          <Spinner size={14} />
        ) : (
          <X size={18} />
        )}
      </span>
      <span className="tiny ellipsis" style={{ maxWidth: 84 }}>
        {label}
      </span>
      {active && <span className="badge success tiny">{tr("Équipée")}</span>}
    </button>
  );
}
