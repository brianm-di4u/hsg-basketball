// Android: a tap that drifts inside the system Back-gesture strip at either side edge, or a stick drag that starts there, is read as Back
// and leaves the game (REPORT 2026-12-10). On Android no control may start inside that strip, and a stray Back while a game is live is
// caught once: it pauses the game and says how to leave.
import { exhibition } from './helpers.mjs';

const GUARD = 32; // CSS px kept clear at each side edge (Android's strip is 24 dp by default, ~32 dp at high sensitivity)
const SIZES = [[412, 915], [915, 412], [863, 256]]; // a phone upright, on its side, and the site player's landscape frame
const bg = (t, o) => t.game('backGuard', o);
const settle = (t, ms = 150) => t.page.waitForTimeout(ms);

async function sizeTo(t, w, h) {
  await t.page.setViewportSize({ width: w, height: h });
  await t.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}
// Every visible control: its box and its distance from each viewport edge. A control inside a sideways scroller is measured by the part
// the scroller shows (a finger can only land there).
const controls = (t) => t.page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('button, [data-act], #stick, input, select, a[href]')) {
    const q = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (!q.width || !q.height || cs.visibility === 'hidden' || cs.display === 'none') continue;
    let L = q.left, R = q.right;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).overflowX === 'visible') continue;
      const c = p.getBoundingClientRect(); L = Math.max(L, c.left); R = Math.min(R, c.right);
    }
    if (R - L < 1) continue; // scrolled out of view
    out.push({ id: el.id || el.dataset.act || el.textContent.trim().slice(0, 16), w: q.width, l: L, r: innerWidth - R, t: q.top, b: innerHeight - q.bottom, x: q.left, y: q.top, h: q.height });
  }
  return { list: out, W: innerWidth, over: document.documentElement.scrollWidth - innerWidth };
});
function checkEdges(t, tag, c) {
  t.expect(c.over <= 1, `${tag}: no sideways overflow (${c.over}px)`);
  for (const b of c.list) {
    const need = b.w > 0.6 * c.W ? 12 : GUARD; // a menu button wider than 60% of the screen may keep a smaller margin
    t.expect(b.l >= need - 0.5 && b.r >= need - 0.5, `${tag}: ${b.id} (${b.w.toFixed(0)} px wide) clears both side strips (left ${b.l.toFixed(0)}, right ${b.r.toFixed(0)}, need ${need})`);
  }
}
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const PLAY = ['b-pause', 'b-mute', 'coach-skip', 'stick', 'b-sprint', 'b-switch', 'b-pass', 'b-shoot'];
const freshPlay = async (t, o = {}) => {
  await t.game('setState', { settings: { touch: 'on', tipsSeen: false, hand: o.hand || 'right' } }); // the pad, and the first-game tips with their Skip button
  await exhibition(t, { seed: 7 });
  await t.game('step', 2);
};
// A press on open court: a user activation, which the guard needs before it may add a history entry.
async function tapCourt(t) {
  const p = await t.page.evaluate(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await t.page.mouse.click(p.x, p.y);
  await settle(t);
}

export const tests = [
  {
    name: 'android-01 menus, the pad, the pause and sound buttons and the tips stay out of the Back-gesture strips',
    viewports: ['mobile'],
    async run(t) {
      await bg(t, { android: true });
      for (const [w, h] of SIZES) {
        await sizeTo(t, w, h);
        const tag = `${w}x${h}`;
        for (const sc of ['title', 'select', 'shootoutSetup', 'settings', 'pause']) {
          await t.game('scene', sc);
          await t.waitForStable();
          checkEdges(t, `${tag} ${sc}`, await controls(t));
        }
        for (const hand of ['right', 'left']) {
          await freshPlay(t, { hand });
          await t.waitForStable();
          const c = await controls(t);
          checkEdges(t, `${tag} in play (${hand}-handed)`, c);
          const by = Object.fromEntries(c.list.map((b) => [b.id, b]));
          for (const id of PLAY) {
            const b = by[id];
            t.expect(!!b, `${tag} ${hand}: #${id} is showing`);
            if (b) t.expect(b.t >= -0.5 && b.b >= -0.5 && b.l >= 0 && b.r >= 0, `${tag} ${hand}: #${id} is inside the viewport (top ${b.t.toFixed(0)}, bottom ${b.b.toFixed(0)})`);
          }
          // No two play controls overlap. (At 863x256 Sound sat on SHOOT on the classic court until the short-landscape fix of 2026-12-11;
          // short-landscape.test.mjs checks those frames in every variant.)
          for (let i = 0; i < PLAY.length; i++) for (let j = i + 1; j < PLAY.length; j++) {
            const a = by[PLAY[i]], b = by[PLAY[j]];
            if (!a || !b) continue;
            t.expect(!overlap(a, b), `${tag} ${hand}: #${PLAY[i]} and #${PLAY[j]} do not overlap`);
          }
          const tip = await t.page.evaluate(() => { const q = document.getElementById('coach').getBoundingClientRect(); return { x: q.x, y: q.y, w: q.width, h: q.height }; });
          for (const id of ['b-pause', 'b-mute']) if (by[id]) t.expect(!overlap(tip, by[id]), `${tag} ${hand}: the tip does not cover #${id}`);
          if (hand === 'right') await t.shot(`android-${tag}-play`);
        }
        await freshPlay(t, { hand: 'right' });
        await t.game('act', 'finishGame');
        await t.waitForStable();
        checkEdges(t, `${tag} final`, await controls(t));
      }
      await t.game('setState', { settings: { hand: 'right' } });
      await bg(t, { android: false });
    },
  },
  {
    name: 'android-02 without Android the pad and the corner buttons keep their places',
    viewports: ['mobile'],
    async run(t) {
      await bg(t, { android: false });
      for (const [w, h] of SIZES) {
        await sizeTo(t, w, h);
        await freshPlay(t);
        await t.waitForStable();
        const by = Object.fromEntries((await controls(t)).list.map((b) => [b.id, b]));
        // (In a short landscape frame Sound sits beside Pause, 66 px in, since the short-landscape fix of 2026-12-11.)
        // (On an upright phone the 3D court puts it there too: stacked, it covered the player you would pass to. The classic court keeps it stacked.)
        const court3d = await t.page.evaluate(() => document.body.classList.contains('ink') && document.body.classList.contains('gl'));
        const muteR = (h <= 385 && w >= 760) || (h > w && court3d) ? 66 : 10;
        t.expect(Math.abs(by['b-pause'].r - 10) < 1 && Math.abs(by['b-mute'].r - muteR) < 1, `${w}x${h}: pause stays 10 px from the right (${by['b-pause'].r.toFixed(0)}) and sound ${muteR} (${by['b-mute'].r.toFixed(0)})`);
        t.expect(by.stick.l < 20, `${w}x${h}: the stick keeps its place (${by.stick.l.toFixed(0)} px in)`);
        for (const id of PLAY) if (by[id]) t.expect(by[id].t >= -0.5 && by[id].b >= -0.5, `${w}x${h}: #${id} is inside the viewport`);
      }
    },
  },
  {
    name: 'android-03 one stray Back is caught while a game is live: it closes a screen over the pause card, or pauses play and says how to leave',
    viewports: ['desktop'],
    async run(t) {
      // Put a page before the game so a Back that is not caught has somewhere to go.
      const url = t.page.url();
      await t.page.goto('about:blank');
      await t.page.goto(url, { waitUntil: 'load' });
      await t.page.waitForFunction(() => !!window.__game, null, { timeout: 10000 });
      await t.game('setState', { settings: { tipsSeen: true } });
      await t.seed(7);
      await t.game('newGame', { mode: 'exhibition', home: 'hot-springs', away: 'lakeside', program: 'boys', user: 'home', qLen: 120, shotClock: 35, difficulty: 1 });
      await t.waitForStable();

      t.expect(!(await bg(t)).armed, 'off Android the guard never arms');
      await tapCourt(t);
      t.expect(!(await bg(t)).armed && !(await bg(t)).onEntry, 'off Android a press adds no history entry');

      await bg(t, { android: true });
      t.expect(!(await bg(t)).armed, 'not armed before a press');
      await tapCourt(t);
      let g = await bg(t);
      t.expect(g.armed && g.onEntry && g.arms === 1 && g.live, `a press in a live game arms the guard ${JSON.stringify(g)}`);

      // Back closes a screen opened from the pause card, and stays paused.
      await t.page.click('#b-pause');
      await settle(t, 300);
      await t.page.click('[data-act="settings"]');
      await settle(t, 300);
      t.equal((await t.state()).scene, 'settings', 'Settings open over the pause card');
      t.expect((await bg(t)).armed, 'still armed on a screen opened from the pause card');
      await t.page.evaluate(() => history.back());
      await settle(t, 300);
      let s = await t.state();
      g = await bg(t);
      t.equal([s.scene, s.paused, g.caught, g.armed], ['pause', true, 1, false], 'Back closed Settings and left the pause card up');
      t.expect(await t.page.evaluate(() => document.getElementById('toast').hidden), 'closing a screen shows no toast');

      // In play, Back pauses the game and says how to leave.
      await t.page.click('[data-act="resume"]');
      await settle(t, 300);
      g = await bg(t);
      t.expect(g.armed && (await t.state()).scene === 'game', `Resume re-armed the guard ${JSON.stringify(g)}`);
      await t.page.waitForTimeout(400); // the clock runs
      const before = (await t.state()).match;
      await t.page.evaluate(() => history.back());
      await settle(t, 300);
      s = await t.state();
      g = await bg(t);
      t.equal([s.scene, s.paused, g.caught, g.armed], ['pause', true, 2, false], 'the first Back in play opens the pause card');
      t.equal([s.match.q, s.match.score], [before.q, before.score], 'the game is untouched');
      t.expect(s.match.t <= before.t && s.match.t >= before.t - 1, `the clock barely moved (${before.t} → ${s.match.t})`);
      await t.page.waitForTimeout(400);
      t.equal((await t.state()).match.t, s.match.t, 'and it stays stopped');
      t.expect(/again to leave/.test(await t.page.evaluate(() => document.getElementById('toast').textContent)), 'a toast says how to leave');
      await t.shot('back-caught', { wait: false });

      // Unarmed, Back leaves as usual.
      t.expect(!(await bg(t)).armed, 'not armed again until the next press');
      await t.page.evaluate(() => { setTimeout(() => history.back(), 0); }); // the page goes away under the call, so let it return first
      await t.page.waitForURL('about:blank', { timeout: 5000 });
      t.equal(t.page.url(), 'about:blank', 'the next Back leaves the page');
    },
  },
  {
    name: 'android-04 the guard steps aside on the title screen, at the final horn and after a Hot Streak run',
    viewports: ['desktop'],
    async run(t) {
      await t.game('setState', { settings: { tipsSeen: true } });
      await bg(t, { android: true });
      await t.game('scene', 'title');
      await t.waitForStable();
      const len0 = await t.page.evaluate(() => history.length);
      await t.page.mouse.click(5, 5);
      await settle(t);
      let g = await bg(t);
      t.expect(!g.armed && !g.live, `a press on the title screen does not arm ${JSON.stringify(g)}`);
      t.equal(await t.page.evaluate(() => history.length), len0, 'no history entry on the title screen');

      // The button that starts a game arms the game it opens.
      await t.page.click('[data-act="select"]');
      await settle(t, 300);
      t.expect(!(await bg(t)).armed, 'the team picker is not a game');
      await t.page.click('[data-act="startExhibition"]');
      await settle(t, 300);
      g = await bg(t);
      t.expect((await t.state()).scene === 'game' && g.armed && g.onEntry, `the Play press armed the new game ${JSON.stringify(g)}`);
      const len = await t.page.evaluate(() => history.length);

      // Quitting to the menu steps off the entry.
      await t.game('scene', 'pause');
      await t.page.click('[data-act="quit"]');
      await t.page.click('[data-act="quit"]');
      await settle(t, 300);
      g = await bg(t);
      t.expect((await t.state()).scene === 'title' && !g.armed && !g.onEntry && !g.live, `the title screen disarms and steps off the entry ${JSON.stringify(g)}`);
      t.equal(g.caught, 0, 'stepping off is not counted as a caught Back');
      t.equal(await t.page.evaluate(() => history.length), len, 'no extra history entries');

      // The final horn.
      await exhibition(t, { seed: 7, paused: false });
      await tapCourt(t);
      t.expect((await bg(t)).armed, 'armed in a live game');
      await t.game('act', 'finishGame');
      await settle(t, 300);
      g = await bg(t);
      t.expect((await t.state()).scene === 'final' && !g.armed && !g.onEntry && !g.live, `the final disarms ${JSON.stringify(g)}`);
      await t.page.mouse.click(5, 5);
      await settle(t);
      t.expect(!(await bg(t)).armed, 'a press on the final screen does not arm');

      // A Hot Streak run that runs out of time.
      await t.game('newGame', { mode: 'shootout', seed: 7 });
      await tapCourt(t);
      t.expect((await bg(t)).armed, 'armed in a Hot Streak run');
      await t.game('setState', { shootout: { t: 0.05, phase: 'live' } });
      await t.game('step', 120);
      await settle(t, 300);
      g = await bg(t);
      const s = await t.state();
      t.expect(s.scene === 'shootoutEnd' && !g.armed && !g.onEntry, `the end of the run disarms ${JSON.stringify(g)} (${s.scene})`);
      await bg(t, { android: false });
    },
  },
];
