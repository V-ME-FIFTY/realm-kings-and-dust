// 列王与尘土 —— client
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Firebase Auth pre-authorizes localhost, not 127.0.0.1.
const standaloneUrl = new URL(window.location.href);
if (standaloneUrl.hostname === '127.0.0.1') { standaloneUrl.hostname = 'localhost'; window.location.replace(standaloneUrl.toString()); }

const devUid = standaloneUrl.hostname === 'localhost' ? standaloneUrl.searchParams.get('dev') : null;
const embedded = window.self !== window.top;

const S = { ws: null, map: null, pol: null, overview: null, me: null, fog: null, terrV: 0, inGame: false, watching: false, kicked: false,
  user: null, retry: 0, history: [], hIdx: -1, showPol: true, typingEl: null };

// ------------------------------------------------------------------ auth
let auth = null, fb = null;
async function initAuth() {
  if (devUid) { S.user = { dev: true, getIdToken: async () => 'dev:' + devUid, displayName: devUid }; onUser(); return; }
  try {
    const cfg = await (await fetch('/firebase-config.json')).json();
    const [appMod, authMod] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js'),
    ]);
    fb = authMod;
    const app = appMod.initializeApp(cfg);
    auth = authMod.getAuth(app);
    authMod.onAuthStateChanged(auth, (u) => { S.user = u; onUser(); });
  } catch (e) {
    console.error(e);
    $('#authHint').textContent = '登录组件加载失败，请检查网络后刷新。';
  }
}
function showOpenInBrowser(msg) {
  $('#authHint').innerHTML = `${esc(msg || '当前窗口无法弹出登录框。')}<br><a href="${esc(standaloneUrl.toString())}" target="_blank" rel="noopener noreferrer">在浏览器中打开以登录（Open in Browser to Sign In）</a>`;
}
async function signIn() {
  if (S.user) return onUser();
  if (embedded) return showOpenInBrowser('当前处于嵌入式预览中，无法弹出登录框。');
  if (!auth) return;
  try { await fb.signInWithPopup(auth, new fb.GoogleAuthProvider()); }
  catch (e) {
    const code = e && e.code;
    if (['auth/popup-blocked', 'auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/unauthorized-domain'].includes(code)) showOpenInBrowser(code === 'auth/popup-closed-by-user' ? '登录窗口被关闭了。' : '登录弹窗被拦截了。');
    else $('#authHint').textContent = '登录失败：' + (code || e.message);
  }
}
function onUser() {
  if (S.user) {
    $('#landing').classList.add('hidden');
    $('#btnLogin').textContent = '退出';
    sendAuth();
  } else {
    $('#btnLogin').textContent = '登录进入';
    $('#userName').textContent = '';
    if (!S.watching) $('#landing').classList.remove('hidden');
  }
}
async function sendAuth() {
  if (!S.user || !S.ws || S.ws.readyState !== 1) return;
  try { send({ t: 'auth', token: await S.user.getIdToken() }); } catch (e) { console.error(e); }
}

// ------------------------------------------------------------------ socket
function send(o) { if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(o)); }
function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  S.ws = ws;
  ws.onopen = () => { S.retry = 0; $('#conn').classList.add('hidden'); sendAuth(); };
  ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch { return; } handle(m); };
  ws.onclose = () => {
    S.inGame = false; setInput(false);
    if (S.kicked) return;
    $('#conn').classList.remove('hidden');
    const d = Math.min(10000, 800 * Math.pow(1.6, S.retry++));
    setTimeout(connect, d);
  };
}
setInterval(() => send({ t: 'ping' }), 30000);

function switchTab(tab) {
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x.dataset.tab === tab));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.id === 'tab-' + tab));
}

function handle(m) {
  switch (m.t) {
    case 'hello':
      S.map = m.map; S.overview = m.overview; S.pol = m.pol;
      prepMap(); renderWorld(); drawMap();
      break;
    case 'world': {
      S.overview = m.overview; S.pol = m.pol;
      if ((m.pol?.terrV ?? 0) !== S.terrV) prepMap(); else buildTerritory();
      renderWorld(); drawMap(); break;
    }
    case 'needChar': openCreate(m); break;
    case 'died': openHeir(m); break;
    case 'createFail': $('#cErr').textContent = m.text; $('#cGo').disabled = false; break;
    case 'joined':
      S.inGame = true; S.me = null; $('#create').classList.add('hidden'); $('#landing').classList.add('hidden');
      $('#userName').textContent = m.name; setInput(true); $('#cmd').focus();
      break;
    case 'state': {
      const first = !S.me; S.me = m.p;
      renderMe(); renderHere(); renderPrompts(); renderEnc(); renderQuick(); updateClock(); updateAmbient();
      if (first) centerOnMe();
      drawMap();
      break;
    }
    case 'fog': S.fog = Uint8Array.from(atob(m.known), (c) => c.charCodeAt(0)); drawMap(); break;
    case 'msg': clearTyping(); log(m.k, m.text); sfx(m.k, m.text); break;
    case 'typing': clearTyping(); S.typingEl = log('typing', `${m.who}正在思索……`); break;
    case 'kicked': S.kicked = true; log('err', '你的角色在另一处登录了。此页面已断开。'); break;
    case 'authFail': log('err', '身份验证失败，请重新登录。'); if (auth) fb.signOut(auth); break;
    case 'error': log('err', m.text); break;
    default:
  }
}

// ------------------------------------------------------------------ sound (synthesized with Web Audio, no asset files)
const SND = { on: localStorage.getItem('realm.sound') === '1', ctx: null, master: null, amb: null, ambKind: '', last: {}, drip: 0 };
function sndInit() {
  if (SND.ctx) return SND.ctx;
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
  try { SND.ctx = new AC(); } catch { return null; }
  SND.master = SND.ctx.createGain(); SND.master.gain.value = 0.55; SND.master.connect(SND.ctx.destination);
  const c = SND.ctx; const b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  SND.noise = b;
  return c;
}
function tone(freq, t0, dur, type = 'sine', vol = 0.2, slideTo) {
  const c = SND.ctx; const o = c.createOscillator(); const g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0); if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(SND.master); o.start(t0); o.stop(t0 + dur + 0.05);
}
function burst(t0, dur, freq, q, vol) {
  const c = SND.ctx; const s = c.createBufferSource(); s.buffer = SND.noise;
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = c.createGain(); g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  s.connect(f); f.connect(g); g.connect(SND.master); s.start(t0, Math.random()); s.stop(t0 + dur + 0.02);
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
function sfx(k, text) {
  if (!SND.on || !SND.ctx || SND.ctx.state !== 'running') return;
  const key = k + (text || '').slice(0, 1); const now = performance.now();
  if (SND.last[key] && now - SND.last[key] < 140) return; SND.last[key] = now;
  try {
    if (k === 'dice') SFX.dice();
    else if (k === 'combat') { if (text.includes('🎲')) SFX.dice(); if (/⚔|挥刃|劈下|反击|刺去|砍倒/.test(text)) SFX.clash(); }
    else if (k === 'good') { if (/🏆|号角|桂冠/.test(text)) SFX.horn(); else if (/银|铜|金|钱/.test(text)) SFX.coin(); }
    else if (k === 'danger') SFX.bad();
    else if (k === 'narr' && text.includes('🎵')) SFX.lute();
    else if (k === 'sys' && /祈祷|钟声/.test(text)) SFX.bell();
  } catch { /* ignore audio errors */ }
}
function setAmbient(kind) {
  if (!SND.on || !SND.ctx) kind = '';
  if (kind === SND.ambKind) return;
  SND.ambKind = kind;
  if (SND.amb) { const a = SND.amb; try { a.g.gain.setTargetAtTime(0.0001, SND.ctx.currentTime, 0.4); setTimeout(() => { try { a.s.stop(); a.lfo && a.lfo.stop(); } catch { /* */ } }, 1500); } catch { /* */ } SND.amb = null; }
  clearInterval(SND.drip); SND.drip = 0;
  if (!kind) return;
  const c = SND.ctx; const s = c.createBufferSource(); s.buffer = SND.noise; s.loop = true;
  const f = c.createBiquadFilter(); const g = c.createGain(); g.gain.value = 0.0001;
  let lfo = null; let vol = 0.05;
  if (kind === 'rain') { f.type = 'lowpass'; f.frequency.value = 1400; vol = 0.07; }
  else if (kind === 'wind') { f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = 0.8; vol = 0.06; lfo = c.createOscillator(); lfo.frequency.value = 0.13; const lg = c.createGain(); lg.gain.value = 180; lfo.connect(lg); lg.connect(f.frequency); lfo.start(); }
  else { f.type = 'lowpass'; f.frequency.value = 260; vol = 0.05; SND.drip = setInterval(() => { if (Math.random() < 0.5) SFX.drip(); }, 1700); }
  s.connect(f); f.connect(g); g.connect(SND.master); s.start();
  g.gain.setTargetAtTime(vol, c.currentTime, 0.8);
  SND.amb = { s, g, lfo };
}
function updateAmbient() {
  const p = S.me; if (!p) return setAmbient('');
  if (p.delve) return setAmbient('cave');
  const w = p.weather || '';
  setAmbient(/雨/.test(w) ? 'rain' : /雪|风|严寒/.test(w) ? 'wind' : '');
}
function soundIcon() { $('#btnSound').textContent = SND.on ? '🔊' : '🔇'; $('#btnSound').title = SND.on ? '关闭音效' : '开启音效（骰子、刀剑、钱币、风雨声）'; }
$('#btnSound').addEventListener('click', () => {
  SND.on = !SND.on; localStorage.setItem('realm.sound', SND.on ? '1' : '0');
  if (SND.on && sndInit()) { SND.ctx.resume().then(() => { updateAmbient(); SFX.dice(); }).catch(() => {}); } else setAmbient('');
  soundIcon();
});
document.addEventListener('pointerdown', () => { if (SND.on && sndInit() && SND.ctx.state !== 'running') SND.ctx.resume().then(updateAmbient).catch(() => {}); }, { once: false, passive: true });
soundIcon();

// ------------------------------------------------------------------ log
const logEl = $('#log');
function log(k, text) {
  const stick = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 80;
  const d = document.createElement('div');
  d.className = 'm k-' + k;
  d.textContent = text;
  logEl.appendChild(d);
  while (logEl.children.length > 500) logEl.removeChild(logEl.firstChild);
  if (stick || k === 'you') logEl.scrollTop = logEl.scrollHeight;
  return d;
}
function clearTyping() { if (S.typingEl) { S.typingEl.remove(); S.typingEl = null; } }
function setInput(on) { $('#cmd').disabled = !on; $('#sendBtn').disabled = !on; }

function doCmd(text) {
  text = String(text || '').trim(); if (!text) return;
  if (!S.inGame) { if (!S.user) $('#landing').classList.remove('hidden'); return; }
  log('you', '› ' + text);
  send({ t: 'cmd', text });
  if (S.history[S.history.length - 1] !== text) S.history.push(text);
  if (S.history.length > 60) S.history.shift();
  S.hIdx = -1;
}
$('#cmdForm').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#cmd').value; $('#cmd').value = ''; doCmd(v); });
$('#cmd').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowUp' && S.history.length) { e.preventDefault(); S.hIdx = S.hIdx < 0 ? S.history.length - 1 : Math.max(0, S.hIdx - 1); $('#cmd').value = S.history[S.hIdx]; }
  else if (e.key === 'ArrowDown' && S.hIdx >= 0) { e.preventDefault(); S.hIdx++; if (S.hIdx >= S.history.length) { S.hIdx = -1; $('#cmd').value = ''; } else $('#cmd').value = S.history[S.hIdx]; }
});
function prefill(t) { $('#cmd').value = t; $('#cmd').focus(); }

// ------------------------------------------------------------------ panels
const TYPE_NAME = { capital: '王都', city: '城市', town: '镇子', castle: '城堡', village: '村庄', monastery: '修道院', ruin: '废墟' };
const SLOT_LIST = [['weapon', '武器'], ['armor', '护甲'], ['helmet', '头盔'], ['shield', '盾牌'], ['cloak', '披风'], ['mount', '坐骑'], ['relic', '遗物']];
function fmtMoney(v) {
  let c = Math.round((+v || 0) * 100); const g = Math.floor(c / 10000), si = Math.floor((c % 10000) / 100), cu = c % 100;
  return (g ? g + '金' : '') + (si ? si + '银' : '') + (cu ? cu + '铜' : '') || '0铜';
}
function bar(v, color) { return `<div class="bar"><i style="width:${Math.max(0, Math.min(100, v))}%;background:${color}"></i></div>`; }

function renderPrompts() {
  const p = S.me; const el = $('#promptBar');
  if (!p) { el.classList.add('hidden'); return; }
  if (p.offer) {
    el.classList.remove('hidden');
    el.innerHTML = `<div class="pt">🤝 <b>${esc(p.offer.from)}</b> 想以 <b>${esc(p.offer.price)}</b> 卖给你 <b>${esc(p.offer.label)}</b></div>` +
      `<div class="pa"><button class="btn small" data-cmd="成交">成交</button><button class="btn small ghost" style="display:inline-block;margin:0" data-cmd="拒绝">拒绝</button></div>`;
    return;
  }
  if (p.guildInvite) {
    el.classList.remove('hidden');
    el.innerHTML = `<div class="pt">🕊 <b>${esc(p.guildInvite.from)}</b> 邀请你加入结社【<b>${esc(p.guildInvite.name)}</b>】</div>` +
      `<div class="pa"><button class="btn small" data-cmd="结社 加入">应允加入</button></div>`;
    return;
  }
  el.classList.add('hidden');
}

function renderMe() {
  const p = S.me; if (!p) return;
  const sk = p.skills || {};
  let h = '';
  if (p.isNewbie && !S.hideOnboard) {
    h += `<div class="banner fest"><div class="row"><b>⚜ 初入乱世指引</b><span class="chip" data-hide-onboard="1">收起</span></div>` +
      `<div class="dim">先打听当地风声、看看告示委托，或直接点击上方地图前往邻镇经商冒险。</div>` +
      `<div style="margin-top:4px"><span class="chip act" data-cmd="委托">查看告示</span><span class="chip" data-cmd="打听">打听传闻</span><span class="chip" data-cmd="市场">市场行情</span><span class="chip" data-tab-jump="guide">生存指南</span></div></div>`;
  }
  const buffTags = (p.buffs || []).map((b) => `<span class="tag ${b.startsWith('通缉') || b.startsWith('异端') ? 'warn' : b.includes('残魂') || b.startsWith('契书') ? 'fortune' : 'buff'}">${esc(b)}</span>`).join('');
  h += `<div class="row"><b style="color:var(--gold2);font-size:16px">${esc(p.name)}${p.title ? `<span class="tag title">${esc(p.title)}</span>` : ''}${buffTags}</b><span class="dim">${esc(p.race || '')}·${esc(p.bg)}</span></div>`;
  h += `<div class="row"><span class="dim">${p.age ?? '?'}岁 · 家族第${p.gen || 1}代${p.feud ? ' · 家仇：' + esc(p.feud) : ''}</span>${p.sick ? `<span class="tag sick">${esc(typeof p.sick === 'string' ? p.sick : '染疫')}</span>` : ''}</div>`;
  if (p.dead) h += `<div class="sec">已故</div><div class="dim">这位冒险者已经长眠。请为家族选择继承人。</div>`;
  const mh = p.maxHp || 100; const hpPct = p.hp / mh * 100;
  h += `<div class="row"><span>生命</span><span>${p.hp}/${mh}</span></div>${bar(hpPct, hpPct > 50 ? '#8fc27a' : hpPct > 25 ? '#e0b050' : '#e06a55')}`;
  h += `<div class="row"><span>饥饿</span><span>${esc(p.hungerText)}</span></div>${bar(p.hunger, '#d09050')}`;
  h += `<div class="row"><span>疲劳</span><span>${esc(p.fatigueText)}</span></div>${bar(p.fatigue, '#7f9ad0')}`;
  h += `<div class="row"><span>钱囊</span><span style="color:var(--gold2)">${esc(p.goldText || fmtMoney(p.gold))}</span></div>`;
  h += `<div class="row"><span>负重 ${p.load}/${p.cap}</span><span class="dim">战力 ${p.power ?? '—'} · 护甲 ${p.armor ?? 0}</span></div>`;
  h += `<div class="sec">技艺</div><div class="row"><span>武艺 ${sk.combat}</span><span>商贸 ${sk.trade}</span><span>口才 ${sk.speech}</span><span>野外 ${sk.survival}</span></div>`;
  if (p.busy) h += `<div class="sec">正在</div><div>${esc(p.busy.kind)}（还剩约${p.busy.left}小时） <span class="chip" data-cmd="停">停下</span></div>`;
  if (p.travel) h += `<div class="sec">行程</div><div>前往 ${esc(p.travel.dest)}，还有 ${p.travel.left} 段路 <span class="chip" data-cmd="停">停下</span></div>`;
  if (p.service) {
    const v = p.service; const pct = v.next ? Math.round((v.merit - v.prev) / Math.max(1, v.next - v.prev) * 100) : 100;
    h += `<div class="sec">军务 · ${esc(v.faction)}${esc(v.kind)}</div><div class="row"><span>${esc(v.rank)}</span><span>军功 ${v.merit}${v.next ? ' / ' + v.next : ''}</span></div>${bar(pct, '#c9a24a')}`;
    h += `<div class="dim">${esc(v.status)} · 军饷 ${fmtMoney(v.pay)}/天 · 已服役 ${v.days} 天</div><div><span class="chip" data-cmd="军务">军情</span><span class="chip" data-cmd="退伍">退伍</span></div>`;
  }
  if (p.equip) {
    h += `<div class="sec">披挂装备</div><div class="eq-grid">`;
    for (const [sl, label] of SLOT_LIST) {
      const eq = p.equip[sl];
      h += eq
        ? `<div class="eq-item" title="${esc(eq.desc)}"><span><span class="sl">${label}</span>${esc(eq.name)}</span><span class="chip" style="margin:0;padding:0 5px" data-cmd="卸下 ${esc(eq.name)}">卸</span></div>`
        : `<div class="eq-item"><span class="dim"><span class="sl">${label}</span>空</span></div>`;
    }
    h += `</div>`;
  }
  const hasBag = (p.goods && p.goods.length) || (p.items && p.items.length) || (p.relics && p.relics.length);
  h += `<div class="sec">行囊物资 <span class="chip" style="float:right;margin-top:-2px" data-cmd="制作">制作/锻造</span></div>`;
  if (!hasBag) h += `<div class="dim">行囊空空。</div>`;
  else {
    if (p.items && p.items.length) {
      h += `<div>` + p.items.map((it) => {
        const act = it.slot ? `<span class="chip" data-cmd="装备 ${esc(it.name)}">${esc(it.name)}${it.count > 1 ? '×' + it.count : ''} · 装</span>`
          : it.usable ? `<span class="chip" data-cmd="使用 ${esc(it.name)}">${esc(it.name)}${it.count > 1 ? '×' + it.count : ''} · 用</span>`
          : `<span class="dim">${esc(it.name)}${it.count > 1 ? '×' + it.count : ''}</span> `;
        return act;
      }).join('') + `</div>`;
    }
    if (p.goods && p.goods.length) {
      h += `<div>` + p.goods.map((g) => g.food
        ? `<span class="chip" title="点击食用" data-cmd="吃 ${esc(g.name)}">${esc(g.name)}×${g.count}</span>`
        : g.key === 'ale' ? `<span class="chip" title="点击饮用壮胆" data-cmd="喝酒">${esc(g.name)}×${g.count}</span>`
        : `<span class="chip" data-fill="卖 ${esc(g.name)} ">${esc(g.name)}×${g.count}</span>`).join('') + `</div>`;
    }
    if (p.relics && p.relics.length) {
      h += `<div class="dim">古物：` + p.relics.map((r) => `<span class="chip" title="在有商人的城镇可点击出售" data-cmd="卖 ${esc(r.name)}">${esc(r.name)}</span>`).join('') + `</div>`;
    }
  }
  const est = p.estate || {};
  h += `<div class="sec">家业与结社</div>`;
  if (est.claims > 0) h += `<div>· 待领款物 ${est.claims} 笔 <span class="chip act" data-cmd="领取">领取</span></div>`;
  if (est.fief) h += `<div>· 世袭封邑：<b>${esc(est.fief.name)}</b>（税银 ${fmtMoney(est.fief.vault)}） <span class="chip" data-cmd="封邑">治理</span></div>`;
  h += `<div>· 家族私产：${(est.list || []).length ? est.list.map((e) => esc(e.place)).join('、') : '尚无'} <span class="chip" data-cmd="产业">产业/库房</span></div>`;
  if (p.guild) h += `<div>· 结社：【<b>${esc(p.guild.name)}</b>】威名${p.guild.fame} · ${p.guild.members}人 <span class="chip" data-cmd="结社">详情</span><span class="chip" data-fill="社聊 ">社聊…</span></div>`;
  else h += `<div>· 结社：未加入 <span class="chip" data-cmd="结社">查看/创立</span></div>`;
  if (p.soul || p.sys || (p.tmaps && p.tmaps.length)) {
    h += `<div class="sec">奇遇与宿命</div>`;
    if (p.soul) {
      h += `<div class="banner fortune-box"><div class="row"><b>魂 · ${esc(p.soul.name)}</b><span class="dim">余 ${p.soul.daysLeft} 天</span></div>` +
        `<div class="dim">${esc(p.soul.desc)}</div>` +
        `<div style="margin-top:3px"><span class="chip act" data-fill="问魂 ">问魂…</span><span class="chip" data-cmd="问魂">详情</span></div></div>`;
    }
    if (p.sys) {
      const sp = Math.round((p.sys.done / Math.max(1, p.sys.goal)) * 100);
      h += `<div class="banner fortune-box"><div class="row"><b>命运契书</b><span>${p.sys.done}/${p.sys.goal} · 逾期 ${p.sys.fails}/3</span></div>` +
        bar(sp, '#cfa658') +
        `<div>${esc(p.sys.text)} <span class="dim">(${p.sys.n}/${p.sys.need} · 余${p.sys.daysLeft}天 · 赏${esc(p.sys.reward)})</span></div>` +
        `<div style="margin-top:3px"><span class="chip" data-cmd="系统">详情</span><span class="chip" data-cmd="系统 放弃">放弃契书</span></div></div>`;
    }
    if (p.tmaps && p.tmaps.length) {
      for (const tm of p.tmaps) {
        h += `<div class="banner"><div class="row"><b>🗺 ${esc(tm.name)}</b><span class="dim">${tm.tier}阶 · (${tm.cx},${tm.cy})</span></div>` +
          `<div class="dim">${esc(tm.clue)}</div>` +
          `<div style="margin-top:3px">${tm.nearHere ? `<span class="chip act" data-cmd="挖宝">就在附近·立即挖宝</span>` : `<span class="chip" data-cmd="去 @${tm.cx},${tm.cy}">前往搜寻圈</span>`}<span class="chip" data-cmd="藏宝图">宝图详情</span></div></div>`;
      }
    }
  }
  if (p.party) h += `<div class="sec">队伍</div><div>跟随 ${esc(p.party)} <span class="chip" data-cmd="离队">离队</span></div>`;
  h += `<div class="sec">委托（${p.contracts.length}）</div>`;
  h += p.contracts.length ? p.contracts.map((c) => `<div>· ${esc(c.text)} <span class="dim">@${esc(c.where)}</span> <span class="chip" data-cmd="放弃 ${esc(c.id)}">放弃</span></div>`).join('') : '<div class="dim">暂无。去城镇的告示板看看。</div>';
  $('#tab-me').innerHTML = h;
}

function renderHere() {
  const p = S.me; if (!p) return;
  const st = p.sid != null && S.map ? S.map.settlements[p.sid] : null;
  let h = `<div style="font-size:16px;color:var(--gold2)">${esc(p.place)}</div><div class="dim">${p.faction ? '属于 ' + esc(p.faction) : '荒野'} · 坐标 ${p.x},${p.y}</div>`;
  h += `<div class="dim">${esc(p.time)} · ${esc(p.weather)}</div>`;
  if (p.here.tourney) h += `<div class="banner fest">🎺 <b>比武大会正在举行！</b> 连胜三轮夺取重赏 <span class="chip act" data-cmd="比武">下场比武</span></div>`;
  if (p.here.fair) h += `<div class="banner fest">⚖ <b>免税大集开办中！</b> 行商买卖大幅减免行税 <span class="chip act" data-cmd="市场">进入市场</span></div>`;
  if (p.here.npcs.length) h += `<div class="sec">人物（点击交谈）</div>` + p.here.npcs.map((n) => `<span class="chip" data-fill="交谈 ${esc(n.name)} ">${esc(n.title)}${esc(n.name)}</span>`).join('');
  if (p.here.players.length) {
    h += `<div class="sec">同地冒险者（${p.here.players.length}人） <span class="chip" data-fill="说 ">对大家说…</span></div>`;
    h += p.here.players.map((n) => `<div style="margin:3px 0"><b>${esc(n)}</b> ` +
      `<span class="chip" data-fill="密 ${esc(n)} ">密聊</span>` +
      `<span class="chip" data-fill="给 ${esc(n)} ">给予</span>` +
      `<span class="chip" data-fill="交易 ${esc(n)} ">交易</span>` +
      `<span class="chip" data-cmd="跟随 ${esc(n)}">跟随</span>` +
      (p.sid == null ? `<span class="chip" style="border-color:var(--red);color:var(--red)" data-cmd="打劫 ${esc(n)}">打劫</span>` : '') +
      `</div>`).join('');
  } else h += `<div class="sec">冒险者</div><div class="dim">这里没有其他冒险者。</div>`;
  if (p.sid != null && st && st.type !== 'ruin') {
    const big = ['town', 'city', 'capital'].includes(st.type);
    const recruit = ['town', 'city', 'castle', 'capital'].includes(st.type) && !p.service;
    const acts = [
      ['市场', '市场'], ['商店', '商店'], ['制作', '制作'], ['委托', '委托'],
      ...(big ? [['发布委托', '发布']] : []),
      ['产业/库房', '产业'], ['拜见领主', '拜见'],
      ['打听传闻', '打听'], [`留言板${p.here.notes ? '(' + p.here.notes + ')' : ''}`, '留言'],
      ...(p.here.hasInn ? [['赌骰', '赌骰'], ['喝麦酒', '喝酒'], ['听吟游诗人', '听曲']] : []),
      ...(p.here.hasChurch ? [['祈祷', '祈祷'], ['施舍', '施舍']] : []),
      ['打工', '打工'], ['交付委托', '交付'], ['骨卜', '占卜'],
      ...(p.estate?.claims ? [['领取款物', '领取']] : []),
      ...(recruit ? [['参军', '参军']] : []),
    ];
    h += `<div class="sec">此地可做</div>` + acts.map(([label, cmd]) => `<span class="chip" data-cmd="${cmd}">${esc(label)}</span>`).join('');
    if (p.estate?.here?.house) {
      h += `<div class="banner" style="margin-top:8px"><b>本地宅院库房</b> · 库银 ${fmtMoney(p.estate.here.gold)}<br>` +
        `<span class="chip" data-fill="存入 ">存入…</span><span class="chip" data-fill="取出 ">取出…</span><span class="chip" data-cmd="产业">查看库房</span></div>`;
    }
  } else if (st && st.type === 'ruin') {
    const torches = (p.items || []).find((i) => i.key === 'torch');
    h += `<div class="sec">古迹行动</div>` + (p.delve ? `<div class="dim">你正身处遗迹第${p.delve.depth}/${p.delve.max}层。</div><span class="chip" data-cmd="撤离">撤离遗迹</span>`
      : `<div class="dim">${torches ? `火把×${torches.count}` : '身上没有火把（摸黑检定-3，可用木材“制作 火把”）'}</div><span class="chip act" data-cmd="探索">深入古墓</span><span class="chip" data-cmd="占卜">骨卜宝气</span><span class="chip" data-cmd="搜索">侦察四周</span><span class="chip" data-cmd="休息">露宿</span>`);
  } else {
    const canDig = (p.tmaps || []).some((t) => t.nearHere);
    h += `<div class="sec">荒野行动</div>` + (canDig ? `<span class="chip act" data-cmd="挖宝">挖宝</span>` : '') + ['打猎', '采集', '搜索', '占卜', '制作', '休息'].map((c) => `<span class="chip" data-cmd="${c}">${c}</span>`).join('');
  }
  $('#tab-here').innerHTML = h;
}

function renderWorld() {
  const o = S.overview; if (!o) return;
  let h = `<div class="dim">${esc(o.time)} · ${esc(o.season)}季 · 在线冒险者 ${o.online ?? 0} 人</div>`;
  if (o.arc && o.arc.kind === 'blight') {
    const a = o.arc;
    h += `<div class="banner blight-box"><div class="row"><b>☠ 天地浩劫 · 枯萎蔓延</b><span class="dim">灾源 ${a.power}/${a.maxPower}</span></div>` +
      `<div>黑雾自 <b>${esc(a.ruin)}</b> 涌出，已侵蚀 ${a.tiles} 处荒野。深入古墓斩灭灾源方可令大地回春。</div>` +
      (S.inGame ? `<div style="margin-top:4px"><span class="chip act" data-cmd="去 ${esc(a.ruin)}">前往${esc(a.ruin)}</span></div>` : '') + `</div>`;
  }
  if (o.events && o.events.length) {
    h += `<div class="sec">天下盛事与烽火</div>`;
    h += o.events.map((ev) => {
      const icon = ev.kind === 'blight' ? '☠' : ev.kind === 'tourney' ? '🏆' : ev.kind === 'fair' ? '⚖' : '🔥';
      const sName = S.map && S.map.settlements[ev.sid] ? S.map.settlements[ev.sid].name : '';
      return `<div style="margin:3px 0">${icon} ${esc(ev.text)} ${sName && S.inGame ? `<span class="chip" data-cmd="去 ${esc(sName)}">前往</span>` : ''}</div>`;
    }).join('');
  }
  h += `<div class="sec">诸国</div>`;
  h += (o.factions || []).map((f) => `<div class="fac"><span class="sw" style="background:${esc(f.color)}"></span><div><b>${esc(f.name)}</b> <span class="dim">${esc(f.ruler)}</span><br><span class="dim">${f.settlements}处领地 · 约${f.pop}人${f.wars.length ? ' · <span style="color:var(--red)">正与' + f.wars.map(esc).join('、') + '交战</span>' : ''}</span></div></div>`).join('');
  if (o.guilds && o.guilds.length) {
    h += `<div class="sec">知名结社与佣兵团</div>` + o.guilds.map((g) => `<div class="row"><span>【<b>${esc(g.name)}</b>】<span class="dim">驻${esc(g.hq)}</span></span><span class="dim">${g.members}人 · 威名${g.fame}</span></div>`).join('');
  }
  if (o.ballads && o.ballads.length) {
    h += `<div class="sec">酒馆传唱的歌谣</div>` + o.ballads.map((b) => `<div class="ballad"><div><b>《${esc(b.title || '无名小调')}》</b> <span class="dim">${esc(b.date)} · ${esc(b.place)}</span></div><div class="verse">${esc(b.verse)}</div></div>`).join('');
  }
  h += `<div class="sec">图例</div><div class="dim">■ 王都　□ 城市　● 镇　▲ 城堡　· 村庄　✚ 修道院　✕ 废墟　▸ 军队　▪ 商队<br>红圈：被围城　金圈：比武大会　青圈：免税大集　暗赤双环：枯萎之源<br>灰褐斑块：焦土　暗灰黑斑：枯萎之地　金虚线圈：藏宝图搜寻区</div>`;
  $('#tab-world').innerHTML = h;
  $('#tab-chron').innerHTML = `<div class="dim" style="margin-bottom:8px">天下大事（最近）</div><div class="chron">` + (o.chronicle || []).map((c) => `<p class="imp${c.imp}"><span class="d">${esc(c.date)}</span>${esc(c.text)}</p>`).join('') + '</div>';
  $('#online').textContent = `在线 ${o.online ?? 0}`;
  if (!S.me) $('#clock').textContent = o.time;
  $('#landingStats').innerHTML = `<div class="sec">此刻的天下 · ${esc(o.time)}</div>` + (o.factions || []).map((f) => `<div class="fac"><span class="sw" style="background:${esc(f.color)}"></span>${esc(f.name)} · ${esc(f.ruler)}${f.wars.length ? ' · <span style="color:var(--red)">战争中</span>' : ''}</div>`).join('') +
    ((o.chronicle || [])[0] ? `<div style="margin-top:8px">最近：${esc(o.chronicle[0].date)} ${esc(o.chronicle[0].text)}</div>` : '');
}

function renderGuide() {
  $('#tab-guide').innerHTML = [
    `<div class="guide-sec"><b>⚜ 自行运转的中世纪世界</b>这片大陆的四季农时、物价涨跌、商队往来、饥荒瘟疫与列国战争都按真实逻辑昼夜推演。消息要靠旅人与商队沿路传播（<span class="chip" data-cmd="打听">打听</span>），点击地图任意地点即可寻路出行。</div>`,
    `<div class="guide-sec"><b>🪙 货币、行商与手艺</b>1金 = 100银，1银 = 100铜。在<span class="chip" data-cmd="市场">市场</span>观察紧缺（↑↑）与积压（↓↓）商品跨城贩运；秋日大集与自由市民特许皆可减税。收集铁矿、毛皮、草药可随时<span class="chip" data-cmd="制作">制作</span>药膏、斗篷或借铁匠炉精锻兵甲。</div>`,
    `<div class="guide-sec"><b>🎲 D20 骰子与五大种族</b>战斗、逃跑、谈判、遗迹探索与酒馆<span class="chip" data-cmd="赌骰">赌骰</span>均投掷 D20（20点大成功，1点大失败；半身人可重掷1点）。长矛长戟克野兽，锤枷克巨怪，弓弩首回合先手，战前可用磨刀石或饮麦酒壮胆。</div>`,
    `<div class="guide-sec"><b>⚔ 从军、封爵与世袭封邑</b>在市镇或大城<span class="chip" data-cmd="参军">参军</span>随大军出征或守城攒军功，或靠剿匪讨逆积累国家声望，赴王都<span class="chip" data-cmd="拜见">拜见</span>君主——可获封<b>骑士</b>乃至世袭<b>男爵</b>，领受村庄<span class="chip" data-cmd="封邑">封邑</span>收税、赈灾与募兵！</div>`,
    `<div class="guide-sec"><b>🏰 置业、结社与家族传承</b>在城镇<span class="chip" data-cmd="产业">置业</span>购置宅院库房、铺面与田庄，既能安全屯放金银兵甲，又能每日收租。可创立<span class="chip" data-cmd="结社">结社</span>共享舆图、在告示板<span class="chip" data-cmd="发布">发布</span>玩家契约。角色终会衰老病逝，而房产、库藏与男爵封邑将由子嗣世代继承！</div>`,
    `<div class="guide-sec"><b>🕯 古墓探险与低魔秘术</b>来到废墟<span class="chip" data-cmd="探索">探索</span>即可逐层深入（3~5层）：每层遇到机关、宝箱、守墓亡灵或异教祭坛，都要你掷骰抉择；越深越险，最底层的王陵守卫守着古王长剑、秘银锁甲等古墓珍品。随时可<span class="chip" data-cmd="撤离">撤离</span>带走战利品，战败则行囊尽失。火把照明，夜视魔药、铁血秘药、古符护石等秘术奇效非凡——但<span class="chip" data-cmd="占卜">占卜</span>、炼秘药、拿异教供品都会招来教会的<b>异端嫌疑</b>，进城可能被盘问罚款，需多<span class="chip" data-cmd="祈祷">祈祷</span>施舍洗刷。你的壮举会被吟游诗人谱成歌谣，在酒馆<span class="chip" data-cmd="听曲">听曲</span>即可听到。</div>`,
    `<div class="guide-sec"><b>🗺 大陆变迁与罕世奇遇</b>战火、盛夏山火与春汛决堤会真实改变地貌（产生焦土或临时沼泽，并影响当地农林产出）；繁华大城会开垦荒林。偶发的全服主线浩劫<b>【枯萎蔓延】</b>会从某座古遗迹扩散枯土，深入讨伐墓底灾源即可荡平并得重赏与传唱。荒野行旅、搜索或讨伐首领有极低机缘触发四大奇遇：<b>藏宝图</b>（金虚线圈内<span class="chip" data-cmd="挖宝">挖宝</span>）、第七槽<b>奇遇遗物</b>、<b>命运契书</b>（<span class="chip" data-cmd="系统">系统</span>五轮试炼）、<b>大能古魂附体</b>（<span class="chip" data-cmd="问魂">问魂</span>对谈与离别赠技）。</div>`,
    `<div class="dim">完整指令集可随时点击 <span class="chip" data-cmd="帮助">帮助</span> 查看。右上角 🔊 可开关音效。</div>`,
  ].join('');
}

function updateClock() { if (S.me) { $('#clock').textContent = S.me.time; $('#wx').textContent = S.me.weather; } }
function renderEnc() {
  const e = S.me && S.me.enc; const d = S.me && S.me.delve; const el = $('#enc');
  if (!e && !d) { el.classList.add('hidden'); el.classList.remove('delve'); return; }
  el.classList.remove('hidden');
  if (e) {
    el.classList.remove('delve');
    el.innerHTML = `<div class="t">⚠ ${esc(e.text)}</div>` + e.opts.map((o) => `<button class="btn small" data-cmd="${esc(o)}">${esc(o)}</button>`).join('');
    return;
  }
  el.classList.add('delve');
  const pips = Array.from({ length: d.max }, (_, i) => `<i class="${i < d.depth - 1 ? 'done' : i === d.depth - 1 ? 'cur' : ''}"></i>`).join('');
  const loot = `${esc(d.gold)}${d.relics ? ` · 古物${d.relics}件` : ''}${d.items && d.items.length ? ` · ${d.items.map(esc).join('、')}` : ''}`;
  el.innerHTML = `<div class="dh"><b>🕯 ${esc(d.place)} · 第${d.depth}/${d.max}层 · ${esc(d.room)}</b><span class="pips">${pips}</span></div>` +
    `<div class="t">${esc(d.text)}</div><div class="dim" style="margin:2px 0 6px">照明：${esc(d.light)}　行囊：${loot}</div>` +
    (d.lock ? '<div class="dim">⚔ 刀光剑影之中……</div>' : d.opts.map((o) => `<button class="btn small${o === '撤离' ? ' ghost' : ''}" data-cmd="${o === '撤离' ? '撤离' : '探索 ' + esc(o)}">${esc(o)}</button>`).join(''));
}
function renderQuick() {
  const p = S.me; if (!p) return;
  const st = p.sid != null && S.map ? S.map.settlements[p.sid] : null;
  let cmds;
  const recruit = st && ['town', 'city', 'castle', 'capital'].includes(st.type);
  if (p.dead) cmds = ['家谱', '史书', '帮助'];
  else if (p.delve) cmds = ['撤离', '状态', '背包', '用药', '吃', '帮助'];
  else if (p.service) cmds = ['军务', '看', '状态', '背包', '打听', '休息', '吃', '用药', '家谱', '退伍', '帮助'];
  else if (p.busy || p.travel) cmds = ['停', '看', '状态', '背包', '打听', '地图', '帮助'];
  else if (st && st.type === 'ruin') cmds = ['看', '探索', '占卜', '搜索', '状态', '背包', '休息', '吃', '地图', '帮助'];
  else if (st) cmds = ['看', '状态', '市场', '商店', '制作', '委托', ...(p.here?.tourney ? ['比武'] : []), '产业', '拜见', '打听', ...(p.here?.hasInn ? ['听曲'] : []), '留言', '交付', '打工', ...(recruit ? ['参军'] : []), '休息', '吃', '帮助'];
  else cmds = ['看', ...((p.tmaps || []).some((t) => t.nearHere) ? ['挖宝'] : []), '状态', '搜索', '打猎', '采集', '占卜', '制作', '休息', '吃', '用药', '地图', '帮助'];
  const key = cmds.join();
  if ($('#quick').dataset.key === key) return;
  $('#quick').dataset.key = key;
  $('#quick').innerHTML = cmds.map((c) => `<button class="btn" data-cmd="${c}">${c}</button>`).join('');
  logEl.scrollTop = logEl.scrollHeight;
}
document.addEventListener('click', (e) => {
  const ho = e.target.closest('[data-hide-onboard]'); if (ho) { S.hideOnboard = true; renderMe(); return; }
  const tj = e.target.closest('[data-tab-jump]'); if (tj) { switchTab(tj.dataset.tabJump); return; }
  const c = e.target.closest('[data-cmd]'); if (c) { doCmd(c.dataset.cmd); return; }
  const f = e.target.closest('[data-fill]'); if (f) prefill(f.dataset.fill);
});
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
renderGuide();

// ------------------------------------------------------------------ map
const BIOME = { D: '#18304a', S: '#24476a', L: '#356a8c', P: '#8d9a5a', G: '#a8aa6c', F: '#4d6c38', T: '#3a5a42', H: '#8d7c58', M: '#77695e', N: '#e6e6ec', W: '#55684a', U: '#9ba49c', X: '#5a4a3e', B: '#3b3a2e' };
const BIOME_NAME = { D: '深海', S: '近海', L: '湖泊', P: '平原', G: '草原', F: '森林', T: '针叶林', H: '丘陵', M: '山地', N: '雪峰', W: '沼泽', U: '冻原', X: '焦土', B: '枯萎之地' };
function biomeChar(i) { return (S.pol && S.pol.terr && S.pol.terr[i]) || S.map.biome[i]; }
const TS = 16; // offscreen tile size
const canvas = $('#map'), ctx = canvas.getContext('2d');
let base = null, terr = null, nearestS = null, river = null, road = null, tileAt = null;
const view = { scale: 1, ox: 0, oy: 0 };

function b64(s) { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); }
function hash(i) { let x = (i * 374761393) ^ 0x5bd1e995; x = (x ^ (x >>> 13)) * 1274126177; return ((x ^ (x >>> 16)) >>> 0) / 4294967296; }
function shade(hex, f) { const n = parseInt(hex.slice(1), 16); const r = Math.min(255, ((n >> 16) & 255) * f), g = Math.min(255, ((n >> 8) & 255) * f), b = Math.min(255, (n & 255) * f); return `rgb(${r | 0},${g | 0},${b | 0})`; }

function prepMap() {
  const M = S.map; const { W, H } = M;
  S.terrV = S.pol?.terrV ?? 0;
  river = b64(M.river); road = b64(M.road);
  tileAt = new Int32Array(W * H).fill(-1);
  for (const s of M.settlements) tileAt[s.y * W + s.x] = s.id;
  // nearest settlement (for territory shading)
  nearestS = new Int32Array(W * H).fill(-1);
  for (let i = 0; i < W * H; i++) {
    const b = M.biome[i]; if (b === 'D' || b === 'S' || b === 'L') continue;
    const x = i % W, y = (i / W) | 0; let best = -1, bd = 7.5 * 7.5;
    for (const s of M.settlements) { if (s.type === 'ruin') continue; const d = (s.x - x) ** 2 + (s.y - y) ** 2; if (d < bd) { bd = d; best = s.id; } }
    nearestS[i] = best;
  }
  base = document.createElement('canvas'); base.width = W * TS; base.height = H * TS;
  const g = base.getContext('2d');
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = (i / W) | 0, b = biomeChar(i);
    g.fillStyle = shade(BIOME[b] || '#000', 0.9 + hash(i) * 0.2);
    g.fillRect(x * TS, y * TS, TS, TS);
    if (b === 'M' || b === 'H') { g.fillStyle = 'rgba(0,0,0,.18)'; g.beginPath(); const cx = x * TS + TS / 2, cy = y * TS + TS / 2, r = b === 'M' ? 6 : 4; g.moveTo(cx - r, cy + r / 1.5); g.lineTo(cx, cy - r / 1.2); g.lineTo(cx + r, cy + r / 1.5); g.fill(); }
    if ((b === 'F' || b === 'T') && hash(i + 99) > 0.4) { g.fillStyle = 'rgba(0,0,0,.2)'; g.beginPath(); g.arc(x * TS + 4 + hash(i + 7) * 8, y * TS + 4 + hash(i + 3) * 8, 2.6, 0, 7); g.fill(); }
    if (b === 'X') { g.fillStyle = 'rgba(20,12,8,.38)'; g.fillRect(x * TS + 3 + hash(i + 5) * 6, y * TS + 4 + hash(i + 11) * 6, 4, 2); g.fillStyle = 'rgba(180,95,45,.25)'; g.fillRect(x * TS + 8, y * TS + 10, 2, 2); }
    if (b === 'B') { g.strokeStyle = 'rgba(12,10,8,.5)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x * TS + 3, y * TS + 12); g.lineTo(x * TS + 8, y * TS + 6); g.lineTo(x * TS + 13, y * TS + 10); g.stroke(); }
  }
  // rivers & roads as connected strokes
  const link = (arr, style, width, dash) => {
    g.strokeStyle = style; g.lineWidth = width; g.setLineDash(dash || []); g.lineCap = 'round';
    g.beginPath();
    for (let i = 0; i < W * H; i++) {
      if (!arr[i]) continue; const x = i % W, y = (i / W) | 0;
      for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) {
        const nx = x + dx, ny = y + dy; if (nx < 0 || ny >= H || nx >= W) continue;
        const j = ny * W + nx; if (!arr[j]) continue;
        if (dx && dy && (arr[y * W + nx] || arr[ny * W + x])) continue; // avoid diagonal duplicates
        g.moveTo(x * TS + TS / 2, y * TS + TS / 2); g.lineTo(nx * TS + TS / 2, ny * TS + TS / 2);
      }
    }
    g.stroke(); g.setLineDash([]);
  };
  link(river, '#4a86b4', 3);
  link(road, 'rgba(70,45,20,.85)', 2, [4, 3]);
  buildTerritory();
  resizeMap();
}
function buildTerritory() {
  if (!S.map || !S.pol) return;
  const M = S.map; const { W, H } = M;
  terr = document.createElement('canvas'); terr.width = W * TS; terr.height = H * TS;
  const g = terr.getContext('2d');
  for (let i = 0; i < W * H; i++) {
    const s = nearestS[i]; if (s < 0) continue;
    const f = S.pol.own[s]; const col = S.pol.colors[f]; if (!col) continue;
    g.fillStyle = col; g.globalAlpha = 0.28; g.fillRect((i % W) * TS, ((i / W) | 0) * TS, TS, TS);
    // border
    const x = i % W, y = (i / W) | 0; g.globalAlpha = 0.85; g.fillStyle = col;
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
  const w = canvas.parentElement.clientWidth;
  const dpr = window.devicePixelRatio || 1;
  const h = Math.round(w * S.map.H / S.map.W);
  canvas.style.height = h + 'px';
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  clampView(); drawMap();
}
window.addEventListener('resize', resizeMap);
function cell() { return canvas.width / S.map.W * view.scale; }
function clampView() {
  const c = cell(); const mw = S.map.W * c, mh = S.map.H * c;
  view.ox = Math.min(0, Math.max(canvas.width - mw, view.ox));
  view.oy = Math.min(0, Math.max(canvas.height - mh, view.oy));
}
function known(x, y) {
  if (!S.inGame || !S.fog) return true;
  const i = y * S.map.W + x; return !!(S.fog[i >> 3] & (1 << (i & 7)));
}
let raf = 0, fogCanvas = null;
function buildFog() {
  const M = S.map;
  fogCanvas = document.createElement('canvas'); fogCanvas.width = M.W; fogCanvas.height = M.H; fogCanvas._src = S.fog;
  const g = fogCanvas.getContext('2d'); const img = g.createImageData(M.W, M.H);
  for (let i = 0; i < M.W * M.H; i++) { img.data[i * 4] = 10; img.data[i * 4 + 1] = 8; img.data[i * 4 + 2] = 5; img.data[i * 4 + 3] = (S.fog[i >> 3] & (1 << (i & 7))) ? 0 : 236; }
  g.putImageData(img, 0, 0);
}
function drawMap() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); }
function render() {
  if (!base || !S.map) return;
  const M = S.map, c = cell(), dpr = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0a0806'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(base, view.ox, view.oy, M.W * c, M.H * c);
  if (S.showPol && terr) ctx.drawImage(terr, view.ox, view.oy, M.W * c, M.H * c);
  // fog
  if (S.inGame && S.fog) {
    if (!fogCanvas || fogCanvas._src !== S.fog) buildFog();
    ctx.drawImage(fogCanvas, view.ox, view.oy, M.W * c, M.H * c);
  }
  const P = (x, y) => [view.ox + (x + 0.5) * c, view.oy + (y + 0.5) * c];
  // travel path
  if (S.me && S.me.travel && S.me.travel.path) {
    ctx.strokeStyle = 'rgba(240,210,138,.9)'; ctx.lineWidth = 2 * dpr; ctx.setLineDash([4 * dpr, 4 * dpr]); ctx.beginPath();
    S.me.travel.path.forEach((i, k) => { const [px, py] = P(i % M.W, (i / M.W) | 0); k ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.stroke(); ctx.setLineDash([]);
  }
  // settlements (markers first, then collision-culled priority labels)
  const sieges = new Set(S.pol ? S.pol.sieges : []);
  const tourneys = new Set(S.pol && S.pol.tourneys ? S.pol.tourneys : []);
  const fairs = new Set(S.pol && S.pol.fairs ? S.pol.fairs : []);
  const fs = Math.max(10, Math.min(13.5, c * 1.15)) * (dpr > 1 ? dpr * 0.85 : 1);
  ctx.font = `600 ${fs}px 'Noto Serif SC', 'Songti SC', serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const labelCands = [];
  const prioOf = { capital: 1, city: 2, castle: 3, town: 4, monastery: 5, village: 6, ruin: 7 };
  for (const s of M.settlements) {
    if (!known(s.x, s.y)) continue;
    const [px, py] = P(s.x, s.y); const owner = S.pol ? S.pol.own[s.id] : null; const col = (S.pol && S.pol.colors[owner]) || '#bbb';
    const r = Math.max(2.5 * dpr, c * ({ capital: 0.55, city: 0.45, town: 0.38, castle: 0.42, village: 0.24, monastery: 0.34, ruin: 0.3 }[s.type]));
    ctx.lineWidth = 1.2 * dpr; ctx.strokeStyle = '#120d08'; ctx.fillStyle = s.type === 'ruin' ? '#9a8f80' : col;
    ctx.beginPath();
    if (s.type === 'capital' || s.type === 'city') { ctx.rect(px - r, py - r, r * 2, r * 2); ctx.fill(); ctx.stroke(); if (s.type === 'capital') { ctx.fillStyle = '#f0d28a'; ctx.fillRect(px - r / 2.5, py - r / 2.5, r / 1.25, r / 1.25); } }
    else if (s.type === 'castle') { ctx.moveTo(px, py - r); ctx.lineTo(px + r, py + r * 0.8); ctx.lineTo(px - r, py + r * 0.8); ctx.closePath(); ctx.fill(); ctx.stroke(); }
    else if (s.type === 'monastery') { ctx.fillRect(px - r / 3, py - r, r / 1.5, r * 2); ctx.fillRect(px - r, py - r / 3, r * 2, r / 1.5); }
    else if (s.type === 'ruin') { ctx.strokeStyle = '#d8ccb8'; ctx.lineWidth = 1.6 * dpr; ctx.moveTo(px - r, py - r); ctx.lineTo(px + r, py + r); ctx.moveTo(px + r, py - r); ctx.lineTo(px - r, py + r); ctx.stroke(); }
    else { ctx.arc(px, py, r, 0, 7); ctx.fill(); ctx.stroke(); }
    if (sieges.has(s.id)) { ctx.strokeStyle = '#ff4030'; ctx.lineWidth = 2 * dpr; ctx.beginPath(); ctx.arc(px, py, r + 4 * dpr, 0, 7); ctx.stroke(); }
    else if (tourneys.has(s.id)) { ctx.strokeStyle = '#f5c84c'; ctx.lineWidth = 2 * dpr; ctx.beginPath(); ctx.arc(px, py, r + 4 * dpr, 0, 7); ctx.stroke(); }
    else if (fairs.has(s.id)) { ctx.strokeStyle = '#7fc8bc'; ctx.lineWidth = 1.8 * dpr; ctx.beginPath(); ctx.arc(px, py, r + 3.5 * dpr, 0, 7); ctx.stroke(); }
    if (S.pol && S.pol.blightSrc === s.id) { ctx.strokeStyle = '#d4533b'; ctx.lineWidth = 1.8 * dpr; ctx.beginPath(); ctx.arc(px, py, r + 5 * dpr, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.arc(px, py, r + 8.5 * dpr, 0, 7); ctx.stroke(); }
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
    ctx.lineWidth = 3 * dpr; ctx.strokeStyle = 'rgba(10,8,5,.88)'; ctx.strokeText(s.name, px, ty);
    ctx.fillStyle = prio === 0 ? '#ffe699' : s.type === 'capital' ? '#f0d28a' : '#efe6d2'; ctx.fillText(s.name, px, ty);
  }
  // merchant caravans on the road (spectators see all; players see those on explored land)
  if (S.pol && S.pol.caravans) for (const cv of S.pol.caravans) {
    if (S.inGame && S.me && !known(cv.x, cv.y)) continue;
    const [px, py] = P(cv.x, cv.y); const w2 = Math.max(3.2 * dpr, c * 0.36), h2 = w2 * 0.62;
    ctx.fillStyle = (cv.f != null && S.pol.colors[cv.f]) || '#c9a24a'; ctx.strokeStyle = '#1a1208'; ctx.lineWidth = 1 * dpr;
    ctx.fillRect(px - w2, py - h2, w2 * 2, h2 * 1.4); ctx.strokeRect(px - w2, py - h2, w2 * 2, h2 * 1.4);
    ctx.fillStyle = '#2a1d10';
    ctx.beginPath(); ctx.arc(px - w2 * 0.55, py + h2 * 0.55, h2 * 0.42, 0, 7); ctx.arc(px + w2 * 0.55, py + h2 * 0.55, h2 * 0.42, 0, 7); ctx.fill();
  }
  // armies (spectators see all; players only nearby)
  if (S.pol) for (const a of S.pol.armies) {
    if (S.inGame && S.me && Math.max(Math.abs(a.x - S.me.x), Math.abs(a.y - S.me.y)) > 3) continue;
    const [px, py] = P(a.x, a.y); const col = S.pol.colors[a.f] || '#ccc'; const r = Math.max(4 * dpr, c * 0.5);
    ctx.fillStyle = col; ctx.strokeStyle = '#000'; ctx.lineWidth = 1 * dpr;
    ctx.beginPath(); ctx.moveTo(px - r * 0.4, py - r); ctx.lineTo(px + r, py - r * 0.5); ctx.lineTo(px - r * 0.4, py); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(px - r * 0.4, py - r); ctx.lineTo(px - r * 0.4, py + r * 0.6); ctx.stroke();
  }
  // treasure map search circles
  if (S.me && S.me.tmaps && S.me.tmaps.length) {
    for (const tm of S.me.tmaps) {
      const [px, py] = P(tm.cx, tm.cy);
      ctx.save();
      ctx.strokeStyle = '#f5c84c'; ctx.lineWidth = 1.8 * dpr; ctx.setLineDash([4 * dpr, 3 * dpr]);
      ctx.beginPath(); ctx.arc(px, py, c * 2.1, 0, 7); ctx.stroke();
      ctx.setLineDash([]);
      const xr = Math.max(3.5 * dpr, c * 0.35);
      ctx.beginPath(); ctx.moveTo(px - xr, py - xr); ctx.lineTo(px + xr, py + xr); ctx.moveTo(px + xr, py - xr); ctx.lineTo(px - xr, py + xr); ctx.stroke();
      ctx.restore();
    }
  }
  // player
  if (S.me) {
    const [px, py] = P(S.me.x, S.me.y); const t = (performance.now() / 600) % 1;
    ctx.strokeStyle = `rgba(240,210,138,${1 - t})`; ctx.lineWidth = 2 * dpr; ctx.beginPath(); ctx.arc(px, py, c * 0.5 + t * c * 1.2, 0, 7); ctx.stroke();
    ctx.fillStyle = '#ffe9a8'; ctx.strokeStyle = '#2a1a08'; ctx.beginPath(); ctx.arc(px, py, Math.max(3 * dpr, c * 0.32), 0, 7); ctx.fill(); ctx.stroke();
    drawMap(); // keep pulsing
  }
}
function tileFromEvent(e) {
  const r = canvas.getBoundingClientRect(); const dpr = canvas.width / r.width;
  const mx = (e.clientX - r.left) * dpr, my = (e.clientY - r.top) * dpr; const c = cell();
  return { x: Math.floor((mx - view.ox) / c), y: Math.floor((my - view.oy) / c), mx, my };
}
let drag = null;
canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy, moved: false }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  if (drag) {
    const dpr = canvas.width / canvas.getBoundingClientRect().width;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 5) drag.moved = true;
    if (drag.moved) { view.ox = drag.ox + dx * dpr; view.oy = drag.oy + dy * dpr; clampView(); drawMap(); }
  }
  tip(e);
});
canvas.addEventListener('pointerup', (e) => {
  const d = drag; drag = null; if (!d || d.moved || !S.map) return;
  const { x, y } = tileFromEvent(e); if (x < 0 || y < 0 || x >= S.map.W || y >= S.map.H) return;
  if (!S.inGame) return;
  const sid = tileAt[y * S.map.W + x];
  if (sid >= 0 && known(x, y)) doCmd('去 ' + S.map.settlements[sid].name); else doCmd(`去 @${x},${y}`);
});
canvas.addEventListener('pointerleave', () => $('#mapTip').classList.add('hidden'));
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(e.deltaY < 0 ? 1.25 : 0.8, tileFromEvent(e)); }, { passive: false });
function zoomAt(f, pt) {
  const ns = Math.max(1, Math.min(4, view.scale * f)); const k = ns / view.scale;
  view.ox = pt.mx - (pt.mx - view.ox) * k; view.oy = pt.my - (pt.my - view.oy) * k; view.scale = ns; clampView(); drawMap();
}
$('#mZoomIn').addEventListener('click', () => zoomAt(1.3, { mx: canvas.width / 2, my: canvas.height / 2 }));
$('#mZoomOut').addEventListener('click', () => zoomAt(1 / 1.3, { mx: canvas.width / 2, my: canvas.height / 2 }));
function tip(e) {
  if (!S.map) return; const { x, y } = tileFromEvent(e); const el = $('#mapTip');
  if (x < 0 || y < 0 || x >= S.map.W || y >= S.map.H) { el.classList.add('hidden'); return; }
  let t;
  if (!known(x, y)) t = '未知之地';
  else {
    const i = y * S.map.W + x; const sid = tileAt[i];
    t = BIOME_NAME[biomeChar(i)] + (river[i] ? ' · 河流' : '') + (road[i] ? ' · 道路' : '');
    if (sid >= 0) {
      const s = S.map.settlements[sid];
      const f = S.pol && S.overview ? (S.overview.factions.find((q) => q.id === S.pol.own[sid]) || {}).name : '';
      const flags = [];
      if (S.pol?.sieges?.includes(sid)) flags.push('<span style="color:var(--red)">[围城]</span>');
      if (S.pol?.tourneys?.includes(sid)) flags.push('<span style="color:var(--gold2)">[比武大会]</span>');
      if (S.pol?.fairs?.includes(sid)) flags.push('<span style="color:var(--cyan)">[免税大集]</span>');
      if (S.pol?.blightSrc === sid) flags.push('<span style="color:var(--red)">[枯萎之源]</span>');
      t = `<b>${esc(s.name)}</b> ${TYPE_NAME[s.type] || ''}${f ? ' · ' + esc(f) : ''} ${flags.join(' ')}<br>` + t;
    }
  }
  el.innerHTML = t + ` <span class="dim">(${x},${y})</span>`; el.classList.remove('hidden');
  const r = canvas.getBoundingClientRect();
  el.style.left = Math.min(r.width - 170, e.clientX - r.left + 12) + 'px'; el.style.top = (e.clientY - r.top + 12) + 'px';
}
$('#mPol').classList.add('on');
$('#mPol').addEventListener('click', () => { S.showPol = !S.showPol; $('#mPol').classList.toggle('on', S.showPol); drawMap(); });
function centerOnMe() {
  if (!S.map || !canvas.width) return;
  if (view.scale < 2) view.scale = 2.4;
  const c = cell(); const cx = S.me ? S.me.x : S.map.W / 2, cy = S.me ? S.me.y : S.map.H / 2;
  view.ox = canvas.width / 2 - (cx + 0.5) * c; view.oy = canvas.height / 2 - (cy + 0.5) * c; clampView(); drawMap();
}
$('#mCenter').addEventListener('click', centerOnMe);

// ------------------------------------------------------------------ character creation
let chosenBg = null, chosenRace = null, heirMode = false;
function openCreate(m) {
  heirMode = false;
  $('#cTitle').textContent = '创造你的角色'; $('#cIntro').classList.add('hidden'); $('#cGo').textContent = '踏入这个世界';
  showCreate(m);
}
function openHeir(m) {
  heirMode = true; setInput(true);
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
    '名望减半传承，已探明的地图全部保留',
  ].filter(Boolean).join('　');
  $('#cIntro').innerHTML = `<div class="epi">${esc(m.epitaph)}</div>` +
    `<div class="lin">${(m.lineage || []).map((r) => `第${r.gen}代 ${esc(r.title ? r.title + ' ' : '')}${esc(r.name)}，享年${r.age}岁，${esc(r.cause)}`).join('<br>')}</div>` +
    `<div class="est">${est}</div><div class="dim" style="margin-top:6px">选择一位子嗣，继续这个家族的故事。</div>`;
  $('#cIntro').classList.remove('hidden');
  $('#cGo').textContent = '继承家业'; $('#cName').value = ''; $('#cGo').disabled = false;
  showCreate(m);
}
function showCreate(m) {
  $('#landing').classList.add('hidden');
  $('#create').classList.remove('hidden');
  if (m.suggested && !$('#cName').value) $('#cName').value = m.suggested.replace(/[^\u4e00-\u9fa5A-Za-z0-9_·]/g, '').slice(0, 12);
  const races = m.races || [];
  $('#cRaces').classList.toggle('hidden', heirMode || !races.length); $('#cRaceLabel').classList.toggle('hidden', heirMode || !races.length);
  if (!heirMode && races.length) {
    $('#cRaces').innerHTML = races.map((r) => `<div class="race" data-race="${esc(r.key)}"><b>${esc(r.name)}</b><span class="dim">生命${r.hp} · ${r.age[0]}-${r.age[1]}岁起步 · ${r.old}岁开始衰老 · 寿命约${r.life}岁</span><div>${esc(r.desc)}</div><div class="perks">${r.perks.map(esc).join(' · ')}</div></div>`).join('');
    document.querySelectorAll('.race').forEach((el) => el.addEventListener('click', () => {
      chosenRace = el.dataset.race; document.querySelectorAll('.race').forEach((x) => x.classList.toggle('on', x === el));
    }));
  }
  $('#cBgs').innerHTML = m.backgrounds.map((b) => `<div class="bg" data-bg="${esc(b.key)}"><b>${esc(b.name)}</b>${esc(b.desc)}</div>`).join('');
  document.querySelectorAll('.bg').forEach((el) => el.addEventListener('click', () => {
    chosenBg = el.dataset.bg; document.querySelectorAll('.bg').forEach((x) => x.classList.toggle('on', x === el));
  }));
}
$('#cGo').addEventListener('click', () => {
  const name = $('#cName').value.trim();
  if (!/^[\u4e00-\u9fa5A-Za-z0-9_·]{2,12}$/.test(name)) { $('#cErr').textContent = '名字须为2-12个汉字、字母或数字。'; return; }
  if (!heirMode && !chosenRace && $('#cRaces').children.length) { $('#cErr').textContent = '请选择一个种族。'; return; }
  if (!chosenBg) { $('#cErr').textContent = '请选择一个出身。'; return; }
  $('#cErr').textContent = ''; $('#cGo').disabled = true;
  send({ t: heirMode ? 'heir' : 'create', name, bg: chosenBg, race: chosenRace });
  setTimeout(() => { $('#cGo').disabled = false; }, 4000);
});

// ------------------------------------------------------------------ landing
$('#btnEnter').addEventListener('click', signIn);
$('#btnWatch').addEventListener('click', () => {
  S.watching = true; $('#landing').classList.add('hidden');
  log('sys', '你以旁观者的身份俯瞰这片大陆。右侧可以看到诸国疆域、军队动向与天下大事。想亲自踏入这个世界，点击右上角“登录进入”。');
});
$('#btnLogin').addEventListener('click', async () => {
  if (S.user && !S.user.dev) { if (confirm('确定要退出登录吗？')) { await fb.signOut(auth); location.reload(); } }
  else if (!S.user) { $('#landing').classList.remove('hidden'); }
});

log('sys', '欢迎来到《列王与尘土》。这片大陆上的王国、商队、强盗与瘟疫都按照自己的逻辑运转着，无论你是否在场。');
connect();
initAuth();
