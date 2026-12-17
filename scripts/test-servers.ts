// Tests sans jeu : NBT, servers.dat, ping (serveurs simulés + un serveur public facultatif), IPC Discord simulé.
//   LITHAVO_ROOT=<dossier de test> node dist-test/test-servers.js [level.dat réel] [serveur public]
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import { setRoot } from '../src/main/util';
import { loadSettings } from '../src/main/settings';
import { createInstance, deleteInstance, gameDirOf, loadInstances } from '../src/main/instances';
import { readNbt, writeNbt } from '../src/main/content/nbt';
import { addServer, editServer, listServers, moveServer, motdParts, parseAddress, pingServer, removeServer } from '../src/main/content/servers';
import { DiscordIpc } from '../src/main/discord';

const root = process.env.LITHAVO_ROOT;
if (!root) throw new Error('LITHAVO_ROOT requis');
setRoot(root);
let failures = 0;
function check(name: string, ok: boolean, info = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${name}${info ? ` — ${info}` : ''}`);
}

function varInt(n: number) {
  const out: number[] = [];
  let v = n >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return Buffer.from(out);
}
const pkt = (id: number, body: Buffer) => {
  const b = Buffer.concat([varInt(id), body]);
  return Buffer.concat([varInt(b.length), b]);
};

/** Serveur de statut minimal (protocole moderne) qui enregistre la poignée de main reçue. */
function fakeModern(status: object, opts: { pong?: boolean } = {}) {
  const seen: Buffer[] = [];
  const srv = net.createServer((s) => {
    let buf = Buffer.alloc(0);
    let step = 0;
    s.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      seen.push(d);
      // Poignée de main + requête de statut reçues ensemble ou séparément : on répond dès la 2e trame
      const frames: Buffer[] = [];
      let p = 0;
      for (;;) {
        let len = 0, shift = 0, q = p;
        while (q < buf.length) { const b = buf[q++]; len |= (b & 0x7f) << shift; shift += 7; if (!(b & 0x80)) break; }
        if (q > buf.length || q + len > buf.length || q === p) break;
        frames.push(buf.subarray(q, q + len));
        p = q + len;
      }
      buf = buf.subarray(p);
      for (const f of frames) {
        step++;
        if (step === 2) {
          const json = Buffer.from(JSON.stringify(status), 'utf8');
          s.write(pkt(0, Buffer.concat([varInt(json.length), json])));
        } else if (step === 3 && f[0] === 0x01) {
          if (opts.pong !== false) s.write(pkt(1, f.subarray(1)));
          else s.end();
        }
      }
    });
    s.on('error', () => {});
  });
  return new Promise<{ port: number; close: () => void; seen: Buffer[] }>((r) => srv.listen(0, '127.0.0.1', () => r({ port: (srv.address() as net.AddressInfo).port, close: () => srv.close(), seen })));
}

function fakeLegacy() {
  const srv = net.createServer((s) => {
    s.once('data', (d: Buffer) => {
      if (d[0] !== 0xfe) return s.destroy();
      const text = ['§1', '78', '1.6.4', 'Vieux §aserveur', '3', '20'].join('\0');
      const le = Buffer.from(text, 'utf16le');
      const be = Buffer.alloc(le.length);
      for (let i = 0; i < le.length; i += 2) { be[i] = le[i + 1]; be[i + 1] = le[i]; }
      const head = Buffer.alloc(3);
      head[0] = 0xff;
      head.writeUInt16BE(text.length, 1);
      s.end(Buffer.concat([head, be]));
    });
    s.on('error', () => {});
  });
  return new Promise<{ port: number; close: () => void }>((r) => srv.listen(0, '127.0.0.1', () => r({ port: (srv.address() as net.AddressInfo).port, close: () => srv.close() })));
}

/** Faux client Discord : tube nommé discord-ipc-0 qui parle le protocole IPC. */
function fakeDiscord(validId: string) {
  const received: any[] = [];
  const pipe = '\\\\?\\pipe\\discord-ipc-0';
  const frame = (op: number, obj: unknown) => {
    const body = Buffer.from(JSON.stringify(obj));
    const h = Buffer.alloc(8);
    h.writeInt32LE(op, 0);
    h.writeInt32LE(body.length, 4);
    return Buffer.concat([h, body]);
  };
  const srv = net.createServer((s) => {
    let buf = Buffer.alloc(0);
    s.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8) {
        const op = buf.readInt32LE(0);
        const len = buf.readInt32LE(4);
        if (buf.length < 8 + len) return;
        const msg = JSON.parse(buf.toString('utf8', 8, 8 + len));
        buf = buf.subarray(8 + len);
        received.push({ op, msg });
        if (op === 0) {
          if (msg.client_id !== validId) {
            s.end(frame(2, { code: 4000, message: 'Invalid Client ID' }));
            return;
          }
          s.write(frame(1, { cmd: 'DISPATCH', evt: 'READY', data: { v: 1, user: { username: 'testeur', global_name: 'Testeur' } } }));
        } else if (op === 1) {
          s.write(frame(1, { cmd: msg.cmd, evt: null, nonce: msg.nonce, data: msg.args.activity }));
        }
      }
    });
    s.on('error', () => {});
  });
  return new Promise<{ received: any[]; close: () => void }>((r, j) => {
    srv.once('error', j);
    srv.listen(pipe, () => r({ received, close: () => srv.close() }));
  });
}

async function main() {
  const [levelDat, publicServer] = process.argv.slice(2);

  // ---- NBT : aller-retour identique sur un vrai fichier du jeu
  if (levelDat) {
    const raw = await fsp.readFile(levelDat);
    const { root: r, name, gzip } = readNbt(raw);
    const again = writeNbt(r, { name, gzip: false });
    check('NBT : level.dat relu et réécrit à l’identique', again.equals(zlib.gunzipSync(raw)), `${again.length} octets, gzip=${gzip}`);
    const data = r.get('Data');
    check('NBT : champ LevelName lisible', data?.t === 10 && (data.v.get('LevelName') as any)?.v !== undefined, String((data as any)?.v.get('LevelName')?.v));
  }
  // chaînes « UTF-8 modifié » : caractère nul et emoji
  const m = new Map();
  m.set('s', { t: 8, v: 'a\u0000b é 🎮' });
  const rt = readNbt(writeNbt(m)).root.get('s') as any;
  check('NBT : UTF-8 modifié (nul, accents, emoji)', rt.v === 'a\u0000b é 🎮');

  // ---- servers.dat
  await loadSettings();
  await loadInstances();
  const inst = await createInstance({ name: `Test serveurs ${Date.now()}`, gameVersion: '1.21.1', loader: 'vanilla', install: false } as any);
  try {
    check('liste vide sans servers.dat', (await listServers(inst.id)).length === 0);
    await addServer(inst.id, { name: 'Local', ip: 'localhost' });
    await addServer(inst.id, { name: 'Serveur é 🎮', ip: 'play.exemple.fr:25570' });
    await addServer(inst.id, { name: 'Trois', ip: '[::1]:25565' });
    // champ inconnu ajouté « par le jeu » : doit survivre aux modifications
    const file = path.join(gameDirOf(inst.id), 'servers.dat');
    const d = readNbt(await fsp.readFile(file));
    ((d.root.get('servers') as any).v[0].v as Map<string, any>).set('acceptTextures', { t: 1, v: 1 });
    ((d.root.get('servers') as any).v[0].v as Map<string, any>).set('icon', { t: 8, v: Buffer.from('png').toString('base64') });
    await fsp.writeFile(file, writeNbt(d.root));
    await moveServer(inst.id, 0, 2);
    await editServer(inst.id, 0, { name: 'Serveur renommé', ip: 'play.exemple.fr:25570' });
    await removeServer(inst.id, 1);
    const l = await listServers(inst.id);
    check('ajout / déplacement / modification / retrait', l.map((s) => s.name).join('|') === 'Serveur renommé|Local', l.map((s) => `${s.name}@${s.ip}`).join(', '));
    const kept = readNbt(await fsp.readFile(file));
    const local = (kept.root.get('servers') as any).v[1].v as Map<string, any>;
    check('champs inconnus conservés (acceptTextures, icône)', local.get('acceptTextures')?.v === 1 && !!l[1].icon);
    check('copie de sécurité servers.dat_old', !!(await fsp.stat(file + '_old').catch(() => null)));
    let refused = false;
    try {
      await addServer(inst.id, { name: 'x', ip: 'bad address' });
    } catch {
      refused = true;
    }
    check('adresse invalide refusée', refused);
  } finally {
    await deleteInstance(inst.id).catch(() => {});
  }

  // ---- adresses
  const a1 = parseAddress('[2001:db8::1]:25570');
  const a2 = parseAddress('2001:db8::1');
  const a3 = parseAddress('mc.exemple.fr');
  check('analyse des adresses', a1.host === '2001:db8::1' && a1.port === 25570 && a2.port === 25565 && !a2.explicitPort && a3.port === 25565 && !a3.explicitPort);

  // ---- MOTD
  const parts = motdParts({ text: '', extra: [{ text: 'Lithavo ', color: 'gold', bold: true }, '§bAqua §lgras', { text: 'hex', color: '#123456' }] });
  check(
    'MOTD : composants JSON, codes § et couleurs hexadécimales',
    parts[0].text === 'Lithavo ' && parts[0].color === '#ffaa00' && parts[0].bold === true && parts.some((p) => p.text === 'Aqua ' && p.color === '#55ffff') && parts.some((p) => p.color === '#123456'),
    JSON.stringify(parts),
  );

  // ---- ping : serveur moderne simulé
  const fav = 'data:image/png;base64,iVBORw0KGgo=';
  const fm = await fakeModern({ version: { name: 'Paper 1.21.1', protocol: 767 }, players: { online: 7, max: 50, sample: [{ name: '§aAlex', id: '0' }] }, description: { text: 'Bienvenue §6!' }, favicon: fav });
  const st = await pingServer(`127.0.0.1:${fm.port}`);
  check('ping moderne : en ligne, version, joueurs, MOTD, icône', st.online && st.version === 'Paper 1.21.1' && st.players?.online === 7 && st.players.sample?.[0] === 'Alex' && st.favicon === fav && !!st.motd?.length, JSON.stringify({ ...st, favicon: !!st.favicon }));
  check('ping moderne : latence mesurée', typeof st.latency === 'number' && st.latency >= 0, `${st.latency} ms`);
  const hs = Buffer.concat(fm.seen);
  check('poignée de main : adresse et état « statut »', hs.includes(Buffer.from('127.0.0.1')) && hs[hs.indexOf(Buffer.from('127.0.0.1')) + 9 + 2] === 1);
  fm.close();
  const fm2 = await fakeModern({ version: { name: '1.20.4', protocol: 765 }, players: { online: 0, max: 10 }, description: 'Simple' }, { pong: false });
  const st2 = await pingServer(`127.0.0.1:${fm2.port}`);
  check('serveur qui ferme sans pong : statut quand même', st2.online && st2.motd?.[0]?.text === 'Simple');
  fm2.close();

  // ---- ping : ancien protocole (1.4 – 1.6)
  const fl = await fakeLegacy();
  const st3 = await pingServer(`127.0.0.1:${fl.port}`);
  check('ancien protocole (1.6)', st3.online && !!st3.legacy && st3.version === '1.6.4' && st3.players?.max === 20, JSON.stringify(st3));
  fl.close();

  // ---- hors ligne
  const dead = await pingServer('127.0.0.1:1', 2000);
  check('serveur fermé : hors ligne avec message', !dead.online && !!dead.error, dead.error);

  // ---- serveur public réel (facultatif)
  if (publicServer) {
    const t0 = Date.now();
    const pub = await pingServer(publicServer, 8000);
    check(`serveur public ${publicServer}`, pub.online && !!pub.version, `${pub.version} · ${pub.players?.online}/${pub.players?.max} · ${pub.latency} ms · MOTD ${JSON.stringify((pub.motd || []).map((p) => p.text).join('')).slice(0, 80)} · ${Date.now() - t0} ms`);
  }

  // ---- Discord (IPC simulé)
  const fd = await fakeDiscord('123456789012345678');
  const c = new DiscordIpc();
  const user = await c.connect('123456789012345678');
  check('Discord : poignée de main et READY', user.username === 'testeur');
  const echo = await c.setActivity({ details: 'Mon instance', state: 'Minecraft 1.21.1 · Fabric', timestamps: { start: 1 } });
  const sent = fd.received.find((x) => x.msg?.cmd === 'SET_ACTIVITY');
  check('Discord : SET_ACTIVITY envoyé avec le PID', sent?.msg.args.pid === process.pid && sent.msg.args.activity.details === 'Mon instance' && echo?.details === 'Mon instance');
  c.close();
  const c2 = new DiscordIpc();
  let msg = '';
  try {
    await c2.connect('999999999999999999');
  } catch (e: any) {
    msg = e.message;
  }
  check('Discord : identifiant refusé → message clair', /refusé/.test(msg), msg);
  fd.close();
  const c3 = new DiscordIpc();
  let msg3 = '';
  try {
    await c3.connect('123456789012345678', 1500);
  } catch (e: any) {
    msg3 = e.message;
  }
  check('Discord fermé → message clair', /pas ouvert/.test(msg3), msg3);

  console.log(failures ? `\n${failures} échec(s)` : '\nTout est bon.');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
