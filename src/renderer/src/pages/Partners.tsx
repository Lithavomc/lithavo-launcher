// Partenaires Lithavo : serveurs mis en avant (bannière, logo, liens, bouton « Rejoindre » qui prépare la bonne
// version du jeu), code partenaire (éclats offerts une seule fois par compte) et, pour un partenaire, son espace : fiche,
// changements à faire valider par l'équipe (sur Discord ou dans son logiciel) et compteurs anonymes des 30 derniers jours.
import { useEffect, useRef, useState } from 'react';
import {
  AtSign,
  Camera,
  Copy,
  ExternalLink,
  Gamepad2,
  Gift,
  Globe,
  Handshake,
  ImagePlus,
  MessagesSquare,
  Music2,
  Package,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Trash2,
  Tv,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type { InstanceView, McVersion, ProjectVersion, SearchHit } from '../../../shared/types';
import {
  PARTNER_LINK_KINDS,
  partnerLinkOk,
  type PartnerGame,
  type PartnerLink,
  type PartnerLinkKind,
  type PartnerSheet,
  type PartnerSpace,
  type PartnerView,
} from '../../../shared/role-badges';
import { api } from '../lib/api';
import { attempt, toast, useStore } from '../lib/store';
import { cx, LOADER_LABEL } from '../lib/format';
import { launchChecked } from '../components/ModCheck';
import { Empty, Modal, Spinner } from '../components/ui';
import { InstanceIcon } from '../components/visuals';

import { LOCALE, tr } from '../lib/i18n';

const num = (n: number) => n.toLocaleString(LOCALE);
const dayLabel = (iso: string, long = false) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString(LOCALE, long ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short' });

/** Logo du serveur, ou sa première lettre. */
export function PartnerLogo({ p, size = 56 }: { p: Pick<PartnerView, 'name' | 'logo'>; size?: number }) {
  return p.logo ? (
    <img className="partner-logo" src={p.logo} alt="" width={size} height={size} />
  ) : (
    <span className="partner-logo letter" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden>
      {p.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

const LINK_ICON: Record<PartnerLinkKind, typeof Globe> = { site: Globe, discord: MessagesSquare, youtube: Video, tiktok: Music2, twitch: Tv, x: AtSign, instagram: Camera };
const linkLabel = (k: PartnerLinkKind) => (k === 'site' ? tr("Site") : { discord: 'Discord', youtube: 'YouTube', tiktok: 'TikTok', twitch: 'Twitch', x: 'X', instagram: 'Instagram' }[k]);
/** « Minecraft 1.21.4 · Fabric · Royaume Pack » */
export const gameLabel = (g: PartnerGame) => [`Minecraft ${g.version}`, LOADER_LABEL[g.loader] ?? g.loader, g.pack?.title].filter(Boolean).join(' · ');

/** Liens d'un serveur (site, Discord, réseaux), ouverts dans le navigateur. */
export function PartnerLinks({ links }: { links: PartnerLink[] }) {
  return (
    <>
      {links.map((l) => {
        const Icon = LINK_ICON[l.kind];
        return (
          <button key={l.kind + l.url} className="btn sm ghost" title={l.url} onClick={() => void api.app.openExternal(l.url)}>
            <Icon size={13} /> {linkLabel(l.kind)}
          </button>
        );
      })}
    </>
  );
}

/**
 * Rejoindre un serveur partenaire. Avec une version indiquée sur sa fiche, Lithavo prépare l'instance (créée la
 * première fois, modpack compris) et la lance sur le serveur ; sinon, ou au choix, le joueur prend une de ses instances.
 */
export function PartnerJoin({ p, onClose }: { p: PartnerView; onClose: () => void }) {
  const instances = useStore((s) => s.instances);
  const setCreateOpen = useStore((s) => s.setCreateOpen);
  const [state, setState] = useState<{ ready: InstanceView | null; previous: InstanceView | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [others, setOthers] = useState(!p.game);
  useEffect(() => {
    if (p.game)
      api.partners
        .joinState(p.slug)
        .then(setState)
        .catch(() => setState({ ready: null, previous: null }));
  }, [p.slug, p.game]);
  const list = [...instances].sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));
  const ready = state?.ready ? (instances.find((i) => i.id === state.ready!.id) ?? state.ready) : null;
  const copy = () => {
    void navigator.clipboard.writeText(p.address);
    toast({ type: 'success', title: tr("Adresse copiée"), message: p.address });
  };
  const launch = (i: InstanceView) => {
    onClose();
    // visite comptée sans pseudo ni identifiant (une par jour au plus)
    void api.partners.visit(p.slug).catch(() => {});
    void launchChecked(i.id, { server: p.address });
  };
  const join = async () => {
    setBusy(true);
    const inst = await attempt(() => api.partners.prepare(p.slug), tr("Préparation impossible"));
    setBusy(false);
    if (inst) launch(inst);
  };
  return (
    <Modal title={tr("Rejoindre {0}", p.name)} onClose={onClose}>
      <div className="join-server">
        <Server size={17} aria-hidden />
        <span className="selectable ellipsis">{p.address}</span>
        <button className="btn sm ghost" onClick={copy}>
          <Copy size={13} /> {tr("Copier")}
        </button>
      </div>
      {p.game && (
        <div className="join-plan">
          <div className="col" style={{ gap: 4, minWidth: 0, flex: 1 }}>
            <b>{gameLabel(p.game)}</b>
            <span className="small muted">
              {!state
                ? tr("Recherche de l’instance…")
                : ready
                  ? tr("Instance prête : {0}.", ready.name)
                  : p.game.pack
                    ? tr("Lithavo installe ce modpack dans une nouvelle instance « {0} », puis lance le jeu sur le serveur.", p.name)
                    : tr("Lithavo crée une instance « {0} » avec cette version, puis lance le jeu sur le serveur.", p.name)}
            </span>
            {state?.previous && !ready && <span className="small muted">{tr("Le serveur a changé de version : votre instance « {0} » est gardée telle quelle.", state.previous.name)}</span>}
          </div>
          {ready?.running ? (
            <span className="small muted">{tr("Déjà lancée : utilisez « Multijoueur » dans le jeu")}</span>
          ) : (
            <button className="btn primary" disabled={busy || !state} onClick={() => void join()}>
              {busy ? <Spinner size={14} /> : <Play size={15} />} {busy ? tr("Préparation…") : tr("Rejoindre")}
            </button>
          )}
        </div>
      )}
      {p.game && (
        <button className="btn sm ghost" style={{ marginTop: 10 }} onClick={() => setOthers(!others)}>
          {others ? tr("Masquer mes instances") : tr("Utiliser une autre instance")}
        </button>
      )}
      {others && (
        <>
          <p className="small muted" style={{ margin: '12px 0' }}>
            {p.version ? tr("Version conseillée par le serveur : {0}. Choisissez l’instance à lancer.", p.version) : tr("Choisissez l’instance à lancer : si le serveur demande des mods, prenez celle qui les contient.")}
          </p>
          {!list.length && (
            <div className="callout" style={{ marginBottom: 12 }}>
              <Gamepad2 size={16} />
              <span className="small">{tr("Créez d’abord une instance pour jouer.")}</span>
            </div>
          )}
          <div className="col" style={{ gap: 8, maxHeight: 320, overflow: 'auto' }}>
            {list.map((i) => (
              <button key={i.id} className="join-inst" disabled={i.running} onClick={() => launch(i)}>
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
          {!list.length && (
            <button
              className="btn sm"
              style={{ marginTop: 14 }}
              onClick={() => {
                onClose();
                setCreateOpen(true);
              }}
            >
              {tr("Nouvelle instance")}
            </button>
          )}
        </>
      )}
    </Modal>
  );
}

function PartnerCard({ p, onJoin }: { p: PartnerView; onJoin: () => void }) {
  return (
    <article className="card partner-card">
      {p.banner ? <img className="partner-banner" src={p.banner} alt="" /> : <div className="partner-banner empty" aria-hidden />}
      <div className="partner-body">
        <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}>
          <PartnerLogo p={p} />
          <div className="col" style={{ gap: 3, minWidth: 0, flex: 1 }}>
            <h2 className="partner-name ellipsis">{p.name}</h2>
            <span className="small muted ellipsis">
              {p.address}
              {p.version ? ` · ${p.version}` : ''}
            </span>
          </div>
        </div>
        {p.description && <p className="partner-desc small">{p.description}</p>}
        {p.game && (
          <span className="partner-game small">
            <Package size={13} aria-hidden /> {gameLabel(p.game)}
          </span>
        )}
        <div className="row" style={{ gap: 6, marginTop: 'auto', flexWrap: 'wrap' }}>
          <button className="btn sm primary" onClick={onJoin}>
            <Play size={14} /> {tr("Rejoindre")}
          </button>
          <button
            className="btn sm ghost"
            onClick={() => {
              void navigator.clipboard.writeText(p.address);
              toast({ type: 'success', title: tr("Adresse copiée"), message: p.address });
            }}
          >
            <Copy size={13} /> {tr("Copier l’adresse")}
          </button>
          <PartnerLinks links={p.links} />
        </div>
      </div>
    </article>
  );
}

/** Code partenaire : un seul par compte, jamais le sien. */
function RedeemCard({ bonus }: { bonus: number }) {
  const role = useStore((s) => s.role);
  const accounts = useStore((s) => s.accounts);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const msa = accounts.some((a) => a.type === 'msa');
  if (role?.redeemed)
    return (
      <div className="callout ok small">
        <Gift size={16} /> {tr("Ce compte a déjà utilisé un code partenaire. Merci de soutenir les serveurs partenaires !")}
      </div>
    );
  const redeem = async () => {
    setBusy(true);
    const r = await attempt(() => api.partners.redeem(code), tr("Code non utilisé"));
    setBusy(false);
    if (!r) return;
    useStore.setState({ shop: r.shop });
    setCode('');
    toast({ type: 'success', title: tr("{0} éclats offerts", num(r.bonus)), message: r.partner ? tr("Merci d’avoir rejoint la communauté de {0}.", r.partner) : undefined });
  };
  return (
    <section className="card pad redeem">
      <Gift size={20} className="redeem-icon" aria-hidden />
      <div className="col" style={{ gap: 2, minWidth: 0, flex: 1 }}>
        <b>{tr("Un code partenaire ?")}</b>
        <span className="small muted">
          {msa ? tr("Entrez le code d’un serveur partenaire : {0} éclats offerts, une seule fois par compte.", num(bonus)) : tr("Connectez un compte Microsoft pour utiliser un code partenaire.")}
        </span>
      </div>
      <form
        className="row"
        style={{ gap: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          void redeem();
        }}
      >
        <input
          className="input mono"
          style={{ width: 150, textTransform: 'uppercase' }}
          maxLength={16}
          placeholder={tr("CODE")}
          aria-label={tr("Code partenaire")}
          value={code}
          disabled={!msa}
          onChange={(e) => setCode(e.target.value.replace(/[^A-Za-z0-9-]/g, ''))}
        />
        <button className="btn primary" disabled={!msa || busy || code.length < 3}>
          {busy ? <Spinner size={14} /> : tr("Utiliser")}
        </button>
      </form>
    </section>
  );
}

/** Visites par jour (venues de Lithavo et du jeu), sur 30 jours : une colonne par jour, détail au survol. */
function VisitsChart({ stats }: { stats: PartnerSpace['stats'] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(300, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 160;
  const pad = { l: 34, r: 8, t: 10, b: 24 };
  const total = (d: PartnerSpace['stats'][number]) => d.game + d.lithavo;
  const max = Math.max(4, ...stats.map(total));
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((s) => s * 4 >= max)!;
  const top = Math.ceil(max / step) * step;
  const plotW = width - pad.l - pad.r;
  const band = plotW / stats.length;
  const barW = Math.min(20, Math.max(3, band - 2));
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  const base = y(0);
  const h = hover !== null ? stats[hover] : null;
  return (
    <div ref={ref} className="chart" onMouseLeave={() => setHover(null)}>
      <svg width={width} height={H} role="img" aria-label={tr("Visites par jour sur les 30 derniers jours")}>
        {Array.from({ length: top / step + 1 }, (_, i) => i * step).map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={width - pad.r} y1={y(v)} y2={y(v)} className="chart-grid" />
            <text x={pad.l - 8} y={y(v)} className="chart-tick" textAnchor="end" dominantBaseline="middle">
              {num(v)}
            </text>
          </g>
        ))}
        {stats.map((d, i) => {
          const x = pad.l + i * band + (band - barW) / 2;
          const v = total(d);
          const top = Math.min(y(v), base - 2);
          const r = Math.min(4, base - top, barW / 2);
          return (
            <g key={d.day}>
              <rect
                x={pad.l + i * band}
                y={pad.t}
                width={band}
                height={H - pad.t - pad.b}
                fill="transparent"
                tabIndex={0}
                aria-label={tr("{0} : {1} visite(s)", dayLabel(d.day, true), num(v))}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              />
              {v > 0 && (
                <path
                  d={`M${x},${base}V${top + r}Q${x},${top} ${x + r},${top}H${x + barW - r}Q${x + barW},${top} ${x + barW},${top + r}V${base}Z`}
                  className={cx('chart-col', hover === i && 'hover')}
                  pointerEvents="none"
                />
              )}
              {(i % 7 === (stats.length - 1) % 7 || i === stats.length - 1) && (
                <text x={pad.l + i * band + band / 2} y={H - 6} className="chart-tick" textAnchor="middle">
                  {dayLabel(d.day)}
                </text>
              )}
            </g>
          );
        })}
        <line x1={pad.l} x2={width - pad.r} y1={base} y2={base} className="chart-axis" />
      </svg>
      {h && hover !== null && (
        <div
          className="chart-tip"
          style={(() => {
            const cxBar = pad.l + hover * band + band / 2;
            const right = cxBar < width / 2;
            return { left: right ? cxBar + barW / 2 + 8 : undefined, right: right ? undefined : width - cxBar + barW / 2 + 8, top: Math.min(H - pad.b - 70, Math.max(0, y(total(h)) - 10)) };
          })()}
        >
          <b>{tr("{0} visite(s)", num(total(h)))}</b>
          <span>{dayLabel(h.day, true)}</span>
          <span>{tr("Depuis Lithavo : {0} · depuis le jeu : {1}", num(h.lithavo), num(h.game))}</span>
          {h.codes > 0 && <span>{tr("Codes utilisés : {0}", num(h.codes))}</span>}
        </div>
      )}
    </div>
  );
}

/** Liens de la fiche : six au plus, chacun vérifié selon son type avant l'envoi. */
function LinksEditor({ links, onChange }: { links: PartnerLink[]; onChange: (l: PartnerLink[]) => void }) {
  const set = (i: number, patch: Partial<PartnerLink>) => onChange(links.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="col" style={{ gap: 6 }}>
      <span className="small muted">{tr("Liens (six au plus)")}</span>
      {links.map((l, i) => (
        <div key={i} className="link-row">
          <select className="input" value={l.kind} aria-label={tr("Type de lien")} onChange={(e) => set(i, { kind: e.target.value as PartnerLinkKind })}>
            {PARTNER_LINK_KINDS.map((k) => (
              <option key={k} value={k}>
                {linkLabel(k)}
              </option>
            ))}
          </select>
          <input
            className={cx('input', l.url && !partnerLinkOk(l) && 'invalid')}
            value={l.url}
            maxLength={300}
            spellCheck={false}
            placeholder={l.kind === 'discord' ? 'https://discord.gg/…' : 'https://…'}
            aria-label={tr("Adresse du lien")}
            onChange={(e) => set(i, { url: e.target.value.trim() })}
          />
          <button className="btn sm ghost icon" title={tr("Retirer ce lien")} aria-label={tr("Retirer ce lien")} onClick={() => onChange(links.filter((_, j) => j !== i))}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      {links.length < 6 && (
        <button className="btn sm ghost" style={{ justifySelf: 'start', width: 'fit-content' }} onClick={() => onChange([...links, { kind: links.some((l) => l.kind === 'discord') ? 'site' : 'discord', url: '' }])}>
          <Plus size={14} /> {tr("Ajouter un lien")}
        </button>
      )}
    </div>
  );
}

const LOADERS: PartnerGame['loader'][] = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];

/** Jeu du bouton « Rejoindre » : version de Minecraft et loader, ou un modpack Modrinth (qui les fixe). */
function GameEditor({ game, onChange }: { game: PartnerGame | null; onChange: (g: PartnerGame | null) => void }) {
  const [versions, setVersions] = useState<McVersion[]>([]);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [pick, setPick] = useState<{ hit: SearchHit; versions: ProjectVersion[] } | null>(null);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    api.versions
      .minecraft()
      .then((v) => setVersions(v.versions.filter((x) => x.type === 'release')))
      .catch(() => {});
  }, []);
  const search = async () => {
    setSearching(true);
    const r = await attempt(() => api.discover.search({ source: 'modrinth', type: 'modpack', query, sort: 'relevance', offset: 0, limit: 6 }), tr("Recherche impossible"));
    setSearching(false);
    setHits(r?.hits ?? []);
  };
  const choose = async (hit: SearchHit) => {
    const v = await attempt(() => api.discover.versions('modrinth', hit.id, { type: 'modpack' }), tr("Versions du modpack indisponibles"));
    if (v) setPick({ hit, versions: v.slice(0, 30) });
  };
  const usePack = (hit: SearchHit, v: ProjectVersion) => {
    const loader = (LOADERS.find((l) => v.loaders.includes(l)) ?? 'vanilla') as PartnerGame['loader'];
    const mc = v.gameVersions.find((g) => /^\d+\.\d+(\.\d+)?$/.test(g));
    if (!mc) return toast({ type: 'error', title: tr("Modpack non pris en charge"), message: tr("Cette version du modpack n’indique pas de version de Minecraft.") });
    onChange({ version: mc, loader, pack: { project: hit.id, version: v.id, title: hit.title.slice(0, 60) } });
    setPick(null);
    setHits(null);
  };
  if (!game)
    return (
      <div className="join-editor">
        <div className="col" style={{ gap: 2, flex: 1 }}>
          <b className="small">{tr("Bouton « Rejoindre »")}</b>
          <span className="small muted">{tr("Indiquez la version de votre serveur : Lithavo installe la bonne (et votre modpack) avant de connecter le joueur.")}</span>
        </div>
        <button className="btn sm" onClick={() => onChange({ version: versions[0]?.id ?? '1.21.4', loader: 'vanilla' })}>
          <Plus size={14} /> {tr("Indiquer la version")}
        </button>
      </div>
    );
  return (
    <div className="join-editor col" style={{ alignItems: 'stretch', gap: 10 }}>
      <div className="row" style={{ gap: 8 }}>
        <b className="small" style={{ flex: 1 }}>
          {tr("Bouton « Rejoindre »")} · <span className="muted">{gameLabel(game)}</span>
        </b>
        <button className="btn sm ghost" onClick={() => onChange(null)}>
          <X size={13} /> {tr("Retirer")}
        </button>
      </div>
      {game.pack ? (
        <div className="row small" style={{ gap: 8 }}>
          <Package size={15} aria-hidden />
          <span style={{ flex: 1 }}>{tr("Modpack {0} : il fixe la version de Minecraft et le loader.", game.pack.title)}</span>
          <button className="btn sm ghost" onClick={() => onChange({ version: game.version, loader: game.loader })}>
            {tr("Retirer le modpack")}
          </button>
        </div>
      ) : (
        <>
          <div className="partner-form">
            <label className="col" style={{ gap: 4 }}>
              <span className="small muted">{tr("Version de Minecraft")}</span>
              <select className="input" value={game.version} onChange={(e) => onChange({ ...game, version: e.target.value })}>
                {!versions.some((v) => v.id === game.version) && <option value={game.version}>{game.version}</option>}
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.id}
                  </option>
                ))}
              </select>
            </label>
            <label className="col" style={{ gap: 4 }}>
              <span className="small muted">{tr("Loader")}</span>
              <select className="input" value={game.loader} onChange={(e) => onChange({ ...game, loader: e.target.value as PartnerGame['loader'] })}>
                {LOADERS.map((l) => (
                  <option key={l} value={l}>
                    {LOADER_LABEL[l]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <form
            className="row"
            style={{ gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <input className="input" style={{ flex: 1 }} value={query} maxLength={80} placeholder={tr("Modpack Modrinth (facultatif) : rechercher…")} onChange={(e) => setQuery(e.target.value)} />
            <button className="btn sm" disabled={searching || query.trim().length < 2}>
              {searching ? <Spinner size={13} /> : <Search size={14} />} {tr("Rechercher")}
            </button>
          </form>
          {hits && !pick && (
            <div className="col" style={{ gap: 6 }}>
              {!hits.length && <span className="small muted">{tr("Aucun modpack trouvé.")}</span>}
              {hits.map((h) => (
                <button key={h.id} className="join-inst" onClick={() => void choose(h)}>
                  {h.iconUrl ? <img src={h.iconUrl} alt="" width={36} height={36} style={{ borderRadius: 8 }} /> : <Package size={22} />}
                  <span style={{ minWidth: 0 }}>
                    <b className="ellipsis">{h.title}</b>
                    <span className="small muted ellipsis">{h.description}</span>
                  </span>
                  <Plus size={16} aria-hidden />
                </button>
              ))}
            </div>
          )}
          {pick && (
            <div className="col" style={{ gap: 6 }}>
              <span className="small muted">{tr("Version de {0} utilisée par votre serveur :", pick.hit.title)}</span>
              <div className="col" style={{ gap: 6, maxHeight: 220, overflow: 'auto' }}>
                {pick.versions.map((v) => (
                  <button key={v.id} className="join-inst" onClick={() => usePack(pick.hit, v)}>
                    <Package size={20} />
                    <span style={{ minWidth: 0 }}>
                      <b className="ellipsis">{v.versionNumber}</b>
                      <span className="small muted ellipsis">
                        {v.gameVersions.slice(0, 3).join(', ')} · {v.loaders.map((l) => LOADER_LABEL[l] ?? l).join(', ')}
                      </span>
                    </span>
                    <Plus size={16} aria-hidden />
                  </button>
                ))}
              </div>
              <button className="btn sm ghost" style={{ width: 'fit-content' }} onClick={() => setPick(null)}>
                {tr("Retour")}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Image choisie par le partenaire : chemin envoyé au processus principal, aperçu local en blob:. */
function useImagePick() {
  const [file, setFile] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => () => void (file && URL.revokeObjectURL(file.url)), [file]);
  const input = (accept: string) => (
    <input
      type="file"
      accept={accept}
      hidden
      onChange={(e) => {
        const f = e.target.files?.[0];
        setFile(f ? { path: window.lithavo.pathForFile(f), url: URL.createObjectURL(f) } : null);
        e.target.value = '';
      }}
    />
  );
  return { file, input, clear: () => setFile(null) };
}

const emptySheet = (): PartnerSheet => ({ name: '', address: '', description: '', version: '', links: [], game: null });

/** Espace du partenaire : sa fiche, ses changements en attente de validation et ses compteurs. */
function PartnerSpaceCard() {
  const [space, setSpace] = useState<PartnerSpace | null>(null);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<PartnerSheet | null>(null);
  const logo = useImagePick();
  const banner = useImagePick();
  const [busy, setBusy] = useState(false);
  const load = (action?: '' | 'save' | 'cancel', sheet?: PartnerSheet) =>
    api.partners
      .sheet(action, sheet, action === 'save' ? logo.file?.path : undefined, action === 'save' ? banner.file?.path : undefined)
      .then((s) => {
        setSpace(s);
        setError('');
        return s;
      })
      .catch((e) => {
        setError(e?.message || String(e));
        return null;
      });
  useEffect(() => void load(), []);
  if (error && !space)
    return (
      <div className="callout warn small">
        <RefreshCw size={16} /> {error}
      </div>
    );
  if (!space) return <Spinner />;
  const sum = (k: 'game' | 'lithavo' | 'codes') => space.stats.reduce((a, d) => a + d[k], 0);
  const badLink = edit?.links.some((l) => !partnerLinkOk(l));
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    const r = await load('save', edit);
    setBusy(false);
    if (r) {
      setEdit(null);
      logo.clear();
      banner.clear();
      toast({ type: 'success', title: tr("Fiche envoyée"), message: tr("Elle sera publiée sur le site et dans le launcher dès sa validation par l’équipe Lithavo.") });
    }
  };
  const field = (k: 'name' | 'address' | 'version' | 'description', label: string, max: number, long = false) => (
    <label className="col" style={{ gap: 4 }}>
      <span className="small muted">{label}</span>
      {long ? (
        <textarea className="input prose" rows={5} maxLength={max} value={edit![k]} onChange={(e) => setEdit({ ...edit!, [k]: e.target.value })} />
      ) : (
        <input className="input" maxLength={max} value={edit![k]} onChange={(e) => setEdit({ ...edit!, [k]: e.target.value })} />
      )}
    </label>
  );
  const shown = space.draft ?? space.sheet;
  const name = shown.name || tr("Votre serveur");
  return (
    <section className="card col partner-space">
      {(banner.file?.url || space.banner) && <img className="partner-banner" src={banner.file?.url || space.banner} alt="" />}
      <div className="col" style={{ gap: 14, padding: 18 }}>
        <div className="row" style={{ gap: 14 }}>
          <PartnerLogo p={{ name, logo: logo.file?.url || space.logo }} size={48} />
          <div className="col" style={{ gap: 2, minWidth: 0, flex: 1 }}>
            <b className="ellipsis">{name}</b>
            <span className="small muted">
              {!space.published ? (
                space.draft ? tr("Pas encore publiée : en attente de validation.") : tr("Pas encore publiée : remplissez votre fiche et envoyez-la.")
              ) : (
                <>
                  {space.active ? tr("Fiche publiée") : tr("Fiche en pause : elle n’est pas affichée")} · {tr("Votre code :")} <b className="mono selectable">{space.code}</b>
                </>
              )}
            </span>
          </div>
          {space.published && (
            <button className="btn sm ghost" onClick={() => void api.app.openExternal(`${space.site}/partenaires/${space.slug}`)}>
              <ExternalLink size={13} /> {tr("Page du site")}
            </button>
          )}
          {!edit && (
            <button className="btn sm" onClick={() => setEdit({ ...emptySheet(), ...shown, links: [...shown.links] })}>
              <Pencil size={14} /> {space.draft ? tr("Modifier la proposition") : space.published ? tr("Proposer des changements") : tr("Remplir ma fiche")}
            </button>
          )}
        </div>
        {space.note && !space.draft && !edit && (
          <div className="callout warn small">
            <X size={16} />
            <span style={{ flex: 1 }}>{tr("Votre dernière proposition a été refusée : {0}", space.note)}</span>
          </div>
        )}
        {space.draft && !edit && (
          <div className="callout small">
            <Pencil size={16} />
            <span style={{ flex: 1 }}>{tr("Fiche envoyée, en attente de validation par l’équipe Lithavo.")}</span>
            <button className="btn sm ghost" disabled={busy} onClick={() => void load('cancel')}>
              <X size={13} /> {tr("Annuler la proposition")}
            </button>
          </div>
        )}
        {edit && (
          <div className="col" style={{ gap: 12 }}>
            <div className="partner-form">
              {field('name', tr("Nom du serveur"), 40)}
              {field('address', tr("Adresse"), 100)}
              {field('version', tr("Versions acceptées (texte affiché)"), 40)}
            </div>
            {field('description', tr("Description (1 500 caractères au plus)"), 1500, true)}
            <LinksEditor links={edit.links} onChange={(links) => setEdit({ ...edit, links })} />
            <GameEditor game={edit.game} onChange={(game) => setEdit({ ...edit, game })} />
            <div className="row small" style={{ gap: 10, flexWrap: 'wrap' }}>
              <label className="btn sm">
                <Upload size={14} /> {logo.file ? tr("Changer de logo") : tr("Nouveau logo")}
                {logo.input('image/png')}
              </label>
              <span className="muted">{tr("PNG carré, 32 à 1024 pixels, 300 Ko au plus")}</span>
            </div>
            <div className="row small" style={{ gap: 10, flexWrap: 'wrap' }}>
              <label className="btn sm">
                <ImagePlus size={14} /> {banner.file || space.banner ? tr("Changer de bannière") : tr("Ajouter une bannière")}
                {banner.input('image/png,image/jpeg,image/webp')}
              </label>
              <span className="muted">{tr("PNG, JPEG ou WebP, 2 à 5 fois plus large que haute (1500 × 500 conseillé), 1,5 Mo au plus")}</span>
            </div>
            {error && <div className="callout warn small">{error}</div>}
            <div className="row" style={{ gap: 8 }}>
              <button className="btn primary" disabled={busy || badLink} onClick={() => void save()}>
                {busy ? <Spinner size={14} /> : tr("Envoyer pour validation")}
              </button>
              <button className="btn ghost" onClick={() => (setEdit(null), logo.clear(), banner.clear(), setError(''))}>
                {tr("Annuler")}
              </button>
              {badLink && <span className="small muted">{tr("Corrigez les liens en rouge.")}</span>}
            </div>
          </div>
        )}
        {space.published && (
          <>
            <div className="stat-grid">
              <div className="card pad stat-tile">
                <div className="small faint">{tr("Visites depuis Lithavo")}</div>
                <div className="stat-value">{num(sum('lithavo'))}</div>
                <div className="tiny faint">{tr("30 derniers jours")}</div>
              </div>
              <div className="card pad stat-tile">
                <div className="small faint">{tr("Arrivées depuis le jeu")}</div>
                <div className="stat-value">{num(sum('game'))}</div>
                <div className="tiny faint">{tr("Joueurs Lithavo venus sur votre serveur")}</div>
              </div>
              <div className="card pad stat-tile">
                <div className="small faint">{tr("Codes utilisés")}</div>
                <div className="stat-value">{num(sum('codes'))}</div>
                <div className="tiny faint">{tr("{0} éclats offerts à chacun", num(space.bonus))}</div>
              </div>
            </div>
            <VisitsChart stats={space.stats} />
            <p className="tiny faint" style={{ margin: 0 }}>
              {tr("Compteurs anonymes : un nombre par jour, sans pseudo ni identifiant. Une visite est comptée au plus une fois par jour et par joueur.")}
            </p>
          </>
        )}
      </div>
    </section>
  );
}

export default function Partners() {
  const role = useStore((s) => s.role);
  const route = useStore((s) => s.route);
  const [data, setData] = useState<{ bonus: number; partners: PartnerView[] } | null>(null);
  const [error, setError] = useState('');
  const [join, setJoin] = useState<PartnerView | null>(null);
  // à chaque ouverture : liste et rôle relus tout de suite (un partenaire ajouté ou un rôle donné apparaît sans attendre)
  useEffect(() => {
    api.partners
      .list(true)
      .then(setData)
      .catch((e) => setError(e?.message || String(e)));
    api.roles
      .me(true)
      .then((role) => useStore.setState({ role }))
      .catch(() => {});
  }, []);
  // lien « Rejoindre » du site (lithavomc://rejoindre/…) : la fenêtre du serveur s'ouvre, le joueur confirme
  const asked = route.page === 'partners' ? route.join : undefined;
  useEffect(() => {
    if (!asked || !data) return;
    const p = data.partners.find((x) => x.slug === asked);
    if (p) setJoin(p);
    else toast({ type: 'error', title: tr("Serveur introuvable"), message: tr("Ce serveur ne fait pas (ou plus) partie des partenaires Lithavo.") });
    useStore.setState({ route: { page: 'partners' } });
  }, [asked, data]);
  // un administrateur peut aussi créer et tenir la fiche de son propre serveur
  const mine = role?.role === 'partner' || role?.role === 'admin';
  return (
    <div className="page-inner">
      <div className="page-head">
        <div>
          <h1 className="page-title">{tr("Partenaires")}</h1>
          <div className="page-sub">{tr("Des serveurs choisis par l’équipe Lithavo. Ils apparaissent aussi en tête de votre liste Multijoueur.")}</div>
        </div>
      </div>
      {mine && (
        <>
          <h2 className="section-title">{tr("Mon espace partenaire")}</h2>
          <PartnerSpaceCard />
        </>
      )}
      {error ? (
        <Empty icon={<Handshake size={28} />} title={tr("Partenaires indisponibles")}>
          {error}
        </Empty>
      ) : !data ? (
        <Spinner />
      ) : (
        <>
          {data.bonus > 0 && <RedeemCard bonus={data.bonus} />}
          {data.partners.length ? (
            <div className="partner-grid">
              {data.partners.map((p) => (
                <PartnerCard key={p.slug} p={p} onJoin={() => setJoin(p)} />
              ))}
            </div>
          ) : (
            <Empty icon={<Handshake size={28} />} title={tr("Aucun serveur partenaire pour l’instant")}>
              {tr("Les serveurs partenaires apparaîtront ici dès qu’ils rejoindront le programme.")}
            </Empty>
          )}
        </>
      )}
      {join && <PartnerJoin p={join} onClose={() => setJoin(null)} />}
    </div>
  );
}
