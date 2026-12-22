/* RP.Lens: out of focus the way a lens is, for the Three.js renders (see AESTHETIC.md).

   A lens spreads every point into an even disc, in proportion to its light. How far
   follows from how far the thing is: APERTURE · |d − FOCUS| / d, a radius in screen
   heights, d from the camera.

   RP.Lens.Near draws a few things passing close in front of the camera. Each is lit
   once, sharp, into its own tile of a small multisampled picture; then every point of it
   is spread over its disc, added up as light and not as stored colours. (As in wake-on's
   memories and storybook, StoryShaders.metal.) The render flies them; this places them,
   says when they have left the frame, and blurs them. */
(function () {
  'use strict';
  const RP = (window.RP = window.RP || {});
  const { rand, smooth } = RP.util;
  const FOCUS = 14, APERTURE = 0.0036;
  const spreadAt = d => APERTURE * Math.abs(d - FOCUS) / d;
  const CELL = 160, CELLS = 4, ATLAS = CELL * CELLS;
  const TAPS = 96, TEXELS_PER_DISC = 6;   // the taps then fall about a texel apart

  class Near {
    /**
     * @param {object} o
     * @param {RP.Stage} o.stage @param {RP.Wind} o.wind
     * @param {number} o.count  at most 16
     * @param {number} [o.d0] @param {number} [o.d1]  distance range from the camera. The ground is
     *   out of frame this close, so nothing here is ever seen to land.
     * @param {number} [o.reach]  how far a thing reaches from its middle, in sizes
     * @param {number} [o.air]  how fast the air goes round the viewer; at full speed things only flash by
     */
    constructor(o) {
      Object.assign(this, { stage: o.stage, wind: o.wind, count: o.count, d0: o.d0 ?? 2.4, d1: o.d1 ?? 6, air: o.air ?? 0.55, reach: o.reach ?? 0.62 });
      this.items = Array.from({ length: o.count }, () => ({ on: false, wait: rand(0, 3) }));
      this.tex = {}; this.uniforms = {};
      for (const k of ['tFrame', 'tTile', 'tLens']) this.addTexture(k);
      this.refs = Array.from({ length: o.count }, (_, i) => [(i + 0.5) / o.count, 0.5]);
      this.scene = new THREE.Scene();      // add meshes here; their vertex shader ends with Near.VERTEX_END
      this.target = new THREE.WebGLRenderTarget(ATLAS, ATLAS, { samples: 4 });
      this.R = new THREE.Vector3(); this.U = new THREE.Vector3(); this.B = new THREE.Vector3(); this.v = new THREE.Vector3();
      this.addQuads();
    }

    /** A per-item texture (4 floats each), also put in `uniforms`. Write with set(). */
    addTexture(name) {
      this.tex[name] = RP.GPGPU.dataTexture(new Float32Array(this.count * 4), this.count, 1);
      this.uniforms[name] = { value: this.tex[name] };
    }
    set(name, i, a, b, c, d) { const t = this.tex[name].image.data, o = i * 4; t[o] = a; t[o + 1] = b; t[o + 2] = c; t[o + 3] = d; }

    addQuads() {
      const g = new THREE.InstancedBufferGeometry();
      g.setIndex([0, 1, 2, 2, 1, 3]);
      g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
      g.setAttribute('aRef', new THREE.InstancedBufferAttribute(new Float32Array(this.refs.flat()), 2));
      g.instanceCount = this.count;
      const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
        uniforms: Object.assign({ tPic: { value: this.target.texture } }, this.uniforms),
        transparent: true, premultipliedAlpha: true, depthWrite: false, depthTest: false,
        vertexShader: /* glsl */ `
          attribute vec2 aRef;
          uniform sampler2D tFrame, tTile, tLens;
          varying vec2 vUv; varying vec4 vBox; varying vec3 vLens;
          void main() {
            vec4 f = texture2D(tFrame, aRef), t = texture2D(tTile, aRef);
            vLens = texture2D(tLens, aRef).xyz;        // disc radius in the picture (x, y), opacity
            vUv = (t.xy + position.xy * t.zw) * 0.5 + 0.5;
            vBox = vec4(t.xy - t.zw, t.xy + t.zw) * 0.5 + 0.5;
            gl_Position = vLens.z > 0.0 ? vec4(f.xy + position.xy * f.zw, 0.0, 1.0) : vec4(0.0, 0.0, -2.0, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D tPic;
          varying vec2 vUv; varying vec4 vBox; varying vec3 vLens;
          void main() {
            vec4 sum = vec4(0.0);
            for (int i = 0; i < ${TAPS}; i++) {
              // spread evenly over the disc: a sunflower's spiral
              float a = float(i) * 2.39996323, r = sqrt((float(i) + 0.5) / ${TAPS}.0);
              vec2 uv = vUv + r * vec2(cos(a), sin(a)) * vLens.xy;
              if (uv.x < vBox.x || uv.y < vBox.y || uv.x > vBox.z || uv.y > vBox.w) continue;
              vec4 c = texture2D(tPic, uv);
              sum += vec4(pow(c.rgb / max(c.a, 1e-3), vec3(2.2)) * c.a, c.a);   // as light, by how much of it is there
            }
            sum /= ${TAPS}.0;
            float a = sum.a * vLens.z;
            gl_FragColor = vec4(pow(sum.rgb / max(sum.a, 1e-3), vec3(1.0 / 2.2)) * a, a);
          }`,
      }));
      m.frustumCulled = false;
      m.renderOrder = 2;
      this.stage.scene.add(m);
    }

    /** Call first each frame: launches what is due, with the wind's breath. want: how many may fly.
        launch(item, i) gives it its traits; item.p and item.v are set already. */
    begin(dt, want, size, launch) {
      const cam = this.stage.camera;
      cam.updateMatrixWorld();
      cam.matrixWorld.extractBasis(this.R, this.U, this.B);
      let flying = this.items.reduce((n, f) => n + (f.on ? 1 : 0), 0);
      this.items.forEach((f, i) => {
        if (f.on) return;
        f.wait -= dt * this.wind.shed;           // hardly any in a lull, several in a set
        if (f.wait > 0 || flying >= Math.min(want, this.count)) return;
        f.size = size();
        this.enter(f); launch(f, i); flying++;
      });
    }

    /** Puts an item just out of frame, on the side the air is coming from, blur and all. */
    enter(f) {
      const cam = this.stage.camera, w = this.wind, th = Math.tan(cam.fov * Math.PI / 360);
      let d = this.d0 + (this.d1 - this.d0) * Math.pow(Math.random(), 0.7), x, y;   // nearer ones are rarer
      const m = f.size * this.reach + spreadAt(d) * 2 * d * th;
      const hh = d * th + m, hw = d * th * cam.aspect + m;
      const inflow = Math.abs(w.dirX) * w.P.base * this.air * hh, falling = 0.8 * hw;
      if (Math.abs(w.dirZ) > 0.8) {
        // blowing toward or away from us: along the line of sight, fading in
        d = w.dirZ > 0 ? this.d1 : this.d0; x = rand(-hw, hw) * 0.8; y = rand(-hh, hh) * 0.8;
      } else if (Math.random() < inflow / (inflow + falling)) { x = w.dirX > 0 ? -hw : hw; y = rand(-0.5, 1) * hh; }
      else { x = rand(-1, 1) * hw - w.dirX * hw * 0.3; y = hh; }
      f.p = cam.position.clone().addScaledVector(this.R, x).addScaledVector(this.U, y).addScaledVector(this.B, -d);
      const a = this.airAt(f);
      f.v = [a[0], a[1] - 0.6, a[2]];
      f.on = true; f.age = 0;
    }

    /** The air where an item is. */
    airAt(f) {
      const o = this.wind.windAt(f.p.x, f.p.y, f.p.z, [0, 0, 0]);
      return o.map(c => c * this.air);
    }

    /** After moving an item: where it goes in the picture. Returns false once it has left the frame. */
    place(f, i) {
      const cam = this.stage.camera, th = Math.tan(cam.fov * Math.PI / 360), H = this.stage.renderer.domElement.height;
      const v = this.v.copy(f.p).sub(cam.position), x = v.dot(this.R), y = v.dot(this.U), d = -v.dot(this.B);
      const disc = spreadAt(d), rad = f.size * this.reach / (d * th) + disc * 2;     // half-size on screen with its blur, in ndc y
      const nx = x / (d * th * cam.aspect), ny = y / (d * th);
      // out past an edge (just after launch it may still be on its way in)
      if (d < 1.2 || d > this.d1 + 1 || ny < -1 - rad ||
          (f.age > 0.5 && (Math.abs(nx) > 1.15 + rad / cam.aspect || ny > 1.6 + rad))) { this.drop(f, i); return false; }
      let alpha = smooth(1.2, 1.8, d) * (1 - smooth(this.d1, this.d1 + 1, d));
      if (Math.abs(this.wind.dirZ) > 0.8) alpha *= smooth(0, 0.8, f.age);
      const e = rad * H / 2, r = disc * H;
      const side = Math.min(CELL - 4, Math.max(24, 2 * e / r * TEXELS_PER_DISC)) / ATLAS;   // only the texels the disc needs
      this.set('tFrame', i, nx, ny, rad / cam.aspect, rad);
      this.set('tTile', i, (i % CELLS + 0.5) / CELLS * 2 - 1, (Math.floor(i / CELLS) + 0.5) / CELLS * 2 - 1, side, side);
      this.set('tLens', i, r / (2 * e) * side, r / (2 * e) * side, alpha, 0);
      return true;
    }
    drop(f, i) { f.on = false; f.wait = rand(0.2, 2.2); this.set('tLens', i, 0, 0, 0, 0); }

    /** Call last each frame. */
    end() {
      for (const t of Object.values(this.tex)) t.needsUpdate = true;
      const r = this.stage.renderer;
      r.setRenderTarget(this.target); r.clear(); r.render(this.scene, this.stage.camera); r.setRenderTarget(null);
    }
  }
  /** Declarations for, and the last lines of, the vertex shader of a mesh in `scene` (needs aRef). */
  Near.VERTEX_DECL = 'uniform sampler2D tFrame, tTile, tLens;';
  Near.VERTEX_END = /* glsl */ `
      {
        vec4 fr = texture2D(tFrame, aRef), tl = texture2D(tTile, aRef);
        vec2 tq = (gl_Position.xy / gl_Position.w - fr.xy) / fr.zw;
        gl_Position = texture2D(tLens, aRef).z > 0.0 ? vec4(tl.xy + tq * tl.zw, gl_Position.z / gl_Position.w, 1.0) : vec4(0.0, 0.0, -2.0, 1.0);
      }`;

  RP.Lens = { FOCUS, APERTURE, spreadAt, Near };
})();
