'use strict';
// Dynamic terrain changes driven by world events (war scorching, summer wildfires, spring floods,
// prosperous reclamation) and the realm-wide "Blight Spreading" main storyline arc.
// Mixed into World.prototype. Uses its own RNG so core worldgen/sim sequences stay stable.
const { RNG } = require('./rng');
const D = require('./data');
const WG = require('./worldgen');

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const rngT = new RNG(918273);
const MAX_TERRAIN_OVERRIDES = 650;
const BLIGHT_COOLDOWN_DAYS = 18;
const BLIGHT_TIMEOUT_DAYS = 75;
const BLIGHT_MAX_TILES = 48;
const RECLAIM_CAP = 40;

const T = {
  terrainInit() {
    if (typeof this.geo.biome === 'string') {
      this.geo.biome0 = this.geo.biome;
      this.geo.biome = this.geo.biome.split('');
    } else if (!this.geo.biome0) {
      this.geo.biome0 = this.geo.biome.join('');
    }
    if (!this.st.terrain || typeof this.st.terrain !== 'object') this.st.terrain = {};
    if (typeof this.st.terrainV !== 'number') this.st.terrainV = 0;
    if (this.st.arc === undefined) this.st.arc = null;
    if (typeof this.st.arcLastDay !== 'number') this.st.arcLastDay = 0;
    // Apply persisted terrain overrides onto the regenerated geo.biome and settlement region counts.
    for (const [iStr, rec] of Object.entries(this.st.terrain)) {
      const i = +iStr;
      if (!rec || !D.BIOMES[rec.b] || !this.canAlterTile(i)) { delete this.st.terrain[iStr]; continue; }
      const oldB = this.geo.biome[i];
      if (oldB === rec.b) continue;
      this._syncRegionBiome(i, oldB, rec.b);
      this.geo.biome[i] = rec.b;
    }
  },

  _syncRegionBiome(i, oldB, newB) {
    if (oldB === newB) return;
    const r = this.geo.regionOf[i];
    if (r == null || r < 0) return;
    const s = this.geo.settlements[r];
    if (!s || !s.region || !s.region.b) return;
    const rb = s.region.b;
    if (rb[oldB]) {
      rb[oldB]--;
      if (rb[oldB] <= 0) delete rb[oldB];
    }
    rb[newB] = (rb[newB] || 0) + 1;
  },

  canAlterTile(i) {
    if (i < 0 || i >= WG.N) return false;
    if (this.geo.tileSet[i] >= 0) return false; // never overwrite settlements or ruins
    const orig = (this.geo.biome0 || this.geo.biome)[i];
    if (!orig || orig === 'D' || orig === 'S' || orig === 'L' || orig === 'N') return false;
    return true;
  },

  setTile(i, newB, kind, days = 0) {
    if (!D.BIOMES[newB] || !this.canAlterTile(i)) return false;
    const orig = this.geo.biome0[i];
    if (newB === orig) return this.revertTile(i);
    if (!this.st.terrain[i] && kind !== 'blight' && Object.keys(this.st.terrain).length >= MAX_TERRAIN_OVERRIDES) return false;
    const cur = this.geo.biome[i];
    this._syncRegionBiome(i, cur, newB);
    this.geo.biome[i] = newB;
    this.st.terrain[i] = { b: newB, o: orig, k: kind || 'event', until: days > 0 ? this.day + days : 0 };
    this.st.terrainV = (this.st.terrainV || 0) + 1;
    return true;
  },

  revertTile(i) {
    const rec = this.st.terrain[i];
    if (!rec) return false;
    const orig = this.geo.biome0[i];
    const cur = this.geo.biome[i];
    this._syncRegionBiome(i, cur, orig);
    this.geo.biome[i] = orig;
    delete this.st.terrain[i];
    this.st.terrainV = (this.st.terrainV || 0) + 1;
    return true;
  },

  terrainMap() {
    const out = {};
    for (const [iStr, rec] of Object.entries(this.st.terrain || {})) {
      if (rec && rec.b) out[iStr] = rec.b;
    }
    return out;
  },

  // ------------------------------------------------------------------ world event terrain changes
  terrainOnCapture(sid) {
    const tg = this.sGeo(sid);
    if (!tg) return 0;
    let burned = 0;
    for (let dy = -2; dy <= 2 && burned < 5; dy++) {
      for (let dx = -2; dx <= 2 && burned < 5; dx++) {
        const nx = tg.x + dx, ny = tg.y + dy;
        if (!WG.inb(nx, ny)) continue;
        const i = this.tileIdx(nx, ny);
        if (!this.canAlterTile(i)) continue;
        if (!'FTPG'.includes(this.geo.biome[i])) continue;
        if (rngT.chance(0.4)) {
          if (this.setTile(i, 'X', 'war', rngT.int(35, 55))) burned++;
        }
      }
    }
    if (burned >= 2) {
      this.rumor(`战火烧毁了${tg.name}城外的林地与田亩，化作一片焦土。`, sid, 3, { tag: 'terrain' });
    }
    return burned;
  },

  terrainDay() {
    // 1. Natural succession / recovery for temporary terrain changes
    for (const [iStr, rec] of Object.entries(this.st.terrain || {})) {
      if (rec && rec.until > 0 && this.day >= rec.until) {
        const i = +iStr;
        if (rec.b === 'X' && (rec.o === 'F' || rec.o === 'T')) {
          this.setTile(i, 'G', 'regrow', 25);
        } else {
          this.revertTile(i);
        }
      }
    }

    // 2. Summer wildfires (months 5, 6, 7)
    if ((this.month === 5 || this.month === 6 || this.month === 7) && rngT.chance(0.035)) {
      const forestS = this.geo.settlements.filter((s) => this.st.settlements[s.id] && (s.region.b.F || s.region.b.T));
      if (forestS.length) {
        const s = rngT.pick(forestS);
        const seeds = [];
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
          const nx = s.x + dx, ny = s.y + dy;
          if (!WG.inb(nx, ny)) continue;
          const i = this.tileIdx(nx, ny);
          if (this.canAlterTile(i) && 'FT'.includes(this.geo.biome[i])) seeds.push(i);
        }
        if (seeds.length) {
          const target = rngT.int(3, 7);
          const start = rngT.pick(seeds);
          const queue = [start];
          const seen = new Set([start]);
          let burned = 0;
          while (queue.length && burned < target) {
            const cur = queue.shift();
            if (this.canAlterTile(cur) && 'FTG'.includes(this.geo.biome[cur])) {
              if (this.setTile(cur, 'X', 'fire', rngT.int(40, 65))) burned++;
            }
            const { x, y } = this.xy(cur);
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              const nx = x + dx, ny = y + dy;
              if (!WG.inb(nx, ny)) continue;
              const ni = this.tileIdx(nx, ny);
              if (seen.has(ni)) continue;
              seen.add(ni);
              if (this.canAlterTile(ni) && 'FTG'.includes(this.geo.biome[ni])) queue.push(ni);
            }
          }
          if (burned >= 2) {
            const S = this.st.settlements[s.id];
            if (S && S.stock) S.stock.timber = (S.stock.timber || 0) * 0.8;
            const p0 = this.xy(start);
            this.rumor(`盛夏旱热，${s.name}附近的山林燃起大火，烧出了一片焦土。`, s.id, 3, { tag: 'terrain' });
            if (burned >= 5) this.chronicle(`盛夏山火肆虐，${s.name}外数里林木化作焦土。`, 3);
            this.local(p0.x, p0.y, '远处山林火光冲天，浓烟遮蔽了半边天空——山火烧起来了！', 4);
          }
        }
      }
    }

    // 3. Spring floods (months 2, 3, 4)
    if ((this.month === 2 || this.month === 3 || this.month === 4) && rngT.chance(0.03)) {
      const riverS = this.geo.settlements.filter((s) => s.river && this.st.settlements[s.id]);
      if (riverS.length) {
        const s = rngT.pick(riverS);
        const cands = [];
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
          const nx = s.x + dx, ny = s.y + dy;
          if (!WG.inb(nx, ny)) continue;
          const i = this.tileIdx(nx, ny);
          if (!this.canAlterTile(i) || !'PG'.includes(this.geo.biome[i])) continue;
          let nearRiver = !!this.geo.river[i];
          if (!nearRiver) {
            for (const [rx, ry] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              if (WG.inb(nx + rx, ny + ry) && this.geo.river[this.tileIdx(nx + rx, ny + ry)]) { nearRiver = true; break; }
            }
          }
          if (nearRiver) cands.push(i);
        }
        if (cands.length) {
          const limit = rngT.int(2, 5);
          let flooded = 0;
          while (cands.length && flooded < limit) {
            const pickIdx = rngT.int(0, cands.length - 1);
            const ti = cands.splice(pickIdx, 1)[0];
            if (this.setTile(ti, 'W', 'flood', rngT.int(25, 40))) flooded++;
          }
          if (flooded > 0) {
            const S = this.st.settlements[s.id];
            if (S && S.stock) S.stock.grain = (S.stock.grain || 0) * 0.82;
            if (S) S.unrest = clamp((S.unrest || 0) + 8, 0, 100);
            const txt = `春雨连绵，${s.name}外的河堤决口，良田淹作泽国！`;
            this.chronicle(txt, 3);
            this.rumor(txt, s.id, 3, { tag: 'terrain' });
          }
        }
      }
    }

    // 4. Prosperous reclamation (every 5 days)
    if (this.day % 5 === 0) {
      const reclaimed = Object.values(this.st.terrain || {}).filter((r) => r && r.k === 'reclaim').length;
      if (reclaimed < RECLAIM_CAP && rngT.chance(0.25)) {
        const rich = this.geo.settlements.filter((s) => {
          if (!['town', 'city', 'capital'].includes(s.type)) return false;
          const S = this.st.settlements[s.id];
          return S && !S.siege && !S.famine && S.pop > 1800 && S.unrest < 25;
        });
        if (rich.length) {
          const s = rngT.pick(rich);
          const cands = [];
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
            const nx = s.x + dx, ny = s.y + dy;
            if (!WG.inb(nx, ny)) continue;
            const i = this.tileIdx(nx, ny);
            if (this.canAlterTile(i) && 'FG'.includes(this.geo.biome[i])) cands.push(i);
          }
          if (cands.length) {
            const ti = rngT.pick(cands);
            if (this.setTile(ti, 'P', 'reclaim', 0)) {
              this.rumor(`${s.name}人丁兴旺，农夫开垦了城外荒林，辟作新良田。`, s.id, 1, { tag: 'terrain' });
            }
          }
        }
      }
    }

    // 5. Main storyline arc: Blight Spreading
    if (this.st.arc) {
      if (this.st.arc.kind === 'blight') this.blightDay();
    } else if (!this._prehistory && this.day - (this.st.arcLastDay || 0) >= BLIGHT_COOLDOWN_DAYS && rngT.chance(0.2)) {
      this.startBlight();
    }
  },

  // ------------------------------------------------------------------ main arc: Blight Spreading
  startBlight(forceSid) {
    if (this.st.arc || (this._prehistory && forceSid == null)) return null;
    const ruins = Object.keys(this.st.ruins || {}).map(Number).filter((sid) => this.sGeo(sid));
    if (!ruins.length) return null;
    let sid = forceSid != null ? +forceSid : null;
    if (sid == null || !this.st.ruins[sid]) {
      const high = ruins.filter((r) => (this.st.ruins[r].danger || 1) >= 2);
      sid = rngT.pick(high.length ? high : ruins);
    }
    const R = this.st.ruins[sid];
    const g = this.sGeo(sid);
    R.danger = 3;
    R.treasure = Math.max(R.treasure || 0, 360);
    const arc = { kind: 'blight', src: sid, power: 2, maxPower: 2, startDay: this.day, tiles: [], stage: 1 };
    this.st.arc = arc;

    // Seed 2-3 initial blighted tiles around the ruin
    const cands = [];
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      if (!dx && !dy) continue;
      const nx = g.x + dx, ny = g.y + dy;
      if (!WG.inb(nx, ny)) continue;
      const i = this.tileIdx(nx, ny);
      if (this.canAlterTile(i) && this.geo.biome[i] !== 'B') cands.push(i);
    }
    const want = rngT.int(2, 3);
    while (cands.length && arc.tiles.length < want) {
      const ti = cands.splice(rngT.int(0, cands.length - 1), 1)[0];
      if (this.setTile(ti, 'B', 'blight', 0)) arc.tiles.push(ti);
    }
    const ruinName = this.sName(sid);
    const ns = this.nearestSettlement(g.x, g.y, (t) => this.st.settlements[t.id]);
    const txt = `【天地异变】古遗迹“${ruinName}”地底涌出黑雾，周遭草木一夜枯死——“枯萎之灾”开始蔓延！（深入${ruinName}讨伐墓底灾源可平定此劫）`;
    this.chronicle(txt, 5);
    if (ns) this.rumor(txt, ns.s.id, 5, { tag: 'blight' });
    return arc;
  },

  blightDay() {
    const arc = this.st.arc;
    if (!arc || arc.kind !== 'blight') return;
    const g = this.sGeo(arc.src);
    if (!g) { this.st.arc = null; return; }
    arc.tiles = (arc.tiles || []).filter((ti) => this.st.terrain[ti] && this.st.terrain[ti].b === 'B');

    // Timeout self-seal so an unchallenged arc doesn't blight the map forever
    if (this.day - arc.startDay > BLIGHT_TIMEOUT_DAYS) {
      for (const [iStr, rec] of Object.entries(this.st.terrain)) {
        if (rec && (rec.k === 'blight' || rec.b === 'B')) this.revertTile(+iStr);
      }
      const ruinName = this.sName(arc.src);
      this.st.arc = null;
      this.st.arcLastDay = this.day;
      this.chronicle(`修道院集众祈禳数旬，${ruinName}地底的黑雾终于渐渐散去，枯萎的土地开始回春。`, 3);
      return;
    }

    // Spread 1..min(3, power+1) tiles per day within Chebyshev 7 of source
    if (arc.tiles.length < BLIGHT_MAX_TILES) {
      const blightSet = new Set(arc.tiles);
      const frontier = [];
      const fallback = [];
      for (let dy = -7; dy <= 7; dy++) for (let dx = -7; dx <= 7; dx++) {
        if (!dx && !dy) continue;
        const nx = g.x + dx, ny = g.y + dy;
        if (!WG.inb(nx, ny)) continue;
        const i = this.tileIdx(nx, ny);
        if (!this.canAlterTile(i) || this.geo.biome[i] === 'B') continue;
        let adj = Math.max(Math.abs(dx), Math.abs(dy)) <= 1;
        if (!adj) {
          for (const [rx, ry] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            if (WG.inb(nx + rx, ny + ry) && blightSet.has(this.tileIdx(nx + rx, ny + ry))) { adj = true; break; }
          }
        }
        if (adj) frontier.push(i);
        else fallback.push(i);
      }
      const pool = frontier.length ? frontier : fallback;
      const spreadN = rngT.int(1, Math.min(3, (arc.power || 1) + 1));
      let added = 0;
      while (pool.length && added < spreadN && arc.tiles.length < BLIGHT_MAX_TILES) {
        const ti = pool.splice(rngT.int(0, pool.length - 1), 1)[0];
        if (this.setTile(ti, 'B', 'blight', 0)) {
          arc.tiles.push(ti);
          added++;
        }
      }
    }

    // Impact nearby settlements within radius 6 if blight is within 3 tiles of them
    const ruinName = this.sName(arc.src);
    const ns = this.nearestSettlement(g.x, g.y, (t) => this.st.settlements[t.id]);
    for (const s of this.geo.settlements) {
      const S = this.st.settlements[s.id];
      if (!S) continue;
      if (Math.max(Math.abs(s.x - g.x), Math.abs(s.y - g.y)) > 6) continue;
      let nearB = false;
      for (let dy = -3; dy <= 3 && !nearB; dy++) for (let dx = -3; dx <= 3 && !nearB; dx++) {
        const nx = s.x + dx, ny = s.y + dy;
        if (WG.inb(nx, ny) && this.geo.biome[this.tileIdx(nx, ny)] === 'B') nearB = true;
      }
      if (!nearB) continue;
      S.unrest = clamp((S.unrest || 0) + 1.2, 0, 100);
      if (rngT.chance(0.04)) S.disease = Math.max(S.disease || 0, 0.22);
    }

    // Periodic blight monster spawns near source ruin
    if (Object.keys(this.st.monsters || {}).length < 38) {
      const localGhouls = Object.values(this.st.monsters).filter((m) => m.kind === 'ghoul' && m.lair === arc.src).length;
      if (localGhouls < 2 && rngT.chance(0.18)) this.spawnMonster('ghoul', arc.src);
      if (arc.stage >= 2 && rngT.chance(0.12)) {
        const localStage2 = Object.values(this.st.monsters).filter((m) => ['ashhound', 'bonefoot', 'plaguerats'].includes(m.kind) && m.lair === arc.src).length;
        if (localStage2 < 2) this.spawnMonster(rngT.pick(['ashhound', 'bonefoot', 'plaguerats']), arc.src);
      }
      if (arc.stage >= 3 && !Object.values(this.st.monsters).some((m) => m.kind === 'blightlord') && rngT.chance(0.14)) {
        this.spawnMonster('blightlord', arc.src);
      }
    }

    // Stage milestones
    if (arc.tiles.length >= 15 && arc.stage < 2) {
      arc.stage = 2;
      const txt = `【枯萎加剧】源自${ruinName}的黑土已吞噬${arc.tiles.length}处荒野，附近村镇人心惶惶、瘴疫渐起！`;
      this.chronicle(txt, 4);
      if (ns) this.rumor(txt, ns.s.id, 4, { tag: 'blight' });
    } else if (arc.tiles.length >= 32 && arc.stage < 3) {
      arc.stage = 3;
      const txt = `【灾厄逼近】${ruinName}的枯萎之地已蔓延至${arc.tiles.length}格之广，若无人深入古墓斩除灾源，生灵恐将涂炭！`;
      this.chronicle(txt, 4);
      if (ns) this.rumor(txt, ns.s.id, 4, { tag: 'blight' });
    }
  },

  blightStrike(sid, heroNames) {
    const arc = this.st.arc;
    if (!arc || arc.kind !== 'blight' || arc.src !== +sid) return null;
    arc.power = (arc.power || 1) - 1;
    const ruinName = this.sName(sid);
    const g = this.sGeo(sid);
    const ns = g ? this.nearestSettlement(g.x, g.y, (t) => this.st.settlements[t.id]) : null;
    if (arc.power > 0) {
      const tiles = (arc.tiles || []).filter((ti) => this.st.terrain[ti]?.b === 'B');
      tiles.sort((a, b) => {
        const pa = this.xy(a), pb = this.xy(b);
        return Math.hypot(pb.x - g.x, pb.y - g.y) - Math.hypot(pa.x - g.x, pa.y - g.y);
      });
      const cleanN = Math.ceil(tiles.length / 2);
      for (let k = 0; k < cleanN; k++) this.revertTile(tiles[k]);
      arc.tiles = tiles.slice(cleanN);
      const txt = `${heroNames}杀入${ruinName}重创了枯萎灾源，蔓延的黑土退去大半！（再破一次墓底灾源即可彻底荡平）`;
      this.chronicle(txt, 4);
      if (ns) this.rumor(txt, ns.s.id, 4, { tag: 'blight' });
      return { ended: false, left: arc.power, bonus: 120 };
    }
    for (const [iStr, rec] of Object.entries(this.st.terrain || {})) {
      if (rec && (rec.k === 'blight' || rec.b === 'B')) this.revertTile(+iStr);
    }
    this.st.arc = null;
    this.st.arcLastDay = this.day;
    const txt = `【灾厄平定】${heroNames}深入${ruinName}斩灭了枯萎之源！黑雾散尽，枯死的旷野重焕生机。`;
    this.chronicle(txt, 5);
    if (ns) this.rumor(txt, ns.s.id, 5, { tag: 'blight' });
    return { ended: true, left: 0, bonus: 260 };
  },

  arcSummary() {
    const arc = this.st.arc;
    if (!arc || arc.kind !== 'blight') return null;
    return {
      kind: 'blight',
      sid: arc.src,
      ruin: this.sName(arc.src),
      power: arc.power,
      maxPower: arc.maxPower || 2,
      tiles: (arc.tiles || []).filter((ti) => this.st.terrain[ti]?.b === 'B').length,
    };
  },
};

module.exports = { terrain: T };
