/* RP.Stage2D: the 2D counterpart of RP.Stage, for Canvas 2D renders.
   A canvas sized to the window, a world mapping (world units, y up), eased
   palettes ("scenes"), the frame loop, and the same pointer gestures as the 3D
   stage (drag to blow, tap to whirl). RP.Panel works with either stage.

   World mapping, for a layer at parallax scale s (1 = the main layer):
     screenX = width/2  + x * unit * s
     screenY = height/2 - (y - Hc) * unit * s        unit = height / H px
   A scene looks like { label, ...colours as '#hex', ...numbers }. Every colour
   and number eases when the scene changes; read the current values from
   stage.pal (colours as [r,g,b] in 0..255). */
(function () {
  'use strict';
  const RP = (window.RP = window.RP || {});

  function hex(v) {
    const n = parseInt(v.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const isCol = v => typeof v === 'string' && v[0] === '#';

  class Stage2D {
    /**
     * @param {object} o
     * @param {HTMLElement} o.container
     * @param {object} o.scenes
     * @param {RP.Wind} o.wind
     * @param {number} [o.H]  world units across the screen height (default 11)
     * @param {number} [o.maxDpr]  canvas pixel density cap (default 3: a phone's full density;
     *   drops to 2 by itself if frames run slow)
     */
    constructor(o) {
      this.container = o.container;
      this.scenes = o.scenes;
      this.wind = o.wind;
      this.H = o.H ?? 11;
      this.Hc = this.H / 2;
      this.maxDpr = o.maxDpr ?? 3;
      this.paused = false;
      this.listeners = [];
      this.resizers = [];
      this.pal = {};
      this.palT = {};
      this.easing = 0;          // > 0 while the palette is still moving

      const c = (this.canvas = document.createElement('canvas'));
      this.ctx = c.getContext('2d');
      this.container.appendChild(c);
      this.resize = this.resize.bind(this);
      window.addEventListener('resize', this.resize);
      this.resize();
      if (o.pointer !== false) this.bindPointer();
    }

    resize() {
      const w = this.container.clientWidth, h = this.container.clientHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
      this.w = w; this.h = h; this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.unit = h / this.H;
      this.halfW = w / 2 / this.unit;   // world half-width of the main layer
      this.resizers.forEach(f => f());
    }
    onResize(f) { this.resizers.push(f); }

    toScreen(x, y, s = 1) { return [this.w / 2 + x * this.unit * s, this.h / 2 - (y - this.Hc) * this.unit * s]; }
    toWorld(px, py, s = 1) { return [(px - this.w / 2) / (this.unit * s), this.Hc - (py - this.h / 2) / (this.unit * s)]; }

    applyScene(key, instant) {
      const S = this.scenes[key];
      if (!S) return;
      this.sceneKey = key;
      for (const [k, v] of Object.entries(S)) {
        if (k === 'label') continue;
        const t = isCol(v) ? hex(v) : v;
        this.palT[k] = t;
        if (instant || !(k in this.pal)) this.pal[k] = Array.isArray(t) ? t.slice() : t;
      }
      this.easing = instant ? 0 : 3;
      this.listeners.forEach(f => f(key, !!instant));
    }
    onScene(f) { this.listeners.push(f); }

    ease(dt) {
      if (this.easing <= 0) return;
      this.easing -= dt;
      const a = this.easing <= 0 ? 1 : 1 - Math.exp(-dt * 1.6);
      for (const [k, t] of Object.entries(this.palT)) {
        const p = this.pal[k];
        if (Array.isArray(t)) for (let i = 0; i < 3; i++) p[i] += (t[i] - p[i]) * a;
        else if (typeof t === 'number') this.pal[k] = p + (t - p) * a;
        else this.pal[k] = t;
      }
    }

    bindPointer() {
      const el = this.container;
      const at = e => { const r = el.getBoundingClientRect(); return this.toWorld(e.clientX - r.left, e.clientY - r.top); };
      let drag = null;
      el.addEventListener('pointerdown', e => {
        el.setPointerCapture(e.pointerId);
        drag = { sx: e.clientX, sy: e.clientY, t0: performance.now(), last: at(e), lt: performance.now(), moved: 0 };
      });
      el.addEventListener('pointermove', e => {
        if (!drag) return;
        const now = performance.now();
        drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy));
        if (now - drag.lt < 28) return;
        const p = at(e), dt = (now - drag.lt) / 1000;
        let vx = (p[0] - drag.last[0]) / dt, vy = (p[1] - drag.last[1]) / dt;
        const sp = Math.hypot(vx, vy), cap = 16;
        if (sp > cap) { vx *= cap / sp; vy *= cap / sp; }
        if (sp > 0.5) this.wind.blow(p[0], p[1], 0, vx * 0.9, vy * 0.9, 0);
        drag.last = p; drag.lt = now;
      });
      el.addEventListener('pointerup', e => {
        if (drag && drag.moved < 8 && performance.now() - drag.t0 < 350) {
          const p = at(e);
          this.wind.whirl(p[0], p[1], 0);
        }
        drag = null;
      });
      el.addEventListener('pointercancel', () => { drag = null; });
    }

    /** update(dt) runs every unpaused frame; draw(ctx, dt) every frame. */
    start(update, draw) {
      let last = performance.now();
      // if full density is too slow on this device (frames over ~22 ms for a while), fall back to 2x
      let slow = 0, seen = 0;
      const frame = now => {
        requestAnimationFrame(frame);
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        if (this.maxDpr > 2 && this.dpr > 2 && seen < 600) {
          seen++; slow = slow * 0.97 + (dt > 0.022 ? 0.03 : 0);
          if (seen > 90 && slow > 0.5) { this.maxDpr = 2; this.resize(); }
        }
        this.ease(dt);
        if (!this.paused) update(dt);
        draw(this.ctx, this.paused ? 0 : dt);
      };
      requestAnimationFrame(frame);
    }
  }

  /** 'rgb(...)' from a palette colour, optionally mixed toward another and with alpha. */
  Stage2D.rgb = (c, a = 1, toward, t = 0) => {
    let r = c[0], g = c[1], b = c[2];
    if (toward) { r += (toward[0] - r) * t; g += (toward[1] - g) * t; b += (toward[2] - b) * t; }
    return a >= 1 ? `rgb(${r | 0},${g | 0},${b | 0})` : `rgba(${r | 0},${g | 0},${b | 0},${a.toFixed(3)})`;
  };
  /** sprites are drawn this many times larger than they appear and shrunk when placed:
      measured (tools/aa.js) to give smoother edges than drawing them at size; 3x aliases again */
  Stage2D.OVER = 2;
  Stage2D.mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  RP.Stage2D = Stage2D;
})();
