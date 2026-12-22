// 3D players: the Blender rig (assets/players.js, two builds), a kit shader that colors skin, jersey, shorts,
// socks and shoes from the rest-pose position, hair and numbers parented to bones, and procedural poses driven
// by the sim's actions. Display only: nothing here feeds back into the rules.
/* global THREE */
import { COURT } from '../court.js';
import { mix, makePose, blendPose, MASKS } from './anim-mixer.js';
import { solveLegs, reachArm } from './ik.js';
import { LOOK, inkOn, rimColor } from './look.js';
import { inkShader, inkify, inkHullMaterial } from './ink-material.js';

const TAU = Math.PI * 2;
const MODEL_H = 1.86; // rest height of the Blender bodies, metres
const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'clavicle_L', 'clavicle_R', 'upperarm_L', 'upperarm_R', 'forearm_L', 'forearm_R',
  'hand_L', 'hand_R', 'thigh_L', 'thigh_R', 'shin_L', 'shin_R', 'foot_L', 'foot_R'];

const P3 = { builds: null, hq: false, meta: {}, numTex: new Map(), hairGeo: new Map(), tmpQ: null, tmpE: null, tmpV: null };

// gltf: the lite mannequins (core) or, once streamed in, the HQ MPFB bodies (hq = true)
export function initPlayers(gltf, hq = false) {
  P3.tmpQ = new THREE.Quaternion(); P3.tmpE = new THREE.Euler(0, 0, 0, 'YXZ'); P3.tmpV = new THREE.Vector3();
  P3.builds = {}; P3.hq = hq; P3.meta = {};
  for (const id of ['M', 'F']) {
    const rig = gltf.scene.getObjectByName('Rig' + id);
    if (!rig) throw new Error('players.glb: missing Rig' + id);
    rig.position.set(0, 0, 0);
    // GLTFLoader makes duplicate node names unique (hand_L_1, …); both rigs share one bone naming
    rig.traverse((o) => { const m = o.name.match(/^(.*)_(\d+)$/); if (m && (BONES.includes(m[1]) || /^(thumb|index|middle|ring|pinky)_0\d_[lr]$/.test(m[1]))) o.name = m[1]; });
    P3.builds[id] = rig;
    // where the HQ rig hangs its numbers and hair (written by art-src/blender/players/build_bodies_hq.py)
    try { P3.meta[id] = rig.userData.hsg ? JSON.parse(rig.userData.hsg) : null; } catch (e) { P3.meta[id] = null; }
  }
}

// ---------------------------------------------------------------- kit shader
const KIT_VERT = ['varying vec3 vRest;', '#include <begin_vertex>\n vRest = position;'];
const KIT_FRAG = `
varying vec3 vRest;
uniform vec3 uSkin, uJersey, uTrim, uShorts, uSock, uShoe, uHair, uStripe;
uniform float uChest, uLight, uRef, uHairMix, uBand;
float kitRough; bool kitCut;
vec3 kitColor(vec3 p) {
  float h = p.y, ax = abs(p.x);
  vec3 c = uSkin; // one exit through the bottom of the loop: with a return in every branch the D3D compiler warned that the result might be unset
  kitRough = 0.5;
  do {
  if (h > 1.6) {
    // hair painted on the scalp: the hairline sits high at the brow, drops over the ears and low at the nape
    float back = smoothstep(0.07, -0.07, p.z);
    float hl = 1.792 - 0.118 * back - 0.02 * smoothstep(0.05, 0.09, ax) * (1.0 - back);
    if (uBand > 0.5 && abs(h - hl + 0.004) < 0.014) { kitRough = 0.9; { c = uTrim; break; } } // headband
    if (uHairMix > 0.0 && h > hl) { kitRough = 0.9; { c = mix(uSkin, uHair, uHairMix); break; } }
    // eyes, brows, nose shade and mouth
    vec2 e = vec2((ax - 0.036) / 0.011, (h - 1.722) / 0.0065);
    if (p.z > 0.05 && dot(e, e) < 1.0) { kitRough = 0.2; { c = dot(e, e) < 0.6 ? vec3(0.04, 0.03, 0.03) : mix(uSkin, vec3(0.8, 0.78, 0.75), 0.4); break; } }
    if (p.z > 0.045 && h > 1.741 && h < 1.75 && ax > 0.018 && ax < 0.054) { c = mix(uSkin, uHair, 0.9); break; }
    if (p.z > 0.07 && h > 1.664 && h < 1.669 && ax < 0.02) { c = uSkin * 0.55; break; }
    { c = uSkin; break; }
  }
  if (h < 0.118) { kitRough = 0.38; { c = h < 0.038 ? vec3(0.9, 0.89, 0.86) : (h < 0.05 ? uStripe : uShoe); break; } }
  if (uRef > 0.5 && h < 1.062 && ax < 0.27) { kitRough = 0.7; { c = vec3(0.025); break; } }          // official: black slacks
  if (h < 0.30 && ax < 0.2) { kitRough = 0.85; { c = (h > 0.255 && h < 0.276) ? uStripe : uSock; break; } }
  if (h >= 0.585 && h < 1.062 && ax < 0.27) {
    kitRough = 0.78;
    if (h < 0.628 || h > 1.022) { c = uTrim; break; }
    if (h < 0.96 && ax - 0.1 > 0.058 - (0.96 - h) * 0.03) { c = uStripe; break; }
    { c = uShorts; break; }
  }
  if (h >= 1.062 && h < 1.565) {
    float lim = h < 1.34 ? uChest + 0.03 : uChest + 0.03 - (h - 1.34) * 0.5;
    if (ax < lim) {
      kitRough = 0.8;
      float neck = p.z > 0.0 ? 1.535 - max(0.0, 0.082 - ax) * 1.5 : 1.53 - max(0.0, 0.07 - ax) * 0.4;
      if (h > neck) { c = uSkin; break; }
      if (h > neck - 0.016 || ax > lim - 0.018) { c = uTrim; break; }
      if (uRef > 0.5) { c = mod(floor((p.x + 0.4) * 24.0), 2.0) < 1.0 ? vec3(0.02) : vec3(0.9); break; } // official's stripes
      { c = uJersey; break; }
    }
  }
  } while (false);
  return c;
}
`;

// HQ bodies: every face carries a zone code (colour r = zone / 16); g = distance to a garment's open edge (x10 m),
// b = how far a shorts vertex faces outward. Piping, panels and the shorts' waistband come out crisp and curved.
// uBuild: this player's own build (metres of girth, jaw width, nose length), so no two bodies share one silhouette
const KIT3_VERT = ['attribute vec4 color; varying vec3 vRest; varying vec3 vZone; uniform vec3 uBuild; uniform vec3 uEye;', `#include <begin_vertex>
 vRest = position; vZone = color.rgb;
 { float y = position.y, hand = smoothstep(0.33, 0.38, abs(position.x));
   transformed += normal * uBuild.x * smoothstep(0.1, 0.17, y) * (1.0 - smoothstep(1.5, 1.6, y)) * (1.0 - 0.8 * hand);
   transformed.x *= 1.0 + uBuild.y * smoothstep(1.6, 1.66, y) * (1.0 - smoothstep(1.7, 1.76, y));
   vec3 nd = (position - vec3(0.0, uEye.y - 0.036, uEye.z + 0.012)) * vec3(1.7, 1.0, 1.0);
   transformed.z += uBuild.z * exp(-dot(nd, nd) / 0.0004); }`];
const KIT3_FRAG = `
varying vec3 vRest; varying vec3 vZone;
uniform vec3 uSkin, uJersey, uTrim, uShorts, uSock, uShoe, uHair, uStripe;
uniform float uRef, uHairMix, uBand;
uniform vec4 uHead; uniform vec3 uEye, uMouth, uHand, uBrow; uniform float uSmile; uniform vec2 uLid;
uniform sampler2D uNum; uniform vec3 uNumAt; // the number, printed on the cloth: x 1 when on, yz its height front and back
uniform float uHairLo;                      // how far the hairline comes down the forehead
uniform float uEdge;                        // width of the ink line along every edge of cloth
float kitRough; bool kitCut; // kitCut: the pixel is outside the garment; a discard inside the function left its return value unset (an HLSL warning on D3D)
// painted hair: a hairline high at the brow, dropping toward the nape; clear of the ears
bool scalp(vec3 p) {
  vec3 d = p - uHead.xyz;
  float back = clamp((0.04 - d.z) / 0.12, 0.0, 1.0);                    // 0 at the brow, 1 at the back
  float line = 0.046 - uHairLo * (1.0 - back) - 0.11 * back - 0.044 * smoothstep(0.046, 0.073, abs(d.x)) * (1.0 - back);
  bool ear = abs(d.x) > 0.072 && d.y < 0.015 && back < 0.75;
  return d.y > line && !ear && length(d) < 0.2;
}
vec3 kitColor(vec3 p) {
  float z = floor(vZone.r * 16.0 + 0.5), h = p.y;
  kitRough = 0.62;
  vec2 nq = vec2(p.z > 0.0 ? p.x : -p.x, h - (p.z > 0.0 ? uNumAt.y : uNumAt.z)) / 0.27;
  vec4 nt = texture2D(uNum, clamp(nq + 0.5, 0.0, 1.0)) * uNumAt.x * step(max(abs(nq.x), abs(nq.y)), 0.49); // sampled here, outside every branch
  vec3 kc = uSkin * vec3(0.86, 0.72, 0.7); // the lips; one exit through the bottom of the loop (a return in every branch drew an HLSL warning)
  do {
#ifdef INK_FACE
  // drawn eyes: an open almond with a heavy lid line, the same from any distance (the modelled lids sit half shut)
  if ((z < 0.5 || (z > 8.5 && z < 12.5)) && p.z > uEye.z - 0.016 && abs(h - uEye.y) < 0.02) {
    float ex = (abs(p.x) - uEye.x) / 0.0158, ey = h - uEye.y - uLid.y * (abs(p.x) - uEye.x), k = 1.0 - ex * ex;
    if (k > 0.0) {
      float hi = 0.0092 * uLid.x * sqrt(k), lo = -0.0066 * k;
      if (ey < hi && ey > lo) {
        vec2 ir = vec2(abs(p.x) - uEye.x, ey - 0.0012); float rr = length(ir);
        if (length(vec2(p.x - sign(p.x) * uEye.x + 0.0021, ey - 0.0036)) < 0.0015) { kc = vec3(1.0); break; }
        if (rr < 0.0034) { kc = vec3(0.01); break; }
        if (rr < 0.0066) { kc = uHair * 0.4 + vec3(0.055, 0.03, 0.015); break; }
        kc = vec3(0.86, 0.84, 0.8); break;
      }
      if (ey >= hi && ey < hi + 0.0032) { kc = uSkin * 0.1; break; }
    }
  }
    // a drawn mouth when he is glad: an ink crescent with the teeth showing (over the skin and the modelled lips)
    if ((z < 0.5 || (z > 12.5 && z < 13.5 && uRef < 0.5)) && uSmile > 0.05 && p.z > uMouth.z - 0.03) {
      float sx = p.x / (0.017 + 0.011 * uSmile), sy = h - uMouth.y + 0.0325, q2 = sx * sx, open = 0.0098 * smoothstep(0.5, 1.0, uSmile);
      if (q2 < 1.0) {
        float top = 0.0085 * uSmile * q2, low = top - open * (1.0 - q2);
        if (sy < top - 0.0009 && sy > low + 0.0009 && open > 0.002) { kc = sy < low + 0.0028 ? vec3(0.32, 0.08, 0.08) : vec3(0.88, 0.86, 0.82); break; }
        if (sy < top + 0.0014 && sy > low - 0.0014) { kc = uSkin * 0.12; break; }
      }
    }
#endif
  if (z < 0.5 && h > uHead.y - 0.09) {
    if (uHairMix > 0.0 && scalp(p)) {
      vec3 d = p - uHead.xyz; float back = clamp((0.04 - d.z) / 0.12, 0.0, 1.0);
      float line = 0.046 - uHairLo * (1.0 - back) - 0.11 * back - 0.044 * smoothstep(0.046, 0.073, abs(d.x)) * (1.0 - back);
      if (uBand > 0.5 && d.y - line < 0.016) { kitRough = 0.9; { kc = uStripe; break; } }        // headband
      kitRough = 0.9; { kc = mix(uSkin, uHair, uHairMix); break; }
    }
    // brows: a soft arch over each eye, thicker toward the nose
    float bx = (abs(p.x) - uEye.x) / 0.022;
    vec2 e = vec2(abs(p.x) - uEye.x, h - uEye.y - 0.03 + uBrow.x * bx * bx - uBrow.y * bx);
    if (p.z > uEye.z - 0.02 && abs(e.x) < 0.024 && abs(e.y) < uBrow.z + 0.0025 * clamp(-e.x / 0.02, 0.0, 1.0)) { kitRough = 0.9; { kc = mix(uSkin, uHair, 0.92); break; } }
    // upper lid line, and lips with a small colour shift
    vec2 le = vec2(abs(p.x) - uEye.x, h - uEye.y);
    if (p.z > uEye.z - 0.012 && abs(le.x) < 0.017 && le.y > 0.0095 - 0.012 * le.x * le.x / 0.0003 && le.y < 0.0125 - 0.012 * le.x * le.x / 0.0003) { kc = uSkin * 0.35; break; }
    vec2 m = vec2(p.x / (0.02 + 0.006 * uSmile), 0.0); m.y = (h - uMouth.y + 0.031 + 0.003 * uSmile - 0.0085 * uSmile * m.x * m.x) / 0.0062; // (MakeHuman's mouth joint sits at the upper lip line)
    if (p.z > uMouth.z - 0.02 && dot(m, m) < 1.0) { kc = uSkin * vec3(0.78, 0.6, 0.6) + vec3(0.03, 0.0, 0.01); break; }
  }
  if (z < 0.5 || (z > 13.5 && uRef > 0.5)) {
    float ax0 = abs(p.x);
    if (h < 0.3 && ax0 < 0.22) {                                    // socks, painted to a smooth top, tucked into the shoe
      kitRough = 0.85;
      if (uRef > 0.5) { kc = vec3(0.025); break; }
      { kc = (h > 0.255 && h < 0.275) ? uStripe : uSock; break; }
    }
    if (uRef < 0.5) { float wd = length(vec3(ax0, h, p.z) - uHand); if (wd > 0.034 && wd < 0.085 && h > uHand.y - 0.004 && h < uHand.y + 0.11) { kitRough = 0.85; { kc = uStripe; break; } } }
    if (uRef > 0.5 && h > 0.1 && h < 1.12 && ax0 < 0.27) { kitRough = 0.7; { kc = vec3(0.025); break; } }                // officials: slacks
    // and a full striped shirt over the tank's bare shoulders and chest: short sleeves to the elbow, a black crew neck
    if (uRef > 0.5 && h > 1.0 && h < 1.585 && ax0 < 0.34 && !(ax0 > 0.19 && h < 1.24)) {
      kitRough = 0.75;
      if (h > 1.552 && ax0 < 0.1) { kc = vec3(0.02); break; }
      if (ax0 > 0.19 && h < 1.29) { kc = vec3(0.02); break; }                // the sleeve hem
      { kc = mod(floor(p.x * 17.0 + 0.5), 2.0) < 1.0 ? vec3(0.02) : vec3(0.9); break; }
    }
    kitRough = 0.48;
    { kc = uSkin * vec3(1.0, 0.985, 1.0) + vec3(0.0, 0.002, 0.012); break; }
  }
  if (z < 1.5 || (z > 2.5 && z < 3.5)) {                         // jersey or shorts
    kitRough = 0.8;
    bool shorts = z > 2.5;
    if (shorts && uRef > 0.5) { kitCut = true; { kc = uSkin; break; } } // officials wear slacks: the body's legs underneath are painted black
    float ax = abs(p.x), front = p.z > 0.0 ? 1.0 : 0.0;
    // the garment's edges as smooth curves of the rest pose (y up, +z forward): distance inside the edge, metres
    float d;
    if (shorts) d = min(1.065 - h, h - 0.56);
    else {
      // (art-src/blender/players/refine_bodies.py cuts the mesh along the same curves: change both together)
      float f = smoothstep(-0.02, 0.02, p.z), sl = mix(14.0, 44.0, f) * ax;
      float neck = (mix(1.535 + 7.0 * ax * ax, 1.44 + 22.0 * ax * ax, f) - h) / sqrt(1.0 + sl * sl);  // a scoop in front, a shallow curve behind
      float arm = 0.155 + 0.07 * (1.0 - smoothstep(1.3, 1.385, h)) - ax;                              // wide straps, an armhole down to the ribs
      d = min(min(neck, arm), h - 0.985);
    }
    if (d < 0.0) { kitCut = true; { kc = uSkin; break; } }                   // outside the garment: the body shows
    if (d < uEdge) { kc = uTrim * 0.1; break; }
    if (d < 0.017) { kc = uTrim; break; }                                     // piping on every edge
    if (shorts && vZone.b > 0.78) { kc = uStripe; break; }                 // outer side panels
    if (uRef > 0.5 && !shorts) { kc = mod(floor(p.x * 17.0 + 0.5), 2.0) < 1.0 ? vec3(0.02) : vec3(0.9); break; }
    if (uRef > 0.5) { kc = vec3(0.025); break; }
    { kc = shorts ? uShorts : uJersey * (1.0 - nt.a) + nt.rgb; break; }
  }
  if (z < 2.5 || z > 13.5) { kc = uStripe; break; }                        // trim, wristbands
  if (z < 4.5) { kc = uStripe; break; }
  if (z < 5.5) { kitRough = 0.85; { kc = uRef > 0.5 ? vec3(0.025) : uSock; break; } }
  if (z < 7.5) {
    if (h < 0.018) { kitRough = 0.7; { kc = vec3(0.12); break; } }                       // outsole
    if (h < 0.034) { kitRough = 0.5; { kc = vec3(0.9, 0.89, 0.86); break; } }           // midsole
    kitRough = 0.4;
    if (h < 0.034 + uEdge) { kc = vec3(0.02); break; }                                  // where the upper meets the sole
    if (uRef > 0.5) { kc = vec3(0.02); break; }
    if (vZone.b > 0.75) { kc = uStripe; break; }                                         // the heel tab and side panel
    if (vZone.b > 0.25) { kc = mod(h * 95.0, 1.0) < 0.42 ? vec3(0.9, 0.89, 0.86) : uShoe * 0.55 + uStripe * 0.2; break; } // laces over the tongue
    { kc = uShoe; break; }
  }
  if (z < 8.5) {
    if (uHairMix > 0.0 && !scalp(p)) { kitCut = true; { kc = uSkin; break; } }                     // the cap's edge is the painted hairline
    if (uBand > 0.5 && h < uHead.y + 0.04 && h > uHead.y + 0.02) { kitRough = 0.9; { kc = uStripe; break; } }
    kitRough = 0.7; { kc = mix(uSkin, uHair, uHairMix) * (0.9 + 0.25 * smoothstep(0.6, 1.0, sin((h - uHead.y) * 160.0))); break; }
  }
  if (z < 11.5) {
    vec3 c = vec3(sign(p.x) * uEye.x, uEye.y, uEye.z - 0.012);
    vec3 n = normalize(p - c);
    float d = n.z;                                                  // 1 looking straight ahead
    kitRough = 0.05;
    if (dot(n, normalize(vec3(-0.35 * sign(p.x), 0.4, 1.0))) > 0.9965) { kc = vec3(1.6); break; }  // catchlight
    if (d > 0.982) { kc = vec3(0.008); break; }                              // pupil
    if (d > 0.9) { kc = mix(uHair * 0.5 + vec3(0.07, 0.04, 0.02), vec3(0.02), smoothstep(0.915, 0.9, d)); break; } // iris, darker ring
    kitRough = 0.15; { kc = vec3(0.86, 0.84, 0.8); break; }                // eye white
  }
  if (z < 12.5) { kitRough = 0.9; { kc = mix(uSkin, uHair, 0.92); break; } } // brows
  } while (false);
  return kc;
}
`;

function kitMaterial() {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0 });
  const u = {
    uSkin: { value: new THREE.Color() }, uJersey: { value: new THREE.Color() }, uTrim: { value: new THREE.Color() }, uShorts: { value: new THREE.Color() },
    uSock: { value: new THREE.Color() }, uShoe: { value: new THREE.Color() }, uHair: { value: new THREE.Color() }, uStripe: { value: new THREE.Color() },
    uChest: { value: 0.19 }, uLight: { value: 0 }, uRef: { value: 0 }, uHairMix: { value: 1 }, uBand: { value: 0 },
    uHead: { value: new THREE.Vector4(0, 1.77, 0.03, 0.12) }, uEye: { value: new THREE.Vector3(0.032, 1.76, 0.1) },
    uMouth: { value: new THREE.Vector3(0, 1.69, 0.1) }, uHand: { value: new THREE.Vector3(0.4, 0.95, 0) }, uBrow: { value: new THREE.Vector3(0.0028, 0.0018, 0.0042) }, uSmile: { value: 0 }, uLid: { value: new THREE.Vector2(1, 0) },
    uBuild: { value: new THREE.Vector3() }, uNum: { value: null }, uNumAt: { value: new THREE.Vector3(0, 1.33, 1.35) }, uEdge: { value: inkOn() ? 0.0035 : 0 }, uHairLo: { value: 0 },
  };
  mat.userData.u = u;
  const hq = P3.hq, V = hq ? KIT3_VERT : KIT_VERT;
  if (inkOn()) {
    // the ink look: the same painted kit under the cartoon light, the team's colour on the rim, no dots on the face
    u.uRim = { value: new THREE.Color() }; u.uRimK = { value: 1 };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = V[0] + '\n' + sh.vertexShader.replace('#include <begin_vertex>', V[1]);
      sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        kitCut = false; diffuseColor.rgb = kitColor(vRest); if (kitCut) discard;
        float inkSkin = 1.0 - smoothstep(0.004, 0.02, distance(diffuseColor.rgb, uSkin));
        float inkFace = smoothstep(${hq ? 'uHead.y - 0.13, uHead.y - 0.1' : '1.58, 1.62'}, vRest.y);
        inkLift = inkFace * inkSkin * ${hq ? '(0.26 + 0.4 * smoothstep(0.006, 0.012, abs(vRest.x)) * (1.0 - smoothstep(0.046, 0.062, abs(vRest.x))) * smoothstep(uMouth.y - 0.02, uMouth.y - 0.005, vRest.y) * (1.0 - smoothstep(uEye.y - 0.022, uEye.y - 0.008, vRest.y)) * step(uEye.z - 0.03, vRest.z))' : '0.2'}${hq ? ' + 0.34 * (1.0 - smoothstep(0.05, 0.12, abs(vRest.x))) * smoothstep(0.66, 0.74, vRest.y) * (1.0 - smoothstep(0.96, 1.04, vRest.y)) * smoothstep(-0.02, 0.03, vRest.z)' : ''};`); // (cheeks and eye sockets stay in the light: small patches of shade there read as bruises)
      inkShader(sh, { pars: '#define INK_FACE\nuniform vec3 uRim; uniform float uRimK;\n' + (hq ? KIT3_FRAG : KIT_FRAG), gloss: '(1.0 - kitRough)', skin: 'inkSkin', dots: '(1.0 - inkFace)', rim: 'uRim', rimK: 'uRimK' });
    };
    mat.customProgramCacheKey = () => (hq ? 'kit3ink' : 'kit2ink');
    return mat;
  }
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = V[0] + '\n' + sh.vertexShader.replace('#include <begin_vertex>', V[1]);
    sh.fragmentShader = (hq ? KIT3_FRAG : KIT_FRAG) + sh.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n kitCut = false; diffuseColor.rgb = kitColor(vRest); if (kitCut) discard;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = kitRough;')
      // fill so dark skin keeps its modelling, plus a cool back light that rims the shoulders, heads and arms
      // (view space: from behind the players and above), which separates them from the floor and the crowd
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        { vec3 V = normalize(vViewPosition);
          float fr = pow(1.0 - saturate(dot(normal, V)), 2.5);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * (0.3 + fr * 0.45); // fill, so the shadow side of dark skin keeps its features
          float rim = pow(1.0 - saturate(dot(normal, V)), 3.0) * saturate(dot(normal, normalize(vec3(0.3, 0.6, -0.75))) + 0.3);
          // gated by the light this point receives (none for a body in the unlit apron), tinted by the surface and
          // capped, so a dark kit gets a cool edge and never a white glow
          float lit = clamp(dot(reflectedLight.directDiffuse, vec3(0.333)) / max(0.03, dot(diffuseColor.rgb, vec3(0.333))) * 0.6, 0.0, 1.0);
          reflectedLight.directSpecular += min(vec3(0.62, 0.72, 1.0) * rim * 1.6 * lit * (0.35 + 0.65 * diffuseColor.rgb), vec3(0.3)); }`);
  };
  mat.customProgramCacheKey = () => (hq ? 'kit3' : 'kit2');
  return mat;
}

// Color.set() already converts sRGB hex to linear (three's color management); converting again crushed dark skin to black
const col = (c, hex) => c.set(hex);
// skin and hair: the roster's tones were authored against that crushed look, so keep each player's family by
// setting halfway between the hex and its linear value (deep tones stay deep, never black)
const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
// skin takes its true color (each player keeps the same tone; deep tones stay lit and modelled); hair goes half
// way, so dark hair stays dark and grey reads as grey-black
const _srgb = { r: 0, g: 0, b: 0 };
const colLook = (c, hex, w = 0) => { new THREE.Color(hex).getRGB(_srgb, THREE.SRGBColorSpace); const k = (v) => v * (1 - w) + lin(v) * w; c.setRGB(k(_srgb.r), k(_srgb.g), k(_srgb.b), THREE.SRGBColorSpace); return c; };

const SKIN3 = { '#F1C9A5': '#E9C3A6', '#E0AC86': '#C99B7E', '#C68863': '#9E6E54', '#A86B45': '#7A513C', '#7D4A2A': '#5A3A2B', '#5A3420': '#432A1F' };
function setKit(pm, kit, look) {
  const u = pm.mat.userData.u;
  if (inkOn()) { colLook(u.uSkin.value, look.skin, 0); rimColor(kit, u.uRim.value).multiplyScalar(1.25); u.uRimK.value = kit.ref ? 0.35 : 1; }
  else if (pm.hq) colLook(u.uSkin.value, SKIN3[String(look.skin).toUpperCase()] || look.skin, 0); else colLook(u.uSkin.value, look.skin, 0.3); colLook(u.uHair.value, look.hairC, 0.5);
  col(u.uJersey.value, kit.jersey); col(u.uShorts.value, kit.shorts); col(u.uTrim.value, kit.trim);
  col(u.uStripe.value, kit.light ? kit.trim : kit.band || kit.trim);
  col(u.uSock.value, kit.light ? '#F4F1EA' : '#F4F1EA');
  col(u.uShoe.value, kit.light ? '#F4F1EA' : '#1B1B1F');
  u.uChest.value = pm.build === 'F' ? 0.18 : 0.21;
  u.uRef.value = kit.ref ? 1 : 0;
  u.uHairMix.value = look.hair === 'buzz' ? 0.72 : 1;
  u.uBand.value = look.band && !inkOn() ? 1 : 0; // (ink: a real band over the hair, dressPlayer)
  u.uHairLo.value = inkOn() ? hairLow(pm) : 0;
  if (pm.meta) {
    const c = pm.meta.headCenter; u.uHead.value.set(c[0], c[1], c[2], pm.meta.headRadius);
    if (pm.meta.eye) u.uEye.value.set(...pm.meta.eye);
    if (pm.meta.mouth) u.uMouth.value.set(...pm.meta.mouth);
    if (pm.meta.hand) u.uHand.value.set(...pm.meta.hand);
    // each character's own brows: arch, tilt toward the nose and weight from a stable hash of who they are
    const hsh = [...String(look.id || look.skin + look.hair + look.hairC)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
    const f = (k) => ((hsh >>> k) & 255) / 255;
    u.uBrow.value.set(0.0016 + 0.0026 * f(0), -0.0005 + 0.0032 * f(8), 0.0034 + 0.0018 * f(16));
    u.uLid.value.set(0.8 + 0.3 * f(4), -0.1 + 0.3 * f(12)); // how open the eyes are, and how they slant
    // and their own build: lean guards to broad centres, a narrow or square jaw, a shorter or longer nose
    const big = (look.height || 0) >= 76 ? 0.004 : 0; // the tall ones carry more
    u.uBuild.value.set((pm.build === 'F' ? -0.004 : -0.005) + 0.012 * f(4) + big, -0.06 + 0.13 * f(12), -0.004 + 0.009 * f(20));
  }
}

// ---------------------------------------------------------------- numbers and hair
function numberTexture(num, fg, edge) {
  const k = `${num}|${fg}|${edge}`;
  if (P3.numTex.has(k)) return P3.numTex.get(k);
  // 256 px (sharp in the menus' close camera); premultiplied alpha, so the filtered edge never darkens to a halo
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const c = cv.getContext('2d');
  c.font = '900 184px "Arial Black", Impact, system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  const s = String(num);
  c.save(); c.translate(128, 136); if (s.length > 1) c.scale(0.86, 1);
  c.lineJoin = 'round'; c.lineWidth = 22; if (edge) { c.strokeStyle = edge; c.strokeText(s, 0, 0); }
  c.fillStyle = fg; c.fillText(s, 0, 0);
  c.restore();
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.premultiplyAlpha = true;
  P3.numTex.set(k, t);
  return t;
}

// Hair meshes in head-centred model space (metres). Head centre ≈ (0, 1.73, 0), radius ≈ 0.1.
// Hair volume on top of the painted scalp, per style (model space, metres; head centre ≈ (0, 1.73, 0)).
// Short styles need none; a null result means no mesh.
// Every shape is one closed loft: rings of points, wrapped round, so the ink outline has no seam to open.
function loft(rows, cols, at) {
  const pos = [], idx = [];
  for (let i = 0; i <= rows; i++) for (let k = 0; k < cols; k++) pos.push(...at(i / rows, (k / cols) * TAU));
  for (let i = 0; i < rows; i++) for (let k = 0; k < cols; k++) { const a = i * cols + k, b = i * cols + (k + 1) % cols, c = a + cols, d = b + cols; idx.push(a, b, c, b, d, c); }
  let vol = 0; // signed volume: turn the faces outward whichever way the rings ran
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3], oy = 1.75;
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [pos[a], pos[a + 1] - oy, pos[a + 2], pos[b], pos[b + 1] - oy, pos[b + 2], pos[c], pos[c + 1] - oy, pos[c + 2]];
    vol += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  if (vol < 0) for (let t = 0; t < idx.length; t += 3) { const q = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = q; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// (the ink look brings the hairline down a little, further on the girls' teams: a high one read as a shaved head)
const hairLow = (pm) => (pm.build === 'F' ? 0.013 : 0.005);
const lump = (x, y, z, f) => Math.sin(x * f) * Math.sin(y * f + 1.3) * Math.sin(z * f + 0.6);
// hair over the skull: `grow` metres at the crown, thinning to nothing at the hairline; `bump` and `f` give it curl
const hairCap = (grow, bump, f, rows = 12, cols = 22, low = 0, comb = 0) => loft(rows, cols, (u, a) => {
  const e = Math.PI * (0.5 - u * 0.72), cy = Math.sin(e), ch = Math.cos(e), x = Math.sin(a) * ch, z = Math.cos(a) * ch;
  const px = x * 0.077, py = cy * 0.084, pz = z * 0.097, back = Math.max(0, Math.min(1, (0.04 - pz) / 0.12));
  const line = 0.048 - low * (1 - back) - 0.1 * back - 0.026 * smooth(Math.max(0, Math.min(1, (Math.abs(px) - 0.045) / 0.028))) * (1 - back);
  const t = Math.max(0, Math.min(1, (py - line) / 0.035)), k = t > 0 ? grow * smooth(t) + bump * lump(px, py, pz, f) * t + comb * Math.sin(px * 260) * smooth(t) : -0.012;
  return [px + x * k, 1.73 + py + cy * k, pz + z * k - 0.004];
});
const hairBall = (r, x, y, z, bump, f, sy = 1) => loft(9, 14, (u, a) => {
  const e = Math.PI * (0.5 - u), n = [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)], q = r + bump * lump(n[0] * r, n[1] * r, n[2] * r, f);
  return [x + n[0] * q, y + n[1] * q * sy, z + n[2] * q];
});
// a strand along a path of [x, y, z, radius]; `beads` pinches it into a braid
function hairStrand(path, cols = 8, beads = 0, rows = 12) {
  return loft(rows, cols, (u, a) => {
    const t = Math.min(u * (path.length - 1), path.length - 1.0001), i = Math.floor(t), g = t - i, A = path[i], B = path[i + 1];
    const c = [0, 1, 2, 3].map((k) => A[k] + (B[k] - A[k]) * g), d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L = Math.hypot(...d) || 1;
    const r = u === 0 || u === 1 ? 0.0005 : c[3] * (beads ? 0.78 + 0.32 * Math.abs(Math.sin(u * Math.PI * beads)) : 1);
    // side = x-ish, up = side × direction: good enough for hair that falls mostly down and back
    const s = Math.abs(d[0]) > 0.9 * L ? [0, 0, 1] : [1, 0, 0], w = [(s[1] * d[2] - s[2] * d[1]) / L, (s[2] * d[0] - s[0] * d[2]) / L, (s[0] * d[1] - s[1] * d[0]) / L];
    return [0, 1, 2].map((k) => c[k] + (s[k] * Math.cos(a) + w[k] * Math.sin(a)) * r);
  });
}
// a headband: a flat loop over the hairline, lower at the back
const bandGeometry = () => P3.bandGeo || (P3.bandGeo = loft(5, 32, (u, a) => {
  const s = Math.sin(a), c = Math.cos(a), y = 1.762 + 0.012 * c, o = [0, 1, 1, 1, 1, 0][Math.round(u * 5)], h = [0.017, 0.015, 0.006, -0.006, -0.015, -0.017][Math.round(u * 5)];
  const out = 0.007 * o + 0.007 * (1 - c) + 0.017 * s * s; return [s * (0.08 + out), y + h, c * (0.1 + out) - 0.004]; // (looser at the back, over the hair)
}));
function hairGeometry(style, low = 0) {
  const id = style + low;
  if (P3.hairGeo.has(id)) return P3.hairGeo.get(id);
  const parts = [], tail = [], tie = (y, z, r) => parts.push(hairBall(r, 0, y, z, 0, 1, 0.6));
  let pivot = style === 'pony' ? [0, 1.81, -0.1] : [0, 1.775, -0.04];
  const inked = low > 0 && { // fuller shapes for the ink look: each style shows from the front, not only from behind
    pony() { parts.push(hairCap(0.02, 0, 1, 14, 40, low, 0.0022)); tie(1.838, -0.088, 0.027); pivot = [0, 1.838, -0.088];
      tail.push(hairStrand([[0, 1.838, -0.088, 0.018], [0.004, 1.868, -0.125, 0.03], [0.012, 1.848, -0.172, 0.038], [0.02, 1.77, -0.2, 0.039], [0.026, 1.68, -0.2, 0.034], [0.028, 1.6, -0.185, 0.022], [0.027, 1.55, -0.172, 0.003]], 12, 0, 18)); },
    bun() { parts.push(hairCap(0.018, 0, 1, 14, 40, low, 0.0022)); tie(1.862, -0.03, 0.046); parts.push(hairBall(0.064, 0, 1.912, -0.036, 0.007, 85, 0.86)); },
    puffs() { parts.push(hairCap(0.016, 0, 1, 14, 40, low, 0.0022)); for (const x of [-1, 1]) parts.push(hairBall(0.072, x * 0.086, 1.852, -0.03, 0.017, 90)); },
    braids() { parts.push(hairCap(0.019, 0, 1, 14, 40, low, 0.0034));
      for (const [a, y] of [[-1.72, 1.57], [-1.25, 1.55], [-0.75, 1.53], [-0.25, 1.52], [0.25, 1.52], [0.75, 1.53], [1.25, 1.55], [1.72, 1.57]]) {
        const x = Math.sin(a), z = -Math.cos(a);
        tail.push(hairStrand([[x * 0.074, 1.782, z * 0.088, 0.014], [x * 0.095, 1.72, z * 0.115, 0.0175], [x * 0.1, 1.64, z * 0.124, 0.0165], [x * 0.098, y, z * 0.126, 0.012]], 6, 6, 14));
      } },
  }[style];
  if (inked) inked(); else switch (style) {
    case 'short': parts.push(hairCap(0.017, 0.006, 95, 12, 22, low)); break;
    case 'band': parts.push(hairCap(0.024, 0.013, 120, 14, 28, low)); break;               // short twists
    case 'high': parts.push(loft(7, 22, (u, a) => {                                  // a flat top with rounded corners
      const P = [[0.074, 1.765], [0.081, 1.8], [0.086, 1.84], [0.088, 1.875], [0.083, 1.893], [0.066, 1.902], [0.03, 1.904], [0.0005, 1.904]], [r, y] = P[Math.round(u * 7)];
      const s = Math.sin(a), c = Math.cos(a), q = 1 / (Math.abs(s) ** 3 + Math.abs(c) ** 3) ** (1 / 3);
      return [s * q * r * 0.94, y + 0.004 * c, c * q * r * 1.04 - 0.012];
    })); break;
    case 'curl': parts.push(hairCap(0.044, 0.02, 78, 16, 30, low)); break;
    case 'puffs': parts.push(hairCap(0.009, 0, 1)); for (const x of [-1, 1]) parts.push(hairBall(0.064, x * 0.088, 1.832, -0.035, 0.016, 95)); break;
    case 'pony': parts.push(hairCap(0.01, 0, 1)); tie(1.805, -0.108, 0.03);
      tail.push(hairStrand([[0, 1.81, -0.1, 0.02], [0, 1.815, -0.15, 0.036], [0, 1.76, -0.19, 0.043], [0, 1.68, -0.195, 0.038], [0, 1.6, -0.175, 0.026], [0, 1.555, -0.16, 0.004]], 10)); break;
    case 'bun': parts.push(hairCap(0.01, 0, 1)); tie(1.822, -0.062, 0.04); parts.push(hairBall(0.055, 0, 1.862, -0.075, 0.006, 85, 0.88)); break;
    case 'braids': parts.push(hairCap(0.012, 0.004, 150));
      for (const [a, y] of [[-1.25, 1.6], [-0.75, 1.575], [-0.25, 1.565], [0.25, 1.565], [0.75, 1.575], [1.25, 1.6]]) {
        const x = Math.sin(a), z = -Math.cos(a);
        tail.push(hairStrand([[x * 0.07, 1.775, z * 0.085, 0.013], [x * 0.088, 1.72, z * 0.112, 0.0155], [x * 0.092, 1.65, z * 0.12, 0.0145], [x * 0.09, y, z * 0.122, 0.011]], 6, 6, 14));
      } break;
    default: break;
  }
  const g = parts.length ? mergeGeos(parts) : null;
  // what hangs swings from its own pivot (updatePlayer): a ponytail from its tie, braids from the crown
  if (g && tail.length) { const at = pivot; g.userData.tail = { at, g: mergeGeos(tail).translate(-at[0], -at[1], -at[2]) }; }
  P3.hairGeo.set(id, g);
  return g;
}
function mergeGeos(list) {
  // tiny merge (positions + normals + index) to keep one draw call per hair style
  let n = 0, ni = 0;
  for (const g of list) { n += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), idx = new Uint32Array(ni);
  let o = 0, oi = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3);
    const I = g.index ? g.index.array : [...Array(g.attributes.position.count).keys()];
    for (let k = 0; k < I.length; k++) idx[oi + k] = I[k] + o;
    o += g.attributes.position.count; oi += I.length;
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(pos, 3)); m.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  m.setIndex(new THREE.BufferAttribute(idx, 1));
  return m;
}

// Attach an object given in model space (rest pose) to a bone, keeping its rest placement.
function attach(rig, boneName, obj) {
  const bone = rig.getObjectByName(boneName);
  rig.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(bone.matrixWorld).invert().multiply(rig.matrixWorld);
  obj.updateMatrix();
  obj.matrix.premultiply(inv);
  obj.matrix.decompose(obj.position, obj.quaternion, obj.scale);
  bone.add(obj);
}

// ---------------------------------------------------------------- the player you control, seen through a crowd
function ghostMaterial() {
  // the body only marks its shape; the hull around it then draws just its edge, in gold. With the composer the mark is the
  // frame's own alpha, cleared here and read by the hull's blending (a stencil in a multisampled target is copied back
  // through the processor each frame and cost nine tenths of the frame rate). Without it (low tier) the mark is the canvas's stencil.
  const m = new THREE.MeshBasicMaterial({ colorWrite: false, depthTest: false, depthWrite: false, fog: false });
  m.stencilWrite = true; m.stencilRef = 1; m.stencilFunc = THREE.AlwaysStencilFunc; m.stencilZPass = THREE.ReplaceStencilOp;
  m.colorWrite = true; m.blending = THREE.CustomBlending; m.blendSrc = THREE.ZeroFactor; m.blendDst = THREE.OneFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.ZeroFactor;
  return m;
}
function ghostLine(vert, uniforms, key) {
  const m = inkHullMaterial({ color: '#FFC52E', vert, uniforms, px: [2.4, 5.5], width: 0.07, key });
  m.depthFunc = THREE.GreaterDepth; m.depthWrite = false;
  m.stencilWrite = true; m.stencilRef = 1; m.stencilFunc = THREE.NotEqualStencilFunc;
  m.blending = THREE.CustomBlending; m.blendSrc = THREE.DstAlphaFactor; m.blendDst = THREE.OneMinusDstAlphaFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor; // (the mark stays: a hull folds over itself, and a layer that wiped it let the next one fill the body with gold)
  return m;
}
// Drawn in order: everyone else, then your outline wherever they stand nearer than you, then the ball, then your own body.
export function youOnTop(pm, on) {
  if (!pm.ghost || pm.onTop === on) return;
  pm.onTop = on; pm.root.traverse((o) => { if (o.isMesh && o !== pm.ghost && o !== pm.ghostEdge) o.renderOrder = on ? 2 : 0; });
  pm.ghost.visible = pm.ghostEdge.visible = on;
}

// ---------------------------------------------------------------- one player
export function makePlayer(build) {
  const rig = THREE.SkeletonUtils.clone(P3.builds[build]);
  const root = new THREE.Group();
  root.add(rig);
  const mat = kitMaterial();
  let mesh = null;
  rig.traverse((o) => { if (o.isSkinnedMesh) { mesh = o; o.material = mat; o.castShadow = true; o.frustumCulled = false; } });
  // rest frames: local and model-space quaternions per bone
  rig.updateMatrixWorld(true);
  const rigQInv = rig.getWorldQuaternion(new THREE.Quaternion()).invert();
  const bones = {};
  for (const n of BONES) {
    const b = rig.getObjectByName(n);
    const model = b.getWorldQuaternion(new THREE.Quaternion()).premultiply(rigQInv);
    bones[n] = { b, rest: b.quaternion.clone(), model, inv: model.clone().invert() };
  }
  // clips lower and raise the hips: model +y in the hips' parent frame, in rig units
  const hb = bones.hips.b, hp = hb.parent;
  const toParent = new THREE.Matrix4().copy(hp.matrixWorld).invert().multiply(rig.matrixWorld);
  const hipUp = new THREE.Vector3(0, 1, 0).transformDirection(toParent).multiplyScalar(1 / new THREE.Vector3().setFromMatrixScale(toParent).x);
  // the ball sits in the right palm: midway along the hand toward the knuckles, a ball's radius off the palm
  const mPos = (name) => { const o = rig.getObjectByName(name); return o ? o.getWorldPosition(new THREE.Vector3()).applyMatrix4(new THREE.Matrix4().copy(rig.matrixWorld).invert()) : null; };
  const hR = mPos('hand_R'), knR = mPos('middle_01_r') || mPos('forearm_R').sub(hR).multiplyScalar(-0.45).add(hR);
  const sock = hR.clone().lerp(knR, 0.75).add(new THREE.Vector3(0.11, 0.0, 0.03));
  const socket = sock.applyMatrix4(rig.matrixWorld).applyMatrix4(new THREE.Matrix4().copy(bones.hand_R.b.matrixWorld).invert());
  // finger chains (HQ only): curl axis per segment in the model frame
  const fingers = [];
  for (const side of ['l', 'r']) for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
    for (let k = 1; k <= 3; k++) {
      const b = rig.getObjectByName(`${f}_0${k}_${side}`); if (!b) continue;
      const a0 = mPos(b.name), a1 = k < 3 ? mPos(`${f}_0${k + 1}_${side}`) : a0.clone().add(a0.clone().sub(mPos(`${f}_0${k - 1}_${side}`)));
      const dir = a1.sub(a0).normalize();
      const palm = new THREE.Vector3(side === 'l' ? -1 : 1, 0, 0.25).normalize(); // palms face the thighs in the rest pose
      const axis = new THREE.Vector3().crossVectors(palm, dir).normalize();
      const model = b.getWorldQuaternion(new THREE.Quaternion()).premultiply(rigQInv);
      fingers.push({ b, rest: b.quaternion.clone(), model, inv: model.clone().invert(), axis, thumb: f === 'thumb', f, k, side });
    }
  }
  // the ink look's outline: a second skin on the same bones, cut by the same kit shader where the body shows through
  let hull = null, ghost = null, ghostEdge = null;
  if (inkOn()) {
    const V = P3.hq ? KIT3_VERT : KIT_VERT;
    hull = new THREE.SkinnedMesh(mesh.geometry, inkHullMaterial({ vert: P3.hq ? ['uniform vec3 uMouth; ' + V[0], V[1]] : V, thin: P3.hq ? 'mix(-0.5, 1.0, max(smoothstep(0.8, 1.3, length((position.xy - uMouth.xy + vec2(0.0, 0.031)) / vec2(0.036, 0.022))), step(position.z, uMouth.z - 0.045)))' : null, frag: P3.hq ? KIT3_FRAG : KIT_FRAG, uniforms: mat.userData.u, key: P3.hq ? 'kit3' : 'kit2' }));
    hull.bind(mesh.skeleton, mesh.bindMatrix); hull.bindMode = mesh.bindMode; hull.frustumCulled = false;
    hull.position.copy(mesh.position); hull.quaternion.copy(mesh.quaternion); hull.scale.copy(mesh.scale);
    mesh.parent.add(hull);
    // where someone stands in front of the player you control, your outline shows through them in gold (youOnTop turns it on)
    ghost = new THREE.SkinnedMesh(mesh.geometry, P3.ghostMat || (P3.ghostMat = ghostMaterial()));
    ghost.bind(mesh.skeleton, mesh.bindMatrix); ghost.bindMode = mesh.bindMode; ghost.frustumCulled = false; ghost.visible = false; ghost.renderOrder = 1;
    ghost.position.copy(mesh.position); ghost.quaternion.copy(mesh.quaternion); ghost.scale.copy(mesh.scale);
    mesh.parent.add(ghost);
    ghostEdge = new THREE.SkinnedMesh(mesh.geometry, ghostLine(P3.hq ? KIT3_VERT : KIT_VERT, mat.userData.u, P3.hq ? 'you3' : 'you2'));
    ghostEdge.bind(mesh.skeleton, mesh.bindMatrix); ghostEdge.bindMode = mesh.bindMode; ghostEdge.frustumCulled = false; ghostEdge.visible = false; ghostEdge.renderOrder = 1.1;
    ghostEdge.position.copy(mesh.position); ghostEdge.quaternion.copy(mesh.quaternion); ghostEdge.scale.copy(mesh.scale);
    mesh.parent.add(ghostEdge);
  }
  const hairMat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  if (inkOn()) inkify(hairMat, { gloss: '0.35', dots: '0.6', rim: 'mix(uInkEnvRim, uInkSteamC * 0.55, uInkSteam)', rimK: '0.9', key: 'hair' });
  const numMatF = new THREE.MeshStandardMaterial({ transparent: true, premultipliedAlpha: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false });
  if (inkOn()) inkify(numMatF, { gloss: '0.1', dots: '1.0', premul: true, key: 'num' });
  const numMatB = numMatF.clone();
  if (inkOn()) inkify(numMatB, { gloss: '0.1', dots: '1.0', premul: true, key: 'num' });
  const plane = new THREE.PlaneGeometry(0.25, 0.25);
  const meta = P3.hq ? P3.meta[build] : null;
  const front = new THREE.Mesh(plane, numMatF); front.position.set(...(meta ? meta.numFront : [0, 1.32, 0.15]));
  const back = new THREE.Mesh(plane, numMatB); back.position.set(...(meta ? meta.numBack : [0, 1.35, -0.136])); back.rotation.y = Math.PI;
  attach(rig, 'chest', front); attach(rig, 'chest', back);
  const pm = { root, rig, mesh, hull, ghost, ghostEdge, mat, bones, build, hq: P3.hq, meta, hair: null, hairMat, front, back, numMatF, numMatB, key: '', st: null,
    hipRest: hb.position.clone(), hipUp, socket, fingers, proc: makePose(), ankH: mPos('foot_L').y };
  return pm;
}

export function dressPlayer(pm, r, kit) {
  const k = `${r.id || r.num}|${kit.jersey}|${kit.trim}|${r.look.hair}`;
  if (pm.key === k) return;
  pm.key = k;
  // attachments are placed in the rest pose (a pooled rig may still hold its last pose)
  for (const n of BONES) pm.bones[n].b.quaternion.copy(pm.bones[n].rest);
  pm.bones.hips.b.position.copy(pm.hipRest); // and a clip may have lowered the hips
  setKit(pm, kit, { ...r.look, id: r.id || r.num, height: r.height });
  colLook(pm.hairMat.color, r.look.hairC, 0.5);
  if (pm.hair) pm.hair.parent.remove(pm.hair);
  const hg = inkOn() ? hairGeometry(pm.build === 'F' && r.look.hair === 'short' ? 'curl' : r.look.hair, hairLow(pm)) : hairGeometry(r.look.hair);
  pm.hair = new THREE.Group(); pm.tail = null;
  if (hg) {
    // the styles are modelled for the lite head (centre 1.73 m, radius 0.1): move and scale them onto an HQ head
    const w = new THREE.Group();
    if (pm.meta) { const c = pm.meta.headCenter, k = 1.06; w.position.set(c[0], c[1] - 1.73 * k, c[2] - 0.01); w.scale.setScalar(k); }
    const put = (geo, to) => {
      const hm = new THREE.Mesh(geo, pm.hairMat); hm.castShadow = true; to.add(hm);
      if (inkOn()) to.add(new THREE.Mesh(geo, P3.hairHull || (P3.hairHull = inkHullMaterial({ key: 'hair' }))));
    };
    put(hg, w);
    if (hg.userData.tail) { pm.tail = new THREE.Group(); pm.tail.position.set(...hg.userData.tail.at); put(hg.userData.tail.g, pm.tail); w.add(pm.tail); }
    pm.hair.add(w);
  }
  if (inkOn() && r.look.band && !kit.ref) {
    const w = new THREE.Group(), k = 1.06, m = pm.bandMat || (pm.bandMat = inkify(new THREE.MeshStandardMaterial({ roughness: 0.9 }), { gloss: '0.1', dots: '0.0', key: 'band' }));
    if (pm.meta) { const c = pm.meta.headCenter; w.position.set(c[0], c[1] - 1.73 * k, c[2] - 0.01); w.scale.setScalar(k); }
    m.color.copy(pm.mat.userData.u.uStripe.value); w.add(new THREE.Mesh(bandGeometry(), m), new THREE.Mesh(bandGeometry(), P3.hairHull || (P3.hairHull = inkHullMaterial({ key: 'hair' })))); pm.hair.add(w);
  }
  attach(pm.rig, 'head', pm.hair);
  const printed = pm.hq && inkOn(), nu = pm.mat.userData.u; // the ink look prints the number on the cloth itself
  pm.front.visible = pm.back.visible = !kit.ref && !printed;
  nu.uNumAt.value.x = 0;
  if (kit.ref) { pm.st = null; return; }
  const edge = kit.light ? '#FFFFFF' : kit.jersey;
  const t = numberTexture(r.num, kit.num, printed ? '' : kit.light ? kit.jersey : edge); // (printed: no border, it is the cloth's own colour)
  if (printed) { nu.uNum.value = t; nu.uNumAt.value.x = 1; }
  pm.numMatF.map = t; pm.numMatB.map = t; pm.numMatF.needsUpdate = pm.numMatB.needsUpdate = true;
  pm.st = null;
}

// ---------------------------------------------------------------- posing
// A pose is a set of model-space Euler rotations (x, y, z) per bone, applied on top of the rest pose:
// bone.local = rest · (modelRest⁻¹ · Δ · modelRest), so Δ turns the bone about axes of the character's own
// frame (x = its left, y = up, z = forward) while it still follows its parent.
function applyPose(pm, pose) {
  const q = P3.tmpQ, e = P3.tmpE;
  for (const n of BONES) {
    const B = pm.bones[n], d = pose[n];
    if (!d) { B.b.quaternion.copy(B.rest); continue; }
    e.set(d[0], d[1], d[2], 'YXZ');
    q.setFromEuler(e);
    q.premultiply(B.inv).multiply(B.model);
    B.b.quaternion.copy(B.rest).multiply(q);
  }
}

// the same, from a clip pose (quaternion turns per bone, a hips height change in model metres)
function applyPoseQ(pm, pose) {
  const q = P3.tmpQ;
  for (const n of BONES) {
    const B = pm.bones[n];
    q.copy(pose.q[n]).premultiply(B.inv).multiply(B.model);
    B.b.quaternion.copy(B.rest).multiply(q);
  }
  pm.bones.hips.b.position.copy(pm.hipRest).addScaledVector(pm.hipUp, pose.dy);
}
// Euler poses (poseFor) as quaternions, to layer the procedural parts over the clips
function eulerToQ(P, out) {
  const e = P3.tmpE;
  for (const n of BONES) { const d = P[n]; if (d) { e.set(d[0], d[1], d[2], 'YXZ'); out.q[n].setFromEuler(e); } else out.q[n].identity(); }
  out.dy = 0; out.c = 0;
  return out;
}
// fingers: a relaxed curl, closing around the ball when it is in the hand (HQ bodies have finger bones)
const _fq = { q: null };
function poseFingers(pm, grip, gripL) {
  if (!pm.fingers.length) return;
  const q = _fq.q || (_fq.q = new THREE.Quaternion());
  for (const F of pm.fingers) {
    const g = F.side === 'r' ? grip : gripL;
    const a = F.thumb ? 0.15 + 0.25 * g : (F.k === 1 ? 0.25 + 0.35 * g : 0.35 + 0.3 * g);
    q.setFromAxisAngle(F.axis, a).premultiply(F.inv).multiply(F.model);
    F.b.quaternion.copy(F.rest).multiply(q);
  }
}

const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
function angDiff(a, b) { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }

// Build the pose for this frame. ctx: { pl, r, hasBall, defending, ballPos, rimX, meterF, t, dt, user }
function poseFor(pm, ctx) {
  const st = pm.st;
  const pl = ctx.pl, act = pl.act;
  const speed = Math.hypot(pl.vx || 0, pl.vz || 0);
  const air = (pl.y || 0) > 0.05;
  const P = {};
  const add = (n, x = 0, y = 0, z = 0) => { const o = P[n] || (P[n] = [0, 0, 0]); o[0] += x; o[1] += y; o[2] += z; };
  // base: athletic stance; deeper when defending
  const crouch = ctx.defending ? 0.75 : 0.25;
  // locomotion blend
  const run = Math.min(1, speed / 9);
  // one stride cycle (two steps) covers about 10.7 ft at a run, so the feet keep pace with the ground
  st.phase += (speed * 0.59 + (run > 0.05 ? 0.5 : 0)) * ctx.dt * (ctx.defending && !ctx.chasing ? 0.9 : 1);
  const ph = st.phase;
  const sL = Math.sin(ph), sR = -sL;
  // legs
  if (!air) {
    if (ctx.defending && !ctx.chasing) {
      // defensive slide: wide stance, knees bent, small shuffles
      const shuffle = Math.sin(ph * 1.2) * run * 0.25;
      add('thigh_L', -0.55 * crouch - shuffle, 0, 0.26); add('thigh_R', -0.55 * crouch + shuffle, 0, -0.26);
      add('shin_L', 1.0 * crouch); add('shin_R', 1.0 * crouch);
      add('foot_L', -0.45 * crouch, 0, -0.2); add('foot_R', -0.45 * crouch, 0, 0.2);
      add('hips', 0, 0, 0);
      add('spine', 0.42 * crouch); add('chest', 0.12);
      add('neck', -0.35 * crouch); add('head', -0.15);
      // active hands: the one on the ball's side goes up to contest, the other stays low in the passing lane
      const own = (st.hash || 0) * 0.7, w = Math.sin(st.t * 3.1 + own) * (inkOn() ? 0.26 : 0.12), jab = inkOn() ? Math.sin(st.t * 5.3 + own * 2.1) * 0.24 : 0, goal = ctx.lookYaw > 0.12 ? 1 : ctx.lookYaw < -0.12 ? -1 : Math.sin(own) > 0 ? 0.6 : -0.6;
      st.hi = (st.hi ?? goal) + (goal - (st.hi ?? goal)) * Math.min(1, ctx.dt * 5);
      const hL = 0.5 + 0.5 * st.hi, hR = 1 - hL;
      if (inkOn()) { // elbows bent, and every second or so the ball-side hand pokes at the ball and comes back
        const way = Math.floor(st.t * 0.95 + own) % 3, k = Math.min(1, ctx.dt * 6); // one hand up, both low and wide, or both up
        st.aL = (st.aL ?? hL) + ((way === 1 ? 0 : way === 2 ? 0.75 : hL) - (st.aL ?? hL)) * k; st.aR = (st.aR ?? hR) + ((way === 1 ? 0.1 : way === 2 ? 0.6 : hR) - (st.aR ?? hR)) * k;
        const aL = st.aL, aR = st.aR, poke = Math.max(0, Math.sin(st.t * 6.2 + own)) ** 3, bent = (x) => Math.min(-0.5, x), // (the elbow never locks: a straight arm held out read as frozen)
          pL = poke * hL, pR = poke * hR;
        add('upperarm_L', lerp(-0.25, -0.75, aL) - jab - 0.5 * pL, 0, lerp(0.62, 0.5, aL) + w); add('upperarm_R', lerp(-0.25, -0.75, aR) + jab - 0.5 * pR, 0, -lerp(0.62, 0.5, aR) - w);
        add('forearm_L', bent(lerp(-1.0, -1.75, aL) + jab * 1.4 + 0.9 * pL), 0, 0.3); add('forearm_R', bent(lerp(-1.0, -1.75, aR) - jab * 1.4 + 0.9 * pR), 0, -0.3);
      } else {
        add('upperarm_L', lerp(-0.25, -1.15, hL) - jab, 0, lerp(0.75, 0.95, hL) + w); add('upperarm_R', lerp(-0.25, -1.15, hR) + jab, 0, -lerp(0.75, 0.95, hR) - w);
        add('forearm_L', lerp(-0.55, -1.15, hL) + jab * 1.4, 0, 0.3); add('forearm_R', lerp(-0.55, -1.15, hR) - jab * 1.4, 0, -0.3);
      }
    } else {
      const a = 0.62 * run, k = 1.1 * run;
      add('thigh_L', -sL * a - 0.25 * crouch); add('thigh_R', -sR * a - 0.25 * crouch);
      add('shin_L', (Math.max(0, Math.sin(ph + 1.4)) * k + 0.35 * crouch + 0.1 * run));
      add('shin_R', (Math.max(0, Math.sin(ph + 1.4 + Math.PI)) * k + 0.35 * crouch + 0.1 * run));
      add('foot_L', 0.12 * crouch); add('foot_R', 0.12 * crouch);
      add('spine', 0.1 * crouch + 0.18 * run); add('neck', -0.12 * run);
      // arm swing (opposite to legs)
      add('upperarm_L', sL * 0.7 * run - 0.12, 0, 0.12); add('upperarm_R', sR * 0.7 * run - 0.12, 0, -0.12);
      add('forearm_L', -0.5 - 0.6 * run); add('forearm_R', -0.5 - 0.6 * run);
      // idle breathing sway
      const br = Math.sin(st.t * 1.7) * 0.03 * (1 - run);
      add('chest', br); add('upperarm_L', 0, 0, br); add('upperarm_R', 0, 0, -br);
    }
  } else {
    // airborne: tucked legs
    add('thigh_L', -0.5); add('thigh_R', -0.25); add('shin_L', 0.9); add('shin_R', 0.5);
    add('foot_L', 0.3); add('foot_R', 0.2);
  }
  // upper body by action
  if (act === 'shoot' || act === 'layup') {
    const f = ctx.meterF; // 0 → 1 over the gather and rise
    const rel = ctx.released;
    if (act === 'layup') {
      add('upperarm_R', -2.9, 0, -0.2); add('forearm_R', -0.2); add('upperarm_L', -1.1, 0, 0.4); add('forearm_L', -0.8);
      add('thigh_L', -1.1); add('shin_L', 1.4); add('spine', -0.1);
    } else {
      // gather (ball at chest) → set point above the forehead → release with a wrist flick
      const up = rel ? 1 : smooth(Math.min(1, f * 1.15));
      add('upperarm_R', lerp(-1.0, -2.75, up), 0, lerp(-0.25, -0.15, up)); add('forearm_R', lerp(-1.6, rel ? -0.15 : -1.75, up));
      add('hand_R', rel ? 1.1 : -0.9);
      add('upperarm_L', lerp(-0.9, -2.45, up), 0, lerp(0.45, 0.32, up)); add('forearm_L', lerp(-1.4, -1.2, up), 0, 0.35);
      if (!air) { add('thigh_L', -0.45 * (1 - up)); add('thigh_R', -0.45 * (1 - up)); add('shin_L', 0.8 * (1 - up)); add('shin_R', 0.8 * (1 - up)); add('spine', 0.25 * (1 - up)); }
      add('neck', -0.15); add('head', -0.2);
    }
  } else if (act === 'jump') {
    add('upperarm_L', -2.9, 0, 0.15); add('upperarm_R', -2.9, 0, -0.15); add('forearm_L', -0.15); add('forearm_R', -0.15);
    add('neck', -0.25); add('head', -0.2);
  } else if (act === 'celebrate') {
    const w = Math.sin(st.t * 9);
    add('upperarm_L', -2.6, 0, 0.5 + w * 0.15); add('upperarm_R', -2.6, 0, -0.5 - w * 0.15); add('forearm_L', -0.5); add('forearm_R', -0.5);
    add('head', -0.25);
  } else if (act === 'pass') {
    add('upperarm_L', -1.45, 0, -0.1); add('upperarm_R', -1.45, 0, 0.1); add('forearm_L', -0.15); add('forearm_R', -0.15); add('spine', 0.15);
  } else if (act === 'steal') {
    add('upperarm_R', -1.35, 0, 0.1); add('forearm_R', -0.1); add('spine', 0.45); add('thigh_R', -0.6); add('shin_R', 0.6);
  } else if (ctx.hasBall) {
    // dribble with the right hand; hand rides the bounce
    const bob = ctx.dribbleY;
    add('upperarm_R', lerp(-0.85, -0.35, bob), 0, -0.25); add('forearm_R', lerp(-1.05, -0.4, bob)); add('hand_R', lerp(0.2, -0.5, bob));
    add('upperarm_L', -0.75, 0, 0.35); add('forearm_L', -1.0, 0, 0.2);
    add('spine', 0.18); add('neck', -0.1);
    if (ctx.holdBall) { P.upperarm_R = [-0.9, 0, -0.1]; P.forearm_R = [-1.6, 0, 0.5]; P.hand_R = [0, 0, 0]; P.upperarm_L = [-0.9, 0, 0.1]; P.forearm_L = [-1.6, 0, -0.5]; }
  }
  // look toward the ball a little
  add('neck', 0, ctx.lookYaw * 0.35, 0); add('head', 0, ctx.lookYaw * 0.35, 0);
  return P;
}

// How a posed player stands in the menus: 'hips' (hands on hips), 'cross' (arms folded) or 'ball' (a ball on the hip).
// The elbows are set first, then each hand is put where it belongs (model metres, x = his left) and turned: the last
// two entries are where its fingers point and where its palm faces.
const STANDS = {
  // (arms stay under shoulder height: straight up, the skin tears away from the jersey's armhole)
  trophy: { pump: 1, L: [[-0.7, 0, 0.6], [-1.4, 0, -0.5], [0.15, 1.36, 0.33], [-0.15, 0.55, 0.8], [-1, 0, 0.1]], R: [[-0.7, 0, -0.6], [-1.4, 0, 0.5], [-0.15, 1.36, 0.33], [0.15, 0.55, 0.8], [1, 0, 0.1]], ball: [0, 1.4, 0.36] },
  raise: { pump: 1, L: [[-0.5, 0, 1.25], [-2.0, 0, 0.2], [0.47, 1.74, 0.16], [-0.1, 1, 0.1], [-0.6, 0, 0.8]], R: [[0.35, 0, -0.85], [-1.5, 0, 0.5], [-0.23, 1.07, -0.03], [0.2, -0.45, 0.87], [1, 0, -0.1]] },
  hips: { L: [[0.35, 0, 0.85], [-1.5, 0, -0.5], [0.23, 1.07, -0.03], [-0.2, -0.45, 0.87], [-1, 0, -0.1]], R: [[0.35, 0, -0.85], [-1.5, 0, 0.5], [-0.23, 1.07, -0.03], [0.2, -0.45, 0.87], [1, 0, -0.1]] },
  cross: { L: [[-0.35, 0, 0.32], [-1.5, 0, -1.2], [-0.04, 1.2, 0.215], [-0.88, 0.12, -0.46], [-0.45, 0, -0.9]], R: [[-0.35, 0, -0.32], [-1.5, 0, 1.2], [0.03, 1.245, 0.265], [0.86, 0.14, -0.5], [0.5, 0, -0.87]] },
  ball: { L: [[0.35, 0, 0.85], [-1.5, 0, -0.5], [0.23, 1.07, -0.03], [-0.2, -0.45, 0.87], [-1, 0, -0.1]], R: [[0.1, 0, -0.62], [-1.0, 0, 0.3], [-0.45, 1.06, 0.0], [0.3, -0.3, 0.9], [0.95, 0, -0.3]], ball: [-0.305, 1.03, 0.08] },
};
// turn a hand so its fingers point along f and its palm faces p (directions in the character's own space)
function aimHand(pm, s, f, p) {
  const H = pm.bones['hand_' + s].b, side = s.toLowerCase(), at = (n) => { const F = pm.fingers.find((x) => x.side === side && x.f === n && x.k === 1); return F && F.b.getWorldPosition(new THREE.Vector3()); };
  const w = H.getWorldPosition(new THREE.Vector3()), mid = at('middle'), idx = at('index'), pin = at('pinky') || at('ring'); if (!mid || !idx || !pin) return;
  const sign = s === 'R' ? 1 : -1, basis = (dir, palm) => { const y = dir.normalize(), x = new THREE.Vector3().crossVectors(y, palm).multiplyScalar(sign).normalize(), z = new THREE.Vector3().crossVectors(x, y); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); };
  const dir0 = mid.sub(w), palm0 = new THREE.Vector3().crossVectors(idx.sub(pin), dir0).multiplyScalar(sign), rq = pm.root.getWorldQuaternion(new THREE.Quaternion());
  const from = basis(dir0, palm0), to = basis(new THREE.Vector3(...f).applyQuaternion(rq), new THREE.Vector3(...p).applyQuaternion(rq));
  const now = H.getWorldQuaternion(new THREE.Quaternion()), up = H.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
  H.quaternion.copy(up.multiply(to.multiply(from.invert())).multiply(now)); H.updateMatrixWorld(true);
}
function stand(pm, pin) {
  const S = STANDS[pin.stance], q = P3.tmpQ, e = P3.tmpE, to = new THREE.Vector3(); if (!S) return;
  const pose = pm.standPose || (pm.standPose = {});
  for (const s of ['L', 'R']) { const [ua, fa] = S[s]; pose['upperarm_' + s] = ua; pose['forearm_' + s] = fa; }
  for (const n in pose) { const B = pm.bones[n], a = pose[n]; e.set(a[0], a[1], a[2], 'YXZ'); q.setFromEuler(e).premultiply(B.inv).multiply(B.model); B.b.quaternion.copy(B.rest).multiply(q); }
  pm.root.updateMatrixWorld(true);
  const pump = S.pump && pm.st ? 0.035 * Math.sin(pm.st.t * 3.4) : 0; // raised arms pump a little
  for (const s of ['L', 'R']) { to.set(...S[s][2]); if (to.y > 1.2) to.y += pump; reachArm(pm, s, to.applyMatrix4(pm.root.matrixWorld), 1); pm.root.updateMatrixWorld(true); aimHand(pm, s, S[s][3], S[s][4]); }
  if (S.ball && pin.ball) {
    if (!pm.held) { pm.held = pin.ball.clone(true); pm.held.children.forEach((c) => { c.scale.setScalar(1.035); c.material = new THREE.MeshBasicMaterial({ color: c.material.color, side: THREE.BackSide }); }); pm.held.scale.setScalar(0.3); // (its outline is drawn for the far camera: thinner this close)
      pm.held.rotation.set(0.4, 0.6, 0.2); pm.root.add(pm.held); }
    pm.held.visible = true; pm.held.position.set(...S.ball); pm.held.position.y += pump; if (pm.held.material !== pin.ball.material) pm.held.material = pin.ball.material;
  }
}

// An official who is standing still puts his hands on his hips, and lets them go as he runs or signals.
const ARM6 = ['upperarm_L', 'forearm_L', 'hand_L', 'upperarm_R', 'forearm_R', 'hand_R'];
function refRest(pm, st, pl, speed, dt) {
  const goal = speed < 1.5 && pl.act === 'idle' ? 1 : 0;
  st.easy = (st.easy || 0) + Math.max(-dt * 5, Math.min(dt * 2.2, goal - (st.easy || 0)));
  if (st.easy <= 0.01) return;
  const was = pm.armWas || (pm.armWas = ARM6.map(() => new THREE.Quaternion())), w = 1 - smooth(st.easy);
  ARM6.forEach((n, i) => was[i].copy(pm.bones[n].b.quaternion));
  stand(pm, { stance: 'hips' });
  ARM6.forEach((n, i) => pm.bones[n].b.quaternion.slerp(was[i], w));
  pm.root.updateMatrixWorld(true);
}

// Update a player's transform and pose. Returns the world position of the right hand (for the ball).
export function updatePlayer(pm, ctx) {
  const pl = ctx.pl;
  if (!pm.st) pm.st = { head: pl.t ? -Math.PI / 2 : Math.PI / 2, phase: Math.random() * TAU, t: Math.random() * 10 };
  const st = pm.st;
  st.t += ctx.dt;
  // heading: toward the ball handler or rim, or along velocity when running
  const speed = Math.hypot(pl.vx || 0, pl.vz || 0);
  let want = st.head;
  if (ctx.faceX != null) want = Math.atan2(ctx.faceX - pl.x, ctx.faceZ - pl.z);
  if (speed > 3 && !ctx.defending && !ctx.hasBall) want = Math.atan2(pl.vx, pl.vz);
  if (speed > 3 && ctx.hasBall && pl.act !== 'shoot' && pl.act !== 'layup') want = Math.atan2(pl.vx, pl.vz);
  const d = angDiff(st.head, want);
  { const step = d * Math.min(1, ctx.dt * 9), most = inkOn() ? 11 * ctx.dt : 99; st.head += ctx.snap ? d : Math.max(-most, Math.min(most, step)); } // a turn-around takes a quarter of a second, not a frame
  // yaw from body to the ball, for the head turn
  const toBall = Math.atan2(ctx.ballX - pl.x, ctx.ballZ - pl.z);
  ctx.lookYaw = ctx.pin ? -ctx.pin.turn : pl.lookAt && inkOn() ? 0 : Math.max(-0.9, Math.min(0.9, angDiff(st.head, toBall)));
  const sc = (ctx.r.height / 12) / MODEL_H;
  // the sim leaves the floor the tick a jumper starts: show the knee load first (the first 0.13 s rise eases in)
  // (the feet stay down 0.08 s, then the body catches the sim up by 0.22 s)
  const lift = pl.act === 'shoot' ? smooth(Math.max(0, Math.min(1, ((pl.actT || 0) - 0.08) / 0.14))) : 1;
  let y = (pl.y || 0) * lift;
  // a dunk hangs on the rim a moment after the throw-down, then falls to the floor (whatever the sim has him do next)
  if (ctx.snap) st.hangOn = false;
  if (pl.act === 'layup' && pl.stype === 'dunk' && !ctx.released) { st.hangY = Math.max(st.hangOn ? st.hangY : 0, y); st.hangOn = true; st.hangT = 0; }
  else if (st.hangOn) {
    st.hangT += ctx.dt;
    const u = (st.hangT - 0.18) / 0.3;
    y = Math.max(y, st.hangY * (u <= 0 ? 1 : Math.max(0, 1 - u * u)));
    if (u >= 1) st.hangOn = false;
  }
  ctx.hang = !!st.hangOn;
  ctx.airY = y;
  pm.root.position.set(pl.x - COURT.L / 2, y, pl.z - COURT.W / 2);
  pm.root.rotation.set(0, st.head, 0);
  if (ctx.pin) { pm.root.position.copy(ctx.pin.at); pm.root.quaternion.copy(ctx.pin.q).multiply(P3.tmpQ.setFromEuler(P3.tmpE.set(0, ctx.pin.turn, 0, 'YXZ'))); }
  pm.root.scale.setScalar(sc);
  if (pm.tail) { // a loose spring: it streams back at a run, lifts on the way down, and settles
    const vy = ctx.dt > 1e-3 ? (y - (st.py ?? y)) / ctx.dt : 0, goal = Math.min(0.65, speed * 0.034) - Math.max(-0.5, Math.min(0.5, vy * 0.045));
    const h = Math.min(0.03, ctx.dt); st.py = y;
    if (ctx.snap || st.tw == null) { st.tw = goal; st.tv = 0; }
    for (let k = 0; k < Math.min(4, Math.round(ctx.dt / Math.max(h, 1e-3))); k++) { st.tv += ((goal - st.tw) * 90 - st.tv * 8) * h; st.tw = Math.max(-0.3, Math.min(1, st.tw + st.tv * h)); }
    pm.tail.rotation.set(st.tw, 0, Math.sin(st.t * 5.2) * Math.min(0.12, speed * 0.008));
  }
  const P = poseFor(pm, ctx);
  st.hash = st.hash ?? ((ctx.r.num || 0) * 7 + (ctx.r.id ? String(ctx.r.id).length : 3));
  ctx.hash = st.hash;
  // the dribbling hand is the one on the camera's side (the ball never hides behind the body); a change of hand
  // waits a third of a second and plays as a crossover
  if (ctx.dribbling && ctx.camX != null) {
    const rx = -Math.cos(st.head), rz = Math.sin(st.head);
    const want = rx * (ctx.camX - pl.x) + rz * (ctx.camZ - pl.z) >= 0 ? 'R' : 'L';
    if (!st.drib) st.drib = want;
    st.dribWait = want === st.drib ? 0 : (st.dribWait || 0) + ctx.dt;
    if (st.dribWait > 0.33) { st.drib = want; st.dribWait = 0; if (st.mx) st.mx.cross = true; }
  }
  ctx.dribHand = st.drib || 'R';
  const clipPose = pm.noClips ? null : mix(st, ctx, sc);
  if (clipPose) {
    // the procedural layers the clips don't cover: defensive hands, the two-hand hold, the head turned to the ball
    const proc = eulerToQ(P, pm.proc);
    if (ctx.defending && !ctx.chasing && !ctx.pl.act?.match(/jump|steal/)) blendPose(clipPose, proc, 0.85, MASKS.UPPER);
    if (ctx.holdBall) blendPose(clipPose, proc, 1, MASKS.UPPER);
    const e = P3.tmpE, q = P3.tmpQ;
    for (const n of ['neck', 'head']) { e.set(pl.lookAt && inkOn() ? -0.11 : 0, ctx.lookYaw * 0.35, 0, 'YXZ'); q.setFromEuler(e); clipPose.q[n].premultiply(q); }
    applyPoseQ(pm, clipPose);
    st.dy = clipPose.dy; st.c = clipPose.c;
  } else { applyPose(pm, P); pm.bones.hips.b.position.copy(pm.hipRest); st.c = -1; }
  const two = ctx.hasBall && (ctx.holdBall || ctx.pl.act === 'shoot' || ctx.pl.act === 'layup');
  poseFingers(pm, ctx.hasBall && (two || ctx.dribHand !== 'L') ? 1 : 0, two ? 0.8 : ctx.hasBall && ctx.dribHand === 'L' ? 1 : 0);
  pm.root.updateMatrixWorld(true);
  if (clipPose && !ctx.pin) solveLegs(pm, st, ctx);
  if (pm.held) pm.held.visible = false;
  if (pm.mat && pm.mat.userData.u && pm.mat.userData.u.uSmile) pm.mat.userData.u.uSmile.value = pl.smile || 0;
  const posed = ctx.pin || ctx.standing; if (posed && posed.stance && clipPose) stand(pm, posed);
  if (st.ref && clipPose && inkOn()) refRest(pm, st, pl, speed, ctx.dt);
  // the dribble: the ball bounces in a lane ahead of the right hip, where the camera sees it, and the hand comes
  // down onto it at the top of each bounce
  // layups and dunks: the hand goes to the front of the rim (a dunk holds it there through the throw-down)
  if (clipPose && pl.act === 'layup' && ctx.rimX != null) {
    const dunk = pl.stype === 'dunk';
    if (!ctx.released) st.rimPost = 0; else st.rimPost = (st.rimPost || 0) + ctx.dt;
    const slam = dunk && inkOn(); // (the clip has the ball cocked behind the head until then)
    const w = !ctx.released ? smooth(Math.max(0, Math.min(1, slam ? (ctx.meterF - 0.74) / 0.2 : (ctx.meterF - 0.35) / 0.5))) : Math.max(0, 1 - Math.max(0, st.rimPost - (dunk ? 0.32 : 0.05)) / 0.2);
    const dir = ctx.rimX > COURT.L / 2 ? 1 : -1;
    P3.tmpT = P3.tmpT || new THREE.Vector3();
    P3.tmpT.set(ctx.rimX - dir * (dunk ? 0.55 : 0.9) - COURT.L / 2, dunk ? 10.35 : 10.6, COURT.rimZ - COURT.W / 2);
    if (slam && ctx.released) P3.tmpT.y -= 0.5 * Math.min(1, st.rimPost / 0.07); // the throw-down takes the ring with it
    if (slam && !(st.hash & 1)) reachArm(pm, 'R', P3.tmpT, w);
    else if (slam) { P3.tmpT.z += dir * 0.42; reachArm(pm, 'R', P3.tmpT, w); P3.tmpT.z -= dir * 0.84; reachArm(pm, 'L', P3.tmpT, w); } // two hands, one each side of the ball
    else reachArm(pm, 'R', P3.tmpT, w * (dunk ? 1 : 0.7));
  }
  // a jump shot: the ball rides up past the face to a set point above the forehead, the guide hand flat on its side
  if (clipPose && inkOn() && pl.act === 'shoot' && !ctx.released) {
    const T = P3.tmpT = P3.tmpT || new THREE.Vector3(), f = ctx.meterF, up = smooth(Math.max(0, Math.min(1, (f - 0.25) / 0.4)));
    T.set(-0.16, 1.98, 0.2).applyMatrix4(pm.root.matrixWorld); reachArm(pm, 'R', T, up * 0.85); pm.root.updateMatrixWorld(true);
    T.copy(pm.socket).applyMatrix4(pm.bones.hand_R.b.matrixWorld);
    const c = Math.cos(st.head), s = Math.sin(st.head); T.x += c * 0.5 - s * 0.05; T.z += -s * 0.5 - c * 0.05; T.y -= 0.22; // his left is (cos, -sin)
    reachArm(pm, 'L', T, st.mx ? smooth(st.mx.oneW || 0) : smooth(Math.min(1, f / 0.18))); pm.root.updateMatrixWorld(true);
  }
  // the follow-through: the shooting arm stays up toward the basket, wrist over, and the guide hand opens beside it
  if (clipPose && inkOn() && pl.act === 'shoot' && ctx.released) {
    st.follow = (st.follow || 0) + ctx.dt;
    const T = P3.tmpT = P3.tmpT || new THREE.Vector3(), w = 1 - smooth(Math.max(0, Math.min(1, (st.follow - 0.18) / 0.2)));
    if (w > 0) {
      T.set(-0.15, 2.2, 0.34).applyMatrix4(pm.root.matrixWorld); reachArm(pm, 'R', T, w);
      T.set(0.24, 1.98 - 0.35 * Math.min(1, st.follow / 0.5), 0.36).applyMatrix4(pm.root.matrixWorld); reachArm(pm, 'L', T, w); pm.root.updateMatrixWorld(true);
    }
    // and the legs stay alive in the air: the knees give at the top and reach for the floor again
    const kn = 0.55 * Math.sin(Math.PI * Math.min(1, st.follow / 0.55)) * Math.min(1, (pl.y || 0) / 0.6), q = P3.tmpQ, e = P3.tmpE;
    if (kn > 0.01) for (const [n, a] of [['shin_L', kn], ['shin_R', kn * 0.6], ['thigh_L', -kn * 0.3], ['thigh_R', -kn * 0.12]]) { const B = pm.bones[n]; e.set(a, 0, 0, 'YXZ'); q.setFromEuler(e).premultiply(B.inv).multiply(B.model); B.b.quaternion.multiply(q); }
  } else st.follow = 0;
  if (ctx.dribbling && clipPose) {
    const run = Math.min(1, Math.hypot(pl.vx || 0, pl.vz || 0) / 14);
    const hs = ctx.dribHand === 'L' ? 1 : -1;
    const lane = P3.tmpV.set(0.3 * hs, 0, 0.3 + 0.12 * run).applyMatrix4(pm.root.matrixWorld);
    const w = smooth(Math.max(0, Math.min(1, (ctx.ballY / ctx.ballTop - 0.5) / 0.42)));
    P3.tmpT = P3.tmpT || new THREE.Vector3();
    reachArm(pm, ctx.dribHand, P3.tmpT.set(lane.x, ctx.ballY + 0.44 + 0.08 * sc, lane.z), w * 0.95);
    lane.y = ctx.ballTop + 2; // the scene takes the sim's height (the lower of the two)
    return lane;
  }
  const hand = pm.bones.hand_R.b;
  return P3.tmpV.copy(pm.socket).applyMatrix4(hand.matrixWorld);
}
