/*
 * trio/game/host.js — 방장 진행기: net.js(연결)와 rules.js(규칙)를 잇는다. 화면 없음.
 *
 *   TrioHost.host(net, opts)        방장 PC에서만. 행동 받기 → Game.apply → 자리별 view broadcast,
 *                                   제한 시간 타이머 → Game.timeout, 공개 시각(revealAt) 부여.
 *   TrioHost.client(net, opts)      모든 PC(방장 포함). 받은 상태를 내 시계로 바꿔 onUpdate로 넘김, 시계 동기화.
 *   TrioHost.botPlayer(client, style, opts)   그 자리를 봇이 대신 둠(view만 보고 판단).
 *   TrioHost.localGame(opts)        네트워크 없이 한 페이지: 사람 1 + 봇 2(mode:'human'), 봇 3 관전(mode:'spectate').
 *
 * 자리: 로비에서 고른 실제 자리(0 왼쪽 / 1 가운데 / 2 오른쪽)가 게임 자리 번호 = 차례 순서 = 화면 좌우.
 *   net의 연결 순서(net.seat)와 다를 수 있다. 화면은 항상 v.seat(게임 자리)를 쓴다.
 * 방장이 보내는 상태(자리마다 다름):
 *   { k:'g', v: Game.view(st, seat, {lite}), meta?: Game.meta(st)(시작·입장 때만), ev: [그 자리가 볼 새 이벤트, 각 이벤트에 at(방장 시계 공개 시각)], key,
 *     revealAt, openAt, deadline, hostNow, countdown, err }
 *   - 시각은 모두 "방장 시계" ms. client가 내 시계로 바꿔 준다.
 *   - countdown=true면 revealAt에 세 화면이 같이 공개 연출(1.2초 카운트다운 뒤).
 *   - 경보·탈출 선언 뒤에는 연출 시간(introMs)만큼 openAt을 미뤄, 테이프·버티기 창은 연출이 끝나고 창이 뜬 뒤부터 센다.
 *   - startAt = 이번 단계 제한 시간을 세기 시작한 시각(시간 막대의 전체 길이 = deadline - startAt).
 *   - paused면 방장이 시간을 멈춘 상태(로컬 연습에서 규칙을 읽는 동안). pausedLeft = 남은 ms.
 *   - openAt 전에는 입력을 받지 않는다(연출 중). deadline이 지나면 방장이 기본 행동(Game.timeout).
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.TrioHost = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  /* 동시 공개 카운트다운을 거는 이벤트 */
  var REVEAL_TYPES = { reveal: 1, police: 1 };

  function phaseKey(st) {
    if (!st) return '';
    var d = st.drawn ? st.drawn.seat + ':' + (st.drawn.card < 0 ? 'A' : 'L') : '-';
    var h = st.hold ? st.hold.escaper : '-';
    return [st.act, st.phase, st.turn, d, h, st.noEscape ? 1 : 0].join('|');
  }

  /* ================= 방장 ================= */
  function host(net, o) {
    o = o || {};
    var G = o.Game || root.Game;
    if (!G) throw new Error('TrioHost.host: Game(rules.js) 필요');
    var scale = o.timeScale == null ? 1 : o.timeScale;
    var st = null;
    var key = '';
    var deadline = 0;
    var revealAt = 0;
    var openAt = 0;
    var countdown = false;
    var startAt = 0;
    var paused = false;
    var pausedLeft = 0;
    var menuKey = null;
    /* 연출 뒤 입력을 여는 이벤트와 그 길이(ms). 테이프 창은 경보 이름표 뒤, 버티기 창은 탈출 선언 이름표 뒤 */
    var introMs = o.introMs || { alarm: 1100, escape: 1200 };
    var batch = [];
    var needMeta = [true, true, true];
    var batchAt = 0;
    var errs = {};
    var timer = null;
    var stopped = false;
    var listeners = [];
    var nowFn = function () { return net.now ? net.now() : Date.now(); };
    /* 연결 자리(slot) ↔ 게임 자리(seat). 시작 때 로비의 실제 자리로 고정 */
    var seatOfSlot = [0, 1, 2];
    var slotOfSeat = [0, 1, 2];
    function freezeSeats() {
      var l = net.lobby;
      if (o.seatMap) seatOfSlot = o.seatMap.slice();
      else if (l && l.spots && l.spots.every(function (x) { return x !== null && x !== undefined; })) {
        seatOfSlot = [0, 1, 2].map(function (slot) { return l.spots.indexOf(slot); });
      } else seatOfSlot = [0, 1, 2];
      slotOfSeat = [0, 1, 2].map(function (seat) { return seatOfSlot.indexOf(seat); });
    }

    function ms(sec) { return Math.round(sec * 1000 * scale); }
    function countMs() { return ms(st.cfg.time.countdown); }
    function holdMs() { return Math.round((o.revealHoldMs == null ? 2000 : o.revealHoldMs) * scale); }

    function connectedSeats() {
      var l = net.lobby;
      if (!l || !l.seats) return [true, true, true];
      return slotOfSeat.map(function (slot) { var s = l.seats[slot]; return !!(s && s.connected); });
    }

    function schedule() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (stopped || paused || !st || st.phase === 'over' || !deadline) return;
      var t = nowFn();
      var dl = deadline;
      if (o.dropFastMs != null) {
        var conn = connectedSeats();
        var pend = G.pending(st);
        if (pend.length && pend.every(function (s) { return !conn[s]; })) dl = Math.min(dl, Math.max(openAt, t) + o.dropFastMs);
      }
      timer = setTimeout(onDeadline, Math.max(0, dl - t));
    }

    function onDeadline() {
      timer = null;
      if (stopped || !st || st.phase === 'over') return;
      var r = G.timeout(st);
      st = r.state;
      after(r.events, true);
    }

    function after(events, forceNewDeadline) {
      var t = nowFn();
      var k = phaseKey(st);
      countdown = events.some(function (e) { return REVEAL_TYPES[e.type]; });
      var intro = 0;
      events.forEach(function (e) { if (introMs[e.type]) intro = Math.max(intro, Math.round(introMs[e.type] * scale)); });
      if (countdown) {
        revealAt = t + countMs();
        openAt = revealAt + holdMs();
      } else if (intro) {
        revealAt = t;
        openAt = Math.max(openAt, t + intro);
      } else if (openAt < t) {
        revealAt = t;
        openAt = t;
      }
      if (k !== key || forceNewDeadline) {
        key = k;
        startAt = Math.max(openAt, t);
        deadline = st.phase === 'over' ? 0 : startAt + ms(G.phaseTime(st));
        if (paused) pausedLeft = deadline ? deadline - startAt : 0;
      }
      batch = events;
      batchAt = t;
      publish();
      schedule();
      listeners.forEach(function (f) { try { f(st, events); } catch (e) { console.error(e); } });
    }

    function payload(seat) {
      if (!st) return null;
      var over = st.phase === 'over';
      var at = countdown ? revealAt : batchAt;
      var p = {
        k: 'g',
        v: G.view(st, seat, { lite: true }),
        ev: G.filterEvents(batch, seat, over).map(function (e) { e.at = at; return e; }),
        key: key,
        revealAt: revealAt,
        openAt: openAt,
        deadline: deadline,
        startAt: startAt,
        paused: paused,
        pausedLeft: pausedLeft,
        hostNow: nowFn(),
        countdown: countdown,
        err: errs[seat] || null
      };
      if (needMeta[seat]) { p.meta = G.meta(st); needMeta[seat] = false; }
      return p;
    }

    function publish() {
      net.broadcast(function (slot) { return payload(seatOfSlot[slot]); });
      errs = {};
    }

    /* 차례인 사람이 장비 창을 열면 남은 시간을 최소 menuMinMs로(차례마다 한 번) */
    function extendForMenu(seat) {
      if (!st || st.phase !== 'turn' || st.turn !== seat || menuKey === key || paused) return;
      menuKey = key;
      var need = nowFn() + Math.round((o.menuMinMs == null ? 8000 : o.menuMinMs) * scale);
      if (deadline && deadline < need) { deadline = need; publish(); schedule(); }
    }
    function pause() {
      if (paused || !st || st.phase === 'over') return;
      paused = true;
      pausedLeft = deadline ? Math.max(0, deadline - Math.max(nowFn(), openAt)) : 0;
      if (timer) { clearTimeout(timer); timer = null; }
      publish();
    }
    function resume() {
      if (!paused) return;
      paused = false;
      if (st && deadline) {
        startAt = Math.max(nowFn(), openAt);
        deadline = startAt + pausedLeft;
      }
      publish();
      schedule();
    }

    net.onAction(function (slot, a) {
      if (stopped || !st || !a || typeof a.t !== 'string') return;
      var seat = seatOfSlot[slot];
      if (a.t === '_menu') { extendForMenu(seat); return; }
      if (a.t.charAt(0) === '_') return;
      var t = nowFn();
      if (t < openAt) { errs[seat] = { code: 'wait', a: a }; publish(); return; }
      var r = G.apply(st, seat, a);
      if (r.error) { errs[seat] = { code: r.error, a: a }; publish(); return; }
      st = r.state;
      after(r.events, false);
    });

    /* 고정값(meta)은 시작 때와 (재)입장한 자리에만 보냄. net이 입장 직후 payload를 다시 부르므로 그 전에 표시 */
    net.onSeat(function (e) {
      if (e && (e.type === 'join' || e.type === 'rejoin')) needMeta[seatOfSlot[e.seat]] = true;
      if (st) schedule();
    });

    function start(seed) {
      freezeSeats();
      var ls = net.lobby && net.lobby.seats;
      var names = ls ? slotOfSeat.map(function (slot, i) { var s = ls[slot]; return s ? s.name : 'P' + (i + 1); }) : null;
      st = G.init(seed == null ? (o.seed == null ? Date.now() : o.seed) : seed, o.names || names, o.override);
      key = '';
      openAt = 0;
      menuKey = null;
      stopped = false;
      needMeta = [true, true, true];
      after([{ type: 'hostStart', seq: 0, act: 0 }], true);
      return st;
    }

    if (o.autoStart !== false && net.onStart) net.onStart(function () { if (!st) start(); });

    return {
      start: start,
      stop: function () { stopped = true; if (timer) clearTimeout(timer); timer = null; },
      state: function () { return st; },
      seatOfSlot: function () { return seatOfSlot.slice(); },
      deadline: function () { return deadline; },
      pause: pause,
      resume: resume,
      isPaused: function () { return paused; },
      onChange: function (f) { listeners.push(f); },
      forceTimeout: onDeadline,
      phaseKey: phaseKey
    };
  }

  /* ================= 참가자(방장 포함) ================= */
  function client(net, o) {
    o = o || {};
    var last = null;
    var meta = null;
    var G = o.Game || root.Game;
    var lastSeq = 0;
    var handlers = [];
    var syncTimer = null;

    function myNow() { return net.now ? net.now() : Date.now(); }
    function off() { return net.role === 'host' ? 0 : (net.clockOffset || 0); }
    /* 방장 시계 ms → 이 PC의 Date.now() 기준 ms */
    function toLocal(h) { return h ? h - off() - (net.skew || 0) : 0; }

    net.onState(function (p) {
      if (!p || p.k !== 'g') return;
      /* 새 판(hostStart)이면 일련번호를 처음부터 */
      if ((p.ev || []).some(function (e) { return e.type === 'hostStart'; })) lastSeq = 0;
      var fresh = (p.ev || []).filter(function (e) { return e.seq > lastSeq || e.seq === 0; });
      fresh.forEach(function (e) { e.atLocal = toLocal(e.at); });
      fresh.forEach(function (e) { if (e.seq > lastSeq) lastSeq = e.seq; });
      if (p.v && p.v.log) p.v.log.forEach(function (e) { if (e.seq > lastSeq) lastSeq = e.seq; });
      if (p.meta) meta = p.meta;
      last = {
        v: (G && meta) ? G.withMeta(p.v, meta) : p.v,
        meta: meta,
        events: fresh,
        key: p.key,
        countdown: p.countdown,
        err: p.err,
        hostRevealAt: p.revealAt,
        hostOpenAt: p.openAt,
        hostDeadline: p.deadline,
        revealAt: toLocal(p.revealAt),
        openAt: toLocal(p.openAt),
        deadline: toLocal(p.deadline),
        paused: !!p.paused,
        /* 시간 막대 전체 길이(ms). 숫자와 막대가 같은 마감에서 계산되게 */
        msTotal: (p.deadline && p.startAt) ? Math.max(1, p.deadline - p.startAt) : 1,
        msLeft: function () {
          if (p.paused) return p.pausedLeft || 0;
          return p.deadline ? Math.max(0, Math.min(p.deadline - p.startAt, p.deadline - (myNow() + off()))) : 0;
        },
        msToReveal: function () { return Math.max(0, p.revealAt - (myNow() + off())); },
        msToOpen: function () { return Math.max(0, p.openAt - (myNow() + off())); }
      };
      handlers.slice().forEach(function (f) { try { f(last); } catch (e) { console.error('[host] onUpdate', e); } });
    });

    function sync() { return net.syncClock ? net.syncClock(o.syncPings || 5) : Promise.resolve(0); }
    net.onStatus(function (s, d) { if (s === 'connected' && d && d.restored) sync(); });
    if (o.syncEveryMs !== 0) {
      syncTimer = setInterval(function () { if (net.role === 'client' && net.conn) sync(); }, o.syncEveryMs || 20000);
    }

    return {
      net: net,
      seat: function () { return last ? last.v.seat : null; },
      onUpdate: function (f) { handlers.push(f); if (last) f(last); return function () { var i = handlers.indexOf(f); if (i >= 0) handlers.splice(i, 1); }; },
      act: function (a) { return net.send(a); },
      last: function () { return last; },
      sync: sync,
      hostNow: function () { return myNow() + off(); },
      offset: off,
      stop: function () { if (syncTimer) clearInterval(syncTimer); syncTimer = null; }
    };
  }

  /* ================= 봇 자리 ================= */
  function botPlayer(cl, style, o) {
    o = o || {};
    var G = o.Game || root.Game;
    var delay = o.delay || [500, 1400];
    var rand = o.rand || Math.random;
    var timer = null;
    var lastKey = null;
    var stopped = false;
    var acted = 0;
    var off = cl.onUpdate(function (u) {
      if (stopped) return;
      var L = u.v && u.v.legal;
      if (u.err) lastKey = null;
      if (!L || !L.length) { if (timer) clearTimeout(timer); timer = null; lastKey = null; return; }
      var k = u.key + '#' + JSON.stringify(L) + '#' + (u.v.me.peek === null ? '' : 'p');
      if (k === lastKey) return;
      lastKey = k;
      if (timer) clearTimeout(timer);
      /* 생각 시간은 엔진 시드와 분리된 난수. 투표는 선택과 독립으로 voteDelay 사이에서 확정 */
      var tr = o.timeRand || Math.random;
      var think = delay[0] + tr() * (delay[1] - delay[0]);
      var vd = o.voteDelay || [1500, 4000];
      if (u.v.phase === 'vote') think = vd[0] + tr() * (vd[1] - vd[0]);
      if (u.v.phase === 'hold' || u.v.phase === 'alarm') {
        var room = u.msLeft() - u.msToOpen() - 700;
        think = Math.max(150, Math.min(think, room));
      }
      timer = setTimeout(function () {
        timer = null;
        if (stopped) return;
        var cur = cl.last();
        if (!cur || !cur.v.legal.length) return;
        var a = G.bot(cur.v, style, rand);
        if (a) { acted++; cl.act(a); }
      }, u.msToOpen() + think);
    });
    return {
      stop: function () { stopped = true; off(); if (timer) clearTimeout(timer); },
      count: function () { return acted; }
    };
  }

  /* ================= NPC 자리 (npc.js) =================
   * 행동은 그 자리 view만 보고 정한다. 말풍선·반응은 net 채팅에 '§say:' '§react:종류:대상자리'로 실어 보낸다(규칙 효과 없음).
   * 시간: 투표는 입력 열림 뒤 TIMING.vote, 버티기·테이프 창은 TIMING.window(장비가 있든 없든 같은 분포), 그 밖은 TIMING.think.
   * 시간 난수(timeRand)는 엔진 시드와 분리.
   * o: tellAcc(버릇 정확도), humanSeats(반응을 누를 사람 자리), rand(행동 난수), timeRand, NPC(모듈) */
  function npcPlayer(cl, id, o) {
    o = o || {};
    var N = o.NPC || root.TrioNPC;
    if (!N) throw new Error('TrioHost.npcPlayer: TrioNPC(npc.js) 필요');
    var tm = N.TIMING;
    var tr = o.timeRand || Math.random;
    var humans = o.humanSeats || [];
    var npc = null;
    var timer = null;
    var lastKey = null;
    var reactKey = null;
    var stopped = false;
    var acted = 0;
    var said = [];
    var ts = o.timeScale == null ? 1 : o.timeScale;
    function uni(r) { return (r[0] + tr() * (r[1] - r[0])) * ts; }
    function sayNow(text) {
      if (!text || stopped) return;
      said.push(text);
      if (o.onSay) o.onSay(text);
      cl.net.chat('§say:' + text);
    }
    function ensure(v) {
      if (!npc) npc = N.createNPC(id, { seat: v.seat, tellAcc: o.tellAcc, rand: o.rand, talkRand: tr });
    }
    function clear() { if (timer) clearTimeout(timer); timer = null; }
    var off = cl.onUpdate(function (u) {
      if (stopped || !u || !u.v) return;
      var v = u.v;
      ensure(v);
      var lines = npc.observe(u.events, v);
      if (lines.length) {
        var lastAt = u.events.length ? (u.events[u.events.length - 1].atLocal || Date.now()) : Date.now();
        var text = lines[0];
        setTimeout(function () { sayNow(text); }, Math.max(0, lastAt - Date.now()) + 400);
      }
      if (v.phase === 'turn' && v.turn !== v.seat && humans.indexOf(v.turn) >= 0 && reactKey !== u.key) {
        reactKey = u.key;
        var rk = u.key;
        setTimeout(function () {
          var cur = cl.last();
          if (stopped || !cur || cur.key !== rk) return;
          var kind = npc.react(cur.v);
          if (kind) cl.net.chat('§react:' + kind + ':' + cur.v.turn);
        }, u.msToOpen() + uni(tm.react));
      }
      var L = v.legal;
      if (u.err) lastKey = null;
      if (!L || !L.length) { clear(); lastKey = null; return; }
      var k = u.key + '#' + JSON.stringify(L) + '#' + (v.me.peek === null ? '' : 'p') + (v.me.frisk ? 'f' : '');
      if (k === lastKey) return;
      lastKey = k;
      clear();
      var wait;
      if (v.phase === 'vote') wait = uni(tm.vote);
      else if (v.phase === 'hold' || v.phase === 'alarm') {
        wait = uni(tm.window);
        var room = u.msLeft() - u.msToOpen() - 500;
        wait = Math.max(100, Math.min(wait, room));
      } else wait = uni(tm.think);
      timer = setTimeout(function () {
        timer = null;
        if (stopped) return;
        var cur = cl.last();
        if (!cur || !cur.v.legal.length) return;
        var r = npc.decide(cur.v);
        if (r.action) {
          acted++;
          cl.act(r.action);
          if (r.say) { var s2 = r.say; setTimeout(function () { sayNow(s2); }, 150); }
        }
      }, u.msToOpen() + wait);
    });
    var offChat = cl.net.onChat(function (m) {
      if (stopped || !npc || !m || typeof m.text !== 'string' || m.text.indexOf('§react:') !== 0) return;
      var cur = cl.last();
      if (!cur) return;
      var parts = m.text.split(':');
      var target = +parts[2];
      if (target !== cur.v.seat || m.name === cl.net.name) return;
      var line = npc.onReacted(parts[1], cur.v);
      setTimeout(function () { sayNow(line); }, 700);
    });
    return {
      id: id,
      stop: function () { stopped = true; off(); if (offChat) offChat(); clear(); },
      count: function () { return acted; },
      said: function () { return said.slice(); },
      npc: function () { return npc; }
    };
  }

  /* ================= 로컬 한 페이지 판 ================= */
  function localGame(o) {
    o = o || {};
    var NetLib = o.Net || root.Net;
    var G = o.Game || root.Game;
    var names = o.names || ['주황', '청록', '보라'];
    var skews = o.skews || [0, 0, 0];
    var nets = [0, 1, 2].map(function (i) {
      return NetLib.create({ transport: 'local', persistToken: false, latency: o.latency == null ? 20 : o.latency, jitter: o.jitter == null ? 10 : o.jitter, clockSkew: skews[i], requireSpots: true });
    });
    var spots = o.spots || [0, 1, 2];
    return nets[0].host(names[0]).then(function (code) {
      return nets[1].join(code, names[1]).then(function () { return nets[2].join(code, names[2]); });
    }).then(function () {
      nets.forEach(function (n, i) { n.pickSpot(spots[i]); });
      return new Promise(function (res) {
        var t0 = Date.now();
        (function poll() {
          var l = nets[0].lobby;
          if ((l && l.spots && l.spots.every(function (x) { return x !== null; })) || Date.now() - t0 > 3000) res();
          else setTimeout(poll, 10);
        })();
      });
    }).then(function () {
      var h = host(nets[0], { Game: G, seed: o.seed, override: o.override, timeScale: o.timeScale, revealHoldMs: o.revealHoldMs, dropFastMs: o.dropFastMs, introMs: o.introMs, menuMinMs: o.menuMinMs, autoStart: false });
      var cls = nets.map(function (n) { return client(n, { syncEveryMs: o.syncEveryMs, Game: G }); });
      return Promise.all(cls.map(function (c) { return c.sync(); })).then(function () {
        /* o.npcs = {자리: {id, tellAcc}} 가 있으면 그 자리는 NPC, 나머지 봇 자리는 Game.bot */
        var npcSeats = o.npcs ? Object.keys(o.npcs).map(Number) : [];
        var botSeats = (o.mode === 'spectate' ? [0, 1, 2] : (o.botSeats || (npcSeats.length ? [] : [1, 2]))).filter(function (s) { return npcSeats.indexOf(s) < 0; });
        var humanSeats = [0, 1, 2].filter(function (s) { return npcSeats.indexOf(s) < 0 && botSeats.indexOf(s) < 0; });
        var npcs = {};
        npcSeats.forEach(function (s) { npcs[s] = npcPlayer(cls[s], o.npcs[s].id, { tellAcc: o.npcs[s].tellAcc, humanSeats: humanSeats, timeRand: o.timeRand, timeScale: o.timeScale, onSay: o.onSay }); });
        var styles = o.styles || [];
        var bots = {};
        botSeats.forEach(function (s) { bots[s] = botPlayer(cls[s], styles[s] || 'smart/big/mid', { Game: G, delay: o.botDelay, voteDelay: o.voteDelay }); });
        nets[0].start();
        h.start();
        return {
          code: nets[0].code,
          host: h,
          nets: nets,
          clients: cls,
          bots: bots,
          npcs: npcs,
          me: cls[o.viewSeat || 0],
          stop: function () {
            h.stop();
            Object.keys(bots).forEach(function (k) { bots[k].stop(); });
            Object.keys(npcs).forEach(function (k) { npcs[k].stop(); });
            cls.forEach(function (c) { c.stop(); });
            nets.forEach(function (n) { try { n.leave(); } catch (e) { } });
          }
        };
      });
    });
  }

  return { host: host, client: client, botPlayer: botPlayer, npcPlayer: npcPlayer, localGame: localGame, phaseKey: phaseKey, REVEAL_TYPES: REVEAL_TYPES };
});
