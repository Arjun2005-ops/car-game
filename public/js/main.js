import * as THREE from '../vendor/three.module.min.js';
import * as K from './track.js';
import { Car, DT, makeWorld, collide, turn } from './physics.js';
import { Driver, LEVELS, RIVALS } from './ai.js';
import * as W from './world.js';
import { CarModel, PAINTS } from './cars.js';
import { FX } from './fx.js';
import { buildMapData } from './bake.js';
import { Spray, makeSnowfall, Trails } from './particles.js';
import { Net, okCode, newCode } from './net.js';
import { MAPS, SURF } from './maps.js';
import { CARS } from './vehicles.js';
import { Sound } from './audio.js';

const $ = id => document.getElementById(id), { clamp, lerp, smooth } = K;
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('fl-' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('fl-' + k, JSON.stringify(v)); } catch {} } };
const tick = () => new Promise(r => setTimeout(r, 0));
const fmt = t => { if (!(t > 0)) return '–'; const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2); };
const ord = n => n + (['th', 'st', 'nd', 'rd'][n % 10 > 3 || (n % 100 > 10 && n % 100 < 14) ? 0 : n % 10]);
const cleanName = s => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069]/g, '').trim().slice(0, 14);
const num = (v, d = 0) => typeof v === 'number' && isFinite(v) ? v : d;

const me = { name: store.get('name', ''), paint: num(store.get('paint', 0)) % PAINTS.length, car: Math.abs(num(store.get('car', 0)) | 0) % CARS.length };
const opt = { laps: clamp(num(store.get('laps', 3)) | 0, 1, 10), rivals: clamp(num(store.get('rivals', 7)) | 0, 0, 7), size: clamp(num(store.get('size', 4)) | 0, 2, 8), ai: clamp(num(store.get('ai', 3)) | 0, 0, 6), level: clamp(num(store.get('level', 1)), 0, 2), map: clamp(num(store.get('map', 0)) | 0, 0, MAPS.length - 1) };
const sound = new Sound(), net = new Net();
let R, scene, cam, fx, sun, T, ter, sc, land, ground, world, lake, terrain, forest, props, spray, flakes, trails;
let G = { state: 'load', t: 0, cars: [], ents: [], me: null, laps: 3 }, room = null, session = null, paused = false, camMode = num(store.get('cam', 0)) % 3, fade = 0, loaded = -1, loading = true;

// ---------------------------------------------------------------- loading
const step = async (t, p) => { $('loadt').textContent = t; $('loadb').style.width = p + '%'; await tick(); await tick(); };
async function load() {
  const cv = $('gl'); R = new THREE.WebGLRenderer({ canvas: cv, antialias: false, powerPreference: 'high-performance', stencil: false }); R.autoClear = false;
  R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap; R.toneMapping = THREE.NoToneMapping; R.setClearColor(0x000000, 1);
  cam = new THREE.PerspectiveCamera(62, 1, .25, 6500); fx = new FX(R); size(); try { await Promise.race([document.fonts.load('italic 900 40px "Barlow Condensed"'), new Promise(r => setTimeout(r, 1500))]); } catch {}
  if (window.claude) document.body.classList.add('page'); if (small) { document.body.classList.add('touch'); touch.used = 1; } buildMenus(); startWorker(); G.state = 'menu'; await loadMap(opt.map); ui('menu'); requestAnimationFrame(loop); connect();
}
// ---- changing map: the menu never leaves the screen. A still of the new track fades in at once, the real one is
// built behind it, then takes over from the same camera position. Visited maps stay in memory and come back instantly.
const small = matchMedia('(pointer: coarse)').matches, KEEP = small ? 1 : MAPS.length, stages = new Map(), dataJobs = new Map(), sleep = ms => new Promise(r => setTimeout(r, ms));
let want = -1, building = null, busy = true, pending = null, worker = null, workerOk = null;
function startWorker() {
  workerOk = new Promise(res => { try { worker = new Worker(new URL('./mapworker.js', import.meta.url), { type: 'module' }); const fail = () => { worker = null; res(false); for (const j of dataJobs.values()) j.done(null); }; worker.onerror = fail; worker.onmessage = e => { if (e.data === 'ready') { res(true); return; } dataJobs.get(MAPS.findIndex(m => m.id === e.data.id))?.done(e.data); }; setTimeout(() => res(false), 5000); } catch { worker = null; res(false); } });
}
function mapData(i) { // arrays for map i from the worker, or null if there is no worker
  let j = dataJobs.get(i); if (!j) { let done; const p = new Promise(r => done = r); j = { p, done }; dataJobs.set(i, j); workerOk.then(ok => { if (ok && worker) worker.postMessage(MAPS[i].id); else done(null); }); } return j.p;
}
const stillSrc = {}, getStill = (i, f = MAPS[i].id + { wide: '', land: '-land', port: '-port' }[layout()]) => stillSrc[f] ||= fetch(`stills/${f}.jpg`).then(r => r.ok ? r.blob() : Promise.reject()).then(b => URL.createObjectURL(b)).catch(() => '');
async function showStill(i) {
  const im = new Image(), box = $('still'), u = MAPS[i].ui; im.alt = ''; im.style.background = `linear-gradient(${u[0]},${u[1]})`; await Promise.race([getStill(i).then(u2 => { if (u2) { im.src = u2; return im.decode().catch(() => {}); } }), sleep(350)]);
  if (want !== i) return; box.append(im); im.getBoundingClientRect(); im.classList.add('on'); const old = [...box.children].slice(0, -1); setTimeout(() => old.forEach(o => o.remove()), 520);
}
function hideStill() { for (const im of $('still').children) { im.classList.remove('on'); setTimeout(() => im.remove(), 900); } }

function loadMap(i) { if (i === want && (building || i === loaded)) return building || Promise.resolve(); want = i; loading = true; if (scene) showStill(i); return building ||= run().finally(() => { building = null; }); }
async function run() {
  const first = !scene, t0 = performance.now(); let st;
  for (;;) {
    const i = want; st = stages.get(i); if (!st) st = await build(i, first); if (!st || want !== i) continue;
    const left = 460 - (performance.now() - t0); if (!first && left > 0) await sleep(left); if (want !== i) continue;   // let the still finish fading in
    const fresh = !st.seen; await activate(st, first); if (want === i) { if (!first && fresh) await sleep(120); break; }
  }
  loaded = st.i; stages.delete(st.i); stages.set(st.i, st); for (const [k, o] of stages) { if (stages.size <= KEEP) break; if (o !== st) { stages.delete(k); dataJobs.delete(k); W.disposeScene(o.scene, o.w); } }
  $('load').classList.add('gone'); fade = first ? 0 : 1; last = 0; busy = loading = false; fx.acc = fx.n = 0; sync(); room?.set({ m: loaded }); setTimeout(hideStill, first ? 0 : 90);
  if (first) setTimeout(() => { for (let k = 0; k < MAPS.length; k++) if (k !== loaded) { getStill(k); if (!small) mapData(k); } }, 1200);
  const f = pending; pending = null; if (f) f();
}
// Build a map without touching the one on show until its numbers are ready. Gives up early if you pick another meanwhile.
async function build(i, first) {
  const M = MAPS[i], pause = async (t, p) => { if (first) await step(t, p); else { await tick(); await sleep(12); } return want === i; };
  if (first) await step('Raising the land', 14); let d = await mapData(i); if (want !== i) return null;
  if (!busy) { await sleep(420); if (want !== i) return null; } busy = true; if (scene) clearRace();
  if (!d) { d = buildMapData(M.id); } K.setMap(M.id); const st = { i, d }; W.applyMap(); W.beginState(); const S = st.scene = new THREE.Scene(); S.fog = new THREE.FogExp2(0x8899bb, .001);
  const T = st.T = d.T; st.ter = d.ter; st.sc = d.sc; ({ land: st.land, ground: st.ground } = K.reviveMapData(d)); st.world = makeWorld(T, d.ter, st.land, st.ground, d.sc.solids);
  const drop = () => { W.disposeScene(S, W.takeState()); if (small) dataJobs.delete(i); return null; };
  W.uploadMaps(d); if (!await pause('Painting the sky', 40)) return drop(); W.makeSky(R, S);
  if (!await pause('Laying the ground', 52)) return drop(); st.terrain = W.makeTerrain(S, d.ter);
  if (!await pause('Placing trees and rocks', 64)) return drop(); st.lake = W.makeLake(S); st.forest = W.makeForest(R, S, d.sc.trees, d.sc.tufts);
  if (!await pause('Dressing the scenery', 76)) return drop(); st.props = W.makeProps(S, T, d.ter, d.sc, st.land);
  const sun = st.sun = new THREE.DirectionalLight(new THREE.Color(...M.sunCol), M.sunI); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); const c = sun.shadow.camera; c.left = c.bottom = -58; c.right = c.top = 58; c.near = 10; c.far = 420; sun.shadow.bias = -.0006; sun.shadow.normalBias = .05; sun.shadow.radius = 2.2; S.add(sun, sun.target);
  st.spray = new Spray(S, st.land); st.flakes = makeSnowfall(S); st.trails = new Trails(S, st.land); st.w = W.takeState(); stages.set(i, st); return st;
}
async function activate(st, first) {
  busy = true; if (scene && scene !== st.scene) { clearRace(); if (sun?.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
  K.setMap(MAPS[st.i].id); W.applyMap(); W.putState(st.w); ({ scene, T, ter, sc, land, ground, world, lake, terrain, forest, props, spray, flakes, trails, sun } = st); fx.look(); camS.a = 0; showroom(true); drawMini();
  if (!st.seen) { if (first) await step('Fuelling the cars', 88); R.setRenderTarget(fx.scene); await Promise.race([R.compileAsync(scene, cam).catch(() => {}), sleep(8000)]); R.setRenderTarget(null); if (first) await step('Warming the tyres', 96); }   // shaders compile in the background too
  if (want !== st.i) return; draw(1 / 60); st.seen = true;
}
// three arrangements: a big screen, a phone on its side, a phone upright. The camera and the menu both follow this.
const layout = () => { const w = innerWidth, h = innerHeight; return w / h < 1.05 ? 'port' : h < 560 || w < 980 ? 'land' : 'wide'; };
function size() { const L = layout(); for (const k of ['port', 'land', 'wide']) document.body.classList.toggle(k, k === L); const w = innerWidth, h = innerHeight, px = Math.min(devicePixelRatio || 1, 1.75, Math.sqrt(2.3e6 / (w * h))); cam.aspect = w / h; cam.updateProjectionMatrix(); fx.resize(w, h, px); }
async function connect() { const m = await net.init(); $('netnote').textContent = m ? '' : 'Online play is off here: open the shared page signed in, or run the localhost version.'; $('host').disabled = $('join').disabled = !m; const h = location.hash.slice(1).toUpperCase(); if (m && okCode(h) && G.state === 'menu') enterRoom(h, false); }

// ---------------------------------------------------------------- race set-up
const COLORS = PAINTS.map(p => p.a);
function clearRace() { for (const e of G.ents) e.model.dispose(scene); trails?.clear(); G.ents = []; G.cars = []; G.me = null; }
function addEntrant(slot, e) { const car = new Car(G.ents.length, e.kind), g = K.gridSlot(T, slot); car.place(world, g.x, g.z, g.yaw, g.i); car.prog = car.top = g.i - T.M; car.lat = K.lateral(T, g.i, g.x, g.z); const ent = { ...e, car, model: new CarModel(scene, e.kind, e.paint, e.no) }; car.ent = ent; G.ents.push(ent); G.cars.push(car); return ent; }
const rivalNo = [21, 8, 77, 14, 33, 5, 62, 90], rivalCar = [0, 2, 1, 3, 0, 1, 2, 3];
function showroom(force) { // the menu backdrop: your car on the grid, rivals behind it
  if (busy && !force) return;
  clearRace(); G.t = -9; const a = addEntrant(0, { name: me.name, paint: me.paint, no: '7', kind: me.car }); a.me = true; G.me = a; const o = [1, 2, 3, 4, 5]; for (const s of o) addEntrant(s, { name: '', paint: (me.paint + s) % PAINTS.length, no: String(rivalNo[s]), kind: (me.car + s) % CARS.length });
}
function rivals(n, used) { const out = []; for (let i = 0, p = 0; i < n; i++) { while (used.includes(p % 8) && used.length < 8) p++; used.push(p % 8); out.push({ k: 'a', i, n: RIVALS[i], c: p % 8, v: rivalCar[i] }); p++; } return out; }
function startRace(spec) { // spec: {id, laps, level, grid:[{k:'p'|'a', id|i, n, c}]}
  clearRace(); G.spec = spec; G.laps = spec.laps; G.t = spec.t0 ?? -5.2; G.over = false; G.shown = false; G.beep = 9; G.firstDone = 0; paused = false;
  spec.grid.forEach((e, s) => {
    const mine = e.k === 'p' && (!room || e.id === myId()), a = addEntrant(s, { name: e.n, paint: e.c, kind: e.v, no: e.k === 'a' ? String(rivalNo[e.i]) : String([7, 11, 19, 23, 27, 41, 46, 55][spec.grid.filter((x, q) => q < s && x.k === 'p').length]), peer: e.k === 'p' ? e.id : null, ai: e.k === 'a' ? e.i : null, me: mine });
    if (mine) G.me = a; if (e.k === 'a') a.driver = new Driver(a.car, e.i, spec.level); a.car.remote = !!room && !mine && !(e.k === 'a' && session.host);
  });
  if (!G.me) { G.me = G.ents[G.ents.length - 1]; G.spec = null; } camS.init = false; G.state = 'race'; ui('race'); $('results').hidden = true; board(true); sound.start(); $('gl').focus();
}
function solo() { const g = rivals(opt.rivals, [me.paint]); g.splice(Math.min(5, g.length), 0, { k: 'p', id: 'me', n: me.name || 'You', c: me.paint, v: me.car }); startRace({ id: 's' + Date.now(), map: loaded, laps: opt.laps, level: opt.level, grid: g }); }

// ---------------------------------------------------------------- online session
const myId = () => room?.peers().find(p => p.me)?.id;
async function enterRoom(code, host) {
  if (!net.mode) return; msg('Joining ' + code + '…'); let r; try { r = await net.join(code); } catch (e) { msg(e.message === 'full' ? 'That room is full.' : 'Could not reach that room. Try again.'); ui('menu'); return; }
  room = r; session = { code, host: false, t: Date.now(), players: [], seats: [], out: [], rd: 0, noSeat: 0 }; r.set({ n: me.name || 'Driver', c: me.paint, v: me.car, m: loading ? null : loaded, t: session.t, h: null, r: null, a: null, s: null }); if (host) claim(); try { history.replaceState(null, '', '#' + code); } catch {} msg(''); G.state = 'lobby'; showroom(); ui('lobby'); lobbyUI(true);
}
function claim() { session.host = true; const p = { h: 1, o: { ...opt } }; if (G.spec && G.state === 'race') { p.r = G.spec; for (const e of G.ents) if (e.ai != null) { e.car.remote = false; e.car.frozen = G.t < 0; } } room.set(p); }
function leaveRoom() { room?.leave(); net.lobby?.set({ room: null, n: null, k: null, z: null }); room = session = null; try { history.replaceState(null, '', location.pathname + location.search); } catch {} G.state = 'menu'; G.spec = null; showroom(); ui('menu'); }
const valid = r => r && typeof r === 'object' && Array.isArray(r.grid) && r.grid.length && r.grid.length <= 8 && Number.isInteger(r.laps) && r.laps >= 1 && r.laps <= 10;
// Everyone who joined marks themselves ready. Only the host can start, and only once they all are.
const isReady = p => p.map === opt.map && (p.host || (p.me ? session.rd : p.rd) > 0), allReady = () => session.players.every(isReady);
function setReady(v) { session.rd = v; room.set({ rd: v || null }); }
function readyPress() { if (session.host) hostStart(); else setReady(session.rd ? 0 : 1); lobbyUI(); }
function removePlayer(id) { if (!session?.host) return; session.out.push(id); room.set({ x: session.out.slice(-16) }); }
const waitingFor = () => { const w = session.players.filter(p => !isReady(p)); return w.length === 1 ? w[0].name : w.length + ' players'; };
function hostStart() {
  if (loading || !session?.host || !allReady()) return;
  const ps = session.players.slice(0, 8), used = ps.map(p => p.paint), n = Math.min(opt.ai, 8 - ps.length), g = [...rivals(n, used), ...ps.map(p => ({ k: 'p', id: p.id, n: p.name, c: p.paint, v: p.car }))]; const spec = { id: Math.random().toString(36).slice(2, 9), map: loaded, laps: opt.laps, level: opt.level, grid: g }; session.rd = 0; room.set({ r: spec, rt: -5200, a: null, s: null, rd: null }); startRace(spec);
}
let sendT = 0, uiT = 0, noHost = 0;
function netTick(dt) {
  if (!room || !session) return; const ps = room.peers(), id = ps.find(p => p.me)?.id; if (!id) return;
  const order = (a, b) => num(a.data.t, 1e15) - num(b.data.t, 1e15) || (a.id < b.id ? -1 : 1), live = ps.filter(p => p.data && p.data.t), hosts = live.filter(p => p.data.h === 1).sort(order), H = hosts[0];
  if (!H) { noHost += dt; if (noHost > 2.2 && live.length && [...live].sort(order)[0].me) { claim(); noHost = 0; } } else { noHost = 0; if (session.host && H.id !== id) { session.host = false; room.set({ h: null, r: null, a: null, rt: null, o: null, seat: null, x: null }); } }
  // the host hands out seats in the order people arrive, so a full room stays full and nobody loses their place
  if (session.host) { const S = session.seats.filter(x => live.some(p => p.id === x) && !session.out.includes(x)); if (!S.includes(id)) S.unshift(id); for (const p of [...live].sort(order)) if (!S.includes(p.id) && !session.out.includes(p.id) && S.length < opt.size) S.push(p.id); if (S.join() !== session.seats.join() || !H?.data.seat) { session.seats = S; room.set({ seat: S }); } }
  else if (Array.isArray(H?.data.seat)) { if (Array.isArray(H.data.x) && H.data.x.includes(id)) { const c = session.code; leaveRoom(); msg(`The host removed you from room ${c}.`); return; }
    session.seats = H.data.seat.slice(0, 8).map(String); session.noSeat = session.seats.includes(id) || session.seats.length < num(H.data.o?.size, 8) ? 0 : session.noSeat + dt; if (session.noSeat > 1.2) { const c = session.code; leaveRoom(); msg(`Room ${c} is full.`); return; } }
  session.players = live.sort(order).filter(p => p.me || session.seats.includes(p.id)).map(p => ({ rd: num(p.data.rd) | 0, id: p.id, me: p.me, name: cleanName(p.data.n) || 'Driver', paint: Math.abs(num(p.data.c) | 0) % 8, car: Math.abs(num(p.data.v) | 0) % CARS.length, map: num(p.data.m, -1), host: H?.id === p.id })); const hd = H?.data;
  if (H && !session.host) { // follow the host
    if (hd.o) { const o = hd.o; opt.laps = clamp(num(o.laps, 3) | 0, 1, 10); opt.size = clamp(num(o.size, 8) | 0, 2, 8); opt.ai = clamp(num(o.ai, 3) | 0, 0, 6); opt.level = clamp(num(o.level, 1) | 0, 0, 2); opt.map = clamp(num(o.map) | 0, 0, MAPS.length - 1); }
    if (G.state === 'lobby' && opt.map !== (loading ? want : loaded)) { loadMap(opt.map); return; }
    if (valid(hd.r)) {
      const inIt = hd.r.grid.some(e => e.id === id); if (inIt && !loading && G.spec?.id !== hd.r.id && session.quit !== hd.r.id) { const rm = clamp(num(hd.r.map) | 0, 0, MAPS.length - 1); if (rm !== loaded) { loadMap(rm); return; } session.rd = 0; room.set({ rd: null }); startRace({ id: String(hd.r.id), map: rm, laps: hd.r.laps, level: clamp(num(hd.r.level, 1) | 0, 0, 2), t0: num(hd.rt, -5200) / 1000, grid: hd.r.grid.map(e => ({ k: e.k === 'a' ? 'a' : 'p', id: String(e.id ?? ''), i: Math.abs(num(e.i) | 0) % 8, n: cleanName(e.n) || 'Driver', c: Math.abs(num(e.c) | 0) % 8, v: Math.abs(num(e.v) | 0) % CARS.length })) }); }
      session.busy = !inIt || session.quit === hd.r.id; if (G.state === 'race' && G.spec?.id === hd.r.id && hd.rt !== session.rt) { session.rt = hd.rt; const e = num(hd.rt) / 1000 + .05 - G.t; G.t += Math.abs(e) > .5 ? e : e * .1; }
    } else { session.busy = false; if (G.state === 'race' && G.spec) { G.spec = null; G.state = 'lobby'; showroom(); ui('lobby'); } }
  }
  if (G.state === 'race') for (const e of G.ents) { // incoming car states
    if (!e.car.remote) continue; const src = e.peer ? ps.find(p => p.id === e.peer)?.data?.s : hd?.a?.[e.ai]; e.gone = e.peer && !ps.some(p => p.id === e.peer); if (Array.isArray(src) && src !== e.last && src.length >= 18 && src.every(v => typeof v === 'number' && isFinite(v))) { e.last = src; feed(e.car, src); }
  }
  sendT += dt; if (sendT > 1 / 18) { sendT = 0; if (G.state === 'race' && G.spec) { const p = {}; if (G.me && !G.me.car.remote) p.s = G.me.car.pack(); if (session.host) { p.rt = Math.round(G.t * 1000); const a = []; for (const e of G.ents) if (e.ai != null) a[e.ai] = e.car.pack(); p.a = a; } room.set(p); } }
  uiT += dt; if (uiT > .5) { uiT = 0; if (session.host) net.lobby?.set({ room: session.code, z: opt.size, n: session.players.length, k: me.name || 'Driver' }); if (G.state === 'lobby') lobbyUI(); }
}
function feed(c, s) { const now = performance.now(); c.n = { p: [s[0] / 100, s[1] / 100, s[2] / 100], q: [s[3] / 1e4, s[4] / 1e4, s[5] / 1e4, s[6] / 1e4], v: [s[7] / 50, s[8] / 50, s[9] / 50], wy: s[10] / 100, at: now }; const l = Math.hypot(...c.n.q) || 1; c.n.q = c.n.q.map(v => v / l); c.st = clamp(s[11] / 100, -1, 1); c.rpm = clamp(s[12] / 100, 0, 1.1); c.prog = c.top = s[13]; c.lap = s[14]; c.finished = s[15] / 1000; c.throttle = s[16] & 1 ? 1 : 0; c.brake = s[16] & 2 ? 1 : 0; c.sl = s[16] & 4 ? .8 : 0; c.best = s[17] / 1000; c.wsl = clamp(num(s[18]) / 10, -20, 25); if (!c.live) { c.p = [...c.n.p]; c.q = [...c.n.q]; c.live = true; } }
const qA = new THREE.Quaternion(), qB = new THREE.Quaternion();
function remoteStep(c, dt) { // dead reckoning, eased onto the latest word from its owner
  const n = c.n; c.landed = 0; if (n) {
    const age = Math.min(.45, (performance.now() - n.at) / 1000 + .055), tx = n.p[0] + n.v[0] * age, tz = n.p[2] + n.v[2] * age, gy = ground(tx, tz) + c.spec.ride * .75, ty = Math.max(gy, n.p[1] + n.v[1] * age), k = 1 - Math.exp(-dt * 9), far = Math.hypot(tx - c.p[0], tz - c.p[2]) > 12;
    c.v = [...n.v]; for (let i = 0; i < 3; i++) c.p[i] += c.v[i] * dt; const t = [tx, ty, tz]; for (let i = 0; i < 3; i++) c.p[i] = far ? t[i] : lerp(c.p[i], t[i], k); c.w = [0, n.wy, 0]; const q = [...n.q]; turn(q, [0, n.wy, 0], age); qA.set(...c.q); qB.set(...q); qA.slerp(qB, far ? 1 : 1 - Math.exp(-dt * 13)); c.q = [qA.x, qA.y, qA.z, qA.w];
  }
  c.basis(); c.speed = Math.hypot(...c.v); c.fwd = c.v[0] * c.m[6] + c.v[1] * c.m[7] + c.v[2] * c.m[8]; const S = c.spec, m = c.m, left = c.v[0] * m[0] + c.v[2] * m[2]; let all = 0;
  for (let i = 0; i < 4; i++) { // rebuild its contact patches from what we know, so other people's cars kick up the ground too
    const [lx, lz] = S.wheels[i], x = c.p[0] + m[0] * lx + m[6] * lz, z = c.p[2] + m[2] * lx + m[8] * lz, hub = c.p[1] + m[1] * lx + m[7] * lz, gy = ground(x, z), gap = hub + m[4] * S.top - gy, comp = S.rest + S.R - gap, on = comp > -.04 ? 1 : 0, k = c.cp[i], was = c.contact[i], sl = i < 2 ? (c.brake ? -Math.min(4, c.speed * .2) : 0) : c.wsl || 0, st = i < 2 ? c.st : 0, cs = Math.cos(st), sn = Math.sin(st);
    c.contact[i] = on; all += on; c.comp[i] = on ? clamp(comp, 0, S.travel - .2) : -.1; c.surf[i] = world.surface(x, z); k.fx = m[6] * cs + m[0] * sn; k.fz = m[8] * cs + m[2] * sn; const q = 1 / (Math.hypot(k.fx, k.fz) || 1); k.fx *= q; k.fz *= q; k.x = x; k.y = gy; k.z = z; k.vl = c.v[0] * k.fx + c.v[2] * k.fz; k.ss = left * cs - c.fwd * sn + c.w[1] * lz; k.sl = sl; k.N = on; k.sink = SURF[c.surf[i]].sink; if (on && !was) k.hit = Math.max(0, -c.v[1]) + 1; c.slip[i] = on * clamp(Math.hypot(sl, k.ss) / 7, 0, 1.6); c.om[i] = (k.vl + sl) / S.R; c.spin[i] += c.om[i] * dt;
  } c.hit *= .9; c.seg = K.nearest(T, c.p[0], c.p[2], c.seg, 60); c.lat = K.lateral(T, c.seg, c.p[0], c.p[2]);
}

// ---------------------------------------------------------------- input
const keys = {}, touch = {}; let steerK = 0;
addEventListener('keydown', e => { if (e.target.tagName === 'INPUT') return; if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code) && G.state === 'race') e.preventDefault(); if (e.repeat) return; keys[e.code] = 1; if (G.state !== 'race') return; if (e.code === 'KeyR') reset(); if (e.code === 'KeyC') swapCam(); if (e.code === 'KeyM') mute(); if (e.code === 'Escape' || e.code === 'KeyP') pause(); });
addEventListener('keyup', e => { keys[e.code] = 0; }); addEventListener('blur', () => { for (const k in keys) keys[k] = 0; if (G.state === 'race' && !room && !paused && !G.over && G.t > 0) pause(); });
const reset = () => { if (G.me && !G.me.car.remote && G.t > 0 && !G.me.car.finished) G.me.car.respawn(world); }, swapCam = () => { camMode = (camMode + 1) % 3; store.set('cam', camMode); camS.init = false; }, mute = () => { $('snd').textContent = sound.mute() ? 'Sound on' : 'Sound off'; };
let padB = [];
function input(c, dt) {
  let s = (keys.ArrowRight || keys.KeyD || touch.right ? 1 : 0) - (keys.ArrowLeft || keys.KeyA || touch.left ? 1 : 0), th = keys.ArrowUp || keys.KeyW ? 1 : 0, br = keys.ArrowDown || keys.KeyS || touch.brake ? 1 : 0, hb = keys.Space || touch.drift ? 1 : 0; if (touch.used && !br) th = 1;
  const rate = dt * (s === 0 || s * steerK < 0 ? 9 : lerp(5.4, 3.4, smooth(10, 40, c.speed))); steerK += clamp(s - steerK, -rate, rate); let st = steerK; const gp = [...(navigator.getGamepads?.() || [])].find(p => p && p.connected && p.axes.length >= 2);
  if (gp) { const a = Math.abs(gp.axes[0]) > .1 ? Math.sign(gp.axes[0]) * Math.pow((Math.abs(gp.axes[0]) - .1) / .9, 1.4) : 0, b = i => gp.buttons[i]?.value || 0; if (a) st = a; th = Math.max(th, b(7)); br = Math.max(br, b(6)); hb = Math.max(hb, b(0), b(5)); const hit = i => b(i) > .5 && !padB[i]; if (hit(3)) swapCam(); if (hit(1)) reset(); if (hit(9)) pause(); padB = gp.buttons.map(x => x.value > .5); }
  c.steer = st; c.throttle = th; c.brake = br; c.hand = hb;
}

// ---------------------------------------------------------------- simulation
let acc = 0;
function simulate(dt) {
  G.t += dt; const m = G.me.car, live = G.t >= 0;
  if (G.t < 0) { const n = Math.ceil(-G.t); if (n !== G.beep && n <= 3) { sound.beep(440); G.beep = n; } } else if (G.beep) { sound.beep(880, .5, .28); G.beep = 0; flash('GO!'); }
  for (const c of G.cars) if (!c.remote) c.frozen = !live;
  if (!m.remote && !m.finished) input(m, dt); acc = Math.min(acc + dt, .12); let lead = null, best = -1e9; for (const e of G.ents) if (e.ai == null) best = Math.max(best, e.car.prog);
  for (const e of G.ents) { const c = e.car; if (c.remote) continue; if (e.driver || c.finished) { if (!e.driver) { e.driver = new Driver(c, 3, 0); c.grip = c.power = 1; } lead = c.finished ? null : best - c.prog; e.driver.think(world, G.cars, dt, G.t, lead); if (c.finished) c.throttle *= .6; } }
  while (acc >= DT) { acc -= DT; for (const c of G.cars) if (!c.remote) { const l = c.landed, h = c.hit; c.step(world, DT); c.landed = Math.max(c.landed, l * .999); void h; } for (let i = 0; i < G.cars.length; i++) for (let j = i + 1; j < G.cars.length; j++) { if (G.ents[i].gone || G.ents[j].gone) continue; collide(G.cars[i], G.cars[j]); } }
  for (const e of G.ents) { const c = e.car; if (c.remote) { remoteStep(c, dt); continue; }
    if (c.prog > c.top) c.top = c.prog; const lap = Math.floor(c.top / T.M); if (live && lap >= 1 && lap > c.lap) { const t = G.t - (c.lapAt || 0); c.lapAt = G.t; c.lap = lap; if (!c.best || t < c.best) c.best = t; if (e.me && !c.finished) { const pb = store.get('pb-' + K.MAP.id, 0), rec = !pb || t < pb; if (rec) store.set('pb-' + K.MAP.id, t); flash(lap >= G.laps ? 'FINISH' : lap === G.laps - 1 ? 'FINAL LAP' : 'LAP ' + (lap + 1), fmt(t) + (rec ? '  personal best' : '')); } if (lap >= G.laps && !c.finished) { c.finished = G.t; if (e.me) finish(); } } }
}
function standings() { return [...G.ents].filter(e => !e.gone).sort((a, b) => (a.car.finished || 1e9) - (b.car.finished || 1e9) || b.car.prog - a.car.prog); }
function finish() { G.over = true; G.doneAt = G.t; sound.beep(660, .2); setTimeout(() => sound.beep(990, .5), 180); }

// ---------------------------------------------------------------- camera
const EYE = [[.50, .93], [.30, .84], [.62, 1.28], [.22, 1.16]];
const camS = { p: new THREE.Vector3(), l: new THREE.Vector3(), d: new THREE.Vector3(0, 0, 1), fov: 62, shake: 0, a: 0, init: false }, v3 = (a, b, c) => new THREE.Vector3(a, b, c), rightV = v3(1, 0, 0);
function camera(dt) {
  const c = G.me.car, P = v3(...c.p), F = v3(c.m[6], c.m[7], c.m[8]), Up = v3(c.m[3], c.m[4], c.m[5]); camS.a += dt;
  if (G.state === 'menu' || G.state === 'lobby' || G.state === 'load') { const [cr, side, cy] = { wide: [6.6, 1.35, -.42], land: [6.5, 1.75, -.62], port: [10.6, 0, -2.75] }[layout()], a = Math.sin(camS.a * .11) * .5 + .66, r = cr * (c.spec.id === 'truck' ? 1.24 : 1), y = Math.atan2(F.x, F.z) + a; cam.position.set(P.x + Math.sin(y) * r, P.y + .55 + Math.sin(camS.a * .17) * .25, P.z + Math.cos(y) * r); const fx2 = P.x - cam.position.x, fz2 = P.z - cam.position.z, l = Math.hypot(fx2, fz2); cam.lookAt(P.x + fz2 / l * side, P.y + cy, P.z - fx2 / l * side); cam.fov = 44; cam.updateProjectionMatrix(); camS.init = false; return; }
  const h = v3(c.v[0], 0, c.v[2]), sp = h.length(), dir = v3(F.x, 0, F.z).normalize(); if (sp > 5 && c.fwd > 0) { h.normalize(); dir.lerp(h, .55 * smooth(5, 14, sp)).normalize(); }
  if (!camS.init) { camS.d.copy(dir); camS.init = true; camS.p.copy(P); camS.hy = P.y; } camS.d.lerp(dir, 1 - Math.exp(-dt * 6.5)).normalize(); camS.hy = lerp(camS.hy, P.y, 1 - Math.exp(-dt * (c.air > .1 ? 7 : 12)));
  if (c.landed > .3 && !camS.ld) { camS.shake = Math.min(1, c.landed * .7); sound.thump(c.landed); camS.ld = 1; } if (!c.landed) camS.ld = 0; if (c.hit > .18 && c.hit > (camS.lh || 0) + .1) { camS.shake = Math.max(camS.shake, c.hit); sound.thump(c.hit); } camS.lh = c.hit; camS.shake *= Math.exp(-dt * 5);
  const j = camS.shake * .16 + smooth(26, 52, sp) * .012, sh = v3((Math.random() - .5) * j, (Math.random() - .5) * j, (Math.random() - .5) * j); let fov = 60 + 20 * smooth(8, 52, sp);
  if (G.over || c.finished) { const a = camS.a * .35; cam.position.set(P.x + Math.sin(a) * 7, 0, P.z + Math.cos(a) * 7); cam.position.y = Math.max(P.y + 1.6, ground(cam.position.x, cam.position.z) + .9); cam.lookAt(P.x, P.y + .3, P.z); fov = 55; }
  else if (camMode === 2) { cam.position.copy(P).addScaledVector(F, EYE[c.kind][0]).addScaledVector(Up, EYE[c.kind][1]).add(sh.multiplyScalar(.5)); cam.up.lerp(Up, 1 - Math.exp(-dt * 10)).normalize(); cam.lookAt(v3().copy(cam.position).addScaledVector(F, 10).addScaledVector(Up, -.9)); fov += 8; }
  else {
    const big = c.spec.cam, back = (camMode ? 8.4 : 5.9) + big * 1.1 + smooth(10, 52, sp) * .9, hgt = (camMode ? 3.0 : 2.05) + big * .45, k = smooth(-5.2, -2.4, G.t), a0 = (1 - k) * 2.5, dx = camS.d.x * Math.cos(a0) - camS.d.z * Math.sin(a0), dz = camS.d.x * Math.sin(a0) + camS.d.z * Math.cos(a0), bk = lerp(8.5, back, k); cam.up.set(0, 1, 0); cam.position.set(P.x - dx * bk, camS.hy + lerp(1.1, hgt, k), P.z - dz * bk); const gy = Math.max(ground(cam.position.x, cam.position.z), ground(cam.position.x + dx, cam.position.z + dz)) + .75; if (cam.position.y < gy) cam.position.y = gy; cam.position.add(sh);
    cam.lookAt(P.x + dx * 3.5 * k, camS.hy + lerp(.4, .78, k), P.z + dz * 3.5 * k);
  }
  if (cam.aspect < 1.05) fov = 2 * Math.atan(Math.tan(fov * Math.PI / 360) * Math.min(1.55, 1.05 / cam.aspect)) * 180 / Math.PI;
  camS.fov = lerp(camS.fov, fov, 1 - Math.exp(-dt * 4)); if (Math.abs(cam.fov - camS.fov) > .02) { cam.fov = camS.fov; cam.updateProjectionMatrix(); }
}

// ---------------------------------------------------------------- frame
const dirV = v3(0, 0, 1); let flareT = 0;
function draw(dt) {
  W.U.uTime.value += dt; if (G.state !== 'race') cam.up.set(0, 1, 0); camera(dt); cam.updateMatrixWorld(); cam.getWorldDirection(dirV); rightV.set(1, 0, 0).applyQuaternion(cam.quaternion);
  const px = cam.position.x + dirV.x * 34, pz = cam.position.z + dirV.z * 34, q = 116 / 2048, S = W.SUN_DIR, fr = Math.round(px / q / 8) * q * 8, fz = Math.round(pz / q / 8) * q * 8, fy = Math.round(Math.max(0, ground(clamp(px, -630, 630), clamp(pz, -630, 630))) / 4) * 4; sun.target.position.set(fr, fy, fz); sun.position.set(fr + S.x * 210, fy + S.y * 210, fz + S.z * 210); sun.target.updateMatrixWorld(); W.U.uShC.value.set(fr, fy, fz);
  terrain.update(cam.position); forest.update(cam.position, dirV); const mv = G.state === 'race' && !paused;
  for (const e of G.ents) { e.model.g.visible = !e.gone; e.model.update(e.car, dt); if (mv && !e.gone) { spray.car(e.car, dt, cam.position); trails.step(e.car); } }
  flareT += dt; if (flareT > .09) { flareT = 0; for (const [x, y, z] of props.flares) { if ((x - cam.position.x) ** 2 + (z - cam.position.z) ** 2 > 130 * 130) continue; spray.add(x, y, z, .3, 0, 0, 1.1, 0, .12, 1.1, 3, K.MAP.flare); if (Math.random() < .55) spray.add(x, y + .1, z, .5 + Math.random() * .4, 1.2 + Math.random(), (Math.random() - .5) * .5, .25, 2.6, 2.6 + Math.random(), .34, 2, K.MAP.flare); } }
  if (!paused) spray.step(dt, cam.position); if (G.me) flakes.uV.set(G.state === 'race' ? G.me.car.v[0] : 0, 0, G.state === 'race' ? G.me.car.v[2] : 0);
  props.lamps.forEach((l, i) => { const on = G.t > -5 && G.t < 0 && -G.t < 5 - i * .9, go = G.t >= 0 && G.t < 4; l.material.color.setRGB(on ? 9 : go ? .3 : .13, go ? 7 : .01, go ? 1.2 : .01); });
  lake.render(R, scene, cam, [spray.mesh, flakes.mesh, ...forest.near]); fx.render(scene, cam, sun, dt, fade);
}
let last = 0, hudT = 0;
function loop(now) {
  requestAnimationFrame(loop); if (busy) { last = 0; netTick(.016); return; } const raw = last ? now - last : 16; last = now; const dt = Math.min(raw / 1000, .1); fade = Math.min(1, fade + dt * 1.6); netTick(Math.min(raw / 1000, 1));
  if (G.state === 'race' && !paused) { simulate(dt); hudT += dt; if (hudT > .05) { hudT = 0; hud(); } if (G.over && !G.shown && G.t - G.doneAt > 2.6) { G.shown = true; $('results').hidden = false; } if (G.shown) board(false, 1); }
  draw(Math.max(dt, .004)); if (raw < 250) fx.tune(raw);
  const c = G.me?.car; if (c) { const s = c.seg, near = s < 90 || s > T.M - 130 ? 1 : 0; sound.update(c, G.cars.filter(x => x !== c && !x.ent.gone), cam.position, rightV, near, G.state !== 'race'); }
}

// ---------------------------------------------------------------- HUD + menus
let mini, miniBg, mS, mO; function drawMini() { const c = $('mini'), s = 2; c.width = 180 * s; c.height = 180 * s; let a = 1e9, b = -1e9, d = 1e9, e = -1e9; for (let i = 0; i < T.M; i++) { a = Math.min(a, T.x[i]); b = Math.max(b, T.x[i]); d = Math.min(d, T.z[i]); e = Math.max(e, T.z[i]); } mS = 156 * s / Math.max(b - a, e - d); mO = [90 * s - (a + b) / 2 * mS, 90 * s - (d + e) / 2 * mS]; miniBg = document.createElement('canvas'); miniBg.width = miniBg.height = 180 * s; const g = miniBg.getContext('2d'); const path = () => { g.beginPath(); for (let i = 0; i <= T.M; i += 6) { const k = T.W(i); g.lineTo(T.x[k] * mS + mO[0], T.z[k] * mS + mO[1]); } g.closePath(); }; g.lineJoin = 'round'; path(); g.strokeStyle = 'rgba(10,18,26,.55)'; g.lineWidth = 15; g.stroke(); path(); g.strokeStyle = '#fff'; g.lineWidth = 6; g.stroke(); g.fillStyle = '#e2311d'; g.fillRect(T.x[0] * mS + mO[0] - 10, T.z[0] * mS + mO[1] - 3, 20, 6); mini = c.getContext('2d'); }
let lastPos = 0;
function hud() {
  const c = G.me.car, st = standings(), pos = st.indexOf(G.me) + 1; $('kmh').textContent = Math.round(c.speed * 3.6); $('gear').textContent = c.fwd < -1 ? 'R' : c.frozen ? 'N' : c.gear || 1; $('rpm').style.transform = `scaleX(${clamp(c.rpm, 0, 1)})`; $('rpm').classList.toggle('hot', c.rpm > .9);
  $('pos').textContent = pos; $('of').textContent = '/' + st.length; if (lastPos && pos !== lastPos && G.t > 1) { $('pos').parentNode.animate?.([{ transform: 'scale(1.22)' }, { transform: 'scale(1)' }], 260); } lastPos = pos; $('lap').textContent = 'Lap ' + clamp(c.lap + 1, 1, G.laps) + '/' + G.laps; $('time').textContent = fmt(Math.max(.001, c.finished || G.t)); $('best').textContent = c.best ? 'Best ' + fmt(c.best) : '';
  const n = Math.ceil(-G.t); $('count').textContent = G.t < 0 && n <= 3 ? n : ''; $('wrong').hidden = !c.wrong || c.finished; board();
  mini.clearRect(0, 0, 360, 360); mini.drawImage(miniBg, 0, 0); for (const e of [...G.ents].sort((a, b) => (a.me ? 1 : 0) - (b.me ? 1 : 0))) { if (e.gone) continue; const x = e.car.p[0] * mS + mO[0], y = e.car.p[2] * mS + mO[1]; mini.beginPath(); mini.arc(x, y, e.me ? 12 : 8, 0, 7); mini.fillStyle = COLORS[e.paint]; mini.fill(); mini.lineWidth = e.me ? 5 : 3; mini.strokeStyle = e.me ? '#fff' : '#101418'; mini.stroke(); }
}
let rows = []; function board(fresh, res) {
  const st = standings(); if (fresh) { $('board').replaceChildren(); rows = []; } const lead = st[0]?.car;
  if (!res) { while (rows.length < st.length) { const r = document.createElement('li'), i = document.createElement('i'), n = document.createElement('b'), g = document.createElement('span'); r.append(i, n, g); $('board').append(r); rows.push({ r, i, n, g }); } while (rows.length > st.length) rows.pop().r.remove(); st.forEach((e, k) => { const w = rows[k]; w.n.textContent = e.name; w.i.style.background = COLORS[e.paint]; w.r.className = e.me ? 'me' : ''; const d = lead.prog - e.car.prog; w.g.textContent = k === 0 ? '' : e.car.finished ? '+' + (e.car.finished - lead.finished).toFixed(1) : '+' + (Math.max(0, d) / Math.max(18, lead.speed)).toFixed(1); }); return; }
  if (G.resT && G.t - G.resT < .4 && G.t > G.resT) return; G.resT = G.t; const pos = st.indexOf(G.me) + 1; $('rtitle').textContent = pos === 1 ? 'You won' : 'You finished ' + ord(pos); const tb = $('rbody'); tb.replaceChildren(...st.map((e, k) => { const tr = document.createElement('tr'); if (e.me) tr.className = 'me'; for (const v of [k + 1, e.name, e.car.finished ? (k ? '+' + (e.car.finished - lead.finished).toFixed(2) : fmt(e.car.finished)) : 'racing', fmt(e.car.best)]) { const td = document.createElement('td'); td.textContent = v; tr.append(td); } return tr; }));
  const n = session?.players.length || 0, host = session?.host, H = session?.players.find(p => p.host), left = n > 1 && !allReady(), others = room && G.ents.some(e => e.peer && !e.me && !e.gone && !e.car.finished);
  $('again').disabled = !!(host && left); $('again').textContent = !room ? 'Race again' : host ? (left ? 'Waiting for ' + waitingFor() : 'Race again') : session.rd ? "You're ready" : 'Ready for another';
  $('rwait').textContent = !room ? '' : host ? (left ? 'You can start once everyone is ready.' : '') : session.rd ? `Waiting for ${H?.name || 'the host'} to start.` : `${H?.name || 'The host'} starts the next race.`; $('tolobby').textContent = !room ? 'Main menu' : host && others ? 'End race for everyone' : 'Back to lobby';
}
let flashT; function flash(a, b = '') { $('flash1').textContent = a; $('flash2').textContent = b; $('flash').classList.add('on'); clearTimeout(flashT); flashT = setTimeout(() => $('flash').classList.remove('on'), 1700); }
function msg(t) { $('msg').textContent = t; }
function ui(s) { const g = $('garage'); if (s !== 'race') $(s + 'ui').append(g); for (const k of ['menu', 'lobby', 'race']) $(k + 'ui').hidden = k !== s; $('pauseui').hidden = true; document.body.dataset.s = s; sync(); if (s === 'menu') roomsUI(); }
function sync() { for (const g of document.querySelectorAll('[data-opt]')) { const k = g.dataset.opt, dis = !!session && !session.host; for (const b of g.children) { b.setAttribute('aria-pressed', String(+b.dataset.v === opt[k])); b.disabled = dis; } }
  for (const g of document.querySelectorAll('[data-step]')) { const k = g.dataset.step, dis = !!session && !session.host, [a, b] = limits[k](), [m, o, p] = g.children; o.textContent = opt[k]; m.disabled = dis || opt[k] <= a; p.disabled = dis || opt[k] >= b; }
  const S = CARS[me.car]; $('solo').textContent = pending ? 'Starting…' : 'Race now'; $('cname').textContent = S.name; $('ctype').textContent = S.type; $('cabout').textContent = S.about; S.stats.forEach((v, i) => { $('st' + i).style.width = v * 100 + '%'; }); for (const g of document.querySelectorAll('.paints')) [...g.children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === me.paint))); const pb = store.get('pb-' + MAPS[opt.map].id, 0); $('pb').textContent = pb ? `Your best lap on ${MAPS[opt.map].name}: ${fmt(pb)}` : ''; }
function shareUrl() { const i = net.info || {}, o = i.public || (/^(localhost|127\.|\[::1\])/.test(location.hostname) && i.lan?.[0] ? i.lan[0] : location.origin); return o + '/#' + session.code; }
function lobbyUI(first) {
  const ps = session.players, n = ps.length, H = ps.find(p => p.host), all = n > 1 && allReady(), open = Math.max(0, opt.size - n);
  $('code').textContent = session.code; const li = (name, note, color, cls) => { const l = document.createElement('li'), i = document.createElement('i'), b = document.createElement('b'), t = document.createElement('span'); i.style.background = color; b.textContent = name; t.textContent = note; l.className = cls; l.append(i, b, t); return l; };
  $('plist').replaceChildren(...ps.map(p => {
    const l = li(p.name + (p.me ? ' (you)' : ''), p.map !== opt.map ? 'Loading track' : p.host ? 'Host' : isReady(p) ? 'Ready ✓' : 'Not ready', COLORS[p.paint], isReady(p) ? 'ok' : ''); if (session.host && !p.me) { const b = document.createElement('button'); b.className = 'rm'; b.textContent = '×'; b.setAttribute('aria-label', 'Remove ' + p.name); b.onclick = () => { removePlayer(p.id); }; l.append(b); } return l;
  }), ...(open ? [li(open === 1 ? '1 open place' : open + ' open places', '', '#c9d8e4', 'open')] : []));
  const S = $('start'), g = ps.filter(p => !p.host), rdy = g.filter(isReady).length; S.disabled = !H; S.classList.toggle('on', !session.host && !!session.rd);
  if (!H) { S.textContent = 'Connecting…'; $('lwait').textContent = ''; }
  else if (session.host) { S.disabled = !allReady(); S.textContent = !g.length ? 'Start without friends' : all ? 'Start race' : 'Waiting for ' + waitingFor(); $('lwait').textContent = !g.length ? 'Share the code. Friends show up here when they join.' : all ? 'Everyone is ready.' : `${rdy} of ${g.length} ready. You can start when everyone is.`; }
  else { S.textContent = session.rd ? 'Ready ✓ Tap to cancel' : "I'm ready"; $('lwait').textContent = session.busy ? 'A race is running. You join the next one.' : session.rd ? `Waiting for ${H.name} to start.` : 'Pick your car, then tap ready.'; }
  $('linkbox').hidden = net.mode !== 'ws'; if (net.mode === 'ws') $('link').value = shareUrl(); $('pagehow').hidden = net.mode !== 'page'; sync(); if (first && layout() === 'wide') S.focus?.();
}
function roomsUI() { if (G.state !== 'menu') return; const rs = net.mode ? net.lobby.peers().filter(p => !p.me && okCode(String(p.data?.room || ''))) : [], el = $('rooms'); el.replaceChildren(...rs.slice(0, 5).map(p => { const b = document.createElement('button'); b.className = 'ghost'; b.textContent = `Join ${cleanName(p.data.k) || 'Driver'} (${p.data.room}, ${clamp(num(p.data.n, 1) | 0, 1, 8)}/${clamp(num(p.data.z, 8) | 0, 2, 8)})`; b.disabled = num(p.data.n) >= num(p.data.z, 8); b.onclick = () => enterRoom(p.data.room, false); return b; })); }
setInterval(roomsUI, 1500);
function pause() { if (G.state !== 'race' || G.shown) return; const open = $('pauseui').hidden; $('pauseui').hidden = !open; paused = open && !room; sound.hush(paused); if (open) $('resume').focus(); else $('gl').focus(); }
function quitRace() { paused = false; sound.hush(false); if (room) { if (session.host) room.set({ r: null, a: null, rt: null, s: null }); else session.quit = G.spec?.id; G.spec = null; G.state = 'lobby'; showroom(); ui('lobby'); lobbyUI(true); } else { G.state = 'menu'; showroom(); ui('menu'); } }

function pickCar(d) { me.car = (me.car + d + CARS.length) % CARS.length; store.set('car', me.car); room?.set({ v: me.car }); if (!loading && G.state !== 'race') showroom(); sync(); }
function buildMenus() {
  for (const g of document.querySelectorAll('.paints')) PAINTS.forEach((p, i) => { const b = document.createElement('button'); b.type = 'button'; b.style.background = `linear-gradient(115deg,${p.a} 0 56%,${p.c} 56% 64%,${p.b} 64%)`; b.setAttribute('aria-label', p.name + ' paint'); b.onclick = () => { me.paint = i; store.set('paint', i); G.me?.model.setPaint(i); room?.set({ c: i }); sync(); }; g.append(b); });
  for (const g of document.querySelectorAll('.maps')) MAPS.forEach((m, i) => { // each tile is the circuit itself, drawn on the ground it runs over
    const b = document.createElement('button'), c = document.createElement('canvas'), n = document.createElement('b'), t = document.createElement('span'); b.type = 'button'; b.dataset.v = i; n.textContent = m.name; t.textContent = m.place; c.width = 200; c.height = 130; const x = c.getContext('2d'), gr = x.createLinearGradient(0, 0, 0, 130); gr.addColorStop(0, m.ui[0]); gr.addColorStop(1, m.ui[1]); x.fillStyle = gr; x.fillRect(0, 0, 200, 130);
    const P = m.cp.map(([a, z]) => [100 + a * .148, 65 + z * .128]), M2 = (a, q) => [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2], path = () => { x.beginPath(); x.moveTo(...M2(P[P.length - 1], P[0])); P.forEach((p, k) => x.quadraticCurveTo(...p, ...M2(p, P[(k + 1) % P.length]))); x.closePath(); }; x.lineJoin = 'round'; path(); x.strokeStyle = '#10181f70'; x.lineWidth = 11; x.stroke(); path(); x.strokeStyle = '#fff'; x.lineWidth = 5; x.stroke(); x.fillStyle = '#e2311d'; x.beginPath(); x.arc(P[0][0], P[0][1], 7, 0, 7); x.fill(); b.append(c, n, t); g.append(b);
  });
  for (const g of document.querySelectorAll('[data-opt]')) g.addEventListener('click', e => { const v = e.target.closest('[data-v]')?.dataset.v, k = g.dataset.opt; if (v == null || (session && !session.host) || opt[k] === +v) return; opt[k] = +v; store.set(k, +v); if (session?.host) room.set({ o: { ...opt } }); sync(); if (k === 'map') loadMap(+v).then(() => { if (G.state === 'lobby') lobbyUI(); }); });
}
const limits = { laps: () => [1, 10], rivals: () => [0, 7], size: () => [Math.max(2, session?.players.length || 2), 8], ai: () => [0, 8 - opt.size] };      // eight cars on the grid at most
for (const g of document.querySelectorAll('[data-step]')) g.addEventListener('click', e => { const d = +e.target.closest('[data-d]')?.dataset.d, k = g.dataset.step; if (!d || (session && !session.host)) return; const [a, b] = limits[k](); opt[k] = clamp(opt[k] + d, a, b); store.set(k, opt[k]); opt.ai = Math.min(opt.ai, 8 - opt.size); if (session?.host) { room.set({ o: { ...opt } }); lobbyUI(); } else sync(); });
$('cprev').onclick = () => pickCar(-1); $('cnext').onclick = () => pickCar(1);
$('name').value = me.name; $('name').oninput = e => { me.name = cleanName(e.target.value); store.set('name', me.name); }; const go = f => () => { sound.start(); if (loading) { pending = f; sync(); } else f(); };       // pressed while a map is still arriving: starts as soon as it's ready
$('solo').onclick = go(solo); $('host').onclick = go(() => enterRoom(newCode(), true)); $('joinf').onsubmit = e => { e.preventDefault(); sound.start(); const c = $('jcode').value.trim().toUpperCase(); if (!okCode(c)) { msg('A room code is four letters.'); return; } enterRoom(c, false); };
$('start').onclick = go(readyPress); $('leave').onclick = leaveRoom; $('again').onclick = go(() => { if (!room) solo(); else { if (session.host) hostStart(); else setReady(session.rd ? 0 : 1); G.resT = 0; } }); $('tolobby').onclick = quitRace; $('resume').onclick = pause; $('quit').onclick = quitRace; $('restart').onclick = () => { sound.hush(false); if (!room) solo(); }; $('snd').onclick = mute; $('snd').textContent = sound.on ? 'Sound on' : 'Sound off'; $('bpause').onclick = pause; $('bcam').onclick = swapCam; $('breset').onclick = reset;
$('copy').onclick = async () => { try { await navigator.clipboard.writeText($('link').value); $('copy').textContent = 'Copied'; } catch { $('link').select(); } setTimeout(() => $('copy').textContent = 'Copy', 1500); }; $('codeb').onclick = async () => { try { await navigator.clipboard.writeText(session.code); $('codeh').textContent = 'Copied'; setTimeout(() => $('codeh').textContent = 'Room code', 1200); } catch {} };
for (const b of document.querySelectorAll('[data-t]')) { const k = b.dataset.t, on = v => e => { e.preventDefault(); touch[k] = v; touch.used = 1; }; b.addEventListener('pointerdown', on(1)); for (const x of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(x, on(0)); } addEventListener('touchstart', () => { document.body.classList.add('touch'); touch.used = 1; }, { once: true, passive: true });
addEventListener('resize', () => fx && size()); $('gl').addEventListener('webglcontextlost', e => { e.preventDefault(); $('load').classList.remove('gone'); $('loadt').textContent = 'The graphics driver stopped. Reload to continue.'; });

const Q = new URLSearchParams(location.search); if (Q.has('test')) { window.FL = { fade: v => fade = v, get G() { return G; }, opt, me, net, K, fxr: () => fx, get T() { return T; }, land: (x, z) => land(x, z), trails: () => trails, forest: () => forest, world: () => world, cam: () => cam, R: () => R, scene: () => scene, MAPS, CARS, pickCar, loadMap, isLoading: () => loading, stages: () => stages, isBusy: () => busy, loadedMap: () => loaded, startRace, solo, simulate, draw, camera, camS, setMode: v => camMode = v, hud, board, hostStart, session: () => session, room: () => room, netTick, ui, spray: () => spray }; const raf = requestAnimationFrame; void raf; }
load().catch(e => { console.error(e); $('loadt').textContent = /webgl/i.test(e.message) ? 'This game needs WebGL 2, and this browser could not start it.' : 'Something went wrong while loading: ' + e.message; });
