'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { setTimeout: delay } = require('node:timers/promises');
const WebSocket = require('ws');
const { World } = require('../src/sim');
const { LocalStore } = require('../src/store');
const { LOCAL_NOTICE } = require('../src/companion');
const D = require('../src/data');

const root = path.resolve(__dirname, '..');
const host = '127.0.0.1';
const timeout = { timeout: 25000 };
let fixture;

function ensureFixture() {
  fixture ??= World.create(20270101);
  return fixture;
}

function neighborOf(sid = 0) {
  const w = ensureFixture();
  const edge = w.geo.adj[sid]
    .filter((e) => w.st.settlements[e.to])
    .sort((a, b) => a.hours - b.hours)[0];
  assert.ok(edge, 'Expected a connected living neighbor for sid ' + sid);
  return { sid: edge.to, name: w.sName(edge.to), hours: edge.hours };
}

function parseGameTime(str) {
  const m = String(str || '').match(/王国历(\d+)年(.+?)(\d+)日\s+(\d+):(\d+)/);
  assert.ok(m, 'Unparseable world time: ' + str);
  const year = +m[1] - D.START_YEAR;
  const month = D.MONTH_NAMES.indexOf(m[2]);
  assert.ok(month >= 0, 'Unknown month in: ' + str);
  const day = +m[3] - 1;
  const hour = +m[4];
  const min = +m[5];
  return (((year * D.MONTHS_PER_YEAR + month) * D.DAYS_PER_MONTH + day) * 24 + hour) * 60 + min;
}

function collectFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full));
    else out.push(full);
  }
  return out;
}

function assertNoSecretsOnDisk(dataDir, secrets) {
  for (const file of collectFiles(dataDir)) {
    const raw = fs.readFileSync(file);
    const text = file.endsWith('.gz') ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8');
    for (const secret of secrets) {
      assert.equal(text.includes(secret), false, `Secret leaked into ${path.basename(file)}`);
    }
  }
}

// Pre-party save. World generation and world history need only run once per suite.
// Each server gets its own files. No wild enemies interrupt the test route.
async function seed(store, roster) {
  ensureFixture();
  const world = structuredClone(fixture.st);
  assert.equal(world.version, 2);
  assert.equal(world.worldgen, 3);
  delete world.parties;
  world.gangs = {};
  world.monsters = {};
  world.lastReal = Date.now();
  await store.saveWorld(world);
  for (const [uid, name, bg, sid = 0] of roster) {
    const { x, y } = fixture.sGeo(sid);
    const b = D.BACKGROUNDS[bg];
    // A hand-written save catches accidental dependencies on fields added by newPlayer.
    await store.claimName(name, uid);
    await store.savePlayer(uid, {
      uid, name, bg, x, y, sid, home: sid, worldSeed: world.seed, gold: b.gold,
      hp: D.RACES.human.hp, hunger: 20, fatigue: 10, goods: { ...b.goods }, items: [], relics: [],
      equip: { weapon: b.items[0], armor: null, shield: null, mount: null },
      skills: { ...b.skills }, xp: { combat: 0, trade: 0, speech: 0, survival: 0 }, rep: { s: {}, f: {} },
      stats: { kills: 0, deliveries: 0, tiles: 0, deaths: 0 }, contracts: [], letters: [],
      travel: null, busy: null, enc: null, leader: 'former-leader', known: null,
    });
  }
}

async function freePort() {
  const probe = net.createServer();
  probe.listen(0, host);
  await once(probe, 'listening', { signal: AbortSignal.timeout(3000) });
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function start(t, roster, prepare) {
  // server.js uses __dirname, so changing cwd alone would still open the user's saves.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'realm-integration-'));
  const sockets = new Set();
  let child, stderr = '', stdout = '';
  t.after(async () => {
    try {
      for (const ws of sockets) ws.terminate();
      if (child?.pid && child.exitCode === null && child.signalCode === null) {
        const closed = once(child, 'close', { signal: AbortSignal.timeout(4000) });
        child.kill('SIGKILL');
        await closed;
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
    assert.equal(stderr, '', 'Unexpected server errors: ' + stderr);
  });
  fs.cpSync(path.join(root, 'src'), path.join(dir, 'src'), { recursive: true });
  fs.copyFileSync(path.join(root, 'server.js'), path.join(dir, 'server.js'));
  fs.mkdirSync(path.join(dir, 'public'));
  fs.copyFileSync(path.join(root, 'public/index.html'), path.join(dir, 'public/index.html'));
  fs.writeFileSync(path.join(dir, 'firebase-applet-config.json'), '{}');
  const store = new LocalStore(path.join(dir, '.localdata'));
  if (roster) await seed(store, roster);
  if (prepare) await prepare(store, dir);
  const port = await freePort();
  const base = 'http://' + host + ':' + port;
  // The child never inherits K_SERVICE, USE_FIRESTORE, Gemini keys or user Node hooks.
  const env = { PORT: String(port), NODE_PATH: path.join(root, 'node_modules') };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  child = spawn(process.execPath, ['--random-seed=7321', 'server.js'], {
    cwd: dir, env, windowsHide: true, timeout: 30000, killSignal: 'SIGKILL',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (data) => { stderr += data; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server start timed out: ' + stdout + stderr)), 10000);
    child.once('error', (err) => { clearTimeout(timer); reject(err); });
    child.once('close', (code) => {
      clearTimeout(timer);
      reject(new Error('Server exited (' + code + '): ' + stdout + stderr));
    });
    child.stdout.on('data', (data) => {
      stdout += data;
      if (stdout.includes('listening on http://localhost:' + port)) { clearTimeout(timer); resolve(); }
    });
  });
  assert.match(stdout, /store=local, ai=off/);
  async function get(url) {
    const res = await fetch(base + url, { signal: AbortSignal.timeout(3000), redirect: 'error' });
    assert.equal(res.status, 200, url);
    return res;
  }
  async function overview() {
    return (await get('/api/overview')).json();
  }
  async function waitOnline(expected, ms = 3500) {
    const deadline = Date.now() + ms;
    for (;;) {
      const ov = await overview();
      if (ov.online === expected) return ov;
      if (Date.now() >= deadline) assert.equal(ov.online, expected);
      await delay(25);
    }
  }
  async function connect(uid) {
    const ws = new WebSocket('ws://' + host + ':' + port + '/ws', { handshakeTimeout: 3000 });
    sockets.add(ws);
    ws.once('close', () => sockets.delete(ws));
    const client = new Client(ws);
    client.hello = await client.wait(0, 'hello');
    assert.equal(client.hello.localAuth, true);
    if (uid) {
      const mark = client.send({ t: 'auth', token: 'dev:' + uid });
      await client.joined(mark);
    }
    return client;
  }
  return { get, connect, store, dir, overview, waitOnline, logs: () => stdout + stderr };
}

class Client {
  constructor(ws) {
    this.ws = ws;
    this.frames = [];
    this.closed = null;
    ws.on('error', (err) => { this.error = err; });
    ws.once('close', (code, reason) => {
      this.closed = { code, reason: Buffer.isBuffer(reason) ? reason.toString('utf8') : String(reason || '') };
    });
    ws.on('message', (buf) => {
      const frame = JSON.parse(buf);
      this.frames.push(frame);
      if (frame.t === 'state') this.p = frame.p;
    });
  }
  send(frame) {
    const mark = this.frames.length;
    this.ws.send(JSON.stringify(frame));
    return mark;
  }
  // Search from the request's marker: several frames may arrive in one TCP read.
  async wait(mark, type, match = () => true, ms = 3500) {
    const signal = AbortSignal.timeout(ms);
    for (;;) {
      const found = this.frames.slice(mark).find((f) => f.t === type && match(f));
      if (found) return found;
      if (this.error) throw this.error;
      if (signal.aborted || this.ws.readyState >= WebSocket.CLOSING) {
        const received = this.frames.slice(mark).map((f) => f.t + (f.text ? ' ' + f.text.slice(0, 80) : ''));
        assert.fail('Missing ' + type + ' for ' + (this.p?.name || 'guest') + ', received ' + JSON.stringify(received));
      }
      try { await once(this.ws, 'message', { signal }); }
      catch (err) { if (!signal.aborted) throw err; }
    }
  }
  async joined(mark) {
    const joined = await this.wait(mark, 'joined');
    await this.wait(mark, 'state', ({ p }) => p.name === joined.name);
    await this.sync();
  }
  async create(uid, name, bg) {
    const mark = this.send({ t: 'auth', token: 'dev:' + uid });
    const need = await this.wait(mark, 'needChar');
    assert.ok(need.races.some((r) => r.key === 'human'));
    assert.ok(need.backgrounds.some((b) => b.key === bg));
    await this.joined(this.send({ t: 'create', name, bg, race: 'human' }));
    assert.equal(this.p.name, name);
    assert.equal(this.p.bg, D.BACKGROUNDS[bg].name);
  }
  async sync() {
    // A pong is an ordered marker for earlier broadcasts on this socket.
    await this.wait(this.send({ t: 'ping' }), 'pong');
  }
  async cmd(text, expectedError) {
    // Honour the real server's eight-command burst and four commands/second refill.
    const now = Date.now();
    this.next = Math.max(this.next || now, now - 6 * 250);
    if (this.next > now) await delay(this.next - now);
    this.next += 250;
    const mark = this.send({ t: 'cmd', text });
    if (expectedError) await this.wait(mark, 'msg', (f) => f.k === 'err');
    else await this.wait(mark, 'state');
    await this.sync();
    const frames = this.frames.slice(mark);
    const err = frames.find((f) => f.k === 'err');
    if (expectedError) assert.match(err.text, expectedError, text + ' returned ' + err.text);
    else assert.equal(err?.text, undefined, text + ' returned ' + err?.text);
    return frames;
  }
  async waitClose(ms = 3500) {
    if (this.closed) return this.closed;
    await once(this.ws, 'close', { signal: AbortSignal.timeout(ms) });
    return this.closed;
  }
  async close() {
    if (this.closed) return this.closed;
    const closed = once(this.ws, 'close', { signal: AbortSignal.timeout(3000) });
    this.ws.close();
    await closed;
    return this.closed;
  }
}

async function fightCommissionToWin(leader, mates, expectedEnemyName, maxAttempts = 6) {
  const all = [leader, ...mates];
  let lastBattle = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const marks = all.map((c) => c.frames.length);
    await leader.cmd('迎战委托');
    await Promise.all(mates.map((m) => m.sync()));
    const battles = all.map((c, i) => c.frames.slice(marks[i]).find((f) => f.t === 'battle'));
    assert.ok(battles[0], `Attempt ${attempt}: leader missing {t:"battle"}`);
    for (let i = 1; i < all.length; i++) {
      assert.ok(battles[i], `Attempt ${attempt}: member ${i} missing {t:"battle"}`);
      assert.deepEqual(battles[i], battles[0], `Attempt ${attempt}: member ${i} battle packet must match leader`);
    }
    const battle = battles[0];
    assert.equal(battle.kind, 'monster');
    assert.equal(battle.enemy.name, expectedEnemyName);
    assert.equal(battle.allies.length, all.length);
    assert.ok(Array.isArray(battle.rounds) && battle.rounds.length >= 2);
    assert.ok(Array.isArray(battle.aftermath) && battle.aftermath.length > 0);
    assert.equal(typeof battle.win, 'boolean');
    const memberNames = new Set(all.map((c) => c.p.name));
    for (const r of battle.rounds) {
      assert.ok(memberNames.has(r.actor), 'Unknown battle actor: ' + r.actor);
      assert.ok(Number.isInteger(r.player.nat) && r.player.nat >= 1 && r.player.nat <= 20);
      assert.ok(Number.isInteger(r.enemy.nat) && r.enemy.nat >= 1 && r.enemy.nat <= 20);
      assert.equal(r.allies.length, all.length);
    }
    lastBattle = battle;
    if (battle.win) return battle;
    // Regroup before retrying if a roll went badly.
    for (const c of all) {
      if (c.p.hp < c.p.maxHp * 0.6 && c.p.items.some((it) => it.key === 'bandage' || it.key === 'salve')) {
        await c.cmd('用药');
      }
    }
  }
  assert.fail(`Commission fight against ${expectedEnemyName} did not win within ${maxAttempts} attempts: ${JSON.stringify(lastBattle)}`);
}

test('Local HTTP and WebSocket: boot, login, character validation, commands and reconnect', timeout, async (t) => {
  const { get, connect, store, overview, waitOnline } = await start(t);
  assert.equal(await (await get('/healthz')).text(), 'ok');
  assert.match(await (await get('/?dev=local')).text(), /列王与尘土/);
  assert.deepEqual(await (await get('/firebase-config.json')).json(), {});
  assert.equal((await overview()).online, 0);
  const client = await connect();
  const { W, H, biome } = client.hello.map;
  assert.deepEqual([W, H, biome.length], [64, 44, 2816]);
  assert.ok(client.hello.overview.factions.length);
  await client.wait(client.send({ t: 'auth', token: 'invalid' }), 'authFail');
  await client.create('first', '新旅人', 'farmer');
  const second = await connect();
  await second.wait(second.send({ t: 'auth', token: 'dev:second' }), 'needChar');
  for (const [name, reason] of [['甲', /名字/], ['新旅人', /已经有人/]]) {
    const mark = second.send({ t: 'create', name, bg: 'hunter', race: 'human' });
    assert.match((await second.wait(mark, 'createFail')).text, reason);
  }
  await second.joined(second.send({ t: 'create', name: '远行者', bg: 'hunter', race: 'human' }));
  assert.equal((await overview()).online, 2);
  const before = client.p.goods.find((g) => g.key === 'grain').count;
  await client.cmd('吃 粮食');
  assert.equal(client.p.goods.find((g) => g.key === 'grain').count, before - 1);
  const messages = await client.cmd('状态');
  assert.ok(messages.some((m) => m.k === 'sys' && m.text.includes('新旅人')));
  await client.cmd('去 999,999', /超出/);
  const mark = second.frames.length;
  await client.cmd('密 远行者 见面暗号');
  await second.wait(mark, 'msg', (m) => m.k === 'tell' && m.text.includes('见面暗号'));
  await client.close();
  await waitOnline(1);
  assert.equal((await store.loadPlayer('first')).goods.grain, before - 1);
  const back = await connect('first');
  assert.equal(back.p.name, '新旅人');
  assert.equal(back.p.goods.find((g) => g.key === 'grain').count, before - 1);
  const old = back.frames.length;
  const replacement = await connect('first');
  await back.wait(old, 'kicked');
  assert.equal(replacement.p.name, '新旅人');
  assert.equal((await overview()).online, 2);
});

test('Legacy world and character load without regeneration, stale party or lost belongings', timeout, async (t) => {
  const { connect, store, waitOnline } = await start(t, [['old', '古道旅人', 'squire']]);
  const client = await connect('old');
  const { p } = client;
  assert.equal(p.place, fixture.sName(0));
  assert.equal(p.gold, D.BACKGROUNDS.squire.gold);
  assert.equal(p.equip.weapon.key, 'shortsword');
  assert.equal(p.equip.relic, null);
  assert.equal(p.gen, 1);
  assert.equal(p.race, D.RACES.human.name);
  assert.equal(p.party, null);
  assert.equal(p.partyInfo.leader, null);
  assert.equal(p.partyInfo.active, null);
  assert.deepEqual(p.partyInfo.members, []);
  assert.deepEqual(p.tmaps, []);
  await client.cmd('背包');
  await client.close();
  await waitOnline(0);
  const saved = await store.loadPlayer('old');
  assert.equal(saved.worldSeed, fixture.st.seed);
  assert.deepEqual(saved.partyPaid, {});
  assert.equal(saved.leader, null);
  assert.equal(saved.equip.weapon, 'shortsword');
  assert.ok(!Object.keys(saved).some((key) => key.startsWith('_')));
});

test('Time scale constant: REAL_MS_PER_GAME_MIN is 2000ms (1 game day = 48 real minutes)', () => {
  assert.equal(D.REAL_MS_PER_GAME_MIN, 2000);
  assert.equal(D.MIN_PER_DAY * D.REAL_MS_PER_GAME_MIN, 48 * 60 * 1000);
});

test('WS identity isolation: duplicate auth closes live or pre-create socket (1008) without cross-talk', timeout, async (t) => {
  const { connect, waitOnline } = await start(t, [
    ['alpha', '甲号旅人', 'squire', 0],
    ['beta', '乙号旅人', 'hunter', 0],
  ]);
  const alpha = await connect('alpha');
  const beta = await connect('beta');
  assert.equal(alpha.p.name, '甲号旅人');
  assert.equal(beta.p.name, '乙号旅人');

  // 1. Live in-game socket tries to re-authenticate as another account -> server must reject & close 1008.
  const alphaMark = alpha.frames.length;
  const betaMark = beta.frames.length;
  alpha.send({ t: 'auth', token: 'dev:beta' });
  const closed = await alpha.waitClose();
  assert.equal(closed.code, 1008);
  assert.ok(!alpha.frames.slice(alphaMark).some((f) => f.t === 'joined' || (f.t === 'state' && f.p?.name === '乙号旅人')));

  // Beta's live socket must remain unaffected (never kicked, zero cross-talk).
  await waitOnline(1);
  await beta.sync();
  assert.ok(!beta.frames.slice(betaMark).some((f) => f.t === 'kicked'));
  const statusFrames = await beta.cmd('状态');
  assert.ok(statusFrames.some((f) => f.k === 'sys' && f.text.includes('乙号旅人')));
  assert.ok(!statusFrames.some((f) => f.text?.includes('甲号旅人')));

  // 2. Pre-create socket that already authenticated (ws._uid set) trying duplicate auth -> also closed 1008.
  const preCreate = await connect();
  await preCreate.wait(preCreate.send({ t: 'auth', token: 'dev:newcomer' }), 'needChar');
  const preMark = preCreate.frames.length;
  preCreate.send({ t: 'auth', token: 'dev:beta' });
  const preClosed = await preCreate.waitClose();
  assert.equal(preClosed.code, 1008);
  assert.ok(!preCreate.frames.slice(preMark).some((f) => f.t === 'joined'));

  // Alpha can still reconnect cleanly on a fresh socket with its own identity.
  const alphaFresh = await connect('alpha');
  assert.equal(alphaFresh.p.name, '甲号旅人');
  await waitOnline(2);
});

test('Party full lifecycle: remote invite, decline, accept, rally, party chat, shared travel, reconnect persistence, leave & disband', timeout, async (t) => {
  const neighbor = neighborOf(0);
  const { connect, overview, waitOnline } = await start(t, [
    ['lead', '铁盾队长', 'squire', 0],
    ['mate', '麦田农夫', 'farmer', 0],
    ['bystander', '路过货郎', 'peddler', 0],
  ]);
  const lead = await connect('lead');
  const mate = await connect('mate');
  const bystander = await connect('bystander');

  // Separate leader and mate via instant travel so they start in different settlements.
  await mate.cmd('去 ' + neighbor.name);
  assert.equal(mate.p.sid, neighbor.sid);
  assert.equal(lead.p.sid, 0);

  // Remote invite -> mate declines -> both receive notifications.
  let mateMark = mate.frames.length;
  await lead.cmd('邀请组队 麦田农夫');
  await mate.wait(mateMark, 'msg', (f) => f.k === 'event' && f.text.includes('铁盾队长') && f.text.includes('邀请你组队'));
  await mate.wait(mateMark, 'state', (f) => f.p.partyInfo.invite?.from === '铁盾队长');
  assert.equal(mate.p.partyInfo.invite.bg, D.BACKGROUNDS.squire.name);

  let leadMark = lead.frames.length;
  const declineFrames = await mate.cmd('拒绝组队');
  assert.ok(declineFrames.some((f) => f.k === 'sys' && f.text.includes('已婉拒')));
  await lead.wait(leadMark, 'msg', (f) => f.k === 'sys' && f.text.includes('麦田农夫婉拒'));
  assert.equal(mate.p.partyInfo.invite, null);

  // Re-invite -> mate accepts -> verify partyInfo.members, backgrounds, and remote here:false.
  mateMark = mate.frames.length;
  await lead.cmd('邀请组队 麦田农夫');
  await mate.wait(mateMark, 'state', (f) => f.p.partyInfo.invite?.from === '铁盾队长');

  leadMark = lead.frames.length;
  await mate.cmd('接受组队');
  await lead.wait(leadMark, 'state', (f) => f.p.partyInfo.members.length === 2);
  await lead.sync();

  assert.equal(lead.p.partyInfo.leader, '铁盾队长');
  assert.equal(lead.p.partyInfo.isLeader, true);
  assert.equal(mate.p.partyInfo.leader, '铁盾队长');
  assert.equal(mate.p.partyInfo.isLeader, false);
  assert.deepEqual(
    lead.p.partyInfo.members.map((m) => ({ name: m.name, bg: m.bg, here: m.here })),
    [
      { name: '铁盾队长', bg: D.BACKGROUNDS.squire.name, here: true },
      { name: '麦田农夫', bg: D.BACKGROUNDS.farmer.name, here: false },
    ],
  );
  assert.deepEqual(
    mate.p.partyInfo.members.map((m) => ({ name: m.name, bg: m.bg, here: m.here })),
    [
      { name: '铁盾队长', bg: D.BACKGROUNDS.squire.name, here: false },
      { name: '麦田农夫', bg: D.BACKGROUNDS.farmer.name, here: true },
    ],
  );
  assert.ok(mate.p.partyInfo.actions.some((a) => a.cmd === '会合'));

  // Mate executes 会合 -> arrives immediately at leader's location (here: true).
  await mate.cmd('会合');
  assert.equal(mate.p.sid, 0);
  assert.ok(mate.p.partyInfo.members.every((m) => m.here === true));
  await lead.cmd('队伍');
  assert.ok(lead.p.partyInfo.members.every((m) => m.here === true));

  // Party chat -> only teammates receive it, bystander in the same settlement receives nothing.
  mateMark = mate.frames.length;
  const byMark = bystander.frames.length;
  const chatFrames = await lead.cmd('队聊 麦田暗语七号');
  assert.ok(chatFrames.some((f) => f.k === 'chat' && f.text.includes('【队伍】') && f.text.includes('麦田暗语七号')));
  await mate.wait(mateMark, 'msg', (f) => f.k === 'chat' && f.text.includes('【队伍】') && f.text.includes('麦田暗语七号'));
  await bystander.sync();
  assert.ok(!bystander.frames.slice(byMark).some((f) => f.text?.includes('麦田暗语七号')));

  // Shared travel -> leader moves to neighbor settlement, mate arrives synchronously, shared clock does NOT fast-forward.
  const beforeMinutes = parseGameTime((await overview()).time);
  const byPosBefore = { x: bystander.p.x, y: bystander.p.y, sid: bystander.p.sid };
  mateMark = mate.frames.length;
  await lead.cmd('去 ' + neighbor.name);
  await mate.wait(mateMark, 'state', (f) => f.p.sid === neighbor.sid);
  await mate.sync();
  assert.equal(lead.p.sid, neighbor.sid);
  assert.equal(mate.p.sid, neighbor.sid);
  assert.ok(mate.frames.slice(mateMark).some((f) => f.k === 'sys' && f.text.includes('跟随铁盾队长抵达了')));
  const afterMinutes = parseGameTime((await overview()).time);
  assert.ok(afterMinutes - beforeMinutes <= 5, `World clock jumped from ${beforeMinutes} to ${afterMinutes} during instant travel`);
  await bystander.cmd('状态');
  assert.deepEqual({ x: bystander.p.x, y: bystander.p.y, sid: bystander.p.sid }, byPosBefore);

  // Disconnect & reconnect while active commission (#4 勘查麦田) is partially completed -> preserves party & progress, no double pay.
  const goldLeadBefore = lead.p.gold;
  const goldMateBefore = mate.p.gold;
  await lead.cmd('接受团队委托 4');
  await mate.sync();
  await mate.cmd('巡查田埂');
  await lead.sync();
  assert.match(lead.p.partyInfo.active.progress, /1\/2/);

  leadMark = lead.frames.length;
  await mate.close();
  await waitOnline(2);
  await lead.wait(leadMark, 'msg', (f) => f.k === 'sys' && f.text.includes('麦田农夫暂时离线') && f.text.includes('保留'));

  leadMark = lead.frames.length;
  const mateBack = await connect('mate');
  await waitOnline(3);
  await lead.wait(leadMark, 'msg', (f) => f.k === 'sys' && f.text.includes('麦田农夫重新上线') && f.text.includes('保留'));
  assert.equal(mateBack.p.partyInfo.leader, '铁盾队长');
  assert.equal(mateBack.p.partyInfo.active.title, '勘查麦田');
  assert.match(mateBack.p.partyInfo.active.progress, /1\/2/);
  // Re-inspecting must be blocked after reconnect (progress preserved).
  await mateBack.cmd('巡查田埂', /已巡查/);
  await lead.cmd('巡查田埂');
  await lead.cmd('交付团队委托');
  await mateBack.sync();
  assert.equal(lead.p.gold, D.r2(goldLeadBefore + 8));
  assert.equal(mateBack.p.gold, D.r2(goldMateBefore + 8));
  // Repeated delivery must not double-pay.
  await lead.cmd('交付团队委托', /没有团队委托/);
  assert.equal(lead.p.gold, D.r2(goldLeadBefore + 8));
  assert.equal(mateBack.p.gold, D.r2(goldMateBefore + 8));

  // Non-leader cannot disband; member leaving dissolves 2-player party.
  await mateBack.cmd('解散队伍', /只有队长/);
  leadMark = lead.frames.length;
  await mateBack.cmd('离队');
  await lead.wait(leadMark, 'state', (f) => f.p.partyInfo.leader === null);
  assert.equal(mateBack.p.partyInfo.leader, null);
  assert.deepEqual(lead.p.partyInfo.members, []);

  // Re-form party -> leader disbands -> both cleared.
  mateMark = mateBack.frames.length;
  await lead.cmd('邀请组队 麦田农夫');
  await mateBack.wait(mateMark, 'state', (f) => f.p.partyInfo.invite?.from === '铁盾队长');
  await mateBack.cmd('接受组队');
  await lead.sync();
  mateMark = mateBack.frames.length;
  await lead.cmd('解散队伍');
  await mateBack.wait(mateMark, 'state', (f) => f.p.partyInfo.leader === null);
  assert.equal(lead.p.partyInfo.leader, null);
  assert.equal(mateBack.p.partyInfo.leader, null);
});

test('Team commissions: eligibility checks, #1 Dusk Patrol synchronized D20 battle, rewards (+12 silver, +4 rep) & anti-double-pay', timeout, async (t) => {
  const neighbor = neighborOf(0);
  const { connect, store } = await start(t, [
    ['farmer1', '谷仓农夫', 'farmer', 0],
    ['peddler1', '行脚货郎', 'peddler', 0],
  ]);
  const a = await connect('farmer1');
  const b = await connect('peddler1');

  // 1. Solo player rejected from team commission #1.
  await a.cmd('接受团队委托 1', /请先组队/);

  // 2. Remote party (not rallied together) rejected.
  await b.cmd('去 ' + neighbor.name);
  let bMark = b.frames.length;
  await a.cmd('邀请组队 行脚货郎');
  await b.wait(bMark, 'state', (f) => f.p.partyInfo.invite?.from === '谷仓农夫');
  await b.cmd('接受组队');
  await a.sync();
  await a.cmd('接受团队委托 1', /会合/);

  // 3. Rally together -> wrong professions rejected for #2 (requires squire + hunter), wrong headcount rejected for #3 (3-5).
  await b.cmd('会合');
  await a.cmd('团队委托');
  await a.cmd('接受团队委托 2', /还缺.*落魄扈从.*林地猎人|还缺.*林地猎人.*落魄扈从/);
  await a.cmd('接受团队委托 3', /人数不符/);

  // 4. Dusk Patrol (#1): accept -> synchronized D20 fight -> win -> deliver -> verify exact gold, rep, partyPaid -> anti-double-pay.
  const goldBeforeA = a.p.gold;
  const goldBeforeB = b.p.gold;
  const repBeforeA = (await store.loadPlayer('farmer1')).rep.s[0] || 0;
  const repBeforeB = (await store.loadPlayer('peddler1')).rep.s[0] || 0;
  const expectedDay = Math.floor(fixture.st.time / D.MIN_PER_DAY);

  await a.cmd('接受团队委托 1');
  await b.sync();
  assert.equal(a.p.partyInfo.active.title, '暮色巡防');
  assert.equal(a.p.partyInfo.active.action.cmd, '迎战委托');
  // Non-leader cannot start or deliver.
  await b.cmd('迎战委托', /由队长/);

  const battle = await fightCommissionToWin(a, [b], '闯栅的野猪群');
  assert.equal(battle.win, true);
  // Both living members rotate as lead actors across rounds.
  assert.equal(battle.rounds[0].actor, '谷仓农夫');
  if (battle.rounds[0].allies[1].hp > 0) {
    assert.equal(battle.rounds[1].actor, '行脚货郎');
  }

  await b.cmd('交付团队委托', /由队长/);
  bMark = b.frames.length;
  await a.cmd('交付团队委托');
  await b.wait(bMark, 'state', (f) => f.p.partyInfo.active === null);
  await b.sync();

  assert.equal(a.p.gold, D.r2(goldBeforeA + 12));
  assert.equal(b.p.gold, D.r2(goldBeforeB + 12));
  assert.equal(a.p.partyInfo.active, null);
  assert.equal(b.p.partyInfo.active, null);

  // Immediately re-delivering and re-accepting #1 must be rejected without adding gold.
  await a.cmd('交付团队委托', /没有团队委托/);
  await a.cmd('接受团队委托 1', /今日已完成此委托/);
  assert.equal(a.p.gold, D.r2(goldBeforeA + 12));
  assert.equal(b.p.gold, D.r2(goldBeforeB + 12));

  // Verify persisted saves record +4 settlement reputation and today's partyPaid[1].
  const savedA = await store.loadPlayer('farmer1');
  const savedB = await store.loadPlayer('peddler1');
  assert.equal(savedA.rep.s[0], repBeforeA + 4);
  assert.equal(savedB.rep.s[0], repBeforeB + 4);
  assert.equal(savedA.partyPaid[1], expectedDay);
  assert.equal(savedB.partyPaid[1], expectedDay);
  assert.equal(savedA.gold, a.p.gold);
  assert.equal(savedB.gold, b.p.gold);
});

test('Team commissions: #4 Field Survey co-op, #2 Woodland Ambush & #3 Relief Caravan (journey + 4-player battle)', timeout, async (t) => {
  const neighbor = neighborOf(0);
  const { connect, store } = await start(t, [
    ['sq', '重剑扈从', 'squire', 0],
    ['fm', '耕地农夫', 'farmer', 0],
    ['ht', '青林猎手', 'hunter', 0],
    ['pd', '银秤货郎', 'peddler', 0],
    ['nv', '草药修士', 'novice', 0],
  ]);
  const sq = await connect('sq');
  const fm = await connect('fm');
  const ht = await connect('ht');
  const pd = await connect('pd');
  const nv = await connect('nv');

  // --- #4 Field Survey (non-combat co-op, requires farmer, +8 silver each) ---
  let fmMark = fm.frames.length;
  await sq.cmd('邀请组队 耕地农夫');
  await fm.wait(fmMark, 'state', (f) => f.p.partyInfo.invite?.from === '重剑扈从');
  await fm.cmd('接受组队');
  await sq.sync();

  const sqGold4 = sq.p.gold;
  const fmGold4 = fm.p.gold;
  await sq.cmd('接受团队委托 4');
  await fm.sync();
  await fm.cmd('巡查田埂');
  await fm.cmd('巡查田埂', /已巡查/); // Duplicate inspection blocked
  await sq.cmd('交付团队委托', /巡查/); // Cannot deliver before all members inspect
  await sq.cmd('巡查田埂');
  await sq.cmd('交付团队委托');
  await fm.sync();
  assert.equal(sq.p.gold, D.r2(sqGold4 + 8));
  assert.equal(fm.p.gold, D.r2(fmGold4 + 8));
  await sq.cmd('接受团队委托 4', /今日已完成此委托/);
  await sq.cmd('解散队伍');
  await fm.sync();

  // --- #2 Woodland Ambush (2-player squire + hunter, +24 silver each) ---
  let htMark = ht.frames.length;
  await sq.cmd('邀请组队 青林猎手');
  await ht.wait(htMark, 'state', (f) => f.p.partyInfo.invite?.from === '重剑扈从');
  await ht.cmd('接受组队');
  await sq.sync();

  const sqGold2 = sq.p.gold;
  const htGold2 = ht.p.gold;
  await sq.cmd('接受团队委托 2');
  await ht.sync();
  await fightCommissionToWin(sq, [ht], '持斧的截路贼');
  await sq.cmd('交付团队委托');
  await ht.sync();
  assert.equal(sq.p.gold, D.r2(sqGold2 + 24));
  assert.equal(ht.p.gold, D.r2(htGold2 + 24));
  await sq.cmd('接受团队委托 2', /今日已完成此委托/);

  // --- #3 Relief Caravan (3-5 players including peddler + novice, journey + synchronized 4-player battle, +30 silver each) ---
  for (const [cli, name] of [[pd, '银秤货郎'], [nv, '草药修士']]) {
    const m = cli.frames.length;
    await sq.cmd('邀请组队 ' + name);
    await cli.wait(m, 'state', (f) => f.p.partyInfo.invite?.from === '重剑扈从');
    await cli.cmd('接受组队');
    await sq.sync();
  }
  const squad = [sq, ht, pd, nv];
  const goldsBefore3 = squad.map((c) => c.p.gold);
  await sq.cmd('接受团队委托 3');
  await Promise.all([ht, pd, nv].map((c) => c.sync()));
  assert.equal(sq.p.partyInfo.active.title, '救济车队');
  assert.equal(sq.p.partyInfo.active.action.cmd, '去 ' + neighbor.name);
  // Cannot fight before arriving at destination settlement.
  await sq.cmd('迎战委托', /全队前往/);

  await sq.cmd('去 ' + neighbor.name);
  await Promise.all([ht, pd, nv].map((c) => c.sync()));
  for (const c of squad) assert.equal(c.p.sid, neighbor.sid);

  const battle3 = await fightCommissionToWin(sq, [ht, pd, nv], '劫粮的山匪');
  assert.equal(battle3.allies.length, 4);
  await sq.cmd('交付团队委托');
  await Promise.all([ht, pd, nv].map((c) => c.sync()));
  squad.forEach((c, idx) => {
    assert.equal(c.p.gold, D.r2(goldsBefore3[idx] + 30));
  });
  await sq.cmd('交付团队委托', /没有团队委托/);
  await sq.cmd('接受团队委托 3', /今日已完成此委托/);
  assert.ok((await store.loadPlayer('sq')).partyPaid[3] != null);
});

test('Party & commission isolation: leave/disband cancels active job, and dead/heir never inherits old party seat', timeout, async (t) => {
  const { connect, waitOnline } = await start(t, [
    ['l1', '守旗队长', 'squire', 0],
    ['m1', '一号农夫', 'farmer', 0],
    ['m2', '二号猎手', 'hunter', 0],
    ['l2', '旧队领队', 'squire', 0],
    ['m3', '活存队员', 'hunter', 0],
    ['fallen', '陨落先祖', 'farmer', 0],
    ['l3', '残队队长', 'squire', 0],
    ['heirUid', '二代子嗣', 'peddler', 0],
  ], async (store) => {
    const world = await store.loadWorld();
    const tNow = world.time;
    // Pre-seed two parties in the world:
    // (A) partyDead: 3 players where 'fallen' has already died and awaits heir creation.
    // (B) partyStale: 2 players where 'heirUid' save already holds a gen-2 descendant with different name/bg.
    world.parties = {
      partyDead: {
        id: 'partyDead',
        members: [
          { uid: 'l2', name: '旧队领队', bg: 'squire' },
          { uid: 'm3', name: '活存队员', bg: 'hunter' },
          { uid: 'fallen', name: '陨落先祖', bg: 'farmer' },
        ],
        job: { id: 4, dest: 0, won: false, checked: [] },
      },
      partyStale: {
        id: 'partyStale',
        members: [
          { uid: 'l3', name: '残队队长', bg: 'squire' },
          { uid: 'heirUid', name: '已故祖父', bg: 'farmer' },
        ],
        job: { id: 4, dest: 0, won: false, checked: [] },
      },
    };
    await store.saveWorld(world);

    const fallen = await store.loadPlayer('fallen');
    fallen.hp = 0;
    fallen.leader = 'l2';
    fallen.dead = { cause: 'combat', t: tNow, text: '阵亡于战场', epitaph: '陨落先祖，战死于荒野。' };
    fallen.estate = { gold: 25, rep: { s: {}, f: {} }, skill: 'survival', heirloom: 'spear', home: 0, feud: null };
    fallen.lineage = [{ gen: 1, name: '陨落先祖', race: '人类', bg: '农夫之子', age: 24, bornYear: 389, diedYear: 413, died: '王国历413年', cause: '死于搏斗', place: fixture.sName(0), kills: 1, deliveries: 0, wealth: 40, merit: 0 }];
    await store.savePlayer('fallen', fallen);

    const desc = await store.loadPlayer('heirUid');
    desc.gen = 2;
    desc.leader = 'l3';
    await store.savePlayer('heirUid', desc);
  });

  // Part 1: Leave and disband immediately cancel active team commission.
  const l1 = await connect('l1');
  const m1 = await connect('m1');
  const m2 = await connect('m2');
  for (const [cli, name] of [[m1, '一号农夫'], [m2, '二号猎手']]) {
    const mk = cli.frames.length;
    await l1.cmd('邀请组队 ' + name);
    await cli.wait(mk, 'state', (f) => f.p.partyInfo.invite?.from === '守旗队长');
    await cli.cmd('接受组队');
    await l1.sync();
  }
  await l1.cmd('接受团队委托 4');
  await Promise.all([m1.sync(), m2.sync()]);
  assert.equal(l1.p.partyInfo.active.title, '勘查麦田');

  let l1Mark = l1.frames.length;
  await m2.cmd('离队');
  await l1.wait(l1Mark, 'msg', (f) => f.k === 'sys' && f.text.includes('本次团队委托已取消'));
  await l1.sync();
  await m1.sync();
  assert.equal(l1.p.partyInfo.active, null);
  assert.equal(l1.p.partyInfo.members.length, 2); // 3 -> 2 stays intact without job
  assert.equal(m2.p.partyInfo.leader, null);

  // Re-accept job with 2 remaining members -> leader disbands -> job cancelled & party dissolved.
  await l1.cmd('接受团队委托 4');
  await m1.sync();
  assert.equal(l1.p.partyInfo.active.title, '勘查麦田');
  let m1Mark = m1.frames.length;
  await l1.cmd('解散队伍');
  await m1.wait(m1Mark, 'msg', (f) => f.k === 'sys' && f.text.includes('队伍解散') && f.text.includes('本次团队委托已取消'));
  await m1.sync();
  assert.equal(l1.p.partyInfo.leader, null);
  assert.equal(l1.p.partyInfo.active, null);
  assert.equal(m1.p.partyInfo.leader, null);

  // Part 2: Dead character logs in -> detached from party & active job cancelled -> creates heir via WS -> heir has NO party seat.
  const l2 = await connect('l2');
  const m3 = await connect('m3');
  assert.equal(l2.p.partyInfo.members.length, 3);
  assert.equal(l2.p.partyInfo.active.title, '勘查麦田');

  const l2Mark = l2.frames.length;
  const fallenCli = await connect();
  const fAuthMark = fallenCli.send({ t: 'auth', token: 'dev:fallen' });
  await fallenCli.wait(fAuthMark, 'died');
  await fallenCli.wait(fAuthMark, 'state', (f) => f.p.dead === true);
  await l2.wait(l2Mark, 'msg', (f) => f.k === 'sys' && f.text.includes('本次团队委托已取消'));
  await l2.sync();
  assert.equal(l2.p.partyInfo.active, null);
  assert.equal(l2.p.partyInfo.members.length, 2);
  assert.ok(!l2.p.partyInfo.members.some((m) => m.name === '陨落先祖'));

  const heirMark = fallenCli.send({ t: 'heir', name: '继业新苗', bg: 'farmer' });
  await fallenCli.joined(heirMark);
  assert.equal(fallenCli.p.name, '继业新苗');
  assert.equal(fallenCli.p.gen, 2);
  assert.equal(fallenCli.p.dead, false);
  assert.equal(fallenCli.p.party, null);
  assert.equal(fallenCli.p.partyInfo.leader, null);
  assert.deepEqual(fallenCli.p.partyInfo.members, []);
  await l2.cmd('队伍');
  assert.ok(!l2.p.partyInfo.members.some((m) => m.name === '继业新苗' || m.name === '陨落先祖'));

  // Part 3: Pre-existing gen-2 descendant save with stale ancestor seat in world.parties -> detached on login.
  const l3 = await connect('l3');
  const l3Mark = l3.frames.length;
  const descCli = await connect('heirUid');
  assert.equal(descCli.p.name, '二代子嗣');
  assert.equal(descCli.p.gen, 2);
  assert.equal(descCli.p.party, null);
  assert.equal(descCli.p.partyInfo.leader, null);
  assert.deepEqual(descCli.p.partyInfo.members, []);
  await l3.wait(l3Mark, 'state', (f) => f.p.partyInfo.leader === null);
  assert.equal(l3.p.partyInfo.active, null);
  await waitOnline(8);
});

test('Companion AI over WebSocket: private local Q&A isolation, guest rejection, kick/reconnect cleanup, invalid BYOK rejection & zero secret persistence', timeout, async (t) => {
  const neighbor = neighborOf(0);
  const secrets = [
    'sk-bad key\nTEST_SECRET_ALPHA_1111',
    'sk-bad key\tTEST_SECRET_BETA_2222',
    'sk-MODEL-SECRET-3333',
    'sk-VENDOR-SECRET-4444',
  ];
  const { connect, dir, logs, waitOnline } = await start(t, [
    ['p1', '林鸮旅人甲', 'squire', 0],
    ['p2', '林鸮旅人乙', 'peddler', neighbor.sid],
  ], async (store) => {
    const p1 = await store.loadPlayer('p1');
    p1.gold = 777.5;
    p1.tmaps = [{
      id: 'tm-secret-1',
      name: '绝密古王宝图',
      tier: 3,
      x: 43,
      y: 27,
      cx: 40,
      cy: 25,
      clue: '古松东侧三里石碑下。',
    }];
    await store.savePlayer('p1', p1);

    const p2 = await store.loadPlayer('p2');
    p2.gold = 33.25;
    await store.savePlayer('p2', p2);
  });

  // 1. Unauthenticated guest socket is rejected with not_in_game.
  const guest = await connect();
  const gMark = guest.send({ t: 'companion', action: 'ask', reqId: 'guest-ask', question: '你好' });
  const gErr = await guest.wait(gMark, 'companion', (f) => f.reqId === 'guest-ask');
  assert.equal(gErr.kind, 'error');
  assert.equal(gErr.code, 'not_in_game');
  await guest.close();

  // 2. Two in-game players query status & ask questions privately; verify strict isolation & explicit local mode.
  const p1 = await connect('p1');
  const p2 = await connect('p2');

  const p1Mark0 = p1.frames.length;
  const p2Mark0 = p2.frames.length;

  p1.send({ t: 'companion', action: 'status', reqId: 'st-p1' });
  p2.send({ t: 'companion', action: 'status', reqId: 'st-p2' });
  const st1 = await p1.wait(p1Mark0, 'companion', (f) => f.reqId === 'st-p1');
  const st2 = await p2.wait(p2Mark0, 'companion', (f) => f.reqId === 'st-p2');
  for (const st of [st1, st2]) {
    assert.equal(st.kind, 'status');
    assert.equal(st.defaultAi, false);
    assert.equal(st.localNotice, LOCAL_NOTICE);
    assert.equal(st.providers.length, 4);
    assert.deepEqual(st.providers.map((p) => p.id).sort(), ['claude', 'deepseek', 'gemini', 'openai']);
  }

  // Ask team commission guide + private state questions on both sockets.
  p1.send({ t: 'companion', action: 'ask', reqId: 'ask-p1-team', question: '我现在怎么组队接委托？' });
  p2.send({ t: 'companion', action: 'ask', reqId: 'ask-p2-team', question: '我现在怎么组队接委托？' });
  p1.send({ t: 'companion', action: 'ask', reqId: 'ask-p1-tmap', question: '藏宝图怎么挖宝？' });
  p2.send({ t: 'companion', action: 'ask', reqId: 'ask-p2-gold', question: '我有多少钱怎么赚银子？' });

  const r1Team = await p1.wait(p1Mark0, 'companion', (f) => f.reqId === 'ask-p1-team');
  const r1Tmap = await p1.wait(p1Mark0, 'companion', (f) => f.reqId === 'ask-p1-tmap');
  const r2Team = await p2.wait(p2Mark0, 'companion', (f) => f.reqId === 'ask-p2-team');
  const r2Gold = await p2.wait(p2Mark0, 'companion', (f) => f.reqId === 'ask-p2-gold');

  for (const r of [r1Team, r1Tmap, r2Team, r2Gold]) {
    assert.equal(r.kind, 'reply');
    assert.equal(r.mode, 'local');
    assert.equal(r.fallback, false);
    assert.equal(r.notice, LOCAL_NOTICE);
  }
  assert.match(r1Team.text, /暮色巡防/);
  assert.match(r1Team.text, /落魄扈从/);
  assert.match(r2Team.text, /暮色巡防/);
  assert.match(r2Team.text, /流浪货郎/);

  // Treasure map answer must show blurred (40,25) ONLY and NEVER real coordinates (43,27).
  assert.match(r1Tmap.text, /40,25/);
  assert.equal(r1Tmap.text.includes('43,27'), false);

  // Strict privacy: p2 must NEVER see p1's private gold, name, or treasure map, nor receive any companion frame from p1.
  await Promise.all([p1.sync(), p2.sync()]);
  const p1Frames = p1.frames.slice(p1Mark0);
  const p2Frames = p2.frames.slice(p2Mark0);
  assert.ok(!p1Frames.some((f) => f.t === 'companion' && String(f.reqId).includes('p2')));
  assert.ok(!p2Frames.some((f) => f.t === 'companion' && String(f.reqId).includes('p1')));
  assert.ok(!p1Frames.some((f) => f.t === 'msg' && (f.k === 'chat' || f.k === 'shout')));
  assert.ok(!p2Frames.some((f) => f.t === 'msg' && (f.k === 'chat' || f.k === 'shout')));
  const p2AllStr = JSON.stringify(p2Frames);
  assert.equal(p2AllStr.includes('777'), false);
  assert.equal(p2AllStr.includes('绝密古王宝图'), false);
  assert.equal(p2AllStr.includes('古松东侧'), false);
  assert.equal(p2AllStr.includes('林鸮旅人甲'), false);

  // 3. Invalid BYOK key formats / disallowed model / disallowed provider are rejected locally (zero external network calls).
  const p1ByokMark = p1.frames.length;
  p1.send({ t: 'companion', action: 'test', reqId: 'bad-key-1', provider: 'openai', model: 'gpt-4o-mini', apiKey: secrets[0] });
  p1.send({ t: 'companion', action: 'ask', reqId: 'bad-key-2', question: '我现在怎么组队接委托？', provider: 'gemini', model: 'gemini-2.5-flash', apiKey: secrets[1] });
  const badTest1 = await p1.wait(p1ByokMark, 'companion', (f) => f.reqId === 'bad-key-1');
  const badAsk2 = await p1.wait(p1ByokMark, 'companion', (f) => f.reqId === 'bad-key-2');
  assert.equal(badTest1.kind, 'test');
  assert.equal(badTest1.ok, false);
  assert.match(badTest1.message, /格式无效/);
  assert.equal(badAsk2.kind, 'reply');
  assert.equal(badAsk2.mode, 'local');
  assert.equal(badAsk2.requestedMode, 'byok');
  assert.equal(badAsk2.fallback, true);
  assert.match(badAsk2.fallbackReason, /格式无效/);

  const p2ByokMark = p2.frames.length;
  p2.send({ t: 'companion', action: 'test', reqId: 'bad-model-3', provider: 'openai', model: '../../evil', apiKey: secrets[2] });
  p2.send({ t: 'companion', action: 'test', reqId: 'bad-vendor-4', provider: 'evil-ai', model: 'x', apiKey: secrets[3] });
  const badModel3 = await p2.wait(p2ByokMark, 'companion', (f) => f.reqId === 'bad-model-3');
  const badVendor4 = await p2.wait(p2ByokMark, 'companion', (f) => f.reqId === 'bad-vendor-4');
  assert.equal(badModel3.ok, false);
  assert.match(badModel3.message, /不受支持/);
  assert.equal(badVendor4.ok, false);
  assert.match(badVendor4.message, /不支持/);

  // None of the test keys may ever be echoed in WS frames.
  const allWsText = JSON.stringify([...p1.frames, ...p2.frames]);
  for (const s of secrets) assert.equal(allWsText.includes(s), false);

  // 4. Kick / reconnect isolation: replacement socket works cleanly, old socket receives nothing after kick.
  const oldMark = p1.frames.length;
  const p1New = await connect('p1');
  await p1.wait(oldMark, 'kicked');
  const newMark = p1New.frames.length;
  p1New.send({ t: 'companion', action: 'ask', reqId: 'after-kick', question: '我现在该做什么？' });
  const afterKickReply = await p1New.wait(newMark, 'companion', (f) => f.reqId === 'after-kick');
  assert.equal(afterKickReply.kind, 'reply');
  assert.equal(afterKickReply.mode, 'local');
  assert.ok(!p1.frames.slice(oldMark).some((f) => f.t === 'companion'));

  // 5. Close all sockets so saves flush to disk, then assert ZERO secrets in .localdata files and server logs.
  await Promise.all([p1New.close(), p2.close()]);
  await waitOnline(0);
  assertNoSecretsOnDisk(path.join(dir, '.localdata'), secrets);
  const serverLogs = logs();
  for (const s of secrets) assert.equal(serverLogs.includes(s), false, 'Secret leaked into server logs');
});
