// Import d'instances depuis le launcher officiel, Prism / PolyMC / MultiMC et CurseForge.
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, FolderSearch, RefreshCw } from 'lucide-react';
import type { ImportCandidate, ImportPart, ImportSourceInfo } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, navigate, toast } from '../lib/store';
import { cx, formatBytes, formatPlayTime, LOADER_LABEL, timeAgo } from '../lib/format';
import { Check, Spinner } from './ui';

import { tr } from '../lib/i18n';
interface Choice {
  on: boolean;
  parts: Set<ImportPart>;
}

export function ImportLaunchers({ onClose }: { onClose: () => void }) {
  const [sources, setSources] = useState<ImportSourceInfo[] | null>(null);
  const [extra, setExtra] = useState<ImportSourceInfo[]>([]);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [busy, setBusy] = useState(false);

  const detect = () => {
    setSources(null);
    api.importers
      .detect()
      .then(setSources)
      .catch((e) => {
        toast({ type: 'error', title: tr("Recherche impossible"), message: (e as Error).message });
        setSources([]);
      });
  };
  useEffect(detect, []);

  const all = useMemo(() => [...(sources || []), ...extra], [sources, extra]);
  const candidates = all.flatMap((s) => s.candidates);
  const choiceOf = (c: ImportCandidate): Choice => choices[c.key] || { on: false, parts: new Set(c.parts.filter((p) => p.defaultOn).map((p) => p.id)) };
  const setChoice = (c: ImportCandidate, patch: Partial<Choice>) => setChoices((m) => ({ ...m, [c.key]: { ...choiceOf(c), ...patch } }));
  const selected = candidates.filter((c) => choiceOf(c).on);
  const totalSize = selected.reduce((n, c) => n + c.parts.filter((p) => choiceOf(c).parts.has(p.id)).reduce((a, p) => a + p.size, 0), 0);

  const pickFolder = async () => {
    const dir = await api.app.pickFolder({ title: tr("Dossier d’un launcher ou d’une instance (MultiMC, Prism, CurseForge, .minecraft…)") });
    if (!dir) return;
    const r = await attempt(() => api.importers.scanFolder(dir), tr("Lecture du dossier impossible"));
    if (r === undefined) return;
    if (!r || !r.candidates.length) {
      toast({ type: 'warning', title: tr("Aucune instance reconnue"), message: tr("Choisissez le dossier d’un launcher (MultiMC, Prism…), son dossier « instances », une instance, ou un dossier .minecraft.") });
      return;
    }
    setExtra((x) => [...x.filter((s) => s.root !== r.root), r]);
    toast({ type: 'success', title: tr("{0} instance(s) trouvée(s)", r.candidates.length), message: r.label });
  };

  const run = async () => {
    setBusy(true);
    const reqs = selected.map((c) => ({ candidate: c, parts: [...choiceOf(c).parts] }));
    onClose();
    const r = await attempt(() => api.importers.run(reqs), tr("Import impossible"));
    setBusy(false);
    if (!r) return;
    if (r.errors.length) toast({ type: 'warning', title: tr("Import incomplet"), message: r.errors.join('\n') });
    if (r.created.length) {
      toast({ type: 'success', title: tr("{0} instance(s) importée(s)", r.created.length), message: tr("{0}. Le jeu et le loader seront installés au premier lancement.", r.created.map((c) => c.name).join(', ')) });
      navigate(r.created.length === 1 ? { page: 'instance', id: r.created[0].id } : { page: 'instances' });
    }
  };

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row" style={{ gap: 8 }}>
        <span className="muted small" style={{ flex: 1 }}>
          {tr("Les fichiers sont")} <b>{tr("copiés")}</b> {tr(": vos instances d’origine ne sont pas modifiées. Comptes et mots de passe ne sont jamais importés.")}
        </span>
        <button className="btn sm ghost" onClick={detect} title={tr("Relancer la recherche")}>
          <RefreshCw size={13} />
        </button>
        <button className="btn sm" onClick={pickFolder}>
          <FolderSearch size={14} /> {tr("Choisir un dossier…")}
        </button>
      </div>

      {sources === null ? (
        <div className="row muted" style={{ padding: 20 }}>
          <Spinner /> {tr("Recherche des launchers installés…")}
        </div>
      ) : !all.length ? (
        <div className="card pad muted small">
          {tr("Aucun launcher trouvé aux emplacements habituels (launcher officiel, Prism Launcher, PolyMC, application CurseForge). Pour MultiMC ou une installation portable, utilisez « Choisir un dossier… ».")}
        </div>
      ) : (
        <div className="imp-list">
          {all.map((s) => (
            <div key={s.root} className="imp-source">
              <div className="imp-source-head">
                <b>{s.label}</b>
                <span className="tiny faint mono ellipsis selectable">{s.root}</span>
                <span className="tiny faint">{s.candidates.length ? tr("{0} instance(s)", s.candidates.length) : tr("aucune instance")}</span>
              </div>
              {s.candidates.map((c) => {
                const ch = choiceOf(c);
                const size = c.parts.filter((p) => ch.parts.has(p.id)).reduce((a, p) => a + p.size, 0);
                return (
                  <div key={c.key} className={cx('imp-row', ch.on && 'on')}>
                    <Check on={ch.on} onChange={(v) => setChoice(c, { on: v })}>
                      <span className="col" style={{ gap: 2, minWidth: 0 }}>
                        <span className="row" style={{ gap: 8 }}>
                          <b className="ellipsis">{c.name}</b>
                          <span className="badge">
                            {c.gameVersion} · {LOADER_LABEL[c.loader]}
                            {c.loaderVersion ? ` ${c.loaderVersion}` : ''}
                          </span>
                          {c.alreadyImported && <span className="badge accent">{tr("déjà importée :")} {c.alreadyImported}</span>}
                        </span>
                        <span className="tiny faint">
                          {c.lastPlayed ? tr("Joué {0}", timeAgo(c.lastPlayed)) : tr("Jamais lancé")}
                          {c.playTime ? ` · ${formatPlayTime(c.playTime)}` : ''}
                          {c.memoryMax ? tr(" · {0} Mo de mémoire", c.memoryMax) : ''}
                          {ch.on ? tr(" · {0} à copier", formatBytes(size)) : ''}
                        </span>
                      </span>
                    </Check>
                    {ch.on && (
                      <div className="imp-parts">
                        {c.parts.length === 0 && <span className="tiny faint">{tr("Dossier de jeu vide : seule la configuration sera créée.")}</span>}
                        {c.parts.map((p) => (
                          <button
                            key={p.id}
                            className={cx('chip', ch.parts.has(p.id) && 'active')}
                            onClick={() => {
                              const n = new Set(ch.parts);
                              if (n.has(p.id)) n.delete(p.id);
                              else n.add(p.id);
                              setChoice(c, { parts: n });
                            }}
                            title={formatBytes(p.size)}
                          >
                            {p.label}
                            {p.count ? ` (${p.count})` : ''}
                          </button>
                        ))}
                        {c.warnings.map((w) => (
                          <div key={w} className="tiny imp-warn">
                            <AlertTriangle size={12} /> {w}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
        {selected.length > 0 && <span className="small faint">{formatBytes(totalSize)} {tr("au total")}</span>}
        <button className="btn primary" disabled={!selected.length || busy} onClick={run}>
          {busy ? <Spinner size={14} /> : <Download size={16} />} {tr("Importer")} {selected.length ? `(${selected.length})` : ''}
        </button>
      </div>
    </div>
  );
}
