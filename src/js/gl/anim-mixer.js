// Clip animation for the 3D players: CMU motion capture retargeted in Blender (art-src/blender/anim/retarget_cmu.py)
// and clips keyed by hand (art-src/anim/keyed.mjs), streamed in the HQ "anims" package (tools/build-anims.mjs).
//
// A clip stores, per bone and frame, the same rotation players3d.js applyPose takes: a turn in the character's own
// frame (x = its left, y = up, z = forward) on top of the rest pose, composed down the hierarchy. So one clip
// drives the HQ bodies and the lite mannequins alike, and blends with the procedural poses.
//
// Per player and frame (mix): a locomotion base (stance ↔ jog ↔ run by speed with one shared stride phase, or the
// defensive slide), an upper-body layer (the dribble, synced to the sim's bounce), then one-shots (jumper timed by
// the shot meter, layup or dunk by the sim's shot type, pass, steal, block, celebrations) crossfaded in and out.
// Display only: nothing here feeds back into the rules.
/* global THREE */
import { inkOn } from './look.js';

export const MASKS = {};
export const BONES19 = ['hips', 'spine', 'chest', 'neck', 'head', 'clavicle_L', 'clavicle_R', 'upperarm_L', 'upperarm_R', 'forearm_L', 'forearm_R',
  'hand_L', 'hand_R', 'thigh_L', 'thigh_R', 'shin_L', 'shin_R', 'foot_L', 'foot_R'];
const MIRROR = Object.fromEntries(BONES19.map((n) => [n, n.endsWith('_L') ? n.slice(0, -1) + 'R' : n.endsWith('_R') ? n.slice(0, -1) + 'L' : n]));
const UPPER = { spine: 0.5, chest: 1, neck: 0.6, head: 0.4, clavicle_L: 1, clavicle_R: 1, upperarm_L: 1, upperarm_R: 1, forearm_L: 1, forearm_R: 1, hand_L: 1, hand_R: 1 };
const ARM_R = { clavicle_R: 1, upperarm_R: 1, forearm_R: 1, hand_R: 1, chest: 0.35, spine: 0.2 };
const LOWER = { hips: 1, thigh_L: 1, thigh_R: 1, shin_L: 1, shin_R: 1, foot_L: 1, foot_R: 1 };
const ALL = Object.fromEntries(BONES19.map((n) => [n, 1]));

export const A = { clips: null, mode: 'mixer', lab: null, seen: new Set(), stats: { players: 0, ms: 0 } };

// pkg: { 'anims.json': header, 'anims.bin': ArrayBuffer } → clips { name: { n, fps, dur, loop, speed, q: {bone: Float32Array}, dy, c, marks } }
export function loadAnims(pkg) {
  const head = pkg['anims.json'], bin = pkg['anims.bin'];
  const i16 = new Int16Array(bin);
  const clips = {};
  for (const [name, h] of Object.entries(head.clips)) {
    const q = {};
    for (const [bone, off] of Object.entries(h.q)) {
      const a = new Float32Array(h.n * 4);
      for (let k = 0; k < a.length; k++) a[k] = i16[off + k] / 32767;
      q[bone] = a;
    }
    clips[name] = { name, n: h.n, fps: h.fps, dur: h.n / h.fps, loop: h.loop, speed: h.speed || 0, q, dy: h.dy ? Float32Array.from(h.dy) : null, c: h.c || null, marks: h.marks || {}, mask: h.mask || null };
  }
  A.clips = clips;
  return clips;
}
export const animsReady = () => !!A.clips && A.mode === 'mixer';

// ---------------------------------------------------------------- poses
// A pose: one quaternion per bone (identity = rest), a hips height change (model metres) and foot contacts.
export function makePose() {
  const q = {};
  for (const n of BONES19) q[n] = new THREE.Quaternion();
  return { q, dy: 0, c: 0 };
}
function readQ(clip, bone, f, out) {
  const a = clip.q[bone];
  if (!a) { out.x = out.y = out.z = 0; out.w = 1; return out; }
  const k = f * 4;
  out.x = a[k]; out.y = a[k + 1]; out.z = a[k + 2]; out.w = a[k + 3];
  return out;
}
const _q0 = { x: 0, y: 0, z: 0, w: 1 }, _q1 = { x: 0, y: 0, z: 0, w: 1 };
let _qb = null;
let _e = null;
// sample a clip at time t (seconds) into pose; mirror swaps sides and reflects the turns across the body's midline
export function sampleClip(clip, t, pose, mirror = false) {
  let u = t * clip.fps;
  const n = clip.n;
  if (!_qb) { _qb = new THREE.Quaternion(); _e = new THREE.Euler(); }
  if (clip.loop) { u %= n; if (u < 0) u += n; } else u = Math.max(0, Math.min(n - 1, u));
  const f0 = Math.floor(u), f1 = clip.loop ? (f0 + 1) % n : Math.min(n - 1, f0 + 1), w = u - f0;
  for (const n2 of BONES19) {
    const src = mirror ? MIRROR[n2] : n2;
    readQ(clip, src, f0, _q0); readQ(clip, src, f1, _q1);
    const o = pose.q[n2];
    o.set(_q0.x, _q0.y, _q0.z, _q0.w);
    _qb.set(_q1.x, _q1.y, _q1.z, _q1.w);
    o.slerp(_qb, w);
    if (mirror) { o.y = -o.y; o.z = -o.z; }
  }
  pose.dy = clip.dy ? clip.dy[f0] + (clip.dy[f1] - clip.dy[f0]) * w : 0;
  let c = clip.c ? clip.c[w < 0.5 ? f0 : f1] : 0;
  if (mirror) c = ((c & 1) << 1) | ((c >> 1) & 1);
  pose.c = c;
  return pose;
}
// out ← out blended toward src by w (per-bone mask weights, 1 when no mask)
export function blendPose(out, src, w, mask = ALL) {
  if (w <= 0) return out;
  for (const n of BONES19) {
    const m = mask[n]; if (!m) continue;
    out.q[n].slerp(src.q[n], Math.min(1, w * m));
  }
  const ml = mask === UPPER || mask === ARM_R ? 0 : 1;
  out.dy += (src.dy - out.dy) * Math.min(1, w * ml);
  if (w * ml >= 0.5) out.c = src.c;
  return out;
}
export function copyPose(out, src) { for (const n of BONES19) out.q[n].copy(src.q[n]); out.dy = src.dy; out.c = src.c; return out; }

// an extra turn (model-frame Euler, YXZ) on top of a bone's clip turn
function addTurn(q, x, y, z) { _e.set(x, y, z, 'YXZ'); _qb.setFromEuler(_e); q.premultiply(_qb); }

// falling or rising with nothing else to play: knees soft, toes down, arms out for balance
let _air = null;
function airPose() {
  if (_air) return _air;
  const p = _air = makePose(), e = new THREE.Euler(), set = (n, x, y, z) => p.q[n].setFromEuler(e.set(x, y, z, 'YXZ'));
  set('thigh_L', -0.5, 0, 0.1); set('thigh_R', -0.18, 0, -0.1); set('shin_L', 0.85, 0, 0); set('shin_R', 0.5, 0, 0); set('foot_L', 0.45, 0, 0); set('foot_R', 0.45, 0, 0);
  set('spine', 0.12, 0, 0); set('upperarm_L', -0.35, 0, 0.55); set('upperarm_R', -0.35, 0, -0.55); set('forearm_L', -0.75, 0, 0.1); set('forearm_R', -0.75, 0, -0.1);
  return p;
}

// a jump shot in the air: the clip only crouches, so the legs straighten as the body climbs and hang long with the toes
// down, then soften again near the floor; once the ball is gone the guide hand falls away from the shooting hand
let _long = null;
function longShot(p, y, post) {
  if (!_long) { const e = new THREE.Euler(), q = (x, yy, z) => new THREE.Quaternion().setFromEuler(e.set(x, yy, z, 'YXZ'));
    _long = { thigh_L: q(-0.16, 0, 0.05), thigh_R: q(0.02, 0, -0.05), shin_L: q(0.3, 0, 0), shin_R: q(0.16, 0, 0), foot_L: q(0.55, 0, 0), foot_R: q(0.6, 0, 0), upperarm_L: q(-1.15, 0, 0.5), forearm_L: q(-0.9, 0, 0.15) }; }
  const w = 0.9 * smooth(clamp(y / 0.9, 0, 1)), a = 0.8 * smooth(clamp((post - 0.12) / 0.3, 0, 1));
  for (const n in _long) p.q[n].slerp(_long[n], n.includes('arm') ? a : w);
}

// ---------------------------------------------------------------- the per-player blend tree
const smooth = (t) => t * t * (3 - 2 * t);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function angDiff(a, b) { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; }

// the one-shot a sim action asks for (null: none)
function shotFor(ctx) {
  const pl = ctx.pl, act = pl.act;
  if (act === 'shoot') return 'jumper';
  if (act === 'layup') return pl.stype === 'dunk' ? (ctx.hash & 1 ? 'dunk2' : 'dunk1') : 'layup';
  if (act === 'jump') return 'block';
  if (act === 'pass') return 'pass';
  if (act === 'steal') return 'steal';
  if (act === 'ref3') return 'ref3';
  if (act === 'fold') return 'fold';
  if (act === 'celebrate') return ['celebrate1', 'celebrate2', 'celebrate3'][ctx.hash % 3];
  return null;
}

// st: the player's animation state (created on first use). Returns the pose for this frame, or null when the clips
// aren't loaded (the caller keeps the procedural pose).
export function mix(st, ctx, scale) {
  if (!animsReady()) return null;
  const C = A.clips;
  const t0 = performance.now();
  if (!st.mx) st.mx = { phase: Math.random(), base: makePose(), tmp: makePose(), up: makePose(), oneW: 0, oneName: '', oneTime: 0, relT: null, prevLat: 0, xo: false, xoT: 0 };
  const M = st.mx, pl = ctx.pl, dt = ctx.dt;
  // each player keeps their own rhythm: no two defenders bounce in step
  if (M.rate == null) { const h = ((ctx.hash || 0) * 0.6180339) % 1; M.rate = 0.86 + 0.28 * h; M.phase = h; }
  // velocity in the body frame (forward along the heading, lateral to its left)
  const vx = pl.vx || 0, vz = pl.vz || 0, sp = Math.hypot(vx, vz);
  const fwd = vx * Math.sin(st.head) + vz * Math.cos(st.head), lat = vx * Math.cos(st.head) - vz * Math.sin(st.head);
  // game feet → model metres for this player
  const spM = sp / scale;
  const air = (ctx.airY ?? pl.y ?? 0) > 0.05; // the drawn height (a jumper's load keeps the feet down a moment)
  const base = M.base, tmp = M.tmp;
  // the pose lab (tools/anim-lab.mjs): every player holds one clip frame
  if (A.lab && C[A.lab.clip]) { sampleClip(C[A.lab.clip], A.lab.t, base, !!A.lab.mirror); if (air) base.dy = Math.min(0, base.dy); return base; }
  // ---- locomotion
  const slide = ctx.defending && !ctx.chasing && Math.abs(lat) > Math.abs(fwd) * 0.8;
  if (slide && C.slide) {
    const s = C.slide, rate = clamp(Math.abs(lat) / scale / Math.max(0.3, s.speed), 0, 2.2);
    M.phase += rate * dt / s.dur;
    // the take's performer steps to their right (mirror for a slide to the left)
    sampleClip(s, M.phase * s.dur, base, lat > 0);
    sampleClip(C.dstance || C.stance, st.t * M.rate, tmp);
    blendPose(base, tmp, 1 - smooth(clamp(Math.abs(lat) / 4, 0, 1)), LOWER);
  } else {
    const jog = C.jog, run = C.run;
    const wRun = smooth(clamp((spM - jog.speed) / Math.max(0.1, run.speed - jog.speed), 0, 1));
    // one shared phase, advanced by ground covered per stride of the blended clip
    const stride = (jog.speed * jog.dur) * (1 - wRun) + (run.speed * run.dur) * wRun;
    const dir = fwd < -2 && !ctx.hasBall ? -1 : 1; // backpedal: the jog runs backwards
    M.phase += dir * spM * dt / Math.max(0.5, stride);
    // at a full run (a sprint) the blend is the run clip alone: sample only that one
    if (wRun >= 1) sampleClip(run, M.phase * run.dur, base);
    else { sampleClip(jog, M.phase * jog.dur, base); if (wRun > 0) { sampleClip(run, M.phase * run.dur, tmp); blendPose(base, tmp, wRun); } }
    const wStand = 1 - smooth(clamp((spM - 0.25) / 1.2, 0, 1));
    // standing: the keyed idle, or the defender's low stance
    const still = ctx.defending && !ctx.chasing && C.dstance ? C.dstance : C.idle || C.stance;
    if (wStand > 0) { sampleClip(still, st.t * M.rate, tmp); blendPose(base, tmp, wStand); }
  }
  // ---- the dribble, on the upper body, in time with the ball's bounce (sim: ball height = |sin(dp)|)
  if (ctx.hasBall && !ctx.holdBall && C.dribble) {
    const ph = ctx.dribblePhase != null ? ctx.dribblePhase : (st.t * 1.35) % 1;
    // the clip's hand top is its first frame; the ball tops out at phase 0.5
    const left = ctx.dribHand === 'L', s = left ? -1 : 1;
    sampleClip(C.dribble, ((ph + 0.5) % 1) * C.dribble.dur, tmp, left);
    // the performer bounced it in front of the belly: the dribbling arm moves out to the side
    addTurn(left ? tmp.q.upperarm_L : tmp.q.upperarm_R, -0.12, 0, -0.5 * s);
    addTurn(left ? tmp.q.forearm_L : tmp.q.forearm_R, 0, 0.35 * s, 0);
    blendPose(base, tmp, 1, UPPER);
    // standing or walking with the ball, the hips sit low over bent knees (the leg IK keeps the feet on the floor)
    if (inkOn() && !air) { const low = 1 - smooth(clamp((spM - 0.6) / 2.4, 0, 1)); base.dy -= 0.085 * low; addTurn(base.q.spine, 0.2 * low, 0, 0); addTurn(base.q.neck, -0.16 * low, 0, 0); }
    // a crossover when the handler cuts back across the body
    if (C.crossover && M.cross && M.xoT <= 0) { M.xoT = C.crossover.dur / 1.6; M.xo = ctx.dribHand === 'R'; }
    M.cross = false;
  }
  if (Math.abs(lat) > 2) M.prevLat = lat;
  if (M.xoT > 0 && ctx.hasBall && C.crossover) {
    M.xoT -= dt;
    const T = C.crossover.dur / 1.6, u = 1 - M.xoT / T, w = smooth(clamp(Math.min(u, 1 - u) * 6, 0, 1));
    sampleClip(C.crossover, u * C.crossover.dur, tmp, !!M.xo);
    blendPose(base, tmp, w, UPPER);
  } else M.xoT = 0;
  // ---- weight: the body leans into a start, sits back on a stop and tips into a cut
  if (dt > 1e-3 && dt < 0.1 && M.pf != null) {
    const ease = Math.min(1, dt * 6), on = air ? 0 : 1;
    M.lf = (M.lf || 0) + (clamp((fwd - M.pf) / dt * 0.007, -0.2, 0.24) * on - (M.lf || 0)) * ease;
    M.ll = (M.ll || 0) + (clamp((lat - M.pl) / dt * 0.006, -0.18, 0.18) * on - (M.ll || 0)) * ease;
    addTurn(base.q.hips, M.lf * 0.5, 0, -M.ll * 0.5); addTurn(base.q.spine, M.lf * 0.6, 0, -M.ll * 0.6);
  }
  M.pf = fwd; M.pl = lat;
  // ---- one-shots
  let want = ctx.hang && M.oneName ? M.oneName : shotFor(ctx); // (a dunker still on the rim is still dunking)
  // a shot is over once the shooter is back on the floor: the arms come down instead of waiting for the sim's next move
  if (want !== M.done) M.done = null;
  if (want && want === M.oneName && M.relT != null && M.post > 0.42 && !air) M.done = want;
  if (M.done) want = null;
  if (want && C[want]) {
    if (want !== M.oneName) { M.oneName = want; M.oneTime = 0; M.relT = null; A.seen.add(want); }
    M.oneW = dt < 1e-4 ? 1 : Math.min(1, M.oneW + dt / 0.12); // a still redraw (a frozen replay) shows the pose at once
  } else {
    M.oneW = dt < 1e-4 && ctx.snap ? 0 : Math.max(0, M.oneW - dt / (M.done ? (inkOn() ? 0.17 : 0.26) : 0.15)); // (a cut to a still drops the last scene's pose at once)
    if (M.oneW === 0) { M.oneName = ''; M.relT = null; }
  }
  if (M.oneW > 0 && M.oneName) {
    const clip = C[M.oneName], mk = clip.marks;
    M.oneTime += dt;
    let t;
    if (M.oneName === 'jumper' || M.oneName === 'layup' || M.oneName.startsWith('dunk')) {
      // up to the release the shot meter sets the clip time; after it, real time to the landing
      const a = mk.start || 0, r = mk.release != null ? mk.release : clip.dur * 0.6;
      if (!ctx.released && want) { t = a + (r - a) * clamp(ctx.meterF, 0, 1); M.relT = t; M.post = 0; }
      else {
        // the follow-through holds: a tenth of a second at speed, then a third of speed down to the landing
        if (M.relT == null) { M.relT = r; M.post = 0; }
        M.post += dt;
        // an early release still reaches the set point (in 0.08 s) before the follow-through
        const rr = Math.max(M.relT, r), q = Math.min(1, M.post / 0.08);
        t = q < 1 ? M.relT + (rr - M.relT) * q : rr + Math.min(M.post - 0.08, 0.06) + Math.max(0, M.post - 0.14) * 0.85;
      }
    } else t = (mk.start || 0) + M.oneTime;
    sampleClip(clip, t, tmp);
    // the follow-through is held for a moment, then both arms come down on the way to the floor
    if (inkOn() && M.oneName === 'jumper' && ctx.released && M.post > 0.18) blendPose(tmp, airPose(), smooth(clamp((M.post - 0.16) / 0.18, 0, 1)), UPPER);
    if (inkOn() && M.oneName === 'jumper' && air) longShot(tmp, ctx.airY ?? pl.y ?? 0, ctx.released ? M.post || 0 : 0);
    // the sim flies the body (pl.y); the clip only crouches it
    if (air || mk.noLift) tmp.dy = Math.min(0, tmp.dy);
    const mask = clip.mask === 'upper' ? UPPER : clip.mask === 'armR' ? ARM_R : ALL;
    blendPose(base, tmp, smooth(M.oneW), mask);
  }
  if (air && !M.oneName) base.dy = Math.min(0, base.dy);
  // landing: the hips sink and the knees take it (the leg IK keeps the feet on the floor)
  // (the higher the fall the deeper and longer the give, with the chest folding over it and the arms dropping through)
  M.airW = clamp((M.airW || 0) + (air && !want ? dt / 0.1 : -dt / 0.12), 0, 1);
  if (M.airW > 0) blendPose(base, airPose(), smooth(M.airW) * (1 - smooth(M.oneW)));
  if (air) M.peak = Math.max(M.peak || 0, ctx.airY ?? pl.y ?? 0);
  if (M.wasAir && !air) { M.landT = 0.22 + 0.06 * Math.min(4, M.peak || 0); M.landD = (0.07 + 0.035 * Math.min(4, M.peak || 0)) * (inkOn() ? 1.6 : 1); M.land = M.landT; M.peak = 0; }
  M.wasAir = air;
  if (M.land > 0) {
    M.land = Math.max(0, M.land - dt);
    const u = 1 - M.land / M.landT, g = Math.sin(Math.PI * Math.pow(u, 0.7)); // quick to sink, slow to rise
    base.dy -= M.landD * g;
    addTurn(base.q.spine, M.landD * 2.2 * g, 0, 0); addTurn(base.q.neck, -M.landD * 1.4 * g, 0, 0);
  }
  A.stats.ms += performance.now() - t0; A.stats.players++;
  return base;
}
Object.assign(MASKS, { UPPER, LOWER, ARM_R, ALL });
