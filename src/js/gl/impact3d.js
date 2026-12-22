// Big moments in the ink look (display only): a shock ring on the floor, paper shards, and a camera push toward the
// play, with the comic panel and focus lines (scene3d.js hit) on top. main.js names the moment from the match's own
// events; nothing here feeds back into the rules. Reduced motion draws none of it.
/* global THREE */
import { INK } from './look.js';

// panel: the comic sheet; lines: focus lines 0-1; push: how far the camera leans in 0-1; ring: feet; shards: how many
export const MOMENTS = {
  dunk: { panel: true, lines: 1, push: 0.24, roll: 0.03, ring: 13, shards: 26 },
  block: { panel: true, lines: 0.8, push: 0.17, roll: -0.022, ring: 0, shards: 14 },
  buzzer: { panel: false, lines: 1, push: 0.2, roll: 0.02, ring: 16, shards: 34 },
  andone: { panel: false, lines: 0.7, push: 0.16, roll: 0.015, ring: 9, shards: 12 },
  three: { panel: false, lines: 0.4, push: 0.07, roll: 0, ring: 10, shards: 14 },
  steal: { panel: false, lines: 0.5, push: 0.12, roll: -0.012, ring: 6, shards: 0 },
};

const RING_FRAG = `
varying vec2 vUv; uniform float uT, uSeed; uniform vec3 uC, uK;
float h1(float n) { return fract(sin(n * 91.7) * 4375.5); }
void main() {
  vec2 p = vUv * 2.0 - 1.0; float r = length(p), a = (atan(p.y, p.x) / 6.28318 + 0.5) * 36.0, f = fract(a);
  float n = mix(h1(floor(a) + uSeed), h1(mod(floor(a) + 1.0, 36.0) + uSeed), f * f * (3.0 - 2.0 * f));
  float R = 0.92 * (1.0 - pow(1.0 - uT, 3.0)), w = 0.075 * (1.0 - uT) * (0.7 + 0.6 * n), d = abs(r - R + w * 0.5);
  if (d > w * 0.5 + 0.012) discard;                       // a brushed band with an inked edge, thinning as it runs out
  gl_FragColor = vec4(d > w * 0.5 - 0.006 ? uK : uC, 1.0);
}`;

export function makeImpact(scene) {
  const rings = [0, 1].map(() => {
    const m = new THREE.ShaderMaterial({ uniforms: { uT: { value: 1 }, uSeed: { value: 0 }, uC: { value: new THREE.Color() }, uK: { value: new THREE.Color(INK) } }, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: RING_FRAG });
    const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), m);
    q.position.y = 0.05; q.visible = false; q.frustumCulled = false; scene.add(q);
    return { q, m, t: 1, size: 1 };
  });
  const N = 60, tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-0.3, -0.16, 0, 0.34, -0.1, 0, -0.02, 0.3, 0], 3)); tri.setIndex([0, 1, 2]);
  const bits = new THREE.InstancedMesh(tri, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), N);
  bits.count = 0; bits.visible = false; bits.frustumCulled = false; scene.add(bits);
  const S = [], M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = new THREE.Vector3(), K = new THREE.Vector3(), ink = new THREE.Color(INK), chalk = new THREE.Color('#F6EFDF');
  const T = new THREE.Vector3(), q0 = new THREE.Quaternion();
  let nextRing = 0, push = null;
  const api = {
    // at: world feet { x, y, z }; colour: the team's rim colour
    fire(kind, at, colour) {
      const o = MOMENTS[kind]; if (!o) return null;
      if (o.ring) { const r = rings[nextRing++ % rings.length]; r.t = 0; r.size = o.ring; r.q.position.x = at.x; r.q.position.z = at.z; r.m.uniforms.uC.value.copy(colour); r.m.uniforms.uSeed.value = nextRing * 7; }
      for (let k = 0; k < o.shards; k++) {
        if (S.length >= N) S.shift();
        const a = (k / o.shards) * 6.283 + Math.random() * 0.5, v = 7 + Math.random() * 13;
        S.push({ x: at.x, y: at.y, z: at.z, vx: Math.cos(a) * v, vy: 3 + Math.random() * 13, vz: Math.sin(a) * v * 0.8, a, w: 5 + Math.random() * 9, s: 0.55 + Math.random() * 1.1, t: 0, life: 0.55 + Math.random() * 0.4, c: k % 3 === 0 ? ink : k % 3 === 1 ? chalk : colour.clone() });
      }
      if (o.push) push = { t: 0, k: o.push, roll: o.roll, x: at.x, y: Math.max(3, at.y * 0.75), z: at.z };
      api.last = kind; api.count = (api.count || 0) + 1;
      return o;
    },
    clear() { S.length = 0; push = null; bits.visible = false; for (const r of rings) { r.t = 1; r.q.visible = false; } },
    update(dt) {
      for (const r of rings) { r.t = Math.min(1, r.t + dt / 0.55); r.q.visible = r.t < 1; if (r.q.visible) { r.m.uniforms.uT.value = r.t; r.q.scale.setScalar(r.size); } }
      for (let k = S.length - 1; k >= 0; k--) {
        const b = S[k]; b.t += dt; if (b.t > b.life) { S.splice(k, 1); continue; }
        const drag = Math.exp(-dt * 2.2); b.vx *= drag; b.vz *= drag; b.vy = b.vy * drag - 26 * dt; b.x += b.vx * dt; b.y = Math.max(0.06, b.y + b.vy * dt); b.z += b.vz * dt;
      }
      S.forEach((b, k) => { const s = b.s * Math.min(1, (b.life - b.t) * 6); bits.setMatrixAt(k, M.compose(P.set(b.x, b.y, b.z), Q.setFromEuler(E.set(b.t * b.w, b.a, b.t * b.w * 0.7)), K.setScalar(s))); bits.setColorAt(k, b.c); });
      bits.count = S.length; bits.visible = S.length > 0;
      if (S.length) { bits.instanceMatrix.needsUpdate = true; bits.instanceColor.needsUpdate = true; }
    },
    // lean the finished game camera toward the play and let it settle back
    camera(cam, dt) {
      if (!push) return;
      push.t += dt;
      const e = push.t < 0.09 ? push.t / 0.09 : Math.exp(-(push.t - 0.09) / 0.3), a = push.k * e;
      if (push.t > 1.6) { push = null; return; }
      T.set(push.x, push.y, push.z); q0.copy(cam.quaternion);
      cam.position.lerp(T, a); cam.lookAt(T); cam.quaternion.slerpQuaternions(q0, cam.quaternion.clone(), a * 0.9); cam.rotateZ(push.roll * e);
      cam.updateMatrixWorld();
    },
    info: () => ({ last: api.last || null, count: api.count || 0, shards: S.length, push: !!push }),
  };
  return api;
}

// Floor marks: a brushed ring in the team's colour under every player with a notch the way he faces; yours is gold,
// larger, with an arrow.
export function makeMarks(scene) {
  const N = 10, g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), you = new THREE.InstancedBufferAttribute(new Float32Array(N), 1);
  g.setAttribute('aYou', you);
  const m = new THREE.ShaderMaterial({ uniforms: { uK: { value: new THREE.Color(INK) } }, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    vertexShader: 'attribute float aYou; varying vec2 vP; varying vec3 vC; varying float vY; void main() { vP = vec2(position.x, position.z); vC = instanceColor; vY = aYou; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec2 vP; varying vec3 vC; varying float vY; uniform vec3 uK;
void main() {
  float r = length(vP), aa = fwidth(r) * 1.2, w = mix(0.026, 0.075, vY);
  float ring = abs(r - 0.66) - w;                                                 // the ring
  float tip = max(abs(vP.x) * mix(1.5, 1.15, vY) + (vP.y - mix(0.88, 0.99, vY)) * 0.8, 0.7 - vP.y); // the pointer, ahead of the feet
  float d = min(ring, tip), k = 0.035;
  float a = 1.0 - smoothstep(k - aa, k + aa, d);
  if (a < 0.02) discard;
  gl_FragColor = vec4(mix(vC, uK, smoothstep(-aa, aa, d)), a * mix(0.8, 1.0, vY));
}` });
  const q = new THREE.InstancedMesh(g, m, N), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), gold = new THREE.Color('#FFC52E'), white = new THREE.Color(1, 1, 1);
  q.setColorAt(0, white); q.count = 0; q.visible = false; q.frustumCulled = false; q.renderOrder = 1; scene.add(q);
  return {
    // list: [{ x, z, head, colour, you }] in world feet
    set(list) {
      q.count = Math.min(N, list.length); q.visible = q.count > 0;
      for (let i = 0; i < q.count; i++) { const o = list[i], s = o.you ? 2.5 : 1.75; q.setMatrixAt(i, M.compose(P.set(o.x, 0.045 + i * 0.0005, o.z), Q.setFromAxisAngle(Y, o.head), S.set(s, 1, s))); q.setColorAt(i, o.you ? gold : o.colour); you.array[i] = o.you ? 1 : 0; }
      if (q.count) { q.instanceMatrix.needsUpdate = true; q.instanceColor.needsUpdate = true; you.needsUpdate = true; }
    },
    count: () => (q.visible ? q.count : 0),
  };
}
