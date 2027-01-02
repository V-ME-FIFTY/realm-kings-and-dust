'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LocalStore } = require('../src/store');
const { World } = require('../src/sim');
const { Game } = require('../src/game');
const { Narrator } = require('../src/narrator');

let baseWorld;
function freshEnv(savedWorld, store = { savePlayer: async () => {} }) {
  baseWorld ??= World.create(20270202);
  const w = World.load(structuredClone(savedWorld ?? baseWorld.st));
  const nar = new Narrator();
  nar.apiKey = null;
  const game = new Game(w, store, nar);
  game.wildEncounters = () => {}; // Keep the walk to the first portal deterministic.
  const edge = w.geo.edges.find(e => w.st.settlements[e.a] && w.st.settlements[e.b] && e.path.length >= 4);
  const from = w.sGeo(edge.a), to = w.sGeo(edge.b);
  const frames = new Map();

  function player(name, place) {
    const p = game.newPlayer('private-id-' + name, name, 'hunter');
    return Object.assign(p, { x: place.x, y: place.y, sid: place.id, home: place.id, visited: [place.id] });
  }
  async function join(p) {
    const inbox = [];
    frames.set(p, inbox);
    await game.join(p.uid, { readyState: 1, send: raw => inbox.push(JSON.parse(raw)) }, p);
    return p;
  }
  const latest = (p, type) => frames.get(p).findLast(f => f.t === type);
  const state = p => latest(p, 'state').p;
  return { w, game, from, to, player, join, latest, state };
}

async function befriend(game, a, b) {
  await game.command(a, '加好友 ' + b.name);
  await game.command(b, '接受好友 ' + a.name);
}

function provisions(p) {
  return { hp: p.hp, hunger: p.hunger, fatigue: p.fatigue, goods: { ...p.goods }, tiles: p.stats.tiles };
}

test('好友申请须经同意，重复、拒绝、过期和申请人下线均不能授予传送权限', async t => {
  const { game, from, to, player, join, state } = freshEnv();
  const a = await join(player('青鸦', from));
  const b = await join(player('暮星', to));
  await game.command(a, '加好友 青鸦');
  assert.deepEqual(state(a).friendsInfo.requests, []);
  await game.command(a, '加好友 暮星');
  await game.command(a, '加好友 暮星');
  assert.deepEqual(state(b).friendsInfo.requests.map(r => r.from), [a.name]);
  assert.deepEqual(state(a).friendsInfo.pendingSent, [b.name]);
  assert.doesNotMatch(JSON.stringify(state(b).friendsInfo), /private-id-/);
  await game.command(a, '传送好友 暮星');
  assert.equal(a.sid, from.id);
  await game.command(b, '拒绝好友 青鸦');
  assert.deepEqual(state(a).friendsInfo.pendingSent, []);
  assert.deepEqual(state(b).friendsInfo.requests, []);
  await game.command(a, '加好友 暮星');
  await game.leave(a.uid, game.socks.get(a.uid));
  assert.deepEqual(state(b).friendsInfo.requests, []);
  await join(a);
  await game.command(b, '接受好友 青鸦');
  assert.deepEqual(state(b).friendsInfo.list, []);
  await game.command(b, '加好友 青鸦');
  const later = Date.now() + 181000;
  t.mock.method(Date, 'now', () => later);
  await game.command(a, '接受好友 暮星');
  assert.deepEqual(state(a).friendsInfo.list, []);
  assert.deepEqual(state(a).friendsInfo.requests, []);
});

test('好友传送免费，按好友当前位置抵达并点亮当地法阵，组队时仅本人传送', async () => {
  const { w, game, from, to, player, join, latest, state } = freshEnv();
  const a = await join(player('青鸦', from));
  const b = await join(player('暮星', to));
  const mate = await join(player('晴空', from));
  await game.command(a, '邀请组队 晴空');
  await game.command(mate, '接受组队');
  assert.ok(game.party(a).includes(mate));
  await befriend(game, a, b);
  assert.equal(state(a).friendsInfo.list[0].canTeleport, true);
  assert.equal(state(b).friendsInfo.list[0].name, a.name);
  assert.doesNotMatch(JSON.stringify(state(a).friendsInfo), /private-id-/);
  const time = w.st.time, pack = provisions(a);
  a.gold = 0;
  await game.command(a, '传送好友 暮星');
  assert.deepEqual([a.x, a.y, a.sid], [b.x, b.y, to.id]);
  assert.ok(state(a).visited.includes(to.id));
  assert.equal(state(b).friendsInfo.list[0].here, true);
  assert.equal(state(a).friendsInfo.list[0].canTeleport, false);
  assert.equal(mate.sid, from.id);
  assert.ok(!mate.visited.includes(to.id));

  await game.command(b, '估程 ' + from.name);
  const tile = latest(b, 'route').path.find(i => {
    const { x, y } = w.xy(i);
    return w.passable(x, y) && w.sAt(x, y) == null;
  });
  game.moveTo(b, tile, true);
  await game.command(a, '传送好友 暮星');
  assert.deepEqual([a.x, a.y, a.sid], [b.x, b.y, null]);
  assert.equal(a.gold, 0);
  assert.deepEqual(provisions(a), pack);
  assert.equal(w.st.time, time);
});

test('家族继承保留点亮的法阵，好友列表和传送目标同步更新为继承人', async () => {
  const { w, game, from, to, player, join, state } = freshEnv();
  const a = await join(player('青鸦', from));
  const b = await join(player('暮星', to));
  await befriend(game, a, b);
  await game.command(a, '去 ' + to.name);
  const unlocked = [...a.visited];
  w.st.settlements[from.id].siege = null;
  a.estate = { home: from.id };
  game.makeHeir(a, '白鸦', 'hunter');
  await game.join(a.uid, game.socks.get(a.uid), a);
  assert.equal(a.sid, from.id);
  assert.deepEqual(state(a).visited, unlocked);
  assert.equal(state(b).friendsInfo.list[0].name, '白鸦');
  await game.command(b, '传送好友 青鸦');
  assert.equal(b.sid, to.id);
  await game.command(b, '传送好友 白鸦');
  assert.equal(b.sid, from.id);
});

test('世界和角色重新加载保留好友与到访记录，离线删除后双向失效', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'realm-teleport-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const store = new LocalStore(dir);
  const { w, game, from, to, player, join } = freshEnv(undefined, store);
  const a = await join(player('青鸦', from));
  const b = await join(player('暮星', to));
  await befriend(game, a, b);
  await game.command(a, '去 ' + to.name);
  await game.command(a, '去 ' + from.name);
  await game.leave(a.uid, game.socks.get(a.uid));
  await game.leave(b.uid, game.socks.get(b.uid));
  await store.saveWorld(w.st);
  const next = freshEnv(await store.loadWorld(), store);
  const restored = await next.join(await store.loadPlayer(a.uid));
  assert.equal(next.state(restored).friendsInfo.list[0].online, false);
  assert.ok(next.state(restored).portalCosts[to.id] > 0);
  await next.game.command(restored, '传送好友 暮星');
  assert.equal(restored.sid, from.id);
  await next.game.command(restored, '删好友 暮星');
  const other = await next.join(await store.loadPlayer(b.uid));
  assert.deepEqual(next.state(other).friendsInfo.list, []);
  assert.deepEqual(next.state(restored).friendsInfo.list, []);
  await next.game.command(other, '传送好友 青鸦');
  assert.equal(other.sid, to.id);
});

test('旧存档的可见地点和估程不解锁法阵，抵达后按报价扣款且不消耗行程资源', async () => {
  const { w, game, from, to, player, join, latest, state } = freshEnv();
  const p = player('行脚商', from);
  delete p.visited;
  p.rep.s[to.id] = 5; // Reputation and shared map knowledge are not proof of a visit.
  game.reveal(p, to.x, to.y, 1);
  await join(p);
  p.gold = 100;
  await game.command(p, '估程 ' + to.name);
  assert.equal(latest(p, 'route').visited, false);
  assert.equal(latest(p, 'route').canTeleport, false);
  await game.command(p, '传送 ' + to.name);
  assert.deepEqual(state(p).visited, [from.id]);
  assert.equal(state(p).portalCosts[to.id], undefined);
  assert.equal(p.sid, from.id);
  assert.equal(p.gold, 100);
  await game.command(p, '去 ' + to.name);
  assert.equal(p.sid, to.id);
  assert.ok(state(p).visited.includes(to.id));
  await game.command(p, '估程 @' + from.x + ',' + from.y);
  const quote = latest(p, 'route');
  assert.equal(quote.visited, true);
  assert.equal(quote.canTeleport, true);
  assert.ok(quote.teleportCost > 0);
  assert.equal(quote.teleportCost, state(p).portalCosts[from.id]);
  const time = w.st.time, pack = provisions(p);
  p.gold = quote.teleportCost - 0.01;
  await game.command(p, '估程 ' + from.name);
  assert.equal(latest(p, 'route').canAffordTeleport, false);
  await game.command(p, '传送 ' + from.name);
  assert.equal(p.sid, to.id);
  assert.equal(p.gold, quote.teleportCost - 0.01);
  p.gold = quote.teleportCost + 100;
  await game.command(p, '传送 ' + from.name.slice(0, -1));
  assert.equal(p.sid, to.id, 'a partial place name must not trigger a purchase');
  assert.equal(p.gold, quote.teleportCost + 100);
  await game.command(p, '传送 ' + from.name);
  assert.equal(p.sid, from.id);
  assert.equal(p.gold, 100);
  await game.command(p, '传送 ' + from.name);
  assert.equal(p.gold, 100, 'repeating the command at the destination must not charge again');
  assert.deepEqual(provisions(p), pack);
  assert.equal(w.st.time, time);
});

test('战斗、护送、昏迷、遗迹和服役中均不能借传送脱身，失败不扣款', async () => {
  const { game, from, to, player, join } = freshEnv();
  const a = await join(player('青鸦', from));
  const b = await join(player('暮星', to));
  await befriend(game, a, b);
  a.gold = 100;
  a.visited.push(to.id);
  const blocks = {
    enc: { kind: 'gang', id: 'g_test', opts: ['战斗', '逃跑'] },
    escort: 'caravan_test',
    busy: { kind: 'ko', label: '昏迷' },
    delve: { sid: a.sid },
    service: { kind: 'army' },
  };
  for (const [key, value] of Object.entries(blocks)) {
    a[key] = value;
    for (const cmd of ['传送 ' + to.name, '传送好友 暮星']) {
      await game.command(a, cmd);
      assert.deepEqual([a.x, a.y, a.sid, a.gold], [from.x, from.y, from.id, 100], key + ': ' + cmd);
    }
    a[key] = null;
  }
  b.delve = { sid: b.sid };
  await game.command(a, '传送好友 暮星');
  assert.equal(a.sid, from.id);
});
