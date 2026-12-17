// Sélecteur de compte de la barre supérieure : changer de compte en un clic, en ajouter un sans déconnecter les autres.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, LogIn, Plus, Settings2, Shirt, UserRound } from 'lucide-react';
import type { Account } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, navigate, toast, useAccount, useStore } from '../lib/store';
import { RoleBadge } from './RoleBadge';
import { cx } from '../lib/format';
import { openMicrosoftLogin, openOffline } from './Login';
import { SkinHead } from './visuals';

import { tr } from '../lib/i18n';

const kind = (a: Account) => (a.needsReauth ? tr("Reconnexion requise") : a.type === 'msa' ? tr("Compte Microsoft") : tr("Profil hors-ligne"));

export function AccountSwitcher() {
  const accounts = useStore((s) => s.accounts);
  const active = useAccount();
  const [open, setOpen] = useState(false);
  const role = useStore((s) => s.role);
  const [right, setRight] = useState(12);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (open && btn.current) setRight(Math.max(8, window.innerWidth - btn.current.getBoundingClientRect().right));
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btn.current?.focus();
      }
    };
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', () => setOpen(false), { once: true });
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
    };
  }, [open]);

  const go = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const use = (a: Account) =>
    go(() => {
      if (a.needsReauth) return void openMicrosoftLogin();
      if (a.id === active?.id) return;
      void attempt(() => api.accounts.setActive(a.id)).then(() => toast({ type: 'success', title: tr("Vous jouez avec {0}", a.username) }));
    });

  if (!accounts.length)
    return (
      <button className="btn primary no-drag" onClick={() => void openMicrosoftLogin()}>
        <LogIn size={15} /> {tr("Se connecter")}
      </button>
    );

  return (
    <>
      <button ref={btn} className={cx('top-chip account', open && 'open')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title={tr("Changer de compte")}>
        {active && <SkinHead url={active.skinUrl} name={active.username} size={24} />}
        <span className="ellipsis">{active?.username}</span>
        {role?.role && <RoleBadge role={role.role} />}
        <ChevronDown size={14} className="sub" />
      </button>
      {open && (
        <div ref={pop} className="pop no-drag" role="menu" style={{ right, top: 'calc(var(--titlebar-h) + 2px)' }}>
          <div className="pop-title">{accounts.length > 1 ? tr("Jouer avec") : tr("Votre compte")}</div>
          <div className="acc-list">
            {accounts.map((a) => (
              <button key={a.id} role="menuitemradio" aria-checked={a.id === active?.id} className={cx('acc-row', a.id === active?.id && 'on')} onClick={use(a)}>
                <SkinHead url={a.skinUrl} name={a.username} size={34} />
                <span className="meta">
                  <span className="name ellipsis" style={{ display: 'block' }}>{a.username}</span>
                  <span className={cx('sub', a.needsReauth && 'warn')}>{kind(a)}</span>
                </span>
                {a.id === active?.id && <Check size={17} color="var(--accent-text)" />}
              </button>
            ))}
          </div>
          <hr />
          <button role="menuitem" className="acc-row" onClick={go(() => void openMicrosoftLogin())}>
            <span className="add-ico"><Plus size={17} /></span>
            <span className="meta">
              <span className="name" style={{ display: 'block' }}>{tr("Ajouter un compte Microsoft")}</span>
              <span className="sub">{tr("Les autres restent connectés")}</span>
            </span>
          </button>
          <button role="menuitem" className="acc-row" onClick={go(openOffline)}>
            <span className="add-ico"><UserRound size={16} /></span>
            <span className="meta">
              <span className="name" style={{ display: 'block' }}>{tr("Ajouter un profil hors-ligne")}</span>
              <span className="sub">{tr("Solo et réseau local")}</span>
            </span>
          </button>
          <hr />
          <div className="row" style={{ gap: 4, padding: '0 2px' }}>
            <button role="menuitem" className="btn ghost sm" style={{ flex: 1 }} onClick={go(() => navigate({ page: 'skins' }))}>
              <Shirt size={14} /> {tr("Changer de skin")}
            </button>
            <button role="menuitem" className="btn ghost sm" style={{ flex: 1 }} onClick={go(() => navigate({ page: 'accounts' }))}>
              <Settings2 size={14} /> {tr("Gérer")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
