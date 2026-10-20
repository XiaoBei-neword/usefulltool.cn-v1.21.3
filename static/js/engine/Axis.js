/* static/js/engine/Axis.js — 数轴渲染与视图变换（缩放/平移/自适应） */
'use strict';

/* 视图缩放范围（像素/单位） */
const AXIS_SCALE_MIN = 4;
const AXIS_SCALE_MAX = 400;

class Axis {
  constructor() {
    this.scale = 40;      // 单位长度对应的屏幕像素数
    this.originPx = 300;  // 世界原点 (0,0) 的屏幕 x 坐标
    this.centerYpx = 200; // 世界 y=0 的屏幕 y 坐标
  }

  /* 世界坐标 → 屏幕坐标（世界 y 向上，屏幕 y 向下，故取负） */
  worldToScreen(x, y) {
    return [this.originPx + x * this.scale, this.centerYpx - y * this.scale];
  }

  /* 屏幕坐标 → 世界坐标 */
  screenToWorld(sx, sy) {
    return [(sx - this.originPx) / this.scale, (this.centerYpx - sy) / this.scale];
  }

  xToScreen(x) { return this.originPx + x * this.scale; }

  /**
   * 刻度密度自适应：主刻度屏幕间距目标约 80px，
   * 从 {1,2,5,10}×10^k 中选取最接近的“好数”作为步长。
   */
  tickStep() {
    const raw = MOTION_CONST.AXIS_TARGET_PX / this.scale;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const m = raw / p;
    let f;
    if (m < 1.5) f = 1;
    else if (m < 3.5) f = 2;
    else if (m < 7.5) f = 5;
    else f = 10;
    return f * p;
  }

  /** 围绕屏幕点 (px, py) 缩放 factor 倍，保持该点对应的世界坐标不动 */
  zoomAt(px, py, factor) {
    const [wx, wy] = this.screenToWorld(px, py);
    this.scale = MotionUtils.clamp(this.scale * factor, AXIS_SCALE_MIN, AXIS_SCALE_MAX);
    this.originPx = px - wx * this.scale;
    this.centerYpx = py + wy * this.scale;
  }

  /** 按屏幕像素位移平移视图 */
  panBy(dx, dy) {
    this.originPx += dx;
    this.centerYpx += dy;
  }

  /** 自适应：把所有关键点纳入视野 */
  autoFit(points, w, h, padding) {
    const pad = padding == null ? 70 : padding;
    if (!points || !points.length || w <= 2 * pad || h <= 2 * pad) {
      // 没有关键点时回到默认视图：原点居中
      this.scale = 40;
      this.originPx = w / 2;
      this.centerYpx = h / 2;
      return;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of points) {
      const x = isFinite(p.x) ? p.x : 0;
      const y = isFinite(p.y) ? p.y : 0;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const rangeX = Math.max(maxX - minX, 4);
    const rangeY = Math.max(maxY - minY, 4);
    this.scale = MotionUtils.clamp(
      Math.min((w - 2 * pad) / rangeX, (h - 2 * pad) / rangeY),
      AXIS_SCALE_MIN, AXIS_SCALE_MAX
    );
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    this.originPx = w / 2 - cx * this.scale;
    this.centerYpx = h / 2 + cy * this.scale;
  }

  /** 刻度标签：最多 2 位小数，整数不带小数点 */
  static formatTick(v) {
    let r = Math.round(v * 100) / 100;
    if (Object.is(r, -0)) r = 0;
    return String(r);
  }

  /**
   * 绘制数轴：主轴 + 双向箭头 + 主/次刻度 + 标签 + 原点加粗 + 单位长度标注。
   * 次刻度 = 主步长 / 5，用整数下标循环避免浮点累积误差。
   */
  draw(ctx, w, h, opts) {
    const cy = this.centerYpx;
    const p = themePalette();
    ctx.save();
    ctx.font = '12px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    // 网格（可开关）：主刻度处画淡色竖线
    if (opts && opts.grid) {
      const step = this.tickStep();
      const minor = step / 5;
      const wx0 = this.screenToWorld(0, 0)[0];
      const wx1 = this.screenToWorld(w, 0)[0];
      const i0 = Math.ceil(wx0 / step - 1e-9);
      const i1 = Math.floor(wx1 / step + 1e-9);
      ctx.strokeStyle = p.grid;
      ctx.lineWidth = 1;
      for (let i = i0; i <= i1; i++) {
        const sx = Math.round(this.xToScreen(i * step)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, h);
        ctx.stroke();
      }
    }

    // 主轴线
    ctx.strokeStyle = p.axis;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(w, cy);
    ctx.stroke();

    // 双向箭头
    this._drawArrow(ctx, w - 4, cy, 0);
    this._drawArrow(ctx, 4, cy, Math.PI);
    ctx.fillStyle = p.axis;
    ctx.textBaseline = 'alphabetic';
    ctx.font = 'italic 14px serif';
    ctx.fillText('x', w - 12, cy - 10);

    // 刻度：用次刻度整数下标遍历（i % 5 === 0 即主刻度，判等精确无误差）
    const step = this.tickStep();
    const minor = step / 5;
    const wx0 = this.screenToWorld(0, 0)[0];
    const wx1 = this.screenToWorld(w, 0)[0];
    const i0 = Math.ceil(wx0 / minor - 1e-9);
    const i1 = Math.floor(wx1 / minor + 1e-9);
    ctx.font = '12px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = i0; i <= i1; i++) {
      const v = i * minor;
      const sx = Math.round(this.xToScreen(v)) + 0.5;
      const isMajor = (i % 5 === 0);
      const len = isMajor ? 9 : 5;
      ctx.strokeStyle = p.axis;
      ctx.lineWidth = isMajor ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(sx, cy - len);
      ctx.lineTo(sx, cy + len);
      ctx.stroke();

      if (!isMajor) continue;
      const isOrigin = Math.abs(v) < step * 1e-6;
      if (isOrigin) {
        // 原点加粗标注 O
        ctx.save();
        ctx.font = 'bold 14px "Microsoft YaHei", sans-serif';
        ctx.fillStyle = p.origin;
        ctx.fillText('O', sx, cy + 12);
        ctx.restore();
      } else {
        ctx.fillStyle = p.tick;
        ctx.fillText(Axis.formatTick(v), sx, cy + 12);
      }
    }

    // 单位长度标注：在原点上方画 0→1 的标注线（仅在足够宽时显示）
    const s0 = this.xToScreen(0);
    const s1 = this.xToScreen(1);
    if (s1 - s0 > 26) {
      ctx.strokeStyle = p.unit;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(s0, cy - 26);
      ctx.lineTo(s1, cy - 26);
      ctx.moveTo(s0, cy - 30);
      ctx.lineTo(s0, cy - 22);
      ctx.moveTo(s1, cy - 30);
      ctx.lineTo(s1, cy - 22);
      ctx.stroke();
      ctx.fillStyle = p.unit;
      ctx.textBaseline = 'bottom';
      ctx.fillText('1', (s0 + s1) / 2, cy - 32);
    }
    ctx.restore();
  }

  _drawArrow(ctx, x, y, angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = themePalette().axis;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-12, -5);
    ctx.lineTo(-12, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /** 交互绑定：滚轮缩放（以鼠标为中心）、拖拽平移 */
  attachInteractions(canvas, onRedraw) {
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      this.zoomAt(
        e.clientX - rect.left, e.clientY - rect.top,
        e.deltaY < 0 ? 1.12 : 1 / 1.12
      );
      if (onRedraw) onRedraw();
    }, { passive: false });

    let dragging = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (this.lockPan) return; // 折点拖拽期间禁止视图平移
      dragging = { x: e.clientX, y: e.clientY };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 指针已失效时忽略 */ }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging || this.lockPan) return;
      this.panBy(e.clientX - dragging.x, e.clientY - dragging.y);
      dragging = { x: e.clientX, y: e.clientY };
      if (onRedraw) onRedraw();
    });
    const end = () => { dragging = null; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }
}
