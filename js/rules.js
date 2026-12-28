/*
 * 星囲碁 / Hoshi Go - 審判 (rules.js)
 * 対応ルール: ルールブック 1.2
 * Concept & Design: 刻神楽 (_tokikagura) / All Rights Reserved
 *
 * このファイルはルールの判定だけを行う。画面・音・AIの処理は書かない。
 * 渡された局面は書き換えず、必ず新しい局面を返す。
 *
 * 手の形:
 *   { type: 'place', x, y }          自分の色の石
 *   { type: 'star',  x, y, color }   星石 (color は BLACK か WHITE)
 *   { type: 'pass' }
 *   { type: 'resign' }
 * 座標: x は左から 0-8 (A-J)、y は上から 0-8 (9-1)。盤は board[y][x]。
 */
(function (root) {
  'use strict';

  const SIZE = 9;
  const BLACK = 0;
  const WHITE = 1;
  const EMPTY = -1;
  const MAX_MOVES = 200;
  const BIG_CAPTURE = 20;       // 一手でこの数以上取り、得点でも上回れば終局 (7.1)

  // 星石の期限 (ルールブック 6.4)
  const EXPIRY_NONE = 0;        // 期限なし
  const EXPIRY_EMPTY_25 = 1;    // 空点が25以下になったら使えない
  const EXPIRY_FIRST_PASS = 2;  // 最初のパスのあとは使えない

  function inBounds(x, y) {
    return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < SIZE && y >= 0 && y < SIZE;
  }

  function neighbors(x, y) {
    return [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].filter(([nx, ny]) => inBounds(nx, ny));
  }

  function countEmpty(board) {
    let n = 0;
    for (const row of board) for (const v of row) if (v === EMPTY) n++;
    return n;
  }

  // 盤面を81文字にする。同じ盤面なら必ず同じ文字列になる (5.5)
  function boardKey(board) {
    return board.map(row => row.map(v => (v === EMPTY ? '.' : v)).join('')).join('');
  }

  // つながった石と呼吸点 (第4章)
  function getGroup(board, x, y) {
    const color = board[y][x];
    const seen = new Set([y * SIZE + x]);
    const liberties = new Set();
    const stones = [[x, y]];
    for (let i = 0; i < stones.length; i++) {
      for (const [nx, ny] of neighbors(stones[i][0], stones[i][1])) {
        const key = ny * SIZE + nx;
        if (board[ny][nx] === EMPTY) liberties.add(key);
        else if (board[ny][nx] === color && !seen.has(key)) { seen.add(key); stones.push([nx, ny]); }
      }
    }
    return { color, stones, liberties: [...liberties].map(k => [k % SIZE, Math.floor(k / SIZE)]) };
  }

  // 石を1個置いた結果を計算する (第4章、5.1、5.2、5.4)。元の盤は変えない。
  function putStone(board, x, y, stoneColor, ko) {
    if (!inBounds(x, y)) return { ok: false, reason: 'out-of-board' };
    if (board[y][x] !== EMPTY) return { ok: false, reason: 'occupied' };
    if (ko && ko.x === x && ko.y === y) return { ok: false, reason: 'ko' };

    const next = board.map(row => row.slice());
    next[y][x] = stoneColor;

    const captured = [];
    for (const [nx, ny] of neighbors(x, y)) {
      if (next[ny][nx] !== 1 - stoneColor) continue;
      const g = getGroup(next, nx, ny);
      if (g.liberties.length === 0) {
        for (const [sx, sy] of g.stones) { next[sy][sx] = EMPTY; captured.push([sx, sy]); }
      }
    }

    const self = getGroup(next, x, y);
    if (self.liberties.length === 0) return { ok: false, reason: 'suicide' };

    const isKo = captured.length === 1 && self.stones.length === 1 && self.liberties.length === 1;
    return { ok: true, board: next, captured, ko: isKo ? { x: captured[0][0], y: captured[0][1] } : null };
  }

  function createGame(options) {
    const expiry = options && options.starExpiry !== undefined ? options.starExpiry : EXPIRY_NONE;
    if (![EXPIRY_NONE, EXPIRY_EMPTY_25, EXPIRY_FIRST_PASS].includes(expiry)) throw new Error('unknown starExpiry: ' + expiry);
    const board = Array.from({ length: SIZE }, () => Array(SIZE).fill(EMPTY));
    return {
      board,
      history: [boardKey(board)], // これまでに現れた盤面 (今の盤面を含む)
      turn: BLACK,
      ko: null,
      moveCount: 0,               // パスを含む、両者合計の手数
      consecutivePasses: 0,
      anyPass: false,
      starExpiry: expiry,
      starUsed: [false, false],   // [黒, 白] が使ったか
      stars: [],                  // 盤に残っている星石 { x, y, color, by }
      log: [],
      result: null                // 終局すると { reason, winner, score }。引き分けは winner: null
    };
  }

  // 今、手番のプレイヤーが星石を使えるか (6.1、6.4)
  function canUseStar(state) {
    if (state.result || state.starUsed[state.turn]) return false;
    if (state.starExpiry === EXPIRY_EMPTY_25) return countEmpty(state.board) > 25;
    if (state.starExpiry === EXPIRY_FIRST_PASS) return !state.anyPass;
    return true;
  }

  // 置く手を調べる。置けるなら、置いた結果も返す。
  function tryStone(state, move) {
    let stoneColor = state.turn;
    if (move.type === 'star') {
      if (move.color !== BLACK && move.color !== WHITE) return { ok: false, reason: 'bad-star-color' };
      if (state.starUsed[state.turn]) return { ok: false, reason: 'star-used' };
      if (!canUseStar(state)) return { ok: false, reason: 'star-expired' };
      stoneColor = move.color;
    }
    const r = putStone(state.board, move.x, move.y, stoneColor, state.ko);
    // 相手の色の星石が取るのは、必ず自分の石。この置き方は反則 (5.3)
    if (r.ok && stoneColor !== state.turn && r.captured.length > 0) return { ok: false, reason: 'captures-own-stones' };
    // 前に現れた盤面に戻す手は反則 (5.5)。石を取らない手でも、取られた跡に打ち直すと戻ることがある
    if (r.ok && state.history && state.history.includes(boardKey(r.board))) return { ok: false, reason: 'superko' };
    return r;
  }

  // その手が打てるか。{ ok: true } か { ok: false, reason }
  function checkMove(state, move) {
    if (state.result) return { ok: false, reason: 'game-over' };
    if (!move || typeof move !== 'object') return { ok: false, reason: 'bad-move' };
    if (move.type === 'pass' || move.type === 'resign') return { ok: true };
    if (move.type !== 'place' && move.type !== 'star') return { ok: false, reason: 'bad-move' };
    const r = tryStone(state, move);
    return r.ok ? { ok: true } : { ok: false, reason: r.reason };
  }

  // 得点 (第8章)。盤上の石はすべて生きているものとして数える。
  function score(board) {
    const total = [0, 0];
    const seen = new Set();
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (board[y][x] !== EMPTY) { total[board[y][x]]++; continue; }
        if (seen.has(y * SIZE + x)) continue;
        seen.add(y * SIZE + x);
        const region = [[x, y]];
        const border = new Set();
        for (let i = 0; i < region.length; i++) {
          for (const [nx, ny] of neighbors(region[i][0], region[i][1])) {
            const key = ny * SIZE + nx;
            if (board[ny][nx] !== EMPTY) border.add(board[ny][nx]);
            else if (!seen.has(key)) { seen.add(key); region.push([nx, ny]); }
          }
        }
        if (border.size === 1) total[[...border][0]] += region.length;
      }
    }
    return { black: total[BLACK], white: total[WHITE] };
  }

  function scoredResult(board, reason) {
    const s = score(board);
    return { reason, winner: s.black > s.white ? BLACK : s.white > s.black ? WHITE : null, score: s };
  }

  // 手を進める。{ ok: true, state } か { ok: false, reason }
  function play(state, move) {
    const check = checkMove(state, move);
    if (!check.ok) return check;
    const player = state.turn;
    const next = Object.assign({}, state, { starUsed: state.starUsed.slice() });

    if (move.type === 'resign') {
      next.log = state.log.concat({ no: state.moveCount + 1, player, type: 'resign' });
      next.result = { reason: 'resign', winner: 1 - player, score: null };
      return { ok: true, state: next };
    }

    next.moveCount = state.moveCount + 1;
    next.turn = 1 - player;

    if (move.type === 'pass') {
      next.ko = null;
      next.anyPass = true;
      next.consecutivePasses = state.consecutivePasses + 1;
      next.log = state.log.concat({ no: next.moveCount, player, type: 'pass' });
      if (next.consecutivePasses >= 2) next.result = scoredResult(next.board, 'two-passes');
    } else {
      const r = tryStone(state, move);
      const gone = new Set(r.captured.map(([x, y]) => y * SIZE + x));
      next.board = r.board;
      next.history = (state.history || [boardKey(state.board)]).concat(boardKey(r.board));
      next.ko = r.ko;
      next.consecutivePasses = 0;
      next.stars = state.stars.filter(s => !gone.has(s.y * SIZE + s.x));
      const entry = { no: next.moveCount, player, type: move.type, x: move.x, y: move.y, captured: r.captured };
      if (move.type === 'star') {
        next.starUsed[player] = true;
        next.stars = next.stars.concat({ x: move.x, y: move.y, color: move.color, by: player });
        entry.color = move.color;
      }
      next.log = state.log.concat(entry);
      if (r.captured.length >= BIG_CAPTURE) {
        const result = scoredResult(next.board, 'big-capture');
        if (result.winner === player) next.result = result;
      }
    }

    if (!next.result && next.moveCount >= MAX_MOVES) next.result = scoredResult(next.board, 'move-limit');
    return { ok: true, state: next };
  }

  // 打てる手の一覧。パスはいつでも打てるので含めない。
  function legalMoves(state) {
    const place = [];
    const star = [];
    if (state.result) return { place, star };
    const starOK = canUseStar(state);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (state.board[y][x] !== EMPTY) continue;
        if (tryStone(state, { type: 'place', x, y }).ok) place.push({ type: 'place', x, y });
        if (!starOK) continue;
        for (const color of [BLACK, WHITE]) {
          const m = { type: 'star', x, y, color };
          if (tryStone(state, m).ok) star.push(m);
        }
      }
    }
    return { place, star };
  }

  const COLS = 'ABCDEFGHJ';
  function coordName(x, y) { return COLS[x] + (SIZE - y); }

  const api = {
    RULES_VERSION: '1.2',
    SIZE, BLACK, WHITE, EMPTY, MAX_MOVES, BIG_CAPTURE,
    EXPIRY_NONE, EXPIRY_EMPTY_25, EXPIRY_FIRST_PASS,
    createGame, checkMove, play, legalMoves, canUseStar, score,
    getGroup, neighbors, countEmpty, coordName
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HoshiRules = Object.freeze(api);
})(typeof self !== 'undefined' ? self : this);
