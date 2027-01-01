'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { World } = require('../src/sim');
const { Game } = require('../src/game');
const { Narrator } = require('../src/narrator');
const D = require('../src/data');
const travel = require('../src/travel');
const { DEATH_P, PROTECT_DAYS, HEIR_PROTECT_DAYS } = require('../src/lineage');

let baseWorld;
function freshEnv() {
  baseWorld ??= World.create(20270202);
  const w = World.load(structuredClone(baseWorld.st));
  w.st.gangs = {};
  w.st.monsters = {};
  w.st.caravans = {};
  w.st.contracts = {};
  const store = { savePlayer: async () => {}, saveWorld: async () => {} };
  const nar = new Narrator();
  const game = new Game(w, store, nar);
  const inbox = new Map();

  function addPlayer(uid, name, bg = 'squire', sid = 0, race = 'human') {
    const p = game.newPlayer(uid, name, bg, race);
    const g = w.sGeo(sid);
    p.x = g.x;
    p.y = g.y;
    p.sid = sid;
    p.home = sid;
    p._online = true;
    const frames = [];
    inbox.set(uid, frames);
    const ws = { readyState: 1, send: (raw) => frames.push(JSON.parse(raw)) };
    game.socks.set(uid, ws);
    game.players.set(uid, p);
    game.byName.set(p.name, uid);
    return { p, frames };
  }

  return { w, game, addPlayer, inbox };
}

function withRandom(seq, fn) {
  const orig = Math.random;
  let idx = 0;
  Math.random = () => {
    const v = Array.isArray(seq) ? seq[idx++ % seq.length] : seq();
    return v;
  };
  try { return fn(); }
  finally { Math.random = orig; }
}

function findConnectedPair(w, minTiles = 4) {
  for (const e of w.geo.edges) {
    if (w.st.settlements[e.a] && w.st.settlements[e.b] && e.path.length >= minTiles) {
      return { from: e.a, to: e.b, path: e.path.slice() };
    }
  }
  const e = w.geo.edges.find((x) => w.st.settlements[x.a] && w.st.settlements[x.b]);
  return { from: e.a, to: e.b, path: e.path.slice() };
}

test('Time scale slowed 4x and survival constants relaxed', () => {
  assert.equal(D.REAL_MS_PER_GAME_MIN, 2000);
  assert.equal(PROTECT_DAYS, 30);
  assert.equal(HEIR_PROTECT_DAYS, 7);
  assert.deepEqual(DEATH_P, {
    gang: 0.04, monster: 0.08, hunger: 0.08, accident: 0.04,
    battle: 0.12, siege: 0.1, plague: 0.16, poison: 0.08,
    captured: 0.04, combat: 0.06,
  });
});

test('Newbie/heir protection, knockout recovery, gentle sickness and slower aging', () => {
  const { w, game, addPlayer } = freshEnv();
  const { p } = addPlayer('u1', '长寿旅人', 'farmer', 0, 'human');
  p.bornT = w.st.time - 20 * D.MIN_PER_DAY; // inside 30-day newbie protection
  p.hp = 0;
  p.hunger = 100;
  p.gold = 20;

  withRandom([0, 0.5], () => {
    game.knockout(p, '你饿得昏倒在路边。', null, 'hunger');
  });
  assert.equal(p.dead, null, '1st gen within 30 days should never die');
  assert.equal(p.hp, Math.max(25, Math.round(game.maxHp(p) * 0.3)));
  assert.equal(p.hunger, 45);
  assert.equal(p.busy.kind, 'ko');
  assert.equal(p.busy.until, w.st.time + 3 * 60);

  // Heir protection lasts 7 days
  p.busy = null;
  p.gen = 2;
  p.bornT = w.st.time - 5 * D.MIN_PER_DAY;
  p.hp = 0;
  withRandom([0, 0.5], () => {
    game.knockout(p, '被狼群咬伤。', null, 'monster');
  });
  assert.equal(p.dead, null, '2nd gen within 7 days should be protected');

  // Sickness drains gently (0.25/h awake, 0.12/h resting) and does not kill directly from full HP
  p.busy = null;
  p.hp = 100;
  p.sick = { until: w.st.time + 10 * D.MIN_PER_DAY, kind: 'plague' };
  withRandom([0.99], () => {
    game.updateSick(p, 4);
  });
  assert.equal(p.hp, 99);

  p.busy = { kind: 'rest', label: '休息', until: w.st.time + 8 * 60, inn: true };
  withRandom([0.99], () => {
    game.updateSick(p, 10);
  });
  assert.ok(Math.abs(p.hp - 97.8) < 1e-6);

  // Even after huge elapsed sickness hours, sickness alone stops at floor >= 10
  withRandom([0.99], () => {
    game.updateSick(p, 2000);
  });
  assert.ok(p.hp >= 10 && !p.dead);

  // Aging death probability uses gentler 0.006 coefficient
  p.sick = null;
  p.busy = null;
  p.age0 = D.RACES.human.old + D.RACES.human.span; // ((a - old)/span)^3 = 1 -> pd = 0.006
  p.bornT = w.st.time;
  withRandom([0.009, 0.99], () => {
    game.lifeDay(p);
  });
  assert.equal(p.dead, null, '0.009 >= 0.006 should survive old-age roll');
});

test('Travel estimate, instant travel, ration consumption, starvation damage, and no world clock advance', () => {
  const { w, game, addPlayer } = freshEnv();
  const pair = findConnectedPair(w, 4);
  const { p } = addPlayer('u1', '行脚商', 'peddler', pair.from);
  const destName = w.sName(pair.to);
  const t0 = w.st.time;

  p.hunger = 73;
  p.goods = { grain: 2 };
  const est = travel.estimate(game, p, destName);
  assert.equal(est.error, undefined);
  assert.equal(est.dest, destName);
  assert.ok(est.steps >= 1);
  assert.ok(est.rations >= 1);
  assert.equal(p.hunger, 73, 'estimate must not mutate player hunger');
  assert.equal(p.goods.grain, 2, 'estimate must not consume player rations');
  assert.equal(w.st.time, t0, 'estimate must not advance world time');

  game.cmdGo(p, destName);
  assert.equal(p.sid, pair.to);
  assert.equal(p.travel, null);
  assert.equal(w.st.time, t0, 'instant travel must not advance world clock');
  assert.ok(p.goods.grain < 2, 'packed grain ration should be consumed automatically on road');

  // Starvation damage uses gentler * 1.5 factor
  const { p: hungry } = addPlayer('u2', '饿汉', 'farmer', pair.from);
  hungry.goods = {};
  hungry.hunger = 99;
  hungry.hp = 100;
  const estDanger = travel.estimate(game, hungry, destName);
  assert.equal(estDanger.danger, true);
  // Check exact damage ratio for a single step
  const step1 = estDanger.path[1];
  const hours = game.tileMinutes(hungry, step1) / 60;
  const rate = 2 * (game.race(hungry).hunger || 1);
  const expectedOver = Math.max(0, 99 + rate * hours - 100);
  const expectedDmg = expectedOver / rate * 1.5;
  const { x: nx, y: ny } = w.xy(step1);
  const hpBefore = hungry.hp;
  travel.travelNow(game, hungry, { path: [w.tileIdx(hungry.x, hungry.y), step1], i: 0, label: `(${nx},${ny})` });
  assert.ok(Math.abs((hpBefore - hungry.hp) - expectedDmg) < 1e-6);
});

test('Travel encounter pause, resume with cmdGo(""), cancel with cmdStop, and multiplayer follow', () => {
  const { w, game, addPlayer } = freshEnv();
  const pair = findConnectedPair(w, 5);
  const { p: leader } = addPlayer('lead', '铁盾队长', 'squire', pair.from);
  const { p: buddy } = addPlayer('mate', '同行猎手', 'hunter', pair.from);
  const { p: busyMate } = addPlayer('busy', '歇脚铁匠', 'farmer', pair.from);

  // Form a 3-player party
  game.cmdPartyInvite(leader, buddy.name);
  game.cmdPartyJoin(buddy);
  game.cmdPartyInvite(leader, busyMate.name);
  game.cmdPartyJoin(busyMate);
  busyMate.busy = { kind: 'rest', label: '休息', until: w.st.time + 120, inn: true };

  // Place a gang on a wilderness tile midway along the planned route
  const planned = travel.plan(game, leader, w.sName(pair.to));
  const midTile = planned.path.find((ti, idx) => idx >= 2 && idx < planned.path.length - 1 && w.sAt(w.xy(ti).x, w.xy(ti).y) == null)
    ?? planned.path.find((ti, idx) => idx > 0 && idx < planned.path.length - 1 && w.sAt(w.xy(ti).x, w.xy(ti).y) == null);
  assert.ok(midTile != null, 'route should have a wilderness tile');
  const midXY = w.xy(midTile);
  w.st.gangs.g1 = { id: 'g1', name: '黑松盗', leader: '疤脸', men: 8, loot: 30, x: midXY.x, y: midXY.y, hx: midXY.x, hy: midXY.y, born: 0, near: pair.from };

  leader.gold = 100;
  const t0 = w.st.time;
  withRandom([0.01], () => {
    game.cmdGo(leader, w.sName(pair.to));
  });

  // Stopped at encounter (bandits can intercept within Chebyshev distance <= 1)
  assert.ok(leader.enc, 'party should pause on wild gang encounter');
  assert.ok(Math.max(Math.abs(leader.x - midXY.x), Math.abs(leader.y - midXY.y)) <= 1);
  assert.equal(buddy.x, leader.x, 'ready follower should travel with leader');
  assert.equal(buddy.y, leader.y);
  assert.equal(busyMate.sid, pair.from, 'busy follower should remain at start');
  assert.ok(leader.travel.passed.includes('g1'), 'encountered gang id recorded in route.passed');
  assert.equal(w.st.time, t0);

  // Pay toll to resolve, then resume with empty arg
  game.resolveEncounter(leader, '交钱');
  assert.equal(leader.enc, null);
  game.cmdGo(leader, '');
  assert.equal(leader.sid, pair.to);
  assert.equal(buddy.sid, pair.to);
  assert.equal(leader.travel, null);
  assert.equal(w.st.time, t0);

  // Test cancelling a paused route with cmdStop
  const destBack = w.sName(pair.from);
  withRandom([0.01], () => {
    game.cmdGo(leader, destBack);
  });
  assert.ok(leader.enc);
  game.resolveEncounter(leader, '交钱');
  assert.ok(leader.travel);
  game.cmdStop(leader);
  assert.equal(leader.travel, null);
});

test('escortNow resolves loading/road/ambushed/missing caravans instantly without advancing world clock', () => {
  const { w, game, addPlayer } = freshEnv();
  const pair = findConnectedPair(w, 4);
  const { p } = addPlayer('esc1', '商路护卫', 'squire', pair.from);
  const destGeo = w.sGeo(pair.to);
  const t0 = w.st.time;
  const gold0 = p.gold;

  // 1. Safe escort from loading state
  const c = {
    id: 'c_test1', master: '老马丁', from: pair.from, to: pair.to, good: 'grain', qty: 20, value: 80,
    guards: 4, path: pair.path.slice(), pi: 0, prog: 0,
    x: p.x, y: p.y, state: 'loading', departAt: t0 + 180, escorts: [], carried: [],
  };
  w.st.caravans[c.id] = c;
  const q = w.addContract({ type: 'escort', sid: pair.from, caravan: c.id, reward: 45, deadline: c.departAt, text: '护送测试商队' });
  p.escort = c.id;
  p.contracts.push(q.id);
  q.takers.push(p.uid);

  travel.escortNow(game, p);

  assert.equal(w.st.time, t0, 'escortNow must never advance world clock');
  assert.equal(p.escort, null);
  assert.equal(p.x, destGeo.x);
  assert.equal(p.y, destGeo.y);
  assert.equal(p.sid, pair.to);
  assert.equal(p.gold, D.r2(gold0 + 45));
  assert.equal(w.st.caravans[c.id], undefined);
  assert.equal(w.st.contracts[q.id], undefined);
  assert.equal(game.knows(p, destGeo.x, destGeo.y), true);

  // 2. Ambushed escort that loses to huge bandit gang
  const { p: p2 } = addPlayer('esc2', '倒霉护卫', 'farmer', pair.from);
  const c2 = {
    id: 'c_test2', master: '胖商贾', from: pair.from, to: pair.to, good: 'cloth', qty: 10, value: 160,
    guards: 1, path: pair.path.slice(), pi: 0, prog: 0,
    x: p2.x, y: p2.y, state: 'road', departAt: t0, escorts: [], carried: [],
  };
  w.st.caravans[c2.id] = c2;
  const q2 = w.addContract({ type: 'escort', sid: pair.from, caravan: c2.id, reward: 50, deadline: t0 + 180, text: '危险商队' });
  p2.escort = c2.id;
  p2.contracts.push(q2.id);
  const ambushPt = w.xy(pair.path[1]);
  w.st.gangs.g_huge = { id: 'g_huge', name: '血狼帮', leader: '屠夫', men: 200, loot: 100, x: ambushPt.x, y: ambushPt.y, hx: ambushPt.x, hy: ambushPt.y, born: 0, near: pair.from };
  const p2Gold0 = p2.gold;

  withRandom([0.05], () => {
    travel.escortNow(game, p2);
  });

  assert.equal(w.st.time, t0);
  assert.equal(p2.escort, null);
  assert.equal(w.st.caravans[c2.id], undefined);
  assert.equal(p2.gold, p2Gold0, 'failed escort must not grant arrival reward');
  assert.equal(p2.contracts.includes(q2.id), false);

  // 3. Stale save whose caravan is already gone
  p2.escort = 'c_missing';
  travel.escortNow(game, p2);
  assert.equal(p2.escort, null);
});

test('escortNow is idempotent against re-entry, repeated ticks, co-escorts, and isolates other players & shared clock', () => {
  const { w, game, addPlayer } = freshEnv();
  const pair = findConnectedPair(w, 4);
  const { p: p1 } = addPlayer('co1', '护卫甲', 'squire', pair.from);
  const { p: p2 } = addPlayer('co2', '护卫乙', 'hunter', pair.from);
  const { p: bystander } = addPlayer('by1', '旁观旅人', 'peddler', pair.from);
  const t0 = w.st.time;
  const bystanderSnap = { x: bystander.x, y: bystander.y, hunger: bystander.hunger, fatigue: bystander.fatigue, hp: bystander.hp, gold: bystander.gold };
  const g1 = p1.gold;
  const g2 = p2.gold;

  const c = {
    id: 'c_reenter', master: '老商头', from: pair.from, to: pair.to, good: 'grain', qty: 15, value: 60,
    guards: 5, path: pair.path.slice(), pi: 0, prog: 0,
    x: p1.x, y: p1.y, state: 'loading', departAt: t0 + 180, escorts: [], carried: [],
  };
  w.st.caravans[c.id] = c;
  const q = w.addContract({ type: 'escort', sid: pair.from, caravan: c.id, reward: 60, deadline: c.departAt, text: '双人护送' });
  p1.escort = c.id; p1.contracts.push(q.id); q.takers.push(p1.uid);
  p2.escort = c.id; p2.contracts.push(q.id); q.takers.push(p2.uid);

  // Inject a hostile re-entrant call to escortNow inside onCaravanArrive before caravan deletion finishes
  let arriveCalls = 0;
  const origArrive = w.onCaravanArrive;
  w.onCaravanArrive = (caravan) => {
    arriveCalls++;
    travel.escortNow(game, p1);
    travel.escortNow(game, p2);
    origArrive(caravan);
    travel.escortNow(game, p1);
  };

  // Run escortNow and simulate immediate repeated calls / game.step ticks
  travel.escortNow(game, p1);
  travel.escortNow(game, p1);
  travel.escortNow(game, p2);

  assert.equal(arriveCalls, 1, 'onCaravanArrive must fire exactly once');
  assert.equal(p1.gold, D.r2(g1 + 60), 'p1 must receive reward exactly once');
  assert.equal(p2.gold, D.r2(g2 + 60), 'p2 must receive reward exactly once');
  assert.equal(p1.escort, null);
  assert.equal(p2.escort, null);
  assert.equal(p1._escortSettling, undefined);
  assert.equal(p2._escortSettling, undefined);
  assert.equal(w.st.caravans[c.id], undefined);
  assert.equal(w.st.time, t0, 'shared world clock must remain unchanged');
  assert.deepEqual(
    { x: bystander.x, y: bystander.y, hunger: bystander.hunger, fatigue: bystander.fatigue, hp: bystander.hp, gold: bystander.gold },
    bystanderSnap,
    'bystander player must not be affected by escort resolution'
  );
});

test('Army enlistment musters immediately without waiting timer', () => {
  const { w, game, addPlayer } = freshEnv();
  const s = w.geo.settlements.find((x) => ['town', 'city', 'capital', 'castle'].includes(x.type) && w.st.settlements[x.id]);
  const S = w.st.settlements[s.id];
  const fid = S.owner;
  const enemyFid = Object.keys(w.st.factions).map(Number).find((k) => k !== fid && w.st.factions[k].alive);
  w.st.factions[fid].wars[enemyFid] = { since: w.st.time, score: 0 };
  const far = w.geo.settlements.find((x) => x.id !== s.id && Math.max(Math.abs(x.x - s.x), Math.abs(x.y - s.y)) >= 3);
  w.st.armies.a_test = { id: 'a_test', faction: fid, enemy: enemyFid, size: 120, x: far.x, y: far.y, path: [], pi: 0, prog: 0, target: null, state: 'march', commander: null, home: s.id };

  const { p } = addPlayer('sol1', '志愿兵', 'squire', s.id);
  game.cmdEnlist(p, '随军');
  assert.equal(p.service?.kind, 'army');
  assert.equal(p.busy, null, 'army enlistment should not create muster wait timer');
  assert.equal(p.x, far.x);
  assert.equal(p.y, far.y);
});
