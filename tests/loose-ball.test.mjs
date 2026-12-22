// A loose ball on the floor gets picked up. Rules engine only, in node: seeded, so a rerun gives the same games.
// An uncaught pass comes loose below 4 ft and rolls on about 18 ft, so the spot it was first expected to land is no use once it is down.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const game = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GAMES = 42, MAX_LOOSE = 3; // s a loose ball may stay untouched while play is live (half are picked up within 0.8 s)
async function engine() {
  if (!globalThis.SCHOOLS) globalThis.SCHOOLS = JSON.parse(fs.readFileSync(path.join(game, 'shared/data/schools.json'), 'utf8'));
  if (!globalThis.FACTS) globalThis.FACTS = JSON.parse(fs.readFileSync(path.join(game, 'data/facts.json'), 'utf8'));
  const imp = (f) => import(pathToFileURL(path.join(game, 'src/js', f)).href);
  const [D, R, S] = await Promise.all([imp('data.js'), imp('roster.js'), imp('sim.js')]);
  const mk = (tm, side, program) => ({ ...tm, roster: R.makeRoster(tm.key, program, tm.cls, 1), kit: D.kitFor(tm, side) });
  const match = (home, away, o) => S.createMatch({ mode: 'demo', home: mk(home, 'home', o.program), away: mk(away, 'away', o.program), rules: { qLen: 120, shotClock: 35 }, autoBreak: true, ...o });
  return { D, S, match };
}
const isLoose = (m) => m.ball.state === 'loose' && m.phase === 'live';

export const tests = [
  {
    name: `loose ball: never untouched for more than ${MAX_LOOSE} s of live play over ${GAMES} seeded games`,
    node: true,
    async run(t) {
      const E = await engine(), C = E.D.COUNTY, bad = [];
      let balls = 0, worst = 0, unfinished = 0;
      for (let g = 0; g < GAMES; g++) {
        const user = g % 4 === 3 ? -1 : 0; // mostly the player's side on auto, some with no player at all
        const m = E.match(C[g % 7], C[(g + 1 + (g % 6)) % 7], { program: g % 2 ? 'girls' : 'boys', seed: 9000 + g, user, difficulty: g % 3 });
        m.user.auto = user >= 0;
        let from = null;
        for (let k = 0; k < 60 * 6000 && m.phase !== 'final'; k++) {
          E.S.tick(m); m.ev.length = 0;
          if (isLoose(m)) { if (from == null) { from = m.time; balls++; } continue; }
          if (from == null) continue;
          const secs = m.time - from; from = null;
          worst = Math.max(worst, secs);
          if (secs > MAX_LOOSE) bad.push(`seed ${9000 + g}, Q${m.clock.q}, ${secs.toFixed(1)} s at (${m.ball.x.toFixed(1)}, ${m.ball.z.toFixed(1)})`);
        }
        if (m.phase !== 'final') unfinished++;
      }
      t.log(`${balls} loose balls in ${GAMES} games, longest ${worst.toFixed(1)} s, ${bad.length} over ${MAX_LOOSE} s`);
      t.expect(balls > GAMES * 10, `the games have loose balls to judge (${balls})`);
      t.equal(unfinished, 0, 'every game finishes');
      t.equal(bad.length, 0, `no loose ball is left alone (${bad.slice(0, 5).join('; ')})`);
    },
  },
  {
    name: 'loose ball: control switches to the player nearest the ball, not nearest the spot where it first came loose',
    node: true,
    async run(t) {
      const E = await engine();
      const m = E.match(E.D.team('hot-springs'), E.D.team('lakeside'), { program: 'boys', seed: 7, user: 0, difficulty: 1 });
      for (let k = 0; k < 900 && !(m.phase === 'live' && m.ball.state === 'held'); k++) E.S.tick(m);
      E.S.give(m, 0);
      const put = (i, x, z) => Object.assign(m.p[i], { x, z, tx: x, tz: z, vx: 0, vz: 0, aiT: 0.2 });
      for (let i = 1; i < 10; i++) put(i, 4, 4 + i * 4);
      put(0, 20, 25); put(2, 46, 32); put(3, 64, 33); // the pass comes loose beside 2 and rolls to 3
      Object.assign(m.ball, { state: 'pass', holder: -1, passTo: 1, lastPasser: 0, passAt: m.time, tried: [], px0: 20, py0: 4, pz0: 25, px1: 40, pz1: 25, pt: 0, pT: 0.52, inb: false });
      for (let k = 0; k < 120 && !isLoose(m); k++) E.S.tick(m);
      t.expect(isLoose(m), 'the uncaught pass comes loose');
      const x0 = m.ball.x;
      for (let k = 0; k < 75 && isLoose(m); k++) E.S.tick(m);
      t.log(`came loose at x ${x0.toFixed(1)}, now ${m.ball.state} at x ${m.ball.x.toFixed(1)}, control on player ${m.user.ctrl}`);
      t.expect(m.ball.x - x0 > 8, `it rolls on (${(m.ball.x - x0).toFixed(1)} ft)`);
      t.equal(m.user.ctrl, 3, 'control is on the player nearest the ball');
    },
  },
];
