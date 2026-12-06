/* static/js/geometry.js — 几何模型模拟器 (/geometry)
 * 纯原生 JS + 高清 Canvas 2D 交互引擎（零外部依赖，无 innerHTML）。
 * 覆盖中考六大经典几何模型：手拉手、一线三等角、半角、将军饮马、折叠、瓜豆原理。
 */
(function () {
  'use strict';

  /* ============================== 1. 数学与向量工具 ============================== */
  const DEG = Math.PI / 180;
  const RAD = 180 / Math.PI;

  const vAdd = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
  const vSub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const vMul = (a, s) => ({ x: a.x * s, y: a.y * s });
  const vDot = (a, b) => a.x * b.x + a.y * b.y;
  const vCross = (a, b) => a.x * b.y - a.y * b.x;
  const vLen = (a) => Math.hypot(a.x, a.y);
  const vDist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const vNorm = (a) => {
    const l = Math.hypot(a.x, a.y) || 1;
    return { x: a.x / l, y: a.y / l };
  };
  const vLerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const vRot = (p, rad) => {
    const c = Math.cos(rad), s = Math.sin(rad);
    return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
  };
  const vRotAround = (p, o, rad) => vAdd(o, vRot(vSub(p, o), rad));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  function projectToLine(p, a, b) {
    const ab = vSub(b, a);
    const len2 = vDot(ab, ab) || 1;
    const t = vDot(vSub(p, a), ab) / len2;
    return vAdd(a, vMul(ab, t));
  }

  function intersectLines(p1, p2, p3, p4) {
    const d1 = vSub(p2, p1);
    const d2 = vSub(p4, p3);
    const denom = vCross(d1, d2);
    if (Math.abs(denom) < 1e-6) return null;
    const t = vCross(vSub(p3, p1), d2) / denom;
    return vAdd(p1, vMul(d1, t));
  }

  function angleBetweenLinesDeg(p1, p2, p3, p4) {
    const u = vNorm(vSub(p2, p1));
    const v = vNorm(vSub(p4, p3));
    const c = clamp(Math.abs(vDot(u, v)), 0, 1);
    return Math.acos(c) * RAD;
  }

  function angle3Deg(a, vertex, b) {
    const u = vNorm(vSub(a, vertex));
    const v = vNorm(vSub(b, vertex));
    return Math.acos(clamp(vDot(u, v), -1, 1)) * RAD;
  }

  function fmt(n, digits) {
    const d = digits === undefined ? 2 : digits;
    if (!Number.isFinite(n)) return '—';
    const val = Math.abs(n) < 1e-6 ? 0 : n;
    return val.toFixed(d);
  }

  /* ============================== 2. DOM 辅助 ============================== */
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  /* ============================== 3. 配色读取（跟随日/夜主题） ============================== */
  function readPalette() {
    const s = getComputedStyle(document.documentElement);
    const get = (name, fb) => (s.getPropertyValue(name) || '').trim() || fb;
    const dark = document.documentElement.dataset.theme === 'dark';
    return {
      dark,
      bg: get('--canvas-bg', dark ? '#121316' : '#ffffff'),
      grid: get('--ax-grid', dark ? '#23262c' : '#eef1f5'),
      text: get('--text', dark ? '#ececee' : '#111827'),
      muted: get('--muted', dark ? '#a3a6ad' : '#4b5563'),
      faint: get('--faint', dark ? '#8a8d95' : '#6b7280'),
      border: get('--border', dark ? '#2a2c31' : '#e5e7eb'),
      primary: get('--primary', '#2563eb'),
      primaryInk: get('--primary-ink', dark ? '#7aa7ff' : '#1d4ed8'),
      primaryWash: get('--primary-wash', dark ? '#16213a' : '#eff4ff'),
      success: get('--success', dark ? '#34d399' : '#16a34a'),
      successInk: get('--success-ink', dark ? '#6ee7b7' : '#15803d'),
      ai: get('--color-ai', dark ? '#8b7ff5' : '#6d5ef0'),
      amber: get('--ax-meet', dark ? '#f0a840' : '#d97706'),
      rose: get('--err', dark ? '#f87171' : '#dc2626'),
      teal: dark ? '#2dd4bf' : '#0d9488',
      nodeRing: get('--ax-node-ring', dark ? '#121316' : '#ffffff'),
      axis: get('--ax-axis', dark ? '#c9cdd4' : '#1f2937'),
      fillBlue: dark ? 'rgba(59, 130, 246, 0.16)' : 'rgba(37, 99, 235, 0.10)',
      fillBlueStrong: dark ? 'rgba(59, 130, 246, 0.28)' : 'rgba(37, 99, 235, 0.20)',
      fillAi: dark ? 'rgba(139, 127, 245, 0.18)' : 'rgba(109, 94, 240, 0.12)',
      fillAiStrong: dark ? 'rgba(139, 127, 245, 0.30)' : 'rgba(109, 94, 240, 0.22)',
      fillGreen: dark ? 'rgba(52, 211, 153, 0.16)' : 'rgba(22, 163, 74, 0.12)',
      fillAmber: dark ? 'rgba(240, 168, 64, 0.16)' : 'rgba(217, 119, 6, 0.12)',
      fillPaper: dark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(248, 250, 252, 0.92)',
      fillPaperBack: dark ? 'rgba(59, 130, 246, 0.24)' : 'rgba(37, 99, 235, 0.14)',
      riverBg: dark ? 'rgba(59, 130, 246, 0.12)' : 'rgba(37, 99, 235, 0.08)',
    };
  }

  /* ============================== 4. 状态管理 ============================== */
  const MODEL_DEFAULTS = {
    hand: { shape: 'equilateral', angleDeg: 40, ratio: 0.72 },
    ktype: { alphaDeg: 90, px: -0.45, hC: 1.95, congruent: false },
    half: { eRatio: 0.36 },
    horse: { ax: -2.8, ay: 2.1, bx: 2.8, by: 1.25, px: -0.9 },
    fold: { eRatio: 0.48, fRatio: 0.74 },
    guadou: { track: 'line', thetaDeg: 60, k: 1.0, param: 0.25 },
  };

  const state = {
    model: 'hand',
    demo: 0,
    demoPlaying: false,
    playing: false,
    playDir: 1,
    showAux: true,
    showLabels: true,
    showTrail: true,
    snapMsg: '',
    snapKind: 'ok',
    hoverHandle: null,
    dragHandle: null,
    params: {
      hand: Object.assign({}, MODEL_DEFAULTS.hand),
      ktype: Object.assign({}, MODEL_DEFAULTS.ktype),
      half: Object.assign({}, MODEL_DEFAULTS.half),
      horse: Object.assign({}, MODEL_DEFAULTS.horse),
      fold: Object.assign({}, MODEL_DEFAULTS.fold),
      guadou: Object.assign({}, MODEL_DEFAULTS.guadou),
    },
    trails: {
      guadouP: [],
      guadouQ: [],
      handD: [],
    },
  };

  /* ============================== 5. 模型元数据与证明思路 ============================== */
  const MODEL_META = {
    hand: {
      hint: '拖动点 C 绕点 O 旋转（自动吸附特殊角）',
      badge: '△OAC ≅ △OBD',
      proofSteps: [
        '由共顶点等腰三角形性质：OA = OB，OC = OD，且顶角 ∠AOB = ∠COD = α。',
        '两顶角同时加上（或减去）公共角 ∠BOC，可得 ∠AOC = ∠BOD。',
        '由 SAS 判定 △OAC ≅ △OBD，从而直接得出对应边 AC = BD。',
        '由全等得对应角 ∠OAC = ∠OBD，再利用“8 字形”三角形内角和，推出 AC 与 BD 所成夹角恒等于顶角 α。',
      ],
      proofTip: '口诀：左手拉左手（AC），右手拉右手（BD），旋转 α 度完全重合！',
    },
    ktype: {
      hint: '左右拖动点 P（吸附中点），或拖动点 C 调整高度',
      badge: '△ACP ~ △BPD',
      proofSteps: [
        '点 A、P、B 共线于直线 l，平角为 180°，故 ∠1 + α + ∠2 = 180°，即 ∠1 + ∠2 = 180° − α。',
        '在 △ACP 中，∠A = α，内角和推出 ∠1 + ∠C = 180° − α，因此 ∠C = ∠2。',
        '同理可得 ∠D = ∠1，又 ∠A = ∠B = α，由 AA 判定 △ACP ~ △BPD。',
        '当额外满足 PC = PD 时，相似比为 1，升级为全等 △ACP ≅ △BPD（AAS）。',
      ],
      proofTip: '口诀：同侧三等角，平角倒角出相似；若有对应边相等，立刻升级为全等。',
    },
    half: {
      hint: '沿 BC 拖动点 E（或沿 CD 拖动点 F），自动保持 ∠EAF = 45°',
      badge: 'EF = BE + DF',
      proofSteps: [
        '将 △ADF 绕顶点 A 顺时针旋转 90°，使 AD 与 AB 重合，点 F 落到 CB 延长线上的点 G。',
        '旋转后 AG = AF，BG = DF，且 ∠BAG = ∠DAF。',
        '因为 ∠EAF = 45°，故 ∠EAG = ∠BAE + ∠BAG = ∠BAE + ∠DAF = 90° − 45° = 45° = ∠EAF。',
        '结合公共边 AE，由 SAS 证得 △AEG ≅ △AEF，从而 EF = EG = BE + BG = BE + DF；△CEF 周长恒为 2a。',
      ],
      proofTip: '口诀：正方形内含 45° 半角，旋转 90° 拼全等，折线变直线！',
    },
    horse: {
      hint: '拖动点 P 沿河岸 l 移动（靠近最优点自动吸附），点 A、B 也可拖动',
      badge: 'PA + PB ≥ A′B',
      proofSteps: [
        '作定点 A 关于直线 l 的轴对称点 A′，则直线 l 垂直平分线段 AA′。',
        '对直线 l 上任意动点 P，由垂直平分线性质恒有 PA = PA′。',
        '因此折线路径长 PA + PB = PA′ + PB。',
        '由“两点之间线段最短”，PA′ + PB ≥ A′B，当且仅当 A′、P、B 三点共线（即 P 落在 A′B 与 l 的交点 P*）时取最小值。',
      ],
      proofTip: '口诀：同侧两定点，作对称化折为直，三点共线即最短！',
    },
    fold: {
      hint: '拖动折痕端点 E（BC 上）或 F（CD 上），观察翻折不变量',
      badge: '△EFC ≅ △EFC′',
      proofSteps: [
        '折叠本质是关于折痕 EF 的轴对称变换，翻折前后图形全等：△EFC ≅ △EFC′。',
        '由此直接得到对应边相等（EC = EC′，FC = FC′）与对应角相等（∠EFC = ∠EFC′，∠FEC = ∠FEC′）。',
        '连接对应点 C 与 C′，折痕 EF 必是线段 CC′ 的垂直平分线，即 EF ⊥ CC′ 且 CM = C′M。',
      ],
      proofTip: '口诀：见折叠想对称，抓紧“全等找等边等角 + 折痕垂直平分对应点连线”。',
    },
    guadou: {
      hint: '拖动主动点 P 沿轨道移动，或点击自动演示观察从动点 Q 的轨迹',
      badge: '主从相似轨迹',
      proofSteps: [
        '主动点 P 与从动点 Q 始终满足：绕定点 O 旋转定角 ∠POQ = θ，且定比缩放 OQ / OP = k。',
        '任取轨道上两个位置 P₁、P₂ 及对应 Q₁、Q₂，易证 △OP₁P₂ ~ △OQ₁Q₂（SAS）。',
        '因此从动点 Q 的整条轨迹，就是主动点 P 的轨迹绕定点 O 旋转 θ 角并缩放 k 倍得到的相似图形。',
        '结论：主点走直线 → 从点必走直线（夹角 θ）；主点走圆 → 从点必走圆（半径为 k·r）。',
      ],
      proofTip: '口诀：种瓜得瓜，种豆得豆——定点定角定比，主直从直、主圆从圆！',
    },
  };

  /* ============================== 6. Canvas 与坐标变换 ============================== */
  const canvasWrap = document.getElementById('geo-canvas-wrap');
  const canvas = document.getElementById('geo-canvas');
  const ctx = canvas.getContext('2d');

  const view = { w: 640, h: 480, dpr: 1, cx: 320, cy: 240, scale: 68 };

  function resizeCanvas() {
    const rect = canvasWrap.getBoundingClientRect();
    const w = Math.max(280, Math.round(rect.width));
    const h = Math.max(240, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    view.w = w;
    view.h = h;
    view.dpr = dpr;
    view.cx = w * 0.5;
    view.cy = h * 0.5;
    view.scale = Math.min(w / 9.2, h / 6.8);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    render();
  }

  const w2s = (p) => ({ x: view.cx + p.x * view.scale, y: view.cy - p.y * view.scale });
  const s2w = (sx, sy) => ({ x: (sx - view.cx) / view.scale, y: (view.cy - sy) / view.scale });

  /* ============================== 7. 绘图基元 ============================== */
  function drawGrid(pal) {
    const step = view.scale * 0.5;
    if (step < 14) return;
    ctx.save();
    ctx.fillStyle = pal.grid;
    const startX = view.cx % step;
    const startY = view.cy % step;
    for (let x = startX; x < view.w; x += step) {
      for (let y = startY; y < view.h; y += step) {
        ctx.fillRect(Math.round(x) - 0.75, Math.round(y) - 0.75, 1.5, 1.5);
      }
    }
    ctx.restore();
  }

  function drawLine(a, b, color, width, dash) {
    const p1 = w2s(a), p2 = w2s(b);
    ctx.save();
    ctx.beginPath();
    if (dash && dash.length) ctx.setLineDash(dash);
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  }

  function drawPoly(pts, fill, stroke, width, dash) {
    if (!pts.length) return;
    ctx.save();
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const s = w2s(p);
      if (idx === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      if (dash && dash.length) ctx.setLineDash(dash);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width || 2;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawRightAngle(vertex, p1, p2, color, sizeWorld) {
    const sz = sizeWorld || 0.24;
    const u = vNorm(vSub(p1, vertex));
    const v = vNorm(vSub(p2, vertex));
    const a = vAdd(vertex, vMul(u, sz));
    const b = vAdd(a, vMul(v, sz));
    const c = vAdd(vertex, vMul(v, sz));
    const sa = w2s(a), sb = w2s(b), sc = w2s(c);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(sa.x, sa.y);
    ctx.lineTo(sb.x, sb.y);
    ctx.lineTo(sc.x, sc.y);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  function drawAngleArc(vertex, p1, p2, radiusWorld, color, fill, labelText) {
    const sv = w2s(vertex);
    const s1 = w2s(p1), s2 = w2s(p2);
    let a1 = Math.atan2(s1.y - sv.y, s1.x - sv.x);
    let a2 = Math.atan2(s2.y - sv.y, s2.x - sv.x);
    let diff = a2 - a1;
    while (diff <= -Math.PI) diff += Math.PI * 2;
    while (diff > Math.PI) diff -= Math.PI * 2;
    const r = radiusWorld * view.scale;
    const ccw = diff < 0;
    ctx.save();
    ctx.beginPath();
    if (fill) {
      ctx.moveTo(sv.x, sv.y);
      ctx.arc(sv.x, sv.y, r, a1, a1 + diff, ccw);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(sv.x, sv.y, r, a1, a1 + diff, ccw);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.75;
    ctx.stroke();
    if (labelText) {
      const mid = a1 + diff * 0.5;
      const lr = r + 13;
      ctx.font = '600 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelText, sv.x + Math.cos(mid) * lr, sv.y + Math.sin(mid) * lr);
    }
    ctx.restore();
  }

  function drawTicks(a, b, count, color) {
    const sa = w2s(a), sb = w2s(b);
    const mx = (sa.x + sb.x) * 0.5;
    const my = (sa.y + sb.y) * 0.5;
    const dx = sb.x - sa.x, dy = sb.y - sa.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const nx = -uy, ny = ux;
    const half = 5;
    const gap = 4.2;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const offset = (i - (count - 1) * 0.5) * gap;
      const cx = mx + ux * offset;
      const cy = my + uy * offset;
      ctx.beginPath();
      ctx.moveTo(cx - nx * half, cy - ny * half);
      ctx.lineTo(cx + nx * half, cy + ny * half);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawEdgeLabel(a, b, text, color, offsetPx) {
    if (!state.showLabels) return;
    const sa = w2s(a), sb = w2s(b);
    const mx = (sa.x + sb.x) * 0.5;
    const my = (sa.y + sb.y) * 0.5;
    const dx = sb.x - sa.x, dy = sb.y - sa.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const off = offsetPx === undefined ? 12 : offsetPx;
    ctx.save();
    ctx.font = '500 11.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const x = mx + nx * off;
    const y = my + ny * off;
    const padX = 4;
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = readPalette().bg;
    ctx.globalAlpha = 0.82;
    ctx.fillRect(x - tw * 0.5 - padX, y - 8, tw + padX * 2, 16);
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function drawPoint(p, label, opts) {
    const o = opts || {};
    const pal = o.pal || readPalette();
    const s = w2s(p);
    const r = o.draggable ? (o.active ? 7.5 : o.hover ? 7 : 6) : (o.radius || 4);
    const color = o.color || pal.primary;

    ctx.save();
    if (o.draggable) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, r + (o.active ? 6 : 4), 0, Math.PI * 2);
      ctx.fillStyle = o.halo || pal.fillBlueStrong;
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.fillStyle = o.hollow ? pal.bg : color;
    ctx.fill();
    ctx.lineWidth = o.draggable ? 2.2 : 1.5;
    ctx.strokeStyle = o.hollow ? color : pal.nodeRing;
    ctx.stroke();

    if (label) {
      const ox = o.lx !== undefined ? o.lx : 0;
      const oy = o.ly !== undefined ? o.ly : -14;
      ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = o.labelColor || pal.text;
      ctx.fillText(label, s.x + ox, s.y + oy);
    }
    ctx.restore();
  }

  function drawCurvedArrow(center, rWorld, startRadMath, endRadMath, color) {
    const sc = w2s(center);
    const r = rWorld * view.scale;
    const a1 = -startRadMath;
    const a2 = -endRadMath;
    const ccw = endRadMath > startRadMath;
    ctx.save();
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, r, a1, a2, ccw);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    const tipX = sc.x + Math.cos(a2) * r;
    const tipY = sc.y + Math.sin(a2) * r;
    const tangent = a2 + (ccw ? -Math.PI * 0.5 : Math.PI * 0.5);
    const headLen = 7;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tipX - headLen * Math.cos(tangent - 0.45), tipY - headLen * Math.sin(tangent - 0.45));
    ctx.lineTo(tipX - headLen * Math.cos(tangent + 0.45), tipY - headLen * Math.sin(tangent + 0.45));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  /* ============================== 8. 六大模型几何计算与渲染 ============================== */
  let currentHandles = [];

  function computeHand() {
    const p = state.params.hand;
    const alpha = (p.shape === 'equilateral' ? 60 : 90) * DEG;
    const O = { x: -0.1, y: -0.35 };
    const r1 = 2.45;
    const r2 = r1 * p.ratio;
    const thetaA = 152 * DEG;
    const A = vAdd(O, { x: r1 * Math.cos(thetaA), y: r1 * Math.sin(thetaA) });
    const B = vRotAround(A, O, -alpha);
    const thetaC = thetaA - alpha - p.angleDeg * DEG;
    const C = vAdd(O, { x: r2 * Math.cos(thetaC), y: r2 * Math.sin(thetaC) });
    const D = vRotAround(C, O, -alpha);
    const M = intersectLines(A, C, B, D);
    return { O, A, B, C, D, M, alpha, alphaDeg: p.shape === 'equilateral' ? 60 : 90, r1, r2 };
  }

  function drawHand(pal) {
    const g = computeHand();
    const demo = easeInOut(state.demo);

    // 轨迹残影（点 D 轨迹）
    if (state.showTrail && state.trails.handD.length > 1) {
      ctx.save();
      ctx.beginPath();
      state.trails.handD.forEach((pt, i) => {
        const s = w2s(pt);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.strokeStyle = pal.ai;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    // 两个共顶点三角形
    drawPoly([g.O, g.A, g.B], pal.fillBlue, pal.primary, 2);
    drawPoly([g.O, g.C, g.D], pal.fillAi, pal.ai, 2);

    // 顶角弧
    if (g.alphaDeg === 90) {
      drawRightAngle(g.O, g.A, g.B, pal.primary, 0.22);
      drawRightAngle(g.O, g.C, g.D, pal.ai, 0.20);
    } else {
      drawAngleArc(g.O, g.A, g.B, 0.42, pal.primary, pal.fillBlue, state.showLabels ? '60°' : '');
      drawAngleArc(g.O, g.C, g.D, 0.34, pal.ai, pal.fillAi, '');
    }

    // 拉手连线 AC 与 BD
    if (state.showAux || state.demo > 0) {
      drawLine(g.A, g.C, pal.success, 2.3);
      drawLine(g.B, g.D, pal.amber, 2.3);
      drawTicks(g.A, g.C, 1, pal.success);
      drawTicks(g.B, g.D, 1, pal.amber);
      drawEdgeLabel(g.A, g.C, 'AC=' + fmt(vDist(g.A, g.C)), pal.successInk, 13);
      drawEdgeLabel(g.B, g.D, 'BD=' + fmt(vDist(g.B, g.D)), pal.amber, -13);

      // 交点 M 与夹角 α
      if (g.M && vLen(g.M) < 4.8) {
        drawLine(g.A, g.M, pal.success, 1.2, [4, 4]);
        drawLine(g.B, g.M, pal.amber, 1.2, [4, 4]);
        drawPoint(g.M, 'M', { pal, color: pal.muted, radius: 3.2, lx: 12, ly: -10 });
        if (state.showLabels) {
          drawAngleArc(g.M, g.A, g.B, 0.38, pal.rose, null, g.alphaDeg + '°');
        }
      }
    }

    // 辅助线证明动画：将 △OAC 绕 O 顺时针旋转 α 至 △OBD
    if (state.demo > 0.001) {
      const rotRad = -g.alpha * demo;
      const Ag = vRotAround(g.A, g.O, rotRad);
      const Cg = vRotAround(g.C, g.O, rotRad);
      drawPoly([g.O, Ag, Cg], pal.fillGreen, pal.success, 2.2, demo < 0.99 ? [5, 4] : []);
      const angA = Math.atan2(g.A.y - g.O.y, g.A.x - g.O.x);
      drawCurvedArrow(g.O, g.r1 * 0.55, angA, angA + rotRad, pal.success);
      if (demo > 0.96) {
        drawPoly([g.O, g.B, g.D], pal.fillGreen, pal.success, 2.5);
      }
    }

    // 顶点与手柄
    drawPoint(g.O, 'O', { pal, color: pal.axis, radius: 4.5, lx: -14, ly: 14 });
    drawPoint(g.A, 'A', { pal, color: pal.primary, radius: 4.2, lx: -14, ly: -10 });
    drawPoint(g.B, 'B', { pal, color: pal.primary, radius: 4.2, lx: 12, ly: -12 });
    drawPoint(g.D, 'D', { pal, color: pal.ai, radius: 4.2, lx: 13, ly: 12 });
    drawPoint(g.C, 'C', {
      pal,
      color: pal.ai,
      draggable: true,
      hover: state.hoverHandle === 'C',
      active: state.dragHandle === 'C',
      halo: pal.fillAiStrong,
      lx: 14,
      ly: -12,
    });

    currentHandles = [{ id: 'C', p: g.C }];

    const ac = vDist(g.A, g.C);
    const bd = vDist(g.B, g.D);
    const crossAng = angleBetweenLinesDeg(g.A, g.C, g.B, g.D);
    return [
      { label: '拉手线段 AC / BD', val: fmt(ac) + ' = ' + fmt(bd), badge: '恒等 ✓', ok: true },
      { label: 'AC 与 BD 夹角', val: fmt(crossAng, 1) + '°（顶角 ' + g.alphaDeg + '°）', badge: '恒等于顶角 ✓', ok: true },
      { label: '旋转全等结论', val: '△OAC ≅ △OBD', badge: 'SAS ✓', ok: true },
    ];
  }

  /* ---- Model 2: 一线三等角 (ktype) ---- */
  function computeKtype() {
    const p = state.params.ktype;
    const alpha = p.alphaDeg * DEG;
    const yL = -1.55;
    const A = { x: -2.6, y: yL };
    const B = { x: 2.6, y: yL };
    const px = clamp(p.px, -1.9, 1.9);
    const P = { x: px, y: yL };

    const uA = { x: Math.cos(alpha), y: Math.sin(alpha) };
    const uB = { x: -Math.cos(alpha), y: Math.sin(alpha) };
    const bp = vDist(B, P);
    const hC = p.congruent ? bp : clamp(p.hC, 0.85, 3.6);
    const C = vAdd(A, vMul(uA, hC));

    const vPC = vSub(C, P);
    const phi1 = Math.atan2(vPC.y, vPC.x);
    const phi2 = phi1 - alpha;
    const dPD = { x: Math.cos(phi2), y: Math.sin(phi2) };
    const denom = vCross(dPD, uB);
    let tB = 2.0;
    if (Math.abs(denom) > 1e-5) {
      tB = vCross(vSub(B, P), dPD) / denom;
    }
    const D = vAdd(B, vMul(uB, Math.max(0.25, tB)));
    const Dvis = vAdd(B, vMul(uB, clamp(tB, 0.25, 4.8)));

    const ang1 = 180 - phi1 * RAD;
    const ang2 = phi2 * RAD;
    return { A, B, P, C, D, Dvis, yL, alpha, alphaDeg: p.alphaDeg, hC, hD: tB, ang1, ang2, congruent: p.congruent };
  }

  function drawKtype(pal) {
    const g = computeKtype();
    const demo = easeInOut(state.demo);

    // 基准直线 l
    drawLine({ x: -4.4, y: g.yL }, { x: 4.4, y: g.yL }, pal.axis, 2);
    if (state.showLabels) {
      const sl = w2s({ x: 4.25, y: g.yL });
      ctx.save();
      ctx.font = 'italic 600 13px Georgia, serif';
      ctx.fillStyle = pal.muted;
      ctx.fillText('l', sl.x, sl.y + 18);
      ctx.restore();
    }

    // 两个三角形填充（在动画后半段强化对比）
    const fillAlphaBoost = demo > 0.65 ? (demo - 0.65) / 0.35 : 0;
    drawPoly([g.A, g.C, g.P], fillAlphaBoost > 0.1 ? pal.fillBlueStrong : pal.fillBlue, pal.primary, 2);
    drawPoly([g.B, g.P, g.D], fillAlphaBoost > 0.1 ? pal.fillAiStrong : pal.fillAi, pal.ai, 2);

    // 三个相等的角 α
    if (Math.abs(g.alphaDeg - 90) < 0.5) {
      drawRightAngle(g.A, g.C, g.P, pal.primary, 0.24);
      drawRightAngle(g.B, g.P, g.D, pal.ai, 0.24);
      drawRightAngle(g.P, g.C, g.D, pal.rose, 0.24);
    } else {
      drawAngleArc(g.A, g.C, g.P, 0.42, pal.primary, pal.fillBlue, state.showLabels ? g.alphaDeg + '°' : '');
      drawAngleArc(g.B, g.P, g.D, 0.42, pal.ai, pal.fillAi, state.showLabels ? g.alphaDeg + '°' : '');
      drawAngleArc(g.P, g.C, g.D, 0.46, pal.rose, null, state.showLabels ? g.alphaDeg + '°' : '');
    }

    // 倒角辅助线与分步高亮动画
    if (state.showAux || state.demo > 0) {
      const step1 = state.demo > 0 ? clamp(demo / 0.35, 0, 1) : 1;
      const step2 = state.demo > 0 ? clamp((demo - 0.35) / 0.35, 0, 1) : 1;

      if (step1 > 0.05) {
        drawAngleArc(g.P, g.A, g.C, 0.55, pal.primary, pal.fillBlue, state.showLabels ? '∠1' : '');
        drawAngleArc(g.P, g.D, g.B, 0.55, pal.success, pal.fillGreen, state.showLabels ? '∠2' : '');
      }
      if (step2 > 0.05) {
        drawAngleArc(g.C, g.A, g.P, 0.48, pal.success, pal.fillGreen, state.showLabels ? '∠C' : '');
        drawAngleArc(g.D, g.P, g.B, 0.48, pal.primary, pal.fillBlue, state.showLabels ? '∠D' : '');
      }
    }

    if (g.congruent) {
      drawTicks(g.P, g.C, 2, pal.rose);
      drawTicks(g.P, g.D, 2, pal.rose);
    }

    drawEdgeLabel(g.A, g.C, 'AC=' + fmt(vDist(g.A, g.C)), pal.primaryInk, -15);
    drawEdgeLabel(g.A, g.P, 'AP=' + fmt(vDist(g.A, g.P)), pal.muted, -15);
    drawEdgeLabel(g.P, g.B, 'BP=' + fmt(vDist(g.P, g.B)), pal.muted, -15);
    drawEdgeLabel(g.B, g.D, 'BD=' + fmt(vDist(g.B, g.D)), pal.ai, 16);

    // 顶点与手柄
    drawPoint(g.A, 'A', { pal, color: pal.axis, radius: 4, lx: 0, ly: 16 });
    drawPoint(g.B, 'B', { pal, color: pal.axis, radius: 4, lx: 0, ly: 16 });
    drawPoint(g.D, 'D', { pal, color: pal.ai, radius: 4.2, lx: 13, ly: -10 });
    drawPoint(g.P, 'P', {
      pal,
      color: pal.rose,
      draggable: true,
      hover: state.hoverHandle === 'P',
      active: state.dragHandle === 'P',
      halo: pal.fillAmber,
      lx: 0,
      ly: 18,
    });
    drawPoint(g.C, 'C', {
      pal,
      color: pal.primary,
      draggable: !g.congruent,
      hover: state.hoverHandle === 'C',
      active: state.dragHandle === 'C',
      lx: -14,
      ly: -10,
    });

    currentHandles = g.congruent ? [{ id: 'P', p: g.P }] : [{ id: 'P', p: g.P }, { id: 'C', p: g.C }];

    const ac = vDist(g.A, g.C);
    const ap = vDist(g.A, g.P);
    const bp = vDist(g.B, g.P);
    const bd = vDist(g.B, g.D);
    const r1 = ac / bp;
    const r2 = ap / bd;
    return [
      { label: '平角倒角 ∠1 + ∠2', val: fmt(g.ang1, 1) + '° + ' + fmt(g.ang2, 1) + '° = ' + fmt(180 - g.alphaDeg, 1) + '°', badge: '恒等于 180°−α ✓', ok: true },
      { label: '相似比 AC/BP = AP/BD', val: fmt(r1) + ' = ' + fmt(r2), badge: '比值恒等 ✓', ok: true },
      {
        label: '三角形关系',
        val: g.congruent ? '△ACP ≅ △BPD (PC=PD=' + fmt(vDist(g.P, g.C)) + ')' : '△ACP ~ △BPD',
        badge: g.congruent ? '全等 AAS ✓' : '相似 AA ✓',
        ok: true,
      },
    ];
  }

  /* ---- Model 3: 半角模型 (half) ---- */
  function computeHalf() {
    const a = 3.6;
    const A = { x: -0.55, y: 1.8 };
    const B = { x: -0.55, y: 1.8 - a };
    const C = { x: -0.55 + a, y: 1.8 - a };
    const D = { x: -0.55 + a, y: 1.8 };
    const eRatio = clamp(state.params.half.eRatio, 0.08, 0.92);
    const BE = eRatio * a;
    const E = { x: B.x + BE, y: B.y };
    const theta = Math.atan2(BE, a);
    const DF = a * Math.tan(Math.PI * 0.25 - theta);
    const F = { x: D.x, y: D.y - DF };
    const G = { x: B.x - DF, y: B.y };
    return { a, A, B, C, D, E, F, G, BE, DF, theta };
  }

  function drawHalf(pal) {
    const g = computeHalf();
    const demo = easeInOut(state.demo);

    // 延长线 CB（至 G）
    if (state.showAux || state.demo > 0) {
      drawLine(g.B, { x: g.G.x - 0.45, y: g.B.y }, pal.muted, 1.5, [5, 4]);
    }

    // 正方形 ABCD
    drawPoly([g.A, g.B, g.C, g.D], pal.fillPaper, pal.axis, 2);
    drawRightAngle(g.B, g.A, g.C, pal.muted, 0.2);
    drawRightAngle(g.C, g.B, g.D, pal.muted, 0.2);
    drawRightAngle(g.D, g.A, g.C, pal.muted, 0.2);

    // △AEF 与 △ADF、△ABE
    drawPoly([g.A, g.E, g.F], pal.fillBlue, pal.primary, 2.2);
    drawPoly([g.A, g.D, g.F], pal.fillAi, pal.ai, 1.8);

    // ∠EAF = 45° 标注
    drawAngleArc(g.A, g.E, g.F, 0.62, pal.primary, pal.fillBlueStrong, state.showLabels ? '45°' : '');

    // 招牌旋转证明动画：△ADF 绕 A 顺时针旋转 90° → △ABG
    if (state.demo > 0.001) {
      const rot = -Math.PI * 0.5 * demo;
      const Drot = vRotAround(g.D, g.A, rot);
      const Frot = vRotAround(g.F, g.A, rot);
      drawPoly([g.A, Drot, Frot], pal.fillGreen, pal.success, 2.2, demo < 0.99 ? [5, 4] : []);
      const angF = Math.atan2(g.F.y - g.A.y, g.F.x - g.A.x);
      drawCurvedArrow(g.A, vDist(g.A, g.F) * 0.72, angF, angF + rot, pal.success);

      if (demo > 0.92) {
        drawPoly([g.A, g.E, g.G], pal.fillGreen, pal.success, 2.2);
        drawTicks(g.E, g.G, 2, pal.success);
        drawTicks(g.E, g.F, 2, pal.primary);
        drawPoint(g.G, 'G', { pal, color: pal.success, radius: 4.5, lx: -10, ly: 16 });
        drawEdgeLabel(g.G, g.B, 'BG=DF=' + fmt(g.DF), pal.successInk, -16);
      }
    }

    drawEdgeLabel(g.B, g.E, 'BE=' + fmt(g.BE), pal.primaryInk, -16);
    drawEdgeLabel(g.D, g.F, 'DF=' + fmt(g.DF), pal.ai, 24);
    drawEdgeLabel(g.E, g.F, 'EF=' + fmt(vDist(g.E, g.F)), pal.primaryInk, -13);

    // 顶点与手柄
    drawPoint(g.A, 'A', { pal, color: pal.axis, radius: 4.2, lx: -13, ly: -12 });
    drawPoint(g.B, 'B', { pal, color: pal.axis, radius: 4, lx: -10, ly: 16 });
    drawPoint(g.C, 'C', { pal, color: pal.axis, radius: 4, lx: 12, ly: 15 });
    drawPoint(g.D, 'D', { pal, color: pal.axis, radius: 4, lx: 13, ly: -11 });
    drawPoint(g.E, 'E', {
      pal,
      color: pal.primary,
      draggable: true,
      hover: state.hoverHandle === 'E',
      active: state.dragHandle === 'E',
      lx: 0,
      ly: 18,
    });
    drawPoint(g.F, 'F', {
      pal,
      color: pal.ai,
      draggable: true,
      hover: state.hoverHandle === 'F',
      active: state.dragHandle === 'F',
      halo: pal.fillAiStrong,
      lx: 16,
      ly: 0,
    });

    currentHandles = [{ id: 'E', p: g.E }, { id: 'F', p: g.F }];

    const ef = vDist(g.E, g.F);
    const perim = vDist(g.C, g.E) + vDist(g.C, g.F) + ef;
    return [
      { label: '半角 ∠EAF', val: fmt(angle3Deg(g.E, g.A, g.F), 1) + '°', badge: '恒定 ✓', ok: true },
      { label: 'BE + DF 与 EF', val: fmt(g.BE + g.DF) + ' = ' + fmt(ef), badge: '恒等 ✓', ok: true },
      { label: '△CEF 周长 (2a)', val: fmt(perim) + '（2a = ' + fmt(2 * g.a) + '）', badge: '恒定 ✓', ok: true },
    ];
  }

  /* ---- Model 4: 将军饮马 (horse) ---- */
  function computeHorse() {
    const p = state.params.horse;
    const yL = -0.35;
    const A = { x: p.ax, y: Math.max(yL + 0.45, p.ay) };
    const B = { x: p.bx, y: Math.max(yL + 0.45, p.by) };
    const P = { x: p.px, y: yL };
    const Ap = { x: A.x, y: 2 * yL - A.y };
    const H = { x: A.x, y: yL };
    const tStar = (A.y - yL) / ((A.y - yL) + (B.y - yL));
    const Pstar = { x: A.x + tStar * (B.x - A.x), y: yL };
    return { A, B, P, Ap, H, Pstar, yL };
  }

  function drawHorse(pal) {
    const g = computeHorse();
    const demo = easeInOut(state.demo);
    const pa = vDist(g.P, g.A);
    const pb = vDist(g.P, g.B);
    const minDist = vDist(g.Ap, g.B);
    const diff = pa + pb - minDist;
    const isOpt = diff < 0.008;

    // 河岸带与基准线 l
    const sl1 = w2s({ x: -4.5, y: g.yL });
    const sl2 = w2s({ x: 4.5, y: g.yL });
    ctx.save();
    ctx.fillStyle = pal.riverBg;
    ctx.fillRect(0, sl1.y - 8, view.w, 16);
    ctx.restore();
    drawLine({ x: -4.5, y: g.yL }, { x: 4.5, y: g.yL }, pal.primary, 2);
    if (state.showLabels) {
      ctx.save();
      ctx.font = 'italic 600 13px Georgia, serif';
      ctx.fillStyle = pal.primaryInk;
      ctx.fillText('河岸 l', sl2.x - 42, sl2.y - 12);
      ctx.restore();
    }

    // 辅助线 / 轴对称证明动画
    const showMirror = state.showAux || state.demo > 0;
    if (showMirror) {
      const mProg = state.demo > 0 ? clamp(demo / 0.45, 0, 1) : 1;
      const pLinkProg = state.demo > 0 ? clamp((demo - 0.45) / 0.30, 0, 1) : 1;
      const optProg = state.demo > 0 ? clamp((demo - 0.72) / 0.28, 0, 1) : 1;

      const Aanim = vLerp(g.A, g.Ap, mProg);
      drawLine(g.A, Aanim, pal.muted, 1.5, [5, 4]);
      if (mProg > 0.5) {
        drawRightAngle(g.H, g.A, { x: g.H.x + 1, y: g.yL }, pal.muted, 0.2);
      }
      if (mProg > 0.95) {
        drawTicks(g.A, g.H, 1, pal.muted);
        drawTicks(g.H, g.Ap, 1, pal.muted);
      }

      if (pLinkProg > 0.02) {
        const endPA = vLerp(g.P, g.Ap, pLinkProg);
        drawLine(g.P, endPA, pal.ai, 2, [6, 4]);
        if (pLinkProg > 0.95) {
          drawTicks(g.P, g.A, 2, pal.primary);
          drawTicks(g.P, g.Ap, 2, pal.ai);
          drawEdgeLabel(g.P, g.Ap, "PA'=" + fmt(pa), pal.ai, 14);
        }
      }

      if (optProg > 0.02) {
        const endOpt = vLerp(g.Ap, g.B, optProg);
        drawLine(g.Ap, endOpt, pal.success, isOpt ? 2.8 : 2, isOpt ? [] : [6, 4]);
        if (optProg > 0.95) {
          drawPoint(g.Pstar, 'P*', { pal, color: pal.success, hollow: !isOpt, radius: 4.5, lx: 0, ly: 18 });
        }
      }

      drawPoint(Aanim, mProg > 0.8 ? "A'" : '', { pal, color: pal.ai, radius: 4.5, lx: -14, ly: 14 });
    }

    // 路径 PA 与 PB
    drawLine(g.P, g.A, isOpt ? pal.success : pal.primary, 2.5);
    drawLine(g.P, g.B, isOpt ? pal.success : pal.amber, 2.5);
    drawEdgeLabel(g.P, g.A, 'PA=' + fmt(pa), isOpt ? pal.successInk : pal.primaryInk, -13);
    drawEdgeLabel(g.P, g.B, 'PB=' + fmt(pb), isOpt ? pal.successInk : pal.amber, 13);

    // 顶点与手柄
    drawPoint(g.A, 'A', {
      pal,
      color: pal.primary,
      draggable: true,
      hover: state.hoverHandle === 'A',
      active: state.dragHandle === 'A',
      lx: -14,
      ly: -12,
    });
    drawPoint(g.B, 'B', {
      pal,
      color: pal.amber,
      draggable: true,
      hover: state.hoverHandle === 'B',
      active: state.dragHandle === 'B',
      halo: pal.fillAmber,
      lx: 14,
      ly: -12,
    });
    drawPoint(g.P, 'P', {
      pal,
      color: isOpt ? pal.success : pal.rose,
      draggable: true,
      hover: state.hoverHandle === 'P',
      active: state.dragHandle === 'P',
      halo: isOpt ? pal.fillGreen : pal.fillAmber,
      lx: 0,
      ly: -16,
    });

    currentHandles = [
      { id: 'P', p: g.P },
      { id: 'A', p: g.A },
      { id: 'B', p: g.B },
    ];

    return [
      { label: '当前路径 PA + PB', val: fmt(pa + pb), badge: isOpt ? '已取最小 ✓' : '可继续缩短', ok: isOpt },
      { label: "理论最短距离 A'B", val: fmt(minDist), badge: '固定下界 ✓', ok: true },
      { label: "差值 Δ = (PA+PB) − A'B", val: fmt(diff), badge: isOpt ? '三点共线 ✓' : 'Δ > 0', ok: isOpt },
    ];
  }

  /* ---- Model 5: 折叠（翻折）模型 (fold) ---- */
  function computeFold() {
    const p = state.params.fold;
    const W = 5.4, H = 3.4;
    const A = { x: -W * 0.5, y: H * 0.5 };
    const B = { x: -W * 0.5, y: -H * 0.5 };
    const C = { x: W * 0.5, y: -H * 0.5 };
    const D = { x: W * 0.5, y: H * 0.5 };
    const E = { x: B.x + clamp(p.eRatio, 0.16, 0.84) * W, y: B.y };
    const F = { x: C.x, y: C.y + clamp(p.fRatio, 0.20, 0.88) * H };
    const M = projectToLine(C, E, F);
    const Cp = vSub(vMul(M, 2), C);
    return { A, B, C, D, E, F, M, Cp };
  }

  function drawFold(pal) {
    const g = computeFold();
    const demo = easeInOut(state.demo);
    const phi = Math.PI * demo;
    const Canim = vAdd(g.M, vMul(vSub(g.C, g.M), Math.cos(phi)));

    // 剩余未折叠纸片主体 A-B-E-F-D
    drawPoly([g.A, g.B, g.E, g.F, g.D], pal.fillPaper, pal.axis, 2);

    // 原始折叠角 △EFC（虚线残影）
    drawPoly([g.E, g.F, g.C], null, pal.faint, 1.5, [5, 4]);
    drawRightAngle(g.C, g.E, g.F, pal.faint, 0.2);

    // 翻折中的纸角（带纸面正反色与折叠投影）
    const isBack = phi > Math.PI * 0.5;
    const shadowStrength = Math.sin(phi);
    if (shadowStrength > 0.04) {
      ctx.save();
      ctx.globalAlpha = shadowStrength * 0.22;
      drawPoly([g.E, g.F, vLerp(g.M, g.Cp, 0.35)], pal.axis, null);
      ctx.restore();
    }
    drawPoly(
      [g.E, g.F, Canim],
      isBack ? pal.fillPaperBack : pal.fillPaper,
      isBack ? pal.primary : pal.axis,
      2.2
    );

    // 折痕 EF
    drawLine(g.E, g.F, pal.ai, 2.6);

    // 辅助线：CC' 垂直平分线、直角符号与等长记号
    if (state.showAux) {
      drawLine(g.C, g.Cp, pal.success, 1.8, [5, 4]);
      drawRightAngle(g.M, g.F, g.Cp, pal.success, 0.2);
      drawTicks(g.C, g.M, 1, pal.success);
      drawTicks(g.M, g.Cp, 1, pal.success);
      drawPoint(g.M, 'M', { pal, color: pal.success, radius: 3.5, lx: -12, ly: -12 });

      if (demo > 0.85) {
        drawTicks(g.E, g.C, 2, pal.faint);
        drawTicks(g.E, g.Cp, 2, pal.primary);
        drawEdgeLabel(g.E, g.Cp, "EC'=" + fmt(vDist(g.E, g.Cp)), pal.primaryInk, -14);
        drawEdgeLabel(g.F, g.Cp, "FC'=" + fmt(vDist(g.F, g.Cp)), pal.ai, 14);
      }
    }

    // 顶点与手柄
    drawPoint(g.A, 'A', { pal, color: pal.axis, radius: 4, lx: -12, ly: -12 });
    drawPoint(g.B, 'B', { pal, color: pal.axis, radius: 4, lx: -12, ly: 14 });
    drawPoint(g.C, 'C', { pal, color: pal.faint, hollow: true, radius: 4, lx: 12, ly: 14 });
    drawPoint(g.D, 'D', { pal, color: pal.axis, radius: 4, lx: 12, ly: -12 });
    drawPoint(Canim, demo > 0.55 ? "C'" : '', {
      pal,
      color: isBack ? pal.primary : pal.muted,
      radius: 4.8,
      lx: -12,
      ly: -14,
    });
    drawPoint(g.E, 'E', {
      pal,
      color: pal.ai,
      draggable: true,
      hover: state.hoverHandle === 'E',
      active: state.dragHandle === 'E',
      halo: pal.fillAiStrong,
      lx: 0,
      ly: 18,
    });
    drawPoint(g.F, 'F', {
      pal,
      color: pal.ai,
      draggable: true,
      hover: state.hoverHandle === 'F',
      active: state.dragHandle === 'F',
      halo: pal.fillAiStrong,
      lx: 16,
      ly: 0,
    });

    currentHandles = [{ id: 'E', p: g.E }, { id: 'F', p: g.F }];

    const ec = vDist(g.E, g.C), ecp = vDist(g.E, g.Cp);
    const fc = vDist(g.F, g.C), fcp = vDist(g.F, g.Cp);
    const cm = vDist(g.C, g.M), cpm = vDist(g.Cp, g.M);
    return [
      { label: "对应边 EC = EC'", val: fmt(ec) + ' = ' + fmt(ecp), badge: '全等 ✓', ok: true },
      { label: "对应边 FC = FC'", val: fmt(fc) + ' = ' + fmt(fcp), badge: '全等 ✓', ok: true },
      { label: "折痕垂直平分 CC'", val: 'CM=' + fmt(cm) + " = C'M=" + fmt(cpm), badge: "EF ⊥ CC' ✓", ok: true },
    ];
  }

  /* ---- Model 6: 瓜豆原理 (guadou) ---- */
  function computeGuadou() {
    const p = state.params.guadou;
    const O = { x: -0.6, y: -0.65 };
    const theta = p.thetaDeg * DEG;
    const k = p.k;

    let P, trackInfo;
    if (p.track === 'line') {
      const L1 = { x: -1.9, y: 1.35 };
      const L2 = { x: 2.3, y: 1.35 };
      const u = clamp(p.param, 0, 1);
      P = vLerp(L1, L2, u);
      const Q1 = vAdd(O, vMul(vRot(vSub(L1, O), theta), k));
      const Q2 = vAdd(O, vMul(vRot(vSub(L2, O), theta), k));
      trackInfo = { type: 'line', L1, L2, Q1, Q2 };
    } else {
      const Cp = { x: 1.45, y: 0.55 };
      const rp = 1.15;
      const ang = p.param * Math.PI * 2;
      P = { x: Cp.x + rp * Math.cos(ang), y: Cp.y + rp * Math.sin(ang) };
      const Cq = vAdd(O, vMul(vRot(vSub(Cp, O), theta), k));
      const rq = rp * k;
      trackInfo = { type: 'circle', Cp, rp, Cq, rq };
    }
    const Q = vAdd(O, vMul(vRot(vSub(P, O), theta), k));
    return { O, P, Q, theta, thetaDeg: p.thetaDeg, k, trackInfo };
  }

  function recordGuadouTrail(g) {
    const tP = state.trails.guadouP;
    const tQ = state.trails.guadouQ;
    const lastP = tP[tP.length - 1];
    if (!lastP || vDist(lastP, g.P) > 0.04) {
      tP.push({ x: g.P.x, y: g.P.y });
      tQ.push({ x: g.Q.x, y: g.Q.y });
      if (tP.length > 420) {
        tP.shift();
        tQ.shift();
      }
    }
  }

  function drawGuadou(pal) {
    const g = computeGuadou();
    const demo = easeInOut(state.demo);

    // 主动轨道（淡色）
    if (g.trackInfo.type === 'line') {
      drawLine(g.trackInfo.L1, g.trackInfo.L2, pal.faint, 1.8, [5, 4]);
    } else {
      const sc = w2s(g.trackInfo.Cp);
      ctx.save();
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, g.trackInfo.rp * view.scale, 0, Math.PI * 2);
      ctx.strokeStyle = pal.faint;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.restore();
      drawPoint(g.trackInfo.Cp, 'M', { pal, color: pal.faint, radius: 3, lx: 0, ly: 14 });
    }

    // 实时轨迹记录（主点淡灰，从点鲜亮蓝绿）
    if (state.showTrail) {
      if (state.trails.guadouP.length > 1) {
        ctx.save();
        ctx.beginPath();
        state.trails.guadouP.forEach((pt, i) => {
          const s = w2s(pt);
          if (i === 0) ctx.moveTo(s.x, s.y);
          else ctx.lineTo(s.x, s.y);
        });
        ctx.strokeStyle = pal.amber;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      }
      if (state.trails.guadouQ.length > 1) {
        ctx.save();
        ctx.beginPath();
        state.trails.guadouQ.forEach((pt, i) => {
          const s = w2s(pt);
          if (i === 0) ctx.moveTo(s.x, s.y);
          else ctx.lineTo(s.x, s.y);
        });
        ctx.strokeStyle = pal.teal;
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();
      }
    }

    // 辅助线 / 瓜豆旋转缩放证明动画
    if (state.showAux || state.demo > 0) {
      drawPoly([g.O, g.P, g.Q], pal.fillBlue, null);
      drawLine(g.O, g.P, pal.amber, 2);
      drawLine(g.O, g.Q, pal.teal, 2);
      drawLine(g.P, g.Q, pal.primary, 1.5, [4, 4]);
      drawAngleArc(g.O, g.P, g.Q, 0.5, pal.primary, pal.fillBlueStrong, state.showLabels ? g.thetaDeg + '°' : '');

      if (state.demo > 0.001) {
        const curAng = g.theta * demo;
        const curK = 1 + (g.k - 1) * demo;
        if (g.trackInfo.type === 'line') {
          const T1 = vAdd(g.O, vMul(vRot(vSub(g.trackInfo.L1, g.O), curAng), curK));
          const T2 = vAdd(g.O, vMul(vRot(vSub(g.trackInfo.L2, g.O), curAng), curK));
          drawLine(T1, T2, pal.primary, 2.6, demo < 0.99 ? [6, 4] : []);
        } else {
          const Tc = vAdd(g.O, vMul(vRot(vSub(g.trackInfo.Cp, g.O), curAng), curK));
          const Tr = g.trackInfo.rp * curK;
          const stc = w2s(Tc);
          ctx.save();
          ctx.beginPath();
          ctx.arc(stc.x, stc.y, Tr * view.scale, 0, Math.PI * 2);
          ctx.strokeStyle = pal.primary;
          ctx.lineWidth = 2.4;
          if (demo < 0.99) ctx.setLineDash([6, 4]);
          ctx.stroke();
          ctx.restore();
          drawPoint(Tc, demo > 0.9 ? "M'" : '', { pal, color: pal.primary, radius: 3.5, lx: 0, ly: -12 });
        }
        const angP = Math.atan2(g.P.y - g.O.y, g.P.x - g.O.x);
        drawCurvedArrow(g.O, Math.min(vDist(g.O, g.P), 1.6) * 0.65, angP, angP + curAng, pal.primary);
      }
    }

    drawEdgeLabel(g.O, g.P, 'OP=' + fmt(vDist(g.O, g.P)), pal.amber, 13);
    drawEdgeLabel(g.O, g.Q, 'OQ=' + fmt(vDist(g.O, g.Q)), pal.teal, -13);

    // 顶点与手柄
    drawPoint(g.O, 'O', { pal, color: pal.axis, radius: 4.5, lx: -13, ly: 14 });
    drawPoint(g.Q, 'Q', { pal, color: pal.teal, radius: 5.5, lx: -14, ly: -12 });
    drawPoint(g.P, 'P', {
      pal,
      color: pal.amber,
      draggable: true,
      hover: state.hoverHandle === 'P',
      active: state.dragHandle === 'P',
      halo: pal.fillAmber,
      lx: 14,
      ly: -12,
    });

    currentHandles = [{ id: 'P', p: g.P }];

    const op = vDist(g.O, g.P);
    const oq = vDist(g.O, g.Q);
    const ratio = op > 1e-4 ? oq / op : g.k;
    return [
      { label: '定角 ∠POQ', val: fmt(angle3Deg(g.P, g.O, g.Q), 1) + '°', badge: '恒定 ✓', ok: true },
      { label: '定比 OQ / OP', val: fmt(ratio), badge: '恒等于 k ✓', ok: true },
      {
        label: '主从轨迹形状',
        val: g.trackInfo.type === 'line' ? '主直线 → 从直线' : '主圆 → 从圆（r′ = k·r）',
        badge: '形状不变 ✓',
        ok: true,
      },
    ];
  }

  /* ============================== 9. 主渲染管线 ============================== */
  const invContainer = document.getElementById('geo-invariants');
  const statusPill = document.getElementById('geo-status-pill');

  function updateInvariants(rows) {
    clearNode(invContainer);
    rows.forEach((r) => {
      const row = el('div', 'geo-inv-row');
      const main = el('div', 'geo-inv-main');
      main.appendChild(el('span', 'geo-inv-label', r.label));
      main.appendChild(el('span', 'geo-inv-val num', r.val));
      const badge = el('span', 'badge ' + (r.ok ? 'badge-success' : ''), r.badge);
      row.appendChild(main);
      row.appendChild(badge);
      invContainer.appendChild(row);
    });
  }

  function updateStatusPill() {
    if (!state.snapMsg) {
      statusPill.classList.add('hidden');
      return;
    }
    statusPill.textContent = state.snapMsg;
    statusPill.classList.remove('hidden');
    statusPill.classList.toggle('is-snap', state.snapKind === 'snap');
  }

  function render() {
    const pal = readPalette();
    ctx.save();
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, view.w, view.h);
    drawGrid(pal);

    let invs = [];
    if (state.model === 'hand') invs = drawHand(pal);
    else if (state.model === 'ktype') invs = drawKtype(pal);
    else if (state.model === 'half') invs = drawHalf(pal);
    else if (state.model === 'horse') invs = drawHorse(pal);
    else if (state.model === 'fold') invs = drawFold(pal);
    else if (state.model === 'guadou') invs = drawGuadou(pal);

    ctx.restore();
    updateInvariants(invs);
    updateStatusPill();
  }

  /* ============================== 10. 拖拽与磁吸逻辑 ============================== */
  function hitTest(sx, sy) {
    const hitR = 20;
    let best = null;
    let bestD = hitR;
    for (let i = 0; i < currentHandles.length; i++) {
      const h = currentHandles[i];
      const sp = w2s(h.p);
      const d = Math.hypot(sx - sp.x, sy - sp.y);
      if (d < bestD) {
        bestD = d;
        best = h.id;
      }
    }
    return best;
  }

  function handleDrag(id, w) {
    state.snapMsg = '';
    if (state.model === 'hand' && id === 'C') {
      const g = computeHand();
      const thetaA = 152 * DEG;
      const curTheta = Math.atan2(w.y - g.O.y, w.x - g.O.x);
      let deg = (thetaA - g.alpha - curTheta) * RAD;
      deg = ((deg % 360) + 360) % 360;
      const snaps = [0, 30, 45, 60, 90, 120, 180, 240, 270, 300, 360];
      for (let i = 0; i < snaps.length; i++) {
        if (Math.abs(deg - snaps[i]) < 3.5) {
          deg = snaps[i] % 360;
          state.snapMsg = '已吸附特殊角 ' + deg + '°';
          state.snapKind = 'snap';
          break;
        }
      }
      state.params.hand.angleDeg = deg;
      const ng = computeHand();
      state.trails.handD.push({ x: ng.D.x, y: ng.D.y });
      if (state.trails.handD.length > 180) state.trails.handD.shift();
      syncParamDisplays();
    } else if (state.model === 'ktype') {
      if (id === 'P') {
        let px = clamp(w.x, -1.9, 1.9);
        if (Math.abs(px) < 0.14) {
          px = 0;
          state.snapMsg = '已吸附 AB 中点';
          state.snapKind = 'snap';
        }
        state.params.ktype.px = px;
      } else if (id === 'C') {
        const g = computeKtype();
        const uA = { x: Math.cos(g.alpha), y: Math.sin(g.alpha) };
        const proj = vDot(vSub(w, g.A), uA);
        state.params.ktype.hC = clamp(proj, 0.85, 3.6);
      }
    } else if (state.model === 'half') {
      const g = computeHalf();
      const symRatio = Math.SQRT2 - 1;
      let ratio = state.params.half.eRatio;
      if (id === 'E') {
        ratio = clamp((w.x - g.B.x) / g.a, 0.08, 0.92);
      } else if (id === 'F') {
        const df = clamp(g.D.y - w.y, 0.08 * g.a, 0.92 * g.a);
        const phi = Math.atan2(df, g.a);
        ratio = clamp(Math.tan(Math.PI * 0.25 - phi), 0.08, 0.92);
      }
      if (Math.abs(ratio - symRatio) < 0.03) {
        ratio = symRatio;
        state.snapMsg = '对称位置 BE = DF (22.5°)';
        state.snapKind = 'snap';
      }
      state.params.half.eRatio = ratio;
    } else if (state.model === 'horse') {
      const g = computeHorse();
      if (id === 'P') {
        let px = clamp(w.x, -4.1, 4.1);
        if (Math.abs(px - g.Pstar.x) < 0.2) {
          px = g.Pstar.x;
          state.snapMsg = '三点共线 · 路径最短 ✓';
          state.snapKind = 'ok';
        }
        state.params.horse.px = px;
      } else if (id === 'A') {
        state.params.horse.ax = clamp(w.x, -4.0, 4.0);
        state.params.horse.ay = clamp(w.y, g.yL + 0.5, 2.8);
      } else if (id === 'B') {
        state.params.horse.bx = clamp(w.x, -4.0, 4.0);
        state.params.horse.by = clamp(w.y, g.yL + 0.5, 2.8);
      }
    } else if (state.model === 'fold') {
      const g = computeFold();
      const W = g.C.x - g.B.x;
      const H = g.D.y - g.C.y;
      if (id === 'E') {
        state.params.fold.eRatio = clamp((w.x - g.B.x) / W, 0.16, 0.84);
      } else if (id === 'F') {
        state.params.fold.fRatio = clamp((w.y - g.C.y) / H, 0.20, 0.88);
      }
    } else if (state.model === 'guadou' && id === 'P') {
      const g = computeGuadou();
      if (g.trackInfo.type === 'line') {
        const d = vSub(g.trackInfo.L2, g.trackInfo.L1);
        const t = vDot(vSub(w, g.trackInfo.L1), d) / (vDot(d, d) || 1);
        state.params.guadou.param = clamp(t, 0, 1);
      } else {
        let ang = Math.atan2(w.y - g.trackInfo.Cp.y, w.x - g.trackInfo.Cp.x);
        if (ang < 0) ang += Math.PI * 2;
        state.params.guadou.param = ang / (Math.PI * 2);
      }
      recordGuadouTrail(computeGuadou());
    }
  }

  function getCanvasPos(ev) {
    const rect = canvas.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  canvas.addEventListener('pointerdown', (ev) => {
    const pos = getCanvasPos(ev);
    const hit = hitTest(pos.x, pos.y);
    if (!hit) return;
    state.dragHandle = hit;
    state.playing = false;
    updatePlayBtn();
    canvas.setPointerCapture(ev.pointerId);
    canvas.style.cursor = 'grabbing';
    handleDrag(hit, s2w(pos.x, pos.y));
    render();
  });

  canvas.addEventListener('pointermove', (ev) => {
    const pos = getCanvasPos(ev);
    if (state.dragHandle) {
      handleDrag(state.dragHandle, s2w(pos.x, pos.y));
      render();
      return;
    }
    const hit = hitTest(pos.x, pos.y);
    if (hit !== state.hoverHandle) {
      state.hoverHandle = hit;
      canvas.style.cursor = hit ? 'grab' : 'default';
      render();
    }
  });

  function endDrag() {
    if (!state.dragHandle) return;
    state.dragHandle = null;
    canvas.style.cursor = state.hoverHandle ? 'grab' : 'default';
    render();
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  /* ============================== 11. 动画循环（自动演示 + 辅助线动画） ============================== */
  let lastTs = 0;

  function stepAnimation(ts) {
    if (!lastTs) lastTs = ts;
    const dt = Math.min((ts - lastTs) / 1000, 0.05);
    lastTs = ts;
    let dirty = false;

    if (state.demoPlaying) {
      state.demo = Math.min(1, state.demo + dt * 0.72);
      syncDemoControls();
      if (state.demo >= 1) {
        state.demoPlaying = false;
        syncDemoControls();
      }
      dirty = true;
    }

    if (state.playing) {
      state.snapMsg = '';
      if (state.model === 'hand') {
        state.params.hand.angleDeg = (state.params.hand.angleDeg + dt * 32) % 360;
        const g = computeHand();
        state.trails.handD.push({ x: g.D.x, y: g.D.y });
        if (state.trails.handD.length > 180) state.trails.handD.shift();
        syncParamDisplays();
      } else if (state.model === 'ktype') {
        state.params.ktype.px += dt * 1.15 * state.playDir;
        if (state.params.ktype.px > 1.75) { state.params.ktype.px = 1.75; state.playDir = -1; }
        if (state.params.ktype.px < -1.75) { state.params.ktype.px = -1.75; state.playDir = 1; }
      } else if (state.model === 'half') {
        state.params.half.eRatio += dt * 0.28 * state.playDir;
        if (state.params.half.eRatio > 0.86) { state.params.half.eRatio = 0.86; state.playDir = -1; }
        if (state.params.half.eRatio < 0.14) { state.params.half.eRatio = 0.14; state.playDir = 1; }
      } else if (state.model === 'horse') {
        state.params.horse.px += dt * 1.8 * state.playDir;
        if (state.params.horse.px > 3.2) { state.params.horse.px = 3.2; state.playDir = -1; }
        if (state.params.horse.px < -3.2) { state.params.horse.px = -3.2; state.playDir = 1; }
        const g = computeHorse();
        if (Math.abs(state.params.horse.px - g.Pstar.x) < 0.12) {
          state.snapMsg = '三点共线 · 路径最短 ✓';
          state.snapKind = 'ok';
        }
      } else if (state.model === 'fold') {
        state.params.fold.eRatio += dt * 0.24 * state.playDir;
        if (state.params.fold.eRatio > 0.78) { state.params.fold.eRatio = 0.78; state.playDir = -1; }
        if (state.params.fold.eRatio < 0.22) { state.params.fold.eRatio = 0.22; state.playDir = 1; }
      } else if (state.model === 'guadou') {
        if (state.params.guadou.track === 'line') {
          state.params.guadou.param += dt * 0.35 * state.playDir;
          if (state.params.guadou.param >= 1) { state.params.guadou.param = 1; state.playDir = -1; }
          if (state.params.guadou.param <= 0) { state.params.guadou.param = 0; state.playDir = 1; }
        } else {
          state.params.guadou.param = (state.params.guadou.param + dt * 0.22) % 1;
        }
        recordGuadouTrail(computeGuadou());
      }
      dirty = true;
    }

    if (dirty) render();
    requestAnimationFrame(stepAnimation);
  }
  requestAnimationFrame(stepAnimation);

  /* ============================== 12. 右侧参数面板与控件绑定 ============================== */
  const paramsContainer = document.getElementById('geo-params');
  const paramsCard = document.getElementById('geo-params-card');
  const proofBody = document.getElementById('geo-proof-body');
  const hintEl = document.getElementById('geo-hint');
  const badgeEl = document.getElementById('geo-model-badge');
  const playBtn = document.getElementById('geo-play-btn');
  const playLabel = document.getElementById('geo-play-label');
  const clearTrailBtn = document.getElementById('geo-clear-trail-btn');
  const resetBtn = document.getElementById('geo-reset-btn');
  const demoBtn = document.getElementById('geo-demo-btn');
  const demoSlider = document.getElementById('geo-demo-slider');
  const demoPct = document.getElementById('geo-demo-pct');

  let paramSyncFns = [];

  function syncParamDisplays() {
    paramSyncFns.forEach((fn) => fn());
  }

  function addSegmentedParam(title, options, currentVal, onChange) {
    const row = el('div', 'geo-param-row');
    const hd = el('div', 'geo-param-hd');
    hd.appendChild(el('span', 'geo-param-name', title));
    row.appendChild(hd);

    const seg = el('div', 'seg geo-param-seg');
    options.forEach((opt) => {
      const btn = el('button', opt.value === currentVal ? 'is-active' : '', opt.label);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', opt.value === currentVal ? 'true' : 'false');
      btn.addEventListener('click', () => {
        Array.from(seg.children).forEach((b) => {
          b.classList.remove('is-active');
          b.setAttribute('aria-pressed', 'false');
        });
        btn.classList.add('is-active');
        btn.setAttribute('aria-pressed', 'true');
        onChange(opt.value);
        render();
      });
      seg.appendChild(btn);
    });
    row.appendChild(seg);
    paramsContainer.appendChild(row);
  }

  function addSliderParam(title, min, max, step, getVal, formatVal, onInput) {
    const row = el('div', 'geo-param-row');
    const hd = el('div', 'geo-param-hd');
    hd.appendChild(el('span', 'geo-param-name', title));
    const valEl = el('span', 'geo-param-val num', formatVal(getVal()));
    hd.appendChild(valEl);
    row.appendChild(hd);

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(getVal());
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      onInput(v);
      valEl.textContent = formatVal(getVal());
      render();
    });
    row.appendChild(input);
    paramsContainer.appendChild(row);

    paramSyncFns.push(() => {
      const cur = getVal();
      input.value = String(cur);
      valEl.textContent = formatVal(cur);
    });
  }

  function addCheckboxParam(labelText, checked, onChange) {
    const label = el('label', 'geo-toggle-row');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = checked;
    cb.addEventListener('change', () => {
      onChange(cb.checked);
      render();
    });
    label.appendChild(cb);
    label.appendChild(el('span', '', labelText));
    paramsContainer.appendChild(label);
  }

  function buildParamsPanel() {
    clearNode(paramsContainer);
    paramSyncFns = [];
    paramsCard.classList.remove('hidden');

    if (state.model === 'hand') {
      addSegmentedParam(
        '三角形类型',
        [
          { value: 'equilateral', label: '等边 (60°)' },
          { value: 'right', label: '等腰直角 (90°)' },
        ],
        state.params.hand.shape,
        (v) => {
          state.params.hand.shape = v;
          state.trails.handD = [];
        }
      );
      addSliderParam(
        '旋转角度',
        0, 360, 1,
        () => Math.round(state.params.hand.angleDeg),
        (v) => v + '°',
        (v) => { state.params.hand.angleDeg = v; }
      );
      addSliderParam(
        '边长比例 OC / OA',
        0.45, 1.15, 0.02,
        () => state.params.hand.ratio,
        (v) => fmt(v),
        (v) => {
          state.params.hand.ratio = v;
          state.trails.handD = [];
        }
      );
    } else if (state.model === 'ktype') {
      addSliderParam(
        '三等角度数 α',
        60, 120, 1,
        () => state.params.ktype.alphaDeg,
        (v) => v + '°',
        (v) => {
          const snapped = [60, 90, 120].find((s) => Math.abs(v - s) <= 2);
          state.params.ktype.alphaDeg = snapped !== undefined ? snapped : v;
        }
      );
      addCheckboxParam(
        '等腰全等模式（强制 PC = PD）',
        state.params.ktype.congruent,
        (checked) => { state.params.ktype.congruent = checked; }
      );
    } else if (state.model === 'half') {
      addSliderParam(
        '点 E 位置 (BE / a)',
        0.08, 0.92, 0.01,
        () => state.params.half.eRatio,
        (v) => Math.round(v * 100) + '%',
        (v) => { state.params.half.eRatio = v; }
      );
    } else if (state.model === 'horse') {
      const btn = el('button', 'btn btn-sm btn-block', '一键吸附最优点 P*');
      btn.type = 'button';
      btn.addEventListener('click', () => {
        const g = computeHorse();
        state.params.horse.px = g.Pstar.x;
        state.snapMsg = '三点共线 · 路径最短 ✓';
        state.snapKind = 'ok';
        render();
      });
      paramsContainer.appendChild(btn);
    } else if (state.model === 'fold') {
      addSliderParam(
        '折痕起点 E (BC 上)',
        0.16, 0.84, 0.01,
        () => state.params.fold.eRatio,
        (v) => Math.round(v * 100) + '%',
        (v) => { state.params.fold.eRatio = v; }
      );
      addSliderParam(
        '折痕终点 F (CD 上)',
        0.20, 0.88, 0.01,
        () => state.params.fold.fRatio,
        (v) => Math.round(v * 100) + '%',
        (v) => { state.params.fold.fRatio = v; }
      );
    } else if (state.model === 'guadou') {
      addSegmentedParam(
        '主动点 P 轨道',
        [
          { value: 'line', label: '直线轨迹' },
          { value: 'circle', label: '圆轨迹' },
        ],
        state.params.guadou.track,
        (v) => {
          state.params.guadou.track = v;
          clearGuadouTrail();
        }
      );
      addSliderParam(
        '旋转定角 θ',
        30, 120, 1,
        () => state.params.guadou.thetaDeg,
        (v) => v + '°',
        (v) => {
          state.params.guadou.thetaDeg = v;
          clearGuadouTrail();
        }
      );
      addSliderParam(
        '缩放定比 k = OQ / OP',
        0.5, 1.5, 0.05,
        () => state.params.guadou.k,
        (v) => fmt(v),
        (v) => {
          state.params.guadou.k = v;
          clearGuadouTrail();
        }
      );
    }
  }

  function buildProofPanel() {
    clearNode(proofBody);
    const meta = MODEL_META[state.model];
    const ol = el('ol', 'geo-proof-steps');
    meta.proofSteps.forEach((step) => {
      ol.appendChild(el('li', '', step));
    });
    proofBody.appendChild(ol);
    proofBody.appendChild(el('p', 'geo-proof-tip', meta.proofTip));
  }

  function clearGuadouTrail() {
    state.trails.guadouP = [];
    state.trails.guadouQ = [];
    if (state.model === 'guadou') {
      recordGuadouTrail(computeGuadou());
    }
  }

  function updatePlayBtn() {
    playBtn.setAttribute('aria-pressed', state.playing ? 'true' : 'false');
    playLabel.textContent = state.playing ? '暂停演示' : '自动演示';
  }

  function syncDemoControls() {
    const pct = Math.round(state.demo * 100);
    demoSlider.value = String(pct);
    demoPct.textContent = pct + '%';
    demoBtn.textContent = state.demoPlaying ? '演示中…' : (pct >= 100 ? '重播辅助线动画' : '演示辅助线动画');
  }

  function selectModel(modelId) {
    state.model = modelId;
    state.playing = false;
    state.demoPlaying = false;
    state.demo = modelId === 'fold' ? 1 : 0;
    state.snapMsg = '';
    state.dragHandle = null;
    state.hoverHandle = null;

    const tabs = document.querySelectorAll('#geo-tablist [role="tab"]');
    tabs.forEach((btn) => {
      const active = btn.dataset.model === modelId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    const meta = MODEL_META[modelId];
    hintEl.textContent = meta.hint;
    badgeEl.textContent = meta.badge;
    clearTrailBtn.classList.toggle('hidden', modelId !== 'guadou');

    if (modelId === 'guadou' && state.trails.guadouQ.length === 0) {
      recordGuadouTrail(computeGuadou());
    }

    updatePlayBtn();
    syncDemoControls();
    buildParamsPanel();
    buildProofPanel();
    render();
  }

  /* ============================== 13. 事件绑定 ============================== */
  document.getElementById('geo-tablist').addEventListener('click', (ev) => {
    const btn = ev.target.closest('button[data-model]');
    if (!btn || btn.dataset.model === state.model) return;
    selectModel(btn.dataset.model);
  });

  playBtn.addEventListener('click', () => {
    state.playing = !state.playing;
    updatePlayBtn();
  });

  clearTrailBtn.addEventListener('click', () => {
    clearGuadouTrail();
    render();
  });

  resetBtn.addEventListener('click', () => {
    state.params[state.model] = Object.assign({}, MODEL_DEFAULTS[state.model]);
    state.playing = false;
    state.demoPlaying = false;
    state.demo = state.model === 'fold' ? 1 : 0;
    state.snapMsg = '';
    state.trails.handD = [];
    clearGuadouTrail();
    updatePlayBtn();
    syncDemoControls();
    buildParamsPanel();
    render();
  });

  demoBtn.addEventListener('click', () => {
    state.showAux = true;
    document.getElementById('opt-aux').checked = true;
    state.demo = 0;
    state.demoPlaying = true;
    syncDemoControls();
    render();
  });

  demoSlider.addEventListener('input', () => {
    state.demoPlaying = false;
    state.demo = clamp(parseInt(demoSlider.value, 10) / 100, 0, 1);
    if (state.demo > 0) {
      state.showAux = true;
      document.getElementById('opt-aux').checked = true;
    }
    syncDemoControls();
    render();
  });

  document.getElementById('opt-aux').addEventListener('change', (ev) => {
    state.showAux = ev.target.checked;
    render();
  });
  document.getElementById('opt-labels').addEventListener('change', (ev) => {
    state.showLabels = ev.target.checked;
    render();
  });
  document.getElementById('opt-trail').addEventListener('change', (ev) => {
    state.showTrail = ev.target.checked;
    render();
  });

  window.addEventListener('szthemechange', render);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(resizeCanvas).observe(canvasWrap);
  } else {
    window.addEventListener('resize', resizeCanvas);
  }

  // 初始化
  selectModel('hand');
  resizeCanvas();
})();
