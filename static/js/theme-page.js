/* static/js/theme-page.js — 主题页交互：选一套皮肤 → 存偏好并立刻全站生效
 * 读写的真源在 static/js/skin.js（localStorage('sz_skin') + html[data-skin]），这里只管界面。 */
'use strict';

(function () {
  var grid = document.getElementById('tp-grid');
  var reset = document.getElementById('tp-reset');
  if (!grid || !window.szSkin) return;

  var cards = Array.prototype.slice.call(grid.querySelectorAll('.tp-card'));

  function paint() {
    var cur = window.szSkin.get();
    cards.forEach(function (c, i) {
      var on = c.getAttribute('data-skin-value') === cur;
      c.setAttribute('aria-checked', on ? 'true' : 'false');
      // roving tabindex：整组只留一个 Tab 停靠点。没选皮肤（默认态）时让第一张卡可聚焦，
      // 否则整组 tabIndex 全 -1，键盘用户就进不来了。
      c.tabIndex = (on || (!cur && i === 0)) ? 0 : -1;
    });
    if (reset) reset.disabled = !cur;   // 已经是默认态就别留一颗按了没反应的按钮
  }

  function pick(v) {
    window.szSkin.set(v);
    paint();
  }

  cards.forEach(function (c, i) {
    c.addEventListener('click', function () { pick(c.getAttribute('data-skin-value')); });
    // radiogroup 的键盘约定：方向键在组内移动并直接选中（不是只移焦点），Enter/Space 走 button 原生 click
    c.addEventListener('keydown', function (e) {
      var d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      var next = cards[(i + d + cards.length) % cards.length];
      next.focus();
      pick(next.getAttribute('data-skin-value'));
    });
  });

  if (reset) {
    reset.addEventListener('click', function () {
      window.szSkin.clear();
      paint();
    });
  }

  paint();
})();
