// Rally vehicle dynamics. Each wheel spins on its own: engine, gearbox and differentials drive it, brakes slow it,
// and the tyre makes force only by slipping, in both directions at once. Weight moves with every input.
// A few light aids (opposite-lock help, a hand on the yaw rate, levelling in the air) keep it playable on a keyboard.
// Local axes: +z forward, +y up, +x LEFT.
import { clamp, lerp, nearest, lateral, LAKE_Y, smooth, patchAt, MAP } from './track.js';
import { SURF } from './maps.js';
import { carSpec } from './vehicles.js';

export const G = 10.8, DT = 1 / 120;
// grip against combined slip: rises to a peak at 1, then settles to a sliding level
const curve = (s, fall) => s < 1 ? s * (1.5 - 0.5 * s * s) : lerp(1, fall, smooth(1, 4.5, s));

export class Car {
  constructor(id, kind = 0) {
    this.id = id; this.kind = kind; this.spec = carSpec(kind);
    this.p = [0, 0, 0]; this.v = [0, 0, 0]; this.q = [0, 0, 0, 1]; this.w = [0, 0, 0]; // w in world space
    this.m = new Float64Array(9);
    this.steer = 0; this.throttle = 0; this.brake = 0; this.hand = 0;      // inputs
    this.st = 0; this.comp = [0, 0, 0, 0]; this.spin = [0, 0, 0, 0]; this.om = [0, 0, 0, 0]; this.contact = [0, 0, 0, 0]; this.surf = [0, 0, 0, 0]; this.slip = [0, 0, 0, 0];
    // contact patches, read by the particles and tyre marks: where, how fast the rubber slides over the ground, how hard it presses, how deep it sinks
    this.cp = [0, 1, 2, 3].map(() => ({ x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, fx: 0, fz: 1, sl: 0, ss: 0, N: 0, sink: 0, vl: 0, hit: 0 }));
    this.gear = 1; this.rpm = 0.2; this.speed = 0; this.fwd = 0; this.air = 0; this.landed = 0; this.hit = 0; this.beta = 0; this.wet = 0;
    this.seg = 0; this.lap = 0; this.prog = 0; this.stuck = 0; this.flip = 0; this.off = 0; this.grip = 1; this.power = 1; this.frozen = true;
    this.finished = 0; this.best = 0; this.lapT = 0; this.resets = 0;
    this.basis();
  }
  basis() {
    const [x, y, z, w] = this.q, m = this.m;
    m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + z * w); m[2] = 2 * (x * z - y * w);   // left
    m[3] = 2 * (x * y - z * w); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z + x * w);   // up
    m[6] = 2 * (x * z + y * w); m[7] = 2 * (y * z - x * w); m[8] = 1 - 2 * (x * x + y * y);   // forward
  }
  place(world, x, z, yaw, seg) {
    const gy = world.ground(x, z), n = world.normal(x, z);
    this.p = [x, gy + this.spec.ride, z]; this.v = [0, 0, 0]; this.w = [0, 0, 0]; this.om = [0, 0, 0, 0]; this.st = 0; this.gear = 1; this.stuck = this.flip = this.off = 0; this.hit = 0; this.air = 0;
    // align to slope
    const fx = Math.sin(yaw), fz = Math.cos(yaw), fy = -(n[0] * fx + n[2] * fz) / n[1], l = Math.hypot(fx, fy, fz);
    const f = [fx / l, fy / l, fz / l], s = [n[1] * f[2] - n[2] * f[1], n[2] * f[0] - n[0] * f[2], n[0] * f[1] - n[1] * f[0]];
    this.q = quatFrom(s, n, f); this.basis(); this.seg = seg;
  }
  respawn(world) {
    const T = world.T, i = T.W(this.seg - 4), o = clamp(T.line[i], -3, 3);
    const keep = this.seg; this.place(world, T.x[i] - T.tz[i] * o, T.z[i] + T.tx[i] * o, Math.atan2(T.tx[i], T.tz[i]), keep); this.p[1] += 0.25; this.v = [T.tx[i] * 7, 0, T.tz[i] * 7]; this.om = this.om.map(() => 7 / this.spec.R); this.resets++; this.ghost = 1.5;
  }
  force(fx, fy, fz, rx, ry, rz, F, Tq) { F[0] += fx; F[1] += fy; F[2] += fz; Tq[0] += ry * fz - rz * fy; Tq[1] += rz * fx - rx * fz; Tq[2] += rx * fy - ry * fx; }

  step(world, dt) {
    const S = this.spec, MASS = S.mass, [IX, IY, IZ] = S.I, R = S.R, m = this.m, p = this.p, v = this.v, w = this.w, om = this.om, F = [0, -G * MASS, 0], Tq = [0, 0, 0];
    const fwd = v[0] * m[6] + v[1] * m[7] + v[2] * m[8], left = v[0] * m[0] + v[1] * m[1] + v[2] * m[2];
    const sp = Math.hypot(v[0], v[1], v[2]); this.speed = sp; this.fwd = fwd;
    this.beta = sp > 4 ? Math.atan2(left, Math.abs(fwd)) : 0;                 // + = sliding to the left
    // ---- steering: less lock at speed, and hands that follow the slide
    const lock = Math.min(S.steer, 24 / (sp * sp + 1) + 0.165);                // about as much as the front tyres can use at this speed
    let target = -this.steer * lock;                                          // + yaw = left
    if (fwd > 5) target += clamp(this.beta * 0.74, -0.46, 0.46);
    target = clamp(target, -S.steer - 0.06, S.steer + 0.06);
    this.st += clamp(target - this.st, -4.4 * dt, 4.4 * dt);
    const cs = Math.cos(this.st), sn = Math.sin(this.st);

    let thr = this.frozen ? 0 : this.throttle, brk = this.frozen ? 1 : this.brake, rev = 0; const hb = this.frozen ? 0 : this.hand;
    if (!this.frozen && this.brake > 0.05 && fwd < 1.5 && this.throttle < 0.1) { rev = this.brake; brk = 0; }
    if (!this.frozen && thr > 0.05 && fwd < -1.5) { brk = thr; thr = 0; }

    // ---- engine and gearbox
    const fd = S.split, rd = 1 - fd, drv = (om[0] + om[1]) / 2 * fd + (om[2] + om[3]) / 2 * rd, ratio = rev ? S.gears[0] : S.gears[this.gear - 1], red = S.redline * Math.PI / 30;
    this.shift = Math.max(0, (this.shift || 0) - dt);
    if (!rev && this.shift <= 0) { const g = Math.max(Math.abs(fwd), 0) / R; if (this.gear < S.gears.length && (g * ratio > red * 0.93 || (drv * ratio > red * 0.99 && g * S.gears[this.gear] > red * 0.60))) { this.gear++; this.shift = 0.13; } else if (this.gear > 1 && g * S.gears[this.gear - 2] < red * 0.72) { this.gear--; this.shift = 0.08; } }
    let n = Math.abs(drv) * ratio / red; const clutch = Math.max(n, this.gear === 1 || rev ? 0.30 + 0.28 * Math.max(thr, rev) : 0.16); n = clutch;   // the clutch slips below this
    const shape = n > 1 ? Math.max(0, 1 - (n - 1) * 14) : 0.62 + 0.38 * Math.sin(Math.min(1, n / 0.62) * Math.PI / 2) - 0.20 * smooth(0.72, 1, n), load = Math.max(thr, rev);
    let eng = S.torque * this.power * shape * load - (load < 0.05 ? S.torque * 0.13 * n * smooth(0.5, 4, Math.abs(drv)) : 0); if (this.shift > 0) eng *= 0.12;
    let slipR = 0; for (let i = 0; i < 4; i++) if (i < 2 ? fd > 0 : 1) slipR = Math.max(slipR, (Math.abs(om[i]) * R - Math.abs(fwd)) / Math.max(Math.abs(fwd), 5)); eng *= 1 - 0.80 * smooth(fd ? 0.45 : 0.22, fd ? 1.3 : 0.75, slipR); eng *= 1 - (fd ? 0.45 : 0.72) * smooth(0.30, 0.85, Math.abs(this.beta)) * (hb > 0.5 ? 0 : 1);   // a driver easing off a spinning wheel
    const Td = eng * ratio * 0.90 * (rev ? -(fwd < -10 ? 0 : 0.7) : 1), drag = Math.sign(drv) || 1, drvT = load < 0.05 ? Td * drag : Td, Iw = 1.1 * (R / 0.34) ** 2 * S.tw;
    this.rpmT = this.frozen ? 0.2 + this.throttle * 0.62 : Math.min(1.03, n); this.rpm += (this.rpmT - this.rpm) * Math.min(1, dt * 16);

    // ---- wheels
    let grounded = 0, wet = 0; const wasAir = this.air, Cmp = [0, 0, 0, 0], inf = [];
    for (let i = 0; i < 4; i++) {
      const lx = S.wheels[i][0], lz = S.wheels[i][1], rx = m[0] * lx + m[3] * S.top + m[6] * lz, ry = m[1] * lx + m[4] * S.top + m[7] * lz, rz = m[2] * lx + m[5] * S.top + m[8] * lz;
      const ax = p[0] + rx, ay = p[1] + ry, az = p[2] + rz, uy = m[4]; let t = 9;
      if (uy > 0.25) { t = (ay - world.ground(ax, az)) / uy; t = (ay - world.ground(ax - m[3] * t, az - m[5] * t)) / uy; }
      inf.push([rx, ry, rz, t, ax - m[3] * t, az - m[5] * t]); Cmp[i] = S.rest + R - t;
    }
    for (let i = 0; i < 4; i++) {
      const front = i < 2, a = front ? 0 : 1, [rx, ry, rz, t, gx, gz] = inf[i], old = this.comp[i], c = this.cp[i], share = front ? fd : rd, mate = i ^ 1;
      const surf = world.surface(gx, gz), sf = SURF[surf]; let comp = Cmp[i]; if (comp > 0 && sf.bump) comp += sf.bump * bumps(gx, gz);
      const Id = Iw + share * 0.010 * ratio * ratio; let T = drvT * share / 2 - clamp((om[i] - om[mate]) * S.lsd, -900, 900);
      if (fd > 0) { const oth = front ? (om[2] + om[3]) / 2 : (om[0] + om[1]) / 2; T -= clamp((om[i] - oth) * 26, -500, 500); }
      const Tb = brk * S.brake * (front ? S.bias : 1 - S.bias) * (1 - 0.6 * smooth(0.2, 0.6, (Math.abs(fwd) - Math.abs(om[i]) * R) / Math.max(3, Math.abs(fwd)))) + (front ? 0 : hb * S.hand) + (this.frozen ? 3000 : 0);

      if (comp <= 0) { this.comp[i] = Math.max(-0.2, old - 2.6 * dt); this.contact[i] = 0; this.slip[i] = 0; c.N = 0; om[i] += T / Id * dt; om[i] -= clamp(om[i], -(Tb / Id * dt + 0.4 * dt), Tb / Id * dt + 0.4 * dt); om[i] = clamp(om[i], -90, red / S.gears[this.gear - 1] * 1.02 + 6); this.spin[i] += om[i] * dt; continue; }
      grounded++; const nn = world.normal(gx, gz), rate = clamp((comp - Math.max(old, 0)) / dt, -7, 11);
      let N = S.K[a] * comp + S.C[rate > 0 ? 0 : 1] * rate + S.arb[a] * (comp - Math.max(0, Cmp[mate])); const stop = S.travel - 0.22; if (comp > stop) N += (comp - stop) * 170000 + Math.max(0, rate) * 2600; N = clamp(N, 0, MASS * 42);
      this.comp[i] = comp; if (!this.contact[i] || (comp > stop && rate > 2.5)) c.hit = Math.max(c.hit, rate); this.contact[i] = 1; this.surf[i] = surf;
      const cx = rx - m[3] * t, cy = ry - m[4] * t, cz = rz - m[5] * t; this.force(nn[0] * N, nn[1] * N, nn[2] * N, cx, cy, cz, F, Tq);
      const vx = v[0] + w[1] * cz - w[2] * cy, vy = v[1] + w[2] * cx - w[0] * cz, vz = v[2] + w[0] * cy - w[1] * cx;
      let fx = m[6], fy = m[7], fz = m[8]; if (front) { fx = m[6] * cs + m[0] * sn; fy = m[7] * cs + m[1] * sn; fz = m[8] * cs + m[2] * sn; }
      const d = fx * nn[0] + fy * nn[1] + fz * nn[2]; fx -= nn[0] * d; fy -= nn[1] * d; fz -= nn[2] * d; const fl = 1 / Math.hypot(fx, fy, fz); fx *= fl; fy *= fl; fz *= fl;
      const sx = nn[1] * fz - nn[2] * fy, sy = nn[2] * fx - nn[0] * fz, sz = nn[0] * fy - nn[1] * fx;   // left
      const vl = vx * fx + vy * fy + vz * fz, vs = vx * sx + vy * sy + vz * sz, vd = Math.max(Math.abs(vl), 2.6), N0 = MASS * G / 4;
      // tyre: combined slip, with grip per kilo falling as load rises
      const mu = lerp(sf.mu, Math.max(sf.mu, .82), surf === 2 || surf === 4 || surf === 6 ? (S.soft || 0) : 0) * S.grip[a] * this.grip * clamp(1.05 - 0.05 * N / N0, 0.72, 1.05), load2 = Math.min(N, N0 * 3.2);
      const ka = (om[i] * R - vl) / vd / sf.sr, al = vs / vd / sf.sa, s = Math.hypot(ka, al), g = mu * load2 * curve(s, sf.fall) / Math.max(s, 0.02);
      const kx = g / sf.sr / vd, ky = Math.min(g / sf.sa / vd, MASS * 0.10 / dt);
      const o2 = (om[i] + dt / Id * (T + kx * R * vl)) / (1 + dt / Id * kx * R * R), lim = Tb / (Id + dt * kx * R * R) * dt, o3 = Math.abs(o2) <= lim ? 0 : o2 - Math.sign(o2) * lim; om[i] = o3;
      let Fx = kx * (o3 * R - vl); const cap = mu * load2; if (Math.abs(Fx) > cap) Fx = Math.sign(Fx) * cap; const Fy = -ky * vs;
      const roll = sf.roll * (surf === 2 || surf === 4 ? 1 - 0.35 * (S.soft || 0) : 1) * MASS / 1240, water = Math.max(0, LAKE_Y - (p[1] + cy)), dragW = MAP.water === 'ice' ? 0 : clamp(water, 0, 1) * 420 * Math.abs(vl); wet = Math.max(wet, MAP.water === 'ice' ? 0 : water);
      Fx -= clamp(vl * roll, -1800, 1800) + clamp(vl * dragW, -9000, 9000) * 0.12;
      this.force(fx * Fx + sx * Fy, fy * Fx + sy * Fy, fz * Fx + sz * Fy, cx, cy * 0.86, cz, F, Tq);
      this.spin[i] += om[i] * dt; const press = clamp(N / N0, 0, 2.5);
      c.x = p[0] + cx; c.y = p[1] + cy; c.z = p[2] + cz; c.nx = nn[0]; c.ny = nn[1]; c.nz = nn[2]; c.fx = fx; c.fz = fz; c.sl = om[i] * R - vl; c.ss = vs; c.N = press; c.vl = vl; c.sink = sf.sink * Math.min(1.6, 0.55 + 0.45 * press) * (1 + Math.min(1, s * 0.25));
      this.slip[i] = clamp(Math.hypot(c.sl, vs) / 7, 0, 1.6);
    }
    this.wet = wet;
    // ---- aero: drag and a little downforce
    const dr = S.drag * sp; F[0] -= v[0] * dr; F[1] -= v[1] * dr * 0.3; F[2] -= v[2] * dr; if (grounded > 1) { const df = S.down * sp * sp; F[0] -= m[3] * df; F[1] -= m[4] * df; F[2] -= m[5] * df; }
    // ---- light driving aids
    const yawRate = w[0] * m[3] + w[1] * m[4] + w[2] * m[5], pr = w[0] * m[0] + w[1] * m[1] + w[2] * m[2], rr = w[0] * m[6] + w[1] * m[7] + w[2] * m[8];
    let ty = 0, tp = 0, tr = 0;
    if (grounded >= 2) {
      this.air = 0;
      if (fwd > 3) {
        const want = clamp(-this.steer * lerp(1.5, 0.62, smooth(8, 46, sp)) * (1 + 0.4 * hb), -2, 2); ty += (want - yawRate) * IY * (Math.abs(this.steer) > 0.05 ? 1.7 : 2.9);
        const over = Math.abs(this.beta) - (hb > 0.5 ? 0.62 : 0.38); if (over > 0) ty += Math.sign(this.beta) * Math.min(over, 0.7) * IY * 11;        // catch the spin
        if (thr > 0.3 && sp > 8) { const q = left * MASS * (fd ? 0.36 : 0.62) * thr; F[0] += m[6] * Math.abs(q) * 0.5 - m[0] * q; F[2] += m[8] * Math.abs(q) * 0.5 - m[2] * q; }
      }
      tr -= rr * IZ * 1.1; tp -= pr * IX * 0.5; const lean = m[1]; if (Math.abs(lean) > 0.30) tr -= Math.sign(lean) * (Math.abs(lean) - 0.30) * IZ * 26;    // resists tipping right over
    } else {
      this.air += dt;
      // the spinning wheels tip the nose: throttle lifts it, brakes drop it. The rest is a gentle levelling hand.
      const hs = Math.hypot(v[0], v[2]), pitchNow = Math.asin(clamp(m[7], -1, 1)), want = clamp(Math.atan2(v[1], hs + 4) * 0.8 + 0.07 * (thr - brk), -0.42, 0.32);
      tp += (-(want - pitchNow) * 5.2 - pr * 2.6) * IX; tr += (Math.asin(clamp(m[1], -1, 1)) * -5.0 - rr * 2.6) * IZ; ty += (-this.steer * 0.35 - yawRate) * IY * 0.9;
    }
    this.landed = 0; if (grounded >= 2 && wasAir > 0.28) this.landed = Math.min(1.5, wasAir);
    Tq[0] += m[0] * tp + m[3] * ty + m[6] * tr; Tq[1] += m[1] * tp + m[4] * ty + m[7] * tr; Tq[2] += m[2] * tp + m[5] * ty + m[8] * tr;

    // ---- body shell touching the ground
    for (const b of S.pts) for (let e = -1; e < 2; e += 2) {
      const bx = b[0] * e, rx = m[0] * bx + m[3] * b[1] + m[6] * b[2], ry = m[1] * bx + m[4] * b[1] + m[7] * b[2], rz = m[2] * bx + m[5] * b[1] + m[8] * b[2];
      const pen = world.ground(p[0] + rx, p[2] + rz) - (p[1] + ry); if (pen <= 0) continue;
      const vx = v[0] + w[1] * rz - w[2] * ry, vy = v[1] + w[2] * rx - w[0] * rz, vz = v[2] + w[0] * ry - w[1] * rx, k = MASS / 1240;
      const Nf = clamp(pen * 90000 * k - vy * 5200 * k, 0, 42000 * k), vt = Math.hypot(vx, vz) + 0.4, fr = 0.32 * Nf / vt;
      this.force(-vx * fr, Nf, -vz * fr, rx, ry, rz, F, Tq);
    }
    // ---- integrate
    v[0] += F[0] / MASS * dt; v[1] += F[1] / MASS * dt; v[2] += F[2] / MASS * dt;
    const la = (Tq[0] * m[0] + Tq[1] * m[1] + Tq[2] * m[2]) / IX * dt, lb = (Tq[0] * m[3] + Tq[1] * m[4] + Tq[2] * m[5]) / IY * dt, lc = (Tq[0] * m[6] + Tq[1] * m[7] + Tq[2] * m[8]) / IZ * dt;
    w[0] += m[0] * la + m[3] * lb + m[6] * lc; w[1] += m[1] * la + m[4] * lb + m[7] * lc; w[2] += m[2] * la + m[5] * lb + m[8] * lc;
    const wl = Math.hypot(w[0], w[1], w[2]); if (wl > 9) { w[0] *= 9 / wl; w[1] *= 9 / wl; w[2] *= 9 / wl; }
    if (this.frozen) { v[0] *= 0.9; v[2] *= 0.9; w[1] *= 0.9; }
    p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;
    turn(this.q, w, dt); this.basis();
    const floor = world.ground(p[0], p[2]) + 0.12; if (p[1] < floor) { p[1] = floor; if (v[1] < 0) v[1] = 0; }

    // ---- trees, rocks, barriers
    this.hit *= 0.9;
    if (!(this.ghost > 0)) for (const c of S.circ) {
      const ox = m[6] * c, oz = m[8] * c, X = p[0] + ox, Z = p[2] + oz, Y = p[1] + m[7] * c;
      world.solids(X, Z, (sx, sz, sr, top) => { if (Y - 0.3 > top) return; const dx = X - sx, dz = Z - sz, d2 = dx * dx + dz * dz, mn = sr + S.cr; if (d2 >= mn * mn || d2 < 1e-6) return; const d = Math.sqrt(d2); this.bump(dx / d, dz / d, mn - d, ox, oz, 0, 0, 1); });
    } else this.ghost -= dt;
    this.track(world, dt, grounded);
  }
  // push out along (nx,nz) and trade momentum with something moving at (ovx,ovz)
  bump(nx, nz, pen, ox, oz, ovx, ovz, share) {
    const v = this.v, w = this.w, MASS = this.spec.mass, IY = this.spec.I[1]; this.p[0] += nx * pen * share; this.p[2] += nz * pen * share;
    const vx = v[0] + w[1] * oz - ovx, vz = v[2] - w[1] * ox - ovz, vn = vx * nx + vz * nz; if (vn >= 0) return 0;
    const rn = oz * nx - ox * nz, j = -(1.18) * vn / (1 / MASS + rn * rn / (IY * 1.8)) * share;
    v[0] += nx * j / MASS; v[2] += nz * j / MASS; w[1] += rn * j / (IY * 1.8);
    const tx = -nz, tz = nx, vt = (v[0] - ovx) * tx + (v[2] - ovz) * tz, fr = clamp(vt, -0.10 * -vn, 0.10 * -vn); v[0] -= tx * fr; v[2] -= tz * fr;
    this.hit = Math.max(this.hit, clamp(-vn / 12, 0, 1)); return -vn;
  }
  track(world, dt, grounded) {
    const T = world.T, i = nearest(T, this.p[0], this.p[2], this.seg, 26), lat = lateral(T, i, this.p[0], this.p[2]); this.lat = lat;
    const far = Math.hypot(this.p[0] - T.x[i], this.p[2] - T.z[i]);
    if (far < 34) { let d = i - this.seg; if (d > T.M / 2) d -= T.M; if (d < -T.M / 2) d += T.M; this.prog += d; this.seg = i; }
    const dir = this.m[6] * T.tx[i] + this.m[8] * T.tz[i]; this.wrong = dir < -0.3 && this.fwd > 3;
    if (this.frozen) return;
    this.off = far > T.w[i] + 24 || this.wet > 0.9 ? this.off + dt * (this.wet > 0.9 ? 2 : 1) : 0;
    this.flip = this.m[4] < 0.35 && this.speed < 9 ? this.flip + dt : 0;
    if (this.off > 2.2 || this.flip > 1.3) this.respawn(world);
    void grounded;
  }
  // compact network form
  pack() { const r = (a, k) => Math.round(a * k); return [r(this.p[0], 100), r(this.p[1], 100), r(this.p[2], 100), r(this.q[0], 1e4), r(this.q[1], 1e4), r(this.q[2], 1e4), r(this.q[3], 1e4), r(this.v[0], 50), r(this.v[1], 50), r(this.v[2], 50), r(this.w[1], 100), r(this.st, 100), r(this.rpm, 100), r(this.prog, 1), this.lap, r(this.finished, 1000), (this.throttle > .1 ? 1 : 0) | (this.brake > .1 ? 2 : 0) | (this.slip[2] > .35 ? 4 : 0), r(this.best, 1000), r((this.cp[2].sl + this.cp[3].sl) / 2, 10)]; }
}

export function quatFrom(x, y, z) { // columns: left, up, forward
  const m00 = x[0], m10 = x[1], m20 = x[2], m01 = y[0], m11 = y[1], m21 = y[2], m02 = z[0], m12 = z[1], m22 = z[2], t = m00 + m11 + m22; let s;
  if (t > 0) { s = Math.sqrt(t + 1) * 2; return [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4]; }
  if (m00 > m11 && m00 > m22) { s = Math.sqrt(1 + m00 - m11 - m22) * 2; return [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]; }
  if (m11 > m22) { s = Math.sqrt(1 + m11 - m00 - m22) * 2; return [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s]; }
  s = Math.sqrt(1 + m22 - m00 - m11) * 2; return [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s];
}
export function turn(q, w, dt) {
  const h = dt / 2, [x, y, z, s] = q, a = w[0] * h, b = w[1] * h, c = w[2] * h;
  q[0] += a * s + b * z - c * y; q[1] += b * s + c * x - a * z; q[2] += c * s + a * y - b * x; q[3] += -a * x - b * y - c * z;
  const l = 1 / Math.hypot(q[0], q[1], q[2], q[3]); q[0] *= l; q[1] *= l; q[2] *= l; q[3] *= l;
}

// car against car; a remote car (someone else's machine drives it) is not moved here
export function collide(a, b) {
  if (a.ghost > 0 || b.ghost > 0 || (a.remote && b.remote)) return 0;
  const reach = a.spec.cr + b.spec.cr, dx = a.p[0] - b.p[0], dz = a.p[2] - b.p[2]; if (dx * dx + dz * dz > 30 || Math.abs(a.p[1] - b.p[1]) > 1.5) return 0;
  let best = 0, A, B, N;
  for (const ca of a.spec.circ) for (const cb of b.spec.circ) {
    const ox = a.m[6] * ca, oz = a.m[8] * ca, qx = b.m[6] * cb, qz = b.m[8] * cb, x = dx + ox - qx, z = dz + oz - qz, d = Math.hypot(x, z) || 1e-3, pen = reach - 0.04 - d;
    if (pen > best) { best = pen; A = [ox, oz]; B = [qx, qz]; N = [x / d, z / d]; }
  }
  if (!best) return 0;
  const av = [a.v[0] + a.w[1] * A[1], a.v[2] - a.w[1] * A[0]], bv = [b.v[0] + b.w[1] * B[1], b.v[2] - b.w[1] * B[0]], wa = a.spec.mass / (a.spec.mass + b.spec.mass), mid = [av[0] * wa + bv[0] * (1 - wa), av[1] * wa + bv[1] * (1 - wa)];
  let f = 0; const both = !a.remote && !b.remote;
  if (!a.remote) f = a.bump(N[0], N[1], best * (both ? 0.5 : 0.7), A[0], A[1], mid[0], mid[1], 1);
  if (!b.remote) f = Math.max(f, b.bump(-N[0], -N[1], best * (both ? 0.5 : 0.7), B[0], B[1], mid[0], mid[1], 1));
  return f;
}

export function makeWorld(T, ter, land, ground, solids) {
  const E = 0.7, latI = (x, z) => { const i = Math.round((x + 640) / 1.25), j = Math.round((z + 640) / 1.25); return i < 0 || j < 0 || i > 1024 || j > 1024 ? -1 : j * 1025 + i; };
  return {
    T, ter, land, ground, solids,
    normal(x, z) { const a = ground(x - E, z) - ground(x + E, z), b = ground(x, z - E) - ground(x, z + E), l = 1 / Math.hypot(a, 2 * E, b); return [a * l, 2 * E * l, b * l]; },
    surface(x, z) { if (land(x, z) < LAKE_Y - 0.02) return MAP.under; const q = latI(x, z); if (q < 0) return MAP.off; const s = ter.idx[q]; return s >= 0 && Math.abs(ter.lat[q]) < T.w[s] + 0.6 ? (MAP.ground.wet && patchAt(x, z) > 0.45 ? 6 : MAP.road) : MAP.off; },
  };
}
// washboard and stones, felt through the springs (-1..1)
function bumps(x, z) { return (Math.sin(x * 2.9 + Math.sin(z * 1.3) * 2) * Math.sin(z * 3.3 + Math.sin(x * 0.9) * 2) + 0.6 * Math.sin(x * 7.1 + z * 2.3) * Math.sin(z * 6.7 - x * 1.9)) * 0.7; }
