/*
 * trio/game/campaign.js — 혼자 하기: 도시 금고 지도(금고 1~3)·자유 대전 데이터, 별 판정, 해금, 저장 (화면 없음)
 * 기준: trio/docs/09-campaign-npc-spec.md 3절·4절. 덮어쓰는 config 키는 alarmCount·alarmLimit·loot·gearDeck·time만(0절).
 *
 *   TrioCampaign.VAULTS            금고 목록(1~3 + 공사 중 4~6)
 *   TrioCampaign.PRESETS           자유 대전 프리셋
 *   TrioCampaign.override(id)      그 금고의 config 덮어쓰기
 *   TrioCampaign.judge(id, v, ctx) 판 끝 view(over, 내 자리) → [별1, 별2, 별3] (+ 설명)
 *   TrioCampaign.load() / save(s) / applyResult(s, id, result) / unlocked(s) / exportText() / importText(t)
 * 브라우저: window.TrioCampaign / Deno: new Function
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.TrioCampaign = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var KEY = 'trio-campaign-v1';
  var MEM_KEY = 'trio-npc-memory';

  /* 금고 데이터 — 승률 조정은 09 명세 3-5절 순서(NPC 버릇 → alarmCount ±1 → loot 1장)로만 */
  var VAULTS = [
    {
      id: 1, icon: 'mailbox', name: '동네 우체국', desc: '경보 적고 시간 넉넉한 첫 금고',
      rule: '경보 4장 · 경찰 4장째 · 차례 60초 · 장비 도청기·테이프',
      npcs: ['teolbo', 'kongal'], tellAcc: 0.85, tutorial: true,
      override: {
        vaultTypes: [],
        alarmCount: 4, alarmLimit: 4,
        gearDeck: ['tap', 'tap', 'tap', 'tape', 'tape', 'tape'],
        time: { turn: 60, place: 60, vote: 60, hold: 10, alarm: 15, countdown: 1.2 }
      },
      stars: ['1위', '"의리 만세" 2번 이상', '주머니에 3막 이상 넣고 몰수 0번'],
      intro: [],
      unlock: { vaults: [2], npcs: ['teolbo', 'kongal'], presets: ['easy'], cosmetic: '양말 "우체국 줄무늬"' }
    },
    {
      id: 2, icon: 'anchor', name: '항구 창고', desc: '큰 상자 많고 버티기가 도는 창고',
      rule: '600 세 장 · 경보 5장 · 차례 60초 · 장비 버티기·도청기·테이프',
      npcs: ['kongal', 'dolsoe'], tellAcc: 0.8,
      override: {
        vaultTypes: [],
        loot: [100, 100, 100, 200, 200, 200, 300, 300, 400, 600, 600, 600],
        alarmCount: 5,
        gearDeck: ['hold', 'hold', 'hold', 'tap', 'tap', 'tape', 'tape', 'tape'],
        time: { turn: 60, place: 60, vote: 60, hold: 10, alarm: 15, countdown: 1.2 }
      },
      stars: ['1위', '경찰 출동 0번', '탈출 선언 1번 이상 · 그 막 경찰 없음'],
      intro: ['버티기 · 남의 탈출 막기 · 막히면 그 사람이 한 장 더', '600 · 가방만 · 주머니 300 이하'],
      unlock: { vaults: [3], npcs: ['dolsoe'], presets: [], cosmetic: '탈출 차 "고깃배"' }
    },
    {
      id: 3, icon: 'lantern', name: '시장 상인회', desc: '잔돈뿐이라 누구나 챙기는 곳',
      rule: '전부 300 이하 · 경보 5장 · 기본 시간 · 장비 몸수색·도청기',
      npcs: ['yeosi', 'dolsoe'], tellAcc: 0.8,
      override: {
        vaultTypes: [],
        loot: [100, 100, 100, 100, 200, 200, 200, 200, 300, 300, 300, 300],
        alarmCount: 5,
        gearDeck: ['frisk', 'frisk', 'frisk', 'tap', 'tap', 'tap']
      },
      stars: ['1위', '몸수색한 막에 내 몫 ≥ 여시 몫', '"외로운 배신자" 2번 이상'],
      intro: ['몸수색 · 1명 주머니 몰래 확인', '여시 · 말끝 "~" 주의'],
      unlock: { vaults: [], npcs: ['yeosi'], presets: ['normal'], cosmetic: '손 모양 "시장 바구니 주먹"' }
    },
    { id: 4, icon: 'slot', name: '카지노', soon: true },
    { id: 5, icon: 'bank', name: '경찰서 옆 은행', soon: true },
    { id: 6, icon: 'train', name: '중앙 은행', soon: true }
  ];
  /* 별 6개 이상이면 부엉 + 어려움 */
  var HARD_STARS = 6;

  var PRESETS = [
    { id: 'easy', name: '쉬움', npcs: ['teolbo', 'kongal'], tellAcc: 0.85, note: '털보 + 콩알 · 버릇 정확도 85%' },
    { id: 'normal', name: '보통', npcs: ['kongal', 'dolsoe'], tellAcc: 0.7, note: '콩알 + 돌쇠 · 70%', lock: '시장 상인회' },
    { id: 'hard', name: '어려움', npcs: ['bueong', 'dolsoe'], tellAcc: 0.5, note: '부엉 교수 + 돌쇠 · 50% · 별 6개', lock: '별 6개' }
  ];
  /* 직접 고르기 경고 조합 */
  var HARD_PAIRS = [['teolbo', 'yeosi'], ['bueong', 'yeosi']];

  function vault(id) { return VAULTS.filter(function (x) { return x.id === id; })[0] || null; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function override(id) { var v = vault(id); return v && v.override ? clone(v.override) : {}; }

  /* ---------- 별 판정 ----------
   * v: 판 끝(over) view, 내 자리 기준(withMeta로 전체 모양). ctx: {npcSeat: {id: 자리}}
   * 모든 조건은 기존 이벤트·hist로 판정(막 번호를 쓰지 않음)
   */
  function judge(id, v, ctx) {
    ctx = ctx || {};
    var me = v.seat;
    var H = v.hist || [];
    var log = v.log || [];
    var won = !!(v.over && v.over.winners.indexOf(me) >= 0);
    var out = [won, false, false];
    var notes = ['', '', ''];
    var rank = 1;
    if (v.over) {
      var my = v.over.vault[me];
      rank = 1 + v.over.vault.filter(function (x) { return x > my; }).length;
      notes[0] = '최종 금고 ' + my + ' · ' + rank + '위';
    }
    if (id === 1) {
      var allShare = H.filter(function (h) { return h.votes && h.votes.every(function (x) { return x === 'share'; }); });
      out[1] = allShare.length >= 2;
      notes[1] = out[1] ? '셋 다 나눔 ' + allShare.length + '번' : '셋 다 나눔 없음';
      var pocketed = H.filter(function (h) { return h.pocketCounts[me] > 0; });
      var lost = pocketed.filter(function (h) { return !h.pocketKept; });
      out[2] = pocketed.length >= 3 && lost.length === 0;
      notes[2] = '주머니 ' + pocketed.length + '막 · 몰수 ' + lost.length + '번';
    } else if (id === 2) {
      var police = H.filter(function (h) { return h.end === 'police'; }).length;
      out[1] = police === 0;
      notes[1] = '경찰 ' + police + '번';
      var escActs = {};
      log.forEach(function (e) { if (e.type === 'escape' && e.seat === me) escActs[e.act] = (escActs[e.act] || 0) + 1; });
      var nEsc = Object.keys(escActs).reduce(function (s, k) { return s + escActs[k]; }, 0);
      var clean = Object.keys(escActs).every(function (a) { var h = H[+a]; return h && h.end !== 'police'; });
      out[2] = nEsc >= 1 && clean;
      notes[2] = '탈출 선언 ' + nEsc + '번' + (clean ? '' : ' · 경찰 온 막 있음');
    } else if (id === 3) {
      var ys = ctx.npcSeat && ctx.npcSeat.yeosi != null ? ctx.npcSeat.yeosi : -1;
      var friskActs = {};
      log.forEach(function (e) { if (e.type === 'gear' && e.gear === 'frisk' && e.seat === me && e.target === ys) friskActs[e.act] = true; });
      out[1] = Object.keys(friskActs).some(function (a) {
        var h = H[+a];
        return !!(h && h.votes && h.pays[me] >= h.pays[ys]);
      });
      notes[1] = Object.keys(friskActs).length ? '여시 몸수색 ' + Object.keys(friskActs).length + '번' : '여시 몸수색 없음';
      var lone = H.filter(function (h) { return h.votes && h.votes[me] === 'take' && h.votes.filter(function (x) { return x === 'take'; }).length === 1; });
      out[2] = lone.length >= 2;
      notes[2] = '혼자 챙김 ' + lone.length + '번';
    }
    return { stars: out, notes: notes, rank: rank };
  }

  /* ---------- 저장 ---------- */
  function blank() { return { v: 1, vaults: {}, npcs: ['teolbo', 'kongal'], presets: ['easy'], cosmetics: [], hintsSeen: [], free: {} }; }
  function store() { try { return root.localStorage || null; } catch (e) { return null; } }
  function load() {
    var s = null;
    try { var st = store(); s = st ? JSON.parse(st.getItem(KEY) || 'null') : null; } catch (e) { s = null; }
    if (!s || s.v !== 1) s = blank();
    ['vaults', 'free'].forEach(function (k) { if (!s[k] || typeof s[k] !== 'object') s[k] = {}; });
    ['npcs', 'presets', 'cosmetics', 'hintsSeen'].forEach(function (k) { if (!Array.isArray(s[k])) s[k] = []; });
    return s;
  }
  function save(s) { try { var st = store(); if (st) st.setItem(KEY, JSON.stringify(s)); return true; } catch (e) { return false; } }
  function starTotal(s) {
    var n = 0;
    Object.keys(s.vaults).forEach(function (k) { (s.vaults[k].stars || []).forEach(function (x) { if (x) n++; }); });
    return n;
  }
  function addUniq(arr, xs) { (xs || []).forEach(function (x) { if (arr.indexOf(x) < 0) arr.push(x); }); }
  /* 열린 것 계산(저장값 + 별 합 조건). all=true면 전부(?unlock=all, 저장 안 함) */
  function unlocked(s, all) {
    if (all) return { vaults: [1, 2, 3], npcs: ['teolbo', 'kongal', 'yeosi', 'dolsoe', 'bueong'], presets: ['easy', 'normal', 'hard'] };
    var vaults = [1];
    var npcs = s.npcs.slice();
    var presets = s.presets.slice();
    VAULTS.forEach(function (vt) {
      var r = s.vaults[vt.id];
      if (r && r.stars && r.stars[0] && vt.unlock) { addUniq(vaults, vt.unlock.vaults); addUniq(npcs, vt.unlock.npcs); addUniq(presets, vt.unlock.presets); }
    });
    if (starTotal(s) >= HARD_STARS) { addUniq(npcs, ['bueong']); addUniq(presets, ['hard']); }
    return { vaults: vaults, npcs: npcs, presets: presets };
  }
  /* 판 결과 반영: 별은 OR로 합침. 새로 열린 것 목록을 돌려줌 */
  function applyResult(s, id, res) {
    var before = unlocked(s);
    var vt = vault(id);
    var r = s.vaults[id] || { stars: [0, 0, 0], best: null, plays: 0 };
    r.plays = (r.plays || 0) + 1;
    r.stars = [0, 1, 2].map(function (i) { return (r.stars[i] || res.stars[i]) ? 1 : 0; });
    if (!r.best || res.rank < r.best.rank || (res.rank === r.best.rank && res.vault > r.best.vault)) r.best = { rank: res.rank, vault: res.vault };
    s.vaults[id] = r;
    var news = [];
    if (r.stars[0] && vt && vt.unlock) {
      addUniq(s.npcs, vt.unlock.npcs);
      addUniq(s.presets, vt.unlock.presets);
      if (r.stars.every(Boolean) && vt.unlock.cosmetic && s.cosmetics.indexOf(vt.unlock.cosmetic) < 0) { s.cosmetics.push(vt.unlock.cosmetic); news.push({ kind: 'cosmetic', name: vt.unlock.cosmetic }); }
    }
    var after = unlocked(s);
    after.vaults.forEach(function (x) { if (before.vaults.indexOf(x) < 0) news.push({ kind: 'vault', id: x, name: '금고 ' + x + ' · ' + vault(x).name }); });
    after.npcs.forEach(function (x) { if (before.npcs.indexOf(x) < 0) news.push({ kind: 'npc', id: x }); });
    after.presets.forEach(function (x) { if (before.presets.indexOf(x) < 0) news.push({ kind: 'preset', id: x }); });
    return news;
  }
  function recordFree(s, npcs, win) {
    var k = npcs.slice().sort().join('+');
    var r = s.free[k] || { plays: 0, wins: 0 };
    r.plays++;
    if (win) r.wins++;
    s.free[k] = r;
  }

  /* NPC 판을 넘는 기억(지금은 전적만). 캠페인 기록과 따로 지울 수 있게 다른 키 */
  function loadMemory() { try { var st = store(); return (st && JSON.parse(st.getItem(MEM_KEY) || 'null')) || {}; } catch (e) { return {}; } }
  function saveMemory(m) { try { var st = store(); if (st) st.setItem(MEM_KEY, JSON.stringify(m)); } catch (e) { /* 무시 */ } }
  function clearAll(which) {
    try {
      var st = store();
      if (!st) return;
      if (which !== 'memory') st.setItem(KEY, JSON.stringify(blank()));
      if (which !== 'campaign') st.setItem(MEM_KEY, '{}');
    } catch (e) { /* 무시 */ }
  }
  /* 내보내기 문자열: 주소·itch마다 저장이 따로라서 옮기기용 */
  function b64e(str) { try { return root.btoa(unescape(encodeURIComponent(str))); } catch (e) { return ''; } }
  function b64d(str) { try { return decodeURIComponent(escape(root.atob(str))); } catch (e) { return null; } }
  function exportText() { return 'TRIO1:' + b64e(JSON.stringify({ c: load(), m: loadMemory() })); }
  function importText(t) {
    t = String(t || '').trim();
    if (t.indexOf('TRIO1:') !== 0) return false;
    var raw = b64d(t.slice(6));
    if (!raw) return false;
    try {
      var o = JSON.parse(raw);
      if (!o || !o.c || o.c.v !== 1) return false;
      save(o.c);
      saveMemory(o.m || {});
      return true;
    } catch (e) { return false; }
  }

  return {
    VAULTS: VAULTS, PRESETS: PRESETS, HARD_PAIRS: HARD_PAIRS, HARD_STARS: HARD_STARS,
    vault: vault, override: override, judge: judge,
    load: load, save: save, blank: blank, starTotal: starTotal, unlocked: unlocked, applyResult: applyResult, recordFree: recordFree,
    loadMemory: loadMemory, saveMemory: saveMemory, clearAll: clearAll, exportText: exportText, importText: importText
  };
});
