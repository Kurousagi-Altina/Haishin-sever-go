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
  var state = { tiles: [], practice: true, reveal: false, drawn: -1, feedback: null, picks: 0, best: 0 };
  function $(id) { return document.getElementById(id); }
  function loadPref() { try { if (localStorage.getItem('mjEffPractice') === '0') state.practice = false; } catch (e) {} }
  function savePref() { try { localStorage.setItem('mjEffPractice', state.practice ? '1' : '0'); } catch (e) {} }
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
  // 练习模式：14 张手牌时点击一张即打出，并立刻从牌山随机摸一张补回 14 张。
  function isDrill() { return state.practice && state.tiles.length === 14; }

  function renderTiles() {
    var drill = isDrill(), last = state.drawn;
    $('effTiles').innerHTML = state.tiles.length ? state.tiles.map(function (id, i) {
      var cls = 'mt-tile-btn hand ' + (drill ? 'playable' : 'removable') + (drill && i === last ? ' drawn' : '');
      return '<button type="button" class="' + cls + '" data-remove="' + i + '" title="' + (drill ? '点击打出 ' : '点击移除 ') + T.tileName(id) + '">' + T.tileHtml(id) + '</button>';
    }).join('') : '<span class="tool-hint">尚未输入手牌</span>';
    var n = state.tiles.length, hint = n + ' / 13–14 张';
    if (n < 13) hint += '（还差 ' + (13 - n) + ' 张）';
    if (drill) hint += ' · 练习中：点击一张牌打出，随后自动摸牌';
    $('effCount').textContent = hint;
    $('effText').value = state.tiles.length ? T.handToText(state.tiles) : '';
  }
  function renderFeedback() {
    var f = state.feedback, el = $('effFeedback');
    if (!f) { el.innerHTML = ''; return; }
    var ok = f.mine.shanten === f.best.shanten && f.mine.total === f.best.total;
    var bestPart = ok ? '最佳打牌' + (f.bestCount > 1 ? '（共 ' + f.bestCount + ' 种）' : '')
      : '最佳为 ' + T.tileHtml(f.best.discard, 'xs') + ' ' + shantenLabel(f.best.shanten) + '、进张 ' + f.best.total + ' 枚';
    el.innerHTML = '<div class="eff-feedback ' + (ok ? 'ok' : 'miss') + '"><strong>' + (ok ? '✓ 最佳' : '✗ 非最佳') + '</strong>' +
      '<span>你打出 ' + T.tileHtml(f.tile, 'xs') + ' ' + shantenLabel(f.mine.shanten) + '、进张 ' + f.mine.total + ' 枚</span>' +
      '<span>摸到 ' + T.tileHtml(f.drawn, 'xs') + '</span><span>' + bestPart + '</span></div>';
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
    var el = $('effResult'), drill = isDrill();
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
    if (drill && !state.reveal) {
      el.innerHTML = '<div class="eff-hand-bar"><span class="eff-shanten"><b>?</b><span>请选择打牌</span></span>' +
        '<div class="eff-summary"><span class="eff-pill">已练 <b>' + state.picks + '</b> 次</span><span class="eff-pill">最佳 <b>' + state.best + '</b> 次</span></div></div>' +
        '<p class="tool-hint" style="margin-top:10px">点击手牌中的一张打出：系统会判断是否最佳，并立刻从牌山随机摸一张补回 14 张。拿不准可以先看答案。</p>' +
        '<div class="tool-row" style="margin-top:10px"><button type="button" class="tool-btn" data-reveal>显示答案</button></div>';
      return;
    }
    if (direct < 0) {
      el.innerHTML = '<div class="eff-hand-bar"><span class="eff-shanten"><b>-1</b><span>已和牌</span></span></div><div class="eff-empty">当前 14 张手牌已经和牌，不需要再打牌。</div>';
      return;
    }
    var list = analyzeDiscards(counts);
    var bestShanten = list.length ? list[0].shanten : 0, bestTotal = list.length ? list[0].total : 0;
    var rows = list.map(function (d, i) {
      var best = d.shanten === bestShanten && d.total === bestTotal;
      return '<tr class="' + (best ? 'best' : '') + '"' + (drill ? ' data-discard="' + d.discard + '" title="点击打出 ' + T.tileName(d.discard) + '"' : '') + '><td>' + (i + 1) + '</td>' +
        '<td><span class="discard-cell">' + T.tileHtml(d.discard, 'sm') + '<span class="tool-hint">打 ' + T.tileName(d.discard) + '</span></span></td>' +
        '<td>' + shantenLabel(d.shanten) + '</td>' +
        '<td>' + ukeireHtml(d.ukeire) + '</td>' +
        '<td><b style="color:var(--jade);font-family:var(--font-mono)">' + d.total + '</b></td></tr>';
    }).join('');
    el.innerHTML = '<div class="eff-hand-bar"><span class="eff-shanten"><b>' + direct + '</b><span>' + shantenBadge(direct) + '（14 张）</span></span>' +
      '<div class="eff-summary"><span class="eff-pill">最佳打牌后 <b>' + shantenLabel(bestShanten) + '</b></span><span class="eff-pill">最多进张 <b>' + bestTotal + '</b> 枚</span></div></div>' +
      (drill ? '<p class="tool-hint" style="margin-top:8px">点击任意一行即打出该牌并自动摸牌。</p>' : '') +
      '<div style="overflow-x:auto;margin-top:10px"><table class="eff-table"><thead><tr><th>#</th><th>打牌</th><th>向听数</th><th>有效牌（剩余枚数）</th><th>合计</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  function sync() { renderTiles(); renderFeedback(); renderPicker(); analyzeAndRender(); }

  // 打出 index 处的手牌并从牌山摸一张；牌山 = 四枚全牌减去当前手牌（含刚打出的那张）。
  function discardAndDraw(index) {
    var counts = countsOfTiles(state.tiles), list = analyzeDiscards(counts);
    if (!list.length) return false;
    var tile = T.normalOf(state.tiles[index]), best = list[0];
    var mine = list.filter(function (d) { return d.discard === tile; })[0];
    state.tiles.splice(index, 1);
    var pool = [];
    for (var t = 0; t < 34; t++) for (var k = counts[t] - (t === tile ? 1 : 0); k < 4; k++) pool.push(t);
    if (!pool.length) return false;
    var drawn = pool[Math.floor(Math.random() * pool.length)];
    state.picks++;
    if (mine && mine.shanten === best.shanten && mine.total === best.total) state.best++;
    state.feedback = {
      tile: tile, mine: mine, best: best, drawn: drawn,
      bestCount: list.filter(function (d) { return d.shanten === best.shanten && d.total === best.total; }).length
    };
    state.tiles.push(drawn); state.drawn = state.tiles.length - 1; state.reveal = false;
    sync();
    return true;
  }
  function discardByTile(tile) {
    for (var i = 0; i < state.tiles.length; i++) if (T.normalOf(state.tiles[i]) === tile) return discardAndDraw(i);
    return false;
  }
  function newHand(tiles, fresh) {
    state.tiles = tiles; state.drawn = -1; state.reveal = false; state.feedback = null;
    if (fresh) { state.picks = 0; state.best = 0; }
  }
  function randomHand(n, fresh) {
    var wall = [];
    for (var t = 0; t < 34; t++) for (var k = 0; k < 4; k++) wall.push(t);
    for (var i = wall.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var tmp = wall[i]; wall[i] = wall[j]; wall[j] = tmp; }
    newHand(wall.slice(0, n), fresh);
    sync();
  }
  function init() {
    loadPref();
    $('effPractice').checked = state.practice;
    $('effPractice').addEventListener('change', function () { state.practice = this.checked; state.reveal = false; state.drawn = -1; savePref(); sync(); });
    $('effPicker').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-tile]'); if (!btn || btn.disabled) return;
      if (state.tiles.length >= 14) {
        $('effError').textContent = isDrill() ? '练习中：请点击手牌中的一张打出，系统会自动摸牌。' : '手牌最多 14 张，请先移除一张。';
        return;
      }
      state.tiles.push(Number(btn.dataset.tile)); state.drawn = -1; sync();
    });
    $('effTiles').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-remove]'); if (!btn) return;
      var idx = Number(btn.dataset.remove);
      if (isDrill()) { discardAndDraw(idx); return; }
      state.tiles.splice(idx, 1); state.drawn = -1; sync();
    });
    $('effResult').addEventListener('click', function (e) {
      if (e.target.closest('[data-reveal]')) { state.reveal = true; analyzeAndRender(); return; }
      var row = e.target.closest('[data-discard]');
      if (row && isDrill() && state.reveal) discardByTile(Number(row.dataset.discard));
    });
    $('effApply').addEventListener('click', function () {
      var parsed = T.parseHand($('effText').value);
      if (parsed.error) { $('effError').textContent = parsed.error; return; }
      newHand(parsed.tiles, false); sync();
    });
    $('effText').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('effApply').click(); } });
    $('effClear').addEventListener('click', function () { newHand([], false); sync(); });
    $('effRandom13').addEventListener('click', function () { randomHand(13, false); });
    $('effRandom14').addEventListener('click', function () { randomHand(14, true); });
    if (state.practice) randomHand(14, true);
    else { $('effText').value = '123m456p789s12p45s'; $('effApply').click(); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(typeof window !== 'undefined' ? window : globalThis);
