'use strict';
// Bidirectional friendships live on w.st.friends so removals stay consistent even when one side is offline.
// Pending friend requests are ephemeral per-socket/player objects. UIDs never leave the server.
const D = require('./data');
const travel = require('./travel');

const REQ_LIFE = 180000;
const MAX_FRIENDS = 50;
const occupation = (bg) => D.BACKGROUNDS[bg]?.name || '旅人';
const together = (p, q) => p.x === q.x && p.y === q.y;

const friends = {
  friendBook(uid) {
    const all = this.w.st.friends;
    return all[uid] || (all[uid] = Object.create(null));
  },

  isFriend(uidA, uidB) {
    const books = this.w.st.friends;
    return !!(books[uidA]?.[uidB] && books[uidB]?.[uidA]);
  },

  syncFriendProfile(p) {
    if (!p?.uid) return;
    const mine = this.w.st.friends?.[p.uid];
    if (!mine) return;
    for (const otherUid of Object.keys(mine)) {
      const reverse = this.w.st.friends?.[otherUid]?.[p.uid];
      if (reverse) {
        reverse.name = p.name;
        reverse.bg = p.bg;
      }
      const onlineOther = this.players.get(otherUid);
      if (onlineOther?._online) this.sendState(onlineOther);
    }
  },

  activeFriendReqs(p) {
    if (!p._friendReqs?.length) return [];
    const now = Date.now();
    const list = p._friendReqs.filter((r) => {
      if (!r || r.expires <= now) return false;
      const other = this.players.get(r.from);
      return !!(other?._online && !other.dead && other.name === r.name && !this.isFriend(p.uid, r.from));
    });
    p._friendReqs = list;
    return list;
  },

  clearFriendRequests(p) {
    const senders = new Set((p._friendReqs || []).map((r) => r.from));
    p._friendReqs = [];
    for (const m of this.players.values()) {
      const incoming = m._friendReqs?.some((r) => r.from === p.uid);
      if (incoming) m._friendReqs = m._friendReqs.filter((r) => r.from !== p.uid);
      if ((incoming || senders.has(m.uid)) && m._online) this.sendState(m);
    }
  },

  findFriendOnline(p, name) {
    const q = String(name || '').trim();
    if (!q) return null;
    const m = this.players.get(this.byName.get(q));
    return m?._online && !m.dead && this.isFriend(p.uid, m.uid) ? m : null;
  },

  onlineTeleportableFriends(p) {
    return this.friendsInfo(p).list.filter((f) => f.canTeleport);
  },

  linkFriends(a, b) {
    const now = this.w.st.time;
    this.friendBook(a.uid)[b.uid] = { name: b.name, bg: b.bg, since: now };
    this.friendBook(b.uid)[a.uid] = { name: a.name, bg: a.bg, since: now };
    a._friendReqs = (a._friendReqs || []).filter((r) => r.from !== b.uid);
    b._friendReqs = (b._friendReqs || []).filter((r) => r.from !== a.uid);
  },

  cmdFriends(p) {
    const info = this.friendsInfo(p);
    const lines = [`【好友列表】（${info.list.length}/${MAX_FRIENDS}，在线 ${info.onlineCount} 人）`];
    if (info.requests.length) {
      lines.push('待处理申请：');
      for (const r of info.requests) {
        lines.push(`· ${r.from}（${r.bg}）请求加你为好友（输入“接受好友 ${r.from}”或“拒绝好友 ${r.from}”）`);
      }
    }
    if (!info.list.length) {
      lines.push('你还没有添加任何好友。输入“加好友 <名字>”结交在线旅人，成为好友后可免费传送到彼此身边！');
    } else {
      for (const f of info.list) {
        if (f.online) {
          lines.push(`· ${f.name}（${f.bg}）· 在线 · 位于 ${f.place}${f.here ? '（同地）' : ` · 约${f.dist}里格`}${f.canTeleport ? `（可“传送好友 ${f.name}”）` : ''}`);
        } else {
          lines.push(`· ${f.name}（${f.bg}）· 离线`);
        }
      }
    }
    lines.push('用法：加好友 <名字> / 传送好友 <名字> / 删好友 <名字>');
    this.msg(p.uid, 'sys', lines.join('\n'));
  },

  cmdAddFriend(p, arg) {
    const q = String(arg || '').trim();
    if (!q) return this.cmdFriends(p);
    const other = this.players.get(this.byName.get(q));
    if (!other?._online || other.dead) return this.msg(p.uid, 'err', '未找到这名在线冒险者。输入“谁”查看在线名单。');
    if (other === p) return this.msg(p.uid, 'err', '不能添加自己为好友。');
    if (this.isFriend(p.uid, other.uid)) return this.msg(p.uid, 'sys', `${other.name}已经是你的好友了。（输入“传送好友 ${other.name}”可前往其身边）`);
    if (Object.keys(this.friendBook(p.uid)).length >= MAX_FRIENDS) return this.msg(p.uid, 'err', '你的好友列表已满。');
    if (Object.keys(this.friendBook(other.uid)).length >= MAX_FRIENDS) return this.msg(p.uid, 'err', '对方的好友列表已满。');

    // A reciprocal request is consent from both players.
    if (this.activeFriendReqs(p).some((r) => r.from === other.uid)) return this.cmdAcceptFriend(p, q);

    const reqs = this.activeFriendReqs(other);
    if (reqs.some((r) => r.from === p.uid)) {
      return this.msg(p.uid, 'sys', `你已经向 ${other.name} 发送过好友申请了，请等待对方回应。`);
    }
    reqs.push({ from: p.uid, name: p.name, bg: p.bg, expires: Date.now() + REQ_LIFE });
    if (reqs.length > 10) reqs.shift();
    other._friendReqs = reqs;
    this.msg(other.uid, 'event', `${p.name}（${occupation(p.bg)}）请求加你为好友。成为好友后可互看位置、免费传送至对方身边。三分钟内输入“接受好友 ${p.name}”或“拒绝好友 ${p.name}”。`);
    this.msg(p.uid, 'sys', `已向 ${other.name} 发送好友申请。`);
    this.sendState(other);
  },

  cmdAcceptFriend(p, arg) {
    const q = String(arg || '').trim();
    const reqs = this.activeFriendReqs(p);
    if (!reqs.length) return this.msg(p.uid, 'err', '当前没有待处理的好友申请，或申请已过期。');
    if (!q && reqs.length > 1) return this.cmdFriends(p);
    const req = q ? reqs.find((r) => r.name === q) : reqs[reqs.length - 1];
    if (!req) return this.msg(p.uid, 'err', `未找到来自“${q}”的好友申请。`);
    const other = this.players.get(req.from);
    if (!other?._online || other.dead) {
      p._friendReqs = reqs.filter((r) => r !== req);
      return this.msg(p.uid, 'err', '对方已离线或倒下，申请已失效。');
    }
    if (Object.keys(this.friendBook(p.uid)).length >= MAX_FRIENDS) return this.msg(p.uid, 'err', '你的好友列表已满。');
    if (Object.keys(this.friendBook(other.uid)).length >= MAX_FRIENDS) return this.msg(p.uid, 'err', '对方的好友列表已满。');

    this.linkFriends(p, other);
    this.msg(p.uid, 'good', `你与 ${other.name} 成为了好友！日后可随时免费“传送好友 ${other.name}”前往对方身边。`);
    this.msg(other.uid, 'good', `${p.name} 接受了你的好友申请！日后可随时免费“传送好友 ${p.name}”前往对方身边。`);
    this.sendState(other);
  },

  cmdDeclineFriend(p, arg) {
    const q = String(arg || '').trim();
    const reqs = this.activeFriendReqs(p);
    if (!reqs.length) return this.msg(p.uid, 'sys', '没有待处理的好友申请。');
    if (!q && reqs.length > 1) return this.cmdFriends(p);
    const req = q ? reqs.find((r) => r.name === q) : reqs[reqs.length - 1];
    if (!req) return this.msg(p.uid, 'err', `未找到来自“${q}”的好友申请。`);
    p._friendReqs = reqs.filter((r) => r !== req);
    const other = this.players.get(req.from);
    if (other?._online) {
      this.msg(other.uid, 'sys', `${p.name}婉拒了你的好友申请。`);
      this.sendState(other);
    }
    this.msg(p.uid, 'sys', `已婉拒 ${req.name} 的好友申请。`);
  },

  cmdRemoveFriend(p, arg) {
    const q = String(arg || '').trim();
    if (!q) return this.msg(p.uid, 'err', '用法：删好友 <名字>');
    const book = this.friendBook(p.uid);
    let targetUid = null;
    for (const [uid, meta] of Object.entries(book)) {
      const online = this.players.get(uid);
      if (online?.name === q || meta.name === q) {
        targetUid = uid;
        break;
      }
    }
    if (!targetUid) return this.msg(p.uid, 'err', `你的好友列表里没有“${q}”。`);
    const removedName = this.players.get(targetUid)?.name || book[targetUid]?.name || q;
    delete book[targetUid];
    if (this.w.st.friends?.[targetUid]) delete this.w.st.friends[targetUid][p.uid];
    this.msg(p.uid, 'sys', `已将 ${removedName} 移出好友列表。`);
    const other = this.players.get(targetUid);
    if (other?._online) {
      this.msg(other.uid, 'sys', `${p.name} 解除了与你的好友关系。`);
      this.sendState(other);
    }
  },

  cmdTpFriend(p, arg) {
    const q = String(arg || '').trim();
    if (!q) {
      const avail = this.onlineTeleportableFriends(p);
      if (!avail.length) {
        return this.msg(p.uid, 'sys', '当前没有可传送的异地在线好友。（输入“好友”查看列表，或“加好友 <名字>”）');
      }
      if (avail.length === 1) {
        const only = this.findFriendOnline(p, avail[0].name);
        if (only) return travel.teleportToFriend(this, p, only);
      }
      return this.msg(p.uid, 'sys', '可免费传送的好友：\n' + avail.map((f) => `· ${f.name}（位于 ${f.place}，约${f.dist}里格）—— 输入“传送好友 ${f.name}”`).join('\n'));
    }

    const other = this.players.get(this.byName.get(q));
    if (!other) {
      // Check if they're an offline friend
      const book = this.w.st.friends?.[p.uid] || {};
      const isOffFriend = Object.values(book).some((m) => m.name === q);
      if (isOffFriend) return this.msg(p.uid, 'err', `好友 ${q} 当前不在线，无法传送到其身边。`);
      return this.msg(p.uid, 'err', `未找到在线好友“${q}”。输入“好友”查看列表。`);
    }
    return travel.teleportToFriend(this, p, other);
  },

  friendsInfo(p, tpBlock = travel.teleportBlockReason(this, p)) {
    const book = this.w.st.friends?.[p.uid] || {};
    const list = [];
    for (const [otherUid, meta] of Object.entries(book)) {
      if (!this.isFriend(p.uid, otherUid)) continue;
      const m = this.players.get(otherUid);
      const online = !!(m?._online && !m.dead);
      const here = online && together(p, m);
      const dist = online ? Math.round(Math.hypot(m.x - p.x, m.y - p.y)) : null;
      const inDelve = !!(online && m.delve);
      list.push({
        name: online ? m.name : meta.name,
        bg: occupation(online ? m.bg : meta.bg),
        online,
        here,
        place: online ? this.place(m) : '离线',
        x: online ? m.x : null,
        y: online ? m.y : null,
        dist,
        inDelve,
        canTeleport: online && !here && !inDelve && !tpBlock,
      });
    }
    list.sort((a, b) => Number(b.online) - Number(a.online) || (a.dist ?? 9999) - (b.dist ?? 9999));

    const requests = this.activeFriendReqs(p).map((r) => ({
      from: r.name,
      bg: occupation(r.bg),
    }));

    const onlineCount = list.filter((f) => f.online).length;
    const pendingSent = [];
    const onlineOthers = [];
    const now = Date.now();
    for (const m of this.players.values()) {
      if (m === p || !m._online || m.dead || this.isFriend(p.uid, m.uid)) continue;
      const requested = !!m._friendReqs?.some((r) => r.from === p.uid && r.expires > now);
      if (requested) pendingSent.push(m.name);
      if (onlineOthers.length < 40) onlineOthers.push({ name: m.name, bg: occupation(m.bg), here: together(p, m), requested });
    }

    return {
      list,
      requests,
      onlineCount,
      limit: MAX_FRIENDS,
      pendingSent,
      onlineOthers,
    };
  },
};

module.exports = { friends };
