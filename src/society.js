'use strict';
// Real estate, warehouses, escrow claims, noble audiences, citizenship, knighthood & barony fiefs.
// Mixed into Game.prototype.
const D = require('./data');
const { clamp } = require('./sim');

const SOCIETY = {
  ensureSociety(p) {
    if (!p.estates || typeof p.estates !== 'object') p.estates = {};
    if (!p.citizenship || typeof p.citizenship !== 'object') p.citizenship = {};
    if (p.guild === undefined) p.guild = null;
    if (p.sharp === undefined) p.sharp = 0;
    if (p.courageUntil === undefined) p.courageUntil = 0;
    if (p.lastEstateDay == null) p.lastEstateDay = this.w.day;
  },

  myFief(p) {
    const fiefs = this.w.st.fiefs || {};
    for (const sid of Object.keys(fiefs)) {
      if (fiefs[sid] && fiefs[sid].uid === p.uid) return { sid: +sid, fief: fiefs[sid] };
    }
    return null;
  },

  onFiefLost(fief, sid, newFid) {
    const p = this.players.get(fief.uid);
    if (!p) return;
    if (p.knightOf === fief.fid) p.title = `${this.w.fName(fief.fid)}骑士`;
    else if (p.title && p.title.endsWith('男爵')) p.title = null;
    this.msg(p.uid, 'danger', `噩耗传来：你的封邑${this.w.sName(sid)}已被${this.w.fName(newFid)}攻占，你的男爵封地随之丧失！`);
    this.sendState(p);
  },

  // Daily passive rent & harvest yield across owned estates (also catches up up to 36 game days on login).
  accrueEstates(p) {
    this.ensureSociety(p);
    const w = this.w; const cur = w.day;
    const days = clamp(cur - (p.lastEstateDay ?? cur), 0, 36);
    p.lastEstateDay = cur;
    if (days <= 0) return;
    const harvest = w.month >= 6 && w.month <= 9;
    for (const sidS of Object.keys(p.estates)) {
      const sid = +sidS; const est = p.estates[sid];
      const S = w.st.settlements[sid]; const s = w.sGeo(sid);
      if (!S || !s || S.siege) continue;
      let daily = 0;
      if (est.shop && !S.famine) {
        const base = D.ESTATE_TYPES.shop.daily[s.type] || 6;
        const mult = clamp((S.wealth / Math.max(1, S.pop)) / 2.4, 0.55, 1.45) * (1 - S.unrest / 180);
        daily += base * mult;
      }
      if (est.farm) {
        const base = D.ESTATE_TYPES.farm.daily[s.type] || 3;
        daily += base * (S.famine ? 0.3 : 1);
        if (harvest && !S.famine) {
          est.goods = est.goods || {};
          const stored = Object.values(est.goods).reduce((a, b) => a + b, 0);
          const cap = est.house ? D.ESTATE_TYPES.house.storage : 30;
          const add = Math.min(cap - stored, days * (D.ESTATE_TYPES.farm.harvestGrain || 1));
          if (add > 0) est.goods.grain = (est.goods.grain || 0) + add;
        }
      }
      if (daily > 0) {
        est.rent = D.r2(Math.min(360, (est.rent || 0) + daily * days));
      }
    }
  },

  estateLoad(est) { return Object.values((est && est.goods) || {}).reduce((a, b) => a + b, 0); },

  estateSummary(p) {
    this.ensureSociety(p);
    const w = this.w;
    const list = Object.entries(p.estates).filter(([, e]) => e && (e.house || e.shop || e.farm)).map(([sid, e]) => ({
      sid: +sid, place: w.sName(+sid), house: !!e.house, shop: !!e.shop, farm: !!e.farm,
      gold: D.r2((e.gold || 0) + (e.rent || 0)), load: this.estateLoad(e), items: (e.items || []).length,
    }));
    const mf = this.myFief(p);
    const claims = (w.st.claims[p.uid] || []).length;
    return {
      list, claims,
      fief: mf ? { sid: mf.sid, name: w.sName(mf.sid), vault: D.r2(mf.fief.vault || 0) } : null,
      here: p.sid != null && p.estates[p.sid] ? {
        house: !!p.estates[p.sid].house, shop: !!p.estates[p.sid].shop, farm: !!p.estates[p.sid].farm,
        gold: D.r2(p.estates[p.sid].gold || 0), rent: D.r2(p.estates[p.sid].rent || 0),
        goods: p.estates[p.sid].goods || {}, items: (p.estates[p.sid].items || []).map((k) => ({ key: k, name: D.ITEMS[k]?.name || k })),
      } : null,
    };
  },

  cmdEstate(p, arg) {
    this.accrueEstates(p);
    if (arg) return this.cmdBuyEstate(p, arg);
    const w = this.w; const S = this.S(p);
    const lines = ['【家族产业与库房】（跨代完整传承）'];
    const claims = w.st.claims[p.uid] || [];
    if (claims.length) lines.push(`· 待领取款物：${claims.length}笔（在任意城镇输入“领取”）`);
    const mf = this.myFief(p);
    if (mf) lines.push(`· 世袭封邑：${w.sName(mf.sid)}（待收税银 ${D.money(mf.fief.vault || 0)}，输入“封邑”查看或治理）`);
    const entries = Object.entries(p.estates).filter(([, e]) => e && (e.house || e.shop || e.farm));
    if (!entries.length) lines.push('你名下尚无私产。');
    for (const [sidS, e] of entries) {
      const sid = +sidS;
      const tags = [e.house && '宅院库房', e.shop && '临街铺面', e.farm && '城郊田庄'].filter(Boolean).join('、');
      lines.push(`· ${w.sName(sid)}：${tags}｜库银 ${D.money(e.gold || 0)}${e.rent ? `（另有待收租银 ${D.money(e.rent)}）` : ''}｜存货 ${this.estateLoad(e)}/${e.house ? D.ESTATE_TYPES.house.storage : 30}｜兵甲 ${(e.items || []).length}件`);
    }
    if (S && p.sid != null) {
      const s = w.sGeo(p.sid); const here = p.estates[p.sid];
      if (here && here.rent > 0) {
        const r = D.r2(here.rent); here.rent = 0; p.gold = D.r2(p.gold + r);
        lines.push(`（你在${s.name}的管事迎上来，交清了积攒的租银 ${D.money(r)}！）`);
      }
      if (here && (here.house || here.farm)) {
        const gStr = Object.entries(here.goods || {}).filter(([, v]) => v > 0).map(([k, v]) => `${D.GOODS[k].name}×${v}`).join('、') || '无';
        const iStr = (here.items || []).map((k) => D.ITEMS[k]?.name || k).join('、') || '无';
        lines.push(`\n【${s.name}库房】库银：${D.money(here.gold || 0)}\n存货：${gStr}\n兵甲：${iStr}`);
        if (here.house) lines.push('存取指令：存入 2金 / 存入 粮食 10 / 存入 长剑 / 取出 1金 / 取出 粮食 5');
      }
      const avail = Object.entries(D.ESTATE_TYPES).filter(([k, t]) => t.cost[s.type] && !(here && here[k]));
      if (avail.length) {
        lines.push(`\n【${s.name}可购置产业】`);
        for (const [, t] of avail) lines.push(`· 置业 ${t.name.slice(2)} —— ${D.money(t.cost[s.type])}（${t.desc}）`);
      }
    }
    this.msg(p.uid, 'sys', lines.join('\n'));
  },

  cmdBuyEstate(p, arg) {
    this.accrueEstates(p);
    const w = this.w; const S = this.S(p);
    if (!S || p.sid == null) return this.msg(p.uid, 'err', '只有定居点才能置办产业。');
    if (S.siege) return this.msg(p.uid, 'err', '兵临城下，没人顾得上买卖房契。');
    if ((p.rep.s[p.sid] || 0) < -10) return this.msg(p.uid, 'err', '你在当地名声不佳，官府不准你在此置产。');
    const s = w.sGeo(p.sid);
    const key = /宅|房|库/.test(arg) ? 'house' : /铺|店|商/.test(arg) ? 'shop' : /田|庄|农/.test(arg) ? 'farm' : null;
    if (!key) return this.msg(p.uid, 'err', '用法：置业 宅院 / 置业 铺面 / 置业 田庄（输入“产业”查看当地价格）');
    const def = D.ESTATE_TYPES[key];
    const cost = def.cost[s.type];
    if (!cost) return this.msg(p.uid, 'err', `${s.name}没有可供出售的${def.name}。`);
    const est = p.estates[p.sid] || (p.estates[p.sid] = { house: false, shop: false, farm: false, gold: 0, rent: 0, goods: {}, items: [] });
    if (est[key]) return this.msg(p.uid, 'err', `你已经在${s.name}置办过${def.name}了。`);
    if (def.needHouse && !est.house) return this.msg(p.uid, 'err', `需先在${s.name}购置“宅院库房”（置业 宅院），才能置办${def.name}。`);
    if (p.gold < cost) return this.msg(p.uid, 'err', `在${s.name}购置${def.name}需${D.money(cost)}，你手头只有${D.money(p.gold)}。`);
    p.gold = D.r2(p.gold - cost); S.wealth += cost * 0.75;
    est[key] = true;
    this.repS(p, p.sid, 4); this.gainXp(p, 'trade', 5);
    this.msg(p.uid, 'good', `你在市政官的见证下签好红契，花${D.money(cost)}在${s.name}置办了${def.name}！（此产业将由家族世代继承）`);
  },

  cmdStore(p, arg) {
    this.ensureSociety(p);
    const S = this.S(p); const est = p.sid != null ? p.estates[p.sid] : null;
    if (!S || !est || !est.house) return this.msg(p.uid, 'err', '你在此地没有宅院库房。（输入“产业”查看或“置业 宅院”）');
    if (!arg) return this.msg(p.uid, 'err', '用法：存入 1金50银 / 存入 粮食 10 / 存入 长剑');
    const parts = arg.split(/\s+/);
    const amt = this.parseGiveMoney(parts.join('')) ?? (parts.length === 1 ? D.parseMoney(parts[0]) : null);
    if (amt != null && (/[金银铜钱文]/.test(arg) || (!this.findGood(parts[0]) && !this.findItem(parts[0])))) {
      if (amt <= 0) return this.msg(p.uid, 'err', '存入多少钱？');
      if (amt > D.r2(p.gold)) return this.msg(p.uid, 'err', `你身上只有${D.money(p.gold)}。`);
      p.gold = D.r2(p.gold - amt); est.gold = D.r2((est.gold || 0) + amt);
      return this.msg(p.uid, 'sys', `你将${D.money(amt)}锁进地窖铁箱。（库银现共${D.money(est.gold)}）`);
    }
    const qty = Math.max(1, parseInt(parts[1] || '1', 10) || 1);
    const g = this.findGood(parts[0]);
    if (g) {
      const have = p.goods[g] || 0; if (!have) return this.msg(p.uid, 'err', `你身上没有${D.GOODS[g].name}。`);
      const room = D.ESTATE_TYPES.house.storage - this.estateLoad(est);
      if (room <= 0) return this.msg(p.uid, 'err', '库房已经堆满了。');
      const n = Math.min(have, qty, room);
      p.goods[g] -= n; est.goods = est.goods || {}; est.goods[g] = (est.goods[g] || 0) + n;
      return this.msg(p.uid, 'sys', `你将${n}份${D.GOODS[g].name}存入库房。（库房存货 ${this.estateLoad(est)}/${D.ESTATE_TYPES.house.storage}）`);
    }
    const k = this.findItem(parts[0]); const idx = k ? p.items.indexOf(k) : -1;
    if (idx >= 0) {
      est.items = est.items || [];
      if (est.items.length >= D.ESTATE_TYPES.house.itemCap) return this.msg(p.uid, 'err', '库房的武器架已经放满了。');
      p.items.splice(idx, 1); est.items.push(k);
      return this.msg(p.uid, 'sys', `你将${D.ITEMS[k].name}存入库房妥善收好。`);
    }
    this.msg(p.uid, 'err', '你背包里没有这件东西。（已装备的请先“卸下”）');
  },

  cmdWithdraw(p, arg) {
    this.accrueEstates(p);
    const S = this.S(p); const est = p.sid != null ? p.estates[p.sid] : null;
    if (!S || !est || (!est.house && !est.farm)) return this.msg(p.uid, 'err', '你在此地没有库房。');
    if (!arg) return this.msg(p.uid, 'err', '用法：取出 1金 / 取出 粮食 10 / 取出 长剑');
    if (est.rent > 0) { est.gold = D.r2((est.gold || 0) + est.rent); est.rent = 0; }
    const parts = arg.split(/\s+/);
    const amt = this.parseGiveMoney(parts.join('')) ?? (parts.length === 1 ? D.parseMoney(parts[0]) : null);
    if (amt != null && (/[金银铜钱文]/.test(arg) || (!this.findGood(parts[0]) && !this.findItem(parts[0])))) {
      if (amt <= 0) return this.msg(p.uid, 'err', '取出多少钱？');
      if (amt > D.r2(est.gold || 0)) return this.msg(p.uid, 'err', `库房里只有${D.money(est.gold || 0)}。`);
      est.gold = D.r2(est.gold - amt); p.gold = D.r2(p.gold + amt);
      return this.msg(p.uid, 'sys', `你从库房取出了${D.money(amt)}。（库银余${D.money(est.gold)}）`);
    }
    const qty = Math.max(1, parseInt(parts[1] || '1', 10) || 1);
    const g = this.findGood(parts[0]);
    if (g) {
      const have = (est.goods && est.goods[g]) || 0;
      if (!have) return this.msg(p.uid, 'err', `库房里没有${D.GOODS[g].name}。`);
      const room = Math.max(0, this.carryCap(p) + 10 - this.load(p));
      if (room <= 0) return this.msg(p.uid, 'err', '你身上已经背不动更多货物了。');
      const n = Math.min(have, qty, room);
      est.goods[g] -= n; p.goods[g] = (p.goods[g] || 0) + n;
      return this.msg(p.uid, 'sys', `你从库房取出了${n}份${D.GOODS[g].name}。`);
    }
    const k = this.findItem(parts[0]); const idx = k && est.items ? est.items.indexOf(k) : -1;
    if (idx >= 0) {
      est.items.splice(idx, 1); p.items.push(k);
      return this.msg(p.uid, 'sys', `你从库房取出了${D.ITEMS[k].name}。`);
    }
    this.msg(p.uid, 'err', '库房里没有这件东西。');
  },

  cmdClaim(p) {
    const w = this.w; const S = this.S(p);
    if (!S || p.sid == null) return this.msg(p.uid, 'err', '请到城镇的市政厅或商栈领取款物。');
    const list = w.st.claims[p.uid];
    if (!list || !list.length) return this.msg(p.uid, 'sys', '眼下没有寄存在官府或商栈的待领款物。');
    const notes = [];
    const remain = [];
    for (const c of list) {
      if (c.gold) p.gold = D.r2(p.gold + c.gold);
      if (c.good && c.qty) {
        const est = p.estates[p.sid];
        if (est && est.house && this.estateLoad(est) + c.qty <= D.ESTATE_TYPES.house.storage) {
          est.goods = est.goods || {}; est.goods[c.good] = (est.goods[c.good] || 0) + c.qty;
          notes.push(`${c.note || ''}（${c.qty}份${D.GOODS[c.good].name}已直接存入本地库房）`);
          continue;
        }
        const room = Math.max(0, this.carryCap(p) + 12 - this.load(p));
        if (room < c.qty) { remain.push(c); notes.push(`你有${c.qty}份${D.GOODS[c.good].name}待领，但背包装不下，请腾出空间后再领。`); continue; }
        p.goods[c.good] = (p.goods[c.good] || 0) + c.qty;
      }
      if (c.item && D.ITEMS[c.item]) p.items.push(c.item);
      if (c.note) notes.push(c.note);
    }
    if (remain.length) w.st.claims[p.uid] = remain; else delete w.st.claims[p.uid];
    this.msg(p.uid, 'good', '【领取款物】\n' + notes.join('\n'));
  },

  // ------------------------------------------------------------ noble titles & barony fiefs
  cmdAudience(p, arg) {
    this.ensureSociety(p);
    const w = this.w; const S = this.S(p);
    if (!S || p.sid == null) return this.msg(p.uid, 'err', '荒郊野外可没有贵族老爷给你拜见。');
    if (S.siege) return this.msg(p.uid, 'err', '城外大军压境，领主正在城头督战，无暇接见。');
    const s = w.sGeo(p.sid); const fid = S.owner; const f = w.st.factions[fid];
    if (!f || !f.alive) return this.msg(p.uid, 'err', '此地政权崩解，无人主事。');
    const lord = w.st.npcs[S.lord];
    const who = lord ? `${w.roleTitle(lord)}${lord.name}` : '领主';
    const bounty = w.st.bounties[p.uid];
    if (bounty && bounty.fid === fid) {
      return this.cmdAtonement(p);
    }
    const frep = Math.round(p.rep.f[fid] || 0);
    const srep = Math.round(p.rep.s[p.sid] || 0);
    const merit = this.merit(p, fid);
    const isCap = f.capital === p.sid;
    const mf = this.myFief(p);

    // 1. Enfeoffment as Baron (at capital)
    if (isCap && p.knightOf === fid && !mf) {
      const tribute = /献金|捐献/.test(arg || '');
      const canFree = frep >= 55 || (frep >= 40 && merit >= 480);
      const canPay = frep >= 35 && tribute && p.gold >= 1200;
      if (canFree || canPay) {
        const villages = w.geo.settlements.filter((v) => v.type === 'village' && w.st.settlements[v.id]?.owner === fid && !w.st.settlements[v.id].siege && !w.st.fiefs[v.id]);
        if (!villages.length) return this.msg(p.uid, 'sys', `${who}叹道：“孤本欲赐你采邑，奈何眼下国内已无空余村落可封。”`);
        const v = villages[Math.floor(Math.random() * villages.length)];
        if (canPay && !canFree) { p.gold = D.r2(p.gold - 1200); f.treasury += 1200; }
        w.st.fiefs[v.id] = { uid: p.uid, name: p.name, fid, since: w.st.time, vault: 0 };
        p.title = `${v.name}男爵`;
        this.seq([p.uid], [
          `宫廷总管高声唱名，引你步入议事大殿。${who}端坐王座之上。`,
          `“${p.name}爵士，你对${f.name}的忠忱与功绩，举国皆知。今将【${v.name}】赐予你作为世袭男爵封邑，望你保境安民，永效王室！”`,
          `你接过盖着王室火漆的羊皮封地诏书，正式成为【${p.title}】！（输入“封邑”查看或前往治理）`,
        ], 'good', 1200);
        w.chronicle(`${f.name}的${who}将${v.name}赐予${p.name}，册封为${p.title}。`, 4);
        w.rumor(`${p.name}获封${v.name}男爵，一步登天成了领地贵族！`, p.sid, 4);
        if (this.sing) this.sing(p.name, 'baron', v.id);
        return;
      }
    }

    // 2. Knighthood through civil/heroic fame at capital
    if (isCap && p.knightOf !== fid && (frep >= 35 || merit >= 350 || (frep >= 22 && (p.stats.kills || 0) >= 20))) {
      p.knightOf = fid;
      if (!mf) p.title = `${f.name}骑士`;
      p.gold = D.r2(p.gold + 150);
      p.citizenship[fid] = true;
      this.seq([p.uid], [
        `你在王宫大殿单膝跪地。${who}拔出礼仪长剑，轻点你的双肩。`,
        `“凭你为${f.name}立下的赫赫声名，孤册封你为${f.name}骑士！”`,
        `你获得了头衔【${p.title}】与赏金${D.money(150)}！（继续积累本国声望至55，或声望达35后携12金“拜见 献金”，可求封世袭男爵采邑）`,
      ], 'good', 1100);
      w.chronicle(`${f.name}的${who}册封${p.name}为骑士。`, 3);
      w.rumor(`${p.name}在王都获封${f.name}骑士。`, p.sid, 3);
      return;
    }

    // 3. Honorary citizenship in town/city/capital
    if (['town', 'city', 'capital'].includes(s.type) && !p.citizenship[fid] && (srep >= 16 || frep >= 18)) {
      p.citizenship[fid] = true;
      if (!p.title) p.title = `${f.name}自由民`;
      return this.msg(p.uid, 'good', `${who}微笑着向你颔首：“${p.name}，你为本地出力颇多。即日起授予你${f.name}自由市民特许状——在本国各城市场买卖皆享行会优待！”`);
    }

    // Status & guidance report
    const hints = [];
    if (!p.citizenship[fid]) hints.push(`· 自由市民特许（享市场减税）：需本地声望≥16 或 本国声望≥18（当前本地${srep}，本国${frep}）`);
    if (p.knightOf !== fid) hints.push(`· 册封骑士：需前往王都【${w.sName(f.capital)}】拜见，且本国声望≥35（或军功≥350，或本国声望≥22且杀敌≥20）`);
    else if (!mf) hints.push(`· 世袭男爵封邑：需在王都【${w.sName(f.capital)}】拜见，本国声望≥55直接赐封（或声望≥35时输入“拜见 献金”捐纳12金助充国库）`);
    else hints.push(`· 你已是${w.sName(mf.sid)}男爵，愿你善治封邑。`);
    this.msg(p.uid, 'npc', `${who}接见了你：“${p.name}，你在${s.name}的声望为 ${srep}，在整个${f.name}的声望为 ${frep}，军功 ${merit}。”\n${hints.join('\n')}`);
  },

  cmdFief(p, arg) {
    const w = this.w; const mf = this.myFief(p);
    if (!mf) return this.msg(p.uid, 'err', '你还没有获封采邑。（先获封骑士，再提高本国声望去王都“拜见”君主求封男爵）');
    const S = w.st.settlements[mf.sid]; const s = w.sGeo(mf.sid);
    if (!S) return this.msg(p.uid, 'err', '你的封邑已不复存在。');
    const here = p.sid === mf.sid;
    const sub = (arg || '').trim();
    if (/收税|领税|提款/.test(sub)) {
      if (!here) return this.msg(p.uid, 'err', `须亲自前往封邑【${s.name}】才能向庄头收取税银。`);
      const v = D.r2(mf.fief.vault || 0);
      if (v <= 0) return this.msg(p.uid, 'sys', '封邑账房里暂时还没有积攒下新税银。');
      mf.fief.vault = 0; p.gold = D.r2(p.gold + v);
      return this.msg(p.uid, 'good', `${s.name}的庄头捧来账册与钱匣，你收下了封邑税银 ${D.money(v)}。`);
    }
    if (/赈济|赈灾|施粮/.test(sub)) {
      if (!here) return this.msg(p.uid, 'err', `须亲自到【${s.name}】开仓放粮赈济。`);
      if ((p.goods.grain || 0) >= 8) {
        p.goods.grain -= 8; S.stock.grain += 16; S.famine = 0; S.unrest = Math.max(0, S.unrest - 12);
        this.repS(p, mf.sid, 6);
        return this.msg(p.uid, 'good', `你在${s.name}开仓施放8份粮食，饥民含泪叩谢，村中民心大定！（饥荒解除，民怨下降）`);
      }
      if (p.gold >= 60) {
        p.gold = D.r2(p.gold - 60); S.stock.grain += 15; S.wealth += 40; S.famine = 0; S.unrest = Math.max(0, S.unrest - 12);
        this.repS(p, mf.sid, 6);
        return this.msg(p.uid, 'good', `你出资60银为${s.name}购粮施粥，村民们感念男爵恩德！（民怨下降）`);
      }
      return this.msg(p.uid, 'err', '赈济封邑需携带至少8份粮食，或60银善款。');
    }
    if (/募兵|征兵|设防/.test(sub)) {
      if (!here) return this.msg(p.uid, 'err', `须亲自在【${s.name}】召集青壮编练乡勇。`);
      if (p.gold < 100) return this.msg(p.uid, 'err', '编练乡勇购置矛盾需 1金（100银）。');
      if (S.garrison >= 90) return this.msg(p.uid, 'sys', `${s.name}的乡勇守备已颇为充足（${Math.round(S.garrison)}人）。`);
      p.gold = D.r2(p.gold - 100); S.garrison += 12; S.baseGarrison = Math.min(85, S.baseGarrison + 4);
      this.repS(p, mf.sid, 4);
      return this.msg(p.uid, 'good', `你花费1金在${s.name}挑选青壮、分发长矛圆盾，守备兵力增至约${Math.round(S.garrison)}人，足以震慑盗匪！`);
    }
    const lines = [
      `【男爵封邑 · ${s.name}】（隶属${w.fName(S.owner)}）`,
      `人口：约${Math.round(S.pop)}人　治安：${S.unrest > 50 ? '动荡' : S.unrest > 25 ? '微有怨言' : '安宁'}（民怨${Math.round(S.unrest)}）　守备：${Math.round(S.garrison)}人`,
      `粮储：约够吃${Math.round(w.foodDays(mf.sid))}天${S.famine ? '　⚠ 正在闹饥荒！' : ''}${S.disease > 0.1 ? '　⚠ 有疫病！' : ''}`,
      `账房待收税银：${D.money(mf.fief.vault || 0)}（封邑税赋每日自动入账，上限2金80银）`,
      here ? '治理指令：封邑 收税 / 封邑 赈济（耗8粮食或60银安抚灾民） / 封邑 募兵（耗1金扩充12名乡勇）' : `（前往【${s.name}】后可执行：封邑 收税 / 封邑 赈济 / 封邑 募兵）`,
    ];
    this.msg(p.uid, 'sys', lines.join('\n'));
  },
};

module.exports = { society: SOCIETY };
