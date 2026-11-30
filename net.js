/*
 * trio/game/net.js — 3인 방 코드 네트워크 기반 (게임 규칙 없음)
 *
 * 구조: 방장 권위(host-authoritative)
 *   - 방장(자리 0)이 방을 만들고 4자리 코드를 받는다. 다른 2명이 코드로 입장(자리 1, 2).
 *   - 클라이언트는 행동(action)만 보낸다. 방장이 상태를 계산하고
 *     broadcast(viewFn)로 자리마다 viewFn(seat)의 결과(그 사람이 볼 수 있는 것만)를 보낸다.
 *   - 방장 자신도 send(action) → onAction(0, ...) / onState(...)로 같은 길을 탄다.
 *
 * 전송(transport) 3종 — API는 같다.
 *   'peer'  : PeerJS(WebRTC, 공개 중계 0.peerjs.com). 기본.
 *   'local' : 한 페이지 안 메모리 전송. ?local=1. 가짜 3인 테스트·QA 자동 플레이용.
 *   'bc'    : BroadcastChannel. 같은 PC·같은 브라우저 탭끼리. ?bc=1. 중계 서버가 막혔을 때 대안.
 *
 * 쓰는 법은 trio/docs/tech-net.md 참고.
 */
(function (global) {
  'use strict';

  var VERSION = 1;
  var PEERJS_URLS = [
    'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js',
    'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js'
  ];
  // peer id 충돌 방지용 고유 접두사. 실제 peer id = ID_PREFIX + 방 코드
  var ID_PREFIX = 'trio-zq7c-';
  // 혼동 문자(0 O 1 I L 2 Z 5 S 8 B U) 제외 24자 → 24^4 = 331,776가지
  var CODE_CHARS = 'ACDEFGHJKMNPQRTVWXY34679';
  var SEATS = 3;
  var HB_MS = 2000;
  var DEAD_MS = 7000;
  var HELLO_MS = 8000;
  var CONNECT_MS = 12000;
  var RETRY_MS = 2500;
  var RETRY_MAX = 12;
  var WARN_BYTES = 16000;
  // 조각 크기(글자). 한글 3바이트 기준 12KB < PeerJS 한도 16300바이트
  var CHUNK_CHARS = 4000;
  var CHAT_MAX = 200;
  var NAME_MAX = 12;

  var REASON_KO = {
    'full': '방이 가득 참',
    'started': '이미 시작한 방',
    'name_taken': '같은 이름이 접속 중',
    'bad_name': '이름 필요',
    'bad_code': '코드 4자리 확인',
    'version': '버전이 다름(새로고침)',
    'peer-unavailable': '없는 방 코드',
    'unavailable-id': '코드 충돌',
    'timeout': '응답 없음',
    'closed': '연결 끊김',
    'network': '중계 서버 연결 실패',
    'server-error': '중계 서버 오류',
    'socket-error': '중계 서버 연결 실패',
    'browser-incompatible': '브라우저가 WebRTC 미지원',
    'busy': '이미 방에 있음'
  };

  function now() { return Date.now(); }
  function defer(fn) { setTimeout(fn, 0); }
  function rid() { return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6); }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function mkErr(type, msg) {
    var e = new Error(msg || REASON_KO[type] || type);
    e.type = type;
    return e;
  }
  function genCode() {
    var s = '';
    var buf = new Uint32Array(4);
    (global.crypto || global.msCrypto).getRandomValues(buf);
    for (var i = 0; i < 4; i++) s += CODE_CHARS[buf[i] % CODE_CHARS.length];
    return s;
  }
  function normalizeCode(c) { return String(c || '').toUpperCase().replace(/[\s\-_]/g, ''); }
  function isValidCode(c) {
    if (!/^[A-Z0-9]{4}$/.test(c)) return false;
    for (var i = 0; i < 4; i++) if (CODE_CHARS.indexOf(c[i]) < 0) return false;
    return true;
  }
  function cleanName(n) { return String(n || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, NAME_MAX); }

  /* ---------------- PeerJS 불러오기 (peer 모드에서만) ---------------- */
  var peerLoading = null;
  function loadPeerJS() {
    if (global.Peer) return Promise.resolve(global.Peer);
    if (peerLoading) return peerLoading;
    peerLoading = new Promise(function (res, rej) {
      var i = 0;
      function next() {
        if (i >= PEERJS_URLS.length) { peerLoading = null; return rej(mkErr('network', 'PeerJS를 불러오지 못함')); }
        var s = document.createElement('script');
        s.src = PEERJS_URLS[i++];
        s.async = true;
        s.onload = function () { if (global.Peer) res(global.Peer); else next(); };
        s.onerror = function () { s.remove(); next(); };
        document.head.appendChild(s);
      }
      next();
    });
    return peerLoading;
  }

  /* ---------------- 연결 하나(양방향) ---------------- */
  function Conn(sendRaw, closeRaw) {
    this.open = true;
    this._d = [];
    this._c = [];
    this._q = [];
    this._sendRaw = sendRaw;
    this._closeRaw = closeRaw;
  }
  Conn.prototype.send = function (o) {
    if (!this.open) return false;
    try { this._sendRaw(o); return true; } catch (e) { console.warn('[net] send 실패', e); return false; }
  };
  Conn.prototype.onData = function (f) {
    this._d.push(f);
    var q = this._q;
    this._q = [];
    q.forEach(function (m) { f(m); });
  };
  Conn.prototype.onClose = function (f) { this._c.push(f); };
  Conn.prototype._data = function (m) {
    if (!this._d.length) { this._q.push(m); return; }
    this._d.forEach(function (f) { f(m); });
  };
  Conn.prototype._closed = function () {
    if (!this.open) return;
    this.open = false;
    this._c.forEach(function (f) { try { f(); } catch (e) { console.error(e); } });
  };
  Conn.prototype.close = function () {
    if (!this.open) return;
    var raw = this._closeRaw;
    this._closed();
    if (raw) { try { raw(); } catch (e) { } }
  };

  /* ---------------- 전송: 메모리 (local) ---------------- */
  var memRooms = {};
  function MemTransport(opts) {
    this.latency = opts.latency || 0;
    this.jitter = opts.jitter || 0;
    this.code = null;
    this.conns = [];
  }
  MemTransport.prototype._delay = function () { return this.latency + Math.random() * this.jitter; };
  MemTransport.prototype._pair = function () {
    var self = this;
    var a, b;
    /* WebRTC 신뢰 채널처럼 순서 보장: 지연은 흔들려도 앞 메시지보다 먼저 도착하지 않음 */
    function mk(getOther) {
      var lastAt = 0;
      function at() {
        var t = Date.now() + self._delay();
        if (t < lastAt) t = lastAt;
        lastAt = t;
        return t - Date.now();
      }
      return new Conn(function (o) {
        var s = JSON.stringify(o);
        setTimeout(function () { var p = getOther(); if (p.open) p._data(JSON.parse(s)); }, at());
      }, function () {
        setTimeout(function () { getOther()._closed(); }, at());
      });
    }
    a = mk(function () { return b; });
    b = mk(function () { return a; });
    return [a, b];
  };
  MemTransport.prototype.listen = function (code, onConn) {
    if (memRooms[code]) return Promise.reject(mkErr('unavailable-id'));
    var self = this;
    memRooms[code] = function (c) { self.conns.push(c); onConn(c); };
    this.code = code;
    return Promise.resolve();
  };
  MemTransport.prototype.connect = function (code) {
    var self = this;
    return new Promise(function (res, rej) {
      setTimeout(function () {
        var l = memRooms[code];
        if (!l) return rej(mkErr('peer-unavailable'));
        var p = self._pair();
        self.conns.push(p[0]);
        l(p[1]);
        res(p[0]);
      }, self._delay());
    });
  };
  MemTransport.prototype.destroy = function () {
    if (this.code && memRooms[this.code]) delete memRooms[this.code];
    this.code = null;
    this.conns.forEach(function (c) { c.close(); });
    this.conns = [];
  };

  /* ---------------- 전송: BroadcastChannel (bc, 같은 PC) ---------------- */
  function BCTransport() {
    this.chs = [];
    this.conns = [];
  }
  BCTransport.prototype.listen = function (code, onConn) {
    var self = this;
    return new Promise(function (res, rej) {
      var id = rid();
      var ch = new BroadcastChannel('trio-net-' + ID_PREFIX + code);
      var taken = false;
      var peers = {};
      ch.onmessage = function (ev) { var m = ev.data; if (m && m.k === 'here' && m.to === id) taken = true; };
      ch.postMessage({ k: 'probe', from: id });
      setTimeout(function () {
        if (taken) { ch.close(); return rej(mkErr('unavailable-id')); }
        self.chs.push(ch);
        ch.onmessage = function (ev) {
          var m = ev.data;
          if (!m) return;
          if (m.k === 'probe') { ch.postMessage({ k: 'here', to: m.from, from: id }); return; }
          if (m.to !== id) return;
          if (m.k === 'syn') {
            var cid = m.from;
            var c = new Conn(function (o) { ch.postMessage({ k: 'msg', from: id, to: cid, d: o }); },
              function () { ch.postMessage({ k: 'fin', from: id, to: cid }); delete peers[cid]; });
            peers[cid] = c;
            self.conns.push(c);
            ch.postMessage({ k: 'ack', from: id, to: cid });
            onConn(c);
          } else if (m.k === 'msg' && peers[m.from]) {
            peers[m.from]._data(m.d);
          } else if (m.k === 'fin' && peers[m.from]) {
            var pc = peers[m.from];
            delete peers[m.from];
            pc._closed();
          }
        };
        res();
      }, 200);
    });
  };
  BCTransport.prototype.connect = function (code) {
    var self = this;
    return new Promise(function (res, rej) {
      var id = rid();
      var ch = new BroadcastChannel('trio-net-' + ID_PREFIX + code);
      var c = null;
      var hostId = null;
      var t = setTimeout(function () { ch.close(); rej(mkErr('peer-unavailable')); }, 1500);
      ch.onmessage = function (ev) {
        var m = ev.data;
        if (!m || m.to !== id) return;
        if (m.k === 'ack' && !c) {
          clearTimeout(t);
          hostId = m.from;
          c = new Conn(function (o) { ch.postMessage({ k: 'msg', from: id, to: hostId, d: o }); },
            function () { ch.postMessage({ k: 'fin', from: id, to: hostId }); setTimeout(function () { ch.close(); }, 50); });
          self.conns.push(c);
          res(c);
        } else if (m.k === 'msg' && c && m.from === hostId) {
          c._data(m.d);
        } else if (m.k === 'fin' && c && m.from === hostId) {
          c._closed();
          ch.close();
        }
      };
      self.chs.push(ch);
      // 방장 id를 모르므로 probe 응답(here)으로 방장 id를 알아낸 뒤 syn을 보낸다
      var oldOn = ch.onmessage;
      ch.onmessage = function (ev) {
        var m = ev.data;
        if (m && m.k === 'here' && m.to === id && !hostId) { ch.postMessage({ k: 'syn', from: id, to: m.from }); return; }
        oldOn(ev);
      };
      ch.postMessage({ k: 'probe', from: id });
    });
  };
  BCTransport.prototype.destroy = function () {
    this.conns.forEach(function (c) { c.close(); });
    this.conns = [];
    var chs = this.chs;
    this.chs = [];
    setTimeout(function () { chs.forEach(function (ch) { try { ch.close(); } catch (e) { } }); }, 100);
  };

  /* ---------------- 전송: PeerJS (peer) ---------------- */
  function PeerTransport(opts) {
    this.opts = opts;
    this.peer = null;
    this.conns = [];
  }
  PeerTransport.prototype._peerOpts = function () {
    return Object.assign({ debug: 1 }, this.opts.peer || {});
  };
  PeerTransport.prototype._wrap = function (dc) {
    var c = new Conn(function (o) { dc.send(o); }, function () { dc.close(); });
    dc.on('data', function (m) { c._data(m); });
    dc.on('close', function () { c._closed(); });
    dc.on('error', function (e) { console.warn('[net] dc error', e); c._closed(); });
    this.conns.push(c);
    return c;
  };
  PeerTransport.prototype.listen = function (code, onConn, onErr) {
    var self = this;
    return loadPeerJS().then(function (Peer) {
      return new Promise(function (res, rej) {
        var opened = false;
        if (self.peer && !self.peer.destroyed) self.peer.destroy();
        var p = new Peer(ID_PREFIX + code, self._peerOpts());
        self.peer = p;
        var t = setTimeout(function () {
          if (!opened) { p.destroy(); rej(mkErr('timeout', '중계 서버 응답 없음')); }
        }, CONNECT_MS);
        p.on('open', function () { opened = true; clearTimeout(t); res(); });
        p.on('connection', function (dc) {
          var go = function () { onConn(self._wrap(dc)); };
          if (dc.open) go(); else dc.on('open', go);
        });
        p.on('disconnected', function () {
          setTimeout(function () { if (!p.destroyed && p.disconnected) p.reconnect(); }, 1000);
        });
        p.on('error', function (e) {
          if (!opened) { clearTimeout(t); p.destroy(); rej(mkErr(e.type || 'error', e.message)); }
          else if (onErr) onErr(mkErr(e.type || 'error', e.message));
        });
      });
    });
  };
  PeerTransport.prototype._ensurePeer = function () {
    var self = this;
    return loadPeerJS().then(function (Peer) {
      return new Promise(function (res, rej) {
        var p = self.peer;
        if (p && !p.destroyed && p.open) return res(p);
        if (p && !p.destroyed && p.disconnected) {
          p.reconnect();
        } else {
          p = new Peer(self._peerOpts());
          self.peer = p;
          p.on('disconnected', function () {
            setTimeout(function () { if (!p.destroyed && p.disconnected) p.reconnect(); }, 1000);
          });
        }
        var done = false;
        var t = setTimeout(function () { if (!done) { done = true; rej(mkErr('timeout', '중계 서버 응답 없음')); } }, CONNECT_MS);
        p.once('open', function () { if (!done) { done = true; clearTimeout(t); res(p); } });
        p.once('error', function (e) {
          if (!done && !p.open) { done = true; clearTimeout(t); rej(mkErr(e.type || 'error', e.message)); }
        });
      });
    });
  };
  PeerTransport.prototype.connect = function (code) {
    var self = this;
    return this._ensurePeer().then(function (p) {
      return new Promise(function (res, rej) {
        var done = false;
        var dc = p.connect(ID_PREFIX + code, { reliable: true, serialization: 'json' });
        function onPErr(e) {
          if (e.type === 'peer-unavailable' || e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error' || e.type === 'disconnected') {
            fail(mkErr(e.type, e.message));
          }
        }
        function fail(e) {
          if (done) return;
          done = true;
          clearTimeout(t);
          p.off('error', onPErr);
          try { dc.close(); } catch (_) { }
          rej(e);
        }
        p.on('error', onPErr);
        var t = setTimeout(function () { fail(mkErr('timeout', '연결 시간 초과(NAT/방화벽 가능성)')); }, CONNECT_MS);
        dc.on('open', function () {
          if (done) return;
          done = true;
          clearTimeout(t);
          p.off('error', onPErr);
          res(self._wrap(dc));
        });
        dc.on('error', function (e) { fail(mkErr('conn-error', String((e && e.message) || e))); });
      });
    });
  };
  PeerTransport.prototype.destroy = function () {
    this.conns.forEach(function (c) { c.close(); });
    this.conns = [];
    var p = this.peer;
    this.peer = null;
    if (p) setTimeout(function () { try { p.destroy(); } catch (e) { } }, 150);
  };

  function makeTransport(mode, opts) {
    if (mode === 'local') return new MemTransport(opts);
    if (mode === 'bc') return new BCTransport(opts);
    return new PeerTransport(opts);
  }

  function loadToken(opts) {
    if (opts.token) return opts.token;
    if (opts.persistToken) {
      try {
        var t = sessionStorage.getItem('trio-net-token');
        if (!t) { t = rid(); sessionStorage.setItem('trio-net-token', t); }
        return t;
      } catch (e) { }
    }
    return rid();
  }

  /* ---------------- 세션 (API 본체) ---------------- */
  function Session(opts) {
    opts = opts || {};
    this.opts = opts;
    this.mode = opts.transport || 'peer';
    this.t = makeTransport(this.mode, opts);
    this.token = loadToken(opts);
    this.h = {};
    this._pend = {};
    this._pid = 0;
    this._reset();
    this.stats = { sent: 0, recv: 0, bytesOut: 0, maxMsg: 0, lastStateBytes: 0 };
    this.skew = opts.clockSkew || 0;
    this.clockOffset = 0;
    this.clockRtt = null;
  }
  var S = Session.prototype;

  S._reset = function () {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
    this.role = null;
    this.name = '';
    this.code = '';
    this.seat = -1;
    this.started = false;
    this.seats = [null, null, null];
    this.lobby = null;
    this.lastState = null;
    this.conn = null;
    this.seq = 0;
    this._viewFn = null;
    this._reconnecting = false;
    this._leaving = false;
    this._waitWelcome = null;
    this._dropPause = 0;
    this.status = 'idle';
  };

  /* 이벤트 */
  S.on = function (ev, fn) {
    var self = this;
    (this.h[ev] = this.h[ev] || []).push(fn);
    return function () { self.off(ev, fn); };
  };
  S.off = function (ev, fn) {
    var a = this.h[ev];
    if (!a) return;
    var i = a.indexOf(fn);
    if (i >= 0) a.splice(i, 1);
  };
  S._emit = function (ev) {
    var args = Array.prototype.slice.call(arguments, 1);
    (this.h[ev] || []).slice().forEach(function (f) {
      try { f.apply(null, args); } catch (e) { console.error('[net] handler', ev, e); }
    });
  };
  S.onState = function (f) { return this.on('state', f); };
  S.onAction = function (f) { return this.on('action', f); };
  S.onLobby = function (f) { return this.on('lobby', f); };
  S.onChat = function (f) { return this.on('chat', f); };
  S.onStatus = function (f) { return this.on('status', f); };
  S.onStart = function (f) { return this.on('start', f); };
  S.onError = function (f) { return this.on('error', f); };
  S.onSeat = function (f) { return this.on('seat', f); };
  S.onClock = function (f) { return this.on('clock', f); };

  S._setStatus = function (s, detail) {
    this.status = s;
    this._emit('status', s, detail || {});
  };
  S._out = function (conn, obj) {
    if (!conn) return false;
    var n = JSON.stringify(obj).length;
    this.stats.sent++;
    this.stats.bytesOut += n;
    if (n > this.stats.maxMsg) this.stats.maxMsg = n;
    if (obj.t === 'state') this.stats.lastStateBytes = n;
    if (n > WARN_BYTES) console.warn('[net] 메시지가 큼:', n, '글자', obj.t, '→ 조각 전송');
    if (n <= CHUNK_CHARS) return conn.send(obj);
    // PeerJS JSON 채널은 한 메시지 약 16KB(바이트)가 넘으면 연결을 끊는다 → 직접 조각내 보냄
    var s = JSON.stringify(obj);
    var id = ++this._pid;
    var parts = Math.ceil(s.length / CHUNK_CHARS);
    var ok = true;
    for (var k = 0; k < parts; k++) ok = conn.send({ t: 'part', id: id, i: k, n: parts, d: s.slice(k * CHUNK_CHARS, (k + 1) * CHUNK_CHARS) }) && ok;
    return ok;
  };
  /* 조각 모으기: 다 모이면 원래 메시지를 handler로 넘김 */
  S._rx = function (c, m, handler) {
    if (!m || m.t !== 'part') { handler(m); return; }
    var box = c._parts || (c._parts = {});
    var p = box[m.id] || (box[m.id] = { got: 0, d: [] });
    if (p.d[m.i] === undefined) { p.d[m.i] = m.d; p.got++; }
    if (p.got < m.n) return;
    delete box[m.id];
    var full;
    try { full = JSON.parse(p.d.join('')); } catch (e) { console.warn('[net] 조각 복원 실패', e); return; }
    handler(full);
  };
  S.info = function () {
    return { mode: this.mode, role: this.role, code: this.code, seat: this.seat, name: this.name, status: this.status, started: this.started };
  };

  /* ---------- 방장 ---------- */
  S.host = function (name, opts) {
    var self = this;
    if (this.role) return Promise.reject(mkErr('busy'));
    name = cleanName(name);
    if (!name) return Promise.reject(mkErr('bad_name'));
    this.role = 'host';
    this.name = name;
    this.seat = 0;
    this._setStatus('creating');
    var tries = 0;
    var want = opts && opts.code ? normalizeCode(opts.code) : null;
    function attempt() {
      var code = (want && tries === 0) ? want : genCode();
      tries++;
      return self.t.listen(code, function (c) { self._hostConn(c); }, function (e) { self._emit('error', e); })
        .then(function () { return code; }, function (e) {
          if (e.type === 'unavailable-id' && tries < 6) return attempt();
          throw e;
        });
    }
    return attempt().then(function (code) {
      self.code = code;
      self.seats = [{ name: name, token: self.token, connected: true, self: true, conn: null, lastSeen: now(), spot: null }, null, null];
      self._timer = setInterval(function () { self._hostTick(); }, HB_MS);
      self._setStatus('hosting', { code: code });
      self._hostLobby();
      return code;
    }, function (e) {
      self._reset();
      self._setStatus('idle', { error: e });
      throw e;
    });
  };

  S._seatOf = function (c) {
    for (var i = 0; i < SEATS; i++) if (this.seats[i] && this.seats[i].conn === c) return i;
    return -1;
  };

  S._hostConn = function (c) {
    var self = this;
    var timer = setTimeout(function () { if (self._seatOf(c) < 0) c.close(); }, HELLO_MS);
    c.onData(function (m) { self._rx(c, m, function (mm) { self._hostMsg(c, mm); }); });
    c.onClose(function () { clearTimeout(timer); var i = self._seatOf(c); if (i >= 0) self._markDrop(i, 'close'); });
  };

  S._hostMsg = function (c, m) {
    if (this.role !== 'host' || !m || typeof m !== 'object') return;
    this.stats.recv++;
    if (m.t === 'hello') { this._hello(c, m); return; }
    var i = this._seatOf(c);
    if (i < 0) return;
    var s = this.seats[i];
    s.lastSeen = now();
    switch (m.t) {
      case 'act': this._emit('action', i, m.a, s.name); break;
      case 'chat': this._relayChat(i, m.text); break;
      case 'ping': this._out(c, { t: 'pong', id: m.id, ts: this.now() }); break;
      case 'pong': this._pong(m.id, m.ts); break;
      case 'bye': this._markDrop(i, 'bye'); break;
      case 'spot': this._setSpot(i, m.s); break;
      default: break;
    }
  };

  S._hello = function (c, m) {
    var self = this;
    var name = cleanName(m.name);
    function reject(r) {
      self._out(c, { t: 'reject', reason: r });
      setTimeout(function () { c.close(); }, 300);
    }
    if (m.v !== VERSION) return reject('version');
    if (!name) return reject('bad_name');
    var i, s;
    for (i = 0; i < SEATS; i++) {
      s = this.seats[i];
      if (s && s.name === name) break;
    }
    if (i < SEATS) {
      if (s.self) return reject('name_taken');
      if (s.connected && s.token !== m.token) return reject('name_taken');
      var old = s.conn;
      s.conn = c;
      s.connected = true;
      s.token = m.token;
      s.lastSeen = now();
      if (old && old !== c) old.close();
      this._welcome(i, c, true);
      return;
    }
    i = this.seats.indexOf(null);
    if (i < 0 && this.started) return reject('started');
    if (i < 0) {
      // 시작 전에는 끊긴 자리를 새 사람에게 내줄 수 있음
      for (i = 1; i < SEATS; i++) if (this.seats[i] && !this.seats[i].connected) break;
      if (i >= SEATS) return reject('full');
    }
    if (this.started) return reject('started');
    this.seats[i] = { name: name, token: m.token, connected: true, conn: c, lastSeen: now(), spot: null };
    this._welcome(i, c, false);
  };

  S._welcome = function (i, c, restored) {
    this._out(c, { t: 'welcome', seat: i, code: this.code, restored: restored, started: this.started });
    this._emit('seat', { type: restored ? 'rejoin' : 'join', seat: i, name: this.seats[i].name });
    this._hostLobby();
    if (this._viewFn) this._sendView(i);
  };

  S._markDrop = function (i, why) {
    var s = this.seats[i];
    if (!s || s.self || !s.connected) return;
    s.connected = false;
    var c = s.conn;
    s.conn = null;
    if (c) c.close();
    this._emit('seat', { type: 'drop', seat: i, name: s.name, why: why });
    this._hostLobby();
  };

  S._hostTick = function () {
    var t = now();
    for (var i = 1; i < SEATS; i++) {
      var s = this.seats[i];
      if (!s || !s.connected) continue;
      if (t - s.lastSeen > DEAD_MS) this._markDrop(i, 'timeout');
      else this._out(s.conn, { t: 'hb' });
    }
  };

  /* 실제 앉은 자리(0 왼쪽 / 1 가운데 / 2 오른쪽) 고르기. 시작 전에만, 겹치면 무시. null이면 취소 */
  S._setSpot = function (i, sp) {
    var s = this.seats[i];
    if (!s || this.started) return;
    if (sp === null) { s.spot = null; this._hostLobby(); return; }
    if (sp !== 0 && sp !== 1 && sp !== 2) return;
    for (var k = 0; k < SEATS; k++) if (k !== i && this.seats[k] && this.seats[k].spot === sp) return;
    s.spot = sp;
    this._hostLobby();
  };
  S.pickSpot = function (sp) {
    if (this.role === 'host') { this._setSpot(0, sp); return true; }
    if (this.role === 'client' && this.conn) return this._out(this.conn, { t: 'spot', s: sp });
    return false;
  };
  /* 내가 고른 자리(로비 기준) */
  S.mySpot = function () {
    var l = this.lobby;
    var s = l && l.seats && l.seats[this.seat];
    return s && s.spot !== undefined ? s.spot : null;
  };

  S._hostLobby = function () {
    var full = true;
    var seats = this.seats.map(function (s) {
      if (!s || !s.connected) full = false;
      return s ? { name: s.name, connected: s.connected, host: !!s.self, spot: s.spot } : null;
    });
    var spots = [null, null, null];
    this.seats.forEach(function (s, i) { if (s && s.spot !== null && s.spot !== undefined) spots[s.spot] = i; });
    var spotsOk = !this.opts.requireSpots || spots.every(function (x) { return x !== null; });
    var l = { code: this.code, started: this.started, seats: seats, spots: spots, needSpots: !!this.opts.requireSpots, canStart: !this.started && full && spotsOk };
    this.lobby = l;
    for (var i = 1; i < SEATS; i++) {
      var s = this.seats[i];
      if (s && s.connected) this._out(s.conn, { t: 'lobby', l: l });
    }
    var cl = clone(l);
    var self = this;
    defer(function () { self._emit('lobby', cl); });
  };

  S.start = function () {
    if (this.role !== 'host' || !this.lobby || !this.lobby.canStart) return false;
    this.started = true;
    for (var i = 1; i < SEATS; i++) {
      var s = this.seats[i];
      if (s && s.connected) this._out(s.conn, { t: 'start' });
    }
    var self = this;
    defer(function () { self._emit('start'); });
    this._hostLobby();
    return true;
  };

  S._sendView = function (i) {
    var s = this.seats[i];
    if (!s || !this._viewFn) return;
    var v;
    try { v = this._viewFn(i, s.name); } catch (e) { console.error('[net] viewFn 오류', e); return; }
    if (s.self) {
      var vv = clone(v);
      var self = this;
      this.lastState = vv;
      defer(function () { self._emit('state', vv, i); });
    } else if (s.connected) {
      this._out(s.conn, { t: 'state', s: v, seq: this.seq });
    }
  };

  S.broadcast = function (viewFn) {
    if (this.role !== 'host') { console.warn('[net] broadcast는 방장만'); return false; }
    if (typeof viewFn !== 'function') throw new Error('broadcast(viewFn): viewFn(seat, name) 함수 필요');
    this._viewFn = viewFn;
    this.seq++;
    for (var i = 0; i < SEATS; i++) this._sendView(i);
    return true;
  };

  S._relayChat = function (i, text) {
    text = String(text == null ? '' : text).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, CHAT_MAX);
    if (!text) return;
    var msg = { t: 'chat', seat: i, name: this.seats[i].name, text: text };
    for (var k = 1; k < SEATS; k++) {
      var s = this.seats[k];
      if (s && s.connected) this._out(s.conn, msg);
    }
    var self = this;
    defer(function () { self._emit('chat', { seat: msg.seat, name: msg.name, text: msg.text }); });
  };

  /* ---------- 클라이언트 ---------- */
  S.join = function (code, name) {
    var self = this;
    if (this.role) return Promise.reject(mkErr('busy'));
    code = normalizeCode(code);
    name = cleanName(name);
    if (!isValidCode(code)) return Promise.reject(mkErr('bad_code'));
    if (!name) return Promise.reject(mkErr('bad_name'));
    this.role = 'client';
    this.code = code;
    this.name = name;
    this._setStatus('joining');
    return this._connect().then(function (seat) {
      self._timer = setInterval(function () { self._clientTick(); }, HB_MS);
      self._setStatus('connected', { seat: seat, restored: false });
      return seat;
    }, function (e) {
      var c = self.conn;
      self._reset();
      if (c) c.close();
      self._setStatus('idle', { error: e });
      throw e;
    });
  };

  S._connect = function () {
    var self = this;
    return this.t.connect(this.code).then(function (c) {
      if (self.role !== 'client') { c.close(); throw mkErr('closed'); }
      return new Promise(function (res, rej) {
        var done = false;
        var t = setTimeout(function () { finish(mkErr('timeout', '방장 응답 없음')); }, HELLO_MS);
        function finish(e, seat) {
          if (done) return;
          done = true;
          clearTimeout(t);
          self._waitWelcome = null;
          if (e) {
            if (self.conn === c) self.conn = null;
            c.close();
            rej(e);
          } else res(seat);
        }
        self._waitWelcome = finish;
        self.conn = c;
        self.lastHost = now();
        c.onData(function (m) { self._rx(c, m, function (mm) { self._clientMsg(c, mm); }); });
        c.onClose(function () { self._clientClosed(c); });
        self._out(c, { t: 'hello', v: VERSION, name: self.name, token: self.token });
      });
    });
  };

  S._clientMsg = function (c, m) {
    if (c !== this.conn || !m || typeof m !== 'object') return;
    this.stats.recv++;
    this.lastHost = now();
    switch (m.t) {
      case 'welcome':
        this.seat = m.seat;
        this.started = !!m.started;
        if (this._waitWelcome) this._waitWelcome(null, m.seat);
        break;
      case 'reject':
        if (this._waitWelcome) this._waitWelcome(mkErr(m.reason));
        break;
      case 'lobby':
        this.lobby = m.l;
        this.started = !!m.l.started;
        this._emit('lobby', m.l);
        break;
      case 'state':
        this.lastState = m.s;
        this._emit('state', m.s, this.seat);
        break;
      case 'start':
        this.started = true;
        this._emit('start');
        break;
      case 'chat':
        this._emit('chat', { seat: m.seat, name: m.name, text: m.text });
        break;
      case 'ping': this._out(c, { t: 'pong', id: m.id, ts: this.now() }); break;
      case 'pong': this._pong(m.id, m.ts); break;
      case 'closed':
        this._leaving = true;
        this._setStatus('closed', { reason: 'host_left' });
        this._teardown();
        break;
      default: break;
    }
  };

  S._clientClosed = function (c) {
    if (c !== this.conn) return;
    this.conn = null;
    if (this._waitWelcome) { this._waitWelcome(mkErr('closed')); return; }
    this._startReconnect();
  };

  S._clientTick = function () {
    if (this.role !== 'client' || !this.conn) return;
    if (now() - this.lastHost > DEAD_MS) {
      var c = this.conn;
      this.conn = null;
      c.close();
      this._startReconnect();
    } else {
      this._out(this.conn, { t: 'hb' });
    }
  };

  S._startReconnect = function () {
    var self = this;
    if (this._reconnecting || this._leaving || this.role !== 'client') return;
    this._reconnecting = true;
    var n = 0;
    this._setStatus('reconnecting', { attempt: 0 });
    function tryOnce() {
      if (self.role !== 'client' || self._leaving) return;
      n++;
      self._setStatus('reconnecting', { attempt: n });
      self._connect().then(function (seat) {
        self._reconnecting = false;
        self._setStatus('connected', { seat: seat, restored: true });
      }, function (e) {
        if (self.role !== 'client' || self._leaving) return;
        var fatal = e.type === 'full' || e.type === 'started' || e.type === 'version' || e.type === 'bad_name';
        if (fatal || n >= RETRY_MAX) {
          self._reconnecting = false;
          self._setStatus('lost', { error: e });
        } else setTimeout(tryOnce, RETRY_MS);
      });
    }
    var wait = this._dropPause || Math.round(RETRY_MS / 2);
    this._dropPause = 0;
    setTimeout(tryOnce, wait);
  };

  /* ---------- 공통 ---------- */
  S.send = function (action) {
    if (this.role === 'host') {
      var a = clone(action);
      var self = this;
      defer(function () { self._emit('action', 0, a, self.name); });
      return true;
    }
    if (this.role === 'client' && this.conn && this.conn.open) return this._out(this.conn, { t: 'act', a: action });
    return false;
  };

  S.chat = function (text) {
    if (this.role === 'host') { this._relayChat(0, text); return true; }
    if (this.role === 'client' && this.conn) return this._out(this.conn, { t: 'chat', text: String(text == null ? '' : text).slice(0, CHAT_MAX) });
    return false;
  };

  S.ping = function (seat) {
    return this._pingRaw(seat).then(function (r) { return r.rtt; });
  };
  /* 핑 1회: {rtt, t0, t1, ts} — t0/t1은 내 시계(this.now), ts는 상대가 답할 때의 상대 시계 */
  S._pingRaw = function (seat) {
    var self = this;
    var c = this.role === 'host' ? (this.seats[seat] && this.seats[seat].conn) : this.conn;
    if (!c) return Promise.reject(mkErr('closed'));
    var id = ++this._pid;
    return new Promise(function (res, rej) {
      var p0 = performance.now();
      var t0 = self.now();
      var timer = setTimeout(function () { delete self._pend[id]; rej(mkErr('timeout')); }, 5000);
      self._pend[id] = function (ts) {
        clearTimeout(timer);
        var rtt = Math.round((performance.now() - p0) * 10) / 10;
        res({ rtt: rtt, t0: t0, t1: t0 + rtt, ts: ts });
      };
      self._out(c, { t: 'ping', id: id });
    });
  };
  S._pong = function (id, ts) {
    var f = this._pend[id];
    if (f) { delete this._pend[id]; f(ts); }
  };

  /* 시계: now()는 이 PC 시계(+시험용 clockSkew). hostNow()는 방장 시계 추정값 */
  S.now = function () { return Date.now() + this.skew; };
  S.hostNow = function () { return this.now() + this.clockOffset; };
  /* 방장 시계 오프셋 추정: 핑 n번 중 왕복이 가장 짧은 표본으로 offset = ts - (t0+t1)/2 */
  S.syncClock = function (n) {
    var self = this;
    if (this.role === 'host') { this.clockOffset = 0; this.clockRtt = 0; return Promise.resolve(0); }
    n = n || 5;
    var best = null;
    var i = 0;
    function one() {
      if (i++ >= n) {
        if (best) {
          self.clockOffset = Math.round(best.ts - (best.t0 + best.t1) / 2);
          self.clockRtt = best.rtt;
          self._emit('clock', { offset: self.clockOffset, rtt: best.rtt });
        }
        return Promise.resolve(self.clockOffset);
      }
      return self._pingRaw().then(function (r) {
        if (typeof r.ts === 'number' && (!best || r.rtt < best.rtt)) best = r;
        return one();
      }, function () { return one(); });
    }
    return one();
  };

  /* 끊김 시험: 클라이언트는 연결을 강제로 끊고 pauseMs 뒤 자동 재접속. 방장은 seat 번 자리를 끊음 */
  S.simulateDrop = function (arg) {
    if (this.role === 'client' && this.conn) {
      this._dropPause = arg || 0;
      this.conn.close();
      return true;
    }
    if (this.role === 'host' && this.seats[arg] && this.seats[arg].conn) {
      this.seats[arg].conn.close();
      return true;
    }
    return false;
  };

  S._teardown = function () {
    var c = this.conn;
    this.conn = null;
    if (c) c.close();
    this.t.destroy();
    this.t = makeTransport(this.mode, this.opts);
    var keepStatus = this.status;
    this._reset();
    this.status = keepStatus;
  };

  S.leave = function () {
    if (!this.role) return;
    this._leaving = true;
    if (this.role === 'host') {
      for (var i = 1; i < SEATS; i++) {
        var s = this.seats[i];
        if (s && s.connected) this._out(s.conn, { t: 'closed' });
      }
    } else if (this.conn) {
      this._out(this.conn, { t: 'bye' });
    }
    var self = this;
    setTimeout(function () { self._teardown(); self._setStatus('idle', { left: true }); }, 100);
  };

  /* ---------------- 공개 ---------------- */
  function create(opts) { return new Session(opts); }

  function urlMode() {
    try {
      var q = new URLSearchParams(location.search);
      if (q.get('local') === '1') return 'local';
      if (q.get('bc') === '1') return 'bc';
    } catch (e) { }
    return 'peer';
  }
  function urlPeerOpts() {
    // ?ps=host:port/path 로 자체 PeerServer 지정 (예: ?ps=localhost:9000/myapp)
    try {
      var ps = new URLSearchParams(location.search).get('ps');
      if (!ps) return null;
      var m = /^([^:/]+)(?::(\d+))?(\/.*)?$/.exec(ps);
      if (!m) return null;
      return { host: m[1], port: m[2] ? +m[2] : 443, path: m[3] || '/', secure: location.protocol === 'https:' };
    } catch (e) { return null; }
  }

  function localTrio(names, opts) {
    names = names || ['가', '나', '다'];
    var o = Object.assign({ transport: 'local', persistToken: false }, opts || {});
    var a = create(o), b = create(o), c = create(o);
    return a.host(names[0]).then(function (code) {
      return b.join(code, names[1]).then(function () { return c.join(code, names[2]); });
    }).then(function () {
      if (!o.requireSpots || o.autoSpots === false) return [a, b, c];
      var spots = (opts && opts.spots) || [0, 1, 2];
      [a, b, c].forEach(function (n, i) { n.pickSpot(spots[i]); });
      return new Promise(function (res) {
        var t0 = Date.now();
        (function poll() {
          if ((a.lobby && a.lobby.canStart) || Date.now() - t0 > 3000) res([a, b, c]);
          else setTimeout(poll, 10);
        })();
      });
    });
  }

  var mode = urlMode();
  var def = create({ transport: mode, persistToken: true, requireSpots: true, peer: urlPeerOpts() || undefined });
  def.create = create;
  def.localTrio = localTrio;
  def.normalizeCode = normalizeCode;
  def.isValidCode = isValidCode;
  def.loadPeerJS = loadPeerJS;
  def.REASON_KO = REASON_KO;
  def.CODE_CHARS = CODE_CHARS;
  def.ID_PREFIX = ID_PREFIX;
  def.SEATS = SEATS;
  def.VERSION = VERSION;
  def.Session = Session;
  global.Net = def;

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', function () { try { if (def.role) def.leave(); } catch (e) { } });
  }
})(typeof window !== 'undefined' ? window : globalThis);
