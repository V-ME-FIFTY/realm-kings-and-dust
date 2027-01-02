'use strict';
// Rare adventure fortunes (v2.6): Treasure Maps & digging, Equipable Relics,
// Fate-Scroll "System" trials, and Ancient Soul Possession. Mixed into Game.prototype.
const D = require('./data');
const WG = require('./worldgen');
const { clamp } = require('./sim');

const irand = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
const pick = (a) => a[Math.floor(Math.random() * a.length)];

const SKILL_NAMES = { combat: '武艺', trade: '商贸', speech: '口才', survival: '野外' };
const TMAP_NAMES = ['', '残破羊皮宝图', '古旧铜管宝图', '王室秘传宝图'];
const TIER4_GEAR = Object.keys(D.ITEMS).filter((k) => D.ITEMS[k].tier === 4 && D.ITEMS[k].slot && D.ITEMS[k].slot !== 'relic');
const T23_GEAR = Object.keys(D.ITEMS).filter((k) => (D.ITEMS[k].tier === 2 || D.ITEMS[k].tier === 3) && D.ITEMS[k].slot && D.ITEMS[k].slot !== 'mount' && D.ITEMS[k].slot !== 'relic');
const TMAP_RELICS = ['锈蚀的镀金怀表', '异朝铜质印玺', '琥珀封存的古虫', '嵌玉短剑鞘', '褪色的金丝织锦', '刻满星辰的铜盘', '残缺的玻璃圣杯', '镀金马具扣', '刻纹陶瓮', '断裂的玉石印章', '旧王朝税牌', '镶珠骨匣'];
const DIG_GUARDS = {
  1: [
    { name: '盘踞的野狗群', beast: true, str: 6 },
    { name: '守宝野猪群', beast: true, str: 8 },
    { name: '掘宝流民', beast: false, str: 9 },
  ],
  2: [
    { name: '暗中尾随的盗墓贼', beast: false, str: 10 },
    { name: '护宝山贼头目', beast: false, str: 14 },
    { name: '藏宝地穴巨蛛', beast: true, big: true, poison: 0.3, str: 15 },
  ],
  3: [
    { name: '镇墓古骸', undead: true, str: 15 },
    { name: '守宝亡骑', undead: true, big: true, str: 22 },
    { name: '宝藏焦土巨兽', beast: true, big: true, str: 24 },
  ],
};
const FORTUNE_CD_DAYS = 4;
const SYS_DEADLINE_DAYS = 6;
const SOUL_DURATION_DAYS = 25;

const FORTUNE_RATES = {
  wild_road: 0.0012,
  wild_off: 0.0045,
  search: 0.009,
  hunt: 0.0035,
  forage: 0.0035,
};

const SOULS = {
  swordsaint: {
    key: 'swordsaint', name: '古剑圣·赫尔曼', short: '剑圣残魂',
    persona: '冷峻寡言、惜墨如金的前朝剑师，只重剑理与生死一瞬，看轻虚名和铜臭。',
    bonus: { combat: 2 }, rollBonus: 1, xpSkill: 'combat', xpMul: 2, gift: 'combat',
    desc: '武艺+2 · 战斗掷骰+1 · 武艺经验×2 · 离去时赠武艺+1',
    whispers: ['出剑之前，先看对手的肩，别看他的刃。', '风里有铁锈味……别把后背留给空处。', '你的握柄太紧了，松三分，快三分。'],
  },
  oldking: {
    key: 'oldking', name: '失落先王·奥勒留', short: '先王残魂',
    persona: '威严倦怠的亡国之君，言语间常怀故土兴亡，擅长人心权衡与朝堂修辞。',
    bonus: { speech: 3, trade: 1 }, gift: 'speech',
    desc: '口才+3 · 商贸+1 · 离去时赠口才+1',
    whispers: ['百姓畏威而不怀德，但饿着肚子的百姓谁也不畏。', '说话留半句，叫听话的人自己去补全。', '这片土地换了几代旗帜，泥土倒还是当年那片泥土。'],
  },
  sage: {
    key: 'sage', name: '观星大贤·梅林乌斯', short: '大贤残魂',
    persona: '博学温和、带点古怪幽默的老星象师，热爱古迹、地理与星辰规律。',
    bonus: { survival: 2 }, xpAll: 1.5, dailyReveal: true, gift: 'survival',
    desc: '野外+2 · 全经验×1.5 · 每日点亮一处未知聚落 · 离去时赠野外+1',
    whispers: ['看那云脚发青，明日怕是有变。', '世人只盯着黄金，却看不见脚下石层的年轮。', '迷雾终有散时，多走一步，天下便宽一分。'],
  },
  thief: {
    key: 'thief', name: '夜行盗王·乌鸦杰克', short: '盗王残魂',
    persona: '狡黠机灵、嘴欠爱吐槽的老油条盗魁，精明怕死、最懂跑路和黑市门道。',
    bonus: { trade: 2 }, fleeBonus: 4, sneakMul: 0.5, gift: 'trade',
    desc: '商贸+2 · 逃跑潜行+4 · 遇匪率减半 · 离去时赠商贸+1',
    whispers: ['嘿，那条小路适合溜号，别问我怎么知道的。', '买贵了就是亏，被人看见了更是亏。', '值钱的东西往往藏在没人愿意弯腰的地方。'],
  },
  saint: {
    key: 'saint', name: '苦修圣徒·塞西莉亚', short: '圣徒残魂',
    persona: '悲悯沉静的苦行修女，声音轻如钟余，厌恶亡灵与污秽，愿庇护生者。',
    bonus: { speech: 1 }, regenMul: 2, heresyDelta: -3, undeadBane: 2, gift: 'speech',
    desc: '口才+1 · 恢复×2 · 每日异端-3 · 克亡灵+2 · 离去时赠口才+1',
    whispers: ['伤痛会过去，只要心里的灯没有熄。', '若遇枯骨怨灵，切记莫与它们纠缠过久。', '常行微善，尘埃里也能开出干净的花。'],
  },
};
const SOUL_KEYS = Object.keys(SOULS);

const F = {
  // ------------------------------------------------------------------ rare encounter gate
  rollFortune(p, src) {
    const w = this.w;
    if (!p || p.dead || p.enc || p.delve || p.service || p.escort) return false;
    if ((p.fortuneCd || 0) > w.st.time) return false;
    let rate = FORTUNE_RATES[src] || 0.002;
    if (this.race(p).lucky) rate *= 1.25;
    if (Math.random() >= rate) return false;
    p.fortuneCd = w.st.time + FORTUNE_CD_DAYS * D.MIN_PER_DAY;
    // Weighted tiers: tmap MUST occupy [0, 0.62) first.
    const r = Math.random();
    let kind;
    if (r < 0.62) kind = (p.tmaps || []).length < 3 ? 'tmap' : 'relic';
    else if (r < 0.84) kind = 'relic';
    else if (r < 0.95) kind = !p.sys ? 'sys' : 'relic';
    else kind = !p.soul ? 'soul' : 'relic';

    if (kind === 'tmap') { this.grantTreasureMap(p, 0, '路途偶得'); return 'tmap'; }
    if (kind === 'sys') { this.grantSystem(p); return 'sys'; }
    if (kind === 'soul') { this.grantSoul(p); return 'soul'; }
    this.grantRelic(p);
    return 'relic';
  },

  // ------------------------------------------------------------------ buff diff sync & passive hooks
  applyBuffs(p) {
    if (!p || !p.skills) return;
    if (!p.buffApplied || typeof p.buffApplied !== 'object') {
      p.buffApplied = { combat: 0, trade: 0, speech: 0, survival: 0 };
    }
    const want = { combat: 0, trade: 0, speech: 0, survival: 0 };
    const relicKey = p.equip && p.equip.relic;
    const relicIt = relicKey ? D.ITEMS[relicKey] : null;
    if (relicIt && relicIt.bonus) {
      for (const [k, v] of Object.entries(relicIt.bonus)) if (want[k] !== undefined) want[k] += v;
    }
    const soulDef = p.soul && SOULS[p.soul.key];
    if (soulDef && soulDef.bonus) {
      for (const [k, v] of Object.entries(soulDef.bonus)) if (want[k] !== undefined) want[k] += v;
    }
    for (const k of ['combat', 'trade', 'speech', 'survival']) {
      const base = Math.max(0, (p.skills[k] || 0) - (p.buffApplied[k] || 0));
      p.skills[k] = base + want[k];
      p.buffApplied[k] = want[k];
    }
  },

  clearBuffs(p) {
    if (!p || !p.skills || !p.buffApplied) return;
    for (const k of ['combat', 'trade', 'speech', 'survival']) {
      p.skills[k] = Math.max(0, (p.skills[k] || 0) - (p.buffApplied[k] || 0));
      p.buffApplied[k] = 0;
    }
  },

  fortuneTags(p, M, tags) {
    let b = 0;
    const r = p.equip && p.equip.relic ? D.ITEMS[p.equip.relic] : null;
    if (r && r.rollBonus) { b += r.rollBonus; tags.push(`${r.name}+${r.rollBonus}`); }
    if (r && r.undeadBane && M && M.undead) { b += r.undeadBane; tags.push(`${r.name}克亡灵+${r.undeadBane}`); }
    if (r && r.beastBane && M && M.beast) { b += r.beastBane; tags.push(`${r.name}克野兽+${r.beastBane}`); }
    if (r && r.bigBane && M && M.big) { b += r.bigBane; tags.push(`${r.name}克巨怪+${r.bigBane}`); }
    const s = p.soul && SOULS[p.soul.key];
    if (s && s.rollBonus) { b += s.rollBonus; tags.push(`${s.short}+${s.rollBonus}`); }
    if (s && s.undeadBane && M && M.undead) { b += s.undeadBane; tags.push(`${s.short}克亡灵+${s.undeadBane}`); }
    return b;
  },

  fortuneFlee(p) {
    const r = p.equip && p.equip.relic ? D.ITEMS[p.equip.relic] : null;
    const s = p.soul && SOULS[p.soul.key];
    return ((r && r.fleeBonus) || 0) + ((s && s.fleeBonus) || 0);
  },

  fortuneSneak(p) {
    const c = p.equip && p.equip.cloak ? D.ITEMS[p.equip.cloak] : null;
    const r = p.equip && p.equip.relic ? D.ITEMS[p.equip.relic] : null;
    const s = p.soul && SOULS[p.soul.key];
    return ((c && c.sneakMul) || 1) * ((r && r.sneakMul) || 1) * ((s && s.sneakMul) || 1);
  },

  fortuneRegen(p) {
    const r = p.equip && p.equip.relic ? D.ITEMS[p.equip.relic] : null;
    const s = p.soul && SOULS[p.soul.key];
    return ((r && r.regenMul) || 1) * ((s && s.regenMul) || 1);
  },

  fortuneXpMul(p, skill) {
    const s = p.soul && SOULS[p.soul.key];
    if (!s) return 1;
    let m = s.xpAll || 1;
    if (s.xpSkill === skill && s.xpMul) m *= s.xpMul;
    return m;
  },

  // ------------------------------------------------------------------ 1. Treasure Maps
  grantTreasureMap(p, tier = 0, sourceText = '') {
    const w = this.w;
    if (!Array.isArray(p.tmaps)) p.tmaps = [];
    if (p.tmaps.length >= 3) return null;
    if (!tier) {
      const r = Math.random();
      tier = r < 0.55 ? 1 : r < 0.88 ? 2 : 3;
    }
    // Deterministic candidate enumeration (no rejection-sampling while loops)
    const nearCands = [];
    const allCands = [];
    for (let y = 0; y < WG.H; y++) for (let x = 0; x < WG.W; x++) {
      const i = y * WG.W + x;
      if (w.geo.comp[i] !== w.geo.mainComp) continue;
      if (!w.passable(x, y) || w.sAt(x, y) != null) continue;
      allCands.push({ x, y, i });
      const cd = Math.max(Math.abs(x - p.x), Math.abs(y - p.y));
      if (cd >= 5 && cd <= 16) nearCands.push({ x, y, i });
    }
    const pool = nearCands.length ? nearCands : allCands;
    if (!pool.length) return null;
    const tgt = pick(pool);
    const cx = clamp(tgt.x + irand(-1, 1), 0, WG.W - 1);
    const cy = clamp(tgt.y + irand(-1, 1), 0, WG.H - 1);
    const ns = w.nearestSettlement(tgt.x, tgt.y, (s) => s.type !== 'ruin');
    const near = ns ? ns.s.name : '荒野';
    const dir = ns ? w.dirName(ns.s.x, ns.s.y, tgt.x, tgt.y) : '深处';
    const dist = ns ? Math.max(1, Math.round(ns.d)) : 3;
    const bio = D.BIOMES[w.biomeAt(tgt.x, tgt.y)]?.name || '荒野';
    const marks = [];
    if (w.geo.river[tgt.i]) marks.push('临河');
    if (w.geo.road[tgt.i]) marks.push('近道');
    if (w.geo.coastal[tgt.i]) marks.push('沿海');
    const mark = marks.length ? marks.join('·') : '人迹罕至';
    const baseHint = `${near}${dir}方约${dist}里格的${bio}（${mark}）`;
    const tm = {
      id: w.id('tm'),
      tier,
      name: TMAP_NAMES[tier] || TMAP_NAMES[1],
      x: tgt.x, y: tgt.y,
      cx, cy,
      clue: `图上墨迹指向${baseHint}。`,
      baseHint,
    };
    p.tmaps.push(tm);
    this.reveal(p, cx, cy, 2);
    this.sendFog(p);
    const wx = w.weatherAt(p.x, p.y);
    const place = this.place(p);
    const intro = sourceText
      ? `你在${sourceText}意外翻出一卷封着旧蜡的【${tm.name}】！`
      : `风吹开了脚边的泥土与枯叶，露出半截泛黄的羊皮筒——竟然是一张【${tm.name}】！`;
    this.msg(p.uid, 'event', `【奇遇·少见】${intro}\n线索：${tm.clue}\n（地图上已标出金色虚线搜寻圈，抵达圈内输入“挖宝”寻宝；输入“藏宝图”随时查看）`);
    if (this.nar && this.nar.enabled) {
      const uid = p.uid;
      this.nar.riddleLLM({ near, dir, dist, bio, mark, tier }).then((riddle) => {
        if (riddle && p.tmaps && p.tmaps.includes(tm)) {
          tm.clue = `${riddle}（${baseHint}）`;
          this.msg(uid, 'narr', `【宝图谜语】${tm.clue}`);
          this.sendState(p);
        }
      }).catch(() => {});
      this.nar.fortuneLLM('tmap', { place, weather: wx.kind, item: tm.name, hint: baseHint }).then((txt) => {
        if (txt) this.msg(uid, 'narr', txt);
      }).catch(() => {});
    }
    this.sendState(p);
    return tm;
  },

  maybeDropMap(p, chance, fromWhere) {
    if (!p || p.dead || (p.tmaps || []).length >= 3) return null;
    if (Math.random() >= chance) return null;
    return this.grantTreasureMap(p, 0, fromWhere);
  },

  tmapsSummary(p) {
    return (p.tmaps || []).map((tm) => ({
      id: tm.id,
      tier: tm.tier,
      name: tm.name,
      cx: tm.cx,
      cy: tm.cy,
      clue: tm.clue,
      nearHere: p.sid == null && Math.max(Math.abs(p.x - tm.cx), Math.abs(p.y - tm.cy)) <= 2,
    }));
  },

  cmdTmap(p) {
    const list = p.tmaps || [];
    if (!list.length) return this.msg(p.uid, 'sys', '你身上没有藏宝图。（荒野行旅、搜索、击败盗匪首领或古墓墓主皆有微薄机缘得获）');
    const lines = [`【随身藏宝图（${list.length}/3）】`];
    for (let i = 0; i < list.length; i++) {
      const tm = list[i];
      const d = Math.max(Math.abs(tm.x - p.x), Math.abs(tm.y - p.y));
      const hint = d <= 1 ? '★ 宝气就在脚下四周！立刻输入“挖宝”' : d === 2 ? '✦ 已经很近了！朝' + this.w.dirName(p.x, p.y, tm.x, tm.y) + '再走一步' : `距此约${d}里格，在${this.w.dirName(p.x, p.y, tm.cx, tm.cy)}方`;
      lines.push(`${i + 1}. 【${tm.name}】（${tm.tier}阶）· ${hint}\n　 线索：${tm.clue}`);
    }
    this.msg(p.uid, 'sys', lines.join('\n'));
  },

  cmdDig(p) {
    const list = p.tmaps || [];
    if (!list.length) return this.msg(p.uid, 'err', '你身上没有藏宝图，不知道该往哪儿挖。');
    const sorted = [...list].sort((a, b) => Math.max(Math.abs(a.x - p.x), Math.abs(a.y - p.y)) - Math.max(Math.abs(b.x - p.x), Math.abs(b.y - p.y)));
    const tm = sorted[0];
    const d = Math.max(Math.abs(tm.x - p.x), Math.abs(tm.y - p.y));
    if (d > 2) {
      p.fatigue = Math.min(100, p.fatigue + 3);
      return this.msg(p.uid, 'sys', `你对着【${tm.name}】四下掘了几锹，只挖出泥巴和碎石——离藏宝点还远呢。（${this.w.dirName(p.x, p.y, tm.cx, tm.cy)}方约${d}里格；疲劳+3）`);
    }
    if (d === 2) {
      return this.msg(p.uid, 'event', `你发现了前人刻在树根上的暗记！宝藏已经近在咫尺——再往${this.w.dirName(p.x, p.y, tm.x, tm.y)}走一两步再动手吧。`);
    }
    this.startBusy(p, 'dig', '挖掘宝藏', 1.5, { mapId: tm.id, exact: d === 0 });
    this.msg(p.uid, 'sys', `你对照【${tm.name}】的标记，挽起袖子开始挖掘……（约需 1.5 个时辰）`);
  },

  finishDig(p, b) {
    const list = p.tmaps || [];
    const idx = list.findIndex((t) => t.id === b.mapId);
    if (idx < 0) return this.msg(p.uid, 'sys', '那张藏宝图已经不在你手上了。');
    const tm = list[idx];
    const dc = 8 + tm.tier * 2;
    const bonus = p.skills.survival + (b.exact ? 3 : 0);
    const c = this.check(p, bonus, dc, '寻宝勘挖');
    this.msg(p.uid, 'dice', c.line);
    this.gainXp(p, 'survival', 5);
    p.fatigue = Math.min(100, p.fatigue + 10);
    if (!c.ok) {
      // Lock the exact spot so the player isn't punished unfairly and can retry later
      tm.cx = tm.x; tm.cy = tm.y;
      let extra = '';
      if (c.nat === 1) { p.hp = Math.max(1, p.hp - 6); extra = '泥坑塌方，砸伤了你的胳膊！（生命-6）'; }
      this.msg(p.uid, 'bad', `你挖得满身是泥，却只碰到了松动的空土坑。好在你在图上校正了精确方位（${tm.x},${tm.y}），整顿后再来“挖宝”吧。${extra}`);
      this.sendState(p);
      return;
    }
    // Remove map before possible guard fight to prevent double-claiming
    list.splice(idx, 1);
    const guardChance = 0.22 + tm.tier * 0.08;
    if (Math.random() < guardChance) {
      const def = pick(DIG_GUARDS[tm.tier] || DIG_GUARDS[1]);
      const foe = { id: 'tmp', kind: 'dig', name: def.name, beast: !!def.beast, big: !!def.big, undead: !!def.undead, poison: def.poison || 0, str: def.str, hp: def.str, tmp: true, x: p.x, y: p.y };
      this.msg(p.uid, 'danger', `铁锹刚撬开腐木箱盖，阴影里便扑出了${def.name}！`);
      const res = this.fight(p, 'monster', foe, 1);
      setTimeout(() => {
        if (p.dead) return;
        if (res.win) {
          this.awardTreasure(p, tm, c.nat === 20);
        } else {
          tm.cx = tm.x; tm.cy = tm.y;
          p.tmaps = p.tmaps || [];
          p.tmaps.push(tm);
          this.msg(p.uid, 'bad', '你没能守住刚挖开的宝坑，狼狈退走。藏宝图上的位置已标实，伤好再来夺宝吧！');
        }
        this.sendState(p);
      }, res.delay + 150);
      return;
    }
    this.awardTreasure(p, tm, c.nat === 20);
  },

  awardTreasure(p, tm, crit = false) {
    const w = this.w;
    const parts = [];
    const mult = crit ? 1.35 : 1;
    if (tm.tier === 1) {
      const gold = Math.round(irand(50, 120) * mult);
      p.gold = D.r2(p.gold + gold); parts.push(D.money(gold));
      if (Math.random() < 0.35) {
        const k = pick(['bandage', 'salve', 'antidote', 'whetstone', 'nighteye']);
        p.items.push(k); parts.push(D.ITEMS[k].name);
      }
    } else if (tm.tier === 2) {
      const gold = Math.round(irand(140, 300) * mult);
      p.gold = D.r2(p.gold + gold); parts.push(D.money(gold));
      const rel = { name: pick(TMAP_RELICS), value: irand(60, 140) };
      p.relics.push(rel); parts.push(rel.name);
      if (Math.random() < 0.45) {
        const k = pick([...T23_GEAR, 'ironblood', 'runestone']);
        p.items.push(k); parts.push(D.ITEMS[k].name);
      }
    } else {
      const gold = Math.round(irand(320, 680) * mult);
      p.gold = D.r2(p.gold + gold); parts.push(D.money(gold));
      if (Math.random() < 0.5) {
        const rk = this.pickRelicKey(p);
        this.addItem(p, rk, true);
        if (p.equip.relic === rk) this.applyBuffs(p);
        parts.push(`奇遇遗物【${D.ITEMS[rk].name}】`);
      } else {
        const tk = pick(TIER4_GEAR);
        p.items.push(tk);
        parts.push(`四阶珍品【${D.ITEMS[tk].name}】`);
      }
      const ns = w.nearestSettlement(p.x, p.y, (s) => w.st.settlements[s.id]);
      const where = ns ? `${ns.s.name}外` : '荒野';
      w.chronicle(`${p.name}依照秘传宝图在${where}掘出了前朝重宝！`, 3);
      if (ns) w.rumor(`听说${p.name}凭着一张老宝图在${where}挖出了成箱金银与古物！`, ns.s.id, 3, { tag: 'treasure' });
    }
    this.msg(p.uid, 'good', `⚒ 你撬开深埋泥下的朽木箱盖——里面赫然藏着：${parts.join('、')}！`);
    this.sendState(p);
  },

  // ------------------------------------------------------------------ 2. Equipable Fortune Relics
  pickRelicKey(p) {
    const owned = new Set([...(p.items || []), p.equip?.relic].filter(Boolean));
    const unowned = D.RELIC_KEYS.filter((k) => !owned.has(k));
    return pick(unowned.length ? unowned : D.RELIC_KEYS);
  },

  grantRelic(p, forcedKey) {
    const w = this.w;
    const k = forcedKey && D.ITEMS[forcedKey] ? forcedKey : this.pickRelicKey(p);
    const it = D.ITEMS[k];
    const auto = !p.equip.relic;
    if (auto) { p.equip.relic = k; this.applyBuffs(p); }
    else p.items.push(k);
    const place = this.place(p);
    const wx = w.weatherAt(p.x, p.y);
    this.msg(p.uid, 'event', `【奇遇·稀有】你在乱石与枯根之间摸到了一件异物——【${it.name}】（${this.itemDesc(it)}）！${auto ? '它仿佛与你宿命相契，已自动佩戴于“遗物”槽。' : '已收入行囊（输入“装备 ' + it.name + '”佩戴）。'}`);
    if (this.nar && this.nar.enabled) {
      const uid = p.uid;
      this.nar.fortuneLLM('relic', { place, weather: wx.kind, item: it.name, effect: it.relicDesc }).then((txt) => {
        if (txt) this.msg(uid, 'narr', txt);
      }).catch(() => {});
    }
    this.sendState(p);
    return k;
  },

  // ------------------------------------------------------------------ 3. Fate-Scroll "System" (命运契书)
  grantSystem(p) {
    if (p.sys) return null;
    p.sys = { done: 0, goal: 5, fails: 0, task: null, lastType: null };
    const place = this.place(p);
    this.msg(p.uid, 'event', `【奇遇·稀有】你在路旁枯井边拾起一卷没有署名的泛黄兽皮卷——指尖刚触到封蜡，它竟化作一行行暗红古字烙入眼帘：《命运契书》！\n完成五桩试炼可获遗物重赏；若屡次逾期，契书将降下反噬并离去。（输入“系统”查看进度，“系统 放弃”强行解约）`);
    this.assignSysTask(p);
    if (this.nar && this.nar.enabled) {
      const uid = p.uid;
      this.nar.fortuneLLM('sys', { place, item: '命运契书', firstTask: p.sys.task?.text || '' }).then((txt) => {
        if (txt) this.msg(uid, 'narr', txt);
      }).catch(() => {});
    }
    this.sendState(p);
    return p.sys;
  },

  assignSysTask(p, forcedType) {
    const w = this.w;
    if (!p.sys) return null;
    const pool = ['slay', 'gang', 'visit', 'trade', 'delve', 'contract'].filter((t) => t !== p.sys.lastType);
    const type = forcedType || pick(pool);
    const until = w.st.time + SYS_DEADLINE_DAYS * D.MIN_PER_DAY;
    let task;
    switch (type) {
      case 'slay':
        task = { type: 'slay', need: 2, n: 0, sid: null, reward: 75, skill: 'combat', xp: 14, until, text: '猎杀 2 头荒野凶兽' };
        break;
      case 'gang': {
        const need = irand(4, 7);
        task = { type: 'gang', need, n: 0, sid: null, reward: 80, skill: 'combat', xp: 14, until, text: `在战斗中击杀 ${need} 名强盗` };
        break;
      }
      case 'visit': {
        const far = w.geo.settlements.filter((s) => w.st.settlements[s.id] && s.id !== p.sid && Math.hypot(s.x - p.x, s.y - p.y) >= 8);
        const any = w.geo.settlements.filter((s) => w.st.settlements[s.id] && s.id !== p.sid);
        const tgt = pick(far.length ? far : any);
        if (tgt) {
          task = { type: 'visit', need: 1, n: 0, sid: tgt.id, reward: 65, skill: 'survival', xp: 12, until, text: `亲身踏足「${tgt.name}」` };
          break;
        }
        task = { type: 'delve', need: 3, n: 0, sid: null, reward: 85, skill: 'survival', xp: 14, until, text: '深入古遗迹闯过 3 层' };
        break;
      }
      case 'trade': {
        const need = irand(120, 220);
        task = { type: 'trade', need, n: 0, sid: null, reward: 75, skill: 'trade', xp: 14, until, text: `行商售货进账满 ${D.money(need)}` };
        break;
      }
      case 'delve':
        task = { type: 'delve', need: 3, n: 0, sid: null, reward: 85, skill: 'survival', xp: 14, until, text: '深入古遗迹闯过 3 层' };
        break;
      default:
        task = { type: 'contract', need: 1, n: 0, sid: null, reward: 80, skill: 'speech', xp: 14, until, text: '完成 1 桩城镇委托或护送' };
        break;
    }
    p.sys.lastType = task.type;
    p.sys.task = task;
    this.msg(p.uid, 'event', `【契书试炼 ${p.sys.done + 1}/${p.sys.goal}】${task.text}（限期 ${SYS_DEADLINE_DAYS} 日，赏 ${D.money(task.reward)} 与技艺经验）`);
    if (this.nar && this.nar.enabled) {
      const uid = p.uid;
      this.nar.sysLLM('assign', { task: task.text, step: p.sys.done + 1 }).then((line) => {
        if (line) this.msg(uid, 'narr', `【契书】${line}`);
      }).catch(() => {});
    }
    return task;
  },

  sysHook(p, type, amt = 1, extra = null) {
    if (!p || !p.sys || !p.sys.task || p.dead) return;
    const t = p.sys.task;
    if (t.type !== type) return;
    if (type === 'visit' && extra !== t.sid) return;
    t.n = Math.min(t.need, (t.n || 0) + amt);
    if (t.n < t.need) return;

    // Task completed!
    p.sys.done++;
    p.gold = D.r2(p.gold + t.reward);
    this.gainXp(p, t.skill || 'survival', t.xp || 12);
    p.hp = Math.min(this.maxHp(p), p.hp + 15);
    this.msg(p.uid, 'good', `【契书达成 ${p.sys.done}/${p.sys.goal}】试炼「${t.text}」完成！契书微光一闪：赏 ${D.money(t.reward)}、生命+15。`);
    if (p.sys.done >= p.sys.goal) {
      const rk = this.pickRelicKey(p);
      this.addItem(p, rk, true);
      if (p.equip.relic === rk) this.applyBuffs(p);
      p.gold = D.r2(p.gold + 300);
      const giftSkill = t.skill || 'survival';
      const base = Math.max(0, (p.skills[giftSkill] || 0) - (p.buffApplied?.[giftSkill] || 0));
      if (base < 10) p.skills[giftSkill] = (p.skills[giftSkill] || 0) + 1;
      p.sys = null;
      this.w.chronicle(`${p.name}履践了神秘《命运契书》的五桩试炼，契书化金光散去。`, 3);
      this.msg(p.uid, 'event', `【命运契书·圆满】五桩试炼尽数履践！契书燃作金灰消散，留给你 3金、奇遇遗物【${D.ITEMS[rk].name}】，且${SKILL_NAMES[giftSkill]}永久+1！`);
      if (this.nar && this.nar.enabled) {
        const uid = p.uid;
        this.nar.sysLLM('complete', { relic: D.ITEMS[rk].name, skill: SKILL_NAMES[giftSkill] }).then((line) => {
          if (line) this.msg(uid, 'narr', `【契书】${line}`);
        }).catch(() => {});
      }
      this.sendState(p);
      return;
    }
    this.assignSysTask(p);
    this.sendState(p);
  },

  sysSummary(p) {
    if (!p.sys || !p.sys.task) return null;
    const t = p.sys.task;
    return {
      done: p.sys.done,
      goal: p.sys.goal,
      fails: p.sys.fails,
      text: t.text,
      n: Math.round((t.n || 0) * 10) / 10,
      need: t.need,
      daysLeft: Math.max(0, Math.ceil((t.until - this.w.st.time) / D.MIN_PER_DAY * 10) / 10),
      reward: D.money(t.reward),
    };
  },

  cmdSystem(p, arg) {
    const q = (arg || '').trim();
    if (!p.sys) return this.msg(p.uid, 'sys', '你身上没有契约之书。（《命运契书》是极罕见的奇遇之物，机缘到了方会认主）');
    if (q === '放弃' || q === '解约') {
      p.sys = null;
      p.hp = Math.max(10, p.hp - 10);
      return this.msg(p.uid, 'bad', '你狠心将《命运契书》投入火中，契书化作灰烬，一股寒意刺过心口。（生命-10，契书已解除）');
    }
    const s = this.sysSummary(p);
    this.msg(p.uid, 'sys', `【命运契书】已完成 ${s.done}/${s.goal} 桩 · 逾期 ${s.fails}/3 次\n当前试炼：${s.text}（进度 ${s.n}/${s.need}，剩余 ${s.daysLeft} 天，赏 ${s.reward}）\n（输入“系统 放弃”可承受反噬强行解约）`);
  },

  // ------------------------------------------------------------------ 4. Ancient Soul Possession (大能灵魂附体)
  grantSoul(p, forcedKey) {
    if (p.soul) return null;
    const w = this.w;
    const key = forcedKey && SOULS[forcedKey] ? forcedKey : pick(SOUL_KEYS);
    const S = SOULS[key];
    p.soul = {
      key,
      until: w.st.time + SOUL_DURATION_DAYS * D.MIN_PER_DAY,
      nextWhisper: w.st.time + irand(5, 8) * 60,
    };
    this.applyBuffs(p);
    this.msg(p.uid, 'event', `【奇遇·传说】一道冰冷而古老的残魂陡然涌入你的识海——「${S.name}」苏醒附体！\n加持：${S.desc}（寄宿约 ${SOUL_DURATION_DAYS} 个游戏日，输入“问魂 <话>”可与其交谈）`);
    if (this.nar && this.nar.enabled) {
      const uid = p.uid;
      this.nar.soulLLM(S, 'awaken', { player: p.name, place: this.place(p), weather: w.weatherAt(p.x, p.y).kind }).then((line) => {
        if (line) this.msg(uid, 'narr', `『${S.name}』：${line}`);
      }).catch(() => {});
    }
    this.sendState(p);
    return p.soul;
  },

  soulSummary(p) {
    if (!p.soul || !SOULS[p.soul.key]) return null;
    const S = SOULS[p.soul.key];
    return {
      key: S.key,
      name: S.name,
      short: S.short,
      desc: S.desc,
      daysLeft: Math.max(0, Math.ceil((p.soul.until - this.w.st.time) / D.MIN_PER_DAY * 10) / 10),
    };
  },

  fortuneStep(p) {
    const w = this.w;
    if (!p || p.dead) return;
    // Check Fate-Scroll task timeout
    if (p.sys && p.sys.task && w.st.time >= p.sys.task.until) {
      p.sys.fails = (p.sys.fails || 0) + 1;
      p.hp = Math.max(10, p.hp - 15);
      p.fatigue = Math.min(100, p.fatigue + 20);
      const failedText = p.sys.task.text;
      if (p.sys.fails >= 3) {
        p.sys = null;
        this.msg(p.uid, 'bad', `【契书反噬】试炼「${failedText}」逾期！三度失约，《命运契书》化作黑灰散去。（生命-15，疲劳+20）`);
      } else {
        this.msg(p.uid, 'bad', `【契书反噬】试炼「${failedText}」逾期！（逾期 ${p.sys.fails}/3，生命-15，疲劳+20）`);
        this.assignSysTask(p);
      }
      this.sendState(p);
    }
    // Check Ancient Soul expiry & whispers
    if (p.soul && SOULS[p.soul.key]) {
      const S = SOULS[p.soul.key];
      if (w.st.time >= p.soul.until) {
        const g = S.gift || 'combat';
        const base = Math.max(0, (p.skills[g] || 0) - (p.buffApplied?.[g] || 0));
        const gifted = base < 10;
        p.soul = null;
        this.applyBuffs(p);
        if (gifted) p.skills[g] = (p.skills[g] || 0) + 1;
        this.msg(p.uid, 'event', `『${S.name}』的残魂在识海中逐渐淡去……临别之际，一道感悟汇入你的记忆（${gifted ? SKILL_NAMES[g] + '永久+1' : '技艺已臻化境'}）。`);
        if (this.nar && this.nar.enabled) {
          const uid = p.uid;
          this.nar.soulLLM(S, 'depart', { player: p.name, gift: SKILL_NAMES[g] }).then((line) => {
            if (line) this.msg(uid, 'narr', `『${S.name}』：${line}`);
          }).catch(() => {});
        }
        this.sendState(p);
      } else if (w.st.time >= (p.soul.nextWhisper || 0)) {
        p.soul.nextWhisper = w.st.time + irand(6, 10) * 60;
        const ctx = `${this.place(p)}，${w.partOfDay()}，生命${Math.round(p.hp)}/${this.maxHp(p)}`;
        if (this.nar && this.nar.enabled) {
          const uid = p.uid;
          this.nar.soulLLM(S, 'whisper', { situation: ctx, delve: !!p.delve }).then((line) => {
            this.msg(uid, 'narr', `『${S.name}』低语：${line || pick(S.whispers)}`);
          }).catch(() => this.msg(uid, 'narr', `『${S.name}』低语：${pick(S.whispers)}`));
        } else {
          this.msg(p.uid, 'narr', `『${S.name}』低语：${pick(S.whispers)}`);
        }
      }
    }
  },

  fortuneDay(p) {
    if (!p || p.dead || !p.soul || !SOULS[p.soul.key]) return;
    const S = SOULS[p.soul.key];
    if (S.heresyDelta < 0) {
      if (p.heresy > 0) p.heresy = Math.max(0, p.heresy + S.heresyDelta);
    } else if (this.addHeresy) {
      this.addHeresy(p, 1);
    }
    if (S.dailyReveal) {
      const unk = this.w.geo.settlements.filter((s) => !this.knows(p, s.x, s.y));
      if (unk.length) {
        const tgt = pick(unk);
        this.reveal(p, tgt.x, tgt.y, 1);
        this.sendFog(p);
        this.msg(p.uid, 'sys', `『${S.name}』以星象指点了一处旧日地标——地图上显现了「${tgt.name}」。`);
      }
    }
  },

  async cmdSoul(p, arg) {
    if (!p.soul || !SOULS[p.soul.key]) return this.msg(p.uid, 'sys', '你识海中清净无物，没有古魂寄宿。（大能灵魂附体是万中无一的传说奇遇）');
    const S = SOULS[p.soul.key];
    const q = (arg || '').trim();
    const s = this.soulSummary(p);
    if (!q) {
      return this.msg(p.uid, 'sys', `【古魂寄宿】${S.name}（剩余约 ${s.daysLeft} 天）\n加持：${S.desc}\n性情：${S.persona}\n（输入“问魂 <你想说的话>”与之交谈）`);
    }
    const now = Date.now();
    if (p._soulAskAt && now - p._soulAskAt < 15000) return this.msg(p.uid, 'err', '识海还在回荡余音，稍后再问吧。');
    p._soulAskAt = now;
    let reply = null;
    if (this.nar && this.nar.enabled) {
      this.send(p.uid, { t: 'typing', who: S.name });
      reply = await Promise.race([
        this.nar.soulLLM(S, 'reply', { player: p.name, place: this.place(p), said: q.slice(0, 180), hp: Math.round(p.hp) }),
        new Promise((r) => setTimeout(() => r(null), 7000)),
      ]);
    }
    if (!reply) {
      if (/你是谁|名字|来历/.test(q)) reply = `吾乃${S.name}。${S.persona}`;
      else if (/路|怎么|打|战斗|危险/.test(q)) reply = pick(S.whispers);
      else reply = `“${q.slice(0, 16)}……”${pick(S.whispers)}`;
    }
    this.msg(p.uid, 'narr', `『${S.name}』：${reply}`);
  },
};

module.exports = { fortune: F, SOULS, DIG_GUARDS, TIER4_GEAR, T23_GEAR };
