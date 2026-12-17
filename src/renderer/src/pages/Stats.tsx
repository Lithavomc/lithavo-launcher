// Page Statistiques : temps de jeu par jour, instances et mondes les plus joués, dernières parties.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, BarChart3, Flame, Globe2, Table2 } from 'lucide-react';
import type { PlayStats } from '../../../shared/types';
import { api } from '../lib/api';
import { navigate } from '../lib/store';
import { cx, formatDate, formatPlayTime, LOADER_LABEL, timeAgo } from '../lib/format';
import { Empty, Spinner } from '../components/ui';

import { LOCALE, tr } from '../lib/i18n';
/** « 1 h 05 », « 42 min », « < 1 min » */
function dur(sec: number) {
  if (!sec) return tr("0 min");
  if (sec < 60) return tr("< 1 min");
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h ? tr("{0} h {1}", h, String(m).padStart(2, '0')) : tr("{0} min", m);
}
const num = (n: number) => n.toLocaleString(LOCALE);
const dayLabel = (iso: string, long = false) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString(LOCALE, long ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short' });

/** Graduations « rondes » de l'axe vertical (en secondes), en heures ou en minutes. */
function ticks(max: number) {
  const unit = max >= 2 * 3600 ? 3600 : 60;
  const top = Math.max(1, max / unit);
  const raw = top / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * pow).find((s) => s >= raw)!;
  const n = Math.ceil(top / step);
  return { unit, values: Array.from({ length: n + 1 }, (_, i) => i * step * unit), max: n * step * unit };
}

/** Colonne à coins arrondis (4 px) côté valeur, carrée côté base. */
function columnPath(x: number, y: number, w: number, base: number) {
  const h = base - y;
  if (h <= 0) return '';
  const r = Math.min(4, h, w / 2);
  return tr("M{0},{1}V{2}Q{3},{4} {5},{6}H{7}Q{8},{9} {10},{11}V{12}Z", x, base, y + r, x, y, x + r, y, x + w - r, x + w, y, x + w, y + r, base);
}

function DailyChart({ data }: { data: PlayStats['daily'] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(320, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 190;
  const pad = { l: 44, r: 8, t: 10, b: 26 };
  const max = Math.max(...data.map((d) => d.seconds), 0);
  const t = ticks(max || 3600);
  const plotW = width - pad.l - pad.r;
  const band = plotW / data.length;
  const barW = Math.min(24, Math.max(3, band - 2));
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / t.max);
  const base = y(0);
  const fmtTick = (v: number) => (t.unit === 3600 ? tr("{0} h", v / 3600) : tr("{0} min", v / 60));
  const h = hover !== null ? data[hover] : null;
  return (
    <div ref={ref} className="chart" onMouseLeave={() => setHover(null)}>
      <svg width={width} height={H} role="img" aria-label={tr("Temps de jeu par jour sur les 30 derniers jours")}>
        {t.values.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={width - pad.r} y1={y(v)} y2={y(v)} className="chart-grid" />
            <text x={pad.l - 8} y={y(v)} className="chart-tick" textAnchor="end" dominantBaseline="middle">
              {fmtTick(v)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = pad.l + i * band + (band - barW) / 2;
          return (
            <g key={d.date}>
              {/* zone de survol : toute la largeur du jour, plus grande que la colonne */}
              <rect
                x={pad.l + i * band}
                y={pad.t}
                width={band}
                height={H - pad.t - pad.b}
                fill="transparent"
                tabIndex={0}
                aria-label={`${dayLabel(d.date, true)} : ${dur(d.seconds)}`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              />
              {d.seconds > 0 && <path d={columnPath(x, Math.min(y(d.seconds), base - 2), barW, base)} className={cx('chart-col', hover === i && 'hover')} pointerEvents="none" />}
              {(i % 7 === (data.length - 1) % 7 || i === data.length - 1) && (
                <text x={pad.l + i * band + band / 2} y={H - 8} className="chart-tick" textAnchor="middle">
                  {i === data.length - 1 ? 'auj.' : dayLabel(d.date)}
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
            // À côté de la colonne (jamais par-dessus), du côté où il y a de la place
            const cxBar = pad.l + hover * band + band / 2;
            const right = cxBar < width / 2;
            return {
              left: right ? cxBar + barW / 2 + 8 : undefined,
              right: right ? undefined : width - cxBar + barW / 2 + 8,
              top: Math.min(H - pad.b - 54, Math.max(0, y(h.seconds) - 10)),
            };
          })()}
        >
          <b>{dur(h.seconds)}</b>
          <span>{dayLabel(h.date, true)}</span>
        </div>
      )}
    </div>
  );
}

function InstanceBars({ list }: { list: PlayStats['instances'] }) {
  const top = list.slice(0, 8);
  const max = Math.max(...top.map((i) => i.playTime), 1);
  return (
    <div className="hbars">
      {top.map((i) => (
        <button key={i.id} className="hbar" onClick={() => navigate({ page: 'instance', id: i.id })} title={tr("{0} : {1} · {2} lancement(s)", i.name, formatPlayTime(i.playTime), i.launches)}>
          <span className="hbar-name ellipsis">{i.name}</span>
          <span className="hbar-track">
            <span className="hbar-fill" style={{ width: `${Math.max(1.5, (i.playTime / max) * 100)}%` }} />
          </span>
          <span className="hbar-val">{formatPlayTime(i.playTime)}</span>
        </button>
      ))}
    </div>
  );
}

function Tile({ label, value, sub, icon }: { label: string; value: string; sub?: string; icon?: React.ReactNode }) {
  return (
    <div className="card pad stat-tile">
      <div className="small faint row" style={{ gap: 6 }}>
        {icon}
        {label}
      </div>
      <div className="stat-value">{value}</div>
      {sub && <div className="tiny faint">{sub}</div>}
    </div>
  );
}

export default function Stats() {
  const [s, setS] = useState<PlayStats | null>(null);
  const [error, setError] = useState('');
  const [table, setTable] = useState(false);
  useEffect(() => {
    api.app
      .playStats()
      .then(setS)
      .catch((e) => setError((e as Error).message));
  }, []);
  const best = useMemo(() => (s ? [...s.daily].sort((a, b) => b.seconds - a.seconds)[0] : null), [s]);

  if (error) return <div className="page-inner"><div className="callout warn"><AlertTriangle size={16} /> {error}</div></div>;
  if (!s)
    return (
      <div className="page-inner row muted" style={{ padding: 40 }}>
        <Spinner /> {tr("Lecture des statistiques…")}
      </div>
    );

  return (
    <div className="page-inner">
      <div className="page-head">
        <div>
          <h1 className="page-title">{tr("Activité")}</h1>
          <div className="page-sub">
            {s.since ? tr("Parties enregistrées par Lithavo depuis le {0}.", formatDate(s.since)) : tr("Les statistiques détaillées apparaîtront après votre première partie.")} {tr("Tout reste sur ce PC.")}
          </div>
        </div>
      </div>

      <div className="stat-grid">
        <Tile label={tr("Temps de jeu total")} value={formatPlayTime(s.totalPlayTime)} sub={tr("{0} lancement(s), toutes instances", num(s.totalLaunches))} />
        <Tile label={tr("30 derniers jours")} value={dur(s.recentPlayTime)} sub={best?.seconds ? tr("Record : {0} le {1}", dur(best.seconds), dayLabel(best.date)) : tr("Aucune partie")} />
        <Tile label={tr("Parties (30 jours)")} value={num(s.recentSessions)} sub={s.recentSessions ? tr("{0} en moyenne", dur(s.averageSession)) : undefined} />
        <Tile
          label={tr("Série en cours")}
          icon={<Flame size={13} />}
          value={`${s.streak} jour${s.streak > 1 ? 's' : ''}`}
          sub={s.favoriteHour !== undefined ? tr("Vous jouez surtout vers {0} h", s.favoriteHour) : tr("Au moins 5 min par jour")}
        />
      </div>

      <div className="card pad">
        <div className="row" style={{ marginBottom: 8 }}>
          <div className="card-title">{tr("Temps de jeu par jour")}</div>
          <span className="small faint">{tr("30 derniers jours")}</span>
          <div className="spacer" />
          <button className={cx('btn sm ghost', table && 'active')} onClick={() => setTable(!table)} title={tr("Afficher les valeurs sous forme de tableau")}>
            {table ? <BarChart3 size={14} /> : <Table2 size={14} />} {table ? tr("Graphique") : tr("Tableau")}
          </button>
        </div>
        {table ? (
          <div className="stat-table-wrap">
            <table className="stat-table">
              <thead>
                <tr>
                  <th>{tr("Jour")}</th>
                  <th className="num">{tr("Temps de jeu")}</th>
                </tr>
              </thead>
              <tbody>
                {[...s.daily].reverse().map((d) => (
                  <tr key={d.date}>
                    <td>{dayLabel(d.date, true)}</td>
                    <td className="num">{dur(d.seconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <DailyChart data={s.daily} />
        )}
      </div>

      <div className="stat-2col">
        <div className="card pad">
          <div className="card-title" style={{ marginBottom: 10 }}>{tr("Instances les plus jouées")}</div>
          {s.instances.length ? <InstanceBars list={s.instances} /> : <div className="muted small">{tr("Aucune partie pour l’instant.")}</div>}
        </div>
        <div className="card pad">
          <div className="card-title" style={{ marginBottom: 10 }}>{tr("Dernières parties")}</div>
          {!s.recent.length ? (
            <div className="muted small">{tr("Les parties lancées depuis Lithavo apparaîtront ici.")}</div>
          ) : (
            <div className="col" style={{ gap: 2 }}>
              {s.recent.map((r) => (
                <div key={`${r.start}-${r.instanceId}`} className="row small stat-session">
                  <span className="ellipsis" style={{ flex: 1 }}>
                    {r.name}
                    {r.server && <span className="faint"> · {r.server}</span>}
                  </span>
                  {r.crashed && (
                    <span className="badge danger" title={tr("Le jeu s’est fermé sur une erreur")}>
                      <AlertTriangle size={11} /> {tr("plantage")}
                    </span>
                  )}
                  <span className="faint">{timeAgo(r.start)}</span>
                  <b style={{ width: 64, textAlign: 'right' }}>{dur(r.duration)}</b>
                </div>
              ))}
            </div>
          )}
          {s.longestSession && (
            <div className="tiny faint" style={{ marginTop: 10 }}>
              {tr("Plus longue partie :")} {dur(s.longestSession.seconds)} {tr("sur")} {s.longestSession.name}{tr(", le")} {formatDate(s.longestSession.date)}.
              {s.crashes ? tr(" {0} plantage(s) sur 30 jours.", s.crashes) : ''}
            </div>
          )}
        </div>
      </div>

      <div className="card pad">
        <div className="row" style={{ marginBottom: 10 }}>
          <Globe2 size={16} />
          <div className="card-title">{tr("Mondes")}</div>
          <span className="small faint">{tr("d’après les statistiques enregistrées par le jeu")}</span>
        </div>
        {!s.worlds.length ? (
          <Empty icon={<Globe2 size={24} />} title={tr("Aucun monde joué")}>
            {tr("Les mondes solo apparaissent ici dès qu’ils ont été joués (y compris avant l’installation de Lithavo).")}
          </Empty>
        ) : (
          <div className="stat-table-wrap">
            <table className="stat-table">
              <thead>
                <tr>
                  <th>{tr("Monde")}</th>
                  <th>{tr("Instance")}</th>
                  <th className="num">{tr("Temps")}</th>
                  <th className="num">{tr("Morts")}</th>
                  <th className="num">{tr("Monstres vaincus")}</th>
                  <th className="num">{tr("Blocs minés")}</th>
                  <th className="num">{tr("Distance")}</th>
                </tr>
              </thead>
              <tbody>
                {s.worlds.slice(0, 30).map((w) => (
                  <tr key={`${w.instanceId}/${w.world}`}>
                    <td className="ellipsis" title={w.lastPlayed ? tr("Joué {0}", timeAgo(w.lastPlayed)) : undefined}>
                      {w.world}
                    </td>
                    <td className="faint ellipsis">{w.instanceName}</td>
                    <td className="num">{formatPlayTime(w.playTime)}</td>
                    <td className="num">{num(w.deaths)}</td>
                    <td className="num">{num(w.mobKills)}</td>
                    <td className="num">{num(w.blocksMined)}</td>
                    <td className="num">{w.distanceKm.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} {tr("km")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="tiny faint" style={{ marginTop: 4 }}>
        {tr("Loaders utilisés :")} {[...new Set(s.instances.map((i) => LOADER_LABEL[i.loader]))].join(', ') || '—'}
      </div>
    </div>
  );
}
