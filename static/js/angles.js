/* static/js/angles.js — 动角模拟器（纯原生 JS + HiDPI Canvas 2D，零第三方库，零 innerHTML） */
(function () {
  'use strict';

  /* ============================== 1. 数学与工具函数 ============================== */
  var DEG = Math.PI / 180;
  var SPECIAL_ANGLES = [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330];

  function norm360(a) {
    var r = a % 360;
    return r < 0 ? r + 360 : r;
  }

  function minorAngle(a, b) {
    var d = Math.abs(norm360(a) - norm360(b));
    return d > 180 ? 360 - d : d;
  }

  function signedDelta(from, to) {
    var d = ((to - from) % 360 + 540) % 360 - 180;
    return d === -180 ? 180 : d;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function fmtDeg(v) {
    var n = Math.abs(v) < 0.05 ? 0 : v;
    return n.toFixed(1) + '°';
  }

  function fmtDegShort(v) {
    var r = Math.round(v * 10) / 10;
    if (Math.abs(r - Math.round(r)) < 1e-6) return Math.round(r) + '°';
    return r.toFixed(1) + '°';
  }

  function fmtTime(t, isClock) {
    if (isClock) return t.toFixed(1) + '分';
    return t.toFixed(1) + 's';
  }

  function gcd(a, b) {
    a = Math.abs(Math.round(a));
    b = Math.abs(Math.round(b));
    while (b) {
      var tmp = a % b;
      a = b;
      b = tmp;
    }
    return a || 1;
  }

  /* 将 5.5°/min 求解得到的分数表示为最简分数（分母 11） */
  function fmtClockFrac(t) {
    var num11 = Math.round(t * 11);
    if (Math.abs(num11 / 11 - t) > 0.002) return '';
    if (num11 === 0) return '0';
    var g = gcd(num11, 11);
    var p = num11 / g;
    var q = 11 / g;
    return q === 1 ? String(p) : (p + '/' + q);
  }

  function formatClockHM(totalMin) {
    var m = ((totalMin % 720) + 720) % 720;
    var hh = Math.floor(m / 60);
    var mm = m - hh * 60;
    var hDisp = hh === 0 ? 12 : hh;
    var hStr = hDisp < 10 ? '0' + hDisp : String(hDisp);
    var mInt = Math.floor(mm);
    var mDec = Math.round((mm - mInt) * 10);
    if (mDec === 10) {
      mInt += 1;
      mDec = 0;
      if (mInt === 60) {
        mInt = 0;
        hDisp = hDisp === 12 ? 1 : hDisp + 1;
        hStr = hDisp < 10 ? '0' + hDisp : String(hDisp);
      }
    }
    var mStr = mInt < 10 ? '0' + mInt : String(mInt);
    return hStr + ':' + mStr + '.' + mDec;
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clearEl(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  /* 磁吸：返回 { angle, snapped, label } */
  function snapAngle(rawDeg, extraTargets, threshold) {
    var ang = norm360(rawDeg);
    var best = null;
    var bestDist = threshold || 4.5;
    var targets = SPECIAL_ANGLES.slice();
    if (extraTargets) {
      for (var i = 0; i < extraTargets.length; i++) {
        targets.push(norm360(extraTargets[i]));
      }
    }
    for (var j = 0; j < targets.length; j++) {
      var d = minorAngle(ang, targets[j]);
      if (d < bestDist) {
        bestDist = d;
        best = norm360(targets[j]);
      }
    }
    if (best !== null) {
      return { angle: best, snapped: true, label: '磁吸 ' + fmtDegShort(best) };
    }
    return { angle: ang, snapped: false, label: '' };
  }

  /* 求解 d0 + dw * t ≡ target (mod 360), t ∈ [0, T] */
  function solveLinearMod360(d0, dw, targets, T) {
    var out = [];
    if (Math.abs(dw) < 1e-6) return out;
    var eps = 1e-6;
    for (var i = 0; i < targets.length; i++) {
      var tgt = targets[i];
      var val0 = d0 - tgt.deg;
      var valT = d0 + dw * T - tgt.deg;
      var lo = Math.min(val0, valT);
      var hi = Math.max(val0, valT);
      var kMin = Math.floor(lo / 360) - 1;
      var kMax = Math.ceil(hi / 360) + 1;
      for (var k = kMin; k <= kMax; k++) {
        var t = (360 * k + tgt.deg - d0) / dw;
        if (t >= -eps && t <= T + eps) {
          var tc = clamp(t, 0, T);
          out.push({
            t: tc,
            kind: tgt.kind,
            label: tgt.label,
            deg: tgt.deg
          });
        }
      }
    }
    out.sort(function (a, b) { return a.t - b.t; });
    var dedup = [];
    for (var j = 0; j < out.length; j++) {
      if (!dedup.length || Math.abs(out[j].t - dedup[dedup.length - 1].t) > 1e-3) {
        dedup.push(out[j]);
      }
    }
    return dedup;
  }

  /* ============================== 2. 全局状态 ============================== */
  var MODE_META = {
    rays: {
      name: '射线旋转',
      hint: '拖动任意射线/直线手柄可交互 · 支持随时增删射线与直线，靠近特殊角自动磁吸',
      theory: [
        '位置函数：设射线/直线从 θ₀ 出发，角速度 ω（逆时针为正，顺时针为负），t 秒后位置 θ(t) = θ₀ + ωt；ω = 0 表示静止参考线。',
        '射线与直线区别：射线由顶点 O 单向延伸，两射线夹角范围 0°~180°；直线穿过顶点 O 双向延伸，涉及直线时夹角取 0°~90°。',
        '多解原因：射线过线前与过线后各会出现一次垂直，追及一圈后还会再次重合，点击上方临界时刻可逐帧观察。'
      ]
    },
    triangles: {
      name: '双三角板',
      hint: '拖动 45° 三角板（OC 或 OD 手柄）旋转 · 自动磁吸特殊角',
      theory: [
        '双直角模型：∠AOB = 90°（30°-60°-90°），∠COD = 90°（45°-45°-90°），共顶点 O。',
        '核心结论 ①：∠AOC = ∠BOD（同角的余角相等，或同时加上 ∠BOC 仍相等，全旋转周期恒成立）。',
        '核心结论 ②：∠AOD + ∠BOC = 180°（重叠时为 (90°+α)+(90°−α)=180°，转出后仍满足互补恒定）。'
      ]
    },
    bisector: {
      name: '双角平分线',
      hint: '拖动 OC 穿过 OB 观察内部→外部切换 · 也可拖动 OB 调整 ∠AOB',
      theory: [
        '定值模型：OM 平分 ∠AOC，ON 平分 ∠BOC。',
        'OC 在 ∠AOB 内部（和的一半）：∠MON = ∠MOC + ∠NOC = ½∠AOC + ½∠BOC = ½(∠AOC + ∠BOC) = ½∠AOB。',
        'OC 在 ∠AOB 外部（差的一半）：∠MON = |∠MOC − ∠NOC| = ½|∠AOC − ∠BOC| = ½∠AOB（不随 OC 位置改变）。'
      ]
    },
    clock: {
      name: '钟面角',
      hint: '在表盘上拖动分针可直观调时 · 点击临界时刻查看精确分数解',
      theory: [
        '速度差模型：分针每分钟走 6°，时针每分钟走 0.5°，相对角速度为 6° − 0.5° = 5.5°/分 = 11/2 °/分。',
        '夹角公式：设从整点起经过 t 分钟，两针夹角为 min(|θ分 − θ时|, 360° − |θ分 − θ时|)。',
        '临界求解：令相对转角 ≡ 0°（重合）、90°/270°（垂直）、180°（成直线）(mod 360°)，解得常见分数分母为 11。'
      ]
    }
  };

  var state = {
    mode: 'rays',
    playing: false,
    speed: 1,
    t: 0,
    opts: {
      arcs: true,
      aux: true,
      crit: true,
      protractor: true
    },
    rays: {
      T: 36,
      nextUid: 5,
      pairA: 'r3',
      pairB: 'r4',
      items: [
        { id: 'r1', label: 'A', kind: 'ray', angle0: 0, omega: 0, colorIdx: 0, dashed: false },
        { id: 'r2', label: 'B', kind: 'ray', angle0: 120, omega: 0, colorIdx: 1, dashed: true },
        { id: 'r3', label: 'C', kind: 'ray', angle0: 0, omega: 15, colorIdx: 2, dashed: false },
        { id: 'r4', label: 'D', kind: 'ray', angle0: 120, omega: 5, colorIdx: 3, dashed: false }
      ]
    },
    triangles: {
      baseAngle: 0,
      tri0: 0,
      triW: 15,
      T: 12
    },
    bisector: {
      aobDeg: 100,
      bi0: 20,
      biW: 15,
      T: 10
    },
    clock: {
      startHour: 3,
      startMin: 0,
      T: 60
    }
  };

  var drag = {
    active: null,   // { id, mode, ... }
    hover: null,
    snapText: '',
    snapX: 0,
    snapY: 0,
    lastClockAng: null
  };

  var critList = [];
  var handles = []; // 每帧绘制后缓存可拖拽手柄 [{ id, x, y, r }]
  var canvasSize = { w: 600, h: 450, cx: 300, cy: 225, R: 165 };
  var rafId = 0;
  var lastFrameMs = 0;

  /* ============================== 3. DOM 引用 ============================== */
  var canvasWrap = document.getElementById('ang-canvas-wrap');
  var canvas = document.getElementById('ang-canvas');
  var ctx = canvas.getContext('2d');
  var tabsEl = document.getElementById('ang-tabs');
  var hintEl = document.getElementById('ang-hint');
  var timePillEl = document.getElementById('ang-time-pill');
  var playBtn = document.getElementById('ang-play');
  var playIconEl = document.getElementById('ang-play-icon');
  var playTextEl = document.getElementById('ang-play-text');
  var stepBackBtn = document.getElementById('ang-step-back');
  var stepFwdBtn = document.getElementById('ang-step-fwd');
  var resetBtn = document.getElementById('ang-reset');
  var addGroupEl = document.getElementById('ang-add-group');
  var addRayBtn = document.getElementById('ang-add-ray');
  var addLineBtn = document.getElementById('ang-add-line');
  var speedEl = document.getElementById('ang-speed');
  var sliderEl = document.getElementById('ang-slider');
  var tlCurEl = document.getElementById('ang-tl-cur');
  var tlMaxEl = document.getElementById('ang-tl-max');
  var markersEl = document.getElementById('ang-markers');
  var critBarEl = document.getElementById('ang-crit-bar');
  var critChipsEl = document.getElementById('ang-crit-chips');
  var modeBadgeEl = document.getElementById('ang-mode-badge');
  var statusRowEl = document.getElementById('ang-status-row');
  var invariantsEl = document.getElementById('ang-invariants');
  var readoutsEl = document.getElementById('ang-readouts');
  var theoryBodyEl = document.getElementById('ang-theory-body');
  var presetsEl = document.getElementById('ang-presets');
  var paramsBodyEl = document.getElementById('ang-params-body');

  var optArcs = document.getElementById('opt-arcs');
  var optAux = document.getElementById('opt-aux');
  var optCrit = document.getElementById('opt-crit');
  var optProtractor = document.getElementById('opt-protractor');

  /* ============================== 4. 配色读取（支持昼夜切换） ============================== */
  function readPalette() {
    var cs = getComputedStyle(document.documentElement);
    function get(name, fb) {
      var v = cs.getPropertyValue(name);
      return v ? v.trim() : fb;
    }
    var dark = document.documentElement.dataset.theme === 'dark';
    return {
      dark: dark,
      bg: get('--canvas-bg', dark ? '#121316' : '#ffffff'),
      panel: get('--panel', dark ? '#16171a' : '#ffffff'),
      text: get('--text', dark ? '#ececee' : '#111827'),
      muted: get('--muted', dark ? '#a3a6ad' : '#4b5563'),
      faint: get('--faint', dark ? '#8a8d95' : '#6b7280'),
      border: get('--border', dark ? '#2a2c31' : '#e5e7eb'),
      grid: get('--ax-grid', dark ? '#23262c' : '#eef1f5'),
      axis: get('--ax-axis', dark ? '#c9cdd4' : '#1f2937'),
      primary: get('--primary', '#2563eb'),
      primaryInk: get('--primary-ink', dark ? '#7aa7ff' : '#1d4ed8'),
      ai: get('--color-ai', dark ? '#8b7ff5' : '#6d5ef0'),
      success: get('--success', dark ? '#34d399' : '#16a34a'),
      successInk: get('--success-ink', dark ? '#6ee7b7' : '#15803d'),
      meet: get('--ax-meet', dark ? '#f0a840' : '#b45309'),
      warn: get('--warn-ink', dark ? '#fbbf24' : '#92400e'),
      err: get('--err', dark ? '#f87171' : '#dc2626'),
      nodeRing: get('--ax-node-ring', dark ? '#121316' : '#ffffff'),
      tri1Fill: dark ? 'rgba(59, 130, 246, 0.16)' : 'rgba(37, 99, 235, 0.11)',
      tri1Stroke: dark ? '#60a5fa' : '#2563eb',
      tri2Fill: dark ? 'rgba(139, 127, 245, 0.18)' : 'rgba(109, 94, 240, 0.12)',
      tri2Stroke: dark ? '#a99ffb' : '#6d5ef0',
      arcPrimaryFill: dark ? 'rgba(59, 130, 246, 0.18)' : 'rgba(37, 99, 235, 0.12)',
      arcSuccessFill: dark ? 'rgba(52, 211, 153, 0.18)' : 'rgba(22, 163, 74, 0.12)',
      arcAiFill: dark ? 'rgba(139, 127, 245, 0.18)' : 'rgba(109, 94, 240, 0.12)',
      arcWarnFill: dark ? 'rgba(240, 168, 64, 0.18)' : 'rgba(180, 83, 9, 0.12)'
    };
  }

  /* ============================== 5. 模型纯函数计算 ============================== */
  var LABEL_POOL = 'ABCDEFGHIJKLMNPQRSTUVWXYZ';

  function itemColor(colorIdx, P) {
    var dark = P.dark;
    var palette = [
      P.axis,
      P.muted,
      P.primary,
      P.ai,
      P.success,
      P.meet,
      dark ? '#fb7185' : '#e11d48',
      dark ? '#22d3ee' : '#0891b2',
      dark ? '#fb923c' : '#ea580c',
      dark ? '#a78bfa' : '#7c3aed'
    ];
    return palette[((colorIdx % palette.length) + palette.length) % palette.length];
  }

  function itemTitle(it) {
    return (it.kind === 'line' ? '直线 ' : '射线 ') + 'O' + it.label;
  }

  function nextUnusedLabel() {
    var used = {};
    var items = state.rays.items;
    for (var i = 0; i < items.length; i++) used[items[i].label] = true;
    for (var j = 0; j < LABEL_POOL.length; j++) {
      if (!used[LABEL_POOL[j]]) return LABEL_POOL[j];
    }
    return 'R' + state.rays.nextUid;
  }

  function ensureValidPair() {
    var sr = state.rays;
    var items = sr.items;
    if (items.length < 2) {
      sr.pairA = items[0] ? items[0].id : '';
      sr.pairB = '';
      return;
    }
    var hasA = false, hasB = false;
    for (var i = 0; i < items.length; i++) {
      if (items[i].id === sr.pairA) hasA = true;
      if (items[i].id === sr.pairB) hasB = true;
    }
    if (!hasA) sr.pairA = items[items.length - 2].id;
    if (!hasB || sr.pairB === sr.pairA) {
      for (var j = items.length - 1; j >= 0; j--) {
        if (items[j].id !== sr.pairA) { sr.pairB = items[j].id; break; }
      }
    }
  }

  function addRayOrLine(kind) {
    var sr = state.rays;
    var label = nextUnusedLabel();
    var id = 'r' + (sr.nextUid++);
    var defaultDeg = norm360(45 + sr.items.length * 35);
    var colorIdx = (sr.items.length + 2) % 10;
    if (colorIdx < 2) colorIdx += 2;
    sr.items.push({
      id: id,
      label: label,
      kind: kind === 'line' ? 'line' : 'ray',
      angle0: defaultDeg,
      omega: kind === 'line' ? 0 : 10,
      colorIdx: colorIdx,
      dashed: false
    });
    if (sr.items.length === 2) {
      sr.pairA = sr.items[0].id;
      sr.pairB = sr.items[1].id;
    }
    ensureValidPair();
    renderParamsUI();
    recomputeCriticals();
    updateMonitor();
    draw();
  }

  function removeRayItem(id) {
    var sr = state.rays;
    if (sr.items.length <= 1) return;
    sr.items = sr.items.filter(function (it) { return it.id !== id; });
    ensureValidPair();
    renderParamsUI();
    recomputeCriticals();
    updateMonitor();
    draw();
  }

  function currentTMax() {
    if (state.mode === 'rays') return state.rays.T;
    if (state.mode === 'triangles') return state.triangles.T;
    if (state.mode === 'bisector') return state.bisector.T;
    return state.clock.T;
  }

  function computeRays(t) {
    ensureValidPair();
    var sr = state.rays;
    var list = [];
    var byId = {};
    for (var i = 0; i < sr.items.length; i++) {
      var it = sr.items[i];
      var raw = it.angle0 + it.omega * t;
      var ang = norm360(raw);
      var rec = {
        id: it.id,
        label: it.label,
        kind: it.kind,
        angle0: it.angle0,
        omega: it.omega,
        colorIdx: it.colorIdx,
        dashed: !!it.dashed,
        raw: raw,
        angle: ang
      };
      list.push(rec);
      byId[it.id] = rec;
    }
    var a = byId[sr.pairA] || list[0] || null;
    var b = byId[sr.pairB] || list[1] || null;
    var pairAngle = 0;
    var pairIsLine = false;
    var arcDegA = a ? a.angle : 0;
    var arcDegB = b ? b.angle : 0;
    var relW = 0;
    if (a && b) {
      relW = Math.abs(a.omega - b.omega);
      pairIsLine = (a.kind === 'line' || b.kind === 'line');
      var dDirect = minorAngle(a.angle, b.angle);
      if (!pairIsLine) {
        pairAngle = dDirect;
        arcDegA = a.angle;
        arcDegB = b.angle;
      } else {
        var bOpp = norm360(b.angle + 180);
        var dOpp = minorAngle(a.angle, bOpp);
        if (dDirect <= dOpp) {
          pairAngle = dDirect;
          arcDegA = a.angle;
          arcDegB = b.angle;
        } else {
          pairAngle = dOpp;
          arcDegA = a.angle;
          arcDegB = bOpp;
        }
      }
    }
    return {
      items: list,
      byId: byId,
      pairA: a,
      pairB: b,
      pairAngle: pairAngle,
      pairIsLine: pairIsLine,
      arcDegA: arcDegA,
      arcDegB: arcDegB,
      relW: relW
    };
  }

  function computeTriangles(t) {
    var s = state.triangles;
    var oa = norm360(s.baseAngle);
    var ob = norm360(s.baseAngle + 90);
    var alphaRaw = s.tri0 + s.triW * t;
    var oc = norm360(s.baseAngle + alphaRaw);
    var od = norm360(s.baseAngle + alphaRaw + 90);
    var angAOC = minorAngle(oa, oc);
    var angBOD = minorAngle(ob, od);
    var angBOC = minorAngle(ob, oc);
    var angAOD = minorAngle(oa, od);
    return {
      oa: oa,
      ob: ob,
      oc: oc,
      od: od,
      alpha: norm360(alphaRaw),
      angAOC: angAOC,
      angBOD: angBOD,
      angBOC: angBOC,
      angAOD: angAOD,
      sumAODBOC: angAOD + angBOC
    };
  }

  function computeBisector(t) {
    var s = state.bisector;
    var oa = 0;
    var ob = clamp(s.aobDeg, 20, 160);
    var ocRaw = s.bi0 + s.biW * t;
    var oc = norm360(ocRaw);

    /* OM 平分劣角 ∠AOC；ON 平分劣角 ∠BOC */
    var dOA = signedDelta(oa, oc);
    var om = norm360(oa + dOA / 2);
    var dOB = signedDelta(ob, oc);
    var on = norm360(ob + dOB / 2);

    var angAOC = minorAngle(oa, oc);
    var angBOC = minorAngle(ob, oc);
    var angMON = minorAngle(om, on);

    var zone, formula, isHalfAOB;
    if (oc >= 0 && oc <= ob + 1e-6) {
      zone = 'inside';
      formula = '½(∠AOC + ∠BOC)';
      isHalfAOB = true;
    } else if (oc > ob && oc <= 180 + 1e-6) {
      zone = 'outside-ob';
      formula = '½(∠AOC − ∠BOC)';
      isHalfAOB = true;
    } else if (oc >= ob + 180 - 1e-6 && oc < 360) {
      zone = 'outside-oa';
      formula = '½(∠BOC − ∠AOC)';
      isHalfAOB = true;
    } else {
      zone = 'opposite';
      formula = '180° − ½∠AOB（反向延长线区）';
      isHalfAOB = false;
    }

    return {
      oa: oa,
      ob: ob,
      oc: oc,
      om: om,
      on: on,
      dOA: dOA,
      dOB: dOB,
      angAOB: ob,
      angAOC: angAOC,
      angBOC: angBOC,
      angMON: angMON,
      halfAOB: ob / 2,
      zone: zone,
      formula: formula,
      isHalfAOB: isHalfAOB
    };
  }

  function computeClock(t) {
    var s = state.clock;
    var totalMin = s.startHour * 60 + s.startMin + t;
    var thetaH = norm360(totalMin * 0.5);
    var thetaM = norm360(totalMin * 6);
    var ang = minorAngle(thetaH, thetaM);
    return {
      totalMin: totalMin,
      timeStr: formatClockHM(totalMin),
      thetaH: thetaH,
      thetaM: thetaM,
      ang: ang
    };
  }

  /* ============================== 6. 临界时刻自动求解 ============================== */
  function recomputeCriticals() {
    var T = currentTMax();
    if (state.mode === 'rays') {
      var mr = computeRays(0);
      if (mr.pairA && mr.pairB) {
        var d0 = mr.pairA.angle0 - mr.pairB.angle0;
        var dw = mr.pairA.omega - mr.pairB.omega;
        var targetsR = mr.pairIsLine ? [
          { deg: 0, kind: 'meet', label: '重合 0°' },
          { deg: 90, kind: 'perp', label: '垂直 90°' },
          { deg: 180, kind: 'meet', label: '重合 0°' },
          { deg: 270, kind: 'perp', label: '垂直 90°' }
        ] : [
          { deg: 0, kind: 'meet', label: '重合 0°' },
          { deg: 90, kind: 'perp', label: '垂直 90°' },
          { deg: 180, kind: 'flat', label: '平角 180°' },
          { deg: 270, kind: 'perp', label: '垂直 90°' }
        ];
        var raw = solveLinearMod360(d0, dw, targetsR, T);
        critList = raw.map(function (c) {
          return { t: c.t, kind: c.kind, label: c.label, sub: fmtTime(c.t, false) };
        });
      } else {
        critList = [];
      }
    } else if (state.mode === 'triangles') {
      var st = state.triangles;
      var targets = [0, 30, 45, 60, 90, 120, 135, 150, 180].map(function (deg) {
        return {
          deg: deg,
          kind: deg === 90 ? 'perp' : (deg === 180 ? 'flat' : (deg === 0 ? 'meet' : 'special')),
          label: 'α=' + deg + '°'
        };
      });
      var rawT = solveLinearMod360(st.tri0, st.triW, targets, T);
      critList = rawT.map(function (c) {
        return { t: c.t, kind: c.kind, label: c.label, sub: fmtTime(c.t, false) };
      });
    } else if (state.mode === 'bisector') {
      var sb = state.bisector;
      var bTargets = [
        { deg: 0, kind: 'meet', label: 'OC与OA重合' },
        { deg: sb.aobDeg / 2, kind: 'special', label: '∠AOB平分线' },
        { deg: sb.aobDeg, kind: 'perp', label: 'OC越过OB' },
        { deg: 180, kind: 'flat', label: 'OC成平角' }
      ];
      if (Math.abs(sb.aobDeg - 90) > 5 && Math.abs(sb.aobDeg / 2 - 90) > 5) {
        bTargets.push({ deg: 90, kind: 'special', label: 'OC⊥OA' });
      }
      var rawB = solveLinearMod360(sb.bi0, sb.biW, bTargets, T);
      critList = rawB.map(function (c) {
        return { t: c.t, kind: c.kind, label: c.label, sub: fmtTime(c.t, false) };
      });
    } else {
      var sc = state.clock;
      var startTotal = sc.startHour * 60 + sc.startMin;
      var d0c = startTotal * 6 - startTotal * 0.5;
      var rawC = solveLinearMod360(d0c, 5.5, [
        { deg: 0, kind: 'meet', label: '重合 0°' },
        { deg: 90, kind: 'perp', label: '垂直 90°' },
        { deg: 180, kind: 'flat', label: '直线 180°' },
        { deg: 270, kind: 'perp', label: '垂直 90°' }
      ], T);
      critList = rawC.map(function (c) {
        var frac = fmtClockFrac(c.t);
        var sub = frac ? (c.t.toFixed(1) + '分 (' + frac + ')') : (c.t.toFixed(1) + '分');
        return { t: c.t, kind: c.kind, label: c.label, sub: sub };
      });
    }
    renderCriticalUI();
  }

  function renderCriticalUI() {
    clearEl(markersEl);
    clearEl(critChipsEl);
    var show = state.opts.crit;
    critBarEl.classList.toggle('hidden', !show);
    if (!show) return;

    var T = currentTMax() || 1;
    if (!critList.length) {
      critChipsEl.appendChild(el('span', 'ang-crit-empty', '当前速度下时间范围内无临界时刻（可调整角速度或时长）'));
      return;
    }

    for (var i = 0; i < critList.length; i++) {
      (function (item) {
        var pct = clamp((item.t / T) * 100, 0, 100);
        var dot = el('button', 'ang-marker-dot kind-' + item.kind);
        dot.type = 'button';
        dot.style.left = pct.toFixed(2) + '%';
        dot.title = item.label + ' · ' + item.sub;
        dot.dataset.t = String(item.t);
        dot.addEventListener('click', function () {
          jumpToTime(item.t);
        });
        markersEl.appendChild(dot);

        var chip = el('button', 'ang-chip');
        chip.type = 'button';
        chip.dataset.t = String(item.t);
        chip.appendChild(el('span', 'ang-chip-dot kind-' + item.kind));
        chip.appendChild(el('span', '', item.label + ' · ' + item.sub));
        chip.addEventListener('click', function () {
          jumpToTime(item.t);
        });
        critChipsEl.appendChild(chip);
      })(critList[i]);
    }
    highlightActiveCriticals();
  }

  function highlightActiveCriticals() {
    var tol = state.mode === 'clock' ? 0.12 : 0.06;
    var dots = markersEl.children;
    for (var i = 0; i < dots.length; i++) {
      var dt = parseFloat(dots[i].dataset.t);
      dots[i].classList.toggle('is-active', Math.abs(state.t - dt) <= tol);
    }
    var chips = critChipsEl.children;
    for (var j = 0; j < chips.length; j++) {
      if (!chips[j].dataset || !chips[j].dataset.t) continue;
      var ct = parseFloat(chips[j].dataset.t);
      chips[j].classList.toggle('is-active', Math.abs(state.t - ct) <= tol);
    }
  }

  function jumpToTime(t) {
    setPlaying(false);
    state.t = clamp(t, 0, currentTMax());
    syncTimeline();
    updateMonitor();
    draw();
  }

  /* ============================== 7. Canvas 几何绘制辅助 ============================== */
  function mathPt(cx, cy, r, deg) {
    var rad = deg * DEG;
    return { x: cx + r * Math.cos(rad), y: cy - r * Math.sin(rad) };
  }

  function clockPt(cx, cy, r, degCW) {
    var rad = degCW * DEG;
    return { x: cx + r * Math.sin(rad), y: cy - r * Math.cos(rad) };
  }

  function drawProtractor(cx, cy, R, P) {
    if (!state.opts.protractor) return;
    ctx.save();
    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.55, 0, Math.PI * 2);
    ctx.stroke();

    for (var a = 0; a < 360; a += 15) {
      var major = a % 90 === 0;
      var mid = a % 30 === 0;
      var rIn = major ? R - 10 : (mid ? R - 7 : R - 4);
      var p1 = mathPt(cx, cy, rIn, a);
      var p2 = mathPt(cx, cy, R, a);
      ctx.beginPath();
      ctx.strokeStyle = major ? P.border : P.grid;
      ctx.lineWidth = major ? 1.2 : 1;
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();

      if (a % 30 === 0) {
        var pl = mathPt(cx, cy, R + 18, a);
        ctx.fillStyle = P.faint;
        ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(a + '°', pl.x, pl.y);
      }
    }
    ctx.restore();
  }

  function drawRayLabel(x, y, text, color, bgColor) {
    ctx.save();
    ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (bgColor) {
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = bgColor;
      ctx.strokeText(text, x, y);
    }
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function drawArrowHead(tipX, tipY, deg, headLen, color) {
    var angRad = -deg * DEG;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tipX - headLen * Math.cos(angRad - 0.36), tipY - headLen * Math.sin(angRad - 0.36));
    ctx.lineTo(tipX - headLen * Math.cos(angRad + 0.36), tipY - headLen * Math.sin(angRad + 0.36));
    ctx.closePath();
    ctx.fill();
  }

  function drawRay(cx, cy, R, deg, opts) {
    var isLine = opts.kind === 'line';
    var p = mathPt(cx, cy, R, deg);
    var pOpp = isLine ? mathPt(cx, cy, R, deg + 180) : null;
    ctx.save();
    ctx.strokeStyle = opts.color;
    ctx.lineWidth = opts.width || 2.2;
    ctx.lineCap = 'round';
    if (opts.dashed) ctx.setLineDash([6, 4]);
    ctx.beginPath();
    if (isLine) {
      ctx.moveTo(pOpp.x, pOpp.y);
      ctx.lineTo(p.x, p.y);
    } else {
      ctx.moveTo(cx, cy);
      ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    /* 箭头（直线两端各一个，射线仅正向一个） */
    var headLen = opts.arrowLen || 9;
    drawArrowHead(p.x, p.y, deg, headLen, opts.color);
    if (isLine) {
      drawArrowHead(pOpp.x, pOpp.y, deg + 180, headLen, opts.color);
    }

    /* 标签（带描边底晕，避免与外圈角度数字重叠） */
    if (opts.label) {
      var lp = mathPt(cx, cy, R + (opts.labelOffset || 13), deg);
      drawRayLabel(lp.x, lp.y, opts.label, opts.labelColor || opts.color, opts.bgColor);
      if (isLine) {
        var lpOpp = mathPt(cx, cy, R + (opts.labelOffset || 13), deg + 180);
        drawRayLabel(lpOpp.x, lpOpp.y, opts.label + "'", opts.labelColor || opts.color, opts.bgColor);
      }
    }

    /* 拖拽手柄（直线两端均可拖） */
    if (opts.handleId) {
      var frac = opts.handleFrac || 0.74;
      var hList = [{ id: opts.handleId, pt: mathPt(cx, cy, R * frac, deg) }];
      if (isLine) {
        hList.push({ id: opts.handleId + ':opp', pt: mathPt(cx, cy, R * frac, deg + 180) });
      }
      for (var i = 0; i < hList.length; i++) {
        var h = hList[i];
        var isActive = (drag.active && drag.active.id === h.id) ||
                       (drag.hover && drag.hover.id === h.id);
        var hr = isActive ? 8.5 : 6.5;
        ctx.beginPath();
        ctx.arc(h.pt.x, h.pt.y, hr, 0, Math.PI * 2);
        ctx.fillStyle = opts.ringColor || '#ffffff';
        ctx.fill();
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = opts.color;
        ctx.stroke();

        handles.push({ id: h.id, x: h.pt.x, y: h.pt.y, r: 16 });
      }
    }
    ctx.restore();
  }

  /* 画两角之间劣角扇形与弧线（数学角，逆时针为正） */
  function drawMinorArc(cx, cy, radius, degA, degB, opts) {
    if (!state.opts.arcs) return;
    var delta = signedDelta(degA, degB);
    if (Math.abs(delta) < 0.4) return;
    var startRad = -degA * DEG;
    var endRad = -(degA + delta) * DEG;
    var anticlockwise = delta > 0; // Canvas y 轴向下，数学逆时针对应 canvas anticlockwise=true

    ctx.save();
    if (opts.fill) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, startRad, endRad, anticlockwise);
      ctx.closePath();
      ctx.fillStyle = opts.fill;
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, radius, startRad, endRad, anticlockwise);
    ctx.strokeStyle = opts.stroke;
    ctx.lineWidth = opts.width || 1.8;
    ctx.stroke();

    /* 等角记号短划线 */
    if (opts.ticks) {
      var midDeg = degA + delta / 2;
      var gap = 4.5;
      var count = opts.ticks;
      for (var i = 0; i < count; i++) {
        var offset = (i - (count - 1) / 2) * gap;
        var aTick = midDeg + offset;
        var t1 = mathPt(cx, cy, radius - 4, aTick);
        var t2 = mathPt(cx, cy, radius + 4, aTick);
        ctx.beginPath();
        ctx.moveTo(t1.x, t1.y);
        ctx.lineTo(t2.x, t2.y);
        ctx.strokeStyle = opts.stroke;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    if (opts.label) {
      var mDeg = degA + delta / 2;
      var lp = mathPt(cx, cy, radius + (opts.labelPad || 14), mDeg);
      ctx.fillStyle = opts.labelColor || opts.stroke;
      ctx.font = '600 11.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(opts.label, lp.x, lp.y);
    }
    ctx.restore();
  }

  /* 画直角符号 */
  function drawRightAngleMark(cx, cy, deg1, deg2, size, color) {
    var d = signedDelta(deg1, deg2);
    if (Math.abs(Math.abs(d) - 90) > 0.6) return;
    var p1 = mathPt(cx, cy, size, deg1);
    var p2 = mathPt(cx, cy, size, deg2);
    var p3 = { x: p1.x + (p2.x - cx), y: p1.y + (p2.y - cy) };
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p3.x, p3.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
    ctx.restore();
  }

  function drawOrigin(cx, cy, P) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = P.axis;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = P.nodeRing;
    ctx.stroke();

    ctx.fillStyle = P.text;
    ctx.font = '600 12.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText('O', cx - 7, cy + 7);
    ctx.restore();
  }

  function drawSnapBadge(P) {
    if (!drag.active || !drag.snapText) return;
    ctx.save();
    ctx.font = '600 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif';
    var tw = ctx.measureText(drag.snapText).width;
    var bw = tw + 14;
    var bh = 22;
    var bx = clamp(drag.snapX + 12, 8, canvasSize.w - bw - 8);
    var by = clamp(drag.snapY - 28, 8, canvasSize.h - bh - 8);

    ctx.fillStyle = P.primary;
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(bx, by, bw, bh, 6);
    } else {
      ctx.rect(bx, by, bw, bh);
    }
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(drag.snapText, bx + bw / 2, by + bh / 2 + 0.5);
    ctx.restore();
  }

  /* ============================== 8. 四大模型各自绘制 ============================== */
  function drawRaysScene(P) {
    var cx = canvasSize.cx, cy = canvasSize.cy, R = canvasSize.R;
    var m = computeRays(state.t);

    drawProtractor(cx, cy, R, P);

    /* 选中测角对的角度弧线与直角符号 */
    if (m.pairA && m.pairB) {
      drawMinorArc(cx, cy, R * 0.34, m.arcDegA, m.arcDegB, {
        fill: P.arcPrimaryFill,
        stroke: P.primary,
        label: fmtDegShort(m.pairAngle),
        labelColor: P.primaryInk
      });
      if (state.opts.aux && m.items.length > 0 && m.pairA.id !== m.items[0].id) {
        drawMinorArc(cx, cy, R * 0.20, m.items[0].angle, m.pairA.angle, {
          stroke: P.ai,
          width: 1.3
        });
      }
      if (Math.abs(m.pairAngle - 90) < 0.6) {
        drawRightAngleMark(cx, cy, m.arcDegA, m.arcDegB, 16, P.success);
      }
    }

    /* 绘制所有自定义射线 / 直线（静止参考线先画，动线后画；手柄半径错开避免重叠难拖） */
    var ordered = m.items.slice().sort(function (x, y) {
      return (Math.abs(x.omega) > 0 ? 1 : 0) - (Math.abs(y.omega) > 0 ? 1 : 0);
    });
    var fracs = [0.76, 0.64, 0.82, 0.56, 0.70, 0.86];
    for (var i = 0; i < ordered.length; i++) {
      var it = ordered[i];
      var isMoving = Math.abs(it.omega) > 1e-6;
      var isPair = (m.pairA && it.id === m.pairA.id) || (m.pairB && it.id === m.pairB.id);
      drawRay(cx, cy, R * 0.86, it.angle, {
        kind: it.kind,
        color: itemColor(it.colorIdx, P),
        width: isPair ? 2.6 : (isMoving ? 2.2 : 1.8),
        dashed: it.dashed,
        label: it.label,
        labelOffset: 12,
        bgColor: P.bg,
        handleId: 'item:' + it.id,
        handleFrac: fracs[i % fracs.length],
        ringColor: P.nodeRing
      });
    }

    drawOrigin(cx, cy, P);
  }

  function drawSetSquare(cx, cy, deg1, deg2, len1, len2, fill, stroke, cornerLabels, P) {
    var p1 = mathPt(cx, cy, len1, deg1);
    var p2 = mathPt(cx, cy, len2, deg2);

    ctx.save();
    /* 外轮廓（半透明三角板） */
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    /* 内镂空三角形（模拟真实三角板） */
    if (state.opts.aux) {
      var cX = (cx + p1.x + p2.x) / 3;
      var cY = (cy + p1.y + p2.y) / 3;
      var shrink = 0.42;
      ctx.beginPath();
      ctx.moveTo(cX + (cx - cX) * shrink, cY + (cy - cY) * shrink);
      ctx.lineTo(cX + (p1.x - cX) * shrink, cY + (p1.y - cY) * shrink);
      ctx.lineTo(cX + (p2.x - cX) * shrink, cY + (p2.y - cY) * shrink);
      ctx.closePath();
      ctx.fillStyle = P.bg;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    drawRightAngleMark(cx, cy, deg1, deg2, 13, stroke);

    /* 顶点字母 */
    var lp1 = mathPt(cx, cy, len1 + 15, deg1);
    var lp2 = mathPt(cx, cy, len2 + 15, deg2);
    ctx.fillStyle = stroke;
    ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cornerLabels[0], lp1.x, lp1.y);
    ctx.fillText(cornerLabels[1], lp2.x, lp2.y);
    ctx.restore();
  }

  function drawTrianglesScene(P) {
    var cx = canvasSize.cx, cy = canvasSize.cy, R = canvasSize.R;
    var m = computeTriangles(state.t);

    drawProtractor(cx, cy, R, P);

    /* 三角板1：30°-60°-90°（长直角边 OA，短直角边 OB = OA / √3） */
    var L1 = R * 0.90;
    var L1b = L1 / Math.sqrt(3);
    drawSetSquare(cx, cy, m.oa, m.ob, L1, L1b, P.tri1Fill, P.tri1Stroke, ['A', 'B'], P);

    /* 三角板2：45°-45°-90°（等腰直角边 OC = OD） */
    var L2 = R * 0.72;
    drawSetSquare(cx, cy, m.oc, m.od, L2, L2, P.tri2Fill, P.tri2Stroke, ['C', 'D'], P);

    /* 突出显示等角与互补角弧线 */
    if (state.opts.arcs) {
      drawMinorArc(cx, cy, R * 0.25, m.oa, m.oc, {
        fill: P.arcSuccessFill,
        stroke: P.success,
        ticks: 1,
        label: fmtDegShort(m.angAOC),
        labelColor: P.successInk,
        labelPad: 13
      });
      drawMinorArc(cx, cy, R * 0.25, m.ob, m.od, {
        fill: P.arcSuccessFill,
        stroke: P.success,
        ticks: 1,
        label: fmtDegShort(m.angBOD),
        labelColor: P.successInk,
        labelPad: 13
      });
      if (state.opts.aux && m.angBOC > 1) {
        drawMinorArc(cx, cy, R * 0.40, m.ob, m.oc, {
          stroke: P.meet,
          width: 1.6,
          label: fmtDegShort(m.angBOC),
          labelColor: P.meet,
          labelPad: 12
        });
      }
    }

    /* 可拖拽手柄放在 OC 和 OD 上 */
    var hc = mathPt(cx, cy, L2 * 0.82, m.oc);
    var hd = mathPt(cx, cy, L2 * 0.82, m.od);
    var list = [
      { id: 'tri-c', p: hc },
      { id: 'tri-d', p: hd }
    ];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var isAct = (drag.active && drag.active.id === item.id) ||
                  (drag.hover && drag.hover.id === item.id);
      ctx.save();
      ctx.beginPath();
      ctx.arc(item.p.x, item.p.y, isAct ? 8.5 : 6.5, 0, Math.PI * 2);
      ctx.fillStyle = P.nodeRing;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = P.tri2Stroke;
      ctx.stroke();
      ctx.restore();
      handles.push({ id: item.id, x: item.p.x, y: item.p.y, r: 16 });
    }

    drawOrigin(cx, cy, P);
  }

  function drawBisectorScene(P) {
    var cx = canvasSize.cx, cy = canvasSize.cy, R = canvasSize.R;
    var m = computeBisector(state.t);

    drawProtractor(cx, cy, R, P);

    /* 核心定值角 ∠MON 扇形 */
    drawMinorArc(cx, cy, R * 0.46, m.om, m.on, {
      fill: m.isHalfAOB ? P.arcSuccessFill : P.arcWarnFill,
      stroke: m.isHalfAOB ? P.success : P.meet,
      width: 2.2,
      label: '∠MON=' + fmtDegShort(m.angMON),
      labelColor: m.isHalfAOB ? P.successInk : P.meet,
      labelPad: 18
    });

    /* 等角弧与记号（OM 平分 ∠AOC，ON 平分 ∠BOC） */
    if (state.opts.aux && state.opts.arcs) {
      drawMinorArc(cx, cy, R * 0.22, m.oa, m.om, { stroke: P.primary, width: 1.3, ticks: 1 });
      drawMinorArc(cx, cy, R * 0.22, m.om, m.oc, { stroke: P.primary, width: 1.3, ticks: 1 });
      drawMinorArc(cx, cy, R * 0.30, m.ob, m.on, { stroke: P.ai, width: 1.3, ticks: 2 });
      drawMinorArc(cx, cy, R * 0.30, m.on, m.oc, { stroke: P.ai, width: 1.3, ticks: 2 });
    }

    /* 固定射线 OA, OB */
    drawRay(cx, cy, R * 0.94, m.oa, { color: P.axis, width: 2.2, label: 'A' });
    drawRay(cx, cy, R * 0.94, m.ob, {
      color: P.axis,
      width: 2.2,
      label: 'B',
      handleId: 'bi-b',
      handleFrac: 0.72,
      ringColor: P.nodeRing
    });

    /* 角平分线 OM, ON（虚线） */
    if (state.opts.aux) {
      drawRay(cx, cy, R * 0.86, m.om, {
        color: P.primary,
        width: 1.8,
        dashed: true,
        arrowLen: 7,
        label: 'M'
      });
      drawRay(cx, cy, R * 0.86, m.on, {
        color: P.ai,
        width: 1.8,
        dashed: true,
        arrowLen: 7,
        label: 'N'
      });
    }

    /* 动射线 OC */
    drawRay(cx, cy, R * 0.96, m.oc, {
      color: P.success,
      width: 2.6,
      label: 'C',
      handleId: 'bi-c',
      handleFrac: 0.80,
      ringColor: P.nodeRing
    });

    drawOrigin(cx, cy, P);
  }

  function drawClockScene(P) {
    var cx = canvasSize.cx, cy = canvasSize.cy, R = canvasSize.R;
    var m = computeClock(state.t);

    ctx.save();
    /* 表盘底圆 */
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = P.panel;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = P.border;
    ctx.stroke();

    /* 60 分钟刻度与 12 小时刻度 */
    for (var i = 0; i < 60; i++) {
      var deg = i * 6;
      var isHour = i % 5 === 0;
      var rIn = isHour ? R - 13 : R - 6;
      var p1 = clockPt(cx, cy, rIn, deg);
      var p2 = clockPt(cx, cy, R - 2, deg);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.strokeStyle = isHour ? P.axis : P.faint;
      ctx.lineWidth = isHour ? 2 : 1;
      ctx.stroke();
    }

    /* 1–12 钟面数字 */
    ctx.fillStyle = P.text;
    ctx.font = '600 13.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (var h = 1; h <= 12; h++) {
      var hp = clockPt(cx, cy, R - 26, h * 30);
      ctx.fillText(String(h), hp.x, hp.y);
    }

    /* 夹角扇形（把顺时针钟面角转成标准数学角：mathDeg = 90 - clockDeg） */
    var mathH = norm360(90 - m.thetaH);
    var mathM = norm360(90 - m.thetaM);
    drawMinorArc(cx, cy, R * 0.42, mathH, mathM, {
      fill: P.arcPrimaryFill,
      stroke: P.primary,
      width: 2,
      label: fmtDegShort(m.ang),
      labelColor: P.primaryInk,
      labelPad: 16
    });
    if (Math.abs(m.ang - 90) < 0.6) {
      drawRightAngleMark(cx, cy, mathH, mathM, 15, P.success);
    }

    /* 辅助延长线（可选） */
    if (state.opts.aux) {
      var phExt = clockPt(cx, cy, R - 16, m.thetaH);
      ctx.beginPath();
      ctx.setLineDash([4, 4]);
      ctx.moveTo(cx, cy);
      ctx.lineTo(phExt.x, phExt.y);
      ctx.strokeStyle = P.faint;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    /* 时针 */
    var pH = clockPt(cx, cy, R * 0.52, m.thetaH);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(pH.x, pH.y);
    ctx.strokeStyle = P.axis;
    ctx.lineWidth = 4.6;
    ctx.lineCap = 'round';
    ctx.stroke();

    /* 分针 */
    var pM = clockPt(cx, cy, R * 0.78, m.thetaM);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(pM.x, pM.y);
    ctx.strokeStyle = P.primary;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.stroke();

    /* 分针拖拽手柄 */
    var isAct = (drag.active && drag.active.id === 'clock-m') ||
                (drag.hover && drag.hover.id === 'clock-m');
    ctx.beginPath();
    ctx.arc(pM.x, pM.y, isAct ? 8.5 : 6.5, 0, Math.PI * 2);
    ctx.fillStyle = P.nodeRing;
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = P.primary;
    ctx.stroke();
    handles.push({ id: 'clock-m', x: pM.x, y: pM.y, r: 20 });

    /* 中心轴 */
    ctx.beginPath();
    ctx.arc(cx, cy, 5, 0, Math.PI * 2);
    ctx.fillStyle = P.primary;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = P.nodeRing;
    ctx.stroke();

    ctx.restore();
  }

  /* ============================== 9. 主渲染入口 ============================== */
  function resizeCanvas() {
    var rect = canvasWrap.getBoundingClientRect();
    var w = Math.max(240, Math.round(rect.width));
    var h = Math.max(240, Math.round(rect.height));
    var dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvasSize.w = w;
    canvasSize.h = h;
    canvasSize.cx = w / 2;
    canvasSize.cy = h / 2;
    canvasSize.R = Math.max(84, Math.min(w, h) * 0.38);
    draw();
  }

  function draw() {
    var dpr = canvas.width / (canvasSize.w || 1);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    var P = readPalette();
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, canvasSize.w, canvasSize.h);

    handles = [];
    if (state.mode === 'rays') {
      drawRaysScene(P);
    } else if (state.mode === 'triangles') {
      drawTrianglesScene(P);
    } else if (state.mode === 'bisector') {
      drawBisectorScene(P);
    } else {
      drawClockScene(P);
    }

    drawSnapBadge(P);
  }

  /* ============================== 10. 监控面板与时间轴同步 ============================== */
  function addInvariantCard(eq, badgeText, subText, isAlt) {
    var box = el('div', 'ang-inv-item' + (isAlt ? ' is-alt' : ''));
    var top = el('div', 'ang-inv-top');
    top.appendChild(el('span', 'ang-inv-eq', eq));
    top.appendChild(el('span', isAlt ? 'badge badge-warn' : 'badge badge-success', badgeText));
    box.appendChild(top);
    if (subText) box.appendChild(el('div', 'ang-inv-sub', subText));
    invariantsEl.appendChild(box);
  }

  function addStat(label, val, tone) {
    var box = el('div', 'ang-stat');
    box.appendChild(el('div', 'ang-stat-k', label));
    box.appendChild(el('div', 'ang-stat-v' + (tone ? ' is-' + tone : ''), val));
    readoutsEl.appendChild(box);
  }

  function updateMonitor() {
    clearEl(statusRowEl);
    clearEl(invariantsEl);
    clearEl(readoutsEl);

    if (state.mode === 'rays') {
      var m = computeRays(state.t);
      timePillEl.textContent = 't = ' + state.t.toFixed(1) + ' s';
      if (m.pairA && m.pairB) {
        var pairLabel = '∠' + m.pairA.label + 'O' + m.pairB.label;
        if (m.pairAngle < 0.6) {
          statusRowEl.appendChild(el('span', 'badge badge-primary', '此刻 O' + m.pairA.label + ' 与 O' + m.pairB.label + ' 重合（0°）'));
        } else if (Math.abs(m.pairAngle - 90) < 0.6) {
          statusRowEl.appendChild(el('span', 'badge badge-success', '此刻 O' + m.pairA.label + ' ⊥ O' + m.pairB.label + '（垂直 90°）'));
        } else if (!m.pairIsLine && Math.abs(m.pairAngle - 180) < 0.6) {
          statusRowEl.appendChild(el('span', 'badge badge-ai', '此刻 O' + m.pairA.label + ' 与 O' + m.pairB.label + ' 成平角（180°）'));
        }
        addStat((m.pairIsLine ? '直线夹角 ' : '夹角 ') + pairLabel, fmtDeg(m.pairAngle), 'primary');
        addStat('相对角速度', m.relW.toFixed(1) + '°/s');
      }
      for (var ri = 0; ri < m.items.length; ri++) {
        var it = m.items[ri];
        var tag = (it.kind === 'line' ? '直线 O' : '射线 O') + it.label;
        addStat(tag, fmtDeg(it.angle));
      }
    } else if (state.mode === 'triangles') {
      var mt = computeTriangles(state.t);
      timePillEl.textContent = 'α = ' + fmtDeg(mt.alpha);
      addInvariantCard(
        '∠AOD + ∠BOC = ' + fmtDeg(mt.sumAODBOC),
        '互补恒定 ✓',
        fmtDeg(mt.angAOD) + ' + ' + fmtDeg(mt.angBOC) + ' = 180.0°',
        false
      );
      addInvariantCard(
        '∠AOC = ∠BOD = ' + fmtDeg(mt.angAOC),
        '等角恒定 ✓',
        '同角的余角相等（全周期成立）',
        false
      );
      addStat('旋转角 α', fmtDeg(mt.alpha), 'primary');
      addStat('∠AOC', fmtDeg(mt.angAOC), 'success');
      addStat('∠BOD', fmtDeg(mt.angBOD), 'success');
      addStat('∠BOC', fmtDeg(mt.angBOC));
      addStat('∠AOD', fmtDeg(mt.angAOD));
      addStat('∠AOB / ∠COD', '90.0° / 90.0°');
    } else if (state.mode === 'bisector') {
      var mb = computeBisector(state.t);
      timePillEl.textContent = 'OC = ' + fmtDeg(mb.oc);
      if (mb.zone === 'inside') {
        statusRowEl.appendChild(el('span', 'badge badge-success', 'OC 在 ∠AOB 内部（和的一半）'));
      } else if (mb.zone === 'outside-ob' || mb.zone === 'outside-oa') {
        statusRowEl.appendChild(el('span', 'badge badge-primary', 'OC 在 ∠AOB 外部（差的一半）'));
      } else {
        statusRowEl.appendChild(el('span', 'badge badge-warn', 'OC 在反向延长线区（补角定值）'));
      }
      if (mb.isHalfAOB) {
        addInvariantCard(
          '∠MON = ½∠AOB = ' + fmtDeg(mb.angMON),
          '恒定 ✓',
          mb.formula + ' = ' + fmtDeg(mb.halfAOB),
          false
        );
      } else {
        addInvariantCard(
          '∠MON = ' + fmtDeg(mb.angMON),
          '互补定值',
          mb.formula + ' = ' + fmtDeg(180 - mb.halfAOB),
          true
        );
      }
      addStat('固定角 ∠AOB', fmtDeg(mb.angAOB));
      addStat('∠MON', fmtDeg(mb.angMON), mb.isHalfAOB ? 'success' : 'ai');
      addStat('∠AOC', fmtDeg(mb.angAOC), 'primary');
      addStat('∠BOC', fmtDeg(mb.angBOC), 'ai');
      addStat('平分线 OM', fmtDeg(mb.om));
      addStat('平分线 ON', fmtDeg(mb.on));
    } else {
      var mc = computeClock(state.t);
      timePillEl.textContent = mc.timeStr;
      if (mc.ang < 0.6) {
        statusRowEl.appendChild(el('span', 'badge badge-primary', '此刻两针重合（0°）'));
      } else if (Math.abs(mc.ang - 90) < 0.6) {
        statusRowEl.appendChild(el('span', 'badge badge-success', '此刻两针垂直（90°）'));
      } else if (Math.abs(mc.ang - 180) < 0.6) {
        statusRowEl.appendChild(el('span', 'badge badge-ai', '此刻两针成直线（180°）'));
      }
      addStat('当前时刻', mc.timeStr, 'primary');
      addStat('两针夹角', fmtDeg(mc.ang), 'success');
      addStat('时针位置', fmtDeg(mc.thetaH));
      addStat('分针位置', fmtDeg(mc.thetaM));
      addStat('已过时间', state.t.toFixed(1) + ' 分');
      addStat('相对角速度', '5.5°/分');
    }

    highlightActiveCriticals();
  }

  function syncTimeline() {
    var T = currentTMax();
    var isClock = state.mode === 'clock';
    sliderEl.min = '0';
    sliderEl.max = String(T);
    sliderEl.step = isClock ? '0.05' : '0.01';
    sliderEl.value = String(clamp(state.t, 0, T));
    tlCurEl.textContent = fmtTime(state.t, isClock);
    tlMaxEl.textContent = fmtTime(T, isClock);
  }

  /* ============================== 11. 参数面板与预设 ============================== */
  function makeRangeParam(label, value, min, max, step, unit, onInput) {
    var row = el('div', 'ang-param-row');
    var head = el('div', 'ang-param-head');
    head.appendChild(el('span', 'ang-param-label', label));
    var valEl = el('span', 'ang-param-val', value + unit);
    head.appendChild(valEl);
    row.appendChild(head);

    var inp = el('input', 'ang-param-range');
    inp.type = 'range';
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.value = String(value);
    inp.addEventListener('input', function () {
      var v = parseFloat(inp.value);
      valEl.textContent = v + unit;
      onInput(v);
    });
    row.appendChild(inp);
    return row;
  }

  function addPresetBtn(label, onClick) {
    var b = el('button', 'btn btn-sm', label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    presetsEl.appendChild(b);
  }

  function renderParamsUI() {
    clearEl(presetsEl);
    clearEl(paramsBodyEl);

    if (state.mode === 'rays') {
      var sr = state.rays;
      ensureValidPair();

      addPresetBtn('同向追及', function () {
        sr.T = 36; sr.nextUid = 5; sr.pairA = 'r3'; sr.pairB = 'r4';
        sr.items = [
          { id: 'r1', label: 'A', kind: 'ray', angle0: 0, omega: 0, colorIdx: 0, dashed: false },
          { id: 'r2', label: 'B', kind: 'ray', angle0: 120, omega: 0, colorIdx: 1, dashed: true },
          { id: 'r3', label: 'C', kind: 'ray', angle0: 0, omega: 15, colorIdx: 2, dashed: false },
          { id: 'r4', label: 'D', kind: 'ray', angle0: 120, omega: 5, colorIdx: 3, dashed: false }
        ];
        state.t = 0; setPlaying(false); renderParamsUI(); recomputeCriticals(); syncTimeline(); updateMonitor(); draw();
      });
      addPresetBtn('相向相遇', function () {
        sr.T = 18; sr.nextUid = 5; sr.pairA = 'r3'; sr.pairB = 'r4';
        sr.items = [
          { id: 'r1', label: 'A', kind: 'ray', angle0: 0, omega: 0, colorIdx: 0, dashed: false },
          { id: 'r2', label: 'B', kind: 'ray', angle0: 180, omega: 0, colorIdx: 1, dashed: true },
          { id: 'r3', label: 'C', kind: 'ray', angle0: 0, omega: 12, colorIdx: 2, dashed: false },
          { id: 'r4', label: 'D', kind: 'ray', angle0: 180, omega: -8, colorIdx: 3, dashed: false }
        ];
        state.t = 0; setPlaying(false); renderParamsUI(); recomputeCriticals(); syncTimeline(); updateMonitor(); draw();
      });
      addPresetBtn('直线 + 双动射线', function () {
        sr.T = 24; sr.nextUid = 4; sr.pairA = 'r2'; sr.pairB = 'r3';
        sr.items = [
          { id: 'r1', label: 'A', kind: 'line', angle0: 0, omega: 0, colorIdx: 0, dashed: false },
          { id: 'r2', label: 'B', kind: 'ray', angle0: 30, omega: 15, colorIdx: 2, dashed: false },
          { id: 'r3', label: 'C', kind: 'ray', angle0: 150, omega: -5, colorIdx: 3, dashed: false }
        ];
        state.t = 0; setPlaying(false); renderParamsUI(); recomputeCriticals(); syncTimeline(); updateMonitor(); draw();
      });
      addPresetBtn('双旋转直线', function () {
        sr.T = 24; sr.nextUid = 3; sr.pairA = 'r1'; sr.pairB = 'r2';
        sr.items = [
          { id: 'r1', label: 'A', kind: 'line', angle0: 0, omega: 10, colorIdx: 2, dashed: false },
          { id: 'r2', label: 'B', kind: 'line', angle0: 60, omega: -5, colorIdx: 3, dashed: false }
        ];
        state.t = 0; setPlaying(false); renderParamsUI(); recomputeCriticals(); syncTimeline(); updateMonitor(); draw();
      });

      /* 添加射线 / 添加直线按钮 */
      var actRow = el('div', 'ang-item-actions');
      var btnAddR = el('button', 'btn btn-sm', '+ 添加射线');
      btnAddR.type = 'button';
      btnAddR.addEventListener('click', function () { addRayOrLine('ray'); });
      var btnAddL = el('button', 'btn btn-sm', '+ 添加直线');
      btnAddL.type = 'button';
      btnAddL.addEventListener('click', function () { addRayOrLine('line'); });
      actRow.appendChild(btnAddR);
      actRow.appendChild(btnAddL);
      paramsBodyEl.appendChild(actRow);

      /* 测角与临界时刻对象选择 */
      if (sr.items.length >= 2) {
        var pairBar = el('div', 'ang-pair-bar');
        pairBar.appendChild(el('span', '', '测角'));
        var selA = document.createElement('select');
        var selB = document.createElement('select');
        for (var pi = 0; pi < sr.items.length; pi++) {
          var pit = sr.items[pi];
          var oA = document.createElement('option');
          oA.value = pit.id;
          oA.textContent = itemTitle(pit);
          if (pit.id === sr.pairA) oA.selected = true;
          selA.appendChild(oA);

          var oB = document.createElement('option');
          oB.value = pit.id;
          oB.textContent = itemTitle(pit);
          if (pit.id === sr.pairB) oB.selected = true;
          selB.appendChild(oB);
        }
        selA.addEventListener('change', function () {
          if (selA.value === sr.pairB) sr.pairB = sr.pairA;
          sr.pairA = selA.value;
          renderParamsUI(); recomputeCriticals(); updateMonitor(); draw();
        });
        selB.addEventListener('change', function () {
          if (selB.value === sr.pairA) sr.pairA = sr.pairB;
          sr.pairB = selB.value;
          renderParamsUI(); recomputeCriticals(); updateMonitor(); draw();
        });
        pairBar.appendChild(selA);
        pairBar.appendChild(el('span', '', '与'));
        pairBar.appendChild(selB);
        paramsBodyEl.appendChild(pairBar);
      }

      paramsBodyEl.appendChild(makeRangeParam('总时长 T', sr.T, 6, 60, 2, 's', function (v) {
        sr.T = v; state.t = clamp(state.t, 0, v); recomputeCriticals(); syncTimeline(); updateMonitor(); draw();
      }));

      /* 逐条射线 / 直线卡片 */
      var P = readPalette();
      var listWrap = el('div', 'ang-item-list');
      for (var ii = 0; ii < sr.items.length; ii++) {
        (function (it) {
          var card = el('div', 'ang-item-card');
          var head = el('div', 'ang-item-head');
          var dot = el('span', 'ang-item-dot');
          dot.style.background = itemColor(it.colorIdx, P);
          head.appendChild(dot);
          head.appendChild(el('span', 'ang-item-name', itemTitle(it)));

          var kindBtn = el('button', 'ang-item-kind', it.kind === 'line' ? '直线 ⇄' : '射线 ⇄');
          kindBtn.type = 'button';
          kindBtn.title = '切换为' + (it.kind === 'line' ? '射线' : '直线');
          kindBtn.addEventListener('click', function () {
            it.kind = it.kind === 'line' ? 'ray' : 'line';
            renderParamsUI(); recomputeCriticals(); updateMonitor(); draw();
          });
          head.appendChild(kindBtn);

          var delBtn = el('button', 'ang-item-del', '×');
          delBtn.type = 'button';
          delBtn.title = '删除 ' + itemTitle(it);
          delBtn.disabled = sr.items.length <= 1;
          delBtn.addEventListener('click', function () { removeRayItem(it.id); });
          head.appendChild(delBtn);
          card.appendChild(head);

          var ctrl = el('div', 'ang-item-controls');
          ctrl.appendChild(makeRangeParam('初角 θ₀', Math.round(it.angle0), 0, 360, 5, '°', function (v) {
            it.angle0 = v; recomputeCriticals(); updateMonitor(); draw();
          }));
          ctrl.appendChild(makeRangeParam('角速度 ω', it.omega, -45, 45, 1, '°/s', function (v) {
            it.omega = v; recomputeCriticals(); updateMonitor(); draw();
          }));
          card.appendChild(ctrl);
          listWrap.appendChild(card);
        })(sr.items[ii]);
      }
      paramsBodyEl.appendChild(listWrap);

    } else if (state.mode === 'triangles') {
      var st = state.triangles;
      addPresetBtn('重叠旋转 (0°→180°)', function () {
        st.baseAngle = 0; st.tri0 = 0; st.triW = 15; st.T = 12;
        state.t = 2; setPlaying(false); renderParamsUI(); recomputeCriticals(); syncTimeline(); updateMonitor(); draw();
      });
      addPresetBtn('反向旋转', function () {
        st.baseAngle = 0; st.tri0 = 90; st.triW = -15; st.T = 12;
        state.t = 0; setPlaying(false); renderParamsUI(); recomputeCriticals(); syncTimeline(); updateMonitor(); draw();
      });
      addPresetBtn('整圈旋转 (360°)', function () {
        st.baseAngle = 0; st.tri0 = 0; st.triW = 20; st.T = 18;
        state.t = 1.5; setPlaying(false); renderParamsUI(); recomputeCriticals(); syncTimeline(); updateMonitor(); draw();
      });

      paramsBodyEl.appendChild(makeRangeParam('动板初始角 α₀', Math.round(st.tri0), 0, 360, 5, '°', function (v) {
        st.tri0 = v; recomputeCriticals(); updateMonitor(); draw();
      }));
      paramsBodyEl.appendChild(makeRangeParam('旋转角速度 ω', st.triW, -45, 45, 1, '°/s', function (v) {
        st.triW = v; recomputeCriticals(); updateMonitor(); draw();
      }));
      paramsBodyEl.appendChild(makeRangeParam('定板基准角', Math.round(st.baseAngle), 0, 180, 15, '°', function (v) {
        st.baseAngle = v; updateMonitor(); draw();
      }));
      paramsBodyEl.appendChild(makeRangeParam('总时长 T', st.T, 6, 36, 2, 's', function (v) {
        st.T = v; state.t = clamp(state.t, 0, v); recomputeCriticals(); syncTimeline(); updateMonitor(); draw();
      }));

    } else if (state.mode === 'bisector') {
      var sb = state.bisector;
      addPresetBtn('∠AOB = 100°', function () {
        sb.aobDeg = 100; sb.bi0 = 20; sb.biW = 15; sb.T = 10;
        state.t = 0; setPlaying(false); renderParamsUI(); recomputeCriticals(); syncTimeline(); updateMonitor(); draw();
      });
      addPresetBtn('∠AOB = 90°（直角）', function () {
        sb.aobDeg = 90; sb.bi0 = 15; sb.biW = 15; sb.T = 11;
        state.t = 0; setPlaying(false); renderParamsUI(); recomputeCriticals(); syncTimeline(); updateMonitor(); draw();
      });
      addPresetBtn('∠AOB = 120°（钝角）', function () {
        sb.aobDeg = 120; sb.bi0 = 20; sb.biW = 15; sb.T = 10;
        state.t = 0; setPlaying(false); renderParamsUI(); recomputeCriticals(); syncTimeline(); updateMonitor(); draw();
      });

      paramsBodyEl.appendChild(makeRangeParam('固定角 ∠AOB', Math.round(sb.aobDeg), 20, 160, 2, '°', function (v) {
        sb.aobDeg = v; recomputeCriticals(); updateMonitor(); draw();
      }));
      paramsBodyEl.appendChild(makeRangeParam('OC 初始角', Math.round(sb.bi0), 0, 180, 5, '°', function (v) {
        sb.bi0 = v; recomputeCriticals(); updateMonitor(); draw();
      }));
      paramsBodyEl.appendChild(makeRangeParam('OC 角速度 ω', sb.biW, -30, 30, 1, '°/s', function (v) {
        sb.biW = v; recomputeCriticals(); updateMonitor(); draw();
      }));
      paramsBodyEl.appendChild(makeRangeParam('总时长 T', sb.T, 4, 24, 1, 's', function (v) {
        sb.T = v; state.t = clamp(state.t, 0, v); recomputeCriticals(); syncTimeline(); updateMonitor(); draw();
      }));

    } else {
      var sc = state.clock;
      var hourPresets = [3, 6, 9, 12, 4];
      for (var i = 0; i < hourPresets.length; i++) {
        (function (hr) {
          addPresetBtn(hr + ':00', function () {
            sc.startHour = hr % 12;
            sc.startMin = 0;
            state.t = 0;
            setPlaying(false);
            renderParamsUI();
            recomputeCriticals();
            syncTimeline();
            updateMonitor();
            draw();
          });
        })(hourPresets[i]);
      }

      var rowInline = el('div', 'ang-param-inline');
      var hField = el('div', 'ang-param-row');
      hField.appendChild(el('span', 'ang-param-label', '起始小时'));
      var hSel = document.createElement('select');
      for (var h = 1; h <= 12; h++) {
        var opt = document.createElement('option');
        opt.value = String(h % 12);
        opt.textContent = h + ' 点';
        if ((sc.startHour % 12) === (h % 12)) opt.selected = true;
        hSel.appendChild(opt);
      }
      hSel.addEventListener('change', function () {
        sc.startHour = parseInt(hSel.value, 10) || 0;
        recomputeCriticals();
        updateMonitor();
        draw();
      });
      hField.appendChild(hSel);

      var mField = el('div', 'ang-param-row');
      mField.appendChild(el('span', 'ang-param-label', '起始分钟'));
      var mInp = document.createElement('input');
      mInp.type = 'number';
      mInp.min = '0';
      mInp.max = '59';
      mInp.value = String(sc.startMin);
      mInp.addEventListener('input', function () {
        sc.startMin = clamp(parseInt(mInp.value, 10) || 0, 0, 59);
        recomputeCriticals();
        updateMonitor();
        draw();
      });
      mField.appendChild(mInp);

      rowInline.appendChild(hField);
      rowInline.appendChild(mField);
      paramsBodyEl.appendChild(rowInline);

      paramsBodyEl.appendChild(makeRangeParam('观察时长', sc.T, 60, 120, 60, '分', function (v) {
        sc.T = v;
        state.t = clamp(state.t, 0, v);
        recomputeCriticals();
        syncTimeline();
        updateMonitor();
        draw();
      }));
    }
  }

  function renderTheory() {
    clearEl(theoryBodyEl);
    var lines = MODE_META[state.mode].theory;
    for (var i = 0; i < lines.length; i++) {
      theoryBodyEl.appendChild(el('p', '', lines[i]));
    }
  }

  /* ============================== 12. 播放循环与模式切换 ============================== */
  function setPlaying(flag) {
    state.playing = !!flag;
    playIconEl.textContent = state.playing ? '❚❚' : '▶';
    playTextEl.textContent = state.playing ? '暂停' : '播放';
    if (state.playing) {
      if (state.t >= currentTMax() - 1e-4) state.t = 0;
      lastFrameMs = performance.now();
      if (!rafId) rafId = requestAnimationFrame(tick);
    } else if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function tick(now) {
    if (!state.playing) {
      rafId = 0;
      return;
    }
    var dt = Math.min(0.05, Math.max(0, (now - lastFrameMs) / 1000));
    lastFrameMs = now;

    /* 钟面模式按 6 分钟/秒 推进，其他模式按 1 秒/秒 */
    var rate = state.mode === 'clock' ? 6 : 1;
    var T = currentTMax();
    state.t += dt * state.speed * rate;
    if (state.t >= T) {
      state.t = T;
      setPlaying(false);
    }
    syncTimeline();
    updateMonitor();
    draw();
    if (state.playing) rafId = requestAnimationFrame(tick);
  }

  function switchMode(mode) {
    if (!MODE_META[mode]) return;
    setPlaying(false);
    state.mode = mode;
    state.t = mode === 'triangles' ? 2 : 0;

    var btns = tabsEl.querySelectorAll('button[data-mode]');
    for (var i = 0; i < btns.length; i++) {
      var active = btns[i].dataset.mode === mode;
      btns[i].classList.toggle('is-active', active);
      btns[i].setAttribute('aria-selected', active ? 'true' : 'false');
    }

    var meta = MODE_META[mode];
    modeBadgeEl.textContent = meta.name;
    hintEl.textContent = meta.hint;
    if (addGroupEl) addGroupEl.classList.toggle('hidden', mode !== 'rays');

    renderTheory();
    renderParamsUI();
    recomputeCriticals();
    syncTimeline();
    updateMonitor();
    draw();
  }

  /* ============================== 13. Canvas 直接拖拽交互 ============================== */
  function getCanvasPos(e) {
    var rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function hitTestHandle(pt) {
    var best = null;
    var bestD = Infinity;
    for (var i = 0; i < handles.length; i++) {
      var h = handles[i];
      var d = Math.hypot(pt.x - h.x, pt.y - h.y);
      if (d <= h.r && d < bestD) {
        bestD = d;
        best = h;
      }
    }
    return best;
  }

  function pointerMathDeg(pt) {
    var dx = pt.x - canvasSize.cx;
    var dy = canvasSize.cy - pt.y;
    return norm360(Math.atan2(dy, dx) / DEG);
  }

  function pointerClockDeg(pt) {
    var dx = pt.x - canvasSize.cx;
    var dy = canvasSize.cy - pt.y;
    return norm360(Math.atan2(dx, dy) / DEG);
  }

  function applyDrag(pt) {
    if (!drag.active) return;
    var id = drag.active.id;
    drag.snapX = pt.x;
    drag.snapY = pt.y;
    drag.snapText = '';

    if (state.mode === 'rays' && id.indexOf('item:') === 0) {
      var parts = id.split(':');
      var itemId = parts[1];
      var isOpp = parts[2] === 'opp';
      var sr = state.rays;
      var m = computeRays(state.t);
      var target = null;
      for (var k = 0; k < sr.items.length; k++) {
        if (sr.items[k].id === itemId) { target = sr.items[k]; break; }
      }
      if (!target) return;

      var raw = pointerMathDeg(pt);
      if (isOpp) raw = norm360(raw + 180);
      var extras = [];
      for (var j = 0; j < m.items.length; j++) {
        if (m.items[j].id === itemId) continue;
        extras.push(m.items[j].angle);
        if (m.items[j].kind === 'line') extras.push(norm360(m.items[j].angle + 180));
      }
      var sn = snapAngle(raw, extras, 4.5);
      if (sn.snapped) drag.snapText = sn.label;

      target.angle0 = norm360(sn.angle - target.omega * state.t);
      recomputeCriticals();
      renderParamsUI();
      updateMonitor();
      draw();

    } else if (state.mode === 'triangles') {
      var st = state.triangles;
      var rawT = pointerMathDeg(pt);
      var targetAlpha = id === 'tri-d' ? norm360(rawT - st.baseAngle - 90) : norm360(rawT - st.baseAngle);
      var snT = snapAngle(targetAlpha, [0, 90, 180, 270], 4.5);
      if (snT.snapped) drag.snapText = '磁吸 α=' + fmtDegShort(snT.angle);

      if (Math.abs(st.triW) > 1e-6) {
        /* 优先更新当前时间 t，若不在 [0, T] 内则调整初始角 */
        var candT = (snT.angle - st.tri0) / st.triW;
        if (candT >= 0 && candT <= st.T) {
          state.t = candT;
          syncTimeline();
        } else {
          st.tri0 = norm360(snT.angle - st.triW * state.t);
          recomputeCriticals();
          renderParamsUI();
        }
      } else {
        st.tri0 = snT.angle;
        renderParamsUI();
      }
      updateMonitor();
      draw();

    } else if (state.mode === 'bisector') {
      var sb = state.bisector;
      var rawB = pointerMathDeg(pt);
      if (id === 'bi-b') {
        var snB = snapAngle(rawB, [60, 90, 100, 120], 4.5);
        sb.aobDeg = clamp(snB.angle, 20, 160);
        if (snB.snapped) drag.snapText = '磁吸 ∠AOB=' + fmtDegShort(sb.aobDeg);
        recomputeCriticals();
        renderParamsUI();
      } else if (id === 'bi-c') {
        var snC = snapAngle(rawB, [0, sb.aobDeg / 2, sb.aobDeg, 180], 4.5);
        if (snC.snapped) drag.snapText = snC.label;
        sb.bi0 = norm360(snC.angle - sb.biW * state.t);
        recomputeCriticals();
        renderParamsUI();
      }
      updateMonitor();
      draw();

    } else if (state.mode === 'clock' && id === 'clock-m') {
      var ang = pointerClockDeg(pt);
      if (drag.lastClockAng === null) drag.lastClockAng = ang;
      var diff = signedDelta(drag.lastClockAng, ang);
      drag.lastClockAng = ang;

      var nextT = clamp(state.t + diff / 6, 0, state.clock.T);
      /* 靠近临界点时轻微磁吸 */
      for (var i = 0; i < critList.length; i++) {
        if (Math.abs(nextT - critList[i].t) < 0.45) {
          nextT = critList[i].t;
          drag.snapText = '磁吸 ' + critList[i].label;
          break;
        }
      }
      state.t = nextT;
      syncTimeline();
      updateMonitor();
      draw();
    }
  }

  canvas.addEventListener('pointerdown', function (e) {
    var pt = getCanvasPos(e);
    var hit = hitTestHandle(pt);
    if (!hit && state.mode === 'clock') {
      /* 钟面模式下点击表盘内任意非中心区域也可直接拖分针 */
      var dist = Math.hypot(pt.x - canvasSize.cx, pt.y - canvasSize.cy);
      if (dist > 20 && dist <= canvasSize.R + 12) {
        hit = { id: 'clock-m' };
      }
    }
    if (!hit) return;

    setPlaying(false);
    drag.active = hit;
    drag.lastClockAng = state.mode === 'clock' ? pointerClockDeg(pt) : null;
    canvas.classList.add('is-dragging');
    canvas.classList.remove('is-hover');
    if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
    applyDrag(pt);
  });

  canvas.addEventListener('pointermove', function (e) {
    var pt = getCanvasPos(e);
    if (drag.active) {
      applyDrag(pt);
      return;
    }
    var hit = hitTestHandle(pt);
    var changed = (hit && (!drag.hover || drag.hover.id !== hit.id)) || (!hit && drag.hover);
    drag.hover = hit;
    canvas.classList.toggle('is-hover', !!hit);
    if (changed) draw();
  });

  function endDrag(e) {
    if (!drag.active) return;
    drag.active = null;
    drag.snapText = '';
    drag.lastClockAng = null;
    canvas.classList.remove('is-dragging');
    if (e && canvas.releasePointerCapture && e.pointerId !== undefined) {
      try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
    }
    draw();
  }

  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', function () {
    if (!drag.active && drag.hover) {
      drag.hover = null;
      canvas.classList.remove('is-hover');
      draw();
    }
  });

  /* ============================== 14. 控件事件绑定 ============================== */
  tabsEl.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-mode]');
    if (!btn) return;
    switchMode(btn.dataset.mode);
  });

  playBtn.addEventListener('click', function () {
    setPlaying(!state.playing);
  });

  stepBackBtn.addEventListener('click', function () {
    var step = state.mode === 'clock' ? 1 : 0.5;
    jumpToTime(state.t - step);
  });

  stepFwdBtn.addEventListener('click', function () {
    var step = state.mode === 'clock' ? 1 : 0.5;
    jumpToTime(state.t + step);
  });

  resetBtn.addEventListener('click', function () {
    jumpToTime(0);
  });

  if (addRayBtn) {
    addRayBtn.addEventListener('click', function () {
      if (state.mode === 'rays') addRayOrLine('ray');
    });
  }
  if (addLineBtn) {
    addLineBtn.addEventListener('click', function () {
      if (state.mode === 'rays') addRayOrLine('line');
    });
  }

  speedEl.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-speed]');
    if (!btn) return;
    state.speed = parseFloat(btn.dataset.speed) || 1;
    var all = speedEl.querySelectorAll('button[data-speed]');
    for (var i = 0; i < all.length; i++) {
      var active = all[i] === btn;
      all[i].classList.toggle('is-active', active);
      all[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  });

  sliderEl.addEventListener('input', function () {
    setPlaying(false);
    state.t = clamp(parseFloat(sliderEl.value) || 0, 0, currentTMax());
    tlCurEl.textContent = fmtTime(state.t, state.mode === 'clock');
    updateMonitor();
    draw();
  });

  optArcs.addEventListener('change', function () {
    state.opts.arcs = optArcs.checked;
    draw();
  });
  optAux.addEventListener('change', function () {
    state.opts.aux = optAux.checked;
    draw();
  });
  optCrit.addEventListener('change', function () {
    state.opts.crit = optCrit.checked;
    renderCriticalUI();
  });
  optProtractor.addEventListener('change', function () {
    state.opts.protractor = optProtractor.checked;
    draw();
  });

  /* 空格键快捷播放/暂停 */
  window.addEventListener('keydown', function (e) {
    if (e.code !== 'Space') return;
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
    e.preventDefault();
    setPlaying(!state.playing);
  });

  /* 昼夜主题切换重绘 */
  window.addEventListener('szthemechange', draw);
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(draw).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });
  }

  /* HiDPI 自适应尺寸监听 */
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(resizeCanvas).observe(canvasWrap);
  } else {
    window.addEventListener('resize', resizeCanvas);
  }

  /* ============================== 15. 初始化 ============================== */
  switchMode('rays');
  resizeCanvas();
})();
