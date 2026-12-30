/* 雀谱算点器：门前/副露手牌的役种、符数、点数计算。纯前端，无后端依赖。 */
(function (global) {
  'use strict';
  var T = global.MJTools;
  var SEAT_WINDS = [27, 28, 29, 30];
  var ROUND_WINDS = [27, 28];
  var DRAGONS = [31, 32, 33];
  var WINDS = [27, 28, 29, 30];
  var GREEN = { 19: 1, 20: 1, 21: 1, 23: 1, 25: 1, 32: 1 };
  var KOKUSHI = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
  var HONOR_NAMES = { 27: '东', 28: '南', 29: '西', 30: '北', 31: '白', 32: '发', 33: '中' };

  function isTerminalOrHonor(t) { return T.isTerminal(t) || T.isHonor(t); }
  function addYaku(list, name, closedHan, openHan, isClosed) {
    var han = isClosed ? closedHan : openHan;
    if (han > 0) list.push({ name: name, han: han });
  }
  function countConcealedTriplets(groups) {
    return groups.filter(function (g) { return (g.kind === 'trip' || g.kind === 'kan') && g.concealed; }).length;
  }
  function countKans(groups) { return groups.filter(function (g) { return g.kan; }).length; }
  function countTilesOf(groups, pair) {
    var tiles = [];
    groups.forEach(function (g) {
      if (g.kind === 'seq') { tiles.push(g.start, g.start + 1, g.start + 2); }
      else {
        var n = g.kan ? 4 : 3;
        for (var i = 0; i < n; i++) tiles.push(g.tile);
      }
    });
    tiles.push(pair, pair);
    return tiles;
  }

  // decomposeMelds returns all ways to split counts into exactly need melds.
  function decomposeMelds(counts, need) {
    var results = [];
    function rec(c, melds) {
      var i = 0;
      while (i < 34 && c[i] === 0) i++;
      if (i === 34) {
        if (melds.length === need) results.push(melds.slice());
        return;
      }
      if (melds.length >= need) return;
      if (c[i] >= 3) {
        c[i] -= 3; melds.push({ kind: 'trip', tile: i });
        rec(c, melds);
        melds.pop(); c[i] += 3;
      }
      if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
        c[i]--; c[i + 1]--; c[i + 2]--; melds.push({ kind: 'seq', start: i });
        rec(c, melds);
        melds.pop(); c[i]++; c[i + 1]++; c[i + 2]++;
      }
    }
    rec(counts.slice(), []);
    return results;
  }

  function limitInfo(han, fu, yakuman) {
    if (yakuman > 0) return { base: 8000 * yakuman, label: yakuman > 1 ? yakuman + ' 倍役满' : '役满', yakuman: yakuman };
    if (han >= 13) return { base: 8000, label: '累计役满', yakuman: 1 };
    if (han >= 11) return { base: 6000, label: '三倍满', yakuman: 0 };
    if (han >= 8) return { base: 4000, label: '倍满', yakuman: 0 };
    if (han >= 6) return { base: 3000, label: '跳满', yakuman: 0 };
    if (han >= 5) return { base: 2000, label: '满贯', yakuman: 0 };
    var base = fu * Math.pow(2, han + 2);
    if (base >= 2000) return { base: 2000, label: '满贯', yakuman: 0 };
    return { base: base, label: '', yakuman: 0 };
  }
  function ceil100(x) { return Math.ceil(x / 100) * 100; }
  function paymentInfo(base, isDealer, method) {
    var ron = isDealer ? ceil100(base * 6) : ceil100(base * 4);
    var tsumo = isDealer
      ? { dealerPay: 0, otherPay: ceil100(base * 2), total: ceil100(base * 2) * 3 }
      : { dealerPay: ceil100(base * 2), otherPay: ceil100(base), total: ceil100(base * 2) + ceil100(base) * 2 };
    return {
      ron: ron,
      tsumo: tsumo,
      total: method === 'ron' ? ron : tsumo.total
    };
  }

  function evalStandardAssignment(groups, pair, options) {
    var isClosed = !groups.some(function (g) { return g.fromOpen && g.open; });
    var concealedTriplets = countConcealedTriplets(groups);
    var kanCount = countKans(groups);
    var tiles = countTilesOf(groups, pair);
    var suits = {};
    var hasHonor = false, hasTerminal = false, allHonor = true, allTerminal = true, allGreen = true, allSimple = true;
    tiles.forEach(function (t) {
      var n = T.normalOf(t);
      if (n >= 27) { hasHonor = true; allTerminal = false; } else {
        suits[T.suitOf(n)] = true;
        allHonor = false;
        if (T.isTerminal(n)) { hasTerminal = true; }
        if (!T.isTerminal(n)) allTerminal = false;
      }
      if (!GREEN[n]) allGreen = false;
      if (!T.isSimple(n)) allSimple = false;
    });
    var suitCount = Object.keys(suits).length;
    var pairIsValue = pair >= 31 || pair === options.seatWind || pair === options.roundWind;
    var allGroupsSeq = groups.every(function (g) { return g.kind === 'seq'; });
    var hasSequence = groups.some(function (g) { return g.kind === 'seq'; });
    var allTriplets = groups.every(function (g) { return g.kind !== 'seq'; });
    var pinfu = isClosed && allGroupsSeq && !pairIsValue && options.winWait === 'ryanmen';
    var allGroupsTerminalOrHonor = groups.every(function (g) {
      if (g.kind === 'seq') { var r = g.start % 9; return r === 0 || r === 6; }
      return isTerminalOrHonor(g.tile);
    }) && isTerminalOrHonor(pair);
    var dragonTriplets = 0, windTriplets = 0, pairIsDragon = pair >= 31, pairIsWind = pair >= 27 && pair <= 30;
    groups.forEach(function (g) {
      if (g.kind === 'seq') return;
      if (DRAGONS.indexOf(g.tile) >= 0) dragonTriplets++;
      if (WINDS.indexOf(g.tile) >= 0) windTriplets++;
    });

    // ---- 役满 ----
    var yakuman = [];
    if (isClosed && concealedTriplets === 4) yakuman.push('四暗刻');
    if (dragonTriplets === 3) yakuman.push('大三元');
    if (allHonor) yakuman.push('字一色');
    if (allGreen) yakuman.push('绿一色');
    if (allTerminal) yakuman.push('清老头');
    if (kanCount === 4) yakuman.push('四杠子');
    if (windTriplets === 4) yakuman.push('大四喜');
    else if (windTriplets === 3 && pairIsWind) yakuman.push('小四喜');
    if (isClosed && kanCount === 0 && suitCount === 1 && !hasHonor) {
      var base = -1;
      for (var s = 0; s < 3; s++) { if (suits[['m', 'p', 's'][s]]) base = s * 9; }
      if (base >= 0) {
        var baseCounts = [3, 1, 1, 1, 1, 1, 1, 1, 3];
        var diffs = 0, ok = true, allCounts = new Array(34).fill(0);
        tiles.forEach(function (t) { allCounts[T.normalOf(t)]++; });
        for (var r = 0; r < 9; r++) {
          var d = allCounts[base + r] - baseCounts[r];
          if (d < 0) { ok = false; break; }
          diffs += d;
        }
        if (ok && diffs === 1) yakuman.push('九莲宝灯');
      }
    }
    if (options.tenhou) yakuman.push('天和 / 地和');
    if (yakuman.length) {
      return { yakuman: yakuman, yaku: [], fu: 0, fuDetail: [], isClosed: isClosed, wait: options.winWait, groups: groups, pair: pair };
    }

    // ---- 通常役 ----
    var yaku = [];
    if (options.riichi === 2 && isClosed) addYaku(yaku, '双立直', 2, 0, isClosed);
    else if (options.riichi === 1 && isClosed) addYaku(yaku, '立直', 1, 0, isClosed);
    if (options.ippatsu && options.riichi > 0 && isClosed) addYaku(yaku, '一发', 1, 0, isClosed);
    if (isClosed && options.method === 'tsumo') addYaku(yaku, '门前清自摸和', 1, 0, isClosed);
    if (options.rinshan && options.method === 'tsumo') addYaku(yaku, '岭上开花', 1, 1, isClosed);
    if (options.chankan && options.method === 'ron') addYaku(yaku, '抢杠', 1, 1, isClosed);
    if (options.haitei && options.method === 'tsumo') addYaku(yaku, '海底摸月', 1, 1, isClosed);
    if (options.houtei && options.method === 'ron') addYaku(yaku, '河底捞鱼', 1, 1, isClosed);
    if (allSimple) addYaku(yaku, '断幺九', 1, 1, isClosed);
    if (pinfu) addYaku(yaku, '平和', 1, 0, isClosed);

    if (isClosed) {
      var seqStarts = {};
      groups.forEach(function (g) { if (g.kind === 'seq') seqStarts[g.start] = (seqStarts[g.start] || 0) + 1; });
      var seqPairs = 0;
      Object.keys(seqStarts).forEach(function (k) { if (seqStarts[k] >= 2) seqPairs++; });
      if (seqPairs >= 2) addYaku(yaku, '二杯口', 3, 0, isClosed);
      else if (seqPairs === 1) addYaku(yaku, '一杯口', 1, 0, isClosed);
    }

    groups.forEach(function (g) {
      if (g.kind === 'seq') return;
      if (DRAGONS.indexOf(g.tile) >= 0) addYaku(yaku, '役牌 ' + HONOR_NAMES[g.tile], 1, 1, isClosed);
      if (g.tile === options.roundWind) addYaku(yaku, '场风 ' + HONOR_NAMES[g.tile], 1, 1, isClosed);
      if (g.tile === options.seatWind) addYaku(yaku, '自风 ' + HONOR_NAMES[g.tile], 1, 1, isClosed);
    });

    if (allTriplets) addYaku(yaku, '对对和', 2, 2, isClosed);
    var seqSet = {}, tripSet = {};
    groups.forEach(function (g) {
      if (g.kind === 'seq') seqSet[g.start] = true;
      else tripSet[g.tile] = true;
    });
    for (var tr = 0; tr < 7; tr++) {
      if (seqSet[tr] && seqSet[9 + tr] && seqSet[18 + tr]) { addYaku(yaku, '三色同顺', 2, 1, isClosed); break; }
    }
    for (var tb = 0; tb < 3; tb++) {
      if (seqSet[tb * 9] && seqSet[tb * 9 + 3] && seqSet[tb * 9 + 6]) { addYaku(yaku, '一气通贯', 2, 1, isClosed); break; }
    }
    for (var kr = 0; kr < 9; kr++) {
      if (tripSet[kr] && tripSet[9 + kr] && tripSet[18 + kr]) { addYaku(yaku, '三色同刻', 2, 2, isClosed); break; }
    }
    if (kanCount === 3) addYaku(yaku, '三杠子', 2, 2, isClosed);
    if (concealedTriplets === 3) addYaku(yaku, '三暗刻', 2, 2, isClosed);
    if (dragonTriplets === 2 && pairIsDragon) addYaku(yaku, '小三元', 2, 2, isClosed);
    if (allGroupsTerminalOrHonor && hasSequence && hasHonor) addYaku(yaku, '混全带幺九', 2, 1, isClosed);
    if (allGroupsTerminalOrHonor && hasSequence && !hasHonor) addYaku(yaku, '纯全带幺九', 3, 2, isClosed);
    if (allGroupsTerminalOrHonor && !hasSequence && hasHonor && hasTerminal) addYaku(yaku, '混老头', 2, 2, isClosed);
    if (suitCount === 1 && hasHonor) addYaku(yaku, '混一色', 3, 2, isClosed);
    if (suitCount === 1 && !hasHonor) addYaku(yaku, '清一色', 6, 5, isClosed);

    // ---- 符数 ----
    var fu = 20;
    var detail = [{ label: '副底', value: 20 }];
    if (isClosed && options.method === 'ron') { fu += 10; detail.push({ label: '门前荣和', value: 10 }); }
    if (options.method === 'tsumo' && !pinfu) { fu += 2; detail.push({ label: '自摸', value: 2 }); }
    groups.forEach(function (g) {
      if (g.kind === 'seq') return;
      var term = isTerminalOrHonor(g.tile);
      var openFu = g.open;
      var val = 0;
      if (g.kan) val = openFu ? (term ? 16 : 8) : (term ? 32 : 16);
      else val = openFu ? (term ? 4 : 2) : (term ? 8 : 4);
      if (val) {
        fu += val;
        var kindName = (g.kan ? '杠子' : '刻子') + (openFu ? '（明）' : '（暗）');
        detail.push({ label: kindName + ' ' + T.tileName(g.tile), value: val });
      }
    });
    if (pair >= 31) { fu += 2; detail.push({ label: '雀头 役牌 ' + HONOR_NAMES[pair], value: 2 }); }
    if (pair === options.seatWind) { fu += 2; detail.push({ label: '雀头 自风 ' + HONOR_NAMES[pair], value: 2 }); }
    if (pair === options.roundWind) { fu += 2; detail.push({ label: '雀头 场风 ' + HONOR_NAMES[pair], value: 2 }); }
    if (options.winWait === 'kanchan') { fu += 2; detail.push({ label: '嵌张', value: 2 }); }
    else if (options.winWait === 'penchan') { fu += 2; detail.push({ label: '边张', value: 2 }); }
    else if (options.winWait === 'tanki') { fu += 2; detail.push({ label: '单骑', value: 2 }); }
    if (pinfu && options.method === 'tsumo') {
      fu = 20;
      detail = [{ label: '平和自摸', value: 20 }];
    } else {
      if (fu < 30) { detail.push({ label: '最低 30 符', value: 30 - fu }); fu = 30; }
      var rounded = Math.ceil(fu / 10) * 10;
      if (rounded !== fu) detail.push({ label: '进位', value: rounded - fu });
      fu = rounded;
    }
    return { yakuman: [], yaku: yaku, fu: fu, fuDetail: detail, isClosed: isClosed, wait: options.winWait, groups: groups, pair: pair };
  }

  function evaluateStandard(counts, openMelds, options) {
    var need = 4 - openMelds.length;
    if (need < 0) return null;
    var baseGroups = [];
    openMelds.forEach(function (m) {
      if (m.type === 'seq') baseGroups.push({ kind: 'seq', start: m.norm[0], open: true, concealed: false, kan: false, fromOpen: true });
      else baseGroups.push({ kind: m.kan ? 'kan' : 'trip', tile: m.norm[0], open: m.type !== 'ankan', concealed: m.type === 'ankan', kan: m.kan, fromOpen: true });
    });
    var best = null;
    for (var pair = 0; pair < 34; pair++) {
      if (counts[pair] < 2) continue;
      counts[pair] -= 2;
      var meldSets = decomposeMelds(counts, need);
      counts[pair] += 2;
      for (var mi = 0; mi < meldSets.length; mi++) {
        var groups = baseGroups.map(function (g) { return Object.assign({}, g); });
        meldSets[mi].forEach(function (m) {
          if (m.kind === 'seq') groups.push({ kind: 'seq', start: m.start, open: false, concealed: false, kan: false, fromOpen: false });
          else groups.push({ kind: 'trip', tile: m.tile, open: false, concealed: true, kan: false, fromOpen: false });
        });
        // Which concealed group / pair did the winning tile complete?
        var assignments = [];
        if (pair === options.winTile) assignments.push({ type: 'pair' });
        groups.forEach(function (g, gi) {
          if (g.fromOpen) return;
          if (g.kind === 'seq') {
            if (options.winTile >= g.start && options.winTile <= g.start + 2) assignments.push({ type: 'group', gi: gi });
          } else if (g.tile === options.winTile) assignments.push({ type: 'group', gi: gi });
        });
        if (!assignments.length) continue;
        for (var ai = 0; ai < assignments.length; ai++) {
          var asg = assignments[ai];
          var gs = groups.map(function (g) { return Object.assign({}, g); });
          var winWait = '';
          if (asg.type === 'pair') {
            winWait = 'tanki';
          } else {
            var g = gs[asg.gi];
            if (g.kind === 'seq') {
              var startRank = (g.start % 9) + 1, winRank = (options.winTile % 9) + 1;
              if (winRank === startRank + 1) winWait = 'kanchan';
              else if ((startRank === 1 && winRank === 3) || (startRank === 7 && winRank === 7)) winWait = 'penchan';
              else winWait = 'ryanmen';
            } else {
              winWait = 'shanpon';
              if (options.method === 'ron') { g.open = true; g.concealed = false; }
            }
          }
          var evalOptions = Object.assign({}, options, { winWait: winWait });
          var res = evalStandardAssignment(gs, pair, evalOptions);
          res.pair = pair;
          res.decomposition = gs;
          var score = finalizeResult(res, evalOptions);
          if (isBetter(score, best)) best = score;
        }
      }
    }
    return best;
  }

  function evaluateChiitoitsu(counts, options) {
    var pairs = 0;
    for (var i = 0; i < 34; i++) {
      if (counts[i] === 2) pairs++;
      else if (counts[i] !== 0) return null;
    }
    if (pairs !== 7) return null;
    var tiles = [];
    for (var j = 0; j < 34; j++) if (counts[j] === 2) tiles.push(j, j);
    var suits = {}, hasHonor = false, hasTerminal = false, allHonor = true, allTerminal = true, allSimple = true;
    tiles.forEach(function (n) {
      if (n >= 27) { hasHonor = true; allTerminal = false; } else {
        suits[T.suitOf(n)] = true;
        allHonor = false;
        if (T.isTerminal(n)) { hasTerminal = true; }
        if (!T.isTerminal(n)) allTerminal = false;
      }
      if (!T.isSimple(n)) allSimple = false;
    });
    var suitCount = Object.keys(suits).length;
    var yakuman = [];
    if (allHonor) yakuman.push('字一色');
    if (allTerminal) yakuman.push('清老头');
    if (options.tenhou) yakuman.push('天和 / 地和');
    if (yakuman.length) {
      return finalizeResult({ yakuman: yakuman, yaku: [], fu: 0, fuDetail: [], isClosed: true, wait: 'tanki', groups: [], pair: -1 }, options);
    }
    var isClosed = true, yaku = [];
    if (options.riichi === 2) addYaku(yaku, '双立直', 2, 0, true);
    else if (options.riichi === 1) addYaku(yaku, '立直', 1, 0, true);
    if (options.ippatsu && options.riichi > 0) addYaku(yaku, '一发', 1, 0, true);
    if (options.method === 'tsumo') addYaku(yaku, '门前清自摸和', 1, 0, true);
    if (options.rinshan && options.method === 'tsumo') addYaku(yaku, '岭上开花', 1, 1, true);
    if (options.chankan && options.method === 'ron') addYaku(yaku, '抢杠', 1, 1, true);
    if (options.haitei && options.method === 'tsumo') addYaku(yaku, '海底摸月', 1, 1, true);
    if (options.houtei && options.method === 'ron') addYaku(yaku, '河底捞鱼', 1, 1, true);
    addYaku(yaku, '七对子', 2, 0, true);
    if (allSimple) addYaku(yaku, '断幺九', 1, 1, true);
    if (allHonor || allTerminal) { /* yakuman already returned above */ }
    else if (hasHonor && hasTerminal && tiles.every(isTerminalOrHonor)) addYaku(yaku, '混老头', 2, 2, true);
    if (suitCount === 1 && hasHonor) addYaku(yaku, '混一色', 3, 2, true);
    if (suitCount === 1 && !hasHonor) addYaku(yaku, '清一色', 6, 5, true);
    var res = { yakuman: [], yaku: yaku, fu: 25, fuDetail: [{ label: '七对子', value: 25 }], isClosed: true, wait: 'tanki', groups: [], pair: -1 };
    return finalizeResult(res, options);
  }

  function evaluateKokushi(counts, options) {
    var pair = -1, seen = 0;
    for (var i = 0; i < 34; i++) {
      if (counts[i] === 0) continue;
      if (KOKUSHI.indexOf(i) < 0) return null;
      if (counts[i] === 2) { if (pair >= 0) return null; pair = i; }
      else if (counts[i] !== 1) return null;
      seen++;
    }
    if (seen !== 13 || pair < 0) return null;
    var name = options.winTile === pair ? '国士无双十三面' : '国士无双';
    var res = { yakuman: [name], yaku: [], fu: 0, fuDetail: [], isClosed: true, wait: 'tanki', groups: [], pair: pair };
    return finalizeResult(res, options);
  }

  function finalizeResult(res, options) {
    var isDealer = options.seatWind === 27;
    var yakuHan = res.yaku.reduce(function (s, y) { return s + y.han; }, 0);
    var yakumanCount = res.yakuman.length;
    var doraHan = Math.max(0, Number(options.dora) || 0) + (options.redCount || 0);
    var doraRows = [];
    if (doraHan > 0) {
      if (options.redCount > 0) doraRows.push({ name: '赤宝牌', han: options.redCount, dora: true });
      if (Number(options.dora) > 0) doraRows.push({ name: '宝牌', han: Number(options.dora), dora: true });
    }
    var noYaku = yakumanCount === 0 && res.yaku.length === 0;
    var totalHan = yakuHan + doraHan;
    var info = limitInfo(totalHan, res.fu, yakumanCount);
    var pay = paymentInfo(info.base, isDealer, options.method);
    return {
      valid: true,
      yakuman: res.yakuman,
      yaku: res.yaku,
      doraRows: doraRows,
      yakuHan: yakuHan,
      doraHan: doraHan,
      han: totalHan,
      fu: res.fu,
      fuDetail: res.fuDetail || [],
      limit: info.label,
      base: info.base,
      isDealer: isDealer,
      method: options.method,
      noYaku: noYaku,
      points: pay,
      wait: res.wait,
      groups: res.groups,
      pair: res.pair
    };
  }

  function isBetter(a, b) {
    if (!a) return false;
    if (!b) return true;
    if (a.noYaku !== b.noYaku) return !a.noYaku;
    if (a.noYaku) return false;
    if (a.points.total !== b.points.total) return a.points.total > b.points.total;
    if (a.han !== b.han) return a.han > b.han;
    return a.fu > b.fu;
  }

  function calculate(input) {
    var meldParsed = T.parseMelds(input.meldsText || '');
    if (meldParsed.error) return { error: meldParsed.error };
    var openMelds = meldParsed.melds;
    var tiles = (input.tiles || []).slice();
    if (!tiles.length) return { error: '请先输入手牌' };
    if (tiles.length + 3 * openMelds.length !== 14) {
      return { error: '手牌张数不对：副露 ' + openMelds.length + ' 组时，暗手（含和牌张）需要 ' + (14 - 3 * openMelds.length) + ' 张，现在有 ' + tiles.length + ' 张' };
    }
    var counts = T.countsOf(tiles);
    openMelds.forEach(function (m) {
      m.norm.forEach(function (n) { counts[n]++; });
    });
    for (var c = 0; c < 34; c++) {
      if (counts[c] > 4) return { error: T.tileName(c) + ' 超过 4 张' };
    }
    var concealedCounts = T.countsOf(tiles);
    var winTile = input.winTile;
    if (winTile == null || tiles.indexOf(winTile) < 0) {
      // The winning tile must be one of the concealed tiles (red and normal five are interchangeable for matching).
      winTile = tiles[tiles.length - 1];
    }
    var winNormal = T.normalOf(winTile);
    var redCount = 0;
    tiles.concat.apply(tiles, openMelds.map(function (m) { return m.tiles; })).forEach(function (t) { if (T.isRed(t)) redCount++; });
    var options = {
      method: input.method === 'tsumo' ? 'tsumo' : 'ron',
      seatWind: SEAT_WINDS[Number(input.seat) || 0],
      roundWind: ROUND_WINDS[Number(input.round) || 0],
      riichi: Number(input.riichi) || 0,
      ippatsu: !!input.ippatsu,
      rinshan: !!input.rinshan,
      chankan: !!input.chankan,
      haitei: !!input.haitei,
      houtei: !!input.houtei,
      tenhou: !!input.tenhou,
      dora: Math.max(0, Number(input.dora) || 0),
      redCount: redCount,
      winTile: winNormal
    };
    var best = null;
    var std = evaluateStandard(concealedCounts, openMelds, options);
    if (std && isBetter(std, best)) best = std;
    if (openMelds.length === 0) {
      var chii = evaluateChiitoitsu(concealedCounts, options);
      if (chii && isBetter(chii, best)) best = chii;
      var koku = evaluateKokushi(concealedCounts, options);
      if (koku && isBetter(koku, best)) best = koku;
    }
    if (!best) return { error: '手牌不能组成和牌形（4 面子 + 雀头 / 七对子 / 国士无双）' };
    return best;
  }

  global.MJScore = { calculate: calculate };
})(typeof window !== 'undefined' ? window : globalThis);
