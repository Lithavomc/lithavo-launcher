import { contextBridge, ipcRenderer, webUtils } from 'electron';

type Listener = (payload: any) => void;
const listeners = new Map<string, Set<Listener>>();

ipcRenderer.on('event', (_e, channel: string, payload: unknown) => {
  listeners.get(channel)?.forEach((fn) => {
    try {
      fn(payload);
    } catch (err) {
      console.error(err);
    }
  });
});

contextBridge.exposeInMainWorld('lithavo', {
  invoke: async (method: string, ...args: unknown[]) => {
    const r = await ipcRenderer.invoke('api', method, args);
    if (!r.ok) {
      const e = new Error(r.error);
      (e as any).cancelled = !!r.cancelled;
      throw e;
    }
    return r.data;
  },
  on: (channel: string, fn: Listener) => {
    let set = listeners.get(channel);
    if (!set) listeners.set(channel, (set = new Set()));
    set.add(fn);
    return () => set!.delete(fn);
  },
  /** Chemin local d'un fichier déposé par glisser-déposer */
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  platform: process.platform,
  /** langue de l'interface, connue avant le premier rendu */
  lang: ipcRenderer.sendSync('lithavo:lang') as 'fr' | 'en',
});
