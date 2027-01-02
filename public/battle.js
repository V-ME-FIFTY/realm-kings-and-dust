import { fighter, potion } from './battle-sprites.js';

// Only the server rolls dice. Timing affects the presentation, never the result.
// A physical D20: opposite faces sum to 21. The packet selects the face pointing
// towards the camera. Neither the motion nor the face engraving uses a random roll.
const phi = (1 + Math.sqrt(5)) / 2;
const dot = ([x, y, z], [u, v, w]) => x * u + y * v + z * w;
const unit = v => { const length = Math.hypot(...v); return v.map(n => n / length); };
const vertices = [
  [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
  [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
  [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1],
].map(unit);
const engraving = [20, 2, 18, 4, 14, 5, 8, 12, 10, 15, 17, 3, 19, 1, 7, 11, 6, 16, 13, 9];
const faces = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
].map((indices, index) => {
  const [a, b, c] = indices.map(i => vertices[i]);
  const center = a.map((n, i) => (n + b[i] + c[i]) / 3);
  const basis = [unit(c.map((n, i) => n - b[i])), unit(a.map((n, i) => n - center[i])), unit(center)];
  return { indices, basis, number: engraving[index] };
});
const isDie = n => Number.isInteger(n) && n >= 1 && n <= 20;

// Render a lit, perspective-projected icosahedron in logical canvas coordinates.
// Keeping the numbers on their triangles makes them foreshorten with the roll.
function drawDie(canvas, nat, t, enemy = false) {
  const ctx = canvas?.getContext?.('2d');
  if (!ctx || !isDie(nat)) return;
  const side = enemy ? 1 : -1;
  const basis = faces.find(f => f.number === nat).basis;
  const remaining = 1 - t;
  const turn = remaining ** 1.72;
  const spin = (enemy ? 9.7 : 11.2) * turn;
  const tilt = side * 7.8 * turn;
  const twist = side * (3.9 * turn + 0.13 * Math.sin(remaining * 21) * remaining);
  const cx = Math.cos(spin), sx = Math.sin(spin), cy = Math.cos(tilt), sy = Math.sin(tilt);
  const cz = Math.cos(twist), sz = Math.sin(twist);
  function rotate(v) {
    const x = dot(v, basis[0]), y = dot(v, basis[1]), z = dot(v, basis[2]);
    const y1 = cx * y - sx * z, z1 = sx * y + cx * z;
    const x2 = cy * x + sy * z1;
    return [cz * x2 - sz * y1, sz * x2 + cz * y1, cy * z1 - sy * x];
  }
  // Successive ballistic arcs with less energy after each impact.
  const [start, end] = t < 0.58 ? [0, 0.58] : t < 0.86 ? [0.58, 0.86] : [0.86, 1];
  const lift = 4 * (t - start) * (end - t) * 88;
  ctx.setTransform(canvas.width / 240, 0, 0, canvas.height / 216, 0, 0);
  ctx.clearRect(0, 0, 240, 216);
  ctx.translate(120 + side * 31 * remaining ** 2, 106);
  ctx.save();
  ctx.translate(0, 91);
  ctx.scale(1 - lift / 85, 0.17);
  const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 91);
  shadow.addColorStop(0, '#030a0be6'); shadow.addColorStop(1, '#030a0b00');
  ctx.fillStyle = shadow;
  ctx.fillRect(-91, -91, 182, 182);
  ctx.restore();
  ctx.translate(0, -lift * 0.64);
  const pts = vertices.map(v => {
    const [x, y, z] = rotate(v);
    const scale = (94 - 16 * remaining) / (1 - z / 4.6);
    return [x * scale, -y * scale];
  });
  ctx.lineJoin = 'round';
  for (const face of faces) {
    const [nx, ny, nz] = rotate(face.basis[2]);
    if (nz < 0.795 / 4.6) continue; // back face, including the camera's perspective
    const [a, b, c] = face.indices.map(i => pts[i]);
    const x = (a[0] + b[0] + c[0]) / 3, y = (a[1] + b[1] + c[1]) / 3;
    const light = Math.max(0, -0.47 * nx + 0.72 * ny + 0.5 * nz);
    const glint = 30 * Math.max(0, -0.3 * nx + 0.45 * ny + 0.84 * nz) ** 12;
    const color = l => `hsl(${enemy ? 11 : 165} ${enemy ? 48 : 45}% ${l}%)`;
    const gradient = ctx.createLinearGradient(x - 22, y - 46, x + 18, y + 44);
    gradient.addColorStop(0, color(17 + light * 26 + glint));
    gradient.addColorStop(0.54, color(10 + light * 19));
    gradient.addColorStop(1, color(6 + light * 10));
    ctx.beginPath();
    ctx.moveTo(...a); ctx.lineTo(...b); ctx.lineTo(...c); ctx.closePath();
    ctx.fillStyle = gradient; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = '#251f16'; ctx.stroke();
    ctx.lineWidth = 1; ctx.strokeStyle = `hsl(39 62% ${42 + 41 * light}%)`; ctx.stroke();
    ctx.save();
    ctx.clip();
    ctx.transform((c[0] - b[0]) / 120, (c[1] - b[1]) / 120,
      (x - a[0]) / 69.28, (y - a[1]) / 69.28, x, y);
    ctx.beginPath();
    ctx.moveTo(0, -59); ctx.lineTo(-51, 29.5); ctx.lineTo(51, 29.5); ctx.closePath();
    ctx.strokeStyle = '#f8d9a484'; ctx.lineWidth = 0.9; ctx.stroke();
    const front = face.number === nat && nz > 0.95;
    ctx.fillStyle = front ? '#fff5d9' : '#f3dfb8bf';
    ctx.beginPath();
    ctx.moveTo(0, -49); ctx.lineTo(3, -42); ctx.lineTo(0, -35); ctx.lineTo(-3, -42);
    ctx.closePath(); ctx.fill();
    ctx.font = `bold ${front ? 45 : 31}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.shadowColor = '#091311'; ctx.shadowOffsetY = 1; ctx.shadowBlur = 2;
    ctx.fillText(String(face.number), 0, front ? 17 : 12, 54);
    if (face.number === 6 || face.number === 9) ctx.fillRect(-9, front ? 21 : 16, 18, 1.4);
    ctx.restore();
  }
}

export const D20_FACES = faces;
export const D20_VERTICES = vertices;
export { drawDie, isDie };

// ------------------------------------------------------------------ formatting & helpers

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function fmtSigned(n) {
  const num = Number(n) || 0;
  return num > 0 ? `+${num}` : `${num}`;
}

export function formatRollFormula(roll) {
  if (!roll || typeof roll !== 'object') return '—';
  const nat = Number(roll.nat);
  const bonus = Number(roll.bonus) || 0;
  const total = Number.isFinite(Number(roll.total)) ? Number(roll.total) : (Number.isFinite(nat) ? nat + bonus : 0);
  if (!Number.isFinite(nat)) return `${total}`;
  if (bonus > 0) return `${nat} + ${bonus} = ${total}`;
  if (bonus < 0) return `${nat} - ${Math.abs(bonus)} = ${total}`;
  return `${nat} = ${total}`;
}

export function encounterSignature(enc) {
  if (!enc || typeof enc !== 'object') return null;
  const opts = Array.isArray(enc.opts) ? enc.opts.map(String) : [];
  return JSON.stringify([
    String(enc.enemy || ''),
    String(enc.text || ''),
    String(enc.leader || ''),
    opts,
  ]);
}

function normalizeAllies(list) {
  if (!Array.isArray(list)) return [];
  return list.map(a => {
    const maxHp = Math.max(1, Number(a?.maxHp) || Number(a?.hp) || 1);
    const hp = clamp(Number(a?.hp) || 0, 0, maxHp);
    return {
      name: String(a?.name || '无名旅人'),
      bg: a?.bg ? String(a.bg) : '',
      race: a?.race,
      weapon: a?.weapon,
      armor: a?.armor,
      helmet: a?.helmet,
      shield: a?.shield,
      hp,
      maxHp,
      damage: Math.max(0, Number(a?.damage) || 0),
    };
  });
}

function normalizeRound(r, index) {
  const player = r?.player || {};
  const enemy = r?.enemy || {};
  const pNat = Number(player.nat);
  const pBonus = Number(player.bonus) || 0;
  const pTotal = Number.isFinite(Number(player.total)) ? Number(player.total) : (pNat + pBonus);
  const eNat = Number(enemy.nat);
  const eBonus = Number(enemy.bonus) || 0;
  const eTotal = Number.isFinite(Number(enemy.total)) ? Number(enemy.total) : (eNat + eBonus);
  return {
    round: Number(r?.round) || (index + 1),
    actor: String(r?.actor || '我方'),
    player: {
      nat: pNat,
      bonus: pBonus,
      total: pTotal,
      lucky: Boolean(player.lucky),
    },
    enemy: {
      nat: eNat,
      bonus: eBonus,
      total: eTotal,
    },
    margin: Number(r?.margin) || 0,
    score: Number(r?.score) || 0,
    enemyHpPct: r?.enemyHpPct,
    note: String(r?.note || ''),
    desc: String(r?.desc || ''),
    allies: Array.isArray(r?.allies) ? normalizeAllies(r.allies) : null,
  };
}

function normalizeBattle(msg) {
  const rounds = Array.isArray(msg?.rounds) ? msg.rounds.map(normalizeRound) : [];
  const baseAllies = normalizeAllies(msg?.allies);
  const lastScore = rounds.length ? rounds[rounds.length - 1].score : 0;
  return {
    live: msg.mode === 'interactive' && msg.phase === 'await_roll',
    battleId: msg.battleId,
    nextActor: msg.nextActor,
    roundNumber: msg.roundNumber,
    totalRounds: msg.totalRounds,
    canAct: msg.canAct,
    canUseItem: msg.canUseItem,
    combatBag: Array.isArray(msg.combatBag) ? msg.combatBag : [],
    itemFx: msg.itemFx,
    kind: msg?.kind === 'gang' ? 'gang' : 'monster',
    enemy: {
      name: String(msg?.enemy?.name || '来敌'),
      sprite: msg?.enemy?.sprite || msg.kind,
      hpPct: msg?.enemy?.hpPct,
      power: Number(msg?.enemy?.power) || 0,
    },
    allies: baseAllies,
    power: Number(msg?.power) || 0,
    odds: String(msg?.odds || ''),
    tags: Array.isArray(msg?.tags) ? msg.tags.map(String).filter(Boolean) : [],
    rounds,
    win: Boolean(msg?.win),
    slain: Boolean(msg?.slain),
    score: Number.isFinite(Number(msg?.score)) ? Number(msg.score) : lastScore,
    aftermath: Array.isArray(msg?.aftermath) ? msg.aftermath.map(String).filter(Boolean) : [],
  };
}

export function classifyPartyMember(member, leaderName) {
  const online = member?.online !== false;
  const here = member?.here !== false;
  const status = String(member?.status || '').trim();
  const busyPattern = /离线|异地|忙碌|阵亡|昏迷|赶路|探索/;
  const participating = online && here && !busyPattern.test(status);
  let reason = '同地参战';
  if (!online) reason = '离线';
  else if (!here) reason = member?.place ? `异地 · ${member.place}` : '异地';
  else if (status && busyPattern.test(status)) reason = status;
  else if (status) reason = status;
  const maxHp = Math.max(1, Number(member?.maxHp) || Number(member?.hp) || 1);
  const hp = clamp(Number(member?.hp) ?? maxHp, 0, maxHp);
  return {
    name: String(member?.name || '队友'),
    bg: member?.bg ? String(member.bg) : '',
    hp,
    maxHp,
    place: member?.place ? String(member.place) : '',
    isLeader: Boolean(leaderName && member?.name === leaderName),
    participating,
    reason,
  };
}

export function extractRoundBadges(round) {
  const badges = [];
  const seen = new Set();
  const push = (text, tone) => {
    if (!text || seen.has(text)) return;
    seen.add(text);
    badges.push({ text, tone });
  };
  if (round.player.nat === 20) push('大成功', 'gold');
  if (round.player.nat === 1) push('大失败', 'red');
  if (round.player.lucky) push('半身人好运 · 重掷1点', 'green');
  if (round.enemy.nat === 20) push('敌方大成功', 'red');
  if (round.enemy.nat === 1) push('敌方失手', 'green');
  const noteMatches = String(round.note || '').match(/【([^】]+)】/g) || [];
  for (const raw of noteMatches) {
    const clean = raw.slice(1, -1).replace(/[！!]+$/g, '').trim();
    if (!clean) continue;
    if (clean === '大成功' && seen.has('大成功')) continue;
    if (clean === '大失败' && seen.has('大失败')) continue;
    const tone = /大失败|敌|重创/.test(clean) && !/失手/.test(clean)
      ? 'red'
      : /大成功|暴击/.test(clean)
        ? 'gold'
        : 'green';
    push(clean, tone);
  }
  return badges;
}

export function getRollVerdict(roll) {
  if (!roll || typeof roll !== 'object') return { text: '检定', tone: 'gold' };
  if (roll.tie) return { text: '平局', tone: 'gold' };
  if (roll.nat === 20) return { text: '大成功', tone: 'gold' };
  if (roll.nat === 1) return { text: '大失败', tone: 'red' };
  return roll.ok ? { text: '成功', tone: 'green' } : { text: '失败', tone: 'red' };
}

export function getAlliesAtRound(battle, roundIndex) {
  if (!battle) return [];
  const base = battle.initialAllies || battle.allies || [];
  if (roundIndex < 0 || !battle.rounds.length) {
    return base.map(a => ({ ...a, damage: 0 }));
  }
  const idx = clamp(roundIndex, 0, battle.rounds.length - 1);
  const byName = new Map(base.map(a => [a.name, { ...a, damage: 0 }]));
  const order = base.map(a => a.name);
  for (let i = 0; i <= idx; i++) {
    const snap = battle.rounds[i]?.allies;
    if (!Array.isArray(snap)) continue;
    for (const a of snap) {
      if (!byName.has(a.name)) order.push(a.name);
      const prev = byName.get(a.name);
      byName.set(a.name, {
        ...prev,
        name: a.name,
        bg: a.bg || prev?.bg || '',
        hp: a.hp,
        maxHp: a.maxHp || prev?.maxHp || 1,
        damage: i === idx ? a.damage : 0,
      });
    }
  }
  return order.map(name => byName.get(name)).filter(Boolean);
}

// ------------------------------------------------------------------ pure controller (testable without DOM)

export function createBattleController({ onChange } = {}) {
  const state = {
    open: false,
    view: 'idle', // 'idle' | 'encounter' | 'battle' | 'guide'
    player: null,
    activeEnc: null,
    seenEncKey: null,
    pendingEncKey: null,
    lastBattle: null,
    playing: false,
    finished: false,
    speed: 1, // 1 | 2
    currentRound: -1,
    revealedCount: 0,
    roundSettled: false,
    inspectingRound: -1,
    rollToast: null,
    rollSeq: 0,
    commandSentForEnc: null,
  };

  function emit(reason) {
    onChange?.(getSnapshot(), reason);
  }

  function getDisplayRoundIndex() {
    if (!state.lastBattle || !state.lastBattle.rounds.length) return -1;
    if (state.inspectingRound >= 0 && state.inspectingRound < state.lastBattle.rounds.length) {
      return state.inspectingRound;
    }
    if (state.currentRound >= 0) return state.currentRound;
    return state.lastBattle.rounds.length - 1;
  }

  function getSnapshot() {
    const battle = state.lastBattle;
    const displayRoundIndex = getDisplayRoundIndex();
    const displayRound = battle && displayRoundIndex >= 0 ? battle.rounds[displayRoundIndex] : null;
    const useSettledAllies = state.inspectingRound >= 0 || state.finished || state.roundSettled;
    const alliesSnapshot = battle?.live && !state.playing ? battle.allies
      : battle?.beforeRoll && state.playing && !state.roundSettled && state.currentRound === battle.rounds.length - 1
        ? battle.beforeRoll : battle
      ? getAlliesAtRound(battle, useSettledAllies ? displayRoundIndex : displayRoundIndex - 1)
      : [];
    return {
      open: state.open,
      view: state.view,
      player: state.player,
      activeEnc: state.activeEnc,
      lastBattle: battle,
      playing: state.playing,
      finished: state.finished,
      speed: state.speed,
      currentRound: state.currentRound,
      revealedCount: state.revealedCount,
      roundSettled: state.roundSettled,
      inspectingRound: state.inspectingRound,
      displayRoundIndex,
      displayRound,
      alliesSnapshot,
      rollToast: state.rollToast,
      commandPending: Boolean(state.activeEnc && state.commandSentForEnc === encounterSignature(state.activeEnc)),
    };
  }

  function handleState(p) {
    if (!p || typeof p !== 'object') return;
    state.player = p;
    if (state.lastBattle?.live) return;
    const enc = p.enc && typeof p.enc === 'object' ? p.enc : null;
    const key = encounterSignature(enc);

    if (!enc) {
      const hadEnc = Boolean(state.activeEnc);
      state.activeEnc = null;
      state.seenEncKey = null;
      state.commandSentForEnc = null;
      if (hadEnc && state.view === 'encounter' && !state.playing) {
        state.open = false;
        state.view = state.lastBattle ? 'battle' : 'idle';
      }
      emit('state');
      return;
    }

    // Do not steal non-combat delve UI; delve itself does not set p.enc,
    // and if p.enc is present, deduplicate across 2s state ticks.
    const isSameEnc = key === state.seenEncKey;
    const isBattleBusy = state.view === 'battle' && state.playing && !state.finished && state.open;

    state.activeEnc = enc;

    if (isSameEnc) {
      emit('state');
      return;
    }

    state.seenEncKey = key;
    state.commandSentForEnc = null;

    if (isBattleBusy) {
      // Remember the encounter without interrupting active battle replay.
      state.pendingEncKey = key;
      emit('state');
      return;
    }

    state.view = 'encounter';
    state.open = true;
    emit('encounter');
  }

  function handleBattle(msg) {
    const battle = normalizeBattle(msg);
    const previous = state.lastBattle;
    const same = battle.battleId && previous?.battleId === battle.battleId;
    if (same && (previous.rounds.length > battle.rounds.length || !previous.live)) return;
    if (same) {
      battle.initialAllies = previous.initialAllies || previous.allies;
      if (battle.rounds.length === previous.rounds.length + 1) battle.beforeRoll = previous.allies;
      if (msg.event === 'resume') battle.feedback = previous.feedback;
    }
    state.lastBattle = battle;
    state.activeEnc = null;
    state.commandSentForEnc = null;
    state.pendingEncKey = null;
    state.inspectingRound = -1;
    state.view = 'battle';
    state.open = true;

    if (msg.mode === 'interactive') {
      const n = battle.rounds.length;
      const animate = n > 0 && (!same || n > previous.rounds.length) && ['round', 'finish'].includes(msg.event);
      state.currentRound = n - 1;
      state.playing = animate;
      state.roundSettled = !animate;
      state.finished = !battle.live && !animate;
      state.revealedCount = animate ? n - 1 : n;
      emit(animate ? 'battle:start' : battle.live ? 'battle:wait' : 'battle:finish');
      return;
    }

    if (battle.rounds.length === 0) {
      state.playing = false;
      state.finished = true;
      state.currentRound = -1;
      state.revealedCount = 0;
      state.roundSettled = true;
      emit('battle:finish');
      return;
    }

    state.playing = true;
    state.finished = false;
    state.currentRound = 0;
    state.revealedCount = 0;
    state.roundSettled = false;
    emit('battle:start');
  }

  function handleRoll(msg) {
    state.rollSeq += 1;
    const nat = Number(msg?.nat);
    const bonus = Number(msg?.bonus) || 0;
    const total = Number.isFinite(Number(msg?.total)) ? Number(msg.total) : (nat + bonus);
    state.rollToast = {
      id: state.rollSeq,
      label: String(msg?.label || '命运检定'),
      nat,
      bonus,
      total,
      dc: msg?.dc != null && msg?.dc !== '' ? Number(msg.dc) : null,
      ok: Boolean(msg?.ok),
      tie: Boolean(msg?.tie),
      lucky: Boolean(msg?.lucky),
    };
    emit('roll');
  }

  function handle(m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'state') handleState(m.p);
    else if (m.t === 'battle') handleBattle(m);
    else if (m.t === 'roll') handleRoll(m);
    else if (m.t === 'msg' && m.k === 'err' && state.lastBattle?.live) state.lastBattle.feedback = m.text;
  }

  function settleCurrentRound() {
    const battle = state.lastBattle;
    if (!battle || !state.playing || state.currentRound < 0) return false;
    if (state.roundSettled) return false;
    state.roundSettled = true;
    state.revealedCount = Math.max(state.revealedCount, state.currentRound + 1);
    emit('battle:round-settled');
    return true;
  }

  function advanceRound() {
    const battle = state.lastBattle;
    if (!battle || !state.playing) return false;
    if (state.currentRound + 1 >= battle.rounds.length) {
      state.playing = false;
      state.finished = !battle.live;
      state.revealedCount = battle.rounds.length;
      state.roundSettled = true;
      emit(battle.live ? 'battle:wait' : 'battle:finish');
      return false;
    }
    state.currentRound += 1;
    state.roundSettled = false;
    emit('battle:round-start');
    return true;
  }

  function skipAnimation() {
    const battle = state.lastBattle;
    if (!battle) return;
    state.playing = false;
    state.finished = !battle.live;
    state.inspectingRound = -1;
    state.currentRound = battle.rounds.length - 1;
    state.revealedCount = battle.rounds.length;
    state.roundSettled = true;
    emit('battle:skip');
  }

  function replayBattle() {
    const battle = state.lastBattle;
    if (!battle || battle.live) return;
    state.view = 'battle';
    state.open = true;
    state.inspectingRound = -1;
    if (!battle.rounds.length) {
      state.playing = false;
      state.finished = true;
      state.currentRound = -1;
      state.revealedCount = 0;
      state.roundSettled = true;
      emit('battle:finish');
      return;
    }
    state.playing = true;
    state.finished = false;
    state.currentRound = 0;
    state.revealedCount = 0;
    state.roundSettled = false;
    emit('battle:replay');
  }

  function selectRound(index) {
    const battle = state.lastBattle;
    if (!battle || battle.live) return false;
    if (!Number.isInteger(index) || index < 0 || index >= battle.rounds.length) return false;
    if (index >= state.revealedCount && !state.finished) return false;
    state.playing = false;
    state.inspectingRound = index;
    state.roundSettled = true;
    emit('battle:inspect');
    return true;
  }

  function toggleSpeed() {
    state.speed = state.speed === 1 ? 2 : 1;
    emit('speed');
    return state.speed;
  }

  function markCommandSent(choice) {
    if (!state.activeEnc) return;
    state.commandSentForEnc = encounterSignature(state.activeEnc);
    emit('encounter:cmd:' + choice);
  }

  function open() {
    state.open = true;
    if (state.activeEnc && !(state.view === 'battle' && state.playing)) {
      state.view = 'encounter';
    } else if (state.lastBattle) {
      state.view = 'battle';
    } else {
      state.view = 'guide';
    }
    emit('open');
  }

  function close() {
    state.open = false;
    if (state.playing && state.lastBattle) {
      state.playing = false;
      state.finished = !state.lastBattle.live;
      state.inspectingRound = -1;
      state.currentRound = state.lastBattle.rounds.length - 1;
      state.revealedCount = state.lastBattle.rounds.length;
      state.roundSettled = true;
    }
    emit('close');
  }

  function dismissRoll(id) {
    if (!state.rollToast) return;
    if (id != null && state.rollToast.id !== id) return;
    state.rollToast = null;
    emit('roll:dismiss');
  }

  function reset() {
    state.open = false;
    state.view = 'idle';
    state.player = null;
    state.activeEnc = null;
    state.seenEncKey = null;
    state.pendingEncKey = null;
    state.lastBattle = null;
    state.playing = false;
    state.finished = false;
    state.speed = 1;
    state.currentRound = -1;
    state.revealedCount = 0;
    state.roundSettled = false;
    state.inspectingRound = -1;
    state.rollToast = null;
    state.commandSentForEnc = null;
    emit('reset');
  }

  return {
    handle,
    open,
    close,
    reset,
    skipAnimation,
    replayBattle,
    selectRound,
    toggleSpeed,
    settleCurrentRound,
    advanceRound,
    markCommandSent,
    dismissRoll,
    getSnapshot,
  };
}

// ------------------------------------------------------------------ DOM helpers (strict textContent only)

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function prefersReducedMotion(win) {
  try {
    return Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}

function prepCanvas(canvas, win, logicalW = 240, logicalH = 216) {
  if (!canvas) return;
  const dpr = clamp(Number(win?.devicePixelRatio) || 1, 1, 2);
  const w = Math.round(logicalW * dpr);
  const h = Math.round(logicalH * dpr);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
}

// ------------------------------------------------------------------ UI Component

export function createBattle({ root, sendCmd, sfx } = {}) {
  const doc = root?.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const win = doc?.defaultView || (typeof window !== 'undefined' ? window : globalThis);

  let rafId = null;
  let roundTimer = null;
  let rollRafId = null;
  let rollHideTimer = null;
  let activeBattleRefs = null;
  let lastRenderedRollId = 0;

  function scheduleFrame(fn) {
    if (typeof win?.requestAnimationFrame === 'function') return win.requestAnimationFrame(fn);
    return setTimeout(() => fn(Date.now()), 16);
  }
  function cancelFrame(id) {
    if (id == null) return;
    if (typeof win?.cancelAnimationFrame === 'function') win.cancelAnimationFrame(id);
    else clearTimeout(id);
  }
  function nowMs() {
    return typeof win?.performance?.now === 'function' ? win.performance.now() : Date.now();
  }

  function stopBattleTimers() {
    if (rafId != null) { cancelFrame(rafId); rafId = null; }
    if (roundTimer != null) { clearTimeout(roundTimer); roundTimer = null; }
  }
  function stopRollTimers() {
    if (rollRafId != null) { cancelFrame(rollRafId); rollRafId = null; }
    if (rollHideTimer != null) { clearTimeout(rollHideTimer); rollHideTimer = null; }
  }

  let modal = null;
  let dialogEl = null;
  let headerTitleEl = null;
  let headerSubEl = null;
  let btnSpeed = null;
  let btnSkip = null;
  let btnClose = null;
  let bodyEl = null;
  let toastLayer = null;

  function safeSfx(kind, text) {
    try { sfx?.(kind, text); } catch { /* ignore audio errors */ }
  }

  const controller = createBattleController({
    onChange(snap, reason) {
      if (!root || !doc) return;
      ensureMounted();
      if (reason === 'roll' || reason === 'roll:dismiss') {
        syncRollToast(snap);
        return;
      }
      if (reason === 'speed') {
        if (btnSpeed) {
          btnSpeed.textContent = `${snap.speed}x`;
          btnSpeed.classList.toggle('is-fast', snap.speed === 2);
        }
        return;
      }
      if (reason === 'state' && snap.view === 'battle') {
        return;
      }
      syncModal(snap, reason);
      if (reason === 'reset') {
        syncRollToast(snap);
      }
      if (reason === 'battle:start' || reason === 'battle:replay' || reason === 'battle:round-start') {
        startCurrentRoundAnimation(snap);
      } else if (reason === 'battle:wait' || reason === 'battle:skip' || reason === 'battle:inspect' || (reason === 'open' && snap.view === 'battle')) {
        stopBattleTimers();
        renderStaticBattleDice(snap);
      } else if (reason === 'battle:finish') {
        stopBattleTimers();
        renderStaticBattleDice(snap);
        if (snap.lastBattle) {
          safeSfx(snap.lastBattle.win ? 'good' : 'danger', snap.lastBattle.win ? '🏆 胜利' : '败北');
        }
      }
    },
  });

  function onKeyDown(ev) {
    if (ev.key === 'Escape' && controller.getSnapshot().open) {
      controller.close();
    }
  }

  function ensureMounted() {
    if (modal || !root || !doc) return;
    clearNode(root);

    modal = el(doc, 'div', 'bt-overlay bt-hidden');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'btDialogTitle');
    modal.addEventListener('click', (ev) => {
      if (ev.target === modal) controller.close();
    });

    dialogEl = el(doc, 'div', 'bt-stage bt-panel');

    const topBar = el(doc, 'header', 'bt-topbar');
    const titleWrap = el(doc, 'div', 'bt-title-wrap');
    headerTitleEl = el(doc, 'h2', 'bt-title', '战场演武');
    headerTitleEl.id = 'btDialogTitle';
    headerSubEl = el(doc, 'div', 'bt-subtitle', '');
    titleWrap.appendChild(headerTitleEl);
    titleWrap.appendChild(headerSubEl);

    const ctl = el(doc, 'div', 'bt-controls');
    btnSpeed = el(doc, 'button', 'btn bt-ctl-btn', '1x');
    btnSpeed.type = 'button';
    btnSpeed.setAttribute('data-action', 'speed');
    btnSpeed.setAttribute('aria-label', '切换播放倍速');
    btnSpeed.addEventListener('click', () => controller.toggleSpeed());

    btnSkip = el(doc, 'button', 'btn bt-ctl-btn', '跳过动画');
    btnSkip.type = 'button';
    btnSkip.setAttribute('data-action', 'skip');
    btnSkip.addEventListener('click', () => {
      const snap = controller.getSnapshot();
      if (snap.playing) controller.skipAnimation();
      else if (snap.lastBattle) controller.replayBattle();
    });

    btnClose = el(doc, 'button', 'btn bt-ctl-btn bt-close-btn', '关闭');
    btnClose.type = 'button';
    btnClose.setAttribute('data-action', 'close');
    btnClose.setAttribute('aria-label', '关闭战斗页面');
    btnClose.addEventListener('click', () => controller.close());

    ctl.appendChild(btnSpeed);
    ctl.appendChild(btnSkip);
    ctl.appendChild(btnClose);
    topBar.appendChild(titleWrap);
    topBar.appendChild(ctl);

    bodyEl = el(doc, 'div', 'bt-body');

    dialogEl.appendChild(topBar);
    dialogEl.appendChild(bodyEl);
    modal.appendChild(dialogEl);

    toastLayer = el(doc, 'div', 'bt-toast-layer');
    toastLayer.setAttribute('aria-live', 'polite');

    root.appendChild(modal);
    root.appendChild(toastLayer);

    doc.addEventListener?.('keydown', onKeyDown);
  }

  function buildValleyBanner(eyebrowText, headingText, metaText, toneClass = '') {
    const banner = el(doc, 'section', `bt-banner ${toneClass}`.trim());
    const img = el(doc, 'img', 'bt-valley-img');
    img.src = 'battle-valley.svg';
    img.alt = '';
    img.setAttribute('aria-hidden', 'true');
    banner.appendChild(img);

    const shade = el(doc, 'div', 'bt-banner-shade');
    banner.appendChild(shade);

    const content = el(doc, 'div', 'bt-banner-content');
    if (eyebrowText) content.appendChild(el(doc, 'div', 'bt-eyebrow', eyebrowText));
    content.appendChild(el(doc, 'h3', 'bt-banner-heading', headingText));
    if (metaText) content.appendChild(el(doc, 'div', 'bt-banner-meta', metaText));
    banner.appendChild(content);
    return banner;
  }

  function buildHpBar(hp, maxHp) {
    const pct = clamp(Math.round((hp / Math.max(1, maxHp)) * 100), 0, 100);
    const wrap = el(doc, 'div', 'bt-hp-track');
    const fill = el(doc, 'div', 'bt-hp-fill');
    if (pct <= 25) fill.classList.add('is-low');
    else if (pct <= 55) fill.classList.add('is-mid');
    fill.style.width = `${pct}%`;
    wrap.appendChild(fill);
    return wrap;
  }

  function renderEncounterView(snap) {
    activeBattleRefs = null;
    const enc = snap.activeEnc;
    const p = snap.player;
    headerTitleEl.textContent = '荒野遭遇';
    headerSubEl.textContent = enc.enemy ? `前路遇敌 · ${enc.enemy}` : '战局一触即发';
    btnSpeed.classList.add('bt-hidden');
    btnSkip.classList.add('bt-hidden');

    clearNode(bodyEl);
    bodyEl.appendChild(buildValleyBanner(
      '遭遇战报',
      enc.enemy || '来敌',
      enc.leader ? `带队队长：${enc.leader}` : (p?.place ? `地点：${p.place}` : ''),
      'is-encounter',
    ));

    const descCard = el(doc, 'section', 'bt-card bt-enc-story');
    descCard.appendChild(el(doc, 'p', 'bt-story-text', enc.text || '前路阴影浮动，敌人正逼近而来。'));
    bodyEl.appendChild(descCard);

    // Roster section
    const rosterSec = el(doc, 'section', 'bt-card bt-roster-card');
    rosterSec.appendChild(el(doc, 'h4', 'bt-sec-title', '我方参战阵容'));
    const partyInfo = p?.partyInfo;
    const members = Array.isArray(partyInfo?.members) && partyInfo.members.length
      ? partyInfo.members.map(m => classifyPartyMember(m, partyInfo.leader || enc.leader))
      : p
        ? [{
          name: String(p.name || '旅人'),
          bg: p.bg ? String(p.bg) : '',
          hp: clamp(Number(p.hp) || 0, 0, Math.max(1, Number(p.maxHp) || Number(p.hp) || 1)),
          maxHp: Math.max(1, Number(p.maxHp) || Number(p.hp) || 1),
          place: p.place ? String(p.place) : '',
          isLeader: true,
          participating: true,
          reason: '独自迎战',
        }]
        : [];

    const activeList = members.filter(m => m.participating);
    const awayList = members.filter(m => !m.participating);

    const activeGrid = el(doc, 'div', 'bt-roster-grid');
    for (const m of activeList) {
      const card = el(doc, 'div', 'bt-member-card is-ready');
      const head = el(doc, 'div', 'bt-member-head');
      const nameWrap = el(doc, 'div', 'bt-member-name-wrap');
      nameWrap.appendChild(el(doc, 'span', 'bt-member-name', m.name));
      if (m.isLeader) nameWrap.appendChild(el(doc, 'span', 'bt-badge is-gold', '队长'));
      if (m.bg) nameWrap.appendChild(el(doc, 'span', 'bt-member-bg', m.bg));
      head.appendChild(nameWrap);
      head.appendChild(el(doc, 'span', 'bt-badge is-green', m.reason));
      card.appendChild(head);
      card.appendChild(buildHpBar(m.hp, m.maxHp));
      card.appendChild(el(doc, 'div', 'bt-hp-num', `生命 ${m.hp} / ${m.maxHp}`));
      activeGrid.appendChild(card);
    }
    rosterSec.appendChild(activeGrid);

    if (awayList.length) {
      rosterSec.appendChild(el(doc, 'div', 'bt-away-label', '未同地参战的队友'));
      const awayGrid = el(doc, 'div', 'bt-roster-grid is-away');
      for (const m of awayList) {
        const card = el(doc, 'div', 'bt-member-card is-away');
        const head = el(doc, 'div', 'bt-member-head');
        const nameWrap = el(doc, 'div', 'bt-member-name-wrap');
        nameWrap.appendChild(el(doc, 'span', 'bt-member-name', m.name));
        if (m.bg) nameWrap.appendChild(el(doc, 'span', 'bt-member-bg', m.bg));
        head.appendChild(nameWrap);
        head.appendChild(el(doc, 'span', 'bt-badge is-muted', m.reason));
        card.appendChild(head);
        card.appendChild(buildHpBar(m.hp, m.maxHp));
        card.appendChild(el(doc, 'div', 'bt-hp-num', `生命 ${m.hp} / ${m.maxHp}`));
        awayGrid.appendChild(card);
      }
      rosterSec.appendChild(awayGrid);
    }
    bodyEl.appendChild(rosterSec);

    // Actions / Spectator banner
    const actionSec = el(doc, 'section', 'bt-card bt-enc-actions');
    const opts = Array.isArray(enc.opts) ? enc.opts.filter(Boolean) : [];
    if (opts.length > 0) {
      actionSec.appendChild(el(doc, 'h4', 'bt-sec-title', '应对抉择'));
      const btnRow = el(doc, 'div', 'bt-opt-row');
      for (const opt of opts) {
        const isPrimary = opt === '战斗' || opt === '迎战';
        const btn = el(doc, 'button', `btn bt-opt-btn${isPrimary ? ' is-primary' : ''}`, opt);
        btn.type = 'button';
        btn.setAttribute('data-enc-opt', opt);
        btn.disabled = snap.commandPending;
        btn.addEventListener('click', () => {
          controller.markCommandSent(opt);
          sendCmd?.(opt);
        });
        btnRow.appendChild(btn);
      }
      actionSec.appendChild(btnRow);
      if (snap.commandPending) {
        actionSec.appendChild(el(doc, 'div', 'bt-pending-note', '指令已发出，正在结算战局……'));
      }
    } else {
      const leaderName = enc.leader || partyInfo?.leader || '队长';
      const banner = el(doc, 'div', 'bt-spectator-banner');
      banner.setAttribute('role', 'status');
      banner.appendChild(el(doc, 'div', 'bt-spectator-title', `由队长 ${leaderName} 决定如何应对`));
      banner.appendChild(el(doc, 'div', 'bt-spectator-sub', '战局打响后，双方 3D 二十面体掷骰与每轮攻防将自动同步呈现。'));
      actionSec.appendChild(banner);
    }
    bodyEl.appendChild(actionSec);
  }

  function buildDuel(snap, powerMeta) {
    const { lastBattle: b, displayRound: r, playing, roundSettled, displayRoundIndex } = snap;
    const waiting = b.live && !playing;
    const actor = waiting ? b.nextActor : r?.actor;
    const hero = snap.alliesSnapshot.find(m => m.name === actor) || snap.alliesSnapshot[0] || {};
    const stage = el(doc, 'section', 'bt-duel-stage');
    const impact = playing && roundSettled;
    const turn = waiting ? b.roundNumber : r?.round || 1;
    const max = b.live ? b.totalRounds : b.rounds.length;
    const label = el(doc, 'div', 'bt-turn', `第 ${turn} / ${max} 回合`);
    stage.appendChild(label);
    const item = waiting && b.itemFx;
    const ranged = /bow|sling|arbalest/.test(hero.weapon);
    const effect = item ? (item.key === 'fire_flask' ? 'fire' : 'restore')
      : impact ? (r.margin < 0 ? 'claw' : ranged ? 'arrow' : 'slash') : '';
    if (effect) stage.classList.add('fx-' + effect);
    const hpIndex = displayRoundIndex - (roundSettled ? 0 : 1);
    const enemyHp = waiting || (snap.finished && snap.inspectingRound < 0) ? b.enemy.hpPct
      : b.battleId ? Math.max(1, 100 - 2 * Math.max(0, b.rounds[hpIndex]?.score || 0)) : undefined;
    for (const foe of [false, true]) {
      const side = el(doc, 'div', 'bt-fighter ' + (foe ? 'is-foe' : 'is-hero'));
      const title = el(doc, 'div', 'bt-fighter-name', foe ? b.enemy.name : hero.name || '冒险者');
      const pic = el(doc, 'div', 'bt-portrait');
      pic.appendChild(fighter(doc, hero, foe ? b.enemy.sprite : null));
      side.appendChild(pic);
      side.appendChild(title);
      if (foe) {
        side.appendChild(el(doc, 'span', 'bt-fighter-note', enemyHp == null
          ? `战力 ${Math.round(b.enemy.power)}` : `敌势 ${Math.round(enemyHp)}%`));
      } else {
        side.appendChild(el(doc, 'span', 'bt-fighter-note', `生命 ${hero.hp || 0} / ${hero.maxHp || 0}`));
      }
      stage.appendChild(side);
    }
    stage.appendChild(el(doc, 'div', 'bt-strike'));
    stage.appendChild(el(doc, 'div', 'bt-duel-meta', powerMeta));
    return stage;
  }

  function buildTurnControls(b) {
    const deck = el(doc, 'section', 'bt-turn-controls');
    const status = el(doc, 'div', 'bt-action-note', b.feedback || b.itemFx?.text || (b.canAct
      ? '轻点掷骰，或按住蓄力后松开。60 秒后自动代掷。'
      : `轮到 ${b.nextActor} 主攻，等待队友掷骰。`));
    status.setAttribute('role', 'status');
    const roll = el(doc, 'button', 'bt-roll-cta', b.canAct ? '掷出 D20' : `等待 ${b.nextActor}`);
    roll.type = 'button';
    roll.disabled = !b.canAct;
    const buttons = [roll];
    const act = (verb, suffix = '') => {
      if (roll.disabled || controller.getSnapshot().lastBattle !== b) return;
      const sent = sendCmd?.(`${verb} ${b.battleId} ${b.roundNumber}${suffix}`);
      if (sent === false) {
        status.textContent = '连接已断开，重连后可继续战斗。';
        return;
      }
      for (const button of buttons) button.disabled = true;
      status.textContent = '正在等待战场回应…';
    };
    const release = () => {
      roll.classList.remove('is-charging');
      dialogEl.classList.remove('is-charging');
    };
    const charge = () => {
      if (roll.disabled) return;
      roll.classList.add('is-charging');
      dialogEl.classList.add('is-charging');
    };
    roll.addEventListener('pointerdown', e => {
      if (e.button === 0 && e.isPrimary) {
        roll.setPointerCapture?.(e.pointerId);
        charge();
      }
    });
    roll.addEventListener('keydown', e => { if (e.key === ' ' && !e.repeat) charge(); });
    for (const evt of ['keyup', 'blur', 'pointercancel', 'pointerup', 'lostpointercapture']) {
      roll.addEventListener(evt, release);
    }
    roll.addEventListener('contextmenu', e => e.preventDefault());
    roll.addEventListener('click', () => act('战中掷骰'));
    deck.appendChild(roll);
    deck.appendChild(status);
    const belt = el(doc, 'div', 'bt-belt');
    belt.appendChild(el(doc, 'span', 'bt-belt-label', '战中腰包'));
    if (!b.combatBag.length) {
      belt.appendChild(el(doc, 'span', 'bt-empty', '暂无药剂，可在城镇店铺补给。'));
    }
    for (const it of b.combatBag) {
      const chip = el(doc, 'button', 'bt-item-chip');
      chip.type = 'button';
      chip.setAttribute('data-item', it.key);
      chip.disabled = !b.canAct || !b.canUseItem || !it.count;
      chip.title = it.desc;
      chip.appendChild(potion(doc, it.key));
      const desc = el(doc, 'span', '', `${it.name} ×${it.count}`);
      desc.appendChild(el(doc, 'small', '', it.desc));
      chip.appendChild(desc);
      chip.addEventListener('click', () => act('战中使用', ' ' + it.key));
      belt.appendChild(chip);
      buttons.push(chip);
    }
    deck.appendChild(belt);
    return deck;
  }

  function renderBattleView(snap) {
    const battle = snap.lastBattle;
    const round = snap.displayRound;
    const roundIdx = snap.displayRoundIndex;
    const totalRounds = battle.rounds.length;
    const settled = snap.roundSettled || snap.finished || snap.inspectingRound >= 0;

    headerTitleEl.textContent = battle.kind === 'gang' ? '剿匪对决' : '荒野激战';
    headerSubEl.textContent = `${battle.enemy.name}${battle.odds ? ` · ${battle.odds}` : ''}`;

    btnSpeed.classList.remove('bt-hidden');
    btnSpeed.textContent = `${snap.speed}x`;
    btnSpeed.classList.toggle('is-fast', snap.speed === 2);

    btnSkip.classList.toggle('bt-hidden', battle.live && !snap.playing);
    btnSkip.textContent = snap.playing ? '跳过动画' : '重播本场';

    clearNode(bodyEl);

    // Keep the active turn and its controls in view after a player inspected the roster.
    if (snap.playing && !settled || battle.live && !snap.playing) bodyEl.scrollTop = 0;
    const powerMeta = [
      battle.power ? `我方战力 ${Math.round(battle.power)}` : '',
      battle.enemy.power ? `敌方战力 ${Math.round(battle.enemy.power)}` : '',
      battle.odds || '',
    ].filter(Boolean).join('  ·  ');

    bodyEl.appendChild(buildDuel(snap, powerMeta));
    if (battle.live && !snap.playing) bodyEl.appendChild(buildTurnControls(battle));

    // Situational tags
    if (battle.tags.length) {
      const tagStrip = el(doc, 'div', 'bt-tags');
      for (const t of battle.tags) tagStrip.appendChild(el(doc, 'span', 'bt-tag', t));
      bodyEl.appendChild(tagStrip);
    }

    // Round tabs for replay / inspection
    if (totalRounds > 0 && !battle.live) {
      const tabBar = el(doc, 'div', 'bt-round-tabs');
      tabBar.setAttribute('role', 'tablist');
      tabBar.setAttribute('aria-label', '回合战报切换');
      battle.rounds.forEach((r, idx) => {
        const unlocked = idx < snap.revealedCount || snap.finished;
        const active = idx === roundIdx;
        const tab = el(doc, 'button', 'bt-round-tab');
        tab.type = 'button';
        tab.setAttribute('role', 'tab');
        tab.setAttribute('data-round-index', String(idx));
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
        tab.disabled = !unlocked;
        if (active) tab.classList.add('is-active');
        if (unlocked) {
          tab.classList.add(r.margin > 0 ? 'is-win' : r.margin < 0 ? 'is-loss' : 'is-even');
        }
        const dotEl = el(doc, 'span', 'bt-round-dot');
        tab.appendChild(dotEl);
        tab.appendChild(el(doc, 'span', 'bt-round-label', `R${r.round} · ${r.actor}`));
        tab.addEventListener('click', () => controller.selectRound(idx));
        tabBar.appendChild(tab);
      });
      bodyEl.appendChild(tabBar);
    }

    // Main 3D D20 arena
    let leftCanvas = null;
    let rightCanvas = null;
    if (round) {
      const arena = el(doc, 'section', 'bt-card bt-arena');

      const actorBar = el(doc, 'div', 'bt-actor-bar');
      actorBar.appendChild(el(doc, 'span', 'bt-actor-pill', `${battle.live && !snap.playing ? '上轮' : '本轮'}主攻：${round.actor}`));
      if (snap.inspectingRound >= 0) {
        actorBar.appendChild(el(doc, 'span', 'bt-inspect-pill', '回看定格'));
      } else if (snap.playing && !settled) {
        actorBar.appendChild(el(doc, 'span', 'bt-rolling-pill', '掷骰中……'));
      }
      arena.appendChild(actorBar);

      const diceRow = el(doc, 'div', 'bt-dice-row');

      // Player side
      const leftSide = el(doc, 'div', 'bt-die-side is-ally');
      leftSide.appendChild(el(doc, 'div', 'bt-side-name', round.actor));
      leftCanvas = el(doc, 'canvas', 'bt-die-canvas');
      leftCanvas.setAttribute('aria-label', `${round.actor} 二十面骰子`);
      prepCanvas(leftCanvas, win, 240, 216);
      leftSide.appendChild(leftCanvas);

      const leftScore = el(doc, 'div', 'bt-die-readout');
      leftScore.appendChild(el(doc, 'div', 'bt-nat-big', settled ? String(round.player.nat) : '…'));
      leftScore.appendChild(el(doc, 'div', 'bt-formula', settled ? formatRollFormula(round.player) : '二十面体翻滚中'));
      leftSide.appendChild(leftScore);

      // Center VS + Advantage meter
      const centerCol = el(doc, 'div', 'bt-vs-col');
      centerCol.appendChild(el(doc, 'div', 'bt-vs-mark', 'VS'));
      const marginClass = !settled ? 'is-pending' : round.margin > 0 ? 'is-green' : round.margin < 0 ? 'is-red' : 'is-gold';
      const marginText = !settled
        ? '交锋中'
        : round.margin > 0
          ? `本轮净胜 +${round.margin}`
          : round.margin < 0
            ? `本轮受挫 ${round.margin}`
            : '本轮势均力敌';
      centerCol.appendChild(el(doc, 'div', `bt-margin-badge ${marginClass}`, marginText));

      const advWrap = el(doc, 'div', 'bt-adv-wrap');
      const scoreVal = settled ? round.score : (roundIdx > 0 ? battle.rounds[roundIdx - 1].score : 0);
      const advHead = el(doc, 'div', 'bt-adv-head');
      advHead.appendChild(el(doc, 'span', 'bt-adv-label', '累计优势'));
      advHead.appendChild(el(doc, 'span', `bt-adv-num ${scoreVal > 0 ? 'is-green' : scoreVal < 0 ? 'is-red' : ''}`, fmtSigned(scoreVal)));
      advWrap.appendChild(advHead);

      const advTrack = el(doc, 'div', 'bt-adv-track');
      advTrack.appendChild(el(doc, 'div', 'bt-adv-mid'));
      const advFill = el(doc, 'div', `bt-adv-fill ${scoreVal >= 0 ? 'is-ally' : 'is-enemy'}`);
      const mag = clamp(Math.abs(scoreVal) / 30, 0, 1) * 50;
      if (scoreVal >= 0) {
        advFill.style.left = '50%';
        advFill.style.width = `${mag}%`;
      } else {
        advFill.style.left = `${50 - mag}%`;
        advFill.style.width = `${mag}%`;
      }
      advTrack.appendChild(advFill);
      advWrap.appendChild(advTrack);
      centerCol.appendChild(advWrap);

      // Enemy side
      const rightSide = el(doc, 'div', 'bt-die-side is-enemy');
      rightSide.appendChild(el(doc, 'div', 'bt-side-name', battle.enemy.name));
      rightCanvas = el(doc, 'canvas', 'bt-die-canvas');
      rightCanvas.setAttribute('aria-label', `${battle.enemy.name} 二十面骰子`);
      prepCanvas(rightCanvas, win, 240, 216);
      rightSide.appendChild(rightCanvas);

      const rightScore = el(doc, 'div', 'bt-die-readout');
      rightScore.appendChild(el(doc, 'div', 'bt-nat-big', settled ? String(round.enemy.nat) : '…'));
      rightScore.appendChild(el(doc, 'div', 'bt-formula', settled ? formatRollFormula(round.enemy) : '二十面体翻滚中'));
      rightSide.appendChild(rightScore);

      diceRow.appendChild(leftSide);
      diceRow.appendChild(centerCol);
      diceRow.appendChild(rightSide);
      arena.appendChild(diceRow);

      // Badges & round narration
      if (settled) {
        const badges = extractRoundBadges(round);
        if (badges.length) {
          const badgeRow = el(doc, 'div', 'bt-badge-row');
          for (const b of badges) badgeRow.appendChild(el(doc, 'span', `bt-badge is-${b.tone}`, b.text));
          arena.appendChild(badgeRow);
        }
        if (round.desc) {
          arena.appendChild(el(doc, 'p', 'bt-round-desc', round.desc));
        }
      } else {
        arena.appendChild(el(doc, 'p', 'bt-round-desc is-muted', '双方亮出兵刃，二十面体正在空中翻滚落定……'));
      }

      bodyEl.appendChild(arena);
    }

    // Allies HP & floating damage panel
    if (snap.alliesSnapshot.length) {
      const alliesCard = el(doc, 'section', 'bt-card bt-allies-card');
      alliesCard.appendChild(el(doc, 'h4', 'bt-sec-title', '参战同伴状态'));
      const grid = el(doc, 'div', 'bt-roster-grid');
      for (const ally of snap.alliesSnapshot) {
        const isActor = ally.name === (battle.live && !snap.playing ? battle.nextActor : round?.actor);
        const card = el(doc, 'div', `bt-member-card is-ready${isActor ? ' is-actor' : ''}${ally.hp <= 0 ? ' is-down' : ''}`);
        const head = el(doc, 'div', 'bt-member-head');
        const nameWrap = el(doc, 'div', 'bt-member-name-wrap');
        nameWrap.appendChild(el(doc, 'span', 'bt-member-name', ally.name));
        if (isActor) nameWrap.appendChild(el(doc, 'span', 'bt-badge is-gold', '主攻'));
        if (ally.bg) nameWrap.appendChild(el(doc, 'span', 'bt-member-bg', ally.bg));
        head.appendChild(nameWrap);
        if (settled && ally.damage > 0) {
          const dmgEl = el(doc, 'span', 'bt-dmg-pop', `-${ally.damage}`);
          head.appendChild(dmgEl);
        } else if (ally.hp <= 0) {
          head.appendChild(el(doc, 'span', 'bt-badge is-red', '倒地'));
        }
        card.appendChild(head);
        card.appendChild(buildHpBar(ally.hp, ally.maxHp));
        card.appendChild(el(doc, 'div', 'bt-hp-num', `生命 ${ally.hp} / ${ally.maxHp}`));
        grid.appendChild(card);
      }
      alliesCard.appendChild(grid);
      bodyEl.appendChild(alliesCard);
    }

    // Outcome / aftermath panel (shown once all rounds finished)
    if (snap.finished) {
      const outcome = el(doc, 'section', `bt-card bt-outcome ${battle.win ? 'is-win' : 'is-loss'}`);
      const head = el(doc, 'div', 'bt-outcome-head');
      const verdictText = battle.win
        ? (battle.slain ? '凯旋胜利 · 斩除劲敌' : '战局胜利')
        : '战局败北 · 暂避锋芒';
      head.appendChild(el(doc, 'h4', 'bt-outcome-title', verdictText));
      head.appendChild(el(doc, 'span', `bt-badge ${battle.win ? 'is-green' : 'is-red'}`, `最终优势 ${fmtSigned(battle.score)}`));
      outcome.appendChild(head);

      const list = el(doc, 'ul', 'bt-aftermath-list');
      const items = battle.aftermath.length
        ? battle.aftermath
        : [battle.win ? `成功击退了${battle.enemy.name}。` : `未能压制${battle.enemy.name}，只能重整旗鼓。`];
      for (const line of items) list.appendChild(el(doc, 'li', 'bt-aftermath-item', line));
      outcome.appendChild(list);

      const foot = el(doc, 'div', 'bt-outcome-foot');
      const replayBtn = el(doc, 'button', 'btn bt-opt-btn', '重播本场');
      replayBtn.type = 'button';
      replayBtn.addEventListener('click', () => controller.replayBattle());
      const doneBtn = el(doc, 'button', 'btn bt-opt-btn is-primary', '收起战报');
      doneBtn.type = 'button';
      doneBtn.addEventListener('click', () => controller.close());
      foot.appendChild(replayBtn);
      foot.appendChild(doneBtn);
      outcome.appendChild(foot);
      bodyEl.appendChild(outcome);
    }

    activeBattleRefs = { leftCanvas, rightCanvas };
  }

  function renderGuideView(snap) {
    activeBattleRefs = null;
    const p = snap.player;
    headerTitleEl.textContent = '战备与掷骰法则';
    headerSubEl.textContent = '物理二十面体 · 多人并肩作战';
    btnSpeed.classList.add('bt-hidden');
    btnSkip.classList.add('bt-hidden');

    clearNode(bodyEl);
    bodyEl.appendChild(buildValleyBanner(
      '铁杉战备厅',
      '暂无正在进行的战报',
      p ? `${p.name}${p.bg ? ` · ${p.bg}` : ''}` : '踏上荒野或接取委托即可开启对决',
      'is-guide',
    ));

    // Current readiness card
    const readyCard = el(doc, 'section', 'bt-card bt-ready-card');
    readyCard.appendChild(el(doc, 'h4', 'bt-sec-title', '当前战备状态'));
    if (p) {
      const members = Array.isArray(p.partyInfo?.members) && p.partyInfo.members.length
        ? p.partyInfo.members.map(m => classifyPartyMember(m, p.partyInfo.leader))
        : [{
          name: String(p.name || '旅人'),
          bg: p.bg ? String(p.bg) : '',
          hp: clamp(Number(p.hp) || 0, 0, Math.max(1, Number(p.maxHp) || Number(p.hp) || 1)),
          maxHp: Math.max(1, Number(p.maxHp) || Number(p.hp) || 1),
          isLeader: true,
          participating: true,
          reason: '独行备战',
        }];
      const grid = el(doc, 'div', 'bt-roster-grid');
      for (const m of members) {
        const card = el(doc, 'div', `bt-member-card ${m.participating ? 'is-ready' : 'is-away'}`);
        const head = el(doc, 'div', 'bt-member-head');
        const nw = el(doc, 'div', 'bt-member-name-wrap');
        nw.appendChild(el(doc, 'span', 'bt-member-name', m.name));
        if (m.isLeader) nw.appendChild(el(doc, 'span', 'bt-badge is-gold', '队长'));
        if (m.bg) nw.appendChild(el(doc, 'span', 'bt-member-bg', m.bg));
        head.appendChild(nw);
        head.appendChild(el(doc, 'span', `bt-badge ${m.participating ? 'is-green' : 'is-muted'}`, m.reason));
        card.appendChild(head);
        card.appendChild(buildHpBar(m.hp, m.maxHp));
        card.appendChild(el(doc, 'div', 'bt-hp-num', `生命 ${m.hp} / ${m.maxHp}`));
        grid.appendChild(card);
      }
      readyCard.appendChild(grid);
    } else {
      readyCard.appendChild(el(doc, 'p', 'bt-story-text', '尚未接入角色状态，进入世界后此处将实时展示你与同伴的血量与参战备战状态。'));
    }
    bodyEl.appendChild(readyCard);

    // D20 rules & showcase dice
    const rulesCard = el(doc, 'section', 'bt-card bt-rules-card');
    rulesCard.appendChild(el(doc, 'h4', 'bt-sec-title', 'D20 掷骰与协作法则'));

    const previewRow = el(doc, 'div', 'bt-guide-dice');
    const cAlly = el(doc, 'canvas', 'bt-guide-canvas');
    cAlly.setAttribute('aria-hidden', 'true');
    prepCanvas(cAlly, win, 240, 216);
    drawDie(cAlly, 20, 1, false);
    const cEnemy = el(doc, 'canvas', 'bt-guide-canvas');
    cEnemy.setAttribute('aria-hidden', 'true');
    prepCanvas(cEnemy, win, 240, 216);
    drawDie(cEnemy, 1, 1, true);
    previewRow.appendChild(cAlly);
    previewRow.appendChild(cEnemy);
    rulesCard.appendChild(previewRow);

    const list = el(doc, 'ul', 'bt-rule-list');
    const rules = [
      '轮到你主攻时，轻点掷骰或按住蓄力再松开。蓄力只影响动作，点数由服务器决定。每轮限时 60 秒，超时自动代掷。',
      '每轮可在掷骰前用一件战中道具。生命药水疗伤，铁血药剂加强攻势，石肤圣油减伤，火油瓶压制敌势。',
      '大成功与大失败：掷出自然 20 触发大成功并获得高额优势；自然 1 触发大失败（半身人自带好运可重掷一次 1 点）。',
      '多人轮流主攻：与队友会合于同地后，每一回合将由参战同伴轮流担任主攻，战况、损血与战利品实时同步。',
      '并肩体验指引：前往任意城镇的委托板，接取双人委托『暮色巡防』或荒野狩猎，即可与友人并肩迎战。',
    ];
    for (const r of rules) list.appendChild(el(doc, 'li', 'bt-rule-item', r));
    rulesCard.appendChild(list);
    bodyEl.appendChild(rulesCard);
  }

  function syncModal(snap) {
    if (!modal) return;
    dialogEl.classList.remove('is-charging');
    dialogEl.setAttribute('data-phase', snap.view !== 'battle' ? snap.view
      : snap.playing ? 'rolling' : snap.lastBattle?.live ? 'await_roll' : 'finished');
    if (!snap.open) {
      modal.classList.add('bt-hidden');
      stopBattleTimers();
      return;
    }
    modal.classList.remove('bt-hidden');
    if (snap.view === 'encounter' && snap.activeEnc) {
      renderEncounterView(snap);
    } else if (snap.view === 'battle' && snap.lastBattle) {
      renderBattleView(snap);
    } else {
      renderGuideView(snap);
    }
  }

  function renderStaticBattleDice(snap) {
    const round = snap.displayRound;
    if (!round || !activeBattleRefs) return;
    if (activeBattleRefs.leftCanvas) drawDie(activeBattleRefs.leftCanvas, round.player.nat, 1, false);
    if (activeBattleRefs.rightCanvas) drawDie(activeBattleRefs.rightCanvas, round.enemy.nat, 1, true);
  }

  function startCurrentRoundAnimation(snap) {
    stopBattleTimers();
    const round = snap.displayRound;
    if (!round || !activeBattleRefs) return;

    const reduced = prefersReducedMotion(win);
    const speed = snap.speed || 1;
    const rollMs = reduced ? 0 : Math.round((snap.lastBattle.battleId ? 2260 : 1420) / speed);
    const holdMs = reduced ? Math.round(520 / speed) : Math.round(980 / speed);

    safeSfx('dice', '🎲');

    if (rollMs <= 0) {
      controller.settleCurrentRound();
      renderStaticBattleDice(controller.getSnapshot());
      safeSfx('combat', round.margin >= 0 ? '⚔ 挥刃' : '⚔');
      roundTimer = setTimeout(() => {
        roundTimer = null;
        controller.advanceRound();
      }, holdMs);
      return;
    }

    const startTime = nowMs();
    const step = (ts) => {
      const elapsed = Math.max(0, (ts || nowMs()) - startTime);
      const t = clamp(elapsed / rollMs, 0, 1);
      if (activeBattleRefs?.leftCanvas) drawDie(activeBattleRefs.leftCanvas, round.player.nat, Math.min(1, t / 0.76), false);
      if (activeBattleRefs?.rightCanvas) drawDie(activeBattleRefs.rightCanvas, round.enemy.nat, Math.max(0, (t - 0.24) / 0.76), true);
      if (t < 1) {
        rafId = scheduleFrame(step);
        return;
      }
      rafId = null;
      controller.settleCurrentRound();
      safeSfx('combat', round.margin >= 0 ? '⚔ 挥刃' : '⚔');
      renderStaticBattleDice(controller.getSnapshot());
      const curSpeed = controller.getSnapshot().speed || 1;
      roundTimer = setTimeout(() => {
        roundTimer = null;
        controller.advanceRound();
      }, Math.round(980 / curSpeed));
    };
    rafId = scheduleFrame(step);
  }

  function syncRollToast(snap) {
    if (!toastLayer) return;
    stopRollTimers();
    const toast = snap.rollToast;
    if (!toast) {
      clearNode(toastLayer);
      return;
    }

    const verdict = getRollVerdict(toast);
    const card = el(doc, 'div', `bt-toast is-${verdict.tone}`);
    card.setAttribute('role', 'status');
    card.setAttribute('data-roll-id', String(toast.id));

    const canvas = el(doc, 'canvas', 'bt-toast-canvas');
    canvas.setAttribute('aria-hidden', 'true');
    prepCanvas(canvas, win, 240, 216);

    const info = el(doc, 'div', 'bt-toast-info');
    const head = el(doc, 'div', 'bt-toast-head');
    head.appendChild(el(doc, 'span', 'bt-toast-label', toast.label));
    head.appendChild(el(doc, 'span', `bt-badge is-${verdict.tone}`, verdict.text));
    info.appendChild(head);

    const detail = toast.dc != null
      ? `${formatRollFormula(toast)}  对  难度 ${toast.dc}`
      : formatRollFormula(toast);
    info.appendChild(el(doc, 'div', 'bt-toast-formula', detail));

    if (toast.lucky) {
      info.appendChild(el(doc, 'div', 'bt-toast-lucky', '半身人好运 · 重掷了 1 点'));
    }

    const closeBtn = el(doc, 'button', 'bt-toast-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭检定提示');
    closeBtn.addEventListener('click', () => controller.dismissRoll(toast.id));

    card.appendChild(canvas);
    card.appendChild(info);
    card.appendChild(closeBtn);

    clearNode(toastLayer);
    toastLayer.appendChild(card);

    const isNew = toast.id !== lastRenderedRollId;
    lastRenderedRollId = toast.id;

    if (isNew) safeSfx('dice', '🎲');

    const reduced = prefersReducedMotion(win);
    if (reduced || !isDie(toast.nat)) {
      if (isDie(toast.nat)) drawDie(canvas, toast.nat, 1, false);
    } else {
      const dur = 640;
      const startTime = nowMs();
      const tick = (ts) => {
        const t = clamp(Math.max(0, (ts || nowMs()) - startTime) / dur, 0, 1);
        drawDie(canvas, toast.nat, t, false);
        if (t < 1) rollRafId = scheduleFrame(tick);
        else rollRafId = null;
      };
      rollRafId = scheduleFrame(tick);
    }

    rollHideTimer = setTimeout(() => {
      rollHideTimer = null;
      controller.dismissRoll(toast.id);
    }, 4800);
  }

  return {
    inProgress: () => Boolean(controller.getSnapshot().lastBattle?.live),
    handle(m) {
      controller.handle(m);
    },
    open() {
      controller.open();
    },
    reset() {
      stopBattleTimers();
      stopRollTimers();
      lastRenderedRollId = 0;
      activeBattleRefs = null;
      controller.reset();
    },
  };
}
