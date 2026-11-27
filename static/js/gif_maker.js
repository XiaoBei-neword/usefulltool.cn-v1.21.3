/* static/js/gif_maker.js — 动图制作器主逻辑。
   导入视频 → 侧栏上限随源视频 → 双柄截取轨 → worker 抽帧编码 → 导出 GIF。
   视频与编码全程留在浏览器，不上传、不占 AI 点数。 */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var drop = $("gm-drop"), input = $("gm-input"), video = $("gm-video");
  var track = $("gm-track"), win = $("gm-window"), hL = $("gm-handle-l"), hR = $("gm-handle-r");
  var playhead = $("gm-playhead");
  var durS = $("gm-dur"), scaleS = $("gm-scale"), fpsS = $("gm-fps"), nameI = $("gm-name");
  var makeB = $("gm-make"), cancelB = $("gm-cancel"), againB = $("gm-again"), replaceB = $("gm-replace");
  var MIN_D = 0.5, MAX_FRAMES = 900;

  var S = {
    url: null, name: "", dur: 0, w: 0, h: 0, srcFps: 30,
    start: 0, end: 0, scale: 50, fps: 12,
    busy: false, cancelled: false, worker: null, resultUrl: null, loaded: false
  };
  var canvas = document.createElement("canvas");
  var ctx = canvas.getContext("2d", { willReadFrequently: true });
  var progResolve = null;

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function fmtT(s) {
    var m = Math.floor(s / 60), r = s - m * 60;
    return m + ":" + (r < 10 ? "0" : "") + r.toFixed(1);
  }
  function fmtB(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }
  function showErr(box, msg) { box.textContent = msg; box.hidden = !msg; }
  function outDims() {
    var w = Math.max(2, Math.round(S.w * S.scale / 100 / 2) * 2);
    var h = Math.max(2, Math.round(S.h * S.scale / 100 / 2) * 2);
    return [w, h];
  }
  function frameCount() { return Math.max(1, Math.round((S.end - S.start) * S.fps)); }

  /* ── 导入 ─────────────────────────────────────────── */
  var VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv|avi|ogv|ogg)$/i;
  function handleFile(f) {
    if (!f) return;
    var maxMB = parseFloat(drop.dataset.maxMb) || 200;
    if (f.size > maxMB * 1048576) {
      showErr($("gm-import-error"), "视频超过 " + maxMB + " MB 上限（当前 " + fmtB(f.size) + "），请先压缩或裁短再导入");
      return;
    }
    if (!(f.type || "").startsWith("video/") && !VIDEO_EXT.test(f.name)) {
      showErr($("gm-import-error"), "这不像视频文件：" + f.name + "。支持 mp4 / webm / mov 等浏览器能播放的格式");
      return;
    }
    showErr($("gm-import-error"), "");
    if (S.url) URL.revokeObjectURL(S.url);
    clearResult();
    S.url = URL.createObjectURL(f);
    S.name = f.name.replace(/\.[^.]+$/, "") || "my";
    S.size = f.size;
    S.loaded = false;
    video.src = S.url;
    video.load();
  }

  video.addEventListener("loadedmetadata", function () {
    if (!isFinite(video.duration) || video.duration <= 0 || !video.videoWidth) {
      showErr($("gm-import-error"), "读不到这个视频的时长或画面，换个 mp4 / webm 试试");
      return;
    }
    S.dur = video.duration; S.w = video.videoWidth; S.h = video.videoHeight;
    S.loaded = true;
    S.start = 0; S.end = Math.min(5, S.dur);
    if (S.dur < MIN_D) {
      showErr($("gm-import-error"), "视频不足 0.5 秒，做不了动图");
      S.loaded = false;
      return;
    }
    durS.max = S.dur.toFixed(1);
    $("gm-dur-max").textContent = S.dur.toFixed(1) + "s（源时长）";
    $("gm-ruler-1").textContent = fmtT(S.dur);
    nameI.value = S.name.slice(0, 70) + ".gif";
    buildTicks();
    renderMeta();
    renderTrim();
    $("gm-import").hidden = true;
    $("gm-stage").hidden = false;
    lockSettings(false);
    detectFps().then(function (f) {
      S.srcFps = f;
      fpsS.max = String(f);
      $("gm-fps-max").textContent = f + " fps（源帧率）";
      S.fps = Math.min(12, f);
      fpsS.value = String(S.fps);
      renderMeta();
      updateSummary();
    });
  });
  video.addEventListener("error", function () {
    if (!S.url) return;
    showErr($("gm-import-error"), "浏览器解不了这个视频的编码（常见于 mkv / H.265）。转成 mp4(H.264) 或 webm 再导入");
    $("gm-import").hidden = false;
  });

  function renderMeta() {
    var box = $("gm-meta");
    box.textContent = "";
    var chips = [
      ["文件", S.name],
      ["大小", fmtB(S.size || 0)],
      ["时长", fmtT(S.dur)],
      ["源尺寸", S.w + "×" + S.h],
      ["源帧率", "≈" + S.srcFps + " fps"]
    ];
    chips.forEach(function (c) {
      var s = document.createElement("span");
      s.className = "gm-chip";
      var b = document.createElement("b");
      b.textContent = c[0] + " ";
      s.appendChild(b);
      s.appendChild(document.createTextNode(c[1]));
      s.title = c[0] + " " + c[1];
      box.appendChild(s);
    });
  }

  function buildTicks() {
    var t = $("gm-ticks");
    t.textContent = "";
    for (var i = 1; i < 10; i++) {
      var el = document.createElement("i");
      el.style.left = (i * 10) + "%";
      t.appendChild(el);
    }
  }

  /* 源帧率探测：静音播一小段，用 rVFC 的 mediaTime 间隔取中位数 */
  function detectFps() {
    return new Promise(function (res) {
      if (!("requestVideoFrameCallback" in HTMLVideoElement.prototype)) return res(30);
      var times = [], done = false, wasMuted = video.muted;
      video.muted = true;
      function finish() {
        if (done) return;
        done = true;
        video.pause();
        video.currentTime = 0;
        video.muted = wasMuted;
        var d = [];
        for (var i = 1; i < times.length; i++) {
          var x = times[i] - times[i - 1];
          if (x > 0.001) d.push(x);
        }
        if (!d.length) return res(30);
        d.sort(function (a, b) { return a - b; });
        var med = d[Math.floor(d.length / 2)];
        res(clamp(Math.round(1 / med) || 30, 1, 60));
      }
      function cb(now, meta) {
        times.push(meta.mediaTime);
        if (times.length < 14 && !done) video.requestVideoFrameCallback(cb);
        else finish();
      }
      video.requestVideoFrameCallback(cb);
      video.play().catch(finish);
      setTimeout(finish, 1500);
    });
  }

  /* ── 截取轨 ───────────────────────────────────────── */
  function setWindow(a, b) {
    a = clamp(a, 0, S.dur - MIN_D);
    b = clamp(b, a + MIN_D, S.dur);
    S.start = a; S.end = b;
    renderTrim();
  }
  function setDuration(d) {
    d = clamp(d, MIN_D, S.dur);
    var a = S.start, b = a + d;
    if (b > S.dur) { b = S.dur; a = b - d; }
    setWindow(a, b);
  }
  function renderTrim() {
    var total = S.dur || 1;
    win.style.left = (S.start / total * 100) + "%";
    win.style.width = ((S.end - S.start) / total * 100) + "%";
    $("gm-trim-read").textContent = fmtT(S.start) + " – " + fmtT(S.end) + "（" + (S.end - S.start).toFixed(1) + "s）";
    var aria = function (el, v) {
      el.setAttribute("aria-valuemax", S.dur.toFixed(1));
      el.setAttribute("aria-valuenow", v.toFixed(1));
      el.setAttribute("aria-valuetext", fmtT(v));
    };
    aria(win, S.start); aria(hL, S.start); aria(hR, S.end);
    durS.value = (S.end - S.start).toFixed(1);
    $("gm-dur-out").textContent = (S.end - S.start).toFixed(1) + " s";
    updateSummary();
  }

  track.addEventListener("pointerdown", function (e) {
    if (!S.loaded || S.busy) return;
    e.preventDefault();
    var rect = track.getBoundingClientRect();
    var toT = function (x) { return clamp((x - rect.left) / rect.width, 0, 1) * S.dur; };
    var mode = e.target === hL ? "l" : e.target === hR ? "r" : win.contains(e.target) ? "move" : "jump";
    var anchor = toT(e.clientX), s0 = S.start, e0 = S.end;
    if (mode === "jump") {
      var d0 = e0 - s0, c = toT(e.clientX);
      setWindow(c - d0 / 2, c + d0 / 2);
      anchor = toT(e.clientX); s0 = S.start; e0 = S.end;
      mode = "move";
    }
    track.setPointerCapture(e.pointerId);
    function mv(ev) {
      var cur = toT(ev.clientX);
      if (mode === "l") { setWindow(Math.min(cur, S.end - MIN_D), S.end); video.currentTime = S.start; }
      else if (mode === "r") { setWindow(S.start, Math.max(cur, S.start + MIN_D)); video.currentTime = Math.min(S.end, S.dur - 0.05); }
      else { var d = e0 - s0; var ns = clamp(s0 + (cur - anchor), 0, S.dur - d); setWindow(ns, ns + d); video.currentTime = S.start; }
    }
    function up() {
      track.removeEventListener("pointermove", mv);
      track.removeEventListener("pointerup", up);
      track.removeEventListener("pointercancel", up);
    }
    track.addEventListener("pointermove", mv);
    track.addEventListener("pointerup", up);
    track.addEventListener("pointercancel", up);
  });

  function nudge(el, delta) {
    if (!S.loaded || S.busy) return;
    if (el === hL) setWindow(S.start + delta, S.end);
    else if (el === hR) setWindow(S.start, S.end + delta);
    else { var d = S.end - S.start; setWindow(S.start + delta, S.start + delta + d); }
  }
  [[win, 0], [hL, 1], [hR, 2]].forEach(function (pair) {
    pair[0].addEventListener("keydown", function (e) {
      var step = e.shiftKey ? 1 : 0.1;
      if (e.key === "ArrowLeft") { e.preventDefault(); nudge(pair[0], -step); }
      else if (e.key === "ArrowRight") { e.preventDefault(); nudge(pair[0], step); }
    });
  });

  /* ── 侧栏 ─────────────────────────────────────────── */
  durS.addEventListener("input", function () { setDuration(parseFloat(durS.value)); });
  scaleS.addEventListener("input", function () {
    S.scale = parseInt(scaleS.value, 10);
    var d = outDims();
    $("gm-scale-out").textContent = S.scale + "% · " + d[0] + "×" + d[1];
    updateSummary();
  });
  fpsS.addEventListener("input", function () {
    S.fps = parseInt(fpsS.value, 10);
    $("gm-fps-out").textContent = S.fps + " fps";
    updateSummary();
  });

  function updateSummary() {
    if (!S.loaded) return;
    var d = outDims(), n = frameCount();
    $("gm-sum-dim").textContent = d[0] + "×" + d[1];
    $("gm-sum-frames").textContent = n + " 帧";
    $("gm-scale-out").textContent = S.scale + "% · " + d[0] + "×" + d[1];
    $("gm-fps-out").textContent = S.fps + " fps";
    var over = n > MAX_FRAMES;
    showErr($("gm-warn"), over ? "总帧数 " + n + " 超过 " + MAX_FRAMES + " 的安全上限：请缩短时长或降低帧率，否则浏览器会内存吃紧" : "");
    makeB.disabled = over || S.busy;
  }

  function lockSettings(dis) {
    var off = dis || !S.loaded;
    [durS, scaleS, fpsS, nameI].forEach(function (el) { el.disabled = off; });
    ["gm-field-dur", "gm-field-scale", "gm-field-fps"].forEach(function (id) {
      $(id).classList.toggle("is-off", off);
    });
    replaceB.disabled = dis;
    $("gm-side-note").textContent = S.loaded
      ? (dis ? "制作中，参数已锁定" : "上限按源视频给出，只能往下调")
      : "先导入视频，上限会按源视频自动给出";
    if (!off) updateSummary();
    else makeB.disabled = true;
  }

  /* ── 制作 ─────────────────────────────────────────── */
  function setProgress(p, text) {
    $("gm-bar").style.width = clamp(p, 0, 100).toFixed(1) + "%";
    $("gm-bar-wrap").setAttribute("aria-valuenow", Math.round(p));
    $("gm-progress-text").textContent = text;
  }
  function seekTo(t) {
    return new Promise(function (res) {
      var done = false;
      function paint() {
        return new Promise(function (r) {
          var fired = false;
          var ok = function () { if (!fired) { fired = true; r(); } };
          if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(ok);
          setTimeout(ok, 150);
          requestAnimationFrame(function () { requestAnimationFrame(ok); });
        });
      }
      function fin() {
        if (done) return;
        done = true;
        video.removeEventListener("seeked", fin);
        paint().then(res);
      }
      video.addEventListener("seeked", fin);
      if (Math.abs(video.currentTime - t) < 0.002) fin();
      else video.currentTime = t;
      setTimeout(fin, 3000);
    });
  }
  function cleanupWorker() {
    if (S.worker) { S.worker.terminate(); S.worker = null; }
    progResolve = null;
  }
  function endBusy() {
    S.busy = false;
    $("gm-progress").hidden = true;
    lockSettings(false);
  }

  makeB.addEventListener("click", function () {
    if (S.busy || !S.loaded) return;
    var n = frameCount();
    if (n > MAX_FRAMES) { updateSummary(); return; }
    var d = outDims();
    canvas.width = d[0]; canvas.height = d[1];
    S.busy = true; S.cancelled = false;
    clearResult();
    lockSettings(true);
    $("gm-progress").hidden = false;
    setProgress(0, "准备编码器…");
    showErr($("gm-error"), "");
    video.pause();

    var worker = new Worker("/static/js/gif_worker.js");
    S.worker = worker;
    worker.onmessage = function (e) {
      var m = e.data;
      if (m.type === "progress") {
        setProgress(m.done / m.total * 100, "编码第 " + m.done + " / " + m.total + " 帧");
        if (progResolve) { var r = progResolve; progResolve = null; r(); }
      } else if (m.type === "done") {
        finishGif(new Blob([m.data], { type: "image/gif" }), d, n);
      } else if (m.type === "error") {
        fail("编码失败：" + m.message);
      }
    };
    worker.onerror = function (e) { fail("编码器启动失败：" + (e.message || "未知错误")); };
    worker.postMessage({ type: "init", width: d[0], height: d[1], fps: S.fps });

    (async function () {
      try {
        for (var i = 0; i < n; i++) {
          if (S.cancelled) return;
          var t = Math.min(S.start + i / S.fps, S.end - 0.001);
          await seekTo(t);
          if (S.cancelled) return;
          ctx.drawImage(video, 0, 0, d[0], d[1]);
          var img = ctx.getImageData(0, 0, d[0], d[1]);
          var buf = img.data.buffer;
          var waited = new Promise(function (r) { progResolve = r; });
          worker.postMessage({ type: "frame", i: i + 1, total: n, data: buf }, [buf]);
          await waited;
          setProgress((i + 1) / n * 100, "抽帧 " + (i + 1) + " / " + n);
        }
        if (S.cancelled) return;
        setProgress(100, "封装 GIF…");
        worker.postMessage({ type: "finish" });
      } catch (err) {
        fail("抽帧失败：" + (err && err.message || err));
      }
    })();
  });

  function finishGif(blob, d, n) {
    cleanupWorker();
    if (S.resultUrl) URL.revokeObjectURL(S.resultUrl);
    S.resultUrl = URL.createObjectURL(blob);
    $("gm-res-img").src = S.resultUrl;
    var dl = $("gm-res-download");
    dl.href = S.resultUrl;
    dl.download = safeName(nameI.value);
    $("gm-res-size").textContent = fmtB(blob.size);
    $("gm-res-meta").textContent = d[0] + "×" + d[1] + " · " + n + " 帧 · " + S.fps + " fps · " +
      (S.end - S.start).toFixed(1) + " 秒 · 无限循环";
    $("gm-result").hidden = false;
    endBusy();
    $("gm-result").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  function fail(msg) {
    cleanupWorker();
    endBusy();
    showErr($("gm-error"), msg);
  }
  cancelB.addEventListener("click", function () {
    S.cancelled = true;
    cleanupWorker();
    endBusy();
    showErr($("gm-error"), "已取消制作，参数还在，可以调整后重试");
  });
  function safeName(v) {
    v = (v || "").trim().replace(/[\\/:*?"<>|]/g, "").slice(0, 80);
    if (!v) v = "my.gif";
    if (!/\.gif$/i.test(v)) v += ".gif";
    return v;
  }
  function clearResult() {
    if (S.resultUrl) { URL.revokeObjectURL(S.resultUrl); S.resultUrl = null; }
    $("gm-result").hidden = true;
  }
  againB.addEventListener("click", function () {
    clearResult();
    $("gm-side").scrollIntoView({ behavior: "smooth", block: "nearest" });
    durS.focus();
  });

  /* ── 拖放 / 选择 / 播放头 ─────────────────────────── */
  drop.addEventListener("click", function () { input.click(); });
  drop.addEventListener("keydown", function (e) {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); }
  });
  $("gm-pick").addEventListener("click", function (e) { e.stopPropagation(); input.click(); });
  replaceB.addEventListener("click", function () { input.click(); });
  input.addEventListener("change", function () {
    handleFile(input.files && input.files[0]);
    input.value = "";
  });
  ["dragenter", "dragover"].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("is-over"); });
  });
  ["dragleave", "drop"].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("is-over"); });
  });
  drop.addEventListener("drop", function (e) {
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    handleFile(f);
  });
  document.addEventListener("dragover", function (e) { e.preventDefault(); });
  document.addEventListener("drop", function (e) { e.preventDefault(); });

  (function tick() {
    if (S.dur) playhead.style.left = (clamp(video.currentTime / S.dur, 0, 1) * 100) + "%";
    requestAnimationFrame(tick);
  })();

  lockSettings(true);
})();
