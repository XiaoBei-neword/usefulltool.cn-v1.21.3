/* static/js/engine/Renderer.js — 画布绘制（点、轨迹、标注、距离、事件闪光） */
'use strict';

class Renderer {
  constructor(canvas, axis, engine) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.axis = axis;
    this.engine = engine;
    this.animator = null;      // 由 ui.js 在创建 Animator 后注入
    // 默认只显示动点字母+坐标；其余标注默认关闭，工具栏可开（界面精简）
    this.opts = {
      trail: true, grid: true, labels: true,
      dist: false, origin: false, foldMarks: false, foldDrag: false,
    };
    this.labelBoxes = [];      // 本帧已放置的标签矩形，用于避让
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  /** 自适应窗口尺寸并做 devicePixelRatio 适配，避免高分屏模糊 */
  resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 400;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = w;
    this.h = h;
  }

  /** 动点的“数轴坐标”：折线点取投影坐标 projX，普通点取 x */
  static axisX(p) { return p.projX != null ? p.projX : p.x; }

  /** 每帧绘制入口 */
  draw(t) {
    const ctx = this.ctx;
    const w = this.w, h = this.h;
    ctx.clearRect(0, 0, w, h);
    this.labelBoxes = [];

    // 1. 数轴与网格
    this.axis.draw(ctx, w, h, this.opts);

    // 2. 各模板自带绘制（折线路径、相遇标记、状态分界等）
    for (const e of this.engine.entries) {
      if (e.enabled) e.instance.render(ctx, this.axis, t, this.opts);
    }

    // 3. 轨迹拖尾（纯函数采样，回放/倒放一致）
    if (this.opts.trail) this._drawTrails(t);

    // 3.5 结束点标记（目标坐标 + 名称）
    this._drawEndMarkers(t);

    // 4. 事件闪光（相遇/折返/状态切换）
    this._drawFlashes(t);

    // 5. 动点、坐标标签、到原点距离
    this._drawPoints(t);

    // 5.5 巡演高亮（当前关键帧动点外的脉动环）
    if (this.tourSlot) this._drawTourHighlight(t);

    // 6. 两点间距离与中点
    this._drawDistance(t);
  }

  /** 巡演高亮：在当前关键帧动点外画脉动双环 */
  _drawTourHighlight(t) {
    const p = this.engine.position(this.tourSlot, t);
    if (!p || !isFinite(p.x) || !isFinite(p.y)) return;
    const ctx = this.ctx;
    const [sx, sy] = this.axis.worldToScreen(p.x, p.y);
    const pulse = Math.sin(performance.now() / 180);
    ctx.save();
    ctx.strokeStyle = MOTION_CONST.SLOT_COLORS[this.tourSlot] || themePalette().fold;
    ctx.lineWidth = 2.5;
    ctx.globalAlpha = 0.9;
    ctx.beginPath(); ctx.arc(sx, sy, 12 + pulse * 1.5, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 0.4;
    ctx.beginPath(); ctx.arc(sx, sy, 18 + pulse * 2.5, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  /** 已走过轨迹：对 [0, t] 均匀采样求值并连线 */
  _drawTrails(t) {
    const T = this.animator ? this.animator.T : 10;
    const p = themePalette();
    const n = Math.min(
      MOTION_CONST.TRAIL_SAMPLES,
      Math.max(2, Math.ceil(T / MOTION_CONST.TRAIL_MIN_DT))
    );
    const dt = T / n;
    const ctx = this.ctx;
    const kMax = Math.min(n, Math.ceil((t + MOTION_CONST.EPS) / dt));
    for (const slot of this.engine.usedSlots()) {
      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = p.slots[slot];
      ctx.beginPath();
      let started = false;
      for (let i = 0; i <= kMax; i++) {
        const ti = Math.min(i * dt, t);
        const p = this.engine.position(slot, ti);
        if (!p || !isFinite(p.x) || !isFinite(p.y)) continue;
        const [sx, sy] = this.axis.worldToScreen(p.x, p.y);
        if (!started) { ctx.moveTo(sx, sy); started = true; }
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * 结束点标记：每个启用且开启结束点的模板，在 (endX, 0) 画空心方标 + 名称；
   * 全局停止时刻已到达时改为实心并加"已停止"提示。
   */
  _drawEndMarkers(t) {
    const ctx = this.ctx;
    const p = themePalette();
    const stopT = this.engine.stopT;
    for (const e of this.engine.entries) {
      if (!e.enabled || !e.params || !e.params.endEnabled) continue;
      const x = e.params.endX;
      if (!isFinite(x)) continue;
      const [sx, sy] = this.axis.worldToScreen(x, 0);
      const reached = stopT != null && t >= stopT - MOTION_CONST.EPS;
      const color = p.slots[e.slot] || p.accentInk;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = reached ? color : p.pillBg;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.rect(sx - 5, sy - 5, 10, 10);
      ctx.fill();
      ctx.stroke();
      const name = e.params.endName || '终点';
      ctx.font = 'bold 11px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = color;
      ctx.fillText(reached ? `${name}（已停止）` : name, sx, sy - 8);
      ctx.restore();
    }
  }

  /** 动点 + 字母 + 坐标标签 + 到原点距离虚线 */
  _drawPoints(t) {
    const ctx = this.ctx;
    const p = themePalette();
    for (const slot of MOTION_CONST.SLOTS) {
      const pos = this.engine.position(slot, t);
      if (!pos || !isFinite(pos.x)) continue;
      const y = pos.y || 0;
      const [sx, sy] = this.axis.worldToScreen(pos.x, y);
      const color = p.slots[slot];
      const name = this.engine.nameFor(slot, t);

      // 到原点的距离虚线（画在数轴上，略高于轴线；默认关闭）
      const ax = Renderer.axisX(pos);
      if (this.opts.origin && Math.abs(ax) > 1e-6) {
        const s0 = this.axis.xToScreen(0);
        const s1 = this.axis.xToScreen(ax);
        ctx.save();
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(s0, this.axis.centerYpx - 4);
        ctx.lineTo(s1, this.axis.centerYpx - 4);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.font = '11px "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`|${name}|=${MotionUtils.fmt(Math.abs(ax))}`, (s0 + s1) / 2, this.axis.centerYpx - 8);
        ctx.restore();
      }

      // 动点本体：外圈 + 高亮内芯
      ctx.save();
      ctx.beginPath();
      ctx.arc(sx, sy, 8, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.25;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(sx, sy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = p.nodeRing;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();

      // 字母 + 坐标标签（避让已放置的标签）
      const label = `${name}(${MotionUtils.fmt(ax)})`;
      this._placeLabel(sx, sy, label, color, true);
    }
  }

  /** 两点间距离 |a-b| 与中点 (a+b)/2（基于数轴坐标；默认关闭） */
  _drawDistance(t) {
    const pa = this.engine.position('A', t);
    const pb = this.engine.position('B', t);
    if (!pa || !pb || !this.opts.dist) return;
    const p = themePalette();
    const axa = Renderer.axisX(pa), axb = Renderer.axisX(pb);
    const ctx = this.ctx;
    const [sa, ya] = this.axis.worldToScreen(pa.x, pa.y || 0);
    const [sb, yb] = this.axis.worldToScreen(pb.x, pb.y || 0);

    // 连线（虚线）
    ctx.save();
    ctx.strokeStyle = p.unit;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(sa, ya);
    ctx.lineTo(sb, yb);
    ctx.stroke();
    ctx.setLineDash([]);

    // 距离标注
    const d = Math.abs(axa - axb);
    const na = this.engine.nameFor('A', t);
    const nb = this.engine.nameFor('B', t);
    this._placeLabel((sa + sb) / 2, (ya + yb) / 2, `|${na}−${nb}| = ${MotionUtils.fmt(d)}`, p.pillInk, false);

    // 中点标记（菱形）+ 标注
    const midX = (axa + axb) / 2;
    const sm = this.axis.xToScreen(midX);
    const cy = this.axis.centerYpx;
    ctx.fillStyle = p.pillInk;
    ctx.beginPath();
    ctx.moveTo(sm, cy - 6);
    ctx.lineTo(sm + 5, cy);
    ctx.lineTo(sm, cy + 6);
    ctx.lineTo(sm - 5, cy);
    ctx.closePath();
    ctx.fill();
    ctx.font = '11px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`中点 ${MotionUtils.fmt(midX)}`, sm, cy + 26);
    ctx.restore();
  }

  /** 事件闪光：|t - e.t| < FLASH_SPAN 时画细金色扩散圆环（不叠文字，避免遮挡） */
  _drawFlashes(t) {
    const ctx = this.ctx;
    const p = themePalette();
    for (const e of this.engine.eventList || []) {
      if (e.x == null || !isFinite(e.x)) continue;
      const phase = (t - e.t) / MOTION_CONST.FLASH_SPAN;
      if (Math.abs(phase) > 1) continue;
      const [sx, sy] = this.axis.worldToScreen(e.x, e.y || 0);
      const fade = 1 - Math.abs(phase);
      ctx.save();
      ctx.globalAlpha = 0.85 * fade;
      ctx.strokeStyle = p.flash;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(sx, sy, 9 + 13 * fade, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * 标签避让放置：先尝试点上方，若与本帧已放置标签重叠则改放下方/更高处。
   * 标签矩形按字符数估算宽度。
   */
  _placeLabel(sx, sy, text, color, bold) {
    const ctx = this.ctx;
    const wEst = text.length * 12 + 8;
    const hEst = 16;
    const candidates = [
      { dx: -wEst / 2, dy: -30 },
      { dx: -wEst / 2, dy: 14 },
      { dx: -wEst / 2, dy: -48 },
    ];
    let rect = null;
    for (const c of candidates) {
      const r = { x: sx + c.dx, y: sy + c.dy, w: wEst, h: hEst };
      const hit = this.labelBoxes.some(o =>
        r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y
      );
      if (!hit) { rect = r; break; }
    }
    if (!rect) rect = { x: sx - wEst / 2, y: sy - 48, w: wEst, h: hEst };
    this.labelBoxes.push(rect);

    ctx.save();
    ctx.font = (bold ? 'bold ' : '') + '12px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = themePalette().pillBg;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.fillStyle = color;
    ctx.fillText(text, rect.x + rect.w / 2, rect.y + 1);
    ctx.restore();
  }
}
