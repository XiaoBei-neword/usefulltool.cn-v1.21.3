/* static/js/templates/t_state.js — T4 点的状态改变：分段运动（继续/停留/反向/跳变，可匀变速） */
'use strict';

/* 动作的中文说明 */
const STATE_ACTION_LABELS = {
  continue: '继续',
  stop: '停留',
  reverse: '反向',
  jump: '跳变',
};

class TStateTemplate extends MotionTemplate {
  getStartTime() { return 0; }

  getDuration() {
    const segs = this.params.segments || [];
    return segs.reduce((m, s) => Math.max(m, s.t1), 0);
  }

  /**
   * 纯函数求值：按时间顺序逐段累计位置与速度（显式分段函数，可精确回放）。
   * 每段的运动学公式：x(τ) = x_in + v0·τ + ½·a·τ²，其中 x_in、v0 由动作决定：
   *   continue：x_in = 上段末位置；v0 = 本段指定速度（未指定则继承上段末速度）
   *   stop    ：位置全程保持 x_in（停留）
   *   reverse ：v0 = -上段末速度（反向）
   *   jump    ：x_in = jumpTo（跳变到指定坐标），v0 = 本段指定速度
   * 段与段之间的空隙（时间未覆盖处）视为停留。
   */
  _eval(t) {
    const { x0, segments } = this.params;
    let x = x0;      // 当前位置（进入下一段时的初值）
    let vin = 0;     // 继承速度（上段末速度）
    for (let i = 0; i < (segments || []).length; i++) {
      const seg = segments[i];
      const dur = Math.max(0, seg.t1 - seg.t0);
      if (t < seg.t0 - MOTION_CONST.EPS) break; // 尚未进入该段 → 停留在当前 x

      const tau = MotionUtils.clamp(t - seg.t0, 0, dur);
      let v0, xin;
      switch (seg.action) {
        case 'stop':   v0 = 0; xin = x; break;
        case 'jump':   v0 = (seg.v == null ? 0 : seg.v); xin = (seg.jumpTo == null ? x : seg.jumpTo); break;
        case 'reverse': v0 = -vin; xin = x; break;
        default:       v0 = (seg.v == null ? vin : seg.v); xin = x;
      }
      const acc = seg.a || 0;
      // 匀变速直线运动公式
      const px = xin + v0 * tau + 0.5 * acc * tau * tau;

      if (t < seg.t1 - MOTION_CONST.EPS) {
        // t 落在本段内：直接返回
        return { x: px, segIndex: i, seg, v: v0 + acc * tau };
      }
      // 计算本段末状态，供下一段继承
      x = xin + v0 * dur + 0.5 * acc * dur * dur;
      vin = v0 + acc * dur;
    }
    // 所有段都已结束（或 t 早于首段）：停留
    return { x, segIndex: -1, seg: null, v: 0 };
  }

  position(t) {
    const r = this._eval(t);
    return { x: r.x, y: 0, kind: 'point' };
  }

  render(ctx, axis, t, opts) {
    // 在数轴上标注每个分段切换时刻对应的位置（虚线小竖线 + t 标签）
    if (!opts.labels) return;
    const cy = axis.centerYpx;
    const p = themePalette();
    ctx.save();
    ctx.font = '10px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const seg of this.params.segments || []) {
      const p = this.position(seg.t0);
      const sx = axis.xToScreen(p.x);
      ctx.strokeStyle = p.accentLine;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(sx, cy - 14);
      ctx.lineTo(sx, cy + 14);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = p.accentInk;
      ctx.fillText(`t=${MotionUtils.fmt(seg.t0)}s`, sx, cy - 28);
    }
    ctx.restore();
  }

  describe(t) {
    const r = this._eval(t);
    const head = `${this.slotLabel} 点（分段状态）：t=${MotionUtils.fmt(t)}s 时位于 ${MotionUtils.fmt(r.x)}，距原点 ${MotionUtils.fmt(Math.abs(r.x))} 个单位。`;
    if (r.segIndex < 0) return head + ' 当前处于停留/初始状态。';
    const s = r.seg;
    return head +
      ` 正处于第 ${r.segIndex + 1} 段（t∈[${MotionUtils.fmt(s.t0)}, ${MotionUtils.fmt(s.t1)}]，` +
      `动作：${STATE_ACTION_LABELS[s.action] || s.action}，v=${MotionUtils.fmt(s.v)}，a=${MotionUtils.fmt(s.a || 0)}），当前瞬时速度 ${MotionUtils.fmt(r.v)}。`;
  }

  getEvents() {
    const evs = [];
    (this.params.segments || []).forEach((s, i) => {
      const p = this.position(s.t0);
      evs.push({
        t: s.t0,
        label: `${this.slotLabel} 进入第 ${i + 1} 段（${STATE_ACTION_LABELS[s.action] || s.action}）`,
        x: p.x, y: 0,
      });
    });
    return evs;
  }

  getKeyPoints() {
    const pts = [{ x: this.params.x0, y: 0 }];
    for (const s of this.params.segments || []) {
      pts.push({ x: this.position(s.t0).x, y: 0 });
      pts.push({ x: this.position(s.t1).x, y: 0 });
    }
    return pts;
  }

  /**
   * 分段状态：逐段累计进入位置/速度，在每段内解
   *   x_in + v0·τ + ½a·τ² = endX（τ ∈ [0, 段时长]）
   * 取所有段中最小的到达时刻（首次到达）。
   */
  reachTime(endX) {
    const { x0, segments } = this.params;
    let x = x0, vin = 0, best = null;
    for (const seg of segments || []) {
      const dur = Math.max(0, seg.t1 - seg.t0);
      let v0, xin;
      switch (seg.action) {
        case 'stop':    v0 = 0; xin = x; break;
        case 'jump':    v0 = (seg.v == null ? 0 : seg.v); xin = (seg.jumpTo == null ? x : seg.jumpTo); break;
        case 'reverse': v0 = -vin; xin = x; break;
        default:        v0 = (seg.v == null ? vin : seg.v); xin = x;
      }
      const acc = seg.a || 0;
      for (const tau of MotionUtils.solveQuad(0.5 * acc, v0, xin - endX, 0, dur)) {
        const t = seg.t0 + tau;
        if (best == null || t < best) best = t;
      }
      x = xin + v0 * dur + 0.5 * acc * dur * dur;
      vin = v0 + acc * dur;
    }
    return best;
  }

  validate() {
    const errs = [];
    const segs = this.params.segments || [];
    if (!segs.length) { errs.push('至少需要 1 个分段'); return errs; }
    for (let i = 0; i < segs.length; i++) {
      if (segs[i].t1 <= segs[i].t0 + MOTION_CONST.EPS) {
        errs.push(`第 ${i + 1} 段要求 t1 > t0`);
      }
      if (segs[i].action === 'jump' && segs[i].jumpTo == null) {
        errs.push(`第 ${i + 1} 段动作为跳变，必须指定跳变坐标`);
      }
    }
    for (let i = 1; i < segs.length; i++) {
      if (segs[i].t0 < segs[i - 1].t1 - MOTION_CONST.EPS) {
        errs.push('分段时间区间不能重叠');
        break;
      }
    }
    return errs;
  }
}
