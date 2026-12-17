// Bêta fermée : une version bêta ne s'ouvre qu'avec un compte Microsoft inscrit par l'équipe Lithavo (bêta-testeur,
// partenaire ou administrateur). Sinon, seul cet écran est montré ; le processus principal refuse aussi de lancer le jeu.
import { useEffect, useState } from 'react';
import { Copy, LogIn, RefreshCw, ShieldCheck } from 'lucide-react';
import type { BetaAccess } from '../../../shared/types';
import { isBeta, versionLabel } from '../../../shared/version';
import { api } from '../lib/api';
import { attempt, toast, useStore } from '../lib/store';
import { LogoMark } from './LogoMark';
import { openMicrosoftLogin } from './Login';
import { Spinner } from './ui';

import { tr } from '../lib/i18n';

/** null : version publique, ou vérification en cours ; sinon l'état de l'accès à la bêta. */
export function useBetaAccess(): { beta: boolean; access: BetaAccess | null; busy: boolean; check: (fresh: boolean) => Promise<void> } {
  const beta = isBeta(useStore((s) => s.sys?.appVersion) ?? '');
  const activeId = useStore((s) => s.settings?.activeAccountId);
  const accounts = useStore((s) => s.accounts.length);
  const role = useStore((s) => s.role?.role);
  const [access, setAccess] = useState<BetaAccess | null>(null);
  const [busy, setBusy] = useState(false);
  const check = async (fresh: boolean) => {
    setBusy(true);
    try {
      setAccess(await api.beta.access(fresh));
    } catch {
      setAccess({ state: 'offline', name: '' });
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (beta) void check(false);
  }, [beta, activeId, accounts, role]); // eslint-disable-line react-hooks/exhaustive-deps
  return { beta, access, busy, check };
}

export function BetaLock({ access, busy, onCheck }: { access: BetaAccess | null; busy: boolean; onCheck: () => void }) {
  const version = useStore((s) => s.sys?.appVersion);
  const all = useStore((s) => s.accounts);
  const accounts = all.filter((a) => a.type === 'msa');
  const activeId = useStore((s) => s.settings?.activeAccountId);
  const name = access && 'name' in access ? access.name ?? '' : '';
  const others = accounts.filter((a) => a.id !== activeId);
  const copy = () => {
    void navigator.clipboard.writeText(name).then(() => toast({ type: 'success', title: tr("Pseudo copié"), message: name }));
  };
  return (
    <div className="beta-lock">
      <div className="beta-lock-card">
        <LogoMark size={46} tile />
        <h1>{tr("Lithavo {0}", versionLabel(version, tr))}</h1>
        {!access ? (
          <Spinner size={24} />
        ) : access.state === 'signin' ? (
          <>
            <p>{tr("Cette version bêta est réservée aux bêta-testeurs et aux partenaires de Lithavo. Connectez le compte Microsoft que vous avez donné à l’équipe : c’est lui qui prouve votre pseudo.")}</p>
            <button className="btn primary" onClick={() => void openMicrosoftLogin()}>
              <LogIn size={16} /> {tr("Se connecter avec Microsoft")}
            </button>
          </>
        ) : access.state === 'denied' ? (
          <>
            <p>{tr("Le compte {0} n’est pas inscrit à la bêta. Donnez ce pseudo exact à l’équipe Lithavo, puis vérifiez de nouveau.", name)}</p>
            <div className="beta-lock-name">
              <b className="selectable">{name}</b>
              <button className="btn sm" onClick={copy} title={tr("Copier le pseudo")}>
                <Copy size={14} /> {tr("Copier")}
              </button>
            </div>
            <button className="btn primary" disabled={busy} onClick={onCheck}>
              {busy ? <Spinner size={14} /> : <RefreshCw size={16} />} {tr("Vérifier de nouveau")}
            </button>
          </>
        ) : access.state === 'offline' ? (
          <>
            <p>{tr("Impossible de vérifier votre accès à la bêta : le service Lithavo ne répond pas. Vérifiez votre connexion, puis réessayez.")}</p>
            <button className="btn primary" disabled={busy} onClick={onCheck}>
              {busy ? <Spinner size={14} /> : <RefreshCw size={16} />} {tr("Réessayer")}
            </button>
          </>
        ) : null}
        {access && access.state !== 'signin' && (
          <div className="beta-lock-foot">
            {others.length > 0 && (
              <select className="input" value="" onChange={(e) => void attempt(() => api.accounts.setActive(e.target.value), tr("Compte non changé"))} aria-label={tr("Utiliser un autre compte")}>
                <option value="">{tr("Utiliser un autre compte…")}</option>
                {others.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.username}
                  </option>
                ))}
              </select>
            )}
            <button className="btn ghost sm" onClick={() => void openMicrosoftLogin()}>
              <LogIn size={14} /> {tr("Ajouter un compte Microsoft")}
            </button>
          </div>
        )}
        <p className="small muted beta-lock-note">
          <ShieldCheck size={13} /> {tr("Votre mot de passe Microsoft n’est jamais demandé par Lithavo : la connexion se fait sur la page officielle de Microsoft.")}
        </p>
      </div>
    </div>
  );
}
