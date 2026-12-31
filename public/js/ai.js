// Rival drivers. They press the same pedals as the player and use the same physics.
import { clamp, lerp, MAP } from './track.js';
import { SURF } from './maps.js';

export const LEVELS = [
  { name: 'Rookie', pace: 0.83, power: 0.9, grip: 1.0 },
  { name: 'Pro', pace: 0.95, power: 0.98, grip: 1.03 },
  { name: 'Legend', pace: 1.05, power: 1.04, grip: 1.08 },
];
export const RIVALS = ['Ylva Storm', 'K. Bergmann', 'Taro Ishii', 'Lena Frost', 'M. Okafor', 'Sol Rivera', 'Aki Virtanen', 'Dev Rao'];

export class Driver {
  constructor(car, i, level) {
    this.car = car; this.i = i; this.off = 0; this.react = 0.1 + (i * 37 % 10) / 28; this.stuckT = 0; this.back = 0;
    this.skill = 1 - (i % 7) * 0.013 + 0.02; this.L = LEVELS[level]; this.wob = i * 1.7;
    car.power = this.L.power; car.grip = this.L.grip;
  }
  // lead: how far (m) the best human is ahead of this car, or null
  think(world, cars, dt, t, lead) {
    const c = this.car, T = world.T, v = Math.max(c.speed, 1); if (t < this.react) { c.throttle = t > -1.2 ? 0.8 : 0.3; c.steer = 0; c.brake = 0; return; }
    const look = 7 + v * 0.52, i = T.W(c.seg + Math.round(look / T.ds)), j = T.W(c.seg + Math.round(v * 0.22) + 2);
    // dodge whoever is just ahead
    let want = 0;
    for (const o of cars) {
      if (o === c) continue; const dx = o.p[0] - c.p[0], dz = o.p[2] - c.p[2], f = dx * c.m[6] + dz * c.m[8]; if (f < -1 || f > 9 + v * 0.55) continue;
      const side = -(dx * c.m[0] + dz * c.m[2]), closing = c.speed - o.speed; if (Math.abs(side) > 2.9 || (closing < -1 && f > 6)) continue; // side: + = right
      const room = (o.lat || 0) > 0 ? -1 : 1; want += (Math.abs(side) < 0.8 ? room : side > 0 ? -1 : 1) * (3.0 - Math.abs(side) * 0.5) * clamp(1.5 - f / 26, 0.3, 1);
    }
    this.off += clamp(clamp(want, -4.5, 4.5) - this.off, -5 * dt, 5 * dt);
    const lim = T.w[i] - 1.9, o = clamp(T.line[i] + this.off + 0.5 * Math.sin(t * 0.33 + this.wob), -lim, lim);
    const gx = T.x[i] - T.tz[i] * o - c.p[0], gz = T.z[i] + T.tx[i] * o - c.p[2];
    const hx = c.speed > 6 ? lerp(c.m[6], c.v[0] / v, 0.55) : c.m[6], hz = c.speed > 6 ? lerp(c.m[8], c.v[2] / v, 0.55) : c.m[8];
    const ang = Math.atan2(hx * gz - hz * gx, hx * gx + hz * gz);               // + = target is to the right
    c.steer = clamp(ang * 3.1, -1, 1); c.hand = 0;
    const s = c.spec, soft = MAP.road === 4 ? 0 : 0; void soft; let pace = this.L.pace * this.skill * Math.sqrt((s.grip[0] + s.grip[1]) / 2) * (s.split ? 1 : .985); if (lead != null) pace *= 1 + clamp(lead / 900, -0.07, 0.09);
    const tv = Math.min(T.spd[j], T.spd[T.W(c.seg + 4)] + 3) * pace, e = tv - c.speed;
    c.throttle = e > 0 ? clamp(0.35 + e * 0.35, 0, 1) : 0; c.brake = e < -1.2 ? clamp(-e * 0.16, 0, 1) : 0;
    if (Math.abs(c.beta) > 0.5) c.throttle *= 0.75;
    if (c.speed < 2.2) this.stuckT += dt; else this.stuckT = Math.max(0, this.stuckT - dt * 2);
    if (this.stuckT > 1.4 && this.back <= 0) { this.back = 1.3; this.tries = (this.tries || 0) + 1; this.stuckT = 0; if (this.tries > 1) { this.tries = 0; this.back = 0; c.respawn(world); } }
    if (this.back > 0) { this.back -= dt; c.throttle = 0; c.brake = 1; c.steer = -c.steer; }
  }
}
