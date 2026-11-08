/* static/js/theme-page.js — 主题页交互：选一套皮肤 → 存偏好并立刻全站生效
 * 读写的真源在 static/js/skin.js（localStorage('sz_skin') + html[data-skin]），这里只管界面。
 * 玻璃档另挂一支透明度滑块：默认值不写死在 JS 里，而是回读 CSS 的 --gl-a，
 * 这样浅档 .44 / 夜档 .50 各自跟着样式表走，样式改了界面不用跟着改。 */
'use strict';

(function () {
  var grid = document.getElementById('tp-grid');
  var reset = document.getElementById('tp-reset');
  var tune = document.getElementById('tp-tune');
  var slider = document.getElementById('tp-alpha');
  var valOut = document.getElementById('tp-alpha-val');
  var alphaReset = document.getElementById('tp-alpha-reset');
  if (!grid || !window.szSkin) return;

  var cards = Array.prototype.slice.call(grid.querySelectorAll('.tp-card'));
  var root = document.documentElement;

  // CSS 里的默认档（没存过偏好时 --gl-a 就是样式表给的值）；读不到就退回浅档的值
  function cssAlpha() {
    var v = parseFloat(getComputedStyle(root).getPropertyValue('--gl-a'));
    return (v >= 0.2 && v <= 0.8) ? v : 0.44;
  }

  function shownAlpha() {
    var v = window.szSkin.getAlpha();
    return v === null ? cssAlpha() : v;
  }

  function paintAlpha() {
    if (!slider) return;
    var pct = Math.round(shownAlpha() * 100);
    slider.value = String(pct);
    valOut.textContent = pct + '%';
    // 已经是默认档时不该给一颗按了没反应的按钮
    alphaReset.disabled = window.szSkin.getAlpha() === null;
  }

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
    if (tune) tune.hidden = cur !== 'glass';   // 另外两套没有透明度这个维度，摆着空转只会误导
    paintAlpha();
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

  if (slider) {
    // input 而不是 change：拖的过程中就该看到卡片变透，这才是「直接操纵」
    slider.addEventListener('input', function () {
      window.szSkin.setAlpha(slider.value / 100);
      valOut.textContent = slider.value + '%';
      alphaReset.disabled = window.szSkin.getAlpha() === null;
    });
  }

  if (alphaReset) {
    alphaReset.addEventListener('click', function () {
      window.szSkin.clearAlpha();
      paintAlpha();
    });
  }

  // 昼夜切换会换掉默认档（浅 .44 / 夜 .50）；没存过偏好时滑块要跟着重读
  window.addEventListener('szthemechange', paintAlpha);

  paint();
})();
