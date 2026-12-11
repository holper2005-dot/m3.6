import { mat4 } from './math.js';
import { buildChunks, buildMeshes } from './geometry.js';
import { paintTexture, getMaterial, FALLBACK_RGB } from './textures.js';
import { extractPlanes, aabbVisible, sphereVisible } from './frustum.js';
import { resolve, defaultSettings } from './quality.js';

const MAXL = 4, FOV = 65 * Math.PI / 180;
const FAR_BOX = [-1e4, -1e4, 1e4, 1e4];

const VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec2 aUv;
uniform mat4 uVP; uniform mat4 uLightVP; uniform mat4 uModel;
out vec3 vPos; out vec3 vNor; out vec2 vUv; out vec4 vLc;
void main(){ vec4 w=uModel*vec4(aPos,1.0); vPos=w.xyz; vNor=mat3(uModel)*aNor; vUv=aUv; vLc=uLightVP*w; gl_Position=uVP*w; }`;

// pcf: shadow taps (1 = hardware bilinear only, 4, 8); bump: normal perturbation from texture luminance.
const fsSource = ({ shadowSize, pcf, bump, spec }) => `#version 300 es
precision highp float; precision highp sampler2DShadow;
in vec3 vPos; in vec3 vNor; in vec2 vUv; in vec4 vLc; out vec4 o;
#define MAXL ${MAXL}
uniform sampler2D uTex; uniform sampler2DShadow uShadow;
uniform vec3 uEye, uTint, uAmbient, uFogColor; uniform float uFogDensity, uGlow, uSpec, uBump, uFar, uGhost; uniform vec3 uGhostTint;
uniform int uNumLights; uniform vec4 uLightPos[MAXL]; uniform vec3 uLightCol[MAXL]; uniform vec4 uLightBox[MAXL];
uniform float uFlashOn; uniform vec3 uFlashPos, uFlashDir, uFlashCol; uniform vec2 uFlashCone;
float tap(vec2 uv, float z){ return texture(uShadow, vec3(uv, z)); }
void main(){
  vec3 N = normalize(vNor);
  vec4 tx = texture(uTex, vUv);
  vec3 V = uEye - vPos; float dist = length(V); V /= dist;
  ${bump ? `{ float h = dot(textureLod(uTex, vUv, 1.5).rgb, vec3(.3,.59,.11)); /* blurred height: big features bump, per-pixel noise does not shimmer */ vec3 dpx = dFdx(vPos), dpy = dFdy(vPos); float dhx = dFdx(h), dhy = dFdy(h);
    vec3 r1 = cross(dpy, N), r2 = cross(N, dpx); float det = dot(dpx, r1);
    vec3 grad = sign(det) * (dhx*r1 + dhy*r2); N = normalize(abs(det)*N - uBump*0.35/(1.0+dist*0.5)*grad); }` : ''}
  vec3 albedo = pow(tx.rgb, vec3(2.2)) * uTint;
  float up = N.y*0.5 + 0.5;
  float ao = mix(0.55, 1.0, smoothstep(0.0, 0.45, vPos.y)) * mix(0.75, 1.0, smoothstep(0.0, 0.35, 2.6 - vPos.y));
  ao = mix(1.0, ao, 1.0 - abs(N.y));                        // corner darkening on walls/furniture sides, not on floors/ceilings
  vec3 col = albedo * uAmbient * (0.55 + 0.45*up) * ao;
  float lao = mix(1.0, ao, 0.6);
  for(int i=0;i<MAXL;i++){
    if(i>=uNumLights) break;
    vec4 bx = uLightBox[i];                                   // a room light only lights its own room
    if(vPos.x<bx.x || vPos.z<bx.y || vPos.x>bx.z || vPos.z>bx.w) continue;
    vec3 L = uLightPos[i].xyz - vPos; float d = length(L); L /= d;
    float att = clamp(1.0 - d/uLightPos[i].w, 0.0, 1.0); att *= att;
    float ndl = max(dot(N,L), 0.0);
    ${spec ? 'float sp = pow(max(dot(N, normalize(L+V)), 0.0), 24.0) * 0.06 * uSpec;' : 'float sp = 0.0;'}
    col += (albedo*ndl + sp) * uLightCol[i] * att * lao;
  }
  if(uFlashOn > 0.5){
    vec3 L = uFlashPos - vPos; float d = length(L); L /= d;
    float cone = smoothstep(uFlashCone.x, uFlashCone.y, dot(-L, uFlashDir));
    float att = clamp(1.0 - d/18.0, 0.0, 1.0); att *= att;
    float ndl = max(dot(N,L), 0.0);
    ${spec ? 'float sp = pow(max(dot(N, normalize(L+V)), 0.0), 32.0) * 0.1 * uSpec;' : 'float sp = 0.0;'}
    float sh = 1.0;
    if(vLc.w > 0.0){
      vec3 lc = vLc.xyz / vLc.w * 0.5 + 0.5;
      if(lc.x>0.0 && lc.x<1.0 && lc.y>0.0 && lc.y<1.0){
        float z = lc.z - 0.0008, t = 1.0/${shadowSize}.0;
        ${pcf === 1 ? 'sh = tap(lc.xy, z);' : pcf === 4 ? 'sh = 0.25*(tap(lc.xy+vec2(-.8,-.8)*t,z)+tap(lc.xy+vec2(.8,-.8)*t,z)+tap(lc.xy+vec2(-.8,.8)*t,z)+tap(lc.xy+vec2(.8,.8)*t,z));'
          : 'sh = 0.0; for(int x=-1;x<=1;x+=2) for(int y=-1;y<=1;y+=2){ sh += tap(lc.xy+vec2(float(x),float(y))*1.3*t, z); sh += tap(lc.xy+vec2(float(x)*0.45,float(y)*0.45)*t, z); } sh *= 0.125;'}
      }
    }
    float edge = smoothstep(0.0, 0.12, 1.0 - 2.0*length(vLc.xy/vLc.w));   // soft beam falloff toward the rim
    col += (albedo*ndl + sp) * uFlashCol * att * cone * sh * mix(0.6, 1.0, edge) * lao;
  }
  col += (albedo*0.6 + vec3(0.06,0.055,0.04)) * uGlow;       // focus highlight
  float fog = 1.0 - exp(-uFogDensity*uFogDensity*dist*dist);
  fog = max(fog, smoothstep(uFar*0.7, uFar, dist));          // fade into fog at the view-distance limit
  col = mix(col, uFogColor, fog);
  col *= 1.3; col = col/(1.0+col);
  vec3 outc = pow(col, vec3(1.0/2.2)); float alpha = 1.0;
  if(uGhost > 0.0){                                          // translucent apparition: fresnel rim + flicker
    float rim = pow(1.0 - max(dot(N, V), 0.0), 2.0);
    outc = uGhostTint * (0.25 + rim*1.1) * (0.85 + 0.15*sin(vPos.y*18.0 + uGhost*40.0));
    alpha = uGhost * (0.42 + rim*0.58);
  }
  o = vec4(outc, alpha);
}`;

const DVS = `#version 300 es
layout(location=0) in vec3 aPos; uniform mat4 uLightVP; uniform mat4 uModel;
void main(){ gl_Position = uLightVP*uModel*vec4(aPos,1.0); }`;
const DFS = `#version 300 es
precision mediump float; void main(){}`;

// fullscreen triangle, no buffers
const QVS = `#version 300 es
out vec2 vUv; void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); vUv = p; gl_Position = vec4(p*2.0-1.0, 0.0, 1.0); }`;
const BRIGHT = `#version 300 es
precision mediump float; in vec2 vUv; out vec4 o; uniform sampler2D uScene;
void main(){ vec3 c = texture(uScene, vUv).rgb; float l = dot(c, vec3(.3,.59,.11)); o = vec4(c*smoothstep(0.55, 0.85, l), 1.0); }`;
const BLUR = `#version 300 es
precision mediump float; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uDir;
void main(){ o = vec4(texture(uTex, vUv).rgb*0.227 + (texture(uTex, vUv+uDir*1.38).rgb + texture(uTex, vUv-uDir*1.38).rgb)*0.316 + (texture(uTex, vUv+uDir*3.23).rgb + texture(uTex, vUv-uDir*3.23).rgb)*0.07, 1.0); }`;
const COMPOSITE = `#version 300 es
precision mediump float; in vec2 vUv; out vec4 o; uniform sampler2D uScene, uBloom; uniform float uTime, uGrain, uChroma, uGhostFx, uBloomAmt;
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
void main(){
  vec2 d = vUv - 0.5; float ca = (uChroma*0.0012 + uGhostFx*0.006) * dot(d,d)*4.0 + uGhostFx*0.002;
  vec3 c = vec3(texture(uScene, vUv + d*ca).r, texture(uScene, vUv).g, texture(uScene, vUv - d*ca).b);
  c += texture(uBloom, vUv).rgb * uBloomAmt;
  c = mix(c, vec3(dot(c, vec3(.3,.59,.11))) * vec3(0.9,0.95,1.1), uGhostFx*0.45);       // cold desaturation near the ghost
  c *= 1.0 - smoothstep(0.35, 0.95, length(d*vec2(1.25,1.0))) * 0.6;                     // vignette
  c += (hash(gl_FragCoord.xy + uTime*61.0) - 0.5) * (0.022*uGrain + 0.08*uGhostFx);       // film grain / static
  o = vec4(c, 1.0);
}`;
const DUSTVS = `#version 300 es
uniform mat4 uVP; uniform vec3 uEye; uniform float uTime, uPx; out vec3 vW; out float vA;
float h(float n){ return fract(sin(n*127.1)*43758.5453); }
void main(){
  float id = float(gl_VertexID); vec3 r = vec3(h(id), h(id+17.3), h(id+91.7)); vec3 box = vec3(10.0, 2.6, 10.0);
  vec3 p = r*box + vec3(sin(uTime*0.1+id)*0.3 + uTime*0.015, -uTime*0.02*(0.3+r.y), cos(uTime*0.13+id)*0.3 + uTime*0.01);
  p.x = mod(p.x - uEye.x + box.x*0.5, box.x) - box.x*0.5 + uEye.x; p.z = mod(p.z - uEye.z + box.z*0.5, box.z) - box.z*0.5 + uEye.z; p.y = 0.1 + mod(p.y, box.y);
  vW = p; vec4 c = uVP*vec4(p,1.0); gl_Position = c; gl_PointSize = uPx*(1.0 + r.y)/(0.4 + c.w*0.25); vA = 0.4 + 0.6*h(id+5.0);
}`;
const DUSTFS = `#version 300 es
precision mediump float; in vec3 vW; in float vA; out vec4 o;
uniform vec3 uFlashPos, uFlashDir; uniform vec2 uFlashCone; uniform float uFlashOn;
void main(){
  float a = smoothstep(0.5, 0.05, length(gl_PointCoord - 0.5));
  vec3 L = vW - uFlashPos; float d = length(L); float cone = uFlashOn * smoothstep(uFlashCone.x, uFlashCone.y, dot(L/d, uFlashDir)) * (1.0 - clamp(d/14.0, 0.0, 1.0));
  float k = a * vA * (0.015 + 0.85*cone); o = vec4(vec3(0.9,0.85,0.7)*k, k);
}`;

function sh(gl, type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Shader: ' + gl.getShaderInfoLog(s));
  return s;
}
function prog(gl, vs, fs) {
  const p = gl.createProgram(); gl.attachShader(p, sh(gl, gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Link: ' + gl.getProgramInfoLog(p));
  return p;
}
const U = (gl, p, names) => names.reduce((o, n) => { o[n] = gl.getUniformLocation(p, n); return o; }, {});
const MAIN_UNIFORMS = ['uVP', 'uLightVP', 'uModel', 'uTex', 'uShadow', 'uEye', 'uTint', 'uAmbient', 'uFogColor', 'uFogDensity', 'uGlow', 'uSpec', 'uBump', 'uFar', 'uGhost', 'uGhostTint',
  'uNumLights', 'uLightPos', 'uLightCol', 'uLightBox', 'uFlashOn', 'uFlashPos', 'uFlashDir', 'uFlashCol', 'uFlashCone'];

// opts: { settings (quality settings), drawables: [{ id, parts }], scale override }
export class Renderer {
  constructor(canvas, level, opts = {}) {
    this.canvas = canvas; this.level = level; this.frames = 0; this.cpuMs = 0;
    this.stats = { draws: 0, chunks: 0, culledChunks: 0, dyn: 0, culledDyn: 0, passes: 0 };
    this.report = { textures: {}, fallbackTextures: [], fallbackMaterials: [], warnings: [] };
    const gl = this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available on this device');
    this.programs = new Map(); this.depth = prog(gl, DVS, DFS); this.ud = U(gl, this.depth, ['uLightVP', 'uModel']);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic'), texCache = {};
    const fallbackTex = name => {                                         // visible neutral checker in the material's base colour
      const c = FALLBACK_RGB[name] || [128, 128, 128], d = new Uint8Array(16 * 16 * 4);
      for (let i = 0; i < 256; i++) { const k = ((i & 15) >> 2) + (i >> 6) & 1 ? 0.88 : 1.0; d[i * 4] = c[0] * k; d[i * 4 + 1] = c[1] * k; d[i * 4 + 2] = c[2] * k; d[i * 4 + 3] = 255; }
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 16, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE, d); gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      return t;
    };
    const texture = name => {
      if (texCache[name]) return texCache[name];
      let tex, why = null;
      try {
        const cv = paintTexture(name), px = cv.getContext('2d').getImageData(0, 0, 64, 64).data; let m = 0, m2 = 0; const n = px.length / 4;
        for (let i = 0; i < px.length; i += 4) { const l = (px[i] + px[i + 1] + px[i + 2]) / 3; m += l; m2 += l * l; }
        m /= n; const sd = Math.sqrt(Math.max(0, m2 / n - m * m));
        if (m < 8 || m > 248 || sd < 1.5) throw new Error(`texture looks blank (mean ${m.toFixed(0)}, sd ${sd.toFixed(1)})`);   // black / white / flat = broken
        tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv); gl.generateMipmap(gl.TEXTURE_2D);
        const err = gl.getError(); if (err) throw new Error('GL error ' + err);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
        this.report.textures[name] = 'ok';
      } catch (e) { why = e.message; tex = fallbackTex(name); this.report.textures[name] = 'fallback: ' + why; this.report.fallbackTextures.push(name); this.report.warnings.push(`texture ${name}: ${why}`); }
      return (texCache[name] = tex);
    };
    const upload = (m, mat) => {
      const def = getMaterial(mat); if (def.fallback && !this.report.fallbackMaterials.includes(mat)) { this.report.fallbackMaterials.push(mat); this.report.warnings.push(`unknown material ${mat}`); }
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, m.v, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.i, gl.STATIC_DRAW);
      return { vao, count: m.i.length, tex: texture(def.tex), tint: def.tint, spec: def.spec ?? 1 };
    };
    this.chunks = buildChunks(level.boxes, m => getMaterial(m).uv).map(c => ({ ...upload(c, c.mat), min: c.min, max: c.max }));
    this.dyn = new Map();
    for (const d of opts.drawables || []) this.dyn.set(d.id, Object.entries(buildMeshes(d.parts, m => getMaterial(m).uv)).map(([mat, m]) => upload(m, mat)));
    gl.bindVertexArray(null);

    this.ident = mat4.create(); this.proj = mat4.create(); this.view = mat4.create(); this.vp = mat4.create();
    this.lproj = mat4.create(); this.lview = mat4.create(); this.lvp = mat4.create();
    this.lightPos = new Float32Array(MAXL * 4); this.lightCol = new Float32Array(MAXL * 3); this.lightBox = new Float32Array(MAXL * 4);
    this.scaleOverride = opts.scale;
    this.dustProg = prog(gl, DUSTVS, DUSTFS); this.ux = U(gl, this.dustProg, ['uVP', 'uEye', 'uTime', 'uPx', 'uFlashPos', 'uFlashDir', 'uFlashCone', 'uFlashOn']);
    this.quad = { bright: prog(gl, QVS, BRIGHT), blur: prog(gl, QVS, BLUR), comp: prog(gl, QVS, COMPOSITE) };
    this.uq = { bright: U(gl, this.quad.bright, ['uScene']), blur: U(gl, this.quad.blur, ['uTex', 'uDir']), comp: U(gl, this.quad.comp, ['uScene', 'uBloom', 'uTime', 'uGrain', 'uChroma', 'uGhostFx', 'uBloomAmt']) };
    this.vaoEmpty = gl.createVertexArray();
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
    this.configure(resolve(opts.settings || defaultSettings()));
  }

  // Apply resolved quality parameters (see quality.js). Safe to call at any time.
  configure(cfg) {
    const gl = this.gl, old = this.cfg; this.cfg = cfg;
    const key = `${cfg.shadowSize}|${cfg.pcf}|${cfg.bump > 0}|${cfg.spec}`;
    if (!this.programs.has(key)) { const p = prog(gl, VS, fsSource({ shadowSize: cfg.shadowSize, pcf: cfg.pcf, bump: cfg.bump > 0, spec: cfg.spec })); this.programs.set(key, { p, u: U(gl, p, MAIN_UNIFORMS) }); }
    this.main = this.programs.get(key);
    if (!old || old.shadowSize !== cfg.shadowSize) this._shadowMap(cfg.shadowSize);
    if (!old || old.post !== cfg.post || old.bloomDiv !== cfg.bloomDiv || old.scale !== cfg.scale) this._postTargets(true);
    this.postActive = cfg.post;
  }
  _shadowMap(S) {
    const gl = this.gl; if (this.shadowTex) { gl.deleteTexture(this.shadowTex); gl.deleteFramebuffer(this.fbo); }
    this.shadowTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, S, S, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    this.fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Shadow framebuffer incomplete');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  _target(w, h, depth) {
    const gl = this.gl, tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    let rb = null; if (depth) { rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb); }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { this.report.warnings.push('post target incomplete: effects disabled'); this.cfg.post = false; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); return { tex, fbo, rb, w, h };
  }
  _free(t) { if (!t) return; const gl = this.gl; gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); if (t.rb) gl.deleteRenderbuffer(t.rb); }
  _postTargets(force) {
    const c = this.canvas, w = c.width, h = c.height, p = this.post;
    if (!force && p && p.w === w && p.h === h) return;
    if (p) { this._free(p.scene); this._free(p.a); this._free(p.b); this.post = null; }
    if (!this.cfg.post || w < 4) return;
    const bw = Math.max(2, w / this.cfg.bloomDiv | 0), bh = Math.max(2, h / this.cfg.bloomDiv | 0);
    this.post = { w, h, scene: this._target(w, h, true), a: this._target(bw, bh, false), b: this._target(bw, bh, false) };
    this.postActive = this.cfg.post;
  }
  resize() {
    const c = this.canvas, dpr = Math.min(window.devicePixelRatio || 1, 2) * (this.scaleOverride || this.cfg.scale);
    const w = Math.max(2, Math.floor(c.clientWidth * dpr)), h = Math.max(2, Math.floor(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; this._postTargets(false); }
  }

  drawScene(planes, withMaterial, draw, count, eye) {
    const gl = this.gl, st = this.stats, model = withMaterial ? this.main.u.uModel : this.ud.uModel, far2 = this.cfg.far * this.cfg.far;
    gl.uniformMatrix4fv(model, false, this.ident);
    for (const b of this.chunks) {
      if (count) st.chunks++;
      if (eye) { const dx = Math.max(b.min[0] - eye[0], 0, eye[0] - b.max[0]), dz = Math.max(b.min[2] - eye[2], 0, eye[2] - b.max[2]); if (dx * dx + dz * dz > far2) { if (count) st.culledChunks++; continue; } }
      if (!aabbVisible(planes, b.min, b.max)) { if (count) st.culledChunks++; continue; }
      if (withMaterial) { gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.uniform3fv(this.main.u.uTint, b.tint); gl.uniform1f(this.main.u.uSpec, b.spec); }
      gl.bindVertexArray(b.vao); gl.drawElements(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, 0); if (count) st.draws++;
    }
    for (const d of draw) {
      if (count) st.dyn++;
      if (!sphereVisible(planes, d.c, d.r)) { if (count) st.culledDyn++; continue; }
      gl.uniformMatrix4fv(model, false, d.model);
      if (withMaterial) gl.uniform1f(this.main.u.uGlow, d.glow || 0);
      for (const b of this.dyn.get(d.id) || []) {
        if (withMaterial) { gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.uniform3fv(this.main.u.uTint, b.tint); gl.uniform1f(this.main.u.uSpec, b.spec); }
        gl.bindVertexArray(b.vao); gl.drawElements(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, 0); if (count) st.draws++;
      }
    }
    if (withMaterial) gl.uniform1f(this.main.u.uGlow, 0);
  }

  // view: { eye, yaw, pitch, flashlightOn, lights, draw, ghost:{model,c,r,alpha,tint}|null, fx:{ghost} }
  render(view, t) {
    const cpu0 = performance.now(), gl = this.gl, lv = this.level, cfg = this.cfg, S = cfg.shadowSize, draw = view.draw || [], st = this.stats;
    this.resize(); st.draws = st.chunks = st.culledChunks = st.dyn = st.culledDyn = st.passes = 0;
    const { eye, yaw, pitch } = view;
    const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
    const f = [-sy * cp, sp, -cy * cp], r = [cy, 0, -sy], up = [sy * sp, cp, cy * sp];
    const fp = [eye[0] + r[0] * 0.18 - up[0] * 0.16 + f[0] * 0.12, eye[1] + r[1] * 0.18 - up[1] * 0.16 + f[1] * 0.12, eye[2] + r[2] * 0.18 - up[2] * 0.16 + f[2] * 0.12];
    mat4.perspective(this.proj, FOV, this.canvas.width / this.canvas.height, 0.05, cfg.far);
    mat4.lookAt(this.view, eye[0], eye[1], eye[2], eye[0] + f[0], eye[1] + f[1], eye[2] + f[2], 0, 1, 0);
    mat4.multiply(this.vp, this.proj, this.view);
    const camPlanes = extractPlanes(this.vp);

    if (view.flashlightOn) {
      mat4.perspective(this.lproj, 62 * Math.PI / 180, 1, 0.1, 25);
      mat4.lookAt(this.lview, fp[0], fp[1], fp[2], fp[0] + f[0], fp[1] + f[1], fp[2] + f[2], up[0], up[1], up[2]);
      mat4.multiply(this.lvp, this.lproj, this.lview);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, S, S); gl.clear(gl.DEPTH_BUFFER_BIT); gl.useProgram(this.depth);
      gl.uniformMatrix4fv(this.ud.uLightVP, false, this.lvp); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(2, 4);
      this.drawScene(extractPlanes(this.lvp), false, draw, false, null);
      gl.disable(gl.POLYGON_OFFSET_FILL); st.passes++;
    }

    const post = cfg.post && this.post; gl.bindFramebuffer(gl.FRAMEBUFFER, post ? post.scene.fbo : null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(lv.fog.color[0], lv.fog.color[1], lv.fog.color[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.main.p); const u = this.main.u;
    gl.uniformMatrix4fv(u.uVP, false, this.vp); gl.uniformMatrix4fv(u.uLightVP, false, this.lvp);
    gl.uniform3fv(u.uEye, eye); gl.uniform3fv(u.uAmbient, lv.ambient); gl.uniform3fv(u.uFogColor, lv.fog.color); gl.uniform1f(u.uFogDensity, lv.fog.density);
    gl.uniform1f(u.uBump, cfg.bump); gl.uniform1f(u.uFar, cfg.far); gl.uniform1f(u.uGhost, 0);
    const lights = [...(view.lights || [])].map(l => ({ l, d: (l.pos[0] - eye[0]) ** 2 + (l.pos[1] - eye[1]) ** 2 + (l.pos[2] - eye[2]) ** 2 }))
      .sort((a, b) => a.d - b.d).slice(0, Math.min(MAXL, cfg.maxLights));
    lights.forEach(({ l }, i) => {                         // flicker is purely visual: strobe shaped by wall-clock time, triggered by sim state
      const k = l.flickNow ? 0.15 + 0.85 * (Math.sin(t * 47) > 0.2 ? 1 : 0) * (Math.sin(t * 13) > -0.3 ? 1 : 0.3)
        : l.flicker ? 1 - 0.7 * Math.max(0, Math.sin(t * 23 + Math.sin(t * 7) * 3)) * Math.max(0, Math.sin(t * 1.7)) : 1;
      this.lightPos.set([l.pos[0], l.pos[1], l.pos[2], l.radius], i * 4); this.lightCol.set([l.color[0] * k, l.color[1] * k, l.color[2] * k], i * 3); this.lightBox.set(l.box || FAR_BOX, i * 4);
    });
    gl.uniform1i(u.uNumLights, lights.length); gl.uniform4fv(u.uLightPos, this.lightPos); gl.uniform3fv(u.uLightCol, this.lightCol); gl.uniform4fv(u.uLightBox, this.lightBox);
    gl.uniform1f(u.uFlashOn, view.flashlightOn ? 1 : 0); gl.uniform3fv(u.uFlashPos, fp); gl.uniform3fv(u.uFlashDir, f); gl.uniform3fv(u.uFlashCol, [2.4, 2.3, 2.0]);
    const cone = [Math.cos(28 * Math.PI / 180), Math.cos(9 * Math.PI / 180)]; gl.uniform2f(u.uFlashCone, cone[0], cone[1]);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex); gl.uniform1i(u.uShadow, 1); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(u.uTex, 0);
    this.drawScene(camPlanes, true, draw, true, eye); st.passes++;

    const gh = view.ghost;                                 // translucent ghost, drawn after opaque geometry without depth writes
    if (gh && sphereVisible(camPlanes, gh.c, gh.r)) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      gl.uniform1f(u.uGhost, gh.alpha); gl.uniform3fv(u.uGhostTint, gh.tint); gl.uniformMatrix4fv(u.uModel, false, gh.model);
      for (const b of this.dyn.get('ghost') || []) { gl.bindVertexArray(b.vao); gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.drawElements(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, 0); st.draws++; }
      gl.uniform1f(u.uGhost, 0); gl.depthMask(true); gl.disable(gl.BLEND);
    }
    if (cfg.dust > 0) {                                    // floating dust, brightest inside the flashlight cone
      gl.useProgram(this.dustProg); const x = this.ux; gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
      gl.uniformMatrix4fv(x.uVP, false, this.vp); gl.uniform3fv(x.uEye, eye); gl.uniform1f(x.uTime, t); gl.uniform1f(x.uPx, 5 * this.canvas.height / 400 * 0.5);
      gl.uniform3fv(x.uFlashPos, fp); gl.uniform3fv(x.uFlashDir, f); gl.uniform2f(x.uFlashCone, cone[0], cone[1]); gl.uniform1f(x.uFlashOn, view.flashlightOn ? 1 : 0);
      gl.bindVertexArray(this.vaoEmpty); gl.drawArrays(gl.POINTS, 0, cfg.dust); gl.depthMask(true); gl.disable(gl.BLEND); st.passes++;
    }
    if (post) this._postPass(post, t, view.fx ? view.fx.ghost : 0);
    this.frames++; this.cpuMs += (performance.now() - cpu0 - this.cpuMs) * 0.05;
  }

  _postPass(p, t, ghostFx) {
    const gl = this.gl, q = this.quad, uq = this.uq, cfg = this.cfg;
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.bindVertexArray(this.vaoEmpty); gl.activeTexture(gl.TEXTURE0);
    const pass = (target, program, bind) => { gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null); gl.viewport(0, 0, target ? target.w : this.canvas.width, target ? target.h : this.canvas.height); gl.useProgram(program); bind(); gl.drawArrays(gl.TRIANGLES, 0, 3); this.stats.passes++; };
    pass(p.a, q.bright, () => { gl.bindTexture(gl.TEXTURE_2D, p.scene.tex); gl.uniform1i(uq.bright.uScene, 0); });
    pass(p.b, q.blur, () => { gl.bindTexture(gl.TEXTURE_2D, p.a.tex); gl.uniform1i(uq.blur.uTex, 0); gl.uniform2f(uq.blur.uDir, 1 / p.a.w, 0); });
    pass(p.a, q.blur, () => { gl.bindTexture(gl.TEXTURE_2D, p.b.tex); gl.uniform1i(uq.blur.uTex, 0); gl.uniform2f(uq.blur.uDir, 0, 1 / p.a.h); });
    pass(null, q.comp, () => {
      gl.bindTexture(gl.TEXTURE_2D, p.scene.tex); gl.uniform1i(uq.comp.uScene, 0); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, p.a.tex); gl.uniform1i(uq.comp.uBloom, 1); gl.activeTexture(gl.TEXTURE0);
      gl.uniform1f(uq.comp.uTime, t); gl.uniform1f(uq.comp.uGrain, cfg.grain ? 1 : 0.4); gl.uniform1f(uq.comp.uChroma, cfg.chroma ? 1 : 0); gl.uniform1f(uq.comp.uGhostFx, ghostFx || 0); gl.uniform1f(uq.comp.uBloomAmt, cfg.bloomDiv === 2 ? 0.7 : 0.5);
    });
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
  }
}
