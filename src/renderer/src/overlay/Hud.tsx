// Compteur FPS affiché par-dessus le jeu (fenêtre transparente qui laisse passer les clics).
import { useEffect, useState } from 'react';
import { on } from '../lib/api';

import { tr } from '../lib/i18n';
export default function Hud() {
  const [d, setD] = useState<{ fps: number; history: number[] } | null>(null);
  useEffect(() => on('hud', setD), []);
  if (!d) return null;
  const valid = d.history.filter((x) => x > 0);
  const low = valid.length >= 3 ? Math.min(...valid) : null;
  const tone = d.fps >= 60 ? 'good' : d.fps >= 30 ? 'mid' : 'bad';
  return (
    <div className={`hud hud-${tone}`}>
      <b>{d.fps}</b>
      <span>{tr("FPS")}</span>
      {low !== null && low < d.fps * 0.8 && <em title={tr("Minimum sur 10 secondes")}>{tr("min")} {low}</em>}
    </div>
  );
}
