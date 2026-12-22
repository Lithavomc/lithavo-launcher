// Compile l'agent Java (agent/src) en resources/lithavo-agent.jar.
// Nécessite un JDK (javac + jar), version 11 ou plus récente : le bytecode produit cible Java 8,
// pour fonctionner avec toutes les versions de Minecraft.
// Usage : node scripts/build-agent.mjs [--jdk=C:\chemin\vers\jdk]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = process.argv.find((a) => a.startsWith('--jdk='));
const home = arg ? arg.slice(6) : process.env.JAVA_HOME || '';
const exe = (name) => (home ? path.join(home, 'bin', name + (process.platform === 'win32' ? '.exe' : '')) : name);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'agent', 'src');
const out = path.join(root, 'agent', 'build');
const classes = path.join(out, 'classes');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(classes, { recursive: true });

const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith('.java')) files.push(p);
  }
})(src);

execFileSync(exe('javac'), ['--release', '8', '-encoding', 'UTF-8', '-Xlint:-options', '-g:none', '-d', classes, ...files], { stdio: 'inherit' });
fs.mkdirSync(path.join(root, 'resources'), { recursive: true });
const jar = path.join(root, 'resources', 'lithavo-agent.jar');
fs.rmSync(jar, { force: true });
execFileSync(exe('jar'), ['--create', '--file', jar, '--manifest', path.join(root, 'agent', 'MANIFEST.MF'), '-C', classes, '.'], { stdio: 'inherit' });
console.log(`Agent compilé : ${path.relative(root, jar)} (${fs.statSync(jar).size} octets)`);
