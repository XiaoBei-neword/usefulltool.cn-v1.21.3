/* static/js/prompt-opt.js — 提示词优化器：两步交互（提取澄清 → 润色生成 → 下载/复制 .md） */
'use strict';

(function () {
  const AC = window.AICommon;
  const $ = AC.$;
  const MAX_LEN = 8000; // 与 app.py MAX_PROMPT_INPUT_LEN 成对
  let analysis = null;

  const setStatus = (t) => { const s = $('po-status'); if (s) s.textContent = t; };

  function renderAnalysis(a) {
    const host = $('po-analysis');
    host.hidden = false;
    const esc = AC.escapeHtml;
    const chips = (a.keywords || []).map((k) => '<span class="po-chip">' + esc(k) + '</span>').join('');
    const li = (arr) => (arr && arr.length)
      ? '<ul>' + arr.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>'
      : '<p class="po-empty">无</p>';
    const qs = (a.questions || []).map((q, i) => {
      const opts = (q.options || []).map((o) =>
        '<label class="po-opt"><input type="radio" name="' + esc(q.id) +
        '" value="' + esc(o.label) + '" data-value="' + esc(o.value) + '">' + esc(o.label) + '</label>'
      ).join('');
      return '<div class="po-question" data-qid="' + esc(q.id) + '">' +
        '<div class="po-qhead"><b>' + esc(q.topic || ('问题' + (i + 1))) + '</b> ' + esc(q.question) + '</div>' +
        '<div class="po-opts">' + opts + '</div>' +
        '<input class="po-other-input" type="text" placeholder="选择「其他」时填写你的答案" disabled>' +
        '</div>';
    }).join('');
    host.innerHTML =
      '<h3>AI 的理解</h3>' +
      '<p class="po-summary">' + esc(a.summary || '') + '</p>' +
      '<div class="po-keywords">' + (chips || '<span class="po-empty">无关键词</span>') + '</div>' +
      '<div class="po-cols"><div class="po-col"><h4>已写清楚</h4>' + li(a.existing_clarity) + '</div>' +
      '<div class="po-col"><h4>待明确</h4>' + li(a.gaps) + '</div></div>' +
      '<h3>澄清问题</h3>' +
      (qs ? '<div id="po-questions">' + qs + '</div>' : '<p class="po-empty">AI 认为无需额外澄清，可直接生成。</p>');

    host.querySelectorAll('.po-question').forEach((qEl) => {
      qEl.addEventListener('change', () => {
        const checked = qEl.querySelector('input[type=radio]:checked');
        const other = qEl.querySelector('.po-other-input');
        if (other) other.disabled = !(checked && checked.dataset.value === 'other');
      });
    });
  }

  function collectClarifications() {
    const out = [];
    document.querySelectorAll('#po-questions .po-question').forEach((qEl) => {
      const checked = qEl.querySelector('input[type=radio]:checked');
      if (!checked) return; // 未答跳过
      let ans;
      if (checked.dataset.value === 'other') {
        const other = qEl.querySelector('.po-other-input');
        ans = (other && other.value.trim()) || checked.value;
      } else {
        ans = checked.value;
      }
      const head = qEl.querySelector('.po-qhead');
      out.push({ question: head ? head.textContent.trim() : qEl.dataset.qid, answer: ans });
    });
    return out;
  }

  async function extract() {
    const prompt = ($('po-input').value || '').trim();
    if (!prompt) { setStatus('请先粘贴需要优化的提示词'); return; }
    $('po-extract').disabled = true; $('po-refine').disabled = true;
    $('po-output').hidden = true;
    setStatus('分析中…（视觉无关，纯文本模型约十几秒）');
    let resp, body;
    try {
      resp = await fetch('/api/ai/optimize_extract', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt }),
      });
      body = await resp.json();
    } catch (err) {
      setStatus('请求失败：' + err.message); $('po-extract').disabled = false; return;
    }
    $('po-extract').disabled = false;
    if (!resp.ok || !body || !body.ok) { setStatus((body && body.error) || ('HTTP ' + resp.status)); return; }
    analysis = body.data;
    renderAnalysis(analysis);
    setStatus('第一步完成：回答澄清问题（可留空跳过），再点第二步生成');
    $('po-refine').disabled = false;
  }

  async function refine() {
    const prompt = ($('po-input').value || '').trim();
    if (!prompt) { setStatus('缺少原始提示词'); return; }
    const clar = collectClarifications();
    $('po-refine').disabled = true;
    setStatus('润色生成中…（约十几秒）');
    let resp, body;
    try {
      resp = await fetch('/api/ai/optimize_refine', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, clarifications: clar }),
      });
      body = await resp.json();
    } catch (err) {
      setStatus('请求失败：' + err.message); $('po-refine').disabled = false; return;
    }
    if (!resp.ok || !body || !body.ok) { setStatus((body && body.error) || ('HTTP ' + resp.status)); $('po-refine').disabled = false; return; }
    $('po-refine').disabled = false;
    const md = (body.data && body.data.optimized_markdown) || '';
    $('po-md-source').textContent = md;
    $('po-markdown').innerHTML = AC.miniMarkdown(md);
    const notes = (body.data && body.data.notes) || [];
    $('po-notes').innerHTML = notes.length
      ? '<h3>改动说明</h3><ul>' + notes.map((n) => '<li>' + AC.escapeHtml(n) + '</li>').join('') + '</ul>'
      : '';
    $('po-output').hidden = false;
    setStatus('已生成，可下载 .md 或复制到剪贴板');
  }

  function download() {
    const md = $('po-md-source').textContent || '';
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = '优化提示词.md';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function copy() {
    const md = $('po-md-source').textContent || '';
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(md).then(() => setStatus('已复制到剪贴板'), () => setStatus('复制失败，请用「下载 .md」'));
    } else {
      setStatus('当前非 HTTPS，剪贴板不可用，请用「下载 .md」');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!document.getElementById('page-prompt-optimizer')) return;
    AC.mountQwenIcons();
    $('po-extract').addEventListener('click', extract);
    $('po-refine').addEventListener('click', refine);
    $('po-download').addEventListener('click', download);
    $('po-copy').addEventListener('click', copy);
    const inp = $('po-input');
    inp.addEventListener('input', () => { $('po-count').textContent = inp.value.length + ' / ' + MAX_LEN; });
    $('po-count').textContent = '0 / ' + MAX_LEN;
  });
})();
