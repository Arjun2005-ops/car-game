// One small API over two transports: the rooms built into a published Claude page, or this game's own WebSocket server.
// Each player publishes one state object; everybody in the room sees everybody's latest.
const wait = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
export const okCode = s => /^[A-Z]{4}$/.test(s);
export const newCode = () => { const A = 'ABCDEFGHJKLMNPRSTUVWXYZ', r = crypto.getRandomValues(new Uint8Array(4)); return [...r].map(v => A[v % A.length]).join(''); };

class PageRoom {
  constructor(r) { this.r = r; }
  set(patch) { this.r.presence(patch).catch(() => {}); }
  peers() { return this.r.peers().filter(p => p.kind === 'viewer').map(p => ({ id: p.peer, me: p.sameTab, data: p.presence })); }
  leave() { this.r.leave?.().catch(() => {}); }
}
class WsRoom {
  constructor(net, name) { this.net = net; this.name = name; this.map = new Map(); this.mine = {}; }
  set(patch) { for (const k in patch) if (patch[k] === null) delete this.mine[k]; else this.mine[k] = patch[k]; this.net.send({ r: this.name, p: patch }); }
  peers() { const a = [{ id: this.net.id, me: true, data: this.mine }]; for (const [id, data] of this.map) a.push({ id, me: false, data }); return a; }
  leave() { this.net.send({ l: this.name }); this.net.rooms.delete(this.name); }
}
export class Net {
  constructor() { this.mode = null; this.rooms = new Map(); this.info = null; }
  async init() {
    if (window.claude?.use) {
      const room = await wait(window.claude.use('room').catch(() => null), 15000);
      if (room) { for (let i = 0; i < 40 && !room.connected(); i++) await new Promise(r => setTimeout(r, 150)); if (room.connected()) { this.room = room; this.mode = 'page'; this.lobby = new PageRoom(room); return this.mode; } }
      if (!/^(localhost|127\.|\[::1\])/.test(location.hostname)) return null;
    }
    if (!/^http/.test(location.protocol)) return null;
    try { const r = await wait(fetch('/info', { cache: 'no-store' }), 4000); if (!r?.ok) return null; this.info = await r.json(); if (!this.info?.frostline) return null; await this.connect(); this.mode = 'ws'; this.lobby = await this.join('lobby', true); } catch { this.mode = null; }
    return this.mode;
  }
  connect() {
    return new Promise((res, rej) => {
      const ws = this.ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/ws'); const t = setTimeout(() => rej(new Error('timeout')), 6000);
      ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; }
        if (m.hi) { this.id = m.hi; clearTimeout(t); for (const r of this.rooms.values()) { r.map.clear(); this.send({ j: r.name }); this.send({ r: r.name, p: r.mine }); } res(); return; }
        const r = this.rooms.get(m.r); if (!r) return; if (m.x) r.map.delete(m.x); if (m.full) { r.full = true; } if (m.ok) r.ok = true; if (m.u) for (const id in m.u) { const d = { ...(r.map.get(id) || {}) }; for (const k in m.u[id]) if (m.u[id][k] === null) delete d[k]; else d[k] = m.u[id][k]; r.map.set(id, d); } };
      ws.onclose = () => { this.down = true; if (this.mode === 'ws') setTimeout(() => this.connect().then(() => { this.down = false; }).catch(() => {}), 1200); }; ws.onerror = () => rej(new Error('socket'));
    });
  }
  send(o) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(o)); }
  async join(name, isLobby) {
    if (this.mode === 'page') return new PageRoom(await this.room.join('rally-' + name.toLowerCase()));
    const key = isLobby ? name : 'rally-' + name.toLowerCase(), r = new WsRoom(this, key); this.rooms.set(key, r); this.send({ j: key }); for (let i = 0; i < 40 && !r.ok && !r.full; i++) await new Promise(q => setTimeout(q, 50)); if (r.full) { this.rooms.delete(key); throw new Error('full'); } if (!r.ok) { this.rooms.delete(key); throw new Error('offline'); } return r;
  }
}
