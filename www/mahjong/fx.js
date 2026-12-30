/* 雀谱视觉特效：背景漂牌、指针光晕、聚光卡片、3D 倾斜、滚动揭示、数字滚动、庆祝飞牌。
   纯展示层：任何一项初始化失败都只是少一个动效，不影响页面功能。 */
(function () {
  'use strict';
  var root = document.documentElement;
  function mq(query) { try { return window.matchMedia(query).matches; } catch (e) { return false; } }
  var reduce = mq('(prefers-reduced-motion: reduce)'), fine = mq('(pointer: fine)');
  var FX = { reduce: reduce };

  FX.format = function (value, kind) {
    var n = Math.round(value * 10) / 10;
    if (kind === 'pt') return ((n > 0 ? '+' : '') + n.toFixed(1)).replace('-', '−');
    if (kind === 'pct') return n.toFixed(1) + '%';
    if (kind === 'rank') return n.toFixed(2);
    return Math.round(value).toLocaleString('zh-CN');
  };

  // 数字从 0 滚动到目标值；data-count 为数值，data-fmt 决定格式（pt / pct / rank / 整数）。
  FX.countUp = function (scope, stagger) {
    var nodes = (scope || document).querySelectorAll('[data-count]:not([data-counted])');
    Array.prototype.forEach.call(nodes, function (node, index) {
      var target = Number(node.getAttribute('data-count'));
      if (!isFinite(target)) return;
      node.setAttribute('data-counted', '1');
      var kind = node.getAttribute('data-fmt') || 'int';
      if (reduce) { node.textContent = FX.format(target, kind); return; }
      var delay = (stagger || 0) * index, duration = 900 + Math.min(700, Math.abs(target) * 5), start = 0;
      node.classList.add('counting');
      function step(now) {
        if (!start) start = now;
        var t = Math.max(0, Math.min(1, (now - start - delay) / duration)), eased = 1 - Math.pow(1 - t, 3);
        node.textContent = FX.format(target * eased, kind);
        if (t < 1) requestAnimationFrame(step); else { node.textContent = FX.format(target, kind); node.classList.remove('counting'); }
      }
      requestAnimationFrame(step);
    });
  };

  // 滚动到视口时揭示；--i 控制同一批元素的错峰顺序。
  FX.reveal = function (scope) {
    var nodes = (scope || document).querySelectorAll('[data-reveal]:not([data-revealed])');
    if (!nodes.length) return;
    if (reduce || !('IntersectionObserver' in window)) {
      Array.prototype.forEach.call(nodes, function (node) { node.setAttribute('data-revealed', '1'); node.classList.add('in'); });
      return;
    }
    Array.prototype.forEach.call(nodes, function (node) {
      if (node._fxObserver) { node._fxObserver.observe(node); return; }
      var observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          node.classList.add('in'); node.setAttribute('data-revealed', '1'); observer.disconnect(); node._fxObserver = null;
        });
      }, { threshold: 0, rootMargin: '0px 0px -40px 0px' });
      node._fxObserver = observer; observer.observe(node);
    });
  };

  // 成功时从 (x, y) 飞出一圈小麻将牌。
  FX.burst = function (x, y) {
    var host = document.getElementById('fxBurst');
    if (reduce || !host) return;
    var glyphs = ['中', '發', '白', '東', '南', '西', '北', '一', '九', '五', '萬', '筒'];
    for (var i = 0; i < 26; i++) {
      var el = document.createElement('span'), angle = (Math.PI * 2 * i) / 26 + (Math.random() - .5) * .4, dist = 110 + Math.random() * 230;
      el.className = 'fx-particle';
      if (window.MJTiles) el.innerHTML = window.MJTiles.face(i % 6 === 5 ? 'back' : Math.floor(Math.random() * 34));
      else el.textContent = glyphs[i % glyphs.length];
      el.style.left = x + 'px'; el.style.top = y + 'px';
      el.style.setProperty('--tx', Math.cos(angle) * dist + 'px');
      el.style.setProperty('--ty', Math.sin(angle) * dist - 70 + 'px');
      el.style.setProperty('--rot', Math.round(Math.random() * 720 - 360) + 'deg');
      el.style.setProperty('--dur', Math.round(950 + Math.random() * 650) + 'ms');
      host.appendChild(el);
      (function (node) { setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 1750); })(el);
    }
  };

  function initReveal() {
    root.classList.add('fx-ready');
    FX.reveal(document);
  }

  function initPointer() {
    if (!fine) return;
    var glow = document.getElementById('fxGlow'), pending = false, px = 0, py = 0;
    document.addEventListener('pointermove', function (event) {
      px = event.clientX; py = event.clientY;
      var card = event.target && event.target.closest ? event.target.closest('.spot') : null;
      if (card) { var rect = card.getBoundingClientRect(); card.style.setProperty('--mx', Math.round(px - rect.left) + 'px'); card.style.setProperty('--my', Math.round(py - rect.top) + 'px'); }
      if (pending) return;
      pending = true;
      requestAnimationFrame(function () {
        pending = false;
        if (glow) { glow.classList.add('on'); glow.style.transform = 'translate3d(' + px + 'px,' + py + 'px,0)'; }
      });
    }, { passive: true });
    document.addEventListener('pointerleave', function () { if (glow) glow.classList.remove('on'); });
  }

  function initTilt() {
    if (!fine || reduce) return;
    var stage = document.querySelector('.hero-visual'), card = document.querySelector('[data-tilt]');
    if (!stage || !card) return;
    stage.addEventListener('pointermove', function (event) {
      var rect = stage.getBoundingClientRect(), x = (event.clientX - rect.left) / rect.width - .5, y = (event.clientY - rect.top) / rect.height - .5;
      card.style.transform = 'rotateY(' + (x * 16).toFixed(2) + 'deg) rotateX(' + (-y * 12).toFixed(2) + 'deg)';
    });
    stage.addEventListener('pointerleave', function () { card.style.transform = ''; });
  }

  function initBackdrop() {
    var canvas = document.getElementById('fxCanvas');
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    var FONT = '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif';
    var GLYPHS = ['東', '南', '西', '北', '中', '發', '白', '一', '九', '萬'];
    var w = 0, h = 0, tiles = [], dots = [], pointer = { x: .5, y: .5, tx: .5, ty: .5 }, resizeQueued = false;
    function rand(a, b) { return a + Math.random() * (b - a); }
    function resize() {
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var tileCount = Math.max(9, Math.min(22, Math.round(w / 85))), dotCount = Math.max(20, Math.min(70, Math.round(w / 26)));
      tiles = []; dots = [];
      for (var i = 0; i < tileCount; i++) {
        var big = i % 3 === 0;
        tiles.push({ x: rand(0, w), y: rand(0, h), s: big ? rand(46, 92) : rand(16, 34), vx: rand(-.12, .12), vy: -rand(.1, .34), r: rand(0, Math.PI * 2), vr: rand(-.003, .003), a: big ? rand(.05, .1) : rand(.05, .11), depth: rand(.25, 1), gold: i % 2 === 0, glyph: big ? GLYPHS[i % GLYPHS.length] : '' });
      }
      for (var j = 0; j < dotCount; j++) dots.push({ x: rand(0, w), y: rand(0, h), r: rand(.6, 1.9), a: rand(.15, .55), tw: rand(.0006, .002), ph: rand(0, 6.283), vy: -rand(.05, .2), depth: rand(.2, 1), gold: j % 3 === 0 });
    }
    function roundRect(x, y, width, height, radius) {
      if (ctx.roundRect) { ctx.roundRect(x, y, width, height, radius); return; }
      ctx.moveTo(x + radius, y); ctx.arcTo(x + width, y, x + width, y + height, radius); ctx.arcTo(x + width, y + height, x, y + height, radius);
      ctx.arcTo(x, y + height, x, y, radius); ctx.arcTo(x, y, x + width, y, radius); ctx.closePath();
    }
    function draw(now) {
      var light = document.documentElement.getAttribute('data-theme') === 'light';
      var col = light ? { fill: 'rgba(40,60,50,.05)', lineGold: 'rgba(154,106,26,.4)', lineJade: 'rgba(15,122,90,.35)', glyphGold: 'rgba(154,106,26,.8)', glyphJade: 'rgba(15,122,90,.8)', dotGold: 'rgba(170,120,35,.6)', dotJade: 'rgba(15,122,90,.6)' } : { fill: 'rgba(255,255,255,.04)', lineGold: 'rgba(243,210,143,.55)', lineJade: 'rgba(69,224,163,.5)', glyphGold: 'rgba(243,210,143,.95)', glyphJade: 'rgba(150,240,208,.95)', dotGold: 'rgba(243,210,143,.9)', dotJade: 'rgba(69,224,163,.9)' };
      pointer.x += (pointer.tx - pointer.x) * .05; pointer.y += (pointer.ty - pointer.y) * .05;
      var ox = (.5 - pointer.x) * 46, oy = (.5 - pointer.y) * 46;
      ctx.clearRect(0, 0, w, h);
      tiles.forEach(function (t) {
        if (!reduce) { t.x += t.vx; t.y += t.vy; t.r += t.vr; }
        var margin = t.s;
        if (t.y < -margin) { t.y = h + margin; t.x = rand(0, w); } else if (t.y > h + margin) t.y = -margin;
        if (t.x < -margin) t.x = w + margin; else if (t.x > w + margin) t.x = -margin;
        var x = t.x + ox * t.depth, y = t.y + oy * t.depth, tw = t.s, th = t.s * 1.32;
        ctx.save(); ctx.translate(x, y); ctx.rotate(t.r); ctx.globalAlpha = t.a;
        ctx.beginPath(); roundRect(-tw / 2, -th / 2, tw, th, t.s * .2);
        ctx.fillStyle = col.fill; ctx.fill();
        ctx.lineWidth = 1; ctx.strokeStyle = t.gold ? col.lineGold : col.lineJade; ctx.stroke();
        if (t.glyph) {
          ctx.globalAlpha = Math.min(1, t.a * 1.5); ctx.fillStyle = t.gold ? col.glyphGold : col.glyphJade;
          ctx.font = '900 ' + Math.round(t.s * .6) + 'px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(t.glyph, 0, 1);
        }
        ctx.restore();
      });
      dots.forEach(function (d) {
        if (!reduce) d.y += d.vy;
        if (d.y < -4) { d.y = h + 4; d.x = rand(0, w); }
        ctx.globalAlpha = reduce ? d.a * .6 : d.a * (.45 + .55 * Math.sin(now * d.tw + d.ph));
        ctx.fillStyle = d.gold ? col.dotGold : col.dotJade;
        ctx.beginPath(); ctx.arc(d.x + ox * d.depth * .6, d.y + oy * d.depth * .6, d.r, 0, 6.2832); ctx.fill();
      });
      ctx.globalAlpha = 1;
    }
    function frame(now) {
      if (document.hidden) { requestAnimationFrame(frame); return; }
      if (resizeQueued) { resizeQueued = false; resize(); }
      draw(now);
      requestAnimationFrame(frame);
    }
    resize(); draw(0);
    window.addEventListener('resize', function () { resizeQueued = true; });
    if (fine) window.addEventListener('pointermove', function (event) { pointer.tx = event.clientX / Math.max(1, w); pointer.ty = event.clientY / Math.max(1, h); }, { passive: true });
    if (!reduce) requestAnimationFrame(frame);
  }

  function start() {
    try { initReveal(); } catch (e) { root.classList.remove('fx-ready'); }
    try { initPointer(); } catch (e) {}
    try { initTilt(); } catch (e) {}
    try { initBackdrop(); } catch (e) {}
  }
  window.MahjongFX = FX;
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
