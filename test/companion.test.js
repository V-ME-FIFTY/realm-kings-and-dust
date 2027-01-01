'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { World } = require('../src/sim');
const { Game } = require('../src/game');
const { createCompanionService, PROVIDERS, PET_PERSONAS, LOCAL_NOTICE } = require('../src/companion');

const ROOT = path.resolve(__dirname, '..');

function makeFakeWs(uid = null, inGame = false) {
  const sent = [];
  return {
    readyState: 1,
    _uid: uid,
    _inGame: inGame,
    sent,
    send(raw) {
      sent.push(JSON.parse(raw));
    },
  };
}

function createHarness() {
  const world = World.create(20270501);
  const store = {
    async savePlayer() {},
    async loadPlayer() { return null; },
  };
  const narrator = {
    enabled: false,
    model: 'gemini-flash-lite-latest',
    async llm() { return null; },
  };
  const game = new Game(world, store, narrator);

  function addOnlinePlayer(uid, name, bg = 'squire', race = 'human', sid = 0) {
    const p = game.newPlayer(uid, name, bg, race);
    const s = world.sGeo(sid);
    p.x = s.x;
    p.y = s.y;
    p.sid = sid;
    p._online = true;
    const ws = makeFakeWs(uid, true);
    game.players.set(uid, p);
    game.socks.set(uid, ws);
    game.byName.set(p.name, uid);
    return { p, ws };
  }

  return { world, game, narrator, addOnlinePlayer };
}

function makeOkResponse(jsonObj) {
  return {
    ok: true,
    status: 200,
    async json() { return jsonObj; },
    body: { async cancel() {} },
  };
}

function makeErrorResponse(status, rawBodyText = 'upstream secret leaked!') {
  let cancelled = false;
  return {
    ok: false,
    status,
    async text() { throw new Error('Should not read raw upstream error body: ' + rawBodyText); },
    async json() { throw new Error('Should not parse raw upstream error body: ' + rawBodyText); },
    body: {
      async cancel() { cancelled = true; },
      get cancelled() { return cancelled; },
    },
  };
}

test('1. BYOK 成功路径：Gemini / OpenAI / DeepSeek 端点、请求头与 redirect 严格正确，密钥绝不出现在 URL 中', async () => {
  const { game, narrator, addOnlinePlayer } = createHarness();
  const { p, ws } = addOnlinePlayer('u1', '阿尔文', 'squire');
  const calls = [];

  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      return makeOkResponse({
        candidates: [{ content: { parts: [{ text: '林鸮轻鸣：先去市场备粮再出发。' }] } }],
      });
    }
    return makeOkResponse({
      choices: [{ message: { content: '林鸮答复：与猎人组队即可接林地伏击。' } }],
    });
  };

  const svc = createCompanionService({ narrator, fetchImpl, rateLimit: { windowMs: 10000, max: 10 } });

  // Gemini BYOK
  const gemKey = 'AIzaSy-TEST-GEMINI-SECRET-12345';
  await svc.handle(ws, {
    t: 'companion',
    action: 'ask',
    reqId: 'r-gem',
    question: '我现在该做什么？',
    petName: '雪羽',
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    apiKey: gemKey,
    // Malicious SSRF attempt must be ignored
    url: 'http://169.254.169.254/latest/meta-data/',
    baseUrl: 'http://127.0.0.1:9999',
  }, game);

  // OpenAI BYOK
  const oaiKey = 'sk-proj-TEST-OPENAI-SECRET-67890';
  await svc.handle(ws, {
    t: 'companion',
    action: 'ask',
    reqId: 'r-oai',
    question: '怎么接团队委托？',
    provider: 'openai',
    model: 'gpt-4o-mini',
    apiKey: oaiKey,
  }, game);

  // DeepSeek BYOK + test action
  const dsKey = 'sk-ds-TEST-DEEPSEEK-SECRET-24680';
  await svc.handle(ws, {
    t: 'companion',
    action: 'ask',
    reqId: 'r-ds',
    question: '怎么打野猪群？',
    provider: 'deepseek',
    model: 'deepseek-chat',
    apiKey: dsKey,
  }, game);
  await svc.handle(ws, {
    t: 'companion',
    action: 'test',
    reqId: 't-ds',
    provider: 'deepseek',
    model: 'deepseek-reasoner',
    apiKey: dsKey,
  }, game);

  assert.equal(calls.length, 4);

  // Verify Gemini call
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  assert.equal(calls[0].url.includes(gemKey), false, 'Gemini API key must never appear in URL');
  assert.equal(calls[0].init.headers['x-goog-api-key'], gemKey);
  assert.equal(calls[0].init.redirect, 'error');

  // Verify OpenAI call
  assert.equal(calls[1].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(calls[1].url.includes(oaiKey), false);
  assert.equal(calls[1].init.headers.Authorization, `Bearer ${oaiKey}`);
  assert.equal(calls[1].init.redirect, 'error');

  // Verify DeepSeek calls
  assert.equal(calls[2].url, 'https://api.deepseek.com/chat/completions');
  assert.equal(calls[2].init.headers.Authorization, `Bearer ${dsKey}`);
  assert.equal(calls[2].init.redirect, 'error');
  assert.equal(JSON.parse(calls[3].init.body).model, 'deepseek-reasoner');

  // Verify responses
  assert.equal(ws.sent[0].kind, 'reply');
  assert.equal(ws.sent[0].mode, 'byok');
  assert.equal(ws.sent[0].provider, 'gemini');
  assert.equal(ws.sent[0].fallback, false);
  assert.match(ws.sent[0].text, /市场备粮/);

  assert.equal(ws.sent[1].mode, 'byok');
  assert.equal(ws.sent[1].provider, 'openai');

  assert.equal(ws.sent[2].mode, 'byok');
  assert.equal(ws.sent[2].provider, 'deepseek');

  assert.equal(ws.sent[3].kind, 'test');
  assert.equal(ws.sent[3].ok, true);
  assert.equal(ws.sent[3].provider, 'deepseek');

  // Verify zero key echoes anywhere in responses or serialized player save
  const allSentStr = JSON.stringify(ws.sent);
  const serialized = JSON.stringify(game.serialize(p));
  for (const secret of [gemKey, oaiKey, dsKey]) {
    assert.equal(allSentStr.includes(secret), false);
    assert.equal(serialized.includes(secret), false);
  }
});

test('2. 上游报错/超时脱敏、安全降级本地指南，且错误消息与控制台日志零密钥泄露', async () => {
  const { game, narrator, addOnlinePlayer } = createHarness();
  const { ws } = addOnlinePlayer('u2', '玛尔塔', 'hunter');
  const secretKey = 'sk-ULTRA-SECRET-KEY-DO-NOT-LEAK-99999';

  const logged = [];
  const origLog = console.log;
  const origErr = console.error;
  const origWarn = console.warn;
  console.log = (...a) => logged.push(a.join(' '));
  console.error = (...a) => logged.push(a.join(' '));
  console.warn = (...a) => logged.push(a.join(' '));

  try {
    let mode = 'http401';
    let lastErrRes = null;
    const fetchImpl = async (_url, init) => {
      if (mode === 'http401') {
        lastErrRes = makeErrorResponse(401, `Invalid API key: ${secretKey}`);
        return lastErrRes;
      }
      if (mode === 'timeout') {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error(`Abort with ${secretKey}`)));
        });
      }
      throw new Error(`ECONNREFUSED ${secretKey}`);
    };

    const svc = createCompanionService({
      narrator,
      fetchImpl,
      timeoutMs: 60,
      rateLimit: { windowMs: 10000, max: 10 },
    });

    // 2a. HTTP 401 on test -> sanitized error, body cancelled
    await svc.handle(ws, {
      t: 'companion', action: 'test', reqId: 't401',
      provider: 'openai', model: 'gpt-4o-mini', apiKey: secretKey,
    }, game);
    assert.equal(lastErrRes.body.cancelled, true);
    assert.equal(ws.sent[0].kind, 'test');
    assert.equal(ws.sent[0].ok, false);
    assert.match(ws.sent[0].message, /401/);

    // 2b. HTTP 401 on ask -> fallback to local guide with explicit reason
    await svc.handle(ws, {
      t: 'companion', action: 'ask', reqId: 'a401',
      question: '饥饿和受伤怎么处理？',
      provider: 'openai', model: 'gpt-4o-mini', apiKey: secretKey,
    }, game);
    assert.equal(ws.sent[1].kind, 'reply');
    assert.equal(ws.sent[1].mode, 'local');
    assert.equal(ws.sent[1].requestedMode, 'byok');
    assert.equal(ws.sent[1].fallback, true);
    assert.match(ws.sent[1].fallbackReason, /401/);
    assert.match(ws.sent[1].text, /生命/);

    // 2c. Timeout on ask -> fallback to local guide with timeout reason
    mode = 'timeout';
    await svc.handle(ws, {
      t: 'companion', action: 'ask', reqId: 'aTimeout',
      question: 'D20 战斗怎么赢？',
      provider: 'gemini', model: 'gemini-2.5-flash', apiKey: secretKey,
    }, game);
    assert.equal(ws.sent[2].mode, 'local');
    assert.equal(ws.sent[2].fallback, true);
    assert.match(ws.sent[2].fallbackReason, /超时/);
    assert.match(ws.sent[2].text, /D20/);

    // 2d. Invalid model rejected without hitting network
    await svc.handle(ws, {
      t: 'companion', action: 'test', reqId: 'tBadModel',
      provider: 'gemini', model: '../../evil-model', apiKey: secretKey,
    }, game);
    assert.equal(ws.sent[3].ok, false);
    assert.match(ws.sent[3].message, /不受支持/);

    // 2e. Zero secret leakage in all sent packets and console logs
    assert.equal(JSON.stringify(ws.sent).includes(secretKey), false);
    assert.equal(logged.join('\n').includes(secretKey), false);
  } finally {
    console.log = origLog;
    console.error = origErr;
    console.warn = origWarn;
  }
});

test('3. 两名玩家并行问答与个人密钥完全隔离、互不串话', async () => {
  const { game, narrator, addOnlinePlayer } = createHarness();
  const a = addOnlinePlayer('pA', '罗兰', 'squire', 'human', 0);
  const b = addOnlinePlayer('pB', '艾琳', 'hunter', 'elf', 1);
  a.p.gold = 123.45;
  b.p.gold = 9.99;

  const keyA = 'sk-ALPHA-KEY-11111111';
  const keyB = 'AIza-BETA-KEY-22222222';
  const seenPrompts = new Map();

  const fetchImpl = async (url, init) => {
    const authKey = init.headers['x-goog-api-key'] || init.headers.Authorization;
    const isA = url.includes('openai.com');
    const delayMs = isA ? 55 : 15; // Player B finishes before Player A
    await new Promise((r) => setTimeout(r, delayMs));
    seenPrompts.set(isA ? 'A' : 'B', { authKey, body: init.body });
    if (isA) {
      return makeOkResponse({ choices: [{ message: { content: '给罗兰的专属回答' } }] });
    }
    return makeOkResponse({ candidates: [{ content: { parts: [{ text: '给艾琳的专属回答' }] } }] });
  };

  const svc = createCompanionService({ narrator, fetchImpl });

  await Promise.all([
    svc.handle(a.ws, {
      t: 'companion', action: 'ask', reqId: 'reqA',
      question: '我有多少钱？', provider: 'openai', model: 'gpt-4o-mini', apiKey: keyA,
    }, game),
    svc.handle(b.ws, {
      t: 'companion', action: 'ask', reqId: 'reqB',
      question: '我现在在哪？', provider: 'gemini', model: 'gemini-2.5-flash', apiKey: keyB,
    }, game),
  ]);

  assert.equal(a.ws.sent.length, 1);
  assert.equal(b.ws.sent.length, 1);
  assert.equal(a.ws.sent[0].reqId, 'reqA');
  assert.equal(a.ws.sent[0].text, '给罗兰的专属回答');
  assert.equal(b.ws.sent[0].reqId, 'reqB');
  assert.equal(b.ws.sent[0].text, '给艾琳的专属回答');

  // Verify each prompt only contains that player's own data, never the other's
  assert.equal(seenPrompts.get('A').authKey, `Bearer ${keyA}`);
  assert.equal(seenPrompts.get('B').authKey, keyB);
  assert.equal(seenPrompts.get('A').body.includes('罗兰'), true);
  assert.equal(seenPrompts.get('A').body.includes('艾琳'), false);
  assert.equal(seenPrompts.get('B').body.includes('艾琳'), true);
  assert.equal(seenPrompts.get('B').body.includes('罗兰'), false);
  assert.equal(seenPrompts.get('B').body.includes('123.45'), false);

  // Neither player object holds any API key
  assert.equal(JSON.stringify(a.p).includes(keyA), false);
  assert.equal(JSON.stringify(b.p).includes(keyB), false);
});

test('4. cancel(ws) / 换继承人（gen 变更）/ 断线时立即中止并丢弃迟到回复', async () => {
  const { game, narrator, addOnlinePlayer } = createHarness();
  const { p, ws } = addOnlinePlayer('u4', '老骑士', 'squire');

  // 4a. cancel(ws) aborts in-flight fetch and drops late reply
  let aborted = false;
  let resolveFetch;
  const fetchCancel = (_url, init) => new Promise((resolve) => {
    init.signal.addEventListener('abort', () => { aborted = true; });
    resolveFetch = () => resolve(makeOkResponse({
      choices: [{ message: { content: '迟到的消息不应送达' } }],
    }));
  });
  const svcCancel = createCompanionService({ narrator, fetchImpl: fetchCancel });
  const pending1 = svcCancel.handle(ws, {
    t: 'companion', action: 'ask', reqId: 'c1',
    question: '测试取消', provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk-cancel-key-12345',
  }, game);
  await new Promise((r) => setTimeout(r, 10));
  svcCancel.cancel(ws);
  resolveFetch();
  await pending1;
  assert.equal(aborted, true);
  assert.equal(ws.sent.length, 0);

  // 4b. Heir generation change (p.gen incremented & p.name changed) drops late reply even without explicit cancel
  let resolveHeir;
  const fetchHeir = () => new Promise((resolve) => {
    resolveHeir = () => resolve(makeOkResponse({
      choices: [{ message: { content: '给上一代的迟到回复' } }],
    }));
  });
  const svcHeir = createCompanionService({ narrator, fetchImpl: fetchHeir });
  const pending2 = svcHeir.handle(ws, {
    t: 'companion', action: 'ask', reqId: 'h1',
    question: '测试换继承人', provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk-heir-key-12345',
  }, game);
  await new Promise((r) => setTimeout(r, 10));
  p.gen = 2;
  p.name = '小骑士';
  resolveHeir();
  await pending2;
  assert.equal(ws.sent.length, 0);

  // 4c. Disconnect (readyState !== 1) drops late reply
  let resolveDisc;
  const fetchDisc = () => new Promise((resolve) => {
    resolveDisc = () => resolve(makeOkResponse({
      choices: [{ message: { content: '断线后的迟到回复' } }],
    }));
  });
  const svcDisc = createCompanionService({ narrator, fetchImpl: fetchDisc });
  const pending3 = svcDisc.handle(ws, {
    t: 'companion', action: 'ask', reqId: 'd1',
    question: '测试断线', provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk-disc-key-12345',
  }, game);
  await new Promise((r) => setTimeout(r, 10));
  ws.readyState = 3; // CLOSED
  resolveDisc();
  await pending3;
  assert.equal(ws.sent.length, 0);
});

test('5. 无密钥默认 AI 路径与本地向导路径（不假装 AI，绝不泄露他人数据与藏宝图真实坐标）', async () => {
  const { game, narrator, addOnlinePlayer } = createHarness();
  const { p, ws } = addOnlinePlayer('u5', '寻宝者', 'peddler', 'human', 0);
  const other = addOnlinePlayer('uOther', '隐藏富豪', 'squire', 'human', 1);
  other.p.gold = 88888;
  other.p.secretNote = 'PRIVATE_OTHER_PLAYER_SECRET';

  // Plant a treasure map with distinct real (x, y) vs blurred (cx, cy)
  p.tmaps = [{
    id: 'tm1',
    name: '王室秘传宝图',
    tier: 3,
    x: 41,
    y: 29,
    cx: 39,
    cy: 27,
    clue: '在河谷古柏东侧三里。',
  }];

  // 5a. Local mode when narrator.enabled === false
  narrator.enabled = false;
  const svcLocal = createCompanionService({
    narrator,
    fetchImpl: async () => { throw new Error('Must not call network in local mode'); },
    rateLimit: { windowMs: 10000, max: 10 },
  });

  await svcLocal.handle(ws, { t: 'companion', action: 'status', reqId: 'st1' }, game);
  assert.equal(ws.sent[0].kind, 'status');
  assert.equal(ws.sent[0].defaultAi, false);
  assert.equal(ws.sent[0].providers.length, 4);
  assert.equal(ws.sent[0].localNotice, LOCAL_NOTICE);

  await svcLocal.handle(ws, { t: 'companion', action: 'ask', reqId: 'loc1', question: '藏宝图怎么挖宝？' }, game);
  const tmapReply = ws.sent[1];
  assert.equal(tmapReply.mode, 'local');
  assert.equal(tmapReply.notice, LOCAL_NOTICE);
  assert.match(tmapReply.text, /39,27/);
  assert.equal(tmapReply.text.includes('41,29'), false, 'Must NEVER leak real treasure map coordinates');
  assert.equal(tmapReply.text.includes('88888'), false);
  assert.equal(tmapReply.text.includes('PRIVATE_OTHER_PLAYER_SECRET'), false);

  await svcLocal.handle(ws, { t: 'companion', action: 'ask', reqId: 'loc2', question: '怎么组队接团队委托？' }, game);
  assert.match(ws.sent[2].text, /暮色巡防/);
  assert.match(ws.sent[2].text, /林地伏击/);
  assert.match(ws.sent[2].text, /救济车队/);
  assert.match(ws.sent[2].text, /勘查麦田/);

  // 5b. Default AI mode when narrator.enabled === true
  let capturedPrompt = '';
  narrator.enabled = true;
  narrator.llm = async (_sys, prompt, opts) => {
    capturedPrompt = prompt;
    assert.match(_sys, /改名.*恢复默认/);
    assert.match(_sys, /不填密钥也能玩和提问.*请勿把密钥发到聊天框/);
    assert.ok(opts.signal);
    return '服务端默认林鸮回应：建议先去接取团队委托。';
  };
  const svcDefault = createCompanionService({
    narrator,
    fetchImpl: async () => { throw new Error('Default AI uses narrator.llm, not BYOK fetch'); },
  });
  await svcDefault.handle(ws, { t: 'companion', action: 'ask', reqId: 'def1', question: '下一步怎么玩？' }, game);
  const defReply = ws.sent[3];
  assert.equal(defReply.mode, 'default');
  assert.equal(defReply.fallback, false);
  assert.match(defReply.text, /服务端默认林鸮回应/);

  // Prompt sent to default AI must also NEVER contain real tmap (41,29) or other player's private data
  assert.equal(capturedPrompt.includes('"x":41'), false);
  assert.equal(capturedPrompt.includes('"y":29'), false);
  assert.equal(capturedPrompt.includes('"cx":39'), true);
  assert.equal(capturedPrompt.includes('88888'), false);
  assert.equal(capturedPrompt.includes('PRIVATE_OTHER_PLAYER_SECRET'), false);
});

test('无密钥的伙伴能说明改名与可选 API 入口，普通问题不提示接入', async () => {
  const { game, narrator, addOnlinePlayer } = createHarness();
  const { ws } = addOnlinePlayer('new', '新旅人');
  const service = createCompanionService({ narrator });
  async function ask(question, petStyle, petName) {
    await service.handle(ws, { t: 'companion', action: 'ask', question, petStyle, petName }, game);
    const reply = ws.sent.at(-1);
    assert.equal(reply.mode, 'local');
    return reply.text;
  }
  assert.match(await ask('怎么给伙伴改名？'), /改名.*保存.*恢复默认/);
  assert.match(await ask('怎么导入 API Key？'), /不填密钥也能玩.*服务商.*启用个人密钥.*请勿把密钥发到聊天框/);
  const normal = await ask('我现在该做什么？', 'openai');
  assert.match(normal, /^Gpt/);
  assert.doesNotMatch(normal, /密钥|API/);
  assert.match(await ask('我现在该做什么？', 'deepseek', '<白>\u202e鲸'), /^白鲸/);
});

test('6. 未入场拦截、限流生效、存档无密钥残留，以及前端模块导出与 reset() 清空验证', async () => {
  const { game, narrator, addOnlinePlayer } = createHarness();
  const svc = createCompanionService({
    narrator,
    fetchImpl: async () => makeOkResponse({ choices: [{ message: { content: 'ok' } }] }),
    rateLimit: { windowMs: 10000, max: 4 },
  });

  // 6a. Unauthenticated / not-in-game socket gets polite error
  const guestWs = makeFakeWs(null, false);
  await svc.handle(guestWs, { t: 'companion', action: 'ask', reqId: 'g1', question: '你好' }, game);
  assert.equal(guestWs.sent[0].kind, 'error');
  assert.equal(guestWs.sent[0].code, 'not_in_game');

  // 6b. Rate limit enforces max 4 requests per window
  const { p, ws } = addOnlinePlayer('u6', '游侠', 'hunter');
  for (let i = 1; i <= 5; i++) {
    await svc.handle(ws, { t: 'companion', action: 'ask', reqId: `rl-${i}`, question: '我现在该做什么？' }, game);
  }
  assert.equal(ws.sent.slice(0, 4).every((m) => m.kind === 'reply'), true);
  assert.equal(ws.sent[4].kind, 'error');
  assert.equal(ws.sent[4].code, 'rate_limit');

  // Verify player save has zero companion/apiKey fields
  const savedKeys = Object.keys(game.serialize(p));
  assert.equal(savedKeys.some((k) => /key|companion|provider|token/i.test(k)), false);

  // 6c. The standalone nickname helper is the only code that can access localStorage.
  const frontJs = fs.readFileSync(path.join(ROOT, 'public/companion.js'), 'utf8');
  const frontJsNoComments = frontJs.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  const frontCss = fs.readFileSync(path.join(ROOT, 'public/companion.css'), 'utf8');
  const petSvgFiles = [
    'public/art/pet-gpt-dragon.svg',
    'public/art/pet-deepseek-fish.svg',
    'public/art/pet-gemini-catgirl.svg',
    'public/art/pet-claude-buddy.svg',
  ];
  const allPetSvgs = petSvgFiles.map((rel) => {
    const abs = path.join(ROOT, rel);
    assert.equal(fs.existsSync(abs), true, `Missing SVG: ${rel}`);
    const svg = fs.readFileSync(abs, 'utf8');
    assert.match(svg, /^<svg\b/);
    return svg;
  }).join('\n');

  const nicknameFn = frontJsNoComments.match(/function nickname\([^]*?\n\}/)?.[0];
  assert.ok(nicknameFn && /realm\.companion\.name\./.test(nicknameFn));
  assert.doesNotMatch(nicknameFn, /apiKey|message|state\.|token|password/i);
  assert.doesNotMatch(frontJsNoComments.replace(nicknameFn, ''), /\b(localStorage|sessionStorage|document\.cookie|location)\b/);
  assert.equal(/\.innerHTML\b/.test(frontJsNoComments), false, 'Frontend companion must render via textContent only');
  assert.equal(/\b(purple|violet|indigo|magenta)\b/i.test(frontCss + allPetSvgs), false, 'No purple colors allowed');

  // 6d. Import ES module public/companion.js and verify exports + 4 pets + reset() clearing behavior
  const mod = await import(pathToFileURL(path.join(ROOT, 'public/companion.js')).href);
  assert.equal(typeof mod.createCompanion, 'function');
  assert.equal(typeof mod.deriveGreetingAndMood, 'function');
  assert.equal(typeof mod.buildQuickQuestions, 'function');
  assert.equal(mod.DEFAULT_PROVIDERS.length, 4);

  // Keep local greetings, the server prompt and the mood sent with AI replies consistent.
  const scenes = {
    town: { sid: 0 },
    road: { sid: null, travel: {} },
    party: { sid: 0, partyInfo: { members: [{}, {}] } },
    danger: { sid: 0, enc: { enemy: '野狼' }, partyInfo: { members: [{}, {}] } },
  };
  for (const [scene, state] of Object.entries(scenes)) {
    const greetings = new Set();
    for (const [id, persona] of Object.entries(PET_PERSONAS)) {
      const { greeting, mood } = mod.deriveGreetingAndMood(state, id);
      assert.equal(mod.PET_PROFILES[id].fullName, persona.title);
      assert.equal(mod.PET_PROFILES[id].defaultName, persona.defaultName);
      assert.equal(mood, persona.moods[scene], `${id} / ${scene}`);
      assert.ok(greeting?.trim());
      greetings.add(greeting);
    }
    assert.equal(greetings.size, 4, `各角色应有不同的 ${scene} 台词`);
  }

  // Minimal DOM mock to exercise open(), BYOK enable, ask, XSS textContent, and reset()
  const makeEl = (tag) => {
    const listeners = new Map();
    const classes = new Set();
    const el = {
      tagName: String(tag).toUpperCase(),
      children: [],
      style: {},
      dataset: {},
      value: '',
      disabled: false,
      open: false,
      scrollTop: 0,
      scrollHeight: 100,
      _text: '',
      get textContent() { return this._text; },
      set textContent(v) {
        this._text = String(v ?? '');
        if (this._text === '') this.children = [];
      },
      get firstChild() { return this.children[0] || null; },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        toggle(c, f) { if (f === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); } else if (f) classes.add(c); else classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      set className(s) { classes.clear(); String(s || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get className() { return [...classes].join(' '); },
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = String(v); },
      appendChild(child) { this.children.push(child); return child; },
      removeChild(child) { this.children = this.children.filter((c) => c !== child); },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      dispatch(ev, evtObj = {}) {
        for (const fn of listeners.get(ev) || []) fn({ preventDefault() {}, target: el, ...evtObj });
      },
      focus() {},
      select() {},
      reportValidity() {},
      querySelectorAll(sel) {
        const res = [];
        const want = sel.toUpperCase();
        const walk = (node) => {
          for (const c of node.children) {
            if (c.tagName === want) res.push(c);
            walk(c);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const origDoc = globalThis.document;
  const origStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const saved = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: k => saved.get(k) ?? null,
    setItem: (k, v) => saved.set(k, v),
    removeItem: k => saved.delete(k),
  } });
  globalThis.document = {
    createElement: makeEl,
    addEventListener() {},
  };

  try {
    const root = makeEl('div');
    const outbound = [];
    const ui = mod.createCompanion({
      root,
      send: (obj) => outbound.push(obj),
      getState: () => ({ sid: 0, hp: 50, maxHp: 100, hunger: 70 }),
    });

    ui.setOwner('local:p1');
    ui.openSettings();
    assert.equal(ui._snapshot().isOpen, true);
    assert.equal(root.querySelectorAll('details')[0].open, true);
    assert.equal(outbound.length, 1, '打开设置不应自动测试或发送密钥');
    assert.equal(outbound[0].action, 'status');
    ui.close();
    ui.open();
    assert.equal(root.querySelectorAll('details')[0].open, false);

    // Feed status response
    ui.handle({ t: 'companion', kind: 'status', reqId: outbound[0].reqId, defaultAi: false, providers: Object.values(PROVIDERS) });

    // Locate keyInput & enableBtn in mock tree
    const walkFind = (node, pred) => {
      if (pred(node)) return node;
      for (const c of node.children) {
        const hit = walkFind(c, pred);
        if (hit) return hit;
      }
      return null;
    };
    const keyInput = walkFind(root, (n) => n.id === 'cmpApiKey');
    const provSelect = walkFind(root, (n) => n.id === 'cmpProvider');
    const enableBtn = walkFind(root, (n) => n.tagName === 'BUTTON' && n.textContent === '启用个人密钥');
    const testBtn = walkFind(root, (n) => n.tagName === 'BUTTON' && n.textContent === '测试连接');
    const askInput = walkFind(root, (n) => n.className.includes('cmp-input'));
    const askForm = walkFind(root, (n) => n.className.includes('cmp-form'));
    const dragonBtn = walkFind(root, (n) => n.tagName === 'BUTTON' && n.attrs['data-pet'] === 'openai');
    const fishBtn = walkFind(root, (n) => n.tagName === 'BUTTON' && n.attrs['data-pet'] === 'deepseek');
    const claudeBtn = walkFind(root, (n) => n.tagName === 'BUTTON' && n.attrs['data-pet'] === 'claude');
    assert.ok(keyInput && provSelect && enableBtn && testBtn && askInput && askForm && dragonBtn && fishBtn && claudeBtn);

    // Default pet is Gemini
    assert.equal(ui._snapshot().petId, 'gemini');
    assert.equal(ui._snapshot().petName, 'Gemini');
    assert.equal(ui._snapshot().avatar, 'art/pet-gemini-catgirl.svg');

    // Manual switching works in local mode
    dragonBtn.dispatch('click');
    assert.equal(ui._snapshot().petId, 'openai');
    assert.equal(ui._snapshot().petName, 'Gpt');
    assert.equal(ui._snapshot().avatar, 'art/pet-gpt-dragon.svg');

    fishBtn.dispatch('click');
    assert.equal(ui._snapshot().petId, 'deepseek');
    assert.equal(ui._snapshot().petName, 'Deepseek');
    assert.equal(ui._snapshot().avatar, 'art/pet-deepseek-fish.svg');

    const renameBtn = walkFind(root, n => n.attrs['aria-controls'] === 'cmpRename');
    const renameInput = walkFind(root, n => n.className === 'cmp-rename-input');
    const renameForm = walkFind(root, n => n.id === 'cmpRename');
    const restore = walkFind(root, n => n.classList.contains('cmp-rename-reset'));
    const rename = value => {
      renameBtn.dispatch('click');
      renameInput.value = value;
      renameForm.dispatch('submit');
    };
    rename('<>\u200b');
    assert.equal(ui._snapshot().petName, 'Deepseek');
    assert.equal(renameForm.classList.contains('hidden'), false);
    renameInput.value = '未保存的名字';
    dragonBtn.dispatch('click');
    assert.equal(renameInput.value, '');
    assert.equal(renameForm.classList.contains('hidden'), true);
    assert.equal(ui._snapshot().petName, 'Gpt');
    rename('  <白>\u202e龙  ');
    assert.equal(ui._snapshot().petName, '白龙');
    fishBtn.dispatch('click');
    assert.equal(ui._snapshot().petName, 'Deepseek');
    rename('一二三四五六七八九十十一十二');
    assert.equal(ui._snapshot().petName, '一二三四五六七八九十十一');
    assert.equal(walkFind(root, n => n.className === 'cmp-greeting-label').textContent, ui._snapshot().petName);
    renameBtn.dispatch('click');
    restore.dispatch('click');
    assert.equal(ui._snapshot().petName, 'Deepseek');

    // A cosmetic override must never route a key to the pet's provider.
    const ask = () => {
      const before = outbound.length;
      askInput.value = '下一步做什么？';
      askForm.dispatch('submit');
      assert.equal(outbound.length, before + 1);
      const msg = outbound.at(-1);
      assert.equal(msg.action, 'ask');
      ui.handle({ t: 'companion', kind: 'reply', reqId: msg.reqId, mode: msg.apiKey ? 'byok' : 'local', text: '向前走。' });
      return msg;
    };
    for (const id of ['openai', 'deepseek', 'claude', 'gemini']) {
      provSelect.value = id;
      provSelect.dispatch('change');
      assert.equal(ui._snapshot().petId, id);
      const other = id === 'openai' ? 'deepseek' : 'openai';
      ui.selectPet(other);
      const key = `test-only-${id}-12345678`;
      keyInput.value = key;
      enableBtn.dispatch('click');
      assert.equal(ui._snapshot().petId, id, '启用个人密钥后恢复对应形象');
      ui.selectPet(other);
      const bound = ask();
      assert.equal(bound.petStyle, other);
      assert.equal(bound.apiKey, key);
      assert.equal(bound.provider, id);
      assert.equal(bound.model, PROVIDERS[id].defaultModel);

      keyInput.value = 'test-unsubmitted-replacement';
      provSelect.value = other;
      provSelect.dispatch('change');
      assert.equal(keyInput.value, '');
      assert.equal(ui._snapshot().hasApiKey, false);
      assert.equal(ui._snapshot().byokEnabled, false);
      const sentCount = outbound.length;
      testBtn.dispatch('click');
      assert.equal(outbound.length, sentCount, '切换服务商后不得用旧密钥测试连接');
      const local = ask();
      assert.equal(local.petStyle, other);
      assert.ok(!('apiKey' in local) && !('provider' in local));
    }

    // Changing provider select auto-links Claude -> Claude
    provSelect.value = 'claude';
    provSelect.dispatch('change');
    assert.equal(ui._snapshot().petId, 'claude');
    assert.equal(ui._snapshot().petName, 'Claude');
    assert.equal(ui._snapshot().avatar, 'art/pet-claude-buddy.svg');

    keyInput.value = 'sk-ant-MEMORY-ONLY-KEY-12345';
    enableBtn.dispatch('click');
    assert.equal(ui._snapshot().byokEnabled, true);
    assert.equal(ui._snapshot().hasApiKey, true);
    ui.setOwner('local:p1');
    assert.equal(ui._snapshot().hasApiKey, true, '同身份重连应保留密钥');
    assert.deepEqual([...saved], [['realm.companion.name.local:p1.openai', '白龙']]);

    // A second operation would cancel the first one on the server without a reply.
    testBtn.dispatch('click');
    const testMsg = outbound.at(-1);
    assert.equal(testMsg.action, 'test');
    assert.equal(askInput.disabled, true);
    askInput.value = '测试期间的草稿';
    askForm.dispatch('submit');
    assert.equal(outbound.at(-1), testMsg);
    assert.equal(askInput.value, '测试期间的草稿');
    ui.handle({ t: 'joined' });
    assert.equal(askInput.disabled, false);
    assert.equal(ui._snapshot().pendingTest, false);
    assert.equal(ui._snapshot().hasApiKey, true);
    askForm.dispatch('submit');
    const pending = outbound.at(-1);
    assert.equal(pending.action, 'ask');
    assert.equal(testBtn.disabled, true);
    testBtn.dispatch('click');
    assert.equal(outbound.at(-1), pending);
    ui.handle({ t: 'state' });
    assert.equal(ui._snapshot().pendingAsk, true);
    ui.handle({ t: 'joined' });
    assert.equal(ui._snapshot().pendingAsk, false);
    assert.equal(testBtn.disabled, false);
    assert.equal(askInput.disabled, false);
    assert.equal(ui._snapshot().hasApiKey, true);

    // Submit a question while BYOK is enabled
    askInput.value = '<img src=x onerror=alert(1)>';
    askForm.dispatch('submit');
    const askMsg = outbound.at(-1);
    assert.equal(askMsg.action, 'ask');
    assert.equal(askMsg.apiKey, 'sk-ant-MEMORY-ONLY-KEY-12345');
    assert.equal(askMsg.provider, 'claude');
    assert.equal(askMsg.petStyle, 'claude');
    assert.equal(ui._snapshot().pendingAsk, true);

    // Reset must wipe messages, memory apiKey, input value, pending request, restore default pet, and close panel
    ui.reset();
    const afterReset = ui._snapshot();
    assert.equal(afterReset.isOpen, false);
    assert.equal(afterReset.petId, 'gemini');
    assert.equal(afterReset.petName, 'Gemini');
    assert.equal(afterReset.hasApiKey, false);
    assert.equal(afterReset.byokEnabled, false);
    assert.equal(afterReset.messageCount, 0);
    assert.equal(afterReset.pendingAsk, false);
    assert.equal(keyInput.value, '');

    // Late reply for pre-reset reqId must be ignored
    ui.handle({ t: 'companion', kind: 'reply', reqId: askMsg.reqId, mode: 'byok', text: '迟到消息' });
    assert.equal(ui._snapshot().messageCount, 0);
    ui.setOwner('local:p1');
    ui.open();
    dragonBtn.dispatch('click');
    assert.equal(ask().petName, '白龙');
    keyInput.value = 'dummy-private-key';
    enableBtn.dispatch('click');
    ui.setOwner('local:p2');
    assert.equal(ui._snapshot().hasApiKey, false);
    assert.equal(ui._snapshot().messageCount, 0);
    ui.open();
    dragonBtn.dispatch('click');
    assert.equal(ui._snapshot().petName, 'Gpt');
    rename('风铃');
    ui.setOwner('local:p1');
    ui.open();
    dragonBtn.dispatch('click');
    assert.equal(ui._snapshot().petName, '白龙');
    renameBtn.dispatch('click');
    restore.dispatch('click');
    assert.equal(ui._snapshot().petName, 'Gpt');
    assert.deepEqual([...saved], [['realm.companion.name.local:p2.openai', '风铃']]);
  } finally {
    globalThis.document = origDoc;
    if (origStorage) Object.defineProperty(globalThis, 'localStorage', origStorage);
    else delete globalThis.localStorage;
  }
});

test('四种伙伴的本地 WebP 动作表完整且帧范围有效', () => {
  const publicDir = path.join(ROOT, 'public');
  const pets = JSON.parse(fs.readFileSync(path.join(publicDir, 'art/companions/manifest.json'), 'utf8'));
  const files = new Set();
  for (const id of Object.keys(PROVIDERS)) {
    for (const action of ['idle', 'think', 'happy', 'danger']) {
      const clip = pets[id]?.[action];
      assert.ok(clip, `${id} 缺少 ${action} 动画`);
      const { src, width, height, columns, frames, fps } = clip;
      assert.equal(src, `art/companions/${id}/${action}.webp`);
      assert.ok([width, height, columns, frames].every(n => Number.isInteger(n) && n > 0), src);
      assert.ok(frames > 1 && Number.isFinite(fps) && fps > 0, src);
      const buf = fs.readFileSync(path.join(publicDir, src));
      assert.equal(buf.toString('ascii', 0, 4), 'RIFF', src);
      assert.equal(buf.readUInt32LE(4) + 8, buf.length, src);
      assert.equal(buf.toString('ascii', 8, 12), 'WEBP', src);
      // WebP extended canvas dimensions are 24-bit little endian values minus one.
      if (buf.toString('ascii', 12, 16) === 'VP8X') {
        assert.equal(buf.readUIntLE(24, 3) + 1, width * columns, src);
        assert.equal(buf.readUIntLE(27, 3) + 1, height * Math.ceil(frames / columns), src);
      }
      files.add(src);
    }
  }
  assert.equal(files.size, 16);
});

test('8. Claude（Anthropic）官方端点 BYOK 成功与失败脱敏测试', async () => {
  const { game, narrator, addOnlinePlayer } = createHarness();
  const { p, ws } = addOnlinePlayer('u8', '旅伴', 'novice');
  const claudeKey = 'sk-ant-api03-SECRET-CLAUDE-KEY-777777';
  const calls = [];

  let failNext = false;
  let lastErrRes = null;
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (failNext) {
      lastErrRes = makeErrorResponse(401, `invalid x-api-key ${claudeKey}`);
      return lastErrRes;
    }
    return makeOkResponse({
      id: 'msg_123',
      type: 'message',
      content: [{ type: 'text', text: '提灯来啦，先在城镇补齐口粮再启程。' }],
    });
  };

  const svc = createCompanionService({ narrator, fetchImpl, rateLimit: { windowMs: 10000, max: 10 } });

  // 8a. Claude ask success
  await svc.handle(ws, {
    t: 'companion', action: 'ask', reqId: 'cl-ask',
    question: '我现在该做什么？',
    petName: 'Claude', petStyle: 'claude',
    provider: 'claude', model: 'claude-sonnet-4-20250514', apiKey: claudeKey,
    url: 'http://127.0.0.1:8000/ssrf',
  }, game);

  // 8b. Claude test success with haiku
  await svc.handle(ws, {
    t: 'companion', action: 'test', reqId: 'cl-test',
    provider: 'claude', model: 'claude-3-5-haiku-latest', apiKey: claudeKey,
  }, game);

  // 8c. Claude 401 failure -> sanitized & fallback to local
  failNext = true;
  await svc.handle(ws, {
    t: 'companion', action: 'ask', reqId: 'cl-fail',
    question: '怎么组队接团队委托？',
    petName: 'Claude', petStyle: 'claude',
    provider: 'claude', model: 'claude-3-7-sonnet-latest', apiKey: claudeKey,
  }, game);

  assert.equal(calls.length, 3);
  for (const c of calls) {
    assert.equal(c.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(c.url.includes(claudeKey), false);
    assert.equal(c.init.redirect, 'error');
    assert.equal(c.init.headers['x-api-key'], claudeKey);
    assert.equal(c.init.headers['anthropic-version'], '2023-06-01');
    assert.equal(c.init.headers['content-type'], 'application/json');
  }

  assert.equal(ws.sent[0].kind, 'reply');
  assert.equal(ws.sent[0].mode, 'byok');
  assert.equal(ws.sent[0].provider, 'claude');
  assert.equal(ws.sent[0].providerLabel, 'Claude');
  assert.match(ws.sent[0].text, /提灯来啦/);

  assert.equal(ws.sent[1].kind, 'test');
  assert.equal(ws.sent[1].ok, true);
  assert.equal(ws.sent[1].provider, 'claude');

  assert.equal(lastErrRes.body.cancelled, true);
  assert.equal(ws.sent[2].mode, 'local');
  assert.equal(ws.sent[2].fallback, true);
  assert.match(ws.sent[2].fallbackReason, /401/);
  assert.match(ws.sent[2].text, /暮色巡防/);

  // Zero key leakage anywhere in responses or serialized save
  assert.equal(JSON.stringify(ws.sent).includes(claudeKey), false);
  assert.equal(JSON.stringify(game.serialize(p)).includes(claudeKey), false);
});

test('7. 单连接并发限制（新请求中止旧请求）、输入/输出长度与上游响应体上限，以及重定向与异常堆栈脱敏', async () => {
  const { game, narrator, addOnlinePlayer } = createHarness();
  const { ws } = addOnlinePlayer('u7', '守夜人', 'squire');
  const secretKey = 'sk-STACK-SECRET-KEY-88888888';

  // 7a. Same ws sends 2 concurrent requests -> 1st is aborted immediately, only 2nd delivers
  let active = 0;
  let maxActive = 0;
  let firstAborted = false;
  let resolveFirst;
  const fetchConc = (_url, init) => {
    assert.equal(init.redirect, 'error');
    const bodyObj = JSON.parse(init.body);
    const isFirst = bodyObj.messages[1].content.includes('第一个问题');
    active += 1;
    maxActive = Math.max(maxActive, active);
    if (isFirst) {
      return new Promise((resolve) => {
        init.signal.addEventListener('abort', () => {
          firstAborted = true;
          active -= 1;
        });
        resolveFirst = () => resolve(makeOkResponse({
          choices: [{ message: { content: '旧请求的迟到回复' } }],
        }));
      });
    }
    return new Promise((resolve) => {
      setTimeout(() => {
        active -= 1;
        resolve(makeOkResponse({
          choices: [{ message: { content: '新请求的有效回复' } }],
        }));
      }, 20);
    });
  };

  const svcConc = createCompanionService({ narrator, fetchImpl: fetchConc, rateLimit: { windowMs: 10000, max: 10 } });
  const p1 = svcConc.handle(ws, {
    t: 'companion', action: 'ask', reqId: 'conc-1',
    question: '第一个问题', provider: 'openai', model: 'gpt-4o-mini', apiKey: secretKey,
  }, game);
  await new Promise((r) => setTimeout(r, 10));
  const p2 = svcConc.handle(ws, {
    t: 'companion', action: 'ask', reqId: 'conc-2',
    question: '第二个问题', provider: 'openai', model: 'gpt-4o-mini', apiKey: secretKey,
  }, game);
  await p2;
  resolveFirst();
  await p1;

  assert.equal(firstAborted, true, 'Older in-flight request on same ws must be aborted');
  assert.equal(maxActive, 1, 'Peak concurrent active upstream requests per ws must be 1');
  assert.equal(ws.sent.length, 1);
  assert.equal(ws.sent[0].reqId, 'conc-2');
  assert.equal(ws.sent[0].text, '新请求的有效回复');

  // 7b. Max input (<=400) & max output (<=1200) truncation
  let sentQuestionLen = 0;
  const fetchBounds = async (_url, init) => {
    assert.equal(init.redirect, 'error');
    const bodyObj = JSON.parse(init.body);
    const userMsg = bodyObj.messages[1].content;
    const idx = userMsg.indexOf('玩家提问：');
    sentQuestionLen = userMsg.slice(idx + '玩家提问：'.length).length;
    return makeOkResponse({
      choices: [{ message: { content: '答'.repeat(3000) } }],
    });
  };
  const svcBounds = createCompanionService({ narrator, fetchImpl: fetchBounds, rateLimit: { windowMs: 10000, max: 10 } });
  await svcBounds.handle(ws, {
    t: 'companion', action: 'ask', reqId: 'len-1',
    question: '问'.repeat(1000), provider: 'openai', model: 'gpt-4o-mini', apiKey: secretKey,
  }, game);
  assert.equal(sentQuestionLen, 400);
  assert.equal(ws.sent[1].text.length, 1200);

  // 7c. Oversized streaming response body (>64KB) aborted & safely downgraded
  let readerCancelled = false;
  const fetchHuge = async () => ({
    ok: true,
    status: 200,
    body: {
      getReader() {
        let count = 0;
        return {
          async read() {
            count += 1;
            if (count > 10) return { done: true, value: undefined };
            return { done: false, value: Buffer.alloc(16 * 1024, 65) };
          },
          async cancel() { readerCancelled = true; },
        };
      },
    },
  });
  const svcHuge = createCompanionService({ narrator, fetchImpl: fetchHuge, rateLimit: { windowMs: 10000, max: 10 } });
  await svcHuge.handle(ws, {
    t: 'companion', action: 'ask', reqId: 'huge-1',
    question: '我现在该做什么？', provider: 'openai', model: 'gpt-4o-mini', apiKey: secretKey,
  }, game);
  assert.equal(readerCancelled, true);
  assert.equal(ws.sent[2].mode, 'local');
  assert.equal(ws.sent[2].fallback, true);
  assert.match(ws.sent[2].fallbackReason, /上限/);

  // 7d. Redirect / thrown exception stack & secret completely sanitized (zero stack trace or key leak)
  const logged = [];
  const origErr = console.error;
  const origLog = console.log;
  console.error = (...a) => logged.push(a.join(' '));
  console.log = (...a) => logged.push(a.join(' '));
  try {
    const fetchRedirectErr = async (_url, init) => {
      assert.equal(init.redirect, 'error');
      const err = new TypeError(`unexpected redirect with ${secretKey} at https://evil.example/steal`);
      err.stack = `TypeError: unexpected redirect with ${secretKey}\n    at secretInternalFrame (/srv/secret/path.js:99:1)`;
      throw err;
    };
    const svcRedir = createCompanionService({ narrator, fetchImpl: fetchRedirectErr, rateLimit: { windowMs: 10000, max: 10 } });
    await svcRedir.handle(ws, {
      t: 'companion', action: 'test', reqId: 'redir-1',
      provider: 'openai', model: 'gpt-4o-mini', apiKey: secretKey,
    }, game);
    const resPacket = JSON.stringify(ws.sent[3]);
    assert.equal(ws.sent[3].ok, false);
    assert.equal(resPacket.includes(secretKey), false);
    assert.equal(resPacket.includes('secretInternalFrame'), false);
    assert.equal(resPacket.includes('evil.example'), false);
    assert.equal(logged.join('\n').includes(secretKey), false);
  } finally {
    console.error = origErr;
    console.log = origLog;
  }
});
