'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { World } = require('../src/sim');
const { Game } = require('../src/game');
const { Narrator } = require('../src/narrator');
const D = require('../src/data');

let baseWorld;
function freshEnv() {
  baseWorld ??= World.create(20270303);
  const w = World.load(structuredClone(baseWorld.st));
  w.st.gangs = {};
  w.st.monsters = {};
  w.st.parties = {};
  const store = { savePlayer: async () => {}, saveWorld: async () => {} };
  const nar = new Narrator();
  const game = new Game(w, store, nar);
  const sockets = new Map();

  function addPlayer(uid, name, bg = 'squire', sid = 0, race = 'human') {
    const p = game.newPlayer(uid, name, bg, race);
    const g = w.sGeo(sid);
    p.x = g.x;
    p.y = g.y;
    p.sid = sid;
    p.home = sid;
    p._online = true;
    const frames = [];
    sockets.set(uid, frames);
    const ws = { readyState: 1, send: (raw) => frames.push(JSON.parse(raw)) };
    game.socks.set(uid, ws);
    game.players.set(uid, p);
    game.byName.set(p.name, uid);
    return { p, frames };
  }

  function formParty(members) {
    const leader = members[0];
    for (let i = 1; i < members.length; i++) {
      game.cmdPartyInvite(leader, members[i].name);
      game.cmdPartyJoin(members[i]);
    }
    return game.partyOf(leader);
  }

  return { w, game, addPlayer, formParty, sockets };
}

function withRandom(values, fn) {
  const orig = Math.random;
  let i = 0;
  Math.random = () => values[i++ % values.length];
  try { return fn(); }
  finally { Math.random = orig; }
}

test('Solo fight resolves synchronously and emits structured {t:"battle"} packet', () => {
  const { game, addPlayer } = freshEnv();
  const { p, frames } = addPlayer('solo', '独行剑客', 'squire', 0);
  p.sharp = 2;
  const foe = { id: 'm1', kind: 'wolves', name: '灰狼', beast: true, str: 6, hp: 6, near: 0, tmp: true, x: p.x, y: p.y };

  // Moderate rolls so all 3 rounds run and player wins
  const res = withRandom([0.65, 0.4, 0.2, 0.0, 0.65, 0.4, 0.2, 0.0, 0.65, 0.4, 0.2, 0.0], () => game.fight(p, 'monster', foe));

  assert.equal(res.delay, 0);
  assert.equal(res.win, true);
  assert.ok(res.rounds.length >= 2);
  assert.equal(p.sharp, 0, 'sharpness buff consumed once');

  const battle = frames.find((f) => f.t === 'battle');
  assert.ok(battle, 'should send {t:"battle"} frame');
  assert.equal(battle.kind, 'monster');
  assert.equal(battle.enemy.name, '灰狼');
  assert.equal(battle.allies.length, 1);
  assert.equal(battle.allies[0].name, '独行剑客');
  assert.equal(battle.allies[0].bg, D.BACKGROUNDS.squire.name);
  assert.ok(battle.tags.some((t) => t.includes('锋刃+2')));
  assert.equal(battle.rounds.length, res.rounds.length);
  assert.equal(battle.win, res.win);
  assert.equal(battle.slain, res.slain);
  assert.ok(Array.isArray(battle.aftermath) && battle.aftermath.length > 0);
  for (const r of battle.rounds) {
    assert.equal(r.actor, '独行剑客');
    assert.ok(r.player.nat >= 1 && r.player.nat <= 20);
    assert.ok(r.enemy.nat >= 1 && r.enemy.nat <= 20);
    assert.equal(r.allies.length, 1);
  }
});

for (const size of [2, 3, 4, 5]) {
  test(`${size}-player party combat rotates actors and sends identical {t:"battle"} to all members`, () => {
    const { game, addPlayer, formParty } = freshEnv();
    const bgs = ['squire', 'hunter', 'peddler', 'novice', 'farmer'];
    const entries = [];
    for (let i = 0; i < size; i++) {
      entries.push(addPlayer(`u${i}`, `队员${i + 1}`, bgs[i], 0));
    }
    const members = entries.map((e) => e.p);
    formParty(members);

    // Match foe power to party so margins stay modest and every round plays out
    const foeStr = Math.round(size * 6);
    const foe = { id: 'm_p', kind: 'commission', name: '山寨重甲兵', str: foeStr, hp: foeStr, near: 0, tmp: true, x: members[0].x, y: members[0].y };

    // Use balanced dice (nat 11 vs nat 10) so |score| stays below 25 and all totalRounds play
    const res = withRandom([0.52, 0.48, 0.2, 0.1, 0.0], () => game.fight(members[0], 'monster', foe));
    const expectedRounds = Math.max(3, size);
    assert.equal(res.rounds.length, expectedRounds);
    assert.equal(res.delay, 0);

    // Verify rotation order: 0, 1, ..., size-1, (0 for size===2)
    for (let r = 0; r < expectedRounds; r++) {
      assert.equal(res.rounds[r].actor, members[r % size].name);
      assert.equal(res.rounds[r].allies.length, size);
    }

    // Verify every participant received byte-for-byte identical battle packet
    const packets = entries.map((e) => e.frames.find((f) => f.t === 'battle'));
    for (let i = 0; i < size; i++) {
      assert.ok(packets[i], `member ${i + 1} should receive battle packet`);
      assert.deepEqual(packets[i], packets[0], `member ${i + 1} battle packet must match leader`);
    }
  });
}

test('Downed ally is skipped and substituted by next living member in turn rotation', () => {
  const { game, addPlayer, formParty } = freshEnv();
  const a = addPlayer('a', '队长甲', 'squire', 0);
  const b = addPlayer('b', '脆皮乙', 'farmer', 0);
  const c = addPlayer('c', '猎手丙', 'hunter', 0);
  formParty([a.p, b.p, c.p]);

  // Give B very low HP so B drops in round 1
  b.p.hp = 1;
  a.p.hp = 100;
  c.p.hp = 100;
  const foe = { id: 'm_sub', kind: 'commission', name: '暴怒巨熊', str: 18, hp: 18, near: 0, tmp: true, x: a.p.x, y: a.p.y };

  // Round 1: player rolls 2 (0.06), enemy rolls 15 (0.72) -> margin < 0 so B takes damage and drops to <= 0.
  // Round 2: candidate B is down -> substitutes C!
  // Round 3: candidate C acts.
  const res = withRandom([
    0.06, 0.72, 0.5, 0.5, 0.5, 0.0, // round 1 (loss, damages all -> B drops)
    0.6, 0.4, 0.0, 0.0, 0.0,        // round 2 (B skipped -> C acts)
    0.6, 0.4, 0.0, 0.0, 0.0,        // round 3 (C acts)
  ], () => game.fight(a.p, 'monster', foe));

  assert.equal(res.rounds[0].actor, '队长甲');
  assert.equal(res.rounds[0].allies[1].hp, 0, 'B should drop in round 1');
  assert.equal(res.rounds[1].actor, '猎手丙', 'downed B must be substituted by living C');
  assert.equal(res.rounds[1].allies[1].damage, 0, 'downed B must not take further damage');
});

test('Casualty death during cmdPartyFight synchronously triggers detachParty and cancels team job', () => {
  const { w, game, addPlayer, formParty } = freshEnv();
  const a = addPlayer('lead', '老兵甲', 'squire', 0);
  const b = addPlayer('mate', '新兵乙', 'hunter', 0);
  // Move bornT past 30-day protection so knockout can kill when random < DEATH_P
  a.p.bornT = w.st.time - 40 * D.MIN_PER_DAY;
  b.p.bornT = w.st.time - 40 * D.MIN_PER_DAY;

  const team = formParty([a.p, b.p]);
  game.cmdPartyAccept(a.p, '1'); // 暮色巡防: 2 players, any bg, local combat
  assert.ok(team.job, 'party job should be active');

  // Set B to 1 HP and force disastrous rolls + 0.0 death roll so B dies synchronously in fight()
  b.p.hp = 1;
  a.p.hp = 100;
  withRandom([
    0.0, 0.99, 0.9, 0.9, 0.9, // round 1 terrible defeat
    0.0, 0.99, 0.9, 0.9, 0.9, // round 2 terrible defeat
    0.0, 0.99, 0.9, 0.9, 0.9, // round 3 terrible defeat
    0.0, 0.0, 0.0,            // knockout death roll -> 0 < chance -> die() -> detachParty()
  ], () => {
    game.cmdPartyFight(a.p);
  });

  assert.ok(b.p.dead, 'B should die synchronously during combat resolution');
  assert.equal(team.job, null, 'detachParty must synchronously cancel team.job in same frame');
  assert.equal(game.partyOf(a.p), undefined, '2-player party dissolves when member dies');
  assert.equal(w.st.parties[team.id], undefined);
});

test('Skill check sends {t:"roll"} to all recipients and tavern gamble emits tie:true on draw', () => {
  const { w, game, addPlayer, formParty } = freshEnv();
  const innSid = w.geo.settlements.find((s) => {
    const S = w.st.settlements[s.id];
    return S && S.npcs.some((n) => w.st.npcs[n]?.role === 'innkeeper');
  }).id;
  const a = addPlayer('r1', '说客甲', 'peddler', innSid);
  const b = addPlayer('r2', '同行乙', 'farmer', innSid);
  formParty([a.p, b.p]);

  const chk = withRandom([0.75], () => game.check(a.p, 3, 15, '谈判检定', [a.p.uid, b.p.uid]));
  assert.equal(chk.nat, 16);
  assert.equal(chk.total, 19);
  assert.equal(chk.ok, true);

  const rollA = a.frames.find((f) => f.t === 'roll' && f.label === '谈判检定');
  const rollB = b.frames.find((f) => f.t === 'roll' && f.label === '谈判检定');
  assert.ok(rollA && rollB);
  assert.deepEqual(rollA, rollB);
  assert.equal(rollA.nat, 16);
  assert.equal(rollA.bonus, 3);
  assert.equal(rollA.dc, 15);
  assert.equal(rollA.ok, true);

  // Tavern dice gamble tie
  a.p.gold = 50;
  const beforeGold = a.p.gold;
  withRandom([0.5, 0.5], () => {
    game.cmdGamble(a.p, '5');
  });
  const gambleRoll = a.frames.find((f) => f.t === 'roll' && f.label === '酒馆骰戏');
  assert.ok(gambleRoll, 'cmdGamble should emit {t:"roll"}');
  assert.equal(gambleRoll.nat, gambleRoll.dc);
  assert.equal(gambleRoll.tie, true);
  assert.equal(gambleRoll.ok, false);
  assert.equal(a.p.gold, beforeGold, 'tie must refund bet');
});
