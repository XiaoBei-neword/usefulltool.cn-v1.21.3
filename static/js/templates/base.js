/* static/js/templates/base.js — 常量、工具函数与模板基类 MotionTemplate */
'use strict';

/* 全局常量集中定义，避免魔法数字 */
const MOTION_CONST = {
  EPS: 1e-9,            // 浮点比较容差
  DEFAULT_T: 30,        // 存在无限时长模板时的默认总时长（秒）
  TRAIL_SAMPLES: 600,   // 轨迹采样点数上限
  TRAIL_MIN_DT: 0.02,   // 轨迹最小采样间隔（秒）
  FLASH_SPAN: 0.35,     // 事件闪光持续时间（秒）
  MAX_EVENTS: 300,      // 事件日志条数上限
  MAX_FRAME_DT: 0.1,    // 单帧时间增量上限（掉帧保护，秒）
  AXIS_TARGET_PX: 80,   // 主刻度目标屏幕间距（像素）
  AXIS_TICKS: [1, 2, 5, 10], // 刻度步进的“好数”基档
  // 槽位色：A–F 沿用品牌色，G–Z 按黄金角逐个取色，保证 26 个色相彼此远离
  SLOT_COLORS: (function () {
    const fixed = { A: '#e74c3c', B: '#3498db', C: '#27ae60', D: '#f39c12', E: '#9b59b6', F: '#1abc9c' };
    const colors = {};
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((ch, i) => {
      colors[ch] = fixed[ch] || ('hsl(' + Math.round((i * 137.508) % 360) + ', 58%, 42%)');
    });
    return colors;
  })(),
  SLOTS: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''),
};

/* 通用工具函数 */
const MotionUtils = {
  /** 数值显示：四舍五入到 2 位小数并去掉多余的 0 与 -0 */
  fmt(v) {
    if (v === Infinity || v === -Infinity) return '∞';
    if (typeof v !== 'number' || isNaN(v)) return '—';
    let r = Math.round(v * 100) / 100;
    if (Object.is(r, -0)) r = 0;
    return String(r);
  },
  clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); },
  toRad(deg) { return deg * Math.PI / 180; },
  sign(v) { return v > 0 ? 1 : v < 0 ? -1 : 0; },
  /**
   * 求 A·τ² + B·τ + C = 0 在 [lo, hi] 内的实根（含退化为一次方程的情况）。
   * 用于"动点何时到达指定坐标"的解析求解（匀变速段）。
   */
  solveQuad(A, B, C, lo, hi) {
    const out = [];
    const eps = 1e-9;
    if (Math.abs(A) < 1e-12) {
      if (Math.abs(B) < 1e-12) return out;
      const r = -C / B;
      if (r >= lo - eps && r <= hi + eps) out.push(MotionUtils.clamp(r, lo, hi));
      return out;
    }
    const disc = B * B - 4 * A * C;
    if (disc < 0) return out;
    const sq = Math.sqrt(disc);
    for (const r of [(-B + sq) / (2 * A), (-B - sq) / (2 * A)]) {
      if (r >= lo - eps && r <= hi + eps) out.push(MotionUtils.clamp(r, lo, hi));
    }
    return out;
  },
};

/**
 * 模板基类：所有运动模板必须实现
 *   constructor(params) / getDuration() / position(t) / render(ctx, axis, t, opts)
 *   describe(t) / getConflicts() / validate()
 * 核心约定：position(t) 必须是 t 的显式分段函数（纯函数），
 * 禁止用“上一帧位置 + 增量”累积，否则拖拽时间轴无法精确回放。
 */
class MotionTemplate {
  constructor(params) {
    this.params = params || {};
    this.slotLabel = 'P';        // 由融合引擎注入：该模板控制的主动点字母
    this.secondaryLabel = null;  // 双点模板（t_meet）的第二动点字母
  }

  /** 模板时长（秒）；无限时长返回 Infinity */
  getDuration() { return 0; }

  /** 模板开始接管动点的时刻 */
  getStartTime() { return 0; }

  /**
   * 纯函数求值：t → 位置。
   * 返回 { x, y, kind, ... }；kind 常见取值 'point' | 'fold'；
   * 折线模板额外返回 projX（在原数轴上的投影坐标）。
   * 要求：t<0、t>T 等边界均不得产生 NaN。
   */
  position(t) { return { x: 0, y: 0, kind: 'point' }; }

  /** 双点模板的第二个点（默认无） */
  positionSecondary(t) { return null; }

  /** 模板自带的附加绘制（折线路径、相遇标记等），在通用点/轨迹绘制之前调用 */
  render(ctx, axis, t, opts) {} // eslint-disable-line no-unused-vars

  /** 当前状态的中文文字描述（底部讲解区） */
  describe(t) { return ''; } // eslint-disable-line no-unused-vars

  /** 冲突组名（同组模板不可同时选中），默认无 */
  getConflicts() { return null; }

  /** 事件列表 [{t, label, x?, y?}]，maxT 为当前总时长（供无限模板截断） */
  getEvents(maxT) { return []; } // eslint-disable-line no-unused-vars

  /**
   * 结束点支持：动点（数轴坐标）首次到达 endX 的时刻；未到达返回 null。
   * horizon 为当前总时长上限（供无限时长模板截断搜索）。
   * 融合引擎取所有启用模板的最小到达时刻作为"全局停止时刻"。
   */
  reachTime(endX, horizon) { return null; } // eslint-disable-line no-unused-vars

  /** AutoFit 需要纳入视野的关键点 [{x, y}] */
  getKeyPoints() { return []; }

  /** 参数校验，返回中文错误信息数组（空数组 = 通过） */
  validate() { return []; }
}

/* ---------- 夜间模式配色桥（只读颜色，绝不触碰 position/融合/命名三大不变式） ----------
   themePalette() 从当前生效的 CSS 变量取色：浅色值与写死十六进制一一对应（浅色画布逐像素不变），
   深色档由 main.css 的 [data-theme="dark"] 覆盖。按主题缓存，切主题时随 szthemechange 失效。 */
window.szTheme = (document.documentElement.dataset.theme === 'dark') ? 'dark' : 'light';

const THEME_COLOR_VARS = {
  grid:       ['--ax-grid',       '#e7ecf2'],
  axis:       ['--ax-axis',       '#2c3e50'],
  origin:     ['--ax-origin',     '#1e3a8a'],
  tick:       ['--ax-tick',       '#4a5b6c'],
  unit:       ['--ax-unit',       '#8a97a6'],
  pillBg:     ['--ax-pill-bg',    '#ffffff'],
  pillInk:    ['--ax-pill-ink',   '#5b6b7c'],
  nodeRing:   ['--ax-node-ring',  '#ffffff'],
  flash:      ['--ax-flash',      '#f5b301'],
  accentLine: ['--ax-accent-line','#94a3b8'],
  accentInk:  ['--ax-accent-ink', '#64748b'],
  fold:       ['--ax-fold',       '#7c3aed'],
  foldSolid:  ['--ax-fold-solid', '#6d28d9'],
  foldHalo:   ['--ax-fold-halo',  '#9ca3af'],
  hollow:     ['--ax-hollow',     '#6b7280'],
  meet:       ['--ax-meet',       '#b45309'],
  warnLine:   ['--ax-warn-line',  '#b0852b'],
  warnInk:    ['--ax-warn-ink',   '#8a6d00'],
};

let _paletteCache = { theme: null, p: null };

function themePalette() {
  const theme = window.szTheme;
  if (_paletteCache.theme === theme && _paletteCache.p) return _paletteCache.p;
  const css = getComputedStyle(document.documentElement);
  const p = {};
  for (const key in THEME_COLOR_VARS) {
    const spec = THEME_COLOR_VARS[key];
    p[key] = (css.getPropertyValue(spec[0]) || '').trim() || spec[1];
  }
  // 槽位色沿用 MOTION_CONST.SLOT_COLORS；深色画布上把 HSL 生成色的亮度抬高，固定 A–F 色保持不变
  const slots = {};
  for (const s in MOTION_CONST.SLOT_COLORS) {
    const c = MOTION_CONST.SLOT_COLORS[s];
    const m = /^hsl\((\d+),\s*58%,\s*42%\)$/.exec(c);
    slots[s] = (theme === 'dark' && m) ? ('hsl(' + m[1] + ', 68%, 66%)') : c;
  }
  p.slots = slots;
  _paletteCache = { theme, p };
  return p;
}

window.addEventListener('szthemechange', function () {
  window.szTheme = (document.documentElement.dataset.theme === 'dark') ? 'dark' : 'light';
  _paletteCache = { theme: null, p: null };
});
