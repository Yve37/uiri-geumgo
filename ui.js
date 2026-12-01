/*
 * trio/game/ui.js — 의리 금고 화면 (개발팀)
 * 기준: trio/docs/05-art-ux.md 13절(view → 화면), mock.html 마크업, style.css(아트팀).
 * 연결: net.js(방) → host.js(방장 진행기·참가자) → rules.js(규칙). 이 파일은 view를 그리고 행동을 보낼 뿐 규칙을 계산하지 않는다.
 * 주소: index.html (온라인) · ?local=1 (사람 1 + 봇 2) · ?local=1&spectate=1 (봇 3 관전)
 */
(function () {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const wait = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
  const fmt = (n) => Math.round(n).toLocaleString('ko-KR');
  const r10 = (x) => Math.round(x / 10 + 1e-9) * 10;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const Q = new URLSearchParams(location.search);
  const LOCAL = Q.get('local') === '1';
  const SPECTATE = LOCAL && Q.get('spectate') === '1';
  /* 로컬 시험용 배속(?speed=5): 제한 시간·봇 생각·결과 유지만 빨라지고 연출 길이는 그대로 */
  const SPEED = Math.max(0.1, Math.min(50, +Q.get('speed') || 1));
  const G = window.Game;
  const CFG = window.TrioConfig;
  /* 아이콘(icons.js): IC(이름) = SVG 문자열. GEAR_ICON = 장비 종류 → 아이콘 이름 */
  const ICONS = window.TrioIcons;
  const IC = (n, cls) => (ICONS ? ICONS.svg(n, cls ? { cls: cls } : null) : '');
  const GEAR_ICON = { tap: 'tap', tape: 'tape', frisk: 'frisk', hold: 'hold', dbl: 'pocket' };
  const GIC = (t) => IC(GEAR_ICON[t] || 'help');
  /* 글자 안의 [이름] 표시를 아이콘으로 (나머지는 이스케이프) */
  const icText = (t) => esc(t).replace(/\[([a-zA-Z]+)\]/g, (m, n) => IC(n) || m);
  const ENDNAME = ['의리 만세', '외로운 배신자', '배신자 둘, 정직 하나', '전원 배신'];
  const POS = ['왼쪽', '가운데', '오른쪽'];
  /* 결과 공개 뒤 다음 입력까지(방장 기준). 결과 컷이 끝날 시간 */
  /* 결과 금액을 3초 이상 읽도록(07 검수 3-3) */
  const REVEAL_HOLD_MS = 7500;

  /* ═════════ 화면 전환 · 크기 맞춤 ═════════ */
  const SCR = {
    title: $('#screen-title'), room: $('#screen-room'), game: $('#screen-game'),
    vote: $('#screen-vote'), result: $('#screen-result'), recap: $('#screen-recap'),
    solo: $('#screen-solo'), versus: $('#screen-versus'), stars: $('#screen-stars')
  };
  let cur = null;
  function show(name) {
    if (cur === name) return;
    cur = name;
    Object.keys(SCR).forEach((k) => SCR[k].classList.toggle('is-active', k === name));
    fit();
    if (name === 'room' && !rulesSeen()) openRules();
  }
  /* 창에 맞춰 1280×720 무대를 비율 유지 축소. 가운데 정렬과 아주 작은 창 안내(640×360 미만)는 style.css가 맡음 */
  function fit() {
    const s = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
    $$('.stage').forEach((el) => { el.style.transform = 'scale(' + s + ')'; });
  }
  window.addEventListener('resize', fit);

  /* ═════════ 소리 (Web Audio 합성, mock-fx.js SFX에서 옮김) ═════════
   * 규칙(05 8절): 큰 공개음(slam·siren·bell·tractor·drum·cough)은 방장 PC만, 개인 소리(tick·draw·pocket·boo)는 내 행동일 때만,
   * 공개 작은 소리(coin·alarm)는 방장 100% / 나머지 30%, 결과 화음은 자리마다 1음(로컬 모드는 한 PC라 전부). */
  let ac = null;
  let soundOn = true;
  try { soundOn = localStorage.getItem('trio-sound') !== '0'; } catch (e) { soundOn = true; }
  let VOL = 1;
  function ctx() {
    if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume();
    return ac;
  }
  function noiseBuf(a, sec) {
    const b = a.createBuffer(1, Math.floor(a.sampleRate * sec), a.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  function env(g, t, peak, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * VOL), t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }
  function tone(type, f0, f1, dur, peak, at) {
    const a = ctx();
    const t = a.currentTime + (at || 0);
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    env(g, t, peak, dur);
    o.connect(g).connect(a.destination);
    o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(dur, freq, q, peak, at, type) {
    const a = ctx();
    const t = a.currentTime + (at || 0);
    const s = a.createBufferSource();
    s.buffer = noiseBuf(a, dur + 0.05);
    const f = a.createBiquadFilter();
    f.type = type || 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = a.createGain();
    env(g, t, peak, dur);
    s.connect(f).connect(g).connect(a.destination);
    s.start(t); s.stop(t + dur + 0.05);
  }
  const SFX = {
    tick() { noise(0.02, 3000, 0.7, 0.3, 0, 'highpass'); },
    draw() { noise(0.18, 1600, 1.2, 0.35); },
    coin() { tone('sine', 1320, 0, 0.25, 0.2); tone('sine', 1760, 0, 0.25, 0.15, 0.03); },
    pocket() { tone('sine', 300, 180, 0.12, 0.3); },
    alarm(n) { for (let i = 0; i < n * 2; i++) tone('sine', i % 2 ? 880 : 660, 0, 0.22, 0.18, i * 0.24); },
    siren() {
      const a = ctx(); const t = a.currentTime;
      const o = a.createOscillator(); const l = a.createOscillator(); const lg = a.createGain(); const g = a.createGain();
      o.type = 'sine'; o.frequency.value = 750; l.frequency.value = 2; lg.gain.value = 150;
      l.connect(lg).connect(o.frequency);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18 * VOL, t + 0.05);
      g.gain.setValueAtTime(0.18 * VOL, t + 2.3); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.5);
      o.connect(g).connect(a.destination);
      o.start(t); l.start(t); o.stop(t + 2.6); l.stop(t + 2.6);
    },
    bell(at) { tone('sine', 2400, 0, 0.3, 0.12, at); tone('sine', 3600, 0, 0.25, 0.08, at); },
    drum() { let t = 0; let gap = 0.12; while (t < 1.15) { noise(0.02, 900, 0.8, 0.35, t); t += gap; gap = Math.max(0.04, gap * 0.86); } },
    slam() { tone('sine', 120, 40, 0.4, 0.6); noise(0.12, 400, 0.6, 0.5, 0, 'lowpass'); },
    chord(arg) {
      const sets = { 0: [262, 330, 392], 1: [262, 311, 392], 2: [262, 311, 370], 3: [262, 277, 294], cop: [262, 277, 294] };
      const set = sets[arg.kind] || sets[0];
      set.forEach((f, i) => {
        if (arg.note != null && i !== arg.note) return;
        tone('triangle', f, arg.kind === 3 ? f * 0.8 : 0, 1.2, 0.12);
      });
    },
    tractor() { for (let i = 0; i < 12; i++) tone('square', 55, 0, 0.07, 0.12, i * 0.125); },
    cough() { for (let i = 0; i < 3; i++) tone('square', 70, 50, 0.12, 0.2, i * 0.18); noise(0.25, 300, 0.6, 0.5, 0.75, 'lowpass'); },
    boo() { tone('sawtooth', 220, 110, 0.3, 0.12); }
  };
  function isHostPC() { return LOCAL || !!localG || !!(net && net.role === 'host'); }
  /* cls: big(방장만) · mine(내 행동만, 부르는 쪽이 판단) · small(방장 100%, 나머지 30%) */
  function sfx(name, arg, cls) {
    if (!soundOn) return;
    if (cls === 'big' && !isHostPC()) return;
    VOL = (cls === 'small' && !isHostPC()) ? 0.3 : 1;
    try { SFX[name](arg); } catch (e) { /* 소리 실패 무시 */ }
    VOL = 1;
  }
  function chordForResult(kind) {
    sfx('chord', { kind: kind, note: LOCAL || mySeat == null ? null : mySeat });
  }
  $$('[data-sound]').forEach((b) => { b.innerHTML = IC(soundOn ? 'soundOn' : 'soundOff'); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sound]');
    if (!b) return;
    soundOn = !soundOn;
    try { localStorage.setItem('trio-sound', soundOn ? '1' : '0'); } catch (err) { /* 무시 */ }
    $$('[data-sound]').forEach((x) => { x.innerHTML = IC(soundOn ? 'soundOn' : 'soundOff'); });
  });
  document.addEventListener('pointerdown', () => { try { ctx(); } catch (e) { /* 무시 */ } }, { once: true });

  /* ═════════ 누르고 보기 (동적 요소 포함) ═════════ */
  let openPeek = null;
  function closePeek() { if (openPeek) { openPeek.classList.remove('is-open'); openPeek = null; } }
  document.addEventListener('pointerdown', (e) => {
    const p = e.target.closest('[data-peek], .frisk-note');
    if (!p) return;
    e.preventDefault();
    closePeek();
    p.classList.add('is-open');
    openPeek = p;
  });
  ['pointerup', 'pointercancel'].forEach((t) => document.addEventListener(t, closePeek));
  document.addEventListener('keydown', (e) => {
    const a = document.activeElement;
    if (e.code === 'Space' && a && a.matches && a.matches('[data-peek], .frisk-note')) { e.preventDefault(); a.classList.add('is-open'); openPeek = a; }
  });
  document.addEventListener('keyup', (e) => { if (e.code === 'Space') closePeek(); });

  /* ═════════ 공용 연출 조각 ═════════ */
  function banner(screen, text, kind, ms) {
    const b = document.createElement('div');
    b.className = 'banner fx-drop' + (kind ? ' banner--' + kind : '');
    b.innerHTML = icText(text);
    screen.appendChild(b);
    if (ms) setTimeout(() => b.remove(), ms);
    return b;
  }
  function toast(text, ok, ms, cls) {
    const screen = SCR[cur] || SCR.game;
    const t = document.createElement('div');
    t.className = 'toast' + (ok ? ' toast--ok' : '') + (cls ? ' ' + cls : '');
    t.textContent = text;
    screen.appendChild(t);
    setTimeout(() => t.remove(), ms || 1800);
  }
  function restart(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
  function stageScale(screen) { return screen.getBoundingClientRect().width / 1280; }
  function centerIn(screen, el) {
    const s = stageScale(screen);
    const sr = screen.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { x: (r.left - sr.left + r.width / 2) / s, y: (r.top - sr.top + r.height / 2) / s };
  }
  function holes(act) { const n = Math.min(Math.max(act || 0, 0), 3); return n ? ' holes-' + n : ''; }
  function peekNote(cover, body, small) {
    const n = document.createElement('div');
    n.className = 'frisk-note peek';
    n.tabIndex = 0;
    n.innerHTML = '<div class="peek__cover">' + cover + '</div><div class="peek__body"><div>' + body + '<small>' + small + '</small></div></div>';
    return n;
  }

  /* ═════════ 한 장 규칙 ═════════ */
  const sheet = $('[data-rules]');
  function rulesSeen() { try { return localStorage.getItem('trio-rules-seen') === '1'; } catch (e) { return false; } }
  /* 로컬 연습: 규칙을 여는 동안 방장 시간을 멈춤. 첫 진입은 닫을 때까지 판을 시작하지 않음 */
  let onRulesClosed = null;
  function openRules() {
    renderRulesTable();
    sheet.hidden = false;
    $('[data-rules-close]', sheet).focus();
    pauseFor('rules');
  }
  function closeRules() {
    if (sheet.hidden) return;
    sheet.hidden = true;
    try { localStorage.setItem('trio-rules-seen', '1'); } catch (e) { /* 무시 */ }
    if (onRulesClosed) { const f = onRulesClosed; onRulesClosed = null; f(); }
    else resumeFor('rules');
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-help]')) { sfx('tick'); openRules(); } });
  $('[data-rules-close]', sheet).addEventListener('click', closeRules);
  sheet.addEventListener('click', (e) => { if (e.target === sheet) closeRules(); });
  function payTableNow() { return (meta && meta.payTable) || CFG.payTables[CFG.payTable]; }
  function payoutRowsHtml(withCaps) {
    const pt = payTableNow();
    const caps = ['셋 다 나눔 · 보너스', '외로운 배신자', '정직 하나 승', '전원 배신 · 주머니 몰수'];
    const S = IC('share'), T = IC('take');
    const hands = [S + S + S, T + S + S, T + T + S, T + T + T];
    let h = '';
    for (let k = 0; k <= 3; k++) {
      const row = pt[k];
      const parts = [];
      for (let i = 0; i < k; i++) parts.push(['is-take', row.take]);
      for (let i = k; i < 3; i++) parts.push(['is-share', row.share]);
      const sumw = parts.reduce((s, p) => s + p[1], 0);
      const scale = sumw > 1 ? 1 / sumw : 1;
      let bars = parts.map((p) => '<span class="' + p[0] + '" style="width:' + (p[1] * scale * 100).toFixed(1) + '%"></span>').join('');
      if (sumw < 1) bars += '<span class="is-lost" style="width:' + ((1 - sumw) * 100).toFixed(1) + '%"></span>';
      h += '<div class="payout__row"><span class="payout__hands">' + hands[k] + '</span><div class="payout__bar">' + bars + '</div>' +
        (withCaps ? '<span class="rules-sheet__cap">' + caps[k] + '</span>' : '') + '</div>';
    }
    return h;
  }
  function renderRulesTable() {
    $('[data-rules-table]').innerHTML = payoutRowsHtml(true);
    const gi = (meta && meta.gearInfo) || CFG.gearInfo;
    const types = [];
    CFG.gearDeck.forEach((t) => { if (types.indexOf(t) < 0) types.push(t); });
    $('[data-rules-gear]').innerHTML = types.map((t) => '<div class="rule-gear"><span class="rule-gear__icon">' + GIC(t) + '</span><span class="rule-gear__name">' +
      esc(gi[t] ? gi[t].name : t) + '</span><span class="rule-gear__text">' + esc(gi[t] ? gi[t].text : '') + '</span></div>').join('');
  }
  /* 금고 종류(C) 이름표 한 줄: 보통 금고는 표시 안 함 */
  function vaultTypeText(t) {
    if (!t || t === 'plain') return '';
    const info = ((meta && meta.vaultTypeInfo) || CFG.vaultTypeInfo || {})[t];
    return info ? ' · ' + info.name + ' · ' + info.text : '';
  }
  /* 내 이름 꼬리표: 이름이 '나'면 겹치니 생략 */
  function meTag(name) { return name === '나' ? '' : ' (나)'; }
  /* 받침에 맞는 조사 이/가 */
  function iga(name) {
    const c = String(name).charCodeAt(String(name).length - 1);
    if (c < 0xAC00 || c > 0xD7A3) return '가';
    return (c - 0xAC00) % 28 ? '이' : '가';
  }

  /* ═════════ 상태 ═════════ */
  let net = null;
  let cl = null;
  let hostCtl = null;
  let localG = null;
  let latest = null;
  let meta = null;
  let mySeat = null;
  let gameNo = 0;
  let sentKey = null;
  let myHand = 'share';
  let voteSentAct = null;
  let recapShownFor = -1;
  let prevConn = [true, true, true];
  let myName = '';
  try { myName = localStorage.getItem('trio-name') || ''; } catch (e) { myName = ''; }

  function lobbyNet() { return localG ? localG.nets[0] : net; }
  /* 로컬(혼자 하기·연습) 시간 멈춤: 규칙·안내 창이 하나라도 떠 있으면 멈춤 */
  const pauseReasons = new Set();
  function pauseFor(r) { pauseReasons.add(r); if (localG) localG.host.pause(); }
  function resumeFor(r) { pauseReasons.delete(r); if (!pauseReasons.size && localG) localG.host.resume(); }
  function seatConnected(seat) {
    const n = lobbyNet();
    const l = n && n.lobby;
    if (!l || !l.spots || l.spots[seat] == null || !l.seats) return true;
    const s = l.seats[l.spots[seat]];
    return !!(s && s.connected);
  }
  function nameOf(i) { const v = latest && latest.v; return v && v.names ? v.names[i] : '-'; }
  function whoHtml(i) { return '<span style="color:var(--p' + i + ')">' + esc(nameOf(i)) + '</span>'; }

  /* ═════════ S1 타이틀 ═════════ */
  const nameIn = $('[data-title-name]');
  const codeIn = $('[data-title-code]');
  nameIn.value = myName;
  codeIn.addEventListener('input', () => { codeIn.value = codeIn.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  if (Q.get('code')) codeIn.value = Q.get('code').toUpperCase();
  const ERR = { bad_code: '없는 방 코드', 'peer-unavailable': '없는 방 코드', full: '방 가득 참', started: '이미 시작한 방', name_taken: '같은 이름 있음', bad_name: '이름 필요' };
  function titleError(t) { $('[data-title-error]').textContent = t; if (t) sfx('boo'); }
  function readName() {
    const n = nameIn.value.trim().slice(0, 6);
    if (!n) { titleError('이름 필요'); return null; }
    try { localStorage.setItem('trio-name', n); } catch (e) { /* 무시 */ }
    myName = n;
    return n;
  }
  let busy = false;
  async function doCreate() {
    const n = readName();
    if (!n || busy) return;
    busy = true; titleError('');
    $('[data-title-error]').textContent = '연결 중…';
    try {
      await Net.host(n);
      setupNet();
      show('room');
    } catch (e) { titleError(ERR[e.type] || '연결 실패 · 다시 시도'); }
    busy = false;
  }
  async function doJoin() {
    const n = readName();
    if (!n || busy) return;
    if (codeIn.value.length !== 4) { titleError('없는 방 코드'); return; }
    busy = true; titleError('');
    $('[data-title-error]').textContent = '연결 중…';
    try {
      await Net.join(codeIn.value, n);
      setupNet();
      show('room');
    } catch (e) { titleError(ERR[e.type] || '연결 실패 · 다시 시도'); }
    busy = false;
  }
  codeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });

  /* 탭별 기억(새로고침 시 자동 재입장) */
  function saveSession() { try { sessionStorage.setItem('trio-session', JSON.stringify({ name: myName, code: net.code })); } catch (e) { /* 무시 */ } }
  function clearSession() { try { sessionStorage.setItem('trio-session', 'null'); } catch (e) { /* 무시 */ } }
  function loadSession() { try { return JSON.parse(sessionStorage.getItem('trio-session') || 'null'); } catch (e) { return null; } }

  function setupNet() {
    net = Net;
    saveSession();
    cl = TrioHost.client(net, { Game: G });
    if (net.role === 'host') hostCtl = TrioHost.host(net, { Game: G, revealHoldMs: REVEAL_HOLD_MS });
    else cl.sync();
    cl.onUpdate(onUpdate);
    net.onLobby((l) => { renderRoom(l); markConn(); });
    net.onStatus(onNetStatus);
    if (net.lobby) renderRoom(net.lobby);
  }

  /* ═════════ S2 방 대기 ═════════ */
  function renderRoom(l) {
    if (!l) return;
    $('[data-room-code]').textContent = l.code || '----';
    const box = $('[data-chairs]');
    box.innerHTML = '';
    const mySlot = net ? net.seat : 0;
    const spots = l.spots || [null, null, null];
    const unseated = (l.seats || []).map((s, k) => (s && spots.indexOf(k) < 0 ? s.name : null)).filter(Boolean);
    [0, 1, 2].forEach((i) => {
      const slot = spots[i];
      const s = slot != null ? l.seats[slot] : null;
      const isMe = slot === mySlot;
      const el = document.createElement('div');
      el.className = 'chair chair--p' + i + (s ? '' : ' is-empty') + (isMe ? ' is-me' : '');
      el.innerHTML =
        '<div class="chair__pos">' + POS[i] + ' 자리</div>' +
        '<div class="mask mask--p' + i + ' mask--lg"></div>' +
        '<div class="chair__name">' + (s ? esc(s.name) + (isMe ? ' (나)' : '') : '빈 자리') + '</div>' +
        (s ? '<div class="chair__state ' + (s.connected ? 'is-ok' : '') + '">' + (s.connected ? IC('check') + ' 착석' : IC('offline') + ' 연결 끊김') + '</div>'
          : (l.started ? '' : '<button class="btn btn--sm" data-sit="' + i + '">여기 앉기</button>')) +
        (s && s.host ? '<div class="chair__crown" title="방장">' + IC('key') + '</div>' : '');
      box.appendChild(el);
    });
    const start = $('[data-room-start]');
    const seated = spots.filter((x) => x != null).length;
    const joined = (l.seats || []).filter(Boolean).length;
    const amHost = net && net.role === 'host';
    start.disabled = !(amHost && l.canStart);
    start.textContent = l.canStart ? '시작' : (joined < 3 ? (3 - joined) + '명 더 필요' : (seated < 3 ? '자리 선택 대기 ' + (3 - seated) + '명' : '연결 대기'));
    start.classList.toggle('is-glow', !!(amHost && l.canStart));
    $('[data-room-note]').textContent = (amHost ? (l.canStart ? '방장 · 시작 가능' : '방장만 시작 가능') : '방장만 시작 가능') +
      (unseated.length ? ' · 자리 미선택: ' + unseated.join(', ') : ' · 빈 의자 클릭 시 자리 이동');
  }
  document.addEventListener('click', (e) => {
    const sit = e.target.closest('[data-sit]');
    if (sit && net) { net.pickSpot(+sit.dataset.sit); sfx('tick'); }
    if (e.target.closest('[data-room-start]') && net && net.role === 'host') { if (net.start()) sfx('tick'); }
    if (e.target.closest('[data-act="copy-code"]') && net) {
      try { navigator.clipboard.writeText(net.code); toast('코드 복사', true); } catch (err) { toast(net.code); }
    }
  });

  /* ═════════ 연결 상태 ═════════ */
  const hostLost = $('[data-host-lost]');
  function onNetStatus(s, d) {
    if (net.role !== 'client') return;
    if (s === 'reconnecting') {
      hostLost.hidden = false;
      hostLost.classList.remove('is-closed');
      $('[data-host-title]').textContent = '방장 연결 끊김';
      $('[data-host-text]').textContent = '재접속 시도 ' + ((d && d.attempt) || 0) + '회 · 판은 그대로 보존';
      $('[data-host-actions]').hidden = true;
    } else if (s === 'connected') {
      if (!hostLost.hidden) toast('재접속', true);
      hostLost.hidden = true;
    } else if (s === 'lost' || s === 'closed') {
      hostLost.hidden = false;
      hostLost.classList.add('is-closed');
      $('[data-host-title]').textContent = '방 닫힘';
      $('[data-host-text]').textContent = s === 'closed' ? '방장이 방을 닫음 · 판 종료' : '방장 미복귀 · 판 종료';
      $('[data-host-actions]').hidden = false;
    }
  }
  function markConn() {
    [0, 1, 2].forEach((i) => {
      const c = seatConnected(i);
      if (c && !prevConn[i] && latest) {
        toast(nameOf(i) + ' 재접속', true);
        const p = $('.side .seat--p' + i, SCR.game);
        if (p) { p.classList.add('is-back'); setTimeout(() => p.classList.remove('is-back'), 1600); }
      }
      prevConn[i] = c;
    });
    if (latest && cur === 'game') renderGame(latest.v);
    if (latest && cur === 'vote') renderVote(latest.v);
  }

  /* ═════════ 업데이트 · 연출 순서 ═════════ */
  let chain = Promise.resolve();
  let blocking = 0;
  const BIG = { reveal: 1, police: 1, gameOver: 1 };
  function onUpdate(u) {
    if (u.meta) meta = u.meta;
    const evs = u.events || [];
    if (evs.some((e) => e.type === 'hostStart')) newGame();
    latest = u;
    mySeat = u.v.seat;
    if (u.err && u.err.code !== 'wait') sfx('boo', null, 'mine');
    if (evs.some((e) => BIG[e.type]) || blocking) {
      blocking++;
      const batch = evs.slice();
      chain = chain.then(() => playBatch(batch)).catch((err) => console.error(err)).then(() => {
        blocking--;
        if (!blocking) renderNow();
      });
    } else {
      renderNow();
      playSmall(evs);
    }
  }
  function newGame() {
    gameNo++;
    sentKey = null;
    voteSentAct = null;
    myHand = 'share';
    recapShownFor = -1;
    SCR.game.classList.remove('fx-alarm-1', 'fx-alarm-2', 'fx-alarm-3');
    $$('.banner, .toast', SCR.result).forEach((b) => b.remove());
  }
  function renderNow() {
    if (!latest) return;
    const v = latest.v;
    if (v.phase === 'over') { showRecap(v); return; }
    if (v.phase === 'vote') { show('vote'); renderVote(v); return; }
    show('game');
    renderGame(v);
  }
  async function playBatch(evs) {
    const after = [];
    for (const e of evs) {
      if (e.type === 'reveal') await playReveal(e, evs);
      else if (e.type === 'police') await playPolice(e);
      else if (e.type === 'actStart' || e.type === 'gameOver') after.push(e);
      else if (e.type !== 'pocketsKept' && e.type !== 'pocketsLost') playSmall([e]);
      if (e.type === 'reveal' || e.type === 'police') npcFaceFx(e);
    }
    if (after.length) { renderNow(); playSmall(after); }
  }

  /* 작은 연출: 이벤트의 atLocal 시각에 시작 */
  function playSmall(evs) {
    evs.forEach((e) => {
      const delay = e.atLocal ? e.atLocal - Date.now() : 0;
      setTimeout(() => smallFx(e), Math.max(0, delay));
    });
  }
  function smallFx(e) {
    const scr = SCR.game;
    const v = latest && latest.v;
    const lim = (v && v.alarmLimit) || 4;
    const mine = e.seat === mySeat;
    switch (e.type) {
      case 'draw':
        if (mine) sfx('draw');
        break;
      case 'alarm': {
        const slot = $('[data-slot]', scr);
        const c = $('.card', slot);
        if (c) setTimeout(() => c.classList.add('is-flip'), 60);
        sfx('alarm', Math.min(e.n, 2), 'small');
        if (e.n >= 2) restart(scr, 'fx-shake');
        if (cur === 'game') banner(scr, '경보 ' + e.n + '/' + lim, 'alarm', 900);
        break;
      }
      case 'tape': toast(nameOf(e.seat) + ' · 접착 테이프 · 경보 무효', true); break;
      case 'place':
        if (e.to === 'bag') { const s = $('[data-sack]', scr); if (s) restart(s, 'fx-bounce'); sfx('coin', null, 'small'); }
        else if (mine) sfx('pocket');
        else toast(nameOf(e.seat) + ' · 주머니 +1');
        break;
      case 'escape': if (cur === 'game') banner(scr, nameOf(e.seat) + ' · 탈출 선언', null, 1100); break;
      case 'hold': if (cur === 'game') banner(scr, '[hold] ' + nameOf(e.seat) + ' · 버티기', 'ok', 1600); break;
      case 'gear': {
        const gi = (meta && meta.gearInfo) || CFG.gearInfo;
        const gname = gi[e.gear] ? gi[e.gear].name : e.gear;
        if (e.gear === 'tape' || e.gear === 'hold') break;
        if (e.gear === 'frisk' && e.target === mySeat && !SPECTATE) {
          toast(nameOf(e.seat) + iga(nameOf(e.seat)) + ' 내 주머니 엿봄', false, 1800, 'toast--frisk');
          const pk = $$('.me__block', scr)[2];
          if (pk) { pk.classList.add('is-frisked'); setTimeout(() => pk.classList.remove('is-frisked'), 600); }
          break;
        }
        toast(nameOf(e.seat) + ' · ' + gname + (e.target != null ? ' → ' + nameOf(e.target) : ''));
        break;
      }
      case 'timeoutPass': toast(nameOf(e.seat) + ' · 자동: 차례 넘김'); break;
      case 'autoEscape': toast('무응답 3번 · 자동 탈출'); break;
      case 'deckOut': toast('카드 소진 · 자동 탈출'); break;
      case 'actStart':
        scr.classList.remove('fx-alarm-1', 'fx-alarm-2', 'fx-alarm-3');
        if (cur === 'game') banner(scr, '막 ' + (e.act + 1) + ' · ×' + e.mult + vaultTypeText(e.vaultType), null, 2200);
        if (e.catchUp != null && e.catchUp === mySeat) toast('꼴찌 · 마지막 막 첫 차례 + 장비 1장', true, 2400);
        else if (e.catchUp != null) toast(nameOf(e.catchUp) + ' · 마지막 막 첫 차례 + 장비 1장', false, 2400);
        break;
      case 'voted': if (mine) sfx('tick'); break;
      default: break;
    }
    npcFaceFx(e);
    coachOnEvent(e);
  }

  /* ═════════ 타이머 (방장 마감 시각 기준) ═════════ */
  setInterval(() => {
    if (!latest) return;
    const v = latest.v;
    const left = latest.msLeft();
    const total = latest.msTotal || (v.time || 1) * 1000;
    const secs = Math.ceil(left / 1000);
    $$('[data-timer]').forEach((t) => {
      const n = $('[data-timer-n]', t);
      if (n) n.textContent = v.phase === 'over' ? '-' : (latest.paused ? '정지 ' + secs : String(secs));
      const run = v.phase !== 'over' && !latest.paused && left > 0;
      t.classList.toggle('is-warn', run && secs <= 10 && secs > 5);
      t.classList.toggle('is-urgent', run && secs <= 5 && secs > 0);
    });
    const bar = $('[data-timebar]', SCR.game);
    if (bar) bar.style.transform = 'scaleX(' + Math.max(0, Math.min(1, left / total)) + ')';
    $$('.quick:not([hidden]) [data-quick-timer]', SCR.game).forEach((q) => {
      q.style.setProperty('--t', Math.max(0, Math.min(1, left / total)));
      $('span', q).textContent = secs;
      const qrun = !latest.paused && left > 0 && latest.msToOpen() <= 0;
      q.classList.toggle('is-warn', qrun && secs <= 10 && secs > 5);
      q.classList.toggle('is-urgent', qrun && secs <= 5 && secs > 0);
    });
    updateActTimer(v, left, total, secs);
    updateGuide();
  }, 150);

  /* 내 결정 창 타이머: 행동 영역 아래 막대 + 숫자, 10초부터 호박색, 5초부터 빨강 */
  function myDecisionNow(v) {
    if (SPECTATE || !v) return false;
    if (v.phase === 'turn') return v.turn === v.seat && v.legal.some((a) => a.t === 'draw');
    if (v.phase === 'place') return v.drawnBy === v.seat;
    if (v.phase === 'vote') return !v.me.vote && voteSentAct !== v.act;
    return false;
  }
  function updateActTimer(v, left, total, secs) {
    const scr = cur === 'vote' ? SCR.vote : SCR.game;
    $$('[data-actimer]').forEach((el) => {
      const mine = el.closest('.stage') === scr;
      const on = mine && (cur === 'game' || cur === 'vote') && myDecisionNow(v) && latest.msToOpen() <= 0;
      if (el.hidden === on) el.hidden = !on;
      if (!on) return;
      $('span', el).style.transform = 'scaleX(' + Math.max(0, Math.min(1, left / total)) + ')';
      $('b', el).textContent = secs;
      el.classList.toggle('is-warn', secs <= 10 && secs > 5 && !latest.paused);
      el.classList.toggle('is-urgent', secs <= 5 && secs > 0 && !latest.paused);
    });
  }

  /* ═════════ 안내 띠: 내가 지금 할 일 한두 줄 ═════════ */
  let guideOn = true;
  try { guideOn = localStorage.getItem('trio-guide') !== '0'; } catch (e) { guideOn = true; }
  function syncGuideBtn() {
    $$('[data-guide-toggle]').forEach((b) => { b.setAttribute('aria-pressed', guideOn ? 'true' : 'false'); });
  }
  syncGuideBtn();
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-guide-toggle]')) return;
    guideOn = !guideOn;
    try { localStorage.setItem('trio-guide', guideOn ? '1' : '0'); } catch (err) { /* 무시 */ }
    syncGuideBtn();
    updateGuide();
  });
  /* 문구 [첫 줄, 둘째 줄] 또는 null(숨김) */
  function guideLines() {
    const v = latest && latest.v;
    if (!v || SPECTATE || !guideOn || coachOpen) return null;
    const g = SCR.game;
    const modal = ['[data-gear-menu]', '[data-frisk]'].some((q) => { const el = $(q, g); return el && !el.hidden; });
    if (cur === 'vote' && v.phase === 'vote') {
      if (v.me.vote || voteSentAct === v.act) return ['확정 완료', '다른 둘 대기'];
      return ['나눔 / 챙김 고르기', '[share] 나눔 · [take] 챙김 · 고른 뒤 확정'];
    }
    if (cur !== 'game' || modal) return null;
    const me = v.seat;
    const maxCard = meta && meta.pocketMaxCard != null ? meta.pocketMaxCard : CFG.pocketMaxCard;
    const opened = latest.msToOpen() <= 0;
    if (v.phase === 'turn') {
      if (v.turn === me) {
        if (!v.legal.some((a) => a.t === 'draw')) return null;
        return v.noEscape ? ['버티기 당함', '한 장 더 뽑기'] : ['뽑기 = 돈 또는 경보', '탈출 = 지금 가방 나누기 투표'];
      }
      return [nameOf(v.turn) + ' 차례', '반응 버튼으로 부추기기 · 말리기'];
    }
    if (v.phase === 'place') {
      if (v.drawnBy === me) {
        const canP = v.legal.some((a) => a.t === 'place' && a.to === 'pocket');
        return ['카드 누르고 금액 확인', canP ? '가방 = 모두 몫 · 주머니 = 내 몫(비밀 · ' + maxCard + ' 이하)' : (maxCard != null && v.me.drawn > maxCard ? maxCard + ' 초과 · 가방만 가능' : '주머니 가득 · 가방만 가능')];
      }
      return [nameOf(v.drawnBy) + ' 카드 처리 중', '가방 · 주머니 선택 대기'];
    }
    if (v.phase === 'alarm') {
      if (v.drawnBy === me) return opened ? ['테이프 = 이 경보 무효', '없으면 받아들임'] : ['경보 발동', '곧 테이프 선택'];
      return [nameOf(v.drawnBy) + ' 경보 확인 중', '테이프로 무효 가능'];
    }
    if (v.phase === 'hold') {
      if (v.hold.escaper === me) return ['탈출 선언', '버티기 대기 · 막히면 한 장 더 뽑기'];
      return opened ? ['버티기 = 탈출 막기', '없으면 대기'] : [nameOf(v.hold.escaper) + ' 탈출 선언', '곧 버티기 창'];
    }
    return null;
  }
  function updateGuide() {
    const lines = guideLines();
    $$('[data-guide]').forEach((el) => {
      const mine = el.closest('.stage') === (cur === 'vote' ? SCR.vote : SCR.game);
      const key = lines && mine ? lines.join('|') : '';
      if (el.dataset.key === key) return;
      el.dataset.key = key;
      clearTimeout(el._gt);
      if (!key) { el.classList.remove('is-on'); return; }
      /* 문구가 바뀌면 잠깐 흐려졌다가 새 문구로 */
      const fill = () => {
        $('.guide__l1', el).innerHTML = icText(lines[0]);
        $('.guide__l2', el).innerHTML = icText(lines[1] || '');
        el.classList.add('is-on');
      };
      if (el.classList.contains('is-on')) {
        el.classList.remove('is-on');
        el._gt = setTimeout(fill, 200);
      } else fill();
    });
  }

  /* ═════════ S3 막 진행 ═════════ */
  function logLine(e) {
    const gi = (meta && meta.gearInfo) || CFG.gearInfo;
    const lim = (latest && latest.v.alarmLimit) || 4;
    const P = (i, t) => ({ dot: 'p' + i, who: nameOf(i), text: t });
    switch (e.type) {
      case 'place': return P(e.seat, e.to === 'bag' ? '뽑기 → 가방 ' + fmt(e.value) : '뽑기 → 주머니 +1');
      case 'alarm': return { dot: 'alarm', who: '경보', text: e.n + '/' + lim + ' · ' + nameOf(e.seat) };
      case 'tape': return P(e.seat, '접착 테이프 · 경보 무효');
      case 'escape': return P(e.seat, '탈출 선언');
      case 'hold': return P(e.seat, '버티기 → ' + nameOf(e.escaper) + ' 탈출 무효');
      case 'gear': return (e.gear === 'tape' || e.gear === 'hold') ? null : P(e.seat, (gi[e.gear] ? gi[e.gear].name : e.gear) + (e.target != null ? ' → ' + nameOf(e.target) : ''));
      case 'peek': return P(e.seat, '도청 결과 ' + (e.card < 0 ? '경보' : fmt(e.card)) + ' (나만)');
      case 'friskSee': return P(e.seat, '수색 결과 ' + (e.cards.length ? e.cards.map(fmt).join(', ') : '없음') + ' (나만)');
      case 'timeoutPass': return P(e.seat, '자동: 차례 넘김');
      case 'autoEscape': return { dot: 'alarm', who: '자동', text: '무응답 3번 · 탈출' };
      case 'deckOut': return { dot: 'alarm', who: '자동', text: '카드 소진 · 탈출' };
      case 'police': return { dot: 'alarm', who: '경찰', text: '출동 · 주머니 몰수' };
      case 'reveal': return { dot: 'alarm', who: '투표', text: ENDNAME[e.takers] };
      case 'actStart': return { dot: 'alarm', who: '막 ' + (e.act + 1), text: '시작 ×' + e.mult + vaultTypeText(e.vaultType) };
      case 'catchUpGear': return P(e.seat, '꼴찌 장비 +1 · ' + (gi[e.gear] ? gi[e.gear].name : e.gear) + ' (나만)');
      default: return null;
    }
  }
  function sideHtml(v, i) {
    const p = v.players[i];
    const turnish = v.turn === i && (v.phase === 'turn' || v.phase === 'place' || v.phase === 'alarm');
    let sub = '';
    if (turnish) sub = v.phase === 'place' ? '뽑는 중' : (v.phase === 'alarm' ? '경보 확인 중' : '차례');
    else if ((v.turn + 1) % 3 === i) sub = '다음 차례';
    let gear = '';
    for (let k = 0; k < p.gearLeft; k++) gear += '<span class="gear gear--mini"></span>';
    const nid = seatNpc[i];
    const head = nid
      ? npcHTML(nid, 56, i, faceOf(i)) + '<div><div class="seat__name">' + esc(p.name) + '</div><div class="seat__tag">' + esc(NPC_KIND[nid]) + (sub ? ' · ' + sub : '') + '</div></div>'
      : '<div class="mask' + holes(v.act) + '"></div><div><div class="seat__name">' + esc(p.name) + '</div><div class="seat__sub">' + sub + '</div></div>';
    return '<div class="seat__head">' + head + '</div>' +
      '<div class="seat__money">' + fmt(p.vault) + ' <small>' + (p.exact ? '금고' : '공개분') + '</small></div>' +
      '<div class="seat__row">주머니 <b>' + (p.pocketNow ? p.pocketNow + '장 (?)' : '0장') + '</b>' + (p.bankedCards ? ' · 확정 ' + p.bankedCards + '장' : '') + '</div>' +
      '<div class="seat__row">장비 <span class="seat__gear">' + (gear || '없음') + '</span></div>';
  }
  function renderGame(v) {
    const scr = SCR.game;
    const me = v.seat;
    const lim = v.alarmLimit || 4;
    const vtInfo = v.vaultType && v.vaultType !== 'plain' ? ((meta && meta.vaultTypeInfo) || CFG.vaultTypeInfo || {})[v.vaultType] : null;
    $('[data-top-act]', scr).innerHTML = '막 ' + (v.act + 1) + '/' + v.acts + ' <small>배율 ×' + v.mult + (vtInfo ? ' · ' + esc(vtInfo.name) : '') + '</small>';
    const lamps = $('[data-lamps]', scr);
    if (lamps.children.length !== lim) lamps.innerHTML = '<span class="alarm-lamp"></span>'.repeat(lim);
    $$('.alarm-lamp', lamps).forEach((l, i) => l.classList.toggle('is-on', i < v.alarms));
    $('[data-deck-count]', scr).textContent = v.deckLeft;
    $('[data-spectate]', scr).hidden = !SPECTATE;
    scr.classList.toggle('fx-alarm-1', v.alarms === 1);
    scr.classList.toggle('fx-alarm-2', v.alarms >= 2);

    /* 상대 두 자리: 나를 뺀 두 자리를 번호 순으로 왼쪽·오른쪽 */
    const others = [0, 1, 2].filter((i) => i !== me);
    others.forEach((i, k) => {
      const el = $('[data-side="' + k + '"]', scr);
      const turnish = v.turn === i && (v.phase === 'turn' || v.phase === 'place' || v.phase === 'alarm');
      const back = el.classList.contains('is-back') && el.classList.contains('seat--p' + i);
      el.className = 'seat seat--p' + i + (turnish ? ' is-turn' : '') + (v.hold && v.hold.escaper === i ? ' is-escaper' : '') +
        (seatConnected(i) ? '' : ' is-offline') + (back ? ' is-back' : '');
      el.innerHTML = sideHtml(v, i);
      keepFloating(el, i);
      if (v.me.frisk && v.me.frisk.target === i) {
        const c = v.me.frisk.cards;
        el.appendChild(peekNote(IC('frisk') + ' 수색 결과', c.length ? c.map(fmt).join(', ') : '없음', esc(v.players[i].name) + ' 이번 막 주머니'));
      }
    });

    /* 로그 5줄 */
    const items = v.log.map((e) => ({ seq: e.seq, line: logLine(e) })).filter((x) => x.line).concat(reactLines(v));
    items.sort((a, b) => a.seq - b.seq);
    const lines = items.map((x) => x.line).slice(-5);
    $('[data-log]', scr).innerHTML = lines.map((l) => '<div class="log__item"><span class="log__dot log__dot--' + l.dot + '"></span><b>' + esc(l.who) + '</b> ' + esc(l.text) + '</div>').join('');

    /* 덱 · 공개 카드 자리 · 뽑는 중 */
    const slot = $('[data-slot]', scr);
    const pile = $('[data-pile]', scr);
    $$('.frisk-note', pile).forEach((x) => x.remove());
    if (v.me.peek !== null) pile.appendChild(peekNote(IC('tap') + ' 도청 결과', v.me.peek < 0 ? IC('alarm') : fmt(v.me.peek), '다음 카드'));
    const slotKey = v.phase + '|' + v.drawnBy + '|' + v.alarms + '|' + v.act;
    if (slot.dataset.key !== slotKey) {
      slot.dataset.key = slotKey;
      slot.style.position = 'relative';
      if (v.phase === 'alarm') {
        const who = v.drawnBy;
        slot.innerHTML = (who !== me ? '<span class="drawing-tag" style="color:var(--p' + who + ')">' + esc(nameOf(who)) + ' · 경보 확인 중</span>' : '') +
          '<div class="card card--alarm"><div class="card__inner"><div class="card__face card__back"></div><div class="card__face card__front"><div><div class="card__amount">' + IC('alarm') + '</div><div class="card__label" style="color:#fff">경보</div></div></div></div></div>';
        const c = $('.card', slot);
        setTimeout(() => c.classList.add('is-flip'), 60);
      } else if (v.phase === 'place' && v.drawnBy !== me) {
        slot.innerHTML = '<span class="drawing-tag" style="color:var(--p' + v.drawnBy + ')">' + esc(nameOf(v.drawnBy)) + ' · 뽑는 중</span>' +
          '<div class="card fx-float"><div class="card__inner"><div class="card__face card__back"></div><div class="card__face card__front"></div></div></div>';
      } else {
        slot.innerHTML = '공개 카드<br>자리';
      }
    }

    /* 가방 */
    $('[data-bag-total]', scr).textContent = fmt(v.bagValue);
    $('[data-bag-mult]', scr).textContent = '×' + v.mult;
    $('[data-bag-x]', scr).textContent = fmt(v.bagValue * v.mult);
    $('[data-bag-row]', scr).innerHTML = v.bag.slice().reverse().map((c) => '<span class="chip">' + fmt(c) + '</span>').join('');
    const pay = $('[data-payout]', scr);
    if (!pay.dataset.ready || pay.dataset.ready !== String(gameNo)) {
      pay.dataset.ready = String(gameNo);
      pay.innerHTML = '<div class="payout__title">가방 나누기</div>' + payoutRowsHtml(false);
    }

    /* 내 자리 */
    const meEl = $('[data-me]', scr);
    const myTurn = v.turn === me && (v.phase === 'turn' || v.phase === 'place' || v.phase === 'alarm');
    meEl.className = 'seat seat--p' + me + ' me' + (myTurn ? ' is-turn' : '') + (v.hold && v.hold.escaper === me ? ' is-escaper' : '');
    $('[data-me-mask]', scr).className = 'mask' + holes(v.act);
    $('[data-me-name]', scr).textContent = v.names[me] + (SPECTATE ? ' (관전)' : meTag(v.names[me]));
    $('[data-me-sub]', scr).textContent = myTurn ? '내 차례' : '대기';
    $('[data-me-money]', scr).textContent = fmt(v.me.vault);
    $('[data-my-pocket-count]', scr).textContent = v.me.pocket.length + '장';
    const gi = (meta && meta.gearInfo) || CFG.gearInfo;
    $('[data-gear-body]', scr).innerHTML = v.me.gear.map((g) =>
      '<div class="gear gear--front' + (g.used ? ' is-used' : '') + '"><div class="gear__icon">' + GIC(g.type) + '</div><div class="gear__name">' +
      esc(gi[g.type] ? gi[g.type].name : g.type) + '</div><div class="gear__text">' + esc(gi[g.type] ? gi[g.type].text : '') + '</div></div>').join('');
    $('[data-gear-cover]', scr).innerHTML = v.me.gear.map((g) =>
      '<div class="gear gear--face' + (g.used ? ' is-used' : '') + '"><div class="gear__icon">' + IC('gear') + '</div><div class="gear__name">장비</div><div class="gear__text">' + (v.me.gear.length > 2 ? '눌러 보기' : '누르고 보기') + '</div></div>').join('');
    const usable = v.legal.some((a) => a.t === 'gear' && v.me.gear[a.slot] && (v.me.gear[a.slot].type === 'tap' || v.me.gear[a.slot].type === 'frisk'));
    $('[data-act="gear-menu"]', scr).disabled = SPECTATE || !usable;
    const pc = $('[data-pocket-cover]', scr);
    pc.textContent = v.me.pocket.length ? v.me.pocket.length + '장' : '비어 있음';
    pc.classList.toggle('chip--empty', !v.me.pocket.length);
    $('[data-pocket-body]', scr).innerHTML = v.me.pocket.length ? v.me.pocket.map((c) => '<span class="chip">' + fmt(c) + '</span>').join('') : '<span class="chip">—</span>';

    /* 행동 영역 */
    const has = (t, extra) => v.legal.some((a) => a.t === t && (!extra || Object.keys(extra).every((k) => a[k] === extra[k])));
    let state = 'wait';
    if (!SPECTATE && v.phase === 'turn' && v.turn === me && has('draw')) state = 'pick';
    if (!SPECTATE && v.phase === 'place' && v.drawnBy === me) state = 'placed';
    $('[data-state="pick"]', scr).style.display = state === 'pick' ? 'contents' : 'none';
    $('[data-state="placed"]', scr).style.display = state === 'placed' ? 'flex' : 'none';
    $('[data-state="wait"]', scr).style.display = state === 'wait' ? 'block' : 'none';
    const rb = $('[data-react]', scr);
    const canReact = !SPECTATE && v.phase === 'turn' && v.turn !== me;
    rb.style.display = canReact ? '' : 'none';
    $$('.react__btn', rb).forEach((b) => { b.disabled = !canReact || reactedKey === latest.key; });
    keepFloating($('[data-me]', scr), me);
    coachOnView(v);
    if (state === 'pick') {
      $('[data-act="draw"]', scr).disabled = false;
      $('[data-act="escape"]', scr).disabled = !has('escape');
      $('[data-pick-hint]', scr).innerHTML = v.noEscape ? '버티기 당함 · 한 장 더 뽑기' : '<kbd>D</kbd> 뽑기 · <kbd>E</kbd> 탈출';
    }
    if (state === 'placed') {
      $('[data-drawn-amount]', scr).textContent = fmt(v.me.drawn);
      const pb = $('[data-act="pocket"]', scr);
      const canP = has('place', { to: 'pocket' });
      const maxCard = meta && meta.pocketMaxCard != null ? meta.pocketMaxCard : CFG.pocketMaxCard;
      pb.disabled = !canP;
      pb.textContent = canP ? '주머니' : (maxCard != null && v.me.drawn > maxCard ? maxCard + ' 초과 · 가방만' : '주머니 가득');
      $('[data-act="bag"]', scr).disabled = false;
    }
    if (state === 'wait') {
      let who;
      if (v.phase === 'hold') who = whoHtml(v.hold.escaper) + ' 탈출 선언';
      else if (v.turn === me && !SPECTATE) who = '내 차례';
      else who = whoHtml(v.turn) + ' 차례';
      $('[data-wait-who]', scr).innerHTML = who;
      $('[data-wait-hint]', scr).textContent = v.phase === 'alarm' ? '경보 확인 중' : (v.phase === 'place' ? '카드 처리 중' : '버티기는 탈출 선언 직후 ' + (((meta && meta.time) || CFG.time).hold) + '초');
    }

    renderQuick(v);
    /* 내 차례가 아니면 장비 창은 닫음(차례가 넘어가도 남던 버그) */
    if (!(v.phase === 'turn' && v.turn === me) || SPECTATE) { $('[data-gear-menu]', scr).hidden = true; $('[data-frisk]', scr).hidden = true; }
  }

  /* 버티기 · 테이프 창 (보유 여부가 드러나지 않게 같은 모양) */
  let quickTimer = null;
  function renderQuick(v) {
    const scr = SCR.game;
    const holdEl = $('[data-hold]', scr);
    const tapeEl = $('[data-tape]', scr);
    const key = latest.key;
    /* 창은 방장이 정한 입력 열림 시각(연출이 끝난 뒤)에 뜨고, 제한 시간도 그때부터 */
    const wait0 = latest.msToOpen();
    if (quickTimer) { clearTimeout(quickTimer); quickTimer = null; }
    if (wait0 > 0 && (v.phase === 'hold' || v.phase === 'alarm')) quickTimer = setTimeout(() => { if (latest) renderQuick(latest.v); }, wait0 + 30);
    const showHold = v.phase === 'hold' && wait0 <= 0;
    holdEl.hidden = !showHold;
    if (showHold) {
      const esc0 = v.hold.escaper;
      const who = $('[data-hold-who]', holdEl);
      who.textContent = nameOf(esc0);
      who.style.setProperty('--pc', 'var(--p' + esc0 + ')');
      const self = esc0 === v.seat || SPECTATE;
      $('[data-hold-buttons]', holdEl).style.display = self ? 'none' : '';
      $('[data-hold-wait]', holdEl).hidden = !self;
      $('[data-hold-wait]', holdEl).textContent = SPECTATE ? '버티기 창' : '버티기 대기';
      $('[data-hold-keys]', holdEl).style.display = self ? 'none' : '';
      $('[data-hold-sub]', holdEl).textContent = self ? '두 사람이 버티기를 고르는 중 · ' + v.time + '초' : '버티기 = 탈출 무효, 선언자는 한 장 더 뽑기 · 장비 없으면 넘김과 같음';
      lockButtons(holdEl, sentKey === key || !v.legal.length);
    }
    const showTape = v.phase === 'alarm' && v.drawnBy === v.seat && !SPECTATE && wait0 <= 0;
    tapeEl.hidden = !showTape;
    if (showTape) {
      $('[data-tape-n]', tapeEl).textContent = v.alarms;
      $('[data-tape-limit]', tapeEl).textContent = v.alarmLimit;
      lockButtons(tapeEl, sentKey === key || !v.legal.length);
    }
  }
  function lockButtons(el, locked) {
    $$('[data-act]', el).forEach((b) => {
      if (!b.dataset.label) b.dataset.label = b.innerHTML;
      b.disabled = locked;
      b.classList.toggle('is-locked', locked);
      const lbl = locked ? '결정 완료' : b.dataset.label;
      if (b.innerHTML !== lbl) b.innerHTML = lbl;
    });
  }

  /* ═════════ 행동 보내기 ═════════ */
  function send(a, quiet) {
    if (SPECTATE || !cl || coachOpen) return false;
    if (!quiet) sfx('tick');
    return cl.act(a);
  }
  function gearAction(type) {
    const v = latest && latest.v;
    if (!v) return null;
    return v.legal.find((a) => a.t === 'gear' && a.target === undefined && v.me.gear[a.slot] && v.me.gear[a.slot].type === type) || null;
  }
  function quickChoose(useType, fallback) {
    if (!latest || sentKey === latest.key) return;
    const a = gearAction(useType) || fallback;
    sentKey = latest.key;
    renderQuick(latest.v);
    send(a);
  }
  function quickPass(fallback) {
    if (!latest || sentKey === latest.key) return;
    sentKey = latest.key;
    renderQuick(latest.v);
    send(fallback);
  }
  function legalHas(a) { return latest && latest.v.legal.some((x) => x.t === a.t && x.to === a.to); }

  let friskSlot = null;
  let friskTarget = null;
  /* 장비 사용 2단계: [장비 사용] → 도청기 카드 또는 몸수색 대상 버튼. 여는 순간 방장에게 시간 연장 요청(최소 8초) */
  function openGearMenu() {
    const v = latest.v;
    if (cl) cl.act({ t: '_menu' });
    const gi = (meta && meta.gearInfo) || CFG.gearInfo;
    const list = $('[data-gear-menu-list]', SCR.game);
    list.innerHTML = '';
    v.me.gear.forEach((g, slot) => {
      if (g.type !== 'tap' && g.type !== 'frisk') return;
      const ok = v.legal.some((a) => a.t === 'gear' && a.slot === slot);
      if (g.type === 'frisk' && ok) {
        [0, 1, 2].filter((i) => i !== v.seat).forEach((i) => {
          const t = document.createElement('button');
          t.className = 'frisk-target frisk-target--p' + i;
          t.dataset.useSlot = slot;
          t.dataset.useType = 'frisk';
          t.dataset.useTarget = i;
          t.innerHTML = '<div class="mask mask--p' + i + holes(v.act) + '"></div><span><span class="frisk-target__name">' + IC('frisk') + ' ' + esc(v.names[i]) +
            '</span><br><span class="frisk-target__info">몸수색 · 이번 막 주머니 ' + v.players[i].pocketNow + '장</span></span>';
          list.appendChild(t);
        });
        return;
      }
      const b = document.createElement('button');
      b.className = 'frisk-target' + (ok ? '' : ' is-empty');
      b.dataset.useSlot = slot;
      b.dataset.useType = g.type;
      b.disabled = !ok;
      b.innerHTML = '<span style="font-size:44px;line-height:1">' + GIC(g.type) + '</span><span><span class="frisk-target__name" style="color:var(--ink)">' + esc(gi[g.type].name) +
        '</span><br><span class="frisk-target__info">' + (g.used ? '사용함' : esc(gi[g.type].text) + ' · 나만') + '</span></span>';
      list.appendChild(b);
    });
    if (!list.children.length) list.innerHTML = '<div class="me__hint">여기서 쓰는 장비 없음</div>';
    $('[data-gear-menu]', SCR.game).hidden = false;
  }
  function openFrisk(slot) {
    const v = latest.v;
    friskSlot = slot;
    friskTarget = null;
    const list = $('[data-frisk-list]', SCR.game);
    list.innerHTML = '';
    [0, 1, 2].filter((i) => i !== v.seat).forEach((i) => {
      const b = document.createElement('button');
      b.className = 'frisk-target frisk-target--p' + i;
      b.dataset.friskTarget = i;
      b.innerHTML = '<div class="mask mask--p' + i + holes(v.act) + '"></div><span><span class="frisk-target__name">' + esc(v.names[i]) + '</span><br><span class="frisk-target__info">이번 막 주머니 ' + v.players[i].pocketNow + '장</span></span>';
      list.appendChild(b);
    });
    $('[data-act="frisk-go"]', SCR.game).disabled = true;
    $('[data-frisk]', SCR.game).hidden = false;
  }

  document.addEventListener('click', (e) => {
    const tgt = e.target.closest('[data-frisk-target]');
    if (tgt) {
      friskTarget = +tgt.dataset.friskTarget;
      $$('[data-frisk-target]', SCR.game).forEach((x) => x.classList.toggle('is-sel', x === tgt));
      $('[data-act="frisk-go"]', SCR.game).disabled = false;
      sfx('tick');
      return;
    }
    const use = e.target.closest('[data-use-slot]');
    if (use && !use.disabled) {
      $('[data-gear-menu]', SCR.game).hidden = true;
      const slot = +use.dataset.useSlot;
      if (use.dataset.useTarget != null) send({ t: 'gear', slot: slot, target: +use.dataset.useTarget });
      else if (use.dataset.useType === 'frisk') openFrisk(slot);
      else send({ t: 'gear', slot: slot });
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    act(b.dataset.act, b);
  });

  const COACH_LOCKED = ['draw', 'escape', 'bag', 'pocket', 'hold-use', 'hold-pass', 'tape-use', 'tape-accept', 'gear-menu', 'frisk-go', 'pick-share', 'pick-take', 'confirm'];
  function act(k, el) {
    const v = latest && latest.v;
    if (coachOpen && COACH_LOCKED.indexOf(k) >= 0) return;
    switch (k) {
      case 'create': doCreate(); break;
      case 'join': doJoin(); break;
      case 'draw': if (legalHas({ t: 'draw' })) send({ t: 'draw' }); break;
      case 'escape': if (legalHas({ t: 'escape' })) send({ t: 'escape' }); break;
      case 'bag': if (legalHas({ t: 'place', to: 'bag' })) send({ t: 'place', to: 'bag' }, true); break;
      case 'pocket':
        if (legalHas({ t: 'place', to: 'pocket' })) send({ t: 'place', to: 'pocket' }, true);
        else sfx('boo');
        break;
      case 'hold-use': quickChoose('hold', { t: 'pass' }); break;
      case 'hold-pass': quickPass({ t: 'pass' }); break;
      case 'tape-use': quickChoose('tape', { t: 'accept' }); break;
      case 'tape-accept': quickPass({ t: 'accept' }); break;
      case 'gear-menu': if (v) openGearMenu(); break;
      case 'gear-cancel': $('[data-gear-menu]', SCR.game).hidden = true; break;
      case 'frisk-cancel': $('[data-frisk]', SCR.game).hidden = true; break;
      case 'frisk-go':
        if (friskTarget != null && friskSlot != null) {
          $('[data-frisk]', SCR.game).hidden = true;
          send({ t: 'gear', slot: friskSlot, target: friskTarget });
        }
        break;
      case 'pick-share': setHand('share'); break;
      case 'pick-take': setHand('take'); break;
      case 'confirm': confirmVote(); break;
      case 'again': if (solo) soloAgain(); else playAgain(); break;
      default:
        if (soloAct(k, el)) break;
        break;
      case 'leave': if (solo) { soloLeave(); break; }
        clearSession();
        try { if (net && net.role) net.leave(); } catch (err) { /* 무시 */ }
        setTimeout(() => { location.href = location.pathname; }, 150);
        break;
      case 'to-title':
        clearSession();
        try { if (net && net.role) net.leave(); } catch (err) { /* 무시 */ }
        setTimeout(() => { location.href = location.pathname; }, 150);
        break;
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT')) return;
    if (e.key === 'Escape') { if (!sheet.hidden) closeRules(); return; }
    if (coachOpen) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sfx('tick'); coachClose(false); }
      return;
    }
    if (!latest || SPECTATE) return;
    const key = e.key.toLowerCase();
    if (cur === 'game' && (key === 'f' || key === 'g')) { doReact(key === 'f' ? 'fire' : 'stop'); return; }
    if (cur === 'game') {
      const holdOpen = !$('[data-hold]', SCR.game).hidden && $('[data-hold-buttons]', SCR.game).style.display !== 'none';
      const tapeOpen = !$('[data-tape]', SCR.game).hidden;
      if (holdOpen) { if (key === 'h') act('hold-use'); if (key === 'p') act('hold-pass'); return; }
      if (tapeOpen) { if (key === 't') act('tape-use'); if (key === 'a') act('tape-accept'); return; }
      if (key === 'd') act('draw');
      if (key === 'e') act('escape');
      if (key === 'b') act('bag');
      if (key === 'p') act('pocket');
    } else if (cur === 'vote') {
      if (e.key === '1') setHand('share');
      if (e.key === '2') setHand('take');
      if (e.key === 'Enter') confirmVote();
    }
  });

  /* ═════════ S4 탈출 투표 ═════════ */
  function voteReason(v) {
    for (let i = v.log.length - 1; i >= 0; i--) if (v.log[i].type === 'voteStart') return v.log[i].reason;
    return 'escape';
  }
  function escaperOf(v) {
    for (let i = v.log.length - 1; i >= 0; i--) if (v.log[i].type === 'escape') return v.log[i].seat;
    return null;
  }
  function setHand(h) {
    const v = latest && latest.v;
    if (!v || v.phase !== 'vote' || v.me.vote || voteSentAct === v.act || SPECTATE || coachOpen) return;
    myHand = h;
    handPicked = true;
    const hd = $('[data-my-hand]', SCR.vote);
    hd.innerHTML = IC(h);
    hd.dataset.h = h;
    /* 비밀 유지: 두 버튼에 똑같은 눌림 반짝임, 누른 버튼에 남는 표시 없음 */
    $$('.pick-hand__btn', SCR.vote).forEach((b) => { restart(b, 'fx-press'); b.blur(); });
    $('[data-vote-note]', SCR.vote).textContent = '골랐음 · 누르고 있는 동안 내 손 보기';
    sfx('tick');
  }
  function confirmVote() {
    const v = latest && latest.v;
    if (!v || v.phase !== 'vote' || v.me.vote || voteSentAct === v.act || SPECTATE || coachOpen) return;
    voteSentAct = v.act;
    send({ t: 'vote', v: myHand });
    renderVote(v);
  }
  let handAct = null;
  let handPicked = false;
  function renderVote(v) {
    const scr = SCR.vote;
    if (handAct !== gameNo + ':' + v.act) { handAct = gameNo + ':' + v.act; myHand = 'share'; handPicked = false; }
    const reason = voteReason(v);
    const keep = (meta && meta.policeBagKeep != null) ? meta.policeBagKeep : CFG.policeBagKeep;
    const base = v.bagValue * v.mult * (reason === 'police' ? keep : 1);
    const reasonText = { escape: (escaperOf(v) != null ? nameOf(escaperOf(v)) + ' 탈출 선언' : '탈출 선언'), police: '경찰 뒤 남은 가방', deckout: '카드 소진', idle: '무응답 3번' }[reason] || '';
    $('[data-vote-act]', scr).innerHTML = '탈출 차 <small>막 ' + (v.act + 1) + ' · ' + esc(reasonText) + '</small>';
    $('[data-vote-formula]', scr).textContent = '가방 ' + fmt(v.bagValue) + ' × ' + v.mult + (reason === 'police' ? ' × ' + keep + ' (경찰)' : '');
    $('[data-vote-bag]', scr).innerHTML = IC('money') + '<span>' + fmt(base) + '</span>';
    $('[data-riders]', scr).innerHTML = [0, 1, 2].map((i) => {
      const done = v.players[i].voted;
      const off = !seatConnected(i);
      return '<div class="rider"><span class="rider__status' + (done ? ' is-done' : (off ? ' is-off' : '')) + '">' + (done ? IC('thumb') + ' 결정' : (off ? IC('offline') + ' 자동' : '고민 중')) + '</span>' +
        '<div class="mask mask--p' + i + ' mask--lg' + holes(v.act) + '"></div></div>';
    }).join('');
    const pt = payTableNow();
    const cells = ['', '아무도 안 챙김', '1명 챙김', '2명 챙김'].map((t, k) => k ? '<div class="share-grid__head">' + t + '</div>' : '<div></div>').join('') +
      '<div class="share-grid__rowhead">' + IC('share') + ' 나눔</div>' +
      [0, 1, 2].map((k) => '<div class="share-grid__cell" title="' + pt[k].share + '">' + fmt(r10(base * pt[k].share)) + '<small>' + ['의리 만세', '당함', '착하게 살자'][k] + '</small></div>').join('') +
      '<div class="share-grid__rowhead">' + IC('take') + ' 챙김</div>' +
      [0, 1, 2].map((k) => '<div class="share-grid__cell" title="' + pt[k + 1].take + '">' + fmt(r10(base * pt[k + 1].take)) + '<small>' + ['외로운 배신자', '줄다리기', pt[3].losePockets ? '전원 배신 · 주머니 몰수' : '전원 배신'][k] + '</small></div>').join('');
    $('[data-share-grid]', scr).innerHTML = cells;
    const locked = SPECTATE || !!v.me.vote || voteSentAct === v.act;
    $$('[data-act]', scr).forEach((b) => {
      b.disabled = locked;
      b.classList.toggle('is-locked', locked);
      if (b.dataset.act !== 'confirm') return;
      if (!b.dataset.label) b.dataset.label = b.innerHTML;
      const lbl = locked ? '결정 완료' : b.dataset.label;
      if (b.innerHTML !== lbl) b.innerHTML = lbl;
    });
    const hd = $('[data-my-hand]', scr);
    if (!locked && hd.dataset.h !== myHand) { hd.dataset.h = myHand; hd.innerHTML = IC(myHand); }
    $('[data-my-hand]', scr).className = 'hand hand--p' + v.seat;
    $('[data-vote-note]', scr).textContent = SPECTATE ? '관전' : (locked ? '결정 완료 · 다른 둘 대기' : (handPicked ? '골랐음 · 누르고 있는 동안 내 손 보기' : '아직 안 고름 · 시간 끝나면 자동 나눔'));
  }

  /* ═════════ S5 막 결과 · 경찰 ═════════ */
  function resetResult(v, total) {
    const res = SCR.result;
    $$('.banner, .coin, .heart, .sweat, .halo, .split__calc', res).forEach((b) => b.remove());
    res.classList.remove('fx-alarm-3', 'fx-shake');
    $$('[data-hand]', res).forEach((h) => { h.classList.add('is-hidden'); h.classList.remove('is-take'); });
    $('[data-hands]', res).classList.remove('is-hidden');
    $('[data-names]', res).classList.remove('is-hidden');
    $('[data-names]', res).innerHTML = [0, 1, 2].map((i) => '<span style="color:var(--p' + i + ')">' + esc(v.names[i]) + (i === v.seat && !SPECTATE ? meTag(v.names[i]) : '') + '</span>').join('');
    $$('[data-bar]', res).forEach((b) => { b.style.transition = 'none'; b.style.width = '0'; });
    $$('[data-gain]', res).forEach((g) => { g.textContent = '+0'; });
    $$('[data-split-name]', res).forEach((n) => { const i = +n.dataset.splitName; n.textContent = v.names[i] + (i === v.seat && !SPECTATE ? meTag(v.names[i]) : ''); });
    $$('[data-mask]', res).forEach((m) => { m.className = 'mask' + holes(v.act); });
    $$('[data-note]', res).forEach((n) => { n.textContent = '-'; });
    const sack = $('[data-res-sack]', res);
    sack.className = 'result__bag';
    sack.style.transition = 'none'; sack.style.transform = '';
    void sack.offsetWidth; sack.style.transition = '';
    $('[data-res-sack-total]', res).textContent = fmt(total);
    $('[data-res-tractor]', res).className = 'result__tractor';
    const cop = $('[data-cop]', res);
    cop.style.transition = 'none'; cop.style.left = '1300px';
    $('[data-res-bag]', res).textContent = fmt(total);
    $('[data-res-act]', res).textContent = '막 ' + (v.act + 1) + ' 결과';
  }
  function countUp(el, to, ms) {
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      el.textContent = '+' + fmt(to * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    setTimeout(() => { el.textContent = '+' + fmt(to); }, ms + 60);
  }
  async function coinFlight(pays, from) {
    const res = SCR.result;
    const mx = Math.max(1, Math.max.apply(null, pays));
    const jobs = [0];
    pays.forEach((p, i) => {
      const n = Math.max(2, Math.round((p / mx) * 8));
      const card = $('.split--p' + i, res);
      const end = centerIn(res, $('[data-gain="' + i + '"]', res));
      for (let k = 0; k < n; k++) {
        const c = document.createElement('div');
        c.className = 'coin';
        c.style.left = (from.x - 13) + 'px';
        c.style.top = (from.y - 13) + 'px';
        res.appendChild(c);
        const dx = end.x - from.x + (Math.random() * 40 - 20);
        const dy = end.y - from.y;
        const lift = -80 - Math.random() * 80;
        const a = c.animate([
          { transform: 'translate(0,0) scale(.6)', opacity: 0 },
          { transform: 'translate(' + dx * 0.45 + 'px,' + (dy * 0.2 + lift) + 'px) scale(1)', opacity: 1, offset: 0.45 },
          { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(.7)', opacity: 1 }
        ], { duration: 620, delay: k * 45 + i * 30, easing: 'cubic-bezier(.3,.6,.4,1)', fill: 'both' });
        const endAt = 620 + k * 45 + i * 30;
        jobs.push(endAt);
        setTimeout(() => { a.cancel(); c.remove(); restart(card, 'fx-bounce'); }, endAt);
      }
    });
    sfx('coin', null, 'small');
    setTimeout(() => sfx('coin', null, 'small'), 300);
    return wait(Math.max.apply(null, jobs) + 40);
  }
  function fillBars(pays) {
    const res = SCR.result;
    const mx = Math.max(1, Math.max.apply(null, pays));
    $$('[data-bar]', res).forEach((b) => {
      const i = +b.dataset.bar;
      b.style.transition = '';
      void b.offsetWidth;
      b.style.width = Math.round(pays[i] / mx * 100) + '%';
    });
    $$('[data-gain]', res).forEach((g) => countUp(g, pays[+g.dataset.gain], 700));
  }
  async function countdown(screen, at) {
    const ov = $('[data-overlay]', screen);
    const cd = $('.countdown', ov);
    await wait(at - 1200 - Date.now());
    ov.classList.add('is-on');
    sfx('drum', null, 'big');
    for (let k = 0; k < 3; k++) {
      cd.textContent = String(3 - k);
      restart(cd, 'fx-pop');
      await wait(at - 1200 + (k + 1) * 400 - Date.now());
    }
    ov.classList.remove('is-on');
  }
  async function copRide(collectText) {
    const res = SCR.result;
    const cop = $('[data-cop]', res);
    cop.style.transition = 'left 1.2s linear';
    cop.style.left = '520px';
    sfx('bell', 0, 'big'); sfx('bell', 0.35, 'big');
    await wait(1250);
    if (collectText) $('[data-res-bag]', res).textContent = collectText;
    await wait(700);
    cop.style.transition = 'left 1.4s linear';
    cop.style.left = '-460px';
    sfx('bell', 0, 'big');
  }
  /* 결과 칸 아래 계산 한 줄: 가방 × 비율 = 받은 금액 (보너스·몰수 표시) */
  function pct(x) { return (Math.round(x * 1000) / 10).toString() + '%'; }
  function calcLines(e) {
    const keep = (meta && meta.policeBagKeep != null) ? meta.policeBagKeep : CFG.policeBagKeep;
    const base = e.bag * e.mult * (e.police ? keep : 1);
    const pt = payTableNow();
    const row = pt[e.takers];
    [0, 1, 2].forEach((i) => {
      const sp = $('.split--p' + i, SCR.result);
      if (!sp) return;
      let c = $('.split__calc', sp);
      if (!c) { c = document.createElement('div'); sp.appendChild(c); }
      const frac = e.votes[i] === 'take' ? row.take : row.share;
      let cls = 'split__calc';
      let tail = '';
      if (e.takers === 0) { cls += ' split__calc--bonus'; tail = ' · +' + Math.round((row.share * 3 - 1) * 100) + '% 의리 보너스'; }
      if (row.losePockets) { cls += ' split__calc--lost'; tail = ' · 주머니 몰수'; }
      c.className = cls;
      c.innerHTML = '가방 <b>' + fmt(base) + '</b> × ' + pct(frac) + ' = <b>' + fmt(e.pays[i]) + '</b>' + tail;
    });
  }
  function notesFrom(evs, v, policed) {
    const pk = evs.find((x) => x.type === 'pocketsKept' || x.type === 'pocketsLost');
    [0, 1, 2].forEach((i) => {
      const n = $('[data-note="' + i + '"]', SCR.result);
      if (policed) { n.textContent = '주머니 몰수(경찰)'; return; }
      if (!pk) { n.textContent = '-'; return; }
      const cnt = pk.counts[i];
      const vals = pk.secret && pk.secret.values ? pk.secret.values[i] : null;
      if (!cnt) n.textContent = '주머니 없음';
      else if (pk.type === 'pocketsLost') n.textContent = '주머니 ' + cnt + '장 몰수';
      else n.textContent = '주머니 ' + (vals ? vals.map(fmt).join(', ') : cnt + '장 (?)') + ' 확정';
    });
  }
  async function playReveal(e, evs) {
    const v = latest.v;
    const res = SCR.result;
    const keep = (meta && meta.policeBagKeep != null) ? meta.policeBagKeep : CFG.policeBagKeep;
    const total = e.bag * e.mult * (e.police ? keep : 1);
    show('result');
    resetResult(Object.assign({}, v, { act: e.act }), total);
    const at = e.atLocal || Date.now() + 1200;
    await countdown(res, at);
    $$('[data-hand]', res).forEach((h) => {
      const i = +h.dataset.hand;
      h.innerHTML = IC(e.votes[i] === 'share' ? 'share' : 'take');
      h.classList.toggle('is-take', e.votes[i] === 'take');
      h.classList.remove('is-hidden');
    });
    sfx('slam', null, 'big');
    await wait(180);
    restart(res, 'fx-shake');
    await wait(420);
    const kind = e.takers;
    banner(res, ENDNAME[kind], kind === 0 ? 'ok' : (kind === 3 ? 'alarm' : ''));
    chordForResult(kind);
    await wait(700);
    const sack = $('[data-res-sack]', res);
    notesFrom(evs, v, e.police);
    calcLines(e);
    coachTry(7);
    if (kind === 1) {
      const taker = e.votes.indexOf('take');
      const tp = centerIn(res, $('[data-hand="' + taker + '"]', res));
      const sp = centerIn(res, $('.bag__sack', sack));
      sack.style.transform = 'translateX(calc(-50% + ' + (tp.x - sp.x) * 0.8 + 'px)) rotate(14deg)';
      e.votes.forEach((h, i) => {
        if (h !== 'share') return;
        const s = document.createElement('div');
        s.className = 'sweat'; s.innerHTML = IC('drop');
        $('[data-hand="' + i + '"]', res).appendChild(s);
      });
      await wait(650);
      const from = centerIn(res, $('.bag__sack', sack));
      sack.classList.add('is-gone');
      fillBars(e.pays);
      await coinFlight(e.pays, from);
    } else if (kind === 2) {
      sack.classList.add('fx-tug');
      await wait(1100);
      sack.classList.remove('fx-tug');
      const from = centerIn(res, $('.bag__sack', sack));
      sack.classList.add('is-gone');
      sfx('slam', null, 'big');
      fillBars(e.pays);
      await coinFlight(e.pays, from);
      const honest = e.votes.indexOf('share');
      const halo = document.createElement('div');
      halo.className = 'halo';
      $('[data-hand="' + honest + '"]', res).appendChild(halo);
      banner(res, '착하게 살자', 'ok', 0).style.top = '470px';
    } else if (kind === 0) {
      const from = centerIn(res, $('.bag__sack', sack));
      sack.classList.add('is-gone');
      fillBars(e.pays);
      await coinFlight(e.pays, from);
      const tr = $('[data-res-tractor]', res);
      tr.classList.add('is-on');
      $$('[data-hand]', res).forEach((h, i) => {
        const p = centerIn(res, h);
        for (let k = 0; k < 3; k++) {
          const ht = document.createElement('div');
          ht.className = 'heart'; ht.innerHTML = IC('heart');
          ht.style.color = 'var(--p' + i + ')';
          ht.style.left = (p.x - 36 + k * 16) + 'px';
          ht.style.top = (p.y - 110) + 'px';
          ht.style.animationDelay = (k * 0.18) + 's';
          res.appendChild(ht);
        }
      });
      sfx('tractor', null, 'big');
      await wait(500);
      tr.classList.add('is-drive');
    } else {
      sack.classList.add('fx-tug');
      const tr = $('[data-res-tractor]', res);
      await wait(600);
      sack.classList.remove('fx-tug');
      const from = centerIn(res, $('.bag__sack', sack));
      sack.classList.add('is-gone');
      tr.classList.add('is-on', 'is-stall');
      sfx('cough', null, 'big');
      fillBars(e.pays);
      await coinFlight(e.pays, from);
      await copRide(null);
    }
    /* 공개 뒤 입력이 열리는 시각까지 결과 화면 유지 */
    await wait(latest.openAt - 150 - Date.now());
  }
  async function playPolice(e) {
    const v = latest.v;
    const res = SCR.result;
    const total = e.bag * e.mult;
    show('result');
    resetResult(Object.assign({}, v, { act: e.act }), total);
    $('[data-hands]', res).classList.add('is-hidden');
    $('[data-names]', res).classList.add('is-hidden');
    await wait((e.atLocal || Date.now()) - Date.now());
    res.classList.add('fx-alarm-3');
    sfx('siren', null, 'big');
    await wait(700);
    const left = total * e.keep;
    const ride = copRide(fmt(left) + ' (반 몰수)');
    await wait(1300);
    $('[data-res-sack-total]', res).textContent = fmt(left);
    $('[data-res-sack]', res).animate([{ transform: 'translateX(-50%) scale(1)' }, { transform: 'translateX(-50%) scale(.75)' }], { duration: 300, fill: 'forwards' });
    await ride;
    await wait(400);
    res.classList.remove('fx-alarm-3');
    banner(res, '경찰 출동', 'cop');
    chordForResult('cop');
    $$('[data-note]', res).forEach((n) => { n.textContent = '주머니 몰수'; });
    $$('[data-gain]', res).forEach((g) => { g.textContent = e.vote ? '투표 대기' : '+0'; });
    if (e.vote) banner(res, '남은 가방 ' + fmt(left) + ' · 탈출 투표로', null, 0).style.top = '290px';
    await wait(latest.openAt - 150 - Date.now());
  }

  /* ═════════ S6 복기 ═════════ */
  const PODIUM_LEFT = { 1: 470, 2: 130, 3: 810 };
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  function recapTotals(v) {
    const pub = [0, 0, 0];
    v.hist.forEach((h) => h.pays.forEach((p, i) => { pub[i] += p; }));
    const all = v.over.vault.slice();
    return { pub, pocket: all.map((a, i) => a - pub[i]), all };
  }
  function ranksOf(v, arr) {
    const win = v.over.winners;
    const order = [0, 1, 2].sort((a, b) => (arr[b] - arr[a]) || ((win.includes(b) ? 1 : 0) - (win.includes(a) ? 1 : 0)));
    const r = [0, 0, 0];
    order.forEach((s, k) => { r[s] = k + 1; });
    return r;
  }
  function maxLoot(h) { const all = (h.bagCards || []).concat([].concat.apply([], h.pocketVals)); return all.length ? Math.max.apply(null, all) : null; }
  /* 셋 다 나눔 막의 의리 보너스(분배 합이 가방보다 큰 이유) */
  function bonusText(h) {
    if (!h.votes || h.votes.some((x) => x === 'take')) return '';
    const keep = (meta && meta.policeBagKeep != null) ? meta.policeBagKeep : CFG.policeBagKeep;
    const base = h.bag * h.mult * (h.end === 'police' ? keep : 1);
    const extra = sum(h.pays) - base;
    return extra > 0 ? ' <small>(보너스 +' + fmt(extra) + ')</small>' : '';
  }
  function recapBadges(v, t) {
    const out = [];
    const shares = [0, 1, 2].map((i) => v.hist.filter((h) => h.votes && h.votes[i] === 'share').length);
    const sBest = Math.max.apply(null, shares);
    if (sBest > 0) shares.forEach((n, i) => { if (n === sBest) out.push({ seat: i, name: '의리왕', why: '나눔 ' + n + '번' }); });
    const pBest = Math.max.apply(null, t.pocket);
    t.pocket.forEach((p, i) => { if (p === pBest && p > 0) out.push({ seat: i, name: '주머니왕', why: '주머니 ' + fmt(p) }); });
    const dk = {};
    (v.over.badges || []).filter((b) => b.type === 'didntKnow').forEach((b) => { dk[b.seat] = (dk[b.seat] || 0) + 1; });
    Object.keys(dk).forEach((s) => out.push({ seat: +s, name: '아 진짜 몰랐어~', why: '최고액 주머니 ' + dk[s] + '번' }));
    v.hist.forEach((h) => {
      if (h.votes && h.votes.filter((x) => x === 'take').length === 2) out.push({ seat: h.votes.indexOf('share'), name: '착하게 살자', why: '막 ' + (h.act + 1) });
    });
    return out;
  }
  function renderRecap(v, revealed) {
    const scr = SCR.recap;
    const t = recapTotals(v);
    const shown = revealed ? t.all : t.pub;
    const rk = ranksOf(v, shown);
    const liars = new Set((v.over.badges || []).filter((b) => b.type === 'didntKnow').map((b) => b.seat));
    $('[data-recap-sub]', scr).textContent = v.acts + '막 복기';
    $('[data-recap-info]', scr).textContent = '배율 ×' + v.mults.join(' / ') + (v.over.by === 'joint' ? ' · 공동 승리' : (v.over.by === 'lastShare' ? ' · 동점: 마지막 막 나눔 우선' : (v.over.by === 'lostCards' ? ' · 동점: 몰수 적은 쪽' : '')));
    const pod = $('[data-podium]', scr);
    pod.innerHTML = '';
    [0, 1, 2].forEach((i) => {
      const el = document.createElement('div');
      el.className = 'podium podium--p' + i + (revealed && v.over.winners.includes(i) ? ' is-winner' : '');
      el.dataset.seat = i;
      el.style.left = PODIUM_LEFT[rk[i]] + 'px';
      el.innerHTML = '<div class="podium__who"><div class="mask-wrap"><div class="mask mask--p' + i + ' holes-3"></div>' +
        (revealed && liars.has(i) ? '<span class="nose" title="아 진짜 몰랐어~"></span>' : '') + '</div><div>' +
        '<div class="podium__name">' + esc(v.names[i]) + (i === v.seat && !SPECTATE ? meTag(v.names[i]) : '') + '</div>' +
        '<div class="podium__money" data-pod-money="' + i + '">' + fmt(shown[i]) + '</div>' +
        '<div class="podium__split" data-pod-split="' + i + '">공개분 ' + fmt(t.pub[i]) + (revealed ? ' + 주머니 ' + fmt(t.pocket[i]) : ' + 주머니 ?') + '</div>' +
        '</div></div><div class="podium__block" data-rank="' + rk[i] + '">' + rk[i] + '</div>';
      pod.appendChild(el);
    });
    const tl = $('[data-timeline]', scr);
    tl.innerHTML = '';
    v.hist.forEach((h) => {
      const takers = h.votes ? h.votes.filter((x) => x === 'take').length : -1;
      const mx = maxLoot(h);
      const endLabel = h.end === 'police'
        ? '<span class="act-card__end act-card__end--cop">경찰 출동' + (takers >= 0 ? ' · ' + ENDNAME[takers] : '') + '</span>'
        : '<span class="act-card__end">' + (takers >= 0 ? ENDNAME[takers] : '') + '</span>';
      let rows = '';
      [0, 1, 2].forEach((i) => {
        const hand = h.votes ? IC(h.votes[i] === 'share' ? 'share' : 'take') : IC('cop');
        const pv = h.pocketVals[i] || [];
        let chip = '<span></span>';
        if (pv.length) {
          chip = revealed
            ? pv.map((x) => '<span class="chip' + (h.pocketKept ? '' : ' chip--lost') + (x === mx ? ' is-max' : '') + ' is-reveal">' + fmt(x) + '</span>').join('')
            : '<span class="chip chip--back">?</span>';
        }
        rows += '<div class="act-row"><span class="act-row__dot" style="background:var(--p' + i + ')"></span><span class="act-row__hand">' + hand + '</span>' +
          '<span class="act-row__pay">+' + fmt(h.pays[i]) + '</span>' + chip + '</div>';
      });
      const card = document.createElement('div');
      card.className = 'act-card';
      card.innerHTML = '<div class="act-card__head"><span class="act-card__title">막 ' + (h.act + 1) + '</span><span class="act-card__mult">가방 ' + fmt(h.bag) + ' ×' + h.mult + vaultTypeText(h.vaultType).split(' · ').slice(0, 2).join(' · ') + '</span></div>' +
        endLabel + rows + '<div class="act-card__foot"><span>분배 <b>' + fmt(sum(h.pays)) + '</b>' + bonusText(h) + '</span><span>주머니 ' +
        h.pocketVals.reduce((n, p) => n + p.length, 0) + '장 · ' + (h.pocketKept ? '확정' : '몰수') + '</span></div>';
      tl.appendChild(card);
    });
    const bd = $('[data-badges]', scr);
    bd.innerHTML = '';
    if (revealed) {
      /* 같은 사람·같은 배지는 하나로 합치고 ×n */
      const merged = [];
      recapBadges(v, t).forEach((b) => {
        const m = merged.find((x) => x.seat === b.seat && x.name === b.name);
        if (m) { m.n++; m.why += ', ' + b.why; } else merged.push(Object.assign({ n: 1 }, b));
      });
      merged.forEach((b) => {
        const el = document.createElement('span');
        el.className = 'badge badge--p' + b.seat;
        el.innerHTML = '<span class="badge__dot"></span>' + esc(b.name) + (b.n > 1 ? '<span class="badge__count">×' + b.n + '</span>' : '') +
          ' <small>' + esc(v.names[b.seat]) + ' · ' + esc(b.why) + '</small>';
        bd.appendChild(el);
      });
    } else bd.innerHTML = '<span class="me__hint">주머니 공개 대기</span>';
    const again = $('[data-act="again"]', scr);
    const canAgain = LOCAL || !!localG || (net && net.role === 'host');
    again.disabled = !canAgain;
    again.textContent = canAgain ? '다시 하기' : '방장 대기';
    const leave = $('[data-act="leave"]', scr);
    if (solo) {
      again.textContent = solo.kind === 'campaign' ? '결과 · 별' : '다시';
      leave.textContent = solo.kind === 'campaign' ? '지도로' : '메뉴';
    } else leave.textContent = '방 나가기';
    renderReactSummary(v);
  }
  async function showRecap(v) {
    show('recap');
    if (recapShownFor === gameNo) return;
    recapShownFor = gameNo;
    const my = gameNo;
    soloRecordResult(v);
    renderRecap(v, false);
    await wait(900);
    if (my !== gameNo) return;
    sfx('drum', null, 'big');
    await wait(1200);
    if (my !== gameNo) return;
    const t = recapTotals(v);
    $$('[data-pod-money]', SCR.recap).forEach((el) => {
      const i = +el.dataset.podMoney;
      const t0 = performance.now();
      const step = (now) => {
        const k = Math.min(1, (now - t0) / 900);
        el.textContent = fmt(t.pub[i] + (t.all[i] - t.pub[i]) * k);
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
      $('[data-pod-split="' + i + '"]', SCR.recap).textContent = '공개분 ' + fmt(t.pub[i]) + ' + 주머니 ' + fmt(t.pocket[i]);
    });
    sfx('coin', null, 'small');
    await wait(950);
    if (my !== gameNo) return;
    const rk = ranksOf(v, t.all);
    $$('.podium', SCR.recap).forEach((el) => {
      const i = +el.dataset.seat;
      el.style.left = PODIUM_LEFT[rk[i]] + 'px';
      const blk = $('.podium__block', el);
      blk.dataset.rank = rk[i];
      blk.textContent = rk[i];
    });
    sfx('slam', null, 'big');
    await wait(800);
    if (my !== gameNo) return;
    renderRecap(v, true);
    chordForResult(0);
  }
  function playAgain() {
    if (LOCAL && localG) { localG.host.start(); return; }
    if (hostCtl) hostCtl.start();
    else toast('방장만 다시 하기');
  }

  /* ═════════ 혼자 하기 · 캠페인 · NPC (09 명세, 아트 05 14절) ═════════ */
  const NPCM = window.TrioNPC;
  const CAMP = window.TrioCampaign;
  const NPC_ANIMAL = { teolbo: 'bear', kongal: 'squirrel', yeosi: 'fox', dolsoe: 'boar', bueong: 'owl' };
  const NPC_PROP = { teolbo: 'honey', kongal: 'acorn', yeosi: 'flower', dolsoe: 'dice', bueong: 'gradcap' };
  /* 동물은 얼굴 그림(npcHTML)이 보여 주므로 성격만 */
  const NPC_KIND = { teolbo: '의리파', kongal: '겁쟁이', yeosi: '여우', dolsoe: '도박꾼', bueong: '계산꾼' };
  const NPC_LINE = { teolbo: '배신은 용서 못 함 · 당하면 꼭 갚음', kongal: '경보 소리에 제일 먼저 도망', yeosi: '큰돈 앞에서 손이 미끄러짐', dolsoe: '투표는 동전 던지기', bueong: '모든 것을 확률로 계산' };
  const NPC_QUOTE = { teolbo: '"곰은 거짓말 안 해."', kongal: '"심장 떨어져…"', yeosi: '"난 언제나 의리지♡"', dolsoe: '"가즈아!"', bueong: '"확률대로일세."' };
  /* 말버릇 힌트: 쉬움(정확도 100%)은 답 그대로, 보통부터 반만(09 4-2) */
  const HINT_FULL = { teolbo: '챙길 땐 말이 없음', kongal: '챙길 생각이면 말끝이 "…"', yeosi: '거짓말하면 말끝에 "~"', dolsoe: '본인도 모름', bueong: '숫자는 늘 사실' };
  const UNLOCK_ALL = Q.get('unlock') === 'all';
  const PIN_POS = [[17.5, 78], [44, 63], [65, 42], [85, 22], [55, 18], [27, 28]];
  let solo = null;
  let pendingSolo = null;
  let seatNpc = {};
  let soloSave = null;
  let freePick = ['teolbo', 'kongal'];
  let freeAcc = 0.85;
  let reactedKey = null;
  let reactLog = [];
  let soloResult = null;
  const faces = {};
  const floating = {};

  function npcHTML(id, sz, seat, face) {
    const k = NPC_ANIMAL[id] || 'bear';
    return '<div class="npc npc--' + k + (seat != null ? ' npc--p' + seat : '') + (face ? ' is-' + face : '') + '" style="--sz:' + sz + 'px">' +
      '<div class="npc__face"><div class="npc__band"><i class="npc__eye"></i><i class="npc__eye"></i></div>' +
      '<div class="npc__snout"><i class="npc__mouth"></i></div></div>' +
      '<span class="npc__prop">' + (NPC_PROP[id] ? IC(NPC_PROP[id]) : '') + '</span><span class="npc__sweat">' + IC('drop') + '</span></div>';
  }
  function npcName(id) { return NPCM && NPCM.INFO[id] ? NPCM.INFO[id].name : id; }

  /* 표정: 득의·당황 2.5초 뒤 평소로 */
  function faceOf(seat) { const f = faces[seat]; return f && f.until > Date.now() ? f.face : ''; }
  function setFace(seat, face) {
    if (!seatNpc[seat]) return;
    faces[seat] = { face: face, until: Date.now() + 2500 };
    if (latest && cur === 'game') renderGame(latest.v);
    setTimeout(() => { if (latest && cur === 'game') renderGame(latest.v); }, 2600);
  }
  function npcFaceFx(e) {
    if (!solo) return;
    if (e.type === 'alarm' && seatNpc[e.seat]) setFace(e.seat, 'panic');
    if (e.type === 'hold' && seatNpc[e.escaper]) setFace(e.escaper, 'panic');
    if (e.type === 'police') Object.keys(seatNpc).forEach((s) => setFace(+s, 'panic'));
    if (e.type === 'reveal') {
      const takers = e.votes.filter((x) => x === 'take').length;
      const best = Math.max.apply(null, e.pays);
      Object.keys(seatNpc).forEach((k) => {
        const s2 = +k;
        const betrayed = e.votes[s2] === 'share' && takers > 0;
        if (betrayed) setFace(s2, 'panic');
        else if ((e.votes[s2] === 'take' && takers === 1) || e.pays[s2] === best) setFace(s2, 'smug');
      });
    }
  }

  /* 말풍선·반응 표시: 패널을 다시 그려도 살아 있게 따로 보관 */
  function panelOf(seat) {
    if (!latest) return null;
    const me = latest.v.seat;
    if (seat === me) return $('[data-me]', SCR.game);
    const k = [0, 1, 2].filter((i) => i !== me).indexOf(seat);
    return k < 0 ? null : $('[data-side="' + k + '"]', SCR.game);
  }
  function keepFloating(el, seat) {
    (floating[seat] || []).forEach((f) => { if (f.isConnected !== false && f.dataset.alive === '1' && f.parentNode !== el) el.appendChild(f); });
  }
  function addFloating(seat, node, ms) {
    const el = panelOf(seat);
    if (!el) return;
    node.dataset.alive = '1';
    (floating[seat] = floating[seat] || []).push(node);
    el.appendChild(node);
    setTimeout(() => { node.dataset.alive = '0'; node.remove(); floating[seat] = (floating[seat] || []).filter((x) => x !== node); }, ms);
  }
  function speech(seat, text) {
    if (!latest) return;
    const me = latest.v.seat;
    const el = panelOf(seat);
    if (!el) return;
    const dir = seat === me ? 'speech--up' : ([0, 1, 2].filter((i) => i !== me).indexOf(seat) === 0 ? 'speech--to-right' : 'speech--to-left');
    const olds = (floating[seat] || []).filter((x) => x.classList.contains('speech'));
    olds.forEach((o, i) => { if (olds.length - i > 1) { o.dataset.alive = '0'; o.remove(); } else o.classList.add('is-old'); });
    const b = document.createElement('div');
    b.className = 'speech ' + dir;
    b.textContent = text;
    addFloating(seat, b, 2660);
    setTimeout(() => b.classList.add('is-out'), 2400);
    if (solo && seatNpc[seat] === 'teolbo') coachTry(9);
  }
  function reactPop(seat, kind) {
    const p2 = document.createElement('div');
    p2.className = 'react-pop react-pop--' + kind;
    p2.innerHTML = kind === 'fire' ? IC('fire') + ' 한 장 더!' : IC('stop') + ' 그만!';
    addFloating(seat, p2, 1700);
  }
  function reactTick(target, kind) {
    const el = panelOf(target);
    const nm = el && $('.seat__name', el);
    if (!nm) return;
    const t = document.createElement('span');
    t.className = 'react-tick';
    t.innerHTML = IC(kind === 'fire' ? 'fire' : 'stop');
    nm.appendChild(t);
    setTimeout(() => t.remove(), 1600);
  }
  /* net 채팅으로 오는 말풍선(§say:)·반응(§react:종류:대상) — 규칙 효과 없음 */
  function onChatMsg(m) {
    if (!m || typeof m.text !== 'string' || !latest) return;
    const seat = latest.v.names.indexOf(m.name);
    if (seat < 0) return;
    if (m.text.indexOf('§say:') === 0) { speech(seat, m.text.slice(5)); return; }
    if (m.text.indexOf('§react:') === 0) {
      const parts = m.text.split(':');
      const kind = parts[1] === 'cheer' ? 'fire' : (parts[1] === 'stop' ? 'stop' : parts[1]);
      const target = +parts[2];
      reactPop(seat, kind);
      reactTick(target, kind);
      const lastSeq = latest.v.log.length ? latest.v.log[latest.v.log.length - 1].seq : 0;
      reactLog.push({ seat: seat, kind: kind, target: target, seq: lastSeq, act: latest.v.act, game: gameNo });
      sfx('tick', null, 'small');
      if (cur === 'game') renderGame(latest.v);
    }
  }
  function doReact(kind) {
    const v = latest && latest.v;
    if (!v || SPECTATE || coachOpen || v.phase !== 'turn' || v.turn === v.seat || reactedKey === latest.key) return;
    reactedKey = latest.key;
    const nt = cl && cl.net ? cl.net : net;
    if (nt) nt.chat('§react:' + (kind === 'fire' ? 'cheer' : 'stop') + ':' + v.turn);
    renderGame(v);
  }
  /* 로그에 반응 줄 섞기: 반응이 일어난 시점의 마지막 로그 뒤에 */
  function reactLines(v) {
    return reactLog.filter((r) => r.game === gameNo).map((r) => ({ seq: r.seq + 0.5, line: { dot: 'p' + r.seat, who: nameOf(r.seat), text: (r.kind === 'fire' ? '부추김' : '말림') + ' → ' + nameOf(r.target) } }));
  }
  function renderReactSummary(v) {
    const mine = reactLog.filter((r) => r.game === gameNo);
    if (!mine.length) return;
    const bd = $('[data-badges]', SCR.recap);
    const counts = [0, 1, 2].map((i) => ({ fire: mine.filter((r) => r.seat === i && r.kind === 'fire').length, stop: mine.filter((r) => r.seat === i && r.kind === 'stop').length }));
    let afterAlarm = 0;
    mine.filter((r) => r.kind === 'fire').forEach((r) => {
      const nx = v.log.find((e) => e.seq > r.seq && e.seat === r.target && (e.type === 'alarm' || e.type === 'draw' || e.type === 'escape'));
      if (nx && nx.type === 'alarm') afterAlarm++;
    });
    const el = document.createElement('span');
    el.className = 'me__hint';
    el.textContent = '반응 · ' + [0, 1, 2].filter((i) => counts[i].fire + counts[i].stop).map((i) => v.names[i] + ' 부추김 ' + counts[i].fire + ' · 말림 ' + counts[i].stop).join(' · ') + (afterAlarm ? ' · 부추긴 뒤 경보 ' + afterAlarm + '번' : '');
    bd.appendChild(el);
  }

  /* ---------- 혼자 하기 첫 화면 ---------- */
  function renderSolo() {
    soloSave = CAMP.load();
    const un = CAMP.unlocked(soloSave, UNLOCK_ALL);
    const scr = SCR.solo;
    $('[data-star-total]', scr).innerHTML = '<i class="star is-on"></i> ' + CAMP.starTotal(soloSave) + '/9 <small>도시 금고 별</small>';
    const pins = $('[data-pins]', scr);
    pins.innerHTML = '';
    let highest = 1;
    CAMP.VAULTS.forEach((vt) => { if (!vt.soon && un.vaults.indexOf(vt.id) >= 0) highest = Math.max(highest, vt.id); });
    CAMP.VAULTS.forEach((vt, i) => {
      const pos = PIN_POS[i];
      const b = document.createElement('button');
      const rec = soloSave.vaults[vt.id];
      const open = !vt.soon && un.vaults.indexOf(vt.id) >= 0;
      const next = open && !(rec && rec.stars && rec.stars[0]) && vt.id === highest;
      b.className = 'vault-pin ' + (vt.soon ? 'is-soon' : open ? 'is-open' + (next ? ' is-next' : '') : 'is-locked');
      b.style.left = pos[0] + '%';
      b.style.top = pos[1] + '%';
      if (open) b.dataset.pin = vt.id;
      const stars = rec && rec.stars ? rec.stars : [0, 0, 0];
      b.innerHTML = '<span class="vault-pin__icon">' + IC(vt.icon) + (vt.soon ? '' : '<span class="vault-pin__no">' + vt.id + '</span>') + '</span>' +
        '<span class="vault-pin__name">' + (vt.soon ? '곧 · 공사 중' : esc(vt.name)) + '</span>' +
        (vt.soon ? '' : open ? '<span class="stars">' + stars.map((x) => '<i class="star' + (x ? ' is-on' : '') + '"></i>').join('') + '</span>'
          : '<span class="vault-pin__lock">' + esc(CAMP.vault(vt.id - 1).name) + ' 클리어</span>');
      pins.appendChild(b);
    });
    const pts = PIN_POS.map((q) => (q[0] * 8.6).toFixed(0) + ',' + (q[1] * 6).toFixed(0));
    $('[data-city-path]', scr).innerHTML = '<polyline points="' + pts.slice(0, highest).join(' ') + '" />' +
      '<polyline class="is-future" points="' + pts.slice(highest - 1).join(' ') + '" />';
    const fr = soloSave.free;
    let plays = 0, wins = 0;
    Object.keys(fr).forEach((k) => { plays += fr[k].plays; wins += fr[k].wins; });
    $('[data-free-record]', scr).textContent = '기록 ' + plays + '판 · 1위 ' + wins + '번';
    $('[data-presets]', scr).innerHTML = CAMP.PRESETS.map((pr) => {
      const ok = un.presets.indexOf(pr.id) >= 0;
      return '<button class="preset preset--' + pr.id + (ok ? '' : ' is-locked') + '" data-preset="' + pr.id + '"' + (ok ? '' : ' disabled') + '>' +
        '<span class="preset__name">' + pr.name + (ok ? '' : ' <span class="tag tag--lock">' + IC('lock') + ' ' + esc(pr.lock || '') + '</span>') + (pr.testing ? ' <span class="tag tag--test">시험 중</span>' : '') + '</span>' +
        '<span class="preset__faces">' + npcHTML(pr.npcs[0], 34, 1) + npcHTML(pr.npcs[1], 34, 2) + '</span>' +
        '<span class="preset__note">' + esc(pr.note) + '</span></button>';
    }).join('');
    freePick = freePick.filter((id) => un.npcs.indexOf(id) >= 0);
    $('[data-npc-picks]', scr).innerHTML = NPCM.NPC_IDS.map((id, k) => {
      const ok = un.npcs.indexOf(id) >= 0;
      return '<button class="npc-pick' + (freePick.indexOf(id) >= 0 ? ' is-sel' : '') + (ok ? '' : ' is-locked') + '"' + (ok ? ' data-pick="' + id + '"' : ' disabled') + '>' +
        npcHTML(id, 52, k % 2 ? 2 : 1) + '<span>' + (ok ? esc(npcName(id)) : '???') + '</span></button>';
    }).join('');
    $$('[data-acc]', scr).forEach((b) => b.classList.toggle('is-sel', +b.dataset.acc === freeAcc));
    const hard = CAMP.HARD_PAIRS.filter((pr) => freePick.indexOf(pr[0]) >= 0 && freePick.indexOf(pr[1]) >= 0)[0];
    $('[data-free-warn]', scr).innerHTML = hard ? IC('warn') + ' 어려운 조합 · ' + esc(npcName(hard[0]) + ' + ' + npcName(hard[1])) : '';
    $('[data-act="free-start"]', scr).disabled = freePick.length !== 2;
  }
  function openVaultCard(id) {
    const vt = CAMP.vault(id);
    const rec = (soloSave.vaults[id]) || { stars: [0, 0, 0], plays: 0, best: null };
    const c = $('[data-vault-card]', SCR.solo);
    $('[data-vc-icon]', c).innerHTML = IC(vt.icon);
    $('[data-vc-name]', c).textContent = '금고 ' + vt.id + ' · ' + vt.name;
    $('[data-vc-desc]', c).textContent = vt.desc;
    $('[data-vc-rule]', c).textContent = vt.rule;
    $('[data-vc-goals]', c).innerHTML = vt.stars.map((t, i) => '<div class="goal' + (rec.stars[i] ? ' is-done' : '') + '"><i class="star' + (rec.stars[i] ? ' is-on' : '') + '"></i>' + esc(t) + '</div>').join('');
    $('[data-vc-vs]', c).innerHTML = '상대 ' + vt.npcs.map((n, k) => npcHTML(n, 34, k + 1) + esc(npcName(n))).join(' ');
    $('[data-vc-meta]', c).innerHTML = '<span>최고 기록 <b>' + (rec.best ? rec.best.rank + '위 · ' + fmt(rec.best.vault) : '-') + '</b></span><span>도전 <b>' + (rec.plays || 0) + '번</b></span>';
    $('[data-act="vc-go"]', c).dataset.vault = id;
    c.hidden = false;
    sfx('tick');
  }
  function sessionFor(kind, arg) {
    if (kind === 'campaign') {
      const vt = CAMP.vault(arg);
      return { kind: 'campaign', vaultId: vt.id, npcs: vt.npcs.slice(), tellAcc: vt.tellAcc, override: CAMP.override(vt.id), tutorial: !!vt.tutorial, intro: vt.intro || [], title: '금고 ' + vt.id + ' · ' + vt.name, sub: vt.rule };
    }
    const pr = CAMP.PRESETS.filter((x) => x.id === arg)[0];
    if (pr) return { kind: 'free', npcs: pr.npcs.slice(), tellAcc: pr.tellAcc, override: null, intro: [], title: '자유 대전 · ' + pr.name, sub: pr.note };
    return { kind: 'free', npcs: freePick.slice(), tellAcc: freeAcc, override: null, intro: [], title: '자유 대전 · 직접 고르기', sub: '버릇 정확도 ' + Math.round(freeAcc * 100) + '%' };
  }
  function openVersus(sess) {
    pendingSolo = sess;
    const scr = SCR.versus;
    $('[data-vs-title]', scr).textContent = sess.title;
    $('[data-vs-sub]', scr).textContent = sess.sub || '';
    /* 말버릇 힌트: 쉬움(정확도 0.85 이상)은 답 그대로, 그 밖은 반만 */
    const full = sess.tellAcc >= 0.85;
    $('[data-vs-cards]', scr).innerHTML = sess.npcs.map((id, k) =>
      '<div class="npc-card npc-card--p' + (k + 1) + '">' + npcHTML(id, 130, k + 1) +
      '<div class="npc-card__name">' + esc(npcName(id)) + '</div><div class="npc-card__kind">' + esc(NPC_KIND[id]) + '</div>' +
      '<div class="npc-card__line">' + esc(NPC_LINE[id]) + '</div><div class="npc-card__quote">' + esc(NPC_QUOTE[id]) + '</div>' +
      '<div class="npc-card__hint">' + esc(full ? HINT_FULL[id] : NPCM.INFO[id].hint) + '</div></div>').join('<div class="versus__vs">VS</div>');
    show('versus');
  }
  function stopSolo() {
    coachClose(true);
    pauseReasons.clear();
    if (localG) { try { localG.stop(); } catch (e) { /* 무시 */ } }
    localG = null;
    cl = null;
    latest = null;
    meta = null;
    seatNpc = {};
    Object.keys(floating).forEach((k) => { (floating[k] || []).forEach((f) => f.remove()); floating[k] = []; });
  }
  function startSolo(sess) {
    stopSolo();
    solo = sess;
    soloResult = null;
    seatNpc = { 1: sess.npcs[0], 2: sess.npcs[1] };
    coachQueue = [];
    show('game');
    const qb = $('[data-act="quit"]', SCR.game);
    qb.hidden = false;
    qb.style.display = '';
    const loading = banner(SCR.game, '금고 여는 중…', null, 0);
    const launch = () => TrioHost.localGame({
      mode: 'human',
      npcs: { 1: { id: sess.npcs[0], tellAcc: sess.tellAcc }, 2: { id: sess.npcs[1], tellAcc: sess.tellAcc } },
      names: [myName || '나', npcName(sess.npcs[0]), npcName(sess.npcs[1])],
      override: sess.override || undefined,
      revealHoldMs: REVEAL_HOLD_MS / SPEED,
      timeScale: 1 / SPEED,
      latency: 15, jitter: 10,
      seed: Q.get('seed') || undefined
    }).then((g) => {
      if (solo !== sess) { g.stop(); return; }
      localG = g;
      loading.remove();
      cl = g.clients[0];
      g.nets[0].onLobby(() => markConn());
      g.nets[0].onChat(onChatMsg);
      cl.onUpdate(onUpdate);
      window.__trio = { game: g, latest: () => latest, solo: () => solo };
      if (sess.tutorial) coachTry(1);
      sess.intro.forEach((t, i) => coachPush({ id: 'intro' + sess.vaultId + '-' + i, step: '안내 ' + (i + 1) + '/' + sess.intro.length, text: esc(t), target: () => $('.topbar__act', SCR.game), dir: 'up', screen: 'game', once: true }));
      if (pauseReasons.size) localG.host.pause();
    }).catch((e) => { console.error(e); toast('시작 실패'); });
    if (!sess.tutorial && !rulesSeen()) { onRulesClosed = () => launch(); openRules(); } else launch();
  }
  /* 판 끝 기록(한 판에 한 번): 캠페인 별 판정·해금, 자유 대전 전적, NPC 전적 */
  function soloRecordResult(v) {
    if (!solo || soloResult) return;
    const won = v.over.winners.indexOf(v.seat) >= 0;
    soloSave = CAMP.load();
    if (solo.kind === 'campaign') {
      const before = (soloSave.vaults[solo.vaultId] && soloSave.vaults[solo.vaultId].stars) || [0, 0, 0];
      const j = CAMP.judge(solo.vaultId, v, { npcSeat: { [seatNpc[1]]: 1, [seatNpc[2]]: 2 } });
      const news = UNLOCK_ALL ? [] : CAMP.applyResult(soloSave, solo.vaultId, { stars: j.stars, rank: j.rank, vault: v.over.vault[v.seat] });
      soloResult = { judge: j, before: before.slice(), news: news, vault: v.over.vault[v.seat], v: v };
    } else {
      CAMP.recordFree(soloSave, solo.npcs, won);
      soloResult = { free: true };
    }
    if (!UNLOCK_ALL) CAMP.save(soloSave);
    const mem = CAMP.loadMemory();
    [1, 2].forEach((s2) => {
      const id = seatNpc[s2];
      const m = mem[id] || { games: 0, wins: 0 };
      m.games++;
      if (v.over.winners.indexOf(s2) >= 0) m.wins++;
      mem[id] = m;
    });
    CAMP.saveMemory(mem);
  }
  function showStars() {
    if (!soloResult || !soloResult.judge) return;
    const vt = CAMP.vault(solo.vaultId);
    const j = soloResult.judge;
    const scr = SCR.stars;
    $('[data-sr-top]', scr).textContent = '금고 ' + vt.id + ' 결과';
    $('[data-sr-sub]', scr).textContent = vt.name;
    $('[data-sr-icon]', scr).innerHTML = IC(vt.icon);
    $('[data-sr-title]', scr).innerHTML = esc(vt.name) + (j.stars[0] ? ' · 클리어' : '') + '<small>' + esc(solo.npcs.map(npcName).join(' · ')) + '과 ' + (soloResult.v.acts || 4) + '막</small>';
    $('[data-sr-rank]', scr).innerHTML = j.rank + '위<small>금고 ' + fmt(soloResult.vault) + '</small>';
    const rows = $('[data-sr-rows]', scr);
    rows.innerHTML = vt.stars.map((t, i) => '<div class="star-row" data-row="' + i + '"><i class="star"></i><div class="star-row__text">' + esc(t) + '<small>' + esc(j.notes[i] || '') + '</small></div><span class="star-row__badge">' + (j.stars[i] ? '달성' : '못 함') + '</span></div>').join('');
    const un = $('[data-unlocks]', scr);
    un.hidden = true;
    show('stars');
    const my = gameNo;
    vt.stars.forEach((t, i) => {
      setTimeout(() => {
        if (my !== gameNo || cur !== 'stars') return;
        const r = $('[data-row="' + i + '"]', rows);
        const st = $('.star', r);
        if (j.stars[i]) { st.classList.add('is-on'); r.classList.add('is-on'); if (!soloResult.before[i]) { st.classList.add('is-new'); r.classList.add('is-new'); } sfx('coin', null, 'small'); }
        else { if (soloResult.before[i]) { st.classList.add('is-kept'); r.classList.add('is-kept'); } sfx('boo'); }
      }, 400 + 650 * i);
    });
    setTimeout(() => {
      if (my !== gameNo || cur !== 'stars') return;
      if (!soloResult.news.length) { un.innerHTML = nextGoalHTML(vt, j); un.hidden = false; return; }
      un.innerHTML = '<div class="unlocks__title">새로 열림</div>' + soloResult.news.map((n) => {
        if (n.kind === 'vault') { const v2 = CAMP.vault(n.id); return '<div class="unlock"><span class="unlock__icon">' + IC(v2.icon) + '</span><span class="unlock__kind">금고</span><span class="unlock__name">' + esc(n.name) + '</span></div>'; }
        if (n.kind === 'npc') return '<div class="unlock"><span class="unlock__icon">' + npcHTML(n.id, 46, 1) + '</span><span class="unlock__kind">자유 대전</span><span class="unlock__name">' + esc(npcName(n.id)) + '</span></div>';
        if (n.kind === 'preset') { const pr = CAMP.PRESETS.filter((x) => x.id === n.id)[0]; return '<div class="unlock"><span class="unlock__icon">' + IC('dice') + '</span><span class="unlock__kind">자유 대전</span><span class="unlock__name">' + esc(pr ? pr.name : n.id) + ' 프리셋</span></div>'; }
        return '<div class="unlock unlock--cosmetic"><span class="unlock__icon">' + IC('sock') + '</span><span class="unlock__kind">꾸미기 · 별 3개</span><span class="unlock__name">' + esc(n.name) + '</span></div>';
      }).join('');
      un.hidden = false;
    }, 400 + 650 * 3 + 200);
  }
  /* 새로 열린 것이 없을 때 오른쪽에 보여 주는 다음 목표 */
  function nextGoalHTML(vt, j) {
    const rec = (soloSave && soloSave.vaults[vt.id]) || { stars: [0, 0, 0] };
    const nextV = CAMP.vault(vt.id + 1);
    let kind = '다음 목표', name = '';
    if (!rec.stars[0]) {
      const ul = vt.unlock && vt.unlock.vaults && vt.unlock.vaults.length ? CAMP.vault(vt.unlock.vaults[0]) : null;
      name = vt.stars[0] + (ul ? ' → 금고 ' + ul.id + ' 열림' : ' → 클리어');
    } else {
      const i = [1, 2].filter((k) => !rec.stars[k])[0];
      if (i != null) { kind = '남은 별'; name = vt.stars[i]; }
      else if (nextV && !nextV.soon) { kind = '다음 금고'; name = '금고 ' + nextV.id + ' ' + nextV.name; }
      else { kind = '별 모두 모음'; name = '자유 대전으로'; }
    }
    return '<div class="unlocks__title">다음 목표</div><div class="unlock"><span class="unlock__icon">' + IC('target') + '</span><span class="unlock__kind">' + esc(kind) + '</span><span class="unlock__name">' + esc(name) + '</span></div>';
  }
  function soloAgain() {
    if (!solo) return;
    if (solo.kind === 'campaign') showStars();
    else startSolo(solo);
  }
  function soloLeave() {
    stopSolo();
    solo = null;
    renderSolo();
    show('solo');
  }
  /* 혼자 하기 화면의 버튼·고르기 (true면 처리함) */
  function soloAct(k, el) {
    switch (k) {
      case 'go-solo': renderSolo(); show('solo'); return true;
      case 'go-friends': $('[data-mode-pick]').style.display = 'none'; $('[data-friends-panel]').style.display = ''; return true;
      case 'go-modes':
        $('[data-mode-pick]').style.display = '';
        $('[data-friends-panel]').style.display = 'none';
        show('title');
        return true;
      case 'free-start': if (freePick.length === 2) openVersus(sessionFor('free', null)); return true;
      case 'vc-close': $('[data-vault-card]', SCR.solo).hidden = true; return true;
      case 'vc-go': $('[data-vault-card]', SCR.solo).hidden = true; openVersus(sessionFor('campaign', +el.dataset.vault)); return true;
      case 'vs-back': renderSolo(); show('solo'); return true;
      case 'vs-start': if (pendingSolo) startSolo(pendingSolo); return true;
      case 'sr-retry': if (solo) startSolo(solo); return true;
      case 'sr-map': soloLeave(); return true;
      case 'quit':
        if (window.confirm('그만하기 · 이번 판 기록 없음')) soloLeave();
        return true;
      case 'react-fire': doReact('fire'); return true;
      case 'react-stop': doReact('stop'); return true;
      case 'save-export': {
        const t = CAMP.exportText();
        try { navigator.clipboard.writeText(t); toast('기록 복사', true); } catch (e) { window.prompt('기록 문자열', t); }
        return true;
      }
      case 'save-import': {
        const t = window.prompt('기록 문자열 붙여넣기');
        if (t) { toast(CAMP.importText(t) ? '기록 가져옴' : '문자열 오류', false); renderSolo(); }
        return true;
      }
      case 'save-wipe':
        if (window.confirm('기록 지우기 · 별·해금·NPC 전적 모두')) { CAMP.clearAll(); renderSolo(); }
        return true;
      default: return false;
    }
  }
  document.addEventListener('click', (e) => {
    const pin = e.target.closest('[data-pin]');
    if (pin) { openVaultCard(+pin.dataset.pin); return; }
    const pr = e.target.closest('[data-preset]');
    if (pr && !pr.disabled) { openVersus(sessionFor('free', pr.dataset.preset)); return; }
    const pk = e.target.closest('[data-pick]');
    if (pk) {
      const id = pk.dataset.pick;
      const i = freePick.indexOf(id);
      if (i >= 0) freePick.splice(i, 1); else { freePick.push(id); if (freePick.length > 2) freePick.shift(); }
      sfx('tick');
      renderSolo();
      return;
    }
    const ac = e.target.closest('[data-acc]');
    if (ac) { freeAcc = +ac.dataset.acc; renderSolo(); }
  });

  /* ---------- 금고 1 안내(코치) · 다른 금고 처음 안내 ---------- */
  const COACH = {
    1: { text: '목표 · 4막 뒤 금고 최다', target: () => $('.topbar__act', SCR.game), dir: 'up', screen: 'game' },
    2: { text: '뽑기 <kbd>D</kbd> 또는 탈출 <kbd>E</kbd>', target: () => $('.me__actions', SCR.game), dir: 'down', screen: 'game' },
    3: { text: '가방 <kbd>B</kbd> 공동 몫 · 주머니 <kbd>P</kbd> 내 몫, 액수 비밀', target: () => $('[data-state="placed"] .peek', SCR.game), dir: 'down', screen: 'game' },
    4: { text: '주머니는 탈출 성공 시 내 금고 · 경찰 오면 몰수', target: () => $$('.me__block', SCR.game)[2], dir: 'down', screen: 'game' },
    5: { text: '경보 4장째 경찰 · 가방 절반, 주머니 몰수', target: () => $('.alarm-lamps', SCR.game), dir: 'up', screen: 'game' },
    6: { text: IC('share') + ' 나눔 / ' + IC('take') + ' 챙김 고르기 · 표에서 내 몫 확인', target: () => $('.share-grid', SCR.vote), dir: 'up', screen: 'vote' },
    7: { text: '혼자 챙김 50% · 둘이 챙김이면 나눈 쪽 60%', target: () => $('.result__split', SCR.result), dir: 'down', screen: 'result' },
    8: { text: '장비 2장, 판에 한 번씩', target: () => $$('.me__block', SCR.game)[1], dir: 'down', screen: 'game' },
    9: { text: '말버릇 주의 · 상대 읽기 단서', target: () => panelOf(Object.keys(seatNpc).map(Number).filter((s2) => seatNpc[s2] === 'teolbo')[0]), dir: 'left', screen: 'game' }
  };
  let coachQueue = [];
  let coachOpen = null;
  function hintSeen(id) { const sv = soloSave || CAMP.load(); return sv.hintsSeen.indexOf(id) >= 0; }
  function markHint(id) { soloSave = CAMP.load(); if (soloSave.hintsSeen.indexOf(id) < 0) { soloSave.hintsSeen.push(id); if (!UNLOCK_ALL) CAMP.save(soloSave); } }
  function coachTry(n) {
    if (!solo || !solo.tutorial || hintSeen(n)) return;
    if (coachOpen && coachOpen.id === n) return;
    if (coachQueue.some((c) => c.id === n)) return;
    const c = COACH[n];
    coachPush({ id: n, step: '', text: c.text, target: c.target, dir: c.dir, screen: c.screen });
  }
  function coachPush(c) {
    if (c.once && hintSeen(c.id)) return;
    coachQueue.push(c);
    if (!coachOpen) coachNext();
  }
  /* 다른 창이 열려 있거나 상황이 지났으면 안내를 미룬다(번호 있는 안내만) */
  function coachDeferred(c) {
    if (typeof c.id !== 'number') return false;
    const g = SCR.game;
    const win = ['[data-tape]', '[data-hold]', '[data-gear-menu]', '[data-frisk]'].some((q) => { const el = $(q, g); return el && !el.hidden; });
    if (win && c.screen === 'game') return true;
    const v = latest && latest.v;
    if (!v) return false;
    if (c.screen === 'game' && (v.phase === 'alarm' || v.phase === 'hold')) return true;
    if (c.id === 2 || c.id === 8) return !(v.phase === 'turn' && v.turn === v.seat);
    if (c.id === 3) return !(v.phase === 'place' && v.drawnBy === v.seat);
    if (c.id === 5) return cur !== 'game';
    return false;
  }
  function coachPump() {
    if (!coachOpen && coachQueue.length) coachNext();
  }
  function coachNext() {
    const i = coachQueue.findIndex((q) => !coachDeferred(q));
    if (i < 0) return;
    const c = coachQueue.splice(i, 1)[0];
    if (typeof c.id === 'number') {
      const seen = Object.keys(COACH).filter((k) => hintSeen(+k)).length;
      c.step = '안내 ' + (seen + 1) + '/' + Object.keys(COACH).length;
    }
    const screen = SCR[c.screen] || SCR[cur] || SCR.game;
    let box = $('[data-coach-live]', screen);
    if (!box) {
      box = document.createElement('div');
      box.dataset.coachLive = '1';
      box.innerHTML = '<div class="coach__step"></div><div class="coach__text"></div><div class="coach__foot"><span></span><button class="coach__ok" data-coach-ok>확인</button></div>';
      screen.appendChild(box);
    }
    box.className = 'coach coach--' + c.dir + ' is-paused-note';
    box.hidden = false;
    $('.coach__step', box).textContent = c.step;
    $('.coach__text', box).innerHTML = c.text;
    $('.coach__foot span', box).textContent = solo && solo.vaultId ? '금고 ' + solo.vaultId + ' · ' + CAMP.vault(solo.vaultId).name : '';
    const tg = c.target && c.target();
    $$('.coach-target').forEach((x) => x.classList.remove('coach-target'));
    if (tg) {
      tg.classList.add('coach-target');
      const sc = stageScale(screen);
      const sr = screen.getBoundingClientRect();
      const r = tg.getBoundingClientRect();
      const rl = (r.left - sr.left) / sc, rt = (r.top - sr.top) / sc, rw = r.width / sc, rh = r.height / sc;
      const W = 300, H = box.offsetHeight || 110;
      let l = rl + rw / 2 - W / 2, t = rt + rh + 20;
      if (c.dir === 'down') t = rt - H - 20;
      if (c.dir === 'left') { l = rl + rw + 20; t = rt + rh / 2 - H / 2; }
      if (c.dir === 'right') { l = rl - W - 20; t = rt + rh / 2 - H / 2; }
      box.style.left = Math.max(8, Math.min(1280 - W - 8, l)) + 'px';
      box.style.top = Math.max(8, Math.min(720 - H - 8, t)) + 'px';
    } else { box.style.left = '490px'; box.style.top = '80px'; }
    coachOpen = c;
    pauseFor('coach');
  }
  function coachClose(all) {
    if (coachOpen) markHint(coachOpen.id);
    coachOpen = null;
    $$('[data-coach-live]').forEach((b) => { b.hidden = true; });
    $$('.coach-target').forEach((x) => x.classList.remove('coach-target'));
    if (all) coachQueue = [];
    if (coachQueue.length && !all) coachNext();
    if (!coachOpen) resumeFor('coach');
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-coach-ok]')) { sfx('tick'); coachClose(false); } });
  function coachOnEvent(e) {
    if (!solo || !solo.tutorial || !latest) return;
    const me = latest.v.seat;
    if (e.type === 'place' && e.to === 'pocket' && e.seat === me) coachTry(4);
    if (e.type === 'alarm') coachTry(5);
  }
  function coachOnView(v) {
    if (!solo || !solo.tutorial) return;
    coachPump();
    if (v.phase === 'turn' && v.turn === v.seat) coachTry(2);
    if (v.phase === 'place' && v.drawnBy === v.seat) coachTry(3);
    if (v.phase === 'turn' && v.turn === v.seat && v.legal.some((a) => a.t === 'gear')) coachTry(8);
  }

  /* ═════════ 시작 ═════════ */
  fit();
  if (LOCAL && SPECTATE) {
    show('game');
    const loading = banner(SCR.game, '금고 여는 중…', null, 0);
    /* 개발·QA용 봇 3 관전(Game.bot) */
    TrioHost.localGame({
      mode: 'spectate',
      names: ['봇 지', '봇 현', '봇 우'],
      styles: ['smart/big/mid', 'smart/big/mid', 'random/always/high'],
      botDelay: [900 / SPEED, 1900 / SPEED],
      revealHoldMs: REVEAL_HOLD_MS / SPEED,
      timeScale: 1 / SPEED,
      latency: 15, jitter: 10,
      seed: Q.get('seed') || undefined
    }).then((g) => {
      localG = g;
      loading.remove();
      cl = g.clients[0];
      g.nets[0].onLobby(() => markConn());
      cl.onUpdate(onUpdate);
      window.__trio = { game: g, latest: () => latest };
    }).catch((e) => { console.error(e); toast('로컬 시작 실패'); });
  } else if (LOCAL) {
    /* ?local=1 → 혼자 하기. &quick=1이면 쉬움 프리셋을 바로 시작(개발·시험용) */
    if (Q.get('quick') === '1') startSolo(sessionFor('free', Q.get('preset') || 'easy'));
    else if (Q.get('vault')) startSolo(sessionFor('campaign', +Q.get('vault')));
    else { renderSolo(); show('solo'); }
    window.__trio = window.__trio || { latest: () => latest, solo: () => solo };
  } else {
    show('title');
    const sess = loadSession();
    if (sess && sess.code && sess.name) {
      $('[data-mode-pick]').style.display = 'none';
      $('[data-friends-panel]').style.display = '';
      nameIn.value = sess.name;
      codeIn.value = sess.code;
      doJoin().then(() => { if (!net) $('[data-title-error]').textContent = ($('[data-title-error]').textContent || '연결 실패') + ' · 다시 입장 가능'; });
    }
    window.__trio = { net: () => net, latest: () => latest };
  }
})();
