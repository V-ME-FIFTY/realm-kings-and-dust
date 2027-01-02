'use strict';
// 列王与尘土 —— server entry: HTTP + WebSocket, authoritative world simulation loop.
const http = require('http');
const path = require('path');
const fs = require('fs');
const express = require('express');
const { WebSocketServer } = require('ws');

const D = require('./src/data');
const WG = require('./src/worldgen');
const { World, STATE_VERSION } = require('./src/sim');
const { Narrator } = require('./src/narrator');
const { createCompanionService } = require('./src/companion');
const { Game, NAME_RE } = require('./src/game');
const { FirestoreStore, LocalStore } = require('./src/store');

const PROD = !!process.env.K_SERVICE;
const PORT = +process.env.PORT || 8080;
const HOST = PROD ? '0.0.0.0' : '127.0.0.1';
const fbConfig = JSON.parse(fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8'));
const store = PROD || process.env.USE_FIRESTORE ? new FirestoreStore(fbConfig) : new LocalStore(path.join(__dirname, '.localdata'));

const MAX_CATCHUP_MIN = 60 * D.MIN_PER_DAY; // at most 60 game days of offline catch-up
const BACKGROUNDS = Object.entries(D.BACKGROUNDS).map(([k, b]) => ({ key: k, name: b.name, desc: b.desc }));
const RACES = Object.entries(D.RACES).map(([k, r]) => ({ key: k, name: r.name, desc: r.desc, hp: r.hp, age: r.age, old: r.old, life: r.old + Math.round(r.span * 0.6), perks: r.perks }));

let world, game, staticMapStr;
const narrator = new Narrator();
const companion = createCompanionService({ narrator });
let worldDirty = false;

// ------------------------------------------------------------------ boot
async function loadOrCreateWorld() {
  let state = null;
  try { state = await store.loadWorld(); } catch (e) { console.error('loadWorld failed:', e.message); }
  if (state && state.version === STATE_VERSION && state.worldgen === WG.WORLDGEN_VERSION) {
    const w = World.load(state);
    const missed = Math.min(MAX_CATCHUP_MIN, Math.max(0, (Date.now() - (state.lastReal || Date.now())) / D.REAL_MS_PER_GAME_MIN));
    if (missed > 1) {
      const t0 = Date.now();
      w.quiet = true; w.advance(Math.floor(missed)); w.quiet = false;
      if (missed >= 10) worldDirty = true;
      console.log(`World caught up ${Math.round(missed / 60)} game hours in ${Date.now() - t0}ms`);
    }
    w.st.lastReal = Date.now();
    return w;
  }
  const seed = Math.floor(Math.random() * 2 ** 31);
  const t0 = Date.now();
  const w = World.create(seed);
  console.log(`Created new world seed=${seed} in ${Date.now() - t0}ms`);
  worldDirty = true;
  return w;
}

let savingWorldPromise = null;
let queuedSaveReason = null;

async function saveWorld(reason) {
  if (savingWorldPromise) {
    queuedSaveReason = reason;
    return savingWorldPromise;
  }
  savingWorldPromise = (async () => {
    let currentReason = reason;
    while (currentReason) {
      queuedSaveReason = null;
      worldDirty = false;
      world.st.lastReal = Date.now();
      try {
        const bytes = await store.saveWorld(world.st);
        console.log(`World saved (${currentReason}, ${Math.round(bytes / 1024)}KB)`);
      } catch (e) {
        worldDirty = true;
        console.error('saveWorld failed:', e.message);
        break;
      }
      // New ticks leave worldDirty set for the next periodic save.
      currentReason = queuedSaveReason;
    }
    savingWorldPromise = null;
  })();
  return savingWorldPromise;
}

async function refreshConfig() {
  try { const cfg = await store.getConfig(); if (cfg) narrator.setConfig(cfg); } catch (e) { console.error('config:', e.message); }
}

// ------------------------------------------------------------------ http
const app = express();
app.disable('x-powered-by');
app.get('/healthz', (req, res) => res.send('ok'));
app.get('/firebase-config.json', (req, res) => res.json(fbConfig));
app.get('/api/overview', (req, res) => res.json(world ? { ...world.overview(), online: game.players.size } : {}));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: PROD ? '10m' : 0 }));
const server = http.createServer(app);

// ------------------------------------------------------------------ websocket
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

function send(ws, obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function relocateForNewWorld(p) {
  const fresh = game.newPlayer(p.uid, p.name, p.bg, p.race);
  Object.assign(p, { x: fresh.x, y: fresh.y, sid: fresh.sid, home: fresh.home, visited: fresh.visited, travel: null, busy: null, enc: null, contracts: [], letters: [], escort: null, leader: null, known: fresh.known });
  p._fog = fresh._fog; p.worldSeed = world.st.seed; p.bornT = world.st.time; p.service = null;
}

async function enterGame(ws, uid, data, intro) {
  const previous = game.socks.get(uid);
  if (previous && previous !== ws) companion.cancel(previous);
  const moved = data.worldSeed !== world.st.seed;
  if (moved) relocateForNewWorld(data);
  ws._uid = uid; ws._inGame = true;
  await game.join(uid, ws, data, intro);
  if (moved) game.msg(uid, 'sys', '世界已经变了模样……你在陌生的地方醒来。');
}

async function handle(ws, m) {
  switch (m.t) {
    case 'ping': return send(ws, { t: 'pong' });
    case 'auth': {
      // Socket open and the auth observer can race. Never rebind a live socket:
      // closing it lets the existing reconnect path start with a clean identity.
      if (ws._authBusy || ws._uid || ws._inGame) {
        companion.cancel(ws);
        return ws.close(1008, 'Reconnect to sign in');
      }
      ws._authBusy = true;
      try {
        let decoded;
        try { decoded = await store.verifyToken(String(m.token || '')); } catch { return send(ws, { t: 'authFail' }); }
        if (ws.readyState !== 1) return;
        const uid = decoded.uid;
        ws._uid = uid;
        const online = game.players.get(uid);
        if (online) return enterGame(ws, uid, online);
        let data = null;
        try { data = await store.loadPlayer(uid); } catch (e) { console.error('loadPlayer', e.message); return send(ws, { t: 'error', text: '读取角色失败，请稍后再试。' }); }
        if (ws.readyState !== 1) return;
        if (!data) return send(ws, { t: 'needChar', backgrounds: BACKGROUNDS, races: RACES, suggested: (decoded.name || '').replace(/\s+/g, '').slice(0, 12) });
        return enterGame(ws, uid, data);
      } finally { ws._authBusy = false; }
    }
    case 'create': {
      const uid = ws._uid;
      if (!uid || ws._authBusy || ws._inGame) return;
      const name = String(m.name || '').trim();
      const bg = String(m.bg || '');
      const race = String(m.race || '');
      if (!NAME_RE.test(name)) return send(ws, { t: 'createFail', text: '名字须为2-12个汉字、字母或数字。' });
      if (!D.RACES[race]) return send(ws, { t: 'createFail', text: '请选择种族。' });
      if (!D.BACKGROUNDS[bg]) return send(ws, { t: 'createFail', text: '请选择出身。' });
      if (await store.loadPlayer(uid)) return send(ws, { t: 'createFail', text: '你已经有角色了，请刷新页面。' });
      let ok = false;
      try { ok = await store.claimName(name, uid); } catch (e) { console.error('claimName', e.message); }
      if (!ok) return send(ws, { t: 'createFail', text: '这个名字已经有人用了。' });
      const p = game.newPlayer(uid, name, bg, race);
      p.worldSeed = world.st.seed;
      await game.save(p);
      if (ws.readyState !== 1) return;
      const B = D.BACKGROUNDS[bg];
      await enterGame(ws, uid, p, `你是${name}，${D.RACES[race].name}，${B.name}，今年${Math.floor(p.age0)}岁。${B.desc}\n${world.timeStr()}，你在${world.sName(p.sid)}开始了自己的路。这个世界不会等你——王国在征战，商队在赶路，饥荒与瘟疫随时可能降临。去打听消息，接些委托，或者干脆走向荒野吧。（输入“帮助”查看指令，或点击下方按钮）`);
      return;
    }
    case 'heir': {
      // a dead character's family continues with a new heir
      if (!ws._inGame) return;
      const uid = ws._uid; const p = game.players.get(uid);
      if (!p || !p.dead || game.socks.get(uid) !== ws) return;
      const name = String(m.name || '').trim();
      const bg = String(m.bg || '');
      if (!NAME_RE.test(name)) return send(ws, { t: 'createFail', text: '名字须为2-12个汉字、字母或数字。' });
      if (!D.BACKGROUNDS[bg]) return send(ws, { t: 'createFail', text: '请选择出身。' });
      if (ws._heirBusy) return;
      ws._heirBusy = true;
      try {
        let ok = false;
        try { ok = await store.claimName(name, uid); } catch (e) { console.error('claimName', e.message); }
        if (!ok) return send(ws, { t: 'createFail', text: '这个名字已经有人用了。' });
        if (!p.dead) return;
        companion.cancel(ws);
        const intro = game.makeHeir(p, name, bg);
        await game.save(p);
        if (ws.readyState !== 1) return;
        await game.join(uid, ws, p, intro);
      } finally { ws._heirBusy = false; }
      return;
    }
    case 'companion': return companion.handle(ws, m, game);
    case 'cmd': {
      if (!ws._inGame) return;
      const p = game.players.get(ws._uid);
      if (!p || game.socks.get(ws._uid) !== ws) return;
      const now = Date.now();
      ws._bucket = Math.min(8, (ws._bucket ?? 8) + (now - (ws._lastCmd || now)) / 250);
      ws._lastCmd = now;
      if (ws._bucket < 1) return game.msg(p.uid, 'err', '慢一点……');
      ws._bucket -= 1;
      p._dirty = true;
      return game.command(p, m.text);
    }
    default:
  }
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  game.spectators.add(ws);
  ws.send(`{"t":"hello","localAuth":${store.kind === 'local'},"map":${staticMapStr},"overview":${JSON.stringify({ ...world.overview(), online: game.players.size })},"pol":${JSON.stringify(world.politicalMap())}}`);
  ws.on('message', (buf) => {
    if (ws.readyState !== 1) return;
    let m; try { m = JSON.parse(buf.toString()); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    handle(ws, m).catch((e) => {
      // Never log a private question, credential, or upstream response.
      if (m?.t !== 'companion') console.error('ws handle', e);
    });
  });
  ws.on('close', () => {
    companion.cancel(ws);
    game.spectators.delete(ws);
    if (ws._uid && ws._inGame) game.leave(ws._uid, ws).catch((e) => console.error('leave', e));
  });
});

// keep connections alive through proxies, drop dead sockets
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; try { ws.ping(); } catch { /* ignore */ }
  }
}, 25000);

// ------------------------------------------------------------------ main loop
let last = Date.now(), acc = 0, tick = 0;
function loop() {
  const now = Date.now();
  let dtMin = (now - last) / D.REAL_MS_PER_GAME_MIN + acc;
  last = now;
  if (dtMin > MAX_CATCHUP_MIN) dtMin = MAX_CATCHUP_MIN;
  const whole = Math.floor(dtMin); acc = dtMin - whole;
  if (whole <= 0) return;
  try {
    if (whole > 120) { // instance was throttled/frozen: catch up quietly
      world.quiet = true; world.advance(whole - 10); world.quiet = false;
      for (let m = 0; m < 10; m += 2) { world.advance(2); game.step(2); }
    } else {
      for (let m = 0; m < whole; m += 5) { const s = Math.min(5, whole - m); world.advance(s); game.step(s); }
    }
  } catch (e) { console.error('loop error', e); }
  world.st.lastReal = now;
  worldDirty = true;
  tick++;
  if (tick % 2 === 0) for (const p of game.players.values()) game.sendState(p);
  if (tick % 30 === 0) game.broadcastAll({ t: 'world', overview: { ...world.overview(), online: game.players.size }, pol: world.politicalMap() });
  if (tick % 120 === 0) for (const p of game.players.values()) if (p._dirty) game.save(p);
  if (tick % 180 === 0 && worldDirty) saveWorld('periodic');
  if (tick % 600 === 0) refreshConfig();
}

// ------------------------------------------------------------------ shutdown
let stopping = false;
async function shutdown(sig) {
  if (stopping) return; stopping = true;
  console.log(`${sig} received, saving…`);
  try {
    for (const p of game.players.values()) if (p._battle) game.finishPendingFight(p, '世界即将休眠');
    await Promise.race([
      Promise.all([...game.players.values()].map((p) => game.save(p)).concat([saveWorld('shutdown')])),
      new Promise((r) => setTimeout(r, 8000)),
    ]);
  } finally { process.exit(0); }
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

(async () => {
  world = await loadOrCreateWorld();
  game = new Game(world, store, narrator);
  staticMapStr = JSON.stringify(world.staticMap());
  await refreshConfig();
  if (worldDirty) await saveWorld('initial');
  last = Date.now();
  setInterval(loop, 1000);
  server.listen(PORT, HOST, () => console.log(`列王与尘土 listening on http://localhost:${PORT} (store=${store.kind}, ai=${narrator.enabled ? 'on' : 'off'})`));
})().catch((e) => { console.error('fatal', e); process.exit(1); });
