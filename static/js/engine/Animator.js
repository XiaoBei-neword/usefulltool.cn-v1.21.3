/* static/js/engine/Animator.js — 时间轴与动画驱动（requestAnimationFrame） */
'use strict';

/**
 * 全局时间 t（秒，浮点）的驱动器。
 * 只负责推进时间，不参与任何位置计算——位置由各模板的纯函数 position(t) 求值，
 * 因此拖拽时间轴、倒放、回放的结果与正向播放完全一致。
 */
class Animator {
  constructor(onTick) {
    this.t = 0;            // 当前时间（秒）
    this.T = 10;           // 总时长（秒）
    this.speed = 1;        // 倍速
    this.step = 0.5;       // 单步步长（秒）
    this.playing = false;  // 是否播放中
    this.loop = false;     // 循环播放开关
    this.onTick = onTick || function () {};
    this.onStateChange = function () {};  // 播放/暂停状态变化回调（UI 同步用）
    this._lastTs = null;
    this._frameBound = this._frame.bind(this);

    // 页面失焦时暂停（浏览器标签隐藏或窗口失焦）
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.playing) this.pause();
    });
    window.addEventListener('blur', () => {
      if (this.playing) this.pause();
    });

    requestAnimationFrame(this._frameBound);
  }

  play() { if (!this.playing) { this.playing = true; this.onStateChange(); } }
  pause() { if (this.playing) { this.playing = false; this.onStateChange(); } }
  toggle() { if (this.playing) this.pause(); else this.play(); }

  setSpeed(s) { this.speed = s; }
  setStep(s) { this.step = s; }
  setLoop(b) { this.loop = !!b; }

  /** 定位到任意时刻（时间轴拖拽用），并夹取到 [0, T] */
  setT(t) {
    if (typeof t !== 'number' || isNaN(t)) return;
    this.t = MotionUtils.clamp(t, 0, this.T);
  }

  /** 设置总时长；若当前 t 超界则回夹 */
  setTotal(T) {
    this.T = Math.max(0.01, T);
    if (this.t > this.T) this.t = this.T;
  }

  stepForward() { this.pause(); this.setT(this.t + this.step); }
  stepBack() { this.pause(); this.setT(this.t - this.step); }

  /**
   * requestAnimationFrame 帧回调：用时间戳差分累加 dt（禁止 setInterval）。
   * 掉帧保护：单帧 dt 上限 0.1s，防止切回标签页时时间跳变。
   */
  _frame(ts) {
    if (this._lastTs != null && this.playing) {
      let dt = (ts - this._lastTs) / 1000;
      if (dt > MOTION_CONST.MAX_FRAME_DT) dt = MOTION_CONST.MAX_FRAME_DT;
      if (dt > 0) {
        let nt = this.t + dt * this.speed;
        if (nt >= this.T) {
          if (this.loop) {
            // 循环：按总时长取模回卷
            nt = nt % this.T;
          } else {
            nt = this.T;
            this.pause();
          }
        }
        this.t = nt;
      }
    }
    this._lastTs = ts;
    this.onTick(this.t);
    requestAnimationFrame(this._frameBound);
  }
}
