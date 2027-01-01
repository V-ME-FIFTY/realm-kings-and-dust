'use strict';
// Text generation: procedural descriptions and dialogue, with an optional LLM (Gemini) layer
// that enriches descriptions, NPC conversations and generates bounded flavor events.
const D = require('./data');

const pick = (a) => a[Math.floor(Math.random() * a.length)];

const BIOME_FLAVOR = {
  P: ['麦田一直铺到天边', '田埂间散落着几棵老橡树', '风吹过麦浪，像水面一样起伏'],
  G: ['羊群在起伏的草坡上啃草', '野花点缀着草原', '低矮的石墙划分出牧场'],
  F: ['橡树和山毛榉遮天蔽日', '林间小径上铺满落叶', '树林深处传来啄木鸟的声音'],
  T: ['高大的冷杉林阴森寂静', '松针的气味弥漫在冷冽的空气里', '针叶林下积着厚厚的松针'],
  H: ['起伏的丘陵上点缀着灌木', '碎石小路在山坡间蜿蜒', '丘顶上能望见很远的地方'],
  M: ['陡峭的山路贴着悬崖', '嶙峋的山岩直插云霄', '山风呼啸，碎石不时滚落'],
  W: ['泥泞的沼泽里冒着气泡', '芦苇丛中传来不知名鸟类的叫声', '雾气笼罩着死水潭'],
  U: ['荒凉的冻原上寸草不生', '冷风卷着冰碴扑面而来', '远处只有苔藓和裸露的岩石'],
  X: ['焦黑的树桩东倒西歪，灰烬随着热风打旋', '土地被大火舔舐得龟裂发黑，空气里还残留着呛人的焦味', '断木与余烬铺满坡地，几乎听不见一声虫鸣'],
  B: ['发灰的土壤干裂如死皮，连杂草都蜷缩成了黑色枯梗', '空气里飘着若有若无的腐泥与铁锈味，鸟雀早已绝迹', '灰黑的死气贴着地面缓缓游动，枯树枝杈像哀嚎的枯骨'],
};
const WEATHER_TEXT = {
  晴: ['阳光明媚', '天空晴朗'], 晴热: ['烈日当空，热得人发昏', '空气燥热'], 多云: ['云层时聚时散', '天色阴晴不定'],
  阴: ['天色阴沉', '铅灰色的云压得很低'], 雨: ['细雨绵绵', '雨一直下个不停'], 暴雨: ['暴雨倾盆，道路泥泞不堪', '雷声滚滚，大雨如注'],
  雪: ['雪花纷纷扬扬', '地上积了一层薄雪'], 暴风雪: ['暴风雪肆虐，几乎看不清前路', '风雪交加，寒冷刺骨'],
  雾: ['浓雾弥漫，十步之外便看不清', '晨雾还未散去'], 严寒: ['天寒地冻，呵气成霜', '冷得刺骨'],
};

class Narrator {
  constructor() {
    this.apiKey = process.env.GEMINI_API_KEY || null;
    this.model = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
    this.fallback = process.env.GEMINI_FALLBACK || 'gemini-flash-latest';
    this.calls = [];
    this.cache = new Map();
    this.failures = 0;
    this.failAt = 0;
  }
  setConfig(cfg) {
    if (cfg && cfg.apiKey) this.apiKey = cfg.apiKey;
    if (cfg && cfg.model) this.model = cfg.model;
  }
  get enabled() {
    if (this.failures >= 20 && Date.now() - this.failAt > 10 * 60000) this.failures = 10; // retry after a cool-down
    return !!this.apiKey && this.failures < 20;
  }

  async llm(system, prompt, { json = false, maxTokens = 400, temperature = 0.9, signal } = {}) {
    if (!this.enabled) return null;
    const now = Date.now();
    this.calls = this.calls.filter((t) => now - t < 60000);
    if (this.calls.length >= 25) return null; // rate limit
    this.calls.push(now);
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature, maxOutputTokens: maxTokens, ...(json ? { responseMimeType: 'application/json' } : {}) },
    });
    const models = [...new Set([this.model, this.fallback].filter(Boolean))];
    for (let i = 0; i < models.length; i++) {
      if (signal?.aborted) return null;
      const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), 20000);
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${models[i]}:generateContent`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey }, body,
          redirect: 'error', signal: signal ? AbortSignal.any([signal, ctrl.signal]) : ctrl.signal,
        });
        if (!res.ok) {
          // Upstream error bodies may echo user input or credentials.
          await res.body?.cancel();
          console.error('LLM HTTP', models[i], res.status);
          if ((res.status === 404 || res.status === 429 || res.status >= 500) && i + 1 < models.length) continue; // try the fallback model
          this.failures++; this.failAt = Date.now(); return null;
        }
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text || '').join('') || '';
        this.failures = 0;
        if (json) { try { return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { return null; } }
        return text.trim();
      } catch {
        if (signal?.aborted) return null;
        console.error('LLM error', models[i]);
        if (i + 1 < models.length) continue;
        this.failures++; this.failAt = Date.now(); return null;
      } finally { clearTimeout(to); }
    }
    return null;
  }

  // ------------------------------------------------------------ settlement descriptions
  settlementFacts(w, sid) {
    const s = w.sGeo(sid), S = w.st.settlements[sid];
    if (!S) { const R = w.st.ruins[sid]; return { name: s.name, type: '遗迹', ruin: true, danger: R ? R.danger : 1 }; }
    const lord = w.st.npcs[S.lord];
    const prosperity = S.wealth / Math.max(1, S.pop);
    return {
      name: s.name, type: D.SETTLEMENT_TYPES[s.type].name, pop: Math.round(S.pop), faction: w.fName(S.owner),
      terrain: D.BIOMES[s.biome].name, river: s.river, coastal: s.coastal,
      lord: lord ? `${w.roleTitle(lord)}${lord.name}` : null,
      prosperity: prosperity > 4 ? '富庶' : prosperity > 2 ? '尚可' : prosperity > 0.8 ? '清贫' : '贫困',
      unrest: S.unrest > 70 ? '民怨沸腾' : S.unrest > 45 ? '人心不安' : S.unrest > 25 ? '略有怨言' : '安定',
      famine: S.famine > 0, plague: S.disease > 0.1, siege: S.siege ? w.fName(S.siege.by) : null,
      tourney: !!(S.tourney && S.tourney.until > w.st.time), fair: !!(S.fairUntil && S.fairUntil > w.st.time),
      fiefBaron: w.st.fiefs?.[sid]?.name || null,
      weather: S.weather, season: w.season, time: w.partOfDay(),
      foodPrice: S.prices.grain, foodBase: D.GOODS.grain.base,
    };
  }

  describeSettlement(w, sid) {
    const f = this.settlementFacts(w, sid);
    const s = w.sGeo(sid);
    if (f.ruin) {
      return `${f.name}的断壁残垣半埋在${D.BIOMES[s.biome].name}之中。${pick(['乌鸦在残破的塔顶盘旋。', '风穿过坍塌的拱门，发出呜咽般的声音。', '苔藓覆盖了刻着古老文字的石块。'])}据说这里藏着前朝的财宝，也藏着危险。`;
    }
    const where = s.coastal ? '海边' : s.river ? '河畔' : s.lake ? '湖畔' : D.BIOMES[s.biome].name + '上';
    const sizeWord = { 王都: '巍峨的王都', 城市: '繁忙的城市', 市镇: '热闹的市镇', 村庄: '宁静的村庄', 城堡: '戒备森严的城堡', 修道院: '肃穆的修道院' }[f.type];
    const parts = [];
    parts.push(`${f.name}是一座坐落在${where}的${sizeWord}，约有${f.pop}口人，隶属${f.faction}${f.fiefBaron ? `（${f.fiefBaron}男爵的封邑）` : ''}。`);
    const wt = WEATHER_TEXT[f.weather] ? pick(WEATHER_TEXT[f.weather]) : '';
    const scene = {
      王都: ['石砌的城墙上飘扬着王室旗帜', '大教堂的钟声回荡在街巷之间', '宫殿的尖塔俯瞰着熙攘的人群'],
      城市: ['狭窄的街道两旁挤满了作坊和店铺', '码头和市场上人声鼎沸', '行会大厅前停满了货车'],
      市镇: ['集市广场上摊贩们大声吆喝', '铁匠铺里叮当作响', '酒馆门口坐着晒太阳的老人'],
      村庄: ['茅草屋顶的农舍错落有致', '炊烟袅袅升起', '孩子们在泥路上追逐着鸡群'],
      城堡: ['城垛上的哨兵来回巡视', '吊桥下的护城河泛着绿光', '校场上士兵正在操练'],
      修道院: ['修士们在菜园里默默劳作', '回廊里传来低沉的颂歌', '钟楼的影子投在石板路上'],
    }[f.type];
    parts.push(`${f.time}，${wt}。${pick(scene)}。`);
    if (f.siege) parts.push(`城外驻扎着${f.siege}的围城大军，城门紧闭，人人面带惊惶。`);
    if (f.tourney) parts.push('城外校场彩旗招展，正在举办盛大的比武大会，各路骑士与武夫摩拳擦掌。（输入“比武”参赛）');
    if (f.fair) parts.push('城中正在举办盛大的集市，免抽行税，四方商贾云集。');
    if (f.famine) parts.push(pick(['街上随处可见面黄肌瘦的人，乞丐成群。', '粮店门口排起了长队，面包的价格高得吓人。']));
    if (f.plague) parts.push(pick(['一些门上画着白色的十字——那是瘟疫的标记。', '空气中弥漫着焚烧草药的烟味，人们用布捂着口鼻。']));
    if (!f.famine && !f.plague && !f.siege) {
      if (f.prosperity === '富庶') parts.push('这里看上去相当富足，衣着体面的人不少。');
      else if (f.prosperity === '贫困') parts.push('这里的人们衣衫褴褛，房屋年久失修。');
    }
    if (f.unrest === '民怨沸腾') parts.push('人们聚在角落里低声咒骂领主，空气里有一股火药味。');
    else if (f.unrest === '人心不安') parts.push('路人的神色有些紧张。');
    return parts.join('');
  }

  async enrichSettlement(w, sid) {
    if (!this.enabled) return null;
    const f = this.settlementFacts(w, sid);
    const key = `s:${sid}:${f.season}:${f.faction}:${f.famine}:${f.plague}:${!!f.siege}:${f.tourney}:${f.fair}:${f.weather}:${f.time}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const rumors = w.rumorsAt(sid, 3).map((r) => r.text);
    const sys = '你是一部写实风格的中世纪低魔奇幻文字冒险游戏的叙述者。用简体中文写作，第二人称，克制、具体、有画面感，避免陈词滥调和夸张的魔法。只描述给定事实，不要编造新的重大事件、人名或数字。';
    const prompt = `请用80到130个汉字描写玩家此刻所见的地点景象。\n地点事实(JSON)：${JSON.stringify(f)}\n当地近期传闻：${rumors.join('；') || '无'}`;
    const text = await this.llm(sys, prompt, { maxTokens: 300 });
    if (text) { this.cache.set(key, text); if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value); }
    return text;
  }

  describeWild(w, x, y) {
    const b = w.biomeAt(x, y); const wx = w.weatherAt(x, y);
    const i = w.tileIdx(x, y);
    const parts = [];
    parts.push(`你身处${D.BIOMES[b].name}。${pick(BIOME_FLAVOR[b] || ['四下无人'])}。${w.partOfDay()}，${pick(WEATHER_TEXT[wx.kind] || ['天气平常'])}。`);
    if (w.geo.road[i]) parts.push('一条车辙深深的土路从这里穿过。');
    if (w.geo.river[i]) parts.push('一条河流在附近流过，水声潺潺。');
    return parts.join('');
  }

  // ------------------------------------------------------------ NPC dialogue
  npcContext(w, npc, p) {
    const S = w.st.settlements[npc.sid]; const s = w.sGeo(npc.sid);
    const rel = npc.rel[p.uid] || 0;
    const rumors = w.rumorsAt(npc.sid, 5).map((r) => r.text);
    let cheap = [], dear = [];
    if (S) for (const g of D.GOOD_KEYS) { const r = S.prices[g] / D.GOODS[g].base; if (r < 0.6) cheap.push([r, D.GOODS[g].name]); if (r > 1.8) dear.push([r, D.GOODS[g].name]); }
    dear = dear.sort((a, b) => b[0] - a[0]).slice(0, 3).map((x) => x[1]);
    cheap = cheap.sort((a, b) => a[0] - b[0]).slice(0, 2).map((x) => x[1]);
    return { S, s, rel, rumors, cheap, dear };
  }

  npcReply(w, npc, p, text) {
    const { S, s, rel, rumors, cheap, dear } = this.npcContext(w, npc, p);
    const title = w.roleTitle(npc);
    const t = (text || '').trim();
    const warm = rel > 20 || (npc.traits.kindness > 0.6 && rel > -10);
    const cold = rel < -20 || (npc.traits.kindness < 0.25);
    const greet = warm ? pick([`“啊，${p.name}！见到你真高兴。”`, `“欢迎，朋友。”`, `“又见面了，${p.name}。”`]) : cold ? pick(['“有事快说，我很忙。”', '“又是个外乡人……”', '“嗯？”']) : pick(['“日安，旅人。”', '“有什么事吗？”', '“愿主保佑你。”']);
    const has = (...k) => k.some((x) => t.includes(x));
    const lines = [];
    if (has('你是谁', '名字', '介绍')) lines.push(`“我是${npc.name}，${s.name}的${title}。${npc.age > 55 ? '在这儿住了大半辈子了。' : ''}”`);
    else if (has('强盗', '盗匪', '土匪', '匪')) {
      const rr = rumors.find((r) => r.includes('强盗') || r.includes('帮') || r.includes('劫'));
      lines.push(rr ? `“听说了吗？${rr}”` : '“最近这一带还算太平，至少我没听说有强盗。”');
    } else if (has('战争', '打仗', '军队', '国王', '女王', '公爵')) {
      const f = S ? w.st.factions[S.owner] : null; const wars = f ? Object.keys(f.wars).map((k) => w.fName(+k)) : [];
      const ruler = f ? w.st.npcs[f.rulerId] : null;
      lines.push(wars.length ? `“我们正和${wars.join('、')}打仗呢。${npc.traits.courage < 0.4 ? '但愿战火别烧到这里……' : '他们最好别来送死。'}”` : `“${ruler ? `${w.rulerTitle(f, ruler.gender)}${ruler.name}` : '王上'}治下暂时没有战事，谢天谢地。”`);
    } else if (has('比武', '锦标', '擂台')) {
      lines.push(S && S.tourney && S.tourney.until > w.st.time ? `“校场上正办着比武大会呢！头筹足有${D.money(S.tourney.prize)}，你要有胆子就去试试（输入“比武”）。”` : '“眼下这里没办比武大会。春夏季节，大城和王都倒常有这种热闹。”');
    } else if (has('置业', '买房', '房子', '库房', '田庄', '铺面')) {
      lines.push(['town', 'city', 'capital', 'village'].includes(s.type) ? '“想在这儿安家置业？只要你钱袋够沉、名声不坏，随时可以置办宅院、铺面或田庄（输入“产业”）。”' : '“这儿可没有宅地卖给你，去村镇或城里问问吧。”');
    } else if (has('爵位', '封地', '骑士', '男爵', '贵族')) {
      lines.push('“想封爵？要么去投军立功（“参军”），要么替本国多办大事、攒够声望再去王都“拜见”君主。封了男爵还能领一处村庄封邑！”');
    } else if (has('打造', '锻造', '炼药', '制作')) {
      lines.push(npc.role === 'smith' ? '“要是你自备了铁矿和木料，付点工钱我就能替你打长剑、编锁子甲（输入“制作”查看配方）。”' : '“懂手艺的人自己就能裁绷带、熬药膏，要是打铁铸剑就得找铁匠铺了（输入“制作”）。”');
    } else if (has('价格', '粮价', '生意', '买', '卖', '货')) {
      lines.push(dear.length ? `“这里${dear.join('、')}贵得离谱，要是有人运来，准能赚一笔。”` : '“最近物价还算平稳。”');
      if (cheap.length) lines.push(`“倒是${cheap.join('、')}便宜得很，都快卖不出去了。”`);
    } else if (has('活', '工作', '委托', '任务', '赚钱')) {
      const cs = Object.values(w.st.contracts).filter((c) => c.sid === npc.sid && c.deadline > w.st.time);
      lines.push(cs.length ? `“确实有些活计。去看看告示吧（输入“委托”），${cs[0].text}”` : '“眼下没什么活儿。你可以去别处碰碰运气，或者在这儿打打零工。”');
    } else if (has('瘟疫', '病')) {
      lines.push(S && S.disease > 0.1 ? '“病人越来越多了……草药根本不够用。愿主怜悯我们。（也可以找神父“祈祷”求治）”' : '“谢天谢地，这里还没有疫病。”');
    } else if (has('遗迹', '宝藏', '古')) {
      const ruins = w.geo.settlements.filter((r) => r.type === 'ruin').sort((a, b) => Math.hypot(a.x - s.x, a.y - s.y) - Math.hypot(b.x - s.x, b.y - s.y));
      if (ruins[0]) lines.push(`“往${w.dirName(s.x, s.y, ruins[0].x, ruins[0].y)}走，有个地方叫${ruins[0].name}。老人们说那里闹鬼，但也有人说里面埋着前朝的金子。”`);
    } else if (has('路', '怎么去', '在哪')) {
      const target = w.geo.settlements.find((x) => t.includes(x.name));
      if (target) { const h = w.routeHours(npc.sid, target.id); lines.push(isFinite(h) ? `“${target.name}啊，在${w.dirName(s.x, s.y, target.x, target.y)}边。沿着大路走，大概要${Math.round(h)}个时辰。”` : `“${target.name}？那地方我只听说过，在${w.dirName(s.x, s.y, target.x, target.y)}边很远的地方。”`); }
      else lines.push('“你要去哪儿？说个地名。”');
    }
    if (!lines.length) {
      // talk about what's on their mind, driven by the real local situation
      const concerns = [];
      if (S && S.siege) concerns.push(`“${w.fName(S.siege.by)}的军队就在城外……我们能撑多久？”`);
      if (S && S.tourney && S.tourney.until > w.st.time) concerns.push(`“外头正在办比武大会，连远方的骑士都赶来了！”`);
      if (S && S.fairUntil && S.fairUntil > w.st.time) concerns.push('“这几天赶上大集市，买卖最是划算！”');
      if (S && S.famine) concerns.push('“粮仓空了，孩子们在挨饿。要是谁能运粮来，领主一定会重赏。”');
      if (S && S.disease > 0.1) concerns.push('“瘟疫……昨天又抬出去好几具尸体。”');
      if (S && S.unrest > 60) concerns.push(`“${npc.role === 'lord' ? '刁民们又在闹事了。' : '领主只知道收税，我们快活不下去了。'}”`);
      if (dear.length && npc.role === 'merchant') concerns.push(`“${dear[0]}的价钱涨疯了，要是你有货，卖给我吧。”`);
      if (rumors.length) concerns.push(`“你听说了吗？${pick(rumors.slice(0, 3))}”`);
      const roleLine = {
        smith: '“要兵器还是盔甲？自备铁矿也能找我锻造。（输入“商店”或“制作”）”',
        innkeeper: '“来杯麦酒，还是掷两把骰子玩玩？旅人的消息我这儿最多。（“打听”/“赌骰”/“留言”）”',
        priest: '“愿主赐你平安。若身染沉疴，可在堂前虔心祈祷或施舍济贫。（“祈祷”/“施舍”）”',
        captain: '“最近路上不太平，看到通缉犯离远点，出门最好结伴而行。”',
        merchant: '“想做大买卖，不如在城里置办处宅院库房屯货。（“市场”/“产业”）”',
        lord: '“我的领地需要能干的人。立下功劳，将来未必不能封爵受邑。（“委托”/“拜见”）”',
        ruler: '“你来到王座之前，有何功绩要呈报？（“拜见”可求封爵位或封邑）”',
      }[npc.role];
      if (roleLine) concerns.push(roleLine);
      lines.push(concerns.length ? pick(concerns) : '“今天天气不错，是吧？”');
    }
    return `${npc.name}（${title}）：${greet}${lines.join('')}`;
  }

  async npcReplyLLM(w, npc, p, text) {
    if (!this.enabled) return null;
    const { S, s, rel, rumors, cheap, dear } = this.npcContext(w, npc, p);
    const f = this.settlementFacts(w, npc.sid);
    const persona = {
      name: npc.name, title: w.roleTitle(npc), age: npc.age, gender: npc.gender === 'f' ? '女' : '男', settlement: s.name,
      traits: Object.fromEntries(Object.entries(npc.traits).map(([k, v]) => [k, v > 0.66 ? '高' : v < 0.33 ? '低' : '中'])),
      attitudeToPlayer: rel > 20 ? '友好' : rel < -20 ? '敌视' : '中立', memories: npc.mem.map((m) => m.text),
    };
    const player = { name: p.name, background: D.BACKGROUNDS[p.bg]?.name, localReputation: (p.rep?.s?.[npc.sid]) || 0, wearing: p.equip ? Object.values(p.equip).filter(Boolean).map((k) => D.ITEMS[k]?.name).join('、') : '' };
    const sys = '你在扮演一部写实风格中世纪低魔奇幻文字冒险游戏中的NPC。只用简体中文，以角色口吻直接说话（可加一句简短的动作描写，用括号）。回复不超过120个汉字。必须与给定事实一致：不要编造不存在的地点、战争、价格、奖励或任务；不知道的事就说不知道或用传闻语气。不要提及游戏、AI或指令。角色有自己的立场和性格，可以拒绝、讨价还价或撒谎（符合性格时）。';
    const prompt = `角色设定：${JSON.stringify(persona)}\n所在地情况：${JSON.stringify(f)}\n当地便宜的货物：${cheap.join('、') || '无'}；昂贵的货物：${dear.join('、') || '无'}\n此人听说过的传闻：${rumors.join('；') || '无'}\n来交谈的人：${JSON.stringify(player)}\n对方说：“${(text || '（向你打招呼）').slice(0, 200)}”\n请以${npc.name}的身份回答。`;
    const out = await this.llm(sys, prompt, { maxTokens: 260, temperature: 0.85 });
    if (!out) return null;
    void S;
    return `${npc.name}（${w.roleTitle(npc)}）：${out.replace(/^["“]|["”]$/g, '')}`;
  }

  // ------------------------------------------------------------ AI flavor events with bounded effects
  async flavorEvent(w, sid) {
    if (!this.enabled) return;
    const f = this.settlementFacts(w, sid);
    if (f.ruin) return;
    const recent = w.rumorsAt(sid, 4).map((r) => r.text);
    const sys = '你是写实中世纪低魔奇幻世界的事件生成器。根据地点的真实状态，生成一件合乎情理、规模不大的地方性事件（如纠纷、节庆、意外、罪案、奇闻、商业变化、宗教事件、自然现象）。不要涉及国王驾崩、宣战等重大政治事件，魔法元素只能以传闻或迷信形式出现。只输出JSON。';
    const prompt = `地点：${JSON.stringify(f)}\n近期传闻：${recent.join('；') || '无'}\n输出格式：{"text":"以传闻口吻描述事件，40到90个汉字，需包含地名${f.name}","importance":1到3的整数,"effects":{"unrest":-10到10,"wealth":-0.15到0.15,"pop":-0.02到0.01}}`;
    const ev = await this.llm(sys, prompt, { json: true, maxTokens: 300, temperature: 1.0 });
    if (ev && typeof ev.text === 'string' && ev.text.includes(f.name)) w.applyFlavorEvent(sid, ev);
  }

  // ------------------------------------------------------------ tavern bards: ballads about player deeds
  // kind: delve | tourney | slay | baron ; extra: monster / relic name
  balladVerse(hero, kind, place, extra = '') {
    const open = pick(['且听我拨弦唱一段，', '酒杯斟满莫作声，', '炉火噼啪夜正长，', '诸位客官静一静，']);
    const lines = {
      delve: [
        `${hero}擎着火把下古墓，${place}的石阶七重深；亡灵守卫刀生锈，哪敌得过活人心。`,
        `${place}地底风阴冷，白骨堆里卧着王；${hero}一剑断了千年梦，背着${extra || '古宝'}见了天光。`,
        `莫说古墓无人敢，${hero}偏往黑处行；机关毒针都躲过，${place}的宝藏归了英雄名。`,
      ],
      tourney: [
        `${place}城下号角响，彩旗翻飞马蹄忙；${hero}一枪挑落冠军盔，满城姑娘抛花香。`,
        `三场比试三场胜，${hero}的名字传四方；${place}的看台都站起，酒馆里至今还在讲。`,
      ],
      slay: [
        `${place}的农夫夜不眠，只怕${extra || '凶兽'}闯进村；${hero}提刀进了黑林子，天亮拖回一颗狰狞的头。`,
        `${extra || '那怪物'}吃了多少牛羊，吓哭了多少孩童；直到${hero}走过${place}，从此山林又安宁。`,
      ],
      baron: [
        `从前是个赶路人，鞋底磨穿泥满身；如今${hero}坐上${place}的高椅，人人称一声男爵大人。`,
        `王座前面跪下去，起身已是一方主；${hero}领了${place}的纹章旗，莫忘当年吃过的苦。`,
      ],
      blight: [
        `黑雾从${place}地底涌，万里良田枯成灰；幸得${hero}提灯下深墓，一剑斩散百年霉。`,
        `莫道生灵无救处，${hero}敢踏枯萎土；荡平${place}墓底灾，青草又满春风路。`,
      ],
    }[kind] || [`${hero}在${place}做下了一件了不起的事，酒客们至今还在传唱。`];
    const title = { delve: `${place}古墓谣`, tourney: `${place}比武歌`, slay: `屠${extra || '兽'}行`, baron: `${place}男爵赋`, blight: `${place}平灾颂` }[kind] || '英雄小调';
    return { title, verse: open + pick(lines) };
  }

  async balladLLM(hero, kind, place, extra = '') {
    if (!this.enabled) return null;
    const what = { delve: `深入${place}古墓，击败亡灵守卫，带回${extra || '古宝'}`, tourney: `在${place}比武大会连胜三场夺魁`, slay: `在${place}附近杀死了${extra || '凶兽'}`, baron: `获封${place}男爵`, blight: `深入${place}斩灭枯萎之源，令黑土重焕生机` }[kind] || `在${place}立下功绩`;
    const sys = '你是写实中世纪低魔奇幻世界酒馆里的吟游诗人。用通俗押韵的中文民谣体写四句歌词（每句7到12字，用逗号或分号分隔），朴实、带点夸张和幽默，不要出现现代词汇。只输出歌词本身。';
    const out = await this.llm(sys, `英雄：${hero}；事迹：${what}。`, { maxTokens: 160, temperature: 1.0 });
    if (!out || out.length < 12 || out.length > 120) return null;
    return out.replace(/\s+/g, '').replace(/^[“"]|[”"]$/g, '');
  }

  // ------------------------------------------------------------ v2.6 fortune, riddle, fate-system & soul narration
  async fortuneLLM(kind, facts) {
    if (!this.enabled) return null;
    const label = { tmap: '意外得到一张旧藏宝图', relic: '偶得一件来历不凡的古遗物', sys: '误触一卷神秘的《命运契书》', soul: '唤醒并被一缕上古大能残魂附体' }[kind] || '奇遇';
    const sys = '你是写实中世纪低魔奇幻文字冒险游戏的叙述者。用简体中文、第二人称描写一段罕见的奇遇遭遇，60到115个汉字，克制、古朴、富有宿命感与画面感，避免网文套话和现代词汇。只描写给定事实，不要新增数值奖励或改变剧情结果。';
    const out = await this.llm(sys, `奇遇类型：${label}
事实(JSON)：${JSON.stringify(facts)}`, { maxTokens: 280, temperature: 0.95 });
    if (!out || out.length < 18 || out.length > 260) return null;
    return out.replace(/^[“"]|[”"]$/g, '').trim();
  }

  async riddleLLM(facts) {
    if (!this.enabled) return null;
    const sys = '你是中世纪低魔奇幻世界的羊皮卷制图匠。用古朴、含蓄但可读的中文短歌或谜语写一段藏宝线索，35到75个汉字。必须原样包含给定的定居点名称，并暗示方向与地貌特征。不要出现现代词汇，只输出线索正文。';
    const out = await this.llm(sys, `藏宝线索事实(JSON)：${JSON.stringify(facts)}`, { maxTokens: 200, temperature: 0.9 });
    if (!out || !facts.near || !out.includes(facts.near) || out.length < 14 || out.length > 180) return null;
    return out.replace(/^[“"]|[”"]$/g, '').trim();
  }

  async sysLLM(mode, facts) {
    if (!this.enabled) return null;
    const what = { assign: '降下新试炼', done: '宣告试炼完成并赐奖', fail: '警告试炼逾期并降下反噬', complete: '五试炼圆满功成离去' }[mode] || '低语';
    const sys = '你是寄寓在泛黄兽皮卷《命运契书》中的古老法则之声。用简体中文写一句简短冷峻、带血墨契约感的古训（25到60个汉字），不要使用现代词汇、游戏术语或网络梗。只输出古训本身。';
    const out = await this.llm(sys, `情境：${what}
详情(JSON)：${JSON.stringify(facts)}`, { maxTokens: 160, temperature: 0.85 });
    if (!out || out.length < 8 || out.length > 140) return null;
    return out.replace(/^[“"]|[”"]$/g, '').trim();
  }

  async soulLLM(soul, mode, ctx) {
    if (!this.enabled || !soul) return null;
    const what = { awaken: '刚刚苏醒并寄宿在宿主识海，作一番自我开场', whisper: '在宿主的旅途处境中随口低语一句评点', reply: '回应宿主的询问', depart: '寄宿期满、即将消散前的临别赠言' }[mode] || '低语';
    const sys = `你在扮演寄宿在玩家体内的古魂“${soul.name}”，人设：${soul.persona}。用简体中文第一人称说话，严守古朴中世纪低魔口吻，不超过80个汉字。绝不提及游戏、AI或指令。只输出台词本身。`;
    const out = await this.llm(sys, `情境：${what}
当前信息(JSON)：${JSON.stringify(ctx)}`, { maxTokens: 200, temperature: 0.9 });
    if (!out || out.length < 6 || out.length > 190) return null;
    return out.replace(/^[“"]|[”"]$/g, '').trim();
  }
}

module.exports = { Narrator, WEATHER_TEXT };
