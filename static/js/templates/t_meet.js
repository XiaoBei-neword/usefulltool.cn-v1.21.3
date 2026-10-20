/* static/js/templates/t_meet.js — T5 双点相遇/追及：t* = (b-a)/(va-vb) */
'use strict';

class TMeetTemplate extends MotionTemplate {
  getStartTime() { return this.params.t0; }

  getDuration() { return this.params.t0 + this.params.T; }

  /* A、B 各自匀速；t < t0 时静止在各自起点（纯函数） */
  _posA(t) {
    const { a, va, t0 } = this.params;
    return a + va * Math.max(0, t - t0);
  }

  _posB(t) {
    const { b, vb, t0 } = this.params;
    return b + vb * Math.max(0, t - t0);
  }

  position(t) { return { x: this._posA(t), y: 0, kind: 'point' }; }
  positionSecondary(t) { return { x: this._posB(t), y: 0, kind: 'point' }; }

  /**
   * 相遇/追及分析（注意 v_a = v_b 的除零情况）：
   *   v_a ≠ v_b 时，令 a + va·τ = b + vb·τ 解得 τ* = (b-a)/(va-vb)，t* = t0 + τ*；
   *   v_a = v_b 时：a = b → 始终重合；a ≠ b → 永不相交。
   * 速度同号视为“追及”，异号视为“相遇”。
   */
  meetInfo() {
    const { a, va, b, vb, t0, T } = this.params;
    if (Math.abs(va - vb) < MOTION_CONST.EPS) {
      if (Math.abs(a - b) < MOTION_CONST.EPS) return { type: 'always' };
      return { type: 'never' };
    }
    const tau = (b - a) / (va - vb);
    const tm = t0 + tau;
    const xm = a + va * tau;
    if (tau < -MOTION_CONST.EPS || tau > T + MOTION_CONST.EPS) {
      return { type: 'outside', tm, xm };
    }
    const kind = (va * vb > 0) ? '追及' : '相遇';
    return { type: 'meet', tm, xm, kind };
  }

  render(ctx, axis, t, opts) {
    const info = this.meetInfo();
    if (info.type !== 'meet' && info.type !== 'outside') return;
    if (info.type !== 'meet') return;

    // 相遇点标记：星标 + 时刻标注
    const sx = axis.xToScreen(info.xm);
    const cy = axis.centerYpx;
    const p = themePalette();
    ctx.save();
    const near = Math.abs(t - info.tm) < MOTION_CONST.FLASH_SPAN;
    ctx.strokeStyle = near ? p.flash : p.meet;
    ctx.lineWidth = near ? 2.5 : 1.6;
    // 星标（五角星近似为菱形×2）
    ctx.beginPath();
    ctx.moveTo(sx, cy - 11);
    ctx.lineTo(sx + 4, cy - 4);
    ctx.lineTo(sx + 11, cy);
    ctx.lineTo(sx + 4, cy + 4);
    ctx.lineTo(sx, cy + 11);
    ctx.lineTo(sx - 4, cy + 4);
    ctx.lineTo(sx - 11, cy);
    ctx.lineTo(sx - 4, cy - 4);
    ctx.closePath();
    ctx.stroke();
    if (opts.labels) {
      ctx.fillStyle = near ? p.warnInk : p.meet;
      ctx.font = 'bold 12px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`${info.kind} t*=${MotionUtils.fmt(info.tm)}s, x=${MotionUtils.fmt(info.xm)}`, sx, cy + 34);
    }
    ctx.restore();
  }

  describe(t) {
    const xa = this._posA(t);
    const xb = this._posB(t);
    const d = Math.abs(xa - xb);
    const { a, va, b, vb } = this.params;
    const info = this.meetInfo();
    let meetText;
    switch (info.type) {
      case 'always': meetText = '两点速度相同且起点重合，始终重合。'; break;
      case 'never': meetText = '两点速度相同、起点不同，永不相交。'; break;
      case 'outside': meetText = `理论${(va * vb > 0) ? '追及' : '相遇'}时刻在观察时长之外（t*=${MotionUtils.fmt(info.tm)}s）。`; break;
      default: meetText = `${info.kind}时刻 t*=${MotionUtils.fmt(info.tm)}s（位置 ${MotionUtils.fmt(info.xm)}）${t >= info.tm - MOTION_CONST.EPS ? '，已'+info.kind : '，尚未'+info.kind}。`;
    }
    const la = this.slotLabel || 'A';
    const lb = this.secondaryLabel || 'B';
    return `${la} 点（起点 ${MotionUtils.fmt(a)}，v=${MotionUtils.fmt(va)}）：t=${MotionUtils.fmt(t)}s 时位于 ${MotionUtils.fmt(xa)}；` +
      `${lb} 点（起点 ${MotionUtils.fmt(b)}，v=${MotionUtils.fmt(vb)}）：位于 ${MotionUtils.fmt(xb)}。` +
      `两点距离 d(t)=|xa−xb|=${MotionUtils.fmt(d)}。${meetText}`;
  }

  getEvents() {
    const info = this.meetInfo();
    if (info.type !== 'meet') return [];
    return [{
      t: info.tm,
      label: `A 与 B ${info.kind}（位置 ${MotionUtils.fmt(info.xm)}）`,
      x: info.xm, y: 0,
    }];
  }

  /** 结束点针对主槽位动点（A 点）：a + va·τ = endX */
  reachTime(endX) {
    const { a, va, t0, T } = this.params;
    if (Math.abs(va) < MOTION_CONST.EPS) return null;
    const tau = (endX - a) / va;
    if (tau < -MOTION_CONST.EPS || tau > T + MOTION_CONST.EPS) return null;
    return t0 + Math.max(0, tau);
  }

  getKeyPoints() {
    const { a, va, b, vb, t0, T } = this.params;
    return [
      { x: a, y: 0 }, { x: a + va * T, y: 0 },
      { x: b, y: 0 }, { x: b + vb * T, y: 0 },
    ];
  }

  validate() {
    const errs = [];
    if (!(this.params.T > 0)) errs.push('观察时长 T 必须大于 0');
    return errs;
  }
}
