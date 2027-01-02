'use strict';
// Multi-layer ruin expeditions (one room at a time, every choice a D20 check, high risk / high reward),
// low-magic occultism watched by a suspicious church, bone divination and tavern ballads.
// Mixed into Game.prototype.
const D = require('./data');
const { clamp } = require('./sim');

const irand = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
const pick = (a) => a[Math.floor(Math.random() * a.length)];

const RELICS = ['镶银的古酒杯', '褪色的王冠残片', '刻着符文的铜护符', '古代金币袋', '象牙小雕像', '镀金的圣骨匣', '锈蚀的骑士纹章', '古老的羊皮地图', '锈蚀的青铜镜', '破损的象牙梳', '褪色王室徽章', '无字墓碑拓片', '古代银币串', '黑曜石祭刀'];
const BOSS_RELICS = ['古王的黄金面具', '镶红宝石的权杖头', '失落王朝的玉玺', '嵌珍珠的圣物箱', '铭刻王名的金臂环', '黑金王冠残片', '古王战马金嚼子', '失落王朝圣杯', '嵌宝石葬仪权杖', '焦黑银制魂匣'];
const TIER4 = Object.keys(D.ITEMS).filter((k) => D.ITEMS[k].tier === 4 && D.ITEMS[k].slot && D.ITEMS[k].slot !== 'relic');
const OCCULT = ['nighteye', 'nighteye', 'ironblood', 'ironblood', 'runestone', 'scroll', 'courtelixir', 'sainttears'];
const GUARD_FOES = [
  { name: '骷髅卫士', undead: true, minDanger: 1 },
  { name: '一群巨鼠', beast: true, minDanger: 1 },
  { name: '一伙盗墓贼', minDanger: 1 },
  { name: '墓道盲蛛', beast: true, poison: 0.3, minDanger: 1 },
  { name: '陪葬陶俑', undead: true, minDanger: 1 },
  { name: '守墓野犬', beast: true, dmg: 1.1, minDanger: 1 },
  { name: '断手骸骨', undead: true, minDanger: 1 },
  { name: '一只食尸鬼', undead: true, dmg: 1.2, minDanger: 2 },
  { name: '墓窖疫蝠', beast: true, poison: 0.35, minDanger: 2 },
  { name: '铁链囚魂', undead: true, dmg: 1.2, minDanger: 2 },
  { name: '石棺巨甲虫', beast: true, big: true, dmg: 1.25, minDanger: 2 },
  { name: '无面祭司尸', undead: true, poison: 0.3, minDanger: 2 },
  { name: '王陵石兽', big: true, dmg: 1.45, minDanger: 3 },
  { name: '陪葬将军骸', undead: true, big: true, dmg: 1.5, minDanger: 3 },
];
const BOSSES = {
  1: [
    { name: '古墓守卫', undead: true, dmg: 1.2 },
    { name: '守墓老卒魂', undead: true, dmg: 1.2 },
    { name: '墓窖巨蛛母', beast: true, big: true, dmg: 1.25, poison: 0.4 },
  ],
  2: [
    { name: '骸骨骑士', undead: true, dmg: 1.25 },
    { name: '断头骑士骸', undead: true, dmg: 1.35 },
    { name: '石棺吞尸兽', big: true, dmg: 1.4, poison: 0.35 },
  ],
  3: [
    { name: '古王亡魂', undead: true, dmg: 1.3 },
    { name: '枯萎王后魂', undead: true, dmg: 1.5, poison: 0.45 },
    { name: '王陵石像王', undead: true, big: true, dmg: 1.55 },
  ],
};
const DELVE_CD_DAYS = 3;

const ROOM_TEXT = {
  trap: ['石板缝里露出一截锈蚀的绊索，前方走廊两侧的墙上布满了暗孔。', '地面铺着一块块刻符的石砖，其中几块明显比别的更新——是压板机关。', '一道低矮的拱门上悬着一排生锈的铁刺，链条就连在门槛下。'],
  chest: ['角落里摆着一只包铁的橡木箱，锁头锈成了一团。', '倒塌的神龛后藏着一只石匣，匣盖上刻着古老的纹章。', '一具朽烂的骸骨怀里还紧紧抱着一只上锁的小铁箱。'],
  guard: ['黑暗中传来骨节摩擦的声响——{foe}挡在了通道中央。', '火光照亮了一双双发亮的眼睛——{foe}正盯着你们。', '前方的墓室里有动静，{foe}拦住了去路。'],
  altar: ['一座无名神祇的石像立在厅中，脚下的供盘里堆着褪色的供品，空气里有股说不清的寒意。', '石室正中是一座刻满异文的祭坛，坛上的烛台竟还残留着未燃尽的黑蜡。'],
  passage: ['前方的甬道塌了一半，只剩一条湿滑的窄缝通向更深处。', '一段向下的螺旋石阶，台阶上长满青苔，深处传来滴水声。', '地下暗河横在面前，几根朽木搭成了一座摇摇欲坠的便桥。'],
};
const ROOM_OPTS = {
  trap: ['拆阱', '绕行', '撤离'], chest: ['撬锁', '砸开', '撤离'], guard: ['战斗', '潜行', '撤离'],
  altar: ['祈告', '撬取祭品', '撤离'], passage: ['前进', '撤离'], boss: ['战斗', '撤离'],
};
const ROOM_NAME = { trap: '机关走廊', chest: '藏宝暗室', guard: '守卫墓室', altar: '异教祭坛', passage: '幽深甬道', boss: '王陵主墓' };

const DV = {
  // ------------------------------------------------------------ entry point: 探索 [选项]
  cmdExplore(p, arg) {
    const w = this.w; const q = (arg || '').trim();
    if (p.delve && p.delve.sid !== p.sid) p.delve = null;
    if (p.delve) {
      if (!q) return this.delveShow(p);
      return this.delveChoose(p, q);
    }
    if (p.sid == null || !w.st.ruins[p.sid]) return this.msg(p.uid, 'err', '这里没有可以探索的遗迹。');
    if (p.leader && this.players.get(p.leader)?.x === p.x && this.players.get(p.leader)?.y === p.y) return this.msg(p.uid, 'err', '由队长决定是否深入遗迹。（或先“离队”）');
    return this.delveStart(p);
  },
  cmdRetreat(p) {
    if (p.delve && p.delve.sid !== p.sid) p.delve = null;
    if (!p.delve) return this.msg(p.uid, 'err', '你并不在遗迹深处。');
    if (p.delve.lock) return this.msg(p.uid, 'err', '刀兵相接之际，哪有退路！');
    this.delveExit(p, 'retreat');
  },

  delveStart(p) {
    const w = this.w; const R = w.st.ruins[p.sid]; const sid = p.sid;
    p.delveCd = p.delveCd || {};
    for (const k of Object.keys(p.delveCd)) if (p.delveCd[k] <= w.st.time) delete p.delveCd[k];
    if (p.delveCd[sid]) {
      const h = Math.ceil((p.delveCd[sid] - w.st.time) / 60);
      return this.msg(p.uid, 'err', `你刚从这座遗迹里出来，里面塌落的通道和惊动的东西还没安顿下来。（约${h}个时辰后可再深入；也可以先去别处的遗迹）`);
    }
    if (p.hp < 30) return this.msg(p.uid, 'err', '你伤得太重了，这副样子下古墓无异于送死。（至少需30点生命）');
    if (p.fatigue > 85) return this.msg(p.uid, 'err', '你累得眼皮打架，先歇一歇再下去吧。');
    let light = null; let how;
    if (p.sightUntil > w.st.time) { light = 'sight'; how = '夜视魔药的药力让你的瞳孔在黑暗中幽幽发亮，你不需要火把。'; }
    else if (p.items.includes('torch')) { p.items.splice(p.items.indexOf('torch'), 1); light = 'torch'; how = '你点燃一支火把，火光在石壁上跳动。'; }
    else how = '你没有火把，只能摸黑前进。（没有照明，所有检定-3；火把可在杂货店买或用木材“制作”）';
    const max = clamp(2 + (R.danger || 1), 3, 5);
    p.delve = { sid, depth: 1, max, gold: 0, relics: [], items: [], light, room: null, lock: false };
    const party = this.party(p);
    const others = party.filter((m) => m !== p);
    for (const m of others) this.msg(m.uid, 'sys', `你跟随队长${p.name}走进了${w.sName(sid)}的黑暗深处。`);
    this.msg(p.uid, 'narr', `${how}\n你${others.length ? `带着${others.map((m) => m.name).join('、')}` : ''}走进了${w.sName(sid)}。这座遗迹向下共有${max}层，越往深处越凶险，宝物也越丰厚。每一层都要你做出抉择——随时可以“撤离”，带着已到手的战利品离开。`);
    p.delve.room = this.delveRoom(p);
    this.delveShow(p);
  },

  delveLightBonus(d) { return d.light === 'sight' ? 2 : d.light ? 0 : -3; },

  delveRoom(p) {
    const d = p.delve; const R = this.w.st.ruins[d.sid] || { danger: 1 }; const danger = R.danger || 1;
    if (d.depth >= d.max) {
      const isBlight = !!(this.w.st.arc && this.w.st.arc.kind === 'blight' && this.w.st.arc.src === d.sid);
      const bossDef = isBlight
        ? { name: '枯萎之源·古王亡魂', undead: true, big: true, dmg: 1.45, poison: 0.3 }
        : { ...pick(BOSSES[clamp(danger, 1, 3)]) };
      const name = bossDef.name;
      const txt = isBlight
        ? `黑雾从裂开的地缝里疯狂涌出，整座主墓石壁渗满腐液！${name}手持残破王剑立在祭坛中央，四周草木化灰的源头正是它！`
        : `最深处的墓室里，一口石棺的盖子缓缓滑开——${name}提着锈剑站了起来，眼窝里燃着幽蓝的鬼火。它身后的石台上，堆着失落王朝的陪葬珍宝。`;
      return { type: 'boss', boss: name, bossDef, text: txt, opts: ROOM_OPTS.boss };
    }
    const bag = [['trap', 22], ['chest', 24], ['guard', 24], ['altar', 14], ['passage', 16]];
    let r = Math.random() * 100; let type = 'passage';
    for (const [k, wt] of bag) { if (r < wt) { type = k; break; } r -= wt; }
    const room = { type, text: pick(ROOM_TEXT[type]), opts: ROOM_OPTS[type] };
    if (type === 'guard') {
      const foes = GUARD_FOES.filter((f) => danger >= (f.minDanger || 1));
      room.foe = { ...pick(foes) };
      room.text = room.text.replace('{foe}', room.foe.name);
    }
    return room;
  },

  delveSummary(p) {
    const d = p.delve; if (!d) return null;
    const r = d.room || { type: 'wait', text: '', opts: [] };
    return {
      place: this.w.sName(d.sid), depth: d.depth, max: d.max, room: ROOM_NAME[r.type] || '……', text: r.text, opts: d.lock ? [] : r.opts,
      gold: D.money(d.gold), relics: d.relics.length, items: d.items.map((k) => D.ITEMS[k]?.name).filter(Boolean),
      light: d.light === 'sight' ? '夜视' : d.light ? '火把' : '摸黑', lock: !!d.lock,
    };
  },
  delveShow(p) {
    const d = p.delve; if (!d || !d.room) return;
    const uids = this.party(p).map((m) => m.uid);
    const loot = `行囊：${D.money(d.gold)}${d.relics.length ? `，古物${d.relics.length}件` : ''}${d.items.length ? `，${d.items.map((k) => D.ITEMS[k].name).join('、')}` : ''}`;
    for (const u of uids) this.msg(u, 'event', `🕯 【第${d.depth}/${d.max}层·${ROOM_NAME[d.room.type]}】${d.room.text}\n（${loot}）`);
    this.msg(p.uid, 'sys', `你要怎么做？${d.room.opts.join(' / ')}　（点击按钮或输入“探索 ${d.room.opts[0]}”）`);
    this.sendState(p);
  },

  // take gold out of the ruin's remaining treasure (never below a few scattered coins)
  delveGold(R, want) {
    const g = Math.max(irand(1, 4), Math.min(Math.round(want), Math.round(R.treasure)));
    R.treasure = Math.max(0, R.treasure - g);
    return g;
  },

  delveChoose(p, q) {
    const w = this.w; const d = p.delve; const room = d.room;
    if (d.lock) return this.msg(p.uid, 'err', '战斗还没有结束！');
    const now = Date.now();
    if (p._delveAt && now - p._delveAt < 1200) return this.msg(p.uid, 'err', '别急，一步一步来。');
    const opt = room.opts.find((o) => o === q) || room.opts.find((o) => q.includes(o) || o.includes(q));
    if (!opt) return this.msg(p.uid, 'err', `这里可以：${room.opts.join(' / ')}`);
    if (opt === '撤离') return this.delveExit(p, 'retreat');
    p._delveAt = now;
    const R = w.st.ruins[d.sid] || { treasure: 0, danger: 1 }; const danger = R.danger || 1;
    const L = this.delveLightBonus(d); const dep = d.depth;
    const party = this.party(p); const uids = party.map((m) => m.uid);
    const hasHunter = party.some((m) => m.bg === 'hunter');
    const hasPeddler = party.some((m) => m.bg === 'peddler');
    const say = (k, t) => { for (const u of uids) this.msg(u, k, t); };
    const hurt = (m, dmg, why) => {
      m.hp -= dmg;
      if (m.hp <= 0) { this.knockout(m, why, null, 'accident'); return true; }
      return false;
    };
    switch (room.type) {
      case 'trap': {
        if (opt === '拆阱') {
          const c = this.check(p, p.skills.survival + L + (d.light === 'torch' ? 2 : 0) + (hasHunter ? 2 : 0), 11 + 2 * dep, '拆除机关');
          say('dice', c.line); this.gainXp(p, 'survival', 4);
          if (c.ok) {
            let t = '你屏住呼吸，用匕首尖挑断了绊索，机关咔哒一声卡死了。';
            if (Math.random() < 0.4) { const g = this.delveGold(R, irand(3, 10)); d.gold += g; t += `机关里的铜件和前人遗落的钱币值${D.money(g)}。`; }
            say('good', t);
          } else {
            const dmg = Math.round((irand(6, 12) + dep * 3) * (c.nat === 1 ? 1.5 : 1));
            say('bad', `${c.nat === 1 ? '你手一抖——' : ''}咔！暗孔里射出一排锈箭，你躲闪不及。（生命-${dmg}）`);
            if (hurt(p, dmg, '毒箭射穿了你的身体，你倒在了冰冷的石板上')) return;
          }
        } else {
          for (const m of party) m.fatigue = Math.min(100, m.fatigue + 12);
          let t = '你们贴着墙根，从坍塌的侧廊绕了一大圈。（疲劳+12）';
          if (Math.random() < 0.35) { const dmg = irand(2, 6); p.hp -= dmg; t += `途中被碎石划伤了。（生命-${dmg}）`; }
          say('sys', t);
          if (p.hp <= 0) { this.knockout(p, '你在黑暗中摔下了断崖', null, 'accident'); return; }
        }
        return this.delveAdvance(p);
      }
      case 'chest': {
        const want = irand(10, 22) * (1 + 0.5 * dep) * (0.7 + 0.3 * danger) * (hasPeddler ? 1.15 : 1);
        if (opt === '撬锁') {
          const c = this.check(p, Math.max(p.skills.survival, p.skills.trade) + L, 12 + dep, '撬锁');
          say('dice', c.line); this.gainXp(p, 'survival', 3);
          if (c.ok) {
            const g = this.delveGold(R, want * (c.nat === 20 ? 2 : 1)); d.gold += g;
            let t = `锁舌“咔”地弹开——箱子里是${D.money(g)}的古钱${c.nat === 20 ? '，成色极佳！' : '。'}`;
            if (Math.random() < 0.3) { const v = irand(30, 60 + 30 * dep); const name = pick(RELICS); d.relics.push({ name, value: v }); t += `底下还压着一件${name}（约值${D.money(v)}）。`; }
            say('good', t);
          } else {
            const dmg = irand(4, 8);
            let t = `锁芯里弹出一根毒针，扎进了你的手指！（生命-${dmg}）锁也彻底卡死了。`;
            const ap = this.antiPoison ? this.antiPoison(p) : 0;
            if (!p.sick && Math.random() < 0.4 * (1 - ap)) { p.sick = { until: w.st.time + irand(1, 2) * D.MIN_PER_DAY, kind: 'poison' }; t += '伤口迅速发黑——你中毒了！'; }
            say('bad', t);
            if (hurt(p, dmg, '毒性发作，你抽搐着倒下')) return;
          }
          return this.delveAdvance(p);
        }
        const c = this.check(p, p.skills.combat + L, 10 + dep, '砸开箱子');
        say('dice', c.line);
        if (c.ok) {
          const g = this.delveGold(R, want * 0.7); d.gold += g;
          say('good', `你抡起兵器几下砸烂了箱盖，有些东西摔碎了，但你还是捡出了${D.money(g)}。`);
          return this.delveAdvance(p);
        }
        say('danger', '砰砰的砸击声在墓道里回荡——黑暗深处有东西被惊醒了！');
        return this.delveFight(p, { name: '被惊醒的守墓骸骨', undead: true }, 1, 'chest');
      }
      case 'guard': {
        if (opt === '战斗') return this.delveFight(p, room.foe, 1, 'guard');
        const armorFlee = p.equip.armor ? (D.ITEMS[p.equip.armor]?.fleeBonus || 0) : 0;
        const cloakFlee = p.equip.cloak ? (D.ITEMS[p.equip.cloak]?.fleeBonus || 0) : 0;
        let smokeBonus = 0;
        if (p.smoke > 0) {
          smokeBonus = 5;
          p.smoke = 0;
          say('sys', `${p.name}掷出浓烟丸，借着弥漫的烟幕悄然贴墙潜行！（本次潜行+5）`);
        }
        const flee = (this.race(p).flee || 0) + armorFlee + cloakFlee + (this.fortuneFlee ? this.fortuneFlee(p) : 0) + smokeBonus;
        const c = this.check(p, p.skills.survival + flee + L + (hasHunter ? 2 : 0) - (party.length - 1), 12 + dep, '潜行');
        say('dice', c.line); this.gainXp(p, 'survival', 3);
        if (c.ok) {
          let t = `你们贴着阴影从${room.foe.name}身后溜了过去，它毫无察觉。`;
          if (c.nat === 20) { const g = this.delveGold(R, irand(8, 20)); d.gold += g; t += `你甚至顺手摸走了它守着的${D.money(g)}！`; }
          say('good', t);
          return this.delveAdvance(p);
        }
        say('danger', `${c.nat === 1 ? '你踢翻了一只陶罐，' : ''}${room.foe.name}发现了你们！`);
        return this.delveFight(p, room.foe, c.nat === 1 ? 0.75 : 0.85, 'guard');
      }
      case 'altar': {
        if (opt === '祈告') {
          const a = this.d20(p);
          say('dice', `🎲 祭坛祈告：${a.nat}${a.lucky ? '（好运：重掷了1点）' : ''}`);
          this.addHeresy(p, 3);
          if (a.nat >= 15) {
            p.blessUntil = w.st.time + 12 * 60; p.hp = Math.min(this.maxHp(p), p.hp + 10);
            say('good', '一阵暖意从石像脚下升起，火光仿佛亮了一分——你感到有什么在庇佑着你。（12个时辰内战斗掷骰+1，生命+10；教会若知道你向异神祷告可不会高兴）');
          } else if (a.nat <= 3) {
            const dmg = irand(6, 12); for (const m of party) m.fatigue = Math.min(100, m.fatigue + 15);
            say('bad', `石像的眼窝里渗出黑水，一股刺骨的寒意钻进你的骨头。（生命-${dmg}，疲劳+15）`);
            if (hurt(p, dmg, '寒意攫住了你的心脏')) return;
          } else say('sys', '石像沉默无言，只有烛泪在黑暗里凝固。');
          return this.delveAdvance(p);
        }
        const k = pick(OCCULT); d.items.push(k); this.addHeresy(p, 8);
        let t = `你从供盘下摸出了一件${D.ITEMS[k].name}。（拿异教供品是教会眼中的重罪——异端嫌疑上升）`;
        let dmg = 0;
        if (Math.random() < 0.3) { dmg = irand(8, 16); t += `\n就在你伸手的一刹那，一股阴风扑面而来，你胸口一窒。（生命-${dmg}）`; }
        say(dmg ? 'bad' : 'good', t);
        if (dmg && hurt(p, dmg, '阴风卷走了你最后一口气')) return;
        return this.delveAdvance(p);
      }
      case 'passage': {
        const c = this.check(p, p.skills.survival + L, 9 + dep, '探路');
        say('dice', c.line); this.gainXp(p, 'survival', 2);
        if (c.ok) {
          let t = '你找到了落脚点，稳稳地通过了。';
          if (Math.random() < 0.3) { const g = this.delveGold(R, irand(2, 8)); d.gold += g; t += `石缝里卡着几枚古钱（${D.money(g)}）。`; }
          say('good', t);
        } else {
          const dmg = irand(3, 8); for (const m of party) m.fatigue = Math.min(100, m.fatigue + 10);
          say('bad', `你脚下一滑，磕磕绊绊摸索了好久才找到路。（生命-${dmg}，疲劳+10）`);
          if (hurt(p, dmg, '你跌进了暗河')) return;
        }
        return this.delveAdvance(p);
      }
      case 'boss': {
        const str = danger * 5 + 8 + d.max * 2;
        const bDef = room.bossDef || { name: room.boss, undead: true, dmg: 1.2 };
        return this.delveFight(p, { ...bDef, str }, 1, 'boss');
      }
      default: return this.delveShow(p);
    }
  },

  delveFight(p, foeDef, mod, why) {
    const d = p.delve; const w = this.w; const R = w.st.ruins[d.sid] || { danger: 1 }; const danger = R.danger || 1;
    const str = foeDef.str || (3 + danger * 3 + d.depth * 2);
    const foe = { id: 'tmp', kind: 'delve', name: foeDef.name, beast: !!foeDef.beast, big: !!foeDef.big, undead: !!foeDef.undead, dmg: foeDef.dmg || 1, poison: foeDef.poison || 0, str, hp: str, near: d.sid, tmp: true, x: p.x, y: p.y };
    d.lock = true; d.room = { ...d.room, opts: [] };
    const res = this.fight(p, 'monster', foe, mod); // temporary foe: never enters the world simulation
    const party = this.party(p);
    setTimeout(() => {
      if (p.delve !== d || p.dead) return;
      d.lock = false;
      if (!res.win) { this.delveFail(p, `你们不敌${foe.name}，只能丢下行囊，拖着伤躯拼命逃出了遗迹。`); this.sendState(p); return; }
      if (why === 'boss') return this.delveBossWin(p, foe, res.slain, party);
      if (why === 'guard' && Math.random() < 0.5) { const g = this.delveGold(R, irand(5, 14) * (1 + 0.3 * d.depth)); d.gold += g; this.msg(p.uid, 'good', `你在${foe.name}的残骸间翻出了${D.money(g)}。`); }
      this.delveAdvance(p);
    }, res.delay + 150);
  },

  delveBossWin(p, foe, slain, party) {
    const w = this.w; const d = p.delve; const R = w.st.ruins[d.sid] || { treasure: 0, danger: 1 }; const danger = R.danger || 1;
    const names = party.map((m) => m.name).join('、'); const place = w.sName(d.sid);
    const lines = [];
    const hoard = Math.round(irand(25, 50) * danger * (slain ? 1 : 0.5)) + this.delveGold(R, R.treasure * (slain ? 0.4 : 0.2));
    d.gold += hoard;
    if (slain) {
      const relic = { name: pick(BOSS_RELICS), value: irand(80, 160 + 60 * danger) }; d.relics.push(relic);
      lines.push(`${foe.name}化作一地枯骨！你们在陪葬的石台上搜出了${D.money(hoard)}的金银，还有一件${relic.name}（约值${D.money(relic.value)}）。`);
      if (Math.random() < 0.35) { const k = pick(TIER4); d.items.push(k); lines.push(`石棺里静静躺着一件【${D.ITEMS[k].name}】——${this.itemDesc(D.ITEMS[k])}。这是只有古墓里才找得到的好东西！`); }
      if (Math.random() < 0.2) { const k = pick(OCCULT); d.items.push(k); lines.push(`角落的陶罐里还封着一件${D.ITEMS[k].name}。`); }
      w.chronicle(`${names}深入${place}古墓最深处，击败了${foe.name}，带回了${relic.name}！`, 3);
      w.rumor(`听说${names}从${place}的古墓底下活着爬了出来，还背回了一大袋陪葬珍宝！`, d.sid, 3, { tag: 'ruin' });
      this.sing(names, 'delve', d.sid, relic.name);
      if (w.st.arc && w.st.arc.kind === 'blight' && w.st.arc.src === d.sid && w.blightStrike) {
        const bs = w.blightStrike(d.sid, names);
        if (bs) {
          d.gold += bs.bonus * party.length;
          const ns = w.nearestSettlement(p.x, p.y, (s) => w.st.settlements[s.id]);
          for (const m of party) if (ns) this.repS(m, ns.s.id, 15);
          if (bs.ended) {
            lines.push(`【枯萎平定】灾源彻底覆灭！黑雾散尽，枯土重青，周边诸镇重赏每人 ${D.money(bs.bonus)}！`);
            this.sing(names, 'blight', d.sid, '枯萎之源');
          } else {
            lines.push(`【重创灾源】黑雾骤然收缩，外围枯土退去大半！诸镇酬谢每人 ${D.money(bs.bonus)}（再破一次墓底灾源即可彻底荡平）。`);
          }
        }
      }
      if (this.maybeDropMap) this.maybeDropMap(p, 0.12, '石棺暗格里');
    } else {
      lines.push(`${foe.name}负伤退回了石棺的阴影里。你们不敢恋战，匆匆搜刮了墓室一角，得了${D.money(hoard)}。`);
    }
    if (this.sysHook) for (const m of party) this.sysHook(m, 'delve', 1);
    for (const m of party) this.msg(m.uid, 'good', lines.join('\n'));
    this.delveExit(p, 'boss');
  },

  delveAdvance(p) {
    const d = p.delve; if (!d) return;
    const party = this.party(p);
    const stepFatigue = party.some((m) => m.bg === 'novice') ? 3 : 5;
    for (const m of party) { m.fatigue = Math.min(100, m.fatigue + stepFatigue); if (this.sysHook) this.sysHook(m, 'delve', 1); }
    d.depth++;
    if (d.depth > d.max) return this.delveExit(p, 'boss');
    d.room = this.delveRoom(p);
    this.delveShow(p);
  },

  // bank the loot: gold split among the party present, relics and items go to the leader
  delveExit(p, how) {
    const w = this.w; const d = p.delve; if (!d) return;
    p.delve = null;
    p.delveCd = p.delveCd || {}; p.delveCd[d.sid] = w.st.time + DELVE_CD_DAYS * D.MIN_PER_DAY;
    const party = this.party(p);
    const share = D.r2(d.gold / party.length);
    for (const m of party) { m.gold = D.r2(m.gold + share); if (m !== p) { m.delveCd = m.delveCd || {}; m.delveCd[d.sid] = p.delveCd[d.sid]; } }
    for (const r of d.relics) p.relics.push(r);
    for (const k of d.items) p.items.push(k);
    this.gainXp(p, 'survival', 3 + d.depth * 2);
    const got = [d.gold > 0 ? `${D.money(d.gold)}${party.length > 1 ? `（每人分得${D.money(share)}）` : ''}` : '', d.relics.length ? `古物${d.relics.map((r) => r.name).join('、')}` : '', d.items.length ? d.items.map((k) => D.ITEMS[k].name).join('、') : ''].filter(Boolean).join('，');
    const head = how === 'boss' ? '你们循着来路爬出了遗迹，重见天日。' : how === 'leave' ? '你趁着夜色离开了遗迹。' : '你判断再往下太过凶险，带着战利品原路撤了出来。';
    for (const m of party) { this.msg(m.uid, got ? 'good' : 'sys', `${head}${got ? `这一趟带出了：${got}。` : '这一趟空手而归。'}（古物可到城镇卖给商人）`); if (m !== p) this.sendState(m); }
    this.sendState(p);
  },

  delveFail(p, text) {
    const w = this.w; const d = p.delve; if (!d) return;
    p.delve = null;
    p.delveCd = p.delveCd || {}; p.delveCd[d.sid] = w.st.time + DELVE_CD_DAYS * D.MIN_PER_DAY;
    const R = w.st.ruins[d.sid]; const keep = Math.floor(d.gold / 2);
    if (R) R.treasure = Math.min(500, R.treasure + (d.gold - keep));
    p.gold = D.r2(p.gold + keep);
    const lost = [d.relics.length ? `${d.relics.length}件古物` : '', d.items.length ? d.items.map((k) => D.ITEMS[k].name).join('、') : ''].filter(Boolean).join('和');
    this.msg(p.uid, 'bad', `${text}${keep ? `慌乱中只攥住了${D.money(keep)}` : ''}${lost ? `，${lost}都丢在了黑暗里` : ''}。`);
  },

  // called from knockout: everything carried in the ruin is lost
  delveDrop(p) {
    const d = p.delve; if (!d) return;
    p.delve = null;
    p.delveCd = p.delveCd || {}; p.delveCd[d.sid] = this.w.st.time + DELVE_CD_DAYS * D.MIN_PER_DAY;
    const R = this.w.st.ruins[d.sid]; if (R) R.treasure = Math.min(500, R.treasure + d.gold);
    if (d.gold || d.relics.length || d.items.length) this.msg(p.uid, 'bad', '你在遗迹里搜刮到的东西，全都散落在了黑暗之中……');
  },

  // ------------------------------------------------------------ heresy & the church
  addHeresy(p, n) {
    const mul = p.equip && p.equip.relic ? D.ITEMS[p.equip.relic]?.heresyMul : null;
    if (n > 0 && mul) n = Math.max(1, Math.round(n * mul));
    const before = p.heresy || 0;
    p.heresy = clamp(before + n, 0, 100);
    if (before < 20 && p.heresy >= 20) this.msg(p.uid, 'bad', '你隐约觉得村里的神父看你的眼神不太对劲了。（异端嫌疑：在有教堂的地方祈祷、施舍可以洗刷）');
    if (before < 40 && p.heresy >= 40) this.msg(p.uid, 'danger', '⚠ 关于你摆弄禁忌之物的流言已经传进了教士们的耳朵。再进有教堂的城镇，恐怕会被拦下盘问！');
  },
  checkInquisition(p) {
    const w = this.w; if ((p.heresy || 0) < 40 || p.sid == null) return;
    const S = this.S(p); if (!S) return;
    const church = w.sGeo(p.sid).type === 'monastery' || S.npcs.some((n) => w.st.npcs[n]?.role === 'priest');
    if (!church || p._inqDay === w.day) return;
    if (Math.random() >= clamp((p.heresy - 30) / 60, 0.15, 0.9)) return;
    p._inqDay = w.day;
    const dc = 10 + Math.round(p.heresy / 6);
    this.msg(p.uid, 'danger', `一名披着黑袍的教士在${w.sName(p.sid)}的路口拦住了你：“有人看见你摆弄异端的药草与符石……跟我去圣堂，把话说清楚。”`);
    const c = this.check(p, p.skills.speech * 2, dc, '教会盘问');
    this.msg(p.uid, 'dice', c.line); this.gainXp(p, 'speech', 3);
    if (c.ok) {
      p.heresy = Math.max(0, p.heresy - 5);
      return this.msg(p.uid, 'sys', c.nat === 20 ? '你不但对答如流，还当众背诵了整段圣训，教士反倒向你道了歉。' : '你对答如流，还当场背了一段经文。教士狐疑地打量你半天，终于放你走了。');
    }
    const fine = D.r2(Math.min(p.gold, p.heresy * 1.5));
    p.gold = D.r2(p.gold - fine); S.wealth += fine;
    p.heresy = Math.max(0, p.heresy - 20); this.repS(p, p.sid, -5);
    if (c.nat === 1) {
      this.startBusy(p, 'rest', '羁押', 2, { inn: false });
      return this.msg(p.uid, 'danger', `你越描越黑，被关进圣堂地窖跪着忏悔了两个时辰，还被罚没了${D.money(fine)}作赎罪捐。（声望下降，异端嫌疑-20）`);
    }
    this.msg(p.uid, 'bad', `教士罚你缴纳${D.money(fine)}赎罪捐，当众在你额头上抹了圣油，才放你离开。（声望下降，异端嫌疑-20）`);
  },

  // ------------------------------------------------------------ occult consumables (called from cmdUse)
  useOccult(p, k) {
    const w = this.w; const it = D.ITEMS[k];
    if (!it || !(it.elixir || it.talisman || it.occultScroll)) return false;
    const idx = p.items.indexOf(k);
    if (idx < 0) { this.msg(p.uid, 'err', `你背包里没有${it.name}。`); return true; }
    p.items.splice(idx, 1);
    if (it.elixir === 'sight') {
      p.sightUntil = w.st.time + 12 * 60;
      this.msg(p.uid, 'good', '你捏着鼻子灌下腥苦的夜视魔药，眼前的黑暗渐渐褪成了灰色。（12个时辰内深入遗迹无需火把，所有探索检定+2）');
    } else if (it.elixir === 'fury') {
      p.furyUntil = w.st.time + 6 * 60; const heal = 15; p.hp = Math.min(this.maxHp(p), p.hp + heal);
      this.msg(p.uid, 'good', `苦涩的药汁烧过喉咙，你的心脏擂鼓般狂跳，伤口竟不觉得疼了。（6个时辰内战斗掷骰+2，生命+${heal}）`);
    } else if (it.talisman) {
      p.ward = 1; this.addHeresy(p, 4);
      this.msg(p.uid, 'good', '你把古符护石贴身挂在胸前，石头上的刻痕微微发烫。（下一次濒死时它会替你挡下死神，随后碎裂）');
    } else if (it.occultScroll) {
      const found = [];
      for (const rid of Object.keys(w.st.ruins)) {
        const s = w.sGeo(+rid); if (!s) continue; const R = w.st.ruins[rid];
        this.reveal(p, s.x, s.y, 2);
        found.push(`${s.name}（${R.treasure > 250 ? '宝气冲天' : R.treasure > 120 ? '尚有余财' : '几近搬空'}，${['', '凶险一般', '颇为凶险', '九死一生'][clamp(R.danger || 1, 1, 3)]}）`);
      }
      this.sendFog(p); this.gainXp(p, 'survival', 10); this.addHeresy(p, 10);
      this.msg(p.uid, 'event', `你借着烛火辨读禁忌秘卷上扭曲的古文，一幅幅失落王朝陵墓的方位在脑中浮现……（地图上已标出所有古遗迹，异端嫌疑大增）\n${found.join('\n')}`);
    }
    return true;
  },

  // ------------------------------------------------------------ bone divination: 占卜
  cmdDivine(p) {
    const w = this.w;
    if (p._divineDay === w.day) return this.msg(p.uid, 'err', '今天已经占卜过了——骨片不会对同一个人说两次话。');
    if ((p.goods.herbs || 0) < 1) return this.msg(p.uid, 'err', '骨卜需要焚烧1份草药作引。（可在野外“采集”或市场购买）');
    p.goods.herbs--; p._divineDay = w.day;
    this.addHeresy(p, 2);
    const c = this.check(p, p.skills.survival + Math.floor(p.skills.speech / 2), 12, '骨卜');
    this.msg(p.uid, 'dice', c.line);
    if (c.nat === 1) {
      this.addHeresy(p, 5); p.fatigue = Math.min(100, p.fatigue + 10);
      return this.msg(p.uid, 'bad', '火中的骨片啪地炸裂，一道裂纹笔直指向你的心口——大凶之兆！你心神不宁了好一阵。（疲劳+10）');
    }
    if (!c.ok) return this.msg(p.uid, 'sys', '草烟缭绕，骨片上的裂纹杂乱无章，你什么也没看出来。');
    const lines = ['你把药草投进火里，在青烟中灼烤一块羊肩胛骨，细看骨上的裂纹——'];
    const dist = (o) => Math.max(Math.abs(o.x - p.x), Math.abs(o.y - p.y));
    const m = Object.values(w.st.monsters).filter((o) => dist(o) <= 10).sort((a, b) => dist(a) - dist(b))[0];
    if (m) lines.push(`· 裂纹指向${w.dirName(p.x, p.y, m.x, m.y)}方约${dist(m)}里格：那里有${m.name}出没。`);
    const g = Object.values(w.st.gangs).filter((o) => dist(o) <= 10).sort((a, b) => dist(a) - dist(b))[0];
    if (g) lines.push(`· ${w.dirName(p.x, p.y, g.x, g.y)}方约${dist(g)}里格有一伙约${g.men}人的强盗（${g.name}）。`);
    const ruins = Object.keys(w.st.ruins).map((rid) => ({ s: w.sGeo(+rid), R: w.st.ruins[rid] })).filter((o) => o.s).sort((a, b) => dist(a.s) - dist(b.s));
    if (ruins[0]) {
      const { s, R } = ruins[0]; this.reveal(p, s.x, s.y, 1); this.sendFog(p);
      lines.push(`· 最近的古遗迹是${w.dirName(p.x, p.y, s.x, s.y)}方的${s.name}（约${dist(s)}里格），${R.treasure > 250 ? '骨纹灼亮，地底宝气冲天' : R.treasure > 120 ? '骨纹微明，尚有余财' : '骨纹暗淡，怕是已被搬得差不多了'}。`);
    }
    if (lines.length === 1) lines.push('· 方圆十里格内一片平静，没有凶兆。');
    if (c.nat === 20) { p.blessUntil = w.st.time + 12 * 60; lines.push('骨片最后裂成了一个完美的圆环——大吉！（12个时辰内战斗掷骰+1）'); }
    lines.push('（占卜是教会明令禁止的异术，异端嫌疑略增）');
    this.msg(p.uid, 'event', lines.join('\n'));
  },

  // ------------------------------------------------------------ tavern bards
  sing(hero, kind, sid, extra = '') {
    const w = this.w; const place = sid != null ? w.sName(sid) : '荒野';
    const b = this.nar.balladVerse(hero, kind, place, extra);
    const e = w.addBallad({ hero, title: b.title, verse: b.verse, sid, place, kind });
    if (e && this.nar.enabled) this.nar.balladLLM(hero, kind, place, extra).then((v) => { if (v) e.verse = v; }).catch(() => {});
    return e;
  },
  cmdBallads(p) {
    const w = this.w; const S = this.S(p);
    if (!S || !S.npcs.some((n) => w.st.npcs[n]?.role === 'innkeeper')) return this.msg(p.uid, 'err', '得去有酒馆的地方，才听得到吟游诗人弹唱。');
    const list = (w.st.ballads || []).slice(-6).reverse();
    const lines = ['🎵 酒馆角落里，一个吟游诗人拨响了鲁特琴……'];
    if (!list.length) lines.push('他唱的都是些老掉牙的情歌——这片大陆上，还没有哪位冒险者的事迹值得谱成新曲。也许下一首就是唱你的。');
    for (const b of list) lines.push(`《${b.title || '无名小调'}》（${b.date}·${b.place}）\n　${b.verse}`);
    if (p._balladDay !== w.day && p.gold >= 1) {
      p._balladDay = w.day; p.gold = D.r2(p.gold - 1); S.wealth += 1; p.fatigue = Math.max(0, p.fatigue - 5);
      lines.push('你往诗人的帽子里丢了1枚银币，听得心里畅快了不少。（疲劳-5）');
    }
    this.msg(p.uid, 'narr', lines.join('\n'));
  },
};

module.exports = { delve: DV, GUARD_FOES, BOSSES, TIER4, OCCULT };
