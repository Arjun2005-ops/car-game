// Four rally cars modelled in code: lofted shells with real wheel arches, painted liveries, glass, lamps; and one tube-frame buggy.
import * as THREE from '../vendor/three.module.min.js';
import { patch, canvas, merge, tint } from './world.js';
import { clamp, lerp, smooth, MAP } from './track.js';
import { SURF } from './maps.js';
import { CARS } from './vehicles.js';

export const PAINTS = [
  { name: 'Signal', a: '#e2311d', b: '#f6f7f8', c: '#14171b' }, { name: 'Glacier', a: '#f3f5f7', b: '#1277c9', c: '#e2311d' },
  { name: 'Citron', a: '#f4cc12', b: '#15181c', c: '#f6f7f8' }, { name: 'Pine', a: '#0d6b52', b: '#f1e6c8', c: '#f4a31a' },
  { name: 'Night', a: '#1a1e25', b: '#ff5a1f', c: '#dfe5ea' }, { name: 'Fjord', a: '#1357b0', b: '#f4cc12', c: '#f6f7f8' },
  { name: 'Berry', a: '#a8215f', b: '#f6d7e4', c: '#1a1e25' }, { name: 'Copper', a: '#d8671c', b: '#17324a', c: '#f3f0e8' },
];
const lin = (pts, z) => { if (z <= pts[0][0]) return pts[0][1]; for (let i = 1; i < pts.length; i++) if (z <= pts[i][0]) { const [a, b] = pts[i - 1], [c, d] = pts[i], t = (z - a) / (c - a); return lerp(b, d, t * t * (3 - 2 * t) * .5 + t * .5); } return pts[pts.length - 1][1]; };
// heights are measured from the ground; z runs from tail to nose
const SHAPE = {
  hatch: { z0: -2.02, z1: 2.06, wy: .35, ar: .425, flare: .062, top: 1.45, crease: .60, w: [[-2.02, .70], [-1.9, .80], [-1.6, .865], [0, .872], [1.4, .868], [1.8, .80], [1.98, .70], [2.06, .60]],
    belt: [[-2.02, .86], [-1.85, .98], [-1.2, .985], [0, .95], [.9, .915], [1.5, .845], [1.9, .74], [2.06, .64]], crown: [[-2.02, .90], [-1.85, 1.01], [.9, .965], [1.5, .90], [1.9, .785], [2.06, .66]], sill: [[-2.02, .40], [-1.75, .29], [-.8, .235], [.8, .235], [1.75, .25], [2.06, .30]],
    roof: [[-1.86, .99], [-1.52, 1.30], [-1.32, 1.385], [-.9, 1.425], [-.2, 1.43], [.12, 1.40], [.30, 1.335], [.98, .955]], cab: [-1.86, .98], cy: .93, cw: [.775, .575], wins: [[-.34, .74], [-1.18, -.42], [-1.60, -1.27]], ws: [.19, .955], rs: [-1.84, -1.50], decal: [.876, .635, .16, 1], bulge: [.85, 1.95], num: -.6 },
  coupe: { z0: -2.12, z1: 2.16, wy: .335, ar: .405, flare: .075, top: 1.32, crease: .66, w: [[-2.12, .72], [-1.98, .79], [-1.5, .81], [0, .80], [1.5, .80], [2.0, .775], [2.16, .73]],
    belt: [[-2.12, .82], [-1.9, .86], [-1.2, .87], [0, .845], [.9, .84], [1.7, .80], [2.16, .74]], crown: [[-2.12, .85], [-1.9, .90], [-1.3, .905], [0, .87], [.9, .885], [1.7, .85], [2.16, .77]], sill: [[-2.12, .42], [-1.7, .28], [-.8, .215], [.9, .215], [1.8, .24], [2.16, .32]],
    roof: [[-1.52, .875], [-1.02, 1.17], [-.82, 1.245], [-.5, 1.275], [-.1, 1.275], [.08, 1.245], [.72, .865]], cab: [-1.52, .72], cy: .835, cw: [.70, .525], wins: [[-.38, .50], [-.92, -.46]], ws: [.0, .70], rs: [-1.49, -.98], decal: [.812, .56, .12, .92], bulge: [.75, 2.0], num: -.36 },
  truck: { z0: -2.46, z1: 2.42, wy: .46, ar: .565, flare: .10, top: 1.95, crease: .66, w: [[-2.46, .86], [-2.3, .93], [0, .94], [1.9, .93], [2.25, .87], [2.42, .78]],
    belt: [[-2.46, 1.16], [0, 1.16], [1.05, 1.15], [1.9, 1.09], [2.25, 1.0], [2.42, .92]], crown: [[-2.46, 1.17], [-.75, 1.17], [1.05, 1.215], [1.9, 1.16], [2.25, 1.05], [2.42, .95]], sill: [[-2.46, .66], [-1.9, .56], [-.8, .50], [.9, .50], [1.9, .54], [2.42, .62]],
    roof: [[-.86, 1.16], [-.80, 1.66], [-.68, 1.80], [-.4, 1.84], [.18, 1.84], [.40, 1.78], [1.12, 1.18]], cab: [-.86, 1.12], cy: 1.13, cw: [.86, .68], wins: [[.05, .88], [-.66, -.03]], ws: [.30, 1.09], rs: [-.855, -.79], decal: [.952, .86, .28, 1.1], bulge: [1.0, 2.2], num: -.16 },
};
function grid(rows, cols, fn) { // fn(i,j) -> [x,y,z,u,v]
  const p = [], q = [], ix = []; for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) { const a = fn(i, j); p.push(a[0], a[1], a[2]); q.push(a[3] || 0, a[4] || 0); if (i < rows && j < cols) { const k = i * (cols + 1) + j; ix.push(k, k + 1, k + cols + 1, k + 1, k + cols + 2, k + cols + 1); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(q, 2)); g.setIndex(ix); g.computeVertexNormals(); return g;
}
const mirror = g => { const h = g.clone(), p = h.attributes.position, n = h.attributes.normal; for (let i = 0; i < p.count; i++) { p.setX(i, -p.getX(i)); n.setX(i, -n.getX(i)); } const a = Array.from(h.index.array); for (let i = 0; i < a.length; i += 3) [a[i], a[i + 1]] = [a[i + 1], a[i]]; h.setIndex(a); return h; };
const flip = g => { const a = Array.from(g.index.array); for (let i = 0; i < a.length; i += 3) [a[i], a[i + 1]] = [a[i + 1], a[i]]; g.setIndex(a); g.computeVertexNormals(); return g; };
// texture layout: top half = side view, bottom half = plan view
const maps = (z0, z1, top) => ({ side: (z, y) => [(z - z0) / (z1 - z0), .5 + clamp((y - .2) / (top - .2), 0, 1) * .5], plan: (z, x) => [(z - z0) / (z1 - z0), clamp(.25 + x / 2 * .5, 0, .5)] });

function shell(H, spec) {
  const { side: uS, plan: uT } = maps(H.z0, H.z1, H.top), WZ = [spec.zf, spec.zr], belt = z => lin(H.belt, z), crown = z => lin(H.crown, z), roof = z => lin(H.roof, z);
  const halfW = z => { let w = lin(H.w, z); for (const c of WZ) w += H.flare * smooth(H.ar + .175, H.ar - .065, Math.abs(z - c)); return w; };
  const sill = z => { let y = lin(H.sill, z); for (const c of WZ) { const d = Math.abs(z - c); if (d < H.ar) y = Math.max(y, H.wy + Math.sqrt(H.ar * H.ar - d * d)); } return Math.min(y, belt(z) - .02); };
  const Rn = 120, zs = i => lerp(H.z0, H.z1, i / Rn), lo = H.sill[2][1];
  const side = grid(Rn, 9, (i, j) => { const z = zs(i), t = j / 9, y0 = sill(z), y1 = belt(z), w = halfW(z), y = lerp(y0, y1, t), k = clamp((y - lo) / (y1 - lo), 0, 1); return [w * (1 - .055 * Math.pow(Math.abs(k - .52) / .52, 2.2)) - .014 * smooth(.05, 0, Math.abs(k - H.crease)), y, z, ...uS(z, y)]; });
  const [b0, b1] = H.bulge, top = grid(Rn, 8, (i, j) => { const z = zs(i), t = j / 8, w = halfW(z) * .945, y0 = belt(z), y1 = crown(z), x = w * (1 - t), bulge = (z > b0 && z < b1) ? .022 * smooth(.62, .5, Math.abs(x) / w) * smooth(b1, b1 - .25, z) * smooth(b0, b0 + .15, z) : 0; return [x, lerp(y0, y1, Math.sqrt(t)) + bulge, z, ...uT(z, x)]; });
  const cap = (z, s) => grid(6, 6, (i, j) => { const x = (j / 6) * halfW(z) * .94, y = lerp(sill(z), belt(z) + (crown(z) - belt(z)) * Math.sqrt(1 - j / 6), i / 6); return [x, y, z + s * (s > 0 ? .05 : .04) * (1 - (j / 6) ** 2), ...uS(z, y)]; }), front = flip(cap(H.z1, 1)), rear = cap(H.z0, -1);
  // cabin: painted frame with glass set into it
  const [c0, c1] = H.cab, rise = z => clamp((roof(z) - H.cy) / (Math.max(...H.roof.map(a => a[1])) - H.cy), 0, 1), gB = z => H.cw[0] * (1 - .10 * smooth(lerp(c0, c1, .72), c1, z) - .05 * smooth(lerp(c0, c1, .25), c0, z)), gT = z => lerp(H.cw[0], H.cw[1], rise(z)) * (1 - .06 * smooth(lerp(c0, c1, .72), c1, z)), cz = []; for (let i = 0; i <= 80; i++) cz.push(lerp(c0, c1, i / 80));
  const paint = [], glass = [], cs = grid(80, 10, (i, j) => { const z = cz[i], t = j / 10, y = lerp(H.cy, roof(z) - .012, t); return [lerp(gB(z), gT(z), t) + .02 * Math.sin(t * 3.14), y, z, ...uS(z, y)]; }), ct = grid(80, 10, (i, j) => { const z = cz[i], t = j / 10, x = gT(z) * (1 - t); return [x, roof(z) - .012 + .04 * Math.sqrt(1 - (1 - t) ** 2) * clamp((roof(z) - H.cy) * 5, 0, 1), z, ...uT(z, x)]; });
  const split = (g, isGlass) => { const a = g.index.array, P = [], Gl = []; for (let i = 0; i < a.length; i += 6) { const q = i / 6, r = Math.floor(q / 10), c = q % 10, z = (cz[r] + cz[r + 1]) / 2; (isGlass(z, (c + .5) / 10) ? Gl : P).push(...Array.from(a.slice(i, i + 6))); } const mk = ix => { const h = g.clone(); h.setIndex(ix); return h; }; paint.push(mk(P)); glass.push(mk(Gl)); };
  split(cs, (z, t) => t > .12 && t < .86 && H.wins.some(([a, b]) => z > a && z < b) && (roof(z) - H.cy) * (1 - t) > .035); split(ct, (z, t) => t > .09 && ((z > H.ws[0] && z < H.ws[1]) || (z > H.rs[0] && z < H.rs[1])));
  const both = a => a.flatMap(g => [g, mirror(g)]); return { paint: merge(both([side, top, front, rear, ...paint])), glass: merge(both(glass)) };
}

const bx = (w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => { const g = new THREE.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); if (rz) g.rotateZ(rz); return g.translate(x, y, z).toNonIndexed(); };
const cy = (r1, r2, h, x, y, z, axis = 'z', n = 20) => { const g = new THREE.CylinderGeometry(r1, r2, h, n); if (axis === 'z') g.rotateX(Math.PI / 2); if (axis === 'x') g.rotateZ(Math.PI / 2); return g.translate(x, y, z).toNonIndexed(); };
const tube = (a, b, r = .022, n = 8) => { const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), g = new THREE.CylinderGeometry(r, r, d.length() + r, n); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); return g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2).toNonIndexed(); };
const ball = (r, x, y, z, sx = 1, sy = 1, sz = 1, ry = 0) => { const g = new THREE.SphereGeometry(r, 16, 10).scale(sx, sy, sz); if (ry) g.rotateY(ry); return g.translate(x, y, z).toNonIndexed(); };
const K = [.018, .02, .023], D = [.035, .037, .042], M = [.32, .33, .35], RED = [.62, .05, .02], CH = [.52, .53, .55];
let WHEEL = null; const GEO = {};
function wheel() { // unit tyre (radius .34) with tread blocks, deep ten-spoke rim and brake disc
  const R = .34, prof = [[.205, -.115], [.255, -.125], [.31, -.122], [.333, -.105], [R, -.07], [R, 0], [R, .07], [.333, .105], [.31, .122], [.255, .125], [.205, .115]].map(a => new THREE.Vector2(...a));
  const W = [tint(new THREE.LatheGeometry(prof, 36).rotateZ(Math.PI / 2).toNonIndexed(), .022, .023, .026)]; for (let k = 0; k < 30; k++) for (const e of [-1, 0, 1]) { const a = (k + (e ? .5 : 0)) / 30 * 6.283; W.push(tint(new THREE.BoxGeometry(.062, .022, .042).rotateY(e * .35).translate(e * .068, R + .005, 0).rotateX(a).toNonIndexed(), .03, .031, .034)); }
  const rimP = [[.208, -.112], [.198, -.1], [.19, -.05], [.186, .05], [.198, .1], [.208, .112]].map(a => new THREE.Vector2(...a)), RM = [new THREE.LatheGeometry(rimP, 36).rotateZ(Math.PI / 2).toNonIndexed()];
  for (let k = 0; k < 10; k++) RM.push(new THREE.BoxGeometry(.028, .165, .026).translate(.066, .118, 0).rotateX(k / 10 * 6.283).toNonIndexed()); RM.push(cy(.05, .058, .05, .07, 0, 0, 'x', 16)); W.push(tint(cy(.135, .135, .02, .015, 0, 0, 'x', 24), .30, .29, .28), tint(cy(.185, .185, .012, -.03, 0, 0, 'x', 24), .02, .02, .022), tint(bx(.05, .12, .06, .03, .1, .06), .75, .06, .02));
  WHEEL = { tyre: merge(W), rim: merge(RM) };
}
const EXTRA = {
  hatch(add) {
    add(bx(1.42, .34, 3.7, 0, .44, 0), K); add(bx(1.5, .5, 1.45, 0, .55, .02), K); add(bx(1.25, .35, .3, 0, .62, 1.75), K); add(bx(1.25, .36, .3, 0, .66, -1.78), K);
    add(bx(1.06, .17, .08, 0, .45, 2.085), K); for (let k = 0; k < 4; k++) add(bx(1.02, .012, .02, 0, .395 + k * .038, 2.128), D); add(bx(.72, .055, .06, 0, .605, 2.10), K); add(bx(1.42, .035, .32, 0, .262, 2.02), D);
    for (const x of [-1, 1]) { add(bx(.035, .10, .30, x * .70, .30, 2.02), D); add(bx(.075, .10, 1.62, x * .865, .245, .02), D); add(bx(.035, .30, .30, x * .79, .30, -1.80, .12), RED); add(bx(.035, .25, .26, x * .79, .30, .76), RED); add(bx(.20, .115, .10, x * .915, 1.02, .60, 0, x * .15), D); add(bx(.12, .03, .05, x * .82, .99, .60), D); add(bx(.24, .13, .06, x * .58, .44, 2.045, 0, x * .25), K); add(bx(.012, .56, .012, x * .871, .66, .72), K); add(bx(.012, .60, .012, x * .871, .66, -.40), K); add(bx(.03, .026, .15, x * .872, .845, -.26), D); }
    add(bx(1.1, .20, .08, 0, .42, -2.05), K); for (let k = -2; k <= 2; k++) add(bx(.02, .15, .14, k * .2, .37, -2.06), D); add(cy(.05, .05, .2, .42, .37, -2.08), M);
    add(bx(1.0, .035, .05, 0, .885, 1.80), D); for (const x of [-.45, -.155, .155, .455]) { add(cy(.128, .10, .13, x, .985, 1.80), D); add(new THREE.TorusGeometry(.122, .012, 6, 22).translate(x, .985, 1.868).toNonIndexed(), M); }
    add(bx(.36, .075, .42, 0, 1.455, -.05, .10), D); add(bx(.30, .045, .02, 0, 1.462, .165, .10), K); add(cy(.006, .006, .42, -.32, 1.62, -.95, 'y', 6), K);
    for (const x of [-.44, .44]) add(bx(.03, .30, .20, x, 1.40, -1.66, -.35), D); add(bx(1.42, .026, .36, 0, 1.565, -1.78, .16), D); add(bx(1.42, .06, .02, 0, 1.612, -1.955, .1), D); add(bx(1.30, .022, .20, 0, 1.44, -1.70, .1), D); for (const x of [-1, 1]) add(bx(.022, .27, .46, x * .715, 1.525, -1.78), D);
    add(new THREE.TorusGeometry(.045, .012, 6, 14).translate(.52, .33, 2.13).toNonIndexed(), [.8, .1, .02]);
    return { head: [ball(.1, .53, .655, 2.005, 1.35, .72, .5, .55), ball(.1, -.53, .655, 2.005, 1.35, .72, .5, -.55), ...[-.45, -.155, .155, .455].map(x => cy(.112, .112, .02, x, .985, 1.868))], tail: [-1, 1].flatMap(x => [bx(.075, .20, .05, x * .70, .80, -2.0, 0, x * .5), bx(.18, .07, .04, x * .585, .80, -2.045, 0, x * .12)]) };
  },
  coupe(add) {
    add(bx(1.32, .30, 3.8, 0, .42, 0), K); add(bx(1.4, .5, 1.45, 0, .52, .05), K); add(bx(1.2, .3, .4, 0, .58, 1.75), K); add(bx(1.2, .3, .4, 0, .60, -1.72), K);
    add(bx(1.28, .20, .07, 0, .60, 2.19), K); for (let k = 0; k < 5; k++) add(bx(1.24, .010, .02, 0, .525 + k * .038, 2.23), CH); add(bx(1.50, .085, .10, 0, .42, 2.24), CH); add(bx(1.48, .085, .10, 0, .47, -2.20), CH); add(bx(.9, .10, .05, 0, .29, 2.16), D);
    for (const x of [-1, 1]) { add(bx(.09, .085, .30, x * .765, .42, 2.10), CH); add(bx(.09, .085, .30, x * .76, .47, -2.06), CH); for (const o of [.545, .345]) add(new THREE.TorusGeometry(.092, .014, 8, 24).translate(x * o, .615, 2.235).toNonIndexed(), CH); add(bx(.055, .07, 1.7, x * .79, .235, .06), D); add(bx(.03, .26, .26, x * .72, .29, -1.76, .12), RED); add(ball(.07, x * .80, .985, .52, .7, .8, 1.1), CH); add(tube([x * .76, .90, .52], [x * .80, .96, .52], .012), CH); add(bx(.012, .50, .012, x * .802, .60, .56), K); add(bx(.012, .52, .012, x * .802, .60, -.50), K); add(bx(.03, .022, .13, x * .803, .775, -.34), CH); }
    add(bx(.98, .035, .05, 0, .835, 2.10), D); for (const x of [-.30, .30]) { add(cy(.125, .10, .12, x, .955, 2.08), D); add(new THREE.TorusGeometry(.12, .012, 6, 22).translate(x, .955, 2.145).toNonIndexed(), CH); }
    add(bx(1.36, .035, .22, 0, .945, -2.0, .34), D); add(bx(.5, .05, .34, 0, .915, 1.25), D); add(bx(.44, .03, .02, 0, .92, 1.425), K); for (const x of [.32, .44]) add(cy(.036, .036, .24, x, .33, -2.14), M); add(cy(.006, .006, .5, .5, 1.12, -1.6, 'y', 6), K);
    return { head: [...[-1, 1].flatMap(x => [.545, .345].map(o => cy(.085, .085, .03, x * o, .615, 2.235))), ...[-.30, .30].map(x => cy(.11, .11, .02, x, .955, 2.145))], tail: [-1, 1].flatMap(x => [.60, .42].map(o => cy(.072, .072, .04, x * o, .70, -2.165))) };
  },
  truck(add, spec, H, uv, paint) {
    add(bx(1.5, .34, 4.4, 0, .72, 0), K); add(bx(1.66, .5, 1.7, 0, .86, .02), K); add(bx(1.4, .4, .4, 0, .86, 2.0), K); add(bx(1.4, .4, .5, 0, .88, -2.1), K);
    add(bx(1.24, .28, .07, 0, .93, 2.44), K); for (let k = 0; k < 5; k++) add(bx(.05, .24, .03, (k - 2) * .24, .93, 2.485), D); add(bx(1.5, .05, .5, 0, .56, 2.28, -.45), M);
    for (const y of [.66, 1.02]) add(tube([-.62, y, 2.60], [.62, y, 2.60], .034), D); for (const x of [-1, 1]) { add(tube([x * .62, .62, 2.60], [x * .56, 1.06, 2.58], .034), D); add(tube([x * .62, .68, 2.60], [x * .62, .66, 2.2], .034), D); add(bx(.10, .07, 1.9, x * .95, .50, 0), D); add(tube([x * 1.02, .47, .75], [x * 1.02, .47, -.75], .035), D); add(bx(.04, .42, .42, x * .92, .46, -2.18, .12), RED); add(bx(.20, .20, .10, x * 1.04, 1.36, .80, 0, x * .15), D); add(bx(.14, .03, .05, x * .94, 1.28, .80), D); add(bx(.012, .62, .012, x * .943, .86, .92), K); add(bx(.012, .62, .012, x * .943, .86, -.06), K); add(bx(.03, .03, .16, x * .944, 1.04, .06), D); }
    // load bed, roll hoop, two spares
    add(bx(1.52, .02, 1.42, 0, 1.182, -1.62), K); add(bx(1.50, .30, 1.38, 0, 1.03, -1.62), K); for (const x of [-1, 1]) { add(tube([x * .74, 1.15, -.98], [x * .66, 1.92, -1.06], .036), D); add(tube([x * .66, 1.92, -1.06], [x * .74, 1.18, -2.25], .034), D); } add(tube([-.66, 1.92, -1.06], [.66, 1.92, -1.06], .036), D); add(tube([-.66, 1.92, -1.06], [.70, 1.2, -1.02], .028), D);
    for (const [x, z] of [[-.28, -1.55], [.30, -1.75]]) { add(new THREE.TorusGeometry(.30, .125, 10, 26).rotateX(Math.PI / 2 - .22).translate(x, 1.36, z).toNonIndexed(), [.022, .023, .026]); add(cy(.19, .19, .10, x, 1.36, z, 'y', 18), M); }
    add(bx(1.2, .06, .06, 0, 1.965, -.98), D); for (let k = 0; k < 5; k++) add(cy(.105, .085, .12, (k - 2) * .245, 2.03, -.96), D); add(tube([.90, 1.18, .98], [.76, 1.86, .30], .034), D); add(cy(.07, .07, .14, .76, 1.93, .28, 'y'), D); add(cy(.055, .055, .26, .62, .62, -2.46), M); void spec; void H; void uv; void paint;
    return { head: [-1, 1].map(x => bx(.26, .20, .05, x * .66, .98, 2.40, 0, x * .32)).concat([-2, -1, 0, 1, 2].map(k => cy(.092, .092, .02, k * .245, 2.03, -.895)), [-.36, .36].map(x => cy(.10, .10, .04, x, .84, 2.62))), tail: [-1, 1].map(x => bx(.10, .30, .05, x * .80, 1.0, -2.47, 0, x * .3)) };
  },
  buggy(add, spec, H, uv, paint) {
    const F0 = [.28, .46, 1.46], F1 = [.31, .74, 1.36], A = [.50, .43, .55], A1 = [.52, .98, .46], R1 = [.45, 1.62, .06], R2 = [.45, 1.60, -.66], B = [.53, .43, -.74], B1 = [.57, 1.02, -.74], C = [.36, .62, -1.44], C1 = [.36, 1.0, -1.40], T = [.20, .21, .225], m = p => [-p[0], p[1], p[2]];
    const link = (a, b, r) => { add(tube(a, b, r), T); add(tube(m(a), m(b), r), T); }, cross = (a, r) => add(tube(a, m(a), r), T);
    for (const [a, b] of [[F0, A], [A, B], [B, C], [F1, A1], [A1, B1], [B1, C1], [A1, R1], [R1, R2], [R2, C1], [B, B1], [A, A1], [F0, F1], [R2, B1], [C, C1], [A1, B], [F1, A], [B, C1]]) link(a, b, .024); for (const p of [F0, F1, A, A1, R1, R2, B, B1, C, C1]) cross(p, .022); add(tube(R1, m(R2), .02), T); add(tube(R2, m(R1), .02), T); add(tube(B1, m(R2), .02), T);
    // body panels carry the paint
    const quad = (a, b, c, d, plan) => { const u = p => plan ? uv.plan(p[2], p[0]) : uv.side(p[2], p[1]), g = grid(1, 1, (i, j) => { const p = i ? (j ? c : d) : (j ? b : a); return [...p, ...u(p)]; }); paint.push(g, flip(g.clone())); }, o = (p, x = 0, y = 0, z = 0) => [p[0] + x, p[1] + y, p[2] + z];
    for (const s of [1, -1]) { const q = p => [p[0] * s, p[1], p[2]]; quad(q(o(F1, .01, .035)), q(o(A1, .02, .02)), q(o(A, .02, .10)), q(o(F0, .02, .02))); quad(q(o(A1, .03, -.06)), q(o(B1, .03, -.08)), q(o(B, .03, .06)), q(o(A, .03, .06))); quad(q(o(B1, .02, 0)), q(o(C1, .02, 0)), q(o(C, .02, .02)), q(o(B, .02, .06))); }
    quad(o(F1, 0, .04), m(o(F1, 0, .04)), m(o(A1, 0, .03)), o(A1, 0, .03), true); quad(o(R1, .02, .03), m(o(R1, .02, .03)), m(o(R2, .02, .03)), o(R2, .02, .03), true); quad(o(F0, 0, .0, .03), m(o(F0, 0, .0, .03)), m(o(F1, 0, .04, .03)), o(F1, 0, .04, .03));
    add(bx(.98, .03, 1.5, 0, .41, -.1), K); add(bx(.62, .02, .95, 0, .44, 1.0), K);
    // driver
    add(bx(.42, .62, .16, 0, .82, -.42, -.22), K); add(bx(.36, .46, .24, 0, .86, -.24, -.18), [.10, .11, .13]); add(bx(.13, .13, .5, .12, .62, .10), [.10, .11, .13]); add(bx(.13, .13, .5, -.12, .62, .10), [.10, .11, .13]); for (const s of [-1, 1]) add(tube([s * .20, 1.0, -.22], [s * .13, .92, .16], .045), [.10, .11, .13]); add(ball(.145, 0, 1.24, -.20, 1, 1.08, 1.12), [.78, .80, .82]); add(ball(.128, 0, 1.235, -.165, 1.02, .55, 1.14), [.02, .02, .025]); add(new THREE.TorusGeometry(.13, .016, 6, 18).rotateX(-.4).translate(0, .93, .19).toNonIndexed(), K);
    // engine in the tail
    add(bx(.44, .34, .42, 0, .74, -1.12), M); for (const s of [-1, 1]) for (let k = 0; k < 4; k++) add(bx(.16, .20, .04, s * .28, .86, -.98 - k * .085, 0, 0, s * .5), [.24, .245, .26]); add(cy(.10, .10, .22, 0, 1.06, -1.12, 'y'), RED); for (const s of [-1, 1]) { add(tube([s * .30, .78, -1.0], [s * .16, .92, -1.62], .034), M); add(tube([s * .16, .92, -1.62], [s * .16, 1.06, -1.82], .040), M); }
    add(tube([-.40, 1.70, .04], [.40, 1.70, .04], .018), D); for (const x of [-.30, -.10, .10, .30]) add(cy(.095, .078, .10, x, 1.76, .06), D); add(cy(.005, .005, 1.1, -.46, 2.1, -.66, 'y', 5), K); add(bx(.012, .16, .24, -.46, 2.56, -.79), [.9, .22, .03]); add(tube([-.42, .52, 1.56], [.42, .52, 1.56], .03), T); for (const s of [-1, 1]) add(tube([s * .30, .52, 1.56], [s * .28, .50, 1.4], .024), T);
    return { head: [...[-.30, -.10, .10, .30].map(x => cy(.082, .082, .02, x, 1.76, .115)), ...[-.17, .17].map(x => cy(.075, .075, .05, x, .62, 1.49))], tail: [-1, 1].map(x => bx(.10, .08, .04, x * .30, 1.02, -1.45)) };
  },
};
const FRAME = { buggy: { z0: -1.6, z1: 1.6, top: 1.7, decal: [.592, .72, -.14, .82], num: -.3 } };
function build(kind) {
  const spec = CARS[kind], H = SHAPE[spec.id], F = H || FRAME[spec.id], T = [], paint = [], s = H ? shell(H, spec) : { paint: null, glass: null }, x = EXTRA[spec.id]((g, c) => T.push(tint(g, ...c)), spec, F, maps(F.z0, F.z1, F.top), paint), low = g => g && g.translate(0, -spec.ride, 0);
  GEO[kind] = { F, paint: low(s.paint || merge(paint)), glass: low(s.glass), trim: low(merge(T)), head: low(merge(x.head)), tail: low(merge(x.tail)) };
}

function livery(P, num, F, spec) {
  const W = 1024, bug = spec.id === 'buggy', c = canvas(W, W, c => {
    const X = z => (z - F.z0) / (F.z1 - F.z0) * W, k = F.top / 1.45, Y = y => W / 2 - clamp((y * k - .2) / (F.top - .2), 0, 1) * W / 2, s = (F.z1 - F.z0) / 4.08, Xs = z => X(z * s + (F.z0 + F.z1) / 2);
    c.fillStyle = P.a; c.fillRect(0, 0, W, W); const poly = pts => { c.beginPath(); pts.forEach(([z, y]) => c.lineTo(Xs(z), Y(y))); c.fill(); };
    if (spec.id === 'coupe') { // period livery: one broad band with two pinstripes along the waist
      c.fillStyle = P.b; c.fillRect(0, Y(.80), W, Y(.52) - Y(.80)); c.fillStyle = P.c; c.fillRect(0, Y(.86), W, 9); c.fillRect(0, Y(.47), W, 9);
    } else if (spec.id === 'truck') { // blocks and a hard diagonal
      c.fillStyle = P.b; poly([[2.2, .15], [2.2, .55], [.9, .62], [.1, 1.5], [-.7, 1.5], [.2, .15]]); c.fillStyle = P.c; poly([[-.75, 1.5], [-1.0, 1.5], [-.1, .15], [.15, .15]]); poly([[-1.15, 1.5], [-1.25, 1.5], [-.35, .15], [-.25, .15]]);
    } else { c.fillStyle = P.b; poly([[2.06, .30], [1.0, .42], [-.6, .62], [-1.2, 1.45], [-2.1, 1.45], [-2.1, .2], [2.06, .2]]); c.fillStyle = P.c; poly([[2.06, .37], [1.0, .48], [-.55, .70], [-1.05, 1.45], [-1.2, 1.45], [-.6, .62], [1.0, .42], [2.06, .30]]); }
    c.textAlign = 'center'; c.textBaseline = 'middle'; const TY = x => W - (.25 + x / 2 * .5) * W; c.fillStyle = P.b;
    if (spec.id === 'truck') { c.fillRect(X(.9), TY(.55), W - X(.9), TY(-.55) - TY(.55)); c.fillStyle = P.c; c.fillRect(X(.86), TY(1), 12, W / 2); } else if (spec.id === 'coupe') { c.fillRect(0, TY(.24), W, TY(-.24) - TY(.24)); c.fillStyle = P.c; c.fillRect(0, TY(.29), W, 6); c.fillRect(0, TY(-.29) - 6, W, 6); } else { c.fillRect(0, TY(.30), W, TY(.06) - TY(.30)); c.fillRect(0, TY(-.06), W, TY(-.30) - TY(-.06)); c.fillStyle = P.c; c.fillRect(0, TY(.335), W, 6); c.fillRect(0, TY(-.335) - 6, W, 6); }
    c.save(); c.translate(X(F.num), TY(0)); c.rotate(Math.PI / 2); const sc = bug ? 1.05 : 1; c.scale(1, 4.08 / (F.z1 - F.z0) * sc); c.fillStyle = '#fff'; c.beginPath(); c.arc(0, 0, 78, 0, 7); c.fill(); c.fillStyle = '#111'; c.font = 'italic 900 104px "Barlow Condensed", "Arial Narrow", Impact, sans-serif'; c.fillText(num, -4, 6); c.restore();
  });
  // door numbers are separate decals so they read correctly on both sides
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const d = new THREE.CanvasTexture(canvas(512, 256, c => { c.fillStyle = '#fff'; c.fillRect(150, 20, 212, 216); c.fillStyle = '#111'; c.font = 'italic 900 200px "Barlow Condensed", "Arial Narrow", Impact, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(num, 250, 142, 190); c.font = 'italic 900 34px "Barlow Condensed", "Arial Narrow", Impact, sans-serif'; c.fillStyle = '#e2311d'; c.fillRect(150, 20, 212, 36); c.fillStyle = '#fff'; c.fillText('FROSTLINE', 256, 39, 190); })); d.colorSpace = THREE.SRGBColorSpace; d.anisotropy = 8;
  return { t, d };
}

// road dirt climbs up the sills and the tail; its colour is whatever the map is made of
const dirty = spec => { const T = SURF[MAP.road].tone.map((v, i) => MAP.ground.snow ? [.80, .84, .90][i] : v * .80), z = spec.zr; return { vpars: 'varying vec3 vObj;', begin: '#include <begin_vertex>\nvObj=position;', fpars: 'varying vec3 vObj; uniform sampler2D tSnow; float gD;', rough: 'roughnessFactor=mix(roughnessFactor,0.9,gD);',
  color: `{ float yy=(vObj.y+${spec.ride.toFixed(3)})/${(spec.R / .34).toFixed(3)}; vec4 s=texture2D(tSnow,vObj.zx*0.45+vObj.y*0.37), s2=texture2D(tSnow,vObj.zy*1.7);
 float amt=smoothstep(0.66,0.18,yy)*0.80+smoothstep(${z.toFixed(2)},${(z - .85).toFixed(2)},vObj.z)*0.55*smoothstep(1.35,0.5,yy)+smoothstep(0.62,0.40,length(vObj.zy*vec2(1.0,0.0)-vec2(${z.toFixed(2)}-0.35,0.0)))*0.12; amt=smoothstep(0.42,0.80,amt*0.85+(s.a-0.5)*0.55+(s2.a-0.5)*0.45); gD=amt; diffuseColor.rgb=mix(diffuseColor.rgb,vec3(${T.map(v => v.toFixed(3)).join(',')}),amt*0.88); }` }; };

export class CarModel {
  constructor(scene, kind, paint, num) {
    this.kind = kind; const spec = this.spec = CARS[kind], id = spec.id; if (!WHEEL) wheel(); if (!GEO[kind]) build(kind); const G = GEO[kind], F = G.F, dirt = dirty(spec);
    this.g = new THREE.Group(); this.body = new THREE.Group(); this.g.add(this.body); this.num = num;
    this.mp = patch(new THREE.MeshPhysicalMaterial({ roughness: .36, metalness: .12, clearcoat: 1, clearcoatRoughness: .06, envMapIntensity: 1.15 }), { key: 'paint' + id, mask: 1, ...dirt });
    const mg = patch(new THREE.MeshStandardMaterial({ color: 0x07090b, roughness: .04, metalness: .35, envMapIntensity: 1.5 }), { key: 'glass', mask: 1 }), mt = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: id === 'coupe' ? .34 : .55, metalness: id === 'coupe' ? .25 : 0 }), { key: 'trim' + id, mask: 1, ...dirt });
    this.mh = patch(new THREE.MeshStandardMaterial({ color: 0xdde4ee, emissive: 0xfff0d2, emissiveIntensity: 2.4, roughness: .1 }), { key: 'lamp', mask: 1 }); this.ml = patch(new THREE.MeshStandardMaterial({ color: 0x3a0402, emissive: 0xff1408, emissiveIntensity: 1.4, roughness: .2 }), { key: 'lamp', mask: 1 });
    const mr = patch(new THREE.MeshStandardMaterial({ color: id === 'coupe' ? 0xb98a3a : id === 'truck' ? 0x3b3f45 : 0xdfe3e8, roughness: .32, metalness: .55 }), { key: 'glass', mask: 1 }), mw = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .82 }), { key: 'wheel', mask: 1 });
    const put = (g, m, sh = true) => { if (!g) return; const o = new THREE.Mesh(g, m); o.castShadow = sh; o.receiveShadow = true; this.body.add(o); return o; };
    put(G.paint, this.mp); put(G.glass, mg, false); put(G.trim, mt); put(G.head, this.mh, false); put(G.tail, this.ml, false);
    const [dx, dy, dz, ds] = F.decal; this.md = patch(new THREE.MeshStandardMaterial({ roughness: .4, alphaTest: .5, polygonOffset: true, polygonOffsetFactor: -3 }), { key: 'decal', mask: 1 }); for (const s of [-1, 1]) { const o = new THREE.Mesh(new THREE.PlaneGeometry(ds, ds / 2).rotateY(s * Math.PI / 2).translate(s * dx, dy - spec.ride, dz), this.md); o.receiveShadow = true; this.body.add(o); }
    this.wheels = spec.wheels.map(([x, z]) => { const h = new THREE.Group(), r = new THREE.Group(), t = new THREE.Mesh(WHEEL.tyre, mw), m = new THREE.Mesh(WHEEL.rim, mr); t.castShadow = true; t.receiveShadow = m.receiveShadow = true; r.add(t, m); const k = spec.R / .34; r.scale.set(spec.tw, k, k); h.add(r); h.userData = { x, z, flip: x < 0, r }; this.g.add(h); return h; });
    if (id === 'buggy' || id === 'truck') { // visible suspension arms
      const ag = new THREE.CylinderGeometry(.022, .022, 1, 8).rotateX(Math.PI / 2).translate(0, 0, .5), sg = new THREE.CylinderGeometry(.05, .05, 1, 10).rotateX(Math.PI / 2).translate(0, 0, .5), ma = patch(new THREE.MeshStandardMaterial({ color: 0x3c3f45, roughness: .4, metalness: .6 }), { key: 'glass', mask: 1 }), ms = patch(new THREE.MeshStandardMaterial({ color: 0xc8371b, roughness: .4 }), { key: 'glass', mask: 1 }); this.arms = [];
      spec.wheels.forEach(([x, z], i) => { const s = Math.sign(x), y0 = (id === 'truck' ? .66 : .50) - spec.ride; for (const [p, geo, mat, off] of [[[s * .34, y0, z + (z > 0 ? -.36 : .36)], ag, ma, 0], [[s * .34, y0, z + .06], ag, ma, 0], [[s * .32, y0 + .24, z], ag, ma, .10], [[s * (id === 'truck' ? .55 : .42), y0 + (id === 'truck' ? .62 : .50), z + (z > 0 ? -.22 : .16)], sg, ms, .02]]) { const o = new THREE.Mesh(geo, mat); o.position.set(...p); o.castShadow = true; this.g.add(o); this.arms.push([o, i, s, off]); } });
    }
    this.setPaint(paint); scene.add(this.g);
  }
  setPaint(i, num = this.num) { this.num = num; const l = livery(PAINTS[i % PAINTS.length], num, GEO[this.kind].F, this.spec); this.mp.map?.dispose(); this.md.map?.dispose(); const first = !this.mp.map; this.mp.map = l.t; this.md.map = l.d; if (first) { this.mp.needsUpdate = this.md.needsUpdate = true; } this.paint = i; }
  update(car, dt) {
    const g = this.g, S = this.spec; g.position.set(car.p[0], car.p[1], car.p[2]); g.quaternion.set(car.q[0], car.q[1], car.q[2], car.q[3]);
    this.ml.emissiveIntensity = car.brake > .1 && !car.frozen ? 9 : 1.4;
    for (let i = 0; i < 4; i++) { const h = this.wheels[i], u = h.userData, y = S.top - S.rest + clamp(car.comp[i], -.15, S.travel - .2) - (car.contact[i] ? Math.min(.05, car.cp[i].sink * .6) : 0); h.position.set(u.x * .985, h.position.y + (y - h.position.y) * Math.min(1, dt * 34), u.z); h.rotation.y = (i < 2 ? car.st : 0) + (u.flip ? Math.PI : 0); u.r.rotation.x = (u.flip ? -1 : 1) * (car.spin[i] % 6.2832); }
    if (this.arms) for (const [o, i, s, off] of this.arms) { const h = this.wheels[i].position, tx = h.x - s * .16 * S.tw, ty = h.y + off, dx = tx - o.position.x, dy = ty - o.position.y, dz = h.z - o.position.z, l = Math.hypot(dx, dy, dz); o.rotation.set(-Math.asin(dy / l), Math.atan2(dx, dz), 0, 'YXZ'); o.scale.z = l; }
  }
  dispose(scene) { scene.remove(this.g); this.mp.map?.dispose(); this.md.map?.dispose(); const shared = new Set([...Object.values(WHEEL), ...Object.values(GEO[this.kind])]); this.g.traverse(o => { o.material?.dispose?.(); if (o.geometry && !shared.has(o.geometry)) o.geometry.dispose(); }); }
}
