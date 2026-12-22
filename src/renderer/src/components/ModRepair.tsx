// Réparer une instance dont les mods ne marchent plus : mods incompatibles repérés pendant une partie (désactiver, ou
// installer une version qui va avec l'autre mod) et retour aux versions d'avant une mise à jour.
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowDownToLine, BadgeCheck, EyeOff, History, PowerOff, Undo2, Wrench, X } from 'lucide-react';
import type { ContentBatch, ContentKind, InstanceView, ModFix, ModIssue } from '../../../shared/types';
import { api, on } from '../lib/api';
import { attempt, toast, useStore } from '../lib/store';
import { cx, formatDate, timeAgo } from '../lib/format';
import { Check, Modal, Spinner } from './ui';
import { tr } from '../lib/i18n';

const DAY = 24 * 3600 * 1000;

const withVersion = (name: string, version?: string | null) => (version ? `${name} ${version}` : name);

function issueTitle(i: ModIssue): string {
  if (i.owner.kind === 'mod') return tr("« {0} » ne va pas avec « {1} »", withVersion(i.name, i.version), withVersion(i.owner.name || '', i.owner.version));
  return tr("« {0} » ne marche pas bien ici", withVersion(i.name, i.version));
}

/** Problèmes de l'instance encore à régler, relus à chaque changement signalé par le moteur. */
export function useModIssues(instanceId: string): ModIssue[] {
  const [issues, setIssues] = useState<ModIssue[]>([]);
  const running = useStore((s) => s.instances.find((i) => i.id === instanceId)?.running);
  const load = useCallback(() => {
    api.mods.issues(instanceId).then(setIssues).catch(() => setIssues([]));
  }, [instanceId]);
  useEffect(() => {
    load();
    return on('mod-issues', (m: { instanceId: string }) => m.instanceId === instanceId && load());
  }, [load, instanceId, running]);
  return issues.filter((i) => !i.ignored);
}

export function ModIssues({ inst }: { inst: InstanceView }) {
  const issues = useModIssues(inst.id);
  const [open, setOpen] = useState<string | null>(null);
  const current = issues.find((i) => i.modId === open);
  if (!issues.length) return null;
  return (
    <>
      {issues.map((i) => (
        <div key={i.modId} className="callout warn issue">
          <AlertTriangle size={17} color="var(--warning)" />
          <div className="issue-text">
            <b>{issueTitle(i)}</b>
            <div>{i.pending ? (i.pending.type === 'disable' ? tr("Il sera désactivé à la fermeture du jeu.") : tr("« {0} » passera en version {1} à la fermeture du jeu.", i.pending.title || '', i.pending.versionNumber || '')) : i.message}</div>
          </div>
          {i.pending ? (
            <button className="btn sm" onClick={() => attempt(() => api.mods.cancelFix(inst.id, i.modId))}>
              <X size={13} /> {tr("Annuler")}
            </button>
          ) : (
            <>
              <button className="btn sm primary" onClick={() => setOpen(i.modId)}>
                <Wrench size={13} /> {tr("Réparer")}
              </button>
              <button className="icon-btn" title={tr("Ne plus signaler ce problème")} onClick={() => attempt(() => api.mods.ignoreIssue(inst.id, i.modId))}>
                <EyeOff size={15} />
              </button>
            </>
          )}
        </div>
      ))}
      {current && !current.pending && <RepairModal inst={inst} issue={current} onClose={() => setOpen(null)} />}
    </>
  );
}

function RepairModal({ inst, issue, onClose }: { inst: InstanceView; issue: ModIssue; onClose: () => void }) {
  const [found, setFound] = useState<{ options: ModFix[]; known: boolean } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    let alive = true;
    api.mods
      .fixes(inst.id, issue.modId)
      .then((r) => alive && setFound(r))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [inst.id, issue.modId]);

  const apply = async (key: string, action: Parameters<typeof api.mods.fix>[2]) => {
    setBusy(key);
    const r = await attempt(() => api.mods.fix(inst.id, issue.modId, action), tr("Réparation impossible"));
    setBusy('');
    if (!r) return;
    toast({ type: 'success', title: r.pending ? tr("Ce sera fait à la fermeture du jeu") : tr("C’est réparé"), message: r.message });
    onClose();
  };

  const why = (o: ModFix) => {
    if (o.kind === 'self') return tr("Version plus récente de ce mod pour Minecraft {0}. Lithavo ne peut pas vérifier à l’avance qu’elle règle le problème.", inst.gameVersion);
    return o.verified
      ? tr("Lithavo a ouvert ce fichier : il contient bien ce que « {0} » cherche.", issue.name)
      : tr("Version sortie à la même époque que « {0} ». Lithavo n’a pas pu vérifier son contenu.", withVersion(issue.name, issue.version));
  };

  return (
    <Modal title={tr("Réparer « {0} »", issue.name)} icon={<Wrench size={19} />} size="medium" onClose={onClose}>
      <div className="col" style={{ gap: 14 }}>
        <div className="muted small">{issue.message}</div>
        {inst.running && (
          <div className="callout">
            <AlertTriangle size={16} />
            <span>{tr("Le jeu est ouvert : la solution choisie sera appliquée à sa fermeture.")}</span>
          </div>
        )}
        <div className="col" style={{ gap: 8 }}>
          {!found && !error && (
            <div className="fix-row muted">
              <Spinner size={16} /> {tr("Recherche d’une version compatible sur Modrinth…")}
            </div>
          )}
          {error && (
            <div className="fix-row muted">
              <AlertTriangle size={16} /> {tr("Recherche impossible : {0}", error)}
            </div>
          )}
          {found && !found.options.length && (
            <div className="fix-row muted">
              <AlertTriangle size={16} /> {found.known ? tr("Aucune autre version à proposer sur Modrinth pour Minecraft {0}.", inst.gameVersion) : tr("Ce mod ne vient pas de Modrinth : Lithavo ne peut pas chercher d’autre version.")}
            </div>
          )}
          {found?.options.map((o) => (
            <div key={o.versionId} className="fix-row">
              {o.verified ? <BadgeCheck size={18} color="var(--success)" /> : <ArrowDownToLine size={18} />}
              <div className="issue-text">
                <b>
                  {o.older ? tr("Revenir à {0} {1}", o.title, o.versionNumber) : tr("Mettre à jour {0} vers {1}", o.title, o.versionNumber)}
                </b>
                <div className="muted small">
                  {why(o)} {tr("Sortie le {0}.", formatDate(Date.parse(o.published)))}
                </div>
                {o.older && <div className="tiny faint">{tr("Une version plus ancienne peut ne pas relire ce qui a été enregistré avec la version actuelle.")}</div>}
              </div>
              <button
                className={cx('btn sm', o === found.options[0] && 'primary')}
                disabled={!!busy}
                onClick={() => apply(o.versionId, { type: 'replace', fileName: o.fileName, versionId: o.versionId, versionNumber: o.versionNumber, title: o.title })}
              >
                {busy === o.versionId ? <Spinner size={13} /> : <ArrowDownToLine size={13} />} {tr("Installer")}
              </button>
            </div>
          ))}
          <div className="fix-row">
            <PowerOff size={18} />
            <div className="issue-text">
              <b>{tr("Désactiver « {0} »", issue.name)}</b>
              <div className="muted small">{tr("Le mod reste dans l’instance, et vous pouvez le réactiver quand vous voulez.")}</div>
            </div>
            <button className="btn sm" disabled={!!busy} onClick={() => apply('disable', { type: 'disable' })}>
              {busy === 'disable' ? <Spinner size={13} /> : <PowerOff size={13} />} {tr("Désactiver")}
            </button>
          </div>
        </div>
        <div className="tiny faint">{tr("L’ancienne version d’un mod remplacé est gardée : le bouton « Versions précédentes » de l’onglet Contenu permet de la remettre.")}</div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ versions précédentes

const batchLabel = (b: ContentBatch) => (b.reason === 'repair' ? tr("Réparation") : b.reason === 'install' ? tr("Changement de version") : tr("Mise à jour"));

export function RollbackModal({ inst, kind, onClose, onDone }: { inst: InstanceView; kind: ContentKind; onClose: () => void; onDone?: () => void }) {
  const [batches, setBatches] = useState<ContentBatch[] | null>(null);
  const [key, setKey] = useState('');
  const [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.content
      .history(inst.id, kind)
      .then((b) => {
        setBatches(b);
        setKey(b[0]?.key || '');
      })
      .catch(() => setBatches([]));
  }, [inst.id, kind]);
  const batch = batches?.find((b) => b.key === key);
  const chosen = (batch?.items || []).filter((i) => !off.has(i.old));

  const run = async () => {
    setBusy(true);
    const r = await attempt(() => api.content.undo(inst.id, kind, key, chosen.map((i) => i.old)), tr("Retour en arrière impossible"));
    setBusy(false);
    if (!r) return;
    if (r.restored) toast({ type: 'success', title: tr("{0} ancienne(s) version(s) remise(s)", r.restored), message: inst.name });
    if (r.failed.length) toast({ type: 'warning', title: tr("{0} élément(s) non remis", r.failed.length), message: r.failed.map((f) => `${f.name} : ${f.error}`).join('\n') });
    onDone?.();
    onClose();
  };

  return (
    <Modal
      title={tr("Versions précédentes")}
      icon={<History size={19} />}
      size="medium"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            {tr("Annuler")}
          </button>
          <button className="btn primary" disabled={busy || !chosen.length || inst.running} onClick={run}>
            {busy ? <Spinner size={14} /> : <Undo2 size={16} />} {tr("Remettre")} ({chosen.length})
          </button>
        </>
      }
    >
      {!batches ? (
        <Spinner />
      ) : !batch ? (
        <div className="muted small">{tr("Aucune mise à jour à annuler.")}</div>
      ) : (
        <div className="col" style={{ gap: 14 }}>
          <div className="muted small">{tr("Lithavo garde les fichiers remplacés lors des 3 derniers changements. Choisissez ceux à remettre dans leur ancienne version.")}</div>
          {inst.running && (
            <div className="callout warn">
              <AlertTriangle size={16} />
              <span>{tr("Fermez le jeu avant de changer les versions des mods.")}</span>
            </div>
          )}
          {batches.length > 1 && (
            <select
              className="select"
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                setOff(new Set());
              }}
            >
              {batches.map((b) => (
                <option key={b.key} value={b.key}>
                  {batchLabel(b)} · {timeAgo(b.at)} · {tr("{0} élément(s)", b.items.length)}
                </option>
              ))}
            </select>
          )}
          {batches.length === 1 && (
            <div className="small">
              <b>{batchLabel(batch)}</b> · {timeAgo(batch.at)}
            </div>
          )}
          <div className="col rollback-list">
            {batch.items.map((i) => (
              <Check
                key={i.old}
                on={!off.has(i.old)}
                onChange={(v) => {
                  const n = new Set(off);
                  if (v) n.delete(i.old);
                  else n.add(i.old);
                  setOff(n);
                }}
              >
                <span className="ellipsis" style={{ flex: 1 }}>
                  {i.name}
                </span>
                <span className="tiny faint ellipsis" title={`${i.new} → ${i.old}`}>
                  {i.newVersion || i.new} → <b>{i.oldVersion || i.old}</b>
                </span>
              </Check>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Après un plantage, si des mods ont changé de version récemment : proposer de revenir en arrière. */
export function UndoAfterCrash({ inst }: { inst: InstanceView }) {
  const crashed = useStore((s) => s.games[inst.id]?.crashed);
  const [last, setLast] = useState<ContentBatch | null>(null);
  const [open, setOpen] = useState(false);
  const show = !!crashed && !inst.running;
  const load = useCallback(() => {
    api.content
      .history(inst.id, 'mods')
      .then((b) => setLast(b[0] && Date.now() - b[0].at < 3 * DAY ? b[0] : null))
      .catch(() => setLast(null));
  }, [inst.id]);
  useEffect(() => {
    if (show) load();
    else setLast(null);
  }, [show, load]);
  if (!last && !open) return null;
  return (
    <>
      {last && (
        <div className="callout issue">
          <History size={17} />
          <div className="issue-text">
            <b>{tr("Des mods ont changé de version {0}", timeAgo(last.at))}</b>
            <div>{tr("Si le jeu marchait avant, vous pouvez remettre les anciennes versions ({0} mod(s)).", last.items.length)}</div>
          </div>
          <button className="btn sm" onClick={() => setOpen(true)}>
            <Undo2 size={13} /> {tr("Versions précédentes")}
          </button>
        </div>
      )}
      {open && <RollbackModal inst={inst} kind="mods" onClose={() => setOpen(false)} onDone={load} />}
    </>
  );
}
