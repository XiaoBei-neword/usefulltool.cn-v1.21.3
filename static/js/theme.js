/* static/js/theme.js — 日/夜间模式切换（2026-12 重写）
 * 偏好存 localStorage('sz_theme')；未设置时跟随 prefers-color-scheme。
 * 宿主优先级：#sz-theme-host（侧栏账户菜单，带开关）> #toolbar（模拟器工具栏）> 右上角悬浮（登录页）。
 * 切换时派发 window 'szthemechange' 供模拟器画布重绘。
 */
'use strict';

(function () {
  var KEY = 'sz_theme';
  var root = document.documentElement;

  function sysDark() {
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function applied() { return root.dataset.theme === 'dark' ? 'dark' : 'light'; }
  function persist(v) { try { localStorage.setItem(KEY, v); } catch (e) {} }
  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }

  function apply(v) {
    if (v === 'dark') root.dataset.theme = 'dark';
    else root.removeAttribute('data-theme');
    window.dispatchEvent(new Event('szthemechange'));
  }

  function toggle() {
    var next = applied() === 'dark' ? 'light' : 'dark';
    persist(next);
    apply(next);
    refreshLabel();
  }

  var ICON_SUN = '<svg class="sz-theme-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
  var ICON_MOON = '<svg class="sz-theme-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

  var btn = null, iconEl = null, labelEl = null, inMenu = false;

  function refreshLabel() {
    var dark = applied() === 'dark';
    var aria = dark ? '切换到日间模式' : '切换到夜间模式';
    if (btn) {
      btn.setAttribute('aria-label', aria);
      btn.setAttribute('title', aria);
      btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
    }
    if (iconEl) {
      iconEl.innerHTML = dark ? ICON_SUN : ICON_MOON;
    }
    if (labelEl) {
      labelEl.textContent = inMenu ? '夜间模式' : (dark ? '日间' : '夜间');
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
    var menuHost = document.querySelector('#sz-theme-host');
    var barHost = document.querySelector('#toolbar');
    inMenu = !!menuHost;

    if (menuHost) {
      b.setAttribute('role', 'menuitemcheckbox');
      b.classList.remove('is-floating');
      if (b.parentNode !== menuHost) menuHost.appendChild(b);
    } else if (barHost) {
      b.classList.remove('is-floating');
      if (b.parentNode !== barHost) barHost.appendChild(b);
    } else {
      b.classList.add('is-floating');
      if (!b.parentNode) document.body.appendChild(b);
    }

    btn = b;
    if (!b.querySelector('.sz-theme-icon-wrap')) {
      iconEl = document.createElement('span');
      iconEl.className = 'sz-theme-icon-wrap';
      labelEl = document.createElement('span');
      labelEl.className = 'sz-theme-label';
      var sw = document.createElement('span');
      sw.className = 'sz-switch';
      sw.setAttribute('aria-hidden', 'true');
      b.appendChild(iconEl);
      b.appendChild(labelEl);
      b.appendChild(sw);
    } else {
      iconEl = b.querySelector('.sz-theme-icon-wrap');
      labelEl = b.querySelector('.sz-theme-label');
    }

    refreshLabel();
    if (!b._wired) {
      b.addEventListener('click', toggle);
      b._wired = true;
    }
  }

  function init() {
    if (!root.dataset.theme && !stored() && sysDark()) root.dataset.theme = 'dark';
    ensureBtn();
    if (window.matchMedia) {
      try {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function (e) {
          if (stored()) return;
          apply(e.matches ? 'dark' : 'light');
          refreshLabel();
        });
      } catch (err) {}
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
