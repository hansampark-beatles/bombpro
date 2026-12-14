const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const { Server } = require('socket.io');
const RULES = require('./public/rules.js');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3001;

const rooms = new Map(); // code → room
let gameCounter = 0;

const rand = (n) => Math.floor(Math.random() * n);
const pick = (a) => a[rand(a.length)];
const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const cleanName = (n) => String(n || '').trim().slice(0, 10) || '플레이어';

function makeCode() {
  let c;
  do c = String(1000 + rand(9000));
  while (rooms.has(c));
  return c;
}

// 기본 역할: 1명=해제반, 2명=방장 해제반/손님 전문가반, 3명=방장 관찰자/2번째 해제반/3번째 전문가반
function autoAssign(room) {
  const ps = room.players;
  ps.forEach((p) => (p.role = 'observer'));
  if (ps.length === 1) ps[0].role = 'defuser';
  else if (ps.length === 2) {
    ps[0].role = 'defuser';
    ps[1].role = 'expert';
  } else if (ps.length >= 3) {
    ps[1].role = 'defuser';
    ps[2].role = 'expert';
  }
}

// ───────── 폭탄 만들기 ─────────
function genSerial() {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXZ';
  const D = '0123456789';
  let s = pick(L);
  for (let i = 0; i < 4; i++) s += pick(Math.random() < 0.5 ? L : D);
  return s + pick(D);
}

const GEN = {
  wires(ctx) {
    const n = 3 + rand(ctx.maxWires - 2);
    const colors = Array.from({ length: n }, () => pick(Object.keys(RULES.WIRE_COLORS)));
    return { state: { colors, cut: Array(n).fill(false) }, sol: RULES.solveWires(colors, ctx.serial, ctx.batteries) };
  },
  button(ctx) {
    const color = pick(Object.keys(RULES.BUTTON_COLORS));
    const label = pick(RULES.BUTTON_LABELS);
    return { state: { color, label, holding: false, strip: null, taps: 0 }, sol: RULES.solveButton(color, label, ctx.batteries, ctx.serial) };
  },
  keypad() {
    const col = pick(RULES.KEYPAD_COLUMNS);
    for (;;) {
      const chosen = shuffle(col).slice(0, 4);
      const others = RULES.KEYPAD_COLUMNS.filter((c) => c !== col && chosen.every((s) => c.includes(s)));
      if (!others.length) {
        return {
          state: { symbols: shuffle(chosen), pressed: [false, false, false, false] },
          sol: col.filter((s) => chosen.includes(s)),
        };
      }
    }
  },
  password() {
    const W = RULES.PASSWORD_WORDS;
    for (;;) {
      const target = pick(W);
      const pos = [...Array(target.length).keys()];
      const k = RULES.PASSWORD_OPTIONS;
      const slots = pos.map((i) => {
        const pool = shuffle([...new Set(W.map((w) => w[i]))].filter((ch) => ch !== target[i]));
        return shuffle([target[i], ...pool.slice(0, k - 1)]);
      });
      const matches = W.filter((w) => pos.every((i) => slots[i].includes(w[i])));
      if (matches.length === 1) {
        return { state: { slots, idx: slots.map((s) => rand(s.length)) }, sol: target };
      }
    }
  },
  simon(ctx) {
    const seq = Array.from({ length: RULES.SIMON_LENGTH }, () => pick(Object.keys(RULES.SIMON_COLORS)));
    return { state: { seq, stage: 1, input: 0 }, sol: seq.map((c) => RULES.solveSimon(c, ctx.batteries)) };
  },
};

// 이번 판에 나올 퍼즐 유형 고르기: 같은 레벨에서 아직 안 나온 유형을 먼저 고름.
// 모든 유형이 한 번씩 나오면 다시 섞되, 바로 전 판과 같은 유형은 되도록 피함.
function pickTypes(room, count) {
  const ALL = RULES.MODULE_TYPES;
  const last = room.game ? room.game.modules.map((m) => m.type) : [];
  const chosen = shuffle(ALL.filter((t) => !room.seen.includes(t))).slice(0, count);
  if (chosen.length < count) {
    room.seen = [];
    const rest = shuffle(ALL.filter((t) => !chosen.includes(t)))
      .sort((a, b) => Number(last.includes(a)) - Number(last.includes(b)));
    chosen.push(...rest.slice(0, count - chosen.length));
  }
  room.seen.push(...chosen);
  return chosen;
}

function startGame(room) {
  const L = RULES.LEVELS[room.level];
  const serial = genSerial();
  const batteries = rand(5);
  const ctx = { serial, batteries, maxWires: L.maxWires };
  const modules = pickTypes(room, L.count).map((type) => ({ type, solved: false, ...GEN[type](ctx) }));
  clearTimeout(room.timer);
  room.game = {
    id: ++gameCounter,
    level: room.level,
    serial,
    batteries,
    modules: shuffle(modules),
    strikes: 0,
    status: 'playing',
    reason: null,
    timeLimit: L.time,
    endAt: Date.now() + L.time * 1000,
  };
  room.view = { zoom: -1, side: false };
  room.timer = setTimeout(() => endGame(room, 'lost', 'time'), L.time * 1000);
  broadcast(room);
}

function endGame(room, status, reason) {
  const g = room.game;
  if (!g || g.status !== 'playing') return;
  clearTimeout(room.timer);
  g.status = status;
  g.reason = reason || null;
  g.finishRemain = Math.max(0, g.endAt - Date.now());
  io.to(room.code).emit('fx', { kind: status === 'won' ? 'win' : 'lose' });
  broadcast(room);
}

function publicGame(g) {
  if (!g) return null;
  return {
    id: g.id,
    level: g.level,
    serial: g.serial,
    batteries: g.batteries,
    strikes: g.strikes,
    allowed: RULES.LEVELS[g.level].allowed,
    status: g.status,
    reason: g.reason,
    timeLimit: g.timeLimit,
    sideButton: RULES.LEVELS[g.level].sideButton,
    remainingMs: g.status === 'playing' ? Math.max(0, g.endAt - Date.now()) : g.finishRemain,
    modules: g.modules.map((m) => ({ type: m.type, solved: m.solved, ...m.state })), // 정답(sol)은 보내지 않음
  };
}

function broadcast(room) {
  io.to(room.code).emit('room', {
    code: room.code,
    hostId: room.players[0] && room.players[0].id,
    players: room.players.map((p) => ({ id: p.id, name: p.name, role: p.role })),
    level: room.level,
    view: room.view,
    game: publicGame(room.game),
  });
}

// 정답/실수 처리 후 모두에게 알리기
function applyResult(room, m, res) {
  const g = room.game;
  if (res === 'solve') {
    m.solved = true;
    io.to(room.code).emit('fx', { kind: 'solve' });
    if (g.modules.every((x) => x.solved)) return endGame(room, 'won');
  } else if (res === 'strike') {
    g.strikes++;
    io.to(room.code).emit('fx', { kind: 'strike' });
    if (g.strikes > RULES.LEVELS[g.level].allowed) return endGame(room, 'lost', 'strikes');
  }
  broadcast(room);
}

function rolesReady(room) {
  const c = (r) => room.players.filter((p) => p.role === r).length;
  return c('defuser') === 1 && c('expert') === 1;
}

// ───────── 접속 처리 ─────────
io.on('connection', (socket) => {
  let room = null;
  const me = () => room && room.players.find((p) => p.id === socket.id);
  const isHost = () => room && room.players[0] && room.players[0].id === socket.id;
  const playing = () => room && room.game && room.game.status === 'playing';

  function enter(r, name) {
    room = r;
    socket.join(r.code);
    r.players.push({ id: socket.id, name: cleanName(name), role: 'observer' });
    autoAssign(r);
    broadcast(r);
  }

  socket.on('create', ({ name } = {}, cb = () => {}) => {
    if (room) return cb({ error: '이미 방에 들어가 있어요.' });
    const r = { code: makeCode(), players: [], level: 1, game: null, view: { zoom: -1, side: false }, timer: null, seen: [] };
    rooms.set(r.code, r);
    enter(r, name);
    cb({ ok: true });
  });

  socket.on('join', ({ code, name } = {}, cb = () => {}) => {
    if (room) return cb({ error: '이미 방에 들어가 있어요.' });
    const r = rooms.get(String(code || '').trim());
    if (!r) return cb({ error: '그 번호의 방을 찾을 수 없어요.' });
    if (r.players.length >= 3) return cb({ error: '방이 꽉 찼어요. (최대 3명)' });
    if (r.game && r.game.status === 'playing') return cb({ error: '지금 게임 중이에요. 잠시 후 다시 들어오세요.' });
    enter(r, name);
    cb({ ok: true });
  });

  socket.on('setRole', ({ id, role } = {}) => {
    if (!isHost() || playing()) return;
    if (!['defuser', 'expert', 'observer'].includes(role)) return;
    const p = room.players.find((q) => q.id === id);
    if (!p) return;
    if (role !== 'observer') {
      const other = room.players.find((q) => q !== p && q.role === role);
      if (other) other.role = p.role; // 자리 바꾸기
    }
    p.role = role;
    broadcast(room);
  });

  socket.on('setLevel', (lv) => {
    if (!isHost() || playing()) return;
    if (RULES.LEVELS[lv]) {
      room.level = lv;
      broadcast(room);
    }
  });

  socket.on('start', () => {
    if (!isHost() || playing()) return;
    if (!rolesReady(room)) return socket.emit('notice', '해제반 1명과 전문가반 1명이 있어야 시작할 수 있어요.');
    room.seen = [];
    room.game = null;
    startGame(room);
  });

  // mode: 'continue'(같은 레벨, 안 나온 퍼즐) | 'retry'(실패 후 다시) | 'next'(다음 레벨)
  socket.on('restart', ({ mode } = {}) => {
    if (!isHost() || playing() || !room.game) return;
    if (mode === 'next' && RULES.LEVELS[room.level + 1]) {
      room.level++;
      room.seen = [];
    }
    if (!rolesReady(room)) {
      room.game = null;
      broadcast(room);
      return socket.emit('notice', '역할을 다시 정해 주세요.');
    }
    startGame(room);
  });

  socket.on('lobby', () => {
    if (!isHost()) return;
    clearTimeout(room.timer);
    room.game = null;
    broadcast(room);
  });

  socket.on('giveup', () => {
    const p = me();
    if (!playing() || !p || p.role !== 'defuser') return;
    endGame(room, 'lost', 'giveup');
  });

  // 해제반이 보고 있는 화면을 관찰자에게 보여주기
  socket.on('view', ({ zoom, side } = {}) => {
    const p = me();
    if (!p || p.role !== 'defuser' || !room.game) return;
    room.view = { zoom: Number.isInteger(zoom) ? zoom : -1, side: !!side };
    broadcast(room);
  });

  // 해제반의 조작
  socket.on('act', (a = {}) => {
    if (!playing()) return;
    const p = me();
    if (!p || p.role !== 'defuser') return;
    const g = room.game;
    const m = g.modules[a.mod];
    if (!m || m.solved) return;
    const s = m.state;
    let res = null; // 'solve' | 'strike' | null

    switch (m.type) {
      case 'wires': {
        const i = a.i | 0;
        if (i < 0 || i >= s.colors.length || s.cut[i]) return;
        s.cut[i] = true;
        res = i === m.sol ? 'solve' : 'strike';
        break;
      }
      case 'button': {
        if (a.kind === 'press') {
          if (s.holding) return;
          clearTimeout(m.tapTimer);
          s.holding = true;
          s.strip = pick(Object.keys(RULES.BUTTON_COLORS));
          m.pressAt = Date.now();
        } else if (a.kind === 'release') {
          if (!s.holding) return;
          const dur = Date.now() - m.pressAt;
          const strip = s.strip;
          s.holding = false;
          s.strip = null;
          if (dur < 700) {
            // 짧게 누름: 횟수를 세고, 1초 동안 더 누르지 않으면 판정
            s.taps++;
            const g0 = g;
            m.tapTimer = setTimeout(() => {
              if (room.game !== g0 || g0.status !== 'playing' || m.solved) return;
              const n = s.taps;
              s.taps = 0;
              applyResult(room, m, m.sol === 'tap' + n ? 'solve' : 'strike');
            }, 1000);
          } else if (m.sol !== 'hold' || s.taps > 0) {
            s.taps = 0;
            res = 'strike';
          } else {
            const d = String(RULES.STRIP_DIGIT[strip]);
            const remain = g.endAt - Date.now();
            // 화면 표시가 살짝 늦을 수 있어 1초 정도 여유를 둠
            res = [0, 400, 800, 1200].some((o) => RULES.formatTime(remain + o).includes(d)) ? 'solve' : 'strike';
          }
        } else return;
        break;
      }
      case 'keypad': {
        const i = a.i | 0;
        if (i < 0 || i > 3 || s.pressed[i]) return;
        const next = m.sol[s.pressed.filter(Boolean).length];
        if (s.symbols[i] === next) {
          s.pressed[i] = true;
          if (s.pressed.every(Boolean)) res = 'solve';
        } else res = 'strike';
        break;
      }
      case 'password': {
        if (a.kind === 'scroll') {
          const c = a.col | 0;
          if (c < 0 || c >= s.slots.length) return;
          const n = s.slots[c].length;
          s.idx[c] = (s.idx[c] + (a.dir > 0 ? 1 : n - 1)) % n;
        } else if (a.kind === 'submit') {
          const w = s.slots.map((sl, c) => sl[s.idx[c]]).join('');
          res = w === m.sol ? 'solve' : 'strike';
        } else return;
        break;
      }
      case 'simon': {
        const c = a.color;
        if (!RULES.SIMON_COLORS[c]) return;
        if (c === m.sol[s.input]) {
          s.input++;
          if (s.input >= s.stage) {
            s.input = 0;
            if (s.stage >= s.seq.length) res = 'solve';
            else s.stage++;
          }
        } else {
          s.input = 0;
          res = 'strike';
        }
        break;
      }
    }

    applyResult(room, m, res);
  });

  socket.on('disconnect', () => {
    if (!room) return;
    const leaving = me();
    room.players = room.players.filter((p) => p.id !== socket.id);
    if (!room.players.length) {
      clearTimeout(room.timer);
      rooms.delete(room.code);
      return;
    }
    if (playing() && leaving && leaving.role !== 'observer') {
      clearTimeout(room.timer);
      room.game = null;
      io.to(room.code).emit('notice', `${leaving.name}님이 나가서 대기실로 돌아왔어요.`);
    }
    if (!playing()) autoAssign(room);
    broadcast(room);
  });
});

server.listen(PORT, () => {
  console.log('\n💣 폭탄 해제 대작전 [중등] 서버가 켜졌어요!');
  console.log(`  이 컴퓨터에서:   http://localhost:${PORT}`);
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) console.log(`  같은 와이파이:   http://${a.address}:${PORT}`);
    }
  }
  console.log('');
});
