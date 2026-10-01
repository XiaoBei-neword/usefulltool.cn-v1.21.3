/* static/js/ai-tutor.js — 千问小讲堂：讲解区内的追问问答（/api/ai/tutor 多轮对话） */
'use strict';

(function () {
  const AC = window.AICommon;
  const $ = AC.$;

  let messages = [];      // [{role: 'user'|'assistant', content}]
  let image = '';         // 题目图片 dataURL（仅首轮随请求发送）
  let imageSent = false;
  let sending = false;
  let bubbleId = 0;

  function appendBubble(role, text, isLoading, isMarkdown) {
    const container = $('tutor-messages');
    if (!container) return null;
    const id = 'bubble-' + (++bubbleId);
    const div = document.createElement('div');
    div.id = id;
    div.className = 'tutor-bubble ' + (role === 'user' ? 'student' : 'teacher') +
      (isLoading ? ' loading' : '');
    const isUser = role === 'user';
    div.innerHTML =
      `<span class="bubble-avatar">${isUser ? '🙋' : '👨‍🏫'}</span>` +
      `<div class="bubble-body"><span class="bubble-name">${isUser ? '我' : '千问老师'}</span>` +
      `<div class="bubble-text">${isMarkdown ? AC.miniMarkdown(text) : AC.escapeHtml(text).replace(/\n/g, '<br>')}</div></div>`;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
    return id;
  }

  function removeBubble(id) {
    const el = id && document.getElementById(id);
    if (el) el.remove();
  }

  function appendFollowup(question) {
    const container = $('tutor-messages');
    if (!container || !question) return;
    const div = document.createElement('div');
    div.className = 'tutor-followup';
    const label = document.createElement('span');
    label.className = 'followup-label';
    label.textContent = '💬 引导问题：';
    const btn = document.createElement('button');
    btn.className = 'followup-btn';
    btn.textContent = question;
    btn.addEventListener('click', () => {
      div.remove();
      const input = $('tutor-input');
      input.value = question;
      send();
    });
    div.appendChild(label);
    div.appendChild(btn);
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
  }

  function updateProgress(stage, progress) {
    if (!progress) return;
    let el = $('tutor-progress');
    if (!el) {
      el = document.createElement('div');
      el.id = 'tutor-progress';
      el.className = 'tutor-progress';
      $('tutor-messages').prepend(el);
    }
    el.textContent = `📍 ${stage || ''}（${progress}）`;
  }

  function setSending(state) {
    sending = state;
    $('tutor-send').disabled = state;
    $('tutor-input').disabled = state;
  }

  async function requestReply() {
    const loadingId = appendBubble('assistant', '思考中…', true);
    setSending(true);
    const payload = { messages: messages.slice(-20) };
    if (image && !imageSent) { payload.image = image; imageSent = true; }
    try {
      const resp = await fetch('/api/ai/tutor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await resp.json().catch(() => null);
      removeBubble(loadingId);
      if (result && result.ok && result.data) {
        const reply = result.data.reply || '（无回复）';
        appendBubble('assistant', reply, false, true);
        messages.push({ role: 'assistant', content: reply });
        appendFollowup(result.data.followup_question);
        updateProgress(result.data.stage, result.data.progress);
      } else {
        appendBubble('assistant', '⚠️ ' + ((result && result.error) || '请求失败，请重试'));
      }
    } catch (err) {
      removeBubble(loadingId);
      appendBubble('assistant', '⚠️ 网络错误：' + err.message);
    } finally {
      setSending(false);
      $('tutor-input').focus();
    }
  }

  function send() {
    if (sending) return;
    const input = $('tutor-input');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    appendBubble('user', text);
    messages.push({ role: 'user', content: text });
    requestReply();
  }

  /**
   * 展开问答区并以 question 作为学生首问发起一轮对话。
   * @param {string} question 引导问题（来自解题结果的 followup_question 或用户点击）
   * @param {string} context 解题结果摘要，作为教师开场上下文
   * @param {string} img 题目图片 dataURL（可空）
   */
  function openWith(question, context, img) {
    const wrap = $('tutor-wrap');
    if (!wrap) return;
    wrap.hidden = false;
    image = img || '';
    if (messages.length === 0 && context) {
      messages.push({ role: 'assistant', content: context });
      appendBubble('assistant', context, false, true);
    }
    appendBubble('user', question);
    messages.push({ role: 'user', content: question });
    requestReply();
    wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function init() {
    const sendBtn = $('tutor-send');
    const input = $('tutor-input');
    if (!sendBtn || !input) return;
    sendBtn.addEventListener('click', send);
    input.addEventListener('keypress', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
  window.AITutor = { openWith, isSending: () => sending };
})();
