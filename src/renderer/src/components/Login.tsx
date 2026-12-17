// Ajout d'un compte depuis n'importe quelle page (sélecteur de la barre supérieure, accueil, page Comptes).
// Plusieurs comptes Microsoft restent connectés côte à côte : en ajouter un ne déconnecte jamais les autres.
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, LogIn, ShieldCheck, UserPlus } from 'lucide-react';
import type { Account, MsAppStatus, MsLoginStart } from '../../../shared/types';
import { api, on } from '../lib/api';
import { attempt, toast, useStore } from '../lib/store';
import { Modal, Spinner } from './ui';
import { SkinHead } from './visuals';
import { ClientIdGuide } from './ClientIdGuide';

import { tr } from '../lib/i18n';

/** Ouvre la connexion Microsoft, ou explique pourquoi elle est indisponible dans cette version. */
export async function openMicrosoftLogin() {
  const st = await api.accounts.msStatus().catch(() => null);
  useStore.setState({ login: st?.available ? 'ms' : 'guide' });
}
export const openOffline = () => useStore.setState({ login: 'offline' });

export function LoginHost() {
  const login = useStore((s) => s.login);
  const close = () => useStore.setState({ login: null });
  if (login === 'ms') return <MicrosoftLogin onClose={close} />;
  if (login === 'offline') return <OfflineModal onClose={close} />;
  if (login === 'guide') return <ClientIdGuide onClose={close} onSaved={() => useStore.setState({ login: 'ms' })} />;
  return null;
}

function MicrosoftLogin({ onClose }: { onClose: () => void }) {
  const [start, setStart] = useState<MsLoginStart | null>(null);
  const [status, setStatus] = useState<'starting' | 'waiting' | 'progress' | 'success' | 'error'>('starting');
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<{ account: Account; known: boolean } | null>(null);
  const [left, setLeft] = useState(0);
  const [copied, setCopied] = useState(false);
  const [attemptNo, setAttemptNo] = useState(0);
  const done = useRef(false);
  const others = useStore((s) => s.accounts).filter((a) => a.type === 'msa');
  const [before] = useState(others.length);

  useEffect(() => {
    done.current = false;
    setStatus('starting');
    setStart(null);
    setResult(null);
    setCopied(false);
    const off = on('ms-login', (e: { status: 'progress' | 'success' | 'error'; message?: string; account?: Account; known?: boolean }) => {
      if (e.status === 'progress') {
        setStatus('progress');
        setMessage(e.message || '');
      } else if (e.status === 'success' && e.account) {
        done.current = true;
        setResult({ account: e.account, known: !!e.known });
        setStatus('success');
        if (!e.known) {
          toast({ type: 'success', title: tr("Compte ajouté"), message: tr("Connecté en tant que {0}", e.account.username) });
          setTimeout(onClose, 1600);
        }
      } else {
        done.current = true;
        setStatus('error');
        setMessage(e.message || tr("Erreur inconnue"));
      }
    });
    api.accounts
      .msStart()
      .then((s) => {
        setStart(s);
        setLeft(s.expiresIn);
        setStatus('waiting');
      })
      .catch((e) => {
        setStatus('error');
        setMessage(e.message);
      });
    return () => {
      off();
      if (!done.current) api.accounts.msCancel().catch(() => {});
    };
  }, [attemptNo]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (status !== 'waiting') return;
    const t = setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => clearInterval(t);
  }, [status]);

  const copyAndOpen = () => {
    if (!start) return;
    navigator.clipboard.writeText(start.userCode);
    setCopied(true);
    api.app.openExternal(start.verificationUri);
  };

  return (
    <Modal
      title={before ? tr("Ajouter un autre compte") : tr("Connexion Microsoft")}
      icon={<ShieldCheck size={20} color="var(--accent-text)" />}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            {status === 'success' ? tr("Fermer") : tr("Annuler")}
          </button>
          {(status === 'error' || (status === 'success' && result?.known)) && (
            <button className="btn primary" onClick={() => setAttemptNo((n) => n + 1)}>
              <LogIn size={15} /> {tr("Recommencer")}
            </button>
          )}
        </>
      }
    >
      {status === 'starting' && (
        <div className="row muted" style={{ padding: 20, justifyContent: 'center' }}>
          <Spinner /> {tr("Contact de Microsoft…")}
        </div>
      )}
      {status === 'waiting' && start && (
        <div className="col" style={{ gap: 16 }}>
          {before > 0 && (
            <div className="callout small">
              <UserPlus size={16} style={{ flex: 'none' }} />
              <span>{tr("Vos comptes déjà ajoutés restent connectés. Si la page de Microsoft vous reconnecte d’elle-même avec l’ancien, choisissez « Utiliser un autre compte ».")}</span>
            </div>
          )}
          <div className="muted">
            {tr("1. Ouvrez")} <b>{start.verificationUri.replace(/^https?:\/\//, '')}</b> {tr("dans votre navigateur.")}
            <br />
            {tr("2. Saisissez ce code, puis connectez-vous avec votre compte Microsoft.")}
          </div>
          <div className="code-box selectable">
            <span style={{ letterSpacing: '0.18em', fontWeight: 700 }}>{start.userCode}</span>
            <button className="icon-btn" title={tr("Copier")} onClick={() => (navigator.clipboard.writeText(start.userCode), setCopied(true))}>
              <Copy size={17} />
            </button>
          </div>
          <button className="btn primary lg" onClick={copyAndOpen}>
            <ExternalLink size={17} /> {copied ? tr("Rouvrir la page de connexion") : tr("Copier le code et ouvrir la page")}
          </button>
          <div className="row tiny faint" style={{ justifyContent: 'center' }}>
            <Spinner size={12} /> {tr("En attente de votre connexion… (expire dans")} {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')})
          </div>
          <div className="hint" style={{ textAlign: 'center' }}>
            {tr("Lithavo ne voit jamais votre mot de passe : il est saisi uniquement sur le site de Microsoft.")}
          </div>
        </div>
      )}
      {status === 'progress' && (
        <div className="row" style={{ padding: 20, justifyContent: 'center' }}>
          <Spinner /> {message}
        </div>
      )}
      {status === 'success' && result && (
        <div className="col" style={{ padding: '14px 0', gap: 12, alignItems: 'center', textAlign: 'center' }}>
          <SkinHead url={result.account.skinUrl} name={result.account.username} size={56} />
          {result.known ? (
            <>
              <b>{tr("{0} était déjà connecté", result.account.username)}</b>
              <div className="muted small" style={{ maxWidth: 400 }}>
                {tr("Sa session vient d’être renouvelée. Pour ajouter un compte différent, recommencez et choisissez « Utiliser un autre compte » sur la page de Microsoft, ou ouvrez-la dans une fenêtre de navigation privée.")}
              </div>
            </>
          ) : (
            <div className="row" style={{ color: 'var(--success)' }}>
              <CheckCircle2 size={20} /> {tr("Bienvenue,")} <b>{result.account.username}</b> !
            </div>
          )}
        </div>
      )}
      {status === 'error' && (
        <div className="callout err" style={{ whiteSpace: 'pre-line' }}>
          <AlertTriangle size={17} color="var(--danger)" style={{ flex: 'none' }} />
          <span className="selectable">{message}</span>
        </div>
      )}
    </Modal>
  );
}

function OfflineModal({ onClose }: { onClose: () => void }) {
  // réservé aux possesseurs du jeu : un compte Microsoft qui possède Minecraft doit être connecté
  const [status, setStatus] = useState<MsAppStatus | null>(null);
  useEffect(() => {
    api.accounts.msStatus().then(setStatus, () => setStatus(null));
  }, []);
  const locked = !!status && !status.offlineAllowed;
  const onMicrosoft = () => void openMicrosoftLogin();
  const [name, setName] = useState('');
  const valid = /^[A-Za-z0-9_]{3,16}$/.test(name);
  const add = async () => {
    if (!valid) return;
    const r = await attempt(() => api.accounts.addOffline(name), tr("Ajout impossible"));
    if (r) {
      await api.accounts.setActive(r.id);
      toast({ type: 'success', title: tr("Profil hors-ligne ajouté"), message: r.username });
      onClose();
    }
  };
  if (locked) {
    return (
      <Modal
        title={tr("Profil hors-ligne")}
        icon={<UserPlus size={19} />}
        onClose={onClose}
        footer={
          <>
            <button className="btn ghost" onClick={onClose}>
              {tr("Fermer")}
            </button>
            <button className="btn primary" onClick={onMicrosoft}>
              <LogIn size={15} /> {tr("Se connecter avec Microsoft")}
            </button>
          </>
        }
      >
        <div className="callout small">
          <ShieldCheck size={16} style={{ flex: 'none' }} />
          <span>
            {tr("Les profils hors-ligne sont réservés aux possesseurs de Minecraft: Java Edition. Connectez d’abord le compte Microsoft qui possède le jeu : vous pourrez ensuite ajouter des profils hors-ligne pour jouer en solo ou en réseau local.")}
          </span>
        </div>
      </Modal>
    );
  }
  return (
    <Modal
      title={tr("Profil hors-ligne")}
      icon={<UserPlus size={19} />}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            {tr("Annuler")}
          </button>
          <button className="btn primary" disabled={!valid} onClick={add}>
            {tr("Ajouter")}
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 14 }}>
        <div className="field">
          <label>{tr("Pseudo")}</label>
          <input className="input" autoFocus maxLength={16} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder={tr("Steve")} />
          <div className="hint" style={{ color: name && !valid ? 'var(--danger)' : undefined }}>{tr("3 à 16 caractères : lettres, chiffres et « _ ».")}</div>
        </div>
        <div className="callout warn small">
          <AlertTriangle size={16} style={{ flex: 'none' }} />
          <span>
            {tr("Le mode hors-ligne sert à jouer en solo ou en réseau local sans connexion. Il ne permet pas de rejoindre les serveurs qui vérifient les comptes. Il reste disponible tant qu’un compte Microsoft qui possède le jeu est connecté dans Lithavo.")}
          </span>
        </div>
      </div>
    </Modal>
  );
}

