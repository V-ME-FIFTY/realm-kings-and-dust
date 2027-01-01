'use strict';
// Deterministic world map generator: terrain, rivers, settlements, kingdoms and roads.
const { RNG } = require('./rng');
const { BIOMES } = require('./data');
const names = require('./names');

const W = 64, H = 44, N = W * H;
const WORLDGEN_VERSION = 3;

const idx = (x, y) => y * W + x;
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const inb = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
const cheb = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const eucl = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(k, v) {
    const a = this.a; a.push([k, v]); let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop() {
    const a = this.a; const top = a[0]; const last = a.pop();
    if (a.length) {
      a[0] = last; let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top;
  }
}

function makeNoise(rng) {
  const perm = new Uint16Array(512), vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) { perm[i] = i; vals[i] = rng.next(); }
  for (let i = 255; i > 0; i--) { const j = Math.floor(rng.next() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  const h = (x, y) => vals[perm[(perm[x & 255] + y) & 255]];
  const sm = (t) => t * t * (3 - 2 * t);
  function n2(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = sm(x - xi), yf = sm(y - yi);
    const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
  }
  return (x, y, oct = 4) => {
    let amp = 1, f = 1, s = 0, norm = 0;
    for (let o = 0; o < oct; o++) { s += amp * n2(x * f + o * 17.31, y * f + o * 9.17); norm += amp; amp *= 0.5; f *= 2; }
    return s / norm;
  };
}

function percentile(arr, p) {
  const s = Array.from(arr).sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * s.length)))];
}

// A* over tiles. costFn(i) returns step cost or Infinity.
function astar(start, goal, costFn) {
  const g = new Float64Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const gx = goal % W, gy = Math.floor(goal / W);
  const heap = new Heap(); g[start] = 0; heap.push(0, start);
  while (heap.size) {
    const [, c] = heap.pop();
    if (c === goal) break;
    if (closed[c]) continue; closed[c] = 1;
    const cx = c % W, cy = Math.floor(c / W);
    for (const [dx, dy] of N8) {
      const nx = cx + dx, ny = cy + dy; if (!inb(nx, ny)) continue;
      const n = idx(nx, ny); if (closed[n]) continue;
      let step = costFn(n, c); if (!isFinite(step)) continue;
      if (dx && dy) step *= 1.414;
      const ng = g[c] + step;
      if (ng < g[n]) { g[n] = ng; from[n] = c; heap.push(ng + Math.hypot(nx - gx, ny - gy) * 0.4, n); }
    }
  }
  if (!isFinite(g[goal])) return null;
  const path = []; let c = goal;
  while (c !== -1) { path.push(c); if (c === start) break; c = from[c]; }
  return path.reverse();
}

function generateWorld(seed) {
  const rng = new RNG(seed);
  const elevN = makeNoise(rng), moistN = makeNoise(rng), tempN = makeNoise(rng), detN = makeNoise(rng);

  // ---- Elevation & land mask
  const elev = new Float32Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const nx = (x / (W - 1)) * 2 - 1, ny = (y / (H - 1)) * 2 - 1;
    const d = Math.sqrt(nx * nx * 0.9 + ny * ny * 1.0);
    let e = elevN(x / 15, y / 15, 5) * 0.85 + detN(x / 5, y / 5, 2) * 0.15;
    e = e - 0.62 * d * d;
    if (x === 0 || y === 0 || x === W - 1 || y === H - 1) e -= 1;
    elev[idx(x, y)] = e;
  }
  const sea = percentile(elev, 0.43);
  const water = new Uint8Array(N);
  for (let i = 0; i < N; i++) water[i] = elev[i] < sea ? 1 : 0;

  // ---- Priority flood (fills depressions, gives drainage directions)
  const filled = new Float32Array(elev), parent = new Int32Array(N).fill(-1), seen = new Uint8Array(N);
  const hp = new Heap();
  for (let i = 0; i < N; i++) if (water[i]) { seen[i] = 1; hp.push(elev[i], i); }
  const order = [];
  while (hp.size) {
    const [, c] = hp.pop(); order.push(c);
    const cx = c % W, cy = Math.floor(c / W);
    for (const [dx, dy] of N4) {
      const nx = cx + dx, ny = cy + dy; if (!inb(nx, ny)) continue;
      const n = idx(nx, ny); if (seen[n]) continue; seen[n] = 1;
      filled[n] = Math.max(elev[n], filled[c] + 1e-5); parent[n] = c; hp.push(filled[n], n);
    }
  }
  // lakes in deep depressions
  for (let i = 0; i < N; i++) if (!water[i] && filled[i] - elev[i] > 0.035) water[i] = 2;

  // ---- Land elevation normalized
  const landVals = []; let maxE = sea;
  for (let i = 0; i < N; i++) if (!water[i]) { landVals.push(elev[i]); if (elev[i] > maxE) maxE = elev[i]; }
  const landE = new Float32Array(N);
  for (let i = 0; i < N; i++) landE[i] = water[i] ? 0 : (elev[i] - sea) / (maxE - sea + 1e-6);
  const landEVals = []; for (let i = 0; i < N; i++) if (!water[i]) landEVals.push(landE[i]);
  const hillT = percentile(landEVals, 0.77), mtnT = percentile(landEVals, 0.905), peakT = percentile(landEVals, 0.982);

  // ---- Moisture (rank-normalized) & temperature
  const distSea = new Int16Array(N).fill(99); const q = [];
  for (let i = 0; i < N; i++) if (water[i] === 1) { distSea[i] = 0; q.push(i); }
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi], cx = c % W, cy = Math.floor(c / W);
    for (const [dx, dy] of N4) { const nx = cx + dx, ny = cy + dy; if (!inb(nx, ny)) continue; const n = idx(nx, ny); if (distSea[n] > distSea[c] + 1) { distSea[n] = distSea[c] + 1; q.push(n); } }
  }
  const mRaw = new Float32Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = idx(x, y); mRaw[i] = moistN(x / 11, y / 11, 4) + (distSea[i] <= 3 ? 0.08 : 0); }
  const landIdx = []; for (let i = 0; i < N; i++) if (!water[i]) landIdx.push(i);
  const sortedM = landIdx.slice().sort((a, b) => mRaw[a] - mRaw[b]);
  const moist = new Float32Array(N); sortedM.forEach((i, r) => { moist[i] = r / sortedM.length; });

  const biome = new Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = idx(x, y);
    if (water[i] === 2) { biome[i] = 'L'; continue; }
    if (water[i]) { biome[i] = distSea[i] === 0 && hasLandNear(x, y) ? 'S' : 'D'; continue; }
    const t = 0.2 + 0.8 * (y / (H - 1)) - landE[i] * 0.25 + (tempN(x / 9, y / 9, 2) - 0.5) * 0.2;
    const m = moist[i], e = landE[i];
    let b;
    if (e >= peakT) b = 'N';
    else if (e >= mtnT) b = 'M';
    else if (e >= hillT) b = 'H';
    else if (t < 0.24) b = 'U';
    else if (t < 0.38) b = m > 0.4 ? 'T' : 'G';
    else if (m > 0.86 && e < hillT * 0.5) b = 'W';
    else if (m > 0.58) b = 'F';
    else if (m > 0.22) b = 'P';
    else b = 'G';
    biome[i] = b;
  }
  function hasLandNear(x, y) {
    for (const [dx, dy] of N8) { const nx = x + dx, ny = y + dy; if (inb(nx, ny) && !water[idx(nx, ny)]) return true; }
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const nx = x + dx, ny = y + dy; if (inb(nx, ny) && !water[idx(nx, ny)]) return true; }
    return false;
  }

  // ---- Rivers via flow accumulation on drainage tree
  const acc = new Float32Array(N);
  for (let i = 0; i < N; i++) if (!water[i]) acc[i] = 0.4 + moist[i];
  for (let k = order.length - 1; k >= 0; k--) { const c = order[k]; if (!water[c] && parent[c] >= 0) acc[parent[c]] += acc[c]; }
  const accLand = landIdx.map((i) => acc[i]);
  const riverT = Math.max(9, percentile(accLand, 0.93));
  const river = new Uint8Array(N);
  for (const i of landIdx) if (acc[i] >= riverT && biome[i] !== 'N') river[i] = 1;

  // ---- Main landmass
  const comp = new Int32Array(N).fill(-1); let best = -1, bestSize = 0, cid = 0;
  for (const s of landIdx) {
    if (comp[s] !== -1) continue;
    const st = [s]; comp[s] = cid; let size = 0;
    while (st.length) {
      const c = st.pop(); size++; const cx = c % W, cy = Math.floor(c / W);
      for (const [dx, dy] of N4) { const nx = cx + dx, ny = cy + dy; if (!inb(nx, ny)) continue; const n = idx(nx, ny); if (!water[n] && comp[n] === -1) { comp[n] = cid; st.push(n); } }
    }
    if (size > bestSize) { bestSize = size; best = cid; }
    cid++;
  }
  const main = (i) => comp[i] === best;

  const coastal = new Uint8Array(N), lakeside = new Uint8Array(N);
  for (const i of landIdx) {
    const x = i % W, y = Math.floor(i / W);
    for (const [dx, dy] of N8) { const nx = x + dx, ny = y + dy; if (!inb(nx, ny)) continue; const b = biome[idx(nx, ny)]; if (b === 'S' || b === 'D') coastal[i] = 1; if (b === 'L') lakeside[i] = 1; }
  }

  // ---- Settlement placement
  const HAB = { P: 3, G: 2, F: 1.2, T: 0.8, H: 1.3, W: 0.3, U: 0.3, M: 0, N: 0 };
  const baseScore = new Float32Array(N);
  for (const i of landIdx) {
    if (!main(i) || !HAB[biome[i]]) { baseScore[i] = -1; continue; }
    const x = i % W, y = Math.floor(i / W);
    let s = HAB[biome[i]] + river[i] * 2.5 + coastal[i] * 1.6 + lakeside[i] * 1.0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx, ny = y + dy; if (!inb(nx, ny)) continue; const b = biome[idx(nx, ny)];
      if (b === 'P') s += 0.15; else if (b === 'G') s += 0.08;
    }
    baseScore[i] = s + rng.next() * 0.6;
  }
  const settlements = [];
  const tileSet = new Int32Array(N).fill(-1);
  function place(type, count, minSame, minAny, scoreFn) {
    const cands = landIdx.filter((i) => baseScore[i] >= 0 && tileSet[i] === -1).map((i) => ({ i, s: scoreFn(i) })).filter((c) => c.s > 0);
    cands.sort((a, b) => b.s - a.s);
    let placed = 0;
    for (const c of cands) {
      if (placed >= count) break;
      const p = { x: c.i % W, y: Math.floor(c.i / W) };
      let ok = true;
      for (const s of settlements) {
        const d = cheb(p, s);
        if (d < minAny || ((s.type === type || (type === 'city' && s.type === 'capital')) && d < minSame)) { ok = false; break; }
      }
      if (!ok) continue;
      const id = settlements.length;
      settlements.push({ id, type, x: p.x, y: p.y, coastal: !!coastal[c.i], river: !!river[c.i], lake: !!lakeside[c.i], biome: biome[c.i] });
      tileSet[c.i] = id; placed++;
    }
    return placed;
  }
  const bs = (i) => baseScore[i];
  let capDist = 17;
  while (place('capital', 4 - settlements.filter((s) => s.type === 'capital').length, capDist, 4, bs) < 4 && settlements.filter((s) => s.type === 'capital').length < 4 && capDist > 6) capDist -= 2;
  place('city', 4, 9, 5, bs);
  place('town', 12, 5, 3, bs);
  place('castle', 7, 6, 3, (i) => (biome[i] === 'H' ? 3 : 0) + (biome[i] === 'P' || biome[i] === 'G' ? 1 : 0) + river[i] * 0.5 + rng.next() * 1.5);
  place('village', 34, 2, 2, bs);
  place('monastery', 4, 8, 3, (i) => ((biome[i] === 'H' || biome[i] === 'F' || biome[i] === 'T') ? 2 : 0.3) + rng.next() * 2);
  const ruinScore = new Map();
  for (const i of landIdx) if (main(i) && ['F', 'T', 'H', 'W', 'U', 'M'].includes(biome[i])) ruinScore.set(i, 1 + rng.next() * 2);
  const savedBase = Float32Array.from(baseScore);
  for (const i of ruinScore.keys()) if (baseScore[i] < 0) baseScore[i] = 0.01;
  place('ruin', 7, 6, 3, (i) => ruinScore.get(i) || 0);
  baseScore.set(savedBase);

  for (const s of settlements) s.name = names.placeName(rng, s.type, { coastal: s.coastal });
  // ensure unique names
  const used = new Set();
  for (const s of settlements) { let n = s.name, k = 0; while (used.has(n)) { n = names.placeName(rng, s.type, { coastal: s.coastal }); if (++k > 20) n = s.name + k; } s.name = n; used.add(n); }

  // ---- Kingdoms: 4 capitals + 1 free city
  const capitals = settlements.filter((s) => s.type === 'capital');
  const cityCands = settlements.filter((s) => s.type === 'city');
  const freeCity = cityCands.find((c) => c.coastal) || cityCands[0];
  const factions = [];
  capitals.forEach((c) => factions.push({ id: factions.length, type: 'kingdom', capital: c.id, name: names.factionName(rng, 'kingdom') }));
  if (freeCity) factions.push({ id: factions.length, type: 'free', capital: freeCity.id, name: names.factionName(rng, 'free') });
  const moveCost = (i) => { const b = BIOMES[biome[i]]; return b.water ? Infinity : (isFinite(b.move) ? b.move : 14); };
  const fdist = new Float64Array(N).fill(Infinity), fown = new Int32Array(N).fill(-1);
  const fh = new Heap();
  for (const f of factions) { const s = settlements[f.capital]; const i = idx(s.x, s.y); const off = f.type === 'free' ? 9 : 0; fdist[i] = off; fown[i] = f.id; fh.push(off, i); }
  while (fh.size) {
    const [d, c] = fh.pop(); if (d > fdist[c]) continue;
    const cx = c % W, cy = Math.floor(c / W);
    for (const [dx, dy] of N4) {
      const nx = cx + dx, ny = cy + dy; if (!inb(nx, ny)) continue; const n = idx(nx, ny);
      const mc = moveCost(n); if (!isFinite(mc)) continue;
      const nd = d + mc; if (nd < fdist[n]) { fdist[n] = nd; fown[n] = fown[c]; fh.push(nd, n); }
    }
  }
  for (const s of settlements) s.faction = s.type === 'ruin' ? null : fown[idx(s.x, s.y)];

  // ---- Roads
  const live = settlements.filter((s) => s.type !== 'ruin');
  const pairs = new Set(); const edgeList = [];
  const addPair = (a, b) => { const k = a < b ? a + ',' + b : b + ',' + a; if (!pairs.has(k)) { pairs.add(k); edgeList.push([Math.min(a, b), Math.max(a, b)]); } };
  for (const s of live) {
    const near = live.filter((o) => o !== s).sort((a, b) => eucl(s, a) - eucl(s, b));
    const k = s.type === 'village' || s.type === 'monastery' ? 1 : 2;
    for (let j = 0; j < Math.min(k, near.length); j++) if (eucl(s, near[j]) < 16) addPair(s.id, near[j].id);
  }
  // MST for connectivity
  const inTree = new Set([live[0].id]);
  while (inTree.size < live.length) {
    let bestE = null, bd = Infinity;
    for (const a of live) if (inTree.has(a.id)) for (const b of live) if (!inTree.has(b.id)) { const d = eucl(a, b); if (d < bd) { bd = d; bestE = [a.id, b.id]; } }
    if (!bestE) break; inTree.add(bestE[1]); addPair(bestE[0], bestE[1]);
  }
  const road = new Uint8Array(N);
  edgeList.sort((p, q2) => eucl(settlements[p[0]], settlements[p[1]]) - eucl(settlements[q2[0]], settlements[q2[1]]));
  const edges = [];
  const roadCost = (n) => { const mc = moveCost(n); if (!isFinite(mc)) return Infinity; return road[n] ? 0.45 : mc + (river[n] ? 1.2 : 0); };
  for (const [a, b] of edgeList) {
    const A = settlements[a], B = settlements[b];
    const path = astar(idx(A.x, A.y), idx(B.x, B.y), roadCost);
    if (!path) continue;
    for (const t of path) road[t] = 1;
    edges.push({ id: edges.length, a, b, path, hours: Math.round(path.length * 1.1 * 10) / 10 });
  }
  const adj = {}; for (const s of settlements) adj[s.id] = [];
  for (const e of edges) { adj[e.a].push({ to: e.b, edge: e.id, hours: e.hours }); adj[e.b].push({ to: e.a, edge: e.id, hours: e.hours }); }

  // ---- Production regions (land tiles within radius 3 assigned to nearest settlement)
  const regionOf = new Int32Array(N).fill(-1);
  for (const i of landIdx) {
    const x = i % W, y = Math.floor(i / W); let bestS = -1, bd = Infinity;
    for (const s of live) {
      const r = s.type === 'castle' || s.type === 'monastery' ? 1 : (s.type === 'village' ? 2 : 3);
      const c = Math.max(Math.abs(s.x - x), Math.abs(s.y - y)); if (c > r) continue;
      const d = Math.hypot(s.x - x, s.y - y) * (s.type === 'village' ? 0.8 : 1); if (d < bd) { bd = d; bestS = s.id; }
    }
    regionOf[i] = bestS;
  }
  for (const s of settlements) { s.region = { tiles: 0, coastal: 0, river: 0, lake: 0, b: {} }; }
  for (const i of landIdx) {
    const r = regionOf[i]; if (r < 0) continue; const R = settlements[r].region;
    R.tiles++; R.b[biome[i]] = (R.b[biome[i]] || 0) + 1; R.coastal += coastal[i]; R.river += river[i]; R.lake += lakeside[i];
  }

  return {
    version: WORLDGEN_VERSION, seed, W, H,
    biome: biome.join(''),
    river, road, coastal, tileSet, regionOf, comp, mainComp: best,
    settlements, factions, edges, adj,
  };
}

module.exports = { generateWorld, astar, W, H, N, idx, N8, N4, inb, WORLDGEN_VERSION, Heap };
