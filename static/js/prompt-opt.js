/* static/js/prompt-opt.js — 提示词优化器（对话式）
   三步后端契约：extract（提取+澄清）→ refine（出成稿）→ revise（多轮续问，基于上一版重出整篇）。
   一条历史记录 = 一段完整对话，续问并回同一条记录。 */
'use strict';

(function () {
  const AC = window.AICommon;
  const $ = AC.$;
  const esc = AC.escapeHtml;
  const MAX_LEN = 8000;        // 与 app.py MAX_PROMPT_INPUT_LEN 成对
  const MAX_INSTR = 2000;      // 与 app.py OPT_REVISE_INSTRUCTION_LEN 成对
  const isTouch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;

  const TPL = {
    code: "帮我做一个待办清单网页应用：可添加/勾选/删除任务，数据存浏览器本地，界面简洁。",
    copy: "为一款主打效率的笔记 App 写一段官网首屏文案，突出「灵感随手记、跨端同步」，语气专业克制，约 80 字。",
    data: "分析这份销售 CSV：按月份统计各区域销售额并给出同比，找出下滑的区域，输出结论 + 3 张图表建议。",
    agent: "做一个能查询知识库并给出引用来源的问答助手：检索→判断是否命中→命中则带出处回答，否则说明未找到。",
  };

  const PH = {
    idle: "粘贴你要给 AI 的提示词，例如：帮我做一个记账小程序，能记收支、有图表……",
    clarify: "可以点上面气泡里的选项，或直接在这里补充说明后发送……",
    chat: "想怎么改？例如「再精简一点」「补一条错误处理要求」「技术栈改成 Vue3」……",
  };

  // ---- 会话状态 ----
  let state = "idle";      // idle | clarify | chat
  let busy = false;
  let original = "";       // 第一步的原始提示词，续问时要带上
  let current = "";        // 当前版本（最近一次成稿）
  let historyId = "";      // 并回哪条记录
  let analysisHost = null; // 澄清题所在气泡（收集答案用）
  let els = {};

  /* ------------------------------------------------------------------ 小工具 */

  function setStatus(t, spinning) {
    els.status.innerHTML = (spinning ? '<span class="spinner"></span> ' : "") + esc(t || "");
  }

  function setState(s) {
    state = s;
    els.input.placeholder = PH[s];
    els.newBtn.hidden = (s === "idle");
    syncSend();
  }

  function syncSend() {
    els.send.disabled = busy || !els.input.value.trim();
  }

  function autosize() {
    els.input.style.height = "auto";
    els.input.style.height = Math.min(els.input.scrollHeight, 168) + "px";
    els.count.textContent = els.input.value.length + " / " + MAX_LEN;
  }

  async function post(url, body) {
    const resp = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json" },
      credentials: "same-origin", body: JSON.stringify(body),
    });
    let data = null;
    try { data = await resp.json(); } catch (e) { data = null; }
    return { resp, data };
  }

  function failMsg(data, resp) {
    if (data && data.error) return data.error;
    if (data && data.raw) return "模型返回异常：" + String(data.raw).slice(0, 120);
    return "请求失败（HTTP " + (resp ? resp.status : "?") + "）";
  }

  /* ------------------------------------------------------------------ 气泡 */

  function addBubble(html, cls) {
    const li = document.createElement("li");
    li.className = "po-msg" + (cls ? " " + cls : "");
    li.innerHTML = html;
    els.msgs.appendChild(li);
    li.scrollIntoView({ behavior: "smooth", block: "nearest" });
    return li;
  }

  function userBubble(text) {
    const li = addBubble('<div class="po-bubble po-bubble-user"></div>', "is-user");
    li.querySelector(".po-bubble-user").textContent = text;
    return li;
  }

  function aiShell(innerHtml, cls) {
    // 状态类挂在 li 上（CSS 里 .po-msg.is-result > .po-bubble-ai 靠它限高），别挂进气泡
    return addBubble(
      '<span class="po-ava">' + AC.qwenMarkSVG(26) + "</span>" +
      '<div class="po-bubble po-bubble-ai">' + innerHtml + "</div>", cls
    );
  }

  function pendingBubble(label) {
    return aiShell(
      '<div class="po-typing" aria-hidden="true"><i></i><i></i><i></i></div>' +
      '<span class="po-pending">' + esc(label) + "</span>", "is-pending");
  }

  /* ------------------------------------------------------------- 澄清气泡 */

  function analysisHtml(a) {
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
    return (
      '<p class="po-summary">' + esc(a.summary || "已读到你的提示词，下面几处最好先敲定。") + "</p>" +
      '<div class="po-keywords">' + (chips || '<span class="po-empty">无关键词</span>') + "</div>" +
      '<details class="po-cols-box"><summary>已写清楚 / 还没说清的地方</summary>' +
        '<div class="po-cols"><div class="po-col"><h4>已写清楚</h4>' + li(a.existing_clarity) + "</div>" +
        '<div class="po-col"><h4>待明确</h4>' + li(a.gaps) + "</div></div></details>" +
      (qs ? '<div class="po-questions">' + qs + "</div>"
          : '<p class="po-flat">这轮没发现必须澄清的点，可以直接出稿。</p>') +
      '<div class="po-acts">' +
        '<button class="btn btn-primary po-gen" type="button">生成优化提示词 →</button>' +
        '<button class="btn po-skip" type="button">跳过澄清直接生成</button>' +
      "</div>"
    );
  }

  function bindAnalysis(host) {
    host.querySelectorAll(".po-question").forEach((qEl) => {
      const sync = () => {
        const checked = qEl.querySelector("input[type=radio]:checked");
        const other = qEl.querySelector(".po-other-input");
        const isOther = !!(checked && checked.dataset.value === "other");
        // 「其他」没被选中时那个自填框根本不该占位，否则看着像必填项
        if (other) { other.disabled = !isOther; other.hidden = !isOther; }
        qEl.classList.toggle("has-other", isOther);
      };
      qEl.addEventListener("change", sync);
      sync();
    });
    host.querySelector(".po-gen").addEventListener("click", () => generate(collectClar(host), false));
    host.querySelector(".po-skip").addEventListener("click", () => generate([], true));
  }

  function collectClar(host) {
    const out = [];
    host.querySelectorAll(".po-questions .po-question").forEach((qEl) => {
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

  /* ------------------------------------------------------------- 结果气泡 */

  function resultHtml(md, notes, round) {
    return (
      '<div class="po-res-head"><span class="po-res-tag">第 ' + round + ' 版</span>' +
        '<span class="po-res-note">' + esc(notes && notes.length ? "本轮改动见下" : "已生成") + "</span></div>" +
      '<div class="po-markdown">' + AC.miniMarkdown(md) + "</div>" +
      (notes && notes.length
        ? '<ul class="po-notes-list">' + notes.map((n) => "<li>" + esc(n) + "</li>").join("") + "</ul>" : "") +
      '<div class="po-acts">' +
        '<button class="btn po-copy" type="button">复制</button>' +
        '<button class="btn btn-primary po-dl" type="button">下载 .md</button>' +
        '<button class="btn po-cmp" type="button" aria-expanded="false">看对比</button>' +
      "</div>" +
      '<div class="po-compare" hidden>' +
        '<div class="po-pane"><h3 class="po-pane-title">你最初给的</h3><pre class="po-original"></pre></div>' +
        '<div class="po-pane"><h3 class="po-pane-title po-pane-title-ok">这一版</h3>' +
          '<div class="po-md po-markdown"></div></div>' +
      "</div>" +
      '<p class="po-next-tip">要继续改就直接说，例如「再精简一点」「验收标准写具体些」。</p>'
    );
  }

  function bindResult(host, md) {
    host.querySelector(".po-copy").addEventListener("click", () => copyText(md));
    host.querySelector(".po-dl").addEventListener("click", () => saveText(md));
    const cmp = host.querySelector(".po-cmp");
    const box = host.querySelector(".po-compare");
    box.querySelector(".po-original").textContent = original || "（这条记录没存原始提示词）";
    box.querySelector(".po-md").innerHTML = AC.miniMarkdown(md);
    cmp.addEventListener("click", () => {
      const open = box.hidden;
      box.hidden = !open;
      cmp.setAttribute("aria-expanded", open ? "true" : "false");
      cmp.textContent = open ? "收起对比" : "看对比";
    });
  }

  /* ---------------------------------------------------------------- 输出与剪贴板 */

  function saveText(md, name) {
    const blob = new Blob([md || ""], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name || "优化提示词.md";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function copyText(md) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(md || "").then(
        () => setStatus("已复制到剪贴板"),
        () => setStatus("复制失败，请用「下载 .md」"));
    } else setStatus("当前非 HTTPS，剪贴板不可用，请用「下载 .md」");
  }

  /* ------------------------------------------------------------------ 请求编排 */

  function lock(on, label) {
    busy = on;
    els.input.disabled = on;
    els.send.disabled = on;
    if (on) setStatus(label, true);
  }

  async function startConversation(text) {
    original = text;
    current = "";
    historyId = "";
    els.empty.hidden = true;
    userBubble(text);
    lock(true, "AI 正在提取要点与澄清问题…（纯文本模型，约十几秒）");
    const typing = pendingBubble("读题中…");
    let resp, data;
    try { ({ resp, data } = await post("/api/ai/optimize_extract", { prompt: text })); }
    catch (e) { typing.remove(); lock(false); setStatus("请求失败：" + e.message); return; }
    typing.remove();
    lock(false);
    if (!resp.ok || !data || !data.ok) { setStatus(failMsg(data, resp)); return; }
    const host = aiShell(analysisHtml(data.data || {}));
    analysisHost = host;
    bindAnalysis(host);
    setState("clarify");
    setStatus("回答上面的澄清问题（可跳过），或直接补充说明后发送");
    els.input.focus();
  }

  async function generate(clar, fromChatText) {
    if (!original) { setStatus("请先给出原始提示词"); return; }
    // 按钮只该按一次：把这一条澄清气泡的操作行收掉，避免重复出稿重复扣点
    if (analysisHost) analysisHost.querySelectorAll(".po-acts").forEach((n) => { n.hidden = true; });
    if (fromChatText) userBubble(fromChatText);
    lock(true, "AI 正在出稿…（约十几秒）");
    const typing = pendingBubble(fromChatText ? "结合你的补充生成中…" : "按你的选择生成中…");
    let resp, data;
    try {
      ({ resp, data } = await post("/api/ai/optimize_refine", { prompt: original, clarifications: clar }));
    } catch (e) { typing.remove(); lock(false); setStatus("请求失败：" + e.message); return; }
    typing.remove();
    lock(false);
    if (!resp.ok || !data || !data.ok) { setStatus(failMsg(data, resp)); return; }
    const d = data.data || {};
    current = d.optimized_markdown || "";
    historyId = data.history_id || "";
    analysisHost = null;
    const host = aiShell(resultHtml(current, d.notes || [], 1), "is-result");
    bindResult(host, current);
    setState("chat");
    setStatus("已生成，可复制或下载；要继续改直接说");
    loadHistory();
  }

  async function revise(text) {
    if (!current) { setStatus("还没有可修改的版本"); return; }
    userBubble(text);
    lock(true, "AI 正在按你的要求改这一版…（约十几秒）");
    const typing = pendingBubble("改稿中…");
    let resp, data;
    try {
      ({ resp, data } = await post("/api/ai/optimize_revise", {
        prompt: original, current: current,
        instruction: text.slice(0, MAX_INSTR), history_id: historyId,
      }));
    } catch (e) { typing.remove(); lock(false); setStatus("请求失败：" + e.message); return; }
    typing.remove();
    lock(false);
    if (!resp.ok || !data || !data.ok) { setStatus(failMsg(data, resp)); return; }
    const d = data.data || {};
    const md = d.optimized_markdown || "";
    if (data.history_id) historyId = data.history_id;
    const round = els.msgs.querySelectorAll(".is-result").length + 1;
    current = md;
    const host = aiShell(resultHtml(md, d.notes || [], round), "is-result");
    bindResult(host, md);
    setStatus("已更新到第 " + round + " 版");
    loadHistory();
  }

  function onSend() {
    const text = els.input.value.trim();
    if (!text || busy) return;
    if (state === "idle") {
      els.input.value = ""; autosize();
      startConversation(text);
    } else if (state === "clarify") {
      // 在澄清阶段打字发送 = 把这句话当成补充说明，连同已点的选项一起出稿
      const clar = analysisHost ? collectClar(analysisHost) : [];
      clar.push({ question: "用户补充说明", answer: text.slice(0, MAX_INSTR) });
      els.input.value = ""; autosize();
      generate(clar, text);
    } else {
      els.input.value = ""; autosize();
      revise(text.length > MAX_INSTR ? text.slice(0, MAX_INSTR) : text);
    }
  }

  function newChat() {
    state = "idle"; busy = false;
    original = ""; current = ""; historyId = ""; analysisHost = null;
    els.msgs.innerHTML = "";
    els.empty.hidden = false;
    els.history.hidden = true;
    els.input.disabled = false;
    els.input.value = ""; autosize();
    setState("idle");
    setStatus("");
    loadHistory();
    els.input.focus();
  }

  /* ------------------------------------------------------------------ 历史记录 */

  function fmtTime(s) { return (s || "").replace(/^\d{4}-/, "").replace(/:\d{2}$/, ""); }

  async function loadHistory() {
    const list = els.histList;
    let resp, data;
    try {
      resp = await fetch("/api/optimizer/history", { credentials: "same-origin" });
      data = await resp.json();
    } catch (e) { return; }
    if (!resp.ok || !data || !data.ok) {
      list.innerHTML = '<li class="po-empty">' + esc((data && data.error) || "记录加载失败") + "</li>";
      els.history.hidden = false;
      return;
    }
    const items = data.items || [];
    if (!items.length) { els.history.hidden = true; return; }
    els.history.hidden = false;
    list.innerHTML = items.map((it) => {
      const turns = it.turn_count ? ' · 共 ' + it.turn_count + ' 轮' : "";
      return '<li class="po-hist-item" data-id="' + esc(it.id) + '">' +
        '<button class="po-hist-open" type="button"><span class="ph-time">' + esc(fmtTime(it.updated_at || it.created_at)) + "</span>" +
        '<span class="ph-title">' + esc(it.title || "（无标题）") + "</span>" +
        '<span class="ph-meta">澄清 ' + it.clar_count + " 轮 · 结果 " + it.result_len + " 字" + turns +
        " · " + esc(it.model || "") + "</span></button>" +
        '<button class="po-hist-del" type="button" title="删除">✕</button></li>';
    }).join("");
    list.querySelectorAll(".po-hist-item").forEach((li) => {
      const id = li.dataset.id;
      li.querySelector(".po-hist-open").addEventListener("click", () => openHistory(id));
      li.querySelector(".po-hist-del").addEventListener("click", () => delHistory(id));
    });
  }

  async function openHistory(id) {
    if (busy) return;
    let resp, data;
    try {
      resp = await fetch("/api/optimizer/history/" + encodeURIComponent(id), { credentials: "same-origin" });
      data = await resp.json();
    } catch (e) { setStatus("读取记录失败"); return; }
    if (!resp.ok || !data || !data.ok) { setStatus((data && data.error) || "读取记录失败"); return; }
    const r = data.record || {};
    els.msgs.innerHTML = "";
    els.empty.hidden = true;
    original = r.original || "";
    current = r.optimized_markdown || "";
    historyId = r.id || "";
    const turns = Array.isArray(r.turns) && r.turns.length
      ? r.turns
      : [{ role: "user", text: original }, { role: "ai", text: current, notes: r.notes || [] }];
    let round = 0;
    turns.forEach((t) => {
      if (t.role === "user") { userBubble(t.text || ""); return; }
      round += 1;
      const host = aiShell(resultHtml(t.text || "", t.notes || [], round), "is-result");
      bindResult(host, t.text || "");
    });
    setState("chat");
    setStatus("已载入这段对话（" + round + " 版），可以直接继续提修改要求");
    els.chat.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function delHistory(id) {
    if (!window.confirm("删除这段对话记录？不可恢复。")) return;
    let resp, data;
    try {
      resp = await fetch("/api/optimizer/history/" + encodeURIComponent(id),
        { method: "DELETE", credentials: "same-origin" });
      data = await resp.json();
    } catch (e) { return; }
    if (!resp.ok || !data || !data.ok) { setStatus((data && data.error) || "删除失败"); return; }
    loadHistory();
  }

  /* ------------------------------------------------------------------ 启动 */

  document.addEventListener("DOMContentLoaded", () => {
    if (!document.getElementById("page-prompt-optimizer")) return;
    els = {
      chat: $("po-chat"), msgs: $("po-msgs"), empty: $("po-empty"),
      input: $("po-input"), send: $("po-send"), status: $("po-status"), count: $("po-count"),
      newBtn: $("po-new"), quick: $("po-quick"),
      history: $("po-history"), histList: $("po-history-list"), histRefresh: $("po-hist-refresh"),
    };
    AC.mountQwenIcons();

    els.input.addEventListener("input", () => { autosize(); syncSend(); });
    els.input.addEventListener("keydown", (e) => {
      // 触屏上回车该换行，发送交给右侧按钮
      if (e.key === "Enter" && !e.shiftKey && !isTouch) { e.preventDefault(); onSend(); }
    });
    $("po-composer").addEventListener("submit", (e) => { e.preventDefault(); onSend(); });
    els.newBtn.addEventListener("click", newChat);
    if (els.histRefresh) els.histRefresh.addEventListener("click", loadHistory);
    els.quick.querySelectorAll("[data-tpl]").forEach((b) => b.addEventListener("click", () => {
      els.input.value = TPL[b.dataset.tpl] || "";
      autosize(); syncSend(); els.input.focus();
      setStatus("已填入模板，点发送开始（也可以先改几个字）");
    }));

    autosize();
    setState("idle");
    loadHistory();
  });
})();
