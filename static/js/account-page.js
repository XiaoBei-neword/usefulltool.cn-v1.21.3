/* static/js/account-page.js — /account 页渲染。数据同样只走 /api/account。
   一律 textContent 建节点：接口里的模型名、路径、标题都可能被他人或配置影响，不拼 innerHTML。 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function fmtBytes(b) {
    if (b == null) return '—';
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1048576).toFixed(1) + ' MB';
  }
  function fmtCountdown(sec) {
    if (sec <= 0) return '即将重置';
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    return h > 0 ? h + ' 小时 ' + m + ' 分后' : m + ' 分后';
  }
  function statusClass(code) {
    var n = parseInt(code, 10);
    if (n === 429) return 'is-limited';
    if (n >= 200 && n < 300) return 'is-ok';
    return 'is-bad';
  }
  // 接口路径 → 人话；未知路径原样显示，不猜
  var ENDPOINT_NAMES = {
    '/api/ai/solve': 'AI 解题',
    '/api/ai/tutor': 'AI 小讲堂',
    '/api/ai/optimize_extract': '提示词优化 · 提取澄清',
    '/api/ai/optimize_refine': '提示词优化 · 生成结果',
    '/api/ai/diagnose': '作品侵权初诊',
  };

  function renderTiers(q) {
    var box = $('acm-tiers');
    box.textContent = '';
    var tiers = q.tiers || [];
    if (!tiers.length) {
      box.appendChild(el('div', 'acm-empty', '暂无额度档位信息'));
      return;
    }
    tiers.forEach(function (t) {
      var daily = Number(t.daily) || 0, used = Number(t.used) || 0;
      var full = daily > 0 && used >= daily;
      var row = el('div', 'acm-tier' + (full ? ' is-full' : ''));
      row.appendChild(el('span', 'acm-tier-name', (t.label || t.key) + ' 档'));
      var bar = el('div', 'acm-bar');
      var fill = el('div', 'acm-bar-fill' + (full ? ' is-full' : ''));
      fill.style.width = (daily ? Math.min(100, used / daily * 100) : 0) + '%';
      bar.appendChild(fill);
      row.appendChild(bar);
      row.appendChild(el('span', 'acm-tier-num', '已用 ' + used + ' / ' + daily + '，剩 ' + Math.max(0, daily - used)));
      box.appendChild(row);
    });
  }

  function tierLabel(opts, key) {
    var t = (opts.tiers || {})[key];
    return (t && t.label) || key || '标准';
  }

  function renderPickers(data) {
    var opts = data.model_options || {};
    var models = opts.models || [];
    var sel = opts.selected || {};
    // 选过但清单里已经找不到＝管理员把那个模型下线了。后端此时按服务器默认走，
    // 前端也照实退回"跟随默认"，并把这件事说一句，不要让旧选择看起来还在生效。
    var dropped = [];
    ['vision', 'text'].forEach(function (kind) {
      var id = sel[kind];
      if (id && !models.some(function (m) { return m.id === id; })) {
        dropped.push(id);
        sel[kind] = '';
      }
    });

    [['acm-pick-vision', 'vision'], ['acm-pick-text', 'text']].forEach(function (pair) {
      var node = $(pair[0]);
      node.textContent = '';
      var dft = el('option', '', '跟随服务器默认');
      dft.value = '';
      node.appendChild(dft);
      models.forEach(function (m) {
        var o = el('option', '', m.name + '（' + tierLabel(opts, m.tier) + ' ' + m.daily + ' 次/日）'
          + (pair[1] === 'vision' && !m.vision ? '　不支持图片' : ''));
        o.value = m.id;
        if (pair[1] === 'vision' && !m.vision) o.disabled = true;
        if (sel[pair[1]] === m.id) o.selected = true;
        node.appendChild(o);
      });
      if (sel[pair[1]] === '') dft.selected = true;
    });

    var state = $('acm-pick-state');
    if (dropped.length) {
      state.textContent = '上次选的「' + dropped.join('、') + '」已不在模型清单内，现已回到跟随服务器默认。';
    }
  }

  function savePickers() {
    var btn = $('acm-save-model'), state = $('acm-pick-state');
    var body = { vision: $('acm-pick-vision').value, text: $('acm-pick-text').value };
    btn.disabled = true;
    state.textContent = '保存中…';
    fetch('/api/account/model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
      .then(function (r) { return r.json().then(function (j) { return { code: r.status, j: j }; }); })
      .then(function (o) {
        btn.disabled = false;
        if (o.j && o.j.ok) {
          renderPickers({ model_options: o.j.model_options });
          state.textContent = '已保存，下次调用就按新选择走。';
        } else {
          state.textContent = (o.j && o.j.error) || ('保存失败（HTTP ' + o.code + '）');
        }
      })
      .catch(function () { btn.disabled = false; state.textContent = '保存失败：请求没发出去，请重试'; });
  }

  function render(data) {
    var q = data.quota || {};
    renderTiers(q);

    $('acm-reset').textContent = q.reset_at ? (fmtCountdown(q.reset_in || 0) + '（' + q.reset_at + '）') : '—';
    $('acm-window').textContent = q.window_limit
      ? (q.window_limit + ' 次 / ' + q.window + ' 秒' + (q.cooldown ? '，还需等 ' + q.cooldown + ' 秒' : ''))
      : '—';

    var g = data.global || {};
    $('acm-global').textContent = g.cap
      ? '全站今日兜底：已用 ' + g.used + ' / ' + g.cap + ' 次（全站共享，用尽时即使你还有余额也会被拦）'
      : '';

    var w = data.works || {};
    $('acm-works-n').textContent = w.count != null ? w.count : '—';
    $('acm-works-bytes').textContent = fmtBytes(w.bytes);
    $('acm-works-quota').textContent = fmtBytes(w.quota_bytes);
    if (w.store_ok === false) $('acm-works-n').textContent = '暂不可读';

    var h = data.history || {};
    $('acm-hist-n').textContent = h.count != null
      ? '提示词优化记录 ' + h.count + ' 条（保留 ' + h.keep_days + ' 天 / 最多 ' + h.keep_max + ' 条）'
      : '';

    var recent = $('acm-recent');
    recent.textContent = '';
    var rows = data.recent || [];
    if (!rows.length) {
      recent.appendChild(el('li', 'acm-empty', '还没有 AI 调用记录'));
    } else {
      rows.forEach(function (r) {
        var li = el('li', 'acm-row');
        li.appendChild(el('span', 'acm-row-title', ENDPOINT_NAMES[r.endpoint] || r.endpoint || '—'));
        li.appendChild(el('span', 'acm-badge', r.model || '—'));
        li.appendChild(el('span', 'acm-status ' + statusClass(r.status), 'HTTP ' + r.status));
        li.appendChild(el('span', 'acm-row-meta', (r.at || '') + '　' + (r.elapsed || '')));
        recent.appendChild(li);
      });
    }

    var tools = $('acm-tools');
    tools.textContent = '';
    var list = data.tools || [];
    if (!list.length) {
      tools.appendChild(el('li', 'acm-empty', '暂无工具'));
    } else {
      list.forEach(function (t) {
        var li = el('li', 'acm-row');
        if (t.path && t.enabled) {
          var a = el('a', 'acm-row-title', t.name || t.path);
          a.href = t.path;
          li.appendChild(a);
        } else {
          li.appendChild(el('span', 'acm-row-title', t.name || t.path || '—'));
        }
        if (t.external) li.appendChild(el('span', 'acm-badge is-ext', '外部站点'));
        if (!t.enabled) li.appendChild(el('span', 'acm-badge is-off', '未开放'));
        li.appendChild(el('span', 'acm-row-meta', t.path || ''));
        tools.appendChild(li);
      });
    }

    var m = data.model || {};
    $('acm-model').textContent = m.chat || '—';
    $('acm-search-model').textContent = m.search || '—';
    $('acm-key').textContent = m.has_key ? '已配置' : '未配置（AI 功能不可用）';
    renderPickers(data);
  }

  function load() {
    var err = $('acm-err');
    err.hidden = true;
    fetch('/api/account', { cache: 'no-store' })
      .then(function (r) { return r.json().then(function (j) { return { code: r.status, j: j }; }); })
      .then(function (o) {
        if (o.code === 200 && o.j && o.j.ok) render(o.j);
        else { err.hidden = false; err.textContent = (o.j && o.j.error) || ('加载失败（HTTP ' + o.code + '）'); }
      })
      .catch(function () {
        err.hidden = false;
        err.textContent = '账户信息加载失败，请刷新重试。';
      });
  }

  $('acm-refresh').addEventListener('click', load);
  $('acm-save-model').addEventListener('click', savePickers);
  load();
})();
