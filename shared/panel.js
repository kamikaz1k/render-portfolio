/* RP.Panel: the wind control card shared by wind-driven renders.
   Presets on one intensity scale, direction, density, drift, wind lines, pause,
   light palettes, and a live readout in m/s with the Beaufort number. */
(function () {
  'use strict';
  const RP = (window.RP = window.RP || {});

  const BEAUFORT = [
    [0.5, 'calm'], [1.6, 'light air'], [3.4, 'light breeze'], [5.5, 'gentle breeze'],
    [8.0, 'moderate breeze'], [10.8, 'fresh breeze'], [13.9, 'strong breeze'], [17.2, 'near gale'], [Infinity, 'gale'],
  ];
  const DIR_WORDS = ['right', 'away, right', 'away', 'away, left', 'left', 'toward you, left', 'toward you', 'toward you, right'];

  class Panel {
    /**
     * @param {object} o
     * @param {string} o.title @param {string} [o.jp]
     * @param {{name:string, I:number}[]} o.presets  six, keys 1–6
     * @param {RP.Stage} o.stage @param {RP.Wind} o.wind
     * @param {{min:number,max:number,step:number,value:number,label?:string}} o.density
     * @param {(v:number)=>void} o.onDensity
     * @param {(on:boolean)=>void} [o.onLines]  omit to hide the Wind lines button
     * @param {string} [o.hint]
     */
    constructor(o) {
      Object.assign(this, { stage: o.stage, wind: o.wind, presets: o.presets, o });
      const el = (this.el = document.createElement('aside'));
      el.className = 'rp-panel';
      el.setAttribute('aria-label', 'Wind controls');
      const d = o.density;
      el.innerHTML = `
        <div class="rp-head">
          ${o.back ? `<a class="rp-back" href="${o.back}" aria-label="All renders">←</a>` : ''}
          <h1>${o.title}</h1>${o.jp ? `<span class="rp-jp" lang="ja">${o.jp}</span>` : ''}
          <button class="rp-icon" data-r="more" aria-expanded="true">Less</button>
        </div>
        <div class="rp-readout" aria-live="polite">
          <span class="rp-cond" data-r="cond"></span>
          <span class="rp-speed" data-r="speed">0.0 m/s</span>
          <span class="rp-bft" data-r="bft"></span>
          <div class="rp-meter" title="Current wind intensity"><i data-r="meter"></i></div>
        </div>
        <div class="rp-presets" role="group" aria-label="Wind presets">
          ${o.presets.map((p, n) => `<button type="button" data-i="${p.I}" title="${p.name} (key ${n + 1})"><span>${p.name}</span><small>${n + 1}</small></button>`).join('')}
        </div>
        <div class="rp-advanced" data-r="advanced">
          <div class="rp-field">
            <label for="rp-intensity">Intensity</label><output data-r="iOut" for="rp-intensity"></output>
            <input type="range" id="rp-intensity" min="0" max="1" step="0.01">
          </div>
          <div class="rp-field">
            <label for="rp-dir">Wind toward</label><output data-r="dOut" for="rp-dir"></output>
            <input type="range" id="rp-dir" min="-180" max="180" step="1" value="0">
          </div>
          <div class="rp-field">
            <label for="rp-density">${d.label || 'Particles'}</label><output data-r="nOut" for="rp-density"></output>
            <input type="range" id="rp-density" min="${d.min}" max="${d.max}" step="${d.step}" value="${d.value}">
          </div>
          <div class="rp-row">
            <button type="button" data-r="drift" aria-pressed="false" title="Let the wind wander on its own (key 0)">Drift</button>
            ${o.onLines ? `<button type="button" data-r="lines" aria-pressed="false" title="Trace the paths of a few particles (key L)">Wind lines</button>` : ''}
            <button type="button" data-r="pause" aria-pressed="false" title="Space">Pause</button>
          </div>
          <div class="rp-seg" role="group" aria-label="Light">
            ${Object.entries(o.stage.scenes).map(([k, s]) => `<button type="button" data-k="${k}">${s.label}</button>`).join('')}
          </div>
          <p class="rp-hint">${o.hint || 'Drag across the sky to blow. Tap for a whirl. Keys 1–6 pick a wind.'}</p>
        </div>`;
      document.body.appendChild(el);
      const r = (this.r = {});
      el.querySelectorAll('[data-r]').forEach(n => (r[n.dataset.r] = n));
      r.intensity = el.querySelector('#rp-intensity');
      r.dir = el.querySelector('#rp-dir');
      r.density = el.querySelector('#rp-density');
      this.presetBtns = [...el.querySelectorAll('.rp-presets button')];
      this.sceneBtns = [...el.querySelectorAll('.rp-seg button')];

      this.presetBtns.forEach(b => b.addEventListener('click', () => this.setTarget(+b.dataset.i)));
      this.sceneBtns.forEach(b => b.addEventListener('click', () => this.stage.applyScene(b.dataset.k)));
      this.stage.onScene(k => this.sceneBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === k))));
      r.intensity.addEventListener('input', () => this.setTarget(+r.intensity.value));
      r.dir.addEventListener('input', () => this.setDir(+r.dir.value));
      r.density.addEventListener('input', () => this.setDensity(+r.density.value));
      r.drift.addEventListener('click', () => this.setDrift(!this.wind.drift));
      if (r.lines) r.lines.addEventListener('click', () => this.setLines(r.lines.getAttribute('aria-pressed') !== 'true'));
      r.pause.addEventListener('click', () => this.setPaused(!this.stage.paused));
      r.more.addEventListener('click', () => this.setOpen(r.advanced.hidden));
      window.addEventListener('keydown', e => {
        if (e.target.tagName === 'INPUT' && e.key !== ' ') return;
        if (e.key >= '1' && e.key <= String(this.presets.length)) this.setTarget(this.presets[+e.key - 1].I);
        else if (e.key === '0') this.setDrift(!this.wind.drift);
        else if ((e.key === 'l' || e.key === 'L') && r.lines) r.lines.click();
        else if (e.key === ' ') { e.preventDefault(); this.setPaused(!this.stage.paused); }
      });

      this.setTarget(this.wind.It, true);
      this.setDir(this.wind.dirT);
      this.setDensity(d.value);
      if (window.innerWidth < 700) this.setOpen(false);
      this.readAcc = 1; this.probe = 0;
    }

    setTarget(I, keepDrift) {
      if (!keepDrift) this.setDrift(false);
      this.wind.setTarget(I);
      this.syncIntensity();
    }
    syncIntensity() {
      const It = this.wind.It;
      this.r.intensity.value = It.toFixed(2);
      this.r.iOut.textContent = It.toFixed(2);
      this.presetBtns.forEach(b => b.setAttribute('aria-pressed', String(!this.wind.drift && Math.abs(+b.dataset.i - It) < 0.03)));
    }
    setDir(deg) {
      this.wind.setDir(deg);
      this.showDir(deg);
    }
    showDir(deg) {
      this.r.dir.value = Math.round(deg);
      const n = ((Math.round(deg / 45) % 8) + 8) % 8;
      this.r.dOut.innerHTML = `<span class="rp-arrow" style="transform: rotate(${-deg}deg)">→</span> ${DIR_WORDS[n]}`;
    }
    setDensity(v) {
      this.r.density.value = v;
      this.r.nOut.textContent = Math.round(v * 100) + '%';
      this.o.onDensity(v);
    }
    setDrift(on) {
      this.wind.drift = on;
      this.r.drift.setAttribute('aria-pressed', String(on));
      this.syncIntensity();
    }
    setLines(on) {
      this.r.lines.setAttribute('aria-pressed', String(on));
      this.o.onLines(on);
    }
    setPaused(on) {
      this.stage.paused = on;
      this.r.pause.setAttribute('aria-pressed', String(on));
      this.r.pause.textContent = on ? 'Resume' : 'Pause';
    }
    setOpen(open) {
      this.r.advanced.hidden = !open;
      this.r.more.textContent = open ? 'Less' : 'More';
      this.r.more.setAttribute('aria-expanded', String(open));
    }

    /** Call every frame. */
    tick(dt) {
      const p = this.wind.probe();
      this.probe += (p.speed - this.probe) * (1 - Math.exp(-dt * 3));
      this.readAcc += dt;
      if (this.readAcc < 0.2) return;
      this.readAcc = 0;
      const I = this.wind.I;
      let best = this.presets[0];
      for (const q of this.presets) if (Math.abs(q.I - I) < Math.abs(best.I - I)) best = q;
      this.r.cond.textContent = (this.wind.drift ? 'Drifting · ' : '') + best.name;
      this.r.speed.textContent = this.probe.toFixed(1) + ' m/s';
      let b = 0; while (this.probe >= BEAUFORT[b][0]) b++;
      this.r.bft.textContent = `Beaufort ${b} · ${BEAUFORT[b][1]}${p.gusting ? ' · gusting' : ''}`;
      this.r.meter.style.width = (4 + I * 96).toFixed(1) + '%';
      if (this.wind.drift) { this.syncIntensity(); this.showDir(this.wind.dirT); }
    }
  }

  RP.Panel = Panel;
})();
