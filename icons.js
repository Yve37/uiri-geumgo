/*
 * trio/game/icons.js — 의리 금고 아이콘 한 벌 (직접 그린 인라인 SVG, 이모지 대신)
 * 규칙(05-art-ux.md 16절): 48 격자 · 여백 3 · 외곽선 #07080f 3 단위 하나 · 둥근 모서리 · 평면 색(게임 토큰)
 *   · 밝은 면 1개(왼쪽 위 빛) · 어두운 면 1개(오른쪽 아래) · 24px 검은 실루엣으로 구별될 것
 *   TrioIcons.svg(name, opts)  → '<svg class="ic ic--name">…</svg>' (opts.cls: 덧붙일 클래스)
 *   TrioIcons.names            → 아이콘 이름 목록
 *   TrioIcons.uri(name)        → CSS용 data URI
 *   TrioIcons.tractor()        → { back, front } 경운기 그림 두 겹(사이에 탑승자 HTML)
 *   TrioIcons.scene()          → 밤길 배경(별·달·먼 산·전봇대·길) HTML
 *   TrioIcons.hydrate(root)    → [data-ic] [data-tractor] [data-scene] 채우기
 * 브라우저: window.TrioIcons (ui.js보다 먼저 읽음)
 */
(function (root) {
  'use strict';

  var K = '#07080f';
  var C = {
    gold: '#ffc93c', goldD: '#c98a12', red: '#ff3d3d', blue: '#3d8bff', navy: '#1d3f8f', green: '#5ad17a',
    cream: '#fff6dc', glove: '#fbf7ee', p0: '#ff8a2b', p1: '#20c6b6', p2: '#a76bff', panel: '#2b3260', panel2: '#4a5285',
    steel: '#8a90ad', iron: '#3b3f52', tan: '#c9955a', tanD: '#a8743c', wood: '#8a5a32', brick: '#d0643c',
    sky: '#bfe6ff', water: '#7cc8ff', pink: '#ff8fb8', denim: '#4a78d6', engine: '#d14a3a'
  };

  /* ---------- 그리기 도우미 (모두 바깥 g의 외곽선 3을 물려받음) ---------- */
  function P(d, f) { return '<path d="' + d + '" fill="' + (f || 'none') + '"/>'; }
  function Ci(x, y, r, f) { return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + (f || 'none') + '"/>'; }
  function El(x, y, rx, ry, f) { return '<ellipse cx="' + x + '" cy="' + y + '" rx="' + rx + '" ry="' + ry + '" fill="' + (f || 'none') + '"/>'; }
  function R(x, y, w, h, rx, f) { return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + rx + '" fill="' + (f || 'none') + '"/>'; }
  /* 밝은 면: 흰색 반투명, 외곽선 없음 */
  function HI(x, y, rx, ry, rot) {
    return '<ellipse cx="' + x + '" cy="' + y + '" rx="' + rx + '" ry="' + ry + '"' + (rot ? ' transform="rotate(' + rot + ' ' + x + ' ' + y + ')"' : '') + ' fill="#fff" fill-opacity=".6" stroke="none"/>';
  }
  /* 어두운 면: 검정 반투명, 외곽선 없음 */
  function SH(d) { return '<path d="' + d + '" fill="' + K + '" fill-opacity=".24" stroke="none"/>'; }
  /* 굵은 막대(외곽선 + 속 색): 속 폭 w, 외곽선까지 w+6 */
  function CAP(d, w, f) {
    return '<path d="' + d + '" fill="none" stroke="' + K + '" stroke-width="' + (w + 6) + '"/>' +
      '<path d="' + d + '" fill="none" stroke="' + f + '" stroke-width="' + w + '"/>';
  }
  function poly(pts, f) { return '<polygon points="' + pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') + '" fill="' + f + '"/>'; }
  function starPts(cx, cy, Ro, Ri, n) {
    var pts = [];
    for (var i = 0; i < n * 2; i++) {
      var a = -Math.PI / 2 + i * Math.PI / n;
      var r = i % 2 ? Ri : Ro;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return pts;
  }
  function cogPts(cx, cy, ro, ri, t) {
    var pts = [];
    var step = Math.PI * 2 / t;
    for (var i = 0; i < t; i++) {
      var a = i * step;
      [[-0.3, ri], [-0.16, ro], [0.16, ro], [0.3, ri]].forEach(function (q) {
        var b = a + q[0] * step;
        pts.push([cx + q[1] * Math.cos(b), cy + q[1] * Math.sin(b)]);
      });
    }
    return pts;
  }
  function octPts(cx, cy, r) {
    var pts = [];
    for (var i = 0; i < 8; i++) {
      var a = Math.PI / 8 + i * Math.PI / 4;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return pts;
  }
  /* 장갑 소매 색: 부모 CSS 변수 --cuff (없으면 금색) */
  function cuff(x, y, w, h) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="2.5" style="fill:var(--cuff,#ffc93c)"/>';
  }
  /* 돈 자루 모양(가방 · 탈출 차 짐) */
  function sack(fill) {
    return P('M17 18 C9 22 6 31 8 37 C10 43 16 45 24 45 C32 45 38 43 40 37 C42 31 39 22 31 18 Z', fill || C.tan) +
      SH('M37.5 26 C41 33 40 41 30 43 C36 39 38.5 33 37.5 26 Z') +
      HI(13.5, 30, 2.4, 5, 20) +
      P('M18 18 L13 8 C16.5 8.5 18.5 9.5 20 11 L24 5 L28 11 C29.5 9.5 31.5 8.5 35 8 L30 18 Z', fill || C.tan) +
      R(15, 15, 18, 5, 2.5, C.gold);
  }

  /* ---------- 아이콘 ---------- */
  var D = {
    /* 돈 자루: 묶은 목 + $ */
    money: function () {
      return sack() + P('M28.5 27 C27.5 25.3 26 24.6 24 24.6 C21.3 24.6 19.6 26 19.6 28.2 C19.6 33.2 28.4 31 28.4 36 C28.4 38.3 26.4 39.6 24 39.6 C21.6 39.6 20 38.6 19.2 37 M24 22 V42');
    },
    /* 나눔: 활짝 편 장갑 손 */
    share: function () {
      var f = [['M16 32 L9.5 25.5'], ['M18.5 24 L15.5 10'], ['M23.5 23 L23.5 9'], ['M28.5 24 L31 10.5'], ['M32 28 L38 17']];
      var out = '';
      f.forEach(function (x) { out += '<path d="' + x[0] + '" stroke="' + K + '" stroke-width="12"/>'; });
      f.forEach(function (x) { out += '<path d="' + x[0] + '" stroke="' + C.glove + '" stroke-width="6"/>'; });
      return out +
        P('M14 27 C14 21 34 20 34 27 L34 34 C34 39 30 41 24 41 C18 41 14 39 14 34 Z', C.glove) +
        P('M19.5 32.5 C22.5 34.5 26 34.5 29 32.5') +
        SH('M33 29.5 C33.6 35.5 31 39.4 25 40 C30 38 32 34.5 33 29.5 Z') +
        HI(14.5, 13.5, 1.3, 2.6, -12) +
        cuff(15, 38, 18, 7);
    },
    /* 챙김: 꽉 쥔 장갑 주먹(손가락 마디 4 + 엄지) */
    take: function () {
      var out = P('M10 21 C10 16 13 14 16 14 L33 14 C36 14 38 16 38 21 L38 33 C38 38 35 40 30 40 L18 40 C13 40 10 38 10 33 Z', C.glove);
      [14, 20.7, 27.4, 34].forEach(function (x) {
        out += '<path d="M' + x + ' 17.5 V26" stroke="' + K + '" stroke-width="12"/><path d="M' + x + ' 17.5 V26" stroke="' + C.glove + '" stroke-width="6"/>';
      });
      return out +
        '<path d="M12.5 32 L28.5 29" stroke="' + K + '" stroke-width="13"/><path d="M12.5 32 L28.5 29" stroke="' + C.glove + '" stroke-width="7"/>' +
        SH('M37 30 C37 36 34.5 39 29.5 39.5 C33.5 37.5 36 34.5 37 30 Z') +
        HI(13, 18.5, 1.4, 3, 0) +
        cuff(14, 38, 20, 7);
    },
    /* 경보: 경광등 돔 + 빛살 */
    alarm: function () {
      return CAP('M24 7.5 V11 M10.5 12.5 L13.5 15.5 M37.5 12.5 L34.5 15.5 M7.5 28 H10 M40.5 28 H38', 3, C.gold) +
        P('M13 36 V28 C13 20.5 18 16 24 16 C30 16 35 20.5 35 28 V36 Z', C.red) +
        SH('M33 24.5 C34 28.5 34 32.5 33.5 35 L29 35 C31 32 32.3 28.5 33 24.5 Z') +
        HI(19, 25, 2.2, 4.6, 15) +
        R(8, 35, 32, 9, 3, C.steel);
    },
    /* 도청기: 헤드폰 */
    tap: function () {
      return CAP('M11 27 V24 C11 14.5 17 9.5 24 9.5 C31 9.5 37 14.5 37 24 V27', 4, C.steel) +
        R(13, 26, 5, 14, 2.5, C.iron) + R(30, 26, 5, 14, 2.5, C.iron) +
        R(4.5, 23, 11, 19, 5, C.green) + R(32.5, 23, 11, 19, 5, C.green) +
        SH('M41.5 30 V37.5 C41.5 39.5 40.3 40.5 38.5 40.5 C40.5 38.5 41 34.5 41.5 30 Z') +
        HI(8.5, 29, 1.5, 3.4, 0);
    },
    /* 접착 테이프: X자로 붙인 테이프 두 줄(돋보기와 실루엣이 겹치지 않게) */
    tape: function () {
      var a = 'M10 11 L38 37', b = 'M38 11 L10 37';
      function strip(d) {
        return '<path d="' + d + '" stroke="' + K + '" stroke-width="17" stroke-linecap="butt"/>' +
          '<path d="' + d + '" stroke="#e9dcae" stroke-width="11" stroke-linecap="butt"/>';
      }
      return strip(b) + strip(a) +
        '<path d="M15 15.6 L33 32.4" stroke="#fff6dc" stroke-width="3" stroke-linecap="round" fill="none"/>' +
        '<path d="M33.5 15.2 L28 20.3 M19.5 28.1 L14.5 32.8" stroke="#c9b676" stroke-width="3" stroke-linecap="round" fill="none"/>';
    },
    /* 몸수색: 돋보기 */
    frisk: function () {
      return CAP('M29.5 29.5 L39 39', 6, C.wood) +
        Ci(20, 20, 15, C.steel) + Ci(20, 20, 10, C.sky) +
        SH('M28.4 21 C28 25.5 25 28.6 20.5 29 C24.8 26.8 27.2 24.4 28.4 21 Z') +
        HI(16, 16, 2.2, 4.2, 45);
    },
    /* 버티기: 벽돌 벽 + 버팀목 */
    hold: function () {
      return R(5, 8, 38, 33, 3, C.brick) +
        P('M5 19 H43 M5 30 H43 M17 8 V19 M31 8 V19 M11 19 V30 M24 19 V30 M37 19 V30 M17 30 V41 M31 30 V41') +
        SH('M31.5 31.5 H41.5 V38 C41.5 39 40.8 39.5 40 39.5 H31.5 Z') +
        HI(10.5, 13.5, 3, 1.5, 0) +
        CAP('M7 44 L20 31', 4, C.tan);
    },
    /* 주머니(이중 바닥 · 비밀): 청바지 주머니 + 엿보는 금화 */
    pocket: function () {
      return Ci(30, 10, 7, C.gold) +
        P('M9 10 H39 V29 C39 35 32 40 24 43 C16 40 9 35 9 29 Z', C.denim) +
        P('M9 16 H39') +
        SH('M37.5 27 C37.5 33 31.5 37 26 39.5 C31 35.5 35.5 31.5 37.5 27 Z') +
        HI(14, 24, 2, 4.5, 0);
    },
    /* 장비 뒷면: 카드 + 톱니 */
    gear: function () {
      return R(8, 4, 32, 40, 5, C.panel) +
        poly(cogPts(24, 24, 12.5, 9, 8), C.gold) + Ci(24, 24, 4, C.panel) +
        SH('M33 26 C32 31 28.5 33.5 24.5 34 C28.5 32 31 29.5 33 26 Z') +
        HI(13, 10, 1.6, 3, 0);
    },
    /* 카드 뒷면(덱) */
    card: function () {
      return '<g transform="rotate(-16 18 26)">' + R(6, 9, 22, 32, 4, C.cream) + '</g>' +
        '<g transform="rotate(12 30 24)">' + R(17, 6, 24, 34, 4, C.panel) + Ci(29, 23, 7.5, C.gold) +
        '<text x="29" y="27" text-anchor="middle" font-size="10" font-family="Black Han Sans, Malgun Gothic, sans-serif" fill="' + K + '" stroke="none">金</text>' +
        SH('M38 10 V36 C38 37.2 37.2 38 36 38 H34 C36 36.5 36.4 35 36.4 33 V10 Z') + '</g>' +
        HI(10.5, 16, 1.3, 3, -16);
    },
    /* 경찰: 모자 + 배지 */
    cop: function () {
      return P('M5 18 C5 11 15 8 24 8 C33 8 43 11 43 18 L36 27 H12 Z', C.blue) +
        R(11, 26, 26, 7, 2, C.navy) +
        P('M10 33 H38 C38 38 32 41 24 41 C16 41 10 38 10 33 Z', C.iron) +
        poly(starPts(24, 17.5, 6.5, 3, 5), C.gold) +
        SH('M36 35 C34 38.5 30 39.5 26 39.8 C30 38 33 37 36 35 Z') +
        HI(11.5, 15, 2.6, 1.5, -20);
    },
    /* 자전거 */
    bike: function () {
      return '<circle cx="12.5" cy="33.5" r="7.5" fill="' + C.iron + '" stroke-width="5"/><circle cx="35.5" cy="33.5" r="7.5" fill="' + C.iron + '" stroke-width="5"/>' +
        Ci(12.5, 33.5, 2, C.steel) + Ci(35.5, 33.5, 2, C.steel) +
        CAP('M12.5 33.5 L23 33.5 L19 21 Z M19 21 L32 21 L23 33.5 M32 21 L35.5 33.5', 3, C.blue) +
        CAP('M15 17.5 H22', 3, C.iron) + CAP('M31 21 L32 13.5 H37', 3, C.iron) +
        SH('M40.5 35 C39.5 38.5 37 40 34 40 C36.6 38.8 38.8 37.4 40.5 35 Z') +
        HI(25.5, 19.6, 2.6, 0.9, 0);
    },
    /* 바구니 */
    basket: function () {
      return CAP('M12 21 C12 8 36 8 36 21', 3, C.tanD) +
        P('M6.5 22 H41.5 L38 42 C37.8 43.2 37 44 35.8 44 H12.2 C11 44 10.2 43.2 10 42 Z', C.tan) +
        P('M17 26 L18 44 M24 26 V44 M31 26 L30 44 M8.5 34 H39.5') +
        R(5, 18.5, 38, 6.5, 3, C.tanD) +
        SH('M40 27 L36.8 41.5 C36.6 42.3 36 42.6 35.4 42.6 H33 L37 27 Z') +
        HI(12, 30, 1.5, 3, 0);
    },
    /* 열쇠(방장) */
    key: function () {
      return CAP('M18 18 L38 38', 4, C.gold) + CAP('M30 30 L34 26 M35.5 35.5 L39.5 31.5', 3, C.gold) +
        Ci(15, 15, 10, C.gold) + Ci(13.5, 13.5, 3.5, C.panel) +
        SH('M23.5 17 C22.5 22 18.5 25 13.5 24.8 C18.5 23 21.5 20.5 23.5 17 Z') +
        HI(10, 18.5, 1.3, 2.5, 30);
    },
    /* 초시계 */
    timer: function () {
      return R(20, 3.5, 8, 5, 2, C.steel) + R(22, 7.5, 4, 4.5, 1, C.steel) + CAP('M36 12.5 L38.5 10', 4, C.steel) +
        Ci(24, 27.5, 16.5, C.steel) + Ci(24, 27.5, 12, C.cream) +
        P('M24 17 V19 M34 27.5 H32 M24 38 V36 M14 27.5 H16 M24 27.5 V20.5 M24 27.5 L29.5 30.5') +
        SH('M38 31 C36.5 38 31 42.5 24.5 43.4 C31 41 35.6 37 38 31 Z') +
        HI(10.8, 22, 1.5, 3.6, 20);
    },
    pause: function () {
      return R(11, 9, 10, 30, 3, C.cream) + R(27, 9, 10, 30, 3, C.cream) +
        SH('M35.5 30 V36 C35.5 37 34.8 37.6 34 37.6 H31 C33.5 36.5 35 34 35.5 30 Z') +
        HI(14.5, 14.5, 1.3, 2.8, 0);
    },
    /* 자물쇠 */
    lock: function () {
      return CAP('M15.5 23 V17 C15.5 11.5 19 8 24 8 C29 8 32.5 11.5 32.5 17 V23', 4, C.steel) +
        R(9, 21, 30, 23, 5, C.gold) +
        P('M21.5 30 A2.5 2.5 0 1 1 26.5 30 L25.6 37 H22.4 Z', K) +
        SH('M37.5 29 V39 C37.5 41 36.4 42.5 34 42.5 H30 C34 41 36.5 38 37.5 29 Z') +
        HI(13.5, 26.5, 1.5, 3, 0);
    },
    /* 별(딴 것 / 못 딴 것) */
    star: function () {
      return poly(starPts(24, 25.5, 21, 10, 5), C.gold) +
        SH('M33.5 29 L37.5 41 L29 35.5 Z') +
        HI(19.5, 19, 1.8, 3.6, 30);
    },
    starOff: function () {
      return poly(starPts(24, 25.5, 21, 10, 5), '#3b4166') +
        SH('M33.5 29 L37.5 41 L29 35.5 Z') +
        HI(19.5, 19, 1.4, 2.8, 30).replace('.6', '.18');
    },
    /* 소리 켬 · 끔 */
    soundOn: function () {
      return P('M6 19 H14 L24 10 V38 L14 29 H6 C5 29 4.5 28.5 4.5 27.5 V20.5 C4.5 19.5 5 19 6 19 Z', C.cream) +
        CAP('M30 18 C33 21 33 27 30 30', 3, C.gold) + CAP('M35 13 C40.5 19 40.5 29 35 35', 3, C.gold) +
        SH('M22.5 14 V34.5 L19.5 32 V16.5 Z') +
        HI(8.5, 22.5, 1.2, 2.2, 0);
    },
    soundOff: function () {
      return P('M6 19 H14 L24 10 V38 L14 29 H6 C5 29 4.5 28.5 4.5 27.5 V20.5 C4.5 19.5 5 19 6 19 Z', C.cream) +
        CAP('M30.5 18 L41.5 30 M41.5 18 L30.5 30', 3, C.red) +
        SH('M22.5 14 V34.5 L19.5 32 V16.5 Z') +
        HI(8.5, 22.5, 1.2, 2.2, 0);
    },
    /* 물음표(한 장 규칙) */
    help: function () {
      return CAP('M16.5 17 C16.5 11 20.5 7.5 25 7.5 C30 7.5 33 11 33 15.5 C33 20 29.5 21.5 27 23.5 C25.3 24.9 24.5 26.2 24.5 29.5', 5, C.gold) +
        Ci(24.5, 39, 4.8, C.gold) +
        HI(21.5, 9.8, 1.2, 2, 60);
    },
    /* 엄지 척(결정) */
    thumb: function () {
      return P('M12 24 H19.5 L22 15 C22.6 11 26 9 28.2 11 C29.8 12.6 29.3 15.3 28.7 18 L28 22 H38 C41 22 42.6 25 41 27.5 C42.6 29 42.6 32 40.6 33 C41.9 35 41 38 38.6 38.5 C39 41 37 43 35 43 H12 Z', C.glove) +
        P('M32 27.5 H40.5 M32 33 H40 M32 38.5 H38') +
        cuff(5, 23, 8, 20) +
        SH('M39 39 C38.2 41.5 36.6 42 35 42 H29.5 C34 41 37 40.2 39 39 Z') +
        HI(25, 14.5, 1.3, 2.6, 15);
    },
    /* 확인(착석 · 재접속) */
    check: function () {
      return CAP('M9 25 L19.5 35 L39 13', 5, C.green) + HI(11.5, 24.5, 1.2, 1.2, 0);
    },
    /* 연결 끊김: 신호 막대 + 빗금 */
    offline: function () {
      return R(6, 32, 7, 10, 2, C.cream) + R(16, 25, 7, 17, 2, C.cream) + R(26, 17, 7, 25, 2, C.cream) + R(36, 9, 7, 33, 2, C.cream) +
        SH('M41.5 30 V40 C41.5 40.6 41 41 40.5 41 H38.5 C40.5 38 41 34 41.5 30 Z') +
        HI(39.5, 13.5, 1, 2.2, 0) +
        CAP('M8.5 9.5 L39.5 40.5', 3, C.red);
    },
    /* 관전: 눈 */
    eye: function () {
      return P('M4.5 24 C10 14 17 10.5 24 10.5 C31 10.5 38 14 43.5 24 C38 34 31 37.5 24 37.5 C17 37.5 10 34 4.5 24 Z', C.cream) +
        Ci(24, 24, 9, C.blue) + '<circle cx="24" cy="24" r="4" fill="' + K + '" stroke="none"/>' +
        SH('M38.5 28 C34.5 33 29.5 35.5 24 35.8 C30 34 35 31.5 38.5 28 Z') +
        HI(20.8, 20.8, 2.2, 2.2, 0);
    },
    /* 혼자 하기: 접힌 지도 */
    map: function () {
      return P('M5 12 L17 8 L31 12 L43 8 V36 L31 40 L17 36 L5 40 Z', C.cream) +
        SH('M17.5 8.6 L30.5 12.4 V39.4 L17.5 35.6 Z') +
        P('M17 8 V36 M31 12 V40') +
        '<path d="M9 32 C14 26 19.5 30 23.5 24 C26.5 19.5 29.5 21.5 33 18.5" stroke="' + C.red + '" stroke-dasharray="3 3.5"/>' +
        CAP('M35 13 L40 18 M40 13 L35 18', 2, C.red) +
        HI(9.5, 18, 1.3, 3, 0);
    },
    /* 친구와 하기: 양말 복면 둘 */
    friends: function () {
      return Ci(31, 19, 11, C.p1) + R(20.5, 15, 21, 7, 3, '#14857a') + Ci(27.5, 18.5, 2, '#fff') + Ci(35, 18.5, 2, '#fff') +
        Ci(18, 30, 13, C.p0) + R(5.5, 25, 25, 8, 3, '#b85a14') + Ci(13.5, 29, 2.5, '#fff') + Ci(22.5, 29, 2.5, '#fff') +
        SH('M29.5 34 C27.5 40 22.5 42.5 17 42.6 C23 41 27 38 29.5 34 Z') +
        HI(10.5, 21.5, 1.8, 2.8, 35);
    },
    /* 그만하기: 문 + 나가는 화살표 */
    quit: function () {
      return R(7, 6, 20, 36, 2.5, C.tan) + Ci(22, 25, 1.2, K) +
        SH('M24.5 8.5 V39.5 H21.5 C23.5 37 24 33 24 29 V8.5 Z') +
        HI(11, 12, 1.4, 3, 0) +
        CAP('M21 24 H39 M33.5 18 L39.5 24 L33.5 30', 3, C.gold);
    },
    /* 뒤로 */
    back: function () {
      return P('M33 8 V40 L9 24 Z', C.cream) + SH('M31.5 30 V37.3 L25 33 Z') + HI(28.5, 16, 1.3, 2.5, 0);
    },
    /* 부추기기: 불꽃 */
    fire: function () {
      return P('M24 44 C14 44 8 37 9.5 29 C11 22 17 19 16.5 9 C23 12 27.5 18 27.5 24 C29.5 21.5 30.5 18 30 14.5 C36.5 19 40.5 27 38.5 34 C36.8 40 31 44 24 44 Z', '#ff6a2b') +
        '<path d="M24 41 C19.5 41 17 37.5 18 33.5 C19 29.5 22.5 28.5 22.5 23.5 C27 27 30.5 30.5 29.5 35.5 C28.8 39 26.5 41 24 41 Z" fill="' + C.gold + '" stroke="none"/>' +
        SH('M37 31 C37 37 33 42 27 43 C32 40 35.5 36 37 31 Z') +
        HI(13.5, 29, 1.4, 3, 20);
    },
    /* 말리기: 멈춤 팔각 표지 */
    stop: function () {
      return poly(octPts(24, 24, 20), C.red) + R(12.5, 20.5, 23, 7, 2.5, '#fff') +
        SH('M40 30 L32.5 40.5 H27 L37.5 29 Z') +
        HI(15.5, 12.5, 3, 1.4, -22);
    },
    /* 땀방울 */
    drop: function () {
      return P('M24 5 C24 5 37 20 37 30 C37 38 31 43 24 43 C17 43 11 38 11 30 C11 20 24 5 24 5 Z', C.water) +
        SH('M35 32 C34 38 30 41 25 41.5 C30 39 33 36 35 32 Z') +
        HI(17.8, 30, 2, 4.3, 20);
    },
    /* 하트(글자색) */
    heart: function () {
      return '<path d="M24 42 C24 42 6 31 6 18 C6 11 11 7 16 7 C20 7 22.5 9.5 24 12 C25.5 9.5 28 7 32 7 C37 7 42 11 42 18 C42 31 24 42 24 42 Z" fill="currentColor"/>' +
        SH('M40 22 C38 31 30 37 26 39.5 C32 34 37 28 40 22 Z') +
        HI(14, 15, 2.5, 4, -30);
    },
    /* 작은 경운기 */
    tractor: function () {
      return CAP('M22 18 V8.5', 2.5, C.iron) + CAP('M32 19 L41 11.5', 2.5, C.steel) +
        R(17, 17, 18, 14, 3, C.engine) +
        '<circle cx="15" cy="32" r="10" fill="' + C.iron + '" stroke-width="3"/>' + Ci(15, 32, 4, C.gold) +
        '<circle cx="36.5" cy="38" r="5.5" fill="' + C.iron + '"/>' + Ci(36.5, 38, 1.8, C.steel) +
        SH('M33.5 22 V28.5 C33.5 29.4 32.9 30 32 30 H29 C31.5 28.5 33 25.5 33.5 22 Z') +
        HI(21, 20.5, 2, 1.1, 0);
    },
    /* 왕관(1위) */
    crown: function () {
      return P('M7 36 L5 14 L15 23 L24 9 L33 23 L43 14 L41 36 Z', C.gold) + R(7, 34.5, 34, 8, 2.5, C.goldD) + Ci(24, 27, 3, C.red) +
        SH('M39.5 22 L38.3 34 H33 Z') + HI(11.5, 24, 1.3, 3, -10);
    },
    /* 주의 */
    warn: function () {
      return P('M24 5 L44 40 C44.5 41.5 43.5 43 42 43 H6 C4.5 43 3.5 41.5 4 40 Z', C.gold) +
        '<rect x="21.5" y="16" width="5" height="15" rx="2.5" fill="' + K + '" stroke="none"/><circle cx="24" cy="36.5" r="2.8" fill="' + K + '" stroke="none"/>' +
        SH('M37 32 L41.5 40.5 H33 Z') + HI(17, 22, 1.2, 3, 30);
    },
    /* 주사위(프리셋) */
    dice: function () {
      var pip = function (x, y) { return '<circle cx="' + x + '" cy="' + y + '" r="2.3" fill="' + K + '" stroke="none"/>'; };
      return P('M24 5 L42 14 L24 23 L6 14 Z', C.cream) + P('M6 14 L24 23 V43 L6 34 Z', '#efe3c2') + P('M24 23 L42 14 V34 L24 43 Z', '#d8c89c') +
        pip(24, 14) + pip(11, 22) + pip(19, 34) + pip(29.5, 27) + pip(36.5, 23) + pip(29.5, 37) + pip(36.5, 33) +
        HI(16, 12, 3, 1.3, 25);
    },
    /* 양말(꾸미기) */
    sock: function () {
      return P('M14 5 H31 V24 L37.5 30 C41.5 34 40.5 41 35.5 43 C31.5 44.6 27.5 43 24.5 40 L16.5 32 C14.5 30 14 29 14 27 Z', C.p0) +
        R(13, 5, 19, 7, 2.5, C.cream) + CAP('M18 19 H27', 2, C.cream) +
        SH('M38.5 35 C38.5 39 36 42 32 42.4 C35.5 40.5 37.5 38 38.5 35 Z') + HI(18, 27, 1.2, 2.6, 0);
    },
    /* 다음 목표: 과녁 + 다트 */
    target: function () {
      return Ci(22, 26, 17, C.cream) + Ci(22, 26, 11, C.red) + Ci(22, 26, 5, C.cream) +
        SH('M37 30 C35.5 37 29.5 41.5 22.5 42.4 C29.5 40 34.5 36 37 30 Z') +
        HI(13, 17, 2, 3.4, 40) +
        CAP('M22 26 L36.5 11.5', 2, C.iron) + P('M34 9.5 L38.5 5 L42.5 9.5 L38.5 13.5 Z', C.p2);
    },
    /* NPC 소품 */
    honey: function () {
      return P('M10 18 C8 24 8 36 12 41 C14 43.5 18 44 24 44 C30 44 34 43.5 36 41 C40 36 40 24 38 18 Z', C.gold) +
        R(9, 8, 30, 10, 3, C.wood) + P('M14 18 V24 C14 26.5 18 26.5 18 24 V18', C.goldD) +
        SH('M36.5 27 C37 35 34.5 41 28 42.5 C33 39 35.5 34 36.5 27 Z') + HI(14.5, 31, 1.8, 4.5, 0);
    },
    acorn: function () {
      return CAP('M24 11 C24 8.5 25 7 27.5 6.5', 2.5, C.wood) +
        P('M11 22 C11 34 17 43 24 43 C31 43 37 34 37 22 Z', '#c97a3a') +
        P('M8 22 C8 14 15 10.5 24 10.5 C33 10.5 40 14 40 22 C40 24 39 25 37 25 H11 C9 25 8 24 8 22 Z', '#7a4a24') +
        SH('M35 28 C34 36 30 41 25.5 42 C29.5 38.5 33 34 35 28 Z') + HI(16, 31, 1.6, 4, 0);
    },
    flower: function () {
      var out = '';
      for (var i = 0; i < 5; i++) {
        var a = -Math.PI / 2 + i * Math.PI * 2 / 5;
        out += Ci((24 + 10.5 * Math.cos(a)).toFixed(1), (25 + 10.5 * Math.sin(a)).toFixed(1), 8, C.pink);
      }
      return out + Ci(24, 25, 6, C.gold) + SH('M34 32 C33 37 30 39.5 26.5 40 C29.5 38 32 35.5 34 32 Z') + HI(21, 12.5, 1.8, 2.5, 0);
    },
    gradcap: function () {
      return P('M12 22 V31 C12 35 18 37 24 37 C30 37 36 35 36 31 V22 L24 27 Z', C.panel2) +
        P('M24 9 L44 18 L24 27 L4 18 Z', C.panel2) +
        CAP('M24 18 L39 22 V32', 1.5, C.gold) + Ci(39, 34.5, 2.6, C.gold) +
        SH('M34.5 28 V31 C34.5 33.5 30 35.3 26 35.6 C30.5 34 33 31.5 34.5 28 Z') + HI(15, 16.5, 3, 1.3, 20);
    },
    /* 금고(도시 지도) */
    mailbox: function () {
      return P('M11 18 C11 10 17 6.5 24 6.5 C31 6.5 37 10 37 18 V40 H11 Z', C.red) +
        R(16, 16.5, 16, 4.5, 2, K) + R(16, 26, 16, 8, 2, C.cream) + R(8, 38.5, 32, 6, 2.5, C.iron) +
        SH('M35.5 24 V38.5 H31.5 C34 35 35 30 35.5 24 Z') + HI(15, 12.5, 1.5, 3, 20);
    },
    anchor: function () {
      return CAP('M24 14 V40 M16 20 H32 M8.5 28 C9.5 36.5 16 40.5 24 40.5 C32 40.5 38.5 36.5 39.5 28', 4, C.steel) +
        CAP('M24 6.5 A3.5 3.5 0 1 1 23.9 6.5', 3, C.steel) +
        CAP('M5.5 31 L8.5 27 L12 30.5 M42.5 31 L39.5 27 L36 30.5', 3, C.steel) +
        HI(22.8, 23, 0.7, 4, 0);
    },
    lantern: function () {
      return CAP('M24 4.5 V9', 2, C.goldD) + El(24, 25, 16, 14, C.red) +
        P('M24 11.5 V38.5 M16 13.5 C12 20 12 30 16 36.5 M32 13.5 C36 20 36 30 32 36.5') +
        R(17, 7.5, 14, 5, 2, C.goldD) + R(17, 37, 14, 5, 2, C.goldD) +
        SH('M37 27 C36 33 32 37 28 38 C31.5 35 34.5 31.5 37 27 Z') + HI(11.5, 22, 1.4, 3.2, 10);
    },
    slot: function () {
      return CAP('M41 30 V15', 2.5, C.steel) + Ci(41, 12, 3.5, C.red) +
        R(12, 5, 20, 7, 2, C.gold) + R(7, 10, 30, 32, 4, C.red) +
        R(11, 16, 22, 12, 2, C.cream) + Ci(16.5, 22, 2.4, C.gold) + Ci(22, 22, 2.4, C.gold) + Ci(27.5, 22, 2.4, C.gold) +
        R(14, 32, 16, 5, 2, K) +
        SH('M35.5 30 V39 C35.5 40 34.8 40.5 34 40.5 H30 C33 38.5 35 35 35.5 30 Z') + HI(10.5, 13.5, 1.2, 1.8, 0);
    },
    bank: function () {
      var cols = '';
      [9, 17.5, 26, 34.5].forEach(function (x) { cols += R(x, 20, 5, 17, 1, C.cream); });
      return cols + P('M5 17 L24 5.5 L43 17 Z', C.cream) + R(6, 15.5, 36, 5, 1.5, C.cream) + R(5, 36.5, 38, 7, 2, C.cream) +
        Ci(24, 12.5, 2.2, C.gold) +
        SH('M41 38.5 V41.5 H33 C36.5 40.8 39 40 41 38.5 Z') + HI(14, 11.5, 2.6, 1.1, -30);
    },
    train: function () {
      return R(10, 9, 7, 11, 1.5, C.iron) + R(6, 18, 24, 15, 5, C.blue) + R(27, 9, 15, 24, 2.5, C.red) + R(31, 13, 7, 7, 1.5, C.sky) +
        R(4, 31.5, 40, 5, 2, C.iron) +
        Ci(13, 38.5, 5, C.iron) + Ci(24, 38.5, 5, C.iron) + Ci(36, 38.5, 5, C.iron) +
        SH('M40.5 22 V31 H36.5 C38.5 29 40 26 40.5 22 Z') + HI(11.5, 22.5, 2.6, 1.2, 0);
    },
    /* 자전거 경찰(결과 화면 연출 · 120×96, 왼쪽으로 달림) */
    copRider: function () {
      var wheel = function (x) {
        return '<g class="cop-wheel"><circle cx="' + x + '" cy="74" r="15" fill="' + C.iron + '" stroke-width="6"/>' +
          P('M' + (x - 13) + ' 74 H' + (x + 13) + ' M' + x + ' 61 V87') + Ci(x, 74, 4, C.steel) + '</g>';
      };
      return wheel(24) + wheel(94) +
        CAP('M94 74 L62 74 L70 46 Z M70 46 L36 46 L62 74 M36 46 L24 74', 4, C.blue) +
        CAP('M36 46 L32 36 H24', 3, C.iron) + CAP('M66 42 H76', 3, C.iron) +
        P('M5 34 H33 L30 54 H8 Z', C.tan) + P('M12 34 L13 54 M19 34 V54 M26 34 L25 54') + R(3, 31, 32, 6, 3, C.tanD) +
        P('M13 32 C8 30 8 21 13 19 L11 13 L17 16 L19 11 L22 16 L28 13 L25 19 C30 21 30 30 25 32 Z', C.tan) +
        R(13, 17, 12, 4, 2, C.gold) +
        CAP('M74 46 L68 60 L63 73', 6, C.navy) +
        P('M64 46 C62 32 66 25 76 25 C85 25 89 32 87 46 Z', C.blue) + poly(starPts(80, 33, 3.6, 1.7, 5), C.gold) +
        CAP('M69 32 L48 40 L37 42', 5, C.blue) + Ci(35.5, 41.5, 3.8, C.glove) +
        Ci(76, 17, 10, '#ffd2a6') + Ci(69.5, 17.5, 1.6, K) + P('M68 23 C70 24.5 72 24.5 73.5 23.5') +
        P('M64 11 C64 4 88 3 88 9 L85 13 H66 Z', C.blue) + P('M61 13 H78 V16 H63 C61.6 16 61 15 61 14 Z', C.iron) +
        poly(starPts(77, 8.2, 3, 1.4, 5), C.gold) +
        SH('M86 34 C86.5 40 86 43 85 45 H80 C83 42 85 38 86 34 Z') + HI(68, 33, 1.6, 4, 15);
    }
  };
  var VB = { copRider: '0 0 120 96' };
  var names = Object.keys(D);

  function inner(name) {
    var f = D[name];
    if (!f) return '';
    return '<g fill="none" stroke="' + K + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">' + f() + '</g>';
  }
  var cache = {};
  function svg(name, opts) {
    opts = opts || {};
    if (!D[name]) return '';
    if (!cache[name]) cache[name] = inner(name);
    return '<svg class="ic ic--' + name + (opts.cls ? ' ' + opts.cls : '') + '" viewBox="' + (VB[name] || '0 0 48 48') + '" aria-hidden="true" focusable="false">' + cache[name] + '</svg>';
  }
  function uri(name) {
    var s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + (VB[name] || '0 0 48 48') + '">' + inner(name) + '</svg>';
    return 'url("data:image/svg+xml,' + encodeURIComponent(s).replace(/'/g, '%27') + '")';
  }

  /* ---------- 경운기 (420×210, 오른쪽으로 달림, 땅 y=206) ---------- */
  function wheel(cls, cx, cy, r, rim, hub) {
    return '<g class="tractor__wheel ' + cls + '">' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="#555b78"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r - 4) + '" stroke-width="7" stroke-dasharray="5 6" fill="none"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + Math.round(r * 0.56) + '" fill="' + rim + '"/>' +
      P('M' + (cx - r * 0.56) + ' ' + cy + ' H' + (cx + r * 0.56) + ' M' + cx + ' ' + (cy - r * 0.56) + ' V' + (cy + r * 0.56)) +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + Math.round(r * 0.2) + '" fill="' + hub + '"/>' +
      '<ellipse cx="' + (cx - r * 0.3) + '" cy="' + (cy - r * 0.32) + '" rx="' + (r * 0.1) + '" ry="' + (r * 0.05) + '" fill="#fff" fill-opacity=".5" stroke="none"/>' +
      '</g>';
  }
  function bagShape(cx, base, h) {
    var s = h / 40;
    return '<g class="tractor__sack" transform="translate(' + (cx - 24 * s) + ' ' + (base - 45 * s) + ') scale(' + s + ')"><g stroke-width="' + (3 / s).toFixed(2) + '">' + sack() + '</g></g>';
  }
  function tractor() {
    var G = '<g fill="none" stroke="' + K + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">';
    var back = '<svg class="tractor__art tractor__art--back" viewBox="0 0 420 210" aria-hidden="true">' + G +
      '<polygon class="tractor__glow" points="398,78 520,46 520,124 398,94" fill="' + C.gold + '" fill-opacity=".22" stroke="none"/>' +
      '<g class="tractor__body">' +
      R(-40, 90, 302, 30, 5, '#6f4b2c') +
      '<g class="tractor__sacks">' + bagShape(-18, 112, 54) + bagShape(10, 108, 38) + '</g>' +
      CAP('M256 140 L296 140', 5, C.iron) +
      R(282, 156, 9, 36, 3, '#1b1d29') +
      R(278, 128, 104, 12, 3, C.iron) +
      R(286, 72, 84, 58, 8, C.engine) +
      P('M336 82 V118 M346 82 V118 M356 82 V118') +
      SH('M366 98 V122 C366 125 364 127 361 127 H350 C358 124 364 113 366 98 Z') +
      '<ellipse cx="298" cy="80" rx="6" ry="3" fill="#fff" fill-opacity=".5" stroke="none"/>' +
      R(292, 54, 58, 20, 8, '#e9e2cf') + R(304, 46, 10, 8, 2, C.iron) +
      '<ellipse cx="302" cy="60" rx="7" ry="2.2" fill="#fff" fill-opacity=".7" stroke="none"/>' +
      CAP('M340 54 V24', 5, C.iron) + R(333, 15, 14, 9, 2.5, C.iron) +
      R(368, 78, 14, 46, 3, C.iron) + P('M371 88 H379 M371 98 H379 M371 108 H379') +
      R(380, 80, 8, 10, 2, C.iron) + Ci(394, 86, 11, C.gold) + Ci(394, 86, 5, C.cream) +
      '<g class="tractor__fly">' + Ci(306, 108, 20, C.steel) + Ci(306, 108, 6, C.iron) + P('M306 90 V96 M306 120 V126 M288 108 H294 M318 108 H324') + '</g>' +
      '</g>' +
      wheel('tractor__wheel--front', 330, 166, 40, C.engine, C.gold) +
      '<g class="tractor__body">' +
      CAP('M287 160 C289 122 371 122 373 160', 5, C.engine) +
      CAP('M300 74 L270 58 L246 56', 5, C.iron) + CAP('M250 56 L240 56', 5, '#1b1d29') +
      CAP('M343 38 H358', 2, C.iron) +
      '<g class="tractor__lantern">' + P('M358 38 V46') + R(352, 45, 12, 4, 1.5, C.goldD) + El(358, 58, 8, 9, C.red) + R(352, 65, 12, 4, 1.5, C.goldD) +
      '<ellipse cx="355" cy="55" rx="1.6" ry="3" fill="#fff" fill-opacity=".6" stroke="none"/></g>' +
      '</g>' +
      [0, 1, 2].map(function () {
        return '<g class="tractor__smoke"><circle cx="340" cy="8" r="6" stroke-width="8"/><circle cx="340" cy="8" r="6" stroke="#d7dbea" stroke-width="3"/></g>';
      }).join('') +
      '</g></svg>';
    var front = '<svg class="tractor__art tractor__art--front" viewBox="0 0 420 210" aria-hidden="true">' + G +
      wheel('tractor__wheel--back', 100, 180, 25, C.steel, C.iron) +
      '<g class="tractor__body">' +
      R(-44, 146, 312, 10, 3, C.iron) +
      R(-40, 100, 302, 50, 5, '#a8713f') +
      P('M-40 117 H262 M-40 134 H262') +
      R(-40, 100, 12, 50, 3, '#7d4f27') + R(108, 100, 12, 50, 3, '#7d4f27') + R(250, 100, 12, 50, 3, '#7d4f27') +
      '<rect x="-24" y="104" width="128" height="4" rx="2" fill="#fff" fill-opacity=".3" stroke="none"/>' +
      '<rect x="124" y="104" width="122" height="4" rx="2" fill="#fff" fill-opacity=".3" stroke="none"/>' +
      SH('M262 105 V145 C262 147.5 260.5 149 258 149 H232 C248 146 258 128 260 105 Z') +
      '<g class="tractor__vault">' + Ci(-50, 120, 30, C.steel) + Ci(-50, 120, 21, '#b8bdd3') + Ci(-50, 120, 6, C.gold) +
      P('M-50 104 V110 M-50 130 V136 M-66 120 H-60 M-40 120 H-34') +
      '<ellipse cx="-62" cy="106" rx="5" ry="2.5" transform="rotate(-35 -62 106)" fill="#fff" fill-opacity=".6" stroke="none"/>' +
      CAP('M-80 104 L-18 132', 3, C.tan) + '</g>' +
      '</g>' +
      '</g></svg>';
    return { back: back, front: front };
  }

  /* ---------- 밤길 배경 (탈출 투표 화면 위 절반) ---------- */
  function rep(n, tile, fn) {
    var s = '';
    for (var i = 0; i < n; i++) s += '<g transform="translate(' + (i * tile) + ' 0)">' + fn() + '</g>';
    return s;
  }
  function scene() {
    var stars = [[90, 40, 5], [210, 22, 3.5], [330, 64, 4], [470, 30, 3], [560, 80, 4.5], [760, 26, 3.5], [880, 70, 3], [960, 34, 5], [1050, 96, 3.5], [700, 104, 3]];
    var starSvg = '<svg class="scene__stars" width="1240" height="140" aria-hidden="true">' + stars.map(function (s, i) {
      var x = s[0], y = s[1], r = s[2];
      return '<path class="scene__star" style="animation-delay:' + (i * 0.37).toFixed(2) + 's" d="M' + x + ' ' + (y - r * 2) + ' Q' + x + ' ' + y + ' ' + (x + r * 2) + ' ' + y + ' Q' + x + ' ' + y + ' ' + x + ' ' + (y + r * 2) + ' Q' + x + ' ' + y + ' ' + (x - r * 2) + ' ' + y + ' Q' + x + ' ' + y + ' ' + x + ' ' + (y - r * 2) + ' Z" fill="' + C.cream + '"/>';
    }).join('') + '</svg>';
    var moon = '<svg class="scene__moon" viewBox="0 0 90 90" aria-hidden="true"><circle cx="45" cy="45" r="43" fill="' + C.cream + '" fill-opacity=".08"/><circle cx="45" cy="45" r="36" fill="' + C.cream + '" fill-opacity=".1"/>' +
      '<g stroke="' + K + '" stroke-width="3">' +
      '<circle cx="45" cy="45" r="27" fill="' + C.cream + '"/>' +
      '<circle cx="37" cy="38" r="6" fill="#eadfbf" stroke="#cdbd8f" stroke-width="2.5"/>' +
      '<circle cx="54" cy="52" r="8" fill="#eadfbf" stroke="#cdbd8f" stroke-width="2.5"/>' +
      '<circle cx="40" cy="58" r="3.5" fill="#eadfbf" stroke="#cdbd8f" stroke-width="2"/>' +
      '<circle cx="57" cy="34" r="3" fill="#eadfbf" stroke="#cdbd8f" stroke-width="2"/>' +
      '<path d="M68 52 C64 64 54 71 43 71.5 C55 67 63 61 68 52 Z" fill="' + K + '" fill-opacity=".14" stroke="none"/>' +
      '<ellipse cx="30" cy="30" rx="3" ry="6" transform="rotate(40 30 30)" fill="#fff" fill-opacity=".7" stroke="none"/>' +
      '</g></svg>';
    var far = '<div class="scene__layer scene__layer--far" style="--tile:620px"><svg width="1860" height="130" aria-hidden="true">' + rep(3, 620, function () {
      return '<path d="M0 130 V78 C60 50 110 40 170 62 C220 80 250 44 320 30 C380 18 430 50 480 66 C530 82 570 60 620 78 V130 Z" fill="#212851" stroke="#2f3770" stroke-width="3"/>' +
        '<path d="M392 54 L404 44 L416 54 V66 H392 Z" fill="#2d3566" stroke="' + K + '" stroke-width="2"/><rect x="400" y="56" width="7" height="6" fill="' + C.gold + '" fill-opacity=".85"/>';
    }) + '</svg></div>';
    var mid = '<div class="scene__layer scene__layer--mid" style="--tile:310px"><svg width="1550" height="150" aria-hidden="true">' + rep(5, 310, function () {
      return '<path d="M0 118 H310 V150 H0 Z" fill="#1b3138"/>' +
        '<path d="M10 128 l4 -8 l4 8 M60 136 l4 -8 l4 8 M110 126 l4 -8 l4 8 M170 134 l4 -8 l4 8 M230 127 l4 -8 l4 8 M280 137 l4 -8 l4 8" fill="none" stroke="#2f5a4e" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="M44 28 Q199 54 354 28 M44 38 Q199 62 354 38" fill="none" stroke="#3a3f66" stroke-width="2"/>' +
        '<rect x="40" y="18" width="8" height="112" rx="2" fill="#3a3358" stroke="' + K + '" stroke-width="3"/>' +
        '<rect x="28" y="26" width="32" height="6" rx="2" fill="#3a3358" stroke="' + K + '" stroke-width="3"/>' +
        '<circle cx="32" cy="24" r="2" fill="' + C.steel + '"/><circle cx="56" cy="24" r="2" fill="' + C.steel + '"/>';
    }) + '</svg></div>';
    var road = '<div class="scene__layer scene__layer--road" style="--tile:240px"><svg width="1680" height="62" aria-hidden="true">' + rep(7, 240, function () {
      return '<rect x="0" y="0" width="240" height="62" fill="#262a40"/><rect x="0" y="0" width="240" height="5" fill="#3d4366"/>' +
        '<rect x="40" y="33" width="80" height="6" rx="3" fill="' + C.cream + '" fill-opacity=".7"/>' +
        '<rect x="170" y="14" width="10" height="3" rx="1.5" fill="#3a3f5c"/><rect x="200" y="50" width="14" height="3" rx="1.5" fill="#3a3f5c"/>';
    }) + '</svg></div>';
    return '<div class="scene__sky"></div>' + starSvg + moon + far + mid + road;
  }

  /* ---------- 문서 채우기 ---------- */
  function hydrate(rootEl) {
    var r = rootEl || document;
    Array.prototype.forEach.call(r.querySelectorAll('[data-ic]'), function (el) {
      var t = document.createElement('div');
      t.innerHTML = svg(el.getAttribute('data-ic'), { cls: el.getAttribute('class') || '' });
      if (t.firstChild) el.parentNode.replaceChild(t.firstChild, el);
    });
    Array.prototype.forEach.call(r.querySelectorAll('[data-tractor]'), function (el) {
      if (el.querySelector('.tractor__art')) return;
      var t = tractor();
      el.insertAdjacentHTML('afterbegin', t.back);
      var riders = el.querySelector('.tractor__riders');
      if (riders) riders.insertAdjacentHTML('afterend', t.front);
      else el.insertAdjacentHTML('beforeend', t.front);
    });
    Array.prototype.forEach.call(r.querySelectorAll('[data-scene]'), function (el) {
      if (!el.firstChild) el.innerHTML = scene();
    });
  }
  /* CSS ::before/::after에서 쓰는 아이콘: :root의 --ic-이름 */
  var CSS_ICONS = ['lock', 'star', 'starOff', 'offline', 'check', 'eye', 'pocket', 'frisk', 'crown', 'pause'];
  function setCssVars() {
    var st = document.documentElement.style;
    CSS_ICONS.forEach(function (n) { st.setProperty('--ic-' + n, uri(n)); });
  }

  var api = { svg: svg, names: names, uri: uri, tractor: tractor, scene: scene, hydrate: hydrate };
  root.TrioIcons = api;
  if (typeof document !== 'undefined') {
    setCssVars();
    hydrate(document);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
