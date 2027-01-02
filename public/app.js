// 列王与尘土 —— client (ES module)
import { createBattle } from './battle.js';
import { createCompanion } from './companion.js';
import { createOnboarding } from './onboarding.js';
import { extractQuickSuggestions, mergeQuickSuggestions } from './quick-suggest.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const standaloneUrl = new URL(window.location.href);
const isLocalHost = standaloneUrl.hostname === 'localhost' || standaloneUrl.hostname === '127.0.0.1';
let devUid = isLocalHost ? standaloneUrl.searchParams.get('dev') : null;
const embedded = window.self !== window.top;

const S = {
  ws: null, map: null, pol: null, overview: null, me: null, fog: null, terrV: 0,
  inGame: false, watching: false, kicked: false, switchingAuth: false,
  localAuth: false, helloReady: false, fbInit: false,
  user: null, charName: null, retry: 0, history: [], hIdx: -1,
  showPol: true, typingEl: null,
  routePreview: null, lastPosKey: '', catalog: null,
  activeTab: 'me', sideToastTimer: 0,
  quickSuggest: [], quickSuggestAt: 0,
};

// ------------------------------------------------------------------ hand-drawn linear SVG icons
const ICON_PATHS = {
  swords: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="M13 19l6-6"/><path d="M16 16l4 4"/><path d="M19 21l2-2"/><path d="M14.5 6.5 18 3h3v3l-3.5 3.5"/><path d="M5 14l4 4"/><path d="M7 17l-3 3"/><path d="M3 19l2 2"/>',
  paw: '<circle cx="11" cy="5.5" r="2"/><circle cx="17.5" cy="8.5" r="2"/><circle cx="6" cy="9" r="2"/><circle cx="19" cy="14" r="1.8"/><path d="M9 14.5c.8-2 2.4-3.2 4.2-3 2 .2 3.2 1.8 3.6 3.7.4 1.9-.7 3.8-2.6 4.1-1.3.2-2.2-.3-3.2-.3s-1.9.5-3.2.3c-1.8-.3-2.9-2.1-2.3-3.9.4-1.2 2.6-.9 3.5-.9Z"/>',
  exit: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
  eye: '<path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.8"/>',
  book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
  down: '<path d="M12 5v14"/><path d="m6 13 6 6 6-6"/>',
  broom: '<path d="m19 3-7 7"/><path d="M10.5 8.5 15.5 13.5"/><path d="M10 10c-2.8 1.4-4.7 4.2-6 8 3.6.5 6.8-.5 9.2-2.8L15 13.5"/>',
  guide: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.6 2.6 0 0 1 5 1c0 1.8-2.5 2.2-2.5 4"/><circle cx="12" cy="17.2" r="0.6" fill="currentColor"/>',
  send: '<path d="M21 3 10 14"/><path d="m21 3-7 18-4-7-7-4 18-7Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  target: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12.5 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m15.8 8.2-2.2 5.4-5.4 2.2 2.2-5.4 5.4-2.2Z"/>',
  expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z"/><path d="M9 3v15M15 6v15"/>',
  person: '<circle cx="12" cy="7.5" r="3.8"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  pin: '<path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 1 0-13 0c0 5.4 6.5 11 6.5 11Z"/><circle cx="12" cy="10" r="2.3"/>',
  group: '<circle cx="9" cy="8" r="3.2"/><path d="M3 19.5a6 6 0 0 1 12 0"/><circle cx="16.8" cy="9.2" r="2.5"/><path d="M16.5 14a4.8 4.8 0 0 1 4.5 5.2"/>',
  scroll: '<path d="M8 4h11a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-1"/><path d="M8 4a2 2 0 0 0-2 2v12a2 2 0 0 1-2 2h11a2 2 0 0 0 2-2V6"/><path d="M9.5 10h4.5M9.5 14h4.5"/>',
  world: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a13 13 0 0 1 0 18 13 13 0 0 1 0-18Z"/>',
  more: '<circle cx="5.5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="18.5" cy="12" r="1.6" fill="currentColor"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  die: '<path d="M12 2.5 20.5 7.5v9L12 21.5 3.5 16.5v-9L12 2.5Z"/><path d="M12 2.5 12 9.5M20.5 7.5 12 9.5 3.5 7.5M12 21.5 7.5 15 12 9.5 16.5 15 12 21.5Z"/>',
  soundOn: '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.8a8.8 8.8 0 0 1 0 12.4"/>',
  soundOff: '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="m21 9-6 6M15 9l6 6"/>',
};

function iconSvg(name) {
  const path = ICON_PATHS[name];
  if (!path) return '';
  return `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    if (el.querySelector(':scope > svg.ico')) return;
    const svg = iconSvg(el.dataset.icon);
    if (svg) el.insertAdjacentHTML('afterbegin', svg);
  });
}

function setBtnText(btn, text) {
  if (!btn) return;
  const ico = btn.querySelector(':scope > svg.ico');
  btn.textContent = text;
  if (ico) btn.prepend(ico);
  else if (btn.dataset.icon) hydrateIcons(btn.parentElement || document);
}

// ------------------------------------------------------------------ sound (Web Audio synthesis)
const SND = { on: false, ctx: null, master: null, amb: null, ambKind: '', last: {}, drip: 0 };
try { SND.on = localStorage.getItem('realm.sound') === '1'; } catch { /* Storage is optional. */ }

function sndInit() {
  if (SND.ctx) return SND.ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try { SND.ctx = new AC(); } catch { return null; }
  SND.master = SND.ctx.createGain();
  SND.master.gain.value = 0.55;
  SND.master.connect(SND.ctx.destination);
  const c = SND.ctx;
  const b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  SND.noise = b;
  return c;
}

function tone(freq, t0, dur, type = 'sine', vol = 0.2, slideTo) {
  const c = SND.ctx;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g);
  g.connect(SND.master);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

function burst(t0, dur, freq, q, vol) {
  const c = SND.ctx;
  const s = c.createBufferSource();
  s.buffer = SND.noise;
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  s.connect(f);
  f.connect(g);
  g.connect(SND.master);
  s.start(t0, Math.random());
  s.stop(t0 + dur + 0.02);
}

const SFX = {
  dice() { const t = SND.ctx.currentTime; for (let i = 0; i < 7; i++) burst(t + i * 0.045 + Math.random() * 0.03, 0.035, 1800 + Math.random() * 2200, 6, 0.5 - i * 0.05); },
  clash() { const t = SND.ctx.currentTime + 0.05; burst(t, 0.22, 3200, 9, 0.6); tone(1870, t, 0.5, 'triangle', 0.08); tone(2630, t, 0.35, 'triangle', 0.05); },
  coin() { const t = SND.ctx.currentTime; tone(1568, t, 0.12, 'square', 0.04); tone(2093, t + 0.08, 0.25, 'square', 0.035); },
  bad() { const t = SND.ctx.currentTime; tone(220, t, 0.55, 'sawtooth', 0.06, 130); },
  horn() { const t = SND.ctx.currentTime; tone(392, t, 0.35, 'sawtooth', 0.06); tone(523, t + 0.3, 0.35, 'sawtooth', 0.06); tone(659, t + 0.6, 0.7, 'sawtooth', 0.07); },
  lute() { const t = SND.ctx.currentTime; [392, 494, 587, 784, 587, 494].forEach((f, i) => tone(f, t + i * 0.16, 0.6, 'triangle', 0.07)); },
  bell() { const t = SND.ctx.currentTime; tone(660, t, 1.6, 'sine', 0.08); tone(990, t, 1.2, 'sine', 0.04); },
  drip() { const t = SND.ctx.currentTime; tone(1400 + Math.random() * 900, t, 0.12, 'sine', 0.05, 500); },
};

function sfx(k, text = '') {
  if (!SND.on || !SND.ctx || SND.ctx.state !== 'running') return;
  const key = k + String(text || '').slice(0, 1);
  const now = performance.now();
  if (SND.last[key] && now - SND.last[key] < 140) return;
  SND.last[key] = now;
  try {
    if (k === 'dice') SFX.dice();
    else if (k === 'clash') SFX.clash();
    else if (k === 'coin') SFX.coin();
    else if (k === 'horn') SFX.horn();
    else if (k === 'bad') SFX.bad();
    else if (k === 'combat') { if (text.includes('🎲')) SFX.dice(); if (/⚔|挥刃|劈下|反击|刺去|砍倒/.test(text)) SFX.clash(); }
    else if (k === 'good') { if (/🏆|号角|桂冠/.test(text)) SFX.horn(); else if (/银|铜|金|钱/.test(text)) SFX.coin(); }
    else if (k === 'danger') SFX.bad();
    else if (k === 'narr' && text.includes('🎵')) SFX.lute();
    else if (k === 'sys' && /祈祷|钟声/.test(text)) SFX.bell();
  } catch { /* ignore audio errors */ }
}
sfx.dice = () => sfx('dice');
sfx.clash = () => sfx('clash');
sfx.coin = () => sfx('coin');
sfx.bad = () => sfx('bad');
sfx.horn = () => sfx('horn');

function setAmbient(kind) {
  if (!SND.on || !SND.ctx) kind = '';
  if (kind === SND.ambKind) return;
  SND.ambKind = kind;
  if (SND.amb) {
    const a = SND.amb;
    try {
      a.g.gain.setTargetAtTime(0.0001, SND.ctx.currentTime, 0.4);
      setTimeout(() => { try { a.s.stop(); a.lfo && a.lfo.stop(); } catch { /* */ } }, 1500);
    } catch { /* */ }
    SND.amb = null;
  }
  clearInterval(SND.drip);
  SND.drip = 0;
  if (!kind) return;
  const c = SND.ctx;
  const s = c.createBufferSource();
  s.buffer = SND.noise;
  s.loop = true;
  const f = c.createBiquadFilter();
  const g = c.createGain();
  g.gain.value = 0.0001;
  let lfo = null;
  let vol = 0.05;
  if (kind === 'rain') { f.type = 'lowpass'; f.frequency.value = 1400; vol = 0.07; }
  else if (kind === 'wind') {
    f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = 0.8; vol = 0.06;
    lfo = c.createOscillator(); lfo.frequency.value = 0.13;
    const lg = c.createGain(); lg.gain.value = 180;
    lfo.connect(lg); lg.connect(f.frequency); lfo.start();
  } else {
    f.type = 'lowpass'; f.frequency.value = 260; vol = 0.05;
    SND.drip = setInterval(() => { if (Math.random() < 0.5) SFX.drip(); }, 1700);
  }
  s.connect(f); f.connect(g); g.connect(SND.master); s.start();
  g.gain.setTargetAtTime(vol, c.currentTime, 0.8);
  SND.amb = { s, g, lfo };
}

function updateAmbient() {
  const p = S.me;
  if (!p) return setAmbient('');
  if (p.delve) return setAmbient('cave');
  const w = p.weather || '';
  setAmbient(/雨/.test(w) ? 'rain' : /雪|风|严寒/.test(w) ? 'wind' : '');
}

function soundIcon() {
  const btn = $('#btnSound');
  btn.innerHTML = iconSvg(SND.on ? 'soundOn' : 'soundOff');
  btn.title = SND.on ? '关闭音效' : '开启音效（骰子、刀剑、钱币、风雨声）';
  btn.setAttribute('aria-label', SND.on ? '关闭音效' : '开启音效');
  btn.setAttribute('aria-pressed', SND.on ? 'true' : 'false');
}

$('#btnSound').addEventListener('click', () => {
  SND.on = !SND.on;
  try { localStorage.setItem('realm.sound', SND.on ? '1' : '0'); } catch { /* Use this session's setting. */ }
  if (SND.on && sndInit()) {
    SND.ctx.resume().then(() => { updateAmbient(); SFX.dice(); }).catch(() => {});
  } else setAmbient('');
  soundIcon();
});
document.addEventListener('pointerdown', () => {
  if (SND.on && sndInit() && SND.ctx.state !== 'running') SND.ctx.resume().then(updateAmbient).catch(() => {});
}, { once: false, passive: true });

// ------------------------------------------------------------------ socket & modules
function send(o) {
  if (S.ws && S.ws.readyState === 1) {
    S.ws.send(JSON.stringify(o));
    return true;
  }
  return false;
}

const battle = createBattle({
  root: $('#battleRoot'),
  sendCmd: (text) => text.startsWith('战中') ? send({ t: 'cmd', text }) : doCmd(text),
  sfx,
});
const companion = createCompanion({
  root: $('#companionRoot'),
  send: (obj) => send(obj),
  getState: () => S.me,
});
const onboarding = createOnboarding(() => S.me, () => companion.openSettings());

function resetModules() {
  onboarding.reset();
  try { battle?.reset?.(); } catch (e) { console.error('battle.reset', e); }
  try { companion?.reset?.(); } catch (e) { console.error('companion.reset', e); }
}

$('#btnBattle').addEventListener('click', () => { if (S.inGame) battle?.open?.(); });
$('#btnCompanion').addEventListener('click', () => { if (S.inGame) companion?.open?.(); });

// ------------------------------------------------------------------ auth (local slots + Firebase production)
let auth = null;
let fb = null;

const LOCAL_SLOTS = [
  ['p1', '旅人甲 (p1)'],
  ['p2', '旅人乙 (p2)'],
  ['p3', '旅人丙 (p3)'],
  ['p4', '旅人丁 (p4)'],
  ['__new__', '随机新身份'],
];

function setupLocalSlotSelector() {
  const sel = $('#localSlot');
  if (!sel.options.length) {
    sel.innerHTML = LOCAL_SLOTS.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
  }
  let saved = '';
  try { saved = sessionStorage.getItem('realm.localSlot') || ''; } catch { /* ignore */ }
  if (saved && saved !== '__new__') {
    if (![...sel.options].some((o) => o.value === saved)) {
      const opt = document.createElement('option');
      opt.value = saved;
      opt.textContent = `自建旅人 (${saved})`;
      sel.insertBefore(opt, sel.lastElementChild);
    }
    sel.value = saved;
  } else if (!sel.value) {
    sel.value = 'p1';
  }
  $('#slotLabel').hidden = false;
  sel.hidden = false;
  $('#btnEnter').disabled = false;
  $('#btnEnter').textContent = '以所选身份进入';
  $('#authHint').textContent = '本地模式：可开多个标签页选不同存档联机组队。';
}

$('#localSlot').addEventListener('change', () => {
  const v = $('#localSlot').value;
  if (v && v !== '__new__') {
    try { sessionStorage.setItem('realm.localSlot', v); } catch { /* ignore */ }
  }
});

async function initFirebaseAuth() {
  if (S.fbInit) return;
  S.fbInit = true;
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return;
  }
  try {
    const cfg = await (await fetch('/firebase-config.json')).json();
    const [appMod, authMod] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js'),
    ]);
    fb = authMod;
    const app = appMod.initializeApp(cfg);
    auth = authMod.getAuth(app);
    authMod.onAuthStateChanged(auth, (u) => {
      // Firebase also propagates sign-outs and identity changes across tabs.
      if (S.user && S.user.uid !== u?.uid) resetIdentity();
      S.user = u;
      onUser();
    });
    $('#btnEnter').disabled = false;
    $('#btnEnter').textContent = S.user ? '进入世界' : '使用 Google 账号进入';
  } catch (e) {
    console.error(e);
    $('#btnEnter').disabled = true;
    $('#authHint').textContent = '登录组件加载失败，请检查网络后刷新。';
  }
}

function showOpenInBrowser(msg) {
  $('#authHint').innerHTML = `${esc(msg || '当前窗口无法弹出登录框。')}<br><a href="${esc(standaloneUrl.toString())}" target="_blank" rel="noopener noreferrer">在浏览器中打开以登录（Open in Browser to Sign In）</a>`;
}

async function signIn() {
  if (!S.helloReady) return;
  if (S.localAuth) {
    const sel = $('#localSlot');
    let slot = sel.value || 'p1';
    if (slot === '__new__') {
      slot = 'p_' + Math.random().toString(36).slice(2, 7);
      const opt = document.createElement('option');
      opt.value = slot;
      opt.textContent = `自建旅人 (${slot})`;
      sel.insertBefore(opt, sel.lastElementChild);
      sel.value = slot;
    }
    try { sessionStorage.setItem('realm.localSlot', slot); } catch { /* ignore */ }
    S.user = { local: true, slot, getIdToken: async () => 'dev:' + slot, displayName: slot };
    onUser();
    return;
  }
  if (S.user) return onUser();
  if (embedded) return showOpenInBrowser('当前处于嵌入式预览中，无法弹出登录框。');
  if (!auth) return;
  try {
    await fb.signInWithPopup(auth, new fb.GoogleAuthProvider());
  } catch (e) {
    const code = e && e.code;
    if (['auth/popup-blocked', 'auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/unauthorized-domain'].includes(code)) {
      showOpenInBrowser(code === 'auth/popup-closed-by-user' ? '登录窗口被关闭了。' : '登录弹窗被拦截了。');
    } else {
      $('#authHint').textContent = '登录失败：' + (code || e.message);
    }
  }
}

function onUser() {
  if (S.user) {
    $('#landing').classList.add('hidden');
    setBtnText($('#btnLogin'), S.localAuth ? '切换身份' : '退出');
    sendAuth();
  } else {
    setBtnText($('#btnLogin'), '登录');
    $('#userName').textContent = '';
    if (!S.watching) $('#landing').classList.remove('hidden');
  }
}

async function sendAuth() {
  const { user, ws } = S;
  if (!user || ws?.readyState !== 1) return;
  try {
    const token = await user.getIdToken();
    if (S.user === user && S.ws === ws) send({ t: 'auth', token });
  } catch (e) {
    console.error(e);
  }
}

function resetIdentity() {
  resetModules();
  S.user = null;
  S.me = null;
  S.inGame = false;
  S.watching = false;
  S.charName = null;
  S.history = [];
  S.hIdx = -1;
  $('#cmd').value = '';
  $('#partyChatInput').value = '';
  $('#friendName').value = '';
  $('#routeFilter').value = '';
  showFriends(false);
  showPortals(false);
  clearTyping();
  $('#log').replaceChildren();
  lastEntryBtn.hidden = true;
  S.routePreview = null;
  S.lastPosKey = '';
  S.catalog = null;
  S.quickSuggest = [];
  S.quickSuggestAt = 0;
  devUid = null;
  if (standaloneUrl.searchParams.has('dev')) {
    standaloneUrl.searchParams.delete('dev');
    history.replaceState(null, '', standaloneUrl.toString());
  }
  if ($('#sheet').open) $('#sheet').close();
  $('#create').classList.add('hidden');
  $('#landing').classList.remove('hidden');
  setInput(false);
  renderScene();
  renderVitals();
  renderPrompts();
  renderEnc();
  renderQuick();
  renderRouteCard();
  setBtnText($('#btnLogin'), '登录');
  $('#userName').textContent = '';
  // Reopen a fresh socket so server clears ws._uid cleanly
  if (S.ws && S.ws.readyState <= 1) {
    S.switchingAuth = true;
    try { S.ws.close(); } catch { /* ignore */ }
  }
}

function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  S.ws = ws;
  ws.onopen = () => {
    S.retry = 0;
    S.switchingAuth = false;
    $('#conn').classList.add('hidden');
    sendAuth();
  };
  ws.onmessage = (ev) => {
    if (S.switchingAuth || S.ws !== ws) return;
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    handle(m);
    try { battle?.handle?.(m); } catch (e) { console.error('battle.handle', e); }
    try { companion?.handle?.(m); } catch (e) { console.error('companion.handle', e); }
  };
  ws.onclose = () => {
    if (S.ws !== ws) return;
    if (battle.inProgress()) battle.reset();
    S.inGame = false;
    setInput(false);
    if (S.kicked) return;
    if (S.switchingAuth) {
      S.switchingAuth = false;
      setTimeout(connect, 80);
      return;
    }
    $('#conn').classList.remove('hidden');
    const d = Math.min(10000, 800 * Math.pow(1.6, S.retry++));
    setTimeout(connect, d);
  };
}
setInterval(() => send({ t: 'ping' }), 30000);

// ------------------------------------------------------------------ navigation & mobile screen switching
const MOBILE_MAIN_TABS = new Set(['journey', 'routes', 'me', 'party', 'jobs', 'more']);

function isMobileLayout() {
  return window.matchMedia('(max-width: 900px)').matches;
}

function switchTab(tab) {
  if (!tab) return;
  $('#sideFeedback').hidden = true;
  if (tab === 'friends') {
    showFriends(true);
    tab = 'party';
  } else if (tab === 'portals') {
    showPortals(true);
    tab = 'routes';
  }
  if (tab !== S.activeTab) $('#panel').scrollTop = 0;
  if (document.body.classList.contains('map-expanded')) toggleMapExpand(false);
  document.body.dataset.screen = tab;
  if (tab !== 'journey') {
    S.activeTab = tab;
    document.querySelectorAll('#panel .tab').forEach((t) => t.classList.toggle('on', t.id === 'tab-' + tab));
  }
  const mobile = isMobileLayout();
  document.querySelectorAll('#tabs button').forEach((btn) => {
    const dt = btn.dataset.tab;
    let active = false;
    if (mobile) {
      if (MOBILE_MAIN_TABS.has(tab)) active = dt === tab;
      else active = dt === 'more';
    } else {
      active = dt === S.activeTab;
    }
    btn.classList.toggle('on', active);
  });
  if (tab === 'routes') {
    renderRoutes();
    requestAnimationFrame(resizeMap);
  } else if (tab === 'party') {
    renderParty();
  } else if (tab === 'jobs') {
    renderJobs();
  }
}

function sideToast(msg) {
  const el = $('#sideFeedback');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(S.sideToastTimer);
  S.sideToastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

// ------------------------------------------------------------------ message dispatcher
function handle(m) {
  switch (m.t) {
    case 'hello': {
      S.map = m.map;
      S.overview = m.overview;
      S.pol = m.pol;
      S.localAuth = !!m.localAuth;
      S.helloReady = true;
      prepMap();
      renderWorld();
      renderRoutes();
      drawMap();
      if (devUid && (S.localAuth || isLocalHost)) {
        // Reconnects have already sent the current identity in ws.onopen.
        if (!S.user) {
          S.user = { dev: true, local: true, slot: devUid, getIdToken: async () => 'dev:' + devUid, displayName: devUid };
          onUser();
        }
      } else if (S.localAuth) {
        setupLocalSlotSelector();
      } else {
        $('#slotLabel').hidden = true;
        $('#localSlot').hidden = true;
        initFirebaseAuth();
      }
      break;
    }
    case 'world': {
      S.overview = m.overview;
      S.pol = m.pol;
      if ((m.pol?.terrV ?? 0) !== S.terrV) prepMap();
      else buildTerritory();
      renderWorld();
      renderRoutes();
      drawMap();
      break;
    }
    case 'needChar':
      resetModules();
      openCreate(m);
      break;
    case 'died':
      resetModules();
      openHeir(m);
      break;
    case 'createFail':
      $('#cErr').textContent = m.text;
      $('#cGo').disabled = false;
      break;
    case 'joined': {
      send({ t: 'cmd', text: '手动战斗' });
      if (S.charName && S.charName !== m.name) resetModules();
      // Match LocalStore.verifyToken so aliases of the same slot share preferences.
      const ownerId = S.user?.local
        ? 'local:' + (S.user.slot.replace(/[^\w-]/g, '').slice(0, 40) || 'dev')
        : S.user?.uid ? 'firebase:' + S.user.uid : '';
      companion.setOwner(ownerId);
      onboarding.setOwner(ownerId);
      S.charName = m.name;
      S.watching = false;
      S.inGame = true;
      S.me = null;
      S.routePreview = null;
      S.quickSuggest = [];
      S.quickSuggestAt = 0;
      $('#create').classList.add('hidden');
      $('#landing').classList.add('hidden');
      $('#userName').textContent = m.name;
      setInput(true);
      renderRouteCard();
      if (!isMobileLayout()) $('#cmd').focus();
      break;
    }
    case 'state': {
      const first = !S.me;
      S.me = m.p;
      const posKey = `${m.p.x},${m.p.y}`;
      if (S.lastPosKey && S.lastPosKey !== posKey) {
        centerOnMe();
        S.routePreview = null;
        if (Date.now() - S.quickSuggestAt > 600) {
          S.quickSuggest = [];
          S.quickSuggestAt = 0;
        }
        renderRouteCard();
      }
      S.lastPosKey = posKey;
      renderScene();
      renderVitals();
      renderMe();
      renderHere();
      renderParty();
      renderJobs();
      renderRoutes();
      if (S.routePreview) renderRouteCard();
      renderPrompts();
      renderEnc();
      renderQuick();
      updateClock();
      updateTabBadges();
      updateAmbient();
      if ($('#sheet').open && S.catalog) renderCatalogSheet();
      if (first) {
        centerOnMe();
        // A dead character also receives joined, then the succession screen.
        if (S.inGame && !S.me.dead) onboarding.enter();
      }
      drawMap();
      break;
    }
    case 'fog':
      S.fog = Uint8Array.from(atob(m.known), (c) => c.charCodeAt(0));
      renderRoutes();
      drawMap();
      break;
    case 'route':
      S.routePreview = m;
      renderRouteCard();
      renderPrompts();
      drawMap();
      if (m.error) sideToast(m.error);
      break;
    case 'catalog':
      S.catalog = m;
      openCatalogSheet();
      break;
    case 'msg':
      clearTyping();
      if (m.k === 'err' && isMobileLayout() && ['party', 'routes'].includes(document.body.dataset.screen)) sideToast(m.text);
      log(m.k, m.text);
      noteQuickSuggestions(m.k, m.text);
      sfx(m.k, m.text);
      break;
    case 'typing':
      clearTyping();
      S.typingEl = log('typing', `${m.who}正在思索……`);
      break;
    case 'kicked':
      S.kicked = true;
      resetModules();
      log('err', '你的角色在另一处登录了。此页面已断开。');
      break;
    case 'authFail':
      resetModules();
      log('err', '身份验证失败，请重新登录。');
      if (auth && fb) fb.signOut(auth);
      else resetIdentity();
      break;
    case 'error':
      log('err', m.text);
      break;
    default:
      break;
  }
}

// ------------------------------------------------------------------ log & input
const logEl = $('#log');
const lastEntryBtn = $('#lastEntry');

// Only attach quick-action buttons to authoritative system/narrative messages (never player chat).
const ACTIONABLE_LOG_KINDS = new Set(['sys', 'narr', 'event', 'good', 'err']);
const FILL_ONLY_VERBS = /^(留言|赌骰|施舍|存入|取出|交易|给|邀请组队|跟随|队聊|社聊|发布)$/;

function extractLogActions(k, text) {
  if (!ACTIONABLE_LOG_KINDS.has(k) || !text) return [];
  const actions = [];
  const seen = new Set();
  const pushAct = (label, opts) => {
    const key = `${opts.cmd || ''}|${opts.fill || ''}|${opts.tab || ''}|${opts.disabled ? 1 : 0}`;
    if (!label || seen.has(key)) return;
    seen.add(key);
    actions.push({ label, ...opts });
  };

  const lines = String(text).split('\n');
  const head = (lines[0] || '').trim();
  if (/^【常用指令】/.test(head)) return actions;
  if (head.startsWith('【传送法阵】')) return [{ label: '查看法阵与费用', tab: 'portals' }];
  if (head.startsWith('【好友列表】')) return [{ label: '管理好友', tab: 'friends' }];

  if (/^【.+告示板】/.test(head)) {
    let anyTaken = false;
    for (const line of lines.slice(1)) {
      const m = line.match(/^(\d+)\.\s*(?:\[([^\]]+)\]\s*)?/);
      if (!m) continue;
      const idx = m[1];
      const tag = m[2] ? ` · ${m[2]}` : '';
      const taken = /（已接）/.test(line);
      if (taken) anyTaken = true;
      pushAct(taken ? `#${idx} 已接` : `接受 #${idx}${tag}`, {
        cmd: `接受 ${idx}`,
        primary: !taken,
        disabled: taken,
      });
    }
    if (anyTaken) pushAct('交付委托', { cmd: '交付', primary: true });
    pushAct('打开委托面板', { tab: 'jobs' });
    return actions;
  }

  if (/^【团队委托】/.test(head)) {
    for (const line of lines) {
      const m = line.match(/接受团队委托\s+(\d+)/);
      if (m) pushAct(`接取团队委托 #${m[1]}`, { cmd: `接受团队委托 ${m[1]}`, primary: true });
    }
    pushAct('打开委托面板', { tab: 'jobs' });
    return actions;
  }

  if (/^【手艺与锻造】/.test(head)) {
    for (const line of lines.slice(1)) {
      if (/^用法[:：]/.test(line.trim())) continue;
      const m = line.match(/^[·•-]?\s*(?:\d+\.\s*)?([^\s（(:：]+)\s*[（(:：]/);
      if (m) pushAct(`制作 ${m[1]}`, { cmd: `制作 ${m[1]}` });
    }
    if (actions.length) return actions;
  }

  if (head.startsWith('你要怎么做？')) {
    for (const opt of head.slice('你要怎么做？'.length).split(/\s*\/\s*/)) {
      const choice = opt.trim();
      if (choice) pushAct(choice, { cmd: choice, primary: actions.length === 0 });
    }
    if (actions.length) return actions;
  }

  if (text.includes('可另查“团队委托”')) {
    pushAct('查看团队委托', { tab: 'jobs', primary: true });
  }
  for (const m of text.matchAll(/输入“([^“”]{1,20})”/g)) {
    const raw = m[1].trim();
    if (!raw) continue;
    if (/^传送(?:法阵)?(?: |$)/.test(raw)) {
      pushAct('查看法阵与费用', { tab: 'portals' });
    } else if (raw === '团队委托') {
      pushAct('查看团队委托', { tab: 'jobs' });
    } else if (/[<>＜＞]|编号|名字|玩家|内容|钱/.test(raw)) {
      const parts = raw.split(/\s+/);
      const prefix = parts.length > 2 ? `${parts[0]} ${parts[1]} ` : `${parts[0]} `;
      if (parts[0]) pushAct(`${prefix.trim()}…`, { fill: prefix });
    } else {
      pushAct(raw, { cmd: raw, primary: actions.length === 0 });
    }
  }
  for (const m of text.matchAll(/输入“[^“”]{1,20}”[^。\n]{0,12}或“([^“”]{1,16})”/g)) {
    const alt = m[1].trim();
    if (alt && !/[<>＜＞]/.test(alt)) pushAct(alt, { cmd: alt });
  }

  const usageLine = lines.find((l) => /^用法[:：]/.test(l.trim()));
  if (usageLine) {
    const body = usageLine.trim().replace(/^用法[:：]\s*/, '').split(/　|（|，例如|例[:：]/)[0];
    for (const part of body.split(/\s*\/\s*/)) {
      const item = part.trim();
      if (!item) continue;
      if (/[<>＜＞\[\]]/.test(item)) {
        const parts = item.split(/\s+/);
        const clean = [];
        for (const tok of parts) {
          if (/[<>＜＞\[\]]/.test(tok)) break;
          clean.push(tok);
        }
        const prefix = (clean.join(' ') || parts[0] || '').trim();
        if (prefix) pushAct(`${prefix}…`, { fill: `${prefix} ` });
      } else if (FILL_ONLY_VERBS.test(item)) {
        pushAct(`${item}…`, { fill: `${item} ` });
      } else {
        pushAct(item, { cmd: item, primary: actions.length === 0 });
      }
    }
  }

  return actions;
}

function noteQuickSuggestions(k, text) {
  const next = extractQuickSuggestions(k, text);
  if (!next.length) return;
  const now = Date.now();
  if (S.quickSuggest.length && now - S.quickSuggestAt <= 450) {
    const merged = [...S.quickSuggest];
    const seen = new Set(merged.map((s) => `${s.verbId}|${s.cmd || ''}|${s.fill || ''}|${s.tab || ''}`));
    for (const s of next) {
      const key = `${s.verbId}|${s.cmd || ''}|${s.fill || ''}|${s.tab || ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(s);
      }
    }
    S.quickSuggest = merged;
  } else {
    S.quickSuggest = next;
  }
  S.quickSuggestAt = now;
  renderQuick();
}

function log(k, text) {
  const stick = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 90;
  const d = document.createElement('div');
  d.className = 'm k-' + k;

  const body = document.createElement('div');
  body.className = 'm-text';
  body.textContent = text;
  d.appendChild(body);

  const actions = extractLogActions(k, text);
  if (actions.length) {
    const bar = document.createElement('div');
    bar.className = 'log-acts';
    for (const act of actions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn small' + (act.primary ? ' primary' : '');
      btn.textContent = act.label;
      if (act.disabled) btn.disabled = true;
      else if (act.tab) btn.dataset.tabJump = act.tab;
      else if (act.fill) btn.dataset.fill = act.fill;
      else if (act.cmd) btn.dataset.cmd = act.cmd;
      bar.appendChild(btn);
    }
    d.appendChild(bar);
  }

  logEl.appendChild(d);
  while (logEl.children.length > 500) logEl.removeChild(logEl.firstChild);
  if (stick || k === 'you') {
    logEl.scrollTop = logEl.scrollHeight;
    lastEntryBtn.hidden = true;
  } else {
    lastEntryBtn.hidden = false;
  }
  return d;
}

logEl.addEventListener('scroll', () => {
  const nearBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 80;
  if (nearBottom) lastEntryBtn.hidden = true;
});

lastEntryBtn.addEventListener('click', () => {
  logEl.scrollTop = logEl.scrollHeight;
  lastEntryBtn.hidden = true;
});

$('#clearLog').addEventListener('click', () => {
  logEl.innerHTML = '';
  lastEntryBtn.hidden = true;
  if (S.quickSuggest.length) {
    S.quickSuggest = [];
    S.quickSuggestAt = 0;
    renderQuick();
  }
});

function clearTyping() {
  if (S.typingEl) { S.typingEl.remove(); S.typingEl = null; }
}

function setInput(on) {
  $('#cmd').disabled = !on;
  $('#sendBtn').disabled = !on;
  $('#btnBattle').disabled = !on;
  $('#btnCompanion').disabled = !on;
  $('#onboardingApi').disabled = !on;
  $('#replayOnboarding').disabled = !on;
  $('#look').hidden = !on;
}

function doCmd(text) {
  text = String(text || '').trim();
  if (!text) return;
  if (!S.inGame) {
    if (!S.user) $('#landing').classList.remove('hidden');
    return;
  }
  if (S.quickSuggest.length) {
    S.quickSuggest = [];
    S.quickSuggestAt = 0;
    renderQuick();
  }
  log('you', '› ' + text);
  send({ t: 'cmd', text });
  if (S.history[S.history.length - 1] !== text) S.history.push(text);
  if (S.history.length > 60) S.history.shift();
  S.hIdx = -1;
}

function requestRoute(target) {
  if (!S.inGame || !target) return;
  send({ t: 'cmd', text: '估程 ' + target });
}

$('#cmdForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#cmd').value;
  $('#cmd').value = '';
  doCmd(v);
});

$('#cmd').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowUp' && S.history.length) {
    e.preventDefault();
    S.hIdx = S.hIdx < 0 ? S.history.length - 1 : Math.max(0, S.hIdx - 1);
    $('#cmd').value = S.history[S.hIdx];
  } else if (e.key === 'ArrowDown' && S.hIdx >= 0) {
    e.preventDefault();
    S.hIdx++;
    if (S.hIdx >= S.history.length) { S.hIdx = -1; $('#cmd').value = ''; }
    else $('#cmd').value = S.history[S.hIdx];
  }
});

function prefill(t) {
  if (isMobileLayout() && document.body.dataset.screen !== 'journey') switchTab('journey');
  $('#cmd').value = t;
  $('#cmd').focus();
}

// ------------------------------------------------------------------ formatting helpers
const TYPE_NAME = { capital: '王都', city: '城市', town: '镇子', castle: '城堡', village: '村庄', monastery: '修道院', ruin: '废墟' };
const SLOT_LIST = [['weapon', '武器'], ['armor', '护甲'], ['helmet', '头盔'], ['shield', '盾牌'], ['cloak', '披风'], ['mount', '坐骑'], ['relic', '遗物']];

function fmtMoney(v) {
  const c = Math.round((+v || 0) * 100);
  const g = Math.floor(c / 10000);
  const si = Math.floor((c % 10000) / 100);
  const cu = c % 100;
  return (g ? g + '金' : '') + (si ? si + '银' : '') + (cu ? cu + '铜' : '') || '0铜';
}

function bar(v, color) {
  return `<div class="bar"><i style="width:${Math.max(0, Math.min(100, v))}%;background:${color}"></i></div>`;
}

// Hunger and fatigue measure depletion. Like HP, a full meter means good condition.
function remainingBar(depletion, color) {
  return bar(100 - depletion, color);
}

function dirText(x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (!dx && !dy) return '本地';
  const angle = Math.atan2(dy, dx) * 180 / Math.PI;
  const dirs = ['东', '东南', '南', '西南', '西', '西北', '北', '东北'];
  return dirs[(Math.round(angle / 45) + 8) % 8];
}

function hasDeliverable(p) {
  if (!p || p.sid == null) return false;
  if (p.partyInfo?.active?.ready && p.partyInfo?.isLeader) return true;
  if ((p.contracts || []).some((c) => c.where === p.place)) return true;
  return false;
}

// ------------------------------------------------------------------ scene & vitals
function renderScene() {
  const p = S.me;
  const scene = $('#scene');
  if (!p) {
    scene.dataset.kind = 'town';
    $('#place').textContent = '列国风云';
    $('#region').textContent = S.overview ? `${S.overview.time} · 旁观天下` : '旁观天下';
    return;
  }
  const st = p.sid != null && S.map ? S.map.settlements[p.sid] : null;
  scene.dataset.kind = st?.type === 'ruin' ? 'ruin' : p.sid != null ? 'town' : 'wild';
  $('#place').textContent = p.place;
  const sub = [
    p.faction ? `${p.faction}${st ? ' · ' + (TYPE_NAME[st.type] || '') : ''}` : '荒野',
    `(${p.x}, ${p.y})`,
    p.weather,
  ].filter(Boolean).join(' · ');
  $('#region').textContent = sub;
}

function renderVitals() {
  const el = $('#vitals');
  const p = S.me;
  if (!p || !S.inGame) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  const mh = p.maxHp || 100;
  const hpPct = Math.round((p.hp / mh) * 100);
  const hpColor = hpPct > 50 ? 'var(--green)' : hpPct > 25 ? 'var(--amber)' : 'var(--red)';
  const hungColor = p.hunger >= 85 ? 'var(--red)' : p.hunger >= 60 ? 'var(--amber)' : 'var(--teal)';
  const fatColor = p.fatigue >= 85 ? 'var(--red)' : p.fatigue >= 60 ? 'var(--amber)' : 'var(--sky)';
  const tags = [];
  if (p.dead) tags.push({ cls: 'warn', text: '已故' });
  if (p.sick) tags.push({ cls: 'sick', text: typeof p.sick === 'string' ? p.sick : '染疫' });
  if (p.partyInfo?.leader) tags.push({ cls: 'title', text: `队伍 ${p.partyInfo.members.length}/${p.partyInfo.limit}` });
  if (p.service) tags.push({ cls: 'title', text: `服役 · ${p.service.rank}` });
  if (p.escort) tags.push({ cls: 'buff', text: '护送商队' });
  if (p.busy) tags.push({ cls: 'buff', text: `${p.busy.kind} (${p.busy.left}h)` });
  for (const b of (p.buffs || []).slice(0, 4)) {
    const cls = b.startsWith('通缉') || b.startsWith('异端') ? 'warn' : b.includes('残魂') || b.startsWith('契书') ? 'fortune' : 'buff';
    tags.push({ cls, text: b });
  }
  const sig = `${p.hp}/${mh}|${p.hunger}|${p.fatigue}|${p.goldText}|${p.load}/${p.cap}|${tags.map((t) => t.text).join(',')}`;
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;

  el.innerHTML =
    `<div class="v-grid">` +
      `<div class="v-meter"><div class="v-head"><span class="v-lbl">生命</span><span class="v-val">${p.hp}/${mh}</span></div>${bar(hpPct, hpColor)}</div>` +
      `<div class="v-meter"><div class="v-head"><span class="v-lbl">饱食</span><span class="v-val">${esc(p.hungerText)}</span></div>${remainingBar(p.hunger, hungColor)}</div>` +
      `<div class="v-meter"><div class="v-head"><span class="v-lbl">精力</span><span class="v-val">${esc(p.fatigueText)}</span></div>${remainingBar(p.fatigue, fatColor)}</div>` +
      `<div class="v-stat"><span class="v-lbl">钱囊</span><span class="v-val">${esc(p.goldText || fmtMoney(p.gold))}</span></div>` +
      `<div class="v-stat"><span class="v-lbl">负重</span><span class="v-val${p.load > p.cap ? ' over' : ''}">${p.load}/${p.cap}</span></div>` +
    `</div>` +
    (tags.length ? `<div class="v-tags">${tags.map((t) => `<span class="tag ${t.cls}">${esc(t.text)}</span>`).join('')}</div>` : '');
}

// ------------------------------------------------------------------ prompt bar, encounter & quick actions
function routeGoTarget(r) {
  if (!r) return '';
  if (r.friendName) return `@${r.x},${r.y}`;
  return r.dest && !r.dest.startsWith('(') ? r.dest : `@${r.x},${r.y}`;
}

function renderPrompts() {
  const p = S.me;
  const el = $('#promptBar');
  if (!p) {
    el.classList.add('hidden');
    el.dataset.sig = '';
    return;
  }
  const cards = [];
  const pi = p.partyInfo;

  if (pi?.invite) {
    const inv = pi.invite;
    cards.push({
      key: `inv:${inv.from}:${inv.request}`,
      html: `<div class="p-card"><div class="pt"><b>${esc(inv.from)}</b>（${esc(inv.bg)} · ${esc(inv.place)}）${inv.request ? '申请加入你的队伍' : '邀请你组队同行'}</div>` +
        `<div class="pa"><button class="btn small primary" data-cmd="接受组队">接受组队</button><button class="btn small ghost" data-cmd="拒绝组队">拒绝组队</button></div></div>`,
    });
  }

  const rallyAct = pi?.actions?.find((a) => a.cmd === '会合');
  if (rallyAct) {
    cards.push({
      key: `rally:${pi.leader}`,
      html: `<div class="p-card"><div class="pt">你与队长 <b>${esc(pi.leader)}</b> 尚未在同一地点，会合后可一同行动与接取团队委托。</div>` +
        `<div class="pa"><button class="btn small primary" data-cmd="会合">前往会合</button></div></div>`,
    });
  }

  if (pi?.active) {
    const act = pi.active;
    cards.push({
      key: `pjob:${act.id}:${act.progress}:${act.action?.cmd || act.reason}`,
      html: `<div class="p-card"><div class="pt"><b>团队委托 · ${esc(act.title)}</b>　${esc(act.progress)}${!act.action && act.reason ? `（${esc(act.reason)}）` : ''}</div>` +
        `<div class="pa">${act.action ? `<button class="btn small primary" data-cmd="${esc(act.action.cmd)}">${esc(act.action.label)}</button>` : ''}<button class="btn small ghost" data-tab-jump="party">查看队伍</button></div></div>`,
    });
  }

  if (p.offer) {
    cards.push({
      key: `offer:${p.offer.from}:${p.offer.label}:${p.offer.price}`,
      html: `<div class="p-card"><div class="pt"><b>${esc(p.offer.from)}</b> 愿以 <b>${esc(p.offer.price)}</b> 出售 <b>${esc(p.offer.label)}</b></div>` +
        `<div class="pa"><button class="btn small primary" data-cmd="成交">成交</button><button class="btn small ghost" data-cmd="拒绝">拒绝</button></div></div>`,
    });
  }

  if (p.guildInvite) {
    cards.push({
      key: `guild:${p.guildInvite.name}:${p.guildInvite.from}`,
      html: `<div class="p-card"><div class="pt"><b>${esc(p.guildInvite.from)}</b> 邀请你加入结社【<b>${esc(p.guildInvite.name)}</b>】</div>` +
        `<div class="pa"><button class="btn small primary" data-cmd="结社 加入">应允加入</button></div></div>`,
    });
  }

  if (p.estate?.claims > 0 && p.sid != null) {
    cards.push({
      key: `claims:${p.estate.claims}`,
      html: `<div class="p-card"><div class="pt">商栈有 <b>${p.estate.claims}</b> 笔待领取款物。</div>` +
        `<div class="pa"><button class="btn small primary" data-cmd="领取">立即领取</button></div></div>`,
    });
  }

  if (S.routePreview && !S.routePreview.error && isMobileLayout() && document.body.dataset.screen === 'journey') {
    const r = S.routePreview;
    cards.push({
      key: `mroute:${r.dest}:${r.steps}:${r.danger}:${portalButton(r.sid)}`,
      html: `<div class="p-card${r.danger ? ' warn' : ''}"><div class="pt"><b>前往 ${esc(r.dest)}</b> · ${r.steps} 里格 · 饥饿 +${r.hunger} · 疲劳 +${r.fatigue} · 口粮 ${r.rations} 份${r.danger ? '（缺粮扣血！）' : ''}</div>` +
        `<div class="pa"><button class="btn small primary" data-go-route="1">立即出发</button>${portalButton(r.sid)}<button class="btn small ghost" data-cancel-route="1">取消</button></div></div>`,
    });
  }

  const sig = cards.map((c) => c.key).join('|');
  if (!cards.length) {
    el.classList.add('hidden');
    el.dataset.sig = '';
    el.innerHTML = '';
    return;
  }
  el.classList.remove('hidden');
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  el.innerHTML = cards.map((c) => c.html).join('');
}

function renderEnc() {
  const e = S.me && S.me.enc;
  const d = S.me && S.me.delve;
  const el = $('#enc');
  $('#btnBattle').classList.toggle('alert', !!e || battle.inProgress());

  if (!e && !d) {
    el.classList.add('hidden');
    el.classList.remove('delve');
    el.dataset.sig = '';
    return;
  }
  el.classList.remove('hidden');

  if (e) {
    el.classList.remove('delve');
    const sig = `enc:${e.enemy}:${e.text}:${(e.opts || []).join(',')}:${e.leader}`;
    if (el.dataset.sig === sig) return;
    el.dataset.sig = sig;
    const optHtml = e.opts && e.opts.length
      ? e.opts.map((o) => `<button class="btn${o === '战斗' ? ' danger' : ''}" data-cmd="${esc(o)}">${esc(o)}</button>`).join('')
      : `<span class="dim">由队长 <b>${esc(e.leader || '队长')}</b> 决定如何应对…</span>`;
    el.innerHTML =
      `<div class="eh"><span>遭遇 · ${esc(e.enemy || '来敌')}</span></div>` +
      `<div class="t">${esc(e.text)}</div>` +
      `<div class="e-acts">${optHtml}<button class="btn primary" data-open-battle="1" data-icon="swords">打开战斗页</button></div>`;
    hydrateIcons(el);
    return;
  }

  el.classList.add('delve');
  const sig = `delve:${d.place}:${d.depth}/${d.max}:${d.room}:${d.lock}:${(d.opts || []).join(',')}:${d.gold}:${d.relics}`;
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  const pips = Array.from({ length: d.max }, (_, i) => `<i class="${i < d.depth - 1 ? 'done' : i === d.depth - 1 ? 'cur' : ''}"></i>`).join('');
  const loot = `${esc(d.gold)}${d.relics ? ` · 古物${d.relics}件` : ''}${d.items && d.items.length ? ` · ${d.items.map(esc).join('、')}` : ''}`;
  el.innerHTML =
    `<div class="dh"><b>${esc(d.place)} · 第 ${d.depth}/${d.max} 层 · ${esc(d.room)}</b><span class="pips">${pips}</span></div>` +
    `<div class="t">${esc(d.text)}</div>` +
    `<div class="dim" style="margin:2px 0 10px">照明：${esc(d.light)}　行囊：${loot}</div>` +
    (d.lock
      ? '<div class="e-acts"><span class="dim">刀光剑影之中……</span><button class="btn primary" data-open-battle="1" data-icon="swords">打开战斗页</button></div>'
      : `<div class="e-acts">${d.opts.map((o) => `<button class="btn${o === '撤离' ? ' ghost' : ' accent'}" data-cmd="${o === '撤离' ? '撤离' : '探索 ' + esc(o)}">${esc(o)}</button>`).join('')}</div>`);
  hydrateIcons(el);
}

function renderQuick() {
  const p = S.me;
  const el = $('#quick');
  if (!p) {
    el.innerHTML = '';
    el.dataset.key = '';
    return;
  }
  const st = p.sid != null && S.map ? S.map.settlements[p.sid] : null;
  const btns = [];
  const addCmd = (label, cmd, cls = '') => btns.push({ label, cmd, cls });
  const addTab = (label, tab, cls = '') => btns.push({ label, tab, cls });

  if (p.dead) {
    addCmd('家谱', '家谱');
    addCmd('史书', '史书');
    addCmd('帮助', '帮助');
  } else if (p.delve) {
    addCmd('撤离遗迹', '撤离', 'accent');
    addCmd('状态', '状态');
    addCmd('背包', '背包');
    addCmd('用药', '用药');
    addCmd('吃', '吃');
  } else if (p.service) {
    addCmd('军务', '军务', 'accent');
    addCmd('环顾', '看');
    addCmd('休息', '休息');
    addCmd('吃', '吃');
    addCmd('用药', '用药');
    addCmd('打听', '打听');
    addCmd('退伍', '退伍', 'ghost');
  } else if (p.busy) {
    addCmd(`停下（${p.busy.kind}）`, '停', 'primary');
    addCmd('环顾', '看');
    addCmd('状态', '状态');
    addCmd('背包', '背包');
    addCmd('打听', '打听');
  } else {
    if (p.travel && p.travel.left > 0) {
      addCmd(`继续赶路（剩余 ${p.travel.left} 里格）`, '继续赶路', 'primary');
      addCmd('取消行程', '停', 'ghost');
    }
    if (st && st.type === 'ruin') {
      addCmd('深入古墓', '探索', 'primary');
      addCmd('环顾', '看');
      addCmd('骨卜宝气', '占卜');
      addCmd('搜索', '搜索');
      addCmd('扎营休息', '休息');
      addCmd('吃', '吃');
      if (p.hp < p.maxHp || p.sick) addCmd('用药', '用药', 'accent');
    } else if (st) {
      addCmd('环顾', '看');
      addCmd('市场', '市场', 'accent');
      addCmd('店铺', '商店', 'accent');
      addCmd('休息', '休息');
      addCmd('干活', '打工');
      addCmd('打听', '打听');
      addTab('团队委托', 'jobs');
      addCmd('个人委托', '委托');
      addCmd('制作', '制作');
      if (p.here?.hasInn) addCmd('酒馆骰戏', '赌骰');
      if (p.here?.hasChurch) addCmd('教会祈祷', '祈祷');
      if (p.ruinHere) addCmd('探索遗迹', '探索', 'accent');
      if (p.here?.tourney) addCmd('下场比武', '比武', 'primary');
      if (hasDeliverable(p)) addCmd('交付委托', '交付', 'primary');
      if (p.estate?.claims > 0) addCmd('领取款物', '领取', 'accent');
      if (p.hp < p.maxHp || p.sick) addCmd('用药', '用药', 'accent');
      addCmd('吃', '吃');
    } else {
      addCmd('环顾', '看');
      if ((p.tmaps || []).some((t) => t.nearHere)) addCmd('立即挖宝', '挖宝', 'primary');
      addCmd('打猎', '打猎');
      addCmd('采集', '采集');
      addCmd('搜索', '搜索');
      addCmd('扎营休息', '休息');
      addCmd('吃', '吃');
      if (p.hp < p.maxHp || p.sick) addCmd('用药', '用药', 'accent');
      addCmd('制作', '制作');
      addCmd('占卜', '占卜');
    }
  }

  if (p.portalCosts && !p.dead && !p.enc && !p.delve) addTab('传送法阵', 'portals');
  const finalBtns = mergeQuickSuggestions(btns, S.quickSuggest, p);
  const key = finalBtns.map((b) => `${b.label}:${b.cmd || ''}:${b.fill || ''}:${b.tab || ''}:${b.cls}:${b.highlighted ? 1 : 0}:${b.temp ? 1 : 0}`).join('|');
  if (el.dataset.key === key) return;
  const logPinned = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 90;
  el.dataset.key = key;
  el.innerHTML = finalBtns.map((b) => {
    const cls = ['btn', b.cls, b.highlighted ? 'ctx-hi' : '', b.temp ? 'ctx-temp' : ''].filter(Boolean).join(' ');
    const actionAttr = b.tab
      ? `data-tab-jump="${esc(b.tab)}"`
      : b.fill
        ? `data-fill="${esc(b.fill)}"`
        : `data-cmd="${esc(b.cmd)}"`;
    const metaAttr = (b.highlighted ? ' data-quick-hi="1"' : '')
      + (b.temp ? ' data-quick-temp="1" title="根据当前对话/提示临时添加"' : (b.highlighted ? ' title="当前对话/提示推荐操作"' : ''));
    return `<button type="button" class="${cls}" ${actionAttr}${metaAttr}>${esc(b.label)}</button>`;
  }).join('');

  if (el.querySelector('.ctx-hi') && el.scrollHeight > el.clientHeight + 2) {
    el.scrollTop = 0;
  }
  if (logPinned) {
    logEl.scrollTop = logEl.scrollHeight;
    lastEntryBtn.hidden = true;
  }
}

// ------------------------------------------------------------------ market & shop catalog modal (#sheet)
const sheet = $('#sheet');
$('#closeSheet').addEventListener('click', () => sheet.close());
sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });

function openCatalogSheet() {
  renderCatalogSheet();
  if (!sheet.open) {
    try { sheet.showModal(); } catch { sheet.setAttribute('open', ''); }
  }
}

function renderCatalogSheet() {
  const m = S.catalog;
  if (!m) return;
  const p = S.me;
  const placeName = (p && p.sid === m.sid) ? p.place : (S.map?.settlements?.[m.sid]?.name || '本地');
  const isMarket = m.kind === 'market';
  $('#sheetTitle').textContent = `${placeName} · ${isMarket ? '市场行情' : '铁匠铺与店铺'}`;

  const haveByGoodName = {};
  if (p?.goods) {
    for (const g of p.goods) haveByGoodName[g.name] = g.count;
  }

  let html = '';
  if (p) {
    html += `<div class="sheet-summary">` +
      `<span>钱囊：<b style="color:var(--gold2)">${esc(p.goldText || fmtMoney(p.gold))}</b></span>` +
      `<span>负重：<b style="${p.load > p.cap ? 'color:var(--red)' : 'color:var(--text)'}">${p.load}/${p.cap}</b></span>` +
      `<button class="btn small ghost" data-cmd="${isMarket ? '市场' : '商店'}">刷新货单</button>` +
      `</div>`;
  }

  if (isMarket) {
    for (const row of m.rows || []) {
      const have = p ? (haveByGoodName[row.name] ?? 0) : (row.have || 0);
      html += `<div class="sheet-row">` +
        `<div class="sheet-info">` +
          `<div class="sheet-name">${esc(row.name)}${have > 0 ? `<span class="tag ok">持有 ${have}</span>` : ''}</div>` +
          `<div class="sheet-meta">买入 <b style="color:var(--gold2)">${esc(row.buy)}</b> · 卖出 <b>${esc(row.sell)}</b> · 镇存 ${row.stock}</div>` +
        `</div>` +
        `<div class="sheet-acts">` +
          `<button class="btn small primary" data-cmd="买 ${esc(row.name)} 1"${row.stock < 1 ? ' disabled' : ''}>买1</button>` +
          `<button class="btn small" data-cmd="买 ${esc(row.name)} 5"${row.stock < 1 ? ' disabled' : ''}>买5</button>` +
          `<button class="btn small" data-cmd="卖 ${esc(row.name)} 1"${have < 1 ? ' disabled' : ''}>卖1</button>` +
          `<button class="btn small ghost" data-cmd="卖 ${esc(row.name)} ${have}"${have < 1 ? ' disabled' : ''}>全卖</button>` +
        `</div></div>`;
    }
    if (p?.relics?.length) {
      html += `<div class="sec">随身古物（可出售给城中商人）</div>`;
      for (const r of p.relics) {
        html += `<div class="sheet-row"><div class="sheet-info"><div class="sheet-name">${esc(r.name)}</div>` +
          `<div class="sheet-meta">估价约 ${fmtMoney(r.value)}</div></div>` +
          `<div class="sheet-acts"><button class="btn small primary" data-cmd="卖 ${esc(r.name)}">出售</button></div></div>`;
      }
    }
  } else {
    let lastSlot = '';
    for (const row of m.rows || []) {
      if (row.slot && row.slot !== lastSlot) {
        lastSlot = row.slot;
        html += `<div class="sec">${esc(lastSlot)}</div>`;
      }
      html += `<div class="sheet-row">` +
        `<div class="sheet-info">` +
          `<div class="sheet-name">${esc(row.name)}<span class="card-reward">${esc(row.buy)}</span></div>` +
          (row.desc ? `<div class="sheet-meta">${esc(row.desc)}</div>` : '') +
        `</div>` +
        `<div class="sheet-acts"><button class="btn small primary" data-cmd="买 ${esc(row.name)}">购买</button></div>` +
        `</div>`;
    }
  }

  $('#sheetBody').innerHTML = html || '<div class="dim">暂无商品。</div>';
}

// ------------------------------------------------------------------ right panels: Me, Here, Party, Jobs, Routes, World, Guide
function renderMe() {
  const p = S.me;
  if (!p) return;
  const el = $('#tab-me');
  const sk = p.skills || {};
  let h = '';
  const buffTags = (p.buffs || []).map((b) => `<span class="tag ${b.startsWith('通缉') || b.startsWith('异端') ? 'warn' : b.includes('残魂') || b.startsWith('契书') ? 'fortune' : 'buff'}">${esc(b)}</span>`).join('');
  h += `<div class="row"><b style="color:var(--gold2);font-family:var(--serif);font-size:20px">${esc(p.name)}${p.title ? ` <span class="tag title">${esc(p.title)}</span>` : ''}</b><span class="dim">${esc(p.race || '')} · ${esc(p.bg)}</span></div>`;
  h += `<div class="row" style="margin-top:4px"><span class="dim">${p.age ?? '?'}岁 · 家族第 ${p.gen || 1} 代${p.feud ? ' · 家仇：' + esc(p.feud) : ''}</span>${p.sick ? `<span class="tag sick">${esc(typeof p.sick === 'string' ? p.sick : '染疫')}</span>` : ''}</div>`;
  if (buffTags) h += `<div class="v-tags" style="margin-top:6px">${buffTags}</div>`;
  if (p.dead) h += `<div class="banner blight-box"><b>已故</b>：这位冒险者已经长眠，请为家族选择继承人。</div>`;

  const mh = p.maxHp || 100;
  const hpPct = (p.hp / mh) * 100;
  h += `<div class="sec">身体与行囊</div>`;
  h += `<div class="row"><span>生命</span><span class="num">${p.hp}/${mh}</span></div>${bar(hpPct, hpPct > 50 ? 'var(--green)' : hpPct > 25 ? 'var(--amber)' : 'var(--red)')}`;
  h += `<div class="row" style="margin-top:6px"><span>饱食</span><span>${esc(p.hungerText)}</span></div>${remainingBar(p.hunger, p.hunger >= 80 ? 'var(--red)' : 'var(--amber)')}`;
  h += `<div class="row" style="margin-top:6px"><span>精力</span><span>${esc(p.fatigueText)}</span></div>${remainingBar(p.fatigue, p.fatigue >= 80 ? 'var(--red)' : 'var(--sky)')}`;
  h += `<div class="row" style="margin-top:8px"><span>钱囊</span><b class="num" style="color:var(--gold2)">${esc(p.goldText || fmtMoney(p.gold))}</b></div>`;
  h += `<div class="row"><span>负重 <b class="num">${p.load}/${p.cap}</b></span><span class="dim num">战力 ${p.power ?? '—'} · 护甲 ${p.armor ?? 0}</span></div>`;

  h += `<div class="sec">技艺</div><div class="skill-grid">` +
    `<div class="skill-box"><span>武艺</span><b>${sk.combat ?? 0}</b></div>` +
    `<div class="skill-box"><span>商贸</span><b>${sk.trade ?? 0}</b></div>` +
    `<div class="skill-box"><span>口才</span><b>${sk.speech ?? 0}</b></div>` +
    `<div class="skill-box"><span>野外</span><b>${sk.survival ?? 0}</b></div></div>`;

  if (p.busy) h += `<div class="sec">正在进行</div><div class="row"><span>${esc(p.busy.kind)}（还剩约 ${p.busy.left} 小时）</span><span class="chip act" data-cmd="停">停下</span></div>`;
  if (p.travel) h += `<div class="sec">未完行程</div><div class="row"><span>前往 ${esc(p.travel.dest)}，剩余 ${p.travel.left} 里格</span><span><span class="chip act" data-cmd="继续赶路">继续赶路</span><span class="chip" data-cmd="停">取消</span></span></div>`;

  if (p.service) {
    const v = p.service;
    const pct = v.next ? Math.round(((v.merit - v.prev) / Math.max(1, v.next - v.prev)) * 100) : 100;
    h += `<div class="sec">军务 · ${esc(v.faction)}${esc(v.kind)}</div><div class="row"><span>${esc(v.rank)}</span><span class="num">军功 ${v.merit}${v.next ? ' / ' + v.next : ''}</span></div>${bar(pct, 'var(--gold)')}`;
    h += `<div class="dim" style="margin:4px 0">${esc(v.status)} · 军饷 ${fmtMoney(v.pay)}/天 · 已服役 ${v.days} 天</div><div><span class="chip" data-cmd="军务">军情</span><span class="chip" data-cmd="退伍">退伍</span></div>`;
  }

  if (p.equip) {
    h += `<div class="sec">披挂装备</div><div class="eq-grid">`;
    for (const [sl, label] of SLOT_LIST) {
      const eq = p.equip[sl];
      h += eq
        ? `<div class="eq-item" title="${esc(eq.desc)}"><span><span class="sl">${label}</span>${esc(eq.name)}</span><span class="chip" style="min-height:28px;margin:0;padding:2px 8px" data-cmd="卸下 ${esc(eq.name)}">卸</span></div>`
        : `<div class="eq-item"><span class="dim"><span class="sl">${label}</span>空</span></div>`;
    }
    h += `</div>`;
  }

  const hasBag = (p.goods && p.goods.length) || (p.items && p.items.length) || (p.relics && p.relics.length);
  h += `<div class="sec"><span>行囊物资</span><span class="chip" style="margin:0" data-cmd="制作">制作 / 锻造</span></div>`;
  if (!hasBag) h += `<div class="dim">行囊空空。</div>`;
  else {
    if (p.items && p.items.length) {
      h += `<div>` + p.items.map((it) => {
        if (it.slot) return `<span class="chip act" data-cmd="装备 ${esc(it.name)}">${esc(it.name)}${it.count > 1 ? '×' + it.count : ''} · 装备</span>`;
        if (it.usable) return `<span class="chip act" data-cmd="使用 ${esc(it.name)}">${esc(it.name)}${it.count > 1 ? '×' + it.count : ''} · 使用</span>`;
        return `<span class="chip">${esc(it.name)}${it.count > 1 ? '×' + it.count : ''}</span>`;
      }).join('') + `</div>`;
    }
    if (p.goods && p.goods.length) {
      h += `<div>` + p.goods.map((g) => g.food
        ? `<span class="chip" title="点击食用" data-cmd="吃 ${esc(g.name)}">${esc(g.name)}×${g.count} · 吃</span>`
        : g.key === 'ale' ? `<span class="chip" title="点击饮用壮胆" data-cmd="喝酒">${esc(g.name)}×${g.count} · 饮</span>`
        : `<span class="chip" data-fill="卖 ${esc(g.name)} ">${esc(g.name)}×${g.count}</span>`).join('') + `</div>`;
    }
    if (p.relics && p.relics.length) {
      h += `<div style="margin-top:4px"><span class="dim">古物：</span>` + p.relics.map((r) => `<span class="chip act" title="在有商人的城镇出售" data-cmd="卖 ${esc(r.name)}">${esc(r.name)}</span>`).join('') + `</div>`;
    }
  }

  const est = p.estate || {};
  h += `<div class="sec">家业与结社</div>`;
  if (est.claims > 0) h += `<div>待领款物 ${est.claims} 笔 <span class="chip act" data-cmd="领取">领取</span></div>`;
  if (est.fief) h += `<div>世袭封邑：<b>${esc(est.fief.name)}</b>（税银 ${fmtMoney(est.fief.vault)}） <span class="chip" data-cmd="封邑">治理</span></div>`;
  h += `<div>家族私产：${(est.list || []).length ? est.list.map((e) => esc(e.place)).join('、') : '尚无'} <span class="chip" data-cmd="产业">产业 / 库房</span></div>`;
  if (p.guild) h += `<div>结社：【<b>${esc(p.guild.name)}</b>】威名 ${p.guild.fame} · ${p.guild.members} 人 <span class="chip" data-cmd="结社">详情</span><span class="chip" data-fill="社聊 ">社聊…</span></div>`;
  else h += `<div>结社：未加入 <span class="chip" data-cmd="结社">查看 / 创立</span></div>`;

  if (p.soul || p.sys || (p.tmaps && p.tmaps.length)) {
    h += `<div class="sec">奇遇与宿命</div>`;
    if (p.soul) {
      h += `<div class="banner fortune-box"><div class="row"><b>魂 · ${esc(p.soul.name)}</b><span class="dim">余 ${p.soul.daysLeft} 天</span></div>` +
        `<div class="dim">${esc(p.soul.desc)}</div>` +
        `<div style="margin-top:6px"><span class="chip act" data-fill="问魂 ">问魂…</span><span class="chip" data-cmd="问魂">详情</span></div></div>`;
    }
    if (p.sys) {
      const sp = Math.round((p.sys.done / Math.max(1, p.sys.goal)) * 100);
      h += `<div class="banner fortune-box"><div class="row"><b>命运契书</b><span>${p.sys.done}/${p.sys.goal} · 逾期 ${p.sys.fails}/3</span></div>` +
        bar(sp, 'var(--gold)') +
        `<div style="margin-top:6px">${esc(p.sys.text)} <span class="dim">(${p.sys.n}/${p.sys.need} · 余 ${p.sys.daysLeft} 天 · 赏 ${esc(p.sys.reward)})</span></div>` +
        `<div style="margin-top:6px"><span class="chip" data-cmd="系统">详情</span><span class="chip" data-cmd="系统 放弃">放弃契书</span></div></div>`;
    }
    if (p.tmaps && p.tmaps.length) {
      for (const tm of p.tmaps) {
        h += `<div class="banner"><div class="row"><b>${esc(tm.name)}</b><span class="dim">${tm.tier}阶 · (${tm.cx},${tm.cy})</span></div>` +
          `<div class="dim">${esc(tm.clue)}</div>` +
          `<div style="margin-top:6px">${tm.nearHere ? `<span class="chip act" data-cmd="挖宝">就在附近 · 立即挖宝</span>` : `<span class="chip act" data-route="${tm.cx},${tm.cy}">估程前往</span>`}<span class="chip" data-cmd="藏宝图">宝图详情</span></div></div>`;
      }
    }
  }

  if (el.dataset.html !== h) {
    el.dataset.html = h;
    el.innerHTML = h;
  }
}

function renderHere() {
  const p = S.me;
  if (!p) return;
  const el = $('#tab-here');
  const st = p.sid != null && S.map ? S.map.settlements[p.sid] : null;
  let h = `<div style="font-family:var(--serif);font-size:20px;font-weight:700;color:var(--gold2)">${esc(p.place)}</div>` +
    `<div class="dim">${p.faction ? '属于 ' + esc(p.faction) : '荒野'} · 坐标 (${p.x}, ${p.y}) · ${esc(p.time)} · ${esc(p.weather)}</div>`;

  if (p.here.tourney) h += `<div class="banner fest"><b>比武大会正在举行！</b> 连胜三轮夺取重赏 <span class="chip act" data-cmd="比武">下场比武</span></div>`;
  if (p.here.fair) h += `<div class="banner fest"><b>免税大集开办中！</b> 行商买卖大幅减免行税 <span class="chip act" data-cmd="市场">进入市场</span></div>`;

  if (p.here.npcs.length) {
    h += `<div class="sec">本地人物（点击交谈）</div><div>` +
      p.here.npcs.map((n) => `<span class="chip" data-fill="交谈 ${esc(n.name)} ">${esc(n.title)}${esc(n.name)}</span>`).join('') +
      `</div>`;
  }

  if (p.here.players.length) {
    h += `<div class="sec"><span>同地冒险者（${p.here.players.length} 人）</span><span class="chip" style="margin:0" data-fill="说 ">对大家说…</span></div>`;
    h += p.here.players.map((n) => `<div class="card-item"><div class="row"><b>${esc(n)}</b></div><div class="card-acts">` +
      `<button class="btn small" data-cmd="邀请组队 ${esc(n)}">邀请组队</button>` +
      `<button class="btn small" data-cmd="跟随 ${esc(n)}">申请加入</button>` +
      `<button class="btn small ghost" data-fill="密 ${esc(n)} ">密聊</button>` +
      `<button class="btn small ghost" data-fill="给 ${esc(n)} ">给予</button>` +
      `<button class="btn small ghost" data-fill="交易 ${esc(n)} ">交易</button>` +
      (p.sid == null ? `<button class="btn small danger" data-cmd="打劫 ${esc(n)}">打劫</button>` : '') +
      `</div></div>`).join('');
  } else {
    h += `<div class="sec">同地冒险者</div><div class="dim">这里暂时没有其他冒险者。</div>`;
  }

  if (p.sid != null && st && st.type !== 'ruin') {
    const big = ['town', 'city', 'capital'].includes(st.type);
    const recruit = ['town', 'city', 'castle', 'capital'].includes(st.type) && !p.service;
    const acts = [
      ['市场行情', '市场'], ['铁匠店铺', '商店'], ['制作锻造', '制作'], ['个人委托', '委托'],
      ...(big ? [['发布委托', '发布']] : []),
      ['产业库房', '产业'], ['拜见领主', '拜见'], ['打听传闻', '打听'],
      [`留言板${p.here.notes ? '(' + p.here.notes + ')' : ''}`, '留言'],
      ...(p.here.hasInn ? [['酒馆赌骰', '赌骰'], ['喝麦酒', '喝酒'], ['听吟游诗人', '听曲']] : []),
      ...(p.here.hasChurch ? [['教会祈祷', '祈祷'], ['施舍', '施舍']] : []),
      ['干活打工', '打工'], ['交付委托', '交付'], ['骨卜占卜', '占卜'],
      ...(p.estate?.claims ? [['领取款物', '领取']] : []),
      ...(recruit ? [['参军入伍', '参军']] : []),
    ];
    h += `<div class="sec">此地可做</div><div>` + acts.map(([label, cmd]) => `<span class="chip" data-cmd="${cmd}">${esc(label)}</span>`).join('') + `</div>`;
    if (p.estate?.here?.house) {
      h += `<div class="banner"><b>本地宅院库房</b> · 库银 ${fmtMoney(p.estate.here.gold)}<div style="margin-top:6px">` +
        `<span class="chip" data-fill="存入 ">存入…</span><span class="chip" data-fill="取出 ">取出…</span><span class="chip act" data-cmd="产业">查看库房</span></div></div>`;
    }
  } else if (st && st.type === 'ruin') {
    const torches = (p.items || []).find((i) => i.key === 'torch');
    h += `<div class="sec">古迹行动</div>` + (p.delve
      ? `<div class="dim">你正身处遗迹第 ${p.delve.depth}/${p.delve.max} 层。</div><div style="margin-top:6px"><span class="chip act" data-cmd="撤离">撤离遗迹</span></div>`
      : `<div class="dim">${torches ? `随身火把 ×${torches.count}` : '身上没有火把（摸黑检定 -3，可用木材“制作 火把”）'}</div><div style="margin-top:6px"><span class="chip act" data-cmd="探索">深入古墓</span><span class="chip" data-cmd="占卜">骨卜宝气</span><span class="chip" data-cmd="搜索">侦察四周</span><span class="chip" data-cmd="休息">露宿</span></div>`);
  } else {
    const canDig = (p.tmaps || []).some((t) => t.nearHere);
    h += `<div class="sec">荒野行动</div><div>` + (canDig ? `<span class="chip act" data-cmd="挖宝">挖宝</span>` : '') +
      ['打猎', '采集', '搜索', '占卜', '制作', '休息'].map((c) => `<span class="chip" data-cmd="${c}">${c}</span>`).join('') + `</div>`;
  }

  if (el.dataset.html !== h) {
    el.dataset.html = h;
    el.innerHTML = h;
  }
}

// Persistent shell for #tab-party so 2-second state updates NEVER wipe #partyChatInput!
let partyMounted = false;
function ensurePartyShell() {
  if (partyMounted) return;
  partyMounted = true;
  const root = $('#tab-party');
  root.innerHTML =
    `<div class="panel-switch" id="partySwitch" hidden>` +
      `<button id="showParty" aria-pressed="true">我的队伍</button>` +
      `<button id="showFriends" aria-pressed="false">好友</button></div>` +
    `<div id="friendBox" hidden>` +
      `<div id="friendList"></div>` +
      `<form id="friendForm" class="route-tools" autocomplete="off">` +
        `<input id="friendName" aria-label="在线角色名" placeholder="输入在线角色名" maxlength="24" required>` +
        `<button class="btn small" type="submit">加好友</button></form>` +
      `<div id="friendCandidates"></div></div>` +
    `<div id="partyBox">` +
    `<div id="partyInviteBox"></div>` +
    `<div id="partyRosterBox"></div>` +
    `<form id="partyChatForm" autocomplete="off" hidden>` +
      `<input id="partyChatInput" type="text" maxlength="200" placeholder="在队伍频道发言…" aria-label="队伍频道消息">` +
      `<button type="submit" class="btn small primary">发送</button>` +
    `</form>` +
    `<div id="partyActiveBox"></div>` +
    `<div id="partyCandidatesBox"></div></div>`;
  $('#showFriends').addEventListener('click', () => showFriends(true));
  $('#showParty').addEventListener('click', () => showFriends(false));
  $('#friendForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#friendName');
    const name = input.value.trim();
    if (!name) return;
    doCmd('加好友 ' + name);
    input.value = '';
  });
  $('#partyChatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('#partyChatInput');
    const txt = inp.value.trim();
    if (!txt) return;
    inp.value = '';
    doCmd('队聊 ' + txt);
    sideToast('已发送到队伍频道');
  });
}

function setIfChanged(el, html) {
  if (!el || el.dataset.html === html) return;
  el.dataset.html = html;
  el.innerHTML = html;
}

function showFriends(open) {
  $('#friendBox').hidden = !open;
  $('#partyBox').hidden = open;
  $('#showFriends').setAttribute('aria-pressed', String(open));
  $('#showParty').setAttribute('aria-pressed', String(!open));
  $('#panel').scrollTop = 0;
  renderParty();
}

function friendRequestButtons(name) {
  return `<button class="btn small primary" data-cmd="接受好友 ${esc(name)}">接受好友</button>` +
    `<button class="btn small ghost" data-cmd="拒绝好友 ${esc(name)}">拒绝</button>`;
}

function addFriendButton(name, info) {
  if (!info || info.list.some((f) => f.name === name)) return '';
  if (info.requests.some((r) => r.from === name)) return friendRequestButtons(name);
  if (info.pendingSent.includes(name)) return '<button class="btn small" disabled>已申请</button>';
  return `<button class="btn small" data-cmd="加好友 ${esc(name)}">加好友</button>`;
}

function renderFriends(info) {
  $('#partySwitch').hidden = !info;
  if (!info) {
    $('#friendBox').hidden = true;
    $('#partyBox').hidden = false;
    setIfChanged($('#friendList'), '');
    setIfChanged($('#friendCandidates'), '');
    return;
  }
  const pending = info.requests.length;
  const label = pending ? `好友 · ${pending} 条申请` : `好友 · ${info.onlineCount} 在线`;
  if ($('#showFriends').textContent !== label) $('#showFriends').textContent = label;
  if ($('#friendBox').hidden) return;
  let html = info.requests.map((r) =>
    `<div class="card-item highlight"><div class="card-title">${esc(r.from)} 申请加你为好友</div>` +
    `<div class="card-acts">${friendRequestButtons(r.from)}</div></div>`).join('');
  html += `<div class="sec">我的好友（${info.list.length}/${info.limit}）</div>` +
    `<div class="friend-note">好友可互相查看在线位置，免费传送到对方身边。队友不会随行。</div>`;
  if (S.me.teleportBlock) html += `<div class="card-reason">${esc(S.me.teleportBlock)}</div>`;
  for (const f of info.list) {
    const status = !f.online ? '离线' : f.inDelve ? '遗迹深处' : f.here ? '同地' : '在线';
    html += `<div class="card-item"><div class="card-head"><span class="card-title">${esc(f.name)}</span>` +
      `<div class="card-meta"><span class="tag">${esc(f.bg)}</span><span class="tag${f.online ? ' ok' : ''}">${status}</span></div></div>` +
      (f.online ? `<div class="card-desc">${esc(f.place)}${f.here ? '' : ` · 约 ${f.dist} 里格`}</div>` : '') +
      `<div class="card-acts">` +
      (f.canTeleport ? `<button class="btn small primary" data-cmd="传送好友 ${esc(f.name)}">免费传送</button>` : '') +
      `<button class="btn small ghost" data-cmd="删好友 ${esc(f.name)}">删除好友</button></div></div>`;
  }
  setIfChanged($('#friendList'), html + '<div class="sec">添加好友</div>');
  setIfChanged($('#friendCandidates'), info.onlineOthers.filter((m) => !info.requests.some((r) => r.from === m.name)).map((m) =>
    `<div class="row"><span>${esc(m.name)} <span class="dim">${esc(m.bg)}${m.here ? ' · 同地' : ''}</span></span>` +
    addFriendButton(m.name, info) + '</div>').join(''));
}

function renderParty() {
  ensurePartyShell();
  const p = S.me;
  renderFriends(p?.friendsInfo);
  const invBox = $('#partyInviteBox');
  const rosBox = $('#partyRosterBox');
  const chatForm = $('#partyChatForm');
  const actBox = $('#partyActiveBox');
  const candBox = $('#partyCandidatesBox');

  if (!p) {
    setIfChanged(invBox, '');
    setIfChanged(rosBox, '<div class="dim">登录后可与其他在线冒险者组队同行、共同迎战并承接团队委托。</div>');
    chatForm.hidden = true;
    setIfChanged(actBox, '');
    setIfChanged(candBox, '');
    return;
  }

  const info = p.partyInfo || { leader: null, isLeader: false, members: [], limit: 5, candidates: [], invite: null, active: null, actions: [] };

  // 1. Pending invitation
  let invHtml = '';
  if (info.invite) {
    const inv = info.invite;
    invHtml = `<div class="card-item highlight">` +
      `<div class="card-head"><span class="card-title">${inv.request ? '入队申请' : '组队邀请'}</span><span class="tag title">${esc(inv.bg)}</span></div>` +
      `<div class="card-desc"><b>${esc(inv.from)}</b>（位于 ${esc(inv.place)}）${inv.request ? '申请加入你的队伍。' : '邀请你组队同行，由对方担任队长。'}</div>` +
      `<div class="card-acts"><button class="btn small primary" data-cmd="接受组队">接受组队</button><button class="btn small ghost" data-cmd="拒绝组队">拒绝组队</button></div>` +
      `</div>`;
  }
  setIfChanged(invBox, invHtml);

  // 2. Current roster
  let rosHtml = '';
  if (info.members && info.members.length) {
    rosHtml += `<div class="sec"><span>当前队伍（${info.members.length}/${info.limit || 5}）</span><span class="tag title">${info.isLeader ? '你是队长' : '队长：' + esc(info.leader)}</span></div>`;
    for (const m of info.members) {
      const isCap = m.name === info.leader;
      const hpPct = m.online && m.maxHp ? Math.round((m.hp / m.maxHp) * 100) : 0;
      const hpColor = hpPct > 50 ? 'var(--green)' : hpPct > 25 ? 'var(--amber)' : 'var(--red)';
      rosHtml += `<div class="card-item${isCap ? ' highlight' : ''}">` +
        `<div class="card-head">` +
          `<div class="card-title">${isCap ? '★ ' : ''}${esc(m.name)}</div>` +
          `<div class="card-meta">` +
            `<span class="tag title">${esc(m.bg)}</span>` +
            `<span class="tag ${!m.online ? 'warn' : m.here ? 'ok' : ''}">${!m.online ? '离线' : m.here ? '同地' : '异地'}</span>` +
            (m.status && m.status !== '就绪' && m.online ? `<span class="tag">${esc(m.status)}</span>` : '') +
          `</div>` +
        `</div>` +
        `<div class="row"><span class="dim">位于：${esc(m.place)}</span><span class="num">${m.online && m.hp != null ? `生命 ${m.hp}/${m.maxHp}` : '离线保留进度'}</span></div>` +
        (m.online && m.maxHp ? bar(hpPct, hpColor) : '') +
        `</div>`;
    }
    if (info.actions && info.actions.length) {
      rosHtml += `<div class="card-acts" style="margin:8px 0">` + info.actions.map((a) => {
        const cls = a.cmd === '会合' ? ' primary' : a.cmd === '解散队伍' || a.cmd === '离队' ? ' ghost' : '';
        return `<button class="btn small${cls}" data-cmd="${esc(a.cmd)}">${esc(a.label)}</button>`;
      }).join('') + `</div>`;
    }
  } else {
    rosHtml = `<div class="sec">当前队伍</div><div class="banner">你目前独自一人。组队后同地自动跟随并肩作战，还可接取高额赏金的<b>团队委托</b>（按出身职业匹配）。</div>`;
  }
  setIfChanged(rosBox, rosHtml);

  // 3. Persistent party chat form (ONLY toggle hidden — never replace DOM!)
  chatForm.hidden = !info.leader;

  // 4. Active team commission
  let actHtml = '';
  if (info.active) {
    const a = info.active;
    actHtml = `<div class="sec">进行中的团队委托</div>` +
      `<div class="card-item highlight">` +
        `<div class="card-head"><span class="card-title">${esc(a.title)}</span><span class="card-reward">${esc(a.reward)}</span></div>` +
        `<div class="card-meta"><span class="tag title">${esc(a.requirement)}</span><span class="tag ok">${esc(a.progress)}</span></div>` +
        `<div class="card-desc">${esc(a.text)}</div>` +
        (a.action
          ? `<div class="card-acts"><button class="btn small primary" data-cmd="${esc(a.action.cmd)}">${esc(a.action.label)}</button></div>`
          : `<div class="card-reason">${esc(a.reason || '等待队友配合。')}</div>`) +
      `</div>`;
  } else if (info.leader) {
    actHtml = `<div class="card-acts" style="margin:6px 0"><button class="btn small accent" data-tab-jump="jobs">前往团队委托板</button></div>`;
  }
  setIfChanged(actBox, actHtml);

  // 5. Candidates list
  let candHtml = '';
  const cands = info.candidates || [];
  if (!p.partyInfo?.active && (!info.leader || info.isLeader)) {
    candHtml += `<div class="sec"><span>可组队的在线冒险者（${cands.length}）</span><span class="chip" style="margin:0" data-cmd="谁">刷新在线</span></div>`;
    if (!cands.length) {
      candHtml += `<div class="dim">暂无空闲的在线冒险者。${S.localAuth ? '可在新标签页选择另一本地存档（如旅人乙）后即刻联机组队。' : ''}</div>`;
    } else {
      candHtml += cands.map((c) => `<div class="card-item">` +
        `<div class="card-head"><span class="card-title">${esc(c.name)}</span><div class="card-meta"><span class="tag title">${esc(c.bg)}</span><span class="tag ${c.here ? 'ok' : ''}">${c.here ? '同地' : '异地'}</span></div></div>` +
        `<div class="card-acts">` +
          (c.invited
            ? `<button class="btn small" disabled>已发送邀请</button>`
            : `<button class="btn small primary" data-cmd="邀请组队 ${esc(c.name)}">邀请组队</button>` +
              (!info.leader ? `<button class="btn small" data-cmd="跟随 ${esc(c.name)}">申请加入</button>` : '')) +
          addFriendButton(c.name, p.friendsInfo) +
        `</div></div>`).join('');
    }
  }
  setIfChanged(candBox, candHtml);
}

function renderJobs() {
  const el = $('#tab-jobs');
  const p = S.me;
  if (!p) {
    setIfChanged(el, '<div class="dim">登录后可查看团队委托与本地告示板。</div>');
    return;
  }

  let h = '';
  const active = p.partyInfo?.active;
  if (active) {
    h += `<div class="sec">进行中的团队委托</div>` +
      `<div class="card-item highlight">` +
        `<div class="card-head"><span class="card-title">${esc(active.title)}</span><span class="card-reward">${esc(active.reward)}</span></div>` +
        `<div class="card-meta"><span class="tag title">${esc(active.requirement)}</span><span class="tag ok">${esc(active.progress)}</span></div>` +
        `<div class="card-desc">${esc(active.text)}</div>` +
        (active.action
          ? `<div class="card-acts"><button class="btn small primary" data-cmd="${esc(active.action.cmd)}">${esc(active.action.label)}</button></div>`
          : `<div class="card-reason">${esc(active.reason || '等待队伍就绪。')}</div>`) +
      `</div>`;
  }

  // Team Commissions board
  const pjobs = p.partyJobs || [];
  h += `<div class="sec"><span>团队委托板（限定人数与职业出身）</span><span class="chip" style="margin:0" data-tab-jump="party">管理队伍</span></div>`;
  if (!pjobs.length) {
    h += `<div class="dim">只有在有人烟的城镇中才能接取团队委托。</div>`;
  } else {
    for (const j of pjobs) {
      h += `<div class="card-item${j.canAccept ? ' highlight' : ' disabled-card'}">` +
        `<div class="card-head"><span class="card-title">${esc(j.title)}</span><span class="card-reward">${esc(j.reward)}</span></div>` +
        `<div class="card-meta"><span class="tag title">${esc(j.requirement)}</span></div>` +
        `<div class="card-desc">${esc(j.text)}</div>` +
        (j.canAccept
          ? `<div class="card-acts"><button class="btn small primary" data-cmd="${esc(j.cmd)}">接取团队委托</button></div>`
          : `<div class="card-reason">暂不可接：${esc(j.reason || '未满足条件')}</div><div class="card-acts"><button class="btn small" disabled>接取团队委托</button></div>`) +
      `</div>`;
    }
  }

  // Active Personal Contracts
  const myContracts = p.contracts || [];
  h += `<div class="sec"><span>已接个人委托（${myContracts.length}）</span>${hasDeliverable(p) ? '<span class="chip act" style="margin:0" data-cmd="交付">交付委托</span>' : ''}</div>`;
  if (!myContracts.length) {
    h += `<div class="dim">暂无已接个人委托。</div>`;
  } else {
    for (const c of myContracts) {
      h += `<div class="card-item">` +
        `<div class="card-desc">${esc(c.text)}</div>` +
        `<div class="card-meta"><span>地点：${esc(c.where)}</span></div>` +
        `<div class="card-acts">` +
          (c.where === p.place
            ? `<button class="btn small primary" data-cmd="交付">交付</button>`
            : `<button class="btn small" data-route="${esc(c.where)}">估程前往</button>`) +
          `<button class="btn small ghost" data-cmd="放弃 ${esc(c.id)}">放弃</button>` +
        `</div></div>`;
    }
  }

  // Local Personal Notice Board
  const localJobs = p.jobs || [];
  h += `<div class="sec"><span>本地告示板</span><span class="chip" style="margin:0" data-cmd="委托">刷新告示</span></div>`;
  if (!localJobs.length) {
    h += `<div class="dim">${p.sid != null ? '本地告示板上眼下没有个人委托。' : '在城镇中可查看告示板委托。'}</div>`;
  } else {
    for (const j of localJobs) {
      h += `<div class="card-item">` +
        `<div class="card-head"><span class="card-desc">${esc(j.text)}</span><span class="card-reward">${esc(j.reward)}</span></div>` +
        `<div class="card-meta"><span>期限：${esc(j.deadline)}</span></div>` +
        `<div class="card-acts">${j.taken ? '<span class="tag ok">已接取</span>' : `<button class="btn small primary" data-cmd="${esc(j.cmd)}">接受委托</button>`}</div>` +
      `</div>`;
    }
  }

  setIfChanged(el, h);
}

// Persistent shell for #tab-routes so search input keeps focus!
let routesMounted = false;
function ensureRoutesShell() {
  if (routesMounted) return;
  routesMounted = true;
  const root = $('#tab-routes');
  root.innerHTML =
    `<div id="routeResumeBox"></div>` +
    `<div class="panel-switch" id="routeSwitch" hidden>` +
      `<button id="showNearby" aria-pressed="true">已知地点</button>` +
      `<button id="showPortals" aria-pressed="false">传送法阵</button></div>` +
    `<div id="portalNote"></div>` +
    `<div class="route-tools"><input id="routeFilter" type="search" placeholder="筛选已知地点（地名或类型）…" aria-label="筛选已知地点"></div>` +
    `<div id="routeListBox"></div>`;
  $('#routeFilter').addEventListener('input', () => renderRoutes(true));
  $('#showNearby').addEventListener('click', () => showPortals(false));
  $('#showPortals').addEventListener('click', () => showPortals(true));
}

function showPortals(open) {
  $('#showPortals').setAttribute('aria-pressed', String(open));
  $('#showNearby').setAttribute('aria-pressed', String(!open));
  $('#routeFilter').value = '';
  $('#panel').scrollTop = 0;
  renderRoutes();
}

function portalButton(sid) {
  const p = S.me;
  const cost = p?.portalCosts?.[sid];
  const place = S.map?.settlements[sid];
  if (!place || !cost) return '';
  const reason = p.teleportBlock || (p.gold < cost ? '余额不足' : '');
  return `<button class="btn small portal-btn" data-cmd="传送 ${esc(place.name)}"` +
    (reason ? ` disabled title="${esc(reason)}"` : '') +
    `>传送 · ${fmtMoney(cost)}${reason ? (p.teleportBlock ? '（受限）' : '（不足）') : ''}</button>`;
}

function renderRoutes(force = false) {
  ensureRoutesShell();
  const resumeBox = $('#routeResumeBox');
  const listBox = $('#routeListBox');
  if (!S.map) {
    setIfChanged(listBox, '<div class="dim">正在加载大陆舆图…</div>');
    return;
  }

  const p = S.me;
  let resumeHtml = '';
  if (p?.travel && p.travel.left > 0) {
    resumeHtml = `<div class="card-item highlight">` +
      `<div class="card-head"><span class="card-title">未完行程 · ${esc(p.travel.dest)}</span><span class="tag title">剩余 ${p.travel.left} 里格</span></div>` +
      `<div class="card-acts"><button class="btn small primary" data-cmd="继续赶路">继续赶路</button><button class="btn small ghost" data-cmd="停">取消行程</button></div></div>`;
  }
  setIfChanged(resumeBox, resumeHtml);

  $('#routeSwitch').hidden = !p?.portalCosts;
  const portals = p?.portalCosts && $('#showPortals').getAttribute('aria-pressed') === 'true';
  const visited = new Set(p?.visited);
  setIfChanged($('#portalNote'), portals
    ? `<div class="portal-summary"><b>已点亮 ${visited.size} 处</b><span>持有 ${fmtMoney(p.gold)}</span></div>` +
      `<div class="friend-note">${esc(p.teleportBlock || '首次抵达即可点亮。传送不消耗口粮，队友不会随行。')}</div>`
    : '');
  const q = ($('#routeFilter')?.value || '').trim().toLowerCase();
  const px = p ? p.x : Math.floor(S.map.W / 2);
  const py = p ? p.y : Math.floor(S.map.H / 2);
  const facMap = new Map((S.overview?.factions || []).map((f) => [f.id, f]));

  const rows = S.map.settlements
    .filter((s) => visited.has(s.id) || (!portals && (!S.inGame || !S.fog || known(s.x, s.y))))
    .map((s) => {
      const dist = Math.round(Math.hypot(s.x - px, s.y - py));
      const owner = S.pol ? S.pol.own[s.id] : null;
      const fac = facMap.get(owner);
      const tname = TYPE_NAME[s.type] || '';
      return { s, dist, dir: dirText(px, py, s.x, s.y), fac, tname };
    })
    .filter((r) => !q || r.s.name.toLowerCase().includes(q) || r.tname.includes(q) || (r.fac?.name || '').toLowerCase().includes(q))
    .sort((a, b) => a.dist - b.dist);

  if (!rows.length) {
    setIfChanged(listBox, portals ? '<div class="dim">没有符合条件的已点亮法阵。</div>' : '<div class="dim">没有符合条件的已知地点。</div>');
    return;
  }

  const html = (portals ? rows : rows.slice(0, 60)).map(({ s, dist, dir, fac, tname }) => {
    const here = p && p.sid === s.id;
    const flags = [];
    if (visited.has(s.id) && !portals) flags.push('<span class="tag ok">法阵已亮</span>');
    if (S.pol?.sieges?.includes(s.id)) flags.push('<span class="tag warn">围城</span>');
    if (S.pol?.tourneys?.includes(s.id)) flags.push('<span class="tag title">比武</span>');
    if (S.pol?.fairs?.includes(s.id)) flags.push('<span class="tag ok">大集</span>');
    if (S.pol?.blightSrc === s.id) flags.push('<span class="tag warn">枯萎源</span>');
    const dot = fac ? `<span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${esc(fac.color)}"></span>` : '';
    return `<div class="route-row">` +
      `<div class="route-info">` +
        `<div class="route-name">${dot}<span>${esc(s.name)}</span><span class="tag">${esc(tname)}</span>${here ? '<span class="tag ok">当前</span>' : ''}${flags.join('')}</div>` +
        `<div class="route-sub">${here ? '你正位于此地' : `${dir}方 · 直线约 ${dist} 里格`}${fac ? ' · ' + esc(fac.name) : ''}</div>` +
      `</div>` +
      (S.inGame && !here
        ? `<div class="route-btns"><button class="btn small" data-route="${esc(s.name)}">估程</button>` +
          (portals ? portalButton(s.id) : `<button class="btn small primary" data-cmd="去 ${esc(s.name)}">前往</button>`) + '</div>'
        : '') +
      `</div>`;
  }).join('');

  if (force || listBox.dataset.html !== html) {
    listBox.dataset.html = html;
    listBox.innerHTML = html;
  }
}

function renderWorld() {
  const o = S.overview;
  if (!o) return;
  let h = `<div class="row"><span class="dim">${esc(o.time)} · ${esc(o.season)}季 · 在线 ${o.online ?? 0} 人</span><span class="chip" style="margin:0" data-tab-jump="chron">查看史书</span></div>`;
  if (o.arc && o.arc.kind === 'blight') {
    const a = o.arc;
    h += `<div class="banner blight-box"><div class="row"><b>天地浩劫 · 枯萎蔓延</b><span class="dim">灾源 ${a.power}/${a.maxPower}</span></div>` +
      `<div style="margin-top:4px">黑雾自 <b>${esc(a.ruin)}</b> 涌出，已侵蚀 ${a.tiles} 处荒野。深入古墓斩灭灾源方可令大地回春。</div>` +
      (S.inGame ? `<div style="margin-top:6px"><span class="chip act" data-route="${esc(a.ruin)}">估程前往${esc(a.ruin)}</span></div>` : '') + `</div>`;
  }
  if (o.events && o.events.length) {
    h += `<div class="sec">天下盛事与烽火</div>`;
    h += o.events.map((ev) => {
      const sName = S.map && S.map.settlements[ev.sid] ? S.map.settlements[ev.sid].name : '';
      return `<div style="margin:6px 0">${esc(ev.text)} ${sName && S.inGame ? `<span class="chip act" data-route="${esc(sName)}">估程</span>` : ''}</div>`;
    }).join('');
  }
  h += `<div class="sec">诸国态势</div>`;
  h += (o.factions || []).map((f) => `<div class="fac"><span class="sw" style="background:${esc(f.color)}"></span><div><b>${esc(f.name)}</b> <span class="dim">${esc(f.ruler)}</span><br><span class="dim">${f.settlements} 处领地 · 约 ${f.pop} 人${f.wars.length ? ' · <span style="color:var(--red)">正与' + f.wars.map(esc).join('、') + '交战</span>' : ''}</span></div></div>`).join('');
  if (o.guilds && o.guilds.length) {
    h += `<div class="sec">知名结社与佣兵团</div>` + o.guilds.map((g) => `<div class="row"><span>【<b>${esc(g.name)}</b>】<span class="dim">驻 ${esc(g.hq)}</span></span><span class="dim">${g.members} 人 · 威名 ${g.fame}</span></div>`).join('');
  }
  if (o.ballads && o.ballads.length) {
    h += `<div class="sec">酒馆传唱的歌谣</div>` + o.ballads.map((b) => `<div class="ballad"><div><b>《${esc(b.title || '无名小调')}》</b> <span class="dim">${esc(b.date)} · ${esc(b.place)}</span></div><div class="verse">${esc(b.verse)}</div></div>`).join('');
  }
  h += `<div class="sec">舆图图例</div><div class="dim">■ 王都　□ 城市　● 镇　▲ 城堡　· 村庄　✚ 修道院　✕ 废墟　▸ 军队　▪ 商队<br>红圈：围城　金圈：比武大会　青圈：免税大集　暗赤双环：枯萎之源<br>灰褐斑块：焦土　暗灰黑斑：枯萎之地　金虚线圈：藏宝图搜寻区</div>`;

  $('#tab-world').innerHTML = h;
  $('#tab-chron').innerHTML = `<div class="sec"><span>天下史书</span><span class="chip" style="margin:0" data-tab-jump="world">返回天下</span></div><div class="chron">` +
    (o.chronicle || []).map((c) => `<p class="imp${c.imp}"><span class="d">${esc(c.date)}</span>${esc(c.text)}</p>`).join('') + '</div>';

  $('#online').textContent = `在线 ${o.online ?? 0}`;
  if (!S.me) {
    $('#clock').textContent = o.time;
    renderScene();
  }
  updateMobileTime();

  $('#landingStats').innerHTML =
    `<div class="row"><b style="color:var(--gold);font-family:var(--serif)">此刻的大陆 · ${esc(o.time)}</b><span class="num">在线 ${o.online ?? 0} 人</span></div>` +
    `<div class="stats-grid">` +
    (o.factions || []).map((f) => `<div class="fac"><span class="sw" style="background:${esc(f.color)}"></span><span>${esc(f.name)} · ${esc(f.ruler)}${f.wars.length ? ' <span style="color:var(--red)">[战事]</span>' : ''}</span></div>`).join('') +
    `</div>` +
    ((o.chronicle || [])[0] ? `<div style="margin-top:8px;color:var(--text)">近闻：${esc(o.chronicle[0].date)} ${esc(o.chronicle[0].text)}</div>` : '');
}

function renderGuide() {
  $('#guideText').innerHTML = [
    `<div class="guide-sec"><b>好友与传送法阵</b>在「队伍」里打开<button class="chip" data-tab-jump="friends">好友</button>，申请通过后可免费传到在线好友身边。亲自抵达地点后，打开<button class="chip" data-tab-jump="portals">传送法阵</button>查看回程费用。两种传送都只移动本人，不增加饥饿与疲劳。</div>`,
    `<div class="guide-sec"><b>自行运转的中世纪世界</b>这片大陆的四季农时、物价涨跌、商队往来、饥荒瘟疫与列国战争都昼夜推演。消息靠旅人与商队沿路传播（<span class="chip" data-cmd="打听">打听</span>），点击地图任意地点即可先估程再即时出发。</div>`,
    `<div class="guide-sec"><b>联机组队与团队委托</b>在「队伍」栏可邀请在线冒险者或申请加入队伍，同地自动跟随并肩作战，支持队内频道聊天。在城镇「委托」栏可接取限定人数与职业出身的团队委托，完成全队每人领赏！</div>`,
    `<div class="guide-sec"><b>货币、市场与手艺</b>1 金 = 100 银，1 银 = 100 铜。点击<span class="chip" data-cmd="市场">市场</span>与<span class="chip" data-cmd="商店">店铺</span>可打开可视化交易面板一键买卖。收集铁矿、毛皮、草药可随时<span class="chip" data-cmd="制作">制作</span>药膏、斗篷或借铁匠炉精锻兵甲。</div>`,
    `<div class="guide-sec"><b>D20 骰子与独立战斗页</b>轮到你主攻时，可先用一件战中腰包里的道具，再轻点掷骰或长按蓄力后松开。点数由服务器决定，60 秒未操作会自动代掷。自然 20 点大成功，1 点大失败，半身人可重掷 1 点。顶栏「战斗」可重返战场或回看战报。</div>`,
    `<div class="guide-sec"><b>伙伴与个人 API 密钥</b>点顶栏「伙伴」可改名、切换形象或提问，无需密钥。若有自己的密钥，展开「接入我的 API 密钥」，先选对应服务商，再粘贴密钥并点「启用个人密钥」。测试与个人密钥问答由游戏服务器转发，可能产生费用。刷新页面或点「清除密钥」即可清空。</div>`,
    `<div class="guide-sec"><b>从军、封爵、置业与传承</b>在市镇或大城<span class="chip" data-cmd="参军">参军</span>攒军功，或赴王都<span class="chip" data-cmd="拜见">拜见</span>君主获封骑士乃至世袭男爵，领受村庄<span class="chip" data-cmd="封邑">封邑</span>。在城镇<span class="chip" data-cmd="产业">置业</span>屯放金银，创立<span class="chip" data-cmd="结社">结社</span>，家业将由子嗣世代继承。</div>`,
    `<div class="guide-sec"><b>古墓探险与罕世奇遇</b>来到废墟<span class="chip" data-cmd="探索">探索</span>可逐层深入，随时<span class="chip" data-cmd="撤离">撤离</span>带走战利品。荒野行旅与讨伐有机会触发藏宝图（<span class="chip" data-cmd="挖宝">挖宝</span>）、奇遇遗物、命运契书（<span class="chip" data-cmd="系统">系统</span>）与古魂附体（<span class="chip" data-cmd="问魂">问魂</span>）。</div>`,
    `<div class="dim">完整文本指令可点击 <span class="chip" data-cmd="帮助">帮助</span> 查看。</div>`,
  ].join('');
}

function updateClock() {
  if (S.me) {
    $('#clock').textContent = S.me.time;
    $('#wx').textContent = S.me.weather;
  }
  updateMobileTime();
}

function updateMobileTime() {
  const el = $('#mobileTime');
  if (!el) return;
  const time = S.me?.time || S.overview?.time || '连接中…';
  const wx = S.me?.weather || (S.overview?.season ? `${S.overview.season}季` : '');
  const online = S.overview?.online ?? 0;
  el.innerHTML = `<div>时间：<b>${esc(time)}</b></div>` +
    (wx ? `<div>天时：${esc(wx)}</div>` : '') +
    `<div>在线冒险者：<b>${online}</b> 人</div>`;
}

function setTabBadge(btn, text, alert = false) {
  if (!btn) return;
  let b = btn.querySelector('.tabBadge');
  if (!text) {
    if (b) b.remove();
    return;
  }
  if (!b) {
    b = document.createElement('span');
    b.className = 'tabBadge';
    btn.appendChild(b);
  }
  b.textContent = text;
  b.classList.toggle('alert', !!alert);
}

function updateTabBadges() {
  const p = S.me;
  if (!p) {
    setTabBadge($('#tabBtnParty'), '');
    setTabBadge($('#tabBtnJobs'), '');
    return;
  }
  const pi = p.partyInfo;
  if (pi?.invite || p.friendsInfo?.requests.length) setTabBadge($('#tabBtnParty'), '!', true);
  else if (pi?.members?.length) setTabBadge($('#tabBtnParty'), String(pi.members.length), false);
  else setTabBadge($('#tabBtnParty'), '');

  const avail = (p.partyJobs || []).filter((j) => j.canAccept).length;
  if (pi?.active?.ready) setTabBadge($('#tabBtnJobs'), '交', true);
  else if (avail > 0) setTabBadge($('#tabBtnJobs'), String(avail), false);
  else setTabBadge($('#tabBtnJobs'), '');
}

// ------------------------------------------------------------------ route preview card under #mapWrap
function ensureRouteCardEl() {
  let card = $('#routeCard');
  if (!card) {
    card = document.createElement('div');
    card.id = 'routeCard';
    card.className = 'hidden';
    $('#atlas').appendChild(card);
  }
  return card;
}

function renderRouteCard() {
  const card = ensureRouteCardEl();
  const r = S.routePreview;
  if (!r) {
    card.classList.add('hidden');
    setIfChanged(card, '');
    return;
  }
  card.classList.remove('hidden');
  if (r.error) {
    setIfChanged(card, `<div class="rc-head"><span class="rc-err">${esc(r.error)}</span>${portalButton(r.sid)}<button class="btn small ghost" data-cancel-route="1">关闭</button></div>`);
    return;
  }
  setIfChanged(card,
    `<div class="rc-head"><span class="rc-dest">前往 · ${esc(r.dest)}</span><span class="rc-dist">距离 ${r.steps} 里格</span></div>` +
    `<div class="rc-stats"><span>预计饥饿 <b>+${r.hunger}</b></span><span>预计疲劳 <b>+${r.fatigue}</b></span><span>口粮消耗 <b>${r.rations} 份</b>（携带 ${r.haveRations} 份）</span></div>` +
    `<div class="route-sub">道路 ${r.roadSteps} 格 · 野外 ${r.wildSteps} 格${r.mount ? ' · ' + esc(r.mount) : ''}${r.overweight ? ' · 超重' : ''}${r.exhausted ? ' · 疲惫' : ''}${r.partyCount > 1 ? ` · ${r.partyCount} 人同行，传送仅限本人` : ''}</div>` +
    (r.danger ? `<div class="rc-danger">警告：随身口粮不足，途中将因饥饿损失生命！</div>` : '') +
    (r.sid != null && !r.visited ? '<div class="route-sub">首次抵达后可点亮传送法阵</div>' : '') +
    `<div class="rc-acts"><button class="btn small primary" data-go-route="1">立即出发</button>${portalButton(r.sid)}<button class="btn small ghost" data-cancel-route="1">取消</button></div>`);
}

// ------------------------------------------------------------------ global click delegation
document.addEventListener('click', (e) => {
  const ob = e.target.closest('[data-open-battle]');
  if (ob) { battle?.open?.(); return; }

  const goRoute = e.target.closest('[data-go-route]');
  if (goRoute) {
    const r = S.routePreview;
    if (r && !r.error) {
      const target = routeGoTarget(r);
      S.routePreview = null;
      renderRouteCard();
      renderPrompts();
      drawMap();
      if (document.body.classList.contains('map-expanded')) toggleMapExpand(false);
      doCmd('去 ' + target);
      if (isMobileLayout()) switchTab('journey');
    }
    return;
  }

  const cancelRoute = e.target.closest('[data-cancel-route]');
  if (cancelRoute) {
    S.routePreview = null;
    renderRouteCard();
    renderPrompts();
    drawMap();
    return;
  }

  const reqRoute = e.target.closest('[data-route]');
  if (reqRoute) {
    requestRoute(reqRoute.dataset.route);
    sideToast('正在估程…');
    return;
  }

  const tj = e.target.closest('[data-tab-jump]');
  if (tj) { switchTab(tj.dataset.tabJump); return; }

  const c = e.target.closest('[data-cmd]');
  if (c) {
    if (c.disabled) return;
    if (c.dataset.cmd.startsWith('删好友 ') && !window.confirm(`确定与 ${c.dataset.cmd.slice(4)} 解除好友关系？双方将无法再互相传送。`)) return;
    doCmd(c.dataset.cmd);
    if (/^传送(好友)? /.test(c.dataset.cmd)) {
      if (document.body.classList.contains('map-expanded')) toggleMapExpand(false);
      if (isMobileLayout()) switchTab('journey');
      return;
    }
    if (c.closest('#panel')) sideToast('已执行：' + c.dataset.cmd);
    return;
  }

  const f = e.target.closest('[data-fill]');
  if (f) prefill(f.dataset.fill);
});

document.querySelectorAll('#tabs button').forEach((b) => {
  b.addEventListener('click', () => switchTab(b.dataset.tab));
});

// ------------------------------------------------------------------ map canvas
const BIOME = {
  D: '#132738', S: '#1e3e58', L: '#2d5c78', P: '#7f8f54', G: '#989d62',
  F: '#426133', T: '#304e3b', H: '#827354', M: '#6e635a', N: '#dfe5e4',
  W: '#4c6047', U: '#8b9690', X: '#52443a', B: '#343429',
};
const BIOME_NAME = {
  D: '深海', S: '近海', L: '湖泊', P: '平原', G: '草原', F: '森林', T: '针叶林',
  H: '丘陵', M: '山地', N: '雪峰', W: '沼泽', U: '冻原', X: '焦土', B: '枯萎之地',
};

function biomeChar(i) { return (S.pol && S.pol.terr && S.pol.terr[i]) || S.map.biome[i]; }

const TS = 16;
const canvas = $('#map');
const ctx = canvas.getContext('2d');
let base = null;
let terr = null;
let nearestS = null;
let river = null;
let road = null;
let tileAt = null;
const view = { scale: 1, ox: 0, oy: 0 };

function b64(s) { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); }
function hash(i) { let x = (i * 374761393) ^ 0x5bd1e995; x = (x ^ (x >>> 13)) * 1274126177; return ((x ^ (x >>> 16)) >>> 0) / 4294967296; }
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, ((n >> 16) & 255) * f);
  const g = Math.min(255, ((n >> 8) & 255) * f);
  const b = Math.min(255, (n & 255) * f);
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

function prepMap() {
  const M = S.map;
  const { W, H } = M;
  S.terrV = S.pol?.terrV ?? 0;
  river = b64(M.river);
  road = b64(M.road);
  tileAt = new Int32Array(W * H).fill(-1);
  for (const s of M.settlements) tileAt[s.y * W + s.x] = s.id;
  nearestS = new Int32Array(W * H).fill(-1);
  for (let i = 0; i < W * H; i++) {
    const b = M.biome[i];
    if (b === 'D' || b === 'S' || b === 'L') continue;
    const x = i % W;
    const y = (i / W) | 0;
    let best = -1;
    let bd = 7.5 * 7.5;
    for (const s of M.settlements) {
      if (s.type === 'ruin') continue;
      const d = (s.x - x) ** 2 + (s.y - y) ** 2;
      if (d < bd) { bd = d; best = s.id; }
    }
    nearestS[i] = best;
  }
  base = document.createElement('canvas');
  base.width = W * TS;
  base.height = H * TS;
  const g = base.getContext('2d');
  for (let i = 0; i < W * H; i++) {
    const x = i % W;
    const y = (i / W) | 0;
    const b = biomeChar(i);
    g.fillStyle = shade(BIOME[b] || '#000', 0.9 + hash(i) * 0.2);
    g.fillRect(x * TS, y * TS, TS, TS);
    if (b === 'M' || b === 'H') {
      g.fillStyle = 'rgba(0,0,0,.18)';
      g.beginPath();
      const cx = x * TS + TS / 2;
      const cy = y * TS + TS / 2;
      const r = b === 'M' ? 6 : 4;
      g.moveTo(cx - r, cy + r / 1.5); g.lineTo(cx, cy - r / 1.2); g.lineTo(cx + r, cy + r / 1.5);
      g.fill();
    }
    if ((b === 'F' || b === 'T') && hash(i + 99) > 0.4) {
      g.fillStyle = 'rgba(0,0,0,.2)';
      g.beginPath();
      g.arc(x * TS + 4 + hash(i + 7) * 8, y * TS + 4 + hash(i + 3) * 8, 2.6, 0, 7);
      g.fill();
    }
    if (b === 'X') {
      g.fillStyle = 'rgba(20,12,8,.38)';
      g.fillRect(x * TS + 3 + hash(i + 5) * 6, y * TS + 4 + hash(i + 11) * 6, 4, 2);
      g.fillStyle = 'rgba(180,95,45,.25)';
      g.fillRect(x * TS + 8, y * TS + 10, 2, 2);
    }
    if (b === 'B') {
      g.strokeStyle = 'rgba(12,10,8,.5)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x * TS + 3, y * TS + 12); g.lineTo(x * TS + 8, y * TS + 6); g.lineTo(x * TS + 13, y * TS + 10);
      g.stroke();
    }
  }
  const link = (arr, style, width, dash) => {
    g.strokeStyle = style;
    g.lineWidth = width;
    g.setLineDash(dash || []);
    g.lineCap = 'round';
    g.beginPath();
    for (let i = 0; i < W * H; i++) {
      if (!arr[i]) continue;
      const x = i % W;
      const y = (i / W) | 0;
      for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny >= H || nx >= W) continue;
        const j = ny * W + nx;
        if (!arr[j]) continue;
        if (dx && dy && (arr[y * W + nx] || arr[ny * W + x])) continue;
        g.moveTo(x * TS + TS / 2, y * TS + TS / 2);
        g.lineTo(nx * TS + TS / 2, ny * TS + TS / 2);
      }
    }
    g.stroke();
    g.setLineDash([]);
  };
  link(river, '#4782ad', 3);
  link(road, 'rgba(66,44,22,.85)', 2, [4, 3]);
  buildTerritory();
  resizeMap();
}

function buildTerritory() {
  if (!S.map || !S.pol) return;
  const M = S.map;
  const { W, H } = M;
  terr = document.createElement('canvas');
  terr.width = W * TS;
  terr.height = H * TS;
  const g = terr.getContext('2d');
  for (let i = 0; i < W * H; i++) {
    const s = nearestS[i];
    if (s < 0) continue;
    const f = S.pol.own[s];
    const col = S.pol.colors[f];
    if (!col) continue;
    g.fillStyle = col;
    g.globalAlpha = 0.28;
    g.fillRect((i % W) * TS, ((i / W) | 0) * TS, TS, TS);
    const x = i % W;
    const y = (i / W) | 0;
    g.globalAlpha = 0.85;
    g.fillStyle = col;
    const of = (j) => (j < 0 || nearestS[j] < 0 ? -2 : S.pol.own[nearestS[j]]);
    if (x < W - 1 && of(i + 1) !== f) g.fillRect(x * TS + TS - 2, y * TS, 2, TS);
    if (x > 0 && of(i - 1) !== f) g.fillRect(x * TS, y * TS, 2, TS);
    if (y < H - 1 && of(i + W) !== f) g.fillRect(x * TS, y * TS + TS - 2, TS, 2);
    if (y > 0 && of(i - W) !== f) g.fillRect(x * TS, y * TS, TS, 2);
  }
  g.globalAlpha = 1;
}

function resizeMap() {
  if (!S.map) return;
  const wrap = canvas.parentElement;
  const w = wrap.clientWidth;
  if (!w) return;
  const dpr = window.devicePixelRatio || 1;
  let h;
  if (document.body.classList.contains('map-expanded')) {
    h = Math.max(260, wrap.clientHeight || Math.round(window.innerHeight * 0.72));
  } else {
    const maxH = isMobileLayout() ? Math.round(window.innerHeight * 0.42) : Math.round(w * S.map.H / S.map.W);
    h = Math.min(Math.round(w * S.map.H / S.map.W), maxH);
  }
  canvas.style.height = h + 'px';
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  clampView();
  drawMap();
}

window.addEventListener('resize', () => {
  if (!isMobileLayout() && !document.querySelector('#panel .tab.on')) {
    switchTab(S.activeTab || 'me');
  }
  resizeMap();
});

function cell() { return (canvas.width / S.map.W) * view.scale; }

function clampView() {
  if (!S.map || !canvas.width) return;
  const c = cell();
  const mw = S.map.W * c;
  const mh = S.map.H * c;
  view.ox = Math.min(0, Math.max(canvas.width - mw, view.ox));
  view.oy = Math.min(0, Math.max(canvas.height - mh, view.oy));
}

function known(x, y) {
  if (!S.inGame || !S.fog) return true;
  const i = y * S.map.W + x;
  return !!(S.fog[i >> 3] & (1 << (i & 7)));
}

let raf = 0;
let fogCanvas = null;

function buildFog() {
  const M = S.map;
  fogCanvas = document.createElement('canvas');
  fogCanvas.width = M.W;
  fogCanvas.height = M.H;
  fogCanvas._src = S.fog;
  const g = fogCanvas.getContext('2d');
  const img = g.createImageData(M.W, M.H);
  for (let i = 0; i < M.W * M.H; i++) {
    img.data[i * 4] = 11;
    img.data[i * 4 + 1] = 20;
    img.data[i * 4 + 2] = 22;
    img.data[i * 4 + 3] = (S.fog[i >> 3] & (1 << (i & 7))) ? 0 : 234;
  }
  g.putImageData(img, 0, 0);
}

function drawMap() {
  if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); });
}

function render() {
  if (!base || !S.map || !canvas.width) return;
  const M = S.map;
  const c = cell();
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0b1416';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(base, view.ox, view.oy, M.W * c, M.H * c);
  if (S.showPol && terr) ctx.drawImage(terr, view.ox, view.oy, M.W * c, M.H * c);
  if (S.inGame && S.fog) {
    if (!fogCanvas || fogCanvas._src !== S.fog) buildFog();
    ctx.drawImage(fogCanvas, view.ox, view.oy, M.W * c, M.H * c);
  }
  const P = (x, y) => [view.ox + (x + 0.5) * c, view.oy + (y + 0.5) * c];

  // Saved unfinished travel path
  if (S.me && S.me.travel && S.me.travel.path) {
    ctx.strokeStyle = 'rgba(225,187,118,.78)';
    ctx.lineWidth = 2.2 * dpr;
    ctx.setLineDash([4 * dpr, 4 * dpr]);
    ctx.beginPath();
    S.me.travel.path.forEach((i, k) => {
      const [px, py] = P(i % M.W, (i / M.W) | 0);
      k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Estimated route preview path
  if (S.routePreview && !S.routePreview.error && S.routePreview.path?.length) {
    ctx.strokeStyle = S.routePreview.danger ? '#f1937f' : '#f4dca5';
    ctx.lineWidth = 2.8 * dpr;
    ctx.setLineDash([6 * dpr, 4 * dpr]);
    ctx.beginPath();
    S.routePreview.path.forEach((i, k) => {
      const [px, py] = P(i % M.W, (i / M.W) | 0);
      k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    const [dx, dy] = P(S.routePreview.x, S.routePreview.y);
    ctx.strokeStyle = S.routePreview.danger ? '#f1937f' : '#f4dca5';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.arc(dx, dy, Math.max(5 * dpr, c * 0.55), 0, 7);
    ctx.stroke();
  }

  // Settlements
  const sieges = new Set(S.pol ? S.pol.sieges : []);
  const tourneys = new Set(S.pol && S.pol.tourneys ? S.pol.tourneys : []);
  const fairs = new Set(S.pol && S.pol.fairs ? S.pol.fairs : []);
  const fs = Math.max(10.5, Math.min(14, c * 1.15)) * (dpr > 1 ? dpr * 0.85 : 1);
  ctx.font = `600 ${fs}px 'Noto Serif SC', 'Songti SC', serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const labelCands = [];
  const prioOf = { capital: 1, city: 2, castle: 3, town: 4, monastery: 5, village: 6, ruin: 7 };
  for (const s of M.settlements) {
    if (!known(s.x, s.y)) continue;
    const [px, py] = P(s.x, s.y);
    const owner = S.pol ? S.pol.own[s.id] : null;
    const col = (S.pol && S.pol.colors[owner]) || '#c6d1cd';
    const r = Math.max(2.6 * dpr, c * ({ capital: 0.55, city: 0.45, town: 0.38, castle: 0.42, village: 0.24, monastery: 0.34, ruin: 0.3 }[s.type]));
    ctx.lineWidth = 1.2 * dpr;
    ctx.strokeStyle = '#0e191b';
    ctx.fillStyle = s.type === 'ruin' ? '#a5b0aa' : col;
    ctx.beginPath();
    if (s.type === 'capital' || s.type === 'city') {
      ctx.rect(px - r, py - r, r * 2, r * 2); ctx.fill(); ctx.stroke();
      if (s.type === 'capital') { ctx.fillStyle = '#f4dca5'; ctx.fillRect(px - r / 2.5, py - r / 2.5, r / 1.25, r / 1.25); }
    } else if (s.type === 'castle') {
      ctx.moveTo(px, py - r); ctx.lineTo(px + r, py + r * 0.8); ctx.lineTo(px - r, py + r * 0.8); ctx.closePath(); ctx.fill(); ctx.stroke();
    } else if (s.type === 'monastery') {
      ctx.fillRect(px - r / 3, py - r, r / 1.5, r * 2); ctx.fillRect(px - r, py - r / 3, r * 2, r / 1.5);
    } else if (s.type === 'ruin') {
      ctx.strokeStyle = '#ded4be'; ctx.lineWidth = 1.6 * dpr;
      ctx.moveTo(px - r, py - r); ctx.lineTo(px + r, py + r); ctx.moveTo(px + r, py - r); ctx.lineTo(px - r, py + r); ctx.stroke();
    } else {
      ctx.arc(px, py, r, 0, 7); ctx.fill(); ctx.stroke();
    }
    if (sieges.has(s.id)) { ctx.strokeStyle = '#f1937f'; ctx.lineWidth = 2 * dpr; ctx.beginPath(); ctx.arc(px, py, r + 4 * dpr, 0, 7); ctx.stroke(); }
    else if (tourneys.has(s.id)) { ctx.strokeStyle = '#f4dca5'; ctx.lineWidth = 2 * dpr; ctx.beginPath(); ctx.arc(px, py, r + 4 * dpr, 0, 7); ctx.stroke(); }
    else if (fairs.has(s.id)) { ctx.strokeStyle = '#86cfad'; ctx.lineWidth = 1.8 * dpr; ctx.beginPath(); ctx.arc(px, py, r + 3.5 * dpr, 0, 7); ctx.stroke(); }
    if (S.pol && S.pol.blightSrc === s.id) {
      ctx.strokeStyle = '#f1937f'; ctx.lineWidth = 1.8 * dpr;
      ctx.beginPath(); ctx.arc(px, py, r + 5 * dpr, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.arc(px, py, r + 8.5 * dpr, 0, 7); ctx.stroke();
    }
    const isHere = !!(S.me && S.me.sid === s.id);
    const big = s.type === 'capital' || s.type === 'city' || s.type === 'town';
    if (isHere || big || view.scale >= 1.75) {
      labelCands.push({ s, px, py, r, prio: isHere ? 0 : (prioOf[s.type] || 8) });
    }
  }
  labelCands.sort((a, b) => a.prio - b.prio);
  const placed = [];
  const pad = 3 * dpr;
  const overlaps = (bx) => placed.some((q) => bx.x1 < q.x2 && bx.x2 > q.x1 && bx.y1 < q.y2 && bx.y2 > q.y1);
  for (const { s, px, py, r, prio } of labelCands) {
    if (px < -20 || px > canvas.width + 20 || py < -20 || py > canvas.height + 20) continue;
    const tw = ctx.measureText(s.name).width;
    let ty = py + r + 2 * dpr;
    let box = { x1: px - tw / 2 - pad, x2: px + tw / 2 + pad, y1: ty - pad * 0.5, y2: ty + fs + pad * 0.5 };
    if (overlaps(box)) {
      const altY = py - r - fs - 3 * dpr;
      const altBox = { x1: px - tw / 2 - pad, x2: px + tw / 2 + pad, y1: altY - pad * 0.5, y2: altY + fs + pad * 0.5 };
      if (!overlaps(altBox) && altY >= 2) { ty = altY; box = altBox; }
      else if (prio > 0) continue;
    }
    placed.push(box);
    ctx.lineWidth = 3 * dpr;
    ctx.strokeStyle = 'rgba(11,20,22,.9)';
    ctx.strokeText(s.name, px, ty);
    ctx.fillStyle = prio === 0 ? '#fff0c2' : s.type === 'capital' ? '#f4dca5' : '#f4eddd';
    ctx.fillText(s.name, px, ty);
  }

  // Caravans
  if (S.pol && S.pol.caravans) {
    for (const cv of S.pol.caravans) {
      if (S.inGame && S.me && !known(cv.x, cv.y)) continue;
      const [px, py] = P(cv.x, cv.y);
      const w2 = Math.max(3.2 * dpr, c * 0.36);
      const h2 = w2 * 0.62;
      ctx.fillStyle = (cv.f != null && S.pol.colors[cv.f]) || '#e1bb76';
      ctx.strokeStyle = '#101b1d';
      ctx.lineWidth = 1 * dpr;
      ctx.fillRect(px - w2, py - h2, w2 * 2, h2 * 1.4);
      ctx.strokeRect(px - w2, py - h2, w2 * 2, h2 * 1.4);
      ctx.fillStyle = '#192729';
      ctx.beginPath();
      ctx.arc(px - w2 * 0.55, py + h2 * 0.55, h2 * 0.42, 0, 7);
      ctx.arc(px + w2 * 0.55, py + h2 * 0.55, h2 * 0.42, 0, 7);
      ctx.fill();
    }
  }

  // Armies
  if (S.pol && S.pol.armies) {
    for (const a of S.pol.armies) {
      if (S.inGame && S.me && Math.max(Math.abs(a.x - S.me.x), Math.abs(a.y - S.me.y)) > 3) continue;
      const [px, py] = P(a.x, a.y);
      const col = S.pol.colors[a.f] || '#ccc';
      const r = Math.max(4 * dpr, c * 0.5);
      ctx.fillStyle = col;
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1 * dpr;
      ctx.beginPath();
      ctx.moveTo(px - r * 0.4, py - r); ctx.lineTo(px + r, py - r * 0.5); ctx.lineTo(px - r * 0.4, py); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(px - r * 0.4, py - r); ctx.lineTo(px - r * 0.4, py + r * 0.6); ctx.stroke();
    }
  }

  // Treasure map circles
  if (S.me && S.me.tmaps && S.me.tmaps.length) {
    for (const tm of S.me.tmaps) {
      const [px, py] = P(tm.cx, tm.cy);
      ctx.save();
      ctx.strokeStyle = '#f4dca5';
      ctx.lineWidth = 1.8 * dpr;
      ctx.setLineDash([4 * dpr, 3 * dpr]);
      ctx.beginPath(); ctx.arc(px, py, c * 2.1, 0, 7); ctx.stroke();
      ctx.setLineDash([]);
      const xr = Math.max(3.5 * dpr, c * 0.35);
      ctx.beginPath();
      ctx.moveTo(px - xr, py - xr); ctx.lineTo(px + xr, py + xr);
      ctx.moveTo(px + xr, py - xr); ctx.lineTo(px - xr, py + xr);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Player pulsing marker
  if (S.me) {
    const [px, py] = P(S.me.x, S.me.y);
    const t = (performance.now() / 700) % 1;
    ctx.strokeStyle = `rgba(244,220,165,${1 - t})`;
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath(); ctx.arc(px, py, c * 0.45 + t * c * 1.15, 0, 7); ctx.stroke();
    ctx.fillStyle = '#f4dca5';
    ctx.strokeStyle = '#101b1d';
    ctx.beginPath(); ctx.arc(px, py, Math.max(3.2 * dpr, c * 0.32), 0, 7); ctx.fill(); ctx.stroke();
    drawMap();
  }
}

function tileFromEvent(e) {
  const r = canvas.getBoundingClientRect();
  const dpr = canvas.width / r.width;
  const mx = (e.clientX - r.left) * dpr;
  const my = (e.clientY - r.top) * dpr;
  const c = cell();
  return { x: Math.floor((mx - view.ox) / c), y: Math.floor((my - view.oy) / c), mx, my };
}

let drag = null;
canvas.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy, moved: false };
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (drag) {
    const r = canvas.getBoundingClientRect();
    const dpr = r.width ? canvas.width / r.width : 1;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 5) drag.moved = true;
    if (drag.moved) {
      view.ox = drag.ox + dx * dpr;
      view.oy = drag.oy + dy * dpr;
      clampView();
      drawMap();
    }
  }
  tip(e);
});

canvas.addEventListener('pointerup', (e) => {
  const d = drag;
  drag = null;
  if (!d || d.moved || !S.map) return;
  const { x, y } = tileFromEvent(e);
  if (x < 0 || y < 0 || x >= S.map.W || y >= S.map.H) return;
  if (!S.inGame) return;
  const sid = tileAt[y * S.map.W + x];
  if (sid >= 0 && known(x, y)) requestRoute(S.map.settlements[sid].name);
  else requestRoute(`${x},${y}`);
});

canvas.addEventListener('pointerleave', () => $('#mapTip').classList.add('hidden'));
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoomAt(e.deltaY < 0 ? 1.25 : 0.8, tileFromEvent(e));
}, { passive: false });

function zoomAt(f, pt) {
  const ns = Math.max(1, Math.min(4.5, view.scale * f));
  const k = ns / view.scale;
  view.ox = pt.mx - (pt.mx - view.ox) * k;
  view.oy = pt.my - (pt.my - view.oy) * k;
  view.scale = ns;
  clampView();
  drawMap();
}

$('#mZoomIn').addEventListener('click', () => zoomAt(1.3, { mx: canvas.width / 2, my: canvas.height / 2 }));
$('#mZoomOut').addEventListener('click', () => zoomAt(1 / 1.3, { mx: canvas.width / 2, my: canvas.height / 2 }));

function tip(e) {
  if (!S.map) return;
  const { x, y } = tileFromEvent(e);
  const el = $('#mapTip');
  if (x < 0 || y < 0 || x >= S.map.W || y >= S.map.H) { el.classList.add('hidden'); return; }
  let t;
  if (!known(x, y)) t = '未知之地（点击可估程）';
  else {
    const i = y * S.map.W + x;
    const sid = tileAt[i];
    t = BIOME_NAME[biomeChar(i)] + (river[i] ? ' · 河流' : '') + (road[i] ? ' · 道路' : '');
    if (sid >= 0) {
      const s = S.map.settlements[sid];
      const f = S.pol && S.overview ? (S.overview.factions.find((q) => q.id === S.pol.own[sid]) || {}).name : '';
      const flags = [];
      const fee = S.me?.portalCosts?.[sid];
      if (fee != null) flags.push(`<span style="color:var(--green)">${fee ? '传送 · ' + fmtMoney(fee) : '法阵已亮'}</span>`);
      if (S.pol?.sieges?.includes(sid)) flags.push('<span style="color:var(--red)">[围城]</span>');
      if (S.pol?.tourneys?.includes(sid)) flags.push('<span style="color:var(--gold2)">[比武]</span>');
      if (S.pol?.fairs?.includes(sid)) flags.push('<span style="color:var(--green)">[大集]</span>');
      if (S.pol?.blightSrc === sid) flags.push('<span style="color:var(--red)">[枯萎源]</span>');
      t = `<b>${esc(s.name)}</b> ${TYPE_NAME[s.type] || ''}${f ? ' · ' + esc(f) : ''} ${flags.join(' ')}<br>${t}`;
    }
  }
  el.innerHTML = `${t} <span class="dim">(${x},${y})</span>`;
  el.classList.remove('hidden');
  const r = canvas.getBoundingClientRect();
  el.style.left = Math.max(6, Math.min(r.width - 190, e.clientX - r.left + 12)) + 'px';
  el.style.top = Math.max(6, Math.min(r.height - 56, e.clientY - r.top + 12)) + 'px';
}

$('#mPol').classList.add('on');
$('#mPol').addEventListener('click', () => {
  S.showPol = !S.showPol;
  $('#mPol').classList.toggle('on', S.showPol);
  $('#mPol').setAttribute('aria-pressed', S.showPol ? 'true' : 'false');
  drawMap();
});

function centerOnMe() {
  if (!S.map || !canvas.width) return;
  if (view.scale < 2) view.scale = 2.4;
  const c = cell();
  const cx = S.me ? S.me.x : S.map.W / 2;
  const cy = S.me ? S.me.y : S.map.H / 2;
  view.ox = canvas.width / 2 - (cx + 0.5) * c;
  view.oy = canvas.height / 2 - (cy + 0.5) * c;
  clampView();
  drawMap();
}
$('#mCenter').addEventListener('click', centerOnMe);

function toggleMapExpand(force) {
  const on = typeof force === 'boolean' ? force : !document.body.classList.contains('map-expanded');
  document.body.classList.toggle('map-expanded', on);
  $('#mExpand').classList.toggle('on', on);
  $('#mExpand').title = on ? '收起地图' : '展开地图';
  $('#mExpand').setAttribute('aria-label', on ? '收起地图' : '展开地图');
  requestAnimationFrame(resizeMap);
}
$('#mExpand').addEventListener('click', () => toggleMapExpand());

// ------------------------------------------------------------------ character creation & heir inheritance
const RANDOM_NAMES = [
  '罗兰', '艾尔文', '格蕾丝', '霍兰德', '巴尔德', '塞德里克', '玛蒂尔达', '索林',
  '艾琳娜', '戈德里克', '维奥拉', '里昂', '阿黛尔', '布兰登', '卡斯帕', '伊索尔德',
  '奥斯瓦尔德', '芙蕾雅', '托马斯', '希尔达', '盖文', '克拉拉', '赫克托', '贝阿特丽丝',
];

let chosenBg = null;
let chosenRace = null;
let heirMode = false;
let createRaces = [];
let createBgs = [];

function renderRaceDetails() {
  const box = $('#raceDetails');
  const r = createRaces.find((x) => x.key === chosenRace);
  if (!r) { box.innerHTML = '<span class="dim">请选择一种血脉种族查看详情。</span>'; return; }
  box.innerHTML = `<div><b>${esc(r.name)}</b> · 生命 ${r.hp} · ${r.age[0]}–${r.age[1]} 岁起步 · ${r.old} 岁开始衰老 · 寿元约 ${r.life} 岁</div>` +
    `<div style="margin-top:4px">${esc(r.desc)}</div>` +
    `<div class="perks">${(r.perks || []).map(esc).join(' · ')}</div>`;
}

function renderBgDetails() {
  const box = $('#bgDetails');
  const b = createBgs.find((x) => x.key === chosenBg);
  if (!b) { box.innerHTML = '<span class="dim">请选择出身职业（团队委托将按出身职业判定）。</span>'; return; }
  box.innerHTML = `<div><b>${esc(b.name)}</b></div><div style="margin-top:4px">${esc(b.desc)}</div>`;
}

function openCreate(m) {
  heirMode = false;
  $('#cTitle').textContent = '创建角色';
  $('#cIntro').classList.add('hidden');
  $('#cGo').textContent = '踏入世界';
  $('#cGo').disabled = false;
  $('#cErr').textContent = '';
  showCreate(m);
}

function openHeir(m) {
  heirMode = true;
  setInput(true);
  $('#cTitle').textContent = '家族的延续';
  const e = m.estate || {};
  const est = [
    `随身遗产：${fmtMoney(e.gold || 0)}`,
    m.race ? `种族：${esc(m.race)}（血脉相承）` : '',
    e.fief ? `世袭封邑：${esc(e.fief)}男爵` : '',
    e.estates ? `家族房产：${e.estates}处（库银与存货全额保留）` : '',
    e.heirloom ? `传家之物：${esc(e.heirloom)}` : '',
    e.skill ? `家学：${esc(e.skill)} +1` : '',
    e.home ? `故居：${esc(e.home)}` : '',
    e.feud ? `<span style="color:var(--red)">血仇：${esc(e.feud)}</span>` : '',
    '名望减半传承，已探明舆图全部保留',
  ].filter(Boolean).join('　');
  $('#cIntro').innerHTML = `<div class="epi">${esc(m.epitaph)}</div>` +
    `<div class="lin">${(m.lineage || []).map((r) => `第${r.gen}代 ${esc(r.title ? r.title + ' ' : '')}${esc(r.name)}，享年 ${r.age} 岁，${esc(r.cause)}`).join('<br>')}</div>` +
    `<div class="est">${est}</div><div class="dim" style="margin-top:6px">选择一位子嗣，延续家族的荣光。</div>`;
  $('#cIntro').classList.remove('hidden');
  $('#cGo').textContent = '继承家业';
  $('#cName').value = '';
  $('#cGo').disabled = false;
  $('#cErr').textContent = '';
  showCreate(m);
}

function showCreate(m) {
  $('#landing').classList.add('hidden');
  $('#create').classList.remove('hidden');
  if (m.suggested && !$('#cName').value) {
    $('#cName').value = m.suggested.replace(/[^\u4e00-\u9fa5A-Za-z0-9_·]/g, '').slice(0, 12);
  }
  createRaces = m.races || [];
  createBgs = m.backgrounds || [];

  const hideRaces = heirMode || !createRaces.length;
  $('#cRaces').classList.toggle('hidden', hideRaces);
  $('#cRaceLabel').classList.toggle('hidden', hideRaces);
  $('#raceDetails').classList.toggle('hidden', hideRaces);

  if (!hideRaces) {
    chosenRace = createRaces[0]?.key || null;
    $('#cRaces').innerHTML = createRaces.map((r) => `<button type="button" class="choiceBtn${r.key === chosenRace ? ' on' : ''}" data-race="${esc(r.key)}">${esc(r.name)}</button>`).join('');
    $('#cRaces').querySelectorAll('.choiceBtn').forEach((btn) => btn.addEventListener('click', () => {
      chosenRace = btn.dataset.race;
      $('#cRaces').querySelectorAll('.choiceBtn').forEach((x) => x.classList.toggle('on', x === btn));
      renderRaceDetails();
    }));
    renderRaceDetails();
  }

  chosenBg = createBgs[0]?.key || null;
  $('#cBgs').innerHTML = createBgs.map((b) => `<button type="button" class="choiceBtn${b.key === chosenBg ? ' on' : ''}" data-bg="${esc(b.key)}">${esc(b.name)}</button>`).join('');
  $('#cBgs').querySelectorAll('.choiceBtn').forEach((btn) => btn.addEventListener('click', () => {
    chosenBg = btn.dataset.bg;
    $('#cBgs').querySelectorAll('.choiceBtn').forEach((x) => x.classList.toggle('on', x === btn));
    renderBgDetails();
  }));
  renderBgDetails();
}

$('#cRoll').addEventListener('click', () => {
  const pick = RANDOM_NAMES[Math.floor(Math.random() * RANDOM_NAMES.length)];
  const suffix = Math.random() < 0.35 ? String(Math.floor(10 + Math.random() * 89)) : '';
  $('#cName').value = (pick + suffix).slice(0, 12);
  $('#cName').focus();
});

$('#cBack').addEventListener('click', () => {
  $('#create').classList.add('hidden');
  if (S.localAuth) resetIdentity();
  else $('#landing').classList.remove('hidden');
});

$('#creationForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('#cName').value.trim();
  if (!/^[\u4e00-\u9fa5A-Za-z0-9_·]{2,12}$/.test(name)) {
    $('#cErr').textContent = '名字须为 2–12 个汉字、字母或数字。';
    return;
  }
  if (!heirMode && !chosenRace && createRaces.length) {
    $('#cErr').textContent = '请选择一个种族。';
    return;
  }
  if (!chosenBg) {
    $('#cErr').textContent = '请选择一个职业出身。';
    return;
  }
  $('#cErr').textContent = '';
  $('#cGo').disabled = true;
  if (heirMode) resetModules();
  send({ t: heirMode ? 'heir' : 'create', name, bg: chosenBg, race: chosenRace });
  setTimeout(() => { $('#cGo').disabled = false; }, 4000);
});

// ------------------------------------------------------------------ landing & login actions
$('#btnEnter').addEventListener('click', signIn);
$('#btnWatch').addEventListener('click', () => {
  S.watching = true;
  $('#landing').classList.add('hidden');
  log('sys', '你以旁观者的身份俯瞰这片大陆。右侧可查看诸国疆域、军队动向与天下大事。想亲自踏入世界，请点击右上角「登录」。');
});
$('#btnLogin').addEventListener('click', async () => {
  if (S.user) {
    if (S.localAuth || S.user.dev) {
      resetIdentity();
    } else if (confirm('确定要退出登录吗？')) {
      resetModules();
      await fb.signOut(auth);
      location.reload();
    }
  } else {
    $('#landing').classList.remove('hidden');
  }
});

// ------------------------------------------------------------------ boot
hydrateIcons(document);
soundIcon();
renderGuide();
ensurePartyShell();
ensureRoutesShell();
ensureRouteCardEl();
switchTab(isMobileLayout() ? 'journey' : 'me');
log('sys', '欢迎来到《列王与尘土》。这片大陆上的王国、商队、强盗与瘟疫昼夜运转，等待你的足迹。');
connect();
