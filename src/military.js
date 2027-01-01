'use strict';
// Military service: enlisting in a faction's army or garrison, taking part in battles and sieges,
// merit, promotion and knighthood. Mixed into Game.prototype.
const D = require('./data');
const { clamp } = require('./sim');

const rand = (a, b) => a + Math.random() * (b - a);
const irand = (a, b) => Math.floor(rand(a, b + 1));
const pick = (a) => a[Math.floor(Math.random() * a.length)];

const RANKS = [
  { name: '新兵', merit: 0, pay: 5 },
  { name: '老兵', merit: 30, pay: 7 },
  { name: '什长', merit: 80, pay: 10 },
  { name: '百夫长', merit: 180, pay: 15 },
  { name: '骑士', merit: 350, pay: 24 },
];
const DESERT_DAYS = 15; // leaving an army at war before this many days counts as desertion

const M = {
  // ------------------------------------------------------------ helpers
  merit(p, fid = p.service && p.service.fid) { return (p.meritBy && p.meritBy[fid]) || 0; },
  rankIdx(p, fid = p.service && p.service.fid) {
    if (p.title && p.knightOf === fid) return 4;
    const m = this.merit(p, fid); let r = 0;
    for (let i = 0; i < 4; i++) if (m >= RANKS[i].merit) r = i;
    return r;
  },
  pay(p) { const r = this.rankIdx(p); return Math.round(RANKS[r].pay * (p.service && p.service.kind === 'garrison' ? 0.7 : 1)); },
  soldiersOf(aid) {
    const a = this.w.st.armies[aid]; if (!a) return [];
    return [...this.players.values()].filter((p) => !p.dead && p.service && p.service.kind === 'army' && p.service.army === aid && p.x === a.x && p.y === a.y && (!p.busy || p.busy.kind === 'rest'));
  },
  garrisonOf(sid) {
    return [...this.players.values()].filter((p) => !p.dead && p.service && p.service.kind === 'garrison' && p.service.sid === sid && p.sid === sid && (!p.busy || p.busy.kind === 'rest'));
  },
  armyBonus(a) { return this.soldiersOf(a.id).reduce((s, p) => s + this.power(p) / 4, 0); },
  garrisonBonus(sid) { return this.garrisonOf(sid).reduce((s, p) => s + this.power(p) / 4, 0); },
  // armorCut(p) lives in game.js (armor + helmet + shield, race-adjusted)
  wound(p, a, b) { const d = Math.round(rand(a, b) * this.armorCut(p)); p.hp -= d; return d; },

  addMerit(p, n) {
    const s = p.service; if (!s) return;
    const w = this.w; const before = this.rankIdx(p);
    p.meritBy = p.meritBy || {};
    p.meritBy[s.fid] = Math.round(((p.meritBy[s.fid] || 0) + n) * 10) / 10;
    const m = this.merit(p);
    if (before < 3) {
      const after = this.rankIdx(p);
      if (after > before) this.msg(p.uid, 'good', `你因作战勇敢被提拔为${RANKS[after].name}！军饷涨到每天${D.money(this.pay(p))}。`);
    } else if (before === 3 && m >= RANKS[4].merit) {
      const f = w.st.factions[s.fid]; const ruler = f && w.st.npcs[f.rulerId];
      p.title = `${f.name}骑士`; p.knightOf = s.fid; p.gold += 200;
      p.rep.f[s.fid] = clamp((p.rep.f[s.fid] || 0) + 25, -100, 100);
      const by = ruler ? `${w.rulerTitle(f, ruler.gender)}${ruler.name}` : '国君';
      this.seq([p.uid], [
        `一名传令官找到了你：“${by}要召见你。”`,
        `大帐里点着火把。${by}抽出长剑，轻轻落在你的肩头：“以${f.name}之名，我册封你为骑士。”`,
        `你成为了${p.title}！获得赏金${D.money(200)}，从此人们会称你为“${p.name}爵士”。`,
      ], 'good', 1500);
      w.chronicle(`${f.name}的${by}册封${p.name}为骑士。`, 3);
      w.rumor(`${p.name}因战功被册封为${f.name}的骑士。`, f.capital, 3);
    }
  },

  endService(p, reason, text) {
    const s = p.service; if (!s) return;
    p.service = null;
    if (p.busy && p.busy.kind === 'muster') p.busy = null;
    if (text) this.msg(p.uid, reason === 'honor' || reason === 'disband' ? 'good' : 'sys', text);
    this.sendState(p);
  },

  // ------------------------------------------------------------ commands
  cmdEnlist(p, arg) {
    const w = this.w;
    if (p.service) return this.msg(p.uid, 'err', '你已经在服役了。（输入“军务”查看）');
    if (p.sid == null) return this.msg(p.uid, 'err', '得去市镇、城市、城堡或王都找征兵官。');
    const S = this.S(p); const s = w.sGeo(p.sid);
    if (!S || ['village', 'monastery', 'ruin'].includes(s.type)) return this.msg(p.uid, 'err', '这里太小了，没有征兵官。去市镇、城市、城堡或王都吧。');
    const fid = S.owner; const f = w.st.factions[fid];
    if (!f || !f.alive) return this.msg(p.uid, 'err', '这里眼下没有人主事。');
    const age = this.age(p);
    if (age > this.race(p).old + 10) return this.msg(p.uid, 'err', '征兵官打量了你一眼：“老人家，回家抱孙子吧。”');
    if ((p.rep.f[fid] || 0) < -20) return this.msg(p.uid, 'err', `${f.name}的人信不过你。`);
    if (p.banned && p.banned[fid] > w.st.time) return this.msg(p.uid, 'err', '征兵官认出了你，把桌子一拍：“逃兵还敢回来？滚！”');
    if (p.escort) return this.msg(p.uid, 'err', '你还在护送商队。');
    const wars = Object.keys(f.wars).map((k) => w.fName(+k));
    const armies = Object.values(w.st.armies).filter((a) => a.faction === fid && a.state !== 'return');
    const mode = /随军|出征|army|军队/.test(arg) ? 'army' : /守城|守备|驻守|garrison/.test(arg) ? 'garrison' : null;
    const r0 = this.rankIdx(p, fid);
    if (!mode) {
      const lines = [`${f.name}的征兵官坐在一张油腻的木桌后面，抬眼看了看你。`];
      lines.push(wars.length ? `“我们正在和${wars.join('、')}打仗。${armies.length ? `大军已经出征，还缺人手。` : '大军还没集结好。'}”` : '“眼下太平，不过城里总得有人站岗。”');
      lines.push(`你在${f.name}的军功：${this.merit(p, fid)}（${RANKS[r0].name}）`);
      if (wars.length && armies.length) lines.push(`· 参军 随军 —— 加入出征的大军，跟着打仗、攻城。军饷每天${D.money(RANKS[r0].pay)}，战功升得快，也最容易送命。`);
      lines.push(`· 参军 守城 —— 留在${s.name}当守备兵，巡逻剿匪，被围时守城。军饷每天${D.money(RANKS[r0].pay * 0.7)}。`);
      lines.push(`（服役期间不能自由行动。战时入伍未满${DESERT_DAYS}天就“退伍”算作逃兵。）`);
      return this.msg(p.uid, 'sys', lines.join('\n'));
    }
    if (mode === 'army') {
      if (!wars.length) return this.msg(p.uid, 'err', '眼下没有战事，军队都在营里。可以“参军 守城”。');
      if (!armies.length) return this.msg(p.uid, 'err', '大军还没集结，征兵官让你过几天再来。可以先“参军 守城”。');
      const a = armies.sort((x, y) => Math.max(Math.abs(x.x - s.x), Math.abs(x.y - s.y)) - Math.max(Math.abs(y.x - s.x), Math.abs(y.y - s.y)))[0];
      const cmd = w.st.npcs[a.commander];
      p.service = { kind: 'army', fid, army: a.id, since: w.st.time };
      p.travel = null; p.leader = null;
      const d = Math.max(Math.abs(a.x - p.x), Math.abs(a.y - p.y));
      this.msg(p.uid, 'good', `你在${f.name}的征兵名册上按了手印，领到一件印着纹章的罩袍。征兵官说：“去找${cmd ? cmd.name : '将军'}的大军报到。”`);
      if (d === 0) this.msg(p.uid, 'sys', '大军就驻扎在城外，你当天就编进了队伍。（输入“军务”查看军情）');
      else { this.startBusy(p, 'muster', '赶赴大军', clamp(Math.round(d * 1.1), 2, 36), { army: a.id }); this.msg(p.uid, 'sys', `你跟着运粮车出发去追赶大军，大约要${clamp(Math.round(d * 1.1), 2, 36)}个时辰。`); }
      return;
    }
    p.service = { kind: 'garrison', fid, sid: p.sid, since: w.st.time };
    p.travel = null; p.leader = null;
    this.msg(p.uid, 'good', `你成了${s.name}的守备兵，领到一支长矛和一个床位。${wars.length ? '战事吃紧，随时可能要上城墙。' : '日子还算清闲：站岗、巡逻、偶尔出城剿匪。'}军饷每天${D.money(this.pay(p))}。`);
  },

  finishMuster(p, b) {
    const w = this.w; const a = w.st.armies[b.army];
    if (!p.service) return;
    if (!a || a.state === 'return') return this.endService(p, 'gone', '你赶到时，大军已经撤走了。军需官给了你几个铜板，把你打发了回去。');
    this.moveTo(p, w.tileIdx(a.x, a.y), true);
    const cmd = w.st.npcs[a.commander];
    this.msg(p.uid, 'sys', `你终于赶上了${w.fName(a.faction)}的大军。营地里炊烟四起，${cmd ? cmd.name : '将军'}的副官把你编进了一个步兵队。（输入“军务”查看军情）`);
  },

  cmdService(p) {
    const w = this.w; const s = p.service;
    if (!s) {
      const ms = Object.entries(p.meritBy || {}).filter(([, v]) => v > 0).map(([k, v]) => `${w.fName(+k)}：${v}`);
      return this.msg(p.uid, 'sys', `你没有在服役。${ms.length ? `\n过往军功：${ms.join('、')}` : ''}\n（到市镇、城市、城堡或王都输入“参军”）`);
    }
    const f = w.st.factions[s.fid]; const r = this.rankIdx(p); const m = this.merit(p);
    const days = Math.floor((w.st.time - s.since) / D.MIN_PER_DAY);
    const lines = [`【军务】${f ? f.name : ''} · ${s.kind === 'army' ? '随军' : '守备'} · ${RANKS[r].name}${p.title ? `（${p.title}）` : ''}`];
    lines.push(`军功 ${m}${r < 4 ? `（下一级 ${RANKS[r + 1].name} 需 ${RANKS[r + 1].merit}）` : ''}　军饷每天 ${D.money(this.pay(p))}　已服役 ${days} 天`);
    if (s.kind === 'army') {
      const a = w.st.armies[s.army];
      if (a) {
        const cmd = w.st.npcs[a.commander];
        const st = { march: `正向${a.target != null ? w.sName(a.target) : '前方'}进军`, siege: `正在围攻${a.target != null ? w.sName(a.target) : '敌城'}`, idle: '在营地待命', relief: `正赶往${a.target != null ? w.sName(a.target) : '前线'}解围`, return: '正在班师回朝' }[a.state] || a.state;
        lines.push(`统帅：${cmd ? cmd.name : '无名将领'}　兵力约${Math.round(a.size / 10) * 10}人　${st}`);
        lines.push(`敌人：${w.fName(a.enemy)}${w.atWar(a.faction, a.enemy) ? '' : '（已议和）'}`);
        if (a.state === 'siege' && a.target != null) { const T = w.st.settlements[a.target]; if (T && T.siege) lines.push(`围城进度：约${Math.min(99, Math.round(T.siege.prog))}%　城内守军约${Math.round(T.garrison)}人`); }
      } else if (p.busy && p.busy.kind === 'muster') lines.push('你正在赶去和大军会合。');
    } else {
      const T = w.st.settlements[s.sid];
      lines.push(`驻地：${w.sName(s.sid)}　守军约${T ? Math.round(T.garrison) : 0}人${T && T.siege ? `　⚠ 正被${w.fName(T.siege.by)}围攻（进度约${Math.round(T.siege.prog)}%）` : ''}`);
    }
    if (f) { const wars = Object.keys(f.wars).map((k) => w.fName(+k)); lines.push(wars.length ? `${f.name}正与${wars.join('、')}交战。` : `${f.name}眼下没有战事。`); }
    lines.push('（“退伍”可以离开军队）');
    this.msg(p.uid, 'sys', lines.join('\n'));
  },

  cmdDischarge(p) {
    const w = this.w; const s = p.service;
    if (!s) return this.msg(p.uid, 'err', '你没有在服役。');
    const f = w.st.factions[s.fid];
    const days = (w.st.time - s.since) / D.MIN_PER_DAY;
    const atWar = f && Object.keys(f.wars).length > 0;
    if (atWar && days < DESERT_DAYS && !(p.busy && p.busy.kind === 'muster')) {
      p.banned = p.banned || {}; p.banned[s.fid] = w.st.time + 60 * D.MIN_PER_DAY;
      p.rep.f[s.fid] = clamp((p.rep.f[s.fid] || 0) - 30, -100, 100);
      if (p.meritBy) p.meritBy[s.fid] = Math.floor((p.meritBy[s.fid] || 0) / 2);
      if (p.knightOf === s.fid) { p.title = null; p.knightOf = null; }
      this.endService(p, 'desert', `你趁夜色溜出了营地，扔掉了印着纹章的罩袍。从此你在${f.name}是个逃兵了——两个月内别想再入伍，人们也会对你指指点点。`);
      w.rumor(`${f.name}军中又跑了一个逃兵，叫${p.name}。`, f.capital, 1);
      return;
    }
    if (p.busy && p.busy.kind === 'muster') return this.endService(p, 'quit', '你改了主意，掉头回去了。征兵官骂骂咧咧地把你的名字划掉了。');
    const bonus = Math.round(5 + days * 0.8);
    p.gold += bonus; if (f) p.rep.f[s.fid] = clamp((p.rep.f[s.fid] || 0) + 4, -100, 100);
    this.endService(p, 'honor', `你领了退伍文书和${D.money(bonus)}遣散费，光荣退伍。`);
  },

  // ------------------------------------------------------------ per-tick / per-day
  updateService(p, dt) {
    const w = this.w; const s = p.service; if (!s) return;
    if (p.busy && p.busy.kind === 'muster') return;
    // the army/garrison mess feeds its soldiers (most of what they need)
    p.hunger = clamp(p.hunger - dt / 60 * (2.0 * (this.race(p).hunger || 1) + 0.3), 0, 100);
    if (s.kind === 'army') {
      const a = w.st.armies[s.army];
      if (!a) return this.endService(p, 'gone', '你所在的军队已经不复存在了。你成了无主的散兵。');
      if (a.x !== p.x || a.y !== p.y) {
        if (p.busy && p.busy.kind === 'rest') { p.busy = null; this.msg(p.uid, 'sys', '号角响了，大军拔营出发。'); }
        if (!p.busy && !p.enc) this.moveTo(p, w.tileIdx(a.x, a.y), true);
      }
      if (a.state === 'march' || a.state === 'relief' || a.state === 'return') p.fatigue = clamp(p.fatigue + dt / 60 * 1.2, 0, 100);
    }
  },
  serviceSummary(p) {
    const s = p.service; if (!s) return null;
    const w = this.w; const r = this.rankIdx(p);
    let status = '';
    if (p.busy && p.busy.kind === 'muster') status = '正在赶赴大军';
    else if (s.kind === 'army') {
      const a = w.st.armies[s.army];
      status = a ? ({ march: `向${a.target != null ? w.sName(a.target) : '前方'}进军`, siege: `围攻${a.target != null ? w.sName(a.target) : '敌城'}`, idle: '营地待命', relief: `驰援${a.target != null ? w.sName(a.target) : '前线'}`, return: '班师回朝' }[a.state] || a.state) + ` · 约${Math.round(a.size / 10) * 10}人` : '';
    } else {
      const T = w.st.settlements[s.sid];
      status = `驻守${w.sName(s.sid)}${T && T.siege ? ' · 被围！' : ''}`;
    }
    return {
      kind: s.kind === 'army' ? '随军' : '守备', faction: w.fName(s.fid), rank: RANKS[r].name, merit: this.merit(p),
      next: r < 4 ? RANKS[r + 1].merit : null, prev: RANKS[r].merit, pay: this.pay(p), status,
      days: Math.floor((w.st.time - s.since) / D.MIN_PER_DAY),
    };
  },
  serviceDay(p) {
    const w = this.w; const s = p.service; if (!s || p.dead) return;
    const f = w.st.factions[s.fid];
    if (!f || !f.alive) return this.endService(p, 'fallen', '你效力的国家已经灭亡了。军队一哄而散。');
    if (p.busy && p.busy.kind === 'muster') return;
    const pay = this.pay(p);
    if (f.treasury > pay * 5) { f.treasury -= pay; p.gold += pay; } else if (Math.random() < 0.5) this.msg(p.uid, 'bad', '军饷又拖欠了，营地里怨声载道。');
    const atWar = Object.keys(f.wars).length > 0;
    if (s.kind === 'army') {
      const a = w.st.armies[s.army];
      if (atWar) this.addMerit(p, 1.5);
      if (a && a.state === 'march' && Math.random() < 0.3) this.msg(p.uid, 'event', pick(['大军沿着大路行进，长枪如林，尘土遮天。', '行军一整天，你的脚上磨出了血泡。', '路边的村民远远躲着军队，牲口早被藏了起来。', '夜里扎营，老兵们围着篝火讲上一场仗的故事。', '斥候回报：前方发现了敌军的踪迹。']));
    } else {
      const T = w.st.settlements[s.sid];
      if (!T || T.owner !== s.fid) return this.endService(p, 'lost', '你驻守的地方已经易主，守备队就此解散。');
      this.addMerit(p, atWar ? 0.8 : 0.4);
      const sg = w.sGeo(s.sid);
      const g = Object.values(w.st.gangs).find((x) => Math.max(Math.abs(x.x - sg.x), Math.abs(x.y - sg.y)) <= 3);
      if (g && Math.random() < 0.3 && !T.siege) {
        const kills = Math.min(g.men, irand(1, 3) + Math.floor(this.power(p) / 25));
        g.men -= kills; p.stats.kills += kills;
        const d = this.wound(p, 0, 14);
        this.msg(p.uid, 'combat', `你随巡逻队出城搜剿“${g.name}”，在林子里砍倒了${kills}个强盗。${d ? `（生命-${d}）` : ''}`);
        this.addMerit(p, 4 + kills); this.repS(p, s.sid, 2);
        if (g.men < 3) { w.removeGang(g, `被${sg.name}的巡逻队剿灭`); this.msg(p.uid, 'good', `“${g.name}”被彻底剿灭了！`); }
        if (p.hp <= 0) this.knockout(p, '一支冷箭射中了你', null, 'combat', g.name);
      } else if (Math.random() < 0.12) this.msg(p.uid, 'event', pick(['你在城门口站了一整天岗，盘查进出的商贩。', '夜里轮到你在城墙上巡逻，寒风刺骨。', '队长带着你们在校场操练，长矛刺得手臂发酸。', '酒馆里有人闹事，你们几个守备兵把他拖了出去。']));
    }
  },

  // ------------------------------------------------------------ world hooks
  onFieldBattle(W, L, wLoss, lLoss, place) {
    const w = this.w;
    for (const side of [W, L]) {
      const won = side === W;
      for (const p of this.soldiersOf(side.id)) {
        const kills = won ? irand(1, 4) : irand(0, 2);
        const d = won ? this.wound(p, 0, 22) : this.wound(p, 10, 42);
        p.stats.kills += kills; p.fatigue = clamp(p.fatigue + 30, 0, 100);
        const loot = won ? irand(4, 25) : 0; p.gold += loot;
        const lines = [
          `号角长鸣！${place}，${w.fName(W.faction)}与${w.fName(L.faction)}的大军列阵对垒。`,
          pick(['箭雨遮天蔽日，盾牌上插满了箭。', '骑兵从侧翼冲来，大地都在颤抖。', '两军的长枪阵撞在一起，喊杀声震耳欲聋。']),
          won ? `${pick(['敌阵终于崩溃了！', '敌军丢下旗帜四散奔逃！'])}你砍倒了${kills}个敌人${loot ? `，从尸体上搜出${D.money(loot)}` : ''}。${d ? `（生命-${d}）` : ''}`
            : `${pick(['阵线被冲垮了，到处都是溃兵。', '将旗倒下了，所有人都在逃命。'])}你${kills ? `砍倒了${kills}个敌人，但` : ''}被裹挟着败退下来。（生命-${d}）`,
        ];
        this.seq([p.uid], lines, 'combat', 1200);
        this.addMerit(p, won ? 12 + kills * 2 : 5);
        setTimeout(() => { if (p.hp <= 0 && !p.dead) { this.knockout(p, won ? '混战中，一柄战锤砸在你的头盔上' : '乱军之中，你被战马撞倒，无数只脚从你身上踩过', null, 'battle'); if (!p.dead && p.service) this.endService(p, 'lost', '等你醒来，大军早已走远。你只好独自离开了。'); } this.sendState(p); }, 3800);
      }
    }
  },
  onSiegeDay(a, sid) {
    const w = this.w; const name = w.sName(sid);
    for (const p of this.soldiersOf(a.id)) {
      const r = Math.random();
      if (r < 0.55) { if (Math.random() < 0.35) this.msg(p.uid, 'event', pick([`你们在${name}城外挖壕沟、砍树造攻城梯。`, '投石机轰了一整天，城墙上的石块簌簌掉落。', '营地里开始闹痢疾，伙食越来越差。', '守军在城头叫骂，扔下石块和滚油。'])); this.addMerit(p, 1); continue; }
      if (r < 0.9) { const d = this.wound(p, 3, 16); this.addMerit(p, 4); this.msg(p.uid, 'combat', `你随一队人马冲到${name}城门下，被箭雨逼了回来。（生命-${d}）`); }
      else { const d = this.wound(p, 10, 38); const k = irand(0, 3); p.stats.kills += k; this.addMerit(p, 12 + k * 2); this.msg(p.uid, 'combat', `攻城梯架上了${name}的城墙！你咬着刀往上爬，${k ? `在城头砍倒了${k}个守军，` : ''}又被推了下来。（生命-${d}）`); }
      if (p.hp <= 0) this.knockout(p, '一块滚石砸中了你', null, 'siege');
    }
    for (const p of this.garrisonOf(sid)) {
      const r = Math.random();
      if (r < 0.5) { if (Math.random() < 0.35) this.msg(p.uid, 'event', pick(['城外的投石机轰个不停，你缩在垛口后面。', '城里的粮价一天比一天高。', '夜里你在城墙上值守，看见敌营的篝火连成一片。'])); this.addMerit(p, 1); continue; }
      if (r < 0.88) { const d = this.wound(p, 2, 14); this.addMerit(p, 4); this.msg(p.uid, 'combat', `敌军试探着攻城，你在垛口后放箭、扔石头。（生命-${d}）`); }
      else { const d = this.wound(p, 8, 34); const k = irand(1, 3); p.stats.kills += k; this.addMerit(p, 12 + k * 2); this.msg(p.uid, 'combat', `敌军的攻城梯架上来了！你和同伴们拼死把他们推了下去，砍倒了${k}个人。（生命-${d}）`); }
      if (p.hp <= 0) this.knockout(p, '一支箭穿过垛口射中了你', null, 'siege');
    }
  },
  onSiegeLifted(a, sid) {
    const w = this.w; const name = w.sName(sid);
    for (const p of this.garrisonOf(sid)) {
      const g = 20 + this.rankIdx(p) * 10; p.gold += g; this.addMerit(p, 20); this.repS(p, sid, 10);
      this.msg(p.uid, 'good', `敌军撤退了！${name}守住了！人们涌上街头欢呼，领主赏了每个守城兵${D.money(g)}。`);
    }
    for (const p of this.soldiersOf(a.id)) this.msg(p.uid, 'bad', `围攻${name}失败了，大军垂头丧气地撤退。`);
  },
  onCapture(army, sid, prevOwner, loot) {
    const w = this.w; const name = w.sName(sid);
    for (const p of this.soldiersOf(army.id)) {
      const share = Math.round(Math.min(220, 20 + (loot || 0) * 0.003) + this.rankIdx(p) * 15);
      p.gold += share; this.addMerit(p, 30);
      this.msg(p.uid, 'good', `${name}的城门被撞开了！你随大军冲进城里，分到了${D.money(share)}战利品。`);
      if (this.rankIdx(p) >= 3) w.rumor(`听说攻下${name}时，${p.name}第一个登上了城墙。`, sid, 3);
    }
    for (const p of [...this.players.values()].filter((q) => q.service && q.service.kind === 'garrison' && q.service.sid === sid && !q.dead)) {
      this.endService(p, 'lost');
      if (p.sid === sid) this.knockout(p, `${name}城破了！你被冲进来的敌兵打倒在地`, null, 'captured');
      else this.msg(p.uid, 'bad', `你驻守的${name}陷落了。`);
    }
  },
  onArmyDisband(army) {
    const w = this.w;
    for (const p of [...this.players.values()].filter((q) => q.service && q.service.kind === 'army' && q.service.army === army.id && !q.dead)) {
      const f = w.st.factions[p.service.fid];
      const atWar = f && w.atWar(army.faction, army.enemy);
      const sev = atWar ? 0 : Math.round(10 + this.merit(p) * 0.3);
      p.gold += sev; if (!atWar && f) p.rep.f[p.service.fid] = clamp((p.rep.f[p.service.fid] || 0) + 5, -100, 100);
      this.endService(p, 'disband', atWar ? '大军损失惨重，被就地解散了。你成了散兵。' : `战事结束，大军解散了。你领到${D.money(sev)}遣散费，可以回家了。`);
    }
  },
};

module.exports = { military: M, RANKS };
