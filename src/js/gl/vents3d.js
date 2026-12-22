// Steam vents (S4-01): slow plumes of steam rise from a few floor vents just outside the court, the way the spa town's
// bathhouses breathe on a cold morning. One camera-facing point sprite per puff, soft-edged and faint, drawn behind the
// players' action: out of bounds, so they never cover the ball or a player. Off on the lowest quality tier and under
// reduced motion. A few dozen points in one draw call: the cost is not measurable next to the venue.
/* global THREE */
import { inkOn } from './look.js';

// Court feet (x along the court, z across it) of the vents: the far corners and the baselines, all out of bounds.
export const VENT_SPOTS = [[-3.5, -4.5], [97.5, -4.5], [-6.5, 7], [100.5, 43]];
export const VENT_PUFFS = { high: 14, medium: 9, low: 0 }; // puffs rising from each vent, by quality tier
const LIFE = 5.5;    // seconds a puff lives
const RISE = 10;     // feet a puff climbs
const SIZE = [1.6, 6.5]; // world feet across: small at the grate, wide at the top
const ALPHA = 0.2;   // the most opaque a puff gets
const BOOST_ALPHA = 1, BOOST_SIZE = 0.4; // Hot Streak (S4-07): at a full steam gauge the plumes are twice as opaque and 40% wider, and swell all the time

export function makeVents(HL, HW) {
  const nMax = VENT_SPOTS.length * Math.max(...Object.values(VENT_PUFFS));
  const pos = new Float32Array(nMax * 3), size = new Float32Array(nMax), alpha = new Float32Array(nMax), turn = Float32Array.from({ length: nMax }, (_, i) => (i * 2.4) % 6.28);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aTurn', new THREE.BufferAttribute(turn, 1)); // each wisp curls its own way
  const mat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 600 }, uColor: { value: new THREE.Color(0xf1ece0) } },
    vertexShader: 'attribute float aSize, aAlpha, aTurn; varying float vA, vT; uniform float uScale; void main() { vT = aTurn; vec4 mv = modelViewMatrix * vec4(position, 1.0); vA = aAlpha; gl_PointSize = max(1.0, aSize * uScale / -mv.z); gl_Position = projectionMatrix * mv; }',
    // (ink: a drawn wisp, one curling chalk stroke with tapered ends and an ink edge; round puffs read as a bunch of bubbles)
    fragmentShader: inkOn()
      ? 'uniform vec3 uColor; varying float vA, vT; void main() { vec2 p = vec2(gl_PointCoord.x * 2.0 - 1.0, 1.0 - gl_PointCoord.y); float w = 0.17 * sin(3.1416 * p.y) * (1.25 - 0.6 * p.y), d = abs(p.x - 0.4 * sin(p.y * 5.4 + vT) * (0.3 + 0.7 * p.y)) - w, k = smoothstep(0.03, -0.03, d); gl_FragColor = vec4(mix(vec3(0.02, 0.015, 0.035), uColor * 1.25, k), smoothstep(0.1, 0.05, d) * step(0.015, w) * vA); }'
      : 'uniform vec3 uColor; varying float vA; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(uColor, smoothstep(1.0, 0.15, d) * vA); }',
    transparent: true, depthWrite: false, depthTest: true,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false; points.visible = false; points.renderOrder = 2;
  let drawn = -1;
  return {
    points, count: 0, boost: 0,
    // time in seconds, tier 'high' | 'medium' | 'low', off: reduced motion, boost: 0 to 1, how full the Hot Streak steam gauge is
    update(time, cam, renderer, tier, off, boost = 0) {
      this.boost = off ? 0 : boost;
      const puffs = off ? 0 : VENT_PUFFS[tier] || 0, per = inkOn() ? Math.ceil(puffs / 4) : puffs, V = VENT_SPOTS.length, n = per * V;
      if (!n) { points.visible = false; this.count = 0; return; }
      const fov = cam.fov * Math.PI / 180, h = renderer.getDrawingBufferSize(new THREE.Vector2()).y;
      mat.uniforms.uScale.value = h / (2 * Math.tan(fov / 2));
      for (let i = 0; i < n; i++) {
        const v = i % V, k = Math.floor(i / V), [vx, vz] = VENT_SPOTS[v];
        const t = (time / LIFE + k / per + v * 0.23) % 1;
        const slow = 0.55 + 0.45 * Math.sin(time * 0.31 + v * 2.3), breathe = slow + (1 - slow) * boost; // each vent swells and eases on its own slow beat; a full gauge holds them swollen
        const sway = Math.sin(t * 5 + i * 1.7) * 0.9 * t;
        pos[i * 3] = vx - HL + sway; pos[i * 3 + 1] = 0.4 + t * (inkOn() ? 3.6 + 6.4 * boost : RISE); pos[i * 3 + 2] = vz - HW + Math.cos(t * 4 + i) * 0.6 * t;
        size[i] = (SIZE[0] + (SIZE[1] - SIZE[0]) * t) * (1 + BOOST_SIZE * boost);
        if (inkOn()) size[i] = (2.6 + 2.2 * t) * (1 + 0.6 * boost) * (0.8 + 0.4 * ((i * 0.37) % 1)); // it stretches as it climbs
        alpha[i] = inkOn() ? (0.42 + 0.3 * boost) * breathe * Math.min(1, 7 * t * (1 - t)) : ALPHA * (1 + BOOST_ALPHA * boost) * breathe * Math.pow(Math.sin(Math.PI * t), 1.3);
      }
      if (drawn !== n) { geo.setDrawRange(0, n); drawn = n; }
      geo.attributes.position.needsUpdate = geo.attributes.aSize.needsUpdate = geo.attributes.aAlpha.needsUpdate = true;
      points.visible = true; this.count = n;
    },
  };
}
