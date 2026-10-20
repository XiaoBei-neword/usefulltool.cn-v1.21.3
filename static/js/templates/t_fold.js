/* static/js/templates/t_fold.js — T3 数轴折线（凹槽形）：前进 → 斜下/上 → 斜回数轴 → 沿轴继续 */
'use strict';

/**
 * 折线路径（初中"折线动点"常见形状，凹槽/凸起形）：
 *   第 1 段：水平，在原数轴上从 L 前进到折点 c
 *   第 2 段：折段，与水平成 θ 角、长 h，方向向下或向上
 *   第 3 段：回轴段，与第 2 段成内角 φ（φ=0 表示自动取镜像角 180°−2θ，恰好落回数轴）；
 *           特例（φ 使第 3 段背离数轴）时走满 retLen 后末端停止，不补段
 *   第 4 段：仅当第 3 段落回数轴时存在，沿数轴继续向前，长 rightLen
 * 动点按弧长匀速行走：S = (a − L) + v·(t − t0)，夹在 [0, 总弧长]（不会飞出）。
 * 折线读数 = L + S（弯折数轴刻度）；投影到原数轴 = 动点水平坐标 x。
 */
class TFoldTemplate extends MotionTemplate {
  getStartTime() { return this.params.t0; }

  /** 折线几何：拐点 p1(折点)、p2(折段末)、p3(回轴末)、p4(终点) 与各段弧长 */
  _path() {
    const { L, c, theta, dir, h, phi, retLen, rightLen } = this.params;
    const rad = MotionUtils.toRad(theta);
    const s = dir === 'up' ? 1 : -1;                 // 折段的世界 y 方向符号
    const d2 = { x: Math.cos(rad), y: s * Math.sin(rad) };
    const p1 = { x: c, y: 0 };
    const p2 = { x: p1.x + h * d2.x, y: p1.y + h * d2.y };

    // 第 3 段方向：绕 p2 把 (p2→p1) 方向旋转 s·φ 得到（s 为折段方向符号）
    const phiEff = (phi > 0) ? phi : (180 - 2 * theta); // φ=0 → 自动镜像回轴
    const a = { x: -d2.x, y: -d2.y };
    const alpha = s * MotionUtils.toRad(phiEff);
    const ca = Math.cos(alpha), sa = Math.sin(alpha);
    const d3 = { x: a.x * ca - a.y * sa, y: a.x * sa + a.y * ca };

    // 第 3 段长度：朝数轴方向走则最多裁剪到数轴（落轴），否则走满 retLen（特例末端停止）
    let l3 = Math.max(0, retLen);
    let metAxis = false;
    if (Math.abs(p2.y) < MOTION_CONST.EPS) {
      metAxis = true;
      l3 = 0;
    } else if (d3.y !== 0 && Math.sign(d3.y) === -Math.sign(p2.y)) {
      const need = Math.abs(p2.y) / Math.abs(d3.y);
      if (need <= l3 + MOTION_CONST.EPS) { l3 = need; metAxis = true; }
    }
    const p3 = { x: p2.x + l3 * d3.x, y: metAxis ? 0 : p2.y + l3 * d3.y };
    const l4 = metAxis ? Math.max(0, rightLen) : 0;
    const p4 = { x: p3.x + l4, y: p3.y };

    return {
      p1, p2, p3, p4, d3, phiEff, metAxis,
      l1: Math.max(0, c - L),
      l2: Math.max(0, h),
      l3, l4,
    };
  }

  /** 时长 = 走完剩余弧长所需时间（有限） */
  getDuration() {
    const { a, v, t0, L } = this.params;
    const P = this._path();
    const total = P.l1 + P.l2 + P.l3 + P.l4;
    const s0 = MotionUtils.clamp(a - L, 0, total);
    if (Math.abs(v) < MOTION_CONST.EPS) return t0;
    const remain = v >= 0 ? total - s0 : s0;
    return t0 + remain / Math.abs(v);
  }

  /** 弧长 S → 折线上的世界坐标（分段线性，拐点处连续） */
  _pointAtArc(S) {
    const { L } = this.params;
    const P = this._path();
    if (S <= P.l1 + MOTION_CONST.EPS) return { x: L + S, y: 0 };
    if (S <= P.l1 + P.l2 + MOTION_CONST.EPS) {
      const u = S - P.l1;
      const t2 = u / Math.max(P.l2, MOTION_CONST.EPS);
      return { x: P.p1.x + (P.p2.x - P.p1.x) * t2, y: P.p1.y + (P.p2.y - P.p1.y) * t2 };
    }
    if (S <= P.l1 + P.l2 + P.l3 + MOTION_CONST.EPS) {
      const u = S - P.l1 - P.l2;
      const t3 = u / Math.max(P.l3, MOTION_CONST.EPS);
      return { x: P.p2.x + (P.p3.x - P.p2.x) * t3, y: P.p2.y + (P.p3.y - P.p2.y) * t3 };
    }
    const u = Math.min(S - P.l1 - P.l2 - P.l3, P.l4);
    return { x: P.p3.x + u, y: P.p3.y };
  }

  /** 纯函数求值：t → 折线位置 + 折线读数 + 原数轴投影 */
  position(t) {
    const { L, a, v, t0 } = this.params;
    const P = this._path();
    const total = P.l1 + P.l2 + P.l3 + P.l4;
    let S = (a - L) + v * Math.max(0, t - t0);
    S = MotionUtils.clamp(S, 0, total);
    const p = this._pointAtArc(S);
    return { x: p.x, y: p.y, kind: 'fold', projX: p.x, reading: L + S };
  }

  render(ctx, axis, t, opts) {
    const { L, showProj } = this.params;
    const col = themePalette();
    const P = this._path();
    const pts = [
      axis.worldToScreen(L, 0),
      axis.worldToScreen(P.p1.x, P.p1.y),
      axis.worldToScreen(P.p2.x, P.p2.y),
      axis.worldToScreen(P.p3.x, P.p3.y),
    ];
    if (P.l4 > 0) pts.push(axis.worldToScreen(P.p4.x, P.p4.y));

    ctx.save();
    // —— 折线路径 ——
    ctx.strokeStyle = col.fold;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();

    // —— 折点手柄（按住 ` 键可拖动；拖动模式下高亮）——
    ctx.fillStyle = opts && opts.foldDrag ? col.flash : col.fold;
    ctx.strokeStyle = col.nodeRing;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.rect(pts[1][0] - 5, pts[1][1] - 5, 10, 10);
    ctx.fill();
    ctx.stroke();

    // —— 折线刻度与角度标注（默认关闭，工具栏可开）——
    if (opts && opts.foldMarks) {
      const total = P.l1 + P.l2 + P.l3 + P.l4;
      const every = axis.scale > 30 ? 1 : 5;
      ctx.font = '10px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (let r = Math.ceil(L); r <= L + total + MOTION_CONST.EPS; r += every) {
        const S = r - L;
        if (S < -MOTION_CONST.EPS || S > total + MOTION_CONST.EPS) continue;
        const p = this._pointAtArc(S);
        const [px, py] = axis.worldToScreen(p.x, p.y);
        ctx.strokeStyle = col.fold;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, py - 4);
        ctx.lineTo(px, py + 4);
        ctx.stroke();
        ctx.fillStyle = col.foldSolid;
        ctx.fillText(MotionUtils.fmt(r), px, py + 6);
      }
      // θ 弧（折点处）与 φ 弧（回轴拐点处，即用户关心的那个角）
      this._drawAngleArc(ctx, axis, P.p1, { x: 1, y: 0 }, { x: P.p2.x - P.p1.x, y: P.p2.y - P.p1.y }, `θ=${MotionUtils.fmt(this.params.theta)}°`);
      this._drawAngleArc(ctx, axis, P.p2, { x: P.p1.x - P.p2.x, y: P.p1.y - P.p2.y }, { x: P.p3.x - P.p2.x, y: P.p3.y - P.p2.y }, `φ=${MotionUtils.fmt(P.phiEff)}°`);
    }

    // —— 投影辅助：不在数轴上的动点 → 原数轴（虚线 + 空心点）——
    if (showProj) {
      const pos = this.position(t);
      if (Math.abs(pos.y) > MOTION_CONST.EPS) {
        const [sxp, syp] = axis.worldToScreen(pos.x, pos.y);
        const [sxq] = axis.worldToScreen(pos.projX, 0);
        ctx.strokeStyle = col.foldHalo;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(sxp, syp);
        ctx.lineTo(sxq, axis.centerYpx);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(sxq, axis.centerYpx, 4, 0, Math.PI * 2);
        ctx.strokeStyle = col.hollow;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** 在拐点处画两方向之间的角弧与标签 */
  _drawAngleArc(ctx, axis, vertex, dirA, dirB, label) {
    const lenA = Math.hypot(dirA.x, dirA.y);
    const lenB = Math.hypot(dirB.x, dirB.y);
    if (lenA < MOTION_CONST.EPS || lenB < MOTION_CONST.EPS) return;
    const [vx, vy] = axis.worldToScreen(vertex.x, vertex.y);
    // 世界角 → 屏幕角（屏幕 y 向下，取负）
    const angA = -Math.atan2(dirA.y / lenA, dirA.x / lenA);
    const angB = -Math.atan2(dirB.y / lenB, dirB.x / lenB);
    ctx.save();
    ctx.strokeStyle = col.fold;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(vx, vy, 18, angA, angB, angB < angA);
    ctx.stroke();
    const mid = (angA + angB) / 2;
    ctx.fillStyle = col.foldSolid;
    ctx.font = '10px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, vx + Math.cos(mid) * 30, vy + Math.sin(mid) * 30);
    ctx.restore();
  }

  describe(t) {
    const p = this.position(t);
    const { c } = this.params;
    const P = this._path();
    const S = p.reading - this.params.L;
    let segName;
    if (S <= P.l1 + MOTION_CONST.EPS) segName = '第 1 段（数轴上前进）';
    else if (S <= P.l1 + P.l2 + MOTION_CONST.EPS) segName = '第 2 段（折段）';
    else if (S <= P.l1 + P.l2 + P.l3 + MOTION_CONST.EPS) segName = '第 3 段（回轴段）';
    else segName = '第 4 段（沿数轴继续）';
    return `${this.slotLabel} 点沿折线运动：t=${MotionUtils.fmt(t)}s 时处于${segName}，` +
      `折线读数 ${MotionUtils.fmt(p.reading)}，位置 (${MotionUtils.fmt(p.x)}, ${MotionUtils.fmt(p.y)})，` +
      `投影到原数轴为 ${MotionUtils.fmt(p.projX)}（折点 c=${MotionUtils.fmt(c)}，φ=${MotionUtils.fmt(P.phiEff)}°${P.metAxis ? '' : '，特例未回轴'}）。`;
  }

  /** 拐点事件：到达折点 / 进入回轴段 / 回到数轴 */
  getEvents() {
    const { a, v, t0, L } = this.params;
    if (Math.abs(v) < MOTION_CONST.EPS) return [];
    const P = this._path();
    const total = P.l1 + P.l2 + P.l3 + P.l4;
    const s0 = MotionUtils.clamp(a - L, 0, total);
    const evs = [];
    const push = (S, label, pt) => {
      const dS = S - s0;
      if ((v > 0 && dS < -MOTION_CONST.EPS) || (v < 0 && dS > MOTION_CONST.EPS)) return;
      if (S > total + MOTION_CONST.EPS) return;
      evs.push({ t: t0 + dS / v, label: `${this.slotLabel} ${label}`, x: pt.x, y: pt.y });
    };
    push(P.l1, `到达折点 c=${MotionUtils.fmt(this.params.c)}`, P.p1);
    push(P.l1 + P.l2, '进入回轴段', P.p2);
    if (P.metAxis) push(P.l1 + P.l2 + P.l3, '回到数轴', P.p3);
    return evs;
  }

  getKeyPoints() {
    const P = this._path();
    const pts = [{ x: this.params.L, y: 0 }, P.p1, P.p2, P.p3];
    if (P.l4 > 0) pts.push(P.p4);
    return pts;
  }

  /**
   * 折线：投影坐标 projX 关于弧长 S 分段线性（拐点处取值 L, p1.x, p2.x, p3.x, p4.x）。
   * 在每段内线性插值求 projX = endX 的 S，再换算 t = t0 + (S−s0)/v；
   * v 可正可负，取所有候选中最小的 t（首次到达）。
   */
  reachTime(endX) {
    const { L, a, v, t0 } = this.params;
    if (Math.abs(v) < MOTION_CONST.EPS) return null;
    const P = this._path();
    const total = P.l1 + P.l2 + P.l3 + P.l4;
    const s0 = MotionUtils.clamp(a - L, 0, total);
    const bounds = [0, P.l1, P.l1 + P.l2, P.l1 + P.l2 + P.l3, total];
    const xs = [L, P.p1.x, P.p2.x, P.p3.x, P.p4.x];
    let best = null;
    for (let i = 0; i < 4; i++) {
      const span = bounds[i + 1] - bounds[i];
      if (span <= MOTION_CONST.EPS) continue;
      const dx = xs[i + 1] - xs[i];
      if (Math.abs(dx) < MOTION_CONST.EPS) continue;
      const f = (endX - xs[i]) / dx;
      if (f < -MOTION_CONST.EPS || f > 1 + MOTION_CONST.EPS) continue;
      const S = bounds[i] + MotionUtils.clamp(f, 0, 1) * span;
      const dS = S - s0;
      if ((v > 0 && dS < -MOTION_CONST.EPS) || (v < 0 && dS > MOTION_CONST.EPS)) continue;
      const t = t0 + dS / v;
      if (best == null || t < best) best = t;
    }
    return best;
  }

  getConflicts() { return 'path'; }

  validate() {
    const errs = [];
    const { L, c, h, rightLen, theta, phi, a } = this.params;
    const P = this._path();
    if (c <= L + MOTION_CONST.EPS) errs.push('折点 c 必须大于折线左端 L');
    if (!(h > 0)) errs.push('折段长度 h 必须大于 0');
    if (!(theta > 0 && theta < 90)) errs.push('折角 θ 必须在 (0°, 90°) 内（90° 时镜像回轴退化）');
    if (phi < 0 || phi > 170) errs.push('内角 φ 必须在 [0°, 170°] 内（0 表示自动回轴）');
    if (!(rightLen > 0)) errs.push('沿数轴继续长度必须大于 0');
    const total = P.l1 + P.l2 + P.l3 + P.l4;
    if (a < L - MOTION_CONST.EPS || a > L + total + MOTION_CONST.EPS) {
      errs.push('起点 a 必须落在折线弧长范围内');
    }
    return errs;
  }
}
