/* static/js/skin.js — UI 皮肤读写（偏好存 localStorage('sz_skin')，与昼夜的 sz_theme 正交）
 * 真源在 static/css/skin.css：[data-skin="neu|claude|glass"]；未设置=站点默认样式。
 * 首帧不闪由三处 <head> 内联片段负责（早于样式执行，base/login/simulator 各一份），
 * 这里只管改与读。玻璃档另有一支透明度旋钮（localStorage('sz_glass_a')），
 * 写的是 --gl-a/--gl-a2，浅与夜各自保留自己的底色，所以调它不会把深色玻璃调成白雾。 */
'use strict';

(function () {
  var KEY = 'sz_skin';
  var AKEY = 'sz_glass_a';
  var A_MIN = 0.2, A_MAX = 0.8;
  var root = document.documentElement;
  var SKINS = ['neu', 'claude', 'glass'];

  function read(k) {
    try { return localStorage.getItem(k); } catch (e) { return null; }
  }
  function write(k, v) {
    try {
      if (v === null || v === undefined || v === '') localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch (e) { /* 隐私模式写不进就算了，当次会话内仍然生效 */ }
  }

  function current() {
    var v = root.getAttribute('data-skin');
    return SKINS.indexOf(v) >= 0 ? v : '';
  }

  // 画布配色（模拟器 Renderer 读 CSS 变量重绘）与昼夜共用一个事件族，皮肤换了也要通知它们
  function apply(v) {
    if (SKINS.indexOf(v) >= 0) root.setAttribute('data-skin', v);
    else root.removeAttribute('data-skin');
    applyAlpha(alpha());
    window.dispatchEvent(new Event('szskinchange'));
    window.dispatchEvent(new Event('szthemechange'));
  }

  // 主题页预览卡自带 data-skin，元素级声明会盖掉从 html 继承的同名值，所以逐个元素写内联
  function alphaNodes() {
    var nodes = [root];
    try { nodes = nodes.concat([].slice.call(document.querySelectorAll('[data-skin="glass"]'))); } catch (e) {}
    return nodes;
  }

  function alpha() {
    var v = parseFloat(read(AKEY));
    return (v >= A_MIN && v <= A_MAX) ? v : null;   // null = 用 CSS 里的默认档
  }

  function applyAlpha(v) {
    alphaNodes().forEach(function (el) {
      if (v === null) { el.style.removeProperty('--gl-a'); el.style.removeProperty('--gl-a2'); }
      else {
        el.style.setProperty('--gl-a', v);
        // 小表面（输入槽/次按钮）按同比例走，保持 0.7 的既有关系，不然调完两者一样透就没层次了
        el.style.setProperty('--gl-a2', (v * 0.7).toFixed(3));
      }
    });
  }

  function setAlpha(v) {
    v = parseFloat(v);
    if (!(v >= A_MIN && v <= A_MAX)) { write(AKEY, null); applyAlpha(null); return null; }
    write(AKEY, String(v));
    applyAlpha(v);
    return v;
  }

  function set(v) {
    var next = SKINS.indexOf(v) >= 0 ? v : '';
    write(KEY, next);
    apply(next);
    return next;
  }

  apply(read(KEY));   // 内联片段可能被禁用（如 noscript 外框），这里按存值兜一次

  window.szSkin = {
    list: SKINS.slice(),
    alphaRange: [A_MIN, A_MAX],
    get: current,
    set: set,
    clear: function () { return set(''); },
    getAlpha: alpha,
    setAlpha: setAlpha,
    clearAlpha: function () { return setAlpha(NaN); }
  };
})();
