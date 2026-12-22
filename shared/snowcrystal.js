/* RP.SnowCrystals: grows a sheet of snow crystals on the GPU, no two alike.

   The growth is Reiter's model (A local cellular model for snow crystal growth, 2005), on a
   hexagonal grid. Every cell holds water. A cell that is ice, or touches ice, keeps what it
   has and gains a little more straight from the air (gamma); everywhere else the vapour
   spreads out evenly (alpha). A cell with 1 or more is ice. Tips reach into fresh vapour
   and run ahead, hollows starve: that is the whole of why snow branches. Six-fold symmetry
   is not imposed, it comes from the grid.

   A real crystal is a record of the weather it fell through, so gamma changes along the way,
   on a history of its own per crystal: arms while the air is dry, plates while it is damp.

   All crystals grow side by side in one texture, a few steps a frame, for a second or two.
   Then each is baked, once, into a tile of `texture` (mipmapped):
     r  how much ice covers the point     g, b  slope of the surface     a  thickness
   From then on a crystal costs its render one texture read.

   Call step() every frame until `ready`. */
(function () {
  'use strict';
  const RP = (window.RP = window.RP || {});
  const CELL = 256, REACH = 112;             // growing grid per crystal; how far an arm may go

  // vapour at the start, how fast it spreads, and how gamma runs over the crystal's life (0..1)
  const HABITS = [
    { name: 'dendrite', w: 4, beta: [0.37, 0.46], alpha: [1.6, 2.2], gamma: [0.0002, 0.0012], swings: 3 },
    { name: 'stellar',  w: 4, beta: [0.30, 0.37], alpha: [1.8, 2.4], gamma: [0.0004, 0.0025], swings: 4 },
    { name: 'sectored', w: 3, beta: [0.42, 0.55], alpha: [1.2, 1.8], gamma: [0.0030, 0.0080], swings: 3 },
    { name: 'plate',    w: 2, beta: [0.80, 0.92], alpha: [1.6, 2.2], gamma: [0.0020, 0.0100], swings: 2 },
  ];

  RP.SnowCrystals = class SnowCrystals {
    /** @param {THREE.WebGLRenderer} renderer  @param {object} [o] { across: tiles per side, tile: px per baked tile, seed, steps: per frame } */
    constructor(renderer, o = {}) {
      Object.assign(this, { renderer, across: o.across ?? 4, tile: o.tile ?? 512, steps: o.steps ?? 14, ready: false, age: 0 });
      let seed = (o.seed ?? Math.floor(Math.random() * 2147483646)) + 1;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, r = (a, b) => a + rnd() * (b - a);
      const n = (this.count = this.across * this.across), total = HABITS.reduce((a, h) => a + h.w, 0);
      this.kinds = []; this.lives = [];
      const A = [];
      for (let i = 0; i < n; i++) {
        // spread the habits evenly over the sheet, so a small one still has every kind
        let t = (i + 0.5) / n * total, h = 0; while (t > HABITS[h].w) t -= HABITS[h++].w;
        const H = HABITS[h];
        this.kinds.push(H.name);
        A.push(new THREE.Vector4(r(...H.alpha), r(...H.beta), 1, 0));
        const lo = Math.log(H.gamma[0]), hi = Math.log(H.gamma[1]), keys = Array.from({ length: H.swings + 2 }, () => Math.exp(r(lo, hi)));
        this.lives.push({ keys, reach: r(0.88, 1) * REACH, grown: 0 });
      }
      const size = CELL * this.across;
      const rt = () => new THREE.WebGLRenderTarget(size, size, { type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
      this.rt = [rt(), rt()];
      this.scene = new THREE.Scene(); this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.scene.add(this.quad);
      const vertexShader = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';
      this.uniforms = { tS: { value: null }, uP: { value: A }, uStart: { value: 1 }, uClock: { value: 0 } };
      // axial coordinates: a texel is a cell, its six neighbours are these
      this.grow = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: this.uniforms, vertexShader, fragmentShader: /* glsl */ `
        precision highp float; precision highp int;
        uniform sampler2D tS; uniform vec4 uP[${n}]; uniform int uStart; uniform float uClock;   // alpha, beta, growing?, gamma
        layout(location = 0) out vec4 o;                                      // water; frozen?; then the weather it froze in, and when (steps)
        const ivec2 N[6] = ivec2[6](ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1), ivec2(1, -1), ivec2(-1, 1));
        void main() {
          ivec2 g = ivec2(gl_FragCoord.xy), t = g / ${CELL}, c = g - t * ${CELL} - ${CELL / 2};
          vec4 p = uP[t.y * ${this.across} + t.x];
          int d = max(max(abs(c.x), abs(c.y)), abs(c.x + c.y));
          if (uStart == 1) { o = vec4(d == 0 ? 1.0 : p.y, d == 0 ? 1.0 : 0.0, 0.5, 0.0); return; }
          vec4 s = texelFetch(tS, g, 0);
          if (p.z < 0.5) { o = s; return; }
          if (d >= ${CELL / 2 - 3}) { o = vec4(p.y, 0.0, 0.0, 0.0); return; }  // the open air
          bool here = s.x >= 1.0, edge = here; float sum = 0.0;
          for (int k = 0; k < 6; k++) {
            float v = texelFetch(tS, g + N[k], 0).x;
            if (v >= 1.0) { edge = true; continue; }
            // vapour only: a neighbour that itself touches ice holds its water still
            bool held = false;
            for (int j = 0; j < 6; j++) if (texelFetch(tS, g + N[k] + N[j], 0).x >= 1.0) { held = true; break; }
            if (!held) sum += v;
          }
          float u = edge ? 0.0 : s.x;
          float x = (edge ? s.x + p.w : 0.0) + u + p.x * 0.5 * (sum / 6.0 - u);
          o = s.y < 0.5 && x >= 1.0 ? vec4(x, 1.0, clamp(log(p.w / 0.0002) / 3.7, 0.0, 1.0), uClock) : vec4(x, s.yzw);
        }` });
      this.quad.material = this.grow;
      this.pass();
      this.uniforms.uStart.value = 0;

      this.target = new THREE.WebGLRenderTarget(this.tile * this.across, this.tile * this.across, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
      this.texture = this.target.texture;
      this.texture.anisotropy = 4;
      this.bake = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { tS: this.uniforms.tS, uReach: { value: new Array(n).fill(REACH) }, uP: this.uniforms.uP }, vertexShader, fragmentShader: /* glsl */ `
        precision highp float; precision highp int;
        uniform sampler2D tS; uniform float uReach[${n}]; uniform vec4 uP[${n}]; layout(location = 0) out vec4 o;
        ivec2 base; float dry;                                // dry: more water than the open air had, short of ice
        // ice (0..1), surface height, thickness. Ice thickens for as long as it has been ice, so
        // arms are ridged along the middle; and each change in the weather leaves a step, all round.
        vec3 at(ivec2 c) {
          c = clamp(c, ivec2(${-CELL / 2 + 1}), ivec2(${CELL / 2 - 2}));
          vec4 s = texelFetch(tS, base + c, 0);
          float k = s.x >= 1.0 ? log(1.0 + 7.0 * (s.x - 1.0)) : 0.0, on = step(1.0, s.x);
          return vec3(clamp((s.x - dry) / (1.0 - dry), 0.0, 1.0), k * 0.4 + on * (0.5 + 1.1 * s.z + 0.16 * cos(s.w * 0.045)), k);
        }
        // the field between cells, on the grid's own triangles, slightly rounded
        vec3 tri(vec2 p) {
          vec2 q = vec2(p.x - p.y * 0.57735027, p.y * 1.15470054), f = fract(q); ivec2 i = ivec2(floor(q));
          return f.x + f.y < 1.0 ? at(i) * (1.0 - f.x - f.y) + at(i + ivec2(1, 0)) * f.x + at(i + ivec2(0, 1)) * f.y
            : at(i + ivec2(1, 1)) * (f.x + f.y - 1.0) + at(i + ivec2(1, 0)) * (1.0 - f.y) + at(i + ivec2(0, 1)) * (1.0 - f.x);
        }
        vec3 field(vec2 p) {
          vec3 s = tri(p) * 0.4;
          for (int k = 0; k < 6; k++) { float a = float(k) * 1.04719755; s += tri(p + 0.62 * vec2(cos(a), sin(a))) * 0.1; }
          return s;
        }
        void main() {
          vec2 px = gl_FragCoord.xy, t = floor(px / ${this.tile}.0);
          base = ivec2(t) * ${CELL} + ${CELL / 2};
          int id = int(t.y) * ${this.across} + int(t.x);
          dry = max(0.55, mix(uP[id].y, 1.0, 0.6));
          float reach = uReach[id] * 1.05;     // each fills its tile
          vec2 p = (px - t * ${this.tile}.0 - ${this.tile / 2}.0) / ${this.tile / 2}.0 * reach;
          vec3 f = field(p);
          const float e = 0.8;
          float gx = field(p + vec2(e, 0.0)).y - field(p - vec2(e, 0.0)).y;
          float gy = field(p + vec2(0.0, e)).y - field(p - vec2(0.0, e)).y;
          o = vec4(smoothstep(0.42, 0.66, f.x), clamp(vec2(gx, gy) * 0.55, -1.0, 1.0) * 0.5 + 0.5, clamp(f.z / 2.4, 0.0, 1.0));
        }` });
          }

    pass() {
      const r = this.renderer, was = r.getRenderTarget();
      this.uniforms.tS.value = this.rt[0].texture;
      r.setRenderTarget(this.rt[1]); r.render(this.scene, this.camera); r.setRenderTarget(was);
      this.rt.reverse();
    }

    /** How far crystal i's arm has got, in cells: read back along one axis. */
    reachOf(i) {
      const L = this.lives[i], line = (this.line = this.line || new Float32Array(CELL / 2 * 4));
      this.renderer.readRenderTargetPixels(this.rt[0], (i % this.across) * CELL + CELL / 2, Math.floor(i / this.across) * CELL + CELL / 2, CELL / 2, 1, line);
      let k = L.grown; while (k < CELL / 2 - 4 && line[k * 4] >= 1) k++;
      return (L.grown = k);
    }

    step() {
      if (this.ready) return true;
      // the weather each is passing through, by how far it has grown: a few read back each frame, in turn
      const P = this.uniforms.uP.value;
      for (let k = 0; k < this.count; k += 4) {
        const i = (this.age + k) % this.count;
        if (P[i].z > 0.5 && this.reachOf(i) >= this.lives[i].reach) P[i].z = 0;
      }
      this.lives.forEach((L, k) => {
        const x = Math.min(0.999, L.grown / L.reach) * (L.keys.length - 1), a = Math.floor(x), f = x - a;
        P[k].w = L.keys[a] * Math.pow(L.keys[a + 1] / L.keys[a], f * f * (3 - 2 * f));
      });
      this.quad.material = this.grow;
      for (let s = 0; s < this.steps; s++) { this.uniforms.uClock.value++; this.pass(); }
      this.age++;
      if (P.every(p => p.z < 0.5) || this.age * this.steps > 9000) this.finish();
      return this.ready;
    }

    finish() {
      const r = this.renderer, was = r.getRenderTarget();
      this.uniforms.tS.value = this.rt[0].texture;
      this.lives.forEach((L, i) => { this.bake.uniforms.uReach.value[i] = Math.max(this.reachOf(i), 20); });
      this.quad.material = this.bake;
      r.setRenderTarget(this.target); r.render(this.scene, this.camera); r.setRenderTarget(was);
      this.rt.forEach(t => t.dispose());        // only the sheet is kept
      this.ready = true;
    }
  };
})();
