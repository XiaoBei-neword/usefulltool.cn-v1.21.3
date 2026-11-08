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

  function num(v, suffix) {
    var n = Number(v);
    if (!isFinite(n)) return '—';
    return (n % 1 ? n.toFixed(1) : String(n)) + (suffix || '');
  }

  function renderPoints(q) {
    $('acm-points').textContent = num(q.points);
    $('acm-plan').textContent = (q.plan_label || '—') + '档';
    $('acm-day-spent').textContent = num(q.day_spent, ' 点');
    var cap = Number(q.daily_points) || 0;
    $('acm-day-cap').textContent = cap ? ('每日上限 ' + num(cap) + ' 点') : '每日不设上限';
    var bar = $('acm-bar');
    var pct = cap > 0 ? Math.min(100, (Number(q.day_spent) || 0) / cap * 100) : 0;
    bar.style.width = pct + '%';
    bar.classList.toggle('is-full', cap > 0 && (Number(q.day_spent) || 0) >= cap);
    var monthly = Number(q.monthly_points) || 0;
    $('acm-monthly').textContent = monthly > 0 ? num(q.monthly_points, ' 点') : '—（已停）';
    $('acm-grant').textContent = q.grant_at || '—';
    var cap = Number(q.rollover_cap) || 0;
    $('acm-cap').textContent = cap > 0 ? num(q.rollover_cap, ' 点') : '—（已停）';
  }

  function tierLabel(opts, key) {
    var t = (opts.tiers || {})[key];
    return (t && t.label) || key || '标准';
  }

  // 当前账本快照里与「约几次」相关的两个数；保存接口只回 model_options，
  // 所以要留住上一次 /api/account 的 quota，别把次数算成 0。
  var quota = {};

  function timesLeft(pts) {
    if (!(pts > 0)) return '不计次';
    var byBalance = Math.floor((Number(quota.points) || 0) / pts);
    var cap = Number(quota.daily_points) || 0;
    var byDay = cap > 0
      ? Math.floor(Math.max(0, cap - (Number(quota.day_spent) || 0)) / pts)
      : Infinity;
    var n = Math.min(byBalance, byDay);
    return (isFinite(n) ? n : '∞') + ' 次';
  }

  function setState(text, cls) {
    var state = $('acm-pick-state');
    state.textContent = text;
    state.className = 'acm-pick-state' + (cls ? ' ' + cls : '');
  }

  function markDirty() {
    $('acm-save-model').disabled = false;
    setState('有未保存的更改', 'is-dirty');
  }

  function optRow(opt) {
    var label = el('label', 'acm-opt' + (opt.off ? ' is-off' : ''));
    var input = el('input', 'acm-opt-radio');
    input.type = 'radio';
    input.name = opt.name;
    input.value = opt.id;
    input.checked = !!opt.checked;
    input.disabled = !!opt.off;
    if (input.checked) label.classList.add('is-checked');
    input.addEventListener('change', function () {
      var all = document.querySelectorAll('input[name="' + opt.name + '"]');
      for (var i = 0; i < all.length; i++) {
        all[i].parentNode.classList.toggle('is-checked', all[i].checked);
      }
      markDirty();
    });
    label.appendChild(input);

    var body = el('span', 'acm-opt-body');
    var head = el('span', 'acm-opt-head');
    head.appendChild(el('span', 'acm-opt-name', opt.name2));
    if (opt.tier) head.appendChild(el('span', 'acm-tier acm-tier--' + opt.tier, opt.tierLabel));
    if (opt.flag) head.appendChild(el('span', 'acm-flag-default', opt.flag));
    body.appendChild(head);
    body.appendChild(el('span', 'acm-opt-meta', opt.meta));
    if (opt.note) body.appendChild(el('span', 'acm-opt-note', opt.note));
    label.appendChild(body);
    return label;
  }

  function renderPickers(data) {
    var opts = data.model_options || {};
    var models = opts.models || [];
    // 后端没选过时给的是 null，不是空串；不归一化就会一个都没选中、看起来像没生效
    var sel = opts.selected || {};
    ['vision', 'text'].forEach(function (k) { if (!sel[k]) sel[k] = ''; });
    var dft = opts.default || {};
    var byId = {};
    models.forEach(function (m) { byId[m.id] = m; });
    // 选过但清单里已经找不到＝管理员把那个模型下线了。后端此时按服务器默认走，
    // 前端也照实退回"跟随默认"，并把这件事说一句，不要让旧选择看起来还在生效。
    var dropped = [];
    ['vision', 'text'].forEach(function (kind) {
      var id = sel[kind];
      if (id && !byId[id]) {
        dropped.push(id);
        sel[kind] = '';
      }
    });

    [['acm-slot-vision', 'vision', 'acm-model-v'], ['acm-slot-text', 'text', 'acm-model-t']]
      .forEach(function (s) {
        var kind = s[1], name = s[2], node = $(s[0]);
        var dftId = dft[kind] || '';
        var dftName = (byId[dftId] && byId[dftId].name) || dftId || '未知';
        node.textContent = '';
        node.appendChild(optRow({
          name: name, id: '', name2: '跟随服务器默认',
          checked: sel[kind] === '',
          flag: sel[kind] === '' ? '当前生效' : '',
          meta: '现在会用：' + dftName,
          note: '不单独设，管理员换默认这里跟着变'
        }));
        models.forEach(function (m) {
          var off = kind === 'vision' && !m.vision;
          var pts = Number(m.points) || 0;
          node.appendChild(optRow({
            name: name, id: m.id, name2: m.name,
            tier: m.tier, tierLabel: tierLabel(opts, m.tier),
            checked: sel[kind] === m.id,
            off: off,
            flag: sel[kind] === m.id ? '当前选择' : '',
            meta: (pts > 0 ? '每次 ' + num(pts, ' 点') + ' · 当前余额约 ' + timesLeft(pts) : '不计次')
              + (m.vision ? ' · 支持看图' : ' · 不支持图片'),
            note: off
              ? '不支持图片，放进解题槽会让拍照解题静默失效，所以这里不可选'
              : (m.note || '')
          }));
        });
      });

    $('acm-save-model').disabled = true;
    if (dropped.length) {
      setState('上次选的「' + dropped.join('、') + '」已不在模型清单内，现已回到跟随服务器默认。', 'is-bad');
    } else {
      setState('与已保存的一致', 'is-ok');
    }
  }

  function savePickers() {
    var btn = $('acm-save-model');
    var picked = function (name) {
      var n = document.querySelector('input[name="' + name + '"]:checked');
      return n ? n.value : '';
    };
    var body = { vision: picked('acm-model-v'), text: picked('acm-model-t') };
    btn.disabled = true;
    setState('保存中…', 'is-dirty');
    fetch('/api/account/model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
      .then(function (r) { return r.json().then(function (j) { return { code: r.status, j: j }; }); })
      .then(function (o) {
        if (o.j && o.j.ok) {
          renderPickers({ model_options: o.j.model_options });
          setState('已保存，下次调用就按新选择走。', 'is-ok');
        } else {
          btn.disabled = false;
          setState((o.j && o.j.error) || ('保存失败（HTTP ' + o.code + '）'), 'is-bad');
        }
      })
      .catch(function () {
        btn.disabled = false;
        setState('保存失败：请求没发出去，请重试', 'is-bad');
      });
  }

  function render(data) {
    var q = data.quota || {};
    quota = q;
    renderPoints(q);

    $('acm-window').textContent = q.window_limit
      ? (q.window_limit + ' 次 / ' + q.window + ' 秒' + (q.cooldown ? '，还需等 ' + q.cooldown + ' 秒' : ''))
      : '—';

    var g = data.global || {};
    $('acm-global').textContent = g.cap
      ? ('全站今日兜底：已扣 ' + num(g.used) + ' / ' + num(g.cap) + ' 点（全站共享，用尽时即使你还有余额也会被拦）')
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
