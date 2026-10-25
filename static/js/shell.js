/* static/js/shell.js — 全站外壳的交互：窄屏导航抽屉 + 主页提问卡的预填。
   抽屉只是 class 开关；没这段脚本时侧栏在窄屏仍然可通过原位置读（仅不可开合）。 */
'use strict';

(function () {
  function initDrawer() {
    var btn = document.getElementById('shell-menu');
    var side = document.getElementById('shell-side');
    var scrim = document.getElementById('shell-scrim');
    if (!btn || !side || !scrim) return;

    function setOpen(open) {
      document.body.classList.toggle('is-nav-open', open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      scrim.hidden = !open;
      if (open) {
        var first = side.querySelector('.shell-brand');
        if (first) first.focus();
      } else if (document.activeElement && side.contains(document.activeElement)) {
        btn.focus();
      }
    }

    btn.addEventListener('click', function () {
      setOpen(!document.body.classList.contains('is-nav-open'));
    });
    scrim.addEventListener('click', function () { setOpen(false); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') setOpen(false);
    });
    side.addEventListener('click', function (e) {
      if (e.target.closest('a')) setOpen(false);
    });
    window.addEventListener('resize', function () {
      if (window.innerWidth >= 1024) setOpen(false);
    });
  }

  function initAsk() {
    var form = document.getElementById('home-ask');
    var ta = document.getElementById('home-ask-text');
    if (!form || !ta) return;

    function grow() {
      ta.style.height = 'auto';
      ta.style.height = Math.min(ta.scrollHeight, 180) + 'px';
    }
    ta.addEventListener('input', grow);
    grow();

    form.addEventListener('submit', function () {
      var text = ta.value.trim();
      if (text) {
        try { sessionStorage.setItem('sz_ask_text', text); } catch (e) { /* 隐私模式：不预填也能手动贴 */ }
      }
    });
  }

  function init() { initDrawer(); initAsk(); }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
