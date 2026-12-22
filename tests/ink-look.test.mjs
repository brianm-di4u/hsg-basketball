// The ink look (src/js/gl/look.js, ink-material.js, grade.js): the outlines and team rims,
// the impact panel, and proof that the look never reaches the simulation.
import { FORCE_3D, ready3d, hqSettled, drain, paint } from './helpers.mjs';

const G = (t, fn, ...a) => t.page.evaluate(fn, a);
const live = (t, o = {}) => G(t, ([o]) => {
  const g = window.__game; g.seed(11);
  g.newGame({ mode: 'exhibition', program: 'boys', home: 'hot-springs', away: 'lake-hamilton', user: 'home', paused: true, ...o });
  for (let k = 0; k < 40 && g.getState().match.phase !== 'live'; k++) g.step(30);
  g.step(60);
}, o);
// a computer-played stretch, big steps (one drawn frame each), then everything the simulation knows
const playOut = (t) => G(t, () => {
  const g = window.__game; g.seed(21);
  g.newGame({ mode: 'exhibition', program: 'boys', home: 'lakeside', away: 'jessieville', user: 'none', paused: true });
  for (let k = 0; k < 40; k++) g.step(120);
  const m = g.getState().match;
  return JSON.stringify({ score: m.score, clock: m.clock, phase: m.phase, ball: m.ball, players: m.players.map((p) => [p.i, p.x, p.z]) });
});

export const tests = [
  {
    name: 'INK-01: the 3D court only draws: the same seed plays the same game there and on the classic court',
    viewports: ['desktop'], initScript: FORCE_3D,
    async run(t) {
      await ready3d(t);
      t.expect(await G(t, () => document.body.classList.contains('ink')), 'the ink menus are on');
      const court3d = await playOut(t);
      await drain(t);
      const at = new URL(t.page.url());
      at.searchParams.set('gl', '0');
      await t.page.goto(at.href);
      await t.page.waitForFunction(() => !!window.__game, null, { timeout: 10000 });
      t.expect((await t.state()).gfx.state !== 'ready', '?gl=0 plays on the classic court');
      const classic = await playOut(t);
      t.expect(court3d.length > 200, 'the played stretch was recorded');
      t.equal(court3d, classic, 'the same score, clock, ball and player positions on both courts');
    },
  },
  {
    name: 'INK-02: every player on the floor has an outline on his own skeleton and a team rim light bright enough to read',
    initScript: FORCE_3D,
    async run(t) {
      await ready3d(t);
      for (const [home, away] of [['hot-springs', 'mountain-pine'], ['cutter-morning-star', 'fountain-lake']]) {
        await live(t, { home, away });
        const r = await G(t, () => [...window.__G3.players.entries()].filter(([i, p]) => i < 10 && p.root.visible).map(([i, p]) => {
          const c = p.mat.userData.u.uRim.value;
          return { i, hull: !!p.hull && p.hull.skeleton === p.mesh.skeleton && p.hull.visible, lum: 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b };
        }));
        t.equal(r.length, 10, `${home}: ten players drawn`);
        t.expect(r.every((p) => p.hull), `${home}: every player outlined`);
        const dim = r.filter((p) => p.lum < 0.18);
        t.expect(!dim.length, `${home} v ${away}: rim light reads on both teams (${JSON.stringify(r.map((p) => +p.lum.toFixed(2)))})`);
      }
    },
  },
  {
    name: 'INK-03: a hit shows the impact panel for a moment, then focus lines, then play again',
    viewports: ['desktop'], initScript: FORCE_3D,
    async run(t) {
      await ready3d(t);
      await live(t);
      await G(t, () => window.__game.act('gfx', {}, 'high')); // (a slow test machine may have stepped the tier down: the panel needs the composer)
      const seq = await G(t, () => {
        const g = window.__game, out = [];
        g.act('hit', 0);
        for (let k = 0; k < 40; k++) { const h = g.getState().gfx.look.hit; out.push(h ? (h.panel ? 'P' : h.lines > 0 ? 'L' : '-') : '.'); g.step(1); }
        return out.join('');
      });
      await drain(t);
      t.expect(/^P{4,10}L{8,30}-?\.+$/.test(seq), `panel, then lines, then nothing (${seq})`);
    },
  },
  {
    name: 'INK-04: with reduced motion there is no impact panel and no focus lines',
    viewports: ['desktop'], initScript: FORCE_3D, reducedMotion: true,
    async run(t) {
      await ready3d(t);
      await live(t);
      await G(t, () => window.__game.act('gfx', {}, 'high'));
      const seen = await G(t, () => { const g = window.__game, out = []; g.act('hit', 0); for (let k = 0; k < 6; k++) { out.push(g.getState().gfx.look.hit); g.step(1); } return out.filter(Boolean).length; });
      t.equal(seen, 0, 'no hit effect is drawn');
      const n = await G(t, () => { const g = window.__game; g.act('event', { k: 'steal', i: 1 }, { k: 'block', i: 6 }); const i = g.getState().gfx.look.impact; return i ? i.count + i.shards : 0; });
      t.equal(n, 0, 'no ring, shards or camera push');
    },
  },
  {
    name: 'INK-05: dunks, blocks, steals, threes, and-ones and buzzer-beaters each draw their own moment, and plain baskets none',
    viewports: ['desktop'], initScript: FORCE_3D,
    async run(t) {
      await ready3d(t);
      await live(t);
      await G(t, () => window.__game.act('gfx', {}, 'high'));
      const r = await G(t, () => {
        const g = window.__game, out = {}, one = (name, ...ev) => { const a = g.act('event', ...ev), h = g.getState().gfx.look.hit; out[name] = [a.last, a.count, !!(h && h.panel)]; g.step(60); };
        one('two', { k: 'score', t: 0, pts: 2, i: 2 }); one('steal', { k: 'steal', i: 1 }); one('block', { k: 'block', i: 6 }); one('andone', { k: 'andone', i: 3 });
        one('three', { k: 'score', t: 0, pts: 3, i: 2 }); one('dunk', { k: 'score', t: 0, pts: 2, i: 2 }, { k: 'swish', t: 0, type: 'dunk' });
        return out;
      });
      t.equal(JSON.stringify(r.two), JSON.stringify([null, 0, false]), 'a plain basket draws nothing extra');
      let n = 0;
      for (const k of ['steal', 'block', 'andone', 'three', 'dunk']) { n++; t.equal(r[k][0], k, `${k}: its own moment`); t.equal(r[k][1], n, `${k}: once`); }
      t.expect(r.block[2] && !r.steal[2] && !r.three[2], 'the comic panel is kept for blocks and dunks');
    },
  },
  {
    name: 'INK-06: Reduce flashing (Settings) drops the comic panel and keeps the rest, and is saved',
    viewports: ['desktop'], initScript: FORCE_3D,
    async run(t) {
      await ready3d(t);
      await t.game('setState', { settings: { lessFlash: true } });
      await live(t);
      await G(t, () => window.__game.act('gfx', {}, 'high'));
      const r = await G(t, () => { const g = window.__game, out = []; g.act('event', { k: 'block', i: 6 }); for (let k = 0; k < 12; k++) { out.push(g.getState().gfx.look.hit); g.step(1); } return { panel: out.filter((h) => h && h.panel).length, lines: out.filter((h) => h && h.lines > 0).length, on: g.getState().settings.lessFlash }; });
      t.equal(r.panel, 0, 'no panel'); t.expect(r.lines > 5, `focus lines stay (${r.lines} frames)`); t.equal(r.on, true, 'the setting holds');
    },
  },
  {
    name: 'INK-07: Full Steam comes on for a run and a close last minute, and goes off again',
    viewports: ['desktop'], initScript: FORCE_3D,
    async run(t) {
      await ready3d(t);
      await live(t);
      const s = (o) => G(t, ([o]) => window.__game.act('situation', o), o);
      t.equal(await s({ q: 2, t: 90, score: [10, 9], run: { team: 0, pts: 4 } }), -1, 'ordinary play');
      t.equal(await s({ run: { team: 1, pts: 8 } }), 1, 'an 8-0 run lights up in that team\'s colour');
      t.equal(await s({ run: { team: 0, pts: 2 } }), -1, 'the other team ends the run');
      t.equal(await s({ q: 4, t: 40, score: [50, 47] }), 0, 'the last minute of a close game');
      t.equal(await s({ q: 4, t: 40, score: [60, 47] }), -1, 'not in a blowout');
      t.equal(await s({ q: 3, t: 40, score: [50, 47] }), -1, 'nor in the third quarter');
    },
  },
  {
    name: 'INK-08: on an upright phone the basket under attack stays in the picture on defence too',
    viewports: ['mobile'], initScript: FORCE_3D,
    async run(t) {
      await ready3d(t);
      await live(t);
      for (const side of [1, 0]) {
        const r = await G(t, ([side]) => {
          // the game's own picture ends where the touch pad begins
          const g = window.__game, G3 = window.__G3, m = g.getState().match, at = (x) => (m.dir[side] > 0 ? 94 - x : x);
          g.act('give', side, 0); g.act('place', side, 0, at(24), 25);
          let n = 0; for (; n < 150; n++) { const s = g.getState().match; if (s.phase !== 'live' || s.poss !== side) break; g.step(1); }
          const s = g.getState().match, q = G3.P(m.dir[side] > 0 ? 88.75 : 5.25, 25, 10); // the ring's own height
          const h = G3.venue.hoops[m.dir[side] > 0 ? 1 : 0];
          const res = { n, back: +G3.backV.toFixed(2), shown: h.rim.visible && h.rim.material.visible && h.net.material.visible, phase: s.phase, poss: s.poss, X: Math.round(q.X), Y: Math.round(q.Y), vis: q.vis, W: innerWidth, H: Math.round(document.querySelector('#pad').getBoundingClientRect().top) };
          // and with the play right under that basket, where the camera backs up the furthest: from there, does any wall stand between it and the floor?
          const people = new Set(); G3.scene.traverse((o) => { if (o.isSkinnedMesh) for (let q = o; q && q !== G3.scene; q = q.parent) people.add(q); }); // hair and headbands hang on these
          const seen = (o) => { for (; o; o = o.parent) if (!o.visible || o.isBone || (o !== G3.scene && people.has(o))) return false; return true; }, own = new Set([G3.ball]);
          for (const hp of G3.venue.hoops) hp.g.traverse((o) => own.add(o)); G3.ball.traverse((o) => own.add(o));
          const solid = []; G3.scene.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh && !o.isInstancedMesh && !own.has(o) && seen(o)) solid.push(o); });
          const blocked = () => { const ray = new THREE.Raycaster(), eye = G3.camera.position, out = [];
            for (const [x, z] of [[at(12), 25], [at(25), 12], [at(25), 38], [at(40), 25], [at(55), 25]]) {
              const to = new THREE.Vector3(x - 47, 0.5, z - 25).sub(eye), d = to.length(); ray.set(eye, to.normalize()); ray.far = d - 1;
              for (const hit of ray.intersectObjects(solid, false)) { const mt = [].concat(hit.object.material)[hit.face.materialIndex || 0] || hit.object.material; if (mt.visible && !(mt.transparent && mt.opacity < 0.6)) { out.push(`${mt.name || hit.object.name || hit.object.geometry.type} at ${Math.round(hit.point.x)},${Math.round(hit.point.y)}`); break; } }
            } return out; };
          g.act('place', side, 0, at(4), 25); res.far = 0; res.walls = [];
          for (let k = 0; k < 90; k++) { g.step(1); res.far = Math.max(res.far, Math.round(Math.abs(G3.camera.position.x))); if (k % 6 === 5) res.walls.push(...blocked()); }
          res.solid = solid.length; res.walls = [...new Set(res.walls)].slice(0, 4);
          return res;
        }, side);
        t.log?.(`side ${side}: ${JSON.stringify(r)}`);
        t.expect(r.n >= 60, `side ${side}: the possession lasts long enough to judge (${r.n} ticks)`);
        t.expect(r.solid > 5 && !r.walls.length, `side ${side}: nothing stands between the camera and the floor (${r.walls.join('; ')}; camera up to ${r.far} ft out, ${r.solid} things checked)`);
        t.expect(r.shown, `side ${side}: the ring and net are drawn`);
        t.expect(side === 1 ? r.back > 0.8 : r.back < 0.2, `side ${side}: the camera drops back on defence only (${r.back})`);
        t.expect(r.vis && r.X > 0 && r.X < r.W && r.Y > 40 && r.Y < r.H - 12, `side ${side}: the ring is on the screen (${JSON.stringify(r)})`);
      }
    },
  },
  {
    name: 'INK-09: a note on the screen fades while the ball is behind it, and comes back',
    viewports: ['desktop'], initScript: FORCE_3D,
    async run(t) {
      await ready3d(t);
      await live(t);
      const r = await G(t, () => {
        const g = window.__game, el = document.querySelector('#pa'), out = {}, G3 = window.__G3;
        document.querySelector('#pa-k').textContent = 'Test'; document.querySelector('#pa-t').textContent = 'A note over the court.'; el.hidden = false;
        const put = (x, y) => { el.style.cssText = `left:${x}px;top:${y}px;right:auto;bottom:auto`; g.step(1); return el.classList.contains('aside'); };
        const b = g.getState().match.ball, q = G3.P(b.x, b.z, b.y), X = q.X, Y = q.Y;
        out.over = put(Math.round(X - 40), Math.round(Y - 20)); out.away = put(X > innerWidth / 2 ? 10 : innerWidth - 300, innerHeight - 90);
        el.style.cssText = ''; el.hidden = true; return out;
      });
      t.expect(r.over, 'over the ball: it steps aside'); t.expect(!r.away, 'clear of the ball: it is shown');
    },
  },
  {
    name: 'INK-10: your player shows through a crowd as a clean gold outline, never as a pattern over the others',
    viewports: ['desktop'], initScript: FORCE_3D,
    async run(t) {
      await ready3d(t);
      await live(t);
      const r = await G(t, () => {
        const G3 = window.__G3, on = [...G3.players.values()].filter((p) => p.ghostEdge && p.ghostEdge.visible), you = window.__game.getState().match.user.ctrl;
        const p = on[0], gl = G3.renderer.getContext();
        return { keeps: p.ghostEdge.material.blendSrcAlpha === THREE.ZeroFactor && p.ghostEdge.material.blendDstAlpha === THREE.OneFactor, n: on.length, you, isYou: on[0] === G3.players.get(you), fill: p.ghost.material.blendSrc !== THREE.ZeroFactor || p.ghost.material.blendDst !== THREE.OneFactor, order: [p.ghost.renderOrder, p.ghostEdge.renderOrder, G3.ball.renderOrder, p.mesh.renderOrder],
          func: p.ghostEdge.material.stencilFunc === THREE.NotEqualStencilFunc && p.ghostEdge.material.depthFunc === THREE.GreaterDepth, mark: G3.post ? p.ghost.material.blendDstAlpha === THREE.ZeroFactor && p.ghostEdge.material.blendSrc === THREE.DstAlphaFactor : gl.getContextAttributes().stencil, slow: !!(G3.post && G3.post.composer.inputBuffer.stencilBuffer) };
      });
      t.log?.(JSON.stringify(r));
      t.equal(r.n, 1, 'one player is outlined'); t.expect(r.isYou, `and it is yours (player ${r.you})`);
      t.equal(r.fill, false, 'the body itself draws no colour over the players in front');
      t.expect(r.func, 'only the edge is drawn, only where somebody is nearer'); t.expect(r.mark, 'the body leaves the mark the edge needs'); t.expect(r.keeps, 'and the edge leaves it there: where a layer wiped it, the next one filled the body with gold'); t.expect(!r.slow, 'and no stencil in the smoothed frame, which cost nine tenths of the frame rate');
      t.expect(r.order[0] < r.order[1] && r.order[1] < r.order[2] && r.order[2] < r.order[3], `outline, then ball, then your body (${r.order})`);
    },
  },
  {
    name: 'INK-11: after a jump shot the arms come down with the body',
    viewports: ['desktop'], initScript: FORCE_3D,
    async run(t) {
      await ready3d(t);
      await hqSettled(t);
      await paint(t, false);
      const r = await G(t, () => {
        const g = window.__game, G3 = window.__G3; g.seed(12);
        g.newGame({ mode: 'exhibition', program: 'boys', user: 'none', home: 'hot-springs', away: 'lakeside', paused: true });
        for (let k = 0; k < 40 && g.getState().match.phase !== 'live'; k++) g.step(30);
        g.act('give', 0, 0); g.act('place', 0, 0, 72, 25); for (let q = 0; q < 5; q++) g.act('place', 1, q, 40, 5 + q * 10);
        g.step(2); g.act('shootAt', 1);
        const hand = () => { const pm = G3.players.get(0), at = (n) => pm.bones[n].b.getWorldPosition(new THREE.Vector3()).y - pm.root.position.y; return +((at('hand_R') - at('head')) / pm.root.scale.x).toFixed(2); };
        let k = 0; while (k++ < 120 && g.getState().match.ball.state === 'held') g.step(1);
        const out = { ticks: k, held: [], late: [] }; // hand height over the head, model metres
        for (let n = 1; n <= 36; n++) { g.step(1); if (n >= 4 && n <= 9) out.held.push(hand()); if (n >= 30) out.late.push(hand()); }
        return out;
      });
      t.log?.(JSON.stringify(r));
      t.expect(r.ticks < 120, 'the shot was taken');
      t.expect(Math.min(...r.held) > 0.1, `the follow-through is held for a moment (${r.held})`);
      await drain(t);
      t.expect(Math.max(...r.late) < -0.05, `half a second after the release the hand is below the head (${r.late})`);
    },
  },
  {
    name: 'INK-12: players lined up for the camera are drawn a step apart, never far from where they really are',
    viewports: ['desktop', 'mobile'], initScript: FORCE_3D,
    async run(t) {
      await ready3d(t);
      await live(t);
      await paint(t, false);
      const r = await G(t, () => {
        const g = window.__game, G3 = window.__G3, sim = [], drawn = []; let far = 0, was = null;
        for (let k = 0; k < 600; k++) {
          g.step(1); const m = g.getState().match; if (m.phase !== 'live') continue;
          const e = G3.camera.matrixWorld.elements, L = Math.hypot(e[0], e[2]) || 1, rx = e[0] / L, rz = e[2] / L, P = m.players;
          const D = P.map((_, i) => G3.players.get(i).root.position), V = (i) => [(P[i].x - was[i][0]) * 60, (P[i].z - was[i][1]) * 60]; // ft a second
          P.forEach((p, i) => { if ((D[i].y || 0) < 0.05) far = Math.max(far, Math.hypot(D[i].x + 47 - p.x, D[i].z + 25 - p.z)); });
          for (let i = 0; i < 10; i++) for (let j = i + 1; j < 10; j++) {
            if (D[i].y > 0.05 || D[j].y > 0.05) continue;
            // the pairs the drawing means to part: standing together, neither shooting (two who run past each other are left alone)
            if (/shoot|layup/.test(P[i].act + P[j].act) || !was || Math.hypot(V(i)[0] - V(j)[0], V(i)[1] - V(j)[1]) > 5) continue;
            const dx = P[j].x - P[i].x, dz = P[j].z - P[i].z, lat = Math.abs(dx * rx + dz * rz), dep = Math.abs(dx * rz - dz * rx);
            if (lat < 1 && dep < 3) { sim.push(lat); drawn.push(Math.abs((D[j].x - D[i].x) * rx + (D[j].z - D[i].z) * rz)); }
          }
          was = P.map((p) => [p.x, p.z]);
        }
        const mean = (a) => a.reduce((s, v) => s + v, 0) / (a.length || 1);
        return { n: sim.length, sim: +mean(sim).toFixed(2), drawn: +mean(drawn).toFixed(2), far: +far.toFixed(2) };
      });
      t.log?.(JSON.stringify(r));
      await drain(t);
      t.expect(r.n > 20, `enough lined-up pairs to judge (${r.n})`);
      t.expect(r.drawn > r.sim + 0.6, `they are drawn further apart across the screen (${r.sim} ft in the game, ${r.drawn} ft drawn)`);
      t.expect(r.far < 1.7, `and stay close to their real places (${r.far} ft at most)`);
    },
  },
  {
    name: 'INK-13: on an upright phone the player you control and the ball stay inside the sides of the picture',
    viewports: ['mobile'], initScript: FORCE_3D,
    async run(t) {
      await ready3d(t);
      await live(t);
      await paint(t, false);
      const r = await G(t, () => {
        const g = window.__game, G3 = window.__G3, V = new THREE.Vector3(), out = [];
        const at = (x, y, z) => { V.set(x - 47, y, z - 25).project(G3.camera); return +(0.5 + V.x / 2).toFixed(3); };
        for (const [bz, z] of [[25, 5], [25, 45], [16, 34], [34, 16]]) { // the ball with the other side, you out on the wing
          const T = Math.floor(g.getState().match.user.ctrl / 5), O = 1 - T;
          g.act('give', O, 0); for (let k = 0; k < 60; k++) { const c = g.getState().match.user.ctrl; g.act('place', O, 0, 40, bz); g.act('place', T, c - T * 5, 44, z); g.step(1); } // (the game may hand you a nearer man: whoever is yours stands on the wing)
          const s = g.getState().match, p = s.players[s.user.ctrl];
          out.push({ keep: +(G3.keepZ || 0).toFixed(1), z: +p.z.toFixed(1), you: at(p.x, 3, p.z), ball: at(s.ball.x, 3, s.ball.z) });
        }
        return out;
      });
      t.log?.(JSON.stringify(r));
      for (const q of r) { t.expect(q.you > 0.03 && q.you < 0.97, `your player is in the picture (${q.you} across)`); t.expect(q.ball > 0.03 && q.ball < 0.97, `and so is the ball (${q.ball} across)`); }
    },
  },
];
