'use strict';
// Guilds and individual contracts keep their own boards. Team commissions have one
// shared objective and a fixed per-person purse, never a client-provided reward.
const D = require('./data');

const JOBS = [
  {
    id: 1, title: '暮色巡防', min: 2, max: 2, needs: [], pay: 12,
    text: '暮色里野兽逼近栅栏。带齐兵器，一同出栅迎战。',
    call: '栅门合上，蹄声从草里冲出，举盾迎上！',
    enemy: { name: '闯栅的野猪群', str: 5, beast: true },
  },
  {
    id: 2, title: '林地伏击', min: 2, max: 2, needs: ['squire', 'hunter'], pay: 24,
    text: '林间有贼人截路。猎人追踪脚印，扈从守住退路，合力击退他们。',
    call: '枯枝折断，贼人持斧扑出！',
    enemy: { name: '持斧的截路贼', str: 10 },
  },
  {
    id: 3, title: '救济车队', min: 3, max: 5, needs: ['peddler', 'novice'], pay: 30, journey: true,
    text: '货郎点齐粮袋，修士带上草药。沿路护送物资，击退匪徒后就地交付。',
    call: '匪徒从土坡后冲下，护住行囊迎战！',
    enemy: { name: '劫粮的山匪', str: 12 },
  },
  {
    id: 4, title: '勘查麦田', min: 2, max: 5, needs: ['farmer'], pay: 8,
    text: '麦田的沟渠被雨水冲塌了。请每名队员各巡查一段田埂，再由队长带回勘查记录。',
  },
];

const DYNAMIC_JOBS = [
  {
    id: 5, title: '急粮驰援', min: 2, max: 5, needs: ['peddler'], pay: 36, journey: true,
    text: '城中粮价吃紧。货郎清点急粮押往邻城互通有无，击退拦路饥匪后就地交付。',
    call: '饥匪盯上了粮车，亮出兵刃护住麻袋！',
    enemy: { name: '拦路劫粮的流寇', str: 13 },
  },
  {
    id: 6, title: '边防清剿', min: 2, max: 5, needs: ['squire'], pay: 32,
    text: '战乱引来溃兵与悍匪窥伺城防。扈从整队出城弹压，肃清外围据点。',
    call: '林边营火未熄，溃兵散勇提刀围了上来！',
    enemy: { name: '盘踞郊野的溃兵', str: 14 },
  },
  {
    id: 7, title: '防疫巡诊', min: 2, max: 5, needs: ['novice'], pay: 22, reliefDisease: 0.04,
    text: '街巷疫气蔓延。修士调配草药，每名队员分头巡检坊巷水井，再由队长汇总交付。',
  },
];
const findJob = (id) => JOBS.find((job) => job.id === Number(id)) || DYNAMIC_JOBS.find((job) => job.id === Number(id));
function availableJobsFor(game, sid) {
  const list = [...JOBS];
  const w = game.w;
  const s = sid != null ? w.st.settlements[sid] : null;
  if (!s) return list;
  if (s.famine || s.prices?.grain / D.GOODS.grain.base >= 1.35) list.push(DYNAMIC_JOBS[0]);
  if (s.siege || w.atWarAny(s.owner)) list.push(DYNAMIC_JOBS[1]);
  if ((s.disease || 0) >= 0.08) list.push(DYNAMIC_JOBS[2]);
  return list;
}
function describe(job, place) {
  const count = job.min === job.max ? `${job.min} 人` : `${job.min}–${job.max} 人`;
  const roles = job.needs.map((bg) => D.BACKGROUNDS[bg].name).join('、');
  return {
    id: job.id, title: job.title, text: `${job.text}${place ? ' 目的地 · ' + place : ''}`,
    requirement: `${count} · ${roles ? '须有' + roles : '职业不限'}`, reward: `每人 ${D.money(job.pay)}`,
  };
}

const commissions = {
  partyRequirement(team, job) {
    if (!team) return '请先组队。';
    const { members } = team;
    if (members.length < job.min || members.length > job.max) return `人数不符，现有 ${members.length} 人。`;
    const leader = this.players.get(members[0].uid);
    for (const seat of members) {
      const m = this.players.get(seat.uid);
      const block = this.partyBlock(m);
      if (block) return `${seat.name} · ${block}`;
      if (m.name !== seat.name || m.bg !== seat.bg) return '队伍成员已变更。';
      if (m.x !== leader.x || m.y !== leader.y) return `等候${m.name}与队长会合。`;
      if (m.partyPaid?.[job.id] === this.w.day) return `${m.name}今日已完成此委托。`;
    }
    const missing = job.needs.filter((bg) => !members.some((m) => m.bg === bg));
    return missing.length ? `还缺${missing.map((bg) => D.BACKGROUNDS[bg].name).join('、')}。` : '';
  },

  partyDestination(sid) {
    // A connected neighbouring settlement keeps the route short and navigable.
    const roads = this.w.geo.adj[sid].filter((edge) => this.w.st.settlements[edge.to]);
    return roads.sort((a, b) => a.hours - b.hours)[0]?.to ?? null;
  },
  partyJobs(p) {
    if (!this.S(p) || p.dead) return [];
    const team = this.partyOf(p);
    const dest = this.partyDestination(p.sid);
    return availableJobsFor(this, p.sid).map((job) => {
      let reason = team?.job ? '队伍已有委托。' : p.leader ? '由队长接取。' : this.partyRequirement(team, job);
      if (job.journey && dest == null) reason = '此地暂无可通行的商路。';
      return {
        ...describe(job, job.journey && dest != null ? this.w.sName(dest) : ''),
        reason, canAccept: !reason, cmd: `接受团队委托 ${job.id}`,
      };
    });
  },
  cmdPartyJobs(p) {
    const jobs = this.partyJobs(p);
    const active = this.partyOf(p)?.job ? this.partyProgress(p, this.partyOf(p)) : null;
    if (active) this.msg(p.uid, 'sys', `【${active.title}】${active.progress}　${active.action?.cmd || active.reason}`);
    if (!jobs.length) return this.msg(p.uid, 'sys', '有人烟的城镇才发布团队委托。');
    const lines = jobs.map((j) => `${j.id}. ${j.title} · ${j.requirement} · ${j.reward}\n${j.text} ${j.reason || j.cmd}`);
    this.msg(p.uid, 'sys', `【团队委托】职业按角色出身计算，各项每人每个游戏日可完成一次。\n${lines.join('\n')}`);
  },
  cmdPartyAccept(p, arg) {
    const card = this.partyJobs(p).find((j) => j.id === Number(arg));
    if (!card) return this.msg(p.uid, 'err', '请在城镇查看“团队委托”，按编号接取。');
    if (!card.canAccept) return this.msg(p.uid, 'err', card.reason);
    const team = this.partyOf(p);
    const job = findJob(card.id);
    team.job = { id: job.id, dest: job.journey ? this.partyDestination(p.sid) : p.sid, won: false, checked: [] };
    // Outstanding invitations cannot be used to bypass a locked roster.
    this.clearInvitations(p);
    this.notifyParty(team, `已接取【${card.title}】${card.text} ${card.reward}。离队或更换成员将取消此次委托。`, 'good');
  },

  // Commands below check the same, freshly computed eligibility as the UI. No timing
  // window between rendering a button and executing it can bypass role or party checks.
  partyProgress(p, team) {
    const active = team.job;
    const job = findJob(active.id);
    const place = this.w.sName(active.dest);
    const captain = team.members[0];
    const atGoal = this.players.get(captain.uid)?.sid === active.dest;
    const blocked = this.partyRequirement(team, job);
    const seen = active.checked.length;
    const done = job.enemy ? active.won : seen === team.members.length;
    const ready = !blocked && atGoal && done;
    const progress = !atGoal ? `全队前往${place}` : done ? '目标达成，等候交付' :
      job.enemy ? `击退${job.enemy.name} · 0/1` : `已巡查 ${seen}/${team.members.length} ${job.reliefDisease ? '口水井' : '段田埂'}`;
    let reason = blocked, action = null;
    if (!blocked) {
      if (atGoal && !job.enemy && !done) {
        if (active.checked.includes(p.uid)) reason = '你已巡查，等待其他队员。';
        else {
          const cmd = job.reliefDisease ? '巡查水井' : '巡查田埂';
          action = { label: cmd, cmd };
        }
      } else if (p.uid !== captain.uid) reason = `由队长${captain.name}带队行动。`;
      else if (!atGoal) action = { label: `前往${place}`, cmd: `去 ${place}` };
      else if (ready) action = { label: '交付领奖', cmd: '交付团队委托' };
      else action = { label: '一同迎战', cmd: '迎战委托' };
    }
    return { ...describe(job, place), progress, ready, action, reason };
  },
  validPartyAction(p, cmd) {
    const team = this.partyOf(p);
    if (!team?.job) { this.msg(p.uid, 'err', '当前没有团队委托。'); return null; }
    const view = this.partyProgress(p, team);
    if (view.action?.cmd === cmd) return team;
    this.msg(p.uid, 'err', view.reason || `请先完成当前步骤 · ${view.progress}。`);
    return null;
  },
  cmdPartyFight(p) {
    const team = this.validPartyAction(p, '迎战委托');
    if (!team) return;
    const active = team.job;
    const job = findJob(active.id);
    const foe = { ...job.enemy, hp: job.enemy.str, kind: 'commission', sprite: job.enemy.beast ? 'boar' : 'gang', tmp: true, x: p.x, y: p.y, near: p.sid };
    for (const seat of team.members) this.msg(seat.uid, 'danger', job.call);
    this.fight(p, 'monster', foe, 1, (result) => {
      if (team.job !== active) return; // A casualty can invalidate the roster during resolution.
      active.won = result.win;
      const outcome = job.journey ? '匪徒退散，清点行囊。' : '敌人已经退走。';
      this.notifyParty(team, result.win ? `${outcome}队长可“交付团队委托”领取全队报酬。` : '暂且后退。整顿伤势后，可再次“迎战委托”。', result.win ? 'good' : 'bad');
    });
  },
  cmdPartyInspect(p) {
    const wells = findJob(this.partyOf(p)?.job?.id)?.reliefDisease;
    const team = this.validPartyAction(p, wells ? '巡查水井' : '巡查田埂');
    if (!team) return;
    team.job.checked.push(p.uid);
    this.notifyParty(team, `${p.name}查过${wells ? '一口水井' : '一段田埂'}。${this.partyProgress(p, team).progress}。`, 'good');
  },
  cmdPartyDeliver(p) {
    const team = this.validPartyAction(p, '交付团队委托');
    if (!team) return;
    const job = findJob(team.job.id);
    // Consume the objective before awarding any gold. Repeated commands never replay it.
    team.job = null;
    for (const seat of team.members) {
      const m = this.players.get(seat.uid);
      m.partyPaid[job.id] = this.w.day;
      m.gold = D.r2(m.gold + job.pay);
      m.stats.deliveries++;
      this.repS(m, p.sid, 4);
      this.gainXp(m, job.enemy ? 'combat' : 'survival', 4);
      if (this.sysHook) this.sysHook(m, 'contract', 1);
      if (job.reliefDisease) m.fatigue = Math.max(0, (m.fatigue || 0) - 8);
      m._dirty = true;
      this.save(m);
    }
    let extra = '';
    if (job.reliefDisease) {
      const S = this.w.st.settlements[p.sid];
      if (S) S.disease = Math.max(0, (S.disease || 0) - job.reliefDisease);
      extra = '当地疫气稍减，全队疲劳 -8。';
    }
    this.notifyParty(team, `【${job.title}】委托完成，全队每人领到${D.money(job.pay)}，当地声望 +4。${extra}`, 'good');
  },
  cmdPartyAbandon(p) {
    const team = this.partyOf(p);
    if (!team?.job || p.leader) return this.msg(p.uid, 'err', '只有队长能够放弃已接取的团队委托。');
    const title = findJob(team.job.id).title;
    team.job = null;
    this.notifyParty(team, `队长放弃了【${title}】，队伍可以接取其他委托。`);
  },
};

module.exports = { commissions };
