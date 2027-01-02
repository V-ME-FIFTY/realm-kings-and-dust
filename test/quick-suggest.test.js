'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let mod;
async function loadMod() {
  if (!mod) {
    mod = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'quick-suggest.js')).href);
  }
  return mod;
}

const TOWN_BASE_BTNS = [
  { label: '环顾', cmd: '看', cls: '' },
  { label: '市场', cmd: '市场', cls: 'accent' },
  { label: '店铺', cmd: '商店', cls: 'accent' },
  { label: '休息', cmd: '休息', cls: '' },
  { label: '干活', cmd: '打工', cls: '' },
  { label: '打听', cmd: '打听', cls: '' },
  { label: '团队委托', tab: 'jobs', cls: '' },
  { label: '个人委托', cmd: '委托', cls: '' },
  { label: '制作', cmd: '制作', cls: '' },
  { label: '酒馆骰戏', cmd: '赌骰', cls: '' },
  { label: '教会祈祷', cmd: '祈祷', cls: '' },
  { label: '吃', cmd: '吃', cls: '' },
];

test('旅店老板对话：高亮已有的“打听”“酒馆骰戏”，并临时添加高亮“留言”', async () => {
  const { extractQuickSuggestions, mergeQuickSuggestions } = await loadMod();
  const text = '阿尔德·罗素（旅店老板）：“又见面了，Mega管理员。”“来杯麦酒，还是掷两把骰子玩玩？旅人的消息我这儿最多。（“打听”/“赌骰”/“留言”）”';
  const sugs = extractQuickSuggestions('npc', text);

  assert.deepEqual(
    sugs.map((s) => s.cmd),
    ['打听', '赌骰', '留言'],
  );

  const merged = mergeQuickSuggestions(TOWN_BASE_BTNS, sugs, { dead: false });
  const hiLabels = merged.filter((b) => b.highlighted).map((b) => b.label);
  const tempBtns = merged.filter((b) => b.temp);

  assert.deepEqual(hiLabels, ['打听', '酒馆骰戏', '留言']);
  assert.equal(tempBtns.length, 1);
  assert.equal(tempBtns[0].label, '留言');
  assert.equal(tempBtns[0].cmd, '留言');
  assert.equal(tempBtns[0].highlighted, true);
  assert.equal(merged.find((b) => b.label === '市场').highlighted, false);
  assert.equal(merged.find((b) => b.label === '店铺').highlighted, false);
});

test('法阵提示打开实时报价，好友到达或请求失效后不再推荐过期操作', async () => {
  const { extractQuickSuggestions, mergeQuickSuggestions } = await loadMod();
  const portal = { label: '传送法阵', tab: 'portals' };
  const paid = extractQuickSuggestions('good', '已点亮法阵，日后可“传送 枫井村”。');
  const highlighted = mergeQuickSuggestions([portal], paid);
  assert.equal(highlighted.length, 1);
  assert.equal(highlighted[0].highlighted, true);
  assert.equal(highlighted[0].cmd, undefined);
  const request = extractQuickSuggestions('event', '输入“接受好友 暮星”或“拒绝好友 暮星”。');
  const jump = extractQuickSuggestions('good', '免费“传送好友 暮星”。');
  const state = { friendsInfo: { requests: [{ from: '暮星' }], list: [] } };
  assert.deepEqual(mergeQuickSuggestions([], request, state).map(b => b.cmd), ['接受好友 暮星', '拒绝好友 暮星']);
  state.friendsInfo.requests = [];
  state.friendsInfo.list.push({ name: '暮星', canTeleport: true });
  assert.deepEqual(mergeQuickSuggestions([], [...request, ...jump], state).map(b => b.cmd), ['传送好友 暮星']);
  state.friendsInfo.list[0].canTeleport = false;
  assert.deepEqual(mergeQuickSuggestions([], jump, state), []);
});

test('各类 NPC 对话都能准确匹配常用项或临时添加非常用项', async () => {
  const { extractQuickSuggestions, mergeQuickSuggestions } = await loadMod();

  // 铁匠 -> 店铺 + 制作（均已在常用栏，不新增临时按钮）
  const smithMerged = mergeQuickSuggestions(
    TOWN_BASE_BTNS,
    extractQuickSuggestions('npc', '老铁匠（铁匠）：“日安，旅人。”“要兵器还是盔甲？自备铁矿也能找我锻造。（输入“商店”或“制作”）”'),
  );
  assert.deepEqual(smithMerged.filter((b) => b.highlighted).map((b) => b.label), ['店铺', '制作']);
  assert.equal(smithMerged.filter((b) => b.temp).length, 0);

  // 神父 -> 高亮教会祈祷 + 临时添加施舍
  const priestMerged = mergeQuickSuggestions(
    TOWN_BASE_BTNS,
    extractQuickSuggestions('npc', '修士（神父）：“愿主赐你平安。若身染沉疴，可在堂前虔心祈祷或施舍济贫。（“祈祷”/“施舍”）”'),
  );
  assert.deepEqual(priestMerged.filter((b) => b.highlighted).map((b) => b.label), ['教会祈祷', '施舍']);
  assert.deepEqual(priestMerged.filter((b) => b.temp).map((b) => b.cmd), ['施舍']);

  // 商人 -> 高亮市场 + 临时添加产业
  const merchantMerged = mergeQuickSuggestions(
    TOWN_BASE_BTNS,
    extractQuickSuggestions('npc', '商人：“想做大买卖，不如在城里置办处宅院库房屯货。（“市场”/“产业”）”'),
  );
  assert.deepEqual(merchantMerged.filter((b) => b.highlighted).map((b) => b.label), ['市场', '产业']);
  assert.deepEqual(merchantMerged.filter((b) => b.temp).map((b) => b.cmd), ['产业']);

  // 领主 -> 高亮个人委托 + 临时添加拜见
  const lordMerged = mergeQuickSuggestions(
    TOWN_BASE_BTNS,
    extractQuickSuggestions('npc', '领主：“我的领地需要能干的人。立下功劳，将来未必不能封爵受邑。（“委托”/“拜见”）”'),
  );
  assert.deepEqual(lordMerged.filter((b) => b.highlighted).map((b) => b.label), ['个人委托', '拜见']);
  assert.deepEqual(lordMerged.filter((b) => b.temp).map((b) => b.cmd), ['拜见']);

  // 询问爵位 -> 临时添加参军 + 拜见
  const nobleMerged = mergeQuickSuggestions(
    TOWN_BASE_BTNS,
    extractQuickSuggestions('npc', '领主：“想封爵？要么去投军立功（“参军”），要么替本国多办大事、攒够声望再去王都“拜见”君主。封了男爵还能领一处村庄封邑！”'),
  );
  assert.deepEqual(nobleMerged.filter((b) => b.temp).map((b) => b.cmd), ['参军', '拜见']);
});

test('系统提示、带参指令与结构化选项提取正确', async () => {
  const { extractQuickSuggestions, mergeQuickSuggestions } = await loadMod();

  // 买装备后提示具体装备指令
  const equipSugs = extractQuickSuggestions('good', '你买下了长剑。（输入“装备 长剑”来使用）');
  assert.deepEqual(equipSugs.map((s) => ({ label: s.label, cmd: s.cmd })), [{ label: '装备 长剑', cmd: '装备 长剑' }]);

  // 团队委托匹配 tab-jump 按钮
  const teamMerged = mergeQuickSuggestions(
    TOWN_BASE_BTNS,
    extractQuickSuggestions('sys', '可另查“团队委托”。全队会合后由队长接取，职业按出身计算。'),
  );
  assert.deepEqual(teamMerged.filter((b) => b.highlighted).map((b) => b.label), ['团队委托']);
  assert.equal(teamMerged.filter((b) => b.temp).length, 0);

  // 征兵列表：提取参军子项，跳过“退伍”逃兵警告
  const enlistText = [
    '王国征兵官坐在一张油腻的木桌后面，抬眼看了看你。',
    '· 参军 随军 —— 加入出征的大军。',
    '· 参军 守城 —— 留在城里当守备兵。',
    '（服役期间不能自由行动。战时入伍未满10天就“退伍”算作逃兵。）',
  ].join('\n');
  assert.deepEqual(
    extractQuickSuggestions('sys', enlistText).map((s) => s.cmd),
    ['参军 随军', '参军 守城'],
  );

  // 封邑治理指令
  const fiefText = [
    '【男爵封邑 · 灰石村】',
    '治理指令：封邑 收税 / 封邑 赈济（耗8粮食或60银安抚灾民） / 封邑 募兵（耗1金扩充12名乡勇）',
  ].join('\n');
  assert.deepEqual(
    extractQuickSuggestions('sys', fiefText).map((s) => s.cmd),
    ['封邑 收税', '封邑 赈济', '封邑 募兵'],
  );

  // 染疫危险提示
  const sickBtns = [...TOWN_BASE_BTNS, { label: '用药', cmd: '用药', cls: 'accent' }];
  const sickMerged = mergeQuickSuggestions(
    sickBtns,
    extractQuickSuggestions('danger', '你发起了高烧，浑身打颤——瘟疫找上你了。（多休息，“用药”或找神父“祈祷”可以治疗）'),
  );
  assert.deepEqual(sickMerged.filter((b) => b.highlighted).map((b) => b.label), ['教会祈祷', '用药']);
});

test('防误报与防伪造：忽略玩家聊天、传闻、木牌内容、帮助手册与回显报错', async () => {
  const { extractQuickSuggestions, mergeQuickSuggestions } = await loadMod();

  // 玩家频道与传闻绝不触发
  for (const kind of ['chat', 'shout', 'tell', 'rumor', 'you', 'combat', 'dice']) {
    assert.deepEqual(extractQuickSuggestions(kind, '某玩家说：“（“打听”/“退伍”/“留言”）”'), []);
  }

  // 木牌上的玩家留言内容不能伪造按钮，只提取用法里的“留言…”预填
  const boardText = [
    '【红石镇酒馆木牌】',
    '· [第1年春3日] 恶作剧者：“退伍”“放弃”',
    '用法：留言 <想写下的话（最多80字）>',
  ].join('\n');
  const boardSugs = extractQuickSuggestions('sys', boardText);
  assert.deepEqual(boardSugs.map((s) => ({ label: s.label, fill: s.fill })), [{ label: '留言…', fill: '留言 ' }]);

  // 回显未知命令/配方时不把用户输入误当成指令
  assert.deepEqual(
    extractQuickSuggestions('err', '听不懂“退伍”。输入“帮助”查看指令。').map((s) => s.cmd),
    ['帮助'],
  );
  assert.deepEqual(
    extractQuickSuggestions('err', '不会制作“参军”。（输入“制作”查看全部配方）').map((s) => s.cmd),
    ['制作'],
  );

  // 帮助手册、欢迎回归、市场/店铺/告示板列表不污染底部快捷栏
  assert.deepEqual(extractQuickSuggestions('sys', '【常用指令】\n遭遇解除后，输入“继续赶路”走完余程'), []);
  assert.deepEqual(extractQuickSuggestions('sys', '欢迎回来，旅人。输入“帮助”查看玩法。'), []);
  assert.deepEqual(extractQuickSuggestions('sys', '【红石镇市场】\n用法：买 粮食 5 / 卖 毛皮 2'), []);

  // 遭遇战期间不重复临时添加战斗/逃跑，阵亡时不添加任何临时项
  const encMerged = mergeQuickSuggestions(
    TOWN_BASE_BTNS,
    extractQuickSuggestions('err', '你正面临危险！输入“战斗”或“逃跑”。'),
    { enc: { enemy: '强盗' }, dead: false },
  );
  assert.equal(encMerged.filter((b) => b.temp).length, 0);

  const deadMerged = mergeQuickSuggestions(
    [{ label: '家谱', cmd: '家谱', cls: '' }],
    extractQuickSuggestions('npc', '（“打听”/“留言”）'),
    { dead: true },
  );
  assert.equal(deadMerged.filter((b) => b.highlighted || b.temp).length, 0);
});
