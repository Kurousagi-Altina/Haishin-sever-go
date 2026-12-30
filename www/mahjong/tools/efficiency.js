/* 牌效率练习：向听数、有效牌（进张）与 14 张打牌比较。 */
(function (global) {
  'use strict';
  var T = global.MJTools;
  var TERMINALS_HONORS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

  function standardShanten(counts) {
    var best = 8;
    var c = counts.slice();
    function dfs(i, melds, taatsu, pair) {
      if (melds > 4 || melds + taatsu > 4) return;
      var sh = 8 - 2 * melds - taatsu - pair;
      if (sh < best) best = sh;
      while (i < 34 && c[i] === 0) i++;
      if (i === 34) return;
      if (c[i] >= 3) {
        c[i] -= 3; dfs(i, melds + 1, taatsu, pair); c[i] += 3;
      }
      if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
        c[i]--; c[i + 1]--; c[i + 2]--;
        dfs(i, melds + 1, taatsu, pair);
        c[i]++; c[i + 1]++; c[i + 2]++;
      }
      if (pair === 0 && c[i] >= 2) {
        c[i] -= 2; dfs(i, melds, taatsu, 1); c[i] += 2;
      }
      if (melds + taatsu < 4) {
        if (c[i] >= 2) {
          c[i] -= 2; dfs(i, melds, taatsu + 1, pair); c[i] += 2;
        }
        if (i < 27 && i % 9 <= 7 && c[i + 1] > 0) {
          c[i]--; c[i + 1]--; dfs(i, melds, taatsu + 1, pair); c[i]++; c[i + 1]++;
        }
        if (i < 27 && i % 9 <= 6 && c[i + 2] > 0) {
          c[i]--; c[i + 2]--; dfs(i, melds, taatsu + 1, pair); c[i]++; c[i + 2]++;
        }
      }
      // Leave the remaining copies of tile i unused and continue.
      dfs(i + 1, melds, taatsu, pair);
    }
    dfs(0, 0, 0, 0);
    return best;
  }

  function chiitoiShanten(counts) {
    var pairs = 0, kinds = 0;
    for (var i = 0; i < 34; i++) {
      if (counts[i] >= 1) kinds++;
      if (counts[i] >= 2) pairs++;
    }
    return 6 - pairs + Math.max(0, 7 - kinds);
  }

  function kokushiShanten(counts) {
    var unique = 0, pair = false;
    for (var i = 0; i < TERMINALS_HONORS.length; i++) {
      var n = counts[TERMINALS_HONORS[i]];
      if (n >= 1) unique++;
      if (n >= 2) pair = true;
    }
    return 13 - unique - (pair ? 1 : 0);
  }

  function shanten(counts) {
    return Math.min(standardShanten(counts), chiitoiShanten(counts), kokushiShanten(counts));
  }

  // analyze returns the current shanten and the tiles that reduce it.
  function analyze(counts) {
    var current = shanten(counts), ukeire = [], total = 0;
    if (current >= 0) {
      for (var t = 0; t < 34; t++) {
        if (counts[t] >= 4) continue;
        counts[t]++;
        var next = shanten(counts);
        counts[t]--;
        if (next < current) {
          var remaining = 4 - counts[t];
          ukeire.push({ tile: t, remaining: remaining, next: next });
          total += remaining;
        }
      }
    }
    return { shanten: current, ukeire: ukeire, total: total };
  }

  // analyzeDiscards compares every distinct discard in a 14-tile hand.
  function analyzeDiscards(counts) {
    var out = [];
    for (var t = 0; t < 34; t++) {
      if (counts[t] === 0) continue;
      counts[t]--;
      var a = analyze(counts);
      counts[t]++;
      out.push({ discard: t, shanten: a.shanten, ukeire: a.ukeire, total: a.total });
    }
    out.sort(function (a, b) {
      if (a.shanten !== b.shanten) return a.shanten - b.shanten;
      if (a.total !== b.total) return b.total - a.total;
      return a.discard - b.discard;
    });
    return out;
  }

  global.MJEfficiency = { standardShanten: standardShanten, chiitoiShanten: chiitoiShanten, kokushiShanten: kokushiShanten, shanten: shanten, analyze: analyze, analyzeDiscards: analyzeDiscards };

  if (typeof document === 'undefined') return;

  // ---------- 页面交互 ----------
  var state = { tiles: [] };
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function countsOfTiles(tiles) {
    var counts = new Array(34).fill(0);
    tiles.forEach(function (t) { counts[T.normalOf(t)]++; });
    return counts;
  }
  function shantenLabel(n) {
    if (n < 0) return '已和牌';
    if (n === 0) return '听牌';
    return n + ' 向听';
  }
  function shantenBadge(n) {
    if (n < 0) return '已和牌';
    if (n === 0) return '听牌';
    return '向听';
  }
  function renderTiles() {
    $('effTiles').innerHTML = state.tiles.length ? state.tiles.map(function (id, i) {
      return '<button type="button" class="mt-tile-btn hand removable" data-remove="' + i + '" title="点击移除 ' + T.tileName(id) + '">' + T.tileHtml(id) + '</button>';
    }).join('') : '<span class="tool-hint">尚未输入手牌</span>';
    var n = state.tiles.length, hint = n + ' / 13–14 张';
    if (n < 13) hint += '（还差 ' + (13 - n) + ' 张）';
    $('effCount').textContent = hint;
    $('effText').value = state.tiles.length ? T.handToText(state.tiles) : '';
  }
  function renderPicker() {
    var counts = countsOfTiles(state.tiles);
    function row(label, ids) {
      return '<div class="mt-picker-row"><span class="tool-hint mt-picker-label">' + label + '</span>' + ids.map(function (id) {
        var used = counts[id] >= 4;
        return '<button type="button" class="mt-tile-btn' + (used ? ' used' : '') + '" data-tile="' + id + '"' + (used ? ' disabled' : '') + ' title="' + T.tileName(id) + '">' + T.tileHtml(id) + '</button>';
      }).join('') + '</div>';
    }
    $('effPicker').innerHTML = [
      row('万', [0, 1, 2, 3, 4, 5, 6, 7, 8]),
      row('筒', [9, 10, 11, 12, 13, 14, 15, 16, 17]),
      row('索', [18, 19, 20, 21, 22, 23, 24, 25, 26]),
      row('字', [27, 28, 29, 30, 31, 32, 33])
    ].join('');
  }
  function ukeireHtml(ukeire) {
    if (!ukeire.length) return '<span class="tool-hint">无</span>';
    return '<div class="eff-ukeire">' + ukeire.map(function (u) {
      return '<span class="uke-item">' + T.tileHtml(u.tile, 'xs') + '<em>' + u.remaining + '</em></span>';
    }).join('') + '</div>';
  }
  function analyzeAndRender() {
    var el = $('effResult');
    $('effError').textContent = '';
    var n = state.tiles.length;
    if (n !== 13 && n !== 14) {
      el.innerHTML = '<div class="eff-empty">请输入 13 张或 14 张手牌（当前 ' + n + ' 张）。</div>';
      return;
    }
    var counts = countsOfTiles(state.tiles);
    if (n === 13) {
      var a = analyze(counts);
      el.innerHTML = '<div class="eff-hand-bar"><span class="eff-shanten"><b>' + a.shanten + '</b><span>' + shantenBadge(a.shanten) + '</span></span>' +
        '<div class="eff-summary"><span class="eff-pill">有效牌 <b>' + a.ukeire.length + '</b> 种</span><span class="eff-pill">合计 <b>' + a.total + '</b> 枚</span></div></div>' +
        '<h3>进张（向听数减少的牌）</h3>' +
        (a.ukeire.length ? '<div class="mt-tile-row">' + a.ukeire.map(function (u) {
          return '<span class="uke-item" style="display:inline-flex;align-items:center;gap:4px;padding:3px 6px;border-radius:8px;background:rgba(255,255,255,.05)">' + T.tileHtml(u.tile, 'sm') + '<b style="color:var(--jade);font-family:var(--font-mono)">' + u.remaining + '</b></span>';
        }).join('') + '</div>' : '<div class="eff-empty">' + (a.shanten < 0 ? '手牌已经和牌。' : '没有能减少向听数的牌。') + '</div>');
      return;
    }
    var direct = shanten(counts);
    if (direct < 0) {
      el.innerHTML = '<div class="eff-hand-bar"><span class="eff-shanten"><b>-1</b><span>已和牌</span></span></div><div class="eff-empty">当前 14 张手牌已经和牌，不需要再打牌。</div>';
      return;
    }
    var list = analyzeDiscards(counts);
    var bestShanten = list.length ? list[0].shanten : 0, bestTotal = list.length ? list[0].total : 0;
    var rows = list.map(function (d, i) {
      var best = d.shanten === bestShanten && d.total === bestTotal;
      return '<tr class="' + (best ? 'best' : '') + '"><td>' + (i + 1) + '</td>' +
        '<td><span class="discard-cell">' + T.tileHtml(d.discard, 'sm') + '<span class="tool-hint">打 ' + T.tileName(d.discard) + '</span></span></td>' +
        '<td>' + shantenLabel(d.shanten) + '</td>' +
        '<td>' + ukeireHtml(d.ukeire) + '</td>' +
        '<td><b style="color:var(--jade);font-family:var(--font-mono)">' + d.total + '</b></td></tr>';
    }).join('');
    el.innerHTML = '<div class="eff-hand-bar"><span class="eff-shanten"><b>' + direct + '</b><span>' + shantenBadge(direct) + '（14 张）</span></span>' +
      '<div class="eff-summary"><span class="eff-pill">最佳打牌后 <b>' + shantenLabel(bestShanten) + '</b></span><span class="eff-pill">最多进张 <b>' + bestTotal + '</b> 枚</span></div></div>' +
      '<div style="overflow-x:auto;margin-top:10px"><table class="eff-table"><thead><tr><th>#</th><th>打牌</th><th>向听数</th><th>有效牌（剩余枚数）</th><th>合计</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  function sync() { renderTiles(); renderPicker(); analyzeAndRender(); }
  function randomHand(n) {
    var wall = [];
    for (var t = 0; t < 34; t++) for (var k = 0; k < 4; k++) wall.push(t);
    for (var i = wall.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var tmp = wall[i]; wall[i] = wall[j]; wall[j] = tmp; }
    state.tiles = wall.slice(0, n);
    sync();
  }
  function init() {
    $('effPicker').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-tile]'); if (!btn || btn.disabled) return;
      if (state.tiles.length >= 14) { $('effError').textContent = '手牌最多 14 张，请先移除一张。'; return; }
      state.tiles.push(Number(btn.dataset.tile)); sync();
    });
    $('effTiles').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-remove]'); if (!btn) return;
      state.tiles.splice(Number(btn.dataset.remove), 1); sync();
    });
    $('effApply').addEventListener('click', function () {
      var parsed = T.parseHand($('effText').value);
      if (parsed.error) { $('effError').textContent = parsed.error; return; }
      state.tiles = parsed.tiles; sync();
    });
    $('effText').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('effApply').click(); } });
    $('effClear').addEventListener('click', function () { state.tiles = []; sync(); });
    $('effRandom13').addEventListener('click', function () { randomHand(13); });
    $('effRandom14').addEventListener('click', function () { randomHand(14); });
    $('effText').value = '123m456p789s12p45s';
    $('effApply').click();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(typeof window !== 'undefined' ? window : globalThis);
