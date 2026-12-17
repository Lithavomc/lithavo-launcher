import { useEffect, useMemo, useState } from 'react';
import { Calendar, Download, ExternalLink, Heart, Package, Plus, Check as CheckIcon } from 'lucide-react';
import type { InstanceView, ProjectDetails, ProjectVersion, SearchParams } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, navigate, toast, useStore } from '../lib/store';
import { compact, formatDate, LOADER_LABEL, timeAgo } from '../lib/format';
import { Lightbox, Modal, Segmented, Spinner } from './ui';
import { RemoteIcon, RichText } from './visuals';

import { tr } from '../lib/i18n';
export function isCompatible(inst: InstanceView, type: SearchParams['type'], p?: { gameVersions: string[]; loaders: string[] }) {
  if (type === 'modpack') return true;
  if (type === 'mod' && inst.loader === 'vanilla') return false;
  if (!p) return true;
  if (p.gameVersions.length && !p.gameVersions.includes(inst.gameVersion)) return false;
  if (type === 'mod' && p.loaders.length) {
    const ok = inst.loader === 'quilt' ? ['quilt', 'fabric'] : inst.loader === 'neoforge' && inst.gameVersion === '1.20.1' ? ['neoforge', 'forge'] : [inst.loader];
    if (!p.loaders.some((l) => ok.includes(l))) return false;
  }
  return true;
}

export async function installToInstance(inst: InstanceView, source: 'modrinth' | 'curseforge', projectId: string, type: SearchParams['type'], title: string, versionId?: string) {
  const r = await attempt(() => api.content.install({ instanceId: inst.id, source, projectId, versionId, type, title }), tr("Installation de {0} impossible", title));
  if (r) {
    const deps = r.installed.length - 1;
    toast({
      type: 'success',
      title: tr("{0} installé", title),
      message: tr("Dans {0}{1}", inst.name, deps > 0 ? tr(" (+ {0} dépendance{1})", deps, deps > 1 ? 's' : '') : ''),
    });
    if (r.manual.length)
      toast({ type: 'warning', title: tr("Téléchargement manuel requis"), message: r.manual.map((m) => `${m.title} : ${m.url}`).join('\n') });
  }
  return r;
}

export async function installModpack(source: 'modrinth' | 'curseforge', projectId: string, title: string, versionId?: string) {
  if (source !== 'modrinth') {
    toast({ type: 'info', title: tr("Modpacks CurseForge"), message: tr("Téléchargez le .zip du modpack sur CurseForge puis importez-le (Instances › Importer).") });
    return;
  }
  toast({ type: 'info', title: tr("Installation du modpack"), message: title });
  const inst = await attempt(() => api.modpacks.installModrinth(projectId, versionId), tr("Installation de {0} impossible", title));
  if (inst) navigate({ page: 'instance', id: inst.id });
}

export function ProjectModal(props: {
  source: 'modrinth' | 'curseforge';
  id: string;
  type: SearchParams['type'];
  target?: InstanceView;
  onClose: () => void;
}) {
  const instances = useStore((s) => s.instances);
  const [p, setP] = useState<ProjectDetails | null>(null);
  const [versions, setVersions] = useState<ProjectVersion[] | null>(null);
  const [tab, setTab] = useState<'desc' | 'versions' | 'gallery'>('desc');
  const [target, setTarget] = useState<string>(props.target?.id || '');
  const [busy, setBusy] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const targetInst = instances.find((i) => i.id === target);

  useEffect(() => {
    api.discover
      .project(props.source, props.id, props.type)
      .then(setP)
      .catch((e) => {
        toast({ type: 'error', title: tr("Projet introuvable"), message: e.message });
        props.onClose();
      });
  }, [props.source, props.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setVersions(null);
    api.discover
      .versions(props.source, props.id, targetInst && props.type !== 'modpack' ? { loader: targetInst.loader, gameVersion: targetInst.gameVersion, type: props.type } : {})
      .then(setVersions)
      .catch(() => setVersions([]));
  }, [props.source, props.id, target]); // eslint-disable-line react-hooks/exhaustive-deps

  const compatibleInstances = useMemo(() => (p ? instances.filter((i) => isCompatible(i, props.type, p)) : []), [instances, p, props.type]);

  const install = async (versionId?: string) => {
    if (!p) return;
    setBusy(versionId || 'main');
    if (props.type === 'modpack') await installModpack(props.source, p.id, p.title, versionId);
    else if (targetInst) await installToInstance(targetInst, props.source, p.id, props.type, p.title, versionId);
    setBusy(null);
    if (props.type === 'modpack') props.onClose();
  };

  return (
    <Modal title={p ? '' : tr("Chargement…")} onClose={props.onClose} size="wide">
      {!p ? (
        <div className="row" style={{ padding: 40, justifyContent: 'center' }}>
          <Spinner />
        </div>
      ) : (
        <div>
          <div className="row" style={{ gap: 18, alignItems: 'flex-start', padding: '14px 0 18px' }}>
            <RemoteIcon url={p.iconUrl} size={84} fallback={<Package size={36} />} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2 style={{ margin: '2px 0 4px', fontSize: 24, letterSpacing: '-0.02em' }}>{p.title}</h2>
              <div className="muted">{p.description}</div>
              <div className="row wrap small faint" style={{ marginTop: 10, gap: 14 }}>
                {p.author && <span>{tr("par")} <b className="muted">{p.author}</b></span>}
                <span className="row" style={{ gap: 5 }}>
                  <Download size={13} /> {compact(p.downloads)}
                </span>
                {p.follows !== undefined && (
                  <span className="row" style={{ gap: 5 }}>
                    <Heart size={13} /> {compact(p.follows)}
                  </span>
                )}
                {p.updated && (
                  <span className="row" style={{ gap: 5 }}>
                    <Calendar size={13} /> {tr("mis à jour")} {timeAgo(p.updated)}
                  </span>
                )}
                {p.license && <span>{tr("Licence")} {p.license}</span>}
              </div>
              <div className="row wrap" style={{ gap: 6, marginTop: 10 }}>
                {p.loaders.slice(0, 6).map((l) => (
                  <span key={l} className={`badge loader loader-${l}`}>
                    {LOADER_LABEL[l] || l}
                  </span>
                ))}
                {p.categories.slice(0, 6).map((c) => (
                  <span key={c} className="badge">
                    {c}
                  </span>
                ))}
              </div>
            </div>
            <div className="col" style={{ alignItems: 'stretch', minWidth: 230 }}>
              {props.type === 'modpack' ? (
                <button className="btn primary lg" onClick={() => install()} disabled={!!busy}>
                  {busy ? <Spinner size={16} /> : <Plus size={18} />} {tr("Installer le modpack")}
                </button>
              ) : (
                <>
                  <select className="select" value={target} onChange={(e) => setTarget(e.target.value)}>
                    <option value="">{tr("— Choisir une instance —")}</option>
                    {compatibleInstances.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name} ({i.gameVersion} · {LOADER_LABEL[i.loader]})
                      </option>
                    ))}
                  </select>
                  <button className="btn primary lg" disabled={!targetInst || !!busy || (versions !== null && versions.length === 0)} onClick={() => install()}>
                    {busy === 'main' ? <Spinner size={16} /> : <Download size={18} />} {tr("Installer")}
                  </button>
                  {targetInst && versions?.length === 0 && <div className="hint">{tr("Aucune version compatible avec")} {targetInst.gameVersion} · {LOADER_LABEL[targetInst.loader]}.</div>}
                  {!compatibleInstances.length && <div className="hint">{tr("Aucune instance compatible : créez-en une avec une version prise en charge.")}</div>}
                </>
              )}
              {p.links.map((l) => (
                <button key={l.url} className="btn ghost sm" onClick={() => api.app.openExternal(l.url)}>
                  <ExternalLink size={13} /> {l.label}
                </button>
              ))}
            </div>
          </div>
          <div style={{ marginBottom: 14 }}>
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: 'desc', label: tr("Description") },
                { value: 'versions', label: tr("Versions{0}", versions ? ` (${versions.length})` : '') },
                { value: 'gallery', label: tr("Galerie ({0})", p.gallery?.length || 0), disabled: !p.gallery?.length },
              ]}
            />
          </div>
          {tab === 'desc' && <RichText source={p.body} format={p.bodyFormat} />}
          {tab === 'gallery' && (
            <div className="gallery">
              {(p.gallery || []).map((g) => (
                <img key={g} src={g} alt="" loading="lazy" onClick={() => setLightbox(g)} />
              ))}
            </div>
          )}
          {tab === 'versions' && (
            <div className="col" style={{ gap: 4 }}>
              {versions === null && <Spinner />}
              {versions?.length === 0 && <div className="muted">{tr("Aucune version")}{targetInst ? tr(" compatible avec cette instance") : ''}.</div>}
              {versions?.slice(0, 100).map((v) => (
                <div key={v.id} className="content-row" style={{ border: '1px solid var(--border)' }}>
                  <div className="c-main">
                    <span className={`badge ${v.type === 'release' ? 'success' : v.type === 'beta' ? 'warning' : 'danger'}`}>{v.type === 'release' ? tr("Stable") : v.type === 'beta' ? tr("Bêta") : tr("Alpha")}</span>
                    <div style={{ minWidth: 0 }}>
                      <div className="c-name ellipsis">{v.name || v.versionNumber}</div>
                      <div className="c-sub ellipsis">
                        {v.versionNumber} · {v.loaders.map((l) => LOADER_LABEL[l] || l).join(', ')} {tr("· MC")} {v.gameVersions.slice(-4).join(', ')}
                        {v.gameVersions.length > 4 ? '…' : ''}
                      </div>
                    </div>
                  </div>
                  <span className="tiny faint">{formatDate(v.published)}</span>
                  <span className="tiny faint" style={{ width: 70, textAlign: 'right' }}>
                    {compact(v.downloads)} ↓
                  </span>
                  {(props.type === 'modpack' || targetInst) && (
                    <button className="btn sm" disabled={!!busy} onClick={() => install(v.id)}>
                      {busy === v.id ? <Spinner size={12} /> : <CheckIcon size={13} />} {tr("Installer")}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {lightbox && <Lightbox src={lightbox} onClose={() => setLightbox(null)} />}
    </Modal>
  );
}
