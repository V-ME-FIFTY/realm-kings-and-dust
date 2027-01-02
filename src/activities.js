'use strict';
// Crafting & smithing, consumables & tavern drinks, dice gambling, parish prayer & alms,
// royal tournaments, wilderness robbery and outlaw bounty justice. Mixed into Game.prototype.
const D = require('./data');
const { clamp } = require('./sim');

const die = (n) => Math.floor(Math.random() * n) + 1;
const irand = (a, b) => Math.floor(a + Math.random() * (b - a + 1));

const ACTIVITIES = {
  // ------------------------------------------------------------ crafting & smithing
  cmdCraft(p, arg) {
    const w = this.w; const S = this.S(p);
    const hasSmith = !!(S && S.npcs.some((n) => w.st.npcs[n]?.role === 'smith'));
    const q = (arg || '').trim();
    if (!q) {
      const rows = Object.entries(D.RECIPES).map(([, r]) => {
        const mats = Object.entries(r.goods).map(([g, n]) => `${D.GOODS[g].name}×${n}`).join(' + ') + (r.gold ? ` + 工费${D.money(r.gold)}` : '');
        const okMat = Object.entries(r.goods).every(([g, n]) => (p.goods[g] || 0) >= n) && p.gold >= (r.gold || 0);
        const okSmith = !r.needSmith || hasSmith;
        const status = okMat && okSmith ? '✓可做' : !okSmith ? '需铁匠铺' : '缺材料';
        return `· ${r.name}（${mats}）［${status}］—— ${r.desc}`;
      });
      return this.msg(p.uid, 'sys', `【手艺与锻造】${hasSmith ? '（此地有铁匠炉可委托锻造）' : ''}\n${rows.join('\n')}\n用法：制作 强效药膏 / 制作 长剑`);
    }
    const entry = Object.entries(D.RECIPES).find(([k, r]) => k === q || r.name === q || r.name.includes(q) || D.ITEMS[r.out[0]]?.name === q || D.ITEMS[r.out[0]]?.name.includes(q));
    if (!entry) return this.msg(p.uid, 'err', `不会制作“${q}”。（输入“制作”查看全部配方）`);
    const [, r] = entry;
    if (r.needSmith && !hasSmith) return this.msg(p.uid, 'err', `制作${r.name}需要借用铁匠铺的炉火与铁砧，去有铁匠的村镇或城市吧。`);
    for (const [g, n] of Object.entries(r.goods)) {
      if ((p.goods[g] || 0) < n) return this.msg(p.uid, 'err', `材料不足：需要${n}份${D.GOODS[g].name}（你有${p.goods[g] || 0}）。`);
    }
    if (p.gold < (r.gold || 0)) return this.msg(p.uid, 'err', `工费不够：需要${D.money(r.gold)}。`);
    for (const [g, n] of Object.entries(r.goods)) p.goods[g] -= n;
    if (r.gold) { p.gold = D.r2(p.gold - r.gold); if (S) S.wealth += r.gold; }
    const equipped = [];
    for (const itemKey of r.out) {
      const it = D.ITEMS[itemKey];
      const blocked = it && ((it.slot === 'shield' && p.equip.weapon && D.ITEMS[p.equip.weapon].twoHanded) || (it.twoHanded && p.equip.shield));
      if (it && it.slot && !p.equip[it.slot] && !blocked) { p.equip[it.slot] = itemKey; equipped.push(it.name); }
      else p.items.push(itemKey);
    }
    p.fatigue = Math.min(100, p.fatigue + (r.needSmith ? 8 : 5));
    this.gainXp(p, r.skill || (r.needSmith ? 'trade' : 'survival'), r.needSmith ? 3 : 2);
    this.msg(p.uid, 'good', `${r.needSmith ? '铁匠挥锤锻打、淬火成形——' : '你动手忙活了一阵——'}做好了【${r.name}】！${equipped.length ? `（已自动装备${equipped.join('、')}）` : ''}`);
    if (equipped.length && this.applyBuffs) this.applyBuffs(p);
    if (r.occult && this.addHeresy) this.addHeresy(p, 3);
  },

  // ------------------------------------------------------------ consumables & tavern drinks
  cmdUse(p, arg) {
    const w = this.w;
    const q = (arg || '').trim();
    if (!q) return this.msg(p.uid, 'err', '用法：使用 磨刀石 / 使用 行军苦茶 / 使用 浓烟丸 / 使用 银粉油 / 使用 兽脂毒膏 / 使用 圣水瓶 / 使用 解毒散 / 使用 强效药膏 / 使用 外科缝合包 / 使用 宫廷回春剂 / 使用 圣徒泪滴 / 使用 夜视魔药 / 喝酒');
    if (/麦酒|酒/.test(q)) return this.cmdDrink(p);
    const k = this.findItem(q);
    if (!k) return this.msg(p.uid, 'err', `没有“${q}”这种物品。`);
    if (D.ITEMS[k].battle) return this.msg(p.uid, 'err', '战斗专用道具只能在主攻时从战斗腰包使用。');
    if (this.useOccult && this.useOccult(p, k)) return;
    if (k === 'torch') return this.msg(p.uid, 'sys', '火把会在你深入古遗迹（“探索”）时自动点燃。');
    const it = D.ITEMS[k];
    if (['bandage', 'salve', 'antidote'].includes(k)) {
      if (!p.items.includes(k)) return this.msg(p.uid, 'err', `你背包里没有${it.name}。`);
      if (k === 'antidote') {
        p.items.splice(p.items.indexOf('antidote'), 1);
        const wasPoison = p.sick && p.sick.kind === 'poison';
        if (wasPoison) p.sick = null;
        const heal = it.heal + p.skills.survival;
        p.hp = Math.min(this.maxHp(p), p.hp + heal);
        return this.msg(p.uid, 'good', `你服下解毒散。（生命+${heal}${wasPoison ? '，体内毒素已清！' : ''}）`);
      }
      if (k === 'salve') {
        p.items.splice(p.items.indexOf('salve'), 1);
        const heal = it.heal + p.skills.survival * 2;
        p.hp = Math.min(this.maxHp(p), p.hp + heal);
        if (p.sick && Math.random() < 0.6 + p.skills.survival * 0.06) { p.sick = null; return this.msg(p.uid, 'good', `强效药膏药力发散，你的病痛痊愈了！（生命+${heal}）`); }
        if (p.sick) p.sick.until -= D.MIN_PER_DAY * 1.5;
        return this.msg(p.uid, 'good', `你涂上强效药膏，伤口迅速止血愈合。（生命+${heal}）`);
      }
      return this.cmdMedicine(p);
    }
    if (k === 'whetstone') {
      const idx = p.items.indexOf('whetstone');
      if (idx < 0) return this.msg(p.uid, 'err', '你背包里没有磨刀石。');
      if (!p.equip.weapon) return this.msg(p.uid, 'err', '你手里还没装备武器呢。');
      if (p.sharp >= 2) return this.msg(p.uid, 'sys', '你的兵刃已经磨得锋利无比了。');
      p.items.splice(idx, 1);
      p.sharp = 2;
      return this.msg(p.uid, 'good', `你蘸水用磨刀石细细打磨${D.ITEMS[p.equip.weapon].name}，刃口寒光逼人！（下场战斗掷骰 +2）`);
    }
    if (k === 'marchtea') {
      const idx = p.items.indexOf(k);
      if (idx < 0) return this.msg(p.uid, 'err', `你背包里没有${it.name}。`);
      p.items.splice(idx, 1);
      p.fatigue = Math.max(0, p.fatigue - it.fatigueHeal);
      p.hunger = Math.max(0, p.hunger - 5);
      return this.msg(p.uid, 'good', `你泡服了一包行军苦茶，苦香提神，疲乏顿减。（疲劳-${it.fatigueHeal}，饥饿-5）`);
    }
    if (k === 'ashpoultice') {
      const idx = p.items.indexOf(k);
      if (idx < 0) return this.msg(p.uid, 'err', `你背包里没有${it.name}。`);
      p.items.splice(idx, 1);
      const heal = it.heal + p.skills.survival;
      p.hp = Math.min(this.maxHp(p), p.hp + heal);
      return this.msg(p.uid, 'good', `你将灰药敷包按在伤处，血很快止住了。（生命+${heal}）`);
    }
    if (k === 'smokepellet') {
      const idx = p.items.indexOf(k);
      if (idx < 0) return this.msg(p.uid, 'err', `你背包里没有${it.name}。`);
      if (p.smoke > 0) return this.msg(p.uid, 'sys', '你已将浓烟丸攥在袖口，遇险时随时可脱身。');
      p.items.splice(idx, 1);
      p.smoke = 1;
      return this.msg(p.uid, 'good', '你将一枚浓烟丸扣在掌心，随时准备脱身。（下次逃跑或遗迹潜行检定 +5）');
    }
    if (k === 'silveroil') {
      const idx = p.items.indexOf(k);
      if (idx < 0) return this.msg(p.uid, 'err', `你背包里没有${it.name}。`);
      if (!p.equip.weapon) return this.msg(p.uid, 'err', '你手里还没装备武器，没法涂抹银粉油。');
      p.items.splice(idx, 1);
      p.silverOilUntil = w.st.time + 6 * 60;
      return this.msg(p.uid, 'good', `你将银粉油细细涂在${D.ITEMS[p.equip.weapon].name}刃口上，剑锋泛起冷白银辉！（6个时辰内对亡灵战斗掷骰 +3）`);
    }
    if (k === 'beastpoison') {
      const idx = p.items.indexOf(k);
      if (idx < 0) return this.msg(p.uid, 'err', `你背包里没有${it.name}。`);
      if (!p.equip.weapon) return this.msg(p.uid, 'err', '你手里还没装备武器，没法涂抹兽脂毒膏。');
      p.items.splice(idx, 1);
      p.poisonOilUntil = w.st.time + 6 * 60;
      p.sharp = Math.max(p.sharp || 0, 2);
      return this.msg(p.uid, 'good', `你将暗绿的兽脂毒膏抹上${D.ITEMS[p.equip.weapon].name}，刃锋寒气森然！（6个时辰内对野兽/强盗战斗掷骰 +2，并获得锋刃 +2）`);
    }
    if (k === 'holywater') {
      const idx = p.items.indexOf(k);
      if (idx < 0) return this.msg(p.uid, 'err', `你背包里没有${it.name}。`);
      p.items.splice(idx, 1);
      p.holyUntil = w.st.time + 6 * 60;
      const heal = it.heal + Math.floor(p.skills.survival / 2);
      p.hp = Math.min(this.maxHp(p), p.hp + heal);
      const wash = p.heresy > 0 ? Math.min(p.heresy, 4) : 0;
      if (wash) p.heresy = Math.max(0, p.heresy - wash);
      return this.msg(p.uid, 'good', `你将圣水洒在兵刃与额间，清冽气息涤荡阴寒。（生命+${heal}，6个时辰内对亡灵战斗掷骰 +2${wash ? `，异端嫌疑-${wash}` : ''}）`);
    }
    if (k === 'surgeonskit') {
      const idx = p.items.indexOf(k);
      if (idx < 0) return this.msg(p.uid, 'err', `你背包里没有${it.name}。`);
      p.items.splice(idx, 1);
      const heal = it.heal + p.skills.survival * 2;
      p.hp = Math.min(this.maxHp(p), p.hp + heal);
      if (p.sick) {
        if (Math.random() < 0.5 + (it.cureBonus || 0) + p.skills.survival * 0.05) {
          p.sick = null;
          return this.msg(p.uid, 'good', `你用外科缝合包清创缝合、辅以药引，沉疴彻底痊愈！（生命+${heal}）`);
        }
        p.sick.until -= D.MIN_PER_DAY * 2;
        return this.msg(p.uid, 'good', `你用外科缝合包妥善处理了创口，病情大为好转。（生命+${heal}）`);
      }
      return this.msg(p.uid, 'good', `你用外科缝合包细细清创包扎，伤势迅速稳住。（生命+${heal}）`);
    }
    if (k === 'courtelixir') {
      const idx = p.items.indexOf(k);
      if (idx < 0) return this.msg(p.uid, 'err', `你背包里没有${it.name}。`);
      p.items.splice(idx, 1);
      const heal = it.heal + p.skills.survival * 2;
      p.hp = Math.min(this.maxHp(p), p.hp + heal);
      p.fatigue = Math.max(0, p.fatigue - it.fatigueHeal);
      return this.msg(p.uid, 'good', `你仰首饮下珍贵的宫廷回春剂，暖流瞬间涌遍四肢百骸！（生命+${heal}，疲劳-${it.fatigueHeal}）`);
    }
    if (k === 'sainttears') {
      const idx = p.items.indexOf(k);
      if (idx < 0) return this.msg(p.uid, 'err', `你背包里没有${it.name}。`);
      p.items.splice(idx, 1);
      const heal = it.heal + p.skills.survival * 2;
      p.hp = Math.min(this.maxHp(p), p.hp + heal);
      let statusMsg = '';
      if (p.sick) {
        if (p.sick.kind === 'poison' || Math.random() < 0.45 + (it.cureBonus || 0) + p.skills.survival * 0.05) {
          p.sick = null;
          statusMsg = '，体内毒疫涤荡一空';
        } else {
          p.sick.until -= D.MIN_PER_DAY * 2;
          statusMsg = '，病痛大幅消退';
        }
      }
      const wash = p.heresy > 0 ? Math.min(p.heresy, it.holyCleanse || 10) : 0;
      if (wash) p.heresy = Math.max(0, p.heresy - wash);
      return this.msg(p.uid, 'good', `你将圣徒泪滴轻点眉心与创口，温润圣光抚平痛楚！（生命+${heal}${statusMsg}${wash ? `，异端嫌疑-${wash}` : ''}）`);
    }
    if (it?.slot) return this.cmdEquip(p, q);
    this.msg(p.uid, 'err', `${it.name}不能这样使用。`);
  },

  cmdDrink(p) {
    const w = this.w; const S = this.S(p);
    if ((p.goods.ale || 0) > 0) {
      p.goods.ale--;
    } else if (S && S.npcs.some((n) => w.st.npcs[n]?.role === 'innkeeper')) {
      const cup = D.r2(Math.max(1.5, S.prices.ale * 0.35));
      if (p.gold < cup) return this.msg(p.uid, 'err', `酒馆里一杯麦酒要${D.money(cup)}，你掏不出钱来。`);
      p.gold = D.r2(p.gold - cup); S.wealth += cup;
    } else {
      return this.msg(p.uid, 'err', '你身上没有麦酒，附近也没有酒馆。');
    }
    p.fatigue = Math.max(0, p.fatigue - 10);
    p.hunger = Math.max(0, p.hunger - 6);
    p.courageUntil = w.st.time + 4 * 60;
    this.msg(p.uid, 'good', '你仰脖灌下一大木杯泡沫翻涌的麦酒，胸口一阵火热！（疲劳-10，4个时辰内胆气壮盛：战斗掷骰+1，谈判-1）');
  },

  // ------------------------------------------------------------ tavern dice gambling
  cmdGamble(p, arg) {
    const w = this.w; const S = this.S(p);
    if (!S || !S.npcs.some((n) => w.st.npcs[n]?.role === 'innkeeper')) return this.msg(p.uid, 'err', '得找个有酒馆的地方，才能和酒客们掷骰赌钱。');
    const now = Date.now();
    if (p._lastGamble && now - p._lastGamble < 2000) return this.msg(p.uid, 'err', '庄家还在摇骰盅，慢一点。');
    const maxBet = Math.round(clamp(S.wealth * 0.03, 20, 150));
    const bet = arg ? D.parseMoney(arg) : 5;
    if (!bet || bet < 1) return this.msg(p.uid, 'err', `用法：赌骰 <赌注>，例如：赌骰 10银（此地酒桌上限 ${D.money(maxBet)}）`);
    if (bet > maxBet) return this.msg(p.uid, 'err', `这张酒桌的庄家最多只接 ${D.money(maxBet)} 的注。`);
    if (p.gold < bet) return this.msg(p.uid, 'err', `你钱袋里只有${D.money(p.gold)}，不够押${D.money(bet)}。`);
    p._lastGamble = now;
    const a = this.d20(p);
    const b = die(20);
    const luckyTxt = a.lucky ? '（半身人好运：1点重掷！）' : '';
    this.send(p.uid, { t: 'roll', label: '酒馆骰戏', nat: a.nat, bonus: 0, total: a.nat, dc: b, ok: a.nat > b, tie: a.nat === b, lucky: a.lucky });
    if (a.nat === b) {
      return this.msg(p.uid, 'dice', `🎲 酒馆骰戏（押注${D.money(bet)}）：你掷出 ${a.nat} 点${luckyTxt}　对　庄家 ${b} 点 —— 平局退注！`);
    }
    if (a.nat === 20 || (a.nat !== 1 && (b === 1 || a.nat > b))) {
      const win = D.r2(bet * (a.nat === 20 ? 1.5 : 1));
      p.gold = D.r2(p.gold + win); S.wealth = Math.max(0, S.wealth - win);
      this.msg(p.uid, 'good', `🎲 酒馆骰戏（押注${D.money(bet)}）：你掷出 ${a.nat} 点${a.nat === 20 ? '【大成功·豹子赔付1.5倍！】' : ''}${luckyTxt}　对　庄家 ${b} 点 —— 你赢了 ${D.money(win)}！`);
    } else {
      p.gold = D.r2(p.gold - bet); S.wealth += bet;
      this.msg(p.uid, 'bad', `🎲 酒馆骰戏（押注${D.money(bet)}）：你掷出 ${a.nat} 点${a.nat === 1 ? '【大失败！】' : ''}${luckyTxt}　对　庄家 ${b} 点 —— 庄家笑着把你的 ${D.money(bet)} 搂了过去。`);
    }
  },

  // ------------------------------------------------------------ church prayer & alms
  cmdPray(p) {
    const w = this.w; const S = this.S(p);
    const hasChurch = S && (w.sGeo(p.sid).type === 'monastery' || S.npcs.some((n) => w.st.npcs[n]?.role === 'priest'));
    if (!hasChurch) return this.msg(p.uid, 'err', '这里没有教堂或修道院。');
    if (p._prayDay === w.day) return this.msg(p.uid, 'sys', '你今天已经在祭坛前祈祷过了，心神宁静。');
    p._prayDay = w.day;
    p.fatigue = Math.max(0, p.fatigue - 12);
    let extra = '';
    if (p.sick) {
      p.sick.until -= 8 * 60;
      p.hp = Math.min(this.maxHp(p), p.hp + 8);
      extra = '修士替你清洗病体、喂下圣草汤，你的病痛缓和了一些。（生命+8）';
    }
    if (p.heresy > 0) { p.heresy = Math.max(0, p.heresy - 5); extra += `（异端嫌疑-5，现为${Math.round(p.heresy)}）`; }
    this.msg(p.uid, 'sys', `你在幽暗的烛光下低头祈祷，钟声涤荡着旅途的倦意。（疲劳-12）${extra}`);
  },

  cmdAlms(p, arg) {
    const w = this.w; const S = this.S(p);
    const hasChurch = S && (w.sGeo(p.sid).type === 'monastery' || S.npcs.some((n) => w.st.npcs[n]?.role === 'priest'));
    if (!hasChurch) return this.msg(p.uid, 'err', '请到有教堂或修道院的定居点施舍济贫。');
    const amt = arg ? D.parseMoney(arg) : 12;
    if (!amt || amt < 2) return this.msg(p.uid, 'err', '用法：施舍 15银（至少2银）');
    if (p.gold < amt) return this.msg(p.uid, 'err', `你身上只有${D.money(p.gold)}。`);
    p.gold = D.r2(p.gold - amt); S.wealth += amt * 0.6;
    S.unrest = Math.max(0, S.unrest - Math.min(8, amt / 25));
    if (p._almsDay !== w.day) {
      p._almsDay = w.day;
      this.repS(p, p.sid, clamp(Math.floor(amt / 12), 1, 6));
    }
    let cure = '';
    if (p.sick && amt >= 25 && Math.random() < 0.45) {
      p.sick = null;
      cure = '老修士感念你的善举，取来珍藏的秘药为你施治——你的沉疴竟奇迹般退去了！';
    }
    let wash = '';
    if (p.heresy > 0) { const d = Math.min(p.heresy, clamp(Math.floor(amt / 10), 1, 10)); p.heresy -= d; wash = `（教士对你的猜忌少了几分：异端嫌疑-${d}）`; }
    this.msg(p.uid, 'good', `你向教区贫民施舍了${D.money(amt)}，穷苦人纷纷为你祝福。${cure}${wash}`);
  },

  // ------------------------------------------------------------ royal / city tournament
  cmdTourney(p) {
    const w = this.w; const S = this.S(p);
    if (!S || !S.tourney || S.tourney.until <= w.st.time || S.tourney.winner) {
      return this.msg(p.uid, 'err', '此地眼下没有正在举行的比武大会。（留意酒馆传闻或“天下”面板的盛事消息）');
    }
    if (p._tourneyDay === w.day) return this.msg(p.uid, 'err', '你今天已经下场比试过了，明日再战吧。');
    if (p.hp < 35) return this.msg(p.uid, 'err', '你伤势太重，裁判官不准你带伤上场（至少需35点生命）。');
    const fee = p.knightOf != null ? 0 : 10;
    if (p.gold < fee) return this.msg(p.uid, 'err', `报名比武需交纳${D.money(fee)}彩头押金。`);
    if (fee) p.gold = D.r2(p.gold - fee);
    p._tourneyDay = w.day;
    const sName = w.sName(p.sid);
    const foes = [
      { round: '初赛', name: '游侠武士', mod: 2 },
      { round: '半决赛', name: '重甲老兵', mod: 4 },
      { round: '决赛', name: '卫冕冠军骑士', mod: 6 },
    ];
    const pBase = Math.round(clamp((this.power(p) - 20) / 4.5, -2, 10)) + (p.sharp ? 1 : 0) + (p.courageUntil > w.st.time ? 1 : 0);
    if (p.sharp) p.sharp = 0;
    const lines = [`🎺 号角吹响！你步入【${sName}比武大会】沙场（使用钝刃木枪点到为止，头筹 ${D.money(S.tourney.prize)}）。`];
    let wonAll = true;
    for (const foe of foes) {
      const a = this.d20(p); const b = die(20);
      const ps = a.nat + pBase + (a.nat === 20 ? 5 : a.nat === 1 ? -4 : 0);
      const es = b + foe.mod + (b === 20 ? 5 : b === 1 ? -4 : 0);
      const ok = ps >= es;
      lines.push(`🎲 ${foe.round}　${p.name} ${a.nat}${this.fmtMod(pBase)}=${a.nat + pBase}${a.nat === 20 ? '【大成功！】' : a.nat === 1 ? '【失手！】' : ''}　对　${foe.name} ${b}+${foe.mod}=${b + foe.mod} —— ${ok ? '胜出！' : '落败'}`);
      const bruise = Math.round((ok ? irand(2, 6) : irand(8, 16)) * this.armorCut(p));
      p.hp = Math.max(12, p.hp - bruise);
      if (!ok) { wonAll = false; lines.push(`你在看台的惊呼声中被${foe.name}击落马下，虽无性命之忧，也摔得鼻青脸肿。（生命-${bruise}）`); break; }
    }
    p.fatigue = Math.min(100, p.fatigue + 20);
    if (wonAll) {
      const prize = S.tourney.prize;
      S.tourney.winner = p.name; S.tourney = null;
      p.gold = D.r2(p.gold + prize);
      this.repS(p, p.sid, 15); this.gainXp(p, 'combat', 14);
      const pg = this.playerGuild(p); if (pg) pg.fame = (pg.fame || 0) + 5;
      lines.push(`🏆 全场沸腾！你连克三名劲敌，夺得【${sName}比武大会】桂冠，赢得赏金 ${D.money(prize)} 与满城赞誉！`);
      w.chronicle(`${p.name}在${sName}比武大会中力压群雄，夺得魁首！`, 3);
      w.rumor(`${p.name}在${sName}比武大会连胜三场夺魁，拿走了${D.money(prize)}头筹！`, p.sid, 4, { tag: 'tourney' });
      if (this.sing) this.sing(p.name, 'tourney', p.sid);
    } else {
      this.gainXp(p, 'combat', 5);
    }
    this.seq([p.uid], lines, wonAll ? 'good' : 'combat', 700);
  },

  // ------------------------------------------------------------ wilderness robbery & outlaw justice
  cmdRob(p, arg) {
    const w = this.w;
    if (p.sid != null) return this.msg(p.uid, 'err', '城镇里有卫兵巡逻，光天化日之下无法拦路打劫。');
    if (w.st.time - (p.bornT || 0) < 3 * D.MIN_PER_DAY) return this.msg(p.uid, 'err', '初出茅庐的新手保护期内不能拦路行凶。');
    const targetName = (arg || '').trim();
    const o = this.playersAt(p.x, p.y, p.uid).find((x) => x.name === targetName);
    if (!o) return this.msg(p.uid, 'err', `${targetName || '对方'}不在这里。`);
    if (o._battle) return this.msg(p.uid, 'err', '对方正在交战。');
    if (w.st.time - (o.bornT || 0) < 5 * D.MIN_PER_DAY) return this.msg(p.uid, 'err', `${o.name}还是初来乍到的新手，油水全无，放过人家吧。`);
    if ((this.partyOf(p) && this.partyOf(p) === this.partyOf(o)) || (p.guild && p.guild === o.guild)) return this.msg(p.uid, 'err', '不能对自己的同伴下手！');
    const now = Date.now();
    if (o._robbedAt && now - o._robbedAt < 180000) return this.msg(p.uid, 'err', `${o.name}刚遭过劫，身上已经没什么可抢的了。`);
    o._robbedAt = now;

    // Opposed D20 skirmish (non-lethal to prevent griefing permadeath)
    const pMod = Math.round(clamp((this.power(p) - this.power(o)) / 4, -8, 8));
    const a = this.d20(p); const b = this.d20(o);
    const ps = a.nat + Math.max(0, pMod) + (a.nat === 20 ? 6 : a.nat === 1 ? -5 : 0);
    const os = b.nat + Math.max(0, -pMod) + (b.nat === 20 ? 6 : b.nat === 1 ? -5 : 0);
    const rollLine = `🎲 劫道交锋：${p.name} ${a.nat}${this.fmtMod(Math.max(0, pMod))}=${a.nat + Math.max(0, pMod)}　对　${o.name} ${b.nat}${this.fmtMod(Math.max(0, -pMod))}=${b.nat + Math.max(0, -pMod)}`;
    this.msg(p.uid, 'combat', rollLine); this.msg(o.uid, 'combat', rollLine);

    let stolen = 0;
    if (ps > os) {
      stolen = D.r2(Math.min(80, o.gold * 0.25));
      o.gold = D.r2(o.gold - stolen); p.gold = D.r2(p.gold + stolen);
      o.hp = Math.max(12, o.hp - irand(8, 18)); p.hp = Math.max(15, p.hp - irand(2, 8));
      this.msg(p.uid, 'bad', `你打翻了${o.name}，从对方钱袋里抢走了 ${D.money(stolen)}！`);
      this.msg(o.uid, 'danger', `${p.name}在荒野拦路抢劫了你，夺走了 ${D.money(stolen)}！`);
    } else {
      const fine = D.r2(Math.min(40, p.gold * 0.15));
      p.gold = D.r2(p.gold - fine); o.gold = D.r2(o.gold + fine);
      p.hp = Math.max(10, p.hp - irand(14, 26));
      this.msg(p.uid, 'danger', `打劫不成反被${o.name}痛揍一顿，狼狈逃窜时还掉了 ${D.money(fine)}！`);
      this.msg(o.uid, 'good', `${p.name}企图拦路打劫你，被你狠狠击退，落下了 ${D.money(fine)}！`);
    }
    this.sendState(o);

    // Record official kingdom outlaw bounty
    const ns = w.nearestSettlement(p.x, p.y, (s) => w.st.settlements[s.id]);
    if (ns) {
      const S = w.st.settlements[ns.s.id]; const fid = S.owner;
      const amt = Math.round((w.st.bounties[p.uid]?.amount || 0) + 45 + stolen);
      w.st.bounties[p.uid] = { uid: p.uid, name: p.name, fid, amount: amt, until: w.st.time + 30 * D.MIN_PER_DAY };
      p.rep.f[fid] = clamp((p.rep.f[fid] || 0) - 22, -100, 100);
      this.repS(p, ns.s.id, -18);
      w.rumor(`恶徒${p.name}在${ns.s.name}外拦路劫掠旅人，已被${w.fName(fid)}官府悬红${D.money(amt)}通缉！`, ns.s.id, 3, { tag: 'bandits' });
      this.msg(p.uid, 'danger', `⚠ 你的恶行传开了！你已被【${w.fName(fid)}】列为通缉要犯（赏格 ${D.money(amt)}）。进城可能遭卫兵盘查，也可去教堂或领主处“赎罪”。`);
    }
  },

  cmdAtonement(p) {
    const w = this.w; const S = this.S(p);
    const b = w.st.bounties && w.st.bounties[p.uid];
    if (!b) return this.msg(p.uid, 'sys', '你身家清白，并未背负任何官府通缉。');
    if (!S || p.sid == null) return this.msg(p.uid, 'err', '请到城镇官署、教堂或修道院缴纳罚金赎罪。');
    const fine = D.r2(b.amount * 1.1);
    if (p.gold < fine) return this.msg(p.uid, 'err', `消除你在${w.fName(b.fid)}的通缉案底需缴纳罚金 ${D.money(fine)}，你身上只有 ${D.money(p.gold)}。`);
    p.gold = D.r2(p.gold - fine); S.wealth += fine;
    delete w.st.bounties[p.uid];
    p.rep.f[b.fid] = clamp((p.rep.f[b.fid] || 0) + 10, -100, 100);
    this.msg(p.uid, 'good', `你交纳了${D.money(fine)}赎罪罚金，治安官当面注销了你的通缉文书。你重新成为自由之身！`);
  },

  checkOutlawGate(p) {
    const w = this.w; if (p.sid == null) return;
    const S = this.S(p); if (!S) return;
    const s = w.sGeo(p.sid);
    if (!['town', 'city', 'castle', 'capital'].includes(s.type)) return;
    const b = w.st.bounties && w.st.bounties[p.uid];
    if (!b || b.fid !== S.owner) return;
    const bonus = p.skills.survival + (this.race(p).flee || 0);
    const c = this.check(p, bonus, 13, '城门潜入检定');
    this.msg(p.uid, 'dice', c.line);
    if (c.ok) {
      this.msg(p.uid, 'sys', `你压低兜帽混在货车后头溜进了${s.name}，城门卫兵没认出通缉榜上的你。（可输入“赎罪”消案）`);
      return;
    }
    const take = D.r2(Math.min(p.gold, b.amount));
    p.gold = D.r2(p.gold - take); S.wealth += take;
    if (take >= b.amount * 0.8) {
      delete w.st.bounties[p.uid];
      this.msg(p.uid, 'danger', `城门卫兵一眼认出了通缉令上的你！卫队长强行搜走了 ${D.money(take)} 充作罚金，将你的通缉令撕下：“再犯绝不轻饶！”`);
    } else {
      b.amount = Math.max(15, Math.round(b.amount - take));
      p.hp = Math.max(15, p.hp - 12);
      this.startBusy(p, 'rest', '羁押', 2, { inn: false });
      this.msg(p.uid, 'danger', `城门卫兵认出了你！搜走你仅有的 ${D.money(take)} 后将你关进木栅栏狠狠教训了一顿（羁押2时辰，余下通缉赏格 ${D.money(b.amount)}）。`);
    }
  },
};

module.exports = { activities: ACTIVITIES };
