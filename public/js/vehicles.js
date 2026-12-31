// Four cars. Masses in kg, lengths in m, stiffness in N/m, torque in Nm.
const gears = (first, last, n) => Array.from({ length: n }, (_, i) => first * Math.pow(last / first, i / (n - 1)));
function finish(c) {
  c.wheels = [[c.tf, c.zf], [-c.tf, c.zf], [c.tr, c.zr], [-c.tr, c.zr]];      // FL FR RL RR
  const front = -c.zr / (c.zf - c.zr), comp = [c.mass * 10.8 * front / 2 / c.K[0], c.mass * 10.8 * (1 - front) / 2 / c.K[1]];
  c.frontShare = front; c.static = comp; c.ride = (c.rest + c.R - comp[0] + c.rest + c.R - comp[1]) / 2 - c.top;   // centre of mass above the ground when parked
  return c;
}
export const CARS = [
  finish({
    id: 'hatch', name: 'Kestrel R4', type: 'Rally hatch, all-wheel drive', about: 'Grips everywhere and forgives mistakes. Start here.', stats: [.80, .82, .92, .45],
    mass: 1240, I: [1950, 2150, 620], zf: 1.28, zr: -1.25, tf: .80, tr: .80, R: .34, tw: 1, top: .06, rest: .40, travel: .60, K: [36000, 34000], C: [2700, 4300], arb: [9000, 12000],
    torque: 440, redline: 7600, gears: gears(15.6, 4.95, 6), split: .45, lsd: 70, brake: 3300, bias: .60, hand: 3300, grip: [1.03, 1.02], drag: .92, down: .75, steer: .58,
    circ: [1.25, 0, -1.25], cr: .95, pts: [[.84, -.16, 2], [.84, -.16, -1.95], [.56, .82, .1], [.58, .78, -1.25], [.86, .3, 0]], voice: 1.0, cam: 0,
  }),
  finish({
    id: 'coupe', name: 'Varga GT', type: 'Classic coupe, rear-wheel drive', about: 'Always sideways. Ease off the throttle to catch it.', stats: [.90, .74, .70, .36],
    mass: 1090, I: [1700, 1950, 520], zf: 1.30, zr: -1.18, tf: .76, tr: .77, R: .325, tw: 1.02, top: .05, rest: .34, travel: .50, K: [34000, 32000], C: [2600, 4000], arb: [11000, 7000],
    torque: 385, redline: 8300, gears: gears(16.6, 4.95, 5), split: 0, lsd: 95, brake: 2900, bias: .60, hand: 3200, grip: [1.02, 1.12], drag: .80, down: .55, steer: .66,
    circ: [1.25, 0, -1.25], cr: .90, pts: [[.80, -.16, 2.05], [.80, -.16, -2.0], [.52, .70, -.05], [.52, .66, -.95], [.82, .25, 0]], voice: 1.16, cam: -.1,
  }),
  finish({
    id: 'truck', name: 'Bruin T1', type: 'Desert truck, all-wheel drive', about: 'Heavy, tall and happy to land hard.', stats: [.74, .72, .78, .95],
    mass: 1980, I: [4100, 4700, 1500], zf: 1.52, zr: -1.52, tf: .92, tr: .92, R: .44, tw: 1.32, top: .16, rest: .56, travel: .84, K: [43000, 45000], C: [3900, 6500], arb: [15000, 19000],
    torque: 860, redline: 6200, gears: gears(16.2, 5.6, 6), split: .42, lsd: 150, brake: 5400, bias: .58, hand: 5600, grip: [.99, .99], drag: 1.45, down: .3, steer: .58,
    circ: [1.6, 0, -1.6], cr: 1.08, pts: [[.95, -.22, 2.35], [.95, -.22, -2.3], [.66, 1.02, .35], [.66, 1.0, -.55], [.98, .3, 0]], voice: .66, cam: 1.0, soft: .55,
  }),
  finish({
    id: 'buggy', name: 'Skarn X', type: 'Sand buggy, rear-wheel drive', about: 'Tiny weight, huge springs, a handful on throttle.', stats: [.70, .90, .74, .18],
    mass: 790, I: [900, 1080, 420], zf: 1.24, zr: -1.06, tf: .80, tr: .82, R: .37, tw: 1.12, top: .12, rest: .54, travel: .80, K: [19500, 23500], C: [1650, 2800], arb: [6500, 6000],
    torque: 290, redline: 8800, gears: gears(18.6, 6.7, 5), split: 0, lsd: 80, brake: 2300, bias: .56, hand: 2600, grip: [1.02, 1.13], drag: .92, down: .15, steer: .62,
    circ: [1.0, 0, -1.0], cr: .88, pts: [[.55, -.16, 1.55], [.6, -.16, -1.45], [.48, .92, -.1], [.48, .9, -.6], [.7, .25, -.2]], voice: 1.32, cam: -.2, soft: .6,
  }),
];
export const carSpec = i => CARS[Math.abs(i | 0) % CARS.length];
