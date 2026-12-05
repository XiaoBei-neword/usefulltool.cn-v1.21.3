/* static/js/account.js — 侧栏底部账户菜单（2026-12 重写）
 * 点开 #shell-user 弹出 #user-menu，从 /api/account 同步余额与今日已扣（15s 缓存）。
 * 全部走 textContent，不拼 innerHTML。
 */
(function () {
  'use strict';

  var CACHE_MS = 15000;
  var cache = { at: 0, data: null };

  function $(id) { return document.getElementById(id); }

  function num(v) {
    var n = Number(v);
    if (!isFinite(n)) return '—';
    return n % 1 ? n.toFixed(1) : String(n);
  }

  function fetchAccount(force) {
    if (!force && cache.data && (Date.now() - cache.at) < CACHE_MS) {
      return Promise.resolve(cache.data);
    }
    return fetch('/api/account', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (j && j.ok) cache = { at: Date.now(), data: j };
        return j && j.ok ? j : null;
      })
      .catch(function () { return null; });
  }

  function paint(data) {
    if (!data) return;
    var q = data.quota || {};
    var plan = (q.plan_label || '免费') + '档';
    var pts = num(q.points);
    var spent = Number(q.day_spent) || 0;
    var cap = Number(q.daily_points) || 0;

    var subEl = $('shell-user-sub');
    if (subEl) subEl.textContent = pts + ' 点 · ' + plan;

    var planEl = $('um-plan');
    if (planEl) planEl.textContent = plan;

    var ptsEl = $('um-points');
    if (ptsEl) ptsEl.textContent = pts;

    var dayEl = $('um-day');
    if (dayEl) {
      if (cap > 0) {
        var txt = '今日已扣 ' + num(spent) + ' / ' + num(cap) + ' 点';
        if (q.cooldown) txt += ' · 冷却 ' + q.cooldown + 's';
        dayEl.textContent = txt;
      } else {
        dayEl.textContent = '今日已扣 ' + num(spent) + ' 点';
      }
    }

    var meterEl = $('um-meter');
    if (meterEl) {
      var pct = cap > 0 ? Math.min(100, Math.round(spent / cap * 100)) : 0;
      meterEl.style.width = pct + '%';
      meterEl.classList.toggle('is-full', cap > 0 && spent >= cap);
    }
  }

  function init() {
    var btn = $('shell-user');
    var menu = $('user-menu');
    var wrap = $('user-menu-wrap');
    if (!btn || !menu || !wrap) return;

    function setOpen(open) {
      menu.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) {
        fetchAccount(false).then(paint);
      }
    }

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      setOpen(menu.hidden);
    });

    document.addEventListener('click', function (e) {
      if (!menu.hidden && !wrap.contains(e.target)) setOpen(false);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !menu.hidden) {
        setOpen(false);
        btn.focus();
      }
    });

    menu.addEventListener('click', function (e) {
      if (e.target.closest('a')) setOpen(false);
    });

    // 首屏轻拉一次，侧栏底部直接显示点数与档位
    fetchAccount(false).then(paint);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
