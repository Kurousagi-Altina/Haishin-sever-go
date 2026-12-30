/* 雀谱工具页共享：牌编码、牌面渲染、手牌/副露文本解析。 */
(function (global) {
  'use strict';

  var SUIT_CHAR = { m: '萬', p: '筒', s: '索' };
  var SUIT_LABEL = { m: '万', p: '筒', s: '索' };
  var HONOR_CHARS = ['東', '南', '西', '北', '白', '發', '中'];
  var HONOR_NAMES = ['东', '南', '西', '北', '白', '发', '中'];
  var RED_IDS = { 4: 34, 13: 35, 22: 36 };
  var NORMAL_OF_RED = [4, 13, 22];

  function normalOf(id) { return id >= 34 ? NORMAL_OF_RED[id - 34] : id; }
  function isRed(id) { return id >= 34; }
  function suitOf(id) {
    var n = normalOf(id);
    return n < 9 ? 'm' : n < 18 ? 'p' : n < 27 ? 's' : 'z';
  }
  function rankOf(id) {
    var n = normalOf(id);
    return n < 27 ? (n % 9) + 1 : (n - 27) + 1;
  }
  function isHonor(id) { return normalOf(id) >= 27; }
  function isTerminal(id) { var n = normalOf(id); return n < 27 && (n % 9 === 0 || n % 9 === 8); }
  function isSimple(id) { var n = normalOf(id); return n < 27 && n % 9 !== 0 && n % 9 !== 8; }

  function tileName(id) {
    var n = normalOf(id);
    if (n >= 27) return HONOR_NAMES[n - 27];
    return (isRed(id) ? '赤' : '') + rankOf(n) + SUIT_LABEL[suitOf(n)];
  }
  function tileCode(id) {
    if (isRed(id)) return '0' + suitOf(id);
    return rankOf(id) + suitOf(id);
  }
  function honorClass(n) {
    if (n < 31) return 'honor-wind';
    if (n === 31) return 'honor-white';
    if (n === 32) return 'honor-green';
    return 'honor-red';
  }
  // tileHtml renders a tile; when tiles.js is loaded it is the real vector face, otherwise a plain text fallback.
  function tileHtml(id, extraClass) {
    var n = normalOf(id), cls = 'mt-tile ' + (extraClass || '');
    if (global.MJTiles) return '<span class="' + cls + '" title="' + tileName(id) + '">' + global.MJTiles.face(id) + '</span>';
    if (n >= 27) {
      return '<span class="' + cls + ' ' + honorClass(n) + '" title="' + tileName(id) + '"><b>' + HONOR_CHARS[n - 27] + '</b></span>';
    }
    var suit = suitOf(n), rank = rankOf(n);
    cls += ' suit-' + suit + (isRed(id) ? ' red' : '');
    return '<span class="' + cls + '" title="' + tileName(id) + '"><b>' + rank + '</b><i>' + SUIT_CHAR[suit] + '</i></span>';
  }
  function tileButtonHtml(id, attrs, extraClass) {
    return '<button type="button" class="mt-tile-btn" data-tile="' + id + '" ' + (attrs || '') + '>' + tileHtml(id, extraClass) + '</button>';
  }

  // parseHand accepts Tenhou-like notation: 123m456p789s11z. 0m/0p/0s are red fives.
  function parseHand(text) {
    var raw = String(text == null ? '' : text).toLowerCase().replace(/[\s,，、;；]+/g, '');
    var tiles = [];
    var digits = '';
    for (var i = 0; i < raw.length; i++) {
      var ch = raw[i];
      if (ch >= '0' && ch <= '9') { digits += ch; continue; }
      if (ch === 'm' || ch === 'p' || ch === 's' || ch === 'z') {
        if (!digits) return { tiles: [], error: '「' + ch + '」前面缺少数字' };
        for (var j = 0; j < digits.length; j++) {
          var d = Number(digits[j]);
          if (ch === 'z') {
            if (d < 1 || d > 7) return { tiles: [], error: '字牌只能是 1z-7z' };
            tiles.push(26 + d);
          } else {
            if (d === 0) {
              var base = ch === 'm' ? 4 : ch === 'p' ? 13 : 22;
              tiles.push(RED_IDS[base]);
            } else if (d >= 1 && d <= 9) {
              tiles.push((ch === 'm' ? 0 : ch === 'p' ? 9 : 18) + d - 1);
            } else {
              return { tiles: [], error: '数牌只能是 1-9（0 表示赤五）' };
            }
          }
        }
        digits = '';
        continue;
      }
      return { tiles: [], error: '无法识别的字符「' + ch + '」，请用 123m456p789s11z 这样的写法' };
    }
    if (digits) return { tiles: [], error: '数字后面缺少花色字母 m/p/s/z' };
    if (tiles.length > 18) return { tiles: [], error: '牌数过多' };
    return { tiles: tiles, error: '' };
  }

  function handToText(tiles) {
    var groups = { m: [], p: [], s: [], z: [] };
    for (var i = 0; i < tiles.length; i++) {
      var t = tiles[i];
      groups[suitOf(t)].push(isRed(t) ? 0 : rankOf(t));
    }
    var out = '';
    ['m', 'p', 's', 'z'].forEach(function (suit) {
      if (!groups[suit].length) return;
      groups[suit].sort(function (a, b) { return a - b; });
      out += groups[suit].join('') + suit;
    });
    return out;
  }

  // parseMelds parses open/concealed melds such as "123m 555p" or "*7777s".
  // A leading * on a four-tile meld marks a concealed kan (暗杠).
  function parseMelds(text) {
    var raw = String(text == null ? '' : text).trim();
    if (!raw) return { melds: [], error: '' };
    var tokens = raw.split(/[\s,，、;；]+/).filter(Boolean);
    var melds = [];
    for (var i = 0; i < tokens.length; i++) {
      var token = tokens[i], concealedKan = false;
      if (token.charAt(0) === '*') { concealedKan = true; token = token.slice(1); }
      var parsed = parseHand(token);
      if (parsed.error) return { melds: [], error: '第 ' + (i + 1) + ' 组副露：' + parsed.error };
      var ts = parsed.tiles;
      if (ts.length !== 3 && ts.length !== 4) return { melds: [], error: '第 ' + (i + 1) + ' 组副露需要 3 张（顺子/刻子）或 4 张（杠子）' };
      var norm = ts.map(normalOf).sort(function (a, b) { return a - b; });
      if (ts.length === 4) {
        if (!(norm[0] === norm[1] && norm[1] === norm[2] && norm[2] === norm[3])) return { melds: [], error: '第 ' + (i + 1) + ' 组杠子必须是四张相同的牌' };
        melds.push({ type: concealedKan ? 'ankan' : 'kan', tiles: ts, norm: norm, open: !concealedKan, kan: true });
      } else {
        if (concealedKan) return { melds: [], error: '第 ' + (i + 1) + ' 组：只有四张相同才能标为暗杠' };
        if (norm[0] === norm[1] && norm[1] === norm[2]) {
          melds.push({ type: 'trip', tiles: ts, norm: norm, open: true, kan: false });
        } else if (suitOf(norm[0]) !== 'z' && suitOf(norm[0]) === suitOf(norm[2]) && norm[1] === norm[0] + 1 && norm[2] === norm[1] + 1) {
          melds.push({ type: 'seq', tiles: ts, norm: norm, open: true, kan: false });
        } else {
          return { melds: [], error: '第 ' + (i + 1) + ' 组副露既不是顺子也不是刻子' };
        }
      }
    }
    return { melds: melds, error: '' };
  }

  function countsOf(tiles) {
    var counts = new Array(34).fill(0);
    for (var i = 0; i < tiles.length; i++) counts[normalOf(tiles[i])]++;
    return counts;
  }

  global.MJTools = {
    SUIT_CHAR: SUIT_CHAR, SUIT_LABEL: SUIT_LABEL,
    HONOR_CHARS: HONOR_CHARS, HONOR_NAMES: HONOR_NAMES,
    normalOf: normalOf, isRed: isRed, suitOf: suitOf, rankOf: rankOf,
    isHonor: isHonor, isTerminal: isTerminal, isSimple: isSimple,
    tileName: tileName, tileCode: tileCode, tileHtml: tileHtml, tileButtonHtml: tileButtonHtml,
    parseHand: parseHand, handToText: handToText, parseMelds: parseMelds, countsOf: countsOf
  };
})(typeof window !== 'undefined' ? window : globalThis);
