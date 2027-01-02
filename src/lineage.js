'use strict';
// Life and lineage: aging, sickness, permanent death, estate and heirs. Mixed into Game.prototype.
const D = require('./data');
const { clamp } = require('./sim');

const rand = (a, b) => a + Math.random() * (b - a);
const irand = (a, b) => Math.floor(rand(a, b + 1));
const pick = (a) => a[Math.floor(Math.random() * a.length)];

const DEATH_P = { gang: 0.04, monster: 0.08, hunger: 0.08, accident: 0.04, battle: 0.12, siege: 0.1, plague: 0.16, poison: 0.08, captured: 0.04, combat: 0.06 };
const CAUSE_TEXT = { gang: '死于强盗刀下', monster: '葬身兽口', hunger: '饿死在路边', accident: '死于意外', battle: '战死沙场', siege: '死于守城之战', plague: '死于瘟疫', poison: '死于蛛毒', captured: '死于敌军之手', old: '寿终正寝', combat: '死于搏斗' };
const PROTECT_DAYS = 30;
const HEIR_PROTECT_DAYS = 7;
const SKILL_NAME = { combat: '武艺', trade: '商贸', speech: '口才', survival: '野外' };
const LEGACY_INFO = {
  noble: { name: '勋贵门楣', desc: '先祖曾受封爵位，拜见与参军声望起步更高' },
  martial: { name: '将门家风', desc: '先祖百战成名，组队作战自带+1战技协同' },
  merchant: { name: '商贾世家', desc: '先祖广通有无，继承遗产折算率提升' },
};

const L = {
  yearMin() { return D.MIN_PER_DAY * D.DAYS_PER_YEAR; },
  age(p) { return (p.age0 || 20) + (this.w.st.time - (p.bornT ?? this.w.st.time)) / this.yearMin(); },
  ageInt(p) { return Math.floor(this.age(p)); },
  ensureLife(p) {
    const t = this.w.st.time;
    if (p.age0 == null) p.age0 = 20;
    if (p.bornT == null || p.bornT > t) p.bornT = t;
    if (!p.gen) p.gen = 1;
    if (!Array.isArray(p.lineage)) p.lineage = [];
    if (!p.meritBy) p.meritBy = {};
    if (!p.banned) p.banned = {};
    if (!p.partyPaid) p.partyPaid = {};
    for (const k of ['title', 'knightOf', 'service', 'sick', 'dead', 'feud']) if (p[k] === undefined) p[k] = null;
    // characters created before races/helmets/cloaks/estates existed
    if (!D.RACES[p.race]) p.race = 'human';
    if (p.equip && p.equip.helmet === undefined) p.equip.helmet = null;
    if (p.equip && p.equip.cloak === undefined) p.equip.cloak = null;
    if (p.equip && p.equip.relic === undefined) p.equip.relic = null;
    if (this.ensureSociety) this.ensureSociety(p);
    if (typeof p.heresy !== 'number') p.heresy = 0;
    if (!p.delveCd || typeof p.delveCd !== 'object') p.delveCd = {};
    if (p.delve === undefined) p.delve = null;
    if (p.delve) p.delve.lock = false;
    if (!Array.isArray(p.tmaps)) p.tmaps = [];
    if (p.sys === undefined) p.sys = null;
    if (p.soul === undefined) p.soul = null;
    if (typeof p.fortuneCd !== 'number') p.fortuneCd = 0;
    for (const k of ['smoke', 'silverOilUntil', 'poisonOilUntil', 'holyUntil']) if (typeof p[k] !== 'number') p[k] = 0;
    if (!p.buffApplied || typeof p.buffApplied !== 'object') p.buffApplied = { combat: 0, trade: 0, speech: 0, survival: 0 };
    if (this.applyBuffs) this.applyBuffs(p);
    for (const k of Object.keys(p.skills || {})) if (p.skills[k] < 0) p.skills[k] = 0;
    p._lastAge = this.ageInt(p);
  },
  ageFactor(p) {
    const a = this.age(p); const R = this.race(p);
    if (a < R.age[0] + 1) return 0.9;
    if (a > R.old) return Math.max(0.5, 1 - (a - R.old) / R.span * 0.6);
    return 1;
  },

  // Replaces the old knockout: may kill the character outright.
  knockout(p, text, gang, cause = 'combat', killer) {
    const w = this.w; if (p.dead) return;
    let chance = DEATH_P[cause] ?? 0.06;
    if (w.st.time - (p.bornT || 0) < ((p.gen || 1) === 1 ? PROTECT_DAYS : HEIR_PROTECT_DAYS) * D.MIN_PER_DAY) chance = 0;
    if (this.playersAt(p.x, p.y, p.uid).length) chance *= 0.5;
    if (cause === 'hunger' && p.sid != null) chance *= 0.4; // townsfolk sometimes take pity
    if (this.age(p) > this.race(p).old + 5) chance *= 1.3;
    if (p.delve && this.delveDrop) this.delveDrop(p);
    if (p.ward && chance > 0) { chance = 0; p.ward = 0; this.msg(p.uid, 'event', '胸前的古符护石“咔”地碎成了粉末——它替你挡下了死神的镰刀。'); }
    if (Math.random() < chance) return this.die(p, cause, text, killer || (gang && gang.name));
    const lost = Math.floor(p.gold * rand(0.5, 1)); p.gold -= lost;
    for (const g of Object.keys(p.goods)) p.goods[g] = Math.floor(p.goods[g] / 2);
    if (gang && w.st.gangs[gang.id]) w.st.gangs[gang.id].loot += lost;
    p.hp = Math.max(25, Math.round(this.maxHp(p) * 0.3)); p.travel = null; p.enc = null; p.stats.deaths++;
    if (cause === 'hunger') { p.hunger = 45; text = text.replace(/[。！]$/, '') + '。路过的农妇往你嘴里灌了几口稀粥'; }
    else if (p.hunger > 80) p.hunger = 80;
    p.busy = { kind: 'ko', label: '昏迷', until: w.st.time + 3 * 60 };
    this.msg(p.uid, 'danger', `${text}……`);
    if (chance > 0 && Math.random() < 0.5) this.msg(p.uid, 'sys', '（你离鬼门关只差一步。下次未必这么走运。）');
  },

  die(p, cause, text, killer) {
    const w = this.w; if (p.dead) return;
    const age = this.ageInt(p); const place = this.place(p);
    const maxMerit = Math.max(0, ...Object.values(p.meritBy || {}));
    const wealth = Math.floor(p.gold);
    const rec = {
      gen: p.gen || 1, name: p.name, race: this.race(p).name, bg: D.BACKGROUNDS[p.bg]?.name || '', title: p.title || null, age,
      bornYear: w.year - age, diedYear: w.year, died: w.dateStr(), cause: CAUSE_TEXT[cause] || CAUSE_TEXT.combat, place,
      kills: p.stats.kills || 0, deliveries: p.stats.deliveries || 0, wealth, merit: maxMerit,
    };
    p.lineage = [...(p.lineage || []), rec].slice(-30);
    if (this.clearBuffs) this.clearBuffs(p);
    const gm = p.sid != null ? 0.6 : 0.35;
    const best = Object.entries(p.skills).sort((a, b) => b[1] - a[1])[0];
    const rep = { s: {}, f: {} };
    for (const k of ['s', 'f']) for (const [id, v] of Object.entries(p.rep[k] || {})) if (Math.abs(v) >= 2) rep[k][id] = Math.round(v / 2);
    const estateSids = Object.keys(p.estates || {}).filter((k) => p.estates[k]?.house);
    const home = estateSids.length ? +estateSids[0] : (p.service && p.service.kind === 'garrison' ? p.service.sid : p.home);
    const legacy = p.title ? 'noble' : ((rec.kills >= 15 || maxMerit >= 50) ? 'martial' : (rec.deliveries >= 12 ? 'merchant' : (p.legacy || null)));
    p.estate = {
      gold: Math.floor(wealth * (cause === 'old' ? 0.9 : (legacy === 'merchant' ? Math.min(0.85, gm + 0.1) : gm))), rep, skill: best ? best[0] : null,
      heirloom: p.equip.weapon || null, home, feud: cause === 'gang' && killer ? killer : (p.feud || null),
      legacy,
    };
    // detach from the world (personal outlaw bounty dies with the person; estates & fiefs pass to heir)
    if (p.service) p.service = null;
    if (w.st.bounties) delete w.st.bounties[p.uid];
    p.dead = { cause, t: w.st.time, text };
    p.travel = null; p.enc = null; p.busy = null; p.escort = null; p.leader = null; p.sick = null; p.delve = null; p.tmaps = []; p.sys = null; p.soul = null;
    p.smoke = 0; p.silverOilUntil = 0; p.poisonOilUntil = 0; p.holyUntil = 0;
    for (const cid of p.contracts || []) { const c = w.st.contracts[cid]; if (c) c.takers = c.takers.filter((u) => u !== p.uid); }
    p.contracts = []; p.letters = [];
    this.detachParty(p, '阵亡');
    this.clearFriendRequests?.(p);
    for (const o of this.playersAt(p.x, p.y, p.uid)) this.msg(o.uid, 'bad', `${p.name}倒下了，再也没有起来。`);
    p.dead.epitaph = `${p.title ? p.title + ' ' : ''}${p.name}（${rec.bornYear}—${w.year}），${rec.bg}，享年${age}岁，于${place}${rec.cause}。`;
    this.msg(p.uid, 'danger', `${text}……`);
    setTimeout(() => {
      this.msg(p.uid, 'danger', cause === 'old' ? `${p.name}在睡梦中安详地合上了眼睛。` : '黑暗涌了上来。这一次，你没有再醒来。');
      this.msg(p.uid, 'narr', `【墓志】${p.dead ? p.dead.epitaph : ''}`);
      this.resendDied(p);
      this.sendState(p);
    }, 1500);
    const ns = w.nearestSettlement(p.x, p.y, (s) => w.st.settlements[s.id]);
    if (ns) w.rumor(`${p.title ? p.title : ''}${p.name}${rec.cause}，${cause === 'old' ? `享年${age}岁` : `年仅${age}岁`}。`, ns.s.id, p.title ? 3 : 1);
    if (p.title || maxMerit >= 80 || rec.kills >= 25 || (p.gen || 1) >= 3) w.chronicle(`${p.title ? p.title : ''}${p.name}${rec.cause}，享年${age}岁。`, p.title ? 3 : 2);
    this.save(p);
  },

  resendDied(p) {
    if (!p.dead) return;
    const w = this.w; const e = p.estate || {};
    const estateCount = Object.values(p.estates || {}).filter((x) => x && (x.house || x.shop || x.farm)).length;
    const mf = this.myFief ? this.myFief(p) : null;
    this.send(p.uid, {
      t: 'died', epitaph: p.dead.epitaph || `${p.name}已经长眠。`, lineage: p.lineage || [], backgrounds: Object.entries(D.BACKGROUNDS).map(([key, b]) => ({ key, name: b.name, desc: b.desc })),
      race: this.race(p).name,
      estate: {
        gold: e.gold || 0, skill: e.skill ? SKILL_NAME[e.skill] : null, heirloom: e.heirloom ? D.ITEMS[e.heirloom]?.name : null,
        home: e.home != null && w.geo.settlements[e.home] ? w.sName(e.home) : null, feud: e.feud || null,
        estates: estateCount, fief: mf ? w.sName(mf.sid) : null,
      },
    });
  },

  makeHeir(p, name, bg) {
    const w = this.w; const est = p.estate || {};
    const oldName = p.name;
    const savedEstates = p.estates || {};
    const savedCit = p.citizenship || {};
    const savedGuild = p.guild || null;
    const savedVisited = Array.isArray(p.visited) ? [...p.visited] : [];
    const n = this.newPlayer(p.uid, name, bg, p.race);
    const hs = est.home != null ? w.st.settlements[est.home] : null;
    if (hs && !hs.siege) { const g = w.sGeo(est.home); n.x = g.x; n.y = g.y; n.sid = est.home; n.home = est.home; this.reveal(n, g.x, g.y, 4); }
    const of = this.fog(p); const nf = this.fog(n);
    for (let i = 0; i < nf.length; i++) nf[i] |= of[i] || 0;
    // A family home may override the random starting location chosen by newPlayer.
    n.visited = [...new Set([...savedVisited, n.sid])].sort((a, b) => a - b);
    n.gold += est.gold || 0;
    n.estates = savedEstates;
    n.citizenship = savedCit;
    n.guild = savedGuild;
    if (savedGuild && w.st.guilds?.[savedGuild]?.members?.[p.uid]) w.st.guilds[savedGuild].members[p.uid].name = name;
    if (est.rep) n.rep = { s: { ...est.rep.s }, f: { ...est.rep.f } };
    if (est.skill && n.skills[est.skill] < 10) n.skills[est.skill]++;
    if (est.heirloom && D.ITEMS[est.heirloom]) this.addItem(n, est.heirloom, false);
    n.lineage = p.lineage || []; n.feud = est.feud || null; n.gen = (p.gen || 1) + 1;
    n.legacy = est.legacy || null;
    if (n.legacy === 'noble' && n.sid != null) { n.rep.s[n.sid] = (n.rep.s[n.sid] || 0) + 4; }
    const R = D.RACES[n.race]; n.age0 = irand(R.age[0], R.age[0] + 3); n.bornT = w.st.time; n.worldSeed = p.worldSeed;
    n.stats.deaths = 0;
    // Hereditary Barony fief passes to the heir
    const mf = this.myFief ? this.myFief(p) : null;
    if (mf) { mf.fief.name = name; n.title = `${w.sName(mf.sid)}男爵`; n.knightOf = mf.fief.fid; }
    for (const k of Object.keys(p)) delete p[k];
    Object.assign(p, n);
    this.byName.delete(oldName); this.byName.set(p.name, p.uid);
    this.syncFriendProfile?.(p);
    const last = p.lineage[p.lineage.length - 1];
    const estatePlaces = Object.keys(p.estates).filter((k) => p.estates[k]?.house || p.estates[k]?.shop || p.estates[k]?.farm).map((k) => w.sName(+k));
    const lines = [`你是${p.name}，${last ? last.name : '先人'}的后人，${R.name}，今年${Math.floor(p.age0)}岁。`];
    if (last) lines.push(`${last.died}，${last.name}${last.cause}。随身留下${est.gold ? D.money(est.gold) : '寥寥几枚铜板'}${est.heirloom ? `，以及先人握过的${D.ITEMS[est.heirloom].name}` : ''}。`);
    if (mf) lines.push(`你袭承了【${w.sName(mf.sid)}男爵】的爵位与封邑。`);
    if (estatePlaces.length) lines.push(`家族在${estatePlaces.join('、')}的房产与库房已尽数交由你掌管（输入“产业”查看）。`);
    if (p.feud) lines.push(`你还记得仇人的名字：“${p.feud}”。`);
    lines.push(`${w.timeStr()}，你在${w.sName(p.sid)}接过了家族的担子。人们还记得你家的名声，不论好坏。（输入“家谱”查看先人事迹）`);
    return lines.join('\n');
  },

  lifeDay(p) {
    const w = this.w; if (p.dead) return;
    const a = this.age(p); const ai = Math.floor(a);
    if (p._lastAge != null && ai > p._lastAge) {
      const R = this.race(p); const late = R.old + Math.round(R.span * 0.4);
      this.msg(p.uid, 'sys', `你满${ai}岁了。${ai === R.old ? '鬓角已经斑白，旧伤在阴雨天隐隐作痛。' : ai === late ? '你的腰背不再挺直，是时候考虑身后事了。' : ''}`);
    }
    p._lastAge = ai;
    if (p.heresy > 0) p.heresy = Math.max(0, p.heresy - 1);
    if (this.fortuneDay) this.fortuneDay(p);
    const R = this.race(p);
    if (a >= R.old) {
      const pd = Math.pow((a - R.old) / R.span, 3) * 0.006;
      if (Math.random() < pd) return this.die(p, 'old', '你感到一阵莫名的疲倦，躺下歇了一会儿');
    }
    const S = this.S(p);
    if (!p.sick && S && S.disease > 0.1 && Math.random() < S.disease * 0.1) {
      p.sick = { until: w.st.time + irand(4, 8) * D.MIN_PER_DAY };
      this.msg(p.uid, 'danger', `你发起了高烧，浑身打颤——${w.sName(p.sid)}的瘟疫找上你了。（多休息，“用药”或找神父“祈祷”可以治疗）`);
    }
  },
  updateSick(p, hours) {
    if (!p.sick || p.dead) return;
    if (this.w.st.time >= p.sick.until) { const poison = p.sick.kind === 'poison'; p.sick = null; this.msg(p.uid, 'good', poison ? '伤口的乌青褪了，毒素终于排干净了。' : '高烧终于退了。你挺过来了。'); return; }
    const resting = p.busy && p.busy.kind === 'rest';
    const floor = Math.max(10, Math.round(this.maxHp(p) * 0.15));
    if (p.hp > floor) p.hp = Math.max(floor, p.hp - hours * (resting ? 0.12 : 0.25));
    p.fatigue = clamp(p.fatigue + hours * 0.35, 0, 100);
    if (Math.random() < hours * 0.03) this.msg(p.uid, 'bad', pick(['你咳得撕心裂肺。', '一阵冷一阵热，你的头疼得像要裂开。', '你浑身发软，几乎迈不开腿。']));
  },

  cmdMedicine(p) {
    const maxHp = this.maxHp(p);
    const ai = p.items.indexOf('antidote');
    if (p.sick && p.sick.kind === 'poison' && ai >= 0) {
      p.items.splice(ai, 1); p.sick = null;
      const heal = D.ITEMS.antidote.heal + p.skills.survival; p.hp = Math.min(maxHp, p.hp + heal);
      this.gainXp(p, 'survival', 2);
      return this.msg(p.uid, 'good', `你服下一包解毒散，黑血顺着伤口排出，奇毒立解！（生命+${heal}）`);
    }
    const si = p.items.indexOf('salve');
    if (si >= 0 && (p.sick || p.hp <= maxHp - 25)) {
      p.items.splice(si, 1);
      const heal = D.ITEMS.salve.heal + p.skills.survival * 2; p.hp = Math.min(maxHp, p.hp + heal);
      this.gainXp(p, 'survival', 2);
      if (p.sick) {
        const what = p.sick.kind === 'poison' ? '毒' : '高烧';
        if (Math.random() < 0.6 + p.skills.survival * 0.06) { p.sick = null; return this.msg(p.uid, 'good', `你敷上强效药膏又吞服了药引，${what}彻底退了！（生命+${heal}）`); }
        p.sick.until -= D.MIN_PER_DAY * 1.5;
        return this.msg(p.uid, 'sys', `强效药膏稳住了你的伤势，病情减轻了不少。（生命+${heal}）`);
      }
      return this.msg(p.uid, 'good', `你将强效药膏涂抹在创口上，伤痛大减。（生命+${heal}）`);
    }
    const bi = p.items.indexOf('bandage');
    // bandages stop bleeding; herbs treat wounds and fight sickness
    if (!(p.goods.herbs > 0) || (!p.sick && bi >= 0)) {
      if (bi < 0) return this.msg(p.uid, 'err', '你没有草药也没有绷带或药膏。（可以“采集”草药、“制作”药膏，或在店铺买绷带）');
      p.items.splice(bi, 1);
      const heal = D.ITEMS.bandage.heal + p.skills.survival; p.hp = Math.min(maxHp, p.hp + heal);
      this.gainXp(p, 'survival', 1);
      return this.msg(p.uid, 'sys', `你用绷带把伤口紧紧扎好。（生命+${heal}）${p.sick ? '（绷带治不了病，得用草药、解毒散或强效药膏）' : ''}`);
    }
    p.goods.herbs--;
    const heal = 8 + p.skills.survival * 2; p.hp = Math.min(maxHp, p.hp + heal);
    this.gainXp(p, 'survival', 2);
    if (p.sick) {
      const what = p.sick.kind === 'poison' ? '毒' : '烧';
      if (Math.random() < 0.35 + p.skills.survival * 0.06 + (p.sick.kind === 'poison' ? 0.15 : 0)) { p.sick = null; return this.msg(p.uid, 'good', `你熬了一碗苦涩的药汤喝下，出了一身汗，${what}退了！（生命+${heal}）`); }
      p.sick.until -= D.MIN_PER_DAY;
      return this.msg(p.uid, 'sys', `你喝下药汤，感觉好受了一些，但病还没好。（生命+${heal}）`);
    }
    this.msg(p.uid, 'sys', `你嚼碎草药敷在伤口上。（生命+${heal}）`);
  },

  cmdLineage(p) {
    const lin = p.lineage || [];
    const legacyLine = p.legacy && LEGACY_INFO[p.legacy] ? `\n家风：${LEGACY_INFO[p.legacy].name}（${LEGACY_INFO[p.legacy].desc}）` : '';
    const head = `【${p.name}的家谱】你是家族第${p.gen || 1}代，今年${this.ageInt(p)}岁。${legacyLine}${p.feud ? `\n家仇：${p.feud}` : ''}`;
    if (!lin.length) return this.msg(p.uid, 'sys', `${head}\n你是家族的第一代，往后的故事由你来写。`);
    this.msg(p.uid, 'sys', head + '\n' + lin.map((r) => `第${r.gen}代 ${r.title ? r.title + ' ' : ''}${r.name}（${r.race ? r.race + '·' : ''}${r.bg}）${r.bornYear}—${r.diedYear}，享年${r.age}岁，于${r.place}${r.cause}。杀敌${r.kills}，交付${r.deliveries}${r.merit ? `，军功${r.merit}` : ''}`).join('\n'));
  },
};

module.exports = { lineage: L, CAUSE_TEXT, DEATH_P, PROTECT_DAYS, HEIR_PROTECT_DAYS };
