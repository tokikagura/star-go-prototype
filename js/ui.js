/*
 * 星囲碁 / Hoshi Go - 画面 (ui.js)
 * Concept & Design: 刻神楽 (_tokikagura) / All Rights Reserved
 *
 * 盤の描画、ボタン、音、対局の進行、棋譜。
 * ルールの判定は rules.js、CPUの手は cpu.js に任せる。ここには書かない。
 */
function showFatalError(msg) {
  try {
    const sb = document.getElementById('status-bar');
    if (sb) sb.innerHTML = '<span style="color:#ff6666">⛔ Initialization Error: ' + msg + '</span>';
  } catch(e) {}
  const errDiv = document.createElement('div');
  errDiv.style.cssText = 'position:fixed;top:0;left:0;right:0;background:#5a0000;color:#fff;padding:12px 16px;font-size:0.9rem;z-index:9999;white-space:pre-wrap;word-break:break-all;';
  errDiv.textContent = '⛔ Initialization Error:\n' + msg;
  document.body.insertBefore(errDiv, document.body.firstChild);
}

window.onerror = function(message, source, lineno, colno, error) {
  showFatalError(message + ' (line ' + lineno + ')');
  return false;
};

window.addEventListener('DOMContentLoaded', function () {
try {

if (!window.HoshiRules) throw new Error('js/rules.js was not loaded');
if (!window.HoshiCPU) throw new Error('ai/cpu.js was not loaded');

const APP_VERSION = '1.12.0';
if (!window.HoshiPlayers) throw new Error('js/players.js was not loaded');
if (!window.HoshiRecord) throw new Error('js/record.js was not loaded');
const Rules = window.HoshiRules;
const { SIZE, BLACK, WHITE, EMPTY } = Rules;
const CELL      = 52;
const MARGIN    = 36;
const CANVAS_PX = CELL * (SIZE - 1) + MARGIN * 2;

const canvas = document.getElementById('board-canvas');
if (!canvas) throw new Error('board-canvas not found');
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('Canvas 2D context failed');
canvas.width  = CANVAS_PX;
canvas.height = CANVAS_PX;

// ─── 状態 ───
let game = Rules.createGame();   // 局面はすべてここ。書き換えは play() だけが行う
let lastMove = null;
let gameMode = 'human-expert';
let startedAt = new Date();
let humanColor = BLACK;
let starPending = false;
let pendingStarColor = null;

// 対局者 [黒, 白]。null は人間
let players = [null, null];
let names = ['Human', 'CPU Expert'];
let timeLimitMs = 5000;
let nextTimer = null;
let session = 0;            // 対局の番号。止めた対局の返事を捨てるために使う
let thinking = false;
let loading = false;

// AI対局
const slots = [{ code: null, fileName: '' }, { code: null, fileName: '' }];   // 読み込んだファイル [黒の枠, 白の枠]
let isAiMatch = false;
const results = [];          // 終わったAI対局 (ページを開いている間だけ残る)

function isHumanMode() { return gameMode.startsWith('human-'); }
function isHumanTurn() { return isHumanMode() && !loading && !game.result && game.turn === humanColor; }
function starMoveNo(player) {
  const e = game.log.find(e => e.type === 'star' && e.player === player);
  return e ? e.no : null;
}

// Pure Web Audio API Synth Engine
let audioCtx = null;
function playStoneSound(color, isStar) {
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    
    const now = audioCtx.currentTime;
    
    if (isStar) {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(587.33, now); 
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.12); 
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
      osc.start(now);
      osc.stop(now + 0.6);
    } else {
      osc.type = 'sine';
      const baseFreq = (color === BLACK) ? 210 : 270;
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.07);
      
      gain.gain.setValueAtTime(0.28, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      
      osc.start(now);
      osc.stop(now + 0.07);
    }
  } catch (e) {
    console.log("Audio representation blocked:", e);
  }
}

// ═══════════════════════════════════════════════════════════
//  Drawing System
// ═══════════════════════════════════════════════════════════
function drawBoard() {
  ctx.fillStyle = '#c8a96e';
  ctx.fillRect(0, 0, CANVAS_PX, CANVAS_PX);

  ctx.strokeStyle = '#5a3e1b';
  ctx.lineWidth = 1;
  for (let i = 0; i < SIZE; i++) {
    const p = MARGIN + i * CELL;
    ctx.beginPath(); ctx.moveTo(p, MARGIN); ctx.lineTo(p, MARGIN + (SIZE-1)*CELL); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(MARGIN, p); ctx.lineTo(MARGIN + (SIZE-1)*CELL, p); ctx.stroke();
  }

  ctx.fillStyle = '#5a3e1b';
  for (const hi of [2, 4, 6]) {
    for (const hj of [2, 4, 6]) {
      ctx.beginPath();
      ctx.arc(MARGIN + hj*CELL, MARGIN + hi*CELL, 3, 0, Math.PI*2);
      ctx.fill();
    }
  }

  ctx.fillStyle = '#5a3e1b';
  ctx.font = '11px Courier New';
  const COLS_LABEL = 'ABCDEFGHJ';
  for (let i = 0; i < SIZE; i++) {
    const p = MARGIN + i * CELL;
    ctx.textAlign = 'center';
    ctx.fillText(COLS_LABEL[i], p, MARGIN - 18);
    ctx.fillText(COLS_LABEL[i], p, MARGIN + (SIZE-1)*CELL + 26);
    ctx.textAlign = 'right';
    ctx.fillText(String(SIZE - i), MARGIN - 14, MARGIN + i*CELL + 4);
    ctx.textAlign = 'left';
    ctx.fillText(String(SIZE - i), MARGIN + (SIZE-1)*CELL + 12, MARGIN + i*CELL + 4);
  }

  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++)
      if (game.board[y][x] !== EMPTY) drawStone(x, y, game.board[y][x]);

  // Last Move Marker Ring Overlay
  if (lastMove && game.board[lastMove.y][lastMove.x] !== EMPTY) {
    const lx = MARGIN + lastMove.x * CELL;
    const ly = MARGIN + lastMove.y * CELL;
    ctx.beginPath();
    ctx.arc(lx, ly, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#ff3333';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  if (game.ko) {
    const kx = MARGIN + game.ko.x * CELL;
    const ky = MARGIN + game.ko.y * CELL;
    ctx.strokeStyle = 'red';
    ctx.lineWidth = 2;
    ctx.strokeRect(kx - 6, ky - 6, 12, 12);
  }
}

function drawStone(x, y, color) {
  const cx = MARGIN + x * CELL;
  const cy = MARGIN + y * CELL;
  const r  = CELL * 0.44;
  const isStar = game.stars.some(s => s.x === x && s.y === y);

  const grad = ctx.createRadialGradient(cx - r*0.3, cy - r*0.3, r*0.05, cx, cy, r);
  if (color === BLACK) {
    grad.addColorStop(0, '#555'); grad.addColorStop(1, '#111');
  } else {
    grad.addColorStop(0, '#fff'); grad.addColorStop(1, '#bbb');
  }

  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI*2);
  ctx.fillStyle = grad;
  ctx.fill();

  if (isStar) {
    ctx.strokeStyle = '#ffd700';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle    = color === BLACK ? '#ffd700' : '#b8860b';
    ctx.font         = `bold ${Math.round(r * 0.9)}px serif`;
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★', cx, cy + 1);
    ctx.textBaseline = 'alphabetic';
  } else {
    ctx.strokeStyle = color === BLACK ? '#333' : '#999';
    ctx.lineWidth   = 0.5;
    ctx.stroke();
  }
}

// ═══════════════════════════════════════════════════════════
//  表示の更新
// ═══════════════════════════════════════════════════════════
function setStatus(msg) { document.getElementById('status-bar').innerHTML = msg; }
function currentPlayerLabel() { return game.turn === BLACK ? "<span>Black</span>'s Turn" : "<span>White</span>'s Turn"; }

function updateStarPanel() {
  const panel = document.getElementById('star-panel');
  const badge = document.getElementById('star-human');
  const label = document.getElementById('star-human-label');

  const humanPlaying = isHumanMode();
  if (!humanPlaying) { panel.style.display = 'none'; return; }
  panel.style.display = '';

  const isMyTurn = !game.result && game.turn === humanColor;
  const canUse   = isMyTurn && Rules.canUseStar(game);

  badge.className = 'star-badge' + (game.starUsed[humanColor] ? ' used' : '') + (starPending ? ' active' : '');

  if (game.starUsed[humanColor]) {
    label.textContent = `Your Star Stone (Used: Move ${starMoveNo(humanColor)})`;
  } else if (starPending) {
    label.textContent = '★ Star Stone Pending — Click board to place';
  } else if (!isMyTurn) {
    label.textContent = 'Your Star Stone (Unused)';
  } else if (!canUse) {
    label.textContent = 'Your Star Stone (Locked by rules)';
  } else {
    label.textContent = 'Your Star Stone (Unused) ← Tap to use';
  }
}

function updateStats() {
  const nb = starMoveNo(BLACK), nw = starMoveNo(WHITE);
  document.getElementById('st-moves').textContent = `${game.moveCount} / ${Rules.MAX_MOVES}`;
  document.getElementById('st-pass').textContent  = game.log.filter(e => e.type === 'pass').length;
  document.getElementById('st-star-b').textContent = nb !== null ? `Move ${nb}` : '—';
  document.getElementById('st-star-w').textContent = nw !== null ? `Move ${nw}` : '—';
}

function renderLog() {
  const el = document.getElementById('move-log');
  el.innerHTML = game.log.map(e => {
    const pName = e.player === BLACK ? 'Black' : 'White';
    let cls = '', text = '';
    if (e.type === 'pass') { cls = 'pass-move'; text = `${e.no}. ${pName} — Pass`; }
    else if (e.type === 'resign') { text = `${e.no}. ${pName} — Resigned`; }
    else {
      text = `${e.no}. ${pName} — ${Rules.coordName(e.x, e.y)}`;
      if (e.type === 'star') { cls = 'star-move'; text += ` [Star:${e.color === BLACK ? 'Black' : 'White'}★]`; }
      if (e.captured.length > 0) text += ` (Cap:${e.captured.length})`;
    }
    return `<div class="${cls}">${text}</div>`;
  }).join('');
  el.scrollTop = el.scrollHeight;
}

const FORFEIT_TEXT = { 'illegal-move': 'made an illegal move', 'timeout': 'ran out of time', 'ai-error': 'AI stopped with an error' };

function resultText(r) {
  const win = r.winner === BLACK ? 'Black' : 'White', lose = r.winner === BLACK ? 'White' : 'Black';
  if (r.reason === 'resign') return `${win} wins by resignation`;
  if (FORFEIT_TEXT[r.reason]) return `${win} wins. ${lose} ${FORFEIT_TEXT[r.reason]} (${r.detail})`;
  const head = r.reason === 'move-limit' ? `${Rules.MAX_MOVES}-move limit`
             : r.reason === 'big-capture' ? `${Rules.BIG_CAPTURE}+ stones captured at once` : 'Both passed';
  const tail = r.winner === null ? 'Draw!' : `🏆 ${win} wins!`;
  return `${head} (Black: ${r.score.black} | White: ${r.score.white}). ${tail}`;
}

const ILLEGAL_TEXT = {
  'occupied': 'There is already a stone here.',
  'ko': 'Ko: you cannot play here this turn.',
  'superko': 'This move would repeat an earlier board position.',
  'suicide': 'This stone would have no liberties.',
  'captures-own-stones': 'This Star Stone would capture your own stones.',
  'star-used': 'You have already used your Star Stone.',
  'star-expired': 'Star Stones are locked now.'
};

// AIの名前やエラー文が入るので、HTMLとしてではなく文字として表示する
function setStatusText(msg) { document.getElementById('status-bar').textContent = msg; }

function refreshStatus() {
  if (game.result) setStatusText(`🏁 Game Over — ${resultText(game.result)}`);
  else if (thinking) setStatus(`<span>${game.turn === BLACK ? 'Black' : 'White'}</span> is thinking…`);
  else setStatus(currentPlayerLabel());
}

function refresh() {
  drawBoard(); updateStarPanel(); renderLog(); updateStats(); refreshStatus();
}

// ═══════════════════════════════════════════════════════════
//  対局の進行
// ═══════════════════════════════════════════════════════════
// 予定と考え中の計算を、すべて止める
function stopPlayers() {
  session++;
  if (nextTimer) { clearTimeout(nextTimer); nextTimer = null; }
  for (const p of players) if (p) p.stop();
  thinking = false;
  loading = false;
}

// 手を進める唯一の入口。人間の手もCPUの手も、必ず審判を通る。
function play(move) {
  const player = game.turn;
  const r = Rules.play(game, move);
  if (!r.ok) {
    setStatus(`⛔ Illegal move. ${ILLEGAL_TEXT[r.reason] || ''} ${currentPlayerLabel()}`);
    return false;
  }
  game = r.state;
  starPending = false;
  pendingStarColor = null;
  if (move.type === 'place' || move.type === 'star') {
    lastMove = { x: move.x, y: move.y };
    playStoneSound(move.type === 'star' ? move.color : player, move.type === 'star');
  }
  if (game.result) finishGame(); else refresh();
  return true;
}

function finishGame() {
  stopPlayers();
  refresh();
  if (!isAiMatch) return;
  results.push({ game, names: names.slice(), startedAt });
  renderResults();
}

// 反則、時間切れ、エラーによる負け
function forfeit(player, reason, detail) {
  game = Object.assign({}, game, { result: { reason, winner: 1 - player, score: null, detail: String(detail || '').slice(0, 120) } });
  finishGame();
}

function aiTurn() {
  nextTimer = null;
  const player = game.turn, ai = players[player];
  if (game.result || thinking || !ai) return;
  const s = session;
  thinking = true;
  refreshStatus();
  ai.think(game, timeLimitMs).then(move => {
    if (s !== session) return;
    thinking = false;
    const check = Rules.checkMove(game, move);
    if (!check.ok) {
      const at = move && Number.isInteger(move.x) && Number.isInteger(move.y) && move.x >= 0 && move.x < SIZE && move.y >= 0 && move.y < SIZE;
      forfeit(player, 'illegal-move', check.reason + (at ? ' at ' + Rules.coordName(move.x, move.y) : ''));
      return;
    }
    play(move);
    scheduleAi(isHumanMode() ? 400 : 200);
  }, err => {
    if (s !== session) return;
    thinking = false;
    forfeit(player, err.reason || 'ai-error', err.detail || err);
  });
}

function scheduleAi(ms) {
  if (game.result || !players[game.turn]) return;
  if (nextTimer) clearTimeout(nextTimer);
  nextTimer = setTimeout(aiTurn, ms);
}

// 枠の選択から対局者を作る。枠0は黒、枠1は白 (Human vs AI file では枠0だけを使う)
function makePlayer(slot) {
  const choice = gameMode === 'human-file' ? 'file' : document.getElementById(`sel-ai-${slot}`).value;
  if (choice !== 'file') return window.HoshiPlayers.builtin(choice, APP_VERSION);
  if (!slots[slot].code) throw new Error(`Choose a file for ${gameMode === 'human-file' ? 'the AI' : slot === 0 ? 'Black' : 'White'} first.`);
  return window.HoshiPlayers.external(slots[slot].code, slots[slot].fileName, APP_VERSION);
}

// 新しい1局を始める。newPlayers は [黒, 白]
function beginGame(newPlayers) {
  stopPlayers();
  players = newPlayers;
  names = players.map(p => (p ? p.name : 'Human'));
  const starExpiry = parseInt(document.querySelector('input[name=expire]:checked').value, 10);
  startedAt = new Date();
  game = Rules.createGame({ starExpiry });
  lastMove = null; starPending = false; pendingStarColor = null;
  hidePicker(); hideRecord();
  loading = true;
  refresh();
  setStatusText('Loading AI…');
  const s = session;
  Promise.all(players.map((p, color) => (p ? p.ready().catch(e => { throw { color, detail: e.detail }; }) : null))).then(() => {
    if (s !== session) return;
    loading = false;
    names = players.map(p => (p ? p.name : 'Human'));
    refresh();
    scheduleAi(300);
  }, e => {
    if (s !== session) return;
    stopPlayers();
    players = [null, null];
    loading = true;   // 次に Start するまで、盤は触れない
    setStatusText(`⛔ Could not load ${e.color === BLACK ? 'Black' : 'White'} AI: ${e.detail}`);
  });
}

function startGame() {
  stopPlayers();
  gameMode   = document.getElementById('sel-mode').value;
  humanColor = parseInt(document.getElementById('sel-color').value, 10);
  timeLimitMs = parseInt(document.getElementById('sel-time').value, 10) * 1000;
  isAiMatch = gameMode === 'ai-match';
  try {
    if (isAiMatch) {
      beginGame([makePlayer(0), makePlayer(1)]);
    } else {
      const ai = gameMode === 'human-file' ? makePlayer(0) : window.HoshiPlayers.builtin(gameMode.slice('human-'.length), APP_VERSION);
      beginGame(humanColor === BLACK ? [null, ai] : [ai, null]);
    }
  } catch (e) {
    players = [null, null];
    game = Rules.createGame(); lastMove = null; loading = true;
    refresh();
    setStatusText('⛔ ' + e.message);
  }
}

// ═══════════════════════════════════════════════════════════
//  AI対局の設定と結果
// ═══════════════════════════════════════════════════════════
function updateModeUI() {
  const mode = document.getElementById('sel-mode').value;
  const show = (id, on) => { document.getElementById(id).style.display = on ? '' : 'none'; };
  show('row-color', mode !== 'ai-match');
  show('ai-card', mode === 'ai-match' || mode === 'human-file');
  show('ai-slot-1', mode === 'ai-match');
  show('row-swap', mode === 'ai-match');
  document.getElementById('label-ai-0').textContent = mode === 'human-file' ? 'AI file:' : '⚫ Black:';
  for (const slot of [0, 1]) {
    const isFile = mode === 'human-file' || document.getElementById(`sel-ai-${slot}`).value === 'file';
    show(`sel-ai-${slot}`, mode === 'ai-match');
    show(`row-ai-file-${slot}`, isFile);
  }
}

for (const slot of [0, 1]) {
  document.getElementById(`sel-ai-${slot}`).addEventListener('change', updateModeUI);
  document.getElementById(`file-ai-${slot}`).addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    file.text().then(code => {
      slots[slot] = { code, fileName: file.name };
      showFileName(slot);
    }, () => { document.getElementById(`name-ai-${slot}`).textContent = '⛔ Could not read this file.'; });
  });
}
document.getElementById('sel-mode').addEventListener('change', updateModeUI);

function showFileName(slot) {
  document.getElementById(`name-ai-${slot}`).textContent = slots[slot].code ? '✅ ' + slots[slot].fileName : '';
}

// 黒と白のAIを入れ替える。打っている途中の対局には影響しない
document.getElementById('btn-swap').addEventListener('click', () => {
  const a = document.getElementById('sel-ai-0'), b = document.getElementById('sel-ai-1');
  [a.value, b.value] = [b.value, a.value];
  slots.reverse();
  for (const slot of [0, 1]) { document.getElementById(`file-ai-${slot}`).value = ''; showFileName(slot); }
  updateModeUI();
});

function renderResults() {
  const box = document.getElementById('match-results');
  box.textContent = '';
  results.forEach((r, i) => {
    const row = document.createElement('div');
    row.className = 'setting-row';
    const text = document.createElement('span');
    const res = r.game.result;
    const score = res.score ? `${res.score.black}-${res.score.white}` : res.reason;
    text.textContent = `Game ${i + 1}: ⚫ ${r.names[BLACK]} vs ⚪ ${r.names[WHITE]} — ${res.winner === null ? 'Draw' : r.names[res.winner] + (res.winner === BLACK ? ' (⚫)' : ' (⚪)') + ' wins'} ${score}`;
    text.style.fontSize = '0.8rem';
    const btn = document.createElement('button');
    btn.className = 'action'; btn.textContent = 'Record';
    btn.addEventListener('click', () => { recordOf = r; if (showRecord()) document.getElementById('record-preview').scrollIntoView({ block: 'center' }); });
    row.append(text, btn);
    box.append(row);
  });
}

// ═══════════════════════════════════════════════════════════
//  棋譜 (作り方は record.js)
// ═══════════════════════════════════════════════════════════
let recordOf = null;   // 結果一覧から選んだ対局。null なら今の対局

function hideRecord() {
  recordOf = null;
  document.getElementById('record-preview').classList.remove('visible');
  setRecordMsg('', false);
}

function buildRecord() {
  const r = recordOf || { game, names, startedAt };
  const info = { black: r.names[BLACK], white: r.names[WHITE], app: APP_VERSION, date: r.startedAt };
  const isSGF = document.getElementById('sel-record').value === 'sgf';
  const p = n => String(n).padStart(2, '0'), d = r.startedAt;
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  return {
    text: isSGF ? window.HoshiRecord.toSGF(r.game, info) : window.HoshiRecord.toText(r.game, info),
    name: `Hoshigo_${stamp}_${info.black}-${info.white}`.replace(/[^\p{L}\p{N}._-]+/gu, '_') + (isSGF ? '.sgf' : '.hgpn.txt')
  };
}

function setRecordMsg(msg, isError) {
  const el = document.getElementById('record-msg');
  el.textContent = msg; el.style.color = isError ? '#f66' : '#80c080';
}

// 棋譜を作って表示する。まだ1手もなければ null
function showRecord() {
  const target = recordOf ? recordOf.game : game;
  if (target.log.length === 0 && !target.result) { setRecordMsg('No moves recorded.', true); return null; }
  const rec = buildRecord();
  const ta = document.getElementById('record-preview');
  ta.value = rec.text; ta.classList.add('visible');
  setRecordMsg(target.result ? 'Record generated.' : 'Record generated (game not finished).', false);
  return rec;
}

document.getElementById('btn-rec-gen').addEventListener('click', showRecord);
document.getElementById('btn-rec-copy').addEventListener('click', () => {
  const rec = showRecord();
  if (!rec) return;
  const failed = () => setRecordMsg('Could not copy. Long press the text below to copy.', true);
  if (!navigator.clipboard || !navigator.clipboard.writeText) { failed(); return; }
  navigator.clipboard.writeText(rec.text).then(() => setRecordMsg('✅ Copied to clipboard.', false), failed);
});
document.getElementById('btn-rec-dl').addEventListener('click', () => {
  const rec = showRecord();
  if (!rec) return;
  const url = URL.createObjectURL(new Blob([rec.text], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url; a.download = rec.name;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  setRecordMsg('✅ Download started.', false);
});

// ═══════════════════════════════════════════════════════════
//  操作
// ═══════════════════════════════════════════════════════════
function screenToBoard(clientX, clientY) {
  const rect   = canvas.getBoundingClientRect();
  const scaleX = CANVAS_PX / rect.width;
  const scaleY = CANVAS_PX / rect.height;
  return {
    x: Math.round(((clientX - rect.left) * scaleX - MARGIN) / CELL),
    y: Math.round(((clientY - rect.top) * scaleY - MARGIN) / CELL)
  };
}

canvas.addEventListener('click', e => {
  if (!isHumanTurn()) return;
  const { x, y } = screenToBoard(e.clientX, e.clientY);
  if (x < 0 || x >= SIZE || y < 0 || y >= SIZE) return;
  const move = starPending ? { type: 'star', x, y, color: pendingStarColor } : { type: 'place', x, y };
  if (play(move)) scheduleAi(400);
});

canvas.addEventListener('mousemove', e => {
  if (!isHumanTurn()) return;
  const { x, y } = screenToBoard(e.clientX, e.clientY);
  drawBoard();
  if (x >= 0 && x < SIZE && y >= 0 && y < SIZE && game.board[y][x] === EMPTY) {
    // 星石の選択中は、選んだ色で表示する
    const previewColor = starPending ? pendingStarColor : game.turn;
    ctx.beginPath(); ctx.arc(MARGIN + x * CELL, MARGIN + y * CELL, CELL * 0.44, 0, Math.PI * 2);
    ctx.fillStyle = previewColor === BLACK ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.5)'; ctx.fill();
  }
});
canvas.addEventListener('mouseleave', drawBoard);

function showPicker() { document.getElementById('overlay').classList.add('visible'); document.getElementById('star-picker').classList.add('visible'); }
function hidePicker() { document.getElementById('overlay').classList.remove('visible'); document.getElementById('star-picker').classList.remove('visible'); }
function pickStar(color) {
  hidePicker(); starPending = true; pendingStarColor = color; updateStarPanel();
  setStatus(`★ Star Stone (${color === BLACK ? 'Black' : 'White'}): Click on the board to place.`);
}
function cancelStar() { hidePicker(); starPending = false; pendingStarColor = null; updateStarPanel(); }

document.getElementById('star-human').addEventListener('click', () => { if (isHumanTurn() && Rules.canUseStar(game)) showPicker(); });
document.getElementById('star-pick-black').addEventListener('click', () => pickStar(BLACK));
document.getElementById('star-pick-white').addEventListener('click', () => pickStar(WHITE));
document.getElementById('star-pick-cancel').addEventListener('click', cancelStar);
document.getElementById('overlay').addEventListener('click', cancelStar);

document.getElementById('btn-pass').addEventListener('click', () => { if (isHumanTurn() && play({ type: 'pass' })) scheduleAi(400); });
document.getElementById('btn-resign').addEventListener('click', () => { if (isHumanTurn()) play({ type: 'resign' }); });
document.getElementById('btn-reset').addEventListener('click', startGame);
document.getElementById('btn-start').addEventListener('click', startGame);
document.getElementById('btn-detail-toggle').addEventListener('click', () => {
  const isOpen = document.getElementById('detail-content').classList.toggle('open');
  document.getElementById('detail-arrow').classList.toggle('open', isOpen);
});

updateModeUI();
startGame();

} catch (initErr) { showFatalError(initErr.message || String(initErr)); }
});
