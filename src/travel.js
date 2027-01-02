'use strict';

// Only the party on this route pays for the journey. The shared world, timers and
// other players never advance while we walk a path, calculate an estimate, or teleport.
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

function countRations(p) {
  return foods.reduce((sum, k) => sum + Math.max(0, Math.floor(p?.goods?.[k] || 0)), 0);
}

// ------------------------------------------------------------------ visited places & teleportation circle
function ensureVisited(game, p) {
  if (Array.isArray(p.visited)) return p.visited;
  // Legacy saves: owning property required a visit. Reputation, fiefs and map
  // visibility can all be granted remotely and cannot prove a visit.
  const ids = [p.home, p.sid, ...Object.keys(p.estates || {}).map(Number)];
  p.visited = [...new Set(ids.filter((id) => Number.isInteger(id) && game.w.sGeo(id)))].sort((a, b) => a - b);
  p._dirty = true;
  return p.visited;
}

function markVisited(game, p, sid, { notify = false } = {}) {
  if (!Number.isInteger(sid) || !game.w.sGeo(sid)) return false;
  const list = ensureVisited(game, p);
  if (list.includes(sid)) return false;
  list.push(sid);
  list.sort((a, b) => a - b);
  p._dirty = true;
  if (notify && p._online && !p.dead) {
    const name = game.w.sName(sid);
    game.msg(p.uid, 'good', `✦ 已点亮【${name}】的传送法阵！日后可花银钱直接“传送 ${name}”。`);
  }
  return true;
}

function teleportCost(game, p, destSid) {
  const s = game.w.sGeo(destSid);
  if (!s) return null;
  if (p.x === s.x && p.y === s.y) return 0;
  const dist = Math.max(1, Math.round(Math.hypot(s.x - p.x, s.y - p.y)));
  let fee = 4 + Math.round(dist * 0.4);
  if (s.type === 'ruin') fee += 6;
  if (p.sid == null) fee += 3;
  return Math.max(5, Math.min(60, fee));
}

function portalCostsMap(game, p) {
  const visited = ensureVisited(game, p);
  const costs = {};
  for (const sid of visited) {
    const c = teleportCost(game, p, sid);
    if (c != null) costs[sid] = c;
  }
  return costs;
}

function teleportBlockReason(game, p) {
  if (p.dead || p.hp <= 0) return '倒下时无法传送。';
  if (p.enc || game.encounterView?.(p)) return '战斗遭遇中无法开启传送法阵。';
  if (p.delve) return '你还在遗迹深处，需先“撤离”才能使用传送法阵。';
  if (p.service) return '你正在服役，不能擅离职守。（“退伍”）';
  if (p.escort) return '你正在护送商队。（“放弃”委托才能离开）';
  if (p.busy) return p.busy.kind === 'ko' ? '你还昏迷着……' : `你正在${p.busy.label}。（输入“停”中断）`;
  return '';
}

function finishTeleportMove(game, p, destination, message, friend = null) {
  for (const other of game.playersAt(p.x, p.y, p.uid)) {
    game.msg(other.uid, 'sys', `${p.name}借法阵离开了。${other.leader === p.uid ? '可输入“会合”前往队长身边。' : ''}`);
  }
  p.travel = null;
  // Reuse normal arrival checks and quest triggers, without walking, ambushes
  // or pulling along followers who have not unlocked this destination.
  game.moveTo(p, game.w.tileIdx(destination.x, destination.y), true, [p], { teleport: true });
  game.msg(p.uid, 'good', message);
  for (const other of game.playersAt(p.x, p.y, p.uid)) {
    if (other === friend) {
      game.msg(other.uid, 'good', `✦ 好友 ${p.name} 传送到了你身边！`);
      game.sendState(other);
    } else {
      game.msg(other.uid, 'sys', `一道微光闪过，${p.name}出现在这里。`);
    }
  }
  if (!p.dead && !p.busy) game.cmdLook(p, true);
}

function teleportToSettlement(game, p, arg) {
  const block = teleportBlockReason(game, p);
  if (block) return game.msg(p.uid, 'err', block);

  const visited = ensureVisited(game, p);
  const query = String(arg || '').trim();
  if (!query) {
    const rows = visited
      .filter((sid) => sid !== p.sid)
      .map((sid) => {
        const s = game.w.sGeo(sid);
        const cost = teleportCost(game, p, sid);
        return { s, cost };
      })
      .filter((x) => x.s && x.cost != null)
      .sort((a, b) => a.cost - b.cost);
    const friendLines = game.onlineTeleportableFriends(p);
    const lines = ['【传送法阵】仅传送本人，不消耗口粮，不增加饥饿和疲劳。'];
    if (rows.length) {
      lines.push('已点亮的地点：');
      for (const { s, cost } of rows.slice(0, 14)) {
        lines.push(`· ${s.name}（${D.SETTLEMENT_TYPES[s.type]?.name || '地点'}）—— ${D.money(cost)}（输入“传送 ${s.name}”）`);
      }
      if (rows.length > 14) lines.push(`……另有 ${rows.length - 14} 处已点亮地点，可在「传送法阵」中筛选。`);
    } else {
      lines.push('你尚未点亮其他地点的传送法阵。先赶路抵达新城镇即可点亮当地法阵。');
    }
    if (friendLines.length) {
      lines.push('\n可免费传送的好友：');
      for (const f of friendLines.slice(0, 8)) {
        lines.push(`· ${f.name}（位于 ${f.place}）—— 免费（输入“传送好友 ${f.name}”）`);
      }
    }
    lines.push('用法：传送 <已到过的地名> / 传送好友 <好友名>');
    return game.msg(p.uid, 'sys', lines.join('\n'));
  }

  // Paid commands never select a partial match or silently substitute a player.
  const s = game.w.geo.settlements.find((place) => place.name === query);
  if (!s) return game.msg(p.uid, 'err', '请输入已到过的完整地名。输入“传送”查看已点亮地点，或用“传送好友 <名字>”前往好友身边。');
  if (p.x === s.x && p.y === s.y) return game.msg(p.uid, 'sys', `你已经身处${s.name}了。`);
  if (!visited.includes(s.id)) {
    return game.msg(p.uid, 'err', `你尚未亲身到过${s.name}，无法启动当地传送法阵。（先输入“去 ${s.name}”抵达一次即可点亮）`);
  }

  const cost = teleportCost(game, p, s.id);
  if (D.r2(p.gold) < cost) {
    return game.msg(p.uid, 'err', `启动前往${s.name}的传送法阵需要 ${D.money(cost)}，你钱囊里只有 ${D.money(p.gold)}。`);
  }

  p.gold = D.r2(p.gold - cost);
  const hereS = game.S(p);
  if (hereS) hereS.wealth += D.r2(cost * 0.5);

  finishTeleportMove(game, p, s, `✦ 你支付 ${D.money(cost)} 启动传送法阵，瞬息抵达【${s.name}】！`);
}

function teleportToFriend(game, p, target) {
  const block = teleportBlockReason(game, p);
  if (block) return game.msg(p.uid, 'err', block);
  if (!target?._online || target.dead || game.players.get(target.uid) !== target) {
    return game.msg(p.uid, 'err', '这位好友当前不在线或已倒下，无法传送。');
  }
  if (!game.isFriend(p.uid, target.uid)) {
    return game.msg(p.uid, 'err', `${target.name} 还不是你的好友。（输入“加好友 ${target.name}”）`);
  }
  if (target.delve) return game.msg(p.uid, 'err', `好友 ${target.name} 正身处遗迹深处，待其撤离后再传送。`);
  if (!game.w.passable(target.x, target.y) && game.w.sAt(target.x, target.y) == null) {
    return game.msg(p.uid, 'err', `好友 ${target.name} 所在位置当前无法落脚。`);
  }
  if (p.x === target.x && p.y === target.y) return game.msg(p.uid, 'sys', `你已经在好友 ${target.name} 身边了。`);

  finishTeleportMove(game, p, target, `✦ 你免费传送至好友 ${target.name} 身边（${game.place(target)}）！`, target);
}

// ------------------------------------------------------------------ walking plan, estimate & instant journey
function plan(game, p, arg) {
  const w = game.w;
  const route = { sx: p.x, sy: p.y, x: null, y: null, sid: null };
  const xy = arg.match(/^@?(\d+)\s*[,，]\s*(\d+)$/);
  if (xy) {
    route.x = +xy[1]; route.y = +xy[2];
    if (!WG.inb(route.x, route.y)) return { ...route, error: '那里超出了已知世界。' };
    const sid = w.sAt(route.x, route.y);
    route.sid = sid;
    route.dest = sid != null ? w.sName(sid) : `(${route.x},${route.y})`;
  } else {
    const s = game.findSettlement(arg);
    if (!s) {
      // Allow walking to an online friend by name when no settlement matches.
      const friend = arg && game.findFriendOnline ? game.findFriendOnline(p, arg) : null;
      if (friend && !friend.delve) {
        route.x = friend.x; route.y = friend.y; route.sid = w.sAt(friend.x, friend.y);
        route.dest = game.place(friend);
        route.friendName = friend.name;
      } else {
        return { ...route, error: arg ? `没听说过“${arg}”这个地方。` : '输入“去 地名”，也可在地图上选定目的地。' };
      }
    } else {
      route.x = s.x; route.y = s.y; route.sid = s.id; route.dest = s.name;
    }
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
  const visitedList = ensureVisited(game, p);
  const sid = route.sid;
  const visited = sid != null && visitedList.includes(sid);
  const tpCost = visited ? teleportCost(game, p, sid) : null;
  const tpBlock = teleportBlockReason(game, p);
  const canAffordTeleport = tpCost != null && D.r2(p.gold) >= tpCost;
  const tpMeta = {
    sid,
    visited,
    canTeleport: canAffordTeleport && tpCost > 0 && !tpBlock,
    teleportCost: tpCost,
    teleportCostText: tpCost != null ? D.money(tpCost) : null,
    canAffordTeleport,
    teleportBlock: tpBlock || null,
  };
  if (route.error) return { ...route, ...tpMeta };

  const traveler = { ...p, goods: { ...p.goods } };
  const total = costs();
  let roadSteps = 0;
  for (const tile of route.path.slice(1)) {
    if (game.w.geo.road[tile]) roadSteps++;
    charge(game, traveler, tile, total);
  }
  const group = game.party ? game.party(p) : [p];
  return {
    ...route,
    ...tpMeta,
    hunger: Math.round(total.hunger),
    fatigue: Math.round(total.fatigue),
    rations: total.rations,
    haveRations: countRations(p),
    roadSteps,
    wildSteps: Math.max(0, route.steps - roadSteps),
    overweight: game.load(p) > game.carryCap(p),
    exhausted: p.fatigue > 85,
    mount: p.equip?.mount ? D.ITEMS[p.equip.mount]?.name || null : null,
    partyCount: group.length,
    danger: total.damage > 0,
  };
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
        if (sid != null) markVisited(game, m, sid, { notify: false });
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

module.exports = {
  takeRation,
  countRations,
  ensureVisited,
  markVisited,
  teleportCost,
  portalCostsMap,
  teleportBlockReason,
  teleportToSettlement,
  teleportToFriend,
  plan,
  estimate,
  travelNow,
  escortNow,
};
