// Terrain + circuit. Pure maths, no three.js, so it also runs in Node for tests.
import { MAPS, SURF } from './maps.js';
export const WORLD = 1280;          // metres, square
export const N = 1024;              // grid cells per side
export const CELL = WORLD / N;
export const HALF = WORLD / 2;
export const LAKE_Y = 0;
// The chosen map. SUN points towards the sun; LAKE may be null (the sea is not a lake).
export let MAP = MAPS[0], LAKE = MAP.lake, SUN = { x: 0, y: 1, z: 0 };
export function setMap(id) { MAP = MAPS.find(m => m.id === id) || MAPS[0]; LAKE = MAP.lake; const [x, y, z] = MAP.sun, l = Math.hypot(x, y, z); SUN = { x: x / l, y: y / l, z: z / l }; return MAP; }

export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---- gradient noise ------------------------------------------------------
const perm = new Uint8Array(512), gx = new Float32Array(256), gz = new Float32Array(256);
{
  const r = rng(90210), p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0;[p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  for (let i = 0; i < 256; i++) { const a = i / 256 * Math.PI * 2; gx[i] = Math.cos(a); gz[i] = Math.sin(a); }
}
export function noise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi, X = xi & 255, Z = zi & 255;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = zf * zf * zf * (zf * (zf * 6 - 15) + 10);
  const a = perm[perm[X] + Z], b = perm[perm[X + 1] + Z], c = perm[perm[X] + Z + 1], d = perm[perm[X + 1] + Z + 1];
  const n0 = gx[a] * xf + gz[a] * zf, n1 = gx[b] * (xf - 1) + gz[b] * zf;
  const n2 = gx[c] * xf + gz[c] * (zf - 1), n3 = gx[d] * (xf - 1) + gz[d] * (zf - 1);
  return 1.5 * lerp(lerp(n0, n1, u), lerp(n2, n3, u), v);
}
export function fbm(x, z, oct) { let s = 0, a = 0.5; for (let i = 0; i < oct; i++) { s += a * noise(x, z); x = x * 2.03 + 17.1; z = z * 2.03 - 9.7; a *= 0.5; } return s; }
function ridged(x, z, oct) { let s = 0, a = 0.55; for (let i = 0; i < oct; i++) { const n = 1 - Math.abs(noise(x, z)) * 1.25; s += a * n * n; x = x * 2.07 + 5.3; z = z * 2.07 + 31.7; a *= 0.48; } return s; }

export function lakeD(x, z) { // <1 inside the lake
  if (!LAKE) return 9;
  const dx = (x - LAKE.x) / LAKE.rx, dz = (z - LAKE.z) / LAKE.rz;
  return Math.hypot(dx, dz) + 0.16 * noise(x * 0.012 + 3, z * 0.012);
}
const floor = (h, lo) => lo + Math.log(1 + Math.exp((h - lo) * 0.8)) / 0.8;   // soft floor
const withLake = (x, z, h, deep) => { const l = lakeD(x, z); if (l >= 1.5) return h; const t = smooth(0.92, 1.45, l); return lerp(deep, h, t) + (l > 1 && MAP.water === 'ice' ? 0.8 * smooth(1, 1.1, l) * (1 - t) : 0); };
const LAND = {
  frost(x, z, r) {
    let h = 13 + 20 * fbm(x * 0.0034 + 7, z * 0.0034, 5) + 5 * fbm(x * 0.016, z * 0.016, 3);
    h += smooth(430, 760, r) * 46 * (0.35 + ridged(x * 0.0042, z * 0.0042, 4)) * 0.9 + smooth(430, 1500, r) * 430 * Math.max(0, ridged(x * 0.00125 + 2.2, z * 0.00125 - 4, 6) - 0.28);
    return withLake(x, z, floor(h, 1.2), -3.2);
  },
  canyon(x, z, r) { // flat washes between stepped mesas
    const m = fbm(x * 0.0046 + 31, z * 0.0046 + 5, 4) + 0.05 * noise(x * 0.03, z * 0.03);
    let h = 9 + 9 * fbm(x * 0.0044, z * 0.0044, 4) + 1.6 * fbm(x * 0.022, z * 0.022, 3);
    h += smooth(0.07, 0.13, m) * 17 + smooth(0.17, 0.22, m) * 19 + smooth(0.29, 0.33, m) * 14;
    const f = fbm(x * 0.0017 - 8, z * 0.0017 + 3, 5); h += smooth(520, 860, r) * (smooth(-0.02, 0.03, f) * 62 + smooth(0.09, 0.13, f) * 70 + smooth(0.20, 0.25, f) * 90);
    return withLake(x, z, floor(h, 1.0), -2.2);
  },
  forest(x, z, r) {
    let h = 11 + 19 * fbm(x * 0.0038 + 40, z * 0.0038 + 12, 5) + 3.6 * fbm(x * 0.018, z * 0.018, 3);
    h += smooth(440, 1200, r) * (60 + 190 * Math.max(0, fbm(x * 0.0015 + 3, z * 0.0015, 5) + 0.32));
    return withLake(x, z, floor(h, 1.0), -2.8);
  },
  coast(x, z, r) { // open sea to the east, a volcano inland
    let h = 9 + 15 * fbm(x * 0.0040 - 21, z * 0.0040 + 60, 5) + 3 * ridged(x * 0.017, z * 0.017, 3);
    h += smooth(430, 1100, r) * 95 * Math.max(0, ridged(x * 0.0019 + 9, z * 0.0019, 5) - 0.25);
    const d = Math.hypot(x + 1350, z + 1050); h += Math.max(0, 1 - d / 1500) ** 1.7 * 860 * (1 - 0.32 * smooth(170, 0, d)) * (1 + 0.10 * ridged(Math.atan2(z + 1050, x + 1350) * 5, d * 0.002, 3));
    const u = x + 26 * noise(z * 0.0075 + 3, 1.5) + 7 * noise(z * 0.03, 8) + 62 * Math.exp(-(((z + 235) / 62) ** 2)); h = lerp(floor(h, 0.9), 2.4 + 1.2 * noise(x * 0.02, z * 0.02), smooth(190, 290, u) * smooth(520, 400, Math.abs(z)));
    return lerp(h, -6.5, smooth(322, 400, u)) - smooth(400, 900, x) * 6;
  },
};
// Natural land height before the road is cut into it. Also used beyond the grid for the far landscape.
export const baseHeight = (x, z) => LAND[MAP.id](x, z, Math.hypot(x, z));

// ---- circuit -------------------------------------------------------------
export function buildTrack() {
  const CP = MAP.cp, JUMPS = MAP.jumps, ice = MAP.water === 'ice', n = CP.length, raw = [];
  for (let i = 0; i < n; i++) {
    const p0 = CP[(i + n - 1) % n], p1 = CP[i], p2 = CP[(i + 1) % n], p3 = CP[(i + 2) % n];
    const d1 = Math.pow(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), 0.5), d2 = Math.pow(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), 0.5), d3 = Math.pow(Math.hypot(p3[0] - p2[0], p3[1] - p2[1]), 0.5);
    for (let k = 0; k < 100; k++) {
      const t = k / 100, out = [];
      for (let c = 0; c < 2; c++) {
        const m1 = d2 * ((p1[c] - p0[c]) / d1 - (p2[c] - p0[c]) / (d1 + d2) + (p2[c] - p1[c]) / d2);
        const m2 = d2 * ((p2[c] - p1[c]) / d2 - (p3[c] - p1[c]) / (d2 + d3) + (p3[c] - p2[c]) / d3);
        const a = 2 * p1[c] - 2 * p2[c] + m1 + m2, b = -3 * p1[c] + 3 * p2[c] - 2 * m1 - m2;
        out.push(((a * t + b) * t + m1) * t + p1[c]);
      }
      raw.push(out);
    }
  }
  // even arc-length resample, ~1 m
  const cum = [0]; for (let i = 0; i < raw.length; i++) { const a = raw[i], b = raw[(i + 1) % raw.length]; cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const len = cum[raw.length], M = Math.round(len), ds = len / M;
  const T = { M, ds, len, x: new Float32Array(M), z: new Float32Array(M), y: new Float32Array(M), tx: new Float32Array(M), tz: new Float32Array(M), k: new Float32Array(M), w: new Float32Array(M), bank: new Float32Array(M), lake: new Float32Array(M), line: new Float32Array(M), spd: new Float32Array(M) };
  for (let i = 0, j = 0; i < M; i++) {
    const s = i * ds; while (cum[j + 1] < s) j++;
    const t = (s - cum[j]) / (cum[j + 1] - cum[j]), a = raw[j], b = raw[(j + 1) % raw.length];
    T.x[i] = lerp(a[0], b[0], t); T.z[i] = lerp(a[1], b[1], t);
  }
  const W = i => ((i % M) + M) % M; T.W = W;
  for (let i = 0; i < M; i++) { const a = W(i - 2), b = W(i + 2); let dx = T.x[b] - T.x[a], dz = T.z[b] - T.z[a]; const l = Math.hypot(dx, dz); T.tx[i] = dx / l; T.tz[i] = dz / l; }
  const kr = new Float32Array(M);
  for (let i = 0; i < M; i++) { const a = W(i - 5), b = W(i + 5); kr[i] = (T.tx[a] * T.tz[b] - T.tz[a] * T.tx[b]) / (10 * ds); }
  const blur = (src, r) => { const o = new Float32Array(M); let s = 0; for (let i = -r; i <= r; i++) s += src[W(i)]; for (let i = 0; i < M; i++) { o[i] = s / (2 * r + 1); s += src[W(i + r + 1)] - src[W(i - r)]; } return o; };
  T.k = blur(kr, 6);                       // >0: turning right (x→z rotation)
  const h0 = new Float32Array(M);
  for (let i = 0; i < M; i++) {
    const l = lakeD(T.x[i], T.z[i]), b = Math.min(baseHeight(T.x[i], T.z[i]), MAP.top || 34); T.lake[i] = ice ? 1 - smooth(0.98, 1.12, l) : 0;
    h0[i] = ice ? (l < 1.3 ? 0 : b) : Math.max(b, -0.24);
  }
  let y = blur(blur(blur(h0, 26), 26), 18);
  // the road runs level over ice; elsewhere it dips just under the surface to make a ford
  for (let i = 0; i < M; i++) y[i] = ice ? lerp(Math.max(y[i], 0.35), 0, 1 - smooth(0.86, 1.12, lakeD(T.x[i], T.z[i]))) : (h0[i] < 0.1 ? -0.22 : y[i]);
  y = blur(blur(y, 12), 12);
  const GR = MAP.slope || 0.17;
  for (let p = 0; p < 2; p++) { for (let i = 0; i < 2 * M; i++) y[W(i)] = Math.min(y[W(i)], y[W(i - 1)] + GR * ds); for (let i = 2 * M; i > 0; i--) y[W(i)] = Math.min(y[W(i)], y[W(i + 1)] + GR * ds); y = blur(y, 9); }   // no grade steeper than 17%
  for (let i = 0; i < M; i++) T.lake[i] *= 1 - smooth(0.02, 0.16, y[i]);
  for (const [f, hgt] of JUMPS) {
    const c = Math.round(f * M), up = 20, dn = 9;
    for (let d = -up; d <= dn; d++) { const t = d <= 0 ? (d + up) / up : 1 - d / dn; y[W(c + d)] += hgt * (d <= 0 ? t * t * (1.6 - 0.6 * t) : t * t * (3 - 2 * t)); }
  }
  T.y = y;
  for (let i = 0; i < M; i++) { T.w[i] = 7.2 + 1.3 * noise(i * 0.013, 4.2) + 1.3 * T.lake[i] + (i < 60 || i > M - 90 ? 1.2 : 0); T.bank[i] = clamp(T.k[i] * 5.5, -0.1, 0.1) * (1 - T.lake[i]); }
  T.w = blur(T.w, 10); T.bank = blur(T.bank, 12);

  // racing line: relax lateral offsets towards a smoother path
  const S = 4, P = Math.floor(M / S), o = new Float64Array(P);
  const px = i => T.x[i * S] - T.tz[i * S] * o[i], pz = i => T.z[i * S] + T.tx[i * S] * o[i];
  for (let it = 0; it < 900; it++) for (let i = 0; i < P; i++) {
    const a = (i + P - 1) % P, b = (i + 1) % P, a2 = (i + P - 5) % P, b2 = (i + 5) % P;
    const mx = (px(a) + px(b)) * 0.3 + (px(a2) + px(b2)) * 0.2, mz = (pz(a) + pz(b)) * 0.3 + (pz(a2) + pz(b2)) * 0.2;
    const j = i * S, lim = T.w[j] - 2.4;
    const want = (mx - T.x[j]) * -T.tz[j] + (mz - T.z[j]) * T.tx[j];
    o[i] = clamp(lerp(o[i], want, 0.6), -lim, lim);
  }
  for (let i = 0; i < M; i++) { const a = Math.floor(i / S) % P, b = (a + 1) % P; T.line[i] = lerp(o[a], o[b], (i % S) / S); }
  T.line = blur(T.line, 5);
  // target speed from the line's curvature, then braking / acceleration passes
  const lx = i => T.x[W(i)] - T.tz[W(i)] * T.line[W(i)], lz = i => T.z[W(i)] + T.tx[W(i)] * T.line[W(i)];
  const v = new Float32Array(M), GRIP = SURF[MAP.road].mu * 10.8 * 0.90;
  for (let i = 0; i < M; i++) {
    const ax = lx(i) - lx(i - 9), az = lz(i) - lz(i - 9), bx = lx(i + 9) - lx(i), bz = lz(i + 9) - lz(i);
    const kk = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz)) / (9 * ds);
    v[i] = Math.min(56, Math.sqrt(lerp(GRIP, GRIP * 0.68, T.lake[i]) / Math.max(kk, 0.0015)));
  }
  for (let p = 0; p < 2; p++) for (let i = M - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[W(i + 1)] ** 2 + 2 * lerp(GRIP * 0.72, GRIP * 0.48, T.lake[i]) * ds));
  T.spd = v;
  return T;
}

// nearest sample; pass the last index to search locally (keeps laps honest)
export function nearest(T, x, z, last = -1, win = 40) {
  let bi = 0, bd = 1e18;
  if (last < 0) { for (let i = 0; i < T.M; i += 2) { const d = (T.x[i] - x) ** 2 + (T.z[i] - z) ** 2; if (d < bd) { bd = d; bi = i; } } last = bi; win = 3; bd = 1e18; }
  for (let j = -win; j <= win; j++) { const i = T.W(last + j), d = (T.x[i] - x) ** 2 + (T.z[i] - z) ** 2; if (d < bd) { bd = d; bi = i; } }
  return bi;
}
export const lateral = (T, i, x, z) => (x - T.x[i]) * -T.tz[i] + (z - T.z[i]) * T.tx[i];

// ---- bake height grid ----------------------------------------------------
export function buildTerrain(T) {
  const ice = MAP.water === 'ice', G = N + 1, H = new Float32Array(G * G), lat = new Float32Array(G * G).fill(99), idx = new Int32Array(G * G).fill(-1), dist = new Float32Array(G * G).fill(1e9);
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) H[j * G + i] = baseHeight(i * CELL - HALF, j * CELL - HALF);
  const R = 44, rc = Math.ceil(R / CELL);
  for (let s = 0; s < T.M; s += 2) {
    const cx = Math.round((T.x[s] + HALF) / CELL), cz = Math.round((T.z[s] + HALF) / CELL);
    for (let j = Math.max(0, cz - rc); j <= Math.min(N, cz + rc); j++) for (let i = Math.max(0, cx - rc); i <= Math.min(N, cx + rc); i++) {
      const dx = i * CELL - HALF - T.x[s], dz = j * CELL - HALF - T.z[s], d = dx * dx + dz * dz, q = j * G + i;
      if (d < dist[q]) { dist[q] = d; idx[q] = s; }
    }
  }
  for (let q = 0; q < G * G; q++) {
    const s0 = idx[q]; if (s0 < 0) continue;
    const x = (q % G) * CELL - HALF, z = Math.floor(q / G) * CELL - HALF;
    const along = (x - T.x[s0]) * T.tx[s0] + (z - T.z[s0]) * T.tz[s0];
    const f = s0 + along / T.ds, a = T.W(Math.floor(f)), b = T.W(a + 1), t = f - Math.floor(f);
    const l = lateral(T, s0, x, z), ad = Math.sqrt(dist[q]) > Math.abs(l) + 3 ? Math.sqrt(dist[q]) : Math.abs(l);
    lat[q] = Math.sign(l || 1) * ad;
    if (ad > R - 2) continue;
    const w = T.w[s0], lk = T.lake[s0], ty = lerp(T.y[a], T.y[b], t), fd = ice ? 0 : smooth(0.55, 0.05, ty);
    const road = ty - clamp(l, -w - 3, w + 3) * T.bank[s0] + 0.05 * noise(x * 0.16, z * 0.16) * (1 - lk);
    let berm = (1 - lk) * MAP.berm * (1 - fd) * smooth(w - 0.2, w + 1.7, ad) * (1 - 0.6 * smooth(w + 2.2, w + 6, ad)) * (0.8 + 0.5 * noise(x * 0.11, z * 0.11));
    if (lk > 0.5 && ty < 0.09) { // on the ice: just two low ridges of ploughed snow
      const ridge = Math.exp(-(((ad - w - 1.2) / 0.95) ** 2)) * 0.42 * (0.75 + 0.6 * noise(x * 0.2, z * 0.2));
      const nat = lerp(Math.min(H[q], -0.35), H[q], smooth(w + 2, w + 16, ad));
      H[q] = ridge > 0.02 ? Math.max(nat, ridge) : nat; continue;
    }
    const cut = road + berm, natural = H[q];
    const near = lerp(lerp(0.35, Math.min(natural, -0.3), fd), natural, smooth(w + 8, w + 26, ad));
    H[q] = lerp(cut, Math.max(natural, near), smooth(w + 3.5, w + MAP.blend, ad));
    if (ad < w + 2) H[q] = Math.max(H[q], ice ? (lk > 0.02 ? -0.05 : 0.02) : -0.3);
  }
  return { G, H, lat, idx };
}
export function sampler(ter) {
  const { H, G } = ter;
  const land = (x, z) => {
    let u = clamp((x + HALF) / CELL, 0, N - 0.001), v = clamp((z + HALF) / CELL, 0, N - 0.001);
    const i = u | 0, j = v | 0; u -= i; v -= j; const q = j * G + i;
    return u + v < 1 ? H[q] + (H[q + 1] - H[q]) * u + (H[q + G] - H[q]) * v : H[q + G + 1] + (H[q + G] - H[q + G + 1]) * (1 - u) + (H[q + 1] - H[q + G + 1]) * (1 - v);
  };
  return { land, ground: MAP.water === 'ice' ? (x, z) => { const h = land(x, z); return h < LAKE_Y ? LAKE_Y : h; } : land };
}

// ---- scenery placement (also gives the physics its solid objects) --------
export function placeScenery(T, ter) {
  const { land } = sampler(ter), G = ter.G, r = rng(4242), trees = [], rocks = [];
  const latAt = (x, z) => { const i = Math.round((x + HALF) / CELL), j = Math.round((z + HALF) / CELL); return i < 0 || j < 0 || i > N || j > N ? 99 : Math.abs(ter.lat[j * G + i]); };
  const wAt = (x, z) => { const i = Math.round((x + HALF) / CELL), j = Math.round((z + HALF) / CELL); const s = ter.idx[j * G + i]; return s < 0 ? 0 : T.w[s]; };
  const occ = new Map(), key = (x, z) => Math.floor(x / 3.2) + ',' + Math.floor(z / 3.2);
  for (let tries = 0; tries < 60000 && trees.length < MAP.treeN; tries++) {
    let x, z;
    if (r() < 0.62) { const s = (r() * T.M) | 0, o = (T.w[s] + 5.5 + Math.pow(r(), 1.6) * 60) * (r() < 0.5 ? -1 : 1); x = T.x[s] - T.tz[s] * o; z = T.z[s] + T.tx[s] * o; }
    else { x = (r() - 0.5) * (WORLD - 20); z = (r() - 0.5) * (WORLD - 20); }
    if (Math.abs(x) > HALF - 8 || Math.abs(z) > HALF - 8) continue;
    if (latAt(x, z) < wAt(x, z) + 5.5) continue;
    if (lakeD(x, z) < 1.12 || land(x, z) < 0.5) continue;
    const dens = fbm(x * 0.011, z * 0.011, 3) + (MAP.id === 'forest' ? 0.42 : 0.22); if (dens < r() * 0.5 - 0.05) continue;
    const h = land(x, z), sl = Math.hypot(land(x + 2, z) - h, land(x, z + 2) - h) / 2; if (sl > (MAP.id === 'canyon' ? 0.4 : 0.75) || h > 95) continue;
    // keep the start area open for the crowd and gantry
    const s = nearest(T, x, z); if ((s < 45 || s > T.M - 95) && Math.abs(lateral(T, s, x, z)) < T.w[s] + 11) continue;
    const k = key(x, z); if (occ.has(k)) continue; occ.set(k, 1);
    trees.push({ x, y: h - 0.25, z, h: (MAP.trees === 'cactus' ? 2.6 + r() * 3.4 : MAP.trees === 'spire' ? 2.2 + Math.pow(r(), 2) * 8 : 8 + r() * 9 * (0.7 + dens)), r: r() * 6.283, v: (r() * 3) | 0, t: r() });
  }
  for (let tries = 0; tries < 6000 && rocks.length < MAP.rockN; tries++) {
    const s = (r() * T.M) | 0, o = (T.w[s] + 5 + Math.pow(r(), 2) * 70) * (r() < 0.5 ? -1 : 1), x = T.x[s] - T.tz[s] * o, z = T.z[s] + T.tx[s] * o;
    if (latAt(x, z) < wAt(x, z) + 4.5 || lakeD(x, z) < 0.98 || land(x, z) < -1.5 || Math.abs(x) > HALF - 8 || Math.abs(z) > HALF - 8 || s < 60 || s > T.M - 110) continue;
    const k = key(x, z); if (occ.has(k)) continue; occ.set(k, 1);
    const size = 0.5 + Math.pow(r(), 3) * 2.6; rocks.push({ x, y: land(x, z) - size * 0.25, z, s: size, r: r() * 6.283, t: r() });
  }
  const tufts = []; if (MAP.tufts) for (let tries = 0; tries < 40000 && tufts.length < MAP.tufts[2]; tries++) {
    const s = (r() * T.M) | 0, o = (T.w[s] + 0.9 + Math.pow(r(), 1.8) * 34) * (r() < 0.5 ? -1 : 1), x = T.x[s] - T.tz[s] * o, z = T.z[s] + T.tx[s] * o; if (Math.abs(x) > HALF - 8 || Math.abs(z) > HALF - 8 || latAt(x, z) < wAt(x, z) + 0.7) continue; const h = land(x, z); if (h < 0.35 || Math.hypot(land(x + 1, z) - h, land(x, z + 1) - h) > 0.6) continue; if (fbm(x * 0.05, z * 0.05, 2) + 0.35 < r() * 0.7) continue;
    tufts.push({ x, y: h - 0.04, z, h: 0.35 + r() * 0.55, r: r() * 6.283, t: r() });
  }
  // barriers on the outside of the fastest / tightest corners, and beside the grid
  const fences = [];
  const run = (a, b, side) => { for (let i = a, n = 0; i < b; i += 4, n++) { const s = T.W(i), e = T.W(i + 4), o = side * (T.w[s] + 2.6), o2 = side * (T.w[e] + 2.6); fences.push({ x: T.x[s] - T.tz[s] * o, z: T.z[s] + T.tx[s] * o, x2: T.x[e] - T.tz[e] * o2, z2: T.z[e] + T.tx[e] * o2, s, side, n }); } };
  run(T.M - 88, T.M + 40, 1); run(T.M - 88, T.M + 40, -1);
  let i = 60; while (i < T.M - 110) {
    if (Math.abs(T.k[i]) > 0.0155 && T.lake[i] < 0.02 && T.y[i] > 0.4) { let j = i; while (j < T.M - 110 && Math.abs(T.k[j]) > 0.012 && T.lake[j] < 0.02 && T.y[j] > 0.4) j++; if (j - i > 14) run(i - 6, j + 4, T.k[i] > 0 ? -1 : 1); i = j + 10; } else i++;
  }
  return { trees, rocks, fences, tufts, solids: makeSolids({ trees, rocks, fences }, land) };
}

// Grid slot n (0 = pole) just behind the start line
export function gridSlot(T, n) {
  const i = T.W(T.M - 8 - n * 7), o = (n % 2 ? -1 : 1) * 2.7;
  return { i, x: T.x[i] - T.tz[i] * o, z: T.z[i] + T.tx[i] * o, yaw: Math.atan2(T.tx[i], T.tz[i]) };
}

// soft patches on the road (mud, puddles); the ground shader reads the same values from a baked texture
export const patchAt = (x, z) => MAP.ground.wet ? smooth(0.10, 0.24, fbm(x * 0.031 + 70, z * 0.031 - 13, 3)) * MAP.ground.wet : 0;

// spatial hash of everything solid, for the physics
export function makeSolids({ trees, rocks, fences }, land) {
  const cell = 8, hash = new Map(), add = (x, z, rad, top) => { const k = Math.floor(x / cell) * 4096 + Math.floor(z / cell); let a = hash.get(k); if (!a) hash.set(k, a = []); a.push(x, z, rad, top); };
  for (const t of trees) add(t.x, t.z, MAP.trees === 'spire' ? t.h * 0.17 : 0.28 + t.h * 0.012, t.y + t.h * 0.6);
  for (const k of rocks) if (k.s > 0.8) add(k.x, k.z, k.s * 0.72, k.y + k.s * 0.9);
  for (const f of fences) for (let q = 0; q < 4; q++) { const t = q / 4, x = lerp(f.x, f.x2, t), z = lerp(f.z, f.z2, t); add(x, z, 0.35, land(x, z) + 1.6); }
  return (x, z, fn) => { const ci = Math.floor(x / cell), cj = Math.floor(z / cell); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const l = hash.get((ci + a) * 4096 + cj + b); if (l) for (let q = 0; q < l.length; q += 4) fn(l[q], l[q + 1], l[q + 2], l[q + 3]); } };
}
// data that came from the worker has lost its functions
export function reviveMapData(d) { const M = d.T.M; d.T.W = i => ((i % M) + M) % M; const s = sampler(d.ter); d.sc.solids = makeSolids(d.sc, s.land); return s; }
