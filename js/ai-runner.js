/*
 * 星囲碁 / Hoshi Go - 読み込んだAIを隔離して動かす係 (ai-runner.js)
 * Concept & Design: 刻神楽 (_tokikagura) / All Rights Reserved
 *
 * AIは画面にも本物の審判にも触れない。ここで使える HoshiRules は読み専用の写し。
 */
'use strict';
importScripts('rules.js' + self.location.search);

(function () {
  const post = self.postMessage.bind(self);
  // 対局中の通信や、ほかのファイルの読み込みを止める
  const blocked = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'importScripts',
                   'indexedDB', 'caches', 'Worker', 'BroadcastChannel'];
  for (const k of blocked) {
    for (let o = self; o; o = Object.getPrototypeOf(o)) { try { delete o[k]; } catch (e) {} }
    try { Object.defineProperty(self, k, { value: undefined, writable: false, configurable: false }); } catch (e) {}
  }
  const text = (v, fallback) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 40) : fallback);
  const message = err => String(err && err.message || err).slice(0, 200);
  let ai = null;

  self.onmessage = async function (e) {
    const d = e.data;
    if (d.type === 'load') {
      try {
        (0, eval)(d.code);
        ai = self.HoshiAI;
        if (!ai || typeof ai.decideMove !== 'function') throw new Error('HoshiAI.decideMove was not found');
        post({ type: 'ready', name: text(ai.name, 'Unnamed AI'), author: text(ai.author, ''), version: text(ai.version, '') });
      } catch (err) { post({ type: 'load-error', error: message(err) }); }
      return;
    }
    if (d.type === 'think') {
      try { post({ type: 'move', id: d.id, move: await ai.decideMove(d.state, d.info) }); }
      catch (err) { post({ type: 'think-error', id: d.id, error: message(err) }); }
    }
  };
})();
