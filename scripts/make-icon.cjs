// Génère toutes les images de marque à partir de src/shared/logo.ts et src/shared/facets.ts, rendues hors écran par
// Electron (aucune image externe) :
//  - build/icon.svg, build/icon.png (512) et build/icon.ico (16 à 256) : application, installateur, barre des tâches ;
//  - resources/icon.ico : même fichier, livré à côté de l'application (icône de la barre des tâches et des raccourcis) ;
//  - src/renderer/public/icon.png (256) : fenêtre et notifications ;
//  - build/icon-1024.png : image du statut Discord (à déposer sur le portail développeur de Discord) ;
//  - build/installerSidebar.bmp, build/installerHeader.bmp : assistant d'installation ;
//  - docs/logo.png, docs/banniere.png, docs/banniere-carree.png : bannières (README, réseaux, serveur Discord).
// Usage : npm run icon
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const load = (rel) => {
  const code = esbuild.buildSync({ entryPoints: [path.join(root, rel)], bundle: true, format: 'cjs', platform: 'node', write: false }).outputFiles[0].text;
  const mod = { exports: {} };
  new Function('module', 'exports', code)(mod, mod.exports);
  return mod.exports;
};
const { appIconSvg, logoSvg, wordmarkSvg } = load('src/shared/logo.ts');
const { facetSvg } = load('src/shared/facets.ts');

const font = (p) => fs.readFileSync(path.join(root, 'node_modules/@fontsource-variable', p)).toString('base64');
const inter = font('inter/files/inter-latin-wght-normal.woff2');

// Une seule fenêtre hors écran pour tous les rendus (en recréer une par image échoue au chargement).
// Windows limite sa hauteur à celle de l'écran : les grandes images sont rendues par bandes de 512 px.
const BAND = 512;
let win;
async function bitmap(html, width, height) {
  const full = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += BAND) {
    const h = Math.min(BAND, height - y);
    (await renderBand(html, width, h, y)).toBitmap().copy(full, y * width * 4, 0, width * h * 4);
  }
  return full; // BGRA prémultiplié
}
const render = async (html, width, height) => nativeImage.createFromBitmap(await bitmap(html, width, height), { width, height }).toPNG();

async function renderBand(html, width, height, offsetY) {
  win ??= new BrowserWindow({ width: 1600, height: BAND, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  const page = `<html><head><style>@font-face{font-family:Inter;src:url(data:font/woff2;base64,${inter}) format('woff2');font-weight:100 900}
    html,body{margin:0;background:transparent;overflow:hidden}svg{display:block}</style></head><body><div style="margin-top:-${offsetY}px">${html}</div></body></html>`;
  // fichier temporaire : une URL data: aussi longue (police intégrée) n'est pas toujours acceptée
  const tmp = path.join(require('node:os').tmpdir(), `lithavo-icon-${process.pid}.html`);
  fs.writeFileSync(tmp, page);
  await win.loadFile(tmp);
  fs.rmSync(tmp, { force: true });
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
  await new Promise((r) => setTimeout(r, 350));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width, height });
  return img.resize({ width, height });
}

function write(rel, data) {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
  console.log('écrit :', rel, `(${Math.round(data.length / 1024)} Ko)`);
}

/** Fichier .ico : chaque taille en PNG (pris en charge depuis Windows Vista). */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let off = head.length;
  images.forEach(({ size, png }, i) => {
    const o = 6 + i * 16;
    head[o] = size === 256 ? 0 : size;
    head[o + 1] = size === 256 ? 0 : size;
    head.writeUInt16LE(1, o + 4);
    head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(png.length, o + 8);
    head.writeUInt32LE(off, o + 12);
    off += png.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.png)]);
}

/** BMP 24 bits (seul format accepté par l'assistant NSIS). */
function bmp(bgra, w, h) {
  const row = Math.ceil((w * 3) / 4) * 4;
  const out = Buffer.alloc(54 + row * h);
  out.write('BM');
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(w, 18);
  out.writeInt32LE(h, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const s = ((h - 1 - y) * w + x) * 4;
      bgra.copy(out, 54 + y * row + x * 3, s, s + 3);
    }
  return out;
}

const banner = (W, H, { logo, word, tag, pad, seed = 11, radius = 0, vein = 0.74, cell = 96, stack = false }) => `
  <div style="position:relative;width:${W}px;height:${H}px;overflow:hidden;border-radius:${radius}px;background:#0a0d14;font-family:Inter;color:#eef3fb">
    <div style="position:absolute;inset:0">${facetSvg({ width: W, height: H, seed, cell, vein, spread: stack ? 0.55 : 0.36, glow: 1 })}</div>
    <div style="position:absolute;inset:0;background:${stack ? 'radial-gradient(70% 55% at 50% 50%, rgba(8,11,17,.9), rgba(8,11,17,.25))' : 'linear-gradient(90deg, rgba(8,11,17,.97) 0%, rgba(8,11,17,.8) 44%, rgba(8,11,17,0) 74%)'}"></div>
    <div style="position:absolute;inset:0;display:flex;${stack ? 'flex-direction:column;justify-content:center;text-align:center' : ''};align-items:center;gap:${Math.round(logo * (stack ? 0.16 : 0.22))}px;padding:0 ${pad}px">
      ${logoSvg(logo, 'color', `b${W}`)}
      <div>${wordmarkSvg(word, '#f4f8ff')}
      <div style="margin-top:${Math.round(word * 0.42)}px;font-size:${tag}px;font-weight:500;color:#a9b6cc;letter-spacing:.005em">Launcher pour Minecraft: Java Edition</div></div>
    </div>
  </div>`;

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  write('build/icon.svg', Buffer.from(appIconSvg(512)));
  write('build/icon.png', await render(appIconSvg(512), 512, 512));
  write('src/renderer/public/icon.png', await render(appIconSvg(256), 256, 256));
  write('build/icon-1024.png', await render(appIconSvg(1024), 1024, 1024));
  // petites tailles rendues en grand puis réduites : bords plus nets qu'un rendu direct
  const sizes = [];
  for (const size of [16, 20, 24, 32, 40, 48, 64, 128, 256]) {
    const big = nativeImage.createFromBuffer(await render(appIconSvg(512), 512, 512));
    sizes.push({ size, png: big.resize({ width: size, height: size, quality: 'best' }).toPNG() });
  }
  const icon = ico(sizes);
  write('build/icon.ico', icon);
  write('resources/icon.ico', icon);

  write('docs/logo.png', await render(banner(1200, 320, { logo: 190, word: 84, tag: 25, pad: 70, radius: 24 }), 1200, 320));
  write('docs/banniere.png', await render(banner(1500, 500, { logo: 250, word: 112, tag: 32, pad: 100, seed: 23, cell: 112 }), 1500, 500));
  write('docs/banniere-carree.png', await render(banner(1080, 1080, { logo: 330, word: 130, tag: 36, pad: 90, seed: 31, cell: 120, stack: true, vein: 0.5 }), 1080, 1080));

  // assistant d'installation
  const side = `<div style="position:relative;width:164px;height:314px;overflow:hidden;background:#0a0d14">${facetSvg({ width: 164, height: 314, seed: 5, cell: 46, vein: 0.6, spread: 0.7 })}
    <div style="position:absolute;inset:0;background:linear-gradient(180deg, rgba(8,11,17,.35), rgba(8,11,17,.9) 46%, rgba(8,11,17,.5))"></div>
    <div style="position:absolute;left:0;right:0;top:92px;display:flex;flex-direction:column;align-items:center;gap:14px">${logoSvg(72, 'color', 'is')}${wordmarkSvg(19, '#f4f8ff')}</div></div>`;
  write('build/installerSidebar.bmp', bmp(await bitmap(side, 164, 314), 164, 314));
  const header = `<div style="width:150px;height:57px;background:#fff;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-right:12px;box-sizing:border-box">${logoSvg(34, 'color', 'ih')}${wordmarkSvg(13, '#0a0d14')}</div>`;
  write('build/installerHeader.bmp', bmp(await bitmap(header, 150, 57), 150, 57));
  app.quit();
});
