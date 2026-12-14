// [중등 버전] 서버와 화면(설명서)이 함께 쓰는 규칙 데이터.
// 규칙을 바꾸고 싶으면 이 파일만 고치면 서버 판정과 설명서가 같이 바뀝니다.
(function (root) {
  const RULES = {
    EDITION: '중등',

    // 레벨별 설정: 제한 시간(초), 퍼즐 개수(유형은 랜덤), 전선 최대 개수,
    // allowed: 틀려도 되는 횟수 (이보다 한 번 더 틀리면 폭발),
    // sideButton: true면 '가방 옆면 보기' 버튼을 눌러야 옆면이 보임 (false면 비스듬한 가방으로 항상 보임)
    LEVELS: {
      1: { time: 210, count: 1, maxWires: 4, allowed: 3, sideButton: false, desc: '퍼즐 1개 · 3분 30초 · 3번까지 틀려도 OK · 옆면이 함께 보여요' },
      2: { time: 270, count: 2, maxWires: 5, allowed: 2, sideButton: false, desc: '퍼즐 2개 · 4분 30초 · 2번까지 틀려도 OK · 옆면이 함께 보여요' },
      3: { time: 330, count: 3, maxWires: 6, allowed: 1, sideButton: true, desc: '퍼즐 3개 · 5분 30초 · 1번까지 틀려도 OK · 가방을 돌려야 옆면이 보여요' },
      4: { time: 390, count: 4, maxWires: 6, allowed: 1, sideButton: true, desc: '퍼즐 4개 · 6분 30초 · 1번까지 틀려도 OK · 가방을 돌려야 옆면이 보여요' },
      5: { time: 450, count: 5, maxWires: 6, allowed: 0, sideButton: true, desc: '퍼즐 5개 · 7분 30초 · 한 번만 틀려도 펑! · 가방을 돌려야 옆면이 보여요' },
    },
    MODULE_TYPES: ['wires', 'button', 'keypad', 'password', 'simon'],
    MODULE_NAMES: { wires: '전선', button: '큰 버튼', keypad: '기호 키패드', password: '비밀 단어', simon: '색깔 신호' },
    VOWELS: ['A', 'E', 'U'],

    // ── 전선 ── (검정 추가, 3~6개)
    WIRE_COLORS: { red: '빨강', blue: '파랑', yellow: '노랑', green: '초록', white: '흰색', black: '검정' },

    // ── 큰 버튼 ── (초록 추가, 글자 5종)
    BUTTON_COLORS: { red: '빨강', blue: '파랑', yellow: '노랑', white: '흰색', green: '초록' },
    BUTTON_LABELS: ['눌러', '멈춰', '잠깐', '출발', '취소'],
    STRIP_DIGIT: { red: 3, blue: 4, yellow: 5, white: 1, green: 7 }, // 띠 색깔 → 손 뗄 때 타이머에 보여야 할 숫자

    // ── 기호 키패드 ── 6줄 × 7개, 비슷하게 생긴 기호 포함 (어느 두 줄도 기호 3개 이상을 함께 갖지 않음)
    KEYPAD_COLUMNS: [
      ['★', '♪', '☂', '✿', '⚓', '☾', '♡'],
      ['♥', '★', '☀', '✂', '♫', 'Ω', '☽'],
      ['♣', '✈', '☂', '∞', '♥', '✚', '☆'],
      ['☯', '⚓', '♛', '∞', '❀', '☘', '♪'],
      ['♞', '☘', '✂', '✉', '✚', '☼', '♡'],
      ['♧', '☆', '♚', '☾', '⚑', '♫', '✿'],
    ],

    // ── 비밀 단어 ── 사자성어 (모두 4글자), 칸마다 글자 5개
    PASSWORD_WORDS: [
      '일석이조', '다다익선', '유비무환', '동문서답', '우왕좌왕', '이심전심', '작심삼일', '대기만성',
      '십중팔구', '일거양득', '자업자득', '고진감래', '과유불급', '금상첨화', '어부지리', '전화위복',
    ],
    PASSWORD_OPTIONS: 5,

    // ── 색깔 신호 ── (4단계, 배터리 짝수/홀수에 따라 표가 다름)
    SIMON_COLORS: { red: '빨강', blue: '파랑', green: '초록', yellow: '노랑' },
    SIMON_LENGTH: 4,
    SIMON_MAP: {
      even: { red: 'yellow', blue: 'green', green: 'red', yellow: 'blue' }, // 배터리 0, 2, 4개
      odd: { red: 'green', blue: 'red', green: 'yellow', yellow: 'blue' },   // 배터리 1, 3개
    },
  };

  RULES.formatTime = function (ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  RULES.hasVowel = (serial) => [...serial].some((c) => RULES.VOWELS.includes(c));

  // 전선: 잘라야 할 전선 번호(0부터) 반환. 위 규칙부터 차례로 확인.
  RULES.solveWires = function (colors, serial, batteries) {
    const n = colors.length;
    const count = (c) => colors.filter((x) => x === c).length;
    const lastDigit = parseInt(serial[serial.length - 1], 10);
    if (n === 3) {
      if (count('black') > 0) return colors.indexOf('black');
      if (colors[0] === colors[2]) return 1;
      if (batteries === 0) return 2;
      return 0;
    }
    if (n === 4) {
      if (count('green') >= 2) return colors.lastIndexOf('green');
      if (RULES.hasVowel(serial) && colors[0] === 'black') return 3;
      if (count('white') === 0) return 1;
      return 2;
    }
    if (n === 5) {
      if (batteries >= 3 && count('yellow') > 0) return colors.indexOf('yellow');
      if (count('black') === 0) return 4;
      if (count('red') > 0 && count('red') === count('blue')) return 1;
      return 0;
    }
    // 6개
    if (lastDigit % 2 === 0 && count('red') === 0) return 2;
    if (count('yellow') === 1 && count('white') >= 2) return 3;
    if (count('blue') === 0) return 5;
    return 4;
  };

  // 큰 버튼: 'hold'(길게), 'tap1'/'tap2'/'tap3'(짧게 1/2/3번)
  RULES.solveButton = function (color, label, batteries, serial) {
    if (color === 'green' && batteries % 2 === 0) return 'tap1';
    if (label === '출발' && RULES.hasVowel(serial)) return 'tap3';
    if (color === 'white') return 'tap2';
    return 'hold';
  };

  RULES.solveSimon = function (flashColor, batteries) {
    return RULES.SIMON_MAP[batteries % 2 === 0 ? 'even' : 'odd'][flashColor];
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = RULES;
  else root.RULES = RULES;
})(this);
