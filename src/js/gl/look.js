// The ink look: the settings and shared uniforms behind the comic-style 3D view. Every toon surface, outline and the
// colour grade read the same uniform objects, so the whole frame changes together (a new gym, a resize, Full Steam).
// ink-material.js holds the shaders that use them; grade.js finishes the frame.
//
// `?look=old` keeps the earlier broadcast look while the new one is being judged (a development switch).
/* global THREE */

export const LOOK = { style: 'ink', u: null, preset: null, steam: 0 };
export const inkOn = () => LOOK.style === 'ink';
export function readStyle(search) { LOOK.style = /[?&]look=old\b/.test(search || '') ? 'old' : 'ink'; }

export const INK = '#0F0B16'; // line colour: a warm near-black, never pure black

// Light moods. Colours are sRGB hex; `key` is the direction toward the main light in world space (x along the court,
// y up, z toward the camera). Shade is a colour of its own: surfaces in shadow turn richer and cooler, not black.
const GYM = {
  key: [-0.5, 0.72, 0.55], keyC: '#FFF3DF', keyK: 1.06, shade: '#9084B8', shadeK: 0.66, fill: '#6F86C8', fillK: 0.16,
  bounce: '#E39A56', bounceK: 0.22, envRim: '#BFE3FF', envRimK: 1.1, dusk: '#8A74B8',
  hemi: 0.8, sun: 1.5, crowdDim: 0.36, floorGain: 1.22, shellGain: 0.92,
  exposure: 1.08, bloom: 0.9, saturation: 1.06, contrast: 1.06, shadowTint: '#3B2F78', highTint: '#FFE2B0', split: 0.12, vignette: 0.3,
};
const ARENA = {
  ...GYM, key: [-0.35, 0.86, 0.42], keyC: '#F6F4FF', shade: '#6E74C4', shadeK: 0.56, fill: '#4F78E0', fillK: 0.2, bounce: '#D9A066', envRim: '#8FC4FF', envRimK: 1.3, dusk: '#5F78D8',
  hemi: 0.5, sun: 1.6, crowdDim: 0.33, floorGain: 1.2, shellGain: 0.95, shadowTint: '#1E2A78', highTint: '#FFE9C4', split: 0.16, vignette: 0.38,
};
export function presetFor(v) { return v && v.kind === 'arena' ? ARENA : GYM; }

const col = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);

export function initLook() {
  const val = (value) => ({ value });
  LOOK.u = {
    uInkTime: val(0), uInkPx: val(1), uInkProj: val(1000), uInkRes: val(new THREE.Vector2(1280, 720)), uInkDots: val(1),
    uInkKey: val(new THREE.Vector3(0, 1, 0)), uInkKeyC: val(new THREE.Color(1, 1, 1)), uInkShade: val(new THREE.Color(0.4, 0.36, 0.6)),
    uInkFill: val(new THREE.Color()), uInkBounce: val(new THREE.Color()), uInkEnvRim: val(new THREE.Color()),
    uInkDusk: val(new THREE.Color()), uInkSteam: val(0), uInkSteamC: val(new THREE.Color('#FFD166')),
  };
  usePreset(GYM);
}
export function usePreset(p) {
  LOOK.preset = p;
  const u = LOOK.u;
  u.uInkKey.value.set(...p.key).normalize();
  u.uInkKeyC.value.copy(col(p.keyC, p.keyK)); u.uInkShade.value.copy(col(p.shade, p.shadeK)); u.uInkFill.value.copy(col(p.fill, p.fillK));
  u.uInkBounce.value.copy(col(p.bounce, p.bounceK)); u.uInkEnvRim.value.copy(col(p.envRim, p.envRimK));
  u.uInkDusk.value.set(p.dusk); u.uInkDusk.value.multiplyScalar(1 / (0.2126 * u.uInkDusk.value.r + 0.7152 * u.uInkDusk.value.g + 0.0722 * u.uInkDusk.value.b)); // a tint of brightness 1
}
// once a frame: the clock, the drawing-buffer size (dots and lines keep their size on screen) and the steam level
export function tickLook(time, camera, bufW, bufH, tier) {
  const u = LOOK.u;
  u.uInkTime.value = time;
  u.uInkRes.value.set(bufW, bufH);
  u.uInkPx.value = Math.max(0.72, Math.min(bufW, bufH) / 900);
  u.uInkProj.value = camera.projectionMatrix.elements[5] * bufH / 2; // pixels per foot, one foot from the lens
  u.uInkDots.value = tier === 'low' ? 0 : 1;
  u.uInkSteam.value = LOOK.steam;
}

// A team's rim light: its liveliest colour, lifted until it glows against a dark crowd (a black-and-gold school rims gold).
export function rimColor(kit, out = new THREE.Color()) {
  let best = null;
  const hsl = {};
  for (const hex of [kit.jersey, kit.trim, kit.band, kit.shorts]) {
    if (!hex) continue;
    out.set(hex).getHSL(hsl, THREE.SRGBColorSpace);
    const life = hsl.s * (1 - Math.abs(2 * hsl.l - 1)) + (hex === kit.jersey && !kit.light ? 0.12 : 0);
    if (!best || life > best.life) best = { life, h: hsl.h, s: hsl.s, l: hsl.l };
  }
  return out.setHSL(best.h, Math.min(1, best.s * 1.15), Math.max(0.62, Math.min(0.74, best.l)), THREE.SRGBColorSpace);
}
