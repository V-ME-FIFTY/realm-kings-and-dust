'use strict';
// D20 dice combat: encounters (fight / flee / pay / negotiate) and the fight resolution itself.
// Every round both sides roll a d20 and add modifiers; the log shows the numbers.
// Natural 20 = critical success, natural 1 = critical failure. Mixed into Game.prototype.
const D = require('./data');
const { clamp } = require('./sim');
const { turns, enemyStrength } = require('./battle-turns');

const irand = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const die = (n) => 1 + Math.floor(Math.random() * n);

const HIT = ['挥刃迎上', '侧身闪过一击，反手刺去', '一脚踹翻了对手', '抓住破绽狠狠劈下', '架开攻击，顺势反击', '稳住阵脚，一步步压了上去'];
const HURT = ['被逼得连连后退，身上添了新伤', '没能挡住这一击，鲜血顺着胳膊往下淌', '踉跄了一下，挨了重重一记', '被撞得眼冒金星'];

const C = {
  ...turns,
  d20(p) {
    let nat = die(20); let lucky = false;
    if (nat === 1 && p && this.race(p).lucky) { nat = die(20); lucky = true; }
    return { nat, lucky };
  },
  fmtMod(n) { n = Math.round(n); return n > 0 ? `+${n}` : n < 0 ? `${n}` : ''; },
  // a single skill check against a difficulty: natural 20 always succeeds, natural 1 always fails
  check(p, bonus, dc, label, recipients = [p.uid]) {
    const d = this.d20(p); const total = d.nat + bonus;
    const ok = d.nat === 20 || (d.nat !== 1 && total >= dc);
    const verdict = d.nat === 20 ? '大成功！' : d.nat === 1 ? '大失败！' : ok ? '成功' : '失败';
    for (const uid of recipients) this.send(uid, { t: 'roll', label, nat: d.nat, bonus, total, dc, ok, lucky: d.lucky });
    return { ok, nat: d.nat, total, line: `🎲 ${label}：${d.nat}${this.fmtMod(bonus)}=${total}　对　难度${dc} —— ${verdict}${d.lucky ? '（半身人的好运：重掷了1点）' : ''}` };
  },
  monsterDef(ref) { return D.MONSTERS[ref.kind] || { name: ref.name, dmg: ref.dmg || 1, flee: ref.flee || 0, beast: !!ref.beast, big: !!ref.big, undead: !!ref.undead, poison: ref.poison || 0, loot: null, rep: 2 }; },

  encounterView(p) {
    const leader = p.enc ? p : this.players.get(p.leader);
    const e = leader?.enc;
    if (!e || (leader !== p && !this.party(leader).includes(p))) return null;
    const enemy = (e.kind === 'gang' ? this.w.st.gangs : this.w.st.monsters)[e.id]?.name;
    return { text: e.text, opts: leader === p ? e.opts : [], enemy: enemy || '来敌', leader: leader.name };
  },
  resolveEncounter(p, choice) {
    if (p.enc && !p.enc.opts.includes(choice)) return this.msg(p.uid, 'err', '这次遭遇不能这样应对。');
    const result = this.respondToEncounter(p, choice);
    if (!result?.rounds) this.notifyParty(this.partyOf(p), null, 'sys', p);
    return result;
  },
  respondToEncounter(p, choice) {
    const w = this.w; const e = p.enc; if (!e) return this.msg(p.uid, 'err', '现在没有遭遇。');
    const ref = e.kind === 'gang' ? w.st.gangs[e.id] : w.st.monsters[e.id];
    p.enc = null;
    if (!ref || w.engagedFoes?.has(ref)) { this.msg(p.uid, 'sys', '对方已经离开或正在交战。'); return; }
    const party = this.party(p); const uids = party.map((m) => m.uid);
    if (choice === '交钱' && e.kind === 'gang') {
      if (p.gold < e.toll) { this.msg(p.uid, 'bad', `你掏遍口袋也凑不出${D.money(e.toll)}。强盗们狞笑着围了上来——`); return this.fight(p, e.kind, ref); }
      p.gold -= e.toll; ref.loot += e.toll;
      this.msg(p.uid, 'sys', `你交出了${D.money(e.toll)}。强盗们哄笑着让开了路。`);
      for (const m of party) if (m !== p) this.msg(m.uid, 'sys', `队长${p.name}交了买路钱，强盗们让开了路。`);
      return;
    }
    if (choice === '谈判' && e.kind === 'gang') {
      const P = party.reduce((a, m) => a + this.power(m), 0);
      const tipsy = p.courageUntil > w.st.time ? -1 : 0;
      const bonus = p.skills.speech * 2 + (P > ref.men * 4.2 ? 3 : 0) + (party.length - 1) + tipsy;
      const c = this.check(p, bonus, Math.min(30, Math.round(12 + ref.men / 4)), '谈判检定', uids);
      this.gainXp(p, 'speech', 3);
      for (const u of uids) this.msg(u, 'combat', c.line);
      if (c.ok) {
        const lines = ['你镇定地和头目攀谈起来，说起了附近的巡逻队和领主的悬赏……', c.nat === 20 ? `${ref.leader}哈哈大笑，拍着你的肩膀：“有胆色！”他不但放你过去，还塞给你一壶酒。` : `${ref.leader}眯着眼打量了你半天，最后啐了一口：“滚吧，算你走运。”`];
        if (c.nat === 20) for (const m of party) m.fatigue = Math.max(0, m.fatigue - 10);
        return this.seq(uids, lines, 'sys');
      }
      this.msg(p.uid, 'bad', c.nat === 1 ? '你一开口就说错了话——头目的脸色瞬间阴沉下来：“给我砍了他！”' : '“少废话！”头目一挥手，强盗们扑了上来——');
      return this.fight(p, e.kind, ref, c.nat === 1 ? 0.85 : 1);
    }
    if (choice === '逃跑') {
      const M = e.kind === 'monster' ? this.monsterDef(ref) : null;
      const armorFlee = p.equip.armor ? (D.ITEMS[p.equip.armor]?.fleeBonus || 0) : 0;
      const cloakFlee = p.equip.cloak ? (D.ITEMS[p.equip.cloak]?.fleeBonus || 0) : 0;
      let smokeBonus = 0;
      if (p.smoke > 0) {
        smokeBonus = 5;
        p.smoke = 0;
        for (const u of uids) this.msg(u, 'sys', `${p.name}猛地掷出浓烟丸，滚滚烟雾遮蔽了追兵的视线！（本次逃跑+5）`);
      }
      const bonus = p.skills.survival + (p.equip.mount ? 5 : 0) + (this.race(p).flee || 0) + armorFlee + cloakFlee + (this.fortuneFlee ? this.fortuneFlee(p) : 0) + smokeBonus - (party.length - 1);
      const dc = 10 + (M ? (M.flee || 0) : Math.round(ref.men / 5));
      const c = this.check(p, bonus, dc, '逃跑检定', uids);
      this.gainXp(p, 'survival', 2);
      for (const u of uids) this.msg(u, 'combat', c.line);
      if (c.ok) {
        for (const m of party) { m.hp -= c.nat === 20 ? 0 : irand(0, 6); m.fatigue = Math.min(100, m.fatigue + 15); }
        const back = p.travel && p.travel.i > 0 ? p.travel.path[p.travel.i - 1] : null;
        p.travel = null;
        if (back != null) this.moveTo(p, back, true);
        for (const m of party) this.msg(m.uid, 'sys', c.nat === 20 ? '你钻进一条隐蔽的小路，追兵连你的影子都没摸着。' : '你拼命奔逃，总算甩掉了追兵，退回了来时的路。');
        return;
      }
      this.msg(p.uid, 'bad', c.nat === 1 ? '你脚下一绊，摔了个嘴啃泥！' : '你没能跑掉！');
      return this.fight(p, e.kind, ref, c.nat === 1 ? 0.75 : 0.85);
    }
    return this.fight(p, e.kind, ref);
  },

  actorCombatBonuses(m, party, M) {
    const w = this.w;
    const R = this.race(m);
    const wep = m.equip.weapon ? D.ITEMS[m.equip.weapon] : {};
    const tags = [];
    let bonus = 0;
    const banes = [].concat(wep.bane || []);
    if (M && banes.includes('beast') && M.beast) { bonus += 2; tags.push(`${wep.name}克制野兽+2`); }
    else if (M && banes.includes('big') && M.big) { bonus += 2; tags.push(`${wep.name}克制巨怪+2`); }
    else if (M && banes.includes('undead') && M.undead) { bonus += 2; tags.push(`${wep.name}克制亡灵+2`); }
    if (!M && banes.includes('men')) { bonus += 2; tags.push(`${wep.name}克制强盗+2`); }
    if (R.bow && wep.bowType) { bonus += R.bow; tags.push(`精灵弓术+${R.bow}`); }
    const helm = m.equip.helmet ? D.ITEMS[m.equip.helmet] : null;
    if (helm && helm.rollBonus) { bonus += helm.rollBonus; tags.push(`${helm.name}+${helm.rollBonus}`); }
    const sh = m.equip.shield ? D.ITEMS[m.equip.shield] : null;
    if (sh && sh.undeadBane && M && M.undead) { bonus += sh.undeadBane; tags.push(`${sh.name}克亡灵+${sh.undeadBane}`); }
    if (this.fortuneTags) bonus += this.fortuneTags(m, M, tags);
    if (m.sharp > 0) { bonus += m.sharp; tags.push(`锋刃+${m.sharp}`); m.sharp = 0; }
    if (m.courageUntil > w.st.time) { bonus += 1; tags.push('酒胆+1'); }
    if (m.furyUntil > w.st.time) { bonus += 2; tags.push('铁血+2'); }
    if (m.blessUntil > w.st.time) { bonus += 1; tags.push('祝福+1'); }
    if (m.silverOilUntil > w.st.time && M && M.undead) { bonus += 3; tags.push('银油克亡灵+3'); }
    if (m.poisonOilUntil > w.st.time && ((M && M.beast) || !M)) { bonus += 2; tags.push('毒膏+2'); }
    if (m.holyUntil > w.st.time && M && M.undead) { bonus += 2; tags.push('圣水克亡灵+2'); }
    if (party.length > 1 && m.guild && party.some((o) => o !== m && o.guild === m.guild)) { bonus += 1; tags.push('结社协同+1'); }
    if (party.length > 1 && m.bg !== 'squire' && party.some((o) => o !== m && o.bg === 'squire' && o.hp > 0)) { bonus += 1; tags.push('扈从盾卫+1'); }
    if (party.length > 1 && M?.beast && party.some((o) => o.bg === 'hunter' && o.hp > 0)) { bonus += 1; tags.push('猎人识兽+1'); }
    if (m.legacy === 'martial') { bonus += 1; tags.push('将门家风+1'); }
    const rb0 = wep.ranged ? (wep.rangedBonus || 3) : 0;
    if (rb0) tags.push(`首回合远程+${rb0}`);
    const critMin = wep.crit || 20;
    return { bonus, rb0, critMin, tags };
  },

  *fightRounds(p, kind, ref, mod, party, state) {
    const w = this.w;
    const uids = party.map((m) => m.uid); const names = party.map((m) => m.name).join('、');
    const M = kind === 'monster' ? this.monsterDef(ref) : null;
    const night = w.hour < 5 || w.hour >= 21;
    const P = Math.max(1, party.reduce((a, m) => a + this.power(m), 0) * mod);
    let E0 = Math.max(1, kind === 'gang' ? ref.men * 4.2 : ref.hp * 4);
    if (M && M.night && night) E0 *= M.night;
    const enemyName = ref.name;

    const initialAllies = party.map((m) => ({
      name: m.name,
      hp: Math.max(0, Math.round(m.hp)),
      maxHp: this.maxHp(m),
      bg: D.BACKGROUNDS[m.bg]?.name || '旅人',
    }));

    const actorInfo = new Map();
    const tags = [];
    for (const m of party) {
      const info = this.actorCombatBonuses(m, party, M);
      actorInfo.set(m.uid, info);
      for (const t of info.tags) {
        const label = party.length > 1 ? `${m.name}:${t}` : t;
        if (!tags.includes(label)) tags.push(label);
      }
    }

    const adv0 = clamp(6 * Math.log(P / E0), -12, 12);
    const odds = adv0 >= 6 ? '你方大占优势' : adv0 >= 2 ? '你方略占上风' : adv0 > -2 ? '势均力敌' : adv0 > -6 ? '敌强我弱' : '敌众我寡，凶多吉少';
    const lines = [`⚔ ${names}（战力${Math.round(P)}）对阵 ${enemyName}（战力${Math.round(E0)}）—— ${odds}${tags.length ? '。' + tags.join('，') : ''}`];

    const totalRounds = Math.max(3, party.length);
    const rounds = [];
    const acted = new Set();
    const poisoned = [];
    const sprite = kind === 'gang' ? 'gang' : ref.sprite || ref.kind;
    Object.assign(state, {
      kind, totalRounds, rounds, odds, tags, power: Math.round(P),
      enemy: { name: enemyName, sprite, power: Math.round(E0), undead: !!M?.undead },
    });
    if (state.manual) for (const u of uids) this.msg(u, 'combat', lines[0]);

    for (let r = 0; r < totalRounds; r++) {
      let actor = null;
      for (let k = 0; k < party.length; k++) {
        const cand = party[(r + k) % party.length];
        if (!cand.dead && cand.hp > 0) { actor = cand; break; }
      }
      if (!actor) break;

      const info = actorInfo.get(actor.uid);
      // No dice or damage for this turn exist until the next .next() call.
      yield { actor, info };
      const firstStrike = !acted.has(actor.uid);
      acted.add(actor.uid);

      const E = Math.max(1, E0 * (1 - clamp(state.score, 0, 40) / 80)); // a beaten enemy loses heart
      const adv = clamp(6 * Math.log(P / E), -12, 12);
      const pm = adv > 0 ? Math.round(adv) : 0, em = adv < 0 ? Math.round(-adv) : 0;
      const rb = info.bonus + (firstStrike ? info.rb0 : 0);
      const a = this.d20(actor); const b = die(20);
      const ps = a.nat + pm + rb, es = b + em;
      let margin = ps - es; let note = '';
      const crit = a.nat >= info.critMin, fumble = a.nat === 1, ecrit = b === 20, efum = b === 1;
      if (crit) { margin = Math.max(margin, 0) + 10; note += a.nat === 20 ? '【大成功！】' : '【暴击！】'; }
      if (fumble) { margin = Math.min(margin, 0) - 5; note += '【大失败！】'; }
      if (ecrit && !crit) { margin = Math.min(margin, 0) - 6; note += `【${enemyName}暴击！】`; }
      if (efum && !fumble) { margin = Math.max(margin, 0) + 4; note += `【${enemyName}失手！】`; }
      state.score += margin;

      const ratio = E / P;
      const dmgMap = new Map();
      for (const m of party) {
        if (m.dead || m.hp <= 0) { dmgMap.set(m.uid, 0); continue; }
        let d;
        if (margin < 0) d = (5 + die(8) + -margin * 0.5) * clamp(ratio, 0.4, 2) * (M ? M.dmg || 1 : 1) * this.armorCut(m) * (ecrit && !crit ? 1.6 : 1);
        else d = (die(4) - 1) * clamp(ratio, 0.3, 1.5) * this.armorCut(m);
        if (fumble && m === actor) d += irand(2, 6);
        d = Math.max(0, Math.round(d * (1 - (actorInfo.get(m.uid).guard || 0))));
        m.hp -= d;
        dmgMap.set(m.uid, d);
        if (M && M.poison && margin < 0 && !m.sick && !m.dead && m.hp > 0) {
          const ap = this.antiPoison ? this.antiPoison(m) : 0;
          if (Math.random() < M.poison * (1 - ap)) {
            m.sick = { until: w.st.time + irand(2, 3) * D.MIN_PER_DAY, kind: 'poison' };
            poisoned.push(m.name);
          }
        }
      }

      const roll = `🎲 第${r + 1}回合　${actor.name} ${a.nat}${this.fmtMod(pm + rb)}=${ps}　对　${enemyName} ${b}${this.fmtMod(em)}=${es}${note}${a.lucky ? '（好运：重掷了1点）' : ''}`;
      const desc = margin >= 0
        ? `${actor.name}${pick(HIT)}，${enemyName}${margin >= 8 ? '节节败退' : '被逼退了一步'}！`
        : `${margin <= -8 ? `${enemyName}攻势凶猛，` : ''}${party.length > 1 ? `${actor.name}一行` : actor.name}${pick(HURT)}。`;
      lines.push(`${roll}\n${desc}`);
      if (state.manual) for (const u of uids) this.msg(u, 'combat', lines.at(-1));

      rounds.push({
        round: r + 1,
        actor: actor.name,
        player: { nat: a.nat, bonus: pm + rb, total: ps, lucky: !!a.lucky },
        enemy: { nat: b, bonus: em, total: es },
        margin,
        score: state.score,
        enemyHpPct: enemyStrength(state.score),
        note,
        desc,
        allies: party.map((m) => ({
          name: m.name,
          hp: Math.max(0, Math.round(m.hp)),
          maxHp: this.maxHp(m),
          damage: dmgMap.get(m.uid) || 0,
        })),
      });

      if (r >= Math.max(1, party.length - 1) && Math.abs(state.score) >= 25) break;
    }

    const aftermath = [];
    const addAftermath = (text) => { aftermath.push(text); lines.push(text); };

    if (poisoned.length) addAftermath(`${poisoned.join('、')}被毒牙伤到，伤口迅速发黑——中毒了！（用解毒散或草药解毒）`);
    const score = state.score;
    const win = score > 0;
    for (const m of party) { this.gainXp(m, 'combat', win ? 8 : 4); m.fatigue = Math.min(100, m.fatigue + 12); }
    const pg = this.playerGuild ? this.playerGuild(p) : null;
    if (win) {
      if (kind === 'gang') {
        const kills = Math.min(ref.men, Math.max(1, Math.round(ref.men * clamp(score / 30, 0.3, 1))));
        ref.men -= kills; for (const m of party) m.stats.kills += Math.ceil(kills / party.length);
        w.st.slain[ref.id] = [...new Set([...(w.st.slain[ref.id] || []), ...uids])];
        if (this.sysHook) for (const m of party) this.sysHook(m, 'gang', kills);
        for (const m of party) if (m.feud && m.feud === ref.name) { m.feud = null; this.repS(m, ref.near, 6); addAftermath(`${m.name}盯着“${ref.name}”的残兵，想起了先人的血仇——今天，这笔账终于讨回来了。`); }
        if (ref.men < 3) {
          const loot = D.r2(ref.loot * 0.6); const share = D.r2(loot / party.length);
          for (const m of party) { m.gold += share; this.repS(m, ref.near, 8); }
          if (pg) pg.fame = (pg.fame || 0) + 2;
          addAftermath(`${ref.name}被彻底击溃！${ref.leader}${Math.random() < 0.5 ? '倒在血泊中' : '丢下兵器落荒而逃'}。你们在他们的营地里搜出了${D.money(loot)}赃款（每人分得${D.money(share)}）。`);
          w.removeGang(ref, `被${names}剿灭`);
          w.chronicle(`${names}剿灭了强盗团伙“${ref.name}”。`, 2);
          if (this.maybeDropMap) this.maybeDropMap(p, 0.08, '强盗头目的怀里');
        } else addAftermath(`你们砍倒了${kills}个强盗，剩下的人四散逃进了荒野。`);
      } else {
        ref.hp -= Math.max(1, Math.round(ref.hp * clamp(score / 30, 0.4, 1)));
        if (!ref.tmp) w.st.slain[ref.id] = [...new Set([...(w.st.slain[ref.id] || []), ...uids])];
        if (ref.hp <= ref.str * 0.25) {
          const got = this.monsterLoot(p, M);
          for (const m of party) { if (!ref.tmp) this.repS(m, ref.near, M.rep || 4); m.stats.kills++; }
          addAftermath(`${ref.name}倒下了！${got ? `你${got}。` : ''}${M.chronicle ? '这件事一定会传遍四方。' : ''}`);
          delete w.st.monsters[ref.id];
          if (!ref.tmp) {
            if (pg) pg.fame = (pg.fame || 0) + (M.chronicle ? 4 : 1);
            const ns = w.nearestSettlement(p.x, p.y, (s) => w.st.settlements[s.id]);
            if (ns) w.rumor(`${names}在${ns.s.name}附近杀死了${ref.name}。`, ns.s.id, M.imp >= 3 ? 4 : 1, { tag: 'monster_slain' });
            if (this.sysHook) for (const m of party) this.sysHook(m, 'slay', 1);
            if (M.chronicle) { w.chronicle(`${names}杀死了${ref.name}！`, 4); if (this.sing) this.sing(names, 'slay', ns ? ns.s.id : null, ref.name); }
          }
        } else addAftermath(`${ref.name}负伤逃走了。`);
      }
    } else {
      addAftermath(`${party.length > 1 ? '你们' : '你'}不敌${enemyName}……`);
    }

    if (win && party.length > 1 && party.some((o) => !o.dead && o.bg === 'novice' && o.hp > 0)) {
      let healedAny = false;
      for (const m of party) {
        if (!m.dead && m.hp > 0 && m.hp < this.maxHp(m)) {
          m.hp = Math.min(this.maxHp(m), m.hp + 5);
          healedAny = true;
        }
      }
      if (healedAny) addAftermath('战后修士替负伤的同伴简单包扎（存活伤员生命+5）。');
    }

    const slain = kind === 'monster' && win && ref.hp <= ref.str * 0.25;

    // Synchronously resolve knockouts, robberies, and retreats so party rosters update in the same tick.
    const postMsgs = [];
    for (const m of party) {
      if (m.dead) continue;
      if (m.hp <= 0) {
        this.knockout(m, kind === 'gang' ? '你眼前一黑，倒在地上。' : '你被重创倒地，失去了知觉。', kind === 'gang' ? ref : null, kind === 'gang' ? 'gang' : 'monster', ref.name);
        aftermath.push(m.dead ? `${m.name}伤重不治，倒在了战场上。` : `${m.name}重伤倒地，失去了知觉。`);
      } else if (!win && kind === 'gang') {
        const lost = D.r2(m.gold * (0.3 + Math.random() * 0.4));
        m.gold = D.r2(m.gold - lost);
        if (w.st.gangs[ref.id]) w.st.gangs[ref.id].loot += lost;
        aftermath.push(`强盗们搜走了${party.length > 1 ? m.name : '你'}${D.money(lost)}，扬长而去。`);
        postMsgs.push([m.uid, 'bad', `强盗们搜走了你${D.money(lost)}，扬长而去。`]);
      } else if (!win) {
        m.travel = null;
        if (party.length === 1) aftermath.push('你拖着伤躯逃离了战场。');
        postMsgs.push([m.uid, 'bad', '你拖着伤躯逃离了战场。']);
      }
    }
    if (!win && kind !== 'gang' && party.length > 1 && party.some((m) => !m.dead && m.hp > 0)) {
      aftermath.push('幸存者拖着伤躯逃离了战场。');
    }

    const battlePacket = {
      t: 'battle',
      kind,
      enemy: { name: enemyName, power: Math.round(E0) },
      allies: initialAllies,
      power: Math.round(P),
      odds,
      tags,
      rounds,
      win,
      slain,
      score,
      aftermath,
    };

    for (const u of uids) {
      if (!state.manual) this.send(u, battlePacket);
      for (const line of state.manual ? lines.slice(rounds.length + 1) : lines) this.msg(u, 'combat', line);
    }
    for (const [u, k, text] of postMsgs) this.msg(u, k, text);
    if (!state.manual) for (const m of party) this.sendState(m);

    return { win, slain, rounds, aftermath, delay: 0 };
  },

  // spoils of a slain monster go to the party leader; returns a description
  monsterLoot(p, M) {
    const L = M && M.loot; if (!L) return '';
    const out = [];
    if (L.furs) { const n = irand(L.furs[0], L.furs[1]); if (n) { p.goods.furs = (p.goods.furs || 0) + n; out.push(`剥下了${n}张毛皮`); } }
    if (L.meat) { const n = irand(L.meat[0], L.meat[1]); if (n) { p.goods.meat = (p.goods.meat || 0) + n; out.push(`割下了${n}份肉`); } }
    if (L.relic) { const v = irand(L.relic.value[0], L.relic.value[1]); p.relics.push({ name: L.relic.name, value: v }); out.push(`取下了${L.relic.name}（商人应该会出价${D.money(v)}左右）`); }
    if (L.coins) { const v = irand(L.coins[0], L.coins[1]); p.gold += v; out.push(`在它的巢穴里翻出了${D.money(v)}的散碎钱币`); }
    if (L.itemDrop && Array.isArray(L.itemDrop.pool) && L.itemDrop.pool.length && Math.random() < L.itemDrop.chance) {
      const valid = L.itemDrop.pool.filter((k) => D.ITEMS[k]);
      if (valid.length) {
        const k = pick(valid);
        p.items.push(k);
        out.push(`拾得了【${D.ITEMS[k].name}】`);
      }
    }
    return out.join('，');
  },
};

module.exports = { combat: C };
