/* static/js/templates/t_uniform.js — T1 匀速直线运动：x(t) = a + v·(t - t0) */
'use strict';

class TUniformTemplate extends MotionTemplate {
  getStartTime() { return this.params.t0; }

  getDuration() { return this.params.t0 + this.params.T; }

  /**
   * 纯函数求值（分段函数）：
   *   t ≤ t0          → 静止在起点 a
   *   t0 < t ≤ t0+T   → x = a + v·(t - t0)
   *   t > t0+T        → 边界行为：stop 夹到末端 / loop 按周期取模
   */
  position(t) {
    const { a, v, t0, T, boundary } = this.params;
    if (!(T > 0)) return { x: a, y: 0, kind: 'point' };
    let tau = t - t0;
    if (tau <= MOTION_CONST.EPS) return { x: a, y: 0, kind: 'point' };
    if (boundary === 'loop') {
      // 循环：按周期取模，位置在周期边界处连续
      tau = tau % T;
    } else {
      // 停止：夹取到运动时长末端
      tau = Math.min(tau, T);
    }
    return { x: a + v * tau, y: 0, kind: 'point' };
  }

  render(ctx, axis, t, opts) {
    // 在动点旁绘制速度方向小箭头
    const p = this.position(t);
    const v = this.params.v;
    if (Math.abs(v) < MOTION_CONST.EPS || !opts.labels) return;
    const [sx, sy] = axis.worldToScreen(p.x, p.y);
    const dir = MotionUtils.sign(v);
    ctx.save();
    ctx.strokeStyle = themePalette().slots[this.slotLabel] || themePalette().accentInk;
    ctx.lineWidth = 1.6;
    const y = sy + 14;
    ctx.beginPath();
    ctx.moveTo(sx - dir * 9, y);
    ctx.lineTo(sx + dir * 9, y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(sx + dir * 13, y);
    ctx.lineTo(sx + dir * 5, y - 4);
    ctx.lineTo(sx + dir * 5, y + 4);
    ctx.closePath();
    ctx.fillStyle = ctx.strokeStyle;
    ctx.fill();
    ctx.restore();
  }

  describe(t) {
    const p = this.position(t);
    const { a, v, t0 } = this.params;
    return `${this.slotLabel} 点（匀速）：t=${MotionUtils.fmt(t)}s 时位于 ${MotionUtils.fmt(p.x)}，` +
      `距原点 ${MotionUtils.fmt(Math.abs(p.x))} 个单位（起点 ${MotionUtils.fmt(a)}，速度 ${MotionUtils.fmt(v)}，t0=${MotionUtils.fmt(t0)}s）。`;
  }

  getEvents() {
    return [{ t: this.params.t0, label: `${this.slotLabel} 开始运动（v=${MotionUtils.fmt(this.params.v)}）`, x: this.params.a, y: 0 }];
  }

  /** 匀速：a + v·τ = endX → τ = (endX−a)/v，需落在 [0, T] 内 */
  reachTime(endX) {
    const { a, v, t0, T } = this.params;
    if (Math.abs(v) < MOTION_CONST.EPS) return null;
    const tau = (endX - a) / v;
    if (tau < -MOTION_CONST.EPS || tau > T + MOTION_CONST.EPS) return null;
    return t0 + Math.max(0, tau);
  }

  getKeyPoints() {
    const { a, v, t0, T } = this.params;
    return [
      { x: a, y: 0 },
      { x: a + v * T, y: 0 },
    ];
  }

  validate() {
    const errs = [];
    if (!(this.params.T > 0)) errs.push('运动时长 T 必须大于 0');
    return errs;
  }
}
