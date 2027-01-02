// Contextual quick-action extraction and matching for #quick buttons.
// Pure ES module (no DOM dependencies) so both browser and node:test can import it.

export const SUGGEST_LOG_KINDS = new Set([
  'npc', 'sys', 'narr', 'event', 'good', 'bad', 'danger', 'err',
]);

// Canonical verb definitions aligned with src/game.js Game.VERBS.
const VERB_DEFS = {
  help: { cmd: '帮助', label: '帮助', aliases: ['帮助', 'help'] },
  look: { cmd: '看', label: '环顾', aliases: ['看', '观察', '环顾', 'look'] },
  status: { cmd: '状态', label: '状态', aliases: ['状态', '属性', 'status'] },
  inv: { cmd: '背包', label: '背包', aliases: ['背包', '物品', 'inv'] },
  map: { cmd: '地图', label: '地图', aliases: ['地图', 'map'] },
  continueTravel: { cmd: '继续赶路', label: '继续赶路', aliases: ['继续赶路'] },
  go: { cmd: '去', label: '去…', fillOnly: true, aliases: ['去', '前往', 'go', 'travel'] },
  teleport: { cmd: '传送', label: '传送法阵', tab: 'portals', aliases: ['传送', '法阵', '传送法阵', 'tp', 'teleport'] },
  stop: { cmd: '停', label: '停下', aliases: ['停', '停止', 'stop'] },
  market: { cmd: '市场', label: '市场', aliases: ['市场', '行情', 'market'] },
  buy: { cmd: '买', label: '买…', fillOnly: true, aliases: ['买', 'buy'] },
  sell: { cmd: '卖', label: '卖…', fillOnly: true, aliases: ['卖', 'sell'] },
  shop: { cmd: '商店', label: '店铺', aliases: ['商店', '铁匠铺', '店铺', 'shop'] },
  equip: { cmd: '装备', label: '装备…', fillOnly: true, aliases: ['装备', 'equip'] },
  unequip: { cmd: '卸下', label: '卸下…', fillOnly: true, aliases: ['卸下', 'unequip'] },
  eat: { cmd: '吃', label: '吃', aliases: ['吃', '进食', 'eat'] },
  rest: { cmd: '休息', label: '休息', aliases: ['休息', '睡觉', 'rest'] },
  work: { cmd: '打工', label: '干活', aliases: ['打工', '工作', '干活', 'work'] },
  hunt: { cmd: '打猎', label: '打猎', aliases: ['打猎', '狩猎', 'hunt'] },
  forage: { cmd: '采集', label: '采集', aliases: ['采集', 'forage'] },
  search: { cmd: '搜索', label: '搜索', aliases: ['搜索', '侦察', 'search'] },
  explore: { cmd: '探索', label: '探索', aliases: ['探索', '深入', 'explore'] },
  retreat: { cmd: '撤离', label: '撤离', aliases: ['撤离', '撤退', 'retreat'] },
  rumors: { cmd: '打听', label: '打听', aliases: ['打听', '传闻', '消息', 'rumors'] },
  people: { cmd: '人物', label: '人物', aliases: ['人物', 'people'] },
  talk: { cmd: '交谈', label: '交谈…', fillOnly: true, aliases: ['交谈', 'talk'] },
  jobs: { cmd: '委托', label: '委托', aliases: ['委托', '告示', 'jobs'] },
  accept: { cmd: '接受', label: '接受…', fillOnly: true, aliases: ['接受', 'accept'] },
  abandon: { cmd: '放弃', label: '放弃', aliases: ['放弃', 'abandon'] },
  deliver: { cmd: '交付', label: '交付', aliases: ['交付', '交货', 'deliver'] },
  say: { cmd: '说', label: '说…', fillOnly: true, aliases: ['说', 'say'] },
  shout: { cmd: '喊', label: '喊…', fillOnly: true, aliases: ['喊', 'shout'] },
  tell: { cmd: '密', label: '密聊…', fillOnly: true, aliases: ['密', '私聊', 'tell'] },
  give: { cmd: '给', label: '给予…', fillOnly: true, aliases: ['给', 'give'] },
  trade: { cmd: '交易', label: '交易…', fillOnly: true, aliases: ['交易', '出售给', '卖给', 'trade'] },
  deal: { cmd: '成交', label: '成交', aliases: ['成交', '同意', 'deal'] },
  refuse: { cmd: '拒绝', label: '拒绝', aliases: ['拒绝', 'refuse'] },
  follow: { cmd: '跟随', label: '跟随…', fillOnly: true, aliases: ['跟随', 'follow'] },
  leave: { cmd: '离队', label: '离队', aliases: ['离队', 'leave'] },
  party: { cmd: '队伍', label: '队伍', tab: 'party', aliases: ['队伍', 'party'] },
  partyInvite: { cmd: '邀请组队', label: '邀请组队…', fillOnly: true, aliases: ['邀请组队', '组队'] },
  partyJoin: { cmd: '接受组队', label: '接受组队', aliases: ['接受组队'] },
  partyDecline: { cmd: '拒绝组队', label: '拒绝组队', aliases: ['拒绝组队'] },
  partyDisband: { cmd: '解散队伍', label: '解散队伍', aliases: ['解散队伍'] },
  rally: { cmd: '会合', label: '会合', aliases: ['会合'] },
  partyChat: { cmd: '队聊', label: '队聊…', fillOnly: true, aliases: ['队聊'] },
  friends: { cmd: '好友', label: '好友', tab: 'friends', aliases: ['好友', '朋友', 'friends'] },
  addFriend: { cmd: '加好友', label: '加好友…', fillOnly: true, aliases: ['加好友', '添加好友', '好友申请', 'addfriend'] },
  acceptFriend: { cmd: '接受好友', label: '接受好友', aliases: ['接受好友', '同意好友', 'acceptfriend'] },
  declineFriend: { cmd: '拒绝好友', label: '拒绝好友', aliases: ['拒绝好友', 'declinefriend'] },
  removeFriend: { cmd: '删好友', label: '删好友…', fillOnly: true, aliases: ['删好友', '删除好友', '解除好友', 'removefriend'] },
  tpFriend: { cmd: '传送好友', label: '传送好友', aliases: ['传送好友', '找好友', '去好友身边', '传好友', 'tpfriend'] },
  partyJobs: { cmd: '团队委托', label: '团队委托', tab: 'jobs', aliases: ['团队委托'] },
  partyAccept: { cmd: '接受团队委托', label: '接受团队委托…', fillOnly: true, aliases: ['接受团队委托'] },
  partyAbandon: { cmd: '放弃团队委托', label: '放弃团队委托', aliases: ['放弃团队委托'] },
  partyFight: { cmd: '迎战委托', label: '迎战委托', aliases: ['迎战委托'] },
  partyInspect: { cmd: '巡查田埂', label: '巡查田埂', aliases: ['巡查田埂'] },
  partyDeliver: { cmd: '交付团队委托', label: '交付团队委托', aliases: ['交付团队委托'] },
  who: { cmd: '谁', label: '在线名单', aliases: ['谁', '在线', 'who'] },
  attack: { cmd: '攻击', label: '攻击…', fillOnly: true, aliases: ['攻击', 'attack'] },
  fight: { cmd: '战斗', label: '战斗', aliases: ['战斗', 'fight'] },
  flee: { cmd: '逃跑', label: '逃跑', aliases: ['逃跑', 'flee'] },
  pay: { cmd: '交钱', label: '交钱', aliases: ['交钱', 'pay'] },
  negotiate: { cmd: '谈判', label: '谈判', aliases: ['谈判', 'negotiate'] },
  chronicle: { cmd: '史书', label: '史书', aliases: ['史书', '编年史', 'chronicle'] },
  weather: { cmd: '天气', label: '天气', aliases: ['天气', 'weather'] },
  enlist: { cmd: '参军', label: '参军', aliases: ['参军', '从军', '入伍', 'enlist'] },
  service: { cmd: '军务', label: '军务', aliases: ['军务', '军情', 'service'] },
  discharge: { cmd: '退伍', label: '退伍', aliases: ['退伍', '离营', 'discharge'] },
  lineage: { cmd: '家谱', label: '家谱', aliases: ['家谱', '族谱', 'lineage'] },
  medicine: { cmd: '用药', label: '用药', aliases: ['用药', '治疗', '吃药', '包扎', 'medicine'] },
  estate: { cmd: '产业', label: '产业', aliases: ['产业', '库房', '房产', 'estate'] },
  buyEstate: { cmd: '置业', label: '置业…', fillOnly: true, aliases: ['置业', '买房', 'buyEstate'] },
  store: { cmd: '存入', label: '存入…', fillOnly: true, aliases: ['存入', 'store'] },
  withdraw: { cmd: '取出', label: '取出…', fillOnly: true, aliases: ['取出', 'withdraw'] },
  claim: { cmd: '领取', label: '领取', aliases: ['领取', 'claim'] },
  audience: { cmd: '拜见', label: '拜见', aliases: ['拜见', '觐见', 'audience'] },
  fief: { cmd: '封邑', label: '封邑', aliases: ['封邑', '封地', '采邑', 'fief'] },
  notes: { cmd: '留言', label: '留言', aliases: ['留言', '木牌', 'notes'] },
  postJob: { cmd: '发布', label: '发布', aliases: ['发布', '张贴', 'post'] },
  guild: { cmd: '结社', label: '结社', aliases: ['结社', '佣兵团', '行会', 'guild'] },
  gchat: { cmd: '社聊', label: '社聊…', fillOnly: true, aliases: ['社聊', 'gchat'] },
  craft: { cmd: '制作', label: '制作', aliases: ['制作', '打造', '锻造', '炼药', 'craft'] },
  use: { cmd: '使用', label: '使用…', fillOnly: true, aliases: ['使用', 'use'] },
  drink: { cmd: '喝酒', label: '喝酒', aliases: ['喝酒', '饮酒', 'drink'] },
  gamble: { cmd: '赌骰', label: '赌骰', aliases: ['赌骰', '掷骰', '赌钱', 'gamble'] },
  pray: { cmd: '祈祷', label: '祈祷', aliases: ['祈祷', '祷告', 'pray'] },
  alms: { cmd: '施舍', label: '施舍', aliases: ['施舍', 'alms'] },
  tourney: { cmd: '比武', label: '比武', aliases: ['比武', '参赛', 'tourney'] },
  rob: { cmd: '打劫', label: '打劫…', fillOnly: true, aliases: ['打劫', '抢劫', 'rob'] },
  atonement: { cmd: '赎罪', label: '赎罪', aliases: ['赎罪', 'atonement'] },
  divine: { cmd: '占卜', label: '占卜', aliases: ['占卜', '骨卜', 'divine'] },
  ballads: { cmd: '听曲', label: '听曲', aliases: ['听曲', '吟游', '歌谣', 'ballads'] },
  tmap: { cmd: '藏宝图', label: '藏宝图', aliases: ['藏宝图', '宝图', 'tmap'] },
  dig: { cmd: '挖宝', label: '挖宝', aliases: ['挖宝', '挖掘', '掘宝', 'dig'] },
  system: { cmd: '系统', label: '系统', aliases: ['系统', '契书', '命运契书', 'system'] },
  soul: { cmd: '问魂', label: '问魂', aliases: ['问魂', '灵魂', '古魂', 'soul'] },
};

const ALIAS_TO_VERB = new Map();
for (const [id, def] of Object.entries(VERB_DEFS)) {
  for (const alias of def.aliases) {
    ALIAS_TO_VERB.set(alias.toLowerCase(), id);
  }
}

export function resolveVerbId(cmdOrWord) {
  const first = String(cmdOrWord || '').trim().split(/\s+/)[0];
  if (!first) return null;
  return ALIAS_TO_VERB.get(first.toLowerCase()) || null;
}

const EXCLUDED_HEAD_RE = /^【(?:常用指令|.+市场|店铺|.+告示板|手艺与锻造|.+的人物)】|^你要怎么做？|^欢迎回来，/;
const ECHO_PREFIX_RE = /(?:不会制作|听不懂|没有|不认识|没听说过|自称|叫做|名为|团伙|恶徒|古遗迹|兜售|委托|盯着|称你为|记得仇人的名字[:：]|说[:：]|字条[:：]|创立了)$/;
const PLACEHOLDER_TOKEN_RE = /[<>＜＞\[\]]|^(?:地名|名字|名|玩家|玩家名|成员名|内容|编号|钱|钱数|话|赌注|货物|物品|货物或物品|目标|目标名字|数量|价钱|配方|小时|总赏金|赏金)$/;
const SENTENCE_PUNCT_RE = /[，。！？；：、…]/;
const ENCOUNTER_VERBS = new Set(['fight', 'flee', 'pay', 'negotiate']);
const USAGE_SAMPLE_ARG_RE = /^\d+(?:\.\d+)?[金银铜]?$/;

function parseCommandSpec(raw, { fromUsage = false } = {}) {
  const clean = String(raw || '').trim().replace(/[。！!？?]+$/, '');
  if (!clean || clean.length > 26 || SENTENCE_PUNCT_RE.test(clean)) return null;
  const parts = clean.split(/\s+/).filter(Boolean);
  if (!parts.length || parts.length > 4) return null;

  const verbId = resolveVerbId(parts[0]);
  if (!verbId) return null;
  const def = VERB_DEFS[verbId];
  // Always open current quotes before offering a paid trip, even if the
  // message named a destination. The player may have moved since then.
  if (verbId === 'teleport') return { verbId, label: def.label, tab: def.tab, specific: false };

  // Check if any argument token is a placeholder like <赌注> / 名字 / 编号 / [数量]
  const placeholderIdx = parts.findIndex((tok, i) => i > 0 && PLACEHOLDER_TOKEN_RE.test(tok));
  if (placeholderIdx > 0) {
    const prefix = parts.slice(0, placeholderIdx).join(' ');
    return {
      verbId,
      label: `${prefix}…`,
      fill: `${prefix} `,
      specific: placeholderIdx > 1,
    };
  }

  // In "用法：" lines, numeric sample args like "施舍 15银", "存入 1金50银", "结社 捐献 1金20银"
  // are examples, so turn them into a clean fill prompt rather than hardcoding the sample amount.
  if (fromUsage && parts.length >= 2) {
    const sampleIdx = parts.findIndex((tok, i) => i > 0 && USAGE_SAMPLE_ARG_RE.test(tok));
    if (sampleIdx > 0) {
      const prefix = parts.slice(0, sampleIdx).join(' ');
      return {
        verbId,
        label: `${prefix}…`,
        fill: `${prefix} `,
        specific: sampleIdx > 1,
      };
    }
    if (def.fillOnly && !['buyEstate', 'equip'].includes(verbId)) {
      const prefix = parts[0];
      return {
        verbId,
        label: `${prefix}…`,
        fill: `${prefix} `,
        specific: false,
      };
    }
  }

  // Single verb (e.g. "打听", "赌骰", "留言", "商店", "拜见", "团队委托")
  if (parts.length === 1) {
    if (def.tab) {
      return { verbId, label: def.label, tab: def.tab, cmd: def.cmd, specific: false };
    }
    if (def.fillOnly) {
      return { verbId, label: def.label, fill: `${def.cmd} `, specific: false };
    }
    return { verbId, label: def.label, cmd: def.cmd, specific: false };
  }

  // Concrete multi-word command (e.g. "装备 长剑", "置业 宅院", "结社 加入", "参军 守城", "系统 放弃")
  if (clean.length > 16 || parts.length > 3) return null;
  return {
    verbId,
    label: clean,
    cmd: clean,
    specific: true,
  };
}

export function extractQuickSuggestions(k, text) {
  if (!SUGGEST_LOG_KINDS.has(k) || !text) return [];
  const str = String(text);
  const lines = str.split('\n');
  const head = (lines[0] || '').trim();
  if (EXCLUDED_HEAD_RE.test(head)) return [];
  if (head.startsWith('【传送法阵】')) return [parseCommandSpec('传送')];
  if (head.startsWith('【好友列表】')) return [parseCommandSpec('好友')];

  const out = [];
  const seen = new Set();
  const push = (spec) => {
    if (!spec) return;
    const key = spec.specific
      ? `s:${spec.cmd || ''}|${spec.fill || ''}`
      : `v:${spec.verbId}|${spec.fill ? 'f' : 'c'}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(spec);
  };

  // 1. Innermost quoted hints: “...” and 「...」
  // Excluding opening quote inside the capture handles nested NPC dialogue like:
  // “来杯麦酒……（“打听”/“赌骰”/“留言”）”
  // Skip player-authored wooden-board lines (`· [date] author：“...”`) to prevent spoofed buttons.
  const quoteScanText = lines.filter((l) => !/^\s*·\s*\[/.test(l)).join('\n');
  for (const m of quoteScanText.matchAll(/“([^“”]{1,28})”|「([^「」]{1,28})」/g)) {
    const raw = (m[1] ?? m[2] ?? '').trim();
    if (!raw) continue;
    const before = quoteScanText.slice(Math.max(0, m.index - 16), m.index);
    if (ECHO_PREFIX_RE.test(before)) continue;
    const after = quoteScanText.slice(m.index + m[0].length, m.index + m[0].length + 8);
    if (/^算作逃兵/.test(after)) continue;
    push(parseCommandSpec(raw));
  }

  // 2. Bare parenthetical single command hints like （置业 宅院）
  for (const m of str.matchAll(/（([^（）“”]{2,16})）/g)) {
    const inner = m[1].trim();
    if (/^置业\s+\S+$/.test(inner)) push(parseCommandSpec(inner));
  }

  // 3. Structured bullet/governance option lines (enlist / estate / fief)
  for (const line of lines) {
    const trimmed = line.trim();
    const bullet = trimmed.match(/^·\s*((?:参军|置业)\s+[^\s—–（(]+)/);
    if (bullet) {
      push(parseCommandSpec(bullet[1]));
      continue;
    }
    if (/^治理指令[:：]/.test(trimmed)) {
      const body = trimmed.replace(/^治理指令[:：]\s*/, '');
      for (const seg of body.split(/\s*\/\s*/)) {
        const cleanSeg = seg.replace(/（[^）]*）/g, '').trim();
        push(parseCommandSpec(cleanSeg));
      }
      continue;
    }
    if (/^用法[:：]/.test(trimmed)) {
      const body = trimmed.replace(/^用法[:：]\s*/, '').split(/　|（|，例如|例[:：]/)[0];
      for (const seg of body.split(/\s*\/\s*/)) {
        push(parseCommandSpec(seg.trim(), { fromUsage: true }));
      }
    }
  }

  return out;
}

export function mergeQuickSuggestions(baseBtns, suggestions, playerState = null, { maxTemp = 5 } = {}) {
  const btns = baseBtns.map((b) => ({
    ...b,
    verbId: b.verbId || (b.tab === 'jobs' ? 'partyJobs' : b.tab === 'party' ? 'party' : resolveVerbId(b.cmd || b.fill)),
    highlighted: false,
    temp: false,
  }));

  if (!suggestions || !suggestions.length || playerState?.dead) return btns;

  const tempBtns = [];
  const tempSeen = new Set();

  for (const sug of suggestions) {
    const info = playerState?.friendsInfo;
    if (info && sug.specific && sug.cmd) {
      const name = sug.cmd.split(/\s+/).slice(1).join(' ');
      if (sug.verbId === 'tpFriend' && !info.list.some((f) => f.name === name && f.canTeleport)) continue;
      if (['acceptFriend', 'declineFriend'].includes(sug.verbId) && !info.requests.some((r) => r.from === name)) continue;
    }
    // Match against existing common buttons first
    const matched = btns.find((b) => {
      if (sug.specific) {
        if (sug.fill) return b.fill === sug.fill;
        return b.cmd === sug.cmd;
      }
      if (sug.fill) {
        return b.fill === sug.fill;
      }
      if (sug.tab && b.tab === sug.tab) return true;
      return Boolean(b.verbId && b.verbId === sug.verbId);
    });

    if (matched) {
      matched.highlighted = true;
      continue;
    }

    // Avoid duplicating encounter/delve options already shown in #enc right above #quick
    if (playerState?.enc && ENCOUNTER_VERBS.has(sug.verbId)) continue;
    if (playerState?.delve && sug.cmd && sug.cmd.startsWith('探索 ')) continue;

    if (tempBtns.length >= maxTemp) continue;
    const tKey = `${sug.cmd || ''}|${sug.fill || ''}|${sug.tab || ''}`;
    if (tempSeen.has(tKey)) continue;
    tempSeen.add(tKey);

    tempBtns.push({
      label: sug.label,
      cmd: sug.cmd,
      fill: sug.fill,
      tab: sug.tab,
      cls: '',
      verbId: sug.verbId,
      highlighted: true,
      temp: true,
    });
  }

  return [...btns, ...tempBtns];
}
