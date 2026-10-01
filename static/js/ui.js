/* static/js/ui.js — 首页 ALT 多选逻辑 + 模拟器 UI（参数面板生成、融合栈、播放控制） */
'use strict';

(function () {

  /* =====================================================================
   * 首页：模板卡片选择（单击单选进入 / ALT+单击多选融合）
   * ===================================================================== */
  function initIndexPage() {
    const cards = Array.from(document.querySelectorAll('.tpl-card'));
    const selText = document.getElementById('sel-text');
    const btnClear = document.getElementById('btn-clear');
    const btnEnter = document.getElementById('btn-enter');
    const selection = []; // 已选模板 id，数组顺序即融合顺序

    const groupOf = (id) => {
      const c = cards.find(x => x.dataset.id === id);
      return c ? c.dataset.conflict : '';
    };

    function renderSelection() {
      cards.forEach((c) => {
        const idx = selection.indexOf(c.dataset.id);
        const badge = c.querySelector('.sel-badge');
        if (idx >= 0) {
          c.classList.add('selected');
          badge.hidden = false;
          badge.textContent = String(idx + 1); // 融合顺序即执行顺序
        } else {
          c.classList.remove('selected');
          badge.hidden = true;
        }
      });
      selText.textContent = `已选 ${selection.length} 个模板（按住 ALT 可多选）`;
      btnEnter.href = selection.length
        ? '/simulator?ids=' + selection.join(',')
        : '/simulator';
    }

    cards.forEach((card) => {
      card.addEventListener('click', (e) => {
        const id = card.dataset.id;
        if (!e.altKey) {
          // 单击 = 单选并直接进入模拟器
          window.location.href = '/simulator?ids=' + id;
          return;
        }
        // ALT + 单击 = 追加/取消选中
        const idx = selection.indexOf(id);
        if (idx >= 0) {
          selection.splice(idx, 1);
        } else {
          if (card.dataset.combinable === 'false' && selection.length > 0) {
            alert(`「${card.dataset.name}」不支持与其他模板融合，请单独单击进入。`);
            return;
          }
          // conflictGroup 相同（路径形状类模板）→ 禁止同时选中
          const group = card.dataset.conflict;
          if (group) {
            const clash = selection.find(s => groupOf(s) === group);
            if (clash != null) {
              const clashCard = cards.find(x => x.dataset.id === clash);
              alert(`「${card.dataset.name}」与「${clashCard.dataset.name}」属于同一冲突组「${group}」，不能同时选择。`);
              return;
            }
          }
          selection.push(id);
        }
        renderSelection();
      });
    });

    btnClear.addEventListener('click', () => {
      selection.length = 0;
      renderSelection();
    });

    renderSelection();
  }

  /* =====================================================================
   * 模拟器页面
   * ===================================================================== */
  let metaById = {};      // id → 模板元数据（params schema 等）
  let engine = null;      // FusionEngine
  let axis = null;
  let renderer = null;
  let animator = null;
  let userT = null;       // 用户手动设置的总时长（结构性变更后重置为 null）
  let uidSeed = 1;
  let scrubbing = false;  // 正在拖拽时间轴滑块
  let lastLogCount = -1;  // 事件日志条数缓存（变化时才重建 DOM）
  let foldDragState = null; // 折点拖拽内部状态（调试钩子用）

  const $ = (id) => document.getElementById(id);

  function showError(msg) {
    const overlay = $('error-overlay');
    $('error-msg').textContent = msg || '未知错误';
    overlay.hidden = false;
  }

  /** 从 schema 取默认参数（segments 默认值可能是数组） */
  function defaultsFrom(meta) {
    const o = {};
    for (const p of meta.params) o[p.key] = p.default;
    return o;
  }

  /** 动点名缺省 = 槽位字母（t_meet 第二动点名 = 下一字母槽）；槽位本身由 /api/preset 统一分配 */
  function fillDefaultNames(entries) {
    for (const e of entries) {
      if (!e.pointName) e.pointName = e.slot;
      if (e.id === 't_meet' && !e.pointName2) e.pointName2 = meetSecondarySlot(e.slot);
    }
  }

  async function initSimulator() {
    // 1. 取模板元数据
    let metaList;
    try {
      const res = await fetch('/api/templates');
      metaList = (await res.json()).templates;
    } catch (err) {
      showError('无法加载模板元数据：' + err.message);
      return;
    }
    metaList.forEach(t => { metaById[t.id] = t; });

    // 2. 解析 URL 中的已选模板（顺序即融合顺序）
    const ids = (new URLSearchParams(location.search).get('ids') || 't_uniform')
      .split(',').map(s => s.trim()).filter(Boolean);
    const validIds = ids.filter(id => metaById[id]);
    if (!validIds.length) { showError('URL 中的模板 id 均无效'); return; }

    // 3. 用默认参数调用后端 /api/preset 归一化（校验 + 默认值填充）
    const paramsIn = {};
    validIds.forEach(id => { paramsIn[id] = defaultsFrom(metaById[id]); });
    let preset;
    try {
      const res = await fetch('/api/preset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: validIds, params: paramsIn }),
      });
      preset = await res.json();
      if (!res.ok || !preset.ok) throw new Error(preset.error || `HTTP ${res.status}`);
    } catch (err) {
      showError('配置校验失败：' + err.message);
      return;
    }

    // 4. 构建融合栈（槽位以后端回传为准，不做本地分配）
    if (preset.entries.some(pe => !pe.slot)) { showError('配置校验失败：后端未回传槽位'); return; }
    const entries = preset.entries.map(pe => ({
      uid: uidSeed++,
      id: pe.id,
      name: metaById[pe.id].name,
      params: pe.params,
      enabled: true,
      slot: pe.slot,
      pointName: null,   // 自定义动点名（默认槽位字母）
      pointName2: null,  // t_meet 第二动点名（默认另一槽位字母）
    }));
    fillDefaultNames(entries);

    engine = new FusionEngine(entries);
    axis = new Axis();
    renderer = new Renderer($('main-canvas'), axis, engine);
    axis.attachInteractions($('main-canvas'), () => renderer.draw(animator ? animator.t : 0));

    // 5. 初始化总时长
    const T0 = engine.totalDuration(MOTION_CONST.DEFAULT_T);
    animator = new Animator((t) => onTick(t));
    renderer.animator = animator;
    animator.setTotal(T0);
    $('inp-T').value = Math.round(T0 * 100) / 100;
    $('timeline').max = String(Math.round(T0 * 1000));

    // 6. 构建面板并绑定控件
    refreshAll(true);
    bindToolbar();
    bindTimeline();
    AC.mountQwenIcons();
    initAITeach();
    autoFitView();

    // 调试钩子：便于在浏览器控制台检查/驱动内部状态
    window.__simDebug = {
      get axis() { return axis; },
      get engine() { return engine; },
      get animator() { return animator; },
      get renderer() { return renderer; },
      get foldDrag() { return foldDragState; },
      refresh: (structural) => refreshAll(structural !== false),
    };
  }

  /** 重算融合结果；structural=true 时重建融合栈 DOM */
  function refreshAll(structural) {
    engine.buildInstances();
    const Tbase = (userT != null) ? userT : engine.totalDuration(MOTION_CONST.DEFAULT_T);
    engine.setHorizon(Tbase);
    // 结束点：任一动点到达其 endX 时停止所有动点 → 总时长截断到全局停止时刻
    const stopT = engine.stopT;
    const T = (stopT != null) ? Math.min(Tbase, stopT) : Tbase;
    animator.setTotal(T);
    $('inp-T').value = Math.round(T * 100) / 100;
    $('timeline').max = String(Math.round(T * 1000));
    const loopChk = $('chk-loop');
    if (stopT != null) {
      animator.setLoop(false);
      loopChk.checked = false;
      loopChk.disabled = true;
      loopChk.title = '已启用结束点：到达即停止所有动点，不能循环';
    } else {
      loopChk.disabled = false;
      loopChk.title = '';
    }
    if (structural) buildStackPanel();
    else updateSummaries();
    renderWarnings();
    if (window.__updateFoldHint) window.__updateFoldHint();
    lastLogCount = -1; // 强制重建事件日志
    renderer.draw(animator.t);
  }

  /** 结构性变更（增删/调序/改绑/启停）后重置用户总时长 */
  function refreshStructural() {
    userT = null;
    refreshAll(true);
  }

  /* ---------- 融合栈面板 ---------- */

  function buildStackPanel() {
    const root = $('fusion-stack');
    root.innerHTML = '';
    engine.entries.forEach((entry, idx) => {
      const box = document.createElement('div');
      box.className = 'stack-entry' + (entry.enabled ? '' : ' disabled');
      box.dataset.uid = String(entry.uid);

      // 头部：序号 / 名称 / 槽位 / 启用 / 调序 / 删除
      const head = document.createElement('div');
      head.className = 'stack-head';
      const order = document.createElement('span');
      order.className = 'order';
      order.textContent = String(idx + 1);

      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = entry.name;

      // 槽位下拉（t_meet 占本槽+下一字母，主槽只允许 A–X，Y/Z 留给单槽模板）
      const slotSel = document.createElement('select');
      const slotOptions = entry.id === 't_meet' ? MOTION_CONST.SLOTS.slice(0, -2) : MOTION_CONST.SLOTS;
      for (const s of slotOptions) {
        const o = document.createElement('option');
        o.value = s;
        o.textContent = '动点 ' + s;
        if (s === entry.slot) o.selected = true;
        slotSel.appendChild(o);
      }
      slotSel.title = '该模板绑定的动点槽位';
      slotSel.addEventListener('change', () => {
        const oldSlot = entry.slot;
        entry.slot = slotSel.value;
        // 名称仍为旧槽位字母时跟随更新，保持"默认=槽位字母"的直觉
        if (entry.pointName === oldSlot) entry.pointName = entry.slot;
        const oldOther = meetSecondarySlot(oldSlot);
        if (entry.id === 't_meet' && entry.pointName2 === oldOther) {
          entry.pointName2 = meetSecondarySlot(entry.slot);
        }
        refreshStructural();
      });

      // 动点命名输入框（自定义名称，画布/数据/讲解统一使用）
      const mkNameInput = (key, title) => {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'name-input';
        inp.maxLength = 12;
        inp.value = entry[key] || '';
        inp.title = title;
        inp.addEventListener('change', () => {
          entry[key] = inp.value.trim().slice(0, 12);
          refreshAll(false);
        });
        return inp;
      };
      const nameInp = mkNameInput('pointName', '动点名称（默认槽位字母）');

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = entry.enabled;
      const chkLabel = document.createElement('label');
      chkLabel.appendChild(chk);
      chkLabel.appendChild(document.createTextNode(' 启用'));
      chk.addEventListener('change', () => {
        entry.enabled = chk.checked;
        refreshStructural();
      });

      const mkBtn = (text, title, fn) => {
        const b = document.createElement('button');
        b.textContent = text;
        b.title = title;
        b.addEventListener('click', fn);
        return b;
      };
      const up = mkBtn('↑', '上移（提高接管优先级到更早）', () => moveEntry(entry.uid, -1));
      const down = mkBtn('↓', '下移', () => moveEntry(entry.uid, 1));
      const del = mkBtn('✕', '移除该模板', () => {
        engine.entries = engine.entries.filter(x => x.uid !== entry.uid);
        refreshStructural();
      });

      head.append(order, name, slotSel, nameInp, chkLabel, up, down, del);
      if (entry.id === 't_meet') {
        const name2Inp = mkNameInput('pointName2', '第二动点名称（默认另一槽位字母）');
        head.append(name2Inp);
      }

      // 参数摘要
      const summary = document.createElement('div');
      summary.className = 'stack-summary';
      summary.dataset.uid = String(entry.uid);

      // 参数表单（折叠面板）
      const details = document.createElement('details');
      const sumEl = document.createElement('summary');
      sumEl.textContent = '参数设置';
      details.appendChild(sumEl);
      const form = document.createElement('div');
      buildParamForm(entry, form);
      details.appendChild(form);

      box.append(head, summary, details);
      root.appendChild(box);
    });
    updateSummaries();
  }

  function moveEntry(uid, delta) {
    const arr = engine.entries;
    const i = arr.findIndex(e => e.uid === uid);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    refreshStructural();
  }

  /** 参数摘要：主要参数的 key=value 串 */
  function updateSummaries() {
    document.querySelectorAll('.stack-summary').forEach(el => {
      const entry = engine.entries.find(x => x.uid === Number(el.dataset.uid));
      if (!entry) return;
      const meta = metaById[entry.id];
      const parts = meta.params.slice(0, 4).map(p => {
        const v = entry.params[p.key];
        if (Array.isArray(v)) return `${p.key}: 共 ${v.length} 段`;
        if (typeof v === 'boolean') return `${p.key}: ${v ? '开' : '关'}`;
        return `${p.key}=${MotionUtils.fmt(v)}`;
      });
      el.textContent = '参数：' + parts.join('，') + (meta.params.length > 4 ? ' …' : '');
    });
    // 同步头部禁用样式
    document.querySelectorAll('.stack-entry').forEach(box => {
      const entry = engine.entries.find(x => x.uid === Number(box.dataset.uid));
      if (entry) box.classList.toggle('disabled', !entry.enabled);
    });
  }

  /* ---------- 参数表单（由 params schema 动态生成） ---------- */

  function buildParamForm(entry, container) {
    const meta = metaById[entry.id];
    for (const p of meta.params) {
      if (p.key === 'segments') { buildSegmentsEditor(entry, container); continue; }
      const row = document.createElement('div');
      row.className = 'param-row';

      const label = document.createElement('label');
      label.textContent = p.label + (p.unit ? `（${p.unit}）` : '');
      row.appendChild(label);

      if (p.type === 'number') {
        // number：滑块 + 数字框联动
        const wrap = document.createElement('div');
        wrap.className = 'num-wrap';
        const range = document.createElement('input');
        range.type = 'range';
        range.min = p.min; range.max = p.max; range.step = p.step || 0.1;
        range.value = entry.params[p.key];
        range.dataset.uid = String(entry.uid);
        range.dataset.key = p.key;
        const num = document.createElement('input');
        num.type = 'number';
        num.min = p.min; num.max = p.max; num.step = p.step || 0.1;
        num.value = entry.params[p.key];
        num.dataset.uid = String(entry.uid);
        num.dataset.key = p.key;
        const apply = (v) => {
          if (typeof v !== 'number' || isNaN(v)) return;
          v = MotionUtils.clamp(v, p.min, p.max);
          entry.params[p.key] = v;
          refreshAll(false);
        };
        range.addEventListener('input', () => { num.value = range.value; apply(parseFloat(range.value)); });
        num.addEventListener('input', () => {
          if (num.value === '') return;
          range.value = num.value;
          apply(parseFloat(num.value));
        });
        wrap.append(range, num);
        row.appendChild(wrap);
      } else if (p.type === 'select') {
        const sel = document.createElement('select');
        for (const o of p.options) {
          const opt = document.createElement('option');
          opt.value = o.value;
          opt.textContent = o.label;
          if (o.value === entry.params[p.key]) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.addEventListener('change', () => { entry.params[p.key] = sel.value; refreshAll(false); });
        row.appendChild(sel);
      } else if (p.type === 'checkbox') {
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.checked = !!entry.params[p.key];
        chk.addEventListener('change', () => { entry.params[p.key] = chk.checked; refreshAll(false); });
        row.appendChild(chk);
      } else { // text
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.value = entry.params[p.key];
        inp.addEventListener('change', () => { entry.params[p.key] = inp.value; refreshAll(false); });
        row.appendChild(inp);
      }
      container.appendChild(row);
    }
  }

  /* ---------- t_state 分段编辑器（可增删段） ---------- */

  function buildSegmentsEditor(entry, container) {
    const wrap = document.createElement('div');
    wrap.className = 'segments-editor';

    const hint = document.createElement('p');
    hint.className = 'seg-hint';
    hint.textContent = '动作：继续=按本段速度运动；停留=位置不变；反向=以上一段末速度的相反数进入本段；跳变=瞬间移动到 jumpTo。加速度 a 匀变速。';
    wrap.appendChild(hint);

    const rowsBox = document.createElement('div');

    const ensureSegments = () => {
      if (!Array.isArray(entry.params.segments)) entry.params.segments = [];
    };

    function rebuildRows() {
      ensureSegments();
      rowsBox.innerHTML = '';
      entry.params.segments.forEach((seg, i) => {
        const row = document.createElement('div');
        row.className = 'seg-row';

        const mkField = (key, labelText, isNum = true) => {
          const box = document.createElement('div');
          const lb = document.createElement('label');
          lb.textContent = labelText;
          const inp = document.createElement('input');
          inp.type = isNum ? 'number' : 'text';
          if (isNum) { inp.step = '0.1'; }
          inp.value = (seg[key] == null ? '' : seg[key]);
          inp.addEventListener('change', () => {
            if (isNum) {
              const v = parseFloat(inp.value);
              if (!isNaN(v)) seg[key] = v;
            } else {
              seg[key] = inp.value;
            }
            refreshAll(false);
          });
          box.append(lb, inp);
          return box;
        };

        const mkAction = () => {
          const box = document.createElement('div');
          box.classList.add('full');
          const lb = document.createElement('label');
          lb.textContent = '动作';
          const sel = document.createElement('select');
          for (const [val, text] of Object.entries(STATE_ACTION_LABELS)) {
            const o = document.createElement('option');
            o.value = val;
            o.textContent = text;
            if (seg.action === val) o.selected = true;
            sel.appendChild(o);
          }
          sel.addEventListener('change', () => { seg.action = sel.value; refreshAll(false); rebuildRows(); });
          box.append(lb, sel);
          return box;
        };

        row.append(
          mkField('t0', '开始 t0 (s)'),
          mkField('t1', '结束 t1 (s)'),
          mkField('v', '速度 v'),
          mkField('a', '加速度 a'),
          mkAction(),
          mkField('jumpTo', '跳变坐标 jumpTo（仅 jump 动作）')
        );

        const del = document.createElement('button');
        del.className = 'seg-del';
        del.textContent = '删除本段';
        del.addEventListener('click', () => {
          entry.params.segments.splice(i, 1);
          refreshAll(false);
          rebuildRows();
        });
        row.appendChild(del);
        rowsBox.appendChild(row);
      });
    }

    const addBtn = document.createElement('button');
    addBtn.className = 'btn';
    addBtn.textContent = '+ 添加一段';
    addBtn.addEventListener('click', () => {
      ensureSegments();
      const lastT1 = entry.params.segments.length
        ? entry.params.segments[entry.params.segments.length - 1].t1 : 0;
      entry.params.segments.push({
        t0: lastT1, t1: lastT1 + 2, v: 1, a: 0, action: 'continue', jumpTo: null,
      });
      refreshAll(false);
      rebuildRows();
    });

    rebuildRows();
    wrap.append(rowsBox, addBtn);
    container.appendChild(wrap);
  }

  /* ---------- 警告区 ---------- */

  function renderWarnings() {
    const box = $('fusion-warnings');
    box.innerHTML = '';
    for (const w of engine.warningList) {
      const div = document.createElement('div');
      div.className = w.level === 'error' ? 'err-line' : 'warn-line';
      div.textContent = w.text;
      box.appendChild(div);
    }
  }

  /* ---------- 工具栏 ---------- */

  function bindToolbar() {
    const btnPlay = $('btn-play');
    const syncPlayBtn = () => { btnPlay.textContent = animator.playing ? '⏸ 暂停' : '▶ 播放'; };
    btnPlay.addEventListener('click', () => { animator.toggle(); syncPlayBtn(); });
    // 失焦暂停、播到末尾自动暂停等状态变化统一走回调同步按钮文字
    animator.onStateChange = syncPlayBtn;

    $('btn-step-back').addEventListener('click', () => { animator.stepBack(); syncPlayBtn(); });
    $('btn-step-fwd').addEventListener('click', () => { animator.stepForward(); syncPlayBtn(); });

    $('sel-speed').addEventListener('change', (e) => animator.setSpeed(parseFloat(e.target.value)));
    $('sel-step').addEventListener('change', (e) => animator.setStep(parseFloat(e.target.value)));
    $('chk-loop').addEventListener('change', (e) => animator.setLoop(e.target.checked));

    $('inp-T').addEventListener('change', (e) => {
      let v = parseFloat(e.target.value);
      if (isNaN(v)) v = 10;
      userT = MotionUtils.clamp(v, 1, 600); // 用户手动覆盖总时长（结束点仍会截断）
      refreshAll(false);
    });

    $('btn-autofit').addEventListener('click', autoFitView);
    $('btn-reset-view').addEventListener('click', () => {
      axis.scale = 40;
      axis.originPx = renderer.w / 2;
      axis.centerYpx = renderer.h / 2;
      autoFitView();
    });

    // 导出 JSON：把融合栈整体配置发给 /api/export 校验并下载
    $('btn-export').addEventListener('click', () => {
      const cfg = {
        entries: engine.entries.map(e => ({
          id: e.id, slot: e.slot, enabled: e.enabled, params: e.params,
          pointName: e.pointName, pointName2: e.pointName2,
        })),
      };
      const url = '/api/export?cfg=' + encodeURIComponent(JSON.stringify(cfg));
      const a = document.createElement('a');
      a.href = url;
      a.download = '';
      document.body.appendChild(a);
      a.click();
      a.remove();
    });

    $('chk-trail').addEventListener('change', (e) => { renderer.opts.trail = e.target.checked; });
    $('chk-grid').addEventListener('change', (e) => { renderer.opts.grid = e.target.checked; });
    $('chk-labels').addEventListener('change', (e) => { renderer.opts.labels = e.target.checked; });
    $('chk-dist').addEventListener('change', (e) => { renderer.opts.dist = e.target.checked; });
    $('chk-origin').addEventListener('change', (e) => { renderer.opts.origin = e.target.checked; });
    $('chk-fold').addEventListener('change', (e) => { renderer.opts.foldMarks = e.target.checked; });

    initFoldDrag();
  }

  /* ---------- 按住 ` 键拖拽折点 c（磁吸整数 + 短暂停顿，类似 PPT 对齐手感） ---------- */

  const FOLD_DRAG = {
    SNAP_ZONE_PX: 8,      // 磁吸判定半径（像素）→ 换算成世界单位
    LEAVE_FACTOR: 1.6,    // 离开吸附需要的额外位移倍数（迟滞，防抖）
    DWELL_MS: 200,        // 吸附后的停顿时长（毫秒）
    GRAB_RADIUS_PX: 24,   // 折点手柄的抓取半径（像素）
  };

  function initFoldDrag() {
    const canvas = $('main-canvas');
    const hint = $('canvas-hint');
    const drag = { active: false, entry: null, snapped: null, snapTime: 0 };
    foldDragState = drag;

    const foldEntries = () => engine.entries.filter(e => e.enabled && e.id === 't_fold');

    const updateHint = () => {
      hint.hidden = foldEntries().length === 0;
    };

    // ` 键（Backquote）按下/松开：进入/退出拖拽模式
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Backquote' || e.repeat) return;
      renderer.opts.foldDrag = true;
      canvas.style.cursor = 'crosshair';
      updateHint();
    });
    const release = () => {
      renderer.opts.foldDrag = false;
      canvas.style.cursor = '';
      axis.lockPan = false;
      drag.active = false;
      drag.entry = null;
      drag.snapped = null;
    };
    window.addEventListener('keyup', (e) => { if (e.code === 'Backquote') release(); });
    window.addEventListener('blur', release);

    canvas.addEventListener('pointerdown', (e) => {
      if (!renderer.opts.foldDrag) return;
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      // 找最近的折点手柄
      let best = null, bestD = FOLD_DRAG.GRAB_RADIUS_PX;
      for (const entry of foldEntries()) {
        const [sx, sy] = axis.worldToScreen(entry.params.c, 0);
        const d = Math.hypot(mx - sx, my - sy);
        if (d < bestD) { bestD = d; best = entry; }
      }
      if (best) {
        drag.active = true;
        drag.entry = best;
        drag.snapped = null;
        axis.lockPan = true; // 拖折点期间禁止视图平移
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 指针已失效时忽略 */ }
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!drag.active || !drag.entry) return;
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const raw = axis.screenToWorld(mx, 0)[0];
      const c = applyFoldSnap(raw, drag);
      if (c == null) return;
      setFoldC(drag.entry, c);
    });

    const endDrag = () => { drag.active = false; drag.entry = null; drag.snapped = null; axis.lockPan = false; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    // 初始提示条状态（融合栈变化时也会调用）
    window.__updateFoldHint = updateHint;
    updateHint();
  }

  /**
   * 磁吸 + 停顿：raw 为鼠标对应的世界坐标。
   * 靠近整数（SNAP_ZONE）时吸附到该整数并停顿 DWELL_MS；
   * 停顿期内忽略鼠标移动（除非移出迟滞区），形成"略微停顿方便选择"的手感。
   * 返回应写入的 c 值；返回 null 表示本次不更新。
   */
  function applyFoldSnap(raw, drag) {
    const zone = Math.max(0.05, FOLD_DRAG.SNAP_ZONE_PX / axis.scale);
    const now = performance.now();
    if (drag.snapped != null) {
      const left = Math.abs(raw - drag.snapped) > zone * FOLD_DRAG.LEAVE_FACTOR;
      const dwellOver = (now - drag.snapTime) > FOLD_DRAG.DWELL_MS;
      if (left && dwellOver) drag.snapped = null;
      else return drag.snapped; // 停顿中：保持吸附值
    }
    const r = Math.round(raw);
    if (Math.abs(raw - r) < zone) {
      drag.snapped = r;
      drag.snapTime = now;
      return r;
    }
    return raw;
  }

  /** 写入折点 c 并实时刷新（参数表单数字、摘要、画面、数据面板） */
  function setFoldC(entry, c) {
    const meta = metaById[entry.id];
    const schema = meta.params.find(p => p.key === 'c');
    let v = MotionUtils.clamp(c, schema.min, schema.max);
    v = Math.round(v * 100) / 100;
    if (Math.abs(v - entry.params.c) < 1e-9) return;
    entry.params.c = v;

    // 同步该条目参数表单中的滑块/数字框（不重建 DOM，保持拖拽流畅）
    document.querySelectorAll(`[data-uid="${entry.uid}"][data-key="c"]`).forEach(inp => {
      inp.value = v;
    });

    engine.buildInstances();
    engine.setHorizon(animator.T);
    updateSummaries();
    renderWarnings();
    updateDataPanel(animator.t);
    updateDescribe(animator.t);
    renderer.draw(animator.t);
  }

  /** 时间轴滑块：拖拽定位（与播放结果一致，纯函数保证） */
  function bindTimeline() {
    const slider = $('timeline');
    slider.addEventListener('pointerdown', () => { scrubbing = true; });
    const endScrub = () => { scrubbing = false; };
    slider.addEventListener('pointerup', endScrub);
    slider.addEventListener('pointercancel', endScrub);
    slider.addEventListener('input', () => {
      animator.pause();
      animator.setT(parseInt(slider.value, 10) / 1000);
    });
  }

  /** AutoFit：把所有启用模板的关键点与当前动点位置纳入视野 */
  function autoFitView() {
    const pts = [];
    for (const e of engine.entries) {
      if (e.enabled && e.instance) pts.push(...e.instance.getKeyPoints());
    }
    for (const slot of engine.usedSlots()) {
      const p = engine.position(slot, animator.t);
      if (p) pts.push({ x: p.x, y: p.y || 0 });
    }
    axis.autoFit(pts, renderer.w, renderer.h);
    renderer.draw(animator.t);
  }

  /* ---------- 每帧更新：数据面板 / 事件日志 / 文字讲解 ---------- */

  function onTick(t) {
    renderer.draw(t);
    tourTick(t);
    if (!scrubbing) $('timeline').value = String(Math.round(t * 1000));
    $('lbl-t').textContent = `t = ${t.toFixed(2)} / ${animator.T.toFixed(2)} s`;
    updateDataPanel(t);
    updateEventLog(t);
    updateDescribe(t);
  }

  /* 数据面板行级缓存：行结构仅在动点集合/两点关系/空态变化时重建，
     其余每帧只改写发生变化的文本节点（文案与结构同原版逐字一致） */
  const dp = { sig: null, tSpan: null, tText: null, slotRows: new Map(), relSpan: null, relText: null };

  function updateDataPanel(t) {
    const panel = $('data-panel');
    const vis = [];
    const cell = new Map();
    let pa = null, pb = null, na = null, nb = null;
    for (const slot of MOTION_CONST.SLOTS) {
      const p = engine.position(slot, t);
      if (!p) continue;
      const ax = (p.projX != null ? p.projX : p.x);
      const pname = engine.nameFor(slot, t);
      if (slot === 'A') { pa = ax; na = pname; }
      if (slot === 'B') { pb = ax; nb = pname; }
      vis.push(slot);
      cell.set(slot, {
        pname,
        text: `坐标 x = ${MotionUtils.fmt(ax)}` +
          (p.kind === 'fold'
            ? `（折线读数 ${MotionUtils.fmt(p.reading)}，位置 (${MotionUtils.fmt(p.x)}, ${MotionUtils.fmt(p.y)})）` : '') +
          `，距原点 |x| = ${MotionUtils.fmt(Math.abs(ax))}`,
      });
    }
    const hasRel = pa != null && pb != null;
    const sig = vis.join(',') + (hasRel ? '|R' : '') + (!vis.length ? '|E' : '');
    if (sig !== dp.sig) {
      dp.sig = sig;
      dp.slotRows.clear();
      dp.tText = null;
      dp.relText = null;
      panel.innerHTML = '';
      const tDiv = document.createElement('div');
      tDiv.className = 'data-row';
      tDiv.innerHTML = '<b>当前时刻</b>　';
      dp.tSpan = document.createElement('span');
      tDiv.appendChild(dp.tSpan);
      panel.appendChild(tDiv);
      for (const slot of vis) {
        const div = document.createElement('div');
        div.className = 'data-row';
        const b = document.createElement('b');
        b.style.color = MOTION_CONST.SLOT_COLORS[slot];
        const nameSpan = document.createElement('span');
        b.appendChild(nameSpan);
        b.appendChild(document.createTextNode(' 点'));
        const valSpan = document.createElement('span');
        div.appendChild(b);
        div.appendChild(document.createTextNode('　'));
        div.appendChild(valSpan);
        panel.appendChild(div);
        dp.slotRows.set(slot, { nameSpan, valSpan, name: null, text: null });
      }
      if (hasRel) {
        const div = document.createElement('div');
        div.className = 'data-row';
        div.innerHTML = '<b>两点关系</b>　';
        dp.relSpan = document.createElement('span');
        div.appendChild(dp.relSpan);
        panel.appendChild(div);
      } else {
        dp.relSpan = null;
      }
      if (!vis.length) {
        const div = document.createElement('div');
        div.className = 'data-row';
        div.textContent = '暂无动点（融合栈为空或全部禁用）';
        panel.appendChild(div);
      }
    }
    const tText = `t = ${t.toFixed(2)} s`;
    if (tText !== dp.tText) { dp.tText = tText; dp.tSpan.textContent = tText; }
    for (const slot of vis) {
      const c = cell.get(slot);
      const r = dp.slotRows.get(slot);
      if (c.pname !== r.name) { r.name = c.pname; r.nameSpan.textContent = c.pname; }
      if (c.text !== r.text) { r.text = c.text; r.valSpan.textContent = c.text; }
    }
    if (hasRel) {
      const rel = `|${na}−${nb}| = ${MotionUtils.fmt(Math.abs(pa - pb))}，中点 = ${MotionUtils.fmt((pa + pb) / 2)}`;
      if (rel !== dp.relText) { dp.relText = rel; dp.relSpan.textContent = rel; }
    }
  }

  /** 事件日志：t ≤ 当前时刻的事件按序展示（回放/倒放时自动增删） */
  function updateEventLog(t) {
    const evs = engine.eventList.filter(e => e.t <= t + MOTION_CONST.EPS);
    if (evs.length === lastLogCount) return;
    lastLogCount = evs.length;
    const ul = $('event-log');
    ul.innerHTML = '';
    for (const e of evs) {
      const li = document.createElement('li');
      li.textContent = `[${MotionUtils.fmt(e.t)}s] ${e.label}`;
      ul.appendChild(li);
    }
    if (!evs.length) {
      const li = document.createElement('li');
      li.textContent = '（暂无事件）';
      ul.appendChild(li);
    }
  }

  /** 底部文字讲解区：各接管模板的中文描述 */
  function updateDescribe(t) {
    const box = $('describe-box');
    const lines = engine.activeEntries(t)
      .map(e => e.instance.describe(t))
      .filter(Boolean);
    box.textContent = lines.length ? lines.join('\n') : '（暂无动点）';
  }

  /* =====================================================================
   * AI 解题：传图/粘贴 → 后端代理多模态模型 → 参数填入融合栈
   *          → 用 position(t) 纯函数交叉验证 → 展示分步讲解
   * ===================================================================== */

  const AI_VERIFY_EPS = 1e-6;       // 交叉验证严格容差（与 System Prompt 约定一致）
  const AI_VERIFY_ROUND_EPS = 5e-3; // "四舍五入后吻合"的展示容差
  const AC = window.AICommon;       // 共用工具（转义 / Markdown / 上传压缩）
  const escapeHtml = AC.escapeHtml;
  const miniMarkdown = AC.miniMarkdown;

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

    const entries = preset.entries.map((pe, i) => {
      if (!pe.slot) throw new Error('后端未回传槽位');
      const s = spec[i] || {};
      return {
        uid: uidSeed++,
        id: pe.id,
        name: metaById[pe.id].name,
        params: pe.params,
        enabled: s.enabled !== false,
        slot: pe.slot,
        pointName: s.pointName || null,
        pointName2: s.pointName2 || null,
      };
    });
    engine.entries = entries;
    userT = (ep && typeof ep.total_duration === 'number' && ep.total_duration > 0)
      ? ep.total_duration : null;
    refreshAll(true);
    autoFitView();
  }

  /** 交叉验证：对每个关键时刻用模拟器 position(t) 重算，与 AI 锚点比对。
      归属明确的锚点只与本槽比对（跨槽更优匹配仅作行内附注），
      归属缺失的行标 ambiguous，存在 ambiguous 时总徽章不得为 ✓（QA-3） */
  function verifySolution(sol) {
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
    tour.idx = Math.max(0, Math.min(tour.rows.length - 1, i));
    const m = tour.rows[tour.idx];
    animator.pause();
    animator.setT(m.t);
    renderer.tourSlot = m.slot || null;
    $('tour-desc').textContent = `t=${MotionUtils.fmt(m.t)}s　${m.desc || ''}`;
    $('tour-count').textContent = `${tour.idx + 1}/${tour.rows.length}`;
    $('ai-steps').querySelectorAll('[data-step]').forEach(el =>
      el.classList.toggle('tour-active', Number(el.dataset.step) === tour.idx));
    pulseRedraw(1600);
  }

  /** 暂停态下短暂自绘，让巡演高亮环有脉动感（模块级单句柄，自终止，不占用长期 rAF） */
  let pulseHandle = null;
  function pulseRedraw(ms) {
    if (pulseHandle !== null) cancelAnimationFrame(pulseHandle);
    const t0 = performance.now();
    const step = () => {
      renderer.draw(animator.t);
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
    if (on) animator.play(); else animator.pause();
  }

  function exitTour() {
    if (!tour) return;
    setTourAuto(false);
    renderer.tourSlot = null;
    $('tour-bar').hidden = true;
    $('ai-steps').querySelectorAll('.tour-active').forEach(el => el.classList.remove('tour-active'));
    tour = null;
  }

  /** 自动巡演推进：播放中越过下一关键帧时暂停并定格讲解（由 onTick 调用） */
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
   * 入口：按页面类型初始化
   * ===================================================================== */
  document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('page-index')) initIndexPage();
    if (document.getElementById('page-simulator')) initSimulator();
  });

})();
