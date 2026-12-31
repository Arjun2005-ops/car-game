// Everything about a map that is pure arithmetic: road, land, scenery positions, light and shadow maps.
// No three.js here, so it can run in a background worker (mapworker.js) while the menu stays smooth.
import { MAP, SUN, N, CELL, HALF, clamp, smooth, patchAt, setMap, buildTrack, buildTerrain, placeScenery } from './track.js';

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function half(v) { f32[0] = v; const x = u32[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112, m = x & 0x7fffff; if (e <= 0) return e < -10 ? s : s | ((m | 0x800000) >> (14 - e)); if (e >= 31) return s | 0x7bff; return s | (e << 10) | (m >> 13); }

// Normals, height and ambient occlusion; road mask, mountain shadow and long tree shadows; soft patches on the road.
function bakeMaps(T, ter, sc) {
  const { G, H, lat, idx } = ter, nd = new Uint16Array(G * G * 4), md = new Uint8Array(G * G * 4), ax = new Uint8Array(G * G * 4);
  const at = (i, j) => H[clamp(j, 0, N) * G + clamp(i, 0, N)];
  const blurH = new Float32Array(G * G); // cheap wide blur for AO
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) blurH[j * G + i] = (at(i - 5, j) + at(i + 5, j) + at(i, j - 5) + at(i, j + 5) + at(i - 3, j - 3) + at(i + 3, j - 3) + at(i - 3, j + 3) + at(i + 3, j + 3)) / 8;
  const tree = new Float32Array(G * G).fill(1), occ = new Float32Array(G * G).fill(1), tan = SUN.y / Math.hypot(SUN.x, SUN.z), sx = -SUN.x / Math.hypot(SUN.x, SUN.z), sz = -SUN.z / Math.hypot(SUN.x, SUN.z);
  for (const t of sc.trees) {
    const len = t.h / tan * 0.85, st = Math.ceil(len / 0.9);
    for (let k = 0; k <= st; k++) { const u = k / st, w = t.h * (MAP.trees === 'cactus' ? .07 : MAP.trees === 'spire' ? .16 : .19) * (1 - u) + 0.3, cx = t.x + sx * len * u, cz = t.z + sz * len * u, r = Math.ceil(w / CELL); const ci = Math.round((cx + HALF) / CELL), cj = Math.round((cz + HALF) / CELL);
      for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const i = ci + a, j = cj + b; if (i < 0 || j < 0 || i > N || j > N) continue; const d = Math.hypot(i * CELL - HALF - cx, j * CELL - HALF - cz), s = 1 - 0.85 * smooth(w + 0.8, w * 0.35, d) * (1 - u * 0.35); const q = j * G + i; if (s < tree[q]) tree[q] = s; } }
    const ci = Math.round((t.x + HALF) / CELL), cj = Math.round((t.z + HALF) / CELL); for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) { const i = ci + a, j = cj + b; if (i < 0 || j < 0 || i > N || j > N) continue; occ[j * G + i] *= 1 - 0.4 * Math.exp(-(a * a + b * b) / 4); }
  }
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
    const q = j * G + i, h = H[q], a = at(i - 1, j) - at(i + 1, j), b = at(i, j - 1) - at(i, j + 1), l = 1 / Math.hypot(a, 2 * CELL, b);
    nd[q * 4] = half(a * l); nd[q * 4 + 1] = half(b * l); nd[q * 4 + 2] = half(h); nd[q * 4 + 3] = half(clamp(1 - Math.max(0, blurH[q] - h) * 0.33, 0.35, 1) * occ[q]);
    let sh = 1; // march towards the sun
    if ((i & 1) === 0 && (j & 1) === 0) { let d = 3; const hx = Math.max(h, 0); for (let k = 0; k < 40 && d < 420; k++) { const u = i - sx * d / CELL, v = j - sz * d / CELL; if (u < 0 || v < 0 || u > N || v > N) break; const g = H[(v | 0) * G + (u | 0)] - (hx + d * tan); if (g > -0.02 * d) { sh = Math.min(sh, clamp(-g / (0.02 * d + 0.1), 0, 1)); if (sh <= 0) break; } d *= 1.17; } }
    else sh = -1;
    const s = idx[q], w = s < 0 ? 0 : T.w[s]; md[q * 4] = s < 0 ? 0 : 255 * smooth(w + 0.9, w - 0.7, Math.abs(lat[q])); md[q * 4 + 1] = sh < 0 ? 0 : 1 + 254 * sh; md[q * 4 + 2] = 255 * tree[q]; md[q * 4 + 3] = 255 * clamp(lat[q] / 32 + 0.5, 0, 1);
  }
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { if (!(i & 1) && !(j & 1)) continue; const i0 = i & ~1, j0 = j & ~1, i1 = Math.min(N, i0 + (i & 1) * 2), j1 = Math.min(N, j0 + (j & 1) * 2); md[(j * G + i) * 4 + 1] = (md[(j0 * G + i0) * 4 + 1] + md[(j0 * G + i1) * 4 + 1] + md[(j1 * G + i0) * 4 + 1] + md[(j1 * G + i1) * 4 + 1]) / 4; }
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const q = (j * G + i) * 4, x = i * CELL - HALF, z = j * CELL - HALF; ax[q] = md[q] ? 255 * patchAt(x, z) : 0; ax[q + 3] = 255; }
  return { nd, md, ax };
}
export function buildMapData(id) {
  setMap(id); const T = buildTrack(), ter = buildTerrain(T), sc = placeScenery(T, ter), b = bakeMaps(T, ter, sc);
  delete T.W; delete sc.solids; return { id, T, ter, sc, ...b };        // functions can't cross to the page; reviveMapData adds them back
}
export const buffersOf = d => [d.nd.buffer, d.md.buffer, d.ax.buffer, d.ter.H.buffer, d.ter.lat.buffer, d.ter.idx.buffer];
