'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const battleModUrl = pathToFileURL(path.resolve(__dirname, '../public/battle.js')).href;

// Lightweight deterministic DOM & Canvas mock for testing createBattle end-to-end in Node.
function createMockDom({ reducedMotion = false } = {}) {
  let nextRaf = 1;
  const rafMap = new Map();
  let now = 1000;
  const drawnLabels = [];

  function makeClassList(el) {
    const set = new Set();
    const sync = () => { el._className = [...set].join(' '); };
    return {
      add(...cls) { for (const c of cls) if (c) set.add(c); sync(); },
      remove(...cls) { for (const c of cls) set.delete(c); sync(); },
      toggle(c, force) {
        if (force === undefined) {
          if (set.has(c)) set.delete(c); else set.add(c);
        } else if (force) set.add(c); else set.delete(c);
        sync();
      },
      contains(c) { return set.has(c); },
      _setFromString(str) {
        set.clear();
        for (const p of String(str || '').split(/\s+/).filter(Boolean)) set.add(p);
        sync();
      },
    };
  }

  function makeCtx(canvas) {
    return {
      setTransform() {},
      clearRect() {},
      translate() {},
      save() {},
      restore() {},
      scale() {},
      createRadialGradient() { return { addColorStop() {} }; },
      createLinearGradient() { return { addColorStop() {} }; },
      fillRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      fill() {},
      stroke() {},
      clip() {},
      transform() {},
      fillText(text) {
        if (this.font && this.font.includes('45px')) {
          drawnLabels.push({ canvas, text: String(text) });
        }
      },
    };
  }

  class MockElement {
    constructor(tagName, ownerDocument) {
      this.tagName = tagName.toUpperCase();
      this.ownerDocument = ownerDocument;
      this.children = [];
      this.parentNode = null;
      this.attrs = new Map();
      this.listeners = new Map();
      this.style = {};
      this.disabled = false;
      this.id = '';
      this.type = '';
      this.src = '';
      this.alt = '';
      this.width = 0;
      this.height = 0;
      this._textContent = '';
      this._className = '';
      this.classList = makeClassList(this);
    }
    get className() { return this._className; }
    set className(v) { this.classList._setFromString(v); }
    get firstChild() { return this.children[0] || null; }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map(c => c.textContent).join('');
    }
    set textContent(v) {
      this.children = [];
      this._textContent = String(v ?? '');
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    click() {
      if (this.disabled) return;
      for (const fn of (this.listeners.get('click') || [])) fn({ target: this });
    }
    getContext(kind) {
      if (this.tagName !== 'CANVAS' || kind !== '2d') return null;
      this._ctx ??= makeCtx(this);
      return this._ctx;
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const c of this.children) c.findAll(pred, out);
      return out;
    }
    findOne(pred) {
      return this.findAll(pred)[0] || null;
    }
  }

  const win = {
    devicePixelRatio: 1,
    performance: { now: () => now },
    matchMedia: (q) => ({ matches: reducedMotion && q.includes('prefers-reduced-motion') }),
    requestAnimationFrame(fn) {
      const id = nextRaf++;
      rafMap.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      rafMap.delete(id);
    },
  };

  const doc = {
    defaultView: win,
    listeners: new Map(),
    createElement(tag) { return new MockElement(tag, doc); },
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    },
  };

  const root = doc.createElement('div');
  root.id = 'battleRoot';

  return {
    root,
    doc,
    win,
    drawnLabels,
    rafCount: () => rafMap.size,
    flushFrame(advanceMs = 2000) {
      now += advanceMs;
      const entries = [...rafMap.entries()];
      rafMap.clear();
      for (const [, fn] of entries) fn(now);
    },
  };
}

function makeBattlePacket(roundCount) {
  const actors = ['艾伦', '贝拉', '卡尔', '戴安娜', '伊恩'].slice(0, roundCount);
  const initialAllies = actors.map((name, i) => ({
    name,
    bg: ['骑士', '游侠', '铁匠', '医师', '雇佣兵'][i],
    hp: 100,
    maxHp: 100,
  }));
  const hpTrack = new Map(initialAllies.map(a => [a.name, 100]));
  const rounds = [];
  let score = 0;

  for (let i = 0; i < roundCount; i++) {
    const actor = actors[i];
    const pNat = ((i * 5 + 14) % 20) + 1;
    const eNat = ((i * 3 + 7) % 20) + 1;
    const pBonus = 3 + (i % 2);
    const eBonus = 1;
    const pTotal = pNat + pBonus;
    const eTotal = eNat + eBonus;
    const margin = pTotal - eTotal + (pNat === 20 ? 10 : 0) - (pNat === 1 ? 5 : 0);
    score += margin;
    const allies = initialAllies.map((a, idx) => {
      const damage = margin < 0 ? (6 + idx) : (idx === i ? 2 : 0);
      const nextHp = Math.max(0, hpTrack.get(a.name) - damage);
      hpTrack.set(a.name, nextHp);
      return { name: a.name, hp: nextHp, maxHp: a.maxHp, damage };
    });
    rounds.push({
      round: i + 1,
      actor,
      player: { nat: pNat, bonus: pBonus, total: pTotal, lucky: i === 1 },
      enemy: { nat: eNat, bonus: eBonus, total: eTotal },
      margin,
      score,
      note: pNat === 20 ? '【大成功！】' : margin >= 6 ? '【暴击！】' : '',
      desc: `第${i + 1}回合，${actor}挺身迎敌，战局向着${margin >= 0 ? '我方' : '敌方'}倾斜。`,
      allies,
    });
  }

  return {
    t: 'battle',
    kind: 'monster',
    enemy: { name: '黑松巨熊', power: 42 },
    allies: initialAllies,
    power: 56,
    odds: '你方略占上风',
    tags: ['猎兽长矛克制野兽+2', '结社协同+1'],
    rounds,
    win: score > 0,
    slain: score > 0,
    score,
    aftermath: ['黑松巨熊轰然倒地！', '你们剥下了3张毛皮，每人获得声望提升。'],
  };
}

test('1. D20 20 faces cover 1..20 and every opposite pair sums to 21', async () => {
  const { D20_FACES, drawDie } = await import(battleModUrl);
  assert.equal(D20_FACES.length, 20);

  const nums = D20_FACES.map(f => f.number).sort((a, b) => a - b);
  assert.deepEqual(nums, Array.from({ length: 20 }, (_, i) => i + 1));

  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let pairsChecked = 0;
  for (const f of D20_FACES) {
    const opp = D20_FACES.find(o => dot(f.basis[2], o.basis[2]) < -0.999);
    assert.ok(opp, `Face ${f.number} must have an exact opposite face`);
    assert.equal(f.number + opp.number, 21, `Opposite faces ${f.number} and ${opp.number} must sum to 21`);
    pairsChecked++;
  }
  assert.equal(pairsChecked, 20);

  // Verify drawDie lands exact requested face facing the camera at t = 1.
  const dom = createMockDom();
  const canvas = dom.doc.createElement('canvas');
  canvas.width = 240;
  canvas.height = 216;
  for (const nat of [1, 6, 9, 14, 20]) {
    dom.drawnLabels.length = 0;
    drawDie(canvas, nat, 1, false);
    assert.deepEqual(dom.drawnLabels.map(d => d.text), [String(nat)], `Front face at t=1 must be ${nat}`);
  }
});

test('2. Encounter deduplication, delve non-interference, and spectator opts=[] safety', async () => {
  const { createBattleController, createBattle } = await import(battleModUrl);

  // 2a. Controller deduplication across 2s state ticks & manual close
  const events = [];
  const ctrl = createBattleController({ onChange: (_snap, reason) => events.push(reason) });

  // Delve (no enc) must not trigger battle modal
  ctrl.handle({ t: 'state', p: { name: '艾伦', hp: 90, maxHp: 100, delve: { depth: 2 }, enc: null } });
  assert.equal(ctrl.getSnapshot().open, false);

  const encPayload = {
    text: '一群灰狼从枯树后扑了出来！',
    opts: ['战斗', '逃跑'],
    enemy: '灰狼群',
    leader: '艾伦',
  };
  ctrl.handle({ t: 'state', p: { name: '艾伦', hp: 90, maxHp: 100, enc: encPayload } });
  assert.equal(ctrl.getSnapshot().open, true);
  assert.equal(ctrl.getSnapshot().view, 'encounter');
  assert.equal(events.filter(e => e === 'encounter').length, 1);

  // Repeated 2s state refreshes with same encounter do not re-trigger
  ctrl.close();
  assert.equal(ctrl.getSnapshot().open, false);
  ctrl.handle({ t: 'state', p: { name: '艾伦', hp: 90, maxHp: 100, enc: { ...encPayload } } });
  ctrl.handle({ t: 'state', p: { name: '艾伦', hp: 90, maxHp: 100, enc: { ...encPayload } } });
  assert.equal(ctrl.getSnapshot().open, false);
  assert.equal(events.filter(e => e === 'encounter').length, 1);

  // New distinct encounter opens again
  ctrl.handle({
    t: 'state',
    p: { name: '艾伦', hp: 88, maxHp: 100, enc: { text: '山贼拦路！', opts: ['战斗', '交钱', '谈判'], enemy: '黑林盗匪', leader: '艾伦' } },
  });
  assert.equal(ctrl.getSnapshot().open, true);
  assert.equal(events.filter(e => e === 'encounter').length, 2);

  // 2b. DOM check for spectator mode (opts = []), roster classification, and XSS textContent safety
  const dom = createMockDom();
  const sent = [];
  const battle = createBattle({ root: dom.root, sendCmd: (c) => sent.push(c) });

  battle.handle({
    t: 'state',
    p: {
      name: '贝拉',
      hp: 80,
      maxHp: 100,
      bg: '游侠',
      partyInfo: {
        active: true,
        leader: '艾伦',
        isLeader: false,
        members: [
          { name: '艾伦', bg: '骑士', online: true, here: true, hp: 95, maxHp: 100, place: '灰松谷', status: '' },
          { name: '贝拉', bg: '游侠', online: true, here: true, hp: 80, maxHp: 100, place: '灰松谷', status: '' },
          { name: '卡尔', bg: '铁匠', online: false, here: true, hp: 70, maxHp: 100, place: '灰松谷', status: '离线' },
          { name: '戴安娜', bg: '医师', online: true, here: false, hp: 100, maxHp: 100, place: '白塔城', status: '' },
        ],
      },
      enc: {
        text: '<img src=x onerror=alert(1)> 强盗头目拦住了去路。',
        opts: [],
        enemy: '<b>铁爪帮</b>',
        leader: '艾伦',
      },
    },
  });

  const optButtons = dom.root.findAll(n => n.getAttribute('data-enc-opt') !== null);
  assert.equal(optButtons.length, 0, 'Spectator mode must NOT render any executable leader option buttons');

  const spectatorBanner = dom.root.findOne(n => n.classList.contains('bt-spectator-banner'));
  assert.ok(spectatorBanner, 'Spectator banner must be visible');
  assert.match(spectatorBanner.textContent, /由队长 艾伦 决定如何应对/);

  // XSS strings remain literal textContent, no injected <img> or <b> tags
  assert.equal(dom.root.findAll(n => n.tagName === 'B').length, 0);
  const imgs = dom.root.findAll(n => n.tagName === 'IMG');
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0].src, 'battle-valley.svg');

  // Verify ready vs away member cards
  const readyCards = dom.root.findAll(n => n.classList.contains('bt-member-card') && n.classList.contains('is-ready'));
  const awayCards = dom.root.findAll(n => n.classList.contains('bt-member-card') && n.classList.contains('is-away'));
  assert.equal(readyCards.length, 2);
  assert.equal(awayCards.length, 2);

  // Leader mode renders clickable buttons that sendCmd
  battle.handle({
    t: 'state',
    p: {
      name: '艾伦',
      hp: 95,
      maxHp: 100,
      enc: { text: '决断时刻', opts: ['战斗', '逃跑'], enemy: '野狼', leader: '艾伦' },
    },
  });
  const leaderBtns = dom.root.findAll(n => n.getAttribute('data-enc-opt') !== null);
  assert.deepEqual(leaderBtns.map(b => b.textContent), ['战斗', '逃跑']);
  leaderBtns[0].click();
  assert.deepEqual(sent, ['战斗']);

  battle.reset();
});

test('3. Dynamic 3/4/5 rounds playback, skip consistency, and deterministic round replay', async () => {
  const { createBattleController, createBattle } = await import(battleModUrl);

  for (const count of [3, 4, 5]) {
    const packet = makeBattlePacket(count);

    // Path A: play all rounds step by step
    const ctrlStep = createBattleController();
    ctrlStep.handle(packet);
    assert.equal(ctrlStep.getSnapshot().playing, true);
    assert.equal(ctrlStep.getSnapshot().finished, false);

    // 2s state refresh during active battle must NOT overwrite battle view
    ctrlStep.handle({
      t: 'state',
      p: { name: '艾伦', hp: 50, maxHp: 100, enc: { text: '迟到遭遇', opts: ['战斗'], enemy: '残兵', leader: '艾伦' } },
    });
    assert.equal(ctrlStep.getSnapshot().view, 'battle');
    assert.equal(ctrlStep.getSnapshot().playing, true);

    for (let i = 0; i < count; i++) {
      assert.equal(ctrlStep.getSnapshot().currentRound, i);
      assert.equal(ctrlStep.getSnapshot().displayRound.actor, packet.rounds[i].actor);
      assert.equal(ctrlStep.getSnapshot().displayRound.player.nat, packet.rounds[i].player.nat);
      assert.equal(ctrlStep.getSnapshot().displayRound.enemy.nat, packet.rounds[i].enemy.nat);
      ctrlStep.settleCurrentRound();
      const hasNext = ctrlStep.advanceRound();
      assert.equal(hasNext, i < count - 1);
    }
    const stepFinal = ctrlStep.getSnapshot();
    assert.equal(stepFinal.finished, true);
    assert.equal(stepFinal.playing, false);
    assert.equal(stepFinal.revealedCount, count);

    // Path B: skip animation immediately
    const ctrlSkip = createBattleController();
    ctrlSkip.handle(packet);
    ctrlSkip.skipAnimation();
    const skipFinal = ctrlSkip.getSnapshot();

    assert.equal(skipFinal.finished, true);
    assert.equal(skipFinal.playing, false);
    assert.equal(skipFinal.revealedCount, count);
    assert.equal(skipFinal.lastBattle.win, stepFinal.lastBattle.win);
    assert.equal(skipFinal.lastBattle.score, stepFinal.lastBattle.score);
    assert.deepEqual(skipFinal.lastBattle.aftermath, stepFinal.lastBattle.aftermath);
    assert.deepEqual(skipFinal.alliesSnapshot, stepFinal.alliesSnapshot, `Final allies HP after skip must match step-by-step for ${count} rounds`);

    // Round inspection / replay consistency across all rounds
    for (let r = 0; r < count; r++) {
      assert.equal(ctrlSkip.selectRound(r), true);
      const inspected = ctrlSkip.getSnapshot();
      assert.equal(inspected.displayRoundIndex, r);
      assert.equal(inspected.displayRound.player.nat, packet.rounds[r].player.nat);
      assert.equal(inspected.displayRound.enemy.nat, packet.rounds[r].enemy.nat);
      assert.equal(inspected.displayRound.actor, packet.rounds[r].actor);
      assert.deepEqual(
        inspected.alliesSnapshot.map(a => ({ name: a.name, hp: a.hp, damage: a.damage })),
        packet.rounds[r].allies.map(a => ({ name: a.name, hp: a.hp, damage: a.damage })),
      );
    }
  }

  // DOM integration check: 4-round battle, speed toggle, skip button, and round tab click
  const dom = createMockDom();
  const battle = createBattle({ root: dom.root });
  const pkt4 = makeBattlePacket(4);
  battle.handle(pkt4);

  const speedBtn = dom.root.findOne(n => n.getAttribute('data-action') === 'speed');
  assert.equal(speedBtn.textContent, '1x');
  speedBtn.click();
  assert.equal(speedBtn.textContent, '2x');

  const skipBtn = dom.root.findOne(n => n.getAttribute('data-action') === 'skip');
  assert.equal(skipBtn.textContent, '跳过动画');
  skipBtn.click();

  // After skip: outcome rendered, all 4 round tabs enabled, exact last round dice drawn
  assert.ok(dom.root.findOne(n => n.classList.contains('bt-outcome')));
  const tabs = dom.root.findAll(n => n.classList.contains('bt-round-tab'));
  assert.equal(tabs.length, 4);
  assert.ok(tabs.every(t => !t.disabled));

  // Click round 2 (index 1) tab and verify exact nat values drawn on both canvases
  dom.drawnLabels.length = 0;
  tabs[1].click();
  assert.deepEqual(
    dom.drawnLabels.map(d => d.text),
    [String(pkt4.rounds[1].player.nat), String(pkt4.rounds[1].enemy.nat)],
  );

  battle.reset();
});

test('4. Non-blocking { t: "roll" } supports tie: true and never overwrites active battle', async () => {
  const { createBattle, getRollVerdict } = await import(battleModUrl);

  assert.deepEqual(getRollVerdict({ nat: 12, ok: false, tie: true }), { text: '平局', tone: 'gold' });
  assert.deepEqual(getRollVerdict({ nat: 20, ok: true, tie: false }), { text: '大成功', tone: 'gold' });
  assert.deepEqual(getRollVerdict({ nat: 1, ok: false, tie: false }), { text: '大失败', tone: 'red' });
  assert.deepEqual(getRollVerdict({ nat: 14, ok: true, tie: false }), { text: '成功', tone: 'green' });
  assert.deepEqual(getRollVerdict({ nat: 8, ok: false, tie: false }), { text: '失败', tone: 'red' });

  const dom = createMockDom({ reducedMotion: true });
  const battle = createBattle({ root: dom.root });

  // Open a 3-round battle first
  const pkt3 = makeBattlePacket(3);
  battle.handle(pkt3);
  const modal = dom.root.findOne(n => n.classList.contains('bt-overlay'));
  assert.equal(modal.classList.contains('bt-hidden'), false);

  // Receive a tavern dice tie roll while battle is open
  battle.handle({
    t: 'roll',
    label: '酒馆骰戏',
    nat: 11,
    bonus: 2,
    total: 13,
    dc: 13,
    ok: false,
    tie: true,
    lucky: false,
  });

  // Main battle modal must remain open & intact
  assert.equal(modal.classList.contains('bt-hidden'), false);
  assert.ok(dom.root.findOne(n => n.classList.contains('bt-arena')), 'Main battle arena must not be overwritten');

  // Toast shows tie verdict and exact formula
  const toast = dom.root.findOne(n => n.classList.contains('bt-toast'));
  assert.ok(toast);
  assert.match(toast.textContent, /酒馆骰戏/);
  assert.match(toast.textContent, /平局/);
  assert.match(toast.textContent, /11 \+ 2 = 13/);
  assert.match(toast.textContent, /难度 13/);

  // Manual close works without closing main battle
  const closeToastBtn = dom.root.findOne(n => n.classList.contains('bt-toast-close'));
  closeToastBtn.click();
  assert.equal(dom.root.findOne(n => n.classList.contains('bt-toast')), null);
  assert.equal(modal.classList.contains('bt-hidden'), false);

  battle.reset();
});

test('5. Empty state readiness board & reset() thoroughly clears state, timers, and DOM overlays', async () => {
  const { createBattle } = await import(battleModUrl);
  const dom = createMockDom();
  const battle = createBattle({ root: dom.root });

  // Manual open before any battle displays readiness & D20 rule board
  battle.handle({
    t: 'state',
    p: { name: '艾伦', bg: '骑士', hp: 92, maxHp: 100, enc: null },
  });
  battle.open();

  const modal = dom.root.findOne(n => n.classList.contains('bt-overlay'));
  assert.equal(modal.classList.contains('bt-hidden'), false);
  assert.match(modal.textContent, /战备与掷骰法则/);
  assert.match(modal.textContent, /暮色巡防/);
  assert.match(modal.textContent, /艾伦/);

  // Trigger active battle animation + roll toast
  battle.handle(makeBattlePacket(3));
  battle.handle({ t: 'roll', label: '交涉检定', nat: 16, bonus: 3, total: 19, dc: 15, ok: true, tie: false, lucky: true });
  assert.ok(dom.rafCount() > 0, 'Active animations should hold RAF handles');
  assert.ok(dom.root.findOne(n => n.classList.contains('bt-toast')));

  // reset() cancels all animations, hides modal, removes toast, and clears battle history
  battle.reset();
  assert.equal(dom.rafCount(), 0, 'reset() must cancel all active animation frames');
  assert.equal(modal.classList.contains('bt-hidden'), true, 'reset() must hide battle modal');
  assert.equal(dom.root.findOne(n => n.classList.contains('bt-toast')), null, 'reset() must clear roll toast');

  // Re-opening after reset falls back to empty guide state (no stale battle or player state)
  battle.open();
  assert.match(modal.textContent, /战备与掷骰法则/);
  assert.doesNotMatch(modal.textContent, /黑松巨熊/);
  assert.doesNotMatch(modal.textContent, /艾伦/);

  battle.reset();
});

test('6. Frame-by-frame RAF playback settles exact dice values and fires sfx safely', async () => {
  const { createBattle } = await import(battleModUrl);
  const dom = createMockDom();
  const sfxLog = [];
  const battle = createBattle({ root: dom.root, sfx: (k, text) => sfxLog.push([k, text]) });
  const pkt = makeBattlePacket(3);

  battle.handle(pkt);
  assert.equal(dom.rafCount(), 1);
  assert.equal(sfxLog[0][0], 'dice');

  // Mid-roll frame (t ~ 0.5)
  dom.flushFrame(500);
  assert.equal(dom.rafCount(), 1);

  // Final settle frame for round 1 (t = 1)
  dom.drawnLabels.length = 0;
  dom.flushFrame(1000);
  assert.deepEqual(
    dom.drawnLabels.slice(-2).map(d => d.text),
    [String(pkt.rounds[0].player.nat), String(pkt.rounds[0].enemy.nat)],
  );
  assert.ok(sfxLog.some(([k]) => k === 'combat'));

  battle.reset();
});

test('手动回合只发送当前行动，动画结束后等待队友，回放不会再发送指令', async () => {
  const { createBattle } = await import(battleModUrl);
  const dom = createMockDom();
  const sent = [];
  const ui = createBattle({ root: dom.root, sendCmd: text => sent.push(text) });
  const packet = makeBattlePacket(3);
  const base = {
    ...packet, mode: 'interactive', battleId: 'duel', phase: 'await_roll', event: 'start',
    roundNumber: 1, totalRounds: 3, rounds: [], nextActor: '艾伦', canAct: true, canUseItem: true,
    combatBag: [{ key: 'fire_flask', name: '火油瓶', count: 1, desc: '我方战势 +8' }],
    enemy: { ...packet.enemy, sprite: 'boar', hpPct: 100 },
  };
  const get = cls => dom.root.findOne(n => n.classList.contains(cls));
  ui.handle(base);
  assert.equal(dom.rafCount(), 0);
  assert.ok(get('bt-duel-stage'));
  assert.ok(!get('bt-outcome'));
  get('bt-item-chip').click();
  get('bt-item-chip').click();
  get('bt-roll-cta').click();
  assert.deepEqual(sent, ['战中使用 duel 1 fire_flask']);
  ui.handle({ ...base, event: 'item', canUseItem: false, itemFx: { key: 'fire_flask', text: '战势 +8' } });
  assert.equal(get('bt-item-chip').disabled, true);
  get('bt-roll-cta').click();
  get('bt-roll-cta').click();
  assert.deepEqual(sent, ['战中使用 duel 1 fire_flask', '战中掷骰 duel 1']);
  ui.handle({ ...base, event: 'round', roundNumber: 2, rounds: packet.rounds.slice(0, 1),
    nextActor: '贝拉', canAct: false, canUseItem: false });
  assert.equal(dom.rafCount(), 1);
  dom.flushFrame(1500);
  assert.equal(dom.rafCount(), 1);
  dom.flushFrame(900);
  assert.ok(get('fx-slash'));
  dom.root.findOne(n => n.getAttribute('data-action') === 'skip').click();
  assert.equal(get('bt-roll-cta').disabled, true);
  assert.equal(get('bt-item-chip').disabled, true);
  assert.ok(!get('bt-outcome'));
  assert.match(get('bt-action-note').textContent, /贝拉/);
  ui.handle({ ...base, event: 'finish', rounds: packet.rounds, phase: 'finished' });
  dom.root.findOne(n => n.getAttribute('data-action') === 'skip').click();
  assert.ok(get('bt-outcome'));
  assert.ok(!get('bt-roll-cta'));
  dom.root.findOne(n => n.getAttribute('data-action') === 'skip').click();
  assert.equal(dom.rafCount(), 1);
  assert.equal(sent.length, 2);
  ui.reset();
});
