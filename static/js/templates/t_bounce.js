/* static/js/templates/t_bounce.js — T2 往返（折返）运动：三角波折叠，折返点处位置连续 */
'use strict';

class TBounceTemplate extends MotionTemplate {
  getStartTime() { return this.params.t0; }

  /** 时长：首段长度 + N 段（每段长 d）除以速率；无限往返返回 Infinity */
  getDuration() {
    const { L, R, start, v, t0, mode, bounces } = this.params;
    const d = R - L;
    const av = Math.abs(v);
    if (mode === 'infinite' || av < MOTION_CONST.EPS || d <= MOTION_CONST.EPS) return Infinity;
    const first = v > 0 ? R - start : start - L;
    return t0 + (first + bounces * d) / av;
  }

  /**
   * 纯函数求值（弧长参数化 + 三角波折叠）：
   *   s = |v|·(t - t0)                     —— 已走过的弧长
   *   s ≤ first                            —— 首段：x = start + sign(v)·s
   *   s > first, rem = s - first           —— 后续各段每段长 d，方向交替
   *     有限次：leg = floor(rem/d) 夹到 [0, bounces-1]，段内线性插值
   *     无限次：rem 对 2d 取模折叠成三角波（w∈[0,2d]），保证折返点连续
   */
  position(t) {
    const { L, R, start, v, t0, mode, bounces } = this.params;
    const d = R - L;
    const av = Math.abs(v);
    if (d <= MOTION_CONST.EPS) return { x: L, y: 0, kind: 'point' };
    if (av < MOTION_CONST.EPS) return { x: start, y: 0, kind: 'point' };

    let s = av * Math.max(0, t - t0); // t < t0 时静止在起点
    const first = v > 0 ? R - start : start - L;
    if (mode !== 'infinite') {
      const total = first + bounces * d;
      if (s >= total - MOTION_CONST.EPS) s = total; // 边界：停止在最终折返点
    }

    if (s <= first + MOTION_CONST.EPS) {
      return { x: start + MotionUtils.sign(v) * s, y: 0, kind: 'point', dir: MotionUtils.sign(v) };
    }

    const rem = s - first;
    if (mode === 'infinite') {
      // 三角波折叠：w∈[0,2d]，w≤d 时从端点折回，位置在 w=d（端点）处连续
      const w = rem % (2 * d);
      let x;
      if (v > 0) x = w <= d ? R - w : L + (w - d);
      else x = w <= d ? L + w : R - (w - d);
      const dir = (v > 0 ? (w <= d ? -1 : 1) : (w <= d ? 1 : -1));
      return { x, y: 0, kind: 'point', dir };
    }

    // 有限次折返：leg 为 rem 所属的后续段下标（0 起），共 bounces 段
    let leg = Math.floor(rem / d);
    if (leg > bounces - 1) leg = bounces - 1;
    const frac = MotionUtils.clamp(rem - leg * d, 0, d);
    let x;
    if (v > 0) x = (leg % 2 === 0) ? R - frac : L + frac;
    else x = (leg % 2 === 0) ? L + frac : R - frac;
    const dir = (leg % 2 === 0) ? -MotionUtils.sign(v) : MotionUtils.sign(v);
    return { x, y: 0, kind: 'point', dir };
  }

  render(ctx, axis, t, opts) {
    // 高亮运动区间 [L, R]：在数轴上下画细括号线
    const { L, R } = this.params;
    const cy = axis.centerYpx;
    const sL = axis.xToScreen(L);
    const sR = axis.xToScreen(R);
    const p = themePalette();
    ctx.save();
    ctx.strokeStyle = p.warnLine;
    ctx.lineWidth = 1.4;
    for (const yy of [cy - 16, cy + 16]) {
      ctx.beginPath();
      ctx.moveTo(sL, yy);
      ctx.lineTo(sR, yy);
      ctx.moveTo(sL, yy - (yy < cy ? 5 : -5));
      ctx.lineTo(sL, yy);
      ctx.moveTo(sR, yy - (yy < cy ? 5 : -5));
      ctx.lineTo(sR, yy);
      ctx.stroke();
    }
    if (opts.labels) {
      ctx.fillStyle = p.warnInk;
      ctx.font = '11px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`L=${MotionUtils.fmt(L)}`, sL, cy - 20);
      ctx.fillText(`R=${MotionUtils.fmt(R)}`, sR, cy - 20);
    }
    ctx.restore();
  }

  describe(t) {
    const p = this.position(t);
    const dirText = p.dir > 0 ? '正向（向右）' : p.dir < 0 ? '反向（向左）' : '静止';
    return `${this.slotLabel} 点（往返）：t=${MotionUtils.fmt(t)}s 时位于 ${MotionUtils.fmt(p.x)}，` +
      `当前方向 ${dirText}，距原点 ${MotionUtils.fmt(Math.abs(p.x))} 个单位（区间 [${MotionUtils.fmt(this.params.L)}, ${MotionUtils.fmt(this.params.R)}]）。`;
  }

  /** 折返事件：端点命中时刻 t0 + (first + k·d)/|v|；无限模式按 maxT 截断 */
  getEvents(maxT) {
    const { L, R, start, v, t0, mode, bounces } = this.params;
    const d = R - L;
    const av = Math.abs(v);
    if (d <= MOTION_CONST.EPS || av < MOTION_CONST.EPS) return [];
    const first = v > 0 ? R - start : start - L;
    const limit = (mode === 'infinite')
      ? Math.min(maxT == null ? Infinity : maxT, t0 + (first + 200 * d) / av)
      : bounces;
    const events = [];
    if (mode === 'infinite') {
      // 端点命中次数：hit k 的时刻为 t0 + (first + k·d)/av ≤ limit
      const n = Math.max(0, Math.floor(((limit - t0) * av - first) / d) + 1);
      for (let k = 0; k < n; k++) {
        if (k >= MOTION_CONST.MAX_EVENTS) break;
        const tk = t0 + (first + k * d) / av;
        const endpoint = (k % 2 === 0) ? (v > 0 ? R : L) : (v > 0 ? L : R);
        events.push({ t: tk, label: `${this.slotLabel} 第 ${k + 1} 次折返（到达 ${MotionUtils.fmt(endpoint)}）`, x: endpoint, y: 0 });
      }
    } else {
      for (let k = 0; k < bounces; k++) {
        const tk = t0 + (first + k * d) / av;
        const endpoint = (k % 2 === 0) ? (v > 0 ? R : L) : (v > 0 ? L : R);
        events.push({ t: tk, label: `${this.slotLabel} 第 ${k + 1} 次折返（到达 ${MotionUtils.fmt(endpoint)}）`, x: endpoint, y: 0 });
      }
    }
    return events;
  }

  getKeyPoints() {
    return [{ x: this.params.L, y: 0 }, { x: this.params.R, y: 0 }];
  }

  /**
   * 往返：逐段（leg）扫描。每段位置关于 t 线性，
   * 若 endX 落在该段两端点之间，则到达时刻 = 段起始时刻 + |endX−段起点|/|v|。
   * 无限模式按 horizon 截断搜索段数。
   */
  reachTime(endX, horizon) {
    const { L, R, start, v, t0, mode, bounces } = this.params;
    const d = R - L;
    const av = Math.abs(v);
    if (d <= MOTION_CONST.EPS || av < MOTION_CONST.EPS) return null;
    const limit = horizon == null ? Infinity : horizon;
    const maxLegs = (mode === 'infinite') ? Infinity : bounces; // 首段之后的段数上限
    let x0 = start;
    let x1 = v > 0 ? R : L;
    let tStart = t0;
    let leg = 0;
    while (tStart <= limit + MOTION_CONST.EPS) {
      const lo = Math.min(x0, x1);
      const hi = Math.max(x0, x1);
      if (endX >= lo - MOTION_CONST.EPS && endX <= hi + MOTION_CONST.EPS) {
        const t = tStart + Math.abs(endX - x0) / av;
        if (t <= limit + MOTION_CONST.EPS) return t;
      }
      const legLen = Math.abs(x1 - x0);
      tStart += legLen / av;
      leg++;
      if (leg > maxLegs) break;
      x0 = x1;
      x1 = (x0 === R) ? L : R;
    }
    return null;
  }

  validate() {
    const errs = [];
    const { L, R, start, v } = this.params;
    if (R <= L + MOTION_CONST.EPS) errs.push('区间右端 R 必须大于左端 L');
    if (start < L - MOTION_CONST.EPS || start > R + MOTION_CONST.EPS) errs.push('起点必须在区间 [L, R] 内');
    if (Math.abs(v) < MOTION_CONST.EPS) errs.push('速度 v 不能为 0（否则无法往返）');
    return errs;
  }
}
