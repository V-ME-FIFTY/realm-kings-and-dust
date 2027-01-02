'use strict';
// Static game data: biomes, goods, equipment, backgrounds, time constants.

// 1 real second = 0.5 game minutes  ->  1 game day = 48 real minutes.
const REAL_MS_PER_GAME_MIN = 2000;
const MIN_PER_HOUR = 60;
const MIN_PER_DAY = 1440;
const DAYS_PER_MONTH = 30;
const MONTHS_PER_YEAR = 12;
const DAYS_PER_YEAR = DAYS_PER_MONTH * MONTHS_PER_YEAR;
const START_YEAR = 412;

const MONTH_NAMES = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
const SEASONS = ['冬', '冬', '春', '春', '春', '夏', '夏', '夏', '秋', '秋', '秋', '冬'];

// Biome codes (single chars are sent to the client for rendering).
const BIOMES = {
  D: { name: '深海', water: true, move: Infinity },
  S: { name: '近海', water: true, move: Infinity },
  L: { name: '湖泊', water: true, move: Infinity },
  P: { name: '平原', move: 1.6, grain: 1.0, meat: 0.2 },
  G: { name: '草原', move: 1.5, grain: 0.45, meat: 0.55 },
  F: { name: '森林', move: 2.4, grain: 0.1, meat: 0.3, timber: 0.6, furs: 0.08, herbs: 0.08 },
  T: { name: '针叶林', move: 2.6, grain: 0.05, meat: 0.25, timber: 0.7, furs: 0.14, herbs: 0.04 },
  H: { name: '丘陵', move: 3.0, grain: 0.3, meat: 0.3, ore: 0.15, timber: 0.1 },
  M: { name: '山地', move: 6.0, ore: 0.3, furs: 0.03 },
  N: { name: '雪峰', move: Infinity },
  W: { name: '沼泽', move: 4.0, grain: 0.05, meat: 0.1, herbs: 0.12 },
  U: { name: '冻原', move: 2.8, meat: 0.1, furs: 0.1 },
  X: { name: '焦土', move: 1.8, grain: 0.15, meat: 0.05 },
  B: { name: '枯萎之地', move: 2.5, herbs: 0.03 },
};

const GOODS = {
  grain: { name: '粮食', base: 4, food: true },
  fish: { name: '鱼干', base: 5, food: true },
  meat: { name: '腌肉', base: 7, food: true },
  ale: { name: '麦酒', base: 6 },
  salt: { name: '盐', base: 12 },
  timber: { name: '木材', base: 5 },
  ore: { name: '铁矿', base: 9 },
  tools: { name: '铁器', base: 24 },
  cloth: { name: '布匹', base: 16 },
  furs: { name: '毛皮', base: 22 },
  herbs: { name: '草药', base: 14 },
  weapons: { name: '兵器', base: 40 },
};
const GOOD_KEYS = Object.keys(GOODS);
const FOOD_KEYS = ['grain', 'fish', 'meat'];

// ------------------------------------------------------------------ money
// Internal unit is 1 silver (银币). 1 gold = 100 silver, 1 silver = 100 copper.
const r2 = (v) => Math.round((+v || 0) * 100) / 100;
function money(v) {
  let c = Math.round((+v || 0) * 100); const neg = c < 0; c = Math.abs(c);
  const g = Math.floor(c / 10000), s = Math.floor((c % 10000) / 100), cu = c % 100;
  const out = (g ? g + '金' : '') + (s ? s + '银' : '') + (cu ? cu + '铜' : '');
  return (neg ? '-' : '') + (out || '0铜');
}
// "2金35银8铜" / "35银" / "80铜" / "12" (bare number = silver) -> silver; null if unparseable
function parseMoney(str) {
  const s = String(str || '').replace(/\s+/g, '').replace(/[币枚个]/g, '');
  if (/^\d+(\.\d+)?$/.test(s)) return r2(+s);
  const re = /(\d+(?:\.\d+)?)(金|银|铜)/g; let m, total = 0, any = false;
  while ((m = re.exec(s))) { any = true; total += +m[1] * { 金: 100, 银: 1, 铜: 0.01 }[m[2]]; }
  if (!any || s.replace(re, '') !== '') return null;
  return r2(total);
}

// ------------------------------------------------------------------ races
// hp: max health. xp: learning speed. age: starting age range. old: age when decline begins,
// span: how many years of decline until death is near-certain. Everything else is a trade-off.
const RACES = {
  human: {
    name: '人类', desc: '遍布各国的多数民族，适应力强、学东西快，寿命中等。',
    skills: { trade: 1, speech: 1 }, hp: 100, xp: 1.15, age: [16, 22], old: 45, span: 25,
    perks: ['商贸+1 口才+1', '经验获取+15%', '各国都接纳'],
  },
  elf: {
    name: '精灵', desc: '长寿的林地之民，目光敏锐，擅长弓术；体魄单薄，成长缓慢。',
    skills: { survival: 1, speech: 1 }, hp: 95, xp: 0.8, age: [30, 80], old: 220, span: 130,
    hunger: 0.8, bow: 2, ambush: 0.5,
    perks: ['野外+1 口才+1', '用弓检定+2', '露宿遇袭减半', '食量小', '生命上限95', '经验获取-20%'],
  },
  dwarf: {
    name: '矮人', desc: '山中的匠人与战士，结实耐打，穿重甲更有效；在平地上走不快。',
    skills: { combat: 1, trade: 1, speech: -1 }, hp: 110, xp: 1, age: [25, 45], old: 115, span: 65,
    carry: 5, armor: 1.25, hills: 0.75, plains: 1.1,
    perks: ['武艺+1 商贸+1 口才-1', '生命上限110', '护甲效果+25%', '负重+5', '丘陵山地行进快，平原慢'],
  },
  halfling: {
    name: '半身人', desc: '矮小机灵，运气好得出奇，饭量也大得出奇。',
    skills: { trade: 1, survival: 1 }, hp: 95, xp: 1, age: [20, 30], old: 55, span: 35,
    hunger: 1.3, carry: -3, lucky: true, flee: 3, sneak: 0.7,
    perks: ['商贸+1 野外+1', '幸运：掷出1点可重掷一次', '逃跑+3', '不易被强盗盯上', '生命上限95', '食量大，负重-3'],
  },
  orc: {
    name: '兽人', desc: '强壮凶猛，伤口愈合得快；寿命短暂，也不大受人待见。',
    skills: { combat: 1, speech: -1, trade: -1 }, hp: 115, xp: 1, age: [13, 17], old: 32, span: 18,
    hunger: 1.2, regen: 1.5, carry: 2, repPenalty: -8, priceMod: 0.04,
    perks: ['武艺+1 口才-1 商贸-1', '生命上限115', '自然恢复+50%', '食量大', '各国声望-8，买卖吃亏4%', '寿命很短'],
  },
};
const RACE_KEYS = Object.keys(RACES);

// ------------------------------------------------------------------ equipment
// tier: 1 = any smith, 2 = town/city/capital/castle, 3 = city/capital only.
// crit: natural roll needed for a critical (default 20). bane: +2 vs 'beast'/'big'/'undead' monsters or 'men' (bandits);
// may be an array. guard: fraction of damage parried. ranged: +3 (or rangedBonus) on the first combat round. twoHanded: no shield. heavy: slows travel.
const ITEMS = {
  healing_potion: { name: '生命药水', slot: null, price: 38, tier: 1, consumable: true, battle: 'heal', heal: 36, desc: '立即恢复 36 点生命' },
  fury_draught: { name: '铁血药剂', slot: null, price: 42, tier: 2, consumable: true, battle: 'buff', atkBonus: 3, desc: '本场攻击掷骰 +3，不能叠加' },
  ward_oil: { name: '石肤圣油', slot: null, price: 36, tier: 2, consumable: true, battle: 'buff', guard: 0.28, undeadBane: 2, desc: '本场减伤 28%，对亡灵掷骰 +2，不能叠加' },
  fire_flask: { name: '火油瓶', slot: null, price: 32, tier: 1, consumable: true, battle: 'throw', blast: 8, desc: '掷向敌阵，我方战势 +8' },
  dagger: { name: '匕首', slot: 'weapon', atk: 3, price: 18, tier: 1, crit: 19 },
  shortsword: { name: '短剑', slot: 'weapon', atk: 6, price: 30, tier: 1, guard: 0.1 },
  spear: { name: '长矛', slot: 'weapon', atk: 6, price: 40, tier: 1, bane: 'beast' },
  mace: { name: '钉头锤', slot: 'weapon', atk: 9, price: 55, tier: 1, bane: ['big', 'undead'] },
  axe: { name: '战斧', slot: 'weapon', atk: 10, price: 75, tier: 2, bane: 'men' },
  flail: { name: '链枷', slot: 'weapon', atk: 11, price: 110, tier: 2, bane: 'big' },
  longsword: { name: '长剑', slot: 'weapon', atk: 12, price: 140, tier: 2, crit: 19, guard: 0.05 },
  warhammer: { name: '战锤', slot: 'weapon', atk: 14, price: 170, tier: 3, bane: ['big', 'undead'] },
  halberd: { name: '长戟', slot: 'weapon', atk: 14, price: 185, tier: 3, twoHanded: true, bane: 'beast' },
  greatsword: { name: '双手巨剑', slot: 'weapon', atk: 18, price: 230, tier: 3, twoHanded: true, crit: 19 },
  bow: { name: '猎弓', slot: 'weapon', atk: 8, price: 60, tier: 1, hunt: 2, ranged: true, bowType: true, twoHanded: true },
  longbow: { name: '长弓', slot: 'weapon', atk: 10, price: 120, tier: 2, hunt: 2, ranged: true, bowType: true, twoHanded: true },
  crossbow: { name: '十字弩', slot: 'weapon', atk: 11, price: 140, tier: 2, ranged: true, rangedBonus: 4, twoHanded: true },
  gambeson: { name: '棉甲', slot: 'armor', def: 3, price: 30, tier: 1 },
  leather: { name: '皮甲', slot: 'armor', def: 5, price: 60, tier: 1 },
  brigandine: { name: '镶钉甲', slot: 'armor', def: 7, price: 120, tier: 2 },
  mail: { name: '锁子甲', slot: 'armor', def: 10, price: 220, tier: 2 },
  plate: { name: '板甲', slot: 'armor', def: 15, price: 520, tier: 3, heavy: true },
  cap: { name: '皮帽', slot: 'helmet', def: 1, price: 12, tier: 1 },
  helm: { name: '铁盔', slot: 'helmet', def: 2, price: 45, tier: 1 },
  greathelm: { name: '大头盔', slot: 'helmet', def: 4, price: 130, tier: 3 },
  buckler: { name: '小圆盾', slot: 'shield', def: 2, price: 20, tier: 1 },
  shield: { name: '圆盾', slot: 'shield', def: 3, price: 35, tier: 1 },
  kite: { name: '鸢盾', slot: 'shield', def: 5, price: 95, tier: 2 },
  travelcloak: { name: '粗呢斗篷', slot: 'cloak', def: 1, weatherProof: true, price: 22, tier: 1 },
  furcloak: { name: '狼皮大氅', slot: 'cloak', def: 2, coldProof: true, price: 65, tier: 2 },
  pony: { name: '驮马', slot: 'mount', speed: 0.75, carry: 30, price: 120, tier: 2 },
  horse: { name: '骑乘马', slot: 'mount', speed: 0.55, carry: 25, price: 260, tier: 2 },
  warhorse: { name: '战马', slot: 'mount', speed: 0.5, carry: 20, atk: 4, price: 650, tier: 3 },
  torch: { name: '火把', slot: null, price: 2, consumable: true, tier: 1 },
  bandage: { name: '绷带', slot: null, price: 6, consumable: true, heal: 20, tier: 1 },
  whetstone: { name: '磨刀石', slot: null, price: 12, consumable: true, sharp: 2, tier: 1 },
  antidote: { name: '解毒散', slot: null, price: 16, consumable: true, heal: 12, curePoison: true, tier: 2 },
  salve: { name: '强效药膏', slot: null, price: 22, consumable: true, heal: 36, cureBonus: 0.25, tier: 2 },
  // tier 1-3 expanded weapons
  oakclub: { name: '橡木短棍', slot: 'weapon', atk: 4, price: 14, tier: 1, guard: 0.05 },
  rustknife: { name: '锈刃小刀', slot: 'weapon', atk: 3, price: 12, tier: 1, crit: 18 },
  pitchfork: { name: '草叉', slot: 'weapon', atk: 5, price: 16, tier: 1, bane: 'beast', hunt: 1, twoHanded: true },
  sling: { name: '投石索', slot: 'weapon', atk: 4, price: 20, tier: 1, ranged: true, rangedBonus: 3, hunt: 1 },
  handaxe: { name: '手斧', slot: 'weapon', atk: 6, price: 34, tier: 1, crit: 19 },
  militiasword: { name: '民兵剑', slot: 'weapon', atk: 10, price: 85, tier: 2, guard: 0.08 },
  boarspear: { name: '猎猪矛', slot: 'weapon', atk: 11, price: 90, tier: 2, bane: 'beast', hunt: 2, twoHanded: true },
  warpick: { name: '战镐', slot: 'weapon', atk: 11, price: 105, tier: 2, crit: 18, bane: 'men' },
  falchion: { name: '弯刃刀', slot: 'weapon', atk: 10, price: 115, tier: 2, crit: 18, guard: 0.05 },
  recurvebow: { name: '反曲弓', slot: 'weapon', atk: 10, price: 130, tier: 2, ranged: true, rangedBonus: 4, bowType: true, hunt: 2, twoHanded: true },
  lightcrossbow: { name: '轻弩', slot: 'weapon', atk: 10, price: 125, tier: 2, ranged: true, rangedBonus: 3 },
  silverdirk: { name: '银刃短匕', slot: 'weapon', atk: 13, price: 190, tier: 3, crit: 18, guard: 0.05, bane: 'undead' },
  estoc: { name: '破甲锥剑', slot: 'weapon', atk: 15, price: 210, tier: 3, crit: 18, guard: 0.08, bane: 'men' },
  pollaxe: { name: '骑士斧锤', slot: 'weapon', atk: 16, price: 225, tier: 3, guard: 0.12, bane: 'men', twoHanded: true },
  heavybow: { name: '强弓', slot: 'weapon', atk: 14, price: 215, tier: 3, ranged: true, rangedBonus: 5, bowType: true, hunt: 2, bane: 'big', twoHanded: true },
  bearhammer: { name: '熊爪重锤', slot: 'weapon', atk: 18, price: 250, tier: 3, crit: 19, bane: 'big', twoHanded: true },
  // tier 1-3 expanded armors, helmets, shields, cloaks, mounts
  paddedvest: { name: '粗麻护身', slot: 'armor', def: 4, price: 42, tier: 1, fleeBonus: 1 },
  boiledleather: { name: '硬革胸甲', slot: 'armor', def: 7, price: 135, tier: 2, fleeBonus: 1, weatherProof: true },
  scalevest: { name: '鳞片背心', slot: 'armor', def: 8, price: 170, tier: 2 },
  halfplate: { name: '半身钢甲', slot: 'armor', def: 13, price: 390, tier: 3, heavy: true },
  lamellar: { name: '札甲', slot: 'armor', def: 14, price: 460, tier: 3, fleeBonus: 1 },
  woolhood: { name: '羊毛风帽', slot: 'helmet', def: 1, price: 18, tier: 1, coldProof: true, weatherProof: true },
  kettlehelm: { name: '宽檐盔', slot: 'helmet', def: 3, price: 75, tier: 2, weatherProof: true },
  nasalhelm: { name: '鼻梁盔', slot: 'helmet', def: 3, price: 95, tier: 2, rollBonus: 1 },
  bascinet: { name: '尖顶盔', slot: 'helmet', def: 4, price: 165, tier: 3, rollBonus: 1 },
  cervelliere: { name: '钢钵盔', slot: 'helmet', def: 5, price: 195, tier: 3, antiPoison: 0.3 },
  wickershield: { name: '柳条盾', slot: 'shield', def: 2, price: 24, tier: 1, guard: 0.05 },
  heatershield: { name: '骑士纹盾', slot: 'shield', def: 5, price: 115, tier: 2, guard: 0.08 },
  steelbuckler: { name: '钢面小盾', slot: 'shield', def: 6, price: 180, tier: 3, guard: 0.12 },
  pavise: { name: '大型塔盾', slot: 'shield', def: 7, price: 210, tier: 3, guard: 0.1, heavy: true },
  sackingwrap: { name: '麻布披肩', slot: 'cloak', def: 1, price: 24, tier: 1, weatherProof: true, fleeBonus: 1 },
  oilcloak: { name: '油布雨披', slot: 'cloak', def: 2, price: 78, tier: 2, weatherProof: true, sneakMul: 0.85 },
  sheepskincloak: { name: '羊皮披风', slot: 'cloak', def: 3, price: 145, tier: 3, coldProof: true, weatherProof: true },
  mothcloak: { name: '蛾纹暗披', slot: 'cloak', def: 3, price: 165, tier: 3, fleeBonus: 2, sneakMul: 0.8 },
  mule: { name: '骡子', slot: 'mount', speed: 0.82, carry: 32, price: 75, tier: 1 },
  packox: { name: '驮牛', slot: 'mount', speed: 0.85, carry: 48, atk: 2, coldProof: true, price: 155, tier: 2 },
  rouncey: { name: '轻骑', slot: 'mount', speed: 0.62, carry: 20, atk: 2, price: 210, tier: 2 },
  courser: { name: '快步骏马', slot: 'mount', speed: 0.46, carry: 18, atk: 3, price: 540, tier: 3 },
  // tier 1-3 expanded consumables
  marchtea: { name: '行军苦茶', slot: null, price: 8, consumable: true, fatigueHeal: 18, tier: 1 },
  ashpoultice: { name: '灰药敷包', slot: null, price: 10, consumable: true, heal: 14, tier: 1 },
  smokepellet: { name: '浓烟丸', slot: null, price: 14, consumable: true, smokeBomb: true, tier: 1 },
  silveroil: { name: '银粉油', slot: null, price: 24, consumable: true, silverOil: true, tier: 2 },
  beastpoison: { name: '兽脂毒膏', slot: null, price: 26, consumable: true, poisonOil: true, tier: 2 },
  holywater: { name: '圣水瓶', slot: null, price: 28, consumable: true, holyWater: true, heal: 10, tier: 2 },
  surgeonskit: { name: '外科缝合包', slot: null, price: 48, consumable: true, heal: 42, cureBonus: 0.4, tier: 3 },
  // tier 4: repeatable ancient ruin & low-magic items (never sold in shops, never server-unique)
  kingsblade: { name: '古王长剑', slot: 'weapon', atk: 17, price: 320, tier: 4, crit: 19, bane: 'undead' },
  sunmace: { name: '破邪晨星锤', slot: 'weapon', atk: 17, price: 340, tier: 4, bane: ['undead', 'big'] },
  gravewarden: { name: '守墓银剑', slot: 'weapon', atk: 19, price: 380, tier: 4, crit: 18, guard: 0.12, bane: 'undead' },
  oathbreaker: { name: '背誓巨刃', slot: 'weapon', atk: 22, price: 460, tier: 4, crit: 18, bane: 'men', twoHanded: true },
  giantmaul: { name: '屠巨重槌', slot: 'weapon', atk: 21, price: 440, tier: 4, crit: 19, guard: 0.08, bane: 'big', twoHanded: true },
  wolfsbane: { name: '猎狼银矛', slot: 'weapon', atk: 18, price: 410, tier: 4, guard: 0.1, bane: ['beast', 'undead'], hunt: 3, twoHanded: true },
  arbalest: { name: '钢臂重弩', slot: 'weapon', atk: 20, price: 430, tier: 4, ranged: true, rangedBonus: 6, bane: 'men', twoHanded: true },
  royalhuntbow: { name: '御猎大弓', slot: 'weapon', atk: 19, price: 420, tier: 4, crit: 18, ranged: true, rangedBonus: 6, bowType: true, hunt: 3, bane: 'beast', twoHanded: true },
  mithrilmail: { name: '秘银锁甲', slot: 'armor', def: 13, price: 460, tier: 4 },
  fullharness: { name: '全套骑士铠', slot: 'armor', def: 18, price: 680, tier: 4, heavy: true },
  blackmail: { name: '黑环锁铠', slot: 'armor', def: 16, price: 580, tier: 4, fleeBonus: 2, antiPoison: 0.4 },
  tombbronze: { name: '古墓青铜铠', slot: 'armor', def: 17, price: 620, tier: 4, heavy: true, coldProof: true, antiPoison: 0.5 },
  armet: { name: '密闭骑士盔', slot: 'helmet', def: 6, price: 340, tier: 4, rollBonus: 1, antiPoison: 0.4 },
  crownhelm: { name: '王冕战盔', slot: 'helmet', def: 5, price: 360, tier: 4, coldProof: true, rollBonus: 1, antiPoison: 0.3 },
  runeshield: { name: '符文圆盾', slot: 'shield', def: 6, price: 240, tier: 4 },
  tombshield: { name: '守墓银盾', slot: 'shield', def: 7, price: 310, tier: 4, guard: 0.1, undeadBane: 1 },
  oathshield: { name: '誓约高盾', slot: 'shield', def: 8, price: 360, tier: 4, guard: 0.12, heavy: true },
  crowcloak: { name: '鸦羽暗氅', slot: 'cloak', def: 3, fleeBonus: 2, coldProof: true, price: 260, tier: 4 },
  nightcloak: { name: '夜行者披风', slot: 'cloak', def: 4, price: 320, tier: 4, fleeBonus: 3, sneakMul: 0.75 },
  kingscloak: { name: '王庭貂裘', slot: 'cloak', def: 4, price: 350, tier: 4, coldProof: true, weatherProof: true, fleeBonus: 1 },
  destrier: { name: '重型冲锋马', slot: 'mount', speed: 0.48, carry: 24, atk: 6, price: 780, tier: 4 },
  northernmare: { name: '北境雪驹', slot: 'mount', speed: 0.44, carry: 22, atk: 4, coldProof: true, price: 760, tier: 4 },
  nighteye: { name: '夜视魔药', slot: null, price: 45, tier: 4, consumable: true, elixir: 'sight' },
  ironblood: { name: '铁血秘药', slot: null, price: 55, tier: 4, consumable: true, elixir: 'fury' },
  runestone: { name: '古符护石', slot: null, price: 90, tier: 4, consumable: true, talisman: true },
  scroll: { name: '禁忌秘卷', slot: null, price: 110, tier: 4, consumable: true, occultScroll: true },
  courtelixir: { name: '宫廷回春剂', slot: null, price: 95, consumable: true, heal: 65, fatigueHeal: 35, tier: 4 },
  sainttears: { name: '圣徒泪滴', slot: null, price: 115, consumable: true, heal: 50, curePoison: true, cureBonus: 0.55, holyCleanse: 10, tier: 4 },
  // tier 4 adventure-fortune relics (never sold in shops, never server-unique)
  signet: { name: '先王印戒', slot: 'relic', price: 380, tier: 4, bonus: { speech: 2 }, relicDesc: '口才+2' },
  wartoken: { name: '战神铜符', slot: 'relic', price: 420, tier: 4, bonus: { combat: 1 }, rollBonus: 1, relicDesc: '武艺+1 战斗掷骰+1' },
  compass: { name: '旅者罗盘', slot: 'relic', price: 380, tier: 4, bonus: { survival: 1 }, speedMul: 0.85, relicDesc: '野外+1 行进提速15%' },
  saintbone: { name: '圣徒遗骨', slot: 'relic', price: 400, tier: 4, regenMul: 1.5, heresyMul: 0.5, undeadBane: 1, relicDesc: '恢复+50% 异端增长减半 克亡灵+1' },
  thiefglove: { name: '盗王手套', slot: 'relic', price: 390, tier: 4, bonus: { trade: 1 }, fleeBonus: 2, relicDesc: '商贸+1 逃跑潜行+2' },
  goldweight: { name: '金秤砣', slot: 'relic', price: 400, tier: 4, bonus: { trade: 2 }, relicDesc: '商贸+2' },
  widowcoin: { name: '寡妇铜币', slot: 'relic', price: 360, tier: 4, bonus: { trade: 2 }, sneakMul: 0.85, relicDesc: '商贸+2 遇匪-15%' },
  executionerhood: { name: '刽子手头罩', slot: 'relic', price: 390, tier: 4, bonus: { combat: 1 }, sneakMul: 0.85, heresyMul: 1.15, relicDesc: '武艺+1 遇匪-15% 异端增长+15%' },
  pilgrimbell: { name: '朝圣铜铃', slot: 'relic', price: 390, tier: 4, bonus: { speech: 2 }, regenMul: 1.15, heresyMul: 0.85, relicDesc: '口才+2 恢复+15% 异端增长-15%' },
  plaguemask: { name: '瘟医鸟嘴面具', slot: 'relic', price: 420, tier: 4, bonus: { survival: 2 }, antiPoison: 0.5, heresyMul: 1.2, relicDesc: '野外+2 抗毒+50% 异端增长+20%' },
  cartographerink: { name: '制图师墨瓶', slot: 'relic', price: 380, tier: 4, bonus: { survival: 1, trade: 1 }, speedMul: 0.9, relicDesc: '野外+1 商贸+1 行进提速10%' },
  oathstone: { name: '誓言黑石', slot: 'relic', price: 430, tier: 4, bonus: { speech: 2, combat: 1 }, heresyMul: 0.85, relicDesc: '口才+2 武艺+1 异端增长-15%' },
  gravekey: { name: '守墓铜钥', slot: 'relic', price: 440, tier: 4, bonus: { survival: 1 }, undeadBane: 2, relicDesc: '野外+1 克亡灵+2' },
  wolftooth: { name: '狼王獠牙', slot: 'relic', price: 410, tier: 4, bonus: { combat: 1 }, beastBane: 2, fleeBonus: 1, relicDesc: '武艺+1 克野兽+2 逃跑潜行+1' },
  giantknuckle: { name: '巨人指骨', slot: 'relic', price: 460, tier: 4, bonus: { combat: 2 }, bigBane: 2, carry: 10, relicDesc: '武艺+2 克巨怪+2 负重+10' },
  taxledger: { name: '税吏残账', slot: 'relic', price: 410, tier: 4, bonus: { trade: 3, speech: 1 }, heresyMul: 1.1, relicDesc: '商贸+3 口才+1 异端增长+10%' },
  mothershair: { name: '母亲发结', slot: 'relic', price: 380, tier: 4, bonus: { survival: 2 }, regenMul: 1.25, fleeBonus: 1, relicDesc: '野外+2 恢复+25% 逃跑潜行+1' },
};
const RELIC_KEYS = [
  'signet', 'wartoken', 'compass', 'saintbone', 'thiefglove', 'goldweight',
  'widowcoin', 'executionerhood', 'pilgrimbell', 'plaguemask', 'cartographerink',
  'oathstone', 'gravekey', 'wolftooth', 'giantknuckle', 'taxledger', 'mothershair',
];
const SLOTS = ['weapon', 'armor', 'helmet', 'shield', 'cloak', 'mount', 'relic'];
const SLOT_NAMES = { weapon: '武器', armor: '护甲', helmet: '头盔', shield: '盾牌', cloak: '披风', mount: '坐骑', relic: '遗物' };

// ------------------------------------------------------------------ crafting & estates
const RECIPES = {
  healing_potion: { name: '生命药水', goods: { herbs: 2, ale: 1 }, gold: 3, out: ['healing_potion'], skill: 'survival', desc: '战斗专用 · ' + ITEMS.healing_potion.desc },
  fury_draught: { name: '铁血药剂', goods: { herbs: 1, meat: 2, ale: 1 }, gold: 5, out: ['fury_draught'], skill: 'survival', desc: '战斗专用 · ' + ITEMS.fury_draught.desc },
  ward_oil: { name: '石肤圣油', goods: { herbs: 1, salt: 1 }, gold: 6, out: ['ward_oil'], skill: 'survival', desc: '战斗专用 · ' + ITEMS.ward_oil.desc },
  fire_flask: { name: '火油瓶', goods: { ale: 2, cloth: 1 }, gold: 3, out: ['fire_flask'], skill: 'combat', desc: '战斗专用 · ' + ITEMS.fire_flask.desc },
  torch: { name: '火把×2', out: ['torch', 'torch'], goods: { timber: 1 }, gold: 0, desc: '削木浸脂制成两支火把（深入古遗迹照明，探索拆阱+2）' },
  bandage: { name: '绷带×2', out: ['bandage', 'bandage'], goods: { cloth: 1 }, gold: 0, desc: '将一匹布裁成两卷干净绷带' },
  antidote: { name: '解毒散', out: ['antidote'], goods: { herbs: 1, salt: 1 }, gold: 0, skill: 'survival', desc: '草药配盐炼制解毒散（立解蛛毒与蛇虫之毒）' },
  salve: { name: '强效药膏', out: ['salve'], goods: { herbs: 2 }, gold: 0, skill: 'survival', desc: '两份草药慢火熬膏（生命+36，大幅提升治病率）' },
  whetstone: { name: '磨刀石', out: ['whetstone'], goods: { ore: 1 }, gold: 0, desc: '将矿石打磨成砺石（使用后下场战斗掷骰+2）' },
  nighteye: { name: '夜视魔药', out: ['nighteye'], goods: { herbs: 2, fish: 1 }, gold: 5, occult: true, skill: 'survival', desc: '古法秘炼夜视药（12时辰遗迹免火把且探索+2，微增教会猜忌）' },
  ironblood: { name: '铁血秘药', out: ['ironblood'], goods: { herbs: 2, meat: 1, ale: 1 }, gold: 8, occult: true, skill: 'survival', desc: '苦草兑酒秘炼狂药（6时辰战斗掷骰+2并回血，微增教会猜忌）' },
  travelcloak: { name: '粗呢斗篷', out: ['travelcloak'], goods: { cloth: 2 }, gold: 2, desc: '缝制防雨行旅斗篷（防1，减轻雨雾泥泞阻碍）' },
  furcloak: { name: '狼皮大氅', out: ['furcloak'], goods: { furs: 2, cloth: 1 }, gold: 5, desc: '缝制厚实毛皮大氅（防2，无惧风雪严寒）' },
  leather: { name: '皮甲', out: ['leather'], goods: { furs: 2 }, gold: 10, needSmith: true, desc: '备齐毛皮请铁匠硝制皮甲（防5，需铁匠铺）' },
  longsword: { name: '长剑', out: ['longsword'], goods: { ore: 3, timber: 1 }, gold: 38, needSmith: true, desc: '自备矿铁请铁匠精锻长剑（攻12 19-20暴击，需铁匠铺）' },
  mail: { name: '锁子甲', out: ['mail'], goods: { ore: 4, tools: 1 }, gold: 60, needSmith: true, desc: '自备矿铁与工具请铁匠编织锁子甲（防10，需铁匠铺）' },
  marchtea: { name: '行军苦茶×3', out: ['marchtea', 'marchtea', 'marchtea'], goods: { herbs: 1, grain: 1 }, gold: 0, skill: 'survival', desc: '苦草炒麦煎茶三包（消除疲劳18并略解饥渴）' },
  ashpoultice: { name: '灰药敷包×2', out: ['ashpoultice', 'ashpoultice'], goods: { herbs: 1, cloth: 1 }, gold: 0, skill: 'survival', desc: '草木灰配草药制成两份伤药（生命+14）' },
  smokepellet: { name: '浓烟丸×2', out: ['smokepellet', 'smokepellet'], goods: { herbs: 1, timber: 1 }, gold: 2, skill: 'survival', desc: '松脂草灰搓成两枚浓烟丸（使用后下次逃跑或潜行+5）' },
  silveroil: { name: '银粉油×2', out: ['silveroil', 'silveroil'], goods: { herbs: 1, ore: 1 }, gold: 12, skill: 'survival', desc: '磨银兑油制成两瓶（涂刃后6时辰克亡灵+3）' },
  beastpoison: { name: '兽脂毒膏×2', out: ['beastpoison', 'beastpoison'], goods: { meat: 1, herbs: 2 }, gold: 10, skill: 'survival', desc: '苦草熬制两盒毒膏（涂刃后6时辰克野兽/强盗+2并磨刃+2）' },
  oilcloak: { name: '油布雨披', out: ['oilcloak'], goods: { cloth: 2, herbs: 1 }, gold: 12, desc: '浸油缝制雨披（防2 防雨雾 遇匪-15%）' },
  boarspear: { name: '猎猪矛', out: ['boarspear'], goods: { timber: 2, ore: 1 }, gold: 18, needSmith: true, desc: '打制宽刃挡叉的猎猪长矛（攻11 双手 克野兽+2，需铁匠铺）' },
  recurvebow: { name: '反曲弓', out: ['recurvebow'], goods: { timber: 2, furs: 1 }, gold: 24, skill: 'survival', desc: '筋角合制反曲弓（攻10 远程首回合+4，弓术适用）' },
  kettlehelm: { name: '宽檐盔', out: ['kettlehelm'], goods: { ore: 2, cloth: 1 }, gold: 20, needSmith: true, desc: '锻打宽檐铁盔（防3 防雨雾，需铁匠铺）' },
  scalevest: { name: '鳞片背心', out: ['scalevest'], goods: { ore: 3, cloth: 1 }, gold: 35, needSmith: true, desc: '缀连铁鳞制成护身甲（防8，需铁匠铺）' },
  silverdirk: { name: '银刃短匕', out: ['silverdirk'], goods: { ore: 2, weapons: 1 }, gold: 55, needSmith: true, desc: '嵌银锻打短匕（攻13 18-20暴击 克亡灵+2，需铁匠铺）' },
  pavise: { name: '大型塔盾', out: ['pavise'], goods: { timber: 3, ore: 2, cloth: 1 }, gold: 55, needSmith: true, desc: '木骨包铁大盾（防7 格挡减伤10% 沉重，需铁匠铺）' },
  halfplate: { name: '半身钢甲', out: ['halfplate'], goods: { ore: 5, tools: 1 }, gold: 110, needSmith: true, desc: '精锻胸腹钢甲（防13 沉重，需铁匠铺）' },
  estoc: { name: '破甲锥剑', out: ['estoc'], goods: { ore: 4, weapons: 1 }, gold: 70, needSmith: true, desc: '细长硬脊破甲剑（攻15 18-20暴击 格挡8% 克强盗+2，需铁匠铺）' },
};

const ESTATE_TYPES = {
  house: { name: '宅院库房', cost: { town: 320, city: 520, capital: 780 }, storage: 120, itemCap: 16, desc: '带坚固地窖的宅院，可存放货物、装备与金银，家族世代继承。' },
  shop: { name: '临街铺面', cost: { town: 450, city: 720, capital: 1100 }, needHouse: true, daily: { town: 7, city: 11, capital: 16 }, desc: '置办铺面租与坐贾经营，视当地繁华每日收租（围城或饥荒时停业）。' },
  farm: { name: '城郊田庄', cost: { village: 240, town: 380, city: 580, capital: 820 }, daily: { village: 3, town: 4.5, city: 6, capital: 7.5 }, harvestGrain: 1, desc: '购置城外良田佃给农人，平日收微薄佃租，夏秋收获季另得余粮。' },
};

// ------------------------------------------------------------------ monsters
// str: strength/health roll. enc: [day, night] chance to ambush someone on its tile.
// dmg: damage multiplier. flee: extra DC to run away. beast/big/undead: weapon bane tags.
// night: strength multiplier at night. poison: chance a lost round poisons you.
// despawn: daily chance to leave (summerDespawn for wolves). raid: daily raid chance near a settlement.
// unrest: unrest per raid. kills: raids can kill villagers. imp: rumor importance.
// bounty: reward per point of str. rep: reputation for the kill. loot: what the leader gets.
const MONSTERS = {
  wolves: {
    name: '狼群', str: [4, 10], biomes: 'FTUG', beast: true, enc: [0.5, 0.75], dmg: 1, flee: 3,
    despawn: 0, summerDespawn: 0.15, raid: 0.15, unrest: 1.5, kills: false, imp: 2, bounty: 6, rep: 4,
    loot: { furs: [1, 3] }, encText: '一阵低沉的嚎叫——{n}头饿狼从四面围了上来，眼睛闪着绿光！',
    raidText: '饥饿的狼群在{s}附近出没，咬死了好几头羊。',
  },
  boar: {
    name: '野猪', str: [5, 8], biomes: 'FGP', beast: true, enc: [0.45, 0.45], dmg: 1.15, flee: -2,
    despawn: 0.02, raid: 0.15, unrest: 1, kills: false, imp: 1, bounty: 7, rep: 4,
    loot: { meat: [2, 4] }, encText: '灌木里一阵乱响，一头獠牙外翻的大野猪低着头朝你冲了过来！',
    raidText: '一头发狂的野猪拱翻了{s}的菜园，还顶伤了一个孩子。',
  },
  bear: {
    name: '巨熊', str: [8, 12], biomes: 'FTH', beast: true, enc: [0.5, 0.5], dmg: 1.2, flee: 0,
    despawn: 0.012, raid: 0.25, unrest: 5, kills: true, imp: 4, bounty: 15, rep: 15,
    loot: { furs: [2, 2], meat: [1, 3] }, encText: '灌木丛猛地分开，一头巨熊人立而起，发出震耳的咆哮！',
    raidText: '一头巨熊闯进了{s}的牲口棚。',
  },
  spider: {
    name: '巨蛛', str: [8, 14], biomes: 'FW', beast: true, enc: [0.55, 0.65], dmg: 1, flee: 1, poison: 0.35,
    despawn: 0.01, raid: 0.2, unrest: 3, kills: true, imp: 3, bounty: 12, rep: 10,
    loot: { relic: { name: '一团坚韧的巨蛛丝', value: [30, 70] } },
    encText: '头顶的树枝间垂下黏稠的丝线——一只磨盘大小的巨蛛悄无声息地落在你面前！',
    raidText: '{s}附近的林子里接连有猎人失踪，有人看见树间挂着房子大小的蛛网。',
  },
  direwolf: {
    name: '冬原巨狼', str: [13, 19], biomes: 'TUH', beast: true, enc: [0.45, 0.75], dmg: 1.25, flee: 4,
    despawn: 0, summerDespawn: 0.25, raid: 0.22, unrest: 3.5, kills: true, imp: 3, bounty: 13, rep: 11,
    loot: { furs: [2, 4], meat: [1, 2] }, encText: '风雪中亮起一双铜铃大的黄眼——一头肩高及胸的冬原巨狼带着狼群扑来！',
    raidText: '一头体型骇人的冬原巨狼在{s}外袭击了樵夫。',
  },
  ghoul: {
    name: '食尸鬼', str: [10, 16], biomes: 'WFHPGXB', undead: true, enc: [0.3, 0.8], dmg: 1.1, flee: 2, night: 1.3,
    despawn: 0.008, raid: 0.2, unrest: 4, kills: true, imp: 3, bounty: 14, rep: 12,
    loot: { coins: [20, 70] }, encText: '一股腐臭扑面而来。一个佝偻、灰白的人形从坟土里爬出，指甲又长又黑——食尸鬼！',
    raidText: '{s}的墓地被人刨开了，尸体不翼而飞。守夜人说看见一个佝偻的身影在坟间游荡。',
  },
  basilisk: {
    name: '沼泽毒蜥', str: [16, 24], biomes: 'W', beast: true, big: true, enc: [0.45, 0.55], dmg: 1.3, flee: 2, poison: 0.45,
    despawn: 0.006, raid: 0.2, unrest: 4, kills: true, imp: 4, bounty: 15, rep: 14,
    loot: { relic: { name: '沼泽毒蜥的胆囊', value: [75, 150] } },
    encText: '泥沼猛地炸开，一条披着暗绿鳞甲、口吐毒雾的巨蜥爬上岸来！',
    raidText: '{s}附近的沼泽里爬出一条剧毒巨蜥，连牛马触之即死。',
  },
  troll: {
    name: '山岭巨魔', str: [22, 32], biomes: 'MH', big: true, enc: [0.5, 0.5], dmg: 1.4, flee: 0,
    despawn: 0, raid: 0.25, unrest: 5, kills: true, imp: 4, bounty: 15, rep: 15, chronicle: true,
    loot: { coins: [30, 90], itemDrop: { chance: 0.3, pool: ['bearhammer', 'halfplate', 'ironblood'] } },
    encText: '大地在震动。一个比磨坊还高的身影从岩石后站起——山岭巨魔！它闻到了你的气味。',
    raidText: '{s}的牧人说看见了一头比房子还高的怪物——山岭巨魔！它掳走了牛羊。',
  },
  wyvern: {
    name: '翼蜥', str: [30, 40], biomes: 'MHN', big: true, enc: [0.5, 0.5], dmg: 1.5, flee: 6,
    despawn: 0, raid: 0.25, unrest: 5, kills: true, imp: 4, bounty: 15, rep: 15, chronicle: true,
    loot: { relic: { name: '翼蜥的毒刺', value: [120, 260] }, itemDrop: { chance: 0.4, pool: ['arbalest', 'mithrilmail', 'courtelixir'] } },
    encText: '一道阴影掠过头顶。翼蜥尖啸着俯冲下来，利爪闪着寒光！',
    raidText: '一条有翼的巨蜥掠过{s}上空，叼走了牲畜，人们吓得躲进教堂。',
  },
  jackals: {
    name: '荒野豺群', str: [4, 7], biomes: 'PGX', beast: true, enc: [0.5, 0.65], dmg: 0.95, flee: 0,
    despawn: 0.02, raid: 0.15, unrest: 1.2, kills: false, imp: 1, bounty: 6, rep: 3,
    loot: { furs: [1, 2], meat: [1, 2] },
    encText: '枯草间窜出几头瘦骨嶙峋的荒野豺犬，低吠着朝你包抄过来。',
    raidText: '{s}近郊豺群成群出没，咬死了好几只家禽与羔羊。',
  },
  corvids: {
    name: '尸鸦群', str: [4, 7], biomes: 'PFXB', beast: true, enc: [0.45, 0.35], dmg: 0.95, flee: -1,
    despawn: 0.025, raid: 0.12, unrest: 1, kills: false, imp: 1, bounty: 5, rep: 3,
    loot: { meat: [1, 2] },
    encText: '一群黑压压的尸鸦从枯枝上俯冲而下，尖喙上还沾着腐肉。',
    raidText: '{s}上空尸鸦盘旋不散，啄食晾晒的肉干与田间死畜。',
  },
  strayhounds: {
    name: '荒村野犬群', str: [5, 9], biomes: 'PGF', beast: true, enc: [0.45, 0.65], dmg: 1, flee: 0, night: 1.2,
    despawn: 0.02, raid: 0.18, unrest: 1.5, kills: false, imp: 1, bounty: 6, rep: 4,
    loot: { furs: [1, 2], meat: [1, 3] },
    encText: '几头眼泛红光的荒村野犬从断墙后扑出，喉间发出嘶哑的咆哮！',
    raidText: '{s}的鸡舍与羊圈接连被野犬群掏空。',
  },
  lynx: {
    name: '林地猞猁', str: [6, 10], biomes: 'FT', beast: true, enc: [0.35, 0.55], dmg: 1.1, flee: 1, night: 1.25,
    despawn: 0.015, raid: 0.16, unrest: 2, kills: true, imp: 2, bounty: 8, rep: 5,
    loot: { furs: [2, 3], meat: [1, 3] },
    encText: '一头林地猞猁无声无息地落在倒木上，耳尖黑簇微颤，随即猛扑而来！',
    raidText: '{s}的猎户说林中猞猁一夜之间拖走了两条猎犬。',
  },
  stag: {
    name: '巨角鹿', str: [7, 11], biomes: 'FTG', beast: true, enc: [0.45, 0.3], dmg: 1.1, flee: 0,
    despawn: 0.02, raid: 0.14, unrest: 1.5, kills: true, imp: 2, bounty: 8, rep: 5,
    loot: { furs: [2, 3], meat: [3, 5] },
    encText: '一头狂躁的巨角鹿低头刨土，粗壮的鹿角上挂着碎布与血痂，朝你顶来！',
    raidText: '{s}外一头巨角鹿撞翻了运柴车，伤了车夫。',
  },
  mireeel: {
    name: '沼泽巨鳗', str: [8, 13], biomes: 'W', beast: true, enc: [0.4, 0.6], dmg: 1.1, flee: 1, poison: 0.3, night: 1.2,
    despawn: 0.012, raid: 0.18, unrest: 2.5, kills: true, imp: 2, bounty: 10, rep: 7,
    loot: { meat: [2, 4] },
    encText: '黑水骤然翻涌，一条水桶粗的沼泽巨鳗缠住你的脚踝往淤泥里拖！',
    raidText: '{s}的渔夫在泥沼里被巨鳗咬伤，伤口迅速发黑。',
  },
  ashhound: {
    name: '焦土猎犬', str: [9, 15], biomes: 'XB', beast: true, enc: [0.45, 0.65], dmg: 1.15, flee: 2, night: 1.3,
    despawn: 0.01, raid: 0.2, unrest: 3, kills: true, imp: 2, bounty: 11, rep: 8,
    loot: { furs: [1, 3], meat: [1, 3] },
    encText: '几头焦毛斑驳的焦土猎犬从灰烬中围了上来，獠牙间滴着腥涎！',
    raidText: '{s}夜里总听见焦土猎犬在木墙外抓刨泥土。',
  },
  bonefoot: {
    name: '枯骨步兵', str: [9, 15], biomes: 'XBFH', undead: true, enc: [0.25, 0.7], dmg: 1.1, flee: 3, night: 1.35,
    despawn: 0.008, raid: 0.2, unrest: 3.5, kills: true, imp: 3, bounty: 12, rep: 9,
    loot: { coins: [15, 45], itemDrop: { chance: 0.2, pool: ['militiasword', 'kettlehelm', 'silveroil'] } },
    encText: '锈甲咔嗒作响，一具枯骨步兵提着残矛从焦土与旧坟里站了起来！',
    raidText: '{s}的守夜人发誓看见枯骨步兵在雾夜列队过桥。',
  },
  cragcat: {
    name: '绝壁山狮', str: [10, 16], biomes: 'HM', beast: true, enc: [0.4, 0.6], dmg: 1.2, flee: 3, night: 1.2,
    despawn: 0.01, raid: 0.2, unrest: 3, kills: true, imp: 3, bounty: 12, rep: 9,
    loot: { furs: [2, 4], meat: [2, 3] },
    encText: '碎石滚落，一头肌肉虬结的绝壁山狮从高岩纵身扑向你的肩头！',
    raidText: '{s}的山道近来有绝壁山狮伏击商旅与牧童。',
  },
  frosttusk: {
    name: '冻原獠兽', str: [11, 17], biomes: 'UT', beast: true, enc: [0.45, 0.4], dmg: 1.2, flee: 2,
    despawn: 0, summerDespawn: 0.2, raid: 0.2, unrest: 3, kills: true, imp: 3, bounty: 12, rep: 9,
    loot: { furs: [3, 5], meat: [3, 5] },
    encText: '一头披着厚毛的冻原獠兽踏碎薄冰冲来，喷出的白雾裹着腥气！',
    raidText: '{s}的柴垛与牲口棚被冻原獠兽拱得稀烂。',
  },
  cavebats: {
    name: '岩洞蝠群', str: [11, 18], biomes: 'MH', beast: true, enc: [0.3, 0.65], dmg: 1.05, flee: 1, poison: 0.25, night: 1.3,
    despawn: 0.012, raid: 0.18, unrest: 2.5, kills: false, imp: 2, bounty: 11, rep: 8,
    loot: { meat: [1, 3], itemDrop: { chance: 0.18, pool: ['nighteye', 'antidote'] } },
    encText: '岩缝里如黑烟般涌出成群巨蝠，尖啸着朝你的面门抓咬而来！',
    raidText: '{s}的矿工说岩洞蝠群夜里扑向灯火，咬伤了不少人。',
  },
  plaguerats: {
    name: '疫鼠群', str: [12, 18], biomes: 'PGBW', beast: true, enc: [0.5, 0.7], dmg: 1.05, flee: 2, poison: 0.4, night: 1.25,
    despawn: 0.012, raid: 0.22, unrest: 4, kills: true, imp: 3, bounty: 12, rep: 10,
    loot: { meat: [1, 2], itemDrop: { chance: 0.2, pool: ['antidote', 'ashpoultice'] } },
    encText: '枯草里涌出密密麻麻的疫鼠群，皮毛溃烂、眼珠浑浊，吱吱叫着扑来！',
    raidText: '{s}的粮仓被疫鼠群啃穿，守仓人高烧不退。',
  },
  bogcorpse: {
    name: '沼泽浮尸', str: [13, 20], biomes: 'W', undead: true, enc: [0.3, 0.7], dmg: 1.2, flee: 3, poison: 0.35, night: 1.35,
    despawn: 0.008, raid: 0.2, unrest: 4, kills: true, imp: 3, bounty: 13, rep: 11,
    loot: { coins: [25, 65], relic: { name: '锈蚀铜扣', value: [35, 75] }, itemDrop: { chance: 0.22, pool: ['silveroil', 'holywater', 'boiledleather'] } },
    encText: '腐水冒泡，一具肿胀惨白的沼泽浮尸缓缓抬头，枯手猛地抓向你的靴子！',
    raidText: '{s}的摆渡人说沼泽浮尸夜里爬上木栈桥，吓得没人敢渡河。',
  },
  frostwraith: {
    name: '冻原亡魂', str: [18, 27], biomes: 'UT', undead: true, enc: [0.25, 0.65], dmg: 1.3, flee: 4, night: 1.4,
    despawn: 0, summerDespawn: 0.2, raid: 0.22, unrest: 4.5, kills: true, imp: 4, bounty: 15, rep: 14,
    loot: { relic: { name: '冻裂银铃', value: [65, 130] }, itemDrop: { chance: 0.28, pool: ['silverdirk', 'sheepskincloak', 'runestone'] } },
    encText: '刺骨寒雾贴着雪面飘来，冻原亡魂发出冰层开裂般的哭嚎扑向你！',
    raidText: '{s}的猎户在冻原听见亡魂学人呼救，跟去的人再没回来。',
  },
  forestgiant: {
    name: '林地巨人', str: [18, 26], biomes: 'FTH', big: true, enc: [0.35, 0.4], dmg: 1.35, flee: 3,
    despawn: 0.005, raid: 0.22, unrest: 4.5, kills: true, imp: 4, bounty: 15, rep: 14,
    loot: { furs: [3, 5], meat: [3, 6], itemDrop: { chance: 0.25, pool: ['bearhammer', 'heavybow', 'ironblood'] } },
    encText: '老松轰然折断，一尊林地巨人拨开树冠俯视着你，粗指间攥着半截石柱！',
    raidText: '{s}的伐木营被林地巨人一掌掀翻了棚顶。',
  },
  stonewarden: {
    name: '石像守卫', str: [20, 28], biomes: 'MHX', big: true, undead: true, enc: [0.3, 0.45], dmg: 1.4, flee: 5,
    despawn: 0, chronicle: true, raid: 0.2, unrest: 4.5, kills: true, imp: 4, bounty: 15, rep: 16,
    loot: { coins: [40, 100], relic: { name: '刻纹石心', value: [80, 160] }, itemDrop: { chance: 0.35, pool: ['tombbronze', 'runeshield', 'cervelliere', 'runestone'] } },
    encText: '古道旁的残破石像眼窝亮起暗火，沉重的石拳砸碎了脚边岩块！',
    raidText: '{s}一带传闻遗迹外的石像守卫夜里会自行移位伤人。',
  },
  ashknight: {
    name: '焦土亡骑', str: [24, 34], biomes: 'XB', undead: true, big: true, enc: [0.25, 0.6], dmg: 1.5, flee: 6, night: 1.4,
    despawn: 0, chronicle: true, raid: 0.24, unrest: 5, kills: true, imp: 5, bounty: 17, rep: 18,
    loot: { coins: [50, 120], relic: { name: '焦黑马镫', value: [110, 210] }, itemDrop: { chance: 0.4, pool: ['gravewarden', 'tombshield', 'armet', 'destrier'] } },
    encText: '焦黑骨马嘶鸣冲出灰雾，背上的无头亡骑举起断剑直指你的咽喉！',
    raidText: '{s}的夜巡队遭遇焦土亡骑，战马惊厥而死，骑兵溃逃回城。',
  },
  mirebehemoth: {
    name: '沼泽巨兽', str: [26, 36], biomes: 'W', beast: true, big: true, enc: [0.35, 0.5], dmg: 1.5, flee: 5, poison: 0.45,
    despawn: 0, chronicle: true, raid: 0.24, unrest: 5, kills: true, imp: 5, bounty: 17, rep: 18,
    loot: { furs: [4, 7], meat: [4, 8], itemDrop: { chance: 0.38, pool: ['blackmail', 'giantmaul', 'sainttears'] } },
    encText: '整片泥沼轰然隆起，一头背生芦苇与白骨的沼泽巨兽张开巨口扑来！',
    raidText: '{s}渔村的木栈桥被沼泽巨兽整段拖入了黑水。',
  },
  steppemammoth: {
    name: '草原巨象', str: [28, 38], biomes: 'PG', beast: true, big: true, enc: [0.35, 0.25], dmg: 1.45, flee: 5,
    despawn: 0, chronicle: true, raid: 0.22, unrest: 5, kills: true, imp: 5, bounty: 16, rep: 18,
    loot: { furs: [5, 8], meat: [6, 10], itemDrop: { chance: 0.35, pool: ['royalhuntbow', 'kingscloak', 'northernmare'] } },
    encText: '大地如鼓点般震颤——一头长牙缠着断绳与锈铃的草原巨象朝你碾来！',
    raidText: '{s}的木栅与牧场被暴怒的草原巨象一脚踏平。',
  },
  mountainserpent: {
    name: '山岭古蛇', str: [30, 42], biomes: 'MH', beast: true, big: true, enc: [0.3, 0.45], dmg: 1.6, flee: 6, poison: 0.55,
    despawn: 0, chronicle: true, raid: 0.24, unrest: 5.5, kills: true, imp: 5, bounty: 18, rep: 20,
    loot: { furs: [4, 7], relic: { name: '古蛇鳞片', value: [140, 260] }, itemDrop: { chance: 0.45, pool: ['wolfsbane', 'fullharness', 'crownhelm', 'courtelixir'] } },
    encText: '一道暗青巨影盘踞山道，粗鳞刮擦岩石发出刺耳声响，毒信吞吐扑来！',
    raidText: '{s}的山口被一条山岭古蛇封死，商队与矿工无一敢上山。',
  },
  blightlord: {
    name: '枯萎君主', str: [34, 46], biomes: 'BX', undead: true, big: true, enc: [0.25, 0.55], dmg: 1.7, flee: 7, night: 1.4, poison: 0.4,
    despawn: 0, chronicle: true, raid: 0.25, unrest: 6, kills: true, imp: 5, bounty: 18, rep: 22,
    loot: { coins: [80, 180], relic: { name: '枯萎王冠残片', value: [180, 320] }, itemDrop: { chance: 0.55, pool: ['oathbreaker', 'oathshield', 'nightcloak', 'kingsblade', 'sunmace'] } },
    encText: '黑根破土缠绕，枯萎君主披着腐朽王袍立于死林中央，寒气直透骨髓！',
    raidText: '{s}的井水一夜发苦，逃难者称枯萎君主已走出死林。',
  },
};

const BACKGROUNDS = {
  farmer: { name: '农夫之子', desc: '吃苦耐劳，懂得农时与土地，一杆长矛防狼防贼。', gold: 40, skills: { combat: 2, trade: 1, speech: 1, survival: 3 }, items: ['spear'], goods: { grain: 6 } },
  squire: { name: '落魄扈从', desc: '曾侍奉一位战死的骑士，剑术尚可，囊中羞涩。', gold: 20, skills: { combat: 4, trade: 0, speech: 2, survival: 1 }, items: ['shortsword', 'gambeson', 'cap'], goods: { grain: 2 } },
  peddler: { name: '流浪货郎', desc: '走街串巷，精于讨价还价，本钱最厚。', gold: 55, skills: { combat: 0, trade: 4, speech: 2, survival: 1 }, items: ['dagger', 'buckler'], goods: { salt: 3, cloth: 2, grain: 2 } },
  hunter: { name: '林地猎人', desc: '熟悉野外，弓术娴熟。', gold: 20, skills: { combat: 2, trade: 0, speech: 1, survival: 4 }, items: ['bow', 'cap'], goods: { meat: 3, furs: 1 } },
  novice: { name: '还俗修士', desc: '识字，懂草药，善于言辞，会包扎伤口。', gold: 40, skills: { combat: 0, trade: 1, speech: 4, survival: 2 }, items: ['dagger', 'bandage', 'bandage'], goods: { herbs: 3, grain: 2 } },
};

const SETTLEMENT_TYPES = {
  capital: { name: '王都', pop: [6000, 11000], walls: 2.2 },
  city: { name: '城市', pop: [3000, 6500], walls: 2.0 },
  town: { name: '市镇', pop: [900, 2600], walls: 1.3 },
  village: { name: '村庄', pop: [250, 700], walls: 1.0 },
  castle: { name: '城堡', pop: [120, 320], walls: 3.2 },
  monastery: { name: '修道院', pop: [50, 140], walls: 1.2 },
  ruin: { name: '遗迹', pop: [0, 0], walls: 0 },
};

const DIRS = {
  北: [0, -1], 南: [0, 1], 西: [-1, 0], 东: [1, 0],
  东北: [1, -1], 西北: [-1, -1], 东南: [1, 1], 西南: [-1, 1],
  n: [0, -1], s: [0, 1], w: [-1, 0], e: [1, 0], ne: [1, -1], nw: [-1, -1], se: [1, 1], sw: [-1, 1],
};

const FACTION_COLORS = ['#a23b2a', '#2f5d8a', '#3f7a3a', '#8a6a1f', '#8c4f2b', '#2f7d7a'];

module.exports = {
  REAL_MS_PER_GAME_MIN, MIN_PER_HOUR, MIN_PER_DAY, DAYS_PER_MONTH, MONTHS_PER_YEAR, DAYS_PER_YEAR, START_YEAR,
  MONTH_NAMES, SEASONS, BIOMES, GOODS, GOOD_KEYS, FOOD_KEYS, ITEMS, BACKGROUNDS, SETTLEMENT_TYPES, DIRS, FACTION_COLORS,
  RACES, RACE_KEYS, SLOTS, SLOT_NAMES, RELIC_KEYS, MONSTERS, RECIPES, ESTATE_TYPES, money, parseMoney, r2,
};
