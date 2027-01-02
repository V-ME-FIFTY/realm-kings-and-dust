#!/usr/bin/env node
// 《列王与尘土》桌面 + 手机双端真实浏览器端到端实操验收脚本
// 运行方式：node tools/ui-smoke.mjs
// 特性：
// - 自动隔离临时目录运行 server.js（绝不触碰工作区 .localdata、package.json 或业务代码）
// - 在 os.tmpdir()/realm-e2e-deps 中加载 playwright-core 并优先复用本机 Chrome / Edge
// - 严禁向任何非 localhost 外网发起网络请求（浏览器层 route 强制拦截）
// - 覆盖新手引导、伙伴与联机等真实点击操作，输出结构化 JSON + 文本报告与 6+ 张清晰截图

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

// ------------------------------------------------------------------ utilities
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function findBrowserExecutable() {
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      ]
    : [
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function loadPlaywrightCore() {
  const depsDir = path.join(os.tmpdir(), 'realm-e2e-deps');
  const pwPkg = path.join(depsDir, 'node_modules', 'playwright-core', 'package.json');
  if (!fs.existsSync(pwPkg)) {
    fs.mkdirSync(depsDir, { recursive: true });
    // Locate npm-cli.js next to real node or fallback to npm.cmd
    const nodeDir = path.dirname(process.execPath);
    const npmCliCandidates = [
      path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      'C:\\Workzone\\tools\\node-v26.13.1-win-x64\\node_modules\\npm\\bin\\npm-cli.js',
    ];
    const npmCli = npmCliCandidates.find((p) => fs.existsSync(p));
    let res;
    if (npmCli) {
      res = spawnSync(process.execPath, [npmCli, 'install', '--prefix', depsDir, '--no-save', 'playwright-core'], {
        stdio: 'inherit',
      });
    } else {
      const cmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      res = spawnSync(cmd, ['install', '--prefix', depsDir, '--no-save', 'playwright-core'], {
        stdio: 'inherit',
        shell: process.platform === 'win32',
      });
    }
    if (res.status !== 0 || !fs.existsSync(pwPkg)) {
      throw new Error(`Failed to install playwright-core into ${depsDir} (exit=${res.status})`);
    }
  }
  return require(path.join(depsDir, 'node_modules', 'playwright-core'));
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

function prepareIsolatedWorkspace() {
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'realm-e2e-run-'));
  fs.copyFileSync(path.join(PROJECT_ROOT, 'server.js'), path.join(runDir, 'server.js'));
  fs.copyFileSync(path.join(PROJECT_ROOT, 'firebase-applet-config.json'), path.join(runDir, 'firebase-applet-config.json'));
  copyDirRecursive(path.join(PROJECT_ROOT, 'src'), path.join(runDir, 'src'));
  copyDirRecursive(path.join(PROJECT_ROOT, 'public'), path.join(runDir, 'public'));

  // Pre-generate a clean deterministic world without wild monsters/bandits to prevent random road interruptions.
  const localDataDir = path.join(runDir, '.localdata');
  fs.mkdirSync(path.join(localDataDir, 'players'), { recursive: true });
  const simMod = require(path.join(runDir, 'src', 'sim.js'));
  const world = simMod.World.create(424242);
  world.st.monsters = {};
  world.st.gangs = {};
  world.st.lastReal = Date.now();
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(world.st), 'utf8'));
  fs.writeFileSync(path.join(localDataDir, 'world.json.gz'), gz);

  return runDir;
}

function buildCleanEnv(port) {
  const env = { ...process.env };
  // Clear all cloud / Firestore / external AI provider keys to guarantee store=local, ai=off
  const stripKeys = [
    'K_SERVICE', 'K_REVISION', 'K_CONFIGURATION',
    'USE_FIRESTORE', 'GOOGLE_APPLICATION_CREDENTIALS', 'FIRESTORE_EMULATOR_HOST',
    'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENAI_API_KEY', 'DEEPSEEK_API_KEY',
    'ANTHROPIC_API_KEY', 'CLAUDE_API_KEY', 'AI_API_KEY', 'LLM_API_KEY',
  ];
  for (const k of stripKeys) delete env[k];
  for (const k of Object.keys(env)) {
    if (/^(GEMINI|OPENAI|DEEPSEEK|ANTHROPIC|CLAUDE|FIREBASE)_/i.test(k)) delete env[k];
  }
  env.PORT = String(port);
  const existingNodePath = env.NODE_PATH ? env.NODE_PATH.split(path.delimiter) : [];
  env.NODE_PATH = [path.join(PROJECT_ROOT, 'node_modules'), ...existingNodePath].join(path.delimiter);
  return env;
}

async function startIsolatedServer(runDir, port) {
  const child = spawn(process.execPath, [path.join(runDir, 'server.js')], {
    cwd: runDir,
    env: buildCleanEnv(port),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d.toString(); });
  child.stderr.on('data', (d) => { stderr += d.toString(); });

  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Isolated server exited prematurely (code=${child.exitCode}).\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`);
    }
    if (stdout.includes(`listening on http://localhost:${port}`)) {
      return { child, getLogs: () => ({ stdout, stderr }) };
    }
    await sleep(100);
  }
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  throw new Error(`Timed out waiting for isolated server on port ${port}.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`);
}

async function killServer(child) {
  if (!child || child.exitCode !== null) return;
  try {
    child.kill('SIGTERM');
  } catch { /* ignore */ }
  const deadline = Date.now() + 3000;
  while (child.exitCode === null && Date.now() < deadline) {
    await sleep(100);
  }
  if (child.exitCode === null) {
    try { child.kill('SIGKILL'); } catch { /* ignore */ }
    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    }
  }
}

function parseMoneyToCopper(text) {
  const s = String(text || '');
  const g = Number((s.match(/(\d+)\s*金/) || [])[1] || 0);
  const si = Number((s.match(/(\d+)\s*银/) || [])[1] || 0);
  const c = Number((s.match(/(\d+)\s*铜/) || [])[1] || 0);
  return g * 10000 + si * 100 + c;
}

// ------------------------------------------------------------------ report tracker
const results = [];
function record(id, title, passed, detail = '') {
  results.push({ id, title, passed: !!passed, detail: String(detail || '') });
  const tag = passed ? 'PASS' : 'FAIL';
  console.log(`[${tag}] ${id} ${title}${detail ? ' — ' + detail : ''}`);
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

// ------------------------------------------------------------------ DOM audit helpers
async function auditLayoutAndColors(page, label) {
  return page.evaluate((lbl) => {
    const html = document.documentElement;
    const body = document.body;
    const scrollWidth = html.scrollWidth;
    const innerWidth = window.innerWidth;
    const overflow = scrollWidth > innerWidth + 1;

    const bodyFontSize = parseFloat(getComputedStyle(body).fontSize);
    const logEl = document.querySelector('#log');
    const logFontSize = logEl ? parseFloat(getComputedStyle(logEl).fontSize) : bodyFontSize;

    const quickBtns = [...document.querySelectorAll('#quick button')];
    const quickHeights = quickBtns.map((b) => ({
      text: b.textContent.trim(),
      h: Math.round(b.getBoundingClientRect().height * 10) / 10,
      w: Math.round(b.getBoundingClientRect().width * 10) / 10,
    }));
    const minQuickH = quickHeights.length ? Math.min(...quickHeights.map((x) => x.h)) : null;

    // Parse rgb/rgba -> HSL to detect purple tones (hue 255..320 with saturation > 20% and luminance 12%..85%)
    function rgbToHsl(r, g, b) {
      r /= 255; g /= 255; b /= 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      let h = 0, s = 0;
      const l = (max + min) / 2;
      if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        switch (max) {
          case r: h = ((g - b) / d + (g < b ? 6 : 0)) * 60; break;
          case g: h = ((b - r) / d + 2) * 60; break;
          case b: h = ((r - g) / d + 4) * 60; break;
        }
      }
      return { h, s: s * 100, l: l * 100 };
    }
    function isPurpleColor(str) {
      if (!str) return false;
      const m = str.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/);
      if (!m) return false;
      const a = m[4] !== undefined ? parseFloat(m[4]) : 1;
      if (a < 0.15) return false;
      const { h, s, l } = rgbToHsl(+m[1], +m[2], +m[3]);
      return h >= 255 && h <= 320 && s > 22 && l > 12 && l < 88;
    }

    const purpleHits = [];
    const sampleEls = document.querySelectorAll('body, #top, #scene, #vitals, #journal, #quick button, #tabs button, .btn, .tag, .card-item');
    for (const el of sampleEls) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const cs = getComputedStyle(el);
      for (const prop of ['backgroundColor', 'color', 'borderTopColor']) {
        if (isPurpleColor(cs[prop])) {
          purpleHits.push({ tag: el.tagName, cls: el.className, id: el.id, prop, val: cs[prop] });
        }
      }
    }

    return {
      label: lbl,
      innerWidth,
      scrollWidth,
      overflow,
      bodyFontSize,
      logFontSize,
      quickCount: quickHeights.length,
      minQuickH,
      quickHeights: quickHeights.slice(0, 8),
      purpleHits: purpleHits.slice(0, 10),
    };
  }, label);
}

async function inspectClickableInViewport(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return { exists: false };
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) {
      return { exists: true, visible: false, reason: 'css-hidden' };
    }
    const r = el.getBoundingClientRect();
    const inView = r.width > 0 && r.height > 0 && r.left >= -1 && r.top >= -1 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1;
    const cx = Math.min(window.innerWidth - 1, Math.max(0, r.left + r.width / 2));
    const cy = Math.min(window.innerHeight - 1, Math.max(0, r.top + r.height / 2));
    const hit = document.elementFromPoint(cx, cy);
    const unobstructed = !!(hit && (hit === el || el.contains(hit) || hit.contains(el)));
    return {
      exists: true,
      visible: true,
      inView,
      unobstructed,
      rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
      hitTag: hit ? `${hit.tagName}.${hit.className}` : null,
    };
  }, selector);
}

async function checkFits(page, container) {
  const fits = await page.locator(container).evaluate(el => {
    const r = el.getBoundingClientRect();
    return document.documentElement.scrollWidth <= innerWidth + 1 &&
      el.scrollWidth <= el.clientWidth + 1 && r.left >= -1 && r.right <= innerWidth + 1;
  });
  check(fits, `${container} 在 ${page.viewportSize().width}px 横向溢出`);
}

async function checkOnboarding(page, { skip = false, openApi = false, snap }) {
  const dialog = page.locator('#onboarding[open]');
  await dialog.waitFor({ timeout: 5000 });
  await checkFits(page, '#onboarding');
  if (snap) await snap(page, `01-onboarding-${page.viewportSize().width}.png`);
  const intro = await dialog.innerText();
  await page.click('#onboardingNext');
  check(await dialog.innerText() !== intro, '下一步未切换引导内容');
  await checkFits(page, '#onboarding');
  if (snap) await snap(page, `01-travel-guide-${page.viewportSize().width}.png`);
  if (skip) {
    await page.click('#onboardingBack');
    check(await dialog.innerText() === intro, '上一步未回到初始介绍');
    await page.click('#onboardingSkip');
  } else {
    await page.click('#onboardingNext');
    await checkFits(page, '#onboarding');
    const text = await dialog.innerText();
    check(text.includes('API') && /可选|不填|无需|跳过|不接入|不需要/.test(text), '末步缺少个人 API 可选提示');
    if (snap) await snap(page, `01-api-guide-${page.viewportSize().width}.png`);
    await page.click(openApi ? '#onboardingApi' : '#onboardingFinish');
  }
  await dialog.waitFor({ state: 'hidden', timeout: 3000 });
  if (openApi) {
    await page.waitForSelector('.cmp-byok[open] #cmpApiKey', { timeout: 3000 });
    await checkFits(page, '.cmp-drawer');
    await checkFits(page, '.cmp-byok');
    check(await page.inputValue('#cmpApiKey') === '', '首次进入设置时密钥应为空');
    if (snap) await snap(page, `01-api-settings-${page.viewportSize().width}.png`);
    for (const target of ['#cmpProvider', '#cmpApiKey', '.cmp-byok-actions button.primary']) {
      const rect = await inspectClickableInViewport(page, target);
      check(rect.visible && rect.inView && rect.unobstructed, `打开设置时 ${target} 不可直接操作: ${JSON.stringify(rect)}`);
    }
    check(!await page.locator('.cmp-input').isVisible(), '密钥设置展开时不应显示提问框');
    await page.click('.cmp-byok summary');
    await page.waitForSelector('.cmp-input:visible', { timeout: 3000 });
    if (page.viewportSize().width === 360) {
      await page.fill('.cmp-input', '我该做什么？');
      await page.click('.cmp-send');
      await page.waitForSelector('.cmp-msg.pet', { timeout: 5000 });
      check(await page.locator('.cmp-pill.mode-local').isVisible(), '无密钥关闭设置后未使用本地向导');
    }
    await page.click('.cmp-close');
  } else {
    check(!await page.locator('.cmp-backdrop').isVisible(), '跳过或完成后不应要求设置密钥');
  }
}

async function checkPartnerName(page, id, expected) {
  const names = await Promise.all(['.cmp-name', '.cmp-greeting-label', `.cmp-pet-btn[data-pet="${id}"] .cmp-pet-label`]
    .map(selector => page.locator(selector).innerText({ timeout: 3000 })));
  check(names.every(name => name.trim() === expected), `${id} 伙伴名应为 ${expected}，实际为 ${JSON.stringify(names)}`);
}

async function playTeamBattle(pageA, pageB, firstFight, snap) {
  const pages = [pageA, pageB];
  const stage = '#battleRoot .bt-overlay:not(.bt-hidden) .bt-stage';
  const active = '.bt-roll-cta:enabled';
  const waitBoth = (selector) => Promise.all(pages.map(page =>
    page.waitForSelector(`${stage} ${selector}`, { timeout: 9000 })));
  await waitBoth('.bt-roll-cta');
  for (const page of pages) {
    await checkFits(page, '.bt-duel-stage');
    for (const side of ['is-hero', 'is-foe']) {
      check(await page.locator(`.bt-fighter.${side} .bt-portrait svg`).isVisible(), `缺少 ${side} 立绘`);
    }
  }

  for (let i = 0; i < 3; i++) {
    const player = pages[i % 2], spectator = pages[(i + 1) % 2];
    check(await player.locator(active).isVisible(), `第 ${i + 1} 轮未轮到预期主攻手`);
    check(await spectator.locator('.bt-roll-cta').isDisabled(), '队友越权掷骰');
    check(!await spectator.locator('.bt-item-chip:enabled').count(), '队友越权使用道具');
    if (firstFight && i < 2) {
      await snap(player, i === 0 ? '03-desktop-turn.png' : '03-mobile-turn.png');
      const flask = player.locator('.bt-item-chip[data-item="fire_flask"]:enabled');
      await flask.click({ timeout: 4000 });
      await waitBoth('.bt-duel-stage.fx-fire');
      check(!await player.locator('.bt-item-chip:enabled').count(), '同一轮仍可重复使用道具');
      check(await player.locator('.bt-action-note').textContent() === await spectator.locator('.bt-action-note').textContent(), '道具效果未同步');
    }
    if (firstFight && i === 0) {
      const button = player.locator(active);
      await button.focus();
      await player.keyboard.down('Space');
      await player.waitForSelector('.bt-roll-cta.is-charging', { timeout: 2000 });
      await player.keyboard.up('Space');
    } else if (player === pageB) await player.locator(active).tap();
    else await player.locator(active).click();
    await waitBoth('[data-action="skip"]:has-text("跳过动画")');
    if (firstFight && i === 0) {
      await sleep(350);
      await snap(pageA, '03-desktop-battle-d20.png');
      await pageA.click('#battleRoot button[data-action="skip"]');
      await pageB.waitForSelector('.bt-duel-stage:is(.fx-slash,.fx-claw,.fx-arrow)', { timeout: 6500 });
    }
    await waitBoth(':is(.bt-roll-cta,.bt-outcome)');
    if (await pageA.locator('.bt-outcome').isVisible()) {
      check(await pageB.locator('.bt-outcome').isVisible(), '甲乙战斗结算状态不同');
      return i + 1;
    }
  }
  throw new Error('双人战斗三轮后仍未结算');
}

async function readBattleSnapshot(page) {
  // Click skip if currently playing
  const skipBtn = page.locator('#battleRoot button[data-action="skip"]');
  if (await skipBtn.isVisible().catch(() => false)) {
    const txt = (await skipBtn.textContent())?.trim();
    if (txt === '跳过动画') {
      await skipBtn.click();
      await page.waitForSelector('#battleRoot .bt-outcome', { timeout: 5000 });
    }
  } else {
    await page.waitForSelector('#battleRoot .bt-outcome', { timeout: 10000 });
  }

  const summary = await page.evaluate(() => {
    const title = document.querySelector('#battleRoot .bt-outcome-title')?.textContent?.trim() || '';
    const scoreBadge = document.querySelector('#battleRoot .bt-outcome .bt-badge')?.textContent?.trim() || '';
    const tabCount = document.querySelectorAll('#battleRoot .bt-round-tab').length;
    return { title, scoreBadge, tabCount };
  });

  const rounds = [];
  for (let i = 0; i < summary.tabCount; i++) {
    await page.locator(`#battleRoot .bt-round-tab[data-round-index="${i}"]`).click();
    await sleep(60);
    const r = await page.evaluate(() => {
      const actor = document.querySelector('#battleRoot .bt-actor-pill')?.textContent?.trim() || '';
      const inspectPill = document.querySelector('#battleRoot .bt-inspect-pill')?.textContent?.trim() || '';
      const nats = [...document.querySelectorAll('#battleRoot .bt-nat-big')].map((el) => el.textContent.trim());
      const formulas = [...document.querySelectorAll('#battleRoot .bt-formula')].map((el) => el.textContent.trim());
      const adv = document.querySelector('#battleRoot .bt-adv-num')?.textContent?.trim() || '';
      const margin = document.querySelector('#battleRoot .bt-margin-badge')?.textContent?.trim() || '';
      return { actor, inspectPill, nats, formulas, adv, margin };
    });
    rounds.push(r);
  }
  return { ...summary, rounds };
}

async function checkBattleCanvasNonEmpty(page) {
  return page.evaluate(() => {
    const canvases = [...document.querySelectorAll('#battleRoot canvas.bt-die-canvas')];
    return canvases.map((c) => {
      const r = c.getBoundingClientRect();
      const ctx = c.getContext('2d');
      let nonEmpty = 0;
      if (ctx && c.width > 0 && c.height > 0) {
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        for (let i = 3; i < data.length; i += 16) {
          if (data[i] > 10) nonEmpty++;
        }
      }
      return { width: c.width, height: c.height, cssW: Math.round(r.width), cssH: Math.round(r.height), nonEmptySamples: nonEmpty };
    });
  });
}

async function waitForPet(page, id, action = '', parent = '.cmp-avatar') {
  const pose = action ? `[data-action="${action}"]` : '';
  const selector = `${parent} canvas[data-pet-id="${id}"][data-ready="true"]${pose}`;
  return page.waitForSelector(selector, { state: 'visible', timeout: 6000 });
}

// Read pixels, not just frame counters. Repainting a blank canvas must not pass.
async function checkPetMotion(page, id) {
  const canvas = await waitForPet(page, id);
  const moving = await canvas.evaluate(async (el) => {
    const sample = document.createElement('canvas');
    sample.width = sample.height = 48;
    const ctx = sample.getContext('2d', { willReadFrequently: true });
    const read = () => {
      ctx.clearRect(0, 0, 48, 48);
      ctx.drawImage(el, 0, 0, 48, 48);
      return ctx.getImageData(0, 0, 48, 48).data;
    };
    const first = read();
    const visible = data => data.some((v, i) => i % 4 === 3 && v > 128);
    if (!visible(first)) return false;
    for (let attempt = 0; attempt < 24; attempt++) {
      await new Promise(r => setTimeout(r, 125));
      const frame = read();
      if (visible(frame) && frame.some((v, i) => Math.abs(v - first[i]) > 8)) return true;
    }
    return false;
  });
  check(moving, `${id} 伙伴画布空白或无动画`);
}

// Exercise the actual component with a controlled, delayed reply. Never send test keys upstream.
async function checkPetActions(browser, baseUrl, telemetry, port, attachGuards) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    attachGuards(context, page, telemetry, port);
    await page.route('**/pet-actions.html', route => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/companion.css"><div id="companionRoot"></div>',
    }));
    await page.goto(`${baseUrl}/pet-actions.html`);
    await page.evaluate(async () => {
      // Decode all 16 assets serially to bound peak memory for the large sheets.
      const manifest = await (await fetch('/art/companions/manifest.json')).json();
      for (const id of ['gemini', 'openai', 'deepseek', 'claude']) {
        for (const action of ['idle', 'think', 'happy', 'danger']) {
          const { src, width, height, columns, frames } = manifest[id][action];
          const image = await createImageBitmap(await (await fetch(src)).blob());
          const valid = image.width === columns * width && image.height === Math.ceil(frames / columns) * height;
          image.close();
          if (!valid) throw new Error(`${src} 尺寸与清单不符`);
        }
      }
      const { createCompanion } = await import('/companion.js');
      const state = { sid: 0 };
      const ui = createCompanion({
        root: document.getElementById('companionRoot'),
        getState: () => state,
        send: m => { if (m.action === 'ask') window.pending = m.reqId; },
      });
      window.answer = () => ui.handle({ t: 'companion', kind: 'reply', reqId: window.pending, mode: 'local', text: '先备粮。' });
      window.enterDanger = () => {
        ui.close();
        state.enc = { enemy: '野狼' };
        ui.open();
      };
      ui.open();
    });
    const expression = async name => {
      const img = await page.waitForSelector(`.cmp-expression img[src$="/${name}.jpg"]`, { timeout: 5000 });
      await img.evaluate(el => el.decode());
    };
    await page.click('.cmp-pet-btn[data-pet="openai"]');
    await waitForPet(page, 'openai', 'idle');
    await page.click('.cmp-avatar');
    await expression('heart');
    await waitForPet(page, 'openai', 'happy');
    await waitForPet(page, 'openai', 'idle');
    await page.fill('.cmp-input', '我要准备什么？');
    await page.click('.cmp-send');
    await waitForPet(page, 'openai', 'think');
    await page.evaluate(() => window.answer());
    await expression('happy');
    await waitForPet(page, 'openai', 'happy');
    await page.evaluate(() => window.enterDanger());
    await expression('angry');
    await waitForPet(page, 'openai', 'danger');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.click('.cmp-pet-btn[data-pet="claude"]');
    const still = await waitForPet(page, 'claude', 'danger');
    check(await still.evaluate(async el => {
      const before = el.toDataURL();
      await new Promise(r => setTimeout(r, 500));
      return el.toDataURL() === before;
    }), '系统开启减少动态效果后，动画仍在播放');

    // A decode error should restore the correct fallback SVG rather than a stale portrait.
    await page.route('**/deepseek/danger.webp', route => route.fulfill({ contentType: 'image/webp', body: 'not an image' }));
    await page.click('.cmp-pet-btn[data-pet="deepseek"]');
    await page.waitForSelector('.cmp-avatar canvas[data-ready="false"]', { state: 'attached', timeout: 5000 });
    const fallback = await page.waitForSelector('.cmp-avatar > img[src$="pet-deepseek-fish.svg"]', { timeout: 5000 });
    await fallback.evaluate(el => el.decode());
  } finally {
    await context.close();
  }
}

// ------------------------------------------------------------------ main flow
async function main() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const shotsDir = path.join(os.tmpdir(), `realm-e2e-shots-${stamp}`);
  fs.mkdirSync(shotsDir, { recursive: true });
  const shotPaths = {};
  async function snap(page, filename) {
    const full = path.join(shotsDir, filename);
    await page.screenshot({ path: full, fullPage: false });
    shotPaths[filename] = full;
    console.log(`[SHOT] ${full}`);
    return full;
  }

  let runDir = null;
  let serverProc = null;
  let serverLogsFn = () => ({ stdout: '', stderr: '' });
  let browser = null;

  const telemetry = {
    desktop: { consoleErrors: [], pageErrors: [], failedHttp: [], requestFailed: [], externalBlocked: [] },
    mobile: { consoleErrors: [], pageErrors: [], failedHttp: [], requestFailed: [], externalBlocked: [] },
  };

  function attachGuards(context, page, bucket, allowedPort) {
    context.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) {
        return route.continue();
      }
      try {
        const u = new URL(url);
        const isLocal = (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && Number(u.port) === allowedPort;
        if (!isLocal) {
          bucket.externalBlocked.push(url);
          return route.abort('blockedbyclient');
        }
      } catch {
        bucket.externalBlocked.push(url);
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') bucket.consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      bucket.pageErrors.push(String(err?.stack || err));
    });
    page.on('response', (res) => {
      if (res.status() >= 400) bucket.failedHttp.push(`${res.status()} ${res.url()}`);
    });
    page.on('requestfailed', (req) => {
      // Ignore intentionally aborted WS reconnects during identity switch
      const errText = req.failure()?.errorText || '';
      if (errText === 'net::ERR_ABORTED') return;
      bucket.requestFailed.push(`${req.url()} (${errText})`);
    });
  }

  try {
    const pw = loadPlaywrightCore();
    const exePath = findBrowserExecutable();
    if (!exePath) throw new Error('No local Chrome/Edge executable found');

    const port = await findFreePort();
    runDir = prepareIsolatedWorkspace();
    const started = await startIsolatedServer(runDir, port);
    serverProc = started.child;
    serverLogsFn = started.getLogs;

    const bootLog = serverLogsFn().stdout;
    record(
      '0.server',
      '隔离本地服务器启动（store=local, ai=off）',
      bootLog.includes('store=local') && bootLog.includes('ai=off'),
      `port=${port}, log=${bootLog.trim().split('\n').pop()}`
    );

    browser = await pw.chromium.launch({
      executablePath: exePath,
      headless: true,
      args: ['--no-sandbox', '--disable-gpu-sandbox', '--disable-dev-shm-usage'],
    });

    const baseUrl = `http://127.0.0.1:${port}`;

    // Context A: Desktop 1440x900
    const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pageA = await ctxA.newPage();
    attachGuards(ctxA, pageA, telemetry.desktop, port);

    // Context B: Mobile 390x844
    const ctxB = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const pageB = await ctxB.newPage();
    attachGuards(ctxB, pageB, telemetry.mobile, port);

    // ======================================================================
    // 1. 入口与创角
    // ======================================================================
    const nameA = '艾尔文';
    const nameB = '格蕾丝';

    try {
      await pageA.goto(baseUrl, { waitUntil: 'networkidle' });
      await pageA.waitForSelector('#localSlot:not([hidden])', { timeout: 10000 });
      await pageA.waitForFunction(() => !document.querySelector('#btnEnter')?.disabled, { timeout: 10000 });

      const slotInfo = await pageA.evaluate(() => {
        const sel = document.querySelector('#localSlot');
        return {
          visible: !sel.hidden && getComputedStyle(sel).display !== 'none',
          options: [...sel.options].map((o) => ({ value: o.value, text: o.textContent })),
          enterText: document.querySelector('#btnEnter')?.textContent?.trim(),
        };
      });
      check(slotInfo.visible && slotInfo.options.length >= 4, `localSlot 未显示或选项不足: ${JSON.stringify(slotInfo)}`);
      await snap(pageA, '01-landing-desktop.png');

      // Select p1 and enter
      await pageA.selectOption('#localSlot', 'p1');
      await pageA.click('#btnEnter');
      await pageA.waitForSelector('#create:not(.hidden)', { timeout: 10000 });
      await pageA.fill('#cName', nameA);
      await pageA.click('#cRaces button[data-race="human"]');
      await pageA.click('#cBgs button[data-bg="squire"]');
      await snap(pageA, '01-create-desktop.png');
      await pageA.click('#cGo');
      await pageA.waitForFunction(
        (expected) => document.querySelector('#userName')?.textContent?.trim() === expected &&
          document.querySelector('#create')?.classList.contains('hidden') &&
          !document.querySelector('#vitals')?.hidden,
        nameA,
        { timeout: 10000 }
      );

      // Mobile player B via ?dev=mobile_p2
      await pageB.goto(baseUrl, { waitUntil: 'networkidle' });
      await checkFits(pageB, '.welcome');
      await snap(pageB, '01-landing-mobile.png');
      await pageB.goto(`${baseUrl}/?dev=mobile_p2`, { waitUntil: 'networkidle' });
      await pageB.waitForSelector('#create:not(.hidden)', { timeout: 10000 });
      await pageB.fill('#cName', nameB);
      await pageB.click('#cRaces button[data-race="elf"]');
      await pageB.click('#cBgs button[data-bg="hunter"]');
      await pageB.click('#cGo');
      await pageB.waitForFunction(
        (expected) => document.querySelector('#userName')?.textContent?.trim() === expected &&
          document.querySelector('#create')?.classList.contains('hidden') &&
          !document.querySelector('#vitals')?.hidden,
        nameB,
        { timeout: 10000 }
      );

      // Verify static assets (CSS, art/*.webp, art/*.svg, battle-valley.svg) via HEAD/GET on local server
      const assetUrls = [
        '/style.css', '/battle.css', '/companion.css', '/ornaments.css',
        '/art/binding.svg', '/art/brocade.svg', '/art/quill.svg', '/art/wind-rose.svg',
        '/art/crest.svg', '/art/journey.webp', '/art/places.webp', '/art/keep.svg',
        '/battle-valley.svg',
        '/art/pet-gemini-catgirl.svg', '/art/pet-gpt-dragon.svg', '/art/pet-deepseek-fish.svg', '/art/pet-claude-buddy.svg',
      ];
      const badAssets = [];
      for (const u of assetUrls) {
        const res = await pageA.request.get(`${baseUrl}${u}`);
        if (res.status() !== 200) badAssets.push(`${u}:${res.status()}`);
      }
      check(badAssets.length === 0, `静态资源异常: ${badAssets.join(', ')}`);

      record('1.entry', '入口与双端创角 + 静态资源零 404', true, `甲=${nameA}(落魄扈从, p1) 乙=${nameB}(林地猎人, mobile_p2), localSlot 选项=${slotInfo.options.length}`);
    } catch (e) {
      record('1.entry', '入口与双端创角 + 静态资源零 404', false, e.message);
      throw e;
    }

    // ======================================================================
    // New players can skip, finish, or revisit the guide without providing any key.
    try {
      await checkOnboarding(pageA, { skip: true, snap });
      await pageA.click('#tabBtnGuide');
      await pageA.click('#replayOnboarding');
      await pageA.keyboard.press('Escape');
      await pageA.locator('#onboarding[open]').waitFor({ state: 'hidden', timeout: 3000 });
      await pageA.click('#tabBtnMe');
      await checkOnboarding(pageB, { snap });
      await snap(pageB, '01-mobile-journey.png');
      await snap(pageA, '01-desktop-journey.png');
      record('1.onboarding', '新手引导与无密钥开局', true, '桌面翻页、返回、跳过、重开与 Esc 关闭，手机无密钥完成');
    } catch (e) {
      record('1.onboarding', '新手引导与无密钥开局', false, e.message);
      throw e;
    }

    // 2. 主界面大字排版、配色、无溢出与情境选项按钮
    // ======================================================================
    try {
      const auditA = await auditLayoutAndColors(pageA, 'desktop-1440');
      const auditB = await auditLayoutAndColors(pageB, 'mobile-390');

      const issues = [];
      for (const page of [pageA, pageB]) {
        const [top, sheet] = await page.evaluate(() =>
          ['#vitals', '#tab-me'].map(root => [...document.querySelectorAll(root + ' .bar i')]
            .slice(0, 3).map(i => parseFloat(i.style.width))));
        // New characters start with low hunger and fatigue, so both reserves should be high.
        if (!(top[1] > 75 && top[2] > 85 && top[1] === sheet[1] && top[2] === sheet[2])) {
          issues.push(`${page.viewportSize().width}px 饱食、精力条方向或同步异常：顶部 ${top}，角色 ${sheet}`);
        }
      }
      if (auditA.bodyFontSize < 16) issues.push(`桌面正文字号过小: ${auditA.bodyFontSize}px`);
      if (auditB.bodyFontSize < 16) issues.push(`手机正文字号过小: ${auditB.bodyFontSize}px`);
      if (auditA.minQuickH !== null && auditA.minQuickH < 40) issues.push(`桌面快捷按钮高度不足: ${auditA.minQuickH}px`);
      if (auditB.minQuickH !== null && auditB.minQuickH < 40) issues.push(`手机快捷按钮高度不足: ${auditB.minQuickH}px`);
      if (auditA.overflow) issues.push(`桌面横向溢出: scrollWidth=${auditA.scrollWidth} > ${auditA.innerWidth}`);
      if (auditB.overflow) issues.push(`手机 390px 横向溢出: scrollWidth=${auditB.scrollWidth} > ${auditB.innerWidth}`);
      if (auditA.purpleHits.length) issues.push(`桌面检测到紫色元素: ${JSON.stringify(auditA.purpleHits)}`);
      if (auditB.purpleHits.length) issues.push(`手机检测到紫色元素: ${JSON.stringify(auditB.purpleHits)}`);

      // Click town contextual buttons: 环顾, 市场 (buy 1 粮食 & close), 店铺 (open & close)
      const logCountBefore = await pageA.locator('#log .m').count();
      await pageA.locator('#quick button[data-cmd="看"]').click();
      await pageA.waitForFunction((prev) => document.querySelectorAll('#log .m').length > prev, logCountBefore, { timeout: 5000 });

      await pageA.locator('#quick button[data-cmd="市场"]').click();
      await pageA.waitForSelector('#sheet[open]', { timeout: 5000 });
      const marketTitle = (await pageA.locator('#sheetTitle').textContent())?.trim() || '';
      check(marketTitle.includes('市场'), `市场弹窗标题异常: ${marketTitle}`);

      // Buy 1 grain (粮食) if present and in stock, otherwise first enabled 买1
      let buyGrainBtn = pageA.locator('#sheetBody button[data-cmd="买 粮食 1"]:not([disabled])');
      if ((await buyGrainBtn.count()) === 0) {
        buyGrainBtn = pageA.locator('#sheetBody button[data-cmd^="买 "][data-cmd$=" 1"]:not([disabled])').first();
      }
      check((await buyGrainBtn.count()) > 0, '市场中没有可点击的买1按钮');
      const buyCmdText = await buyGrainBtn.getAttribute('data-cmd');
      await buyGrainBtn.click();
      await sleep(300);
      await pageA.click('#closeSheet');
      await pageA.waitForFunction(() => !document.querySelector('#sheet')?.open, { timeout: 5000 });

      await pageA.locator('#quick button[data-cmd="商店"]').click();
      await pageA.waitForSelector('#sheet[open]', { timeout: 5000 });
      const shopTitle = (await pageA.locator('#sheetTitle').textContent())?.trim() || '';
      check(shopTitle.includes('店铺') || shopTitle.includes('铁匠'), `店铺弹窗标题异常: ${shopTitle}`);
      await pageA.click('#closeSheet');
      await pageA.waitForFunction(() => !document.querySelector('#sheet')?.open, { timeout: 5000 });

      record(
        '2.typography-quick',
        '大字排版、零紫色、无横向溢出与城镇情境按钮（环顾/市场买1/店铺）',
        issues.length === 0,
        issues.length === 0
          ? `desktop font=${auditA.bodyFontSize}px minBtn=${auditA.minQuickH}px; mobile390 font=${auditB.bodyFontSize}px minBtn=${auditB.minQuickH}px; market(${buyCmdText}) & shop OK`
          : issues.join(' | ')
      );
    } catch (e) {
      record('2.typography-quick', '大字排版、零紫色、无横向溢出与城镇情境按钮', false, e.message);
    }

    // ======================================================================
    // 3. 地图/附近地点即时赶路与估程预览
    // ======================================================================
    let placeA = '';
    let placeB = '';
    const originA = (await pageA.locator('#place').textContent())?.trim() || '';
    try {
      placeB = (await pageB.locator('#place').textContent())?.trim() || '';

      await pageA.click('#mNear');
      await pageA.waitForSelector('#tab-routes.on #routeListBox .route-row', { timeout: 6000 });

      // Pick a nearby settlement different from originA AND different from placeB (so Step 4 is guaranteed remote!)
      const targetDest = await pageA.evaluate(({ orig, other }) => {
        const rows = [...document.querySelectorAll('#routeListBox .route-row')];
        for (const r of rows) {
          const btn = r.querySelector('button[data-route]');
          if (!btn) continue;
          const dest = btn.dataset.route;
          if (dest && dest !== orig && dest !== other) return dest;
        }
        const fallback = document.querySelector('#routeListBox button[data-route]');
        return fallback ? fallback.dataset.route : null;
      }, { orig: originA, other: placeB });

      check(!!targetDest, '附近地点列表中未找到可估程的目标城镇');

      await pageA.locator(`#routeListBox button[data-route="${targetDest}"]`).first().click();
      await pageA.waitForSelector('#routeCard:not(.hidden) button[data-go-route]', { timeout: 6000 });

      const previewText = (await pageA.locator('#routeCard').textContent()) || '';
      check(
        previewText.includes(targetDest) &&
        previewText.includes('距离') &&
        previewText.includes('饥饿') &&
        previewText.includes('疲劳') &&
        previewText.includes('口粮') &&
        previewText.includes('立即出发'),
        `估程预览卡内容不完整: ${previewText}`
      );
      check(!await pageA.locator('#routeCard [data-cmd^="传送 "]:enabled').count(), '首次前往的地点不应允许法阵传送');

      const t0 = Date.now();
      await pageA.locator('#routeCard button[data-go-route]').click();
      await pageA.waitForFunction(
        (dest) => document.querySelector('#place')?.textContent?.trim() === dest,
        targetDest,
        { timeout: 6000 }
      );
      const elapsedMs = Date.now() - t0;
      placeA = (await pageA.locator('#place').textContent())?.trim() || '';

      record(
        '3.travel-preview',
        '附近地点估程预览与即时赶路抵达',
        true,
        `${originA} -> ${placeA}（${elapsedMs}ms 即时抵达，无现实等待）`
      );
    } catch (e) {
      record('3.travel-preview', '附近地点估程预览与即时赶路抵达', false, e.message);
    }

    // Both characters start with 20 silver. Have A pay for the short trip back
    // to A's origin, since B's random starting town may be very far away.
    try {
      const wallet = async page => parseMoneyToCopper(await page.locator('#vitals').textContent());
      const waitAt = (page, dest) => page.waitForFunction(
        name => document.querySelector('#place')?.textContent?.trim() === name, dest, { timeout: 6000 }
      );
      check(placeA && placeA !== placeB && placeA !== originA, '需要两名异地玩家，且甲刚离开出生地');
      for (const page of [pageA, pageB]) {
        await page.click('#tabBtnParty');
        await page.click('#showFriends', { timeout: 5000 });
      }
      await pageA.click(`#friendBox [data-cmd="加好友 ${nameB}"]`, { timeout: 6000 });
      const accept = pageB.locator(`#friendBox [data-cmd="接受好友 ${nameA}"]`);
      await accept.waitFor({ timeout: 5000 });
      await checkFits(pageB, '#friendBox');
      await snap(pageB, '02-mobile-friend-request.png');
      await accept.click();
      await pageA.waitForSelector(`#friendBox [data-cmd="传送好友 ${nameB}"]:enabled`, { timeout: 5000 });
      await snap(pageA, '02-desktop-friends.png');
      await pageA.click('#showParty');
      const beforeA = await wallet(pageA);
      const beforeB = await wallet(pageB);
      await pageB.click(`#friendBox [data-cmd="传送好友 ${nameA}"]`, { timeout: 5000 });
      await waitAt(pageB, placeA);
      await pageB.waitForSelector('body[data-screen="journey"] #vitals', { timeout: 5000 });
      await pageA.locator(`#quick [data-cmd="传送好友 ${nameB}"]`).waitFor({ state: 'detached', timeout: 5000 });
      check(await wallet(pageB) === beforeB && await wallet(pageA) === beforeA, '好友传送改变了玩家余额');

      await pageB.click('#tabs button[data-tab="routes"]');
      await pageB.click('#showPortals', { timeout: 5000 });
      await pageB.waitForSelector(`#routeListBox [data-cmd="传送 ${placeB}"]`, { timeout: 5000 });
      await checkFits(pageB, '#routeListBox');
      await snap(pageB, '02-mobile-portals.png');
      await pageA.click('#mNear');
      await pageA.click('#showPortals', { timeout: 5000 });
      const portal = pageA.locator(`#routeListBox [data-cmd="传送 ${originA}"]`);
      await portal.waitFor({ timeout: 5000 });
      const fee = parseMoneyToCopper(await portal.innerText());
      check(fee > 0 && fee <= beforeA, `法阵标价无效或超出预算：${fee} 铜，余额 ${beforeA} 铜`);
      await checkFits(pageA, '#routeListBox');
      await snap(pageA, '02-desktop-portals.png');
      await pageA.locator(`#routeListBox [data-route="${originA}"]`).click();
      const quoted = pageA.locator(`#routeCard [data-cmd="传送 ${originA}"]`);
      await quoted.waitFor({ timeout: 5000 });
      check(parseMoneyToCopper(await quoted.innerText()) === fee, '估程与法阵列表的价格不同');
      await pageA.click('#routeCard [data-cancel-route]');
      await portal.click({ timeout: 5000 });
      await waitAt(pageA, originA);
      check(beforeA - await wallet(pageA) === fee, '法阵实际扣款与按钮标价不符');
      check(await wallet(pageB) === beforeB && (await pageB.locator('#place').textContent()).trim() === placeA, '法阵传送影响了好友');
      await pageA.waitForSelector(`#routeListBox [data-cmd="传送 ${placeA}"]`, { timeout: 5000 });
      record('3.friends-portals', '双端好友申请、免费传送与按标价付费返回', true,
        `乙免费抵达${placeA}，甲支付 ${fee / 100} 银返回${originA}`);
    } catch (e) {
      record('3.friends-portals', '双端好友申请、免费传送与按标价付费返回', false, e.message);
    } finally {
      for (const page of [pageA, pageB]) {
        await page.click('#tabBtnParty');
        if (await page.locator('#friendBox').isVisible()) await page.click('#showParty');
      }
      await pageB.click('#tabs button[data-tab="journey"]');
    }

    // ======================================================================
    // 4. 双端联机异地组队、接受、会合、队聊与 2 秒刷新不打断输入
    // ======================================================================
    try {
      placeA = (await pageA.locator('#place').textContent())?.trim() || '';
      placeB = (await pageB.locator('#place').textContent())?.trim() || '';
      check(placeA !== placeB, `甲乙意外位于同一城镇(${placeA})，无法验证异地组队`);

      // Player A opens Party tab and invites remote Player B
      await pageA.click('#tabBtnParty');
      await pageA.waitForSelector('#tab-party.on #partyCandidatesBox', { timeout: 5000 });
      const inviteBtnA = pageA.locator(`#partyCandidatesBox button[data-cmd="邀请组队 ${nameB}"]`);
      await inviteBtnA.waitFor({ state: 'visible', timeout: 8000 });

      const candCardText = await pageA.locator('#partyCandidatesBox').textContent();
      check(candCardText.includes('异地') && candCardText.includes(nameB), `候选列表未显示异地玩家乙: ${candCardText}`);
      await inviteBtnA.click();

      // Player B on mobile sees invite in #promptBar and clicks 接受组队
      const acceptBtnB = pageB.locator('#promptBar button[data-cmd="接受组队"]');
      await acceptBtnB.waitFor({ state: 'visible', timeout: 8000 });
      await acceptBtnB.click();

      // Verify both see roster with roles, locations, leader badge
      await pageA.waitForFunction(
        (other) => {
          const t = document.querySelector('#partyRosterBox')?.textContent || '';
          return t.includes('你是队长') && t.includes(other) && t.includes('林地猎人');
        },
        nameB,
        { timeout: 8000 }
      );

      await pageB.locator('#tabs button[data-tab="party"]').click();
      await pageB.waitForFunction(
        (cap) => {
          const t = document.querySelector('#partyRosterBox')?.textContent || '';
          return t.includes(`队长：${cap}`) && t.includes('落魄扈从');
        },
        nameA,
        { timeout: 8000 }
      );

      // Screenshot 02: desktop main + party panel
      await snap(pageA, '02-desktop-main-party.png');

      // Verify 2s state push NEVER wipes or blurs #partyChatInput
      const chatInputA = pageA.locator('#partyChatInput');
      await chatInputA.waitFor({ state: 'visible', timeout: 5000 });
      await chatInputA.click();
      const partialMsg = '半截队聊测试_保持焦点';
      await chatInputA.fill(partialMsg);
      await sleep(2600); // cross >= 1 server 2-second state push

      const afterPush = await pageA.evaluate(() => ({
        activeId: document.activeElement?.id || null,
        val: document.querySelector('#partyChatInput')?.value || '',
      }));
      check(
        afterPush.activeId === 'partyChatInput' && afterPush.val === partialMsg,
        `2秒刷新打断了队聊输入: activeId=${afterPush.activeId}, val=${afterPush.val}`
      );

      // Complete and send party chat
      const fullChatMsg = `${partialMsg}_发送成功`;
      await chatInputA.fill(fullChatMsg);
      await pageA.click('#partyChatForm button[type="submit"]');

      // Switch Player B to journey to verify chat received in #log
      await pageB.locator('#tabs button[data-tab="journey"]').click();
      await pageB.waitForFunction(
        (msg) => (document.querySelector('#log')?.textContent || '').includes(msg),
        fullChatMsg,
        { timeout: 8000 }
      );

      // Player B clicks 前往会合 to arrive at Player A's town immediately
      const rallyBtnB = pageB.locator('#promptBar button[data-cmd="会合"]');
      await rallyBtnB.waitFor({ state: 'visible', timeout: 6000 });
      await rallyBtnB.click();

      await pageB.waitForFunction(
        (dest) => document.querySelector('#place')?.textContent?.trim() === dest,
        placeA,
        { timeout: 8000 }
      );

      // Confirm both see "同地" in Party tab
      await pageB.locator('#tabs button[data-tab="party"]').click();
      await pageA.waitForFunction(
        () => {
          const t = document.querySelector('#partyRosterBox')?.textContent || '';
          return !t.includes('异地') && t.includes('同地');
        },
        { timeout: 8000 }
      );
      await pageB.waitForFunction(
        () => {
          const t = document.querySelector('#partyRosterBox')?.textContent || '';
          return !t.includes('异地') && t.includes('同地');
        },
        { timeout: 8000 }
      );

      // Screenshot 05: mobile 390x844 party/main view
      await snap(pageB, '05-mobile-390-main.png');

      record(
        '4.party-sync-chat-rally',
        '异地组队、接受、2秒刷新不打断队聊、队聊互通与即时会合',
        true,
        `甲(${placeA})邀乙(${placeB})成队 -> 2.6s后焦点/草稿完好 -> 队聊送达 -> 乙会合至${placeA}同地就绪`
      );
    } catch (e) {
      record('4.party-sync-chat-rally', '异地组队、接受、2秒刷新不打断队聊、队聊互通与即时会合', false, e.message);
    }

    // ======================================================================
    // 5. 限定人数/职业委托校验 + 双人『暮色巡防』共同开战 + 真实 3D D20 与跳过/回看
    // ======================================================================
    try {
      await pageA.click('#tabBtnJobs');
      await pageA.waitForSelector('#tab-jobs.on .card-item', { timeout: 6000 });

      const jobsAudit = await pageA.evaluate(() => {
        const cards = [...document.querySelectorAll('#tab-jobs .card-item')];
        return cards
          .filter((c) => c.querySelector('.card-title'))
          .map((c) => ({
            title: c.querySelector('.card-title')?.textContent?.trim() || '',
            req: c.querySelector('.tag.title')?.textContent?.trim() || '',
            reason: c.querySelector('.card-reason')?.textContent?.trim() || '',
            btnText: c.querySelector('.card-acts button')?.textContent?.trim() || '',
            btnDisabled: !!c.querySelector('.card-acts button')?.disabled,
            cmd: c.querySelector('.card-acts button')?.dataset?.cmd || '',
          }));
      });

      const titles = jobsAudit.map((j) => j.title);
      for (const reqTitle of ['暮色巡防', '林地伏击', '救济车队', '勘查麦田']) {
        check(titles.includes(reqTitle), `委托板缺少团队委托: ${reqTitle} (现有: ${titles.join(',')})`);
      }
      const caravanJob = jobsAudit.find((j) => j.title === '救济车队');
      check(
        caravanJob.btnDisabled && caravanJob.reason.includes('人数不符') && caravanJob.req.includes('3–5 人'),
        `救济车队校验异常: ${JSON.stringify(caravanJob)}`
      );
      const wheatJob = jobsAudit.find((j) => j.title === '勘查麦田');
      check(
        wheatJob.btnDisabled && wheatJob.reason.includes('农夫之子') && wheatJob.req.includes('农夫之子'),
        `勘查麦田职业校验异常: ${JSON.stringify(wheatJob)}`
      );
      const duskJob = jobsAudit.find((j) => j.title === '暮色巡防');
      check(!duskJob.btnDisabled && duskJob.cmd === '接受团队委托 1', `暮色巡防未能接取: ${JSON.stringify(duskJob)}`);

      // Record gold before commission
      const goldBeforeA = parseMoneyToCopper(await pageA.locator('#vitals').textContent());
      const goldBeforeB = parseMoneyToCopper(await pageB.locator('#vitals').textContent());

      // Accept #1 暮色巡防
      await pageA.locator('#tab-jobs button[data-cmd="接受团队委托 1"]').click();
      await pageA.waitForSelector('button[data-cmd="迎战委托"]', { timeout: 6000 });

      let wonBattle = false;
      let battleSyncDetail = '';

      for (let attempt = 1; attempt <= 5; attempt++) {
        // Trigger fight
        await pageA.locator('#tab-jobs button[data-cmd="迎战委托"]').first().click();

        const played = await playTeamBattle(pageA, pageB, attempt === 1, snap);
        const canvasA = await checkBattleCanvasNonEmpty(pageA);
        const canvasB = await checkBattleCanvasNonEmpty(pageB);
        check(
          canvasA.length === 2 && canvasA.every((c) => c.nonEmptySamples > 200),
          `桌面端 3D D20 Canvas 渲染为空: ${JSON.stringify(canvasA)}`
        );
        check(
          canvasB.length === 2 && canvasB.every((c) => c.nonEmptySamples > 200),
          `手机端 3D D20 Canvas 渲染为空: ${JSON.stringify(canvasB)}`
        );

        // Verify Player B does NOT see leader command buttons inside battle modal
        const bLeaderBtns = await pageB.locator('#battleRoot [data-enc-opt], #battleRoot [data-cmd="迎战委托"], #battleRoot [data-cmd="交付团队委托"]').count();
        check(bLeaderBtns === 0, `非队长乙在战斗页中误显示了队长操作按钮 (count=${bLeaderBtns})`);

        // Inspect every round on both A and B.
        const snapA = await readBattleSnapshot(pageA);
        const snapB = await readBattleSnapshot(pageB);

        check(snapA.tabCount === played && played >= 2, '手动掷骰轮次与战报不符');
        check(snapA.title === snapB.title, `甲乙最终胜负不一致: A=${snapA.title} vs B=${snapB.title}`);
        check(snapA.scoreBadge === snapB.scoreBadge, `甲乙最终优势不一致: A=${snapA.scoreBadge} vs B=${snapB.scoreBadge}`);
        check(snapA.rounds.length === snapB.rounds.length, `甲乙回合数不一致: A=${snapA.rounds.length} vs B=${snapB.rounds.length}`);

        for (let r = 0; r < snapA.rounds.length; r++) {
          const ra = snapA.rounds[r];
          const rb = snapB.rounds[r];
          check(
            ra.actor === rb.actor &&
            JSON.stringify(ra.nats) === JSON.stringify(rb.nats) &&
            JSON.stringify(ra.formulas) === JSON.stringify(rb.formulas) &&
            ra.adv === rb.adv,
            `第 ${r + 1} 回合甲乙不一致: A=${JSON.stringify(ra)} vs B=${JSON.stringify(rb)}`
          );
          check(ra.inspectPill === '回看定格', `回看定格标记缺失: ${JSON.stringify(ra)}`);
        }

        // Close battle modal on both and verify re-opening via #btnBattle preserves battle state
        await pageA.click('#battleRoot button[data-action="close"]');
        await pageA.waitForSelector('#battleRoot .bt-overlay', { state: 'hidden', timeout: 5000 });
        await pageA.click('#btnBattle');
        await pageA.waitForSelector('#battleRoot .bt-overlay:not(.bt-hidden) .bt-outcome', { timeout: 5000 });
        await pageA.click('#battleRoot button[data-action="close"]');
        await pageA.waitForSelector('#battleRoot .bt-overlay', { state: 'hidden', timeout: 5000 });

        await pageB.click('#battleRoot button[data-action="close"]');
        await pageB.waitForSelector('#battleRoot .bt-overlay', { state: 'hidden', timeout: 5000 });

        battleSyncDetail = `第${attempt}战 ${snapA.title}(${snapA.scoreBadge}), ${snapA.tabCount}回合逐轮甲乙100%一致, Canvas非空样本=${canvasA[0].nonEmptySamples}/${canvasA[1].nonEmptySamples}`;

        if (snapA.title.includes('胜利')) {
          wonBattle = true;
          break;
        }
        // Losing permits an immediate retry. Rest would mark the leader busy and
        // hide the party action until several in-game hours have elapsed.
        await pageA.waitForSelector('#tab-jobs button[data-cmd="迎战委托"]', { timeout: 6000 });
      }

      check(wonBattle, '连续 5 次迎战暮色巡防均未胜利');

      // Deliver commission & verify gold increases + cannot double-claim
      await pageA.waitForSelector('button[data-cmd="交付团队委托"]', { timeout: 6000 });
      await pageA.locator('button[data-cmd="交付团队委托"]').first().click();

      await pageA.waitForFunction(
        (prev) => {
          const t = document.querySelector('#vitals')?.textContent || '';
          const g = Number((t.match(/(\d+)\s*金/) || [])[1] || 0);
          const si = Number((t.match(/(\d+)\s*银/) || [])[1] || 0);
          const c = Number((t.match(/(\d+)\s*铜/) || [])[1] || 0);
          return g * 10000 + si * 100 + c > prev;
        },
        goldBeforeA,
        { timeout: 6000 }
      );
      await pageB.waitForFunction(
        (prev) => {
          const t = document.querySelector('#vitals')?.textContent || '';
          const g = Number((t.match(/(\d+)\s*金/) || [])[1] || 0);
          const si = Number((t.match(/(\d+)\s*银/) || [])[1] || 0);
          const c = Number((t.match(/(\d+)\s*铜/) || [])[1] || 0);
          return g * 10000 + si * 100 + c > prev;
        },
        goldBeforeB,
        { timeout: 6000 }
      );

      const goldAfterA = parseMoneyToCopper(await pageA.locator('#vitals').textContent());
      const goldAfterB = parseMoneyToCopper(await pageB.locator('#vitals').textContent());
      check(goldAfterA - goldBeforeA === 1200, `玩家甲领赏增额异常: +${goldAfterA - goldBeforeA}铜 (预期 1200铜/12银)`);
      check(goldAfterB - goldBeforeB === 1200, `玩家乙领赏增额异常: +${goldAfterB - goldBeforeB}铜 (预期 1200铜/12银)`);

      // Verify cannot re-deliver or re-accept today
      const visibleDeliverBtns = await pageA.locator('button[data-cmd="交付团队委托"]:visible').count();
      const hiddenDeliverBtns = await pageA.locator('#promptBar.hidden button[data-cmd="交付团队委托"]').count();
      check(visibleDeliverBtns === 0, `交付后仍有可见的交付领奖按钮 (count=${visibleDeliverBtns})`);

      // Attempt duplicate delivery command via input to prove server rejects double-claim
      await pageA.fill('#cmd', '交付团队委托');
      await pageA.click('#sendBtn');
      await pageA.waitForFunction(
        () => (document.querySelector('#log')?.textContent || '').includes('当前没有团队委托'),
        { timeout: 5000 }
      );
      const goldAfterDupA = parseMoneyToCopper(await pageA.locator('#vitals').textContent());
      check(goldAfterDupA === goldAfterA, `重复交付竟然改变了金币: ${goldAfterA} -> ${goldAfterDupA}`);

      const duskAfter = await pageA.evaluate(() => {
        const card = [...document.querySelectorAll('#tab-jobs .card-item')].find((c) => c.querySelector('.card-title')?.textContent?.trim() === '暮色巡防');
        return {
          disabled: !!card?.querySelector('.card-acts button')?.disabled,
          reason: card?.querySelector('.card-reason')?.textContent?.trim() || '',
        };
      });
      check(duskAfter.disabled && duskAfter.reason.includes('今日已完成'), `重复接取校验异常: ${JSON.stringify(duskAfter)}`);

      record(
        '5.jobs-battle-d20',
        '双人暮色巡防、轮流掷骰、战中腰包、跳过与回看、交付领奖',
        true,
        `${battleSyncDetail}; 双方各+12银, 重复交付被拒且不可重复领奖` + (hiddenDeliverBtns > 0 ? ` (注: #promptBar.hidden 隐藏态保留了旧DOM子节点=${hiddenDeliverBtns})` : '')
      );
    } catch (e) {
      record('5.jobs-battle-d20', '双人暮色巡防、轮流掷骰、战中腰包、跳过与回看、交付领奖', false, e.message);
    }

    // ======================================================================
    // 6. 伙伴面板、4 套伙伴形象切换、个人 API 内存设置与清空、隔离验证
    // ======================================================================
    try {
      await waitForPet(pageA, 'gemini', 'happy', '#btnCompanion');
      await pageA.click('#btnCompanion');
      await pageA.waitForSelector('#companionRoot .cmp-backdrop:not(.hidden)', { timeout: 6000 });

      // Default pet: Gemini + local mode notice
      const initCmp = await pageA.evaluate(() => ({
        name: document.querySelector('#companionRoot .cmp-name')?.textContent?.trim() || '',
        greetingLabel: document.querySelector('#companionRoot .cmp-greeting-label')?.textContent?.trim() || '',
        greetingText: document.querySelector('#companionRoot .cmp-greeting')?.textContent?.trim() || '',
        notice: document.querySelector('#companionRoot .cmp-notice')?.textContent?.trim() || '',
        noticeVisible: !document.querySelector('#companionRoot .cmp-notice')?.classList.contains('hidden'),
      }));
      check(
        initCmp.greetingLabel.includes('Gemini') && initCmp.noticeVisible && initCmp.notice.includes('本地随行向导模式'),
        `伙伴默认状态异常: ${JSON.stringify(initCmp)}`
      );

      // Verify the animated character and all four thumbnails independently of the fallback SVGs.
      const expectedPets = [
        { id: 'openai', fullName: 'Gpt', avatar: 'art/pet-gpt-dragon.svg' },
        { id: 'deepseek', fullName: 'Deepseek', avatar: 'art/pet-deepseek-fish.svg' },
        { id: 'claude', fullName: 'Claude', avatar: 'art/pet-claude-buddy.svg' },
        { id: 'gemini', fullName: 'Gemini', avatar: 'art/pet-gemini-catgirl.svg' },
      ];
      const petGreetings = new Set();
      for (const pet of expectedPets) {
        await waitForPet(pageA, pet.id, '', `.cmp-pet-btn[data-pet="${pet.id}"]`);
      }
      for (const pet of expectedPets) {
        await pageA.click(`#companionRoot .cmp-pet-btn[data-pet="${pet.id}"]`);
        await checkPetMotion(pageA, pet.id);
        await snap(pageA, `04-desktop-${pet.id}.png`);
        const state = await pageA.evaluate((expectedAvatar) => {
          const img = document.querySelector('#companionRoot .cmp-avatar img');
          return {
            greetingLabel: document.querySelector('#companionRoot .cmp-greeting-label')?.textContent?.trim() || '',
            greetingBody: document.querySelector('#companionRoot .cmp-greeting > div:nth-child(2)')?.textContent?.trim() || '',
            matchesAvatar: img?.getAttribute('src') === expectedAvatar,
          };
        }, pet.avatar);

        check(state.matchesAvatar, `伙伴 ${pet.id} 回退图未切换`);
        await checkPartnerName(pageA, pet.id, pet.fullName);
        check(!!state.greetingBody, `伙伴 ${pet.id} 台词为空`);
        petGreetings.add(state.greetingBody);
      }
      check(petGreetings.size === 4, `4 套伙伴问候语未全部区分: ${[...petGreetings].join(' | ')}`);

      // Send a private question with unique marker
      const secretMarker = 'PRIVATE_TOKEN_ONLY_FOR_PLAYER_A_7749';
      await pageA.fill('#companionRoot .cmp-input', `我现在该做什么？ ${secretMarker}`);
      await pageA.click('#companionRoot .cmp-send');
      await pageA.waitForSelector('#companionRoot .cmp-msg.pet', { timeout: 8000 });
      const petReplyA = (await pageA.locator('#companionRoot .cmp-msg.pet').last().textContent())?.trim() || '';
      check(petReplyA.length > 5, `本地向导答复为空: ${petReplyA}`);

      // Screenshot 04: desktop companion panel with pets & reply
      await snap(pageA, '04-desktop-companion-pets.png');

      // Assert zero leakage to Player B
      const pageBText = await pageB.evaluate(() => document.body.innerText || '');
      check(!pageBText.includes(secretMarker), '玩家乙页面中泄漏了玩家甲的私密伙伴提问！');

      // Expand BYOK section, verify 4 providers, memory-only notice, enable fake key (NO external test!), check storage isolation, then clear
      await pageA.click('#companionRoot details.cmp-byok summary');
      await pageA.waitForSelector('#cmpProvider', { state: 'visible', timeout: 5000 });

      const byokInfo = await pageA.evaluate(() => ({
        providers: [...document.querySelectorAll('#cmpProvider option')].map((o) => o.value),
        privacy: document.querySelector('#companionRoot .cmp-privacy')?.textContent?.trim() || '',
      }));
      for (const pid of ['gemini', 'openai', 'deepseek', 'claude']) {
        check(byokInfo.providers.includes(pid), `BYOK 供应商缺失: ${pid} (${byokInfo.providers.join(',')})`);
      }
      check(byokInfo.privacy.includes('仅保存在当前标签页内存中'), `BYOK 隐私提示缺失: ${byokInfo.privacy}`);

      const fakeKey = 'sk-fake-local-memory-only-test-9876543210';
      for (const id of ['openai', 'deepseek', 'claude', 'gemini']) {
        await pageA.selectOption('#cmpProvider', id);
        await waitForPet(pageA, id);
        check(await pageA.inputValue('#cmpApiKey') === '', '切换 API 供应商后未清空旧密钥');
        check(!await pageA.locator('.cmp-pill.mode-byok').count(), '切换 API 供应商后旧密钥仍已启用');
        const other = id === 'openai' ? 'deepseek' : 'openai';
        await pageA.click(`.cmp-pet-btn[data-pet="${other}"]`);
        await waitForPet(pageA, other);
        check(await pageA.inputValue('#cmpProvider') === id, '手动切换形象改变了供应商');
        await pageA.fill('#cmpApiKey', fakeKey);
        await pageA.locator('.cmp-byok-actions button', { hasText: '启用个人密钥' }).click();
        await waitForPet(pageA, id);
        await pageA.waitForSelector('.cmp-pill.mode-byok', { timeout: 3000 });
      }
      await pageA.selectOption('#cmpProvider', 'deepseek');
      await pageA.fill('#cmpApiKey', fakeKey);
      await pageA.locator('#companionRoot .cmp-byok-actions button', { hasText: '启用个人密钥' }).click();

      const afterEnable = await pageA.evaluate((key) => {
        const ls = JSON.stringify(localStorage);
        const ss = JSON.stringify(sessionStorage);
        return {
          status: document.querySelector('#companionRoot .cmp-byok-status')?.textContent?.trim() || '',
          modePill: document.querySelector('#companionRoot .cmp-pill.mode-byok')?.textContent?.trim() || '',
          inLocalStorage: ls.includes(key),
          inSessionStorage: ss.includes(key),
          inCookie: document.cookie.includes(key),
          inHref: location.href.includes(key),
        };
      }, fakeKey);
      check(afterEnable.status.includes('已启用个人密钥') && afterEnable.modePill.includes('个人密钥'), `启用个人密钥未生效: ${JSON.stringify(afterEnable)}`);
      check(!afterEnable.inLocalStorage && !afterEnable.inSessionStorage && !afterEnable.inCookie && !afterEnable.inHref, `个人密钥泄漏至持久化存储/URL: ${JSON.stringify(afterEnable)}`);

      // Click 清除密钥 and verify cleared
      await pageA.locator('#companionRoot .cmp-byok-actions button', { hasText: '清除密钥' }).click();
      const afterClear = await pageA.evaluate(() => ({
        inputVal: document.querySelector('#cmpApiKey')?.value || '',
        status: document.querySelector('#companionRoot .cmp-byok-status')?.textContent?.trim() || '',
        modeText: document.querySelector('#companionRoot .cmp-pill.mode-local')?.textContent?.trim() || '',
      }));
      check(afterClear.inputVal === '' && afterClear.modeText.includes('本地向导'), `清除密钥后状态未恢复: ${JSON.stringify(afterClear)}`);

      // Re-enable fake key WITHOUT clearing, then click topbar 切换身份 to verify logout resets key & chat history
      await pageA.fill('#cmpApiKey', fakeKey);
      await pageA.locator('#companionRoot .cmp-byok-actions button', { hasText: '启用个人密钥' }).click();
      await pageA.click('#companionRoot .cmp-close');
      await pageA.waitForSelector('#companionRoot .cmp-backdrop', { state: 'hidden', timeout: 5000 });

      // Click 切换身份 (#btnLogin)
      await pageA.click('#btnLogin');
      await pageA.waitForSelector('#landing:not(.hidden)', { timeout: 6000 });
      await sleep(300);

      // Re-enter p1 and check companion panel is completely wiped
      await pageA.waitForFunction(() => !document.querySelector('#btnEnter')?.disabled, { timeout: 8000 });
      await pageA.selectOption('#localSlot', 'p1');
      await pageA.click('#btnEnter');
      await pageA.waitForFunction(() => document.querySelector('#landing')?.classList.contains('hidden') && !document.querySelector('#btnCompanion')?.disabled, { timeout: 8000 });

      await pageA.click('#btnCompanion');
      await pageA.waitForSelector('#companionRoot .cmp-backdrop:not(.hidden)', { timeout: 5000 });
      const afterRelogin = await pageA.evaluate(() => ({
        msgCount: document.querySelectorAll('#companionRoot .cmp-msg').length,
        keyVal: document.querySelector('#cmpApiKey')?.value || '',
        modeText: document.querySelector('#companionRoot .cmp-badges')?.textContent?.trim() || '',
        petLabel: document.querySelector('#companionRoot .cmp-greeting-label')?.textContent?.trim() || '',
      }));
      check(
        afterRelogin.msgCount === 0 && afterRelogin.keyVal === '' && afterRelogin.modeText.includes('本地向导') && afterRelogin.petLabel.includes('Gemini'),
        `切换身份后伙伴聊天或密钥未彻底重置: ${JSON.stringify(afterRelogin)}`
      );
      await pageA.click('#companionRoot .cmp-close');

      await checkPetActions(browser, baseUrl, telemetry.desktop, port, attachGuards);
      record(
        '6.companion-byok-isolation',
        '伙伴 4 套形象、本地向导私密隔离、BYOK 仅内存保存与清空、切身份彻底重置',
        true,
        '4套动画画布逐帧变化，待机、点击、思考、回答和遇险状态切换通过，私密提问零泄漏，4供应商密钥与伙伴联动，切身份后记录/密钥完全清零'
      );
    } catch (e) {
      record('6.companion-byok-isolation', '伙伴 4 套形象、本地向导私密隔离、BYOK 仅内存保存与清空、切身份彻底重置', false, e.message);
    }

    // ======================================================================
    // Exercise a second slot on the same browser so localStorage is shared.
    try {
      const nickname = '星槐';
      await pageA.click('#btnCompanion');
      await pageA.click('.cmp-title-row .cmp-rename-btn');
      await pageA.fill('.cmp-rename-input', nickname);
      await pageA.click('.cmp-rename-form button[type=submit]');
      await checkPartnerName(pageA, 'gemini', nickname);
      await pageA.click('.cmp-pet-btn[data-pet="openai"]');
      await checkPartnerName(pageA, 'openai', 'Gpt');
      await pageA.click('.cmp-pet-btn[data-pet="gemini"]');
      await checkPartnerName(pageA, 'gemini', nickname);
      await pageA.fill('.cmp-input', '我该去哪里？');
      await pageA.click('.cmp-send');
      const reply = pageA.locator('.cmp-msg.pet .cmp-msg-head span').first();
      check(await reply.innerText({ timeout: 5000 }) === nickname, '本地向导回复未使用新名字');
      await snap(pageA, '04-desktop-renamed.png');
      await pageA.click('.cmp-close');

      const reconnected = pageA.waitForEvent('websocket', { timeout: 5000 });
      await pageA.click('#btnLogin');
      await reconnected;
      await pageA.waitForSelector('#localSlot:visible', { timeout: 5000 });
      await pageA.selectOption('#localSlot', 'p3');
      await pageA.click('#btnEnter');
      await pageA.waitForSelector('#create:not(.hidden)', { timeout: 8000 });
      await pageA.fill('#cName', '温蒂');
      await pageA.click('#cGo');
      await checkOnboarding(pageA, { openApi: true, snap });
      await pageA.click('#btnCompanion');
      await checkPartnerName(pageA, 'gemini', 'Gemini');
      check(!await pageA.locator('.cmp-msg').count(), '新身份看到了上一身份的对话');
      await pageA.click('.cmp-close');

      await pageA.reload({ waitUntil: 'networkidle' });
      await pageA.selectOption('#localSlot', 'p1');
      await pageA.click('#btnEnter');
      await pageA.waitForSelector('#btnCompanion:enabled', { timeout: 5000 });
      check(!await pageA.locator('#onboarding[open]').count(), '跳过引导后重新登录仍重复弹出');
      await pageA.click('#btnCompanion');
      await checkPartnerName(pageA, 'gemini', nickname);
      await pageA.click('.cmp-title-row .cmp-rename-btn');
      await pageA.click('.cmp-rename-reset');
      await checkPartnerName(pageA, 'gemini', 'Gemini');
      await pageA.click('.cmp-close');
      record('6.partner-name', '伙伴昵称与引导记录按玩家隔离', true, '改名后对话、切形象、换身份、刷新与恢复默认通过');
    } catch (e) {
      record('6.partner-name', '伙伴昵称与引导记录按玩家隔离', false, e.message);
    }

    // 7. 360px 窄屏专项复验（Muse 验收清单）
    // ======================================================================
    try {
      await pageB.setViewportSize({ width: 360, height: 780 });
      await sleep(250);

      const narrowIssues = [];

      // 7a. Main journey screen + topbar clipping check at 390px and 360px
      await pageB.setViewportSize({ width: 390, height: 844 });
      await sleep(120);
      const topbar390 = await pageB.evaluate(() => {
        const iw = window.innerWidth;
        return [...document.querySelectorAll('#top button')].map((b) => {
          const r = b.getBoundingClientRect();
          return { id: b.id, text: b.textContent.trim(), left: Math.round(r.left), right: Math.round(r.right), clippedRight: r.right > iw + 1, iw };
        });
      });

      await pageB.setViewportSize({ width: 360, height: 780 });
      await sleep(250);
      const topbar360 = await pageB.evaluate(() => {
        const iw = window.innerWidth;
        return [...document.querySelectorAll('#top button')].map((b) => {
          const r = b.getBoundingClientRect();
          return { id: b.id, text: b.textContent.trim(), left: Math.round(r.left), right: Math.round(r.right), clippedRight: r.right > iw + 1, iw };
        });
      });
      const clipped390 = topbar390.filter((x) => x.clippedRight);
      const clipped360 = topbar360.filter((x) => x.clippedRight);
      if (clipped390.length) narrowIssues.push(`390px顶栏按钮右侧被裁切: ${JSON.stringify(clipped390)}`);
      if (clipped360.length) narrowIssues.push(`360px顶栏按钮右侧被裁切: ${JSON.stringify(clipped360)}`);

      // 7a. Main journey screen
      await pageB.locator('#tabs button[data-tab="journey"]').click();
      await sleep(150);
      const jAudit = await auditLayoutAndColors(pageB, 'mobile-360-journey');
      await checkFits(pageB, '#vitals');
      await checkFits(pageB, '.journalHead');
      await snap(pageB, '06-mobile-360-journey.png');
      if (jAudit.overflow) narrowIssues.push(`360px旅途页横向溢出(${jAudit.scrollWidth}>${jAudit.innerWidth})`);
      if (jAudit.minQuickH !== null && jAudit.minQuickH < 40) narrowIssues.push(`360px快捷按钮高度不足(${jAudit.minQuickH}px)`);

      // Check quick buttons unobstructed
      const qBtnCheck = await inspectClickableInViewport(pageB, '#quick button');
      if (!qBtnCheck.visible || !qBtnCheck.inView || !qBtnCheck.unobstructed) {
        narrowIssues.push(`360px主选项按钮不可见或被遮挡: ${JSON.stringify(qBtnCheck)}`);
      }

      // 7b. Party tab
      await pageB.locator('#tabs button[data-tab="party"]').click();
      await sleep(150);
      const pOverflow = await pageB.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      if (pOverflow.sw > pOverflow.iw + 1) narrowIssues.push(`360px队伍页横向溢出(${pOverflow.sw}>${pOverflow.iw})`);

      // 7c. Jobs tab
      await pageB.locator('#tabs button[data-tab="jobs"]').click();
      await sleep(150);
      const jobOverflow = await pageB.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      if (jobOverflow.sw > jobOverflow.iw + 1) narrowIssues.push(`360px委托页横向溢出(${jobOverflow.sw}>${jobOverflow.iw})`);

      // 7d. Battle modal at 360px
      await pageB.click('#btnBattle');
      await pageB.waitForSelector('#battleRoot .bt-overlay:not(.bt-hidden)', { timeout: 5000 });
      await sleep(200);
      const btOverflow = await pageB.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
        stageSw: document.querySelector('#battleRoot .bt-stage')?.scrollWidth || 0,
        stageCw: document.querySelector('#battleRoot .bt-stage')?.clientWidth || 0,
      }));
      if (btOverflow.sw > btOverflow.iw + 1) narrowIssues.push(`360px战斗页文档横向溢出(${btOverflow.sw}>${btOverflow.iw})`);
      if (btOverflow.stageSw > btOverflow.stageCw + 2) narrowIssues.push(`360px战斗舞台横向溢出(${btOverflow.stageSw}>${btOverflow.stageCw})`);

      const btClose = await inspectClickableInViewport(pageB, '#battleRoot button[data-action="close"]');
      if (!btClose.visible || !btClose.inView || !btClose.unobstructed) {
        narrowIssues.push(`360px战斗页关闭按钮异常: ${JSON.stringify(btClose)}`);
      }
      await snap(pageB, '06-mobile-360-battle-or-companion.png');
      await pageB.click('#battleRoot button[data-action="close"]');
      await pageB.waitForSelector('#battleRoot .bt-overlay', { state: 'hidden', timeout: 5000 });

      // 7e. Companion drawer at 360px
      await pageB.click('#btnCompanion');
      await pageB.waitForSelector('#companionRoot .cmp-backdrop:not(.hidden)', { timeout: 5000 });
      await checkPetMotion(pageB, 'gemini');
      for (const id of ['gemini', 'openai', 'deepseek', 'claude']) {
        const btn = await inspectClickableInViewport(pageB, `.cmp-pet-btn[data-pet="${id}"]`);
        if (!btn.visible || !btn.inView || !btn.unobstructed) narrowIssues.push(`360px ${id} 切换按钮被遮挡`);
        await waitForPet(pageB, id, '', `.cmp-pet-btn[data-pet="${id}"]`);
      }
      const cmpOverflow = await pageB.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
        drawerSw: document.querySelector('#companionRoot .cmp-drawer')?.scrollWidth || 0,
        drawerCw: document.querySelector('#companionRoot .cmp-drawer')?.clientWidth || 0,
      }));
      if (cmpOverflow.sw > cmpOverflow.iw + 1) narrowIssues.push(`360px伙伴抽屉文档横向溢出(${cmpOverflow.sw}>${cmpOverflow.iw})`);
      if (cmpOverflow.drawerSw > cmpOverflow.drawerCw + 2) narrowIssues.push(`360px伙伴抽屉内部横向溢出(${cmpOverflow.drawerSw}>${cmpOverflow.drawerCw})`);

      const cmpClose = await inspectClickableInViewport(pageB, '#companionRoot .cmp-close');
      if (!cmpClose.visible || !cmpClose.inView || !cmpClose.unobstructed) {
        narrowIssues.push(`360px伙伴抽屉关闭按钮异常: ${JSON.stringify(cmpClose)}`);
      }
      const cmpSend = await inspectClickableInViewport(pageB, '#companionRoot .cmp-send');
      if (!cmpSend.visible || !cmpSend.inView || !cmpSend.unobstructed) {
        narrowIssues.push(`360px伙伴发送按钮异常: ${JSON.stringify(cmpSend)}`);
      }
      await snap(pageB, '07-mobile-360-companion-extra.png');
      await pageB.click('.cmp-pet-btn[data-pet="openai"]');
      await waitForPet(pageB, 'openai');
      await pageB.click('.cmp-avatar');
      const heart = await pageB.waitForSelector('.cmp-expression img[src$="/heart.jpg"]', { timeout: 5000 });
      await heart.evaluate(el => el.decode());
      await snap(pageB, '08-mobile-360-dragon.png');
      await pageB.click('.cmp-byok summary');
      await pageB.selectOption('#cmpProvider', 'deepseek');
      await waitForPet(pageB, 'deepseek');
      await snap(pageB, '09-mobile-360-byok.png');
      await pageB.click('.cmp-byok summary');
      await pageB.click('#companionRoot .cmp-close');
      await pageB.waitForSelector('#companionRoot .cmp-backdrop', { state: 'hidden', timeout: 5000 });

      record(
        '7.narrow-360',
        '360px 窄屏专项复验（旅途/队伍/委托/战斗页/伙伴抽屉）',
        narrowIssues.length === 0,
        narrowIssues.length === 0
          ? `全部5视图零横向溢出，战斗页关闭(${btClose.rect.x},${btClose.rect.y})与伙伴关闭(${cmpClose.rect.x},${cmpClose.rect.y})均可见无遮挡`
          : narrowIssues.join(' | ')
      );
    } catch (e) {
      record('7.narrow-360', '360px 窄屏专项复验（旅途/队伍/委托/战斗页/伙伴抽屉）', false, e.message);
    }

    // ======================================================================
    try {
      await pageB.click('#tabs button[data-tab="more"]');
      await pageB.click('#tab-more button[data-tab-jump="guide"]');
      await pageB.click('#replayOnboarding');
      await checkOnboarding(pageB, { openApi: true, snap });
      await pageB.reload({ waitUntil: 'networkidle' });
      await pageB.waitForSelector('#btnCompanion:enabled', { timeout: 5000 });
      check(!await pageB.locator('#onboarding[open]').count(), '完成引导后刷新又弹出引导');
      await pageB.click('#btnCompanion');
      await waitForPet(pageB, 'gemini');
      await pageB.click('.cmp-title-row .cmp-rename-btn');
      const nickname = '月白';
      await pageB.fill('.cmp-rename-input', nickname);
      await checkFits(pageB, '.cmp-rename-form');
      await snap(pageB, '10-mobile-360-rename.png');
      await pageB.click('.cmp-rename-form button[type=submit]');
      await checkPartnerName(pageB, 'gemini', nickname);
      await pageB.click('.cmp-title-row .cmp-rename-btn');
      await pageB.click('.cmp-rename-reset');
      await checkPartnerName(pageB, 'gemini', 'Gemini');
      record('7.mobile-guide', '360px 手机重开引导与可选密钥设置', true, '三步无横向溢出，设置可操作，刷新不重复弹出，改名与恢复默认通过');
    } catch (e) {
      record('7.mobile-guide', '360px 手机重开引导与可选密钥设置', false, e.message);
    }

    // 8. 全局零错误 & 零外网请求总检
    // ======================================================================
    const errSummary = [];
    for (const [side, t] of Object.entries(telemetry)) {
      if (t.consoleErrors.length) errSummary.push(`${side}.consoleErrors=${JSON.stringify(t.consoleErrors)}`);
      if (t.pageErrors.length) errSummary.push(`${side}.pageErrors=${JSON.stringify(t.pageErrors)}`);
      if (t.failedHttp.length) errSummary.push(`${side}.failedHttp=${JSON.stringify(t.failedHttp)}`);
      if (t.requestFailed.length) errSummary.push(`${side}.requestFailed=${JSON.stringify(t.requestFailed)}`);
      if (t.externalBlocked.length) errSummary.push(`${side}.externalBlocked=${JSON.stringify(t.externalBlocked)}`);
    }
    record(
      '8.clean-telemetry',
      '双端全程零 console.error / pageerror / 404 / 外网请求',
      errSummary.length === 0,
      errSummary.length === 0 ? 'desktop & mobile 均 0 console.error, 0 pageerror, 0 HTTP>=400, 0 外网请求' : errSummary.join(' | ')
    );

    await ctxA.close();
    await ctxB.close();
  } finally {
    if (browser) await browser.close().catch(() => {});
    await killServer(serverProc);
    if (runDir && fs.existsSync(runDir)) {
      try { fs.rmSync(runDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }

  const allPassed = results.length > 0 && results.every((r) => r.passed);
  const report = {
    passed: allPassed,
    shotsDir,
    shots: shotPaths,
    results,
    telemetry,
  };
  console.log('\n=== E2E REPORT JSON ===');
  console.log(JSON.stringify(report, null, 2));

  if (!allPassed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[FATAL]', err?.stack || err);
  process.exitCode = 1;
});
