// Post-processing: the frame renders into a half-float (HDR) target and one merged effect pass finishes it:
// bloom on the emitters (lamps, scoreboards, LED ribbons, the rim flash: anything brighter than white),
// neutral tone mapping, the ink grade (grade.js), and then anti-aliasing. pmndrs postprocessing and N8AO come in
// the vendored bundle as THREE.PP and THREE.N8AOPostPass; nothing else in the game touches them. The low tier
// skips all of this and renders straight to the canvas.
// Replays and close-ups (setCinema) add, on high, a depth of field focused on the subject and a camera-motion
// blur (each pixel smeared along its screen motion since the last frame, rebuilt from depth); medium gets a vignette.
/* global THREE */
import { LOOK } from './look.js';
import { makeInkGrade } from './grade.js';

// High: 4× MSAA in the scene target, full-strength bloom. Medium: half-resolution bloom. Both smooth the finished frame (FXAA). Low: no composer.
const TIERS = { high: { msaa: 4, bloomScale: 1 }, medium: { msaa: 0, bloomScale: 0.5 } };

// emitters are authored brighter than 1.0 (scene3d/venue3d multiply their colors by this), so only they bloom
export const GLOW = 3.2;

// camera-motion blur: reproject each pixel's world position with last frame's view-projection
const BLUR_FRAG = `
uniform mat4 uInvVP, uPrevVP;
uniform vec3 uCam;
uniform float uAmount, uSharp;
void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  vec4 ndc = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 wp = uInvVP * ndc; wp /= wp.w;
  vec4 pp = uPrevVP * wp; pp.xy /= pp.w;
  // only what lies well behind the subject smears: the subject and everything nearer stay sharp
  float far = smoothstep(uSharp, uSharp * 1.6, distance(wp.xyz, uCam));
  vec2 vel = (uv - (pp.xy * 0.5 + 0.5)) * uAmount * far;
  float L = length(vel);
  if (L > 0.012) vel *= 0.012 / L;
  vec4 acc = inputColor;
  for (int i = 1; i < 8; i++) acc += texture2D(inputBuffer, uv - vel * (float(i) / 7.0));
  outputColor = acc / 8.0;
}`;
function makeBlur(PP) {
  class CameraBlur extends PP.Effect {
    constructor() {
      super('CameraBlur', BLUR_FRAG, { attributes: PP.EffectAttribute.DEPTH, uniforms: new Map([['uInvVP', new THREE.Uniform(new THREE.Matrix4())], ['uPrevVP', new THREE.Uniform(new THREE.Matrix4())], ['uAmount', new THREE.Uniform(0.6)], ['uCam', new THREE.Uniform(new THREE.Vector3())], ['uSharp', new THREE.Uniform(30)]]) });
    }
  }
  return new CameraBlur();
}

// tones are mapped with Khronos' neutral curve: painted colours stay true and only real lamps burn out
export const plainTone = () => THREE.NeutralToneMapping;
export function makePost(renderer, scene, camera, tier) {
  const cfg = TIERS[tier];
  if (!cfg) { renderer.toneMapping = plainTone(); return null; }
  const PP = THREE.PP;
  // the tone-mapping effect does the work now: the scene target stays linear HDR
  renderer.toneMapping = THREE.NoToneMapping;
  const composer = new PP.EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: cfg.msaa });
  const base = new PP.RenderPass(scene, camera); composer.addPass(base);
  // cinema: depth of field and motion blur in HDR, before the grade; off in live play. High only: on a phone (medium) the
  // half-resolution bokeh smeared the wall text and pennants into blotches, so a replay there stays sharp and gets the vignette.
  const dof = tier === 'high' ? new PP.DepthOfFieldEffect(camera, { focusDistance: 30, focusRange: 12, bokehScale: 5, resolutionScale: 0.5 }) : null;
  if (dof) dof.target = new THREE.Vector3();
  const blur = tier === 'high' ? makeBlur(PP) : null;
  const cine = dof ? new PP.EffectPass(camera, dof, blur) : null;
  if (cine) { cine.enabled = false; composer.addPass(cine); }
  const vig = new PP.VignetteEffect({ offset: 0.3, darkness: 0.0 });
  const bloom = new PP.BloomEffect({ luminanceThreshold: 1.05, luminanceSmoothing: 0.25, intensity: LOOK.preset.bloom, mipmapBlur: true, radius: 0.78, resolutionScale: cfg.bloomScale });
  const tone = new PP.ToneMappingEffect({ mode: PP.ToneMappingMode.NEUTRAL });
  const inkGrade = makeInkGrade(PP, renderer);
  inkGrade.preset(LOOK.preset);
  composer.addPass(new PP.EffectPass(camera, bloom, tone, inkGrade.effect, vig));
  // edges are drawn in the shaders too (shade, kit, panels), which MSAA cannot reach: smooth the finished frame
  composer.addPass(new PP.EffectPass(camera, new PP.FXAAEffect()));
  const vp = new THREE.Matrix4(), prevVP = new THREE.Matrix4();
  let primed = false;
  const lastPos = new THREE.Vector3();
  return {
    tier, composer, ink: inkGrade, bloomScale: cfg.bloomScale, bloomLow: false, hasDof: !!dof, cinema: false, // hasDof, cinema: read by the tests

    // the governor's first, cheapest step
    setBloomScale(k) { bloom.resolution.scale = k; this.bloomLow = true; composer.setSize(renderer.domElement.width / renderer.getPixelRatio(), renderer.domElement.height / renderer.getPixelRatio(), false); },
    // on: a replay or close-up camera; focus: the subject's world position
    setCinema(on, focus) {
      this.cinema = !!on;
      if (cine) cine.enabled = !!on;
      vig.darkness = on ? 0.22 : 0.0;
      if (on && focus && dof) dof.target.copy(focus);
      if (!on) primed = false;
    },
    render(dt) {
      if (blur && cine && cine.enabled) {
        camera.updateMatrixWorld();
        vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        // a cut (the camera jumped) starts clean: no smear across it
        if (!primed || camera.position.distanceTo(lastPos) > 2.5) prevVP.copy(vp);
        primed = true; lastPos.copy(camera.position);
        blur.uniforms.get('uInvVP').value.copy(vp).invert();
        blur.uniforms.get('uPrevVP').value.copy(prevVP);
        // a step(n) hook draws one frame for many ticks: scale the smear to one 60 Hz frame
        blur.uniforms.get('uAmount').value = Math.min(1, (1 / 60) / Math.max(dt || 1 / 60, 1 / 240)) * 0.7;
        blur.uniforms.get('uCam').value.copy(camera.position);
        blur.uniforms.get('uSharp').value = camera.position.distanceTo(dof.target) + 8;
        prevVP.copy(vp);
      }
      composer.render(dt);
    },
    setPreset(p) { inkGrade.preset(p); bloom.intensity = p.bloom; },
    setSize(w, h) { composer.setSize(w, h, false); inkGrade.setSize(w * renderer.getPixelRatio(), h * renderer.getPixelRatio()); },
    dispose() { composer.dispose(); inkGrade.dispose(); renderer.toneMapping = plainTone(); },
  };
}
