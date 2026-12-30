/* 雀谱牌面：自绘矢量麻将牌。全部牌面以 SVG <symbol> 精灵一次注入页面，各处用 <use> 引用同一份图形，
   任意尺寸都清晰；不依赖外部图片或字体文件。牌面编号：1m-9m / 1p-9p / 1s-9s / 1z-7z，赤五为 0m / 0p / 0s，牌背为 back。 */
(function (global) {
  'use strict';
  var INK = '#1b2433', RED = '#b3261e', GREEN = '#1c7a3e', BLUE = '#1d4e89', IVORY = '#fbf6e8', GOLD = '#c98a1b';
  var CALLI = "'Kaiti SC','STKaiti','KaiTi','楷体','Noto Serif CJK SC','Source Han Serif SC','Songti SC','SimSun','Noto Serif SC',serif";
  var CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
  var HONORS = ['東', '南', '西', '北', '白', '發', '中'];
  var VIEWBOX = '0 0 60 80';
  var COLORS = { b: BLUE, r: RED, g: GREEN };

  function n(v) { return Math.round(v * 100) / 100; }

  // ---------- 牌面元素 ----------
  function dot(cx, cy, r, color) {
    return '<circle cx="' + n(cx) + '" cy="' + n(cy) + '" r="' + n(r) + '" fill="' + color + '"/>' +
      '<circle cx="' + n(cx) + '" cy="' + n(cy) + '" r="' + n(r * 0.64) + '" fill="' + IVORY + '"/>' +
      '<circle cx="' + n(cx) + '" cy="' + n(cy) + '" r="' + n(r * 0.4) + '" fill="' + color + '"/>';
  }
  function stick(cx, cy, h, w, color) {
    var x = cx - w / 2, y = cy - h / 2;
    return '<rect x="' + n(x) + '" y="' + n(y) + '" width="' + n(w) + '" height="' + n(h) + '" rx="' + n(w / 2) + '" fill="' + color + '"/>' +
      '<path d="M' + n(x) + ' ' + n(cy - h / 6) + 'H' + n(x + w) + 'M' + n(x) + ' ' + n(cy + h / 6) + 'H' + n(x + w) + '" stroke="' + IVORY + '" stroke-width="1.3"/>' +
      '<rect x="' + n(x + w * 0.2) + '" y="' + n(y + 2) + '" width="' + n(w * 0.2) + '" height="' + n(h - 4) + '" rx="' + n(w * 0.1) + '" fill="#fff" opacity=".3"/>';
  }
  function glyph(ch, x, y, size, fill) {
    return '<text x="' + x + '" y="' + y + '" font-family="' + CALLI + '" font-weight="900" font-size="' + size + '" text-anchor="middle" dominant-baseline="central" fill="' + fill + '">' + ch + '</text>';
  }

  // ---------- 万子 ----------
  function man(rank, red) {
    return glyph(CN_NUM[rank - 1], 30, 20, 26, red ? RED : INK) + glyph('萬', 30, 49, 27, RED);
  }

  // ---------- 筒子 ----------
  var PINS = {
    2: [[30, 18, 10.5, 'b'], [30, 53, 10.5, 'g']],
    3: [[17, 15, 8.5, 'b'], [30, 36, 8.5, 'r'], [43, 57, 8.5, 'g']],
    4: [[19, 19, 9, 'b'], [41, 19, 9, 'g'], [19, 53, 9, 'g'], [41, 53, 9, 'b']],
    5: [[18, 16, 8, 'b'], [42, 16, 8, 'g'], [30, 36, 8, 'r'], [18, 56, 8, 'g'], [42, 56, 8, 'b']],
    6: [[19, 14, 7, 'g'], [41, 14, 7, 'g'], [19, 36, 7, 'r'], [41, 36, 7, 'r'], [19, 58, 7, 'r'], [41, 58, 7, 'r']],
    7: [[16, 14, 6.3, 'g'], [30, 22, 6.3, 'g'], [44, 30, 6.3, 'g'], [19, 46, 6.8, 'r'], [41, 46, 6.8, 'r'], [19, 61, 6.8, 'r'], [41, 61, 6.8, 'r']],
    8: [[19, 12, 6.3, 'b'], [41, 12, 6.3, 'b'], [19, 28, 6.3, 'b'], [41, 28, 6.3, 'b'], [19, 44, 6.3, 'b'], [41, 44, 6.3, 'b'], [19, 60, 6.3, 'b'], [41, 60, 6.3, 'b']],
    9: [[14, 14, 6.8, 'b'], [30, 14, 6.8, 'b'], [46, 14, 6.8, 'b'], [14, 36, 6.8, 'r'], [30, 36, 6.8, 'r'], [46, 36, 6.8, 'r'], [14, 58, 6.8, 'g'], [30, 58, 6.8, 'g'], [46, 58, 6.8, 'g']]
  };
  function pin(rank, red) {
    if (rank === 1) {
      var c1 = BLUE, c2 = RED;
      return '<circle cx="30" cy="36" r="21" fill="' + c1 + '"/>' +
        '<circle cx="30" cy="36" r="17.4" fill="' + IVORY + '"/>' +
        '<circle cx="30" cy="36" r="15.2" fill="' + c2 + '"/>' +
        '<circle cx="30" cy="36" r="10.4" fill="' + IVORY + '"/>' +
        '<circle cx="30" cy="36" r="8.4" fill="' + c1 + '"/>' +
        '<circle cx="30" cy="36" r="3.4" fill="' + IVORY + '"/>' +
        '<circle cx="30" cy="36" r="1.7" fill="' + c2 + '"/>';
    }
    return PINS[rank].map(function (d) { return dot(d[0], d[1], d[2], red ? RED : COLORS[d[3]]); }).join('');
  }

  // ---------- 索子 ----------
  var SOUS = {
    2: [[30, 18, 24, 8, 'g'], [30, 53, 24, 8, 'g']],
    3: [[30, 17, 21, 7.5, 'g'], [18, 53, 24, 7.5, 'g'], [42, 53, 24, 7.5, 'g']],
    4: [[18, 18, 24, 7.5, 'g'], [42, 18, 24, 7.5, 'g'], [18, 53, 24, 7.5, 'g'], [42, 53, 24, 7.5, 'g']],
    5: [[16, 18, 22, 7, 'g'], [44, 18, 22, 7, 'g'], [30, 36, 22, 7, 'r'], [16, 54, 22, 7, 'g'], [44, 54, 22, 7, 'g']],
    6: [[15, 18, 24, 6.5, 'g'], [30, 18, 24, 6.5, 'g'], [45, 18, 24, 6.5, 'g'], [15, 53, 24, 6.5, 'g'], [30, 53, 24, 6.5, 'g'], [45, 53, 24, 6.5, 'g']],
    7: [[30, 13, 17, 6, 'r'], [15, 36, 19, 6, 'g'], [30, 36, 19, 6, 'g'], [45, 36, 19, 6, 'g'], [15, 59, 19, 6, 'g'], [30, 59, 19, 6, 'g'], [45, 59, 19, 6, 'g']],
    8: [[12, 18, 24, 5.2, 'g'], [24, 18, 24, 5.2, 'g'], [36, 18, 24, 5.2, 'g'], [48, 18, 24, 5.2, 'g'], [12, 53, 24, 5.2, 'g'], [24, 53, 24, 5.2, 'g'], [36, 53, 24, 5.2, 'g'], [48, 53, 24, 5.2, 'g']],
    9: [[15, 13, 18, 6, 'g'], [30, 13, 18, 6, 'r'], [45, 13, 18, 6, 'g'], [15, 36, 18, 6, 'g'], [30, 36, 18, 6, 'r'], [45, 36, 18, 6, 'g'], [15, 59, 18, 6, 'g'], [30, 59, 18, 6, 'r'], [45, 59, 18, 6, 'g']]
  };
  function bird(red) {
    var g = red ? RED : GREEN, g2 = red ? '#d9544a' : '#2f9c57', g3 = red ? '#8e2119' : '#145c2e';
    return '<path d="M35 30C45 32 51 44 48 63" stroke="' + g + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      '<path d="M34 33C42 40 44 52 40 65" stroke="' + g + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      '<path d="M32 35C36 44 35 55 31 64" stroke="' + g2 + '" stroke-width="2.6" fill="none" stroke-linecap="round"/>' +
      '<circle cx="48" cy="63" r="2.7" fill="' + (red ? IVORY : RED) + '"/><circle cx="40" cy="65" r="2.7" fill="' + (red ? IVORY : BLUE) + '"/><circle cx="31" cy="64" r="2.4" fill="' + (red ? IVORY : RED) + '"/>' +
      '<path d="M25 42L23.5 51M29 42.5L30 51" stroke="' + GOLD + '" stroke-width="1.7" stroke-linecap="round"/>' +
      '<path d="M12 52.5H48" stroke="' + g3 + '" stroke-width="3.2" stroke-linecap="round"/>' +
      '<path d="M20 51V54M31 51V54M42 51V54" stroke="' + IVORY + '" stroke-width="1.1"/>' +
      '<ellipse cx="27" cy="31" rx="9" ry="12.5" transform="rotate(-28 27 31)" fill="' + g + '"/>' +
      '<path d="M25 22C35 23 41 33 37 46C31 42 26 34 25 22Z" fill="' + g3 + '"/>' +
      '<path d="M28 27C33 29 36 35 35 42" stroke="' + g2 + '" stroke-width="1.2" fill="none" stroke-linecap="round"/>' +
      '<path d="M18.5 13L26 25L20.5 30L15.5 20Z" fill="' + g + '"/>' +
      '<circle cx="19.5" cy="14.5" r="6" fill="' + g + '"/>' +
      '<path d="M22 9L24 5.5M24.5 10L28 7.5" stroke="' + g + '" stroke-width="1.5" stroke-linecap="round"/>' +
      '<path d="M14 12.8L8 15L14.2 17.4Z" fill="' + GOLD + '"/>' +
      '<circle cx="18.6" cy="13.6" r="1.8" fill="#fff"/><circle cx="18.3" cy="13.8" r=".9" fill="' + INK + '"/>';
  }
  function sou(rank, red) {
    if (rank === 1) return bird(red);
    return SOUS[rank].map(function (s) { return stick(s[0], s[1], s[2], s[3], red ? RED : COLORS[s[4]]); }).join('');
  }

  // ---------- 字牌 ----------
  function honor(index) {
    if (index === 4) {
      return '<rect x="12" y="11" width="36" height="50" rx="5" fill="none" stroke="' + BLUE + '" stroke-width="2.6"/>' +
        '<rect x="16.2" y="15.2" width="27.6" height="41.6" rx="2.6" fill="none" stroke="' + BLUE + '" stroke-width=".9" opacity=".65"/>';
    }
    return glyph(HONORS[index], 30, 36, index === 6 ? 43 : 40, index === 5 ? GREEN : index === 6 ? RED : INK);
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
      '</defs>';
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
  function sheen() {
    return '<path d="M0 7.5A7.5 7.5 0 0 1 7.5 0h45A7.5 7.5 0 0 1 60 7.5V40H0Z" fill="url(#mj-gs)"/>';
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
