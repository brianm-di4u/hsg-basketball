// Short landscape frames (REPORT "Fix: short-landscape layout (2026-12-11)"): the site player's landscape frame on a phone is about 863x256.
// There the classic court's scoreboard strip left the stage ~148 px tall: Pause and Sound sat on SHOOT (on the stick when left-handed) and
// SPRINT tucked under the scoreboard; the 3D gym's floating scoreboard covered SPRINT too. Every touch control must be fully on screen, no two
// may overlap, and no HUD panel (the scoreboard, the PA line) may cover one, on both courts, both hands, with and without the Android edge
// insets, and at the largest text size. Taller frames keep their old layout.
import { exhibition, FORCE_3D, ready3d } from './helpers.mjs';

const SHORT = [[863, 256], [844, 300], [800, 360], [752, 360], [720, 360], [619, 275], [587, 275]]; // the site player's landscape frames, and a 360 px tall phone on its side
const GUARD = 32; // the Android Back-gesture strip kept clear (android-edge.test.mjs)
const PLAY = ['b-pause', 'b-mute', 'stick', 'b-sprint', 'b-switch', 'b-pass', 'b-shoot', 'coach-tip', 'coach-skip'];
const PANELS = ['sb', 'pa'];

async function sizeTo(t, w, h) {
  await t.page.setViewportSize({ width: w, height: h });
  await t.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}
const boxes = (t) => t.page.evaluate(([ids]) => {
  const o = { W: innerWidth, H: innerHeight, gl: document.body.classList.contains('gl') };
  for (const id of ids) {
    const el = document.getElementById(id);
    if (!el) continue;
    const q = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (!q.width || !q.height || el.closest('[hidden]') || cs.display === 'none' || cs.visibility === 'hidden') continue;
    o[id] = { x: q.x, y: q.y, w: q.width, h: q.height };
  }
  return o;
}, [[...PLAY, ...PANELS]]);
const overlap = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
const fmt = (b) => `${b.x.toFixed(0)},${b.y.toFixed(0)} ${b.w.toFixed(0)}x${b.h.toFixed(0)}`;

function checkPlay(t, tag, o, { android, need = PLAY }) {
  const live = PLAY.filter((id) => o[id]);
  for (const id of need) t.expect(!!o[id], `${tag}: #${id} is showing`);
  for (const id of live) {
    const b = o[id];
    t.expect(b.x >= -0.5 && b.y >= -0.5 && b.x + b.w <= o.W + 0.5 && b.y + b.h <= o.H + 0.5, `${tag}: #${id} is fully on screen (${fmt(b)})`);
    t.expect(Math.min(b.w, b.h) >= 40, `${tag}: #${id} stays at least 40 px (${fmt(b)})`);
    if (android) t.expect(b.x >= GUARD - 0.5 && o.W - b.x - b.w >= GUARD - 0.5, `${tag}: #${id} clears the Android edge strips (${fmt(b)})`);
  }
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    t.expect(!overlap(o[live[i]], o[live[j]]), `${tag}: #${live[i]} (${fmt(o[live[i]])}) and #${live[j]} (${fmt(o[live[j]])}) do not overlap`);
  }
  for (const p of PANELS) if (o[p]) for (const id of live) t.expect(!overlap(o[p], o[id]), `${tag}: #${p} (${fmt(o[p])}) does not cover #${id} (${fmt(o[id])})`);
}

// A fresh first game (the tips and their Skip button show) and a Hot Streak run (only SHOOT, Pause and Sound), at each short size.
async function sweep(t, { court, texts, hands }) {
  for (const android of [false, true]) {
    await t.game('backGuard', { android });
    for (const text of texts) for (const hand of hands) {
      await t.game('setState', { settings: { touch: 'on', tipsSeen: false, hand, text } });
      for (const [w, h] of SHORT) {
        await sizeTo(t, w, h);
        const tag = `${court} ${w}x${h} ${hand}-handed text ${text}%${android ? ' Android' : ''}`;
        await exhibition(t, { seed: 7 });
        await t.game('step', 2);
        await t.waitForStable();
        const o = await boxes(t);
        t.equal(o.gl, court === '3d', `${tag}: the ${court} court`);
        checkPlay(t, `${tag} in play`, o, { android });
        if (text === 100 && !android) await t.shot(`short-${court}-${w}x${h}-${hand}`);
        if (hand === 'right') {
          await t.game('newGame', { mode: 'shootout', seed: 7 });
          await t.game('step', 2);
          await t.waitForStable();
          checkPlay(t, `${tag} Hot Streak`, await boxes(t), { android, need: ['b-pause', 'b-mute', 'b-shoot'] });
        }
      }
    }
  }
  await t.game('backGuard', { android: false });
  await t.game('setState', { settings: { hand: 'right', text: 100 } });
}

export const tests = [
  {
    name: 'short-01 classic court in a short landscape frame: every touch control on screen, none overlapping, the scoreboard covering none',
    viewports: ['mobile'],
    async run(t) {
      await t.game('setState', { settings: { graphics: '2d' } });
      await sweep(t, { court: '2d', texts: [100, 130], hands: ['right', 'left'] });
    },
  },
  {
    name: 'short-02 3D gym in a short landscape frame: every touch control on screen, none overlapping, the scoreboard covering none',
    viewports: ['mobile'],
    initScript: FORCE_3D,
    async run(t) {
      await ready3d(t);
      await sweep(t, { court: '3d', texts: [100, 130], hands: ['right', 'left'] });
    },
  },
  {
    name: 'short-03 taller frames keep their layout: the classic scoreboard strip and Sound under Pause',
    viewports: ['mobile'],
    async run(t) {
      await t.game('setState', { settings: { graphics: '2d', touch: 'on', tipsSeen: true } });
      for (const [w, h] of [[915, 412], [412, 915], [844, 390]]) {
        await sizeTo(t, w, h);
        await exhibition(t, { seed: 7 });
        await t.waitForStable();
        const o = await boxes(t);
        t.expect(o.sb && o.sb.x === 0 && o.sb.y === 0 && o.sb.w === w, `${w}x${h}: the scoreboard is still a full-width strip (${o.sb && fmt(o.sb)})`);
        t.expect(o['b-mute'] && o['b-pause'] && Math.abs(o['b-mute'].x - o['b-pause'].x) < 0.5 && Math.abs(o['b-mute'].y - o['b-pause'].y - 56) < 0.5, `${w}x${h}: Sound still sits under Pause`);
      }
    },
  },
  {
    // The court was sized when the game screen opened, before the scoreboard had content, so on the first start (and on the switch to the
    // shorter Hot Streak board) the canvas kept a stale height until the next window resize: at 412x915 it was 657 px tall in a 621 px
    // stage and its bottom 36 px lay over the top of SPRINT and the stick, eating those taps.
    name: 'short-04 on the first start, and on the switch to Hot Streak, the court canvas fits its stage and covers no touch control',
    viewports: ['mobile'],
    async run(t) {
      for (const [w, h] of [[412, 915], [390, 844], [915, 412], [863, 256]]) {
        await t.page.setViewportSize({ width: w, height: h });
        await t.page.reload({ waitUntil: 'load' }); // a fresh page: the scoreboard has never been drawn
        await t.page.waitForFunction(() => !!window.__game, null, { timeout: 10000 });
        await t.game('setState', { settings: { graphics: '2d', touch: 'on', tipsSeen: true } });
        for (const step of ['first start', 'Hot Streak']) {
          if (step === 'first start') await exhibition(t, { seed: 7 });
          else await t.game('newGame', { mode: 'shootout', seed: 7 });
          // measured at once: no resize event or animation frame has had a chance to fix it up
          const m = await t.page.evaluate((ids) => {
            const r = (id) => { const q = document.getElementById(id).getBoundingClientRect(); return { x: q.x, y: q.y, w: q.width, h: q.height }; };
            const o = { stage: r('stage'), cv: r('cv') };
            for (const id of ids) { const el = document.getElementById(id); if (!el.closest('[hidden]') && getComputedStyle(el).visibility !== 'hidden') o[id] = r(id); }
            return o;
          }, ['stick', 'b-sprint', 'b-switch', 'b-pass', 'b-shoot']);
          const tag = `${w}x${h} ${step}`;
          t.expect(Math.abs(m.cv.h - m.stage.h) < 1 && Math.abs(m.cv.w - m.stage.w) < 1, `${tag}: the canvas (${fmt(m.cv)}) fits the stage (${fmt(m.stage)})`);
          for (const id of ['stick', 'b-sprint', 'b-switch', 'b-pass', 'b-shoot']) {
            if (m[id] && m[id].y >= m.stage.y + m.stage.h - 0.5) t.expect(!overlap(m.cv, m[id]), `${tag}: the canvas does not cover #${id} on the pad below it`);
          }
        }
      }
    },
  },
];
