/* static/js/registry.js — 前端模板注册表 + 融合引擎 FusionEngine */
'use strict';

/* 模板注册表：id → 模板类 */
const TemplateRegistry = {
  t_uniform: TUniformTemplate,
  t_bounce: TBounceTemplate,
  t_fold: TFoldTemplate,
  t_state: TStateTemplate,
  t_meet: TMeetTemplate,
};

/** t_meet 的副槽位 = 主槽位的下一个字母（A–Z 顺序），Z 无副槽位 */
function meetSecondarySlot(slot) {
  const i = MOTION_CONST.SLOTS.indexOf(slot);
  return (i >= 0 && i + 1 < MOTION_CONST.SLOTS.length) ? MOTION_CONST.SLOTS[i + 1] : null;
}

/**
 * 融合引擎：管理融合栈（entries），把多个模板融合成复合运动。
 *
 * entries 数组顺序即融合顺序（用户可用 ↑↓ 调整）。
 * 每个条目：{ uid, id, name, slot, params, enabled, instance, slots }
 *
 * 接管规则（核心，见 README「模板融合规则」）：
 *   对槽位 s，在所有绑定到 s 且启用的条目中，
 *   取「起始时刻 ≤ t」的最后一个（融合顺序上最靠后的）为当前接管者；
 *   若没有任何条目起始时刻 ≤ t，则取第一个（其 position 对 t<t0 返回起点）。
 *   —— 时间区间不重叠 ⇒ 自然形成前后拼接；
 *   —— 区间重叠 ⇒ 后选模板从其起始时刻起完全接管前者（黄色警告提示）。
 */
class FusionEngine {
  constructor(entries) {
    this.entries = entries || [];
    this.eventList = [];
    this.warningList = [];
    this.buildInstances();
    this.setHorizon(null);
  }

  /** 根据当前 params 重建各模板实例（参数修改后调用） */
  buildInstances() {
    for (const e of this.entries) {
      const Cls = TemplateRegistry[e.id];
      if (!Cls) continue;
      e.instance = new Cls(e.params);
      // t_meet 占用主槽位 + 下一个字母槽位（双点模板）
      if (e.id === 't_meet') {
        const sec = meetSecondarySlot(e.slot);
        e.slots = sec ? [e.slot, sec] : [e.slot];
        e.instance.secondaryLabel = e.pointName2 || sec || e.slot;
      } else {
        e.slots = [e.slot];
      }
      e.instance.slotLabel = e.pointName || e.slot;
    }
  }

  /** 当前有动点的槽位列表 */
  usedSlots() {
    return MOTION_CONST.SLOTS.filter(s =>
      this.entries.some(e => e.enabled && e.slots && e.slots.includes(s))
    );
  }

  /** 槽位 s 在时刻 t 的接管条目 */
  _chosenFor(slot, t) {
    const list = this.entries.filter(e => e.enabled && e.slots && e.slots.includes(slot));
    if (!list.length) return null;
    let chosen = list[0];
    for (const e of list) {
      if (e.instance && t >= e.instance.getStartTime() - MOTION_CONST.EPS) chosen = e;
    }
    return chosen;
  }

  /**
   * 槽位 s 在时刻 t 的位置（纯函数，可任意回放/倒放）。
   * t_meet 条目在主槽位返回 A 点位置，在副槽位返回 B 点位置。
   */
  position(slot, t) {
    const e = this._chosenFor(slot, t);
    if (!e || !e.instance) return null;
    const p = (e.slot === slot)
      ? e.instance.position(t)
      : e.instance.positionSecondary(t);
    return p ? Object.assign({ slot }, p) : null;
  }

  /** 当前时刻真正接管各槽位的条目（去重，用于底部文字讲解） */
  activeEntries(t) {
    const out = [];
    const seen = new Set();
    for (const slot of this.usedSlots()) {
      const e = this._chosenFor(slot, t);
      if (e && !seen.has(e)) { seen.add(e); out.push(e); }
    }
    return out;
  }

  /**
   * 融合后总时长 T = max(各启用模板时长)；
   * 存在无限时长模板时用 fallback（默认 30s）补齐。
   */
  totalDuration(fallback) {
    const fb = fallback == null ? MOTION_CONST.DEFAULT_T : fallback;
    let m = 0;
    let hasInf = false;
    for (const e of this.entries) {
      if (!e.enabled || !e.instance) continue;
      const d = e.instance.getDuration();
      if (!isFinite(d)) hasInf = true;
      else m = Math.max(m, d);
    }
    return hasInf ? Math.max(m, fb) : m;
  }

  /** 设置总时长（事件生成时用于截断无限模板的事件列表），并重算事件、警告与全局停止时刻 */
  setHorizon(T) {
    const horizon = (T == null) ? this.totalDuration(MOTION_CONST.DEFAULT_T) : T;
    let evs = [];
    for (const e of this.entries) {
      if (!e.enabled || !e.instance) continue;
      evs = evs.concat(e.instance.getEvents(horizon));
    }
    evs.sort((a, b) => a.t - b.t);
    this.eventList = evs.slice(0, MOTION_CONST.MAX_EVENTS);
    this.warningList = this._computeWarnings();
    this.stopT = this._computeStopTime(horizon);
  }

  /**
   * 结束点语义：任一启用模板的动点到达其 endX 时，停止所有动点运动。
   * 全局停止时刻 = 各启用且开启结束点的模板 reachTime(endX) 的最小值；无则为 null。
   */
  _computeStopTime(horizon) {
    let best = null;
    for (const e of this.entries) {
      if (!e.enabled || !e.instance) continue;
      if (!e.params || !e.params.endEnabled) continue;
      const rt = e.instance.reachTime(e.params.endX, horizon);
      if (rt == null) continue;
      if (best == null || rt < best) best = rt;
    }
    return best;
  }

  /** 槽位 s 在时刻 t 的显示名称（自定义动点名优先，否则槽位字母） */
  nameFor(slot, t) {
    const e = this._chosenFor(slot, t);
    if (!e) return slot;
    if (e.slot === slot) return e.pointName || slot;
    return e.pointName2 || slot;
  }

  /**
   * 时间区间冲突检测：同一槽位上，若后选条目的起始时刻落在先选条目的
   * 时间区间内（先选为无限时长时恒成立），则“后者覆盖前者”，给出黄色警告。
   */
  _computeWarnings() {
    const warns = [];
    const nameOf = (e) => e.name || e.id;
    for (const slot of MOTION_CONST.SLOTS) {
      const list = this.entries.filter(e => e.enabled && e.slots && e.slots.includes(slot));
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const ei = list[i], ej = list[j]; // j 为后选
          const si = ei.instance.getStartTime();
          const di = ei.instance.getDuration();
          const sj = ej.instance.getStartTime();
          if (sj < si + di - MOTION_CONST.EPS) {
            warns.push({
              level: 'warn',
              text: `「${nameOf(ej)}」与「${nameOf(ei)}」共同控制 ${slot} 点：时间区间冲突，后者覆盖前者。`,
            });
          }
        }
      }
    }
    // conflictGroup 冲突（首页已拦截，此处兜底提示）
    const groups = {};
    for (const e of this.entries) {
      if (!e.enabled || !e.instance) continue;
      const g = e.instance.getConflicts && e.instance.getConflicts();
      if (!g) continue;
      if (groups[g]) {
        warns.push({
          level: 'error',
          text: `「${nameOf(e)}」与「${groups[g]}」同属冲突组「${g}」（路径形状冲突），建议取消其中一个。`,
        });
      } else {
        groups[g] = nameOf(e);
      }
    }
    // 各模板参数校验错误
    for (const e of this.entries) {
      if (!e.instance) continue;
      for (const msg of e.instance.validate()) {
        warns.push({ level: 'error', text: `「${nameOf(e)}」参数错误：${msg}` });
      }
    }
    return warns;
  }
}
