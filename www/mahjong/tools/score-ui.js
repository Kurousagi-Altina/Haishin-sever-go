/* 算点器页面交互。 */
(function () {
  'use strict';
  var T = window.MJTools, S = window.MJScore;
  var state = { tiles: [], winTile: null };
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmt(n) { return Number(n || 0).toLocaleString('zh-CN'); }

  function parsedMelds() { return T.parseMelds($('meldText').value); }
  function maxConcealed() {
    var m = parsedMelds();
    return m.error ? 14 : 14 - 3 * m.melds.length;
  }
  function normalCountsInHandAndMelds() {
    var counts = new Array(34).fill(0), m = parsedMelds();
    state.tiles.forEach(function (t) { counts[T.normalOf(t)]++; });
    if (!m.error) m.melds.forEach(function (meld) { meld.norm.forEach(function (n) { counts[n]++; }); });
    return counts;
  }
  function handIdCounts() {
    var counts = {};
    state.tiles.forEach(function (t) { counts[t] = (counts[t] || 0) + 1; });
    return counts;
  }

  function renderPicker() {
    var normalCounts = normalCountsInHandAndMelds(), idCounts = handIdCounts();
    var rows = [];
    function row(label, ids) {
      return '<div class="mt-picker-row"><span class="tool-hint mt-picker-label">' + label + '</span>' + ids.map(function (id) {
        var n = T.normalOf(id), used = normalCounts[n] >= 4, cnt = idCounts[id] || 0;
        return '<button type="button" class="mt-tile-btn' + (used ? ' used' : '') + '" data-tile="' + id + '"' + (used ? ' disabled' : '') + ' title="' + T.tileName(id) + '">' +
          T.tileHtml(id) + (cnt ? '<span class="mt-picker-count">' + cnt + '</span>' : '') + '</button>';
      }).join('') + '</div>';
    }
    rows.push(row('万', [0, 1, 2, 3, 4, 5, 6, 7, 8, 34]));
    rows.push(row('筒', [9, 10, 11, 12, 13, 14, 15, 16, 17, 35]));
    rows.push(row('索', [18, 19, 20, 21, 22, 23, 24, 25, 26, 36]));
    rows.push(row('字', [27, 28, 29, 30, 31, 32, 33]));
    $('tilePicker').innerHTML = rows.join('');
  }

  function renderHand() {
    var max = maxConcealed(), count = state.tiles.length;
    $('handTiles').innerHTML = state.tiles.length ? state.tiles.map(function (id, i) {
      return '<button type="button" class="mt-tile-btn hand removable' + (state.winTile === id ? ' win' : '') + '" data-remove="' + i + '" title="点击移除 ' + T.tileName(id) + '">' + T.tileHtml(id) + '</button>';
    }).join('') : '<span class="tool-hint">尚未输入手牌</span>';
    var hint = '暗手 ' + count + ' / ' + max + ' 张';
    if (count < max) hint += '（还差 ' + (max - count) + ' 张）';
    else if (count > max) hint += '（多出 ' + (count - max) + ' 张）';
    $('handCount').textContent = hint;
    $('handText').value = state.tiles.length ? T.handToText(state.tiles) : '';
  }

  function renderWinSelect() {
    var seen = {}, options = [];
    state.tiles.forEach(function (id) { if (!seen[id]) { seen[id] = true; options.push(id); } });
    if (state.winTile == null || state.tiles.indexOf(state.winTile) < 0) state.winTile = state.tiles.length ? state.tiles[state.tiles.length - 1] : null;
    $('winTileSelect').innerHTML = options.length ? options.map(function (id) {
      return '<option value="' + id + '"' + (id === state.winTile ? ' selected' : '') + '>' + T.tileName(id) + '（' + T.tileCode(id) + '）</option>';
    }).join('') : '<option value="">请先输入手牌</option>';
  }

  function renderMeldPreview() {
    var m = parsedMelds();
    $('meldError').textContent = m.error || '';
    if (m.error || !m.melds.length) { $('meldPreview').innerHTML = m.error ? '' : '<span class="tool-hint">未设置副露</span>'; return; }
    $('meldPreview').innerHTML = m.melds.map(function (meld) {
      return '<span class="tool-hint" style="margin-right:2px">' + (meld.type === 'ankan' ? '暗杠' : meld.type === 'kan' ? '明杠' : meld.type === 'trip' ? '刻子' : '顺子') + '</span>' +
        meld.tiles.map(function (id) { return T.tileHtml(id, 'sm'); }).join('') + '<span style="width:8px"></span>';
    }).join('');
  }

  function syncAll() {
    renderHand();
    renderWinSelect();
    renderMeldPreview();
    renderPicker();
    calculate();
  }

  function readInputs() {
    return {
      tiles: state.tiles,
      winTile: state.winTile,
      meldsText: $('meldText').value,
      seat: Number($('seat').value),
      round: Number($('round').value),
      method: $('method').value,
      riichi: Number($('riichi').value),
      dora: Number($('dora').value) || 0,
      ippatsu: $('ippatsu').checked,
      rinshan: $('rinshan').checked,
      chankan: $('chankan').checked,
      haitei: $('haitei').checked,
      houtei: $('houtei').checked,
      tenhou: $('tenhou').checked
    };
  }

  function waitLabel(w) { return { ryanmen: '两面', kanchan: '嵌张', penchan: '边张', tanki: '单骑', shanpon: '双碰' }[w] || ''; }

  function calculate() {
    var r = S.calculate(readInputs()), el = $('scoreResult');
    if (r.error) { el.innerHTML = '<p class="tool-error" role="alert">' + esc(r.error) + '</p>'; return; }
    var html = '';
    if (r.noYaku) {
      html += '<div class="tool-warn">无役：这手牌没有可成立的役种，宝牌不能单独和牌。</div>';
      if (r.doraRows.length) html += '<div class="yaku-list">' + r.doraRows.map(function (y) { return '<div class="yaku-row dora"><span>' + esc(y.name) + '</span><b>+' + y.han + ' 番</b></div>'; }).join('') + '</div>';
      el.innerHTML = html;
      return;
    }
    var yakuman = r.yakuman.length > 0;
    var headline = yakuman
      ? '<strong>' + (r.yakuman.length > 1 ? r.yakuman.length + ' 倍役满' : '役满') + '</strong><span>' + (r.isDealer ? '庄家' : '闲家') + ' · ' + esc(r.method === 'ron' ? '荣和' : '自摸') + (r.wait ? ' · ' + waitLabel(r.wait) + '听牌' : '') + '</span>'
      : '<strong>' + r.han + ' 番 ' + r.fu + ' 符</strong><span>' + (r.isDealer ? '庄家' : '闲家') + ' · ' + esc(r.method === 'ron' ? '荣和' : '自摸') + (r.limit ? ' · ' + r.limit : '') + (r.wait ? ' · ' + waitLabel(r.wait) + '听牌' : '') + '</span>';
    html += '<div class="score-headline">' + headline + '</div>';

    html += '<div class="score-payments">';
    if (r.method === 'ron') {
      html += '<div class="score-pay"><small>' + (r.isDealer ? '庄家' : '闲家') + ' 荣和</small><b>' + fmt(r.points.ron) + ' 点</b></div>';
    } else if (r.isDealer) {
      html += '<div class="score-pay"><small>庄家自摸 · 每家支付</small><b>' + fmt(r.points.tsumo.otherPay) + ' 点 × 3 = ' + fmt(r.points.tsumo.total) + ' 点</b></div>';
    } else {
      html += '<div class="score-pay"><small>闲家自摸 · 庄家支付</small><b>' + fmt(r.points.tsumo.dealerPay) + ' 点</b></div>';
      html += '<div class="score-pay"><small>闲家自摸 · 其余闲家各付</small><b>' + fmt(r.points.tsumo.otherPay) + ' 点 × 2</b></div>';
      html += '<div class="score-pay"><small>合计收入</small><b>' + fmt(r.points.tsumo.total) + ' 点</b></div>';
    }
    html += '</div>';

    html += '<div class="yaku-list">';
    if (yakuman) {
      r.yakuman.forEach(function (name) { html += '<div class="yaku-row yakuman"><span>' + esc(name) + '</span><b>役满</b></div>'; });
    } else {
      r.yaku.forEach(function (y) { html += '<div class="yaku-row"><span>' + esc(y.name) + '</span><b>' + y.han + ' 番</b></div>'; });
      r.doraRows.forEach(function (y) { html += '<div class="yaku-row dora"><span>' + esc(y.name) + '</span><b>+' + y.han + ' 番</b></div>'; });
    }
    html += '</div>';

    if (!yakuman) {
      html += '<details class="breakdown"><summary>符数明细（' + r.fu + ' 符）</summary><div class="fu-detail">' +
        r.fuDetail.map(function (d) { return '<div><span>' + esc(d.label) + '</span><span>+' + d.value + ' 符</span></div>'; }).join('') +
        '<div style="margin-top:4px;color:var(--ink)"><span>合计</span><span>' + r.fu + ' 符</span></div></div></details>';
    }
    el.innerHTML = html;
  }

  function setFromPreset(p) {
    var parsed = T.parseHand(p.tiles);
    if (parsed.error) return;
    state.tiles = parsed.tiles;
    var winParsed = T.parseHand(p.win || '');
    state.winTile = winParsed.error || !winParsed.tiles.length ? null : winParsed.tiles[0];
    $('meldText').value = p.melds || '';
    $('seat').value = String(p.seat == null ? 1 : p.seat);
    $('round').value = String(p.round == null ? 0 : p.round);
    $('method').value = p.method || 'ron';
    $('riichi').value = String(p.riichi == null ? 0 : p.riichi);
    $('dora').value = String(p.dora || 0);
    ['ippatsu', 'rinshan', 'chankan', 'haitei', 'houtei', 'tenhou'].forEach(function (id) { $(id).checked = !!(p[id]); });
    syncAll();
  }

  var PRESETS = [
    { name: '立直平和自摸', tiles: '123m456p789s234s55p', win: '2s', method: 'tsumo', riichi: 1 },
    { name: '断幺九平和', tiles: '234m567p345s678s55p', win: '2m', method: 'ron' },
    { name: '七对子混老头', tiles: '1199m1199p1199s11z', win: '1z', method: 'ron' },
    { name: '国士无双', tiles: '119m19p19s1234567z', win: '9m', method: 'ron' },
    { name: '清一色一气', tiles: '123m456m789m111m99m', win: '9m', method: 'ron' },
    { name: '副露混一色', tiles: '456m789m111z99m', melds: '123m', win: '9m', method: 'ron' }
  ];

  function init() {
    $('presets').innerHTML = PRESETS.map(function (p, i) { return '<button type="button" class="tool-btn" data-preset="' + i + '">' + esc(p.name) + '</button>'; }).join('');
    $('tilePicker').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-tile]'); if (!btn || btn.disabled) return;
      var id = Number(btn.dataset.tile), max = maxConcealed();
      if (state.tiles.length >= max) { $('handError').textContent = '手牌已满（' + max + ' 张），请先移除一张或调整副露。'; return; }
      $('handError').textContent = '';
      state.tiles.push(id); state.winTile = id; syncAll();
    });
    $('handTiles').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-remove]'); if (!btn) return;
      var idx = Number(btn.dataset.remove);
      var removed = state.tiles.splice(idx, 1)[0];
      if (state.winTile === removed && state.tiles.indexOf(removed) < 0) state.winTile = null;
      syncAll();
    });
    $('winTileSelect').addEventListener('change', function () { state.winTile = this.value === '' ? null : Number(this.value); calculate(); });
    $('applyHand').addEventListener('click', function () {
      var parsed = T.parseHand($('handText').value);
      if (parsed.error) { $('handError').textContent = parsed.error; return; }
      $('handError').textContent = '';
      state.tiles = parsed.tiles; state.winTile = state.tiles.length ? state.tiles[state.tiles.length - 1] : null; syncAll();
    });
    $('handText').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('applyHand').click(); } });
    $('clearHand').addEventListener('click', function () { state.tiles = []; state.winTile = null; $('handError').textContent = ''; syncAll(); });
    $('meldText').addEventListener('input', function () { syncAll(); });
    ['seat', 'round', 'method', 'riichi', 'dora', 'ippatsu', 'rinshan', 'chankan', 'haitei', 'houtei', 'tenhou'].forEach(function (id) {
      $(id).addEventListener('change', calculate); $(id).addEventListener('input', calculate);
    });
    $('presets').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-preset]'); if (!btn) return;
      setFromPreset(PRESETS[Number(btn.dataset.preset)]);
    });
    setFromPreset(PRESETS[0]);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
