// What the tyres do to the ground. Every wheel reports its contact patch (physics.js: car.cp): where it is, how fast
// the rubber slides over the surface and in which direction, how hard it presses and how deep it sinks.
// From that come powder and dust, lumps that fly, bounce and settle, water sheets, and the ruts left behind.
import * as THREE from '../vendor/three.module.min.js';
import { U, fogGLSL, patch, SUN_DIR } from './world.js';
import { MAP, clamp } from './track.js';
import { SURF } from './maps.js';

const KEEP_A = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor };
const CAP = 3600, R = Math.random, PUFF = 0, CLOD = 1, SMOKE = 2, GLOW = 3, WATER = 4;
export class Spray {
  constructor(scene, land) {
    this.land = land; this.ice = MAP.water === 'ice';
    const q = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry(); g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('uv', q.attributes.uv);
    const attr = (k, n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(CAP * n), n); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); return a; }; this.pa = attr('ia', 4); this.pb = attr('ib', 4); this.pc = attr('ic', 3); g.instanceCount = 0;
    const F = n => new Float32Array(CAP * n); this.p = F(3); this.v = F(3); this.c = F(3); this.l = F(1); this.m = F(1); this.gr = F(1); this.s0 = F(1); this.o = F(1); this.rot = F(1); this.k = new Uint8Array(CAP); this.b = new Uint8Array(CAP); this.head = 0; this.time = 0;
    const m = new THREE.ShaderMaterial({ ...KEEP_A, uniforms: { tMask: U.tMask, tNorm: U.tNorm }, vertexShader: `attribute vec4 ia,ib; attribute vec3 ic; varying vec2 vUv; varying vec4 vB,vP; varying vec3 vR,vC; uniform sampler2D tMask; varying float vS; void main(){ vUv=uv; vB=ib; vC=ic; float a=ib.y*6.283, c=cos(a), s=sin(a); vec2 p=mat2(c,s,-s,c)*position.xy*ia.w; vec4 mv=viewMatrix*vec4(ia.xyz,1.0); mv.xy+=p; vP=vec4(ia.xyz+vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0])*p.x+vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1])*p.y,ia.w); vR=ia.xyz-cameraPosition; vS=textureLod(tMask,ia.xz/1280.0+0.5,1.0).g; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `varying vec2 vUv; varying vec4 vB,vP; varying vec3 vR,vC; varying float vS; uniform sampler2D tNorm; ${fogGLSL()}
      float h(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); } float n(vec2 p){ vec2 i=floor(p),u=fract(p); u=u*u*(3.0-2.0*u); return mix(mix(h(i),h(i+vec2(1,0)),u.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x),u.y); }
      void main(){ vec2 q=vUv*2.0-1.0; float r=length(q); float nz=n(q*2.3+vB.w*37.0)*0.6+n(q*6.0+vB.w*91.0)*0.4; float a;
       vec3 dir=normalize(vR); float mu=max(dot(dir,SUN_D),0.0); vec3 sky=vec3(0.36,0.42,0.54)*${(MAP.env).toFixed(2)}, lit=SUN_C*(0.62+2.6*pow(mu,4.0))*vS+sky; vec3 col;
       if(vB.z<0.5){ a=smoothstep(1.0,0.15,r+(nz-0.5)*0.9); col=vC*mix(1.05,0.78,nz)*lit*${MAP.ground.snow ? '1.0' : '1.55'}; }
       else if(vB.z<1.5){ float e=0.50+0.48*n(vec2(atan(q.y,q.x)*2.1+9.0,vB.w*50.0)); a=smoothstep(e,e-0.10,r); vec3 nn=vec3(q,sqrt(max(0.0,1.0-r*r))); col=vC*(0.45+0.75*clamp(nn.y*0.7+nn.z*0.4,0.0,1.0))*(SUN_C*1.1*vS+sky)*${MAP.ground.snow ? '1.0' : '1.3'}; }
       else if(vB.z<2.5){ a=smoothstep(1.0,0.15,r+(nz-0.5)*0.9); col=vC*(0.55+0.8*vS)*(0.6+nz); }
       else if(vB.z<3.5){ a=smoothstep(1.0,0.0,r); a*=a; col=vC*9.0; }
       else { a=smoothstep(1.0,0.35,r+(nz-0.5)*1.3)*(0.55+0.45*smoothstep(0.35,0.7,nz)); col=vC*(0.75+0.5*nz)*(lit*0.9+vec3(1.6)*SUN_C*pow(mu,10.0)*vS); }
       vec4 fg=airFog(vR,cameraPosition); col=mix(col,fg.rgb,fg.a); if(vB.z<1.0||vB.z>1.5) a*=smoothstep(1.0,0.72,r); a*=vB.x*(vB.z<0.5||vB.z>3.5?smoothstep(1.2,6.5,length(vR)):smoothstep(0.5,2.2,length(vR))); if(vB.z<0.5||vB.z>1.5&&vB.z<2.5||vB.z>3.5){ float gh=max(texture2D(tNorm,vP.xz/1280.0+0.5).z,0.0); a*=smoothstep(0.0,0.18+vP.w*0.38,vP.y-gh+0.04); } if(a<0.004) discard; gl_FragColor=vec4(col,a); }` });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; scene.add(this.mesh); this.g = g;
  }
  add(x, y, z, vx, vy, vz, size, grow, life, op, kind, tone) { const i = this.head, j = i * 3; this.head = (i + 1) % CAP; const { p, v, c } = this; p[j] = x; p[j + 1] = y; p[j + 2] = z; v[j] = vx; v[j + 1] = vy; v[j + 2] = vz; c[j] = tone[0]; c[j + 1] = tone[1]; c[j + 2] = tone[2]; this.s0[i] = size; this.gr[i] = grow; this.l[i] = this.m[i] = life; this.o[i] = op; this.k[i] = kind; this.b[i] = 0; this.rot[i] = R(); }

  car(c, dt, cam) {
    const d = (c.p[0] - cam.x) ** 2 + (c.p[2] - cam.z) ** 2; if (d > 170 * 170) { for (const k of c.cp) k.hit = 0; return; }
    const far = d > 60 * 60 ? .35 : d > 25 * 25 ? .7 : 1, m = c.m, S = c.spec, wide = .105 * S.tw, up3 = [m[3], m[4], m[5]];
    for (let i = 0; i < 4; i++) {
      const k = c.cp[i]; if (!c.contact[i]) continue; const sf = SURF[c.surf[i]], T = sf.tone, N = Math.min(1.8, k.N), sl = clamp(k.sl, -22, 26), ss = clamp(k.ss, -16, 16), slide = Math.hypot(sl, ss), av = Math.abs(k.vl), dir = k.vl < -.5 ? -1 : 1;
      const lx = k.fz, lz = -k.fx, big = S.R * S.tw / .34;                                  // left of the wheel, on the ground
      const work = N * slide, plough = N * av * Math.min(1.6, k.sink / .045), out = i % 2 ? -1 : 1;
      const count = x => { x *= dt * far * big; const n = Math.floor(x); return Math.min(9, n + (R() < x - n ? 1 : 0)); };
      // rubber drags material along with it: backwards under power, forwards under braking, sideways in a slide
      const kick = f => [(-k.fx * sl * dir + lx * ss) * f, (-k.fz * sl * dir + lz * ss) * f];
      const patchPoint = () => { const w = (R() - .5) * 2 * wide, b = -dir * S.R * (.18 + R() * .3); return [k.x + lx * w + k.fx * b, k.z + lz * w + k.fz * b]; };
      // 1. powder and dust: hangs in the air, dragged along by the car's wake
      for (let n = count(sf.dust * (work * 4.4 + plough * 1.1 + av * .24)); n > 0; n--) {
        const [x, z] = patchPoint(), f = .22 + R() * .38, [ax, az] = kick(f), wake = .10 + R() * .16, s = .16 + R() * .26 + slide * .012, a = clamp((.10 + work * .026 + plough * .007) * Math.min(1.1, sf.dust + .15), .05, .40);
        this.add(x, k.y + .06, z, ax + c.v[0] * wake + (R() - .5) * (.6 + slide * .14), .35 + R() * .9 + Math.abs(sl) * (.05 + R() * .16) + Math.abs(ss) * .10 * R(), az + c.v[2] * wake + (R() - .5) * (.6 + slide * .14), s * big, 1.3 + slide * .13 + (sf.dust > .9 ? .9 : 0), (.55 + R() * .9) * (MAP.ground.snow ? 1 : 1.55), a, PUFF, T);
      }
      // 2. lumps: half are dug out behind the patch, half ride up on the tread and are thrown off its back
      for (let n = count(sf.clod * (work * 4.6 + plough * 1.0 + av * .06)); n > 0; n--) {
        const [x, z] = patchPoint(), tone = .55 + R() * .6, col = [T[0] * tone, T[1] * tone, T[2] * tone], sz = (.014 + R() * R() * R() * (.034 + k.sink * .34)) * big;
        if (R() < .55 || av < 4) { const f = .30 + R() * .55, [ax, az] = kick(f), up = Math.min(5.2, .4 + R() * 1.0 + Math.abs(sl) * (.06 + R() * .24) + Math.abs(ss) * (.06 + R() * .22)); this.add(x, k.y + .04, z, ax + c.v[0] * .06 + (R() - .5) * (1 + slide * .22), up, az + c.v[2] * .06 + (R() - .5) * (1 + slide * .22), sz, 0, 1.6 + R() * 1.2, 1, CLOD, col); }
        else { const ph = .22 + R() * .60, wr = c.om[i] * S.R * (.55 + R() * .3), hub = S.R, px = -dir * Math.sin(ph) * hub, py = hub * (1 - Math.cos(ph)), vf = k.vl - wr * Math.cos(ph), vu = Math.abs(wr) * Math.sin(ph) * .42; this.add(k.x + k.fx * px + lx * (R() - .5) * wide * 2, k.y + py + .03, k.z + k.fz * px + lz * (R() - .5) * wide * 2, k.fx * vf + lx * (ss * .4 + (R() - .5) * 1.6), Math.min(4.6, vu), k.fz * vf + lz * (ss * .4 + (R() - .5) * 1.6), sz * .8, 0, 1.5 + R(), 1, CLOD, col); }
      }
      // 3. water: sheets pushed out to both sides by the tread, plus a tail off the back
      if (sf.spray) for (let n = count(sf.spray * (av * 2.3 + work * 2.0)); n > 0; n--) {
        const [x, z] = patchPoint(), sheet = R() < .66, side = sheet ? (R() < .72 ? out : -out) : (R() - .5), q = sheet ? (1.2 + av * (.12 + R() * .20)) : R() * 1.5, up = sheet ? 1.0 + av * (.05 + R() * .13) : 1 + av * (.10 + R() * .16), fw = sheet ? .30 + R() * .25 : -.05 + R() * .25, W2 = c.surf[i] === 9 ? T : [T[0] * 1.3, T[1] * 1.3, T[2] * 1.3];
        if (R() < .42) this.add(x, k.y + .05, z, k.fx * k.vl * fw + lx * side * q, up * 1.15, k.fz * k.vl * fw + lz * side * q, .010 + R() * .022, 0, .8 + R() * .6, .8, CLOD, W2); else this.add(x, k.y + .08, z, k.fx * k.vl * fw + lx * side * q, up, k.fz * k.vl * fw + lz * side * q, .16 + R() * .24, .9 + av * .035, .45 + R() * .4, clamp(.16 + av * .014, .1, .5) * Math.min(1, sf.spray), WATER, W2);
      }
      // 4. touching down: a ring bursts out from under this wheel, sized by the impact
      if (k.hit > 1.3) { const h = Math.min(9, k.hit), n = Math.round((4 + h * 3.2) * far); for (let e = 0; e < n; e++) { const a = (e + R()) / n * 6.283, sp = (.8 + R()) * (.8 + h * .55), ca = Math.cos(a), sa = Math.sin(a), wet = sf.spray > .5; if (R() < .35 * sf.clod + .1) this.add(k.x + ca * .15, k.y + .05, k.z + sa * .15, ca * sp + c.v[0] * .18, 1 + R() * h * .55, sa * sp + c.v[2] * .18, .014 + R() * .035, 0, 1.5 + R(), 1, CLOD, T); else this.add(k.x + ca * .15, k.y + .08, k.z + sa * .15, ca * sp * 1.2 + c.v[0] * .22, .3 + R() * h * .22, sa * sp * 1.2 + c.v[2] * .22, .25 + R() * .3, 1.2 + h * .2, .6 + R() * .8, clamp(.12 + h * .045, 0, .5) * Math.max(.35, wet ? 1 : sf.dust), wet ? WATER : PUFF, T); } } k.hit = 0;
    }
    if (c.hit > .25) { const T = SURF[MAP.off].tone; for (let k = 0; k < 7; k++) this.add(c.p[0] + m[6] * 1.8, c.p[1], c.p[2] + m[8] * 1.8, c.v[0] * .4 + (R() - .5) * 5, 1.5 + R() * 3, c.v[2] * .4 + (R() - .5) * 5, .4, 1.8, .8, .35, PUFF, T); } void up3;
  }

  step(dt, cam) {
    this.time += dt; const { p, v, l, m, c, k, land, time } = this, a = this.pa.array, b = this.pb.array, ic = this.pc.array, drag = Math.exp(-dt * 2.3), wd = Math.exp(-dt * .9), ord = this.ord || (this.ord = []); ord.length = 0; let n = 0;
    for (let i = 0; i < CAP; i++) {
      if (l[i] <= 0) continue; l[i] -= dt; if (l[i] <= 0) continue; const j = i * 3, K = k[i];
      if (K === CLOD) {
        if (this.b[i] < 9) { // in flight: gravity, a little air drag, then real contact with the ground
          v[j + 1] -= 9.8 * dt; const q = 1 - .25 * dt; v[j] *= q; v[j + 2] *= q; p[j] += v[j] * dt; p[j + 1] += v[j + 1] * dt; p[j + 2] += v[j + 2] * dt; this.rot[i] += dt * (1 + (i % 5)) * .8;
          let h = land(p[j], p[j + 2]); const water = h < 0 && !this.ice; if (h < 0) h = 0; if (p[j + 1] < h + this.s0[i] * .3 && v[j + 1] < 0) { p[j + 1] = h + this.s0[i] * .3; if (water) { l[i] = 0; if (R() < .4) this.add(p[j], .05, p[j + 2], 0, 1.2, 0, .07, .3, .3, .4, WATER, SURF[9].tone); continue; } if (v[j + 1] > -1.1 || ++this.b[i] > 3) { this.b[i] = 9; l[i] = Math.min(l[i], 1.0 + R() * .8); } else { v[j + 1] *= -.30; v[j] *= .55; v[j + 2] *= .55; } }
        }
      } else if (K !== GLOW) {
        const W2 = K === WATER; if (W2) { v[j + 1] -= 7.5 * dt; v[j] *= wd; v[j + 2] *= wd; } else { // dust: slows fast, drifts, swirls, and spreads along the ground rather than through it
          v[j] = v[j] * drag + (.9 + Math.sin(p[j + 2] * .7 + time * 1.3) * .5) * (1 - drag); v[j + 1] = v[j + 1] * drag + (K === SMOKE ? .9 : .16) * (1 - drag); v[j + 2] = v[j + 2] * drag + Math.sin(p[j] * .6 - time) * .5 * (1 - drag); }
        p[j] += v[j] * dt; p[j + 1] += v[j + 1] * dt; p[j + 2] += v[j + 2] * dt; if (K !== SMOKE) { let h = land(p[j], p[j + 2]); if (h < 0) h = 0; h += .10; if (p[j + 1] < h) { p[j + 1] = h; if (v[j + 1] < 0) { const q = -v[j + 1] * .5; v[j] += Math.sign(v[j]) * q * .5; v[j + 2] += Math.sign(v[j + 2]) * q * .5; v[j + 1] = 0; if (W2) l[i] -= dt * 3; } } }
      }
      ord.push(i);
    }
    const d = this.dst || (this.dst = new Float32Array(CAP)); for (const i of ord) d[i] = (p[i * 3] - cam.x) ** 2 + (p[i * 3 + 1] - cam.y) ** 2 + (p[i * 3 + 2] - cam.z) ** 2; ord.sort((x, y) => d[y] - d[x]);
    for (const i of ord) { const t = 1 - l[i] / m[i], q = n * 4, j = i * 3, K = k[i]; a[q] = p[j]; a[q + 1] = p[j + 1]; a[q + 2] = p[j + 2]; a[q + 3] = K === CLOD ? this.s0[i] * 2 : this.s0[i] + this.gr[i] * Math.sqrt(t); b[q] = K === CLOD ? this.o[i] * Math.min(1, l[i] * 2.5) : this.o[i] * (1 - t) * Math.min(1, t * 9 + .3); b[q + 1] = this.rot[i] + (K === CLOD ? 0 : t * .05); b[q + 2] = K; b[q + 3] = (i * .61803) % 1; ic[n * 3] = c[j]; ic[n * 3 + 1] = c[j + 1]; ic[n * 3 + 2] = c[j + 2]; n++; }
    this.g.instanceCount = n; this.pa.needsUpdate = this.pb.needsUpdate = this.pc.needsUpdate = true; this.count = n;
  }
}

// what drifts in the air on each map; flakes live in a box that wraps around the camera and streak with speed
const AIR = { snow: [2600, 1.1, .9, 1.4, .010, .016, [.80, .84, .95], .85, [2.4, 1.4, .7]], ash: [1100, .35, .5, 1.8, .010, .020, [.17, .165, .175], .75, [.9, .4, .15]], dust: [750, .05, .15, 4.2, .008, .014, [.62, .43, .28], .55, [1.4, .9, .5]], leaves: [150, .7, .6, 1.6, .030, .036, [.50, .20, .035], .95, [1.0, .5, .1]] };
export function makeSnowfall(scene) {
  const [n, fall, fallV, wind, s0, s1, col, alpha, glow] = AIR[MAP.weather], q = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry(), f = x => x.toFixed(4), V = a => `vec3(${a.map(f).join(',')})`; g.index = q.index; g.setAttribute('position', q.attributes.position); const s = new Float32Array(n * 4); for (let i = 0; i < n * 4; i++) s[i] = R(); g.setAttribute('is', new THREE.InstancedBufferAttribute(s, 4)); g.instanceCount = n;
  const u = { uTime: U.uTime, uV: { value: new THREE.Vector3() } }, m = new THREE.ShaderMaterial({ ...KEEP_A, uniforms: u, vertexShader: `attribute vec4 is; uniform float uTime; uniform vec3 uV; varying vec2 q; varying float a,mu,em; void main(){ vec3 B=vec3(44.0,22.0,44.0); vec3 w=is.xyz*B+vec3(uTime*${f(wind)}+sin(uTime*0.7+is.w*40.0)*0.7,-uTime*(${f(fall)}+is.w*${f(fallV)}),uTime*0.5+cos(uTime*0.9+is.w*70.0)*0.6); vec3 c=mod(w-cameraPosition+B*0.5,B)-B*0.5; vec3 p=cameraPosition+c; vec4 mv=viewMatrix*vec4(p,1.0); vec3 st=mat3(viewMatrix)*(uV*0.016); float sz=${f(s0)}+is.w*${f(s1)}; vec2 d=st.xy-mv.xy*(st.z/min(mv.z,-0.3)); float L=length(d); vec2 t=L>1e-4?d/L:vec2(0.0,1.0); vec2 nn=vec2(-t.y,t.x); mv.xy+=nn*position.x*sz*2.0${MAP.weather === 'leaves' ? '*(0.35+abs(sin(uTime*3.0+is.w*50.0)))' : ''}+t*position.y*(sz*2.0+min(L,0.9)); q=position.xy*2.0; float dist=length(c); a=smoothstep(22.0,12.0,dist)*smoothstep(0.6,2.0,dist)*min(1.0,0.85*(sz*2.2+0.03)/(sz+min(L,0.9)*0.35)); mu=max(dot(normalize(c),${V(SUN_DIR.toArray())}),0.0); em=${MAP.weather === 'ash' ? 'step(0.90,is.w)*(0.6+0.4*sin(uTime*6.0+is.x*90.0))' : '0.0'}; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `varying vec2 q; varying float a,mu,em; void main(){ float k=smoothstep(1.0,0.2,length(q)); gl_FragColor=vec4(${V(col)}+${V(glow)}*pow(mu,5.0)+vec3(7.0,1.5,0.2)*em,k*a*${f(alpha)}); }` });
  const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = 6; scene.add(o); return { mesh: o, uV: u.uV.value };
}

// Ruts: a five-point cross-section per wheel. The floor carries the tread print, the lips are the material pushed aside.
const SEG = 150, OFF = [-1.75, -1.0, 0, 1.0, 1.75], STEP = .55;
export class Trails {
  constructor(scene, land) {
    this.land = land; this.cars = new Map(); this.scene = scene; this.mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: MAP.ground.wet ? .55 : .8, vertexColors: true, ...KEEP_A, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { key: 'trail', vpars: 'attribute vec2 aT; varying vec2 vT;', begin: '#include <begin_vertex>\nvT=aT;', fpars: 'varying vec2 vT;',
      color: 'if(vColor.a<0.012) discard; diffuseColor=clamp(diffuseColor,0.0,1.0); { float dd=length(vW-cameraPosition), x=abs(vT.x); float t=smoothstep(0.42,0.58,abs(fract(vT.y*5.5-x*0.55)*2.0-1.0))*step(x,0.95)*step(0.10,x); diffuseColor.rgb*=mix(1.0,mix(0.66,1.16,t),smoothstep(26.0,6.0,dd)*smoothstep(1.05,0.9,x)); }' });
  }
  get(c) {
    let t = this.cars.get(c.id); if (t) return t; const n = 4 * SEG * 5, g = new THREE.BufferGeometry(), mk = (k, s) => { const a = new THREE.BufferAttribute(new Float32Array(n * s), s).setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); return a; }, p = mk('position', 3), nr = mk('normal', 3), col = mk('color', 4), uv = mk('aT', 2), ix = [];
    for (let w = 0; w < 4; w++) for (let s = 0; s < SEG; s++) for (let e = 0; e < 4; e++) { const a = (w * SEG + s) * 5 + e, b = (w * SEG + (s + 1) % SEG) * 5 + e; ix.push(a, b, a + 1, a + 1, b, b + 1); } for (let i = 0; i < n; i++) nr.array[i * 3 + 1] = 1;
    g.setIndex(ix); const m = new THREE.Mesh(g, this.mat); m.frustumCulled = false; m.receiveShadow = true; m.renderOrder = 1; this.scene.add(m); t = { p, nr, col, uv, g, m, w: [0, 1, 2, 3].map(() => ({ h: 0, x: 1e9, z: 1e9, d: 0 })) }; this.cars.set(c.id, t); return t;
  }
  step(c) {
    const t = this.get(c), S = c.spec, half = .118 * S.tw;
    for (let i = 0; i < 4; i++) {
      const k = c.cp[i], w = t.w[i], on = c.contact[i], x = on ? k.x : c.p[0], z = on ? k.z : c.p[2], dx = x - w.x, dz = z - w.z, D = Math.hypot(dx, dz); if (D < STEP) continue; const jump = D > 5; w.x = x; w.z = z; w.d += jump ? 1 : D; const s = w.h; w.h = (s + 1) % SEG;
      const sf = SURF[c.surf[i]], T = sf.tone, ice = c.surf[i] === 1, water = c.surf[i] === 9, slide = Math.min(1, Math.hypot(k.sl, k.ss) / 9), al = on && !jump && !water ? clamp((ice ? .16 : .30) + k.sink * 6.5 + slide * .28, 0, .92) : 0;
      const tx = jump ? k.fx : dx / D, tz = jump ? k.fz : dz / D, lx = tz, lz = -tx, hw = half * (1 + Math.min(1.2, Math.abs(k.ss) * .10)), lip = Math.min(.055, k.sink * .55 + slide * .012), snow = c.surf[i] < 3, fl = snow ? (ice ? 1.05 : .60) : .46, lp = snow ? 1.02 : .92;
      const row = (h, first) => { for (let e = 0; e < 5; e++) { const q = (i * SEG + h) * 5 + e, o = OFF[e] * hw, X = x + lx * o, Z = z + lz * o, edge = e === 0 || e === 4, wall = e === 1 || e === 3, sg = e < 2 ? 1 : -1, kk = e === 2 ? fl : wall ? (fl + lp) / 2 : lp; t.p.setXYZ(q, X, Math.max(0, this.land(X, Z)) + .020 + (wall ? lip : 0), Z); const tl = wall ? .55 * sg : edge ? -.45 * sg : 0, l = 1 / Math.hypot(1, tl); t.nr.setXYZ(q, lx * tl * l, l, lz * tl * l); t.col.setXYZW(q, T[0] * kk * .8, T[1] * kk * .8, T[2] * kk * (snow ? .92 : .8), first ? 0 : edge ? 0 : wall ? al * .8 : al); t.uv.setXY(q, OFF[e], w.d); } };
      const tail = (s + 2) % SEG; row(s, false); row(w.h, true);
      // the buffer is a ring: the oldest rows must be invisible, or newest and oldest get joined by a long stretched ribbon
      for (let q = 0; q < 10; q++) { const h = (tail + q) % SEG; for (let e = 0; e < 5; e++) { const i4 = ((i * SEG + h) * 5 + e) * 4 + 3; t.col.array[i4] = q < 2 ? 0 : t.col.array[i4] * .86; } t.col.addUpdateRange((i * SEG + h) * 20, 20); }
      for (const h of [s, w.h]) for (const [a, n] of [[t.p, 3], [t.nr, 3], [t.col, 4], [t.uv, 2]]) a.addUpdateRange((i * SEG + h) * 5 * n, 5 * n);
      t.p.needsUpdate = t.nr.needsUpdate = t.col.needsUpdate = t.uv.needsUpdate = true;
    }
  }
  clear() { for (const t of this.cars.values()) { this.scene.remove(t.m); t.g.dispose(); } this.cars.clear(); }
}
