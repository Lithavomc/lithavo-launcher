import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Download, Heart, KeyRound, Package, Search, X, Plus, Boxes, Paintbrush, Sun, Layers } from 'lucide-react';
import type { Loader, SearchHit, SearchParams } from '../../../shared/types';
import { api } from '../lib/api';
import { navigate, useStore } from '../lib/store';
import { compact, cx, LOADER_LABEL, timeAgo } from '../lib/format';
import { RemoteIcon } from '../components/visuals';
import { Check, Segmented, Spinner, useDebounced } from '../components/ui';
import { installModpack, installToInstance, ProjectModal } from '../components/ProjectModal';
import { InstanceIcon } from '../components/visuals';

import { LOCALE, tr } from '../lib/i18n';
type PType = SearchParams['type'];

const TYPES: { value: PType; label: string; icon: typeof Package }[] = [
  { value: 'mod', label: tr("Mods"), icon: Boxes },
  { value: 'modpack', label: tr("Modpacks"), icon: Layers },
  { value: 'resourcepack', label: tr("Packs de ressources"), icon: Paintbrush },
  { value: 'shader', label: tr("Shaders"), icon: Sun },
];

const CAT_FR: Record<string, string> = {
  adventure: tr("Aventure"),
  cursed: tr("Insolite"),
  decoration: tr("Décoration"),
  economy: tr("Économie"),
  equipment: tr("Équipement"),
  food: tr("Nourriture"),
  'game-mechanics': tr("Mécaniques de jeu"),
  library: tr("Bibliothèque"),
  magic: tr("Magie"),
  management: tr("Gestion"),
  minigame: 'Mini-jeux',
  mobs: tr("Créatures"),
  optimization: tr("Optimisation"),
  social: tr("Social"),
  storage: tr("Stockage"),
  technology: tr("Technologie"),
  transportation: tr("Transport"),
  utility: tr("Utilitaire"),
  worldgen: tr("Génération du monde"),
  challenging: tr("Difficile"),
  combat: tr("Combat"),
  'kitchen-sink': 'Fourre-tout',
  lightweight: tr("Léger"),
  multiplayer: tr("Multijoueur"),
  quests: tr("Quêtes"),
  audio: tr("Audio"),
  blocks: tr("Blocs"),
  core_shaders: tr("Core shaders"),
  entities: tr("Entités"),
  environment: tr("Environnement"),
  fonts: 'Polices',
  gui: tr("Interface"),
  items: tr("Objets"),
  locale: 'Langues',
  models: tr("Modèles"),
  modded: tr("Moddé"),
  realistic: tr("Réaliste"),
  simplistic: tr("Épuré"),
  themed: tr("Thématique"),
  tweaks: tr("Ajustements"),
  'vanilla-like': tr("Proche du vanilla"),
  atmosphere: tr("Atmosphère"),
  bloom: tr("Bloom"),
  'colored-lighting': tr("Éclairage coloré"),
  foliage: tr("Végétation"),
  'path-tracing': tr("Path tracing"),
  pbr: 'PBR',
  reflections: tr("Réflexions"),
  shadows: tr("Ombres"),
  cartoon: tr("Cartoon"),
  fantasy: tr("Fantaisie"),
  'semi-realistic': tr("Semi-réaliste"),
  potato: tr("PC modeste"),
  low: tr("Impact faible"),
  medium: tr("Impact moyen"),
  high: tr("Impact élevé"),
  screenshot: tr("Captures"),
};
const catLabel = (c: string) => CAT_FR[c] || c.charAt(0).toUpperCase() + c.slice(1).replace(/[-_]/g, ' ');
const HEADER_FR: Record<string, string> = { categories: tr("Catégories"), features: tr("Fonctionnalités"), resolutions: tr("Résolution"), 'performance impact': tr("Impact sur les performances") };

const PAGE = 20;

export default function Discover({ type: initialType, instanceId, query: initialQuery }: { type?: PType; instanceId?: string; query?: string }) {
  const instances = useStore((s) => s.instances);
  const settings = useStore((s) => s.settings);
  const target = instances.find((i) => i.id === instanceId);

  const [type, setType] = useState<PType>(initialType || (target && target.loader === 'vanilla' ? 'resourcepack' : 'mod'));
  const [source, setSource] = useState<'modrinth' | 'curseforge'>('modrinth');
  const [query, setQuery] = useState(initialQuery || '');
  const q = useDebounced(query, 320);
  const [sort, setSort] = useState<SearchParams['sort']>('relevance');
  const [gameVersion, setGameVersion] = useState<string>(target?.gameVersion || '');
  const [loader, setLoader] = useState<Loader | ''>(target && target.loader !== 'vanilla' ? target.loader : '');
  const [cats, setCats] = useState<string[]>([]);
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mcVersions, setMcVersions] = useState<string[]>([]);
  const [allCats, setAllCats] = useState<{ name: string; project_type: string; header: string }[]>([]);
  const [hasCf, setHasCf] = useState(false);
  const [open, setOpen] = useState<SearchHit | null>(null);
  const [installing, setInstalling] = useState<Record<string, 'busy' | 'done'>>({});
  const reqId = useRef(0);

  useEffect(() => {
    if (initialType) setType(initialType);
  }, [initialType]);
  useEffect(() => {
    // Changement d'instance cible depuis la navigation
    setGameVersion(target?.gameVersion || '');
    setLoader(target && target.loader !== 'vanilla' ? target.loader : '');
  }, [instanceId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    api.versions
      .minecraft()
      .then((m) => setMcVersions(m.versions.filter((v) => v.type === 'release').map((v) => v.id)))
      .catch(() => {});
    api.discover.categories().then(setAllCats).catch(() => {});
    api.discover.hasCurseforge().then(setHasCf).catch(() => {});
  }, [settings?.curseforgeApiKey]);

  useEffect(() => setCats([]), [type, source]);

  const params: SearchParams = useMemo(
    () => ({
      source,
      type,
      query: q.trim(),
      sort,
      gameVersion: gameVersion || undefined,
      loader: type === 'mod' || type === 'modpack' ? loader || undefined : undefined,
      categories: source === 'modrinth' && cats.length ? cats : undefined,
      offset: 0,
      limit: PAGE,
    }),
    [source, type, q, sort, gameVersion, loader, cats],
  );

  useEffect(() => {
    const id = ++reqId.current;
    setHits(null);
    setError(null);
    api.discover
      .search(params)
      .then((r) => {
        if (id !== reqId.current) return;
        setHits(r.hits);
        setTotal(r.total);
      })
      .catch((e) => {
        if (id !== reqId.current) return;
        setError(e.message);
        setHits([]);
      });
  }, [params]);

  const loadMore = async () => {
    if (!hits) return;
    setLoadingMore(true);
    const id = reqId.current;
    try {
      const r = await api.discover.search({ ...params, offset: hits.length });
      if (id === reqId.current) setHits((h) => [...(h || []), ...r.hits.filter((x) => !h?.some((y) => y.id === x.id))]);
    } catch (e) {
      setError((e as Error).message);
    }
    setLoadingMore(false);
  };

  const quickInstall = async (h: SearchHit) => {
    setInstalling((s) => ({ ...s, [h.id]: 'busy' }));
    let ok = false;
    if (h.type === 'modpack') {
      await installModpack(h.source, h.id, h.title);
      ok = true;
    } else if (target) {
      ok = !!(await installToInstance(target, h.source, h.id, h.type, h.title));
    }
    setInstalling((s) => {
      const n = { ...s };
      if (ok && h.type !== 'modpack') n[h.id] = 'done';
      else delete n[h.id];
      return n;
    });
  };

  const catGroups = useMemo(() => {
    const pt = type === 'shader' ? 'shader' : type;
    const g = new Map<string, string[]>();
    for (const c of allCats.filter((c) => c.project_type === pt)) {
      if (!g.has(c.header)) g.set(c.header, []);
      g.get(c.header)!.push(c.name);
    }
    return [...g.entries()].sort((a, b) => (a[0] === 'categories' ? -1 : b[0] === 'categories' ? 1 : 0));
  }, [allCats, type]);

  const targetIncompatible = target && type === 'mod' && target.loader === 'vanilla';

  return (
    <div className="page-inner">
      <div className="page-head">
        <div>
          <h1 className="page-title">{tr("Découvrir")}</h1>
          <div className="page-sub">{tr("Des milliers de mods, modpacks, packs de ressources et shaders, filtrés pour vos instances.")}</div>
        </div>
        <div className="spacer" />
        <Segmented
          value={source}
          onChange={setSource}
          options={[
            { value: 'modrinth', label: tr("Modrinth") },
            { value: 'curseforge', label: hasCf ? 'CurseForge' : <span className="row" style={{ gap: 6 }}><KeyRound size={13} /> {tr("CurseForge")}</span>, disabled: !hasCf },
          ]}
        />
      </div>

      {!hasCf && source === 'modrinth' && (
        <div className="tiny faint" style={{ margin: '-8px 0 14px', textAlign: 'right' }}>
          {tr("CurseForge nécessite une clé d’API personnelle (gratuite) :")}{' '}
          <a style={{ cursor: 'pointer' }} onClick={() => navigate({ page: 'settings', section: 'api' })}>
            {tr("la configurer")}
          </a>
        </div>
      )}

      {target && (
        <div className="target-bar">
          <InstanceIcon inst={target} size={34} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="small faint">{tr("Installation dans")}</div>
            <b className="ellipsis">
              {target.name} · {target.gameVersion} · {LOADER_LABEL[target.loader]}
            </b>
          </div>
          <button className="btn sm" onClick={() => navigate({ page: 'instance', id: target.id })}>
            {tr("Retour à l’instance")}
          </button>
          <button className="icon-btn" title={tr("Ne plus cibler cette instance")} onClick={() => navigate({ page: 'discover', type })}>
            <X size={16} />
          </button>
        </div>
      )}

      <div className="tabs" style={{ marginBottom: 18 }}>
        {TYPES.map((t) => (
          <button key={t.value} className={cx(type === t.value && 'active')} onClick={() => setType(t.value)} disabled={!!target && t.value === 'modpack'}>
            <t.icon size={15} /> {t.label}
          </button>
        ))}
      </div>

      <div className="discover">
        <aside className="filters">
          <div className="field">
            <label>{tr("Version de Minecraft")}</label>
            <select className="select" value={gameVersion} onChange={(e) => setGameVersion(e.target.value)} disabled={!!target}>
              <option value="">{tr("Toutes")}</option>
              {gameVersion && !mcVersions.includes(gameVersion) && <option value={gameVersion}>{gameVersion}</option>}
              {mcVersions.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          {(type === 'mod' || type === 'modpack') && (
            <div className="field">
              <label>{tr("Loader")}</label>
              <select className="select" value={loader} onChange={(e) => setLoader(e.target.value as Loader | '')} disabled={!!target}>
                <option value="">{tr("Tous")}</option>
                {(['fabric', 'neoforge', 'forge', 'quilt'] as Loader[]).map((l) => (
                  <option key={l} value={l}>
                    {LOADER_LABEL[l]}
                  </option>
                ))}
              </select>
            </div>
          )}
          {source === 'modrinth' &&
            catGroups.map(([header, names]) => (
              <div key={header} className="field">
                <label>{HEADER_FR[header] || header}</label>
                <div className="col" style={{ gap: 2 }}>
                  {names.sort((a, b) => catLabel(a).localeCompare(catLabel(b), LOCALE)).map((c) => (
                    <Check key={c} on={cats.includes(c)} onChange={(v) => setCats((l) => (v ? [...l, c] : l.filter((x) => x !== c)))}>
                      {catLabel(c)}
                    </Check>
                  ))}
                </div>
              </div>
            ))}
          {cats.length > 0 && (
            <button className="btn ghost sm" onClick={() => setCats([])}>
              {tr("Effacer les filtres")}
            </button>
          )}
        </aside>

        <div style={{ minWidth: 0 }}>
          <div className="toolbar">
            <div className="search" style={{ flex: 1 }}>
              <Search size={16} />
              <input
                className="input"
                autoFocus
                placeholder={tr("Rechercher des {0}…", TYPES.find((t) => t.value === type)!.label.toLowerCase())}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <select className="select" value={sort} onChange={(e) => setSort(e.target.value as SearchParams['sort'])} style={{ width: 190 }}>
              <option value="relevance">{tr("Pertinence")}</option>
              <option value="downloads">{tr("Téléchargements")}</option>
              <option value="follows">{tr("Popularité")}</option>
              <option value="newest">{tr("Nouveautés")}</option>
              <option value="updated">{tr("Mis à jour récemment")}</option>
            </select>
          </div>

          {targetIncompatible && (
            <div className="callout warn" style={{ marginBottom: 14 }}>
              {tr("Cette instance est en vanilla : les mods nécessitent Fabric, Forge, NeoForge ou Quilt. Changez de loader dans les paramètres de l’instance.")}
            </div>
          )}
          {error && (
            <div className="callout err" style={{ marginBottom: 14 }}>
              {tr("Recherche impossible :")} {error}
            </div>
          )}

          {hits === null ? (
            <div className="col">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="skeleton" style={{ height: 96 }} />
              ))}
            </div>
          ) : hits.length === 0 && !error ? (
            <div className="empty">
              <div className="ico">
                <Search size={26} />
              </div>
              <h3>{tr("Aucun résultat")}</h3>
              <div className="muted">{tr("Essayez d’autres mots-clés ou retirez des filtres.")}</div>
            </div>
          ) : (
            <>
              <div className="tiny faint" style={{ marginBottom: 8 }}>
                {compact(total)} {tr("résultat")}{total > 1 ? 's' : ''}
              </div>
              <div className="col" style={{ gap: 8 }}>
                {hits.map((h, i) => {
                  const st = installing[h.id];
                  return (
                    <div key={h.id} className="card result" style={{ animationDelay: `${Math.min(i % PAGE, 10) * 20}ms` }} onClick={() => setOpen(h)}>
                      <RemoteIcon url={h.iconUrl} size={64} fallback={<Package size={26} />} />
                      <div className="r-main">
                        <div className="r-title">
                          <b>{h.title}</b>
                          {h.author && <span className="small faint">{tr("par")} {h.author}</span>}
                        </div>
                        <div className="r-desc">{h.description}</div>
                        <div className="row wrap" style={{ gap: 5, marginTop: 8 }}>
                          {h.categories
                            .filter((c) => !['fabric', 'forge', 'neoforge', 'quilt', 'minecraft', 'iris', 'optifine', 'canvas', 'vanilla'].includes(c))
                            .slice(0, 4)
                            .map((c) => (
                              <span key={c} className="chip">
                                {catLabel(c)}
                              </span>
                            ))}
                          {h.categories
                            .filter((c) => ['fabric', 'forge', 'neoforge', 'quilt'].includes(c))
                            .map((c) => (
                              <span key={c} className={`badge loader loader-${c}`}>
                                {LOADER_LABEL[c]}
                              </span>
                            ))}
                        </div>
                      </div>
                      <div className="r-side">
                        <div className="r-stats">
                          <span>
                            <Download size={13} /> {compact(h.downloads)}
                          </span>
                          {h.follows !== undefined && (
                            <span>
                              <Heart size={13} /> {compact(h.follows)}
                            </span>
                          )}
                          {h.updated && (
                            <span>
                              <Calendar size={13} /> {timeAgo(h.updated)}
                            </span>
                          )}
                        </div>
                        {(h.type === 'modpack' || (target && !targetIncompatible)) && (
                          <button
                            className={cx('btn sm', st === 'done' ? 'success' : 'primary')}
                            disabled={!!st}
                            onClick={(e) => {
                              e.stopPropagation();
                              quickInstall(h);
                            }}
                          >
                            {st === 'busy' ? <Spinner size={13} /> : st === 'done' ? null : <Plus size={14} />}
                            {st === 'done' ? tr("Installé") : tr("Installer")}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {hits.length < total && (
                <div className="row" style={{ justifyContent: 'center', padding: 20 }}>
                  <button className="btn" onClick={loadMore} disabled={loadingMore}>
                    {loadingMore ? <Spinner size={14} /> : null} {tr("Afficher plus de résultats")}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {open && <ProjectModal source={open.source} id={open.id} type={open.type} target={target} onClose={() => setOpen(null)} />}
    </div>
  );
}
