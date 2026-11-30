/*
 * trio/game/rules.js — 의리 금고 v2 규칙 엔진 (화면 없음, 순수 함수)
 * 기준: trio/docs/03-concepts-v2.md 0절·2절, 수치: config.js, 임시 결정 목록: trio/docs/tech-rules.md
 *
 *   Game.init(seed, names, override?)      → state
 *   Game.apply(state, seat, action)        → { state, events, error? }   (입력 state는 바꾸지 않음)
 *   Game.timeout(state)                    → { state, events }  지금 기다리는 모든 자리에 기본 행동(2-6 표)
 *   Game.view(state, seat, {lite}?)        → 그 자리가 볼 수 있는 것만. lite면 고정값 제외(Game.meta로 따로)
 *   Game.legal(state, seat)                → 가능한 행동 목록
 *   Game.pending(state)                    → 입력을 기다리는 자리 목록
 *   Game.phaseTime(state)                  → 이번 단계 제한 시간(초)
 *   Game.bot(view, style, rand?)           → 행동 (view만 보고 판단)
 *   Game.filterEvents(events, seat, over)  → apply/timeout 이벤트를 그 자리가 볼 것만 남김
 *
 * 행동: {t:'draw'} {t:'escape'} {t:'place', to:'bag'|'pocket'} {t:'accept'} {t:'pass'}
 *       {t:'vote', v:'share'|'take'} {t:'gear', slot:0|1, target?:seat(몸수색)}
 * 카드: 양수 = 전리품 금액, -1 = 경보
 * 브라우저: window.Game (config.js를 먼저 읽음) / Node: require('./rules.js')
 */
(function (root, factory) {
  var isCjs = typeof module === 'object' && module && module.exports;
  var cfg = isCjs ? require('./config.js') : root.TrioConfig;
  var G = factory(cfg);
  if (isCjs) module.exports = G;
  else root.Game = G;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (CONFIG) {
  'use strict';

  var ALARM = -1;
  var N = 3;

  /* ---------- 도구 ---------- */
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function sum(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s; }
  function hashSeed(seed) {
    var s = String(seed);
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }
  /* mulberry32 — 상태(st.rng) 안에 난수 상태를 두어 순수성 유지 */
  function rnd(st) {
    st.rng = (st.rng + 0x6D2B79F5) >>> 0;
    var t = st.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function shuffle(st, a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rnd(st) * (i + 1));
      var x = a[i]; a[i] = a[j]; a[j] = x;
    }
    return a;
  }
  function mergeCfg(base, over) {
    var c = clone(base);
    if (!over) return c;
    Object.keys(over).forEach(function (k) {
      var v = over[k];
      if (v && typeof v === 'object' && !Array.isArray(v) && c[k] && typeof c[k] === 'object' && !Array.isArray(c[k])) {
        c[k] = mergeCfg(c[k], v);
      } else c[k] = clone(v);
    });
    return c;
  }
  function money(st, x) {
    var u = st.cfg.roundUnit || 1;
    var q = x / u;
    return (st.cfg.rounding === 'floor' ? Math.floor(q + 1e-9) : Math.round(q + 1e-9)) * u;
  }
  /* 장비 배분: gearDistinct면 각자 서로 다른 종류. 시드 난수로 섞고, 안 맞으면 다시 섞음 */
  function dealGear(st) {
    var cfg = st.cfg;
    for (var tries = 0; tries < 200; tries++) {
      var gd = shuffle(st, cfg.gearDeck.slice());
      var hands = [[], [], []];
      var ok = true;
      for (var r = 0; r < cfg.gearPerPlayer && ok; r++) {
        for (var i = 0; i < N && ok; i++) {
          var k = 0;
          if (cfg.gearDistinct) {
            while (k < gd.length && hands[i].some(function (g) { return g.type === gd[k]; })) k++;
          }
          if (k >= gd.length) { ok = false; break; }
          hands[i].push({ type: gd.splice(k, 1)[0], used: false });
        }
      }
      if (ok) return hands;
    }
    throw new Error('장비 배분 실패: gearDeck 구성 확인');
  }
  function mult(st) { return st.cfg.multSets[st.cfg.multSet][st.act] + (st.multBonus || 0); }
  function table(st) { return st.cfg.payTables[st.cfg.payTable]; }

  function emit(st, ev, e) {
    e.seq = ++st.seq;
    e.act = st.act;
    st.log.push(e);
    ev.push(e);
  }

  /* ---------- 초기화 ---------- */
  function init(seed, names, override) {
    var cfg = mergeCfg(CONFIG, override);
    var st = {
      v: 1,
      cfg: cfg,
      seed: seed,
      rng: hashSeed(seed),
      names: (names || ['P1', 'P2', 'P3']).slice(0, N),
      act: -1,
      phase: 'init',
      turn: 0,
      deck: [],
      bag: [],
      alarms: 0,
      taped: 0,
      pocket: [[], [], []],
      cap: [0, 0, 0],
      vault: [0, 0, 0],
      pubVault: [0, 0, 0],
      bankedCards: [0, 0, 0],
      lostCards: [0, 0, 0],
      gear: [[], [], []],
      drawn: null,
      peek: null,
      frisk: null,
      pocketsGone: false,
      seized: null,
      hold: null,
      votes: [null, null, null],
      endReason: null,
      noEscape: false,
      idle: 0,
      lastSeat: 0,
      hist: [],
      log: [],
      seq: 0,
      steps: 0,
      over: null
    };
    st.gear = dealGear(st);
    var starter = Math.floor(rnd(st) * N);
    var ev = [];
    emit(st, ev, { type: 'gameStart', names: st.names, starter: starter });
    startAct(st, starter, ev);
    return st;
  }

  function startAct(st, starter, ev) {
    var cfg = st.cfg;
    st.act++;
    var deck = cfg.loot.slice();
    for (var i = 0; i < cfg.alarmCount; i++) deck.push(ALARM);
    st.deck = shuffle(st, deck);
    st.alarmTotal = cfg.alarmCount;
    st.multBonus = 0;
    st.vaultType = null;
    /* C(2026-11-27): 막마다 금고 종류를 같은 확률로 공개 뽑기(연속 중복 허용, QA tuning.mjs와 같은 방식) */
    var types = cfg.vaultTypes || [];
    if (types.length) {
      var vt = types[Math.floor(rnd(st) * types.length)];
      var info = (cfg.vaultTypeInfo || {})[vt] || {};
      st.vaultType = vt;
      if (info.alarmDelta) {
        for (var k = 0; k < -info.alarmDelta; k++) {
          var idx = [];
          st.deck.forEach(function (x, j) { if (x === ALARM) idx.push(j); });
          if (idx.length > 1) { st.deck.splice(idx[Math.floor(rnd(st) * idx.length)], 1); st.alarmTotal--; }
        }
      }
      if (info.replace) {
        var from = info.replace[0], to = info.replace[1].slice();
        for (var r = 0; r < st.deck.length && to.length; r++) if (st.deck[r] === from) st.deck[r] = to.shift();
      }
      if (info.multBonus) st.multBonus = info.multBonus;
    }
    st.bag = [];
    st.alarms = 0;
    st.taped = 0;
    st.pocket = [[], [], []];
    st.cap = [cfg.pocketPerAct, cfg.pocketPerAct, cfg.pocketPerAct];
    st.drawn = null;
    st.peek = null;
    st.frisk = null;
    st.pocketsGone = false;
    st.seized = null;
    st.hold = null;
    st.votes = [null, null, null];
    st.endReason = null;
    st.noEscape = false;
    st.idle = 0;
    /* B(2026-11-27): 마지막 막 직전 꼴찌가 마지막 막 첫 차례 + 장비 1장(가진 것과 다른 종류에서 무작위).
       꼴찌 = 공개 금고(lastFirstBy 'public', 남의 주머니 정보가 새지 않게) 또는 실제 금고('exact', QA 시뮬과 같음).
       동점이면 원래 차례 순서(원래 첫 차례부터 시계 방향)에서 먼저 오는 사람 */
    var catchUp = null;
    if (cfg.lastFirst && st.act === cfg.acts - 1 && st.act > 0) {
      var score = cfg.lastFirstBy === 'exact' ? st.vault : st.pubVault;
      var low = Math.min.apply(null, score);
      for (var q = 0; q < N; q++) { var cand = (starter + q) % N; if (score[cand] === low) { catchUp = cand; break; } }
      var have = st.gear[catchUp].map(function (g) { return g.type; });
      var all = [];
      cfg.gearDeck.forEach(function (t) { if (all.indexOf(t) < 0) all.push(t); });
      var pool = all.filter(function (t) { return have.indexOf(t) < 0; });
      if (!pool.length) pool = all;
      var gtype = pool[Math.floor(rnd(st) * pool.length)];
      st.gear[catchUp].push({ type: gtype, used: false });
      starter = catchUp;
    }
    st.turn = starter;
    st.phase = 'turn';
    emit(st, ev, { type: 'actStart', starter: starter, mult: mult(st), vaultType: st.vaultType, catchUp: catchUp });
    if (catchUp !== null) emit(st, ev, { type: 'catchUpGear', seat: catchUp, vis: catchUp, gear: st.gear[catchUp][st.gear[catchUp].length - 1].type });
  }

  /* ---------- 가능한 행동 ---------- */
  function gearSlots(st, seat, type) {
    var out = [];
    st.gear[seat].forEach(function (g, i) { if (!g.used && g.type === type) out.push({ t: 'gear', slot: i }); });
    return out;
  }
  function legal(st, seat) {
    if (seat < 0 || seat >= N) return [];
    var cfg = st.cfg;
    var a = [];
    switch (st.phase) {
      case 'turn':
        if (seat !== st.turn) return [];
        if (st.deck.length > 0) a.push({ t: 'draw' });
        if (!st.noEscape || st.deck.length === 0) a.push({ t: 'escape' });
        if (!(st.peek && st.peek.seat === seat)) a = a.concat(gearSlots(st, seat, 'tap'));
        if (st.cap[seat] < cfg.pocketMax) a = a.concat(gearSlots(st, seat, 'dbl'));
        gearSlots(st, seat, 'frisk').forEach(function (g) {
          for (var t = 0; t < N; t++) if (t !== seat) a.push({ t: 'gear', slot: g.slot, target: t });
        });
        return a;
      case 'place':
        if (!st.drawn || st.drawn.seat !== seat) return [];
        a.push({ t: 'place', to: 'bag' });
        if (st.pocket[seat].length < st.cap[seat] && (cfg.pocketMaxCard == null || st.drawn.card <= cfg.pocketMaxCard)) a.push({ t: 'place', to: 'pocket' });
        if (st.cap[seat] < cfg.pocketMax) a = a.concat(gearSlots(st, seat, 'dbl'));
        return a;
      case 'alarm':
        if (!st.drawn || st.drawn.seat !== seat) return [];
        a.push({ t: 'accept' });
        return a.concat(gearSlots(st, seat, 'tape'));
      case 'hold':
        if (!st.hold || seat === st.hold.escaper || st.hold.resp[seat]) return [];
        a.push({ t: 'pass' });
        return a.concat(gearSlots(st, seat, 'hold'));
      case 'vote':
        if (st.votes[seat] !== null) return [];
        return [{ t: 'vote', v: 'share' }, { t: 'vote', v: 'take' }];
      default:
        return [];
    }
  }
  function sameAction(x, y) {
    return x.t === y.t && x.to === y.to && x.v === y.v && x.slot === y.slot && x.target === y.target;
  }
  function pending(st) {
    var out = [];
    for (var i = 0; i < N; i++) if (legal(st, i).length) out.push(i);
    return out;
  }
  function phaseTime(st) {
    var t = st.cfg.time;
    return ({ turn: t.turn, place: t.place, alarm: t.alarm, hold: t.hold, vote: t.vote })[st.phase] || 0;
  }

  /* ---------- 진행 ---------- */
  function endTurn(st, ev) {
    st.turn = (st.turn + 1) % N;
    st.noEscape = false;
    if (st.deck.length === 0 && st.cfg.deckOutEscape) {
      emit(st, ev, { type: 'deckOut' });
      goVote(st, ev, 'deckout');
      return;
    }
    st.phase = 'turn';
  }

  function goVote(st, ev, reason) {
    st.phase = 'vote';
    st.votes = [null, null, null];
    st.endReason = reason;
    st.peek = null;
    emit(st, ev, { type: 'voteStart', reason: reason, bag: sum(st.bag), mult: mult(st) });
  }

  function bankPockets(st, keep) {
    var vals = st.pocket.map(function (p) { return p.slice(); });
    for (var i = 0; i < N; i++) {
      if (keep) { st.vault[i] += sum(st.pocket[i]); st.bankedCards[i] += st.pocket[i].length; }
      else st.lostCards[i] += st.pocket[i].length;
    }
    return vals;
  }

  function resolveVote(st, ev) {
    var tb = table(st);
    var k = st.votes.filter(function (v) { return v === 'take'; }).length;
    var row = tb[k];
    var policed = st.endReason === 'police';
    var base = sum(st.bag) * mult(st) * (policed ? st.cfg.policeBagKeep : 1);
    var pays = st.votes.map(function (v) { return money(st, base * (v === 'take' ? row.take : row.share)); });
    for (var i = 0; i < N; i++) { st.vault[i] += pays[i]; st.pubVault[i] += pays[i]; }
    var counts = st.pocket.map(function (p) { return p.length; });
    var keep, vals;
    if (st.pocketsGone) {
      keep = false;
      vals = st.seized.map(function (p) { return p.slice(); });
      counts = vals.map(function (p) { return p.length; });
    } else {
      keep = !row.losePockets;
      vals = bankPockets(st, keep);
    }
    emit(st, ev, { type: 'reveal', votes: st.votes.slice(), takers: k, bag: sum(st.bag), mult: mult(st), police: policed, pays: pays });
    if (!st.pocketsGone) emit(st, ev, { type: keep ? 'pocketsKept' : 'pocketsLost', counts: counts, secret: { values: vals } });
    st.hist.push({ act: st.act, end: st.endReason, votes: st.votes.slice(), pays: pays, bag: sum(st.bag), bagCards: st.bag.slice(), mult: mult(st), vaultType: st.vaultType || null, pocketCounts: counts, pocketKept: keep, pocketVals: vals });
    nextAct(st, ev);
  }

  /* 경찰 도착(경보 alarmLimit장째): 이번 막 주머니 몰수.
     policeVote면 남은 가방(절반)으로 탈출 투표, 아니면 투표 없이 3등분 */
  function police(st, ev) {
    var counts = st.pocket.map(function (p) { return p.length; });
    if (st.cfg.policeVote) {
      var gone = bankPockets(st, false);
      st.pocketsGone = true;
      /* 몰수한 카드는 주머니에서 빼서 따로 보관(투표 중 주머니 장수에 안 보이게) */
      st.seized = gone;
      st.pocket = [[], [], []];
      emit(st, ev, { type: 'police', bag: sum(st.bag), mult: mult(st), keep: st.cfg.policeBagKeep, vote: true });
      emit(st, ev, { type: 'pocketsLost', counts: counts, secret: { values: gone } });
      goVote(st, ev, 'police');
      return;
    }
    var base = sum(st.bag) * mult(st);
    var each = money(st, base * st.cfg.policeBagKeep / N);
    var pays = [each, each, each];
    for (var i = 0; i < N; i++) { st.vault[i] += each; st.pubVault[i] += each; }
    var vals = bankPockets(st, false);
    emit(st, ev, { type: 'police', bag: sum(st.bag), mult: mult(st), keep: st.cfg.policeBagKeep, vote: false, pays: pays });
    emit(st, ev, { type: 'pocketsLost', counts: counts, secret: { values: vals } });
    st.hist.push({ act: st.act, end: 'police', votes: null, pays: pays, bag: sum(st.bag), bagCards: st.bag.slice(), mult: mult(st), vaultType: st.vaultType || null, pocketCounts: counts, pocketKept: false, pocketVals: vals });
    nextAct(st, ev);
  }

  /* "아 진짜 몰랐어~" 배지: 그 막에서 주머니에 넣은 카드가 그 막 최고액 전리품(가방+주머니 중)일 때 */
  function badges(st) {
    var out = [];
    st.hist.forEach(function (h) {
      var all = (h.bagCards || []).slice();
      h.pocketVals.forEach(function (p) { all = all.concat(p); });
      if (!all.length) return;
      var mx = Math.max.apply(null, all);
      h.pocketVals.forEach(function (p, i) {
        p.forEach(function (v) { if (v === mx) out.push({ type: 'didntKnow', act: h.act, seat: i, value: v, kept: h.pocketKept }); });
      });
    });
    return out;
  }

  function nextAct(st, ev) {
    if (st.act + 1 >= st.cfg.acts) { finish(st, ev); return; }
    startAct(st, (st.lastSeat + 1) % N, ev);
  }

  function finish(st, ev) {
    st.phase = 'over';
    st.drawn = null;
    st.peek = null;
    st.frisk = null;
    st.hold = null;
    var best = Math.max.apply(null, st.vault);
    var tied = [0, 1, 2].filter(function (i) { return st.vault[i] === best; });
    var by = 'vault';
    if (tied.length > 1) {
      var last = st.hist[st.hist.length - 1];
      if (last && last.votes) {
        var sharers = tied.filter(function (i) { return last.votes[i] === 'share'; });
        if (sharers.length && sharers.length < tied.length) { tied = sharers; by = 'lastShare'; }
      }
    }
    if (tied.length > 1) {
      var minLost = Math.min.apply(null, tied.map(function (i) { return st.lostCards[i]; }));
      var fewer = tied.filter(function (i) { return st.lostCards[i] === minLost; });
      if (fewer.length < tied.length) { tied = fewer; by = 'lostCards'; }
    }
    if (tied.length > 1) by = 'joint';
    st.over = { winners: tied, by: by, vault: st.vault.slice(), bankedCards: st.bankedCards.slice(), lostCards: st.lostCards.slice(), badges: badges(st) };
    emit(st, ev, { type: 'gameOver', winners: tied, by: by, vault: st.vault.slice() });
  }

  function doAction(st, seat, a, ev) {
    var cfg = st.cfg;
    switch (a.t) {
      case 'draw': {
        var card = st.deck.shift();
        st.peek = null;
        st.lastSeat = seat;
        st.idle = 0;
        st.noEscape = false;
        st.drawn = { seat: seat, card: card };
        if (card === ALARM) {
          st.alarms++;
          emit(st, ev, { type: 'alarm', seat: seat, n: st.alarms });
          st.phase = 'alarm';
        } else {
          emit(st, ev, { type: 'draw', seat: seat });
          emit(st, ev, { type: 'see', seat: seat, vis: seat, card: card });
          st.phase = 'place';
        }
        return;
      }
      case 'escape':
        st.lastSeat = seat;
        st.idle = 0;
        emit(st, ev, { type: 'escape', seat: seat });
        st.phase = 'hold';
        st.hold = { escaper: seat, resp: [false, false, false] };
        st.hold.resp[seat] = true;
        return;
      case 'accept':
        st.drawn = null;
        if (st.alarms >= cfg.alarmLimit) { police(st, ev); return; }
        endTurn(st, ev);
        return;
      case 'place': {
        var v = st.drawn.card;
        st.drawn = null;
        if (a.to === 'pocket') {
          st.pocket[seat].push(v);
          emit(st, ev, { type: 'place', seat: seat, to: 'pocket', secret: { value: v } });
        } else {
          st.bag.push(v);
          emit(st, ev, { type: 'place', seat: seat, to: 'bag', value: v, auto: !!a.auto });
        }
        endTurn(st, ev);
        return;
      }
      case 'pass':
        st.hold.resp[seat] = true;
        if (st.hold.resp.every(Boolean)) { st.hold = null; goVote(st, ev, 'escape'); }
        return;
      case 'vote':
        st.votes[seat] = a.v;
        emit(st, ev, { type: 'voted', seat: seat, auto: !!a.auto });
        if (st.votes.every(function (x) { return x !== null; })) resolveVote(st, ev);
        return;
      case 'gear': {
        var g = st.gear[seat][a.slot];
        g.used = true;
        var ge = { type: 'gear', seat: seat, gear: g.type };
        if (g.type === 'frisk') ge.target = a.target;
        if (!cfg.gearUsePublic) ge.vis = seat;
        emit(st, ev, ge);
        if (g.type === 'frisk') {
          st.frisk = { seat: seat, target: a.target, cards: st.pocket[a.target].slice() };
          emit(st, ev, { type: 'friskSee', seat: seat, vis: seat, target: a.target, cards: st.pocket[a.target].slice() });
        } else if (g.type === 'tap') {
          st.peek = { seat: seat, card: st.deck[0] };
          emit(st, ev, { type: 'peek', seat: seat, vis: seat, card: st.deck[0] });
        } else if (g.type === 'dbl') {
          st.cap[seat] = Math.min(st.cap[seat] + 1, cfg.pocketMax);
        } else if (g.type === 'tape') {
          st.alarms--;
          st.taped++;
          st.drawn = null;
          emit(st, ev, { type: 'tape', seat: seat, n: st.alarms });
          endTurn(st, ev);
        } else if (g.type === 'hold') {
          var esc = st.hold.escaper;
          st.hold = null;
          emit(st, ev, { type: 'hold', seat: seat, escaper: esc });
          if (cfg.holdOutcome === 'forceDraw') {
            st.phase = 'turn';
            st.turn = esc;
            st.noEscape = true;
          } else {
            st.turn = esc;
            endTurn(st, ev);
          }
        }
        return;
      }
      default:
        return;
    }
  }

  function apply(state, seat, action) {
    if (!action || typeof action !== 'object') return { state: state, events: [], error: 'bad_action' };
    var ok = legal(state, seat).some(function (x) { return sameAction(x, action); });
    if (!ok) return { state: state, events: [], error: 'illegal' };
    var st = clone(state);
    var a = { t: action.t, to: action.to, v: action.v, slot: action.slot, target: action.target };
    var ev = [];
    st.steps++;
    doAction(st, seat, a, ev);
    return { state: st, events: ev };
  }

  /* 제한 시간 초과: 지금 기다리는 모든 자리에 기본 행동 (2-6 표) */
  function timeout(state) {
    var st = clone(state);
    var ev = [];
    st.steps++;
    switch (st.phase) {
      case 'turn': {
        var s = st.turn;
        st.lastSeat = s;
        st.idle++;
        emit(st, ev, { type: 'timeoutPass', seat: s });
        if (st.idle >= st.cfg.idlePassLimit) {
          emit(st, ev, { type: 'autoEscape', seat: s });
          goVote(st, ev, 'idle');
        } else {
          st.turn = (st.turn + 1) % N;
          st.noEscape = false;
        }
        break;
      }
      case 'place':
        doAction(st, st.drawn.seat, { t: 'place', to: 'bag', auto: true }, ev);
        break;
      case 'alarm':
        doAction(st, st.drawn.seat, { t: 'accept' }, ev);
        break;
      case 'hold':
        for (var i = 0; i < N && st.phase === 'hold'; i++) {
          if (!st.hold.resp[i]) doAction(st, i, { t: 'pass' }, ev);
        }
        break;
      case 'vote':
        for (var j = 0; j < N && st.phase === 'vote'; j++) {
          if (st.votes[j] === null) doAction(st, j, { t: 'vote', v: 'share', auto: true }, ev);
        }
        break;
      default:
        break;
    }
    return { state: st, events: ev };
  }

  /* ---------- 자리별 view (숨긴 정보 필터) ---------- */
  function filterEvent(e, seat, over) {
    if (e.vis !== undefined && e.vis !== seat) return null;
    var c = {};
    Object.keys(e).forEach(function (k) {
      /* 자리별 목록(values)은 아래에서 내 칸만 남기고, 그 밖의 비밀은 본인·판 끝에만 */
      if (k === 'secret' && !(over || e.seat === seat || (e.secret && e.secret.values))) return;
      c[k] = e[k];
    });
    if (c.secret && c.secret.values && !over) {
      c.secret = { values: c.secret.values.map(function (v, i) { return i === seat ? v : null; }) };
    }
    return c;
  }

  /* opt.lite: 판 동안 안 바뀌는 값(이름, 막 수, 배율표, 보상표, 경찰 한도)과 진행 중 hist.bagCards를 뺌.
     빠진 값은 Game.meta(st)로 한 번 보내고 Game.withMeta(view, meta)로 다시 붙인다 */
  function view(st, seat, opt) {
    var cfg = st.cfg;
    var over = st.phase === 'over';
    var alarmsLeft = (st.alarmTotal == null ? cfg.alarmCount : st.alarmTotal) - st.alarms - st.taped;
    var tail = over ? st.log : st.log.slice(-cfg.viewLogTail * 2);
    var log = [];
    for (var i = 0; i < tail.length; i++) {
      var f = filterEvent(tail[i], seat, over);
      if (f) log.push(f);
    }
    if (!over) log = log.slice(-cfg.viewLogTail);
    var v = {
      seat: seat,
      names: st.names.slice(),
      act: st.act,
      acts: cfg.acts,
      mult: over ? null : mult(st),
      mults: cfg.multSets[cfg.multSet].slice(),
      payTable: clone(table(st)),
      phase: st.phase,
      turn: st.turn,
      deckLeft: st.deck.length,
      alarms: st.alarms,
      alarmLimit: cfg.alarmLimit,
      alarmsLeft: alarmsLeft,
      vaultType: st.vaultType || null,
      bag: st.bag.slice(),
      bagValue: sum(st.bag),
      players: [0, 1, 2].map(function (i) {
        return {
          name: st.names[i],
          vault: (i === seat || over) ? st.vault[i] : st.pubVault[i],
          exact: i === seat || over,
          pocketNow: st.pocket[i].length,
          pocketCap: st.cap[i],
          bankedCards: st.bankedCards[i],
          gearLeft: st.gear[i].filter(function (g) { return !g.used; }).length,
          voted: st.phase === 'vote' ? st.votes[i] !== null : null
        };
      }),
      me: {
        vault: st.vault[seat],
        pocket: st.pocket[seat].slice(),
        gear: st.gear[seat].map(function (g) { return { type: g.type, used: g.used }; }),
        drawn: (st.drawn && st.drawn.seat === seat) ? st.drawn.card : null,
        peek: (st.peek && st.peek.seat === seat) ? st.peek.card : null,
        frisk: (st.frisk && st.frisk.seat === seat) ? { target: st.frisk.target, cards: st.frisk.cards.slice() } : null,
        vote: st.phase === 'vote' ? st.votes[seat] : null
      },
      drawnBy: st.drawn ? st.drawn.seat : null,
      hold: st.hold ? { escaper: st.hold.escaper } : null,
      noEscape: st.noEscape,
      hist: st.hist.map(function (h) {
        return {
          act: h.act, end: h.end, votes: h.votes, pays: h.pays, bag: h.bag, bagCards: h.bagCards, mult: h.mult,
          pocketCounts: h.pocketCounts, pocketKept: h.pocketKept,
          pocketVals: over ? h.pocketVals : h.pocketVals.map(function (v, i) { return i === seat ? v : null; })
        };
      }),
      log: log,
      legal: legal(st, seat),
      time: phaseTime(st),
      over: st.over ? clone(st.over) : null
    };
    if (opt && opt.lite) {
      delete v.names; delete v.acts; delete v.mults; delete v.payTable; delete v.alarmLimit;
      v.players.forEach(function (p) { delete p.name; });
      if (!over) v.hist.forEach(function (h) { delete h.bagCards; });
      v.lite = true;
    }
    return v;
  }

  function meta(st) {
    var cfg = st.cfg;
    return {
      names: st.names.slice(),
      acts: cfg.acts,
      mults: cfg.multSets[cfg.multSet].slice(),
      payTable: clone(table(st)),
      alarmLimit: cfg.alarmLimit,
      alarmCount: cfg.alarmCount,
      vaultTypeInfo: clone(cfg.vaultTypeInfo || {}),
      loot: cfg.loot.slice(),
      pocketMaxCard: cfg.pocketMaxCard,
      policeBagKeep: cfg.policeBagKeep,
      gearInfo: clone(cfg.gearInfo),
      time: clone(cfg.time)
    };
  }
  /* lite view + meta → 전체 view와 같은 모양(hist.bagCards는 진행 중엔 없음) */
  function withMeta(v, m) {
    if (!v || !m || !v.lite) return v;
    var o = clone(v);
    o.names = m.names.slice();
    o.acts = m.acts;
    o.mults = m.mults.slice();
    o.payTable = clone(m.payTable);
    o.alarmLimit = m.alarmLimit;
    o.players.forEach(function (p, i) { p.name = m.names[i]; });
    delete o.lite;
    return o;
  }

  /* ---------- 봇 (view만 사용) ----------
   * style = '투표/주머니/위험'  예: 'smart/big/mid'
   *   투표: share(늘 나눔) take(늘 챙김) random(50%) tit(보복형) last(마지막 막만 챙김) smart(기대값)
   *   주머니: never | big(200 이상, 주머니 한도 안에서) | always
   *   위험: low | mid | high (경보 직전 탈출 기준)
   */
  var STYLES = ['share', 'take', 'random', 'tit', 'last', 'smart'];
  var POCKETS = ['never', 'big', 'always'];

  function pick(legalList, want) {
    for (var i = 0; i < legalList.length; i++) if (sameAction(legalList[i], want)) return legalList[i];
    return null;
  }
  function gearAction(v, type) {
    for (var i = 0; i < v.legal.length; i++) {
      var a = v.legal[i];
      if (a.t === 'gear' && v.me.gear[a.slot] && v.me.gear[a.slot].type === type) return a;
    }
    return null;
  }
  function frac(tb, k, take) {
    var row = tb[k];
    return take ? row.take : row.share;
  }

  function bot(v, style, rand) {
    rand = rand || Math.random;
    if (!v || !v.legal || !v.legal.length) return null;
    var parts = String(style || 'smart/big/mid').split('/');
    var vs = parts[0] || 'smart';
    var ps = parts[1] || 'big';
    var risk = { low: 0.25, mid: 0.4, high: 0.6 }[parts[2] || 'mid'] || 0.4;
    var L = v.legal;
    var me = v.seat;
    var a;

    switch (v.phase) {
      case 'alarm': {
        var tape = gearAction(v, 'tape');
        if (tape && v.alarms >= v.alarmLimit) return tape;
        return pick(L, { t: 'accept' }) || L[0];
      }
      case 'place': {
        var c = v.me.drawn;
        var want = ps === 'always' || (ps === 'big' && c >= 200);
        if (want) {
          a = pick(L, { t: 'place', to: 'pocket' });
          if (a) return a;
          var dbl = gearAction(v, 'dbl');
          if (dbl && c >= 200) return dbl;
        }
        return pick(L, { t: 'place', to: 'bag' }) || L[0];
      }
      case 'hold': {
        var hold = gearAction(v, 'hold');
        if (hold && v.me.pocket.length === 0 && v.alarms <= 1 && v.deckLeft > 3 && rand() < 0.7) return hold;
        return pick(L, { t: 'pass' }) || L[0];
      }
      case 'vote': {
        var take = false;
        var lastH = null;
        for (var h = v.hist.length - 1; h >= 0; h--) if (v.hist[h].votes) { lastH = v.hist[h]; break; }
        if (vs === 'share') take = false;
        else if (vs === 'take') take = true;
        else if (vs === 'random') take = rand() < 0.5;
        else if (vs === 'tit') take = !!(lastH && lastH.votes.some(function (x, i) { return i !== me && x === 'take'; }));
        else if (vs === 'last') take = v.act === v.acts - 1;
        else {
          var p = [0, 1, 2].map(function (i) {
            if (i === me) return 0;
            var n = 0, t = 0;
            v.hist.forEach(function (hh) { if (hh.votes) { n++; if (hh.votes[i] === 'take') t++; } });
            var q = (t + 1) / (n + 2.5);
            /* 몸수색으로 본 주머니: 챙긴 카드가 있으면 배신 쪽으로, 비었으면 조금 덜 */
            if (v.me.frisk && v.me.frisk.target === i) q = v.me.frisk.cards.length ? Math.min(0.95, q + 0.25) : Math.max(0.05, q - 0.1);
            return q;
          });
          var o = [0, 1, 2].filter(function (i) { return i !== me; });
          var p0 = (1 - p[o[0]]) * (1 - p[o[1]]);
          var p1 = p[o[0]] * (1 - p[o[1]]) + (1 - p[o[0]]) * p[o[1]];
          var p2 = p[o[0]] * p[o[1]];
          var tb = v.payTable;
          var evShare = p0 * frac(tb, 0, false) + p1 * frac(tb, 1, false) + p2 * frac(tb, 2, false);
          var evTake = p0 * frac(tb, 1, true) + p1 * frac(tb, 2, true) + p2 * frac(tb, 3, true);
          if (tb[3].losePockets) evTake -= p2 * (v.me.pocket.length ? 0.15 : 0);
          take = evTake > evShare;
        }
        return pick(L, { t: 'vote', v: take ? 'take' : 'share' }) || L[0];
      }
      case 'turn': {
        var esc = pick(L, { t: 'escape' });
        var draw = pick(L, { t: 'draw' });
        var tap = gearAction(v, 'tap');
        var danger = v.alarms >= v.alarmLimit - 1;
        if (danger && tap && v.me.peek === null && v.deckLeft > 0) return tap;
        if (!v.me.frisk) {
          var fr = L.filter(function (x) { return x.t === 'gear' && x.target !== undefined && v.players[x.target].pocketNow > 0; });
          if (fr.length && rand() < 0.5) return fr[Math.floor(rand() * fr.length)];
        }
        if (v.me.peek !== null) {
          if (v.me.peek < 0 && danger && esc) return esc;
          if (v.me.peek > 0 && draw) return draw;
        }
        var pA = v.deckLeft ? v.alarmsLeft / v.deckLeft : 1;
        var carry = v.me.pocket.length > 0;
        if (esc) {
          if (danger && pA >= risk) return esc;
          if (danger && carry && pA >= risk * 0.6) return esc;
          if (carry && v.alarms >= 1 && pA >= 0.5) return esc;
        }
        return draw || esc || L[0];
      }
      default:
        return L[0];
    }
  }

  return {
    CONFIG: CONFIG,
    ALARM: ALARM,
    STYLES: STYLES,
    POCKETS: POCKETS,
    init: init,
    apply: apply,
    timeout: timeout,
    view: view,
    meta: meta,
    withMeta: withMeta,
    legal: legal,
    pending: pending,
    phaseTime: phaseTime,
    bot: bot,
    filterEvents: function (events, seat, over) {
      var out = [];
      (events || []).forEach(function (e) { var f = filterEvent(e, seat, !!over); if (f) out.push(f); });
      return out;
    },
    _hashSeed: hashSeed
  };
});
