/* RP.Wind: one shared, evolving wind field.
   v_wind = v_base + v_curl + v_gust + v_vortex (+ pointer strokes)
   Intensity I in [0,1] drives every parameter, and it eases toward its target,
   so changing condition always flows. The GPU evaluates the field from the
   uniforms this class packs each frame (see RP.glsl.wind). */
(function () {
  'use strict';
  const RP = window.RP;
  const { noise3 } = RP;
  const { rand, clamp, smooth } = RP.util;
  const MAX_G = 8, MAX_V = 16, MAX_B = 32;
  const NOISE_PERIOD = 289;

  class Wind {
    /**
     * @param {object} o
     * @param {number} o.W  half-width of the particle box (x)
     * @param {number} o.H  height of the box
     * @param {number} o.Zext  rough half-depth, for gust travel
     */
    constructor(o = {}) {
      this.W = o.W ?? 20; this.H = o.H ?? 11; this.Zext = o.Zext ?? 12;
      this.I = this.It = o.I ?? 0.3;
      this.dir = this.dirT = this.dirBase = o.dir ?? 0;
      this.dirX = 1; this.dirZ = 0;
      this.advX = 0; this.advZ = 0; this.evoT = 0;
      this.drift = false; this.driftT = rand(0, 100);
      this.gusts = []; this.vortices = []; this.blobs = [];
      // The breath (see step): the air comes in sets, lull → swell → gust → linger.
      //   breath  multiplies the steady wind (low in a lull, high as a set passes)
      //   shed    how fast petals come loose upwind, 0..~1.6 (renders scale their spawn rate by it)
      //   ribbon  0..1, how much of what comes loose arrives as one streamer from source
      //   source  { y: 0..1 of the box height, z: -1..1 of its depth, spread: 0..1 }
      //   pressure  0..1, how hard the current set is blowing (for looks: streaks, sway)
      this.br = { phase: 'lull', t: 0, dur: rand(1.5, 3), left: 0, next: 0, amp: 1 };
      this.breath = 1; this.breathT = 1; this.shed = 1; this.shedT = 1; this.shedKick = 0;
      this.ribbon = 0; this.pressure = 0;
      this.source = { y: 0.6, z: 0, spread: 0.18 };
      this.P = {};
      // GPU uniforms only when Three.js is on the page; 2D renders use windAt directly
      const v4 = n => Array.from({ length: n }, () => new THREE.Vector4());
      this.uniforms = !window.THREE ? null : {
        uBase: { value: 0 }, uTurb: { value: 0 }, uFreq: { value: 0.1 }, uH: { value: this.H },
        uDir: { value: new THREE.Vector2(1, 0) }, uAdv: { value: new THREE.Vector3() },
        uGustN: { value: 0 }, uGust: { value: v4(MAX_G) },
        uVortN: { value: 0 }, uVortA: { value: v4(MAX_V) }, uVortB: { value: v4(MAX_V) }, uVortL: { value: new Array(MAX_V).fill(0) },
        uBlobN: { value: 0 }, uBlobA: { value: v4(MAX_B) }, uBlobB: { value: v4(MAX_B) },
      };
      this.updateParams(this.I);
      this.pack();
    }

    updateParams(I) {
      const P = this.P;
      P.base = 0.12 + 8.5 * Math.pow(I, 1.6);       // m/s at the top of the box
      P.turb = 0.3 + 3.4 * Math.pow(I, 1.15);
      P.freq = 0.085 + 0.05 * I;
      P.evo = 0.06 + 0.3 * I;
      P.gustRate = I < 0.2 ? 0 : (I - 0.2) * 1.5;   // per second
      P.gustAmp = 2 + 10 * I;
      P.vortRate = I < 0.38 ? 0 : (I - 0.38) * 1.4;
      P.vortStr = 3 + 9 * I;
    }

    setTarget(I) { this.It = clamp(I, 0, 1); }
    setDir(deg) { this.dirT = deg; this.dirBase = deg; }

    step(dt) {
      if (this.drift) {
        this.driftT += dt;
        const t = this.driftT;
        const n = noise3(t * 0.028, 3.7, 0) * 0.75 + noise3(t * 0.09, 9.1, 4) * 0.25;
        this.It = clamp(0.42 + n * 0.75, 0, 1);
        this.dirT = this.dirBase + noise3(t * 0.02, 1.3, 8) * 35;
      }
      this.I += (this.It - this.I) * (1 - Math.exp(-dt / 2.4));
      const dd = ((this.dirT - this.dir + 540) % 360) - 180;
      this.dir += dd * (1 - Math.exp(-dt / 1.8));
      const rad = this.dir * Math.PI / 180;
      this.dirX = Math.cos(rad); this.dirZ = -Math.sin(rad);
      this.updateParams(this.I);
      this.breathe(dt);
      const P = this.P;
      P.base *= this.breath;

      this.advX += this.dirX * P.base * 0.8 * dt * P.freq;
      this.advZ += this.dirZ * P.base * 0.8 * dt * P.freq;
      this.evoT += P.evo * dt;

      if (Math.random() < P.vortRate * dt && this.vortices.length < MAX_V - 4) {
        this.spawnVortex(rand(-this.W * 0.7, this.W * 0.7) - this.dirX * 6, rand(1.2, 7), rand(-9, 5));
      }
      for (let k = this.gusts.length - 1; k >= 0; k--) {
        const g = this.gusts[k];
        g.age += dt; g.front += g.speed * dt;
        g.env = Math.min(1, g.age / 1.2) * (1 - smooth(g.end - 6, g.end, g.front));
        if (g.front > g.end) this.gusts.splice(k, 1);
      }
      for (let k = this.vortices.length - 1; k >= 0; k--) {
        const v = this.vortices[k];
        v.age += dt; v.x += v.vx * dt; v.z += v.vz * dt;
        v.env = Math.sin(Math.PI * clamp(v.age / v.life, 0, 1));
        if (v.age > v.life) this.vortices.splice(k, 1);
      }
      for (let k = this.blobs.length - 1; k >= 0; k--) {
        const b = this.blobs[k];
        b.age += dt; b.x += b.vx * dt * 0.25; b.y += b.vy * dt * 0.25;
        if (b.age > b.life) this.blobs.splice(k, 1);
      }
      this.pack();
    }

    /* The breath. Real wind doesn't gust at random: it lulls, gathers, lets go in a set
       of two or three surges, and lingers in eddies before the next. The lull is the
       point (ma, 間): the air clears and petals hang, so the set that follows reads.
       Petals come loose as each surge shakes the trees upwind, so they arrive with it
       as a streamer, not as an even scatter. Intensity shortens the lulls and
       deepens the sets; below a breeze there are no sets, only a slow breathing. */
    breathe(dt) {
      const b = this.br, I = this.I;
      const sets = smooth(0.16, 0.34, I);           // 0: just breathing, 1: full sets
      b.t += dt;
      if (b.phase === 'lull' && b.t > b.dur) {
        b.phase = 'swell'; b.t = 0; b.dur = rand(1.4, 2.6) * (1.2 - 0.5 * I);
        // a new set comes off a different branch
        this.source.y = rand(0.35, 0.92); this.source.z = rand(-0.8, 0.6);
        this.source.spread = rand(0.08, 0.2);
      } else if (b.phase === 'swell' && b.t > b.dur) {
        b.phase = 'set'; b.t = 0;
        b.left = sets > 0.5 ? 1 + Math.floor(rand(0, 1.6 + 1.6 * I)) : 0;
        b.next = 0; b.amp = rand(1.0, 1.25);
      } else if (b.phase === 'set') {
        if (b.left > 0 && b.t >= b.next) {
          if (this.gusts.length < MAX_G - 1) this.spawnGust(b.amp);
          this.shedKick = 1;
          b.left--; b.amp *= rand(0.62, 0.85); b.next = b.t + rand(0.5, 1.3);
        }
        if (b.left <= 0 && b.t > b.next) { b.phase = 'linger'; b.t = 0; b.dur = rand(2, 3.6); }
      } else if (b.phase === 'linger' && b.t > b.dur) {
        b.phase = 'lull'; b.t = 0; b.dur = rand(2.2, 5.5) * (1.25 - 0.85 * I) + 0.6;
      }
      const ph = b.phase, u = Math.min(1, b.t / (b.dur || 1));
      // steady-wind multiplier: dips in the lull (more as the wind is stronger), gathers, surges
      const depth = 0.12 + 0.3 * sets;
      this.breathT = ph === 'lull' ? 1 - depth
        : ph === 'swell' ? 1 - depth + (depth + 0.12 * sets) * u * u
        : ph === 'set' ? 1 + 0.28 * sets
        : 1 + 0.1 * sets * (1 - u);
      this.breath += (this.breathT - this.breath) * (1 - Math.exp(-dt / (ph === 'set' ? 0.5 : 1.2)));
      // shedding: sparse in the lull, a burst with each surge, easing off as it lingers
      this.shedKick *= Math.exp(-dt / 0.9);
      const s = (ph === 'lull' ? 0.22 : ph === 'swell' ? 0.35 + 0.25 * u : ph === 'set' ? 0.8 : 0.7 - 0.35 * u) + 1.1 * this.shedKick;
      this.shedT = 1 + (s - 1) * sets;
      this.shed += (this.shedT - this.shed) * (1 - Math.exp(-dt / 0.35));
      this.ribbon = sets * Math.min(1, this.shedKick * 1.4);
      let pr = 0;
      for (const g of this.gusts) pr = Math.max(pr, g.env * g.amp / (this.P.gustAmp || 1));
      this.pressure += (Math.min(1, pr) - this.pressure) * (1 - Math.exp(-dt / 0.4));
    }

    spawnGust(k = 1) {
      const P = this.P, dX = this.dirX, dZ = this.dirZ;
      const sMax = this.W * Math.abs(dX) + this.Zext * Math.abs(dZ) + 3;
      const g = {
        front: -sMax - 3, end: 0, speed: P.base * 1.3 + rand(2.5, 4.5),
        amp: P.gustAmp * k * rand(0.85, 1.15), width: rand(4, 10), ph: rand(0, 6.28), env: 0, age: 0,
      };
      g.end = sMax + g.width * 3;
      this.gusts.push(g);
      // a rolling eddy rides behind strong gust fronts
      if (Math.random() < this.I * 0.9 && this.vortices.length < MAX_V) {
        const sign = Math.random() < 0.5 ? -1 : 1;
        const off = rand(-10, 10);
        this.vortices.push({
          x: dX * (g.front - 2) - dZ * off, y: rand(1.8, 6.5), z: dZ * (g.front - 2) + dX * off,
          ax: -dZ * sign, ay: 0, az: dX * sign,
          vx: dX * g.speed * 0.92, vz: dZ * g.speed * 0.92,
          s: P.vortStr * rand(0.7, 1.2), R: rand(1.4, 2.8), lift: 0,
          age: 0, life: (g.end - g.front) / g.speed, env: 0,
        });
      }
    }

    spawnVortex(x, y, z, o = {}) {
      if (this.vortices.length >= MAX_V) return;
      const P = this.P;
      const vertical = o.vertical ?? Math.random() < 0.4;
      let ax, ay, az;
      if (o.axis) [ax, ay, az] = o.axis;
      else if (vertical) { ax = rand(-0.25, 0.25); ay = 1; az = rand(-0.25, 0.25); }
      else {
        const sg = Math.random() < 0.5 ? -1 : 1;
        ax = -this.dirZ * sg + rand(-0.3, 0.3); ay = rand(-0.2, 0.2); az = this.dirX * sg + rand(-0.3, 0.3);
      }
      const n = Math.hypot(ax, ay, az); ax /= n; ay /= n; az /= n;
      const s = o.s ?? P.vortStr * rand(0.6, 1.2) * (Math.random() < 0.5 ? -1 : 1);
      this.vortices.push({
        x, y, z, ax, ay, az,
        vx: o.vx ?? this.dirX * P.base * 0.7, vz: o.vz ?? this.dirZ * P.base * 0.7,
        s, R: o.R ?? rand(1.2, 2.8), lift: o.lift ?? (vertical ? rand(0.8, 2.2) : 0),
        age: 0, life: o.life ?? rand(3, 7), env: 0,
      });
    }

    /** A stroke of air, e.g. from a pointer drag. */
    blow(x, y, z, vx, vy, vz) {
      if (this.blobs.length >= MAX_B) this.blobs.shift();
      this.blobs.push({ x, y, z, vx, vy, vz, R: 2.0, age: 0, life: 1.5 });
    }

    /** A whirl facing the viewer, e.g. from a tap. */
    whirl(x, y, z) {
      this.spawnVortex(x, Math.max(0.8, y), z, {
        axis: [0, 0, 1], s: 9 * (Math.random() < 0.5 ? -1 : 1), R: 1.7, life: 4.5, lift: 0,
        vx: this.dirX * this.P.base * 0.4, vz: 0,
      });
    }

    pack() {
      const u = this.uniforms, P = this.P;
      if (!u) return;
      u.uBase.value = P.base; u.uTurb.value = P.turb; u.uFreq.value = P.freq;
      u.uDir.value.set(this.dirX, this.dirZ);
      u.uAdv.value.set(this.advX % NOISE_PERIOD, this.advZ % NOISE_PERIOD, this.evoT % NOISE_PERIOD);
      u.uGustN.value = this.gusts.length;
      this.gusts.forEach((g, k) => u.uGust.value[k].set(g.front, g.width, g.amp * g.env, g.ph));
      u.uVortN.value = this.vortices.length;
      this.vortices.forEach((v, k) => {
        u.uVortA.value[k].set(v.x, v.y, v.z, v.R);
        u.uVortB.value[k].set(v.ax, v.ay, v.az, v.s * v.env);
        u.uVortL.value[k] = v.lift * v.env;
      });
      u.uBlobN.value = this.blobs.length;
      this.blobs.forEach((b, k) => {
        const f = 1 - b.age / b.life;
        u.uBlobA.value[k].set(b.x, b.y, b.z, b.R);
        u.uBlobB.value[k].set(b.vx, b.vy, b.vz, f * f);
      });
    }

    /** CPU sample of the field, for readouts. Writes into out[0..2]. */
    windAt(x, y, z, out) {
      const P = this.P, dX = this.dirX, dZ = this.dirZ;
      const yy = y < 0 ? 0 : y;
      const prof = 0.5 + 0.5 * Math.min(1, yy / this.H);
      let wx = dX * P.base * prof, wy = 0, wz = dZ * P.base * prof;
      const f = P.freq, e = 0.35, T = this.evoT;
      const qx = x * f - this.advX, qy = y * f, qz = z * f - this.advZ;
      const psx = (a, b, c) => noise3(a + T, b, c + 31.4);
      const psy = (a, b, c) => noise3(a - 17.1, b + T, c);
      const psz = (a, b, c) => noise3(a, b - 41.7, c - T);
      const x0 = psx(qx, qy, qz), y0 = psy(qx, qy, qz), z0 = psz(qx, qy, qz);
      const amp = P.turb * 0.42 / e, near = smooth(0, 1.6, yy);
      wx += ((psz(qx, qy + e, qz) - z0) - (psy(qx, qy, qz + e) - y0)) * amp;
      wy += ((psx(qx, qy, qz + e) - x0) - (psz(qx + e, qy, qz) - z0)) * amp * (0.35 + 0.65 * near);
      wz += ((psy(qx + e, qy, qz) - y0) - (psx(qx, qy + e, qz) - x0)) * amp * 0.8;
      const s = x * dX + z * dZ, perp = -x * dZ + z * dX;
      for (const g of this.gusts) {
        const d = s - g.front;
        const en = d > 0 ? Math.exp(-d * d * 0.5) : Math.exp(d / g.width);
        if (en < 0.004) continue;
        const a = g.amp * g.env * en * (0.6 + 0.4 * Math.sin(perp * 0.21 + g.ph)) * (0.55 + 0.45 * prof);
        const veer = a * 0.28 * Math.sin(g.ph * 1.7 + s * 0.13 + perp * 0.05);
        wx += dX * a - dZ * veer; wz += dZ * a + dX * veer;
        wy += a * (d > 0 ? 0.22 : 0.06) * (0.4 + near);
      }
      out[0] = wx; out[1] = wy; out[2] = wz;
      return out;
    }

    /** Wind speed and gust state at a probe point, for the readout. */
    probe(x = 0, y = 3, z = 2) {
      const o = this.windAt(x, y, z, [0, 0, 0]);
      return { speed: Math.hypot(o[0], o[2]), gusting: this.gusts.length > 0 };
    }
  }

  Wind.MAX = { gusts: MAX_G, vortices: MAX_V, blobs: MAX_B };
  RP.Wind = Wind;
})();
