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

const APP_VERSION = '1.9.1';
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
let humanColor = BLACK;
let starPending = false;
let pendingStarColor = null;
let cpuTimeout = null;
let cpuWorker = null;
let cpuRequestId = 0;      // 古い返事を捨てるための番号
let cpuThinking = false;

function isHumanMode() { return gameMode.startsWith('human-'); }
function isHumanTurn() { return isHumanMode() && !game.result && game.turn === humanColor; }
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

function resultText(r) {
  if (r.reason === 'resign') return `${r.winner === BLACK ? 'Black' : 'White'} wins by resignation`;
  const head = r.reason === 'move-limit' ? `${Rules.MAX_MOVES}-move limit` : 'Both passed';
  const tail = r.winner === null ? 'Draw!' : `🏆 ${r.winner === BLACK ? 'Black' : 'White'} wins!`;
  return `${head} (Black: ${r.score.black} | White: ${r.score.white}). ${tail}`;
}

const ILLEGAL_TEXT = {
  'occupied': 'There is already a stone here.',
  'ko': 'Ko: you cannot play here this turn.',
  'suicide': 'This stone would have no liberties.',
  'captures-own-stones': 'This Star Stone would capture your own stones.',
  'star-used': 'You have already used your Star Stone.',
  'star-expired': 'Star Stones are locked now.'
};

function refreshStatus() {
  if (game.result) setStatus(`🏁 Game Over — ${resultText(game.result)}`);
  else if (cpuThinking) setStatus(`<span>${game.turn === BLACK ? 'Black' : 'White'}</span> is thinking…`);
  else setStatus(currentPlayerLabel());
}

function refresh() {
  drawBoard(); updateStarPanel(); renderLog(); updateStats(); refreshStatus();
}

// ═══════════════════════════════════════════════════════════
//  対局の進行
// ═══════════════════════════════════════════════════════════
// CPUの予定と考え中の計算を、すべて止める
function stopCpu() {
  if (cpuTimeout) { clearTimeout(cpuTimeout); cpuTimeout = null; }
  cpuRequestId++;
  if (cpuThinking && cpuWorker) { cpuWorker.terminate(); cpuWorker = null; }
  cpuThinking = false;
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
  if (game.result) stopCpu();
  refresh();
  return true;
}

function cpuLevelForTurn() {
  if (gameMode === 'cpu-advanced-expert') return game.turn === BLACK ? 'advanced' : 'expert';
  return game.turn === humanColor ? null : gameMode.slice('human-'.length);
}

function cpuTurn() {
  cpuTimeout = null;
  if (game.result || cpuThinking) return;
  const level = cpuLevelForTurn();
  if (!level) return;
  const id = ++cpuRequestId;
  cpuThinking = true;
  refreshStatus();

  const finish = move => {
    if (id !== cpuRequestId) return;   // リセットなどで不要になった返事
    cpuThinking = false;
    play(move);
    if (!isHumanMode()) scheduleCpu(300);
  };
  // 裏で動かせない環境 (ファイルを直接開いた場合など) では、画面側で考える
  const thinkHere = () => {
    if (id !== cpuRequestId) return;
    cpuWorker = null;
    setTimeout(() => { if (id === cpuRequestId) finish(window.HoshiCPU.decide(level, game)); }, 30);
  };

  try {
    if (!cpuWorker) cpuWorker = new Worker(`js/ai-worker.js?v=${APP_VERSION}`);
    cpuWorker.onmessage = e => {
      if (e.data.id !== id) return;
      if (e.data.error) thinkHere(); else finish(e.data.move);
    };
    cpuWorker.onerror = e => { e.preventDefault(); thinkHere(); };
    cpuWorker.postMessage({ id, level, state: game });
  } catch (err) { thinkHere(); }
}

function scheduleCpu(ms) {
  if (game.result) return;
  if (cpuTimeout) clearTimeout(cpuTimeout);
  cpuTimeout = setTimeout(cpuTurn, ms);
}

function startGame() {
  stopCpu();
  gameMode   = document.getElementById('sel-mode').value;
  humanColor = parseInt(document.getElementById('sel-color').value, 10);
  const starExpiry = parseInt(document.querySelector('input[name=expire]:checked').value, 10);

  game = Rules.createGame({ starExpiry });
  lastMove = null; starPending = false; pendingStarColor = null;
  hidePicker(); refresh();

  if (!isHumanMode() || humanColor === WHITE) scheduleCpu(300);
}

// ═══════════════════════════════════════════════════════════
//  棋譜 (SGF)
// ═══════════════════════════════════════════════════════════
function toSGFCoord(x, y) { return String.fromCharCode(97 + x) + String.fromCharCode(97 + y); }

function buildSGF() {
  const expireLabel = ['No Expiry', 'Locked at Empty<=25', 'Locked after Pass'][game.starExpiry];
  const modeLabel = { 'human-expert': 'Human vs Expert', 'human-advanced': 'Human vs Advanced', 'human-classic': 'Human vs Classic' }[gameMode] || 'CPU Match';
  let sgf = `(;GM[1]FF[4]CA[UTF-8]SZ[9]KM[0]AP[Hoshigo:${APP_VERSION}]C[星囲碁 / Hoshi Go Test Type v${APP_VERSION}. Rules: ${Rules.RULES_VERSION}. Mode: ${modeLabel}. StarExpire: ${expireLabel}.]`;
  for (const e of game.log) {
    const name = e.player === BLACK ? 'Black' : 'White';
    const token = (e.type === 'star' ? e.color : e.player) === BLACK ? 'B' : 'W';
    if (e.type === 'pass') sgf += `;${token}[]C[${name} Pass]`;
    else if (e.type === 'resign') sgf += `;${token}[]C[${name} Resigned]`;
    else {
      sgf += `;${token}[${toSGFCoord(e.x, e.y)}]`;
      if (e.type === 'star') sgf += `C[Star Stone Used: Player=${name} / Color=${e.color === BLACK ? 'Black' : 'White'}]`;
    }
  }
  return sgf + ')';
}

function setSGFMsg(msg, isError) {
  const el = document.getElementById('sgf-msg');
  if (el) { el.textContent = msg; el.style.color = isError ? '#f66' : '#80c080'; }
}

function showSGFPreview(sgf) {
  const ta = document.getElementById('sgf-preview');
  if (ta) { ta.value = sgf; ta.classList.add('visible'); }
}

document.getElementById('btn-sgf-gen').addEventListener('click', () => {
  if (game.log.length === 0) { setSGFMsg('No moves recorded.', true); return; }
  const sgf = buildSGF(); showSGFPreview(sgf); setSGFMsg('SGF generated.', false);
});

document.getElementById('btn-sgf-copy').addEventListener('click', () => {
  if (game.log.length === 0) { setSGFMsg('No moves recorded.', true); return; }
  const sgf = buildSGF(); showSGFPreview(sgf);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(sgf).then(() => setSGFMsg('✅ SGF copied to clipboard.', false));
  }
});

document.getElementById('btn-sgf-dl').addEventListener('click', () => {
  if (game.log.length === 0) { setSGFMsg('No moves recorded.', true); return; }
  const sgf = buildSGF();
  showSGFPreview(sgf);

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(sgf).catch(err => {});
  }

  try {
    const blob = new Blob([sgf], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Hoshigo_${new Date().toISOString().slice(0,10).replace(/-/g,'')}.sgf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setSGFMsg('✅ Download started (also copied to clipboard).', false);
  } catch (error) {
    setSGFMsg('🔒 Clipboard fallback activated.', false);
  }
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
  if (play(move)) scheduleCpu(400);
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

document.getElementById('btn-pass').addEventListener('click', () => { if (isHumanTurn() && play({ type: 'pass' })) scheduleCpu(400); });
document.getElementById('btn-resign').addEventListener('click', () => { if (isHumanTurn()) play({ type: 'resign' }); });
document.getElementById('btn-reset').addEventListener('click', startGame);
document.getElementById('btn-start').addEventListener('click', startGame);
document.getElementById('btn-detail-toggle').addEventListener('click', () => {
  const isOpen = document.getElementById('detail-content').classList.toggle('open');
  document.getElementById('detail-arrow').classList.toggle('open', isOpen);
});

startGame();

} catch (initErr) { showFatalError(initErr.message || String(initErr)); }
});
