// The ink look's finish: one effect after bloom and tone mapping that grades the frame and draws the comic panels.
//
// Grade: a contrast curve on brightness only (so painted colours keep their hue), shadows and highlights tinted
// apart, a vignette, a little grain, and in Full Steam a halftone frame in the team's colour.
// Impact panel: for a few frames after a dunk or a block the room is swapped for a flat sheet in the team's colour,
// cut by rays like the sunburst over a bathhouse door, with the player cut out in front in ink and chalk.
// Focus lines: ink wedges from the edges of the frame, for the moment after.
/* global THREE */

const FRAG = `
uniform float uSat, uCon, uSplit, uVig, uSteam, uGrain, uImpact, uSeed, uLines, uPx;
uniform vec3 uShadowTint, uHighTint, uSteamC, uPanelC, uInk, uChalk;
uniform vec2 uCentre;
uniform sampler2D tStar;
float gLum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float gHash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float gDot(vec2 uv, float size, float r) {
  vec2 q = mat2(0.70711, -0.70711, 0.70711, 0.70711) * (uv * resolution) / (size * uPx);
  float d = length(fract(q) - 0.5) * 1.41421, aa = 1.0 / (size * uPx);
  return 1.0 - smoothstep(r - aa, r + aa, d);
}
// the star's cut-out, grown by w pixels
float star(vec2 uv, float w) {
  if (w <= 0.0) return texture2D(tStar, uv).a;
  float m = 0.0;
  for (int i = 0; i < 12; i++) { float a = float(i) * 0.5236; m = max(m, texture2D(tStar, uv + vec2(cos(a), sin(a)) * w * uPx * texelSize).a); }
  return m;
}
vec3 panel(vec3 c, vec2 uv) {
  vec2 p = (uv - uCentre) * vec2(aspect, 1.0);
  float r = length(p), k = (atan(p.y, p.x) / 6.28318 + 0.5) * 28.0, id = floor(k), f = abs(fract(k) - 0.5) * 2.0;
  float h = gHash(id + uSeed * 31.0), aa = 1.5 * texelSize.y * 28.0 / max(6.28318 * r, 0.02);
  float ray = (1.0 - smoothstep(0.42 + 0.4 * h - aa, 0.42 + 0.4 * h + aa, f)) * smoothstep(0.0, 0.004, r - 0.15 - 0.2 * h);
  vec3 bg = mix(uPanelC, uInk, ray);
  bg = mix(bg, uChalk, gDot(uv, 15.0, clamp(1.05 - r * 2.5, 0.0, 0.95)));            // a chalk flash behind the hit, breaking into dots
  float l = gLum(c), cut = star(uv, 0.0);
  vec3 body = l < 0.2 ? uInk : l < 0.5 ? mix(uInk, uPanelC, 0.72) : l < 0.74 ? mix(uPanelC, uChalk, 0.62) : uChalk;
  if (c.r > 0.42 && c.b < c.r * 0.3) body = c.r > 0.72 ? vec3(1.0, 0.5, 0.12) : vec3(0.86, 0.33, 0.08); // the ball and the ring keep their orange
  vec3 o = mix(bg, uInk, star(uv, 11.0)); o = mix(o, uChalk, star(uv, 7.0)); o = mix(o, uInk, star(uv, 2.2));
  return mix(o, body, step(0.5, cut));
}
float wedges(vec2 uv) {
  vec2 p = (uv - uCentre) * vec2(aspect, 1.0);
  float r = length(p), k = (atan(p.y, p.x) / 6.28318 + 0.5) * 64.0, id = floor(k), f = abs(fract(k) - 0.5) * 2.0;
  float h = gHash(id * 1.7 + uSeed * 13.0), reach = (0.42 + 0.5 * h) / max(0.25, uLines);
  return step(0.45, h) * step(f, clamp((r - reach) * 1.6, 0.0, 0.85));
}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = clamp(inputColor.rgb, 0.0, 1.0);
  float l = max(gLum(c), 0.0005);
  float s = l * l * (3.0 - 2.0 * l), nl = mix(l, s, (uCon - 1.0) * 2.5); // brightness only: the hue stays put
  c *= nl / l;
  c = mix(vec3(nl), c, uSat);
  c = mix(c, c * (0.6 + 0.8 * uShadowTint), uSplit * 2.0 * (1.0 - smoothstep(0.0, 0.45, nl)));
  c = mix(c, c * (0.45 + 0.6 * uHighTint), uSplit * smoothstep(0.5, 1.0, nl));
  vec2 q = (uv - vec2(0.5, 0.46)) * vec2(1.0, 1.08);
  float v = smoothstep(0.36, 0.82, length(q));
  c *= 1.0 - v * uVig;
  c *= mix(vec3(1.0), vec3(0.82, 0.78, 1.12), uSteam);
  if (uSteam > 0.01) c = mix(c, uSteamC, gDot(uv, 9.0, clamp((length(q) - 0.56) * 2.2, 0.0, 0.6)) * uSteam * 0.7);
  c += (gHash(dot(floor(uv * resolution), vec2(1.0, 157.31)) * 0.013 + uSeed) - 0.5) * uGrain;
  if (uLines > 0.01) c = mix(c, uInk, wedges(uv) * 0.92);
  if (uImpact > 0.5) c = panel(c, uv);
  outputColor = vec4(clamp(c, 0.0, 1.0), inputColor.a);
}`;

const srgb = (hex, out = new THREE.Vector3()) => { const o = { r: 0, g: 0, b: 0 }; new THREE.Color(hex).getRGB(o, THREE.SRGBColorSpace); return out.set(o.r, o.g, o.b); };

export function makeInkGrade(PP, renderer) {
  const U = (v) => new THREE.Uniform(v);
  class InkGrade extends PP.Effect {
    constructor() {
      super('InkGrade', FRAG, { uniforms: new Map(Object.entries({
        uSat: U(1), uCon: U(1), uSplit: U(0), uVig: U(0), uSteam: U(0), uGrain: U(0.014), uImpact: U(0), uSeed: U(0), uLines: U(0), uPx: U(1),
        uShadowTint: U(srgb('#3B2F78')), uHighTint: U(srgb('#FFE2B0')), uSteamC: U(srgb('#FFD166')), uPanelC: U(srgb('#D4AF37')), uInk: U(srgb('#0F0B16')), uChalk: U(srgb('#F6EFDF')),
        uCentre: U(new THREE.Vector2(0.5, 0.5)), tStar: U(null),
      })) });
      this.inputColorSpace = THREE.SRGBColorSpace;
    }
  }
  const fx = new InkGrade(), u = (k) => fx.uniforms.get(k);
  // the star's silhouette: drawn small, only on the frames of a panel
  const rt = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
  const flat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false, side: THREE.DoubleSide, toneMapped: false });
  const stage = new THREE.Scene(); stage.overrideMaterial = flat; stage.matrixWorldAutoUpdate = false;
  u('tStar').value = rt.texture;
  const clear = new THREE.Color();
  return {
    effect: fx,
    preset(p) { u('uSat').value = p.saturation; u('uCon').value = p.contrast; u('uSplit').value = p.split; u('uVig').value = p.vignette; srgb(p.shadowTint, u('uShadowTint').value); srgb(p.highTint, u('uHighTint').value); },
    setSize(w, h) { rt.setSize(Math.max(4, w | 0), Math.max(4, h | 0)); u('uPx').value = Math.max(0.72, Math.min(w, h) / 900); },
    // o: { steam, steamC, panel (bool), panelC, lines 0-1, centre [u, v], seed }
    frame(o) {
      u('uSteam').value = o.steam || 0; if (o.steamC) srgb(o.steamC, u('uSteamC').value);
      u('uImpact').value = o.panel ? 1 : 0; if (o.panelC) srgb(o.panelC, u('uPanelC').value);
      u('uLines').value = o.lines || 0; u('uSeed').value = o.seed || 0;
      if (o.centre) u('uCentre').value.set(o.centre[0], o.centre[1]);
    },
    // roots: the objects to cut out (they stay where they are in the real scene; this only borrows them for a draw)
    drawStar(roots, camera) {
      const prev = renderer.getRenderTarget(), a = renderer.getClearAlpha(); renderer.getClearColor(clear);
      stage.children = roots;
      renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear();
      renderer.render(stage, camera);
      renderer.setRenderTarget(prev); renderer.setClearColor(clear, a);
      stage.children = [];
    },
    dispose() { rt.dispose(); flat.dispose(); },
  };
}
