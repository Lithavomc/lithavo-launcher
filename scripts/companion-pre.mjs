// Prépare les sources du mod compagnon pour une version de Minecraft : lignes « //#if MC >= 12105 », « //#elif … »,
// « //#else » et « //#endif ». MC : 1.16.5 → 11605, 1.21.11 → 12111, 26.1 → 260100.
import fs from 'node:fs';
import path from 'node:path';

export function mcNumber(v) {
  const [a, b = 0, c = 0] = v.split('.').map(Number);
  return a * 10000 + b * 100 + c;
}

/** Java utilisé par cette version du jeu. */
export const javaFor = (mc) => (mc >= 260000 ? 25 : mc >= 12005 ? 21 : mc >= 11800 ? 17 : mc >= 11700 ? 16 : 8);

function test(expression, mc, where) {
  if (!/^(MC|\d+|[<>=!]=?|&&|\|\||[()\s])+$/.test(expression)) throw new Error(`${where} : condition illisible « ${expression} »`);
  return !!new Function('MC', `return (${expression})`)(mc);
}

export function preprocess(text, mc, where = '') {
  const out = [];
  const stack = []; // { on, done, parent }
  const active = () => !stack.length || stack[stack.length - 1].on;
  for (const line of text.split(/\r?\n/)) {
    const d = /^\s*\/\/#(if|elif|else|endif)\b(.*)$/.exec(line);
    if (!d) {
      if (active()) out.push(line);
      continue;
    }
    const top = stack[stack.length - 1];
    if (d[1] === 'if') {
      const parent = active();
      const on = parent && test(d[2], mc, where);
      stack.push({ on, done: on, parent });
    } else if (!top) throw new Error(`${where} : //#${d[1]} sans //#if`);
    else if (d[1] === 'endif') stack.pop();
    else {
      const on = top.parent && !top.done && (d[1] === 'else' || test(d[2], mc, where));
      top.on = on;
      top.done = top.done || on;
    }
  }
  if (stack.length) throw new Error(`${where} : //#endif manquant`);
  return out.join('\n');
}

/** Recopie les dossiers de sources dans `out`, sans les fichiers vides pour cette version. Rend la liste des fichiers. */
export function prepare(dirs, out, mc) {
  fs.rmSync(out, { recursive: true, force: true });
  const files = [];
  const walk = (root, rel) => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name);
      if (e.isDirectory()) walk(root, r);
      else if (e.name.endsWith('.java')) {
        const text = preprocess(fs.readFileSync(path.join(root, r), 'utf8'), mc, r);
        if (!text.trim()) continue;
        fs.mkdirSync(path.dirname(path.join(out, r)), { recursive: true });
        fs.writeFileSync(path.join(out, r), text);
        files.push(r.replaceAll('\\', '/'));
      }
    }
  };
  for (const d of dirs) if (fs.existsSync(d)) walk(d, '');
  return files;
}
