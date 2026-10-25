/* static/js/ai-home.js — 首页解题面板：拍题/粘贴 → /api/ai/solve → 方案摘要 → 进入模拟器 */
'use strict';

(function () {
  const AC = window.AICommon;
  const $ = AC.$;
  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let aiImage = '';

  const nextLetter = (ch) => {
    const i = LETTERS.indexOf(ch);
    return (i >= 0 && i + 1 < LETTERS.length) ? LETTERS[i + 1] : '';
  };

  async function solve() {
    const status = $('ai-status');
    const btn = $('ai-solve');
    const text = $('ai-text').value.trim();
    if (!aiImage && !text) { status.textContent = '请先提供题目图片或文字'; return; }
    btn.disabled = true;
    status.textContent = '求解中…（视觉模型可能需数十秒）';
    $('ai-plan').hidden = true;
    let resp, body;
    try {
      resp = await fetch('/api/ai/solve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: aiImage, text }),
      });
      body = await resp.json();
    } catch (err) {
      status.textContent = '请求失败：' + err.message;
      btn.disabled = false;
      return;
    }
    btn.disabled = false;
    if (!resp.ok || !body || !body.ok) {
      status.textContent = (body && body.error) || ('HTTP ' + resp.status);
      return;
    }
    const data = body.data;
    if (data.status === 'missing_info') {
      status.textContent = '信息缺失：' + (data.message || '请补充题目条件后重试');
      return;
    }
    const spec = (data.extracted_params && data.extracted_params.entries) || [];
    if (!spec.length) { status.textContent = 'AI 未返回可用的模拟参数'; return; }

    // 先经服务端归一化校验，避免把非法参数带进模拟器
    let preset;
    try {
      const params = {};
      spec.forEach((s) => { params[s.id] = s.params || {}; });
      const r = await fetch('/api/preset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: spec.map((s) => s.id),
          params,
          slots: spec.map((s) => s.slot || null),
        }),
      });
      preset = await r.json();
      if (!r.ok || !preset.ok) throw new Error(preset.error || ('HTTP ' + r.status));
    } catch (e) {
      status.textContent = '参数校验失败：' + e.message;
      return;
    }

    sessionStorage.setItem('aiPending', JSON.stringify({ solve: data, image: aiImage, text }));
    renderPlan(spec, preset.entries.map((pe) => pe.slot));
    status.textContent = '完成：方案已生成，点击下方按钮进入模拟演示';
  }

  function renderPlan(spec, slots) {
    const rows = spec.map((s, i) => {
      const slot = slots[i];
      const sec = (s.id === 't_meet' && slot) ? '＋' + nextLetter(slot) : '';
      return '<li><b>' + AC.escapeHtml(s.id) + '</b> → 动点 ' +
        (slot ? AC.escapeHtml(slot) + sec : '自动分配') +
        (s.pointName ? '（名：' + AC.escapeHtml(s.pointName) + '）' : '') +
        (s.params && s.params.endEnabled ? '，结束点 ' + AC.escapeHtml(String(s.params.endX)) : '') +
        '</li>';
    });
    $('ai-plan').innerHTML =
      '<h3>AI 生成的模拟方案</h3><ul>' + rows.join('') + '</ul>' +
      '<p class="plan-warn">进入模拟器后会自动填入融合栈、交叉验证并启动关键帧巡演。</p>' +
      '<button id="ai-enter" class="btn btn-primary">进入模拟演示 →</button>';
    $('ai-enter').addEventListener('click', () => { location.href = '/simulator?ai=1'; });
    $('ai-plan').hidden = false;
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!document.getElementById('page-index')) return;
    AC.mountQwenIcons();
    AC.bindUpload({
      zoneSel: '.ai-upload-zone',
      fileId: 'ai-file',
      previewId: 'ai-preview',
      statusId: 'ai-status',
      onImage: (d) => { aiImage = d; },
    });
    $('ai-solve').addEventListener('click', solve);

    // 主页提问卡先把题目存进 sessionStorage 再跳过来：这里预填并滚到 AI 面板。
    // 只预填、不自动发起——一次调用要扣点，得让用户看清模型后自己按。
    try {
      const pre = sessionStorage.getItem('sz_ask_text');
      if (pre) {
        sessionStorage.removeItem('sz_ask_text');
        const ta = $('ai-text');
        if (ta) {
          ta.value = pre;
          ta.dispatchEvent(new Event('input', { bubbles: true }));
          const sec = document.getElementById('ai-home');
          if (sec) sec.scrollIntoView({ block: 'start', behavior: 'smooth' });
          ta.focus({ preventScroll: true });
        }
      }
    } catch (e) { /* 隐私模式没有 sessionStorage：手动贴一次即可 */ }
  });
})();
