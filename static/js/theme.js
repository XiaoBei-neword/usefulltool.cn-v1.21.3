/* static/js/theme.js — 夜间模式：主题初始化 + 玻璃拟态切换按钮（各页 <head> 另有一段内联片段抢在样式前定色防闪）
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

  var ICON_SUN = '<svg class="sz-theme-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
  var ICON_MOON = '<svg class="sz-theme-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

  var btn = null;
  var iconEl = null;
  var labelEl = null;

  function refreshLabel() {
    var dark = applied() === 'dark';
    var aria = dark ? '切换到日间模式' : '切换到夜间模式';
    if (btn) {
      btn.setAttribute('aria-label', aria);
      btn.setAttribute('title', aria);
    }
    if (iconEl) {
      iconEl.innerHTML = dark ? ICON_SUN : ICON_MOON;
      iconEl.classList.toggle('is-dark', dark);
    }
    if (labelEl) {
      labelEl.textContent = dark ? '日间' : '夜间';
    }
  }

  function ensureBtn() {
    var b = document.getElementById('sz-theme-toggle');
    if (!b) {
      b = document.createElement('button');
      b.id = 'sz-theme-toggle';
      b.type = 'button';
      b.className = 'sz-theme-toggle';
    }
    // 右上角已经有别的控件：内页是「当前用户 / 退出」那一簇，模拟器是 #toolbar 末尾的
    // 按钮组。再悬浮一个 fixed 胶囊就会压上去（胶囊从 40px 圆变宽胶囊后必现）。
    // 所以有宿主时把按钮并进那一簇交给 flex 排间距——flex 流里两个兄弟不可能重叠；
    // 只有登录页这类既无页头簇又无工具栏的页面才退回 fixed 悬浮。
    // 2026-10-25：内页改成左侧栏后，昼夜键固定在侧栏底部独立成行（#sz-theme-host），
    // 与用户/退出分开；不要再回到「和头像粘一簇」的老样子。
    var host = null, hosts = ['#sz-theme-host', '.site-header .logout-form', '#toolbar'];
    for (var i = 0; i < hosts.length && !host; i++) {
      host = document.querySelector(hosts[i]);
    }
    if (host) {
      if (b.parentNode !== host) host.appendChild(b);
      b.classList.add('is-inline');
    } else {
      b.classList.remove('is-inline');
      if (!b.parentNode) document.body.appendChild(b);
    }
    btn = b;
    if (!b.querySelector('.sz-theme-icon-wrap')) {
      iconEl = document.createElement('span');
      iconEl.className = 'sz-theme-icon-wrap';
      labelEl = document.createElement('span');
      labelEl.className = 'sz-theme-label';
      b.appendChild(iconEl);
      b.appendChild(labelEl);
    } else {
      iconEl = b.querySelector('.sz-theme-icon-wrap');
      labelEl = b.querySelector('.sz-theme-label');
    }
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
