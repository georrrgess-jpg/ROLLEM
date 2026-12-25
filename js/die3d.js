/* ROLL'EM — tiny WebGL renderer for a smooth, rounded, glossy letter die.
   One procedurally generated rounded-cube mesh (~1.3k vertices), one letter atlas texture,
   per-pixel lighting with engraved letters. Falls back to the CSS cube if WebGL is unavailable. */
(function () {
  'use strict';
  const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ!';
  const GRID = 6;                 // atlas is 6x6 cells
  const ATLAS = 1024;
  const RADIUS = 0.3;             // edge rounding (cube half-size = 1)
  let atlasCanvas = null;
  const instances = [];

  function buildAtlas(fontFamily) {
    atlasCanvas = atlasCanvas || document.createElement('canvas');
    atlasCanvas.width = atlasCanvas.height = ATLAS;
    const c = atlasCanvas.getContext('2d');
    const cell = ATLAS / GRID;
    c.clearRect(0, 0, ATLAS, ATLAS);
    c.fillStyle = '#fff';
    c.textAlign = 'center';
    c.font = `${Math.round(cell * 0.66)}px ${fontFamily}`;
    // Measure every glyph with the SAME baseline so each letter is centered identically
    // (previously "A" was measured before the baseline switched and sat off-center).
    c.textBaseline = 'alphabetic';
    const probe = c.measureText('A');
    const hasBounds = probe.actualBoundingBoxAscent != null && probe.actualBoundingBoxAscent > 0;
    if (!hasBounds) c.textBaseline = 'middle';
    for (let i = 0; i < CHARS.length; i++) {
      const x = (i % GRID) * cell + cell / 2, y = Math.floor(i / GRID) * cell + cell / 2;
      if (hasBounds) {
        const m = c.measureText(CHARS[i]);
        const dy = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
        c.fillText(CHARS[i], x, y + dy);
      } else c.fillText(CHARS[i], x, y);
    }
    return atlasCanvas;
  }

  function buildMesh() {
    const a = 1 - RADIUS, B = 7;
    // 1D samples: dense across the rounded edge, sparse across the flat middle
    const s = [];
    for (let i = 0; i <= B; i++) s.push(-1 + (RADIUS * i) / B);
    s.push(0);
    for (let i = 0; i <= B; i++) s.push(a + (RADIUS * i) / B);
    const faces = [ // [normal, u (right), v (up)] — u x v = n so letters read correctly from outside
      [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
      [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
      [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
      [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
      [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
      [[0, -1, 0], [1, 0, 0], [0, 0, 1]]
    ];
    const pos = [], nrm = [], uv = [], face = [], flat = [], tu = [], tv = [], idx = [];
    const n1 = s.length;
    faces.forEach(([n, u, v], f) => {
      const base = pos.length / 3;
      for (let j = 0; j < n1; j++) for (let i = 0; i < n1; i++) {
        const x = s[i], y = s[j];
        const p = [0, 1, 2].map(k => n[k] + u[k] * x + v[k] * y);
        const inner = p.map(q => Math.max(-a, Math.min(a, q)));
        let d = p.map((q, k) => q - inner[k]);
        const len = Math.hypot(d[0], d[1], d[2]) || 1;
        d = d.map(q => q / len);
        pos.push(inner[0] + d[0] * RADIUS, inner[1] + d[1] * RADIUS, inner[2] + d[2] * RADIUS);
        nrm.push(d[0], d[1], d[2]);
        uv.push((x + 1) / 2, (y + 1) / 2);
        face.push(f);
        flat.push(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]);
        tu.push(u[0], u[1], u[2]); tv.push(v[0], v[1], v[2]);
      }
      for (let j = 0; j < n1 - 1; j++) for (let i = 0; i < n1 - 1; i++) {
        const q = base + j * n1 + i;
        idx.push(q, q + 1, q + n1, q + 1, q + n1 + 1, q + n1);
      }
    });
    return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), face: new Float32Array(face), flat: new Float32Array(flat), tu: new Float32Array(tu), tv: new Float32Array(tv), idx: new Uint16Array(idx) };
  }
  let MESH = null;
  const DEFAULT_DESIGN = { base: [0.99, 0.965, 0.915], ink: [0.85, 0.08, 0.38], spec: 0.6, shin: 56 };

  // Shaders. Lighting is "studio IBL without textures": a procedural soft-box environment sampled by the
  // reflected view vector and mixed by Schlick fresnel, over a wrapped diffuse with soft edge/corner occlusion.
  const VS = `
attribute vec3 aPos; attribute vec3 aNrm; attribute vec2 aUv; attribute float aFace; attribute float aFlat;
attribute vec3 aU; attribute vec3 aV;
uniform mat3 uRot; uniform float uF, uAspect, uDist; uniform float uL[6];
varying vec3 vN; varying vec3 vView; varying vec4 vObj; varying vec4 vUvC; varying vec4 vMisc;
const vec3 KEY = vec3(-0.4001, 0.7113, 0.5779);
void main() {
  vec3 p = uRot * aPos;
  vN = uRot * aNrm;
  int fi = int(aFace + 0.5);
  float L = 0.0;
  for (int i = 0; i < 6; i++) { if (i == fi) L = uL[i]; }
  vUvC = vec4(aUv, mod(L, 6.0), floor(L / 6.0 + 0.001));
  // key-light direction expressed in this face's letter (u, v) space, for the engraved inner shadow
  vec2 luv = vec2(dot(KEY, uRot * aU), dot(KEY, uRot * aV));
  vMisc = vec4(luv, aFlat, fi == 0 ? 1.0 : 0.0);
  vObj = vec4(aPos, aFace);
  float z = p.z - uDist;
  vView = vec3(-p.x, -p.y, -z);
  gl_Position = vec4(p.x * uF / uAspect, p.y * uF, z * -1.0202 - 0.20202, -z);
}`;
  const FS = `
precision mediump float;
uniform sampler2D uTex; uniform float uGlow;
uniform vec3 uBase, uBase2, uInk, uInk2; uniform float uSpec, uShin, uPat, uInkGlow, uMetal;
varying vec3 vN; varying vec3 vView; varying vec4 vObj; varying vec4 vUvC; varying vec4 vMisc;
const vec3 KEY = vec3(-0.4001, 0.7113, 0.5779);
float glyph(vec2 uv, float bias) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
  return texture2D(uTex, (vUvC.zw + vec2(uv.x, 1.0 - uv.y)) / 6.0, bias).a;
}
float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float altFace() { return mod(floor(vObj.w + 0.5), 2.0); }   // 0 on faces 0,2,4 ; 1 on faces 1,3,5
vec3 surface(vec3 p) {
  if (uPat < 0.5) return uBase;
  if (uPat > 3.5) return altFace() > 0.5 ? uBase2 : uBase;     // two-tone team colors
  if (uPat < 1.5) {               // marble: broad veins + fine secondary veins + soft clouding
    float w = sin(p.y * 2.9 + sin(p.z * 2.3) * 1.7);
    float n = sin(p.x * 3.6 + w * 2.4 + p.z * 1.4);
    float f = sin(p.z * 4.7 - p.x * 3.3 + n * 2.6 + w * 1.9 + p.y * 1.3);
    float v = smoothstep(0.80, 1.0, abs(n)) * 0.85 + smoothstep(0.82, 1.0, abs(f)) * 0.16;
    vec3 c = mix(uBase, uBase2, v);
    return c * (0.96 + 0.04 * sin(p.x * 1.7 + p.y * 2.3 + p.z * 1.1));
  }
  if (uPat < 2.5) {               // wood grain rings + fine fibres
    float r = length(p.xz * vec2(1.0, 0.55) + vec2(0.9, 0.4)) * 6.5 + sin(p.y * 2.2) * 0.45 + sin(p.x * 11.0 + p.y * 3.0) * 0.04;
    float ring = smoothstep(0.15, 0.85, abs(fract(r) - 0.5) * 2.0);
    float fibre = sin(r * 31.0 + p.y * 9.0) * 0.5 + 0.5;
    return mix(uBase, uBase2, ring) * (0.94 + 0.06 * fibre);
  }
  vec3 neb = mix(uBase, uBase2, 0.5 + 0.5 * sin(p.x * 2.2 + p.y * 1.7 - p.z * 1.3));  // galaxy
  neb += vec3(0.10, 0.04, 0.16) * smoothstep(0.55, 1.0, sin(p.x * 3.1 - p.y * 2.4 + p.z * 2.9));
  vec3 c = fract(p * 24.0) - 0.5;
  float h = hash(floor(p * 24.0));
  float star = step(0.955, h) * smoothstep(0.34, 0.0, length(c)) * (0.6 + 4.0 * (h - 0.955));
  return neb + vec3(star);
}
// Rectangular soft box centred on direction d with half-sizes w (along t) and w2 (along b).
float box(vec3 R, vec3 d, vec3 t, float w, float w2, float s) {
  vec3 b = cross(d, t);
  float x = abs(dot(R, t)), y = abs(dot(R, b));
  return smoothstep(w + s, w - s, x) * smoothstep(w2 + s, w2 - s, y) * step(0.0, dot(R, d));
}
// Procedural studio environment (view space): floor, horizon, sky and three soft boxes.
vec3 studio(vec3 R, float s) {
  vec3 c = mix(vec3(0.09, 0.07, 0.13), vec3(0.42, 0.39, 0.52), smoothstep(-0.45, 0.12, R.y));
  c = mix(c, vec3(0.64, 0.64, 0.76), smoothstep(0.12, 0.95, R.y));
  c += vec3(4.2, 4.1, 3.9) * box(R, KEY, vec3(0.8222, 0.0, 0.5692), 0.42, 0.30, s);                 // key, front-left-top
  c += vec3(2.5, 2.5, 2.6) * box(R, vec3(0.0, 0.8638, -0.5039), vec3(1.0, 0.0, 0.0), 0.55, 0.2, s * 1.4); // overhead
  c += vec3(1.7, 1.75, 2.0) * box(R, vec3(0.9539, 0.0, -0.3), vec3(0.0, 1.0, 0.0), 0.75, 0.07, s * 0.7); // right strip
  c += vec3(1.0, 0.9, 1.15) * box(R, vec3(-0.9539, 0.0, -0.3), vec3(0.0, 1.0, 0.0), 0.6, 0.05, s * 0.7); // left strip
  c += vec3(0.95, 0.88, 0.82) * smoothstep(0.5, 0.97, dot(R, vec3(-0.8513, -0.3005, 0.4303)));         // low left bounce card
  c += vec3(0.30, 0.28, 0.36) * smoothstep(0.55, 1.0, dot(R, vec3(0.18, 0.12, 0.976)));
  return c;
}
vec3 shoulder(vec3 c) { vec3 t = max(c - 0.78, 0.0); return min(c, 0.78) + 0.22 * (1.0 - exp(-t * 4.5)); }
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(vView);
  vec2 uv = vUvC.xy;
  float front = vMisc.w;
  float onFace = smoothstep(0.985, 1.0, vMisc.z);
  // ---- engraved letter: crisp ink, soft inner shadow on the light side, lit wall opposite, groove halo ----
  float ll = length(vMisc.xy);
  vec2 dl = vMisc.xy / max(ll, 0.001);
  float depth = 0.008 + 0.02 * ll;
  float a  = smoothstep(0.12, 0.88, glyph(uv, -0.4)) * onFace;
  float aS = glyph(uv + dl * depth, 1.6) * onFace;           // blurred, toward the light
  float aL = glyph(uv - dl * depth * 0.55, -0.4) * onFace;   // sharp, away from the light
  float aW = glyph(uv, 3.2) * onFace;                        // wide blur around the glyph
  float inShade = a * (1.0 - aS);
  float inLit = a * (1.0 - aL);
  float halo = aW * (1.0 - a);
  float g = uGlow * front;
  vec3 inkBase = (uPat > 3.5 && altFace() > 0.5) ? uInk2 : uInk;
  vec3 ink = mix(inkBase, vec3(1.0, 0.62, 0.05), g);
  vec3 surf = surface(vObj.xyz);
  // ---- lighting terms ----
  float metal = uMetal * (1.0 - a);   // letters are painted, never metallic
  float lum = dot(surf, vec3(0.299, 0.587, 0.114));
  float pale = smoothstep(0.55, 0.9, lum) * (1.0 - metal) * (1.0 - a);
  float ndl = dot(N, KEY);
  float diff = max(ndl, 0.0);
  float wrap = max((ndl + 0.45) / 1.45, 0.0);
  diff = mix(diff, wrap, 0.15 + 0.3 * pale);
  float hemi = 0.5 + 0.5 * N.y;
  vec3 q = smoothstep(vec3(0.45), vec3(1.0), abs(vObj.xyz));
  float edge = clamp(q.x + q.y + q.z - 1.0, 0.0, 2.0);       // 0 face centre, ~1 edges, ~2 corners
  float ao = (1.0 - 0.13 * edge) * (1.0 - 0.18 * halo * (1.0 - uInkGlow));
  float NdV = max(dot(N, V), 0.0);
  float fres = pow(1.0 - NdV, 5.0);
  float gloss = clamp((uShin - 15.0) / 75.0, 0.0, 1.0);
  float soft = mix(0.34, 0.07, gloss);
  vec3 R = reflect(-V, N);
  vec3 env = studio(R, soft) * mix(0.55, 1.0, gloss);
  // ---- albedo with engraving ----
  vec3 base = mix(surf, ink, a);
  base *= 1.0 - 0.55 * inShade;
  vec3 dcol = base * (0.28 + 0.6 * diff + 0.24 * hemi) * ao;
  dcol += surf * vec3(1.0, 0.72, 0.5) * 0.10 * pale * (1.0 - diff);   // warm subsurface bounce
  dcol += base * vec3(0.10, 0.08, 0.07) * clamp(-N.y, 0.0, 1.0) * ao;  // warm floor bounce
  dcol += ink * inLit * (0.28 + 0.4 * diff);
  dcol *= 1.0 - metal * 0.7;
  // ---- reflections: clear coat for dielectrics, tinted mirror for metal ----
  vec3 F0 = mix(vec3(0.045), surf * 1.15, metal);
  vec3 F = F0 + (vec3(1.0) - F0) * fres * (0.25 + 0.75 * gloss);
  float coat = uSpec * (1.0 - 0.45 * a * (1.0 - metal));
  vec3 refl = env * F * coat * mix(0.7, 1.0, ao);
  refl *= mix(1.0, 1.35, metal);
  vec3 H = normalize(KEY + V);
  float hot = pow(max(dot(N, H), 0.0), uShin * 2.5) * uSpec * (1.0 - 0.7 * a) * (0.5 + 0.5 * gloss);
  vec3 col = dcol + refl + mix(vec3(1.0), surf * 1.3, metal) * hot;
  // rim light that ties the die into the purple scene
  col += vec3(0.55, 0.42, 1.0) * pow(1.0 - NdV, 3.0) * (0.13 - 0.07 * lum) * ao;
  // ink emission (neon/lava) and its glow bleeding onto the face
  col += ink * (g * 0.45 + uInkGlow + 0.18) * a;
  col += ink * halo * (uInkGlow * 0.55 + g * 0.35);
  // landing: quick shine sweep across the rolled face while the glow ramps up
  float sweep = smoothstep(0.13, 0.0, abs((uv.x + uv.y) * 0.5 - (uGlow * 1.5 - 0.25))) * front * onFace;
  col += vec3(1.0, 0.93, 0.78) * sweep * 0.55 * (1.0 - a * 0.5);
  col += ink * a * 4.0 * g * (1.0 - g) * 0.35;
  gl_FragColor = vec4(shoulder(col), 1.0);
}`;

  function compile(gl, type, src) {
    const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  }

  function rotMat(x, y) {
    const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y);
    // R = Rx(x) * Ry(y), column-major
    return new Float32Array([cy, sx * sy, -cx * sy, 0, cx, sx, sy, -sx * cy, cx * cy]);
  }

  function Die3D(container, opts) {
    opts = opts || {};
    const cv = document.createElement('canvas');
    cv.className = 'die-gl';
    let gl = null;
    try { gl = cv.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'low-power' }); } catch (e) {}
    if (!gl) return { ok: false };
    let prog, loc = {}, tex, count;
    try {
      MESH = MESH || buildMesh();
      prog = gl.createProgram();
      gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
      gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link');
      gl.useProgram(prog);
      const buf = (data, name, size) => {
        const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        const l = gl.getAttribLocation(prog, name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0);
      };
      buf(MESH.pos, 'aPos', 3); buf(MESH.nrm, 'aNrm', 3); buf(MESH.uv, 'aUv', 2); buf(MESH.face, 'aFace', 1); buf(MESH.flat, 'aFlat', 1);
      buf(MESH.tu, 'aU', 3); buf(MESH.tv, 'aV', 3);
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, MESH.idx, gl.STATIC_DRAW);
      count = MESH.idx.length;
      ['uRot', 'uF', 'uAspect', 'uDist', 'uL', 'uTex', 'uGlow', 'uBase', 'uBase2', 'uInk', 'uInk2', 'uSpec', 'uShin', 'uPat', 'uInkGlow', 'uMetal'].forEach(n => (loc[n] = gl.getUniformLocation(prog, n)));
      tex = gl.createTexture();
      gl.enable(gl.DEPTH_TEST);
      gl.clearColor(0, 0, 0, 0);
    } catch (e) { console.warn('Die3D fallback:', e.message); return { ok: false }; }

    const st = { x: 0.4, y: -0.55, glow: 0, letters: [0, 1, 2, 3, 4, 5], dirty: true, w: 0, h: 0, design: Die3D.current };
    function upload() {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasCanvas);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      st.dirty = true;
    }
    if (!atlasCanvas) buildAtlas('"Lilita One", "Arial Black", sans-serif');
    upload();
    container.appendChild(cv);
    container.classList.add('gl');
    const host = container.closest('.die-wrap, .hero-die');
    if (host) host.classList.add('gl');

    function resize() {
      const dpr = Math.min(opts.maxDpr || 2, window.devicePixelRatio || 1);
      const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
      if (w && h && (w !== st.w || h !== st.h)) { cv.width = st.w = w; cv.height = st.h = h; st.dirty = true; }
    }
    const api = {
      ok: true, canvas: cv,
      setPose(x, y) { if (x !== st.x || y !== st.y) { st.x = x; st.y = y; st.dirty = true; } },
      setDesign(d) { st.design = d; st.dirty = true; },
      setMaxDpr(d) { opts.maxDpr = d; st.dirty = true; },
      setGlow(g) { if (g !== st.glow) { st.glow = g; st.dirty = true; } },
      setFace(i, ch) { const k = Math.max(0, CHARS.indexOf(String(ch).toUpperCase())); if (st.letters[i] !== k) { st.letters[i] = k; st.dirty = true; } },
      setFaces(arr) { arr.forEach((c, i) => api.setFace(i, c)); },
      refresh: upload,
      draw(force) {
        resize();
        if (!st.dirty && !force) return;
        if (!st.w) return;
        st.dirty = false;
        gl.viewport(0, 0, st.w, st.h);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniformMatrix3fv(loc.uRot, false, rotMat(st.x, st.y));
        gl.uniform1f(loc.uF, 3.73);
        gl.uniform1f(loc.uAspect, st.w / st.h);
        gl.uniform1f(loc.uDist, 7.0);
        gl.uniform1fv(loc.uL, new Float32Array(st.letters));
        gl.uniform1f(loc.uGlow, st.glow);
        gl.uniform1i(loc.uTex, 0);
        const d = st.design || DEFAULT_DESIGN;
        gl.uniform3fv(loc.uBase, d.base); gl.uniform3fv(loc.uBase2, d.base2 || d.base); gl.uniform3fv(loc.uInk, d.ink); gl.uniform3fv(loc.uInk2, d.ink2 || d.ink);
        gl.uniform1f(loc.uSpec, d.spec == null ? 0.6 : d.spec); gl.uniform1f(loc.uShin, d.shin || 56);
        gl.uniform1f(loc.uPat, d.pat || 0); gl.uniform1f(loc.uInkGlow, d.glow || 0); gl.uniform1f(loc.uMetal, d.metal || 0);
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
      }
    };
    cv.addEventListener('webglcontextlost', e => {
      e.preventDefault(); api.ok = false;
      container.classList.remove('gl'); if (host) host.classList.remove('gl'); cv.remove();
    });
    instances.push(api);
    return api;
  }

  // Re-render the letter atlas once the display font has loaded.
  if (document.fonts && document.fonts.load) {
    document.fonts.load('100px "Lilita One"').then(() => {
      buildAtlas('"Lilita One", "Arial Black", sans-serif');
      instances.forEach(i => i.ok && i.refresh());
    }).catch(() => {});
  }
  Die3D.current = null;
  Die3D.setDesignAll = d => { Die3D.current = d; instances.forEach(i => i.ok && i.setDesign(d)); };
  window.Die3D = Die3D;
})();
