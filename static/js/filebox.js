/* static/js/filebox.js — 文件处理器前端：拖拽（含文件夹）/ XHR 进度 / 结果卡 / 历史栏。
   用户给的路径与文件名一律走 textContent，不拼 innerHTML。 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var drop = $('fb-drop');
  if (!drop) return;

  var MAX_FILES = parseInt(drop.dataset.maxFiles || '2000', 10);
  var MAX_FILE_MB = parseFloat(drop.dataset.maxFileMb || '100');
  var MAX_UPLOAD_MB = parseFloat(drop.dataset.maxUploadMb || '200');

  var picked = [];
  var uploading = false;

  function fmt(n) {
    n = Number(n || 0);
    if (n < 1024) return Math.round(n) + ' B';
    var units = ['KB', 'MB', 'GB'], i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
    return (n >= 100 ? n.toFixed(0) : n.toFixed(1)) + ' ' + units[i];
  }

  function setError(msg) {
    var box = $('fb-error');
    box.textContent = msg || '';
    box.hidden = !msg;
  }
  function setProgress(pct) {
    var v = Math.max(0, Math.min(100, pct));
    $('fb-bar').style.width = v.toFixed(1) + '%';
    $('fb-progress-text').textContent = Math.round(v) + '%';
    $('fb-progress').querySelector('.fb-bar').setAttribute('aria-valuenow', Math.round(v));
  }
  function showProgress() { $('fb-progress').hidden = false; setProgress(0); }
  function hideProgress() { $('fb-progress').hidden = true; }

  // ── 待上传清单 ────────────────────────────────────────
  function keyOf(it) {
    return it.path + '|' + it.file.size + '|' + (it.file.lastModified || 0);
  }

  function addPicked(list) {
    if (!list || !list.length) { setError('没有识别到文件'); return; }
    var seen = new Set(picked.map(keyOf));
    var capped = false, tooBig = [], empty = 0, added = 0;
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (picked.length >= MAX_FILES) { capped = true; break; }
      if (!it.file) continue;
      if (!it.file.size) { empty++; continue; }
      if (it.file.size > MAX_FILE_MB * 1048576) { tooBig.push(it.path); continue; }
      var k = keyOf(it);
      if (seen.has(k)) continue;
      seen.add(k);
      picked.push(it);
      added++;
    }
    renderPicked();
    var msgs = [];
    if (capped) msgs.push('一次最多 ' + MAX_FILES + ' 个文件，超出的已忽略');
    if (tooBig.length) msgs.push('超过 ' + MAX_FILE_MB + ' MB 已跳过：' + tooBig.slice(0, 3).join('、') + (tooBig.length > 3 ? ' 等' : ''));
    if (empty) msgs.push('已跳过 ' + empty + ' 个空文件');
    if (!added && !msgs.length) msgs.push('这些文件已经在列表里了');
    setError(msgs.join('；'));
  }

  function renderPicked() {
    var box = $('fb-picked');
    if (!picked.length) { box.hidden = true; return; }
    box.hidden = false;
    var total = picked.reduce(function (s, x) { return s + x.file.size; }, 0);
    $('fb-picked-sum').textContent = picked.length + ' 个文件 · ' + fmt(total);

    var ul = $('fb-picked-list');
    ul.textContent = '';
    var show = picked.slice(0, 120);
    for (var i = 0; i < show.length; i++) {
      var li = document.createElement('li');
      var name = document.createElement('span');
      name.className = 'fb-picked-name';
      name.textContent = show[i].path;
      var size = document.createElement('span');
      size.className = 'fb-picked-size';
      size.textContent = fmt(show[i].file.size);
      li.appendChild(name); li.appendChild(size);
      ul.appendChild(li);
    }
    if (picked.length > show.length) {
      var more = document.createElement('li');
      more.className = 'fb-picked-more';
      more.textContent = '…另有 ' + (picked.length - show.length) + ' 个文件';
      ul.appendChild(more);
    }
  }

  // ── 拖拽：文件夹递归 ──────────────────────────────────
  function walkEntry(entry, prefix, out) {
    return new Promise(function (resolve) {
      if (!entry) return resolve();
      if (entry.isFile) {
        entry.file(function (f) { out.push({ file: f, path: prefix + entry.name }); resolve(); },
                   function () { resolve(); });
      } else if (entry.isDirectory) {
        var reader = entry.createReader();
        var all = [];
        var read = function () {
          reader.readEntries(function (batch) {
            if (!batch.length) {
              var i = 0;
              (function next() {
                if (i >= all.length) return resolve();
                walkEntry(all[i++], prefix + entry.name + '/', out).then(next, next);
              })();
              return;
            }
            all = all.concat(Array.prototype.slice.call(batch));
            read();
          }, function () { resolve(); });
        };
        read();
      } else {
        resolve();
      }
    });
  }

  function fromDataTransfer(dt) {
    var out = [];
    if (!dt) return Promise.resolve(out);
    var entries = [];
    var items = dt.items;
    if (items && items.length) {
      for (var i = 0; i < items.length; i++) {
        if (items[i].kind !== 'file') continue;
        var entry = items[i].webkitGetAsEntry ? items[i].webkitGetAsEntry() : null;
        if (entry) entries.push(entry);
        else {
          var f = items[i].getAsFile();
          if (f) out.push({ file: f, path: f.name });
        }
      }
      var chain = Promise.resolve();
      entries.forEach(function (entry) {
        chain = chain.then(function () { return walkEntry(entry, '', out); });
      });
      return chain.then(function () { return out; });
    }
    var fallback = dt.files || [];
    for (var j = 0; j < fallback.length; j++) out.push({ file: fallback[j], path: fallback[j].name });
    return Promise.resolve(out);
  }

  ['dragenter', 'dragover'].forEach(function (t) {
    drop.addEventListener(t, function (e) {
      e.preventDefault(); e.stopPropagation();
      drop.classList.add('is-over');
    });
  });
  drop.addEventListener('dragleave', function (e) {
    e.preventDefault();
    if (e.relatedTarget && drop.contains(e.relatedTarget)) return;
    drop.classList.remove('is-over');
  });
  drop.addEventListener('drop', function (e) {
    e.preventDefault(); e.stopPropagation();
    drop.classList.remove('is-over');
    setError('');
    fromDataTransfer(e.dataTransfer).then(function (files) {
      addPicked(files);
    });
  });
  // 拖到页面空白处不要跳成"打开文件"
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) { e.preventDefault(); });

  // 点击拖放区（按钮除外）打开文件选择
  drop.addEventListener('click', function (e) {
    if (e.target.closest('button')) return;
    $('fb-input-files').click();
  });
  drop.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('fb-input-files').click(); }
  });
  $('fb-pick-files').addEventListener('click', function (e) {
    e.stopPropagation(); $('fb-input-files').click();
  });
  $('fb-pick-dir').addEventListener('click', function (e) {
    e.stopPropagation(); $('fb-input-dir').click();
  });
  $('fb-input-files').addEventListener('change', function (e) {
    var arr = Array.prototype.map.call(e.target.files || [], function (f) {
      return { file: f, path: f.name };
    });
    addPicked(arr);
    e.target.value = '';
  });
  $('fb-input-dir').addEventListener('change', function (e) {
    var arr = Array.prototype.map.call(e.target.files || [], function (f) {
      return { file: f, path: f.webkitRelativePath || f.name };
    });
    addPicked(arr);
    e.target.value = '';
  });

  $('fb-clear').addEventListener('click', function () {
    picked = [];
    setError('');
    renderPicked();
  });

  // ── 上传 ──────────────────────────────────────────────
  function startUpload() {
    if (uploading || !picked.length) return;
    var total = picked.reduce(function (s, x) { return s + x.file.size; }, 0);
    if (total > MAX_UPLOAD_MB * 1048576) {
      setError('合计 ' + fmt(total) + ' 超过单次上限 ' + MAX_UPLOAD_MB + ' MB，请分批上传');
      return;
    }
    uploading = true;
    setError('');
    $('fb-result').hidden = true;
    $('fb-start').disabled = true;
    showProgress();

    var fd = new FormData();
    picked.forEach(function (it) { fd.append('files', it.file, it.path); });

    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/filebox/upload');
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.upload.addEventListener('progress', function (e) {
      if (e.lengthComputable) setProgress(e.loaded / e.total * 100);
    });
    xhr.addEventListener('load', function () {
      uploading = false;
      hideProgress();
      $('fb-start').disabled = false;
      var data = null;
      try { data = JSON.parse(xhr.responseText); } catch (err) { data = null; }
      if (xhr.status === 401) { location.href = '/'; return; }
      if (xhr.status === 200 && data && data.ok) {
        setProgress(100);
        picked = [];
        renderPicked();
        showResult(data.item);
        loadList();
      } else {
        setError((data && data.error) || ('上传失败（HTTP ' + xhr.status + '）'));
      }
    });
    xhr.addEventListener('error', function () {
      uploading = false; hideProgress(); $('fb-start').disabled = false;
      setError('网络中断，上传没有完成；可以重试');
    });
    xhr.send(fd);
  }

  $('fb-start').addEventListener('click', startUpload);

  // ── 结果卡 ────────────────────────────────────────────
  function showResult(item) {
    var box = $('fb-result');
    box.hidden = false;
    $('fb-res-kind').textContent = item.kind === 'extract' ? '已解压' : '已压缩';
    $('fb-res-name').textContent = item.title || item.out_name;
    var meta = item.total_files + ' 个文件 · 原 ' + item.size_text + ' → 结果 ' + item.stored_text;
    if (item.kind === 'extract') meta += '（解压后）';
    $('fb-res-meta').textContent = meta;
    $('fb-res-download').href = '/api/filebox/' + encodeURIComponent(item.id) + '/download';

    var ul = $('fb-tree-list');
    ul.textContent = '';
    var preview = item.preview || [];
    preview.forEach(function (p) {
      var li = document.createElement('li');
      li.textContent = p;
      ul.appendChild(li);
    });
    if (preview.length < item.total_files) {
      var more = document.createElement('li');
      more.className = 'fb-picked-more';
      more.textContent = '…另有 ' + (item.total_files - preview.length) + ' 个';
      ul.appendChild(more);
    }
    $('fb-tree').open = preview.length <= 8 && preview.length > 0;
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ── 历史 ──────────────────────────────────────────────
  function leftDays(it) {
    var days = 30;
    var hist = document.querySelector('.fb-history');
    if (hist && hist.dataset.retentionDays) days = parseInt(hist.dataset.retentionDays, 10) || 30;
    var ts = Number(it.created_ts || 0);
    if (!ts) return days;
    return Math.max(0, days - Math.floor((Date.now() / 1000 - ts) / 86400));
  }

  function historyItem(it) {
    var li = document.createElement('li');
    li.className = 'fb-item';

    var main = document.createElement('div');
    main.className = 'fb-item-main';
    var title = document.createElement('div');
    title.className = 'fb-item-title';
    var badge = document.createElement('span');
    badge.className = 'fb-badge';
    badge.textContent = it.kind === 'extract' ? '已解压' : '已压缩';
    var b = document.createElement('b');
    b.textContent = it.title || it.out_name;
    title.appendChild(badge); title.appendChild(b);

    var meta = document.createElement('span');
    meta.className = 'fb-item-meta';
    meta.textContent = it.total_files + ' 个文件 · ' + it.size_text + ' → ' + it.stored_text
      + ' · ' + it.created_at + ' · ' + leftDays(it) + ' 天后清除';
    main.appendChild(title); main.appendChild(meta);

    var acts = document.createElement('div');
    acts.className = 'fb-item-actions';
    var dl = document.createElement('a');
    dl.className = 'btn';
    dl.href = '/api/filebox/' + encodeURIComponent(it.id) + '/download';
    dl.setAttribute('download', '');
    dl.textContent = '下载';
    var del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn fb-del';
    del.textContent = '删除';
    del.addEventListener('click', function () {
      if (!window.confirm('删除「' + (it.title || it.out_name) + '」？删除后不可恢复。')) return;
      del.disabled = true;
      fetch('/api/filebox/' + encodeURIComponent(it.id), { method: 'DELETE' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d || !d.ok) throw new Error((d && d.error) || '删除失败');
          if ($('fb-res-name').textContent === (it.title || it.out_name)) $('fb-result').hidden = true;
          loadList();
        })
        .catch(function (err) { del.disabled = false; setError(err.message || '删除失败'); });
    });
    acts.appendChild(dl); acts.appendChild(del);

    li.appendChild(main); li.appendChild(acts);
    return li;
  }

  function loadList() {
    fetch('/api/filebox/list', { headers: { 'Accept': 'application/json' }, credentials: 'same-origin' })
      .then(function (r) {
        if (r.status === 401) { location.href = '/'; throw new Error('未登录'); }
        return r.json();
      })
      .then(function (d) {
        if (!d || !d.ok) throw new Error((d && d.error) || '历史读取失败');
        $('fb-quota').textContent = fmt(d.used_bytes) + ' / ' + fmt(d.quota_bytes);
        var ul = $('fb-list');
        ul.textContent = '';
        if (!d.items.length) { $('fb-empty').hidden = false; return; }
        $('fb-empty').hidden = true;
        d.items.forEach(function (it) { ul.appendChild(historyItem(it)); });
      })
      .catch(function (err) { setError(err.message || '历史读取失败'); });
  }

  loadList();
})();
