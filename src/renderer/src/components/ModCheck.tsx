// Rapport de vérification des mods : affiché quand un lancement est interrompu, ou à la demande.
import { useState } from 'react';
import { AlertOctagon, AlertTriangle, ArrowUpCircle, CheckCircle2, FolderOpen, Play, Search, ShieldAlert, Trash2 } from 'lucide-react';
import type { ModCheckIssue } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, navigate, toast, useStore } from '../lib/store';
import { cx, LOADER_LABEL } from '../lib/format';
import { confirmDialog, Modal, Spinner } from './ui';

import { tr } from '../lib/i18n';
/** Lance une instance ; si la vérification des mods bloque, ouvre le rapport. */
export async function launchChecked(instanceId: string, opts: { server?: string; force?: boolean } = {}) {
  const inst = useStore.getState().instances.find((i) => i.id === instanceId);
  const r = await attempt(() => api.instances.launch(instanceId, opts), tr("Lancement de {0} impossible", inst?.name || tr("l’instance")));
  if (r?.blocked) useStore.getState().setModCheck({ report: r.blocked, launch: opts });
}

const SEV: Record<ModCheckIssue['severity'], { icon: typeof AlertTriangle; label: string }> = {
  critical: { icon: ShieldAlert, label: tr("Danger") },
  error: { icon: AlertOctagon, label: tr("Bloquant") },
  warning: { icon: AlertTriangle, label: tr("À vérifier") },
};

export function ModCheckHost() {
  const state = useStore((s) => s.modCheck);
  const setModCheck = useStore((s) => s.setModCheck);
  const inst = useStore((s) => s.instances.find((i) => i.id === state?.report.instanceId));
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [loaderDone, setLoaderDone] = useState<string | null>(null);
  const [loaderBusy, setLoaderBusy] = useState(false);
  if (!state || !inst) return null;
  const { report, launch } = state;
  const close = () => {
    setRemoved(new Set());
    setLoaderDone(null);
    setModCheck(null);
  };
  const critical = report.issues.some((i) => i.severity === 'critical');
  const blocking = report.issues.filter((i) => i.severity !== 'warning').length;
  const forceLaunch = async () => {
    if (critical) {
      const ok = await confirmDialog({
        title: tr("Lancer malgré un mod dangereux ?"),
        message: tr("Un mod correspond à un malware connu. Le lancer peut compromettre ce PC et vos comptes. Retirez-le plutôt, sauf si vous êtes certain qu’il s’agit d’une erreur."),
        confirm: tr("Lancer quand même"),
        danger: true,
      });
      if (!ok) return;
    }
    close();
    launchChecked(inst.id, { ...launch, force: true });
  };
  const updateLoader = async () => {
    setLoaderBusy(true);
    const r = await attempt(() => api.instances.latestLoader(inst.id), tr("Mise à jour du loader impossible"));
    setLoaderBusy(false);
    if (r) setLoaderDone(r.version);
  };
  const trash = async (files: string[]) => {
    await attempt(async () => {
      await api.content.remove(inst.id, 'mods', files);
      setRemoved((s) => new Set([...s, ...files]));
      toast({ type: 'success', title: files.length > 1 ? tr("Fichiers mis à la corbeille") : tr("Fichier mis à la corbeille"), message: files.join(', ') });
    }, tr("Suppression impossible"));
  };
  return (
    <Modal
      title={report.issues.length ? tr("Mods de « {0} » : {1} point{2} à corriger", inst.name, report.issues.length, report.issues.length > 1 ? 's' : '') : tr("Mods de « {0} »", inst.name)}
      icon={critical ? <ShieldAlert size={19} style={{ color: 'var(--danger)' }} /> : <AlertTriangle size={19} style={{ color: blocking ? 'var(--danger)' : 'var(--warning)' }} />}
      onClose={close}
      size="medium"
      footer={
        <>
          <button className="btn ghost" onClick={() => api.instances.openFolder(inst.id, 'mods' as any)}>
            <FolderOpen size={15} /> {tr("Dossier mods")}
          </button>
          <div className="spacer" />
          {launch && report.issues.length > 0 && (
            <button className={cx('btn', critical ? 'danger' : 'ghost')} onClick={forceLaunch}>
              <Play size={15} /> {tr("Lancer quand même")}
            </button>
          )}
          {launch && (removed.size > 0 || loaderDone) && (
            <button
              className="btn play"
              onClick={() => {
                close();
                launchChecked(inst.id, launch);
              }}
            >
              <Play size={15} fill="currentColor" /> {tr("Revérifier et lancer")}
            </button>
          )}
          <button className="btn primary" onClick={close}>
            {tr("Fermer")}
          </button>
        </>
      }
    >
      {!report.issues.length ? (
        <div className="row" style={{ gap: 10 }}>
          <CheckCircle2 size={22} style={{ color: 'var(--success)' }} />
          <span>
            {tr("Aucun problème détecté sur")} {report.mods} {tr("mod")}{report.mods > 1 ? 's' : ''}
            {report.scanned ? tr(", analyse de sécurité comprise ({0} fichier{1})", report.scanned, report.scanned > 1 ? 's' : '') : ''}.
          </span>
        </div>
      ) : (
        <div className="col" style={{ gap: 10 }}>
          {launch && (
            <div className="small muted">
              {tr("Le lancement a été interrompu pour éviter un plantage")}{critical ? tr(" ou une infection") : ''}{tr(". Corrigez les points ci-dessous, ou lancez quand même si vous savez ce que vous faites.")}
            </div>
          )}
          <div className="mc-issues">
            {report.issues.map((i, k) => {
              const S = SEV[i.severity];
              const gone = i.files.every((f) => removed.has(f)) || (i.kind === 'loader-version' && !!loaderDone);
              return (
                <div key={k} className={cx('mc-issue', i.severity, gone && 'resolved')}>
                  <S.icon size={18} />
                  <div className="col" style={{ gap: 3, minWidth: 0, flex: 1 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <b className="small">{i.title}</b>
                      <span className="badge">{S.label}</span>
                    </div>
                    <span className="small muted selectable">{i.detail}</span>
                    {i.files.length > 0 && <span className="tiny muted mono ellipsis selectable">{i.files.join(' · ')}</span>}
                    {!gone && (
                      <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                        {i.kind === 'loader-version' && (
                          <button className="btn sm" disabled={loaderBusy} onClick={updateLoader}>
                            {loaderBusy ? <Spinner size={13} /> : <ArrowUpCircle size={13} />} {tr("Mettre à jour")} {LOADER_LABEL[inst.loader]}
                          </button>
                        )}
                        {i.kind === 'missing-dep' && i.dependency && (
                          <button
                            className="btn sm"
                            onClick={() => {
                              close();
                              navigate({ page: 'discover', type: 'mod', instanceId: inst.id, query: i.dependency });
                            }}
                          >
                            <Search size={13} /> {tr("Chercher «")} {i.dependency} »
                          </button>
                        )}
                        {(i.kind === 'malware' || i.kind === 'loader' || i.kind === 'game-version') && (
                          <button className={cx('btn sm', i.kind === 'malware' && 'danger')} onClick={() => trash(i.files)}>
                            <Trash2 size={13} /> {tr("Mettre à la corbeille")}
                          </button>
                        )}
                        {i.kind === 'duplicate' && i.files.slice(0, -1).map((f) => (
                          <button key={f} className="btn sm" onClick={() => trash([f])} title={tr("Garde les autres fichiers")}>
                            <Trash2 size={13} /> {tr("Retirer")} {f}
                          </button>
                        ))}
                      </div>
                    )}
                    {gone && (
                      <span className="tiny" style={{ color: 'var(--success)' }}>
                        {i.kind === 'loader-version' ? tr("{0} {1} sera installé au prochain lancement", LOADER_LABEL[inst.loader], loaderDone) : tr("Retiré")}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {report.scanned > 0 && (
            <div className="tiny muted">
              {tr("Analyse de sécurité :")} {report.scanned} {tr("fichier")}{report.scanned > 1 ? 's' : ''} {tr("comparé")}{report.scanned > 1 ? 's' : ''} {tr("aux indicateurs publics du malware fractureiser. Les mods récents d’autres sources ne peuvent pas tous être reconnus : téléchargez vos mods depuis Modrinth ou CurseForge.")}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
