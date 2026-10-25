/* static/js/account.js — 顶栏「用户」悬停预览卡 + 计数倒计时。
   数据只走 /api/account 一份，与 /account 页共用，避免两处口径漂移。
   内容全部用 textContent 建节点：昵称等字段来自会话，但沿用作品区的纪律，不拼 innerHTML。 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var CACHE_MS = 15000;   // 悬停就发请求，但 15 秒内的反复进出不要反复打接口
  var cache = { at: 0, data: null };
  var card = null, anchor = null;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function fetchAccount(force) {
    if (!force && cache.data && (Date.now() - cache.at) < CACHE_MS) {
      return Promise.resolve(cache.data);
    }
    return fetch('/api/account', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (j && j.ok) { cache = { at: Date.now(), data: j }; }
        return j && j.ok ? j : null;
      })
      .catch(function () { return null; });
  }

  function render(data) {
    card.textContent = '';
    if (!data) {
      card.appendChild(el('div', 'ac-empty', '账户信息暂时读不到，点进详情页重试'));
      return;
    }
    var q = data.quota || {};

    var head = el('div', 'ac-card-head');
    head.appendChild(el('span', 'ac-name', data.user || '—'));
    head.appendChild(el('span', 'ac-tag', '已登录'));
    card.appendChild(head);

    // 悬停卡只给一个数：还能扣多少点。"够做多少次"要按模型换算，留给详情页。
    function num(v) { var n = Number(v); return isFinite(n) ? (n % 1 ? n.toFixed(1) : String(n)) : '—'; }
    var row = el('div', 'ac-metric');
    row.appendChild(el('b', 'ac-metric-num', num(q.points)));
    row.appendChild(el('span', 'ac-metric-cap', '点数余额 · ' + (q.plan_label || '—') + '档'
      + (q.daily_points ? '（今日已扣 ' + num(q.day_spent) + ' / ' + num(q.daily_points) + '）' : '')));
    card.appendChild(row);

    card.appendChild(el('div', 'ac-sub', (q.grant_at ? ('下次发点 ' + q.grant_at) : '')
      + (q.cooldown ? '　·　窗口内已打满，还需等 ' + q.cooldown + ' 秒' : '')));

    var grid = el('div', 'ac-grid');
    [[(data.works || {}).count, '我的作品'],
     [(data.history || {}).count, '优化记录'],
     [(data.tools || []).filter(function (t) { return t.enabled; }).length, '可用工具']
    ].forEach(function (pair) {
      var cell = el('div', 'ac-cell');
      cell.appendChild(el('b', null, pair[0] != null ? pair[0] : '—'));
      cell.appendChild(el('span', null, pair[1]));
      grid.appendChild(cell);
    });
    card.appendChild(grid);

    // 余额是持久的，但"今日已扣"和频控窗口是进程内的——不写清楚，用户会把它当账本
    card.appendChild(el('div', 'ac-note', '余额存在账号里、重启不丢；今日已扣与频控按本地当日计数。'));

    var foot = el('div', 'ac-foot');
    var link = el('a', 'btn btn-primary ac-deep', '详细设置 →');
    link.href = '/account';
    foot.appendChild(link);
    card.appendChild(foot);
  }

  function show() {
    if (!card) return;
    card.hidden = false;
    if (anchor) anchor.setAttribute('aria-expanded', 'true');
    render(cache.data);
    fetchAccount(false).then(function (d) {
      if (d && !card.hidden) { render(d); position(); }   // 数据到位后卡变高，翻不翻上边要重新量
    });
  }

  function hide() {
    if (!card) return;
    card.hidden = true;
    if (anchor) anchor.setAttribute('aria-expanded', 'false');
  }

  function position() {
    // 顶栏是普通流、页面可能有横向滚动，用 fixed + 实测矩形最稳。
    // 侧栏里的用户落在屏幕左下，卡片要改放右侧、并在贴底时往上翻——
    // 否则 268px 高的卡会有一半掉到视口外。
    var r = anchor.getBoundingClientRect();
    var w = card.offsetWidth || 268;
    var h = card.offsetHeight || 260;
    var left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
    var top = r.bottom + 8;
    if (anchor.closest('.shell-side')) {
      left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right + 12));
    }
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 8);
    card.style.position = 'fixed';
    card.style.left = left + 'px';
    card.style.top = top + 'px';
  }

  function init() {
    // 锚点：外壳侧栏的用户行；旧页面（登录前的兜底页等）仍回退到原顶栏选择器。
    // 刻意不锚整个退出表单/侧栏底簇——锚整簇会变成"鼠标碰一下昼夜键就弹账户卡"。
    anchor = document.querySelector('#shell-user')
          || document.querySelector('#page-portal .user-chip')
          || document.querySelector('.logout-form .who');
    if (!anchor) return;

    card = el('div', 'ac-pop');
    card.id = 'ac-pop';
    card.hidden = true;
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', '账户概览');
    document.body.appendChild(card);

    anchor.setAttribute('tabindex', '0');
    anchor.setAttribute('aria-expanded', 'false');
    anchor.setAttribute('aria-haspopup', 'dialog');
    anchor.setAttribute('title', '点击查看账户中心');
    anchor.classList.add('ac-anchor');

    anchor.addEventListener('mouseenter', function () { show(); position(); });
    anchor.addEventListener('mouseleave', function () {
      // 鼠标移进卡片本身时不关，否则"悬停预览"根本读不完
      if (card.matches(':hover')) return;
      hide();
    });
    card.addEventListener('mouseleave', hide);
    anchor.addEventListener('focus', function () { show(); position(); });
    anchor.addEventListener('blur', function () {
      window.setTimeout(function () {
        if (!card.matches(':hover') && !anchor.matches(':focus-within')) hide();
      }, 120);
    });
    // 触屏没有 hover：点锚点直接进详情页，比模拟悬停可靠
    anchor.addEventListener('click', function () { window.location.href = '/account'; });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hide(); });
    window.addEventListener('scroll', function () { if (!card.hidden) position(); }, true);
    window.addEventListener('resize', hide);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
