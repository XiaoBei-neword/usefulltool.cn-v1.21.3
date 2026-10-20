/* static/js/theme.js — 夜间模式：主题初始化 + 固定 ☀/🌙 切换按钮（各页 <head> 另有一段内联片段抢在样式前定色防闪）
   偏好存 localStorage('sz_theme')；未设置时跟随系统 prefers-color-scheme。只改配色，不碰任何计算逻辑。 */
'use strict';

(function () {
  var KEY = 'sz_theme';
  var root = document.documentElement;

  function sysDark() {
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function applied() { return root.dataset.theme === 'dark' ? 'dark' : 'light'; }
  function persist(v) { try { localStorage.setItem(KEY, v); } catch (e) { /* 隐私模式写不进就算了 */ } }
  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }

  function apply(v) {
    if (v === 'dark') root.dataset.theme = 'dark';
    else root.removeAttribute('data-theme');
    window.dispatchEvent(new Event('szthemechange')); // 画布重绘挂子（模拟器 ui.js 监听）
  }

  function toggle() {
    var next = applied() === 'dark' ? 'light' : 'dark';
    persist(next);
    apply(next);
    refreshLabel();
  }

  var btn = null;
  function refreshLabel() {
    if (!btn) return;
    var dark = applied() === 'dark';
    btn.textContent = dark ? '☀' : '🌙';
    btn.setAttribute('aria-label', dark ? '切换到日间模式' : '切换到夜间模式');
    btn.setAttribute('title', btn.getAttribute('aria-label'));
  }

  function ensureBtn() {
    var b = document.getElementById('sz-theme-toggle');
    if (!b) {
      b = document.createElement('button');
      b.id = 'sz-theme-toggle';
      b.type = 'button';
      b.className = 'sz-theme-toggle';
      document.body.appendChild(b);
    }
    btn = b;
    refreshLabel();
    if (!b._wired) { b.addEventListener('click', toggle); b._wired = true; }
  }

  function init() {
    // 首次（head 内联片段未定色时）：有存值用存值，否则按系统预置 data-theme
    if (!root.dataset.theme && !stored() && sysDark()) root.dataset.theme = 'dark';
    ensureBtn();
    // 跟随系统：仅在用户未显式覆盖（localStorage 为空）时响应系统切换
    if (window.matchMedia) {
      try {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function (e) {
          if (stored()) return;
          apply(e.matches ? 'dark' : 'light');
          refreshLabel();
        });
      } catch (err) { /* 老浏览器无 addEventListener，忽略 */ }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
