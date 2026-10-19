/* static/js/prompt-opt.js — 提示词优化器（UI 重构版：三步状态机 + Stepper + 快速模板 + 对比区）
   核心两步 API（/api/ai/optimize_extract、/api/ai/optimize_refine）与字段不变，仅表现与流程编排升级。 */
'use strict';

(function () {
  const AC = window.AICommon;
  const $ = AC.$;
  const MAX_LEN = 8000; // 与 app.py MAX_PROMPT_INPUT_LEN 成对
  let analysis = null;
  let state = "input"; // input | clarify | done

  const TPL = {
    code: "帮我做一个待办清单网页应用：可添加/勾选/删除任务，数据存浏览器本地，界面简洁。",
    copy: "为一款主打效率的笔记 App 写一段官网首屏文案，突出「灵感随手记、跨端同步」，语气专业克制，约 80 字。",
    data: "分析这份销售 CSV：按月份统计各区域销售额并给出同比，找出下滑的区域，输出结论 + 3 张图表建议。",
    agent: "做一个能查询知识库并给出引用来源的问答助手：检索→判断是否命中→命中则带出处回答，否则说明未找到。",
  };

  const setStatus = (t, spinning) => {
    const s = $("po-status"); if (!s) return;
    s.innerHTML = (spinning ? '<span class="spinner"></span> ' : "") + AC.escapeHtml(t || "");
  };

  const setGo = (label, enabled) => {
    const b = $("po-go"); b.textContent = label; b.disabled = !enabled;
  };

  function updateStepper() {
    const steps = document.querySelectorAll("#po-stepper .step");
    const bars = document.querySelectorAll("#po-stepper .step-bar");
    const current = state === "input" ? 1 : state === "clarify" ? 2 : 3;
    steps.forEach((el) => {
      const n = Number(el.dataset.step);
      el.classList.toggle("is-done", n < current || (state === "done" && n <= 3));
      el.classList.toggle("is-current", n === current && state !== "done");
    });
    if (state === "done") steps.forEach((el) => el.classList.add("is-done"));
    bars.forEach((b) => b.classList.toggle("is-done", Number(b.dataset.bar) < current || state === "done"));
  }

  function resetTo(step) {
    state = step;
    if (step === "input") { $("po-analysis").hidden = true; $("po-output").hidden = true; const hv = $("po-history-view"); if (hv) hv.hidden = true; }
    updateStepper();
    setGo(step === "input" ? "提取与澄清 →" : step === "clarify" ? "生成优化提示词 →" : "重新生成 →",
      !(step === "input" && !($("po-input").value.trim())));
  }

  function renderAnalysis(a) {
    const host = $("po-analysis");
    host.hidden = false;
    const esc = AC.escapeHtml;
    const chips = (a.keywords || []).map((k) => '<span class="po-chip-static">' + esc(k) + "</span>").join("");
    const li = (arr) => (arr && arr.length)
      ? "<ul>" + arr.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>"
      : '<p class="po-empty">无</p>';
    const qs = (a.questions || []).map((q, i) => {
      const opts = (q.options || []).map((o) =>
        '<label class="po-opt"><input type="radio" name="' + esc(q.id) +
        '" value="' + esc(o.label) + '" data-value="' + esc(o.value) + '">' + esc(o.label) + "</label>"
      ).join("");
      return '<div class="po-question" data-qid="' + esc(q.id) + '">' +
        '<div class="po-qhead"><b>' + esc(q.topic || ("问题" + (i + 1))) + "</b> " + esc(q.question) + "</div>" +
        '<div class="po-opts">' + opts + "</div>" +
        '<input class="po-other-input" type="text" placeholder="选择「其他」时填写你的答案" disabled>' +
        "</div>";
    }).join("");
    host.innerHTML =
      '<h3 class="po-card-title">第一步 · 提取与澄清</h3>' +
      '<p class="po-summary">' + esc(a.summary || "") + "</p>" +
      '<div class="po-keywords">' + (chips || '<span class="po-empty">无关键词</span>') + "</div>" +
      '<div class="po-cols"><div class="po-col"><h4>已写清楚</h4>' + li(a.existing_clarity) + "</div>" +
      '<div class="po-col"><h4>待明确</h4>' + li(a.gaps) + "</div></div>" +
      '<h4 class="po-sub-title">澄清问题（可选答，留「其他」可自填）</h4>' +
      (qs ? '<div id="po-questions">' + qs + "</div>" : '<p class="po-empty">AI 认为无需额外澄清，可直接生成。</p>');
    host.querySelectorAll(".po-question").forEach((qEl) => {
      qEl.addEventListener("change", () => {
        const checked = qEl.querySelector("input[type=radio]:checked");
        const other = qEl.querySelector(".po-other-input");
        if (other) other.disabled = !(checked && checked.dataset.value === "other");
      });
    });
  }

  function showSkeleton(hostId, lines) {
    const host = $(hostId); host.hidden = false;
    host.innerHTML = '<div class="po-loading"><span class="spinner"></span><span>AI 正在优化中…</span></div>' +
      Array.from({ length: lines || 3 }).map(() => '<div class="skeleton sk-line"></div>').join("");
  }

  function collectClarifications() {
    const out = [];
    document.querySelectorAll("#po-questions .po-question").forEach((qEl) => {
      const checked = qEl.querySelector("input[type=radio]:checked");
      if (!checked) return;
      let ans;
      if (checked.dataset.value === "other") {
        const other = qEl.querySelector(".po-other-input");
        ans = (other && other.value.trim()) || checked.value;
      } else ans = checked.value;
      const head = qEl.querySelector(".po-qhead");
      out.push({ question: head ? head.textContent.trim() : qEl.dataset.qid, answer: ans });
    });
    return out;
  }

  async function doExtract() {
    const prompt = ($("po-input").value || "").trim();
    if (!prompt) { setStatus("请先粘贴需要优化的提示词"); return; }
    setGo("提取与澄清 →", false);
    showSkeleton("po-analysis", 3); $("po-output").hidden = true;
    setStatus("分析中…（视觉无关，纯文本模型约十几秒）", true);
    let resp, body;
    try {
      resp = await fetch("/api/ai/optimize_extract", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt }) });
      body = await resp.json();
    } catch (err) { setStatus("请求失败：" + err.message); setGo("提取与澄清 →", true); $("po-analysis").hidden = true; return; }
    if (!resp.ok || !body || !body.ok) { setStatus((body && body.error) || ("HTTP " + resp.status)); setGo("提取与澄清 →", true); $("po-analysis").hidden = true; return; }
    analysis = body.data;
    renderAnalysis(analysis);
    state = "clarify"; updateStepper(); setGo("生成优化提示词 →", true);
    setStatus("第一步完成：回答澄清问题（可留空跳过），再点「生成优化提示词」");
  }

  async function doRefine() {
    const prompt = ($("po-input").value || "").trim();
    if (!prompt) { setStatus("缺少原始提示词"); return; }
    const clar = collectClarifications();
    setGo(state === "done" ? "重新生成 →" : "生成优化提示词 →", false);
    showSkeleton("po-output", 4);
    setStatus("润色生成中…（约十几秒）", true);
    let resp, body;
    try {
      resp = await fetch("/api/ai/optimize_refine", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt, clarifications: clar }) });
      body = await resp.json();
    } catch (err) { setStatus("请求失败：" + err.message); setGo("生成优化提示词 →", true); $("po-output").hidden = true; return; }
    if (!resp.ok || !body || !body.ok) { setStatus((body && body.error) || ("HTTP " + resp.status)); setGo("生成优化提示词 →", true); $("po-output").hidden = true; return; }
    const md = (body.data && body.data.optimized_markdown) || "";
    $("po-original").textContent = prompt;
    $("po-md-source").textContent = md;
    $("po-markdown").innerHTML = AC.miniMarkdown(md);
    const notes = (body.data && body.data.notes) || [];
    $("po-notes").innerHTML = notes.length
      ? '<h4>改动说明</h4><ul>' + notes.map((n) => "<li>" + AC.escapeHtml(n) + "</li>").join("") + "</ul>"
      : "";
    $("po-output").hidden = false;
    const hv = $("po-history-view"); if (hv) hv.hidden = true;
    state = "done"; updateStepper(); setGo("重新生成 →", true);
    setStatus("已生成，可复制或下载 .md");
    loadHistory();
  }

  function onGo() { if (state === "input") doExtract(); else doRefine(); }

  function saveText(md, name) {
    const blob = new Blob([md || ""], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = name || "优化提示词.md";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function copyText(md) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(md || "").then(() => setStatus("已复制到剪贴板"), () => setStatus("复制失败，请用「下载 .md」"));
    } else setStatus("当前非 HTTPS，剪贴板不可用，请用「下载 .md」");
  }
  function download() { saveText($("po-md-source").textContent || ""); }
  function copy() { copyText($("po-md-source").textContent || ""); }

  // ---- 历史对话记录 ----
  let hvMd = "";
  function fmtTime(s) { return (s || "").replace(/^\d{4}-/, "").replace(/:\d{2}$/, ""); }

  async function loadHistory() {
    const list = $("po-history-list"); if (!list) return;
    list.innerHTML = '<li class="po-empty">加载中…</li>';
    let resp, body;
    try { resp = await fetch("/api/optimizer/history", { credentials: "same-origin" }); body = await resp.json(); }
    catch (e) { list.innerHTML = '<li class="po-empty">加载失败</li>'; return; }
    if (!resp.ok || !body || !body.ok) { list.innerHTML = '<li class="po-empty">' + AC.escapeHtml((body && body.error) || "加载失败") + "</li>"; return; }
    const items = body.items || [];
    if (!items.length) { list.innerHTML = '<li class="po-empty">还没有记录，先完成一次优化吧。</li>'; return; }
    list.innerHTML = items.map((it) =>
      '<li class="po-hist-item" data-id="' + AC.escapeHtml(it.id) + '">' +
      '<button class="po-hist-open" type="button"><span class="ph-time">' + AC.escapeHtml(fmtTime(it.created_at)) + "</span>" +
      '<span class="ph-title">' + AC.escapeHtml(it.title || "（无标题）") + "</span>" +
      '<span class="ph-meta">原始 ' + it.original_len + " 字 · 澄清 " + it.clar_count + " · " + AC.escapeHtml(it.model || "") + "</span></button>" +
      '<button class="po-hist-del" type="button" title="删除">✕</button></li>').join("");
    list.querySelectorAll(".po-hist-item").forEach((li) => {
      const id = li.dataset.id;
      li.querySelector(".po-hist-open").addEventListener("click", () => openHistory(id));
      li.querySelector(".po-hist-del").addEventListener("click", () => delHistory(id));
    });
  }

  async function openHistory(id) {
    let resp, body;
    try { resp = await fetch("/api/optimizer/history/" + encodeURIComponent(id), { credentials: "same-origin" }); body = await resp.json(); }
    catch (e) { setStatus("读取记录失败"); return; }
    if (!resp.ok || !body || !body.ok) { setStatus((body && body.error) || "读取记录失败"); return; }
    const r = body.record;
    hvMd = r.optimized_markdown || "";
    $("po-hv-title").textContent = "记录详情 · " + (r.created_at || "");
    $("po-hv-original").textContent = r.original || "";
    $("po-hv-markdown").innerHTML = AC.miniMarkdown(hvMd);
    const clar = r.clarifications || [];
    $("po-hv-clar").innerHTML = clar.length
      ? "<h4>当时的澄清问答</h4><ul>" + clar.map((c) => "<li>" + AC.escapeHtml(c.question) + " → " + AC.escapeHtml(c.answer) + "</li>").join("") + "</ul>"
      : "";
    const notes = r.notes || [];
    $("po-hv-notes").innerHTML = notes.length ? "<h4>改动说明</h4><ul>" + notes.map((n) => "<li>" + AC.escapeHtml(n) + "</li>").join("") + "</ul>" : "";
    $("po-history-view").hidden = false;
    $("po-output").hidden = true;
    $("po-history-view").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function delHistory(id) {
    if (!window.confirm("删除这条优化记录？不可恢复。")) return;
    let resp, body;
    try { resp = await fetch("/api/optimizer/history/" + encodeURIComponent(id), { method: "DELETE", credentials: "same-origin" }); body = await resp.json(); }
    catch (e) { return; }
    if (!resp.ok || !body || !body.ok) { setStatus((body && body.error) || "删除失败"); return; }
    loadHistory();
  }


  function updateCount() {
    const inp = $("po-input");
    $("po-count").textContent = inp.value.length + " / " + MAX_LEN;
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (!document.getElementById("page-prompt-optimizer")) return;
    AC.mountQwenIcons();
    const inp = $("po-input");
    inp.addEventListener("input", () => {
      updateCount();
      const has = !!inp.value.trim();
      if (state !== "input") { resetTo("input"); }
      else setGo("提取与澄清 →", has);
    });
    $("po-go").addEventListener("click", onGo);
    $("po-download").addEventListener("click", download);
    $("po-copy").addEventListener("click", copy);
    if ($("po-hist-refresh")) $("po-hist-refresh").addEventListener("click", loadHistory);
    if ($("po-hv-copy")) $("po-hv-copy").addEventListener("click", () => copyText(hvMd));
    if ($("po-hv-download")) $("po-hv-download").addEventListener("click", () => saveText(hvMd));
    if ($("po-hv-close")) $("po-hv-close").addEventListener("click", () => { $("po-history-view").hidden = true; });
    $("po-quick").querySelectorAll("[data-tpl]").forEach((b) => b.addEventListener("click", () => {
      inp.value = TPL[b.dataset.tpl] || "";
      updateCount(); resetTo("input"); setGo("提取与澄清 →", true);
      inp.focus();
    }));
    updateCount(); updateStepper(); setGo("提取与澄清 →", false);
    loadHistory();
  });
})();
