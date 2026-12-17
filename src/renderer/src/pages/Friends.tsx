// Amis : liste facultative, demandes à accepter des deux côtés, et « Rejoindre » le serveur d'un ami.
import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, Gamepad2, LogIn, MoreHorizontal, Play, Plus, RefreshCw, Server, ShieldCheck, UserPlus, Users, X } from 'lucide-react';
import type { Friend, FriendsState, InstanceView, Settings } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, toast, useStore } from '../lib/store';
import { cx, formatPlayTime, LOADER_LABEL, timeAgo } from '../lib/format';
import { openMicrosoftLogin } from '../components/Login';
import { launchChecked } from '../components/ModCheck';
import { confirmDialog, Empty, Modal, openMenu, Spinner } from '../components/ui';
import { PlayerHead } from '../components/PlayerHead';
import { InstanceIcon } from '../components/visuals';

import { tr } from '../lib/i18n';

type Show = Settings['friendsShow'];
const SHOW: { id: Show; label: string; desc: string }[] = [
  { id: 'server', label: tr("Quand je joue, et sur quel serveur"), desc: tr("Vos amis peuvent vous rejoindre en un clic.") },
  { id: 'playing', label: tr("Quand je joue, sans le serveur"), desc: tr("Vos amis voient que vous jouez, pas où.") },
  { id: 'none', label: tr("Rien : je parais hors ligne"), desc: tr("Vous voyez toujours vos amis.") },
];

function ShowChoice({ value, onChange }: { value: Show; onChange: (v: Show) => void }) {
  return (
    <div className="choice-list" role="radiogroup" aria-label={tr("Ce que vos amis voient")}>
      {SHOW.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} className={cx('choice', value === o.id && 'on')} onClick={() => onChange(o.id)}>
          <span className="dot" aria-hidden />
          <span>
            <b>{o.label}</b>
            <span className="small muted">{o.desc}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** Choix de l'instance pour rejoindre un ami ; la version de Minecraft devrait être la même que la sienne. */
function JoinModal({ friend, onClose }: { friend: Friend; onClose: () => void }) {
  const instances = useStore((s) => s.instances);
  const setCreateOpen = useStore((s) => s.setCreateOpen);
  const list = [...instances].sort((a, b) => Number(b.gameVersion === friend.game) - Number(a.gameVersion === friend.game) || (b.lastPlayed || 0) - (a.lastPlayed || 0));
  const same = list.filter((i) => i.gameVersion === friend.game);
  const [all, setAll] = useState(false);
  const shown = all ? list : same;
  const copy = () => {
    void navigator.clipboard.writeText(friend.server!);
    toast({ type: 'success', title: tr("Adresse copiée"), message: friend.server });
  };
  const join = (i: InstanceView) => {
    onClose();
    void launchChecked(i.id, { server: friend.server });
  };
  return (
    <Modal title={tr("Rejoindre {0}", friend.name)} onClose={onClose}>
      <div className="join-server">
        <Server size={17} aria-hidden />
        <span className="selectable ellipsis">{friend.server}</span>
        <button className="btn sm ghost" onClick={copy}>
          <Copy size={13} /> {tr("Copier")}
        </button>
      </div>
      <p className="small muted" style={{ margin: '12px 0' }}>
        {friend.game
          ? tr("{0} joue en Minecraft {1}. Choisissez l’instance à lancer : si le serveur demande des mods, prenez celle qui les contient.", friend.name, friend.game)
          : tr("Choisissez l’instance à lancer : si le serveur demande des mods, prenez celle qui les contient.")}
      </p>
      {!shown.length && (
        <div className="callout" style={{ marginBottom: 12 }}>
          <Gamepad2 size={16} />
          <span className="small">{tr("Vous n’avez pas d’instance en Minecraft {0}. Beaucoup de serveurs acceptent aussi d’autres versions.", friend.game || '?')}</span>
        </div>
      )}
      <div className="col" style={{ gap: 8, maxHeight: 320, overflow: 'auto' }}>
        {shown.map((i) => (
          <button key={i.id} className="join-inst" disabled={i.running} onClick={() => join(i)}>
            <InstanceIcon inst={i} size={36} />
            <span style={{ minWidth: 0 }}>
              <b className="ellipsis">{i.name}</b>
              <span className="small muted">
                {i.gameVersion} · {LOADER_LABEL[i.loader]}
              </span>
            </span>
            {i.running ? <span className="small muted">{tr("Déjà lancée : utilisez « Multijoueur » dans le jeu")}</span> : <Play size={16} aria-hidden />}
          </button>
        ))}
      </div>
      <div className="row" style={{ gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        {!all && list.length > same.length && (
          <button className="btn sm ghost" onClick={() => setAll(true)}>
            {tr("Voir toutes mes instances")}
          </button>
        )}
        {!same.length && (
          <button
            className="btn sm"
            onClick={() => {
              onClose();
              setCreateOpen(true);
            }}
          >
            <Plus size={14} /> {tr("Créer une instance")}
          </button>
        )}
      </div>
    </Modal>
  );
}

function FriendRow({ f, onJoin }: { f: Friend; onJoin: () => void }) {
  const remove = async () => {
    if (await confirmDialog({ title: tr("Retirer {0} de vos amis ?", f.name), message: tr("Vous disparaîtrez aussi de sa liste."), confirm: tr("Retirer"), danger: true })) await attempt(() => api.friends.remove(f.uuid), tr("Retrait impossible"));
  };
  return (
    <div className={cx('friend', f.state)}>
      <div className="friend-head">
        <PlayerHead uuid={f.uuid} name={f.name} />
        <span className="presence" aria-hidden />
      </div>
      <div style={{ minWidth: 0 }}>
        <div className="friend-name ellipsis">{f.name}</div>
        <div className="small muted ellipsis">
          {f.state === 'playing' ? (
            <>
              {f.game ? tr("Joue en Minecraft {0}", f.game) : tr("En jeu")}
              {f.server ? ` · ${f.server}` : ''}
              {f.since ? ` · ${tr("depuis {0}", formatPlayTime((Date.now() - f.since) / 1000))}` : ''}
            </>
          ) : f.state === 'online' ? (
            tr("En ligne dans le launcher")
          ) : (
            tr("Hors ligne")
          )}
        </div>
      </div>
      <div className="spacer" />
      {f.state === 'playing' && f.server && (
        <button className="btn sm play" onClick={onJoin}>
          <Play size={13} fill="currentColor" /> {tr("Rejoindre")}
        </button>
      )}
      <button
        className="icon-btn"
        aria-label={tr("Actions pour {0}", f.name)}
        onClick={(e) =>
          openMenu(e, [
            ...(f.server ? [{ label: tr("Copier l’adresse du serveur"), icon: <Copy size={15} />, onClick: () => void navigator.clipboard.writeText(f.server!) }] : []),
            { label: tr("Retirer des amis"), icon: <X size={15} />, danger: true, onClick: () => void remove() },
          ])
        }
      >
        <MoreHorizontal size={17} />
      </button>
    </div>
  );
}

function AddFriend({ inputRef }: { inputRef: React.RefObject<HTMLInputElement | null> }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.friends.add(name);
      setMsg({ ok: true, text: r.friend ? tr("{0} est dans vos amis.", r.name) : r.already ? tr("Vous avez déjà envoyé une demande à {0}.", r.name) : tr("Demande envoyée à {0}. Elle attend sa réponse dans Lithavo, page « Amis ».", r.name) });
      setName('');
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
    setBusy(false);
  };
  return (
    <form className="card pad" onSubmit={add}>
      <label className="card-title" htmlFor="ami-pseudo" style={{ display: 'block', marginBottom: 8 }}>
        {tr("Ajouter un ami")}
      </label>
      <div className="row" style={{ gap: 8 }}>
        <input id="ami-pseudo" ref={inputRef} className="input" style={{ flex: 1, minWidth: 0 }} value={name} onChange={(e) => (setName(e.target.value), setMsg(null))} placeholder={tr("Son pseudo Minecraft")} maxLength={16} spellCheck={false} autoComplete="off" />
        <button className="btn primary" disabled={busy || !name.trim()}>
          {busy ? <Spinner size={14} /> : <UserPlus size={15} />} {tr("Ajouter")}
        </button>
      </div>
      <div className={cx('small', msg ? (msg.ok ? 'ok-text' : 'danger-text') : 'muted')} style={{ marginTop: 8 }} role="status">
        {msg?.text || tr("Votre ami doit utiliser Lithavo avec un compte Microsoft.")}
      </div>
    </form>
  );
}

/** Présentation et choix avant l'activation : rien n'est envoyé tant que le joueur n'a pas accepté. */
function Welcome({ state }: { state: FriendsState }) {
  const [show, setShow] = useState<Show>('server');
  const [busy, setBusy] = useState(false);
  const enable = async () => {
    setBusy(true);
    await attempt(() => api.friends.enable(show), tr("Activation impossible"));
    setBusy(false);
  };
  return (
    <div className="card pad friends-welcome">
      <div>
        <h2>{tr("Voir qui joue, et rejoindre en un clic")}</h2>
        <p className="muted">{tr("Ajoutez vos amis par leur pseudo Minecraft. Dès qu’ils acceptent, chacun voit quand l’autre joue, avec environ une minute de retard.")}</p>
        <div className="label" style={{ margin: '18px 0 8px' }}>{tr("Ce que vos amis verront de vous")}</div>
        <ShowChoice value={show} onChange={setShow} />
        <button className="btn primary lg" style={{ marginTop: 18 }} disabled={busy} onClick={enable}>
          {busy ? <Spinner size={15} /> : <Users size={17} />} {tr("Activer pour {0}", state.account?.name || '')}
        </button>
      </div>
      <div className="callout">
        <ShieldCheck size={16} />
        <span className="small">
          {tr("En activant la liste, le serveur Lithavo garde votre pseudo, votre identifiant Minecraft public, vos amis et ce que vous choisissez de montrer. Seuls les amis acceptés des deux côtés vous voient. Tout est effacé quand vous la désactivez.")}
        </span>
      </div>
    </div>
  );
}

export default function Friends() {
  const state = useStore((s) => s.friends);
  const settings = useStore((s) => s.settings)!;
  const saveSettings = useStore((s) => s.saveSettings);
  const [join, setJoin] = useState<Friend | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    api.friends.state().then((friends) => useStore.setState({ friends }), () => {});
  }, []);

  const refresh = async () => {
    setBusy(true);
    await attempt(() => api.friends.refresh());
    setBusy(false);
  };
  const disable = async () => {
    if (await confirmDialog({ title: tr("Désactiver la liste d’amis ?"), message: tr("Vos amis et vos demandes seront effacés du serveur Lithavo. Cette action ne peut pas être annulée."), confirm: tr("Désactiver et effacer"), danger: true })) await attempt(() => api.friends.disable(), tr("Désactivation impossible"));
  };
  const answer = (uuid: string, yes: boolean) => void attempt(() => api.friends.answer(uuid, yes), tr("Réponse non envoyée"));
  const listed = state && (state.status === 'ready' || state.status === 'connecting' || state.status === 'error');
  const online = state?.friends.filter((f) => f.state !== 'offline').length || 0;
  const startJoin = (f: Friend) => {
    const same = useStore.getState().instances.filter((i) => i.gameVersion === f.game);
    // une seule instance possible : elle part directement
    if (same.length === 1 && !same[0].running) void launchChecked(same[0].id, { server: f.server });
    else setJoin(f);
  };

  return (
    <div className="page-inner">
      <div className="page-head">
        <div>
          <h1 className="page-title">{tr("Amis")}</h1>
          <div className="page-sub">
            {!listed ? tr("Retrouvez vos amis dans Lithavo.") : state.status === 'connecting' ? tr("Connexion au serveur Lithavo…") : state.friends.length ? tr("{0} ami(s), {1} en ligne", state.friends.length, online) : tr("Ajoutez un premier ami pour commencer.")}
          </div>
        </div>
        <div className="spacer" />
        {listed && (
          <button className="btn" disabled={busy || state.status === 'connecting'} onClick={refresh}>
            {busy || state.status === 'connecting' ? <Spinner size={14} /> : <RefreshCw size={15} />} {tr("Actualiser")}
          </button>
        )}
      </div>

      {!state ? (
        <Spinner />
      ) : state.status === 'unavailable' ? (
        <Empty icon={<Users size={28} />} title={tr("Amis indisponibles dans cette version")}>
          {tr("Le serveur Lithavo n’est pas configuré.")}
        </Empty>
      ) : state.status === 'no-account' ? (
        <Empty
          icon={<Users size={28} />}
          title={tr("Un compte Microsoft est nécessaire")}
          action={
            <button className="btn primary" onClick={() => void openMicrosoftLogin()}>
              <LogIn size={16} /> {tr("Se connecter avec Microsoft")}
            </button>
          }
        >
          {tr("C’est lui qui prouve votre pseudo : personne ne peut se faire passer pour vous, ni pour vos amis.")}
        </Empty>
      ) : state.status === 'off' ? (
        <Welcome state={state} />
      ) : (
        <div className="friends-grid">
          <div className="col" style={{ gap: 16, minWidth: 0 }}>
            {state.status === 'error' && (
              <div className="callout warn">
                <RefreshCw size={16} />
                <span className="small">{tr("La liste n’a pas pu être actualisée : {0}", state.error)}</span>
              </div>
            )}
            {state.received.length > 0 && (
              <section className="card pad">
                <div className="card-title" style={{ marginBottom: 6 }}>{tr("Demandes reçues")}</div>
                {state.received.map((r) => (
                  <div key={r.uuid} className="friend">
                    <PlayerHead uuid={r.uuid} name={r.name} />
                    <div style={{ minWidth: 0 }}>
                      <div className="friend-name ellipsis">{r.name}</div>
                      <div className="small muted">{timeAgo(r.at)}</div>
                    </div>
                    <div className="spacer" />
                    <button className="btn sm primary" onClick={() => answer(r.uuid, true)}>
                      <Check size={14} /> {tr("Accepter")}
                    </button>
                    <button className="btn sm ghost" onClick={() => answer(r.uuid, false)}>
                      {tr("Refuser")}
                    </button>
                  </div>
                ))}
              </section>
            )}
            <section className="card pad">
              {state.friends.length ? (
                state.friends.map((f) => <FriendRow key={f.uuid} f={f} onJoin={() => startJoin(f)} />)
              ) : state.status === 'connecting' ? (
                <div className="row muted">
                  <Spinner size={15} /> {tr("Connexion au serveur Lithavo…")}
                </div>
              ) : (
                <Empty
                  icon={<UserPlus size={26} />}
                  title={tr("Aucun ami pour le moment")}
                  action={
                    <button className="btn" onClick={() => input.current?.focus()}>
                      <UserPlus size={15} /> {tr("Ajouter un ami")}
                    </button>
                  }
                >
                  {tr("Entrez son pseudo Minecraft : il recevra votre demande dans Lithavo.")}
                </Empty>
              )}
            </section>
          </div>
          <div className="col" style={{ gap: 16, minWidth: 0 }}>
            <AddFriend inputRef={input} />
            {state.sent.length > 0 && (
              <section className="card pad">
                <div className="card-title" style={{ marginBottom: 6 }}>{tr("Demandes envoyées")}</div>
                {state.sent.map((r) => (
                  <div key={r.uuid} className="friend">
                    <PlayerHead uuid={r.uuid} name={r.name} size={30} />
                    <div style={{ minWidth: 0 }}>
                      <div className="friend-name ellipsis">{r.name}</div>
                      <div className="small muted">{tr("En attente · {0}", timeAgo(r.at))}</div>
                    </div>
                    <div className="spacer" />
                    <button className="icon-btn" title={tr("Annuler la demande")} aria-label={tr("Annuler la demande à {0}", r.name)} onClick={() => void attempt(() => api.friends.remove(r.uuid), tr("Annulation impossible"))}>
                      <X size={15} />
                    </button>
                  </div>
                ))}
              </section>
            )}
            <section className="card pad">
              <div className="card-title row" style={{ gap: 7, marginBottom: 10 }}>
                <Eye size={16} aria-hidden /> {tr("Ce que vos amis voient")}
              </div>
              <ShowChoice value={settings.friendsShow} onChange={(friendsShow) => void saveSettings({ friendsShow })} />
              <p className="small muted" style={{ margin: '12px 0 0' }}>
                {tr("L’adresse d’un serveur sur votre réseau local n’est jamais montrée.")}
              </p>
              <button className="btn sm ghost" style={{ marginTop: 10 }} onClick={disable}>
                {tr("Désactiver la liste d’amis…")}
              </button>
            </section>
          </div>
        </div>
      )}
      {join && <JoinModal friend={join} onClose={() => setJoin(null)} />}
    </div>
  );
}
