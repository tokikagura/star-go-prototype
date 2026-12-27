/*
 * 星囲碁 / Hoshi Go - 棋譜 (record.js)
 * Concept & Design: 刻神楽 (_tokikagura) / All Rights Reserved
 *
 * HoshiRecord.toText(game, info)  テキスト棋譜 (.hgpn.txt)
 * HoshiRecord.toSGF(game, info)   SGF (囲碁ソフト用)
 * HoshiRecord.replay(text)        テキスト棋譜を審判で最初から打ち直し、結果まで照合する
 *   info: { black, white, app, date: Date }
 */
(function (root) {
'use strict';

const Rules = typeof module !== 'undefined' && module.exports ? require('./rules.js') : root.HoshiRules;
const { SIZE, BLACK, WHITE } = Rules;
const EXPIRY = ['none', 'empty-25', 'first-pass'];
const FORFEITS = ['illegal-move', 'timeout', 'ai-error'];   // 審判の外で決まる負け
const letter = c => (c === BLACK ? 'B' : 'W');
const colorName = c => (c === BLACK ? 'Black' : 'White');
const pad = n => String(n).padStart(2, '0');
const dateText = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeText = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const clean = s => String(s).replace(/["\[\]\\\r\n]/g, '_');

function resultTags(game) {
  const r = game.result;
  if (!r) return { winner: 'none', score: 'none', reason: 'unfinished' };
  return {
    winner: r.winner === null ? 'Draw' : colorName(r.winner),
    score: r.score ? `${r.score.black}-${r.score.white}` : 'none',
    reason: r.reason
  };
}

function moveText(e) {
  if (e.type === 'pass' || e.type === 'resign') return `${e.no}. ${letter(e.player)} ${e.type}`;
  let t = `${e.no}. ${letter(e.player)} ${Rules.coordName(e.x, e.y)}`;
  if (e.type === 'star') t += ` star=${letter(e.color)}`;
  if (e.captured.length) t += ` x${e.captured.length}`;
  return t;
}

function toText(game, info) {
  const r = resultTags(game);
  const tags = [
    ['Game', 'Hoshi Go'], ['Rules', Rules.RULES_VERSION], ['App', info.app],
    ['Date', dateText(info.date)], ['Time', timeText(info.date)],
    ['Black', info.black], ['White', info.white],
    ['StarExpiry', EXPIRY[game.starExpiry]],
    ['Winner', r.winner], ['Score', r.score], ['Reason', r.reason], ['Moves', game.moveCount]
  ];
  if (game.result && game.result.detail) tags.push(['Detail', game.result.detail]);
  return tags.map(([k, v]) => `[${k} "${clean(v)}"]`).join('\n') + '\n\n' +
         game.log.map(moveText).join('\n') + '\n';
}

function toSGF(game, info) {
  const esc = s => String(s).replace(/([\\\]])/g, '\\$1');
  const at = e => String.fromCharCode(97 + e.x) + String.fromCharCode(97 + e.y);
  const r = game.result;
  let re = '';
  if (r) re = r.winner === null ? 'RE[0]' :
    `RE[${letter(r.winner)}+${r.score ? Math.abs(r.score.black - r.score.white) : r.reason === 'resign' ? 'R' : r.reason === 'timeout' ? 'T' : 'F'}]`;
  let sgf = `(;GM[1]FF[4]CA[UTF-8]SZ[${SIZE}]KM[0]RU[Hoshi Go ${Rules.RULES_VERSION}]AP[Hoshigo:${info.app}]` +
            `DT[${dateText(info.date)}]PB[${esc(info.black)}]PW[${esc(info.white)}]${re}` +
            `C[Hoshi Go. StarExpiry: ${EXPIRY[game.starExpiry]}.${r ? ` Reason: ${r.reason}.` : ' Unfinished.'}]`;
  for (const e of game.log) {
    if (e.type === 'resign') sgf += `;C[${colorName(e.player)} resigned]`;
    else if (e.type === 'pass') sgf += `;${letter(e.player)}[]`;
    else if (e.type === 'star') sgf += `;${letter(e.color)}[${at(e)}]C[Star Stone: placed by ${colorName(e.player)}, color ${colorName(e.color)}]`;
    else sgf += `;${letter(e.player)}[${at(e)}]`;
  }
  return sgf + ')';
}

function parseMove(body) {
  if (body === 'pass' || body === 'resign') return { type: body };
  const m = body.match(/^([A-HJ])([1-9])(?: star=([BW]))?(?: x\d+)?$/);
  if (!m) return null;
  const x = 'ABCDEFGHJ'.indexOf(m[1]), y = SIZE - Number(m[2]);
  return m[3] ? { type: 'star', x, y, color: m[3] === 'B' ? BLACK : WHITE } : { type: 'place', x, y };
}

// { ok: true, game, tags } か { ok: false, error, game, tags }
function replay(text) {
  const tags = {};
  for (const m of text.matchAll(/^\[(\w+) "(.*)"\]\s*$/gm)) tags[m[1]] = m[2];
  let game = null;
  const fail = error => ({ ok: false, error, game, tags });
  if (tags.Game !== 'Hoshi Go') return fail('not a Hoshi Go record');
  if (tags.Rules !== Rules.RULES_VERSION) return fail(`rules version mismatch: ${tags.Rules}`);
  const starExpiry = EXPIRY.indexOf(tags.StarExpiry);
  if (starExpiry < 0) return fail('unknown StarExpiry');
  game = Rules.createGame({ starExpiry });
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '[') continue;
    const m = line.match(/^(\d+)\. ([BW]) (.+)$/);
    const move = m && parseMove(m[3]);
    if (!move) return fail(`cannot read: ${line}`);
    if (Number(m[1]) !== game.log.length + 1 || m[2] !== letter(game.turn)) return fail(`wrong number or turn: ${line}`);
    const r = Rules.play(game, move);
    if (!r.ok) return fail(`illegal (${r.reason}): ${line}`);
    game = r.state;
    if (moveText(game.log[game.log.length - 1]) !== line) return fail(`captures do not match: ${line}`);
  }
  if (FORFEITS.includes(tags.Reason)) {
    if (game.result) return fail('the game was already over');
    if (tags.Winner !== colorName(1 - game.turn) || tags.Score !== 'none') return fail('forfeit result does not match');
    game = Object.assign({}, game, { result: { reason: tags.Reason, winner: 1 - game.turn, score: null, detail: tags.Detail || '' } });
  }
  const t = resultTags(game);
  if (t.winner !== tags.Winner || t.score !== tags.Score || t.reason !== tags.Reason || String(game.moveCount) !== tags.Moves) {
    return fail(`result does not match: replay gives ${t.winner} ${t.score} ${t.reason} ${game.moveCount}`);
  }
  return { ok: true, game, tags };
}

const api = { toText, toSGF, replay };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.HoshiRecord = Object.freeze(api);
})(typeof self !== 'undefined' ? self : this);
