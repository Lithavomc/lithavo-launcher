// Signaler un bug en un clic (rôles Lithavo) : le joueur décrit le problème, relit le journal joint, peut le modifier
// ou le retirer ; seul ce qu'il voit est envoyé, avec son pseudo Minecraft, à l'équipe (son logiciel et son salon
// privé sur Discord). Le joueur voit ensuite ce que l'équipe en a fait : vu, corrigé ou rejeté.
import { useEffect, useState } from 'react';
import { Bug } from 'lucide-react';
import type { MyReport } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, toast, useStore } from '../lib/store';
import { Modal, Spinner } from './ui';
import { LOADER_LABEL } from '../lib/format';

import { LOCALE, tr } from '../lib/i18n';

const STATE: Record<MyReport['status'], { label: () => string; cls: string }> = {
  0: { label: () => tr("Envoyé"), cls: '' },
  1: { label: () => tr("Vu par l’équipe"), cls: 'seen' },
  2: { label: () => tr("Corrigé"), cls: 'fixed' },
  3: { label: () => tr("Rejeté"), cls: 'rejected' },
};

/** Signalements déjà envoyés par ce compte et leur état. */
function MyReports() {
  const [list, setList] = useState<MyReport[] | null>(null);
  useEffect(() => {
    api.reports
      .mine()
      .then(setList)
      .catch(() => setList([]));
  }, []);
  if (!list?.length) return null;
  return (
    <details className="my-reports">
      <summary className="small">{tr("Mes signalements ({0})", list.length)}</summary>
      <ul>
        {list.map((r) => (
          <li key={r.id}>
            <span className={`report-state ${STATE[r.status].cls}`}>{STATE[r.status].label()}</span>
            <span className="small ellipsis" title={r.excerpt}>
              {r.excerpt}
            </span>
            <span className="tiny faint">{new Date(r.created * 1000).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' })}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function BugReport({ onClose }: { onClose: () => void }) {
  const instances = useStore((s) => s.instances);
  const sorted = [...instances].sort((a, b) => Number(b.running) - Number(a.running) || (b.lastPlayed || 0) - (a.lastPlayed || 0));
  const [instance, setInstance] = useState(sorted[0]?.id ?? '');
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<{ version: string; system: string; log: string } | null>(null);
  const [log, setLog] = useState('');
  const [withLog, setWithLog] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setDraft(null);
    api.report
      .draft(instance || undefined)
      .then((d) => {
        if (!live) return;
        setDraft(d);
        setLog(d.log);
        setWithLog(!!d.log);
      })
      .catch(() => live && setDraft({ version: '', system: '', log: '' }));
    return () => {
      live = false;
    };
  }, [instance]);
  const send = async () => {
    if (!draft) return;
    setBusy(true);
    const name = instances.find((i) => i.id === instance);
    const head = [draft.system, name ? tr("Instance : {0} · {1} · {2}", name.name, name.gameVersion, LOADER_LABEL[name.loader] ?? name.loader) : ''].filter(Boolean).join('\n');
    const ok = await attempt(() => api.report.send({ text, log: withLog && log.trim() ? `${head}\n\n${log}` : head, version: draft.version }).then(() => true), tr("Signalement non envoyé"));
    setBusy(false);
    if (!ok) return;
    toast({ type: 'success', title: tr("Signalement envoyé"), message: tr("Merci ! L’équipe Lithavo le reçoit tout de suite ; vous verrez ici quand il sera vu ou corrigé.") });
    onClose();
  };
  const ready = text.trim().length >= 5 && !!draft && !busy;
  return (
    <Modal
      title={tr("Signaler un bug")}
      icon={<Bug size={18} />}
      size="medium"
      onClose={onClose}
      footer={
        <>
          <span className="tiny faint" style={{ flex: 1 }}>
            {tr("Envoyé à l’équipe Lithavo (son logiciel et son salon privé sur Discord) avec votre pseudo Minecraft. Cinq par jour au plus.")}
          </span>
          <button className="btn ghost" onClick={onClose}>
            {tr("Annuler")}
          </button>
          <button className="btn primary" disabled={!ready} onClick={() => void send()}>
            {busy ? <Spinner size={14} /> : tr("Envoyer")}
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 12 }}>
        <MyReports />
        <label className="col" style={{ gap: 4 }}>
          <span className="small muted">{tr("Que s’est-il passé ? Qu’attendiez-vous ?")}</span>
          <textarea className="input prose" rows={4} maxLength={4000} value={text} autoFocus onChange={(e) => setText(e.target.value)} placeholder={tr("Ex. : le jeu se ferme quand j’ouvre l’inventaire avec la garde-robe activée.")} />
        </label>
        <label className="col" style={{ gap: 4 }}>
          <span className="small muted">{tr("Journal de la dernière partie")}</span>
          <select className="input" value={instance} onChange={(e) => setInstance(e.target.value)}>
            <option value="">{tr("Aucune instance")}</option>
            {sorted.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} · {i.gameVersion}
              </option>
            ))}
          </select>
        </label>
        {!draft ? (
          <Spinner />
        ) : (
          <>
            {draft.system && <div className="tiny faint selectable">{draft.system}</div>}
            {draft.log ? (
              <>
                <label className="row small" style={{ gap: 8 }}>
                  <input type="checkbox" checked={withLog} onChange={(e) => setWithLog(e.target.checked)} />
                  {tr("Joindre ces lignes du journal (vous pouvez en retirer avant l’envoi)")}
                </label>
                {withLog && <textarea className="input mono report-log" rows={9} value={log} onChange={(e) => setLog(e.target.value)} spellCheck={false} />}
                <span className="tiny faint">{tr("Le dossier Windows de votre session est remplacé par « ~ » et les jetons de connexion sont masqués.")}</span>
              </>
            ) : (
              <span className="small muted">{instance ? tr("Aucun journal pour cette instance : lancez-la une fois, puis revenez ici.") : tr("Aucun journal joint.")}</span>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
