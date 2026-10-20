/* static/js/text-tools.js — 文本处理小工具：纯前端逻辑 */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const input = $('#tt-input');
  const output = $('#tt-output');
  const findEl = $('#tt-find');
  const replaceEl = $('#tt-replace');

  function getLines(text) {
    // 保留空行语义：按 \n 拆，末行无换行符时不产生额外空字符串
    if (text === '') return [];
    return text.split('\n');
  }

  function updateStats() {
    const text = input.value;
    const lines = getLines(text);
    const nonBlank = lines.filter((l) => l.trim() !== '').length;
    const words = text.trim() === '' ? 0 : text.trim().split(/\s+/).length;

    $('#st-chars').textContent = text.length.toLocaleString();
    $('#st-words').textContent = words.toLocaleString();
    $('#st-lines').textContent = lines.length.toLocaleString();
    $('#st-noblank').textContent = nonBlank.toLocaleString();
  }

  function setOut(value, prefix) {
    output.value = value;
    output.dataset.from = prefix || 'result';
  }

  function readIn() {
    return input.value;
  }

  function toast(message) {
    let el = $('#tt-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'tt-toast';
      el.className = 'tt-toast';
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add('is-shown');
    window.clearTimeout(el._t);
    el._t = window.setTimeout(() => el.classList.remove('is-shown'), 1600);
  }

  const ACTIONS = {
    trim: (s) => s.trim(),
    upper: (s) => s.toUpperCase(),
    lower: (s) => s.toLowerCase(),
    reverse: (s) => Array.from(s).reverse().join(''),
    cap: (s) => s.replace(/[^\s\u4e00-\u9fa5]+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()),
    'remove-blank': (s) => getLines(s).filter((l) => l.trim() !== '').join('\n'),
    collapse: (s) => getLines(s).reduce((acc, line) => {
      if (line.trim() === '' && acc.length && acc[acc.length - 1].trim() === '') return acc;
      acc.push(line);
      return acc;
    }, []).join('\n'),
    dedupe: (s) => {
      const lines = getLines(s);
      const seen = new Set();
      return lines.filter((l) => {
        if (seen.has(l)) return false;
        seen.add(l);
        return true;
      }).join('\n');
    },
    sort: (s) => getLines(s).slice().sort((a, b) => a.localeCompare(b, 'zh-CN')).join('\n'),
    'sort-desc': (s) => getLines(s).slice().sort((a, b) => b.localeCompare(a, 'zh-CN')).join('\n'),
    replace: (s) => {
      const f = findEl.value;
      if (f === '') { toast('请先在「查找」框输入内容'); return s; }
      const r = replaceEl.value;
      return s.split(f).join(r);
    },
  };

  function applyAction(name) {
    const fn = ACTIONS[name];
    if (!fn) return;
    const before = readIn();
    const after = fn(before);
    if (after !== undefined) setOut(after, name);
  }

  input.addEventListener('input', updateStats);

  document.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', () => applyAction(btn.dataset.act));
  });

  $('#tt-copy').addEventListener('click', async () => {
    if (!output.value) { toast('结果为空，没什么可复制的'); return; }
    try {
      await navigator.clipboard.writeText(output.value);
      toast('已复制到剪贴板');
    } catch (e) {
      output.select();
      document.execCommand('copy');
      toast('已尝试复制');
    }
  });

  $('#tt-download').addEventListener('click', () => {
    if (!output.value) { toast('结果为空，无法下载'); return; }
    const blob = new Blob([output.value.replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'text-tools-result.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast('已开始下载');
  });

  $('#tt-clear').addEventListener('click', () => {
    input.value = '';
    output.value = '';
    findEl.value = '';
    replaceEl.value = '';
    updateStats();
    toast('已清空');
  });

  // 初始化
  updateStats();
})();
