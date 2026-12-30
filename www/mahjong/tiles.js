/* 雀谱牌面：自绘矢量立直麻将牌。全部牌面以 SVG <symbol> 精灵一次注入页面，各处用 <use> 引用同一份图形，
   任意尺寸都清晰；不依赖外部图片或字体文件。牌面编号：1m-9m / 1p-9p / 1s-9s / 1z-7z，赤五为 0m / 0p / 0s，牌背为 back。
   牌面按立直牌传统画法：万子数字与风牌用蓝色、萬与中用红色、發用绿色；筒子为实心色圆加细白环；
   索子为三节竹竿，8 索上 M 下 W，7 索中间一列为蓝色，1 索为孔雀。 */
(function (global) {
  'use strict';
  var BLUE = '#1d2f9c', RED = '#a8281e', GREEN = '#1e6b34', IVORY = '#fbf6e8';
  var CALLI = "'Kaiti SC','STKaiti','KaiTi','楷体','Noto Serif CJK SC','Source Han Serif SC','Songti SC','SimSun','Noto Serif SC',serif";
  var CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
  var HONORS = ['東', '南', '西', '北', '白', '發', '中'];
  var VIEWBOX = '0 0 60 80';
  var COLORS = { b: BLUE, r: RED, g: GREEN };

  function n(v) { return Math.round(v * 100) / 100; }

  // ---------- 牌面元素 ----------
  // 筒子：实心色圆 + 两道细白环。
  function dot(cx, cy, r, color) {
    return '<circle cx="' + n(cx) + '" cy="' + n(cy) + '" r="' + n(r) + '" fill="' + color + '"/>' +
      '<circle cx="' + n(cx) + '" cy="' + n(cy) + '" r="' + n(r * 0.7) + '" fill="none" stroke="' + IVORY + '" stroke-width="' + n(r * 0.1) + '"/>' +
      '<circle cx="' + n(cx) + '" cy="' + n(cy) + '" r="' + n(r * 0.36) + '" fill="none" stroke="' + IVORY + '" stroke-width="' + n(r * 0.09) + '"/>';
  }
  // 索子：竹竿 = 细竿 + 上、中、下三处竹节，中缝留白。
  function stick(cx, cy, h, w, color, angle) {
    var out = '<g' + (angle ? ' transform="rotate(' + n(angle) + ' ' + n(cx) + ' ' + n(cy) + ')"' : '') + '>';
    out += '<rect x="' + n(cx - w * 0.32) + '" y="' + n(cy - h * 0.42) + '" width="' + n(w * 0.64) + '" height="' + n(h * 0.84) + '" fill="' + color + '"/>';
    [-0.4, 0, 0.4].forEach(function (f) {
      out += '<ellipse cx="' + n(cx) + '" cy="' + n(cy + f * h) + '" rx="' + n(w * 0.5) + '" ry="' + n(h * (f ? 0.11 : 0.1)) + '" fill="' + color + '"/>';
    });
    out += '<rect x="' + n(cx - w * 0.05) + '" y="' + n(cy - h * 0.36) + '" width="' + n(w * 0.1) + '" height="' + n(h * 0.72) + '" fill="' + IVORY + '"/>';
    [-0.4, 0, 0.4].forEach(function (f) {
      out += '<ellipse cx="' + n(cx) + '" cy="' + n(cy + f * h) + '" rx="' + n(w * 0.3) + '" ry="' + n(h * 0.036) + '" fill="' + IVORY + '"/>';
    });
    return out + '</g>';
  }
  function glyph(ch, x, y, size, fill) {
    return '<text x="' + x + '" y="' + y + '" font-family="' + CALLI + '" font-weight="900" font-size="' + size + '" text-anchor="middle" dominant-baseline="central" fill="' + fill + '">' + ch + '</text>';
  }

  // ---------- 万子：上为蓝色数字，下为红色萬 ----------
  function man(rank, red) {
    return glyph(CN_NUM[rank - 1], 30, 20, 26, red ? RED : BLUE) + glyph('萬', 30, 49, 27, RED);
  }

  // ---------- 筒子 ----------
  var PINS = {
    2: [[30, 18, 10.5, 'g'], [30, 53, 10.5, 'b']],
    3: [[17, 15, 8.5, 'g'], [30, 36, 8.5, 'r'], [43, 57, 8.5, 'b']],
    4: [[19, 19, 9, 'b'], [41, 19, 9, 'g'], [19, 53, 9, 'g'], [41, 53, 9, 'b']],
    5: [[18, 16, 8, 'b'], [42, 16, 8, 'g'], [30, 36, 8, 'r'], [18, 56, 8, 'g'], [42, 56, 8, 'b']],
    6: [[19, 14, 7, 'g'], [41, 14, 7, 'g'], [19, 36, 7, 'r'], [41, 36, 7, 'r'], [19, 58, 7, 'r'], [41, 58, 7, 'r']],
    7: [[16, 14, 6.3, 'g'], [30, 22, 6.3, 'g'], [44, 30, 6.3, 'g'], [19, 46, 6.8, 'r'], [41, 46, 6.8, 'r'], [19, 61, 6.8, 'r'], [41, 61, 6.8, 'r']],
    8: [[19, 12, 6.3, 'b'], [41, 12, 6.3, 'b'], [19, 28, 6.3, 'b'], [41, 28, 6.3, 'b'], [19, 44, 6.3, 'b'], [41, 44, 6.3, 'b'], [19, 60, 6.3, 'b'], [41, 60, 6.3, 'b']],
    9: [[14, 14, 6.8, 'g'], [30, 14, 6.8, 'g'], [46, 14, 6.8, 'g'], [14, 36, 6.8, 'r'], [30, 36, 6.8, 'r'], [46, 36, 6.8, 'r'], [14, 58, 6.8, 'b'], [30, 58, 6.8, 'b'], [46, 58, 6.8, 'b']]
  };
  // 1 筒：蓝、绿、红三道色环，中心留白。
  function pinOne() {
    function ring(r, color) { return '<circle cx="30" cy="36" r="' + r + '" fill="' + color + '"/>'; }
    function line(r, width) { return '<circle cx="30" cy="36" r="' + r + '" fill="none" stroke="' + IVORY + '" stroke-width="' + width + '"/>'; }
    return ring(21, BLUE) + ring(18.3, IVORY) + ring(16.7, GREEN) + line(15.1, 0.7) + ring(13.4, IVORY) + ring(12, RED) + line(10.4, 0.6) + ring(8.4, IVORY);
  }
  function pin(rank, red) {
    if (rank === 1) return pinOne();
    return PINS[rank].map(function (d) { return dot(d[0], d[1], d[2], red ? RED : COLORS[d[3]]); }).join('');
  }

  // ---------- 索子 ----------
  var SOUS = {
    2: [[30, 18, 24, 11, 'g'], [30, 53, 24, 11, 'g']],
    3: [[30, 17, 21, 10, 'g'], [18, 53, 24, 10, 'g'], [42, 53, 24, 10, 'g']],
    4: [[18, 18, 24, 10, 'g'], [42, 18, 24, 10, 'g'], [18, 53, 24, 10, 'g'], [42, 53, 24, 10, 'g']],
    5: [[16, 18, 22, 9.5, 'g'], [44, 18, 22, 9.5, 'g'], [30, 36, 22, 9.5, 'r'], [16, 54, 22, 9.5, 'g'], [44, 54, 22, 9.5, 'g']],
    6: [[15, 18, 24, 8.6, 'g'], [30, 18, 24, 8.6, 'g'], [45, 18, 24, 8.6, 'g'], [15, 53, 24, 8.6, 'g'], [30, 53, 24, 8.6, 'g'], [45, 53, 24, 8.6, 'g']],
    7: [[30, 13, 17, 8, 'r'], [15, 36, 19, 8, 'g'], [30, 36, 19, 8, 'b'], [45, 36, 19, 8, 'g'], [15, 59, 19, 8, 'g'], [30, 59, 19, 8, 'b'], [45, 59, 19, 8, 'g']],
    9: [[15, 13, 18, 8, 'g'], [30, 13, 18, 8, 'r'], [45, 13, 18, 8, 'g'], [15, 36, 18, 8, 'g'], [30, 36, 18, 8, 'r'], [45, 36, 18, 8, 'g'], [15, 59, 18, 8, 'g'], [30, 59, 18, 8, 'r'], [45, 59, 18, 8, 'g']]
  };
  // 8 索：外侧两根直立，内侧两根斜放，上排合成 M、下排合成 W。
  var EIGHT_SOU = [
    [12.5, 21, 25, 10, 'g', 0], [47.5, 21, 25, 10, 'g', 0], [22, 21.5, 29.5, 9.5, 'g', 32.6], [38, 21.5, 29.5, 9.5, 'g', -32.6],
    [12.5, 55, 25, 10, 'g', 0], [47.5, 55, 25, 10, 'g', 0], [22, 54.5, 29.5, 9.5, 'g', -32.6], [38, 54.5, 29.5, 9.5, 'g', 32.6]
  ];
  // 1 索：孔雀（蓝尾屏带眼斑、绿身、红冠红脚），在 60×80 的牌面上按参考比例缩放后绘制。
  function peacock() {
    var eyes = [[22.3, 12.9], [33.1, 12.9], [20.5, 22.8], [27.7, 22.8], [34.9, 22.8], [16.9, 32.4], [24.1, 32.4], [31.3, 32.4], [38.5, 32.4], [20.5, 42], [27.7, 42], [34.9, 42]];
    var lobes = [[22.3, 9.6, 6.3], [33.1, 9.6, 6.3], [15.2, 19.5, 6.8], [40.2, 19.5, 6.8], [12.8, 31, 6.8], [42.6, 31, 6.8]];
    var out = '<g transform="translate(3 5) scale(.9 .8)">';
    out += '<ellipse cx="27.7" cy="27" rx="16.5" ry="18.5" fill="' + BLUE + '"/>';
    lobes.forEach(function (l) { out += '<circle cx="' + l[0] + '" cy="' + l[1] + '" r="' + l[2] + '" fill="' + BLUE + '"/>'; });
    eyes.forEach(function (e) { out += '<circle cx="' + e[0] + '" cy="' + e[1] + '" r="5.7" fill="' + BLUE + '"/>'; });
    out += '<path d="M15 31.5L2.6 33.6M14 37L2.2 37.9" stroke="' + BLUE + '" stroke-width="1.7" stroke-linecap="round" fill="none"/>';
    // 尾屏上的羽纹：从眼斑向外放射的细白线。
    eyes.forEach(function (e) {
      var dx = e[0] - 27.7, dy = e[1] - 33, len = Math.sqrt(dx * dx + dy * dy) || 1, ux = dx / len, uy = dy / len;
      [-0.55, 0, 0.55].forEach(function (a) {
        var c = Math.cos(a), s = Math.sin(a), rx = ux * c - uy * s, ry = ux * s + uy * c;
        out += '<path d="M' + n(e[0] + rx * 5) + ' ' + n(e[1] + ry * 5) + 'L' + n(e[0] + rx * 8.2) + ' ' + n(e[1] + ry * 8.2) + '" stroke="' + IVORY + '" stroke-width=".9" stroke-linecap="round"/>';
      });
    });
    eyes.forEach(function (e) {
      out += '<circle cx="' + e[0] + '" cy="' + e[1] + '" r="4.1" fill="' + IVORY + '"/><circle cx="' + e[0] + '" cy="' + e[1] + '" r="2.3" fill="' + RED + '"/>';
    });
    // 两侧带网纹的翅。
    out += '<path d="M20 43.5L1.8 64.6H16.6ZM33 41.4L54.6 37.9L54.3 64.6H38.4Z" fill="' + IVORY + '" stroke="' + GREEN + '" stroke-width="1.4" stroke-linejoin="round"/>';
    out += '<path d="M20 43.5L1.8 64.6H16.6ZM33 41.4L54.6 37.9L54.3 64.6H38.4Z" fill="url(#mj-net)"/>';
    out += '<path d="M54.6 37.9L57.4 36.4M54.6 42.2L57.8 41.6M54.5 46.6L57.9 46.9" stroke="' + GREEN + '" stroke-width="1.5" stroke-linecap="round" fill="none"/>';
    // 身体、头、冠、脚。
    out += '<path d="M21.4 44C19 50 13 58 14.6 64.1C14.9 65.4 16 65.5 17 65.5H37.4C39.4 65.5 39.5 63.5 38.3 62.2C33 56 30 50 28.6 44Z" fill="' + IVORY + '" stroke="' + GREEN + '" stroke-width="1.5" stroke-linejoin="round"/>';
    out += '<path d="M29.6 49.6C27 53 24 56 20.6 58.4" stroke="' + GREEN + '" stroke-width="1.3" stroke-linecap="round" fill="none"/>';
    out += '<path d="M22.8 65.5L23.5 76.4M33 65.5L33.4 76.4" stroke="' + RED + '" stroke-width="1.6" stroke-linecap="round" fill="none"/>';
    out += '<path d="M23.5 76.4L20.4 74.4M23.5 76.4L21.2 78M23.5 76.4L25.6 78.2M33.4 76.4L30.3 74.4M33.4 76.4L31.1 78M33.4 76.4L35.5 78.2" stroke="' + RED + '" stroke-width="1.5" stroke-linecap="round" fill="none"/>';
    out += '<path d="M18.6 44.4L15 41.8M18.4 46.2L14.2 45.8" stroke="' + RED + '" stroke-width="1.4" stroke-linecap="round" fill="none"/>';
    out += '<circle cx="24.4" cy="46.4" r="4.9" fill="' + IVORY + '" stroke="' + GREEN + '" stroke-width="1.5"/><circle cx="23.4" cy="46.6" r="1.25" fill="' + RED + '"/>';
    return out + '</g>';
  }
  function sou(rank, red) {
    if (rank === 1) return peacock();
    var list = rank === 8 ? EIGHT_SOU : SOUS[rank];
    return list.map(function (s) { return stick(s[0], s[1], s[2], s[3], red ? RED : COLORS[s[4]], s[5]); }).join('');
  }

  // ---------- 字牌 ----------
  function honor(index) {
    if (index === 4) {
      return '<rect x="12" y="11" width="36" height="50" rx="5" fill="none" stroke="' + BLUE + '" stroke-width="2.6"/>' +
        '<rect x="16.2" y="15.2" width="27.6" height="41.6" rx="2.6" fill="none" stroke="' + BLUE + '" stroke-width=".9" opacity=".65"/>';
    }
    return glyph(HONORS[index], 30, 36, index === 6 ? 43 : 40, index === 5 ? GREEN : index === 6 ? RED : BLUE);
  }

  // ---------- 牌体与精灵 ----------
  function defs() {
    function vgrad(id, stops) {
      return '<linearGradient id="' + id + '" x1="0" y1="0" x2="0" y2="80" gradientUnits="userSpaceOnUse">' +
        stops.map(function (s) { return '<stop offset="' + s[0] + '" stop-color="' + s[1] + '"' + (s[2] == null ? '' : ' stop-opacity="' + s[2] + '"') + '/>'; }).join('') + '</linearGradient>';
    }
    return '<defs>' +
      vgrad('mj-gi', [[0, '#f7f0df'], [0.55, '#f4ebd6'], [1, '#e6dabd']]) +
      vgrad('mj-gr', [[0, '#fbe4dd'], [0.55, '#f7d5cc'], [1, '#ecbcb0']]) +
      vgrad('mj-gb', [[0, '#2fb98b'], [0.6, '#178a66'], [1, '#0b5a44']]) +
      vgrad('mj-gv', [[0, '#8a6d3b', 0], [0.855, '#8a6d3b', 0], [0.875, '#8a6d3b', 0.2], [1, '#6e5529', 0.46]]) +
      vgrad('mj-ge', [[0, '#ffffff', 0.95], [0.5, '#ffffff', 0.35], [1, '#8a6d3b', 0.35]]) +
      '<linearGradient id="mj-gs" x1="0" y1="0" x2="0" y2="40" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffffff" stop-opacity=".6"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>' +
      '<pattern id="mj-net" width="4.2" height="4.2" patternUnits="userSpaceOnUse"><path d="M0 0L4.2 4.2M4.2 0L0 4.2" stroke="' + GREEN + '" stroke-width=".75"/></pattern>' +
      '</defs>';
  }
  function sheen() {
    return '<path d="M0 7.5A7.5 7.5 0 0 1 7.5 0h45A7.5 7.5 0 0 1 60 7.5V40H0Z" fill="url(#mj-gs)"/>';
  }
  function gloss() {
    return '<rect width="60" height="80" rx="7.5" fill="url(#mj-gv)"/>' +
      '<rect x=".6" y=".6" width="58.8" height="78.8" rx="6.9" fill="none" stroke="url(#mj-ge)" stroke-width="1.2"/>';
  }
  function base(red) {
    return '<rect width="60" height="80" rx="7.5" fill="url(#' + (red === null ? 'mj-gb' : red ? 'mj-gr' : 'mj-gi') + ')"/>' + sheen();
  }
  function symbol(id, art) {
    return '<symbol id="mj-' + id + '" viewBox="' + VIEWBOX + '">' + art + gloss() + '</symbol>';
  }
  function sprite() {
    var out = [];
    for (var r = 1; r <= 9; r++) {
      out.push(symbol(r + 'm', base(false) + man(r, false)));
      out.push(symbol(r + 'p', base(false) + pin(r, false)));
      out.push(symbol(r + 's', base(false) + sou(r, false)));
    }
    out.push(symbol('0m', base(true) + man(5, true)));
    out.push(symbol('0p', base(true) + pin(5, true)));
    out.push(symbol('0s', base(true) + sou(5, true)));
    for (var h = 0; h < 7; h++) out.push(symbol((h + 1) + 'z', base(false) + honor(h)));
    out.push(symbol('back', base(null) + '<rect x="6.5" y="6.5" width="47" height="67" rx="4" fill="none" stroke="#f3d28f" stroke-opacity=".5" stroke-width="1"/>'));
    return '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true" focusable="false">' + defs() + out.join('') + '</svg>';
  }

  function keyOf(id) {
    if (typeof id === 'string') return id;
    if (id >= 34) return '0' + 'mps'.charAt(id - 34);
    if (id >= 27) return (id - 26) + 'z';
    return ((id % 9) + 1) + (id < 9 ? 'm' : id < 18 ? 'p' : 's');
  }
  function face(id) {
    return '<svg class="mj-face" viewBox="' + VIEWBOX + '" aria-hidden="true" focusable="false"><use href="#mj-' + keyOf(id) + '"/></svg>';
  }
  function ensure() {
    if (typeof document === 'undefined' || document.getElementById('mj-sprite')) return;
    var host = document.createElement('div');
    host.innerHTML = sprite();
    var svg = host.firstChild;
    svg.setAttribute('id', 'mj-sprite');
    (document.body || document.documentElement).appendChild(svg);
  }
  // 把带 data-mj-tile="1m" 的占位元素换成真实牌面（首页手牌、座位牌等静态标记）。
  function hydrate(root) {
    if (typeof document === 'undefined') return;
    ensure();
    var list = (root || document).querySelectorAll('[data-mj-tile]');
    Array.prototype.forEach.call(list, function (el) {
      el.innerHTML = face(el.getAttribute('data-mj-tile'));
      el.removeAttribute('data-mj-tile');
    });
  }

  global.MJTiles = { sprite: sprite, face: face, keyOf: keyOf, ensure: ensure, hydrate: hydrate };
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { hydrate(); });
    else hydrate();
  }
})(typeof window !== 'undefined' ? window : globalThis);
