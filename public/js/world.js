// Everything you drive past: HDR sky, snow, frozen lake, forest, rocks, crowd, banners.
import * as THREE from '../vendor/three.module.min.js';
import { WORLD, N, CELL, HALF, SUN, LAKE, MAP, baseHeight, clamp, lerp, smooth, rng, noise, nearest, lateral } from './track.js';

export const SUN_DIR = new THREE.Vector3(0, 1, 0);
const f = n => n.toFixed(5), V = a => `vec3(${a.map(f).join(',')})`, SV = () => V([SUN.x, SUN.y, SUN.z]);
let trash = [];                    // render targets of the current map, freed when another one loads
export const U = {
  uTime: { value: 0 }, tMask: { value: null }, tNorm: { value: null }, tSnow: { value: null }, tIce: { value: null }, tAux: { value: null },
  uShC: { value: new THREE.Vector3() }, tRefl: { value: null }, uReflM: { value: new THREE.Matrix4() }, uReflOn: { value: 0 },
};

// ---- atmosphere: every material shares this fog ---------------------------
export const fogGLSL = () => { const g = MAP.fog; return `
const vec3 SUN_D = ${SV()}; const vec3 SUN_C = ${V(MAP.sunCol)};
vec4 airFog(vec3 ray, vec3 cam){
  float d = length(ray), dy = ray.y; vec3 dir = ray/max(d,1e-3);
  float k = dy/${f(g.h)}; float g = abs(k)<0.002 ? 1.0 : (1.0-exp(-k))/k;
  float a = 1.0-exp(-d*${f(g.d)}*exp(-max(cam.y,0.0)/${f(g.h)})*g - pow(d*${f(g.d2)},2.0));
  float m = max(dot(dir,SUN_D),0.0);
  vec3 c = mix(${V(g.cool)}, ${V(g.warm)}, 0.25+0.75*pow(m,2.0)*step(0.0,dot(dir,SUN_D))) * 0.92 + ${V(g.glow)}*(0.55*pow(m,10.0)+0.7*pow(m,60.0));
  return vec4(c, clamp(a,0.0,1.0));
}`; };
// Call after track.setMap() and before building anything: all shaders are written for one map's light.
export function applyMap() {
  SUN_DIR.set(SUN.x, SUN.y, SUN.z); const C = THREE.ShaderChunk;
  C.fog_pars_vertex = '#ifdef USE_FOG\nvarying vec3 vFogRay;\n#endif'; C.fog_vertex = '#ifdef USE_FOG\nvFogRay = (vec4(mvPosition.xyz,0.0)*viewMatrix).xyz;\n#endif';
  C.fog_pars_fragment = '#ifdef USE_FOG\nvarying vec3 vFogRay; uniform vec3 fogColor; uniform float fogDensity;\n' + fogGLSL() + '\n#endif';
  C.fog_fragment = '#ifdef USE_FOG\n{ vec4 fg = airFog(vFogRay, cameraPosition); gl_FragColor.rgb = mix(gl_FragColor.rgb, fg.rgb, fg.a); }\n#endif';
}
// Several maps can stay built at once. Each keeps its own textures; switching puts them back.
const OWN = ['tMask', 'tNorm', 'tAux', 'tRefl'];
export const beginState = () => { trash = []; };
export const takeState = () => ({ trash, tex: OWN.map(k => U[k].value) });
export const putState = st => { trash = st.trash; OWN.forEach((k, i) => { U[k].value = st.tex[i]; }); };
export function disposeScene(scene, st) {
  scene.traverse(o => { o.geometry?.dispose(); for (const m of [].concat(o.material || [], o.customDepthMaterial || [])) { for (const k in m) if (m[k]?.isTexture && !m[k].isRenderTargetTexture) m[k].dispose(); m.dispose(); } if (o.isInstancedMesh) o.dispose(); if (o.shadow) o.shadow.dispose?.(); });
  scene.environment = null; for (const t of st.trash) t.dispose(); for (const t of st.tex) t?.dispose();
}

const WPOS = `#include <project_vertex>
{ vec4 q4 = vec4(transformed,1.0);
#ifdef USE_INSTANCING
q4 = instanceMatrix*q4;
#endif
vW = (modelMatrix*q4).xyz; }`;
const SUNFN = `varying vec3 vW; uniform sampler2D tMask, tNorm; uniform vec3 uShC; uniform float uTime;
float bakedSun(vec3 w){ vec2 u = w.xz/${WORLD}.0+0.5; if(u.x<0.0||u.y<0.0||u.x>1.0||u.y>1.0) return 1.0;
 vec4 m = texture2D(tMask,u); float hAbove = clamp((w.y-texture2D(tNorm,u).z)/14.0,0.0,1.0);
 return mix(m.g,1.0,hAbove)*mix(1.0,mix(m.b,1.0,hAbove),smoothstep(40.0,56.0,distance(w.xz,uShC.xz))); }`;
const LIT = () => THREE.ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= bk;');

// Wrap a standard material so it knows its world position and the long, baked mountain shadows.
export function patch(mat, o = {}) {
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U, o.uniforms || {});
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform float uTime;\n' + (o.vpars || ''))
      .replace('#include <project_vertex>', WPOS);
    if (o.begin) sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', o.begin);
    if (o.normal) sh.vertexShader = sh.vertexShader.replace('#include <beginnormal_vertex>', o.normal);
    let fs = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + SUNFN + (o.fpars || ''))
      .replace('#include <lights_fragment_begin>', 'float bk = bakedSun(vW);\n' + LIT());
    if (o.color) fs = fs.replace('#include <color_fragment>', '#include <color_fragment>\n' + o.color);
    if (o.rough) fs = fs.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + o.rough);
    if (o.norm) fs = fs.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + o.norm);
    if (o.noFlip) fs = fs.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
    if (o.after) fs = fs.replace('#include <opaque_fragment>', o.after + '\n#include <opaque_fragment>');
    if (o.mask) fs = fs.replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 0.0;');
    sh.fragmentShader = fs;
  };
  const key = (o.key || 'p') + MAP.id; mat.customProgramCacheKey = () => key;
  return mat;
}

export function canvas(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; }
export function canvasTex(w, h, draw, srgb = true) { const t = new THREE.CanvasTexture(canvas(w, h, draw)); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }
export function merge(list) { // list of BufferGeometry (same attributes) -> one
  let v = 0, n = 0; const names = Object.keys(list[0].attributes); for (const g of list) { v += g.attributes.position.count; n += g.index ? g.index.count : g.attributes.position.count; }
  const out = new THREE.BufferGeometry(), idx = new Uint32Array(n);
  for (const k of names) { const s = list[0].attributes[k].itemSize, a = new Float32Array(v * s); let o = 0; for (const g of list) { a.set(g.attributes[k].array, o); o += g.attributes[k].array.length; } out.setAttribute(k, new THREE.BufferAttribute(a, s)); }
  let vo = 0, io = 0; for (const g of list) { const c = g.attributes.position.count; if (g.index) for (let i = 0; i < g.index.count; i++) idx[io++] = g.index.array[i] + vo; else for (let i = 0; i < c; i++) idx[io++] = i + vo; vo += c; }
  out.setIndex(new THREE.BufferAttribute(idx, 1)); return out;
}
export function tint(g, r, gg, b) { const n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = r; a[i * 3 + 1] = gg; a[i * 3 + 2] = b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; }

// ---- textures made from noise --------------------------------------------
function tileHeights(S, layers, seed) { // seamless noise tile
  const h = new Float32Array(S * S), r = rng(seed);
  for (const [per, amp, ridge] of layers) {
    const g = new Float32Array(per * per); for (let i = 0; i < g.length; i++) g[i] = r() * 6.283;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const x = i / S * per, y = j / S * per, xi = x | 0, yi = y | 0, xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      const d = (a, b) => { const t = g[((yi + b) % per) * per + (xi + a) % per]; return Math.cos(t) * (xf - a) + Math.sin(t) * (yf - b); };
      let n = lerp(lerp(d(0, 0), d(1, 0), u), lerp(d(0, 1), d(1, 1), u), v) * 1.5; if (ridge) n = 0.5 - Math.abs(n); h[j * S + i] += n * amp;
    }
  }
  return h;
}
function normalTile(S, layers, seed, k) {
  const h = tileHeights(S, layers, seed), d = new Uint8Array(S * S * 4); let lo = 1e9, hi = -1e9; for (const v of h) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const a = h[j * S + (i + 1) % S] - h[j * S + (i + S - 1) % S], b = h[((j + 1) % S) * S + i] - h[((j + S - 1) % S) * S + i], q = (j * S + i) * 4, l = 1 / Math.hypot(a * k, b * k, 1);
    d[q] = (-a * k * l * 0.5 + 0.5) * 255; d[q + 1] = (-b * k * l * 0.5 + 0.5) * 255; d[q + 2] = l * 255; d[q + 3] = (h[j * S + i] - lo) / (hi - lo) * 255;
  }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8; t.needsUpdate = true; return t;
}

// Hand the baked arrays (bake.js) to the GPU. The two detail tiles are the same on every map, so they are made once.
export function uploadMaps(d) {
  const mk = (a, type) => { const t = new THREE.DataTexture(a, d.ter.G, d.ter.G, THREE.RGBAFormat, type); t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t; };
  U.tNorm.value = mk(d.nd, THREE.HalfFloatType); U.tMask.value = mk(d.md, THREE.UnsignedByteType); U.tAux.value = mk(d.ax, THREE.UnsignedByteType);
  U.tSnow.value ||= normalTile(512, [[6, 1, 0], [13, .55, 0], [29, .3, 0], [64, .22, 0], [128, .16, 0]], 5, 7);
  U.tIce.value ||= normalTile(512, [[5, .8, 1], [11, .6, 1], [31, .4, 0], [90, .35, 0], [170, .22, 0]], 9, 9);
}

// ---- sky -----------------------------------------------------------------
export function makeSky(renderer, scene) {
  const k = MAP.sky;
  const FS = `varying vec2 vUv; ${fogGLSL()}
  float h2(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
  float vn(vec2 p){ vec2 i=floor(p),u=fract(p); u=u*u*(3.0-2.0*u); return mix(mix(h2(i),h2(i+vec2(1,0)),u.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),u.x),u.y); }
  float fb(vec2 p){ float s=0.0,a=0.5; mat2 m=mat2(1.6,1.2,-1.2,1.6); for(int i=0;i<7;i++){ s+=a*vn(p); p=m*p; a*=0.52; } return s; }
  void main(){ float ph=(vUv.x-0.5)*6.28318531, th=vUv.y*3.14159265; vec3 d=vec3(cos(ph)*sin(th), -cos(th), sin(ph)*sin(th));
   float m=max(dot(d,SUN_D),0.0), e=max(d.y,0.0);
   vec3 hor=mix(${V(k.horA)},${V(k.horB)},pow(clamp(0.5+0.5*dot(normalize(d.xz+1e-4),normalize(SUN_D.xz)),0.0,1.0),1.6));
   vec3 c=mix(hor,${V(k.mid)},1.0-exp(-e*3.4)); c=mix(c,${V(k.top)},smoothstep(0.35,1.0,e));
   c+=${V(k.sun)}*(0.55*pow(m,7.0)+1.3*pow(m,48.0)+3.0*pow(m,420.0));
   if(d.y>0.0){ vec2 p=d.xz/(d.y+0.16)*vec2(0.75,1.5); vec2 w=vec2(fb(p*0.7+3.1),fb(p*0.7+9.7)); float n=fb(p+w*1.3), n2=fb(p+w*1.3+normalize(SUN_D.xz)*0.16);
     float cv=smoothstep(${f(k.c0)},${f(k.c1)},n)*smoothstep(0.015,0.16,d.y); float lit=clamp((n-n2)*4.0+0.5,0.0,1.0);
     vec3 cc=mix(${V(k.cA)},mix(${V(k.cB)},${V(k.cC)},pow(m,3.0)),lit*0.85+0.1); cc+=${V(k.sun)}*2.2*pow(m,14.0)*(1.0-cv)*0.8;
     c=mix(c,cc,cv*0.88); }
   vec4 fg=airFog(d*9000.0,vec3(0.0,20.0,0.0)); c=mix(c,fg.rgb,smoothstep(0.13,-0.01,d.y)*0.85);
   if(d.y<0.0) c=mix(c,${V(k.low)},smoothstep(0.0,-0.2,d.y));
   gl_FragColor=vec4(clamp(c,vec3(0.0),vec3(40.0)),1.0); }`;
  const rt = new THREE.WebGLRenderTarget(2048, 1024, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ depthTest: false, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }', fragmentShader: FS }));
  const s = new THREE.Scene(); quad.frustumCulled = false; s.add(quad); renderer.setRenderTarget(rt); renderer.render(s, new THREE.Camera()); renderer.setRenderTarget(null);
  rt.texture.mapping = THREE.EquirectangularReflectionMapping;
  const pm = new THREE.PMREMGenerator(renderer), env = pm.fromEquirectangular(rt.texture); scene.environment = env.texture; scene.environmentIntensity = MAP.env; trash.push(rt, env); pm.dispose(); quad.geometry.dispose(); quad.material.dispose();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: { t: { value: rt.texture } },
    vertexShader: 'varying vec3 d; void main(){ d=position; vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position*100.0,1.0); gl_Position=p.xyww; }',
    fragmentShader: `varying vec3 d; uniform sampler2D t; const vec3 S=${SV()}; void main(){ vec3 n=normalize(d); vec2 u=vec2(atan(n.z,n.x)/6.28318531+0.5, acos(clamp(-n.y,-1.0,1.0))/3.14159265); vec3 c=textureLod(t,u,0.0).rgb; c+=${V(MAP.sunCol.map(v => v * 56))}*smoothstep(0.99972,0.99988,dot(n,S)); gl_FragColor=vec4(c,1.0); }`,
  }));
  dome.frustumCulled = false; dome.renderOrder = -10; dome.matrixAutoUpdate = false; scene.add(dome);
}

// ---- ground: one shader, dressed by the map (snow, sand, forest floor, ash) ----
const GROUND = far => { const g = MAP.ground, sun = SV(), snow = g.snow; return {
  key: far ? 'far' : 'ground', fpars: `float vSpark;
  uniform sampler2D tSnow,tIce,tAux; float gRough, gSnow, gAo, gWet; vec3 gN, gGlow;
  vec3 un(vec4 t){ return t.xyz*2.0-1.0; }
  float hs(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }`,
  color: `
  { vec2 tu=vW.xz/${WORLD}.0+0.5; float dist=length(vW-cameraPosition); gGlow=vec3(0.0);
    ${far ? 'vec3 Nw=normalize((vec4(vNormal,0.0)*viewMatrix).xyz); vec4 mk=vec4(0.0,1.0,1.0,1.0); gAo=1.0; float lat=99.0, mud=0.0;' : `vec4 nm=texture2D(tNorm,tu); vec3 Nw=vec3(nm.x,sqrt(max(0.0,1.0-dot(nm.xy,nm.xy))),nm.y); vec4 mk=texture2D(tMask,tu); gAo=nm.w; float lat=(mk.a*2.0-1.0)*16.0, mud=texture2D(tAux,tu).r;`}
    vec4 s1=texture2D(tSnow,vW.xz*0.045), s2=texture2D(tSnow,vW.zx*0.31), i1=texture2D(tIce,vW.xz*0.16), i2=texture2D(tIce,vW.xz*0.55+0.3);
    float big=texture2D(tSnow,vW.xz*0.0061).a, road=mk.r;
    road=smoothstep(0.32,0.62,road+(s1.a-0.5)*0.55+(s2.a-0.5)*0.35);
    float wob=(texture2D(tSnow,vW.xz*0.012).a-0.5)*2.2, r=0.0; float L=lat+wob;
    r+=exp(-pow((L+3.3)/0.42,2.0))+exp(-pow((L+1.55)/0.46,2.0))+exp(-pow((L-1.35)/0.46,2.0))+exp(-pow((L-3.15)/0.42,2.0)); r=clamp(r,0.0,1.0)*road;
    float grit=smoothstep(0.42,0.72,r*0.55+i1.a*0.55+(big-0.5)*1.3)*road;
    vec3 cover=mix(${V(g.cover[0])},${V(g.cover[1])},${snow ? 's1.a' : 'clamp(s1.a*0.8+(big-0.5)*0.9+(s2.a-0.5)*0.5,0.0,1.0)'});
    ${MAP.id === 'forest' ? 'cover=mix(cover,vec3(0.26,0.125,0.035),smoothstep(0.55,0.80,i1.a*0.5+s2.a*0.3+big*0.45)*0.75); cover*=0.72+0.5*i2.a;' : ''}
    ${g.moss ? 'float ms=smoothstep(0.50,0.66,big*0.7+s1.a*0.42+(s2.a-0.5)*0.2)*smoothstep(0.80,0.93,Nw.y)*smoothstep(1.6,4.5,vW.y); cover=mix(cover,mix(vec3(0.085,0.105,0.022),vec3(0.20,0.215,0.055),s2.a),ms*0.92);' : ''}
    vec3 pack=mix(${V(g.pack[0])},${V(g.pack[1])},i1.a); pack=mix(pack,${V(g.rut)},r*0.6);
    vec3 dirt=mix(${V(g.dirt[0])},${V(g.dirt[1])},i2.a*0.8+i1.a*0.2);
    vec3 col=mix(cover,mix(pack,dirt,grit*${f(g.grit)}),road);
    float rk=smoothstep(${far ? '0.80,0.62' : '0.79,0.66'},Nw.y+(s1.a-0.5)*0.22+(big-0.5)*0.2)*(1.0-road)*smoothstep(1.2,3.0,vW.y);
    vec3 rockc=mix(${V(g.rock[0])},${V(g.rock[1])},i1.a*0.6+big*0.5);
    ${g.strata ? `{ float y=vW.y+(big-0.5)*7.0+(s1.a-0.5)*1.6; float b1=0.5+0.5*sin(y*0.62), b2=0.5+0.5*sin(y*2.3+1.0), b3=smoothstep(0.72,0.95,0.5+0.5*sin(y*0.31+2.0)); rockc=mix(rockc*0.62,rockc*1.28,b1*0.6+b2*0.4); rockc=mix(rockc,vec3(0.62,0.43,0.30),b3*0.5); rockc*=0.72+0.5*texture2D(tIce,vec2((vW.x+vW.z)*0.05,vW.y*0.012)).a; }` : ''}
    col=mix(col,rockc,rk); gSnow=(1.0-rk)*(1.0-road*0.75)*${f(snow)}; gWet=0.0;
    gRough=mix(mix(${f(g.rough[0])},${f(g.rough[1])},s2.a),mix(${f(g.rough[2])},${f(g.rough[3])},i1.a)+grit*${snow ? '0.42' : '0.06'},road); gRough=mix(gRough,0.85,rk);
    ${g.wet && !far ? `{ float w=smoothstep(0.30,0.62,mud+(s2.a-0.5)*0.35+(i1.a-0.5)*0.3)*road, pud=smoothstep(0.62,0.82,mud*0.72+r*0.30+(1.0-i1.a)*0.18+(s1.a-0.5)*0.25)*road; col=mix(col,dirt*0.55,w*0.85); gRough=mix(gRough,0.34,w*0.8); col=mix(col,dirt*0.16+vec3(0.006),pud); gRough=mix(gRough,0.045,pud); gWet=pud; }` : ''}
    ${MAP.water !== 'ice' ? 'float sh=smoothstep(0.75,0.05,vW.y+(s1.a-0.5)*0.35); col*=1.0-0.52*sh; gRough=mix(gRough,0.30,sh*0.7);' : ''}
    ${far && MAP.id === 'coast' ? `{ vec2 q=vW.xz-vec2(-1350.0,-1050.0); float dd=length(q), an=atan(q.y,q.x); float n=texture2D(tIce,vec2(an*1.1+dd*0.00035,dd*0.00055)).a, n2=texture2D(tSnow,vW.xz*0.004).a; float lv=smoothstep(0.80,0.93,n+(n2-0.5)*0.12)*smoothstep(980.0,240.0,dd); lv=max(lv,smoothstep(190.0,60.0,dd)); gGlow=mix(vec3(1.6,0.16,0.015),vec3(6.5,1.7,0.22),lv)*lv*(0.8+0.2*sin(uTime*0.7+dd*0.02)); }` : ''}
    diffuseColor.rgb=col;
    float fd=1.0/(1.0+dist*0.018), f2=1.0/(1.0+dist*0.07);
    vec2 dn=un(s1).xy*0.34*fd*(1.0-road*0.45)+un(s2).xy*${snow ? '0.22' : '0.40'}*f2*(1.0-road*0.3)+(un(i1).xy*${snow ? '0.30' : '0.42'}*fd+un(i2).xy*${snow ? '0.26' : '0.50'}*f2)*${snow ? 'road' : '(0.35+0.65*road)'}+(un(i1).xy*0.75*fd+un(i2).xy*0.7*f2)*rk;
    ${snow ? '' : 'if(dist<34.0) dn+=un(texture2D(tIce,vW.zx*1.9)).xy*0.42*(1.0-dist/34.0);'}
    ${far ? 'dn+=un(texture2D(tIce,vW.xz*0.006)).xy*0.7*rk+un(texture2D(tSnow,vW.xz*0.004)).xy*0.35;' : ''}
    dn*=1.0-gWet*0.95; gN=normalize(vec3(Nw.x*(1.0-gWet*0.6)+dn.x,Nw.y,Nw.z*(1.0-gWet*0.6)+dn.y));
    ${snow ? `vec2 gp=floor(vW.xz*46.0); float gl=hs(gp); vec3 hv=normalize(normalize(cameraPosition-vW)+${sun});
    float spark=step(0.986,gl)*pow(max(dot(normalize(gN+vec3(hs(gp+3.1)-0.5,0.0,hs(gp+7.7)-0.5)*0.9),hv),0.0),90.0);
    vSpark=spark*gSnow*exp(-dist*0.05)*5.0;` : 'vSpark=0.0;'} gRough=max(gRough,0.045); }`,
  rough: 'roughnessFactor=gRough;',
  norm: 'normal=normalize((viewMatrix*vec4(gN,0.0)).xyz);',
  after: `
  { vec3 Vv=normalize(cameraPosition-vW), Lw=${sun}; float nl=dot(gN,Lw);
    float amb=gAo; reflectedLight.indirectDiffuse*=amb;
    outgoingLight=reflectedLight.directDiffuse+reflectedLight.indirectDiffuse+reflectedLight.directSpecular+reflectedLight.indirectSpecular*mix(amb*${snow ? '1.0' : '0.55'},1.0,gWet)+totalEmissiveRadiance+gGlow;
    ${snow ? `// subsurface scattering: light that enters the snow and leaks past the terminator, plus forward glow through thin edges
    float wrap=max(0.0,(nl+0.42)/1.42)-max(0.0,nl); float thru=pow(max(dot(Vv,-normalize(Lw+gN*0.35)),0.0),3.0);
    vec3 ss=vec3(0.95,0.52,0.40)*wrap*1.35+vec3(0.55,0.72,1.0)*thru*0.55;
    outgoingLight+=diffuseColor.rgb*ss*gSnow*bk*${far ? '1.0' : '(0.35+0.65*amb)'}+vec3(1.0,0.8,0.6)*vSpark*bk;` : ''} }`,
}; };
export function makeTerrain(scene, ter) {
  const { H, G } = ter, C = 64, group = new THREE.Group(), o = GROUND(false);
  const mat = patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), o), S = C + 1;
  const mkIndex = st => { const a = []; const id = (i, j) => j * S + i; for (let j = 0; j < C; j += st) for (let i = 0; i < C; i += st) { a.push(id(i, j), id(i, j + st), id(i + st, j), id(i + st, j), id(i, j + st), id(i + st, j + st)); }
    const sk = S * S; for (let e = 0; e < 4; e++) for (let i = 0; i < C; i += st) { const top = k => e === 0 ? id(k, 0) : e === 1 ? id(k, C) : e === 2 ? id(0, k) : id(C, k), bot = k => sk + e * S + k; const p = [top(i), top(i + st), bot(i), bot(i + st)]; if (e === 0 || e === 3) a.push(p[0], p[1], p[2], p[1], p[3], p[2]); else a.push(p[0], p[2], p[1], p[1], p[2], p[3]); } return new THREE.BufferAttribute(new Uint16Array(a), 1); };
  const IDX = [1, 2, 4, 8].map(mkIndex), chunks = [];
  for (let cj = 0; cj < N / C; cj++) for (let ci = 0; ci < N / C; ci++) {
    const p = new Float32Array((S * S + 4 * S) * 3), nn = new Float32Array(p.length); let q = 0; const put = (i, j, d) => { const gi = ci * C + i, gj = cj * C + j; p[q] = gi * CELL - HALF; p[q + 1] = H[gj * G + gi] - d; p[q + 2] = gj * CELL - HALF; nn[q + 1] = 1; q += 3; };
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) put(i, j, 0);
    for (let k = 0; k < S; k++) put(k, 0, 5); for (let k = 0; k < S; k++) put(k, C, 5); for (let k = 0; k < S; k++) put(0, k, 5); for (let k = 0; k < S; k++) put(C, k, 5);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nn, 3)); g.setIndex(IDX[0]); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.matrixAutoUpdate = false; group.add(m); chunks.push({ g, lod: 0, x: (ci + .5) * C * CELL - HALF, z: (cj + .5) * C * CELL - HALF });
  }
  scene.add(group);
  // far mountains: square rings growing outwards from the edge of the detailed area
  const A = 320, B = 46, p = [], ix = [];
  for (let b = 0; b <= B; b++) { const s = 1 + Math.pow(b / B, 2.1) * 5.6; for (let a = 0; a < A; a++) { const u = a / A * 4, e = u | 0, t = (u - e) * 2 - 1; let x = [t, 1, -t, -1][e] * HALF, z = [-1, t, 1, -t][e] * HALF; const r = Math.hypot(x, z), rr = 1 + (1010 / r - 1) * Math.min(1, b / 14); x *= s * rr; z *= s * rr; const y = baseHeight(x, z); p.push(x, y - (b === 0 ? (MAP.id === 'canyon' ? 2.5 : 0.8) : 0), z); } }
  for (let b = 0; b < B; b++) for (let a = 0; a < A; a++) { const a2 = (a + 1) % A, i = b * A + a, j = b * A + a2; ix.push(i, j, i + A, j, j + A, i + A); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals(); if (g.attributes.normal.getY(5) < 0) { for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]]; g.setIndex(ix); g.computeVertexNormals(); }
  const fo = GROUND(true); const far = new THREE.Mesh(g, patch(new THREE.MeshStandardMaterial({ roughness: 1 }), fo)); far.frustumCulled = false; scene.add(far);
  return { group, far, update(c) { for (const k of chunks) { const d = Math.max(Math.abs(c.x - k.x), Math.abs(c.z - k.z)), l = d < 95 ? 0 : d < 210 ? 1 : d < 430 ? 2 : 3; if (l !== k.lod) { k.lod = l; k.g.setIndex(IDX[l]); } } } };
}

// ---- frozen lake with a planar reflection ---------------------------------
const WATER = () => ({
  key: 'water', fpars: `uniform sampler2D tSnow,tIce,tRefl; uniform mat4 uReflM; uniform float uReflOn; vec3 gN; float gFoam; vec3 un(vec4 t){ return t.xyz*2.0-1.0; }`,
  color: `
  { vec2 u=vW.xz/${WORLD}.0+0.5; float dist=length(vW-cameraPosition), dep=(u.x>0.0&&u.x<1.0&&u.y>0.0&&u.y<1.0)?max(0.0,-texture2D(tNorm,u).z):9.0, t=uTime;
    vec4 a=texture2D(tSnow,vW.xz*0.021+vec2(t*0.010,t*0.006)), b=texture2D(tSnow,vW.zx*0.074+vec2(-t*0.021,t*0.017)), c=texture2D(tSnow,vW.xz*0.27+vec2(t*0.05,-t*0.043)), s=texture2D(tIce,vW.xz*0.10+vec2(t*0.012,0.0));
    float rough=${MAP.sea ? '1.0' : '0.42'}, fd=1.0/(1.0+dist*0.012); vec2 n=(un(a).xy*0.55*mix(1.0,0.5,fd)+un(b).xy*0.42*fd+un(c).xy*0.30/(1.0+dist*0.06))*rough; gN=normalize(vec3(n.x,1.0,n.y));
    float wv=sin(dep*${MAP.sea ? '7.0' : '16.0'}+t*${MAP.sea ? '1.15' : '0.8'}+a.a*7.0+(s.a-0.5)*2.0); gFoam=smoothstep(${MAP.sea ? '0.72,0.98' : '0.90,1.0'},wv)*smoothstep(${MAP.sea ? '1.25,0.12' : '0.30,0.05'},dep)*smoothstep(0.35,0.62,s.a*0.6+c.a*0.5); gFoam=max(gFoam,smoothstep(0.10,0.0,dep)*smoothstep(0.3,0.6,c.a)*0.8); float ford=(u.x>0.0&&u.x<1.0&&u.y>0.0&&u.y<1.0)?smoothstep(4.0,-2.0,abs((texture2D(tMask,u).a*2.0-1.0)*16.0)-9.0):0.0; gFoam*=1.0-0.88*ford;
    vec3 w=mix(${V(MAP.waterCol?.[1] || [.1, .1, .1])},${V(MAP.waterCol?.[0] || [.02, .04, .05])},1.0-exp(-dep*1.5)); diffuseColor.rgb=mix(w,vec3(0.80,0.84,0.86),gFoam); }`,
  rough: 'roughnessFactor=mix(0.09,0.7,gFoam);', norm: 'normal=normalize((viewMatrix*vec4(gN,0.0)).xyz);',
  after: `
  { vec3 Vv=normalize(cameraPosition-vW); float F=0.02+0.98*pow(1.0-max(dot(Vv,gN),0.0),5.0); vec4 pr=uReflM*vec4(vW,1.0); vec2 ru=pr.xy/pr.w+gN.xz*vec2(0.09,0.13);
    vec3 rf=texture2D(tRefl,clamp(ru,0.002,0.998),0.6).rgb; float k=(1.0-gFoam)*uReflOn;
    vec3 base=reflectedLight.directDiffuse+reflectedLight.indirectDiffuse; outgoingLight=mix(base,rf,F*k)+reflectedLight.directSpecular+reflectedLight.indirectSpecular*(1.0-k); }`,
});
export function makeLake(scene) {
  const sea = MAP.sea, ice = MAP.water === 'ice', g = (sea ? new THREE.PlaneGeometry(9000, 9000) : new THREE.PlaneGeometry(LAKE.rx * 2.6, LAKE.rz * 2.7)).rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), !ice ? WATER() : {
    key: 'lake', fpars: `
    uniform sampler2D tSnow,tIce,tRefl; uniform mat4 uReflM; uniform float uReflOn; float gSn,gR,gScr; vec3 gN; vec3 un(vec4 t){ return t.xyz*2.0-1.0; }`,
    color: `
    { vec4 mk=texture2D(tMask,vW.xz/${WORLD}.0+0.5); float lat=(mk.a*2.0-1.0)*16.0, dist=length(vW-cameraPosition);
      vec4 a=texture2D(tSnow,vW.xz*0.0105), b=texture2D(tSnow,vW.xz*0.062), c=texture2D(tIce,vW.xz*0.028), d=texture2D(tIce,vW.zx*0.21), e=texture2D(tSnow,vW.xz*0.4);
      float lane=mk.r; gSn=smoothstep(0.50,0.66,a.a*0.75+b.a*0.32+e.a*0.08-0.05+lane*-0.30);
      float cr=smoothstep(0.80,0.93,c.a)+0.7*smoothstep(0.80,0.92,texture2D(tIce,vW.zx*0.071+0.37).a);
      gScr=lane*smoothstep(0.52,0.86,d.a*0.6+e.a*0.5)*0.8;
      vec3 ice=mix(vec3(0.018,0.075,0.115),vec3(0.05,0.17,0.225),b.a); ice=mix(ice,vec3(0.42,0.58,0.68),clamp(cr,0.0,1.0)*0.55); ice=mix(ice,vec3(0.42,0.55,0.66),gScr*0.5);
      diffuseColor.rgb=mix(ice,mix(vec3(0.80,0.86,0.95),vec3(0.93,0.95,0.98),b.a),gSn); gR=mix(0.10+gScr*0.32,0.8,gSn);
      float fd=1.0/(1.0+dist*0.03); vec2 n=un(d).xy*0.10*fd+un(c).xy*0.05+(un(b).xy*0.5+un(e).xy*0.5*fd)*gSn+un(e).xy*gScr*0.25*fd; gN=normalize(vec3(n.x,1.0,n.y)); }`,
    rough: 'roughnessFactor=gR;', norm: 'normal=normalize((viewMatrix*vec4(gN,0.0)).xyz);',
    after: `
    { vec3 V=normalize(cameraPosition-vW); float F=0.03+0.97*pow(1.0-max(dot(V,gN),0.0),5.0); vec4 pr=uReflM*vec4(vW,1.0); vec2 ru=pr.xy/pr.w+gN.xz*0.10;
      vec3 rf=texture2D(tRefl,clamp(ru,0.002,0.998),1.0+gScr*3.0).rgb; float k=(1.0-gSn)*uReflOn; F=min(F*1.5+0.10,1.0)*(1.0-gScr*0.45);
      outgoingLight=mix(reflectedLight.directDiffuse+reflectedLight.indirectDiffuse+reflectedLight.directSpecular+reflectedLight.indirectSpecular*(1.0-k),rf,F*k); }`,
  }));
  const C = sea ? { x: 0, z: 0 } : LAKE; m.position.set(C.x, 0, C.z); m.updateMatrixWorld(); m.receiveShadow = true; scene.add(m);
  const rt = new THREE.WebGLRenderTarget(512, 288, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }); U.tRefl.value = rt.texture; trash.push(rt);
  const box = sea ? new THREE.Box3(new THREE.Vector3(290, -1, -3000), new THREE.Vector3(4000, 1, 3000)) : new THREE.Box3().setFromObject(m), fr = new THREE.Frustum(), pm = new THREE.Matrix4(), cam = new THREE.PerspectiveCamera(), v = new THREE.Vector3(), up = new THREE.Vector3(), pl = new THREE.Plane(), cp = new THREE.Vector4(), qv = new THREE.Vector4();
  return {
    mesh: m, rt, render(renderer, scene, camera, hide) {
      fr.setFromProjectionMatrix(pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const dx = sea ? Math.max(0, 300 - camera.position.x) * .7 : Math.max(0, Math.abs(camera.position.x - LAKE.x) - LAKE.rx), dz = sea ? 0 : Math.max(0, Math.abs(camera.position.z - LAKE.z) - LAKE.rz), on = fr.intersectsBox(box) && Math.hypot(dx, dz) < 260 && camera.position.y > 0.05;
      m.visible = sea || Math.hypot(dx, dz) < 900; U.uReflOn.value = on ? 1 : 0; if (!on) return;
      cam.position.set(camera.position.x, -camera.position.y, camera.position.z); camera.getWorldDirection(v); v.y *= -1; up.set(0, 1, 0).applyQuaternion(camera.quaternion); up.y *= -1; cam.up.copy(up); // mirrored view
      cam.lookAt(v.add(cam.position)); cam.updateMatrixWorld(); cam.projectionMatrix.copy(camera.projectionMatrix);
      U.uReflM.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse.copy(cam.matrixWorld).invert());
      pl.set(new THREE.Vector3(0, 1, 0), -0.03).applyMatrix4(cam.matrixWorldInverse); cp.set(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant);
      const P = cam.projectionMatrix, e = P.elements; qv.set((Math.sign(cp.x) + e[8]) / e[0], (Math.sign(cp.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); cp.multiplyScalar(2 / cp.dot(qv)); e[2] = cp.x; e[6] = cp.y; e[10] = cp.z + 1; e[14] = cp.w; cam.projectionMatrixInverse.copy(P).invert();
      const vis = hide.map(o => o.visible); hide.forEach(o => o.visible = false); m.visible = false; const au = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam); renderer.setRenderTarget(null); renderer.shadowMap.autoUpdate = au; m.visible = true; hide.forEach((o, i) => o.visible = vis[i]);
    },
  };
}

// ---- forest: full 3D pines close up, sprites baked from them further away -
// cactus and basalt: solid shapes in unit height, vertex-coloured
function solids(kind) {
  const fin = (parts) => { const g = merge(parts), n = g.attributes.position.count; g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2).fill(.5), 2)); return g; };
  if (kind === 'cactus') {
    const limb = (pts, rad) => { const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(a => new THREE.Vector3(...a))), 12, rad, 14).toNonIndexed(), q = g.attributes.position, U2 = g.attributes.uv, col = new Float32Array(q.count * 3); for (let i = 0; i < q.count; i++) { const k = .62 + .38 * Math.abs(Math.sin(U2.getY(i) * Math.PI * 7)); col[i * 3] = .105 * k; col[i * 3 + 1] = .175 * k; col[i * 3 + 2] = .075 * k; } g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.deleteAttribute('uv'); return g; }, tip = (x, y, z, r2) => { const g = tint(new THREE.SphereGeometry(r2, 12, 8).translate(x, y, z).toNonIndexed(), .12, .19, .085); g.deleteAttribute('uv'); return g; };
    return [
      fin([limb([[0, -.04, 0], [0, .5, 0], [.005, .95, 0]], .062), tip(.005, .95, 0, .062), limb([[0, .38, 0], [.13, .40, .02], [.185, .50, .03], [.19, .74, .03]], .042), tip(.19, .74, .03, .042), limb([[0, .50, 0], [-.12, .52, -.02], [-.165, .60, -.03], [-.17, .82, -.03]], .040), tip(-.17, .82, -.03, .040)]),
      fin([limb([[0, -.04, 0], [0, .5, 0], [-.004, .94, 0]], .058), tip(-.004, .94, 0, .058), limb([[0, .30, 0], [-.12, .33, .03], [-.17, .42, .04], [-.175, .62, .04]], .042), tip(-.175, .62, .04, .042), limb([[0, .56, 0], [.10, .58, -.04], [.14, .66, -.05], [.145, .80, -.05]], .037), tip(.145, .80, -.05, .037), limb([[0, .44, 0], [.02, .46, .10], [.03, .54, .14], [.03, .68, .14]], .036), tip(.03, .68, .14, .036)]),
      fin([limb([[0, -.05, 0], [.004, .5, 0], [0, .96, .004]], .072), tip(0, .96, .004, .072)]),
    ];
  }
  return [0, 1, 2].map(v => { const r = rng(300 + v * 17), P = []; for (let i = 0; i < 13 + v * 3; i++) { const a = i * 2.4, d = .028 * Math.sqrt(i) * 1.9, h = Math.max(.12, (1 - d * 4.2) * (.72 + r() * .3)), c = .62 + r() * .5, g = new THREE.CylinderGeometry(.043, .047, h + .1, 6, 1).rotateY(r()).rotateZ((r() - .5) * .10).translate(Math.cos(a) * d, h / 2 - .08, Math.sin(a) * d).toNonIndexed(), q = g.attributes.position, nn = g.attributes.normal, col = new Float32Array(q.count * 3); for (let k = 0; k < q.count; k++) { const top = nn.getY(k) > .7; col[k * 3] = (top ? .085 : .050) * c; col[k * 3 + 1] = (top ? .095 : .048) * c; col[k * 3 + 2] = (top ? .045 : .052) * c; } g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.deleteAttribute('uv'); P.push(g); } return fin(P); });
}
export function makeForest(renderer, scene, trees, tufts) {
  const snowy = MAP.trees === 'snowpine', pine = snowy || MAP.trees === 'greenpine';
  const bc = canvas(512, 256, (c, w, h) => { // one branch, stem along x, carrying snow on the winter map
    const r = rng(11); c.lineCap = 'round';
    c.strokeStyle = '#3b2a1e'; c.lineWidth = 7; c.beginPath(); c.moveTo(0, h / 2); c.quadraticCurveTo(w * .5, h * .47, w * .96, h / 2); c.stroke();
    for (let pass = 0; pass < 3; pass++) for (let i = 0; i < 1500; i++) {
      const t = Math.pow(r(), .85), side = r() < .5 ? -1 : 1, sub = Math.sin(t * 34 + side) * .5 + .5, reach = (1 - t * .82) * h * .47 * (.55 + .45 * sub), a = side * (.55 + r() * .55), x = t * w * .93, u = r() * reach, L = 20 + r() * 20;
      const px = x + Math.cos(a) * u * .75, py = h / 2 + Math.sin(a) * u * 1.05; const g = pass === 0 ? 20 + r() * 16 : 34 + r() * 30;
      c.strokeStyle = !snowy ? `rgb(${g * (pass === 2 ? 1.55 : .95) | 0},${g * (pass === 2 ? 2.35 : 1.65) | 0},${g * (pass === 2 ? .75 : .62) | 0})` : pass < 2 ? `rgb(${g * .55 | 0},${g * 1.05 | 0},${g * .72 | 0})` : `rgba(${205 + r() * 40 | 0},${220 + r() * 30 | 0},244,${.35 + r() * .6})`;
      if (pass === 2 && r() < .32) continue; c.lineWidth = pass === 2 && snowy ? 3 + r() * 5 : 2 + r() * 1.6; const b = a + (r() - .5) * 1.1; c.beginPath(); c.moveTo(px, py); c.lineTo(px + Math.cos(b) * L * (pass === 2 ? .55 : 1), py + Math.sin(b) * L * (pass === 2 ? .55 : 1)); c.stroke();
    }
  });
  // keep colour under the transparent texels, so branch edges don't go dark
  const bd = bc.getContext('2d').getImageData(0, 0, 512, 256).data, bo = new Uint8Array(bd.length); for (let i = 0; i < bd.length; i += 4) { const a = bd[i + 3] / 255; const e = snowy ? [92, 108, 112] : [44, 70, 27]; bo[i] = lerp(e[0], bd[i], a); bo[i + 1] = lerp(e[1], bd[i + 1], a); bo[i + 2] = lerp(e[2], bd[i + 2], a); bo[i + 3] = bd[i + 3]; }
  if (!pine) bo.fill(255);
  const bough = new THREE.DataTexture(bo, 512, 256, THREE.RGBAFormat); bough.colorSpace = THREE.SRGBColorSpace; bough.magFilter = THREE.LinearFilter; bough.minFilter = THREE.LinearMipmapLinearFilter; bough.generateMipmaps = true; bough.anisotropy = 8; bough.needsUpdate = true;
  const variants = !pine ? solids(MAP.trees) : [0, 1, 2].map(v => {
    const hue = !snowy && v === 2 ? [2.7, 1.25, .5] : !snowy && v === 1 ? [1.15, 1.1, .8] : [1, 1, 1];     // golden larches among the green
    const r = rng(77 + v * 13), P = [], Nn = [], Q = [], C = [], I = []; const W = 25 + v * 2;
    for (let k = 0; k < W; k++) {
      const t = k / (W - 1), y = (snowy ? .07 : .15) + t * .90 + r() * .012, L = (.215 + v * .012) * Math.pow(1 - t, .92) + .030, n = Math.round(lerp(9, 6, t)), droop = lerp(-.50, .30, t) + (r() - .5) * .15;
      for (let b = 0; b < n; b++) {
        const a = (b + r() * .7) / n * 6.283 + k * 1.3, l = L * (.8 + r() * .35), ca = Math.cos(a), sa = Math.sin(a), wd = l * .74 + .012, roll = (r() - .5) * .9;
        const base = P.length / 3; for (let s = 0; s <= 3; s++) { const u = s / 3, x = u * l, yy = y + droop * x + (-.55 * u * u + .1 * u) * l * .55; for (let e = -1; e <= 1; e += 2) { const ww = wd * .5 * e, px = ca * x - sa * ww * Math.cos(roll), pz = sa * x + ca * ww * Math.cos(roll), py = yy + ww * Math.sin(roll) - Math.abs(ww) * .25; P.push(px, py, pz); const nx = ca * u * .9 - sa * e * .25, nz = sa * u * .9 + ca * e * .25, ny = .75, q = 1 / Math.hypot(nx, ny, nz); Nn.push(nx * q, ny * q, nz * q); Q.push(u, e * .5 + .5); const ao = lerp(.32, 1, Math.pow(u, .7)) * lerp(.72, 1, t); C.push(ao * hue[0], ao * hue[1], ao * hue[2]); } }
        for (let s = 0; s < 3; s++) { const i = base + s * 2; I.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); }
      }
    }
    for (let k = 0; k <= 6; k++) { const a = k / 6 * 6.283, b = P.length / 3; void b; for (const [y, rad] of [[-.03, .017], [.96, .003]]) { P.push(Math.cos(a) * rad, y, Math.sin(a) * rad); Nn.push(Math.cos(a), 0, Math.sin(a)); Q.push(.02, .5); C.push(.7, .7, .7); } } const b = P.length / 3 - 14; for (let k = 0; k < 6; k++) { const i = b + k * 2; I.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(Q, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I); return g;
  });
  // sprites
  const S = 512, rt = new THREE.WebGLRenderTarget(S * 3, S * 2, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, samples: 4 }), s2 = new THREE.Scene(), cam = new THREE.OrthographicCamera(-.75, .75, 1, 0, -2, 2);
  variants.forEach((g, i) => { const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: bough, alphaTest: .4, side: THREE.DoubleSide, vertexColors: true })); m.position.x = (i - 1) * .5; s2.add(m); });
  const cc = renderer.getClearColor(new THREE.Color()).clone(), ca = renderer.getClearAlpha(); renderer.setClearColor(snowy ? 0x2a3a34 : pine ? 0x27331a : MAP.trees === 'cactus' ? 0x5a6e48 : 0x37373a, 0); renderer.setRenderTarget(rt); renderer.clear(); renderer.render(s2, cam); renderer.setRenderTarget(null); renderer.setClearColor(cc, ca); trash.push(rt); s2.traverse(o => o.material?.dispose());
  const near = patch(new THREE.MeshStandardMaterial({ map: bough, alphaTest: .38, side: THREE.DoubleSide, vertexColors: true, roughness: .85, envMapIntensity: .9 }), { key: 'near', noFlip: true, sway: 1,
    begin: `#include <begin_vertex>\n#ifdef USE_INSTANCING\n{ float ph=instanceMatrix[3].x*0.3+instanceMatrix[3].z*0.2; transformed.x+=sin(uTime*1.3+ph)*${pine ? '0.006' : '0.0'}*position.y*position.y; transformed.z+=cos(uTime*1.7+ph)*${pine ? '0.004' : '0.0'}*position.y; }\n#endif`,
    after: `{ vec3 Lw=${SV()}; float b=pow(max(dot(normalize(vW-cameraPosition),Lw),0.0),3.0); outgoingLight+=diffuseColor.rgb*${V(MAP.sunCol)}*b*${pine ? '1.6' : '0.0'}*bk; }` });
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: bough, alphaTest: .38, side: THREE.DoubleSide });
  const CAP = 420, nm = variants.map(g => { const m = new THREE.InstancedMesh(g, near, CAP); m.castShadow = m.receiveShadow = true; m.customDepthMaterial = depth; m.frustumCulled = false; m.count = 0; scene.add(m); return m; });
  const q = new THREE.PlaneGeometry(.5, 1); q.translate(0, .5, 0); const iv = new Float32Array(trees.length); q.setAttribute('iv', new THREE.InstancedBufferAttribute(iv, 1));
  const farMat = patch(new THREE.MeshStandardMaterial({ map: rt.texture, alphaTest: .3, roughness: .9, envMapIntensity: .9 }), { key: 'spr', noFlip: true, vpars: 'attribute float iv;',
    normal: 'vec3 wp0=instanceMatrix[3].xyz; vec3 tc=cameraPosition-wp0; tc.y=0.0; tc=normalize(tc); vec3 rt=vec3(tc.z,0.0,-tc.x); vec3 objectNormal=normalize(tc*0.45+rt*position.x*2.6+vec3(0.0,0.55,0.0));',
    begin: 'vec3 transformed=rt*position.x+vec3(0.0,position.y,0.0); vMapUv=vec2((uv.x+floor(iv+0.5))/3.0,uv.y);',
    after: `{ vec3 Lw=${SV()}; float b=pow(max(dot(normalize(vW-cameraPosition),Lw),0.0),3.0); outgoingLight+=diffuseColor.rgb*${V(MAP.sunCol)}*b*${pine ? '1.1' : '0.0'}*bk; }` });
  const fm = new THREE.InstancedMesh(q, farMat, trees.length); fm.frustumCulled = false; scene.add(fm);
  // grass and dry brush beside the road
  let tm = null; const TC = 2200; if (tufts.length) {
    const cv = canvas(256, 256, (c, w, h) => { const q = rng(55); for (let i = 0; i < 95; i++) { const x = 40 + q() * 176, b = (x - 128) * .55 + (q() - .5) * 60, H2 = 90 + q() * 150, k = .55 + q() * .75; c.fillStyle = `rgb(${150 * k | 0},${150 * k | 0},${150 * k | 0})`; c.beginPath(); c.moveTo(x - 4, h); c.quadraticCurveTo(x + b * .3, h - H2 * .6, x + b, h - H2); c.quadraticCurveTo(x + b * .3 + 5, h - H2 * .55, x + 4, h); c.fill(); } }), d0 = cv.getContext('2d').getImageData(0, 0, 256, 256).data, d = new Uint8Array(d0.length); for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const a = (y * 256 + x) * 4, b = ((255 - y) * 256 + x) * 4, al = d0[a + 3] / 255; for (let e = 0; e < 3; e++) d[b + e] = lerp(120, d0[a + e], al); d[b + 3] = d0[a + 3]; }
    const tx = new THREE.DataTexture(d, 256, 256, THREE.RGBAFormat); tx.colorSpace = THREE.SRGBColorSpace; tx.magFilter = THREE.LinearFilter; tx.minFilter = THREE.LinearMipmapLinearFilter; tx.generateMipmaps = true; tx.anisotropy = 4; tx.needsUpdate = true;
    const g = merge([0, 1, 2].map(k => { const q = new THREE.PlaneGeometry(1.5, 1).translate(0, .5, 0).rotateY(k * 1.047); const n = q.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0); return q; }));
    tm = new THREE.InstancedMesh(g, patch(new THREE.MeshStandardMaterial({ map: tx, alphaTest: .35, side: THREE.DoubleSide, roughness: .95 }), { key: 'tuft', noFlip: true, begin: '#include <begin_vertex>\n#ifdef USE_INSTANCING\n{ float ph=instanceMatrix[3].x*0.4+instanceMatrix[3].z*0.3; transformed.x+=(sin(uTime*2.1+ph)+0.5*sin(uTime*5.3+ph*2.0))*0.07*position.y; }\n#endif', color: 'diffuseColor.rgb*=1.45;',
      after: `{ float b=pow(max(dot(normalize(vW-cameraPosition),${SV()}),0.0),3.0); outgoingLight+=diffuseColor.rgb*SUN_C*b*1.3*bk; }` }), TC); tm.frustumCulled = false; tm.receiveShadow = true; tm.count = 0; const c1 = new THREE.Color(MAP.tufts[0]), c2 = new THREE.Color(MAP.tufts[1]), cc2 = new THREE.Color(); tm.setColorAt(0, c1); scene.add(tm);
    const Yq = new THREE.Vector3(0, 1, 0); for (const t of tufts) { t.m = new THREE.Matrix4().compose(new THREE.Vector3(t.x, t.y, t.z), new THREE.Quaternion().setFromAxisAngle(Yq, t.r), new THREE.Vector3(t.h * 1.1, t.h, t.h * 1.1)); t.c = cc2.lerpColors(c1, c2, t.t).toArray(); }
  }
  const M = new THREE.Matrix4(), E = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), pv = new THREE.Vector3(), sv = new THREE.Vector3(); let lx = 1e9, lz = 1e9, ld = 0;
  const mats = trees.map(t => new THREE.Matrix4().compose(new THREE.Vector3(t.x, t.y, t.z), new THREE.Quaternion().setFromAxisAngle(Y, t.r), new THREE.Vector3(t.h, t.h, t.h)));
  return {
    near: tm ? [...nm, tm] : nm, far: fm, update(c, dir) { // refresh which trees are 3D
      const a = Math.atan2(dir.x, dir.z); if ((c.x - lx) ** 2 + (c.z - lz) ** 2 < 36 && Math.abs(Math.sin((a - ld) / 2)) < 0.12) return; lx = c.x; lz = c.z; ld = a;
      const n = [0, 0, 0]; let k = 0; const fa = fm.instanceMatrix.array;
      for (let i = 0; i < trees.length; i++) {
        const t = trees[i], dx = t.x - c.x, dz = t.z - c.z, d = dx * dx + dz * dz, front = dx * dir.x + dz * dir.z;
        if (d < 80 * 80 && (front > -46 || d < 900) && n[t.v] < CAP) { nm[t.v].setMatrixAt(n[t.v]++, mats[i]); continue; }
        if (front < -60) continue; const o = k * 16; fa.fill(0, o, o + 16); fa[o] = fa[o + 5] = fa[o + 10] = t.h; fa[o + 12] = t.x; fa[o + 13] = t.y; fa[o + 14] = t.z; fa[o + 15] = 1; iv[k++] = t.v;
      }
      nm.forEach((m, i) => { m.count = n[i]; m.instanceMatrix.needsUpdate = true; });
      if (tm) { let j = 0; for (const t of tufts) { const dx = t.x - c.x, dz = t.z - c.z, d = dx * dx + dz * dz; if (d > 78 * 78 || (dx * dir.x + dz * dir.z < -8 && d > 100) || j >= TC) continue; tm.setMatrixAt(j, t.m); tm.instanceColor.setXYZ(j, t.c[0], t.c[1], t.c[2]); j++; } tm.count = j; tm.instanceMatrix.needsUpdate = tm.instanceColor.needsUpdate = true; } fm.count = k; fm.instanceMatrix.needsUpdate = true; q.attributes.iv.needsUpdate = true; void M; void E; void pv; void sv;
    },
  };
}

// ---- rocks, poles, banners, gantry, cabins, crowd --------------------------
export function makeProps(scene, T, ter, sc, land) {
  const g0 = new THREE.IcosahedronGeometry(1, 4), pos = g0.attributes.position; for (let i = 0; i < pos.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(pos, i), k = .78 + .34 * noise(v.x * 1.5 + 4, v.y * 1.5 + v.z * 1.1) + .22 * Math.abs(noise(v.z * 3 + 1, v.x * 3 - v.y * 2)); v.multiplyScalar(k); v.y *= .78; pos.setXYZ(i, v.x, v.y, v.z); } g0.computeVertexNormals();
  const rockMat = patch(new THREE.MeshStandardMaterial({ roughness: .9 }), { key: 'rock', fpars: 'uniform sampler2D tSnow,tIce; float gS;', color: `{ vec3 n=normalize((vec4(vNormal,0.0)*viewMatrix).xyz); vec4 a=texture2D(tIce,vW.xz*0.35+vW.y*0.2), b=texture2D(tSnow,vW.xz*0.5); gS=smoothstep(0.45,0.72,n.y+(b.a-0.5)*0.5); vec3 rc=mix(${V(MAP.ground.rock[0])},${V(MAP.ground.rock[1])}*1.1,a.a); ${MAP.ground.strata ? 'rc*=0.75+0.5*sin(vW.y*5.0+b.a*3.0);' : ''} diffuseColor.rgb=mix(rc,${MAP.ground.snow ? 'vec3(0.86,0.90,0.97)' : MAP.ground.moss || MAP.id === 'forest' ? 'vec3(0.105,0.125,0.035)' : V(MAP.ground.cover[0])},gS*${MAP.ground.snow ? '1.0' : '0.65'}); }`, norm: 'normal=normalize(normal+(texture2D(tIce,vW.xz*0.35+vW.y*0.2).xyz*2.0-1.0).xyx*vec3(0.5,0.3,0.0)*(1.0-gS));' });
  const rocks = new THREE.InstancedMesh(g0, rockMat, sc.rocks.length), M = new THREE.Matrix4(), Y = new THREE.Vector3(0, 1, 0);
  sc.rocks.forEach((k, i) => rocks.setMatrixAt(i, M.compose(new THREE.Vector3(k.x, k.y, k.z), new THREE.Quaternion().setFromAxisAngle(Y, k.r), new THREE.Vector3(k.s, k.s * (.7 + k.t * .5), k.s * (.8 + k.t * .4))))); rocks.castShadow = rocks.receiveShadow = true; rocks.frustumCulled = false; scene.add(rocks);

  const white = !!MAP.ground.snow, CAPC = white ? [.88, .92, .98] : [.13, .14, .16];
  const vc = (o = {}) => patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .8, ...o }), { key: 'vc' });
  const cyl = (r1, r2, h, y, c, n = 7) => tint(new THREE.CylinderGeometry(r1, r2, h, n).translate(0, y, 0).toNonIndexed(), ...c), box = (w, h, d, x, y, z, c, rx = 0, rz = 0, ry = 0) => { const g = new THREE.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); if (ry) g.rotateY(ry); return tint(g.translate(x, y, z).toNonIndexed(), ...c); };
  // course markers
  const poleG = merge([cyl(.035, .045, 1.5, .55, [.95, .16, .03]), cyl(.052, .052, .22, 1.12, [.95, .95, .95]), cyl(.052, .052, .1, 1.33, [.02, .02, .03])]), pl = [];
  for (let i = 0; i < T.M; i += 18) for (const s of [-1, 1]) { const st = T.lake[i] > .5 && i % 36 ? 0 : 1; if (!st || i < 44 || i > T.M - 92) continue; const o = s * (T.w[i] + 1.9); pl.push([T.x[i] - T.tz[i] * o, T.z[i] + T.tx[i] * o, i]); }
  const poles = new THREE.InstancedMesh(poleG, vc(), pl.length); pl.forEach(([x, z, i], k) => poles.setMatrixAt(k, M.compose(new THREE.Vector3(x, Math.max(0, land(x, z)), z), new THREE.Quaternion().setFromEuler(new THREE.Euler(noise(i, 1) * .16, 0, noise(i, 7) * .16)), new THREE.Vector3(1, 1, 1)))); poles.castShadow = true; poles.frustumCulled = false; scene.add(poles);

  // banner fences
  const BR = [['#e8321a', '#fff', 'FROSTLINE'], ['#f4f6f8', '#101418', 'NORDVIK TYRES'], ['#101418', '#ffd21f', 'KOLD ENERGY'], ['#0b7a8c', '#fff', 'HALDE GEAR'], ['#ffd21f', '#101418', 'TORQ OIL'], ['#e8321a', '#fff', '>>>>>>'], ['#e8321a', '#fff', '<<<<<<']];
  const bt = canvasTex(1024, 1024, (c, w) => { const h = 1024 / 8; BR.forEach(([bg, fg, t], i) => { c.fillStyle = bg; c.fillRect(0, i * h, w, h); c.save(); c.beginPath(); c.rect(0, i * h, w, h); c.clip(); if (i < 5) { c.globalAlpha = .14; c.fillStyle = fg; for (let k = -1; k < 9; k++) { c.beginPath(); c.moveTo(k * 140, i * h + h); c.lineTo(k * 140 + 60, i * h); c.lineTo(k * 140 + 110, i * h); c.lineTo(k * 140 + 50, i * h + h); c.fill(); } c.globalAlpha = 1; c.fillStyle = fg; c.font = 'italic 900 86px "Arial Narrow", Impact, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t, w / 2, i * h + h / 2 + 4); } else { const d = i === 5 ? 1 : -1; c.fillStyle = fg; for (let k = 0; k < 6; k++) { const x = 85 + k * 171, y = i * h + h / 2; c.beginPath(); c.moveTo(x - 38 * d, y - 54); c.lineTo(x + 8 * d, y - 54); c.lineTo(x + 50 * d, y); c.lineTo(x + 8 * d, y + 54); c.lineTo(x - 38 * d, y + 54); c.lineTo(x + 4 * d, y); c.fill(); } } c.restore(); }); c.fillStyle = '#1b1d21'; c.fillRect(0, 7 * h, w, h); });
  const P = [], Q = [], I = [], posts = []; sc.fences.forEach((e, i) => {
    const run = Math.abs(T.k[e.s]) > .009 && e.s > 50 && e.s < T.M - 100, row = run ? (e.side < 0 ? 5 : 6) : Math.floor(e.n / 2) % 5, half = run ? 0 : (e.n % 2) * .5, w = run ? 1 : .5, b = P.length / 3, y1 = land(e.x, e.z) - .15, y2 = land(e.x2, e.z2) - .15, flip = e.side < 0; // text reads correctly from the road
    P.push(e.x, y1, e.z, e.x2, y2, e.z2, e.x, y1 + 1.25, e.z, e.x2, y2 + 1.25, e.z2); const u0 = flip ? half + w : half, u1 = flip ? half : half + w; void u0; void u1; const U0 = flip ? half : 1 - half - w, v0 = 1 - (row + .97) / 8, v1 = 1 - (row + .03) / 8, ua = flip ? U0 + 0 : U0 + w, ub = flip ? U0 + w : U0; Q.push(ua, v0, ub, v0, ua, v1, ub, v1); I.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); posts.push([e.x, y1, e.z]);
  });
  const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); bg.setAttribute('uv', new THREE.Float32BufferAttribute(Q, 2)); bg.setIndex(I); bg.computeVertexNormals();
  const banners = new THREE.Mesh(bg, patch(new THREE.MeshStandardMaterial({ map: bt, side: THREE.DoubleSide, roughness: .7 }), { key: 'ban' })); banners.castShadow = banners.receiveShadow = true; scene.add(banners);
  const pg = new THREE.InstancedMesh(cyl(.04, .04, 1.6, .8, [.12, .13, .15], 6), vc({ roughness: .4, metalness: .6 }), posts.length); posts.forEach((p, i) => pg.setMatrixAt(i, M.makeTranslation(...p))); pg.castShadow = true; pg.frustumCulled = false; scene.add(pg);

  // start gantry
  const st = new THREE.Group(), i0 = 2, wd = T.w[i0] + 2.2, dark = [.06, .065, .075], red = [.78, .055, .02], parts = [];
  for (const s of [-1, 1]) { for (const [a, b] of [[-.35, -.35], [.35, -.35], [-.35, .35], [.35, .35]]) parts.push(box(.09, 7, .09, s * wd + a, 3.4, b, dark)); for (let y = .4; y < 6.6; y += .75) { parts.push(box(.05, 1.02, .05, s * wd, y + .37, .35, dark, 0, .76), box(.05, 1.02, .05, s * wd, y + .37, -.35, dark, 0, -.76)); } parts.push(box(1.5, .6, 1.5, s * wd, .1, 0, CAPC)); }
  for (const y of [5.3, 6.9]) for (const z of [-.35, .35]) parts.push(box(wd * 2 + .7, .1, .1, 0, y, z, dark)); parts.push(box(wd * 2 + 1, .16, .9, 0, 7.02, 0, CAPC));
  const gm = new THREE.Mesh(merge(parts), vc({ roughness: .5, metalness: .4 })); gm.castShadow = true; st.add(gm); void red;
  const sign = canvasTex(2048, 200, (c, w, h) => { c.fillStyle = '#e8321a'; c.fillRect(0, 0, w, h); for (let k = 0; k < 10; k++) for (let j = 0; j < 5; j++) { c.fillStyle = (k + j) % 2 ? '#fff' : '#101418'; c.fillRect(k * 40, j * 40, 40, 40); c.fillRect(w - 400 + k * 40, j * 40, 40, 40); } c.fillStyle = '#fff'; c.font = 'italic 900 150px "Arial Narrow", Impact, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText((MAP.id === 'frost' ? 'FROSTLINE RALLY' : MAP.name.toUpperCase()), w / 2, h / 2 + 8, 1180); });
  const sg = new THREE.PlaneGeometry(wd * 2 - .6, 1.5), sm = patch(new THREE.MeshStandardMaterial({ map: sign, roughness: .5, emissive: 0xffffff, emissiveMap: sign, emissiveIntensity: .35 }), { key: 'ban' }); const s1 = new THREE.Mesh(sg, sm), s2 = new THREE.Mesh(sg, sm); s1.position.set(0, 6.1, .42); s2.position.set(0, 6.1, -.42); s2.rotation.y = Math.PI; st.add(s1, s2);
  const lampG = new THREE.SphereGeometry(.17, 12, 8), lamps = [0, 1, 2, 3, 4].map(k => { const m = new THREE.Mesh(lampG, new THREE.MeshBasicMaterial({ color: 0x220300 })); m.position.set((k - 2) * .62, 4.95, -.4); st.add(m); return m; });
  st.position.set(T.x[i0], Math.max(0, land(T.x[i0], T.z[i0])), T.z[i0]); st.rotation.y = Math.atan2(T.tx[i0], T.tz[i0]); scene.add(st);
  // chequered line, draped on the road
  const lp = [], lq = [], li = [], sn = 14; for (let a = 0; a <= sn; a++) for (let b = 0; b <= 2; b++) { const o = (a / sn * 2 - 1) * (T.w[0] - .2), x = T.x[0] - T.tz[0] * o + T.tx[0] * b * .8, z = T.z[0] + T.tx[0] * o + T.tz[0] * b * .8; lp.push(x, land(x, z) + .05, z); lq.push(a / sn * 5, b / 2 * .5); if (a < sn && b < 2) { const q = a * 3 + b; li.push(q, q + 1, q + 3, q + 1, q + 4, q + 3); } }
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3)); lg.setAttribute('uv', new THREE.Float32BufferAttribute(lq, 2)); lg.setIndex(li); lg.computeVertexNormals(); const ck = canvasTex(128, 128, c => { for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) { c.fillStyle = (a + b) % 2 ? '#e9eef4' : '#15181c'; c.fillRect(a * 32, b * 32, 32, 32); } }); ck.wrapS = ck.wrapT = THREE.RepeatWrapping; const line = new THREE.Mesh(lg, patch(new THREE.MeshStandardMaterial({ map: ck, side: THREE.DoubleSide, roughness: .6, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }), { key: 'ban' })); line.receiveShadow = true; scene.add(line);

  // cabins round the lake
  const cb = [], wn = [], log = [.21, .125, .075], snow = white ? [.88, .92, .98] : [.075, .085, .07];
  if (LAKE && MAP.id !== 'canyon') for (const [ang, d, turn] of [[-1.9, 1.42, .3], [-1.62, 1.5, -.2], [-1.3, 1.4, .8], [.75, 1.45, 2], [1.35, 1.42, 2.9], [1.62, 1.52, 3.3]]) {
    const x = LAKE.x + Math.cos(ang) * LAKE.rx * d, z = LAKE.z + Math.sin(ang) * LAKE.rz * d, y = land(x, z), s = nearest(T, x, z); if (Math.abs(lateral(T, s, x, z)) < 18) continue;
    const m = new THREE.Matrix4().makeRotationY(turn).setPosition(x, y, z), A = [box(7, 3.4, 5.4, 0, 1.3, 0, log), box(4.35, .34, 6.8, -1.86, 4.03, 0, snow, 0, .62), box(4.35, .34, 6.8, 1.86, 4.03, 0, snow, 0, -.62), box(.8, 2, .8, 1.9, 5, -1.2, [.22, .2, .2]), box(.95, .25, .95, 1.9, 6.1, -1.2, snow), box(1.1, 2.1, .12, 0, 1.1, 2.72, [.09, .05, .03])]; for (let k = 0; k < 3; k++) A.push(box(7 - k * 2.2, .8, 5.3, 0, 3.3 + k * .72, 0, log)); for (let k = 0; k < 8; k++) A.push(box(7.12, .06, 5.52, 0, .1 + k * .4, 0, [.1, .06, .035]));
    A.forEach(g => cb.push(g.applyMatrix4(m))); for (const [wx, wz, ry] of [[-2.1, 2.74, 0], [2.1, 2.74, 0], [-1.6, -2.74, Math.PI], [1.6, -2.74, Math.PI], [3.54, 0, Math.PI / 2], [-3.54, 0, -Math.PI / 2]]) wn.push(new THREE.PlaneGeometry(1.15, .95).rotateY(ry).translate(wx, 1.6, wz).applyMatrix4(m));
  }
  const put = (x, z, turn, parts) => { const m = new THREE.Matrix4().makeRotationY(turn).setPosition(x, land(x, z) - .1, z); for (const g of parts) cb.push(g.applyMatrix4(m)); return m; };
  if (MAP.id === 'coast') { // ash column standing on the crater, turned to face the camera
    const top = baseHeight(-1350, -1050) - 30, pm = new THREE.Mesh(new THREE.PlaneGeometry(1500, 1500).translate(0, 750, 0), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, side: THREE.DoubleSide, uniforms: { uTime: U.uTime },
      vertexShader: `varying vec2 q; varying vec3 vR; void main(){ q=uv; vec3 o=vec3(-1350.0,${top.toFixed(1)},-1050.0), t=cameraPosition-o; t.y=0.0; t=normalize(t); vec3 r=vec3(t.z,0.0,-t.x), w=o+r*position.x+vec3(0.0,position.y,0.0); vR=w-cameraPosition; gl_Position=projectionMatrix*viewMatrix*vec4(w,1.0); }`,
      fragmentShader: `varying vec2 q; varying vec3 vR; uniform float uTime; ${fogGLSL()} float h2(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); } float vn(vec2 p){ vec2 i=floor(p),u=fract(p); u=u*u*(3.0-2.0*u); return mix(mix(h2(i),h2(i+vec2(1,0)),u.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),u.x),u.y); } float fb(vec2 p){ float s=0.0,a=0.5; for(int i=0;i<5;i++){ s+=a*vn(p); p=p*2.1+3.7; a*=0.52; } return s; }
      void main(){ float y=q.y, x=(q.x-0.5)-0.30*y*y, w=0.045+0.20*pow(y,0.8); vec2 p=vec2(x*7.0,y*7.0-uTime*0.035); float n=fb(p+fb(p*1.7)*0.9), n2=fb(p*1.0+vec2(0.35,-0.2)); float a=smoothstep(1.0,0.45,abs(x)/w+(n-0.5)*1.5)*smoothstep(1.0,0.55,y)*smoothstep(0.0,0.02,y); vec3 c=mix(vec3(0.05,0.045,0.06),vec3(0.50,0.27,0.24),clamp(n*1.3-0.2+(n-n2)*2.5,0.0,1.0)); c+=vec3(4.0,0.85,0.12)*exp(-y*13.0)*(0.4+n); vec4 f=airFog(vR,cameraPosition); c=mix(c,f.rgb,f.a*0.62); a*=0.95; if(a<0.01) discard; gl_FragColor=vec4(c,a); }` })); pm.frustumCulled = false; pm.renderOrder = -1; scene.add(pm);
  }
  if (MAP.id === 'coast') { // lighthouse on the point
    const x = 262, z = 40, A = [], W2 = [.80, .80, .78], Rd = [.62, .06, .03]; for (let k = 0; k < 7; k++) { const a = 2.5 - k * .19, b = 2.5 - (k + 1) * .19; A.push(tint(new THREE.CylinderGeometry(b, a, 2.7, 24).translate(0, 1.35 + k * 2.7, 0).toNonIndexed(), ...(k % 2 ? Rd : W2))); } A.push(cyl(1.7, 1.7, .25, 19, [.06, .06, .07], 24), cyl(.9, 1.35, 1, 21.9, Rd, 20), cyl(1.0, 1.0, .1, 21.4, [.06, .06, .07], 20)); for (let k = 0; k < 10; k++) A.push(box(.07, 1, .07, Math.cos(k * .628) * 1.6, 19.6, Math.sin(k * .628) * 1.6, [.06, .06, .07])); const m = put(x, z, 0, A); wn.push(new THREE.CylinderGeometry(.75, .75, 1.7, 16).translate(0, 20.4, 0).applyMatrix4(m)); }
  if (MAP.id === 'canyon') for (const [f2, o2] of [[.10, 34], [.38, -30], [.66, 36]]) { // wind pumps
    const i = T.W(Math.round(f2 * T.M)), x = T.x[i] - T.tz[i] * o2, z = T.z[i] + T.tx[i] * o2, A = [], st2 = [.24, .20, .17]; for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) A.push(box(.09, 10, .09, a * .72, 4.9, b * .72, st2, -b * .10, a * .10)); for (let y = 1; y < 10; y += 1.8) { const w2 = 1.25 - y * .10; A.push(box(w2 * 2, .06, .06, 0, y, w2, st2), box(w2 * 2, .06, .06, 0, y, -w2, st2), box(.06, .06, w2 * 2, w2, y, 0, st2), box(.06, .06, w2 * 2, -w2, y, 0, st2)); } for (let k = 0; k < 16; k++) { const a = k / 16 * 6.283; A.push(tint(new THREE.BoxGeometry(.34, 1.3, .03).rotateY(.5).translate(0, 1.0, 0).rotateZ(a).translate(0, 10.4, .55).toNonIndexed(), .42, .40, .37)); } A.push(box(.06, .9, 1.4, 0, 10.4, -1.6, [.45, .10, .05]), box(.08, .08, 2.2, 0, 10.4, -.3, st2), cyl(1.5, 1.5, 1.6, .7, [.20, .16, .13], 18)); put(x, z, Math.atan2(-T.tz[i] * -Math.sign(o2), T.tx[i] * -Math.sign(o2)), A); }
  if (cb.length) { const c = new THREE.Mesh(merge(cb), vc()); c.castShadow = c.receiveShadow = true; scene.add(c); if (wn.length) { const wg = wn.map(g => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); return q; }), w = new THREE.Mesh(merge(wg), new THREE.MeshStandardMaterial({ color: 0x332211, emissive: 0xffa040, emissiveIntensity: 3.2 })); scene.add(w); } }

  // crowd
  const pp = [], r = rng(8), body = merge([tint(new THREE.CapsuleGeometry(.2, .5, 3, 8).translate(0, 1.12, 0).toNonIndexed(), 1, 1, 1), tint(new THREE.SphereGeometry(.13, 10, 8).translate(0, 1.72, 0).toNonIndexed(), .72, .5, .4), tint(new THREE.SphereGeometry(.142, 10, 6, 0, 6.3, 0, 1.5).translate(0, 1.75, 0).toNonIndexed(), .9, .9, .9), box(.13, .8, .15, -.1, .4, 0, [.05, .06, .09]), box(.13, .8, .15, .1, .4, 0, [.05, .06, .09]), box(.09, .55, .1, -.27, 1.35, .06, [1, 1, 1], -.5, .35), box(.09, .55, .1, .27, 1.62, .04, [1, 1, 1], -.2, -.3)]);
  const zone = (a, b, side, n, off) => { for (let i = 0; i < n; i++) { const s = T.W(a + Math.floor(r() * (b - a))), o = side * (T.w[s] + 4 + Math.pow(r(), 1.5) * off); if (Math.abs(land(T.x[s] - T.tz[s] * o, T.z[s] + T.tx[s] * o) - T.y[s]) > 2.2) continue; pp.push([T.x[s] - T.tz[s] * o, T.z[s] + T.tx[s] * o, Math.atan2(T.x[s] - (T.x[s] - T.tz[s] * o), T.z[s] - (T.z[s] + T.tx[s] * o))]); } };
  zone(T.M - 82, T.M + 34, 1, 70, 5); zone(T.M - 82, T.M + 34, -1, 70, 5); const cs = sc.fences.filter(e => e.s > 60 && e.s < T.M - 100); for (let i = 0; i < cs.length; i += 2) if (r() < .8) zone(cs[i].s, cs[i].s + 5, cs[i].side, 2, 4);
  const crowd = new THREE.InstancedMesh(body, patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .85 }), { key: 'crowd', begin: '#include <begin_vertex>\n#ifdef USE_INSTANCING\n{ float ph=instanceMatrix[3].x*3.7+instanceMatrix[3].z*2.3; float j=max(0.0,sin(uTime*(5.0+sin(ph)*1.5)+ph)); transformed.y+=j*0.13*step(0.2,position.y); if(position.y>1.2&&abs(position.x)>0.2) transformed.y+=j*0.16; }\n#endif' }), pp.length), col = new THREE.Color();
  pp.forEach(([x, z, a], i) => { const h = .92 + r() * .16; crowd.setMatrixAt(i, M.compose(new THREE.Vector3(x, Math.max(0, land(x, z)) - .06, z), new THREE.Quaternion().setFromAxisAngle(Y, a + (r() - .5) * .7), new THREE.Vector3(h, h, h))); crowd.setColorAt(i, col.set(['#d8301c', '#f2b01e', '#1c6fb8', '#17202b', '#e9ecef', '#12806c', '#c2417c', '#e8641e'][(r() * 8) | 0])); }); crowd.castShadow = true; crowd.frustumCulled = false; scene.add(crowd);

  // flares at the corners: position list for glow + smoke
  const flares = []; for (let i = 0; i < cs.length; i += 6) { const e = cs[i], o = e.side * (T.w[e.s] + 3.6), x = T.x[e.s] - T.tz[e.s] * o, z = T.z[e.s] + T.tx[e.s] * o; flares.push([x, land(x, z) + 1.55, z]); }
  for (const s of [-1, 1]) for (const k of [T.M - 60, T.M - 20, 26]) { const e = T.W(k), o = s * (T.w[e] + 3.3), x = T.x[e] - T.tz[e] * o, z = T.z[e] + T.tx[e] * o; flares.push([x, land(x, z) + 1.55, z]); }
  return { lamps, flares, crowd };
}
