// Exporte en JSON les données de src/shared utiles au moteur Rust (src-tauri/gen/), pour qu'elles ne soient jamais
// recopiées à la main : traductions, boutique, émotes, noms des objets, notes de version… Les fonctions de ces
// fichiers sont réécrites en Rust ; seules les valeurs (et les textes, dans les deux langues) sont exportées.
import { build } from 'esbuild';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const out = path.resolve('src-tauri/gen');
const tmp = path.resolve('dist-test/donnees-rust');
mkdirSync(out, { recursive: true });
mkdirSync(tmp, { recursive: true });
const require = createRequire(import.meta.url);

/** Charge un fichier de src/shared (TypeScript) tel que le reste du code le voit. */
async function load(name) {
  const file = path.join(tmp, `${name}.cjs`);
  await build({ entryPoints: [`src/shared/${name}.ts`], bundle: true, platform: 'node', format: 'cjs', outfile: file, logLevel: 'error' });
  delete require.cache[file];
  return require(file);
}

/** Valeurs exportées d'un module (les fonctions sont laissées de côté). */
function values(mod) {
  return Object.fromEntries(Object.entries(mod).filter(([, v]) => typeof v !== 'function'));
}

const replacer = (_k, v) => {
  if (v instanceof RegExp) return { regex: v.source, flags: v.flags };
  if (v instanceof Map) return Object.fromEntries(v);
  if (v instanceof Set) return [...v];
  return v;
};

function write(name, data) {
  writeFileSync(path.join(out, `${name}.json`), JSON.stringify(data, replacer, 1));
  console.log(`src-tauri/gen/${name}.json`);
}

const i18n = await load('i18n');
const en = await load('i18n-en');
const fr = (s) => s;
const tren = (s) => i18n.translate('en', s);
write('i18n-en', en.EN);

for (const name of ['shop', 'emotes', 'experiments', 'weekly', 'cosmetics', 'logo', 'role-badges', 'companion', 'models']) {
  write(name, values(await load(name)));
}

// Modèles des objets (src/shared/items) : construits par du code, exportés tout calculés, avec le placement de leurs
// textures (packModel) et leur point le plus haut (modelTop), pour que le moteur dessine exactement les mêmes.
{
  const models = await load('models');
  const sets = { hat: (await load('items/hats')).HATS, companion: (await load('items/companions')).COMPANIONS };
  const worn = await load('items/worn');
  Object.assign(sets, { halo: worn.HALOS, back: worn.BACKS, face: worn.FACES });
  const ex = await load('items/exclusifs');
  const role = { ...ex.PARTNER_MODELS, ...ex.BETA_MODELS };
  const all = {};
  const put = (key, def) => {
    const pack = models.packModel(def);
    all[key] = { def, pack: { size: pack.size, uv: pack.uv, regions: pack.regions.map((r) => ({ box: r.box, u: r.u, v: r.v })) }, top: models.modelTop(def) };
  };
  for (const [slot, set] of Object.entries(sets)) for (const [style, def] of Object.entries(set)) put(`${slot}:${style}`, def);
  // objets réservés aux rôles : prioritaires (modelOf)
  for (const [key, def] of Object.entries(role)) put(key, def);
  write('model-defs', all);
}

const names = await load('names');
write('names', { fr: names.itemNames(fr), en: names.itemNames(tren) });
const changelog = await load('changelog');
write('changelog', { fr: changelog.releases(fr), en: changelog.releases(tren) });
const badges = await load('role-badges');
write('role-names', Object.fromEntries(['fr', 'en'].map((l) => [l, Object.fromEntries(['admin', 'partner', 'beta'].map((r) => [r, badges.roleName(r, l === 'fr' ? fr : tren)]))])));

rmSync(tmp, { recursive: true, force: true });
