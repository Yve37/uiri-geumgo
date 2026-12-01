/*
 * trio/game/npc.js — NPC 5명 + QA 페르소나 + 사람 대리 봇 (게임·시뮬 공용, 화면 없음)
 * 기준: trio/docs/09-campaign-npc-spec.md 2절(행동 v2)·5절(대사)·6절(반응), decisions.md 2026-11-26
 * 원래 코드: QA sim/npcs.mjs(makeBot), sim/personas.mjs(createPersona). 두 파일은 이제 이 모듈을 다시 내보낸다.
 *
 * 원칙: 모든 봇은 자기 자리 view(Game.view)와 자기에게 보이는 이벤트만 본다. 엔진 state를 받지 않는다.
 *
 *   TrioNPC.TUNE                       NPC 성격 숫자 표(QA 측정 뒤 여기만 고침)
 *   TrioNPC.TIMING                     생각·투표·창·반응 시간(ms)
 *   TrioNPC.INFO                       이름·동물·성격 한 단어·말버릇 힌트
 *   TrioNPC.makeBot(kind, seat, rand)  → { act(view) }   (kind: NPC id | SMART | HUMAN | ALL_S | ALL_T | MIX | TFT | LAST_T | yeosi2 | kongal2)
 *   TrioNPC.createNPC(id, opts)        → 게임용 NPC: decide(view) → {action, say}, observe(events, view) → [say], react(view), onReacted(kind, view)
 *   TrioNPC.PERSONAS / newMemory / createPersona   QA 내부 플레이테스트 페르소나(그대로 옮김)
 *
 * 브라우저: <script src="npc.js"> → window.TrioNPC / Deno·Node: new Function 또는 require
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.TrioNPC = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ═════════ 숫자 표 (QA 재측정 뒤 여기만) ═════════ */
  var TUNE = {
    teolbo: {
      escapePA: 0.25,
      pocketCards: [300],
      tapeAtLimitOnly: true
    },
    kongal: {
      engineRisk: 0.25,
      carryEscapeBelow: 2,
      maxTurnsBeforeEscape: 2,
      pocketCards: [300],
      lastTake: 0.6
    },
    yeosi: {
      engineRisk: 0.4,
      bigBag: 1500,
      bigBagRisk: 0.3,
      bigBagTakeBonus: 0.15,
      loneShare: 0.8,
      pocketMax: 300,
      friskChance: 0.5,
      lieChance: 0.7
    },
    dolsoe: {
      engineRisk: 0.6,
      voteTake: 0.42,
      holdChance: 0.7,
      holdDeckMin: 3,
      holdAlarmMax: 1
    },
    bueong: {
      holdPA: 0.3,
      friskSeenMin: 200,
      friskTakeMin: 0.7,
      leadPenalty: 150
    },
    human: {
      flip: 0.15
    }
  };
  var TIMING = {
    think: [900, 1900],
    vote: [1500, 4000],
    window: [500, 2000],
    react: [1000, 3000],
    sayGap: 3000,
    sayChance: 0.6,
    sayShow: [1500, 2500]
  };
  var INFO = {
    teolbo: { name: '털보', animal: '곰', trait: '의리파', hint: '말이 없어지면 조심', icon: 'bear' },
    kongal: { name: '콩알', animal: '다람쥐', trait: '겁쟁이', hint: '말끝이 늘어지면…', icon: 'squirrel' },
    yeosi: { name: '여시', animal: '여우', trait: '여우', hint: '말끝에 뭔가 붙는다', icon: 'fox' },
    dolsoe: { name: '돌쇠', animal: '멧돼지', trait: '도박꾼', hint: '본인도 모름', icon: 'boar' },
    bueong: { name: '부엉', animal: '올빼미', trait: '계산꾼', hint: '숫자는 늘 사실', icon: 'owl' }
  };
  var NPC_IDS = ['teolbo', 'kongal', 'yeosi', 'dolsoe', 'bueong'];

  /* ═════════ 공용 판단 도구 ═════════ */
  var sum = function (a) { return a.reduce(function (x, y) { return x + y; }, 0); };
  var EST = 242.857;
  var KEEP = 0.5;
  function gearAct(v, type, target) {
    return v.legal.find(function (a) { return a.t === 'gear' && v.me.gear[a.slot] && v.me.gear[a.slot].type === type && (target === undefined || a.target === target); }) || null;
  }
  function pick(v, w) { return v.legal.find(function (a) { return a.t === w.t && a.to === w.to && a.v === w.v; }) || null; }
  function policedNow(v) { return v.log.some(function (e) { return e.type === 'police' && e.act === v.act; }); }
  function others(v) { return [0, 1, 2].filter(function (j) { return j !== v.seat; }); }
  function shareRow(tb, acts) {
    var k = sum(acts);
    var row = tb[k];
    return acts.map(function (a) { return k === 0 ? row.share : k === 3 ? row.take : a ? row.take : row.share; });
  }
  function hv(v) { return v.hist.map(function (h) { return h.votes ? h.votes.map(function (x) { return x === 'take' ? 1 : 0; }) : [0, 0, 0]; }); }
  function betrayedLastAct(v) {
    var h = v.hist[v.hist.length - 1];
    if (!h || !h.votes || h.votes[v.seat] !== 'share') return [];
    return others(v).filter(function (j) { return h.votes[j] === 'take'; });
  }
  function estScores(v, me) {
    var gone = policedNow(v);
    return [0, 1, 2].map(function (j) { return j === me ? v.me.vault : v.players[j].vault + (v.players[j].bankedCards + (gone ? 0 : v.players[j].pocketNow)) * EST; });
  }
  function drawEv(v, smart) {
    var me = v.seat, n = v.deckLeft, a = v.alarmsLeft;
    if (n === 0) return -1;
    if (v.alarms < v.alarmLimit - 1) return 1;
    var pA = a / n, mult = v.mult, bag = v.bagValue;
    var loss = bag * mult / 3 - bag * mult * KEEP / 3 + sum(v.me.pocket);
    var slot = v.me.pocket.length < v.players[me].pocketCap;
    var gain = 250 * (slot ? 1 : mult / 3);
    var ev = (1 - pA) * gain - pA * loss;
    if (smart && v.act === v.acts - 1) {
      var est = estScores(v, me);
      var r = [0, 1, 2].sort(function (x, y) { return est[y] - est[x]; });
      if (r[0] === me) ev -= TUNE.bueong.leadPenalty; else if (r[2] === me) ev += TUNE.bueong.leadPenalty;
    }
    return ev;
  }
  function situ(v, card) {
    var n = v.deckLeft, a = v.alarmsLeft;
    var risk = 0;
    if (v.alarms >= v.alarmLimit - 1 && n) risk = a / n;
    else if (v.alarms === v.alarmLimit - 2 && n) risk = 0.35;
    if (risk * card > (1 - risk) * card) return false;
    if (card >= 200) return true;
    return n <= 4;
  }
  /* 상대 챙김 추정(엔진 smart와 같은 식) */
  function simpleQ(v) {
    var me = v.seat;
    return [0, 1, 2].map(function (i) {
      if (i === me) return 0;
      var n = 0, t = 0;
      v.hist.forEach(function (h) { if (h.votes) { n++; if (h.votes[i] === 'take') t++; } });
      return (t + 1) / (n + 2.5);
    });
  }
  function smartVote(v, friskTarget, friskSeen) {
    var me = v.seat, act = v.act, last = v.acts - 1, H = hv(v), voted = v.hist.map(function (h) { return !!h.votes; });
    var o = others(v);
    var ctx = function (j, t) { return [t === last, t > 0 && [0, 1, 2].some(function (x) { return x !== j && H[t - 1][x]; })]; };
    var q = o.map(function (j) {
      var now = ctx(j, act); var same = [], allv = [];
      for (var t = 0; t < H.length; t++) {
        if (!voted[t]) continue;
        allv.push(H[t][j]);
        var c = ctx(j, t);
        if (c[0] === now[0] && c[1] === now[1]) same.push(H[t][j]);
      }
      var prior = (sum(allv) + 1) / (allv.length + 2);
      var qq = now[0] ? 0.5 * prior + 0.5 * Math.max(prior, 0.5) : (sum(same) + 2 * prior) / (same.length + 2);
      if (friskTarget === j && friskSeen !== null && friskSeen >= TUNE.bueong.friskSeenMin) qq = Math.max(qq, TUNE.bueong.friskTakeMin);
      return qq;
    });
    var gone = policedNow(v);
    var est = estScores(v, me);
    var pk = [0, 1, 2].map(function (j) { return gone ? 0 : j === me ? sum(v.me.pocket) : (friskTarget === j && friskSeen !== null ? friskSeen : v.players[j].pocketNow * EST); });
    var bag = v.bagValue * v.mult * (gone ? KEEP : 1);
    var best = 0, bv = -1e18;
    [0, 1].forEach(function (a) {
      var val = 0;
      [0, 1].forEach(function (o0) {
        [0, 1].forEach(function (o1) {
          var pr = (o0 ? q[0] : 1 - q[0]) * (o1 ? q[1] : 1 - q[1]);
          var acts = [0, 0, 0]; acts[me] = a; acts[o[0]] = o0; acts[o[1]] = o1;
          var sh = shareRow(v.payTable, acts); var lost = sum(acts) === 3;
          var ns = [0, 1, 2].map(function (j) { return est[j] + sh[j] * bag + (lost ? 0 : pk[j]); });
          if (act === last) val += pr * (ns[me] > Math.max(ns[o[0]], ns[o[1]]) ? 1 : 0);
          else val += pr * (ns[me] - (ns[o[0]] + ns[o[1]]) / 2);
        });
      });
      if (val > bv + 1e-9) { best = a; bv = val; }
    });
    return best === 1;
  }
  function engineSmartTake(v) {
    var me = v.seat;
    var p = simpleQ(v);
    var o = others(v);
    var p0 = (1 - p[o[0]]) * (1 - p[o[1]]), p1 = p[o[0]] * (1 - p[o[1]]) + (1 - p[o[0]]) * p[o[1]], p2 = p[o[0]] * p[o[1]];
    var tb = v.payTable;
    var evS = p0 * tb[0].share + p1 * tb[1].share + p2 * tb[2].share;
    var evT = p0 * tb[1].take + p1 * tb[2].take + p2 * tb[3].take;
    if (tb[3].losePockets) evT -= p2 * (v.me.pocket.length ? 0.15 : 0);
    void me;
    return evT > evS;
  }
  function engineEscape(v, risk) {
    var pA = v.deckLeft ? v.alarmsLeft / v.deckLeft : 1;
    var carry = v.me.pocket.length > 0;
    var danger = v.alarms >= v.alarmLimit - 1;
    if (danger && pA >= risk) return true;
    if (danger && carry && pA >= risk * 0.6) return true;
    if (carry && v.alarms >= 1 && pA >= 0.5) return true;
    return false;
  }
  function bigBag(v) { return v.bagValue * v.mult * (policedNow(v) ? KEEP : 1); }
  function loneBetrayLast(v) {
    var lh = v.hist.length ? v.hist[v.hist.length - 1] : null;
    return !!(lh && lh.votes && lh.votes[v.seat] === 'take' && others(v).every(function (j) { return lh.votes[j] === 'share'; }));
  }

  /* ═════════ 행동 봇 (QA npcs.mjs makeBot → 숫자는 TUNE) ═════════ */
  var NPC_KINDS = ['teolbo', 'kongal', 'yeosi', 'dolsoe', 'bueong', 'yeosi2', 'kongal2'];
  function makeBot(kind, seat, rand) {
    rand = rand || Math.random;
    var g = { act: -1, turns: 0, friskTarget: null, friskSeen: null };
    var reset = function (v) { if (g.act !== v.act) { g.act = v.act; g.turns = 0; g.friskTarget = null; g.friskSeen = null; } };
    var readFrisk = function (v) { if (v.me.frisk && g.friskSeen === null) { g.friskTarget = v.me.frisk.target; g.friskSeen = sum(v.me.frisk.cards); } };
    var NPC = NPC_KINDS.indexOf(kind) >= 0;
    var smartLike = kind === 'SMART' || kind === 'HUMAN' || kind === 'bueong';
    var isY = kind === 'yeosi' || kind === 'yeosi2';
    var isK = kind === 'kongal' || kind === 'kongal2';
    var T = TUNE;

    function turn(v) {
      var esc = pick(v, { t: 'escape' }), draw = pick(v, { t: 'draw' });
      if (!draw) return esc;
      var danger = v.alarms >= v.alarmLimit - 1;
      var pA = v.deckLeft ? v.alarmsLeft / v.deckLeft : 1;
      var carry = v.me.pocket.length > 0;
      var tapNow = function (cond) { return cond && v.me.peek === null && v.deckLeft > 0 ? gearAct(v, 'tap') : null; };
      var t;
      if (g.friskSeen === null) {
        var target = null;
        var hasPocket = others(v).filter(function (j) { return v.players[j].pocketNow > 0; });
        if (kind === 'teolbo') { var b = betrayedLastAct(v); target = b.length ? b[0] : null; }
        else if (isY && hasPocket.length && rand() < T.yeosi.friskChance) target = hasPocket[Math.floor(rand() * hasPocket.length)];
        else if (kind === 'bueong') {
          var est = estScores(v, v.seat);
          var hi = hasPocket.filter(function (j) { return est[j] > est[v.seat]; });
          if (hi.length) target = hi[0];
        }
        if (target !== null) { var fa = gearAct(v, 'frisk', target); if (fa) return fa; }
      }
      if (isK) { if ((t = tapNow(g.turns === 0))) return t; }
      else if (kind === 'dolsoe') { if ((t = tapNow(danger && v.act === v.acts - 1))) return t; }
      else if ((t = tapNow(danger))) return t;
      if (v.me.peek !== null) {
        var hasTape = v.me.gear.some(function (x) { return x.type === 'tape' && !x.used; });
        if (v.me.peek > 0) return draw;
        if (danger && (!hasTape || kind === 'teolbo') && esc) return esc;
      }
      if (!esc) return draw;
      var out;
      switch (kind) {
        case 'teolbo': out = danger && pA >= T.teolbo.escapePA; break;
        case 'kongal': case 'kongal2': out = engineEscape(v, T.kongal.engineRisk) || (carry && v.alarms >= v.alarmLimit - T.kongal.carryEscapeBelow) || g.turns >= T.kongal.maxTurnsBeforeEscape; break;
        case 'yeosi': case 'yeosi2': out = engineEscape(v, v.bagValue * v.mult >= T.yeosi.bigBag ? T.yeosi.bigBagRisk : T.yeosi.engineRisk); break;
        case 'dolsoe': out = v.alarms >= v.alarmLimit - 1 && engineEscape(v, T.dolsoe.engineRisk); break;
        default: out = drawEv(v, smartLike) < 0;
      }
      return out ? esc : draw;
    }
    function place(v) {
      var c = v.me.drawn, pk = pick(v, { t: 'place', to: 'pocket' }), bag = pick(v, { t: 'place', to: 'bag' });
      if (!pk) return bag;
      var want;
      switch (kind) {
        case 'teolbo': want = T.teolbo.pocketCards.indexOf(c) >= 0; break;
        case 'kongal': case 'kongal2': want = T.kongal.pocketCards.indexOf(c) >= 0; break;
        case 'yeosi': want = c <= T.yeosi.pocketMax; break;
        case 'dolsoe': want = true; break;
        case 'yeosi2': want = c >= 200; break;
        default: want = situ(v, c);
      }
      return want ? pk : bag;
    }
    function alarm(v) {
      var t = gearAct(v, 'tape');
      if (t) {
        if (isK) return t;
        if (v.alarms >= v.alarmLimit) return t;
        if (isY && v.alarms === v.alarmLimit - 1 && v.me.pocket.length) return t;
      }
      return pick(v, { t: 'accept' });
    }
    function hold(v) {
      var h = gearAct(v, 'hold');
      if (h) {
        var e = v.hold ? v.hold.escaper : null;
        var pA = v.deckLeft ? v.alarmsLeft / v.deckLeft : 1;
        var escPocket = e !== null && v.players[e].pocketNow > 0;
        if (isY && !v.me.pocket.length && escPocket) return h;
        if (kind === 'dolsoe' && v.deckLeft > T.dolsoe.holdDeckMin && v.alarms <= T.dolsoe.holdAlarmMax && rand() < T.dolsoe.holdChance) return h;
        if (kind === 'bueong' && !v.me.pocket.length && escPocket && pA < T.bueong.holdPA) return h;
        if (!NPC && drawEv(v, kind === 'SMART' || kind === 'HUMAN') > 60) return h;
      }
      return pick(v, { t: 'pass' });
    }
    function vote(v) {
      readFrisk(v);
      var last = v.act === v.acts - 1;
      var H = hv(v);
      var prevOtherTook = H.length > 0 && others(v).some(function (j) { return H[H.length - 1][j]; });
      var take;
      switch (kind) {
        case 'ALL_S': take = false; break;
        case 'ALL_T': take = true; break;
        case 'MIX': take = rand() < 0.5; break;
        case 'dolsoe': take = rand() < T.dolsoe.voteTake; break;
        case 'TFT': case 'teolbo': take = prevOtherTook; break;
        case 'LAST_T': take = last; break;
        case 'kongal': case 'kongal2': take = last && rand() < T.kongal.lastTake; break;
        case 'yeosi2': take = engineSmartTake(v); break;
        case 'yeosi':
          if (loneBetrayLast(v)) { take = rand() < 1 - T.yeosi.loneShare; break; }
          take = engineSmartTake(v) || (bigBag(v) >= T.yeosi.bigBag && rand() < T.yeosi.bigBagTakeBonus);
          break;
        default: take = smartVote(v, kind === 'bueong' ? g.friskTarget : null, kind === 'bueong' ? g.friskSeen : null);
      }
      if (kind === 'HUMAN' && rand() < T.human.flip) take = !take;
      return pick(v, { t: 'vote', v: take ? 'take' : 'share' });
    }
    return {
      kind: kind,
      state: g,
      act: function (v) {
        reset(v);
        switch (v.phase) {
          case 'turn': { readFrisk(v); var a = turn(v); if (a && (a.t === 'draw' || a.t === 'escape')) g.turns++; return a; }
          case 'place': return place(v);
          case 'alarm': return alarm(v);
          case 'hold': return hold(v);
          case 'vote': return vote(v);
        }
        return v.legal[0];
      }
    };
  }

  /* ═════════ 대사표 (09 명세 5절이 원본) ═════════ */
  var LINES = {
    teolbo: {
      bag: ['{n}, 가방에 넣었다!', '다 같이 먹자고.'],
      alarm: ['어이쿠.', '괜찮아, 괜찮아.'],
      pocket: ['…이건 내가 좀 보관할게.', '흠흠.'],
      escape: ['여기까지! 욕심은 화를 부른다.', '이 정도면 충분해.'],
      held: ['아니, 왜 막아!', '알았어, 한 장 더…'],
      voteShare: ['나 나눔이야. 진짜로.', '의리!', '곰은 거짓말 안 해.'],
      voteTell: ['…… 🙅'],
      win: ['다 같이 잘 됐네!', '의리가 이긴다.'],
      lose: ['그래도 즐거웠다.'],
      betrayed: ['…난 기억력이 좋아.', '{name}, 다음 막 두고 보자.'],
      friskDo: ['{name}, 주머니 좀 보자.'],
      frisked: ['곰 주머니엔 꿀밖에 없어.'],
      cheered: ['좋아, 한 장만!'],
      stopped: ['그래, 조심해야지.']
    },
    kongal: {
      bag: ['가, 가방에 넣을게!', '{n}! 히익.'],
      alarm: ['으악! 경보!', '이제 그만할까?', '심장 떨어져…'],
      pocket: ['아, 아무것도 아냐!', '도토리야, 도토리.'],
      escape: ['나 갈래!!', '무서워, 나가자!'],
      held: ['왜에에에!', '나 진짜 뽑는다…?'],
      voteShare: ['다 같이 나누는 거지?', '나눔! 나눔!'],
      voteTell: ['다 같이… 나누는… 거지…?', '음… 나눔… 아마…'],
      win: ['어? 내가 이겼어?', '도토리 부자!'],
      lose: ['다음엔 더 빨리 도망갈래.'],
      betrayed: ['흐엥, 믿었는데.'],
      frisked: ['보, 보지 마!'],
      cheered: ['히익, 진짜?'],
      stopped: ['응!! 나도 그만하고 싶었어!']
    },
    yeosi: {
      bag: ['{n} 가방에 쏙.', '자, 다들 봤지?'],
      alarm: ['어머, 시끄러워라.'],
      pocketTrue: ['{n}짜리야.'],
      escape: ['이 정도면 남는 장사.', '다들 수고했어♡'],
      holdUse: ['어딜 가~', '한 장만 더 보고 가.'],
      held: ['흥, 두고 봐.'],
      vote: ['난 언제나 의리지♡', '날 믿어 봐.'],
      voteAfterLone: ['이번엔 진짜 의리야.'],
      lone: ['어머, 손이 미끄러졌네.', '미안~ 아니 안 미안.'],
      win: ['역시 여우가 남는다니까.'],
      lose: ['오늘은 봐줬다.'],
      betrayed: ['어머, 나한테 이러기야?'],
      friskDo: ['{name} 주머니 구경 좀~'],
      frisked: ['숙녀 주머니를 보다니!'],
      cheered: ['날 등 떠밀어서 뭐 하려고~?'],
      stopped: ['내 주머니가 걱정돼?']
    },
    dolsoe: {
      bag: ['가즈아!', '{n}! 더 줘!'],
      alarm: ['하하, 스릴 있네!', '아직 멀었어!'],
      pocket: ['이건 내 거!', '꿀꺽.'],
      escape: ['…쳇, 여기까지.'],
      otherEscape: ['에이, 겁쟁이!'],
      holdUse: ['잠깐!! 아직이야!'],
      vote: ['던져 보자고!', '나도 몰라!', '운명에 맡긴다!'],
      win: ['인생은 한 방!'],
      lose: ['다음 판 간다!'],
      betrayed: ['크하하, 그럴 수 있지!'],
      police: ['하하하! 이게 인생이지!'],
      frisked: ['봐라 봐! 다 보여 줄게!'],
      cheered: ['그렇지! 가즈아!'],
      stopped: ['싫어!']
    },
    bueong: {
      draw: ['남은 경보 확률 {p}%. 한 장 더.', '{p}%… 감수할 만하군.'],
      alarm: ['확률대로일세.'],
      pocket: ['주머니에 넣었네. 액수는 비밀일세.'],
      escape: ['기대값이 음수일세. 여기까지.'],
      holdUse: ['{name}, 통계적으로 한 장 더가 옳아.'],
      vote: ['자네들 챙김 빈도가 각각 {q1}, {q2}이로군.', '흥미로운 판이야.'],
      win: ['예측대로일세.'],
      lose: ['표본이 부족했어.'],
      betrayed: ['{name}의 챙김 확률을 고쳐 적겠네.'],
      friskDo: ['{name}, 표본 조사일세.'],
      frisked: ['관찰은 환영이네.'],
      cheered: ['부추김은 확률을 바꾸지 않네.'],
      stopped: ['조언은 고맙지만 {p}%일세.']
    }
  };

  /* ═════════ 게임용 NPC (행동 + 말 + 반응) ═════════
   * opts: seat, rand(행동 난수), talkRand(말·시간 난수, 엔진 시드와 분리), tellAcc(버릇 정확도 0~1), now(ms 시계), names(자리 이름 배열 함수)
   */
  function createNPC(id, opts) {
    opts = opts || {};
    var seat = opts.seat;
    var rand = opts.rand || Math.random;
    var tr = opts.talkRand || Math.random;
    var acc = opts.tellAcc == null ? 0.7 : opts.tellAcc;
    var now = opts.now || function () { return Date.now(); };
    var bot = makeBot(id, seat, rand);
    var L = LINES[id] || {};
    var lastAt = -1e9;
    var lastLine = null;
    var lastVoteHadLone = false;

    function fill(s, vars) {
      return String(s).replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] != null ? String(vars[k]) : m; });
    }
    function line(kind, vars, forced) {
      var arr = L[kind];
      if (!arr || !arr.length) return null;
      var t = now();
      if (!forced && (t - lastAt < TIMING.sayGap || tr() >= TIMING.sayChance)) return null;
      var choices = arr.length > 1 ? arr.filter(function (x) { return x !== lastLine; }) : arr;
      var s = choices[Math.floor(tr() * choices.length)];
      lastLine = s;
      lastAt = t;
      return fill(s, vars);
    }
    /* 버릇: 신호가 있어야 할 때 정확도만큼, 없어야 할 때 (1-정확도)만큼 붙음 */
    function tell(signal) { return signal ? tr() < acc : tr() < 1 - acc; }
    function nameOf(v, j) { return v.names ? v.names[j] : '?'; }

    function sayFor(v, a) {
      if (!a) return null;
      switch (a.t) {
        case 'place':
          if (a.to === 'bag') return line('bag', { n: v.me.drawn });
          if (id === 'yeosi') {
            var n = v.me.drawn;
            var lie = n > 100 && tr() < TUNE.yeosi.lieChance;
            var shown = lie ? Math.max(100, n - 100 * (1 + Math.floor(tr() * (n / 100 - 1)))) : n;
            return fill('{n}짜리야', { n: shown }) + (tell(lie) ? '~' : '.');
          }
          return line('pocket', { n: v.me.drawn }, id === 'kongal');
        case 'accept': return line('alarm');
        case 'escape': return line('escape');
        case 'draw':
          if (id === 'bueong' && v.deckLeft) return line('draw', { p: Math.round(100 * v.alarmsLeft / v.deckLeft) });
          return null;
        case 'gear': {
          var g = v.me.gear[a.slot];
          if (!g) return null;
          if (g.type === 'frisk') return line('friskDo', { name: nameOf(v, a.target) });
          if (g.type === 'hold') return line('holdUse', { name: v.hold ? nameOf(v, v.hold.escaper) : '' });
          if (g.type === 'tape') return line('alarm');
          return null;
        }
        case 'vote': {
          var take = a.v === 'take';
          if (id === 'teolbo') return tell(take) ? line('voteTell', null, true) : line('voteShare', null, true);
          if (id === 'kongal') return tell(take) ? line('voteTell', null, true) : line('voteShare', null, true);
          if (id === 'yeosi') return lastVoteHadLone ? line('voteAfterLone', null, true) : line('vote');
          if (id === 'bueong') {
            var q = simpleQ(v);
            var o = others(v);
            return line('vote', { q1: q[o[0]].toFixed(1), q2: q[o[1]].toFixed(1) });
          }
          return line('vote');
        }
        default: return null;
      }
    }

    return {
      id: id,
      info: INFO[id],
      bot: bot,
      setSeat: function (s) { seat = s; },
      /* 행동을 먼저 정하고 그다음 말을 고른다 */
      decide: function (v) {
        if (v.phase === 'vote') lastVoteHadLone = id === 'yeosi' && loneBetrayLast(v);
        var a = bot.act(v);
        return { action: a, say: sayFor(v, a) };
      },
      /* 남의 행동·결과에 대한 반응 대사(이벤트는 이 자리에 보이는 것만) */
      observe: function (events, v) {
        var out = [];
        (events || []).forEach(function (e) {
          var s = null;
          if (e.type === 'hold' && e.escaper === v.seat) s = line('held');
          else if (e.type === 'gear' && e.gear === 'frisk' && e.target === v.seat) s = line('frisked');
          else if (e.type === 'police') s = line('police');
          else if (e.type === 'escape' && e.seat !== v.seat) s = line('otherEscape');
          else if (e.type === 'reveal') {
            var mine = e.votes[v.seat];
            var takers = e.votes.filter(function (x) { return x === 'take'; }).length;
            var betrayers = [0, 1, 2].filter(function (j) { return j !== v.seat && e.votes[j] === 'take'; });
            if (mine === 'share' && betrayers.length) s = line('betrayed', { name: nameOf(v, betrayers[0]) }, id === 'teolbo');
            else if (mine === 'take' && takers === 1 && L.lone) s = line('lone', null, true);
            else {
              var best = Math.max.apply(null, e.pays);
              s = e.pays[v.seat] === best ? line('win') : line('lose');
            }
          }
          if (s) out.push(s);
        });
        return out.slice(-1);
      },
      /* 사람 차례에 누를 반응(6-3). null이면 안 누름 */
      react: function (v) {
        var t = v.turn;
        if (t === v.seat || v.phase !== 'turn') return null;
        var danger = v.alarms >= v.alarmLimit - 1;
        var pA = v.deckLeft ? v.alarmsLeft / v.deckLeft : 1;
        switch (id) {
          case 'teolbo': return danger ? 'stop' : null;
          case 'kongal': return v.alarms >= v.alarmLimit - 2 ? 'stop' : null;
          case 'yeosi': return v.players[t].pocketNow > 0 ? 'cheer' : (tr() < 0.5 ? null : 'cheer');
          case 'dolsoe': return 'cheer';
          case 'bueong': return pA >= 0.3 ? 'stop' : 'cheer';
          default: return null;
        }
      },
      /* 사람이 이 NPC에게 반응을 눌렀을 때: 대사만, 행동 변화 없음(6-2) */
      onReacted: function (kind, v) {
        var pA = v && v.deckLeft ? Math.round(100 * v.alarmsLeft / v.deckLeft) : 0;
        return line(kind === 'cheer' ? 'cheered' : 'stopped', { p: pA }, true);
      }
    };
  }

  /* ═════════ QA 페르소나 (sim/personas.mjs에서 옮김, 내용 그대로) ═════════ */
  var PERSONAS = {
    cautious: { label: '신중파', escapeDanger: 0.25, escapeWarm: 0.30, pocketMin: 300, pocketMaxAlarm: 1, pocketAfterBag: 0, takeBase: 0.10, takeLast: 0.25, grudge: 0.35, reader: false, holdUse: 0.0, friskUse: 0.3, tapeEarly: 0.0, noise: 0.05, think: 1.2 },
    greedy: { label: '욕심파', escapeDanger: 0.60, escapeWarm: 1.01, pocketMin: 100, pocketMaxAlarm: 9, pocketAfterBag: 0, takeBase: 0.50, takeLast: 0.80, grudge: 0.60, reader: false, holdUse: 0.9, friskUse: 0.3, tapeEarly: 0.0, noise: 0.05, think: 0.8 },
    grudge: { label: '보복파', escapeDanger: 0.40, escapeWarm: 0.50, pocketMin: 200, pocketMaxAlarm: 2, pocketAfterBag: 0, takeBase: 0.15, takeLast: 0.35, grudge: 0.95, reader: false, holdUse: 0.5, friskUse: 0.8, tapeEarly: 0.0, noise: 0.05, think: 1.0 },
    bluffer: { label: '블러퍼', escapeDanger: 0.45, escapeWarm: 0.60, pocketMin: 200, pocketMaxAlarm: 3, pocketAfterBag: 1, takeBase: 0.25, takeLast: 0.70, grudge: 0.40, reader: false, holdUse: 0.5, friskUse: 0.5, tapeEarly: 0.0, noise: 0.05, think: 1.0, bluff: true },
    reader: { label: '눈치파', escapeDanger: 0.40, escapeWarm: 0.45, pocketMin: 200, pocketMaxAlarm: 2, pocketAfterBag: 0, takeBase: 0.30, takeLast: 0.50, grudge: 0.30, reader: true, holdUse: 0.5, friskUse: 1.0, tapeEarly: 0.0, noise: 0.05, think: 1.4 }
  };
  function newMemory() {
    return {
      games: 0,
      wins: [0, 0, 0],
      votes: [[], [], []],
      pocketActs: [[0, 0], [0, 0], [0, 0]],
      pocketVals: [[], [], []],
      escapes: [[], [], []],
      betrayedMeLastGame: [false, false, false]
    };
  }
  function createPersona(name, o) {
    o = o || {};
    var seat = o.seat;
    var rand = o.rand || Math.random;
    var M = o.memory || newMemory();
    var P = PERSONAS[name];
    if (!P) throw new Error('unknown persona ' + name);
    var game = null;
    function startGame() { game = { act: -1, friskSeen: null, friskTarget: null, bagThisAct: 0, sharedAndBetrayed: false, myVotes: [] }; }
    startGame();
    function flip(x) { return rand() < P.noise ? !x : x; }
    function newAct(v) { if (game.act !== v.act) { game.act = v.act; game.friskSeen = null; game.friskTarget = null; game.bagThisAct = 0; } }
    function predictTake(v, j) {
      var last = v.act === v.acts - 1;
      var pocketed = v.players[j].pocketNow > 0 || (game.friskTarget === j && game.friskSeen > 0);
      var h = v.hist;
      var prevTake = h.length > 0 && h[h.length - 1].votes && h[h.length - 1].votes.some(function (x, i) { return i !== j && x === 'take'; });
      var rec = M.votes[j];
      var all = rec.length ? sum(rec.map(function (r) { return r.take; })) / rec.length : 0.4;
      var match = rec.filter(function (r) { return r.last === last && r.pocketed === pocketed && r.prevTake === prevTake; });
      var lastOnly = rec.filter(function (r) { return r.last === last; });
      var base = (sum(lastOnly.map(function (r) { return r.take; })) + 2 * all) / (lastOnly.length + 2);
      var p = (sum(match.map(function (r) { return r.take; })) + 2 * base) / (match.length + 2);
      if (game.friskTarget === j && game.friskSeen >= 200) p = Math.max(p, 0.6);
      return Math.min(0.95, Math.max(0.05, p));
    }
    function estPocket(j) { var vals = M.pocketVals[j]; return vals.length ? sum(vals) / vals.length : 230; }
    function readerVote(v) {
      var me = v.seat, o = others(v);
      var q = o.map(function (j) { return predictTake(v, j); });
      var policed = v.log.some(function (e) { return e.type === 'police' && e.act === v.act; });
      var bag = v.bagValue * v.mult * (policed ? 0.5 : 1);
      var est = [0, 1, 2].map(function (j) { return j === me ? v.me.vault : v.players[j].vault + v.players[j].bankedCards * estPocket(j); });
      var pk = [0, 1, 2].map(function (j) { return policed ? 0 : j === me ? sum(v.me.pocket) : (game.friskTarget === j && game.friskSeen !== null ? game.friskSeen : v.players[j].pocketNow * estPocket(j)); });
      var tb = v.payTable;
      var best = 0, bv = -1e18;
      [0, 1].forEach(function (a) {
        var val = 0;
        [0, 1].forEach(function (o0) {
          [0, 1].forEach(function (o1) {
            var pr = (o0 ? q[0] : 1 - q[0]) * (o1 ? q[1] : 1 - q[1]);
            var acts = [0, 0, 0]; acts[me] = a; acts[o[0]] = o0; acts[o[1]] = o1;
            var sh = shareRow(tb, acts); var lost = sum(acts) === 3;
            var ns = [0, 1, 2].map(function (j) { return est[j] + sh[j] * bag + (lost ? 0 : pk[j]); });
            if (v.act === v.acts - 1) val += pr * (ns[me] > Math.max(ns[o[0]], ns[o[1]]) ? 1 : 0);
            else val += pr * (ns[me] - (ns[o[0]] + ns[o[1]]) / 2);
          });
        });
        if (val > bv + 1e-9) { best = a; bv = val; }
      });
      return best === 1;
    }
    function vote(v) {
      var last = v.act === v.acts - 1;
      if (P.reader) return flip(readerVote(v));
      var h = v.hist;
      var betrayed = false;
      if (h.length) {
        var lh = h[h.length - 1];
        betrayed = !!(lh.votes && lh.votes[v.seat] === 'share' && lh.votes.some(function (x, i) { return i !== v.seat && x === 'take'; }));
      } else betrayed = M.betrayedMeLastGame.some(function (b, i) { return b && i !== v.seat; });
      var p = last ? P.takeLast : P.takeBase;
      if (betrayed) p = Math.max(p, P.grudge);
      if (P.bluff) {
        if (v.me.pocket.length) p = Math.min(p, 0.15);
        else if (v.bagValue * v.mult >= 1200) p = Math.max(p, 0.6);
      }
      return flip(rand() < p);
    }
    function wantsEscape(v) {
      var n = v.deckLeft, a = v.alarmsLeft;
      if (!n) return true;
      var pA = a / n;
      var carry = v.me.pocket.length > 0;
      var danger = v.alarms >= v.alarmLimit - 1;
      if (danger) {
        var th = P.escapeDanger;
        if ((P.reader || P.bluff) && v.act === v.acts - 1) {
          var lead = others(v).every(function (j) { return v.me.vault >= v.players[j].vault + v.players[j].bankedCards * 230; });
          if (lead) th -= 0.15; else th += 0.1;
        }
        if (carry) th -= 0.05;
        return pA >= th;
      }
      if (v.alarms === v.alarmLimit - 2 && carry && pA >= P.escapeWarm) return true;
      return false;
    }
    function act(v) {
      if (!v || !v.legal || !v.legal.length) return null;
      newAct(v);
      var L2 = v.legal;
      switch (v.phase) {
        case 'turn': {
          if (v.me.frisk && game.friskSeen === null) { game.friskTarget = v.me.frisk.target; game.friskSeen = sum(v.me.frisk.cards); }
          if (game.friskSeen === null) {
            var cand = others(v).filter(function (j) { return v.players[j].pocketNow > 0; });
            if (cand.length && rand() < P.friskUse) {
              var tg = cand[Math.floor(rand() * cand.length)];
              var ga = gearAct(v, 'frisk', tg);
              if (ga) return ga;
            }
          }
          var danger = v.alarms >= v.alarmLimit - 1;
          if (danger && v.me.peek === null && v.deckLeft > 0) { var tap = gearAct(v, 'tap'); if (tap) return tap; }
          if (v.me.peek !== null) {
            if (v.me.peek > 0 && pick(v, { t: 'draw' })) return pick(v, { t: 'draw' });
            if (v.me.peek < 0 && !v.me.gear.some(function (g) { return g.type === 'tape' && !g.used; }) && pick(v, { t: 'escape' })) return pick(v, { t: 'escape' });
          }
          var esc = pick(v, { t: 'escape' }), draw = pick(v, { t: 'draw' });
          if (!draw) return esc;
          if (!esc) return draw;
          return flip(wantsEscape(v)) ? esc : draw;
        }
        case 'place': {
          var c = v.me.drawn;
          var pk = pick(v, { t: 'place', to: 'pocket' });
          var want = !!pk && c >= P.pocketMin && v.alarms <= P.pocketMaxAlarm && game.bagThisAct >= P.pocketAfterBag;
          if (pk && !want && c < P.pocketMin && v.deckLeft <= 3 && v.alarms <= P.pocketMaxAlarm) want = rand() < 0.5;
          if (pk && rand() < P.noise) want = !want;
          if (want) return pk;
          game.bagThisAct++;
          return pick(v, { t: 'place', to: 'bag' });
        }
        case 'alarm': {
          var t2 = gearAct(v, 'tape');
          if (t2 && (v.alarms >= v.alarmLimit || rand() < P.tapeEarly)) return t2;
          return pick(v, { t: 'accept' });
        }
        case 'hold': {
          var hh = gearAct(v, 'hold');
          if (hh && v.alarms <= v.alarmLimit - 2 && v.me.pocket.length === 0 && v.deckLeft > 3 && rand() < P.holdUse) return hh;
          return pick(v, { t: 'pass' });
        }
        case 'vote': {
          if (v.me.frisk && game.friskSeen === null) { game.friskTarget = v.me.frisk.target; game.friskSeen = sum(v.me.frisk.cards); }
          var tk = vote(v);
          return pick(v, { t: 'vote', v: tk ? 'take' : 'share' });
        }
      }
      return L2[0];
    }
    var alarmsNow = 0;
    function observe(events) {
      (events || []).forEach(function (e) {
        if (e.type === 'actStart') alarmsNow = 0;
        if (e.type === 'alarm') alarmsNow = e.n;
        if (e.type === 'tape') alarmsNow = e.n;
        if (e.type === 'escape' && e.seat !== seat) M.escapes[e.seat].push(alarmsNow);
      });
    }
    function endGame(v) {
      M.games++;
      (v.over.winners || []).forEach(function (w) { M.wins[w] += 1 / v.over.winners.length; });
      M.betrayedMeLastGame = [false, false, false];
      v.hist.forEach(function (h, t) {
        var last = t === v.acts - 1;
        var prev = t > 0 ? v.hist[t - 1] : null;
        [0, 1, 2].forEach(function (j) {
          if (j === seat) return;
          M.pocketActs[j][1]++;
          if (h.pocketCounts[j] > 0) M.pocketActs[j][0]++;
          if (h.pocketVals && h.pocketVals[j]) Array.prototype.push.apply(M.pocketVals[j], h.pocketVals[j]);
          if (!h.votes) return;
          var prevTake = !!(prev && prev.votes && prev.votes.some(function (x, i) { return i !== j && x === 'take'; }));
          M.votes[j].push({ act: t, last: last, pocketed: h.pocketCounts[j] > 0, prevTake: prevTake, take: h.votes[j] === 'take' ? 1 : 0 });
          if (last && h.votes[seat] === 'share' && h.votes[j] === 'take') M.betrayedMeLastGame[j] = true;
        });
      });
    }
    return { name: name, label: P.label, persona: P, seat: seat, memory: M, startGame: startGame, observe: observe, act: act, endGame: endGame };
  }

  return {
    TUNE: TUNE,
    TIMING: TIMING,
    INFO: INFO,
    LINES: LINES,
    NPC_IDS: NPC_IDS,
    makeBot: makeBot,
    createNPC: createNPC,
    PERSONAS: PERSONAS,
    newMemory: newMemory,
    createPersona: createPersona
  };
});
