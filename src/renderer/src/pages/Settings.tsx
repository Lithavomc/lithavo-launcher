import { useEffect, useState } from 'react';
import { badgeColors, roleName, type Role } from '../../../shared/role-badges';
import { EXPERIMENTS } from '../../../shared/experiments';
import { isBeta, versionLabel } from '../../../shared/version';
import {
  Activity, AlertTriangle, Bell, Check as CheckIcon, Coffee, Layers, FolderOpen, Gamepad2, HardDrive, Info, KeyRound, Palette, RefreshCw, ShieldCheck, Sparkles, Trash2, X,
} from 'lucide-react';
import { LogoMark } from '../components/LogoMark';
import { DEFAULT_ACCENT } from '../lib/accent';
import type { BadgeStatus, CleanupCategoryId, CleanupPlan, DiagnosticCheck, DiscordStatus, JavaInstall, MenuTheme, MsAppStatus, OverlayHotkey, Settings as S, Stats } from '../../../shared/types';
import { api } from '../lib/api';
import { attempt, toast, useAccount, useStore } from '../lib/store';
import { cx, formatBytes, timeAgo } from '../lib/format';
import { Check, confirmDialog, Progress, RangeSlider, Segmented, SettingRow, Spinner, Switch } from '../components/ui';
import { ClientIdGuide } from '../components/ClientIdGuide';

import { LOGO_PIXELS, LOGO_PIXEL_COLORS } from '../../../shared/logo';
import { LOCALE, tr } from '../lib/i18n';
const SECTIONS = [
  { id: 'appearance', label: tr("Apparence"), icon: Palette },
  { id: 'game', label: tr("Jeu & performances"), icon: Gamepad2 },
  { id: 'menu', label: tr("Menu du jeu"), icon: Sparkles },
  { id: 'session', label: tr("Partie & notifications"), icon: Bell },
  { id: 'java', label: tr("Java"), icon: Coffee },
  { id: 'storage', label: tr("Stockage & réseau"), icon: HardDrive },
  { id: 'api', label: tr("Comptes & services"), icon: KeyRound },
  { id: 'diagnostics', label: tr("Diagnostic"), icon: Activity },
  { id: 'about', label: tr("À propos"), icon: Info },
] as const;

const ACCENTS = [DEFAULT_ACCENT, '#4ea6ff', '#7c8cff', '#b184ff', '#ff6fae', '#ff6b6b', '#ff8a4c', '#f5bd4f', '#4fd18b', '#9fb0c8'];

export default function Settings({ section }: { section?: string }) {
  const [current, setCurrent] = useState<string>(section || 'appearance');
  useEffect(() => {
    if (section) setCurrent(section);
  }, [section]);
  return (
    <div className="page-inner">
      <div className="page-head">
        <div>
          <h1 className="page-title">{tr("Paramètres")}</h1>
          <div className="page-sub">{tr("Réglages globaux, appliqués à toutes les instances sauf surcharge dans une instance.")}</div>
        </div>
      </div>
      <div className="settings-layout">
        <nav className="settings-nav">
          {SECTIONS.map((s) => (
            <button key={s.id} className={cx('nav-item', current === s.id && 'active')} onClick={() => setCurrent(s.id)}>
              <s.icon size={17} /> {s.label}
            </button>
          ))}
        </nav>
        <div key={current} className="col" style={{ gap: 16, minWidth: 0, animation: 'page-in 220ms var(--ease)' }}>
          {current === 'appearance' && <Appearance />}
          {current === 'game' && <Game />}
          {current === 'menu' && <GameMenu />}
          {current === 'session' && <Session />}
          {current === 'java' && <JavaSection />}
          {current === 'storage' && <Storage />}
          {current === 'api' && <Services />}
          {current === 'diagnostics' && (
            <>
              <Diagnostics />
              <SecurityCard />
            </>
          )}
          {current === 'about' && <About />}
        </div>
      </div>
    </div>
  );
}

function useSettings(): [S, (p: Partial<S>) => void] {
  const s = useStore((st) => st.settings)!;
  const save = useStore((st) => st.saveSettings);
  return [s, save];
}

function Appearance() {
  const [s, save] = useSettings();
  return (
    <div className="card pad">
      <div className="card-title" style={{ marginBottom: 6 }}>{tr("Apparence")}</div>
      <SettingRow title={tr("Langue")} desc={tr("« Automatique » suit la langue de Windows. Le launcher se recharge pour appliquer le changement.")}>
        <Segmented
          value={s.language}
          onChange={(v) => save({ language: v })}
          options={[
            { value: 'auto', label: tr("Automatique") },
            { value: 'fr', label: 'Français' },
            { value: 'en', label: 'English' },
          ]}
        />
      </SettingRow>
      <SettingRow title={tr("Thème")} desc={tr("Le thème « Système » suit le mode clair/sombre de Windows.")}>
        <Segmented
          value={s.theme}
          onChange={(v) => save({ theme: v })}
          options={[
            { value: 'dark', label: tr("Sombre") },
            { value: 'light', label: tr("Clair") },
            { value: 'system', label: tr("Système") },
          ]}
        />
      </SettingRow>
      <SettingRow title={tr("Couleur d’accent")}>
        <div className="row" style={{ gap: 8 }}>
          {ACCENTS.map((c) => (
            <button key={c} className={cx('swatch', s.accent.toLowerCase() === c && 'active')} style={{ background: c }} title={c} onClick={() => save({ accent: c })} />
          ))}
          <label className="swatch" title={tr("Couleur personnalisée")} style={{ background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)', position: 'relative', overflow: 'hidden' }}>
            <input type="color" value={s.accent} onChange={(e) => save({ accent: e.target.value })} style={{ opacity: 0, position: 'absolute', inset: 0, cursor: 'pointer' }} />
          </label>
        </div>
      </SettingRow>
      <SettingRow title={tr("Réduire les animations")} desc={tr("Désactive les transitions et animations de l’interface.")}>
        <Switch on={s.reduceMotion} onChange={(v) => save({ reduceMotion: v })} />
      </SettingRow>
      <SettingRow title={tr("Panorama sur l’accueil")} desc={tr("Le bandeau de l’accueil reprend le thème de l’écran titre du jeu (Aurore si vous gardez le panorama d’origine) et défile lentement.")}>
        <Switch on={s.homePanorama} onChange={(v) => save({ homePanorama: v })} />
      </SettingRow>
    </div>
  );
}

const MENU_THEMES: { id: MenuTheme; label: string; desc: string }[] = [
  { id: 'aurora', label: tr("Aurore"), desc: tr("Aurores boréales sur un lac de montagne") },
  { id: 'night', label: tr("Nuit étoilée"), desc: tr("Voie lactée et clair de lune") },
  { id: 'dusk', label: tr("Crépuscule"), desc: tr("Soleil couchant et nuages roses") },
  { id: 'vanilla', label: tr("Panorama du jeu"), desc: tr("Garde le panorama de la version") },
];

/** Aperçu à 360° qui défile lentement, comme le panorama de l'écran titre. */
function ThemePreview({ theme, accent }: { theme: MenuTheme; accent: string }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    setUrl(undefined);
    api.menu
      .preview(theme)
      .then((u) => alive && setUrl(u))
      .catch(() => alive && setUrl(null));
    return () => {
      alive = false;
    };
  }, [theme, accent]);
  if (theme === 'vanilla') return <div className="menu-preview vanilla"><Layers size={22} /></div>;
  return (
    <div className="menu-preview">
      {url ? (
        <div className="menu-preview-track">
          <img src={url} alt="" draggable={false} />
          <img src={url} alt="" draggable={false} />
        </div>
      ) : url === undefined ? (
        <div className="menu-preview-wait"><Spinner size={16} /></div>
      ) : null}
    </div>
  );
}

function LogoPreview({ accent }: { accent: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api.menu
      .logoPreview()
      .then((u) => alive && setUrl(u))
      .catch(() => alive && setUrl(null));
    return () => {
      alive = false;
    };
  }, [accent]);
  return (
    <div className="logo-preview" aria-label={tr("Aperçu du logo Lithavo")}>
      {url ? <img src={url} alt="" draggable={false} /> : <Spinner size={16} />}
    </div>
  );
}

function GameMenu() {
  const [s, save] = useSettings();
  const keys: OverlayHotkey[] = ['F6', 'F7', 'F8', 'F9', 'F10'];
  return (
    <>
      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Écran titre")}</div>
        <SettingRow
          title={tr("Personnaliser l’écran titre")}
          desc={tr("Panorama, boutons et messages d’accueil Lithavo, pour toutes les versions depuis la 1.7.2 et tous les loaders. Les packs de ressources que vous activez gardent la priorité.")}
        >
          <Switch on={s.menuEnabled} onChange={(v) => save({ menuEnabled: v })} />
        </SettingRow>
        {s.menuEnabled && (
          <>
            <div className="menu-themes">
              {MENU_THEMES.map((t) => (
                <button key={t.id} className={cx('menu-theme', s.menuTheme === t.id && 'active')} onClick={() => save({ menuTheme: t.id })}>
                  <ThemePreview theme={t.id} accent={s.accent} />
                  <div className="col" style={{ gap: 1, alignItems: 'flex-start', padding: '8px 10px 10px' }}>
                    <span className="row" style={{ gap: 6, fontWeight: 650 }}>
                      {t.label} {s.menuTheme === t.id && <CheckIcon size={14} style={{ color: 'var(--accent-text)' }} />}
                    </span>
                    <span className="tiny muted" style={{ textAlign: 'left' }}>{t.desc}</span>
                  </div>
                </button>
              ))}
            </div>
            <SettingRow title={tr("Boutons Lithavo")} desc={tr("Boutons plats et translucides, à la couleur d’accent du launcher (tous les menus du jeu).")}>
              <Switch on={s.menuButtons} onChange={(v) => save({ menuButtons: v })} />
            </SettingRow>
            <SettingRow title={tr("Messages d’accueil")} desc={tr("Remplace les phrases jaunes de l’écran titre par des messages Lithavo, dans la langue du launcher.")}>
              <Switch on={s.menuSplashes} onChange={(v) => save({ menuSplashes: v })} />
            </SettingRow>
            <SettingRow title={tr("Logo Lithavo")} desc={tr("Remplace le logo « Minecraft » de l’écran titre par un logo LITHAVO en blocs, à la couleur d’accent. Désactivé, le logo du jeu reste intact.")}>
              <Switch on={s.menuLogo} onChange={(v) => save({ menuLogo: v })} />
            </SettingRow>
            {s.menuLogo && <LogoPreview accent={s.accent} />}
            <SettingRow
              title={tr("Disposition de l’écran titre")}
              desc={tr("Fabric et Quilt 1.21.1 : le mod Lithavo Companion range les boutons en colonne à gauche, sur un voile discret, et laisse le panorama dégagé. Les autres versions et loaders gardent la disposition du jeu.")}
            >
              <Segmented
                value={s.menuLayout}
                onChange={(v) => save({ menuLayout: v })}
                options={[
                  { value: 'lithavo', label: tr("Colonne Lithavo") },
                  { value: 'vanilla', label: tr("Celle du jeu") },
                ]}
              />
            </SettingRow>
            <div className="hint">
              {tr("Appliqué au prochain lancement de chaque instance, via un pack de ressources « Lithavo Menu » généré dans son dossier. Les panoramas et le logo suivent la couleur d’accent.")}
            </div>
          </>
        )}
      </div>
      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Menu Lithavo")}</div>
        <SettingRow
          title={tr("Menu Lithavo en jeu")}
          desc={tr("Ajoute un bouton « Menu Lithavo » sur l’écran titre et dans le menu pause, ainsi qu’un raccourci clavier. Le menu s’ouvre par-dessus le jeu : statistiques de la session, captures d’écran, chat, mods et notes.")}
        >
          <Switch on={s.overlayEnabled} onChange={(v) => save({ overlayEnabled: v })} />
        </SettingRow>
        {s.overlayEnabled && (
          <>
            <SettingRow title={tr("Raccourci clavier")} desc={tr("Touche à presser en jeu pour ouvrir le menu.")}>
              <Segmented value={s.overlayHotkey} onChange={(v) => save({ overlayHotkey: v })} options={keys.map((k) => ({ value: k, label: k }))} />
            </SettingRow>
            <SettingRow
              title={tr("Compteur FPS")}
              desc={tr("Affiche les images par seconde mesurées par le jeu dans un coin de sa fenêtre, sans gêner les clics. Masqué quand le jeu n’a pas le focus.")}
            >
              <Segmented
                value={s.fpsOverlay}
                onChange={(v) => save({ fpsOverlay: v })}
                options={[
                  { value: 'off', label: tr("Non") },
                  { value: 'top-left', label: '↖' },
                  { value: 'top-right', label: '↗' },
                  { value: 'bottom-left', label: '↙' },
                  { value: 'bottom-right', label: '↘' },
                ]}
              />
            </SettingRow>
          </>
        )}
        <div className="hint">
          {tr("Fonctionne grâce à un petit agent Java chargé avec le jeu : il ne modifie aucun fichier du jeu et n’envoie rien sur Internet. En plein écran exclusif, Windows réduit le jeu pendant que le menu est ouvert : préférez le mode fenêtré. Chaque instance peut désactiver ces options dans ses paramètres.")}
        </div>
      </div>
    </>
  );
}

function Session() {
  const [s, save] = useSettings();
  return (
    <>
      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Sauvegardes automatiques")}</div>
        <SettingRow
          title={tr("Sauvegarder les mondes automatiquement")}
          desc={tr("Après chaque partie (mondes modifiés uniquement), avant le premier lancement d'une instance importée et avant chaque mise à jour de modpack. Réglable aussi par instance.")}
        >
          <Switch on={s.autoBackup} onChange={(v) => save({ autoBackup: v })} />
        </SettingRow>
        <SettingRow title={tr("Copies conservées par monde")} desc={tr("Les plus anciennes sauvegardes automatiques sont supprimées. Les sauvegardes manuelles ne sont jamais touchées.")}>
          <Segmented
            value={String(s.autoBackupKeep)}
            onChange={(v) => save({ autoBackupKeep: Number(v) })}
            options={['3', '5', '10', '20'].map((v) => ({ value: v, label: v }))}
          />
        </SettingRow>
      </div>
      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Notifications Windows")}</div>
        <SettingRow
          title={tr("Notifications")}
          desc={tr("Quand le launcher n'est pas au premier plan : fin d'une installation longue, échec d'une tâche, plantage du jeu.")}
        >
          <div className="row" style={{ gap: 8 }}>
            <button className="btn sm ghost" disabled={!s.notifications} onClick={() => attempt(() => api.app.testNotification())}>
              {tr("Tester")}
            </button>
            <Switch on={s.notifications} onChange={(v) => save({ notifications: v })} />
          </div>
        </SettingRow>
        <SettingRow
          title={tr("Rappel de pause")}
          desc={tr("Une notification discrète après chaque période de jeu continue (nécessite les notifications).")}
        >
          <Segmented
            value={String(s.breakReminder)}
            onChange={(v) => save({ breakReminder: Number(v) })}
            options={[
              { value: '0', label: tr("Désactivé") },
              { value: '60', label: tr("1 h") },
              { value: '90', label: tr("1 h 30") },
              { value: '120', label: tr("2 h") },
            ]}
          />
        </SettingRow>
      </div>
      <BadgeCard s={s} save={save} />
      <DiscordCard />
    </>
  );
}

const DISCORD_ID = /^\d{17,21}$/;

/** Badge Lithavo devant les pseudos : réglage, aperçu et état de l'API. */
function BadgeCard({ s, save }: { s: S; save: (p: Partial<S>) => void }) {
  const account = useAccount();
  const role = useStore((st) => st.role);
  const [st, setSt] = useState<BadgeStatus | null>(null);
  useEffect(() => {
    api.badge.status().then(setSt, () => setSt(null));
  }, []);
  return (
    <div className="card pad">
      <div className="card-title" style={{ marginBottom: 6 }}>{tr("Entre joueurs Lithavo")}</div>
      <p className="small muted" style={{ margin: '0 0 12px' }}>
        {tr("Ce que les joueurs Lithavo voient les uns des autres en jeu, avec un compte Microsoft, quels que soient leur version de Minecraft et leur loader. Les joueurs sans Lithavo ne voient que votre skin et votre cape officielle. Rien n’est gardé une fois la partie finie.")}
      </p>
      <SettingRow
        title={tr("Badge Lithavo")}
        desc={tr("Le logo devant le pseudo, dans la liste des joueurs (touche Tab) et au-dessus de la tête. Désactivé, rien n’est envoyé et rien n’est partagé.")}
      >
        <Switch on={s.badge} onChange={(badge) => save({ badge })} title={tr("Badge Lithavo")} />
      </SettingRow>
      <SettingRow
        title={tr("Montrer ma tenue et mes émotes")}
        desc={tr("Les joueurs Lithavo qui vous croisent les voient : une émote avec une à trois secondes de retard, un changement de tenue en une minute environ. Désactivé, vous êtes seul à les voir.")}
      >
        <Switch on={s.badge && s.shareLook} disabled={!s.badge} onChange={(shareLook) => save({ shareLook })} title={tr("Montrer ma tenue et mes émotes")} />
      </SettingRow>
      <SettingRow
        title={tr("Voir la tenue et les émotes des autres")}
        desc={tr("Pour les joueurs Lithavo à moins de 64 blocs. Désactivé, vous voyez seulement leur badge.")}
      >
        <Switch on={s.badge && s.showOthers} disabled={!s.badge} onChange={(showOthers) => save({ showOthers })} title={tr("Voir la tenue et les émotes des autres")} />
      </SettingRow>
      <SettingRow title={tr("Cosmétiques dans les instances sans loader")} desc={tr("Quand vous portez une tenue ou des émotes, le jeu sans loader est lancé avec Fabric Loader (Forge de la 1.7.10 à la 1.12.2), pour cette partie seulement. Vos fichiers ne changent pas. Désactivé, le jeu est lancé tel quel, sans cosmétiques.")}>
        <Switch on={s.companionVanilla} onChange={(companionVanilla) => save({ companionVanilla })} title={tr("Cosmétiques dans les instances sans loader")} />
      </SettingRow>
      <SettingRow
        title={tr("Serveurs partenaires dans la liste Multijoueur")}
        desc={tr("Au lancement, les serveurs partenaires de Lithavo sont ajoutés en tête de la liste, une seule fois : un serveur que vous supprimez dans le jeu ne revient pas. Désactivé, ceux que Lithavo a ajoutés sont retirés au lancement suivant.")}
      >
        <Switch on={s.partnerServers} onChange={(partnerServers) => save({ partnerServers })} title={tr("Serveurs partenaires dans la liste Multijoueur")} />
      </SettingRow>
      <div className="badge-demo" aria-hidden>
        {s.badge && <PixelLogo size={18} role={role?.role || 'member'} />}
        <span>{account?.username || 'Lina'}</span>
      </div>
      {s.badge && st && (
        <div className="small muted" style={{ marginTop: 10 }}>
          {!st.configured
            ? tr("Le serveur Lithavo n’est pas encore en service dans cette version : vous voyez votre propre badge, pas encore celui des autres.")
            : st.online !== undefined
              ? tr("Serveur Lithavo en service · {0} joueur(s) en jeu", st.online)
              : tr("Serveur Lithavo injoignable pour le moment ({0}) : les badges des autres joueurs reviendront tout seuls.", st.error)}
          {st.online !== undefined && !st.looks && <div style={{ marginTop: 4 }}>{tr("Ce serveur ne transmet pas encore les tenues ni les émotes : seul le badge est partagé pour le moment.")}</div>}
        </div>
      )}
    </div>
  );
}

/** Badge tel qu'il apparaît en jeu : logo ordinaire, ou aux couleurs du rôle Lithavo du compte. */
function PixelLogo({ size, role = 'member' }: { size: number; role?: Role | 'member' }) {
  const colors = badgeColors(role);
  return (
    <svg width={size} height={size} viewBox="0 0 9 9" shapeRendering="crispEdges">
      {LOGO_PIXELS.flatMap((row, y) => [...row].map((c, x) => (colors[c] ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={colors[c]} /> : null)))}
    </svg>
  );
}

function DiscordCard() {
  const [s, save] = useSettings();
  const [st, setSt] = useState<DiscordStatus | null>(null);
  const [id, setId] = useState(s.discordClientId);
  const [advanced, setAdvanced] = useState(!!s.discordClientId);
  const [test, setTest] = useState<{ busy?: boolean; ok?: string; err?: string }>({});
  useEffect(() => setId(s.discordClientId), [s.discordClientId]);
  useEffect(() => {
    api.discord.status().then(setSt, () => setSt(null));
  }, [s.discordClientId]);
  const typed = id.trim();
  const typedValid = DISCORD_ID.test(typed);
  // un identifiant utilisable : celui intégré à la version, ou celui saisi
  const ready = !!st?.available;
  const showField = advanced || (st !== null && !st.builtIn);
  const commit = () => {
    if (typed !== s.discordClientId && (typed === '' || typedValid)) save({ discordClientId: typed });
  };
  const runTest = async () => {
    commit();
    setTest({ busy: true });
    try {
      const r = await api.discord.test(showField && typedValid ? typed : '');
      setTest({ ok: tr("Discord est bien détecté ({0}) : le statut s’affichera pendant vos parties.", r.user) });
    } catch (e: any) {
      setTest({ err: String(e?.message || e) });
    }
  };
  return (
    <div className="card pad">
      <div className="card-title" style={{ marginBottom: 6 }}>{tr("Discord")}</div>
      <SettingRow
        title={tr("Statut « Joue à » sur Discord")}
        desc={tr("Pendant une partie, votre profil Discord affiche « Joue à Lithavo Launcher » avec l’instance, la version et la durée de jeu. Fonctionne avec l’application Discord ouverte sur ce PC.")}
      >
        <Switch
          on={s.discordRpc && ready}
          onChange={(v) => save({ discordRpc: v })}
          disabled={!ready}
          title={!ready && st ? tr("Aucune application Discord n’est intégrée à cette version : renseignez un identifiant ci-dessous") : undefined}
        />
      </SettingRow>
      <SettingRow title={tr("Afficher l’instance et la version")} desc={tr("Sinon, le statut indique simplement « Minecraft ».")}>
        <Switch on={s.discordDetails} onChange={(v) => save({ discordDetails: v })} />
      </SettingRow>
      <SettingRow title={tr("Vérifier la connexion à Discord")} desc={tr("Vérifie que l’application Discord est ouverte et accepte le statut, sans rien afficher sur votre profil.")}>
        <button className="btn" disabled={test.busy || !(ready || typedValid)} onClick={runTest}>
          {test.busy ? <Spinner size={14} /> : null} {tr("Tester")}
        </button>
      </SettingRow>
      {test.ok && <div className="callout ok" style={{ marginTop: 8 }}>{test.ok}</div>}
      {test.err && <div className="callout err" style={{ marginTop: 8 }}>{test.err}</div>}
      {!showField ? (
        st?.builtIn && (
          <button className="btn ghost sm" style={{ marginTop: 10 }} onClick={() => setAdvanced(true)}>
            {tr("Utiliser une autre application Discord (avancé)")}
          </button>
        )
      ) : (
        <div className="field" style={{ marginTop: 10 }}>
          <label>{st?.builtIn ? tr("Autre application Discord : Application ID (avancé)") : tr("Identifiant d’application Discord (Application ID)")}</label>
          <div className="row" style={{ gap: 8 }}>
            <input
              className="input mono"
              style={{ flex: 1 }}
              placeholder={st?.builtIn ? tr("vide = application intégrée à Lithavo") : tr("ex. 123456789012345678")}
              value={id}
              onChange={(e) => setId(e.target.value.replace(/[^\d]/g, ''))}
              onBlur={commit}
            />
            {st?.builtIn && (
              <button
                className="btn ghost"
                onClick={() => {
                  setId('');
                  setAdvanced(false);
                  if (s.discordClientId) save({ discordClientId: '' });
                }}
              >
                {tr("Revenir à l’application intégrée")}
              </button>
            )}
          </div>
          {typed && !typedValid && <div className="callout warn" style={{ marginTop: 8 }}>{tr("L’identifiant d’application (Application ID) est un nombre de 17 à 21 chiffres.")}</div>}
          <div className="hint">
            {st?.builtIn ? tr("Pour afficher le statut sous le nom d’une autre application Discord que celle de Lithavo. Pour la créer : sur") : tr("Aucune application Discord n’est intégrée à cette version. Pour en créer une : sur")}{' '}
            <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer">
              {tr("discord.com/developers/applications")}
            </a>
            {tr(", cliquez sur « New Application » (le nom choisi s’affiche après « Joue à »), puis copiez l’« Application ID » de la page General Information. Facultatif : dans Rich Presence → Art Assets, ajoutez une image avec la clé")} <span className="mono">{tr("lithavo")}</span> {tr("pour qu’elle apparaisse sur le statut.")}
          </div>
        </div>
      )}
    </div>
  );
}

function Game() {
  const [s, save] = useSettings();
  const sys = useStore((st) => st.sys);
  const rec = sys?.recommendedMemory;
  const auto = s.memoryMax === 0;
  const mem = auto ? rec?.modded || 4096 : s.memoryMax;
  return (
    <>
      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Mémoire")}</div>
        <SettingRow
          title={tr("Allocation automatique")}
          desc={
            rec
              ? tr("Selon la version et le nombre de mods : {0} Mo (vanilla), {1} Mo (moddé), {2} Mo (gros modpack). Votre PC : {3} Mo de RAM.", rec.vanilla, rec.modded, rec.heavy, sys!.totalMemMB)
              : undefined
          }
        >
          <Switch on={auto} onChange={(v) => save({ memoryMax: v ? 0 : mem })} />
        </SettingRow>
        {!auto && (
          <div style={{ paddingBottom: 12 }}>
            <div className="row" style={{ marginBottom: 6 }}>
              <span className="small">{tr("Mémoire maximale par défaut")}</span>
              <div className="spacer" />
              <b>{(mem / 1024).toFixed(1).replace('.', ',')} {tr("Go")}</b>
            </div>
            <RangeSlider value={mem} min={1024} max={Math.max(rec?.max || 8192, mem)} step={256} onChange={(v) => save({ memoryMax: v })} />
            <div className="hint">{tr("Allouer trop de mémoire n’améliore pas les performances et peut provoquer des pauses plus longues du ramasse-miettes.")}</div>
          </div>
        )}
        <SettingRow title={tr("Mémoire minimale (-Xms)")} desc={tr("Mémoire réservée au démarrage.")}>
          <select className="select" value={s.memoryMin} onChange={(e) => save({ memoryMin: Number(e.target.value) })} style={{ width: 140 }}>
            {[256, 512, 1024, 2048].map((v) => (
              <option key={v} value={v}>
                {v} {tr("Mo")}
              </option>
            ))}
          </select>
        </SettingRow>
      </div>

      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Profil d’optimisation JVM")}</div>
        <div className="col" style={{ gap: 8, padding: '8px 0 4px' }}>
          {(
            [
              ['balanced', tr("Équilibré (recommandé)"), tr("G1GC avec les réglages du launcher officiel, plus le traitement parallèle des références. Bon compromis pour la plupart des PC.")],
              ['performance', tr("Performance"), tr("ZGC générationnel avec Java 21+ et au moins 4 Go alloués (pauses très courtes, utile pour les gros modpacks). Sinon, G1 réglé pour des pauses courtes.")],
              ['lowmem', tr("Faible mémoire"), tr("Pour les PC avec 4 Go de RAM ou moins : limite l’empreinte mémoire de Java.")],
              ['none', tr("Aucun"), tr("Laisse Java choisir ses réglages par défaut.")],
            ] as const
          ).map(([v, t, d]) => (
            <div key={v} className={cx('loader-card', s.jvmProfile === v && 'active')} style={{ textAlign: 'left', flexDirection: 'row', gap: 12, alignItems: 'flex-start', padding: '12px 14px', fontWeight: 400, fontSize: 13.5, ['--lc' as any]: 'var(--accent)' }} onClick={() => save({ jvmProfile: v })}>
              <span className={cx('check', s.jvmProfile === v && 'on')} style={{ marginTop: 2 }}>
                <span className="box">{s.jvmProfile === v && <CheckIcon size={12} strokeWidth={3} />}</span>
              </span>
              <div>
                <b>{t}</b>
                <div className="small muted">{d}</div>
              </div>
            </div>
          ))}
        </div>
        <div className="hint" style={{ marginTop: 6 }}>
          {tr("Ces réglages réduisent surtout les micro-saccades liées au ramasse-miettes. Pour des gains de FPS mesurables, utilisez les mods d’optimisation (Contenu › Sélections).")}
        </div>
        <div className="field" style={{ marginTop: 14 }}>
          <label>{tr("Arguments JVM supplémentaires (toutes les instances)")}</label>
          <input className="input mono" defaultValue={s.jvmArgs} placeholder={tr("ex. -XX:+AlwaysPreTouch")} onBlur={(e) => e.target.value !== s.jvmArgs && save({ jvmArgs: e.target.value.trim() })} />
        </div>
      </div>

      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Fenêtre du jeu & launcher")}</div>
        <SettingRow title={tr("Résolution par défaut")}>
          <div className="row">
            <input className="input" type="number" style={{ width: 90 }} defaultValue={s.resolution.width} onBlur={(e) => save({ resolution: { ...s.resolution, width: Math.max(320, Number(e.target.value) || 854) } })} />
            {tr("×")}
            <input className="input" type="number" style={{ width: 90 }} defaultValue={s.resolution.height} onBlur={(e) => save({ resolution: { ...s.resolution, height: Math.max(240, Number(e.target.value) || 480) } })} />
          </div>
        </SettingRow>
        <SettingRow title={tr("Plein écran")}>
          <Switch on={s.resolution.fullscreen} onChange={(v) => save({ resolution: { ...s.resolution, fullscreen: v } })} />
        </SettingRow>
        <SettingRow title={tr("Au lancement du jeu")} desc={tr("Le launcher réapparaît automatiquement si le jeu plante.")}>
          <select className="select" value={s.launcherBehavior} onChange={(e) => save({ launcherBehavior: e.target.value as S['launcherBehavior'] })} style={{ width: 220 }}>
            <option value="minimize">{tr("Réduire le launcher")}</option>
            <option value="hide">{tr("Masquer le launcher")}</option>
            <option value="keep">{tr("Garder le launcher ouvert")}</option>
          </select>
        </SettingRow>
        <SettingRow title={tr("Afficher les snapshots")} desc={tr("Propose les versions de développement lors de la création d’instances.")}>
          <Switch on={s.showSnapshots} onChange={(v) => save({ showSnapshots: v })} />
        </SettingRow>
      </div>
    </>
  );
}

function JavaSection() {
  const [s, save] = useSettings();
  const [list, setList] = useState<JavaInstall[] | null>(null);
  const [runtimes, setRuntimes] = useState<{ component: string; major: number; version: string | null; size: number; path: string }[] | null>(null);
  const load = () => {
    setList(null);
    api.java.detect().then(setList).catch(() => setList([]));
    api.java.runtimes().then(setRuntimes).catch(() => setRuntimes([]));
  };
  useEffect(load, []);
  const browse = async () => {
    const f = await api.app.pickFiles({ title: tr("Choisir javaw.exe ou java.exe"), filters: [{ name: tr("Java"), extensions: ['exe'] }] });
    if (!f[0]) return;
    const j = await api.java.probe(f[0]);
    if (!j) return toast({ type: 'error', title: tr("Java invalide"), message: tr("Ce fichier ne semble pas être un exécutable Java fonctionnel.") });
    save({ javaPath: f[0] });
    toast({ type: 'success', title: tr("Java {0} sélectionné", j.major), message: j.version });
  };
  return (
    <>
      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Java par défaut")}</div>
        <SettingRow
          title={tr("Mode automatique")}
          desc={tr("Recommandé : Lithavo télécharge le Java officiel de Mojang adapté à chaque version (Java 8 pour 1.16 et moins, 17, 21 ou 25 pour les versions récentes).")}
        >
          <Switch on={!s.javaPath} onChange={(v) => (v ? save({ javaPath: '' }) : browse())} />
        </SettingRow>
        {s.javaPath && (
          <SettingRow title={tr("Java imposé")} desc={<span className="mono">{s.javaPath}</span>}>
            <button className="btn sm" onClick={browse}>
              {tr("Changer…")}
            </button>
          </SettingRow>
        )}
      </div>
      <div className="card pad">
        <div className="row" style={{ marginBottom: 8 }}>
          <div className="card-title">{tr("Installations détectées")}</div>
          <div className="spacer" />
          <button className="btn sm ghost" onClick={load}>
            <RefreshCw size={13} /> {tr("Rechercher")}
          </button>
          <button className="btn sm" onClick={browse}>
            {tr("Parcourir…")}
          </button>
        </div>
        {list === null ? (
          <Spinner />
        ) : list.length === 0 ? (
          <div className="faint small">{tr("Aucune installation trouvée : le mode automatique s’en chargera.")}</div>
        ) : (
          list.map((j) => (
            <div key={j.path} className="content-row">
              <div className="c-main">
                <span className="badge accent" style={{ minWidth: 64, justifyContent: 'center' }}>{tr("Java")} {j.major}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="c-name small">
                    {j.version} {j.vendor ? `· ${j.vendor}` : ''} {j.arch ? `· ${j.arch}` : ''}
                  </div>
                  <div className="c-sub mono tiny ellipsis">{j.path}</div>
                </div>
              </div>
              <span className="tiny faint">{j.source}</span>
              {s.javaPath === j.path ? (
                <span className="badge success">{tr("Par défaut")}</span>
              ) : (
                <button className="btn sm ghost" onClick={() => save({ javaPath: j.path })}>
                  {tr("Utiliser")}
                </button>
              )}
            </div>
          ))
        )}
      </div>
      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 8 }}>{tr("Runtimes téléchargés par Lithavo")}</div>
        {runtimes === null ? (
          <Spinner />
        ) : runtimes.length === 0 ? (
          <div className="faint small">{tr("Aucun runtime pour l’instant : ils sont téléchargés au premier lancement d’une version.")}</div>
        ) : (
          runtimes.map((r) => (
            <div key={r.component} className="content-row">
              <div className="c-main">
                <span className="badge" style={{ minWidth: 64, justifyContent: 'center' }}>{tr("Java")} {r.major}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="c-name small">
                    {r.component} {r.version ? `· ${r.version}` : ''}
                  </div>
                  <div className="c-sub">{formatBytes(r.size)}</div>
                </div>
              </div>
              <button className="icon-btn" title={tr("Ouvrir le dossier")} onClick={() => api.app.openPath(r.path)}>
                <FolderOpen size={15} />
              </button>
              <button
                className="icon-btn danger"
                title={tr("Supprimer (sera retéléchargé si nécessaire)")}
                onClick={async () => {
                  await attempt(() => api.java.removeRuntime(r.component), tr("Suppression impossible"));
                  load();
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))
        )}
      </div>
    </>
  );
}

function Storage() {
  const [s, save] = useSettings();
  const [stats, setStats] = useState<Stats | null>(null);
  const [paths, setPaths] = useState<{ root: string } | null>(null);
  const [clearing, setClearing] = useState(false);
  const load = () => {
    setStats(null);
    api.app.stats(true).then(setStats).catch(() => {});
  };
  useEffect(() => {
    load();
    api.app.paths().then(setPaths);
  }, []);
  const st = stats?.storage;
  const parts = st
    ? [
        { k: tr("Instances"), v: st.instances, c: 'var(--accent)' },
        { k: tr("Bibliothèques"), v: st.libraries, c: '#4ea6ff' },
        { k: tr("Ressources"), v: st.assets, c: '#34c98a' },
        { k: tr("Java"), v: st.runtimes, c: '#f3b13f' },
        { k: tr("Cache"), v: st.cache, c: '#ff7a45' },
      ]
    : [];
  return (
    <>
      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Téléchargements")}</div>
        <SettingRow title={tr("Téléchargements simultanés : {0}", s.concurrentDownloads)} desc={tr("Plus de connexions accélèrent l’installation sur une bonne connexion. Réduisez si votre réseau sature.")}>
          <div style={{ width: 240 }}>
            <RangeSlider value={s.concurrentDownloads} min={2} max={32} step={1} onChange={(v) => save({ concurrentDownloads: v })} />
          </div>
        </SettingRow>
        <div className="hint">{tr("Les téléchargements interrompus reprennent là où ils se sont arrêtés, et chaque fichier est vérifié (SHA-1) avant utilisation.")}</div>
      </div>
      <div className="card pad">
        <div className="row" style={{ marginBottom: 12 }}>
          <div className="card-title">{tr("Espace disque")}</div>
          <div className="spacer" />
          {st && <b>{formatBytes(st.total)}</b>}
        </div>
        {!st ? (
          <div className="row muted small">
            <Spinner size={14} /> {tr("Calcul en cours…")}
          </div>
        ) : (
          <>
            <div className="storage-bar">
              {parts.map((p) => (
                <div key={p.k} style={{ width: `${(p.v / Math.max(1, st.total)) * 100}%`, background: p.c }} title={`${p.k} : ${formatBytes(p.v)}`} />
              ))}
            </div>
            <div className="legend">
              {parts.map((p) => (
                <span key={p.k}>
                  <i style={{ background: p.c }} />
                  {p.k} {formatBytes(p.v)}
                </span>
              ))}
            </div>
          </>
        )}
        <SettingRow title={tr("Vider le cache")} desc={tr("Supprime les réponses d’API, icônes et installateurs mis en cache. Vos instances et mondes ne sont pas touchés.")}>
          <button
            className="btn"
            disabled={clearing}
            onClick={async () => {
              setClearing(true);
              await attempt(() => api.app.clearCache(), tr("Nettoyage impossible"));
              setClearing(false);
              toast({ type: 'success', title: tr("Cache vidé") });
              load();
            }}
          >
            {clearing ? <Spinner size={14} /> : <Trash2 size={15} />} {tr("Vider")}
          </button>
        </SettingRow>
        <SettingRow title={tr("Dossier de données")} desc={<span className="mono">{paths?.root}</span>}>
          <button className="btn" onClick={() => paths && api.app.openPath(paths.root)}>
            <FolderOpen size={15} /> {tr("Ouvrir")}
          </button>
        </SettingRow>
      </div>
      <CleanupCard onDone={load} />
    </>
  );
}

/** Nettoyage intelligent : analyse, choix des catégories, confirmation, suppression. */
function CleanupCard({ onDone }: { onDone: () => void }) {
  const [plan, setPlan] = useState<CleanupPlan | null>(null);
  const [scanning, setScanning] = useState(false);
  const [running, setRunning] = useState(false);
  const [sel, setSel] = useState<Set<CleanupCategoryId>>(new Set());
  const scan = async () => {
    setScanning(true);
    const p = await attempt(() => api.app.cleanupPlan(), tr("Analyse impossible"));
    setScanning(false);
    if (!p) return;
    setPlan(p);
    setSel(new Set(p.categories.filter((c) => c.defaultOn && c.size > 0).map((c) => c.id)));
  };
  const chosen = plan?.categories.filter((c) => sel.has(c.id) && c.count > 0) || [];
  const total = chosen.reduce((a, c) => a + c.size, 0);
  const run = async () => {
    if (!chosen.length) return;
    const ok = await confirmDialog({
      title: tr("Libérer {0} ?", formatBytes(total)),
      message: (
        <>
          {tr("Suppression définitive de :")} {chosen.map((c) => c.label.toLowerCase()).join(', ')}.
          <br />
          {tr("Vos mondes, mods, captures et réglages ne sont pas touchés. Ce qui est retiré des versions, ressources et runtimes sera retéléchargé automatiquement si une instance en a besoin.")}
        </>
      ),
      confirm: tr("Nettoyer"),
      danger: true,
    });
    if (!ok) return;
    setRunning(true);
    const r = await attempt(() => api.app.cleanupRun(chosen.map((c) => c.id)), tr("Nettoyage impossible"));
    setRunning(false);
    if (r) {
      toast({ type: r.errors.length ? 'warning' : 'success', title: tr("{0} libérés", formatBytes(r.freed)), message: r.errors.length ? tr("Certains fichiers n’ont pas pu être supprimés :\n{0}", r.errors.join('\n')) : tr("{0} élément(s) supprimé(s).", r.removed) });
      setPlan(null);
      onDone();
    }
  };
  return (
    <div className="card pad">
      <div className="row" style={{ marginBottom: 6 }}>
        <div className="card-title">{tr("Nettoyage")}</div>
        <div className="spacer" />
        {plan && <span className="small faint">{formatBytes(total)} {tr("sélectionnés")}</span>}
      </div>
      {!plan ? (
        <SettingRow title={tr("Trouver l’espace récupérable")} desc={tr("Analyse les versions, bibliothèques, ressources et runtimes Java qu’aucune instance n’utilise, le cache et les vieux journaux. Rien n’est supprimé sans votre accord.")}>
          <button className="btn" disabled={scanning} onClick={scan}>
            {scanning ? <Spinner size={14} /> : <HardDrive size={15} />} {tr("Analyser")}
          </button>
        </SettingRow>
      ) : (
        <>
          {plan.blocked && (
            <div className="callout warn small" style={{ margin: '8px 0' }}>
              <AlertTriangle size={14} /> {plan.blocked}
            </div>
          )}
          <div className="cleanup-list">
            {plan.categories.map((c) => (
              <div key={c.id} className={cx('cleanup-row', !c.count && 'empty')}>
                <Check
                  on={sel.has(c.id) && c.count > 0}
                  onChange={(v) => {
                    if (!c.count) return;
                    const n = new Set(sel);
                    if (v) n.add(c.id);
                    else n.delete(c.id);
                    setSel(n);
                  }}
                >
                  <span className="col" style={{ gap: 2, minWidth: 0 }}>
                    <span className="row" style={{ gap: 8 }}>
                      <b>{c.label}</b>
                    </span>
                    <span className="tiny faint">{c.desc}</span>
                    {c.examples.length > 0 && <span className="tiny faint mono ellipsis">{c.examples.join(' · ')}</span>}
                    {c.note && <span className="tiny" style={{ color: 'var(--warning)' }}>{c.note}</span>}
                  </span>
                </Check>
                <span className="cleanup-size">{c.count ? formatBytes(c.size) : 'rien'}</span>
              </div>
            ))}
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
            <button className="btn ghost" onClick={scan} disabled={scanning || running}>
              {scanning ? <Spinner size={14} /> : <RefreshCw size={14} />} {tr("Réanalyser")}
            </button>
            <button className="btn danger" disabled={!chosen.length || running || !!plan.blocked} onClick={run}>
              {running ? <Spinner size={14} /> : <Trash2 size={15} />} {tr("Libérer")} {chosen.length ? formatBytes(total) : ''}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function Services() {
  const [s, save] = useSettings();
  const [guide, setGuide] = useState(false);
  const [ms, setMs] = useState<MsAppStatus | null>(null);
  useEffect(() => {
    api.accounts.msStatus().then(setMs, () => setMs(null));
  }, [s.msClientId]);
  const [cfKey, setCfKey] = useState(s.curseforgeApiKey);
  const [show, setShow] = useState(false);
  return (
    <>
      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Connexion Microsoft")}</div>
        {ms?.builtIn && !ms.overridden ? (
          <SettingRow title={tr("Application de connexion")} desc={tr("Intégrée à cette version de Lithavo : rien à configurer, connectez-vous depuis « Comptes ».")}>
            <span className="badge success">
              <CheckIcon size={12} /> {tr("Prête")}
            </span>
          </SettingRow>
        ) : (
          <SettingRow
            title={tr("ID d’application Microsoft (avancé)")}
            desc={
              s.msClientId ? (
                <>
                  <span className="mono">{s.msClientId}</span>
                  {ms?.builtIn ? tr(" · remplace l’ID intégré à cette version") : ''}
                </>
              ) : ms?.overridden ? (
                tr("Fourni par la variable d’environnement LITHAVO_MS_CLIENT_ID.")
              ) : (
                tr("Aucun ID intégré à cette version : la connexion Microsoft n’y est pas disponible. Ce réglage est destiné à celui qui distribue Lithavo.")
              )
            }
          >
            {s.msClientId && (
              <button className="btn ghost" onClick={() => save({ msClientId: '' })}>
                {ms?.builtIn ? tr("Revenir à l’ID intégré") : tr("Effacer")}
              </button>
            )}
            <button className="btn" onClick={() => setGuide(true)}>
              {s.msClientId ? tr("Modifier") : tr("Configurer")}
            </button>
          </SettingRow>
        )}
      </div>
      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("CurseForge")}</div>
        <div className="muted small" style={{ margin: '6px 0 12px' }}>
          {tr("L’API officielle de CurseForge exige une clé personnelle. Demandez-en une gratuitement sur")}{' '}
          <a style={{ cursor: 'pointer' }} onClick={() => api.app.openExternal('https://console.curseforge.com/')}>
            {tr("console.curseforge.com")}
          </a>{' '}
          {tr("puis collez-la ici. Les fichiers dont l’auteur interdit la distribution par des outils tiers ne sont pas téléchargés automatiquement : Lithavo vous donne le lien de téléchargement manuel.")}
        </div>
        <div className="row">
          <input className="input mono" type={show ? 'text' : 'password'} value={cfKey} onChange={(e) => setCfKey(e.target.value)} placeholder="$2a$10$…" style={{ flex: 1 }} />
          <button className="btn ghost" onClick={() => setShow(!show)}>
            {show ? tr("Masquer") : tr("Afficher")}
          </button>
          <button
            className="btn primary"
            disabled={cfKey === s.curseforgeApiKey}
            onClick={async () => {
              await save({ curseforgeApiKey: cfKey.trim() });
              toast({ type: 'success', title: cfKey.trim() ? tr("Clé CurseForge enregistrée") : tr("Clé CurseForge retirée") });
            }}
          >
            {tr("Enregistrer")}
          </button>
        </div>
      </div>
      <div className="card pad">
        <div className="card-title" style={{ marginBottom: 6 }}>{tr("Modrinth")}</div>
        <div className="muted small">{tr("Utilisé sans clé via l’API publique officielle (recherche, mods, modpacks, mises à jour).")}</div>
      </div>
      {guide && <ClientIdGuide onClose={() => setGuide(false)} />}
    </>
  );
}

function SecurityCard() {
  const [s, save] = useSettings();
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Awaited<ReturnType<typeof api.security.scanAll>> | null>(null);
  const scan = async () => {
    setBusy(true);
    const r = await attempt(() => api.security.scanAll(), tr("Analyse impossible"));
    if (r) setRes(r);
    setBusy(false);
  };
  const all = res ? [...res.system, ...res.mods] : [];
  return (
    <div className="card pad">
      <div className="row" style={{ marginBottom: 6 }}>
        <ShieldCheck size={17} />
        <div className="card-title">{tr("Sécurité des mods")}</div>
      </div>
      <SettingRow
        title={tr("Vérifier les mods avant chaque lancement")}
        desc={tr("Doublons, mauvais loader, version de Minecraft, dépendances manquantes, incompatibilités déclarées, et recherche des signatures du malware fractureiser. Le résultat est mis en cache : seuls les mods ajoutés ou modifiés sont relus.")}
      >
        <Switch on={s.modChecks} onChange={(v) => save({ modChecks: v })} />
      </SettingRow>
      <SettingRow
        title={tr("Analyse complète")}
        desc={tr("Analyse tous les mods de toutes les instances et recherche, sur ce PC, les traces documentées de fractureiser (fichiers, tâche planifiée, démarrage automatique). Lecture seule : rien n’est modifié.")}
      >
        <button className="btn sm" onClick={scan} disabled={busy}>
          {busy ? <Spinner size={13} /> : <ShieldCheck size={14} />} {tr("Analyser")}
        </button>
      </SettingRow>
      {res && (
        <div style={{ marginTop: 8 }}>
          {all.length === 0 ? (
            <div className="diag">
              <span className="st ok">
                <CheckIcon size={13} strokeWidth={3} />
              </span>
              <div className="small">
                {tr("Aucune trace trouvée :")} {res.files} {tr("mod")}{res.files > 1 ? 's' : ''}
                {res.classes > 0 ? tr(" ({0} classes Java)", res.classes.toLocaleString(LOCALE)) : ''} {tr("et emplacements système vérifiés en")} {(res.durationMs / 1000).toFixed(1)} {tr("s.")}
              </div>
            </div>
          ) : (
            all.map((f, k) => (
              <div key={k} className="diag">
                <span className={cx('st', f.level === 'critical' ? 'error' : 'warn')}>{f.level === 'critical' ? <X size={13} strokeWidth={3} /> : <AlertTriangle size={12} />}</span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{f.title}</div>
                  <div className="small muted selectable">{f.detail}</div>
                  <div className="tiny faint mono selectable ellipsis">{f.target}</div>
                </div>
              </div>
            ))
          )}
          {all.some((f) => f.level === 'critical') && (
            <div className="callout" style={{ marginTop: 10 }}>
              <AlertTriangle size={16} />
              <span className="small">
                {tr("Une trace correspond à une infection connue. Supprimez les fichiers signalés, changez les mots de passe enregistrés dans vos navigateurs depuis un autre appareil et lancez une analyse antivirus complète (Microsoft Defender détecte fractureiser).")}
              </span>
            </div>
          )}
          <div className="tiny faint" style={{ marginTop: 8 }}>
            {tr("Indicateurs issus de l’enquête publique fractureiser-investigation. Cette analyse ne remplace pas un antivirus.")}
          </div>
        </div>
      )}
    </div>
  );
}

function Diagnostics() {
  const [checks, setChecks] = useState<DiagnosticCheck[] | null>(null);
  const [running, setRunning] = useState(false);
  const run = async () => {
    setRunning(true);
    const r = await attempt(() => api.app.diagnostics(), tr("Diagnostic impossible"));
    setChecks(r || []);
    setRunning(false);
  };
  useEffect(() => {
    run();
  }, []);
  const sum = checks ? { ok: checks.filter((c) => c.status === 'ok').length, warn: checks.filter((c) => c.status === 'warn').length, err: checks.filter((c) => c.status === 'error').length } : null;
  return (
    <div className="card pad">
      <div className="row" style={{ marginBottom: 10 }}>
        <div className="card-title">{tr("Diagnostic du système")}</div>
        {sum && (
          <span className="small faint">
            {sum.ok} {tr("OK ·")} {sum.warn} {tr("avertissement")}{sum.warn > 1 ? 's' : ''} · {sum.err} {tr("erreur")}{sum.err > 1 ? 's' : ''}
          </span>
        )}
        <div className="spacer" />
        <button className="btn sm" onClick={run} disabled={running}>
          {running ? <Spinner size={13} /> : <RefreshCw size={13} />} {tr("Relancer")}
        </button>
      </div>
      {!checks ? (
        <div className="row muted small">
          <Spinner size={14} /> {tr("Vérification de la connexion, du disque, de Java…")}
        </div>
      ) : (
        checks.map((c) => (
          <div key={c.id} className="diag">
            <span className={cx('st', c.status)}>{c.status === 'ok' ? <CheckIcon size={13} strokeWidth={3} /> : c.status === 'warn' ? <AlertTriangle size={12} /> : <X size={13} strokeWidth={3} />}</span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{c.label}</div>
              <div className="small muted selectable" style={{ whiteSpace: 'pre-line' }}>
                {c.detail}
              </div>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

/** « 10.0.26200 » → « Windows 11, build 26200 » (Windows 11 garde le numéro 10.0 et commence au build 22000). */
function windowsName(release: string): string {
  const build = Number(release.split('.')[2]);
  return build ? `Windows ${build >= 22000 ? 11 : 10}, build ${build}` : `Windows ${release}`;
}

function About() {
  const sys = useStore((s) => s.sys);
  const rows: [string, string | undefined][] = [
    [tr("Version"), sys?.appVersion && `${versionLabel(sys.appVersion, tr)} (${sys.appVersion})`],
    [tr("Moteur"), sys?.engine],
    [tr("Système"), sys ? `${windowsName(sys.osRelease)} (${sys.arch})` : undefined],
    [tr("Processeur"), tr("{0} · {1} threads", sys?.cpuModel, sys?.cpus)],
    [tr("Mémoire"), tr("{0} Mo", sys?.totalMemMB)],
    [tr("Données"), sys?.dataDir],
  ];
  return (
    <>
      <div className="card pad">
        <div className="row" style={{ gap: 14, marginBottom: 14 }}>
          <LogoMark size={56} tile />
          <div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{tr("Lithavo Launcher")}</div>
            <div className="small faint">{tr("Launcher Minecraft: Java Edition pour Windows")}</div>
          </div>
        </div>
        {rows.map(([k, v]) => (
          <div key={k} className="row small" style={{ padding: '6px 0', borderTop: '1px solid var(--border)' }}>
            <span className="faint" style={{ width: 120 }}>{k}</span>
            <span className="selectable mono tiny ellipsis">{v}</span>
          </div>
        ))}
      </div>
      <UpdateCard />
      <ExperimentsCard />
      <div className="card pad small muted" style={{ lineHeight: 1.6 }}>
        {tr("Lithavo n’est ni affilié ni approuvé par Mojang Studios ou Microsoft. Minecraft est une marque de Mojang Synergies AB. Le jeu est téléchargé directement depuis les serveurs officiels de Mojang ; les mods proviennent de Modrinth et CurseForge via leurs API officielles, et restent la propriété de leurs auteurs.")}
      </div>
    </>
  );
}

/** Mises à jour du launcher : état, téléchargement, installation et source (dossier HTTPS « generic »). */
/** Fonctions expérimentales (rôles Lithavo) : cachées tant qu'aucune nouveauté n'est en test. */
function ExperimentsCard() {
  const [s, save] = useSettings();
  const role = useStore((st) => st.role);
  if (!role?.role || !EXPERIMENTS.length) return null;
  return (
    <div className="card pad">
      <div className="card-title" style={{ marginBottom: 6 }}>{tr("Fonctions expérimentales")}</div>
      <p className="small muted" style={{ margin: '0 0 12px' }}>
        {tr("Réservées à votre rôle : des nouveautés encore en test. Elles peuvent changer ou disparaître ; signalez ce qui ne va pas avec « Signaler un bug ».")}
      </p>
      {EXPERIMENTS.map((e) => (
        <SettingRow key={e.id} title={e.title(tr)} desc={e.desc(tr)}>
          <Switch on={!!s.experiments?.[e.id]} onChange={(v) => save({ experiments: { ...s.experiments, [e.id]: v } })} title={e.title(tr)} />
        </SettingRow>
      ))}
    </div>
  );
}

function UpdateCard() {
  const [s, save] = useSettings();
  const u = useStore((st) => st.update);
  const [feed, setFeed] = useState(s.updateFeedUrl);
  const [busy, setBusy] = useState(false);
  const role = useStore((st) => st.role);
  const betaBuild = isBeta(useStore((st) => st.sys?.appVersion) ?? '');
  const run = async (fn: () => Promise<unknown>, err: string) => {
    setBusy(true);
    await attempt(fn, err);
    setBusy(false);
  };
  const status = (() => {
    if (!u) return <span className="muted">{tr("Lecture…")}</span>;
    switch (u.status) {
      case 'disabled':
        return (
          <span className="muted">
            {u.disabledReason === 'dev'
              ? tr("Les mises à jour ne fonctionnent que dans la version installée de Lithavo.")
              : u.disabledReason === 'invalid-feed'
                ? u.error
                : tr("Aucune source de mises à jour configurée : Lithavo ne contacte aucun serveur de mise à jour.")}
          </span>
        );
      case 'checking':
        return (
          <span className="row muted">
            <Spinner size={14} /> {tr("Recherche d’une mise à jour…")}
          </span>
        );
      case 'not-available':
        return (
          <span>
            {tr("Lithavo")} {u.current} {tr("est à jour")}{u.checkedAt ? <span className="faint"> {tr("· vérifié")} {timeAgo(u.checkedAt)}</span> : null}.
          </span>
        );
      case 'available':
        return (
          <span>
            <b>{tr("Lithavo")} {u.version}</b> {tr("est disponible (version actuelle :")} {u.current}).
          </span>
        );
      case 'downloading':
        return (
          <div className="col" style={{ gap: 6, width: '100%' }}>
            <span>
              {tr("Téléchargement de Lithavo")} {u.version} : {Math.round((u.progress || 0) * 100)} %{u.bytesPerSecond ? tr(" · {0}/s", formatBytes(u.bytesPerSecond)) : ''}
            </span>
            <Progress value={u.progress || 0} thin />
          </div>
        );
      case 'downloaded':
        return (
          <span>
            <b>{tr("Lithavo")} {u.version}</b> {tr("est téléchargée et vérifiée. Elle s’installera au redémarrage du launcher.")}
          </span>
        );
      case 'error':
        return (
          <span style={{ color: 'var(--danger)' }}>
            <AlertTriangle size={14} style={{ verticalAlign: -2 }} /> {u.error}
          </span>
        );
      default:
        return <span className="muted">{tr("Version")} {u.current}</span>;
    }
  })();
  const canCheck = !!u && !['disabled', 'checking', 'downloading', 'downloaded'].includes(u.status);
  return (
    <div className="card pad">
      <div className="row" style={{ marginBottom: 8 }}>
        <div className="card-title">{tr("Mises à jour")}</div>
        <div className="spacer" />
        <button className="btn ghost sm" onClick={() => useStore.setState({ whatsNew: true })}>
          <Sparkles size={13} /> {tr("Voir les nouveautés")}
        </button>
        {canCheck && (
          <button className="btn sm" disabled={busy} onClick={() => run(() => api.update.check(), tr("Vérification impossible"))}>
            {busy ? <Spinner size={13} /> : <RefreshCw size={13} />} {tr("Vérifier")}
          </button>
        )}
        {u?.status === 'available' && (
          <button className="btn sm primary" disabled={busy} onClick={() => run(() => api.update.download(), tr("Téléchargement impossible"))}>
            {tr("Télécharger")}
          </button>
        )}
        {u?.status === 'downloaded' && (
          <button className="btn sm primary" onClick={() => run(() => api.update.install(), tr("Installation impossible"))}>
            {tr("Redémarrer et installer")}
          </button>
        )}
      </div>
      <div className="small" style={{ marginBottom: 6 }}>
        {status}
      </div>
      {u?.notes && (u.status === 'available' || u.status === 'downloaded') && <div className="update-notes small selectable">{u.notes}</div>}
      <SettingRow title={tr("Vérifier automatiquement")} desc={tr("Au démarrage puis toutes les 6 heures. Rien n’est téléchargé sans votre accord.")}>
        <Switch on={s.autoUpdateCheck} onChange={(v) => save({ autoUpdateCheck: v })} />
      </SettingRow>
      {role?.role && !betaBuild && (
        <SettingRow
          title={tr("Versions bêta")}
          desc={tr("Réservé à votre rôle ({0}) : recevez les versions de test avant tout le monde. Elles peuvent contenir des bugs ; signalez-les avec « Signaler un bug ». Sans bêta en cours, la version publique est proposée.", roleName(role.role, tr))}
        >
          <Switch on={s.betaChannel} onChange={(v) => run(() => api.update.setBeta(v), tr("Réglage non enregistré"))} title={tr("Versions bêta")} />
        </SettingRow>
      )}
      {!betaBuild && (
      <SettingRow
        title={tr("Source des mises à jour")}
        desc={tr("Pour qui distribue Lithavo : adresse HTTPS du dossier contenant latest.yml et l’installateur produits par « npm run dist ». Laissez vide pour utiliser l’adresse intégrée à la construction (aucune par défaut).")}
      >
        <div className="row" style={{ gap: 6 }}>
          <input className="input" style={{ width: 260 }} placeholder="https://exemple.fr/lithavo/" value={feed} onChange={(e) => setFeed(e.target.value)} spellCheck={false} />
          <button className="btn sm" disabled={busy || feed.trim() === s.updateFeedUrl} onClick={() => run(() => api.update.setFeed(feed), tr("Adresse refusée"))}>
            {tr("Enregistrer")}
          </button>
        </div>
      </SettingRow>
      )}
    </div>
  );
}
