/*
 * 星囲碁 / Hoshi Go - 対局者 (players.js)
 * Concept & Design: 刻神楽 (_tokikagura) / All Rights Reserved
 *
 * 内蔵CPUと読み込んだAIを、同じ使い方にそろえる。
 *   player.ready()            準備ができると解決する
 *   player.think(state, ms)   手を返す。失敗は { reason: 'timeout' | 'ai-error', detail }
 *   player.stop()             考え中でも止める
 */
(function (root) {
'use strict';

const LOAD_LIMIT_MS = 5000;
const failure = (reason, detail) => ({ reason, detail });

// 考える時間の時計。ページが止まっていた時間 (画面を消した、別のアプリに移った等) は数えない。
function startClock(limitMs, onTimeout) {
  const TICK = 200;
  let used = 0, last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now(), gap = now - last;
    last = now;
    used += document.hidden ? 0 : Math.min(gap, TICK * 3);
    if (used >= limitMs) { clearInterval(timer); onTimeout(); }
  }, TICK);
  return { stop: () => clearInterval(timer) };
}

// 内蔵CPU。裏で動かせない環境では画面側で考える。時間制限はない。
function builtin(level, version) {
  let worker = null, noWorker = false, seq = 0;
  return {
    name: 'CPU ' + level[0].toUpperCase() + level.slice(1),
    ready: () => Promise.resolve(),
    think(state) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        const here = () => setTimeout(() => {
          if (id !== seq) return;
          try { resolve(root.HoshiCPU.decide(level, state)); } catch (e) { reject(failure('ai-error', String(e.message || e))); }
        }, 30);
        if (noWorker) { here(); return; }
        const giveUp = () => { noWorker = true; worker = null; here(); };
        try {
          if (!worker) worker = new Worker('js/ai-worker.js?v=' + version);
          worker.onmessage = e => { if (e.data.id === id) { if (e.data.error) giveUp(); else resolve(e.data.move); } };
          worker.onerror = e => { e.preventDefault(); giveUp(); };
          worker.postMessage({ id, level, state });
        } catch (e) { giveUp(); }
      });
    },
    stop() { seq++; if (worker) { worker.terminate(); worker = null; } }
  };
}

// 読み込んだAI。1局ごとに作り直すので、前の対局の記憶は残らない。
function external(code, fileName, version) {
  let worker = null, seq = 0, clock = null;
  const player = {
    name: fileName,
    ready: () => new Promise((resolve, reject) => {
      try { worker = new Worker('js/ai-runner.js?v=' + version); }
      catch (e) { reject(failure('ai-error', 'This browser cannot run AI files here.')); return; }
      const timer = setTimeout(() => { player.stop(); reject(failure('timeout', 'The AI file did not finish loading.')); }, LOAD_LIMIT_MS);
      worker.onerror = e => { e.preventDefault(); clearTimeout(timer); reject(failure('ai-error', e.message || 'load failed')); };
      worker.onmessage = e => {
        clearTimeout(timer);
        if (e.data.type !== 'ready') { reject(failure('ai-error', e.data.error || 'load failed')); return; }
        player.name = e.data.name + (e.data.version ? ' ' + e.data.version : '');
        resolve();
      };
      worker.postMessage({ type: 'load', code });
    }),
    think(state, limitMs) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        if (clock) clock.stop();
        clock = startClock(limitMs, () => { player.stop(); reject(failure('timeout', `over ${limitMs / 1000}s`)); });
        worker.onerror = e => { e.preventDefault(); if (clock) clock.stop(); reject(failure('ai-error', e.message || 'error')); };
        worker.onmessage = e => {
          if (e.data.id !== id) return;
          if (clock) clock.stop();
          if (e.data.type === 'move') resolve(e.data.move); else reject(failure('ai-error', e.data.error || 'error'));
        };
        const info = { color: state.turn, legal: root.HoshiRules.legalMoves(state), timeLimitMs: limitMs };
        worker.postMessage({ type: 'think', id, state, info });
      });
    },
    stop() { seq++; if (clock) { clock.stop(); clock = null; } if (worker) { worker.terminate(); worker = null; } }
  };
  return player;
}

root.HoshiPlayers = Object.freeze({ builtin, external });
})(self);
