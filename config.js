/*
 * trio/game/config.js — 의리 금고 v2 수치 (한 곳에 모음)
 * 기준: trio/docs/03-concepts-v2.md 2절. QA가 최종 수치를 정하면 여기만 바꾼다.
 * [임시] 표시 = 아직 확정 전인 값. 총괄 답(2026-11-24): trio/docs/decisions.md "개발 결정 요청 18개" 표
 * 브라우저: window.TrioConfig / Node: require('./config.js')
 */
(function (root, factory) {
  var cfg = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = cfg;
  else root.TrioConfig = cfg;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  return {
    version: 1,
    seats: 3,

    /* 막·덱 */
    acts: 4,
    // 막마다 새 덱: 전리품 12장(합 3,000) + 경보 5장 (밸런스 확정, 04-balance.md 8절)
    loot: [100, 100, 100, 200, 200, 200, 200, 300, 300, 300, 400, 600],
    alarmCount: 5,
    // 경보 몇 장째에 경찰 도착
    alarmLimit: 4,

    /* 막별 가방 배율 (가방에만 적용, 주머니는 배율 없음) — multSet 키로 전환 */
    multSet: 'main',
    multSets: {
      main: [1, 1.5, 2.5, 4],
      // 5막 예비안(acts: 5와 같이 씀)
      alt: [1, 1.25, 1.75, 2.5, 4]
    },

    /* 탈출 투표 보상표 (가방 = 1) — payTable 키로 전환. 키 = 챙긴 사람 수 */
    // A안 확정(밸런스 확정)
    payTable: 'A',
    payTables: {
      A: {
        0: { share: 0.433 },
        1: { take: 0.50, share: 0.25 },
        2: { take: 0.20, share: 0.60 },
        3: { take: 0.10, losePockets: true }
      },
      B: {
        0: { share: 0.367 },
        1: { take: 0.60, share: 0.20 },
        2: { take: 0.22, share: 0.56 },
        3: { take: 0.167, losePockets: true }
      }
    },

    /* 경찰 도착: 이번 막 주머니 몰수, 가방은 policeBagKeep만 남음(배율 적용).
       policeVote면 남은 가방으로 탈출 투표, false면 투표 없이 3등분 */
    policeBagKeep: 0.5,
    policeVote: true,

    /* 주머니 */
    pocketPerAct: 1,
    // 막당 주머니 최대 장수(이중 바닥을 쓰는 예비안이면 2)
    pocketMax: 1,
    // 이 금액보다 큰 전리품은 주머니 불가(400·600은 가방에만)
    pocketMaxCard: 300,

    /* 금액 반올림 — 자리마다 roundUnit 단위 반올림(결정 2). rounding: 'round' | 'floor' */
    rounding: 'round',
    roundUnit: 10,

    /* 장비: 4종 × 2장 = 8장 덱에서 각자 2장 */
    // 각자 서로 다른 종류로 2장(결정 15)
    gearPerPlayer: 2,
    gearDistinct: true,
    gearDeck: ['tap', 'tap', 'tape', 'tape', 'frisk', 'frisk', 'hold', 'hold'],
    gearInfo: {
      tap: { name: '도청기', text: '다음 카드 미리 보기' },
      tape: { name: '접착 테이프', text: '경보 1장 무효' },
      frisk: { name: '몸수색', text: '1명 주머니 몰래 확인' },
      // 예비(gearDeck에 없음): pocketMax 2와 같이 쓸 때만
      dbl: { name: '이중 바닥', text: '이번 막 주머니 +1칸' },
      hold: { name: '버티기', text: '남의 탈출 선언 무효' }
    },
    // 버티기 성공 뒤(결정 4): 'forceDraw' = 탈출 선언한 사람이 이번 차례에 반드시 뽑음 | 'pass' = 차례만 넘어감
    holdOutcome: 'forceDraw',
    // 장비 사용 사실(종류)은 모두에게 공개, 도청 결과만 비공개(결정 8)
    gearUsePublic: true,

    /* 제한 시간(초) — 방장 시계 기준. 2-6 표 */
    time: {
      // 2026-12-01 사용자 요청: 약 1분. 모두 답하면 그 즉시 닫힘(기다리지 않음)
      turn: 60,
      place: 60,
      vote: 60,
      // 버티기 창(07 검수: 3초 → 4초 → 6초 → 2026-12-01 10초, 창이 뜬 뒤부터 셈). 선언자 빼고 둘이 넘기면 바로 닫힘
      hold: 10,
      // 경보를 뽑은 뒤 접착 테이프를 쓸지 고르는 창, 경보마다 항상 열림(결정 6). 뽑은 사람이 답하면 바로 닫힘
      alarm: 15,
      countdown: 1.2
    },
    // 차례 시간 초과가 연속 이 횟수면 자동 탈출 투표(결정 11)
    idlePassLimit: 3,
    // 덱이 다 떨어지면(테이프로 경보를 지운 경우) 자동 탈출 투표(결정 10)
    deckOutEscape: true,

    /* B (2026-11-27 결정): 마지막 막 직전 꼴찌가 마지막 막 첫 차례 + 장비 1장 */
    lastFirst: true,
    // 꼴찌 판정: 'public'(공개 금고, 주머니 정보 안 샘) | 'exact'(실제 금고, QA 시뮬과 같음)
    lastFirstBy: 'public',
    /* C (2026-11-27 결정): 막마다 금고 종류 공개 뽑기(같은 확률, 연속 중복 허용). 빈 배열이면 끔(캠페인) */
    vaultTypes: ['plain', 'loose', 'treasure', 'gold'],
    vaultTypeInfo: {
      plain: { name: '보통 금고', text: '변화 없음' },
      loose: { name: '허술한 금고', text: '경보 1장 적음', alarmDelta: -1 },
      treasure: { name: '보물 금고', text: '100 두 장 → 400·500', replace: [100, [400, 500]] },
      gold: { name: '황금 금고', text: '이번 막 배율 +0.5', multBonus: 0.5 }
    },

    /* view에 실어 보낼 최근 이벤트 개수(전체는 판 끝 복기 때) */
    viewLogTail: 8
  };
});
