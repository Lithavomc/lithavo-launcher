import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowLeft, ArrowUpCircle, ChevronRight, Download, Gem, PackageOpen } from 'lucide-react';
import { api } from './lib/api';
import { attempt, navigate, toast, useStore } from './lib/store';
import { cx } from './lib/format';
import { Rail, TaskPanel, Toasts } from './components/layout';
import { AccountSwitcher } from './components/AccountSwitcher';
import { LoginHost } from './components/Login';
import { ConfirmHost, MenuHost, Progress, Spinner } from './components/ui';
import { CreateInstanceModal } from './components/CreateInstance';
import { ModCheckHost } from './components/ModCheck';
import { WhatsNewHost } from './components/WhatsNew';
import { BetaLock, useBetaAccess } from './components/BetaGate';
import Home from './pages/Home';
import Instances from './pages/Instances';

import InstanceDetail, { ExportModal } from './pages/InstanceDetail';
import { ShareModal } from './components/ShareInstance';
import { DEFAULT_ACCENT, onAccent } from './lib/accent';
import { tr } from './lib/i18n';
const Discover = lazy(() => import('./pages/Discover'));
const Skins = lazy(() => import('./pages/Skins'));
const Accounts = lazy(() => import('./pages/Accounts'));
const Settings = lazy(() => import('./pages/Settings'));
const Stats = lazy(() => import('./pages/Stats'));
const Cosmetics = lazy(() => import('./pages/Cosmetics'));
const Friends = lazy(() => import('./pages/Friends'));
const Partners = lazy(() => import('./pages/Partners'));

const TITLES: Record<string, string> = {
  home: tr("Accueil"),
  instances: tr("Instances"),
  instance: tr("Instance"),
  discover: tr("Découvrir"),
  accounts: tr("Comptes"),
  skins: tr("Skins et capes"),
  stats: tr("Activité"),
  friends: tr("Amis"),
  partners: tr("Partenaires"),
  cosmetics: tr("Boutique et garde-robe"),
  settings: tr("Paramètres"),
};

/** Applique thème, accent et préférences d'animation au document. */
function useTheme() {
  const settings = useStore((s) => s.settings);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const fn = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  useEffect(() => {
    if (!settings) return;
    const root = document.documentElement;
    const theme = settings.theme === 'system' ? (systemDark ? 'dark' : 'light') : settings.theme;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    root.style.setProperty('--accent', settings.accent || DEFAULT_ACCENT);
    root.style.setProperty('--on-accent', onAccent(settings.accent || DEFAULT_ACCENT));
    root.dataset.reduceMotion = String(!!settings.reduceMotion);
  }, [settings?.theme, settings?.accent, settings?.reduceMotion, systemDark]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Glisser-déposer d'un modpack (.mrpack / .zip) n'importe où dans la fenêtre. */
function useGlobalDrop() {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = async (e: DragEvent) => {
      depth = 0;
      setDragging(false);
      if (!hasFiles(e)) return;
      // Une zone spécialisée (ex. liste des mods) a déjà traité le dépôt.
      const handled = e.defaultPrevented;
      e.preventDefault();
      if (handled) return;
      const files = [...(e.dataTransfer?.files || [])].map((f) => window.lithavo.pathForFile(f)).filter((p) => /\.(mrpack|zip)$/i.test(p));
      if (!files.length) {
        toast({ type: 'warning', title: tr("Fichier non pris en charge"), message: tr("Déposez un modpack .mrpack, un modpack CurseForge .zip ou une sauvegarde Lithavo .zip.") });
        return;
      }
      for (const f of files) {
        toast({ type: 'info', title: tr("Import en cours"), message: f.split(/[\\/]/).pop() });
        const inst = await attempt(() => api.instances.import(f), tr("Import impossible"));
        if (inst) {
          toast({ type: 'success', title: tr("Instance importée"), message: inst.name });
          navigate({ page: 'instance', id: inst.id });
        }
      }
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return dragging;
}

function useShortcuts() {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (e.ctrlKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        useStore.getState().setCreateOpen(true);
      } else if (e.altKey && e.key === 'ArrowLeft' && !typing) {
        useStore.getState().back();
      } else if (e.ctrlKey && e.key === ',') {
        navigate({ page: 'settings' });
      }
    };
    const mouse = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        useStore.getState().back();
      }
    };
    window.addEventListener('keydown', key);
    window.addEventListener('mouseup', mouse);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('mouseup', mouse);
    };
  }, []);
}

/** « Partager avec un code », ouvert depuis le menu ou les réglages d'une instance. */
function ShareHost() {
  const id = useStore((s) => s.sharing);
  const instances = useStore((s) => s.instances);
  const [exporting, setExporting] = useState<string | null>(null);
  const inst = instances.find((i) => i.id === (id ?? exporting));
  if (!inst) return null;
  if (id) return <ShareModal key={id} inst={inst} onClose={() => useStore.setState({ sharing: null })} onExport={() => setExporting(id)} />;
  return <ExportModal inst={inst} onClose={() => setExporting(null)} />;
}

function Topbar() {
  const route = useStore((s) => s.route);
  const history = useStore((s) => s.history);
  const back = useStore((s) => s.back);
  const instances = useStore((s) => s.instances);
  const tasks = useStore((s) => s.tasks);
  const taskPanel = useStore((s) => s.taskPanel);
  const setTaskPanel = useStore((s) => s.setTaskPanel);
  const update = useStore((s) => s.update);
  const shop = useStore((s) => s.shop);
  const running = Object.values(tasks).filter((t) => t.status === 'running');
  const title = route.page === 'instance' ? instances.find((i) => i.id === route.id)?.name || tr("Instance") : TITLES[route.page];
  const avg = running.length ? running.reduce((a, t) => a + (t.progress < 0 ? 0 : t.progress), 0) / running.length : 0;
  return (
    <header className="topbar">
      <button className="icon-btn" disabled={!history.length} onClick={back} title={tr("Retour (Alt+←)")} aria-label={tr("Retour")}>
        <ArrowLeft size={16} />
      </button>
      <div className="crumbs">
        {route.page === 'instance' && (
          <>
            <span className="link" onClick={() => navigate({ page: 'instances' })}>{TITLES.instances}</span>
            <ChevronRight size={13} className="sep" />
          </>
        )}
        <span className="here ellipsis" style={{ maxWidth: 360 }}>{title}</span>
      </div>
      <div className="spacer" />
      {(update?.status === 'available' || update?.status === 'downloaded') && (
        <button className="top-chip" onClick={() => navigate({ page: 'settings', section: 'about' })} title={tr("Lithavo {0}", update.version)}>
          <ArrowUpCircle size={15} color="var(--accent-text)" /> {update.status === 'downloaded' ? tr("Mise à jour prête") : tr("Mise à jour disponible")}
        </button>
      )}
      {running.length > 0 ? (
        <button className={cx('top-chip tasks', taskPanel && 'open')} data-tasks onClick={() => setTaskPanel(!taskPanel)}>
          <Download size={15} />
          <span className="ellipsis" style={{ maxWidth: 170 }}>{running.length === 1 ? running[0].title : tr("{0} tâches en cours", running.length)}</span>
          <div style={{ width: 64 }}>
            <Progress value={running.some((t) => t.progress < 0) && running.length === 1 ? -1 : avg} thin />
          </div>
        </button>
      ) : (
        <button className="icon-btn" data-tasks style={{ width: 34, height: 34 }} onClick={() => setTaskPanel(!taskPanel)} title={tr("Téléchargements et tâches")} aria-label={tr("Téléchargements et tâches")}>
          <Download size={17} />
        </button>
      )}
      {shop && (
        <button className="top-chip wallet-chip" onClick={() => navigate({ page: 'cosmetics', tab: 'shop' })} title={tr("Vos éclats, gagnés en jouant : ouvrir la boutique")}>
          <Gem size={15} aria-hidden /> {shop.balance.toLocaleString()}
        </button>
      )}
      <AccountSwitcher />
    </header>
  );
}

function Page() {
  const route = useStore((s) => s.route);
  switch (route.page) {
    case 'home':
      return <Home />;
    case 'instances':
      return <Instances />;
    case 'instance':
      return <InstanceDetail id={route.id} tab={route.tab} />;
    case 'discover':
      return <Discover key={route.query || ''} type={route.type} instanceId={route.instanceId} query={route.query} />;
    case 'skins':
      return <Skins />;
    case 'accounts':
      return <Accounts />;
    case 'friends':
      return <Friends />;
    case 'partners':
      return <Partners />;
    case 'stats':
      return <Stats />;
    case 'cosmetics':
      return <Cosmetics />;
    case 'settings':
      return <Settings section={route.section} />;
    default:
      return <Home />;
  }
}

export default function App() {
  const ready = useStore((s) => s.ready);
  const route = useStore((s) => s.route);
  useTheme();
  useShortcuts();
  const dragging = useGlobalDrop();
  const gate = useBetaAccess();

  if (ready && gate.beta && gate.access?.state !== 'open') {
    // bêta fermée : rien d'autre que l'écran d'accès (et la connexion Microsoft)
    return (
      <div className="app">
        <BetaLock access={gate.access} busy={gate.busy} onCheck={() => void gate.check(true)} />
        <Toasts />
        <LoginHost />
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="boot">
        <Spinner size={26} />
      </div>
    );
  }

  const key = route.page === 'instance' ? `instance:${route.id}` : route.page === 'discover' ? `discover:${route.instanceId || ''}` : route.page;
  return (
    <div className="app">
      <Rail />
      <main className="main">
        <Topbar />
        <div className="page">
          <Suspense
            fallback={
              <div className="row" style={{ justifyContent: 'center', padding: 60 }}>
                <Spinner />
              </div>
            }
          >
            <Page key={key} />
          </Suspense>
        </div>
        <TaskPanel />
      </main>
      <Toasts />
      <MenuHost />
      <ModCheckHost />
      <ConfirmHost />
      <CreateInstanceModal />
      <LoginHost />
      <WhatsNewHost />
      <ShareHost />
      {dragging && route.page !== 'skins' && (
        <div className="drop-overlay">
          <div>
            <PackageOpen size={44} />
            <div style={{ fontSize: 18, fontWeight: 700, marginTop: 10 }}>{tr("Déposez pour importer")}</div>
            <div className="small muted">{tr("Modpack .mrpack, modpack CurseForge .zip ou sauvegarde Lithavo")}</div>
          </div>
        </div>
      )}
    </div>
  );
}
