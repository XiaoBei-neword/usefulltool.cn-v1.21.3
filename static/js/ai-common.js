/* static/js/ai-common.js — 首页与模拟器共用的 AI 输入 / 渲染工具 */
'use strict';

window.AICommon = (function () {
  const $ = (id) => document.getElementById(id);

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  /* ---------------------------------------------------------------------
   * LaTeX → 纯文本：模型讲解常带 $..$ \frac \times 等记号，
   * 本站无公式渲染器，统一在渲染前降级为可读 Unicode 文本。
   * ------------------------------------------------------------------- */
  const LATEX_CMDS = {
    times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓',
    le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
    approx: '≈', sim: '∼', infty: '∞', propto: '∝',
    Rightarrow: '⇒', rightarrow: '→', to: '→',
    Leftarrow: '⇐', leftarrow: '←',
    Leftrightarrow: '⇔', leftrightarrow: '↔',
    pi: 'π', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ',
    theta: 'θ', lambda: 'λ', mu: 'μ', sigma: 'σ', omega: 'ω',
    angle: '∠', circ: '°', degree: '°', perp: '⊥', parallel: '∥',
    because: '∵', therefore: '∴',
    mid: '∣', in: '∈', notin: '∉', varnothing: '∅',
    cup: '∪', cap: '∩', subset: '⊂', supset: '⊃',
    triangle: '△', square: '□', ldots: '…', cdots: '⋯',
  };
  const SUP_CHARS = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', 'n': 'ⁿ', 't': 'ᵗ' };
  const SUB_CHARS = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋' };
  const mapChars = (s, table) => {
    let out = '';
    for (const ch of s) {
      if (!table[ch]) return null;
      out += table[ch];
    }
    return out;
  };

  function plainMath(src) {
    if (!src) return '';
    let s = String(src);
    // 数学定界符：整段公式换行独立，行内公式直接取内容
    s = s.replace(/\$\$([\s\S]*?)\$\$/g, '\n$1\n')
         .replace(/\\\[([\s\S]*?)\\\]/g, '\n$1\n')
         .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
         .replace(/\$([^$\n]+)\$/g, '$1');
    // 分式 / 根号允许多层嵌套，逐轮展开最内层
    for (let i = 0; i < 8; i++) {
      const prev = s;
      s = s.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1)/($2)')
           .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)');
      if (s === prev) break;
    }
    s = s.replace(/\\sqrt\s*([A-Za-z0-9])/g, '√$1');
    // 伸缩定界符 \left| \right) \left. 等
    s = s.replace(/\\(?:left|right|[bB]igg?[lrm]?)\s*\./g, '')
         .replace(/\\(?:left|right|[bB]igg?[lrm]?)\s*(\\?[|()[\]{}])/g,
           (m, d) => d.replace('\\', ''));
    // 间距与排版命令
    s = s.replace(/\\qquad/g, '　').replace(/\\quad/g, ' ')
         .replace(/\\[,;:!]/g, ' ').replace(/\\ /g, ' ');
    // 纯文本包裹/装饰命令取内容
    s = s.replace(/\\(?:text|mathrm|operatorname|mathbf|mathit|boldsymbol|boxed|overrightarrow|overleftarrow|overline|underline|vec|hat|bar|widehat|dot|ddot)\{([^{}]*)\}/g, '$1');
    // 转义字符（含 LaTeX 字面花括号）
    s = s.replace(/\\([%&#_{}])/g, '$1');
    // 度数上标特例：^\circ / ^{\circ} → °（先于通用命令替换，避免留下 30^° ）
    s = s.replace(/\^\{?\\(?:circ|degree)\}?/g, '°');
    // 字母命令查表替换；未收录的去掉反斜杠留字母，避免 \xxx 直接砸到学生脸上
    s = s.replace(/\\([A-Za-z]+)/g, (m, name) => LATEX_CMDS[name] || name);
    // 上下标：^{...} / ^x 尽量转 Unicode，转不了退回 ^(...) / ^x 形式
    s = s.replace(/\^\{([^{}]*)\}/g, (m, g) => mapChars(g, SUP_CHARS) || `^(${g})`)
         .replace(/\^([0-9nt+\-])/g, (m, c) => SUP_CHARS[c] || `^${c}`)
         .replace(/_\{([^{}]*)\}/g, (m, g) => mapChars(g, SUB_CHARS) || `_${g}`)
         .replace(/_([0-9])/g, (m, c) => SUB_CHARS[c]);
    return s;
  }

  /** 极简 Markdown → HTML（仅处理 ##/### 标题、**粗体**、`代码`、换行）；先转义防 XSS */
  function miniMarkdown(src) {
    if (!src) return '';
    return String(plainMath(src))
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/^### (.+)$/gm, '<h4>$1</h4>')
      .replace(/^## (.+)$/gm, '<h3>$1</h3>')
      .replace(/^# (.+)$/gm, '<h2>$1</h2>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\n{2,}/g, '</p><p>')
      .replace(/\n/g, '<br>')
      .replace(/^(?!<h)(.*)$/, '<p>$1</p>');
  }

  /**
   * 客户端图片压缩：大图缩放到 maxDim 并转 JPEG，小图直接通过。
   * 保留 PNG 截图（文字题 < 200KB）的清晰度以保证 OCR 质量。
   * @param {File} file
   * @returns {Promise<File>}
   */
  async function compressImage(file) {
    if (file.size < 200 * 1024) return file;
    try {
      const bitmap = await createImageBitmap(file);
      const maxDim = 1600;
      const w = bitmap.width, h = bitmap.height;
      const scale = Math.min(1, maxDim / Math.max(w, h));
      if (scale === 1 && file.type === 'image/jpeg' && file.size < 800 * 1024) return file;
      const cw = Math.round(w * scale), ch = Math.round(h * scale);
      const canvas = new OffscreenCanvas(cw, ch);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0, cw, ch);
      bitmap.close();
      let blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      if (blob.size > 800 * 1024) {
        blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.6 });
      }
      return new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg', lastModified: Date.now() });
    } catch (e) {
      console.warn('[compressImage] 降级为原图上传:', e.message);
      return file;
    }
  }

  function fmtSize(b) {
    return b > 1024 * 1024 ? (b / 1024 / 1024).toFixed(1) + 'MB' : (b / 1024).toFixed(0) + 'KB';
  }

  /** 显示压缩前后大小对比（仅当实际压缩了才显示） */
  function showCompressHint(statusEl, original, compressed) {
    if (!statusEl || compressed === original) return;
    statusEl.textContent = `图片已压缩：${fmtSize(original.size)} → ${fmtSize(compressed.size)}`;
    setTimeout(() => {
      if (statusEl.textContent.includes('图片已压缩')) statusEl.textContent = '';
    }, 3000);
  }

  function readImageAsDataURL(file) {
    return new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(file);
    });
  }

  /**
   * 绑定上传三条路径（点击选择 / 拖拽 / Ctrl+V 粘贴）。
   * @param {{zoneSel:string, fileId:string, previewId:string, statusId?:string, onImage:function}} opts
   * @returns {{set:function}} set(dataURL) 可外部直接置图
   */
  function bindUpload(opts) {
    const zone = document.querySelector(opts.zoneSel);
    const fileIn = $(opts.fileId);
    const preview = $(opts.previewId);
    const status = opts.statusId ? $(opts.statusId) : null;
    const set = (dataURL) => {
      if (preview) { preview.src = dataURL; preview.hidden = false; }
      if (zone) zone.classList.add('has-image');
      opts.onImage(dataURL);
    };
    const take = async (f) => {
      if (!f) return;
      const c = await compressImage(f);
      showCompressHint(status, f, c);
      set(await readImageAsDataURL(c));
    };
    if (fileIn) fileIn.addEventListener('change', (e) => take(e.target.files && e.target.files[0]));
    if (zone) {
      zone.addEventListener('click', () => { if (fileIn) fileIn.click(); });
      zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag-over'); });
      zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
      zone.addEventListener('drop', (e) => {
        e.preventDefault(); zone.classList.remove('drag-over');
        const f = e.dataTransfer.files && e.dataTransfer.files[0];
        if (f && f.type.startsWith('image/')) take(f);
      });
    }
    window.addEventListener('paste', (e) => {
      const items = (e.clipboardData || {}).items || [];
      for (const it of items) {
        if (it.type && it.type.indexOf('image') === 0) {
          take(it.getAsFile());
          e.preventDefault();
          break;
        }
      }
    });
    return { set };
  }

  /* ---------------------------------------------------------------------
   * 千问抽象标：渐变圆盘 + 旋转旋涡 + 轨道点（非文字标）
   * ------------------------------------------------------------------- */
  let svgUid = 0;
  function qwenMarkSVG(size) {
    const id = 'qwg' + (++svgUid);
    const s = Number(size) || 36;
    return `<svg class="qwen-mark" width="${s}" height="${s}" viewBox="0 0 64 64" aria-hidden="true">` +
      `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">` +
      `<stop offset="0" stop-color="#8f7bff"/><stop offset=".55" stop-color="#615ced"/>` +
      `<stop offset="1" stop-color="#2fb9e8"/></linearGradient></defs>` +
      `<circle cx="32" cy="32" r="30" fill="url(#${id})"/>` +
      `<g class="qw-swirl">` +
      `<path d="M32 13a19 19 0 1 0 19 19" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/>` +
      `<path d="M32 23a9 9 0 1 1-9 9" fill="none" stroke="#fff" stroke-width="4.5" stroke-linecap="round" opacity=".8"/>` +
      `</g><circle class="qw-dot" cx="46" cy="46" r="5.5" fill="#fff"/></svg>`;
  }

  /** 把图标注入所有 [data-qwen-icon] 容器（属性值=像素尺寸，缺省 36） */
  function mountQwenIcons() {
    document.querySelectorAll('[data-qwen-icon]').forEach((el) => {
      el.className = (el.className + ' qwen-orb').trim();
      el.innerHTML = qwenMarkSVG(el.getAttribute('data-qwen-icon'));
    });
  }

  return {
    $, escapeHtml, miniMarkdown, plainMath, compressImage, showCompressHint,
    readImageAsDataURL, bindUpload, qwenMarkSVG, mountQwenIcons,
  };
})();
