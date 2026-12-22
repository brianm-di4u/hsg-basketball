// The ink look's surfaces: a cartoon light model for anything built on MeshStandardMaterial, and the outline shell.
//
// Light falls in two flat steps with a crisp edge. A dot screen, fixed to the picture, carries light a little way
// past that edge. Shade is the surface's own colour made richer and cooler. Two rim lights stand behind every
// figure: the team's colour on one shoulder, the room's on the other. All of it is computed from the view, so it
// costs less than the physical model it replaces and looks the same on every quality tier.
/* global THREE */
import { LOOK, INK } from './look.js';

export const INK_PARS = `
uniform float uInkTime, uInkPx, uInkProj, uInkDots, uInkSteam, uInkCrowd;
uniform vec3 uInkKey, uInkKeyC, uInkShade, uInkFill, uInkBounce, uInkEnvRim, uInkSteamC, uInkDusk;
float inkLift = 0.0; // a surface can ask to stay in the light a little longer (faces)
float inkLum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// distance from the nearest dot's centre on a screen turned 45 degrees: 0 in the middle, 1 at the cell's corner
float inkCell(float size) {
  vec2 q = mat2(0.70711, -0.70711, 0.70711, 0.70711) * gl_FragCoord.xy / (size * uInkPx);
  return length(fract(q) - 0.5) * 1.41421;
}
float inkDot(float r, float size) { float aa = 0.9 / (size * uInkPx); return 1.0 - smoothstep(r - aa, r + aa, inkCell(size)); }
// x: lit or shade, with dots spilling past the edge; y: the second, brighter step
vec2 inkTone(float nl, float dots) {
  float w = max(fwidth(nl), 0.012);
  float lit = smoothstep(-w, w, nl - 0.05), hi = smoothstep(-w, w, nl - 0.62);
  float s = clamp((nl + 0.3) / 0.35, 0.0, 1.0);
  if (dots > 0.0 && s > 0.02) lit = max(lit, inkDot(s * 0.6, 5.2) * dots);
  return vec2(lit, hi);
}
// a: surface colour (linear); n, v: view space; gloss, skin, dots: 0 to 1; rim: this figure's own rim colour (0: none)
vec3 inkShade(vec3 a, vec3 n, vec3 v, float gloss, float skin, float dots, vec3 rim, float rimK) {
  vec3 l = normalize((viewMatrix * vec4(uInkKey, 0.0)).xyz), up = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  float nl = dot(n, l) + inkLift, g = inkLum(a), pxf = uInkProj / max(vViewPosition.z, 0.1) / uInkPx;
  a = mix(a, vec3(g) * vec3(1.05, 1.0, 0.94), 0.2 * skin); // painted skin sits a little quieter than cloth
  float pale = smoothstep(0.5, 0.8, g); // white cloth: the dots and the shade go quieter, or a uniform looks stained
  vec2 t = inkTone(nl, dots * uInkDots * smoothstep(20.0, 46.0, pxf) * (1.0 - 0.65 * pale)); // dots need room: a small figure keeps a clean edge
  vec3 lit = a * uInkKeyC;
  vec3 shade = max(mix(vec3(g), a, 1.3), 0.0) * uInkShade + uInkFill * (0.35 * a + 0.03);
  shade += a * uInkBounce * max(-dot(n, up) * 0.7 + 0.3, 0.0);
  shade = mix(shade, a * uInkKeyC * vec3(0.6, 0.6, 0.7), 0.4 * pale);
  vec3 c = mix(shade, lit * 0.86, t.x) + lit * 0.15 * t.y;
  // light through the skin: a warm line where it turns away
  float turn = (nl - 0.03) / 0.09; c += skin * exp(-turn * turn) * (a * vec3(0.55, 0.12, 0.04) + vec3(0.02, 0.003, 0.0));
  // one hard-edged highlight; a glossy surface gets a small bright one, cloth a broad faint one
  float sp = pow(max(dot(n, normalize(l + v)), 0.0), mix(10.0, 150.0, gloss)), sw = max(fwidth(sp), 0.02);
  c += uInkKeyC * smoothstep(0.55 - sw, 0.55 + sw, sp) * mix(gloss * gloss * (0.1 + 0.9 * a) * 0.9, vec3(1.5), smoothstep(0.5, 0.58, gloss));
  // Full Steam: the house lights go down and only the rims stay up
  c *= mix(vec3(1.0), vec3(0.16, 0.15, 0.22) + uInkSteamC * 0.06, uInkSteam);
  if (rimK > 0.0) {
    // small figures need a wider rim, or it falls under a pixel
    float e = 1.0 - clamp(dot(n, v), 0.0, 1.0), ew = max(fwidth(e), 0.02), th = mix(0.54, 0.72, smoothstep(16.0, 150.0, pxf));
    float edge = smoothstep(th - ew, th + ew, e) * (1.0 - smoothstep(0.86, 0.97, dot(n, up))); // (a flat top is not an edge)
    float kl = smoothstep(0.0, 0.3, dot(n, normalize(vec3(-0.68, 0.58, -0.42)))), kr = smoothstep(0.05, 0.35, dot(n, normalize(vec3(0.74, 0.4, -0.46))));
    kl = mix(kl, 1.0, uInkSteam * 0.8);
    c = mix(c, uInkEnvRim * (0.55 + 0.45 * a), edge * kr * rimK * (1.0 - uInkSteam) * 0.85);
    c = mix(c, rim * (1.0 + 1.6 * uInkSteam), edge * kl * rimK);
  }
  return c;
}
`;

// Swap a MeshStandardMaterial shader's lighting for the ink model. Call it last in onBeforeCompile.
// o: GLSL expressions { gloss, skin, dots, rim, rimK }; anything the material paints is already in diffuseColor.
export function inkShader(sh, o = {}) {
  Object.assign(sh.uniforms, LOOK.u, o.uniforms || {});
  sh.fragmentShader = INK_PARS + (o.pars || '') + sh.fragmentShader
    .replace('#include <lights_physical_fragment>', '').replace('#include <lights_fragment_begin>', '').replace('#include <lights_fragment_maps>', '')
    .replace('#include <aomap_fragment>', '')
    .replace('#include <lights_fragment_end>', `reflectedLight.directDiffuse = inkShade(diffuseColor.rgb${o.premul ? ' / max(diffuseColor.a, 0.004)' : ''}, normal, normalize(vViewPosition), ${o.gloss || '0.2'}, ${o.skin || '0.0'}, ${o.dots || '1.0'}, ${o.rim || 'uInkEnvRim'}, ${o.rimK || '0.0'})${o.premul ? ' * diffuseColor.a' : ''};${o.post || ''}`);
  // the varying the shader reads is declared by the standard program further down: declare it once, first
  sh.fragmentShader = 'varying vec3 vViewPosition;\n' + sh.fragmentShader.replace('varying vec3 vViewPosition;\n#include <common>', '#include <common>');
}

// Props (hoops, table, chairs, the ball): the same light on a plain material. Keeps an onBeforeCompile already set.
export function inkify(mat, o = {}) {
  const prev = Object.prototype.hasOwnProperty.call(mat, 'onBeforeCompile') ? mat.onBeforeCompile : null;
  const key = `ink|${o.gloss || ''}|${o.dots || ''}|${o.rimK || ''}|${o.key || ''}`;
  mat.onBeforeCompile = (sh, r) => { if (prev) prev(sh, r); inkShader(sh, o); };
  mat.customProgramCacheKey = () => key;
  return mat;
}

// The outline: the same mesh, turned inside out and pushed out along its normals by a width held in pixels.
// width: feet; px: [least, most] pixels at 900 lines. o.vert/o.frag: a paint shader whose cut the outline must share.
// o.thin: a GLSL factor on the width, 0 where a fold would show the line. o.normal: the GLSL normal o.vert leaves behind, if not the mesh's own; o.near: leave out anything closer than this.
export function inkHullMaterial(o = {}) {
  const mat = new THREE.MeshBasicMaterial({ color: o.color || INK, side: THREE.BackSide, fog: false });
  const px = o.px || [1.75, 4.6], width = o.width || 0.045;
  const u = { uHullW: { value: width }, uHullPx: { value: new THREE.Vector2(px[0], px[1]) }, ...(o.uniforms || {}) };
  mat.userData.u = u;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, { uInkProj: LOOK.u.uInkProj, uInkPx: LOOK.u.uInkPx });
    sh.vertexShader = 'uniform float uHullW, uInkProj, uInkPx; uniform vec2 uHullPx;\n' + (o.vert ? o.vert[0] + '\n' : '') + sh.vertexShader
      .replace('#include <begin_vertex>', o.vert ? o.vert[1] : '#include <begin_vertex>')
      .replace('#include <project_vertex>', `
        #ifdef USE_SKINNING
          vec3 hullN = objectNormal;
        #else
          vec3 hullN = ${o.normal || 'normal'};
        #endif
        vec4 mvPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition; hullN = mat3(instanceMatrix) * hullN;
        #endif
        mvPosition = modelViewMatrix * mvPosition;
        float ftPerPx = -mvPosition.z * uInkPx / uInkProj;
        mvPosition.xyz += normalize(normalMatrix * hullN) * clamp(uHullW, uHullPx.x * ftPerPx, uHullPx.y * ftPerPx)${o.thin ? ` * (${o.thin})` : ''};
        gl_Position = projectionMatrix * mvPosition;${o.near ? `
        if (length(mvPosition.xyz) < ${o.near.toFixed(1)}) gl_Position = vec4(0.0, 0.0, -9.0, 1.0);` : ''}`);
    if (o.frag) sh.fragmentShader = o.frag + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n kitCut = false; kitColor(vRest); if (kitCut) discard;');
  };
  mat.customProgramCacheKey = () => 'hull|' + (o.key || '');
  return mat;
}

// Boxes have a normal per face, so their outline would come apart at the corners: give every corner one shared normal.
export function hullGeometry(src, matrix) {
  const g = new THREE.BufferGeometry(), P = src.attributes.position.clone(), sum = new Map(), n = P.count, N = new Float32Array(n * 3);
  g.setAttribute('position', P); g.setAttribute('normal', src.attributes.normal.clone());
  g.setIndex(src.index ? [...src.index.array] : [...Array(n).keys()]);
  if (matrix) g.applyMatrix4(matrix);
  const K = g.attributes.normal, key = (i) => `${Math.round(P.getX(i) * 500)},${Math.round(P.getY(i) * 500)},${Math.round(P.getZ(i) * 500)}`;
  for (let i = 0; i < n; i++) { const k = key(i), v = sum.get(k) || [0, 0, 0]; v[0] += K.getX(i); v[1] += K.getY(i); v[2] += K.getZ(i); sum.set(k, v); }
  for (let i = 0; i < n; i++) { const v = sum.get(key(i)), l = Math.hypot(...v) || 1; N.set([v[0] / l, v[1] / l, v[2] / l], i * 3); }
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  return g;
}
// one outline mesh for a group's still, solid parts (skips glass, instanced and moving pieces)
export function inkLines(root, o = {}) {
  root.updateMatrixWorld(true);
  const list = [];
  root.traverse((m) => { if (m.isMesh && !m.isInstancedMesh && !m.userData.dyn && m.geometry.attributes.normal && ![].concat(m.material).some((x) => x.isMeshPhysicalMaterial)) list.push(hullGeometry(m.geometry, m.matrixWorld)); });
  const mesh = new THREE.Mesh(THREE.mergeGeometries(list, false), inkHullMaterial({ key: 'prop', px: [1.3, 3.4], ...o }));
  for (const g of list) g.dispose();
  mesh.userData.dyn = true;
  return mesh;
}

// Painted scenery: brushed variation over flat colour, for surfaces lit by a baked lightmap (venue-hq.js) or by the court.
export const INK_BRUSH = `
float inkHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float inkNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(inkHash(i), inkHash(i + vec3(1, 0, 0)), f.x), mix(inkHash(i + vec3(0, 1, 0)), inkHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(inkHash(i + vec3(0, 0, 1)), inkHash(i + vec3(1, 0, 1)), f.x), mix(inkHash(i + vec3(0, 1, 1)), inkHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// broad patches with shorter strokes over them; lighter ones drift warm, darker ones cool
vec3 inkBrush(vec3 c, vec3 w, float k) {
  float v = (inkNoise(w * 0.21) - 0.5) * 1.1 + (inkNoise(vec3(w.x * 1.7, w.y * 0.5, w.z * 1.7) + 9.0) - 0.5) * 0.5;
  return c * (1.0 + v * k) * mix(vec3(1.0), v > 0.0 ? vec3(1.05, 1.0, 0.94) : vec3(0.94, 0.98, 1.07), k);
}
`;
export function inkPaint(mat, o = {}) {
  const prev = Object.prototype.hasOwnProperty.call(mat, 'onBeforeCompile') ? mat.onBeforeCompile : null, gain = LOOK.preset.shellGain;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    Object.assign(sh.uniforms, LOOK.u, { uInkGain: { value: gain } });
    sh.vertexShader = 'varying vec3 vInkW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vInkW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'uniform float uInkGain, uInkSteam; uniform vec3 uInkShade, uInkSteamC, uInkDusk; varying vec3 vInkW;\n' + INK_BRUSH + sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>\n diffuseColor.rgb = inkBrush(diffuseColor.rgb, vInkW, ${(o.brush ?? 0.28).toFixed(2)});
        diffuseColor.rgb = mix(diffuseColor.rgb, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) * uInkDusk, ${(o.dusk ?? 0.3).toFixed(2)});`)
      // the baked light settles into soft steps, and what it leaves dark takes the shade colour
      .replace('#include <aomap_fragment>', `{
        float k = max(dot(reflectedLight.indirectDiffuse, vec3(0.3333)), 0.001), q = k * 4.0;
        float st = mix(k, (floor(q) + smoothstep(0.3, 0.7, fract(q))) / 4.0, 0.45);
        reflectedLight.indirectDiffuse *= uInkGain * max(st, k * 0.6) / k * mix(uInkShade * 1.9, vec3(1.0), smoothstep(0.08, 0.7, k));
        reflectedLight.indirectDiffuse += uInkShade * ${(o.floor ?? 0).toFixed(2)} * (1.0 - smoothstep(0.0, 0.25, k)); // (walls the bake left black)
        reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(0.1, 0.1, 0.17) + uInkSteamC * 0.05, uInkSteam);
      }`);
  };
  mat.customProgramCacheKey = () => `paint|${o.brush ?? ''}|${o.dusk ?? ''}|${o.floor ?? ''}|${o.key || ''}`;
  return mat;
}
