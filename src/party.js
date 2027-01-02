'use strict';
// Party membership and shared objectives live in the world. Socket invitations are ephemeral.
// The first member leads. UIDs stay on the server, even when showing offline teammates.
const D = require('./data');
const { commissions } = require('./party-jobs');

const MAX_MEMBERS = 5;
const INVITE_LIFE = 120000;
const snapshot = (p) => ({ uid: p.uid, name: p.name, bg: p.bg });
const occupation = (p) => D.BACKGROUNDS[p.bg]?.name || '旅人';
const together = (p, q) => p.x === q.x && p.y === q.y;

function status(p) {
  if (!p?._online) return '离线';
  if (p.dead || p.hp <= 0) return '倒下';
  if (p._battle) return '战斗';
  if (p.enc) return '遭遇';
  if (p.busy) return p.busy.label;
  if (p.delve) return '探索遗迹';
  if (p.service) return '服役';
  if (p.escort) return '护送商队';
  if (p.travel) return '赶路';
  return '';
}

const party = {
  ...commissions,

  indexParties() {
    this.teams = new Map();
    for (const team of Object.values(this.w.st.parties)) {
      for (const member of team.members) this.teams.set(member.uid, team);
    }
  },
  partyOf(p) { return this.teams.get(p.uid); },

  restoreParty(p) {
    const team = this.partyOf(p);
    const seat = team?.members.find((entry) => entry.uid === p.uid);
    // A descendant or a saved character from an older world must not inherit the seat.
    if (seat && (p.dead || seat.name !== p.name || seat.bg !== p.bg)) this.detachParty(p, '离队');
    const leader = this.partyOf(p)?.members[0];
    p.leader = leader && leader.uid !== p.uid ? leader.uid : null;
  },

  // Includes only companions who can actually fight and follow right now.
  party(p) {
    const team = this.partyOf(p);
    if (!team || team.members[0].uid !== p.uid) return [p];
    const followers = team.members.slice(1).map((m) => this.players.get(m.uid));
    return [p, ...followers.filter((m) => !status(m) && together(p, m))];
  },
  partyBlock(p) { return status(p); },

  notifyParty(team, text, k = 'sys', except = null) {
    if (!team) return;
    for (const seat of team.members) {
      const m = this.players.get(seat.uid);
      if (!m?._online || m.dead || m === except) continue;
      if (text) this.msg(m.uid, k, text);
      this.sendState(m);
    }
  },
  notifyPartyPresence(p, online) {
    if (!online) this.clearInvitations(p);
    this.notifyParty(this.partyOf(p), `${p.name}${online ? '重新上线' : '暂时离线'}，队伍与委托进度已保留。`, 'sys', p);
  },

  // A member can always leave an offline leader. Any roster change cancels the contract.
  detachParty(p, why) {
    this.clearInvitations(p);
    const team = this.partyOf(p);
    if (!team) return;
    const former = { members: team.members };
    const dissolve = team.members[0].uid === p.uid || team.members.length <= 2;
    const cancelled = team.job ? '本次团队委托已取消。' : '';
    team.job = null;
    if (dissolve) delete this.w.st.parties[team.id];
    else team.members = team.members.filter((m) => m.uid !== p.uid);
    for (const seat of former.members) {
      if (!dissolve && seat.uid !== p.uid) continue;
      this.teams.delete(seat.uid);
      const member = this.players.get(seat.uid);
      if (member) { member.leader = null; member._dirty = true; }
    }
    this.notifyParty(former, `${p.name}${why}。${dissolve ? '队伍解散。' : ''}${cancelled}`);
  },

  clearInvitations(p) {
    p._partyInvite = null;
    for (const m of this.players.values()) {
      if (m._partyInvite?.from === p.uid) {
        m._partyInvite = null;
        if (m._online) this.sendState(m);
      }
    }
  },
  partyInviter(p) {
    const inv = p._partyInvite;
    if (!inv || inv.expires <= Date.now()) return null;
    const other = this.players.get(inv.from);
    return other?._online && !other.dead && other.name === inv.name ? other : null;
  },

  // Both direct invitations and the original "follow" command require the other player's consent.
  inviteBlock(leader, recruit) {
    if (leader === recruit) return '不能邀请自己。';
    if (leader.leader) return '只有队长可以邀请新队员。';
    const team = this.partyOf(leader);
    if (team?.job) return '委托进行中，交付或放弃后才能更换队员。';
    if (team?.members.length >= MAX_MEMBERS) return '队伍已满。';
    if (this.partyOf(recruit)) return `${recruit.name}已有队伍。`;
    for (const m of [leader, recruit]) {
      if (status(m)) return `${m.name}正在${status(m)}，暂时无法组队。`;
    }
    return '';
  },
  sendPartyInvite(p, arg, request) {
    const other = this.players.get(this.byName.get(arg));
    if (!other?._online || other.dead) return this.msg(p.uid, 'err', '未找到这名在线冒险者。输入“谁”查看在线名单。');
    const reason = request ? this.inviteBlock(other, p) : this.inviteBlock(p, other);
    if (reason) return this.msg(p.uid, 'err', reason);
    if (this.partyInviter(other)) return this.msg(p.uid, 'err', '对方有待处理的组队邀请。');
    other._partyInvite = { from: p.uid, name: p.name, request, expires: Date.now() + INVITE_LIFE };
    const action = request ? '申请加入你带领的队伍' : '邀请你组队，由对方带队';
    this.msg(other.uid, 'event', `${p.name}（${occupation(p)}）${action}。两分钟内输入“接受组队”或“拒绝组队”。同地时自动跟随并共同作战。`);
    this.msg(p.uid, 'sys', `已向${other.name}发出${request ? '入队申请' : '组队邀请'}。`);
    this.sendState(other);
  },
  cmdPartyInvite(p, arg) {
    if (!arg) return this.cmdParty(p);
    this.sendPartyInvite(p, arg, false);
  },
  cmdFollow(p, arg) {
    if (this.partyInviter(p)?.name === arg && !p._partyInvite.request) return this.cmdPartyJoin(p);
    this.sendPartyInvite(p, arg, true);
  },
  cmdPartyJoin(p) {
    const other = this.partyInviter(p);
    if (!other) return this.msg(p.uid, 'err', '没有待处理的邀请，或邀请已过期。');
    const [leader, recruit] = p._partyInvite.request ? [p, other] : [other, p];
    const reason = this.inviteBlock(leader, recruit);
    if (reason) return this.msg(p.uid, 'err', reason);
    p._partyInvite = null;
    let team = this.partyOf(leader);
    if (!team) {
      team = { id: this.w.id('party'), members: [snapshot(leader)], job: null };
      this.w.st.parties[team.id] = team;
      this.teams.set(leader.uid, team);
    }
    team.members.push(snapshot(recruit));
    this.teams.set(recruit.uid, team);
    recruit.leader = leader.uid;
    recruit._dirty = true;
    this.clearInvitations(recruit);
    this.notifyParty(team, `${recruit.name}加入队伍！队长${leader.name}负责行军与迎战。同地自动跟随，异地输入“会合”，输入“离队”可退出。`, 'good');
  },
  cmdPartyDecline(p) {
    const other = this.partyInviter(p);
    p._partyInvite = null;
    if (!other) return this.msg(p.uid, 'sys', '没有待处理的组队邀请。');
    this.msg(other.uid, 'sys', `${p.name}婉拒了你的组队提议。`);
    this.msg(p.uid, 'sys', '已婉拒。');
    this.sendState(other);
  },
  cmdRally(p) {
    const leader = this.players.get(p.leader);
    if (!leader?._online) return this.msg(p.uid, 'err', '需要队长在线，队员才能前往会合。');
    if (status(p)) return this.msg(p.uid, 'err', `你正在${status(p)}，暂时不能会合。`);
    if (together(p, leader)) return this.msg(p.uid, 'sys', '你与队长已在同一地点。');
    return this.cmdGo(p, `${leader.x},${leader.y}`);
  },
  cmdPartyChat(p, arg) {
    const team = this.partyOf(p);
    if (!team || !arg) return this.msg(p.uid, 'err', '请先组队，再用“队聊 内容”与队友交流。');
    for (const m of team.members) this.msg(m.uid, 'chat', `【队伍】${p.name}：${arg}`);
  },
  cmdLeave(p) {
    if (!this.partyOf(p)) return this.msg(p.uid, 'sys', '你不在任何队伍里。');
    this.detachParty(p, '离队');
  },
  cmdPartyDisband(p) {
    if (!this.partyOf(p) || p.leader) return this.msg(p.uid, 'err', '只有队长能解散队伍。');
    this.detachParty(p, '收起了队旗');
  },
  cmdParty(p) {
    const info = this.partyInfo(p);
    if (!info.leader) return this.msg(p.uid, 'sys', '你目前独自一人。输入“邀请组队 名字”邀请在线玩家，或“跟随 名字”申请加入。');
    const roster = info.members.map((m) => `${m.name === info.leader ? '★' : ''}${m.name}（${m.bg} · ${m.place} · ${m.status}）`);
    this.msg(p.uid, 'sys', `队伍 ${roster.length}/${MAX_MEMBERS}\n${roster.join('\n')}\n${info.active ? info.active.title + ' · ' + info.active.progress : '输入“团队委托”查看机会。'}`);
  },

  partyInfo(p) {
    const team = this.partyOf(p);
    const leader = team?.members[0].name || null;
    const members = (team?.members || []).map((seat) => {
      const m = this.players.get(seat.uid);
      const online = !!m?._online;
      return {
        name: seat.name, bg: occupation(seat), online, here: online && together(p, m),
        place: online ? this.place(m) : '离线', status: status(m) || '就绪',
        hp: online ? Math.round(m.hp) : null, maxHp: online ? this.maxHp(m) : null,
      };
    });
    const from = this.partyInviter(p);
    const invite = from ? { from: from.name, bg: occupation(from), place: this.place(from), request: p._partyInvite.request } : null;
    const candidates = [];
    if (!p.leader && !team?.job && members.length < MAX_MEMBERS && !status(p)) {
      for (const m of this.players.values()) {
        if (m === p || this.partyOf(m) || status(m)) continue;
        candidates.push({ name: m.name, bg: occupation(m), here: together(p, m), invited: this.partyInviter(m) === p });
      }
      candidates.sort((a, b) => Number(b.here) - Number(a.here));
    }
    const actions = [];
    const isLeader = !!team && !p.leader;
    if (p.leader && members[0]?.online && !members[0].here && !status(p)) actions.push({ label: '前往会合', cmd: '会合' });
    if (isLeader && team.job) actions.push({ label: '放弃团队委托', cmd: '放弃团队委托' });
    if (team) actions.push(isLeader ? { label: '解散队伍', cmd: '解散队伍' } : { label: '离队', cmd: '离队' });
    const active = team?.job ? this.partyProgress(p, team) : null;
    return { leader, isLeader, members, limit: MAX_MEMBERS, candidates: candidates.slice(0, 50), invite, active, actions };
  },
};

module.exports = { party };
