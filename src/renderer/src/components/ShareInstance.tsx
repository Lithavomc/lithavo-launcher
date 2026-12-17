// Partager une instance par un code court : création du code, et installation depuis un code reçu.
import { useEffect, useState } from 'react';
import { Check, Copy, Download, FileWarning, Link2, PackageOpen, Trash2 } from 'lucide-react';
import type { InstanceView, ShareCode, ShareInfo } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, navigate, toast, useAccount, useStore } from '../lib/store';
import { formatDate, LOADER_LABEL } from '../lib/format';
import { openMicrosoftLogin } from './Login';
import { confirmDialog, Modal, Spinner } from './ui';

import { tr } from '../lib/i18n';

const pretty = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

function Summary({ info }: { info: ShareInfo }) {
  const parts = [
    info.mods > 0 && tr("{0} mod(s)", info.mods),
    info.resourcepacks > 0 && tr("{0} pack(s) de ressources", info.resourcepacks),
    info.shaderpacks > 0 && tr("{0} shader(s)", info.shaderpacks),
  ].filter(Boolean);
  return (
    <div className="share-summary">
      <b>{info.title}</b>
      <span className="small muted">
        Minecraft {info.gameVersion} · {LOADER_LABEL[info.loader]}
        {info.pack ? ` · ${tr("modpack {0}", info.pack)}` : ''}
      </span>
      <span className="small">{parts.length ? parts.join(' · ') : tr("Aucun mod")}</span>
    </div>
  );
}

function Missing({ files, pack, reading }: { files: string[]; pack?: string; reading?: boolean }) {
  if (!files.length) return null;
  return (
    <div className="callout warn">
      <FileWarning size={16} />
      <div className="small">
        {tr("{0} fichier(s) ne sont pas sur Modrinth.", files.length)} {reading ? tr("Il faudra les ajouter vous-même après l’installation.") : tr("Votre ami devra les ajouter lui-même.")}
        {pack ? ` ${tr("Ceux que le modpack contient seront bien installés.")}` : ''}
        <div className="share-missing selectable">{files.join(', ')}</div>
      </div>
    </div>
  );
}

export function ShareModal({ inst, onClose, onExport }: { inst: InstanceView; onClose: () => void; onExport?: () => void }) {
  const account = useAccount();
  const msa = account?.type === 'msa';
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [error, setError] = useState('');
  const [codes, setCodes] = useState<ShareCode[] | null>(null);
  const [made, setMade] = useState<ShareCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState('');
  useEffect(() => {
    api.share.preview(inst.id).then(setInfo, (e) => setError((e as Error).message));
  }, [inst.id]);
  // demandé seulement à la création ou sur demande : ouvrir la fenêtre n'envoie rien au serveur Lithavo
  const loadCodes = () => attempt(async () => setCodes(await api.share.list()), tr("Codes indisponibles"));

  const create = async () => {
    setBusy(true);
    const c = await attempt(() => api.share.create(inst.id), tr("Code non créé"));
    setBusy(false);
    if (!c) return;
    setMade(c);
    copy(c.code);
    void loadCodes();
  };
  const copy = (code: string) => {
    void navigator.clipboard.writeText(pretty(code)).then(() => setCopied(code), () => {});
  };
  const remove = async (c: ShareCode) => {
    if (!(await confirmDialog({ title: tr("Supprimer le code {0} ?", pretty(c.code)), message: tr("Il ne pourra plus être utilisé. Les instances déjà installées restent en place."), confirm: tr("Supprimer"), danger: true }))) return;
    const l = await attempt(() => api.share.list(c.code), tr("Code non supprimé"));
    if (l) setCodes(l);
    if (l && made?.code === c.code) setMade(null);
  };
  const others = (codes || []).filter((c) => c.code !== made?.code);

  return (
    <Modal
      title={tr("Partager « {0} » avec un code", inst.name)}
      size="medium"
      onClose={onClose}
      footer={
        <>
          {onExport && (
            <button className="btn ghost" onClick={() => (onClose(), onExport())}>
              <PackageOpen size={15} /> {tr("Exporter plutôt un fichier")}
            </button>
          )}
          <div className="spacer" />
          {made ? (
            <button className="btn primary" onClick={onClose}>
              {tr("Terminé")}
            </button>
          ) : msa ? (
            <button className="btn primary" disabled={!info || busy} onClick={create}>
              {busy ? <Spinner size={14} /> : <Link2 size={16} />} {tr("Créer le code")}
            </button>
          ) : (
            <button className="btn primary" onClick={() => void openMicrosoftLogin()}>
              {tr("Se connecter avec Microsoft")}
            </button>
          )}
        </>
      }
    >
      <div className="col" style={{ gap: 14 }}>
        {made ? (
          <div className="share-code">
            <span className="small muted">{tr("Envoyez ce code à vos amis")}</span>
            <strong className="selectable">{pretty(made.code)}</strong>
            <button className="btn" onClick={() => copy(made.code)}>
              {copied === made.code ? <Check size={15} /> : <Copy size={15} />} {copied === made.code ? tr("Copié") : tr("Copier")}
            </button>
            <span className="small muted">{tr("Valable jusqu’au {0}. Dans Lithavo : Nouvelle instance › Avec un code.", formatDate(made.expires))}</span>
          </div>
        ) : error ? (
          <div className="callout err">
            <FileWarning size={16} />
            <span className="small">{error}</span>
          </div>
        ) : info ? (
          <Summary info={info} />
        ) : (
          <div className="row muted">
            <Spinner size={15} /> {tr("Lecture des fichiers de l’instance…")}
          </div>
        )}
        {info && <Missing files={info.missing} pack={info.pack} />}
        {!made && (
          <p className="small muted" style={{ margin: 0 }}>
            {tr("Le code contient la liste des mods, des packs et des shaders actifs, avec votre pseudo. Vos mondes, vos captures et les réglages des mods n’en font pas partie. Il expire après 30 jours.")}
            {!msa && ` ${tr("Créer un code demande un compte Microsoft ; en utiliser un, non.")}`}
          </p>
        )}
        {msa && !codes && !made && (
          <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => void loadCodes()}>
            {tr("Voir mes codes actifs")}
          </button>
        )}
        {codes && !others.length && !made && <span className="small muted">{tr("Vous n’avez aucun code actif.")}</span>}
        {others.length > 0 && (
          <div>
            <div className="label" style={{ marginBottom: 4 }}>{made ? tr("Vos autres codes") : tr("Vos codes actifs")}</div>
            {others.map((c) => (
              <div key={c.code} className="share-row">
                <b className="selectable">{pretty(c.code)}</b>
                <span className="small muted ellipsis">
                  {c.title} · {tr("jusqu’au {0}", formatDate(c.expires))}
                </span>
                <div className="spacer" />
                <button className="icon-btn" aria-label={tr("Copier {0}", pretty(c.code))} onClick={() => copy(c.code)}>
                  {copied === c.code ? <Check size={15} /> : <Copy size={15} />}
                </button>
                <button className="icon-btn danger" aria-label={tr("Supprimer {0}", pretty(c.code))} onClick={() => void remove(c)}>
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Onglet « Avec un code » de la fenêtre Nouvelle instance. */
export function CodeImport({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('');
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'read' | 'install' | null>(null);
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

  useEffect(() => {
    setInfo(null);
    setError('');
    if (clean.length !== 8) return;
    let alive = true;
    setBusy('read');
    api.share
      .read(clean)
      .then((i) => alive && setInfo(i), (e) => alive && setError((e as Error).message))
      .finally(() => alive && setBusy(null));
    return () => {
      alive = false;
    };
  }, [clean]);

  const install = async () => {
    setBusy('install');
    onDone();
    toast({ type: 'info', title: tr("Installation lancée"), message: info!.title });
    const r = await attempt(() => api.share.install(clean), tr("Installation impossible"));
    if (!r) return;
    // ne change pas de page si le joueur est passé à autre chose entre-temps
    const page = useStore.getState().route.page;
    if (page === 'home' || page === 'instances') navigate({ page: 'instance', id: r.instance.id });
    if (r.missing.length) toast({ type: 'warning', title: tr("{0} fichier(s) à ajouter vous-même", r.missing.length), message: r.missing.join(', ') });
    else toast({ type: 'success', title: tr("{0} est prête", r.instance.name), message: tr("Les fichiers du jeu finissent de se télécharger si besoin.") });
  };

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="field">
        <label className="label" htmlFor="code-instance">
          {tr("Code reçu d’un ami")}
        </label>
        <div className="row" style={{ gap: 10 }}>
          <input id="code-instance" className="input code-input" value={clean.length > 4 ? pretty(clean) : clean} onChange={(e) => setCode(e.target.value)} placeholder="K7RM-4XQP" autoFocus spellCheck={false} autoComplete="off" />
          {busy === 'read' && <Spinner size={16} />}
        </div>
      </div>
      {error && (
        <div className="callout err" role="alert">
          <FileWarning size={16} />
          <span className="small">{error}</span>
        </div>
      )}
      {info && (
        <>
          <Summary info={info} />
          {info.author && <span className="small muted">{tr("Partagée par {0} le {1}. N’installez que les instances de personnes que vous connaissez.", info.author, formatDate(info.created || Date.now()))}</span>}
          <Missing files={info.missing} pack={info.pack} reading />
          <button className="btn primary lg" style={{ alignSelf: 'flex-start' }} disabled={!!busy} onClick={install}>
            <Download size={16} /> {tr("Installer cette instance")}
          </button>
        </>
      )}
      {!info && !error && <p className="small muted" style={{ margin: 0 }}>{tr("Lithavo crée la même instance : version du jeu, loader, mods, packs et shaders, téléchargés depuis Modrinth.")}</p>}
    </div>
  );
}
