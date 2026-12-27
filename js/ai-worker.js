/*
 * 星囲碁 / Hoshi Go - CPUを画面の裏で動かす係 (ai-worker.js)
 * Concept & Design: 刻神楽 (_tokikagura) / All Rights Reserved
 *
 * 受け取る: { id, level, state }   返す: { id, move } か { id, error }
 */
'use strict';
// 画面側と同じ版の番号で読み込む (?v=... を引き継ぐ)
importScripts('rules.js' + self.location.search, '../ai/cpu.js' + self.location.search);

self.onmessage = function (e) {
  const { id, level, state } = e.data;
  try {
    self.postMessage({ id, move: self.HoshiCPU.decide(level, state) });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
