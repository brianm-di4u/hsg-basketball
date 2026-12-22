// Boot, fixed-step loop, scenes, season and challenge flow, saves, and the window.__game test hooks.
import { COUNTY, team, kitFor, banners, FACTS_LIST, FINALS, gymCrowd, rivalry } from './data.js';
import { makeRoster, fullName } from './roster.js';
import { COURT, rimFor, sx, sy } from './court.js';
import { bestPassTarget } from './ai.js';
import { DT, createMatch, tick, startNextPeriod, summary, forceShot, give, commitFoul, topPerformer, startAt, cancelShot } from './sim.js';
import { createSeason, teamFor, nextGame, recordResult, simCurrent, ROUNDS } from './season.js';
import { createShootout, shootoutTick, forceShootoutShot, cancelShootoutShot, SPOTS } from './shootout.js';
import { challenge } from './challenges.js';
import { R, initRender, resize, draw, pop, burst, shake, netHit, rimHit, confetti, is3d, setLook } from './render.js';
import { inkOn, readStyle } from './gl/look.js';
import { G3, load3d, pickTier, info3d, glProbe, resize3d, setTier, animCtl, hit, impact, lastDunker } from './gl/scene3d.js';
import { startHQ, hqInfo, HQ } from './gl/hq.js';
import { CREST_KEYS, crestURL } from './art.js';
import { I, pollGamepad, initInput, initTouch, setEnabled, drain, cancelHeld } from './input.js';
import { AU, unlock, play, setVolume, setOn, setAmbience, setMusic, setMusicTrack, setScene, setPaused, setCrowd, setTension, duck, suspendAudio, audioList, audioRender } from './audio.js';
import { DIFF, meterQuality, SWEET, HUMAN_WINDOW } from './rules.js';
import { writeSave, readSaveSnapshot, resetSave, store, fmtClock, hash, frameDue } from './util.js';
import { mergeSave, seasonText } from './save-policy.js';
import { pushRecent, tierKey, cleanTiers, applyTier, starMask, cleanStars, applyStar, goalsMet, ACHIEVEMENTS, BALLS, FLOORS, ballSkin, floorFinish, unlockKey, kitKey, hasAlt, cleanCareer, cleanDaily, cleanAchievements, applyGame, applyDaily, emptyCareer, newBests, earnedAchievements, earnedCosmetics, liveStreak, addDays } from './career.js';
import { dailyDeal, localDate } from './daily.js';
import * as UI from './ui.js';

const $ = (s) => document.querySelector(s);
const DEFAULTS = { sound: true, vol: 0.5, motion: 'auto', text: 100, theme: 'auto', difficulty: 1, qLen: 120, shotClock: 35, assist: false, touch: 'auto', hand: 'right', graphics: 'auto', replays: true, haptics: true, lessFlash: false, ambience: true, music: true, ball: 'classic', floor: 'natural', tipsSeen: false };
const state = {
  scene: 'title', stack: [], settings: { ...DEFAULTS }, season: null,
  save: { trophies: [], unlocks: { throwback: false }, best: { shootout: 0 }, challenges: {}, stars: {}, career: emptyCareer(), daily: cleanDaily(null), achievements: {} },
  mode: null, match: null, so: null, demo: null, paused: false, showBox: false, helpTab: 'controls', seed: 0,
  pick: { program: 'girls', home: 'hot-springs', away: 'lakeside', side: 'home', school: 'hot-springs', length: 'short', throwback: false },
  chal: null, lastOpts: null, rosterView: null, busy: 0, factSeed: 1, finalShown: false, quitArmed: false,
};
const IN_PLAY = new Set(['game', 'shootout']);
const OVER_GAME = new Set(['game', 'pause', 'soPause', 'break', 'final', 'shootout', 'shootoutEnd', 'champion']);
const SO_SCENES = new Set(['shootout', 'soPause', 'shootoutEnd']); // the Hot Streak court: the run, its pause card and its result

// ---------------------------------------------------------------- saves
let seasonBase = seasonText(null), setupSeasonBase = null, setupSeason = null, saveNotice = '';
const pendingSave = { settings: {}, score: null, tiers: [], stars: [], challenges: [], unlocks: [], trophies: [], games: [], daily: [], achievements: [], season: null };
const copy = x => JSON.parse(JSON.stringify(x));
const currentSnapshot = r => r.kind === 'current' || r.kind === 'absent';
function persist(intent = {}) {
  Object.assign(pendingSave.settings, intent.settings || {});
  if (Number.isFinite(intent.score) && intent.score >= 0) pendingSave.score = Math.max(pendingSave.score ?? 0, intent.score);
  for (const k of ['tiers', 'stars', 'challenges', 'unlocks', 'trophies', 'games', 'daily', 'achievements']) if (intent[k]) pendingSave[k].push(...intent[k]);
  if (intent.season) pendingSave.season = { ...intent.season, value: copy(intent.season.value) };
  const read = readSaveSnapshot();
  if (!currentSnapshot(read)) {
    // A newer save is told once on the title and in Settings, not repeated on every screen (C4-01).
    saveNotice = read.kind === 'invalid' ? (read.newer ? '' : 'The saved data could not be read safely and was left unchanged. Progress is in this tab only. You can reset it in Settings.') : 'Saving is unavailable. Progress is in this tab only.';
    return { saved: false, seasonConflict: false, previousBest: null };
  }
  const previousBest = read.value?.best?.shootout || 0;
  const result = mergeSave(read.value, mergeDefaults(read.value), pendingSave);
  if (!writeSave(result.value)) {
    // This new award passed the fresh whole-season check; retain it if durability fails.
    if (result.seasonAccepted) for (const award of pendingSave.season.trophies || []) {
      if (!pendingSave.trophies.some(old => seasonText(old) === seasonText(award))) pendingSave.trophies.push(copy(award));
    }
    saveNotice = 'Saving is unavailable. Progress is in this tab only.';
    return { saved: false, seasonConflict: false, previousBest };
  }
  // Failed read/write does not consume an earned intent or advance this tab's season base.
  state.settings = cleanSettings(result.value.settings);
  applySettings();
  state.save.trophies = cleanTrophies(result.value.trophies);
  state.save.unlocks = { throwback: false, ...(result.value.unlocks || {}) };
  state.save.best = { shootout: 0, ...(result.value.best || {}) };
  state.save.challenges = result.value.challenges || {};
  mirrorGrowth(result.value);
  setLook(lookOf());
  pendingSave.settings = {}; pendingSave.score = null; pendingSave.tiers = []; pendingSave.stars = [];
  pendingSave.challenges = []; pendingSave.unlocks = []; pendingSave.trophies = [];
  pendingSave.games = []; pendingSave.daily = []; pendingSave.achievements = [];
  if (result.seasonAccepted) {
    seasonBase = seasonText(result.value.season);
    pendingSave.season = null;
  }
  if (result.seasonConflict) {
    pendingSave.season.blocked = true;
    saveNotice = 'This season changed in another tab. Its saved progress was kept. Reload to continue that season.';
  } else saveNotice = '';
  return { saved: true, seasonConflict: result.seasonConflict, seasonAccepted: result.seasonAccepted, previousBest };
}
// The career, daily record and achievements as the save holds them (a damaged field reads as empty).
function mirrorGrowth(v) {
  state.save.stars = cleanStars(v.stars);
  state.save.career = cleanCareer(v.career); state.save.daily = cleanDaily(v.daily); state.save.achievements = cleanAchievements(v.achievements);
}
// A stored save with no tipsSeen is from before the first-game tips: its next write must say seen, not take the new-player default.
function mergeDefaults(stored) {
  return stored && !(stored.settings && 'tipsSeen' in stored.settings) ? { ...DEFAULTS, tipsSeen: true } : DEFAULTS;
}
function prepareSeasonSetup() {
  const read = readSaveSnapshot();
  setupSeason = currentSnapshot(read) ? read.value?.season || null : state.season;
  setupSeasonBase = currentSnapshot(read) ? seasonText(setupSeason) : null;
}
function seasonWritable() {
  const read = readSaveSnapshot();
  const expected = pendingSave.season ? pendingSave.season.base : seasonBase;
  if (pendingSave.season?.blocked || (currentSnapshot(read) && seasonText(read.value?.season) !== expected)) {
    if (pendingSave.season) pendingSave.season.blocked = true;
    saveNotice = 'This season changed in another tab. Its saved progress was kept. Reload to continue that season.';
    render(); return false;
  }
  return true; // Memory play remains available; persist refuses any unsafe write.
}
function advanceSeason(change, awardKind, how) { // how: { diff, assist } of the final that was played, kept with the banner (S3-04)
  if (!seasonWritable()) return false;
  const before = copy(state.season);
  change();
  const S = state.season, awards = [];
  if (S.champion && (awardKind === 'played' || (awardKind === 'sim' && !state.save.trophies.some(t => t.seasonSeed === S.seed && t.school === S.school)))) {
    const award = { school: S.school, program: S.program, cls: S.cls, label: 'Season ' + (state.save.trophies.length + 1) + ' state champions', record: S.w + '-' + S.l };
    if (awardKind === 'sim') award.seasonSeed = S.seed; else if (how) { award.diff = how.diff; award.assist = !!how.assist; }
    awards.push(award); state.save.trophies.push(award);
  }
  const result = persist({ season: { base: pendingSave.season ? pendingSave.season.base : seasonBase, value: S, trophies: awards } });
  if (result.seasonConflict) { state.season = before; return false; }
  return true;
}
// Stored records are untrusted: take only values the game itself can produce, drop what it cannot use.
const SETTING_OK = {
  sound: (v) => typeof v === 'boolean', vol: (v) => [0.25, 0.5, 0.8].includes(v), motion: (v) => ['auto', 'on', 'off'].includes(v),
  text: (v) => [100, 115, 130].includes(v), theme: (v) => ['auto', 'light', 'dark'].includes(v), difficulty: (v) => [0, 1, 2].includes(v),
  qLen: (v) => [120, 240, 480].includes(v), shotClock: (v) => [0, 35].includes(v), assist: (v) => typeof v === 'boolean',
  touch: (v) => ['auto', 'on', 'off'].includes(v), hand: (v) => v === 'right' || v === 'left', graphics: (v) => ['auto', '3d', '2d'].includes(v), replays: (v) => typeof v === 'boolean', haptics: (v) => typeof v === 'boolean', lessFlash: (v) => typeof v === 'boolean', ambience: (v) => typeof v === 'boolean', music: (v) => typeof v === 'boolean',
  ball: (v) => BALLS.some((b) => b.id === v), floor: (v) => FLOORS.some((f) => f.id === v), tipsSeen: (v) => typeof v === 'boolean',
};
function cleanSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}, out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) if (SETTING_OK[k](s[k])) out[k] = s[k];
  return out;
}
const cleanTrophies = (list) => (Array.isArray(list) ? list : []).filter((x) => x && typeof x === 'object' && typeof x.school === 'string' && team(x.school));
function goodSeason(S) {
  const known = (k) => typeof k === 'string' && !!team(k), obj = (x) => !!x && typeof x === 'object' && !Array.isArray(x), num = Number.isFinite;
  if (!obj(S) || !known(S.school) || !['boys', 'girls'].includes(S.program) || typeof S.cls !== 'string' || !['short', 'full'].includes(S.length)) return false;
  if (!['regular', 'bracket', 'done'].includes(S.phase) || ![S.seed, S.idx, S.w, S.l].every(num)) return false;
  if (!Array.isArray(S.games) || !S.games.length || S.idx < 0 || S.idx > S.games.length) return false;
  if (!S.games.every((g) => obj(g) && known(g.opp) && typeof g.month === 'string' && (g.result == null || (obj(g.result) && num(g.result.us) && num(g.result.them))))) return false;
  if (!Array.isArray(S.fictPool) || !S.fictPool.every(known)) return false;
  const B = S.bracket;
  if (B == null) return S.phase !== 'bracket';
  if (!obj(B) || !Number.isInteger(B.round) || B.round < 0 || B.round > 2 || !Array.isArray(B.seeds) || !B.seeds.every(known)) return false;
  if (!Array.isArray(B.rounds) || B.rounds.length <= B.round) return false;
  return B.rounds.every((r) => Array.isArray(r) && r.every((x) => obj(x) && known(x.a) && known(x.b) && (x.winner == null || known(x.winner))));
}
function restore() {
  try {
    const read = readSaveSnapshot();
    if (read.kind !== 'current') return;
    const s = read.value;
    const season = goodSeason(s.season) ? s.season : null; // an unusable season stays in storage untouched
    Object.assign(state.settings, cleanSettings(s.settings));
    state.season = season;
    seasonBase = seasonText(state.season);
    state.save.trophies = cleanTrophies(s.trophies);
    state.save.unlocks = { throwback: false, ...(s.unlocks || {}) };
    state.save.best = { shootout: 0, ...(s.best || {}) };
    state.save.challenges = s.challenges || {};
    mirrorGrowth(s);
    if (!(s.settings && 'tipsSeen' in s.settings)) state.settings.tipsSeen = true; // a save from before the first-game tips: not a newcomer (mergeDefaults keeps it so when it is next written)
    if (state.season) { state.pick.school = state.season.school; state.pick.program = state.season.program; }
  } catch (e) { /* unreadable record: boot with defaults */ }
}

// ---------------------------------------------------------------- settings application
const mq = (q) => { try { return window.matchMedia(q).matches; } catch (e) { return false; } };
const reducedMotion = () => state.settings.motion === 'on' || (state.settings.motion === 'auto' && mq('(prefers-reduced-motion: reduce)'));
// Auto: a touch-first device always shows the pad; a laptop with a touch screen shows it after a real touch and drops it on the next key press
let touchSeen = false;
const touchOn = () => state.settings.touch === 'on' || (state.settings.touch === 'auto' && (mq('(pointer: coarse)') || touchSeen));
function setTouchSeen(v) { if (touchSeen === v) return; touchSeen = v; $('#pad').hidden = !(IN_PLAY.has(state.scene) && touchOn()); layout(); }
function applySettings() {
  const s = state.settings;
  document.documentElement.style.fontSize = `${s.text}%`;
  const dark = s.theme !== 'light'; // the broadcast night look is the default; Day is a choice in Settings
  document.body.classList.toggle('theme-dark', dark);
  document.body.classList.toggle('theme-light', !dark);
  document.body.classList.toggle('lefty', s.hand === 'left'); // the touch pad mirrored for a left hand (S2-16)
  document.body.classList.toggle('reduced', reducedMotion());
  document.body.classList.toggle('ink', inkOn());
  R.reduced = reducedMotion();
  G3.noFlash = !!s.lessFlash; // no comic panel and no gleam on the rim; focus lines, the ring and the camera stay
  R.tx = s.text / 100;
  R.use3d = s.graphics !== '2d' && !NO_GL;
  setOn(s.sound); setVolume(s.vol); setAmbience(s.ambience !== false); setMusic(s.music !== false);
  setLook(lookOf());
}
// The ball skin and court finish in use: what Settings holds, if it is unlocked (a hand-edited save pointing at a locked one gets the default).
function lookOf() {
  const s = state.settings, open = (kind, it) => !it.unlock || !!state.save.unlocks[unlockKey(kind, it.id)];
  const b = ballSkin(s.ball), f = floorFinish(s.floor);
  return { ball: open('ball', b) ? b : BALLS[0], floor: open('floor', f) ? f : FLOORS[0] };
}
readStyle(location.search);
const NO_GL = /[?&]gl=0\b/.test(location.search);
// Android browsers turn a swipe in from either side edge into Back (see --edge-guard in main.css and the Back guard below).
const IS_ANDROID = /Android/i.test(navigator.userAgent || '');

// The 3D view loads after the first paint: menus work at once on the classic court, then the gym fades in.
function start3d() {
  if (!R.use3d || G3.state !== 'off') return;
  const probe = glProbe();
  state.gl = { renderer: probe.renderer, software: probe.software };
  if (probe.software && state.settings.graphics !== '3d') return; // Auto: keep the classic court on software GL
  const st = $('#stage').getBoundingClientRect();
  state.busy3d = true; document.body.classList.add('wait3d');
  G3.onLost = () => { document.body.classList.remove('gl'); R.snap = true; R.key = ''; layout(); drawFrame(0); };
  // a restored context starts the 3D view over on a fresh canvas, after a short delay
  G3.onRestored = () => setTimeout(() => {
    if (G3.state !== 'lost') return;
    try { G3.renderer.dispose(); } catch (e) { /* already gone */ }
    if (G3.canvas) G3.canvas.remove();
    G3.state = 'off';
    start3d();
  }, 300);
  load3d($('#stage'), pickTier(st.width, st.height)).then(() => {
    state.busy3d = false; document.body.classList.remove('wait3d');
    if (G3.state === 'ready') {
      document.body.classList.toggle('gl', is3d()); layout(); if (R.v) resize3d(R.v.W, R.v.H, window.devicePixelRatio || 1); R.snap = true;
      startHQ(G3.renderer, { tier: G3.tier, software: probe.software && state.settings.graphics !== '3d' }); // high-quality art streams in behind the lite gym
    }
    wantLoop(); drawFrame(0);
  }).catch(() => { state.busy3d = false; R.use3d = false; document.body.classList.remove('gl', 'wait3d'); wantLoop(); drawFrame(0); }); // any 3D start-up fault leaves the classic court
}



// ---------------------------------------------------------------- first-run tips (S2-01)
// Three one-line prompts in a new player's first game, each at the moment it matters and each gone when the player does the thing
// it says (or after a few seconds). Nothing here takes input: only the Skip button and a tap on the line itself are clickable.
// tipsSeen (saved with the settings) is set when all three are done, on Skip, or when the first game ends. A save from before
// the tips existed is never a newcomer's (restore() sets it). Settings > First-game tips shows them again.
const COACH = {
  tipoff: { key: 'Press Space when the ball reaches its peak.', touch: 'Tap SHOOT when the ball reaches its peak.', secs: 6 },
  shoot: { key: 'Score more than them. Hold Space, release in the green.', touch: 'Score more than them. Hold SHOOT, release in the green.', secs: 9 },
  defend: { key: 'On defense: X steals, C switches player.', touch: 'On defense: STEAL grabs it, SWITCH changes player.', secs: 8 },
  practice: { key: 'Hold Space, release in the green.', touch: 'Hold SHOOT, release in the green.', secs: 9 }, // Hot Streak practice
};
const newCoach = () => ({ done: {}, cur: null, t: 0, practice: false });
function coachFinish(id) { const c = state.coach; if (!c || c.done[id]) return; c.done[id] = true; if (c.cur === id) setCoach(null); if (!c.practice && ['tipoff', 'shoot', 'defend'].every((k) => c.done[k])) coachSeen(); }
function coachSeen() {
  setCoach(null);
  if (state.settings.tipsSeen) return;
  state.settings.tipsSeen = true; persist({ settings: { tipsSeen: true } });
}
function setCoach(id) {
  const c = state.coach, el = $('#coach');
  if (!c || !el) return;
  if (c.cur === id) return;
  c.cur = id; c.t = 0;
  if (!id) { el.hidden = true; return; }
  const text = touchOn() ? COACH[id].touch : COACH[id].key;
  $('#coach-t').textContent = text; el.hidden = false; el.dataset.tip = id;
  announce(text);
}
function coachTick(m) {
  const c = state.coach;
  if (!c || (state.settings.tipsSeen && !c.practice) || !m || m.user.team < 0) return;
  const ut = m.user.team, held = m.ball.holder >= 0 ? m.p[m.ball.holder] : null;
  if (m.phase !== 'tipoff') coachFinish('tipoff');
  let want = null;
  if (m.phase === 'tipoff') want = 'tipoff';
  else if (m.phase === 'live' && held && held.t === ut && m.user.ctrl === held.idx && !m.user.auto) want = 'shoot';
  else if (m.phase === 'live' && held && held.t !== ut) want = 'defend';
  if (want && c.done[want]) want = null;
  if (c.cur !== want) setCoach(want); // the moment came, or it passed (the possession changed)
  if (c.cur) { c.t += DT; if (c.t >= COACH[c.cur].secs) coachFinish(c.cur); }
}
function coachInput() {
  const c = state.coach; if (!c || !c.cur) return;
  if (c.cur === 'tipoff' && I.shootP) coachFinish('tipoff');
  if (c.cur === 'shoot' && I.shootR) coachFinish('shoot');
  if (c.cur === 'defend' && (I.passP || I.switchP)) coachFinish('defend');
}
// Hot Streak practice: the shot tip until the first shot.
function coachShootout(so) {
  const c = state.coach; if (!c || !so.practice) return;
  if (!c.done.practice) { if (c.cur !== 'practice') setCoach('practice'); c.t += DT; if (so.sh.act === 'shoot' || c.t >= COACH.practice.secs) coachFinish('practice'); }
}

// ---------------------------------------------------------------- the PA line (S4-03)
// A short caption under the scoreboard that says what a stadium announcer would: who is starting, who has taken the lead, a run, the half.
// It is text only (the sound is the crowd's), never takes input, and is read out through the live region with the score.
const PA_SECS = 4, PA_INTRO_SECS = 6, PA_RUNS = [8, 12]; // seconds a line stays, seconds the starting fives stay, and the scoring runs worth a mention (called at 8 to 11 points, again at 12 or more)
const newPA = (m) => ({ fives: '', left: 0, text: '', kicker: '', intro: false, rival: '', rivalSaid: false, lead: Math.sign(m.teams[0].score - m.teams[1].score), run: { t: -1, pts: 0, said: 0 } });
function paSay(text, kicker, secs = PA_SECS) {
  const pa = state.pa, el = $('#pa'); if (!pa || !el) return;
  pa.text = text; pa.kicker = kicker || ''; pa.left = secs;
  $('#pa-k').textContent = pa.kicker; $('#pa-t').textContent = text; el.hidden = false;
}
function paHide() { const el = $('#pa'); if (el) el.hidden = true; if (state.pa) state.pa.left = 0; }
const scoreLine = (m) => { const a = m.teams[0], b = m.teams[1]; return a.score === b.score ? `tied at ${a.score}` : a.score > b.score ? `${a.short} ${a.score}, ${b.short} ${b.score}` : `${b.short} ${b.score}, ${a.short} ${a.score}`; };
const fiveOf = (T) => T.roster.slice(0, 5).map((r) => r.last).join(', ');
function paTick(m) {
  const pa = state.pa; if (!pa || m.user.team < 0) return;
  if (!pa.intro && m.phase === 'tipoff') {
    pa.intro = true;
    const gym = m.venueInfo && m.venueInfo.kind === 'arena' ? FINALS.name : m.teams[0].gym;
    const away = `${m.teams[1].short}: ${fiveOf(m.teams[1])}`, home = `${m.teams[0].short}: ${fiveOf(m.teams[0])}`;
    pa.rival = (m.venueInfo && m.venueInfo.rival) || '';
    paSay([away, home].join('\n'), gym ? `Welcome to ${gym}` : 'Starting fives', PA_INTRO_SECS);
    pa.fives = `${gym ? `Welcome to ${gym}. ` : ''}Starting fives. ${away}. ${home}.`;
  }
  if (pa.fives && !(state.coach && state.coach.cur)) { announce(pa.fives); pa.fives = ''; } // a first-run tip owns the live region while it shows: the fives are read once it clears (C4-09)
  if (pa.left > 0) {
    pa.left -= DT;
    if (inkOn() && m.phase === 'live' && pa.text.includes('\n')) pa.left = Math.min(pa.left, 0.9); // the fives are for the tip: once the ball is in play the court is worth more
    if (pa.left <= 0) { paHide(); if (pa.rival && !pa.rivalSaid) { pa.rivalSaid = true; paSay(`${pa.rival}.`, 'Rivalry game'); if (!(state.coach && state.coach.cur)) announce(`Rivalry game. ${pa.rival}.`); } return; } // a rivalry is named once, after the starting fives
    const cc = $('#coach'); $('#pa').style.marginTop = cc && !cc.hidden ? `${cc.offsetHeight + 8}px` : ''; // a first-run tip sits above it
  }
}
// A basket: the line to say (a run, or a change of lead), or ''.
function paScore(m, e) {
  const pa = state.pa; if (!pa || m.user.team < 0) return '';
  const a = m.teams[0], b = m.teams[1], sign = Math.sign(a.score - b.score), prev = pa.lead, T = m.teams[e.t];
  pa.lead = sign;
  const r = pa.run; if (r.t === e.t) r.pts += e.pts; else { r.t = e.t; r.pts = e.pts; r.said = 0; }
  const step = PA_RUNS.filter((n) => r.pts >= n && n > r.said).pop();
  let line = '';
  if (step) { r.said = step; line = `${T.short} on ${r.pts === 8 || r.pts === 11 ? 'an' : 'a'} ${r.pts}-0 run.`; }
  else if (a.score + b.score === e.pts) line = `${T.short} scores first.`;
  else if (sign !== prev) line = sign === 0 ? `Tie game, ${a.score}-${b.score}.` : `${sign > 0 ? a.short : b.short} takes the lead, ${Math.max(a.score, b.score)}-${Math.min(a.score, b.score)}.`;
  if (line) paSay(line, 'PA');
  return line;
}

// ---------------------------------------------------------------- career, achievements, daily game (S3-01)
// What the user's team did in this game, tracked from the sim's events (the box score gives the totals).
const today = () => state.dateOverride || localDate();
function newTrack(m) {
  const ut = m.user.team;
  return { perfectRun: 0, perfectBest: 0, maxDef: ut >= 0 ? Math.max(0, m.teams[1 - ut].score - m.teams[ut].score) : 0, qPts: {}, skipQ: m.startScore && m.clock.t < m.rules.qLen - 0.5 ? m.clock.q : 0, bad: false };
}
function trackEvent(m, e) {
  const tr = state.track; if (!tr || m.user.team < 0) return;
  if (e.k === 'score') { const q = m.clock.q; (tr.qPts[q] || (tr.qPts[q] = [0, 0]))[e.t] += e.pts; }
  else if (e.k === 'shot' && isUserBall(m, e.i) && !m.user.auto) { tr.perfectRun = m.user.meterLabel === 'PERFECT' ? tr.perfectRun + 1 : 0; tr.perfectBest = Math.max(tr.perfectBest, tr.perfectRun); }
}
function trackScore(m) {
  const tr = state.track, ut = m.user.team; if (!tr || ut < 0) return;
  tr.maxDef = Math.max(tr.maxDef, m.teams[1 - ut].score - m.teams[ut].score);
}
function gameRecord(m, mode) {
  const ut = m.user.team, T = m.teams[ut], O = m.teams[1 - ut], tr = state.track || newTrack(m);
  const sum = (k) => T.roster.reduce((a, r) => a + r.st[k], 0);
  let shutQ = false;
  if (!tr.bad) for (let q = Math.max(1, tr.skipQ + 1); q <= Math.min(4, m.clock.q); q++) if (((tr.qPts[q] || [0, 0])[1 - ut]) === 0) shutQ = true; // a regulation quarter the other team never scored in
  return { mode, school: T.key, opp: O.key, diff: m.difficulty, win: m.winner === ut, pts: T.score, oppPts: O.score, scored: sum('pts'), threes: sum('tpm'), steals: sum('stl'), blocks: sum('blk'), reb: sum('reb'), ast: sum('ast'),
    perfect: tr.bad ? 0 : tr.perfectBest, maxDef: tr.maxDef, shutQ, champion: false };
}
// Achievements and cosmetic unlocks the save now earns, saved and shown as toasts. Returns { ach, cos, bests }.
function award(extra) {
  const sv = state.save, d = today();
  const ctx = { rec: extra.rec || null, shootout: extra.shootout ?? null, career: cleanCareer(sv.career), daily: cleanDaily(sv.daily), trophies: sv.trophies.filter((t) => !t.seasonSeed).map((t) => t.school), challenges: sv.challenges, schools: COUNTY.map((t) => t.key) };
  const ach = earnedAchievements(ctx, sv.achievements), cos = earnedCosmetics(ctx, ctx.schools).filter((k) => !sv.unlocks[k]);
  if (ach.length || cos.length) {
    for (const id of ach) sv.achievements[id] = d;
    for (const k of cos) sv.unlocks[k] = true;
    persist({ achievements: ach.map((id) => ({ id, d })), unlocks: cos });
    for (const id of ach) { const a = ACHIEVEMENTS.find((x) => x.id === id); toast('Achievement', a.name, a.how); }
    for (const k of cos) toast('Unlocked', UI.cosmeticName(k), '');
  }
  return { ach, cos, bests: [] };
}
function recordGrowth(m, champion) {
  const ut = m.user.team; if (ut < 0) return null;
  const rec = gameRecord(m, state.mode === 'daily' ? 'daily' : state.mode === 'season' ? 'season' : state.mode === 'challenge' ? 'challenge' : 'exhibition');
  rec.champion = !!champion;
  const before = cleanCareer(state.save.career), intent = { games: [rec] };
  state.save.career = cleanCareer(state.save.career); applyGame(state.save.career, rec);
  if (rec.mode === 'daily' && state.daily) {
    const d = { d: state.daily.date, margin: rec.pts - rec.oppPts, win: rec.win };
    state.save.daily = cleanDaily(state.save.daily); applyDaily(state.save.daily, d); intent.daily = [d];
  }
  persist(intent);
  const aw = award({ rec });
  aw.bests = newBests(before, rec);
  return aw;
}
// A short banner at the foot of the screen, one at a time; it never takes focus or input. The live region says it too.
const toasts = []; let toastOn = false;
function toast(kind, title, text, quiet = false) { // quiet: the caller has already played the sound for this moment
  toasts.push({ kind, title, text, quiet }); announce(`${kind}: ${title}. ${text || ''}`.trim());
  if (!toastOn) nextToast();
}
// over a phone's touch controls a toast would hide the buttons: it sits just above them instead
function placeToast() {
  const el = $('#toast'), pad = $('#pad'), docked = pad && pad.offsetHeight && getComputedStyle(pad).position !== 'absolute';
  if (!el) return;
  // on a menu it goes to the top: the buttons are at the foot of the sheet
  const menu = inkOn() && state.scene !== 'game' && state.scene !== 'shootout';
  el.style.top = menu ? 'calc(12px + env(safe-area-inset-top))' : ''; el.style.bottom = menu ? 'auto' : docked ? `${pad.offsetHeight + 14}px` : '';
}
function nextToast() {
  const el = $('#toast'), t = toasts.shift();
  if (!el || !t) { toastOn = false; if (el) el.hidden = true; return; }
  toastOn = true;
  el.innerHTML = `<small>${UI.esc(t.kind)}</small><b>${UI.esc(t.title)}</b>${t.text ? `<span>${UI.esc(t.text)}</span>` : ''}`;
  el.hidden = false; el.classList.remove('in'); void el.offsetWidth; el.classList.add('in');
  placeToast();
  if (!t.quiet) play('achieve');
  setTimeout(() => { el.hidden = true; setTimeout(nextToast, 250); }, 3800);
}
function dailyView() {
  const date = today(), rec = cleanDaily(state.save.daily), cells = [];
  for (let i = 13; i >= 0; i--) { const d = addDays(date, -i); cells.push({ d, e: rec.days[d] || null }); }
  return { date, deal: dailyDeal(date), rec, today: rec.days[date] || null, cells };
}
function playDaily() {
  const date = today(), D = dailyDeal(date);
  state.daily = { date };
  const opts = { mode: 'exhibition', home: D.home, away: D.away, program: D.program, user: 'home', qLen: D.qLen, shotClock: 35, difficulty: D.diff, venue: 'home', seed: D.seed,
    start: D.deficit ? { q: 1, t: D.qLen, score: [0, D.deficit], poss: 'user' } : undefined };
  state.lastOpts = opts; state.mode = 'daily';
  state.match = startMatch(opts);
  enterGame();
}
function lockedLook(kind, list, id) {
  const it = list.find((x) => x.id === id);
  if (it && it.unlock && !state.save.unlocks[unlockKey(kind, id)]) { announce(`${it.name} is locked. ${it.unlock}`); return true; }
  return false;
}

// ---------------------------------------------------------------- match setup
function makeSide(key, program, cls, side, throwback, seed) {
  const t = teamFor(key, program, cls, seed);
  return { ...t, kit: kitFor(t, side, throwback) };
}
function startMatch(o) {
  const program = o.program || 'boys';
  const seed = o.seed ?? (state.seed || (Date.now() & 0xffff));
  const rosterSeed = o.rosterSeed ?? 1;
  const home = makeSide(o.home, program, o.cls, 'home', !!o.throwHome, rosterSeed);
  const away = makeSide(o.away, program, o.cls, 'away', !!o.throwAway, rosterSeed);
  if (home.kit.light === away.kit.light) { // throwback clash: the other team flips
    if (o.throwHome) away.kit = { ...kitFor(away, 'home'), light: true };
    else home.kit = { ...kitFor(home, 'away'), light: false };
  }
  const user = o.user === 'away' ? 1 : o.user === 'none' ? -1 : 0;
  const venue = o.venue || 'home';
  // The finals crowd backs the player's real school. In the home gym (S4-14, exhibition and season games, not the daily or a challenge) the home crowd backs the player's real school playing at home, and it starts fuller in a bigger gym or against a rival.
  const arena = venue === 'arena' && user >= 0 && !(user === 0 ? home.fictional : away.fictional);
  const gym = venue === 'home' && user === 0 && !home.fictional && (state.mode === 'exhibition' || state.mode === 'season');
  const crowd = arena ? user : gym ? 0 : -1;
  const crowdStart = gym ? gymCrowd(team(o.home), o.away) : undefined;
  const m = createMatch({
    mode: o.mode, home, away, program, seed, user, venue, crowd, crowdStart,
    rules: { qLen: o.qLen ?? state.settings.qLen, shotClock: o.shotClock ?? state.settings.shotClock },
    difficulty: o.difficulty ?? state.settings.difficulty, assist: state.settings.assist, autoBreak: !!o.autoBreak,
  });
  m.teams[0].gym = home.gym; m.teams[1].gym = away.gym; // the confirmed home-gym names (S4-01); the sim does not carry them
  if (o.start) startAt(m, { ...o.start, poss: o.start.poss === 'user' ? Math.max(0, user) : o.start.poss === 'opp' ? 1 - Math.max(0, user) : o.start.poss });
  const rv = state.mode === 'exhibition' || state.mode === 'season' ? rivalry(o.home, o.away) : null; // a rivalry the data names (S4-05): the PA says so and the home crowd cheers louder
  m.venueInfo = { kind: venue, homeKey: o.home, awayKey: o.away, rival: rv ? rv.label : '', pennants: venue === 'home' ? gymBanners(o.home, program) : [] };
  m.maxAllowed = o.maxAllowed ?? null;
  R.snap = true;
  return m;
}
const gymBanners = (key, program) => banners(key, program, state.save.trophies); // the real titles, then the seasons the player won with this school
function venueOf(m) {
  return { kind: m.venueInfo.kind, home: m.teams[0], away: m.teams[1], pennants: m.venueInfo.pennants };
}

function newExhibition(o = {}) {
  const p = state.pick;
  const opts = {
    mode: 'exhibition', home: o.home || p.home, away: o.away || p.away, program: o.program || p.program, user: o.user || p.side,
    qLen: o.qLen, shotClock: o.shotClock, difficulty: o.difficulty, venue: o.venue || 'home', seed: o.seed,
    throwHome: !!((o.throwback ?? p.throwback) && hasAlt(state.save.unlocks, o.home || p.home)),
    throwAway: !!((o.throwback ?? p.throwback) && hasAlt(state.save.unlocks, o.away || p.away)),
  };
  state.lastOpts = opts;
  state.mode = 'exhibition';
  state.match = startMatch(opts);
  enterGame();
}

function enterGame() {
  hitTicks = 0; lastAct = '';
  state.paused = false; state.finalShown = false; state.showBox = false;
  state.mineShotAt = null; state.lastReplayAt = null; state.replayPending = null; REC.buf.length = 0; // match time restarts at 0: the last game's replay cooldown, queued replay and frames do not carry over
  state.factSeed = (state.match.seed || 1) + 3;
  state.track = newTrack(state.match); state.awards = null;
  state.coach = state.settings.tipsSeen ? null : newCoach();
  state.pa = newPA(state.match); paHide();
  go('game', false);
}

// ---------------------------------------------------------------- season flow
function startSeason(o = {}) {
  const read = readSaveSnapshot(), inSetup = state.scene === 'seasonSetup';
  const stored = currentSnapshot(read) ? read.value?.season || null : null;
  const actualBase = currentSnapshot(read) ? seasonText(stored) : null;
  if (inSetup && currentSnapshot(read) && ((setupSeasonBase !== null && setupSeasonBase !== actualBase) || (setupSeasonBase === null && stored !== null))) {
    setupSeason = stored; setupSeasonBase = actualBase;
    saveNotice = 'The season changed in another tab while setup was open. Review the current-season warning, then Start season again only if you want to replace it.';
    render(); return false;
  }
  const p = state.pick, before = state.season;
  state.season = createSeason({ school: o.school || p.school, program: o.program || p.program, length: o.length || p.length, seed: o.seed ?? (state.seed || (Date.now() & 0xfff)) });
  const result = persist({ season: { base: actualBase, value: state.season } });
  if (result.seasonConflict) {
    state.season = before;
    prepareSeasonSetup(); go('seasonSetup', false); return false;
  }
  go('hub', false); return true;
}
function playSeasonGame(o = {}) {
  const S = state.season, g = nextGame(S);
  if (!g) return;
  const homeKey = g.home ? S.school : g.opp, awayKey = g.home ? g.opp : S.school;
  const tb = state.pick.throwback && hasAlt(state.save.unlocks, S.school);
  state.mode = 'season';
  state.match = startMatch({ mode: 'season', home: homeKey, away: awayKey, program: S.program, cls: S.cls, user: g.home ? 'home' : 'away', venue: g.arena ? 'arena' : 'home', rosterSeed: S.seed, seed: o.seed ?? hash(`${S.school}${S.w}${S.l}${S.seed}`), throwHome: tb && g.home, throwAway: tb && !g.home });
  enterGame();
}
function finishSeasonGame() {
  const m = state.match, S = state.season, ut = m.user.team;
  const wasFinal = S.phase === 'bracket' && S.bracket.round === 2;
  advanceSeason(() => recordResult(state.season, m.teams[ut].score, m.teams[1 - ut].score, state.settings.qLen), wasFinal ? 'played' : null, { diff: m.difficulty, assist: m.assist });
  return wasFinal && !!state.season.champion;
}

// Quitting a season game in progress is a loss on the record (K-01): the score as it stands when the player is behind, and when tied or ahead the opponent is given one more point than the player, the smallest forfeit that stays a loss. Nothing else is written: no career game, no award.
function quitSeasonGame() {
  const m = state.match, ut = m.user.team, us = m.teams[ut].score, them = m.teams[1 - ut].score;
  advanceSeason(() => recordResult(state.season, us, Math.max(them, us + 1), state.settings.qLen), null);
}

// ---------------------------------------------------------------- challenges
function startChallenge(id, program, stepIdx = 0) {
  const c = challenge(id);
  const step = c.steps[stepIdx];
  const prog = step.program || program || c.program || 'boys';
  state.chal = { id, program: prog, step: stepIdx };
  state.mode = 'challenge';
  state.match = startMatch({
    mode: 'challenge', home: c.school, away: step.opp, program: prog, cls: team(c.school).cls, user: 'home', venue: c.venue, qLen: c.qLen, shotClock: c.shotClock ?? 35,
    start: step.start, throwHome: !!step.throwback, maxAllowed: step.maxAllowed, seed: state.seed || hash(id + stepIdx),
  });
  enterGame();
}
function challengeResult() {
  const m = state.match, c = challenge(state.chal.id), step = c.steps[state.chal.step];
  const ut = m.user.team;
  let ok = m.winner === ut;
  const margin = m.teams[ut].score - m.teams[1 - ut].score;
  if (state.chal.step === 0 || !state.chalAcc) state.chalAcc = { margin: Infinity, skill: true }; // the stars of a two-part challenge count every final
  const acc = state.chalAcc;
  let note = '';
  if (ok && step.maxAllowed != null) {
    const allowed = m.teams[1 - ut].score - (m.startScore ? m.startScore[1 - ut] : 0);
    ok = allowed <= step.maxAllowed;
    note = `You allowed ${allowed} point${allowed === 1 ? '' : 's'} (goal: ${step.maxAllowed} or fewer).`;
  }
  const more = ok && state.chal.step + 1 < c.steps.length;
  if (ok) { acc.margin = Math.min(acc.margin, margin); acc.skill = acc.skill && m.difficulty >= 1 && !m.assist; }
  let stars = null;
  if (ok && !more) {
    const had = goalsMet(state.save, c.id), g = starMask({ ok, margin: acc.margin, skill: acc.skill });
    stars = { g, had, now: had | g };
    state.save.stars = applyStar(state.save.stars, { id: c.id, g, m: acc.margin });
    state.save.challenges[c.id] = true;
    if (c.unlock && !state.save.unlocks[c.unlock]) { state.save.unlocks[c.unlock] = true; toast('Unlocked', '1912 throwback kit', '', true); } // the challenge's own sting is its sound
    persist({ challenges: [c.id], stars: [{ id: c.id, g, m: acc.margin }], unlocks: c.unlock ? [c.unlock] : [] });
  }
  return { ok, more, note, c, stars };
}

// ---------------------------------------------------------------- shootout
function startShootout(o = {}) {
  state.coach = o.practice ? { ...newCoach(), practice: true } : null; state.awards = null;
  const p = state.pick;
  const key = o.school || p.school, program = o.program || p.program;
  const t = teamFor(key, program, null, 1);
  state.mode = 'shootout';
  state.so = createShootout({ team: t, roster: t.roster, kit: kitFor(t, 'home'), seed: o.seed ?? (state.seed || (Date.now() & 0xffff)), difficulty: state.settings.difficulty, assist: state.settings.assist, length: o.practice ? 30 : 60 });
  state.so.practice = !!o.practice;
  state.paused = false;
  go('shootout', false);
}

// ---------------------------------------------------------------- scenes
// A soft whoosh when one menu screen gives way to another (S5-19). Play, the pause cards, the quarter break and the final screens have sounds of their own.
const SILENT_SCENES = new Set(['game', 'shootout', 'pause', 'soPause', 'break', 'final', 'champion', 'shootoutEnd']);
function whoosh(from, to) { if (from !== to && !SILENT_SCENES.has(to) && !SILENT_SCENES.has(from)) play('whoosh'); }
function go(name, push = true) {
  if (push && state.scene !== name) state.stack.push(state.scene);
  whoosh(state.scene, name);
  state.scene = name;
  render();
}
function back() {
  const prev = state.stack.pop() || 'title';
  whoosh(state.scene, prev);
  state.scene = prev;
  render();
}

function screenHTML() {
  const st = { ...state, settings: state.settings, save: state.save, mode: state.mode, dailyStreak: liveStreak(state.save.daily, today()) };
  const m = state.match;
  switch (state.scene) {
    case 'title': return UI.titleScreen({ ...st, saving: saveNotice ? '' : saveStatus() }); // a notice already up says the same thing
    case 'select': return UI.selectScreen(st);
    case 'seasonSetup': return UI.seasonSetupScreen({ ...st, season: setupSeason });
    case 'hub': return state.season ? UI.hubScreen(st, UI.pickFact(state.season.w * 3 + state.season.l * 7 + state.season.seed, [state.season.school, (nextGame(state.season) || {}).opp])) : UI.titleScreen(st);
    case 'roster': { const rv = state.rosterView; return UI.rosterScreen(st, rv.key, rv.program, makeRoster(rv.key, rv.program, rv.cls, rv.seed)); }
    case 'bracket': return state.season && state.season.bracket ? UI.bracketScreen(st) : '';
    case 'pause': return m ? UI.pauseScreen(st, m, state.showBox) : '';
    case 'soPause': return state.so ? UI.soPauseScreen(st, state.so) : '';
    case 'break': return m ? UI.breakScreen(m, UI.pickFact(state.factSeed + m.clock.q, [m.teams[0].key, m.teams[1].key])) : '';
    case 'final': return m ? finalHTML(st) : '';
    case 'champion': return UI.championScreen(st);
    case 'shootoutSetup': return UI.shootoutSetupScreen(st);
    case 'shootoutEnd': return UI.shootoutEndScreen(st, state.so, state.so && state.so.newBest, UI.awardsCard(state.awards));
    case 'challenges': return UI.challengesScreen(st);
    case 'daily': return UI.dailyScreen(st, dailyView());
    case 'trophies': return UI.trophiesScreen(st);
    case 'help': return UI.helpScreen(st, state.helpTab);
    case 'settings': return UI.settingsScreen(st, saveStatus());
    default: return '';
  }
}
// What the Settings screen says about saving: ok, unavailable (storage blocked or failing), unreadable (corrupt record) or newer (a later version's record).
function saveStatus() {
  const read = readSaveSnapshot();
  if (read.kind === 'invalid') return read.newer ? 'newer' : 'unreadable';
  return read.kind === 'unavailable' || !store.ok ? 'unavailable' : 'ok';
}
// What the game that just ended did to the season (S3-12): the seed when the regular season closes, the next round, or the end.
function seasonAfter(S) {
  if (S.phase === 'done') return S.champion ? 'You are state champions.' : `Eliminated in the ${(S.eliminated || 'bracket').toLowerCase()}.`;
  if (S.phase === 'bracket') {
    const first = S.bracket.round === 0 && !S.bracket.rounds[0].some((g) => g.winner);
    return first ? UI.seedLine(S) : `Through to the ${ROUNDS[S.bracket.round].toLowerCase()}.`;
  }
  const left = S.games.length - S.idx;
  return `${left} regular-season game${left === 1 ? '' : 's'} left before the state bracket.`;
}
function finalHTML(st) {
  const m = state.match;
  const tops = [0, 1].map((t) => { const r = topPerformer(m, t); return { team: m.teams[t].short, num: r.num, name: fullName(r), pts: r.st.pts, reb: r.st.reb, ast: r.st.ast }; });
  let extra = '';
  if (state.mode === 'challenge' && state.chalResult) {
    const cr = state.chalResult;
    extra = `<section class="card ${cr.ok ? 'ok' : 'bad'}"><h3>${cr.ok ? (cr.more ? 'Step complete' : 'Challenge complete!') : 'Challenge not completed'}</h3><p>${UI.esc(cr.note || (cr.ok ? (cr.more ? 'One down. The next final is up.' : cr.c.unlock ? 'You unlocked the 1912-style throwback kit.' : 'Saved to your Trophy Room.') : 'Give it another try.'))}</p>${UI.starsLine(cr.stars)}</section>`;
  }
  if (state.mode === 'season' && state.season) {
    const S = state.season;
    extra = `<section class="card"><h3>Season</h3><p>Record now <b>${S.w}-${S.l}</b>. ${UI.esc(seasonAfter(S))}</p></section>`;
  }
  if (state.mode === 'daily' && state.daily) {
    const e = state.save.daily.days[state.daily.date], s = liveStreak(state.save.daily, state.daily.date);
    extra = `<section class="card"><h3>Daily game</h3><p>${UI.dayLabel(state.daily.date)}: ${e && e.w ? 'won' : 'lost'}, margin ${e && e.m > 0 ? '+' : ''}${e ? e.m : 0}. Streak: <b>${s}</b> day${s === 1 ? '' : 's'}.</p></section>`;
  }
  return UI.finalScreen(st, m, tops, (state.rookieNudge ? UI.rookieNudgeCard() : '') + extra + UI.awardsCard(state.awards));
}

// the pinned footer says when more of the panel sits below it (phones, long setup screens)
function moreCue(scr) {
  const set = () => scr.classList.toggle('more', scr.scrollHeight - scr.clientHeight - scr.scrollTop > 24);
  if (!scr.dataset.cue) { scr.dataset.cue = 1; scr.addEventListener('scroll', set, { passive: true }); window.addEventListener('resize', set); }
  set();
}
function render() {
  const sc = state.scene;
  document.body.dataset.scene = sc;
  if (sc !== 'pause' && sc !== 'soPause') state.quitArmed = false;
  const scr = $('#screen');
  const html = screenHTML();
  const overlay = !IN_PLAY.has(sc);
  scr.hidden = !overlay;
  if (overlay) {
    const notice = saveNotice ? '<p class="warn" role="status">' + UI.esc(saveNotice) + '</p>' : '';
    scr.innerHTML = notice ? html.replace(/(<div class="panel[^"]*">)/, '$1' + notice) : html;
    scr.classList.remove('enter'); void scr.offsetWidth; scr.classList.add('enter');
    moreCue(scr);
    state.busy = reducedMotion() ? 0 : performance.now() + 220;
    const f = scr.querySelector('.btn.primary:not([disabled])') || scr.querySelector('button');
    if (f) f.focus({ preventScroll: true });
    scr.scrollTop = 0;
  }
  if (!IN_PLAY.has(sc) || state.paused) paHide();
  if (state.holding && sc !== 'game') holdCard(false);
  if (!IN_PLAY.has(sc) || state.paused) { const cc = $('#coach'); if (cc) cc.hidden = true; if (state.coach) { state.coach.cur = null; state.coach.t = 0; } }
  const showSB = OVER_GAME.has(sc) && (state.match || state.so);
  syncAudio();
  $('#sb').hidden = !showSB;
  $('#b-pause').hidden = !IN_PLAY.has(sc);
  const mute = $('#b-mute'); mute.hidden = !IN_PLAY.has(sc); mute.setAttribute('aria-pressed', String(!!state.settings.sound));
  $('#pad').hidden = !(IN_PLAY.has(sc) && touchOn());
  $('#pad').classList.toggle('so', sc === 'shootout');
  setEnabled(IN_PLAY.has(sc));
  if (sc === 'title') { ensureDemo(); titleActiveAt = performance.now(); titleIdle = false; }
  document.body.classList.toggle('gl', is3d());
  layout();
  if (sc === 'champion' && !state.confettiShown) { state.confettiShown = true; play('trophy'); duck(6, 1200); confetti(['#D4A017', '#F4F1EA', team(state.season.school).colors.primary, team(state.season.school).colors.secondary]); }
  if (sc !== 'champion') state.confettiShown = false;
  updateScoreboard(true);
  if (BG.armed && !backGuardLive()) disarmBackGuard(); // back on a menu, or the game is over: Back leaves at once again
  wantLoop();
}

// ---------------------------------------------------------------- loop
let raf = 0, last = 0, acc = 0;
// The title's gym fly-through (S6-12) costs a phone battery while it sits there: it draws at most 30 frames a second and rests after a minute
// with no key, touch or pointer movement. Any input wakes it. The settings and help screens are other scenes, so they stop it already.
const TITLE_FRAME_MS = 33;
const TITLE_CAM_PORTRAIT = { rad: 46, y: 21, aim: 14, fov: 58 }; // the phone title's attract camera: orbit radius, height, aim height and field of view (was 40, 21, 5 and 42, as on desktop)
let titleIdleMs = 60000, titleActiveAt = 0, titleIdle = false, titleFrames = 0;
function wakeTitle() {
  titleActiveAt = performance.now();
  if (titleIdle) { titleIdle = false; if (state.scene === 'title') wantLoop(); }
}
// The detailed players, gyms and motion stream in behind the plain ones. The ink look waits for them (a few seconds at
// most) instead of showing the stand-ins: no posed player in the menus, and the tip-off holds until the teams are ready.
const HOLD_MAX = 7;
const artPending = () => inkOn() && (state.busy3d === true || (is3d() && HQ.state === 'loading'));
function artHold(dt) {
  const m = state.match;
  if (state.scene !== 'game' || !m || m.phase !== 'tipoff' || !artPending() || (state.holdT || 0) > HOLD_MAX) {
    state.holdT = 0;
    if (state.holding && state.scene === 'game' && (state.holdOut = (state.holdOut || 0) + 1) <= 6) return true; // the finished gym draws its first frames behind the card
    if (state.holding) holdCard(false);
    return false;
  }
  state.holdT = (state.holdT || 0) + dt;
  if (!state.holding) holdCard(true);
  return true;
}
// While the gym is still being built: the match-up, drawn full frame, then one cut to the finished floor.
function holdCard(on) {
  const el = $('#hold'), m = state.match; state.holding = on; state.holdOut = 0; if (!el) return;
  if (on && m) {
    const side = (T, k) => `<div class="hold-t hold-${k}" style="--tc:${T.colors.primary};--tc2:${T.colors.secondary}"><img src="${crestSrc(T)}" width="96" height="96" alt=""><b>${UI.esc(T.short)}</b></div>`;
    const gym = m.venueInfo && m.venueInfo.kind === 'arena' ? FINALS.name : m.teams[0].gym || '';
    el.innerHTML = `${side(m.teams[0], 'h')}${side(m.teams[1], 'a')}<i>VS</i><p>${gym ? UI.esc(gym) + '. ' : ''}The teams are taking the floor.</p>`;
  }
  el.hidden = !on;
}
function loopNeeded() {
  if (IN_PLAY.has(state.scene) && !state.paused) return true;
  if (state.scene === 'title' && state.demo && !reducedMotion() && !titleIdle) return true;
  if (state.scene === 'champion' && !reducedMotion()) return true;
  return false;
}
function wantLoop() {
  if (loopNeeded()) { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  else drawFrame(0);
}
function frame(ts) {
  raf = 0;
  if (state.scene === 'title' && !frameDue(ts, last, TITLE_FRAME_MS)) { raf = requestAnimationFrame(frame); return; } // title: 30 frames a second, not 60
  try {
    const dt = Math.min(0.25, Math.max(0, (ts - last) / 1000)); last = ts;
    if (state.replay) stepReplay(dt);
    else if (!state.paused && !artHold(dt)) {
      acc += dt; let n = 0; while (acc >= DT && n < 30 && !state.replay) { stepOnce(); acc -= DT; n++; } if (n >= 30) acc = 0;
      if (state.replayPending && state.match && state.match.time - state.replayPending.at > 0.7 && state.scene === 'game') startReplay();
    }
    if (state.scene === 'title') { titleFrames++; if (ts - titleActiveAt > titleIdleMs) titleIdle = true; }
    drawFrame(dt);
  } catch (e) {
    state.paused = true; if (state.scene === 'title') state.demo = null; // stop stepping whatever failed
    fail(e);
  }
  if (loopNeeded()) raf = requestAnimationFrame(frame);
}

// A thrown error never leaves a frozen or half-switched screen: log it once and offer a way back to the menu.
let failed = false;
function fail(e) {
  if (!failed) { failed = true; try { console.error('Spa City Hoops error:', e); } catch (x) { /* no console */ } }
  const scr = $('#screen');
  if (!scr) return;
  scr.hidden = false;
  scr.innerHTML = '<div class="panel" role="alert"><h2>Something went wrong</h2><p>The game hit an unexpected problem. Your saved data is not affected.</p><nav class="menu"><button class="btn primary" data-act="recover">Return to menu</button></nav></div>';
  const b = scr.querySelector('button');
  if (b) b.focus({ preventScroll: true });
}
function onFault(ev) {
  const e = ev.reason !== undefined ? ev.reason : ev.error || ev.message;
  if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) return; // media and fullscreen refusals are not game faults
  if (typeof e === 'string' && /ResizeObserver/.test(e)) return;
  fail(e);
}

// Portrait phones in 3D look down the court toward the basket the user's team attacks (it flips at halftime).
function verticalDir(m) {
  if (!m || !is3d() || !R.v || !R.v.portrait || state.scene === 'title') return 0;
  const t = m.user && m.user.team >= 0 ? m.user.team : 0;
  return m.dir[t] || 1;
}
function activeMatch() { return state.scene === 'title' ? state.demo : state.match; }

function stepOnce() {
  const sc = state.scene;
  if (sc === 'title' && state.demo) {
    const d = state.demo;
    tick(d); d.ev.length = 0;
    if (d.phase === 'final' && d.phaseT > 3) state.demo = null, ensureDemo();
    return;
  }
  if (sc === 'shootout' && state.so) {
    coachInput();
    drain(state.so.input);
    shootoutTick(state.so);
    coachShootout(state.so);
    soEvents(state.so);
    streakTension(state.so);
    crowdBed(CROWD_REST + 0.1 * ((state.so.mult || 1) - 1));
    if (state.so.phase === 'end' && BG.armed) disarmBackGuard(); // time is up: nothing left to lose
    if (state.so.phase === 'end' && state.so.phaseT > 0.8) endShootout();
    return;
  }
  const m = state.match;
  if (!m || sc !== 'game') return;
  if (hitTicks > 0) { hitTicks--; return; }
  coachInput();
  drain(m.input);
  const vd = verticalDir(m);
  if (vd) { const { mx, mz } = m.input; m.input.mx = -mz * vd; m.input.mz = mx * vd; } // screen up = toward the attacked basket
  const cut = cutOf(m);
  tick(m);
  record(m);
  footwork(m, cut);
  swipeTick(m);
  matchEvents(m);
  trackScore(m);
  coachTick(m);
  paTick(m);
  meterTick(m);
  tickClock(m);
  crowdBed(CROWD_REST + CROWD_HOME * (m.crowdTeam >= 0 ? m.crowd : 0.3) + CROWD_CLOSE * matchTension(m));
  if (m.phase === 'qend' && m.breakReady && !m.autoBreak) { state.paused = true; play('chime'); duck(4, 800); go('break', false); } // the PA's chime opens the break, over the fact card
  else if (m.phase === 'final' && m.phaseT > 1.4 && !state.finalShown) onFinal();
  if (m.phase === 'final' && BG.armed) disarmBackGuard(); // the final horn: nothing left to lose
}

function onFinal() {
  const m = state.match;
  state.finalShown = true; state.paused = true;
  if (state.coach) { coachSeen(); state.coach = null; }
  const ut = m.user.team;
  if (state.mode === 'challenge') state.chalResult = challengeResult();
  const cr = state.chalResult, done = !!cr && cr.ok && !cr.more && state.mode === 'challenge'; // a Banner Challenge finished gets its own sting in place of the plain win cue (S5-17)
  if (ut >= 0) { play(done ? 'challenge' : m.winner === ut ? 'win' : 'groan'); if (m.winner === ut) duck(6, 1200); }
  announce(`Final: ${m.teams[0].short} ${m.teams[0].score}, ${m.teams[1].short} ${m.teams[1].score}.`);
  let champion = false;
  if (state.mode === 'season') champion = finishSeasonGame();
  state.awards = recordGrowth(m, champion);
  state.rookieNudge = strugglingNudge(m);
  go('final', false);
}

// A heavy loss by someone who has never played a game on Rookie gets one suggestion a visit (S2-19), so never on Rookie itself. Nothing is saved: the career record, which already holds this game, says whether Rookie was ever tried.
const NUDGE_MARGIN = 15;
let nudgeShown = false;
function strugglingNudge(m) {
  const ut = m.user.team, w = m.winner;
  if (nudgeShown || ut < 0 || w === ut || w < 0 || m.teams[w].score - m.teams[ut].score < NUDGE_MARGIN) return false;
  const r = cleanCareer(state.save.career).byDiff['0'];
  if (r && r.g > 0) return false;
  nudgeShown = true;
  return true;
}

function endShootout() {
  const so = state.so;
  if (state.scene !== 'shootout') return;
  if (so.practice) { play('buzzer'); announce(`Time. ${so.made} of ${so.att} made.`); setCoach(null); go('shootoutEnd', false); return; } // practice is not scored or saved
  const memoryBest = state.save.best.shootout || 0;
  state.save.best.shootout = Math.max(memoryBest, so.score);
  state.save.best.recent = pushRecent(state.save.best.recent, so.score); // kept in memory if saving fails; a good save replaces it with the stored list
  const tier = tierKey(so.difficulty, so.assist), tierBefore = cleanTiers(state.save.best.tiers)[tier] || 0; // the best for this difficulty, the assist kept apart (S3-04)
  state.save.best.tiers = applyTier(state.save.best.tiers, tier, so.score);
  so.tierBest = so.score > tierBefore && tierBefore > 0;
  const saved = persist({ score: so.score, tiers: [{ k: tier, s: so.score }] });
  so.newBest = so.score > (saved.previousBest ?? memoryBest);
  state.awards = award({ shootout: so.score });
  play(so.newBest ? 'record' : 'buzzer'); duck(6, 1200);
  announce(`Time. ${so.score} points.`);
  go('shootoutEnd', false);
}


// ---------------------------------------------------------------- replays
// The last 4 s of play are kept as light snapshots. After a three, a dunk or a buzzer-beater the sim waits
// while a replay plays from a low baseline camera at the speed of play (REPLAY_SPEED). Any button skips it, and that press still counts
// in the game instead of being swallowed. Replays never start from
// the test hook step(n), only from the real-time loop.
const REC = { buf: [], max: 240 };
const REPLAY_SPEED = 1; // was 0.5, which made every replay about 4.3 s of frozen play; at 1 the same clip is about 2.2 s
function record(m) {
  REC.buf.push({
    b: [m.ball.x, m.ball.y, m.ball.z, m.ball.state, m.ball.holder, m.ball.dp],
    p: m.p.map((q) => [q.x, q.z, q.y, q.vx, q.vz, q.act, q.meter, q.face, q.run, q.actT, q.stype]),
    poss: m.poss, phase: m.phase,
  });
  if (REC.buf.length > REC.max) REC.buf.shift();
}
function queueReplay(m, kind, side) {
  if (!state.settings.replays || state.mode === 'demo' || reducedMotion()) return;
  if (state.lastReplayAt != null && m.time - state.lastReplayAt < 25) return;
  state.replayPending = { at: m.time, kind, side };
}
function startReplay(speed = REPLAY_SPEED) {
  const m = state.match, pend = state.replayPending || { kind: 'REPLAY', side: rimSide(m.ball.x) };
  state.replayPending = null;
  if (REC.buf.length < 60) return false;
  state.lastReplayAt = m.time;
  document.body.classList.add('replay'); layout(); // the touch deck steps aside: the replay takes the full height
  state.replay = { frames: REC.buf.slice(-130), f: 0, speed, kind: pend.kind, side: pend.side };
  R.snap = true;
  announce(`Replay: ${pend.kind.toLowerCase()}.`);
  return true;
}
function stepReplay(dt) {
  const rp = state.replay;
  if (I.shootP || I.passP || I.switchP) return endReplay(); // the press is left in place: the game acts on it
  if (!R.frozen) rp.f += dt * 60 * rp.speed;
  if (rp.f >= rp.frames.length - 1) endReplay();
}
function endReplay() {
  state.replay = null;
  document.body.classList.remove('replay'); layout();
  G3.camOverride = null; R.snap = true; acc = 0;
}
function replayScene(m) {
  const rp = state.replay;
  const fr = rp.frames[Math.min(rp.frames.length - 1, Math.floor(rp.f))];
  const ball = { x: fr.b[0], y: fr.b[1], z: fr.b[2], state: fr.b[3], holder: fr.b[4], dp: fr.b[5] };
  const players = m.p.map((q, i) => {
    const d = fr.p[i];
    const pl = { idx: q.idx, t: q.t, x: d[0], z: d[1], y: d[2], vx: d[3], vz: d[4], act: d[5], meter: d[6], face: d[7], run: d[8], actT: d[9], stype: d[10] };
    pl.hasBall = ball.holder === q.idx; pl.defending = fr.poss !== q.t && fr.phase === 'live';
    const T = m.teams[q.t];
    return { pl, r: T.roster[q.r], kit: T.kit, home: q.t === 0, user: false };
  });
  // over the shooter's shoulder, then riding the ball to the rim
  const rx = COURT.rimX[rp.side];
  if (!rp.shooter) {
    let k = rp.frames.length - 1;
    while (k > 0 && rp.frames[k].b[3] !== 'held') k--;
    const h = rp.frames[k].b[4], sp = h >= 0 ? rp.frames[k].p[h] : [ball.x, ball.z];
    rp.shooter = { x: sp[0], z: sp[1] };
  }
  const sx0 = rp.shooter.x, sz0 = rp.shooter.z;
  const ux = sx0 - rx, uz = sz0 - 25, ul = Math.hypot(ux, uz) || 1;
  const port = !!(R.v && R.v.portrait), back = 13, side = inkOn() && port ? 1.9 : 4; // (an upright phone is narrow: the shooter stays in the picture)
  const px = sx0 + ux / ul * back - uz / ul * side, pz = sz0 + uz / ul * back + ux / ul * side;
  const tx = ball.x * 0.3 + rx * 0.5 + sx0 * 0.2, ty = Math.max(5.5, ball.y * 0.5 + 3.5) - (inkOn() && port ? 1.3 : 0), tz = ball.z * 0.3 + 25 * 0.5 + sz0 * 0.2;
  G3.camOverride = { p: [px, 6, pz], t: [tx, ty, tz], fov: port ? (inkOn() ? 45 : 56) : 40, focus: [sx0, sz0] };
  return { players, ball, camX: ball.x };
}

// ---------------------------------------------------------------- events → sound, effects, announcements
function rimSide(x) { return x > COURT.L / 2 ? 1 : 0; }
// Sound follows the screen: left of the court pans left. In the portrait 3D view the court runs up the screen, so cues stay centred.
const panAt = (m, x) => (verticalDir(m) ? 0 : Math.max(-0.7, Math.min(0.7, (x / COURT.L - 0.5) * 1.4)));
const isUserBall = (m, i) => m.user.team === m.p[i].t && m.user.ctrl === i;
const mineSide = (m, t) => m.user.team < 0 || m.user.team === t;
// Crowd excitement 0..1: bumped by what happens, it settles back over a few seconds. It drives the ambience bed.
let excite = 0, meterAcc = 0.1;
const CROWD_REST = 0.22, CROWD_HOME = 0.3, CROWD_RISE = 0.55, EXCITE_TAU = 2.5; // resting level, weight of the home-crowd meter, weight of excitement, seconds to settle
const bump = (x) => { excite = Math.min(1, excite + x); };
function crowdBed(level) { excite *= Math.exp(-DT / EXCITE_TAU); setCrowd(Math.min(1, level + excite * CROWD_RISE)); }
// Which ambience bed sounds for this screen, and whether it is held (the pause card).
function syncAudio() {
  const sc = state.scene, m = state.match;
  const inMatch = m && (sc === 'game' || sc === 'pause' || sc === 'break' || sc === 'final');
  setScene(inMatch ? (m.venue === 'arena' ? 'arena' : 'gym') : SO_SCENES.has(sc) ? 'gym' : '');
  setPaused(sc === 'pause' || sc === 'soPause' || (sc === 'shootout' && state.paused));
  if (sc === 'break') { excite = 0; setCrowd(CROWD_REST + CROWD_HOME * 0.3); }
  if (!(sc === 'game' || sc === 'pause' || sc === 'shootout' || sc === 'soPause')) { setTension(0); tickSec = 0; }
  setMusicTrack(musicFor(sc, m));
}
// Which piece of music (music.js) goes with this screen. Live play has none: the crowd bed and the tension layers carry it.
// A won game, the champion screen and a new Hot Streak best get the fanfare; a quarter break or a lost game, the quiet arrangement.
function musicFor(sc, m) {
  if (sc === 'game' || sc === 'pause' || sc === 'soPause' || (sc === 'shootout' && state.so && state.so.phase !== 'end')) return '';
  if (sc === 'break') return 'breakRoom';
  if (sc === 'final') return m && (m.user.team < 0 || m.winner === m.user.team) ? 'fanfare' : 'breakRoom';
  if (sc === 'champion') return 'fanfare';
  if (sc === 'shootout') return '';
  if (sc === 'shootoutEnd') return state.so && state.so.newBest ? 'fanfare' : 'breakRoom';
  return 'pepBand';
}
// The meter's PERFECT window and the scale it is drawn and judged with for the shooter's own meter (difficulty, Meter assist, and a roaring home crowd), as the sim reads them.
const meterScale = (m) => (DIFF[m.difficulty] || DIFF[1]).win * (m.assist ? 1.5 : 1) * HUMAN_WINDOW * (m.crowdTeam === m.user.team && m.crowd > 0.6 ? 1.3 : 1);
// The meter ticks while the user holds a shot, faster and higher toward the top of the jump, and brighter while the fill is in the PERFECT window (S5-14).
function meterTick(m) {
  const u = m.user, p = u.team >= 0 && u.ctrl >= 0 ? m.p[u.ctrl] : null;
  if (p && (p.act === 'shoot' || p.act === 'layup') && m.ball.holder === p.idx && !u.auto) {
    const v = Math.max(0, Math.min(1, p.meter / SWEET));
    meterAcc += DT;
    if (meterAcc >= 0.17 - 0.11 * v) { meterAcc = 0; play(meterQuality(p.meter, meterScale(m), p.stype === 'jumper' ? 'jumper' : 'layup').label === 'PERFECT' ? 'sweet' : 'meter', { p: v }); }
  } else meterAcc = 0.1;
}
// Hit-stop (S1-04): the simulation stands still for a few ticks on a PERFECT make, a dunk and a block, so the moment lands. Not with reduced motion.
const HIT_STOP_TICKS = 4; // 67 ms
let hitTicks = 0, hitStops = 0, lastAct = '';
function hitStop() { if (reducedMotion() || state.replay) return; hitTicks = HIT_STOP_TICKS; hitStops++; }
// Your own steal attempt gets a swipe whether or not it takes the ball.
function swipeTick(m) {
  const u = m.user, p = u.team >= 0 && u.ctrl >= 0 && !u.auto ? m.p[u.ctrl] : null, a = p ? p.act : '';
  if (a === 'steal' && lastAct !== 'steal') play('swipe', { pan: panAt(m, p.x) });
  lastAct = a;
}
// A shoe squeak when the player you steer cuts hard (S5-15): he is running and the stick turns him by more than about 100 degrees. One squeak a cut,
// higher the faster he was going; steady running and gentle bends are silent.
const CUT_SPEED = 8, CUT_DOT = -0.2, CUT_GAP = 0.4; // feet a second, the cosine of the turn (below it is a cut), and seconds of play before the next squeak
let cutAt = -1e9, cutCtrl = -1;
function cutOf(m) { // read before the tick: a crossover kills the speed in the tick that turns it
  const u = m.user, p = u.team >= 0 && u.ctrl >= 0 && !u.auto ? m.p[u.ctrl] : null;
  const sp = p ? Math.hypot(p.vx, p.vz) : 0, mag = p ? Math.hypot(m.input.mx, m.input.mz) : 0;
  const fresh = !!p && p.idx !== cutCtrl; // a player just handed to you is already running: his own pace is not your cut
  if (fresh) cutAt = m.time; // and he gets the same quiet gap as a squeak
  cutCtrl = p ? p.idx : -1;
  return !fresh && !!p && m.phase === 'live' && p.y === 0 && sp > CUT_SPEED && mag > 0.5 && (p.vx * m.input.mx + p.vz * m.input.mz) / (sp * mag) < CUT_DOT ? { sp, i: p.idx, x: p.x } : null;
}
function footwork(m, cut) { // after it: a crossover has its own squeak, so the cut stays quiet when one was thrown
  if (!cut || m.time - cutAt < CUT_GAP) return;
  cutAt = m.time;
  if (!m.ev.some((e) => e.k === 'cross' && e.i === cut.i)) play('squeak', { p: Math.min(1, (cut.sp - CUT_SPEED) / 12), pan: panAt(m, cut.x) });
}
// Tension. The shot clock ticks in its last five seconds (once a second, higher as it runs down); in the last minute of the
// fourth quarter or overtime a low hum rises as the clock runs down, more so the closer the score, and from 0.5 up a heartbeat
// starts. The crowd bed also lifts a little in a close late game. The Hot Streak does the same with its multiplier and its last seconds.
const TENSE_SECS = 60, TENSE_BASE = 0.15, TENSE_LATE = 0.35, CLOSE_FULL = 2, CLOSE_NONE = 10, CROWD_CLOSE = 0.2; // seconds of the late window, tension floor in a late game, extra at the start of the window, a margin this small is full closeness, one this big none, crowd lift
let tickSec = 0;
function tensionOf(m) {
  const c = m.clock;
  if (c.q < 4 || m.phase === 'final' || m.phase === 'tipoff') return 0;
  const close = Math.max(0, Math.min(1, 1 - (Math.abs(m.teams[0].score - m.teams[1].score) - CLOSE_FULL) / (CLOSE_NONE - CLOSE_FULL)));
  const late = Math.max(0, Math.min(1, 1 - c.t / TENSE_SECS));
  return (c.t < TENSE_SECS ? TENSE_LATE + (1 - TENSE_LATE) * late : TENSE_BASE) * (0.3 + 0.7 * close);
}
function tickClock(m) {
  const c = m.clock, secs = m.rules.shotClock && !c.shotOff && c.running && m.phase === 'live' ? Math.ceil(c.shot - 0.001) : 0;
  if (secs < 1 || secs > 5) { tickSec = 0; return; }
  if (secs !== tickSec) { tickSec = secs; play('tick', { p: (5 - secs) / 4, far: m.poss !== m.user.team }); }
}
function matchTension(m) {
  const T = tensionOf(m);
  setTension(T);
  return T;
}
// Haptics (S5-07): short pulses for the player's own shot release, a rim hit, a basket and the buzzer. Only where the browser can
// vibrate, the touch controls are in use, Vibration is on in Settings and reduced motion is not asked for.
const HAPTIC = { release: 10, rim: 20, make: [15, 30, 15], buzzer: 40 };
function haptic(kind) {
  if (state.settings.haptics === false || !touchOn() || reducedMotion() || typeof navigator.vibrate !== 'function') return;
  try { navigator.vibrate(HAPTIC[kind]); } catch (e) { /* the browser said no */ }
}
// Whether the shooter's own release was open or contested (S2-08), from the sim's contest factor (1 is nobody near; 0.8 a defender within about 3 feet; 0.62 in his face).
const OPEN_AT = 0.9;
const WHY = { shotclock: 'SHOT CLOCK', oob: 'OUT OF BOUNDS', reach: 'FOUL', shoot: 'SHOOTING FOUL', '5sec': '5 SECONDS' };
function matchEvents(m) {
  for (const e of m.ev) {
    trackEvent(m, e);
    switch (e.k) {
      case 'score': {
        const side = rimSide(rimFor(m.dir[e.t]));
        pop(`+${e.pts}`, COURT.rimX[side], 14.8, 25, '#FFF6E0', e.pts === 3); // above the backboard, never on the rim
        if (e.pts === 3) { burst('steam', COURT.rimX[side], 10, 25, 10, ['#fff']); G3.refSignal = 1.4; shake(0.25); }
        { // your basket gets the full roar, theirs a polite murmur and a groan from your crowd; taking the lead brings the house down
          const mine = mineSide(m, e.t), pan = panAt(m, COURT.rimX[side]), diff = m.teams[0].score - m.teams[1].score, before = diff - (e.t === 0 ? e.pts : -e.pts);
          const rival = !!(m.venueInfo && m.venueInfo.rival) && mine;
          play('cheer', { big: e.pts === 3 || m.teams[e.t].isUser, mine, pan, rival });
          if (m.user.team === e.t) haptic('make');
          if (!mine) play('groan', { pan: -pan * 0.5 });
          if (mine && before * diff < 0) play('roar', { pan: 0, rival });
          bump(mine ? (e.pts === 3 ? 0.8 : 0.55) : 0.3);
        }
        state.cheer = e.pts === 3 ? 1 : 0.75; state.cheerTeam = e.t; state.cheerAt = { m, t: m.time, x: rimFor(m.dir[e.t]) };
        // the sim says 'score' before 'swish' in the same tick: the shot type comes from this tick's swish
        { const sw = m.ev.find((x) => x.k === 'swish' && x.t === e.t); const lm = { ...(state.lastMake || {}), dunk: sw ? sw.type === 'dunk' : false, side: sw ? rimSide(rimFor(m.dir[e.t])) : (state.lastMake || {}).side }; if (e.pts === 3 || lm.dunk || lm.buzzer) { state.slam = { m, text: lm.buzzer ? 'BUZZER BEATER' : lm.dunk ? 'SLAM DUNK' : '3 POINTS', color: m.teams[e.t].colors.primary, sub: m.teams[e.t].short.toUpperCase(), at: m.time, side }; } if (e.pts === 3 || lm.dunk || lm.buzzer) queueReplay(m, lm.dunk ? 'DUNK' : lm.buzzer ? 'BUZZER BEATER' : 'THREE', lm.side ?? rimSide(m.ball.x)); if ((lm.buzzer || e.pts === 3) && !lm.dunk) impact(lm.buzzer ? 'buzzer' : 'three', e.i, side); state.lastMake = null; }
        announce(`${m.teams[e.t].short} scores ${e.pts}. ${m.teams[0].short} ${m.teams[0].score}, ${m.teams[1].short} ${m.teams[1].score}. ${paScore(m, e)}`.trim());
        break;
      }
      case 'swish': netHit(rimSide(m.ball.x)); play('swish', { pan: panAt(m, m.ball.x) }); if (e.type === 'dunk') { shake(0.6); impact('dunk', lastDunker(), rimSide(m.ball.x)); } if (e.type === 'dunk' || (state.mineGrade === 'PERFECT' && e.t === m.user.team)) hitStop(); state.mineGrade = ''; state.lastMake = { dunk: e.type === 'dunk', buzzer: !!(m.ball.shot && m.ball.shot.buzzer), side: rimSide(m.ball.x) }; break;
      case 'rim': if (state.mineShotAt != null && m.time - state.mineShotAt < 3) haptic('rim'); rimHit(rimSide(m.ball.x)); play('rim', { hard: e.hard, v: m.ball.z < COURT.rimZ - 0.2 ? 0 : m.ball.z > COURT.rimZ + 0.2 ? 1 : 2, pan: panAt(m, m.ball.x) }); if (state.lastShot && m.time - state.lastShot < 2.5) { play('ooh', { pan: panAt(m, m.ball.x) }); bump(0.2); } break;
      case 'bounce': play('bounce', { pan: panAt(m, m.ball.x), far: e.i == null || !isUserBall(m, e.i) }); break;
      case 'floor': play('floor', { pan: panAt(m, m.ball.x) }); break;
      case 'whistle': if (e.why === 'reach' || e.why === 'shoot') play('thud', { pan: panAt(m, m.ball.x) }); play('whistle'); duck(5, 700); if (WHY[e.why]) pop(WHY[e.why], m.ball.x, 8, m.ball.z, '#FFB4A8'); if (e.why === 'shotclock') announce('Shot-clock violation.'); break;
      case 'buzzer': play('buzzer'); haptic('buzzer'); duck(6, 1000); break;
      case 'steal': pop('STEAL!', m.p[e.i].x, 7, m.p[e.i].z, '#FFD84D'); impact('steal', e.i); play('steal', { pan: panAt(m, m.p[e.i].x) }); bump(0.15); break;
      case 'block': pop('BLOCKED!', m.p[e.i].x, 9, m.p[e.i].z, '#FFD84D'); play('block', { pan: panAt(m, m.p[e.i].x) }); bump(0.3); shake(0.4); impact('block', e.i); hitStop(); state.cheer = 0.6; state.cheerTeam = m.p[e.i].t; break;
      case 'andone': impact('andone', e.i); pop('AND ONE!', m.p[e.i].x, 8, m.p[e.i].z, '#5FD38A', true); break;
      case 'fouledout': pop('FOULED OUT', m.ball.x, 8, m.ball.z, '#FFB4A8'); announce('A player has fouled out.'); break;
      case 'tip': play('squeak'); break;
      case 'airball': pop('AIRBALL', m.ball.x + (inkOn() ? (m.ball.x > COURT.L / 2 ? -8 : 8) : 0), inkOn() ? 8.5 : 6, m.ball.z, '#FFB4A8'); play('sigh', { pan: panAt(m, m.ball.x) }); state.lastShot = 0; break;
      case 'gather': if (isUserBall(m, e.i)) { play('meter', { p: 0 }); meterAcc = 0; } break;
      case 'shot': state.mineGrade = isUserBall(m, e.i) && !m.user.auto ? m.user.meterLabel : ''; // the grade of your own shot, for the basket it may make (S1-04)
        if (isUserBall(m, e.i)) { state.mineShotAt = m.time; haptic('release'); state.shotTag = m.ball.shot && !m.user.auto ? (m.ball.shot.contest >= OPEN_AT ? 'OPEN' : 'CONTESTED') : null; }
        state.lastShot = e.three ? m.time : 0; play('release', { three: e.three, pan: panAt(m, m.p[e.i].x), far: !isUserBall(m, e.i) }); if (e.three) bump(0.25);
        if (isUserBall(m, e.i) && !m.user.auto) { const g = m.user.meterLabel; if (g === 'PERFECT') play('perfect'); else if (g === 'EARLY' || g === 'LATE') play('late'); } // the grade by ear (S5-14); GOOD is the plain release
        break;
      case 'pass': play('pass', { pan: panAt(m, m.p[e.i].x), far: m.p[e.i].t !== m.user.team }); break;
      case 'catch': play('catch', { pan: panAt(m, m.p[e.i].x), far: m.p[e.i].t !== m.user.team }); break;
      case 'pump': play('fake', { pan: panAt(m, m.p[e.i].x), far: !isUserBall(m, e.i) }); break;
      case 'cross': play('cross', { pan: panAt(m, m.p[e.i].x), far: !isUserBall(m, e.i) }); if (e.fooled && isUserBall(m, e.i)) pop('CROSSED!', m.p[e.i].x, 7, m.p[e.i].z, '#8FD6C8'); break;
      case 'sprint': play('sprint', { pan: panAt(m, m.p[e.i].x) }); break;
      case 'jump': if (isUserBall(m, e.i)) play('jump', { pan: panAt(m, m.p[e.i].x) }); break;
      case 'reb': play('reb', { pan: panAt(m, m.p[e.i].x), far: m.p[e.i].t !== m.user.team }); bump(0.1); break;
      case 'sub': play('sub', { far: e.t !== m.user.team }); break;
      case 'qend': announce(m.clock.q === 2 ? 'Halftime.' : `End of quarter ${m.clock.q}.`); break;
      case 'period': announce(m.clock.q > 4 ? 'Overtime.' : `Quarter ${m.clock.q}.`); if (state.pa && m.clock.q >= 3) paSay(`${m.clock.q > 4 ? 'Overtime' : m.clock.q === 3 ? 'Second half' : 'Fourth quarter'}: ${scoreLine(m)}.`, 'PA'); break;
      default: break;
    }
  }
  m.ev.length = 0;
}
// Hot Streak: the hum follows the multiplier (x2 a little, x3 a lot) and the last ten seconds; the clock ticks in the last five.
function streakTension(so) {
  const left = so.phase === 'end' ? 0 : so.t, secs = left > 0 && left <= 5 ? Math.ceil(left) : 0;
  if (secs && secs !== tickSec) play('tick', { p: (5 - secs) / 4 });
  tickSec = secs;
  setTension(Math.max(((so.mult || 1) - 1) * 0.3, left > 0 && left <= 10 ? 0.35 : 0) + (so.mult >= 3 && left <= 10 ? 0.15 : 0));
}
function soEvents(so) {
  for (const e of so.ev) {
    if (e.k === 'make' && e.mult > 1 && e.mult > (so.lastMult || 1)) play('streak', { p: (e.mult - 2) / 1 });
    if (e.k === 'make') so.lastMult = e.mult;
    if (e.k === 'shot') haptic('release');
    if (e.k === 'make') haptic('make');
    if (e.k === 'miss') haptic('rim');
    if (e.k === 'start' || e.k === 'end') haptic('buzzer');
    if (e.k === 'make') { pop(e.mult > 1 ? `+${e.pts} x${e.mult}` : `+${e.pts}`, e.x, 11.5, e.z, e.mult > 1 ? '#FFD84D' : '#FFF6E0', e.mult > 1); netHit(1); play('swish', { p: Math.min(1, ((e.mult || 1) - 1) / 2) }); bump(0.3); if (e.mult > 1) burst('steam', e.x, 10, e.z, 8, ['#fff']); }
    if (e.k === 'miss') { rimHit(1); play('rim'); play('ooh'); }
    if (e.k === 'start') play('buzzer');
  }
  so.ev.length = 0;
}

const live = () => $('#live');
let lastAnnounce = '';
function announce(t) { if (t === lastAnnounce) t += ' '; lastAnnounce = t; const el = live(); if (el) el.textContent = t; }

// ---------------------------------------------------------------- drawing
function drawFrame(dt) {
  const sc = state.scene;
  if (state.so && SO_SCENES.has(sc)) return drawShootout(dt);
  const m = activeMatch();
  if (m && (OVER_GAME.has(sc) || sc === 'title') && sc !== 'champion') return drawMatch(m, dt);
  // menus: a quiet court of the relevant school behind the panel
  setSteam(-1);
  const key = state.season && (sc === 'hub' || sc === 'bracket' || sc === 'roster' || sc === 'champion') ? state.season.school : state.pick.home || 'hot-springs';
  const t = team(key);
  const finals = sc === 'bracket' || sc === 'champion';
  const venue = { kind: finals ? 'arena' : 'home', home: t, away: team(state.pick.away === key ? 'lakeside' : state.pick.away), pennants: gymBanners(key, (state.season && state.season.program) || state.pick.program) };
  if (sc === 'champion' && !R.reduced) {
    // the title moment: a slow sweep of the finals arena with the crowd on its feet
    const tt = performance.now() / 1000, ang = Math.sin(tt * 0.08) * 0.7, port = R.v && R.v.portrait;
    G3.camOverride = { attract: true, p: [47 + Math.sin(ang) * (port ? 48 : 60), port ? 26 : 22, 25 + Math.cos(ang) * (port ? 48 : 60)], t: [47, port ? (inkOn() ? -4 : 3) : 5, 4], fov: port ? 62 : 40 };
    if (inkOn() && (state.confT = (state.confT || 0) + dt) > 0.4) { state.confT = 0; confetti(['#D4A017', '#F4F1EA', t.colors.primary, t.colors.secondary], 34); } // it keeps falling as long as the screen is up
  } else if (G3.camOverride && G3.camOverride.attract) { G3.camOverride = null; R.snap = true; }
  const heroes = menuHeroes(sc, key);
  draw({ venue, dt, camX: 47, camZ: 25, players: heroes, cheer: sc === 'champion' ? 1 : 0 });
  updateScoreboard();
}

// Menus on a wide screen: a fixed camera at centre court and two players in their kits either side of the panel
// (on Select: the home pick left, the away pick right, so the choice shows; at the title: champions celebrating).
// Phones keep the empty court: the panel fills the width there.
const HERO_SCENES = ['select', 'hub', 'roster', 'champion', 'seasonSetup', 'challenges', 'trophies'];
const heroBand = (sc) => is3d() && inkOn() && !R.reduced && !!(R.v && R.v.portrait) && HERO_SCENES.includes(sc);
// a posed player held at a place on the screen (scene3d.js pinned): pin { x, y, k, turn }
function posed(k, i, side, act, pin, slot = 0) {
  const T = team(k), roster = heroRoster(k, (state.season && state.season.program) || state.pick.program || 'boys');
  return { pl: { idx: 300 + i, t: i, x: 47, z: 25, y: 0, vx: 0, vz: 0, act, actT: 0, meter: 0, pin, smile: state.scene === 'champion' ? 1 : { ball: 0.7, hips: 0.4 }[pin.stance] || 0 }, r: roster[slot] || roster[0], kit: kitFor(T, side), home: side === 'home', user: false };
}
// The title's player: beside the menu slab on a wide screen, under the card on an upright phone.
function titleHero() {
  if (!is3d() || !inkOn() || R.reduced || !R.v || artPending()) return [];
  const port = R.v.portrait, key = (state.season && state.season.school) || state.pick.home || 'hot-springs';
  if (!port && R.v.W < 900) return [];
  return [posed(key, 0, 'home', 'idle', port ? { x: 0.34, y: -0.2, k: 0.66, turn: -0.3, stance: 'ball' } : { x: 0.46, y: 0.78, k: 1.08, turn: -0.34, stance: 'ball' })];
}
const HERO_ROSTERS = new Map();
// Two players who don't look alike for the menus: neither with a shaved head if the team can help it.
function heroSlots(key, not = null) {
  const five = heroRoster(key, (state.season && state.season.program) || state.pick.program || 'boys').slice(0, 8), hairy = five.filter((r) => r.look.hair !== 'buzz' && r.look.hair !== 'short');
  const pool = hairy.length > 1 ? hairy : five, a = pool.find((r) => !not || (r.look.hair !== not.look.hair && r.look.skin !== not.look.skin)) || pool[0];
  const b = pool.find((r) => r !== a && r.look.hair !== a.look.hair && r.look.skin !== a.look.skin) || pool.find((r) => r !== a) || a;
  return [five.indexOf(a), five.indexOf(b)];
}
// how the pair stands on each screen
const HERO_STANCES = { select: ['ball', 'cross'], hub: ['cross', 'hips'], roster: ['hips', 'ball'], seasonSetup: ['raise', 'cross'], challenges: ['ball', 'hips'], trophies: ['trophy', 'hips'], champion: ['trophy', 'raise'] };
function heroRoster(key, program) {
  const k = key + '|' + program;
  if (!HERO_ROSTERS.has(k)) HERO_ROSTERS.set(k, makeRoster(key, program, team(key).cls, 1));
  return HERO_ROSTERS.get(k);
}
function menuHeroes(sc, key) {
  if (artPending()) return [];
  if (heroBand(sc)) { // upright phones: two players in the band above the sheet (ink.css .heroes)
    const H = R.v.H, champ = sc === 'champion', top = champ ? H * 0.17 : 18, k = champ ? 0.44 : 250 / H, y = 1 - 2 * top / H;
    if (!champ) G3.camOverride = { attract: true, p: [47, 7, 40], t: [47, 4.5, 10], fov: 40 };
    const two = sc === 'select' ? [[state.pick.home || key, 'home'], [state.pick.away || 'lakeside', 'away']] : [[key, 'home'], [key, 'home']];
    const first = heroSlots(two[0][0]), slot = [first[0], two[0][0] === two[1][0] ? first[1] : heroSlots(two[1][0], heroRoster(two[0][0], (state.season && state.season.program) || state.pick.program || 'boys')[first[0]])[0]];
    const st = (HERO_STANCES[sc] || HERO_STANCES.hub).map((q) => (!champ && (q === 'trophy' || q === 'raise') ? 'hips' : q)); // (arms up need the room only the champion screen has)
    return two.map(([s, side], i) => posed(s, i, side, 'idle', { x: i === 0 ? -0.46 : 0.46, y, k, turn: i === 0 ? 0.4 : -0.4, stance: st[i] }, slot[i]));
  }
  if (is3d() && inkOn() && !R.reduced && R.v && !R.v.portrait && HERO_SCENES.includes(sc) && sc !== 'champion') { // a wide screen: one each side of the sheet, as large as the margin allows
    const W = R.v.W, H = R.v.H, side = (W - Math.min(W - 32, 880) - 40) / 2; if (side < 110) return [];
    const k = Math.min(1.05, side * 2.35 / H), x = 1 - side / W, y = Math.min(0.62, -0.98 + 2 * k * 1.02);
    G3.camOverride = { attract: true, p: [47, 7, 44], t: [47, 5.5, 20], fov: 40 };
    const two = sc === 'select' ? [[state.pick.home || key, 'home'], [state.pick.away || 'lakeside', 'away']] : [[key, 'home'], [key, 'home']];
    const first = heroSlots(two[0][0]), slot = [first[0], two[0][0] === two[1][0] ? first[1] : heroSlots(two[1][0], heroRoster(two[0][0], (state.season && state.season.program) || state.pick.program || 'boys')[first[0]])[0]];
    const st = HERO_STANCES[sc] || HERO_STANCES.hub;
    const inX = (q) => x - (q === 'ball' ? 0.035 : 0); // (a ball on the hip needs a little more room at the edge)
    return two.map(([s, sd], i) => posed(s, i, sd, 'idle', { x: i === 0 ? -inX(st[0]) : inX(st[1]), y, k, turn: i === 0 ? 0.42 : -0.42, stance: st[i] }, slot[i]));
  }
  if (!is3d() || R.reduced || (R.v && R.v.portrait) || !['select', 'hub', 'roster', 'champion', 'seasonSetup', 'challenges', 'trophies'].includes(sc)) return [];
  const program = (state.season && state.season.program) || state.pick.program || 'boys';
  const sides = sc === 'select' ? [[state.pick.home || key, 'home'], [state.pick.away || 'lakeside', 'away']] : [[key, 'home'], [key, 'home']];
  // (the title moment looks a little up, so the arena's standing crowd fills the frame behind the champions)
  const cam = sc === 'champion' ? { p: [47, 8.5, 43], t: [47, 4.8, 22], fov: 46 } : { p: [47, 5.4, 41.5], t: [47, 4.6, 25], fov: 40 };
  G3.camOverride = { attract: true, ...cam };
  const out = [];
  sides.forEach(([k, side], i) => {
    const T = team(k), roster = heroRoster(k, program), r = roster[inkOn() ? heroSlots(k)[i] : i === 0 ? 0 : 2] || roster[0];
    const x = 47 + (i === 0 ? -7.6 : 7.6), z = 26.5;
    out.push({ pl: { idx: 300 + i, t: i, x, z, y: 0, vx: 0, vz: 0, act: sc === 'champion' ? (inkOn() ? 'idle' : 'celebrate') : i === 0 ? 'fold' : 'idle', stance: sc === 'champion' && inkOn() ? HERO_STANCES.champion[i] : null, smile: sc === 'champion' ? 1 : 0, actT: 0, meter: 0, lookAt: inkOn() ? [47, 43] : [47 + (i === 0 ? 2 : -2), 41.5] },
      r, kit: kitFor(T, side), home: side === 'home', user: false });
  });
  return out;
}

// The shot meter again as a ring around the SHOOT button (S1-13), where a thumb already is: it fills as the meter rises, with the GOOD and PERFECT
// zones drawn on it. The bar's scale is 0 to 1.18, as in render.js. Set only when it changes, and only the CSS variables: the ring itself is in main.css.
const METER_TOP = 1.18;
let ringKey = '';
function padMeter(mt) {
  const el = $('#b-shoot'), on = !!mt && mt.v > 0.001 && !!mt.win;
  const deg = (v) => Math.round(Math.max(0, Math.min(1, v / METER_TOP)) * 3600) / 10;
  const vars = on ? { '--mf': deg(mt.v) + 'deg', '--gs': deg(SWEET - 3 * mt.win) + 'deg', '--ps': deg(SWEET - mt.win) + 'deg', '--pe': deg(SWEET + mt.win) + 'deg', '--ge': deg(SWEET + 3 * mt.win) + 'deg' } : null;
  const key = vars ? Object.values(vars).join() : '';
  if (key === ringKey) return;
  ringKey = key;
  el.classList.toggle('metering', on);
  if (vars) for (const k of Object.keys(vars)) el.style.setProperty(k, vars[k]);
}
// Full Steam (display only): the gym goes dark and the court lines glow while a team is on a run, and in the last
// minute of a close fourth quarter or overtime. The colour is the running team's, or the leader's.
const STEAM_RUN = 8, STEAM_LATE = 60, STEAM_CLOSE = 5;
function steamFor(m) {
  if (state.scene === 'title' || !m || m.phase === 'final') return -1;
  const diff = m.teams[0].score - m.teams[1].score;
  if (m.clock.q >= 4 && m.clock.t <= STEAM_LATE && m.clock.t > 0 && Math.abs(diff) <= STEAM_CLOSE) return diff < 0 ? 1 : diff > 0 ? 0 : m.run.team > 0 ? 1 : 0;
  return m.run.team >= 0 && m.run.pts >= STEAM_RUN ? m.run.team : -1;
}
function setSteam(t, m) {
  if (m && t >= 0 && !G3.steamGoal && is3d() && inkOn()) pop('FULL STEAM', m.ball.x, 13, 25, '#FFC52E', true);
  G3.steamGoal = t >= 0 ? 1 : 0; if (t >= 0) G3.steamTeam = t;
}
function drawMatch(m, dt) {
  setSteam(steamFor(m), m);
  // callouts drawn on the court start below the scoreboard and the announcer's note where those lie over it
  if (inkOn() && R.fx.pops.length) { const top = R.cv ? R.cv.getBoundingClientRect().top : 0; R.clearTop = Math.max(0, ...['#sb', '#pa'].map((s) => $(s)).filter((el) => el && !el.hidden).map((el) => el.getBoundingClientRect()).filter((b) => b.top - top < R.v.H * 0.4).map((b) => b.bottom - top)); } // (a note in the lower corner is not in their way)
  const ut = m.user.team;
  const players = m.p.map((pl) => {
    const T = m.teams[pl.t];
    const r = T.roster[pl.r];
    pl.hasBall = m.ball.holder === pl.idx; pl.defending = m.poss !== pl.t && m.phase === 'live';
    return { pl, r, kit: T.kit, home: pl.t === 0, user: ut >= 0 && !m.user.auto && m.user.ctrl === pl.idx && state.scene !== 'title' };
  });
  // lead toward the basket being attacked; portrait phones lead further so that basket stays in frame
  let camX = m.ball.x + (m.phase === 'live' ? m.dir[m.poss] * (R.v && R.v.portrait ? 4 : is3d() ? 5 : 8) : 0); // the 3D frame sits closer to the play, so a smaller lead
  if (m.ball.state === 'shot' && m.ball.shot) { const d = m.dir[m.ball.shot.team]; camX = (m.ball.x + rimFor(d) - d * 6) / 2; }
  // in the frontcourt (and while a shot flies), keep the basket being attacked inside the frame
  if (!verticalDir(m) && (m.phase === 'live' || m.ball.state === 'shot') && m.poss >= 0) {
    const d = m.ball.state === 'shot' && m.ball.shot ? m.dir[m.ball.shot.team] : m.dir[m.poss], rim = rimFor(d);
    const reach = is3d() ? (R.v && R.v.portrait ? 9 : 14) : (R.v && R.v.portrait ? 9 : 20);
    if ((m.ball.x - COURT.L / 2) * d > 0 || m.ball.state === 'shot') camX = d > 0 ? Math.max(camX, rim - reach) : Math.min(camX, rim + reach);
  }
  // the ball outranks the rim: the 3D frame is close to the play, so never let the camera drift more than
  // 13 ft from the ball (about a third of the frame at the players' depth)
  if (is3d() && !verticalDir(m)) camX = Math.max(m.ball.x - 13, Math.min(m.ball.x + 13, camX));
  if (m.phase === 'ft' && m.ft) camX = rimFor(m.dir[m.ft.team]) - m.dir[m.ft.team] * 10;
  if (m.phase === 'tipoff') camX = 47;
  let meter = null, ftMeter = null, offscreen = null, passTo = null;
  if (ut >= 0 && !m.user.auto && state.scene !== 'title') {
    const c = m.p[m.user.ctrl];
    if (c) {
      if (m.phase === 'live' && m.ball.holder === c.idx && c.t === ut && !(c.act === 'shoot' || c.act === 'layup')) { // the receiver a pass would find, from the stick as the sim reads it
        const vd = verticalDir(m), mx = vd ? -I.mz * vd : I.mx, mz = vd ? I.mx * vd : I.mz; // the sim reads the stick turned when the court is drawn sideways
        const j = bestPassTarget(m, c.idx, mx, mz);
        if (j >= 0) passTo = players[j];
      }
      const r = m.teams[c.t].roster[c.r];
      const shooting = (c.act === 'shoot' || c.act === 'layup') && m.ball.holder === c.idx;
      const scale = meterScale(m);
      if (shooting || m.user.meterLabelT > 0) meter = { x: c.x, z: c.z, y: c.y, h: r.height / 12, v: shooting ? c.meter : 0, win: 0.05 * scale * (c.stype === 'jumper' ? 1 : 1.6), label: m.user.meterLabelT > 0 ? m.user.meterLabel : null, tag: m.user.meterLabelT > 0 && m.user.meterLabel ? state.shotTag || null : null };
      offscreen = { x: c.x, z: c.z };
    }
    if (m.phase === 'ft' && m.ft && m.ft.state === 'aim') {
      const s = m.p[m.ft.by];
      ftMeter = { x: s.x, z: s.z, y: 9, mv: m.ft.mv, scale: m.assist ? 1.5 : 1, label: m.ft.label, n: m.ft.total - m.ft.left + 1, total: m.ft.total, user: m.ft.team === ut };
    }
  }
  state.passTo = passTo ? passTo.pl.idx : null;
  const cheer = state.cheer || 0; state.cheer = 0;
  if (state.replay && state.scene === 'game') {
    const rs = replayScene(m);
    draw({ m, venue: venueOf(m), dt, camX: rs.camX, camZ: rs.ball.z, players: rs.players, ball: rs.ball, cheer: 0.6, letterbox: true, banner: { text: `REPLAY · ${state.replay.kind}`, sub: touchOn() ? 'Tap a button to skip' : 'Press Space to skip' } });
    updateScoreboard();
    return;
  }
  const perfect = m.ball.state === 'shot' && m.ball.shot && m.ball.shot.label === 'PERFECT';
  const slamT = state.slam && state.slam.m === m ? (m.time - state.slam.at) / SLAM_S : -1;
  // the card fades from the moment the inbound puts the ball back in play and is gone 0.3 s later
  if (state.slam && state.slam.m === m && m.phase === 'live' && state.slam.liveAt == null && slamT > 0.05) state.slam.liveAt = m.time;
  const liveFade = state.slam && state.slam.liveAt != null ? 1 - (m.time - state.slam.liveAt) / 0.3 : 1;
  const slam = slamT >= 0 && slamT < 1 && liveFade > 0 && state.scene !== 'title' && m.ball.state !== 'shot' ? { ...state.slam, t: slamT, fade: Math.max(0, liveFade), ref: state.slam } : null;
  // title attract mode: a slow sweep around the gym (the 3D view only; reduced motion keeps the game camera)
  if (state.scene === 'title' && !R.reduced) {
    const tt = performance.now() / 1000, ang = Math.sin(tt * 0.05) * 0.85;
    // A portrait phone has the title card across the top, so the camera looks wider (the court and the banners) and aims up, to seat them in the lower part (S4-10).
    const port = !!(R.v && R.v.portrait), rad = port ? TITLE_CAM_PORTRAIT.rad : 40;
    G3.camOverride = { attract: true, p: [47 + Math.sin(ang) * rad, (port ? TITLE_CAM_PORTRAIT.y : 21) + Math.sin(tt * 0.07) * 3, 25 + Math.cos(ang) * rad], t: [m.ball.x * 0.5 + 23.5, port ? TITLE_CAM_PORTRAIT.aim : 5, 18], fov: port ? TITLE_CAM_PORTRAIT.fov : 42 };
  } else if (G3.camOverride && G3.camOverride.attract) { G3.camOverride = null; R.snap = true; }
  if (state.scene === 'title') players.push(...titleHero());
  padMeter(meter);
  // on an upright phone the camera drops back when the other side attacks: their basket is the one behind you
  const defend = ut >= 0 && (m.phase === 'live' || m.phase === 'dead' || m.phase === 'ft') && (m.ball.state === 'shot' && m.ball.shot ? m.ball.shot.team : m.poss) === 1 - ut;
  const held = (state.holdT || 0) > 0 && state.scene === 'game'; // still waiting for the detailed players: an empty court
  draw({ m, venue: venueOf(m), dt, camX, camZ: m.ball.z, defend, players: held ? [] : players, ball: held ? null : m.ball, meter, ftMeter, offscreen, passTo, cheer, cheerTeam: state.cheerTeam, cheerAge: state.cheerAt && state.cheerAt.m === m ? m.time - state.cheerAt.t : null, cheerX: state.cheerAt ? state.cheerAt.x : null, perfect, slam, vertical: verticalDir(m) });
  paAside(m);
  updateScoreboard();
}
// The note steps aside while the ball or the basket under attack is behind it.
function paAside(m) {
  const el = $('#pa'); if (!el || el.hidden || !is3d() || !inkOn()) return;
  if (G3.camOverride) { el.classList.add('aside'); return; }
  const l = el.offsetLeft - 14, t = el.offsetTop - 14, r = l + el.offsetWidth + 28, b = t + el.offsetHeight + 28;
  const at = (x, z, y) => { const q = G3.P(x, z, y); return q.vis !== false && q.X > l && q.X < r && q.Y > t && q.Y < b; };
  const side = m.ball.state === 'shot' && m.ball.shot ? m.ball.shot.team : m.poss, live = m.phase === 'live';
  el.classList.toggle('aside', live && (at(m.ball.x, m.ball.z, m.ball.y) || (side >= 0 && (at(rimFor(m.dir[side]), 25, 10) || at(rimFor(m.dir[side]), 25, 12.5)))));
}

const STEAM_GAP = 1.1, STEAM_FASTER = 0.15, CHEER_BASE = 0.1, CHEER_STEP = 0.1, CHEER_MAX = 0.7; // seconds between wisps at no gauge and the cut for each gauge step; the crowd's lift at no gauge, per step and at most
let steamAcc = 0;
function drawShootout(dt) {
  const so = state.so;
  if (G3.camOverride && G3.camOverride.attract) { G3.camOverride = null; R.snap = true; }
  // the shooter waits with the ball on the hip, then holds it until the release (the old look never told the drawing that the ball is in hand)
  const inHand = inkOn() && is3d() && so.ball.state === 'held', waits = inHand && so.phase === 'ready';
  const pl = !inHand ? so.sh : waits ? { ...so.sh, stance: 'ball', lookAt: [COURT.rimX[1], COURT.rimZ] } : { ...so.sh, hasBall: true };
  const players = [{ pl, r: so.r, kit: so.kit, home: true, user: true }];
  const scale = (DIFF[so.difficulty] || DIFF[1]).win * (so.assist ? 1.5 : 1);
  const meter = so.sh.act === 'shoot' && so.ball.state === 'held' ? { x: so.sh.x, z: so.sh.z, y: so.sh.y, h: so.r.height / 12, v: so.sh.meter, win: 0.05 * scale, label: null }
    : so.labelT > 0 ? { x: so.sh.x, z: so.sh.z, y: so.sh.y, h: so.r.height / 12, v: 0, win: 0.05 * scale, label: so.label } : null;
  padMeter(meter);
  const venue = { kind: 'home', home: so.team, away: so.team, pennants: gymBanners(so.team.key, so.r.id.includes('girls') ? 'girls' : 'boys') };
  const vert = is3d() ? 1 : 0; // the 3D Hot Streak camera stands behind the shooter, looking at the basket
  // the stands wake up and a wisp of bathhouse steam rises at the shooter's feet as the steam gauge fills (S4-07)
  const gauge = so.phase === 'live' ? Math.min(6, so.streak) : 0;
  setSteam(so.phase === 'live' && so.mult >= 3 ? 0 : -1);
  steamAcc += dt; // 2D: puffs at the shooter's feet; in 3D the venue's steam vents swell instead (the flat puffs read as ghost discs there)
  if (!is3d() && gauge > 0 && steamAcc >= STEAM_GAP - STEAM_FASTER * gauge) { steamAcc = 0; burst('steam', so.sh.x, 1.5, so.sh.z, 1 + Math.ceil(gauge / 2), ['#fff']); }
  draw({ venue, dt, steam: gauge / 6, cheer: gauge ? Math.min(CHEER_MAX, CHEER_BASE + CHEER_STEP * gauge) : 0, camX: vert ? (so.sh.x + COURT.rimX[1]) / 2 - 4 : R.v && R.v.portrait ? (so.sh.x + COURT.rimX[1]) / 2 - 2 : COURT.rimX[1] - 14, camZ: (so.sh.z + 25) / 2, players, ball: waits ? null : so.ball, meter, vertical: vert });
  updateScoreboard();
}

// ---------------------------------------------------------------- scoreboard
let sbCache = '';
const SHOT_WARN = 5; // seconds left on the shot clock when its number turns red
// The Banner Challenge's goal and where the player stands, as one line under the scoreboard (S2-03). Null outside a challenge.
function challengeGoal(m) {
  if (state.mode !== 'challenge' || !state.chal || m.user.team < 0) return null;
  const c = challenge(state.chal.id), step = c && c.steps[state.chal.step];
  if (!step) return null;
  const ut = m.user.team, mine = m.teams[ut].score, theirs = m.teams[1 - ut].score;
  const part = c.steps.length > 1 ? ` (final ${state.chal.step + 1} of ${c.steps.length})` : '';
  if (step.maxAllowed != null) {
    const allowed = theirs - (m.startScore ? m.startScore[1 - ut] : 0);
    return { text: `${c.title}: allowed ${allowed} of ${step.maxAllowed}${allowed > step.maxAllowed ? ' - over the limit' : ''}`, bad: allowed > step.maxAllowed };
  }
  const d = mine - theirs;
  return { text: `${c.title}${part}: ${d < 0 ? `down ${-d} - win it` : d > 0 ? `up ${d} - hold it` : 'tied - win it'}`, bad: false };
}
function updateScoreboard(force) {
  const sb = $('#sb');
  if (sb.hidden) return;
  const sc = state.scene;
  let html;
  if (state.so && SO_SCENES.has(sc)) {
    const so = state.so;
    const gauge = Math.min(6, so.streak);
    html = `<div class="sb-team"><span class="sb-name">${UI.esc(so.team.abbr)}</span><span class="sb-score" aria-label="Score">${so.score}</span></div>
      <div class="sb-mid"><span class="sb-q">${so.practice ? 'PRACTICE' : 'HOT STREAK'}</span><span class="sb-clock">${so.phase === 'ready' ? 'READY' : so.t.toFixed(1)}</span><span class="sb-shot">x${so.mult}</span></div>
      <div class="sb-team"><span class="sb-name sb-steam">STEAM</span><span class="gauge" role="img" aria-label="Steam gauge, ${gauge} of 6 makes in a row">${Array.from({ length: 6 }, (_, k) => `<i class="${k < gauge ? 'on' : ''}"></i>`).join('')}</span></div>`;
  } else {
    const m = state.match;
    if (!m) return;
    const q = m.clock.q <= 4 ? `Q${m.clock.q}` : m.clock.q === 5 ? 'OT' : `${m.clock.q - 4}OT`;
    const qi = Math.min(m.clock.q, 4) - 1;
    const bonus = (t) => m.teams[1 - t].tf[qi] >= m.rules.bonusAt;
    const side = (t) => {
      const T = m.teams[t];
      const n = T.tf[qi];
      const lamps = Array.from({ length: 5 }, (_, k) => `<i class="${k < n ? 'on' : ''}"></i>`).join('');
      return `<div class="sb-team${m.poss === t && m.phase !== 'final' ? ' poss' : ''}" style="--tc:${T.colors.primary};--tc2:${T.colors.secondary}"><img class="crest" src="${crestSrc(T)}" width="28" height="28" alt=""><span class="sb-name">${UI.esc(T.abbr)}</span><span class="sb-arrow" aria-hidden="true"></span><span class="sb-score">${T.score}</span>
        <span class="sb-fouls" aria-label="Team fouls ${n}"><span class="fl">FOULS</span> <span class="lamps" aria-hidden="true">${lamps}</span>${bonus(t) ? ' <b>BONUS</b>' : ''}</span></div>`;
    };
    const shotTxt = !m.rules.shotClock ? '' : m.clock.shotOff ? '--' : Math.ceil(Math.max(0, m.clock.shot - 0.001));
    const low = m.rules.shotClock && !m.clock.shotOff && m.clock.shot > 0 && m.clock.shot <= SHOT_WARN; // red under five seconds (S2-06)
    const crowd = m.crowdTeam >= 0 ? `${inkOn() ? '<small class="sb-crowd-l" aria-hidden="true">CROWD</small>' : ''}<span class="sb-crowd" role="img" aria-label="Home crowd ${Math.round(m.crowd * 100)} percent"><i style="width:${Math.round(m.crowd * 100)}%"></i></span>` : '';
    const goal = challengeGoal(m);
    html = `${side(0)}<div class="sb-mid"><span class="sb-q">${q}</span><span class="sb-clock">${fmtClock(m.clock.t)}</span>${m.rules.shotClock ? `<span class="sb-shot${low ? ' low' : ''}" title="Shot clock"><small class="sb-shot-l">SHOT</small>${shotTxt}</span>` : '<span class="sb-shot off">CLASSIC</span>'}${crowd}</div>${side(1)}${goal ? `<div class="sb-goal${goal.bad ? ' bad' : ''}">${UI.esc(goal.text)}</div>` : ''}`;
  }
  // New content can change the board's height, and the stage under it with it (a strip on the classic court): size the court again, or the
  // canvas keeps the height go() measured with the old or empty board and, on a phone, hangs over the top of the touch pad.
  if (html !== sbCache || force) { sbCache = html; sb.innerHTML = html; sb.classList.toggle('steam', !!G3.steamGoal); sb.classList.toggle('so', !!(state.so && SO_SCENES.has(sc))); layout(); syncCoachTop(); }
}
// The first-run tip sits just under the scoreboard on a wide screen, and the scoreboard is taller with a crowd bar or a challenge goal line (S2-03, S4-14).
function syncCoachTop() {
  const sb = $('#sb');
  if (!sb.hidden) document.body.style.setProperty('--coach-top', `${sb.offsetTop + sb.offsetHeight + 8}px`);
}
const crestSrc = (T) => crestURL(T, 56);

// ---------------------------------------------------------------- title demo
function ensureDemo() {
  if (state.demo) return;
  const k = window.__TEST__ ? state.seed || 1 : (Date.now() / 1000) | 0; // tests capture the same title every run
  const a = COUNTY[k % 7], b = COUNTY[(k + 3) % 7];
  state.demo = startMatch({ mode: 'demo', home: a.key, away: b.key, program: k % 2 ? 'girls' : 'boys', user: 'none', qLen: 60, shotClock: 35, autoBreak: true, seed: k & 0xffff, venue: 'home' });
  for (let i = 0; i < 90; i++) tick(state.demo);
  state.demo.ev.length = 0;
}

// ---------------------------------------------------------------- layout
function layout() {
  const stage = $('#stage');
  const r = stage.getBoundingClientRect();
  const w = Math.max(200, Math.floor(r.width)), h = Math.max(160, Math.floor(r.height));
  if (!R.v || R.v.W !== w || R.v.H !== h) { resize(w, h); syncCoachTop(); }
  document.body.classList.toggle('heroes', heroBand(state.scene));
  if (toastOn) placeToast();
}

// ---------------------------------------------------------------- actions
const ACT = {
  recover: () => { try { ACT.title(); } catch (e) { location.reload(); } },
  title: () => { state.stack = []; state.match = null; state.so = null; state.paused = false; go('title', false); },
  back,
  hub: () => { state.stack = []; go('hub', false); },
  select: () => go('select'),
  seasonSetup: () => { prepareSeasonSetup(); go('seasonSetup'); },
  continueSeason: () => { state.stack = ['title']; go('hub', false); },
  shootoutSetup: () => go('shootoutSetup'),
  challenges: () => go('challenges'),
  trophies: () => go('trophies'),
  daily: () => go('daily'),
  playDaily: () => playDaily(),
  help: () => go('help'),
  settings: () => go('settings'),
  helpTab: (a) => { state.helpTab = a; render(); },
  roster: () => { const S = state.season; state.rosterView = { key: S.school, program: S.program, cls: S.cls, seed: S.seed }; go('roster'); },
  bracket: () => go('bracket'),
  pickProgram: (a) => { state.pick.program = a; render(); },
  pickHome: (a) => { state.pick.home = a; render(); },
  pickAway: (a) => { state.pick.away = a; render(); },
  pickSide: (a) => { state.pick.side = a; render(); },
  pickSchool: (a) => { state.pick.school = a; render(); },
  pickLength: (a) => { state.pick.length = a; render(); },
  setThrow: (a) => { state.pick.throwback = a === '1'; render(); },
  setQ: (a) => setSetting('qLen', +a),
  setClock: (a) => setSetting('shotClock', +a),
  setDiff: (a) => setSetting('difficulty', +a),
  resetSave: () => {
    const read = readSaveSnapshot();
    if (read.kind !== 'invalid' || read.newer) return;
    if (!resetSave()) { saveNotice = 'The unreadable data could not be backed up, so it was left as it is.'; render(); return; }
    persist();
    if (saveNotice === '') saveNotice = 'Saved data was reset. A copy of the old data was kept as hsg-hoops-v1.bak.';
    render();
  },
  setSound: (a) => setSetting('sound', a === '1'),
  setVol: (a) => setSetting('vol', +a),
  setAmbience: (a) => setSetting('ambience', a === '1'),
  setMusic: (a) => setSetting('music', a === '1'),
  setBall: (a) => { if (!lockedLook('ball', BALLS, a)) setSetting('ball', a); },
  setFloor: (a) => { if (!lockedLook('floor', FLOORS, a)) setSetting('floor', a); },
  setMotion: (a) => setSetting('motion', a),
  setText: (a) => setSetting('text', +a),
  setTheme: (a) => setSetting('theme', a),
  setAssist: (a) => setSetting('assist', a === '1'),
  setTouch: (a) => setSetting('touch', a),
  setHand: (a) => setSetting('hand', a === 'left' ? 'left' : 'right'),
  setFlash: (a) => setSetting('lessFlash', a === '1'),
  setReplays: (a) => setSetting('replays', a === '1'),
  setHaptics: (a) => { setSetting('haptics', a === '1'); if (a === '1') haptic('make'); }, // switching it on gives one pulse, so the player can feel that it works
  setGraphics: (a) => { setSetting('graphics', a); if (a !== '2d') start3d(); R.snap = true; drawFrame(0); },
  startExhibition: () => { if (state.pick.home !== state.pick.away) newExhibition(); },
  rematch: () => { state.match = startMatch(state.mode === 'daily' ? state.lastOpts : { ...state.lastOpts, seed: undefined }); enterGame(); }, // the daily game is the same game each time
  startSeason: () => startSeason(),
  playSeason: () => playSeasonGame(),
  simSeason: () => { if (!advanceSeason(() => simCurrent(state.season, state.settings.qLen), 'sim')) return; if (state.season.champion) go('champion', false); else render(); },
  afterSeasonGame: () => { state.match = null; if (state.season.champion && state.season.done) go('champion', false); else { state.stack = ['title']; go('hub', false); } },
  playChallenge: (a) => { const [id, prog] = a.split('|'); startChallenge(id, prog); },
  afterChallenge: () => { const cr = state.chalResult; state.chalResult = null; if (cr && cr.more) startChallenge(state.chal.id, state.chal.program, state.chal.step + 1); else { state.match = null; state.stack = ['title']; go('challenges', false); } },
  startShootout: () => startShootout(),
  startPractice: () => startShootout({ practice: true }),
  setTips: (a) => { state.coach = null; setSetting('tipsSeen', a === '0'); },
  skipTips: () => { coachSeen(); state.coach = null; },
  tapTip: () => { if (state.coach && state.coach.cur) coachFinish(state.coach.cur); },
  resume: () => { state.quitArmed = false; state.paused = false; go(state.scene === 'soPause' ? 'shootout' : 'game', false); },
  pause: () => pauseGame(),
  toggleBox: () => { state.showBox = !state.showBox; render(); },
  toggleSound: () => setSetting('sound', !state.settings.sound),
  quit: () => { if (!state.quitArmed) { state.quitArmed = true; render(); return; } state.quitArmed = false; if (state.mode === 'season') { quitSeasonGame(); state.match = null; state.paused = false; state.stack = ['title']; go('hub', false); } else { state.match = null; state.paused = false; ACT.title(); } },
  continueGame: () => { const m = state.match; startNextPeriod(m); state.paused = false; go('game', false); },
};
function setSetting(k, v) { state.settings[k] = v; persist({ settings: { [k]: v } }); applySettings(); render(); }
function pauseGame() {
  if (state.replay) endReplay();
  if (state.scene === 'game') { state.paused = true; go('pause', false); }
  else if (state.scene === 'shootout') { state.paused = true; go('soPause', false); }
}

// Tab hidden, window blurred or page leaving: stop play, drop a held shot (never fire it) and quiet the audio.
function interrupt() {
  cancelHeld();
  suspendAudio();
  const sc = state.scene;
  if (sc === 'game' && state.match) { cancelShot(state.match); pauseGame(); }
  else if (sc === 'shootout' && state.so) { cancelShootoutShot(state.so); pauseGame(); }
}

// --- Android Back guard ---
// Android's Back (an edge swipe or the Back key) leaves the page, and on a tab's first page it closes the tab, so a stray swipe off the
// stick or the Shoot button would end a game in progress. While a game is live the page keeps one extra history entry: the first Back
// lands on it, closes a screen opened from the pause card or pauses the game, and says how to leave; the next Back leaves as usual.
// The entry is pushed from a press (Chrome skips entries pushed without one) and is never put back on its own, so the guard costs at
// most one extra Back. Inside the site player the entry belongs to the game frame, which shares the tab's history.
const BG = { android: IS_ANDROID, armed: false, skip: 0, arms: 0, caught: 0 };
const GUARD_SCENES = new Set(['game', 'shootout', 'pause', 'soPause', 'break']);
const onGuardEntry = () => { try { return !!(history.state && history.state.hsgGuard); } catch (e) { return false; } };
function backGuardLive() {
  if (!BG.android) return false;
  let sc = state.scene;
  if ((sc === 'help' || sc === 'settings') && GUARD_SCENES.has(state.stack[state.stack.length - 1])) sc = state.stack[state.stack.length - 1]; // opened from the pause card
  if (!GUARD_SCENES.has(sc)) return false;
  if (SO_SCENES.has(sc)) return !!state.so && state.so.phase !== 'end';
  return !!state.match && state.match.phase !== 'final' && !state.finalShown;
}
function armBackGuard() {
  if (BG.armed || !backGuardLive()) return;
  try { history.pushState({ hsgGuard: 1 }, ''); BG.armed = true; BG.arms++; } catch (e) { /* history locked (sandboxed frame) */ }
}
function disarmBackGuard() {
  if (!BG.armed) return;
  BG.armed = false;
  // Step off the entry so the next Back leaves at once instead of landing on a guard that no longer guards anything.
  if (onGuardEntry()) { BG.skip++; try { history.back(); } catch (e) { BG.skip--; } }
}
function onBackCaught() {
  BG.caught++;
  cancelHeld(); // a held stick or Shoot is let go without shooting
  const sc = state.scene;
  if ((sc === 'help' || sc === 'settings') && backGuardLive()) { back(); return; } // Back closes the screen opened from the pause card
  if (!backGuardLive()) return;
  if (sc === 'game' && state.match) { cancelShot(state.match); pauseGame(); }
  else if (sc === 'shootout' && state.so) { cancelShootoutShot(state.so); pauseGame(); }
  toast('Paused', 'Go back again to leave the court.', '', true);
}
function initBackGuard() {
  // after the press's own handler (setTimeout), so the button that starts a game arms the game it opens
  for (const ev of ['pointerup', 'click', 'keydown']) document.addEventListener(ev, () => { if (BG.android && !BG.armed) setTimeout(armBackGuard, 0); }, { passive: true, capture: true });
  window.addEventListener('popstate', () => {
    const was = BG.armed;
    BG.armed = onGuardEntry();
    if (BG.skip) { BG.skip--; return; }
    if (was && !BG.armed) onBackCaught();
  });
  window.addEventListener('pageshow', () => { BG.armed = onGuardEntry(); BG.skip = 0; });
}

// Game pad (S2-15). A pad is read once a frame, only while one is connected; input.js turns it into the same intents as the keys.
// Here: Start pauses and resumes, and in the menus the D-pad or stick moves the focus, A presses the focused button and B goes back.
let padRaf = 0;
function padFrame(ts) {
  padRaf = 0;
  let e = null;
  try { e = pollGamepad(ts); } catch (err) { fail(err); return; }
  if (!e) return; // none connected: the polling stops, and 'gamepadconnected' starts it again
  if (e.used) { wakeTitle(); unlock(); setTouchSeen(false); }
  let sc = state.scene;
  if (e.start) {
    if (sc === 'game' || sc === 'shootout') pauseGame();
    else if (sc === 'pause' || sc === 'soPause') ACT.resume();
    else if (!IN_PLAY.has(sc)) { const p = $('#screen .btn.primary:not([disabled])'); if (p) p.click(); }
    sc = state.scene;
  }
  if (!IN_PLAY.has(sc) && !$('#screen').hidden) {
    const scr = $('#screen'), items = [...scr.querySelectorAll('button:not([disabled])')].filter((b) => b.offsetParent);
    if (e.nav && items.length) { const at = items.indexOf(document.activeElement); items[at < 0 ? 0 : (at + e.nav + items.length) % items.length].focus(); }
    if (e.ok && document.activeElement && scr.contains(document.activeElement)) document.activeElement.click();
    if (e.back) onKey({ code: 'Escape', repeat: false });
  }
  padRaf = requestAnimationFrame(padFrame);
}
const startPad = () => { if (!padRaf) padRaf = requestAnimationFrame(padFrame); };

// A season game cannot be undone, and the screen after one redraws the same button under the player's finger: the second click of a double
// click or double tap is ignored (S6-08): a click count above 1 within ONCE_MS of the act, or any second click of the same act within ONCE_MS
// (some phones report a count of 1 for a double tap). Slow, deliberate clicks and keys are never held back.
const ONCE_MS = 350, ONCE_ACTS = new Set(['simSeason', 'playSeason', 'startSeason']);
let onceAt = -1e9, onceAct = '';
function onClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  unlock();
  if (ONCE_ACTS.has(b.dataset.act)) { const now = performance.now(); if (now - onceAt < ONCE_MS && (e.detail > 1 || onceAct === b.dataset.act)) return; onceAt = now; onceAct = b.dataset.act; }
  play('click');
  const f = ACT[b.dataset.act];
  try { if (f) f(b.dataset.arg); } catch (err) { fail(err); }
  if (ONCE_ACTS.has(b.dataset.act)) onceAt = performance.now(); // counted from the end: a slow redraw must not use up the window
}

function onKey(e) {
  unlock();
  const sc = state.scene;
  if (state.replay && !e.repeat && e.code !== 'KeyM') endReplay(); // and the key goes on to do what it does in play
  if (e.code === 'KeyM' && !e.repeat) { setSetting('sound', !state.settings.sound); return true; }
  if ((e.code === 'KeyP' || e.code === 'Escape') && !e.repeat) {
    if (sc === 'game' || sc === 'shootout') { pauseGame(); return true; }
    if (sc === 'pause' || sc === 'soPause') { ACT.resume(); return true; }
    if (e.code === 'Escape' && ['help', 'settings', 'roster', 'bracket'].includes(sc)) { back(); return true; }
    if (e.code === 'Escape' && ['select', 'seasonSetup', 'shootoutSetup', 'challenges', 'trophies', 'daily'].includes(sc)) { ACT.title(); return true; }
  }
  return false;
}

// ---------------------------------------------------------------- boot
function boot() {
  document.documentElement.classList.toggle('android', IS_ANDROID); // keeps the buttons and the stick out of the Back-gesture edge strips (main.css --edge-guard)
  restore();
  applySettings();
  initRender($('#cv'));
  initInput(onKey);
  initTouch($('#stick'), $('#knob'), { shoot: $('#b-shoot'), pass: $('#b-pass'), sw: $('#b-switch'), sprint: $('#b-sprint') });
  document.addEventListener('click', onClick);
  document.addEventListener('pointerdown', () => unlock(), { passive: true });
  document.addEventListener('touchend', () => unlock(), { passive: true }); // iOS only lets a context resume from a finished touch
  $('#b-pause').addEventListener('click', () => pauseGame());
  $('#b-mute').addEventListener('click', () => setSetting('sound', !state.settings.sound));
  window.addEventListener('resize', () => { layout(); wantLoop(); });
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') setTouchSeen(true); }, { capture: true, passive: true });
  window.addEventListener('keydown', () => setTouchSeen(false), { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) interrupt(); });
  window.addEventListener('blur', interrupt);
  window.addEventListener('pagehide', interrupt);
  initBackGuard();
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, wakeTitle, { passive: true });
  window.addEventListener('gamepadconnected', startPad);
  startPad();
  window.addEventListener('error', onFault);
  window.addEventListener('unhandledrejection', onFault);
  for (const q of ['(prefers-color-scheme: dark)', '(prefers-reduced-motion: reduce)']) {
    try { window.matchMedia(q).addEventListener('change', () => { applySettings(); render(); }); } catch (e) { /* old browsers */ }
  }
  render();
  window.__game = HOOKS;
  requestAnimationFrame(() => {
    try { start3d(); } catch (e) { state.busy3d = false; R.use3d = false; document.body.classList.remove('gl'); drawFrame(0); } // the classic court stays if 3D start-up throws
  });
}

// ---------------------------------------------------------------- test hooks
function sumState() {
  const S = state.season;
  return {
    scene: state.scene, mode: state.mode, paused: state.paused, settings: { ...state.settings }, storageOk: store.ok,
    match: state.match ? summary(state.match) : null,
    season: S ? { school: S.school, program: S.program, cls: S.cls, length: S.length, w: S.w, l: S.l, idx: S.idx, phase: S.phase, champion: S.champion, done: S.done, eliminated: S.eliminated || null,
      games: S.games.map((g) => ({ opp: g.opp, home: g.home, month: g.month, rival: g.rival, result: g.result })), next: nextGame(S), bracket: S.bracket } : null,
    shootout: state.so ? { t: +state.so.t.toFixed(2), score: state.so.score, streak: state.so.streak, mult: state.so.mult, made: state.so.made, att: state.so.att, spot: state.so.spot, phase: state.so.phase, ball: state.so.ball.state, shooter: fullName(state.so.r) } : null,
    challenge: state.chal, chalResult: state.chalResult ? { ok: state.chalResult.ok, more: state.chalResult.more, note: state.chalResult.note } : null,
    trophies: state.save.trophies, unlocks: state.save.unlocks, best: state.save.best, challenges: state.save.challenges, stars: state.save.stars,
    career: state.save.career, daily: state.save.daily, achievements: state.save.achievements, awards: state.awards || null, date: today(), look: { ball: R.look.ball.id || ballSkin(state.settings.ball).id, floor: R.look.floor.id },
    title: { idle: titleIdle, frames: titleFrames, running: raf !== 0, idleMs: titleIdleMs, cam: G3.camOverride && G3.camOverride.attract ? { fov: G3.camOverride.fov, aim: G3.camOverride.t[1] } : null },
    replayGate: { at: state.lastReplayAt ?? null, pending: !!state.replayPending, frames: REC.buf.length },
    replay: state.replay ? { kind: state.replay.kind, f: Math.floor(state.replay.f), n: state.replay.frames.length, speed: state.replay.speed } : null,
    coach: state.coach ? { cur: state.coach.cur, done: { ...state.coach.done }, text: state.coach.cur ? $('#coach-t').textContent : '', practice: state.coach.practice } : null, pick: { ...state.pick }, audio: { ctx: !!AU.ctx, on: AU.on, ambience: AU.ambOn, music: AU.musOn, track: AU.kit && AU.kit.music.score && AU.music ? AU.music : '', tension: AU.tension, bed: AU.kit && AU.kit.amb.scene && AU.scene ? AU.scene : '', held: !!(AU.kit && AU.kit.held), state: AU.ctx ? AU.ctx.state : null, gain: AU.master ? AU.master.gain.value : null, goal: AU.goal, crowd: AU.crowd ?? null, count: { ...AU.count } }, reduced: R.reduced, touch: touchOn(), fx: R.fx.parts.length, loop: !!raf,
    input: { mx: I.mx, mz: I.mz, shoot: I.shoot, shootP: I.shootP, shootR: I.shootR, passP: I.passP, switchP: I.switchP, sprint: I.sprint },
    view: R.v ? { W: R.v.W, H: R.v.H, s: +R.v.s.toFixed(2), camX: +R.v.camX.toFixed(2) } : null,
    steam: R.fx.parts.filter((p) => p.kind === 'steam').length, ventBoost: G3.vents ? G3.vents.boost : 0, shootCheer: G3.cheer,
    gfx: { mode: is3d() ? '3d' : '2d', gl: state.gl || null, ...info3d(), hq: hqInfo() },
    hitStops, shake: +R.fx.shake.toFixed(2), hud: hudState(), pa: $('#pa') && !$('#pa').hidden ? { kicker: $('#pa-k').textContent, text: $('#pa-t').textContent } : null,
    ui: { focus: document.activeElement ? (document.activeElement.dataset.act || document.activeElement.id || document.activeElement.tagName) : null },
  };
}

// how long the big-play card stays up (s): gone before play resumes at the other end
const SLAM_S = 1.0;
// on-screen callouts, for the capture and review tests (same visibility rule as drawMatch)
function hudState() {
  const m = state.match, sl = state.slam;
  const age = sl && m && sl.m === m ? m.time - sl.at : -1;
  const live = age >= 0 && age < SLAM_S && !(sl.liveAt != null && m.time - sl.liveAt >= 0.3) && state.scene !== 'title' && m.ball.state !== 'shot';
  return { shotTag: m && m.user.meterLabelT > 0 ? state.shotTag || null : null, passTo: state.passTo ?? null, vertical: state.match ? verticalDir(state.match) : 0, slam: live ? { text: sl.text, age: +age.toFixed(2) } : null, slamBox: live && R.slamBox ? { ...R.slamBox } : null, meterBox: R.meterBox ? { ...R.meterBox } : null, youBox: R.youBox ? { ...R.youBox } : null, pops: R.fx.pops.map((p) => ({ text: p.text, age: +p.t.toFixed(2) })) };
}

function stepN(n) {
  if (state.replay) endReplay();
  for (let i = 0; i < n; i++) stepOnce();
  state.replayPending = null;
  G3.hooked = true; drawFrame(n * DT); G3.hooked = false;
  return state.match ? state.match.phase : state.so ? state.so.phase : null;
}

const HOOKS = {
  seed(n) { state.seed = n | 0; return n; },
  setDate(d) { state.dateOverride = d || null; return today(); }, // tests: pretend it is another day
  unlockAll() { // tests: every ball, court finish and kit, as an earned save would hold them
    const keys = ['throwback', ...BALLS.filter((b) => b.unlock).map((b) => unlockKey('ball', b.id)), ...FLOORS.filter((f) => f.unlock).map((f) => unlockKey('floor', f.id)), ...COUNTY.filter((t) => t.key !== 'hot-springs').map((t) => kitKey(t.key))];
    for (const k of keys) state.save.unlocks[k] = true;
    persist({ unlocks: keys }); return keys.length;
  },
  audioList,
  audioRender,
  getState: sumState,
  setState(s) {
    if (s.settings) { Object.assign(state.settings, s.settings); persist({ settings: s.settings }); applySettings(); }
    if (s.pick) Object.assign(state.pick, s.pick);
    if (s.unlocks) Object.assign(state.save.unlocks, s.unlocks);
    const m = state.match;
    if (m && s.match) {
      const x = s.match;
      if (x.q != null) m.clock.q = x.q;
      if (x.t != null) m.clock.t = x.t;
      if (x.shot != null) { m.clock.shot = x.shot; m.clock.shotOff = false; }
      if (x.score) { m.teams[0].score = x.score[0]; m.teams[1].score = x.score[1]; }
      if (x.teamFouls) { const qi = Math.min(m.clock.q, 4) - 1; m.teams[0].tf[qi] = x.teamFouls[0]; m.teams[1].tf[qi] = x.teamFouls[1]; }
      if (x.crowd != null) m.crowd = x.crowd;
      if (x.energy != null) for (const T of m.teams) for (const r of T.roster) r.energy = x.energy;
    }
    if (state.so && s.shootout) Object.assign(state.so, s.shootout);
    render();
    return true;
  },
  isIdle() {
    // also wait for any finite CSS animation (panel entries can lag behind the timer on slow devices)
    const anim = document.getAnimations ? document.getAnimations().some((a) => a.playState === 'running' && a.effect && a.effect.getTiming().iterations !== Infinity) : false;
    return performance.now() > state.busy && !state.busy3d && !anim;
  },
  step(n = 1) { return stepN(n); },
  // Android Back guard (see armBackGuard). {android: true|false} turns the Android behaviour (the guard and the html.android edge insets)
  // on or off for tests; {arm: true} arms it now if a game is live.
  backGuard(o) {
    if (o && typeof o.android === 'boolean') { BG.android = o.android; document.documentElement.classList.toggle('android', o.android); if (!o.android) disarmBackGuard(); layout(); }
    if (o && o.arm) armBackGuard();
    return { android: BG.android, armed: BG.armed, onEntry: onGuardEntry(), live: backGuardLive(), arms: BG.arms, caught: BG.caught };
  },
  pause() { state.paused = true; return true; },
  resume() { state.paused = false; wantLoop(); return true; },
  scene(name) {
    if (name === 'seasonSetup') prepareSeasonSetup();
    if (['game', 'pause', 'break', 'final'].includes(name) && !state.match) newExhibition({ seed: state.seed || 1 });
    if (name === 'hub' && !state.season) startSeason({ seed: state.seed || 1 });
    if (name === 'roster' && state.season) { const S = state.season; state.rosterView = { key: S.school, program: S.program, cls: S.cls, seed: S.seed }; }
    if (name === 'shootout' && !state.so) startShootout({ seed: state.seed || 1 });
    if (name === 'champion' && !state.season) return false;
    if (name === 'pause' || name === 'soPause') state.paused = true;
    if (name === 'soPause' && !state.so) startShootout({ seed: state.seed || 1 });
    state.stack = name === 'title' ? [] : ['title'];
    go(name, false);
    return state.scene;
  },
  newGame(o = {}) {
    const mode = o.mode || 'exhibition';
    if (o.seed != null) state.seed = o.seed;
    if (mode === 'exhibition') newExhibition(o);
    else if (mode === 'season') { startSeason(o); if (o.play) playSeasonGame(); }
    else if (mode === 'challenge') startChallenge(o.challenge, o.program);
    else if (mode === 'shootout') startShootout(o);
    if (o.paused) state.paused = true;
    return sumState();
  },
  act(name, ...a) {
    const m = state.match;
    switch (name) {
      case 'autoplay': if (m) m.user.auto = !!a[0]; return true;
      case 'input': { const x = a[0] || {}; I.mx = x.mx || 0; I.mz = x.mz || 0; if (x.shoot != null) { if (x.shoot && !I.shoot) I.shootP = true; if (!x.shoot && I.shoot) I.shootR = true; I.shoot = !!x.shoot; } if (x.pass) I.passP = true; if (x.switch) I.switchP = true; if (x.sprint != null) { I.sprintBtn = !!x.sprint; I.sprint = !!x.sprint; } return true; }
      case 'shootAt': { if (!m) return false; const h = m.ball.holder; if (h < 0) return false; return forceShot(m, h, a[0]); }
      case 'tire': { if (!m) return false; const p = m.p[a[0] * 5 + a[1]]; m.teams[p.t].roster[p.r].energy = a[2]; return true; } // test: set a player's energy
      case 'give': if (!m) return false; give(m, a[0] * 5 + a[1]); return true;
      case 'time': return m ? m.time : null; // test: the match's own clock in seconds
      case 'push': { if (!m) return false; const p = m.p[a[0] * 5 + a[1]]; p.vx = a[2]; p.vz = a[3]; return true; } // test: give a placed player speed
      case 'place': { if (!m) return false; const p = m.p[a[0] * 5 + a[1]]; p.x = p.tx = a[2]; p.z = p.tz = a[3]; p.vx = p.vz = 0; return true; }
      case 'foul': if (!m) return false; commitFoul(m, a[0], a[1] || 'reach'); return true;
      case 'ftStop': if (!m || !m.ft) return false; m.ft.force = a[0]; return true;
      case 'sim': if (!state.season) return false; ACT.simSeason(); return sumState().season;
      case 'finishGame': {
        if (!m) return false;
        m.user.auto = true; m.autoBreak = true;
        if (state.track) state.track.bad = true; // events are not tracked while the hook plays the game out
        if (m.phase === 'qend') startNextPeriod(m);
        let n = 0;
        while (m.phase !== 'final' && n < 60 * 60 * 60) { tick(m); m.ev.length = 0; n++; }
        if (a[0] && a[0].winner != null && m.winner !== a[0].winner) { // force a result for flow tests
          const w = a[0].winner; m.teams[w].score = m.teams[1 - w].score + 2; m.winner = w;
        }
        m.user.auto = false; m.phaseT = 2;
        if (state.scene !== 'game') { state.scene = 'game'; }
        state.paused = false; stepOnce(); render();
        return summary(m);
      }
      case 'continue': if (state.scene === 'break') ACT.continueGame(); return state.scene;
      case 'shootoutShot': return state.so ? forceShootoutShot(state.so, a[0]) : false;
      case 'facts': return FACTS_LIST;
      case 'crests': return { keys: CREST_KEYS, teams: COUNTY.map((t) => ({ key: t.key, crest: t.crest, colorsConfirmed: t.colorsConfirmed, cls: t.cls, mascot: t.mascot, name: t.name, colors: t.colors })) };
      case 'banners': return banners(a[0], a[1], a[2]);
      case 'pennants': return state.match ? state.match.venueInfo.pennants : null;
      case 'layout': {
        const rect = (s) => { const el = $(s); if (!el || el.hidden || !el.getClientRects().length) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
        return { stick: rect('#stick'), shoot: rect('#b-shoot'), pass: rect('#b-pass'), sw: rect('#b-switch'), sprint: rect('#b-sprint'), pause: rect('#b-pause'), stage: rect('#stage'), sb: rect('#sb') };
      }
      case 'freeze': R.frozen = !!a[0]; return true;
      case 'project': { // court feet → stage pixels in the current view (camera-framing tests)
        const [x, z, y = 0] = a;
        if (is3d()) { const q = G3.P(x, z, y); return { x: +q.X.toFixed(1), y: +q.Y.toFixed(1), W: R.v.W, H: R.v.H }; }
        return { x: +sx(R.v, x).toFixed(1), y: +sy(R.v, z, y).toFixed(1), W: R.v.W, H: R.v.H };
      }
      case 'gfx': Object.assign(G3.flags, a[0] || {}); if (a[1]) setTier(a[1]); drawFrame(0); return { ...G3.flags, tier: G3.tier };
      case 'hit': hit(a[0], a[1]); drawFrame(0); return true; // the impact panel for a player (tests, captures)
      case 'event': if (!m) return false; m.ev.push(...a); matchEvents(m); drawFrame(0); return sumState().gfx.look.impact; // tests: what a match event draws
      case 'situation': { if (!m) return false; const o = a[0]; if (o.q) m.clock.q = o.q; if (o.t != null) m.clock.t = o.t; if (o.score) m.teams.forEach((T, k) => { T.score = o.score[k]; }); if (o.run) m.run = { ...m.run, ...o.run }; drawFrame(0); return G3.steamGoal ? G3.steamTeam : -1; } // tests: Full Steam's triggers
      case 'cam': G3.camOverride = a[0] || null; R.snap = true; drawFrame(0); return true;
      case 'anim': { const r = animCtl(a[0]); drawFrame(0); return r; } // 'proc' | 'mixer' | a lab pose { clip, t, mirror } | null
      case 'replay': { // a[2]: a fraction of the clip, or { release: n } = n ticks after the release (negative: before)
        if (!m) return false; state.replayPending = { kind: a[0] || 'THREE', side: a[1] ?? rimSide(m.ball.x) }; const ok = startReplay();
        if (ok && a[2] != null && typeof a[2] === 'object') { const fr = state.replay.frames; let k = fr.length - 1; while (k > 0 && fr[k].b[3] !== 'shot') k--; while (k > 0 && fr[k].b[3] !== 'held') k--; let k0 = k; while (k0 > 0 && fr[k0 - 1].b[3] === 'held' && fr[k0 - 1].b[4] === fr[k].b[4]) k0--; state.replay.f = Math.max(k0, Math.min(fr.length - 1, k + (a[2].release || 0))); } // never before the shooter had it
        else if (ok && a[2] != null) state.replay.f = a[2] * (state.replay.frames.length - 1);
        drawFrame(0); return ok; }
      case 'titleIdleAfter': titleIdleMs = a[0] | 0; wakeTitle(); return titleIdleMs; // tests: how long the title may sit untouched before it rests
      case 'queueReplay': if (!m) return false; queueReplay(m, a[0] || 'THREE', rimSide(m.ball.x)); return !!state.replayPending;
      case 'endReplay': if (state.replay) endReplay(); drawFrame(0); return true;
      case 'roster': return makeRoster(a[0], a[1], a[2] || team(a[0]).cls, a[3] || 1);
      case 'storage': return store.ok;
      case 'seasonResult': if (!state.season) return false; advanceSeason(() => recordResult(state.season, a[0], a[1]), 'sim'); render(); return sumState().season;
      case 'confetti': confetti(['#D4A017', '#F4F1EA', '#1F4E9C']); return true;
      case 'spots': return SPOTS;
      case 'meterQuality': return meterQuality(a[0], a[1] || 1, a[2] || 'jumper');
      default: return null;
    }
  },
};

try { boot(); } catch (e) { fail(e); }
