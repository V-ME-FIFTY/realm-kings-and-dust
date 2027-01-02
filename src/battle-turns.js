'use strict';
// Only the game server advances the combat generator. No battle, clock or
// credential gets serialized with a character or the simulated world.
const { randomUUID } = require('node:crypto');
const D = require('./data');

function enemyStrength(score) {
  return Math.max(1, 100 - 2 * Math.max(0, score));
}

function combatBag(p) {
  const counts = new Map();
  for (const k of p.items) if (D.ITEMS[k]?.battle) counts.set(k, (counts.get(k) || 0) + 1);
  return Array.from(counts, ([key, count]) => ({
    key, count, name: D.ITEMS[key].name, kind: D.ITEMS[key].battle, desc: D.ITEMS[key].desc,
  }));
}

function release(b) {
  clearTimeout(b.timer);
  b.active.delete(b.ref);
  for (const m of b.party) if (m._battle === b) delete m._battle;
}

function sendTurn(game, b, event, itemFx, viewer) {
  const { party, actor, state, result } = b;
  const done = !!result;
  const allies = party.map((m) => ({
    name: m.name, race: m.race, bg: D.BACKGROUNDS[m.bg]?.name || '旅人',
    weapon: m.equip.weapon, armor: m.equip.armor, helmet: m.equip.helmet, shield: m.equip.shield,
    hp: Math.max(0, Math.round(m.hp)), maxHp: game.maxHp(m),
  }));
  for (const m of viewer ? [viewer] : party) {
    const canAct = !done && m === actor;
    game.send(m.uid, {
      ...state, allies, t: 'battle', mode: 'interactive', event, battleId: b.id,
      phase: done ? 'finished' : 'await_roll', roundNumber: done ? state.rounds.length : state.rounds.length + 1,
      nextActor: done ? '' : actor.name, canAct, canUseItem: canAct && !b.used,
      combatBag: combatBag(m), itemFx, win: !!result?.win, slain: !!result?.slain,
      aftermath: result?.aftermath || [],
      enemy: { ...state.enemy, hpPct: done && result.win ? 0 : enemyStrength(state.score) },
    });
  }
}

function advance(game, b, automatic = false) {
  clearTimeout(b.timer);
  try {
    let step = b.iterator.next();
    while (!step.done && (automatic || !step.value.actor._online)) {
      if (!automatic) for (const m of b.party) game.msg(m.uid, 'sys', `${step.value.actor.name}已离线，本轮自动掷骰。`);
      step = b.iterator.next();
    }
    if (step.done) {
      release(b);
      b.result = step.value;
      if (b.result.win && b.state.rounds.length) b.state.rounds.at(-1).enemyHpPct = 0;
      sendTurn(game, b, 'finish');
      b.onFinish?.(step.value);
      for (const m of b.party) {
        if (b.newDay && !m.dead) { game.serviceDay(m); game.lifeDay(m); game.accrueEstates(m); }
        m._dirty = true;
        if (m._online) {
          game.sendState(m);
          game.save(m);
        } else {
          if (m.delve && !m.delve.lock) game.delveExit(m, 'leave');
          game.saveAndRemove(m);
        }
      }
      return step.value;
    }
    b.actor = step.value.actor;
    b.info = step.value.info;
    b.used = false;
    b.timer = setTimeout(() => {
      if (b.actor._battle !== b) return;
      game.msg(b.actor.uid, 'sys', '等待超过一分钟，本轮已自动掷骰。');
      try { advance(game, b); } catch (e) { console.error('battle timeout', e); }
    }, 60000);
    b.timer.unref();
    sendTurn(game, b, b.state.rounds.length ? 'round' : 'start');
    for (const m of b.party) game.sendState(m);
  } catch (err) {
    release(b);
    throw err;
  }
}

const turns = {
  fight(p, kind, ref, mod = 1, onFinish) {
    const active = this.w.engagedFoes ||= new WeakSet();
    if (p._battle || active.has(ref)) return this.msg(p.uid, 'err', '对方正在交战。');
    const party = this.party(p);
    const state = { score: 0 };
    const iterator = this.fightRounds(p, kind, ref, mod, party, state);
    // Old clients have no action deck. They use the exact same rules without pauses.
    if (!party.every(m => m._manualBattle)) {
      let step = iterator.next();
      while (!step.done) step = iterator.next();
      onFinish?.(step.value);
      return step.value;
    }
    const b = { id: randomUUID(), party, active, ref, iterator, onFinish, state };
    state.manual = true;
    active.add(ref);
    for (const m of party) Object.defineProperty(m, '_battle', { value: b, configurable: true });
    return advance(this, b);
  },

  finishPendingFight(p, reason) {
    const b = p._battle;
    if (!b) return;
    for (const m of b.party) this.msg(m.uid, 'sys', reason + '，余下回合自动掷骰。');
    advance(this, b, true);
  },

  handleBattleLeave(p) {
    const b = p._battle;
    if (b.actor !== p) return;
    for (const m of b.party) this.msg(m.uid, 'sys', `${p.name}已离线，本轮自动掷骰。`);
    advance(this, b);
  },

  cmdManualBattle(p) {
    p._manualBattle = true;
    if (p._battle) sendTurn(this, p._battle, 'resume', null, p);
  },

  cmdBattleRoll(p, arg) { this.battleAction(p, arg, false); },
  cmdBattleItem(p, arg) { this.battleAction(p, arg, true); },
  battleAction(p, arg, useItem) {
    const b = p._battle;
    if (!b) return this.msg(p.uid, 'err', '当前没有进行中的战斗。');
    const reject = (text) => {
      this.msg(p.uid, 'err', text);
      sendTurn(this, b, 'resume', null, p);
    };
    const [id, turn, key] = arg.split(/\s+/);
    if (id !== b.id || turn !== String(b.state.rounds.length + 1)) return reject('回合已变更。');
    if (p !== b.actor) return reject(`本轮由${b.actor.name}主攻。`);
    if (!useItem) return advance(this, b);
    if (b.used) return reject('本轮已使用过道具，请掷骰。');
    const it = D.ITEMS[key];
    const index = p.items.indexOf(key);
    if (index < 0 || !it?.battle) return reject('战斗腰包中没有该道具。');
    const info = b.info;
    let value, effect;
    if (key === 'healing_potion') {
      if (p.hp >= this.maxHp(p)) return reject('生命已满，药水已保留。');
      const before = p.hp;
      p.hp = Math.min(this.maxHp(p), p.hp + it.heal);
      value = Math.round(p.hp - before);
      effect = '生命 +' + value;
    } else if (key === 'fury_draught') {
      if (info.fury) return reject('铁血药剂正在生效。');
      info.fury = true;
      value = it.atkBonus;
      info.bonus += value;
      effect = '本场掷骰 +' + value;
    } else if (key === 'ward_oil') {
      if (info.guard) return reject('石肤圣油正在生效。');
      info.guard = it.guard;
      value = Math.round(100 * it.guard);
      effect = '本场减伤 ' + value + '%';
      if (b.state.enemy.undead) { info.bonus += it.undeadBane; effect += '，克亡灵 +' + it.undeadBane; }
    } else if (key === 'fire_flask') {
      value = it.blast;
      b.state.score += value;
      effect = '战势 +' + value;
    } else return reject('此物无法在战中使用。');
    p.items.splice(index, 1);
    b.used = true;
    const text = `${p.name}使用了${it.name}，${effect}！`;
    if (it.battle === 'buff') b.state.tags.push(`${p.name} · ${effect}`);
    for (const m of b.party) this.msg(m.uid, 'good', text);
    sendTurn(this, b, 'item', { key, name: it.name, kind: it.battle, user: p.name, value, text });
  },
};

module.exports = { turns, enemyStrength };
