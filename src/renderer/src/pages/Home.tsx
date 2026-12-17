import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronsUpDown, Clock, Download, Flame, Gem, Handshake, Heart, LogIn, Play, Plus, Settings2, Sparkles, Square } from 'lucide-react';
import type { InstanceView, NewsItem, SearchHit, Stats } from '../../../shared/types';
import { ECONOMY, itemById } from '../../../shared/shop';
import { api } from '../lib/api';
import { attempt, navigate, toast, useAccount, useStore } from '../lib/store';
import { compact, cx, formatDate, formatPlayTime, LOADER_LABEL, loaderVersionLabel, timeAgo } from '../lib/format';
import { itemName } from '../lib/items';
import { InstanceIcon, RemoteIcon, RichText } from '../components/visuals';
import { launchOrStop, InstanceTaskBar } from '../components/layout';
import { Modal, openMenu, Progress, Spinner } from '../components/ui';
import { ProjectModal } from '../components/ProjectModal';
import { PlayerStage } from '../components/PlayerStage';
import { PlayingFriends } from '../components/PlayerHead';
import { ItemThumb } from '../components/ItemThumb';
import { openMicrosoftLogin } from '../components/Login';
import { Stone } from '../components/Stone';
import { PartnerJoin, PartnerLogo } from './Partners';
import type { PartnerView } from '../../../shared/role-badges';

import { tr } from '../lib/i18n';
/** Panorama à 360° du thème de l'écran titre, chargé en arrière-plan puis affiché en fondu. */
function useHeroBackground() {
  const settings = useStore((s) => s.settings);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!settings?.homePanorama) {
      setUrl(null);
      return;
    }
    api.menu
      .homeBackground()
      .then((u) => {
        if (!alive || !u) return;
        const img = new Image();
        img.onload = () => alive && setUrl(u);
        img.src = u;
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [settings?.homePanorama, settings?.menuTheme, settings?.accent]);
  return url;
}

function HeroBackground({ url }: { url: string | null }) {
  if (!url) return <Stone seed={21} vein={0.78} spread={0.36} cell={104} />;
  return <div key={url} className="hero-bg" style={{ backgroundImage: `url("${url}")` }} aria-hidden />;
}

/** Première visite : trois étapes, la suivante toujours sous la main. */
function Welcome({ latest, background }: { latest: string | null; background: string | null }) {
  const account = useAccount();
  const setCreateOpen = useStore((s) => s.setCreateOpen);
  const [busy, setBusy] = useState(false);
  const quick = async () => {
    if (!latest) return;
    setBusy(true);
    const inst = await attempt(() => api.instances.create({ name: tr("Minecraft {0}", latest), gameVersion: latest, loader: 'vanilla' }), tr("Création impossible"));
    setBusy(false);
    if (inst) {
      toast({ type: 'success', title: tr("Instance créée"), message: tr("Les fichiers du jeu sont téléchargés en arrière-plan.") });
      navigate({ page: 'instance', id: inst.id });
    }
  };
  return (
    <section className="hero" data-theme={background ? 'dark' : undefined}>
      <HeroBackground url={background} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="eyebrow">{account ? tr("Bienvenue, {0}", account.username) : tr("Bienvenue sur Lithavo")}</div>
        <h1>{tr("Deux étapes et vous jouez.")}</h1>
        <div className="steps">
          <div className={cx('step', account && 'done')}>
            <div className="mark">{account ? <Check size={17} /> : <LogIn size={16} />}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="t">{account ? tr("Compte connecté") : tr("Connectez votre compte Microsoft")}</div>
              <div className="small muted">{account ? account.username : tr("Celui qui possède Minecraft: Java Edition.")}</div>
            </div>
            {!account && (
              <button className="btn primary" onClick={() => void openMicrosoftLogin()}>
                {tr("Se connecter")}
              </button>
            )}
          </div>
          <div className="step">
            <div className="mark"><Plus size={17} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="t">{tr("Créez votre première instance")}</div>
              <div className="small muted">{tr("Une instance est une installation de Minecraft à part, avec ses mods et ses mondes.")}</div>
            </div>
            <button className="btn ghost" onClick={() => setCreateOpen(true)}>
              {tr("Personnaliser")}
            </button>
            <button className={cx('btn', account && 'primary')} disabled={!latest || busy} onClick={quick}>
              {busy && <Spinner size={14} />} {tr("Minecraft {0}", latest || '…')}
            </button>
          </div>
        </div>
      </div>
      <div className="hero-player">
        <PlayerStage height={330} />
      </div>
    </section>
  );
}

function TodayPanel() {
  const shop = useStore((s) => s.shop);
  if (!shop) return null;
  const left = Math.max(1, Math.ceil((ECONOMY.activeDay - shop.today.seconds) / 60));
  return (
    <section className="card home-panel">
      <h3>
        <Gem size={16} color="var(--gold)" aria-hidden /> {tr("Éclats du jour")}
        <span className="link" onClick={() => navigate({ page: 'cosmetics', tab: 'challenges' })}>{tr("Défis")}</span>
      </h3>
      <div className="day-line">
        <b>{shop.today.play.toLocaleString()}</b>
        <span>{tr("sur {0} en jouant", shop.today.cap)}</span>
      </div>
      <Progress value={shop.today.play / shop.today.cap} />
      <div className="row small muted" style={{ marginTop: 12, gap: 8, alignItems: 'flex-start' }}>
        <Flame size={15} style={{ flex: 'none', marginTop: 2 }} color={shop.today.active ? 'var(--gold)' : undefined} />
        <span style={{ textWrap: 'balance' }}>
          {shop.today.active
            ? tr("Série de {0} j : bonus de {1} obtenu.", shop.streak, shop.today.bonus)
            : tr("Encore {0} min de jeu pour le bonus de {1}.", left, shop.nextBonus)}
        </span>
      </div>
    </section>
  );
}

/** Partenaire du jour : un serveur partenaire différent chaque jour, choisi dans l'ordre de la liste. */
function PartnerPanel() {
  const [list, setList] = useState<PartnerView[]>([]);
  const [join, setJoin] = useState(false);
  useEffect(() => {
    let live = true;
    api.partners
      .list()
      .then((d) => live && setList(d.partners))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  if (!list.length) return null;
  const day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60e3) / 86400e3);
  const p = list[day % list.length];
  return (
    <section className="card home-panel">
      <h3>
        <Handshake size={15} color="#e8b84a" aria-hidden /> {tr("Partenaire du jour")}
        <span className="link" onClick={() => navigate({ page: 'partners' })}>{tr("Tous")}</span>
      </h3>
      <div className="row" style={{ gap: 12 }}>
        <PartnerLogo p={p} size={44} />
        <div className="col" style={{ gap: 2, minWidth: 0, flex: 1 }}>
          <b className="ellipsis">{p.name}</b>
          <span className="tiny muted ellipsis">{p.version ? `${p.address} · ${p.version}` : p.address}</span>
        </div>
        <button className="btn sm primary" onClick={() => setJoin(true)}>
          <Play size={13} /> {tr("Jouer")}
        </button>
      </div>
      {p.description && <p className="small muted partner-desc" style={{ margin: '10px 0 0', WebkitLineClamp: 2 }}>{p.description}</p>}
      {join && <PartnerJoin p={p} onClose={() => setJoin(false)} />}
    </section>
  );
}

function ShowcasePanel() {
  const shop = useStore((s) => s.shop);
  const [hover, setHover] = useState<string | null>(null);
  const items = (shop?.featured || []).slice(0, 4).flatMap((f) => {
    const it = itemById(f.id);
    return it ? [{ it, price: f.price }] : [];
  });
  if (!items.length) return null;
  return (
    <section className="card home-panel">
      <h3>
        {tr("Vitrine du jour")}
        <span className="link" onClick={() => navigate({ page: 'cosmetics', tab: 'shop' })}>{tr("Boutique")}</span>
      </h3>
      <div className="mini-shop">
        {items.map(({ it, price }) => (
          <button key={it.id} className={cx('mini-item', `r-${it.rarity}`)} onClick={() => navigate({ page: 'cosmetics', tab: 'shop', item: it.id })} onMouseEnter={() => setHover(it.id)} onMouseLeave={() => setHover(null)}>
            <div className="view">
              <ItemThumb item={it} width={118} height={92} play={hover === it.id} />
            </div>
            <span className="n ellipsis">{itemName(it.id)}</span>
            <span className="price" style={{ justifyContent: 'center', fontSize: 12 }}>
              <Gem size={12} aria-hidden /> {price.toLocaleString()}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export default function Home() {
  const heroBg = useHeroBackground();
  const instances = useStore((s) => s.instances);
  const account = useAccount();
  const setCreateOpen = useStore((s) => s.setCreateOpen);
  const [stats, setStats] = useState<Stats | null>(null);
  const [packs, setPacks] = useState<SearchHit[] | null>(null);
  const [news, setNews] = useState<NewsItem[] | null>(null);
  const [latest, setLatest] = useState<string | null>(null);
  const [project, setProject] = useState<SearchHit | null>(null);
  const [note, setNote] = useState<{ title: string; body: string } | null | 'loading'>(null);
  const [pick, setPick] = useState<string | null>(null);

  const recent = useMemo(() => [...instances].sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || b.created - a.created), [instances]);
  // une partie en cours passe devant, puis le choix du joueur, puis la dernière instance jouée
  const hero = instances.find((i) => i.id === pick) || recent.find((i) => i.running) || recent[0];

  useEffect(() => {
    api.app.stats().then(setStats).catch(() => {});
    api.discover
      .search({ source: 'modrinth', type: 'modpack', query: '', sort: 'follows', offset: 0, limit: 8 })
      .then((r) => setPacks(r.hits))
      .catch(() => setPacks([]));
    api.app.news().then(setNews).catch(() => setNews([]));
    api.versions.minecraft().then((m) => setLatest(m.latest.release)).catch(() => {});
  }, [instances.length]);

  const openNote = async (n: NewsItem) => {
    if (!n.url) return;
    setNote('loading');
    const r = await attempt(() => api.app.patchNote(n.url!), tr("Article indisponible"));
    setNote(r || null);
  };
  const choose = (e: React.MouseEvent) =>
    openMenu(e, [
      ...recent.slice(0, 9).map((i: InstanceView) => ({ label: `${i.name} · ${i.gameVersion}`, icon: <InstanceIcon inst={i} size={20} />, onClick: () => setPick(i.id) })),
      { separator: true },
      { label: tr("Nouvelle instance"), icon: <Plus size={15} />, onClick: () => setCreateOpen(true) },
    ]);

  const hour = new Date().getHours();
  const greet = hour < 6 ? tr("Bonne nuit") : hour < 18 ? tr("Bonjour") : tr("Bonsoir");

  return (
    <div className="page-inner">
      {hero ? (
        <section className="hero" data-theme={heroBg ? 'dark' : undefined}>
          <HeroBackground url={heroBg} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="eyebrow">{account ? tr("{0}, {1}", greet, account.username) : greet}</div>
            <h1>{hero.name}</h1>
            <div className="meta">
              <span className="badge">Minecraft {hero.gameVersion}</span>
              <span className={`badge loader loader-${hero.loader}`}>
                {LOADER_LABEL[hero.loader]} {loaderVersionLabel(hero.loader, hero.loaderVersion)}
              </span>
              <span className="small">
                <Clock size={13} style={{ verticalAlign: -2 }} /> {hero.lastPlayed ? tr("{0} de jeu, joué {1}", formatPlayTime(hero.playTime), timeAgo(hero.lastPlayed)) : tr("Jamais jouée")}
              </span>
            </div>
            <div className="hero-actions">
              {hero.running ? (
                <button className="btn xl stop" onClick={() => launchOrStop(hero)}>
                  <Square size={16} fill="currentColor" /> {tr("Arrêter")}
                </button>
              ) : (
                <div className="play-split">
                  <button className="btn xl play" onClick={() => launchOrStop(hero)}>
                    <Play size={18} fill="currentColor" /> {tr("Jouer")}
                  </button>
                  <button className="btn pick" onClick={choose} title={tr("Choisir une autre instance")} aria-label={tr("Choisir une autre instance")}>
                    <ChevronsUpDown size={18} />
                  </button>
                </div>
              )}
              <button className="btn lg" onClick={() => navigate({ page: 'instance', id: hero.id })}>
                <Settings2 size={16} /> {tr("Gérer")}
              </button>
            </div>
          </div>
          <div className="hero-player">
            <PlayerStage height={330} />
          </div>
        </section>
      ) : (
        <Welcome latest={latest} background={heroBg} />
      )}

      {hero && <div style={{ marginTop: 14 }}><InstanceTaskBar id={hero.id} /></div>}
      <PlayingFriends />

      <div className="home-grid">
        <div style={{ minWidth: 0 }}>
          {recent.length > 0 && (
            <>
              <h2 className="section-title" style={{ marginTop: 6 }}>
                {tr("Vos instances")}
                <span className="link" onClick={() => navigate({ page: 'instances' })}>{tr("Tout voir")}</span>
              </h2>
              <div className="resume">
                {recent.filter((i) => i.id !== hero?.id).slice(0, 5).map((i) => (
                  <div key={i.id} className="resume-item" role="button" tabIndex={0} onClick={() => navigate({ page: 'instance', id: i.id })} onKeyDown={(e) => e.key === 'Enter' && navigate({ page: 'instance', id: i.id })}>
                    <InstanceIcon inst={i} size={44} />
                    <div className="meta">
                      <div className="name ellipsis">{i.name}</div>
                      <div className="sub ellipsis">
                        {i.gameVersion} · {LOADER_LABEL[i.loader]}
                      </div>
                    </div>
                    <button
                      className={cx('icon-btn', i.running ? 'round-stop' : 'round-play')}
                      style={{ width: 34, height: 34 }}
                      title={i.running ? tr("Arrêter") : tr("Jouer")}
                      onClick={(e) => {
                        e.stopPropagation();
                        launchOrStop(i);
                      }}
                    >
                      {i.running ? <Square size={13} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
                    </button>
                  </div>
                ))}
                <button className="resume-item new" onClick={() => setCreateOpen(true)}>
                  <span className="plus"><Plus size={20} /></span>
                  <span className="name">{tr("Nouvelle instance")}</span>
                </button>
              </div>
            </>
          )}

        <h2 className="section-title">
          {tr("Modpacks populaires")}
          <span className="link" onClick={() => navigate({ page: 'discover', type: 'modpack' })}>{tr("Explorer")}</span>
        </h2>
        <div className="h-scroll" style={{ gridAutoColumns: 'minmax(260px, 1fr)' }}>
          {packs === null &&
            Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton" style={{ height: 150 }} />)}
          {packs?.map((p) => (
            <div key={p.id} className="card news-card" onClick={() => setProject(p)}>
              <div
                className="img"
                style={{
                  backgroundImage: p.gallery?.[0] ? `url("${p.gallery[0]}")` : undefined,
                  height: 110,
                  aspectRatio: 'auto',
                  backgroundColor: p.color ? `#${p.color.toString(16).padStart(6, '0')}33` : undefined,
                }}
              />
              <div className="body row" style={{ gap: 12, alignItems: 'flex-start' }}>
                <RemoteIcon url={p.iconUrl} size={42} />
                <div style={{ minWidth: 0 }}>
                  <div className="t ellipsis">{p.title}</div>
                  <div className="tiny faint row" style={{ gap: 10 }}>
                    <span><Download size={11} /> {compact(p.downloads)}</span>
                    <span><Heart size={11} /> {compact(p.follows || 0)}</span>
                  </div>
                </div>
              </div>
            </div>
          ))}
          {packs?.length === 0 && <div className="faint small">{tr("Modrinth est injoignable pour le moment.")}</div>}
        </div>

        <h2 className="section-title">{tr("Nouveautés de Minecraft")}</h2>
        <div className="h-scroll" style={{ gridAutoColumns: 'minmax(230px, 1fr)' }}>
          {news === null && Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton" style={{ height: 210 }} />)}
          {news?.slice(0, 8).map((n) => (
            <div key={n.title} className="card news-card" onClick={() => openNote(n)}>
              <div className="img" style={{ backgroundImage: n.image ? `url("${n.image}")` : undefined }} />
              <div className="body">
                <div className="row" style={{ gap: 6, marginBottom: 4 }}>
                  <span className={`badge ${n.type === 'release' ? 'success' : 'warning'}`}>{n.type === 'release' ? tr("Version") : tr("Snapshot")}</span>
                  <span className="tiny faint">{formatDate(n.date)}</span>
                </div>
                <div className="t">{n.title}</div>
              </div>
            </div>
          ))}
          {news?.length === 0 && <div className="faint small">{tr("Actualités indisponibles hors-ligne.")}</div>}
        </div>

        </div>

        <aside className="home-side">
          <TodayPanel />
          <ShowcasePanel />
          <PartnerPanel />
          <section className="card home-panel">
            <h3>
              {tr("Votre activité")}
              <span className="link" onClick={() => navigate({ page: 'stats' })}>{tr("Détails")}</span>
            </h3>
            <dl className="figures">
              <div>
                <dt>{tr("Temps de jeu")}</dt>
                <dd>{stats ? formatPlayTime(stats.totalPlayTime) : '—'}</dd>
              </div>
              <div>
                <dt>{tr("Parties")}</dt>
                <dd>{stats ? stats.totalLaunches.toLocaleString() : '—'}</dd>
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <dt>{tr("Instance la plus jouée")}</dt>
                <dd className="ellipsis">{stats?.mostPlayed?.name || '—'}</dd>
              </div>
            </dl>
          </section>
          {recent.some((i) => i.loader !== 'vanilla') && (
            <section className="card home-panel">
              <h3><Sparkles size={15} color="var(--accent-text)" aria-hidden /> {tr("Plus fluide")}</h3>
              <div className="small muted">{tr("Sodium, Lithium et d’autres mods de performance s’ajoutent en un clic depuis l’onglet Contenu d’une instance moddée.")}</div>
            </section>
          )}
        </aside>
      </div>

      {project && <ProjectModal source="modrinth" id={project.id} type="modpack" onClose={() => setProject(null)} />}
      {note && (
        <Modal title={note === 'loading' ? tr("Chargement…") : note.title} size="wide" onClose={() => setNote(null)}>
          {note === 'loading' ? <Spinner /> : <RichText source={note.body} format="html" />}
        </Modal>
      )}
    </div>
  );
}
