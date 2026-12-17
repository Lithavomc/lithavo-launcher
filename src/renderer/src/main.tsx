import '@fontsource-variable/inter';
import '@fontsource-variable/archivo/wdth.css';
import './styles/app.css';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initStore } from './lib/store';

import { tr } from './lib/i18n';
const root = createRoot(document.getElementById('root')!);
const overlayMatch = /^#overlay=(.+)$/.exec(location.hash);
const hudMatch = /^#hud=(.+)$/.exec(location.hash);

if (hudMatch) {
  // Compteur FPS par-dessus le jeu
  document.documentElement.classList.add('overlay-mode', 'hud-mode');
  import('./overlay/Hud').then(({ default: Hud }) => root.render(<Hud />));
} else if (overlayMatch) {
  // Fenêtre « Menu Lithavo » affichée par-dessus le jeu
  document.documentElement.classList.add('overlay-mode');
  import('./overlay/Overlay').then(({ default: Overlay }) => root.render(<Overlay instanceId={decodeURIComponent(overlayMatch[1])} />));
} else {
  root.render(<App />);
  initStore().catch((e) => {
    root.render(
      <div className="boot" style={{ flexDirection: 'column', gap: 10 }}>
        <b>{tr("Lithavo n’a pas pu démarrer")}</b>
        <div className="small muted selectable">{String(e?.message || e)}</div>
      </div>,
    );
  });
}
