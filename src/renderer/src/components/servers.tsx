// Liste des serveurs multijoueur d'une instance (servers.dat) avec leur état en direct.
// Utilisée par l'onglet Serveurs du launcher et par le Menu Lithavo en jeu.
import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Globe, Pencil, Play, Plus, RefreshCw, Trash2, Users } from 'lucide-react';
import type { MotdPart, ServerEntry, ServerStatus } from '../../../shared/types';
import { api } from '../lib/api';
import { cx } from '../lib/format';
import { Empty } from './ui';

import { tr } from '../lib/i18n';
export function Motd({ parts }: { parts?: MotdPart[] }) {
  if (!parts?.length) return null;
  return (
    <div className="srv-motd">
      {parts.map((p, i) => (
        <span
          key={i}
          style={{
            color: p.color,
            fontWeight: p.bold ? 700 : undefined,
            fontStyle: p.italic ? 'italic' : undefined,
            textDecoration: [p.underlined && 'underline', p.strikethrough && 'line-through'].filter(Boolean).join(' ') || undefined,
          }}
        >
          {p.text}
        </span>
      ))}
    </div>
  );
}

function Signal({ status }: { status?: ServerStatus }) {
  if (!status) return <span className="srv-signal loading" title={tr("Interrogation du serveur…")}><i /><i /><i /><i /><i /></span>;
  if (!status.online) return <span className="srv-signal off" title={status.error || tr("Hors ligne")}><i /><i /><i /><i /><i /></span>;
  const ms = status.latency ?? 999;
  const bars = ms < 150 ? 5 : ms < 300 ? 4 : ms < 600 ? 3 : ms < 1000 ? 2 : 1;
  return (
    <span className={cx('srv-signal', bars <= 2 && 'weak')} title={tr("{0} ms", ms)}>
      {[1, 2, 3, 4, 5].map((b) => <i key={b} className={b <= bars ? 'on' : ''} />)}
    </span>
  );
}

export function useServers(instanceId: string) {
  const [servers, setServers] = useState<ServerEntry[] | null>(null);
  const [status, setStatus] = useState<Record<string, ServerStatus>>({});
  const [error, setError] = useState('');
  const ping = useCallback((list: ServerEntry[]) => {
    setStatus({});
    const ips = list.map((s) => s.ip).filter(Boolean);
    if (ips.length) api.servers.ping(ips).then(setStatus).catch(() => {});
  }, []);
  const load = useCallback(() => {
    api.servers
      .list(instanceId)
      .then((l) => {
        setServers(l);
        setError('');
        ping(l);
      })
      .catch((e) => {
        setServers([]);
        setError(String(e?.message || e));
      });
  }, [instanceId, ping]);
  useEffect(load, [load]);
  return { servers, setServers, status, error, load, refresh: () => servers && ping(servers) };
}

export function ServerRow(props: {
  server: ServerEntry;
  status?: ServerStatus;
  actions?: React.ReactNode;
}) {
  const { server: s, status } = props;
  const icon = status?.favicon || s.icon;
  return (
    <div className={cx('srv', status && !status.online && 'offline')}>
      {icon ? <img className="srv-icon" src={icon} alt="" /> : <div className="srv-icon ph"><Globe size={20} /></div>}
      <div className="srv-main">
        <div className="row" style={{ gap: 8, minWidth: 0 }}>
          <b className="ellipsis">{s.name}</b>
          <span className="tiny muted ellipsis selectable">{s.ip}</span>
        </div>
        {status ? (
          status.online ? (
            <Motd parts={status.motd} />
          ) : (
            <div className="srv-motd err">{status.error || tr("Serveur injoignable")}</div>
          )
        ) : (
          <div className="srv-motd muted">{tr("Interrogation du serveur…")}</div>
        )}
      </div>
      <div className="srv-side">
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
          {status?.online && status.players && (
            <span className="small" title={status.players.sample?.length ? status.players.sample.join('\n') : undefined}>
              <Users size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
              {status.players.online}/{status.players.max}
            </span>
          )}
          <Signal status={status} />
        </div>
        {status?.online && status.version && <span className="tiny muted ellipsis" style={{ maxWidth: 180 }}>{status.version}</span>}
        {props.actions && <div className="srv-actions">{props.actions}</div>}
      </div>
    </div>
  );
}

export function CopyAddress({ ip }: { ip: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn sm ghost"
      onClick={() => {
        navigator.clipboard.writeText(ip).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? <Check size={14} /> : <Copy size={14} />} {done ? tr("Copiée") : tr("Copier l’adresse")}
    </button>
  );
}

/** Formulaire d'ajout ou de modification d'un serveur. */
export function ServerForm(props: { initial?: { name: string; ip: string }; onSubmit: (v: { name: string; ip: string }) => Promise<unknown>; onCancel: () => void }) {
  const [name, setName] = useState(props.initial?.name || '');
  const [ip, setIp] = useState(props.initial?.ip || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    if (!ip.trim()) return;
    setBusy(true);
    setErr('');
    try {
      await props.onSubmit({ name: name.trim() || ip.trim(), ip: ip.trim() });
    } catch (e: any) {
      setErr(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="srv-form">
      <input className="input" placeholder={tr("Nom (facultatif)")} value={name} onChange={(e) => setName(e.target.value)} maxLength={64} />
      <input
        className="input"
        placeholder={tr("Adresse : play.exemple.fr ou 192.168.1.20:25565")}
        value={ip}
        onChange={(e) => setIp(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && submit()}
        autoFocus
      />
      <button className="btn primary sm" disabled={!ip.trim() || busy} onClick={submit}>
        <Check size={14} /> {props.initial ? tr("Enregistrer") : tr("Ajouter")}
      </button>
      <button className="btn ghost sm" onClick={props.onCancel}>
        {tr("Annuler")}
      </button>
      {err && <div className="callout err" style={{ gridColumn: '1 / -1' }}>{err}</div>}
    </div>
  );
}

/** Liste complète avec gestion (launcher). */
export function ServersManager({ instanceId, running, onPlay }: { instanceId: string; running: boolean; onPlay: (ip: string) => void }) {
  const { servers, setServers, status, error, load, refresh } = useServers(instanceId);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [opErr, setOpErr] = useState('');
  const op = async (fn: () => Promise<ServerEntry[]>) => {
    setOpErr('');
    try {
      const l = await fn();
      setServers(l);
      return l;
    } catch (e: any) {
      setOpErr(String(e?.message || e));
      throw e;
    }
  };
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row" style={{ gap: 8 }}>
        <div className="col" style={{ gap: 2, flex: 1 }}>
          <b>{tr("Serveurs multijoueur")}</b>
          <span className="tiny muted">{tr("La liste de l’écran Multijoueur du jeu. État et joueurs interrogés en direct, comme dans Minecraft.")}</span>
        </div>
        <button className="btn sm ghost" onClick={refresh} disabled={!servers?.length}>
          <RefreshCw size={14} /> {tr("Actualiser")}
        </button>
        <button className="btn sm" onClick={() => setAdding(true)} disabled={running} title={running ? tr("Fermez le jeu pour modifier la liste") : undefined}>
          <Plus size={14} /> {tr("Ajouter")}
        </button>
      </div>
      {running && <div className="callout warn">{tr("Le jeu est lancé : la liste est en lecture seule (Minecraft la réécrit en quittant).")}</div>}
      {error && <div className="callout err">{error}</div>}
      {opErr && <div className="callout err">{opErr}</div>}
      {adding && (
        <ServerForm
          onCancel={() => setAdding(false)}
          onSubmit={async (v) => {
            await op(() => api.servers.add(instanceId, v));
            setAdding(false);
            load();
          }}
        />
      )}
      {!servers ? (
        <div className="muted small">{tr("Chargement…")}</div>
      ) : !servers.length ? (
        <Empty icon={<Globe size={26} />} title={tr("Aucun serveur enregistré")}>
          {tr("Ajoutez un serveur ici ou depuis l’écran Multijoueur du jeu.")}
        </Empty>
      ) : (
        <div className="srv-list">
          {servers.map((s, i) =>
            editing === i ? (
              <ServerForm
                key={`e${i}`}
                initial={s}
                onCancel={() => setEditing(null)}
                onSubmit={async (v) => {
                  await op(() => api.servers.edit(instanceId, i, v));
                  setEditing(null);
                  load();
                }}
              />
            ) : (
              <ServerRow
                key={`${i}:${s.ip}`}
                server={s}
                status={status[s.ip]}
                actions={
                  <>
                    <button className="btn sm play" disabled={running} onClick={() => onPlay(s.ip)} title={running ? tr("Le jeu est déjà lancé") : tr("Lancer le jeu et rejoindre ce serveur")}>
                      <Play size={13} fill="currentColor" /> {tr("Jouer")}
                    </button>
                    <button className="icon-btn" disabled={running || i === 0} title={tr("Monter")} onClick={() => op(() => api.servers.move(instanceId, i, i - 1)).catch(() => {})}>
                      <ArrowUp size={15} />
                    </button>
                    <button className="icon-btn" disabled={running || i === servers.length - 1} title={tr("Descendre")} onClick={() => op(() => api.servers.move(instanceId, i, i + 1)).catch(() => {})}>
                      <ArrowDown size={15} />
                    </button>
                    <button className="icon-btn" disabled={running} title={tr("Modifier")} onClick={() => setEditing(i)}>
                      <Pencil size={15} />
                    </button>
                    <button className="icon-btn danger" disabled={running} title={tr("Retirer de la liste")} onClick={() => op(() => api.servers.remove(instanceId, i)).catch(() => {})}>
                      <Trash2 size={15} />
                    </button>
                  </>
                }
              />
            ),
          )}
        </div>
      )}
    </div>
  );
}
