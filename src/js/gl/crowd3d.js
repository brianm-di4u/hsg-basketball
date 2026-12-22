// The 3D crowd, benches and coaches: low-poly bodies (art-src/blender/crowd/build_fans.py, streamed in the HQ
// "crowd" package) drawn as one instanced mesh per body build and level of detail, animated on the GPU.
//
// The crowd clips (crowd-clips.js) are baked once into a bone texture: one row per frame, four texels (a matrix)
// per bone. Each fan's vertex shader picks its row from its kind (seated fan, standing fan, cheer squad, bench
// player, coach), its phase and the last make: the scoring side stands and cheers in a ripple out from the
// basket, then sits again; some of the other side hold their heads. Shirt, trousers or shorts, sleeves, skin,
// hair and shoes are painted per pixel from each vertex's body part and rest-pose position, per fan.
// Replaces the photo billboards when the package is in; the billboards stay as the fallback.
/* global THREE */
import { CROWD_CLIPS, CROWD_FPS } from './crowd-clips.js';
import { inkOn } from './look.js';
import { inkShader, inkify, inkHullMaterial } from './ink-material.js';

const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'clavicle_L', 'clavicle_R', 'upperarm_L', 'upperarm_R', 'forearm_L', 'forearm_R',
  'hand_L', 'hand_R', 'thigh_L', 'thigh_R', 'shin_L', 'shin_R', 'foot_L', 'foot_R'];
export const C3 = { bodies: null, clipTable: null };

// ---------------------------------------------------------------- baking
const smooth = (t) => t * t * (3 - 2 * t);
function clipFrames(clip) { return Math.round(clip.dur * CROWD_FPS) + (clip.loop ? 0 : 1); }
function samplePose(clip, t, outQ) {
  const ks = clip.keys;
  let i = 0; while (i < ks.length - 2 && ks[i + 1][0] <= t) i++;
  const A = ks[i], B = ks[Math.min(ks.length - 1, i + 1)];
  const u = B[0] > A[0] ? smooth(Math.max(0, Math.min(1, (t - A[0]) / (B[0] - A[0])))) : 0;
  const e = new THREE.Euler(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
  for (const n of BONES) {
    const a = A[1][n], b = B[1][n];
    qa.identity(); qb.identity();
    if (a) qa.setFromEuler(e.set(a[0], a[1], a[2], 'YXZ'));
    if (b) qb.setFromEuler(e.set(b[0], b[1], b[2], 'YXZ'));
    outQ[n] = (outQ[n] || new THREE.Quaternion()).copy(qa).slerp(qb, u);
  }
  return (A[2] || 0) + ((B[2] || 0) - (A[2] || 0)) * u;
}

// one body build: its rig, both detail levels, a bone texture per detail level (their skins may order joints differently)
function bakeBody(gltf, id) {
  const rig = gltf.scene.getObjectByName('FanRig' + id);
  if (!rig) throw new Error('fans.glb: missing FanRig' + id);
  rig.removeFromParent(); rig.position.set(0, 0, 0); rig.quaternion.identity(); rig.scale.set(1, 1, 1);
  rig.traverse((o) => { const m = o.name.match(/^(.*)_(\d+)$/); if (m && BONES.includes(m[1])) o.name = m[1]; });
  rig.updateMatrixWorld(true);
  const rigQInv = rig.getWorldQuaternion(new THREE.Quaternion()).invert();
  const B = {};
  for (const n of BONES) {
    const b = rig.getObjectByName(n);
    const model = b.getWorldQuaternion(new THREE.Quaternion()).premultiply(rigQInv);
    B[n] = { b, rest: b.quaternion.clone(), model, inv: model.clone().invert() };
  }
  const hb = B.hips.b, hipRest = hb.position.clone();
  const toParent = new THREE.Matrix4().copy(hb.parent.matrixWorld).invert().multiply(rig.matrixWorld);
  const hipUp = new THREE.Vector3(0, 1, 0).transformDirection(toParent).multiplyScalar(1 / new THREE.Vector3().setFromMatrixScale(toParent).x);
  const meshes = [];
  rig.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
  let meta = null; try { meta = rig.userData.hsg ? JSON.parse(rig.userData.hsg) : null; } catch (e) { meta = null; }
  const lods = [];
  for (const lod of [0, 1, 2]) {
    const mesh = meshes.find((m) => m.name.startsWith(`Fan${id}${lod}`)) || meshes[lod];
    const sk = mesh.skeleton, nb = sk.bones.length;
    const rows = CROWD_CLIPS.reduce((n, c) => n + clipFrames(c), 0);
    const data = new Float32Array(nb * 4 * rows * 4);
    const q = {}, tq = new THREE.Quaternion(), m4 = new THREE.Matrix4();
    let row = 0;
    for (const clip of CROWD_CLIPS) {
      const nf = clipFrames(clip);
      for (let f = 0; f < nf; f++, row++) {
        const dy = samplePose(clip, f / CROWD_FPS, q);
        for (const n of BONES) { const b = B[n]; tq.copy(q[n]).premultiply(b.inv).multiply(b.model); b.b.quaternion.copy(b.rest).multiply(tq); }
        hb.position.copy(hipRest).addScaledVector(hipUp, dy);
        rig.updateMatrixWorld(true);
        for (let i = 0; i < nb; i++) {
          m4.multiplyMatrices(sk.bones[i].matrixWorld, sk.boneInverses[i]);
          m4.premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix);
          data.set(m4.elements, (row * nb * 4 + i * 4) * 4);
        }
      }
    }
    const tex = new THREE.DataTexture(data, nb * 4, rows, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true; tex.userData.keep = true;
    // where the hands are, for props (the cheer squad's pom-poms): bone index and the point in bind space
    const hands = {};
    for (const side of ['L', 'R']) {
      const name = 'middle_01_' + side.toLowerCase(), bi = sk.bones.findIndex((b) => b.name === name || b.name === 'hand_' + side);
      const bk = sk.bones.findIndex((b) => b.name === name) >= 0 ? sk.bones.findIndex((b) => b.name === name) : bi;
      if (bk >= 0) hands[side] = { i: bk, rest: null };
    }
    lods.push({ geo: mesh.geometry, tex, nb, data, hands, mesh });
  }
  for (const n of BONES) B[n].b.quaternion.copy(B[n].rest);
  hb.position.copy(hipRest);
  rig.updateMatrixWorld(true);
  for (const L of lods) for (const h of Object.values(L.hands)) {
    h.rest = new THREE.Vector3().setFromMatrixPosition(L.mesh.skeleton.bones[h.i].matrixWorld).applyMatrix4(L.mesh.bindMatrixInverse);
  }
  return { lods, meta };
}

export function initCrowd3d(gltf) {
  C3.bodies = { M: bakeBody(gltf, 'M'), F: bakeBody(gltf, 'F') };
  let row = 0;
  C3.clipTable = CROWD_CLIPS.map((c) => { const n = clipFrames(c), v = new THREE.Vector3(row, n, c.loop ? 1 : 0); row += n; return v; });
}
export const crowd3dReady = () => !!C3.bodies;

// ---------------------------------------------------------------- shading
const VERT_HEAD = `
attribute vec4 color; attribute vec4 skinIndex; attribute vec4 skinWeight;
attribute vec4 aMix; attribute vec3 aShirt; attribute vec3 aPants; attribute vec3 aSkin; attribute vec3 aHair; attribute vec4 aStyle;
uniform sampler2D tBones; uniform vec3 uClip[${CROWD_CLIPS.length}];
uniform float uTime, uCheerT, uCheerTeam, uExcite, uBasketX;
varying vec3 vRest; varying vec4 vPart; varying vec3 vShirt; varying vec3 vPants; varying vec3 vSkin; varying vec3 vHair; varying vec4 vStyle; varying float vLit;
mat4 boneAt(float row, float i) {
  ivec2 b = ivec2(int(i + 0.5) * 4, int(row + 0.5));
  return mat4(texelFetch(tBones, b, 0), texelFetch(tBones, b + ivec2(1, 0), 0), texelFetch(tBones, b + ivec2(2, 0), 0), texelFetch(tBones, b + ivec2(3, 0), 0));
}
float clipRow(int c, float t) {
  vec3 k = uClip[c];
  float f = floor(max(t, 0.0) * ${CROWD_FPS.toFixed(1)});
  f = k.z > 0.5 ? mod(f, k.y) : min(f, k.y - 1.0);
  return k.x + f;
}
// kinds: 0 seated fan, 1 standing fan, 2 cheer squad, 3 bench player, 4 coach
// (one return at the end: with a return in every branch the D3D compiler warned that the result might be unset)
float pickRow() {
  float kind = aMix.x, ph = aMix.y, team = aMix.z;
  float t = uTime * (0.88 + 0.24 * fract(ph * 5.31)) + ph * 7.0; // each fan their own tempo: no row in lockstep
  bool mine = uCheerTeam < -0.5 || abs(team - uCheerTeam) < 0.5;
  // a make ripples out from the basket: the nearest fans are up first
  float e = uCheerT - (abs(instanceMatrix[3].x - uBasketX) * 0.012 + ph * 0.3);
  float L = 2.4 + ph * 1.6;
  int c = 9; float ct = t;
  if (kind < 0.5 || (kind > 2.5 && kind < 3.5)) {
    float w = fract(ph * 7.13);
    if (e >= 0.0 && e < L + 0.5 && mine && (kind > 2.5 || ph < 0.85)) {
      if (e < 0.5) { c = 2; ct = e; }
      else if (e < L) { c = 3; ct = e - 0.5 + ph; }
      else { c = 4; ct = e - L; }
    }
    else if (e >= 0.0 && e < 2.6 && !mine && ph > 0.55) { c = 5; ct = e + ph; }
    // (a bench mostly sits and watches: a third of it claps, so six team-mates never move as one)
    else if (uExcite > 0.45 && fract(ph * 3.7) < (kind > 2.5 ? 0.33 : 0.5)) c = 1;
    // seated idle: hands on the knees, leaning in, sitting back, or turned to a neighbour
    else if (w < 0.3) c = 10;
    else if (w < 0.55) c = 11;
    else if (w < 0.72) c = 12;
    else c = 0;
  } else if (kind < 1.5) {
    float v = fract(ph * 9.17);
    if (e >= 0.0 && e < L && mine) { c = 3; ct = e + ph; }
    else if (uExcite > 0.45 && ph < 0.5) c = 7;
    // standing idle: weight shifts, arms folded, or a slow clap
    else if (v < 0.3) c = 9;
    else if (v < 0.45) { c = 7; ct = t * 0.6; }
    else c = 6;
  } else if (kind < 2.5) { c = 8; ct = t * (e >= 0.0 && e < L ? 1.4 : 1.0); }
  else if (e >= 0.0 && e < 2.2 && mine) { c = 7; ct = e; }
  return clipRow(c, ct);
}
`;
const VERT_SKIN = `
  float row = pickRow();
  mat4 skm = skinWeight.x * boneAt(row, skinIndex.x) + skinWeight.y * boneAt(row, skinIndex.y) + skinWeight.z * boneAt(row, skinIndex.z) + skinWeight.w * boneAt(row, skinIndex.w);
  vec3 objectNormal = normalize((skm * vec4(normal, 0.0)).xyz);
  vLit = aMix.x > 2.5 ? 1.0 : 0.0; // the benches and coaches sit in the court's own light
  vRest = position; vPart = vec4(color.rgb, aMix.w); vShirt = aShirt; vPants = aPants; vSkin = aSkin; vHair = aHair; vStyle = aStyle;
`;
const FRAG_HEAD = `
uniform vec3 uHeadC, uEye; uniform float uDim; varying float vLit;
varying vec3 vRest; varying vec4 vPart; varying vec3 vShirt; varying vec3 vPants; varying vec3 vSkin; varying vec3 vHair; varying vec4 vStyle;
// style: x sleeves (0 vest, 1 tee, 2 long), y legs (0 shorts, 1 trousers), z hair (0 short, 1 long, 2 bald, 3 cap), w shoes (0 dark, 1 white)
// vPart: arm, leg, head flags (blended across a triangle; each cut at 0.5). Clothes are cut by rest-pose height.
// vPart.w: the top's cut. 0 plain, 1 a chest band, 2 a jacket with pale sleeves, 3 an open zip over a white tee, 4 hoops, 5 a team shirt with a number block
vec3 topColor(vec3 p, bool arm) {
  float k = floor(vPart.w + 0.5), ax = abs(p.x); vec3 pale = mix(vShirt, vec3(0.86, 0.84, 0.78), 0.86), c = vShirt;
  if (k > 0.5 && k < 1.5) { if (!arm && p.y > 1.2 && p.y < 1.29) c = pale; }
  else if (k > 1.5 && k < 2.5) { if (arm) c = pale; }
  else if (k > 2.5 && k < 3.5) { if (!arm && p.z > 0.0 && ax < 0.018 + 0.06 * smoothstep(1.1, 1.5, p.y)) c = vec3(0.82, 0.8, 0.76); }
  else if (k > 3.5 && k < 4.5) { if (fract(p.y * 7.0) < 0.42) c = pale; }
  else if (k > 4.5) { if (!arm && ax < 0.075 && p.y > 1.18 && p.y < 1.34) c = pale; }
  return c;
}
vec3 fanColor(vec3 p) {
  float h = p.y, ax = abs(p.x);
  bool head = vPart.b > 0.5 && vPart.b >= max(vPart.r, vPart.g), arm = !head && vPart.r > 0.5, leg = !head && !arm && vPart.g > 0.5;
  if (leg && h > 0.97) leg = false; // the hips belong to the shirt's hem line, cut level all the way round
  // a round collar: higher at the back and sides, a scoop at the front
  float collar = uHeadC.y - 0.2 - 0.075 * smoothstep(0.0, 0.09, p.z) * (1.0 - smoothstep(0.045, 0.085, ax));
  vec3 c = vShirt; // one return at the end, as pickRow: a return in every branch drew an HLSL "might be unset" warning
  if (head || (!arm && !leg && h > collar)) {
    if (h < collar) c = vStyle.x < 0.5 ? vSkin : vShirt;              // the shirt's collar on the neck
    else {
      vec3 d = p - uHeadC;
      float back = clamp((0.04 - d.z) / 0.12, 0.0, 1.0);
      float part = fract(vHair.r * 91.7 + vShirt.g * 37.3 + vPants.b * 17.1) - 0.5; // each has a hairline of their own: it slants from a parting and drops at the temples
      float line = 0.054 + part * (0.02 + d.x * 0.7) - 0.11 * back - 0.055 * smoothstep(0.04, 0.072, abs(d.x)) * (1.0 - back);
      float st = vStyle.z;
      bool hit = false;
      if (st > 2.5) { if (d.y > 0.035 - 0.03 * back) { c = vShirt * 0.8; hit = true; } }
      else if (st < 1.5 && length(d) < 0.2) {
        bool ear = abs(d.x) > 0.07 && d.y < 0.02 && back < 0.75;
        if (d.y > line && !ear) { c = vHair; hit = true; }
        else if (st > 0.5 && back > 0.45 && d.y > -0.16) { c = vHair; hit = true; } // long hair down the back
      }
      if (!hit) {
        vec2 e = vec2(ax - uEye.x, h - uEye.y);
        c = (p.z > uEye.z - 0.02 && dot(e, e) < 0.00011) ? vec3(0.03) : vSkin;
        if (p.z > uEye.z - 0.03 && abs(e.x) < 0.019 && abs(e.y - 0.027) < 0.0042) c = mix(vSkin, vHair, 0.85);   // brows and a mouth: a face, up close
        if (p.z > uEye.z - 0.015 && ax < 0.019 && abs(e.y + 0.061 - 0.06 * ax) < 0.0036) c = vSkin * vec3(0.5, 0.36, 0.36);
      }
    }
  }
  else if (arm) c = (vStyle.x > 1.5 && h > 1.06) || (vStyle.x > 0.5 && vStyle.x < 1.5 && h > 1.33) ? topColor(p, true) : vSkin;
  else if (leg) {
    if (h < 0.11) c = vStyle.w > 0.5 ? vec3(0.82) : vec3(0.06);  // shoes
    else if (vStyle.y > 0.5 || h > 0.6) c = vPants;                // trousers, or shorts to the knee
    else c = h < 0.26 ? vec3(0.85) : vSkin;                         // socks, bare shins
  }
  else if (h < 0.97) c = vPants;
  else if (vStyle.x < 0.5 && ax > 0.15 && h > 1.36) c = vSkin;      // a vest: bare shoulders
  else c = topColor(p, false);
  return c;
}
`;
function fanMaterial(body, lod, U) {
  // two-sided: the holes the stripped clothing shells leave at the neck and armholes show the shirt's inside
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, side: THREE.DoubleSide });
  const meta = body.meta || {};
  const u = { tBones: { value: body.lods[lod].tex }, uClip: { value: C3.clipTable }, uHeadC: { value: new THREE.Vector3(...(meta.headCenter || [0, 1.74, 0.03])) },
    uEye: { value: new THREE.Vector3(...(meta.eye || [0.032, 1.74, 0.1])) }, ...U };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = VERT_HEAD + sh.vertexShader
      .replace('#include <beginnormal_vertex>', VERT_SKIN)
      .replace('#include <begin_vertex>', 'vec3 transformed = (skm * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = FRAG_HEAD + sh.fragmentShader
      // (never a fan at the lens: a replay camera can sit right behind a bench)
      .replace('#include <color_fragment>', '#include <color_fragment>\n if (length(vViewPosition) < 14.0) discard;\n diffuseColor.rgb = fanColor(vRest) * uDim' + (inkOn() ? ' * (1.0 + 0.7 * vLit)' : '') + ';');
    // (the stands stay a step darker than the court, with a thin room-coloured rim so heads part from the row behind, and one dusk tint holds them together)
    if (inkOn()) inkShader(sh, { gloss: '0.1', dots: '0.7', rim: 'uInkEnvRim * uDim * (0.55 - 0.42 * uInkSteam)', rimK: '0.4', post: ' reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, inkLum(reflectedLight.directDiffuse) * uInkDusk, uInkCrowd * (1.0 - 0.6 * vLit));' });
  };
  mat.customProgramCacheKey = () => (inkOn() ? 'fan3dink' : 'fan3d');
  return mat;
}

// the outline of the people nearest the court: the same skinning, turned inside out
function fanLines(body, lod, U) {
  const u = { tBones: { value: body.lods[lod].tex }, uClip: { value: C3.clipTable }, ...U };
  return inkHullMaterial({ key: 'fan', uniforms: u, vert: [VERT_HEAD, VERT_SKIN + 'vec3 transformed = (skm * vec4(position, 1.0)).xyz;'], normal: 'objectNormal', near: 14, px: [0.9, 2.6] });
}

// ---------------------------------------------------------------- the crowd
const lin = (hex) => new THREE.Color(hex);
const SKINS = ['#E9C3A6', '#C99B7E', '#9E6E54', '#7A513C', '#5A3A2B', '#432A1F'];
const HAIRS = ['#1A1410', '#2B1D14', '#4A3222', '#7A5A3A', '#B89A62', '#8A8A88', '#6B2F1A'];
const PANTS = ['#2F3E58', '#3B4E6B', '#1C1D22', '#8C7A5C', '#55585E', '#2F3E58'];
function rngOf(seed) { let s = seed % 2147483647 || 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }

// a pom-pom: strands standing out all round from a dark heart, each darker at the root (one shape for every hand)
function pomGeometry(strands = 64) {
  const pos = [], nor = [], col = [], d = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3();
  for (let i = 0; i < strands; i++) {
    const y = 1 - (2 * i + 1) / strands, a = i * 2.39996, r = Math.sqrt(1 - y * y), out = 0.3 + 0.07 * Math.sin(i * 7.3), w = 0.055;
    d.set(Math.cos(a) * r, y, Math.sin(a) * r); up.set(Math.sin(i * 3.1), Math.cos(i * 5.7), Math.sin(i * 1.9)); s.crossVectors(d, up).normalize();
    for (const [q, k, c] of [[0.05, -w * 0.6, 0.35], [0.05, w * 0.6, 0.35], [out, w, 1], [0.05, -w * 0.6, 0.35], [out, w, 1], [out * 0.93, -w, 0.85]]) { pos.push(d.x * q + s.x * k, d.y * q + s.y * k, d.z * q + s.z * k); nor.push(d.x, d.y, d.z); col.push(c, c, c); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
// seats: [{ f: [x, y, z, rot], k: kind, team, tint, row, shirt?, pants?, style? }]; opts: { tier, palette, girls, seed }
export function buildCrowd3d(seats, opts) {
  const rng = rngOf(opts.seed || 11);
  const U = { uTime: { value: 0 }, uCheerT: { value: -99 }, uCheerTeam: { value: -1 }, uExcite: { value: 0 }, uBasketX: { value: 0 }, uDim: { value: opts.dim ?? 0.6 } };
  const medium = opts.tier !== 'high';
  const groups = {};
  for (const st of seats) {
    if (!st.f) continue;
    const kind = st.k ?? 0;
    // phones: every other spectator (benches, coaches and the cheer squad always)
    // (and the arena's high tiers, far and dim, thinner still)
    if (medium && kind < 2 && rng() < (st.f[1] > 25 ? 0.65 : 0.4)) continue;
    const build = kind === 2 ? 'F' : kind >= 3 ? (opts.girls && !(kind === 4 && rng() < 0.5) ? 'F' : 'M') : rng() < 0.5 ? 'M' : 'F';
    // detail by distance: the first rows and the courtside people full, the middle rows lighter, the far rows and
    // upper tiers lightest
    const far = Math.hypot(st.f[0] * 0.5, st.f[2], st.f[1] * 2);
    const lod = kind >= 2 ? (medium ? 1 : 0) : far > (medium ? 28 : inkOn() && opts.arena ? 50 : 55) ? 2 : medium || far > (inkOn() && opts.arena ? 31 : 36) ? 1 : 0; // (the arena seats twice the crowd, and its first rows are drawn twice for their outlines)
    // (ink) outlines on the benches, coaches and cheer squad only: the stands stay flat and quiet, so the players and the ball own the ink line
    const line = inkOn() && opts.tier !== 'low' && kind >= 2;
    const key = build + lod + (line ? 'L' : '');
    (groups[key] || (groups[key] = { build, lod, line, list: [] })).list.push(st);
  }
  const g = new THREE.Group();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3();
  let count = 0;
  const cheer = []; // the cheer squad, for their pom-poms
  for (const grp of Object.values(groups)) {
    const body = C3.bodies[grp.build], n = grp.list.length;
    const geo = new THREE.BufferGeometry();
    const src = body.lods[grp.lod].geo;
    for (const a of ['position', 'normal', 'skinIndex', 'skinWeight', 'color']) if (src.attributes[a]) geo.setAttribute(a, src.attributes[a]);
    geo.setIndex(src.index);
    const mix = new Float32Array(n * 4), sty = new Float32Array(n * 4), sh = new Float32Array(n * 3), pa = new Float32Array(n * 3), sk = new Float32Array(n * 3), ha = new Float32Array(n * 3);
    const mesh = new THREE.InstancedMesh(geo, fanMaterial(body, grp.lod, U), n);
    grp.list.forEach((st, i) => {
      const kind = st.k ?? 0, female = grp.build === 'F';
      const ht = kind === 3 ? 6.0 + rng() * 0.6 : kind === 2 ? 5.3 + rng() * 0.3 : (female ? 5.1 : 5.5) + rng() * 0.7;
      const sc = ht / 1.86;
      P.set(st.f[0], st.f[1], st.f[2]); q.setFromAxisAngle(Y, st.f[3] + (rng() - 0.5) * (kind < 2 ? 0.35 : 0.1)); s.setScalar(sc);
      if (inkOn()) { const wide = 0.93 + ((i * 0.618034 + kind * 0.31) % 1) * (kind < 2 ? 0.26 : 0.12); s.x *= wide; s.z *= wide; } // slim to stocky
      mesh.setMatrixAt(i, m.compose(P, q, s));
      const pick = (i * 0.754878 + 0.37) % 1;
      mix.set([kind, rng(), st.team ?? 0, !inkOn() ? 0 : st.pat ?? (kind >= 2 ? 0 : pick < 0.4 ? 0 : pick < 0.53 ? 1 : pick < 0.66 ? 2 : pick < 0.8 ? 3 : pick < 0.88 ? 4 : 5)], i * 4);
      if (kind === 2) cheer.push({ m: m.clone(), ph: mix[i * 4 + 1], body, lod: grp.lod, color: st.tint || new THREE.Color('#D4AF37') });
      const shirt = st.shirt || st.tint || opts.palette[Math.floor(rng() * opts.palette.length)];
      const j = 0.9 + rng() * 0.2;
      sh.set([shirt.r * j, shirt.g * j, shirt.b * j], i * 3);
      const pants = st.pants || lin(PANTS[Math.floor(rng() * PANTS.length)]);
      pa.set([pants.r, pants.g, pants.b], i * 3);
      const skin = lin(SKINS[Math.floor(rng() * SKINS.length)]); sk.set([skin.r, skin.g, skin.b], i * 3);
      const hair = lin(HAIRS[Math.floor(rng() * (kind >= 2 ? 5 : HAIRS.length))]); ha.set([hair.r, hair.g, hair.b], i * 3);
      const style = st.style || [rng() < 0.12 ? 0 : rng() < 0.65 ? 1 : 2, rng() < 0.85 ? 1 : 0, female ? (rng() < 0.7 ? 1 : rng() < 0.6 ? 0 : 3) : (rng() < 0.65 ? 0 : rng() < 0.6 ? 3 : 2), rng() < 0.5 ? 1 : 0];
      sty.set(style, i * 4);
    });
    geo.setAttribute('aMix', new THREE.InstancedBufferAttribute(mix, 4));
    geo.setAttribute('aStyle', new THREE.InstancedBufferAttribute(sty, 4));
    geo.setAttribute('aShirt', new THREE.InstancedBufferAttribute(sh, 3));
    geo.setAttribute('aPants', new THREE.InstancedBufferAttribute(pa, 3));
    geo.setAttribute('aSkin', new THREE.InstancedBufferAttribute(sk, 3));
    geo.setAttribute('aHair', new THREE.InstancedBufferAttribute(ha, 3));
    mesh.frustumCulled = false; mesh.receiveShadow = true;
    mesh.userData.dyn = true;
    g.add(mesh);
    if (grp.line) { const l = new THREE.InstancedMesh(geo, fanLines(body, grp.lod, U), n); l.instanceMatrix = mesh.instanceMatrix; l.frustumCulled = false; l.userData.dyn = true; g.add(l); }
    count += n;
  }
  // pom-poms: one sphere per hand, in the squad's colour, a little metallic
  let poms = null;
  if (cheer.length) {
    poms = new THREE.InstancedMesh(inkOn() ? pomGeometry() : new THREE.IcosahedronGeometry(0.34, 0), new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.35, flatShading: true, vertexColors: inkOn(), side: inkOn() ? THREE.DoubleSide : THREE.FrontSide }), cheer.length * 2);
    // (a near-black school colour shakes gold poms: black ones vanish against the crowd)
    const gold = new THREE.Color('#D4AF37');
    cheer.forEach((c, i) => { const col = c.color.r + c.color.g + c.color.b < 0.12 ? gold : c.color; poms.setColorAt(i * 2, col); poms.setColorAt(i * 2 + 1, col); });
    poms.frustumCulled = false; poms.userData.dyn = true; g.add(poms);
    // like the fans, never at the lens
    if (inkOn()) poms.material.flatShading = false;
    poms.material.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n if (length(vViewPosition) < 14.0) discard;'); };
  }
  const clipRow = (c, t) => { const k = C3.clipTable[c], f = Math.floor(Math.max(t, 0) * CROWD_FPS); return k.x + (k.z > 0.5 ? ((f % k.y) + k.y) % k.y : Math.min(f, k.y - 1)); };
  const v = new THREE.Vector3(), sm = new THREE.Matrix4(), pm4 = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1), qI = new THREE.Quaternion();
  return {
    g, count, U,
    // cheerAt: seconds since the last make (or null), team: the scoring team (-1: everyone), basketX: its rim (world x)
    update(time, cheerAge, team, excite, basketX) {
      U.uTime.value = time; U.uCheerT.value = cheerAge == null ? -99 : cheerAge; U.uCheerTeam.value = team; U.uExcite.value = excite; U.uBasketX.value = basketX;
      if (!poms) return;
      // the same row the vertex shader picks for the cheer squad (kind 2)
      cheer.forEach((c, i) => {
        const ph = c.ph, t = time * (0.88 + 0.24 * ((ph * 5.31) % 1)) + ph * 7.0;
        const e = (cheerAge == null ? -99 : cheerAge) - (Math.abs(c.m.elements[12] - basketX) * 0.012 + ph * 0.3), L = 2.4 + ph * 1.6;
        const row = clipRow(8, t * (e >= 0 && e < L ? 1.4 : 1.0));
        const lod = c.body.lods[c.lod];
        ['L', 'R'].forEach((side, k) => {
          const h = lod.hands[side];
          if (!h || !h.rest) { poms.setMatrixAt(i * 2 + k, pm4.makeScale(0, 0, 0)); return; }
          sm.fromArray(lod.data, (row * lod.nb * 4 + h.i * 4) * 4);
          v.copy(h.rest).applyMatrix4(sm).applyMatrix4(c.m);
          poms.setMatrixAt(i * 2 + k, pm4.compose(v, qI, one));
        });
      });
      poms.instanceMatrix.needsUpdate = true;
    },
  };
}
