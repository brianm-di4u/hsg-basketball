// DOM screens as HTML strings. main.js owns state and handles `data-act` clicks.
import { COUNTY, team, banners, FACTS_LIST, FINALS, rivalry } from './data.js';
import { crestURL } from './art.js';
import { fullName, heightStr, teamRating } from './roster.js';
import { ROUNDS, nextGame, teamFor } from './season.js';
import { CHALLENGES } from './challenges.js';
import { DIFF } from './rules.js';
import { STAR_GOALS, starCount, goalsMet, tierKey, cleanTiers, ladder, medalFor, nextMedal, cleanRecent, recentAverage, ACHIEVEMENTS, BALLS, FLOORS, KIT_WINS, hasAlt, kitKey, unlockKey, liveStreak, addDays } from './career.js';

export const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const crest = (t, px = 48, cls = 'crest') => `<img class="${cls}" src="${crestURL(t, px * 2)}" width="${px}" height="${px}" alt="">`;
const btn = (act, label, o = {}) => `<button class="btn ${o.cls || ''}" data-act="${act}"${o.arg != null ? ` data-arg="${esc(o.arg)}"` : ''}${o.pressed != null ? ` aria-pressed="${o.pressed}"` : ''}${o.disabled ? ' disabled' : ''}${o.label ? ` aria-label="${esc(o.label)}"` : ''}>${label}</button>`;
const seg = (act, opts, cur, label) => `<div class="seg" role="group" aria-label="${esc(label)}"><span class="seg-l">${esc(label)}</span>${opts.map(([v, t]) => btn(act, esc(t), { arg: v, pressed: String(v) === String(cur), cls: 'seg-b' })).join('')}</div>`;
// What each difficulty changes, in a line under the control (S2-19). The numbers behind it are DIFF in rules.js (window, steals, reaction, the opponent's edge).
export const DIFF_HINT = ['A wider shot window and slower defenders, and the other team plays a little weaker.', 'The standard game: a fair shot window and defenders who play it straight.', 'A narrower shot window, sharp shooters and aggressive steals, and the other team plays a little stronger.'];
const diffSeg = (cur) => `<div class="diffw">${seg('setDiff', DIFF.map((d, i) => [i, d.name]), cur, 'Difficulty')}<p class="fine diff-hint">${esc(DIFF_HINT[cur] || DIFF_HINT[1])}</p></div>`;
// The Vibration row is for a device that can buzz and has a coarse pointer, or where touch controls are set to Always (C4-10): desktop Chrome has
// navigator.vibrate and never buzzes, and a laptop with a touch screen still has a fine primary pointer.
const canBuzz = (s) => {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function' || s.touch === 'off') return false;
  let coarse = false;
  try { coarse = window.matchMedia('(pointer: coarse)').matches; } catch (e) { /* no matchMedia */ }
  return s.touch === 'on' || coarse;
};
const progLabel = (p) => (p === 'girls' ? 'Girls' : 'Boys');
const qLabel = (s) => `${s / 60} min`;

export const FICTION_NOTE = 'All players are fictional. Real Garland County schools appear as setting only; not affiliated with or endorsed by any school or the Arkansas Activities Association.';

export function teamCard(t, act, sel, o = {}) {
  const tag = t.fictional ? '<span class="tag">fictional town</span>' : !t.colorsConfirmed ? '<span class="tag">game colors</span>' : '';
  const colors = t.colorNames ? t.colorNames.join(' & ') : 'fictional colors';
  return `<button class="tcard${sel ? ' sel' : ''}" data-act="${act}" data-arg="${t.key}" aria-pressed="${sel}" style="--tc:${t.colors.primary};--tc2:${t.colors.secondary}">
    ${crest(t, o.px || 44)}<span class="tc-txt"><b>${esc(t.short)}</b><span>${esc(t.mascot)}${t.cls ? ` · ${t.cls}` : ''}</span><span class="tc-col"><i style="background:${t.colors.primary}"></i><i style="background:${t.colors.secondary}"></i>${esc(colors)}</span>${tag}</span></button>`;
}
const grid = (act, sel, label) => `<div class="tgrid" role="group" aria-label="${esc(label)}">${COUNTY.map((t) => teamCard(t, act, t.key === sel)).join('')}</div>`;

// ---------------------------------------------------------------- title
export function titleScreen(st) {
  const has = st.season && !st.season.done;
  return `<div class="panel title-panel">
    <h1 class="logo"><span class="l1">SPA CITY</span><span class="l2">HOOPS</span></h1>
    <p class="sub">High school basketball in Garland County, Arkansas</p>
    <nav class="menu" aria-label="Main menu">
      ${has ? btn('continueSeason', `Continue season <small>${esc(team(st.season.school).short)} ${progLabel(st.season.program)} · ${st.season.w}-${st.season.l}</small>`, { cls: 'primary' }) : ''}
      ${btn('seasonSetup', has ? 'New season' : 'Season', { cls: has ? '' : 'primary' })}
      ${btn('select', 'Exhibition')}
      ${btn('daily', `Daily game${st.dailyStreak ? ` <small>${st.dailyStreak}-day streak</small>` : ''}`)}
      ${btn('shootoutSetup', 'Hot Streak')}
      ${btn('challenges', 'Banner Challenges')}
      ${btn('trophies', 'Trophy Room')}
      <div class="menu-row">${btn('help', 'How to play')}${btn('settings', 'Settings')}</div>
    </nav>
    ${st.saving === 'unavailable' || st.saving === 'newer' ? saveNote(st.saving) : ''}
    <p class="fine">${FICTION_NOTE}</p>
  </div>`;
}

// ---------------------------------------------------------------- exhibition select
export function selectScreen(st) {
  const x = st.pick;
  const alt = hasAlt(st.save.unlocks, x.home) || hasAlt(st.save.unlocks, x.away);
  return `<div class="panel wide setup">
    <h2>Exhibition</h2>
    ${seg('pickProgram', [['boys', 'Boys'], ['girls', 'Girls']], x.program, 'Boys / Girls team')}
    <div class="pickers"><div><h3 id="h-home">Home team</h3>${grid('pickHome', x.home, 'Home team')}</div>
    <div><h3 id="h-away">Away team</h3>${grid('pickAway', x.away, 'Away team')}</div></div>
    ${x.home === x.away ? '<p class="warn" role="alert">Pick two different schools.</p>' : ''}
    <div class="opts">${seg('pickSide', [['home', 'Home'], ['away', 'Away']], x.side, 'You play')}
    ${seg('setQ', [[120, '2 min'], [240, '4 min'], [480, '8 min (full)']], st.settings.qLen, 'Quarter length')}
    ${seg('setClock', [[35, '35 seconds'], [0, 'Off (classic)']], st.settings.shotClock, 'Shot clock')}
    ${diffSeg(st.settings.difficulty)}</div>
    ${alt ? seg('setThrow', [[1, 'Alternate kit'], [0, 'Regular']], x.throwback ? 1 : 0, 'Kits') + '<p class="fine">An alternate kit is worn by a team that has earned one: the 1912-style throwback for Hot Springs, a Heritage strip for the other schools.</p>' : ''}
    <div class="row end">${btn('title', 'Back')}${btn('startExhibition', 'Tip off', { cls: 'primary', disabled: x.home === x.away })}</div>
  </div>`;
}

// ---------------------------------------------------------------- season setup
export function seasonSetupScreen(st) {
  const x = st.pick;
  const t = team(x.school);
  return `<div class="panel wide">
    <h2>New season</h2>
    <p>Pick your school and a boys or girls team. Play a county schedule, then the state bracket for Class ${esc(t.cls)}, the size group your school plays in. The state final is at ${esc(FINALS.name)}, ${esc(FINALS.city)}.</p>
    ${seg('pickProgram', [['boys', 'Boys'], ['girls', 'Girls']], x.program, 'Boys / Girls team')}
    ${grid('pickSchool', x.school, 'School')}
    ${seg('pickLength', [['short', 'Short: 3 games'], ['full', 'Full: 8 games']], x.length, 'Regular season')}
    ${seg('setQ', [[120, '2 min'], [240, '4 min'], [480, '8 min (full)']], st.settings.qLen, 'Quarter length')}
    ${diffSeg(st.settings.difficulty)}
    ${st.season && !st.season.done ? '<p class="warn">Starting a new season replaces the season in progress.</p>' : ''}
    <div class="row end">${btn('title', 'Back')}${btn('startSeason', 'Start season', { cls: 'primary' })}</div>
  </div>`;
}

// ---------------------------------------------------------------- season hub
// How strong the next opponent is beside your own team (S3-12): both ratings as the roster screen's Ovr, and three bars for the gap.
// teamRating is on the Ovr scale of the roster screen; a gap of THREAT_GAP or more either way is a clear favourite or underdog.
export const THREAT_GAP = 4;
export function threatOf(S, oppKey) {
  const rate = (k) => Math.round(teamRating(teamFor(k, S.program, S.cls, S.seed).roster));
  const mine = rate(S.school), theirs = rate(oppKey), gap = theirs - mine;
  const bars = gap >= THREAT_GAP ? 3 : gap <= -THREAT_GAP ? 1 : 2;
  return { mine, theirs, bars, word: bars === 3 ? 'tougher than you' : bars === 1 ? 'weaker than you' : 'an even match' };
}
const threatLine = (S, oppKey) => { const t = threatOf(S, oppKey); return `<p class="threat">Overall <b>${t.theirs}</b> (yours ${t.mine}) · Threat <span class="bars" role="img" aria-label="${t.bars} of 3: ${t.word}">${'▮'.repeat(t.bars)}${'▯'.repeat(3 - t.bars)}</span> ${t.word}</p>`; };
export function hubScreen(st, fact) {
  const S = st.season;
  const me = team(S.school);
  const g = nextGame(S);
  let next = '';
  if (g) {
    const opp = team(g.opp);
    const where = g.arena ? `${esc(FINALS.name)}, ${esc(FINALS.city)}` : g.home ? esc(me.gym || `${me.short} home gym`) : `at ${opp.gym ? `${esc(opp.gym)} (${esc(opp.short)})` : esc(opp.short)}`;
    next = `<section class="card next" aria-label="Next game">
      <p class="kicker">${esc(g.round || 'Regular season')} · ${esc(g.month)}</p>
      <div class="vs">${crest(me, 52)}<span>vs</span>${crest(opp, 52)}</div>
      <p class="big">${esc(me.short)} ${esc(me.mascot)} vs ${esc(opp.short)} ${esc(opp.mascot)}</p>
      <p>${where}${g.rival ? ` · <span class="tag">Rivalry game</span>` : ''}${opp.fictional ? ' · <span class="tag">fictional town</span>' : ''}</p>
      <p class="sub">They play: <b>${esc(opp.style.name)}</b>. ${esc(opp.style.blurb)}</p>
      ${threatLine(S, g.opp)}
      <div class="row">${btn('playSeason', 'Play game', { cls: 'primary' })}${btn('simSeason', 'Sim game')}</div>
      <p class="fine">Sim game rates both rosters and scores a result for you. It counts toward your record and seed.</p>
    </section>`;
  } else if (S.done) {
    next = S.champion
      ? `<section class="card next champ"><p class="kicker">Season complete</p><p class="big">State champions!</p><p>${esc(me.short)} ${progLabel(S.program)} · Class ${esc(S.cls)} · ${S.w}-${S.l}</p><div class="row">${btn('seasonSetup', 'New season', { cls: 'primary' })}${btn('trophies', 'Trophy Room')}</div></section>`
      : `<section class="card next"><p class="kicker">Season over</p><p class="big">Eliminated in the ${esc((S.eliminated || 'bracket').toLowerCase())}</p><p>Final record ${S.w}-${S.l}. Every banner starts somewhere.</p><div class="row">${btn('seasonSetup', 'New season', { cls: 'primary' })}${btn('bracket', 'View bracket')}</div></section>`;
  }
  const rows = S.games.map((x, i) => {
    const o = team(x.opp);
    const res = x.result ? `<b class="${x.result.us > x.result.them ? 'w' : 'l'}">${x.result.us > x.result.them ? 'W' : 'L'} ${x.result.us}-${x.result.them}</b>` : (i === S.idx && S.phase === 'regular' ? '<span class="tag">next</span>' : '');
    return `<li>${crest(o, 24, 'crest sm')}<span class="sch-when">${esc(x.month)}</span><span class="sch-opp">${x.home ? 'vs' : 'at'} ${esc(o.short)}${x.rival ? ' <span class="tag">rival</span>' : ''}${o.fictional ? ' <span class="tag">fictional</span>' : ''}</span>${res}</li>`;
  }).join('');
  return `<div class="panel wide hub">
    <header class="hub-h">${crest(me, 56)}<div><h2>${esc(me.short)} ${esc(me.mascot)}</h2><p>${progLabel(S.program)} · Class ${esc(S.cls)} · Record <b>${S.w}-${S.l}</b></p></div></header>
    ${next}
    <section class="card"><h3>Schedule</h3><ol class="sched">${rows}</ol>
      ${S.bracket ? `<div class="row">${btn('bracket', 'State bracket')}</div>` : `<p class="fine">Then: Class ${esc(S.cls)} state bracket, March. The final is at ${esc(FINALS.name)}.</p>`}</section>
    ${fact ? factCard(fact) : ''}
    <div class="row end">${btn('title', 'Menu')}${btn('roster', 'Roster')}</div>
  </div>`;
}

export const factCard = (f) => `<aside class="card fact" aria-label="Did you know?"><p class="kicker">Did you know? · ${esc(f.tag)}</p><p>${esc(f.text)}</p><p class="src">Source: ${esc(f.source)}</p></aside>`;

export function rosterScreen(st, key, program, roster) {
  const t = team(key);
  return `<div class="panel wide">
    <header class="hub-h">${crest(t, 48)}<div><h2>${esc(t.short)} ${esc(t.mascot)} roster</h2><p>${progLabel(program)} · <b>All players are fictional.</b></p></div></header>
    <div class="tbl-wrap"><table class="tbl"><caption class="sr-only">Roster</caption><thead><tr><th>#</th><th>Name</th><th>Pos</th><th>Ht</th><th class="opt">Gr</th><th>Shoot</th><th class="opt">Inside</th><th>Def</th><th>Ovr</th></tr></thead>
    <tbody>${roster.map((p, i) => `<tr${i < 5 ? ' class="starter"' : ''}><td>${p.num}</td><td>${esc(fullName(p))}</td><td>${p.pos}</td><td>${heightStr(p.height)}</td><td class="opt">${p.grade}</td><td>${Math.round(p.sht * 100)}</td><td class="opt">${Math.round(p.ins * 100)}</td><td>${Math.round(p.def * 100)}</td><td><b>${p.ovr}</b></td></tr>`).join('')}</tbody></table></div>
    <p class="fine">Starters are highlighted. Names are random pairings from generic name lists; any resemblance to a real person is a coincidence.</p>
    <div class="row end">${btn('back', 'Back', { cls: 'primary' })}</div>
  </div>`;
}

// Why the player sits where they do in the bracket (S4-17): the seed follows the regular-season record, the other teams are seeded by rating.
export function seedLine(S) {
  const played = S.games.filter((x) => x.result), w = played.filter((x) => x.result.us > x.result.them).length;
  return `Seeded ${S.bracket.seeds.indexOf(S.school) + 1} on a regular-season record of ${w}-${played.length - w}. Your seed follows your record; the other teams are seeded by rating.`;
}
export function bracketScreen(st) {
  const S = st.season, B = S.bracket;
  const col = (r) => {
    const games = B.rounds[r] || [];
    const body = games.length ? games.map((g) => {
      const line = (k, seed, sc, w) => { const t = team(k); return `<div class="bline${k === S.school ? ' me' : ''}${w === k ? ' won' : ''}">${crest(t, 20, 'crest sm')}<span>${seed ? `<small>${seed}</small> ` : ''}${esc(t.short)}</span><b>${sc ?? ''}</b></div>`; };
      return `<div class="bgame">${line(g.a, g.seedA, g.score ? g.score[0] : null, g.winner)}${line(g.b, g.seedB, g.score ? g.score[1] : null, g.winner)}</div>`;
    }).join('') : '<p class="fine">To be decided</p>';
    return `<section class="bcol"><h3>${ROUNDS[r]}</h3>${r === 2 ? `<p class="fine">${esc(FINALS.name)}, ${esc(FINALS.city)}</p>` : ''}${body}</section>`;
  };
  return `<div class="panel wide">
    <h2>Class ${esc(S.cls)} state bracket · ${progLabel(S.program)}</h2>
    <p class="fine">Garland County schools of this class plus fictional out-of-county towns. Results other than yours are simulated.</p>
    <p class="fine seed-line">${esc(seedLine(S))}</p>
    <div class="bracket">${col(0)}${col(1)}${col(2)}</div>
    <div class="row end">${btn('back', 'Back', { cls: 'primary' })}</div>
  </div>`;
}

// ---------------------------------------------------------------- in-game overlays
const teamLine = (m, t) => { const T = m.teams[t]; const s = (k) => T.roster.reduce((a, r) => a + r.st[k], 0); return { fg: `${s('fgm')}/${s('fga')}`, tp: `${s('tpm')}/${s('tpa')}`, ft: `${s('ftm')}/${s('fta')}`, reb: s('reb'), ast: s('ast'), to: s('to'), stl: s('stl'), blk: s('blk') }; };
export function teamTotals(m) {
  const a = teamLine(m, 0), b = teamLine(m, 1);
  const row = (k, l) => `<tr><th scope="row">${l}</th><td>${a[k]}</td><td>${b[k]}</td></tr>`;
  return `<table class="tbl tot"><thead><tr><th></th><th>${esc(m.teams[0].abbr)}</th><th>${esc(m.teams[1].abbr)}</th></tr></thead><tbody>${row('fg', 'Field goals')}${row('tp', '3-pointers')}${row('ft', 'Free throws')}${row('reb', 'Rebounds')}${row('ast', 'Assists')}${row('stl', 'Steals')}${row('blk', 'Blocks')}${row('to', 'Turnovers')}</tbody></table>`;
}
export function boxTable(m, t) {
  const T = m.teams[t];
  return `<div class="tbl-wrap"><table class="tbl box"><caption>${esc(T.short)} ${esc(T.mascot)} (fictional players)</caption><thead><tr><th>#</th><th>Player</th><th>Pts</th><th>Reb</th><th>Ast</th><th>FG</th><th>3P</th><th>FT</th><th>PF</th></tr></thead>
  <tbody>${T.roster.filter((r) => r.st.sec > 0).map((r) => `<tr><td>${r.num}</td><td>${esc(r.first[0])}. ${esc(r.last)}</td><td><b>${r.st.pts}</b></td><td>${r.st.reb}</td><td>${r.st.ast}</td><td>${r.st.fgm}/${r.st.fga}</td><td>${r.st.tpm}/${r.st.tpa}</td><td>${r.st.ftm}/${r.st.fta}</td><td>${r.st.pf}${r.out ? ' (out)' : ''}</td></tr>`).join('')}</tbody></table></div>`;
}
const scoreLine = (m) => `<div class="final-score"><span>${crest(m.teams[0], 40)}<b>${esc(m.teams[0].short)}</b><em>${m.teams[0].score}</em></span><span>${crest(m.teams[1], 40)}<b>${esc(m.teams[1].short)}</b><em>${m.teams[1].score}</em></span></div>`;

const soundLabel = (st) => (st.settings.sound ? 'Sound: On' : 'Sound: Off');
export function pauseScreen(st, m, showBox) {
  return `<div class="panel">
    <h2>Paused</h2>${scoreLine(m)}
    <p class="goal"><b>Goal:</b> score more than the other team. Hold Shoot, and let go in the green.</p>
    <nav class="menu">${btn('resume', 'Resume', { cls: 'primary' })}${btn('toggleBox', showBox ? 'Hide box score' : 'Box score')}${btn('help', 'How to play')}${btn('settings', 'Settings')}${btn('toggleSound', soundLabel(st))}${btn('quit', st.quitArmed ? (st.mode === 'season' ? 'Yes, quit and take the loss' : 'Yes, quit and lose this game') : st.mode === 'season' ? 'Quit game (counts as a loss)' : 'Quit to menu')}</nav>
    ${st.quitArmed ? `<p class="warn" role="status">${st.mode === 'season' ? `This game will be recorded as a loss${st.season && st.season.phase === 'bracket' ? ' and ends your playoff run' : ''}. Press Quit again to leave, or Resume to keep playing.` : 'This game will be lost. Press Quit again to leave, or Resume to keep playing.'}</p>` : ''}
    ${showBox ? teamTotals(m) + boxTable(m, m.user.team >= 0 ? m.user.team : 0) : ''}
  </div>`;
}

// The Hot Streak pause card: the same Paused panel as a match, with the run so far in place of the box score.
export function soPauseScreen(st, so) {
  return `<div class="panel">
    <h2>Paused</h2>
    <p class="goal"><b>${so.practice ? 'Practice' : 'Hot Streak'}:</b> ${so.score} points, ${so.made} of ${so.att} made, ${Math.ceil(so.t)} seconds left.</p>
    <p class="goal"><b>Goal:</b> make as many shots as you can before time runs out. Hold Shoot, and let go in the green.</p>
    <nav class="menu">${btn('resume', 'Resume', { cls: 'primary' })}${btn('help', 'How to play')}${btn('settings', 'Settings')}${btn('toggleSound', soundLabel(st))}${btn('quit', st.quitArmed ? 'Yes, quit and lose this run' : 'Quit to menu')}</nav>
    ${st.quitArmed ? '<p class="warn" role="status">This run will be lost. Press Quit again to leave, or Resume to keep shooting.</p>' : ''}
  </div>`;
}

export function breakScreen(m, fact) {
  const q = m.clock.q;
  const title = q === 2 ? 'Halftime' : q >= 4 ? (m.teams[0].score === m.teams[1].score ? 'Tied! Overtime next' : 'End of regulation') : `End of Q${q}`;
  return `<div class="panel">
    <h2>${title}</h2>${scoreLine(m)}
    ${teamTotals(m)}
    ${fact ? factCard(fact) : ''}
    <div class="row end">${btn('continueGame', q === 2 ? 'Start the second half' : q >= 4 ? 'Start overtime' : `Start Q${q + 1}`, { cls: 'primary' })}</div>
  </div>`;
}

// Where a game was played: the finals arena, or the home team's gym when the research confirmed its name.
const placeOf = (m) => (m.venueInfo && m.venueInfo.kind === 'arena' ? FINALS.name : (m.teams[0].gym || ''));
// What most decided a loss (S2-09): the box-score gap that is largest against the player's team, with one thing to try.
// Returns null unless the player lost. A gap counts when it clears its own floor; if none does, the loss was spread out.
export function whyLost(m) {
  const ut = m.user.team, w = m.winner;
  if (ut < 0 || w === ut || w == null) return null;
  const sum = (t, k) => m.teams[t].roster.reduce((x, r) => x + r.st[k], 0);
  const us = { to: sum(ut, 'to'), reb: sum(ut, 'reb'), pf: sum(ut, 'pf'), fgm: sum(ut, 'fgm'), fga: sum(ut, 'fga') };
  const them = { to: sum(w, 'to'), reb: sum(w, 'reb'), pf: sum(w, 'pf'), fgm: sum(w, 'fgm'), fga: sum(w, 'fga') };
  const pct = (o) => (o.fga ? Math.round(100 * o.fgm / o.fga) : 0);
  const found = [
    { gap: (us.to - them.to) / 3, why: `You turned it over ${us.to} times to their ${them.to}.`, tip: 'Pass to the open teammate before a defender closes in.', ok: us.to - them.to >= 3 },
    { gap: (them.reb - us.reb) / 4, why: `They won the boards, ${them.reb} to ${us.reb}.`, tip: 'After a miss, get under the rim before they do.', ok: them.reb - us.reb >= 4 },
    { gap: (pct(them) - pct(us)) / 10, why: `They shot ${pct(them)}% to your ${pct(us)}%.`, tip: 'Take the open look, and let go in the green.', ok: us.fga >= 8 && pct(them) - pct(us) >= 10 },
    { gap: (us.pf - them.pf) / 4, why: `You committed ${us.pf} fouls to their ${them.pf}.`, tip: 'Stay in front of the shooter instead of reaching in.', ok: us.pf - them.pf >= 4 },
  ].filter((c) => c.ok).sort((a, b) => b.gap - a.gap);
  return found[0] ? { why: found[0].why, tip: found[0].tip } : { why: 'No one number decided it.', tip: 'Stay patient and take the open shot.' };
}
const whyCard = (m) => { const y = whyLost(m); return y ? `<section class="card why"><h3>Why it slipped</h3><p>${esc(y.why)}</p><p class="fine">Try: ${esc(y.tip)}</p></section>` : ''; };
export function finalScreen(st, m, tops, extra = '') {
  const w = m.winner, ut = m.user.team;
  const head = ut < 0 ? `${esc(m.teams[w].short)} win` : w === ut ? 'You win!' : `${esc(m.teams[w].short)} win`;
  return `<div class="panel">
    <p class="kicker">Final${m.clock.q > 4 ? (m.clock.q > 5 ? ` (${m.clock.q - 4} OT)` : ' (OT)') : ''}${placeOf(m) ? ` · ${esc(placeOf(m))}` : ''}</p>
    <h2>${head}</h2>${scoreLine(m)}
    ${whyCard(m)}
    <section class="card tops"><h3>Top performers</h3>${tops.map((t) => `<p><b>${esc(t.team)}:</b> #${t.num} ${esc(t.name)} · ${t.pts} pts, ${t.reb} reb, ${t.ast} ast</p>`).join('')}<p class="fine">All players are fictional.</p></section>
    ${extra}
    ${boxTable(m, ut >= 0 ? ut : w)}
    <div class="row end">${st.mode === 'season' ? btn('afterSeasonGame', 'Continue', { cls: 'primary' }) : st.mode === 'challenge' ? btn('afterChallenge', 'Continue', { cls: 'primary' }) : `${btn('title', 'Menu')}${btn('rematch', 'Rematch', { cls: 'primary' })}`}</div>
  </div>`;
}

export const rookieNudgeCard = () => `<section class="card why"><h3>Struggling?</h3><p>Try Rookie: a wider shot window, slower defenders and a weaker opponent. You can switch it in Settings, and the meter assist is there too.</p></section>`;
export function championScreen(st) {
  const S = st.season, t = team(S.school);
  return `<div class="panel champ-panel" style="--tc:${t.colors.primary};--tc2:${t.colors.secondary}">
    <div class="pennant" aria-hidden="true"><span>STATE</span><span>CHAMPS</span></div>
    ${crest(t, 96)}
    <h2>State champions!</h2>
    <p class="big">${esc(t.short)} ${esc(t.mascot)} · ${progLabel(S.program)} · <span class="nb">Class ${esc(S.cls)}</span></p>
    <p>Won the state final at ${esc(FINALS.name)}, ${esc(FINALS.city)}. Season record ${S.w}-${S.l}.</p>
    <p class="fine">Your season is a game result, not a real title. A banner has been added to your Trophy Room.</p>
    <div class="row end">${btn('trophies', 'Trophy Room')}${btn('hub', 'Continue', { cls: 'primary' })}</div>
  </div>`;
}

// ---------------------------------------------------------------- shootout
// One lucky run is not how you shoot: the average of the last few finished runs sits beside the best (S3-07).
const hotAverage = (best) => { const n = cleanRecent(best && best.recent).length; return n >= 2 ? ` · Average of your last ${n}: <b>${recentAverage(best.recent)}</b>` : ''; };
// The best for each difficulty, the meter assist apart (S3-04): the single best above mixes Rookie with the assist and All-State without it.
const tierName = (d) => (DIFF[d] ? DIFF[d].name : 'Varsity');
const tierText = (best, diff) => {
  const t = cleanTiers(best && best.tiers), plain = t[tierKey(diff, false)], assisted = t[tierKey(diff, true)];
  return `Best on ${esc(tierName(diff))}: <b>${plain || 'none yet'}</b>${assisted ? ` · with the meter assist: <b>${assisted}</b>` : ''}.`;
};
export function shootoutSetupScreen(st) {
  const x = st.pick;
  return `<div class="panel wide">
    <h2>Hot Streak</h2>
    <p>60 seconds, seven spots around the arc and the elbows. Inside spots are worth 2, beyond the arc 3. Three makes in a row fill the steam gauge for double points; six in a row for triple. Your shooter is the best jump shooter on the roster (fictional).</p>
    ${seg('pickProgram', [['boys', 'Boys'], ['girls', 'Girls']], x.program, 'Boys / Girls team')}
    ${grid('pickSchool', x.school, 'School')}
    <p>Best score: <b>${st.save.best.shootout || 0}</b>${hotAverage(st.save.best)}</p>
    <p class="fine">${tierText(st.save.best, st.settings.difficulty)}</p>
    <p class="fine">${esc(DIFF[st.settings.difficulty] ? DIFF[st.settings.difficulty].name : 'Varsity')} medals: Bronze ${ladder(st.settings.difficulty).bronze}, Silver ${ladder(st.settings.difficulty).silver}, Gold ${ladder(st.settings.difficulty).gold}.</p>
    <p class="fine">New to the shot meter? Practice is 30 seconds of free shooting from the same spots. It is not scored and does not touch your best.</p>
    <div class="row end">${btn('title', 'Back')}${btn('startPractice', 'Practice')}${btn('startShootout', 'Start', { cls: 'primary' })}</div>
  </div>`;
}
const hotMedal = (so) => { const m = medalFor(so.score, so.difficulty), nx = nextMedal(so.score, so.difficulty); return `<p class="medal">${m ? `<b>${m} medal.</b>` : 'No medal yet.'}${nx ? ` ${nx.name} is ${nx.at} points.` : ' That is the top of the ladder.'}</p>`; };
export function shootoutEndScreen(st, so, isBest, awards = '') {
  if (so.practice) return `<div class="panel">
    <p class="kicker">Practice · time</p>
    <h2>${so.made} of ${so.att} made</h2>
    <p>${so.att ? `That is ${Math.round((100 * so.made) / so.att)}%. ` : ''}Practice is not scored.</p>
    <div class="row end">${btn('title', 'Menu')}${btn('startPractice', 'Practice again')}${btn('startShootout', 'Play Hot Streak', { cls: 'primary' })}</div>
  </div>`;
  return `<div class="panel">
    <p class="kicker">Hot Streak · time</p>
    <h2>${so.score} points</h2>
    <p>${so.made} of ${so.att} made${so.att ? ` (${Math.round((100 * so.made) / so.att)}%)` : ''}.</p>
    <p>${isBest ? '<b>New best!</b>' : `Best: <b>${st.save.best.shootout}</b>`}${hotAverage(st.save.best)}</p>
    <p class="fine">${so.tierBest ? `<b>New best on ${esc(tierName(so.difficulty))}${so.assist ? ' with the meter assist' : ''}!</b> ` : ''}${tierText(st.save.best, so.difficulty)}</p>
    ${hotMedal(so)}
    ${awards}
    <div class="row end">${btn('title', 'Menu')}${btn('startShootout', 'Go again', { cls: 'primary' })}</div>
  </div>`;
}

// ---------------------------------------------------------------- challenges and trophies
// After a finished challenge: the stars it now holds, the ones this win added, and the next goal still open.
export function starsLine(s) {
  if (!s) return '';
  const n = starCount(s.now), added = starCount(s.now & ~s.had), open = STAR_GOALS.find((x) => !(s.now & x.bit));
  return `<p><b>Stars: <span role="img" aria-label="${n} of 3">${'★'.repeat(n)}${'☆'.repeat(3 - n)}</span></b>${added ? ` (${added} new)` : ''}${open ? ` Next: ${esc(open.text)}` : ' All three earned.'}</p>`;
}
export function challengesScreen(st) {
  const done = st.save.challenges || {};
  return `<div class="panel wide">
    <h2>Banner Challenges</h2>
    <p>Short scenarios built around real Garland County basketball history. Each is a <b>game scenario, not a recreation</b> of a real game: the players and situations are fictional.</p>
    <div class="clist">${CHALLENGES.map((c) => {
      const t = team(c.school);
      const g = goalsMet(st.save, c.id), n = starCount(g);
      return `<article class="card chal${done[c.id] ? ' done' : ''}">
        <header>${crest(t, 40)}<div><h3>${esc(c.title)}${done[c.id] ? ' <span class="tag ok">Completed ✓</span>' : ''}</h3><p class="kicker">${esc(c.who)}</p></div></header>
        <p class="fact-line">${esc(c.fact)} <span class="src">Source: ${esc(c.source)}</span></p>
        <p><b>Setup:</b> ${esc(c.setup)}</p><p><b>Goal:</b> ${esc(c.goal)}</p>
        <div class="stars"><p><b>Stars:</b> <span class="star-row" role="img" aria-label="${n} of 3 stars">${'★'.repeat(n)}${'☆'.repeat(3 - n)}</span></p><ul class="plain">${STAR_GOALS.map((s) => `<li${g & s.bit ? ' class="met"' : ''}>${g & s.bit ? '★' : '☆'} ${esc(s.text)}${g & s.bit ? ' <span class="sr-only">(done)</span>' : ''}</li>`).join('')}</ul></div>
        <div class="row">${(c.programs || [c.program]).map((p) => btn('playChallenge', c.programs ? `Play (${progLabel(p)})` : 'Play', { arg: `${c.id}|${p}`, cls: 'primary' })).join('')}</div>
      </article>`;
    }).join('')}</div>
    <div class="row end">${btn('title', 'Back')}</div>
  </div>`;
}


// ---------------------------------------------------------------- career, achievements, looks (S3-01)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayLabel = (k) => `${MONTHS[+k.slice(5, 7) - 1]} ${+k.slice(8, 10)}`;
const sign = (n) => (n > 0 ? `+${n}` : String(n));
export function cosmeticName(key) {
  const [kind, id] = key.split(':');
  if (kind === 'ball') return `${(BALLS.find((b) => b.id === id) || { name: id }).name} ball`;
  if (kind === 'floor') return `${(FLOORS.find((f) => f.id === id) || { name: id }).name} court finish`;
  if (kind === 'kit') return `${(team(id) || { short: id }).short} Heritage kit`;
  return key;
}
const wlText = (x) => (x && x.g ? `${x.w}-${x.g - x.w}` : '0-0');
function careerCard(sv) {
  const c = sv.career;
  if (!c || !c.games) return '<section class="card"><h3>Career</h3><p class="fine">Play a game and your record starts here: wins, points, personal bests and streaks.</p></section>';
  const schools = COUNTY.filter((t) => c.bySchool[t.key]).map((t) => `<li>${crest(t, 24, 'crest sm')}<span><b>${esc(t.short)}:</b> ${wlText(c.bySchool[t.key])}, ${c.bySchool[t.key].pts} points</span></li>`).join('');
  const champs = COUNTY.filter((t) => c.champs[t.key]).map((t) => `${esc(t.short)} x${c.champs[t.key]}`).join(', ');
  return `<section class="card"><h3>Career</h3><ul class="plain kv">
    <li>Games: <b>${c.games}</b> · Wins: <b>${c.wins}</b> · Losses: <b>${c.losses}</b></li>
    <li>Win streak: <b>${c.streak}</b> now, <b>${c.bestStreak}</b> best</li>
    <li>Points: <b>${c.pts}</b> · Threes: <b>${c.threes}</b> · Rebounds: <b>${c.reb}</b> · Assists: <b>${c.ast}</b> · Steals: <b>${c.steals}</b> · Blocks: <b>${c.blocks}</b></li>
    <li>Best game: <b>${c.best.pts}</b> points, <b>${c.best.threes}</b> threes, <b>${c.best.steals}</b> steals, <b>${c.best.blocks}</b> blocks</li>
    <li>Biggest win: <b>${c.best.margin}</b> points</li>
    <li>By difficulty: ${DIFF.map((d, i) => `${esc(d.name)} <b>${wlText(c.byDiff[i])}</b>`).join(' · ')}</li>
    <li>By mode: Exhibition <b>${wlText(c.byMode.exhibition)}</b> · Season <b>${wlText(c.byMode.season)}</b> · Challenges <b>${wlText(c.byMode.challenge)}</b> · Daily <b>${wlText(c.byMode.daily)}</b></li>
    ${champs ? `<li>State titles won in play: <b>${champs}</b></li>` : ''}</ul>
    ${schools ? `<h4 class="sub-h">By school</h4><ul class="plain">${schools}</ul>` : ''}</section>`;
}
function achievementsCard(sv) {
  const have = sv.achievements || {}, n = ACHIEVEMENTS.filter((a) => have[a.id]).length;
  return `<section class="card"><h3>Achievements <small>${n} of ${ACHIEVEMENTS.length}</small></h3><ul class="ach">${ACHIEVEMENTS.map((a) => `<li class="${have[a.id] ? 'got' : ''}"><b>${esc(a.name)}</b><span>${esc(a.how)}</span><em>${have[a.id] ? `Earned ${esc(dayLabel(have[a.id]))}` : 'Not yet'}</em></li>`).join('')}</ul></section>`;
}
function looksCard(sv) {
  const u = sv.unlocks || {};
  const row = (name, key, how) => `<li>${esc(name)}: <b>${u[key] ? 'unlocked' : 'locked'}</b>${u[key] ? '' : ` (${esc(how.replace(/[.]$/, ''))})`}</li>`;
  return `<section class="card"><h3>Looks to earn</h3><ul class="plain kv">${BALLS.filter((b) => b.unlock).map((b) => row(`${b.name} ball`, unlockKey('ball', b.id), b.unlock)).join('')}${FLOORS.filter((f) => f.unlock).map((f) => row(`${f.name} court finish`, unlockKey('floor', f.id), f.unlock)).join('')}${COUNTY.filter((t) => t.key !== 'hot-springs').map((t) => row(`${t.short} Heritage kit`, kitKey(t.key), `win ${KIT_WINS} games with ${t.short}`)).join('')}</ul>
    <p class="fine">Choose a ball and a court finish in Settings. Wear a kit from the Exhibition screen or a season.</p></section>`;
}
// A ball or court-finish picker: a locked choice stays visible with the way to earn it, and does nothing when pressed.
function lookSeg(act, items, cur, label, kind, unlocks) {
  const btns = items.map((it) => {
    const open = !it.unlock || unlocks[unlockKey(kind, it.id)];
    return open ? btn(act, esc(it.name), { arg: it.id, pressed: it.id === cur, cls: 'seg-b' })
      : `<button class="btn seg-b locked" data-act="${act}" data-arg="${esc(it.id)}" aria-disabled="true" aria-label="${esc(it.name)}, locked. ${esc(it.unlock)}">${esc(it.name)}<small>${esc(it.unlock)}</small></button>`;
  }).join('');
  return `<div class="seg" role="group" aria-label="${esc(label)}"><span class="seg-l">${esc(label)}</span>${btns}</div>`;
}
// What a finished game or Hot Streak brought: personal bests, achievements and unlocks.
export function awardsCard(aw) {
  if (!aw || !(aw.bests.length || aw.ach.length || aw.cos.length)) return '';
  const lines = [
    ...aw.bests.map((b) => `<li><b>New personal best:</b> ${b.value} ${esc(b.name)} (was ${b.was})</li>`),
    ...aw.ach.map((id) => { const a = ACHIEVEMENTS.find((x) => x.id === id); return `<li><b>Achievement:</b> ${esc(a.name)}. ${esc(a.how)}</li>`; }),
    ...aw.cos.map((k) => `<li><b>Unlocked:</b> ${esc(cosmeticName(k))}</li>`),
  ];
  return `<section class="card awards" aria-label="New this game"><h3>New this game</h3><ul class="plain">${lines.join('')}</ul></section>`;
}

// ---------------------------------------------------------------- the daily game
// v: { date, deal, rec (the daily record), today (rec.days[date] or null), cells: [{ d, e }] }
export function dailyScreen(st, v) {
  const D = v.deal, h = team(D.home), a = team(D.away);
  const streak = liveStreak(v.rec, v.date);
  const cell = ({ d, e }) => `<li class="${e ? (e.w ? 'won' : 'lost') : ''}${d === v.date ? ' today' : ''}" aria-label="${esc(dayLabel(d))}: ${e ? (e.w ? `won, margin ${sign(e.m)}` : `played, margin ${sign(e.m)}`) : d === v.date ? 'today, not played yet' : 'not played'}"><span>${+d.slice(8, 10)}</span><b>${e ? (e.w ? '✓' : '·') : ''}</b></li>`;
  return `<div class="panel wide daily">
    <h2>Daily game</h2>
    <p class="kicker">${esc(dayLabel(v.date))} · the same game for every player today</p>
    <section class="card next"><div class="vs">${crest(h, 52)}<span>vs</span>${crest(a, 52)}</div>
      <p class="big">${esc(h.short)} ${esc(h.mascot)} vs ${esc(a.short)} ${esc(a.mascot)}</p>
      <p>${progLabel(D.program)} · ${qLabel(D.qLen)} quarters · ${esc(DIFF[D.diff].name)}${D.deficit ? ` · you start ${D.deficit} down` : ' · you start level'}</p>
      <p class="sub">They play: <b>${esc(a.style.name)}</b>. ${esc(a.style.blurb)}</p>
      <p>Today's best: <b>${v.today ? `${v.today.w ? 'won' : 'lost'} by ${Math.abs(v.today.m)} (${sign(v.today.m)})` : 'not played yet'}</b> · Streak: <b>${streak}</b> day${streak === 1 ? '' : 's'} · Best streak: <b>${v.rec.bestStreak}</b></p>
    </section>
    <section class="card"><h3>Last two weeks</h3><ol class="cal" aria-label="Daily game history">${v.cells.map(cell).join('')}</ol>
      <p class="fine">A check is a win; a dot is a game played. Your best margin for each day is kept.</p></section>
    <div class="row end">${btn('title', 'Back')}${btn('playDaily', v.today ? 'Play again' : "Play today's game", { cls: 'primary' })}</div>
  </div>`;
}

// How a banner was won (S3-04): a title simmed from the hub says so; one played shows its difficulty and whether the meter assist was on. An older banner has no record of either.
const trophyTag = (x) => (x.seasonSeed != null ? ' · simulated' : [0, 1, 2].includes(x.diff) ? ` · ${DIFF[x.diff].name}${x.assist ? ' with meter assist' : ''}` : '');
export function trophiesScreen(st) {
  const sv = st.save;
  const tro = sv.trophies.length ? sv.trophies.map((x) => { const t = team(x.school); return `<li class="pen" style="--tc:${t.colors.primary};--tc2:${t.colors.secondary}">${crest(t, 36)}<span><b>${esc(t.short)}</b> ${progLabel(x.program)}<br><small>Class ${esc(x.cls)} · ${esc(x.label)}${trophyTag(x)}</small></span></li>`; }).join('') : '<li class="fine">No banners yet. Win a season\'s state final to raise one.</li>';
  const real = COUNTY.filter((t) => t.titles.boys.length + t.titles.girls.length + t.titles.any.length).map((t) => {
    const parts = [];
    if (t.titles.boys.length) parts.push(`boys ${t.titles.boys.join(', ')}`);
    if (t.titles.girls.length) parts.push(`girls ${t.titles.girls.join(', ')}`);
    if (t.titles.any.length) parts.push(`${t.titles.any.join(' and ')} (boys or girls not stated in the source)`);
    return `<li>${crest(t, 24, 'crest sm')}<span><b>${esc(t.short)}:</b> ${parts.join('; ')}</span></li>`;
  }).join('');
  const nDone = Object.keys(sv.challenges || {}).length;
  const nStars = CHALLENGES.reduce((n, c) => n + starCount(goalsMet(sv, c.id)), 0);
  return `<div class="panel wide">
    <h2>Trophy Room</h2>
    <section class="card"><h3>Your banners</h3><ul class="pens">${tro}</ul></section>
    <section class="card"><h3>Records and unlocks</h3><ul class="plain kv">
      <li>Hot Streak best: <b>${sv.best.shootout || 0}</b></li>
      <li>Banner Challenges completed: <b>${nDone} of ${CHALLENGES.length}</b></li>
      <li>Challenge stars: <b>${nStars} of ${CHALLENGES.length * 3}</b></li>
      <li>1912-style throwback kit (Hot Springs): <b>${sv.unlocks.throwback ? 'unlocked' : 'locked'}</b>${sv.unlocks.throwback ? '' : ' (complete the "1912 Colors" challenge)'}</li></ul></section>
    ${careerCard(sv)}
    ${achievementsCard(sv)}
    ${looksCard(sv)}
    <section class="card"><h3>Real title years</h3><p class="fine">Basketball state titles from the research (source: Wikipedia school pages, as compiled in <code>shared/data/schools.json</code>). No titles were found for the other five schools.</p><ul class="plain">${real}</ul></section>
    <div class="row end">${btn('title', 'Back', { cls: 'primary' })}</div>
  </div>`;
}

// ---------------------------------------------------------------- help and settings
export function helpScreen(st, tab = 'controls') {
  const tabs = [['controls', 'Controls'], ['play', 'Playing'], ['rules', 'Game rules'], ['about', 'About & sources']];
  let body = '';
  if (tab === 'controls') body = `<table class="tbl keys"><thead><tr><th>Action</th><th>Keyboard</th><th>Touch</th></tr></thead><tbody>
    <tr><td>Move</td><td>Arrow keys or WASD</td><td>Left stick</td></tr>
    <tr><td>Shoot: hold, release at the top of the jump</td><td><kbd>Space</kbd></td><td>SHOOT (hold)</td></tr>
    <tr><td>On defense: jump to block or rebound</td><td><kbd>Space</kbd></td><td>SHOOT</td></tr>
    <tr><td>Pass toward the stick (or to the most open teammate)</td><td><kbd>X</kbd> or <kbd>J</kbd></td><td>PASS</td></tr>
    <tr><td>On defense: steal</td><td><kbd>X</kbd> or <kbd>J</kbd></td><td>STEAL</td></tr>
    <tr><td>Sprint: hold to run about a quarter faster (it tires you)</td><td><kbd>Shift</kbd></td><td>SPRINT (hold)</td></tr>
    <tr><td>Pump fake: tap Shoot, do not hold it (a defender may jump)</td><td><kbd>Space</kbd> (tap)</td><td>SHOOT (tap)</td></tr>
    <tr><td>Crossover: flip the stick the other way while dribbling</td><td>Arrows or WASD, flipped</td><td>Stick, flicked</td></tr>
    <tr><td>Switch to another defender</td><td><kbd>C</kbd> or <kbd>K</kbd></td><td>SWITCH</td></tr>
    <tr><td>Pause</td><td><kbd>P</kbd> or <kbd>Esc</kbd></td><td>❚❚</td></tr>
    <tr><td>Mute</td><td><kbd>M</kbd></td><td>Speaker button</td></tr></tbody></table>
    <p>Menus: <kbd>Tab</kbd> to move, <kbd>Enter</kbd> to choose, <kbd>Esc</kbd> to go back.</p>
    <h3>Game pad</h3><p>Plug in or wake a pad and press a button. Left stick or D-pad: move. <b>A</b>: shoot (hold, then let go in the green) and jump to block. <b>X</b>: pass or steal. <b>Y</b> or <b>B</b>: switch defender. Bumpers or triggers: sprint. <b>Start</b>: pause. In menus the D-pad moves, <b>A</b> chooses and <b>B</b> goes back.</p>`;
  if (tab === 'play') body = `<h3>The shot meter</h3><ul class="plain bullets">
    <li>Hold Shoot to rise into your jump. A bar fills beside your player.</li>
    <li>Let go when the marker reaches the bright green band at the top of the jump.</li>
    <li>You'll see <b>PERFECT</b>, <b>GOOD</b>, <b>EARLY</b> or <b>LATE</b>. Perfect releases go in far more often.</li>
    <li>Open looks beat contested ones, and close shots beat long ones.</li>
    <li>Near the rim the same button lays it in, and it is more forgiving.</li>
    <li><b>Meter assist</b> (Settings) widens the green band.</li></ul>
    <h3>Free throws</h3><ul class="plain bullets"><li>A marker swings across a bar. Press Shoot when it is in the green middle.</li></ul>
    <h3>Tip-off</h3><ul class="plain bullets"><li>Press Shoot as the tossed ball reaches its peak to jump for it. Good timing wins more tips.</li></ul>
    <h3>Offense</h3><ul class="plain bullets">
    <li>You control whoever has the ball.</li>
    <li>Pass to find open teammates, especially cutters heading to the rim.</li>
    <li>The 35-second shot clock is on the scoreboard.</li></ul>
    <h3>Sprint, fakes and crossovers</h3><ul class="plain bullets">
    <li>Hold Sprint to run about a quarter faster. It wears your legs down, so use it in bursts.</li>
    <li>Tap Shoot quickly for a pump fake: a defender may jump at it and leave you open.</li>
    <li>Flip the stick the other way while you dribble to cross him over.</li>
    <li>Every team uses all three.</li></ul>
    <h3>Difficulty</h3><ul class="plain bullets">
    <li><b>Rookie:</b> a wider shot window and slower defenders, and the other team plays a little weaker.</li>
    <li><b>Varsity:</b> the standard game.</li>
    <li><b>All-State:</b> a narrower window, sharp shooters and aggressive steals, and the other team plays a little stronger.</li>
    <li>Struggling? Try Rookie, or turn on the meter assist in Settings. Change either any time in Settings.</li></ul>
    <h3>Defense</h3><ul class="plain bullets">
    <li>You control the defender nearest the ball (marked <b>YOU</b> with a yellow chevron). Switch defenders any time.</li>
    <li>Stay between your player and the rim.</li>
    <li><b>Careful:</b> reaching in for a steal can be a foul. From a team's 5th foul in a quarter the other side shoots 2 free throws.</li>
    <li>Time your steals and blocks.</li></ul>
    <h3>Telling teams apart</h3><ul class="plain bullets"><li>Home players stand on a solid ring, away players on a dashed ring. Home wears light jerseys, away wears dark ones.</li></ul>`;
  if (tab === 'rules') body = `<p>These are the game's rules. Only the 35-second shot clock is a sourced Arkansas rule; everything else is how this game plays.</p><ul class="plain bullets">
    <li><b>Quarter length:</b> four quarters, 2, 4 or 8 minutes each (8 is the full-length setting). Teams swap ends at halftime.</li>
    <li><b>Shot clock:</b> 35 seconds, Arkansas's clock since 2022-23 (adopted 183-69 in 2020). It resets on a change of possession or when a shot hits the rim, and switches off when less game time remains. "Classic" turns it off.</li>
    <li><b>Scoring:</b> 2 inside the arc, 3 beyond it, 1 per free throw.</li>
    <li><b>Fouls:</b> a shooting foul gives 2 free throws (3 on a three, 1 after a made basket). Reach-in fouls give the ball back out of bounds; from a team's 5th foul in a quarter they give 2 shots (the bonus). Five fouls and a player is out.</li>
    <li><b>Possession:</b> a jump ball starts the game; later quarters alternate.</li>
    <li><b>Overtime:</b> half a quarter (at least 1 minute) until there is a winner.</li>
    <li><b>Violations:</b> shot clock, out of bounds and 5 seconds to inbound.</li>
    <li><b>Subs:</b> tired players are swapped automatically at dead balls.</li></ul>`;
  if (tab === 'about') body = `<p>${FICTION_NOTE}</p>
    <h3>Where the facts come from</h3><ul class="plain bullets">
    <li>School names, cities, mascots, colors, classes and title years: <code>shared/data/schools.json</code>, compiled from Wikipedia school pages and AAA news coverage.</li>
    <li>Colors are stand-in values. Fountain Lake (green and white), Cutter-Morning Star (navy and silver), Jessieville (purple and gold) and Mountain Pine (red and black) are <b>game colors</b>: their real colors were not confirmed.</li>
    <li>Mascot crests are original geometric drawings, not school logos. Gym names are shown only where the research confirmed them (Lakeside's is unconfirmed, so it shows as a home gym).</li>
    <li>The state final venue: ${esc(FINALS.name)}, ${esc(FINALS.address)}, hosted the 2026 AAA basketball state championships. The 3D arena follows its published seating chart (two tiers of royal-blue seats, one end with only a small lower section); everything else in the arena art is generic.</li>
    <li>Gyms are generic game art in each school's colors. Title-year pennants hang only for real state titles; the banners you win in your own seasons hang beside them, marked YOUR SEASON.</li>
    <li>Out-of-county opponents (Fenwick Creek, Sawyer Ridge and others) are fictional towns.</li></ul>
    <h3>Fact cards</h3><ul class="plain facts">${FACTS_LIST.map((f) => `<li>${esc(f.text)} <span class="src">(${esc(f.source)})</span></li>`).join('')}</ul>
    <h3>Credits</h3><p>Spa City Hoops is part of the open-source Hot Springs Games collection (MIT license). Gyms, the arena and their lighting were built in Blender; the photo crowd, pep band and cheer squad cards (on the classic and lite views only), maple floor and block-wall images were painted for this game with AI image generation; everything else is drawn in code, and all sound is synthesized in the browser. The only network use is loading the game's own high-quality art from the same site after it starts: no ads, analytics or accounts.</p>
    <ul class="plain bullets fine">
    <li>Player and fan bodies: built from MakeHuman system assets with MPFB 2 (CC0).</li>
    <li>Motion capture: the CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu; created with funding from NSF EIA-0196217), BVH conversion by Bruce Hahne. Other animation is keyed for this game.</li>
    <li>three.js r186 (MIT), postprocessing by pmndrs (Zlib), N8AO (ISC), the Basis Universal transcoder (Apache-2.0).</li>
    <li>Typefaces: Bebas Neue by Dharma Type and Barlow Condensed by Jeremy Tribby (both SIL Open Font License 1.1).</li>
    <li>Classic 2D court available in Settings → Graphics.</li></ul>`;
  return `<div class="panel wide">
    <h2>How to play</h2>
    <p class="goal"><b>Goal:</b> score more than the other team. Hold Shoot, and let go in the green.</p>
    <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${k === tab}" data-act="helpTab" data-arg="${k}">${l}</button>`).join('')}</div>
    <div class="tabbody" role="tabpanel">${body}</div>
    <div class="row end">${btn('back', 'Back', { cls: 'primary' })}</div>
  </div>`;
}

const saveNote = (saving) => (saving === 'unavailable' ? '<p class="warn" role="status">Saving is unavailable in this browser, so progress lasts only until you close the page.</p>'
  : saving === 'unreadable' ? `<p class="warn" role="status">The saved data on this device is unreadable, so new progress is not being saved. Resetting keeps a copy of the old data and starts a fresh save.</p><div class="row">${btn('resetSave', 'Reset saved data')}</div>`
  : saving === 'newer' ? '<p class="warn" role="status">The saved data was written by a newer version of the game, so it is left alone and this visit is not being saved.</p>' : '');
export function settingsScreen(st, saving) {
  const s = st.settings;
  return `<div class="panel wide">
    <h2>Settings</h2>
    ${seg('setSound', [[1, 'On'], [0, 'Off']], s.sound ? 1 : 0, 'Sound')}
    ${seg('setVol', [[0.25, 'Low'], [0.5, 'Medium'], [0.8, 'High']], s.vol, 'Volume')}
    ${seg('setMusic', [[1, 'On'], [0, 'Off']], s.music === false ? 0 : 1, 'Music')}
    ${seg('setAmbience', [[1, 'On'], [0, 'Off']], s.ambience === false ? 0 : 1, 'Crowd ambience')}
    ${lookSeg('setBall', BALLS, s.ball, 'Ball', 'ball', st.save.unlocks || {})}
    ${lookSeg('setFloor', FLOORS, s.floor, 'Court finish', 'floor', st.save.unlocks || {})}
    ${seg('setMotion', [['auto', 'Follow system'], ['on', 'Reduce'], ['off', 'Full']], s.motion, 'Reduced motion')}
    ${seg('setFlash', [[0, 'Off'], [1, 'On']], s.lessFlash ? 1 : 0, 'Reduce flashing')}
    ${seg('setText', [[100, '100%'], [115, '115%'], [130, '130%']], s.text, 'Text size')}
    ${seg('setTheme', [['auto', 'Default (night)'], ['light', 'Day'], ['dark', 'Night']], s.theme, 'Menu theme')}
    ${diffSeg(s.difficulty)}
    ${seg('setQ', [[120, '2 min'], [240, '4 min'], [480, '8 min (full)']], s.qLen, 'Quarter length')}
    ${seg('setClock', [[35, '35-second clock'], [0, 'Classic (off)']], s.shotClock, 'Shot clock')}
    ${seg('setAssist', [[1, 'On (wider window)'], [0, 'Off']], s.assist ? 1 : 0, 'Meter assist')}
    ${seg('setTouch', [['auto', 'Auto'], ['on', 'Always'], ['off', 'Never']], s.touch, 'Touch controls')}
    ${seg('setHand', [['right', 'Stick left'], ['left', 'Stick right']], s.hand === 'left' ? 'left' : 'right', 'Touch layout')}
    ${seg('setGraphics', [['auto', 'Auto'], ['3d', '3D gym'], ['2d', 'Classic 2D']], s.graphics || 'auto', 'Graphics')}
    ${seg('setReplays', [[1, 'On'], [0, 'Off']], s.replays === false ? 0 : 1, 'Highlight replays')}
    ${canBuzz(s) ? seg('setHaptics', [[1, 'On'], [0, 'Off']], s.haptics === false ? 0 : 1, 'Vibration') : ''}
    ${seg('setTips', [[1, 'Show'], [0, 'Hide']], s.tipsSeen ? 0 : 1, 'First-game tips')}
    ${saveNote(saving)}
    <div class="row end">${btn('back', 'Done', { cls: 'primary' })}</div>
  </div>`;
}

// A fact card for the moment (S4-04): cards about a school come up only in a game that involves that school; the general ones (the shot clock, the finals)
// come up in any. With no schools given, every card is a candidate. The seed still picks which, so a game shows the same cards each time.
export function pickFact(seed, keys = null) {
  const pool = keys ? FACTS_LIST.filter((f) => !f.schools || f.schools.some((k) => keys.includes(k))) : FACTS_LIST;
  const from = pool.length ? pool : FACTS_LIST;
  if (!from.length) return null;
  const n = Math.abs(seed | 0), mine = from.filter((f) => f.schools), rest = from.filter((f) => !f.schools);
  // With the town cards added there are far more general cards than school ones, so a plain draw would show a school's own cards about one time in four
  // (it was three in four with 14 cards). Where a game has both kinds, the seed's parity chooses the kind: about half the cards are about its schools (C4-04).
  if (keys && mine.length && rest.length) { const kind = n % 2 === 0 ? mine : rest; return kind[(n >> 1) % kind.length]; }
  return from[n % from.length];
}
export { banners, rivalry };
