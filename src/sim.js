'use strict';
// The living world: economy, population, weather, factions, wars, bandits, monsters,
// caravans, rumors and contracts. Runs on its own clock regardless of players.
const { RNG } = require('./rng');
const D = require('./data');
const names = require('./names');
const WG = require('./worldgen');

const STATE_VERSION = 2;
const rng = new RNG();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r1 = (v) => Math.round(v * 10) / 10;

// Seasonal grain yield by month (harvest concentrated in late summer / autumn).
const GRAIN_SEASON = [0, 0, 0.1, 0.3, 0.4, 0.6, 0.9, 2.2, 2.6, 1.4, 0.3, 0];
const GRAIN_NORM = GRAIN_SEASON.reduce((a, b) => a + b, 0) / 12;

class World {
  constructor(geo, state) {
    this.geo = geo;
    this.st = state;
    for (const k of ['notes', 'guilds', 'claims', 'fiefs', 'bounties', 'slain', 'parties']) if (!state[k]) state[k] = {};
    // Both levels are keyed by account IDs, including when loaded from JSON.
    state.friends = Object.assign(Object.create(null), state.friends);
    for (const uid of Object.keys(state.friends)) state.friends[uid] = Object.assign(Object.create(null), state.friends[uid]);
    if (!Array.isArray(state.ballads)) state.ballads = [];
    this.hooks = { local: () => {}, chronicle: () => {}, rumor: () => {} };
    this.edgeTiles = geo.edges.map((e) => new Set(e.path));
    this.flavor = null; // optional async flavor-event provider (LLM)
    this.terrainInit();
  }

  addBallad(b) {
    if (!b || !b.verse) return;
    const e = { t: this.st.time, date: this.dateStr(), ...b };
    this.st.ballads.push(e);
    if (this.st.ballads.length > 18) this.st.ballads.shift();
    return e;
  }

  addClaim(uid, item) {
    if (!uid) return;
    const list = this.st.claims[uid] || (this.st.claims[uid] = []);
    list.push({ t: this.st.time, ...item });
    if (list.length > 40) list.shift();
  }

  // ------------------------------------------------------------------ creation
  static create(seed) {
    const geo = WG.generateWorld(seed);
    const st = {
      version: STATE_VERSION, worldgen: WG.WORLDGEN_VERSION, seed,
      time: (3 * D.DAYS_PER_MONTH) * D.MIN_PER_DAY + 8 * 60, // year 0, April 1st, 08:00
      nextId: 1, factions: {}, settlements: {}, npcs: {}, caravans: {}, gangs: {}, armies: {}, monsters: {},
      rumors: [], chronicle: [], contracts: {}, fronts: [], ruins: {}, lore: {}, foodScale: 1,
      lastReal: Date.now(), created: Date.now(),
    };
    const w = new World(geo, st);
    w.initFactions();
    w.initSettlements();
    w.calibrate();
    // Pre-history: let the world run for a while so it has momentum and a past.
    w.quiet = true; w._prehistory = true;
    const days = 400;
    for (let d = 0; d < days * 24; d++) w.advanceHour();
    w._prehistory = false; w.quiet = false;
    w.chronicle('新的一年里，各国表面上相安无事，但边境的摩擦从未停止。', 2);
    return w;
  }

  static load(state) {
    const geo = WG.generateWorld(state.seed);
    return new World(geo, state);
  }

  id(prefix) { return prefix + (this.st.nextId++); }

  initFactions() {
    const { geo, st } = this;
    geo.factions.forEach((f, i) => {
      const cap = geo.settlements[f.capital];
      const house = names.SUR[rng.int(0, names.SUR.length - 1)];
      st.factions[f.id] = {
        id: f.id, name: f.name, type: f.type, color: D.FACTION_COLORS[i % D.FACTION_COLORS.length],
        capital: cap.id, house, rulerId: null, treasury: f.type === 'free' ? 2500 : 2000,
        relations: {}, wars: {}, weariness: 0, alive: true,
      };
    });
    const ids = Object.keys(st.factions);
    for (const a of ids) for (const b of ids) if (a !== b) {
      const v = st.factions[b].relations[a];
      st.factions[a].relations[b] = v !== undefined ? v : rng.int(-25, 35);
    }
  }

  rulerTitle(f, gender) {
    if (f.type === 'free') return '执政官';
    if (f.name.endsWith('公国')) return gender === 'f' ? '女公爵' : '公爵';
    if (f.name.endsWith('侯国')) return gender === 'f' ? '女侯爵' : '侯爵';
    return gender === 'f' ? '女王' : '国王';
  }

  newNpc(o) {
    const pn = names.personName(rng, o.gender);
    const id = this.id('n');
    let name = pn.name;
    if (o.house) name = pn.name.split('·')[0].replace(/“.*”/, '') + '·' + o.house;
    const npc = {
      id, name, gender: pn.gender, role: o.role, sid: o.sid, faction: o.faction ?? null,
      age: o.age ?? rng.int(22, 60), alive: true, house: o.house || null,
      traits: { ambition: rng.next(), honor: rng.next(), greed: rng.next(), courage: rng.next(), kindness: rng.next() },
      rel: {}, mem: [],
    };
    this.st.npcs[id] = npc;
    return npc;
  }

  roleTitle(npc) {
    const s = this.geo.settlements[npc.sid];
    const f = npc.faction != null ? this.st.factions[npc.faction] : null;
    switch (npc.role) {
      case 'ruler': return f ? this.rulerTitle(f, npc.gender) : '统治者';
      case 'lord':
        if (!s) return '领主';
        if (s.type === 'village') return '村长';
        if (s.type === 'castle') return '城堡主';
        if (s.type === 'monastery') return '修道院长';
        if (s.type === 'town') return '镇长';
        return '城主';
      case 'captain': return '卫队长';
      case 'merchant': return '商人';
      case 'smith': return '铁匠';
      case 'priest': return s && s.type === 'monastery' ? '修士' : '神父';
      case 'innkeeper': return s && s.type === 'village' ? '酒馆老板' : '旅店老板';
      case 'commander': return '将军';
      default: return '居民';
    }
  }

  initSettlements() {
    const { geo, st } = this;
    for (const s of geo.settlements) {
      if (s.type === 'ruin') {
        st.ruins[s.id] = { treasure: rng.int(80, 400), danger: rng.int(1, 3), looted: 0 };
        continue;
      }
      const T = D.SETTLEMENT_TYPES[s.type];
      const pop = rng.int(T.pop[0], T.pop[1]);
      const S = {
        id: s.id, owner: s.faction, pop, wealth: pop * rng.float(0.6, 1.2), unrest: rng.int(8, 25),
        stock: {}, prices: {}, garrison: 0, baseGarrison: 0, disease: 0, famine: 0, harvestQ: 1,
        lord: null, npcs: [], siege: null, weather: '晴', founded: true,
      };
      S.baseGarrison = Math.round(pop * 0.02 + ({ capital: 220, city: 120, castle: 160, town: 25, village: 4, monastery: 2 }[s.type] || 0));
      if (st.factions[s.faction] && st.factions[s.faction].type === 'free' && st.factions[s.faction].capital === s.id) S.baseGarrison = Math.round(S.baseGarrison * 2.2);
      S.garrison = S.baseGarrison;
      st.settlements[s.id] = S;
      const f = st.factions[s.faction];
      const isCapital = f && f.capital === s.id;
      const lord = this.newNpc({ role: isCapital ? 'ruler' : 'lord', sid: s.id, faction: s.faction, house: isCapital ? f.house : (s.type === 'village' || s.type === 'monastery' ? null : names.SUR[rng.int(0, names.SUR.length - 1)]), gender: s.type === 'monastery' ? 'm' : undefined });
      S.lord = lord.id; S.npcs.push(lord.id);
      if (isCapital) f.rulerId = lord.id;
      const roles = {
        capital: ['captain', 'merchant', 'smith', 'priest', 'innkeeper'],
        city: ['captain', 'merchant', 'smith', 'priest', 'innkeeper'],
        town: ['merchant', 'smith', 'priest', 'innkeeper'],
        village: ['priest', 'innkeeper', 'smith'].filter(() => rng.chance(0.6)),
        castle: ['captain', 'smith'],
        monastery: ['priest'],
      }[s.type] || [];
      for (const r of roles) { const n = this.newNpc({ role: r, sid: s.id, faction: s.faction, gender: r === 'priest' ? 'm' : undefined }); S.npcs.push(n.id); }
      // initial stocks
      for (const g of D.GOOD_KEYS) S.stock[g] = this.consumption(s.id, g) * rng.float(12, 30) + rng.int(0, 8);
      S.stock.grain += pop / 20 * 30;
    }
    this.recomputeAllPrices();
  }

  // Scale food production so the world as a whole produces ~10% more food than it eats.
  calibrate() {
    // Each settlement's hinterland feeds most of it; villages produce a surplus that
    // flows to towns and cities along the roads. Geography still matters (pow 0.75).
    const target = { village: 1.3, town: 0.85, city: 0.7, capital: 0.65, castle: 0.6, monastery: 1.1 };
    const local = {};
    for (const s of this.geo.settlements) {
      const S = this.st.settlements[s.id]; if (!S) continue;
      S.fert = 1;
      const p = this.rawProduction(s.id, 6, true);
      local[s.id] = p.grain / (GRAIN_SEASON[6] / GRAIN_NORM) + p.fish + p.meat;
      S.fert = clamp(Math.pow(target[s.type] * (S.pop / 20) / Math.max(0.2, local[s.id]), 0.75), 0.3, 10);
    }
    let prod = 0, cons = 0;
    for (const s of this.geo.settlements) {
      const S = this.st.settlements[s.id]; if (!S) continue;
      cons += S.pop / 20; const p = this.rawProduction(s.id, 6, true);
      prod += p.grain / (GRAIN_SEASON[6] / GRAIN_NORM) + p.fish + p.meat;
    }
    const k = (cons * 1.18) / Math.max(1, prod);
    for (const S of Object.values(this.st.settlements)) S.fert = clamp(S.fert * k, 0.3, 14);
  }

  // ------------------------------------------------------------------ time helpers
  get day() { return Math.floor(this.st.time / D.MIN_PER_DAY); }
  get hour() { return Math.floor((this.st.time % D.MIN_PER_DAY) / 60); }
  get month() { return Math.floor(this.day / D.DAYS_PER_MONTH) % D.MONTHS_PER_YEAR; }
  get year() { return D.START_YEAR + Math.floor(this.day / D.DAYS_PER_YEAR); }
  get season() { return D.SEASONS[this.month]; }
  isWinter() { return this.season === '冬'; }
  timeStr(t = this.st.time) {
    const day = Math.floor(t / D.MIN_PER_DAY), m = Math.floor(day / D.DAYS_PER_MONTH) % 12;
    const y = D.START_YEAR + Math.floor(day / D.DAYS_PER_YEAR), dd = (day % D.DAYS_PER_MONTH) + 1;
    const h = Math.floor((t % D.MIN_PER_DAY) / 60), mi = Math.floor(t % 60);
    return `王国历${y}年${D.MONTH_NAMES[m]}${dd}日 ${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
  }
  dateStr(t = this.st.time) { return this.timeStr(t).split(' ')[0]; }
  partOfDay() {
    const h = this.hour;
    if (h < 5) return '深夜'; if (h < 7) return '黎明'; if (h < 11) return '上午'; if (h < 13) return '正午';
    if (h < 17) return '下午'; if (h < 19) return '黄昏'; if (h < 22) return '夜晚'; return '深夜';
  }

  // ------------------------------------------------------------------ main loop
  // Advance by a number of game minutes, running hourly/daily ticks as they are crossed.
  advance(minutes) {
    const target = this.st.time + minutes;
    while (this.st.time < target) {
      const nextHour = (Math.floor(this.st.time / 60) + 1) * 60;
      if (nextHour <= target) { this.st.time = nextHour; this.hourTick(); }
      else { this.st.time = target; }
    }
  }
  advanceHour() { this.st.time = (Math.floor(this.st.time / 60) + 1) * 60; this.hourTick(); }

  hourTick() {
    try {
      this.moveCaravans();
      this.moveGangs();
      this.moveArmies();
      this.moveMonsters();
      if (this.hour % 6 === 0) this.spreadRumors();
      if (this.hour === 0) this.dayTick();
    } catch (e) { console.error('hourTick error', e); }
  }

  dayTick() {
    this.updateFronts();
    for (const sid in this.st.settlements) this.settlementDay(+sid);
    this.tradeDiffusion();
    this.recomputeAllPrices();
    this.diseaseSpread();
    this.factionsDay();
    this.armiesDay();
    this.patrolsDay();
    this.monstersDay();
    this.spawnDay();
    this.npcDay();
    this.contractsDay();
    this.eventsDay();
    this.terrainDay();
    if (this.day % 7 === 0) this.politicsWeek();
    this.cleanup();
    if (this.onDay) { try { this.onDay(); } catch (e) { console.error('onDay', e); } }
  }

  // ------------------------------------------------------------------ logging
  chronicle(text, imp = 3) {
    const e = { t: this.st.time, text, imp };
    this.st.chronicle.push(e);
    if (this.st.chronicle.length > 300) this.st.chronicle.splice(0, this.st.chronicle.length - 300);
    if (!this.quiet) this.hooks.chronicle(e);
  }
  rumor(text, sid, imp = 2, opts = {}) {
    if (sid == null || sid < 0) return;
    const r = { id: this.id('r'), text, origin: sid, t: this.st.time, imp, known: { [sid]: this.st.time }, hops: { [sid]: 0 }, tag: opts.tag || null };
    this.st.rumors.push(r);
    if (this.st.rumors.length > 350) this.st.rumors.splice(0, this.st.rumors.length - 350);
    if (!this.quiet) this.hooks.rumor(r);
    return r;
  }
  local(x, y, text, radius = 0) { if (!this.quiet) this.hooks.local(x, y, text, radius); }

  spreadRumors() {
    const now = this.st.time;
    for (const r of this.st.rumors) {
      const maxHops = r.imp * 2 + 1;
      for (const sidS of Object.keys(r.known)) {
        if (r.known[sidS] > now) continue;
        const sid = +sidS, h = r.hops[sid] || 0;
        if (h >= maxHops) continue;
        for (const a of this.geo.adj[sid]) {
          if (r.known[a.to] !== undefined) continue;
          const delay = a.hours * rng.float(1.0, 2.2) * (r.imp >= 4 ? 0.6 : 1) + rng.float(1, 8);
          r.known[a.to] = now + delay * 60; r.hops[a.to] = h + 1;
        }
      }
    }
  }
  rumorsAt(sid, limit = 8) {
    const now = this.st.time;
    return this.st.rumors.filter((r) => r.known[sid] !== undefined && r.known[sid] <= now)
      .sort((a, b) => b.t - a.t).slice(0, limit);
  }

  // ------------------------------------------------------------------ geography helpers
  xy(i) { return { x: i % WG.W, y: Math.floor(i / WG.W) }; }
  tileIdx(x, y) { return y * WG.W + x; }
  sAt(x, y) { const v = this.geo.tileSet[this.tileIdx(x, y)]; return v >= 0 ? v : null; }
  sGeo(sid) { return this.geo.settlements[sid]; }
  sName(sid) { return this.geo.settlements[sid].name; }
  fName(fid) { const f = this.st.factions[fid]; return f ? f.name : '无主之地'; }
  nearestSettlement(x, y, filter) {
    let best = null, bd = Infinity;
    for (const s of this.geo.settlements) {
      if (filter && !filter(s)) continue;
      const d = Math.hypot(s.x - x, s.y - y); if (d < bd) { bd = d; best = s; }
    }
    return best ? { s: best, d: bd } : null;
  }
  dirName(fx, fy, tx, ty) {
    const dx = tx - fx, dy = ty - fy;
    if (!dx && !dy) return '此处';
    const a = Math.atan2(-dy, dx) * 180 / Math.PI;
    const dirs = ['东', '东北', '北', '西北', '西', '西南', '南', '东南'];
    return dirs[Math.round(((a + 360) % 360) / 45) % 8];
  }
  biomeAt(x, y) { return this.geo.biome[this.tileIdx(x, y)]; }
  passable(x, y) { if (!WG.inb(x, y)) return false; const b = D.BIOMES[this.biomeAt(x, y)]; return !b.water && isFinite(b.move); }

  // Settlement-to-settlement route over the road graph.
  route(from, to, edgeOk) {
    const dist = {}, prev = {}; const h = new WG.Heap();
    dist[from] = 0; h.push(0, from);
    while (h.size) {
      const [d, c] = h.pop(); if (c === to) break; if (d > dist[c]) continue;
      for (const a of this.geo.adj[c]) {
        if (edgeOk && !edgeOk(this.geo.edges[a.edge])) continue;
        const nd = d + a.hours; if (dist[a.to] === undefined || nd < dist[a.to]) { dist[a.to] = nd; prev[a.to] = { from: c, edge: a.edge }; h.push(nd, a.to); }
      }
    }
    if (dist[to] === undefined) return null;
    const legs = []; let c = to;
    while (c !== from) { legs.push(prev[c]); c = prev[c].from; }
    legs.reverse();
    const tiles = []; let cur = from;
    for (const l of legs) {
      const e = this.geo.edges[l.edge];
      const p = e.a === cur ? e.path : e.path.slice().reverse();
      for (let k = tiles.length ? 1 : 0; k < p.length; k++) tiles.push(p[k]);
      cur = e.a === cur ? e.b : e.a;
    }
    return { tiles, hours: dist[to], stops: legs.length };
  }
  routeHours(from, to) { const r = this.route(from, to); return r ? r.hours : Infinity; }

  // ------------------------------------------------------------------ weather
  updateFronts() {
    const st = this.st, m = this.month;
    for (const f of st.fronts) { f.x += f.vx; f.y += f.vy; f.life--; f.strength = clamp(f.strength + rng.float(-0.12, 0.1), 0.2, 1.2); }
    st.fronts = st.fronts.filter((f) => f.life > 0 && f.x < WG.W + 8);
    const rate = [0.35, 0.3, 0.35, 0.4, 0.35, 0.25, 0.2, 0.2, 0.35, 0.5, 0.5, 0.4][m];
    if (st.fronts.length < 6 && rng.chance(rate)) {
      st.fronts.push({ x: -4, y: rng.int(0, WG.H), r: rng.int(5, 11), strength: rng.float(0.4, 1.1), vx: rng.float(2, 5), vy: rng.float(-1, 1), life: rng.int(8, 20) });
    }
  }
  weatherAt(x, y) {
    const m = this.month, season = D.SEASONS[m];
    let rain = 0;
    for (const f of this.st.fronts) { const d = Math.hypot(f.x - x, f.y - y); if (d < f.r) rain = Math.max(rain, f.strength * (1 - d / f.r * 0.5)); }
    const north = 1 - y / WG.H;
    const temp = [-2, 0, 5, 10, 15, 20, 24, 23, 18, 11, 5, 0][m] - north * 10 + (this.hour > 10 && this.hour < 17 ? 3 : -2);
    const hash = Math.sin((x * 12.9898 + y * 78.233 + this.day * 3.17)) * 43758.5453;
    const noise = hash - Math.floor(hash);
    let kind;
    if (rain > 0.85) kind = temp <= 0 ? '暴风雪' : '暴雨';
    else if (rain > 0.45) kind = temp <= 1 ? '雪' : '雨';
    else if (rain > 0.2) kind = '阴';
    else if (season === '秋' && noise < 0.2 && this.hour < 10) kind = '雾';
    else if (noise < 0.25) kind = '多云';
    else kind = season === '夏' && temp > 22 ? '晴热' : '晴';
    if (temp <= -5 && kind === '晴') kind = '严寒';
    return { kind, temp: Math.round(temp), rain };
  }

  // ------------------------------------------------------------------ economy
  consumption(sid, g) {
    const S = this.st.settlements[sid]; if (!S) return 0;
    const p = S.pop, winter = this.isWinter(), summer = this.season === '夏';
    const atWar = this.atWarAny(S.owner);
    switch (g) {
      case 'grain': return p / 20 * 0.62;
      case 'fish': return p / 20 * 0.2;
      case 'meat': return p / 20 * 0.18;
      case 'ale': return p / 120;
      case 'salt': return p / 450;
      case 'cloth': return p / 500;
      case 'tools': return p / 900;
      case 'timber': return p / 260 * (winter ? 1.8 : 1);
      case 'furs': return p / 900 * (winter ? 3 : summer ? 0.2 : 1);
      case 'herbs': return p / 1200 + S.disease * p / 150;
      case 'weapons': return S.garrison / 300 * (atWar ? 4 : 1);
      case 'ore': return 0;
      default: return 0;
    }
  }
  targetStock(sid, g) {
    const c = this.consumption(sid, g);
    if (g === 'ore') { const t = this.sGeo(sid).type; return ['town', 'city', 'capital'].includes(t) ? this.st.settlements[sid].pop / 60 : 15; }
    return Math.max(12, c * 20);
  }
  price(sid, g) {
    const S = this.st.settlements[sid]; const base = D.GOODS[g].base;
    const tgt = this.targetStock(sid, g), stock = S.stock[g] || 0;
    return Math.max(1, Math.round(base * clamp(Math.pow(tgt / (stock + tgt * 0.05), 0.65), 0.35, 5) * 10) / 10);
  }
  recomputeAllPrices() {
    for (const sid in this.st.settlements) { const S = this.st.settlements[sid]; for (const g of D.GOOD_KEYS) S.prices[g] = this.price(+sid, g); }
  }
  foodDays(sid) {
    const S = this.st.settlements[sid]; const need = S.pop / 20;
    return (S.stock.grain + S.stock.fish + S.stock.meat) / Math.max(0.1, need);
  }

  rawProduction(sid, month = this.month, ignoreQ = false) {
    const s = this.sGeo(sid), S = this.st.settlements[sid], R = s.region;
    const sum = (k) => { let v = 0; for (const b in R.b) v += (D.BIOMES[b][k] || 0) * R.b[b]; return v; };
    const labor = clamp(S.pop / Math.max(1, R.tiles * 30), 0.3, 1.2);
    const season = D.SEASONS[month], winter = season === '冬';
    const q = ignoreQ ? 1 : S.harvestQ;
    const p = {
      grain: sum('grain') * 3.0 * (S.fert || 1) * (GRAIN_SEASON[month] / GRAIN_NORM) * q * labor,
      meat: sum('meat') * 1.0 * labor * ((S.fert || 1) * 0.5 + 0.5),
      fish: (R.coastal * 1.3 + R.river * 0.5 + R.lake * 0.7) * (winter ? 0.6 : 1) * labor * ((S.fert || 1) * 0.5 + 0.5),
      timber: sum('timber') * 1.4 * labor,
      furs: sum('furs') * 1.0 * (winter ? 1.5 : 1) * labor,
      herbs: sum('herbs') * 1.0 * (winter ? 0.3 : 1) * labor + (s.type === 'monastery' ? 1.5 : 0),
      ore: sum('ore') * 2.0 * labor,
      salt: R.coastal * 0.3 * (season === '夏' ? 1.5 : winter ? 0.3 : 1) * labor,
    };
    if (!ignoreQ) {
      // monsters near the settlement cut livestock
      for (const mid in this.st.monsters) { const m = this.st.monsters[mid]; if (Math.hypot(m.x - s.x, m.y - s.y) <= 2.5) p.meat *= 0.5; }
      if (S.siege) for (const k in p) p[k] *= 0.3;
    }
    return p;
  }

  settlementDay(sid) {
    const s = this.sGeo(sid), S = this.st.settlements[sid];
    const w = this.weatherAt(s.x, s.y); S.weather = w.kind;
    const m = this.month;
    // harvest quality evolves with weather during the growing season
    if (m === 1) S.harvestQ = clamp(1 + rng.gauss(0, 0.08), 0.8, 1.2);
    if (m >= 2 && m <= 8) {
      S.harvestQ += (1.03 - S.harvestQ) * 0.025; // crops recover in normal weather
      if (w.kind === '暴雨') S.harvestQ -= m >= 7 ? 0.02 : 0.008;
      else if (w.kind === '雨' || w.kind === '阴') { S.dry = 0; S.harvestQ += 0.002; }
      else { S.dry = (S.dry || 0) + 1; if (m >= 5 && m <= 7 && S.dry > 15) S.harvestQ -= 0.008; }
      if (m >= 3 && m <= 4 && w.temp < -2) S.harvestQ -= 0.004; // late frost
      S.harvestQ = clamp(S.harvestQ, 0.25, 1.35);
      if (S.dry === 25 && !this.quiet) this.rumor(`${s.name}一带已经快一个月没下雨了，庄稼都快旱死了。`, sid, 2, { tag: 'drought' });
    }
    // production
    const p = this.rawProduction(sid);
    for (const g in p) S.stock[g] = (S.stock[g] || 0) + p[g];
    // crafting in towns
    const art = ['town', 'city', 'capital'].includes(s.type) ? S.pop / 400 : 0;
    if (art) {
      const tools = Math.min(art * 0.5, S.stock.ore / 2, S.stock.timber); S.stock.tools += tools; S.stock.ore -= tools * 2; S.stock.timber -= tools;
      const weap = Math.min(art * 0.15, S.stock.ore / 3, S.stock.tools); S.stock.weapons += weap; S.stock.ore -= weap * 3; S.stock.tools -= weap * 0.5;
      S.stock.cloth += S.pop / 350;
      const ale = Math.min(S.pop / 150, S.stock.grain * 0.05); S.stock.ale += ale; S.stock.grain -= ale * 0.5;
    } else {
      const g = (s.region.b.G || 0); S.stock.cloth += g * 0.15;
      const ale = Math.min(S.pop / 300, S.stock.grain * 0.03); S.stock.ale += ale; S.stock.grain -= ale * 0.5;
      if (s.type === 'village' && (s.region.b.H || s.region.b.M)) { const t = Math.min(0.5, S.stock.ore / 3); S.stock.tools += t; S.stock.ore -= t * 2; }
    }
    // consumption
    const need = S.pop / 20 * (this.isWinter() ? 1.1 : 1);
    let remaining = need;
    const foods = D.FOOD_KEYS.slice().sort((a, b) => S.prices[a] - S.prices[b]);
    for (const g of foods) { const take = Math.min(S.stock[g], remaining); S.stock[g] -= take; remaining -= take; }
    for (const g of D.GOOD_KEYS) if (!D.GOODS[g].food) S.stock[g] = Math.max(0, S.stock[g] - this.consumption(sid, g));
    for (const g of D.GOOD_KEYS) { S.stock[g] = Math.max(0, S.stock[g] * (D.GOODS[g].food ? 0.9992 : 0.9995)); } // spoilage
    // famine / growth
    const short = remaining / need;
    if (short > 0.05) {
      S.famine++; S.fedDays = 0;
      const deaths = Math.round(S.pop * 0.004 * short * (S.famine > 10 ? 1.6 : 1));
      S.pop = Math.max(10, S.pop - deaths);
      S.unrest += 2.5 * short;
      if (S.famine === 3) {
        this.rumor(`${s.name}闹起了饥荒，粮仓见底，已有人饿死。`, sid, s.type === 'village' ? 2 : 3, { tag: 'famine' });
        if (S.pop > 2000 && this.st.time - (S.famineChron || -1e9) > 60 * D.MIN_PER_DAY) { this.chronicle(`${s.name}爆发饥荒。`, 3); S.famineChron = this.st.time; }
      }
    } else if (S.famine > 0) {
      S.fedDays = (S.fedDays || 0) + 1;
      if (S.fedDays >= 5) { if (S.famine >= 3) this.rumor(`${s.name}的饥荒总算缓解了。`, sid, 2); S.famine = 0; }
    } else {
      S.pop += S.pop * 0.00009 * (1 - S.unrest / 100) * (S.disease > 0.1 ? 0 : 1);
    }
    // disease
    if (S.disease > 0) {
      const herbsOk = S.stock.herbs > this.consumption(sid, 'herbs') * 2;
      const deaths = Math.round(S.pop * 0.003 * S.disease * (herbsOk ? 0.6 : 1));
      S.pop = Math.max(10, S.pop - deaths);
      S.disease = clamp(S.disease + rng.float(-0.05, 0.035) + (S.famine ? 0.02 : 0) - (herbsOk ? 0.01 : 0), 0, 1);
      if (S.disease < 0.03) { S.disease = 0; S.immuneUntil = this.st.time + D.MIN_PER_DAY * 300; this.rumor(`${s.name}的瘟疫已经平息。`, sid, 2); }
    } else if (!(S.immuneUntil > this.st.time)) {
      const crowd = { capital: 3, city: 2, town: 1, village: 0.3 }[s.type] || 0.2;
      if (rng.chance(0.00012 * crowd * (this.isWinter() ? 1.6 : 1) * (S.famine ? 3 : 1))) this.startPlague(sid);
    }
    // festivals & tournaments expiration
    if (S.tourney && this.st.time >= S.tourney.until) {
      if (!S.tourney.winner && !this.quiet) {
        const champ = names.personName(rng, 'm').name + '爵士';
        this.rumor(`${champ}在${s.name}的比武大会中连败数人，夺走了头筹。`, sid, 3, { tag: 'tourney' });
      }
      S.tourney = null;
    }
    if (S.fairUntil && this.st.time >= S.fairUntil) S.fairUntil = 0;
    // wealth, taxes & unrest
    const f = this.st.factions[S.owner];
    const urb = { capital: 1.9, city: 1.7, town: 1.35, village: 0.7, castle: 0.6, monastery: 0.9 }[s.type] || 1;
    S.wealth += S.pop * 0.015 * urb * (1 - S.unrest / 150) * (S.famine ? 0.4 : 1) * (S.siege ? 0.2 : 1) * (S.fairUntil > this.st.time ? 1.25 : 1);
    S.wealth = Math.max(0, S.wealth * 0.996);
    if (f) {
      const fm = f.type === 'free' ? 1.8 : 1;
      const tax = Math.min(S.wealth * 0.05 * fm, S.pop * 0.012 * fm * (1 - S.unrest / 200));
      S.wealth -= tax;
      const fief = this.st.fiefs[sid];
      if (fief && fief.fid === S.owner && !S.siege) {
        const share = D.r2(clamp(tax * 0.4, 1.5, 16));
        f.treasury += Math.max(0, tax - share);
        fief.vault = D.r2(Math.min(280, (fief.vault || 0) + share));
      } else {
        f.treasury += tax;
      }
    }
    const foodP = (S.prices.grain / D.GOODS.grain.base);
    const target = 10 + Math.max(0, foodP - 1.3) * 12 + (S.famine ? 25 : 0) + (S.disease * 25) + (this.atWarAny(S.owner) ? 8 : 0) + (S.siege ? 20 : 0);
    S.unrest = clamp(S.unrest + (target - S.unrest) * 0.05 + rng.float(-0.8, 0.8), 0, 100);
    // garrison regenerates slowly if the treasury can pay
    if (f && f.treasury > 0 && !S.siege) S.garrison += (S.baseGarrison - S.garrison) * 0.02;
    if (S.unrest > 88 && rng.chance(0.03) && !S.siege) this.revolt(sid);
  }

  startPlague(sid) {
    const S = this.st.settlements[sid]; S.disease = rng.float(0.25, 0.6);
    const s = this.sGeo(sid);
    this.rumor(`${s.name}出现了怪病，病人高烧、身上起黑斑……有人说是瘟疫。`, sid, 4, { tag: 'plague' });
    this.chronicle(`瘟疫在${s.name}爆发。`, 4);
  }

  diseaseSpread() {
    for (const sid in this.st.settlements) {
      const S = this.st.settlements[sid]; if (S.disease < 0.2) continue;
      for (const a of this.geo.adj[sid]) {
        const T = this.st.settlements[a.to]; if (!T || T.disease > 0 || T.immuneUntil > this.st.time) continue;
        if (rng.chance(0.022 * S.disease * (this.edgeBlocked(this.geo.edges[a.edge]) ? 0.2 : 1))) {
          T.disease = rng.float(0.15, 0.4);
          this.rumor(`从${this.sName(+sid)}来的旅人把瘟疫带到了${this.sName(a.to)}。`, a.to, 3, { tag: 'plague' });
        }
      }
    }
  }

  revolt(sid) {
    const s = this.sGeo(sid), S = this.st.settlements[sid];
    const men = Math.round(S.pop * 0.03 + 10);
    const lord = this.st.npcs[S.lord];
    this.rumor(`${s.name}的民众忍无可忍，揭竿而起！${lord ? lord.name : '领主'}的宅邸被焚烧。`, sid, 4, { tag: 'revolt' });
    this.chronicle(`${s.name}爆发民变。`, 4);
    S.unrest = 45; S.wealth *= 0.6; S.garrison *= 0.5;
    if (Object.keys(this.st.gangs).length < 14) this.spawnGang(sid, men, '起义军');
  }

  edgeBlocked(e) {
    const A = this.st.settlements[e.a], B = this.st.settlements[e.b];
    if (!A || !B) return true;
    if (A.siege || B.siege) return true;
    if (this.atWar(A.owner, B.owner)) return true;
    const tiles = this.edgeTiles[e.id];
    for (const gid in this.st.gangs) { const g = this.st.gangs[gid]; if (tiles.has(this.tileIdx(g.x, g.y)) && g.men >= 5) return true; }
    return false;
  }

  // Small-scale peddler trade along every open road (beyond explicit caravans).
  tradeDiffusion() {
    for (const e of this.geo.edges) {
      const A = this.st.settlements[e.a], B = this.st.settlements[e.b];
      if (!A || !B || this.edgeBlocked(e)) continue;
      let cap = 30 + 0.03 * (A.pop + B.pop);
      for (const g of D.GOOD_KEYS) {
        const pa = A.prices[g], pb = B.prices[g];
        const [src, dst, ps, pd, srcId, dstId] = pa < pb ? [A, B, pa, pb, e.a, e.b] : [B, A, pb, pa, e.b, e.a];
        if (pd / ps < 1.3) continue;
        let q = Math.min(src.stock[g] * 0.05, cap * 0.5, Math.max(0, dst.wealth) / (ps * 1.2 + 0.01));
        if (q <= 0.5) continue;
        src.stock[g] -= q; dst.stock[g] += q * 0.97;
        const v = q * ps * 1.15; dst.wealth -= v; src.wealth += v;
        cap -= q * 0.5; if (cap <= 0) break;
        void srcId; void dstId;
      }
    }
  }

  // ------------------------------------------------------------------ factions & war
  atWar(a, b) { if (a == null || b == null || a === b) return false; const f = this.st.factions[a]; return !!(f && f.wars[b]); }
  atWarAny(a) { const f = this.st.factions[a]; return !!(f && Object.keys(f.wars).length); }
  factionSettlements(fid) { return Object.values(this.st.settlements).filter((S) => S.owner === fid); }
  factionStrength(fid) {
    let s = 0; for (const S of this.factionSettlements(fid)) s += S.garrison;
    for (const aid in this.st.armies) { const a = this.st.armies[aid]; if (a.faction === fid) s += a.size; }
    const f = this.st.factions[fid]; return s + Math.max(0, f.treasury) / 25;
  }
  neighbors(fid) {
    const set = new Set();
    for (const e of this.geo.edges) {
      const A = this.st.settlements[e.a], B = this.st.settlements[e.b]; if (!A || !B) continue;
      if (A.owner === fid && B.owner !== fid && B.owner != null) set.add(B.owner);
      if (B.owner === fid && A.owner !== fid && A.owner != null) set.add(A.owner);
    }
    return [...set];
  }

  factionsDay() {
    for (const fid in this.st.factions) {
      const f = this.st.factions[fid]; if (!f.alive) continue;
      // soldier wages
      let troops = 0; for (const S of this.factionSettlements(+fid)) troops += S.garrison;
      for (const aid in this.st.armies) if (this.st.armies[aid].faction === +fid) troops += this.st.armies[aid].size * 1.5;
      if (f.treasury > 0) f.treasury -= troops * 0.045 + f.treasury * 0.004; // wages + court expenses
      else { for (const S of this.factionSettlements(+fid)) S.garrison *= 0.996; f.treasury = Math.max(f.treasury, -500); }
      if (Object.keys(f.wars).length) f.weariness = clamp(f.weariness + 0.6, 0, 100); else f.weariness = clamp(f.weariness - 0.5, 0, 100);
      if (f.treasury < -200) { for (const S of this.factionSettlements(+fid)) S.unrest += 0.3; }
    }
  }

  politicsWeek() {
    const F = this.st.factions; const ids = Object.keys(F).map(Number).filter((i) => F[i].alive);
    for (const a of ids) for (const b of ids) if (a < b) {
      let d = rng.float(-3, 3);
      if (this.atWar(a, b)) d -= 2;
      if (this.neighbors(a).includes(b)) d -= 0.6; else d += 0.5;
      if (F[a].type === 'free' || F[b].type === 'free') d += 1.2; // everyone values the free city's trade
      const v = clamp((F[a].relations[b] || 0) + d, -100, 100); F[a].relations[b] = v; F[b].relations[a] = v;
    }
    // war declarations
    for (const a of ids) {
      const A = F[a]; if (A.type === 'free') continue;
      const ruler = this.st.npcs[A.rulerId]; const amb = ruler ? ruler.traits.ambition : 0.5;
      for (const b of this.neighbors(a)) {
        if (this.atWar(a, b) || !F[b].alive) continue;
        const ratio = this.factionStrength(a) / Math.max(1, this.factionStrength(b));
        const rel = A.relations[b];
        let p = 0.012 * amb * (ratio > 1.15 ? Math.min(ratio, 2.5) : 0.2) * (rel < -40 ? 2 : rel < -10 ? 0.8 : 0.05) * (A.treasury > 1500 ? 1 : 0.1) * (Object.keys(A.wars).length ? 0.15 : 1) * (A.weariness > 30 ? 0.3 : 1);
        if (rng.chance(p)) { this.declareWar(a, b); break; }
      }
    }
    // peace
    for (const a of ids) for (const bs of Object.keys(F[a].wars)) {
      const b = +bs; if (a > b) continue;
      const w = F[a].wars[b]; const age = (this.st.time - w.since) / D.MIN_PER_DAY;
      const sc = Math.abs((F[a].wars[b]?.score || 0) - (F[b].wars[a]?.score || 0));
      const p = 0.03 + (F[a].weariness + F[b].weariness) / 300 + (age > 90 ? 0.12 : 0) + (F[a].treasury < 0 || F[b].treasury < 0 ? 0.15 : 0) + (sc > 120 ? 0.2 : 0);
      if (age > 14 && rng.chance(p)) this.makePeace(a, b);
    }
  }

  declareWar(a, b) {
    const F = this.st.factions; const A = F[a], B = F[b];
    A.wars[b] = { since: this.st.time, score: 0 }; B.wars[a] = { since: this.st.time, score: 0 };
    A.relations[b] = B.relations[a] = Math.min(A.relations[b], -40);
    const ruler = this.st.npcs[A.rulerId];
    const reasons = ['以边境村庄归属为由', '声称对方庇护了叛贼', '为报先王之仇', '指责对方商人走私', '以宗教纠纷为借口', '觊觎对方的富庶城镇'];
    const text = `${A.name}的${ruler ? this.rulerTitle(A, ruler.gender) + ruler.name : '统治者'}${rng.pick(reasons)}，向${B.name}宣战！`;
    this.chronicle(text, 5);
    this.rumor(text, A.capital, 5, { tag: 'war' });
    this.rumor(`${A.name}的军队正在集结，战争开始了！`, B.capital, 5, { tag: 'war' });
    this.raiseArmy(a, b);
    if (B.type !== 'free' || rng.chance(0.5)) this.raiseArmy(b, a, true);
  }

  makePeace(a, b) {
    const F = this.st.factions; delete F[a].wars[b]; delete F[b].wars[a];
    F[a].relations[b] = F[b].relations[a] = -10;
    const text = `${F[a].name}与${F[b].name}签订和约，战事暂告平息。`;
    this.chronicle(text, 4); this.rumor(text, F[a].capital, 4); this.rumor(text, F[b].capital, 4);
    for (const aid in this.st.armies) { const ar = this.st.armies[aid]; if ((ar.faction === a && ar.enemy === b) || (ar.faction === b && ar.enemy === a)) this.armyReturn(ar); }
    for (const S of Object.values(this.st.settlements)) if (S.siege && ((S.owner === a && S.siege.by === b) || (S.owner === b && S.siege.by === a))) S.siege = null;
  }

  raiseArmy(fid, enemy, defensive = false) {
    const f = this.st.factions[fid]; const capS = this.st.settlements[f.capital]; if (!capS) return;
    let size = 0;
    for (const S of this.factionSettlements(fid)) { const take = S.garrison * (defensive ? 0.25 : 0.4); S.garrison -= take; size += take; }
    const merc = Math.max(0, Math.min(f.treasury / 30, 150)); f.treasury -= merc * 8; size += merc;
    size = Math.round(size); if (size < 40) return;
    const cg = this.sGeo(f.capital);
    const commander = this.newNpc({ role: 'commander', sid: f.capital, faction: fid, house: names.SUR[rng.int(0, names.SUR.length - 1)], age: rng.int(28, 55), gender: 'm' });
    const army = { id: this.id('a'), faction: fid, enemy, size, x: cg.x, y: cg.y, path: [], pi: 0, prog: 0, target: null, state: 'idle', commander: commander.id, home: f.capital, defensive };
    this.st.armies[army.id] = army;
    this.rumor(`${commander.name}率领${size}名士兵从${cg.name}出征。`, f.capital, 3, { tag: 'army' });
    if (!defensive) this.armyTarget(army);
    return army;
  }

  armyTarget(army) {
    const home = this.sAt(army.x, army.y) ?? army.home;
    let best = null, bv = Infinity;
    for (const sid in this.st.settlements) {
      const S = this.st.settlements[sid]; if (S.owner !== army.enemy) continue;
      const r = this.route(home, +sid); if (!r) continue;
      const def = S.garrison * D.SETTLEMENT_TYPES[this.sGeo(+sid).type].walls;
      const v = r.hours * 2 + def * 0.6 + (this.sGeo(+sid).type === 'capital' ? 40 : 0) - S.wealth * 0.001;
      if (def < army.size * 1.1 && v < bv) { bv = v; best = { sid: +sid, r }; }
    }
    if (!best) { army.state = 'idle'; return false; }
    army.target = best.sid; army.path = best.r.tiles; army.pi = 0; army.prog = 0; army.state = 'march';
    return true;
  }

  armyReturn(army) {
    const f = this.st.factions[army.faction];
    const from = this.sAt(army.x, army.y) ?? this.nearestSettlement(army.x, army.y, (s) => this.st.settlements[s.id] && this.st.settlements[s.id].owner === army.faction)?.s.id;
    let home = f && this.st.settlements[f.capital] && this.st.settlements[f.capital].owner === army.faction ? f.capital : null;
    if (home == null) { const own = this.factionSettlements(army.faction)[0]; home = own ? own.id : null; }
    if (army.target != null && this.st.settlements[army.target]?.siege?.army === army.id) this.st.settlements[army.target].siege = null;
    if (home == null || from == null) { this.disbandArmy(army); return; }
    const r = this.route(from, home);
    army.state = 'return'; army.target = home; army.path = r ? r.tiles : []; army.pi = 0; army.prog = 0;
    if (!r || !r.tiles.length) this.disbandArmy(army);
  }

  disbandArmy(army) {
    if (this.onArmyDisband) this.onArmyDisband(army);
    const own = this.factionSettlements(army.faction);
    if (own.length) { const share = army.size / own.length; for (const S of own) S.garrison += share; }
    const c = this.st.npcs[army.commander]; if (c) c.role = 'lord_retired';
    delete this.st.armies[army.id];
  }

  moveArmies() {
    for (const aid in this.st.armies) {
      const a = this.st.armies[aid];
      if (a.state !== 'march' && a.state !== 'return' && a.state !== 'relief') continue;
      a.prog += 0.34;
      while (a.prog >= 1 && a.pi < a.path.length - 1) { a.prog -= 1; a.pi++; const p = this.xy(a.path[a.pi]); a.x = p.x; a.y = p.y; }
      if (a.pi >= a.path.length - 1) {
        if (a.state === 'return') { this.disbandArmy(a); continue; }
        if (a.state === 'relief') { a.state = 'idle'; continue; }
        const T = this.st.settlements[a.target];
        if (!T || T.owner !== a.enemy) { if (!this.armyTarget(a)) this.armyReturn(a); continue; }
        a.state = 'siege'; T.siege = { by: a.faction, army: a.id, prog: 0, since: this.st.time };
        const tg = this.sGeo(a.target);
        this.rumor(`${this.fName(a.faction)}的大军包围了${tg.name}！`, a.target, 4, { tag: 'siege' });
        this.chronicle(`${this.fName(a.faction)}围攻${tg.name}。`, 4);
        this.local(tg.x, tg.y, `号角声响起——${this.fName(a.faction)}的军队包围了${tg.name}！城门紧闭。`, 1);
      }
    }
    // field battles between hostile armies
    const arr = Object.values(this.st.armies);
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
      const A = arr[i], B = arr[j];
      if (!this.st.armies[A.id] || !this.st.armies[B.id]) continue;
      if (!this.atWar(A.faction, B.faction)) continue;
      if (Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y)) > 1) continue;
      if ((A.lastBattle || -1e9) > this.st.time - 720 || (B.lastBattle || -1e9) > this.st.time - 720) continue;
      A.lastBattle = B.lastBattle = this.st.time;
      this.fieldBattle(A, B);
    }
  }

  fieldBattle(A, B) {
    const bonus = (x) => (this.armyBonus ? this.armyBonus(x) : 0);
    const pa = (A.size + bonus(A)) * rng.float(0.75, 1.25) * (1 + (this.st.npcs[A.commander]?.traits.courage || 0.5) * 0.2);
    const pb = (B.size + bonus(B)) * rng.float(0.75, 1.25) * (1 + (this.st.npcs[B.commander]?.traits.courage || 0.5) * 0.2);
    const [W, L] = pa >= pb ? [A, B] : [B, A];
    const lLoss = Math.round(L.size * rng.float(0.4, 0.75)), wLoss = Math.round(W.size * rng.float(0.1, 0.3));
    L.size -= lLoss; W.size -= wLoss;
    const ns = this.nearestSettlement(W.x, W.y, (s) => s.type !== 'ruin');
    const place = ns ? `${ns.s.name}附近` : '荒野';
    const text = `${place}爆发会战：${this.fName(W.faction)}击败了${this.fName(L.faction)}，敌军折损约${lLoss}人。`;
    this.chronicle(text, 4); if (ns) this.rumor(text, ns.s.id, 4, { tag: 'battle' });
    this.local(W.x, W.y, `远处传来震天的喊杀声，两支军队在这里厮杀……`, 2);
    const fw = this.st.factions[W.faction]; if (fw.wars[L.faction]) fw.wars[L.faction].score += lLoss;
    this.st.factions[L.faction].weariness += 8;
    if (this.onFieldBattle) this.onFieldBattle(W, L, wLoss, lLoss, place);
    if (L.size < 30) this.disbandArmy(L); else this.armyReturn(L);
    if (W.size < 30) this.disbandArmy(W);
  }

  armiesDay() {
    for (const aid in this.st.armies) {
      const a = this.st.armies[aid]; const f = this.st.factions[a.faction];
      if (!f) { delete this.st.armies[aid]; continue; }
      f.treasury -= a.size * 0.05;
      // supply: take grain from the richest own settlement (drives up local prices)
      const own = this.factionSettlements(a.faction).sort((x, y) => y.stock.grain - x.stock.grain)[0];
      const need = a.size / 20;
      if (own && own.stock.grain > need) own.stock.grain -= need; else a.size *= 0.97;
      if (f.treasury < 0) a.size *= 0.96;
      if (a.state === 'idle' && !a.defensive && this.atWar(a.faction, a.enemy)) { if (!this.armyTarget(a)) this.armyReturn(a); }
      if (a.state === 'idle' && a.defensive && !this.atWar(a.faction, a.enemy)) this.armyReturn(a);
      else if (a.state === 'idle' && a.defensive) {
        const here = this.sAt(a.x, a.y);
        const besieged = this.factionSettlements(a.faction).find((S) => S.siege && S.siege.by === a.enemy);
        if (besieged && here != null && here !== besieged.id) {
          const r = this.route(here, besieged.id);
          if (r) { a.state = 'relief'; a.target = besieged.id; a.path = r.tiles; a.pi = 0; a.prog = 0; this.rumor(`${this.fName(a.faction)}的援军正赶往${this.sName(besieged.id)}解围。`, here, 3); }
        }
      }
      if (a.state === 'siege') this.siegeDay(a);
      if (this.st.armies[aid] && a.size < 25) this.disbandArmy(a);
    }
  }

  siegeDay(a) {
    const T = this.st.settlements[a.target]; const tg = this.sGeo(a.target);
    if (!T || T.owner !== a.enemy || !this.atWar(a.faction, T.owner)) { if (T && T.siege && T.siege.army === a.id) T.siege = null; this.armyReturn(a); return; }
    const walls = D.SETTLEMENT_TYPES[tg.type].walls;
    const gBonus = this.garrisonBonus ? this.garrisonBonus(a.target) : 0;
    const def = (T.garrison + gBonus) * walls + T.pop * 0.005;
    const ratio = (a.size + (this.armyBonus ? this.armyBonus(a) : 0)) / Math.max(1, def);
    const maxDaily = walls >= 3 ? 8 : walls >= 2 ? 11 : walls >= 1.3 ? 25 : 60;
    T.siege.prog += Math.min(maxDaily, 9 * ratio * rng.float(0.6, 1.4)) + (T.famine ? 5 : 0);
    a.size -= def * 0.012 * rng.float(0.5, 1.5);
    T.garrison = Math.max(0, T.garrison - a.size * 0.01 * rng.float(0.5, 1.5) / walls);
    if (this.onSiegeDay) this.onSiegeDay(a, a.target);
    if (ratio < 0.35) { this.rumor(`${tg.name}守住了！围城的${this.fName(a.faction)}军队撤退了。`, a.target, 4); T.siege = null; if (this.onSiegeLifted) this.onSiegeLifted(a, a.target); this.armyReturn(a); return; }
    if (T.siege.prog >= 100 || (T.garrison < 4 && T.siege.prog > 30)) this.capture(a, a.target);
  }

  capture(army, sid) {
    const T = this.st.settlements[sid], tg = this.sGeo(sid);
    const oldF = this.st.factions[T.owner], newF = this.st.factions[army.faction];
    const oldLord = this.st.npcs[T.lord];
    const loot = T.wealth * 0.4; T.wealth -= loot; newF.treasury += loot;
    T.pop = Math.round(T.pop * 0.9); T.unrest = clamp(T.unrest + 30, 0, 100); T.siege = null;
    const garrisonLeft = Math.round(army.size * 0.25); army.size -= garrisonLeft; T.garrison = garrisonLeft;
    const prevOwner = T.owner; T.owner = army.faction;
    if (newF.wars[prevOwner]) newF.wars[prevOwner].score += 50 + T.pop / 50;
    oldF.weariness += 12;
    let fate = '';
    if (oldLord) {
      const roll = rng.next();
      if (roll < 0.3) { oldLord.alive = false; fate = `${oldLord.name}战死。`; }
      else if (roll < 0.6) { fate = `${oldLord.name}被俘。`; oldLord.sid = army.home; oldLord.role = 'prisoner'; }
      else { fate = `${oldLord.name}趁乱出逃。`; oldLord.role = 'exile'; }
      T.npcs = T.npcs.filter((n) => n !== oldLord.id);
    }
    const lord = this.newNpc({ role: 'lord', sid, faction: army.faction, house: names.SUR[rng.int(0, names.SUR.length - 1)] });
    T.lord = lord.id; T.npcs.unshift(lord.id);
    for (const nid of T.npcs) { const n = this.st.npcs[nid]; if (n) n.faction = army.faction; }
    const text = `${tg.name}陷落！${newF.name}的军队攻破城防，${fate}`;
    this.chronicle(text, 5); this.rumor(text, sid, 5, { tag: 'capture' });
    this.local(tg.x, tg.y, `城破了！${newF.name}的士兵涌入街道，四处劫掠。`, 0);
    const fief = this.st.fiefs[sid];
    if (fief && prevOwner !== army.faction) {
      delete this.st.fiefs[sid];
      this.chronicle(`${tg.name}易主，${fief.name}男爵失去了封邑。`, 3);
      if (this.onFiefLost) this.onFiefLost(fief, sid, army.faction);
    }
    if (this.terrainOnCapture) this.terrainOnCapture(sid);
    if (this.onCapture) this.onCapture(army, sid, prevOwner, loot);
    // capital fell?
    if (oldF.capital === sid) {
      const rest = this.factionSettlements(oldF.id).sort((x, y) => y.pop - x.pop);
      if (rest.length) {
        oldF.capital = rest[0].id;
        this.chronicle(`${oldF.name}迁都${this.sName(rest[0].id)}。`, 4);
        if (oldLord && oldLord.id === oldF.rulerId && !oldLord.alive) this.succession(oldF);
      }
    }
    if (!this.factionSettlements(oldF.id).length) {
      oldF.alive = false;
      for (const k of Object.keys(oldF.wars)) { delete this.st.factions[k].wars[oldF.id]; }
      oldF.wars = {};
      this.chronicle(`${oldF.name}灭亡了。`, 5);
    }
    army.captures = (army.captures || 0) + 1;
    if (army.size > 80 && army.captures < 2 && this.atWar(army.faction, prevOwner)) { if (!this.armyTarget(army)) this.armyReturn(army); }
    else this.armyReturn(army);
  }

  succession(f) {
    const old = this.st.npcs[f.rulerId];
    const capS = this.st.settlements[f.capital];
    const heir = this.newNpc({ role: 'ruler', sid: f.capital, faction: f.id, house: f.house, age: rng.int(14, 40) });
    if (capS) { if (capS.lord && this.st.npcs[capS.lord] && this.st.npcs[capS.lord] !== old) this.st.npcs[capS.lord].role = 'lord_retired'; capS.lord = heir.id; capS.npcs = [heir.id, ...capS.npcs.filter((n) => n !== (old && old.id))]; }
    f.rulerId = heir.id;
    const t = this.rulerTitle(f, heir.gender);
    const text = `${heir.name}（${heir.age}岁）继承王位，成为${f.name}新的${t}。`;
    this.chronicle(text, 4); this.rumor(text, f.capital, 4);
    if (heir.age < 18 || rng.chance(0.2)) {
      for (const S of this.factionSettlements(f.id)) S.unrest += 12;
      this.rumor(`有贵族质疑${heir.name}的继承权，${f.name}人心浮动。`, f.capital, 3);
    }
  }

  // ------------------------------------------------------------------ caravans
  spawnCaravan(sid) {
    const S = this.st.settlements[sid]; const s = this.sGeo(sid);
    // evaluate destinations within two stops
    let best = null;
    const visited = new Set([sid]); const frontier = [sid]; const cands = [];
    for (let depth = 0; depth < 2; depth++) {
      const next = [];
      for (const c of frontier) for (const a of this.geo.adj[c]) if (!visited.has(a.to)) { visited.add(a.to); next.push(a.to); if (this.st.settlements[a.to]) cands.push(a.to); }
      frontier.splice(0, frontier.length, ...next);
    }
    for (const t of cands) {
      const T = this.st.settlements[t];
      for (const g of D.GOOD_KEYS) {
        const q = Math.min(S.stock[g] * 0.2, 120);
        const profit = (T.prices[g] - S.prices[g] * 1.1) * q;
        if (q > 8 && (!best || profit > best.profit)) best = { t, g, q, profit };
      }
    }
    if (!best || best.profit < 40) return;
    const r = this.route(sid, best.t, (e) => !this.atWar(this.st.settlements[e.a]?.owner, this.st.settlements[e.b]?.owner));
    if (!r) return;
    const cost = best.q * S.prices[best.g];
    S.stock[best.g] -= best.q; S.wealth += cost;
    const master = names.personName(rng);
    const danger = this.st.rumors.filter((x) => x.tag === 'bandits' && x.known[sid] !== undefined).length;
    const c = {
      id: this.id('c'), master: master.name, from: sid, to: best.t, good: best.g, qty: Math.round(best.q), value: cost,
      guards: rng.int(2, 6) + Math.min(10, danger * 2) + Math.round(S.wealth / 4000), path: r.tiles, pi: 0, prog: 0,
      x: s.x, y: s.y, state: 'loading', departAt: this.st.time + rng.int(2, 5) * 60, escorts: [], carried: this.rumorsAt(sid, 6).map((x) => x.id),
    };
    this.st.caravans[c.id] = c;
    if (rng.chance(0.6)) this.addContract({ type: 'escort', sid, caravan: c.id, reward: Math.round(15 + r.hours * 1.3 + cost * 0.02), deadline: c.departAt, text: `商队首领${c.master}招募护卫：护送${c.qty}${D.GOODS[c.good].name}前往${this.sName(c.to)}（约${Math.round(r.hours)}小时路程）。` });
    return c;
  }

  moveCaravans() {
    for (const cid in this.st.caravans) {
      const c = this.st.caravans[cid];
      if (c.state === 'loading') { if (this.st.time >= c.departAt) { c.state = 'road'; this.local(c.x, c.y, `${c.master}的商队装好了货，吆喝着出发前往${this.sName(c.to)}。`, 0); } else continue; }
      c.prog += 0.5;
      while (c.prog >= 1 && c.pi < c.path.length - 1) { c.prog -= 1; c.pi++; const p = this.xy(c.path[c.pi]); c.x = p.x; c.y = p.y; }
      // ambush?
      for (const gid in this.st.gangs) {
        const g = this.st.gangs[gid];
        if (Math.max(Math.abs(g.x - c.x), Math.abs(g.y - c.y)) <= 1 && g.men >= 4 && rng.chance(0.3)) { this.ambushCaravan(g, c); break; }
      }
      if (!this.st.caravans[cid]) continue;
      if (c.pi >= c.path.length - 1) this.caravanArrive(c);
    }
  }

  ambushCaravan(g, c) {
    if (this.engagedFoes?.has(g)) return;
    const escortPower = (this.escortPower && this.escortPower(c)) || 0;
    const cp = (c.guards * 1.0 + escortPower) * rng.float(0.6, 1.4);
    const gp = g.men * 1.1 * rng.float(0.6, 1.4);
    const ns = this.nearestSettlement(c.x, c.y, (s) => s.type !== 'ruin');
    const where = ns ? `${ns.s.name}附近的路上` : '荒野路上';
    if (cp >= gp) {
      const kills = Math.round(g.men * rng.float(0.2, 0.5)); g.men -= kills; c.guards = Math.max(0, c.guards - rng.int(0, 2));
      if (ns) this.rumor(`${c.master}的商队在${where}击退了${g.name}的伏击。`, ns.s.id, 2, { tag: 'bandits' });
      this.local(c.x, c.y, `${g.name}从树丛中扑向商队！护卫们拼死抵抗，强盗丢下${kills}具尸体逃走了。`, 0);
      if (this.onCaravanFight) this.onCaravanFight(c, g, true, kills);
      if (g.men < 3) this.removeGang(g, '被商队护卫击溃');
    } else {
      g.loot += c.value; g.men += rng.int(0, 2); g.fame = (g.fame || 0) + 1;
      if (ns) this.rumor(`${g.name}在${where}劫掠了${c.master}的商队，${c.qty}${D.GOODS[c.good].name}全被抢走。`, ns.s.id, 3, { tag: 'bandits' });
      this.local(c.x, c.y, `${g.name}伏击了商队！护卫溃散，货物被洗劫一空。`, 0);
      if (this.onCaravanFight) this.onCaravanFight(c, g, false, 0);
      delete this.st.caravans[c.id];
    }
  }

  caravanArrive(c) {
    const T = this.st.settlements[c.to];
    if (T) {
      const value = c.qty * T.prices[c.good];
      T.stock[c.good] += c.qty; T.wealth -= value * 0.9;
      const F = this.st.settlements[c.from]; if (F) F.wealth += value * 0.1;
      // news travels with merchants
      for (const rid of c.carried) { const r = this.st.rumors.find((x) => x.id === rid); if (r && r.known[c.to] === undefined) { r.known[c.to] = this.st.time; r.hops[c.to] = 1; } }
      const S = this.st.settlements[c.from];
      if (S && S.disease > 0.2 && !T.disease && rng.chance(0.15)) { T.disease = 0.2; this.rumor(`商队把怪病带到了${this.sName(c.to)}。`, c.to, 3, { tag: 'plague' }); }
      this.local(c.x, c.y, `${c.master}的商队抵达${this.sName(c.to)}，卸下了${c.qty}${D.GOODS[c.good].name}。`, 0);
      if (this.onCaravanArrive) this.onCaravanArrive(c);
    }
    delete this.st.caravans[c.id];
  }

  // ------------------------------------------------------------------ bandits
  spawnGang(nearSid, men, label) {
    const s = this.sGeo(nearSid);
    const cands = [];
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = s.x + dx, y = s.y + dy; if (!this.passable(x, y) || this.sAt(x, y) != null) continue;
      const d = Math.max(Math.abs(dx), Math.abs(dy)); if (d < 2) continue;
      const i = this.tileIdx(x, y); const b = this.geo.biome[i];
      cands.push({ x, y, w: (this.geo.road[i] ? 3 : 1) * (b === 'F' || b === 'H' || b === 'T' ? 2 : 1) });
    }
    const spot = rng.weighted(cands, (c) => c.w); if (!spot) return null;
    const leader = names.personName(rng, 'm');
    const g = { id: this.id('g'), name: label === '起义军' ? `${s.name}起义军` : names.gangName(rng), leader: leader.name, men: men || rng.int(5, 16), loot: rng.int(10, 80), x: spot.x, y: spot.y, hx: spot.x, hy: spot.y, born: this.st.time, near: nearSid, slayers: [] };
    this.st.gangs[g.id] = g;
    this.rumor(label === '起义军' ? `起义军聚集在${s.name}附近的${D.BIOMES[this.biomeAt(g.x, g.y)].name}里。` : `${s.name}附近出现了一伙强盗，自称“${g.name}”，头目叫${g.leader}。`, nearSid, 3, { tag: 'bandits' });
    return g;
  }
  removeGang(g, reason) {
    const ns = this.nearestSettlement(g.x, g.y, (s) => s.type !== 'ruin');
    if (ns) this.rumor(`${g.name}${reason}，${ns.s.name}一带的道路又安全了些。`, ns.s.id, 3, { tag: 'bandits_gone' });
    delete this.st.gangs[g.id];
  }
  moveGangs() {
    for (const gid in this.st.gangs) {
      const g = this.st.gangs[gid];
      if (this.engagedFoes?.has(g)) continue;
      if (!rng.chance(0.08)) continue;
      const opts = [];
      for (const [dx, dy] of WG.N8) {
        const x = g.x + dx, y = g.y + dy; if (!this.passable(x, y) || this.sAt(x, y) != null) continue;
        if (Math.max(Math.abs(x - g.hx), Math.abs(y - g.hy)) > 4) continue;
        opts.push({ x, y, w: this.geo.road[this.tileIdx(x, y)] ? 3 : 1 });
      }
      const o = rng.weighted(opts, (q) => q.w); if (o) { g.x = o.x; g.y = o.y; }
    }
  }
  patrolsDay() {
    for (const gid in this.st.gangs) {
      const g = this.st.gangs[gid];
      if (this.engagedFoes?.has(g)) continue;
      const age = (this.st.time - g.born) / D.MIN_PER_DAY;
      if (age < 3) continue;
      // villages get raided by big gangs
      for (const s of this.geo.settlements) {
        const S = this.st.settlements[s.id]; if (!S) continue;
        const d = Math.hypot(s.x - g.x, s.y - g.y); if (d > 4) continue;
        if (s.type === 'village' && g.men > S.garrison * 3 + 12 && rng.chance(0.06)) {
          const food = Math.min(S.stock.grain * 0.3, g.men * 3); S.stock.grain -= food; const gold = S.wealth * 0.2; S.wealth -= gold; g.loot += gold + food * 4;
          S.unrest += 8; this.rumor(`${g.name}洗劫了${s.name}，抢走了粮食和财物！`, s.id, 3, { tag: 'bandits' });
          this.local(s.x, s.y, `${g.name}冲进了村子！村民四散奔逃。`, 0);
        }
        if (['castle', 'town', 'city', 'capital'].includes(s.type) && S.garrison > 30 && !S.siege) {
          const lord = this.st.npcs[S.lord]; const zeal = lord ? 0.5 + lord.traits.courage * 0.5 + lord.traits.honor * 0.3 : 0.7;
          if (rng.chance(0.08 * zeal)) {
            const patrol = S.garrison * 0.3 * rng.float(0.7, 1.3), gp = g.men * 1.15 * rng.float(0.7, 1.3);
            if (patrol > gp) {
              S.garrison -= patrol * 0.1; S.wealth += g.loot * 0.5;
              this.removeGang(g, `被${s.name}的卫兵剿灭`); break;
            } else {
              S.garrison -= patrol * 0.4; g.men -= Math.round(g.men * 0.15);
              this.rumor(`${s.name}派出的巡逻队被${g.name}打得大败而归。`, s.id, 3, { tag: 'bandits' });
            }
          }
        }
      }
      if (this.st.gangs[gid]) {
        if (g.men < 3) this.removeGang(g, '人心涣散，作鸟兽散');
        else if (rng.chance(0.02)) g.men += 1;
      }
    }
  }

  // ------------------------------------------------------------------ monsters (low magic)
  monstersDay() {
    const m = this.month; const summer = m >= 3 && m <= 9;
    for (const mid in this.st.monsters) {
      const mo = this.st.monsters[mid]; const M = D.MONSTERS[mo.kind];
      if (this.engagedFoes?.has(mo)) continue;
      if (!M || mo.tmp) { delete this.st.monsters[mid]; continue; } // stale temporary foes from older saves
      if ((summer && M.summerDespawn && rng.chance(M.summerDespawn)) || (M.despawn && rng.chance(M.despawn))) { delete this.st.monsters[mid]; continue; }
      for (const s of this.geo.settlements) {
        const S = this.st.settlements[s.id]; if (!S || Math.hypot(s.x - mo.x, s.y - mo.y) > 2.5) continue;
        if (rng.chance(M.raid)) {
          S.unrest += M.unrest; S.stock.meat *= 0.9;
          if (rng.chance(0.4)) this.rumor(mo.raidText.replace('{s}', s.name), s.id, M.imp, { tag: 'monster' });
          if (M.kills && rng.chance(0.3)) S.pop -= rng.int(1, 4);
        }
      }
    }
  }
  moveMonsters() {
    for (const mid in this.st.monsters) {
      const mo = this.st.monsters[mid]; if (this.engagedFoes?.has(mo) || !rng.chance(0.05)) continue;
      const [dx, dy] = rng.pick(WG.N8); const x = mo.x + dx, y = mo.y + dy;
      if (this.passable(x, y) && this.sAt(x, y) == null && Math.max(Math.abs(x - mo.hx), Math.abs(y - mo.hy)) <= 4) { mo.x = x; mo.y = y; }
    }
  }
  spawnMonster(kind, near) {
    const s = this.sGeo(near); const K = D.MONSTERS[kind]; if (!K) return null;
    const cands = [];
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = s.x + dx, y = s.y + dy; if (!this.passable(x, y) || this.sAt(x, y) != null) continue;
      if (K.biomes.includes(this.biomeAt(x, y)) && Math.max(Math.abs(dx), Math.abs(dy)) >= 2) cands.push({ x, y });
    }
    if (!cands.length) return null;
    const p = rng.pick(cands); const str = rng.int(K.str[0], K.str[1]);
    // rumors spread from the nearest inhabited place (ruins have no people to talk)
    let rs = near; if (!this.st.settlements[near]) { const ns = this.nearestSettlement(s.x, s.y, (t) => this.st.settlements[t.id]); rs = ns ? ns.s.id : null; }
    const place = rs != null ? this.sGeo(rs).name : s.name;
    const mo = { id: this.id('m'), kind, name: K.name, str, hp: str, x: p.x, y: p.y, hx: p.x, hy: p.y, raidText: K.raidText, near: rs != null ? rs : near, lair: near, slayers: [] };
    this.st.monsters[mo.id] = mo;
    if (K.imp >= 3 && rs != null) { this.rumor(K.raidText.replace('{s}', place), rs, K.imp, { tag: 'monster' }); if (K.chronicle) this.chronicle(`有传言称${place}附近出现了${K.name}。`, 3); }
    return mo;
  }

  // ------------------------------------------------------------------ spawning
  spawnDay() {
    const m = this.month, winter = m >= 10 || m <= 1;
    const gangCount = Object.keys(this.st.gangs).length;
    for (const s of rng.shuffle(this.geo.settlements.slice())) {
      const S = this.st.settlements[s.id]; if (!S) continue;
      if (['town', 'city', 'capital'].includes(s.type) && !S.siege && rng.chance({ town: 0.18, city: 0.3, capital: 0.35 }[s.type])) this.spawnCaravan(s.id);
      if (Object.keys(this.st.gangs).length < 10) {
        const p = Math.max(0, S.unrest - 40) / 1800 + (S.famine > 3 ? 0.012 : 0);
        if (rng.chance(p)) this.spawnGang(s.id);
      }
      const b = s.region.b;
      const mc = () => Object.keys(this.st.monsters).length;
      if (mc() < 34 && s.type === 'village' && winter && rng.chance(0.004)) this.spawnMonster('wolves', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'town') && winter && (b.T || b.U) && rng.chance(0.0018)) this.spawnMonster('direwolf', s.id);
      if (mc() < 34 && s.type === 'village' && rng.chance(0.0006)) this.spawnMonster('bear', s.id);
      if (mc() < 34 && s.type === 'village' && !winter && rng.chance(0.0012)) this.spawnMonster('boar', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'monastery') && (b.F || b.W) && rng.chance(0.0004)) this.spawnMonster('spider', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'monastery') && b.W && rng.chance(0.0005)) this.spawnMonster('basilisk', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'town') && (b.P || b.G || b.X) && rng.chance(0.0014)) this.spawnMonster('jackals', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'town' || s.type === 'monastery') && (b.P || b.F || b.X || b.B) && rng.chance((S.famine || S.disease > 0.05) ? 0.003 : 0.0012)) this.spawnMonster('corvids', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'town') && (b.P || b.G || b.F) && rng.chance(0.0014)) this.spawnMonster('strayhounds', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'castle') && (b.F || b.T) && rng.chance(0.001)) this.spawnMonster('lynx', s.id);
      if (mc() < 34 && s.type === 'village' && !winter && (b.F || b.T || b.G) && rng.chance(0.001)) this.spawnMonster('stag', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'monastery') && b.W && rng.chance(0.0012)) this.spawnMonster('mireeel', s.id);
      if (mc() < 34 && (b.X || b.B) && rng.chance(0.0025)) this.spawnMonster('ashhound', s.id);
      if (mc() < 34 && (b.X || b.B) && rng.chance(0.002)) this.spawnMonster('bonefoot', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'town' || s.type === 'castle') && (b.H || b.M) && rng.chance(0.001)) this.spawnMonster('cragcat', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'town' || s.type === 'castle') && winter && (b.U || b.T) && rng.chance(0.0015)) this.spawnMonster('frosttusk', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'town' || s.type === 'castle') && (b.M || b.H) && rng.chance(0.001)) this.spawnMonster('cavebats', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'town') && (b.P || b.G || b.B || b.W) && rng.chance((S.disease > 0.05 || S.famine) ? 0.003 : 0.0009)) this.spawnMonster('plaguerats', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'monastery') && b.W && rng.chance(0.001)) this.spawnMonster('bogcorpse', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'town' || s.type === 'castle') && winter && (b.U || b.T) && rng.chance(0.001)) this.spawnMonster('frostwraith', s.id);
      if (mc() < 34 && (s.type === 'village' || s.type === 'castle' || s.type === 'monastery') && (b.F || b.T || b.H) && rng.chance(0.0007)) this.spawnMonster('forestgiant', s.id);
    }
    if (gangCount < 3 && rng.chance(0.25)) { const live = this.geo.settlements.filter((s) => s.type === 'village' || s.type === 'town'); this.spawnGang(rng.pick(live).id); }
    const EPIC_KINDS = ['troll', 'wyvern', 'stonewarden', 'ashknight', 'mirebehemoth', 'steppemammoth', 'mountainserpent', 'blightlord'];
    const epicCount = Object.values(this.st.monsters).filter((x) => EPIC_KINDS.includes(x.kind)).length;
    if (epicCount < 4 && rng.chance(0.012)) {
      const epicPool = [
        { kind: 'troll', check: (s) => s.type !== 'ruin' && (s.region.b.M || s.region.b.H), w: 3 },
        { kind: 'wyvern', check: (s) => s.type !== 'ruin' && (s.region.b.M || s.region.b.H), w: 2 },
        { kind: 'stonewarden', check: (s) => s.region.b.M || s.region.b.H || s.region.b.X, w: 2 },
        { kind: 'ashknight', check: (s) => s.region.b.X || s.region.b.B, w: 2 },
        { kind: 'mirebehemoth', check: (s) => s.type !== 'ruin' && s.region.b.W, w: 2 },
        { kind: 'steppemammoth', check: (s) => s.type !== 'ruin' && (s.region.b.P || s.region.b.G), w: 2 },
        { kind: 'mountainserpent', check: (s) => s.type !== 'ruin' && (s.region.b.M || s.region.b.H), w: 2 },
        { kind: 'blightlord', check: (s) => (s.region.b.B || s.region.b.X) && !Object.values(this.st.monsters).some((x) => x.kind === 'blightlord'), w: 2 },
      ].map((e) => ({ ...e, sites: this.geo.settlements.filter(e.check) })).filter((e) => e.sites.length);
      if (epicPool.length) {
        const chosen = rng.weighted(epicPool, (e) => e.w);
        this.spawnMonster(chosen.kind, rng.pick(chosen.sites).id);
      }
    }
    for (const rid in this.st.ruins) {
      const R = this.st.ruins[rid]; R.treasure = Math.min(500, R.treasure + 0.5);
      const rg = this.sGeo(+rid);
      const rb = rg?.region?.b || {};
      // ghouls and undead crawl out of old graves around ruins, more often in the dark months
      if (Object.keys(this.st.monsters).length < 34 && rng.chance(winter ? 0.004 : 0.002) && !Object.values(this.st.monsters).some((x) => x.kind === 'ghoul' && x.lair === +rid)) this.spawnMonster('ghoul', +rid);
      if (Object.keys(this.st.monsters).length < 34 && (rb.X || rb.B || rb.F || rb.H) && rng.chance(winter ? 0.003 : 0.0015) && !Object.values(this.st.monsters).some((x) => x.kind === 'bonefoot' && x.lair === +rid)) this.spawnMonster('bonefoot', +rid);
      if (Object.keys(this.st.monsters).length < 34 && (rb.X || rb.B) && rng.chance(0.002)) this.spawnMonster('ashhound', +rid);
      if (Object.keys(this.st.monsters).length < 34 && rb.W && rng.chance(0.0015)) this.spawnMonster('bogcorpse', +rid);
      if (Object.keys(this.st.monsters).length < 34 && winter && (rb.U || rb.T) && rng.chance(0.0015)) this.spawnMonster('frostwraith', +rid);
    }
  }

  // ------------------------------------------------------------------ NPC lives
  npcDay() {
    const newYear = this.day % D.DAYS_PER_YEAR === 0;
    for (const nid in this.st.npcs) {
      const n = this.st.npcs[nid]; if (!n.alive) continue;
      if (newYear) n.age++;
      const S = this.st.settlements[n.sid];
      let p = n.age < 40 ? 0.00002 : n.age < 60 ? 0.00008 : n.age < 70 ? 0.0003 : 0.0009;
      if (S) p += S.disease * 0.002 + (S.famine ? 0.0004 : 0);
      if (rng.chance(p)) this.npcDies(n, S && S.disease > 0.2 ? '死于瘟疫' : n.age > 60 ? '寿终正寝' : rng.pick(['意外坠马身亡', '染上风寒去世', '在一场斗殴中丧命']));
    }
  }
  npcDies(n, cause) {
    n.alive = false;
    const S = this.st.settlements[n.sid]; const title = this.roleTitle(n);
    const sname = S ? this.sName(n.sid) : '';
    const f = n.faction != null ? this.st.factions[n.faction] : null;
    if (f && f.rulerId === n.id) {
      this.chronicle(`${f.name}的${title}${n.name}${cause}，享年${n.age}岁。`, 5);
      this.rumor(`${f.name}的${title}${n.name}${cause}了！`, f.capital, 5);
      this.succession(f);
      return;
    }
    if (S) {
      this.rumor(`${sname}的${title}${n.name}${cause}。`, n.sid, n.role === 'lord' ? 3 : 1);
      if (['lord', 'captain', 'merchant', 'smith', 'priest', 'innkeeper'].includes(n.role)) {
        const heir = this.newNpc({ role: n.role, sid: n.sid, faction: n.faction, house: n.house });
        S.npcs = S.npcs.map((x) => (x === n.id ? heir.id : x));
        if (S.lord === n.id) S.lord = heir.id;
      } else S.npcs = S.npcs.filter((x) => x !== n.id);
    }
  }
  remember(npc, text) { npc.mem.push({ t: this.st.time, text }); if (npc.mem.length > 8) npc.mem.shift(); }

  // ------------------------------------------------------------------ contracts (generated from real needs)
  addContract(c) {
    c.id = this.id('q'); c.created = this.st.time; c.takers = c.takers || [];
    this.st.contracts[c.id] = c; return c;
  }
  expireContract(cid) {
    const c = this.st.contracts[cid]; if (!c) return;
    if (c.playerPosted && c.escrowGold > 0) {
      this.addClaim(c.posterUid, { gold: c.escrowGold, note: `你在${this.sName(c.sid)}发布的委托到期无人完成，退回押金${D.money(c.escrowGold)}。` });
    }
    delete this.st.contracts[cid];
  }
  contractsDay() {
    const now = this.st.time;
    for (const cid in this.st.contracts) {
      const c = this.st.contracts[cid];
      if (c.deadline < now && !c.takers.length) this.expireContract(cid);
      else if (c.type === 'bounty' && !c.outlawUid && !this.st.gangs[c.target] && !this.st.monsters[c.target] && !c.takers.length) this.expireContract(cid);
      else if (c.type === 'bounty' && c.outlawUid && !this.st.bounties[c.outlawUid] && !c.takers.length) this.expireContract(cid);
      else if (c.deadline + D.MIN_PER_DAY * 5 < now) this.expireContract(cid);
    }
    const open = Object.values(this.st.contracts);
    const has = (sid, type, key) => open.some((c) => c.sid === sid && c.type === type && (key === undefined || c.key === key));
    const targeted = new Set(open.filter((c) => c.type === 'bounty').map((c) => c.target));
    if (open.length > 90) return;
    for (const s of this.geo.settlements) {
      const S = this.st.settlements[s.id]; if (!S) continue;
      const lord = this.st.npcs[S.lord];
      // food shortage
      const fd = this.foodDays(s.id);
      if (fd < 12 && s.type !== 'castle' && !has(s.id, 'deliver', 'grain') && rng.chance(0.5)) {
        const qty = clamp(Math.round(S.pop / 20 * 2), 8, 60);
        this.addContract({ type: 'deliver', sid: s.id, key: 'grain', good: 'grain', qty, reward: Math.round(qty * S.prices.grain * 1.35), deadline: now + D.MIN_PER_DAY * 10, issuer: S.lord, text: `${lord ? this.roleTitle(lord) + lord.name : '领主'}紧急收购${qty}${D.GOODS.grain.name}，粮仓只够吃${Math.max(0, Math.round(fd))}天了。` });
      }
      for (const g of ['salt', 'herbs', 'tools', 'timber', 'furs']) {
        if (S.prices[g] > D.GOODS[g].base * 2.6 && !has(s.id, 'deliver', g) && rng.chance(0.15)) {
          const qty = clamp(Math.round(this.consumption(s.id, g) * 8), 4, 30);
          this.addContract({ type: 'deliver', sid: s.id, key: g, good: g, qty, reward: Math.round(qty * S.prices[g] * 1.25), deadline: now + D.MIN_PER_DAY * 12, issuer: S.npcs.find((n) => this.st.npcs[n]?.role === 'merchant') || S.lord, text: `${s.name}急需${qty}${D.GOODS[g].name}（当地价格已涨到${D.money(S.prices[g])}）。` });
        }
      }
      // bounties on nearby bandits / monsters
      if (s.type !== 'village' || rng.chance(0.3)) {
        for (const g of Object.values(this.st.gangs)) {
          if (Math.hypot(g.x - s.x, g.y - s.y) > 5 || targeted.has(g.id)) continue;
          if (!this.st.rumors.some((r) => r.tag === 'bandits' && r.known[s.id] !== undefined && r.known[s.id] <= now)) continue;
          const reward = Math.round(Math.min(S.wealth * 0.1, g.men * 14 + 20));
          if (reward < 20) continue;
          targeted.add(g.id);
          this.addContract({ type: 'bounty', sid: s.id, key: g.id, target: g.id, reward, deadline: now + D.MIN_PER_DAY * 20, issuer: S.lord, text: `悬赏剿灭${g.name}（约${g.men}人，最后出没于${s.name}${this.dirName(s.x, s.y, g.x, g.y)}方向）。` });
        }
        for (const mo of Object.values(this.st.monsters)) {
          if (!D.MONSTERS[mo.kind]) continue;
          if (Math.hypot(mo.x - s.x, mo.y - s.y) > 5 || targeted.has(mo.id)) continue;
          targeted.add(mo.id);
          const reward = Math.round(mo.str * (D.MONSTERS[mo.kind]?.bounty || 10));
          this.addContract({ type: 'bounty', sid: s.id, key: mo.id, target: mo.id, reward, deadline: now + D.MIN_PER_DAY * 20, issuer: S.lord, text: `悬赏猎杀${mo.name}（出没于${s.name}${this.dirName(s.x, s.y, mo.x, mo.y)}方向）。` });
        }
      }
      // couriers
      if (['castle', 'town', 'city', 'capital'].includes(s.type) && rng.chance(0.12) && !has(s.id, 'courier')) {
        const dests = this.geo.settlements.filter((t) => t.id !== s.id && this.st.settlements[t.id] && ['castle', 'town', 'city', 'capital'].includes(t.type));
        const t = rng.pick(dests); const h = this.routeHours(s.id, t.id);
        if (isFinite(h) && h > 6 && h < 70) {
          const tl = this.st.npcs[this.st.settlements[t.id].lord];
          this.addContract({ type: 'courier', sid: s.id, dest: t.id, reward: Math.round(12 + h * 1.4), deadline: now + Math.round(h * 2.2 + 24) * 60, issuer: S.lord, text: `把一封密封的信送到${t.name}，交给${tl ? this.roleTitle(tl) + tl.name : '当地领主'}。` });
        }
      }
    }
  }

  // ------------------------------------------------------------------ random events
  eventsDay() {
    const live = this.geo.settlements.filter((s) => this.st.settlements[s.id]);
    const now = this.st.time, m = this.month;
    if (rng.chance(0.35)) {
      const s = rng.pick(live); const S = this.st.settlements[s.id];
      const lord = this.st.npcs[S.lord];
      const evs = [
        () => { S.unrest -= 6; S.stock.ale *= 0.8; return `${s.name}举办了丰收集市，杂耍艺人和吟游诗人从各地赶来。`; },
        () => { const loss = S.wealth * 0.15; S.wealth -= loss; S.stock.timber *= 0.7; return `${s.name}夜里失火，烧毁了十几间房屋。`; },
        () => { S.unrest += 4; return `${s.name}的${lord ? this.roleTitle(lord) + lord.name : '领主'}被指控私吞赋税，民间议论纷纷。`; },
        () => { S.unrest -= 3; return `${s.name}的${lord ? this.roleTitle(lord) + lord.name : '领主'}举行婚礼，向穷人分发了面包。`; },
        () => { return `有人在${s.name}的集市上兜售“圣徒遗骨”，被神父当众斥为骗子。`; },
        () => { S.stock.fish += 30; return `${s.name}附近的渔民一网捞上了罕见的大鱼群。`; },
        () => { S.unrest += 2; return `${s.name}的磨坊主和面包师为了面粉价格大打出手。`; },
        () => { return `一群朝圣者经过${s.name}，说要前往远方的圣地。`; },
        () => { S.wealth += 200; return `${s.name}有个农夫在田里挖出了一罐古钱币。`; },
        () => { S.stock.herbs = (S.stock.herbs || 0) + 12; return `一位游方草医路过${s.name}，治好了好几个病患。`; },
        () => { S.unrest = Math.max(0, S.unrest - 4); return `一队巡回演出的吟游诗人在${s.name}传唱先王与屠龙骑士的歌谣。`; },
      ];
      const text = rng.pick(evs)();
      this.rumor(text, s.id, 2, { tag: 'event' });
    }
    // Royal & City Tournaments (spring / summer)
    const anyTourney = Object.values(this.st.settlements).some((x) => x.tourney && x.tourney.until > now);
    if (!this.quiet && !anyTourney && m >= 2 && m <= 7 && rng.chance(0.035)) {
      const hosts = live.filter((x) => (x.type === 'capital' || x.type === 'city') && !this.st.settlements[x.id].siege && !this.st.settlements[x.id].famine && this.st.settlements[x.id].disease < 0.05 && this.st.settlements[x.id].wealth > 2500 && !(this.st.settlements[x.id].lastTourney > now - 120 * D.MIN_PER_DAY));
      if (hosts.length) {
        const hs = rng.pick(hosts), HS = this.st.settlements[hs.id];
        const prize = Math.round(clamp(HS.wealth * 0.025, 90, 260));
        HS.wealth -= prize * 0.5;
        HS.lastTourney = now;
        HS.tourney = { until: now + 8 * D.MIN_PER_DAY, prize, entrants: [], winner: null };
        const lord = this.st.npcs[HS.lord];
        const text = `${hs.name}的${lord ? this.roleTitle(lord) + lord.name : '领主'}宣布举办比武大会（为期八天），胜者可获${D.money(prize)}重赏！`;
        this.rumor(text, hs.id, 4, { tag: 'tourney' });
        this.chronicle(`${hs.name}举办比武大会。`, 3);
      }
    }
    // Autumn Grand Trade Fairs
    const activeFairs = Object.values(this.st.settlements).filter((x) => x.fairUntil > now).length;
    if (!this.quiet && activeFairs < 2 && m >= 7 && m <= 10 && rng.chance(0.08)) {
      const hosts = live.filter((x) => ['town', 'city', 'capital'].includes(x.type) && !this.st.settlements[x.id].siege && !this.st.settlements[x.id].famine && !(this.st.settlements[x.id].fairUntil > now));
      if (hosts.length) {
        const hs = rng.pick(hosts), HS = this.st.settlements[hs.id];
        HS.fairUntil = now + 7 * D.MIN_PER_DAY;
        HS.unrest = Math.max(0, HS.unrest - 5);
        for (const g of ['cloth', 'tools', 'ale', 'salt']) HS.stock[g] = (HS.stock[g] || 0) * 1.15 + 6;
        this.rumor(`${hs.name}开办金秋大集（为期七天），四方商贾免抽行税，百货云集！`, hs.id, 3, { tag: 'fair' });
      }
    }
    if (rng.chance(0.004) && !(this.st.lastComet > this.st.time - D.MIN_PER_DAY * 720)) { this.st.lastComet = this.st.time; const text = '夜空中出现了一颗拖着长尾的彗星，各地的教士都说这是不祥之兆。'; this.chronicle(text, 3); for (const f of Object.values(this.st.factions)) if (f.alive) this.rumor(text, f.capital, 3); }
    if (this.flavor && rng.chance(0.25)) {
      const s = rng.pick(live); this.flavor(this, s.id).catch(() => {});
    }
  }

  // Apply an externally generated (e.g. AI-written) event with bounded effects.
  applyFlavorEvent(sid, ev) {
    const S = this.st.settlements[sid]; if (!S || !ev || !ev.text) return;
    const e = ev.effects || {};
    S.unrest = clamp(S.unrest + clamp(+e.unrest || 0, -10, 10), 0, 100);
    S.wealth = Math.max(0, S.wealth * (1 + clamp(+e.wealth || 0, -0.15, 0.15)));
    S.pop = Math.max(10, Math.round(S.pop * (1 + clamp(+e.pop || 0, -0.02, 0.01))));
    const imp = clamp(Math.round(+ev.importance || 2), 1, 3);
    this.rumor(String(ev.text).slice(0, 140), sid, imp, { tag: 'event' });
    if (imp >= 3) this.chronicle(String(ev.text).slice(0, 140), 3);
  }

  cleanup() {
    const now = this.st.time;
    this.st.rumors = this.st.rumors.filter((r) => now - r.t < (8 + r.imp * 8) * D.MIN_PER_DAY);
    for (const nid in this.st.npcs) { const n = this.st.npcs[nid]; if (!n.alive && !Object.values(this.st.settlements).some((S) => S.npcs.includes(nid))) delete this.st.npcs[nid]; }
    for (const sid in this.st.settlements) { const S = this.st.settlements[sid]; S.npcs = S.npcs.filter((n) => this.st.npcs[n] && this.st.npcs[n].alive); }
    for (const uid in this.st.bounties) if (this.st.bounties[uid].until < now) delete this.st.bounties[uid];
  }

  // ------------------------------------------------------------------ views
  overview() {
    const now = this.st.time;
    const F = Object.values(this.st.factions).filter((f) => f.alive).map((f) => {
      const ruler = this.st.npcs[f.rulerId]; const own = this.factionSettlements(f.id);
      return { id: f.id, name: f.name, color: f.color, ruler: ruler ? `${this.rulerTitle(f, ruler.gender)}${ruler.name}` : '空位', settlements: own.length, pop: Math.round(own.reduce((a, S) => a + S.pop, 0)), wars: Object.keys(f.wars).map((k) => this.st.factions[k]?.name).filter(Boolean) };
    });
    const events = [];
    for (const sid in this.st.settlements) {
      const S = this.st.settlements[sid], name = this.sName(+sid);
      if (S.tourney && S.tourney.until > now) events.push({ kind: 'tourney', sid: +sid, text: `${name}正举办比武大会（头筹${D.money(S.tourney.prize)}）` });
      if (S.fairUntil && S.fairUntil > now) events.push({ kind: 'fair', sid: +sid, text: `${name}正开办免税大集` });
      if (S.siege) events.push({ kind: 'siege', sid: +sid, text: `${name}正遭${this.fName(S.siege.by)}围攻` });
    }
    const guilds = Object.values(this.st.guilds || {}).map((g) => ({ name: g.name, hq: this.sName(g.hq), members: Object.keys(g.members || {}).length, fame: g.fame || 0 })).sort((a, b) => b.fame - a.fame || b.members - a.members).slice(0, 6);
    if (this.st.arc && this.st.arc.kind === 'blight') events.unshift({ kind: 'blight', sid: this.st.arc.src, text: `【主线浩劫】${this.sName(this.st.arc.src)}枯萎蔓延（已侵蚀${(this.st.arc.tiles || []).filter((ti) => this.st.terrain[ti]?.b === 'B').length}处荒野）` });
    const ballads = (this.st.ballads || []).slice(-5).reverse().map((b) => ({ date: b.date, hero: b.hero, title: b.title, verse: b.verse, place: b.place }));
    return { time: this.timeStr(), season: this.season, factions: F, events, guilds, ballads, arc: this.arcSummary(), chronicle: this.st.chronicle.slice(-25).reverse().map((c) => ({ date: this.dateStr(c.t), text: c.text, imp: c.imp })) };
  }

  staticMap() {
    const g = this.geo;
    return {
      W: WG.W, H: WG.H, biome: g.biome0 || g.biome,
      river: Buffer.from(g.river).toString('base64'), road: Buffer.from(g.road).toString('base64'),
      settlements: g.settlements.map((s) => ({ id: s.id, name: s.name, type: s.type, x: s.x, y: s.y })),
    };
  }
  politicalMap() {
    const now = this.st.time;
    const own = {}; for (const sid in this.st.settlements) own[sid] = this.st.settlements[sid].owner;
    const colors = {}; for (const f of Object.values(this.st.factions)) colors[f.id] = f.color;
    const armies = Object.values(this.st.armies).map((a) => ({ x: a.x, y: a.y, f: a.faction, size: Math.round(a.size), state: a.state }));
    const sieges = Object.keys(this.st.settlements).filter((k) => this.st.settlements[k].siege).map(Number);
    const tourneys = Object.keys(this.st.settlements).filter((k) => this.st.settlements[k].tourney?.until > now).map(Number);
    const fairs = Object.keys(this.st.settlements).filter((k) => this.st.settlements[k].fairUntil > now).map(Number);
    const caravans = Object.values(this.st.caravans).filter((c) => c.state === 'road').map((c) => ({ x: c.x, y: c.y, f: this.st.settlements[c.from]?.owner ?? null, g: D.GOODS[c.good]?.name || '' }));
    return { own, colors, armies, sieges, tourneys, fairs, caravans, terrV: this.st.terrainV || 0, terr: this.terrainMap(), blightSrc: this.st.arc && this.st.arc.kind === 'blight' ? this.st.arc.src : null };
  }
}

Object.assign(World.prototype, require('./terrain').terrain);

module.exports = { World, STATE_VERSION, clamp, r1, rng };
