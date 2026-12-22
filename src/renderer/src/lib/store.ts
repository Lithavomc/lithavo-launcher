import { create } from 'zustand';
import type { Account, FriendsState, GameState, InstanceView, ModCheckReport, SearchParams, Settings, ShopState, SystemInfo, TaskInfo, Toast, UpdateState } from '../../../shared/types';
import { api, on } from './api';
import type { RoleInfo } from '../../../shared/role-badges';

import { tr } from './i18n';
export type Route =
  | { page: 'home' }
  | { page: 'instances' }
  | { page: 'instance'; id: string; tab?: 'content' | 'worlds' | 'shots' | 'servers' | 'logs' | 'settings' }
  | { page: 'discover'; type?: SearchParams['type']; instanceId?: string; query?: string }
  | { page: 'accounts' }
  | { page: 'skins' }
  | { page: 'stats' }
  | { page: 'friends' }
  | { page: 'partners'; join?: string }
  | { page: 'cosmetics'; tab?: 'wardrobe' | 'shop' | 'challenges'; item?: string }
  | { page: 'settings'; section?: string };

interface State {
  ready: boolean;
  route: Route;
  history: Route[];
  settings: Settings | null;
  sys: SystemInfo | null;
  instances: InstanceView[];
  accounts: Account[];
  tasks: Record<string, TaskInfo>;
  games: Record<string, GameState>;
  toasts: (Toast & { id: string; at: number })[];
  taskPanel: boolean;
  createOpen: boolean;
  /** Ajout de compte ouvert par-dessus la page (voir components/Login.tsx) */
  login: 'ms' | 'offline' | 'guide' | null;
  /** Porte-monnaie et objets débloqués (recalculés par le launcher à partir des parties jouées) */
  shop: ShopState | null;
  /** Rapport de vérification des mods affiché (launch : options du lancement interrompu) */
  modCheck: { report: ModCheckReport; launch?: { server?: string } } | null;
  update: UpdateState | null;
  /** Liste d'amis du compte actif */
  friends: FriendsState | null;
  /** Rôle Lithavo du compte actif (administrateur, partenaire, bêta-testeur) */
  role: RoleInfo | null;
  /** Instance dont la fenêtre « Partager avec un code » est ouverte */
  sharing: string | null;
  /** Fenêtre « Nouveautés » ouverte à la demande */
  whatsNew: boolean;
  setModCheck: (v: State['modCheck']) => void;
  navigate: (r: Route) => void;
  back: () => void;
  saveSettings: (patch: Partial<Settings>) => Promise<void>;
  refreshInstances: () => Promise<void>;
  toast: (t: Toast) => void;
  dismiss: (id: string) => void;
  setTaskPanel: (v: boolean) => void;
  setCreateOpen: (v: boolean) => void;
}

let toastSeq = 0;

export const useStore = create<State>((set, get) => ({
  ready: false,
  route: { page: 'home' },
  history: [],
  settings: null,
  sys: null,
  instances: [],
  accounts: [],
  tasks: {},
  games: {},
  toasts: [],
  taskPanel: false,
  createOpen: false,
  login: null,
  shop: null,
  modCheck: null,
  update: null,
  friends: null,
  role: null,
  sharing: null,
  whatsNew: false,
  setModCheck: (v) => set({ modCheck: v }),
  navigate: (r) => {
    const cur = get().route;
    if (JSON.stringify(cur) === JSON.stringify(r)) return;
    set({ route: r, history: [...get().history.slice(-30), cur] });
    document.querySelector('.page')?.scrollTo({ top: 0 });
  },
  back: () => {
    const h = get().history;
    if (!h.length) return set({ route: { page: 'home' } });
    set({ route: h[h.length - 1], history: h.slice(0, -1) });
  },
  saveSettings: async (patch) => {
    const cur = get().settings;
    if (cur) set({ settings: { ...cur, ...patch } });
    try {
      const s = await api.settings.set(patch);
      set({ settings: s });
    } catch (e) {
      get().toast({ type: 'error', title: tr("Paramètres non enregistrés"), message: (e as Error).message });
    }
  },
  refreshInstances: async () => {
    set({ instances: await api.instances.list() });
  },
  toast: (t) => {
    const id = t.id || `t${++toastSeq}`;
    set({ toasts: [...get().toasts.filter((x) => x.id !== id), { ...t, id, at: Date.now() }].slice(-5) });
    setTimeout(() => get().dismiss(id), t.action ? 15000 : t.type === 'error' ? 9000 : t.type === 'warning' ? 8000 : 4500);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  setTaskPanel: (v) => set({ taskPanel: v }),
  setCreateOpen: (v) => set({ createOpen: v }),
}));

/** Relit le porte-monnaie ; l'erreur éventuelle est renvoyée (la page Cosmétiques l'affiche). */
export async function refreshShop(): Promise<string | null> {
  try {
    useStore.setState({ shop: await api.shop.state() });
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** Compte utilisé pour jouer. */
export function useAccount(): Account | undefined {
  const accounts = useStore((s) => s.accounts);
  const id = useStore((s) => s.settings?.activeAccountId);
  return accounts.find((a) => a.id === id) || accounts[0];
}

export const toast = (t: Toast) => useStore.getState().toast(t);
export const navigate = (r: Route) => useStore.getState().navigate(r);
// essais automatisés : navigation pilotée de l'extérieur (jamais active chez un joueur)
if (localStorage.getItem('lithavo.essais')) Object.defineProperty(window, '__lithavoNavigate', { value: navigate });

/** Exécute une action et affiche une notification d'erreur lisible en cas d'échec. */
export async function attempt<T>(fn: () => Promise<T>, errorTitle = tr("Une erreur est survenue")): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    if ((e as any)?.cancelled) return undefined;
    toast({ type: 'error', title: errorTitle, message: (e as Error).message });
    return undefined;
  }
}

export async function initStore() {
  const [settings, sys, instances, accounts, tasks, running] = await Promise.all([
    api.settings.get(),
    api.app.info(),
    api.instances.list(),
    api.accounts.list(),
    api.tasks.list(),
    api.instances.running(),
  ]);
  const games: Record<string, GameState> = {};
  for (const id of running) games[id] = { instanceId: id, running: true };
  useStore.setState({
    settings,
    sys,
    instances,
    accounts,
    tasks: Object.fromEntries(tasks.map((t) => [t.id, t])),
    games,
    ready: true,
    route: instances.length ? { page: 'home' } : { page: 'home' },
  });

  on('task', (t: TaskInfo) => useStore.setState((s) => ({ tasks: { ...s.tasks, [t.id]: t } })));
  on('tasks-cleared', async () => {
    const list = await api.tasks.list();
    useStore.setState({ tasks: Object.fromEntries(list.map((t) => [t.id, t])) });
  });
  on('instance', (i: InstanceView) =>
    useStore.setState((s) => {
      const idx = s.instances.findIndex((x) => x.id === i.id);
      const instances = [...s.instances];
      if (idx === -1) instances.push(i);
      else instances[idx] = i;
      return { instances };
    }),
  );
  on('instance-removed', (id: string) => useStore.setState((s) => ({ instances: s.instances.filter((i) => i.id !== id) })));
  on('accounts', (accounts: Account[]) => useStore.setState({ accounts }));
  on('settings', (settings: Settings) => useStore.setState({ settings }));
  on('update', (update: UpdateState) => useStore.setState({ update }));
  api.update.state().then((update) => useStore.setState({ update })).catch(() => {});
  on('friends', (friends: FriendsState) => useStore.setState({ friends }));
  // un rôle donné ou retiré change les objets débloqués
  on('role', (role: RoleInfo) => {
    useStore.setState({ role });
    api.shop.state().then((shop) => useStore.setState({ shop })).catch(() => {});
  });
  api.roles.me().then((role) => useStore.setState({ role })).catch(() => {});
  api.friends.state().then((friends) => useStore.setState({ friends })).catch(() => {});
  on('game-state', (g: GameState) =>
    useStore.setState((s) => ({
      games: { ...s.games, [g.instanceId]: { ...s.games[g.instanceId], ...g } },
      instances: s.instances.map((i) => (i.id === g.instanceId ? { ...i, running: g.running } : i)),
    })),
  );
  on('toast', (t: Toast) => toast(t));
  // Mods incompatibles repérés pendant la partie : rappelés une fois le jeu fermé, quand le joueur peut agir
  on('game-state', (g: GameState) => {
    if (g.running) return;
    const since = useStore.getState().games[g.instanceId]?.startedAt;
    if (!since) return;
    setTimeout(async () => {
      const list = await api.mods.issues(g.instanceId).catch(() => []);
      const open = list.filter((i) => !i.ignored && !i.pending && i.at >= since);
      const route = useStore.getState().route;
      if (!open.length || (route.page === 'instance' && route.id === g.instanceId)) return;
      const name = useStore.getState().instances.find((i) => i.id === g.instanceId)?.name || '';
      toast({
        type: 'warning',
        title: open.length > 1 ? tr("{0} mods à réparer dans {1}", open.length, name) : tr("Un mod à réparer dans {0}", name),
        message: open.map((i) => i.name).join(', '),
        action: { label: tr("Réparer"), instanceId: g.instanceId },
      });
    }, 2500);
  });
  // lien « Rejoindre » du site : page Partenaires, fenêtre du serveur ouverte (le joueur confirme d'un clic)
  const openJoin = () =>
    api.partners
      .takeJoin()
      .then((slug) => slug && useStore.getState().navigate({ page: 'partners', join: slug }))
      .catch(() => {});
  on('partners.open', openJoin);
  void openJoin();
  // Lancement depuis un raccourci interrompu par la vérification des mods
  on('mod-check', (m: { report: ModCheckReport; launch?: { server?: string } }) => useStore.setState({ modCheck: m }));

  // Éclats : relus au démarrage, après chaque partie et au retour sur la fenêtre
  void refreshShop();
  on('game-state', (g: GameState) => !g.running && setTimeout(() => void refreshShop(), 1500));
  window.addEventListener('focus', () => void refreshShop());
  window.setInterval(() => void refreshShop(), 120000);

  // Notifications de fin de tâches importantes
  on('task', (t: TaskInfo) => {
    if (t.status === 'error') toast({ type: 'error', title: t.title, message: t.error });
    else if (t.status === 'done' && /^(Installation|Mise à jour|Réparation|Exportation|Sauvegarde|Restauration|Import)/.test(t.title) && !/^Installation de .+ dans /.test(t.title))
      toast({ type: 'success', title: tr("Terminé"), message: t.title });
  });
}
