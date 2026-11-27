/* static/js/gif_worker.js — GIF 编码 worker（classic）。
   gifenc 的 dist 是 CJS：先挂一个 exports 容器再 importScripts，取导出函数。
   主线程只负责抽帧并 transfer RGBA 缓冲，量化/调色板/LZW 全在这里，不卡 UI。 */
/* global importScripts, self */
self.exports = {};
importScripts(new URL("vendor/gifenc.js", self.location).href);
var G = self.exports;

var enc = null;
var W = 0, H = 0, delay = 100, first = true;

self.onmessage = function (e) {
  var m = e.data;
  try {
    if (m.type === "init") {
      W = m.width; H = m.height;
      delay = Math.max(2, Math.round(100 / m.fps)) * 10; // GIF 延时以 1/100s 为单位
      enc = G.GIFEncoder();
      first = true;
      self.postMessage({ type: "ready" });
    } else if (m.type === "frame") {
      var rgba = new Uint8Array(m.data);
      var palette = G.quantize(rgba, 256, { format: "rgb565" });
      var index = G.applyPalette(rgba, palette, "rgb565");
      var opts = { palette: palette, delay: delay };
      if (first) { opts.repeat = 0; first = false; } // 0 = 无限循环
      enc.writeFrame(index, W, H, opts);
      self.postMessage({ type: "progress", done: m.i, total: m.total });
    } else if (m.type === "finish") {
      enc.finish();
      var bytes = enc.bytes();
      var buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      enc = null;
      self.postMessage({ type: "done", data: buf }, [buf]);
    }
  } catch (err) {
    self.postMessage({ type: "error", message: String(err && err.message || err) });
  }
};
