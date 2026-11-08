/* static/js/skin.js — UI 皮肤读写（偏好存 localStorage('sz_skin')，与昼夜的 sz_theme 正交）
 * 真源在 static/css/skin.css：html[data-skin="neu|claude|glass"]；未设置=站点默认样式。
 * 首帧不闪由 base.html / login.html 的 <head> 内联片段负责（早于样式执行），这里只管改与读。 */
'use strict';

(function () {
  var KEY = 'sz_skin';
  var root = document.documentElement;
  var SKINS = ['neu', 'claude', 'glass'];

  function stored() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }

  function current() {
    var v = root.getAttribute('data-skin');
    return SKINS.indexOf(v) >= 0 ? v : '';
  }

  // 画布配色（模拟器 Renderer 读 CSS 变量重绘）与昼夜共用一个事件族，皮肤换了也要通知它们
  function apply(v) {
    if (SKINS.indexOf(v) >= 0) root.setAttribute('data-skin', v);
    else root.removeAttribute('data-skin');
    window.dispatchEvent(new Event('szskinchange'));
    window.dispatchEvent(new Event('szthemechange'));
  }

  function set(v) {
    var next = SKINS.indexOf(v) >= 0 ? v : '';
    try {
      if (next) localStorage.setItem(KEY, next);
      else localStorage.removeItem(KEY);
    } catch (e) { /* 隐私模式写不进就算了，当次会话内仍然生效 */ }
    apply(next);
    return next;
  }

  apply(stored());   // 内联片段可能被禁用（如 noscript 外框），这里按存值兜一次

  window.szSkin = {
    list: SKINS.slice(),
    get: current,
    set: set,
    clear: function () { return set(''); }
  };
})();
