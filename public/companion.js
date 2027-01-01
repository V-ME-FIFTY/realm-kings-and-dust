// 伙伴 AI 助手前端模块（Gemini / Gpt / Deepseek / Claude）
// 仅伙伴昵称写入本机。密钥保留在当前页内存，测试或提问时经游戏服务器转发。
// 所有消息正文一律使用 textContent 渲染，杜绝 XSS。

import { createPetPlayer } from './pet-sprite.js';

const LOCAL_MODE_NOTICE = '未接外部 AI，现为本地随行向导模式。';

export const DEFAULT_PROVIDERS = [
  { id: 'gemini', label: 'Gemini', defaultModel: 'gemini-2.5-flash', models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro'] },
  { id: 'openai', label: 'OpenAI', defaultModel: 'gpt-4o-mini', models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'] },
  { id: 'deepseek', label: 'DeepSeek', defaultModel: 'deepseek-chat', models: ['deepseek-chat', 'deepseek-reasoner'] },
  { id: 'claude', label: 'Claude', defaultModel: 'claude-sonnet-4-20250514', models: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'] },
];

export const PET_PROFILES = Object.freeze({
  gemini: Object.freeze({
    id: 'gemini',
    providerId: 'gemini',
    shortLabel: 'Gemini',
    fullName: 'Gemini',
    defaultName: 'Gemini',
    avatar: 'art/pet-gemini-catgirl.svg',
    thinkingCue: '竖起猫耳，扶正星星发夹，翻开了手里的书…',
    touch: '喵，耳朵只许轻轻摸一下。',
    greetings: Object.freeze({
      town: '铃铛响啦，猫猫来探险喵！',
      road: '林间的小路分岔啦，我替你竖起耳朵听风声喵！',
      danger: '喵！前方气息好凶险，我炸毛示警啦，千万别轻举妄动！',
      party: '同伴都到齐啦！我举起小爪子，一起出发喵！',
    }),
    moods: Object.freeze({
      town: '翻书小憩',
      road: '竖耳倾听',
      danger: '炸毛警戒',
      party: '摇尾撒娇',
    }),
  }),
  openai: Object.freeze({
    id: 'openai',
    providerId: 'openai',
    shortLabel: 'Gpt',
    fullName: 'Gpt',
    defaultName: 'Gpt',
    avatar: 'art/pet-gpt-dragon.svg',
    thinkingCue: '托着脸颊，正琢磨你的问题…',
    touch: '尾巴别乱摸，会喷小火苗哦！',
    greetings: Object.freeze({
      town: '嗝！宝藏在哪？先开饭！',
      road: '我看见路啦！跟着我的白龙角走，天黑了我就喷颗小火星照明。',
      danger: '嗷呜！前面有大家伙，我鼓起腮帮蓄火了，小心迎战！',
      party: '人都到齐了！龙角朝前，拳头握紧，咱们一起上！',
    }),
    moods: Object.freeze({
      town: '托腮小憩',
      road: '探头望路',
      danger: '鼓腮警戒',
      party: '握拳助威',
    }),
  }),
  deepseek: Object.freeze({
    id: 'deepseek',
    providerId: 'deepseek',
    shortLabel: 'Deepseek',
    fullName: 'Deepseek',
    defaultName: 'Deepseek',
    avatar: 'art/pet-deepseek-fish.svg',
    thinkingCue: '放下茶盘，摆着鲸尾想办法…',
    touch: '泡泡茶端来啦，趁热喝哦！',
    greetings: Object.freeze({
      town: '咕噜噜，泡泡带你找宝啦！',
      road: '噗噜！我把干粮包进围裙里啦。要走哪条路？让我帮你算算。',
      danger: '咕嘟！水波乱了，前面杀气重重，先算清胜算再动手！',
      party: '鲸尾一摆，茶点送到！给大家每人都备了一份哦。',
    }),
    moods: Object.freeze({
      town: '备茶小憩',
      road: '吐泡推演',
      danger: '鲸尾示警',
      party: '摆尾随行',
    }),
  }),
  claude: Object.freeze({
    id: 'claude',
    providerId: 'claude',
    shortLabel: 'Claude',
    fullName: 'Claude',
    defaultName: 'Claude',
    avatar: 'art/pet-claude-buddy.svg',
    thinkingCue: '捧起手里的书，正在仔细斟酌…',
    touch: '背包里有地图，也有糖果！',
    greetings: Object.freeze({
      town: '提灯来啦，陪你走夜路。',
      road: '这块路标有些旧了。等我对一对地图，再陪你赶路。',
      danger: '前方有危险，先看看周围的地形，留一条退路。',
      party: '伙伴都到了，地图也带好了，愿我们一路顺遂。',
    }),
    moods: Object.freeze({
      town: '整理行囊',
      road: '辨认路标',
      danger: '凝神警戒',
      party: '暖笑随行',
    }),
  }),
});

export const PET_ORDER = Object.freeze(['gemini', 'openai', 'deepseek', 'claude']);

export function getPetProfile(petId) {
  return PET_ORDER.includes(petId) ? PET_PROFILES[petId] : PET_PROFILES.gemini;
}

function cleanName(raw) {
  return [...String(raw || '').replace(/[\p{Cc}\p{Cf}\p{Cs}<>\u2028\u2029]/gu, '').trim()].slice(0, 12).join('');
}

// Keep storage outside the companion closure so it has no access to credentials or messages.
function nickname(owner, id, value) {
  if (!owner) return '';
  const key = 'realm.companion.name.' + owner + '.' + id;
  try {
    if (value === undefined) return cleanName(localStorage.getItem(key));
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // In restricted browsers the in-memory name still works for this session.
    return '';
  }
}

export function deriveGreetingAndMood(state, petId = 'gemini') {
  const pet = getPetProfile(petId);
  if (!state) {
    return { greeting: pet.greetings.town, mood: pet.moods.town };
  }
  if (state.enc || state.delve) {
    return { greeting: pet.greetings.danger, mood: pet.moods.danger };
  }
  if ((state.partyInfo?.members?.length || 0) >= 2) {
    return { greeting: pet.greetings.party, mood: pet.moods.party };
  }
  if (state.sid == null || state.travel) {
    return { greeting: pet.greetings.road, mood: pet.moods.road };
  }
  return { greeting: pet.greetings.town, mood: pet.moods.town };
}

export function buildQuickQuestions(state) {
  const list = ['我现在该做什么？'];
  const push = (q) => { if (!list.includes(q) && list.length < 4) list.push(q); };

  if (state?.enc || state?.delve) push('遭遇/D20 战斗怎么赢？');
  if (state && (state.sick || (state.hunger ?? 0) >= 55 || (state.fatigue ?? 0) >= 65 || (state.hp ?? 100) < (state.maxHp ?? 100) * 0.72)) {
    push('饥饿/受伤怎么处理？');
  }
  if (state?.travel) push('赶路遇敌后怎么继续赶路？');
  if ((state?.partyInfo?.members?.length || 0) >= 2 || (state?.partyJobs?.length || 0) > 0) {
    push('怎么组队接团队委托？');
  }

  for (const fallback of ['怎么组队接团队委托？', '饥饿/受伤怎么处理？', '遭遇/D20 战斗怎么赢？']) {
    push(fallback);
  }
  return list.slice(0, 4);
}

export function createCompanion({ root, send, getState } = {}) {
  const safeSend = typeof send === 'function' ? send : () => {};
  const safeGetState = typeof getState === 'function' ? getState : () => null;
  let owner = '';
  const names = new Map();

  function nameFor(id) {
    return names.get(id) || PET_PROFILES[id].defaultName;
  }

  function setOwner(ownerId) {
    const next = typeof ownerId === 'string' ? ownerId : '';
    if (owner === next) return;
    reset();
    owner = next;
    for (const id of PET_ORDER) names.set(id, nickname(owner, id));
    selectPet(state.petId);
  }

  const state = {
    isOpen: false,
    petId: 'gemini',
    petName: PET_PROFILES.gemini.defaultName,
    providers: DEFAULT_PROVIDERS.map((p) => ({ ...p, models: [...p.models] })),
    defaultAi: false,
    statusLoaded: false,
    // BYOK credentials live ONLY in this closure memory object.
    byokEnabled: false,
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    apiKey: '',
    pendingAskId: null,
    pendingSpeaker: null,
    pendingTestId: null,
    reqSeq: 0,
    messages: [],
    lastMood: null,
  };

  let els = null;
  const player = root && typeof window !== 'undefined' && window.createImageBitmap
    ? createPetPlayer(document.getElementById('btnCompanion')) : null;
  let launched = false;
  let affectionTimer;
  let touched = false;
  let lastScene;

  function updateSprite() {
    const game = safeGetState();
    const action = state.pendingAskId ? 'think' : affectionTimer ? 'happy'
      : game?.enc || game?.delve ? 'danger'
      : game?.partyInfo?.members?.length >= 2 ? 'happy' : 'idle';
    if (els) {
      const emotion = state.isOpen && state.petId === 'openai' &&
        (affectionTimer ? (touched ? 'heart' : 'happy') : action === 'danger' ? 'angry' : null);
      if (els.emotion !== emotion) {
        els.emotion = emotion;
        els.expression.textContent = '';
        if (emotion) {
          const sticker = document.createElement('img');
          sticker.alt = { heart: '害羞', happy: '开心', angry: '生气' }[emotion];
          sticker.src = `art/companions/expressions/${emotion}.jpg`;
          els.expression.appendChild(sticker);
        }
      }
    }
    player?.update(state.isOpen || launched ? state.petId : null, action, state.isOpen);
  }

  function stopAffection() {
    clearTimeout(affectionTimer);
    affectionTimer = null;
    if (els) els.touchLine.textContent = '轻点互动';
  }

  function celebrate(fromTouch) {
    if (!state.isOpen || !els || state.pendingAskId) return;
    stopAffection();
    touched = fromTouch;
    if (touched) els.touchLine.textContent = getPetProfile(state.petId).touch;
    affectionTimer = setTimeout(() => {
      stopAffection();
      updateSprite();
    }, 3600);
    updateSprite();
  }

  function nextReqId(prefix) {
    state.reqSeq += 1;
    return `${prefix}-${Date.now()}-${state.reqSeq}`;
  }

  function findProvider(id) {
    return state.providers.find((p) => p.id === id) || state.providers[0];
  }

  function selectPet(petId) {
    stopAffection();
    finishEditing();
    const profile = getPetProfile(petId);
    state.petId = profile.id;
    state.lastMood = null;
    state.petName = nameFor(profile.id);
    syncHeaderAndContext();
  }

  function finishEditing() {
    if (!els) return;
    els.renameInput.value = '';
    els.renameForm.classList.add('hidden');
    els.renameBtn.setAttribute('aria-expanded', 'false');
    els.renameBtn.textContent = '改名';
  }

  function saveName(value) {
    const id = state.petId;
    const custom = value === PET_PROFILES[id].defaultName ? '' : value;
    names.set(id, custom);
    nickname(owner, id, custom);
    state.petName = nameFor(id);
    finishEditing();
    syncHeaderAndContext();
    els.renameBtn.focus();
  }

  function currentModeInfo() {
    if (state.byokEnabled && state.apiKey) {
      const p = findProvider(state.provider);
      return {
        mode: 'byok',
        label: `个人密钥 · ${p.label}`,
        cls: 'mode-byok',
        showLocalNotice: false,
      };
    }
    if (state.defaultAi) {
      return {
        mode: 'default',
        label: '默认 AI',
        cls: 'mode-default',
        showLocalNotice: false,
      };
    }
    return {
      mode: 'local',
      label: '本地向导',
      cls: 'mode-local',
      showLocalNotice: true,
    };
  }

  function buildDom() {
    if (!root || typeof document === 'undefined') return null;
    root.textContent = '';

    const backdrop = document.createElement('div');
    backdrop.className = 'cmp-backdrop hidden';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', '伙伴助手');

    const drawer = document.createElement('section');
    drawer.className = 'cmp-drawer';

    // Header
    const head = document.createElement('header');
    head.className = 'cmp-head';

    const avatar = document.createElement('button');
    avatar.type = 'button';
    avatar.className = 'cmp-avatar';
    avatar.setAttribute('aria-label', '与伙伴互动');
    avatar.addEventListener('click', () => celebrate(true));
    const avatarImg = document.createElement('img');
    avatarImg.src = getPetProfile(state.petId).avatar;
    avatarImg.alt = getPetProfile(state.petId).fullName;
    avatar.appendChild(avatarImg);
    const expression = document.createElement('span');
    expression.className = 'cmp-expression';
    avatar.appendChild(expression);

    const meta = document.createElement('div');
    meta.className = 'cmp-meta';

    const titleRow = document.createElement('div');
    titleRow.className = 'cmp-title-row';

    const nameEl = document.createElement('h2');
    nameEl.className = 'cmp-name';
    nameEl.textContent = state.petName;

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'cmp-rename-btn';
    renameBtn.textContent = '改名';
    renameBtn.setAttribute('aria-expanded', 'false');
    renameBtn.setAttribute('aria-controls', 'cmpRename');

    titleRow.appendChild(nameEl);
    titleRow.appendChild(renameBtn);

    const renameForm = document.createElement('form');
    renameForm.id = 'cmpRename';
    renameForm.className = 'cmp-rename-form hidden';
    renameForm.setAttribute('autocomplete', 'off');

    const renameInput = document.createElement('input');
    renameInput.type = 'text';
    renameInput.className = 'cmp-rename-input';
    renameInput.maxLength = 12;
    renameInput.placeholder = '伙伴名字，最多 12 字';
    renameInput.setAttribute('aria-label', '伙伴名字');
    renameInput.required = true;

    const renameSave = document.createElement('button');
    renameSave.type = 'submit';
    renameSave.className = 'cmp-rename-btn';
    renameSave.textContent = '保存';

    const renameReset = document.createElement('button');
    renameReset.type = 'button';
    renameReset.className = 'cmp-rename-btn cmp-rename-reset';
    renameReset.textContent = '恢复默认';

    renameForm.appendChild(renameInput);
    renameForm.appendChild(renameSave);
    renameForm.appendChild(renameReset);

    const badges = document.createElement('div');
    badges.className = 'cmp-badges';

    const moodPill = document.createElement('span');
    moodPill.className = 'cmp-pill mood';

    const modePill = document.createElement('span');
    modePill.className = 'cmp-pill mode-local';

    badges.appendChild(moodPill);
    badges.appendChild(modePill);

    meta.appendChild(titleRow);
    meta.appendChild(badges);
    const touchLine = document.createElement('div');
    touchLine.className = 'cmp-touch-line';
    touchLine.setAttribute('aria-live', 'polite');
    touchLine.textContent = '轻点互动';
    meta.appendChild(touchLine);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'cmp-close';
    closeBtn.setAttribute('aria-label', '关闭伙伴');
    closeBtn.title = '关闭';
    closeBtn.textContent = '×';

    head.appendChild(avatar);
    head.appendChild(meta);
    head.appendChild(closeBtn);

    // 4-pet quick switcher strip
    const switcherEl = document.createElement('div');
    switcherEl.className = 'cmp-switcher';
    switcherEl.setAttribute('role', 'group');
    switcherEl.setAttribute('aria-label', '切换伙伴形象');

    const petButtons = {};
    const petLabels = {};
    for (const id of PET_ORDER) {
      const profile = PET_PROFILES[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cmp-pet-btn';
      btn.setAttribute('data-pet', id);
      btn.setAttribute('aria-pressed', id === state.petId ? 'true' : 'false');

      const thumb = document.createElement('img');
      thumb.className = 'cmp-pet-thumb';
      thumb.src = profile.avatar;
      thumb.alt = '';

      const label = document.createElement('span');
      label.className = 'cmp-pet-label';
      petLabels[id] = label;

      btn.appendChild(thumb);
      btn.appendChild(label);
      btn.addEventListener('click', () => selectPet(id));
      switcherEl.appendChild(btn);
      petButtons[id] = btn;
    }
    player?.attach(avatar, petButtons);

    // Local mode notice
    const noticeEl = document.createElement('div');
    noticeEl.className = 'cmp-notice';
    noticeEl.textContent = LOCAL_MODE_NOTICE;

    // Messages
    const messagesEl = document.createElement('div');
    messagesEl.className = 'cmp-messages';
    messagesEl.setAttribute('role', 'log');
    messagesEl.setAttribute('aria-live', 'polite');

    const greetingBox = document.createElement('div');
    greetingBox.className = 'cmp-greeting';
    const greetingLabel = document.createElement('div');
    greetingLabel.className = 'cmp-greeting-label';
    const greetingText = document.createElement('div');
    greetingBox.appendChild(greetingLabel);
    greetingBox.appendChild(greetingText);

    const logList = document.createElement('div');
    logList.style.display = 'flex';
    logList.style.flexDirection = 'column';
    logList.style.gap = '12px';

    const thinkingEl = document.createElement('div');
    thinkingEl.className = 'cmp-thinking hidden';

    messagesEl.appendChild(greetingBox);
    messagesEl.appendChild(logList);
    messagesEl.appendChild(thinkingEl);

    // Quick questions
    const quickEl = document.createElement('div');
    quickEl.className = 'cmp-quick';
    quickEl.setAttribute('aria-label', '快捷提问');

    // Ask form
    const askForm = document.createElement('form');
    askForm.className = 'cmp-form';
    askForm.setAttribute('autocomplete', 'off');

    const askInput = document.createElement('input');
    askInput.type = 'text';
    askInput.className = 'cmp-input';
    askInput.maxLength = 400;
    askInput.placeholder = '问问伙伴，如“我现在该做什么？”';
    askInput.setAttribute('aria-label', '向伙伴提问');

    const askBtn = document.createElement('button');
    askBtn.type = 'submit';
    askBtn.className = 'cmp-send';
    askBtn.textContent = '询问';

    askForm.appendChild(askInput);
    askForm.appendChild(askBtn);

    // Collapsible BYOK settings
    const byokDetails = document.createElement('details');
    byokDetails.className = 'cmp-byok';

    const byokSummary = document.createElement('summary');
    const summaryLabel = document.createElement('span');
    summaryLabel.textContent = '接入我的 API 密钥（可选）';
    const summaryChevron = document.createElement('span');
    summaryChevron.className = 'cmp-byok-chevron';
    summaryChevron.textContent = '返回对话 ↑';
    byokSummary.appendChild(summaryLabel);
    byokSummary.appendChild(summaryChevron);

    const byokBody = document.createElement('div');
    byokBody.className = 'cmp-byok-body';

    const instructions = document.createElement('p');
    instructions.className = 'cmp-instructions';
    instructions.textContent = '不填也能玩。要使用自己的 AI，选好服务商，粘贴密钥，再点「启用个人密钥」。可按需测试连接。';

    const grid = document.createElement('div');
    grid.className = 'cmp-byok-grid';

    const provField = document.createElement('div');
    provField.className = 'cmp-field';
    const provLabel = document.createElement('label');
    provLabel.textContent = '服务商';
    provLabel.setAttribute('for', 'cmpProvider');
    const provSelect = document.createElement('select');
    provSelect.id = 'cmpProvider';
    provField.appendChild(provLabel);
    provField.appendChild(provSelect);

    const modelField = document.createElement('div');
    modelField.className = 'cmp-field';
    const modelLabel = document.createElement('label');
    modelLabel.textContent = '模型';
    modelLabel.setAttribute('for', 'cmpModel');
    const modelSelect = document.createElement('select');
    modelSelect.id = 'cmpModel';
    modelField.appendChild(modelLabel);
    modelField.appendChild(modelSelect);

    grid.appendChild(provField);
    grid.appendChild(modelField);

    const keyField = document.createElement('div');
    keyField.className = 'cmp-field';
    const keyLabel = document.createElement('label');
    keyLabel.textContent = '个人 API 密钥';
    keyLabel.setAttribute('for', 'cmpApiKey');
    const keyInput = document.createElement('input');
    keyInput.id = 'cmpApiKey';
    keyInput.type = 'password';
    keyInput.setAttribute('autocomplete', 'off');
    keyInput.setAttribute('spellcheck', 'false');
    keyInput.setAttribute('autocapitalize', 'off');
    keyInput.placeholder = '粘贴所选服务商的 API 密钥';
    keyField.appendChild(keyLabel);
    keyField.appendChild(keyInput);

    const privacy = document.createElement('p');
    privacy.className = 'cmp-privacy';
    privacy.textContent = '密钥仅保存在当前标签页内存中。测试或启用后提问时，游戏服务器会将请求和密钥转发给服务商，可能产生费用。切换服务商、刷新、退出或换角色会清空密钥，也可随时手动清除。';

    const actions = document.createElement('div');
    actions.className = 'cmp-byok-actions';

    const enableBtn = document.createElement('button');
    enableBtn.type = 'button';
    enableBtn.className = 'btn primary';
    enableBtn.textContent = '启用个人密钥';

    const testBtn = document.createElement('button');
    testBtn.type = 'button';
    testBtn.className = 'btn';
    testBtn.textContent = '测试连接';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn danger';
    clearBtn.textContent = '清除密钥';

    actions.appendChild(enableBtn);
    actions.appendChild(testBtn);
    actions.appendChild(clearBtn);

    const byokStatus = document.createElement('div');
    byokStatus.className = 'cmp-byok-status';
    byokStatus.setAttribute('role', 'status');

    byokBody.appendChild(instructions);
    byokBody.appendChild(grid);
    byokBody.appendChild(keyField);
    byokBody.appendChild(privacy);
    byokBody.appendChild(actions);
    byokBody.appendChild(byokStatus);

    byokDetails.appendChild(byokSummary);
    byokDetails.appendChild(byokBody);

    drawer.appendChild(head);
    drawer.appendChild(renameForm);
    drawer.appendChild(switcherEl);
    drawer.appendChild(noticeEl);
    drawer.appendChild(messagesEl);
    drawer.appendChild(quickEl);
    drawer.appendChild(askForm);
    drawer.appendChild(byokDetails);
    backdrop.appendChild(drawer);
    root.appendChild(backdrop);

    // Event bindings
    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !state.isOpen) return;
      if (renameForm.classList.contains('hidden')) close();
      else {
        finishEditing();
        renameBtn.focus();
      }
    });

    renameBtn.addEventListener('click', () => {
      if (!renameForm.classList.contains('hidden')) return finishEditing();
      renameInput.value = state.petName;
      renameBtn.setAttribute('aria-expanded', 'true');
      renameBtn.textContent = '取消';
      renameForm.classList.remove('hidden');
      renameInput.focus();
      renameInput.select();
    });
    renameReset.addEventListener('click', () => saveName(''));
    renameForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = cleanName(renameInput.value);
      if (v) saveName(v);
      else {
        renameInput.value = '';
        renameInput.reportValidity();
      }
    });

    askForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = askInput.value.trim();
      if (!q || isBusy()) return;
      askInput.value = '';
      submitQuestion(q);
    });

    provSelect.addEventListener('change', () => {
      if (state.provider !== provSelect.value) forgetProviderKey();
      state.provider = provSelect.value;
      const p = findProvider(state.provider);
      state.model = p.defaultModel;
      populateModels();
      // Auto-link pet avatar to chosen provider
      selectPet(state.provider);
    });

    modelSelect.addEventListener('change', () => {
      state.model = modelSelect.value;
    });

    enableBtn.addEventListener('click', () => {
      const k = keyInput.value.trim();
      if (!k) {
        setByokStatus('请先输入个人 API 密钥。', 'err');
        return;
      }
      if (/[\s\x00-\x1f\x7f]/.test(k) || k.length < 8 || k.length > 256) {
        setByokStatus('密钥格式无效，请检查是否有多余空格或换行。', 'err');
        return;
      }
      state.apiKey = k;
      state.provider = provSelect.value;
      state.model = modelSelect.value;
      state.byokEnabled = true;
      selectPet(state.provider);
      const p = findProvider(state.provider);
      setByokStatus(`已启用个人密钥（${p.label} · ${state.model}），仅存当前标签页内存。`, 'ok');
    });

    testBtn.addEventListener('click', () => {
      if (isBusy()) return;
      const k = keyInput.value.trim() || state.apiKey;
      if (!k) {
        setByokStatus('请先输入要测试的个人 API 密钥。', 'err');
        return;
      }
      const reqId = nextReqId('test');
      state.pendingTestId = reqId;
      setBusyUi();
      setByokStatus('正在验证密钥连通性…', '');
      const sent = safeSend({
        t: 'companion',
        action: 'test',
        reqId,
        provider: provSelect.value,
        model: modelSelect.value,
        apiKey: k,
      });
      if (sent === false) interruptPending();
    });

    clearBtn.addEventListener('click', () => {
      clearKeyMemory();
      setByokStatus('已立即销毁内存中的个人密钥。', '');
      syncHeaderAndContext();
    });

    return {
      backdrop, drawer, avatarImg, nameEl, renameBtn, renameForm, renameInput, touchLine, expression,
      moodPill, modePill, petButtons, petLabels, noticeEl, messagesEl, greetingLabel, greetingText,
      logList, thinkingEl, quickEl, askInput, askBtn,
      byokDetails, byokBody, provSelect, modelSelect, keyInput,
      enableBtn, testBtn, clearBtn, byokStatus,
    };
  }

  function populateProviders() {
    if (!els) return;
    els.provSelect.textContent = '';
    for (const p of state.providers) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.label;
      els.provSelect.appendChild(opt);
    }
    const chosen = findProvider(state.provider);
    if (state.provider !== chosen.id) forgetProviderKey();
    state.provider = chosen.id;
    els.provSelect.value = state.provider;
    populateModels();
  }

  function populateModels() {
    if (!els) return;
    const p = findProvider(state.provider);
    els.modelSelect.textContent = '';
    for (const m of p.models) {
      const opt = document.createElement('option');
      opt.value = m;
      opt.textContent = m;
      els.modelSelect.appendChild(opt);
    }
    if (!p.models.includes(state.model)) state.model = p.defaultModel;
    els.modelSelect.value = state.model;
  }

  function setByokStatus(text, kind) {
    if (!els) return;
    els.byokStatus.textContent = text || '';
    els.byokStatus.className = 'cmp-byok-status' + (kind ? ` ${kind}` : '');
    if (text && els.byokDetails.open) els.byokStatus.scrollIntoView?.({ block: 'nearest' });
  }

  // The server accepts only one active request per socket, including key tests.
  function isBusy() {
    return !!(state.pendingAskId || state.pendingTestId);
  }

  function interruptPending() {
    if (!isBusy()) return;
    if (state.pendingTestId) setByokStatus('连接中断，请重新测试。', 'err');
    if (state.pendingAskId) appendMessage({ role: 'err', text: '连接中断，请重新提问。' });
    state.pendingAskId = state.pendingSpeaker = state.pendingTestId = null;
    setBusyUi();
  }

  function setBusyUi() {
    if (!els) return;
    const asking = !!state.pendingAskId;
    const testing = !!state.pendingTestId;
    updateSprite();
    els.askBtn.disabled = isBusy();
    els.askInput.disabled = isBusy();
    const speaker = state.pendingSpeaker;
    els.thinkingEl.textContent = speaker ? speaker.name + getPetProfile(speaker.id).thinkingCue : '';
    els.thinkingEl.classList.toggle('hidden', !asking);
    els.testBtn.disabled = isBusy();
    els.enableBtn.disabled = testing;
    for (const btn of els.quickEl.querySelectorAll('button')) {
      btn.disabled = isBusy();
    }
  }

  function renderQuickButtons() {
    if (!els) return;
    const questions = buildQuickQuestions(safeGetState());
    if (questions.join('|') === els.quickSignature) return;
    els.quickSignature = questions.join('|');
    els.quickEl.textContent = '';
    for (const q of questions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cmp-qbtn';
      btn.textContent = q;
      btn.disabled = isBusy();
      btn.addEventListener('click', () => submitQuestion(q));
      els.quickEl.appendChild(btn);
    }
  }

  function syncHeaderAndContext() {
    updateSprite();
    if (!els) return;
    const gameState = safeGetState();
    const profile = getPetProfile(state.petId);
    const { greeting, mood } = deriveGreetingAndMood(gameState, state.petId);
    const modeInfo = currentModeInfo();

    if (lastScene !== mood) state.lastMood = null;
    lastScene = mood;
    if (els.avatarImg.getAttribute?.('src') !== profile.avatar) els.avatarImg.src = profile.avatar;
    els.avatarImg.alt = state.petName;
    els.nameEl.textContent = state.petName;
    els.moodPill.textContent = state.lastMood || mood;
    els.modePill.textContent = modeInfo.label;
    els.modePill.className = `cmp-pill ${modeInfo.cls}`;
    els.noticeEl.classList.toggle('hidden', !modeInfo.showLocalNotice);
    if (els.greetingLabel.textContent !== state.petName) els.greetingLabel.textContent = state.petName;
    if (els.greetingText.textContent !== greeting) els.greetingText.textContent = greeting;

    for (const id of PET_ORDER) {
      const btn = els.petButtons[id];
      if (!btn) continue;
      const label = nameFor(id);
      if (els.petLabels[id].textContent !== label) {
        els.petLabels[id].textContent = label;
        btn.title = label;
        btn.setAttribute('aria-label', label);
      }
      const active = id === state.petId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    renderQuickButtons();
  }

  function appendMessage(entry) {
    state.messages.push(entry);
    if (state.messages.length > 60) state.messages.shift();
    if (!els) return;

    const item = document.createElement('div');
    item.className = `cmp-msg ${entry.role}`;

    if (entry.role === 'pet') {
      const head = document.createElement('div');
      head.className = 'cmp-msg-head';
      const who = document.createElement('span');
      who.textContent = entry.who || state.petName;
      head.appendChild(who);
      if (entry.modeTag) {
        const badge = document.createElement('span');
        badge.className = 'cmp-msg-mode';
        badge.textContent = entry.modeTag;
        head.appendChild(badge);
      }
      item.appendChild(head);
    }

    const body = document.createElement('div');
    body.textContent = entry.text;
    item.appendChild(body);

    if (entry.note) {
      const note = document.createElement('div');
      note.className = 'cmp-msg-note' + (entry.warn ? ' warn' : '');
      note.textContent = entry.note;
      item.appendChild(note);
    }

    els.logList.appendChild(item);
    while (els.logList.children.length > 60) els.logList.removeChild(els.logList.firstChild);
    els.messagesEl.scrollTop = els.messagesEl.scrollHeight;
  }

  function submitQuestion(question) {
    const q = String(question || '').trim();
    if (!q || isBusy()) return;
    stopAffection();
    const reqId = nextReqId('ask');
    state.pendingAskId = reqId;
    state.pendingSpeaker = { id: state.petId, name: state.petName };
    appendMessage({ role: 'user', text: q });
    setBusyUi();

    const payload = {
      t: 'companion',
      action: 'ask',
      reqId,
      question: q,
      petName: state.petName,
      petStyle: state.petId,
    };
    if (state.byokEnabled && state.apiKey) {
      payload.provider = state.provider;
      payload.model = state.model;
      payload.apiKey = state.apiKey;
    }
    if (safeSend(payload) === false) interruptPending();
  }

  function clearKeyMemory() {
    state.apiKey = '';
    state.byokEnabled = false;
    state.pendingTestId = null;
    if (els) {
      els.keyInput.value = '';
      setBusyUi();
    }
  }

  function forgetProviderKey() {
    const hadKey = state.apiKey || els.keyInput.value;
    clearKeyMemory();
    setByokStatus(hadKey ? '已清空上一家服务商的密钥。' : '', '');
  }

  function ensureDom() {
    if (!els && root && typeof document !== 'undefined') {
      els = buildDom();
      populateProviders();
      syncHeaderAndContext();
    }
  }

  function open() {
    ensureDom();
    state.isOpen = true;
    state.lastMood = null;
    syncHeaderAndContext();
    setBusyUi();
    if (els) {
      els.backdrop.classList.remove('hidden');
      els.messagesEl.scrollTop = els.messagesEl.scrollHeight;
    }
    if (!state.statusLoaded) {
      safeSend({ t: 'companion', action: 'status', reqId: nextReqId('status') });
    }
  }

  function openSettings() {
    open();
    if (!els) return;
    finishEditing();
    els.byokDetails.open = true;
    els.byokBody.scrollTop = 0;
    els.provSelect.focus({ preventScroll: true });
    els.byokDetails.scrollIntoView?.({ block: 'nearest' });
  }

  function close() {
    stopAffection();
    state.isOpen = false;
    updateSprite();
    if (els) {
      els.backdrop.classList.add('hidden');
      finishEditing();
      els.byokDetails.open = false;
    }
  }

  function reset() {
    launched = false;
    close();
    state.pendingAskId = null;
    state.pendingSpeaker = null;
    state.pendingTestId = null;
    state.messages = [];
    state.statusLoaded = false;
    state.defaultAi = false;
    state.lastMood = null;
    state.petId = 'gemini';
    state.petName = PET_PROFILES.gemini.defaultName;
    owner = '';
    names.clear();
    state.provider = 'gemini';
    state.model = 'gemini-2.5-flash';
    clearKeyMemory();
    if (els) {
      els.logList.textContent = '';
      els.askInput.value = '';
      populateProviders();
      setByokStatus('', '');
      syncHeaderAndContext();
      setBusyUi();
    }
  }

  function handle(m) {
    if (m?.t === 'joined' || m?.t === 'state') {
      if (m.t === 'joined') interruptPending();
      launched = true;
      if (state.isOpen) syncHeaderAndContext();
      else updateSprite();
      return;
    }
    if (!m || m.t !== 'companion') return;
    ensureDom();

    if (m.kind === 'status') {
      state.statusLoaded = true;
      state.defaultAi = !!m.defaultAi;
      if (Array.isArray(m.providers) && m.providers.length) {
        state.providers = m.providers.map((p) => ({
          id: p.id,
          label: p.label,
          defaultModel: p.defaultModel,
          models: Array.isArray(p.models) ? [...p.models] : [p.defaultModel],
        }));
        populateProviders();
      }
      syncHeaderAndContext();
      return;
    }

    if (m.kind === 'test') {
      if (m.reqId && m.reqId !== state.pendingTestId) return;
      state.pendingTestId = null;
      setBusyUi();
      setByokStatus(m.message || (m.ok ? '连接成功。' : '连接失败。'), m.ok ? 'ok' : 'err');
      return;
    }

    if (m.kind === 'reply') {
      if (m.reqId && m.reqId !== state.pendingAskId) return;
      const speaker = state.pendingSpeaker;
      state.pendingSpeaker = null;
      state.pendingAskId = null;
      if (speaker?.id === state.petId) {
        if (m.mood) state.lastMood = m.mood;
        celebrate(false);
      }
      setBusyUi();

      let modeTag = '本地向导';
      if (m.mode === 'byok') modeTag = `个人密钥 · ${m.providerLabel || m.provider || 'AI'}`;
      else if (m.mode === 'default') modeTag = '默认 AI';
      else if (m.fallback) modeTag = '本地向导（已降级）';

      const note = m.fallbackReason || (m.mode === 'local' ? (m.notice || LOCAL_MODE_NOTICE) : null);
      appendMessage({
        role: 'pet',
        who: speaker?.name || state.petName,
        text: m.text || '',
        modeTag,
        note,
        warn: !!m.fallbackReason,
      });
      syncHeaderAndContext();
      return;
    }

    if (m.kind === 'error') {
      if (m.reqId && m.reqId !== state.pendingAskId && m.reqId !== state.pendingTestId) return;
      if (!m.reqId || m.reqId === state.pendingAskId) {
        state.pendingAskId = null;
        state.pendingSpeaker = null;
      }
      if (m.reqId && m.reqId === state.pendingTestId) state.pendingTestId = null;
      setBusyUi();
      appendMessage({
        role: 'err',
        text: m.message || '伙伴暂时未能回应，请稍后再试。',
      });
    }
  }

  return {
    handle,
    setOwner,
    open,
    openSettings,
    close,
    reset,
    selectPet,
    // Read-only diagnostic hook for unit tests (never exposes raw API key).
    _snapshot() {
      const profile = getPetProfile(state.petId);
      return {
        isOpen: state.isOpen,
        petId: state.petId,
        petName: state.petName,
        avatar: profile.avatar,
        hasApiKey: !!state.apiKey,
        byokEnabled: state.byokEnabled,
        provider: state.provider,
        model: state.model,
        defaultAi: state.defaultAi,
        messageCount: state.messages.length,
        pendingAsk: !!state.pendingAskId,
        pendingTest: !!state.pendingTestId,
      };
    },
  };
}
