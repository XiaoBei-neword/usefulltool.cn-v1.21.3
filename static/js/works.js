/* static/js/works.js — 作品交流区：上传、列表、下载、删除、AI 侵权初诊。
   列表内容全部来自其他用户，一律走 textContent / createElement 建节点，
   绝不用 innerHTML 拼用户数据。 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var list = $('wk-list'), fileInput = $('wk-input'), drop = $('wk-drop');
  var busy = false;
  // 由 /api/works 的响应带回来，供上传前拦截与页面展示用
  var maxFile = 0, quotaLeft = null, extAllow = [];

  function extOf(name) {
    var low = String(name || '').toLowerCase();
    if (low.endsWith('.tar.gz')) return 'tar.gz';
    var i = low.lastIndexOf('.');
    return i < 0 ? '' : low.slice(i + 1);
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function showErr(node, msg) {
    node.hidden = !msg;
    node.textContent = msg || '';
  }
  function fmtSize(b) {
    if (!b && b !== 0) return '?';
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1048576).toFixed(1) + ' MB';
  }

  // ---------- 上传 ----------
  function setFile(f) {
    if (!f) { $('wk-file').textContent = '未选择文件'; return; }
    $('wk-file').textContent = f.name + '（' + fmtSize(f.size) + '）';
  }
  drop.addEventListener('click', function () { fileInput.click(); });
  drop.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
  });
  fileInput.addEventListener('change', function () { setFile(fileInput.files[0]); });
  ['dragenter', 'dragover'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('is-over'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('is-over'); });
  });
  drop.addEventListener('drop', function (e) {
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) { fileInput.files = e.dataTransfer.files; setFile(f); }
  });

  function upload() {
    if (busy) return;
    var f = fileInput.files[0];
    if (!f) { showErr($('wk-upload-err'), '请先选择文件。'); return; }
    // 前置拦截：格式与体积都在本地判掉，不发无用请求。
    // 服务端 Flask 有 12MB 的全局 MAX_CONTENT_LENGTH，会在 WSGI 层就把大请求掐断，
    // 浏览器只表现为"网络错误"、拿不到我们那句 5MB 提示——所以必须在客户端先说清楚。
    var ext = extOf(f.name);
    if (extAllow.length && extAllow.indexOf(ext) < 0) {
      showErr($('wk-upload-err'), '不支持的文件类型 .' + (ext || '(无扩展名)')
        + '，本站不收 html/htm/svg 与 exe/dll/msi 等可执行或可渲染格式。');
      return;
    }
    if (maxFile && f.size > maxFile) {
      showErr($('wk-upload-err'), '文件 ' + fmtSize(f.size) + ' 超过单文件上限 '
        + fmtSize(maxFile) + '，请压缩或拆分后再传。');
      return;
    }
    if (quotaLeft != null && f.size > quotaLeft) {
      showErr($('wk-upload-err'), '剩余空间只有 ' + fmtSize(quotaLeft)
        + '，这个文件要 ' + fmtSize(f.size) + '。请先删除部分作品。');
      return;
    }
    busy = true;
    showErr($('wk-upload-err'), '');
    var bar = $('wk-progress-bar');
    $('wk-progress').hidden = false; bar.style.width = '0%';
    $('wk-submit').disabled = true;

    var fd = new FormData();
    fd.append('file', f);
    fd.append('title', $('wk-title').value.trim());
    fd.append('desc', $('wk-desc').value.trim());

    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/works/upload');
    xhr.timeout = 300000;   // 5 分钟；轻量服务器上行带宽小，5MB 慢链路可能要走几分钟
    xhr.upload.onprogress = function (e) {
      if (e.lengthComputable) bar.style.width = Math.round(e.loaded / e.total * 100) + '%';
    };
    xhr.onload = function () {
      busy = false;
      $('wk-submit').disabled = false;
      $('wk-progress').hidden = true;
      var res = {};
      try { res = JSON.parse(xhr.responseText) || {}; } catch (e) { /* 非 JSON 走下面统一报错 */ }
      if (xhr.status === 200 && res.ok) {
        fileInput.value = ''; setFile(null); $('wk-title').value = ''; $('wk-desc').value = '';
        load();
      } else {
        showErr($('wk-upload-err'), res.error || ('上传失败（HTTP ' + xhr.status + '）'));
        load();
      }
    };
    // onerror 只在拿不到任何 HTTP 响应时触发，光说"网络中断"会把真实原因藏起来，
    // 所以这里把已上传字节数和体积一起报出来，便于区分"链路断"和"被服务端掐掉"。
    xhr.onerror = function () {
      busy = false; $('wk-submit').disabled = false; $('wk-progress').hidden = true;
      showErr($('wk-upload-err'), '上传中断：连接被切断，服务器没有返回任何响应'
        + '（文件 ' + fmtSize(f.size) + '）。常见原因是体积超过服务端单次请求上限，'
        + '或网络不稳定。请重试；若一直如此，把这个文件大小告诉我。');
      load();
    };
    xhr.ontimeout = function () {
      busy = false; $('wk-submit').disabled = false; $('wk-progress').hidden = true;
      showErr($('wk-upload-err'), '上传超时（超过 5 分钟未完成）。'
        + '服务器上行带宽有限，建议压缩后再传或换个网络重试。');
      load();
    };
    xhr.send(fd);
  }
  $('wk-submit').addEventListener('click', upload);

  // ---------- 列表 ----------
  function renderDiag(item, d) {
    var box = el('div', 'wk-diag');
    var head = el('div', 'wk-diag-head');
    var label = { low: '风险较低', medium: '需人工复核', high: '高风险线索', unknown: '无法判断' }[d.risk] || d.risk;
    head.appendChild(el('span', 'wk-risk is-' + (d.risk || 'unknown'), label));
    head.appendChild(el('span', 'wk-diag-when',
      (d.at || '') + ' 由 ' + (d.by || '?') + ' 发起 · 模型 ' + (d.model || '?')));
    box.appendChild(head);
    if (d.summary) box.appendChild(el('p', null, d.summary));
    if (d.evidence && d.evidence.length) {
      box.appendChild(el('p', null, '比对线索：'));
      var ul = el('ul');
      d.evidence.forEach(function (x) { ul.appendChild(el('li', null, x)); });
      box.appendChild(ul);
    }
    if (d.sources && d.sources.length) {
      box.appendChild(el('p', null, '检索到的出处：'));
      var su = el('ul');
      d.sources.forEach(function (x) { su.appendChild(el('li', null, x)); });
      box.appendChild(su);
    }
    box.appendChild(el('p', 'wk-disclaimer',
      '以上为 AI 联网检索给出的线索，不构成侵权认定；模型看不到压缩包内的文件，只依据标题、简介与下面这段节选判断。'));

    // 重新诊断：允许补充节选文本
    var ex = el('div', 'wk-excerpt');
    var ta = el('textarea');
    ta.placeholder = '可粘贴一段作品正文／代码节选，让诊断更准（不粘贴则只按标题与简介判断）';
    ta.maxLength = 6000;
    var again = el('button', 'btn', '重新诊断');
    again.type = 'button';
    again.addEventListener('click', function () { diagnose(item.id, ta.value, box); });
    ex.appendChild(ta); ex.appendChild(again);
    box.appendChild(ex);
    return box;
  }

  function diagnose(id, text, box) {
    if (busy) return;
    busy = true;
    var btns = box ? box.querySelectorAll('button') : [];
    for (var i = 0; i < btns.length; i++) btns[i].disabled = true;
    var tip = el('p', 'wk-diag-when', '正在联网检索，可能需要十几秒…');
    if (box) box.appendChild(tip);

    fetch('/api/ai/diagnose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id, text: text || '' })
    }).then(function (r) { return r.json().then(function (j) { return { code: r.status, j: j }; }); })
      .then(function (o) {
        busy = false;
        if (tip.parentNode) tip.parentNode.removeChild(tip);
        if (o.code === 200 && o.j.ok) { load(); }
        else {
          showErr($('wk-list-err'), o.j.error || ('诊断失败（HTTP ' + o.code + '）'));
          if (box) { for (var k = 0; k < btns.length; k++) btns[k].disabled = false; }
        }
      })
      .catch(function () {
        busy = false;
        if (tip.parentNode) tip.parentNode.removeChild(tip);
        showErr($('wk-list-err'), '诊断请求未能完成。');
        if (box) { for (var m = 0; m < btns.length; m++) btns[m].disabled = false; }
      });
  }

  function renderItem(it) {
    var li = el('li', 'wk-item' + (it.is_mine ? ' is-mine' : ''));

    var top = el('div', 'wk-item-top');
    top.appendChild(el('span', 'wk-title', it.title || it.orig_name));
    top.appendChild(el('span', 'wk-badge', (it.ext || '?').toUpperCase()));
    top.appendChild(el('span', 'wk-badge' + (it.is_mine ? ' is-mine' : ''), it.is_mine ? '我的作品' : it.owner));
    if (it.missing) top.appendChild(el('span', 'wk-badge is-missing', '文件已丢失'));
    top.appendChild(el('span', 'wk-meta', fmtSize(it.size) + ' · ' + (it.created_at || '')));
    li.appendChild(top);

    if (it.desc) li.appendChild(el('p', 'wk-desc', it.desc));

    var acts = el('div', 'wk-acts');
    var dl = el('button', 'btn', '下载');
    dl.type = 'button';
    dl.disabled = !!it.missing;
    dl.addEventListener('click', function () {
      window.location.href = '/api/works/' + encodeURIComponent(it.id) + '/download';
    });
    acts.appendChild(dl);

    var dg = el('button', 'btn', it.diagnosis ? '重新诊断' : '侵权初诊');
    dg.type = 'button';
    dg.disabled = !!it.missing;
    acts.appendChild(dg);

    if (it.is_mine) {
      var del = el('button', 'btn danger', '删除');
      del.type = 'button';
      del.addEventListener('click', function () {
        if (!window.confirm('删除《' + (it.title || it.orig_name) + '》？此操作不可恢复。')) return;
        fetch('/api/works/' + encodeURIComponent(it.id), { method: 'DELETE' })
          .then(function (r) { return r.json().then(function (j) { return { code: r.status, j: j }; }); })
          .then(function (o) {
            if (o.code === 200 && o.j.ok) load();
            else showErr($('wk-list-err'), o.j.error || '删除失败');
          })
          .catch(function () { showErr($('wk-list-err'), '删除请求未能完成。'); });
      });
      acts.appendChild(del);
    }
    li.appendChild(acts);

    if (it.diagnosis) {
      var box = renderDiag(it, it.diagnosis);
      li.appendChild(box);
      dg.addEventListener('click', function () {
        var open = box.hidden;
        box.hidden = !open;
      });
    } else {
      dg.addEventListener('click', function () {
        var box = renderDiag(it, { risk: 'unknown', summary: '', evidence: [], sources: [] });
        li.appendChild(box);
        diagnose(it.id, '', box);
      });
    }
    return li;
  }

  function load() {
    showErr($('wk-list-err'), '');
    fetch('/api/works', { cache: 'no-store' })
      .then(function (r) { return r.json().then(function (j) { return { code: r.status, j: j }; }); })
      .then(function (o) {
        list.textContent = '';
        if (!o.j || !o.j.ok) {
          showErr($('wk-list-err'), (o.j && o.j.error) || ('加载失败（HTTP ' + o.code + '）'));
          list.appendChild(el('li', 'wk-empty', '暂无作品'));
          return;
        }
        var used = o.j.used_bytes || 0, quota = o.j.quota_bytes || 1;
        maxFile = o.j.max_file_bytes || 0;
        quotaLeft = Math.max(0, quota - used);
        extAllow = Array.isArray(o.j.ext_allow) ? o.j.ext_allow : [];
        if (extAllow.length) $('wk-exts').textContent = extAllow.join('、');
        $('wk-quota').textContent = '已用 ' + fmtSize(used) + ' / ' + fmtSize(quota);
        $('wk-max-mb').textContent = String(Math.round(maxFile / 1048576)) || '5';
        $('wk-quota-mb').textContent = String(Math.round(quota / 1048576)) || '50';
        if (!o.j.items.length) { list.appendChild(el('li', 'wk-empty', '还没有人上传作品，成为第一个吧')); return; }
        o.j.items.forEach(function (it) { list.appendChild(renderItem(it)); });
      })
      .catch(function () {
        list.textContent = '';
        list.appendChild(el('li', 'wk-empty', '加载失败，请刷新重试'));
      });
  }
  $('wk-refresh').addEventListener('click', load);
  load();
})();
