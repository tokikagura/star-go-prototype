/*
 * 星囲碁 / Hoshi Go - 見本のAI (sample.js)
 * これを写して書き換えると、自分のAIが作れます。詳しくは AI_GUIDE_JA.md。
 *
 * やっていること:
 *   1. 石を取れる手があれば、一番多く取れる手を打つ
 *   2. なければ、自分の眼をつぶさない手から適当に選ぶ
 *   3. それもなければパス
 * 星石は使いません。使えるようにすると、それだけで強くなります。
 */
(function () {
  'use strict';
  const R = self.HoshiRules;   // 審判の写し。先読みに使える

  function isOwnEye(state, m) {
    return R.neighbors(m.x, m.y).every(([x, y]) => state.board[y][x] === state.turn);
  }

  self.HoshiAI = {
    name: 'Sample AI',
    author: 'Hoshi Go',
    version: '1.0',

    // state: 今の局面   info: { color, legal: { place, star }, timeLimitMs }
    decideMove(state, info) {
      let best = null, most = 0;
      for (const move of info.legal.place) {
        const next = R.play(state, move).state;              // 打ってみる
        const taken = next.log[next.log.length - 1].captured.length;
        if (taken > most) { most = taken; best = move; }
      }
      if (best) return best;

      const moves = info.legal.place.filter(m => !isOwnEye(state, m));
      if (moves.length === 0) return { type: 'pass' };
      return moves[Math.floor(Math.random() * moves.length)];
    }
  };
})();
