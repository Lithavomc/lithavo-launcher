import { useState } from 'react';
import { CheckCircle2, LogIn, RefreshCw, ShieldCheck, Shirt, Trash2, UserRound } from 'lucide-react';
import type { Account } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, navigate, toast, useStore } from '../lib/store';
import { RoleBadge } from '../components/RoleBadge';
import { cx, formatDate } from '../lib/format';
import { SkinBody, SkinHead } from '../components/visuals';
import { openMicrosoftLogin, openOffline } from '../components/Login';
import { confirmDialog, Spinner } from '../components/ui';

import { tr } from '../lib/i18n';
export default function Accounts() {
  const accounts = useStore((s) => s.accounts);
  const settings = useStore((s) => s.settings)!;
  const role = useStore((s) => s.role);
  const active = accounts.find((a) => a.id === settings.activeAccountId) || accounts[0];
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const refresh = async (a: Account) => {
    setRefreshing(a.id);
    const r = await attempt(() => api.accounts.refresh(a.id), tr("Actualisation impossible"));
    setRefreshing(null);
    if (r) toast({ type: 'success', title: tr("Compte actualisé"), message: r.username });
  };
  const remove = async (a: Account) => {
    if (
      await confirmDialog({
        title: tr("Retirer {0} ?", a.username),
        message: a.type === 'msa' ? tr("Les jetons de connexion enregistrés pour ce compte seront effacés de cet ordinateur.") : tr("Le profil hors-ligne sera retiré (vos mondes ne sont pas affectés)."),
        confirm: tr("Retirer"),
        danger: true,
      })
    )
      attempt(() => api.accounts.remove(a.id));
  };

  return (
    <div className="page-inner">
      <div className="page-head">
        <div>
          <h1 className="page-title">{tr("Comptes")}</h1>
          <div className="page-sub">{tr("Ajoutez autant de comptes que vous voulez et passez de l’un à l’autre sans vous déconnecter. Votre mot de passe n’est jamais saisi ni stocké par Lithavo.")}</div>
        </div>
        <div className="spacer" />
        <button className="btn" onClick={openOffline}>
          <UserRound size={16} /> {tr("Profil hors-ligne")}
        </button>
        <button className="btn primary" onClick={() => void openMicrosoftLogin()}>
          <LogIn size={16} /> {accounts.length ? tr("Ajouter un compte Microsoft") : tr("Compte Microsoft")}
        </button>
      </div>

      {accounts.length === 0 ? (
        <div className="card pad" style={{ display: 'grid', gridTemplateColumns: '220px 1fr', gap: 28, alignItems: 'center' }}>
          <div className="skin-stage">
            <SkinBody scale={8} />
          </div>
          <div>
            <h2 style={{ margin: '0 0 8px' }}>{tr("Ajoutez votre compte Minecraft")}</h2>
            <div className="muted" style={{ marginBottom: 18 }}>
              {tr("Connectez-vous avec le compte Microsoft qui possède Minecraft: Java Edition. La connexion se fait sur la page officielle de Microsoft, dans votre navigateur, à l’aide d’un code à usage unique.")}
            </div>
            <div className="row">
              <button className="btn primary lg" onClick={() => void openMicrosoftLogin()}>
                <LogIn size={18} /> {tr("Se connecter avec Microsoft")}
              </button>
              <button className="btn lg ghost" onClick={openOffline}>
                {tr("Profil hors-ligne")}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="col" style={{ gap: 10 }}>
            {accounts.map((a) => {
              const isActive = a.id === active?.id;
              return (
                <div key={a.id} className={cx('card content-row')} style={{ padding: 14, borderColor: isActive ? 'var(--accent)' : undefined }}>
                  <div className="c-main">
                    <SkinHead url={a.skinUrl} name={a.username} size={44} />
                    <div style={{ minWidth: 0 }}>
                      <div className="row" style={{ gap: 8 }}>
                        <span className="c-name">{a.username}</span>
                        {a.type === 'msa' ? (
                          <span className="badge accent">
                            <ShieldCheck size={12} /> {tr("Microsoft")}
                          </span>
                        ) : (
                          <span className="badge">{tr("Hors-ligne")}</span>
                        )}
                        {a.needsReauth && <span className="badge warning">{tr("Reconnexion requise")}</span>}
                        {isActive && role?.role && <RoleBadge role={role.role} label />}
                      </div>
                      <div className="c-sub mono tiny ellipsis">
                        {a.uuid} {tr("· ajouté le")} {formatDate(a.addedAt)}
                      </div>
                    </div>
                  </div>
                  {isActive && (
                    <button className="btn sm" onClick={() => navigate({ page: 'skins' })}>
                      <Shirt size={13} /> {tr("Skin et cape")}
                    </button>
                  )}
                  {isActive ? (
                    <span className="badge success">
                      <CheckCircle2 size={12} /> {tr("Actif")}
                    </span>
                  ) : (
                    <button className="btn sm" onClick={() => attempt(() => api.accounts.setActive(a.id))}>
                      {tr("Utiliser")}
                    </button>
                  )}
                  {a.type === 'msa' &&
                    (a.needsReauth ? (
                      <button className="btn sm primary" onClick={() => void openMicrosoftLogin()}>
                        <LogIn size={13} /> {tr("Se reconnecter")}
                      </button>
                    ) : (
                      <button className="icon-btn" title={tr("Actualiser le profil et les jetons")} onClick={() => refresh(a)} disabled={refreshing === a.id}>
                        {refreshing === a.id ? <Spinner size={14} /> : <RefreshCw size={15} />}
                      </button>
                    ))}
                  <button className="icon-btn danger" title={tr("Retirer")} onClick={() => remove(a)}>
                    <Trash2 size={15} />
                  </button>
                </div>
              );
            })}
            <div className="callout" style={{ marginTop: 6 }}>
              <ShieldCheck size={16} />
              <span className="small">
                {tr("Les jetons Microsoft sont chiffrés avec la protection des données de Windows (DPAPI) et ne quittent jamais cet ordinateur, sauf vers les serveurs officiels Microsoft, Xbox Live et Mojang.")}
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
