'use strict';
// Player layer: characters, commands, travel, combat, trade, contracts and multiplayer interaction.
const D = require('./data');
const WG = require('./worldgen');
const travel = require('./travel');
const { clamp } = require('./sim');

const N = WG.N;
const rand = (a, b) => a + Math.random() * (b - a);
const irand = (a, b) => Math.floor(rand(a, b + 1));
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const NAME_RE = /^[\u4e00-\u9fa5A-Za-z0-9_·]{2,12}$/;
const RELICS = ['镶银的古酒杯', '褪色的王冠残片', '刻着符文的铜护符', '古代金币袋', '象牙小雕像', '镀金的圣骨匣', '锈蚀的骑士纹章', '古老的羊皮地图', '锈蚀的青铜镜', '破损的象牙梳', '褪色王室徽章', '无字墓碑拓片', '古代银币串', '黑曜石祭刀'];

const HELP = `【常用指令】（也可直接点击下方按钮或右侧“指南”面板）
看 —— 观察四周　　状态 —— 查看角色　　背包 —— 查看物品　　地图 —— 已知地点
去 <地名> —— 沿路立即前往（也可点击地图）　　走 <东/南/西/北…> —— 移动一格
传送 [完整地名] —— 花银钱瞬抵已到过之地。所有传送仅限本人，队友不会跟随
遭遇解除后，输入“继续赶路”走完余程，或“停”放弃路线
市场 / 买 <货物> <数量> / 卖 <货物> <数量>　　商店 / 装备 <物品> / 卸下 <物品>
制作 [配方] —— 裁绷带、熬药膏、配解毒散、借铁匠炉铸剑编甲　　使用 <磨刀石/药膏/解毒散>
委托 / 接受 <编号> / 交付 / 放弃 <编号>　　发布 —— 托管赏金发布玩家收购或悬赏契约
产业 / 置业 <宅院|铺面|田庄> / 存入 <钱|货|物> / 取出 <钱|货|物> / 领取 —— 世代传承的房产库房
拜见 [献金] —— 觐见领主或君主求取自由市民、骑士或世袭男爵封邑　　封邑 [收税|赈济|募兵]
人物 / 交谈 <人名或职务> [话]　　打听 —— 酒馆传闻　　留言 [内容] —— 酒馆木牌留言
吃 / 喝酒 / 休息 [小时] / 用药　　赌骰 [赌注] —— 酒馆掷骰　　祈祷 / 施舍 [钱] —— 教堂祈福疗疫
比武 —— 参加城中举办的比武大会　　打工 / 打猎 / 采集 / 搜索
探索 —— 在古遗迹逐层深入（拆阱/撬锁/潜行/祈告/死战守墓亡灵），撤离 —— 带着战利品离开（战败则行囊尽失）
占卜 —— 焚草骨卜探查凶兽、强盗与遗迹宝气　　听曲 —— 在酒馆听吟游诗人传唱英雄事迹
藏宝图 / 挖宝 —— 查看随身藏宝图并在金色虚线搜寻圈内掘宝
系统 [放弃] —— 查看罕世奇遇《命运契书》试炼　　问魂 [话] —— 查看或与寄宿的大能古魂交谈
使用 <夜视魔药/铁血秘药/古符护石/禁忌秘卷> —— 低魔秘术有奇效，但会招来教会的异端嫌疑（祈祷、施舍可洗刷）
攻击 <目标>　　遭遇时：战斗 / 逃跑 / 交钱 / 谈判（全 D20 骰检定：20点大成功，1点大失败）
说 <话> / 喊 <话> / 密 <玩家> <话>　　给 <玩家> <钱|货|物> [数量]
交易 <玩家> <货或物> [数量] <价钱> —— 对方回“成交”或“拒绝”
谁 / 邀请组队 <名字> / 接受组队 / 拒绝组队 / 跟随 <名字> / 会合 / 队伍 / 队聊 <内容> / 离队 / 解散队伍
好友 / 加好友 <名字> / 接受好友 [名字] / 拒绝好友 [名字] / 删好友 <名字> / 传送好友 <名字> —— 互加好友后可免费传送至身边
团队委托 / 接受团队委托 <编号> / 迎战委托 / 交付团队委托 / 放弃团队委托 —— 职业按出身计算
结社 [创立|邀请|加入|捐献|拨款|退出] / 社聊 <话> —— 组建佣兵团或商会，共享舆图与作战加成
参军 [随军|守城] / 军务 / 退伍　　打劫 <玩家>（荒野行凶会被官府通缉） / 赎罪
家谱 —— 家族历代事迹　　史书 —— 史官编年　　天气
【钱币】1金币 = 100银币，1银币 = 100铜币`;

class Game {
  constructor(world, store, narrator) {
    this.w = world; this.store = store; this.nar = narrator;
    this.players = new Map(); // uid -> player (online only)
    this.socks = new Map();   // uid -> ws
    this.spectators = new Set();
    this.byName = new Map();  // name -> uid (online)
    this.indexParties();
    world.hooks = {
      local: (x, y, text, r) => this.onLocal(x, y, text, r),
      chronicle: () => {}, rumor: () => {},
    };
    world.flavor = (w, sid) => narrator.flavorEvent(w, sid);
    world.escortPower = (c) => this.escortPower(c);
    world.onCaravanFight = (c, g, won, kills) => this.onCaravanFight(c, g, won, kills);
    world.onCaravanArrive = (c) => this.onCaravanArrive(c);
    // military & fief participation (wrapped so a bug in the player layer never breaks the simulation)
    const safe = (name) => (...a) => { try { return this[name](...a); } catch (e) { console.error('hook ' + name, e); return 0; } };
    for (const h of ['armyBonus', 'garrisonBonus', 'onFieldBattle', 'onSiegeDay', 'onSiegeLifted', 'onCapture', 'onArmyDisband', 'onFiefLost']) world[h] = safe(h);
    world.onDay = () => {
      for (const p of [...this.players.values()]) {
        if (p.dead || !p._online) continue;
        if (p._battle) { p._battle.newDay = true; continue; }
        try { this.serviceDay(p); this.lifeDay(p); this.accrueEstates(p); } catch (e) { console.error('onDay player', e); }
      }
    };
    world.st.slain = world.st.slain || {};
  }

  // ------------------------------------------------------------ messaging
  send(uid, obj) { const ws = this.socks.get(uid); if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
  msg(uid, k, text) { this.send(uid, { t: 'msg', k, text }); }
  seq(uids, lines, k = 'combat', gap = 800) {
    lines.forEach((line, i) => setTimeout(() => uids.forEach((u) => { const p = this.players.get(u); if (!(p && p.dead && k === 'combat')) this.msg(u, k, line); }), i * gap));
  }
  broadcastAll(obj) {
    const s = JSON.stringify(obj);
    for (const ws of this.socks.values()) if (ws.readyState === 1) ws.send(s);
    for (const ws of this.spectators) if (ws.readyState === 1) ws.send(s);
  }
  playersAt(x, y, except) { return [...this.players.values()].filter((p) => p._online && p.x === x && p.y === y && p.uid !== except && !p.dead); }
  onLocal(x, y, text, r) {
    for (const p of this.players.values()) if (Math.max(Math.abs(p.x - x), Math.abs(p.y - y)) <= r) this.msg(p.uid, 'event', text);
  }

  // ------------------------------------------------------------ fog of war
  fog(p) {
    if (!p._fog) { p._fog = p.known ? new Uint8Array(Buffer.from(p.known, 'base64')) : new Uint8Array(Math.ceil(N / 8)); if (p._fog.length < Math.ceil(N / 8)) { const f = new Uint8Array(Math.ceil(N / 8)); f.set(p._fog); p._fog = f; } }
    return p._fog;
  }
  reveal(p, x, y, r) {
    const f = this.fog(p);
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const nx = x + dx, ny = y + dy; if (!WG.inb(nx, ny) || dx * dx + dy * dy > r * r + 1) continue;
      const i = ny * WG.W + nx; if (!(f[i >> 3] & (1 << (i & 7)))) { f[i >> 3] |= 1 << (i & 7); p._fogDirty = true; }
    }
  }
  knows(p, x, y) { const i = y * WG.W + x; return !!(this.fog(p)[i >> 3] & (1 << (i & 7))); }

  // ------------------------------------------------------------ characters
  newPlayer(uid, name, bg, race = 'human') {
    const w = this.w;
    if (!D.BACKGROUNDS[bg]) bg = 'farmer';
    const B = D.BACKGROUNDS[bg];
    if (!D.RACES[race]) race = 'human';
    const R = D.RACES[race];
    const starts = w.geo.settlements.filter((s) => (s.type === 'village' || s.type === 'town') && w.st.settlements[s.id] && !w.st.settlements[s.id].siege && !w.st.settlements[s.id].famine);
    const s = pick(starts.length ? starts : w.geo.settlements.filter((x) => w.st.settlements[x.id]));
    const skills = { ...B.skills };
    for (const [k, v] of Object.entries(R.skills || {})) skills[k] = Math.max(0, (skills[k] || 0) + v);
    const p = {
      uid, name, bg, race, created: Date.now(), x: s.x, y: s.y, sid: s.id, home: s.id,
      hp: R.hp, hunger: 20, fatigue: 10, gold: B.gold, goods: { ...B.goods }, items: ['fire_flask', 'healing_potion'], relics: [],
      equip: { weapon: null, armor: null, helmet: null, shield: null, cloak: null, mount: null, relic: null }, skills,
      xp: { combat: 0, trade: 0, speech: 0, survival: 0 }, rep: { s: {}, f: {} },
      travel: null, busy: null, enc: null, contracts: [], letters: [], escort: null, leader: null, partyPaid: {},
      stats: { kills: 0, deliveries: 0, tiles: 0, deaths: 0 }, known: null, lastSeen: Date.now(),
      age0: irand(R.age[0], R.age[1]), bornT: w.st.time, gen: 1, lineage: [], meritBy: {}, banned: {},
      title: null, knightOf: null, service: null, sick: null, dead: null, feud: null,
      estates: {}, citizenship: {}, guild: null, sharp: 0, smoke: 0, courageUntil: 0, silverOilUntil: 0, poisonOilUntil: 0, holyUntil: 0, lastEstateDay: w.day,
      heresy: 0, delve: null, delveCd: {}, sightUntil: 0, furyUntil: 0, blessUntil: 0, ward: 0,
      tmaps: [], sys: null, soul: null, fortuneCd: 0, buffApplied: { combat: 0, trade: 0, speech: 0, survival: 0 },
      visited: [s.id],
    };
    if (R.repPenalty) for (const fid of Object.keys(w.st.factions)) p.rep.f[fid] = R.repPenalty;
    for (const it of B.items) this.addItem(p, it, true);
    this.reveal(p, s.x, s.y, 5);
    for (const f of Object.values(w.st.factions)) { const c = w.sGeo(f.capital); this.reveal(p, c.x, c.y, 1); }
    return p;
  }
  serialize(p) {
    const o = {};
    for (const k of Object.keys(p)) if (!k.startsWith('_')) o[k] = p[k];
    o.known = Buffer.from(this.fog(p)).toString('base64');
    o.lastSeen = Date.now();
    return o;
  }
  async save(p) {
    // A mid-turn HP <= 0 is provisional. Resolve knockouts and loot before persisting.
    if (p._battle) { p._dirty = true; return; }
    try { await this.store.savePlayer(p.uid, this.serialize(p)); p._dirty = false; } catch (e) { console.error('save player', e.message); }
  }

  async join(uid, ws, data, intro) {
    const old = this.socks.get(uid);
    if (old && old !== ws) { try { old.send(JSON.stringify({ t: 'kicked' })); old.close(); } catch { /* ignore */ } }
    this.socks.set(uid, ws); this.spectators.delete(ws);
    let p = this.players.get(uid);
    if (!p) { p = data; this.players.set(uid, p); }
    p._online = true; p._manualBattle = false; this.byName.set(p.name, uid);
    if (p._battle) {
      // Keep the original participant and dungeon lock on a socket reconnect.
      this.send(uid, { t: 'joined', name: p.name });
      this.sendFog(p, true);
      this.notifyPartyPresence(p, true);
      this.sendState(p);
      return;
    }
    this.ensureLife(p);
    this.restoreParty(p);
    this.accrueEstates(p);
    if (p.dead) {
      this.send(uid, { t: 'joined', name: p.name });
      this.sendFog(p, true);
      this.resendDied(p); this.sendState(p);
      return;
    }
    // validate state after world changes while offline
    if (!this.w.passable(p.x, p.y) && this.w.sAt(p.x, p.y) == null) { const s = this.w.geo.settlements[p.home] || this.w.geo.settlements[0]; p.x = s.x; p.y = s.y; }
    p.sid = this.w.sAt(p.x, p.y);
    if (!old) p.enc = null;
    if (p.escort && !this.w.st.caravans[p.escort]) p.escort = null;
    let rejoin = null;
    if (p.service && p.service.kind === 'army') {
      const a = this.w.st.armies[p.service.army];
      if (a && !(p.busy && p.busy.kind === 'muster')) { p.x = a.x; p.y = a.y; p.sid = this.w.sAt(a.x, a.y); rejoin = `你归队了。${this.w.fName(a.faction)}的大军驻扎在${this.place(p)}。`; }
      else if (!a) { p.service = null; if (p.busy && p.busy.kind === 'muster') p.busy = null; rejoin = '你离开的这段时间，你所在的军队已经解散了。'; }
    } else if (p.service && p.service.kind === 'garrison') {
      const T = this.w.st.settlements[p.service.sid];
      if (!T || T.owner !== p.service.fid) { p.service = null; rejoin = '你驻守的地方已经易主，守备队早就散了。'; }
    }
    travel.markVisited(this, p, p.sid);
    this.syncGuildMap(p);
    this.send(uid, { t: 'joined', name: p.name });
    this.sendFog(p, true);
    this.notifyPartyPresence(p, true);
    this.syncFriendProfile(p);
    this.msg(uid, intro ? 'narr' : 'sys', intro || `欢迎回来，${p.name}。现在是${this.w.timeStr()}。输入“帮助”或点击右侧“指南”查看玩法。`);
    if (rejoin) this.msg(uid, 'sys', rejoin);
    if ((this.w.st.claims[p.uid] || []).length) this.msg(uid, 'good', `你在商栈有 ${(this.w.st.claims[p.uid] || []).length} 笔待领取的款物！（在城镇输入“领取”）`);
    for (const o of this.playersAt(p.x, p.y, uid)) this.msg(o.uid, 'sys', `${p.name}出现在这里。`);
    await this.cmdLook(p);
    this.sendState(p, true);
  }
  async leave(uid, ws) {
    if (this.socks.get(uid) !== ws) return;
    const p = this.players.get(uid);
    this.socks.delete(uid);
    if (!p) return;
    for (const o of this.playersAt(p.x, p.y, uid)) this.msg(o.uid, 'sys', `${p.name}找了个地方歇下了。（下线）`);
    if (p.delve && !p.delve.lock) { try { this.delveExit(p, 'leave'); } catch (e) { console.error('delve leave', e); p.delve = null; } }
    p.travel = null; p.enc = null; p._online = false;
    this.notifyPartyPresence(p, false);
    this.clearFriendRequests(p);
    this.syncFriendProfile(p);
    if (p._battle) {
      // Keep the same combatant available for reconnect until the last turn.
      this.byName.delete(p.name);
      this.handleBattleLeave(p);
      return;
    }
    await this.saveAndRemove(p);
  }
  async saveAndRemove(p) {
    const uid = p.uid;
    await this.save(p);
    if (this.socks.has(uid) || this.players.get(uid) !== p) return; // reconnected while saving
    this.players.delete(uid); this.byName.delete(p.name);
  }

  // ------------------------------------------------------------ helpers
  place(p) { return p.sid != null ? this.w.sName(p.sid) : `${D.BIOMES[this.w.biomeAt(p.x, p.y)].name}(${p.x},${p.y})`; }
  S(p) { return p.sid != null ? this.w.st.settlements[p.sid] : null; }
  race(p) { return D.RACES[p.race] || D.RACES.human; }
  maxHp(p) { return this.race(p).hp; }
  carryCap(p) { return 14 + (this.race(p).carry || 0) + (p.equip.mount ? (D.ITEMS[p.equip.mount]?.carry || 0) : 0) + (p.equip.relic ? (D.ITEMS[p.equip.relic]?.carry || 0) : 0); }
  load(p) { return Object.values(p.goods).reduce((a, b) => a + b, 0); }
  addItem(p, key, autoEquip) {
    const it = D.ITEMS[key]; if (!it) return;
    if (autoEquip && it.slot && !p.equip[it.slot]) { p.equip[it.slot] = key; if (this.applyBuffs) this.applyBuffs(p); return; }
    p.items.push(key);
  }
  // total armor value of worn gear (armor + helmet + shield + cloak), dwarves get more out of it
  armorDef(p) {
    let a = 0; for (const s of ['armor', 'helmet', 'shield', 'cloak']) if (p.equip[s]) a += D.ITEMS[p.equip[s]]?.def || 0;
    return a * (this.race(p).armor || 1);
  }
  armorCut(p) {
    const wp = p.equip.weapon ? D.ITEMS[p.equip.weapon] : null;
    const sh = p.equip.shield ? D.ITEMS[p.equip.shield] : null;
    const guard = Math.min(0.45, ((wp && wp.guard) || 0) + ((sh && sh.guard) || 0));
    return (1 - guard) / (1 + this.armorDef(p) * 0.04);
  }
  antiPoison(p) {
    let ap = 0;
    for (const s of ['armor', 'helmet', 'relic']) {
      if (p.equip && p.equip[s]) ap += D.ITEMS[p.equip[s]]?.antiPoison || 0;
    }
    return Math.min(0.85, ap);
  }
  power(p) {
    const W = p.equip.weapon ? D.ITEMS[p.equip.weapon].atk : 1;
    const H = p.equip.mount ? (D.ITEMS[p.equip.mount].atk || 0) : 0;
    const A = this.armorDef(p);
    return (8 + p.skills.combat * 3 + W + H + A * 0.4) * (0.5 + 0.5 * Math.max(0, p.hp) / this.maxHp(p)) * (p.fatigue > 85 ? 0.8 : 1) * (p.hunger > 90 ? 0.8 : 1) * this.ageFactor(p) * (p.sick ? 0.75 : 1);
  }
  gainXp(p, skill, amt) {
    const fm = this.fortuneXpMul ? this.fortuneXpMul(p, skill) : 1;
    p.xp[skill] = (p.xp[skill] || 0) + amt * (this.race(p).xp || 1) * fm;
    const base = Math.max(0, (p.skills[skill] || 0) - ((p.buffApplied && p.buffApplied[skill]) || 0));
    const need = 20 * Math.pow(1.6, base);
    if (p.xp[skill] >= need && base < 10) { p.xp[skill] -= need; p.skills[skill]++; this.msg(p.uid, 'good', `你的${{ combat: '武艺', trade: '商贸', speech: '口才', survival: '野外' }[skill]}提升到了 ${base + 1} 级！`); }
  }
  repS(p, sid, d) { if (sid == null) return; p.rep.s[sid] = clamp((p.rep.s[sid] || 0) + d, -100, 100); const S = this.w.st.settlements[sid]; if (S) p.rep.f[S.owner] = clamp((p.rep.f[S.owner] || 0) + d / 2, -100, 100); }
  hungerText(h) { return h < 25 ? '饱足' : h < 50 ? '还行' : h < 75 ? '饥饿' : h < 95 ? '非常饥饿' : '饿得发昏'; }
  fatigueText(f) { return f < 25 ? '精神饱满' : f < 50 ? '略有疲惫' : f < 80 ? '疲惫' : '筋疲力尽'; }
  findSettlement(name) {
    const n = name.trim(); if (!n) return null;
    return this.w.geo.settlements.find((s) => s.name === n) || this.w.geo.settlements.find((s) => s.name.includes(n));
  }
  findGood(name) { return D.GOOD_KEYS.find((g) => D.GOODS[g].name === name) || D.GOOD_KEYS.find((g) => D.GOODS[g].name.includes(name) || g === name); }
  findItem(name) { return Object.keys(D.ITEMS).find((k) => D.ITEMS[k].name === name) || Object.keys(D.ITEMS).find((k) => D.ITEMS[k].name.includes(name)); }

  // ------------------------------------------------------------ state push
  sendFog(p, force) { if (p._fogDirty || force) { p._fogDirty = false; this.send(p.uid, { t: 'fog', known: Buffer.from(this.fog(p)).toString('base64') }); } }
  sendState(p) {
    const w = this.w; const S = this.S(p);
    const wx = w.weatherAt(p.x, p.y);
    const equip = {};
    for (const sl of D.SLOTS) {
      const k = p.equip && p.equip[sl];
      equip[sl] = k && D.ITEMS[k] ? { key: k, slotName: D.SLOT_NAMES[sl], name: D.ITEMS[k].name, desc: this.itemDesc(D.ITEMS[k]) } : null;
    }
    const itemCounts = {};
    for (const k of p.items || []) itemCounts[k] = (itemCounts[k] || 0) + 1;
    const items = Object.entries(itemCounts).filter(([k]) => D.ITEMS[k]).map(([k, count]) => ({
      key: k, name: D.ITEMS[k].name, count, slot: D.ITEMS[k].slot, usable: !!D.ITEMS[k].consumable && !D.ITEMS[k].battle,
    }));
    const goods = Object.entries(p.goods || {}).filter(([k, v]) => v > 0 && D.GOODS[k]).map(([k, count]) => ({
      key: k, name: D.GOODS[k].name, count, food: !!D.GOODS[k].food,
    }));
    const buffs = [];
    if (p.sharp > 0) buffs.push(`锋刃+${p.sharp}`);
    if (p.smoke > 0) buffs.push('烟丸+5');
    if (p.silverOilUntil > w.st.time) buffs.push('银油+3');
    if (p.poisonOilUntil > w.st.time) buffs.push('毒膏+2');
    if (p.holyUntil > w.st.time) buffs.push('圣水+2');
    if (p.courageUntil > w.st.time) buffs.push('酒胆+1');
    if (w.st.bounties && w.st.bounties[p.uid]) buffs.push(`通缉:${D.money(w.st.bounties[p.uid].amount)}`);
    if (p.sightUntil > w.st.time) buffs.push('夜视');
    if (p.furyUntil > w.st.time) buffs.push('铁血+2');
    if (p.blessUntil > w.st.time) buffs.push('祝福+1');
    if (p.ward) buffs.push('古符护石');
    if ((p.heresy || 0) >= 20) buffs.push(`异端嫌疑:${Math.round(p.heresy)}`);
    if (p.soul && this.soulSummary) { const ss = this.soulSummary(p); if (ss) buffs.push(ss.short); }
    if (p.sys) buffs.push(`契书:${p.sys.done}/${p.sys.goal}`);
    if ((p.tmaps || []).length) buffs.push(`宝图:${p.tmaps.length}`);
    if (p.delve && p.delve.sid !== p.sid) p.delve = null;
    const offer = p._offer && p._offer.expires > Date.now()
      ? { from: this.players.get(p._offer.from)?.name || '旅人', label: p._offer.label, price: D.money(p._offer.price) }
      : null;
    const guildInvite = p._guildInvite && p._guildInvite.expires > Date.now()
      ? { name: p._guildInvite.name, from: p._guildInvite.from }
      : null;
    const sType = p.sid != null ? w.sGeo(p.sid).type : null;
    const teleportBlock = travel.teleportBlockReason(this, p);
    const st = {
      name: p.name, bg: D.BACKGROUNDS[p.bg]?.name, race: this.race(p).name, hp: Math.round(p.hp), maxHp: this.maxHp(p), hunger: Math.round(p.hunger), fatigue: Math.round(p.fatigue),
      hungerText: this.hungerText(p.hunger), fatigueText: this.fatigueText(p.fatigue), gold: D.r2(p.gold), goldText: D.money(p.gold), x: p.x, y: p.y, sid: p.sid,
      power: Math.round(this.power(p)), armor: Math.round(this.armorDef(p)),
      equip, items, goods, relics: (p.relics || []).map((r) => ({ name: r.name, value: r.value })), buffs,
      offer, guildInvite, guild: this.guildSummary(p), estate: this.estateSummary(p),
      isNewbie: (p.stats?.tiles || 0) < 3 && (p.gen || 1) === 1 && !p.dead,
      place: this.place(p), faction: S ? w.fName(S.owner) : null, time: w.timeStr(), weather: `${wx.kind} ${wx.temp}°C`, season: w.season,
      busy: p.busy ? { kind: p.busy.label, left: Math.max(0, Math.round((p.busy.until - w.st.time) / 60 * 10) / 10) } : null,
      travel: p.travel ? { dest: p.travel.label, left: p.travel.path.length - 1 - p.travel.i, path: p.travel.path.slice(p.travel.i) } : null,
      enc: this.encounterView(p), escort: !!p.escort,
      delve: p.delve ? this.delveSummary(p) : null, heresy: Math.round(p.heresy || 0),
      ruinHere: !!(p.sid != null && w.st.ruins[p.sid]),
      tmaps: this.tmapsSummary ? this.tmapsSummary(p) : [],
      sys: this.sysSummary ? this.sysSummary(p) : null,
      soul: this.soulSummary ? this.soulSummary(p) : null,
      skills: p.skills, load: this.load(p), cap: this.carryCap(p),
      jobs: S ? this.localContracts(p).map((c, i) => ({ id: i + 1, text: c.text, reward: D.money(c.reward), deadline: w.timeStr(c.deadline), taken: p.contracts.includes(c.id), cmd: `接受 ${c.id}` })) : [],
      contracts: p.contracts.map((cid) => w.st.contracts[cid]).filter(Boolean).map((c, idx) => ({ id: idx + 1, cid: c.id, type: c.type, text: c.text, where: w.sName(c.type === 'courier' ? c.dest : c.sid) })),
      here: {
        npcs: S ? S.npcs.map((n) => w.st.npcs[n]).filter(Boolean).map((n) => ({ name: n.name, title: w.roleTitle(n) })) : [],
        players: this.playersAt(p.x, p.y, p.uid).map((o) => o.name),
        tourney: !!(S && S.tourney && S.tourney.until > w.st.time && !S.tourney.winner),
        fair: !!(S && S.fairUntil > w.st.time),
        notes: (p.sid != null && w.st.notes[p.sid]?.length) || 0,
        hasInn: !!(S && S.npcs.some((n) => w.st.npcs[n]?.role === 'innkeeper')),
        hasSmith: !!(S && S.npcs.some((n) => w.st.npcs[n]?.role === 'smith')),
        hasChurch: !!(S && (sType === 'monastery' || S.npcs.some((n) => w.st.npcs[n]?.role === 'priest'))),
      },
      party: p.leader ? (this.partyOf(p)?.members[0].name || null) : null,
      partyInfo: this.partyInfo(p), partyJobs: this.partyJobs(p),
      visited: travel.ensureVisited(this, p),
      portalCosts: travel.portalCostsMap(this, p),
      teleportBlock,
      friendsInfo: this.friendsInfo(p, teleportBlock),
      age: this.ageInt(p), gen: p.gen || 1, title: p.title || null, sick: p.sick ? (p.sick.kind === 'poison' ? '中毒' : '染疫') : null, dead: !!p.dead, feud: p.feud || null,
      service: this.serviceSummary(p),
    };
    this.send(p.uid, { t: 'state', p: st });
    this.sendFog(p);
  }

  // ------------------------------------------------------------ real-time update
  step(dtMin) {
    for (const p of this.players.values()) {
      try { this.updatePlayer(p, dtMin); } catch (e) { console.error('updatePlayer', e); }
    }
  }
  updatePlayer(p, dt) {
    const w = this.w; const hours = dt / 60;
    if (p.dead || p._battle) return;
    this.updateService(p, dt);
    this.updateSick(p, hours);
    if (p.dead) return;
    const wasHungry = p.hunger; const R = this.race(p); const maxHp = R.hp;
    p.gold = D.r2(p.gold);
    p.hunger = clamp(p.hunger + hours * 2.0 * (R.hunger || 1), 0, 100);
    // Active travel is settled in the command. A saved route means we are stopped.
    if (!p.busy || p.busy.kind !== 'rest') p.fatigue = clamp(p.fatigue + hours * 0.6, 0, 100);
    if (p.hunger >= 75 && wasHungry < 75) { if (!this.autoEat(p)) this.msg(p.uid, 'bad', '你饿得前胸贴后背，得赶紧弄点吃的。'); }
    if (p.hunger >= 100) { p.hp -= hours * 3; if (Math.random() < hours * 0.5) this.msg(p.uid, 'bad', '饥饿正在吞噬你的体力……'); }
    if (p.hp > maxHp) p.hp = maxHp;
    const rMul = this.fortuneRegen ? this.fortuneRegen(p) : 1;
    if (!p.busy && p.hp < maxHp && p.hunger < 70) p.hp = Math.min(maxHp, p.hp + hours * 0.8 * (R.regen || 1) * rMul);
    if (p.hp <= 0) { if (p.sick) this.knockout(p, p.sick.kind === 'poison' ? '蛛毒攻心，你眼前一黑栽倒在地' : '你在高烧中昏死过去', null, p.sick.kind === 'poison' ? 'poison' : 'plague'); else this.knockout(p, '你饿得昏倒在路边。', null, 'hunger'); }
    if (p.dead) return;
    // encounter timeout -> default response
    if (p.enc && w.st.time >= p.enc.expires) { this.msg(p.uid, 'sys', '你犹豫得太久了——'); this.resolveEncounter(p, p.enc.default); }
    // busy tasks
    if (p.busy) {
      if (p.busy.kind === 'rest') {
        const inn = p.busy.inn;
        p.fatigue = clamp(p.fatigue - hours * (inn ? 12 : 8), 0, 100);
        p.hp = Math.min(maxHp, p.hp + hours * (inn ? 4 : 1.5) * (R.regen || 1) * rMul);
        if (!inn && Math.random() < hours * 0.06 * (R.ambush || 1)) this.nightAmbush(p);
      }
      if (p.busy && w.st.time >= p.busy.until) this.finishBusy(p);
    }
    // Legacy saves can still be midway through an escort or a muster.
    if (p.escort && !p.busy && !p.enc) travel.escortNow(this, p);
    if (p.busy?.kind === 'muster') this.finishBusy(p);
    if (this.fortuneStep) this.fortuneStep(p);
    p._dirty = true;
  }
  tileMinutes(p, i) {
    const w = this.w; const b = D.BIOMES[w.geo.biome[i]];
    if (b.water || !isFinite(b.move)) return Infinity;
    let h = w.geo.road[i] ? 0.8 : b.move;
    const R = this.race(p); const bc = w.geo.biome[i];
    if (!w.geo.road[i] && R.hills && (bc === 'H' || bc === 'M')) h *= R.hills;
    if (R.plains && (bc === 'P' || bc === 'G')) h *= R.plains;
    const heavyCount = (p.equip.armor && D.ITEMS[p.equip.armor]?.heavy ? 1 : 0) + (p.equip.shield && D.ITEMS[p.equip.shield]?.heavy ? 1 : 0);
    if (heavyCount === 1) h *= 1.1;
    else if (heavyCount >= 2) h *= 1.15;
    if (p.equip.mount) h *= D.ITEMS[p.equip.mount].speed;
    if (p.equip.relic && D.ITEMS[p.equip.relic]?.speedMul) h *= D.ITEMS[p.equip.relic].speedMul;
    const { x, y } = w.xy(i); const wx = w.weatherAt(x, y).kind;
    const worn = ['cloak', 'armor', 'helmet', 'mount'].map((s) => (p.equip[s] ? D.ITEMS[p.equip[s]] : null)).filter(Boolean);
    const coldProof = worn.some((it) => it.coldProof);
    const weatherProof = coldProof || worn.some((it) => it.weatherProof);
    if (wx === '暴雨' || wx === '暴风雪') h *= (wx === '暴风雪' && coldProof) ? 1.15 : (wx === '暴雨' && weatherProof) ? 1.2 : 1.5;
    else if (wx === '雪' || wx === '雾') h *= ((wx === '雪' && coldProof) || (wx === '雾' && weatherProof)) ? 1.05 : 1.2;
    if (p.fatigue > 85) h *= 1.4;
    if (this.load(p) > this.carryCap(p)) h *= 1.8;
    return h * 60;
  }
  moveTo(p, i, quiet, travelers, { teleport = false } = {}) {
    const w = this.w; const { x, y } = w.xy(i);
    const group = travelers || this.party(p);
    const final = !p.travel || p.travel.i >= p.travel.path.length - 1;
    const sid = w.sAt(x, y);
    const b = w.biomeAt(x, y);
    // Move everyone before checking for encounters. No recursive following,
    // no per-tile snapshots and no independent ambush rolls for the same party.
    for (const m of group) {
      m.x = x; m.y = y; m.sid = sid; m._dirty = true;
      if (!teleport) m.stats.tiles++;
      this.reveal(m, x, y, (b === 'H' || b === 'M') ? 3 : 2);
    }
    if (sid != null) {
      const s = w.sGeo(sid);
      for (const m of group) {
        if (!final) this.msg(m.uid, 'sys', `你经过${s.name}。`);
        travel.markVisited(this, m, sid, { notify: final });
        if (s.type === 'ruin') this.msg(m.uid, 'event', `你来到了${s.name}。断壁残垣下，一道石阶通向幽深的地底。（输入“探索”逐层深入，最好先备好火把）`);
        this.checkLetters(m);
        this.syncGuildMap(m);
        if (this.sysHook) this.sysHook(m, 'visit', 1, sid);
        if (final && !m.escort && !m.service && m.hp > 0) { this.checkOutlawGate(m); if (!m.busy) this.checkInquisition(m); }
      }
    } else if (!quiet && !p.escort && !p.service) this.wildEncounters(p, group);
    if (!quiet && (final || p.enc)) {
      for (const o of this.playersAt(x, y, p.uid)) if (!group.includes(o)) {
        this.msg(o.uid, 'sys', `${p.name}${group.length > 1 ? '一行' : ''}来到了这里。`);
        this.msg(p.uid, 'sys', `你遇见了${o.name}。`);
      }
    }
    if (!travelers) for (const m of group) this.sendState(m);
  }
  arrive(p, group = [p]) {
    const label = p.travel ? p.travel.label : '';
    p.travel = null;
    for (const m of group) {
      if (m.dead || m.busy) continue;
      this.msg(m.uid, 'sys', `你${m !== p ? '跟随' + p.name : ''}抵达了${label || this.place(m)}。`);
      this.cmdLook(m, true);
    }
  }

  // ------------------------------------------------------------ encounters
  wildEncounters(p, group = this.party(p)) {
    const w = this.w; const night = w.hour < 5 || w.hour >= 21;
    const partySize = group.length;
    for (const g of Object.values(w.st.gangs)) {
      if (w.engagedFoes?.has(g)) continue;
      if (p.travel?.passed?.includes(g.id)) continue;
      const d = Math.max(Math.abs(g.x - p.x), Math.abs(g.y - p.y)); if (d > 1) continue;
      const chance = clamp((0.35 + g.men / 40 - p.skills.survival * 0.05 - (partySize - 1) * 0.04 + (night ? 0.1 : 0) - (d === 1 ? 0.15 : 0)) * (this.race(p).sneak || 1) * (this.fortuneSneak ? this.fortuneSneak(p) : 1), 0.05, 0.9);
      if (Math.random() < chance) { this.startEncounter(p, 'gang', g); return; }
      if (d === 0 || Math.random() < 0.5) this.msg(p.uid, 'event', `你远远看见${w.dirName(p.x, p.y, g.x, g.y)}方有一群形迹可疑的武装人员，大约${Math.round(g.men / 5) * 5 || g.men}人。他们似乎没注意到你。`);
    }
    for (const m of Object.values(w.st.monsters)) {
      if (w.engagedFoes?.has(m)) continue;
      if (m.x !== p.x || m.y !== p.y) continue;
      const M = D.MONSTERS[m.kind]; const enc = M ? M.enc[night ? 1 : 0] : 0.5;
      if (Math.random() < enc) { this.startEncounter(p, 'monster', m); return; }
      this.msg(p.uid, 'event', `你发现了${m.name}留下的痕迹……它就在附近。`);
    }
    for (const a of Object.values(w.st.armies)) {
      if (Math.max(Math.abs(a.x - p.x), Math.abs(a.y - p.y)) <= 1 && Math.random() < 0.6) this.msg(p.uid, 'event', `一支打着${w.fName(a.faction)}旗帜的军队正在行进，人数约${Math.round(a.size / 50) * 50}，尘土飞扬。`);
    }
    for (const c of Object.values(w.st.caravans)) if (c.x === p.x && c.y === p.y && c.state === 'road') this.msg(p.uid, 'event', `你遇到了${c.master}的商队，驮马背着${D.GOODS[c.good].name}，正前往${w.sName(c.to)}。`);
    for (const m of group) {
      if (w.biomeAt(m.x, m.y) === 'B' && Math.random() < 0.2) this.msg(m.uid, 'bad', '脚下的枯萎黑土散发着刺骨寒气，走起来格外耗神。（疲劳+3）');
      if (Math.random() < 0.025) this.smallEvent(m);
      if (this.rollFortune) this.rollFortune(m, w.geo.road[w.tileIdx(m.x, m.y)] ? 'wild_road' : 'wild_off');
    }
  }
  smallEvent(p) {
    const w = this.w; const b = w.biomeAt(p.x, p.y);
    const evs = [
      () => { if ('FWHP'.includes(b)) { p.goods.herbs = (p.goods.herbs || 0) + 1; return '你在路边发现了一丛药草，顺手采了下来。（草药+1）'; } return null; },
      () => { const g = irand(3, 40); p.gold += g / 100; return `你在泥地里捡到了几枚铜币。（+${g}铜）`; },
      () => { const ns = w.nearestSettlement(p.x, p.y, (s) => w.st.settlements[s.id]); if (!ns) return null; const r = w.rumorsAt(ns.s.id, 3)[0]; return r ? `一个赶路的货郎和你聊了几句：“${r.text}”` : null; },
      () => '你看见路边有一座新坟，木十字架上挂着一顶破帽子。',
      () => { p.fatigue = Math.min(100, p.fatigue + 8); return '一段路被倒下的大树挡住了，你绕了好大一圈。'; },
      () => '几只乌鸦落在不远处的枯树上，盯着你看。',
    ];
    const t = pick(evs)(); if (t) this.msg(p.uid, 'event', t);
  }
  startEncounter(p, kind, ref) {
    const w = this.w;
    let text, opts, def;
    if (kind === 'gang') {
      const toll = Math.max(5, Math.min(Math.floor(p.gold * 0.5), 10 + ref.men * 3));
      text = `一群强盗从${D.BIOMES[w.biomeAt(p.x, p.y)].name}里钻了出来，拦住了去路！为首的是${ref.leader}——“${ref.name}”的头目，身后跟着大约${ref.men}个手持刀斧的人。“留下买路钱，饶你不死！”（要价${D.money(toll)}）`;
      opts = ['战斗', '逃跑', '交钱', '谈判']; def = p.gold >= toll ? '交钱' : '战斗';
      p.enc = { kind, id: ref.id, toll, text, opts, default: def, expires: w.st.time + 120 };
    } else {
      const M = D.MONSTERS[ref.kind];
      text = M ? M.encText.replace('{n}', ref.str) : `${ref.name}向你扑了过来！`;
      if (M && M.night && (w.hour < 5 || w.hour >= 21)) text += `（夜里的${ref.name}格外凶猛）`;
      opts = ['战斗', '逃跑']; def = '逃跑';
      p.enc = { kind, id: ref.id, text, opts, default: def, expires: w.st.time + 60 };
    }
    for (const m of this.party(p)) {
      this.msg(m.uid, 'danger', text);
      if (m !== p) { this.msg(m.uid, 'sys', `（由队长${p.name}决定如何应对）`); this.sendState(m); }
    }
    this.msg(p.uid, 'sys', `你要怎么做？${opts.join(' / ')}`);
    this.sendState(p);
  }
  // resolveEncounter / fight (D20 dice combat) live in combat.js
  nightAmbush(p) {
    const w = this.w;
    const g = Object.values(w.st.gangs).find((x) => Math.max(Math.abs(x.x - p.x), Math.abs(x.y - p.y)) <= 2);
    const m = Object.values(w.st.monsters).find((x) => Math.max(Math.abs(x.x - p.x), Math.abs(x.y - p.y)) <= 2);
    if (!g && !m) return;
    p.busy = null;
    this.msg(p.uid, 'danger', '深夜，营火旁传来窸窣声——你被惊醒了！');
    this.startEncounter(p, g ? 'gang' : 'monster', g || m);
  }
  autoEat(p) {
    const food = travel.takeRation(p);
    if (!food) {
      // no rations: grab a meal at the local inn if there is one and you can pay
      const S = this.S(p);
      if (S && !p.busy && S.npcs.some((n) => this.w.st.npcs[n]?.role === 'innkeeper')) {
        const cost = Math.max(1, Math.round(S.prices.grain * 0.8));
        if (p.gold >= cost) { p.gold -= cost; S.wealth += cost; p.hunger = Math.max(0, p.hunger - 50); this.msg(p.uid, 'sys', `你饿了，在酒馆花${D.money(cost)}吃了顿饭。`); return true; }
      }
      return false;
    }
    this.msg(p.uid, 'sys', `你停下来吃了些${D.GOODS[food].name}。`);
    return true;
  }

  // ------------------------------------------------------------ busy tasks
  startBusy(p, kind, label, hours, data = {}) {
    p.busy = { kind, label, until: this.w.st.time + hours * 60, ...data };
    p.travel = null;
    this.sendState(p);
  }
  finishBusy(p) {
    const b = p.busy; p.busy = null; const w = this.w;
    switch (b.kind) {
      case 'ko': this.msg(p.uid, 'sys', '你醒了过来，浑身疼痛，钱袋轻了许多。好在还活着。'); break;
      case 'rest': this.msg(p.uid, 'sys', b.inn ? '你在床上美美睡了一觉，精神好多了。' : '你从营火旁醒来，伸了个懒腰。'); break;
      case 'work': {
        const S = this.S(p); const wage = b.wage;
        p.gold += wage; if (S) S.wealth = Math.max(0, S.wealth - wage);
        p.fatigue = Math.min(100, p.fatigue + 25); p.hunger = Math.min(100, p.hunger + 8);
        this.gainXp(p, b.skill, 4); this.repS(p, p.sid, 1);
        this.msg(p.uid, 'good', `${b.desc}干完了。你挣到了${D.money(wage)}。`);
        break;
      }
      case 'hunt': {
        const bio = w.biomeAt(p.x, p.y); const bow = p.equip.weapon && D.ITEMS[p.equip.weapon].hunt ? 0.25 : 0;
        const ok = Math.random() < clamp(0.3 + p.skills.survival * 0.08 + bow, 0.1, 0.95);
        this.gainXp(p, 'survival', 5); p.fatigue = Math.min(100, p.fatigue + 15);
        if (!ok) { this.msg(p.uid, 'sys', '你追踪了半天，猎物还是跑了。'); break; }
        const meat = { F: irand(1, 3), T: irand(1, 3), G: irand(1, 2), P: irand(0, 2), H: irand(0, 2), U: irand(0, 1), W: irand(0, 1), M: irand(0, 1) }[bio] || 0;
        const furs = 'FTU'.includes(bio) && Math.random() < 0.4 ? 1 : 0;
        p.goods.meat = (p.goods.meat || 0) + meat; if (furs) p.goods.furs = (p.goods.furs || 0) + 1;
        this.msg(p.uid, 'good', `你猎到了${pick(['一头鹿', '几只野兔', '一头野猪', '几只山鸡'])}，得到${meat}份腌肉${furs ? '和1张毛皮' : ''}。`);
        if (w.isWinter() && Math.random() < 0.1) { const wolves = Object.values(w.st.monsters).find((m) => m.kind === 'wolves' && Math.hypot(m.x - p.x, m.y - p.y) < 3); if (wolves) { wolves.x = p.x; wolves.y = p.y; this.startEncounter(p, 'monster', wolves); } }
        else if (this.rollFortune) this.rollFortune(p, 'hunt');
        break;
      }
      case 'forage': {
        const bio = w.biomeAt(p.x, p.y);
        const n = Math.random() < clamp(0.3 + p.skills.survival * 0.08, 0.1, 0.9) ? ({ F: irand(1, 3), W: irand(1, 3), H: irand(0, 2), P: irand(0, 1), G: irand(0, 1), T: irand(0, 2) }[bio] || 0) : 0;
        this.gainXp(p, 'survival', 3);
        if (n) { p.goods.herbs = (p.goods.herbs || 0) + n; this.msg(p.uid, 'good', `你采到了${n}份草药。`); } else this.msg(p.uid, 'sys', '你转了半天，什么有用的也没找到。');
        if (this.rollFortune) this.rollFortune(p, 'forage');
        break;
      }
      case 'search': {
        const found = [];
        for (const g of Object.values(w.st.gangs)) { const d = Math.max(Math.abs(g.x - p.x), Math.abs(g.y - p.y)); if (d <= 3 && Math.random() < 0.5 + p.skills.survival * 0.08) found.push(`${w.dirName(p.x, p.y, g.x, g.y)}方约${d}里格处，有一伙约${g.men}人的强盗（${g.name}）的营地。`); }
        for (const m of Object.values(w.st.monsters)) { const d = Math.max(Math.abs(m.x - p.x), Math.abs(m.y - p.y)); if (d <= 3 && Math.random() < 0.5 + p.skills.survival * 0.08) found.push(`${w.dirName(p.x, p.y, m.x, m.y)}方约${d}里格处，发现了${m.name}的踪迹。`); }
        this.gainXp(p, 'survival', 3);
        for (const tm of (p.tmaps || [])) { const d = Math.max(Math.abs(tm.x - p.x), Math.abs(tm.y - p.y)); if (d <= 3) found.push(`【${tm.name}】宝气感应：在${w.dirName(p.x, p.y, tm.x, tm.y)}方约${d}里格处！${d <= 1 ? '（可立刻“挖宝”）' : ''}`); }
        this.reveal(p, p.x, p.y, 4); this.sendFog(p);
        this.msg(p.uid, found.length ? 'event' : 'sys', found.length ? '你仔细搜索了周围：\n' + found.join('\n') : '你仔细搜索了周围，没发现什么异常。');
        if (this.rollFortune) this.rollFortune(p, 'search');
        break;
      }
      case 'explore': this.exploreResult(p); break;
      case 'dig': if (this.finishDig) this.finishDig(p, b); break;
      case 'muster': this.finishMuster(p, b); break;
      default: break;
    }
    this.sendState(p);
  }
  exploreResult(p) {
    const w = this.w; const R = w.st.ruins[p.sid]; if (!R) return;
    this.gainXp(p, 'survival', 5);
    // one D20 roll decides how the expedition goes: d20 + survival - ruin danger
    const d = this.d20(p); const bonus = p.skills.survival - (R.danger || 1); const r = d.nat + bonus;
    const head = `🎲 探索检定 ${d.nat}${this.fmtMod(bonus)}=${r}${d.nat === 20 ? '【大成功！】' : d.nat === 1 ? '【大失败！】' : ''}${d.lucky ? '（半身人的好运：重掷了1点）' : ''}`;
    this.msg(p.uid, 'dice', head);
    if (d.nat !== 1 && (d.nat === 20 || r >= 17) && R.treasure > 20) {
      const g = Math.round(R.treasure * rand(0.25, d.nat === 20 ? 0.6 : 0.45)); R.treasure -= g; p.gold += g;
      this.msg(p.uid, 'good', `你撬开一块松动的石板，下面藏着一个朽烂的箱子——里面是一把古钱，约值${D.money(g)}！`);
    } else if (d.nat !== 1 && r >= 13 && R.treasure > 40) {
      const value = irand(40, Math.max(40, Math.min(220, Math.round(R.treasure)))); R.treasure -= value * 0.6;
      const name = pick(RELICS); p.relics.push({ name, value });
      this.msg(p.uid, 'good', `你在瓦砾中找到了${name}。拿到城里的商人那里应该能卖个好价钱（约${D.money(value)}）。`);
    } else if (d.nat !== 1 && r >= 10) {
      this.msg(p.uid, 'sys', '你在废墟里转了好几个时辰，除了蝙蝠和蛛网什么也没找到。');
    } else if (d.nat !== 1 && r >= 6) {
      const opts = [{ name: '盘踞在废墟里的野兽', kind: 'ruinbeast', beast: true }, { name: '一伙盗墓贼', kind: 'robbers' }, { name: '发狂的野狗群', kind: 'ruinbeast', beast: true }];
      if ((R.danger || 1) >= 2) opts.push({ name: '一只食尸鬼', kind: 'ghoul' });
      const o = pick(opts); const str = (R.danger || 1) * 5 + 4;
      const foe = { id: 'tmp', kind: o.kind, name: o.name, beast: o.beast, str, hp: str, near: p.sid, tmp: true, x: p.x, y: p.y };
      this.msg(p.uid, 'danger', `黑暗中有东西在动——${foe.name}！`);
      this.fight(p, 'monster', foe); // temporary foe: never enters the world simulation
    } else {
      const dmg = irand(8, 15 + (R.danger || 1) * 8) * (d.nat === 1 ? 1.5 : 1) | 0; p.hp -= dmg;
      this.msg(p.uid, 'bad', pick([`脚下的地板突然塌陷，你摔进了地窖。（生命-${dmg}）`, `一段残墙轰然倒下，砸中了你。（生命-${dmg}）`]));
      if (p.hp <= 0) this.knockout(p, '你失去了知觉', null, 'accident');
    }
  }

  // ------------------------------------------------------------ contracts hooks
  escortPower(c) {
    let s = 0;
    for (const p of this.players.values()) if (p.escort === c.id && p.x === c.x && p.y === c.y) s += this.power(p);
    return s;
  }
  onCaravanFight(c, g, won, kills) {
    const w = this.w;
    for (const p of this.players.values()) {
      if (p.escort !== c.id) continue;
      if (won) {
        this.gainXp(p, 'combat', 6); p.hp -= irand(2, 12); w.st.slain[g.id] = [...new Set([...(w.st.slain[g.id] || []), p.uid])];
        this.msg(p.uid, 'combat', `你和护卫们并肩作战，击退了${g.name}！（砍倒了${kills}个强盗）`);
        if (p.hp <= 0) this.knockout(p, '你重伤倒地', null, 'gang', g.name);
      } else {
        p.escort = null; p.hp -= irand(15, 40);
        this.msg(p.uid, 'danger', `${g.name}人多势众，商队护卫溃散了，你也被打倒在地！货物被洗劫一空，护送委托失败了。`);
        p.contracts = p.contracts.filter((cid) => w.st.contracts[cid]?.caravan !== c.id);
        this.repS(p, c.from, -3);
        if (p.hp <= 0) this.knockout(p, '你失去了知觉', g, 'gang');
      }
      this.sendState(p);
    }
  }
  onCaravanArrive(c) {
    const w = this.w;
    const contract = Object.values(w.st.contracts).find((q) => q.caravan === c.id);
    for (const p of this.players.values()) {
      if (p.escort !== c.id) continue;
      p.escort = null;
      const reward = contract ? contract.reward : 15;
      p.gold += reward; this.repS(p, c.from, 4); this.repS(p, c.to, 2); this.gainXp(p, 'combat', 3);
      p.contracts = p.contracts.filter((cid) => cid !== (contract && contract.id));
      if (this.sysHook) this.sysHook(p, 'contract', 1);
      this.msg(p.uid, 'good', `商队平安抵达${w.sName(c.to)}。${c.master}拍着你的肩膀，付给你${D.money(reward)}酬劳。`);
      p.x = c.x; p.y = c.y; p.sid = w.sAt(c.x, c.y);
      if (p.sid != null) travel.markVisited(this, p, p.sid, { notify: true });
      this.cmdLook(p);
    }
    if (contract) delete w.st.contracts[contract.id];
  }
  checkLetters(p) {
    if (p.letters.some((l) => l.dest === p.sid)) this.msg(p.uid, 'sys', '你身上有要送到这里的信。（输入“交付”）');
  }

  // ------------------------------------------------------------ command dispatch
  async command(p, raw) {
    const text = String(raw || '').trim().slice(0, 300);
    if (!text) return;
    const verbs = Game.VERBS;
    let verb = null, arg = '';
    const sp = text.indexOf(' ');
    const first = sp >= 0 ? text.slice(0, sp) : text;
    if (verbs[first.toLowerCase()]) { verb = verbs[first.toLowerCase()]; arg = sp >= 0 ? text.slice(sp + 1).trim() : ''; }
    else {
      const keys = Object.keys(verbs).filter((k) => /[\u4e00-\u9fa5]/.test(k)).sort((a, b) => b.length - a.length);
      const k = keys.find((k2) => text.startsWith(k2));
      if (k) { verb = verbs[k]; arg = text.slice(k.length).trim(); }
    }
    if (D.DIRS[text.toLowerCase()] && !verb) { verb = 'move'; arg = text; }
    if (!verb) return this.msg(p.uid, 'err', `听不懂“${text}”。输入“帮助”查看指令。`);
    if (verb === 'manualBattle') return this.cmdManualBattle(p);
    if (p._battle && !['battleRoll', 'battleItem', 'status', 'inv', 'map', 'who', 'help', 'say', 'shout', 'tell', 'gchat', 'partyChat', 'party'].includes(verb)) {
      return this.msg(p.uid, 'err', '正在交战，请打开战斗页继续掷骰。');
    }
    if (p.dead) {
      if (['lineage', 'help', 'who', 'shout', 'chronicle', 'gchat', 'friends'].includes(verb)) { /* allowed */ } else { this.msg(p.uid, 'err', '你已经死了。请为家族选择一位继承人。'); return this.resendDied(p); }
    }
    if (verb === 'enlist' && this.partyOf(p)) return this.msg(p.uid, 'err', '请先离队，再单独参军。');
    if (p.service && ['go', 'move', 'teleport', 'tpFriend', 'work', 'accept', 'explore', 'follow', 'hunt', 'forage', 'tourney', 'rob', 'dig'].includes(verb)) return this.msg(p.uid, 'err', '你正在服役，不能擅离职守。（“退伍”）');
    if (p.delve && p.delve.sid !== p.sid) p.delve = null;
    if (p.delve && !p.enc) {
      if (verb === 'fight') { verb = 'explore'; arg = '战斗'; }
      else if (verb === 'flee') { verb = 'retreat'; }
      else if (['go', 'move', 'teleport', 'tpFriend', 'follow', 'work', 'hunt', 'forage', 'rest', 'search', 'tourney', 'rob', 'enlist', 'attack', 'craft', 'buy', 'sell', 'gamble', 'audience', 'buyEstate', 'store', 'withdraw', 'accept', 'deliver', 'dig'].includes(verb)) return this.msg(p.uid, 'err', '你还在遗迹深处！先选择下一步行动，或输入“撤离”带着战利品离开。');
    }
    const blockedWhenBusy = ['go', 'move', 'teleport', 'tpFriend', 'work', 'hunt', 'forage', 'search', 'explore', 'buy', 'sell', 'rest', 'attack', 'deliver', 'accept', 'follow', 'enlist', 'craft', 'tourney', 'rob', 'gamble', 'audience', 'buyEstate', 'store', 'withdraw', 'divine', 'retreat', 'dig'];
    const encounter = this.encounterView(p);
    if (encounter && !['say', 'shout', 'tell', 'gchat', 'partyChat', 'status', 'inv', 'help', 'who', 'look', 'map', 'party', 'friends'].includes(verb)) {
      if (!p.enc) return this.msg(p.uid, 'err', `正在遭遇危险，由队长${encounter.leader}决定如何应对。`);
      if (!['fight', 'flee', 'pay', 'negotiate'].includes(verb)) return this.msg(p.uid, 'err', `你正面临危险！（${p.enc.opts.join(' / ')}）`);
    }
    if (p.busy && blockedWhenBusy.includes(verb)) {
      if (p.busy.kind === 'ko') return this.msg(p.uid, 'err', '你还昏迷着……');
      return this.msg(p.uid, 'err', `你正在${p.busy.label}。（输入“停”中断）`);
    }
    const fn = this['cmd' + verb[0].toUpperCase() + verb.slice(1)];
    try { await fn.call(this, p, arg); } catch (e) { console.error('cmd error', verb, e); this.msg(p.uid, 'err', '出了点问题……'); }
    this.sendState(p);
  }

  cmdHelp(p) { this.msg(p.uid, 'sys', HELP); }

  async cmdLook(p, instant = false) {
    const w = this.w;
    if (p.sid != null) {
      let desc = null;
      if (instant !== true && this.nar.enabled && w.st.settlements[p.sid]) {
        const sid = p.sid;
        desc = await Promise.race([this.nar.enrichSettlement(w, sid), new Promise((r) => setTimeout(() => r(null), 6000))]);
        if (sid !== p.sid) return;
      }
      desc = desc || this.nar.describeSettlement(w, p.sid);
      const lines = [`【${w.sName(p.sid)}】${desc}`];
      const S = this.S(p);
      if (S) {
        const ppl = S.npcs.map((n) => w.st.npcs[n]).filter(Boolean).map((n) => `${w.roleTitle(n)}${n.name}`);
        if (ppl.length) lines.push(`这里的人物：${ppl.join('、')}`);
        const cs = Object.values(w.st.contracts).filter((c) => c.sid === p.sid && c.deadline > w.st.time);
        if (cs.length) lines.push(`告示板上贴着${cs.length}张委托。（输入“委托”）`);
        const noteCnt = (w.st.notes[p.sid] || []).length;
        if (noteCnt) lines.push(`酒馆木牌上钉着${noteCnt}张旅人字条。（输入“留言”）`);
        const loading = Object.values(w.st.caravans).filter((c) => c.from === p.sid && c.state === 'loading');
        for (const c of loading) lines.push(`${c.master}的商队正在装货，准备前往${w.sName(c.to)}。`);
      }
      const others = this.playersAt(p.x, p.y, p.uid).map((o) => o.name);
      if (others.length) lines.push(`其他冒险者：${others.join('、')}`);
      const exits = w.geo.adj[p.sid].map((a) => `${w.sName(a.to)}(${w.dirName(p.x, p.y, w.sGeo(a.to).x, w.sGeo(a.to).y)}，约${Math.round(a.hours)}时辰)`);
      if (exits.length) lines.push(`道路通往：${exits.join('、')}`);
      this.msg(p.uid, 'narr', lines.join('\n'));
    } else {
      const lines = [this.nar.describeWild(w, p.x, p.y)];
      const ns = w.nearestSettlement(p.x, p.y, (s) => this.knows(p, s.x, s.y));
      if (ns) lines.push(`最近的已知地点是${w.dirName(p.x, p.y, ns.s.x, ns.s.y)}方的${ns.s.name}（约${Math.round(ns.d)}里格）。`);
      for (const c of Object.values(w.st.caravans)) if (c.x === p.x && c.y === p.y && c.state === 'road') lines.push(`${c.master}的商队就在旁边。`);
      for (const m of Object.values(w.st.monsters)) if (m.x === p.x && m.y === p.y) lines.push(`地上有${m.name}新鲜的足迹……`);
      const others = this.playersAt(p.x, p.y, p.uid).map((o) => o.name);
      if (others.length) lines.push(`同行的冒险者：${others.join('、')}`);
      this.msg(p.uid, 'narr', lines.join('\n'));
    }
  }

  cmdStatus(p) {
    const w = this.w; const eq = D.SLOTS.filter((k) => p.equip[k]).map((k) => `${D.SLOT_NAMES[k]}:${D.ITEMS[p.equip[k]].name}`).join('　') || '无';
    const R = this.race(p);
    const fame = Object.entries(p.rep.s).filter(([, v]) => Math.abs(v) >= 5).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 4).map(([k, v]) => `${w.sName(+k)}${v > 0 ? '+' : ''}${Math.round(v)}`).join('、');
    this.msg(p.uid, 'sys', [
      `${p.title ? p.title + ' ' : ''}${p.name}（${R.name}·${D.BACKGROUNDS[p.bg].name}）  位于${this.place(p)}`,
      `${this.ageInt(p)}岁　家族第${p.gen || 1}代${p.sick ? (p.sick.kind === 'poison' ? '　⚠ 中了蛛毒' : '　⚠ 染上了瘟疫') : ''}${p.feud ? `　家仇：${p.feud}` : ''}${p.service ? `　服役中（${p.service.kind === 'army' ? '随军' : '守备'}）` : ''}`,
      `生命 ${Math.round(p.hp)}/${R.hp}　饥饿：${this.hungerText(p.hunger)}　精力：${this.fatigueText(p.fatigue)}　钱：${D.money(p.gold)}`,
      `武艺${p.skills.combat}　商贸${p.skills.trade}　口才${p.skills.speech}　野外${p.skills.survival}　战力约${Math.round(this.power(p))}　护甲${Math.round(this.armorDef(p))}`,
      `装备：${eq}`,
      `声望：${fame || '默默无闻'}`,
      `${w.timeStr()}，${w.season}季`,
    ].join('\n'));
  }
  cmdInv(p) {
    const goods = Object.entries(p.goods).filter(([, v]) => v > 0).map(([k, v]) => `${D.GOODS[k].name}×${v}`).join('、') || '无';
    const items = p.items.map((k) => D.ITEMS[k].name).join('、') || '无';
    const relics = p.relics.map((r) => r.name).join('、');
    const letters = p.letters.map((l) => `寄往${this.w.sName(l.dest)}的信`).join('、');
    this.msg(p.uid, 'sys', `货物（${this.load(p)}/${this.carryCap(p)}）：${goods}\n物品：${items}${relics ? '\n古物：' + relics : ''}${letters ? '\n信件：' + letters : ''}\n钱：${D.money(p.gold)}`);
  }
  cmdMap(p) {
    const w = this.w;
    const known = w.geo.settlements.filter((s) => this.knows(p, s.x, s.y)).map((s) => ({ s, d: Math.hypot(s.x - p.x, s.y - p.y) })).sort((a, b) => a.d - b.d).slice(0, 12);
    this.msg(p.uid, 'sys', '你所知的附近地点（点击右侧地图上的地点可直接前往）：\n' + known.map(({ s, d }) => `${s.name}（${D.SETTLEMENT_TYPES[s.type].name}）—— ${w.dirName(p.x, p.y, s.x, s.y)}，约${Math.round(d)}里格`).join('\n'));
  }
  cmdWeather(p) { const wx = this.w.weatherAt(p.x, p.y); this.msg(p.uid, 'sys', `${this.w.season}季，${wx.kind}，约${wx.temp}°C。`); }

  cmdRoute(p, arg) {
    this.send(p.uid, { t: 'route', ...travel.estimate(this, p, arg) });
  }
  cmdGo(p, arg = '') {
    if (p.escort) return this.msg(p.uid, 'err', '你正在护送商队。（“放弃”委托才能离开）');
    if (!arg) {
      if (!p.travel) return this.msg(p.uid, 'sys', '没有未走完的路线。在地图上点击目的地，或输入“去 地名”。');
      return travel.travelNow(this, p, p.travel);
    }
    const route = travel.plan(this, p, arg);
    if (route.error) return this.msg(p.uid, route.x === p.x && route.y === p.y ? 'sys' : 'err', route.error);
    if (route.friendName) {
      this.msg(p.uid, 'sys', `正赶往好友 ${route.friendName} 所在的 ${route.dest}（若想免费直达，可直接输入“传送好友 ${route.friendName}”）。`);
    } else if (arg === route.dest && !this.knows(p, route.x, route.y)) {
      this.msg(p.uid, 'sys', `你向路人打听了去${route.dest}的路，据说在${this.w.dirName(p.x, p.y, route.x, route.y)}方。`);
      this.reveal(p, route.x, route.y, 1);
    }
    travel.travelNow(this, p, { path: route.path, i: 0, label: route.dest });
  }
  cmdTeleport(p, arg = '') {
    return travel.teleportToSettlement(this, p, arg);
  }
  cmdMove(p, arg) {
    const w = this.w; const d = D.DIRS[arg.toLowerCase()]; if (!d) return this.msg(p.uid, 'err', '往哪个方向？（东/南/西/北/东北/西北/东南/西南）');
    if (p.escort) return this.msg(p.uid, 'err', '你正在护送商队。');
    const nx = p.x + d[0], ny = p.y + d[1];
    if (!w.passable(nx, ny)) return this.msg(p.uid, 'err', `${arg}边过不去（${WG.inb(nx, ny) ? D.BIOMES[w.biomeAt(nx, ny)].name : '世界尽头'}）。`);
    const label = w.sAt(nx, ny) != null ? w.sName(w.sAt(nx, ny)) : `${arg}边的${D.BIOMES[w.biomeAt(nx, ny)].name}`;
    travel.travelNow(this, p, { path: [w.tileIdx(p.x, p.y), w.tileIdx(nx, ny)], i: 0, label });
  }
  cmdStop(p) {
    if (p.busy && p.busy.kind === 'muster') return this.msg(p.uid, 'err', '你正跟着运粮车赶路，停不下来。（“退伍”可以掉头回去）');
    if (p.busy && p.busy.kind !== 'ko') { this.msg(p.uid, 'sys', `你停止了${p.busy.label}。`); p.busy = null; return; }
    if (p.travel) { p.travel = null; this.msg(p.uid, 'sys', '已取消剩余行程。'); return; }
    this.msg(p.uid, 'sys', '你本来就没在做什么。');
  }

  // ------------------------------------------------------------ economy commands
  tradeSpread(p, sid) {
    const S = this.w.st.settlements[sid];
    const fair = S && S.fairUntil > this.w.st.time ? 0.05 : 0;
    const cit = S && p.citizenship && p.citizenship[S.owner] ? 0.015 : 0;
    return Math.max(0.015, 0.1 - p.skills.trade * 0.008 - fair - cit + (this.race(p).priceMod || 0));
  }
  buyPrice(p, sid, g) { return D.r2(this.w.price(sid, g) * (1 + this.tradeSpread(p, sid))); }
  sellPrice(p, sid, g) { return D.r2(this.w.price(sid, g) * (1 - this.tradeSpread(p, sid))); }
  cmdMarket(p) {
    const w = this.w; const S = this.S(p); if (!S) return this.msg(p.uid, 'err', '这里没有市场。');
    if (w.sGeo(p.sid).type === 'castle') this.msg(p.uid, 'sys', '城堡里只有军需官做些小买卖。');
    const fair = S.fairUntil > w.st.time;
    const cit = p.citizenship && p.citizenship[S.owner];
    const perks = [fair && '大集免税', cit && '市民优待'].filter(Boolean).join('·');
    const rows = D.GOOD_KEYS.map((g) => {
      const base = D.GOODS[g].base, price = S.prices[g], r = price / base;
      const tag = r > 2 ? '↑↑' : r > 1.3 ? '↑' : r < 0.5 ? '↓↓' : r < 0.8 ? '↓' : '';
      return `${D.GOODS[g].name.padEnd(3, '　')}　买${D.money(this.buyPrice(p, p.sid, g))}　卖${D.money(this.sellPrice(p, p.sid, g))}　存货${Math.round(S.stock[g])}${tag ? '　' + tag : ''}${p.goods[g] ? `　（你有${p.goods[g]}）` : ''}`;
    });
    this.msg(p.uid, 'sys', `【${w.sName(p.sid)}市场】（1金=100银，1银=100铜${perks ? ' · ' + perks : ''}）\n${rows.join('\n')}\n用法：买 粮食 5 / 卖 毛皮 2`);
    this.send(p.uid, { t: 'catalog', kind: 'market', sid: p.sid, rows: D.GOOD_KEYS.map((g) => ({
      name: D.GOODS[g].name, buy: D.money(this.buyPrice(p, p.sid, g)), sell: D.money(this.sellPrice(p, p.sid, g)),
      stock: Math.floor(S.stock[g]), have: p.goods[g] || 0,
    })) });
  }
  cmdBuy(p, arg) {
    const w = this.w; const S = this.S(p); if (!S) return this.msg(p.uid, 'err', '这里没有人做买卖。');
    const [name, qs] = arg.split(/\s+/); const qty = Math.max(1, Math.min(200, parseInt(qs || '1', 10) || 1));
    const g = this.findGood(name || '');
    if (!g) { const it = this.findItem(name || ''); if (it) return this.buyItem(p, it); return this.msg(p.uid, 'err', '买什么？（例如：买 粮食 5）'); }
    let bought = 0, cost = 0;
    for (let k = 0; k < qty; k++) {
      if (S.stock[g] < 1) break;
      const pr = this.buyPrice(p, p.sid, g); if (p.gold < cost + pr) break;
      if (this.load(p) + bought + 1 > this.carryCap(p) + 10) break;
      cost += pr; S.stock[g] -= 1; bought++;
    }
    if (!bought) return this.msg(p.uid, 'err', S.stock[g] < 1 ? `这里已经没有${D.GOODS[g].name}了。` : '你的钱不够，或者背不动了。');
    p.gold -= cost; p.goods[g] = (p.goods[g] || 0) + bought; S.wealth += cost; S.prices[g] = w.price(p.sid, g);
    this.gainXp(p, 'trade', 1);
    this.msg(p.uid, 'sys', `你买了${bought}份${D.GOODS[g].name}，花了${D.money(cost)}。${this.load(p) > this.carryCap(p) ? '（负重过大，行进会变慢）' : ''}`);
  }
  cmdSell(p, arg) {
    const w = this.w; const S = this.S(p); if (!S) return this.msg(p.uid, 'err', '这里没有人收货。');
    const [name, qs] = arg.split(/\s+/);
    const relic = p.relics.findIndex((r) => r.name.includes(name || '###'));
    if (relic >= 0) {
      const merchant = S.npcs.some((n) => w.st.npcs[n]?.role === 'merchant');
      if (!merchant) return this.msg(p.uid, 'err', '这里没有识货的商人。去市镇或城市试试。');
      const r = p.relics.splice(relic, 1)[0]; const v = Math.round(r.value * (0.8 + p.skills.trade * 0.04)); p.gold += v; S.wealth -= v * 0.5;
      if (this.sysHook) this.sysHook(p, 'trade', v);
      return this.msg(p.uid, 'good', `商人翻来覆去看了半天，用${D.money(v)}收下了${r.name}。`);
    }
    const g = this.findGood(name || '');
    if (!g) { const it = this.findItem(name || ''); if (it) return this.sellItem(p, it); return this.msg(p.uid, 'err', '卖什么？（例如：卖 毛皮 2）'); }
    const have = p.goods[g] || 0; if (!have) return this.msg(p.uid, 'err', `你没有${D.GOODS[g].name}。`);
    const qty = Math.min(have, Math.max(1, parseInt(qs || String(have), 10) || have));
    let got = 0, sold = 0;
    for (let k = 0; k < qty; k++) { const pr = this.sellPrice(p, p.sid, g); if (S.wealth < got + pr) break; got += pr; S.stock[g] += 1; sold++; }
    if (!sold) return this.msg(p.uid, 'err', '这里的人拿不出钱来买你的货。');
    p.goods[g] -= sold; p.gold += got; S.wealth -= got; S.prices[g] = w.price(p.sid, g);
    this.gainXp(p, 'trade', Math.max(1, Math.round(got / 40)));
    if (this.sysHook) this.sysHook(p, 'trade', got);
    this.msg(p.uid, 'sys', `你卖出${sold}份${D.GOODS[g].name}，得了${D.money(got)}。`);
  }
  shopList(p) {
    const w = this.w; const S = this.S(p); if (!S) return null;
    const type = w.sGeo(p.sid).type;
    const smith = S.npcs.some((n) => w.st.npcs[n]?.role === 'smith');
    const big = ['town', 'city', 'capital'].includes(type);
    // tier 1: any smith; tier 2: towns, cities, castles; tier 3: only cities and the capital
    const tierOk = (t) => (t || 1) <= 1 || (t === 2 && (big || type === 'castle')) || (t === 3 && (type === 'city' || type === 'capital'));
    const wf = clamp(Math.sqrt(S.prices.weapons / 40), 0.7, 1.9);
    const mf = clamp((S.wealth / S.pop) / 3, 0.8, 1.5);
    const pm = 1 + (this.race(p).priceMod || 0);
    const list = [];
    for (const [k, it] of Object.entries(D.ITEMS)) {
      if (!tierOk(it.tier) || it.slot === 'relic') continue;
      if (['weapon', 'armor', 'helmet', 'shield', 'cloak'].includes(it.slot)) { if (!smith && it.slot !== 'cloak') continue; if (it.slot === 'cloak' && !smith && !big) continue; list.push({ k, price: D.r2(it.price * wf * pm) }); }
      else if (it.slot === 'mount') { if (big || type === 'castle' || (it.tier === 1 && type === 'village')) list.push({ k, price: D.r2(it.price * mf * pm) }); }
      else list.push({ k, price: D.r2(it.price * pm) });
    }
    return list;
  }
  itemDesc(it) {
    if (it.battle) return '战斗专用 · ' + it.desc;
    const t = [];
    if (it.atk) t.push((it.slot === 'mount' ? '冲锋+' : '攻') + it.atk);
    if (it.def) t.push('防' + it.def);
    if (it.crit) t.push(`${it.crit}-20暴击`);
    const bn = [].concat(it.bane || []);
    const BN = { beast: '克野兽+2', big: '克巨怪+2', undead: '克亡灵+2', men: '克强盗+2' };
    for (const b of bn) t.push(BN[b]);
    if (it.guard) t.push(`格挡减伤${Math.round(it.guard * 100)}%`);
    if (it.ranged) t.push(`首回合+${it.rangedBonus || 3}`);
    if (it.twoHanded) t.push('双手');
    if (it.heavy) t.push('沉重');
    if (it.coldProof) t.push('御寒防雪');
    else if (it.weatherProof) t.push('防雨雾');
    if (it.speed) t.push('速度×' + (1 / it.speed).toFixed(1) + ' 负重+' + it.carry);
    if (it.antiPoison && !it.relicDesc) t.push(`抗毒${Math.round(it.antiPoison * 100)}%`);
    if (it.rollBonus && !it.relicDesc) t.push(`战斗+${it.rollBonus}`);
    if (it.undeadBane && !it.relicDesc) t.push(`克亡灵+${it.undeadBane}`);
    if (it.sneakMul && !it.relicDesc) t.push(`遇匪-${Math.round((1 - it.sneakMul) * 100)}%`);
    if (it.heal) t.push('疗伤+' + it.heal);
    if (it.fatigueHeal) t.push('解乏+' + it.fatigueHeal);
    if (it.curePoison) t.push('立解奇毒');
    if (it.cureBonus) t.push('强效祛病');
    if (it.sharp) t.push(`磨刃+${it.sharp}`);
    if (it.smokeBomb) t.push('下次逃跑/潜行+5');
    if (it.silverOil) t.push('6时辰克亡灵+3');
    if (it.poisonOil) t.push('6时辰克野兽/强盗+2·磨刃+2');
    if (it.holyWater) t.push('6时辰克亡灵+2·洗刷异端');
    if (it.holyCleanse) t.push(`异端-${it.holyCleanse}`);
    if (it.fleeBonus && !it.relicDesc) t.push(`逃跑潜行+${it.fleeBonus}`);
    if (it.elixir === 'sight') t.push('12时辰夜视·探索+2');
    if (it.elixir === 'fury') t.push('6时辰战斗+2·回血');
    if (it.talisman) t.push('挡下一次死亡');
    if (it.occultScroll) t.push('显现全部古遗迹');
    if (it === D.ITEMS.torch) t.push('遗迹照明·拆阱+2');
    if (it.relicDesc) t.push(it.relicDesc);
    if (it.tier === 4 && it.slot) t.push(it.slot === 'relic' ? '奇遇遗物' : '古墓珍品');
    return t.join(' ');
  }
  cmdShop(p) {
    const list = this.shopList(p); if (!list) return this.msg(p.uid, 'err', '这里没有店铺。');
    const order = ['weapon', 'armor', 'helmet', 'shield', 'cloak', 'mount', null];
    list.sort((a, b) => order.indexOf(D.ITEMS[a.k].slot) - order.indexOf(D.ITEMS[b.k].slot));
    let last; const rows = [];
    for (const { k, price } of list) {
      const it = D.ITEMS[k];
      if (it.slot !== last) { last = it.slot; rows.push(`— ${it.slot ? D.SLOT_NAMES[it.slot] : '杂货与药剂'} —`); }
      rows.push(`${it.name}　${D.money(price)}　${this.itemDesc(it)}${p.equip[it.slot] === k ? '　（已装备）' : ''}`);
    }
    const hint = this.w.sGeo(p.sid).type === 'village' ? '\n（村里铁匠只打些粗家伙。好兵器要去市镇或大城，也可自备铁矿“制作”锻造。）' : '';
    this.msg(p.uid, 'sys', '【店铺】\n' + rows.join('\n') + hint + '\n用法：买 长剑 / 卖 匕首 / 装备 长剑 / 卸下 圆盾 / 使用 磨刀石');
    this.send(p.uid, { t: 'catalog', kind: 'shop', sid: p.sid, rows: list.map(({ k, price }) => {
      const it = D.ITEMS[k];
      return { name: it.name, buy: D.money(price), desc: this.itemDesc(it), slot: D.SLOT_NAMES[it.slot] || '杂货与药剂' };
    }) });
  }
  buyItem(p, k) {
    const list = this.shopList(p) || []; const e = list.find((x) => x.k === k);
    if (!e) return this.msg(p.uid, 'err', `这里买不到${D.ITEMS[k].name}。`);
    if (p.gold < e.price) return this.msg(p.uid, 'err', `${D.ITEMS[k].name}要${D.money(e.price)}，你的钱不够。`);
    p.gold -= e.price; const S = this.S(p); S.wealth += e.price;
    const it = D.ITEMS[k];
    const blocked = (it.slot === 'shield' && p.equip.weapon && D.ITEMS[p.equip.weapon].twoHanded) || (it.twoHanded && p.equip.shield);
    if (it.slot && !p.equip[it.slot] && !blocked) { p.equip[it.slot] = k; if (this.applyBuffs) this.applyBuffs(p); this.msg(p.uid, 'good', `你买下了${it.name}，并装备上了。`); }
    else { p.items.push(k); this.msg(p.uid, 'good', `你买下了${it.name}。${it.slot ? `（输入“装备 ${it.name}”来使用）` : ''}`); }
  }
  sellItem(p, k) {
    const idx = p.items.indexOf(k); if (idx < 0) return this.msg(p.uid, 'err', `你背包里没有${D.ITEMS[k].name}（已装备的要先卸下）。`);
    const v = D.r2(D.ITEMS[k].price * (0.4 + p.skills.trade * 0.01)); p.items.splice(idx, 1); p.gold += v;
    this.msg(p.uid, 'sys', `你把${D.ITEMS[k].name}卖了${D.money(v)}。`);
  }
  cmdEquip(p, arg) {
    const k = this.findItem(arg); const idx = k ? p.items.indexOf(k) : -1;
    if (idx < 0) return this.msg(p.uid, 'err', '你背包里没有这个。');
    const it = D.ITEMS[k]; if (!it.slot) return this.msg(p.uid, 'err', '这个没法装备。');
    if (it.slot === 'shield' && p.equip.weapon && D.ITEMS[p.equip.weapon].twoHanded) return this.msg(p.uid, 'err', `${D.ITEMS[p.equip.weapon].name}要双手握持，腾不出手拿盾。`);
    p.items.splice(idx, 1); if (p.equip[it.slot]) p.items.push(p.equip[it.slot]); p.equip[it.slot] = k;
    let extra = '';
    if (it.twoHanded && p.equip.shield) { p.items.push(p.equip.shield); extra = `（${it.name}要双手握持，你把${D.ITEMS[p.equip.shield].name}背到了身后）`; p.equip.shield = null; }
    this.msg(p.uid, 'sys', `你装备了${it.name}。${extra}`);
    if (this.applyBuffs) this.applyBuffs(p);
  }
  cmdUnequip(p, arg) {
    const slot = Object.keys(p.equip).find((s) => p.equip[s] && D.ITEMS[p.equip[s]].name === arg)
      || Object.keys(p.equip).find((s) => p.equip[s] && D.ITEMS[p.equip[s]].name.includes(arg));
    if (!slot) return this.msg(p.uid, 'err', '你没装备这个。');
    p.items.push(p.equip[slot]); this.msg(p.uid, 'sys', `你卸下了${D.ITEMS[p.equip[slot]].name}。`); p.equip[slot] = null;
    if (this.applyBuffs) this.applyBuffs(p);
  }
  cmdEat(p, arg) {
    let g = arg ? this.findGood(arg) : ['meat', 'fish', 'grain'].find((x) => (p.goods[x] || 0) > 0);
    if (!g || !D.GOODS[g].food || !(p.goods[g] > 0)) {
      const S = this.S(p);
      if (S && S.npcs.some((n) => this.w.st.npcs[n]?.role === 'innkeeper')) {
        const cost = Math.max(1, Math.round(S.prices.grain * 0.8)); if (p.gold < cost) return this.msg(p.uid, 'err', '你身无分文，也没有干粮。');
        p.gold -= cost; S.wealth += cost; p.hunger = Math.max(0, p.hunger - 50);
        return this.msg(p.uid, 'sys', `你在酒馆要了一碗炖菜和一块黑面包，花了${D.money(cost)}。`);
      }
      return this.msg(p.uid, 'err', '你身上没有吃的。（可以在市场买粮食、去打猎，或到有酒馆的地方吃饭）');
    }
    p.goods[g]--; p.hunger = Math.max(0, p.hunger - { meat: 45, fish: 40, grain: 35 }[g]);
    this.msg(p.uid, 'sys', `你吃了些${D.GOODS[g].name}。（${this.hungerText(p.hunger)}）`);
  }
  cmdRest(p, arg) {
    const w = this.w; const S = this.S(p);
    const hours = clamp(parseInt(arg || '8', 10) || 8, 1, 12);
    if (S) {
      const type = w.sGeo(p.sid).type;
      const cost = { village: 2, town: 4, city: 6, capital: 8, castle: 3, monastery: 0 }[type] ?? 3;
      const inn = S.npcs.some((n) => w.st.npcs[n]?.role === 'innkeeper') || type === 'monastery' || type === 'castle';
      if (inn) {
        if (p.gold < cost) return this.msg(p.uid, 'err', `住一晚要${D.money(cost)}，你付不起。你可以到野外露宿。`);
        p.gold -= cost; S.wealth += cost;
        this.msg(p.uid, 'sys', type === 'monastery' ? '修士们给你安排了一间简朴的客房。' : `你花${D.money(cost)}要了一张床。`);
        return this.startBusy(p, 'rest', '休息', hours, { inn: true });
      }
    }
    this.msg(p.uid, 'sys', '你找了个避风处生起营火，裹紧斗篷躺下。（野外露宿有风险）');
    this.startBusy(p, 'rest', '露宿', hours, { inn: false });
  }
  cmdWork(p) {
    const w = this.w; const S = this.S(p); if (!S) return this.msg(p.uid, 'err', '荒郊野外没有活干。（可以“打猎”或“采集”）');
    const type = w.sGeo(p.sid).type; const m = w.month; const prosper = clamp(S.wealth / S.pop, 0.3, 6);
    let desc, wage, skill = 'survival';
    if (type === 'village') { const harvest = m >= 6 && m <= 9; desc = harvest ? '帮农户收割庄稼' : m >= 2 && m <= 4 ? '帮农户犁地播种' : '帮人劈柴修篱笆'; wage = (harvest ? 7 : 4) + prosper * 0.5; }
    else if (type === 'castle') { if (p.skills.combat >= 2) { desc = '替城堡站岗'; wage = 9; skill = 'combat'; } else { desc = '在马厩里铲马粪'; wage = 4; } }
    else if (type === 'monastery') { if (p.skills.speech >= 3) { desc = '帮修士抄写经卷'; wage = 8; skill = 'speech'; } else { desc = '在修道院菜园里干活'; wage = 3; } }
    else { desc = pick(['在码头扛货', '给商行跑腿', '在作坊里帮工', '给酒馆搬酒桶']); wage = 5 + prosper; skill = Math.random() < 0.5 ? 'trade' : 'survival'; }
    if (S.wealth < wage * 3) return this.msg(p.uid, 'err', '这里的人穷得连工钱都付不起了。');
    wage = Math.round(wage * rand(0.85, 1.15));
    this.msg(p.uid, 'sys', `你开始${desc}……（约4个时辰）`);
    this.startBusy(p, 'work', '打工', 4, { wage, desc, skill });
  }
  cmdHunt(p) { if (p.sid != null) return this.msg(p.uid, 'err', '得先离开城镇，到野外去打猎。'); this.msg(p.uid, 'sys', '你潜入荒野，开始寻找猎物的踪迹……'); this.startBusy(p, 'hunt', '打猎', 3); }
  cmdForage(p) { if (p.sid != null) return this.msg(p.uid, 'err', '得到野外去采集。'); this.msg(p.uid, 'sys', '你在周围仔细寻找有用的草药……'); this.startBusy(p, 'forage', '采集', 2); }
  cmdSearch(p) { this.msg(p.uid, 'sys', '你爬上高处，仔细观察四周的动静……'); this.startBusy(p, 'search', '搜索', 1); }
  // cmdExplore (multi-layer ruin expeditions) lives in delve.js

  // ------------------------------------------------------------ people & information
  cmdPeople(p) {
    const w = this.w; const S = this.S(p); if (!S) return this.msg(p.uid, 'sys', '四下无人。');
    const lines = S.npcs.map((n) => w.st.npcs[n]).filter(Boolean).map((n) => { const rel = n.rel[p.uid] || 0; return `${w.roleTitle(n)} ${n.name}（${n.age}岁${rel > 15 ? '，对你友善' : rel < -15 ? '，对你冷淡' : ''}）`; });
    this.msg(p.uid, 'sys', `【${w.sName(p.sid)}的人物】\n${lines.join('\n')}\n用法：交谈 铁匠 / 交谈 ${w.st.npcs[S.npcs[0]]?.name || '名字'} 最近有强盗吗？`);
  }
  findNpc(p, q) {
    const w = this.w; const S = this.S(p); if (!S) return null;
    const npcs = S.npcs.map((n) => w.st.npcs[n]).filter(Boolean);
    return npcs.find((n) => n.name === q) || npcs.find((n) => n.name.includes(q) || q.includes(n.name.split('·')[0])) || npcs.find((n) => w.roleTitle(n) === q || w.roleTitle(n).includes(q));
  }
  async cmdTalk(p, arg) {
    const w = this.w;
    if (!arg) return this.cmdPeople(p);
    let npc = null, said = '';
    const parts = arg.split(/\s+/);
    npc = this.findNpc(p, parts[0]); said = parts.slice(1).join(' ');
    if (!npc) { for (let k = Math.min(arg.length, 8); k >= 2 && !npc; k--) { npc = this.findNpc(p, arg.slice(0, k)); if (npc) said = arg.slice(k).trim(); } }
    if (!npc) return this.msg(p.uid, 'err', '这里没有这个人。（输入“人物”查看）');
    if (said) this.msg(p.uid, 'you', `你对${npc.name}说：“${said}”`);
    npc.rel[p.uid] = clamp((npc.rel[p.uid] || 0) + (Math.random() < 0.3 ? 1 : 0), -100, 100);
    let reply = null;
    if (this.nar.enabled) {
      this.send(p.uid, { t: 'typing', who: npc.name });
      reply = await this.nar.npcReplyLLM(w, npc, p, said);
    }
    reply = reply || this.nar.npcReply(w, npc, p, said);
    if (said) w.remember(npc, `${w.dateStr()} ${p.name}跟我说：“${said.slice(0, 30)}”`);
    this.msg(p.uid, 'npc', reply);
  }
  cmdRumors(p) {
    const w = this.w; if (p.sid == null || !w.st.settlements[p.sid]) return this.msg(p.uid, 'err', '这里没有人可以打听消息。');
    const S = this.S(p); const inn = S.npcs.some((n) => w.st.npcs[n]?.role === 'innkeeper');
    const rs = w.rumorsAt(p.sid, inn ? 9 : 5);
    if (!rs.length) return this.msg(p.uid, 'sys', '最近没听到什么新鲜事。');
    const lines = rs.map((r) => { const ago = Math.floor((w.st.time - r.known[p.sid]) / D.MIN_PER_DAY); return `· ${r.text}${r.origin !== p.sid ? `（消息从${w.sName(r.origin)}传来` : '（本地'}${ago > 0 ? `，${ago}天前听说` : '，刚传开'}）`; });
    this.msg(p.uid, 'rumor', `${inn ? '酒馆里人声嘈杂，你竖起耳朵听着：' : '你和当地人闲聊了几句：'}\n${lines.join('\n')}`);
  }
  cmdChronicle(p) {
    const w = this.w; const cutoff = w.st.time - 10 * D.MIN_PER_DAY;
    const es = w.st.chronicle.filter((c) => c.t < cutoff).slice(-15);
    this.msg(p.uid, 'sys', '【史官记录】（史官的记录总是姗姗来迟，最近十天的事要靠打听）\n' + (es.map((c) => `${w.dateStr(c.t)}　${c.text}`).join('\n') || '尚无记载。'));
  }

  // ------------------------------------------------------------ contracts
  localContracts(p) {
    const w = this.w;
    return Object.values(w.st.contracts).filter((c) => c.sid === p.sid && (c.deadline > w.st.time) && !(c.type === 'escort' && w.st.caravans[c.caravan]?.state !== 'loading')).sort((a, b) => a.created - b.created);
  }
  cmdJobs(p) {
    const w = this.w; if (p.sid == null) return this.msg(p.uid, 'err', '这里没有告示板。');
    if (this.S(p)) this.msg(p.uid, 'sys', '可另查“团队委托”。全队会合后由队长接取，职业按出身计算。');
    const cs = this.localContracts(p);
    if (!cs.length) return this.msg(p.uid, 'sys', '告示板上空空如也。');
    const typeName = { deliver: '收购', bounty: '悬赏', courier: '送信', escort: '护送' };
    this.msg(p.uid, 'sys', `【${w.sName(p.sid)}告示板】\n` + cs.map((c, i) => `${i + 1}. [${typeName[c.type]}] ${c.text} 报酬${D.money(c.reward)}，期限至${w.timeStr(c.deadline)}${p.contracts.includes(c.id) ? '（已接）' : ''}`).join('\n') + '\n用法：接受 1');
  }
  cmdAccept(p, arg) {
    const w = this.w; const cs = this.localContracts(p); const c = cs.find((job) => job.id === arg) || cs[Number(arg) - 1];
    if (!c) return this.msg(p.uid, 'err', '没有这个编号的委托。（输入“委托”查看）');
    if (c.playerPosted && c.posterUid === p.uid) return this.msg(p.uid, 'err', '这是你自己发布的委托。（若想取消请输入“发布 撤回 编号”）');
    if (p.contracts.includes(c.id)) return this.msg(p.uid, 'err', '你已经接了这个委托。');
    if (p.contracts.length >= 6) return this.msg(p.uid, 'err', '你手上的委托太多了。');
    if (c.type === 'escort') {
      if (p.escort) return this.msg(p.uid, 'err', '你已经在护送别的商队了。');
      p.escort = c.caravan; p.travel = null;
      this.msg(p.uid, 'good', `你和${w.st.caravans[c.caravan].master}谈妥了，商队出发时你将随行护送。（期间不能自行离开）`);
    } else if (c.type === 'courier') {
      p.letters.push({ cid: c.id, dest: c.dest });
      this.msg(p.uid, 'good', `你收下了一封盖着火漆印的信，要送到${w.sName(c.dest)}。`);
    } else if (c.type === 'bounty') this.msg(p.uid, 'good', '你接下了悬赏。完成后回到这里“交付”领赏。');
    else this.msg(p.uid, 'good', `你接下了委托：${c.text}`);
    p.contracts.push(c.id); c.takers.push(p.uid);
  }
  cmdAbandon(p, arg) {
    const w = this.w; const mine = p.contracts.map((cid) => w.st.contracts[cid]).filter(Boolean);
    const c = mine.find((x) => x.id === arg) || mine[(parseInt(arg, 10) || 1) - 1];
    if (!c) return this.msg(p.uid, 'err', '你没有这个委托。');
    p.contracts = p.contracts.filter((x) => x !== c.id); c.takers = c.takers.filter((u) => u !== p.uid);
    if (c.type === 'escort') p.escort = null;
    if (c.type === 'courier') p.letters = p.letters.filter((l) => l.cid !== c.id);
    if (!c.playerPosted) this.repS(p, c.sid, -3);
    this.msg(p.uid, 'sys', '你放弃了委托。');
  }
  cmdDeliver(p) {
    const w = this.w; let done = 0;
    const party = this.partyOf(p);
    if (party?.job && !p.leader && this.partyProgress(p, party).ready) { this.cmdPartyDeliver(p); done++; }
    for (const cid of [...p.contracts]) {
      const c = w.st.contracts[cid];
      if (!c) { p.contracts = p.contracts.filter((x) => x !== cid); continue; }
      const issuer = w.st.npcs[c.issuer];
      if (c.type === 'deliver' && c.sid === p.sid) {
        if ((p.goods[c.good] || 0) < c.qty) { this.msg(p.uid, 'err', `还差${c.qty - (p.goods[c.good] || 0)}份${D.GOODS[c.good].name}。`); continue; }
        const S = this.S(p); p.goods[c.good] -= c.qty;
        const pay = c.reward; p.gold = D.r2(p.gold + pay);
        if (c.playerPosted) {
          w.addClaim(c.posterUid, { good: c.good, qty: c.qty, note: `${p.name}完成了你在${w.sName(p.sid)}的收购契约，交来${c.qty}份${D.GOODS[c.good].name}。` });
          const poster = this.players.get(c.posterUid);
          if (poster) { this.msg(poster.uid, 'good', `【契约完成】${p.name}向${w.sName(p.sid)}商栈交付了${c.qty}份${D.GOODS[c.good].name}！（在城镇输入“领取”取货）`); this.sendState(poster); }
          p.stats.deliveries++; this.gainXp(p, 'trade', 6);
          this.msg(p.uid, 'good', `你向商栈交付了${c.qty}份${D.GOODS[c.good].name}，领到了${c.posterName || '雇主'}托管的赏金 ${D.money(pay)}！`);
        } else {
          S.stock[c.good] += c.qty; S.prices[c.good] = w.price(p.sid, c.good);
          S.wealth = Math.max(0, S.wealth - pay * 0.5);
          if (S.owner != null) w.st.factions[S.owner].treasury -= pay * 0.5;
          this.repS(p, p.sid, 8); p.stats.deliveries++; this.gainXp(p, 'trade', 8);
          if (issuer) { issuer.rel[p.uid] = clamp((issuer.rel[p.uid] || 0) + 12, -100, 100); w.remember(issuer, `${w.dateStr()} ${p.name}给我们送来了${c.qty}${D.GOODS[c.good].name}，解了燃眉之急。`); }
          this.msg(p.uid, 'good', `你交付了${c.qty}份${D.GOODS[c.good].name}，得到${D.money(pay)}。${c.good === 'grain' ? '人们感激地望着粮车。' : ''}`);
          if (c.good === 'grain' && S.famine) w.rumor(`${p.name}给${w.sName(p.sid)}运来了救命粮。`, p.sid, 2);
        }
        this.closeContract(c, p); done++;
      } else if (c.type === 'courier' && c.dest === p.sid) {
        p.letters = p.letters.filter((l) => l.cid !== c.id);
        p.gold = D.r2(p.gold + c.reward); this.repS(p, p.sid, 3); this.repS(p, c.sid, 4); this.gainXp(p, 'speech', 4);
        const A = w.st.settlements[c.sid], B = this.S(p);
        if (A && B && A.owner !== B.owner) { const fa = w.st.factions[A.owner], fb = w.st.factions[B.owner]; if (fa && fb) { fa.relations[B.owner] = clamp((fa.relations[B.owner] || 0) + 2, -100, 100); fb.relations[A.owner] = fa.relations[B.owner]; } }
        const tl = w.st.npcs[B?.lord];
        this.msg(p.uid, 'good', `${tl ? w.roleTitle(tl) + tl.name : '领主'}拆开信读了一遍，${pick(['眉头紧锁', '点了点头', '露出意味深长的微笑'])}，赏了你${D.money(c.reward)}。`);
        this.closeContract(c, p); done++;
      } else if (c.type === 'bounty' && c.sid === p.sid) {
        const alive = c.outlawUid ? w.st.bounties[c.outlawUid] : (w.st.gangs[c.target] || w.st.monsters[c.target]);
        if (alive) { this.msg(p.uid, 'err', '悬赏的目标还在逍遥法外。'); continue; }
        if (!(w.st.slain[c.target] || []).includes(p.uid)) { this.msg(p.uid, 'sys', '目标已经被别人解决了，悬赏作废。'); p.contracts = p.contracts.filter((x) => x !== cid); continue; }
        const S = this.S(p); p.gold = D.r2(p.gold + c.reward);
        if (!c.playerPosted) {
          S.wealth = Math.max(0, S.wealth - c.reward);
          this.repS(p, p.sid, 12);
          if (issuer) { issuer.rel[p.uid] = clamp((issuer.rel[p.uid] || 0) + 15, -100, 100); w.remember(issuer, `${w.dateStr()} ${p.name}为我们除掉了一大祸害。`); }
          this.msg(p.uid, 'good', `${issuer ? w.roleTitle(issuer) + issuer.name : '领主'}亲自把${D.money(c.reward)}赏金交到你手上。“干得好！”`);
        } else {
          const poster = this.players.get(c.posterUid);
          if (poster) this.msg(poster.uid, 'good', `【悬赏达成】${p.name}完成了你在${w.sName(p.sid)}张贴的悬赏！`);
          this.msg(p.uid, 'good', `商栈核验战果无误，将${c.posterName || '雇主'}托管的 ${D.money(c.reward)} 赏金交到了你手中！`);
        }
        this.gainXp(p, 'combat', 10);
        this.closeContract(c, p); done++;
      }
    }
    if (!done) this.msg(p.uid, 'sys', '这里没有你可以交付的委托。');
  }
  closeContract(c, p) {
    const w = this.w;
    for (const u of c.takers) { const o = this.players.get(u); if (o) { o.contracts = o.contracts.filter((x) => x !== c.id); if (o !== p) this.msg(o.uid, 'sys', `委托“${c.text.slice(0, 20)}…”已被${p.name}完成。`); if (c.type === 'courier') o.letters = o.letters.filter((l) => l.cid !== c.id); } }
    if (p && this.sysHook) this.sysHook(p, 'contract', 1);
    delete w.st.contracts[c.id];
  }

  // ------------------------------------------------------------ combat commands
  cmdFight(p) { this.resolveEncounter(p, '战斗'); }
  cmdFlee(p) { this.resolveEncounter(p, '逃跑'); }
  cmdPay(p) { this.resolveEncounter(p, '交钱'); }
  cmdNegotiate(p) { this.resolveEncounter(p, '谈判'); }
  cmdAttack(p, arg) {
    const w = this.w;
    // Bounty-hunter capture against wanted outlaw players on the same wilderness tile
    if (p.sid == null && arg) {
      const outlaw = this.playersAt(p.x, p.y, p.uid).find((o) => o.name === arg && w.st.bounties && w.st.bounties[o.uid]);
      if (outlaw) {
        if (outlaw._battle) return this.msg(p.uid, 'err', '对方正在交战。');
        if (this.partyOf(p) && this.partyOf(p) === this.partyOf(outlaw)) return this.msg(p.uid, 'err', '不能缉拿自己的队友。');
        const b = w.st.bounties[outlaw.uid];
        const mod = Math.round(clamp((this.power(p) - this.power(outlaw)) / 4, -8, 8));
        const a = this.d20(p); const ob = this.d20(outlaw);
        const ps = a.nat + Math.max(0, mod), os = ob.nat + Math.max(0, -mod);
        const line = `🎲 缉拿通缉犯：${p.name} ${a.nat}${this.fmtMod(Math.max(0, mod))}=${ps}　对　${outlaw.name} ${ob.nat}${this.fmtMod(Math.max(0, -mod))}=${os}`;
        this.msg(p.uid, 'combat', line); this.msg(outlaw.uid, 'combat', line);
        if (ps >= os) {
          const fine = D.r2(Math.min(outlaw.gold, b.amount));
          outlaw.gold = D.r2(outlaw.gold - fine);
          const reward = D.r2(Math.max(25, b.amount * 0.7));
          p.gold = D.r2(p.gold + reward);
          outlaw.hp = Math.max(12, outlaw.hp - 20);
          delete w.st.bounties[outlaw.uid];
          w.st.slain[`outlaw_${outlaw.uid}`] = [...new Set([...(w.st.slain[`outlaw_${outlaw.uid}`] || []), p.uid])];
          p.rep.f[b.fid] = clamp((p.rep.f[b.fid] || 0) + 12, -100, 100);
          this.msg(p.uid, 'good', `你击败并擒获了通缉犯${outlaw.name}，押送巡逻队领得官府赏红 ${D.money(reward)}！（若有玩家加码悬赏，可回城“交付”）`);
          this.msg(outlaw.uid, 'danger', `你被赏金猎人${p.name}击倒擒获，被搜走 ${D.money(fine)} 罚金后释放，通缉令随之注销。`);
        } else {
          p.hp = Math.max(12, p.hp - 18);
          this.msg(p.uid, 'bad', `你没能拿下通缉犯${outlaw.name}，反被对方击退！（生命-18）`);
          this.msg(outlaw.uid, 'sys', `${p.name}企图缉拿你领赏，被你狠狠击退！`);
        }
        this.sendState(outlaw);
        return;
      }
    }
    const targets = [
      ...Object.values(w.st.gangs).filter((g) => Math.max(Math.abs(g.x - p.x), Math.abs(g.y - p.y)) <= 1).map((g) => ({ kind: 'gang', ref: g, name: g.name })),
      ...Object.values(w.st.monsters).filter((m) => Math.max(Math.abs(m.x - p.x), Math.abs(m.y - p.y)) <= 1).map((m) => ({ kind: 'monster', ref: m, name: m.name })),
    ];
    if (!targets.length) return this.msg(p.uid, 'err', '附近没有可以攻击的目标。（先“搜索”找到强盗或野兽的位置，再走到它旁边）');
    const t = targets.find((x) => arg && x.name.includes(arg)) || targets[0];
    if (w.engagedFoes?.has(t.ref)) return this.msg(p.uid, 'err', '对方正在交战。');
    if (t.kind === 'gang') { t.ref.x = p.x; t.ref.y = p.y; }
    this.msg(p.uid, 'danger', `你${this.party(p).length > 1 ? '和同伴们' : ''}向${t.name}发起了攻击！`);
    p.travel = null;
    this.fight(p, t.kind, t.ref, 1.1);
  }

  // ------------------------------------------------------------ social
  cmdSay(p, arg) {
    if (!arg) return;
    const others = this.playersAt(p.x, p.y, p.uid);
    this.msg(p.uid, 'chat', `你说：“${arg}”`);
    for (const o of others) this.msg(o.uid, 'chat', `${p.name}说：“${arg}”`);
    if (!others.length) this.msg(p.uid, 'sys', '（附近没有其他冒险者听见。）');
  }
  cmdShout(p, arg) {
    if (!arg) return;
    const now = Date.now(); if (p._lastShout && now - p._lastShout < 3000) return this.msg(p.uid, 'err', '喊得太频繁了。');
    p._lastShout = now;
    for (const o of this.players.values()) this.msg(o.uid, 'shout', `[全服] ${p.name}：${arg.slice(0, 200)}`);
  }
  cmdTell(p, arg) {
    const sp = arg.indexOf(' '); if (sp < 0) return this.msg(p.uid, 'err', '用法：密 玩家名 内容');
    const name = arg.slice(0, sp), text = arg.slice(sp + 1);
    const uid = this.byName.get(name); if (!uid) return this.msg(p.uid, 'err', `${name}不在线。`);
    this.msg(uid, 'tell', `${p.name}悄悄对你说：${text}`); this.msg(p.uid, 'tell', `你悄悄对${name}说：${text}`);
  }
  cmdGive(p, arg) {
    const parts = arg.split(/\s+/); if (parts.length < 2) return this.msg(p.uid, 'err', '用法：给 玩家名 1金20银 / 给 玩家名 银币 30 / 给 玩家名 粮食 3 / 给 玩家名 长剑');
    const o = this.playersAt(p.x, p.y, p.uid).find((x) => x.name === parts[0]);
    if (!o) return this.msg(p.uid, 'err', `${parts[0]}不在这里。`);
    const what = parts[1], n = Math.max(1, parseInt(parts[2] || '1', 10) || 1);
    const amt = this.parseGiveMoney(parts.slice(1).join(''));
    if (amt != null) {
      if (amt <= 0) return this.msg(p.uid, 'err', '给多少？（例：给 张三 1金20银5铜）');
      if (amt > D.r2(p.gold)) return this.msg(p.uid, 'err', `你只有${D.money(p.gold)}。`);
      p.gold = D.r2(p.gold - amt); o.gold = D.r2(o.gold + amt);
      this.msg(p.uid, 'sys', `你给了${o.name}${D.money(amt)}。`); this.msg(o.uid, 'good', `${p.name}给了你${D.money(amt)}。`);
      this.sendState(o); return;
    }
    const g = this.findGood(what);
    if (g) { const q = Math.min(n, p.goods[g] || 0); if (!q) return this.msg(p.uid, 'err', `你没有${D.GOODS[g].name}。`); p.goods[g] -= q; o.goods[g] = (o.goods[g] || 0) + q; this.msg(p.uid, 'sys', `你给了${o.name}${q}份${D.GOODS[g].name}。`); this.msg(o.uid, 'good', `${p.name}给了你${q}份${D.GOODS[g].name}。`); this.sendState(o); return; }
    const k = this.findItem(what); const idx = k ? p.items.indexOf(k) : -1;
    if (idx >= 0) { p.items.splice(idx, 1); o.items.push(k); this.msg(p.uid, 'sys', `你把${D.ITEMS[k].name}给了${o.name}。`); this.msg(o.uid, 'good', `${p.name}送给你一件${D.ITEMS[k].name}。`); this.sendState(o); return; }
    this.msg(p.uid, 'err', '你没有这个东西。（已装备的物品要先卸下）');
  }
  // "金币5" / "银币 30" / "铜币80" / "钱 1金2银" / "1金2银3铜" -> silver, or null if this isn't money
  parseGiveMoney(t) {
    const m = t.match(/^(金币|金|银币|银|铜币|铜|钱|文)(\d+(?:\.\d+)?)$/);
    if (m) { const v = +m[2]; return D.r2(v * ({ 金币: 100, 金: 100, 铜币: 0.01, 铜: 0.01 }[m[1]] || 1)); }
    const m2 = t.match(/^(钱|钱币)(.+)$/); if (m2) return D.parseMoney(m2[2]);
    if (/[金银铜]/.test(t)) return D.parseMoney(t);
    return null;
  }

  // ------------------------------------------------------------ player-to-player trade (escrow at accept time)
  cmdTrade(p, arg) {
    const parts = arg.split(/\s+/).filter(Boolean);
    if (parts.length < 3) return this.msg(p.uid, 'err', '用法：交易 玩家名 货物或物品 [数量] 价钱　例：交易 张三 毛皮 5 1金20银 / 交易 张三 长剑 80银');
    const o = this.playersAt(p.x, p.y, p.uid).find((x) => x.name === parts[0]);
    if (!o) return this.msg(p.uid, 'err', `${parts[0]}不在这里。（交易双方要在同一个地方）`);
    const price = D.parseMoney(parts[parts.length - 1]);
    if (price == null || price < 0) return this.msg(p.uid, 'err', '价钱看不懂。写成 1金20银5铜 / 35银 / 80铜 这样。');
    const qty = parts.length >= 4 ? Math.max(1, parseInt(parts[2], 10) || 1) : 1;
    const what = parts[1];
    const g = this.findGood(what); const k = g ? null : this.findItem(what);
    if (g) { if ((p.goods[g] || 0) < qty) return this.msg(p.uid, 'err', `你没有${qty}份${D.GOODS[g].name}。`); }
    else if (k) { if (p.items.filter((x) => x === k).length < qty) return this.msg(p.uid, 'err', `你背包里没有${qty}件${D.ITEMS[k].name}。（已装备的要先卸下）`); }
    else return this.msg(p.uid, 'err', `你要卖什么？“${what}”不是货物或物品。`);
    const label = g ? `${qty}份${D.GOODS[g].name}` : `${qty > 1 ? qty + '件' : ''}${D.ITEMS[k].name}`;
    o._offer = { from: p.uid, g, k, qty, price, label, expires: Date.now() + 120000 };
    this.msg(p.uid, 'sys', `你向${o.name}提出：以${D.money(price)}出售${label}。等待对方答复……（2分钟内有效）`);
    this.msg(o.uid, 'event', `${p.name}想以${D.money(price)}卖给你${label}。输入“成交”买下，或“拒绝”。（2分钟内有效）`);
    this.sendState(o);
  }
  cmdDeal(p) {
    const of = p._offer; p._offer = null;
    if (!of || of.expires < Date.now()) return this.msg(p.uid, 'err', '眼下没有人向你开价。');
    const s = this.players.get(of.from);
    if (!s || s.dead || s.x !== p.x || s.y !== p.y) return this.msg(p.uid, 'err', '卖家已经不在这里了。');
    if (D.r2(p.gold) < of.price) { this.msg(s.uid, 'sys', `${p.name}想买，可惜钱不够。`); return this.msg(p.uid, 'err', `你只有${D.money(p.gold)}，不够${D.money(of.price)}。`); }
    if (of.g) {
      if ((s.goods[of.g] || 0) < of.qty) { this.msg(s.uid, 'err', '交易失败：你的货已经不够了。'); return this.msg(p.uid, 'err', '卖家的货已经不够了，交易取消。'); }
      s.goods[of.g] -= of.qty; p.goods[of.g] = (p.goods[of.g] || 0) + of.qty;
    } else {
      if (s.items.filter((x) => x === of.k).length < of.qty) { this.msg(s.uid, 'err', '交易失败：东西已经不在你背包里了。'); return this.msg(p.uid, 'err', '卖家的东西已经不在了，交易取消。'); }
      for (let i = 0; i < of.qty; i++) { s.items.splice(s.items.indexOf(of.k), 1); p.items.push(of.k); }
    }
    p.gold = D.r2(p.gold - of.price); s.gold = D.r2(s.gold + of.price);
    this.gainXp(s, 'trade', 2); this.gainXp(p, 'trade', 1);
    this.msg(p.uid, 'good', `成交！你付给${s.name}${D.money(of.price)}，得到了${of.label}。${this.load(p) > this.carryCap(p) ? '（负重过大，行进会变慢）' : ''}`);
    this.msg(s.uid, 'good', `成交！${p.name}付给你${D.money(of.price)}，买走了${of.label}。`);
    for (const x of this.playersAt(p.x, p.y)) if (x !== p && x !== s) this.msg(x.uid, 'sys', `${s.name}和${p.name}击掌成交。`);
    this.sendState(s);
  }
  cmdRefuse(p) {
    const of = p._offer; p._offer = null;
    if (!of || of.expires < Date.now()) return this.msg(p.uid, 'err', '眼下没有人向你开价。');
    this.msg(p.uid, 'sys', '你摇了摇头，拒绝了。');
    const s = this.players.get(of.from); if (s) this.msg(s.uid, 'sys', `${p.name}拒绝了你的开价（${of.label}，${D.money(of.price)}）。`);
  }
  cmdWho(p) {
    const list = [...this.players.values()].filter(o => o._online).map((o) => `${o.name}（${this.race(o).name}·${D.BACKGROUNDS[o.bg]?.name}）`);
    this.msg(p.uid, 'sys', `当前在线的冒险者（${list.length}人）：\n${list.join('、')}`);
  }
}

Game.VERBS = {
  手动战斗: 'manualBattle', 战中掷骰: 'battleRoll', 战中使用: 'battleItem', 巡查水井: 'partyInspect',
  帮助: 'help', help: 'help', '?': 'help', '？': 'help', h: 'help',
  看: 'look', 观察: 'look', l: 'look', look: 'look',
  状态: 'status', 属性: 'status', st: 'status', status: 'status',
  背包: 'inv', 物品: 'inv', i: 'inv', inv: 'inv',
  地图: 'map', map: 'map', m: 'map',
  去: 'go', 前往: 'go', go: 'go', travel: 'go', 继续赶路: 'go', 继续: 'go', 估程: 'route',
  传送: 'teleport', 法阵: 'teleport', 传送法阵: 'teleport', tp: 'teleport', teleport: 'teleport',
  走: 'move', move: 'move',
  停: 'stop', 停止: 'stop', stop: 'stop',
  市场: 'market', 行情: 'market', market: 'market',
  买: 'buy', buy: 'buy', 卖: 'sell', sell: 'sell',
  商店: 'shop', 铁匠铺: 'shop', shop: 'shop',
  装备: 'equip', equip: 'equip', 卸下: 'unequip', unequip: 'unequip',
  吃: 'eat', 进食: 'eat', eat: 'eat',
  休息: 'rest', 睡觉: 'rest', rest: 'rest', sleep: 'rest',
  打工: 'work', 工作: 'work', work: 'work',
  打猎: 'hunt', 狩猎: 'hunt', hunt: 'hunt',
  采集: 'forage', forage: 'forage',
  搜索: 'search', 侦察: 'search', search: 'search', scout: 'search',
  探索: 'explore', explore: 'explore',
  打听: 'rumors', 传闻: 'rumors', 消息: 'rumors', rumors: 'rumors', news: 'rumors',
  人物: 'people', people: 'people',
  交谈: 'talk', 问: 'talk', 和: 'talk', talk: 'talk',
  委托: 'jobs', 告示: 'jobs', 任务: 'jobs', jobs: 'jobs',
  接受: 'accept', 接: 'accept', accept: 'accept',
  放弃: 'abandon', abandon: 'abandon',
  交付: 'deliver', 交货: 'deliver', deliver: 'deliver',
  说: 'say', say: 'say', 喊: 'shout', shout: 'shout', 密: 'tell', 私聊: 'tell', tell: 'tell',
  给: 'give', give: 'give',
  交易: 'trade', 出售给: 'trade', 卖给: 'trade', trade: 'trade', 成交: 'deal', 同意: 'deal', deal: 'deal', 拒绝: 'refuse', refuse: 'refuse',
  跟随: 'follow', follow: 'follow', 离队: 'leave', leave: 'leave', 队伍: 'party', party: 'party',
  邀请组队: 'partyInvite', 组队: 'partyInvite', 接受组队: 'partyJoin', 拒绝组队: 'partyDecline',
  解散队伍: 'partyDisband', 会合: 'rally', 队聊: 'partyChat',
  好友: 'friends', 朋友: 'friends', friends: 'friends',
  加好友: 'addFriend', 添加好友: 'addFriend', 好友申请: 'addFriend', addfriend: 'addFriend',
  接受好友: 'acceptFriend', 同意好友: 'acceptFriend', acceptfriend: 'acceptFriend',
  拒绝好友: 'declineFriend', declinefriend: 'declineFriend',
  删好友: 'removeFriend', 删除好友: 'removeFriend', 解除好友: 'removeFriend', removefriend: 'removeFriend',
  传送好友: 'tpFriend', 找好友: 'tpFriend', 去好友身边: 'tpFriend', 传好友: 'tpFriend', tpfriend: 'tpFriend',
  团队委托: 'partyJobs', 接受团队委托: 'partyAccept', 放弃团队委托: 'partyAbandon',
  迎战委托: 'partyFight', 巡查田埂: 'partyInspect', 交付团队委托: 'partyDeliver',
  谁: 'who', 在线: 'who', who: 'who',
  攻击: 'attack', attack: 'attack',
  战斗: 'fight', fight: 'fight', 逃跑: 'flee', flee: 'flee', 交钱: 'pay', pay: 'pay', 谈判: 'negotiate', negotiate: 'negotiate',
  史书: 'chronicle', 编年史: 'chronicle', chronicle: 'chronicle',
  天气: 'weather', weather: 'weather',
  参军: 'enlist', 从军: 'enlist', 入伍: 'enlist', enlist: 'enlist',
  军务: 'service', 军情: 'service', service: 'service',
  退伍: 'discharge', 离营: 'discharge', discharge: 'discharge',
  家谱: 'lineage', 族谱: 'lineage', lineage: 'lineage',
  用药: 'medicine', 治疗: 'medicine', 吃药: 'medicine', 包扎: 'medicine', medicine: 'medicine',
  产业: 'estate', 库房: 'estate', 房产: 'estate', estate: 'estate',
  置业: 'buyEstate', 买房: 'buyEstate',
  存入: 'store', store: 'store', 取出: 'withdraw', withdraw: 'withdraw',
  领取: 'claim', claim: 'claim',
  拜见: 'audience', 觐见: 'audience', audience: 'audience',
  封邑: 'fief', 封地: 'fief', 采邑: 'fief', fief: 'fief',
  留言: 'notes', 木牌: 'notes', notes: 'notes',
  发布: 'postJob', 张贴: 'postJob', post: 'postJob',
  结社: 'guild', 佣兵团: 'guild', 行会: 'guild', guild: 'guild',
  社聊: 'gchat', gchat: 'gchat',
  制作: 'craft', 打造: 'craft', 锻造: 'craft', 炼药: 'craft', craft: 'craft',
  使用: 'use', use: 'use',
  喝酒: 'drink', 饮酒: 'drink', drink: 'drink',
  赌骰: 'gamble', 掷骰: 'gamble', 赌钱: 'gamble', gamble: 'gamble',
  祈祷: 'pray', 祷告: 'pray', pray: 'pray',
  施舍: 'alms', alms: 'alms',
  比武: 'tourney', 参赛: 'tourney', tourney: 'tourney',
  打劫: 'rob', 抢劫: 'rob', rob: 'rob',
  赎罪: 'atonement', atone: 'atonement',
  深入: 'explore', 撤离: 'retreat', 撤退: 'retreat', retreat: 'retreat',
  占卜: 'divine', 骨卜: 'divine', divine: 'divine',
  听曲: 'ballads', 吟游: 'ballads', 歌谣: 'ballads', ballads: 'ballads',
  藏宝图: 'tmap', 宝图: 'tmap', tmap: 'tmap',
  挖宝: 'dig', 挖掘: 'dig', 掘宝: 'dig', dig: 'dig',
  系统: 'system', 契书: 'system', 命运契书: 'system', system: 'system',
  问魂: 'soul', 灵魂: 'soul', 古魂: 'soul', soul: 'soul',
};

// knockout (which can now kill), aging, heirs, military, estates/nobility, guilds, activities and ruin delving live in these mixins.
Object.assign(
  Game.prototype,
  require('./party').party,
  require('./friends').friends,
  require('./military').military,
  require('./lineage').lineage,
  require('./combat').combat,
  require('./society').society,
  require('./guilds').guilds,
  require('./activities').activities,
  require('./delve').delve,
  require('./fortune').fortune,
);

module.exports = { Game, NAME_RE };
