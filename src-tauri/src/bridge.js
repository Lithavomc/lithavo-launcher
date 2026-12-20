// Pont entre l'interface et le moteur Rust, injecté avant la page (équivalent du preload d'Electron).
// L'interface ne voit que `window.lithavo` : la même que dans la version Electron.
(() => {
  if (window.lithavo) return;
  const T = window.__TAURI_INTERNALS__;
  const label = () => (T.metadata && T.metadata.currentWindow && T.metadata.currentWindow.label) || 'main';

  // ---------------------------------------------------------------- événements du moteur
  const listeners = new Map();
  let listening = null;
  const listen = () => {
    if (listening) return;
    // messages pour toutes les fenêtres, et ceux adressés à celle-ci seulement (compteur FPS d'une partie)
    listening = T.invoke('plugin:event|listen', {
      event: 'event',
      target: { kind: 'AnyLabel', label: label() },
      handler: T.transformCallback((e) => {
        const [channel, payload] = e.payload || [];
        const set = listeners.get(channel);
        if (!set) return;
        for (const fn of set) {
          try {
            fn(payload);
          } catch (err) {
            console.error(err);
          }
        }
      }),
    });
  };

  // ---------------------------------------------------------------- fichiers (chemins connus du moteur)
  const paths = new WeakMap();
  const fileFor = (path, bytes, type) => {
    const name = path.split(/[\\/]/).pop();
    const f = new File(bytes ? [bytes] : [], name, type ? { type } : undefined);
    paths.set(f, path);
    return f;
  };

  const invoke = async (method, ...args) => {
    try {
      return await T.invoke('api', { method, args });
    } catch (e) {
      const err = new Error(e && e.error !== undefined ? e.error : String(e));
      err.cancelled = !!(e && e.cancelled);
      throw err;
    }
  };

  window.lithavo = {
    invoke,
    on: (channel, fn) => {
      listen();
      let set = listeners.get(channel);
      if (!set) listeners.set(channel, (set = new Set()));
      set.add(fn);
      return () => set.delete(fn);
    },
    /** Chemin local d'un fichier déposé ou choisi */
    pathForFile: (f) => paths.get(f) || '',
    platform: 'win32',
    lang: window.__LITHAVO_LANG__ || 'fr',
    /** boutons de la fenêtre dessinés par l'interface (pas de barre de titre système) */
    windowControls: {
      minimize: () => T.invoke('plugin:window|minimize', { label: label() }),
      toggleMaximize: () => T.invoke('plugin:window|toggle_maximize', { label: label() }),
      close: () => T.invoke('plugin:window|close', { label: label() }),
    },
  };

  // ---------------------------------------------------------------- reprise de la version Electron
  // Adresses de serveur mémorisées par l'ancienne interface (son stockage local est ailleurs) : une seule fois.
  try {
    if (!localStorage.getItem('lithavo.reprise')) {
      invoke('app.legacyStorage')
        .then((m) => {
          for (const [k, v] of Object.entries(m || {})) if (localStorage.getItem(k) === null) localStorage.setItem(k, String(v));
          localStorage.setItem('lithavo.reprise', '1');
        })
        .catch(() => {});
    }
  } catch {
    /* stockage indisponible */
  }

  // ---------------------------------------------------------------- déplacement par la barre de titre
  // Les zones « -webkit-app-region: drag » de l'interface déplacent la fenêtre, comme sous Electron
  // (« no-drag » les exclut) ; double-clic : agrandir ou restaurer.
  const region = (el) => {
    for (; el && el.nodeType === 1; el = el.parentElement) {
      const s = getComputedStyle(el);
      const r = s.getPropertyValue('-webkit-app-region') || s.getPropertyValue('app-region');
      if (r === 'drag') return true;
      if (r === 'no-drag') return false;
    }
    return false;
  };
  window.addEventListener(
    'mousedown',
    (e) => {
      if (e.button !== 0 || !region(e.target)) return;
      e.preventDefault();
      if (e.detail === 2) T.invoke('plugin:window|toggle_maximize', { label: label() });
      else T.invoke('plugin:window|start_dragging', { label: label() });
    },
    true,
  );

  // ---------------------------------------------------------------- sélecteur de fichier
  // Un <input type="file"> ne donne pas le chemin du fichier : le sélecteur de Windows est ouvert à sa place,
  // puis le fichier choisi est remis à la page (contenu compris, pour l'aperçu).
  window.addEventListener(
    'click',
    async (e) => {
      const input = e.target;
      if (!(input instanceof HTMLInputElement) || input.type !== 'file') return;
      e.preventDefault();
      e.stopPropagation();
      const exts = (input.accept || '')
        .split(',')
        .map((s) => s.trim().replace(/^\./, ''))
        .filter((s) => /^[a-z0-9]+$/i.test(s));
      const types = (input.accept || '').split(',').map((s) => s.trim()).filter((s) => s.includes('/'));
      for (const t of types) {
        const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[t];
        if (ext && !exts.includes(ext)) exts.push(ext, ...(ext === 'jpg' ? ['jpeg'] : []));
      }
      const chosen = await invoke('app.pickFiles', { multi: input.multiple, filters: exts.length ? [{ name: 'Fichiers', extensions: exts }] : undefined });
      if (!chosen || !chosen.length) return;
      const dt = new DataTransfer();
      for (const p of chosen) {
        const r = await invoke('app.readFileForPage', p);
        const bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
        dt.items.add(fileFor(p, bytes, r.type));
      }
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    true,
  );

  // ---------------------------------------------------------------- glisser-déposer
  // Tauri reçoit les fichiers déposés (avec leurs chemins) ; l'interface reçoit les mêmes événements que sous
  // Electron, sur l'élément situé sous le pointeur.
  const dragTarget = (pos) => {
    const r = window.devicePixelRatio || 1;
    return document.elementFromPoint(pos.x / r, pos.y / r) || document.body;
  };
  let lastFiles = [];
  let lastTarget = null;
  const fire = (type, pos) => {
    const target = dragTarget(pos);
    const dt = new DataTransfer();
    for (const f of lastFiles) dt.items.add(f);
    const r = window.devicePixelRatio || 1;
    const opts = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: pos.x / r, clientY: pos.y / r };
    if (type !== 'dragleave' && lastTarget && lastTarget !== target) lastTarget.dispatchEvent(new DragEvent('dragleave', opts));
    target.dispatchEvent(new DragEvent(type, opts));
    lastTarget = type === 'dragleave' || type === 'drop' ? null : target;
  };
  const on = (event, fn) =>
    T.invoke('plugin:event|listen', { event, target: { kind: 'WebviewWindow', label: label() }, handler: T.transformCallback((e) => fn(e.payload || {})) });
  on('tauri://drag-enter', (p) => {
    lastFiles = (p.paths || []).map((x) => fileFor(x));
    fire('dragenter', p.position || { x: 0, y: 0 });
  });
  on('tauri://drag-over', (p) => fire('dragover', p.position || { x: 0, y: 0 }));
  on('tauri://drag-drop', (p) => {
    if (p.paths && p.paths.length) lastFiles = p.paths.map((x) => fileFor(x));
    fire('drop', p.position || { x: 0, y: 0 });
    lastFiles = [];
  });
  on('tauri://drag-leave', () => {
    if (lastTarget) lastTarget.dispatchEvent(new DragEvent('dragleave', { bubbles: true, cancelable: true }));
    lastTarget = null;
    lastFiles = [];
  });
})();
