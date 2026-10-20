/* static/js/date-tools.js — 日期换算：全部按 UTC 零点算，避开时区/夏令时把天数算错一天的坑 */
(function () {
  'use strict';

  var DAY = 86400000;
  var WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  var ZODIAC = ['鼠', '牛', '虎', '兔', '龙', '蛇', '马', '羊', '猴', '鸡', '狗', '猪'];
  // 星座边界：每月「起始日」与星座名成对出现，取最后一个 <= 当前日的即可
  var ZODIAC_SIGN = [
    [1, 20, '水瓶座'], [2, 19, '双鱼座'], [3, 21, '白羊座'], [4, 20, '金牛座'],
    [5, 21, '双子座'], [6, 21, '巨蟹座'], [7, 23, '狮子座'], [8, 23, '处女座'],
    [9, 23, '天秤座'], [10, 23, '天蝎座'], [11, 22, '射手座'], [12, 22, '摩羯座']
  ];

  function $(id) { return document.getElementById(id); }

  function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }

  function daysInMonth(y, m) {
    return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  }

  /** 'YYYY-MM-DD' → {y,m,d,t} ；非法或不存在（如 2/30）返回 null */
  function parse(s) {
    var mt = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!mt) return null;
    var y = +mt[1], mo = +mt[2], d = +mt[3];
    if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
    return { y: y, m: mo, d: d, t: Date.UTC(y, mo - 1, d) };
  }

  function fmt(o) {
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return o.y + '-' + p(o.m) + '-' + p(o.d);
  }

  function fmtCn(o) { return o.y + '年' + o.m + '月' + o.d + '日'; }

  function fromUTC(ms) {
    var t = new Date(ms);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), t: ms };
  }

  /** 日期加减：月/年按「同号对齐，月末则落到该月最后一天」处理 */
  function shift(o, amount, unit) {
    if (unit === 'day') return fromUTC(o.t + amount * DAY);
    if (unit === 'week') return fromUTC(o.t + amount * 7 * DAY);
    var m = o.m - 1 + (unit === 'month' ? amount : amount * 12);
    var y = o.y + Math.floor(m / 12);
    var mi = ((m % 12) + 12) % 12 + 1;
    var d = Math.min(o.d, daysInMonth(y, mi));
    return { y: y, m: mi, d: d, t: Date.UTC(y, mi - 1, d) };
  }

  /**
   * 日历意义的年月日差（b − a，要求 b ≥ a）。
   * 先估整年、再估整月、余下摊成天，且与 shift() 用同一套月末对齐规则，
   * 保证「a 加 y 年 m 月 d 天」一定能回到 b（1/31 → 3/1 这类跨月末日才不出错）。
   */
  function diffYMD(a, b) {
    var y = b.y - a.y;
    if (shift(a, y, 'year').t > b.t) y -= 1;
    var ay = shift(a, y, 'year');
    var m = (b.y - ay.y) * 12 + (b.m - ay.m);
    if (shift(ay, m, 'month').t > b.t) m -= 1;
    var am = shift(ay, m, 'month');
    return { y: y, m: m, d: Math.round((b.t - am.t) / DAY) };
  }

  function zodiac(y) { return ZODIAC[(y - 4) % 12 >= 0 ? (y - 4) % 12 : (y - 4) % 12 + 12]; }

  function sign(o) {
    var name = '摩羯座';
    for (var i = 0; i < ZODIAC_SIGN.length; i++) {
      var z = ZODIAC_SIGN[i];
      if (o.m > z[0] || (o.m === z[0] && o.d >= z[1])) name = z[2];
    }
    return name;
  }

  function gapDays(a, b, inclusive) {
    return Math.round((b.t - a.t) / DAY) + (inclusive ? 1 : 0);
  }

  /** 区间内工作日 / 周末计数：整周摊平后只逐日处理余数 */
  function countDays(a, b, inclusive) {
    var total = gapDays(a, b, inclusive);
    if (total <= 0) return { total: 0, work: 0, rest: 0 };
    var weeks = Math.floor(total / 7), rem = total % 7;
    var sat = weeks, sun = weeks, wd = new Date(a.t).getUTCDay();
    for (var i = 0; i < rem; i++) {
      var c = (wd + i) % 7;
      if (c === 6) sat += 1; else if (c === 0) sun += 1;
    }
    return { total: total, work: total - sat - sun, rest: sat + sun };
  }

  /** [1, y] 内的闰年个数；用它做 O(1) 区间计数，避免跨年跨度大时逐年循环 */
  function leapUpTo(y) {
    return Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400);
  }

  function leapBetween(a, b) {
    return leapUpTo(b.y) - leapUpTo(a.y - 1);
  }

  function showErr(el, msg) {
    el.hidden = !msg;
    el.textContent = msg || '';
    return !!msg;
  }

  // ---------- ① 日期间隔 ----------
  function clearGap() {
    ['g-days', 'g-ymd', 'g-weeks', 'g-months', 'g-work', 'g-rest', 'g-hours', 'g-leap']
      .forEach(function (id) { $(id).textContent = '—'; });
    $('dt-gap-note').textContent = '';
  }

  function calcGap() {
    var out = $('dt-gap-out');
    var a = parse($('dt-from').value), b = parse($('dt-to').value);
    var inc = $('dt-inclusive').checked;
    if (showErr($('dt-gap-err'), (!a || !b) ? '请把两个日期都选完整（格式 YYYY-MM-DD）。' : '')) {
      out.classList.add('is-empty');
      clearGap();   // 输入失效时清掉旧结果，否则错误提示旁边还挂着上一次的数字
      return;
    }
    out.classList.remove('is-empty');
    var swapped = false;
    if (a.t > b.t) { var t = a; a = b; b = t; swapped = true; }

    var days = gapDays(a, b, inc);
    var ymd = diffYMD(a, b);
    var cnt = countDays(a, b, inc);
    var months = ymd.y * 12 + ymd.m + (ymd.d / daysInMonth(b.y, b.m));

    out.classList.remove('is-empty');
    $('g-days').textContent = days.toLocaleString();
    $('g-ymd').textContent = (ymd.y ? ymd.y + ' 年 ' : '') + (ymd.m ? ymd.m + ' 个月 ' : '') + ymd.d + ' 天';
    $('g-weeks').textContent = Math.floor(days / 7) + ' 周 ' + (days % 7) + ' 天';
    $('g-months').textContent = months.toFixed(1) + ' 个月';
    $('g-work').textContent = cnt.work.toLocaleString();
    $('g-rest').textContent = cnt.rest.toLocaleString();
    $('g-hours').textContent = (days * 24).toLocaleString();
    $('g-leap').textContent = leapBetween(a, b) + ' 个';

    var parts = [];
    parts.push(fmtCn(a) + '（' + WD[new Date(a.t).getUTCDay()] + '） 至 '
      + fmtCn(b) + '（' + WD[new Date(b.t).getUTCDay()] + '）');
    if (swapped) parts.push('你填的起始晚于结束，已自动对调');
    parts.push(inc ? '计数含首尾两天' : '计数不含起始当天');
    $('dt-gap-note').textContent = parts.join('　·　');
  }

  // ---------- ② 日期推算 ----------
  function calcShift() {
    var out = $('dt-shift-err');
    var base = parse($('dt-base').value);
    var n = parseInt($('dt-amount').value, 10);
    var dir = parseInt($('dt-dir').value, 10);
    var unit = $('dt-unit').value;

    if (showErr(out, !base ? '请先选一个基准日期。'
      : (!isFinite(n) ? '请填写一个整数数值。' : ''))) {
      $('s-date').textContent = '—'; $('s-week').textContent = '—';
      $('s-days').textContent = '—'; $('s-zodiac').textContent = '—';
      $('dt-shift-note').textContent = '';
      return;
    }

    var target = shift(base, dir * Math.abs(n), unit);
    $('s-date').textContent = fmtCn(target);
    $('s-week').textContent = WD[new Date(target.t).getUTCDay()];
    $('s-days').textContent = Math.abs(Math.round((target.t - base.t) / DAY)).toLocaleString() + ' 天';
    $('s-zodiac').textContent = zodiac(target.y) + ' · ' + sign(target);
    $('dt-shift-note').textContent = fmtCn(base) + ' ' + (dir > 0 ? '往后' : '往前') + ' '
      + Math.abs(n) + ' ' + { day: '天', week: '周', month: '个月', year: '年' }[unit]
      + ' → ' + fmt(target) + '（' + WD[new Date(target.t).getUTCDay()] + '）';
  }

  // ---------- ③ 距今 ----------
  function calcToday() {
    var now = new Date();
    var today = { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate(),
      t: Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) };
    $('dt-today').textContent = fmtCn(today) + ' ' + WD[new Date(today.t).getUTCDay()];

    var tgt = parse($('dt-target').value);
    if (!tgt) {
      ['t-days', 't-ymd', 't-next'].forEach(function (id) { $(id).textContent = '—'; });
      $('t-cap').textContent = '相差天数';
      $('t-pct').textContent = '—';
      return;
    }
    var diff = Math.round((tgt.t - today.t) / DAY);
    $('t-cap').textContent = diff > 0 ? '还剩天数' : diff < 0 ? '已经过了' : '就是今天';
    $('t-days').textContent = diff === 0 ? '0 天'
      : Math.abs(diff).toLocaleString() + ' 天' + (diff > 0 ? '（未来）' : '（过去）');

    var near = tgt.t >= today.t ? today : tgt, far = tgt.t >= today.t ? tgt : today;
    var ymd = diffYMD(near, far);
    $('t-ymd').textContent = diff === 0 ? '—'
      : (ymd.y ? ymd.y + ' 年 ' : '') + (ymd.m ? ymd.m + ' 个月 ' : '') + ymd.d + ' 天';

    // 下一次同期：今年没过用今年，已过用明年（2/29 平年退到 3/1）
    var ny = today.t <= Date.UTC(today.y, tgt.m - 1, tgt.d) ? today.y : today.y + 1;
    var nd = Math.min(tgt.d, daysInMonth(ny, tgt.m));
    var next = { y: ny, m: tgt.m, d: nd, t: Date.UTC(ny, tgt.m - 1, nd) };
    var ndays = Math.round((next.t - today.t) / DAY);
    $('t-next').textContent = fmtCn(next) + '（' + ndays + ' 天后）';

    var jan1 = Date.UTC(today.y, 0, 1), jan1n = Date.UTC(today.y + 1, 0, 1);
    var pct = ((today.t - jan1) / (jan1n - jan1) * 100).toFixed(1);
    $('t-pct').textContent = pct + '%';
  }

  function todayStr() {
    var n = new Date();
    function p(x) { return (x < 10 ? '0' : '') + x; }
    return n.getFullYear() + '-' + p(n.getMonth() + 1) + '-' + p(n.getDate());
  }

  function plusDaysStr(days) {
    var n = new Date();
    return fmt(fromUTC(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate() + days)));
  }

  // ---------- 初始化 ----------
  var t = todayStr();
  $('dt-from').value = t;
  $('dt-to').value = plusDaysStr(30);
  $('dt-base').value = t;
  $('dt-target').value = plusDaysStr(100);

  ['dt-from', 'dt-to', 'dt-inclusive'].forEach(function (id) {
    $(id).addEventListener('change', calcGap);
  });
  ['dt-base', 'dt-amount', 'dt-dir', 'dt-unit'].forEach(function (id) {
    $(id).addEventListener('change', calcShift);
    $(id).addEventListener('input', calcShift);
  });
  $('dt-target').addEventListener('change', calcToday);
  $('dt-target').addEventListener('input', calcToday);

  calcGap();
  calcShift();
  calcToday();
})();
