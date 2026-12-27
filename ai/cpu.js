/*
 * 星囲碁 / Hoshi Go - 内蔵CPU (cpu.js)  Classic / Advanced / Expert
 * Concept & Design: 刻神楽 (_tokikagura) / All Rights Reserved
 *
 * 使い方: HoshiCPU.decide(level, state) が、打つ手を1つ返す。
 *   level: 'classic' | 'advanced' | 'expert'
 *   state: rules.js の局面。書き換えない。
 *   戻り値: rules.js の手の形 ({ type:'place'|'star'|'pass'|'resign', ... })
 * 考え方は v1.7.1 と同じ。反則かどうかの最終判断は rules.js が行う。
 */
(function (root) {
'use strict';

const Rules = typeof module !== 'undefined' && module.exports ? require('../js/rules.js') : root.HoshiRules;
const { SIZE, BLACK, WHITE, EMPTY } = Rules;

// ─── Score Weights ───
const SCORE_CAPTURE        = 130;
const SCORE_ESCAPE_ATARI   = 110;
const SCORE_NEAR_STONE     =  14;
const SCORE_NEAR_STONE2    =   7;
const SCORE_EDGE_PENALTY   = -35;
const SCORE_SECOND_LINE_OPENING_PENALTY = -10;
const SCORE_TERRITORY_BASE =  18;
const SCORE_CENTER_BONUS   =   4;
const SCORE_JITTER         =   8;
const SIMPLE_STAR_MIN_MOVE = 10;
const SCORE_STAR_NEAR_OPP  = 30;
const SCORE_STAR_NEAR_ATARI= 30;
const SIMPLE_AI_CANDIDATES = 10;
const SIMPLE_AI_REPLY_LIMIT = 6;
const SIMPLE_AI_RESCUE_LIMIT = 4;
const EXPERT_AI_CANDIDATES = 12;
const EXPERT_AI_REPLY_LIMIT = 7;
const EXPERT_AI_RESCUE_LIMIT = 4;

// MCTS Search scaled down for mobile-friendly browser performance
const EXPERT_MCTS_PLAYOUTS = 4; 
const EXPERT_MCTS_DEPTH = 24;
const EXPERT_MCTS_TOP_K = 5;

// ─── 考えている局面 (decide のたびに入れ直す) ───
let board = [];
let koPoint = null;
let totalMoves = 0;
let moveLog = [];
let state = null;

function loadState(s) {
  state = s;
  board = s.board.map(r => r.slice());
  koPoint = s.ko;
  totalMoves = s.moveCount;
  moveLog = s.log.map(e => e.type === 'star' ? Object.assign({}, e, { type: 'place' }) : e);
}

function canUseStarStone(color) {
  return Rules.canUseStar(color === state.turn ? state : Object.assign({}, state, { turn: color }));
}

// ─── 読みのための石の操作 (試し打ち用) ───
function inBounds(x, y) { return x >= 0 && x < SIZE && y >= 0 && y < SIZE; }

function neighbors(x, y) {
  return [[x-1,y],[x+1,y],[x,y-1],[x,y+1]].filter(([nx,ny]) => inBounds(nx,ny));
}

function getGroup(brd, x, y) {
  const color     = brd[y][x];
  const stones    = [];
  const liberties = new Set();
  const visited   = new Set();
  const stack     = [[x, y]];

  while (stack.length) {
    const [cx, cy] = stack.pop();
    const key = `${cx},${cy}`;
    if (visited.has(key)) continue;
    visited.add(key);
    stones.push([cx, cy]);
    for (const [nx, ny] of neighbors(cx, cy)) {
      if (brd[ny][nx] === EMPTY) {
        liberties.add(`${nx},${ny}`);
      } else if (brd[ny][nx] === color && !visited.has(`${nx},${ny}`)) {
        stack.push([nx, ny]);
      }
    }
  }
  return { stones, liberties };
}

function cloneBoard(brd) { return brd.map(r => [...r]); }

function placeStonePure(brd, x, y, color, koP) {
  if (brd[y][x] !== EMPTY) return { ok: false };
  if (koP && koP.x === x && koP.y === y) return { ok: false };

  brd[y][x] = color;
  const opp = 1 - color;
  const captured = [];

  for (const [nx, ny] of neighbors(x, y)) {
    if (brd[ny][nx] === opp) {
      const g = getGroup(brd, nx, ny);
      if (g.liberties.size === 0) {
        for (const [sx, sy] of g.stones) {
          brd[sy][sx] = EMPTY;
          captured.push([sx, sy]);
        }
      }
    }
  }

  const self = getGroup(brd, x, y);
  if (self.liberties.size === 0) {
    brd[y][x] = EMPTY;
    for (const [sx, sy] of captured) brd[sy][sx] = opp;
    return { ok: false };
  }

  let newKo = null;
  if (captured.length === 1 && self.stones.length === 1 && self.liberties.size === 1) {
    newKo = { x: captured[0][0], y: captured[0][1] };
  }
  return { ok: true, captured, newKo };
}

function isLegalPure(brd, x, y, color, koP) {
  if (brd[y][x] !== EMPTY) return false;
  if (koP && koP.x === x && koP.y === y) return false;
  const tmp = cloneBoard(brd);
  return placeStonePure(tmp, x, y, color, koP).ok;
}

function getLegalMovesPure(brd, color, koP) {
  const moves = [];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (isLegalPure(brd, x, y, color, koP)) moves.push([x, y]);
    }
  }
  return moves;
}

function getAtariPointsOn(brd, color) {
  const atariPoints = new Set();
  const visited = new Set();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (brd[y][x] !== color) continue;
      const key = `${x},${y}`;
      if (visited.has(key)) continue;
      const g = getGroup(brd, x, y);
      g.stones.forEach(([sx, sy]) => visited.add(`${sx},${sy}`));
      if (g.liberties.size === 1) {
        g.liberties.forEach(lib => atariPoints.add(lib));
        for (const [sx, sy] of g.stones) {
          for (const [nx, ny] of neighbors(sx, sy)) {
            if (brd[ny][nx] === EMPTY) atariPoints.add(`${nx},${ny}`);
          }
        }
      }
    }
  }
  return atariPoints;
}

function getAtariPoints(color) { return getAtariPointsOn(board, color); }
function hasAdjacentStoneOn(brd, x, y) { return neighbors(x, y).some(([nx, ny]) => brd[ny][nx] !== EMPTY); }
function isEdge(x, y) { return x === 0 || x === SIZE - 1 || y === 0 || y === SIZE - 1; }
function isSecondLine(x, y) { return x === 1 || x === SIZE - 2 || y === 1 || y === SIZE - 2; }
function isPrimeTerritory(x, y) {
  return (x === 2 || x === 3 || x === SIZE - 3 || x === SIZE - 4) &&
         (y === 2 || y === 3 || y === SIZE - 3 || y === SIZE - 4);
}
function isCenterish(x, y) { return x >= 3 && x <= SIZE - 4 && y >= 3 && y <= SIZE - 4; }
function openingPhase(moveNo) { return moveNo < 18; }
function middlePhase(moveNo) { return moveNo >= 18 && moveNo < 48; }

function countAround(brd, x, y, color, radius) {
  let own = 0, opp = 0, empty = 0;
  const enemy = 1 - color;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx, ny = y + dy;
      if (!inBounds(nx, ny)) continue;
      const v = brd[ny][nx];
      if (v === color) own++;
      else if (v === enemy) opp++;
      else empty++;
    }
  }
  return { own, opp, empty };
}

function quadrantOf(x, y) {
  if (x <= 3 && y <= 3) return 0;
  if (x >= 5 && y <= 3) return 1;
  if (x <= 3 && y >= 5) return 2;
  if (x >= 5 && y >= 5) return 3;
  return -1;
}

function quadrantCounts(brd, color) {
  const counts = [0, 0, 0, 0];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (brd[y][x] !== color) continue;
      const q = quadrantOf(x, y);
      if (q >= 0) counts[q]++;
    }
  }
  return counts;
}

function positionValue(x, y) {
  let v = 0;
  if ((x === 2 || x === 6) && (y === 2 || y === 6)) v += 22;
  if (isPrimeTerritory(x, y)) v += 12;
  if (isEdge(x, y)) v -= 12;
  if (x === 4 && y === 4) v -= 5;
  return v;
}

function localDensityPenalty(brd, x, y, color, moveNo) {
  const r1 = countAround(brd, x, y, color, 1);
  const r2 = countAround(brd, x, y, color, 2);
  let penalty = 0;
  if (openingPhase(moveNo)) {
    if (r1.own >= 2 && r1.opp === 0) penalty -= 34;
    if (r1.own >= 3) penalty -= 52;
    if (r2.own >= 4 && r2.opp <= 1) penalty -= 38;
  } else if (middlePhase(moveNo)) {
    if (r1.own >= 3 && r1.empty <= 3) penalty -= 25;
  }
  return penalty;
}

function openingExpansionBonus(brd, x, y, color, moveNo) {
  const opp = 1 - color;
  const ownQ = quadrantCounts(brd, color);
  const oppQ = quadrantCounts(brd, opp);
  const q = quadrantOf(x, y);
  let score = 0;

  if (openingPhase(moveNo)) {
    if ((x === 2 || x === 6) && (y === 2 || y === 6)) score += 62;
    if (q >= 0) {
      if (ownQ[q] === 0) score += 48;
      else if (ownQ[q] === 1) score += 14;
      if (oppQ[q] > ownQ[q]) score += 22;
    }
  }
  return score;
}

function estimatedTerritoryScore(brd, color) {
  const opp = 1 - color;
  let score = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (brd[y][x] !== EMPTY) continue;
      const mine = countAround(brd, x, y, color, 2);
      const theirs = countAround(brd, x, y, opp, 2);
      const diff = mine.own - theirs.own;
      if (diff >= 3 && mine.opp <= 1) score += 12;
      else if (diff >= 1) score += 4;
      else if (diff <= -3 && theirs.opp <= 1) score -= 12;
      else if (diff <= -1) score -= 4;
    }
  }
  return score;
}

function territoryPotential(brd, x, y, color, moveNo) {
  const r1 = countAround(brd, x, y, color, 1);
  let score = 0;
  score += r1.own * 8 - r1.opp * 9;
  if (r1.own >= 2 && r1.opp === 0 && r1.empty >= 3) score += SCORE_TERRITORY_BASE;
  if (openingPhase(moveNo)) {
    if (isEdge(x, y)) score += SCORE_EDGE_PENALTY * 1.4;
  }
  return score;
}

function groupLibertyScore(brd, color) {
  let score = 0;
  const visited = new Set();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (brd[y][x] !== color) continue;
      const key = `${x},${y}`;
      if (visited.has(key)) continue;
      const g = getGroup(brd, x, y);
      g.stones.forEach(([sx, sy]) => visited.add(`${sx},${sy}`));
      const libs = g.liberties.size;
      score += Math.min(libs, SIZE) * 7;
      if (libs === 1) score -= 95 + g.stones.length * 20;
      else if (libs === 2) score -= 28;
    }
  }
  return score;
}

function evaluateBoard(brd, color) {
  const opp = 1 - color;
  let score = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const v = brd[y][x];
      if (v === color) score += 15 + positionValue(x, y) * 0.6;
      else if (v === opp) score -= 15 + positionValue(x, y) * 0.6;
    }
  }
  score += estimatedTerritoryScore(brd, color) * 1.15;
  score += groupLibertyScore(brd, color);
  score -= groupLibertyScore(brd, opp) * 0.90;
  return score;
}

function moveHeuristicOn(brd, x, y, color, koP, moveNo) {
  const tmp = cloneBoard(brd);
  const result = placeStonePure(tmp, x, y, color, koP);
  if (!result.ok) return -Infinity;

  const opp = 1 - color;
  const atariPoints = getAtariPointsOn(brd, color);
  const oppAtari = getAtariPointsOn(brd, opp);
  const selfAfter = getGroup(tmp, x, y);
  let score = 0;

  if (result.captured.length > 0) score += SCORE_CAPTURE + result.captured.length * 20;
  if (atariPoints.has(`${x},${y}`)) score += SCORE_ESCAPE_ATARI;
  if (oppAtari.has(`${x},${y}`)) score += 36;

  const libs = selfAfter.liberties.size;
  if (libs === 1) score -= 120;

  score += territoryPotential(brd, x, y, color, moveNo);
  score += openingExpansionBonus(brd, x, y, color, moveNo);
  score += localDensityPenalty(brd, x, y, color, moveNo);

  score += evaluateBoard(tmp, color) * 0.20;
  return score;
}

function topMoves(brd, moves, color, koP, moveNo, limit) {
  return moves
    .map(([x, y]) => ({ x, y, score: moveHeuristicOn(brd, x, y, color, koP, moveNo) }))
    .filter(m => Number.isFinite(m.score))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

// ═══════════════════════════════════════════════════════════
//  MCTS Lookahead Search Engines
// ═══════════════════════════════════════════════════════════
function lookaheadScore(x, y, color) {
  const opp = 1 - color;
  const moveNo = totalMoves + 1;
  const first = cloneBoard(board);
  const firstResult = placeStonePure(first, x, y, color, koPoint);
  if (!firstResult.ok) return -Infinity;

  const firstScore = evaluateBoard(first, color) + moveHeuristicOn(board, x, y, color, koPoint, moveNo);
  const oppMoves = getLegalMovesPure(first, opp, firstResult.newKo);
  if (oppMoves.length === 0) return firstScore + 35;

  const oppCandidates = topMoves(first, oppMoves, opp, firstResult.newKo, moveNo + 1, SIMPLE_AI_REPLY_LIMIT);
  if (oppCandidates.length === 0) return firstScore;

  let worstAfterReply = Infinity;
  for (const reply of oppCandidates) {
    const second = cloneBoard(first);
    const secondResult = placeStonePure(second, reply.x, reply.y, opp, firstResult.newKo);
    if (!secondResult.ok) continue;

    let afterReplyScore = evaluateBoard(second, color);
    const myReplies = getLegalMovesPure(second, color, secondResult.newKo);
    if (myReplies.length > 0) {
      const myCandidates = topMoves(second, myReplies, color, secondResult.newKo, moveNo + 2, SIMPLE_AI_RESCUE_LIMIT);
      let bestRescue = -Infinity;
      for (const rescue of myCandidates) {
        const third = cloneBoard(second);
        const thirdResult = placeStonePure(third, rescue.x, rescue.y, color, secondResult.newKo);
        if (!thirdResult.ok) continue;
        const rescueScore = evaluateBoard(third, color) + rescue.score * 0.35;
        if (rescueScore > bestRescue) bestRescue = rescueScore;
      }
      if (bestRescue > -Infinity) afterReplyScore = afterReplyScore * 0.50 + bestRescue * 0.50;
    }
    if (afterReplyScore < worstAfterReply) worstAfterReply = afterReplyScore;
  }
  if (worstAfterReply === Infinity) return firstScore;
  return firstScore * 0.45 + worstAfterReply * 0.55;
}

function chooseStarUse(pick, color, moveNo) {
  const opp = 1 - color;
  let useStar = false;
  let starColor = color;
  if (canUseStarStone(color) && totalMoves >= SIMPLE_STAR_MIN_MOVE) {
    let starScore = 0;
    for (const [nx, ny] of neighbors(pick.x, pick.y)) {
      if (board[ny][nx] === opp) { starScore += SCORE_STAR_NEAR_OPP; break; }
    }
    if (getAtariPoints(color).has(`${pick.x},${pick.y}`)) starScore += SCORE_STAR_NEAR_ATARI;
    if (starScore >= 46) {
      useStar = true;
      const around = countAround(board, pick.x, pick.y, color, 1);
      starColor = around.opp >= 2 && Math.random() < 0.18 ? opp : color;
    }
  }
  return { useStar, starColor };
}

// ═══════════════════════════════════════════════════════════
//  ★ Expert CPU Subroutines
// ═══════════════════════════════════════════════════════════
function expertPhase(moveNo) {
  if (moveNo < 14) return 'opening';
  if (moveNo < 44) return 'middle';
  return 'endgame';
}

function expertAnchorValue(x, y) {
  let v = 0;
  if ((x === 2 || x === 6) && (y === 2 || y === 6)) v += 42;
  if (isPrimeTerritory(x, y)) v += 18;
  if (x >= 3 && x <= 5 && y >= 3 && y <= 5) v -= 10;
  if (isEdge(x, y)) v -= 24;
  return v;
}

function measureDiagonalChain(brd, startX, startY, color, visitedGlobal) {
  const stack = [[startX, startY]];
  const localChain = [];
  const visitedLocal = new Set();
  
  while (stack.length) {
    const [cx, cy] = stack.pop();
    const k = `${cx},${cy}`;
    if (visitedLocal.has(k)) continue;
    visitedLocal.add(k);
    visitedGlobal.add(k);
    localChain.push([cx, cy]);
    
    const diags = [[cx-1, cy-1], [cx+1, cy-1], [cx-1, cy+1], [cx+1, cy+1]];
    for (const [nx, ny] of diags) {
      if (!inBounds(nx, ny) || brd[ny][nx] !== color) continue;
      const nk = `${nx},${ny}`;
      if (visitedLocal.has(nk)) continue;
      
      const share1 = brd[cy][nx];
      const share2 = brd[ny][cx];
      if (share1 !== color && share2 !== color) {
        stack.push([nx, ny]);
      }
    }
  }
  return localChain.length;
}

function computeDiagonalSewingPenalty(brd, color) {
  let totalPenalty = 0;
  const visitedGlobal = new Set();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (brd[y][x] === color && !visitedGlobal.has(`${x},${y}`)) {
        const chainLen = measureDiagonalChain(brd, x, y, color, visitedGlobal);
        if (chainLen >= 3) { totalPenalty -= (chainLen * 110); }
      }
    }
  }
  return totalPenalty;
}

function computeVulnerabilityScore(brd, color) {
  const opp = 1 - color;
  let vulnerability = 0;
  
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (brd[y][x] !== EMPTY) continue;
      const testBrd = cloneBoard(brd);
      const res = placeStonePure(testBrd, x, y, opp, null);
      if (res.ok && res.captured.length > 0) { vulnerability -= (res.captured.length * 150); }
      
      const myNeighbors = neighbors(x, y).filter(([nx, ny]) => brd[ny][nx] === color);
      if (myNeighbors.length >= 2) {
        let dangerousGap = false;
        for (const [mx, my] of myNeighbors) {
          const g = getGroup(brd, mx, my);
          if (g.liberties.size <= 2) dangerousGap = true; 
        }
        if (dangerousGap) vulnerability -= 85;
      }
    }
  }
  return vulnerability;
}

function emptyRegionScore(brd, color) {
  const opp = 1 - color;
  const seen = new Set();
  let score = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (brd[y][x] !== EMPTY) continue;
      const start = `${x},${y}`;
      if (seen.has(start)) continue;
      const stack = [[x, y]];
      const region = [];
      const border = new Set();
      seen.add(start);
      while (stack.length) {
        const [cx, cy] = stack.pop();
        region.push([cx, cy]);
        for (const [nx, ny] of neighbors(cx, cy)) {
          const v = brd[ny][nx];
          if (v === EMPTY) {
            const k = `${nx},${ny}`;
            if (!seen.has(k)) { seen.add(k); stack.push([nx, ny]); }
          } else { border.add(v); }
        }
      }
      const n = region.length;
      if (border.size === 1 && border.has(color)) score += n * 24;
      else if (border.size === 1 && border.has(opp)) score -= n * 24;
      else {
        let ownInf = 0, oppInf = 0;
        for (const [rx, ry] of region) {
          ownInf += countAround(brd, rx, ry, color, 2).own;
          oppInf += countAround(brd, rx, ry, opp, 2).own;
        }
        score += (ownInf - oppInf) * 1.8;
      }
    }
  }
  return score;
}

function expertGroupScore(brd, color) {
  const opp = 1 - color;
  let score = 0;
  const visited = new Set();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (brd[y][x] !== color) continue;
      const key = `${x},${y}`;
      if (visited.has(key)) continue;
      const g = getGroup(brd, x, y);
      g.stones.forEach(([sx, sy]) => visited.add(`${sx},${sy}`));
      const libs = g.liberties.size;
      const size = g.stones.length;

      score += size * 8 + Math.min(libs, 7) * 11;
      if (libs === 1) score -= 350 + size * 50;  
      else if (libs === 2) score -= 90 + size * 15; 
    }
  }
  return score;
}

function expertTerritoryMoveShape(brd, x, y, color, moveNo) {
  const opp = 1 - color;
  const phase = expertPhase(moveNo);
  const r1 = countAround(brd, x, y, color, 1);
  let score = 0;

  score += expertAnchorValue(x, y);
  if (r1.own >= 3 && r1.opp === 0) score -= 85;
  
  if (phase === 'opening') {
    const q = quadrantOf(x, y);
    const ownQ = quadrantCounts(brd, color);
    if (q >= 0 && ownQ[q] === 0) score += 58;
    if (isEdge(x, y)) score -= 58;
  }
  return score;
}

function expertEvaluateBoard(brd, color) {
  const opp = 1 - color;
  let score = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const v = brd[y][x];
      if (v === color) score += 18 + expertAnchorValue(x, y) * 0.25;
      else if (v === opp) score -= 18 + expertAnchorValue(x, y) * 0.25;
    }
  }
  score += emptyRegionScore(brd, color) * 1.05;
  score += expertGroupScore(brd, color) * 1.45;
  score -= expertGroupScore(brd, opp) * 1.40;
  
  score += computeDiagonalSewingPenalty(brd, color);
  score -= computeDiagonalSewingPenalty(brd, opp) * 0.90;
  score += computeVulnerabilityScore(brd, color);
  
  return score;
}

function expertAreaBalance(brd, color) {
  const opp = 1 - color;
  let score = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (brd[y][x] === color) score += 8;
      else if (brd[y][x] === opp) score -= 8;
    }
  }
  score += emptyRegionScore(brd, color) * 0.85;
  return score;
}

function expertAttackBonus(brd, x, y, color) {
  const opp = 1 - color;
  let score = 0;
  const seen = new Set();
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx, ny = y + dy;
      if (!inBounds(nx, ny) || brd[ny][nx] !== opp) continue;
      const key = `${nx},${ny}`;
      if (seen.has(key)) continue;
      const g = getGroup(brd, nx, ny);
      g.stones.forEach(([sx, sy]) => seen.add(`${sx},${sy}`));
      const dist = Math.abs(dx) + Math.abs(dy);
      const libs = g.liberties.size;
      
      if (libs === 1) score += dist <= 1 ? 280 : 150; 
      else if (libs === 2) score += dist <= 1 ? 140 : 75;
    }
  }
  return score;
}

function playoutMoveScore(brd, x, y, color, koP, rootColor, ply) {
  const tmp = cloneBoard(brd);
  const result = placeStonePure(tmp, x, y, color, koP);
  if (!result.ok) return -Infinity;
  const self = getGroup(tmp, x, y);
  let score = 0;
  score += result.captured.length * 90;
  if (self.liberties.size === 1) score -= 250;
  score += expertAnchorValue(x, y) * 0.4;
  score += expertAttackBonus(brd, x, y, color) * 0.6;
  return score;
}

function choosePlayoutMove(brd, legal, color, koP, rootColor, ply) {
  if (!legal.length) return null;
  const scored = legal.map(([x, y]) => ({
    x, y,
    score: playoutMoveScore(brd, x, y, color, koP, rootColor, ply)
  })).filter(m => Number.isFinite(m.score)).sort((a, b) => b.score - a.score);
  if (!scored.length) return { x: legal[0][0], y: legal[0][1] };
  
  const k = Math.min(EXPERT_MCTS_TOP_K, scored.length);
  const r = Math.random();
  const idx = r < 0.65 ? 0 : r < 0.88 ? Math.min(1, k - 1) : Math.floor(Math.random() * k);
  return scored[idx];
}

function expertMonteCarloScore(x, y, color) {
  const first = cloneBoard(board);
  const firstResult = placeStonePure(first, x, y, color, koPoint);
  if (!firstResult.ok) return -Infinity;

  let total = 0;
  for (let p = 0; p < EXPERT_MCTS_PLAYOUTS; p++) {
    const sim = cloneBoard(first);
    let cur = 1 - color;
    let ko = firstResult.newKo;
    let passes = 0;
    for (let depth = 0; depth < EXPERT_MCTS_DEPTH && passes < 2; depth++) {
      const legal = getLegalMovesPure(sim, cur, ko);
      if (!legal.length) { passes++; ko = null; cur = 1 - cur; continue; }
      const m = choosePlayoutMove(sim, legal, cur, ko, color, depth);
      if (!m) { passes++; ko = null; cur = 1 - cur; continue; }
      const r = placeStonePure(sim, m.x, m.y, cur, ko);
      if (r.ok) { passes = 0; ko = r.newKo; cur = 1 - cur; } 
      else { passes++; ko = null; cur = 1 - cur; }
    }
    total += expertAreaBalance(sim, color);
  }
  return total / EXPERT_MCTS_PLAYOUTS;
}

function recentCoordinatePenalty(x, y, color) {
  let penalty = 0;
  const lookback = Math.min(moveLog.length, 16);
  for (let i = 0; i < lookback; i++) {
    const e = moveLog[moveLog.length - 1 - i];
    if (!e || e.type !== 'place') continue;
    const dist = Math.abs(e.x - x) + Math.abs(e.y - y);
    if (dist === 0) penalty -= 25 * Math.max(1, 4 - i * 0.3);
  }
  return penalty;
}

function expertMoveHeuristicOn(brd, x, y, color, koP, moveNo, checkReplies = true) {
  const tmp = cloneBoard(brd);
  const result = placeStonePure(tmp, x, y, color, koP);
  if (!result.ok) return -Infinity;
  const opp = 1 - color;
  const selfAfter = getGroup(tmp, x, y);
  const atariPoints = getAtariPointsOn(brd, color);
  const oppAtari = getAtariPointsOn(brd, opp);
  let score = 0;

  score += recentCoordinatePenalty(x, y, color);
  
  if (result.captured.length > 0) score += 450 + result.captured.length * 60; 
  if (atariPoints.has(`${x},${y}`)) score += 360; 
  if (oppAtari.has(`${x},${y}`)) score += 220;    

  const libs = selfAfter.liberties.size;
  if (libs === 1) score -= 400; 
  else if (libs === 2) score -= 110;

  score += expertTerritoryMoveShape(brd, x, y, color, moveNo);
  score += expertAttackBonus(brd, x, y, color);
  
  score += expertEvaluateBoard(tmp, color) * 0.12;

  if (checkReplies) {
    const oppMoves = getLegalMovesPure(tmp, opp, result.newKo);
    const sharpReplies = topExpertMoves(tmp, oppMoves, opp, result.newKo, moveNo + 1, Math.min(4, EXPERT_AI_REPLY_LIMIT));
    if (sharpReplies.length) {
      let worst = 0;
      for (const r of sharpReplies) {
        const after = cloneBoard(tmp);
        const rr = placeStonePure(after, r.x, r.y, opp, result.newKo);
        if (!rr.ok) continue;
        const loss = expertEvaluateBoard(tmp, color) - expertEvaluateBoard(after, color);
        if (loss > worst) worst = loss;
      }
      score -= worst * 0.30; 
    }
  }
  return score;
}

function topExpertMoves(brd, moves, color, koP, moveNo, limit) {
  return moves
    .map(([x, y]) => ({ x, y, score: expertMoveHeuristicOn(brd, x, y, color, koP, moveNo, false) }))
    .filter(m => Number.isFinite(m.score))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

function expertLookaheadScore(x, y, color) {
  const opp = 1 - color;
  const moveNo = totalMoves + 1;
  const first = cloneBoard(board);
  const firstResult = placeStonePure(first, x, y, color, koPoint);
  if (!firstResult.ok) return -Infinity;
  const firstScore = expertEvaluateBoard(first, color) + expertMoveHeuristicOn(board, x, y, color, koPoint, moveNo);
  const oppMoves = getLegalMovesPure(first, opp, firstResult.newKo);
  if (oppMoves.length === 0) return firstScore + 80;

  const oppCandidates = topExpertMoves(first, oppMoves, opp, firstResult.newKo, moveNo + 1, EXPERT_AI_REPLY_LIMIT);
  if (!oppCandidates.length) return firstScore;

  let worstAfterReply = Infinity;
  for (const reply of oppCandidates) {
    const second = cloneBoard(first);
    const secondResult = placeStonePure(second, reply.x, reply.y, opp, firstResult.newKo);
    if (!secondResult.ok) continue;
    let afterReplyScore = expertEvaluateBoard(second, color);
    const myReplies = getLegalMovesPure(second, color, secondResult.newKo);
    if (myReplies.length) {
      const myCandidates = topExpertMoves(second, myReplies, color, secondResult.newKo, moveNo + 2, EXPERT_AI_RESCUE_LIMIT);
      let bestRescue = -Infinity;
      for (const rescue of myCandidates) {
        const third = cloneBoard(second);
        const thirdResult = placeStonePure(third, rescue.x, rescue.y, color, secondResult.newKo);
        if (!thirdResult.ok) continue;
        const v = expertEvaluateBoard(third, color) + rescue.score * 0.28;
        if (v > bestRescue) bestRescue = v;
      }
      if (bestRescue > -Infinity) afterReplyScore = afterReplyScore * 0.42 + bestRescue * 0.58;
    }
    if (afterReplyScore < worstAfterReply) worstAfterReply = afterReplyScore;
  }
  if (worstAfterReply === Infinity) return firstScore;
  return firstScore * 0.38 + worstAfterReply * 0.62;
}

function expertOpeningBook(legalMoves, color, moveNo) {
  if (moveNo > 8) return null;
  const anchors = [
    [2, 2], [6, 6], [6, 2], [2, 6],
    [4, 2], [2, 4], [6, 4], [4, 6]
  ];
  const legalSet = new Set(legalMoves.map(([x, y]) => `${x},${y}`));
  let best = null;
  for (const [x, y] of anchors) {
    if (!legalSet.has(`${x},${y}`)) continue;
    const score = expertMoveHeuristicOn(board, x, y, color, koPoint, moveNo) + expertAnchorValue(x, y) * 1.4;
    if (!best || score > best.score) best = { x, y, score };
  }
  return best;
}

// ═══════════════════════════════════════════════════════════
//  ★ v1.7 Star Stone Kill Reader
//  相手の色の星石で呼吸点(眼)を埋め、相手の石を必ず取れる手を探す。
//  例:二眼の石の片方の眼に相手色の星石を置く → 一眼になり、次に取れる。
//  相手の全ての応手(パス含む)を試し、それでも取れる最小の石数を「確実な戦果」とする。
// ═══════════════════════════════════════════════════════════
function maxCaptureFor(brd, attacker, koP) {
  const defender = 1 - attacker;
  let best = 0;
  const seen = new Set();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (brd[y][x] !== defender || seen.has(`${x},${y}`)) continue;
      const g = getGroup(brd, x, y);
      g.stones.forEach(([sx, sy]) => seen.add(`${sx},${sy}`));
      if (g.liberties.size !== 1) continue;
      const [lx, ly] = [...g.liberties][0].split(',').map(Number);
      const tmp = cloneBoard(brd);
      const r = placeStonePure(tmp, lx, ly, attacker, koP);
      if (r.ok && r.captured.length > best) best = r.captured.length;
    }
  }
  return best;
}

function findStarKill(brd, attacker, koP) {
  const defender = 1 - attacker;
  // 候補:呼吸点が2つ以下の相手グループの呼吸点
  const candidates = new Set();
  const seen = new Set();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (brd[y][x] !== defender || seen.has(`${x},${y}`)) continue;
      const g = getGroup(brd, x, y);
      g.stones.forEach(([sx, sy]) => seen.add(`${sx},${sy}`));
      if (g.liberties.size === 2) g.liberties.forEach(l => candidates.add(l));
    }
  }

  let best = null;
  for (const key of candidates) {
    const [px, py] = key.split(',').map(Number);
    const b1 = cloneBoard(brd);
    // 星石は相手(defender)の色で置く
    const r1 = placeStonePure(b1, px, py, defender, koP);
    if (!r1.ok || r1.captured.length > 0) continue;

    // 置いた結果、アタリになった相手の石があるか
    if (maxCaptureFor(b1, attacker, null) < 2) continue;

    // 相手の応手(パス含む)に対して、取れる石数の最小値。
    // アタリの石を助ける手は「その石の呼吸点」か「周りの自分の石の呼吸点(取り返し)」に限られるので、そこだけ調べる
    let minGain = maxCaptureFor(b1, attacker, null); // パスした場合
    const replySet = new Set();
    const seen2 = new Set();
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (b1[y][x] !== defender || seen2.has(`${x},${y}`)) continue;
        const g = getGroup(b1, x, y);
        g.stones.forEach(([sx, sy]) => seen2.add(`${sx},${sy}`));
        if (g.liberties.size !== 1) continue;
        g.liberties.forEach(l => replySet.add(l));
        for (const [sx, sy] of g.stones) {
          for (const [nx, ny] of neighbors(sx, sy)) {
            if (b1[ny][nx] !== attacker) continue;
            getGroup(b1, nx, ny).liberties.forEach(l => replySet.add(l));
          }
        }
      }
    }
    const replies = [...replySet].map(k => k.split(',').map(Number));
    for (const [rx, ry] of replies) {
      const b2 = cloneBoard(b1);
      const r2 = placeStonePure(b2, rx, ry, defender, r1.newKo);
      if (!r2.ok) continue;
      const gain = maxCaptureFor(b2, attacker, r2.newKo);
      if (gain < minGain) minGain = gain;
      if (minGain < 2) break;
    }
    if (minGain >= 2 && (!best || minGain > best.gain)) {
      best = { x: px, y: py, gain: minGain };
    }
  }
  return best;
}

function largestOwnAtariGroup(brd, color) {
  let best = 0;
  const seen = new Set();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (brd[y][x] !== color || seen.has(`${x},${y}`)) continue;
      const g = getGroup(brd, x, y);
      g.stones.forEach(([sx, sy]) => seen.add(`${sx},${sy}`));
      if (g.liberties.size === 1 && g.stones.length > best) best = g.stones.length;
    }
  }
  return best;
}

// 攻め:自分の星石で取れる石があり、自分の石の救出より大きければ使う
function expertStarKillDecision(color) {
  if (!canUseStarStone(color)) return null;
  let kill = null;
  try { kill = findStarKill(board, color, koPoint); } catch (e) { kill = null; }
  if (!kill) return null;
  if (largestOwnAtariGroup(board, color) >= kill.gain) return null;
  const decision = { x: kill.x, y: kill.y, useStar: true, starColor: 1 - color };
  return isValidDecisionForCurrentBoard(decision, color) ? decision : null;
}

// 守り:この手を打った後、相手の星石で殺される石数(相手の星石が残っている場合)
function starThreatAfterMove(x, y, color) {
  const opp = 1 - color;
  if (!canUseStarStone(opp)) return 0;
  const tmp = cloneBoard(board);
  const r = placeStonePure(tmp, x, y, color, koPoint);
  if (!r.ok) return 0;
  const threat = findStarKill(tmp, opp, r.newKo);
  return threat ? threat.gain : 0;
}

function chooseExpertStarUse(pick, color, moveNo) {
  const opp = 1 - color;
  if (!canUseStarStone(color) || totalMoves < 10) return { useStar: false, starColor: color };
  
  const testBrd = cloneBoard(board);
  const testRes = placeStonePure(testBrd, pick.x, pick.y, color, koPoint);
  if (testRes.ok) {
    const testGroup = getGroup(testBrd, pick.x, pick.y);
    if (testGroup.liberties.size >= 2 && testRes.captured.length === 0) {
      return { useStar: false, starColor: color };
    }
  }
  
  const atariPoints = getAtariPoints(color);
  const oppAtari = getAtariPoints(opp);
  let starScore = 0;
  if (atariPoints.has(`${pick.x},${pick.y}`)) starScore += 70;
  if (oppAtari.has(`${pick.x},${pick.y}`)) starScore += 55;
  const r1 = countAround(board, pick.x, pick.y, color, 1);
  if (r1.opp >= 2 && r1.own >= 1) starScore += 45; 
  
  const useStar = (starScore >= 85);
  return { useStar, starColor: color };
}

function isValidDecisionForCurrentBoard(decision, color) {
  if (!decision) return false;
  if (!Number.isInteger(decision.x) || !Number.isInteger(decision.y)) return false;
  if (!inBounds(decision.x, decision.y)) return false;
  if (board[decision.y][decision.x] !== EMPTY) return false;
  const stoneColor = decision.useStar ? decision.starColor : color;
  const tmp = cloneBoard(board);
  return placeStonePure(tmp, decision.x, decision.y, stoneColor, koPoint).ok;
}

function fallbackLegalDecision(legalMoves, color, moveNo) {
  let best = null;
  for (const [x, y] of legalMoves) {
    let score = 0;
    try {
      score = moveHeuristicOn(board, x, y, color, koPoint, moveNo)
            + expertAnchorValue(x, y) * 0.5
            + recentCoordinatePenalty(x, y, color);
    } catch(e) { score = -9999 + Math.random(); }
    if (!best || score > best.score) best = { x, y, score };
  }
  const m = best || { x: legalMoves[0][0], y: legalMoves[0][1], score: 0 };
  return { x: m.x, y: m.y, useStar: false, starColor: color };
}

function expertAI(legalMoves, color) {
  if (legalMoves.length === 0) return null;
  const moveNo = totalMoves + 1;
  const fallback = fallbackLegalDecision(legalMoves, color, moveNo);
  let book = null;
  let candidates = [];
  try { book = expertOpeningBook(legalMoves, color, moveNo); } catch(e) { book = null; }
  try { candidates = topExpertMoves(board, legalMoves, color, koPoint, moveNo, EXPERT_AI_CANDIDATES); } catch(e) { candidates = []; }
  const base = candidates.length ? candidates : legalMoves.map(([x, y]) => ({
    x, y, score: expertMoveHeuristicOn(board, x, y, color, koPoint, moveNo, false)
  })).filter(m => Number.isFinite(m.score));

  const scored = base.map(m => {
    let reading = -999999; let mc = -999999;
    try { reading = expertLookaheadScore(m.x, m.y, color); } catch(e) {}
    try { mc = expertMonteCarloScore(m.x, m.y, color); } catch(e) {}
    const safeReading = Number.isFinite(reading) ? reading : -999999;
    const safeMC = Number.isFinite(mc) ? mc : -999999;

    let score = m.score * 0.34 + safeReading * 0.36 + safeMC * 0.30;
    score += recentCoordinatePenalty(m.x, m.y, color) * 0.35;
    if (book && m.x === book.x && m.y === book.y) score += 44;
    return { x: m.x, y: m.y, score, baseScore: m.score, reading: safeReading, mc: safeMC };
  }).filter(m => Number.isFinite(m.score)).sort((a, b) => b.score - a.score);

  // 【v1.7】相手の星石が残っていれば、二眼でも殺されうる。
  // 上位の候補について、打った後に相手の星石で取られる石数を減点して並べ直す
  if (canUseStarStone(1 - color)) {
    for (const m of scored.slice(0, 6)) {
      let threat = 0;
      try { threat = starThreatAfterMove(m.x, m.y, color); } catch(e) { threat = 0; }
      m.score -= threat * 150;
    }
    scored.sort((a, b) => b.score - a.score);
  }

  const rawPick = scored[0] || book || fallback;
  const star = chooseExpertStarUse(rawPick, color, moveNo);
  let decision = { x: rawPick.x, y: rawPick.y, useStar: star.useStar, starColor: star.starColor };

  if (!isValidDecisionForCurrentBoard(decision, color)) { decision = { x: rawPick.x, y: rawPick.y, useStar: false, starColor: color }; }
  if (!isValidDecisionForCurrentBoard(decision, color)) { decision = fallback; }
  return decision;
}

function classicAI(legalMoves, color) {
  if (legalMoves.length === 0) return null;
  const moveNo = totalMoves + 1;
  const candidates = topMoves(board, legalMoves, color, koPoint, moveNo, 8);
  const pick = candidates[0] || { x: legalMoves[0][0], y: legalMoves[0][1], score: 0 };
  const star = chooseStarUse(pick, color, moveNo);
  return { x: pick.x, y: pick.y, useStar: star.useStar, starColor: star.starColor };
}

function advancedAI(legalMoves, color) {
  if (legalMoves.length === 0) return null;
  const moveNo = totalMoves + 1;
  const candidates = topMoves(board, legalMoves, color, koPoint, moveNo, SIMPLE_AI_CANDIDATES);
  const base = candidates.length ? candidates : legalMoves.map(([x, y]) => ({ x, y, score: 0 }));

  const scored = base.map(m => {
    const reading = lookaheadScore(m.x, m.y, color);
    const safeReading = Number.isFinite(reading) ? reading : -999999;
    const score = m.score * 0.50 + safeReading * 0.50 + Math.random() * SCORE_JITTER;
    return { x: m.x, y: m.y, score, baseScore: m.score, reading: safeReading };
  }).filter(m => Number.isFinite(m.score)).sort((a, b) => b.score - a.score);

  const pick = scored[0] || { x: legalMoves[0][0], y: legalMoves[0][1], score: 0 };
  const star = chooseStarUse(pick, color, moveNo);
  return { x: pick.x, y: pick.y, useStar: star.useStar, starColor: star.starColor };
}

// ═══════════════════════════════════════════════════════════
//  ★ v1.6 Endgame Pass Judge
//  CPU should pass when every remaining legal move is merely
//  filling settled own territory or a clearly doomed invasion.
// ═══════════════════════════════════════════════════════════
function emptyRegionInfoOn(brd, startX, startY) {
  if (!inBounds(startX, startY) || brd[startY][startX] !== EMPTY) {
    return { owner: null, size: 0, borderCount: 0, settled: false };
  }

  const stack = [[startX, startY]];
  const seen = new Set([`${startX},${startY}`]);
  const borderColors = new Set();
  const borderStones = new Set();
  let size = 0;

  while (stack.length) {
    const [x, y] = stack.pop();
    size++;
    for (const [nx, ny] of neighbors(x, y)) {
      const v = brd[ny][nx];
      if (v === EMPTY) {
        const k = `${nx},${ny}`;
        if (!seen.has(k)) { seen.add(k); stack.push([nx, ny]); }
      } else {
        borderColors.add(v);
        borderStones.add(`${nx},${ny}`);
      }
    }
  }

  const owner = borderColors.size === 1 ? [...borderColors][0] : null;
  const borderCount = borderStones.size;

  // A lone stone must not claim the whole open board as "settled territory".
  // Require a real boundary and a reasonable enclosed-area / boundary ratio.
  // 【v1.7.1】序盤を過ぎたら、片方の色だけに囲まれた空き地は大きさに関係なくその色の地とみなす。
  // (以前は広い自陣を「未確定」と判定し、自陣を埋め続けて眼を失う原因になっていた)
  const settled = owner !== null && borderCount >= 3 &&
    (size <= borderCount * 3 + 2 || totalMoves >= 20);
  return { owner, size, borderCount, settled };
}

// 【v1.7.1】自分の眼か:上下左右がすべて自分の石(か盤端)で、斜めの相手の石が少ない点。
// 自分の眼を埋める手は石を取ることがなく、眼を減らすだけなのでCPUは打たない。
function isOwnEye(brd, x, y, color) {
  if (brd[y][x] !== EMPTY) return false;
  for (const [nx, ny] of neighbors(x, y)) {
    if (brd[ny][nx] !== color) return false;
  }
  let oppDiag = 0, offBoard = 0;
  for (const [dx, dy] of [[x-1, y-1], [x+1, y-1], [x-1, y+1], [x+1, y+1]]) {
    if (!inBounds(dx, dy)) { offBoard++; continue; }
    if (brd[dy][dx] === 1 - color) oppDiag++;
  }
  return offBoard > 0 ? oppDiag === 0 : oppDiag <= 1;
}

function isMeaningfulEndgameMove(brd, x, y, color, koP, rescuePoints) {
  const tmp = cloneBoard(brd);
  const res = placeStonePure(tmp, x, y, color, koP);
  if (!res.ok) return false;

  // Captures and saving an atari group are always meaningful.
  if (res.captured.length > 0) return true;
  if (rescuePoints.has(`${x},${y}`)) return true;

  const region = emptyRegionInfoOn(brd, x, y);
  const ownGroup = getGroup(tmp, x, y);

  // Filling a reasonably settled own territory changes nothing useful
  // under the current area-scoring rule.
  if (region.settled && region.owner === color) return false;

  // A low-liberty drop into settled enemy territory is the old "zombie" move.
  if (region.settled && region.owner === 1 - color && ownGroup.liberties.size <= 2) {
    return false;
  }

  // Dame, unsettled regions, safe invasions and fighting moves remain candidates.
  return true;
}

function shouldCpuPass(legalMoves, color) {
  if (!legalMoves.length) return true;

  const rescuePoints = getAtariPointsOn(board, color);
  for (const [x, y] of legalMoves) {
    if (isMeaningfulEndgameMove(board, x, y, color, koPoint, rescuePoints)) {
      return false;
    }
  }
  return true;
}

// ═══════════════════════════════════════════════════════════
//  手を決める (v1.7.1 の cpuTurn と同じ順番)
// ═══════════════════════════════════════════════════════════
function toMove(d) {
  return d.useStar ? { type: 'star', x: d.x, y: d.y, color: d.starColor } : { type: 'place', x: d.x, y: d.y };
}

function decideRaw(level, color) {
  // 石がほとんど残っておらず、大きく劣勢なら投了
  if (level === 'expert' && totalMoves > 12) {
    let myStones = 0;
    for (const row of board) for (const v of row) if (v === color) myStones++;
    if (myStones <= 4 && expertEvaluateBoard(board, color) < -240) return { type: 'resign' };
  }

  // 自分の眼を埋める手は候補から外す
  let legal = getLegalMovesPure(board, color, koPoint).filter(([x, y]) => !isOwnEye(board, x, y, color));

  // 相手色の星石で確実に石を取れるなら、パス判定より先に打つ
  if (level === 'expert') {
    const kill = expertStarKillDecision(color);
    if (kill) return toMove(kill);
  }

  if (legal.length === 0 || shouldCpuPass(legal, color)) return { type: 'pass' };

  // 序盤を過ぎたら、意味のない手を候補から外す
  if (totalMoves >= 20) {
    const rescuePoints = getAtariPointsOn(board, color);
    const meaningful = legal.filter(([x, y]) => isMeaningfulEndgameMove(board, x, y, color, koPoint, rescuePoints));
    if (meaningful.length) legal = meaningful;
  }

  const moveNo = totalMoves + 1;
  let decision = level === 'classic' ? classicAI(legal, color)
               : level === 'expert' ? expertAI(legal, color)
               : advancedAI(legal, color);
  if (!isValidDecisionForCurrentBoard(decision, color)) decision = fallbackLegalDecision(legal, color, moveNo);

  // 劣勢のときの、相手の地への無謀な突撃はパスに変える
  if (!decision.useStar) {
    const test = cloneBoard(board);
    const res = placeStonePure(test, decision.x, decision.y, color, koPoint);
    if (res.ok && res.captured.length === 0 &&
        getGroup(test, decision.x, decision.y).liberties.size <= 2 &&
        expertEvaluateBoard(board, color) < -60) return { type: 'pass' };
  }
  return toMove(decision);
}

function decide(level, s) {
  if (!['classic', 'advanced', 'expert'].includes(level)) throw new Error('unknown CPU level: ' + level);
  loadState(s);
  const move = decideRaw(level, s.turn);
  if (Rules.checkMove(s, move).ok) return move;
  // 星石の置き方が反則だった場合は、同じ場所に普通の石を置く
  const plain = { type: 'place', x: move.x, y: move.y };
  return Rules.checkMove(s, plain).ok ? plain : { type: 'pass' };
}

const api = { decide, LEVELS: ['classic', 'advanced', 'expert'] };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.HoshiCPU = Object.freeze(api);
})(typeof self !== 'undefined' ? self : this);
