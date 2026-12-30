/* 雀谱主题切换：默认夜间模式，日间模式的选择保存在浏览器本地。 */
(function () {
  'use strict';
  var KEY = 'mjTheme';
  function isLight() { return document.documentElement.getAttribute('data-theme') === 'light'; }
  function render() {
    var light = isLight();
    Array.prototype.forEach.call(document.querySelectorAll('[data-theme-toggle]'), function (btn) {
      btn.innerHTML = light ? '<span class="theme-ico">☾</span><span class="theme-label">夜间</span>' : '<span class="theme-ico">☀</span><span class="theme-label">日间</span>';
      btn.setAttribute('aria-label', light ? '切换到夜间模式' : '切换到日间模式');
      btn.setAttribute('aria-pressed', light ? 'true' : 'false');
    });
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', light ? '#f4efe2' : '#06110e');
  }
  function apply(light) {
    if (light) document.documentElement.setAttribute('data-theme', 'light'); else document.documentElement.removeAttribute('data-theme');
    try { localStorage.setItem(KEY, light ? 'light' : 'dark'); } catch (e) {}
    render();
  }
  function init() {
    render();
    document.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-theme-toggle]') : null;
      if (btn) apply(!isLight());
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
