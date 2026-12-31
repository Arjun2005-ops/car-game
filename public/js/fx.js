// The camera: ambient occlusion, light shafts, bloom, motion blur, filmic tone curve and colour grade.
// Everything is always on. When a machine can't keep up, only the internal resolution moves.
import * as THREE from '../vendor/three.module.min.js';
import { U, SUN_DIR } from './world.js';
import { MAP } from './track.js';

const VS = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }';
const NOISE = 'float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(0.06711056,0.00583715)))); }';
const mat = (fs, u, o = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false, toneMapped: false, ...o });
const rt = (o = {}) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, ...o });

export class FX {
  constructor(r) {
    this.r = r; this.scale = 1; this.auto = true; this.acc = 0; this.n = 0;
    this.scene = rt({ depthBuffer: true, samples: 4 }); this.scene.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.ao = rt({ type: THREE.UnsignedByteType }); this.ao2 = rt({ type: THREE.UnsignedByteType }); this.vol = rt(); this.bl = [0, 1, 2, 3, 4].map(() => rt()); this.up = [0, 1, 2, 3].map(() => rt());
    this.q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.q.frustumCulled = false; this.qs = new THREE.Scene(); this.qs.add(this.q); this.qc = new THREE.Camera();
    this.prev = new THREE.Matrix4(); this.cur = new THREE.Matrix4(); this.first = true;
    const D = { value: this.scene.depthTexture }, S = { value: this.scene.texture }, V2 = () => ({ value: new THREE.Vector2() }), M4 = () => ({ value: new THREE.Matrix4() });
    this.common = { tD: D, uIP: M4(), uP: M4() };
    this.mAO = mat(`varying vec2 vUv; uniform sampler2D tD; uniform mat4 uIP,uP; uniform vec2 uPx; ${NOISE}
      vec3 at(ivec2 i){ ivec2 s=textureSize(tD,0); i=clamp(i,ivec2(0),s-1); vec4 p=uIP*vec4(vec3((vec2(i)+0.5)/vec2(s),texelFetch(tD,i,0).x)*2.0-1.0,1.0); return p.xyz/p.w; }
      vec3 vp(vec2 u){ return at(ivec2(floor(u*vec2(textureSize(tD,0))))); }
      void main(){ ivec2 c0=clamp(ivec2(gl_FragCoord.xy)*2,ivec2(1),textureSize(tD,0)-2); float d0=texelFetch(tD,c0,0).x; if(d0>0.99995){ gl_FragColor=vec4(1.0); return; } vec3 p=at(c0); float z=-p.z; if(z>110.0){ gl_FragColor=vec4(1.0); return; }
       vec3 r=at(c0+ivec2(1,0))-p,l=p-at(c0-ivec2(1,0)),t=at(c0+ivec2(0,1))-p,b=p-at(c0-ivec2(0,1));
       vec3 dx=abs(r.z)<abs(l.z)?r:l, dy=abs(t.z)<abs(b.z)?t:b; vec3 n=normalize(cross(dx,dy));
       float R=mix(0.75,2.2,clamp(z/60.0,0.0,1.0)), sr=min(R*uP[1][1]*0.5/z,0.12), a0=ign(gl_FragCoord.xy)*6.2831, o=0.0;
       for(int i=0;i<12;i++){ float k=(float(i)+0.5)/12.0, a=a0+float(i)*2.39996; vec2 u=vUv+vec2(cos(a)*uP[0][0]/uP[1][1],sin(a))*sr*sqrt(k); vec3 v=vp(u)-p; float dd=dot(v,v); o+=max(0.0,dot(v,n)-0.012*z*0.35-0.01)/(dd+0.02)*smoothstep(R*R,0.0,dd)*1.0; }
       float ao=clamp(1.0-o*0.30,0.0,1.0); gl_FragColor=vec4(mix(ao,1.0,smoothstep(60.0,110.0,z)),z/110.0,0.0,1.0); }`, { ...this.common, uPx: V2() });
    this.mAOb = mat(`varying vec2 vUv; uniform sampler2D t; uniform vec2 uPx; void main(){ vec4 c=texture2D(t,vUv); float s=0.0,w=0.0; for(int j=-2;j<2;j++)for(int i=-2;i<2;i++){ vec4 q=texture2D(t,vUv+(vec2(float(i),float(j))+0.5)*uPx); float k=1.0/(0.004+abs(q.g-c.g)*3.0); s+=q.r*k; w+=k; } gl_FragColor=vec4(s/w,c.g,0.0,1.0); }`, { t: { value: this.ao.texture }, uPx: V2() });
    this.mVol = mat(`varying vec2 vUv; uniform sampler2D tD,tS,tSh,tMask; uniform mat4 uIVP,uShM; uniform vec3 uCam,uSunS; uniform float uShOn; ${NOISE}
      uniform vec3 L;
      float up(vec4 v){ return dot(v,vec4(255./256.*vec3(1.,1./256.,1./65536.),1./16777216.)); }
      void main(){ float d=texture2D(tD,vUv).x; vec4 w=uIVP*vec4(vec3(vUv,d)*2.0-1.0,1.0); vec3 ray=w.xyz/w.w-uCam; float len=length(ray); vec3 dir=ray/len; float mu=max(dot(dir,L),0.0), n=ign(gl_FragCoord.xy);
       float v=0.0, far=min(len,64.0); if(uShOn>0.5){ for(int i=0;i<14;i++){ float t=(float(i)+n)/14.0; vec3 p=uCam+dir*far*t*t*1.0; vec4 s=uShM*vec4(p,1.0); vec3 q=s.xyz/s.w; float lit=1.0; if(q.x>0.0&&q.x<1.0&&q.y>0.0&&q.y<1.0&&q.z<1.0) lit=step(q.z,up(texture2D(tSh,q.xy))+0.001); lit*=texture2D(tMask,p.xz/1280.0+0.5).g; v+=lit*2.0*t; } v*=far/14.0; }
       float phase=0.05+0.55*pow(mu,5.0)+1.2*pow(mu,28.0);
       float r=0.0; if(uSunS.z>0.0){ vec2 dl=(uSunS.xy-vUv); float a=length(dl*vec2(1.6,1.0)); dl*=min(1.0,0.55/max(a,1e-3))/22.0; vec2 u=vUv+dl*n; float dec=1.0; for(int i=0;i<22;i++){ if(u.x>0.0&&u.x<1.0&&u.y>0.0&&u.y<1.0){ float sky=step(0.99995,texture2D(tD,u).x); r+=sky*dec*smoothstep(0.55,0.0,length((u-uSunS.xy)*vec2(1.6,1.0))); } dec*=0.955; u+=dl; } r/=22.0; }
       gl_FragColor=vec4(v*phase*0.0125, r*uSunS.z*(0.15+pow(mu,3.0)), 0.0, 1.0); }`, { tD: D, tS: S, tSh: { value: null }, tMask: U.tMask, uIVP: M4(), uShM: M4(), uCam: { value: new THREE.Vector3() }, uSunS: { value: new THREE.Vector3() }, uShOn: { value: 0 }, L: { value: SUN_DIR } });
    this.mDown = mat(`varying vec2 vUv; uniform sampler2D t; uniform vec2 uPx; uniform float uT; vec3 s(vec2 o){ return min(texture2D(t,vUv+o*uPx).rgb,vec3(40.0)); }
      void main(){ vec3 c=s(vec2(0))*0.25+(s(vec2(-1,-1))+s(vec2(1,-1))+s(vec2(-1,1))+s(vec2(1,1)))*0.125+(s(vec2(-2,0))+s(vec2(2,0))+s(vec2(0,-2))+s(vec2(0,2)))*0.0625; if(uT>0.0){ float l=max(c.r,max(c.g,c.b)); c*=smoothstep(uT*0.7,uT*2.2,l); } gl_FragColor=vec4(c,1.0); }`, { t: { value: null }, uPx: V2(), uT: { value: 0 } });
    this.mUp = mat(`varying vec2 vUv; uniform sampler2D t,b; uniform vec2 uPx; vec3 s(vec2 o){ return texture2D(t,vUv+o*uPx).rgb; } void main(){ vec3 c=(s(vec2(-1,-1))+s(vec2(1,-1))+s(vec2(-1,1))+s(vec2(1,1))+2.0*(s(vec2(-1,0))+s(vec2(1,0))+s(vec2(0,-1))+s(vec2(0,1)))+4.0*s(vec2(0)))/16.0; gl_FragColor=vec4(c*0.85+texture2D(b,vUv).rgb,1.0); }`, { t: { value: null }, b: { value: null }, uPx: V2() });
    this.mOut = mat(`varying vec2 vUv; uniform sampler2D tS,tD,tAO,tV,tB; uniform mat4 uIVP,uPrev; uniform float uShutter,uTime,uFade,uSpeed; uniform vec2 uPx,uVPx; uniform vec3 uSun,uSh,uHi; uniform float uSat,uCon,uExpo; ${NOISE}
      vec3 aces(vec3 x){ x=mat3(0.59719,0.076,0.0284,0.35458,0.90834,0.13383,0.04823,0.01566,0.83777)*x; vec3 a=x*(x+0.0245786)-0.000090537,b=x*(0.983729*x+0.4329510)+0.238081; x=a/b; return clamp(mat3(1.60475,-0.10208,-0.00327,-0.53108,1.10813,-0.07276,-0.07367,-0.00605,1.07602)*x,0.0,1.0); }
      void main(){ vec4 c0=texture2D(tS,vUv); float d=texture2D(tD,vUv).x; vec3 col=min(c0.rgb,vec3(60.0));
       vec4 w=uIVP*vec4(vec3(vUv,d)*2.0-1.0,1.0); vec4 pr=uPrev*vec4(w.xyz/w.w,1.0); vec2 vel=(vUv-(pr.xy/pr.w*0.5+0.5))*uShutter; float vl=length(vel); vel*=min(1.0,0.045/max(vl,1e-5));
       if(c0.a>0.5&&vl>0.0008&&pr.w>0.0){ float n=ign(gl_FragCoord.xy)-0.5, ws=1.0; for(int i=0;i<16;i++){ float t=(float(i)+0.5+n)/16.0-0.5; vec4 s=texture2D(tS,vUv+vel*t); float k=s.a; col+=min(s.rgb,vec3(30.0))*k; ws+=k; } col/=ws; }
       col*=mix(vec3(0.16,0.19,0.27),vec3(1.0),texture2D(tAO,vUv).r);
       vec2 v=(texture2D(tV,vUv+uVPx*vec2(0.5,0.5)).rg+texture2D(tV,vUv+uVPx*vec2(-0.5,0.5)).rg+texture2D(tV,vUv+uVPx*vec2(0.5,-0.5)).rg+texture2D(tV,vUv-uVPx*0.5).rg)*0.25;
       col+=uSun*(v.x*1.15+v.y*0.95); col+=texture2D(tB,vUv).rgb*0.085;
       vec2 q=vUv-0.5; col*=1.0-dot(q,q)*0.62;
       col=aces(col*uExpo);
       // grade: teal shadows, warm highlights, a little punch
       float l=dot(col,vec3(0.2126,0.7152,0.0722)); col=mix(vec3(l),col,uSat); col+=mix(uSh,uHi,smoothstep(0.08,0.75,l)); col=mix(col,col*col*(3.0-2.0*col),uCon);
       col=clamp(col,0.0,1.0); col=mix(col*12.92,1.055*pow(max(col,1e-5),vec3(0.41667))-0.055,step(0.0031308,col));
       col+=(ign(gl_FragCoord.xy+fract(uTime)*61.0)-0.5)*0.018; gl_FragColor=vec4(col*uFade,1.0); }`, { tS: S, tD: D, tAO: { value: this.ao2.texture }, tV: { value: this.vol.texture }, tB: { value: this.up[0].texture }, uIVP: M4(), uPrev: M4(), uShutter: { value: 0 }, uTime: U.uTime, uFade: { value: 1 }, uSpeed: { value: 0 }, uPx: V2(), uVPx: V2(), uSun: { value: new THREE.Vector3() }, uSh: { value: new THREE.Vector3() }, uHi: { value: new THREE.Vector3() }, uSat: { value: 1 }, uCon: { value: 0 }, uExpo: { value: 1 } });
  }
  // colours of the current map
  look() { const u = this.mOut.uniforms, g = MAP.grade; u.uSun.value.set(...MAP.sunCol).multiply(new THREE.Vector3(1, .94, .9)); u.uSh.value.set(...g.sh); u.uHi.value.set(...g.hi); u.uSat.value = g.sat; u.uCon.value = g.con; u.uExpo.value = MAP.expo; this.first = true; }
  resize(w, h, dpr) { this.W = w; this.H = h; this.dpr = dpr; this.r.setPixelRatio(dpr); this.r.setSize(w, h, false); this.apply(); }
  apply() {
    const w = Math.max(320, Math.round(this.W * this.dpr * this.scale)), h = Math.max(180, Math.round(this.H * this.dpr * this.scale)); this.w = w; this.h = h;
    this.scene.setSize(w, h); this.ao.setSize(w >> 1, h >> 1); this.ao2.setSize(w >> 1, h >> 1); this.vol.setSize(w >> 2, h >> 2); this.bl.forEach((b, i) => b.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)))); this.up.forEach((b, i) => b.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)))); this.first = true;
  }
  // keep it smooth: nudge resolution, never features
  tune(ms) {
    if (!this.auto || document.hidden) return; this.acc += Math.min(ms, 120); if (++this.n < 50) return; const a = this.acc / this.n; this.acc = this.n = 0; let s = this.scale;
    if (a > 21) s = Math.max(.5, s - (a > 32 ? .16 : .08)); else if (a < 17.2 && s < 1) { this.ok = (this.ok || 0) + 1; if (this.ok > 5) { s = Math.min(1, s + .06); this.ok = 0; } } if (a >= 17.2) this.ok = 0;
    if (Math.abs(s - this.scale) > .01) { this.scale = s; this.apply(); }
  }
  pass(m, target) { this.q.material = m; this.r.setRenderTarget(target); this.r.render(this.qs, this.qc); }
  render(scene, camera, sun, dt, fade = 1) {
    const r = this.r, px = (m, t) => m.uniforms.uPx.value.set(1 / t.width, 1 / t.height); r.setRenderTarget(this.scene); r.clear(); r.render(scene, camera);
    this.common.uIP.value.copy(camera.projectionMatrixInverse); this.common.uP.value.copy(camera.projectionMatrix);
    this.cur.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); const inv = this.mOut.uniforms.uIVP.value.copy(this.cur).invert(); if (this.first) { this.prev.copy(this.cur); this.first = false; }
    px(this.mAO, this.scene); this.pass(this.mAO, this.ao); px(this.mAOb, this.ao); this.pass(this.mAOb, this.ao2);
    const v = this.mVol.uniforms; v.uIVP.value.copy(inv); v.uCam.value.copy(camera.position); const s = SUN_DIR.clone().multiplyScalar(5000).add(camera.position).project(camera), f = camera.getWorldDirection(new THREE.Vector3()).dot(SUN_DIR); v.uSunS.value.set(s.x * .5 + .5, s.y * .5 + .5, THREE.MathUtils.smoothstep(f, .25, .6));
    if (sun.shadow.map) { v.tSh.value = sun.shadow.map.texture; v.uShM.value.copy(sun.shadow.matrix); v.uShOn.value = 1; } this.pass(this.mVol, this.vol);
    let src = this.scene; this.bl.forEach((b, i) => { this.mDown.uniforms.t.value = src.texture; this.mDown.uniforms.uT.value = i ? 0 : 1.15; px(this.mDown, src); this.pass(this.mDown, b); src = b; });
    for (let i = 3; i >= 0; i--) { this.mUp.uniforms.t.value = src.texture; this.mUp.uniforms.b.value = this.bl[i].texture; px(this.mUp, src); this.pass(this.mUp, this.up[i]); src = this.up[i]; }
    const o = this.mOut.uniforms; o.uPrev.value.copy(this.prev); o.uShutter.value = Math.min(1.6, .024 / Math.max(dt, .004)); o.uFade.value = fade; o.uVPx.value.set(1 / this.vol.width, 1 / this.vol.height); this.pass(this.mOut, null); this.prev.copy(this.cur);
  }
}
