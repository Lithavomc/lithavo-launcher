// Compile la partie « ancienne » du mod (companion-mod/legacy + src/common) pour Forge 1.7.10 à 1.12.2, sans Gradle :
// le jeu officiel est traduit en noms SRG (ceux que Forge utilise en jeu), et le mod est écrit directement avec eux.
// Tout ce qui est téléchargé (jeu, bibliothèques, Forge, correspondances MCP) reste dans companion-mod/build/legacy.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { mcNumber, prepare } from './companion-pre.mjs';

// Forge 1.7.2 ne démarre pas avec Java 8 (ConcurrentModificationException au tri de ses « tweakers ») : pas de mod
// pour lui, et une instance 1.7.2 sans loader n'est pas lancée avec Forge
/** Version du jeu → Forge utilisé pour compiler. */
export const LEGACY = {
  '1.7.10': '1.7.10-10.13.4.1614-1.7.10',
  '1.8': '1.8-11.14.4.1563',
  '1.8.8': '1.8.8-11.15.0.1655',
  '1.8.9': '1.8.9-11.15.1.2318-1.8.9',
  '1.9': '1.9-12.16.1.1887',
  '1.9.4': '1.9.4-12.17.0.2317-1.9.4',
  '1.10': '1.10-12.18.0.2000-1.10.0',
  '1.10.2': '1.10.2-12.18.3.2511',
  '1.11': '1.11-13.19.1.2189',
  '1.11.2': '1.11.2-13.20.1.2588',
  '1.12': '1.12-14.21.1.2387',
  '1.12.1': '1.12.1-14.22.1.2478',
  '1.12.2': '1.12.2-14.23.5.2859',
};

export const isLegacy = (v) => v in LEGACY;

async function download(url, file) {
  if (fs.existsSync(file)) return file;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} : ${r.status}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.part`, Buffer.from(await r.arrayBuffer()));
  fs.renameSync(`${file}.part`, file);
  return file;
}

const json = async (url, file) => JSON.parse(fs.readFileSync(await download(url, file), 'utf8'));

/** Compile une version ; rend le texte des erreurs, ou '' quand tout va bien. Classes dans build/legacy/<v>/classes. */
export async function compileLegacy({ root, jdk, v, tools, modVersion }) {
  const exe = process.platform === 'win32' ? '.exe' : '';
  const mod = path.join(root, 'companion-mod');
  const cache = path.join(mod, 'build/legacy');
  const dir = path.join(cache, v);
  fs.mkdirSync(dir, { recursive: true });
  const manifest = await json('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', path.join(cache, 'manifest.json'));
  const meta = await json(manifest.versions.find((x) => x.id === v).url, path.join(dir, 'version.json'));
  const game = await download(meta.downloads.client.url, path.join(dir, 'client.jar'));
  const forge = await download(`https://maven.minecraftforge.net/net/minecraftforge/forge/${LEGACY[v]}/forge-${LEGACY[v]}-universal.jar`, path.join(dir, 'forge.jar'));
  const libs = [];
  for (const l of meta.libraries) {
    const a = l.downloads?.artifact;
    if (a && !/natives|platform|jinput|twitch/.test(a.path)) libs.push(await download(a.url, path.join(cache, 'libs', a.path)));
  }
  const srgJar = path.join(dir, 'srg.jar');
  if (!fs.existsSync(srgJar)) {
    const zip = await download(`https://maven.minecraftforge.net/de/oceanlabs/mcp/mcp/${v}/mcp-${v}-srg.zip`, path.join(dir, 'mcp.zip'));
    execFileSync(path.join(jdk, 'bin', `jar${exe}`), ['xf', zip, 'joined.srg'], { cwd: dir });
    execFileSync(path.join(jdk, 'bin', `java${exe}`), ['-cp', tools.join(path.delimiter), path.join(root, 'scripts/companion/LegacyRemap.java'), game, srgJar, path.join(dir, 'joined.srg'), forge], { encoding: 'utf8' });
  }
  const src = path.join(dir, 'java');
  const files = prepare([path.join(mod, 'src/common/java'), path.join(mod, 'legacy')], src, mcNumber(v));
  for (const f of files) {
    const p = path.join(src, f);
    const text = fs.readFileSync(p, 'utf8');
    if (text.includes('@VERSION@')) fs.writeFileSync(p, text.replaceAll('@VERSION@', modVersion));
  }
  const classes = path.join(dir, 'classes');
  fs.rmSync(classes, { recursive: true, force: true });
  fs.mkdirSync(classes, { recursive: true });
  const r = spawnSync(path.join(jdk, 'bin', `javac${exe}`), ['--release', '8', '-encoding', 'UTF-8', '-proc:none', '-nowarn', '-Xlint:-options', '-Xmaxerrs', '200', '-d', classes, '-cp', [srgJar, ...libs].join(path.delimiter), ...files.map((f) => path.join(src, f))], { encoding: 'utf8' });
  if (r.status === 0) return '';
  fs.rmSync(classes, { recursive: true, force: true });
  return `${r.stdout ?? ''}${r.stderr ?? ''}` || String(r.error);
}
