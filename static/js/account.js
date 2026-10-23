/* static/js/account.js — 顶栏「用户」悬停预览卡 + 计数倒计时。
   数据只走 /api/account 一份，与 /account 页共用，避免两处口径漂移。
   内容全部用 textContent 建节点：昵称等字段来自会话，但沿用作品区的纪律，不拼 innerHTML。 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var CACHE_MS = 15000;   // 悬停就发请求，但 15 秒内的反复进出不要反复打接口
  var cache = { at: 0, data: null };
  var card = null, anchor = null, timer = null;

  function fmtCountdown(sec) {
    if (sec <= 0) return '即将重置';
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    if (h > 0) return h + ' 小时 ' + m + ' 分后重置';
    if (m > 0) return m + ' 分后重置';
    return '不足 1 分钟后重置';
  }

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

    // 额度是分档的，悬停卡不铺三行表：给一个"还能打几次"的合计，
    // 再把各档余额写在说明行里。要看细账点详情页。
    var tiers = q.tiers || [];
    var left = 0, parts = [];
    tiers.forEach(function (t) {
      var rem = Math.max(0, (Number(t.daily) || 0) - (Number(t.used) || 0));
      left += rem;
      parts.push((t.label || t.key) + ' ' + rem);
    });

    var row = el('div', 'ac-metric');
    row.appendChild(el('b', 'ac-metric-num', tiers.length ? left : '—'));
    row.appendChild(el('span', 'ac-metric-cap', '今日剩余 AI 调用'
      + (parts.length ? '（' + parts.join(' · ') + '）' : '')));
    card.appendChild(row);

    card.appendChild(el('div', 'ac-sub', fmtCountdown(q.reset_in || 0)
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

    // 计数器是进程内的，服务重启即清零——这点必须写在界面上，不然用户会把它当账本
    card.appendChild(el('div', 'ac-note', '额度按本地服务当日计数，重启后重新累计。'));

    var foot = el('div', 'ac-foot');
    var link = el('a', 'btn btn-primary ac-deep', '详细设置 →');
    link.href = '/account';
    foot.appendChild(link);
    card.appendChild(foot);
  }

  function tick() {
    if (!card || card.hidden) return;
    var d = cache.data;
    if (!d || !d.quota) return;
    var left = Math.max(0, d.quota.reset_in - Math.floor((Date.now() - cache.at) / 1000));
    var sub = card.querySelector('.ac-sub');
    if (sub) {
      sub.textContent = fmtCountdown(left)
        + (d.quota.cooldown ? '　·　窗口内已打满，还需等 ' + d.quota.cooldown + ' 秒' : '');
    }
  }

  function show() {
    if (!card) return;
    card.hidden = false;
    if (anchor) anchor.setAttribute('aria-expanded', 'true');
    render(cache.data);
    fetchAccount(false).then(function (d) { if (d && !card.hidden) render(d); });
    window.clearInterval(timer);
    timer = window.setInterval(tick, 20000);
  }

  function hide() {
    if (!card) return;
    card.hidden = true;
    if (anchor) anchor.setAttribute('aria-expanded', 'false');
    window.clearInterval(timer);
  }

  function position() {
    // 顶栏是普通流、页面可能有横向滚动，用 fixed + 实测矩形最稳；
    // 右边缘留 8px，窄屏时按卡片宽度往回收，避免溢出视口。
    var r = anchor.getBoundingClientRect();
    var w = card.offsetWidth || 268;
    var left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
    card.style.position = 'fixed';
    card.style.left = left + 'px';
    card.style.top = (r.bottom + 8) + 'px';
  }

  function init() {
    // 锚点：面板页是整颗用户胶囊，其余内页是「当前用户：xxx」。
    // 刻意不锚 .logout-form —— 主题切换按钮现在也在那一簇里，
    // 锚整个簇会变成"鼠标碰一下昼夜键就弹账户卡"。
    anchor = document.querySelector('#page-portal .user-chip')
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
