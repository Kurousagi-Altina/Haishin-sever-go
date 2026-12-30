/* 雀谱役种与规则速查数据。 */
(function () {
  'use strict';
  var T = window.MJTools;
  var YAKU = [
    // 1 番
    { name: '立直', en: 'Riichi', group: '1', han: '1 番', tags: ['门前限定'], desc: '门前清听牌后宣言立直，支付 1,000 点供托。立直后不能改变手牌，只能摸切或暗杠（需不改变听牌形）。', example: '123m456p789s234s55p' },
    { name: '一发', en: 'Ippatsu', group: '1', han: '1 番', tags: ['门前限定', '立直后'], desc: '立直后一巡之内和牌，期间无人鸣牌（含暗杠以外的副露）。', example: '123m456p789s234s55p' },
    { name: '门前清自摸和', en: 'Menzen Tsumo', group: '1', han: '1 番', tags: ['门前限定'], desc: '门前清状态下自摸和牌。副露后不再成立。', example: '123m456p789s234s55p' },
    { name: '断幺九', en: 'Tanyao', group: '1', han: '1 番', tags: ['副露可', '食断'], desc: '全部手牌只含数牌 2–8，没有幺九牌（1、9）和字牌。MLeague 等规则允许副露断幺九（食断）。', example: '234m567p345s678s55p' },
    { name: '平和', en: 'Pinfu', group: '1', han: '1 番', tags: ['门前限定'], desc: '门前清、四组面子全部为顺子、雀头不是役牌、两面听牌。平和自摸按 20 符计算。', example: '123m456p789s234s55p' },
    { name: '一杯口', en: 'Iipeikou', group: '1', han: '1 番', tags: ['门前限定'], desc: '同一花色的两组完全相同的顺子。副露后不成立。', example: '123m123m456p789s55s' },
    { name: '役牌', en: 'Yakuhai', group: '1', han: '1 番（连风 2 番）', tags: ['副露可'], desc: '场风牌、自风牌、三元牌（白 / 发 / 中）的刻子或杠子各计 1 番。场风与自风相同的连风牌计 2 番。', example: '234m456p789s555z11z' },
    { name: '岭上开花', en: 'Rinshan Kaihou', group: '1', han: '1 番', tags: ['副露可'], desc: '杠后从岭上摸牌并和牌。', example: '123m456p789s234s55p' },
    { name: '抢杠', en: 'Chankan', group: '1', han: '1 番', tags: ['副露可'], desc: '别家加杠时，抢该牌荣和。', example: '123m456p789s234s55p' },
    { name: '海底摸月', en: 'Haitei', group: '1', han: '1 番', tags: ['副露可'], desc: '牌山最后一张自摸和牌。', example: '123m456p789s234s55p' },
    { name: '河底捞鱼', en: 'Houtei', group: '1', han: '1 番', tags: ['副露可'], desc: '牌河最后一张牌荣和。', example: '123m456p789s234s55p' },

    // 2 番
    { name: '双立直', en: 'Double Riichi', group: '2', han: '2 番', tags: ['门前限定'], desc: '第一巡（无人鸣牌）宣言立直。与立直不重复计算。', example: '123m456p789s234s55p' },
    { name: '三色同顺', en: 'Sanshoku Doujun', group: '2', han: '门前 2 番 / 副露 1 番', tags: ['副露可'], desc: '万、筒、索三种花色各有一组相同数字的顺子。', example: '123m123p123s456p77z' },
    { name: '一气通贯', en: 'Ittsuu', group: '2', han: '门前 2 番 / 副露 1 番', tags: ['副露可'], desc: '同一花色的 123、456、789 三组顺子齐备。', example: '123m456m789m111p99s' },
    { name: '混全带幺九', en: 'Chanta', group: '2', han: '门前 2 番 / 副露 1 番', tags: ['副露可'], desc: '每组面子和雀头都含有幺九牌或字牌，并且至少有一组顺子。', example: '123m789p111z789s11p' },
    { name: '混老头', en: 'Honroutou', group: '2', han: '2 番', tags: ['副露可'], desc: '全部由幺九牌和字牌组成，所有面子都是刻子/杠子，没有顺子。', example: '111m999m555z666z77z' },
    { name: '三色同刻', en: 'Sanshoku Doukou', group: '2', han: '2 番', tags: ['副露可'], desc: '万、筒、索三种花色各有一组相同数字的刻子或杠子。', example: '111m111p111s234p99s' },
    { name: '三杠子', en: 'Sankantsu', group: '2', han: '2 番', tags: ['副露可'], desc: '手牌中有三组杠子。', example: '1111m2222p3333s456m77z' },
    { name: '三暗刻', en: 'Sanankou', group: '2', han: '2 番', tags: ['副露可'], desc: '有三组暗刻（含暗杠）。荣和完成刻子时，该刻子按明刻处理。', example: '111m222p333s555z66z' },
    { name: '小三元', en: 'Shousangen', group: '2', han: '2 番', tags: ['副露可'], desc: '三元牌中两组为刻子/杠子，第三种为雀头。另加两组役牌。', example: '234m456p555z666z77z' },
    { name: '对对和', en: 'Toitoi', group: '2', han: '2 番', tags: ['副露可'], desc: '四组面子全部为刻子或杠子。', example: '111m222p333s555z66z' },
    { name: '七对子', en: 'Chiitoitsu', group: '2', han: '2 番', tags: ['门前限定'], desc: '七个不同的对子，固定 25 符。四张相同牌不能算作两个对子。', example: '1199m1199p1199s11z' },

    // 3 番
    { name: '二杯口', en: 'Ryanpeikou', group: '3', han: '3 番', tags: ['门前限定'], desc: '两组一杯口（两组相同的顺子各两套）。与一杯口不重复计算。', example: '123m123m456p456p77s' },
    { name: '纯全带幺九', en: 'Junchan', group: '3', han: '门前 3 番 / 副露 2 番', tags: ['副露可'], desc: '每组面子和雀头都含有幺九牌（不含字牌），并且至少有一组顺子。', example: '123m789m111p999p11s' },
    { name: '混一色', en: 'Honitsu', group: '3', han: '门前 3 番 / 副露 2 番', tags: ['副露可'], desc: '只使用一种数牌花色和字牌。', example: '123m456m789m111z99m' },

    // 6 番
    { name: '清一色', en: 'Chinitsu', group: '6', han: '门前 6 番 / 副露 5 番', tags: ['副露可'], desc: '只使用一种数牌花色，不含字牌。', example: '123m456m789m111m99m' },

    // 役满
    { name: '国士无双', en: 'Kokushi Musou', group: 'yakuman', han: '役满', tags: ['门前限定', '役满'], desc: '13 种幺九牌（1、9 数牌与全部字牌）各一张，其中一种为对子。十三面听牌在部分规则中计双倍役满。', example: '119m19p19s1234567z' },
    { name: '四暗刻', en: 'Suuankou', group: 'yakuman', han: '役满', tags: ['门前限定', '役满'], desc: '四组暗刻（含暗杠）。单骑听牌在部分规则中计双倍役满；荣和完成刻子时不计四暗刻。', example: '111m222p333s444z55z' },
    { name: '大三元', en: 'Daisangen', group: 'yakuman', han: '役满', tags: ['副露可', '役满'], desc: '白、发、中三种三元牌全部为刻子或杠子。', example: '555z666z777z234m99p' },
    { name: '字一色', en: 'Tsuuiisou', group: 'yakuman', han: '役满', tags: ['副露可', '役满'], desc: '全部由字牌组成。', example: '111z222z333z444z55z' },
    { name: '绿一色', en: 'Ryuuiisou', group: 'yakuman', han: '役满', tags: ['副露可', '役满'], desc: '全部由绿色牌组成：2 索、3 索、4 索、6 索、8 索、发。', example: '223344s666s888s66z' },
    { name: '清老头', en: 'Chinroutou', group: 'yakuman', han: '役满', tags: ['副露可', '役满'], desc: '全部由幺九牌（1、9 数牌）组成，不含字牌。', example: '111m999m111p999p11s' },
    { name: '四杠子', en: 'Suukantsu', group: 'yakuman', han: '役满', tags: ['副露可', '役满'], desc: '手牌中有四组杠子。', example: '1111m2222p3333s4444z55z' },
    { name: '小四喜', en: 'Shousuushii', group: 'yakuman', han: '役满', tags: ['副露可', '役满'], desc: '三组风牌刻子/杠子，第四种风牌为雀头。', example: '111z222z333z44z456m' },
    { name: '大四喜', en: 'Daisuushii', group: 'yakuman', han: '役满', tags: ['副露可', '役满'], desc: '东、南、西、北四组风牌刻子/杠子。部分规则计双倍役满。', example: '111z222z333z444z55z' },
    { name: '九莲宝灯', en: 'Chuuren Poutou', group: 'yakuman', han: '役满', tags: ['门前限定', '役满'], desc: '门前清同一花色持有 1112345678999，再加任意一张同花色牌。纯正九莲（九面听）在部分规则中计双倍役满。', example: '11123456789995m' },
    { name: '天和', en: 'Tenhou', group: 'yakuman', han: '役满', tags: ['门前限定', '役满'], desc: '庄家配牌即和牌。', example: '123m456p789s234s55p' },
    { name: '地和', en: 'Chiihou', group: 'yakuman', han: '役满', tags: ['门前限定', '役满'], desc: '闲家在自己的第一摸之前荣和（部分规则第一摸自摸也算，具体以社群规则为准）。', example: '123m456p789s234s55p' },

    // 特殊
    { name: '宝牌 / 里宝牌 / 赤宝牌', en: 'Dora', group: 'special', han: '加番（不算役）', tags: ['不是役'], desc: '每张宝牌 +1 番；里宝牌在立直和牌后翻开；赤五万/赤五筒/赤五索各 +1 番。宝牌不能单独构成和牌，必须先有至少一个役。', example: '0m46m234p678p567s55s' }
  ];

  var GROUPS = [
    { key: 'all', label: '全部' },
    { key: '1', label: '1 番' },
    { key: '2', label: '2 番' },
    { key: '3', label: '3 番' },
    { key: '6', label: '6 番' },
    { key: 'yakuman', label: '役满' },
    { key: 'special', label: '宝牌' }
  ];
  var state = { group: 'all', query: '' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function exampleHtml(text) {
    var parsed = T.parseHand(text);
    if (parsed.error) return '';
    return '<div class="yaku-example">' + parsed.tiles.map(function (id) { return T.tileHtml(id, 'sm'); }).join('') + '</div>';
  }
  function matches(y) {
    if (state.group !== 'all' && y.group !== state.group) return false;
    var q = state.query.trim().toLowerCase();
    if (!q) return true;
    return (y.name + ' ' + y.en + ' ' + y.desc + ' ' + y.tags.join(' ')).toLowerCase().indexOf(q) >= 0;
  }
  function render() {
    var list = YAKU.filter(matches);
    $('yakuGrid').innerHTML = list.map(function (y) {
      return '<article class="yaku-card' + (y.group === 'yakuman' ? ' yakuman' : '') + '">' +
        '<header><h3>' + esc(y.name) + '</h3><span class="yaku-han">' + esc(y.han) + '</span></header>' +
        '<p>' + esc(y.desc) + '</p>' + exampleHtml(y.example) +
        '<div class="yaku-tags">' + y.tags.map(function (t) { return '<span class="yaku-tag">' + esc(t) + '</span>'; }).join('') + '</div>' +
        '</article>';
    }).join('');
    $('yakuEmpty').classList.toggle('hidden', list.length > 0);
    $('yakuGrid').classList.toggle('hidden', list.length === 0);
  }
  function $(id) { return document.getElementById(id); }
  function init() {
    $('yakuGroups').innerHTML = GROUPS.map(function (g) {
      return '<button type="button" class="tool-btn small' + (g.key === state.group ? ' active' : '') + '" data-group="' + g.key + '">' + g.label + '</button>';
    }).join('');
    $('yakuGroups').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-group]'); if (!btn) return;
      state.group = btn.dataset.group;
      document.querySelectorAll('#yakuGroups [data-group]').forEach(function (b) { b.classList.toggle('active', b.dataset.group === state.group); });
      render();
    });
    $('yakuSearch').addEventListener('input', function () { state.query = this.value; render(); });
    render();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
