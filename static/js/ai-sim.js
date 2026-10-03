/* static/js/ai-sim.js — 模拟器页 AI 解题块：参数灌入 / 交叉验证 / 结果渲染 / 关键帧巡演
 *
 * F-6 拆分自 ui.js（原 AI 解题与巡演段，约 300 行）。本文件不改动任何行为，
 * 只把原来闭包内的实现搬到独立文件，通过 window.__simBridge 访问 ui.js 的内部状态。
 *
 * 加载顺序红线：ai-common.js → ui.js → **ai-sim.js**。
 *   ui.js 顶层依赖 window.AICommon，必须先加载；ai-sim.js 依赖 ui.js 暴露的
 *   window.__simBridge（initSimulator 运行时才写入），故必须排在 ui.js 之后。
 */
'use strict';

(function () {

  const AC = window.AICommon;
  const $ = AC.$;
  const escapeHtml = AC.escapeHtml;
  const miniMarkdown = AC.miniMarkdown;

  /* --- ui.js 内部状态桥接（initSimulator 运行时注入；未就绪时给出可读报错）--- */
  function bridge() {
    const b = window.__simBridge;
    if (!b) throw new Error('ui.js 未就绪：window.__simBridge 缺失（ai-sim.js 必须在 ui.js 之后加载）');
    return b;
  }

  /* =====================================================================
   * AI 解题：传图/粘贴 → 后端代理多模态模型 → 参数填入融合栈
   *          → 用 position(t) 纯函数交叉验证 → 展示分步讲解
   * ===================================================================== */

  const AI_VERIFY_EPS = 1e-6;       // 交叉验证严格容差（与 System Prompt 约定一致）
  const AI_VERIFY_ROUND_EPS = 5e-3; // "四舍五入后吻合"的展示容差

  /** 把 AI 参数灌入融合栈：先经 /api/preset 归一化校验（槽位由后端统一分配），再重建 entries */
  async function applyAIExtracted(ep) {
    const spec = (ep && ep.entries) || [];
    if (!spec.length) throw new Error('extracted_params.entries 为空');
    const ids = spec.map(s => s.id);
    const params = {};
    spec.forEach(s => { params[s.id] = s.params || {}; });
    const res = await fetch('/api/preset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, params, slots: spec.map(s => s.slot || null) }),
    });
    const preset = await res.json();
    if (!res.ok || !preset.ok) throw new Error(preset.error || ('HTTP ' + res.status));

    const b = bridge();
    const entries = preset.entries.map((pe, i) => {
      if (!pe.slot) throw new Error('后端未回传槽位');
      const s = spec[i] || {};
      return {
        uid: b.nextUid(),
        id: pe.id,
        name: b.metaName(pe.id),
        params: pe.params,
        enabled: s.enabled !== false,
        slot: pe.slot,
        pointName: s.pointName || null,
        pointName2: s.pointName2 || null,
      };
    });
    b.engine.entries = entries;
    b.setUserT((ep && typeof ep.total_duration === 'number' && ep.total_duration > 0)
      ? ep.total_duration : null);
    b.refreshAll(true);
    b.autoFitView();
  }

  /** 交叉验证：对每个关键时刻用模拟器 position(t) 重算，与 AI 锚点比对。
      归属明确的锚点只与本槽比对（跨槽更优匹配仅作行内附注），
      归属缺失的行标 ambiguous，存在 ambiguous 时总徽章不得为 ✓（QA-3） */
  function verifySolution(sol) {
    const engine = bridge().engine;
    const kms = (sol && sol.key_moments) || [];
    const rows = [];
    const warnings = [];
    let maxDev = 0;
    for (const km of kms) {
      if (!km || typeof km.t !== 'number' || !km.pos || !isFinite(km.pos.x)) {
        warnings.push('关键时刻缺少 t/pos：' + JSON.stringify(km || {}).slice(0, 60));
        continue;
      }
      let own = null, best = null;
      for (const slot of engine.usedSlots()) {
        const p = engine.position(slot, km.t);
        if (!p || !isFinite(p.x)) continue;
        const dev = Math.hypot(p.x - km.pos.x, (p.y || 0) - (km.pos.y || 0));
        if (!best || dev < best.dev) best = { slot, dev, p };
        if (slot === km.slot) own = { slot, dev, p };
      }
      if (!best) { warnings.push(`t=${MotionUtils.fmt(km.t)} 时没有任何动点`); continue; }
      if (own) {
        maxDev = Math.max(maxDev, own.dev);
        const note = (best.slot !== own.slot && best.dev < own.dev - MOTION_CONST.EPS)
          ? `疑似属于 ${best.slot}` : '';
        rows.push({ t: km.t, slot: own.slot, desc: km.desc || '', ai: km.pos, sim: own.p, dev: own.dev, note, ambiguous: false });
      } else {
        if (km.slot) warnings.push(`t=${MotionUtils.fmt(km.t)} 时锚点指定的 ${km.slot} 点不存在，按最近点比对`);
        maxDev = Math.max(maxDev, best.dev);
        rows.push({ t: km.t, slot: km.slot || best.slot, desc: km.desc || '', ai: km.pos, sim: best.p, dev: best.dev, note: '归属未指明，按最近点比对', ambiguous: true });
      }
    }
    const ambiguous = rows.some(r => r.ambiguous);
    return {
      rows, maxDev, warnings, ambiguous,
      sufficient: rows.length >= 2,
      match: rows.length >= 2 && !ambiguous && maxDev <= AI_VERIFY_EPS,
      rounded: maxDev <= AI_VERIFY_ROUND_EPS,
    };
  }

  /** 渲染验证表、教学步骤、最终答案、整合讲解与追问 chip；返回验证行供巡演使用 */
  function renderAIResult(data) {
    $('ai-teach').hidden = false;
    const v = verifySolution(data.solution);
    const aiVer = data.verification || {};

    const badge = v.match
      ? '<span class="ok">✓ 交叉验证通过</span>'
      : (!v.sufficient
        ? '<span class="bad">△ 锚点过少，验证不足</span>'
        : (v.ambiguous
          ? '<span class="bad">△ 锚点归属未指明</span>'
          : (v.rounded
            ? `<span class="bad">△ 仅四舍五入后吻合（最大偏差 ${v.maxDev.toExponential(1)}）</span>`
            : '<span class="bad">✗ 交叉验证失败</span>')));
    let html = `${badge}　锚点 ${v.rows.length} 个，最大偏差 ${v.maxDev.toExponential(2)}（容差 ${AI_VERIFY_EPS}）`;
    if (v.rows.length) {
      html += '<table><tr><th>t</th><th>动点</th><th>AI 锚点</th><th>模拟器</th><th>偏差</th></tr>';
      for (const r of v.rows) {
        html += `<tr><td>${MotionUtils.fmt(r.t)}</td>` +
          `<td>${escapeHtml(r.slot)}${r.note ? `（${escapeHtml(r.note)}）` : ''}</td>` +
          `<td>(${MotionUtils.fmt(r.ai.x)}, ${MotionUtils.fmt(r.ai.y || 0)})</td>` +
          `<td>(${MotionUtils.fmt(r.sim.x)}, ${MotionUtils.fmt(r.sim.y || 0)})</td>` +
          `<td>${r.dev.toExponential(1)}</td></tr>`;
      }
      html += '</table>';
    }
    const warns = v.warnings.concat(aiVer.warnings || []);
    if (warns.length) html += '<div>' + warns.map(w => '⚠ ' + escapeHtml(w)).join('<br>') + '</div>';
    $('ai-verify').innerHTML = html;

    // teaching_script 双格式兼容：数组 = 步骤式（<ol>）；{mode:'dialogue'} = 对话式（气泡）
    const script = data.teaching_script;
    const isDialogue = script && typeof script === 'object' && !Array.isArray(script) && script.mode === 'dialogue';
    let steps = $('ai-steps');
    if (isDialogue && steps.tagName !== 'DIV') {
      const div = document.createElement('div');
      div.id = 'ai-steps';
      div.className = 'tutor-messages';
      steps.replaceWith(div);
      steps = div;
    } else if (!isDialogue && steps.tagName !== 'OL') {
      const ol = document.createElement('ol');
      ol.id = 'ai-steps';
      steps.replaceWith(ol);
      steps = ol;
    }
    steps.innerHTML = '';
    if (isDialogue) {
      (script.dialogue || []).forEach((msg, k) => {
        const isTeacher = msg && msg.role === 'teacher';
        const bubble = document.createElement('div');
        bubble.className = 'tutor-bubble ' + (isTeacher ? 'teacher' : 'student');
        bubble.dataset.step = k;
        bubble.innerHTML =
          `<span class="bubble-avatar">${isTeacher ? '👨‍🏫' : '🙋'}</span>` +
          `<div class="bubble-body"><span class="bubble-name">${isTeacher ? '千问老师' : '学生'}</span>` +
          `<div class="bubble-text">${miniMarkdown(msg && msg.text || '')}</div></div>`;
        steps.appendChild(bubble);
      });
    } else if (Array.isArray(script)) {
      script.forEach((s, k) => {
        const li = document.createElement('li');
        li.textContent = s;
        li.dataset.step = k;
        steps.appendChild(li);
      });
    }
    const sol = data.solution || {};
    $('ai-final').innerHTML =
      (sol.piecewise_functions ? `<div><b>分段函数：</b>${escapeHtml(sol.piecewise_functions)}</div>` : '') +
      (sol.final_answer ? `<div><b>最终答案：</b>${escapeHtml(sol.final_answer)}</div>` : '');

    const explainEl = $('ai-explain');
    const expl = data.explanation;
    if (expl && expl.markdown) {
      explainEl.innerHTML = '<div class="ai-explanation">' + miniMarkdown(expl.markdown) +
        (expl.diagram_hint ? '<p class="diagram-hint">💡 ' + escapeHtml(expl.diagram_hint) + '</p>' : '') +
        '</div>';
      explainEl.hidden = false;
    } else {
      explainEl.innerHTML = '';
      explainEl.hidden = true;
    }

    // 讲解末尾的引导追问：渲染为可点击 chip，点击展开问答
    const fu = $('ai-followup');
    fu.innerHTML = '';
    if (data.followup_question) {
      fu.hidden = false;
      const label = document.createElement('span');
      label.className = 'followup-label';
      label.textContent = '💬 继续思考：';
      const btn = document.createElement('button');
      btn.className = 'followup-btn';
      btn.textContent = data.followup_question;
      btn.addEventListener('click', () => {
        window.AITutor.openWith(data.followup_question, buildTutorContext(data), pendingImage);
      });
      fu.appendChild(label);
      fu.appendChild(btn);
    } else {
      fu.hidden = true;
    }
    return v;
  }

  /** 给小讲堂的上下文摘要：让问答模型知道刚才解的是什么题 */
  function buildTutorContext(data) {
    const sol = data.solution || {};
    const kms = (sol.key_moments || []).map(k =>
      `t=${MotionUtils.fmt(k.t)} ${k.slot || ''} (${MotionUtils.fmt(k.pos && k.pos.x)}, ${MotionUtils.fmt(k.pos && k.pos.y || 0)}) ${k.desc || ''}`);
    return '【刚才的解题结果摘要】\n最终答案：' + (sol.final_answer || '无') +
      '\n分段函数：' + (sol.piecewise_functions || '无') +
      '\n关键时刻：\n' + (kms.join('\n') || '无');
  }

  /* =====================================================================
   * 关键帧巡演：按 AI 的 key_moments 逐帧跳转、高亮并同步讲解
   * ===================================================================== */
  let tour = null;          // {rows, idx, auto}
  let tourBound = false;

  function startTour(rows) {
    if (!rows || !rows.length) return;
    tour = { rows: rows.slice().sort((a, b) => a.t - b.t), idx: -1, auto: false };
    $('tour-bar').hidden = false;
    if (!tourBound) {
      tourBound = true;
      $('tour-prev').addEventListener('click', () => { setTourAuto(false); tourGoto(tour.idx - 1); });
      $('tour-next').addEventListener('click', () => { setTourAuto(false); tourGoto(tour.idx + 1); });
      $('tour-auto').addEventListener('click', () => setTourAuto(!tour.auto));
      $('tour-exit').addEventListener('click', exitTour);
    }
    tourGoto(0);
  }

  function tourGoto(i) {
    if (!tour) return;
    const b = bridge();
    tour.idx = Math.max(0, Math.min(tour.rows.length - 1, i));
    const m = tour.rows[tour.idx];
    b.animator.pause();
    b.animator.setT(m.t);
    b.renderer.tourSlot = m.slot || null;
    $('tour-desc').textContent = `t=${MotionUtils.fmt(m.t)}s　${m.desc || ''}`;
    $('tour-count').textContent = `${tour.idx + 1}/${tour.rows.length}`;
    $('ai-steps').querySelectorAll('[data-step]').forEach(el =>
      el.classList.toggle('tour-active', Number(el.dataset.step) === tour.idx));
    pulseRedraw(1600);
  }

  /** 暂停态下短暂自绘，让巡演高亮环有脉动感（模块级单句柄，自终止，不占用长期 rAF） */
  let pulseHandle = null;
  function pulseRedraw(ms) {
    const renderer = bridge().renderer;
    if (pulseHandle !== null) cancelAnimationFrame(pulseHandle);
    const t0 = performance.now();
    const step = () => {
      renderer.draw(bridge().animator.t);
      pulseHandle = (performance.now() - t0 < ms) ? requestAnimationFrame(step) : null;
    };
    pulseHandle = requestAnimationFrame(step);
  }

  function setTourAuto(on) {
    if (!tour) return;
    tour.auto = on;
    const btn = $('tour-auto');
    btn.classList.toggle('on', on);
    btn.textContent = on ? '⏸ 暂停巡演' : '▶ 自动巡演';
    const a = bridge().animator;
    if (on) a.play(); else a.pause();
  }

  function exitTour() {
    if (!tour) return;
    setTourAuto(false);
    bridge().renderer.tourSlot = null;
    $('tour-bar').hidden = true;
    $('ai-steps').querySelectorAll('.tour-active').forEach(el => el.classList.remove('tour-active'));
    tour = null;
  }

  /** 自动巡演推进：播放中越过下一关键帧时暂停并定格讲解（由 ui.js 的 onTick 每帧调用） */
  function tourTick(t) {
    if (!tour || !tour.auto) return;
    const next = tour.rows[tour.idx + 1];
    if (next && t >= next.t - MOTION_CONST.EPS) {
      tourGoto(tour.idx + 1);
      return;
    }
    const last = tour.rows[tour.rows.length - 1];
    if (tour.idx >= tour.rows.length - 1 && t >= last.t - MOTION_CONST.EPS) setTourAuto(false);
  }

  /* =====================================================================
   * 首页解题结果的落地：?ai=1 + sessionStorage → 建栈 → 讲解 → 巡演
   * ===================================================================== */
  let pendingImage = '';

  async function initAITeach() {
    if (new URLSearchParams(location.search).get('ai') !== '1') return;
    const raw = sessionStorage.getItem('aiPending');
    if (!raw) return;
    let pend;
    try { pend = JSON.parse(raw); } catch (e) { return; }
    pendingImage = pend.image || '';
    const data = pend.solve || {};
    try {
      await applyAIExtracted(data.extracted_params);
    } catch (err) {
      $('ai-teach').hidden = false;
      $('ai-verify').innerHTML = '<span class="bad">参数填入失败：' + escapeHtml(err.message) + '</span>';
      return;
    }
    const v = renderAIResult(data);
    startTour(v.rows);
  }

  /* =====================================================================
   * 对外接口：ui.js 通过它调用 initAITeach 与 tourTick
   * ===================================================================== */
  window.AISim = { initAITeach, tourTick };

})();
