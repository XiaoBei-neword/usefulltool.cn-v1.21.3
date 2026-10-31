/* static/js/point24.js — 24点计算器：纯前端穷举求解，不调模型、不占点数。
   算法两条硬要求：① 全程 BigInt 分数，杜绝浮点误差（0.1+0.2 那类）；
   ② 解法去重按"等价类"——交换顺序、多余括号、×1/÷1/+0/-0 视为同一种写法。 */

// >>> SOLVER START
function gcd(a, b) {
  if (a < 0n) a = -a;
  if (b < 0n) b = -b;
  while (b) { const t = a % b; a = b; b = t; }
  return a || 1n;
}
function frac(n, d) {
  if (d < 0n) { n = -n; d = -d; }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}
function fAdd(a, b) { return frac(a.n * b.d + b.n * a.d, a.d * b.d); }
function fSub(a, b) { return frac(a.n * b.d - b.n * a.d, a.d * b.d); }
function fMul(a, b) { return frac(a.n * b.n, a.d * b.d); }
function fDiv(a, b) { return b.n === 0n ? null : frac(a.n * b.d, a.d * b.n); }

const F24 = frac(24n, 1n);
const fKey = (f) => f.n + "/" + f.d;

// 解析用户输入：允许整数与小数，拒绝科学计数法和非数字
function parseNumber(text) {
  const s = String(text).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const neg = s.startsWith("-");
  const body = neg ? s.slice(1) : s;
  const [ip, fp = ""] = body.split(".");
  const digits = (ip + fp).replace(/^0+(?=\d)/, "");
  const n = BigInt(digits || "0") * (neg ? -1n : 1n);
  return frac(n, 10n ** BigInt(fp.length));
}

// 把 "(a+(b×c))" 最外层括号去掉
function stripOuter(s) {
  if (s[0] !== "(" || s[s.length - 1] !== ")") return s;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") {
      depth--;
      if (depth === 0 && i !== s.length - 1) return s;
    }
  }
  return s.slice(1, -1);
}

// 结构等价：把加/乘的连加连乘压平成无序清单，顺手化掉 ×1 ÷1 +0 -0。
// 这样 (1+2)+3 与 (1+3)+2、(2×3)÷1 与 2×3 都归成同一类——它们只是写法不同。
function canonTree(t) {
  if (t.lit !== undefined) return { op: "n", lit: t.lit };
  if (t.op === "+" || t.op === "×") {
    // 先递归化简，再按"化简后的运算符"压平，这样 (2×3)÷1 化简出的 ×
    // 也能并进外面的连乘链
    const parts = [];
    for (const side of [t.L, t.R]) {
      const c = canonTree(side);
      if (c.op === t.op) parts.push(...c.parts);
      else parts.push(c);
    }
    const idLit = t.op === "+" ? "0" : "1";
    const kept = parts.filter((p) => !(p.op === "n" && p.lit === idLit));
    if (kept.length === 0) return { op: "n", lit: idLit };
    if (t.op === "×" && kept.some((p) => p.op === "n" && p.lit === "0")) return { op: "n", lit: "0" };
    return { op: t.op, parts: kept };
  }
  const L = canonTree(t.L);
  const R = canonTree(t.R);
  if (t.op === "-" && R.op === "n" && R.lit === "0") return L;      // x-0 = x
  if (t.op === "÷") {
    if (R.op === "n" && R.lit === "1") return L;                    // x÷1 = x
    if (L.op === "n" && L.lit === "0") return { op: "n", lit: "0" }; // 0÷x = 0
  }
  return { op: t.op, L, R };
}

function canonKey(t) {
  function str(x) {
    if (x.op === "n") return "n" + x.lit;
    if (x.parts) return x.op + "[" + x.parts.map(str).sort().join(",") + "]";
    return x.op + "(" + str(x.L) + "," + str(x.R) + ")";
  }
  return str(canonTree(t));
}

/**
 * values: [{n: BigInt, d: BigInt, lit: string}] —— lit 是界面上显示的原样数字
 * 返回去重后的算式字符串数组（已去掉最外层括号）
 */
function solve24(values) {
  // 不做记忆化：表达式字符串也是结果的一部分，按"数值集合"缓存会把
  // (1+3) 这类中间式错当成字面量 4；四个数规模很小，直接穷举即可。
  function rec(list) {
    const out = new Map(); // valueKey -> Map(结构指纹 -> 算式)
    if (list.length === 1) {
      out.set(fKey(list[0].v), new Map([[canonKey(list[0].t), list[0].s]]));
      return out;
    }

    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const rest = list.filter((_, k) => k !== i && k !== j);

        const combos = [];
        // 加、乘满足交换律：把两个算式按字符串排序，避免 a+b / b+a 重复
        const [p, q] = a.s <= b.s ? [a, b] : [b, a];
        combos.push({ v: fAdd(a.v, b.v), s: "(" + p.s + "+" + q.s + ")", t: { op: "+", L: p.t, R: q.t } });
        combos.push({ v: fSub(a.v, b.v), s: "(" + a.s + "-" + b.s + ")", t: { op: "-", L: a.t, R: b.t } });
        combos.push({ v: fSub(b.v, a.v), s: "(" + b.s + "-" + a.s + ")", t: { op: "-", L: b.t, R: a.t } });
        combos.push({ v: fMul(a.v, b.v), s: "(" + p.s + "×" + q.s + ")", t: { op: "×", L: p.t, R: q.t } });
        const dv = fDiv(a.v, b.v);
        if (dv) combos.push({ v: dv, s: "(" + a.s + "÷" + b.s + ")", t: { op: "÷", L: a.t, R: b.t } });
        const dv2 = fDiv(b.v, a.v);
        if (dv2) combos.push({ v: dv2, s: "(" + b.s + "÷" + a.s + ")", t: { op: "÷", L: b.t, R: a.t } });

        for (const c of combos) {
          const sub = rec(rest.concat([c]));
          for (const [vk, m] of sub) {
            let bucket = out.get(vk);
            if (!bucket) { bucket = new Map(); out.set(vk, bucket); }
            for (const [k, s] of m) {
              const seen = bucket.get(k);
              // 同一指纹保留最短、再按字典序最小的那种写法
              if (seen === undefined || s.length < seen.length || (s.length === seen.length && s < seen)) {
                bucket.set(k, s);
              }
            }
          }
        }
      }
    }

    return out;
  }

  const start = values.map((v) => ({ v, t: { lit: v.lit }, s: v.lit }));
  const found = rec(start).get(fKey(F24));
  if (!found) return [];
  return Array.from(found.values(), stripOuter).sort((x, y) => x.length - y.length || x.localeCompare(y));
}
// <<< SOLVER END

(function () {
  const inputs = [0, 1, 2, 3].map((i) => document.getElementById("p24-n" + i));
  const btn = document.getElementById("p24-calc");
  const msg = document.getElementById("p24-msg");
  const card = document.getElementById("p24-result");
  const count = document.getElementById("p24-count");
  const list = document.getElementById("p24-sols");
  if (!btn || inputs.some((el) => !el)) return;

  function showError(text) {
    msg.textContent = text;
    msg.hidden = false;
    card.hidden = true;
  }

  function render(items) {
    msg.hidden = true;
    count.textContent = "共 " + items.length + " 种解法（交换顺序、多余括号这类只是写法不同，已算同一种）";
    list.textContent = "";
    for (const s of items) {
      const li = document.createElement("li");
      const code = document.createElement("code");
      code.textContent = s;
      const eq = document.createElement("span");
      eq.className = "p24-eq";
      eq.textContent = " = 24";
      li.append(code, eq);
      list.appendChild(li);
    }
    card.hidden = false;
  }

  function renderNone() {
    msg.hidden = true;
    count.textContent = "无解";
    list.textContent = "";
    const li = document.createElement("li");
    li.className = "p24-none";
    li.textContent = "这四个数无论怎么加减乘除都凑不出 24。";
    list.appendChild(li);
    card.hidden = false;
  }

  function calculate() {
    const raw = inputs.map((el) => el.value);
    if (raw.some((s) => s.trim() === "")) { showError("请把四个数字都填上。"); return; }
    const values = [];
    for (let i = 0; i < 4; i++) {
      const f = parseNumber(raw[i]);
      if (!f) { showError("「" + raw[i] + "」不是有效数字，只能是整数或小数。"); return; }
      values.push({ n: f.n, d: f.d, lit: raw[i].trim() });
    }
    btn.disabled = true;
    let items;
    try {
      items = solve24(values);
    } catch (e) {
      showError("计算出错：" + e.message);
      btn.disabled = false;
      return;
    }
    btn.disabled = false;
    if (items.length === 0) renderNone();
    else render(items);
  }

  btn.addEventListener("click", calculate);
  inputs.forEach((el) => {
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); calculate(); }
    });
  });
})();
