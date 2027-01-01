'use strict';
// Multiplayer organizations (guilds / mercenary bands / chambers), settlement noticeboard messages,
// and player-posted escrow contracts. Mixed into Game.prototype.
const D = require('./data');
const WG = require('./worldgen');
const { clamp } = require('./sim');

const GUILD_NAME_RE = /^[\u4e00-\u9fa5A-Za-z0-9]{2,10}$/;
const GUILD_COST = 500; // 5 gold

const GUILDS = {
  playerGuild(p) {
    if (!p.guild) return null;
    const g = this.w.st.guilds && this.w.st.guilds[p.guild];
    if (!g || !g.members || !g.members[p.uid]) { p.guild = null; return null; }
    return g;
  },

  guildSummary(p) {
    const g = this.playerGuild(p);
    if (!g) return null;
    return {
      id: g.id, name: g.name, hq: this.w.sName(g.hq), vault: D.r2(g.vault || 0),
      fame: g.fame || 0, members: Object.keys(g.members).length, isLeader: g.leaderUid === p.uid,
    };
  },

  // When a guild member visits the guild headquarters, merge fog-of-war maps on the war-room table.
  syncGuildMap(p) {
    const g = this.playerGuild(p);
    if (!g || p.sid !== g.hq) return false;
    const len = Math.ceil(WG.N / 8);
    const gf = g.known ? new Uint8Array(Buffer.from(g.known, 'base64')) : new Uint8Array(len);
    const pf = this.fog(p);
    let gained = false, shared = false;
    for (let i = 0; i < len; i++) {
      const u = (gf[i] || 0) | (pf[i] || 0);
      if (u !== pf[i]) { pf[i] = u; gained = true; }
      if (u !== (gf[i] || 0)) { gf[i] = u; shared = true; }
    }
    if (shared || !g.known) g.known = Buffer.from(gf).toString('base64');
    if (gained) { p._fogDirty = true; this.sendFog(p); }
    return gained;
  },

  // ------------------------------------------------------------ settlement noticeboard messages
  cmdNotes(p, arg) {
    const w = this.w; const S = this.S(p);
    if (!S || p.sid == null) return this.msg(p.uid, 'err', '荒郊野外没有留言木牌。');
    const list = w.st.notes[p.sid] || (w.st.notes[p.sid] = []);
    const text = (arg || '').replace(/[\r\n]+/g, ' ').trim();
    if (!text) {
      const rows = list.length
        ? list.map((n) => `· [${n.date}] ${n.author}${n.title ? `（${n.title}）` : ''}：“${n.text}”`).join('\n')
        : '木牌上还没有旅人留下字条。';
      return this.msg(p.uid, 'sys', `【${w.sName(p.sid)}酒馆木牌】\n${rows}\n用法：留言 <想写下的话（最多80字）>`);
    }
    if (text.length < 2) return this.msg(p.uid, 'err', '多写两个字吧。');
    const now = Date.now();
    if (p._lastNote && now - p._lastNote < 6000) return this.msg(p.uid, 'err', '你刚留过言，歇会儿再写。');
    p._lastNote = now;
    list.push({ author: p.name, title: p.title || this.race(p).name, date: w.dateStr(), text: text.slice(0, 80) });
    if (list.length > 12) list.shift();
    this.msg(p.uid, 'good', `你在${w.sName(p.sid)}的木牌上钉好了字条。过往的旅人都能看见它。`);
    for (const o of this.playersAt(p.x, p.y, p.uid)) this.msg(o.uid, 'event', `${p.name}在木牌上钉了一张新字条：“${text.slice(0, 80)}”`);
  },

  // ------------------------------------------------------------ player-posted escrow contracts
  cmdPostJob(p, arg) {
    const w = this.w; const S = this.S(p);
    if (!S || p.sid == null) return this.msg(p.uid, 'err', '请到城镇的告示板发布委托。');
    const s = w.sGeo(p.sid);
    if (!['town', 'city', 'capital'].includes(s.type)) return this.msg(p.uid, 'err', '只有市镇、城市与王都设有官办告示行栈，可托管赏金发布委托。');
    const parts = (arg || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) {
      return this.msg(p.uid, 'sys', [
        `【在${s.name}发布玩家委托】（赏金由商栈托管，期满未成自动退回“领取”）`,
        '· 发布 收购 <货物> <数量> <总赏金>　例：发布 收购 铁矿 10 1金50银',
        '· 发布 悬赏 <强盗团/怪物/通缉犯> <赏金>　例：发布 悬赏 饿狗匪帮 2金',
        '· 发布 撤回 <告示编号> —— 撤回自己发布的无人接手委托',
      ].join('\n'));
    }
    const sub = parts[0];
    if (sub === '撤回' || sub === '取消') {
      const idx = (parseInt(parts[1], 10) || 0) - 1;
      const cs = this.localContracts(p);
      const c = cs[idx];
      if (!c || !c.playerPosted || c.posterUid !== p.uid) return this.msg(p.uid, 'err', '找不到你在此地发布的该编号委托。（输入“委托”查看编号）');
      if (c.takers.some((u) => u !== p.uid)) return this.msg(p.uid, 'err', '已有冒险者接下了这桩委托，不能中途毁约。');
      const refund = c.escrowGold || 0;
      delete w.st.contracts[c.id];
      p.contracts = p.contracts.filter((x) => x !== c.id);
      p.gold = D.r2(p.gold + refund);
      return this.msg(p.uid, 'good', `你撤回了告示，领回托管赏金 ${D.money(refund)}。`);
    }
    const myCount = Object.values(w.st.contracts).filter((c) => c.playerPosted && c.posterUid === p.uid).length;
    if (myCount >= 5) return this.msg(p.uid, 'err', '你同时发布的委托已达5桩上限。');

    if (sub === '收购') {
      if (parts.length < 4) return this.msg(p.uid, 'err', '用法：发布 收购 <货物> <数量> <总赏金>　例：发布 收购 草药 5 80银');
      const g = this.findGood(parts[1]);
      if (!g) return this.msg(p.uid, 'err', `不认识“${parts[1]}”这种货物。`);
      const qty = clamp(parseInt(parts[2], 10) || 0, 1, 100);
      const reward = D.parseMoney(parts.slice(3).join(''));
      if (!reward || reward < 10) return this.msg(p.uid, 'err', '总赏金至少为 10银（写成 80银 或 1金50银）。');
      if (p.gold < reward) return this.msg(p.uid, 'err', `你身上只有${D.money(p.gold)}，不够托管${D.money(reward)}赏金。`);
      p.gold = D.r2(p.gold - reward);
      const c = w.addContract({
        type: 'deliver', playerPosted: true, posterUid: p.uid, posterName: p.name, escrowGold: reward,
        sid: p.sid, key: `p_${p.uid}_${w.st.nextId}`, good: g, qty, reward,
        deadline: w.st.time + 15 * D.MIN_PER_DAY,
        text: `【玩家契约】${p.name}出价收购${qty}份${D.GOODS[g].name}（交至${s.name}商栈）。`,
      });
      this.msg(p.uid, 'good', `你交纳${D.money(reward)}押金，在${s.name}告示板上贴出了收购${qty}份${D.GOODS[g].name}的契约！（编号 ${this.localContracts(p).indexOf(c) + 1}，他人交付后可输入“领取”或入库）`);
      for (const o of this.playersAt(p.x, p.y, p.uid)) this.msg(o.uid, 'event', `${p.name}在告示板上贴出了一张新的收购契约。`);
      return;
    }

    if (sub === '悬赏' || sub === '通缉') {
      if (parts.length < 3) return this.msg(p.uid, 'err', '用法：发布 悬赏 <目标名字> <赏金>　例：发布 悬赏 巨熊 1金50银');
      const reward = D.parseMoney(parts[parts.length - 1]);
      const q = parts.slice(1, -1).join(' ');
      if (!reward || reward < 25) return this.msg(p.uid, 'err', '悬赏金额至少为 25银。');
      if (p.gold < reward) return this.msg(p.uid, 'err', `你身上只有${D.money(p.gold)}。`);
      const gang = Object.values(w.st.gangs).find((x) => x.name.includes(q));
      const mon = !gang ? Object.values(w.st.monsters).find((x) => D.MONSTERS[x.kind] && x.name.includes(q)) : null;
      const outlawEntry = !gang && !mon ? Object.entries(w.st.bounties || {}).find(([, b]) => b.name === q || b.name.includes(q)) : null;
      if (!gang && !mon && !outlawEntry) return this.msg(p.uid, 'err', `附近和通缉榜上都没听说过“${q}”。`);
      p.gold = D.r2(p.gold - reward);
      if (outlawEntry) {
        const [ouid, b] = outlawEntry;
        w.addContract({
          type: 'bounty', playerPosted: true, posterUid: p.uid, posterName: p.name, escrowGold: reward,
          sid: p.sid, key: `po_${ouid}`, target: `outlaw_${ouid}`, outlawUid: ouid, reward,
          deadline: w.st.time + 15 * D.MIN_PER_DAY,
          text: `【玩家悬赏】${p.name}悬赏缉拿通缉恶徒“${b.name}”！`,
        });
        this.msg(p.uid, 'good', `你出资${D.money(reward)}悬赏缉拿恶徒“${b.name}”，告示已贴上木板！`);
      } else {
        const ref = gang || mon;
        w.addContract({
          type: 'bounty', playerPosted: true, posterUid: p.uid, posterName: p.name, escrowGold: reward,
          sid: p.sid, key: `pb_${ref.id}`, target: ref.id, reward,
          deadline: w.st.time + 15 * D.MIN_PER_DAY,
          text: `【玩家悬赏】${p.name}悬赏讨伐${ref.name}（出没于${s.name}${w.dirName(s.x, s.y, ref.x, ref.y)}方向）！`,
        });
        this.msg(p.uid, 'good', `你出资${D.money(reward)}悬赏讨伐${ref.name}，告示已贴上木板！`);
      }
      return;
    }
    this.msg(p.uid, 'err', '未知发布类型。支持：发布 收购 … / 发布 悬赏 … / 发布 撤回 <编号>');
  },

  // ------------------------------------------------------------ guilds / mercenary bands
  cmdGuild(p, arg) {
    const w = this.w; const g = this.playerGuild(p);
    const parts = (arg || '').trim().split(/\s+/).filter(Boolean);
    const sub = parts[0] || '';

    if (!sub) {
      if (!g) {
        const all = Object.values(w.st.guilds || {});
        const inv = p._guildInvite && p._guildInvite.expires > Date.now() ? `\n★ 你收到了【${p._guildInvite.name}】的入会邀请（输入“结社 加入”即可加入）！` : '';
        const list = all.length
          ? all.map((x) => `· 【${x.name}】驻地：${w.sName(x.hq)}｜成员${Object.keys(x.members).length}人｜威名${x.fame || 0}`).join('\n')
          : '大陆上尚未创立任何结社或佣兵团。';
        return this.msg(p.uid, 'sys', `【天下结社与佣兵团】\n${list}${inv}\n创立指令：在市镇/城市/王都输入“结社 创立 <名字>”（需 ${D.money(GUILD_COST)}）`);
      }
      const synced = this.syncGuildMap(p);
      const mems = Object.entries(g.members).map(([uid, m]) => `${uid === g.leaderUid ? '★' : ''}${m.name}${this.players.has(uid) ? '（在线）' : ''}`).join('、');
      const lines = [
        `【${g.name}】驻地：${w.sName(g.hq)}　威名：${g.fame || 0}　金库：${D.money(g.vault || 0)}`,
        `成员（${Object.keys(g.members).length}人）：${mems}`,
        '同行加成：同结社成员组队作战时掷骰 +1；回到驻地自动共享已探明地图。',
        `指令：社聊 <话> / 结社 邀请 <玩家> / 结社 捐献 <钱>${g.leaderUid === p.uid ? ' / 结社 拨款 <成员> <钱>' : ''} / 结社 退出`,
      ];
      if (synced) lines.push('（你在驻地议事厅翻阅了同伴绘制的舆图，地图视野已更新！）');
      return this.msg(p.uid, 'sys', lines.join('\n'));
    }

    if (sub === '创立' || sub === '创建') {
      if (g) return this.msg(p.uid, 'err', `你已经是【${g.name}】的成员了。（先“结社 退出”）`);
      const S = this.S(p);
      if (!S || p.sid == null || !['town', 'city', 'capital'].includes(w.sGeo(p.sid).type)) return this.msg(p.uid, 'err', '须在市镇、城市或王都登记创立结社。');
      const name = (parts[1] || '').trim();
      if (!GUILD_NAME_RE.test(name)) return this.msg(p.uid, 'err', '结社名须为2-10个汉字、字母或数字。');
      if (Object.values(w.st.guilds).some((x) => x.name === name)) return this.msg(p.uid, 'err', `“${name}”这个名号已经有人用了。`);
      if (p.gold < GUILD_COST) return this.msg(p.uid, 'err', `创立结社置办旗号与驻地契书需 ${D.money(GUILD_COST)}，你只有 ${D.money(p.gold)}。`);
      p.gold = D.r2(p.gold - GUILD_COST); S.wealth += GUILD_COST * 0.8;
      const gid = w.id('u');
      w.st.guilds[gid] = {
        id: gid, name, founder: p.name, leaderUid: p.uid, hq: p.sid, created: w.st.time,
        vault: 0, fame: 0, known: Buffer.from(this.fog(p)).toString('base64'),
        members: { [p.uid]: { name: p.name, joined: w.st.time } },
      };
      p.guild = gid;
      w.chronicle(`${p.name}在${w.sName(p.sid)}创立了“${name}”。`, 3);
      w.rumor(`${p.name}在${w.sName(p.sid)}立起旗号，创立了“${name}”。`, p.sid, 3);
      return this.msg(p.uid, 'good', `旗帜升起！你在${w.sName(p.sid)}创立了【${name}】！（可用“结社 邀请 <玩家名>”招募同伴，“社聊 <话>”千里传书）`);
    }

    if (sub === '邀请') {
      if (!g) return this.msg(p.uid, 'err', '你还没有加入任何结社。');
      const targetName = parts[1];
      const uid = targetName ? this.byName.get(targetName) : null;
      const o = uid ? this.players.get(uid) : null;
      if (!o || o.dead) return this.msg(p.uid, 'err', `${targetName || '对方'}目前不在线。`);
      if (o.guild === g.id) return this.msg(p.uid, 'err', `${o.name}已经是【${g.name}】的人了。`);
      if (Object.keys(g.members).length >= 24) return this.msg(p.uid, 'err', '结社席位已满（最多24人）。');
      o._guildInvite = { gid: g.id, name: g.name, from: p.name, expires: Date.now() + 300000 };
      this.msg(p.uid, 'sys', `你派出信鸽，邀请${o.name}加入【${g.name}】。`);
      this.msg(o.uid, 'event', `一只信鸽落在你肩头——${p.name}邀请你加入【${g.name}】（驻地：${w.sName(g.hq)}）。输入“结社 加入”即可应允（5分钟内有效）。`);
      this.sendState(o);
      return;
    }

    if (sub === '加入') {
      if (g) return this.msg(p.uid, 'err', `你已经在【${g.name}】中了。`);
      const inv = p._guildInvite;
      if (!inv || inv.expires < Date.now()) return this.msg(p.uid, 'err', '你目前没有收到有效的结社邀请。');
      const targetG = w.st.guilds[inv.gid];
      p._guildInvite = null;
      if (!targetG) return this.msg(p.uid, 'err', '该结社已经解散了。');
      targetG.members[p.uid] = { name: p.name, joined: w.st.time };
      p.guild = targetG.id;
      for (const uid of Object.keys(targetG.members)) {
        if (this.players.has(uid)) this.msg(uid, 'good', `【${targetG.name}】${p.name}立誓加入了结社！`);
      }
      return;
    }

    if (sub === '捐献') {
      if (!g) return this.msg(p.uid, 'err', '你还没有加入结社。');
      const amt = D.parseMoney(parts.slice(1).join(''));
      if (!amt || amt <= 0) return this.msg(p.uid, 'err', '用法：结社 捐献 1金20银');
      if (p.gold < amt) return this.msg(p.uid, 'err', `你只有${D.money(p.gold)}。`);
      p.gold = D.r2(p.gold - amt); g.vault = D.r2((g.vault || 0) + amt);
      for (const uid of Object.keys(g.members)) {
        if (this.players.has(uid)) this.msg(uid, 'sys', `【${g.name}】${p.name}向结社金库捐献了${D.money(amt)}（金库现共${D.money(g.vault)}）。`);
      }
      return;
    }

    if (sub === '拨款') {
      if (!g) return this.msg(p.uid, 'err', '你不在结社中。');
      if (g.leaderUid !== p.uid) return this.msg(p.uid, 'err', '只有结社首领才能动用金库拨款。');
      if (parts.length < 3) return this.msg(p.uid, 'err', '用法：结社 拨款 <成员名> <钱数>');
      const mEntry = Object.entries(g.members).find(([, m]) => m.name === parts[1]);
      if (!mEntry) return this.msg(p.uid, 'err', `结社里没有“${parts[1]}”这位成员。`);
      const amt = D.parseMoney(parts.slice(2).join(''));
      if (!amt || amt <= 0) return this.msg(p.uid, 'err', '拨款金额看不懂。');
      if ((g.vault || 0) < amt) return this.msg(p.uid, 'err', `金库只有${D.money(g.vault || 0)}。`);
      g.vault = D.r2(g.vault - amt);
      const [tUid, mInfo] = mEntry;
      const online = this.players.get(tUid);
      if (online) {
        online.gold = D.r2(online.gold + amt);
        this.msg(online.uid, 'good', `【${g.name}】首领${p.name}从金库拨给你 ${D.money(amt)}。`);
        this.sendState(online);
      } else {
        w.addClaim(tUid, { gold: amt, note: `【${g.name}】首领${p.name}拨给你的结社经费 ${D.money(amt)}。` });
      }
      this.msg(p.uid, 'good', `已从金库拨付${D.money(amt)}给${mInfo.name}${online ? '' : '（已存入商栈待其上线领取）'}。`);
      return;
    }

    if (sub === '退出') {
      if (!g) return this.msg(p.uid, 'err', '你不在任何结社中。');
      delete g.members[p.uid];
      p.guild = null;
      const rem = Object.keys(g.members);
      if (!rem.length) {
        if (g.vault > 0) { p.gold = D.r2(p.gold + g.vault); this.msg(p.uid, 'sys', `结社解散，剩余金库 ${D.money(g.vault)} 归你收回。`); }
        delete w.st.guilds[g.id];
        return this.msg(p.uid, 'sys', `你退出了【${g.name}】，该结社随之解散。`);
      }
      if (g.leaderUid === p.uid) {
        g.leaderUid = rem[0];
        const nextName = g.members[rem[0]].name;
        for (const u of rem) if (this.players.has(u)) this.msg(u, 'sys', `【${g.name}】${p.name}退出了结社，首领之位传给了${nextName}。`);
      } else {
        for (const u of rem) if (this.players.has(u)) this.msg(u, 'sys', `【${g.name}】${p.name}退出了结社。`);
      }
      return this.msg(p.uid, 'sys', `你退出了【${g.name}】。`);
    }

    this.msg(p.uid, 'err', '用法：结社 / 结社 创立 <名> / 结社 邀请 <玩家> / 结社 加入 / 结社 捐献 <钱> / 结社 退出');
  },

  cmdGchat(p, arg) {
    const g = this.playerGuild(p);
    if (!g) return this.msg(p.uid, 'err', '你尚未加入结社。（输入“结社”查看）');
    const text = (arg || '').trim().slice(0, 180);
    if (!text) return this.msg(p.uid, 'err', '用法：社聊 <内容>');
    for (const uid of Object.keys(g.members)) {
      if (this.players.has(uid)) this.msg(uid, 'tell', `[${g.name}] ${p.name}：${text}`);
    }
  },
};

module.exports = { guilds: GUILDS };
