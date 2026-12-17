// Notifications Windows : fin des tâches longues, échecs, plantages, rappel de pause.
// Pas de notification quand le launcher est déjà au premier plan (un toast interne suffit).
import path from 'node:path';
import { BrowserWindow, Notification } from 'electron';
import type { TaskInfo } from '../shared/types';
import { gameInfo } from './core/game';
import { getConfig } from './instances';
import { getSettings } from './settings';

import { tr } from './i18n';
let getWin: () => BrowserWindow | null = () => null;
let iconPath = '';

export function initNotify(win: () => BrowserWindow | null, icon: string) {
  getWin = win;
  iconPath = icon;
}

function showLauncher() {
  const w = getWin();
  if (!w) return;
  if (!w.isVisible()) w.show();
  if (w.isMinimized()) w.restore();
  w.focus();
}

export function notify(title: string, body: string, o: { force?: boolean; onClick?: () => void } = {}) {
  if (!getSettings().notifications || !Notification.isSupported()) return false;
  const w = getWin();
  if (!o.force && w && w.isVisible() && !w.isMinimized() && w.isFocused()) return false;
  const n = new Notification({ title, body, icon: iconPath || undefined });
  n.on('click', o.onClick || showLauncher);
  n.show();
  return true;
}

/** Tâches dont la réussite mérite une notification (installations, imports, mises à jour…). */
const QUIET = /^(Lancement|Sauvegarde automatique|Vérification|Préparation)/;
const MIN_DURATION = 10_000;
const notified = new Set<string>();

export function onTaskEvent(t: TaskInfo) {
  if (t.status === 'running' || notified.has(t.id)) return;
  notified.add(t.id);
  if (notified.size > 500) notified.clear();
  const duration = (t.endedAt || Date.now()) - t.startedAt;
  if (t.status === 'error') notify(tr("Échec : {0}", t.title), t.error || tr("Une erreur est survenue."));
  else if (t.status === 'done' && duration >= MIN_DURATION && !QUIET.test(t.title)) notify(tr("Terminé"), t.title);
}

// ------------------------------------------------------------------ rappel de pause

const reminders = new Map<string, NodeJS.Timeout>();

export function startBreakReminder(instanceId: string) {
  stopBreakReminder(instanceId);
  let sent = 0;
  const timer = setInterval(() => {
    const every = getSettings().breakReminder;
    const g = gameInfo(instanceId);
    if (!g) return stopBreakReminder(instanceId);
    if (!every) return;
    const minutes = (Date.now() - g.startedAt) / 60000;
    const due = Math.floor(minutes / every);
    if (due > sent) {
      sent = due;
      let name = instanceId;
      try {
        name = getConfig(instanceId).name;
      } catch {
        /* supprimée */
      }
      const h = Math.floor(minutes / 60);
      const m = Math.round(minutes % 60);
      const time = h ? tr("{0} h{1}", h, m ? ` ${String(m).padStart(2, '0')}` : '') : tr("{0} min", m);
      notify(tr("Petite pause ?"), tr("Tu joues à {0} depuis {1}. Quelques minutes loin de l’écran reposent les yeux et le dos.", name, time), { force: true });
    }
  }, 30_000);
  reminders.set(instanceId, timer);
}

export function stopBreakReminder(instanceId: string) {
  const t = reminders.get(instanceId);
  if (t) clearInterval(t);
  reminders.delete(instanceId);
}

export const notifyIcon = (dir: string) => path.join(dir, 'renderer', 'icon.png');
