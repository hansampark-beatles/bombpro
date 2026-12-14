/* global io, RULES */
const socket = io();
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ROLE = { defuser: '💣 해제반', expert: '📖 전문가반', observer: '👀 관찰자' };
const MOD = RULES.MODULE_NAMES;
const sym = (s) => s + '︎'; // 이모지 말고 글자 모양으로

let ROOM = null;
let ME = null;
let zoom = -1;        // 해제반이 크게 보고 있는 장치 번호
let side = false;     // 가방 옆면 보기
let endLocal = 0;     // 이 기기 기준 타이머 끝나는 시각
let holding = null;   // 누르고 있는 큰 버튼 장치 번호
let obsMode = 'bomb'; // 관찰자: 폭탄/설명서
let manualBuilt = false;
let lastSec = null;

function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('hidden', s.id !== id));
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('on'), 2600);
}

// ───────── 소리 ─────────
let AC = null;
function unlockAudio() {
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume();
  } catch (e) { /* 소리 없이 진행 */ }
}
document.addEventListener('pointerdown', unlockAudio);
function beep(freq, dur, type = 'sine', vol = 0.15, when = 0, toFreq = null) {
  if (!AC) return;
  const t0 = AC.currentTime + when;
  const o = AC.createOscillator();
  const g = AC.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (toFreq) o.frequency.exponentialRampToValueAtTime(toFreq, t0 + dur);
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  o.connect(g).connect(AC.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}
const SFX = {
  tick: () => beep(1200, 0.03, 'square', 0.03),
  strike: () => { beep(220, 0.25, 'sawtooth', 0.25); beep(150, 0.35, 'sawtooth', 0.25, 0.2); },
  solve: () => { beep(660, 0.12); beep(990, 0.25, 'sine', 0.15, 0.12); },
  win: () => [523, 659, 784, 1047].forEach((f, i) => beep(f, 0.3, 'triangle', 0.2, i * 0.13)),
  lose: () => { beep(200, 1.2, 'sawtooth', 0.35, 0, 30); beep(90, 1.4, 'square', 0.25, 0.05, 20); },
};
function flash(kind) {
  const f = $('#flash');
  f.className = '';
  void f.offsetWidth;
  f.className = kind;
}

// ───────── 첫 화면 ─────────
const nameInput = $('#nameInput');
nameInput.value = localStorage.getItem('bombName') || '';
function getName() {
  const n = nameInput.value.trim();
  if (!n) { toast('이름을 먼저 입력하세요'); nameInput.focus(); return null; }
  localStorage.setItem('bombName', n);
  return n;
}
$('#createBtn').onclick = () => {
  const name = getName();
  if (name) socket.emit('create', { name }, (r) => r && r.error && toast(r.error));
};
$('#joinBtn').onclick = () => {
  const name = getName();
  if (!name) return;
  const code = $('#codeInput').value.trim();
  if (!/^\d{4}$/.test(code)) return toast('방 번호 4자리를 입력하세요');
  socket.emit('join', { code, name }, (r) => r && r.error && toast(r.error));
};
$('#codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#joinBtn').click(); });
$('#leaveBtn').onclick = () => location.reload();

// ───────── 서버 메시지 ─────────
socket.on('room', (r) => {
  const prev = ROOM && ROOM.game;
  ROOM = r;
  ME = r.players.find((p) => p.id === socket.id) || null;
  if (r.game) {
    endLocal = performance.now() + r.game.remainingMs;
    if (!prev || prev.id !== r.game.id) { zoom = -1; side = false; holding = null; }
  }
  render();
});
socket.on('fx', (f) => {
  if (f.kind === 'strike') { SFX.strike(); flash('red'); if (navigator.vibrate) navigator.vibrate(250); }
  else if (f.kind === 'solve') { SFX.solve(); flash('green'); }
  else if (f.kind === 'win') SFX.win();
  else if (f.kind === 'lose') { SFX.lose(); flash('boom'); }
});
socket.on('notice', (t) => toast(t));
socket.on('disconnect', () => toast('서버와 연결이 끊겼어요. 새로고침 해 주세요.'));

function render() {
  if (!ROOM || !ME) { show('home'); return; }
  if (!ROOM.game) { $('#result').classList.add('hidden'); renderLobby(); return; }
  renderGame();
}

// ───────── 대기실 ─────────
function renderLobby() {
  show('lobby');
  const host = ROOM.hostId === socket.id;
  $('#roomCode').textContent = ROOM.code;
  $('#playerList').innerHTML = ROOM.players.map((p) => `
    <li class="player">
      <span class="pname">${esc(p.name)}${p.id === ROOM.hostId ? ' 👑' : ''}${p.id === socket.id ? ' <em>(나)</em>' : ''}</span>
      ${host
        ? `<select data-id="${p.id}">${Object.keys(ROLE).map((r) => `<option value="${r}" ${p.role === r ? 'selected' : ''}>${ROLE[r]}</option>`).join('')}</select>`
        : `<span class="tag ${p.role}">${ROLE[p.role]}</span>`}
    </li>`).join('');
  $('#levelBtns').innerHTML = [1, 2, 3, 4, 5].map((n) =>
    `<button class="lvl ${ROOM.level === n ? 'on' : ''}" data-level="${n}" ${host ? '' : 'disabled'}>${n}</button>`).join('');
  $('#levelDesc').textContent = `레벨 ${ROOM.level}: ${RULES.LEVELS[ROOM.level].desc}`;
  const cnt = (r) => ROOM.players.filter((p) => p.role === r).length;
  const ready = cnt('defuser') === 1 && cnt('expert') === 1;
  $('#startBtn').classList.toggle('hidden', !host);
  $('#startBtn').disabled = !ready;
  $('#lobbyHint').textContent = !ready
    ? (ROOM.players.length < 2 ? '친구가 들어오기를 기다리고 있어요…' : '해제반 1명, 전문가반 1명을 정해 주세요.')
    : (host ? '준비 완료! 해제반과 전문가반은 서로 화면을 보지 않기로 약속해요.' : '방장이 게임을 시작하기를 기다리는 중…');
}
$('#playerList').addEventListener('change', (e) => {
  const sel = e.target.closest('select');
  if (sel) socket.emit('setRole', { id: sel.dataset.id, role: sel.value });
});
$('#levelBtns').addEventListener('click', (e) => {
  const b = e.target.closest('[data-level]');
  if (b) socket.emit('setLevel', +b.dataset.level);
});
$('#startBtn').onclick = () => socket.emit('start');

// ───────── 게임 화면 ─────────
function strikesHTML(g) {
  // 칸 수 = 틀려도 되는 횟수. 칸이 다 찬 뒤 한 번 더 틀리면 폭발
  if (!g.allowed) return '<span class="no-miss">⚠ 실수 금지</span>';
  return Array.from({ length: g.allowed }, (_, i) => `<span class="x ${i < g.strikes ? 'on' : ''}">✕</span>`).join('');
}
function renderGame() {
  show('game');
  const g = ROOM.game;
  $('#levelTag').textContent = `레벨 ${g.level}`;
  $('#roleTag').textContent = ROLE[ME.role];
  $('#roleTag').className = 'tag ' + ME.role;
  $('#strikes').innerHTML = strikesHTML(g);
  const isObs = ME.role === 'observer';
  $('#obsToggle').classList.toggle('hidden', !isObs);
  $('#obsToggle').textContent = obsMode === 'bomb' ? '📖 설명서 보기' : '💣 폭탄 보기';
  $('#giveUpBtn').classList.toggle('hidden', !(ME.role === 'defuser' && g.status === 'playing'));
  const showBomb = ME.role === 'defuser' || (isObs && obsMode === 'bomb');
  $('#bombArea').classList.toggle('hidden', !showBomb);
  $('#manualArea').classList.toggle('hidden', showBomb);
  if (showBomb) renderBomb(); else buildManual();
  renderResult();
  updateTimers();
}
$('#obsToggle').onclick = () => { obsMode = obsMode === 'bomb' ? 'manual' : 'bomb'; render(); };
$('#giveUpBtn').onclick = () => {
  if (confirm('정말 포기할까요?\n폭탄이 터진 것으로 처리돼요.')) socket.emit('giveup');
};

function renderBomb() {
  const g = ROOM.game;
  const isDef = ME.role === 'defuser';
  const v = isDef ? { zoom, side } : (ROOM.view || { zoom: -1, side: false });
  const angled = !g.sideButton; // 레벨 1~2: 비스듬한 가방으로 옆면이 항상 보임
  let body;
  let tools;
  if (v.side && !angled) {
    body = sideView(g);
    tools = `<button class="btn" data-nav="front">⬅ 앞면으로</button><span class="tool-title">가방 옆면</span>`;
  } else if (v.zoom >= 0 && g.modules[v.zoom]) {
    const m = g.modules[v.zoom];
    const box = `<div class="modbox big ${m.solved ? 'solved' : ''}">${moduleHTML(m, v.zoom)}</div>`;
    body = angled ? `<div class="case3d zoom3d">${box}${sideFace(g)}</div>` : `<div class="zoom-wrap">${box}</div>`;
    tools = `<button class="btn" data-nav="back">⬅ 돌아가기</button><span class="tool-title">${MOD[m.type]}</span>`;
  } else {
    body = overview(g);
    tools = angled
      ? '<span class="tool-hint">장치를 누르면 크게 볼 수 있어요 · 가방 옆면에 일련번호와 배터리가 있어요</span>'
      : '<span class="tool-hint">장치를 누르면 크게 볼 수 있어요</span><button class="btn" data-nav="side">🔄 가방 옆면 보기</button>';
  }
  if (!isDef) tools = `<span class="tool-hint">👀 해제반이 보고 있는 화면이에요</span>`;
  $('#bombArea').innerHTML = `<div class="tools">${tools}</div>${body}`;
  $('#bombArea').classList.toggle('readonly', !isDef || g.status !== 'playing');
}

function overview(g) {
  const cells = [`
    <div class="cell timer-cell"><div class="modbox clockbox">
      <div class="clock"><span class="timer-text">${RULES.formatTime(g.remainingMs)}</span></div>
      <div class="clock-strikes">${strikesHTML(g)}</div>
    </div></div>`];
  g.modules.forEach((m, i) => cells.push(`
    <div class="cell" data-zoom="${i}">
      <div class="modbox ${m.solved ? 'solved' : ''}">${moduleHTML(m, i)}</div>
      <div class="cell-name">${MOD[m.type]}</div>
    </div>`));
  while (cells.length < 6) cells.push('<div class="cell"><div class="modbox blank"><div class="vent"></div></div></div>');
  const front = `<div class="bomb"><div class="grid">${cells.join('')}</div></div>`;
  return g.sideButton ? front : `<div class="case3d">${front}${sideFace(g)}</div>`;
}

// 비스듬히 보이는 가방 옆면 (레벨 1~2)
function sideFace(g) {
  return `<div class="side-face"><div class="side-inner">
    <div class="serial"><small>일련번호</small><b>${esc(g.serial)}</b></div>
    <div class="battery-box"><small>배터리</small>
      <div class="bat-row">${g.batteries ? '<i class="bat"></i>'.repeat(g.batteries) : '<em>없음</em>'}</div>
    </div>
  </div></div>`;
}

function sideView(g) {
  return `<div class="side-wrap"><div class="side-case">
    <div class="serial"><small>일련번호 · SERIAL</small><b>${esc(g.serial)}</b></div>
    <div class="battery-box"><small>배터리 칸</small>
      <div class="bat-row">${g.batteries ? '<i class="bat"></i>'.repeat(g.batteries) : '<em>텅 비어 있어요</em>'}</div>
    </div>
  </div></div>`;
}

// ───────── 장치 그리기 ─────────
const WIRE_HEX = { red: '#e53935', blue: '#1e5fd6', yellow: '#fdd835', green: '#2e9d43', white: '#f4f4f4', black: '#2a2a2a' };
function moduleHTML(m, i) {
  let inner = '';
  if (m.type === 'wires') inner = wiresHTML(m);
  else if (m.type === 'button') inner = buttonHTML(m, i);
  else if (m.type === 'keypad') inner = keypadHTML(m);
  else if (m.type === 'password') inner = passwordHTML(m);
  else if (m.type === 'simon') inner = simonHTML(m, i);
  return `<div class="mod mod-${m.type}" data-mod="${i}"><span class="led"></span>${inner}</div>`;
}

function wiresHTML(m) {
  const n = m.colors.length;
  const gap = 100 / (n + 1);
  let s = '<svg viewBox="0 0 100 100" class="wires-svg">';
  s += '<rect x="3" y="4" width="10" height="92" rx="2" class="term"/><rect x="87" y="4" width="10" height="92" rx="2" class="term"/>';
  m.colors.forEach((c, k) => {
    const y = +(gap * (k + 1)).toFixed(2);
    const col = WIRE_HEX[c];
    if (m.cut[k]) {
      const a = `M13 ${y} C 24 ${y - 5}, 34 ${y + 5}, 44 ${y + 4}`;
      const b = `M56 ${y - 4} C 66 ${y - 5}, 76 ${y + 5}, 87 ${y}`;
      s += `<path d="${a}" class="wire-under ${c === 'black' ? 'light' : ''}"/><path d="${a}" class="wire" stroke="${col}"/>`;
      s += `<path d="${b}" class="wire-under ${c === 'black' ? 'light' : ''}"/><path d="${b}" class="wire" stroke="${col}"/>`;
    } else {
      const d = `M13 ${y} C 36 ${y - 7}, 64 ${y + 7}, 87 ${y}`;
      s += `<path d="${d}" class="wire-under ${c === 'black' ? 'light' : ''}"/><path d="${d}" class="wire" stroke="${col}"/>`;
      s += `<path d="${d}" class="wire-hit" data-act="cut" data-i="${k}"/>`;
    }
    s += `<text x="8" y="${y + 2}" class="wnum">${k + 1}</text>`;
  });
  return s + '</svg>';
}

function buttonHTML(m, i) {
  const stripOn = m.holding && m.strip;
  return `<div class="bigbtn-wrap">
    <div class="bigbtn c-${m.color} ${holding === i ? 'down' : ''}" data-act="bigbtn" data-mod="${i}"><span>${esc(m.label)}</span></div>
    <div class="strip ${stripOn ? 'on s-' + m.strip : ''}"></div>
  </div>
  <div class="tapdots">${m.taps ? '<i></i>'.repeat(m.taps) : ''}</div>`;
}

function keypadHTML(m) {
  return `<div class="keypad">${m.symbols.map((s, k) => `
    <button class="key ${m.pressed[k] ? 'done' : ''}" data-act="key" data-i="${k}"><i class="kled"></i><span>${sym(s)}</span></button>`).join('')}
  </div>`;
}

function passwordHTML(m) {
  return `<div class="pw">
    <div class="pw-cols n${m.slots.length}">${m.slots.map((_, c) => `
      <div class="pw-col">
        <button class="pw-arrow" data-act="pw" data-col="${c}" data-dir="-1">▲</button>
        <div class="pw-ch">${esc(m.slots[c][m.idx[c]])}</div>
        <button class="pw-arrow" data-act="pw" data-col="${c}" data-dir="1">▼</button>
      </div>`).join('')}
    </div>
    <button class="pw-ok" data-act="pwok">확인</button>
  </div>`;
}

function simonHTML(m, i) {
  const total = m.seq.length;
  const dots = Array.from({ length: total }, (_, k) => `<i class="${m.solved || k < m.stage - 1 ? 'on' : ''}"></i>`).join('');
  return `<div class="simon-wrap">
    <div class="simon" data-mod="${i}">${['red', 'blue', 'green', 'yellow'].map((c) =>
      `<button class="sb s-${c}" data-act="simon" data-color="${c}"></button>`).join('')}</div>
    <div class="simon-stage">${dots}</div>
  </div>`;
}

// 색깔 신호 깜빡임 (화면에서만 계산)
setInterval(() => {
  if (!ROOM || !ROOM.game) return;
  document.querySelectorAll('.simon').forEach((el) => {
    const m = ROOM.game.modules[+el.dataset.mod];
    let lit = null;
    if (m && !m.solved && ROOM.game.status === 'playing') {
      const period = 700;
      const cycle = m.stage * period + 1800;
      const t = Date.now() % cycle;
      const k = Math.floor(t / period);
      if (k < m.stage && t % period < 450) lit = m.seq[k];
    }
    el.querySelectorAll('[data-color]').forEach((b) => b.classList.toggle('lit', b.dataset.color === lit));
  });
}, 50);

// ───────── 해제반 조작 ─────────
function sendView() { socket.emit('view', { zoom, side }); }
$('#bombArea').addEventListener('click', (e) => {
  if (!ME || ME.role !== 'defuser') return;
  const nav = e.target.closest('[data-nav]');
  if (nav) {
    const k = nav.dataset.nav;
    if (k === 'side') side = true;
    else if (k === 'front') side = false;
    else if (k === 'back') zoom = -1;
    sendView();
    renderBomb();
    return;
  }
  const z = e.target.closest('[data-zoom]');
  if (z) { zoom = +z.dataset.zoom; sendView(); renderBomb(); return; }
  if (ROOM.game.status !== 'playing') return;
  const a = e.target.closest('[data-act]');
  if (!a) return;
  const mod = +a.closest('[data-mod]').dataset.mod;
  switch (a.dataset.act) {
    case 'cut': socket.emit('act', { mod, i: +a.dataset.i }); break;
    case 'key': socket.emit('act', { mod, i: +a.dataset.i }); break;
    case 'pw': socket.emit('act', { mod, kind: 'scroll', col: +a.dataset.col, dir: +a.dataset.dir }); break;
    case 'pwok': socket.emit('act', { mod, kind: 'submit' }); break;
    case 'simon':
      a.classList.add('press');
      setTimeout(() => a.classList.remove('press'), 220);
      beep({ red: 330, blue: 392, green: 494, yellow: 587 }[a.dataset.color], 0.18, 'triangle', 0.15);
      socket.emit('act', { mod, color: a.dataset.color });
      break;
  }
});
// 큰 버튼: 누르고 있기 / 떼기
$('#bombArea').addEventListener('pointerdown', (e) => {
  const b = e.target.closest('[data-act="bigbtn"]');
  if (!b || !ME || ME.role !== 'defuser' || ROOM.game.status !== 'playing' || zoom < 0) return;
  const mod = +b.dataset.mod;
  if (ROOM.game.modules[mod].solved) return;
  e.preventDefault();
  holding = mod;
  b.classList.add('down');
  socket.emit('act', { mod, kind: 'press' });
});
function releaseButton() {
  if (holding === null) return;
  socket.emit('act', { mod: holding, kind: 'release' });
  holding = null;
  document.querySelectorAll('.bigbtn.down').forEach((x) => x.classList.remove('down'));
}
window.addEventListener('pointerup', releaseButton);
window.addEventListener('pointercancel', releaseButton);
document.addEventListener('contextmenu', (e) => { if (e.target.closest('#bombArea')) e.preventDefault(); });

// ───────── 타이머 ─────────
function updateTimers() {
  if (!ROOM || !ROOM.game) return;
  const g = ROOM.game;
  const ms = g.status === 'playing' ? Math.max(0, endLocal - performance.now()) : g.remainingMs;
  const txt = RULES.formatTime(ms);
  document.querySelectorAll('.timer-text').forEach((e) => {
    e.textContent = txt;
    e.classList.toggle('danger', ms <= 30000);
  });
  if (g.status === 'playing' && ME && ME.role === 'defuser') {
    const sec = Math.ceil(ms / 1000);
    if (sec !== lastSec) { lastSec = sec; SFX.tick(); }
  }
}
setInterval(updateTimers, 100);

// ───────── 결과 ─────────
function renderResult() {
  const g = ROOM.game;
  const el = $('#result');
  if (g.status === 'playing') { el.classList.add('hidden'); return; }
  const host = ROOM.hostId === socket.id;
  const won = g.status === 'won';
  const allClear = won && g.level === 5;
  el.innerHTML = `<div class="result-card ${won ? 'win' : 'lose'}">
    <div class="big-emoji">${allClear ? '🏆' : won ? '🎉' : '💥'}</div>
    <h2>${allClear ? '모든 레벨 클리어!' : won ? '폭탄 해제 성공!' : '펑! 폭탄이 터졌어요'}</h2>
    <p>${won ? `남은 시간 ${RULES.formatTime(g.remainingMs)}` : { time: '시간이 다 됐어요.', giveup: '해제반이 포기했어요.' }[g.reason] || (g.allowed ? `틀려도 되는 ${g.allowed}번을 넘었어요.` : '레벨 5는 한 번만 틀려도 펑!')}</p>
    <p class="muted">레벨 ${g.level} · 실수 ${g.strikes}번</p>
    ${host ? `<div class="result-btns">
        ${won
          ? `<button class="btn primary" data-res="continue">▶ 계속하기<small>레벨 ${g.level} · 새로운 퍼즐</small></button>
             ${g.level < 5 ? `<button class="btn" data-res="next">⏭ 다음 레벨로 이동<small>레벨 ${g.level + 1}</small></button>` : ''}`
          : `<button class="btn primary" data-res="retry">🔁 다시 도전하기<small>레벨 ${g.level} · 새로운 폭탄</small></button>`}
        <button class="btn ghost" data-res="lobby">대기실로</button>
      </div>` : '<p class="muted">방장이 다음 게임을 고르고 있어요…</p>'}
  </div>`;
  el.classList.remove('hidden');
}
$('#result').addEventListener('click', (e) => {
  const b = e.target.closest('[data-res]');
  if (!b) return;
  const k = b.dataset.res;
  if (k === 'lobby') socket.emit('lobby');
  else socket.emit('restart', { mode: k });
});

// ───────── 전문가반 설명서 ─────────
function chip(c, names) { return `<span class="chip c-${c}">${names[c]}</span>`; }
function buildManual() {
  if (manualBuilt) return;
  manualBuilt = true;
  const R = RULES;
  const W = R.WIRE_COLORS;
  const B = R.BUTTON_COLORS;
  const S = R.SIMON_COLORS;
  const keypadRows = Array.from({ length: R.KEYPAD_COLUMNS[0].length }, (_, r) =>
    `<tr>${R.KEYPAD_COLUMNS.map((col) => `<td class="sym">${sym(col[r])}</td>`).join('')}</tr>`).join('');
  const simonTable = (key) => `<table class="tbl"><tr><th>반짝인 색</th><th>대신 누를 색</th></tr>
    ${Object.keys(S).map((c) => `<tr><td>${chip(c, S)}</td><td>${chip(R.SIMON_MAP[key][c], S)}</td></tr>`).join('')}</table>`;

  $('#manualArea').innerHTML = `<div class="manual">
  <nav class="toc">
    <a href="#m-start">🔰 시작</a><a href="#m-wires">전선</a><a href="#m-button">큰 버튼</a>
    <a href="#m-keypad">기호 키패드</a><a href="#m-password">비밀 단어</a><a href="#m-simon">색깔 신호</a>
  </nav>
  <div class="notepad">📝 메모 &nbsp; 일련번호 <input maxlength="6" placeholder="??????"> &nbsp; 배터리 <input type="number" min="0" max="9" class="num"> 개</div>

  <section id="m-start" class="page">
    <h2>🔰 폭탄 해제 설명서 <span class="lv">중등</span></h2>
    <p>여러분은 <b>전문가반</b>이에요. 폭탄은 볼 수 없어요! <b>해제반</b>이 말로 설명해 주는 모양을 듣고, 이 설명서에서 방법을 찾아 알려 주세요.</p>
    <ul>
      <li>폭탄에는 여러 개의 <b>장치</b>가 붙어 있어요. 모든 장치를 풀면 성공!</li>
      <li>장치 오른쪽 위의 불빛이 <b class="green">초록색</b>이 되면 그 장치는 해제된 거예요.</li>
      <li>틀리면 <b class="red">✕ 실수</b>가 하나씩 쌓여요. <b>틀려도 되는 횟수를 넘거나</b> <b>시간 0초</b>가 되면 펑!</li>
    </ul>
    <table class="tbl">
      <tr><th>레벨</th>${[1, 2, 3, 4, 5].map((n) => `<td><b>${n}</b></td>`).join('')}</tr>
      <tr><th>틀려도 되는 횟수</th>${[1, 2, 3, 4, 5].map((n) => `<td>${RULES.LEVELS[n].allowed ? RULES.LEVELS[n].allowed + '번' : '<b class="red">0번</b>'}</td>`).join('')}</tr>
    </table>
    <h3>가방 옆면 정보</h3>
    <p>몇몇 장치는 가방 옆면 정보가 필요해요. 위 메모 칸에 적어 두면 편해요.</p>
    <ul>
      <li><b>레벨 1~2</b>: 해제반 화면에 가방 옆면이 비스듬히 함께 보여요. 그냥 물어보면 돼요.</li>
      <li><b>레벨 3부터</b>: 해제반이 <b>"가방 옆면 보기"</b>를 눌러 가방을 돌려야 보여요.</li>
    </ul>
    <ul>
      <li><b>일련번호</b>: 영어와 숫자 6글자. <b>마지막 글자는 항상 숫자</b>예요.</li>
      <li><b>배터리</b>: 0개~4개</li>
    </ul>
    <h3>💬 대화 꿀팁</h3>
    <ul>
      <li>"몇 개야?", "무슨 색이야?", "위에서 몇 번째야?"처럼 <b>짧고 분명하게</b> 물어보세요.</li>
      <li>해제반은 행동하기 전에 "지금 ○번 자를게!"라고 <b>한 번 더 확인</b>해요.</li>
    </ul>
  </section>

  <section id="m-wires" class="page">
    <h2>✂️ 전선</h2>
    <p class="shape">모양: 색깔 전선 3~6개가 가로로 놓여 있어요. 왼쪽에 1, 2, 3… 번호가 있어요. 색깔은 빨강·파랑·노랑·초록·흰색·<b>검정</b> 6가지.</p>
    <p><b>전선 개수</b>를 먼저 물어보고, 그 표를 <b>위에서부터 차례로</b> 확인하세요. <b>처음으로 맞는 규칙 하나만</b> 따라요. 정답 전선 1개만 자르면 해제!</p>
    <p class="muted">※ "모음"은 일련번호 속 영어 글자 A, E, U를 말해요.</p>
    <h3>전선이 3개일 때</h3>
    <table class="tbl rules">
      <tr><td>①</td><td>${chip('black', W)} 전선이 있다</td><td>→ <b>첫 번째 검정 전선</b> 자르기</td></tr>
      <tr><td>②</td><td>1번과 3번 전선의 색이 같다</td><td>→ <b>2번</b> 자르기</td></tr>
      <tr><td>③</td><td>배터리가 하나도 없다</td><td>→ <b>3번</b> 자르기</td></tr>
      <tr><td>④</td><td>그 밖의 모든 경우</td><td>→ <b>1번</b> 자르기</td></tr>
    </table>
    <h3>전선이 4개일 때</h3>
    <table class="tbl rules">
      <tr><td>①</td><td>${chip('green', W)} 전선이 2개 이상이다</td><td>→ <b>가장 아래쪽 초록 전선</b> 자르기</td></tr>
      <tr><td>②</td><td>일련번호에 <b>모음</b>이 있고, 1번 전선이 ${chip('black', W)}이다</td><td>→ <b>4번</b> 자르기</td></tr>
      <tr><td>③</td><td>${chip('white', W)} 전선이 하나도 없다</td><td>→ <b>2번</b> 자르기</td></tr>
      <tr><td>④</td><td>그 밖의 모든 경우</td><td>→ <b>3번</b> 자르기</td></tr>
    </table>
    <h3>전선이 5개일 때</h3>
    <table class="tbl rules">
      <tr><td>①</td><td>배터리가 3개 이상이고, ${chip('yellow', W)} 전선이 있다</td><td>→ <b>첫 번째 노란 전선</b> 자르기</td></tr>
      <tr><td>②</td><td>${chip('black', W)} 전선이 하나도 없다</td><td>→ <b>5번</b> 자르기</td></tr>
      <tr><td>③</td><td>${chip('red', W)} 전선과 ${chip('blue', W)} 전선의 개수가 같다 (0개는 제외)</td><td>→ <b>2번</b> 자르기</td></tr>
      <tr><td>④</td><td>그 밖의 모든 경우</td><td>→ <b>1번</b> 자르기</td></tr>
    </table>
    <h3>전선이 6개일 때</h3>
    <table class="tbl rules">
      <tr><td>①</td><td>일련번호 <b>마지막 숫자가 짝수</b>(0 포함)이고, ${chip('red', W)} 전선이 없다</td><td>→ <b>3번</b> 자르기</td></tr>
      <tr><td>②</td><td>${chip('yellow', W)} 전선이 딱 1개이고, ${chip('white', W)} 전선이 2개 이상이다</td><td>→ <b>4번</b> 자르기</td></tr>
      <tr><td>③</td><td>${chip('blue', W)} 전선이 하나도 없다</td><td>→ <b>6번</b> 자르기</td></tr>
      <tr><td>④</td><td>그 밖의 모든 경우</td><td>→ <b>5번</b> 자르기</td></tr>
    </table>
  </section>

  <section id="m-button" class="page">
    <h2>🔴 큰 버튼</h2>
    <p class="shape">모양: 커다란 동그란 버튼 하나. 버튼에 글자가 쓰여 있고, 옆에 길쭉한 띠가 있어요.</p>
    <h3>1단계: 어떻게 누를까?</h3>
    <p>버튼의 <b>색깔</b>과 <b>글자</b>를 물어보고, 위에서부터 처음 맞는 규칙을 따르세요.</p>
    <table class="tbl rules">
      <tr><td>①</td><td>${chip('green', B)} 버튼이고, 배터리가 <b>짝수</b>개(0개 포함)다</td><td>→ <b>짧게 1번</b> 누르기 (톡)</td></tr>
      <tr><td>②</td><td>"출발"이라고 쓰여 있고, 일련번호에 <b>모음</b>(A·E·U)이 있다</td><td>→ <b>짧게 3번</b> 누르기 (톡톡톡)</td></tr>
      <tr><td>③</td><td>${chip('white', B)} 버튼이다</td><td>→ <b>짧게 2번</b> 누르기 (톡톡)</td></tr>
      <tr><td>④</td><td>그 밖의 모든 경우</td><td>→ <b>길게 누르기</b> (2단계로)</td></tr>
    </table>
    <p class="muted">짧게 누를 때는 빠르게 연달아 눌러요. 누른 횟수만큼 버튼 아래에 노란 점이 생기고, 1초 동안 더 누르지 않으면 판정돼요.</p>
    <h3>2단계: 길게 누를 때는 언제 손을 뗄까?</h3>
    <p>버튼을 계속 누르고 있으면 잠시 뒤 옆의 <b>띠에 불</b>이 들어와요. 띠 색깔을 물어보고, <b>타이머 아무 자리에나</b> 아래 숫자가 보일 때 손을 떼게 하세요.</p>
    <table class="tbl"><tr><th>띠 색깔</th><th>이 숫자가 보일 때 떼기</th></tr>
      ${Object.keys(B).map((c) => `<tr><td>${chip(c, B)}</td><td class="big-num">${R.STRIP_DIGIT[c]}</td></tr>`).join('')}
    </table>
    <p class="muted">예: 숫자 7이라면 타이머가 <b>4:37</b> 이나 <b>0:57</b> 처럼 7이 보일 때 떼면 돼요.</p>
  </section>

  <section id="m-keypad" class="page">
    <h2>🔣 기호 키패드</h2>
    <p class="shape">모양: 기호가 그려진 버튼 4개.</p>
    <ol>
      <li>해제반에게 4개 기호의 <b>생김새</b>를 자세히 설명해 달라고 하세요. 비슷한 기호가 많으니 주의! (예: <span class="sym-inline">${sym('♥')}</span>와 <span class="sym-inline">${sym('♡')}</span>, <span class="sym-inline">${sym('☾')}</span>와 <span class="sym-inline">${sym('☽')}</span>, <span class="sym-inline">${sym('♪')}</span>와 <span class="sym-inline">${sym('♫')}</span>)</li>
      <li>아래 ${R.KEYPAD_COLUMNS.length}줄 중에서 <b>4개 기호가 모두 들어 있는 줄</b>은 딱 하나예요. 그 줄을 찾으세요.</li>
      <li>그 줄에서 <b>위에서 아래 순서</b>대로 4개 버튼을 누르게 하세요.</li>
    </ol>
    <table class="tbl keypad-tbl">
      <tr>${R.KEYPAD_COLUMNS.map((_, k) => `<th>${k + 1}줄</th>`).join('')}</tr>
      ${keypadRows}
    </table>
  </section>

  <section id="m-password" class="page">
    <h2>🔤 비밀 단어 (사자성어)</h2>
    <p class="shape">모양: 글자 칸 4개와 ▲▼ 화살표, 그리고 "확인" 버튼.</p>
    <ol>
      <li>해제반은 각 칸을 ▲▼로 돌리면 <b>글자 ${R.PASSWORD_OPTIONS}개</b>를 볼 수 있어요. 칸마다 어떤 글자가 나오는지 물어보세요.</li>
      <li>그 글자들로 만들 수 있는 사자성어는 아래 목록 중 <b>딱 하나</b>예요.</li>
      <li>그 단어를 맞춘 뒤 <b>확인</b>을 누르게 하세요.</li>
    </ol>
    <div class="words">${R.PASSWORD_WORDS.map((w) => `<span>${w}</span>`).join('')}</div>
  </section>

  <section id="m-simon" class="page">
    <h2>🌈 색깔 신호</h2>
    <p class="shape">모양: 빨강·파랑·초록·노랑 버튼 4개가 다이아몬드 모양으로 있고, 불빛이 반짝여요.</p>
    <ol>
      <li>버튼 하나가 반짝여요. 반짝인 색을 아래 표로 바꿔서 <b>다른 색</b>을 누르게 하세요.</li>
      <li>맞으면 다음엔 2개가 차례로 반짝여요. <b>처음부터 순서대로</b> 바꾼 색 2개를 눌러요.</li>
      <li>${R.SIMON_LENGTH}개까지 모두 맞히면 해제! (틀리면 그 단계 처음부터 다시)</li>
    </ol>
    <div class="two-col">
      <div><h3>배터리 짝수개 (0·2·4개)</h3>${simonTable('even')}</div>
      <div><h3>배터리 홀수개 (1·3개)</h3>${simonTable('odd')}</div>
    </div>
  </section>
  <p class="muted center">— 설명서 끝 —</p>
  </div>`;
}

render();
