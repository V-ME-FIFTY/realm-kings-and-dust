'use strict';

// Only the party on this route pays for the journey. The shared world, timers and
// other players never advance while we walk a path or calculate an estimate.
const D = require('./data');
const WG = require('./worldgen');

const RATIONS = { meat: 45, fish: 40, grain: 35 };
const foods = Object.keys(RATIONS);

function takeRation(p) {
  const key = foods.find((k) => p.goods[k] > 0);
  if (!key) return null;
  p.goods[key]--;
  p.hunger = Math.max(0, p.hunger - RATIONS[key]);
  return key;
}

function plan(game, p, arg) {
  const w = game.w;
  const route = { sx: p.x, sy: p.y, x: null, y: null };
  const xy = arg.match(/^@?(\d+)\s*[,，]\s*(\d+)$/);
  if (xy) {
    route.x = +xy[1]; route.y = +xy[2];
    if (!WG.inb(route.x, route.y)) return { ...route, error: '那里超出了已知世界。' };
    const sid = w.sAt(route.x, route.y);
    route.dest = sid != null ? w.sName(sid) : `(${route.x},${route.y})`;
  } else {
    const s = game.findSettlement(arg);
    if (!s) return { ...route, error: arg ? `没听说过“${arg}”这个地方。` : '输入“去 地名”，也可在地图上选定目的地。' };
    route.x = s.x; route.y = s.y; route.dest = s.name;
  }
  const start = w.tileIdx(p.x, p.y), end = w.tileIdx(route.x, route.y);
  if (start === end) return { ...route, error: '你已经在这里了。' };
  if (w.passable(route.x, route.y)) route.path = WG.astar(start, end, (i) => game.tileMinutes(p, i) / 60);
  if (!route.path) return { ...route, error: '找不到可以通行的路线（可能隔着海或雪山）。' };
  route.steps = route.path.length - 1;
  return route;
}

// Preview uses the same reducer on a private copy. Eating can lighten a pack,
// and exhaustion can slow the next step, so a distance multiplier is insufficient.
function costs() { return { hunger: 0, fatigue: 0, rations: 0, damage: 0 }; }

function charge(game, p, tile, total, prepaid = 0) {
  const hours = Math.max(0, game.tileMinutes(p, tile) - prepaid) / 60;
  const rate = 2 * (game.race(p).hunger || 1);
  const hunger = rate * hours;
  const fatigue = 2.2 * hours + (game.w.geo.biome[tile] === 'B' ? 3 : 0);
  total.hunger += hunger;
  total.fatigue += fatigue;
  p.hunger += hunger;
  p.fatigue = Math.min(100, p.fatigue + fatigue);
  // On the road only use packed rations. Never silently buy a meal in passing.
  if (p.hunger >= 75 && takeRation(p)) total.rations++;
  if (p.hunger > 100) {
    const damage = (p.hunger - 100) / rate * 1.5;
    p.hp -= damage;
    total.damage += damage;
    p.hunger = 100;
  }
}

function estimate(game, p, arg) {
  const route = plan(game, p, arg);
  if (route.error) return route;
  const traveler = { ...p, goods: { ...p.goods } };
  const total = costs();
  for (const tile of route.path.slice(1)) charge(game, traveler, tile, total);
  return { ...route, hunger: Math.round(total.hunger), fatigue: Math.round(total.fatigue), rations: total.rations, danger: total.damage > 0 };
}

function report(game, p, steps, total) {
  if (!steps) return;
  const lines = [`行进 ${steps} 里格`, `饥饿 +${Math.round(total.hunger)}`, `疲劳 +${Math.round(total.fatigue)}`];
  if (total.rations) lines.push(`吃掉口粮 ${total.rations} 份`);
  if (total.damage) lines.push(`缺粮扣除生命 ${D.r2(total.damage)}`);
  game.msg(p.uid, total.damage ? 'bad' : 'sys', lines.join(' · '));
}

function travelNow(game, p, route) {
  const w = game.w;
  const group = game.party(p);
  const totals = group.map(costs);
  const start = route.i;
  if (start < route.path.length - 1) {
    for (const other of game.playersAt(p.x, p.y, p.uid)) {
      if (group.includes(other)) continue;
      if (other.leader === p.uid) {
        game.msg(p.uid, 'sys', `${other.name}（${game.partyBlock(other) || '未就绪'}）未能随行，可稍后“会合”。`);
        game.msg(other.uid, 'sys', `队长${p.name}已出发，待你准备好后可输入“会合”。`);
      } else game.msg(other.uid, 'sys', `${p.name}${group.length > 1 ? '一行' : ''}动身前往${route.label}。`);
    }
  }
  p.travel = route;
  while (route.i < route.path.length - 1) {
    const next = route.path[route.i + 1];
    const { x, y } = w.xy(next);
    // Also validate saved routes when resuming after a world/terrain change.
    if (!Number.isInteger(next) || !w.passable(x, y) || Math.max(Math.abs(x - p.x), Math.abs(y - p.y)) !== 1) {
      p.travel = null;
      game.msg(p.uid, 'err', '前路已断，请在地图上重新选路。');
      break;
    }
    // Old saves may already have spent part of a step in real time.
    group.forEach((m, i) => charge(game, m, next, totals[i], m === p ? route.acc || 0 : 0));
    route.acc = 0;
    route.i++;
    const fainted = group.filter((m) => m.hp <= 0);
    game.moveTo(p, next, fainted.length > 0, group);
    if (fainted.length) {
      for (const m of fainted) game.knockout(m, '你饿得昏倒在路边。', null, 'hunger');
      for (const m of group) if (!m.dead && !m.busy) game.msg(m.uid, 'bad', '有人饿得倒下了，队伍停下脚步。');
      break;
    }
    if (p.enc) {
      // A single gang should not demand another toll on the very next tile.
      (route.passed ||= []).push(p.enc.id);
      if (route.i < route.path.length - 1) game.msg(p.uid, 'sys', `行程暂停。脱险后可“继续赶路”前往${route.label}，或输入“停”取消路线。`);
      break;
    }
    if (!p.travel || group.some((m) => m.dead || m.busy || m.enc)) break;
  }
  group.forEach((m, i) => report(game, m, route.i - start, totals[i]));
  if (p.travel && !p.enc && route.i === route.path.length - 1) game.arrive(p, group);
  // One snapshot per follower, not one per tile. The initiating command sends
  // the leader's final state as usual.
  for (const m of group) if (m !== p) game.sendState(m);
}

// Immediately resolve a caravan escort along its remaining path without advancing the world clock.
// Uses per-caravan and per-player re-entrancy guards so repeated ticks or hook re-entry never double-pay.
function escortNow(game, p) {
  const w = game.w;
  const cid = p.escort;
  if (!cid || p._escortSettling === cid) return;
  const c = w.st.caravans[cid];
  if (!c || c._settled) {
    p.escort = null;
    p.contracts = (p.contracts || []).filter((qid) => w.st.contracts[qid]?.caravan !== cid);
    if (!c) game.msg(p.uid, 'sys', '这支商队已经不见了踪影，护送随之结束。');
    game.sendState(p);
    return;
  }
  if (c._resolving) return;
  const escorts = [...game.players.values()].filter((m) => m.escort === cid && !m.dead && !m.busy && m._escortSettling !== cid);
  if (!escorts.includes(p) && !p.dead && !p.busy) escorts.unshift(p);
  if (!escorts.length) return;

  c._resolving = true;
  for (const m of escorts) m._escortSettling = cid;
  try {
    if (c.state === 'loading') {
      c.state = 'road';
      for (const m of escorts) {
        game.msg(m.uid, 'sys', `${c.master}的商队装好了货，你随队启程前往${w.sName(c.to)}。`);
      }
    }
    if (!Array.isArray(c.path) || !c.path.length) {
      const r = w.route(c.from, c.to);
      c.path = r ? r.tiles : [w.tileIdx(c.x, c.y)];
      c.pi = 0;
    }
    c.pi = Math.max(0, Math.min(c.pi || 0, c.path.length - 1));
    const startPi = c.pi;
    const totals = escorts.map(costs);
    const ambushed = new Set();

    while (c.pi < c.path.length - 1) {
      if (!escorts.some((m) => m.escort === cid && !m.dead && !m.busy)) break;
      c.pi++;
      c.prog = 0;
      const tile = c.path[c.pi];
      const { x, y } = w.xy(tile);
      c.x = x;
      c.y = y;
      const sid = w.sAt(x, y);
      const b = w.biomeAt(x, y);
      escorts.forEach((m, i) => {
        if (m.escort !== cid || m.dead || m.busy) return;
        charge(game, m, tile, totals[i]);
        m.x = x;
        m.y = y;
        m.sid = sid;
        m.stats.tiles++;
        m._dirty = true;
        game.reveal(m, x, y, (b === 'H' || b === 'M') ? 3 : 2);
        if (m.hp <= 0) {
          m.escort = null;
          m.contracts = (m.contracts || []).filter((qid) => w.st.contracts[qid]?.caravan !== cid);
          game.knockout(m, '你在护送途中饿得昏倒在路边。', null, 'hunger');
        }
      });
      if (!escorts.some((m) => m.escort === cid && !m.dead && !m.busy)) break;

      for (const gid of Object.keys(w.st.gangs)) {
        const g = w.st.gangs[gid];
        if (!g || g.men < 4 || ambushed.has(gid)) continue;
        if (Math.max(Math.abs(g.x - c.x), Math.abs(g.y - c.y)) <= 1 && Math.random() < 0.3) {
          ambushed.add(gid);
          w.ambushCaravan(g, c);
          break;
        }
      }
      if (!w.st.caravans[cid]) break;
      for (const m of escorts) {
        if (m.escort === cid && (m.dead || m.busy?.kind === 'ko')) {
          m.escort = null;
          m.contracts = (m.contracts || []).filter((qid) => w.st.contracts[qid]?.caravan !== cid);
        }
      }
    }

    const steps = c.pi - startPi;
    escorts.forEach((m, i) => report(game, m, steps, totals[i]));

    if (w.st.caravans[cid] && !c._settled && c.pi >= c.path.length - 1) {
      c._settled = true;
      const dest = w.sGeo(c.to);
      if (dest) { c.x = dest.x; c.y = dest.y; }
      w.caravanArrive(c);
      // Fallback cleanup if destination settlement no longer existed in world state.
      for (const m of escorts) {
        if (m.escort === cid) {
          m.escort = null;
          m.contracts = (m.contracts || []).filter((qid) => w.st.contracts[qid]?.caravan !== cid);
        }
      }
    }
    for (const m of escorts) game.sendState(m);
  } finally {
    delete c._resolving;
    for (const m of escorts) delete m._escortSettling;
  }
}

module.exports = { takeRation, plan, estimate, travelNow, escortNow };
