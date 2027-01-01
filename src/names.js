'use strict';
// Procedural name generation in a Chinese-transliterated medieval style.

const SYL = ['艾', '德', '林', '瓦', '伦', '斯', '托', '克', '洛', '贝', '尔', '格', '雷', '文', '霍', '特', '米', '拉', '索', '恩',
  '布', '罗', '维', '奥', '卡', '莫', '珀', '希', '丹', '福', '哈', '金', '里', '纳', '塞', '温', '泽', '阿', '柯', '巴', '加', '怀', '弗', '诺', '芬'];
const PRE = ['橡', '石', '灰', '白', '黑', '红', '鹰', '狼', '鹿', '柳', '霜', '金', '铁', '银', '雾', '麦', '枫', '荆棘', '松', '乌鸦', '野蔷薇', '冷杉', '熊', '盐', '燧石', '青'];
const MID = ['溪', '桥', '岭', '林', '谷', '丘', '湾', '滩', '渡', '原', '泉', '岩', '坡', '沟', '磨坊', '井'];

const MALE = ['艾德蒙', '罗兰', '高文', '托马斯', '亨利', '威廉', '理查', '杰弗里', '休', '沃尔特', '奥斯温', '兰斯', '巴德', '马丁', '彼得', '西蒙',
  '约翰', '埃里克', '伯特伦', '雷纳德', '科林', '罗德里克', '阿尔德', '戈弗雷', '哈罗德', '奥多', '菲利普', '卢卡斯', '阿瑟', '邓肯', '乌尔里克', '布兰登', '马修', '尼古拉斯'];
const FEMALE = ['艾琳', '玛蒂尔达', '伊莎贝拉', '罗莎琳', '埃莉诺', '贝亚特丽丝', '西比尔', '艾格尼丝', '莫德', '琼', '爱丽丝', '凯瑟琳', '海伦娜', '罗温娜',
  '格温', '伊迪丝', '希尔达', '玛格丽特', '安娜', '莉亚', '奥黛丽', '塞西莉亚'];
const SUR = ['布莱克伍德', '霍尔特', '温特', '斯通', '阿什福德', '格雷', '索恩', '马洛', '费尔法克斯', '哈德威克', '克罗夫特', '莱德', '彭罗斯', '韦斯顿',
  '卡弗', '达顿', '芬奇', '黑尔', '奥克利', '罗素', '泰勒', '米勒', '史密斯', '费舍', '库珀', '贝克'];
const EPITHET = ['铁手', '红胡子', '独眼', '跛脚', '虔诚者', '狮心', '灰须', '长腿', '沉默者', '鹰眼', '老', '公正者', '吝啬鬼', '屠夫'];

const GANG_A = ['黑狼', '红巾', '乌鸦', '野猪', '骷髅', '荆棘', '灰狐', '断剑', '血手', '夜枭', '饿狗', '无名'];
const GANG_B = ['帮', '团', '党', '匪帮', '强盗团'];

function word(rng, n) {
  let s = '';
  for (let i = 0; i < n; i++) s += rng.pick(SYL);
  return s;
}

function placeName(rng, type, opts = {}) {
  const style = rng.next();
  const desc = () => rng.pick(PRE) + rng.pick(MID);
  switch (type) {
    case 'capital':
    case 'city':
      return word(rng, rng.int(2, 3)) + (rng.chance(0.5) ? '城' : '堡');
    case 'town':
      if (opts.coastal && rng.chance(0.6)) return (style < 0.5 ? word(rng, 2) : desc()) + '港';
      return (style < 0.5 ? word(rng, 2) : desc()) + rng.pick(['镇', '集', '镇']);
    case 'village':
      return (style < 0.7 ? desc() : word(rng, 2)) + rng.pick(['村', '村', '庄', '屯']);
    case 'castle':
      return (style < 0.5 ? desc() : word(rng, 2)) + rng.pick(['要塞', '堡', '城堡']);
    case 'monastery':
      return '圣' + word(rng, 2) + '修道院';
    case 'ruin':
      return rng.pick(['古', '废弃的', '坍塌的', '被遗忘的']) + word(rng, 2) + rng.pick(['塔', '遗迹', '古堡', '地穴', '神殿']);
    default:
      return word(rng, 2);
  }
}

function factionName(rng, type) {
  if (type === 'free') return word(rng, 2) + '自由城邦';
  return word(rng, 2) + rng.pick(['王国', '王国', '公国', '侯国']);
}

function personName(rng, gender) {
  const g = gender || (rng.chance(0.5) ? 'm' : 'f');
  const first = rng.pick(g === 'm' ? MALE : FEMALE);
  if (rng.chance(0.12)) return { name: (rng.chance(0.5) ? '“' + rng.pick(EPITHET) + '”' : '') + first, gender: g };
  return { name: first + '·' + rng.pick(SUR), gender: g };
}

function gangName(rng) {
  return rng.pick(GANG_A) + rng.pick(GANG_B);
}

module.exports = { placeName, factionName, personName, gangName, SUR };
