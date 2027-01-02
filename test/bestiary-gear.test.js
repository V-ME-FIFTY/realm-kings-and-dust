'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/data');
const { World } = require('../src/sim');
const { Game } = require('../src/game');
const { Narrator } = require('../src/narrator');
const { GUARD_FOES, BOSSES, TIER4, OCCULT } = require('../src/delve');
const { DIG_GUARDS, TIER4_GEAR, T23_GEAR } = require('../src/fortune');

let baseWorld;
function createEnv() {
  baseWorld ??= World.create(20270404);
  const w = World.load(structuredClone(baseWorld.st));
  w.st.gangs = {};
  w.st.monsters = {};
  w.st.parties = {};
  const store = { savePlayer: async () => {}, saveWorld: async () => {} };
  const game = new Game(w, store, new Narrator());

  function makePlayer(uid = 'u1', name = '测试骑士', sid = 0) {
    const p = game.newPlayer(uid, name, 'squire', 'human');
    const g = w.sGeo(sid);
    p.x = g.x;
    p.y = g.y;
    p.sid = sid;
    p.home = sid;
    p._online = true;
    const frames = [];
    game.socks.set(uid, { readyState: 1, send: (raw) => frames.push(JSON.parse(raw)) });
    game.players.set(uid, p);
    game.byName.set(p.name, uid);
    return { p, frames };
  }

  return { w, game, makePlayer };
}

test('1. Expanded monsters, items, recipes and delve/fortune pools are complete and valid', () => {
  const items = Object.entries(D.ITEMS);
  const equip = items.filter(([, v]) => v.slot);
  const consumables = items.filter(([, v]) => !v.slot);
  const bySlot = {};
  for (const [, v] of equip) bySlot[v.slot] = (bySlot[v.slot] || 0) + 1;

  assert.equal(Object.keys(D.MONSTERS).length, 30);
  assert.equal(items.length, 128);
  assert.equal(equip.length, 106);
  assert.equal(consumables.length, 22);
  assert.deepEqual(bySlot, {
    weapon: 37,
    armor: 14,
    helmet: 10,
    shield: 10,
    cloak: 9,
    mount: 9,
    relic: 17,
  });
  assert.equal(Object.keys(D.RECIPES).length, 30);

  const relicKeys = items.filter(([, v]) => v.slot === 'relic').map(([k]) => k).sort();
  assert.deepEqual([...D.RELIC_KEYS].sort(), relicKeys);

  for (const [mk, mv] of Object.entries(D.MONSTERS)) {
    assert.ok(mv.name && Array.isArray(mv.str) && mv.str.length === 2, `invalid monster ${mk}`);
    for (const bc of mv.biomes) assert.ok(D.BIOMES[bc], `unknown biome ${bc} on ${mk}`);
    for (const ik of mv.loot?.itemDrop?.pool || []) {
      assert.ok(D.ITEMS[ik], `missing itemDrop ${ik} on ${mk}`);
    }
  }

  for (const [rk, rv] of Object.entries(D.RECIPES)) {
    assert.ok(Array.isArray(rv.out) && rv.out.length > 0, `empty recipe out ${rk}`);
    for (const ik of rv.out) assert.ok(D.ITEMS[ik], `missing recipe output ${ik}`);
    for (const gk of Object.keys(rv.goods || {})) assert.ok(D.GOODS[gk], `missing recipe good ${gk}`);
  }

  assert.equal(GUARD_FOES.length, 14);
  assert.equal(Object.values(BOSSES).flat().length, 9);
  assert.equal(Object.values(DIG_GUARDS).flat().length, 9);
  for (const ik of [...TIER4, ...OCCULT, ...TIER4_GEAR, ...T23_GEAR]) {
    assert.ok(D.ITEMS[ik], `pool item ${ik} missing in D.ITEMS`);
  }
});

test('2. Shield guard, anti-poison, relic perks, shop tiers, exact unequip and legacy migration', () => {
  const { w, game, makePlayer } = createEnv();
  const { p } = makePlayer('u_mech', '铁卫');

  p.equip.weapon = 'shortsword';
  p.equip.shield = null;
  const baseCut = game.armorCut(p);
  p.equip.shield = 'steelbuckler';
  assert.ok(game.armorCut(p) < baseCut, 'shield guard + def should reduce damage multiplier');

  p.equip.armor = 'tombbronze';
  p.equip.helmet = 'armet';
  p.equip.relic = 'plaguemask';
  assert.equal(game.antiPoison(p), 0.85, 'antiPoison should cap at 0.85');

  p.equip.mount = 'mule';
  p.equip.relic = 'giantknuckle';
  assert.equal(game.carryCap(p), 14 + 32 + 10);

  p.equip.cloak = 'nightcloak';
  p.equip.relic = 'widowcoin';
  assert.ok(Math.abs(game.fortuneSneak(p) - 0.75 * 0.85) < 1e-9);

  p.equip.shield = 'shield';
  p.items = ['runeshield'];
  game.cmdUnequip(p, '圆盾');
  assert.equal(p.equip.shield, null);
  assert.ok(p.items.includes('shield'));

  const village = w.geo.settlements.find((s) => s.type === 'village' && w.st.settlements[s.id]);
  if (village) {
    p.sid = village.id;
    const list = game.shopList(p) || [];
    const keys = list.map((e) => e.k);
    assert.ok(keys.includes('mule'), 'village shop should sell T1 mule');
    assert.ok(!keys.some((k) => D.ITEMS[k].tier === 4 || D.ITEMS[k].slot === 'relic'));
  }

  delete p.smoke;
  delete p.silverOilUntil;
  delete p.poisonOilUntil;
  delete p.holyUntil;
  game.ensureLife(p);
  assert.equal(p.smoke, 0);
  assert.equal(p.silverOilUntil, 0);
  assert.equal(p.poisonOilUntil, 0);
  assert.equal(p.holyUntil, 0);
});

test('3. New consumables, combat roll tags, delve smoke stealth and monster itemDrop', () => {
  const { w, game, makePlayer } = createEnv();
  const { p, frames } = makePlayer('u_comb', '猎魔人');

  p.hp = 40;
  p.fatigue = 60;
  p.hunger = 30;
  p.heresy = 15;
  p.sick = { until: w.st.time + 2880, kind: 'poison' };
  p.equip.weapon = 'silverdirk';
  p.equip.helmet = 'nasalhelm';
  p.equip.shield = 'tombshield';
  p.equip.relic = 'gravekey';
  p.items.push('marchtea', 'silveroil', 'holywater', 'sainttears', 'smokepellet');

  game.cmdUse(p, '行军苦茶');
  assert.equal(p.fatigue, 42);
  assert.equal(p.hunger, 25);

  game.cmdUse(p, '银粉油');
  assert.ok(p.silverOilUntil > w.st.time);

  game.cmdUse(p, '圣水瓶');
  assert.ok(p.holyUntil > w.st.time);
  assert.equal(p.heresy, 11);

  game.cmdUse(p, '圣徒泪滴');
  assert.equal(p.sick, null);
  assert.equal(p.heresy, 1);
  assert.equal(p.hp, game.maxHp(p));

  const undeadFoe = { id: 'm_undead', kind: 'bonefoot', name: '枯骨步卒', undead: true, str: 8, hp: 8, tmp: true, x: p.x, y: p.y };
  frames.length = 0;
  game.fight(p, 'monster', undeadFoe, 1);
  const battleFrame = frames.find((f) => f.t === 'battle');
  assert.ok(battleFrame, 'should emit battle packet');
  const tagStr = (battleFrame.tags || []).join('|');
  assert.match(tagStr, /鼻梁盔\+1/);
  assert.match(tagStr, /守墓银盾克亡灵\+1/);
  assert.match(tagStr, /守墓铜钥克亡灵\+2/);
  assert.match(tagStr, /银油克亡灵\+3/);
  assert.match(tagStr, /圣水克亡灵\+2/);

  game.cmdUse(p, '浓烟丸');
  assert.equal(p.smoke, 1);
  const ruinId = +Object.keys(w.st.ruins)[0];
  const rg = w.sGeo(ruinId);
  p.sid = ruinId;
  p.x = rg.x;
  p.y = rg.y;
  p.delve = {
    sid: ruinId,
    depth: 1,
    max: 3,
    gold: 0,
    relics: [],
    items: [],
    light: 'torch',
    lock: false,
    room: { type: 'guard', foe: { name: '墓穴尸虫', beast: true }, text: '墓穴尸虫拦路', opts: ['战斗', '潜行', '撤离'] },
  };
  game.cmdExplore(p, '潜行');
  assert.equal(p.smoke, 0, 'smoke pellet should be consumed by delve stealth');

  const origRandom = Math.random;
  try {
    Math.random = () => 0.01;
    p.items = [];
    const lootText = game.monsterLoot(p, D.MONSTERS.wyvern);
    const pool = D.MONSTERS.wyvern.loot.itemDrop.pool;
    const got = pool.some((k) => p.items.includes(k) || Object.values(p.equip).includes(k));
    assert.ok(got, `expected wyvern itemDrop from ${pool.join(',')}, got lootText=${lootText}`);
  } finally {
    Math.random = origRandom;
  }
});

test('4. World simulation spawns all 30 monster kinds cleanly', () => {
  const { w } = createEnv();

  function findSpawnSite(kind) {
    const K = D.MONSTERS[kind];
    for (const s of w.geo.settlements) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 2) continue;
          const x = s.x + dx;
          const y = s.y + dy;
          if (w.passable(x, y) && w.sAt(x, y) == null && K.biomes.includes(w.biomeAt(x, y))) {
            return { sid: s.id, patchTile: null };
          }
        }
      }
    }
    for (const s of w.geo.settlements) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 2) continue;
          const x = s.x + dx;
          const y = s.y + dy;
          if (w.passable(x, y) && w.sAt(x, y) == null) {
            return { sid: s.id, patchTile: { x, y, bc: K.biomes[0] } };
          }
        }
      }
    }
    return null;
  }

  for (const kind of Object.keys(D.MONSTERS)) {
    const site = findSpawnSite(kind);
    assert.ok(site, `no passable tile found for ${kind}`);
    const origBiomeAt = w.biomeAt;
    try {
      if (site.patchTile) {
        w.biomeAt = (x, y) => (x === site.patchTile.x && y === site.patchTile.y ? site.patchTile.bc : origBiomeAt.call(w, x, y));
      }
      const mo = w.spawnMonster(kind, site.sid);
      assert.ok(mo && w.st.monsters[mo.id], `failed to spawn ${kind}`);
      assert.equal(mo.name, D.MONSTERS[kind].name);
      assert.ok(mo.str >= D.MONSTERS[kind].str[0] && mo.str <= D.MONSTERS[kind].str[1]);
    } finally {
      w.biomeAt = origBiomeAt;
    }
  }
});
