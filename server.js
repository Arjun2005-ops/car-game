// Frostline Rally: serves the game and relays players' states between friends.
//   npm start         play on this computer and on your Wi-Fi
//   npm run online    also open a public link for friends anywhere
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT) || 8080, ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.css': 'text/css', '.woff2': 'font/woff2', '.jpg': 'image/jpeg' };
const lan = () => Object.values(networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => `http://${a.address}:${PORT}`);
let publicUrl = process.env.RENDER_EXTERNAL_URL || null;

const server = http.createServer(async (req, res) => {
  let url; try { url = decodeURIComponent((req.url || '/').split('?')[0]); if (url.includes('\0')) throw 0; } catch { res.writeHead(400).end(); return; }
  if (url === '/info') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify({ frostline: 1, lan: lan(), public: publicUrl })); return; }
  const file = path.normalize(path.join(ROOT, url === '/' ? 'index.html' : url));
  if (!file.startsWith(ROOT + path.sep) || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(403).end(); return; }
  try { const body = await readFile(file); res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' }); res.end(req.method === 'HEAD' ? undefined : body); }
  catch { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); }
});
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. Try another one, for example: PORT=8090 npm start` : e.message); process.exit(1); });
server.on('clientError', (e, s) => s.destroy());

// ---- rooms: room name -> Map(player -> latest state) ----------------------
const rooms = new Map(), NAME = /^[a-z0-9][a-z0-9-]{0,30}$/, wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8192 });
const send = (c, o) => { if (c.readyState === 1 && c.bufferedAmount < 262144) c.send(JSON.stringify(o)); };
const cast = (name, from, o) => { const r = rooms.get(name); if (!r) return; const s = JSON.stringify(o); for (const c of r.keys()) if (c !== from && c.readyState === 1 && c.bufferedAmount < 262144) c.send(s); };
function leave(c, name) { const r = rooms.get(name); if (!r || !r.delete(c)) return; c.in.delete(name); if (!r.size) rooms.delete(name); else cast(name, c, { r: name, x: c.id }); }

wss.on('connection', c => {
  c.id = randomBytes(6).toString('hex'); c.in = new Set(); c.alive = true; c.budget = 200; c._socket?.setNoDelay?.(true); send(c, { hi: c.id });
  c.on('pong', () => { c.alive = true; });
  c.on('error', () => {});
  c.on('message', raw => {
    if (--c.budget < 0) return; let m; try { m = JSON.parse(raw); } catch { return; } if (!m || typeof m !== 'object') return;
    if (typeof m.j === 'string') {
      const n = m.j; if (!NAME.test(n) || c.in.size > 4) return; let r = rooms.get(n); if (!r) { if (rooms.size > 500) return; rooms.set(n, r = new Map()); }
      if (n !== 'lobby' && r.size >= 8 && !r.has(c)) { send(c, { r: n, full: 1 }); return; }
      const u = {}; for (const [o, d] of r) if (o !== c) u[o.id] = d; r.set(c, r.get(c) || {}); c.in.add(n); send(c, { r: n, ok: 1, u });
    } else if (typeof m.l === 'string') leave(c, m.l);
    else if (typeof m.r === 'string' && c.in.has(m.r) && m.p && typeof m.p === 'object' && !Array.isArray(m.p)) {
      const d = rooms.get(m.r).get(c), p = {}; for (const k of Object.keys(m.p).slice(0, 16)) { if (!/^[a-z]{1,8}$/.test(k)) continue; p[k] = m.p[k]; if (m.p[k] === null) delete d[k]; else d[k] = m.p[k]; }
      cast(m.r, c, { r: m.r, u: { [c.id]: p } });
    }
  });
  c.on('close', () => { for (const n of [...c.in]) leave(c, n); });
});
setInterval(() => { for (const c of wss.clients) c.budget = Math.min(200, c.budget + 60); }, 1000);
setInterval(() => { for (const c of wss.clients) { if (!c.alive) { c.terminate(); continue; } c.alive = false; c.ping(); } }, 15000);

server.listen(PORT, () => {
  console.log(`\n  FROSTLINE RALLY\n\n  Play here:          http://localhost:${PORT}`); for (const u of lan()) console.log(`  Same Wi-Fi:         ${u}`);
  if (process.argv.includes('--online')) tunnel(); else console.log('  Friends elsewhere:  stop this and run  npm run online\n');
});

// Public link through a free Cloudflare quick tunnel (no account needed). Only this game is exposed, and only while it runs.
function tunnel() {
  console.log('  Friends elsewhere:  opening a public link, first time can take a minute...\n');
  const win = process.platform === 'win32', t = spawn(win ? 'npx.cmd' : 'npx', ['-y', 'cloudflared@0.7.3', 'tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`], { shell: win }); let log = '';
  const read = b => { log = (log + b).slice(-4000); const m = !publicUrl && log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/); if (m) { publicUrl = m[0]; console.log(`  Friends elsewhere:  ${publicUrl}\n  The link works until you close this window.\n`); } };
  t.stdout.on('data', read); t.stderr.on('data', read); t.on('error', e => console.log('  Could not start the tunnel: ' + e.message)); t.on('exit', c => { publicUrl = null; if (c) console.log('  The tunnel stopped. Same Wi-Fi still works.\n' + log.split('\n').slice(-4).join('\n')); }); for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { t.kill(); process.exit(0); });
}
