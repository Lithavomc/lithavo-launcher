// Thread de calcul du panorama : la génération prend plusieurs secondes, elle ne doit pas bloquer
// le processus principal (et donc l'interface).
import { parentPort, workerData } from 'node:worker_threads';
import { renderPanorama, renderPreviewStrip, type PanoramaOptions } from './panorama';

const { kind, opts } = workerData as { kind: 'faces' | 'preview'; opts: PanoramaOptions };
try {
  const out = kind === 'faces' ? renderPanorama(opts) : [renderPreviewStrip(opts)];
  parentPort!.postMessage({ ok: true, data: out });
} catch (e) {
  parentPort!.postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) });
}
